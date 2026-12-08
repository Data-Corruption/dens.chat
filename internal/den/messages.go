package den

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"slices"
	"strings"
	"time"

	"github.com/Data-Corruption/dens.chat/internal/denproto"
)

const messageColumns = `id, channel_id, author_id, created_at, revision, edited_at, edited_by, text, reply_to, nonce, key_id, everyone, expires_at,
	forwarded, forward_den, forward_channel, forward_message`

func (d *Den) scanMessage(scan func(...any) error) (denproto.Message, error) {
	var m denproto.Message
	var id, channel, author int64
	var editedAt, editedBy, replyTo, keyID, expiresAt, fwdChannel, fwdMessage sql.NullInt64
	var text, nonce, fwdDen []byte
	if err := scan(&id, &channel, &author, &m.CreatedAt, &m.Revision, &editedAt, &editedBy, &text, &replyTo, &nonce, &keyID, &m.Everyone,
		&expiresAt, &m.Forwarded, &fwdDen, &fwdChannel, &fwdMessage); err != nil {
		return m, err
	}
	m.ExpiresAt = expiresAt.Int64
	m.ID, m.ChannelID, m.AuthorID = denproto.FormatID(id), denproto.FormatID(channel), denproto.FormatID(author)
	if keyID.Valid {
		// A DM's text is sealed by its members' clients. It goes out as it
		// came, with what opening it takes: its key and its nonce.
		m.Sealed, m.KeyID, m.Nonce = text, denproto.FormatID(keyID.Int64), nonce
	} else {
		plain, err := d.v.Open(text, textAD(id))
		if err != nil {
			return m, err
		}
		m.Text = string(plain)
	}
	if editedAt.Valid {
		m.EditedAt = editedAt.Int64
	}
	if editedBy.Valid {
		m.EditedBy = denproto.FormatID(editedBy.Int64)
	}
	if replyTo.Valid {
		m.ReplyTo = denproto.FormatID(replyTo.Int64)
	}
	if len(fwdDen) == denproto.IDSize && fwdChannel.Valid && fwdChannel.Int64 > 0 && fwdMessage.Valid && fwdMessage.Int64 > 0 {
		m.ForwardSource = &denproto.ForwardSource{
			DenID:     denproto.Bytes(fwdDen),
			ChannelID: denproto.FormatID(fwdChannel.Int64),
			MessageID: denproto.FormatID(fwdMessage.Int64),
		}
	}
	return m, nil
}

// queryMessages returns the messages a query selects, with previews of the
// messages they reply to, and their polls as viewer may see them.
func (d *Den) queryMessages(ctx context.Context, viewer int64, query string, args ...any) ([]denproto.Message, error) {
	ms, err := d.scanMessages(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	var ids []int64
	for _, m := range ms {
		if id, err := denproto.ParseID(m.ReplyTo); err == nil {
			ids = append(ids, id)
		}
	}
	replies, err := d.replies(ctx, ids)
	if err != nil {
		return nil, err
	}
	mids := make([]int64, len(ms))
	for i, m := range ms {
		mids[i], _ = denproto.ParseID(m.ID)
	}
	files, err := d.attachments(ctx, d.db, mids)
	if err != nil {
		return nil, err
	}
	editors, err := messageEditors(ctx, d.db, mids)
	if err != nil {
		return nil, err
	}
	reactions, err := reactionsOf(ctx, d.db, mids)
	if err != nil {
		return nil, err
	}
	sets, err := dmReactionsOf(ctx, d.db, mids)
	if err != nil {
		return nil, err
	}
	polls, err := d.polls(ctx, d.db, mids, d.now())
	if err != nil {
		return nil, err
	}
	for i := range ms {
		ms[i].Reply = replies[ms[i].ReplyTo]
		ms[i].Editors = editors[mids[i]]
		ms[i].Reactions, ms[i].DMReactions = reactions[mids[i]], sets[mids[i]]
		if p := polls[mids[i]]; p != nil {
			ms[i].Poll = p.view(viewer)
		}
		// A DM message's files are listed inside it, with their keys.
		if ms[i].Sealed == nil {
			ms[i].Attachments = files[mids[i]]
		}
	}
	return ms, nil
}

// messageEditors returns the editors of the messages with the given IDs,
// by message, in the order of their IDs.
func messageEditors(ctx context.Context, q querier, ids []int64) (map[int64][]string, error) {
	if len(ids) == 0 {
		return nil, nil
	}
	args := make([]any, len(ids))
	for i, id := range ids {
		args[i] = id
	}
	rows, err := q.QueryContext(ctx, `SELECT message_id, member_id FROM den_message_editors WHERE message_id IN (?`+
		strings.Repeat(", ?", len(ids)-1)+`) ORDER BY message_id, member_id`, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[int64][]string{}
	for rows.Next() {
		var message, member int64
		if err := rows.Scan(&message, &member); err != nil {
			return nil, err
		}
		out[message] = append(out[message], denproto.FormatID(member))
	}
	return out, rows.Err()
}

// checkEditors resolves the members an author names to edit a message with
// them: at most MaxEditors others, each in the den now and able to see the
// channel. It returns them in the order of their IDs.
func (d *Den) checkEditors(ctx context.Context, ids []string, c denproto.Channel, author int64) ([]int64, error) {
	if len(ids) > denproto.MaxEditors {
		return nil, invalid("editors: at most %d members", denproto.MaxEditors)
	}
	out := make([]int64, 0, len(ids))
	for _, s := range ids {
		id, err := denproto.ParseID(s)
		if err != nil || id == author || slices.Contains(out, id) {
			return nil, invalid("editors: each must be another member, once")
		}
		var role string
		err = d.db.QueryRowContext(ctx, `SELECT role FROM den_members WHERE id = ? AND left_at IS NULL AND banned_at IS NULL`, id).Scan(&role)
		if errors.Is(err, sql.ErrNoRows) {
			return nil, invalid("editors: member %s can't see this channel", s)
		}
		if err != nil {
			return nil, err
		}
		ok, err := d.seesChannel(ctx, d.db, c, id, IsStaff(role))
		if err != nil {
			return nil, err
		}
		if !ok {
			return nil, invalid("editors: member %s can't see this channel", s)
		}
		out = append(out, id)
	}
	slices.Sort(out)
	return out, nil
}

// setEditors replaces a message's editors within tx.
func setEditors(ctx context.Context, tx *sql.Tx, message int64, editors []int64) error {
	if _, err := tx.ExecContext(ctx, `DELETE FROM den_message_editors WHERE message_id = ?`, message); err != nil {
		return err
	}
	for _, e := range editors {
		if _, err := tx.ExecContext(ctx, `INSERT INTO den_message_editors (message_id, member_id) VALUES (?, ?)`, message, e); err != nil {
			return err
		}
	}
	return nil
}

func formatIDs(ids []int64) []string {
	if len(ids) == 0 {
		return nil
	}
	out := make([]string, len(ids))
	for i, id := range ids {
		out[i] = denproto.FormatID(id)
	}
	return out
}

// mayEdit reports whether a member may edit a message: its author, or one
// of the members they named.
func mayEdit(m denproto.Message, member int64) bool {
	id := denproto.FormatID(member)
	return m.AuthorID == id || slices.Contains(m.Editors, id)
}

// replies returns previews of the messages with the given IDs, by ID.
// Deleted messages have none.
func (d *Den) replies(ctx context.Context, ids []int64) (map[string]*denproto.Reply, error) {
	if len(ids) == 0 {
		return nil, nil
	}
	args := make([]any, len(ids))
	for i, id := range ids {
		args[i] = id
	}
	ms, err := d.scanMessages(ctx, `SELECT `+messageColumns+` FROM den_messages WHERE id IN (?`+
		strings.Repeat(", ?", len(ids)-1)+`)`, args...)
	if err != nil {
		return nil, err
	}
	out := make(map[string]*denproto.Reply, len(ms))
	for _, m := range ms {
		out[m.ID] = replyOf(m)
	}
	return out, nil
}

// replyOf previews a message for the replies to it: the start of its
// text, or in a DM, the whole of it sealed, for the client to open.
func replyOf(m denproto.Message) *denproto.Reply {
	if m.Sealed != nil {
		return &denproto.Reply{AuthorID: m.AuthorID, Sealed: m.Sealed, KeyID: m.KeyID, Nonce: m.Nonce, Revision: m.Revision}
	}
	return &denproto.Reply{AuthorID: m.AuthorID, Text: denproto.Excerpt(m.Text)}
}

func (d *Den) scanMessages(ctx context.Context, query string, args ...any) ([]denproto.Message, error) {
	rows, err := d.db.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []denproto.Message
	for rows.Next() {
		m, err := d.scanMessage(rows.Scan)
		if err != nil {
			return nil, err
		}
		out = append(out, m)
	}
	return out, rows.Err()
}

func reverse(ms []denproto.Message) {
	for i, j := 0, len(ms)-1; i < j; i, j = i+1, j-1 {
		ms[i], ms[j] = ms[j], ms[i]
	}
}

// historyBudget bounds the messages in a history page, as JSON, so the
// page stays within a response's 1 MiB with room to spare.
const historyBudget = 896 << 10

// fit keeps the messages from the front of ms that fit in budget bytes of
// JSON, at least one, and reports whether it left any out.
func fit(ms []denproto.Message, budget int) ([]denproto.Message, bool, error) {
	used := 0
	for i, m := range ms {
		b, err := json.Marshal(m)
		if err != nil {
			return nil, false, err
		}
		if used += len(b) + 1; used > budget && i > 0 {
			return ms[:i], true, nil
		}
	}
	return ms, false, nil
}

// HistoryQuery selects a page: the newest, or before, after or around an ID.
type HistoryQuery struct {
	Before, After, Around int64
	Limit                 int
}

// History returns a page of a channel's messages, oldest first.
func (d *Den) History(ctx context.Context, s *Session, channelID string, q HistoryQuery) (denproto.History, error) {
	c, cid, err := d.visibleChannel(ctx, s, channelID)
	if err != nil {
		return denproto.History{}, err
	}
	if !hasMessages(c) {
		return denproto.History{Messages: []denproto.Message{}}, nil
	}
	n := q.Limit
	if n == 0 {
		n = denproto.DefaultHistory
	}
	if n < 1 || n > denproto.MaxHistory {
		return denproto.History{}, invalid("limit must be 1 to %d", denproto.MaxHistory)
	}
	// Each side of the anchor gets its share of the page's bytes, and
	// keeps the messages nearest the anchor that fit.
	older := func(below int64, limit, budget int) ([]denproto.Message, bool, error) {
		ms, err := d.queryMessages(ctx, s.MemberID, `SELECT `+messageColumns+` FROM den_messages
			WHERE channel_id = ? AND id < ? ORDER BY id DESC LIMIT ?`, cid, below, limit+1)
		if err != nil {
			return nil, false, err
		}
		more := len(ms) > limit
		if more {
			ms = ms[:limit]
		}
		ms, cut, err := fit(ms, budget)
		reverse(ms)
		return ms, more || cut, err
	}
	newer := func(from int64, limit, budget int) ([]denproto.Message, bool, error) {
		ms, err := d.queryMessages(ctx, s.MemberID, `SELECT `+messageColumns+` FROM den_messages
			WHERE channel_id = ? AND id >= ? ORDER BY id LIMIT ?`, cid, from, limit+1)
		if err != nil {
			return nil, false, err
		}
		more := len(ms) > limit
		if more {
			ms = ms[:limit]
		}
		ms, cut, err := fit(ms, budget)
		return ms, more || cut, err
	}
	exists := func(where string, id int64) (bool, error) {
		var found bool
		err := d.db.QueryRowContext(ctx, `SELECT EXISTS (SELECT 1 FROM den_messages WHERE channel_id = ? AND `+where+`)`, cid, id).Scan(&found)
		return found, err
	}
	var h denproto.History
	switch {
	case q.Around > 0:
		var before, after []denproto.Message
		if before, h.HasOlder, err = older(q.Around, n/2, historyBudget/2); err == nil {
			after, h.HasNewer, err = newer(q.Around, n-n/2, historyBudget/2)
		}
		h.Messages = append(before, after...)
	case q.Before > 0:
		if h.Messages, h.HasOlder, err = older(q.Before, n, historyBudget); err == nil {
			h.HasNewer, err = exists("id >= ?", q.Before)
		}
	case q.After > 0:
		if h.Messages, h.HasNewer, err = newer(q.After+1, n, historyBudget); err == nil {
			h.HasOlder, err = exists("id <= ?", q.After)
		}
	default:
		h.Messages, h.HasOlder, err = older(1<<62, n, historyBudget)
	}
	if h.Messages == nil {
		h.Messages = []denproto.Message{}
	}
	return h, err
}

// Send posts a message. A retry with the same nonce within ten minutes
// returns the original instead of posting again.
func (d *Den) Send(ctx context.Context, s *Session, channelID string, req denproto.SendRequest) (denproto.Message, error) {
	c, cid, err := d.visibleChannel(ctx, s, channelID)
	if err != nil {
		return denproto.Message{}, err
	}
	if !hasMessages(c) {
		return denproto.Message{}, invalid("messages go in text channels and DMs")
	}
	if c.Kind == denproto.KindDM {
		if err := d.checkDMOpen(ctx, c, s.MemberID); err != nil {
			return denproto.Message{}, err
		}
	}
	if err := denproto.Size("nonce", req.Nonce, denproto.NonceBytes); err != nil {
		return denproto.Message{}, err
	}
	// A DM's is sealed by its members' Dens.
	dm := isPrivate(c)
	most := denproto.MaxAttachments
	if dm {
		most = denproto.MaxDMFiles
	}
	files, err := parseAttachments(req.Attachments, most)
	if err != nil {
		return denproto.Message{}, err
	}
	spoilers, err := parseSpoilers(req.Spoilers, files, dm)
	if err != nil {
		return denproto.Message{}, err
	}
	if err := checkSealedText(dm, req.Text, req.Sealed, req.KeyID); err != nil {
		return denproto.Message{}, err
	}
	if !dm {
		// Links lose their tracking before the text's limits are checked.
		req.Text = denproto.CleanLinks(req.Text)
		if err := denproto.CheckMessageText(req.Text, len(files) > 0); err != nil {
			return denproto.Message{}, invalid("text: %v", err)
		}
	}
	poll, err := cleanPoll(req, dm)
	if err != nil {
		return denproto.Message{}, err
	}
	if err := checkForward(req, dm); err != nil {
		return denproto.Message{}, err
	}
	var replyTo *int64
	var reply *denproto.Reply
	if req.ReplyTo != "" {
		r, err := denproto.ParseID(req.ReplyTo)
		if err != nil {
			return denproto.Message{}, invalid("reply_to: no such message")
		}
		replied, err := d.scanMessages(ctx, `SELECT `+messageColumns+` FROM den_messages WHERE id = ? AND channel_id = ?`, r, cid)
		if err != nil {
			return denproto.Message{}, err
		}
		if len(replied) == 0 {
			return denproto.Message{}, invalid("reply_to: no such message in this channel")
		}
		replyTo = &r
		reply = replyOf(replied[0])
	}
	now := d.now()
	existing, err := d.queryMessages(ctx, s.MemberID, `SELECT `+messageColumns+` FROM den_messages
		WHERE author_id = ? AND nonce = ? AND created_at > ?`, s.MemberID, []byte(req.Nonce), now.Add(-nonceWindow).UnixMilli())
	if err != nil {
		return denproto.Message{}, err
	}
	if len(existing) > 0 {
		existing[0].Nonce = req.Nonce
		return existing[0], nil
	}
	// Staff's @everyone mentions every member who can see the channel; anyone
	// else's, a member of that name.
	everyone := !dm && IsStaff(s.Role) && denproto.MentionsEveryone(req.Text)
	mentioned, err := d.mentionedMembers(ctx, req.Text, c, s.MemberID, everyone)
	if err != nil {
		return denproto.Message{}, err
	}
	editors, err := d.checkEditors(ctx, req.Editors, c, s.MemberID)
	if err != nil {
		return denproto.Message{}, err
	}
	var id int64
	var reopened []int64
	var keyID, expires, fwdCh, fwdMsg *int64
	var fwdDen any
	var fwdSrc *denproto.ForwardSource
	if req.ForwardSource != nil {
		denBytes := append([]byte(nil), req.ForwardSource.DenID...)
		fwdDen = denBytes
		ch, _ := denproto.ParseID(req.ForwardSource.ChannelID)
		msg, _ := denproto.ParseID(req.ForwardSource.MessageID)
		fwdCh, fwdMsg = &ch, &msg
		fwdSrc = &denproto.ForwardSource{
			DenID:     denproto.Bytes(denBytes),
			ChannelID: req.ForwardSource.ChannelID,
			MessageID: req.ForwardSource.MessageID,
		}
	}
	var posted *denproto.Poll
	err = d.tx(ctx, func(tx *sql.Tx) error {
		text := []byte(req.Sealed)
		if dm {
			// Checked here, so a start-over that retires the key can't slip
			// in between.
			k, err := sealedKey(ctx, tx, c, cid, req.KeyID, s.MemberID)
			if err != nil {
				return err
			}
			keyID = &k
			// A DM's message goes by the time it has as it's
			// sent, read here so a member setting one meanwhile can't slip
			// in between.
			var after int64
			if err := tx.QueryRowContext(ctx, `SELECT expires_after FROM den_channels WHERE id = ?`, cid).Scan(&after); err != nil {
				return err
			}
			if after > 0 {
				at := now.Add(time.Duration(after) * time.Second).UnixMilli()
				expires = &at
			}
		} else {
			text = []byte{}
		}
		res, err := tx.ExecContext(ctx, `INSERT INTO den_messages (channel_id, author_id, created_at, text, reply_to, nonce, key_id, everyone, expires_at,
			forwarded, forward_den, forward_channel, forward_message) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			cid, s.MemberID, now.UnixMilli(), text, replyTo, []byte(req.Nonce), keyID, everyone, expires,
			req.Forwarded, fwdDen, fwdCh, fwdMsg)
		if err != nil {
			return err
		}
		if id, err = res.LastInsertId(); err != nil {
			return err
		}
		if !dm {
			// The sealed text names its row, so it can't be moved to another.
			sealed, err := d.v.Seal([]byte(req.Text), textAD(id))
			if err != nil {
				return err
			}
			if _, err := tx.ExecContext(ctx, `UPDATE den_messages SET text = ? WHERE id = ?`, sealed, id); err != nil {
				return err
			}
		}
		if err := insertMentions(ctx, tx, id, cid, mentioned); err != nil {
			return err
		}
		if err := setEditors(ctx, tx, id, editors); err != nil {
			return err
		}
		if err := attach(ctx, tx, id, s.MemberID, files, dm, now); err != nil {
			return err
		}
		for _, f := range spoilers {
			if _, err := tx.ExecContext(ctx, `UPDATE den_files SET spoiler = 1 WHERE id = ?`, f); err != nil {
				return err
			}
		}
		if poll != nil {
			if posted, err = d.insertPoll(ctx, tx, id, poll, now); err != nil {
				return err
			}
		}
		// A member has read what they wrote.
		if _, err = tx.ExecContext(ctx, `INSERT INTO den_read_states (member_id, channel_id, message_id) VALUES (?, ?, ?)
			ON CONFLICT (member_id, channel_id) DO UPDATE SET message_id = max(message_id, excluded.message_id)`, s.MemberID, cid, id); err != nil {
			return err
		}
		if dm {
			// A new message brings a closed DM back for both members.
			reopened, err = reopen(ctx, tx, cid, 0)
		}
		return err
	})
	if err != nil {
		return denproto.Message{}, err
	}
	// Nobody has voted on a new poll, so everyone sees it alike.
	m := denproto.Message{
		ID: denproto.FormatID(id), ChannelID: c.ID, AuthorID: denproto.FormatID(s.MemberID),
		CreatedAt: now.UnixMilli(), Revision: 1, Text: req.Text, ReplyTo: req.ReplyTo, Reply: reply, Nonce: req.Nonce,
		Editors: formatIDs(editors), Poll: posted, Everyone: everyone, Forwarded: req.Forwarded, ForwardSource: fwdSrc,
	}
	if posted != nil {
		d.planTimer()
	}
	if dm {
		m.Sealed, m.KeyID = req.Sealed, denproto.FormatID(*keyID)
		if expires != nil {
			m.ExpiresAt = *expires
			d.dueAt(*expires)
		}
	} else {
		attached, err := d.attachments(ctx, d.db, []int64{id})
		if err != nil {
			return denproto.Message{}, err
		}
		m.Attachments = attached[id]
	}
	if err := d.Hub.Publish(denproto.EventMessageCreated, m, d.audienceOf(c)); err != nil {
		return m, err
	}
	for _, member := range reopened {
		if member != s.MemberID {
			if err := d.publishReadState(ctx, member, cid); err != nil {
				return m, err
			}
		}
	}
	return m, d.publishReadState(ctx, s.MemberID, cid)
}

// parseSpoilers checks a send's spoilers: each one of its
// uploads, once, in a channel, since a DM's go inside its seal.
func parseSpoilers(ids []string, files []int64, dm bool) ([]int64, error) {
	if len(ids) == 0 {
		return nil, nil
	}
	if dm {
		return nil, invalid("spoilers: a DM's go inside its sealed text")
	}
	out := make([]int64, 0, len(ids))
	for _, s := range ids {
		id, err := denproto.ParseID(s)
		if err != nil || !slices.Contains(files, id) || slices.Contains(out, id) {
			return nil, invalid("spoilers: each one of the message's uploads, once")
		}
		out = append(out, id)
	}
	return out, nil
}

// checkForward checks a forward and its optional channel source: a channel's,
// since a sealed place's mark and source go in its seal, with no poll, reply
// or editors, which aren't its sender's to carry.
func checkForward(req denproto.SendRequest, dm bool) error {
	if req.ForwardSource != nil {
		if dm {
			return invalid("forward_source: a DM's forward source goes inside its sealed text")
		}
		if !req.Forwarded {
			return invalid("forward_source: requires forwarded")
		}
		if err := denproto.CheckForwardSource(req.ForwardSource); err != nil {
			return invalid("forward_source: %v", err)
		}
	}
	switch {
	case !req.Forwarded:
		return nil
	case dm:
		return invalid("forwarded: a DM's mark goes inside its sealed text")
	case req.Poll != nil || req.ReplyTo != "" || len(req.Editors) > 0:
		return invalid("forwarded: a forward has no poll, reply or editors")
	}
	return nil
}

// dropsFiles reports whether an edit only takes files off a message, the
// one change a forward takes: it frees its sender's space, and puts
// nothing under the mark.
func dropsFiles(m denproto.Message, req denproto.EditRequest) bool {
	if req.Attachments == nil || req.Editors != nil || denproto.CleanLinks(req.Text) != m.Text {
		return false
	}
	for _, id := range *req.Attachments {
		if !slices.ContainsFunc(m.Attachments, func(f denproto.File) bool { return f.ID == id }) {
			return false
		}
	}
	return true
}

// checkSealedText checks that a DM message's text comes sealed, with the
// key it's sealed with, and that nothing else does.
func checkSealedText(dm bool, text string, sealed denproto.Bytes, keyID string) error {
	if !dm {
		if sealed != nil || keyID != "" {
			return invalid("sealed: only DM messages come sealed")
		}
		return nil
	}
	if text != "" || len(sealed) == 0 || len(sealed) > denproto.MaxSealed {
		return invalid("sealed: a DM message's text comes sealed, 1 to %d bytes, and text stays empty", denproto.MaxSealed)
	}
	return nil
}

// mentionedMembers resolves a text's mentions to members in the den who can
// see the channel, leaving out the author. In a DM, every message counts
// for the other member, so their unread count is the messages waiting.
// With everyone, staff's @everyone, it's every member who can see
// the channel, a row each, so the unread mention counts need nothing new.
func (d *Den) mentionedMembers(ctx context.Context, text string, c denproto.Channel, author int64, everyone bool) ([]int64, error) {
	// Everything in a member's notes is their own.
	if isNotes(c) {
		return nil, nil
	}
	if c.Kind == denproto.KindDM {
		if other, ok := dmPartner(c, author); ok {
			return []int64{other}, nil
		}
		return nil, nil
	}
	names := denproto.Mentions(text)
	if len(names) == 0 {
		return nil, nil
	}
	args := make([]any, len(names))
	for i, n := range names {
		args[i] = n
	}
	query := `SELECT id, role FROM den_members WHERE left_at IS NULL AND username IN (?` + strings.Repeat(", ?", len(names)-1) + `)`
	if everyone {
		query, args = `SELECT id, role FROM den_members WHERE left_at IS NULL`, nil
	}
	rows, err := d.db.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var holders map[int64]bool
	if len(c.RoleIDs) > 0 {
		rids := make([]int64, 0, len(c.RoleIDs))
		for _, s := range c.RoleIDs {
			if id, err := denproto.ParseID(s); err == nil {
				rids = append(rids, id)
			}
		}
		holders = map[int64]bool{}
		if len(rids) > 0 {
			hrows, err := d.db.QueryContext(ctx, `SELECT DISTINCT member_id FROM den_member_roles WHERE role_id IN (?`+
				strings.Repeat(", ?", len(rids)-1)+`)`, anys(rids)...)
			if err != nil {
				return nil, err
			}
			for hrows.Next() {
				var mid int64
				if err := hrows.Scan(&mid); err != nil {
					hrows.Close()
					return nil, err
				}
				holders[mid] = true
			}
			hrows.Close()
			if err := hrows.Err(); err != nil {
				return nil, err
			}
		}
	}
	var ids []int64
	for rows.Next() {
		var id int64
		var role string
		if err := rows.Scan(&id, &role); err != nil {
			return nil, err
		}
		if id == author {
			continue
		}
		if IsStaff(role) || (!c.StaffOnly && (holders == nil || holders[id])) {
			ids = append(ids, id)
		}
	}
	return ids, rows.Err()
}

func insertMentions(ctx context.Context, tx *sql.Tx, message, channel int64, members []int64) error {
	for _, m := range members {
		if _, err := tx.ExecContext(ctx, `INSERT INTO den_mentions (member_id, channel_id, message_id) VALUES (?, ?, ?)`, m, channel, message); err != nil {
			return err
		}
	}
	return nil
}

// message returns a message as viewer may see it.
func (d *Den) message(ctx context.Context, viewer int64, id string) (denproto.Message, int64, error) {
	mid, err := denproto.ParseID(id)
	if err != nil {
		return denproto.Message{}, 0, errMessageNotFound
	}
	ms, err := d.queryMessages(ctx, viewer, `SELECT `+messageColumns+` FROM den_messages WHERE id = ?`, mid)
	if err != nil {
		return denproto.Message{}, 0, err
	}
	if len(ms) == 0 {
		return denproto.Message{}, 0, errMessageNotFound
	}
	return ms[0], mid, nil
}

// Edit replaces a message's text, if nobody changed it since revision. Its
// author and the members they named may edit it; only the author changes
// who those are, and the message's files.
func (d *Den) Edit(ctx context.Context, s *Session, id string, req denproto.EditRequest) (denproto.Message, error) {
	d.changes.Lock()
	defer d.changes.Unlock()
	m, mid, err := d.message(ctx, s.MemberID, id)
	if err != nil {
		return m, err
	}
	c, cid, err := d.visibleChannel(ctx, s, m.ChannelID)
	if err != nil {
		return m, errMessageNotFound
	}
	if !mayEdit(m, s.MemberID) {
		return m, forbidden("only the author, and the members they named, edit a message")
	}
	if m.Poll != nil {
		return m, forbidden("a poll can't be edited once posted, so no vote stands under a question it wasn't cast for")
	}
	if m.Forwarded && !dropsFiles(m, req) {
		return m, forbidden("a forward is its sender's to delete, not to edit")
	}
	author, _ := denproto.ParseID(m.AuthorID)
	if req.Editors != nil && author != s.MemberID {
		return m, forbidden("only the author changes who may edit a message")
	}
	if req.Attachments != nil && author != s.MemberID {
		return m, forbidden("only the author changes a message's files")
	}
	dm := isPrivate(c)
	if err := checkSealedText(dm, req.Text, req.Sealed, req.KeyID); err != nil {
		return m, err
	}
	hasFiles := len(m.Attachments) > 0
	var files []int64
	if req.Attachments != nil {
		most := denproto.MaxAttachments
		if dm {
			most = denproto.MaxDMFiles
		}
		if files, err = parseAttachments(*req.Attachments, most); err != nil {
			return m, err
		}
		hasFiles = len(files) > 0
	}
	var keyID *int64
	if dm {
		k, err := sealedKey(ctx, d.db, c, cid, req.KeyID, s.MemberID)
		if err != nil {
			return m, err
		}
		keyID = &k
	} else if req.Unedited {
		return m, invalid("unedited: only DM messages' edits say so; the den compares other texts itself")
	} else {
		req.Text = denproto.CleanLinks(req.Text)
		if err := denproto.CheckMessageText(req.Text, hasFiles); err != nil {
			return m, invalid("text: %v", err)
		}
	}
	if req.Revision != m.Revision {
		return m, &conflict{m}
	}
	var editors []int64
	if req.Editors != nil {
		if editors, err = d.checkEditors(ctx, *req.Editors, c, author); err != nil {
			return m, err
		}
	}
	// In a DM the message counts for the member it was sent to, as when it
	// was sent, and nobody is mentioned by their own edit. An @everyone
	// counts while the text holds it and staff put it there: one already
	// marked stays through anyone's edit that keeps it, and a co-editor who
	// isn't staff can take it out but can't put it in. It mentions
	// everyone but the author, as when it was sent.
	from := s.MemberID
	if dm {
		from = author
	}
	everyone := !dm && denproto.MentionsEveryone(req.Text) && (m.Everyone || IsStaff(s.Role))
	mentioned, err := d.mentionedMembers(ctx, req.Text, c, from, everyone)
	if err != nil {
		return m, err
	}
	mentioned = slices.DeleteFunc(mentioned, func(id int64) bool { return id == s.MemberID || everyone && id == author })
	sealed := []byte(req.Sealed)
	if !dm {
		if sealed, err = d.v.Seal([]byte(req.Text), textAD(mid)); err != nil {
			return m, err
		}
	}
	now := d.now().UnixMilli()
	// Changing only who may edit leaves the message unmarked. The den can't
	// compare a DM's texts, so the edit says; a change of files it sees.
	edited := req.Text != m.Text
	if dm {
		edited = !req.Unedited
	}
	var removed []string
	var removedBlobs [][]byte
	err = d.tx(ctx, func(tx *sql.Tx) error {
		if req.Attachments != nil {
			var filesChanged bool
			var err error
			if removed, filesChanged, removedBlobs, err = setAttachments(ctx, tx, mid, author, files, dm, time.UnixMilli(now)); err != nil {
				return err
			}
			edited = edited || filesChanged
		}
		res, err := tx.ExecContext(ctx, `UPDATE den_messages SET text = ?, key_id = ?, revision = revision + 1,
			edited_at = iif(?, ?, edited_at), edited_by = iif(?, ?, edited_by), everyone = ? WHERE id = ? AND revision = ?`,
			sealed, keyID, edited, now, edited, s.MemberID, everyone, mid, req.Revision)
		if err != nil {
			return err
		}
		if n, _ := res.RowsAffected(); n == 0 {
			return errRaced
		}
		if _, err := tx.ExecContext(ctx, `DELETE FROM den_mentions WHERE message_id = ?`, mid); err != nil {
			return err
		}
		if err := insertMentions(ctx, tx, mid, cid, mentioned); err != nil {
			return err
		}
		if req.Editors != nil {
			if err := setEditors(ctx, tx, mid, editors); err != nil {
				return err
			}
		}
		return logMessage(ctx, tx, mid, cid, time.UnixMilli(now))
	})
	if errors.Is(err, errRaced) {
		current, _, lerr := d.message(ctx, s.MemberID, id)
		if lerr != nil {
			return m, lerr
		}
		return current, &conflict{current}
	}
	if err != nil {
		return m, err
	}
	d.files.remove(removedBlobs)
	m.Text, m.Revision, m.Everyone = req.Text, m.Revision+1, everyone
	if dm {
		m.Sealed, m.KeyID = req.Sealed, denproto.FormatID(*keyID)
	} else if req.Attachments != nil {
		attached, err := d.attachments(ctx, d.db, []int64{mid})
		if err != nil {
			return m, err
		}
		m.Attachments = attached[mid]
	}
	if edited {
		m.EditedAt, m.EditedBy = now, denproto.FormatID(s.MemberID)
	}
	if req.Editors != nil {
		m.Editors = formatIDs(editors)
	}
	return m, d.Hub.Publish(denproto.EventMessageUpdated, denproto.MessageUpdated{Message: m, Files: removed}, d.audienceOf(c))
}

// SetTask checks or unchecks task n of a message, for its author or one of
// its editors. A tick needs no revision, so ticks on different tasks never
// conflict, but it names the task's text: if that no longer matches, as
// after an edit moved the lines, the tick is refused as a conflict rather
// than landing on another task. Ticks don't mark a message as edited.
func (d *Den) SetTask(ctx context.Context, s *Session, id string, n int, req denproto.TaskRequest) (denproto.Message, error) {
	d.changes.Lock()
	defer d.changes.Unlock()
	m, mid, err := d.message(ctx, s.MemberID, id)
	if err != nil {
		return m, err
	}
	c, cid, err := d.visibleChannel(ctx, s, m.ChannelID)
	if err != nil {
		return m, errMessageNotFound
	}
	if !mayEdit(m, s.MemberID) {
		return m, forbidden("only the author, and the members they named, tick a message's tasks")
	}
	if m.Poll != nil {
		return m, forbidden("a poll's question can't change once posted")
	}
	if m.Forwarded {
		return m, forbidden("a forward is its sender's to delete, not to edit")
	}
	if isPrivate(c) {
		return m, invalid("a DM message's tasks tick with an edit: the den can't read its text")
	}
	tasks := denproto.Tasks(m.Text)
	if n < 0 || n >= len(tasks) || tasks[n].Text != req.Text {
		return m, &conflict{m}
	}
	if tasks[n].Checked == req.Checked {
		return m, nil
	}
	text, _ := denproto.SetTask(m.Text, n, req.Checked)
	sealed, err := d.v.Seal([]byte(text), textAD(mid))
	if err != nil {
		return m, err
	}
	err = d.tx(ctx, func(tx *sql.Tx) error {
		res, err := tx.ExecContext(ctx, `UPDATE den_messages SET text = ?, revision = revision + 1 WHERE id = ? AND revision = ?`,
			sealed, mid, m.Revision)
		if err != nil {
			return err
		}
		// Edits and ticks wait their turn, so only a delete gets here first.
		if changed, _ := res.RowsAffected(); changed == 0 {
			return errMessageNotFound
		}
		return logMessage(ctx, tx, mid, cid, d.now())
	})
	if err != nil {
		return m, err
	}
	m.Text, m.Revision = text, m.Revision+1
	return m, d.Hub.Publish(denproto.EventMessageUpdated, m, d.audienceOf(c))
}

var errRaced = errors.New("the message changed during the edit")

// conflict is an edit_conflict carrying the message as it is now.
type conflict struct{ current denproto.Message }

func (c *conflict) Error() string { return "edit_conflict" }

// Current returns the message an edit conflicted with.
func Conflict(err error) (denproto.Message, bool) {
	var c *conflict
	if errors.As(err, &c) {
		return c.current, true
	}
	return denproto.Message{}, false
}

// Delete removes a message for good. Its author may, and so may staff of a
// higher rank than the author, as with removing members: moderators delete
// members' messages, and the owner anyone's. Staff powers stop at DMs,
// whose text they can't see: there only the author deletes.
func (d *Den) Delete(ctx context.Context, s *Session, id string) error {
	m, mid, err := d.message(ctx, s.MemberID, id)
	if err != nil {
		return err
	}
	c, cid, err := d.visibleChannel(ctx, s, m.ChannelID)
	if err != nil {
		return errMessageNotFound
	}
	if m.AuthorID != denproto.FormatID(s.MemberID) {
		if isPrivate(c) {
			return forbidden("only its author deletes a DM's message")
		}
		var role string
		if err := d.db.QueryRowContext(ctx, `SELECT role FROM den_members WHERE id = ?`, m.AuthorID).Scan(&role); err != nil {
			return err
		}
		if !IsStaff(s.Role) || denproto.Rank(role) >= denproto.Rank(s.Role) {
			return forbidden("only the author, or staff above them, delete a message")
		}
	}
	files, blobs, err := filesOf(ctx, d.db, `m.id = ?`, mid)
	if err != nil {
		return err
	}
	// Whose message staff deleted is what the log is asked, so its line
	// names the author, where the den keeps nothing else of them.
	staffs := m.AuthorID != denproto.FormatID(s.MemberID)
	var readers []reader
	var last lastLeft
	var held []int64
	err = d.tx(ctx, func(tx *sql.Tx) error {
		var err error
		if readers, err = readersOf(ctx, tx, []int64{mid}); err != nil {
			return err
		}
		if held, err = collectionsHolding(ctx, tx, `m.id = ?`, mid); err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `DELETE FROM den_messages WHERE id = ?`, mid); err != nil {
			return err
		}
		if last, err = channelLastMessage(ctx, tx, cid); err != nil {
			return err
		}
		if err := passDeleted(ctx, tx, readers, map[int64][]int64{cid: {mid}}); err != nil {
			return err
		}
		if err := logMessage(ctx, tx, mid, cid, d.now()); err != nil || !staffs {
			return err
		}
		author, _ := denproto.ParseID(m.AuthorID)
		return d.audit(ctx, tx, auditLine{kind: denproto.AuditMessageDeleted, by: s.MemberID, member: author,
			details: denproto.AuditDetails{ChannelID: c.ID, Channel: c.Name}})
	})
	if err != nil {
		return err
	}
	if staffs {
		d.audited()
	}
	d.files.remove(blobs)
	deleted := denproto.MessageDeleted{ID: m.ID, ChannelID: m.ChannelID, Files: files[mid], LastMessage: last.id, LastMessageAt: last.at}
	if err := d.Hub.Publish(denproto.EventMessageDeleted, deleted, d.audienceOf(c)); err != nil {
		return err
	}
	if err := d.publishReaders(ctx, readers); err != nil {
		return err
	}
	return d.publishCounts(ctx, held)
}

// lastLeft is the newest message left in a channel once others went, for
// MessageDeleted: its ID, "" with none left, and when it was sent.
type lastLeft struct {
	id *string
	at int64
}

// channelLastMessage returns the newest message left in a channel.
func channelLastMessage(ctx context.Context, q querier, channel int64) (lastLeft, error) {
	var id, at int64
	err := q.QueryRowContext(ctx, `SELECT id, created_at FROM den_messages WHERE channel_id = ? ORDER BY id DESC LIMIT 1`, channel).Scan(&id, &at)
	if errors.Is(err, sql.ErrNoRows) {
		return lastLeft{id: new(string)}, nil
	}
	if err != nil {
		return lastLeft{}, err
	}
	last := denproto.FormatID(id)
	return lastLeft{id: &last, at: at}, nil
}

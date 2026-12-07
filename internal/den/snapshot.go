package den

import (
	"bytes"
	"context"
	"database/sql"
	"errors"
	"strings"

	"github.com/Data-Corruption/dens.chat/internal/denproto"
)

// membersCursor is where a client's list of members stood, as it named it
// on the socket's upgrade.
type membersCursor struct {
	epoch   []byte
	version int64
}

// snapshot is the state a member's client starts from, speaking this
// build's version of the protocol. With a cursor the den can still answer
// from, its members are only those changed since.
func (d *Den) snapshot(ctx context.Context, member int64, staff bool, seq uint64, mc *membersCursor) (denproto.Ready, error) {
	roles, err := d.memberRoleMask(ctx, d.db, member)
	if err != nil {
		return denproto.Ready{}, err
	}
	return d.snapshotAt(ctx, member, staff, roles, denproto.Version, seq, mc)
}

// snapshotAt is snapshot for a client that speaks a version of the
// protocol, which gets nothing of notes before 3.
func (d *Den) snapshotAt(ctx context.Context, member int64, staff bool, rolesMask uint64, version int, seq uint64, mc *membersCursor) (denproto.Ready, error) {
	r := denproto.Ready{Epoch: d.Hub.Epoch(), Seq: seq, Members: []denproto.Member{}, Groups: []denproto.Group{},
		Channels: []denproto.Channel{}, ReadStates: []denproto.ReadState{}}
	// The version comes first: a change made while the rest is read has a
	// higher one, so a client that starts from it misses nothing. The
	// log is read with it, so pruning can't take changes from between them.
	var only map[int64]bool
	err := d.readTx(ctx, func(tx *sql.Tx) error {
		var err error
		if r.Sync, err = syncState(ctx, tx); err != nil {
			return err
		}
		if mc == nil || !bytes.Equal(mc.epoch, r.Sync.Epoch) || mc.version < r.Sync.Floor || mc.version > r.Sync.Version {
			return nil
		}
		since := mc.version
		r.Sync.MembersSince = &since
		only, err = changedMembers(ctx, tx, since)
		return err
	})
	if err != nil {
		return r, err
	}
	r.Den, _ = d.Info()
	r.Online = d.online()
	r.Calls = d.visibleCalls(staff, rolesMask)
	if r.Groups, err = d.groups(ctx, d.db); err != nil {
		return r, err
	}
	var roles []denproto.Role
	var mroles map[int64][]string
	err = d.readTx(ctx, func(tx *sql.Tx) error {
		var err error
		if r.Channels, err = d.channels(ctx, tx, member, staff); err != nil {
			return err
		}
		if roles, err = allRoles(ctx, tx); err != nil {
			return err
		}
		if mroles, err = allMemberRoles(ctx, tx); err != nil {
			return err
		}
		r.Collections, err = d.collectionsFor(ctx, tx, member, staff, version)
		return err
	})
	if err != nil {
		return r, err
	}
	dms, err := d.dms(ctx, d.db, member)
	if err != nil {
		return r, err
	}
	r.Channels = append(r.Channels, dms...)
	if version >= denproto.NotesVersion {
		notes, err := d.notes(ctx, d.db, member)
		if err != nil {
			return r, err
		}
		r.Channels = append(r.Channels, notes...)
	}
	visibleRoles := map[string]bool{}
	if staff {
		r.Roles = roles
		for _, role := range roles {
			visibleRoles[role.ID] = true
		}
	} else {
		for _, ch := range r.Channels {
			for _, rid := range ch.RoleIDs {
				visibleRoles[rid] = true
			}
		}
		for _, role := range roles {
			if visibleRoles[role.ID] {
				r.Roles = append(r.Roles, role)
			}
		}
	}
	// When the viewer can see custom roles, send the full member list so each
	// member's filtered RoleIDs stays exact across channel or rank changes.
	if len(r.Roles) > 0 {
		r.Sync.MembersSince = nil
		only = nil
	}
	rows, err := d.db.QueryContext(ctx, `SELECT `+memberColumns+` FROM den_members ORDER BY id`)
	if err != nil {
		return r, err
	}
	for rows.Next() {
		m, err := d.scanMember(rows.Scan)
		if err != nil {
			rows.Close()
			return r, err
		}
		id, _ := denproto.ParseID(m.ID)
		if len(visibleRoles) > 0 {
			m.RoleIDs = filterRoleIDs(mroles[id], visibleRoles)
		}
		if m.ID == denproto.FormatID(member) {
			r.Me = m
		}
		if only == nil || only[id] {
			r.Members = append(r.Members, m)
		}
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return r, err
	}
	last, err := d.lastMessages(ctx, member, staff, version)
	if err != nil {
		return r, err
	}
	read := map[string]string{}
	closed := map[string]bool{}
	rows, err = d.db.QueryContext(ctx, `SELECT channel_id, message_id, closed FROM den_read_states WHERE member_id = ?`, member)
	if err != nil {
		return r, err
	}
	for rows.Next() {
		var ch, id int64
		var shut bool
		if err := rows.Scan(&ch, &id, &shut); err != nil {
			rows.Close()
			return r, err
		}
		// A DM closed before it was read has a position of 0: none yet.
		if id > 0 {
			read[denproto.FormatID(ch)] = denproto.FormatID(id)
		}
		closed[denproto.FormatID(ch)] = shut
	}
	rows.Close()
	mentions := map[string]int{}
	rows, err = d.db.QueryContext(ctx, `
		SELECT m.channel_id, count(*) FROM den_mentions m
		LEFT JOIN den_read_states r ON r.member_id = m.member_id AND r.channel_id = m.channel_id
		WHERE m.member_id = ? AND m.message_id > coalesce(r.message_id, 0)
		GROUP BY m.channel_id`, member)
	if err != nil {
		return r, err
	}
	for rows.Next() {
		var ch int64
		var n int
		if err := rows.Scan(&ch, &n); err != nil {
			rows.Close()
			return r, err
		}
		mentions[denproto.FormatID(ch)] = n
	}
	rows.Close()
	for _, ch := range r.Channels {
		if !hasMessages(ch) {
			continue
		}
		r.ReadStates = append(r.ReadStates, denproto.ReadState{
			ChannelID: ch.ID, LastMessage: last[ch.ID].id, LastMessageAt: last[ch.ID].at,
			ReadPosition: read[ch.ID], MentionCount: mentions[ch.ID], Closed: closed[ch.ID],
		})
	}
	if err := d.db.QueryRowContext(ctx, `SELECT seal_check FROM den_members WHERE id = ?`, member).Scan(&r.SealCheck); err != nil {
		return r, err
	}
	if r.DMKeys, err = memberKeys(ctx, d.db, member); err != nil {
		return r, err
	}
	if r.SignedKeys, err = memberSignedKeys(ctx, d.db, member); err != nil {
		return r, err
	}
	r.DeviceRequests = d.memberRequests(member)
	if r.Sounds, err = d.sounds(ctx, d.db); err != nil {
		return r, err
	}
	if r.Emoji, err = d.emojis(ctx, d.db); err != nil {
		return r, err
	}
	if r.Events, err = d.eventsFor(ctx, d.db, member, staff); err != nil {
		return r, err
	}
	return r, nil
}

// newestSeen selects each channel and DM a member sees, as id, and its
// newest message, as newest, at a version of the protocol: with notes,
// their notes. ?1 says they're staff, ?2 is the member, and ?3 says their
// Dens speaks notes. Each newest is a lookup of the (channel_id, id)
// index, where max(id) GROUP BY channel_id would read every message in the
// den, for each of the hundreds of snapshots a den restart sends at once.
var newestSeen = `
	SELECT c.id AS id, (SELECT max(m.id) FROM den_messages m WHERE m.channel_id = c.id) AS newest
	FROM den_channels c
	WHERE (c.kind = 'text' AND ` + channelVisibleSQL("?1", "?2") + `) OR (c.kind = 'dm' AND (c.dm_low = ?2 OR c.dm_high = ?2))
		OR (?3 AND c.kind = 'notes' AND c.notes_of = ?2)`

// lastMessage is a channel's newest message, and when it was sent.
type lastMessage struct {
	id string
	at int64
}

// lastMessages returns the newest message in each channel and DM a member
// sees that has any, by channel, as newestSeen finds them, each with its
// time.
func (d *Den) lastMessages(ctx context.Context, member int64, staff bool, version int) (map[string]lastMessage, error) {
	rows, err := d.db.QueryContext(ctx, `SELECT id, newest, (SELECT created_at FROM den_messages WHERE id = newest) FROM (`+newestSeen+`)`,
		staff, member, version >= denproto.NotesVersion)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	last := map[string]lastMessage{}
	for rows.Next() {
		var ch int64
		var id, at sql.NullInt64
		if err := rows.Scan(&ch, &id, &at); err != nil {
			return nil, err
		}
		if id.Valid {
			last[denproto.FormatID(ch)] = lastMessage{id: denproto.FormatID(id.Int64), at: at.Int64}
		}
	}
	return last, rows.Err()
}

// reader is a member a message counted for in their unread count, in its
// channel: a DM's other member, or one a channel's message mentions, as
// its rows in den_mentions say.
type reader struct{ member, channel int64 }

// readersOf lists the members the messages with the given IDs counted
// for, within tx, before they go.
func readersOf(ctx context.Context, tx *sql.Tx, ids []int64) ([]reader, error) {
	if len(ids) == 0 {
		return nil, nil
	}
	args := make([]any, len(ids))
	for i, id := range ids {
		args[i] = id
	}
	rows, err := tx.QueryContext(ctx, `SELECT DISTINCT member_id, channel_id FROM den_mentions WHERE message_id IN (?`+
		strings.Repeat(", ?", len(ids)-1)+`) ORDER BY channel_id, member_id`, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []reader
	for rows.Next() {
		var r reader
		if err := rows.Scan(&r.member, &r.channel); err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

// passDeleted moves each reader's read position past the messages just
// deleted in their channel, by channel in deleted, as far as they were all
// that lay between it and the next message left, within tx. A client knows
// a channel's newest message only as messages come, so without it a DM
// whose last message went unread, deleted or disappearing, would
// stay unread until the client's next snapshot; one still holding a message
// unread before it stays so.
func passDeleted(ctx context.Context, tx *sql.Tx, readers []reader, deleted map[int64][]int64) error {
	for _, r := range readers {
		if err := passGone(ctx, tx, r.member, r.channel, deleted[r.channel]); err != nil {
			return err
		}
	}
	return nil
}

// passGone moves a member's read position in a channel past the messages
// just deleted there, ids, as far as they were all that lay between it and
// the next message left.
func passGone(ctx context.Context, tx *sql.Tx, member, channel int64, ids []int64) error {
	var pos int64
	err := tx.QueryRowContext(ctx, `SELECT message_id FROM den_read_states WHERE member_id = ? AND channel_id = ?`, member, channel).Scan(&pos)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return err
	}
	var next sql.NullInt64
	if err := tx.QueryRowContext(ctx, `SELECT min(id) FROM den_messages WHERE channel_id = ? AND id > ?`, channel, pos).Scan(&next); err != nil {
		return err
	}
	to := pos
	for _, id := range ids {
		if id > pos && (!next.Valid || id < next.Int64) {
			to = max(to, id)
		}
	}
	if to == pos {
		return nil
	}
	_, err = tx.ExecContext(ctx, `INSERT INTO den_read_states (member_id, channel_id, message_id) VALUES (?, ?, ?)
		ON CONFLICT (member_id, channel_id) DO UPDATE SET message_id = excluded.message_id
		WHERE excluded.message_id > den_read_states.message_id`, member, channel, to)
	return err
}

// publishReaders tells each reader their read state after deletes: their
// unread count without what went, and where passDeleted moved it.
func (d *Den) publishReaders(ctx context.Context, readers []reader) error {
	var errs []error
	for _, r := range readers {
		if err := d.publishReadState(ctx, r.member, r.channel); err != nil && !errors.Is(err, errChannelNotFound) {
			errs = append(errs, err)
		}
	}
	return errors.Join(errs...)
}

// MarkRead moves a member's read position in a channel forward.
func (d *Den) MarkRead(ctx context.Context, s *Session, channelID string, req denproto.ReadRequest) error {
	c, cid, err := d.visibleChannel(ctx, s, channelID)
	if err != nil {
		return err
	}
	if !hasMessages(c) {
		return invalid("only text channels and DMs have a read position")
	}
	mid, err := denproto.ParseID(req.MessageID)
	if err != nil {
		return invalid("message_id: invalid ID")
	}
	res, err := d.db.ExecContext(ctx, `INSERT INTO den_read_states (member_id, channel_id, message_id) VALUES (?, ?, ?)
		ON CONFLICT (member_id, channel_id) DO UPDATE SET message_id = excluded.message_id
		WHERE excluded.message_id > den_read_states.message_id`, s.MemberID, cid, mid)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return nil
	}
	return d.publishReadState(ctx, s.MemberID, cid)
}

// MarkAllRead moves the session's member's read position to the newest
// message in every channel and DM they see, in one write, and tells them
// of each that moved.
func (d *Den) MarkAllRead(ctx context.Context, s *Session) error {
	// The SELECT's WHERE keeps SQLite from reading ON CONFLICT as a join's
	// ON.
	rows, err := d.db.QueryContext(ctx, `INSERT INTO den_read_states (member_id, channel_id, message_id)
		SELECT ?2, id, newest FROM (`+newestSeen+`) WHERE newest IS NOT NULL
		ON CONFLICT (member_id, channel_id) DO UPDATE SET message_id = excluded.message_id
		WHERE excluded.message_id > den_read_states.message_id
		RETURNING channel_id`,
		IsStaff(s.Role), s.MemberID, s.Version >= denproto.NotesVersion)
	if err != nil {
		return err
	}
	var moved []int64
	for rows.Next() {
		var id int64
		if err := rows.Scan(&id); err != nil {
			rows.Close()
			return err
		}
		moved = append(moved, id)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return err
	}
	var errs []error
	for _, id := range moved {
		if err := d.publishReadState(ctx, s.MemberID, id); err != nil && !errors.Is(err, errChannelNotFound) {
			errs = append(errs, err)
		}
	}
	return errors.Join(errs...)
}

// publishReadState tells a member's sessions where they are in a channel.
func (d *Den) publishReadState(ctx context.Context, member, channel int64) error {
	st := denproto.ReadState{ChannelID: denproto.FormatID(channel)}
	var pos sql.NullInt64
	err := d.db.QueryRowContext(ctx, `SELECT message_id, closed FROM den_read_states WHERE member_id = ? AND channel_id = ?`, member, channel).
		Scan(&pos, &st.Closed)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return err
	}
	if pos.Int64 > 0 {
		st.ReadPosition = denproto.FormatID(pos.Int64)
	}
	var kind string
	if err := d.db.QueryRowContext(ctx, `SELECT (SELECT count(*) FROM den_mentions WHERE member_id = ?1 AND channel_id = ?2 AND message_id > ?3),
		coalesce((SELECT kind FROM den_channels WHERE id = ?2), '')`, member, channel, pos.Int64).Scan(&st.MentionCount, &kind); err != nil {
		return err
	}
	// One in the member's notes reaches only the sockets that see them.
	return d.Hub.Publish(denproto.EventReadStateUpdated, st, OnlyMember(member).needs(kindVersion(kind)))
}

package den

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/Data-Corruption/dens.chat/internal/denproto"
)

// nonceWindow is how long a send's nonce makes a retry return the original.
const nonceWindow = 10 * time.Minute

// IsStaff reports whether a role sees staff-only channels.
func IsStaff(role string) bool { return role == denproto.RoleModerator || role == denproto.RoleOwner }

func textAD(id int64) []byte { return []byte("den_messages.text:" + strconv.FormatInt(id, 10)) }

// hasMessages reports whether a channel holds messages: text channels,
// DMs and notes do; voice channels don't.
func hasMessages(c denproto.Channel) bool {
	return c.Kind == denproto.KindText || isPrivate(c)
}

var (
	errChannelNotFound = denproto.Errorf(http.StatusNotFound, denproto.CodeNotFound, "no such channel")
	errMessageNotFound = denproto.Errorf(http.StatusNotFound, denproto.CodeNotFound, "no such message")
	errStaffOnly       = denproto.Errorf(http.StatusForbidden, denproto.CodeForbidden, "only moderators and the owner manage channels")
)

func invalid(format string, args ...any) error {
	return denproto.Errorf(http.StatusBadRequest, denproto.CodeInvalidField, format, args...)
}

// Snapshot --------------------------------------------------------------------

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

type querier interface {
	QueryContext(ctx context.Context, query string, args ...any) (*sql.Rows, error)
	QueryRowContext(ctx context.Context, query string, args ...any) *sql.Row
}

func (d *Den) groups(ctx context.Context, q querier) ([]denproto.Group, error) {
	rows, err := q.QueryContext(ctx, `SELECT id, name, position FROM den_groups ORDER BY position, id`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []denproto.Group{}
	for rows.Next() {
		var g denproto.Group
		var id int64
		if err := rows.Scan(&id, &g.Name, &g.Position); err != nil {
			return nil, err
		}
		g.ID = denproto.FormatID(id)
		out = append(out, g)
	}
	return out, rows.Err()
}

const channelColumns = `id, group_id, name, description, kind, position, staff_only, dm_low, dm_high, bitrate,
	expires_after, expires_by, expires_set_at, notes_of`

func scanChannel(scan func(...any) error) (denproto.Channel, error) {
	var c denproto.Channel
	var id int64
	var group, low, high, bitrate, expiresBy, expiresSet, notesOf sql.NullInt64
	err := scan(&id, &group, &c.Name, &c.Description, &c.Kind, &c.Position, &c.StaffOnly, &low, &high, &bitrate,
		&c.ExpiresAfter, &expiresBy, &expiresSet, &notesOf)
	c.ID = denproto.FormatID(id)
	c.Bitrate = int(bitrate.Int64)
	if low.Valid && high.Valid {
		c.Members = []string{denproto.FormatID(low.Int64), denproto.FormatID(high.Int64)}
	}
	// A member's notes name them alone.
	if notesOf.Valid {
		c.Members = []string{denproto.FormatID(notesOf.Int64)}
	}
	if group.Valid {
		g := denproto.FormatID(group.Int64)
		c.GroupID = &g
	}
	// Who last set a DM's time, and when.
	if expiresBy.Valid && expiresSet.Valid {
		c.ExpiresSet = &denproto.ExpirySet{By: denproto.FormatID(expiresBy.Int64), At: expiresSet.Int64}
	}
	return c, err
}

// channels lists the channels a member can see, without DMs.
func (d *Den) channels(ctx context.Context, q querier, member int64, staff bool) ([]denproto.Channel, error) {
	return d.queryChannels(ctx, q, `SELECT `+channelColumns+` FROM den_channels c
		WHERE c.kind IN ('text', 'voice') AND `+channelVisibleSQL("?1", "?2")+` ORDER BY coalesce(c.group_id, 0), c.position, c.id`, staff, member)
}

// dms lists a member's DMs.
func (d *Den) dms(ctx context.Context, q querier, member int64) ([]denproto.Channel, error) {
	return d.queryChannels(ctx, q, `SELECT `+channelColumns+` FROM den_channels
		WHERE kind = 'dm' AND (dm_low = ?1 OR dm_high = ?1) ORDER BY id`, member)
}

func (d *Den) queryChannels(ctx context.Context, q querier, query string, args ...any) ([]denproto.Channel, error) {
	rows, err := q.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	out := []denproto.Channel{}
	var ids []int64
	for rows.Next() {
		c, err := scanChannel(rows.Scan)
		if err != nil {
			rows.Close()
			return nil, err
		}
		if c.Kind == denproto.KindText || c.Kind == denproto.KindVoice {
			if id, err := denproto.ParseID(c.ID); err == nil {
				ids = append(ids, id)
			}
		}
		out = append(out, c)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}
	if len(ids) > 0 {
		roleMap, err := channelRoleIDs(ctx, q, ids)
		if err != nil {
			return nil, err
		}
		for i := range out {
			if id, err := denproto.ParseID(out[i].ID); err == nil {
				out[i].RoleIDs = roleMap[id]
			}
		}
	}
	return out, nil
}

// channel reads a channel.
func (d *Den) channel(ctx context.Context, q querier, id int64) (denproto.Channel, error) {
	c, err := scanChannel(q.QueryRowContext(ctx, `SELECT `+channelColumns+` FROM den_channels WHERE id = ?`, id).Scan)
	if errors.Is(err, sql.ErrNoRows) {
		return c, errChannelNotFound
	}
	if err != nil {
		return c, err
	}
	if c.Kind == denproto.KindText || c.Kind == denproto.KindVoice {
		roleMap, err := channelRoleIDs(ctx, q, []int64{id})
		if err != nil {
			return c, err
		}
		c.RoleIDs = roleMap[id]
	}
	return c, nil
}

// visibleChannel returns a channel the session can see, or not found.
func (d *Den) visibleChannel(ctx context.Context, s *Session, id string) (denproto.Channel, int64, error) {
	cid, err := denproto.ParseID(id)
	if err != nil {
		return denproto.Channel{}, 0, errChannelNotFound
	}
	c, err := d.channel(ctx, d.db, cid)
	if err != nil {
		return c, 0, err
	}
	ok, err := d.sees(ctx, d.db, c, s)
	if err != nil {
		return c, 0, err
	}
	if !ok {
		return c, 0, errChannelNotFound
	}
	return c, cid, nil
}

// visible reports whether a member without custom roles can see a channel: a
// DM only its two members, notes only their member, a staff-only or
// role-gated channel only staff, and any other channel anyone.
func visible(c denproto.Channel, member int64, staff bool) bool {
	switch {
	case isPrivate(c):
		return slices.Contains(c.Members, denproto.FormatID(member))
	case c.StaffOnly || len(c.RoleIDs) > 0:
		return staff
	}
	return true
}

// Ordering --------------------------------------------------------------------

// siblings lists a channel list (a group's, or the ungrouped one) in order.
func siblings(ctx context.Context, tx *sql.Tx, group *int64) ([]int64, error) {
	var rows *sql.Rows
	var err error
	if group == nil {
		rows, err = tx.QueryContext(ctx, `SELECT id FROM den_channels WHERE group_id IS NULL AND kind IN ('text', 'voice') ORDER BY position, id`)
	} else {
		rows, err = tx.QueryContext(ctx, `SELECT id FROM den_channels WHERE group_id = ? ORDER BY position, id`, *group)
	}
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var ids []int64
	for rows.Next() {
		var id int64
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		ids = append(ids, id)
	}
	return ids, rows.Err()
}

// insertAt puts id into ids at position (clamped; nil appends).
func insertAt(ids []int64, id int64, position *int) []int64 {
	at := len(ids)
	if position != nil {
		at = max(0, min(*position, len(ids)))
	}
	ids = append(ids, 0)
	copy(ids[at+1:], ids[at:])
	ids[at] = id
	return ids
}

func without(ids []int64, id int64) []int64 {
	out := ids[:0:0]
	for _, x := range ids {
		if x != id {
			out = append(out, x)
		}
	}
	return out
}

func renumber(ctx context.Context, tx *sql.Tx, table string, ids []int64) error {
	for i, id := range ids {
		if _, err := tx.ExecContext(ctx, `UPDATE `+table+` SET position = ? WHERE id = ?`, i, id); err != nil {
			return err
		}
	}
	return nil
}

// reorderedList is a channel list's new order, to announce.
type reorderedList struct {
	group *int64
	ids   []int64
}

// publishReorders announces channel lists: in full to staff, and without
// restricted (staff-only or role-gated) channels to non-staff so members never
// learn a hidden channel exists. When refreshRoles is true and a reordered
// list contains role-gated channels, non-staff holding those roles receive a
// targeted snapshot so their channel order stays exact.
func (d *Den) publishReorders(ctx context.Context, lists []reorderedList, refreshRoles bool) error {
	hidden := map[int64]bool{}
	rows, err := d.db.QueryContext(ctx, `SELECT id FROM den_channels WHERE staff_only = 1`)
	if err != nil {
		return err
	}
	for rows.Next() {
		var id int64
		if err := rows.Scan(&id); err != nil {
			rows.Close()
			return err
		}
		hidden[id] = true
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return err
	}
	chanRoles := map[int64][]int64{}
	rows, err = d.db.QueryContext(ctx, `SELECT channel_id, role_id FROM den_channel_roles`)
	if err != nil {
		return err
	}
	for rows.Next() {
		var cid, rid int64
		if err := rows.Scan(&cid, &rid); err != nil {
			rows.Close()
			return err
		}
		chanRoles[cid] = append(chanRoles[cid], rid)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return err
	}
	var roleMask uint64
	for _, l := range lists {
		var group *string
		if l.group != nil {
			g := denproto.FormatID(*l.group)
			group = &g
		}
		all, public := []string{}, []string{}
		for _, id := range l.ids {
			all = append(all, denproto.FormatID(id))
			if rids := chanRoles[id]; len(rids) > 0 {
				roleMask |= d.Hub.Mask(rids)
			} else if !hidden[id] {
				public = append(public, denproto.FormatID(id))
			}
		}
		if err := d.Hub.Publish(denproto.EventChannelsReordered, denproto.ChannelsReordered{GroupID: group, ChannelIDs: all}, Staff); err != nil {
			return err
		}
		if err := d.Hub.Publish(denproto.EventChannelsReordered, denproto.ChannelsReordered{GroupID: group, ChannelIDs: public}, NonStaff); err != nil {
			return err
		}
	}
	if refreshRoles && roleMask != 0 {
		d.Hub.RefreshChannelVisibility(false, false, roleMask, roleMask)
	}
	return nil
}

func sameGroup(a, b *int64) bool {
	return (a == nil && b == nil) || (a != nil && b != nil && *a == *b)
}

// Channels --------------------------------------------------------------------

func (d *Den) checkChannelFields(ctx context.Context, req denproto.ChannelRequest, kind string) (group *int64, err error) {
	if req.Name != nil {
		if *req.Name, err = denproto.CleanName(*req.Name, denproto.MaxNameRunes); err != nil {
			return nil, invalid("name: %v", err)
		}
	}
	if req.Description != nil {
		if kind != denproto.KindText && *req.Description != "" {
			return nil, invalid("only text channels have descriptions")
		}
		*req.Description = denproto.CleanLinks(*req.Description)
		if err := denproto.CheckDescription(*req.Description); err != nil {
			return nil, invalid("description: %v", err)
		}
	}
	if req.Bitrate != nil {
		if kind != denproto.KindVoice {
			return nil, invalid("only voice channels have a bitrate")
		}
		if err := denproto.CheckVoiceBitrate(*req.Bitrate); err != nil {
			return nil, invalid("bitrate: %v", err)
		}
	}
	if req.GroupID != nil && *req.GroupID != "" {
		g, err := denproto.ParseID(*req.GroupID)
		if err != nil {
			return nil, invalid("no such group")
		}
		var n int
		if err := d.db.QueryRowContext(ctx, `SELECT count(*) FROM den_groups WHERE id = ?`, g).Scan(&n); err != nil {
			return nil, err
		}
		if n == 0 {
			return nil, invalid("no such group")
		}
		group = &g
	}
	return group, nil
}

// CreateChannel adds a channel. Only the owner may until roles land.
func (d *Den) CreateChannel(ctx context.Context, s *Session, req denproto.ChannelRequest) (denproto.Channel, error) {
	if !IsStaff(s.Role) {
		return denproto.Channel{}, errStaffOnly
	}
	kind := req.Kind
	if kind == "" {
		kind = denproto.KindText
	}
	if kind != denproto.KindText && kind != denproto.KindVoice {
		return denproto.Channel{}, invalid("kind must be text or voice")
	}
	if req.Name == nil {
		return denproto.Channel{}, invalid("a channel needs a name")
	}
	group, err := d.checkChannelFields(ctx, req, kind)
	if err != nil {
		return denproto.Channel{}, err
	}
	description := ""
	if req.Description != nil {
		description = *req.Description
	}
	staffOnly := req.StaffOnly != nil && *req.StaffOnly
	var roleIDs []int64
	if req.RoleIDs != nil {
		if roleIDs, err = parseRoleIDs(*req.RoleIDs); err != nil {
			return denproto.Channel{}, err
		}
	}
	if staffOnly && len(roleIDs) > 0 {
		return denproto.Channel{}, invalid("a staff-only channel takes no roles")
	}
	// A voice channel's call goes at the default bitrate unless staff set
	// another; other channels have none.
	var bitrate *int
	if kind == denproto.KindVoice {
		b := denproto.DefaultVoiceBitrate
		if req.Bitrate != nil {
			b = *req.Bitrate
		}
		bitrate = &b
	}
	var c denproto.Channel
	var order []int64
	err = d.tx(ctx, func(tx *sql.Tx) error {
		var n int
		if err := tx.QueryRowContext(ctx, `SELECT count(*) FROM den_channels WHERE kind IN ('text', 'voice')`).Scan(&n); err != nil {
			return err
		}
		if n >= denproto.MaxChannels {
			return invalid("a den has at most %d channels", denproto.MaxChannels)
		}
		if err := checkRolesExist(ctx, tx, roleIDs); err != nil {
			return err
		}
		res, err := tx.ExecContext(ctx, `INSERT INTO den_channels (group_id, name, description, kind, position, staff_only, created_at, bitrate)
			VALUES (?, ?, ?, ?, 0, ?, ?, ?)`, group, *req.Name, description, kind, staffOnly, d.now().UnixMilli(), bitrate)
		if err != nil {
			return err
		}
		id, err := res.LastInsertId()
		if err != nil {
			return err
		}
		if len(roleIDs) > 0 {
			if err := setChannelRoles(ctx, tx, id, roleIDs); err != nil {
				return err
			}
		}
		ids, err := siblings(ctx, tx, group)
		if err != nil {
			return err
		}
		order = insertAt(without(ids, id), id, req.Position)
		if err := renumber(ctx, tx, "den_channels", order); err != nil {
			return err
		}
		if c, err = d.channel(ctx, tx, id); err != nil {
			return err
		}
		return d.audit(ctx, tx, auditLine{kind: denproto.AuditChannelCreated, by: s.MemberID, details: denproto.AuditDetails{ChannelID: c.ID, Channel: c.Name}})
	})
	if err != nil {
		return c, err
	}
	d.audited()
	if len(c.RoleIDs) > 0 {
		// Non-staff holding one of the channel's roles may not yet have those
		// roles in their snapshot, so give them a targeted refresh.
		if err := d.Hub.Publish(denproto.EventChannelCreated, c, Staff); err != nil {
			return c, err
		}
		if err := d.publishReorders(ctx, []reorderedList{{group, order}}, false); err != nil {
			return c, err
		}
		d.Hub.RefreshChannelVisibility(false, false, 0, d.channelMask(c))
		return c, nil
	}
	if err := d.Hub.Publish(denproto.EventChannelCreated, c, d.audienceOf(c)); err != nil {
		return c, err
	}
	return c, d.publishReorders(ctx, []reorderedList{{group, order}}, true)
}

// UpdateChannel changes a channel: its name, description, group,
// position or visibility, or a voice channel's bitrate.
func (d *Den) UpdateChannel(ctx context.Context, s *Session, id string, req denproto.ChannelRequest) (denproto.Channel, error) {
	if !IsStaff(s.Role) {
		return denproto.Channel{}, errStaffOnly
	}
	cid, err := denproto.ParseID(id)
	if err != nil {
		return denproto.Channel{}, errChannelNotFound
	}
	before, err := d.channel(ctx, d.db, cid)
	if err != nil {
		return before, err
	}
	if isPrivate(before) {
		return denproto.Channel{}, errChannelNotFound
	}
	group, err := d.checkChannelFields(ctx, req, before.Kind)
	if err != nil {
		return before, err
	}
	var roleIDs []int64
	if req.RoleIDs != nil {
		if roleIDs, err = parseRoleIDs(*req.RoleIDs); err != nil {
			return before, err
		}
	}
	if req.StaffOnly != nil && *req.StaffOnly && len(roleIDs) > 0 {
		return before, invalid("a staff-only channel takes no roles")
	}
	var oldGroup *int64
	if before.GroupID != nil {
		g, _ := denproto.ParseID(*before.GroupID)
		oldGroup = &g
	}
	newGroup := oldGroup
	if req.GroupID != nil {
		newGroup = group
	}
	moving := !sameGroup(oldGroup, newGroup) || req.Position != nil
	var after denproto.Channel
	var lists []reorderedList
	var changes []denproto.AuditChange
	err = d.tx(ctx, func(tx *sql.Tx) error {
		if req.Name != nil {
			if _, err := tx.ExecContext(ctx, `UPDATE den_channels SET name = ? WHERE id = ?`, *req.Name, cid); err != nil {
				return err
			}
		}
		if req.Description != nil {
			if _, err := tx.ExecContext(ctx, `UPDATE den_channels SET description = ? WHERE id = ?`, *req.Description, cid); err != nil {
				return err
			}
		}
		switch {
		case req.StaffOnly != nil && *req.StaffOnly:
			if _, err := tx.ExecContext(ctx, `UPDATE den_channels SET staff_only = 1 WHERE id = ?`, cid); err != nil {
				return err
			}
			if err := setChannelRoles(ctx, tx, cid, nil); err != nil {
				return err
			}
		case req.RoleIDs != nil && len(roleIDs) > 0:
			if err := checkRolesExist(ctx, tx, roleIDs); err != nil {
				return err
			}
			if _, err := tx.ExecContext(ctx, `UPDATE den_channels SET staff_only = 0 WHERE id = ?`, cid); err != nil {
				return err
			}
			if err := setChannelRoles(ctx, tx, cid, roleIDs); err != nil {
				return err
			}
		case req.RoleIDs != nil:
			if err := setChannelRoles(ctx, tx, cid, nil); err != nil {
				return err
			}
			if req.StaffOnly != nil {
				if _, err := tx.ExecContext(ctx, `UPDATE den_channels SET staff_only = ? WHERE id = ?`, *req.StaffOnly, cid); err != nil {
					return err
				}
			}
		case req.StaffOnly != nil:
			if _, err := tx.ExecContext(ctx, `UPDATE den_channels SET staff_only = ? WHERE id = ?`, *req.StaffOnly, cid); err != nil {
				return err
			}
		}
		if req.Bitrate != nil {
			if _, err := tx.ExecContext(ctx, `UPDATE den_channels SET bitrate = ? WHERE id = ?`, *req.Bitrate, cid); err != nil {
				return err
			}
		}
		if moving {
			if _, err := tx.ExecContext(ctx, `UPDATE den_channels SET group_id = ? WHERE id = ?`, newGroup, cid); err != nil {
				return err
			}
			if !sameGroup(oldGroup, newGroup) {
				old, err := siblings(ctx, tx, oldGroup)
				if err != nil {
					return err
				}
				old = without(old, cid)
				if err := renumber(ctx, tx, "den_channels", old); err != nil {
					return err
				}
				lists = append(lists, reorderedList{oldGroup, old})
			}
			ids, err := siblings(ctx, tx, newGroup)
			if err != nil {
				return err
			}
			position := req.Position
			if position == nil && sameGroup(oldGroup, newGroup) {
				position = &before.Position
			}
			order := insertAt(without(ids, cid), cid, position)
			if err := renumber(ctx, tx, "den_channels", order); err != nil {
				return err
			}
			lists = append(lists, reorderedList{newGroup, order})
		}
		if after, err = d.channel(ctx, tx, cid); err != nil {
			return err
		}
		// A move within its list alone writes no line: it changes nothing
		// anyone sees or reads.
		if changes, err = channelChanges(ctx, tx, before, after); err != nil || len(changes) == 0 {
			return err
		}
		return d.audit(ctx, tx, auditLine{kind: denproto.AuditChannelUpdated, by: s.MemberID,
			details: denproto.AuditDetails{ChannelID: after.ID, Channel: after.Name, Changes: changes}})
	})
	if err != nil {
		return after, err
	}
	if len(changes) > 0 {
		d.audited()
	}
	if before.Bitrate != after.Bitrate {
		d.callBitrateChanged(after)
	}
	visChanged := before.StaffOnly != after.StaffOnly || !slices.Equal(before.RoleIDs, after.RoleIDs)
	if visChanged {
		d.channelChanged(after, false)
		// Members who could see the channel lose it, or members who
		// couldn't gain it with its history: a targeted snapshot covers both,
		// and its events, which follow it.
		if err := d.Hub.Publish(denproto.EventChannelUpdated, after, Staff); err != nil {
			return after, err
		}
		if err := d.publishReorders(ctx, lists, false); err != nil {
			return after, err
		}
		if err := d.publishChannelEvents(ctx, cid); err != nil {
			return after, err
		}
		oldEveryone := !before.StaffOnly && len(before.RoleIDs) == 0
		newEveryone := !after.StaffOnly && len(after.RoleIDs) == 0
		d.Hub.RefreshChannelVisibility(oldEveryone, newEveryone, d.channelMask(before), d.channelMask(after))
		return after, nil
	}
	if err := d.Hub.Publish(denproto.EventChannelUpdated, after, d.audienceOf(after)); err != nil {
		return after, err
	}
	return after, d.publishReorders(ctx, lists, true)
}

// DeleteChannel removes a channel and all its messages, and a voice
// channel's events to come, its live one ending.
func (d *Den) DeleteChannel(ctx context.Context, s *Session, id string) error {
	if !IsStaff(s.Role) {
		return errStaffOnly
	}
	cid, err := denproto.ParseID(id)
	if err != nil {
		return errChannelNotFound
	}
	c, err := d.channel(ctx, d.db, cid)
	if err != nil {
		return err
	}
	if isPrivate(c) {
		return errChannelNotFound
	}
	var group *int64
	if c.GroupID != nil {
		g, _ := denproto.ParseID(*c.GroupID)
		group = &g
	}
	var order []int64
	var blobs [][]byte
	var events eventsGone
	d.calendar.Lock()
	defer d.calendar.Unlock()
	err = d.tx(ctx, func(tx *sql.Tx) error {
		if _, blobs, err = filesOf(ctx, tx, `m.channel_id = ?`, cid); err != nil {
			return err
		}
		var banners [][]byte
		if events, banners, err = d.channelEvents(ctx, tx, cid); err != nil {
			return err
		}
		blobs = append(blobs, banners...)
		if _, err := tx.ExecContext(ctx, `DELETE FROM den_channels WHERE id = ?`, cid); err != nil {
			return err
		}
		ids, err := siblings(ctx, tx, group)
		if err != nil {
			return err
		}
		order = ids
		if err := renumber(ctx, tx, "den_channels", order); err != nil {
			return err
		}
		return d.audit(ctx, tx, auditLine{kind: denproto.AuditChannelDeleted, by: s.MemberID, details: denproto.AuditDetails{ChannelID: c.ID, Channel: c.Name}})
	})
	if err != nil {
		return err
	}
	d.audited()
	d.files.remove(blobs)
	d.channelChanged(c, true)
	if err := d.publishGone(ctx, events); err != nil {
		return err
	}
	if len(c.RoleIDs) > 0 {
		if err := d.Hub.Publish(denproto.EventChannelDeleted, denproto.ChannelDeleted{ID: c.ID}, Staff); err != nil {
			return err
		}
		if err := d.publishReorders(ctx, []reorderedList{{group, order}}, false); err != nil {
			return err
		}
		d.Hub.RefreshChannelVisibility(false, false, d.channelMask(c), 0)
		return nil
	}
	if err := d.Hub.Publish(denproto.EventChannelDeleted, denproto.ChannelDeleted{ID: c.ID}, d.audienceOf(c)); err != nil {
		return err
	}
	return d.publishReorders(ctx, []reorderedList{{group, order}}, true)
}

// Groups ----------------------------------------------------------------------

func groupOrder(ctx context.Context, tx *sql.Tx) ([]int64, error) {
	rows, err := tx.QueryContext(ctx, `SELECT id FROM den_groups ORDER BY position, id`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var ids []int64
	for rows.Next() {
		var id int64
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		ids = append(ids, id)
	}
	return ids, rows.Err()
}

func (d *Den) publishGroupOrder(order []int64) error {
	ids := make([]string, len(order))
	for i, id := range order {
		ids[i] = denproto.FormatID(id)
	}
	return d.Hub.Publish(denproto.EventGroupsReordered, denproto.GroupsReordered{GroupIDs: ids}, Everyone)
}

func (d *Den) group(ctx context.Context, q querier, id int64) (denproto.Group, error) {
	g := denproto.Group{ID: denproto.FormatID(id)}
	err := q.QueryRowContext(ctx, `SELECT name, position FROM den_groups WHERE id = ?`, id).Scan(&g.Name, &g.Position)
	if errors.Is(err, sql.ErrNoRows) {
		return g, denproto.Errorf(http.StatusNotFound, denproto.CodeNotFound, "no such group")
	}
	return g, err
}

// CreateGroup adds a channel group.
func (d *Den) CreateGroup(ctx context.Context, s *Session, req denproto.GroupRequest) (denproto.Group, error) {
	if !IsStaff(s.Role) {
		return denproto.Group{}, errStaffOnly
	}
	if req.Name == nil {
		return denproto.Group{}, invalid("a group needs a name")
	}
	name, err := denproto.CleanName(*req.Name, denproto.MaxNameRunes)
	if err != nil {
		return denproto.Group{}, invalid("name: %v", err)
	}
	var g denproto.Group
	var order []int64
	err = d.tx(ctx, func(tx *sql.Tx) error {
		ids, err := groupOrder(ctx, tx)
		if err != nil {
			return err
		}
		if len(ids) >= denproto.MaxGroups {
			return invalid("a den has at most %d groups", denproto.MaxGroups)
		}
		res, err := tx.ExecContext(ctx, `INSERT INTO den_groups (name, position) VALUES (?, 0)`, name)
		if err != nil {
			return err
		}
		id, err := res.LastInsertId()
		if err != nil {
			return err
		}
		order = insertAt(ids, id, req.Position)
		if err := renumber(ctx, tx, "den_groups", order); err != nil {
			return err
		}
		if g, err = d.group(ctx, tx, id); err != nil {
			return err
		}
		return d.audit(ctx, tx, auditLine{kind: denproto.AuditGroupCreated, by: s.MemberID, details: denproto.AuditDetails{Ref: g.ID, Name: g.Name}})
	})
	if err != nil {
		return g, err
	}
	d.audited()
	if err := d.Hub.Publish(denproto.EventGroupCreated, g, Everyone); err != nil {
		return g, err
	}
	return g, d.publishGroupOrder(order)
}

// UpdateGroup renames or moves a group.
func (d *Den) UpdateGroup(ctx context.Context, s *Session, id string, req denproto.GroupRequest) (denproto.Group, error) {
	if !IsStaff(s.Role) {
		return denproto.Group{}, errStaffOnly
	}
	gid, err := denproto.ParseID(id)
	if err != nil {
		return denproto.Group{}, denproto.Errorf(http.StatusNotFound, denproto.CodeNotFound, "no such group")
	}
	if req.Name != nil {
		if *req.Name, err = denproto.CleanName(*req.Name, denproto.MaxNameRunes); err != nil {
			return denproto.Group{}, invalid("name: %v", err)
		}
	}
	var g, was denproto.Group
	var order []int64
	err = d.tx(ctx, func(tx *sql.Tx) error {
		if was, err = d.group(ctx, tx, gid); err != nil {
			return err
		}
		if req.Name != nil {
			if _, err := tx.ExecContext(ctx, `UPDATE den_groups SET name = ? WHERE id = ?`, *req.Name, gid); err != nil {
				return err
			}
		}
		if req.Position != nil {
			ids, err := groupOrder(ctx, tx)
			if err != nil {
				return err
			}
			order = insertAt(without(ids, gid), gid, req.Position)
			if err := renumber(ctx, tx, "den_groups", order); err != nil {
				return err
			}
		}
		if g, err = d.group(ctx, tx, gid); err != nil || g.Name == was.Name {
			return err
		}
		return d.audit(ctx, tx, auditLine{kind: denproto.AuditGroupUpdated, by: s.MemberID, details: denproto.AuditDetails{Ref: g.ID, Name: g.Name,
			Changes: []denproto.AuditChange{{Field: "name", From: was.Name, To: g.Name}}}})
	})
	if err != nil {
		return g, err
	}
	if g.Name != was.Name {
		d.audited()
	}
	if err := d.Hub.Publish(denproto.EventGroupUpdated, g, Everyone); err != nil {
		return g, err
	}
	if order != nil {
		return g, d.publishGroupOrder(order)
	}
	return g, nil
}

// DeleteGroup removes a group. Its channels move to the end of the
// ungrouped list.
func (d *Den) DeleteGroup(ctx context.Context, s *Session, id string) error {
	if !IsStaff(s.Role) {
		return errStaffOnly
	}
	gid, err := denproto.ParseID(id)
	if err != nil {
		return denproto.Errorf(http.StatusNotFound, denproto.CodeNotFound, "no such group")
	}
	var groups, ungrouped []int64
	err = d.tx(ctx, func(tx *sql.Tx) error {
		g, err := d.group(ctx, tx, gid)
		if err != nil {
			return err
		}
		if err := d.audit(ctx, tx, auditLine{kind: denproto.AuditGroupDeleted, by: s.MemberID, details: denproto.AuditDetails{Ref: g.ID, Name: g.Name}}); err != nil {
			return err
		}
		// Take both lists before the delete: ON DELETE SET NULL ungroups
		// the moved channels with positions that collide with the others.
		moved, err := siblings(ctx, tx, &gid)
		if err != nil {
			return err
		}
		existing, err := siblings(ctx, tx, nil)
		if err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `DELETE FROM den_groups WHERE id = ?`, gid); err != nil {
			return err
		}
		ungrouped = append(existing, moved...)
		if err := renumber(ctx, tx, "den_channels", ungrouped); err != nil {
			return err
		}
		if groups, err = groupOrder(ctx, tx); err != nil {
			return err
		}
		return renumber(ctx, tx, "den_groups", groups)
	})
	if err != nil {
		return err
	}
	d.audited()
	if err := d.Hub.Publish(denproto.EventGroupDeleted, denproto.ChannelDeleted{ID: denproto.FormatID(gid)}, Everyone); err != nil {
		return err
	}
	if err := d.publishReorders(ctx, []reorderedList{{nil, ungrouped}}, true); err != nil {
		return err
	}
	return d.publishGroupOrder(groups)
}

// Messages --------------------------------------------------------------------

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
	err = d.tx(ctx, func(tx *sql.Tx) error {
		var err error
		if readers, err = readersOf(ctx, tx, []int64{mid}); err != nil {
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
	return d.publishReaders(ctx, readers)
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

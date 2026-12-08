package den

import (
	"context"
	"database/sql"
	"errors"
	"net/http"
	"slices"

	"github.com/Data-Corruption/dens.chat/internal/denproto"
)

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
	var held []int64
	d.calendar.Lock()
	defer d.calendar.Unlock()
	err = d.tx(ctx, func(tx *sql.Tx) error {
		if _, blobs, err = filesOf(ctx, tx, `m.channel_id = ?`, cid); err != nil {
			return err
		}
		if held, err = collectionsHolding(ctx, tx, `m.channel_id = ?`, cid); err != nil {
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
	if err := d.publishCounts(ctx, held); err != nil {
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

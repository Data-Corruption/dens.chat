package den

import (
	"context"
	"database/sql"
	"errors"
	"net/http"

	"github.com/Data-Corruption/dens.chat/internal/denproto"
)

// Collection links: a personal collection's saves of other dens' messages,
// kept in den_collection_links as a den's ID, a channel, a message and when.
// The den checks a link's shape and nothing else, since it can't know the
// other den or its message. A link goes with its collection, by the cascade.

var errCollectionLinkNotFound = denproto.Errorf(http.StatusNotFound, denproto.CodeNotFound, "that message is not in this collection")

// linkedCollection loads a personal collection of the session's member for
// its links. Another member's, or a shared one in a channel they don't see,
// is not found, as with items; a shared one they see takes no link.
func (d *Den) linkedCollection(ctx context.Context, q querier, s *Session, collectionID string) (storedCollection, error) {
	colID, err := denproto.ParseID(collectionID)
	if err != nil {
		return storedCollection{}, errCollectionNotFound
	}
	col, err := d.loadCollection(ctx, q, colID)
	if err != nil {
		return storedCollection{}, err
	}
	if col.isShared() {
		ch, err := d.channel(ctx, q, col.channelID.Int64)
		if err != nil {
			return storedCollection{}, errCollectionNotFound
		}
		ok, err := d.sees(ctx, q, ch, s)
		if err != nil {
			return storedCollection{}, err
		}
		if !ok {
			return storedCollection{}, errCollectionNotFound
		}
		return storedCollection{}, invalid("a shared collection holds its channel's messages alone")
	}
	if !col.ownerID.Valid || col.ownerID.Int64 != s.MemberID {
		return storedCollection{}, errCollectionNotFound
	}
	return col, nil
}

// linkKey parses the den and message a route's path names for a link:
// another den's ID, since this den's own messages are items, and a message
// ID.
func (d *Den) linkKey(denID, messageID string) (denproto.Bytes, int64, error) {
	id, err := denproto.ParseBytes(denID, denproto.IDSize)
	if err != nil {
		return nil, 0, invalid("den_id must be a den's ID")
	}
	if info, _ := d.Info(); denproto.Equal(id, info.ID) {
		return nil, 0, invalid("den_id names this den, whose messages are items")
	}
	mid, err := denproto.ParseID(messageID)
	if err != nil {
		return nil, 0, invalid("message_id must be a message ID")
	}
	return id, mid, nil
}

func countLinks(ctx context.Context, q querier, colID int64) (int, error) {
	var n int
	err := q.QueryRowContext(ctx, `SELECT `+collectionLinksSQL("?"), colID).Scan(&n)
	return n, err
}

// CollectionLinks returns a personal collection and all its links, newest
// saved first.
func (d *Den) CollectionLinks(ctx context.Context, s *Session, collectionID string) (denproto.CollectionLinks, error) {
	var out denproto.CollectionLinks
	err := d.readTx(ctx, func(tx *sql.Tx) error {
		col, err := d.linkedCollection(ctx, tx, s, collectionID)
		if err != nil {
			return err
		}
		rows, err := tx.QueryContext(ctx, `SELECT den_id, channel_id, message_id, added_at FROM den_collection_links
			WHERE collection_id = ? ORDER BY added_at DESC, den_id, message_id`, col.id)
		if err != nil {
			return err
		}
		defer rows.Close()
		links := []denproto.CollectionLink{}
		for rows.Next() {
			var l denproto.CollectionLink
			var den []byte
			var channel, message int64
			if err := rows.Scan(&den, &channel, &message, &l.AddedAt); err != nil {
				return err
			}
			l.DenID, l.ChannelID, l.MessageID = den, denproto.FormatID(channel), denproto.FormatID(message)
			links = append(links, l)
		}
		if err := rows.Err(); err != nil {
			return err
		}
		count, err := d.visibleCollectionCount(ctx, tx, col.id, IsStaff(s.Role), s.MemberID, s.Version >= denproto.NotesVersion, d.now().UnixMilli())
		if err != nil {
			return err
		}
		col.links = len(links)
		out = denproto.CollectionLinks{Collection: col.wire(count), Links: links}
		return nil
	})
	return out, err
}

// AddCollectionLink saves another den's message in a personal collection.
// The same link again answers as it did, with when it was first saved, and
// tells nobody.
func (d *Den) AddCollectionLink(ctx context.Context, s *Session, collectionID string, req denproto.CollectionLinkRequest) (denproto.CollectionLinkEvent, error) {
	d.collections.Lock()
	defer d.collections.Unlock()

	col, err := d.linkedCollection(ctx, d.db, s, collectionID)
	if err != nil {
		return denproto.CollectionLinkEvent{}, err
	}
	info, _ := d.Info()
	if err := denproto.CheckCollectionLink(denproto.CollectionLink{DenID: req.DenID, ChannelID: req.ChannelID, MessageID: req.MessageID}, info.ID); err != nil {
		return denproto.CollectionLinkEvent{}, invalid("%v", err)
	}
	channel, _ := denproto.ParseID(req.ChannelID)
	message, _ := denproto.ParseID(req.MessageID)
	den := []byte(req.DenID)
	now := d.now().UnixMilli()
	var addedAt int64
	var links int
	var inserted bool
	err = d.tx(ctx, func(tx *sql.Tx) error {
		err := tx.QueryRowContext(ctx, `SELECT channel_id, added_at FROM den_collection_links WHERE collection_id = ? AND den_id = ? AND message_id = ?`,
			col.id, den, message).Scan(&channel, &addedAt)
		switch {
		case errors.Is(err, sql.ErrNoRows):
			held, err := collectionHeld(ctx, tx, col.id, now)
			if err != nil {
				return err
			}
			if held >= denproto.MaxCollectionItems {
				return invalid("a collection holds at most %d messages", denproto.MaxCollectionItems)
			}
			if _, err := tx.ExecContext(ctx, `INSERT INTO den_collection_links (collection_id, den_id, channel_id, message_id, added_at) VALUES (?, ?, ?, ?, ?)`,
				col.id, den, channel, message, now); err != nil {
				return err
			}
			addedAt, inserted = now, true
		case err != nil:
			return err
		}
		links, err = countLinks(ctx, tx, col.id)
		return err
	})
	if err != nil {
		return denproto.CollectionLinkEvent{}, err
	}
	ev := denproto.CollectionLinkEvent{
		CollectionID: denproto.FormatID(col.id),
		DenID:        den,
		ChannelID:    denproto.FormatID(channel),
		MessageID:    denproto.FormatID(message),
		AddedAt:      addedAt,
		Links:        links,
	}
	if !inserted {
		return ev, nil
	}
	if err := d.Hub.Publish(denproto.EventCollectionLinkAdded, ev, OnlyMember(s.MemberID)); err != nil {
		return ev, err
	}
	d.log.Infof("Member %d added a link to collection %d", s.MemberID, col.id)
	return ev, nil
}

// RemoveCollectionLink takes a link out of a personal collection.
func (d *Den) RemoveCollectionLink(ctx context.Context, s *Session, collectionID, denID, messageID string) (denproto.CollectionLinkEvent, error) {
	d.collections.Lock()
	defer d.collections.Unlock()

	col, err := d.linkedCollection(ctx, d.db, s, collectionID)
	if err != nil {
		return denproto.CollectionLinkEvent{}, err
	}
	den, message, err := d.linkKey(denID, messageID)
	if err != nil {
		return denproto.CollectionLinkEvent{}, err
	}
	var channel int64
	var links int
	err = d.tx(ctx, func(tx *sql.Tx) error {
		err := tx.QueryRowContext(ctx, `DELETE FROM den_collection_links WHERE collection_id = ? AND den_id = ? AND message_id = ? RETURNING channel_id`,
			col.id, []byte(den), message).Scan(&channel)
		if errors.Is(err, sql.ErrNoRows) {
			return errCollectionLinkNotFound
		}
		if err != nil {
			return err
		}
		links, err = countLinks(ctx, tx, col.id)
		return err
	})
	if err != nil {
		return denproto.CollectionLinkEvent{}, err
	}
	ev := denproto.CollectionLinkEvent{
		CollectionID: denproto.FormatID(col.id),
		DenID:        den,
		ChannelID:    denproto.FormatID(channel),
		MessageID:    denproto.FormatID(message),
		Links:        links,
	}
	if err := d.Hub.Publish(denproto.EventCollectionLinkRemoved, ev, OnlyMember(s.MemberID)); err != nil {
		return ev, err
	}
	d.log.Infof("Member %d removed a link from collection %d", s.MemberID, col.id)
	return ev, nil
}

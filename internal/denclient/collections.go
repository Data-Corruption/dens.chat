package denclient

import (
	"context"
	"errors"
	"net/http"
	"net/url"
	"slices"
	"strconv"

	"github.com/Data-Corruption/dens.chat/internal/denproto"
)

// PageCollectionItem is a collection item with its message opened for the page.
type PageCollectionItem struct {
	Message PageMessage `json:"message"`
	AddedBy string      `json:"added_by"`
	AddedAt int64       `json:"added_at"`
}

// PageCollectionItems is a collection and its opened items for the page.
type PageCollectionItems struct {
	Collection denproto.Collection  `json:"collection"`
	Items      []PageCollectionItem `json:"items"`
}

// Collections fetches all personal collections of this member and all shared
// collections in channels they currently see, with fresh visible counts.
func (m *Manager) Collections(ctx context.Context, denID string) ([]denproto.Collection, error) {
	c, err := m.find(denID)
	if err != nil {
		return nil, err
	}
	var list denproto.CollectionList
	if err := c.call(ctx, http.MethodGet, "/api/collections", nil, &list); err != nil {
		return nil, err
	}
	c.mu.Lock()
	var channels map[string]denproto.Channel
	if c.den != nil {
		channels = c.den.channels
	}
	_, ok := cleanCollections(list.Collections, channels)
	c.mu.Unlock()
	if !ok {
		return nil, errors.New("the den's answer is malformed")
	}
	if list.Collections == nil {
		list.Collections = []denproto.Collection{}
	}
	return list.Collections, nil
}

// CreatePersonalCollection creates a personal collection for this member on a den.
func (m *Manager) CreatePersonalCollection(ctx context.Context, denID, name string) (denproto.Collection, error) {
	c, err := m.find(denID)
	if err != nil {
		return denproto.Collection{}, err
	}
	clean, err := denproto.CleanCollectionName(name)
	if err != nil {
		return denproto.Collection{}, inputError(err)
	}
	var col denproto.Collection
	if err := c.call(ctx, http.MethodPost, "/api/collections", denproto.CollectionRequest{Name: &clean}, &col); err != nil {
		return denproto.Collection{}, err
	}
	if denproto.CheckCollection(col) != nil || col.ChannelID != "" {
		return denproto.Collection{}, errors.New("the den's answer is malformed")
	}
	return col, nil
}

// CreateChannelCollection creates a shared collection in a text channel, as staff.
func (m *Manager) CreateChannelCollection(ctx context.Context, denID, channelID, name, whoAdds string) (denproto.Collection, error) {
	c, err := m.find(denID)
	if err != nil {
		return denproto.Collection{}, err
	}
	if err := checkID("channel", channelID); err != nil {
		return denproto.Collection{}, err
	}
	clean, err := denproto.CleanCollectionName(name)
	if err != nil {
		return denproto.Collection{}, inputError(err)
	}
	req := denproto.CollectionRequest{Name: &clean}
	if whoAdds != "" {
		if err := denproto.CheckWhoAdds(whoAdds); err != nil {
			return denproto.Collection{}, inputError(err)
		}
		req.WhoAdds = &whoAdds
	}
	var col denproto.Collection
	if err := c.call(ctx, http.MethodPost, "/api/channels/"+channelID+"/collections", req, &col); err != nil {
		return denproto.Collection{}, err
	}
	if denproto.CheckCollection(col) != nil || col.ChannelID != channelID {
		return denproto.Collection{}, errors.New("the den's answer is malformed")
	}
	return col, nil
}

// UpdateCollection updates a collection's name and/or who_adds.
func (m *Manager) UpdateCollection(ctx context.Context, denID, collectionID string, req denproto.CollectionRequest) (denproto.Collection, error) {
	c, err := m.find(denID)
	if err != nil {
		return denproto.Collection{}, err
	}
	if err := checkID("collection", collectionID); err != nil {
		return denproto.Collection{}, err
	}
	if req.Name != nil {
		clean, err := denproto.CleanCollectionName(*req.Name)
		if err != nil {
			return denproto.Collection{}, inputError(err)
		}
		req.Name = &clean
	}
	if req.WhoAdds != nil {
		if err := denproto.CheckWhoAdds(*req.WhoAdds); err != nil {
			return denproto.Collection{}, inputError(err)
		}
	}
	var col denproto.Collection
	if err := c.call(ctx, http.MethodPatch, "/api/collections/"+collectionID, req, &col); err != nil {
		return denproto.Collection{}, err
	}
	if denproto.CheckCollection(col) != nil || col.ID != collectionID {
		return denproto.Collection{}, errors.New("the den's answer is malformed")
	}
	return col, nil
}

// DeleteCollection deletes a collection.
func (m *Manager) DeleteCollection(ctx context.Context, denID, collectionID string) error {
	c, err := m.find(denID)
	if err != nil {
		return err
	}
	if err := checkID("collection", collectionID); err != nil {
		return err
	}
	return c.call(ctx, http.MethodDelete, "/api/collections/"+collectionID, nil, nil)
}

// CollectionItems fetches a collection and its currently visible items across
// all pages, opening any DM or Notes messages (and keeping DM file keys so
// OpenFile works without loading DM history first).
func (m *Manager) CollectionItems(ctx context.Context, denID, collectionID string) (PageCollectionItems, error) {
	c, err := m.find(denID)
	if err != nil {
		return PageCollectionItems{}, err
	}
	if err := checkID("collection", collectionID); err != nil {
		return PageCollectionItems{}, err
	}
	var col denproto.Collection
	var raw []denproto.CollectionItem
	seen := map[string]bool{}
	var beforeAt, beforeID int64
	hasBefore := false
	totalReceived := 0
	for page := 0; ; page++ {
		if page >= denproto.MaxCollectionItems {
			return PageCollectionItems{}, errMalformed
		}
		path := "/api/collections/" + collectionID + "/items"
		if hasBefore {
			q := url.Values{}
			q.Set("before_at", strconv.FormatInt(beforeAt, 10))
			q.Set("before_id", denproto.FormatID(beforeID))
			path += "?" + q.Encode()
		}
		var resp denproto.CollectionItems
		if err := c.call(ctx, http.MethodGet, path, nil, &resp); err != nil {
			return PageCollectionItems{}, err
		}
		if denproto.CheckCollection(resp.Collection) != nil || resp.Collection.ID != collectionID {
			return PageCollectionItems{}, errMalformed
		}
		if page == 0 {
			col = resp.Collection
		} else if resp.Collection.ChannelID != col.ChannelID {
			return PageCollectionItems{}, errMalformed
		}
		totalReceived += len(resp.Items)
		if totalReceived > denproto.MaxCollectionItems {
			return PageCollectionItems{}, errMalformed
		}
		for _, item := range resp.Items {
			if denproto.CheckCollectionItem(item) != nil {
				return PageCollectionItems{}, errMalformed
			}
			if col.ChannelID != "" && item.Message.ChannelID != col.ChannelID {
				return PageCollectionItems{}, errMalformed
			}
			if seen[item.Message.ID] {
				continue
			}
			seen[item.Message.ID] = true
			raw = append(raw, item)
		}
		if !resp.HasMore {
			break
		}
		if len(resp.Items) == 0 || resp.NextBeforeAt < 0 || totalReceived >= denproto.MaxCollectionItems {
			return PageCollectionItems{}, errMalformed
		}
		nextID, err := denproto.ParseID(resp.NextBeforeID)
		if err != nil {
			return PageCollectionItems{}, errMalformed
		}
		if hasBefore && (resp.NextBeforeAt > beforeAt || (resp.NextBeforeAt == beforeAt && nextID >= beforeID)) {
			return PageCollectionItems{}, errMalformed
		}
		beforeAt, beforeID, hasBefore = resp.NextBeforeAt, nextID, true
	}
	var knownChannels map[string]bool
	if col.ChannelID == "" {
		c.mu.Lock()
		if c.den != nil {
			knownChannels = make(map[string]bool, len(c.den.channels))
			for id := range c.den.channels {
				knownChannels[id] = true
			}
		}
		c.mu.Unlock()
	}
	live := make([]denproto.CollectionItem, 0, len(raw))
	byChannel := map[string][]denproto.Message{}
	var channelOrder []string
	for _, item := range raw {
		if col.ChannelID == "" && !knownChannels[item.Message.ChannelID] {
			continue
		}
		if m.pastTime(item.Message) {
			continue
		}
		live = append(live, item)
		chID := item.Message.ChannelID
		if _, seen := byChannel[chID]; !seen {
			channelOrder = append(channelOrder, chID)
		}
		byChannel[chID] = append(byChannel[chID], item.Message)
	}
	for _, chID := range channelOrder {
		c.fetchKeys(ctx, chID, byChannel[chID])
	}
	items := make([]PageCollectionItem, 0, len(live))
	for _, item := range live {
		pm := c.open(item.Message)
		pm.Nonce = nil
		items = append(items, PageCollectionItem{
			Message: pm,
			AddedBy: item.AddedBy,
			AddedAt: item.AddedAt,
		})
	}
	col.Count = len(items)
	return PageCollectionItems{Collection: col, Items: items}, nil
}

// AddCollectionItem adds a message to a collection.
func (m *Manager) AddCollectionItem(ctx context.Context, denID, collectionID, messageID string) (denproto.CollectionItemEvent, error) {
	c, err := m.find(denID)
	if err != nil {
		return denproto.CollectionItemEvent{}, err
	}
	if err := checkID("collection", collectionID); err != nil {
		return denproto.CollectionItemEvent{}, err
	}
	if err := checkID("message", messageID); err != nil {
		return denproto.CollectionItemEvent{}, err
	}
	var ev denproto.CollectionItemEvent
	if err := c.call(ctx, http.MethodPost, "/api/collections/"+collectionID+"/items", denproto.CollectionItemRequest{MessageID: messageID}, &ev); err != nil {
		return denproto.CollectionItemEvent{}, err
	}
	if denproto.CheckCollectionItemEvent(ev) != nil || ev.CollectionID != collectionID || ev.MessageID != messageID {
		return denproto.CollectionItemEvent{}, errors.New("the den's answer is malformed")
	}
	return ev, nil
}

// RemoveCollectionItem removes a message from a collection.
func (m *Manager) RemoveCollectionItem(ctx context.Context, denID, collectionID, messageID string) (denproto.CollectionItemEvent, error) {
	c, err := m.find(denID)
	if err != nil {
		return denproto.CollectionItemEvent{}, err
	}
	if err := checkID("collection", collectionID); err != nil {
		return denproto.CollectionItemEvent{}, err
	}
	if err := checkID("message", messageID); err != nil {
		return denproto.CollectionItemEvent{}, err
	}
	var ev denproto.CollectionItemEvent
	if err := c.call(ctx, http.MethodDelete, "/api/collections/"+collectionID+"/items/"+messageID, nil, &ev); err != nil {
		return denproto.CollectionItemEvent{}, err
	}
	if denproto.CheckCollectionItemEvent(ev) != nil || ev.CollectionID != collectionID || ev.MessageID != messageID {
		return denproto.CollectionItemEvent{}, errors.New("the den's answer is malformed")
	}
	return ev, nil
}

// MessageCollections returns the IDs of accessible collections currently holding messageID.
func (m *Manager) MessageCollections(ctx context.Context, denID, messageID string) ([]string, error) {
	c, err := m.find(denID)
	if err != nil {
		return nil, err
	}
	if err := checkID("message", messageID); err != nil {
		return nil, err
	}
	var resp denproto.MessageCollections
	if err := c.call(ctx, http.MethodGet, "/api/messages/"+messageID+"/collections", nil, &resp); err != nil {
		return nil, err
	}
	if len(resp.CollectionIDs) > denproto.MaxPersonalCollections+denproto.MaxChannelCollections {
		return nil, errMalformed
	}
	for i, id := range resp.CollectionIDs {
		if !validID(id) || slices.Contains(resp.CollectionIDs[:i], id) {
			return nil, errMalformed
		}
	}
	if resp.CollectionIDs == nil {
		resp.CollectionIDs = []string{}
	}
	return resp.CollectionIDs, nil
}

var errLinksMalformed = errors.New("the den's answer is malformed")

// linksDen finds a den that keeps links to other dens' messages. One older
// than links is never asked, on any route: it would save the wrong message,
// or nothing.
func (m *Manager) linksDen(denID string) (*conn, error) {
	c, err := m.find(denID)
	if err != nil {
		return nil, err
	}
	c.mu.Lock()
	started, links := c.den != nil, c.den != nil && c.den.collectionLinks
	c.mu.Unlock()
	if !started {
		return nil, ErrNotStarted
	}
	if !links {
		return nil, inputError(errors.New("This den doesn't keep messages from other dens yet."))
	}
	return c, nil
}

// linkSource parses the den a link names, as the dens list writes its ID:
// another den than c, whose own messages its collections keep as items.
func linkSource(c *conn, source string) (denproto.Bytes, error) {
	id, err := denproto.ParseBytes(source, denproto.IDSize)
	if err != nil {
		return nil, inputError(errors.New("invalid den ID"))
	}
	if denproto.Equal(id, c.j.denID) {
		return nil, inputError(errors.New("A den keeps its own messages in its collections as they are, not as links."))
	}
	return id, nil
}

// checkLinkEvent checks a den's answer about a link against what was asked.
func checkLinkEvent(c *conn, ev denproto.CollectionLinkEvent, collectionID string, source denproto.Bytes, messageID string) error {
	if denproto.CheckCollectionLinkEvent(ev, c.j.denID) != nil || ev.CollectionID != collectionID || !denproto.Equal(ev.DenID, source) || ev.MessageID != messageID {
		return errLinksMalformed
	}
	return nil
}

// CollectionLinks fetches a personal collection and its links to other dens'
// messages, newest saved first. Each link is only as the den keeps it: the
// page resolves it through the den it names.
func (m *Manager) CollectionLinks(ctx context.Context, denID, collectionID string) (denproto.CollectionLinks, error) {
	c, err := m.linksDen(denID)
	if err != nil {
		return denproto.CollectionLinks{}, err
	}
	if err := checkID("collection", collectionID); err != nil {
		return denproto.CollectionLinks{}, err
	}
	var resp denproto.CollectionLinks
	if err := c.call(ctx, http.MethodGet, "/api/collections/"+collectionID+"/links", nil, &resp); err != nil {
		return denproto.CollectionLinks{}, err
	}
	col := resp.Collection
	if denproto.CheckCollection(col) != nil || col.ID != collectionID || col.ChannelID != "" ||
		len(resp.Links) > denproto.MaxCollectionItems || col.Links != len(resp.Links) {
		return denproto.CollectionLinks{}, errLinksMalformed
	}
	type key struct {
		den     string
		message int64
	}
	seen := make(map[key]bool, len(resp.Links))
	for _, l := range resp.Links {
		if denproto.CheckCollectionLink(l, c.j.denID) != nil {
			return denproto.CollectionLinks{}, errLinksMalformed
		}
		message, _ := denproto.ParseID(l.MessageID)
		k := key{string(l.DenID), message}
		if seen[k] {
			return denproto.CollectionLinks{}, errLinksMalformed
		}
		seen[k] = true
	}
	if resp.Links == nil {
		resp.Links = []denproto.CollectionLink{}
	}
	return resp, nil
}

// AddCollectionLink saves a message of source, a den this device is in, in a
// personal collection kept at denID.
func (m *Manager) AddCollectionLink(ctx context.Context, denID, collectionID, source, channelID, messageID string) (denproto.CollectionLinkEvent, error) {
	c, err := m.linksDen(denID)
	if err != nil {
		return denproto.CollectionLinkEvent{}, err
	}
	if err := checkID("collection", collectionID); err != nil {
		return denproto.CollectionLinkEvent{}, err
	}
	if err := checkID("channel", channelID); err != nil {
		return denproto.CollectionLinkEvent{}, err
	}
	if err := checkID("message", messageID); err != nil {
		return denproto.CollectionLinkEvent{}, err
	}
	src, err := linkSource(c, source)
	if err != nil {
		return denproto.CollectionLinkEvent{}, err
	}
	if _, err := m.find(src.String()); err != nil {
		return denproto.CollectionLinkEvent{}, inputError(errors.New("Dens saves messages only from dens this device is in."))
	}
	var ev denproto.CollectionLinkEvent
	req := denproto.CollectionLinkRequest{DenID: src, ChannelID: channelID, MessageID: messageID}
	if err := c.call(ctx, http.MethodPost, "/api/collections/"+collectionID+"/links", req, &ev); err != nil {
		return denproto.CollectionLinkEvent{}, err
	}
	if err := checkLinkEvent(c, ev, collectionID, src, messageID); err != nil || ev.AddedAt <= 0 {
		return denproto.CollectionLinkEvent{}, errLinksMalformed
	}
	return ev, nil
}

// RemoveCollectionLink takes a link out of a personal collection kept at
// denID. Its source needn't be a den this device is in.
func (m *Manager) RemoveCollectionLink(ctx context.Context, denID, collectionID, source, messageID string) (denproto.CollectionLinkEvent, error) {
	c, err := m.linksDen(denID)
	if err != nil {
		return denproto.CollectionLinkEvent{}, err
	}
	if err := checkID("collection", collectionID); err != nil {
		return denproto.CollectionLinkEvent{}, err
	}
	if err := checkID("message", messageID); err != nil {
		return denproto.CollectionLinkEvent{}, err
	}
	src, err := linkSource(c, source)
	if err != nil {
		return denproto.CollectionLinkEvent{}, err
	}
	var ev denproto.CollectionLinkEvent
	if err := c.call(ctx, http.MethodDelete, "/api/collections/"+collectionID+"/links/"+src.String()+"/"+messageID, nil, &ev); err != nil {
		return denproto.CollectionLinkEvent{}, err
	}
	if err := checkLinkEvent(c, ev, collectionID, src, messageID); err != nil {
		return denproto.CollectionLinkEvent{}, err
	}
	return ev, nil
}

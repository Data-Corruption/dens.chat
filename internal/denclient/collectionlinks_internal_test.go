package denclient

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"reflect"
	"testing"
	"time"

	"github.com/Data-Corruption/dens.chat/internal/denproto"
)

// ForgetCollectionLinks has a den's state say the den keeps no links to
// other dens' messages, as one older than links does, until its next
// snapshot or update, for the tests of package denclient_test.
func ForgetCollectionLinks(m *Manager, denID string) error {
	c, err := m.find(denID)
	if err != nil {
		return err
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.den == nil {
		return ErrNotStarted
	}
	c.den.collectionLinks = false
	return nil
}

// A den's link events change the kept collection's count of links, and
// reach the page as the den sent them; a malformed one changes nothing.
func TestCollectionLinkEventsApply(t *testing.T) {
	parallel(t)
	denID := denproto.Random(denproto.IDSize)
	away := denproto.Random(denproto.IDSize)
	ready := func() denproto.Ready {
		return denproto.Ready{
			Epoch: "e1",
			Den: denproto.Den{
				ID: denID, Name: "Den", URL: "https://den.example",
				Limits:      denproto.Limits{FileSize: denproto.MinFileSize, MemberStorage: denproto.MinFileSize, DenStorage: denproto.MinFileSize},
				CallLimits:  denproto.DefaultCallLimits,
				Collections: true, CollectionLinks: true,
			},
			Me:       denproto.Member{ID: "1", Username: "alice", DisplayName: "Alice", Role: denproto.RoleOwner, JoinedAt: 1},
			Members:  []denproto.Member{{ID: "1", Username: "alice", DisplayName: "Alice", Role: denproto.RoleOwner, JoinedAt: 1}},
			Channels: []denproto.Channel{{ID: "10", Kind: denproto.KindText, Name: "general"}},
			Collections: []denproto.Collection{
				{ID: "1", ChannelID: "10", Name: "Guides", WhoAdds: denproto.CollectionAddEveryone, Count: 2, CreatedBy: "1", CreatedAt: 100},
				{ID: "2", Name: "Saved", Count: 1, Links: 1, CreatedAt: 200},
			},
			Sync:      denproto.Sync{Epoch: denproto.Random(denproto.SyncEpochSize), Version: 1},
			SealCheck: denproto.Random(denproto.SealCheckSize),
		}
	}
	s := newState()
	if err := s.load(denID, ready(), nil, nil, nil, time.Now()); err != nil {
		t.Fatal(err)
	}
	me := ready().Me
	if v := s.view(Status{}, me); !v.CollectionLinks || s.collections["2"].Links != 1 {
		t.Fatalf("loaded: collection_links %t, %+v", v.CollectionLinks, s.collections["2"])
	}
	kept, members := s.kept()
	restored, err := restore(denID, kept, members)
	if err != nil || !restored.collectionLinks || restored.collections["2"].Links != 1 {
		t.Fatalf("restored: %v %t %+v", err, restored.collectionLinks, restored.collections["2"])
	}
	for name, mod := range map[string]func(*denproto.Ready){
		"links past the cap":       func(r *denproto.Ready) { r.Collections[1].Links = denproto.MaxCollectionItems + 1 },
		"links on a shared one":    func(r *denproto.Ready) { r.Collections[0].Links = 1 },
		"a negative count of them": func(r *denproto.Ready) { r.Collections[1].Links = -1 },
	} {
		r := ready()
		mod(&r)
		if err := newState().load(denID, r, nil, nil, nil, time.Now()); err == nil {
			t.Errorf("a snapshot with %s loaded", name)
		}
	}

	apply := func(typ string, ev any) (denproto.Event, bool, error) {
		e, err := denproto.NewEvent(typ, 1, ev)
		if err != nil {
			t.Fatal(err)
		}
		return s.applyEvent(denID, e, me, time.Now())
	}
	added := denproto.CollectionLinkEvent{CollectionID: "2", DenID: away, ChannelID: "4", MessageID: "5", AddedAt: 500, Links: 2}
	out, ok, err := apply(denproto.EventCollectionLinkAdded, added)
	var passed denproto.CollectionLinkEvent
	if err != nil || !ok || out.T != denproto.EventCollectionLinkAdded || json.Unmarshal(out.D, &passed) != nil || !reflect.DeepEqual(passed, added) ||
		s.collections["2"].Links != 2 || s.collections["2"].Count != 1 {
		t.Fatalf("link_added: %v %t %+v %+v", err, ok, passed, s.collections["2"])
	}
	removed := denproto.CollectionLinkEvent{CollectionID: "2", DenID: away, ChannelID: "4", MessageID: "5", Links: 1}
	if _, ok, err := apply(denproto.EventCollectionLinkRemoved, removed); err != nil || !ok || s.collections["2"].Links != 1 {
		t.Fatalf("link_removed: %v %t %+v", err, ok, s.collections["2"])
	}
	// One for a collection this Dens doesn't hold passes, changing nothing.
	if _, ok, err := apply(denproto.EventCollectionLinkAdded, denproto.CollectionLinkEvent{CollectionID: "9", DenID: away, ChannelID: "4", MessageID: "5", AddedAt: 1, Links: 1}); err != nil || !ok {
		t.Fatalf("link_added for another collection: %v %t", err, ok)
	}
	before := s.collections["2"]
	for name, ev := range map[string]any{
		"a link to the den itself": denproto.CollectionLinkEvent{CollectionID: "2", DenID: denID, ChannelID: "4", MessageID: "5", Links: 7},
		"a link on a shared one":   denproto.CollectionLinkEvent{CollectionID: "1", DenID: away, ChannelID: "4", MessageID: "5", Links: 7},
		"a count past the cap":     denproto.CollectionLinkEvent{CollectionID: "2", DenID: away, ChannelID: "4", MessageID: "5", Links: denproto.MaxCollectionItems + 1},
		"a short den ID":           denproto.CollectionLinkEvent{CollectionID: "2", DenID: away[:denproto.IDSize-1], ChannelID: "4", MessageID: "5", Links: 7},
		"no message":               denproto.CollectionLinkEvent{CollectionID: "2", DenID: away, ChannelID: "4", Links: 7},
		"a word for a collection":  denproto.CollectionLinkEvent{CollectionID: "two", DenID: away, ChannelID: "4", MessageID: "5", Links: 7},
		"not an object":            "links",
	} {
		for _, typ := range []string{denproto.EventCollectionLinkAdded, denproto.EventCollectionLinkRemoved} {
			if _, _, err := apply(typ, ev); err != errMalformed {
				t.Errorf("%s %s: %v", typ, name, err)
			}
		}
	}
	if s.collections["2"] != before || s.collections["1"].Links != 0 {
		t.Fatalf("malformed events changed the collections: %+v %+v", s.collections["2"], s.collections["1"])
	}
}

// fakeLinksDen is a Manager in a den, denID, that says collection_links and
// answers every request with answer's, and in another den, other, which it
// never asks.
func fakeLinksDen(t *testing.T, denID, other []byte, answer func(r *http.Request) any) *Manager {
	t.Helper()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set(denproto.HeaderRange, denproto.RangeHeader())
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(answer(r))
	}))
	t.Cleanup(srv.Close)
	st := newState()
	st.collectionLinks = true
	mgr := &Manager{Now: time.Now}
	mgr.conns = []*conn{
		{m: mgr, j: &joined{denID: denID}, api: &api{base: srv.URL, client: srv.Client()}, den: st,
			token: denproto.Random(denproto.TokenSize), expires: time.Now().Add(time.Hour)},
		{m: mgr, j: &joined{denID: other}},
	}
	return mgr
}

// What a den answers of links is checked whole before the page sees any of
// it: one link amiss and nothing passes.
func TestCollectionLinksFromAHostileDen(t *testing.T) {
	parallel(t)
	denID := denproto.Random(denproto.IDSize)
	away := denproto.Random(denproto.IDSize)
	ctx := context.Background()
	good := func() denproto.CollectionLinks {
		return denproto.CollectionLinks{
			Collection: denproto.Collection{ID: "7", Name: "Saved", Count: 1, Links: 2, CreatedAt: 100},
			Links: []denproto.CollectionLink{
				{DenID: away, ChannelID: "4", MessageID: "6", AddedAt: 300},
				{DenID: away, ChannelID: "4", MessageID: "5", AddedAt: 200},
			},
		}
	}
	list := func(answer any) (denproto.CollectionLinks, error) {
		mgr := fakeLinksDen(t, denID, away, func(*http.Request) any { return answer })
		return mgr.CollectionLinks(ctx, denproto.Bytes(denID).String(), "7")
	}
	if got, err := list(good()); err != nil || !reflect.DeepEqual(got, good()) {
		t.Fatalf("a good list: %+v %v", got, err)
	}
	if got, err := list(denproto.CollectionLinks{Collection: denproto.Collection{ID: "7", Name: "Saved", CreatedAt: 100}}); err != nil || got.Links == nil || len(got.Links) != 0 {
		t.Fatalf("an empty list: %+v %v", got, err)
	}
	many := good()
	many.Links = nil
	for i := range denproto.MaxCollectionItems + 1 {
		many.Links = append(many.Links, denproto.CollectionLink{DenID: away, ChannelID: "4", MessageID: denproto.FormatID(int64(i + 1)), AddedAt: 1})
	}
	many.Collection.Links = denproto.MaxCollectionItems
	for name, mod := range map[string]func(*denproto.CollectionLinks){
		"a link to the den itself": func(l *denproto.CollectionLinks) { l.Links[0].DenID = denID },
		"a link twice":             func(l *denproto.CollectionLinks) { l.Links[1] = l.Links[0] },
		"a link twice, signed":     func(l *denproto.CollectionLinks) { l.Links[1].MessageID = "+6" },
		"a short den ID":           func(l *denproto.CollectionLinks) { l.Links[0].DenID = away[:denproto.IDSize-1] },
		"a bad channel":            func(l *denproto.CollectionLinks) { l.Links[0].ChannelID = "0" },
		"a bad message":            func(l *denproto.CollectionLinks) { l.Links[0].MessageID = "x" },
		"a negative time":          func(l *denproto.CollectionLinks) { l.Links[0].AddedAt = -1 },
		"another collection":       func(l *denproto.CollectionLinks) { l.Collection.ID = "8" },
		"a count that disagrees":   func(l *denproto.CollectionLinks) { l.Collection.Links = 1 },
		"no links for a count":     func(l *denproto.CollectionLinks) { l.Links = nil },
		"too many":                 func(l *denproto.CollectionLinks) { *l = many },
		"a shared collection": func(l *denproto.CollectionLinks) {
			l.Collection = denproto.Collection{ID: "7", ChannelID: "10", Name: "Guides", WhoAdds: denproto.CollectionAddEveryone, CreatedBy: "1", CreatedAt: 100}
			l.Links = nil
		},
	} {
		answer := good()
		mod(&answer)
		if got, err := list(answer); err == nil || got.Links != nil {
			t.Errorf("a list with %s: %+v %v", name, got, err)
		}
	}
	if _, err := list(map[string]any{"collection": good().Collection, "links": "none"}); err == nil {
		t.Error("a list whose links aren't a list passed")
	}

	// An answer to a save or a removal names what was asked.
	ask := func(answer any, call func(*Manager) error) error {
		return call(fakeLinksDen(t, denID, away, func(*http.Request) any { return answer }))
	}
	add := func(m *Manager) error {
		_, err := m.AddCollectionLink(ctx, denproto.Bytes(denID).String(), "7", denproto.Bytes(away).String(), "4", "5")
		return err
	}
	remove := func(m *Manager) error {
		_, err := m.RemoveCollectionLink(ctx, denproto.Bytes(denID).String(), "7", denproto.Bytes(away).String(), "5")
		return err
	}
	saved := denproto.CollectionLinkEvent{CollectionID: "7", DenID: away, ChannelID: "4", MessageID: "5", AddedAt: 300, Links: 3}
	if err := ask(saved, add); err != nil {
		t.Fatalf("a good save: %v", err)
	}
	for name, ev := range map[string]denproto.CollectionLinkEvent{
		"another message":    {CollectionID: "7", DenID: away, ChannelID: "4", MessageID: "6", AddedAt: 300, Links: 3},
		"another collection": {CollectionID: "8", DenID: away, ChannelID: "4", MessageID: "5", AddedAt: 300, Links: 3},
		"another den":        {CollectionID: "7", DenID: denproto.Random(denproto.IDSize), ChannelID: "4", MessageID: "5", AddedAt: 300, Links: 3},
		"no time":            {CollectionID: "7", DenID: away, ChannelID: "4", MessageID: "5", Links: 3},
		"a count past it":    {CollectionID: "7", DenID: away, ChannelID: "4", MessageID: "5", AddedAt: 300, Links: denproto.MaxCollectionItems + 1},
	} {
		if err := ask(ev, add); err == nil {
			t.Errorf("a save answered with %s passed", name)
		}
	}
	gone := denproto.CollectionLinkEvent{CollectionID: "7", DenID: away, ChannelID: "4", MessageID: "5", Links: 2}
	if err := ask(gone, remove); err != nil {
		t.Fatalf("a good removal: %v", err)
	}
	if err := ask(denproto.CollectionLinkEvent{CollectionID: "7", DenID: away, ChannelID: "4", MessageID: "9", Links: 2}, remove); err == nil {
		t.Error("a removal answered with another message passed")
	}
}

// A link's source is a den this device is in, other than the one that
// keeps the collection, before anything is asked; a removal needs only its
// shape.
func TestCollectionLinkSources(t *testing.T) {
	parallel(t)
	denID := denproto.Random(denproto.IDSize)
	away := denproto.Random(denproto.IDSize)
	stranger := denproto.Bytes(denproto.Random(denproto.IDSize))
	ctx := context.Background()
	asked := 0
	mgr := fakeLinksDen(t, denID, away, func(r *http.Request) any {
		asked++
		return denproto.CollectionLinkEvent{CollectionID: "7", DenID: stranger, ChannelID: "4", MessageID: "5", Links: 0}
	})
	den := denproto.Bytes(denID).String()
	for name, source := range map[string]string{"a den this device isn't in": stranger.String(), "the den itself": den, "no den": "", "not base64url": "not*base64"} {
		_, err := mgr.AddCollectionLink(ctx, den, "7", source, "4", "5")
		if _, ok := err.(*InputError); !ok {
			t.Errorf("a save from %s: %v", name, err)
		}
	}
	for name, source := range map[string]string{"the den itself": den, "a short ID": denproto.Bytes(away[:denproto.IDSize-1]).String()} {
		if _, err := mgr.RemoveCollectionLink(ctx, den, "7", source, "5"); err == nil {
			t.Errorf("a removal from %s passed", name)
		}
	}
	if asked != 0 {
		t.Fatalf("the den was asked %d times about links it can't take", asked)
	}
	if _, err := mgr.RemoveCollectionLink(ctx, den, "7", stranger.String(), "5"); err != nil {
		t.Errorf("a removal from a den this device isn't in: %v", err)
	}
	if asked != 1 {
		t.Fatalf("the den was asked %d times, want once", asked)
	}
}

package den

import (
	"context"
	"encoding/json"
	"reflect"
	"slices"
	"testing"
	"time"

	"github.com/Data-Corruption/dens.chat/internal/denproto"
)

// ofType picks the events of one type from those a subscription heard.
func ofType(events []denproto.Event, t string) []denproto.Event {
	var out []denproto.Event
	for _, e := range events {
		if e.T == t {
			out = append(out, e)
		}
	}
	return out
}

// linkHeard checks that a subscription heard one event, of type t, saying
// want.
func linkHeard(t *testing.T, who string, sub *Sub, typ string, want denproto.CollectionLinkEvent) {
	t.Helper()
	got := drainEvents(sub)
	if len(got) != 1 || got[0].T != typ {
		t.Fatalf("%s heard %v, want one %s", who, got, typ)
	}
	var ev denproto.CollectionLinkEvent
	if err := json.Unmarshal(got[0].D, &ev); err != nil || !reflect.DeepEqual(ev, want) {
		t.Fatalf("%s heard %s %+v, want %+v (%v)", who, typ, ev, want, err)
	}
}

func linkRows(t *testing.T, f *fixture, where string, args ...any) int {
	t.Helper()
	var n int
	if err := f.db.QueryRow(`SELECT count(*) FROM den_collection_links WHERE `+where, args...).Scan(&n); err != nil {
		t.Fatal(err)
	}
	return n
}

func collectionByID(cols []denproto.Collection, id string) (denproto.Collection, bool) {
	i := slices.IndexFunc(cols, func(c denproto.Collection) bool { return c.ID == id })
	if i < 0 {
		return denproto.Collection{}, false
	}
	return cols[i], true
}

// A member saves another den's messages in their personal collection as
// links, which only they hear of, which every Collection sent of it counts,
// and which go with the collection or the member.
func TestCollectionLinks(t *testing.T) {
	f, owner, bob := chatFixture(t)
	ctx := context.Background()
	now := time.UnixMilli(1_760_000_000_000)
	f.d.SetClock(func() time.Time { return now })
	info, _ := f.d.Info()
	if !info.CollectionLinks {
		t.Fatalf("the den's info says no collection_links: %+v", info)
	}
	away := denproto.Bytes(denproto.Random(denproto.IDSize))

	saved, err := f.d.CreatePersonalCollection(ctx, bob, denproto.CollectionRequest{Name: strPtr("Saved")})
	if err != nil {
		t.Fatal(err)
	}
	bobSub, _, _, _ := f.d.Hub.SubscribeAt(bob.MemberID, false, 0, denproto.Version, "", 0)
	defer f.d.Hub.Unsubscribe(bobSub)
	bobPhone, _, _, _ := f.d.Hub.SubscribeAt(bob.MemberID, false, 0, denproto.Version, "", 0)
	defer f.d.Hub.Unsubscribe(bobPhone)
	ownerSub, _, _, _ := f.d.Hub.SubscribeAt(owner.MemberID, true, 0, denproto.Version, "", 0)
	defer f.d.Hub.Unsubscribe(ownerSub)

	req := denproto.CollectionLinkRequest{DenID: away, ChannelID: "4", MessageID: "5"}
	want := denproto.CollectionLinkEvent{CollectionID: saved.ID, DenID: away, ChannelID: "4", MessageID: "5", AddedAt: now.UnixMilli(), Links: 1}
	ev, err := f.d.AddCollectionLink(ctx, bob, saved.ID, req)
	if err != nil || !reflect.DeepEqual(ev, want) {
		t.Fatalf("add a link: %+v %v, want %+v", ev, err, want)
	}
	linkHeard(t, "bob", bobSub, denproto.EventCollectionLinkAdded, want)
	linkHeard(t, "bob's phone", bobPhone, denproto.EventCollectionLinkAdded, want)
	if got := drain(ownerSub); len(got) != 0 {
		t.Fatalf("the owner heard %v of bob's link", got)
	}

	// The same link again, a channel aside, answers as it did and tells nobody.
	now = now.Add(time.Minute)
	again, err := f.d.AddCollectionLink(ctx, bob, saved.ID, denproto.CollectionLinkRequest{DenID: away, ChannelID: "8", MessageID: "5"})
	if err != nil || !reflect.DeepEqual(again, want) {
		t.Fatalf("the same link again: %+v %v, want %+v", again, err, want)
	}
	if got := drain(bobSub); len(got) != 0 {
		t.Fatalf("the same link again told bob %v", got)
	}

	// A link saved later lists first.
	now = now.Add(time.Minute)
	if _, err := f.d.AddCollectionLink(ctx, bob, saved.ID, denproto.CollectionLinkRequest{DenID: away, ChannelID: "4", MessageID: "9"}); err != nil {
		t.Fatal(err)
	}
	list, err := f.d.CollectionLinks(ctx, bob, saved.ID)
	if err != nil || denproto.CheckCollection(list.Collection) != nil || list.Collection.ID != saved.ID || list.Collection.Count != 0 || list.Collection.Links != 2 ||
		len(list.Links) != 2 || list.Links[0].MessageID != "9" || list.Links[1].MessageID != "5" || list.Links[1].AddedAt != want.AddedAt ||
		list.Links[1].ChannelID != "4" || !denproto.Equal(list.Links[1].DenID, away) {
		t.Fatalf("the links: %+v %v", list, err)
	}
	for _, l := range list.Links {
		if err := denproto.CheckCollectionLink(l, info.ID); err != nil {
			t.Errorf("a listed link %+v: %v", l, err)
		}
	}
	drainEvents(bobSub)

	// Every Collection the den sends of it counts its links.
	if c, ok := collectionByID(f.snapOf(bob).Collections, saved.ID); !ok || c.Links != 2 {
		t.Errorf("ready's collection: %+v", c)
	}
	cols, err := f.d.ListCollections(ctx, bob)
	if c, ok := collectionByID(cols.Collections, saved.ID); err != nil || !ok || c.Links != 2 {
		t.Errorf("the list's collection: %+v %v", c, err)
	}
	if items, err := f.d.CollectionItems(ctx, bob, saved.ID, CollectionItemsQuery{}); err != nil || items.Collection.Links != 2 || items.Collection.Count != 0 {
		t.Errorf("the items' collection: %+v %v", items.Collection, err)
	}
	renamed, err := f.d.UpdateCollection(ctx, bob, saved.ID, denproto.CollectionRequest{Name: strPtr("Later")})
	if err != nil || renamed.Links != 2 {
		t.Fatalf("renamed: %+v %v", renamed, err)
	}
	updated := ofType(drainEvents(bobSub), denproto.EventCollectionUpdated)
	var heard denproto.Collection
	if len(updated) != 1 || json.Unmarshal(updated[0].D, &heard) != nil || heard.Links != 2 || heard.Name != "Later" {
		t.Fatalf("collection.updated: %v %+v", updated, heard)
	}
	if _, err := f.d.CreatePersonalCollection(ctx, bob, denproto.CollectionRequest{Name: strPtr("New")}); err != nil {
		t.Fatal(err)
	}
	created := ofType(drainEvents(bobSub), denproto.EventCollectionCreated)
	var made denproto.Collection
	if len(created) != 1 || json.Unmarshal(created[0].D, &made) != nil || made.Links != 0 || denproto.CheckCollection(made) != nil {
		t.Fatalf("collection.created: %v %+v", created, made)
	}

	// Removing one tells bob's sessions, without when it was saved.
	removed, err := f.d.RemoveCollectionLink(ctx, bob, saved.ID, away.String(), "5")
	wantRemoved := denproto.CollectionLinkEvent{CollectionID: saved.ID, DenID: away, ChannelID: "4", MessageID: "5", Links: 1}
	if err != nil || !reflect.DeepEqual(removed, wantRemoved) {
		t.Fatalf("remove: %+v %v, want %+v", removed, err, wantRemoved)
	}
	linkHeard(t, "bob", bobSub, denproto.EventCollectionLinkRemoved, wantRemoved)
	drainEvents(bobPhone)
	if got := drain(ownerSub); len(got) != 0 {
		t.Fatalf("the owner heard %v of bob's link going", got)
	}
	if _, err := f.d.RemoveCollectionLink(ctx, bob, saved.ID, away.String(), "5"); !denproto.IsCode(err, denproto.CodeNotFound) {
		t.Fatalf("removing it again: %v", err)
	}

	// Another member's collection, or none, isn't found.
	for _, id := range []string{saved.ID, "999", "x"} {
		if _, err := f.d.AddCollectionLink(ctx, owner, id, req); !denproto.IsCode(err, denproto.CodeNotFound) {
			t.Errorf("the owner adding to %s: %v", id, err)
		}
		if _, err := f.d.CollectionLinks(ctx, owner, id); !denproto.IsCode(err, denproto.CodeNotFound) {
			t.Errorf("the owner listing %s: %v", id, err)
		}
		if _, err := f.d.RemoveCollectionLink(ctx, owner, id, away.String(), "9"); !denproto.IsCode(err, denproto.CodeNotFound) {
			t.Errorf("the owner removing from %s: %v", id, err)
		}
	}
	// A shared collection takes no link; one in a channel bob doesn't see
	// isn't found.
	general, err := f.d.CreateChannel(ctx, owner, denproto.ChannelRequest{Name: strPtr("general")})
	if err != nil {
		t.Fatal(err)
	}
	shared, err := f.d.CreateChannelCollection(ctx, owner, general.ID, denproto.CollectionRequest{Name: strPtr("Guides"), WhoAdds: strPtr(denproto.CollectionAddEveryone)})
	if err != nil {
		t.Fatal(err)
	}
	staffRoom, err := f.d.CreateChannel(ctx, owner, denproto.ChannelRequest{Name: strPtr("staff"), StaffOnly: ptr(true)})
	if err != nil {
		t.Fatal(err)
	}
	hidden, err := f.d.CreateChannelCollection(ctx, owner, staffRoom.ID, denproto.CollectionRequest{Name: strPtr("Mods")})
	if err != nil {
		t.Fatal(err)
	}
	drainEvents(bobSub)
	for who, s := range map[string]*Session{"bob": bob, "the owner": owner} {
		if _, err := f.d.AddCollectionLink(ctx, s, shared.ID, req); !denproto.IsCode(err, denproto.CodeInvalidField) {
			t.Errorf("%s adding to a shared collection: %v", who, err)
		}
		if _, err := f.d.CollectionLinks(ctx, s, shared.ID); !denproto.IsCode(err, denproto.CodeInvalidField) {
			t.Errorf("%s listing a shared collection: %v", who, err)
		}
		if _, err := f.d.RemoveCollectionLink(ctx, s, shared.ID, away.String(), "5"); !denproto.IsCode(err, denproto.CodeInvalidField) {
			t.Errorf("%s removing from a shared collection: %v", who, err)
		}
	}
	if _, err := f.d.AddCollectionLink(ctx, bob, hidden.ID, req); !denproto.IsCode(err, denproto.CodeNotFound) {
		t.Errorf("bob adding to a collection he can't see: %v", err)
	}
	if _, err := f.d.CollectionLinks(ctx, bob, hidden.ID); !denproto.IsCode(err, denproto.CodeNotFound) {
		t.Errorf("bob listing a collection he can't see: %v", err)
	}

	// A link names another den, by its whole ID, and a channel and message.
	for name, r := range map[string]denproto.CollectionLinkRequest{
		"this den":             {DenID: info.ID, ChannelID: "4", MessageID: "6"},
		"a short den ID":       {DenID: away[:denproto.IDSize-1], ChannelID: "4", MessageID: "6"},
		"no den":               {ChannelID: "4", MessageID: "6"},
		"channel zero":         {DenID: away, ChannelID: "0", MessageID: "6"},
		"no channel":           {DenID: away, MessageID: "6"},
		"a word for a message": {DenID: away, ChannelID: "4", MessageID: "six"},
		"a negative message":   {DenID: away, ChannelID: "4", MessageID: "-6"},
	} {
		if _, err := f.d.AddCollectionLink(ctx, bob, saved.ID, r); !denproto.IsCode(err, denproto.CodeInvalidField) {
			t.Errorf("adding %s: %v", name, err)
		}
	}
	for name, key := range map[string][2]string{
		"this den":       {info.ID.String(), "9"},
		"a short den ID": {away[:denproto.IDSize-1].String(), "9"},
		"not base64url":  {"not*base64", "9"},
		"a bad message":  {away.String(), "0"},
	} {
		if _, err := f.d.RemoveCollectionLink(ctx, bob, saved.ID, key[0], key[1]); !denproto.IsCode(err, denproto.CodeInvalidField) {
			t.Errorf("removing %s: %v", name, err)
		}
	}
	if n := linkRows(t, f, `1`); n != 1 {
		t.Fatalf("%d links after the refusals, want 1", n)
	}
	if got := drain(bobSub); len(got) != 0 {
		t.Fatalf("the refusals told bob %v", got)
	}

	// A collection's deletion takes its links, as do leaving and removal.
	if err := f.d.DeleteCollection(ctx, bob, saved.ID); err != nil {
		t.Fatal(err)
	}
	if n := linkRows(t, f, `collection_id = ?`, saved.ID); n != 0 {
		t.Fatalf("%d links outlived their collection", n)
	}
	carol := f.addMember(owner, "carol")
	for _, s := range []*Session{bob, carol} {
		col, err := f.d.CreatePersonalCollection(ctx, s, denproto.CollectionRequest{Name: strPtr("Kept")})
		if err != nil {
			t.Fatal(err)
		}
		if _, err := f.d.AddCollectionLink(ctx, s, col.ID, req); err != nil {
			t.Fatal(err)
		}
	}
	if n := linkRows(t, f, `1`); n != 2 {
		t.Fatalf("%d links before bob and carol go, want 2", n)
	}
	if err := f.d.Leave(ctx, bob); err != nil {
		t.Fatal(err)
	}
	if err := f.d.Remove(ctx, owner, denproto.FormatID(carol.MemberID), denproto.RemoveRequest{}); err != nil {
		t.Fatal(err)
	}
	if n := linkRows(t, f, `1`); n != 0 {
		t.Fatalf("%d links outlived their members", n)
	}
}

// A collection holds at most MaxCollectionItems of items and links
// together, and both ways in refuse past it.
func TestCollectionLinksShareTheCap(t *testing.T) {
	f, owner, bob := chatFixture(t)
	ctx := context.Background()
	general, err := f.d.CreateChannel(ctx, owner, denproto.ChannelRequest{Name: strPtr("general")})
	if err != nil {
		t.Fatal(err)
	}
	col, err := f.d.CreatePersonalCollection(ctx, bob, denproto.CollectionRequest{Name: strPtr("Full")})
	if err != nil {
		t.Fatal(err)
	}
	away := denproto.Bytes(denproto.Random(denproto.IDSize))
	link := func(message int) denproto.CollectionLinkRequest {
		return denproto.CollectionLinkRequest{DenID: away, ChannelID: "4", MessageID: denproto.FormatID(int64(message))}
	}
	const links = 50
	items := denproto.MaxCollectionItems - links
	msgs := make([]denproto.Message, items+1)
	for i := range msgs {
		msgs[i] = sendText(t, f, owner, general.ID, "msg "+denproto.FormatID(int64(i+1)))
	}
	for i := range items {
		if _, err := f.d.AddCollectionItem(ctx, bob, col.ID, denproto.CollectionItemRequest{MessageID: msgs[i].ID}); err != nil {
			t.Fatalf("item %d: %v", i, err)
		}
	}
	for i := range links {
		if _, err := f.d.AddCollectionLink(ctx, bob, col.ID, link(i+1)); err != nil {
			t.Fatalf("link %d: %v", i, err)
		}
	}
	full := func(what string) {
		t.Helper()
		if _, err := f.d.AddCollectionItem(ctx, bob, col.ID, denproto.CollectionItemRequest{MessageID: msgs[items].ID}); !denproto.IsCode(err, denproto.CodeInvalidField) {
			t.Fatalf("an item %s: %v", what, err)
		}
		if _, err := f.d.AddCollectionLink(ctx, bob, col.ID, link(999)); !denproto.IsCode(err, denproto.CodeInvalidField) {
			t.Fatalf("a link %s: %v", what, err)
		}
	}
	full("once full")
	// A link already there answers, full or not.
	if _, err := f.d.AddCollectionLink(ctx, bob, col.ID, link(1)); err != nil {
		t.Fatalf("a link already there, once full: %v", err)
	}

	// A link out makes room for an item.
	if _, err := f.d.RemoveCollectionLink(ctx, bob, col.ID, away.String(), "1"); err != nil {
		t.Fatal(err)
	}
	if _, err := f.d.AddCollectionItem(ctx, bob, col.ID, denproto.CollectionItemRequest{MessageID: msgs[items].ID}); err != nil {
		t.Fatalf("an item in a link's room: %v", err)
	}
	if _, err := f.d.AddCollectionLink(ctx, bob, col.ID, link(999)); !denproto.IsCode(err, denproto.CodeInvalidField) {
		t.Fatalf("a link once full again: %v", err)
	}
	// An item out makes room for a link.
	if _, err := f.d.RemoveCollectionItem(ctx, bob, col.ID, msgs[0].ID); err != nil {
		t.Fatal(err)
	}
	if _, err := f.d.AddCollectionLink(ctx, bob, col.ID, link(999)); err != nil {
		t.Fatalf("a link in an item's room: %v", err)
	}
	if _, err := f.d.AddCollectionItem(ctx, bob, col.ID, denproto.CollectionItemRequest{MessageID: msgs[0].ID}); !denproto.IsCode(err, denproto.CodeInvalidField) {
		t.Fatalf("an item once full again: %v", err)
	}
	list, err := f.d.CollectionLinks(ctx, bob, col.ID)
	if err != nil || list.Collection.Count != items || list.Collection.Links != links || len(list.Links) != links {
		t.Fatalf("the full collection: %+v, %d links, %v", list.Collection, len(list.Links), err)
	}
}

// countsHeard returns the collection.updated events a subscription heard, by
// collection.
func countsHeard(t *testing.T, sub *Sub) map[string][]denproto.Collection {
	t.Helper()
	out := map[string][]denproto.Collection{}
	for _, e := range ofType(drainEvents(sub), denproto.EventCollectionUpdated) {
		var c denproto.Collection
		if err := json.Unmarshal(e.D, &c); err != nil || denproto.CheckCollection(c) != nil {
			t.Fatalf("collection.updated %s: %v", e.D, err)
		}
		out[c.ID] = append(out[c.ID], c)
	}
	return out
}

// A collection that loses items as their messages go, by a delete, a ban's
// purge, a disappearing message's time, a retention pass or their channel's
// deletion, has its audience told its count once a pass.
func TestCollectionCountsFollowMessagesGoing(t *testing.T) {
	f, alice, bob := chatFixture(t)
	ctx := context.Background()
	now := time.UnixMilli(1_760_000_000_000)
	f.d.SetClock(func() time.Time { return now })
	f.d.ShortTimes = true
	alice.Version, bob.Version = denproto.Version, denproto.Version
	carol := f.addMember(alice, "carol")
	general, err := f.d.CreateChannel(ctx, alice, denproto.ChannelRequest{Name: strPtr("general")})
	if err != nil {
		t.Fatal(err)
	}
	saved, err := f.d.CreatePersonalCollection(ctx, bob, denproto.CollectionRequest{Name: strPtr("Saved")})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := f.d.AddCollectionLink(ctx, bob, saved.ID, denproto.CollectionLinkRequest{DenID: denproto.Random(denproto.IDSize), ChannelID: "4", MessageID: "5"}); err != nil {
		t.Fatal(err)
	}
	guides, err := f.d.CreateChannelCollection(ctx, alice, general.ID, denproto.CollectionRequest{Name: strPtr("Guides"), WhoAdds: strPtr(denproto.CollectionAddEveryone)})
	if err != nil {
		t.Fatal(err)
	}
	save := func(s *Session, col string, msgs ...denproto.Message) {
		t.Helper()
		for _, m := range msgs {
			if _, err := f.d.AddCollectionItem(ctx, s, col, denproto.CollectionItemRequest{MessageID: m.ID}); err != nil {
				t.Fatalf("save %s in %s: %v", m.ID, col, err)
			}
		}
	}
	aliceSub, _, _, _ := f.d.Hub.SubscribeAt(alice.MemberID, true, 0, denproto.Version, "", 0)
	defer f.d.Hub.Unsubscribe(aliceSub)
	bobSub, _, _, _ := f.d.Hub.SubscribeAt(bob.MemberID, false, 0, denproto.Version, "", 0)
	defer f.d.Hub.Unsubscribe(bobSub)
	carolSub, _, _, _ := f.d.Hub.SubscribeAt(carol.MemberID, false, 0, denproto.Version, "", 0)
	defer f.d.Hub.Unsubscribe(carolSub)
	subs := map[string]*Sub{"alice": aliceSub, "bob": bobSub, "carol": carolSub}
	quiet := func() {
		for _, sub := range subs {
			drainEvents(sub)
		}
	}
	// heard checks each member heard each collection's count once, as want
	// says, and of no other collection.
	heard := func(what string, want map[string]map[string]int) {
		t.Helper()
		for who, sub := range subs {
			got := countsHeard(t, sub)
			for id, count := range want[who] {
				if cols := got[id]; len(cols) != 1 || cols[0].Count != count || (id == saved.ID && cols[0].Links != 1) {
					t.Errorf("after %s, %s heard collection %s's count as %+v, want once at %d", what, who, id, cols, count)
				}
			}
			for id, cols := range got {
				if _, ok := want[who][id]; !ok {
					t.Errorf("after %s, %s heard collection %s's count %+v", what, who, id, cols)
				}
			}
		}
	}

	// A delete.
	one := sendText(t, f, alice, general.ID, "one")
	kept := sendText(t, f, alice, general.ID, "kept")
	save(bob, saved.ID, one, kept)
	save(alice, guides.ID, one)
	quiet()
	if err := f.d.Delete(ctx, alice, one.ID); err != nil {
		t.Fatal(err)
	}
	heard("a delete", map[string]map[string]int{
		"alice": {guides.ID: 0},
		"bob":   {guides.ID: 0, saved.ID: 1},
		"carol": {guides.ID: 0},
	})

	// A ban's purge, which takes dave's own collection with him.
	dave := f.addMember(alice, "dave")
	d1, d2 := sendText(t, f, dave, general.ID, "d1"), sendText(t, f, dave, general.ID, "d2")
	save(bob, saved.ID, d1, d2)
	save(alice, guides.ID, d1, d2)
	daves, err := f.d.CreatePersonalCollection(ctx, dave, denproto.CollectionRequest{Name: strPtr("Mine")})
	if err != nil {
		t.Fatal(err)
	}
	save(dave, daves.ID, d1)
	quiet()
	if err := f.d.Remove(ctx, alice, denproto.FormatID(dave.MemberID), denproto.RemoveRequest{Ban: true, DeleteMessages: 3600}); err != nil {
		t.Fatal(err)
	}
	heard("a ban's purge", map[string]map[string]int{
		"alice": {guides.ID: 0},
		"bob":   {guides.ID: 0, saved.ID: 1},
		"carol": {guides.ID: 0},
	})

	// Disappearing messages' time.
	dm, err := f.d.OpenDM(ctx, bob, denproto.DMRequest{MemberID: denproto.FormatID(alice.MemberID)})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := f.d.SetExpiry(ctx, bob, dm.ID, denproto.ExpiryRequest{ExpiresAfter: 10}); err != nil {
		t.Fatal(err)
	}
	key := f.keyFor(alice.MemberID, bob.MemberID, mustID(dm.ID)).id
	save(bob, saved.ID, sendSealed(t, f, bob, dm.ID, key), sendSealed(t, f, bob, dm.ID, key))
	now = now.Add(15 * time.Second)
	quiet()
	if err := f.d.deleteDue(ctx); err != nil {
		t.Fatal(err)
	}
	heard("disappearing messages' time", map[string]map[string]int{"bob": {saved.ID: 1}})

	// A retention pass.
	e1, e2 := sendText(t, f, alice, general.ID, "e1"), sendText(t, f, alice, general.ID, "e2")
	save(bob, saved.ID, e1, e2)
	save(alice, guides.ID, e1, e2)
	days := 1
	if _, err := f.d.Update(ctx, alice, denproto.DenUpdateRequest{Retention: &days}); err != nil {
		t.Fatal(err)
	}
	now = now.Add(48 * time.Hour)
	quiet()
	f.d.expire()
	heard("a retention pass", map[string]map[string]int{
		"alice": {guides.ID: 0},
		"bob":   {guides.ID: 0, saved.ID: 0},
		"carol": {guides.ID: 0},
	})

	// A channel's deletion, which takes its own collection.
	temp, err := f.d.CreateChannel(ctx, alice, denproto.ChannelRequest{Name: strPtr("temp")})
	if err != nil {
		t.Fatal(err)
	}
	t1, t2 := sendText(t, f, alice, temp.ID, "t1"), sendText(t, f, alice, temp.ID, "t2")
	save(bob, saved.ID, t1, t2)
	tempGuides, err := f.d.CreateChannelCollection(ctx, alice, temp.ID, denproto.CollectionRequest{Name: strPtr("Temp")})
	if err != nil {
		t.Fatal(err)
	}
	save(alice, tempGuides.ID, t1)
	quiet()
	if err := f.d.DeleteChannel(ctx, alice, temp.ID); err != nil {
		t.Fatal(err)
	}
	heard("a channel's deletion", map[string]map[string]int{"bob": {saved.ID: 0}})
}

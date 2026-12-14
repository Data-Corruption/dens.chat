package denclient_test

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"reflect"
	"slices"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/Data-Corruption/dens.chat/internal/den"
	"github.com/Data-Corruption/dens.chat/internal/denclient"
	"github.com/Data-Corruption/dens.chat/internal/denproto"
)

// linksOf is the count of links a view's collection holds, or -1 without
// the collection.
func linksOf(v denclient.View, id string) int {
	i := slices.IndexFunc(v.Collections, func(c denproto.Collection) bool { return c.ID == id })
	if i < 0 {
		return -1
	}
	return v.Collections[i].Links
}

// A member saves a message of one den in their collection kept at another,
// on two real dens: the link reaches the page and the kept collection, and
// lists and comes out, even once its den is one this device isn't in. A den
// that doesn't say collection_links is never asked.
func TestCollectionLinksAcrossDens(t *testing.T) {
	parallel(t)
	h, _, bob, denID, _ := chatDen(t)
	_, carol, den2, lobby := secondDen(t, bob)
	ctx := context.Background()
	viewOf(t, bob, denID, "collection_links", func(v denclient.View) bool { return v.CollectionLinks })
	saved, err := bob.CreatePersonalCollection(ctx, denID, "Saved")
	if err != nil {
		t.Fatal(err)
	}
	viewOf(t, bob, denID, "Saved", func(v denclient.View) bool { return linksOf(v, saved.ID) == 0 })
	msg, err := carol.Send(ctx, den2, lobby, denclient.PageSend{SendRequest: denproto.SendRequest{Nonce: denproto.Random(denproto.NonceBytes), Text: "worth keeping"}})
	if err != nil {
		t.Fatal(err)
	}
	den2ID, err := denproto.ParseBytes(den2, denproto.IDSize)
	if err != nil {
		t.Fatal(err)
	}
	stream, stop := bob.Stream()
	defer stop()

	ev, err := bob.AddCollectionLink(ctx, denID, saved.ID, den2, lobby, msg.ID)
	if err != nil || ev.CollectionID != saved.ID || !denproto.Equal(ev.DenID, den2ID) || ev.ChannelID != lobby || ev.MessageID != msg.ID || ev.Links != 1 || ev.AddedAt == 0 {
		t.Fatalf("save a link: %+v %v", ev, err)
	}
	var heard denproto.CollectionLinkEvent
	if d := pageEvent(t, stream, denproto.EventCollectionLinkAdded); json.Unmarshal(d, &heard) != nil || !reflect.DeepEqual(heard, ev) {
		t.Fatalf("the page heard %s, want %+v", d, ev)
	}
	viewOf(t, bob, denID, "the link counted", func(v denclient.View) bool { return linksOf(v, saved.ID) == 1 })
	list, err := bob.CollectionLinks(ctx, denID, saved.ID)
	if err != nil || list.Collection.ID != saved.ID || list.Collection.Links != 1 || len(list.Links) != 1 ||
		!denproto.Equal(list.Links[0].DenID, den2ID) || list.Links[0].ChannelID != lobby || list.Links[0].MessageID != msg.ID || list.Links[0].AddedAt != ev.AddedAt {
		t.Fatalf("the links: %+v %v", list, err)
	}
	// The same save again answers the link as the den keeps it.
	if again, err := bob.AddCollectionLink(ctx, denID, saved.ID, den2, lobby, msg.ID); err != nil || !reflect.DeepEqual(again, ev) {
		t.Fatalf("the same save again: %+v %v, want %+v", again, err, ev)
	}

	// A source this device isn't in, or the den itself, is refused before
	// anything's asked.
	stranger := denproto.Bytes(denproto.Random(denproto.IDSize))
	var input *denclient.InputError
	if _, err := bob.AddCollectionLink(ctx, denID, saved.ID, stranger.String(), lobby, msg.ID); !errors.As(err, &input) {
		t.Fatalf("a save from a den this device isn't in: %v", err)
	}
	if _, err := bob.AddCollectionLink(ctx, denID, saved.ID, denID, lobby, msg.ID); !errors.As(err, &input) {
		t.Fatalf("a save of the den's own message as a link: %v", err)
	}

	gone, err := bob.RemoveCollectionLink(ctx, denID, saved.ID, den2, msg.ID)
	if err != nil || gone.Links != 0 || gone.AddedAt != 0 || gone.ChannelID != lobby {
		t.Fatalf("remove the link: %+v %v", gone, err)
	}
	pageEvent(t, stream, denproto.EventCollectionLinkRemoved)
	viewOf(t, bob, denID, "the link gone", func(v denclient.View) bool { return linksOf(v, saved.ID) == 0 })

	// One from a den this device isn't in lists and comes out, as the
	// page's Remove takes it.
	bobID, _ := denproto.ParseID(me(t, bob, denID).ID)
	bobs := &den.Session{MemberID: bobID, Role: denproto.RoleMember, Version: denproto.Version}
	if _, err := h.d.AddCollectionLink(ctx, bobs, saved.ID, denproto.CollectionLinkRequest{DenID: stranger, ChannelID: "4", MessageID: "5"}); err != nil {
		t.Fatal(err)
	}
	if list, err := bob.CollectionLinks(ctx, denID, saved.ID); err != nil || len(list.Links) != 1 || !denproto.Equal(list.Links[0].DenID, stranger) {
		t.Fatalf("a link from a den this device isn't in: %+v %v", list, err)
	}
	if _, err := bob.RemoveCollectionLink(ctx, denID, saved.ID, stranger.String(), "5"); err != nil {
		t.Fatalf("remove a link from a den this device isn't in: %v", err)
	}

	// A den whose info doesn't say collection_links is asked nothing of
	// links, on any route.
	var asked atomic.Int64
	h.lie(func(w http.ResponseWriter, r *http.Request, routes http.Handler) {
		if strings.Contains(r.URL.Path, "/links") {
			asked.Add(1)
		}
		routes.ServeHTTP(w, r)
	})
	defer h.lie(nil)
	if err := denclient.ForgetCollectionLinks(bob, denID); err != nil {
		t.Fatal(err)
	}
	const older = "This den doesn't keep messages from other dens yet."
	refused := func(what string, err error) {
		t.Helper()
		var input *denclient.InputError
		if !errors.As(err, &input) || input.Error() != older {
			t.Errorf("%s at an older den: %v", what, err)
		}
	}
	_, err = bob.AddCollectionLink(ctx, denID, saved.ID, den2, lobby, msg.ID)
	refused("a save", err)
	_, err = bob.CollectionLinks(ctx, denID, saved.ID)
	refused("the list", err)
	_, err = bob.RemoveCollectionLink(ctx, denID, saved.ID, den2, msg.ID)
	refused("a removal", err)
	if n := asked.Load(); n != 0 {
		t.Fatalf("an older den was asked %d times about links", n)
	}
}

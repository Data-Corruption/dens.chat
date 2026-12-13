package denclient_test

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/Data-Corruption/dens.chat/internal/denclient"
	"github.com/Data-Corruption/dens.chat/internal/denproto"
)

// listAs has the den list another message's sealed row under id: its
// author, nonce, key, sealed text and revision, as a den that lies would.
func listAs(t *testing.T, h *denHost, id, other string) {
	t.Helper()
	if _, err := h.s.db.Exec(`UPDATE den_messages SET (author_id, nonce, key_id, text, revision) =
		(SELECT author_id, nonce, key_id, text, revision FROM den_messages WHERE id = ?2) WHERE id = ?1`, id, other); err != nil {
		t.Fatal(err)
	}
}

// hangOn has the den say a message replies to target.
func hangOn(t *testing.T, h *denHost, id, target string) {
	t.Helper()
	if _, err := h.s.db.Exec(`UPDATE den_messages SET reply_to = ? WHERE id = ?`, target, id); err != nil {
		t.Fatal(err)
	}
}

// shownTo is a message as a member's page shows it, from their history.
func shownTo(t *testing.T, m *denclient.Manager, denID, channel, id string) denclient.PageMessage {
	t.Helper()
	got := history(t, m, denID, channel)
	i := slices.IndexFunc(got, func(pm denclient.PageMessage) bool { return pm.ID == id })
	if i < 0 {
		t.Fatalf("message %s isn't in history: %+v", id, got)
	}
	return got[i]
}

// The page's actions on a message as it shows it, each with its token.
func editShown(m *denclient.Manager, denID, channel string, shown denclient.PageMessage, text string) (denclient.PageMessage, error) {
	return m.Edit(context.Background(), denID, channel, shown.ID,
		denclient.PageEdit{EditRequest: denproto.EditRequest{Revision: shown.Revision, Text: text}, Shown: shown.Shown})
}

func tickShown(m *denclient.Manager, denID, channel string, shown denclient.PageMessage, n int, text string) (denclient.PageMessage, error) {
	return m.SetTask(context.Background(), denID, channel, shown.ID, n,
		denclient.PageTask{TaskRequest: denproto.TaskRequest{Checked: true, Text: text}, Shown: shown.Shown})
}

func forwardShown(m *denclient.Manager, denID, channel string, shown denclient.PageMessage, toDen, place string) (denclient.PageMessage, error) {
	return m.Forward(context.Background(), denID, channel, shown.ID,
		denclient.ForwardTo{Den: toDen, Channel: place, Nonce: denproto.Random(16), Shown: shown.Shown})
}

func replyShown(m *denclient.Manager, denID, channel string, shown denclient.PageMessage, text string) (denclient.PageMessage, error) {
	return m.Send(context.Background(), denID, channel, denclient.PageSend{
		SendRequest: denproto.SendRequest{Nonce: denproto.Random(16), Text: text, ReplyTo: shown.ID}, ReplyShown: shown.Shown})
}

// lyingDM is a DM between alice and bob with two messages of alice's, and
// the den listing the second under the first's ID.
func lyingDM(t *testing.T, one, other string) (h *denHost, alice, bob *denclient.Manager, denID, channel, dm string, first, second denclient.PageMessage) {
	t.Helper()
	h, alice, bob, denID, channel = chatDen(t)
	dm = openDM(t, alice, bob, denID)
	readyDM(t, alice, bob, denID, dm)
	sendDM(t, alice, denID, dm, one)
	sendDM(t, alice, denID, dm, other)
	// What alice's page shows, before the den lies.
	got := history(t, alice, denID, dm)
	if len(got) != 2 || got[0].Text != one || got[1].Text != other {
		t.Fatalf("alice's history: %+v", got)
	}
	first, second = got[0], got[1]
	listAs(t, h, first.ID, second.ID)
	return h, alice, bob, denID, channel, dm, first, second
}

// rowOf is what the den holds of a message: its revision and sealed text.
func rowOf(t *testing.T, h *denHost, id string) (revision int, sealed []byte) {
	t.Helper()
	if err := h.s.db.QueryRow(`SELECT revision, text FROM den_messages WHERE id = ?`, id).Scan(&revision, &sealed); err != nil {
		t.Fatal(err)
	}
	return revision, sealed
}

// refused checks an action the den's lie should have stopped: it failed as
// one on a message that isn't the one shown, and the den's row is as it
// was.
func refused(t *testing.T, what string, err error, h *denHost, id string, revision int, sealed []byte) {
	t.Helper()
	if !errors.Is(err, denclient.ErrNotShown) {
		t.Errorf("%s: %v, not that it isn't the message shown", what, err)
	}
	if rev, now := rowOf(t, h, id); rev != revision || !bytes.Equal(now, sealed) {
		t.Errorf("%s changed the den's row: revision %d, was %d", what, rev, revision)
	}
}

// A den that lists another message of a DM under a message's ID doesn't
// turn its author's edit onto that one: nothing is sealed under the other
// message's nonce, which the den could then show as that message, edited.
func TestAnEditStaysOnTheMessageShown(t *testing.T) {
	parallel(t)
	h, alice, bob, denID, _, dm, first, second := lyingDM(t, "see you at eight", "I never said that")
	revision, sealed := rowOf(t, h, first.ID)
	_, err := editShown(alice, denID, dm, first, "see you at nine")
	refused(t, "an edit", err, h, first.ID, revision, sealed)
	// The den hands what it got back as the second message.
	listAs(t, h, second.ID, first.ID)
	if got := shownTo(t, bob, denID, dm, second.ID); got.Text != second.Text || got.Revision != second.Revision {
		t.Errorf("alice edited %q, and bob reads her other message, %q, as %q at revision %d (locked %q)",
			first.Text, second.Text, got.Text, got.Revision, got.Locked)
	}
}

// Nor a tick, where the other message's task n has the same text.
func TestATickStaysOnTheMessageShown(t *testing.T) {
	parallel(t)
	h, alice, bob, denID, _, dm, first, second := lyingDM(t, "monday\n[ ] milk", "tuesday\n[ ] milk")
	revision, sealed := rowOf(t, h, first.ID)
	_, err := tickShown(alice, denID, dm, first, 0, "milk")
	refused(t, "a tick", err, h, first.ID, revision, sealed)
	listAs(t, h, second.ID, first.ID)
	if got := shownTo(t, bob, denID, dm, second.ID); got.Text != second.Text || got.Revision != second.Revision {
		t.Errorf("alice ticked %q, and bob reads her other list, %q, as %q at revision %d (locked %q)",
			first.Text, second.Text, got.Text, got.Revision, got.Locked)
	}
}

// Nor does a forward carry what the den lists under the ID then: the
// message goes as the page showed it, or not at all.
func TestAForwardCarriesTheMessageShown(t *testing.T) {
	parallel(t)
	h, alice, _, denID, channel, dm, first, second := lyingDM(t, "lunch at noon?", "the alarm code is 4471")
	h.upgradeMu.Lock()
	sends := len(h.sends)
	h.upgradeMu.Unlock()
	fwd, err := forwardShown(alice, denID, dm, first, denID, channel)
	if !errors.Is(err, denclient.ErrNotShown) {
		t.Errorf("alice forwarded %q to a channel, and %q went: %v", first.Text, fwd.Text, err)
	}
	h.upgradeMu.Lock()
	if len(h.sends) != sends {
		t.Errorf("the refused forward sent %s", h.sends[len(h.sends)-1])
	}
	h.upgradeMu.Unlock()
	for _, m := range history(t, alice, denID, channel) {
		if m.Text == second.Text {
			t.Errorf("the channel holds %q, which alice never forwarded", m.Text)
		}
	}
}

// A den that names another message as a reply's target, beside the seal,
// doesn't get the reply quoted under it: the reply names its target in
// its seal, and shows as one to a message that's gone.
func TestAReplyIsntShownUnderAnotherMessage(t *testing.T) {
	parallel(t)
	h, alice, bob, denID, _ := chatDen(t)
	dm := openDM(t, alice, bob, denID)
	readyDM(t, alice, bob, denID, dm)
	first := sendDM(t, alice, denID, dm, "want to get pizza?")
	second := sendDM(t, alice, denID, dm, "should I sell the car?")
	reply, err := replyShown(bob, denID, dm, shownTo(t, bob, denID, dm, first.ID), "yes!")
	if err != nil || reply.Reply == nil || reply.Reply.Text != first.Text || !bytes.Equal(reply.ReplyRef, first.Ref) {
		t.Fatalf("bob's reply: %+v %v", reply, err)
	}
	if got := shownTo(t, alice, denID, dm, reply.ID); got.Reply == nil || got.Reply.Text != first.Text || got.ReplyTo != first.ID ||
		!bytes.Equal(got.ReplyRef, first.Ref) {
		t.Fatalf("alice reads bob's reply as %+v", got)
	}
	hangOn(t, h, reply.ID, second.ID)
	got := shownTo(t, alice, denID, dm, reply.ID)
	if got.Reply != nil {
		t.Errorf("bob answered %q, and alice reads his %q under %q (reply_to %s, the second message's %s)",
			first.Text, got.Text, got.Reply.Text, got.ReplyTo, second.ID)
	}
	// The page takes a row for the target only by this.
	if !bytes.Equal(got.ReplyRef, first.Ref) || bytes.Equal(got.ReplyRef, second.Ref) {
		t.Errorf("the reply names %s as its target, not the first message's %s", got.ReplyRef, first.Ref)
	}
	// With the target deleted, it's a reply to a message that's gone, as
	// it always was.
	hangOn(t, h, reply.ID, first.ID)
	if err := alice.DeleteMessage(context.Background(), denID, first.ID); err != nil {
		t.Fatal(err)
	}
	if got := shownTo(t, alice, denID, dm, reply.ID); got.Reply != nil || got.ReplyTo != first.ID || !bytes.Equal(got.ReplyRef, first.Ref) {
		t.Errorf("a reply to a deleted message: %+v", got)
	}
}

// Nor does a message that replies to nothing show as a reply to one the
// den names.
func TestAMessageThatRepliesToNothingIsntHungOnAnother(t *testing.T) {
	parallel(t)
	h, alice, bob, denID, _ := chatDen(t)
	dm := openDM(t, alice, bob, denID)
	readyDM(t, alice, bob, denID, dm)
	first := sendDM(t, alice, denID, dm, "I quit my job")
	plain := sendDM(t, bob, denID, dm, "the puppy is home, come and see")
	hangOn(t, h, plain.ID, first.ID)
	notAReply := func(what string) {
		t.Helper()
		got := shownTo(t, alice, denID, dm, plain.ID)
		if got.ReplyTo != "" || got.Reply != nil || got.ReplyRef != nil {
			quote := ""
			if got.Reply != nil {
				quote = got.Reply.Text
			}
			t.Errorf("%s: bob's %q, which replies to nothing, reaches alice as a reply to %s, quoting %q", what, got.Text, got.ReplyTo, quote)
		}
	}
	notAReply("as sent")
	// An edit seals it again as it was: still no reply.
	if _, err := h.s.db.Exec(`UPDATE den_messages SET reply_to = NULL WHERE id = ?`, plain.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := editShown(bob, denID, dm, shownTo(t, bob, denID, dm, plain.ID), "the puppy is home"); err != nil {
		t.Fatal(err)
	}
	hangOn(t, h, plain.ID, first.ID)
	notAReply("edited")
}

// A reply goes on the message the page showed: where the den lists
// another under its ID, nothing is sent; a later revision of the message
// is still the message. An edit and a tick leave what a reply answers as
// it was sealed.
func TestAReplyIsHeldToTheMessageShown(t *testing.T) {
	parallel(t)
	h, alice, bob, denID, _ := chatDen(t)
	ctx := context.Background()
	dm := openDM(t, alice, bob, denID)
	readyDM(t, alice, bob, denID, dm)
	first := sendDM(t, alice, denID, dm, "want to get pizza?")
	second := sendDM(t, alice, denID, dm, "should I sell the car?")
	asShown := shownTo(t, bob, denID, dm, first.ID)
	sends := func() int {
		h.upgradeMu.Lock()
		defer h.upgradeMu.Unlock()
		return len(h.sends)
	}
	before := sends()
	// Without the token, or with one that's no token.
	for _, token := range []denproto.Bytes{nil, first.Ref, denproto.Random(71)} {
		_, err := bob.Send(ctx, denID, dm, denclient.PageSend{
			SendRequest: denproto.SendRequest{Nonce: denproto.Random(16), Text: "yes!", ReplyTo: first.ID}, ReplyShown: token})
		if !isInput(err) || errors.Is(err, denclient.ErrNotShown) {
			t.Errorf("a reply with a %d-byte token: %v", len(token), err)
		}
	}
	listAs(t, h, first.ID, second.ID)
	if _, err := replyShown(bob, denID, dm, asShown, "yes!"); !errors.Is(err, denclient.ErrNotShown) {
		t.Errorf("a reply to a message the den swapped: %v", err)
	}
	if n := sends(); n != before {
		t.Fatalf("%d refused replies reached the den", n-before)
	}
	// As it was, then edited: the reply still goes on it, and names it.
	if _, err := h.s.db.Exec(`DELETE FROM den_messages WHERE id = ?`, first.ID); err != nil {
		t.Fatal(err)
	}
	first = sendDM(t, alice, denID, dm, "want to get pizza?")
	asShown = shownTo(t, bob, denID, dm, first.ID)
	edited, err := editShown(alice, denID, dm, first, "want to get pizza tonight?")
	if err != nil || !bytes.Equal(edited.Ref, first.Ref) || bytes.Equal(edited.Shown, first.Shown) {
		t.Fatalf("an edit: %+v %v", edited, err)
	}
	reply, err := replyShown(bob, denID, dm, asShown, "yes!")
	if err != nil || reply.Reply == nil || reply.Reply.Text != edited.Text || !bytes.Equal(reply.ReplyRef, first.Ref) {
		t.Fatalf("a reply to a message edited since: %+v %v", reply, err)
	}
	// The den got the target's ID beside the seal, and nothing of the token.
	body, _ := lastSent(t, h)
	if got := keysOf(body); !slices.Equal(got, []string{"key_id", "nonce", "reply_to", "sealed", "text"}) {
		t.Errorf("the den got a reply's %v", got)
	}

	// Bob's edit and tick seal the reply again, still a reply to it.
	reply, err = editShown(bob, denID, dm, reply, "yes!\n[ ] book a table")
	if err != nil || !bytes.Equal(reply.ReplyRef, first.Ref) {
		t.Fatalf("an edit of a reply: %+v %v", reply, err)
	}
	reply, err = tickShown(bob, denID, dm, reply, 0, "book a table")
	if err != nil || reply.Revision != 3 || !bytes.Equal(reply.ReplyRef, first.Ref) {
		t.Fatalf("a tick on a reply: %+v %v", reply, err)
	}
	hangOn(t, h, reply.ID, second.ID)
	if got := shownTo(t, alice, denID, dm, reply.ID); got.Reply != nil || !bytes.Equal(got.ReplyRef, first.Ref) {
		t.Errorf("an edited reply the den hung on another message: %+v", got)
	}
	// A reply in a channel takes no token, and ignores one.
	general := channelIn(t, alice, denID, "general")
	said := send(t, alice, denID, general, "anyone for pizza?")
	for _, token := range []denproto.Bytes{nil, denproto.Random(72)} {
		got, err := bob.Send(ctx, denID, general, denclient.PageSend{
			SendRequest: denproto.SendRequest{Nonce: denproto.Random(16), Text: "me", ReplyTo: said.ID}, ReplyShown: token})
		if err != nil || got.Reply == nil || got.Reply.Text != said.Text || got.Ref != nil || got.Shown != nil || got.ReplyRef != nil {
			t.Errorf("a channel's reply with a %d-byte token: %+v %v", len(token), got, err)
		}
	}
}

// pageMessage reads a page's stream for an event of a message, and
// returns the message it carries.
func pageMessage(t *testing.T, stream <-chan denclient.PageEvent, typ, id string, revision int) denclient.PageMessage {
	t.Helper()
	timeout := time.After(10 * time.Second)
	for {
		select {
		case e, ok := <-stream:
			if !ok {
				t.Fatal("the page stream closed")
			}
			for _, ev := range e.Events {
				var pm denclient.PageMessage
				if ev.T == typ && json.Unmarshal(ev.D, &pm) == nil && pm.ID == id && pm.Revision == revision {
					return pm
				}
			}
		case <-timeout:
			t.Fatalf("no %s of message %s at revision %d reached the page", typ, id, revision)
		}
	}
}

// sameToken checks that a producer gave a sealed message the token another
// did: actions on a row that lacks it are refused there.
func sameToken(t *testing.T, where string, got, want denclient.PageMessage) {
	t.Helper()
	if len(got.Ref) != 32 || len(got.Shown) != 72 || !bytes.Equal(got.Shown[:32], got.Ref) {
		t.Errorf("%s: a %d-byte ref and a %d-byte token", where, len(got.Ref), len(got.Shown))
	}
	if !bytes.Equal(got.Ref, want.Ref) || !bytes.Equal(got.Shown, want.Shown) || !bytes.Equal(got.ReplyRef, want.ReplyRef) {
		t.Errorf("%s: ref %s, token %s and reply's %s, not %s, %s and %s", where, got.Ref, got.Shown, got.ReplyRef, want.Ref, want.Shown, want.ReplyRef)
	}
}

// Every way a DM's message reaches the page gives it the same token: the
// answers to a send, an edit, a tick and a forward, the page's events,
// history, a conflict's message, the den's own or this service's, and a
// collection's items. A channel's message has none.
func TestASealedMessageCarriesItsTokenEverywhere(t *testing.T) {
	parallel(t)
	h, alice, bob, denID, general := chatDen(t)
	ctx := context.Background()
	dm := openDM(t, alice, bob, denID)
	readyDM(t, alice, bob, denID, dm)
	stream, stop := bob.Stream()
	defer stop()

	sent := sendDM(t, alice, denID, dm, "the list:\n[ ] milk")
	if len(sent.Ref) != 32 || len(sent.Shown) != 72 || sent.ReplyRef != nil {
		t.Fatalf("a send's answer: %+v", sent)
	}
	sameToken(t, "the page's event", pageMessage(t, stream, denproto.EventMessageCreated, sent.ID, 1), sent)
	sameToken(t, "the author's history", shownTo(t, alice, denID, dm, sent.ID), sent)
	sameToken(t, "the other's history", shownTo(t, bob, denID, dm, sent.ID), sent)

	reply, err := replyShown(bob, denID, dm, sent, "and eggs")
	if err != nil || !bytes.Equal(reply.ReplyRef, sent.Ref) || bytes.Equal(reply.Ref, sent.Ref) {
		t.Fatalf("a reply's answer: %+v %v", reply, err)
	}
	sameToken(t, "a reply's event", pageMessage(t, stream, denproto.EventMessageCreated, reply.ID, 1), reply)
	sameToken(t, "a reply in history", shownTo(t, alice, denID, dm, reply.ID), reply)

	edited, err := editShown(alice, denID, dm, sent, "the list:\n[ ] milk\n[ ] eggs")
	if err != nil || !bytes.Equal(edited.Ref, sent.Ref) || bytes.Equal(edited.Shown, sent.Shown) {
		t.Fatalf("an edit's answer: %+v %v", edited, err)
	}
	sameToken(t, "an edit's event", pageMessage(t, stream, denproto.EventMessageUpdated, sent.ID, 2), edited)
	ticked, err := tickShown(alice, denID, dm, edited, 0, "milk")
	if err != nil || !bytes.Equal(ticked.Ref, sent.Ref) || bytes.Equal(ticked.Shown, edited.Shown) {
		t.Fatalf("a tick's answer: %+v %v", ticked, err)
	}
	sameToken(t, "a tick's event", pageMessage(t, stream, denproto.EventMessageUpdated, sent.ID, 3), ticked)
	sameToken(t, "history after both", shownTo(t, bob, denID, dm, sent.ID), ticked)

	// This service's conflict, on the token of a revision since replaced.
	var conflict *denclient.ErrEditConflict
	_, err = alice.Edit(ctx, denID, dm, sent.ID, denclient.PageEdit{EditRequest: denproto.EditRequest{Revision: 3, Text: "stale"}, Shown: edited.Shown})
	if !errors.As(err, &conflict) {
		t.Fatalf("an edit from a revision since replaced: %v", err)
	}
	sameToken(t, "this service's conflict", conflict.Current, ticked)
	// The den's own, where the message moved on between this service's
	// look and its edit: here to a revision nothing was sealed at.
	h.lie(func(w http.ResponseWriter, r *http.Request, den http.Handler) {
		if r.Method == http.MethodPatch {
			h.lie(nil)
			if _, err := h.s.db.Exec(`UPDATE den_messages SET revision = 4 WHERE id = ?`, sent.ID); err != nil {
				t.Error(err)
			}
		}
		den.ServeHTTP(w, r)
	})
	conflict = nil
	_, err = editShown(alice, denID, dm, ticked, "stale too")
	if !errors.As(err, &conflict) || conflict.Current.Revision != 4 || !bytes.Equal(conflict.Current.Ref, sent.Ref) ||
		len(conflict.Current.Shown) != 72 || bytes.Equal(conflict.Current.Shown, ticked.Shown) {
		t.Fatalf("the den's conflict: %v", err)
	}
	if _, err := h.s.db.Exec(`UPDATE den_messages SET revision = 3 WHERE id = ?`, sent.ID); err != nil {
		t.Fatal(err)
	}

	// A forward's answer is a message of its own; a collection's item is
	// the message as history has it.
	fwd, err := forwardShown(bob, denID, dm, shownTo(t, bob, denID, dm, sent.ID), denID, dm)
	if err != nil || len(fwd.Ref) != 32 || len(fwd.Shown) != 72 || bytes.Equal(fwd.Ref, sent.Ref) || fwd.ReplyRef != nil {
		t.Fatalf("a forward's answer: %+v %v", fwd, err)
	}
	sameToken(t, "a forward in history", shownTo(t, alice, denID, dm, fwd.ID), fwd)
	viewOf(t, bob, denID, "collections", func(v denclient.View) bool { return v.HasCollections })
	saved, err := bob.CreatePersonalCollection(ctx, denID, "Saved")
	if err != nil {
		t.Fatal(err)
	}
	for _, id := range []string{sent.ID, reply.ID} {
		if _, err := bob.AddCollectionItem(ctx, denID, saved.ID, id); err != nil {
			t.Fatal(err)
		}
	}
	items, err := bob.CollectionItems(ctx, denID, saved.ID)
	if err != nil || len(items.Items) != 2 {
		t.Fatalf("the collection's items: %+v %v", items, err)
	}
	for _, item := range items.Items {
		want := ticked
		if item.Message.ID == reply.ID {
			want = reply
		}
		sameToken(t, "a collection's item", item.Message, want)
	}

	plain, err := alice.Send(ctx, denID, general, denclient.PageSend{SendRequest: denproto.SendRequest{Nonce: denproto.Random(16), Text: "hello"}})
	if err != nil || plain.Ref != nil || plain.Shown != nil || plain.ReplyRef != nil {
		t.Fatalf("a channel's message: %+v %v", plain, err)
	}
	if got := shownTo(t, bob, denID, general, plain.ID); got.Ref != nil || got.Shown != nil || got.ReplyRef != nil {
		t.Errorf("a channel's message in history: %+v", got)
	}
}

// A member whose Dens keeps a cache gets the same token from it: in
// history read from the cache, and in the events that tell the page what
// changed while the member was away.
func TestTheCacheGivesASealedMessageItsToken(t *testing.T) {
	parallel(t)
	h, alice, _, denID, _ := chatDen(t)
	s := newCachedStore(t)
	carol, stop := cachedMember(t, h, alice, denID, s)
	dm := openDM(t, alice, carol, denID)
	readyDM(t, alice, carol, denID, dm)
	sent := sendDM(t, alice, denID, dm, "see you at eight")
	before := h.history.Load()
	eventually(t, "the message in carol's history", func() bool { return len(history(t, carol, denID, dm)) == 1 })
	sameToken(t, "history through the cache", shownTo(t, carol, denID, dm, sent.ID), sent)
	sameToken(t, "history from the cache", shownTo(t, carol, denID, dm, sent.ID), sent)
	if got := h.history.Load() - before; got > 1 {
		t.Fatalf("%d requests for a page of history the cache held", got)
	}

	stop()
	edited, err := editShown(alice, denID, dm, sent, "see you at nine")
	if err != nil {
		t.Fatal(err)
	}
	h.restart()
	carol, stop = h.clientFrom(t, s, noOwnDen)
	defer stop()
	stream, done := carol.Stream()
	defer done()
	sameToken(t, "the event of what changed while away", pageMessage(t, stream, denproto.EventMessageUpdated, sent.ID, 2), edited)
	sameToken(t, "the cache's history after it", shownTo(t, carol, denID, dm, sent.ID), edited)
	// And it forwards from the cache by it.
	notes := openNotes(t, carol, denID)
	if fwd, err := forwardShown(carol, denID, dm, shownTo(t, carol, denID, dm, sent.ID), denID, notes.ID); err != nil || fwd.Text != edited.Text {
		t.Errorf("a forward read from the cache: %+v %v", fwd, err)
	}
	if _, err := forwardShown(carol, denID, dm, sent, denID, notes.ID); !isInput(err) || !strings.Contains(err.Error(), "changed") {
		t.Errorf("a forward from the cache of a revision since replaced: %v", err)
	}
}

// An action in a DM or notes needs the message's token, and a channel's
// takes none and ignores one. Nothing of a token reaches the den.
func TestActionsInADMNeedTheToken(t *testing.T) {
	parallel(t)
	h, alice, bob, denID, general := chatDen(t)
	ctx := context.Background()
	dm := openDM(t, alice, bob, denID)
	readyDM(t, alice, bob, denID, dm)
	sent := sendDM(t, alice, denID, dm, "the list:\n[ ] milk")
	revision, sealed := rowOf(t, h, sent.ID)

	// Every request the den gets from here on, and its body.
	var mu sync.Mutex
	var got []string
	h.lie(func(w http.ResponseWriter, r *http.Request, den http.Handler) {
		body, _ := io.ReadAll(r.Body)
		r.Body = io.NopCloser(bytes.NewReader(body))
		mu.Lock()
		got = append(got, r.Method+" "+r.URL.RequestURI()+" "+string(body))
		mu.Unlock()
		den.ServeHTTP(w, r)
	})
	defer h.lie(nil)

	for _, token := range []denproto.Bytes{nil, sent.Ref, append(denproto.Bytes{0}, sent.Shown...)} {
		what := fmt.Sprintf("with a %d-byte token", len(token))
		check := func(action string, err error) {
			t.Helper()
			if !isInput(err) || errors.Is(err, denclient.ErrNotShown) {
				t.Errorf("%s %s: %v", action, what, err)
			}
		}
		_, err := alice.Edit(ctx, denID, dm, sent.ID, denclient.PageEdit{EditRequest: denproto.EditRequest{Revision: 1, Text: "mine"}, Shown: token})
		check("an edit", err)
		_, err = alice.SetTask(ctx, denID, dm, sent.ID, 0, denclient.PageTask{TaskRequest: denproto.TaskRequest{Checked: true, Text: "milk"}, Shown: token})
		check("a tick", err)
		_, err = alice.Forward(ctx, denID, dm, sent.ID, denclient.ForwardTo{Den: denID, Channel: general, Nonce: denproto.Random(16), Shown: token})
		check("a forward", err)
	}
	if rev, now := rowOf(t, h, sent.ID); rev != revision || !bytes.Equal(now, sealed) {
		t.Fatalf("an action without its token changed the message: revision %d", rev)
	}

	// With it, each goes through.
	edited, err := editShown(alice, denID, dm, sent, "the list:\n[ ] milk\n[ ] eggs")
	if err != nil {
		t.Fatal(err)
	}
	ticked, err := tickShown(alice, denID, dm, edited, 1, "eggs")
	if err != nil || ticked.Text != "the list:\n[ ] milk\n[x] eggs" {
		t.Fatalf("a tick: %+v %v", ticked, err)
	}
	if _, err := replyShown(bob, denID, dm, ticked, "thanks"); err != nil {
		t.Fatal(err)
	}
	if fwd, err := forwardShown(alice, denID, dm, ticked, denID, general); err != nil || fwd.Text != ticked.Text {
		t.Fatalf("a forward: %+v %v", fwd, err)
	}

	// A channel's message takes each without one, and with one that's
	// nothing.
	said, err := alice.Send(ctx, denID, general, denclient.PageSend{SendRequest: denproto.SendRequest{Nonce: denproto.Random(16), Text: "[ ] bread"}})
	if err != nil {
		t.Fatal(err)
	}
	junk := denproto.Random(72)
	if said, err = alice.Edit(ctx, denID, general, said.ID, denclient.PageEdit{EditRequest: denproto.EditRequest{Revision: 1, Text: "[ ] rye bread"}, Shown: junk}); err != nil {
		t.Errorf("a channel's edit with a token: %v", err)
	}
	if _, err := alice.Edit(ctx, denID, general, said.ID, denclient.PageEdit{EditRequest: denproto.EditRequest{Revision: 2, Text: "[ ] rye"}}); err != nil {
		t.Errorf("a channel's edit: %v", err)
	}
	if _, err := alice.SetTask(ctx, denID, general, said.ID, 0, denclient.PageTask{TaskRequest: denproto.TaskRequest{Checked: true, Text: "rye"}, Shown: junk}); err != nil {
		t.Errorf("a channel's tick with a token: %v", err)
	}
	if _, err := alice.Forward(ctx, denID, general, said.ID, denclient.ForwardTo{Den: denID, Channel: dm, Nonce: denproto.Random(16), Shown: junk}); err != nil {
		t.Errorf("a channel's forward with a token: %v", err)
	}

	h.lie(nil)
	mu.Lock()
	defer mu.Unlock()
	writes := 0
	for _, req := range got {
		for _, word := range []string{"shown", `"ref"`, "reply_ref", sent.Shown.String(), sent.Ref.String(), edited.Shown.String(), ticked.Shown.String(), junk.String()} {
			if strings.Contains(req, word) {
				t.Errorf("the den got %s in %.120s", word, req)
			}
		}
		if !strings.HasPrefix(req, "GET ") {
			writes++
		}
	}
	if writes < 8 {
		t.Fatalf("the den got %d writes: %q", writes, got)
	}
}

// An edit is held to the revision the page showed: one made from a
// revision since replaced is a conflict, with the message as it is now to
// edit on from. A conflict of the den's that names another message isn't
// one: the page would take that message for its base.
func TestAnEditIsHeldToTheRevisionShown(t *testing.T) {
	parallel(t)
	h, alice, bob, denID, _ := chatDen(t)
	ctx := context.Background()
	dm := openDM(t, alice, bob, denID)
	readyDM(t, alice, bob, denID, dm)
	first := sendDM(t, alice, denID, dm, "see you at eight")
	second := sendDM(t, alice, denID, dm, "I never said that")
	edited, err := editShown(alice, denID, dm, first, "see you at nine")
	if err != nil {
		t.Fatal(err)
	}
	// The first revision's token, with the number of the revision the
	// message is at now, or with none: the number alone would take it for
	// current.
	var conflict *denclient.ErrEditConflict
	for _, revision := range []int{0, 2} {
		_, err := alice.Edit(ctx, denID, dm, first.ID, denclient.PageEdit{EditRequest: denproto.EditRequest{Revision: revision, Text: "at ten"}, Shown: first.Shown})
		if !errors.As(err, &conflict) || conflict.Current.Text != edited.Text || !bytes.Equal(conflict.Current.Shown, edited.Shown) {
			t.Fatalf("an edit at revision %d with the token of revision 1: %v", revision, err)
		}
	}
	// The page edits on from the conflict's message.
	again, err := editShown(alice, denID, dm, conflict.Current, "at ten")
	if err != nil || again.Revision != 3 || again.Text != "at ten" {
		t.Fatalf("an edit from the conflict's message: %+v %v", again, err)
	}

	// The den answers the edit with a conflict, and the other message as
	// what the first now is.
	revision, sealed := rowOf(t, h, second.ID)
	h.lie(func(w http.ResponseWriter, r *http.Request, den http.Handler) {
		if r.Method == http.MethodPatch {
			h.lie(nil)
			listAs(t, h, first.ID, second.ID)
			if _, err := h.s.db.Exec(`UPDATE den_messages SET revision = 9 WHERE id = ?`, first.ID); err != nil {
				t.Error(err)
			}
		}
		den.ServeHTTP(w, r)
	})
	_, err = editShown(alice, denID, dm, again, "at eleven")
	if !errors.Is(err, denclient.ErrNotShown) {
		t.Errorf("the den's conflict naming another message: %v", err)
	}
	if rev, now := rowOf(t, h, second.ID); rev != revision || !bytes.Equal(now, sealed) {
		t.Errorf("the second message changed: revision %d", rev)
	}
}

// A tick lands on a later revision of the message shown, where its task
// still reads as ticked, as three quick ticks on a list do; and each of
// its tries is held to that message, so a den that swaps the row between
// two of them gets nothing.
func TestATickIsHeldToTheMessageOnEveryTry(t *testing.T) {
	parallel(t)
	h, alice, bob, denID, _ := chatDen(t)
	dm := openDM(t, alice, bob, denID)
	readyDM(t, alice, bob, denID, dm)
	list := sendDM(t, alice, denID, dm, "[ ] milk\n[ ] eggs\n[ ] bread")
	other := sendDM(t, alice, denID, dm, "[ ] milk\n[ ] eggs\n[ ] the deposit")
	// Three ticks from the page's one copy of the list.
	for n, task := range []string{"milk", "eggs", "bread"} {
		got, err := tickShown(alice, denID, dm, list, n, task)
		if err != nil || got.Revision != n+2 || !bytes.Equal(got.Ref, list.Ref) {
			t.Fatalf("tick %d from the first revision's token: %+v %v", n, got, err)
		}
	}
	if got := shownTo(t, bob, denID, dm, list.ID); got.Text != "[x] milk\n[x] eggs\n[x] bread" {
		t.Fatalf("bob reads %q", got.Text)
	}
	// A task that moved is a conflict, with the same message.
	var conflict *denclient.ErrEditConflict
	if _, err := tickShown(alice, denID, dm, list, 2, "butter"); !errors.As(err, &conflict) || !bytes.Equal(conflict.Current.Ref, list.Ref) {
		t.Fatalf("a tick on a task that isn't there: %v", err)
	}

	// The first try meets a conflict of the den's, on the same message;
	// the second finds the other message under the ID.
	revision, sealed := rowOf(t, h, other.ID)
	patches := 0
	h.lie(func(w http.ResponseWriter, r *http.Request, den http.Handler) {
		if r.Method != http.MethodPatch {
			den.ServeHTTP(w, r)
			return
		}
		patches++
		h.lie(nil)
		if _, err := h.s.db.Exec(`UPDATE den_messages SET revision = revision + 1 WHERE id = ?`, list.ID); err != nil {
			t.Error(err)
		}
		den.ServeHTTP(w, r)
		listAs(t, h, list.ID, other.ID)
	})
	_, err := alice.SetTask(context.Background(), denID, dm, list.ID, 1,
		denclient.PageTask{TaskRequest: denproto.TaskRequest{Checked: false, Text: "eggs"}, Shown: list.Shown})
	if !errors.Is(err, denclient.ErrNotShown) || patches != 1 {
		t.Errorf("a tick whose message the den swapped between tries: %v, after %d edits", err, patches)
	}
	if rev, now := rowOf(t, h, list.ID); rev != revision || !bytes.Equal(now, sealed) {
		t.Errorf("the other list, under the ticked one's ID, changed: revision %d", rev)
	}
}

// A forward carries the revision the page showed, or says the message
// changed.
func TestAForwardOfAMessageThatChanged(t *testing.T) {
	parallel(t)
	h, alice, bob, denID, general := chatDen(t)
	dm := openDM(t, alice, bob, denID)
	readyDM(t, alice, bob, denID, dm)
	sent := sendDM(t, alice, denID, dm, "lunch at noon?")
	asShown := shownTo(t, bob, denID, dm, sent.ID)
	if _, err := editShown(alice, denID, dm, sent, "the alarm code is 4471"); err != nil {
		t.Fatal(err)
	}
	h.upgradeMu.Lock()
	sends := len(h.sends)
	h.upgradeMu.Unlock()
	_, err := forwardShown(bob, denID, dm, asShown, denID, general)
	if !isInput(err) || errors.Is(err, denclient.ErrNotShown) || err.Error() != "That message changed. Look at it again before you forward it." {
		t.Errorf("a forward of a message edited since the page showed it: %v", err)
	}
	h.upgradeMu.Lock()
	defer h.upgradeMu.Unlock()
	if len(h.sends) != sends {
		t.Errorf("it sent %s", h.sends[len(h.sends)-1])
	}
}

// A reply this device can't open shows as no reply: what it answers is
// inside its seal, and the den's word alone would have the page quote
// whichever message the den names. It carries its token all the same, and
// reads as a reply once it opens.
func TestALockedReplyShowsNoQuote(t *testing.T) {
	parallel(t)
	h, alice, _, denID, _ := chatDen(t)
	desk := h.client(t, noOwnDen)
	joined := joinWithCodes(t, alice, desk, denID, "dora")
	dm := openDM(t, alice, desk, denID)
	readyDM(t, alice, desk, denID, dm)
	first := sendDM(t, alice, denID, dm, "want to get pizza?")
	reply, err := replyShown(desk, denID, dm, shownTo(t, desk, denID, dm, first.ID), "yes!")
	if err != nil {
		t.Fatal(err)
	}

	fresh := h.client(t, noOwnDen)
	if _, err := signIn(t, fresh, denclient.SignInRequest{Den: "https://example.com", Username: "dora", Password: "next password", RecoveryCode: joined.RecoveryCodes[0]}); err != nil {
		t.Fatal(err)
	}
	waitFor(t, fresh, "the fresh machine connected", connected)
	got := shownTo(t, fresh, denID, dm, reply.ID)
	if got.Locked != "no_seal" || got.ReplyTo != "" || got.Reply != nil || got.ReplyRef != nil {
		t.Errorf("a reply that doesn't open: %+v", got)
	}
	if !bytes.Equal(got.Ref, reply.Ref) || !bytes.Equal(got.Shown, reply.Shown) {
		t.Errorf("a reply that doesn't open carries ref %s and token %s, not %s and %s", got.Ref, got.Shown, reply.Ref, reply.Shown)
	}
	if err := fresh.TypeSeal(context.Background(), denID, joined.Seal); err != nil {
		t.Fatal(err)
	}
	got = shownTo(t, fresh, denID, dm, reply.ID)
	if got.Locked != "" || got.ReplyTo != first.ID || got.Reply == nil || got.Reply.Text != first.Text {
		t.Errorf("the reply, opened: %+v", got)
	}
	sameToken(t, "the reply, opened", got, reply)
}

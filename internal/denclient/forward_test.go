package denclient_test

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"maps"
	"net"
	"reflect"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/Data-Corruption/dens.chat/internal/denclient"
	"github.com/Data-Corruption/dens.chat/internal/denproto"
)

// secondDen starts Second Den, made by carol's install, which m joins as
// bob, with a channel, lobby. m reaches it at example.com at its own
// port.
func secondDen(t *testing.T, m *denclient.Manager) (h *denHost, carol *denclient.Manager, denID, lobby string) {
	t.Helper()
	ctx := context.Background()
	h = startDen(t, newStore(t), time.Hour)
	h.d.RelaxLimits()
	_, port, _ := net.SplitHostPort(h.public.Listener.Addr().String())
	code, err := h.d.Create(ctx, "Second Den", "https://example.com:"+port)
	if err != nil {
		t.Fatal(err)
	}
	carol = h.client(t, h.own())
	var joined denclient.Status
	for range 100 {
		joined, err = status(carol.JoinOwn(ctx, code, denclient.JoinRequest{Username: "carol", DisplayName: "Carol", Password: "correct horse"}))
		if err != denclient.ErrNotStarted {
			break
		}
		time.Sleep(10 * time.Millisecond)
	}
	if err != nil {
		t.Fatal(err)
	}
	denID = joined.DenID
	invite, _, err := carol.CreateInvite(ctx, denID, denproto.InviteCreateRequest{})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := m.Join(ctx, invite, denclient.JoinRequest{Username: "bob", DisplayName: "Bob", Password: "correct horse"}); err != nil {
		t.Fatal(err)
	}
	name := "lobby"
	if err := carol.Manage(ctx, denID, "channels", "POST", "", denproto.ChannelRequest{Name: &name}); err != nil {
		t.Fatal(err)
	}
	for _, who := range []*denclient.Manager{carol, m} {
		lobby = channelIn(t, who, denID, "lobby")
	}
	return h, carol, denID, lobby
}

// channelIn waits for a den's channel of that name to reach a member's
// Dens, and returns its ID.
func channelIn(t *testing.T, m *denclient.Manager, denID, name string) string {
	t.Helper()
	v := viewOf(t, m, denID, "#"+name, func(v denclient.View) bool {
		return v.Status.State == denclient.StateConnected && channelNamed(v, name)
	})
	return v.Channels[slices.IndexFunc(v.Channels, func(c denproto.Channel) bool { return c.Name == name })].ID
}

// forward forwards a message as the member's page shows it, with its
// token where it's a DM's or a note's.
func forward(t *testing.T, m *denclient.Manager, denID, channel, message, toDen, place string) denclient.PageMessage {
	t.Helper()
	ctx := context.Background()
	page, err := m.History(ctx, denID, channel, denclient.HistoryQuery{Around: message, Limit: 1})
	if err != nil || len(page.Messages) != 1 || page.Messages[0].ID != message {
		t.Fatalf("the message to forward: %+v %v", page.Messages, err)
	}
	fwd, err := m.Forward(ctx, denID, channel, message, denclient.ForwardTo{Den: toDen, Channel: place, Nonce: denproto.Random(16), Shown: page.Messages[0].Shown})
	if err != nil {
		t.Fatalf("forward to %s: %v", place, err)
	}
	return fwd
}

// lastSent is what the den was last sent as a message, by its fields, and
// as it came.
func lastSent(t *testing.T, h *denHost) (map[string]json.RawMessage, string) {
	t.Helper()
	h.upgradeMu.Lock()
	defer h.upgradeMu.Unlock()
	var body map[string]json.RawMessage
	if len(h.sends) == 0 || json.Unmarshal(h.sends[len(h.sends)-1], &body) != nil {
		t.Fatalf("no send to read: %d", len(h.sends))
	}
	return body, string(h.sends[len(h.sends)-1])
}

func keysOf(m map[string]json.RawMessage) []string {
	return slices.Sorted(maps.Keys(m))
}

// newest is a place's newest message as a member's Dens opens it.
func newest(t *testing.T, m *denclient.Manager, denID, channel string) denclient.PageMessage {
	t.Helper()
	got := history(t, m, denID, channel)
	if len(got) == 0 {
		t.Fatalf("nothing in %s", channel)
	}
	return got[len(got)-1]
}

// waitNewest polls history until the newest message in channel is wantID,
// waiting for a live message.created event to update a cached channel.
func waitNewest(t *testing.T, m *denclient.Manager, denID, channel, wantID string) denclient.PageMessage {
	t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	for {
		got := history(t, m, denID, channel)
		if len(got) > 0 && got[len(got)-1].ID == wantID {
			return got[len(got)-1]
		}
		if time.Now().After(deadline) {
			t.Fatalf("channel %s never showed %s (got %d messages)", channel, wantID, len(got))
		}
		time.Sleep(20 * time.Millisecond)
	}
}

// sameFile checks that a forward's file opens for its reader as the
// original does for its own, its preview too, under an ID of its own in
// the same den.
func sameFile(t *testing.T, what string, from *denclient.Manager, fromDen, fromCh, fromMsg string, orig denproto.File, to *denclient.Manager,
	toDen, toCh, toMsg string, got denproto.File) {
	t.Helper()
	if fromDen == toDen && got.ID == orig.ID || got.Name != orig.Name || got.Type != orig.Type || got.Spoiler != orig.Spoiler || (got.Thumb == nil) != (orig.Thumb == nil) {
		t.Errorf("%s: %+v, from %+v", what, got, orig)
		return
	}
	want, _, err := fetchIn(t, from, fromDen, fromCh, fromMsg, orig.ID, false)
	if err != nil {
		t.Fatal(err)
	}
	data, _, err := fetchIn(t, to, toDen, toCh, toMsg, got.ID, false)
	if err != nil || !bytes.Equal(data, want) {
		t.Errorf("%s opens as %d bytes, %v, not the original's %d", what, len(data), err, len(want))
	}
	if got.Thumb != nil {
		if _, kind, err := fetchIn(t, to, toDen, toCh, toMsg, got.ID, true); err != nil || !kind.Image() {
			t.Errorf("%s's preview: %v, %v", what, kind, err)
		}
	}
}

// A message's text and files forward from a channel to a DM and the
// member's notes, and from the DM back to a channel, each as its
// sender's own, marked, with its spoiler, and nothing of where it came
// from, its reply, its author, its channel, to the den or in the seal.
// What reads it opens its photo; nobody edits or ticks it after. A DM's
// mark is its seal's, never the den's, and a page's send marks nothing.
func TestForwardWithItsFiles(t *testing.T) {
	parallel(t)
	h, alice, bob, denID, _ := chatDen(t)
	ctx := context.Background()
	general := channelIn(t, alice, denID, "general")
	photo := upload(t, alice, denID, "IMG_1234.jpg", gpsJPEG(t))
	doc := upload(t, alice, denID, "list.txt", []byte("milk\neggs\n"))
	first := send(t, alice, denID, general, "first")
	src, err := alice.Send(ctx, denID, general, denclient.PageSend{SendRequest: denproto.SendRequest{Nonce: denproto.Random(16), Text: "[ ] the beach ||at noon||",
		ReplyTo: first.ID, Attachments: []string{photo.ID, doc.ID}, Spoilers: []string{photo.ID}}})
	if err != nil || len(src.Attachments) != 2 || !src.Attachments[0].Spoiler {
		t.Fatalf("the original: %+v %v", src, err)
	}

	dm := openDM(t, bob, alice, denID)
	readyDM(t, bob, alice, denID, dm)
	notes := openNotes(t, bob, denID)

	denBytes, err := denproto.ParseBytes(denID, denproto.IDSize)
	if err != nil {
		t.Fatal(err)
	}
	wantSrc := &denproto.ForwardSource{DenID: denBytes, ChannelID: general, MessageID: src.ID}

	bobID := me(t, bob, denID).ID
	for _, place := range []struct {
		name, id string
		reader   *denclient.Manager
	}{{"the DM", dm, alice}, {"bob's notes", notes.ID, bob}} {
		fwd := forward(t, bob, denID, general, src.ID, denID, place.id)
		if !fwd.Forwarded || !reflect.DeepEqual(fwd.ForwardSource, wantSrc) || fwd.AuthorID != bobID || fwd.Text != src.Text || fwd.ReplyTo != "" || len(fwd.Attachments) != 2 {
			t.Fatalf("forwarded to %s: %+v", place.name, fwd)
		}
		if body, _ := lastSent(t, h); !slices.Equal(keysOf(body), []string{"attachments", "key_id", "nonce", "sealed", "text"}) {
			t.Errorf("forwarded to %s, the den was sent %v", place.name, keysOf(body))
		}
		p, err := denclient.PayloadOf(place.reader, denID, place.id, fwd.ID)
		if err != nil || !p.Forwarded || !reflect.DeepEqual(p.ForwardSource, wantSrc) || p.Text != src.Text || len(p.Files) != 2 {
			t.Errorf("forwarded to %s, its seal holds %+v, %v", place.name, p, err)
		}
		got := newest(t, place.reader, denID, place.id)
		if got.ID != fwd.ID || !got.Forwarded || !reflect.DeepEqual(got.ForwardSource, wantSrc) || got.Locked != "" || got.EditedBy != "" || len(got.Editors) != 0 || got.Text != src.Text {
			t.Fatalf("%s reads %+v", place.name, got)
		}
		for i := range src.Attachments {
			sameFile(t, place.name+"'s file", alice, denID, general, src.ID, src.Attachments[i], place.reader, denID, place.id, got.ID, got.Attachments[i])
		}
	}

	// From the DM to a channel: spoiler kept by the den, and NEVER a forward_source
	// even though inDM carried a sealed forward_source from general.
	inDM := newest(t, bob, denID, dm)
	back := forward(t, bob, denID, dm, inDM.ID, denID, general)
	if body, _ := lastSent(t, h); !slices.Equal(keysOf(body), []string{"attachments", "forwarded", "nonce", "spoilers", "text"}) {
		t.Errorf("forwarded to general, the den was sent %v", keysOf(body))
	}
	got := newest(t, alice, denID, general)
	if got.ID != back.ID || !got.Forwarded || got.ForwardSource != nil || got.Text != src.Text || len(got.Attachments) != 2 {
		t.Fatalf("general reads %+v", got)
	}
	for i := range inDM.Attachments {
		sameFile(t, "general's file", bob, denID, dm, inDM.ID, inDM.Attachments[i], alice, denID, general, got.ID, got.Attachments[i])
	}

	// A sealed place's mark is its seal's alone, and only a forward
	// marks a message or carries a forward_source.
	plain := sendDM(t, bob, denID, dm, "plain")
	if _, err := h.s.db.Exec(`UPDATE den_messages SET forwarded = 1 WHERE id = ?`, plain.ID); err != nil {
		t.Fatal(err)
	}
	if got := newest(t, alice, denID, dm); got.ID != plain.ID || got.Forwarded || got.ForwardSource != nil {
		t.Errorf("a DM's message the den marked reads %+v", got)
	}
	if m, err := bob.Send(ctx, denID, general, denclient.PageSend{SendRequest: denproto.SendRequest{Nonce: denproto.Random(16), Text: "mine", Forwarded: true, ForwardSource: wantSrc}}); err != nil || m.Forwarded || m.ForwardSource != nil {
		t.Errorf("a send the page marked: %+v %v", m, err)
	}

	// A forward is its sender's to delete, not to edit, share or tick.
	for _, m := range []denclient.PageMessage{back, inDM} {
		// Each with the token a DM's needs, so it's the forward that's
		// refused; the den refuses a channel's in words of its own.
		notForwards := func(err error) bool {
			return err == nil || m.ChannelID == dm && !strings.Contains(err.Error(), "forward")
		}
		if _, err := bob.Edit(ctx, denID, m.ChannelID, m.ID, denclient.PageEdit{EditRequest: denproto.EditRequest{Revision: m.Revision, Text: "mine now"}, Shown: m.Shown}); notForwards(err) {
			t.Errorf("bob edited a forward in %s: %v", m.ChannelID, err)
		}
		others := []string{me(t, alice, denID).ID}
		if _, err := bob.Edit(ctx, denID, m.ChannelID, m.ID, denclient.PageEdit{EditRequest: denproto.EditRequest{Revision: m.Revision, Text: m.Text, Editors: &others}, Shown: m.Shown}); notForwards(err) {
			t.Errorf("bob shared a forward in %s: %v", m.ChannelID, err)
		}
		if _, err := bob.SetTask(ctx, denID, m.ChannelID, m.ID, 0, denclient.PageTask{TaskRequest: denproto.TaskRequest{Checked: true, Text: "the beach ||at noon||"}, Shown: m.Shown}); notForwards(err) {
			t.Errorf("bob ticked a forward in %s: %v", m.ChannelID, err)
		}
		// Its sender takes a file off it, which frees their space, and
		// swaps none: their files list it as a forward's.
		page, err := bob.Files(ctx, denID, "")
		if err != nil {
			t.Fatal(err)
		}
		for _, f := range page.Files {
			if f.Forwarded != (f.MessageID != "") {
				t.Errorf("bob's files list %s, on message %q, as forwarded: %v", f.Name, f.MessageID, f.Forwarded)
			}
		}
		doc := m.Attachments[1].ID
		place := ""
		if m.ChannelID == dm {
			place = dm
		}
		up, err := bob.Replace(ctx, denID, place, doc, "other.txt", 5, strings.NewReader("other"))
		if err != nil {
			t.Fatal(err)
		}
		if err := bob.SwapFile(ctx, denID, m.ChannelID, m.ID, doc, up.ID, fileShown(t, bob, denID, doc)); err == nil {
			t.Errorf("bob swapped a file of a forward in %s: %v", m.ChannelID, err)
		}
		if err := bob.RemoveFile(ctx, denID, m.ChannelID, m.ID, doc, fileShown(t, bob, denID, doc)); err != nil {
			t.Errorf("bob taking a file off his forward in %s: %v", m.ChannelID, err)
		}
		if left, _ := messageIn(t, alice, denID, m.ChannelID, m.ID); !left.Forwarded || left.Text != m.Text || len(left.Attachments) != 1 ||
			left.Attachments[0].ID != m.Attachments[0].ID {
			t.Errorf("alice reads the forward in %s, a file off, as %+v", m.ChannelID, left)
		}
		if err := bob.DeleteMessage(ctx, denID, m.ID); err != nil {
			t.Errorf("bob deleting his forward in %s: %v", m.ChannelID, err)
		}
	}
}

// A video the media module can't decode forwards with the preview its
// original had, which the page drew.
func TestForwardKeepsAPagesPreview(t *testing.T) {
	parallel(t)
	_, alice, bob, denID, general := chatDen(t)
	ctx := context.Background()
	clip := upload(t, alice, denID, "clip.mp4", mediaFile(t, "meta.mp4"))
	img := testPreview(t, 64, 48)
	if _, err := alice.SetThumb(ctx, denID, clip.ID, int64(len(img)), bytes.NewReader(img)); err != nil {
		t.Fatal(err)
	}
	attach(t, alice, denID, general, clip.ID)
	src := newest(t, bob, denID, general)
	dm := openDM(t, bob, alice, denID)
	readyDM(t, bob, alice, denID, dm)
	fwd := forward(t, bob, denID, general, src.ID, denID, dm)
	got := newest(t, alice, denID, dm)
	if got.ID != fwd.ID || len(got.Attachments) != 1 || got.Attachments[0].Thumb == nil {
		t.Fatalf("the DM reads %+v", got)
	}
	sameFile(t, "the clip", bob, denID, general, src.ID, src.Attachments[0], alice, denID, dm, got.ID, got.Attachments[0])

	// And on from the DM, where the preview is a sealed blob of its own,
	// opened by what the message forwarded seals of it.
	on := forward(t, bob, denID, dm, fwd.ID, denID, general)
	last := newest(t, alice, denID, general)
	if last.ID != on.ID || len(last.Attachments) != 1 || last.Attachments[0].Thumb == nil {
		t.Fatalf("the channel reads %+v", last)
	}
	sameFile(t, "the clip, forwarded on", alice, denID, dm, got.ID, got.Attachments[0], alice, denID, general, last.ID, last.Attachments[0])
}

// randomFile is n random bytes that read as no kind of media: random ones
// now and then start as an MPEG audio frame does, and the upload refuses
// them as a damaged one.
func randomFile(n int) []byte {
	data := denproto.Random(n)
	data[0] = '#'
	return data
}

// A forward goes to another den, from a channel and from a DM, where
// another member reads it, marked, and opens its photo.
func TestForwardToAnotherDen(t *testing.T) {
	parallel(t)
	_, alice, bob, denID, general := chatDen(t)
	h2, carol, den2, lobby := secondDen(t, bob)
	src, err := alice.Send(context.Background(), denID, general, denclient.PageSend{SendRequest: denproto.SendRequest{Nonce: denproto.Random(16), Text: "look",
		Attachments: []string{upload(t, alice, denID, "IMG_1234.jpg", gpsJPEG(t)).ID}}})
	if err != nil {
		t.Fatal(err)
	}
	denBytes, err := denproto.ParseBytes(denID, denproto.IDSize)
	if err != nil {
		t.Fatal(err)
	}
	wantSrc := &denproto.ForwardSource{DenID: denBytes, ChannelID: general, MessageID: src.ID}
	fwd := forward(t, bob, denID, general, src.ID, den2, lobby)
	got := newest(t, carol, den2, lobby)
	if got.ID != fwd.ID || !got.Forwarded || !reflect.DeepEqual(got.ForwardSource, wantSrc) || got.Text != "look" || len(got.Attachments) != 1 {
		t.Fatalf("lobby reads %+v", got)
	}
	sameFile(t, "lobby's photo", alice, denID, general, src.ID, src.Attachments[0], carol, den2, lobby, got.ID, got.Attachments[0])
	if body, raw := lastSent(t, h2); !slices.Equal(keysOf(body), []string{"attachments", "forward_source", "forwarded", "nonce", "text"}) ||
		strings.Contains(raw, "http") || strings.Contains(raw, "example.com") || strings.Contains(raw, "127.0.0.1") {
		t.Errorf("Second Den was sent %s", raw)
	}

	dm := openDM(t, bob, alice, denID)
	readyDM(t, bob, alice, denID, dm)
	inDM := forward(t, bob, denID, general, src.ID, denID, dm)
	if !reflect.DeepEqual(inDM.ForwardSource, wantSrc) {
		t.Fatalf("channel->DM forward_source = %+v, want %+v", inDM.ForwardSource, wantSrc)
	}
	theirs := openDM(t, bob, carol, den2)
	readyDM(t, bob, carol, den2, theirs)
	across := forward(t, bob, denID, dm, inDM.ID, den2, theirs)
	got = newest(t, carol, den2, theirs)
	if got.ID != across.ID || !got.Forwarded || got.ForwardSource != nil || got.Text != "look" || len(got.Attachments) != 1 {
		t.Fatalf("carol's DM reads %+v", got)
	}
	if p, err := denclient.PayloadOf(carol, den2, theirs, across.ID); err != nil || p.ForwardSource != nil {
		t.Errorf("DM->DM seal carried forward_source: %+v %v", p, err)
	}
	sameFile(t, "the DM's photo", bob, denID, dm, inDM.ID, inDM.Attachments[0], carol, den2, theirs, got.ID, got.Attachments[0])
}

// A member whose Dens keeps a cache forwards a DM's photo, its message read
// through the cache, to another den, where it opens. Started again while
// that den is down, its state from the cache says nothing of forwards:
// Forward says the den is offline, not that it's too old.
func TestForwardThroughTheCache(t *testing.T) {
	parallel(t)
	h, alice, _, denID, _ := chatDen(t)
	ctx := context.Background()
	s := newCachedStore(t)
	erin, stop := h.clientFrom(t, s, noOwnDen)
	invite, _, err := alice.CreateInvite(ctx, denID, denproto.InviteCreateRequest{})
	if err != nil {
		t.Fatal(err)
	}
	join(t, erin, invite, "erin")
	h2, carol, den2, lobby := secondDen(t, erin)
	dm := openDM(t, alice, erin, denID)
	readyDM(t, alice, erin, denID, dm)
	photo := gpsJPEG(t)
	up, err := alice.Upload(ctx, denID, dm, "IMG_1234.jpg", int64(len(photo)), bytes.NewReader(photo))
	if err != nil {
		t.Fatal(err)
	}
	attach(t, alice, denID, dm, up.ID)
	var src denclient.PageMessage
	for deadline := time.Now().Add(5 * time.Second); src.ID == ""; time.Sleep(20 * time.Millisecond) {
		if got := history(t, erin, denID, dm); len(got) > 0 {
			src = got[len(got)-1]
		} else if time.Now().After(deadline) {
			t.Fatal("the photo never reached erin")
		}
	}
	fwd := forward(t, erin, denID, dm, src.ID, den2, lobby)
	got := newest(t, carol, den2, lobby)
	if got.ID != fwd.ID || !got.Forwarded || len(got.Attachments) != 1 {
		t.Fatalf("lobby reads %+v", got)
	}
	sameFile(t, "lobby's photo", erin, denID, dm, src.ID, src.Attachments[0], carol, den2, lobby, got.ID, got.Attachments[0])

	h2.stop()
	stop()
	erin, _ = h.clientFrom(t, s, noOwnDen)
	viewOf(t, erin, den2, "Second Den from the cache", func(v denclient.View) bool { return channelNamed(v, "lobby") })
	viewOf(t, erin, denID, "Chat Den", func(v denclient.View) bool { return v.Status.State == denclient.StateConnected })
	_, err = erin.Forward(ctx, denID, dm, src.ID, denclient.ForwardTo{Den: den2, Channel: lobby, Nonce: denproto.Random(16)})
	if !isInput(err) || !strings.Contains(err.Error(), "offline") {
		t.Errorf("forwarded to a den that's down: %v", err)
	}
}

// A den that's down still forwards what the cache holds of it. Started
// again, the member's Dens has that den's state from the cache alone,
// which tells its DM from its channel, and each one's text goes to a den
// that's up.
func TestForwardFromADenThatsDown(t *testing.T) {
	parallel(t)
	h, alice, _, denID, general := chatDen(t)
	ctx := context.Background()
	s := newCachedStore(t)
	erin, stop := h.clientFrom(t, s, noOwnDen)
	invite, _, err := alice.CreateInvite(ctx, denID, denproto.InviteCreateRequest{})
	if err != nil {
		t.Fatal(err)
	}
	join(t, erin, invite, "erin")
	h2, carol, den2, lobby := secondDen(t, erin)
	dm := openDM(t, carol, erin, den2)
	readyDM(t, carol, erin, den2, dm)
	said := send(t, carol, den2, lobby, "the plan is on the board")
	private := sendDM(t, carol, den2, dm, "a private word")
	from := []struct{ channel, id, text string }{{lobby, said.ID, said.Text}, {dm, private.ID, private.Text}}
	for _, f := range from {
		eventually(t, "the message in erin's cache", func() bool {
			got := history(t, erin, den2, f.channel)
			return len(got) > 0 && got[len(got)-1].ID == f.id
		})
	}

	h2.stop()
	stop()
	erin, stop = h.clientFrom(t, s, noOwnDen)
	defer stop()
	if v := viewOf(t, erin, den2, "Second Den from the cache", func(v denclient.View) bool { return channelNamed(v, "lobby") }); v.Status.State == denclient.StateConnected {
		t.Fatal("the den that's down is connected")
	}
	viewOf(t, erin, denID, "Chat Den", func(v denclient.View) bool { return v.Status.State == denclient.StateConnected })
	for _, f := range from {
		fwd := forward(t, erin, den2, f.channel, f.id, denID, general)
		if got := waitNewest(t, alice, denID, general, fwd.ID); !got.Forwarded || got.Text != f.text {
			t.Errorf("#general reads %+v, forwarded from %s of a den that's down", got, f.channel)
		}
	}
}

// A file larger than the place's den takes, or past the member's space
// there, sends nothing: nothing goes up, and no message goes.
func TestForwardWithinThePlacesLimits(t *testing.T) {
	parallel(t)
	_, alice, bob, denID, general := chatDen(t)
	h2, carol, den2, lobby := secondDen(t, bob)
	ctx := context.Background()
	limits := denproto.Limits{FileSize: 1 << 20, MemberStorage: 3 << 19, DenStorage: 1 << 30}
	if err := carol.UpdateDen(ctx, den2, denproto.DenUpdateRequest{Limits: &limits}); err != nil {
		t.Fatal(err)
	}
	viewOf(t, bob, den2, "the new limits", func(v denclient.View) bool { return v.Limits == limits })
	theirs := openDM(t, bob, carol, den2)
	readyDM(t, bob, carol, den2, theirs)
	// post sends a message of files of those sizes, a small one first,
	// which a forward would upload before it reached the last.
	post := func(sizes ...int) denclient.PageMessage {
		var ids []string
		for _, n := range append([]int{1000}, sizes...) {
			ids = append(ids, upload(t, alice, denID, "data.bin", randomFile(n)).ID)
		}
		m, err := alice.Send(ctx, denID, general, denclient.PageSend{SendRequest: denproto.SendRequest{Nonce: denproto.Random(16), Text: "data", Attachments: ids}})
		if err != nil {
			t.Fatal(err)
		}
		return m
	}
	stored := func() int64 { return h2.uploads.Load() }
	// refused forwards m to place, which refuses it with want, or as
	// input with none.
	refused := func(what string, m denclient.PageMessage, place string, want error) {
		t.Helper()
		before, sent := stored(), len(history(t, carol, den2, place))
		_, err := bob.Forward(ctx, denID, general, m.ID, denclient.ForwardTo{Den: den2, Channel: place, Nonce: denproto.Random(16)})
		if err == nil || want != nil && !errors.Is(err, want) || want == nil && !isInput(err) {
			t.Errorf("%s: %v", what, err)
		}
		if after := stored(); after != before || len(history(t, carol, den2, place)) != sent {
			t.Errorf("%s made %d uploads, and the place holds %d messages, %d before", what, after-before, len(history(t, carol, den2, place)), sent)
		}
	}
	big := post(1<<20 + 1)
	refused("too large for lobby", big, lobby, denclient.ErrTooLarge)
	// Sealed, a file a little under the limit takes more than it.
	edge := post(1<<20 - 16)
	refused("too large sealed", edge, theirs, denclient.ErrTooLarge)
	forward(t, bob, denID, general, edge.ID, den2, lobby)
	refused("past bob's space", post(1<<19+1024), lobby, nil)
}

// What can't go says so: a poll; a message to a channel whose den keeps
// no forward's mark, though a DM there takes it; one to a voice channel or
// a place this Dens doesn't hold; and a DM that holds since the other
// member's keys changed. None of its files goes up first.
func TestForwardRefusals(t *testing.T) {
	parallel(t)
	h, alice, bob, denID, _ := chatDen(t)
	ids := []string{me(t, alice, denID).ID, me(t, bob, denID).ID}
	ctx := context.Background()
	general := channelIn(t, alice, denID, "general")
	poll, err := alice.Send(ctx, denID, general, denclient.PageSend{SendRequest: denproto.SendRequest{Nonce: denproto.Random(16), Text: "Lunch?",
		Poll: &denproto.PollRequest{Choices: []string{"Tacos", "Pho"}, Hours: 1, ShowVoters: denproto.VotersNever, ShowTotals: denproto.TotalsLive}}})
	if err != nil {
		t.Fatal(err)
	}
	dm := openDM(t, bob, alice, denID)
	readyDM(t, bob, alice, denID, dm)
	if _, err := bob.Forward(ctx, denID, general, poll.ID, denclient.ForwardTo{Den: denID, Channel: dm, Nonce: denproto.Random(16)}); !isInput(err) {
		t.Errorf("a poll forwarded: %v", err)
	}
	plain := send(t, alice, denID, general, "plain")
	if err := denclient.ForgetForward(bob, denID); err != nil {
		t.Fatal(err)
	}
	if _, err := bob.Forward(ctx, denID, general, plain.ID, denclient.ForwardTo{Den: denID, Channel: general, Nonce: denproto.Random(16)}); !isInput(err) {
		t.Errorf("forwarded to a den that keeps no mark: %v", err)
	}
	forward(t, bob, denID, general, plain.ID, denID, dm)

	filed, err := alice.Send(ctx, denID, general, denclient.PageSend{SendRequest: denproto.SendRequest{Nonce: denproto.Random(16), Text: "data",
		Attachments: []string{upload(t, alice, denID, "data.bin", randomFile(1000)).ID}}})
	if err != nil {
		t.Fatal(err)
	}
	name, kind := "hall", denproto.KindVoice
	if err := alice.Manage(ctx, denID, "channels", "POST", "", denproto.ChannelRequest{Name: &name, Kind: kind}); err != nil {
		t.Fatal(err)
	}
	hall := channelIn(t, alice, denID, "hall")
	for _, place := range []string{hall, "987654"} {
		before := h.uploads.Load()
		if _, err := alice.Forward(ctx, denID, general, filed.ID, denclient.ForwardTo{Den: denID, Channel: place, Nonce: denproto.Random(16)}); !isInput(err) {
			t.Errorf("forwarded to %s, no place for a message: %v", place, err)
		}
		if n := h.uploads.Load() - before; n != 0 {
			t.Errorf("a forward to %s, no place for a message, made %d uploads", place, n)
		}
	}

	if _, err := alice.Compare(ctx, denID, ids[1], codeOf(t, bob, denID, ids[0]).Mine); err != nil {
		t.Fatal(err)
	}
	if _, err := bob.StartOver(ctx, denID, "correct horse"); err != nil {
		t.Fatal(err)
	}
	theirs := sendDM(t, bob, denID, dm, "a new key")
	viewOf(t, alice, denID, "bob's keys changed, and his key", func(v denclient.View) bool {
		return v.Identities[ids[1]].Held && slices.ContainsFunc(v.DMKeys, func(k denclient.PageKey) bool { return k.ID == theirs.KeyID })
	})
	if _, err := alice.Forward(ctx, denID, general, plain.ID, denclient.ForwardTo{Den: denID, Channel: dm, Nonce: denproto.Random(16)}); !isInput(err) ||
		!strings.Contains(err.Error(), "keys changed") {
		t.Errorf("forwarded into a DM that holds: %v", err)
	}
	before := h.uploads.Load()
	if _, err := alice.Forward(ctx, denID, general, filed.ID, denclient.ForwardTo{Den: denID, Channel: dm, Nonce: denproto.Random(16)}); !isInput(err) ||
		!strings.Contains(err.Error(), "keys changed") {
		t.Errorf("forwarded a file into a DM that holds: %v", err)
	}
	if n := h.uploads.Load() - before; n != 0 {
		t.Errorf("a forward into a DM that holds made %d uploads", n)
	}
}

// Forward makes the member's notes as they're picked, so it sends to them
// before the den's word of them comes: the notes' kind, kept from the den's
// answer, is enough to seal under.
func TestForwardToNotesJustMade(t *testing.T) {
	parallel(t)
	h, alice, bob, denID, general := chatDen(t)
	ctx := context.Background()
	src := send(t, alice, denID, general, "for later")
	viewOf(t, bob, denID, "notes offered", func(v denclient.View) bool { return v.HasNotes })
	notes, err := bob.OpenNotes(ctx, denID)
	if err != nil {
		t.Fatal(err)
	}
	if err := denclient.ForgetChannel(bob, denID, notes.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := bob.Forward(ctx, denID, general, src.ID, denclient.ForwardTo{Den: denID, Channel: notes.ID, Nonce: denproto.Random(16)}); err != nil {
		t.Fatalf("forwarded to notes just made: %v", err)
	}
	if body, _ := lastSent(t, h); !slices.Equal(keysOf(body), []string{"key_id", "nonce", "sealed", "text"}) {
		t.Errorf("the den was sent %v", keysOf(body))
	}
}

// Forward links carry (den_id, channel_id, message_id) from text channels
// across channels, cache/offline, live events, DMs and notes (sealed inside
// DMPayload, opened on a second device); re-forwarding a channel forward
// points to the forwarded channel message; DM and Notes forwards never carry
// a source; hostile unsealed forward_source on a DM is rejected/stripped; and
// an older den without forward_links still accepts channel forwards cleanly.
func TestForwardLinks(t *testing.T) {
	parallel(t)
	h, alice, bob, denID, general := chatDen(t)
	ctx := context.Background()
	denBytes, err := denproto.ParseBytes(denID, denproto.IDSize)
	if err != nil {
		t.Fatal(err)
	}
	if v, err := bob.View(denID); err != nil || !v.ForwardLinks {
		t.Fatalf("view.ForwardLinks = %v, %v", v.ForwardLinks, err)
	}

	// Create channels B and C for same-den and re-forward checks.
	for _, n := range []string{"chan-b", "chan-c"} {
		name := n
		if err := alice.Manage(ctx, denID, "channels", "POST", "", denproto.ChannelRequest{Name: &name}); err != nil {
			t.Fatal(err)
		}
	}
	chanB := channelIn(t, bob, denID, "chan-b")
	chanC := channelIn(t, bob, denID, "chan-c")
	channelIn(t, alice, denID, "chan-b")
	channelIn(t, alice, denID, "chan-c")

	// Cached client (erin) joins to verify live event and offline cache round-trip.
	s := newCachedStore(t)
	erin, stopErin := h.clientFrom(t, s, noOwnDen)
	invite, _, err := alice.CreateInvite(ctx, denID, denproto.InviteCreateRequest{})
	if err != nil {
		t.Fatal(err)
	}
	join(t, erin, invite, "erin")
	channelIn(t, erin, denID, "chan-b")
	channelIn(t, erin, denID, "chan-c")
	events, unsub := erin.Stream()
	defer unsub()

	// 1. Channel A -> Channel B (same den): live event, history, and cache.
	msgA := send(t, alice, denID, general, "from general")
	wantA := &denproto.ForwardSource{DenID: denBytes, ChannelID: general, MessageID: msgA.ID}
	fwdB := forward(t, bob, denID, general, msgA.ID, denID, chanB)
	if !reflect.DeepEqual(fwdB.ForwardSource, wantA) {
		t.Fatalf("channel->channel ForwardSource = %+v, want %+v", fwdB.ForwardSource, wantA)
	}
	// Verify live event carries ForwardSource on erin's stream.
	var gotEvent denclient.PageMessage
	deadline := time.After(5 * time.Second)
	for gotEvent.ID != fwdB.ID {
		select {
		case pe := <-events:
			for _, ev := range pe.Events {
				if ev.T == denproto.EventMessageCreated {
					var pm denclient.PageMessage
					if json.Unmarshal(ev.D, &pm) == nil && pm.ID == fwdB.ID {
						gotEvent = pm
					}
				}
			}
		case <-deadline:
			t.Fatal("timed out waiting for live message.created event")
		}
	}
	if !reflect.DeepEqual(gotEvent.ForwardSource, wantA) {
		t.Fatalf("live event ForwardSource = %+v, want %+v", gotEvent.ForwardSource, wantA)
	}

	// 2. Re-forwarding channel B's forward to channel C points to channel B's message.
	fwdC := forward(t, bob, denID, chanB, fwdB.ID, denID, chanC)
	wantB := &denproto.ForwardSource{DenID: denBytes, ChannelID: chanB, MessageID: fwdB.ID}
	if !reflect.DeepEqual(fwdC.ForwardSource, wantB) {
		t.Fatalf("re-forward ForwardSource = %+v, want %+v", fwdC.ForwardSource, wantB)
	}
	if gotC := waitNewest(t, erin, denID, chanC, fwdC.ID); !reflect.DeepEqual(gotC.ForwardSource, wantB) {
		t.Fatalf("erin history ForwardSource = %+v, want %+v", gotC.ForwardSource, wantB)
	}
	// Read chan-b history into cache so erin can read both cached offline.
	if gotB := waitNewest(t, erin, denID, chanB, fwdB.ID); !reflect.DeepEqual(gotB.ForwardSource, wantA) {
		t.Fatalf("erin chan-b history ForwardSource = %+v, want %+v", gotB.ForwardSource, wantA)
	}

	// 3. Channel -> DM and Channel -> Notes (sealed), opened on bob's second device.
	dm := openDM(t, bob, alice, denID)
	readyDM(t, bob, alice, denID, dm)
	notes := openNotes(t, bob, denID)

	fwdDM := forward(t, bob, denID, general, msgA.ID, denID, dm)
	if body, _ := lastSent(t, h); !slices.Equal(keysOf(body), []string{"key_id", "nonce", "sealed", "text"}) {
		t.Errorf("channel->DM wire fields: %v", keysOf(body))
	}
	fwdNotes := forward(t, bob, denID, general, msgA.ID, denID, notes.ID)
	if body, _ := lastSent(t, h); !slices.Equal(keysOf(body), []string{"key_id", "nonce", "sealed", "text"}) {
		t.Errorf("channel->notes wire fields: %v", keysOf(body))
	}

	laptop := h.client(t, noOwnDen)
	signInApproved(t, laptop, bob, denID, denclient.SignInRequest{Den: "https://example.com", Username: "bob", Password: "correct horse"}, false)
	waitFor(t, laptop, "laptop connected", connected)
	viewOf(t, laptop, denID, "notes on laptop", func(v denclient.View) bool {
		return slices.ContainsFunc(v.Channels, func(c denproto.Channel) bool { return c.ID == notes.ID })
	})
	if gotDM := newest(t, laptop, denID, dm); !reflect.DeepEqual(gotDM.ForwardSource, wantA) {
		t.Fatalf("laptop DM ForwardSource = %+v, want %+v", gotDM.ForwardSource, wantA)
	}
	if gotNotes := newest(t, laptop, denID, notes.ID); !reflect.DeepEqual(gotNotes.ForwardSource, wantA) {
		t.Fatalf("laptop notes ForwardSource = %+v, want %+v", gotNotes.ForwardSource, wantA)
	}

	// 4. DM -> channel, DM -> DM, Notes -> channel, Notes -> DM NEVER carry ForwardSource,
	// even when re-forwarding a channel forward that landed in DM or Notes.
	dm2 := openDM(t, bob, erin, denID)
	readyDM(t, bob, erin, denID, dm2)
	for name, tc := range map[string]struct {
		fromCh, fromMsg, toCh string
		reader                *denclient.Manager
	}{
		"DM->channel":    {dm, fwdDM.ID, chanC, alice},
		"DM->DM":         {dm, fwdDM.ID, dm2, erin},
		"Notes->channel": {notes.ID, fwdNotes.ID, chanC, alice},
		"Notes->DM":      {notes.ID, fwdNotes.ID, dm2, erin},
	} {
		out := forward(t, bob, denID, tc.fromCh, tc.fromMsg, denID, tc.toCh)
		if out.ForwardSource != nil {
			t.Errorf("%s carried ForwardSource: %+v", name, out.ForwardSource)
		}
		if got := waitNewest(t, tc.reader, denID, tc.toCh, out.ID); got.ForwardSource != nil {
			t.Errorf("%s reader saw ForwardSource: %+v", name, got.ForwardSource)
		}
		if tc.toCh == dm2 {
			if p, err := denclient.PayloadOf(tc.reader, denID, tc.toCh, out.ID); err != nil || p.ForwardSource != nil {
				t.Errorf("%s seal carried ForwardSource: %+v %v", name, p, err)
			}
		}
	}

	// 5. Hostile den injecting forward_source outside seal on a DM is rejected
	// by History (CheckMessage) and stripped by openLocked.
	injected := sendDM(t, bob, denID, dm, "injected check")
	if _, err := h.s.db.Exec(`UPDATE den_messages SET forwarded = 1, forward_den = ?, forward_channel = ?, forward_message = ? WHERE id = ?`,
		[]byte(denBytes), general, msgA.ID, injected.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := alice.History(ctx, denID, dm, denclient.HistoryQuery{}); err == nil {
		t.Error("History accepted a hostile den's unsealed forward_source on a DM message")
	}
	// Restore row so direct OpenMessage test can read the sealed payload cleanly.
	if _, err := h.s.db.Exec(`UPDATE den_messages SET forwarded = 0, forward_den = NULL, forward_channel = NULL, forward_message = NULL WHERE id = ?`,
		injected.ID); err != nil {
		t.Fatal(err)
	}
	var rawSealed, rawNonce []byte
	var rawKeyID int64
	if err := h.s.db.QueryRow(`SELECT text, nonce, key_id FROM den_messages WHERE id = ?`, injected.ID).Scan(&rawSealed, &rawNonce, &rawKeyID); err != nil {
		t.Fatal(err)
	}
	opened, err := denclient.OpenMessage(alice, denID, denproto.Message{
		ID: injected.ID, ChannelID: dm, AuthorID: me(t, bob, denID).ID, Revision: 1,
		Sealed: rawSealed, Nonce: rawNonce, KeyID: denproto.FormatID(rawKeyID),
		Forwarded: true, ForwardSource: wantA,
	})
	if err != nil || opened.Locked != "" || opened.Forwarded || opened.ForwardSource != nil {
		t.Errorf("openLocked kept unsealed forward_source on DM: %+v %v", opened, err)
	}

	// 6. Older den without forward_links (forward: true, forward_links: false):
	// channel forward succeeds cleanly without sending forward_source.
	if err := denclient.ForgetForwardLinks(bob, denID); err != nil {
		t.Fatal(err)
	}
	older := forward(t, bob, denID, general, msgA.ID, denID, chanC)
	if !older.Forwarded || older.ForwardSource != nil {
		t.Fatalf("older den forward: %+v", older)
	}
	if body, _ := lastSent(t, h); !slices.Equal(keysOf(body), []string{"forwarded", "nonce", "text"}) {
		t.Errorf("older den without forward_links was sent %v", keysOf(body))
	}

	// 7. Cache round-trip across restart and while den is offline preserves ForwardSource.
	stopErin()
	erinRestarted, _ := h.clientFrom(t, s, noOwnDen)
	viewOf(t, erinRestarted, denID, "cached state after restart", func(v denclient.View) bool { return channelNamed(v, "chan-b") })
	h.stop()
	waitFor(t, erinRestarted, "den offline", func(s denclient.Status) bool { return !connected(s) })
	if gotB := newest(t, erinRestarted, denID, chanB); !reflect.DeepEqual(gotB.ForwardSource, wantA) {
		t.Fatalf("offline cached ForwardSource = %+v, want %+v", gotB.ForwardSource, wantA)
	}
}

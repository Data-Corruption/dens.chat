package denclient_test

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/json"
	"net/http"
	"slices"
	"testing"
	"time"

	"github.com/Data-Corruption/dens.chat/internal/cache"
	"github.com/Data-Corruption/dens.chat/internal/denclient"
	"github.com/Data-Corruption/dens.chat/internal/denproto"
	"github.com/Data-Corruption/dens.chat/internal/media"
)

// cachedMember joins a den as carol from an install whose client keeps a
// cache, and returns how to stop that client, which starts again on the
// same install with h.clientFrom.
func cachedMember(t *testing.T, h *denHost, owner *denclient.Manager, denID string, s store) (*denclient.Manager, func()) {
	t.Helper()
	invite, _, err := owner.CreateInvite(context.Background(), denID, denproto.InviteCreateRequest{})
	if err != nil {
		t.Fatal(err)
	}
	m, stop := h.clientFrom(t, s, noOwnDen)
	join(t, m, invite, "carol")
	return m, stop
}

// restartMember stops a member's client and starts it again on the same
// install, as an update does, and waits for it to connect.
func restartMember(t *testing.T, h *denHost, s store, stop func()) (*denclient.Manager, func()) {
	t.Helper()
	stop()
	m, stop := h.clientFrom(t, s, noOwnDen)
	waitFor(t, m, "the member connected again", connected)
	return m, stop
}

// postFile sends a file in a message, and returns the file and message.
func postFile(t *testing.T, m *denclient.Manager, denID, channelID, name string, data []byte) (denclient.Uploaded, denproto.Message) {
	t.Helper()
	up := upload(t, m, denID, name, data)
	msg, err := m.Send(context.Background(), denID, channelID, denclient.PageSend{SendRequest: denproto.SendRequest{Nonce: denproto.Random(16), Attachments: []string{up.ID}}})
	if err != nil {
		t.Fatal(err)
	}
	return up, msg.Message
}

// look has a member's page load a channel, as it does before it shows a
// message's files, and fetch a file and its preview, if it has one. The
// page shows a file once the member has its message, from the channel's
// history or its socket, which says what the cache keeps the file for.
func look(t *testing.T, m *denclient.Manager, denID, channelID string, up denclient.Uploaded) (full, thumb []byte) {
	t.Helper()
	message := ""
	eventually(t, "the file's message", func() bool {
		page, err := m.History(context.Background(), denID, channelID, denclient.HistoryQuery{})
		if err != nil {
			t.Fatal(err)
		}
		for _, pm := range page.Messages {
			if slices.ContainsFunc(pm.Attachments, func(f denproto.File) bool { return f.ID == up.ID }) {
				message = pm.ID
			}
		}
		return message != ""
	})
	full, _, err := fetchIn(t, m, denID, channelID, message, up.ID, false)
	if err != nil {
		t.Fatal(err)
	}
	if up.Thumb != nil {
		if thumb, _, err = fetchIn(t, m, denID, channelID, message, up.ID, true); err != nil {
			t.Fatal(err)
		}
	}
	return full, thumb
}

// randomBytes is n bytes of noise that Dens takes for no kind of media.
// The client sends a photo, video or audio file through the media module,
// which can't read noise, and noise looks like one now and then: an MPEG
// audio frame's two-byte sync alone, in one of a few thousand.
func randomBytes(n int) []byte {
	b := make([]byte, n)
	for {
		rand.Read(b)
		if media.Sniff(b[:min(n, media.SniffLen)]) == media.Other {
			return b
		}
	}
}

// eventually polls until cond holds.
func eventually(t *testing.T, what string, cond func() bool) {
	t.Helper()
	deadline := time.Now().Add(10 * time.Second)
	for !cond() {
		if time.Now().After(deadline) {
			t.Fatalf("timed out waiting for %s", what)
		}
		time.Sleep(20 * time.Millisecond)
	}
}

// gone reports whether a file of a message no longer opens: not from the
// cache, and not from the den, which deleted it.
func gone(t *testing.T, m *denclient.Manager, denID, channel, message, id string) bool {
	t.Helper()
	_, _, err := fetchIn(t, m, denID, channel, message, id, false)
	return denproto.IsCode(err, denproto.CodeNotFound)
}

func TestCachedFilesOutlastRestarts(t *testing.T) {
	parallel(t)
	h, owner, _, denID, channelID := chatDen(t)
	s := newCachedStore(t)
	member, stop := cachedMember(t, h, owner, denID, s)
	photo, photoMsg := postFile(t, owner, denID, channelID, "photo.jpg", gpsJPEG(t))
	clip, clipMsg := postFile(t, owner, denID, channelID, "clip.bin", randomBytes(3<<20+12345))
	wantPhoto, wantThumb := look(t, member, denID, channelID, photo)
	wantClip, _ := look(t, member, denID, channelID, clip)
	if member.CacheUsage().Used < int64(len(wantClip)) {
		t.Fatalf("the cache holds %d bytes", member.CacheUsage().Used)
	}

	check := func(when string) {
		t.Helper()
		before := h.files.Load()
		// Without the den, what the page showed still opens.
		full, _, err := fetchIn(t, member, denID, channelID, photoMsg.ID, photo.ID, false)
		if err != nil {
			t.Fatalf("%s: %v", when, err)
		}
		thumb, _, err := fetchIn(t, member, denID, channelID, photoMsg.ID, photo.ID, true)
		if err != nil || !bytes.Equal(full, wantPhoto) || !bytes.Equal(thumb, wantThumb) {
			t.Fatalf("%s: the photo came back changed: %v", when, err)
		}
		f, err := member.OpenFile(context.Background(), denID, clip.ID, denclient.FileAt{Channel: channelID, Message: clipMsg.ID}, false)
		if err != nil {
			t.Fatalf("%s: %v", when, err)
		}
		// A player seeking reads from the middle.
		mid := make([]byte, 100_000)
		_, err = f.ReadAt(mid, 2<<20)
		f.Close()
		if err != nil || !bytes.Equal(mid, wantClip[2<<20:2<<20+100_000]) {
			t.Fatalf("%s: the middle of the clip: %v", when, err)
		}
		if got := h.files.Load() - before; got != 0 {
			t.Fatalf("%s: %d requests for files reached the den", when, got)
		}
	}
	check("again")
	h.restart()
	member, stop = restartMember(t, h, s, stop)
	check("after the member's service and the den restarted")
	h.stop()
	check("with the den away")

	// Emptying the cache, as the settings do, leaves the files to the den.
	if err := member.ClearCache(); err != nil {
		t.Fatal(err)
	}
	if usage := member.CacheUsage(); usage.Used != 0 || usage.Limit != cache.DefaultLimit {
		t.Fatalf("after emptying: %+v", usage)
	}
	if _, _, err := fetchIn(t, member, denID, channelID, photoMsg.ID, photo.ID, false); err == nil {
		t.Fatal("an emptied cache still served a file with the den away")
	}
	stop()
}

func TestFilesThatWentLeaveTheCache(t *testing.T) {
	parallel(t)
	h, owner, _, denID, channelID := chatDen(t)
	ctx := context.Background()
	s := newCachedStore(t)
	member, stop := cachedMember(t, h, owner, denID, s)
	name := "doomed"
	if err := owner.Manage(ctx, denID, "channels", http.MethodPost, "", denproto.ChannelRequest{Name: &name}); err != nil {
		t.Fatal(err)
	}
	var doomed string
	viewOf(t, member, denID, "the second channel", func(v denclient.View) bool {
		for _, c := range v.Channels {
			if c.Name == name {
				doomed = c.ID
			}
		}
		return doomed != ""
	})
	a, msgA := postFile(t, owner, denID, channelID, "a.bin", randomBytes(200_000))
	b, msgB := postFile(t, owner, denID, channelID, "b.bin", randomBytes(200_000))
	c, msgC := postFile(t, owner, denID, doomed, "c.bin", randomBytes(200_000))
	live, msgLive := postFile(t, owner, denID, channelID, "live.bin", randomBytes(200_000))
	for _, f := range []struct {
		up      denclient.Uploaded
		channel string
	}{{a, channelID}, {b, channelID}, {c, doomed}, {live, channelID}} {
		look(t, member, denID, f.channel, f.up)
	}

	// While the member is connected, a delete takes its file out at once.
	if err := owner.DeleteMessage(ctx, denID, msgLive.ID); err != nil {
		t.Fatal(err)
	}
	eventually(t, "a deleted message's file to leave the cache", func() bool { return gone(t, member, denID, channelID, msgLive.ID, live.ID) })

	// While it's away, the changes since say what went.
	stop()
	if err := owner.DeleteMessage(ctx, denID, msgA.ID); err != nil {
		t.Fatal(err)
	}
	if err := owner.Manage(ctx, denID, "channels", http.MethodDelete, doomed, nil); err != nil {
		t.Fatal(err)
	}
	h.restart()
	member, stop = restartMember(t, h, s, stop)
	defer stop()
	eventually(t, "the deleted message's file to leave the cache", func() bool { return gone(t, member, denID, channelID, msgA.ID, a.ID) })
	eventually(t, "the deleted channel's file to leave the cache", func() bool { return gone(t, member, denID, doomed, msgC.ID, c.ID) })
	before := h.files.Load()
	look(t, member, denID, channelID, b)
	if h.files.Load() != before {
		t.Fatal("a file nothing deleted didn't come from the cache")
	}
	_ = msgB
}

func TestANewEpochStartsTheCacheAgain(t *testing.T) {
	parallel(t)
	h, owner, _, denID, channelID := chatDen(t)
	s := newCachedStore(t)
	member, stop := cachedMember(t, h, owner, denID, s)
	a, _ := postFile(t, owner, denID, channelID, "a.bin", randomBytes(300_000))
	look(t, member, denID, channelID, a)
	if member.CacheUsage().Used == 0 {
		t.Fatal("nothing cached")
	}
	stop()
	// As a restore from a backup does.
	if err := h.d.NewSyncEpoch(context.Background()); err != nil {
		t.Fatal(err)
	}
	h.restart()
	member, stop = restartMember(t, h, s, stop)
	defer stop()
	eventually(t, "the cache to empty", func() bool { return member.CacheUsage().Used == 0 })
	before := h.files.Load()
	look(t, member, denID, channelID, a)
	if h.files.Load() == before {
		t.Fatal("a file from another epoch came from the cache")
	}
}

func TestRemovalDropsTheCache(t *testing.T) {
	parallel(t)
	h, owner, _, denID, channelID := chatDen(t)
	ctx := context.Background()
	s := newCachedStore(t)
	member, stop := cachedMember(t, h, owner, denID, s)
	defer stop()
	a, _ := postFile(t, owner, denID, channelID, "a.bin", randomBytes(300_000))
	look(t, member, denID, channelID, a)
	carol := waitFor(t, member, "connected", connected)
	v, err := owner.View(denID)
	if err != nil {
		t.Fatal(err)
	}
	var id string
	for _, m := range v.Members {
		if m.Username == carol.Username {
			id = m.ID
		}
	}
	if err := owner.RemoveMember(ctx, denID, id, denproto.RemoveRequest{}); err != nil {
		t.Fatal(err)
	}
	waitFor(t, member, "the removal", func(s denclient.Status) bool { return s.State == denclient.StateRemoved })
	if used := member.CacheUsage().Used; used != 0 {
		t.Fatalf("the cache holds %d bytes of a den the member was removed from", used)
	}
}

func TestTheOwnDenIsntCached(t *testing.T) {
	parallel(t)
	h := startDen(t, newStore(t), time.Hour)
	code, err := h.d.Create(context.Background(), "Own Den", "https://example.com")
	if err != nil {
		t.Fatal(err)
	}
	s := newCachedStore(t)
	owner, _ := h.clientFrom(t, s, h.own())
	var joined denclient.Joined
	for range 100 {
		joined, err = owner.JoinOwn(context.Background(), code, denclient.JoinRequest{Username: "alice", DisplayName: "Alice", Password: "correct horse"})
		if err != denclient.ErrNotStarted {
			break
		}
		time.Sleep(10 * time.Millisecond)
	}
	if err != nil {
		t.Fatal(err)
	}
	denID := joined.Status.DenID
	waitFor(t, owner, "connected", connected)
	name := "general"
	if err := owner.Manage(context.Background(), denID, "channels", http.MethodPost, "", denproto.ChannelRequest{Name: &name}); err != nil {
		t.Fatal(err)
	}
	v := viewOf(t, owner, denID, "the channel", func(v denclient.View) bool { return len(v.Channels) == 1 })
	a, _ := postFile(t, owner, denID, v.Channels[0].ID, "a.bin", randomBytes(300_000))
	look(t, owner, denID, v.Channels[0].ID, a)
	if used := owner.CacheUsage().Used; used != 0 {
		t.Fatalf("the cache holds %d bytes of the install's own den", used)
	}
}

// A channel's file fetched under no message, as nothing of the page's
// asks for one, isn't kept as its message's, whatever the den said it's
// on: what the den answered then is no part of what the page shows under
// that message, which the den, away, no longer gives.
func TestAFileAskedForUnderNoMessageIsNotItsMessages(t *testing.T) {
	parallel(t)
	h, owner, _, denID, channelID := chatDen(t)
	member, stop := cachedMember(t, h, owner, denID, newCachedStore(t))
	defer stop()
	clip, clipMsg := postFile(t, owner, denID, channelID, "clip.bin", randomBytes(100<<10))
	messageOn(t, member, denID, channelID, clipMsg.ID, "the file's message", func(pm denclient.PageMessage) bool { return len(pm.Attachments) == 1 })
	if _, _, err := fetch(t, member, denID, clip.ID, false); err != nil {
		t.Fatal(err)
	}
	h.stop()
	waitFor(t, member, "the den away", func(s denclient.Status) bool { return !connected(s) })
	if _, _, err := fetchIn(t, member, denID, channelID, clipMsg.ID, clip.ID, false); err == nil {
		t.Error("the file opened under its message from what a fetch under none kept")
	}
}

// A page read from what this device kept of a den that isn't connected says
// so, since a message newer than what was kept is missing from it as from
// the channel's end; a connected den's answer doesn't, from the cache or not.
func TestHistoryKeptOfADenAwaySaysSo(t *testing.T) {
	parallel(t)
	h, owner, _, denID, channelID := chatDen(t)
	s := newCachedStore(t)
	member, stop := cachedMember(t, h, owner, denID, s)
	kept := send(t, owner, denID, channelID, "kept")
	eventually(t, "the message kept", func() bool {
		return slices.Contains(texts(pageOf(t, member, denID, channelID, denclient.HistoryQuery{Limit: 50})), "kept")
	})
	stop()
	newer := send(t, owner, denID, channelID, "newer")

	member, stop = h.clientVia(t, s, noOwnDen, hangUp(t))
	viewOf(t, member, denID, "the den as it last was", func(v denclient.View) bool { return len(v.Channels) > 0 })
	around := denclient.HistoryQuery{Around: newer.ID, Limit: 1}
	if p, keys := historyFrom(t, member, denID, channelID, around); len(p.Messages) != 0 || !p.KeptOffline || string(keys["kept_offline"]) != "true" || keys["messages"] == nil {
		t.Fatalf("a message newer than what was kept, the den away: %d messages, %v, %d keys", len(p.Messages), p.KeptOffline, len(keys))
	}

	member, _ = restartMember(t, h, s, stop)
	for _, q := range []denclient.HistoryQuery{around, {Around: kept.ID, Limit: 1}} {
		p, keys := historyFrom(t, member, denID, channelID, q)
		if len(p.Messages) != 1 || p.Messages[0].ID != q.Around || p.KeptOffline || keys["kept_offline"] != nil {
			t.Fatalf("around %s, the den connected: %d messages, %v", q.Around, len(p.Messages), p.KeptOffline)
		}
	}
}

// historyFrom fetches a page as the page's route does, and the keys of the
// answer it writes.
func historyFrom(t *testing.T, m *denclient.Manager, denID, channelID string, q denclient.HistoryQuery) (denclient.PageHistory, map[string]json.RawMessage) {
	t.Helper()
	p, err := m.History(context.Background(), denID, channelID, q)
	if err != nil {
		t.Fatal(err)
	}
	b, err := json.Marshal(p)
	if err != nil {
		t.Fatal(err)
	}
	var keys map[string]json.RawMessage
	if err := json.Unmarshal(b, &keys); err != nil {
		t.Fatal(err)
	}
	return p, keys
}

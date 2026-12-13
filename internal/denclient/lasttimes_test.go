package denclient_test

import (
	"context"
	"net/http"
	"testing"
	"time"

	"github.com/Data-Corruption/dens.chat/internal/denclient"
	"github.com/Data-Corruption/dens.chat/internal/denproto"
)

// readTold waits for a page's stream to carry a channel's read state as
// want has it.
func readTold(t *testing.T, stream <-chan denclient.PageEvent, channel, what string, want func(denproto.ReadState) bool) {
	t.Helper()
	timeout := time.After(10 * time.Second)
	var last denproto.ReadState
	for {
		select {
		case e, ok := <-stream:
			if !ok {
				t.Fatalf("%s: the stream closed", what)
			}
			for _, r := range e.Reads {
				if r.ChannelID != channel {
					continue
				}
				if last = r; want(r) {
					return
				}
			}
		case <-timeout:
			t.Fatalf("%s: the stream's last read state of the channel was %+v", what, last)
		}
	}
}

// Every read state the page gets, in the den's state and on its stream,
// says when the channel's last message was sent: as messages come, as the
// member reads, whose event says nothing of the last message, and as a
// delete moves the last message back; and so does the state a Dens kept,
// with the den away.
func TestLastMessageTimesReachThePage(t *testing.T) {
	parallel(t)
	h, owner, member, denID, channelID := chatDen(t)
	ctx := context.Background()
	s := newCachedStore(t)
	carol, stopCarol := cachedMember(t, h, owner, denID, s)
	defer func() { stopCarol() }()
	stream, stopStream := member.Stream()
	defer stopStream()
	// shows checks the member's stream and then each client's state.
	shows := func(what, channel string, want func(denproto.ReadState) bool) {
		t.Helper()
		readTold(t, stream, channel, what, want)
		for _, m := range []*denclient.Manager{owner, member, carol} {
			viewOf(t, m, denID, what, func(v denclient.View) bool { return want(readIn(v, channel)) })
		}
	}
	last := func(m denproto.Message) func(denproto.ReadState) bool {
		return func(r denproto.ReadState) bool { return r.LastMessage == m.ID && r.LastMessageAt == m.CreatedAt }
	}
	if r := readIn(viewOf(t, member, denID, "the channel's read state", func(v denclient.View) bool { return readIn(v, channelID).ChannelID != "" }),
		channelID); r.LastMessage != "" || r.LastMessageAt != 0 {
		t.Fatalf("an empty channel's read state: %+v", r)
	}

	one := send(t, owner, denID, channelID, "one")
	if one.CreatedAt <= 0 {
		t.Fatalf("the message's time: %d", one.CreatedAt)
	}
	shows("a message", channelID, last(one))
	time.Sleep(2 * time.Millisecond) // so the second's time is another
	two := send(t, owner, denID, channelID, "two")
	if two.CreatedAt <= one.CreatedAt {
		t.Fatalf("the second message's time: %d after %d", two.CreatedAt, one.CreatedAt)
	}
	shows("a second message", channelID, last(two))

	if err := member.MarkRead(ctx, denID, channelID, two.ID); err != nil {
		t.Fatal(err)
	}
	readTold(t, stream, channelID, "the member read the channel", func(r denproto.ReadState) bool {
		return r.ReadPosition == two.ID && last(two)(r)
	})
	viewOf(t, member, denID, "the member read the channel", func(v denclient.View) bool {
		r := readIn(v, channelID)
		return r.ReadPosition == two.ID && last(two)(r)
	})

	// A DM's, which the page orders its DMs by.
	dm := openDM(t, owner, member, denID)
	readyDM(t, owner, member, denID, dm)
	psst := sendDM(t, owner, denID, dm, "psst")
	readTold(t, stream, dm, "a DM's message", last(psst.Message))
	for _, m := range []*denclient.Manager{owner, member} {
		viewOf(t, m, denID, "a DM's message", func(v denclient.View) bool { return last(psst.Message)(readIn(v, dm)) })
	}

	// With the den out of reach, the state a Dens kept says the times.
	stopCarol()
	away, stopAway := h.clientVia(t, s, noOwnDen, hangUp(t))
	v := viewOf(t, away, denID, "the kept state, with the den away", func(v denclient.View) bool { return readIn(v, channelID).ChannelID != "" })
	if r := readIn(v, channelID); connected(v.Status) || !last(two)(r) {
		t.Errorf("the kept read state, with the den away: %+v", r)
	}
	stopAway()
	carol, stopCarol = restartMember(t, h, s, func() {})

	if err := owner.DeleteMessage(ctx, denID, two.ID); err != nil {
		t.Fatal(err)
	}
	shows("the last message deleted", channelID, last(one))
	if err := owner.DeleteMessage(ctx, denID, one.ID); err != nil {
		t.Fatal(err)
	}
	shows("every message deleted", channelID, func(r denproto.ReadState) bool { return r.LastMessage == "" && r.LastMessageAt == 0 })
}

// The dens list says how much of a den's unread channels and mentions are
// its DMs', and how many members are in its calls, which it knows only
// while the den is connected; the pages hear as each changes.
func TestStatusCountsDMsAndCalls(t *testing.T) {
	parallel(t)
	h, owner, member, denID, channelID := chatDen(t)
	ctx := context.Background()
	h.startCalls()
	name := "Lounge"
	if err := owner.Manage(ctx, denID, "channels", http.MethodPost, "", denproto.ChannelRequest{Name: &name, Kind: denproto.KindVoice}); err != nil {
		t.Fatal(err)
	}
	var lounge string
	viewOf(t, member, denID, "the voice channel", func(v denclient.View) bool {
		for _, c := range v.Channels {
			if c.Name == name {
				lounge = c.ID
			}
		}
		return lounge != ""
	})
	dm := openDM(t, owner, member, denID)
	readyDM(t, owner, member, denID, dm)

	type marks struct{ unread, mentions, dmUnread, dmMentions, inCalls int }
	now := func() (marks, denclient.Status) {
		for _, s := range member.Statuses() {
			if s.DenID == denID {
				return marks{s.Unread, s.Mentions, s.DMUnread, s.DMMentions, s.InCalls}, s
			}
		}
		return marks{-1, -1, -1, -1, -1}, denclient.Status{}
	}
	watch, stop := member.Watch()
	defer stop()
	// wait wakes only as the pages would be told, so a change they aren't
	// told of fails.
	wait := func(what string, want marks) {
		t.Helper()
		deadline := time.After(10 * time.Second)
		for {
			if got, _ := now(); got == want {
				return
			}
			select {
			case <-watch:
			case <-deadline:
				if got, _ := now(); got != want {
					t.Fatalf("%s: %+v, not %+v", what, got, want)
				}
				t.Fatalf("%s: the dens list changed, but the pages weren't told", what)
			}
		}
	}
	wait("before anything was said", marks{})
	mention := send(t, owner, denID, channelID, "hey @bob")
	wait("a mention in a channel", marks{unread: 1, mentions: 1})
	psst := sendDM(t, owner, denID, dm, "psst")
	wait("a DM's message", marks{unread: 2, mentions: 2, dmUnread: 1, dmMentions: 1})
	if err := member.MarkRead(ctx, denID, channelID, mention.ID); err != nil {
		t.Fatal(err)
	}
	wait("the channel read", marks{unread: 1, mentions: 1, dmUnread: 1, dmMentions: 1})
	if err := member.MarkRead(ctx, denID, dm, psst.ID); err != nil {
		t.Fatal(err)
	}
	wait("the DM read", marks{})

	// A channel that goes takes what waited in it along.
	send(t, owner, denID, channelID, "one more, @bob")
	wait("a mention in a channel about to go", marks{unread: 1, mentions: 1})
	if err := owner.Manage(ctx, denID, "channels", http.MethodDelete, channelID, nil); err != nil {
		t.Fatal(err)
	}
	wait("the channel deleted", marks{})

	a, b := newPage(t, owner, "page-a"), newPage(t, member, "page-b")
	a.join(denID, lounge)
	wait("the owner in a call", marks{inCalls: 1})
	b.join(denID, lounge)
	wait("both in the call", marks{inCalls: 2})
	member.LeaveCall("page-b", denID)
	wait("the member left the call", marks{inCalls: 1})

	// A den that's away is in no call this Dens knows of, whatever its
	// state still holds from before.
	h.stop()
	wait("the den away", marks{})
	if _, s := now(); connected(s) {
		t.Error("a den that's away says it's connected")
	}
	if v, err := member.View(denID); err != nil || len(v.Calls) == 0 || v.InCalls != 0 {
		t.Errorf("the state with the den away: %d calls, %d in them, %v", len(v.Calls), v.InCalls, err)
	}
}

package den

import (
	"context"
	"encoding/json"
	"fmt"
	"net"
	"net/http"
	"net/netip"
	"slices"
	"strconv"
	"strings"
	"testing"
	"time"

	dens "github.com/Data-Corruption/dens.chat/internal/den"
	"github.com/Data-Corruption/dens.chat/internal/denproto"
	"github.com/Data-Corruption/dens.chat/internal/sfu"
	"github.com/Data-Corruption/dens.chat/internal/sfu/sfutest"

	"github.com/coder/websocket"
)

// startCalls runs the den's calls on loopback ports.
func (f *fixture) startCalls(cfg sfu.Config) {
	f.t.Helper()
	udp, err := net.ListenUDP("udp4", &net.UDPAddr{IP: net.IPv4(127, 0, 0, 1)})
	if err != nil {
		f.t.Fatal(err)
	}
	tcp, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		f.t.Fatal(err)
	}
	cfg.Loopback = true
	if err := f.d.StartCalls(udp, tcp, cfg); err != nil {
		f.t.Fatal(err)
	}
}

func (f *fixture) session(token denproto.Bytes) *dens.Session {
	f.t.Helper()
	s, err := f.d.Authenticate(context.Background(), token)
	if err != nil {
		f.t.Fatal(err)
	}
	return s
}

func (f *fixture) channel(s *dens.Session, name, kind string, staffOnly bool) denproto.Channel {
	f.t.Helper()
	c, err := f.d.CreateChannel(context.Background(), s, denproto.ChannelRequest{Name: &name, Kind: kind, StaffOnly: &staffOnly})
	if err != nil {
		f.t.Fatal(err)
	}
	return c
}

// voiceSocket is a member's socket with what their client and browser do
// for a call: offers get the den's loopback candidates written in, and
// the caller answers them. Without a caller, offers go unanswered.
type voiceSocket struct {
	t      *testing.T
	c      *websocket.Conn
	me     string
	caller *sfutest.Caller
	events chan denproto.Event
	// The last offer answered, and its answer, which goes again if the den
	// sends that offer again, as after a resume.
	version int
	answer  string
}

func (f *fixture) voiceSocket(token denproto.Bytes, caller *sfutest.Caller) *voiceSocket {
	f.t.Helper()
	c, first := f.dial(token, "")
	var ready denproto.Ready
	if err := json.Unmarshal(first[0].D, &ready); err != nil {
		f.t.Fatal(err)
	}
	v := &voiceSocket{t: f.t, c: c, me: ready.Me.ID, caller: caller, events: make(chan denproto.Event, 1024)}
	f.t.Cleanup(func() { c.CloseNow() })
	go v.run()
	return v
}

func newCaller(t *testing.T) *sfutest.Caller {
	t.Helper()
	c, err := sfutest.NewCaller(sfutest.Options{Loopback: true})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = c.Close() })
	return c
}

func (v *voiceSocket) run() {
	defer close(v.events)
	for {
		_, data, err := v.c.Read(context.Background())
		if err != nil {
			return
		}
		events, err := denproto.DecodeFrame(data)
		if err != nil {
			return
		}
		for _, e := range events {
			if e.T == denproto.EventVoiceOffer && v.caller != nil {
				var o denproto.VoiceOffer
				if json.Unmarshal(e.D, &o) != nil {
					return
				}
				if o.Version != v.version {
					sdp, err := denproto.AddCandidates(o.SDP, []netip.Addr{netip.MustParseAddr("127.0.0.1")}, o.UDPPort, o.TCPPort)
					if err != nil {
						return
					}
					if v.answer, err = v.caller.Answer(sdp); err != nil {
						return
					}
					v.version = o.Version
				}
				v.send(denproto.EventVoiceAnswer, denproto.VoiceAnswer{Version: o.Version, SDP: v.answer})
			}
			select {
			case v.events <- e:
			default:
			}
		}
	}
}

func (v *voiceSocket) send(t string, data any) {
	e, err := denproto.NewEvent(t, 0, data)
	if err != nil {
		v.t.Error(err)
		return
	}
	frame, _ := denproto.EncodeFrame(e)
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	_ = v.c.Write(ctx, websocket.MessageText, frame)
}

func (v *voiceSocket) join(channel string) {
	v.send(denproto.EventVoiceJoin, denproto.VoiceJoin{ChannelID: channel, Sealed: true, Repeats: true})
}

// wait reads events until one matches.
func (v *voiceSocket) wait(what string, match func(denproto.Event) bool) {
	v.t.Helper()
	timeout := time.After(10 * time.Second)
	for {
		select {
		case e, ok := <-v.events:
			if !ok {
				v.t.Fatalf("the socket closed waiting for %s", what)
			}
			if match(e) {
				return
			}
		case <-timeout:
			v.t.Fatalf("timed out waiting for %s", what)
		}
	}
}

// expected is an event to wait for, by what wait takes.
type expected struct {
	what  string
	match func(denproto.Event) bool
}

func expect(what string, match func(denproto.Event) bool) expected { return expected{what, match} }

// waitEach reads events until each of these has come, in whatever order:
// the den queues the socket's own call's events, as voice.resumed, apart
// from what goes through its subscription, as voice.sounding and
// voice.key, and the two can pass each other on the way out.
func (v *voiceSocket) waitEach(want ...expected) {
	v.t.Helper()
	left := append([]expected(nil), want...)
	timeout := time.After(10 * time.Second)
	for len(left) > 0 {
		select {
		case e, ok := <-v.events:
			if !ok {
				v.t.Fatalf("the socket closed waiting for %s", left[0].what)
			}
			for i, x := range left {
				if x.match(e) {
					left = append(left[:i], left[i+1:]...)
					break
				}
			}
		case <-timeout:
			v.t.Fatalf("timed out waiting for %s", left[0].what)
		}
	}
}

// resumed matches the den's answer to a socket that takes its call back.
func resumed() (string, func(denproto.Event) bool) {
	return "the call to resume", func(e denproto.Event) bool { return e.T == denproto.EventVoiceResumed }
}

// ended matches the end of a call, for a reason.
func ended(channel, reason string) (string, func(denproto.Event) bool) {
	return "the call in " + channel + " to end: " + reason, func(e denproto.Event) bool {
		var x denproto.VoiceEnded
		return e.T == denproto.EventVoiceEnded && json.Unmarshal(e.D, &x) == nil && x.ChannelID == channel && x.Reason == reason
	}
}

// inCall matches word of a call with exactly these members, in order; a
// member followed by "*" is muted, and by "~" too, deafened.
func inCall(channel string, members ...string) (string, func(denproto.Event) bool) {
	return "the call in " + channel + " to hold " + strings.Join(members, ", "), func(e denproto.Event) bool {
		var s denproto.VoiceState
		if e.T != denproto.EventVoiceState || json.Unmarshal(e.D, &s) != nil {
			return false
		}
		for _, c := range s.Calls {
			if c.ChannelID == channel {
				return slices.Equal(callMembers(c), members)
			}
		}
		return false
	}
}

func callMembers(c denproto.Call) []string {
	var got []string
	for _, m := range c.Members {
		id := m.ID
		if m.Muted {
			id += "*"
		}
		if m.Deafened {
			id += "~"
		}
		got = append(got, id)
	}
	return got
}

func TestCallThroughTheDen(t *testing.T) {
	f := newFixture(t)
	f.d.CallHold = 200 * time.Millisecond
	f.startCalls(sfu.Config{})
	aliceToken, _ := f.owner()
	bobToken := f.member(aliceToken, "bob")
	lounge := f.channel(f.session(aliceToken), "Lounge", denproto.KindVoice, false)

	aliceCaller, bobCaller := newCaller(t), newCaller(t)
	alice := f.voiceSocket(aliceToken, aliceCaller)
	bob := f.voiceSocket(bobToken, bobCaller)
	alice.join(lounge.ID)
	bob.wait(inCall(lounge.ID, alice.me))
	bob.join(lounge.ID)
	alice.wait(inCall(lounge.ID, alice.me, bob.me))
	if err := aliceCaller.WaitHeard(bob.me, 20, 10*time.Second); err != nil {
		t.Fatal(err)
	}
	if err := bobCaller.WaitHeard(alice.me, 20, 10*time.Second); err != nil {
		t.Fatal(err)
	}

	// A new socket's snapshot names who is in the call.
	c, first := f.dial(bobToken, "")
	var ready denproto.Ready
	if json.Unmarshal(first[0].D, &ready); len(ready.Calls) != 1 || !slices.Equal(callMembers(ready.Calls[0]), []string{alice.me, bob.me}) {
		t.Fatalf("ready's calls %+v", ready.Calls)
	}
	c.CloseNow()

	bob.send(denproto.EventVoiceMute, denproto.VoiceMute{Muted: true})
	alice.wait(inCall(lounge.ID, alice.me, bob.me+"*"))
	bob.send(denproto.EventVoiceMute, denproto.VoiceMute{Muted: true, Deafened: true})
	alice.wait(inCall(lounge.ID, alice.me, bob.me+"*~"))

	alice.send(denproto.EventVoiceLeave, struct{}{})
	bob.wait(inCall(lounge.ID, bob.me+"*~"))

	// A call whose socket closes waits for its device, then ends.
	bob.c.Close(websocket.StatusNormalClosure, "")
	alice.wait(inCall(lounge.ID))
}

// awayIn matches word of a call in which a member is away, muted or
// not, read as a page reads voice.state.
func awayIn(channel, member string, away, muted bool) (string, func(denproto.Event) bool) {
	return fmt.Sprintf("member %s away %t, muted %t", member, away, muted), func(e denproto.Event) bool {
		var s struct {
			Calls []struct {
				ChannelID string `json:"channel_id"`
				Members   []struct {
					ID    string `json:"id"`
					Muted bool   `json:"muted"`
					Away  bool   `json:"away"`
				} `json:"members"`
			} `json:"calls"`
		}
		if e.T != denproto.EventVoiceState || json.Unmarshal(e.D, &s) != nil {
			return false
		}
		for _, c := range s.Calls {
			for _, m := range c.Members {
				if c.ChannelID == channel && m.ID == member {
					return m.Away == away && m.Muted == muted
				}
			}
		}
		return false
	}
}

// TestAwayInCalls checks a member's Away, sent as the page sends it: set
// by voice.mute and by voice.join on a muted member alone, cleared by an
// unmute, kept while the call is held and taken back, and shown to everyone
// who sees the call; and that the den's info says it keeps it.
func TestAwayInCalls(t *testing.T) {
	f := newFixture(t)
	f.startCalls(sfu.Config{})
	aliceToken, _ := f.owner()
	bobToken := f.member(aliceToken, "bob")
	carolToken := f.member(aliceToken, "carol")
	lounge := f.channel(f.session(aliceToken), "Lounge", denproto.KindVoice, false)
	alice := f.voiceSocket(aliceToken, nil)
	bobCaller := newCaller(t)
	bob := f.voiceSocket(bobToken, bobCaller)
	bob.join(lounge.ID)
	alice.wait(inCall(lounge.ID, bob.me))
	mute := func(v *voiceSocket, d map[string]any) { v.send(denproto.EventVoiceMute, d) }

	// A member muted already who marks themselves away.
	mute(bob, map[string]any{"muted": true})
	alice.wait(awayIn(lounge.ID, bob.me, false, true))
	mute(bob, map[string]any{"muted": true, "away": true})
	alice.wait(awayIn(lounge.ID, bob.me, true, true))
	// Deafening keeps it.
	mute(bob, map[string]any{"muted": true, "deafened": true, "away": true})
	alice.wait(inCall(lounge.ID, bob.me+"*~"))
	// An unmute ends it, and away alone, unmuted, isn't taken.
	mute(bob, map[string]any{"muted": false, "away": true})
	alice.wait(awayIn(lounge.ID, bob.me, false, false))
	mute(bob, map[string]any{"muted": true, "away": true})
	alice.wait(awayIn(lounge.ID, bob.me, true, true))
	mute(bob, map[string]any{"muted": false})
	alice.wait(awayIn(lounge.ID, bob.me, false, false))

	// A join sets it from the start, as a move's does, on a muted member
	// alone.
	carol := f.voiceSocket(carolToken, newCaller(t))
	carol.send(denproto.EventVoiceJoin, map[string]any{"channel_id": lounge.ID, "muted": true, "away": true, "sealed": true})
	alice.wait(awayIn(lounge.ID, carol.me, true, true))
	carol.send(denproto.EventVoiceLeave, struct{}{})
	alice.wait(inCall(lounge.ID, bob.me))
	carol.send(denproto.EventVoiceJoin, map[string]any{"channel_id": lounge.ID, "away": true, "sealed": true})
	alice.wait(awayIn(lounge.ID, carol.me, false, false))

	// A held call keeps it, and so does the call taken back.
	mute(bob, map[string]any{"muted": true, "away": true})
	alice.wait(awayIn(lounge.ID, bob.me, true, true))
	bob.c.Close(websocket.StatusGoingAway, "")
	// The offers carol's join and leave brought: his reader is done with
	// them once it closes his events.
	for range bob.events {
	}
	again := f.voiceSocket(bobToken, bobCaller)
	again.version, again.answer = bob.version, bob.answer
	again.send(denproto.EventVoiceJoin, map[string]any{"channel_id": lounge.ID, "resume": true, "sealed": true})
	again.wait(resumed())
	snap, first := f.dial(aliceToken, "")
	defer snap.CloseNow()
	if _, match := awayIn(lounge.ID, bob.me, true, true); !match(denproto.Event{T: denproto.EventVoiceState, D: readyCalls(t, first[0].D)}) {
		t.Fatalf("ready's calls lost bob's Away: %s", first[0].D)
	}
	var ready struct {
		Den struct {
			Away bool `json:"away"`
		} `json:"den"`
	}
	if json.Unmarshal(first[0].D, &ready); !ready.Den.Away {
		t.Fatal("the den's info doesn't say it keeps Away")
	}
}

// readyCalls is a ready's calls as a voice.state's would carry them.
func readyCalls(t *testing.T, ready json.RawMessage) json.RawMessage {
	t.Helper()
	var r struct {
		Calls json.RawMessage `json:"calls"`
	}
	if err := json.Unmarshal(ready, &r); err != nil {
		t.Fatal(err)
	}
	return json.RawMessage(`{"calls":` + string(r.Calls) + `}`)
}

// TestCallRidesOutItsSocket checks that a call whose socket closes is
// held, with its media flowing, and taken back on a new socket of the same
// device, which then gets the call's offers.
func TestCallRidesOutItsSocket(t *testing.T) {
	f := newFixture(t)
	f.startCalls(sfu.Config{})
	aliceToken, _ := f.owner()
	bobToken := f.member(aliceToken, "bob")
	carolToken := f.member(aliceToken, "carol")
	lounge := f.channel(f.session(aliceToken), "Lounge", denproto.KindVoice, false)
	aliceCaller, bobCaller, carolCaller := newCaller(t), newCaller(t), newCaller(t)
	alice := f.voiceSocket(aliceToken, aliceCaller)
	bob := f.voiceSocket(bobToken, bobCaller)
	alice.join(lounge.ID)
	bob.wait(inCall(lounge.ID, alice.me))
	bob.join(lounge.ID)
	alice.wait(inCall(lounge.ID, alice.me, bob.me))
	heard := func(c *sfutest.Caller, from string) {
		t.Helper()
		if err := c.WaitHeard(from, 20, 10*time.Second); err != nil {
			t.Fatal(err)
		}
	}
	heard(aliceCaller, bob.me)
	heard(bobCaller, alice.me)

	bob.c.Close(websocket.StatusGoingAway, "")
	heard(aliceCaller, bob.me)
	heard(bobCaller, alice.me)

	again := f.voiceSocket(bobToken, bobCaller)
	again.version, again.answer = bob.version, bob.answer
	again.send(denproto.EventVoiceJoin, denproto.VoiceJoin{ChannelID: lounge.ID, Resume: true, Sealed: true})
	again.wait(resumed())
	carol := f.voiceSocket(carolToken, carolCaller)
	carol.join(lounge.ID)
	alice.wait(inCall(lounge.ID, alice.me, bob.me, carol.me))
	heard(bobCaller, carol.me)
	heard(carolCaller, bob.me)
}

// TestResumeAfterTheHold checks that a call its device didn't take back in
// time is over, and that resuming then says so rather than starting one.
func TestResumeAfterTheHold(t *testing.T) {
	f := newFixture(t)
	f.d.CallHold = 200 * time.Millisecond
	f.startCalls(sfu.Config{})
	aliceToken, _ := f.owner()
	bobToken := f.member(aliceToken, "bob")
	lounge := f.channel(f.session(aliceToken), "Lounge", denproto.KindVoice, false)
	alice := f.voiceSocket(aliceToken, nil)
	bob := f.voiceSocket(bobToken, newCaller(t))
	bob.join(lounge.ID)
	alice.wait(inCall(lounge.ID, bob.me))
	bob.c.Close(websocket.StatusGoingAway, "")
	alice.wait(inCall(lounge.ID))
	again := f.voiceSocket(bobToken, nil)
	again.send(denproto.EventVoiceJoin, denproto.VoiceJoin{ChannelID: lounge.ID, Resume: true, Sealed: true})
	again.wait(ended(lounge.ID, denproto.VoiceFailed))
	// Nothing to resume at all gets the same answer.
	again.send(denproto.EventVoiceJoin, denproto.VoiceJoin{ChannelID: lounge.ID, Resume: true, Sealed: true})
	again.wait(ended(lounge.ID, denproto.VoiceFailed))
}

// TestHeldCallEndsWithAccess checks that a held call ends as soon as its
// member is removed, without waiting out the hold.
func TestHeldCallEndsWithAccess(t *testing.T) {
	f := newFixture(t)
	f.startCalls(sfu.Config{})
	aliceToken, _ := f.owner()
	owner := f.session(aliceToken)
	bobToken := f.member(aliceToken, "bob")
	lounge := f.channel(owner, "Lounge", denproto.KindVoice, false)
	alice := f.voiceSocket(aliceToken, nil)
	bob := f.voiceSocket(bobToken, newCaller(t))
	bob.join(lounge.ID)
	alice.wait(inCall(lounge.ID, bob.me))
	bob.c.Close(websocket.StatusGoingAway, "")
	time.Sleep(100 * time.Millisecond)
	if err := f.d.Remove(context.Background(), owner, bob.me, denproto.RemoveRequest{}); err != nil {
		t.Fatal(err)
	}
	alice.wait(inCall(lounge.ID))
}

// staffMuted matches word of a call in which a member is muted by staff,
// or not.
func staffMuted(channel, member string, muted bool) (string, func(denproto.Event) bool) {
	return fmt.Sprintf("member %s's staff mute to be %t", member, muted), func(e denproto.Event) bool {
		var s denproto.VoiceState
		if e.T != denproto.EventVoiceState || json.Unmarshal(e.D, &s) != nil {
			return false
		}
		for _, c := range s.Calls {
			for _, m := range c.Members {
				if c.ChannelID == channel && m.ID == member {
					return m.StaffMuted == muted
				}
			}
		}
		return false
	}
}

func TestStaffInCalls(t *testing.T) {
	f := newFixture(t)
	f.startCalls(sfu.Config{})
	aliceToken, _ := f.owner()
	owner := f.session(aliceToken)
	bobToken := f.member(aliceToken, "bob")
	carolToken := f.member(aliceToken, "carol")
	lounge := f.channel(owner, "Lounge", denproto.KindVoice, false)
	aliceCaller, bobCaller := newCaller(t), newCaller(t)
	alice := f.voiceSocket(aliceToken, aliceCaller)
	bob := f.voiceSocket(bobToken, bobCaller)
	carol := f.voiceSocket(carolToken, nil)
	if _, err := f.d.SetRole(context.Background(), owner, carol.me, denproto.RoleRequest{Role: denproto.RoleModerator}); err != nil {
		t.Fatal(err)
	}
	carol = f.voiceSocket(carolToken, nil)
	alice.join(lounge.ID)
	bob.wait(inCall(lounge.ID, alice.me))
	bob.join(lounge.ID)
	alice.wait(inCall(lounge.ID, alice.me, bob.me))
	if err := aliceCaller.WaitHeard(bob.me, 20, 10*time.Second); err != nil {
		t.Fatal(err)
	}
	auth := func(token denproto.Bytes) http.Header {
		return http.Header{"Authorization": {"Bearer " + token.String()}}
	}
	act := func(token denproto.Bytes, member, what string, body any) *http.Response {
		return f.post("/api/members/"+member+"/"+what, body, auth(token))
	}
	wantError(t, act(bobToken, alice.me, "disconnect", nil), http.StatusForbidden, denproto.CodeForbidden)
	wantError(t, act(carolToken, alice.me, "voice-mute", denproto.VoiceMuteRequest{Muted: true}), http.StatusForbidden, denproto.CodeForbidden)
	wantError(t, act(aliceToken, "999999", "disconnect", nil), http.StatusNotFound, denproto.CodeNotFound)

	// A staff mute stops the member's audio, in this call and the next.
	if resp := act(carolToken, bob.me, "voice-mute", denproto.VoiceMuteRequest{Muted: true}); resp.StatusCode != http.StatusNoContent {
		t.Fatalf("muting bob: %d", resp.StatusCode)
	}
	alice.wait(staffMuted(lounge.ID, bob.me, true))
	quiet := func() {
		t.Helper()
		time.Sleep(300 * time.Millisecond)
		from := aliceCaller.Heard(bob.me)
		time.Sleep(500 * time.Millisecond)
		if n := aliceCaller.Heard(bob.me) - from; n > 0 {
			t.Fatalf("alice heard %d packets from muted bob", n)
		}
	}
	quiet()
	bob.send(denproto.EventVoiceLeave, struct{}{})
	alice.wait(inCall(lounge.ID, alice.me))
	// A page makes a new connection for each call it joins.
	bob = f.voiceSocket(bobToken, newCaller(t))
	bob.join(lounge.ID)
	alice.wait(staffMuted(lounge.ID, bob.me, true))
	quiet()
	if resp := act(aliceToken, bob.me, "voice-mute", denproto.VoiceMuteRequest{Muted: false}); resp.StatusCode != http.StatusNoContent {
		t.Fatalf("unmuting bob: %d", resp.StatusCode)
	}
	alice.wait(staffMuted(lounge.ID, bob.me, false))
	if err := aliceCaller.WaitHeard(bob.me, 20, 10*time.Second); err != nil {
		t.Fatal(err)
	}

	// Disconnecting ends the call, which the member may join again.
	if resp := act(carolToken, bob.me, "disconnect", nil); resp.StatusCode != http.StatusNoContent {
		t.Fatalf("disconnecting bob: %d", resp.StatusCode)
	}
	bob.wait(ended(lounge.ID, denproto.VoiceDisconnectedByStaff))
	alice.wait(inCall(lounge.ID, alice.me))
	if resp := act(carolToken, bob.me, "disconnect", nil); resp.StatusCode != http.StatusNoContent {
		t.Fatalf("disconnecting bob, in no call: %d", resp.StatusCode)
	}
	bob = f.voiceSocket(bobToken, nil)
	bob.join(lounge.ID)
	alice.wait(inCall(lounge.ID, alice.me, bob.me))

	// Each act writes its line, where it took effect, and a refused one or
	// one on a member in no call none.
	at := "#Lounge=" + lounge.ID
	wantLines(t, f.audit(aliceToken, "call."), []string{
		"call.disconnected by carol on bob " + at,
		"call.unmuted by alice on bob " + at,
		"call.muted by carol on bob " + at,
	})
	if resp := act(carolToken, bob.me, "voice-mute", denproto.VoiceMuteRequest{Muted: true}); resp.StatusCode != http.StatusNoContent {
		t.Fatalf("muting bob: %d", resp.StatusCode)
	}
	bob.send(denproto.EventVoiceLeave, struct{}{})
	alice.wait(inCall(lounge.ID, alice.me))
	if resp := act(carolToken, bob.me, "voice-mute", denproto.VoiceMuteRequest{Muted: false}); resp.StatusCode != http.StatusNoContent {
		t.Fatalf("unmuting bob: %d", resp.StatusCode)
	}
	if got := f.audit(aliceToken, "call."); len(got) != 5 || got[0] != "call.unmuted by carol on bob" {
		t.Fatalf("the log's calls, newest first: %q", got)
	}
}

// moved matches the den telling a socket that staff moved its member's
// call to another channel.
func moved(from, to string) (string, func(denproto.Event) bool) {
	return "a move from " + from + " to " + to, func(e denproto.Event) bool {
		var x denproto.VoiceMove
		return e.T == denproto.EventVoiceMove && json.Unmarshal(e.D, &x) == nil && x.ChannelID == from && x.To == to
	}
}

// TestStaffMoveMembers checks staff moving a member's call to another
// voice channel: anyone but the owner and themselves, a moderator
// too; only to a voice channel the member can see, whose call has room;
// told to the socket holding the call, whose join of that channel doesn't
// count toward the member's limit on joining; and refused while the call
// is held, which nothing can tell. A member in no call, or in that
// channel's already, stays as they are.
func TestStaffMoveMembers(t *testing.T) {
	f := newFixture(t)
	f.holdLimits()
	f.startCalls(sfu.Config{})
	ctx := context.Background()
	aliceToken, _ := f.owner()
	owner := f.session(aliceToken)
	bobToken := f.member(aliceToken, "bob")
	carolToken := f.member(aliceToken, "carol")
	daveToken := f.member(aliceToken, "dave")
	limits := denproto.DefaultCallLimits
	limits.Members = 2
	if _, err := f.d.Update(ctx, owner, denproto.DenUpdateRequest{CallLimits: &limits}); err != nil {
		t.Fatal(err)
	}
	general := f.channel(owner, "general", denproto.KindText, false)
	lounge := f.channel(owner, "Lounge", denproto.KindVoice, false)
	games := f.channel(owner, "Games", denproto.KindVoice, false)
	staff := f.channel(owner, "Staff", denproto.KindVoice, true)
	raid := f.channel(owner, "Raid", denproto.KindVoice, false)
	alice := f.voiceSocket(aliceToken, newCaller(t))
	bob := f.voiceSocket(bobToken, newCaller(t))
	dave := f.voiceSocket(daveToken, newCaller(t))
	carol := f.voiceSocket(carolToken, nil)
	if _, err := f.d.SetRole(ctx, owner, carol.me, denproto.RoleRequest{Role: denproto.RoleModerator}); err != nil {
		t.Fatal(err)
	}
	move := func(token denproto.Bytes, member, channel string) *http.Response {
		return f.post("/api/members/"+member+"/move", denproto.MoveRequest{ChannelID: channel},
			http.Header{"Authorization": {"Bearer " + token.String()}})
	}
	moves := func(token denproto.Bytes, member, channel string) {
		t.Helper()
		resp := move(token, member, channel)
		resp.Body.Close()
		if resp.StatusCode != http.StatusNoContent {
			t.Fatalf("moving member %s to %s: %d", member, channel, resp.StatusCode)
		}
	}
	bob.join(lounge.ID)
	alice.wait(inCall(lounge.ID, bob.me))

	wantError(t, move(bobToken, alice.me, games.ID), http.StatusForbidden, denproto.CodeForbidden)
	wantError(t, move(carolToken, alice.me, games.ID), http.StatusForbidden, denproto.CodeForbidden)
	wantError(t, move(carolToken, "999999", games.ID), http.StatusNotFound, denproto.CodeNotFound)
	for _, id := range []string{general.ID, staff.ID, "999999", "not an id"} {
		wantError(t, move(carolToken, bob.me, id), http.StatusNotFound, denproto.CodeNotFound)
	}
	alice.join(games.ID)
	bob.wait(inCall(games.ID, alice.me))
	dave.join(games.ID)
	bob.wait(inCall(games.ID, alice.me, dave.me))
	wantError(t, move(carolToken, bob.me, games.ID), http.StatusConflict, denproto.CodeCallFull)
	dave.send(denproto.EventVoiceLeave, struct{}{})
	bob.wait(inCall(games.ID, alice.me))

	// Bob spends his joins: ten, of which his first was one, leave none.
	for range 9 {
		bob.join(lounge.ID)
		bob.wait(inCall(lounge.ID, bob.me))
	}
	bob.join(lounge.ID)
	bob.wait(ended(lounge.ID, denproto.VoiceRateLimited))
	moves(carolToken, bob.me, games.ID)
	bob.wait(moved(lounge.ID, games.ID))
	bob.join(games.ID)
	alice.wait(inCall(games.ID, alice.me, bob.me))
	// The move's join was one alone.
	bob.join(lounge.ID)
	bob.wait(ended(lounge.ID, denproto.VoiceRateLimited))

	// Where the member is already, or in no call, nothing changes.
	moves(carolToken, bob.me, games.ID)
	moves(carolToken, dave.me, lounge.ID)
	// A moderator sees the staff-only channel, so the owner moves them there.
	if _, err := f.d.SetRole(ctx, owner, dave.me, denproto.RoleRequest{Role: denproto.RoleModerator}); err != nil {
		t.Fatal(err)
	}
	dave = f.voiceSocket(daveToken, newCaller(t))
	dave.join(lounge.ID)
	alice.wait(inCall(lounge.ID, dave.me))
	moves(aliceToken, dave.me, staff.ID)
	dave.wait(moved(lounge.ID, staff.ID))
	// A moderator moves another moderator, whom they still can't mute or
	// disconnect, and neither the owner nor themselves.
	moves(carolToken, dave.me, raid.ID)
	dave.wait(moved(lounge.ID, raid.ID))
	act := func(what string, body any) *http.Response {
		return f.post("/api/members/"+dave.me+"/"+what, body, http.Header{"Authorization": {"Bearer " + carolToken.String()}})
	}
	wantError(t, act("voice-mute", denproto.VoiceMuteRequest{Muted: true}), http.StatusForbidden, denproto.CodeForbidden)
	wantError(t, act("disconnect", nil), http.StatusForbidden, denproto.CodeForbidden)
	wantError(t, move(carolToken, alice.me, lounge.ID), http.StatusForbidden, denproto.CodeForbidden)
	wantError(t, move(carolToken, carol.me, lounge.ID), http.StatusForbidden, denproto.CodeForbidden)
	wantError(t, move(aliceToken, alice.me, lounge.ID), http.StatusForbidden, denproto.CodeForbidden)
	// A move told to a page writes its line, from the call it was in.
	from := "#Lounge=" + lounge.ID
	wantLines(t, f.audit(aliceToken, "call."), []string{
		"call.moved by carol on dave " + from + " channel:Lounge>Raid",
		"call.moved by alice on dave " + from + " channel:Lounge>Staff",
		"call.moved by carol on bob " + from + " channel:Lounge>Games",
	})

	// A held call has no page to tell. Carol asks until the den has
	// noticed, each time a write, so her limit refills as it ships.
	f.d.SetLimitClock(time.Now)
	bob.c.Close(websocket.StatusGoingAway, "")
	deadline := time.Now().Add(5 * time.Second)
	for {
		resp := move(carolToken, bob.me, lounge.ID)
		err := denproto.ReadError(resp)
		resp.Body.Close()
		if resp.StatusCode == http.StatusConflict && denproto.IsCode(err, denproto.CodeCallHeld) {
			break
		}
		if resp.StatusCode != http.StatusNoContent || time.Now().After(deadline) {
			t.Fatalf("moving bob's held call: %d %v", resp.StatusCode, err)
		}
		time.Sleep(50 * time.Millisecond)
	}
}

func TestCallRefusals(t *testing.T) {
	f := newFixture(t)
	f.holdLimits()
	f.startCalls(sfu.Config{})
	aliceToken, _ := f.owner()
	owner := f.session(aliceToken)
	bobToken := f.member(aliceToken, "bob")
	general := f.channel(owner, "general", denproto.KindText, false)
	staff := f.channel(owner, "Staff", denproto.KindVoice, true)
	bob := f.voiceSocket(bobToken, nil)
	for _, id := range []string{general.ID, staff.ID, "999999", "not an id"} {
		bob.join(id)
		bob.wait(ended(id, denproto.VoiceNotFound))
	}
	// Joining counts against a limit of its own: four refusals above, and
	// six more joins, leave none.
	lounge := f.channel(owner, "Lounge", denproto.KindVoice, false)
	for range 6 {
		bob.join(lounge.ID)
		bob.wait(inCall(lounge.ID, bob.me))
	}
	bob.join(lounge.ID)
	bob.wait(ended(lounge.ID, denproto.VoiceRateLimited))
}

func TestCallsEndWhenAccessDoes(t *testing.T) {
	f := newFixture(t)
	f.startCalls(sfu.Config{})
	aliceToken, _ := f.owner()
	owner := f.session(aliceToken)
	bobToken := f.member(aliceToken, "bob")
	lounge := f.channel(owner, "Lounge", denproto.KindVoice, false)
	staff := f.channel(owner, "Staff", denproto.KindVoice, true)
	alice := f.voiceSocket(aliceToken, nil)

	// Joining from another device moves the call there.
	first := f.voiceSocket(bobToken, nil)
	first.join(lounge.ID)
	alice.wait(inCall(lounge.ID, first.me))
	second := f.voiceSocket(bobToken, nil)
	second.join(lounge.ID)
	first.wait(ended(lounge.ID, denproto.VoiceMoved))
	alice.wait(inCall(lounge.ID, second.me))

	// A channel that becomes staff-only ends members' calls in it.
	yes := true
	if _, err := f.d.UpdateChannel(context.Background(), owner, lounge.ID, denproto.ChannelRequest{StaffOnly: &yes}); err != nil {
		t.Fatal(err)
	}
	second.wait(ended(lounge.ID, denproto.VoiceForbidden))
	alice.wait(inCall(lounge.ID))

	// A moderator joins a staff-only call, and loses it with the role.
	if _, err := f.d.SetRole(context.Background(), owner, second.me, denproto.RoleRequest{Role: denproto.RoleModerator}); err != nil {
		t.Fatal(err)
	}
	second.join(staff.ID)
	alice.wait(inCall(staff.ID, second.me))
	if _, err := f.d.SetRole(context.Background(), owner, second.me, denproto.RoleRequest{Role: denproto.RoleMember}); err != nil {
		t.Fatal(err)
	}
	second.wait(ended(staff.ID, denproto.VoiceForbidden))
	alice.wait(inCall(staff.ID))

	// Deleting a channel ends its call.
	alice.join(staff.ID)
	alice.wait(inCall(staff.ID, alice.me))
	if err := f.d.DeleteChannel(context.Background(), owner, staff.ID); err != nil {
		t.Fatal(err)
	}
	alice.wait(ended(staff.ID, denproto.VoiceDeleted))
}

func TestUnansweredCallFails(t *testing.T) {
	f := newFixture(t)
	f.startCalls(sfu.Config{AnswerTimeout: 300 * time.Millisecond})
	aliceToken, _ := f.owner()
	lounge := f.channel(f.session(aliceToken), "Lounge", denproto.KindVoice, false)
	alice := f.voiceSocket(aliceToken, nil)
	watcher := f.voiceSocket(aliceToken, nil)
	alice.join(lounge.ID)
	alice.wait(ended(lounge.ID, denproto.VoiceFailed))
	watcher.wait(inCall(lounge.ID))
}

// TestCallHoldsItsLimit checks the caps on calls as an owner sets them:
// a new den's, then a call of three and calls of four across the
// den, past which a join is refused as full.
func TestCallHoldsItsLimit(t *testing.T) {
	f := newFixture(t)
	f.startCalls(sfu.Config{})
	aliceToken, _ := f.owner()
	owner := f.session(aliceToken)
	if info, _ := f.d.Info(); info.CallLimits != denproto.DefaultCallLimits {
		t.Fatalf("a new den's limits are %+v", info.CallLimits)
	}
	limits := denproto.DefaultCallLimits
	limits.Members, limits.Callers = 3, 4
	if _, err := f.d.Update(context.Background(), owner, denproto.DenUpdateRequest{CallLimits: &limits}); err != nil {
		t.Fatal(err)
	}
	lounge := f.channel(owner, "Lounge", denproto.KindVoice, false)
	games := f.channel(owner, "Games", denproto.KindVoice, false)
	var in []string
	for i := range 3 {
		m := f.voiceSocket(f.member(aliceToken, "m"+strconv.Itoa(i)), nil)
		m.join(lounge.ID)
		in = append(in, m.me)
		m.wait(inCall(lounge.ID, in...))
	}
	late := f.voiceSocket(f.member(aliceToken, "late"), nil)
	late.join(lounge.ID)
	late.wait(ended(lounge.ID, denproto.VoiceFull))
	late.join(games.ID)
	late.wait(inCall(games.ID, late.me))
	later := f.voiceSocket(aliceToken, nil)
	later.join(games.ID)
	later.wait(ended(games.ID, denproto.VoiceFull))
}

// talking matches word of who holds push to talk in a call.
func talking(channel string, members ...string) (string, func(denproto.Event) bool) {
	return "push to talk in " + channel + " to be held by " + strings.Join(members, ", "), func(e denproto.Event) bool {
		var x denproto.VoiceTalking
		return e.T == denproto.EventVoiceTalking && json.Unmarshal(e.D, &x) == nil && x.ChannelID == channel && slices.Equal(x.Members, members)
	}
}

// drain drops the events a socket heard already.
func (v *voiceSocket) drain() {
	for {
		select {
		case <-v.events:
		default:
			return
		}
	}
}

// lit counts the times a socket hears a member's push-to-talk ring light,
// over d.
func (v *voiceSocket) lit(member string, d time.Duration) int {
	n := 0
	held := false
	timeout := time.After(d)
	for {
		select {
		case e, ok := <-v.events:
			if !ok {
				return n
			}
			var x denproto.VoiceTalking
			if e.T != denproto.EventVoiceTalking || json.Unmarshal(e.D, &x) != nil {
				continue
			}
			now := slices.Contains(x.Members, member)
			if now && !held {
				n++
			}
			held = now
		case <-timeout:
			return n
		}
	}
}

// TestPushToTalkRings checks the push-to-talk ring the den passes around a
// call: to the call's members alone, never for a member muted or
// staff muted, lit at most five times a second, and put out as the member
// lets go, mutes, leaves, or their socket closes. A member joining hears
// who holds it already.
func TestPushToTalkRings(t *testing.T) {
	f := newFixture(t)
	step := f.holdLimits()
	f.startCalls(sfu.Config{})
	aliceToken, _ := f.owner()
	owner := f.session(aliceToken)
	bobToken := f.member(aliceToken, "bob")
	carolToken := f.member(aliceToken, "carol")
	lounge := f.channel(owner, "Lounge", denproto.KindVoice, false)
	alice := f.voiceSocket(aliceToken, newCaller(t))
	bob := f.voiceSocket(bobToken, newCaller(t))
	// Dave sees the call, and isn't in it.
	dave := f.voiceSocket(f.member(aliceToken, "dave"), nil)
	alice.join(lounge.ID)
	bob.wait(inCall(lounge.ID, alice.me))
	bob.join(lounge.ID)
	alice.wait(inCall(lounge.ID, alice.me, bob.me))
	talk := func(v *voiceSocket, on bool) { v.send(denproto.EventVoiceTalk, denproto.VoiceTalk{On: on}) }

	talk(bob, true)
	alice.wait(talking(lounge.ID, bob.me))
	bob.wait(talking(lounge.ID, bob.me))
	talk(bob, false)
	alice.wait(talking(lounge.ID))

	// Carol joins as Alice holds it.
	talk(alice, true)
	bob.wait(talking(lounge.ID, alice.me))
	carol := f.voiceSocket(carolToken, newCaller(t))
	carol.join(lounge.ID)
	carol.wait(talking(lounge.ID, alice.me))

	// Muting puts it out, and a muted member's press lights nothing: the
	// next ring Bob hears is Carol's alone.
	alice.send(denproto.EventVoiceMute, denproto.VoiceMute{Muted: true})
	bob.wait(talking(lounge.ID))
	talk(alice, false)
	talk(alice, true)
	talk(carol, true)
	bob.wait(talking(lounge.ID, carol.me))
	talk(carol, false)
	bob.wait(talking(lounge.ID))

	// So do staff's: Bob's ring goes out as staff mute him, and stays out.
	talk(bob, true)
	alice.wait(talking(lounge.ID, bob.me))
	if err := f.d.SetStaffMute(context.Background(), owner, bob.me, true); err != nil {
		t.Fatal(err)
	}
	alice.wait(talking(lounge.ID))
	talk(bob, false)
	talk(bob, true)
	talk(carol, true)
	alice.wait(talking(lounge.ID, carol.me))
	talk(carol, false)
	alice.wait(talking(lounge.ID))
	if err := f.d.SetStaffMute(context.Background(), owner, bob.me, false); err != nil {
		t.Fatal(err)
	}
	// Carol has heard every ring before the presses once she hears the
	// unmute, which came after them.
	carol.wait(staffMuted(lounge.ID, bob.me, true))
	carol.wait(staffMuted(lounge.ID, bob.me, false))

	// Twenty presses at once light Bob's ring five times, from a full
	// bucket, and once more for each fifth of a second they take.
	talk(bob, false)
	step(1100 * time.Millisecond)
	carol.drain()
	start := time.Now()
	for range 20 {
		talk(bob, true)
		talk(bob, false)
	}
	sent := time.Since(start)
	if n, most := carol.lit(bob.me, 500*time.Millisecond), denproto.TalksPerSecond+int(sent/(time.Second/denproto.TalksPerSecond)); n < 1 || n > most {
		t.Errorf("twenty presses in %s lit Bob's ring %d times, not 1 to %d", sent, n, most)
	}

	// Leaving puts it out, and so does a socket closing, which holds the
	// call.
	step(300 * time.Millisecond)
	talk(bob, true)
	carol.wait(talking(lounge.ID, bob.me))
	bob.send(denproto.EventVoiceLeave, struct{}{})
	carol.wait(talking(lounge.ID))
	talk(carol, true)
	alice.wait(talking(lounge.ID, carol.me))
	carol.c.Close(websocket.StatusGoingAway, "")
	alice.wait(talking(lounge.ID))

	// Dave heard none of it.
	for {
		select {
		case e := <-dave.events:
			if e.T == denproto.EventVoiceTalking {
				t.Fatalf("a member outside the call heard %s", e.D)
			}
		default:
			return
		}
	}
}

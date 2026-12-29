package den

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strings"
	"testing"
	"time"

	dens "github.com/Data-Corruption/dens.chat/internal/den"
	"github.com/Data-Corruption/dens.chat/internal/denproto"
	"github.com/Data-Corruption/dens.chat/internal/sfu"

	"github.com/coder/websocket"
)

// Videos the rooms here queue.
const (
	v1 = "dQw4w9WgXcQ"
	v2 = "9bZkp7q19f0"
	v3 = "kJQP7kiw5Fk"
	v4 = "jNQXAC9IVRw"
)

// roomState reads events until a room's state that matches, each checked
// as a client checks it, and returns it.
func (v *voiceSocket) roomState(what string, ok func(denproto.WatchState) bool) denproto.WatchState {
	v.t.Helper()
	var got denproto.WatchState
	v.wait(what, func(e denproto.Event) bool {
		if e.T != denproto.EventWatchState {
			return false
		}
		var s denproto.WatchState
		if err := json.Unmarshal(e.D, &s); err != nil || denproto.CheckWatchState(s) != nil {
			v.t.Errorf("a room's state a client refuses: %s", e.D)
			return false
		}
		got = s
		return ok(s)
	})
	return got
}

// nextState reads the room's next state, whatever it says.
func (v *voiceSocket) nextState() denproto.WatchState {
	v.t.Helper()
	return v.roomState("the room's next state", func(denproto.WatchState) bool { return true })
}

// roomRefused waits for the den to refuse one of the member's frames.
func (v *voiceSocket) roomRefused(what, reason string) {
	v.t.Helper()
	v.wait("the room to refuse "+what+": "+reason, func(e denproto.Event) bool {
		var r denproto.WatchRefused
		return e.T == denproto.EventWatchRefused && json.Unmarshal(e.D, &r) == nil && r.What == what && r.Reason == reason
	})
}

// roomAdded waits for the den's count of a channel's links added.
func (v *voiceSocket) roomAdded() denproto.WatchAdded {
	v.t.Helper()
	var got denproto.WatchAdded
	v.wait("a channel's links added", func(e denproto.Event) bool {
		return e.T == denproto.EventWatchAdded && json.Unmarshal(e.D, &got) == nil && denproto.CheckWatchAdded(got) == nil
	})
	return got
}

func (v *voiceSocket) openRoom(open bool) {
	v.send(denproto.EventWatchOpen, denproto.WatchOpen{Open: open})
}

func (v *voiceSocket) addVideo(video string) {
	v.send(denproto.EventWatchAdd, denproto.WatchAdd{Video: video})
}

func (v *voiceSocket) leave() {
	v.send(denproto.EventVoiceLeave, struct{}{})
}

// videos lists a room's queue by video.
func videos(s denproto.WatchState) []string {
	out := []string{}
	for _, e := range s.Queue {
		out = append(out, e.Video)
	}
	return out
}

func queueIs(want ...string) func(denproto.WatchState) bool {
	return func(s denproto.WatchState) bool { return slices.Equal(videos(s), want) }
}

func viewersAre(want ...string) func(denproto.WatchState) bool {
	return func(s denproto.WatchState) bool { return slices.Equal(s.Viewers, want) }
}

func counterIs(n int64) func(denproto.WatchState) bool {
	return func(s denproto.WatchState) bool { return s.Counter == n }
}

// entry is a video's entry in a room's queue.
func entry(t *testing.T, s denproto.WatchState, video string) string {
	t.Helper()
	for _, e := range s.Queue {
		if e.Video == video {
			return e.ID
		}
	}
	t.Fatalf("no %s in %v", video, videos(s))
	return ""
}

// near checks a position against the span it was counted in.
func near(t *testing.T, what string, got, from, to int64) {
	t.Helper()
	if got < from || got >= to {
		t.Fatalf("%s at %d ms, not from %d to %d", what, got, from, to)
	}
}

// stored reads a room's row: its position and its counter, and whether
// there is one.
func (f *fixture) stored(channel string) (pos, counter int64, ok bool) {
	f.t.Helper()
	id, _ := denproto.ParseID(channel)
	err := f.db.QueryRow(`SELECT position_ms, counter FROM den_watch WHERE channel_id = ?`, id).Scan(&pos, &counter)
	if errors.Is(err, sql.ErrNoRows) {
		return 0, 0, false
	}
	if err != nil {
		f.t.Fatal(err)
	}
	return pos, counter, true
}

// roomTest is a den whose owner, alice, and member, bob, are in a call in
// Lounge.
type roomTest struct {
	*fixture
	owner                *dens.Session
	lounge               denproto.Channel
	aliceToken, bobToken denproto.Bytes
	alice, bob           *voiceSocket
}

// roomCall starts a roomTest, alice and bob each having heard the room as
// their call started. A hold of 0 keeps the protocol's.
func roomCall(t *testing.T, hold time.Duration) *roomTest {
	f := newFixture(t)
	if hold > 0 {
		f.d.CallHold = hold
	}
	f.startCalls(sfu.Config{})
	r := &roomTest{fixture: f}
	r.aliceToken, _ = f.owner()
	r.bobToken = f.member(r.aliceToken, "bob")
	r.owner = f.session(r.aliceToken)
	r.lounge = f.channel(r.owner, "Lounge", denproto.KindVoice, false)
	r.alice = r.joined(r.aliceToken)
	r.bob = r.joined(r.bobToken)
	r.alice.wait(inCall(r.lounge.ID, r.alice.me, r.bob.me))
	return r
}

// joined joins a member's call in Lounge on a socket of its own, as a page
// does for each call, once they've heard the room.
func (r *roomTest) joined(token denproto.Bytes) *voiceSocket {
	r.t.Helper()
	v := r.voiceSocket(token, newCaller(r.t))
	v.join(r.lounge.ID)
	v.roomState("the room as the call starts", func(s denproto.WatchState) bool { return s.ChannelID == r.lounge.ID })
	return v
}

// TestRoomOrdersItsChanges checks that of two members' seeks at once the
// first stands, that a play which changes nothing and an end made against
// an older state are dropped unanswered, and that only a change of the
// first video or where it stands raises the counter.
func TestRoomOrdersItsChanges(t *testing.T) {
	r := roomCall(t, 0)
	r.holdLimits()
	alice, bob := r.alice, r.bob
	alice.openRoom(true)
	alice.roomState("alice viewing", viewersAre(alice.me))
	bob.openRoom(true)
	bob.roomState("both viewing", viewersAre(alice.me, bob.me))
	alice.addVideo(v1)
	s := bob.roomState("v1 playing", queueIs(v1))
	if !s.Playing || s.Counter != 1 || s.Queue[0].By != alice.me {
		t.Fatalf("an add to an empty room watched: %+v", s)
	}
	alice.addVideo(v2)
	if s = bob.roomState("v2 queued", queueIs(v1, v2)); s.Counter != 1 {
		t.Fatalf("an add behind the first video raised the counter to %d", s.Counter)
	}
	alice.roomState("v2 queued", queueIs(v1, v2))

	alice.send(denproto.EventWatchSeek, denproto.WatchSeek{Counter: 1, PositionMS: 60_000})
	bob.send(denproto.EventWatchSeek, denproto.WatchSeek{Counter: 1, PositionMS: 120_000})
	won := alice.roomState("a seek taken", counterIs(2))
	if p := won.PositionMS; !won.Playing || (p < 60_000 || p >= 65_000) && (p < 120_000 || p >= 125_000) {
		t.Fatalf("the seek taken: %+v", won)
	}
	bob.roomState("a seek taken", counterIs(2))
	alice.send(denproto.EventWatchPlay, denproto.WatchPlay{Counter: 2, Playing: true})
	bob.send(denproto.EventWatchEnded, denproto.WatchCounter{Counter: 1})
	alice.send(denproto.EventWatchPlay, denproto.WatchPlay{Counter: 2, Playing: false})
	s = alice.nextState()
	if s.Counter != 3 || s.Playing || !slices.Equal(videos(s), []string{v1, v2}) {
		t.Fatalf("after a play that changed nothing, a stale end and a pause: %+v", s)
	}
	near(t, "the pause", s.PositionMS, won.PositionMS, won.PositionMS+5000)
	// A seek counts, even to where the room stands.
	alice.send(denproto.EventWatchSeek, denproto.WatchSeek{Counter: 3, PositionMS: s.PositionMS})
	if s = bob.roomState("a seek in place", counterIs(4)); s.Playing {
		t.Fatalf("a seek played a paused room: %+v", s)
	}
	// Every frame takes from the member's budget for writes, the stop for a
	// loop the pages' rules miss.
	for range 40 {
		bob.send(denproto.EventWatchEnded, denproto.WatchCounter{Counter: 1})
	}
	bob.roomRefused(denproto.EventWatchEnded, denproto.VoiceRateLimited)
}

// TestRoomUnderStaffOnly checks that staff alone turn Staff only on and
// off, that a member who isn't staff then changes nothing but may still
// say a video ended, and that a member staff muted changes nothing, Staff
// only among it, but may still say a video ended too.
func TestRoomUnderStaffOnly(t *testing.T) {
	r := roomCall(t, 0)
	alice, bob := r.alice, r.bob
	alice.openRoom(true)
	bob.openRoom(true)
	alice.roomState("both viewing", viewersAre(alice.me, bob.me))
	alice.addVideo(v1)
	bob.roomState("v1 playing", queueIs(v1))

	bob.send(denproto.EventWatchStaff, denproto.WatchStaff{On: true})
	bob.roomRefused(denproto.EventWatchStaff, denproto.VoiceForbidden)
	alice.send(denproto.EventWatchStaff, denproto.WatchStaff{On: true})
	if s := bob.roomState("Staff only", func(s denproto.WatchState) bool { return s.StaffControls }); s.Counter != 1 {
		t.Fatalf("Staff only raised the counter to %d", s.Counter)
	}
	bob.send(denproto.EventWatchSeek, denproto.WatchSeek{Counter: 1, PositionMS: 5000})
	bob.roomRefused(denproto.EventWatchSeek, denproto.RefusedStaffControls)
	bob.addVideo(v2)
	bob.roomRefused(denproto.EventWatchAdd, denproto.RefusedStaffControls)
	alice.send(denproto.EventWatchSeek, denproto.WatchSeek{Counter: 1, PositionMS: 5000})
	bob.roomState("staff's seek", counterIs(2))
	// An end is any viewer's to say.
	bob.send(denproto.EventWatchEnded, denproto.WatchCounter{Counter: 2})
	if s := alice.roomState("the end", counterIs(3)); s.Playing || len(s.Queue) != 0 {
		t.Fatalf("the room after its last video ended: %+v", s)
	}
	alice.send(denproto.EventWatchStaff, denproto.WatchStaff{On: false})
	bob.roomState("everyone's", func(s denproto.WatchState) bool { return !s.StaffControls })

	if err := r.d.SetStaffMute(context.Background(), r.owner, bob.me, true); err != nil {
		t.Fatal(err)
	}
	bob.wait(staffMuted(r.lounge.ID, bob.me, true))
	bob.addVideo(v2)
	bob.roomRefused(denproto.EventWatchAdd, denproto.RefusedStaffMuted)
	alice.addVideo(v2)
	bob.roomState("v2 playing", queueIs(v2))
	bob.send(denproto.EventWatchEnded, denproto.WatchCounter{Counter: 4})
	alice.roomState("the muted viewer's end", func(s denproto.WatchState) bool { return s.Counter == 5 && len(s.Queue) == 0 })

	carolToken := r.member(r.aliceToken, "carol")
	carolID := denproto.FormatID(r.session(carolToken).MemberID)
	if _, err := r.d.SetRole(context.Background(), r.owner, carolID, denproto.RoleRequest{Role: denproto.RoleModerator}); err != nil {
		t.Fatal(err)
	}
	carol := r.joined(carolToken)
	if err := r.d.SetStaffMute(context.Background(), r.owner, carol.me, true); err != nil {
		t.Fatal(err)
	}
	carol.wait(staffMuted(r.lounge.ID, carol.me, true))
	carol.send(denproto.EventWatchStaff, denproto.WatchStaff{On: true})
	carol.roomRefused(denproto.EventWatchStaff, denproto.RefusedStaffMuted)
}

// TestRoomPausesWithNobodyWatching checks that a room pauses where it
// stood as its last viewer left, and as the socket of one whose hold ran
// out closed, not as the hold ran out.
func TestRoomPausesWithNobodyWatching(t *testing.T) {
	r := roomCall(t, 3*time.Second)
	alice, bob := r.alice, r.bob
	bob.openRoom(true)
	alice.roomState("bob viewing", viewersAre(bob.me))
	alice.addVideo(v1)
	if s := alice.roomState("v1", queueIs(v1)); !s.Playing {
		t.Fatalf("an add to a room bob watches: %+v", s)
	}
	time.Sleep(300 * time.Millisecond)
	bob.leave()
	s := alice.roomState("nobody viewing", viewersAre())
	if s.Playing || s.Counter != 2 {
		t.Fatalf("a room its last viewer left: %+v", s)
	}
	near(t, "the room its last viewer left", s.PositionMS, 300, 1500)
	if pos, counter, _ := r.stored(r.lounge.ID); pos != s.PositionMS || counter != 2 {
		t.Fatalf("the room's row at %d, counter %d, where it said %d", pos, counter, s.PositionMS)
	}

	paused := s.PositionMS
	bob = r.joined(r.bobToken)
	bob.openRoom(true)
	alice.roomState("bob viewing", viewersAre(bob.me))
	bob.send(denproto.EventWatchPlay, denproto.WatchPlay{Counter: 2, Playing: true})
	alice.roomState("v1 playing", func(s denproto.WatchState) bool { return s.Playing })
	time.Sleep(300 * time.Millisecond)
	bob.c.Close(websocket.StatusGoingAway, "")
	s = alice.roomState("nobody viewing once bob's hold ran out", viewersAre())
	if s.Playing || s.Counter != 4 {
		t.Fatalf("a room whose last viewer's hold ran out: %+v", s)
	}
	// The hold's end would be 3 s on.
	near(t, "the room whose last viewer's hold ran out", s.PositionMS, paused+300, paused+1800)
}

// TestRoomRidesOutAHold checks that a viewer whose call is held stays one,
// and that the room their call takes back counts on, live again, from
// where it stood.
func TestRoomRidesOutAHold(t *testing.T) {
	r := roomCall(t, 0)
	alice, bob := r.alice, r.bob
	bob.openRoom(true)
	alice.roomState("bob viewing", viewersAre(bob.me))
	alice.addVideo(v1)
	alice.roomState("v1 playing", queueIs(v1))
	bob.send(denproto.EventWatchSeek, denproto.WatchSeek{Counter: 1, PositionMS: 60_000})
	alice.roomState("the seek", counterIs(2))
	bob.c.Close(websocket.StatusGoingAway, "")
	// His reader is done with the call's offers once it closes his events.
	for range bob.events {
	}
	time.Sleep(time.Second)
	again := r.voiceSocket(r.bobToken, bob.caller)
	again.version, again.answer = bob.version, bob.answer
	again.send(denproto.EventVoiceJoin, denproto.VoiceJoin{ChannelID: r.lounge.ID, Resume: true, Sealed: true})
	s := again.roomState("the room taken back", counterIs(2))
	if !s.Playing || !slices.Equal(s.Viewers, []string{bob.me}) {
		t.Fatalf("the room taken back: %+v", s)
	}
	near(t, "the room taken back", s.PositionMS, 61_000, 64_000)
	time.Sleep(500 * time.Millisecond)
	again.leave()
	s = alice.roomState("nobody viewing", viewersAre())
	near(t, "the room its viewer left once back", s.PositionMS, 61_500, 65_000)
}

// TestRoomAfterARestart checks that the den's stop leaves a playing room
// paused where it stood, which a call after it starts from.
func TestRoomAfterARestart(t *testing.T) {
	r := roomCall(t, 0)
	r.bob.openRoom(true)
	r.alice.roomState("bob viewing", viewersAre(r.bob.me))
	r.alice.addVideo(v1)
	r.alice.roomState("v1 playing", queueIs(v1))
	r.bob.send(denproto.EventWatchSeek, denproto.WatchSeek{Counter: 1, PositionMS: 50_000})
	r.alice.roomState("the seek", counterIs(2))
	time.Sleep(200 * time.Millisecond)
	if err := r.d.StopCalls(); err != nil {
		t.Fatal(err)
	}
	pos, counter, _ := r.stored(r.lounge.ID)
	if counter != 3 {
		t.Fatalf("the stop left the counter at %d", counter)
	}
	near(t, "the room the den stopped", pos, 50_200, 51_500)

	r.startCalls(sfu.Config{})
	again := r.voiceSocket(r.aliceToken, newCaller(t))
	again.join(r.lounge.ID)
	s := again.roomState("the room after the restart", queueIs(v1))
	if s.Playing || s.Counter != 3 || s.PositionMS != pos || len(s.Viewers) != 0 {
		t.Fatalf("the room after the restart: %+v", s)
	}
}

// TestRoomPassesWhatNobodyCanPlay checks that a video passes over once
// every viewer whose socket is live says YouTube refused it, and not
// before; that a held viewer isn't waited for; and that the last viewer's
// going passes nothing.
func TestRoomPassesWhatNobodyCanPlay(t *testing.T) {
	r := roomCall(t, 0)
	alice, bob := r.alice, r.bob
	alice.openRoom(true)
	bob.openRoom(true)
	alice.roomState("both viewing", viewersAre(alice.me, bob.me))
	for _, v := range []string{v1, v2, v3, v4} {
		alice.addVideo(v)
	}
	alice.roomState("four queued", queueIs(v1, v2, v3, v4))
	alice.send(denproto.EventWatchSeek, denproto.WatchSeek{Counter: 1, PositionMS: 60_000})
	alice.roomState("a seek", counterIs(2))

	alice.send(denproto.EventWatchUnplayable, denproto.WatchCounter{Counter: 2})
	bob.send(denproto.EventWatchUnplayable, denproto.WatchCounter{Counter: 2})
	s := alice.nextState()
	if s.Passed != v1 || s.Counter != 3 || !s.Playing || !slices.Equal(videos(s), []string{v2, v3, v4}) {
		t.Fatalf("v1 refused both viewers: %+v", s)
	}
	near(t, "the next video", s.PositionMS, 0, 3000)
	alice.send(denproto.EventWatchSeek, denproto.WatchSeek{Counter: 3, PositionMS: 1000})
	if s = bob.roomState("a seek", counterIs(4)); s.Passed != "" {
		t.Fatalf("a state after the pass still says it: %+v", s)
	}

	// The last viewer's going passes nothing.
	alice.send(denproto.EventWatchUnplayable, denproto.WatchCounter{Counter: 4})
	alice.leave()
	if s = bob.roomState("bob alone", viewersAre(bob.me)); s.Passed != "" || s.Counter != 4 {
		t.Fatalf("v2 passed over once alice, who was refused it, left: %+v", s)
	}
	bob.leave()
	alice.wait(inCall(r.lounge.ID))
	if pos, counter, _ := r.stored(r.lounge.ID); counter != 5 || pos < 1000 {
		t.Fatalf("the room its last viewer left at %d, counter %d", pos, counter)
	}

	// A held viewer isn't waited for.
	alice, bob = r.joined(r.aliceToken), r.joined(r.bobToken)
	alice.openRoom(true)
	bob.openRoom(true)
	if s = alice.roomState("both viewing", viewersAre(alice.me, bob.me)); s.Counter != 5 || !slices.Equal(videos(s), []string{v2, v3, v4}) {
		t.Fatalf("the room as they came back: %+v", s)
	}
	bob.c.Close(websocket.StatusGoingAway, "")
	time.Sleep(300 * time.Millisecond)
	alice.send(denproto.EventWatchUnplayable, denproto.WatchCounter{Counter: 5})
	if s = alice.nextState(); s.Passed != v2 || !slices.Equal(videos(s), []string{v3, v4}) || s.Playing {
		t.Fatalf("v2 refused the one live viewer: %+v", s)
	}
}

// TestRoomQueue checks moving, removing and emptying the queue, and a
// queue full at its limit.
func TestRoomQueue(t *testing.T) {
	r := roomCall(t, 0)
	alice, bob := r.alice, r.bob
	alice.openRoom(true)
	for _, v := range []string{v1, v2, v3, v4} {
		alice.addVideo(v)
	}
	s := bob.roomState("four queued", queueIs(v1, v2, v3, v4))
	if !s.Playing || s.Counter != 1 {
		t.Fatalf("four queued: %+v", s)
	}
	// Nothing moves before the first video, which doesn't move.
	bob.send(denproto.EventWatchMove, denproto.WatchMove{Entry: entry(t, s, v4), Before: entry(t, s, v1)})
	s = alice.roomState("v4 second", queueIs(v1, v4, v2, v3))
	bob.send(denproto.EventWatchMove, denproto.WatchMove{Entry: entry(t, s, v1)})
	bob.send(denproto.EventWatchMove, denproto.WatchMove{Entry: entry(t, s, v2)})
	if s = alice.nextState(); !slices.Equal(videos(s), []string{v1, v4, v3, v2}) || s.Counter != 1 {
		t.Fatalf("v2 moved last after v1 didn't move: %+v", s)
	}
	// Removing the first is a next.
	alice.send(denproto.EventWatchSeek, denproto.WatchSeek{Counter: 1, PositionMS: 60_000})
	alice.roomState("a seek", counterIs(2))
	bob.send(denproto.EventWatchRemove, denproto.WatchEntryRef{Entry: entry(t, s, v1)})
	s = alice.roomState("v1 removed", queueIs(v4, v3, v2))
	if !s.Playing || s.Counter != 3 {
		t.Fatalf("the first removed: %+v", s)
	}
	near(t, "the next video", s.PositionMS, 0, 3000)
	bob.send(denproto.EventWatchRemove, denproto.WatchEntryRef{Entry: entry(t, s, v3)})
	if s = alice.roomState("v3 removed", queueIs(v4, v2)); s.Counter != 3 {
		t.Fatalf("a remove behind the first raised the counter: %+v", s)
	}
	bob.send(denproto.EventWatchClear, struct{}{})
	if s = alice.roomState("emptied", queueIs()); s.Playing || s.Counter != 4 || s.PositionMS != 0 {
		t.Fatalf("emptied while playing: %+v", s)
	}

	// A hundred, each once.
	general := r.channel(r.owner, "general", denproto.KindText, false)
	for n := range 2 {
		var links []string
		for i := range 60 {
			links = append(links, fmt.Sprintf("https://www.youtube.com/watch?v=video%06d", n*60+i))
		}
		r.send(r.owner, general.ID, strings.Join(links, " "))
	}
	bob.send(denproto.EventWatchChannel, denproto.WatchChannel{ChannelID: general.ID, Days: 1})
	if a := bob.roomAdded(); a.ChannelID != r.lounge.ID || a.Added != denproto.MaxWatchQueue || a.Left != 20 {
		t.Fatalf("a channel's links added: %+v", a)
	}
	s = alice.roomState("a full queue", func(s denproto.WatchState) bool { return len(s.Queue) == denproto.MaxWatchQueue })
	if s.Queue[0].Video != "video000000" || s.Queue[99].Video != "video000099" || !s.Playing || s.Counter != 5 {
		t.Fatalf("the channel's links, oldest first: %v, %+v", videos(s)[:3], s.Counter)
	}
	bob.addVideo(v1)
	bob.roomRefused(denproto.EventWatchAdd, denproto.RefusedFull)
}

// send posts a message in a channel.
func (f *fixture) send(s *dens.Session, channel, text string) denproto.Message {
	f.t.Helper()
	m, err := f.d.Send(context.Background(), s, channel, denproto.SendRequest{Nonce: denproto.Random(denproto.NonceBytes), Text: text})
	if err != nil {
		f.t.Fatal(err)
	}
	return m
}

// TestRoomFromAChannel checks the links a room takes from a channel: of its
// past day or week, oldest first, each once, none in code or a spoiler,
// and only from a text channel the member sees. An ask that adds none
// leaves no line in the log, and one Staff only refuses is refused before
// a message is read.
func TestRoomFromAChannel(t *testing.T) {
	r := roomCall(t, 0)
	if err := r.log.SetLevel("info"); err != nil {
		t.Fatal(err)
	}
	bob := r.bob
	general := r.channel(r.owner, "general", denproto.KindText, false)
	staff := r.channel(r.owner, "staff", denproto.KindText, true)
	dm, err := r.d.OpenDM(context.Background(), r.session(r.bobToken), denproto.DMRequest{MemberID: r.alice.me})
	if err != nil {
		t.Fatal(err)
	}
	watch := func(id string) string { return "https://youtu.be/" + id + "?si=abc" }
	old := r.send(r.owner, general.ID, "last week's "+watch(v1))
	id, _ := denproto.ParseID(old.ID)
	if _, err := r.db.Exec(`UPDATE den_messages SET created_at = created_at - ? WHERE id = ?`, (3 * 24 * time.Hour).Milliseconds(), id); err != nil {
		t.Fatal(err)
	}
	r.send(r.owner, general.ID, watch(v2)+" and "+watch(v3))
	r.send(r.owner, general.ID, "`"+watch(v4)+"` ||"+watch(v4)+"|| "+watch(v2))
	r.send(r.owner, staff.ID, watch(v4))

	bob.send(denproto.EventWatchChannel, denproto.WatchChannel{ChannelID: general.ID, Days: 1})
	if a := bob.roomAdded(); a.Added != 2 || a.Left != 0 {
		t.Fatalf("the day's links: %+v", a)
	}
	bob.roomState("the day's links", queueIs(v2, v3))
	bob.send(denproto.EventWatchChannel, denproto.WatchChannel{ChannelID: general.ID, Days: 7})
	if a := bob.roomAdded(); a.Added != 1 || a.Left != 0 {
		t.Fatalf("the week's links: %+v", a)
	}
	if s := bob.roomState("the week's links", queueIs(v2, v3, v1)); s.Playing || s.Queue[2].By != bob.me {
		t.Fatalf("the week's links, the room unwatched: %+v", s)
	}
	bob.send(denproto.EventWatchChannel, denproto.WatchChannel{ChannelID: general.ID, Days: 7})
	if a := bob.roomAdded(); a.Added != 0 || a.Left != 0 {
		t.Fatalf("the week's links again: %+v", a)
	}
	for id, reason := range map[string]string{
		staff.ID: denproto.VoiceNotFound, "999999": denproto.VoiceNotFound,
		dm.ID: denproto.VoiceForbidden, r.lounge.ID: denproto.VoiceForbidden,
	} {
		bob.send(denproto.EventWatchChannel, denproto.WatchChannel{ChannelID: id, Days: 7})
		bob.roomRefused(denproto.EventWatchChannel, reason)
	}
	// Staff see the staff's channel.
	r.alice.send(denproto.EventWatchChannel, denproto.WatchChannel{ChannelID: staff.ID, Days: 1})
	if a := r.alice.roomAdded(); a.Added != 1 {
		t.Fatalf("the staff's channel's links: %+v", a)
	}
	// The log has alice's ask, which came after bob's that added none.
	r.logged("Member " + r.alice.me + " added 1 of a channel's links")
	if logs, err := r.log.Newest(1 << 20); err != nil || strings.Contains(string(logs), "added 0 of a channel's links") {
		t.Errorf("an ask that added none was logged: %v\n%s", err, logs)
	}

	// A message that won't open fails staff's ask, and not bob's.
	broken := r.channel(r.owner, "broken", denproto.KindText, false)
	m := r.send(r.owner, broken.ID, watch(v4))
	id, _ = denproto.ParseID(m.ID)
	if _, err := r.db.Exec(`UPDATE den_messages SET text = x'00' WHERE id = ?`, id); err != nil {
		t.Fatal(err)
	}
	r.alice.send(denproto.EventWatchStaff, denproto.WatchStaff{On: true})
	bob.roomState("Staff only", func(s denproto.WatchState) bool { return s.StaffControls })
	bob.send(denproto.EventWatchChannel, denproto.WatchChannel{ChannelID: broken.ID, Days: 7})
	bob.roomRefused(denproto.EventWatchChannel, denproto.RefusedStaffControls)
	r.alice.send(denproto.EventWatchChannel, denproto.WatchChannel{ChannelID: broken.ID, Days: 7})
	r.alice.roomRefused(denproto.EventWatchChannel, denproto.VoiceFailed)
}

// TestRoomGoesWithItsChannel checks that deleting a voice channel takes
// its room's rows, and that a call's end leaves none behind.
func TestRoomGoesWithItsChannel(t *testing.T) {
	r := roomCall(t, 0)
	r.alice.openRoom(true)
	r.alice.addVideo(v1)
	r.bob.roomState("v1 playing", queueIs(v1))
	if err := r.d.DeleteChannel(context.Background(), r.owner, r.lounge.ID); err != nil {
		t.Fatal(err)
	}
	r.alice.wait(ended(r.lounge.ID, denproto.VoiceDeleted))
	r.bob.wait(ended(r.lounge.ID, denproto.VoiceDeleted))
	var rows int
	if err := r.db.QueryRow(`SELECT (SELECT count(*) FROM den_watch) + (SELECT count(*) FROM den_watch_queue)`).Scan(&rows); err != nil || rows != 0 {
		t.Fatalf("%d of the deleted channel's room's rows left: %v", rows, err)
	}
}

// TestCallsWithoutTheRoom checks a page that knows no room, as v1.20.0's:
// it calls as before, and the room it never touched has no row.
func TestCallsWithoutTheRoom(t *testing.T) {
	r := roomCall(t, 0)
	r.bob.send(denproto.EventVoiceMute, denproto.VoiceMute{Muted: true})
	r.alice.wait(inCall(r.lounge.ID, r.alice.me, r.bob.me+"*"))
	r.bob.leave()
	r.alice.wait(inCall(r.lounge.ID, r.alice.me))
	if _, _, ok := r.stored(r.lounge.ID); ok {
		t.Fatal("a room nobody changed has a row")
	}
	c, first := r.dial(r.bobToken, "")
	defer c.CloseNow()
	var ready denproto.Ready
	if err := json.Unmarshal(first[0].D, &ready); err != nil || !ready.Den.Watch {
		t.Fatalf("the den's info doesn't say it has rooms: %v", err)
	}
}

// TestRoomRepeats checks a video queued again, the one playing among them:
// each copy an entry of its own, played in its turn, and a client that
// drops a room with a repeat, as those up to v1.24.0 do, sent each video
// once.
func TestRoomRepeats(t *testing.T) {
	r := roomCall(t, 0)
	alice, bob := r.alice, r.bob
	alice.openRoom(true)
	for _, v := range []string{v1, v2, v1, v1} {
		alice.addVideo(v)
	}
	s := alice.roomState("v1 three times", queueIs(v1, v2, v1, v1))
	if s.Queue[0].ID == s.Queue[2].ID || s.Queue[2].ID == s.Queue[3].ID || !s.Playing || s.Counter != 1 {
		t.Fatalf("v1 queued again: %+v", s)
	}
	// The last copy moves up and one goes, no other touched.
	alice.send(denproto.EventWatchMove, denproto.WatchMove{Entry: s.Queue[3].ID, Before: s.Queue[1].ID})
	alice.send(denproto.EventWatchRemove, denproto.WatchEntryRef{Entry: s.Queue[2].ID})
	s = alice.roomState("a copy moved and one removed", queueIs(v1, v1, v2))

	// Bob takes his call back on a client that says nothing of repeats.
	bob.c.Close(websocket.StatusGoingAway, "")
	for range bob.events {
	}
	older := r.voiceSocket(r.bobToken, bob.caller)
	older.version, older.answer = bob.version, bob.answer
	older.send(denproto.EventVoiceJoin, denproto.VoiceJoin{ChannelID: r.lounge.ID, Resume: true, Sealed: true})
	o := older.roomState("each video once", queueIs(v1, v2))
	if o.Queue[0].ID != s.Queue[0].ID || o.Counter != s.Counter {
		t.Fatalf("an older client's room is %+v, of %+v", o, s)
	}

	// The first ends, and its copy plays from its start for both.
	alice.send(denproto.EventWatchEnded, denproto.WatchCounter{Counter: s.Counter})
	next := alice.roomState("the copy plays", queueIs(v1, v2))
	if !next.Playing || next.Counter != s.Counter+1 || next.Queue[0].ID != s.Queue[1].ID {
		t.Fatalf("after the first copy's end: %+v", next)
	}
	if o = older.roomState("the copy plays for the older client", counterIs(next.Counter)); o.Queue[0].ID != next.Queue[0].ID {
		t.Fatalf("the older client's copy: %+v", o)
	}
}

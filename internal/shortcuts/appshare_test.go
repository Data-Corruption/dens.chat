package shortcuts

import (
	"bytes"
	"context"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/Data-Corruption/dens.chat/internal/control"
	"github.com/Data-Corruption/dens.chat/internal/platform/host"
	"github.com/Data-Corruption/dens.chat/pkg/xlog"
)

// rawHelper is a helper's stream to the hub over a pipe, as the
// Flatpak's is, which the test speaks itself, keeping the states it's
// sent.
type rawHelper struct {
	s      *control.Stream
	mu     sync.Mutex
	states []state
}

func connectRaw(t *testing.T, hub *Hub) *rawHelper {
	t.Helper()
	mine, hubs := net.Pipe()
	ctx, cancel := context.WithCancel(context.Background())
	served, read := make(chan struct{}), make(chan struct{})
	go func() {
		defer close(served)
		_ = hub.Serve(ctx, control.NewStream(hubs))
	}()
	r := &rawHelper{s: control.NewStream(mine)}
	go func() {
		defer close(read)
		for {
			m, err := r.s.Recv()
			if err != nil {
				return
			}
			var st state
			if m.T == msgState && json.Unmarshal(m.D, &st) == nil {
				r.mu.Lock()
				r.states = append(r.states, st)
				r.mu.Unlock()
			}
		}
	}()
	t.Cleanup(func() {
		cancel()
		_ = r.s.Close()
		<-served
		<-read
	})
	return r
}

// waitState waits for the newest state the hub sent to be what ok wants.
func (r *rawHelper) waitState(t *testing.T, what string, ok func(state) bool) {
	t.Helper()
	waitFor(t, what, func() bool {
		r.mu.Lock()
		defer r.mu.Unlock()
		return len(r.states) > 0 && ok(r.states[len(r.states)-1])
	})
}

// pipeTo opens a sound request to serve over a pipe, as the Flatpak's
// helper does, and closes it as the test ends.
func pipeTo(t *testing.T, serve func(context.Context, *control.Stream) error) *control.Stream {
	t.Helper()
	mine, hubs := net.Pipe()
	done := make(chan struct{})
	go func() {
		defer close(done)
		_ = serve(context.Background(), control.NewStream(hubs))
	}()
	s := control.NewStream(mine)
	t.Cleanup(func() {
		_ = s.Close()
		<-done
	})
	return s
}

// pickOf is the hub's number for a session's pick.
func pickOf(hub *Hub, s *AppSound) uint32 {
	hub.mu.Lock()
	defer hub.mu.Unlock()
	return s.pick
}

// appSoundOf serves a helper's request for the sound of pick.
func appSoundOf(hub *Hub, pick uint32) func(context.Context, *control.Stream) error {
	return func(ctx context.Context, s *control.Stream) error { return hub.ServeAppSound(ctx, s, pick) }
}

// tonePiece is a piece of 240 frames of v, at 48 kHz.
func tonePiece(v int16) []byte {
	piece := binary.LittleEndian.AppendUint32(nil, 48000)
	for range 2 * PieceFrames {
		piece = binary.LittleEndian.AppendUint16(piece, uint16(v))
	}
	return piece
}

// waitNews takes a session's news until ok wants what came.
func waitNews(t *testing.T, s *AppSound, what string, ok func(AppSoundNews) bool) AppSoundNews {
	t.Helper()
	deadline := time.After(10 * time.Second)
	for {
		select {
		case <-s.Changed():
			if n := s.Take(); ok(n) {
				return n
			}
		case <-deadline:
			t.Fatalf("timed out waiting for %s", what)
		}
	}
}

func listIs(want ...string) func(AppSoundNews) bool {
	return func(n AppSoundNews) bool {
		return n.List != nil && slices.Equal(n.List.Apps, want) && n.List.Problem == ""
	}
}

func problemIs(want string) func(AppSoundNews) bool {
	return func(n AppSoundNews) bool { return n.Problem != nil && *n.Problem == want }
}

// A share's sound opens only while the install holds a call, not while
// Relay takes keys for another device's; a newer session ends the last,
// its page told another took its place, and the call's end ends it.
func TestAShareSoundNeedsTheInstallsCall(t *testing.T) {
	hub := NewHub("v1.0.0", "", keysV, testLog(t))
	if _, err := hub.OpenAppSound(); !errors.Is(err, ErrNoCall) {
		t.Fatalf("with no call, a session opened: %v", err)
	}
	hub.SetRelay(func(Press) {})
	if _, err := hub.OpenAppSound(); !errors.Is(err, ErrNoCall) {
		t.Fatalf("with Relay taking keys for another device's call, a session opened: %v", err)
	}
	hub.SetCall(true)
	first, err := hub.OpenAppSound()
	if err != nil {
		t.Fatal(err)
	}
	second, err := hub.OpenAppSound()
	if err != nil {
		t.Fatal(err)
	}
	select {
	case <-first.Done():
	default:
		t.Fatal("a newer session left the last open")
	}
	if why := first.Why(); why != AppSoundPage {
		t.Errorf("the replaced session ended as %q", why)
	}
	// The replaced page closing leaves the newer session alone.
	first.Close()
	first.List(true)
	hub.mu.Lock()
	current := hub.share == second && !second.list
	hub.mu.Unlock()
	if !current {
		t.Error("the replaced session reached its successor")
	}
	hub.SetCall(false)
	select {
	case <-second.Done():
	default:
		t.Fatal("the call ended and its session didn't")
	}
	if why := second.Why(); why != AppSoundCall {
		t.Errorf("the session ended with its call as %q", why)
	}
	if _, err := hub.OpenAppSound(); !errors.Is(err, ErrNoCall) {
		t.Fatalf("after the call, a session opened: %v", err)
	}
}

// The state asks the helper for the list and the app only while a session
// does, which the install's call holds open, and stops asking as the
// session closes, is replaced or its call ends.
func TestTheStateAsksForAShareOnlyWhileItsSessionDoes(t *testing.T) {
	hub := NewHub("v1.0.0", "", keysV, testLog(t))
	raw := connectRaw(t, hub)
	quiet := func(st state) bool { return !st.Apps && st.App == "" }
	raw.waitState(t, "the first state", quiet)
	hub.SetCall(true)
	raw.waitState(t, "the call", func(st state) bool { return st.Call && quiet(st) })

	s, err := hub.OpenAppSound()
	if err != nil {
		t.Fatal(err)
	}
	s.List(true)
	raw.waitState(t, "the list asked for", func(st state) bool { return st.Apps && st.App == "" })
	s.Pick("Half-Life 2")
	raw.waitState(t, "the app asked for", func(st state) bool { return st.Apps && st.App == "Half-Life 2" })
	s.List(false)
	raw.waitState(t, "the list let go", func(st state) bool { return !st.Apps && st.App == "Half-Life 2" })
	// What no list could hold is no app.
	s.Pick("a\x00b")
	s.Pick("a  b")
	hub.mu.Lock()
	app := s.app
	hub.mu.Unlock()
	if app != "Half-Life 2" {
		t.Errorf("a pick of no app's name took: %q", app)
	}
	s.List(true)
	s.Close()
	raw.waitState(t, "the closed session's asking to stop", quiet)

	// A replaced session's asking goes with it, and it asks nothing after.
	old, _ := hub.OpenAppSound()
	old.Pick("Game")
	raw.waitState(t, "the old session's app", func(st state) bool { return st.App == "Game" })
	s, _ = hub.OpenAppSound()
	raw.waitState(t, "the replaced session's asking to stop", quiet)
	old.Pick("Music")
	old.List(true)
	s.List(true)
	raw.waitState(t, "the newer session's list", func(st state) bool { return st.Apps && st.App == "" })

	// The call's end stops it, and Relay taking keys asks nothing of a
	// share's.
	s.Pick("Game")
	raw.waitState(t, "the newer session's app", func(st state) bool { return st.App == "Game" })
	hub.SetCall(false)
	raw.waitState(t, "the call's end to stop the asking", func(st state) bool { return !st.Call && quiet(st) })
	hub.SetRelay(func(Press) {})
	raw.waitState(t, "Relay's keys", func(st state) bool { return st.Call && quiet(st) })
}

// The session hears the helper's list while its list is on, cut as the
// hub lists apps, and what keeps the picked app's sound from being read,
// "" again as the pick changes; with no helper, that none runs.
func TestTheSessionHearsTheHelper(t *testing.T) {
	hub := NewHub("v1.0.0", "", keysV, testLog(t))
	hub.SetCall(true)
	s, err := hub.OpenAppSound()
	if err != nil {
		t.Fatal(err)
	}
	s.List(true)
	n := waitNews(t, s, "no helper's list", func(n AppSoundNews) bool { return n.List != nil })
	if len(n.List.Apps) != 0 || n.List.Apps == nil || n.List.Problem != ErrNoHelper.Error() {
		t.Errorf("with no helper the list is %+v", *n.List)
	}
	s.Pick("Game")
	waitNews(t, s, "no helper to read the app", problemIs(ErrNoHelper.Error()))

	raw := connectRaw(t, hub)
	waitNews(t, s, "the helper's coming to clear the problem", problemIs(""))
	raw.waitState(t, "the app asked for", func(st state) bool { return st.Apps && st.App == "Game" })
	var many []string
	for i := range 40 {
		many = append(many, fmt.Sprintf("App %02d", 39-i))
	}
	many = append(many, "Bad\x00Name", " Spaced  out ")
	if err := raw.s.Send(msgApps, appsNote{Apps: many}); err != nil {
		t.Fatal(err)
	}
	n = waitNews(t, s, "the helper's list", func(n AppSoundNews) bool { return n.List != nil && len(n.List.Apps) > 0 })
	var want []string
	for i := range host.MostSoundApps {
		want = append(want, fmt.Sprintf("App %02d", i))
	}
	if !slices.Equal(n.List.Apps, want) {
		t.Errorf("the helper's list came as %q", n.List.Apps)
	}
	if err := raw.s.Send(msgAppSound, soundNote{Problem: "its stream went", Pick: pickOf(hub, s)}); err != nil {
		t.Fatal(err)
	}
	waitNews(t, s, "the helper's problem", problemIs("its stream went"))
	s.Pick("Music")
	waitNews(t, s, "another pick to start with no problem", problemIs(""))

	// With the list off, no list comes, and the hub keeps none.
	s.List(false)
	if err := raw.s.Send(msgApps, appsNote{Apps: []string{"Game"}}); err != nil {
		t.Fatal(err)
	}
	if err := raw.s.Send(msgAppSound, soundNote{Problem: "marker", Pick: pickOf(hub, s)}); err != nil {
		t.Fatal(err)
	}
	n = waitNews(t, s, "the marker", problemIs("marker"))
	if n.List != nil {
		t.Errorf("a list came with the list off: %+v", *n.List)
	}

	// The helper going is no helper to read the app, or list.
	s.List(true)
	_ = raw.s.Close()
	waitNews(t, s, "the helper's going", func(n AppSoundNews) bool {
		return n.List != nil && n.List.Problem == ErrNoHelper.Error() && n.Problem != nil && *n.Problem == ErrNoHelper.Error()
	})
}

// fakeApps stands in for the system's apps: those it lists, at once and
// until it's stopped, and each one's sound, a tone, 10 ms at a time,
// whose capture takes linger to stop. It counts what runs, and notes a
// capture that started beside another of its stream's: stream is the
// test's count of the helper's streams to the instance, which a capture
// takes as it starts.
type fakeApps struct {
	mu        sync.Mutex
	list      []string
	failFirst error
	problem   string
	tone      int16
	linger    time.Duration
	watching  int
	watches   int
	watched   int
	capturing int
	captures  []string
	captured  int
	stream    int
	running   map[int]int
	overlap   bool
}

func (f *fakeApps) watch(ctx context.Context, apps func([]string)) error {
	f.mu.Lock()
	f.watching++
	f.watches++
	list, fail := f.list, f.failFirst
	f.failFirst = nil
	f.mu.Unlock()
	defer func() {
		f.mu.Lock()
		f.watching--
		f.watched++
		f.mu.Unlock()
	}()
	if fail != nil {
		return fail
	}
	apps(list)
	<-ctx.Done()
	return nil
}

func (f *fakeApps) capture(ctx context.Context, name string, take func([]int16, int), problem func(string)) error {
	f.mu.Lock()
	stream := f.stream
	if f.running == nil {
		f.running = map[int]int{}
	}
	if f.running[stream] > 0 {
		f.overlap = true
	}
	f.running[stream]++
	f.capturing++
	f.captures = append(f.captures, name)
	f.mu.Unlock()
	defer func() {
		f.mu.Lock()
		f.running[stream]--
		f.capturing--
		f.captured++
		f.mu.Unlock()
	}()
	tick := time.NewTicker(10 * time.Millisecond)
	defer tick.Stop()
	for {
		select {
		case <-ctx.Done():
			time.Sleep(f.linger)
			return nil
		case <-tick.C:
		}
		f.mu.Lock()
		why, v := f.problem, f.tone
		f.mu.Unlock()
		problem(why)
		pcm := make([]int16, 2*480)
		for i := range pcm {
			pcm[i] = v
		}
		take(pcm, 48000)
	}
}

// read reads under the fake's lock.
func (f *fakeApps) read(fn func(f *fakeApps) bool) func() bool {
	return func() bool {
		f.mu.Lock()
		defer f.mu.Unlock()
		return fn(f)
	}
}

// appHelper is a helper for hub's control endpoint client that reads apps
// through fake.
func appHelper(t *testing.T, client control.Client, keys KeyReader, fake *fakeApps) *Helper {
	h := helperFor(t, "v1.0.0", client, keys)
	h.OpenAppSound = func(_ string, pick uint32) (*control.Stream, error) {
		return client.Open(control.Request{Op: control.OpAppSound, Pick: pick})
	}
	h.WatchApps, h.CaptureApp = fake.watch, fake.capture
	return h
}

// The helper reads nothing of an app until it's asked: no list and no
// capture for a call, nor for a session that asks for neither. Each starts
// and stops with its field, a changed app stops the last one's capture
// before the next starts, none stops the capture and closes the stream
// its sound went on, and both stop as the stream to the instance ends,
// and as the helper stops.
func TestTheHelperReadsAnAppOnlyWhileAsked(t *testing.T) {
	me, err := host.CurrentUser()
	if err != nil {
		t.Fatal(err)
	}
	hub := NewHub("v1.0.0", "", keysV, testLog(t))
	client := serve(t, hub, me)
	// A capture slow to stop would still be reading as the next started.
	fake := &fakeApps{list: []string{"Game", "Music"}, tone: -7, linger: 300 * time.Millisecond}
	h := appHelper(t, client, newFakeKeys(), fake)
	var openedMu sync.Mutex
	var opened []*control.Stream
	open := h.OpenAppSound
	h.OpenAppSound = func(name string, pick uint32) (*control.Stream, error) {
		s, err := open(name, pick)
		if err == nil {
			openedMu.Lock()
			opened = append(opened, s)
			openedMu.Unlock()
		}
		return s, err
	}
	streams := func() []*control.Stream {
		openedMu.Lock()
		defer openedMu.Unlock()
		return slices.Clone(opened)
	}
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() {
		defer close(done)
		_ = h.Run(ctx)
	}()
	t.Cleanup(func() {
		cancel()
		<-done
	})
	events, stop := hub.Watch()
	defer stop()
	waitStatus(t, events, func(s *Status) bool { return s.Helper && s.AppSound })

	hub.SetCall(true)
	s, err := hub.OpenAppSound()
	if err != nil {
		t.Fatal(err)
	}
	// Keys are watched for the call, as the helper's remote shows, and
	// nothing of an app is read for it or for the session.
	waitTrue(t, "the call to reach the helper", func() bool {
		h.mu.Lock()
		defer h.mu.Unlock()
		for r := range h.remotes {
			if r.call {
				return true
			}
		}
		return false
	})
	time.Sleep(100 * time.Millisecond)
	if fake.read(func(f *fakeApps) bool { return f.watches > 0 || len(f.captures) > 0 })() {
		t.Fatal("the helper read an app's list or sound unasked")
	}

	s.List(true)
	waitTrue(t, "the helper to list the apps", fake.read(func(f *fakeApps) bool { return f.watching == 1 }))
	waitNews(t, s, "the helper's list", listIs("Game", "Music"))
	// Off and on at once, which the helper may never hear as off, brings
	// the list again.
	s.List(false)
	s.List(true)
	waitNews(t, s, "the list again", listIs("Game", "Music"))
	s.List(false)
	waitTrue(t, "the list to stop", fake.read(func(f *fakeApps) bool { return f.watching == 0 }))

	s.Pick("Game")
	waitTrue(t, "the app's capture", fake.read(func(f *fakeApps) bool { return f.capturing == 1 }))
	select {
	case <-s.Packets():
	case <-time.After(10 * time.Second):
		t.Fatal("no sound of the app came")
	}
	s.Pick("Music")
	waitTrue(t, "the next app's capture", fake.read(func(f *fakeApps) bool {
		return f.capturing == 1 && slices.Equal(f.captures, []string{"Game", "Music"})
	}))
	select {
	case <-s.Packets():
	case <-time.After(10 * time.Second):
		t.Fatal("no sound of the next app came")
	}
	// None: the capture stops, and the stream Music's sound went on
	// closes, with no other opened in its place.
	music := streams()
	s.Pick("")
	waitTrue(t, "the capture to stop", fake.read(func(f *fakeApps) bool { return f.capturing == 0 }))
	waitTrue(t, "Music's stream to close", func() bool { return music[len(music)-1].SendFrame(tonePiece(1)) != nil })
	time.Sleep(100 * time.Millisecond)
	if n := len(streams()); n != len(music) {
		t.Fatalf("with no app picked, the helper opened %d more streams", n-len(music))
	}
	if fake.read(func(f *fakeApps) bool { return f.overlap })() {
		t.Fatal("an app's capture started beside the last one's")
	}

	// The stream to the instance ending stops both.
	s.List(true)
	s.Pick("Game")
	waitTrue(t, "both to run", fake.read(func(f *fakeApps) bool { return f.watching == 1 && f.capturing == 1 }))
	// Captures are in turn per stream to the instance: the next stream's
	// may start before the last one's capture has stopped, so the fake
	// counts an overlap within a stream alone.
	fake.mu.Lock()
	watched, captured := fake.watched, fake.captured
	fake.stream++
	fake.mu.Unlock()
	hub.mu.Lock()
	link := hub.helper
	hub.mu.Unlock()
	_ = link.stream.Close()
	waitTrue(t, "both to stop with the stream", fake.read(func(f *fakeApps) bool { return f.watched > watched && f.captured > captured }))

	// The helper comes back, is asked again, and stopping stops both.
	waitTrue(t, "both to run again", fake.read(func(f *fakeApps) bool { return f.watching == 1 && f.capturing == 1 }))
	cancel()
	<-done
	waitTrue(t, "both to stop with the helper", fake.read(func(f *fakeApps) bool { return f.watching == 0 && f.capturing == 0 }))
	if fake.read(func(f *fakeApps) bool { return f.overlap })() {
		t.Fatal("an app's capture started beside the last one's of its stream")
	}
}

// A helper that lacks any of what an app's sound takes says it reads
// none, and reads none when asked.
func TestAHelperWithoutAnAppsCaptureReadsNone(t *testing.T) {
	me, err := host.CurrentUser()
	if err != nil {
		t.Fatal(err)
	}
	hub := NewHub("v1.0.0", "", keysV, testLog(t))
	fake := &fakeApps{list: []string{"Game"}}
	h := appHelper(t, serve(t, hub, me), newFakeKeys(), fake)
	h.CaptureApp = nil
	run(t, h)
	events, stop := hub.Watch()
	defer stop()
	if st := waitStatus(t, events, func(s *Status) bool { return s.Helper && len(s.Covers) > 0 }); st.AppSound {
		t.Fatalf("a helper with no capture says it reads an app's sound: %+v", st)
	}
	hub.SetCall(true)
	waitStatus(t, events, func(*Status) bool { return true })
	for len(events) > 0 {
		<-events
	}
	s, err := hub.OpenAppSound()
	if err != nil {
		t.Fatal(err)
	}
	s.List(true)
	s.Pick("Game")
	// The helper answers each state with what it covers, which the pages
	// hear: then it has the state that asks.
	waitStatus(t, events, func(*Status) bool { return true })
	time.Sleep(200 * time.Millisecond)
	if fake.read(func(f *fakeApps) bool { return f.watches > 0 })() {
		t.Fatal("a helper with no capture listed the apps")
	}
}

// An app's sound goes on its own request while Relay's goes on the
// sound request, both at once, neither reaching the other's taker.
func TestAnAppsSoundGoesBesideTheComputers(t *testing.T) {
	me, err := host.CurrentUser()
	if err != nil {
		t.Fatal(err)
	}
	hub := NewHub("v1.0.0", "", keysV, testLog(t))
	client := serve(t, hub, me)
	fake := &fakeApps{tone: -7}
	relayed := &fakeCapture{}
	h := appHelper(t, client, newFakeKeys(), fake)
	h.OpenSound = func(string) (*control.Stream, error) { return client.Open(control.Request{Op: control.OpSound}) }
	h.Capture = relayed.capture
	run(t, h)
	hub.SetCall(true)
	got := &received{}
	hub.SetSound(got.take, got.problem)
	s, err := hub.OpenAppSound()
	if err != nil {
		t.Fatal(err)
	}
	s.Pick("Game")

	var shared [][]byte
	for len(shared) < 100 {
		select {
		case pkt := <-s.Packets():
			shared = append(shared, pkt[4:])
		case <-time.After(10 * time.Second):
			t.Fatalf("%d packets of the app's sound came", len(shared))
		}
	}
	waitTrue(t, "Relay's sound", func() bool {
		pieces, _ := got.snapshot()
		sound, _ := count(pieces)
		return sound >= 100*PieceFrames
	})
	toned := 0
	for _, p := range shared {
		for _, v := range frames(p) {
			switch v {
			case -7:
				toned++
			case 0:
			default:
				t.Fatalf("the share's sound holds %d, Relay's", v)
			}
		}
	}
	if toned == 0 {
		t.Fatal("the share's sound held none of the app's")
	}
	pieces, _ := got.snapshot()
	for _, p := range pieces {
		if slices.Contains(frames(p), -7) {
			t.Fatal("Relay's sound holds the app's")
		}
	}
}

// Each request for sound replaces only the last of its own kind: a newer
// app-sound stream closes the last app-sound stream and leaves Relay's
// open, and the reverse.
func TestEachSoundRequestReplacesOnlyItsOwn(t *testing.T) {
	hub := NewHub("v1.0.0", "", keysV, testLog(t))
	hub.SetCall(true)
	got := &received{}
	hub.SetSound(got.take, got.problem)
	s, err := hub.OpenAppSound()
	if err != nil {
		t.Fatal(err)
	}
	s.Pick("Game")
	// Each piece is told apart by its tone; what a closing stream let
	// through before it closed is passed over.
	relayed := func(want []byte) func() bool {
		return func() bool {
			pieces, _ := got.snapshot()
			return slices.ContainsFunc(pieces, func(p []byte) bool { return bytes.Equal(p, want) })
		}
	}
	shared := func(want []byte) func() bool {
		return func() bool {
			for {
				select {
				case pkt := <-s.Packets():
					if bytes.Equal(pkt[4:], want) {
						return true
					}
				default:
					return false
				}
			}
		}
	}
	reaches := func(what string, sound *control.Stream, piece []byte, arrived func([]byte) func() bool) {
		t.Helper()
		if err := sound.SendFrame(piece); err != nil {
			t.Fatalf("%s: %v", what, err)
		}
		waitTrue(t, what, arrived(piece))
	}
	closed := func(what string, sound *control.Stream) {
		t.Helper()
		waitTrue(t, what, func() bool { return sound.SendFrame(tonePiece(99)) != nil })
	}

	game := pickOf(hub, s)
	relayA := pipeTo(t, hub.ServeSound)
	appA := pipeTo(t, appSoundOf(hub, game))
	reaches("Relay's first piece", relayA, tonePiece(11), relayed)
	reaches("the share's first piece", appA, tonePiece(21), shared)
	appB := pipeTo(t, appSoundOf(hub, game))
	closed("the last app-sound stream to close", appA)
	reaches("Relay's piece after another app-sound stream", relayA, tonePiece(12), relayed)
	relayB := pipeTo(t, hub.ServeSound)
	closed("the last sound stream to close", relayA)
	reaches("the share's piece after another sound stream", appB, tonePiece(22), shared)
	reaches("Relay's piece on the newer stream", relayB, tonePiece(13), relayed)
	// Another pick closes the last app's stream, whose pieces are its
	// sound, not the next app's, and leaves Relay's alone.
	s.Pick("Music")
	closed("a pick to close the last app's stream", appB)
	reaches("Relay's piece after another pick", relayB, tonePiece(14), relayed)
	pieces, _ := got.snapshot()
	if slices.ContainsFunc(pieces, func(p []byte) bool { return bytes.Equal(p, tonePiece(21)) || bytes.Equal(p, tonePiece(22)) }) {
		t.Error("an app-sound stream's piece reached Relay")
	}
}

// A packet's place counts every well-formed piece the helper sent while an
// app is picked, 240 frames each, so a piece the session's queue had no
// room for is a gap; each holds its piece as it came. With none picked,
// nothing goes and nothing counts.
func TestPacketsCountEveryPieceTaken(t *testing.T) {
	hub := NewHub("v1.0.0", "", keysV, testLog(t))
	hub.SetCall(true)
	s, err := hub.OpenAppSound()
	if err != nil {
		t.Fatal(err)
	}
	place := func() uint32 {
		hub.mu.Lock()
		defer hub.mu.Unlock()
		return s.place
	}
	// A frame read after another means the hub is done with the one
	// before: it reads them in turn.
	sync := func(sound *control.Stream) {
		t.Helper()
		if err := sound.SendFrame([]byte("not a piece")); err != nil {
			t.Fatal(err)
		}
	}
	// With no app picked, a stream is refused, and nothing counts.
	unpicked := pipeTo(t, appSoundOf(hub, 0))
	if unpicked.SendFrame(tonePiece(1)) == nil {
		t.Fatal("with no app picked, the hub read a stream's piece")
	}
	if len(s.Packets()) != 0 || place() != 0 {
		t.Fatalf("with no app picked, %d packets went, at %d", len(s.Packets()), place())
	}

	s.Pick("Game")
	sound := pipeTo(t, appSoundOf(hub, pickOf(hub, s)))
	const sent = 100
	var pieces [][]byte
	for i := range sent {
		p := tonePiece(int16(i + 1))
		pieces = append(pieces, p)
		if err := sound.SendFrame(p); err != nil {
			t.Fatal(err)
		}
		if i == 50 {
			sync(sound)
		}
	}
	waitTrue(t, "every piece counted", func() bool { return place() == sent*PieceFrames })
	if len(s.Packets()) != soundQueue {
		t.Fatalf("%d packets waited, where the queue holds %d", len(s.Packets()), soundQueue)
	}
	for i := range soundQueue {
		pkt := <-s.Packets()
		if at := binary.LittleEndian.Uint32(pkt); at != uint32(i*PieceFrames) || !bytes.Equal(pkt[4:], pieces[i]) {
			t.Fatalf("packet %d is at %d, holding piece %v", i, at, frames(pkt[4:])[:1])
		}
	}
	last := tonePiece(1000)
	if err := sound.SendFrame(last); err != nil {
		t.Fatal(err)
	}
	select {
	case pkt := <-s.Packets():
		if at := binary.LittleEndian.Uint32(pkt); at != sent*PieceFrames || !bytes.Equal(pkt[4:], last) {
			t.Fatalf("after the gap, a packet at %d", at)
		}
	case <-time.After(10 * time.Second):
		t.Fatal("no packet after the gap")
	}
}

// The helper's apps line stays small whatever the system names: 10,000
// names of 10,000 bytes each go as a line well under what a stream takes,
// which ends a stream whole, so the list reaches the session, the stream
// stays up, and a press after it still reaches the page.
func TestTheAppsLineStaysSmall(t *testing.T) {
	me, err := host.CurrentUser()
	if err != nil {
		t.Fatal(err)
	}
	// Each name starts at another number, so they differ within the 64
	// characters a name keeps, and every list is cut to its most.
	var b strings.Builder
	for k := 0; b.Len() < 6*10000+10000; k++ {
		fmt.Fprintf(&b, "%05d<", k)
	}
	big := b.String()
	names := make([]string, 10000)
	for i := range names {
		names[i] = big[6*i : 6*i+10000]
	}
	d, err := json.Marshal(appsNote{Apps: host.SoundAppNames(names)})
	if err != nil {
		t.Fatal(err)
	}
	line, err := json.Marshal(control.Message{T: msgApps, D: d})
	// control's maxLine, past which a stream's Recv fails.
	if err != nil || len(line) >= 64<<10 {
		t.Fatalf("the apps line is %d bytes (%v)", len(line), err)
	}

	hub := NewHub("v1.0.0", "", keysV, testLog(t))
	keys := newFakeKeys()
	run(t, appHelper(t, serve(t, hub, me), keys, &fakeApps{list: names}))
	events, stop := hub.Watch()
	defer stop()
	waitStatus(t, events, func(s *Status) bool { return s.Helper && s.AppSound })
	hub.SetCall(true)
	s, err := hub.OpenAppSound()
	if err != nil {
		t.Fatal(err)
	}
	s.List(true)
	n := waitNews(t, s, "the helper's list", func(n AppSoundNews) bool { return n.List != nil && len(n.List.Apps) > 0 })
	if len(n.List.Apps) != host.MostSoundApps || !strings.HasPrefix(n.List.Apps[0], "00000<00001<") || len([]rune(n.List.Apps[0])) != 64 {
		t.Fatalf("the list came as %d names, the first %q", len(n.List.Apps), n.List.Apps[0])
	}
	keys.set(1, true)
	waitPress(t, events, Press{Action: "ptt", Down: true})
}

// cutAsSaid checks a problem the hub passed on is cut as a helper says
// one, and starts as it was said.
func cutAsSaid(t *testing.T, what, why, prefix string) {
	t.Helper()
	if n := utf8.RuneCountInString(why); n > mostProblem || !utf8.ValidString(why) ||
		strings.ContainsFunc(why, unicode.IsControl) || !strings.HasPrefix(why, prefix) {
		t.Errorf("%s came as %d characters: %.80q", what, n, why)
	}
}

// What the helper says stays under a line: a problem a megabyte long,
// listing the apps, reading one or reading the computer's sound for
// Relay, goes cut, so the stream stays up and a press after it still
// arrives, and the page and Relay hear at most 256 characters of it.
func TestAHelpersProblemStaysSmall(t *testing.T) {
	me, err := host.CurrentUser()
	if err != nil {
		t.Fatal(err)
	}
	big := strings.Repeat("é", 1<<20)
	hub := NewHub("v1.0.0", "", keysV, testLog(t))
	client := serve(t, hub, me)
	fake := &fakeApps{failFirst: errors.New("list " + big), problem: "app " + big}
	relayed := &fakeCapture{}
	relayed.set(false, "relay "+big)
	keys := newFakeKeys()
	h := appHelper(t, client, keys, fake)
	h.OpenSound = func(string) (*control.Stream, error) { return client.Open(control.Request{Op: control.OpSound}) }
	h.Capture = relayed.capture
	run(t, h)
	events, stop := hub.Watch()
	defer stop()
	waitStatus(t, events, func(s *Status) bool { return s.Helper && s.AppSound })
	hub.mu.Lock()
	link := hub.helper
	hub.mu.Unlock()

	hub.SetCall(true)
	got := &received{}
	hub.SetSound(got.take, got.problem)
	s, err := hub.OpenAppSound()
	if err != nil {
		t.Fatal(err)
	}
	s.List(true)
	n := waitNews(t, s, "the list's problem", func(n AppSoundNews) bool { return n.List != nil && n.List.Problem != "" })
	cutAsSaid(t, "the list's problem", n.List.Problem, "list é")
	s.Pick("Game")
	n = waitNews(t, s, "the app's problem", func(n AppSoundNews) bool { return n.Problem != nil && *n.Problem != "" })
	cutAsSaid(t, "the app's problem", *n.Problem, "app é")
	waitTrue(t, "Relay's problem", func() bool {
		_, problems := got.snapshot()
		return len(problems) > 0 && problems[len(problems)-1] != ""
	})
	_, problems := got.snapshot()
	cutAsSaid(t, "Relay's problem", problems[len(problems)-1], "relay é")

	hub.mu.Lock()
	same := hub.helper == link
	hub.mu.Unlock()
	if !same {
		t.Error("the helper's stream went")
	}
	keys.set(1, true)
	waitPress(t, events, Press{Action: "ptt", Down: true})
}

// The hub cuts what a helper says as the helper does, whatever it sends:
// the page and Relay hear at most 256 characters, valid, with no control
// characters.
func TestTheHubCutsAHelpersProblem(t *testing.T) {
	hub := NewHub("v1.0.0", "", keysV, testLog(t))
	hub.SetCall(true)
	got := &received{}
	hub.SetSound(got.take, got.problem)
	raw := connectRaw(t, hub)
	s, err := hub.OpenAppSound()
	if err != nil {
		t.Fatal(err)
	}
	s.List(true)
	s.Pick("Game")
	raw.waitState(t, "the app asked for", func(st state) bool { return st.App == "Game" })
	long := "\x1b[31m\n\xff\t" + strings.Repeat("x", 10<<10)
	for _, line := range []struct {
		t string
		d any
	}{
		{msgApps, appsNote{Apps: []string{"Game"}, Problem: "list" + long}},
		{msgAppSound, soundNote{Problem: "app" + long, Pick: pickOf(hub, s)}},
		{msgSound, soundNote{Problem: "relay" + long}},
	} {
		if err := raw.s.Send(line.t, line.d); err != nil {
			t.Fatal(err)
		}
	}
	// The list and the problem may come in one news.
	var list, app string
	for deadline := time.After(10 * time.Second); !strings.HasPrefix(list, "list") || !strings.HasPrefix(app, "app"); {
		select {
		case <-s.Changed():
			n := s.Take()
			if n.List != nil {
				list = n.List.Problem
			}
			if n.Problem != nil {
				app = *n.Problem
			}
		case <-deadline:
			t.Fatalf("the problems came as %.40q and %.40q", list, app)
		}
	}
	cutAsSaid(t, "the list's problem", list, "list ")
	cutAsSaid(t, "the app's problem", app, "app ")
	waitTrue(t, "Relay's problem", func() bool {
		_, problems := got.snapshot()
		return len(problems) > 0 && problems[len(problems)-1] != ""
	})
	_, problems := got.snapshot()
	cutAsSaid(t, "Relay's problem", problems[len(problems)-1], "relay ")
}

// No app's name reaches the log, the service's or the helper's: not a
// list, not a pick, not a problem naming it, from the list or the
// capture. Relay's problem, which the hub logs as it's said, shows the log
// is read.
func TestNoAppsNameReachesTheLog(t *testing.T) {
	me, err := host.CurrentUser()
	if err != nil {
		t.Fatal(err)
	}
	const name = "Zebra-Unmistakable-7f3a"
	log, err := xlog.New(filepath.Join(t.TempDir(), "logs"), "debug")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { log.Close() })
	hub := NewHub("v1.0.0", "", keysV, log)
	client := serveLogged(t, hub, me, log)
	fake := &fakeApps{list: []string{name}, failFirst: errors.New(name + " hid its streams"), problem: name + " went quiet"}
	relayed := &fakeCapture{}
	relayed.set(false, "relay-marker-problem")
	var helperMu sync.Mutex
	var helperLog strings.Builder
	h := appHelper(t, client, newFakeKeys(), fake)
	h.OpenSound = func(string) (*control.Stream, error) { return client.Open(control.Request{Op: control.OpSound}) }
	h.Capture = relayed.capture
	h.Logf = func(format string, args ...any) {
		helperMu.Lock()
		fmt.Fprintf(&helperLog, format+"\n", args...)
		helperMu.Unlock()
	}
	run(t, h)

	hub.SetCall(true)
	got := &received{}
	hub.SetSound(got.take, got.problem)
	s, err := hub.OpenAppSound()
	if err != nil {
		t.Fatal(err)
	}
	s.List(true)
	waitNews(t, s, "the list's problem", func(n AppSoundNews) bool { return n.List != nil && n.List.Problem == name+" hid its streams" })
	waitNews(t, s, "the list", listIs(name))
	s.Pick(name)
	waitNews(t, s, "the capture's problem", problemIs(name+" went quiet"))
	waitTrue(t, "Relay's problem", func() bool {
		_, problems := got.snapshot()
		return slices.Contains(problems, "relay-marker-problem")
	})

	logs, err := log.Newest(1 << 20)
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Contains(logs, []byte("relay-marker-problem")) {
		t.Fatalf("the log holds none of Relay's problem, so it isn't read:\n%s", logs)
	}
	if bytes.Contains(logs, []byte(name)) {
		t.Errorf("the service's log holds an app's name:\n%s", logs)
	}
	helperMu.Lock()
	defer helperMu.Unlock()
	if strings.Contains(helperLog.String(), name) {
		t.Errorf("the helper's log holds an app's name:\n%s", helperLog.String())
	}
}

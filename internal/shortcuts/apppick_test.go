package shortcuts

import (
	"bytes"
	"context"
	"encoding/json"
	"net"
	"slices"
	"sync"
	"testing"
	"time"

	"github.com/Data-Corruption/dens.chat/internal/control"
	"github.com/Data-Corruption/dens.chat/internal/types"
)

// A stream for a pick the session has moved past is refused, though it
// opened after the pick, as one the helper opened for the app before can:
// closed with nothing of it read. So is one for a pick of the app before,
// numbered anew, and one for the last session's pick, while the current
// pick's feeds the page.
func TestAStalePicksStreamFeedsNothing(t *testing.T) {
	hub := NewHub("v1.0.0", "", keysV, testLog(t))
	hub.SetCall(true)
	s, err := hub.OpenAppSound()
	if err != nil {
		t.Fatal(err)
	}
	s.Pick("Game")
	game := pickOf(hub, s)
	s.Pick("Music")
	music := pickOf(hub, s)
	if game == 0 || music == game {
		t.Fatalf("the picks are numbered %d and %d", game, music)
	}
	refused := func(what string, pick uint32) {
		t.Helper()
		if pipeTo(t, appSoundOf(hub, pick)).SendFrame(tonePiece(5)) == nil {
			t.Errorf("the hub read a piece of %s", what)
		}
	}
	refused("a stream for the pick before", game)
	current := pipeTo(t, appSoundOf(hub, music))
	if err := current.SendFrame(tonePiece(7)); err != nil {
		t.Fatal(err)
	}
	select {
	case pkt := <-s.Packets():
		if !bytes.Equal(pkt[4:], tonePiece(7)) {
			t.Fatalf("the first packet holds %d, not the current pick's piece", frames(pkt[4:])[0])
		}
	case <-time.After(10 * time.Second):
		t.Fatal("the current pick's piece never came")
	}

	s.Pick("Game")
	refused("a stream for the app's pick before", game)
	again := pickOf(hub, s)
	next, err := hub.OpenAppSound()
	if err != nil {
		t.Fatal(err)
	}
	refused("a stream for the last session's pick", again)
	next.Pick("Game")
	refused("a stream for the last session's pick of the app", again)
	if pickOf(hub, next) == again {
		t.Error("a new session's pick of the app the last one read has its number")
	}
	if len(s.Packets())+len(next.Packets()) != 0 {
		t.Error("a refused stream's piece reached a session")
	}
}

// What the helper says of a pick the session has moved past isn't told:
// the next pick's reader starts with nothing to say, so a problem told for
// it would stay. A line of the current pick is, and its end.
func TestALineOfAPickBeforeIsntTold(t *testing.T) {
	hub := NewHub("v1.0.0", "", keysV, testLog(t))
	hub.SetCall(true)
	raw := connectRaw(t, hub)
	s, err := hub.OpenAppSound()
	if err != nil {
		t.Fatal(err)
	}
	s.List(true)
	s.Pick("Game")
	game := pickOf(hub, s)
	raw.waitState(t, "Game asked for", func(st state) bool { return st.App == "Game" && st.Pick == game })
	s.Pick("Music")
	music := pickOf(hub, s)
	raw.waitState(t, "Music asked for", func(st state) bool { return st.App == "Music" && st.Pick == music })
	// What the session heard as the helper connected goes.
	select {
	case <-s.Changed():
	default:
	}
	s.Take()

	// An apps line after it marks where the hub has read to; news before
	// the mark that tells a problem tells the late line's.
	untold := func(what string, n soundNote, mark string) {
		t.Helper()
		if err := raw.s.Send(msgAppSound, n); err != nil {
			t.Fatal(err)
		}
		if err := raw.s.Send(msgApps, appsNote{Apps: []string{mark}}); err != nil {
			t.Fatal(err)
		}
		deadline := time.After(10 * time.Second)
		for {
			select {
			case <-s.Changed():
				n := s.Take()
				if n.Problem != nil {
					t.Errorf("%s was told: %q", what, *n.Problem)
				}
				if n.List != nil && slices.Equal(n.List.Apps, []string{mark}) {
					return
				}
			case <-deadline:
				t.Fatalf("timed out waiting for the mark after %s", what)
			}
		}
	}
	untold("a late line of Game's pick", soundNote{Problem: "Game went quiet", Pick: game}, "Mark 1")
	untold("a line of no pick", soundNote{Problem: "no pick"}, "Mark 2")
	if err := raw.s.Send(msgAppSound, soundNote{Problem: "Music went quiet", Pick: music}); err != nil {
		t.Fatal(err)
	}
	waitNews(t, s, "Music's problem", problemIs("Music went quiet"))
	if err := raw.s.Send(msgAppSound, soundNote{Problem: "", Pick: music}); err != nil {
		t.Fatal(err)
	}
	waitNews(t, s, "Music's problem gone", problemIs(""))
}

// firstPacket waits for a session's first packet since its last pick, and
// says how long it took past since.
func firstPacket(t *testing.T, s *AppSound, since time.Time) time.Duration {
	t.Helper()
	select {
	case <-s.Packets():
		return time.Since(since)
	case <-time.After(10 * time.Second):
		t.Fatal("no sound came")
		return 0
	}
}

// pipedHelper is a helper of hub's reading apps through fake, whose
// streams are pipes inside the test, as the Flatpak's are inside its
// service: the hub's writer waits on each state until the helper reads it.
func pipedHelper(t *testing.T, hub *Hub, fake *fakeApps) *Helper {
	ctx, cancel := context.WithCancel(context.Background())
	var wg sync.WaitGroup
	t.Cleanup(func() {
		cancel()
		wg.Wait()
	})
	on := func(serve func(context.Context, *control.Stream) error) *control.Stream {
		mine, hubs := net.Pipe()
		wg.Add(1)
		go func() {
			defer wg.Done()
			_ = serve(ctx, control.NewStream(hubs))
		}()
		return control.NewStream(mine)
	}
	return &Helper{
		Version:      "v1.0.0",
		Instances:    func() ([]string, error) { return []string{"main"}, nil },
		Open:         func(string) (*control.Stream, error) { return on(hub.Serve), nil },
		OpenAppSound: func(_ string, pick uint32) (*control.Stream, error) { return on(appSoundOf(hub, pick)), nil },
		WatchApps:    fake.watch,
		CaptureApp:   fake.capture,
		Keys:         newFakeKeys(),
		Logf:         t.Logf,
	}
}

// A pick has the helper read anew, even of the app it reads: a new
// session's first pick of the app the last one read, or a pick back to
// the app before, each in one state with the state before, which named
// the app too. The pick closed the request the sound went on, and a
// reader kept would wait its second to open it again; the sound comes at
// once instead.
func TestAPickAgainReadsAtOnce(t *testing.T) {
	hub := NewHub("v1.0.0", "", keysV, testLog(t))
	fake := &fakeApps{tone: -7}
	h := pipedHelper(t, hub, fake)
	run(t, h)
	events, stop := hub.Watch()
	waitStatus(t, events, func(s *Status) bool { return s.Helper && s.AppSound })
	stop()
	hub.mu.Lock()
	link := hub.helper
	hub.mu.Unlock()
	// stall holds the states: the helper waits to answer one, and the
	// hub's writer waits for it to read the next, taken before the picks
	// that follow, so the state those picks wake comes as one. A writer
	// that has taken its wake takes the state at once.
	stall := func() (resume func()) {
		h.sourceMu.Lock()
		taken := func() bool { return len(link.wake) == 0 }
		hub.SetKeys(keysV)
		waitTrue(t, "the writer to take a state", taken)
		hub.SetKeys(keysV)
		waitTrue(t, "the writer to take the next", taken)
		time.Sleep(50 * time.Millisecond)
		return h.sourceMu.Unlock
	}

	hub.SetCall(true)
	s, err := hub.OpenAppSound()
	if err != nil {
		t.Fatal(err)
	}
	s.Pick("Game")
	firstPacket(t, s, time.Now())
	const soon = 300 * time.Millisecond
	for round := range 2 {
		resume := stall()
		next, err := hub.OpenAppSound()
		if err != nil {
			t.Fatal(err)
		}
		next.Pick("Game")
		resume()
		if d := firstPacket(t, next, time.Now()); d > soon {
			t.Errorf("round %d: a new session's pick of the app read before sounded after %v", round, d)
		}
		s = next
		resume = stall()
		s.Pick("Music")
		s.Pick("Game")
		resume()
		if d := firstPacket(t, s, time.Now()); d > soon {
			t.Errorf("round %d: a pick back to the app before sounded after %v", round, d)
		}
	}
	if fake.read(func(f *fakeApps) bool { return f.overlap })() {
		t.Error("an app's capture started beside the last one's")
	}
}

// fakeService is the service's side of a helper's streams over pipes,
// which the test speaks itself: it sends the states, reads what the
// helper sends and passes over it, and keeps the pick of each app-sound
// request the helper opens.
type fakeService struct {
	streams chan *control.Stream
	opens   chan uint32
	wg      sync.WaitGroup
}

// helperOn is a helper of the instance fakeService plays, reading apps
// through fake.
func helperOn(t *testing.T, fake *fakeApps) (*Helper, *fakeService) {
	svc := &fakeService{streams: make(chan *control.Stream, 16), opens: make(chan uint32, 64)}
	t.Cleanup(svc.wg.Wait)
	// Each pipe holds its writer until the other end reads, so the
	// service's side reads all the helper sends.
	h := &Helper{
		Version:   "v1.0.0",
		Instances: func() ([]string, error) { return []string{"main"}, nil },
		Open: func(string) (*control.Stream, error) {
			mine, theirs := net.Pipe()
			s := control.NewStream(theirs)
			svc.wg.Add(1)
			go func() {
				defer svc.wg.Done()
				defer s.Close()
				for {
					if _, err := s.Recv(); err != nil {
						return
					}
				}
			}()
			svc.streams <- s
			return control.NewStream(mine), nil
		},
		OpenAppSound: func(_ string, pick uint32) (*control.Stream, error) {
			mine, theirs := net.Pipe()
			s := control.NewStream(theirs)
			svc.wg.Add(1)
			go func() {
				defer svc.wg.Done()
				defer s.Close()
				for {
					if _, err := s.RecvFrame(soundIdle); err != nil {
						return
					}
				}
			}()
			svc.opens <- pick
			return control.NewStream(mine), nil
		},
		WatchApps:  fake.watch,
		CaptureApp: fake.capture,
		Keys:       newFakeKeys(),
		Logf:       t.Logf,
	}
	return h, svc
}

// stream is the helper's stream, once it's opened.
func (svc *fakeService) stream(t *testing.T) *control.Stream {
	t.Helper()
	select {
	case s := <-svc.streams:
		return s
	case <-time.After(10 * time.Second):
		t.Fatal("the helper opened no stream")
		return nil
	}
}

// waitOpen waits for the helper to open a request for the sound of pick,
// passing over the rest.
func (svc *fakeService) waitOpen(t *testing.T, pick uint32) {
	t.Helper()
	deadline := time.After(10 * time.Second)
	for {
		select {
		case p := <-svc.opens:
			if p == pick {
				return
			}
		case <-deadline:
			t.Fatalf("the helper opened no request for pick %d", pick)
		}
	}
}

func sendState(t *testing.T, s *control.Stream, st any) {
	t.Helper()
	if err := s.Send(msgState, st); err != nil {
		t.Fatal(err)
	}
}

// The helper reads the app a state names for the pick that named it, and
// reads anew as another pick names it, stopping the last pick's capture
// first and opening a request for the next.
func TestTheHelperReadsEachPickAnew(t *testing.T) {
	fake := &fakeApps{tone: -7, linger: 100 * time.Millisecond}
	h, svc := helperOn(t, fake)
	run(t, h)
	main := svc.stream(t)
	keys := map[string]types.VoiceKey{}
	sendState(t, main, state{Keys: keys, Call: true, App: "Game", Pick: 1})
	svc.waitOpen(t, 1)
	sendState(t, main, state{Keys: keys, Call: true, App: "Game", Pick: 2})
	svc.waitOpen(t, 2)
	waitTrue(t, "the next pick's capture", fake.read(func(f *fakeApps) bool {
		return f.capturing == 1 && slices.Equal(f.captures, []string{"Game", "Game"})
	}))
	if fake.read(func(f *fakeApps) bool { return f.overlap })() {
		t.Error("a pick's capture started beside the last one's")
	}
}

// A state the helper can't read asks for no list and no app: what it read
// before may be what the service has let go.
func TestAStateTheHelperCantReadStopsTheApp(t *testing.T) {
	fake := &fakeApps{list: []string{"Game"}, tone: -7}
	h, svc := helperOn(t, fake)
	run(t, h)
	main := svc.stream(t)
	sendState(t, main, state{Keys: map[string]types.VoiceKey{}, Call: true, Apps: true, App: "Game", Pick: 1})
	svc.waitOpen(t, 1)
	waitTrue(t, "the list and the capture", fake.read(func(f *fakeApps) bool { return f.watching == 1 && f.capturing == 1 }))
	sendState(t, main, json.RawMessage(`{"keys":5,"call":true,"apps":true,"app":"Game","pick":1}`))
	waitTrue(t, "the list and the capture to stop", fake.read(func(f *fakeApps) bool { return f.watching == 0 && f.capturing == 0 }))
}

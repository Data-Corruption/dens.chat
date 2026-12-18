package client

import (
	"bytes"
	"context"
	"encoding/binary"
	"encoding/json"
	"fmt"
	"net"
	"net/http"
	"net/http/httptest"
	"slices"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/Data-Corruption/dens.chat/internal/app"
	"github.com/Data-Corruption/dens.chat/internal/build"
	"github.com/Data-Corruption/dens.chat/internal/control"
	"github.com/Data-Corruption/dens.chat/internal/platform/database/clientsessions"
	"github.com/Data-Corruption/dens.chat/internal/platform/http/guard"
	"github.com/Data-Corruption/dens.chat/internal/shortcuts"

	"github.com/coder/websocket"
	"github.com/go-chi/chi/v5"
)

// shareRig is the client router over an install with a paired browser, on
// a server whose requests' context stop ends, as the service's stopping
// does.
type shareRig struct {
	hub    *shortcuts.Hub
	url    string
	origin string
	cookie string
	stop   context.CancelFunc
}

func newShareRig(t *testing.T) *shareRig {
	t.Helper()
	db, _, log := installOf(t)
	a := app.New(build.BuildInfo{Name: "dens", Version: "v1.22.0"})
	a.DB, a.Log = db, log
	a.Shortcuts = shortcuts.NewHub("v1.22.0", "", nil, log)
	base, stop := context.WithCancel(context.Background())
	srv := httptest.NewUnstartedServer(nil)
	srv.Config.BaseContext = func(net.Listener) context.Context { return base }
	port := srv.Listener.Addr().(*net.TCPAddr).Port
	a.Instance.ClientPort = port
	rt := &router{a: a, cookieName: "dens_session_" + strconv.Itoa(port), pageOrigin: guard.PageOrigin(port)}
	r := chi.NewRouter()
	rt.routes(r)
	srv.Config.Handler = r
	srv.Start()
	t.Cleanup(func() {
		stop()
		srv.Close()
	})
	const token = "a-paired-browser"
	if err := clientsessions.Create(context.Background(), db, hashToken(token), time.Now()); err != nil {
		t.Fatal(err)
	}
	host := "127.0.0.1:" + strconv.Itoa(port)
	return &shareRig{hub: a.Shortcuts, url: "ws://" + host + shareSoundPath, origin: "http://" + host,
		cookie: rt.cookieName + "=" + token, stop: stop}
}

// pageMsg is a message the page's socket read, or how it ended.
type pageMsg struct {
	kind websocket.MessageType
	data []byte
	err  error
}

// sharePage is a page's socket, read as it comes.
type sharePage struct {
	c    *websocket.Conn
	msgs chan pageMsg
}

// dial opens the socket as a page does, from origin, none for "", with
// the session's cookie.
func (rig *shareRig) dial(t *testing.T, origin string, cookie bool) (*sharePage, *http.Response, error) {
	t.Helper()
	header := http.Header{}
	if origin != "" {
		header.Set("Origin", origin)
	}
	if cookie {
		header.Set("Cookie", rig.cookie)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	c, resp, err := websocket.Dial(ctx, rig.url, &websocket.DialOptions{HTTPHeader: header})
	if err != nil {
		return nil, resp, err
	}
	p := &sharePage{c: c, msgs: make(chan pageMsg, 4096)}
	go func() {
		for {
			kind, data, err := c.Read(context.Background())
			p.msgs <- pageMsg{kind, data, err}
			if err != nil {
				return
			}
		}
	}()
	t.Cleanup(func() { c.CloseNow() })
	return p, resp, nil
}

func (rig *shareRig) open(t *testing.T) *sharePage {
	t.Helper()
	p, _, err := rig.dial(t, rig.origin, true)
	if err != nil {
		t.Fatal(err)
	}
	return p
}

func (p *sharePage) send(t *testing.T, text string) {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if err := p.c.Write(ctx, websocket.MessageText, []byte(text)); err != nil {
		t.Fatal(err)
	}
}

func (p *sharePage) next(t *testing.T) pageMsg {
	t.Helper()
	select {
	case m := <-p.msgs:
		return m
	case <-time.After(10 * time.Second):
		t.Fatal("the page's socket went quiet")
		return pageMsg{}
	}
}

// waitText reads past the sound to a text frame equal to want.
func (p *sharePage) waitText(t *testing.T, want string) {
	t.Helper()
	var wantV any
	if err := json.Unmarshal([]byte(want), &wantV); err != nil {
		t.Fatal(err)
	}
	for {
		m := p.next(t)
		if m.err != nil {
			t.Fatalf("the socket ended waiting for %s: %v", want, m.err)
		}
		var got any
		if m.kind == websocket.MessageText && json.Unmarshal(m.data, &got) == nil && fmt.Sprint(got) == fmt.Sprint(wantV) {
			return
		}
	}
}

// waitEnded reads to the frame that says why the socket ends, and its
// closing.
func (p *sharePage) waitEnded(t *testing.T, why string) {
	t.Helper()
	p.waitText(t, string(soundEndedFrame(why)))
	if m := p.next(t); websocket.CloseStatus(m.err) != websocket.StatusNormalClosure {
		t.Fatalf("after it ended, the socket read %q, %v", m.data, m.err)
	}
}

// packets reads the sound's packets, past the text, until n have come.
func (p *sharePage) packets(t *testing.T, n int) [][]byte {
	t.Helper()
	var out [][]byte
	for len(out) < n {
		m := p.next(t)
		if m.err != nil {
			t.Fatalf("the socket ended after %d packets: %v", len(out), m.err)
		}
		if m.kind != websocket.MessageBinary {
			continue
		}
		for msg := m.data; len(msg) > 0; {
			size := binary.LittleEndian.Uint32(msg)
			out = append(out, msg[4:4+size])
			msg = msg[4+size:]
		}
	}
	return out
}

// shareHelper is the shortcut helper as the hub hears it, over pipes as
// the Flatpak's is: it keeps the states it's sent, and lists and sends
// what the test says.
type shareHelper struct {
	s      *control.Stream
	mu     sync.Mutex
	states []helperState
}

type helperState struct {
	Call bool   `json:"call"`
	Apps bool   `json:"apps"`
	App  string `json:"app"`
	Pick uint32 `json:"pick"`
}

func connectShareHelper(t *testing.T, hub *shortcuts.Hub) *shareHelper {
	t.Helper()
	mine, hubs := net.Pipe()
	ctx, cancel := context.WithCancel(context.Background())
	served, read := make(chan struct{}), make(chan struct{})
	go func() {
		defer close(served)
		_ = hub.Serve(ctx, control.NewStream(hubs))
	}()
	h := &shareHelper{s: control.NewStream(mine)}
	go func() {
		defer close(read)
		for {
			m, err := h.s.Recv()
			if err != nil {
				return
			}
			var st helperState
			if m.T == "state" && json.Unmarshal(m.D, &st) == nil {
				h.mu.Lock()
				h.states = append(h.states, st)
				h.mu.Unlock()
			}
		}
	}()
	if err := h.s.Send("source", map[string]any{"covers": []string{}, "appSound": true}); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		cancel()
		_ = h.s.Close()
		<-served
		<-read
	})
	return h
}

// waitState waits for the newest state to be what ok wants.
func (h *shareHelper) waitState(t *testing.T, what string, ok func(helperState) bool) {
	t.Helper()
	for end := time.Now().Add(10 * time.Second); ; time.Sleep(5 * time.Millisecond) {
		h.mu.Lock()
		done := len(h.states) > 0 && ok(h.states[len(h.states)-1])
		h.mu.Unlock()
		if done {
			return
		}
		if time.Now().After(end) {
			t.Fatalf("timed out waiting for %s", what)
		}
	}
}

// asked says whether any state named app.
func (h *shareHelper) asked(app string) bool {
	h.mu.Lock()
	defer h.mu.Unlock()
	return slices.ContainsFunc(h.states, func(st helperState) bool { return st.App == app })
}

// pick is the pick the newest state numbered.
func (h *shareHelper) pick() uint32 {
	h.mu.Lock()
	defer h.mu.Unlock()
	if len(h.states) == 0 {
		return 0
	}
	return h.states[len(h.states)-1].Pick
}

func (h *shareHelper) list(t *testing.T, apps ...string) {
	t.Helper()
	if err := h.s.Send("apps", map[string]any{"apps": apps}); err != nil {
		t.Fatal(err)
	}
}

// soundStream opens the helper's request for the sound of a pick.
func (h *shareHelper) soundStream(t *testing.T, hub *shortcuts.Hub, pick uint32) *control.Stream {
	t.Helper()
	mine, hubs := net.Pipe()
	done := make(chan struct{})
	go func() {
		defer close(done)
		_ = hub.ServeAppSound(context.Background(), control.NewStream(hubs), pick)
	}()
	s := control.NewStream(mine)
	t.Cleanup(func() {
		_ = s.Close()
		<-done
	})
	return s
}

// waitClosed waits for the hub to have closed a sound stream: a frame
// sent on it fails.
func waitClosed(t *testing.T, what string, s *control.Stream) {
	t.Helper()
	for end := time.Now().Add(10 * time.Second); s.SendFrame(piece(0)) == nil; time.Sleep(5 * time.Millisecond) {
		if time.Now().After(end) {
			t.Fatalf("timed out waiting for %s", what)
		}
	}
}

// piece is a helper's piece of 240 frames, each frame's sides n and the
// frame's place.
func piece(n byte) []byte {
	p := binary.LittleEndian.AppendUint32(nil, 48000)
	for i := range 240 {
		p = append(p, n, byte(i), n, byte(i))
	}
	return p
}

// A page that shares, during a call, gets the apps playing as the
// helper's list changes while its list is on, and the app it picks as the
// helper sends it: packets at places 240 frames apart, each holding the
// helper's piece as it came. None stops them, closing the stream they
// came on and refusing one opened late for the pick before, and the
// socket closing stops the helper's reading.
func TestAPageGetsItsSharesSound(t *testing.T) {
	rig := newShareRig(t)
	helper := connectShareHelper(t, rig.hub)
	rig.hub.SetCall(true)
	page := rig.open(t)

	page.send(t, `{"t":"list","on":true}`)
	helper.waitState(t, "the list asked for", func(st helperState) bool { return st.Apps })
	helper.list(t, "Game", "Music")
	page.waitText(t, `{"t":"apps","apps":["Game","Music"]}`)
	helper.list(t, "Game")
	page.waitText(t, `{"t":"apps","apps":["Game"]}`)

	page.send(t, `{"t":"pick","app":"Game"}`)
	helper.waitState(t, "the app asked for", func(st helperState) bool { return st.App == "Game" && st.Pick != 0 })
	game := helper.pick()
	sound := helper.soundStream(t, rig.hub, game)
	var sent [][]byte
	for i := range 10 {
		p := piece(byte(i + 1))
		sent = append(sent, p)
		if err := sound.SendFrame(p); err != nil {
			t.Fatal(err)
		}
	}
	for i, pkt := range page.packets(t, len(sent)) {
		if at := binary.LittleEndian.Uint32(pkt); at != uint32(240*i) || !bytes.Equal(pkt[4:], sent[i]) {
			t.Fatalf("packet %d is at %d, %d bytes, not the helper's piece", i, at, len(pkt)-4)
		}
	}

	// None: the hub closes the stream the sound came on, and refuses one
	// opened late for Game's pick, so after a mark the page gets no sound.
	page.send(t, `{"t":"pick","app":""}`)
	helper.waitState(t, "no app asked for", func(st helperState) bool { return st.Apps && st.App == "" })
	waitClosed(t, "the app's stream to close", sound)
	if helper.soundStream(t, rig.hub, game).SendFrame(piece(100)) == nil {
		t.Error("with no app picked, the hub read a stream for the pick before")
	}
	time.Sleep(100 * time.Millisecond)
	for len(page.msgs) > 0 {
		<-page.msgs
	}
	helper.list(t, "Mark")
	page.waitText(t, `{"t":"apps","apps":["Mark"]}`)
	time.Sleep(100 * time.Millisecond)
	for len(page.msgs) > 0 {
		if m := <-page.msgs; m.kind == websocket.MessageBinary {
			t.Fatal("sound came with no app picked")
		}
	}

	page.send(t, `{"t":"pick","app":"Game"}`)
	helper.waitState(t, "the app asked for again", func(st helperState) bool { return st.Apps && st.App == "Game" })
	if err := page.c.Close(websocket.StatusNormalClosure, ""); err != nil {
		t.Fatal(err)
	}
	helper.waitState(t, "the closed socket to stop the helper", func(st helperState) bool { return st.Call && !st.Apps && st.App == "" })
}

// The page hears what keeps the app it picked from being read: no helper
// to read it, nothing once one comes, what the helper says, and nothing
// again as it picks another.
func TestASharesPageHearsWhatKeepsItsAppUnread(t *testing.T) {
	rig := newShareRig(t)
	rig.hub.SetCall(true)
	page := rig.open(t)
	page.send(t, `{"t":"pick","app":"Game"}`)
	page.waitText(t, string(problemFrame(shortcuts.ErrNoHelper.Error())))
	helper := connectShareHelper(t, rig.hub)
	page.waitText(t, string(problemFrame("")))
	helper.waitState(t, "the app asked for", func(st helperState) bool { return st.App == "Game" && st.Pick != 0 })
	if err := helper.s.Send("appsound", map[string]any{"problem": "its stream went", "pick": helper.pick()}); err != nil {
		t.Fatal(err)
	}
	page.waitText(t, string(problemFrame("its stream went")))
	page.send(t, `{"t":"pick","app":"Music"}`)
	page.waitText(t, string(problemFrame("")))
}

// With no call the socket says so and closes, and it does as the call
// ends; another page's socket takes its place, and the service stopping
// ends it too, each said.
func TestASharesSoundEndsWithTheCall(t *testing.T) {
	rig := newShareRig(t)
	rig.open(t).waitEnded(t, soundEndedCall)

	// Relay taking keys for another device's call is no call here.
	rig.hub.SetRelay(func(shortcuts.Press) {})
	rig.open(t).waitEnded(t, soundEndedCall)

	rig.hub.SetCall(true)
	page := rig.open(t)
	// With no helper, the list says so, which also shows the socket is up.
	noHelper := string(appsFrame(nil, shortcuts.ErrNoHelper.Error()))
	page.send(t, `{"t":"list","on":true}`)
	page.waitText(t, noHelper)
	rig.hub.SetCall(false)
	page.waitEnded(t, soundEndedCall)

	rig.hub.SetCall(true)
	first := rig.open(t)
	first.send(t, `{"t":"list","on":true}`)
	first.waitText(t, noHelper)
	second := rig.open(t)
	first.waitEnded(t, soundEndedPage)
	second.send(t, `{"t":"list","on":true}`)
	second.waitText(t, noHelper)
	rig.stop()
	second.waitEnded(t, soundEndedClosing)
}

// What the page sends that isn't a list or a pick, and a frame too long,
// past what the socket library reads by default, are passed over, and the
// socket stays up for what comes after.
func TestASharesSoundPassesOverWhatIsntAFrame(t *testing.T) {
	rig := newShareRig(t)
	helper := connectShareHelper(t, rig.hub)
	rig.hub.SetCall(true)
	page := rig.open(t)

	page.send(t, "not a frame")
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if err := page.c.Write(ctx, websocket.MessageBinary, []byte(`{"t":"pick","app":"Binary"}`)); err != nil {
		t.Fatal(err)
	}
	// A pick that would read as one if its first 1025 bytes were taken.
	page.send(t, `{"t":"pick","app":"Long"}`+strings.Repeat(" ", 100<<10))
	page.send(t, `{"t":"pick","app":"Bad  Name"}`)
	page.send(t, `{"t":"apps","apps":["Game"]}`)
	page.send(t, `{"t":"list","on":true}`)
	helper.waitState(t, "the list after what's passed over", func(st helperState) bool { return st.Apps })
	page.send(t, `{"t":"pick","app":"After"}`)
	helper.waitState(t, "a pick after what's passed over", func(st helperState) bool { return st.App == "After" })
	for _, app := range []string{"Binary", "Long", "Bad  Name"} {
		if helper.asked(app) {
			t.Errorf("a frame that isn't one picked %q", app)
		}
	}
	for len(page.msgs) > 0 {
		if m := <-page.msgs; m.err != nil {
			t.Fatalf("the socket ended: %v", m.err)
		}
	}
}

// The socket takes the page's frames at their rate, a burst of 20, then
// 10 a second. The test sends a few hundred picks over a second, each of
// another app so each the session takes numbers a pick, and counts them
// by the state's pick, with room for the clock.
func TestASharesSoundTakesFramesAtItsRate(t *testing.T) {
	rig := newShareRig(t)
	helper := connectShareHelper(t, rig.hub)
	rig.hub.SetCall(true)
	page := rig.open(t)
	began := time.Now()
	page.send(t, `{"t":"pick","app":"Start"}`)
	helper.waitState(t, "the first pick", func(st helperState) bool { return st.App == "Start" && st.Pick != 0 })
	first := helper.pick()

	const flood = 300
	start := time.Now()
	for i := range flood {
		page.send(t, fmt.Sprintf(`{"t":"pick","app":"Flood %03d"}`, i))
		time.Sleep(3 * time.Millisecond)
	}
	end := time.Now()
	// The count settles once the socket has read the flood, however late:
	// when it last moved bounds the time the rate had.
	took, moved := helper.pick()-first, time.Now()
	for still := time.Now(); time.Since(still) < 300*time.Millisecond; time.Sleep(5 * time.Millisecond) {
		if now := helper.pick() - first; now != took {
			took, moved, still = now, time.Now(), time.Now()
		}
	}
	// Start took one of the burst of 20; each 100 ms from then brings
	// another, which the flood's next frame takes.
	least := 19 + int(10*end.Sub(start).Seconds()) - 2
	most := 19 + int(10*moved.Sub(began).Seconds()) + 1
	if int(took) < least || int(took) > most {
		t.Errorf("of %d picks over %v, the session took %d, where the rate takes %d to %d", flood, end.Sub(start).Round(time.Millisecond), took, least, most)
	}
}

// The socket answers the page's own origin alone, with its session: a page
// of another site can't open it, nor a browser that isn't paired. A
// browser names the page's origin on every upgrade; a client that names
// none, as no browser does, passes the Origin check, which checks only an
// Origin sent, and still needs the session.
func TestASharesSoundAnswersOnlyThePage(t *testing.T) {
	rig := newShareRig(t)
	rig.hub.SetCall(true)
	for _, c := range []struct {
		name   string
		origin string
		cookie bool
		status int
	}{
		{"another site", "http://dens.example", true, http.StatusForbidden},
		{"another port", "http://127.0.0.1:1", true, http.StatusForbidden},
		{"no session", rig.origin, false, http.StatusUnauthorized},
		{"no origin and no session", "", false, http.StatusUnauthorized},
	} {
		_, resp, err := rig.dial(t, c.origin, c.cookie)
		if err == nil || resp == nil || resp.StatusCode != c.status {
			code := 0
			if resp != nil {
				code = resp.StatusCode
			}
			t.Errorf("%s: dialed with %v, status %d, want %d", c.name, err, code, c.status)
		}
	}
	// None of them opened a session: the page's own still opens one, and
	// nothing ended it.
	page := rig.open(t)
	page.send(t, `{"t":"list","on":true}`)
	page.waitText(t, string(appsFrame(nil, shortcuts.ErrNoHelper.Error())))

	// With the session and no Origin, the socket opens, taking the page's
	// place.
	other, resp, err := rig.dial(t, "", true)
	if err != nil || resp.StatusCode != http.StatusSwitchingProtocols {
		t.Fatalf("with no origin, dialed with %v", err)
	}
	page.waitEnded(t, soundEndedPage)
	other.send(t, `{"t":"list","on":true}`)
	other.waitText(t, string(appsFrame(nil, shortcuts.ErrNoHelper.Error())))
}

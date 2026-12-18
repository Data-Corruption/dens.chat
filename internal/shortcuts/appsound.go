package shortcuts

import (
	"context"
	"encoding/binary"
	"errors"
	"sync"
	"time"

	"github.com/Data-Corruption/dens.chat/internal/control"
	"github.com/Data-Corruption/dens.chat/internal/platform/host"
)

// One app's sound, for a screen share where the browser shares none. The
// page that shares opens a session with the hub, which lasts while its
// share does and the install holds a call. While the session's list is on,
// the state asks the helper for the apps playing sound, and while it names
// an app, for that app's sound, which the helper reads as it does the
// computer's and sends on a request of its own, control.OpAppSound, so
// Relay goes on beside it. An app's name is another program's word: the
// hub hands it between the page and the helper, and neither logs it.

// ErrNoCall is a share's sound asked for while the install holds no call.
var ErrNoCall = errors.New("this install holds no call")

// Why a session ends, as AppSound.Why says: the install's call ended, or
// another page's session took its place.
const (
	AppSoundCall = "call"
	AppSoundPage = "page"
)

// appsRetry is how long the helper waits to list the apps again after it
// couldn't.
const appsRetry = time.Second

// AppList is the apps playing sound, by name, or why there's no list.
type AppList struct {
	Apps    []string
	Problem string
}

// AppSoundNews is what a session has to tell its page since it last took
// it: the list as it last changed, and what keeps the picked app's sound
// from being read, "" once nothing does; each nil where nothing changed.
type AppSoundNews struct {
	List    *AppList
	Problem *string
}

// AppSound is a page's session for its share's sound.
type AppSound struct {
	h       *Hub
	packets chan []byte
	changed chan struct{}
	done    chan struct{}
	once    sync.Once
	why     string

	// Guarded by the hub's mu: whether the list is on, the app picked, ""
	// for none, and the hub's number for that pick, the news not yet
	// taken, the problem last told, and the next packet's place, in
	// frames.
	list    bool
	app     string
	pick    uint32
	news    AppSoundNews
	problem string
	place   uint32
}

// OpenAppSound opens a page's session for its share's sound, while the
// install holds a call: script in the page could have the helper read any
// app's sound, as a browser's own picker never would, so the gate is the
// call alone, not Relay taking keys for another device's. A session
// already open ends, its page told another took its place.
func (h *Hub) OpenAppSound() (*AppSound, error) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if !h.call {
		return nil, ErrNoCall
	}
	h.endShareLocked(AppSoundPage)
	s := &AppSound{h: h, packets: make(chan []byte, soundQueue), changed: make(chan struct{}, 1), done: make(chan struct{})}
	h.share = s
	return s, nil
}

// List turns the session's list of the apps playing sound on, as the
// share's picker opens, or off.
func (s *AppSound) List(on bool) {
	h := s.h
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.share != s || s.list == on {
		return
	}
	s.list = on
	switch {
	case !on:
		// The hub keeps no list once it's off.
		s.news.List = nil
	case h.helper == nil:
		s.tellListLocked(AppList{Apps: []string{}, Problem: ErrNoHelper.Error()})
	}
	h.wakeLocked()
}

// Pick names the app whose sound the session reads, as the list named it,
// or "" for none, under a number the state carries to the helper, so
// even an app read before is read anew. The app picked before stops: its
// pieces still on their way, and those waiting for the page, go.
func (s *AppSound) Pick(app string) {
	if host.SoundAppName(app) != app {
		return
	}
	h := s.h
	h.mu.Lock()
	if h.share != s || s.app == app {
		h.mu.Unlock()
		return
	}
	s.app, h.appSaid = app, ""
	if h.picks++; h.picks == 0 {
		h.picks = 1
	}
	s.pick = h.picks
	stale := h.appStream
	h.appStream = nil
	for len(s.packets) > 0 {
		select {
		case <-s.packets:
		default:
		}
	}
	h.tellProblemLocked()
	h.wakeLocked()
	h.mu.Unlock()
	if stale != nil {
		_ = stale.Close()
	}
}

// Changed says the session has news for its page, which Take takes.
func (s *AppSound) Changed() <-chan struct{} { return s.changed }

// Take returns the session's news, and forgets it.
func (s *AppSound) Take() AppSoundNews {
	s.h.mu.Lock()
	defer s.h.mu.Unlock()
	n := s.news
	s.news = AppSoundNews{}
	return n
}

// Packets are the picked app's sound: each its place in the stream, in
// frames, 4 bytes little-endian, then the helper's piece, its rate and its
// frames. One that finds the page behind goes, its place skipped.
func (s *AppSound) Packets() <-chan []byte { return s.packets }

// Done is closed as the session ends.
func (s *AppSound) Done() <-chan struct{} { return s.done }

// Why says why the session ended, once Done is closed: AppSoundCall,
// AppSoundPage, or "" for its page closing it.
func (s *AppSound) Why() string {
	<-s.done
	return s.why
}

// Close ends the session, as its page closes or goes, and the helper
// stops reading for it.
func (s *AppSound) Close() {
	h := s.h
	h.mu.Lock()
	if h.share == s {
		h.endShareLocked("")
	}
	h.mu.Unlock()
	s.finish("")
}

func (s *AppSound) finish(why string) {
	s.once.Do(func() {
		s.why = why
		close(s.done)
	})
}

func (s *AppSound) signalLocked() {
	select {
	case s.changed <- struct{}{}:
	default:
	}
}

func (s *AppSound) tellListLocked(l AppList) {
	s.news.List = &l
	s.signalLocked()
}

// pushLocked hands the page a piece of the picked app's sound, at its
// place, which counts every piece taken, so the player hears a full queue
// as a gap.
func (s *AppSound) pushLocked(piece []byte) {
	pkt := binary.LittleEndian.AppendUint32(make([]byte, 0, 4+len(piece)), s.place)
	pkt = append(pkt, piece...)
	s.place += PieceFrames
	select {
	case s.packets <- pkt:
	default:
	}
}

// endShareLocked ends the open session, if one is, with why, and stops
// the helper reading for it.
func (h *Hub) endShareLocked(why string) {
	s := h.share
	if s == nil {
		return
	}
	h.share, h.appSaid = nil, ""
	if s.list || s.app != "" {
		h.wakeLocked()
	}
	s.finish(why)
}

// tellProblemLocked tells the session what keeps its app's sound from
// being read as that changes: no helper to read it, or what the helper
// said; nothing while no app is picked.
func (h *Hub) tellProblemLocked() {
	s := h.share
	if s == nil {
		return
	}
	why := ""
	switch {
	case s.app == "":
	case h.helper == nil:
		why = ErrNoHelper.Error()
	default:
		why = h.appSaid
	}
	if why != s.problem {
		s.problem = why
		s.news.Problem = &why
		s.signalLocked()
	}
}

// helperAppsLocked takes the apps the helper l listed, for the session
// while its list is on, once SoundAppNames and problemText have cut them
// again.
func (h *Hub) helperAppsLocked(l *link, n appsNote) {
	if s := h.share; h.helper == l && s != nil && s.list {
		s.tellListLocked(AppList{Apps: n.Apps, Problem: n.Problem})
	}
}

// helperAppSoundLocked takes what the helper l said keeps it from reading
// the picked app's sound, of the session's pick alone: the next pick's
// reader starts with nothing to say, so a word of the last one's would
// stay. It may name the app, so the log gets none of it.
func (h *Hub) helperAppSoundLocked(l *link, n soundNote) {
	s := h.share
	if h.helper != l || s == nil || s.app == "" || n.Pick != s.pick || n.Problem == h.appSaid {
		return
	}
	if h.appSaid == "" {
		h.log.Warnf("The shortcut helper can't read the sound of the app a share picked")
	}
	h.appSaid = n.Problem
	h.tellProblemLocked()
}

// helperGoneLocked tells the session the helper went: its list and its
// app's sound have none to read them.
func (h *Hub) helperGoneLocked() {
	h.appSaid = ""
	if s := h.share; s != nil && s.list {
		s.tellListLocked(AppList{Apps: []string{}, Problem: ErrNoHelper.Error()})
	}
	h.tellProblemLocked()
}

// errStalePick is a request for the sound of a pick the session has
// moved past, or of none.
var errStalePick = errors.New("the share's sound is for another pick")

// ServeAppSound is the stream of the helper's request for the sound of
// the pick numbered pick: each piece goes to the session while that pick
// is its own. A request for another pick is closed unread, as one the
// helper opened for the app before can come after the pick; a later pick
// closes it and passes over what it still reads. One stream at a time,
// apart from Relay's: a newer one replaces the last.
func (h *Hub) ServeAppSound(ctx context.Context, s *control.Stream, pick uint32) error {
	current := func() bool {
		sess := h.share
		return sess != nil && sess.app != "" && sess.pick == pick
	}
	admit := func() error {
		if !current() {
			return errStalePick
		}
		return nil
	}
	return h.servePieces(ctx, s, &h.appStream, admit, func(piece []byte) {
		h.mu.Lock()
		defer h.mu.Unlock()
		if h.appStream == s && current() {
			h.share.pushLocked(piece)
		}
	})
}

// readsApps says whether the helper reads an app's sound: it can list the
// apps, read one, and send it.
func (h *Helper) readsApps() bool {
	return h.OpenAppSound != nil && h.WatchApps != nil && h.CaptureApp != nil
}

// appsFor lists the apps playing sound for an instance while its state
// asks, and stops as it no longer does. Each state that asks again has the
// list sent again: a list turned off and on before a state said so would
// otherwise bring none, the hub keeping none once it's off.
func (h *Helper) appsFor(ctx context.Context, r *remote, want bool) {
	h.mu.Lock()
	defer h.mu.Unlock()
	switch {
	case want && r.apps == nil && h.readsApps():
		actx, cancel := context.WithCancel(ctx)
		again := make(chan struct{}, 1)
		r.apps, r.appsAgain = cancel, again
		go h.watchApps(actx, r, again)
	case want && r.apps != nil:
		select {
		case r.appsAgain <- struct{}{}:
		default:
		}
	case !want && r.apps != nil:
		r.apps()
		r.apps, r.appsAgain = nil, nil
	}
}

// watchApps sends an instance the apps playing sound as they change, cut
// by SoundAppNames, which keeps the line small whatever the system names,
// and again as again asks; and, while they can't be listed, why, trying
// again every appsRetry. It sends nothing once ctx ends.
func (h *Helper) watchApps(ctx context.Context, r *remote, again <-chan struct{}) {
	// mu keeps the lines in turn, so one sent again never follows a newer
	// one. last is the line last sent: a list that keeps failing alike is
	// said once.
	var mu sync.Mutex
	var last *appsNote
	sayLocked := func(n appsNote) {
		last = &n
		if r.stream.Send(msgApps, n) != nil {
			_ = r.stream.Close()
		}
	}
	send := func(n appsNote) {
		mu.Lock()
		defer mu.Unlock()
		if ctx.Err() == nil && (n.Problem == "" || last == nil || n.Problem != last.Problem) {
			sayLocked(n)
		}
	}
	go func() {
		for {
			select {
			case <-ctx.Done():
				return
			case <-again:
				mu.Lock()
				if ctx.Err() == nil && last != nil {
					sayLocked(*last)
				}
				mu.Unlock()
			}
		}
	}()
	for {
		err := h.WatchApps(ctx, func(names []string) { send(appsNote{Apps: host.SoundAppNames(names)}) })
		if ctx.Err() != nil {
			return
		}
		why := "the apps playing sound couldn't be listed"
		if err != nil {
			why = problemText(err.Error())
		}
		send(appsNote{Apps: []string{}, Problem: why})
		select {
		case <-ctx.Done():
			return
		case <-time.After(appsRetry):
		}
	}
}

// appFor reads the app an instance's state names, for its share's pick,
// once the one read before has stopped, and stops as the state names
// none. Another pick reads anew, even of the same app: the hub closed the
// request the last pick's sound went on, and takes none for it again.
func (h *Helper) appFor(ctx context.Context, r *remote, name string, pick uint32) {
	if host.SoundAppName(name) != name || !h.readsApps() {
		name = ""
	}
	if name == "" {
		pick = 0
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	if name == r.app && pick == r.appPick {
		return
	}
	r.app, r.appPick = name, pick
	if r.appStop != nil {
		r.appStop()
		r.appStop = nil
	}
	if name == "" {
		return
	}
	before := r.appDone
	actx, cancel := context.WithCancel(ctx)
	done := make(chan struct{})
	r.appStop, r.appDone = cancel, done
	go func() {
		defer close(done)
		// Each reader waits for the last, so two apps are never read at
		// once and the last one's sound never goes as the next one's.
		if before != nil {
			<-before
		}
		h.readSound(actx, r, soundSource{
			open: func() (*control.Stream, error) { return h.OpenAppSound(r.name, pick) },
			capture: func(ctx context.Context, take func([]int16, int), problem func(string)) error {
				return h.CaptureApp(ctx, name, take, problem)
			},
			line: msgAppSound,
			pick: pick,
		})
	}()
}

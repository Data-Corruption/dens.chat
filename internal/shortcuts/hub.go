// Package shortcuts carries the voice keys to other programs. A page sees
// keys only while it has focus, and the service none at all, so a helper
// (dens shortcuts) runs as the desktop user in their session, watches the
// keys they bound while a page is in a call, through Windows, X11 or
// Wayland's portal, and sends each press over a stream on the control
// endpoint. The Hub is the service's side of that stream, and the Helper
// the desktop user's. The same stream carries the member's notifications
// to the helper, which shows them as the desktop's own where no page can.
//
// While another of the member's devices holds the call, the Hub hands what
// the helper reads to Relay, and takes that device's keys as a second
// helper's, keeping each hold by who holds it; a page holding no call
// hands Relay its call's button's presses the same way. While Relay shares
// this computer's sound, the helper reads it, cuts it into pieces with
// silence filled, and sends it on a request of its own (sound.go); and
// while a page shares its screen, it lists the apps playing sound and
// reads the one the page picks, on another (appsound.go).
package shortcuts

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"slices"
	"strings"
	"sync"
	"unicode"
	"unicode/utf8"

	"github.com/Data-Corruption/dens.chat/internal/control"
	"github.com/Data-Corruption/dens.chat/internal/layout"
	"github.com/Data-Corruption/dens.chat/internal/notify"
	"github.com/Data-Corruption/dens.chat/internal/platform/host"
	"github.com/Data-Corruption/dens.chat/internal/types"
	"github.com/Data-Corruption/dens.chat/pkg/xlog"
)

// Command is the dens command that runs the helper, which the installer
// starts at the desktop user's login.
const Command = "shortcuts"

// AppID names Dens to the desktop, whose global shortcuts portal
// needs an installed .desktop file of this name to tell the helper apart.
const AppID = layout.DesktopID

// Lines on the stream, besides pings. The service sends hello first, then
// state whenever the keys, its call or the member's use of the desktop's
// keys change, desktop for what the member asks of the desktop, replaced
// when a newer helper takes over, and notify for a notification
// to show, which replaces its channel's, and unnotify for those to take
// back. The helper sends source, what it can watch and whether it shows
// notifications, after each state and whenever that changes, press for
// each press and release of a bound key, bound once the desktop took
// the keys the member asked it to, and sound, what keeps it
// from reading the computer's sound while the state asks it to. For a
// share's sound it sends apps, the apps playing sound, while the state
// asks for them, and appsound, what keeps it from reading the one the
// state names, for the pick that named it.
const (
	msgHello    = "hello"
	msgState    = "state"
	msgDesktop  = "desktop"
	msgReplaced = "replaced"
	msgNotify   = "notify"
	msgUnnotify = "unnotify"
	msgSource   = "source"
	msgPress    = "press"
	msgBound    = "bound"
	msgSound    = "sound"
	msgApps     = "apps"
	msgAppSound = "appsound"
)

// What the member asks of a desktop that owns the keys: to bind the
// actions, which shows its dialog, to show its settings for them, or to
// stop using them.
const (
	DesktopBind      = "bind"
	DesktopConfigure = "configure"
	DesktopStop      = "stop"
)

// desktopRequest is a desktop line's data.
type desktopRequest struct {
	Do string `json:"do"`
}

// hello is the service's version and its page's origin, which a
// notification's click opens.
type hello struct {
	Version string `json:"version"`
	Page    string `json:"page,omitempty"`
}

// unnotify names the notifications to take back, by their keys.
type unnotify struct {
	Keys []string `json:"keys"`
}

// state is what the helper watches: the keys, by action, while the
// instance holds a call or Relay takes them for another of the member's
// devices', and whether the member uses the desktop's keys, which
// the helper then binds as it starts, without a dialog where the desktop
// remembers them; and whether it reads the computer's sound. For a
// share's sound, Apps asks it to list the apps playing sound, while the
// share's picker is open, and App names the one it reads, as
// host.SoundAppName writes it, "" for none. Pick numbers the pick that
// named App, which the helper's request for its sound and its appsound
// lines carry, so the hub tells one pick's from the next's even of one
// app. A page of the instance's holds a call while either is set.
type state struct {
	Keys    map[string]types.VoiceKey `json:"keys"`
	Call    bool                      `json:"call"`
	Desktop bool                      `json:"desktop"`
	Sound   bool                      `json:"sound,omitempty"`
	Apps    bool                      `json:"apps,omitempty"`
	App     string                    `json:"app,omitempty"`
	Pick    uint32                    `json:"pick,omitempty"`
}

// appsNote is an apps line's data: the apps playing sound, by name, as
// host.SoundAppNames lists them, or why the helper can't list them.
type appsNote struct {
	Apps    []string `json:"apps"`
	Problem string   `json:"problem,omitempty"`
}

// soundNote is a sound or appsound line's data: why the helper reads no
// sound, or "" once it does. An appsound line's Pick is the pick it
// speaks of, as the state numbered it; a sound line's is 0.
type soundNote struct {
	Problem string `json:"problem"`
	Pick    uint32 `json:"pick,omitempty"`
}

// mostProblem is how many characters a problem the helper says keeps: a
// host's error can run past a line, which would end the helper's stream,
// and its keys with it.
const mostProblem = 256

// problemText is a problem as the helper says it and the hub passes it
// on: valid UTF-8, each control character a space, cut to mostProblem
// characters.
func problemText(why string) string {
	var b strings.Builder
	n := 0
	for _, r := range why {
		if n == mostProblem {
			break
		}
		switch {
		case r == utf8.RuneError:
			continue
		case unicode.IsControl(r):
			r = ' '
		}
		b.WriteRune(r)
		n++
	}
	return b.String()
}

// Source is what the helper can do, which pages learn: the actions it
// watches and, where the desktop owns the keys, that it confirms
// them, whether they can be bound, whether its dialog is up, its names for
// the keys, and whether it can show its settings for them. Note says what
// the system keeps from the helper or where the keys change, for the
// settings to show, and Problem why it can't watch any. Notifies is
// whether it shows notifications as the desktop's own, and AppSound
// whether it reads one app's sound for a screen share.
type Source struct {
	Covers       []string          `json:"covers"`
	Confirms     bool              `json:"confirms,omitempty"`
	Bindable     bool              `json:"bindable,omitempty"`
	Binding      bool              `json:"binding,omitempty"`
	Names        map[string]string `json:"names,omitempty"`
	Configurable bool              `json:"configurable,omitempty"`
	Note         string            `json:"note,omitempty"`
	Problem      string            `json:"problem,omitempty"`
	Notifies     bool              `json:"notifies,omitempty"`
	AppSound     bool              `json:"appSound,omitempty"`
}

// actionNames are what the actions do, for the desktop's dialog and
// settings.
var actionNames = map[string]string{"ptt": "Push to talk", "toggleMute": "Toggle mute", "pushMute": "Push to mute", "toggleDeafen": "Toggle deafen"}

// Press is an action's key going down or up. Relayed marks one from
// another of the member's devices, which the page takes whatever its
// own helper covers.
type Press struct {
	Action  string `json:"action"`
	Down    bool   `json:"down"`
	Relayed bool   `json:"relayed,omitempty"`
}

// holdActions last while their key is held; the rest toggle as it goes
// down.
var holdActions = []string{"ptt", "pushMute"}

// Status is what a page learns of the keys and the helper, and whether the
// member uses the desktop's keys.
type Status struct {
	Keys    map[string]types.VoiceKey `json:"keys"`
	Helper  bool                      `json:"helper"`
	Desktop bool                      `json:"desktop"`
	Source
}

// Event goes to pages: the status as it changes, or a press during a call.
type Event struct {
	Status *Status
	Press  *Press
}

// pageBuffer bounds the events a page may fall behind by before its
// channel closes and it reloads.
const pageBuffer = 64

// Hub is the service's side: the member's keys, whether the install holds a
// call, the one helper connected, and the pages listening.
type Hub struct {
	version string
	page    string
	log     *xlog.Logger

	mu      sync.Mutex
	keys    map[string]types.VoiceKey
	call    bool
	desktop bool
	keep    func(desktop bool)
	helper  *link
	source  Source
	pages   map[chan Event]struct{}
	// relay takes what the helper reads while the install holds no call,
	// as another of the member's devices does, nil while none does.
	relay func(Press)
	// holds are who holds each hold action: "" the helper, or another of
	// the member's devices by the name Relay gives it.
	holds map[string]map[string]bool
	// sound takes each piece of the computer's sound the helper reads
	// while Relay shares it, nil while it doesn't, and soundProblem hears
	// why none comes; soundSaid is what the helper last said of
	// it, and soundStream the request that carries it.
	sound        func(piece []byte)
	soundProblem func(string)
	soundSaid    string
	soundStream  *control.Stream
	// share is the page's session for its share's sound, nil while none
	// is open (appsound.go); picks numbers the sessions' picks, never 0,
	// which names no pick; appSaid is what the helper last said of
	// reading its app, and appStream the request that carries the app's
	// sound.
	share     *AppSound
	picks     uint32
	appSaid   string
	appStream *control.Stream
}

// link is a connected helper; wake tells its writer the state changed.
type link struct {
	stream *control.Stream
	wake   chan struct{}
}

// NewHub returns a hub for a service at version, whose page is at the
// origin page, with the member's keys.
func NewHub(version, page string, keys map[string]types.VoiceKey, log *xlog.Logger) *Hub {
	return &Hub{version: version, page: page, log: log, keys: maps.Clone(keys), pages: make(map[chan Event]struct{}),
		holds: map[string]map[string]bool{}}
}

// Show has the helper show a notification, where one is connected that
// shows them: the Hub is the helper's place among notify's.
func (h *Hub) Show(n notify.Notification) bool {
	h.mu.Lock()
	l, can := h.helper, h.source.Notifies
	h.mu.Unlock()
	return l != nil && can && l.stream.Send(msgNotify, n) == nil
}

// Withdraw has the helper take notifications back.
func (h *Hub) Withdraw(keys []string) {
	h.mu.Lock()
	l := h.helper
	h.mu.Unlock()
	if l != nil {
		_ = l.stream.Send(msgUnnotify, unnotify{Keys: keys})
	}
}

// Settings is a place's: the helper needs none of the member's settings.
func (h *Hub) Settings(types.Notifications) {}

// UseDesktop says whether the member uses the desktop's keys, as the
// settings kept it, and keeps it with keep as it changes.
func (h *Hub) UseDesktop(on bool, keep func(on bool)) {
	h.mu.Lock()
	h.desktop, h.keep = on, keep
	h.mu.Unlock()
}

// ErrNoHelper is a request for the desktop with no helper to take it.
var ErrNoHelper = errors.New("the shortcut helper isn't running")

// Desktop passes what the member asks of the desktop to the helper. Stop
// also ends the member's use of the desktop's keys, so the helper no longer
// binds them as it starts.
func (h *Hub) Desktop(do string) error {
	if do != DesktopBind && do != DesktopConfigure && do != DesktopStop {
		return fmt.Errorf("nothing to ask the desktop as %q", do)
	}
	h.mu.Lock()
	l := h.helper
	if do == DesktopStop && h.desktop {
		h.setDesktopLocked(false)
	}
	h.mu.Unlock()
	if l == nil {
		return ErrNoHelper
	}
	return l.stream.Send(msgDesktop, desktopRequest{Do: do})
}

// setDesktopLocked keeps the member's use of the desktop's keys, tells the
// helper, and tells the pages.
func (h *Hub) setDesktopLocked(on bool) {
	h.desktop = on
	if h.keep != nil {
		h.keep(on)
	}
	h.wakeLocked()
	h.broadcastLocked(Event{Status: h.statusLocked()})
}

// Watch returns a page's events, starting with the status, and stops them.
// A page that falls behind has its channel closed, and reloads.
func (h *Hub) Watch() (<-chan Event, func()) {
	ch := make(chan Event, pageBuffer)
	h.mu.Lock()
	h.pages[ch] = struct{}{}
	ch <- Event{Status: h.statusLocked()}
	h.mu.Unlock()
	return ch, func() {
		h.mu.Lock()
		if _, ok := h.pages[ch]; ok {
			delete(h.pages, ch)
			close(ch)
		}
		h.mu.Unlock()
	}
}

// Keys returns the member's keys.
func (h *Hub) Keys() map[string]types.VoiceKey {
	h.mu.Lock()
	defer h.mu.Unlock()
	return maps.Clone(h.keys)
}

// SetKeys takes the member's keys as the settings change them.
func (h *Hub) SetKeys(keys map[string]types.VoiceKey) {
	h.mu.Lock()
	h.keys = maps.Clone(keys)
	h.wakeLocked()
	h.broadcastLocked(Event{Status: h.statusLocked()})
	h.mu.Unlock()
}

// SetCall says whether the install holds a call: the helper watches keys
// only while it does, or while Relay takes them. What the helper held ends
// with a call, as does a share's sound; what another device holds reaches
// the pages as one starts.
func (h *Hub) SetCall(active bool) {
	h.mu.Lock()
	if h.call != active {
		h.call = active
		if !active {
			h.endShareLocked(AppSoundCall)
		}
		for _, action := range holdActions {
			delete(h.holds[action], "")
			if active && len(h.holds[action]) > 0 {
				h.broadcastLocked(Event{Press: &Press{Action: action, Down: true, Relayed: true}})
			}
		}
		h.wakeLocked()
	}
	h.mu.Unlock()
}

// SetRelay has Relay take what the helper reads while the install holds
// no call, which it sends to the call another of the member's devices
// holds; the helper reads keys then as for a call. nil stops it.
func (h *Hub) SetRelay(take func(Press)) {
	h.mu.Lock()
	if (h.relay != nil) != (take != nil) {
		h.wakeLocked()
	}
	h.relay = take
	h.mu.Unlock()
}

// PagePress takes a press of the call's button from a page that holds no
// call, as a phone's, for Relay to send to the call another of the
// member's devices holds, as it sends what the helper reads. With no such
// call it goes nowhere.
func (h *Hub) PagePress(p Press) {
	if !slices.Contains(types.VoiceActions, p.Action) {
		return
	}
	p.Relayed = false
	h.mu.Lock()
	take := h.relay
	if h.call {
		take = nil
	}
	h.mu.Unlock()
	if take != nil {
		take(p)
	}
}

// RelayHolds takes what another of the member's devices holds, as its
// latest word says, as a second helper's: a hold lasts while any
// device holds it, and nil lets go of everything it held. The pages hear
// of it during a call this install holds.
func (h *Hub) RelayHolds(device string, held []string) {
	if device == "" {
		return
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	for _, action := range holdActions {
		h.holdLocked(device, action, slices.Contains(held, action))
	}
}

// RelayToggle passes a toggle another of the member's devices pressed to
// the pages, during a call this install holds.
func (h *Hub) RelayToggle(device, action string) {
	if device == "" || !slices.Contains(types.VoiceActions, action) || slices.Contains(holdActions, action) {
		return
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.call {
		h.broadcastLocked(Event{Press: &Press{Action: action, Down: true, Relayed: true}})
		h.broadcastLocked(Event{Press: &Press{Action: action, Down: false, Relayed: true}})
	}
}

// SetSound has the helper read the computer's sound and the hub hand Relay
// each piece, which it sends to another of the member's devices;
// problem hears why none comes, and "" once the helper reads it. nil stops
// it.
func (h *Hub) SetSound(take func(piece []byte), problem func(string)) {
	h.mu.Lock()
	if (h.sound != nil) != (take != nil) {
		h.wakeLocked()
	}
	h.sound, h.soundProblem = take, problem
	tell := h.soundReportLocked()
	h.mu.Unlock()
	tell()
}

// soundReportLocked is what tells Relay why no sound comes, while it
// shares: no helper to read it, or what the helper said.
func (h *Hub) soundReportLocked() func() {
	report := h.soundProblem
	if h.sound == nil || report == nil {
		return func() {}
	}
	why := h.soundSaid
	if h.helper == nil {
		why = ErrNoHelper.Error()
	}
	return func() { report(why) }
}

// holdLocked keeps whether a source holds a hold action, and during a call
// tells the pages as the first source presses it or the last lets go.
func (h *Hub) holdLocked(source, action string, down bool) {
	held := h.holds[action]
	before := len(held) > 0
	if down {
		if held == nil {
			held = map[string]bool{}
			h.holds[action] = held
		}
		held[source] = true
	} else {
		delete(held, source)
	}
	if after := len(held) > 0; h.call && after != before {
		h.broadcastLocked(Event{Press: &Press{Action: action, Down: after, Relayed: source != ""}})
	}
}

// Serve is the stream of a helper's shortcuts request. One helper is
// connected at a time: the newest replaces the last, which then exits.
func (h *Hub) Serve(ctx context.Context, s *control.Stream) error {
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	// Closing the stream as Serve returns, or as the service stops, ends
	// its Recv, its pings and its writer.
	context.AfterFunc(ctx, func() { _ = s.Close() })
	l := &link{stream: s, wake: make(chan struct{}, 1)}
	h.mu.Lock()
	old := h.helper
	h.helper, h.source, h.soundSaid, h.appSaid = l, Source{}, "", ""
	h.broadcastLocked(Event{Status: h.statusLocked()})
	h.tellProblemLocked()
	tell := h.soundReportLocked()
	h.mu.Unlock()
	tell()
	if old != nil {
		// The old helper closes its end as it leaves. Closing it here
		// could reset the stream before the line is read, on a socket
		// with the helper's own lines still unread, and the old helper
		// would come back and take over again. Until it goes, the hub
		// ignores it.
		_ = old.stream.Send(msgReplaced, nil)
	}
	h.log.Info("The shortcut helper connected")
	defer h.drop(l)

	if err := s.Send(msgHello, hello{Version: h.version, Page: h.page}); err != nil {
		return err
	}
	go s.KeepAlive(ctx)
	go h.sendState(ctx, l)
	for {
		msg, err := s.Recv()
		if err != nil {
			return err
		}
		switch msg.T {
		case msgSource:
			var src Source
			if json.Unmarshal(msg.D, &src) != nil {
				continue
			}
			h.setSource(l, src)
		case msgPress:
			var p Press
			if json.Unmarshal(msg.D, &p) != nil || !slices.Contains(types.VoiceActions, p.Action) {
				continue
			}
			h.press(l, p)
		case msgBound:
			h.mu.Lock()
			if h.helper == l && !h.desktop {
				h.setDesktopLocked(true)
			}
			h.mu.Unlock()
		case msgSound:
			var n soundNote
			if json.Unmarshal(msg.D, &n) != nil {
				continue
			}
			n.Problem = problemText(n.Problem)
			h.mu.Lock()
			tell := func() {}
			if h.helper == l && n.Problem != h.soundSaid {
				h.soundSaid = n.Problem
				if n.Problem != "" {
					h.log.Warnf("The shortcut helper can't read this computer's sound: %s", n.Problem)
				}
				tell = h.soundReportLocked()
			}
			h.mu.Unlock()
			tell()
		case msgApps:
			var n appsNote
			if json.Unmarshal(msg.D, &n) != nil {
				continue
			}
			// Cut outside the lock, which presses and pages wait on.
			n.Apps, n.Problem = host.SoundAppNames(n.Apps), problemText(n.Problem)
			h.mu.Lock()
			h.helperAppsLocked(l, n)
			h.mu.Unlock()
		case msgAppSound:
			var n soundNote
			if json.Unmarshal(msg.D, &n) != nil {
				continue
			}
			n.Problem = problemText(n.Problem)
			h.mu.Lock()
			h.helperAppSoundLocked(l, n)
			h.mu.Unlock()
		}
	}
}

// sendState sends the helper the state now and whenever it changes.
func (h *Hub) sendState(ctx context.Context, l *link) {
	for {
		h.mu.Lock()
		st := state{Keys: maps.Clone(h.keys), Call: h.call || h.relay != nil, Desktop: h.desktop, Sound: h.sound != nil}
		if s := h.share; s != nil && h.call {
			st.Apps, st.App = s.list, s.app
			if s.app != "" {
				st.Pick = s.pick
			}
		}
		h.mu.Unlock()
		if st.Keys == nil {
			st.Keys = map[string]types.VoiceKey{}
		}
		if l.stream.Send(msgState, st) != nil {
			_ = l.stream.Close()
			return
		}
		select {
		case <-ctx.Done():
			return
		case <-l.wake:
		}
	}
}

func (h *Hub) setSource(l *link, src Source) {
	covers := make([]string, 0, len(src.Covers))
	for _, a := range src.Covers {
		if slices.Contains(types.VoiceActions, a) && !slices.Contains(covers, a) {
			covers = append(covers, a)
		}
	}
	src.Covers = covers
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.helper != l {
		return
	}
	if src.Problem != "" && src.Problem != h.source.Problem {
		h.log.Warnf("The shortcut helper can't watch keys: %s", src.Problem)
	}
	h.source = src
	h.broadcastLocked(Event{Status: h.statusLocked()})
}

// press passes a press to the pages while the install holds a call, and
// to Relay while another of the member's devices does. The helper
// watches only then, so a press outside both is late, and dropped.
func (h *Hub) press(l *link, p Press) {
	p.Relayed = false
	h.mu.Lock()
	if h.helper != l {
		h.mu.Unlock()
		return
	}
	if h.call {
		if slices.Contains(holdActions, p.Action) {
			h.holdLocked("", p.Action, p.Down)
		} else {
			h.broadcastLocked(Event{Press: &p})
		}
		h.mu.Unlock()
		return
	}
	take := h.relay
	h.mu.Unlock()
	if take != nil {
		take(p)
	}
}

func (h *Hub) drop(l *link) {
	h.mu.Lock()
	if h.helper != l {
		h.mu.Unlock()
		return
	}
	h.helper, h.source, h.soundSaid = nil, Source{}, ""
	h.broadcastLocked(Event{Status: h.statusLocked()})
	// The pages let go of what the helper covered as it goes; what another
	// device still holds, they hold again.
	for _, action := range holdActions {
		delete(h.holds[action], "")
		if h.call && len(h.holds[action]) > 0 {
			h.broadcastLocked(Event{Press: &Press{Action: action, Down: true, Relayed: true}})
		}
	}
	h.helperGoneLocked()
	tell := h.soundReportLocked()
	h.mu.Unlock()
	tell()
	h.log.Info("The shortcut helper disconnected")
}

func (h *Hub) wakeLocked() {
	if h.helper == nil {
		return
	}
	select {
	case h.helper.wake <- struct{}{}:
	default:
	}
}

func (h *Hub) statusLocked() *Status {
	st := &Status{Keys: maps.Clone(h.keys), Helper: h.helper != nil, Desktop: h.desktop, Source: h.source}
	if st.Keys == nil {
		st.Keys = map[string]types.VoiceKey{}
	}
	if st.Covers == nil {
		st.Covers = []string{}
	}
	return st
}

func (h *Hub) broadcastLocked(e Event) {
	for ch := range h.pages {
		select {
		case ch <- e:
		default:
			delete(h.pages, ch)
			close(ch)
		}
	}
}

package client

import (
	"cmp"
	"context"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"net/http"
	"net/url"
	"slices"
	"strconv"
	"sync"
	"time"

	"github.com/Data-Corruption/dens.chat/internal/denclient"
	"github.com/Data-Corruption/dens.chat/internal/denproto"
	"github.com/Data-Corruption/dens.chat/internal/layout"
	"github.com/Data-Corruption/dens.chat/internal/notify"
	"github.com/Data-Corruption/dens.chat/internal/platform/database/config"
	"github.com/Data-Corruption/dens.chat/internal/relay"
	"github.com/Data-Corruption/dens.chat/internal/shortcuts"
	"github.com/Data-Corruption/dens.chat/internal/types"
	"github.com/Data-Corruption/dens.chat/internal/vault"
	"github.com/Data-Corruption/dens.chat/pkg/xhttp"

	"github.com/coder/websocket"
	"github.com/go-chi/chi/v5"
	"golang.org/x/time/rate"
)

func (rt *router) mountDens(r chi.Router) {
	r.Get("/api/dens", rt.handleDens)
	r.Get("/api/events", rt.handleEvents)
	r.Get("/api/hosting", rt.handleHosting)
	r.Post("/api/hosting", rt.handleSetHosting)
	r.Post("/api/den", rt.handleCreateDen)
	r.Post("/api/den/export", rt.handleExportDen)
	r.Post("/api/den/remove", rt.handleRemoveDen)
	r.Post("/api/dens/order", rt.handleDenOrder)
	r.Post("/api/dens/preview", rt.handlePreview)
	r.Post("/api/dens/join", rt.handleJoin)
	r.Post("/api/dens/{den}/invites", rt.handleCreateInvite)
	r.Get("/api/dens/{den}/invites", rt.handleInvites)
	r.Delete("/api/dens/{den}/invites/{invite}", rt.handleRevokeInvite)
	r.Post("/api/dens/{den}/settings", rt.handleDenSettings)
	r.Get("/api/dens/{den}/retention", rt.handleRetentionPreview)
	r.Post("/api/dens/{den}/check", rt.handleCheckAddress)
	r.Post("/api/dens/{den}/address", rt.handleAddress)
	rt.mountChat(r)
	rt.mountNotify(r)
	rt.mountMembers(r)
	rt.mountRoles(r)
	rt.mountCollections(r)
	rt.mountFiles(r)
	rt.mountDevices(r)
	rt.mountCarry(r)
	rt.mountSoundboard(r)
	rt.mountEmoji(r)
	rt.mountIcon(r)
	rt.mountEvents(r)
	rt.mountPeople(r)
	// A development build's browser checks deny a page a member's keys for
	// calls, to show it then hears nothing of them; no other form
	// offers it.
	if rt.a.Layout.Form == layout.Development {
		r.Post("/api/dens/{den}/members/{member}/withhold", rt.handleWithhold)
	}
}

// handleWithhold keeps a member's keys for calls from this install's
// pages, or with on false gives them again: development builds
// alone.
func (rt *router) handleWithhold(w http.ResponseWriter, r *http.Request) {
	var req struct {
		On bool `json:"on"`
	}
	if !decodeJSON(w, r, &req) {
		return
	}
	if err := rt.a.Dens.Withhold(chi.URLParam(r, "den"), chi.URLParam(r, "member"), req.On); err != nil {
		rt.denError(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// hosting describes the den this install holds: whether hosting is on,
// whether the den serves, and why not when it's on and doesn't,
// how far its setup went, and when it was exported, if it hasn't been
// hosted here since.
type hosting struct {
	// CanHost is false where the form hosts no den, which Add a den then
	// doesn't offer.
	CanHost bool   `json:"can_host"`
	Enabled bool   `json:"enabled"`
	Serving bool   `json:"serving"`
	Problem string `json:"problem,omitempty"`
	Created bool   `json:"created"`
	// Owned is whether the den has an owner, which setting it up gives it,
	// or a den moved here has already.
	Owned bool   `json:"owned"`
	Name  string `json:"name,omitempty"`
	URL   string `json:"url,omitempty"`
	// Exported is in Unix milliseconds.
	Exported int64 `json:"exported,omitempty"`
}

// densView is what the page's frame draws from. Epoch and Version order the
// copies it gets from the stream and from fetches, so it keeps the newest.
// SignIns are sign-ins on this device waiting for approval, and Background
// the picture behind the chat, where the member set one.
type densView struct {
	Epoch   string                 `json:"epoch"`
	Version uint64                 `json:"version"`
	Dens    []denclient.Status     `json:"dens"`
	SignIns []denclient.SignInView `json:"sign_ins"`
	// Link is the code this device shows a new one, without the code.
	Link *denclient.LinkView `json:"link,omitempty"`
	// Carries are devices this one approved that it may sign in to the
	// member's other dens, and Carried what another device brings this one.
	Carries []denclient.CarryView   `json:"carries"`
	Carried []denclient.CarriedView `json:"carried"`
	// People are the accounts the member put together as one person, each
	// list one person's accounts in two or more dens.
	People     [][]denclient.LinkedAccount `json:"people"`
	Hosting    hosting                     `json:"hosting"`
	Background *backgroundView             `json:"background,omitempty"`
}

func (rt *router) densView(ctx context.Context) (densView, error) {
	state := rt.a.Hosting.State()
	v := densView{Hosting: hosting{CanHost: rt.a.CanHost(), Enabled: state.On, Serving: state.Serving, Problem: state.Problem}}
	// The version comes first, so the statuses are at least that new.
	v.Epoch, v.Version = rt.a.Dens.Version()
	cfg, err := config.View(rt.a.DB)
	if err != nil {
		return v, err
	}
	v.Dens = inDenOrder(rt.a.Dens.Statuses(), cfg.DenOrder)
	v.SignIns, v.Link = rt.a.Dens.SignIns(), rt.a.Dens.Link()
	v.Carries, v.Carried = rt.a.Dens.Carries(), rt.a.Dens.Carried()
	people, err := rt.a.Dens.People(ctx)
	if err != nil {
		return v, err
	}
	v.People = people
	bg, err := rt.backgroundView(ctx)
	if err != nil {
		return v, err
	}
	v.Background = bg
	if info, _, ok := rt.a.OwnDen(); ok {
		v.Hosting.Created, v.Hosting.Name, v.Hosting.URL = true, info.Name, info.URL
		owned, err := rt.a.Den.Owned(ctx)
		if err != nil {
			return v, err
		}
		v.Hosting.Owned = owned
		if !cfg.DenExported.IsZero() {
			v.Hosting.Exported = cfg.DenExported.UnixMilli()
		}
	}
	return v, nil
}

// inDenOrder puts the dens in the member's order, those it doesn't name
// after the rest, as they were joined.
func inDenOrder(dens []denclient.Status, order []string) []denclient.Status {
	at := make(map[string]int, len(order))
	for i, id := range order {
		at[id] = i
	}
	place := func(s denclient.Status) int {
		if i, ok := at[s.DenID]; ok {
			return i
		}
		return len(order)
	}
	slices.SortStableFunc(dens, func(a, b denclient.Status) int { return cmp.Compare(place(a), place(b)) })
	return dens
}

// keptOrder is the order to keep of the den IDs a page sent: those of the
// dens this install is in, once each.
func keptOrder(ids []string, dens []denclient.Status) []string {
	order := make([]string, 0, len(dens))
	for _, id := range ids {
		if !slices.Contains(order, id) && slices.ContainsFunc(dens, func(s denclient.Status) bool { return s.DenID == id }) {
			order = append(order, id)
		}
	}
	return order
}

// handleDenOrder keeps the order of the member's dens, as the page moved
// them. One the page didn't know of, joined meanwhile, stays at the end.
func (rt *router) handleDenOrder(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Dens []string `json:"dens"`
	}
	if !decodeJSON(w, r, &body) {
		return
	}
	order := keptOrder(body.Dens, rt.a.Dens.Statuses())
	if _, err := config.Update(rt.a.DB, func(cfg *types.Configuration) error {
		cfg.DenOrder = order
		return nil
	}); err != nil {
		xhttp.Error(r.Context(), w, err)
		return
	}
	rt.a.Dens.Changed()
	writeJSON(w, map[string]bool{"ok": true})
}

func (rt *router) handleDens(w http.ResponseWriter, r *http.Request) {
	v, err := rt.densView(r.Context())
	if err != nil {
		xhttp.Error(r.Context(), w, err)
		return
	}
	writeJSON(w, v)
}

// handleEvents streams the dens view to the page whenever it changes, with
// the dens' events, the voice keys and the page's call, and takes the
// page's own messages, until the stream closes. Why it closed goes to the
// log at info, with how long it was open.
func (rt *router) handleEvents(w http.ResponseWriter, r *http.Request) {
	// Accept checks the Origin against the Host, which the Host guard has
	// already pinned to this listener, so other sites can't open it.
	c, err := websocket.Accept(w, r, nil)
	if err != nil {
		return
	}
	defer c.CloseNow()
	page := hex.EncodeToString(denproto.Random(8))
	defer rt.a.Dens.DropFocus(page)
	// The install's call belongs to the page that joined it, and its offers
	// and end come to that page alone. Closing the page leaves the call.
	// The service stopping closes every page's stream too, but cancels the
	// requests' context first, and leaves the call alone: the den holds it
	// once the service's connection drops, for the page to take back when
	// the service is back.
	calls := newPageCalls()
	defer func() {
		if r.Context().Err() == nil {
			rt.a.Dens.DropPage(page)
		}
	}()
	changes, stop := rt.a.Dens.Watch()
	defer stop()
	stream, stopStream := rt.a.Dens.Stream()
	defer stopStream()
	keys, stopKeys := rt.a.Shortcuts.Watch()
	defer stopKeys()
	notified, stopNotified := rt.a.Notify.Watch(page)
	defer stopNotified()
	relayed, stopRelayed := rt.a.Relay.Watch()
	defer stopRelayed()
	// A page's notes on its call go to the log at debug, so a page can't
	// fill the disk with them: two a second, after the 64 a page keeps
	// while its stream is down and sends once it's back.
	notes := rate.NewLimiter(2, 64)
	// How long the stream was open goes by the wall clock, without the
	// monotonic reading, which stops while a phone sleeps.
	opened := time.Now().Round(0)
	rt.a.Log.Debugf("Page %s's stream opened", page)
	why := pageServer{
		view: func(ctx context.Context) (densView, error) {
			v, err := rt.densView(ctx)
			if err != nil && ctx.Err() == nil {
				rt.a.Log.Warnf("The dens view for the page: %v", err)
			}
			return v, err
		},
		changes: changes,
		calls:   calls,
		stream:  stream,
		keys:    keys,
		notes:   notified,
		relay:   relayed,
		handle: func(ctx context.Context, msg pageMessage) {
			if msg.T == "voice.note" && !notes.Allow() {
				return
			}
			rt.pageMessage(ctx, page, msg, calls.deliver)
		},
		times: pageTiming,
	}.serve(r.Context(), c)
	rt.a.Log.Infof("Page %s's stream closed after %s: %s", page, time.Since(opened).Round(time.Second), why)
}

// pageCalls is what a page's stream carries of the call the page holds:
// its events in order, the newest dropped once the queue is full, and its
// room's newest state in a slot of its own. Each state replaces the last,
// so a burst of them keeps the newest and pushes out none of the call's
// own events.
type pageCalls struct {
	queue chan denclient.CallEvent
	// roomed says a state waits in room.
	roomed chan struct{}
	mu     sync.Mutex
	room   *denclient.CallEvent
}

func newPageCalls() *pageCalls {
	return &pageCalls{queue: make(chan denclient.CallEvent, 16), roomed: make(chan struct{}, 1)}
}

// deliver hands the page one of its call's events; it never blocks, since
// the den's connection calls it.
func (p *pageCalls) deliver(e denclient.CallEvent) {
	if e.Room != nil {
		p.mu.Lock()
		p.room = &e
		p.mu.Unlock()
		select {
		case p.roomed <- struct{}{}:
		default:
		}
		return
	}
	select {
	case p.queue <- e:
	default:
	}
}

// takeRoom returns the room's state that waits, if one does.
func (p *pageCalls) takeRoom() (denclient.CallEvent, bool) {
	p.mu.Lock()
	defer p.mu.Unlock()
	e := p.room
	p.room = nil
	if e == nil {
		return denclient.CallEvent{}, false
	}
	return *e, true
}

// pageTimes are how often a page's stream is pinged, how long its pong may
// take, and how long a write to it may, which tests shorten.
type pageTimes struct{ ping, pong, write time.Duration }

var pageTiming = pageTimes{ping: 30 * time.Second, pong: 10 * time.Second, write: 10 * time.Second}

// closeHeard is how long a failed write waits for the reader to hear why
// the stream closed.
const closeHeard = 200 * time.Millisecond

// pageServer is what a page's stream carries: the dens view, sent at first
// and whenever changes says it changed; the events of the call the page
// holds; the dens' events; the voice keys' status and the helper's presses;
// the notifications' status, those the page shows through the
// browser, and the messages whose sound it plays alone;
// and Relay's status, the device this computer's sound goes to.
// handle takes each of the page's own messages.
type pageServer struct {
	view    func(context.Context) (densView, error)
	changes <-chan struct{}
	calls   *pageCalls
	stream  <-chan denclient.PageEvent
	keys    <-chan shortcuts.Event
	notes   <-chan notify.Event
	relay   <-chan relay.Status
	handle  func(context.Context, pageMessage)
	times   pageTimes
}

// serve writes to a page's stream, and reads from it, until it closes, and
// returns why: the first cause, since closing the stream brings on the
// rest. ctx ends as the service stops.
func (p pageServer) serve(ctx context.Context, c *websocket.Conn) string {
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	// The reader hands over its cause before it ends ctx.
	ended := make(chan string, 1)
	go p.read(ctx, cancel, c, ended)
	endedBy := func() string {
		select {
		case why := <-ended:
			return why
		default:
			return "the service is stopping"
		}
	}
	write := func(t string, d any) string {
		data, err := json.Marshal(map[string]any{"t": t, "d": d})
		if err != nil {
			return "a message didn't encode"
		}
		wctx, wcancel := context.WithTimeout(ctx, p.times.write)
		err = c.Write(wctx, websocket.MessageText, data)
		wcancel()
		// A write that runs out of time closes the stream, which the
		// reader may hear first, so the write's own deadline comes first.
		switch {
		case err == nil:
			return ""
		case errors.Is(err, context.DeadlineExceeded):
			return "a write stalled"
		case ctx.Err() != nil:
			return endedBy()
		}
		// A page that closes its end can fail a write just before the
		// reader hears it close, which says more.
		select {
		case why := <-ended:
			return why
		case <-time.After(closeHeard):
			return "a write failed"
		}
	}
	send := func() string {
		v, err := p.view(ctx)
		if err != nil {
			if ctx.Err() != nil {
				return endedBy()
			}
			return "its dens view failed"
		}
		return write("dens", v)
	}
	if why := send(); why != "" {
		return why
	}
	// The page fell behind once a feed closes; it reloads everything when
	// it reconnects.
	behind := func() string {
		c.Close(websocket.StatusTryAgainLater, "fell behind")
		return "it fell behind"
	}
	ping := time.NewTicker(p.times.ping)
	defer ping.Stop()
	for {
		var why string
		select {
		case <-ctx.Done():
			return endedBy()
		case <-p.changes:
			why = send()
		case e := <-p.calls.queue:
			why = write("call", e)
		case <-p.calls.roomed:
			// The call's events queued before go first, so a room's state
			// never overtakes its call's end.
			for range len(p.calls.queue) {
				if why = write("call", <-p.calls.queue); why != "" {
					break
				}
			}
			if e, ok := p.calls.takeRoom(); ok && why == "" {
				why = write("call", e)
			}
		case e, ok := <-p.stream:
			if !ok {
				return behind()
			}
			why = write("den", e)
		case e, ok := <-p.keys:
			if !ok {
				return behind()
			}
			// The voice keys' status, and the helper's presses during a
			// call, which only the page holding it acts on.
			if e.Press != nil {
				why = write("key", e.Press)
			} else {
				why = write("keys", e.Status)
			}
		case e, ok := <-p.notes:
			if !ok {
				return behind()
			}
			switch {
			case e.Show != nil:
				why = write("notify", e.Show)
			case e.Withdraw != nil:
				why = write("unnotify", map[string][]string{"keys": e.Withdraw})
			case e.Sound != nil:
				why = write("sound", e.Sound)
			case e.Status != nil:
				why = write("notifications", e.Status)
			}
		case st, ok := <-p.relay:
			if !ok {
				return behind()
			}
			why = write("relay", st)
		case <-ping.C:
			pctx, pcancel := context.WithTimeout(ctx, p.times.pong)
			err := c.Ping(pctx)
			pcancel()
			if err != nil {
				if ctx.Err() != nil {
					return endedBy()
				}
				return "a ping went unanswered"
			}
		}
		if why != "" {
			return why
		}
	}
}

// read hands the page's messages to handle until the stream closes, and
// then over ended why it closed, unless ctx ended first: a page that goes
// away, as when its tab closes or reloads, closes it with 1001.
func (p pageServer) read(ctx context.Context, cancel context.CancelFunc, c *websocket.Conn, ended chan<- string) {
	defer cancel()
	// Room for a call's answer, which messages are otherwise far below.
	c.SetReadLimit(denproto.MaxClientFrame)
	for {
		_, data, err := c.Read(ctx)
		if err != nil {
			if ctx.Err() == nil {
				switch code := websocket.CloseStatus(err); {
				case code == websocket.StatusGoingAway:
					ended <- "the page went away"
				case code >= 0:
					ended <- fmt.Sprintf("the page closed it with %d", code)
				default:
					ended <- "the connection broke"
				}
			}
			return
		}
		var msg pageMessage
		if json.Unmarshal(data, &msg) != nil {
			continue
		}
		p.handle(ctx, msg)
	}
}

// pageMessage is what the page sends on its event stream: the channel it
// shows in a den ("focus", with an empty channel for none), typing, and
// its call: joining or resuming it, answering the den's offers, asking for
// an ICE restart, muting, sharing its screen and watching others',
// holding push to talk and its notes for the log, playing one of the
// den's sounds, asking for its keys again, and leaving, and its room's
// frames, watch.*, each with its body as the wire has it in room;
// "page", whether it's on screen and whether the browser
// lets it notify; and "relay.key", a press of the call's button on a page
// that holds no call, for the call another of the member's devices holds.
type pageMessage struct {
	T string `json:"t"`
	D struct {
		Den      string              `json:"den"`
		Channel  string              `json:"channel"`
		Muted    bool                `json:"muted"`
		Deafened bool                `json:"deafened"`
		Away     bool                `json:"away"`
		Resume   bool                `json:"resume"`
		Sealed   bool                `json:"sealed"`
		Version  int                 `json:"version"`
		SDP      string              `json:"sdp"`
		On       bool                `json:"on"`
		Sound    bool                `json:"sound"`
		MemberID string              `json:"member_id"`
		SoundID  string              `json:"sound_id"`
		Note     *denclient.CallNote `json:"note"`
		Visible  bool                `json:"visible"`
		Allowed  bool                `json:"allowed"`
		Color    string              `json:"color"`
		Action   string              `json:"action"`
		Down     bool                `json:"down"`
		Room     json.RawMessage     `json:"room"`
	} `json:"d"`
}

// marks are the member's marks in their call, as a join or a mute gives
// them.
func (msg pageMessage) marks() denproto.VoiceMute {
	return denproto.VoiceMute{Muted: msg.D.Muted, Deafened: msg.D.Deafened, Away: msg.D.Away}
}

// pageMessage acts on one of the page's messages.
func (rt *router) pageMessage(ctx context.Context, page string, msg pageMessage, deliver func(denclient.CallEvent)) {
	switch msg.T {
	case "focus":
		rt.a.Dens.SetFocus(page, msg.D.Den, msg.D.Channel)
		rt.a.Notify.Focus(page, msg.D.Den, msg.D.Channel)
	case "page":
		rt.a.Notify.SetPage(page, msg.D.Visible, msg.D.Allowed)
	case "bars":
		// The page's background, for the Android app's bars; a
		// color that isn't one goes nowhere.
		_ = rt.a.SetBars(msg.D.Color)
	case "typing":
		_ = rt.a.Dens.Typing(msg.D.Den, msg.D.Channel)
	case "voice.join":
		opts := denclient.JoinOptions{Marks: msg.marks(), Resume: msg.D.Resume, Sealed: msg.D.Sealed}
		if rt.a.Dens.JoinCall(ctx, page, msg.D.Den, msg.D.Channel, opts, deliver) != nil {
			deliver(denclient.CallEvent{DenID: msg.D.Den, Channel: msg.D.Channel, Ended: denproto.VoiceNotFound})
		}
	case "voice.keys":
		rt.a.Dens.CallKeysAgain(page, msg.D.Den)
	case "voice.answer":
		rt.a.Dens.AnswerCall(page, msg.D.Den, msg.D.Version, msg.D.SDP)
	case "voice.restart":
		rt.a.Dens.RestartCall(ctx, page, msg.D.Den)
	case "voice.mute":
		rt.a.Dens.MuteCall(page, msg.D.Den, msg.marks())
	case "voice.share":
		rt.a.Dens.ShareCall(page, msg.D.Den, msg.D.On, msg.D.Sound)
	case "voice.watch":
		rt.a.Dens.WatchCall(page, msg.D.Den, msg.D.MemberID, msg.D.On)
	case "voice.talk":
		rt.a.Dens.TalkCall(page, msg.D.Den, msg.D.On)
	case "voice.sound":
		rt.a.Dens.PlaySound(page, msg.D.Den, msg.D.SoundID)
	case "voice.note":
		if msg.D.Note != nil {
			rt.a.Dens.NoteCall(page, msg.D.Den, msg.D.Channel, *msg.D.Note)
		}
	case "voice.leave":
		rt.a.Dens.LeaveCall(page, msg.D.Den)
	case "relay.key":
		rt.a.Shortcuts.PagePress(shortcuts.Press{Action: msg.D.Action, Down: msg.D.Down})
	default:
		if denproto.WatchFrame(msg.T) {
			rt.a.Dens.SendRoom(page, msg.D.Den, msg.T, msg.D.Room)
		}
	}
}

type joinBody struct {
	Username    string `json:"username"`
	DisplayName string `json:"display_name"`
	Password    string `json:"password"`
}

func (b joinBody) request() denclient.JoinRequest {
	return denclient.JoinRequest{Username: b.Username, DisplayName: b.DisplayName, Password: b.Password}
}

// handleCreateDen creates the den this install hosts and joins it as the
// owner, over loopback. If the den exists but the owner never joined (the
// first attempt failed), it issues a fresh owner invite and joins with it.
func (rt *router) handleCreateDen(w http.ResponseWriter, r *http.Request) {
	var body struct {
		joinBody
		Name string `json:"name"`
		URL  string `json:"url"`
	}
	if !decodeJSON(w, r, &body) {
		return
	}
	if state := rt.a.Hosting.State(); !state.Serving {
		message := "Hosting is off. Turn it on in the settings first."
		if state.Problem != "" {
			message = state.Problem
		}
		jsonError(w, http.StatusConflict, message)
		return
	}
	// Check everything the member typed before creating anything.
	if _, err := denproto.NormalizeUsername(body.Username); err != nil {
		jsonError(w, http.StatusBadRequest, err.Error())
		return
	}
	if _, err := denproto.CleanName(body.DisplayName, denproto.MaxNameRunes); err != nil {
		jsonError(w, http.StatusBadRequest, "Display name: "+err.Error())
		return
	}
	if err := vault.ValidatePassword(body.Password); err != nil {
		jsonError(w, http.StatusBadRequest, err.Error())
		return
	}
	var code []byte
	var err error
	if _, created := rt.a.Den.Info(); created {
		code, err = rt.a.Den.SetupInvite(r.Context())
	} else {
		if _, err := denproto.CleanName(body.Name, denproto.MaxNameRunes); err != nil {
			jsonError(w, http.StatusBadRequest, "Den name: "+err.Error())
			return
		}
		address, err := denproto.ReadDenURL(body.URL)
		if err != nil {
			jsonError(w, http.StatusBadRequest, err.Error())
			return
		}
		code, err = rt.a.Den.Create(r.Context(), body.Name, address)
		if err != nil {
			xhttp.Error(r.Context(), w, err)
			return
		}
	}
	if err != nil {
		xhttp.Error(r.Context(), w, err)
		return
	}
	joined, err := rt.a.Dens.JoinOwn(r.Context(), code, body.request())
	if err != nil {
		rt.denError(w, r, err)
		return
	}
	writeJSON(w, joined)
}

func (rt *router) handlePreview(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Invite string `json:"invite"`
	}
	if !decodeJSON(w, r, &body) {
		return
	}
	info, err := rt.a.Dens.Preview(r.Context(), body.Invite)
	if err != nil {
		rt.denError(w, r, err)
		return
	}
	writeJSON(w, map[string]any{"den": map[string]string{"name": info.Name, "url": info.URL}})
}

func (rt *router) handleJoin(w http.ResponseWriter, r *http.Request) {
	var body struct {
		joinBody
		Invite string `json:"invite"`
	}
	if !decodeJSON(w, r, &body) {
		return
	}
	joined, err := rt.a.Dens.Join(r.Context(), body.Invite, body.request())
	if err != nil {
		rt.denError(w, r, err)
		return
	}
	writeJSON(w, joined)
}

func (rt *router) handleCreateInvite(w http.ResponseWriter, r *http.Request) {
	var body denproto.InviteCreateRequest
	if !decodeJSON(w, r, &body) {
		return
	}
	invite, inv, err := rt.a.Dens.CreateInvite(r.Context(), chi.URLParam(r, "den"), body)
	if err != nil {
		rt.denError(w, r, err)
		return
	}
	inv.Code = nil
	writeJSON(w, map[string]any{"invite": invite, "details": inv})
}

func (rt *router) handleInvites(w http.ResponseWriter, r *http.Request) {
	list, err := rt.a.Dens.Invites(r.Context(), chi.URLParam(r, "den"))
	if err != nil {
		rt.denError(w, r, err)
		return
	}
	writeJSON(w, map[string]any{"invites": list})
}

func (rt *router) handleRevokeInvite(w http.ResponseWriter, r *http.Request) {
	if err := rt.a.Dens.RevokeInvite(r.Context(), chi.URLParam(r, "den"), chi.URLParam(r, "invite")); err != nil {
		rt.denError(w, r, err)
		return
	}
	writeJSON(w, map[string]bool{"ok": true})
}

// handleDenSettings changes the name or public address of a den the member
// owns. Invites made afterwards carry the new address.
func (rt *router) handleDenSettings(w http.ResponseWriter, r *http.Request) {
	var body denproto.DenUpdateRequest
	if !decodeJSON(w, r, &body) {
		return
	}
	if body.Name != nil {
		if _, err := denproto.CleanName(*body.Name, denproto.MaxNameRunes); err != nil {
			jsonError(w, http.StatusBadRequest, "Den name: "+err.Error())
			return
		}
	}
	if body.URL != nil {
		address, err := denproto.ReadDenURL(*body.URL)
		if err != nil {
			jsonError(w, http.StatusBadRequest, err.Error())
			return
		}
		body.URL = &address
	}
	if err := rt.a.Dens.UpdateDen(r.Context(), chi.URLParam(r, "den"), body); err != nil {
		rt.denError(w, r, err)
		return
	}
	writeJSON(w, map[string]bool{"ok": true})
}

// handleRetentionPreview says what a retention period of ?days= would
// delete now, for the owner's settings.
func (rt *router) handleRetentionPreview(w http.ResponseWriter, r *http.Request) {
	days, err := strconv.Atoi(r.URL.Query().Get("days"))
	if err != nil {
		jsonError(w, http.StatusBadRequest, "Retention is a number of days.")
		return
	}
	p, err := rt.a.Dens.RetentionPreview(r.Context(), chi.URLParam(r, "den"), days)
	if err != nil {
		rt.denError(w, r, err)
		return
	}
	writeJSON(w, p)
}

// handleCheckAddress reaches a den at its public address from here.
func (rt *router) handleCheckAddress(w http.ResponseWriter, r *http.Request) {
	if err := rt.a.Dens.CheckAddress(r.Context(), chi.URLParam(r, "den")); err != nil {
		rt.denError(w, r, err)
		return
	}
	writeJSON(w, map[string]bool{"ok": true})
}

// handleAddress gives a den that moved its new address.
func (rt *router) handleAddress(w http.ResponseWriter, r *http.Request) {
	var body struct {
		URL string `json:"url"`
	}
	if !decodeJSON(w, r, &body) {
		return
	}
	status, err := rt.a.Dens.Relocate(r.Context(), chi.URLParam(r, "den"), body.URL)
	if errors.Is(err, denproto.ErrWrongIdentity) {
		jsonError(w, http.StatusBadGateway, "The server at that address can't prove it is this den.")
		return
	}
	if err != nil {
		rt.denError(w, r, err)
		return
	}
	writeJSON(w, status)
}

func jsonError(w http.ResponseWriter, status int, msg string) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(map[string]string{"error": msg})
}

// denError explains a failed den operation to the member. A den's own
// messages are never shown verbatim: dens are other people's servers.
func (rt *router) denError(w http.ResponseWriter, r *http.Request, err error) {
	var input *denclient.InputError
	var moved *denclient.MovedError
	var perr *denproto.Error
	// A network failure is one of net's own errors, or the HTTP client's,
	// or a deadline waiting on the den, never just anything with
	// net.Error's methods: a syscall.Errno has them, and wrapped in a
	// failure on this computer, as the media worker not starting, it isn't
	// a den out of reach.
	var opErr *net.OpError
	var dnsErr *net.DNSError
	var urlErr *url.Error
	switch {
	case errors.As(err, &input):
		jsonError(w, http.StatusBadRequest, input.Error())
	case errors.Is(err, denclient.ErrAlreadyJoined):
		jsonError(w, http.StatusConflict, "You're already in this den on this computer.")
	case errors.Is(err, denclient.ErrUnknownDen):
		jsonError(w, http.StatusNotFound, "You haven't joined that den.")
	case errors.Is(err, denclient.ErrNotStarted), errors.Is(err, denclient.ErrOffline):
		jsonError(w, http.StatusServiceUnavailable, err.Error())
	case errors.Is(err, denclient.ErrTooLarge):
		jsonError(w, http.StatusRequestEntityTooLarge, "This file is larger than this den allows.")
	case errors.As(err, &moved) && errors.Is(err, denclient.ErrMoveRefused):
		jsonError(w, http.StatusBadGateway, "This den says it moved to "+moved.URL+", which Dens won't follow: the address is on this computer, or plain http.")
	case errors.As(err, &moved):
		jsonError(w, http.StatusBadGateway, "This den moved to "+moved.URL+", which can't be reached from here right now.")
	case errors.Is(err, denproto.ErrWrongIdentity):
		rt.a.Log.Warnf("den identity check failed: %v", err)
		jsonError(w, http.StatusBadGateway, "This server can't prove it is the den the invite was made for. "+
			"Don't join it; ask whoever sent the invite.")
	case errors.As(err, &perr):
		jsonError(w, http.StatusBadGateway, denMessage(perr))
	case errors.As(err, &urlErr), errors.As(err, &opErr), errors.As(err, &dnsErr), errors.Is(err, context.DeadlineExceeded):
		jsonError(w, http.StatusBadGateway, denclient.Explain(err))
	default:
		xhttp.Error(r.Context(), w, err)
	}
}

func denMessage(e *denproto.Error) string {
	switch e.Code {
	case denproto.CodeInviteInvalid:
		return "This invite has expired, was revoked, or was already used. Ask for a new one."
	case denproto.CodeUsernameTaken:
		return "That username is taken on this den."
	case denproto.CodeSoundNameTaken:
		return "Another sound in this den has that name."
	case denproto.CodeEmojiNameTaken:
		return "Another emoji in this den has that name."
	case denproto.CodeRoleNameTaken:
		return "Another role in this den has that name."
	case denproto.CodeCollectionNameTaken:
		return "Another collection here already has that name."
	case denproto.CodeRateLimited:
		return "The den asked us to slow down. Try again in a minute."
	case denproto.CodeProtocolUnsupported:
		return "This den runs a version of Dens that can't talk to this one."
	case denproto.CodeDenNotCreated:
		return "That den isn't set up yet."
	case denproto.CodeForbidden:
		return "You're not allowed to do that on this den."
	case denproto.CodeBanned:
		return "You're banned from this den."
	case denproto.CodeInvalidField:
		return "The den rejected one of the details you entered."
	case denproto.CodeNotFound:
		return "That doesn't exist on the den any more."
	case denproto.CodeTooLarge:
		return "This file is larger than this den allows."
	case denproto.CodeUnsupportedType:
		return "This den won't take this kind of file."
	case denproto.CodeQuotaExceeded:
		return "You've used all the upload space this den gives each member. Deleting messages with files makes room."
	case denproto.CodeDenFull:
		return "This den is out of space for uploads. Its owner can make room."
	case denproto.CodeWrongPassword:
		return "That password or recovery code isn't right."
	case denproto.CodeCallHeld:
		return "Their connection just dropped, so their call can't be moved yet. Try again in a moment."
	case denproto.CodeCallFull:
		return "That call is full."
	}
	if msg, ok := denclient.ExplainStatus(e); ok {
		return msg
	}
	return "The den refused the request (" + denclient.ShownCode(e) + ")."
}

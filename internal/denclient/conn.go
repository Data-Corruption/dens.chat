package denclient

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"math/rand/v2"
	"net/http"
	"net/url"
	"slices"
	"strconv"
	"sync"
	"sync/atomic"
	"time"

	"github.com/Data-Corruption/dens.chat/internal/denproto"
	"github.com/Data-Corruption/dens.chat/internal/notify"

	"github.com/coder/websocket"
)

// State is where a den connection stands.
type State string

const (
	StateConnecting State = "connecting"
	StateConnected  State = "connected"
	StateOffline    State = "offline" // retrying
	StateRevoked    State = "revoked" // this device can't sign in any more
	StateRemoved    State = "removed" // left, removed or banned from the den
)

// Status describes a joined den and its connection, for the page.
// Fingerprint is the start of the den's ID, for members to compare.
type Status struct {
	DenID       string `json:"den_id"`
	Fingerprint string `json:"fingerprint"`
	Name        string `json:"name"`
	URL         string `json:"url"`
	Username    string `json:"username"`
	DisplayName string `json:"display_name"`
	Role        string `json:"role"`
	Own         bool   `json:"own"`
	State       State  `json:"state"`
	Error       string `json:"error,omitempty"`
	Since       int64  `json:"since"`
	// Seal says this device holds the member's DM seal here; Requests are
	// sign-ins on new devices waiting for their approval.
	Seal     bool          `json:"seal"`
	Requests []RequestView `json:"requests,omitempty"`
	// Retention is the days the den keeps a message, as last heard, or 0
	// for ever.
	Retention int `json:"retention,omitempty"`
	// Unread counts the channels and DMs with messages the member hasn't
	// read, and Mentions the mentions waiting in them, every message in a
	// DM among them.
	Unread   int `json:"unread,omitempty"`
	Mentions int `json:"mentions,omitempty"`
	// DMUnread counts the DMs among Unread, and DMMentions the messages
	// waiting in them among Mentions: the page's DMs slot shows those, and
	// a den's tile the rest.
	DMUnread   int `json:"dm_unread,omitempty"`
	DMMentions int `json:"dm_mentions,omitempty"`
	// InCalls counts the members in the den's calls that the member sees,
	// and is 0 unless the den is connected, since calls kept from before
	// a drop are stale.
	InCalls int `json:"in_calls,omitempty"`
	// Icon is the ID of the den's icon's file, once this device holds a
	// copy it checked is a still image, which GET
	// /api/dens/{den}/files/{icon} serves; "" with none, or until then.
	Icon string `json:"icon,omitempty"`
	// Link is the member's link here: "on", the row on and opened or
	// written here; "off"; "key", wanted on without the DM recovery key
	// here; "taken", the den refused the key as another account's; "old",
	// a den that keeps no link rows; or "" with no answer given or nothing
	// known yet. A den away shows what's remembered. StartOver says Start
	// over everywhere waits to finish here.
	Link      string `json:"link,omitempty"`
	StartOver bool   `json:"start_over,omitempty"`
}

var errDialUnauthorized = errors.New("the den no longer accepts this session")

// conn keeps one joined den connected.
type conn struct {
	m   *Manager
	j   *joined
	api *api
	own bool

	mu      sync.Mutex
	profile Profile
	den     *denState // nil until the first ready
	state   State
	errMsg  string
	since   time.Time
	token   denproto.Bytes
	expires time.Time

	loginMu sync.Mutex

	// ws is the open socket, for frames to the den; focus is the channels
	// pages here show, which the den hears on every (re)connection.
	ws    *websocket.Conn
	focus []string

	// follows holds the checks of the den's new addresses to one a
	// minute.
	follows followGate

	// marked is the unread channels and mentions, and the members in
	// calls, the den's status last said, so a change to them updates the
	// pages' dens list.
	marked marks
	// telling lets one telling of the pages run at a time, so read states
	// reach them in the order they were taken.
	telling sync.Mutex

	// The den's icon. Guarded by mu: iconKept is the file this device
	// holds a copy of that it checked is an icon, which the status names
	// while the den names it too, and iconRefused one that didn't check,
	// which isn't fetched again. iconDue wakes iconWork, and iconMu lets
	// one read of the file run at a time.
	iconKept    string
	iconRefused string
	iconMu      sync.Mutex
	iconDue     chan struct{}

	stop context.CancelFunc // ends run, when the den is forgotten
	done chan struct{}      // closed when run has returned
	wake chan struct{}      // cuts a wait between reconnects short

	// DMs: the DM files the messages this service opened name, by file
	// and then message, and how many; files uploaded for DMs, waiting to
	// be sent; and sign-ins this device is approving, or approved, whose
	// digits the new device may still be waiting for.
	dmFiles   map[string]map[int64]dmFile
	dmFileN   int
	uploads   map[string]dmUpload
	approvals map[string]*approval
	approved  map[string]RequestView

	// kept are the two versions of each photo waiting to be sent, by its
	// upload's ID.
	kept map[string]*kept

	// The cache: what the files of channels' messages the page got
	// are on; the latest snapshot's say on what the cache keeps, for its
	// worker; and the worker's wake.
	owners    map[string]fileOwner
	readySync *pendingSync
	syncDue   chan struct{}
	// saving orders the saves of the den's state, which the worker makes
	// and a snapshot that drops the cache does, so an earlier one can't
	// land over a later.
	saving sync.Mutex
	// The den's emoji: one fill of the cache with their files at a
	// time, and the worker's wake for one.
	fillMu  sync.Mutex
	fillDue chan struct{}
	// The connection's generation, new with each snapshot, in
	// which a run of messages that reached a channel's newest still does;
	// where the kept list of members stands, and whether the state and
	// the members changed since the cache last kept them.
	gen          atomic.Int64
	members      *membersCursor
	stateDirty   bool
	membersDirty bool
	// tallies are the latest events applied that change a message without
	// its revision, reactions' and polls', which what the
	// den sends of a message after a request they came during takes again.
	tallies tallyRing

	// Identities, guarded by mu: the identities this member's Dens
	// kept here, and the den's revision of their record this device last
	// read or wrote; the hash of this member's own, which the seal makes;
	// why each signed key can't be read, "" when it can, until what was
	// kept changes; and the signed keys opened here, sealed with the seal.
	// idDue wakes idWork.
	ids      *keptIdentities
	ownHash  denproto.Bytes
	verdicts map[string]string
	copies   map[string]denproto.Bytes
	idDue    chan struct{}
	// labelDue wakes labelWork.
	labelDue chan struct{}
	// speaking is the protocol's version the socket was opened at, which
	// only the run goroutine touches.
	speaking int
	// keptKinds are the kinds of channels a kept state that didn't read
	// held, for the first snapshot, where no state stands to carry them.
	keptKinds map[string]string

	// The link. linkMu covers a read of the member's row, the decision and
	// the write, and is taken before the manager's linkMu; linkSaving
	// orders the saves of what's remembered; linkDue wakes the pass.
	// Guarded by mu: linkGen is the generation whose connection the row was
	// last read in, linkRow that row, and linkOpened the count of its copy
	// where it was on and opened here; linkWrote the write made in which
	// connection; linkTaken that the den refused the key as another
	// account's; linkWaiting that a write waits for a key; linked the key
	// of each member whose proof checks, and linkVerdicts what each proof
	// came to; and linksKept that the members held came whole from the den
	// since this build kept their links.
	linkMu       sync.Mutex
	linkSaving   sync.Mutex
	linkDue      chan struct{}
	linkGen      int64
	linkRow      denproto.Link
	linkOpened   int64
	linkWrote    linkWritten
	linkTaken    bool
	linkWaiting  bool
	linked       map[string]string
	linkVerdicts map[string]linkVerdict
	linksKept    bool

	// Only the run goroutine touches these, and sentMembers, the cursor
	// this socket's upgrade named.
	epoch       string
	seq         uint64
	sentMembers *membersCursor
}

// membersCursor is where a list of members stands: the den's sync epoch
// and version it's current as of.
type membersCursor struct {
	epoch   denproto.Bytes
	version int64
}

func (c *conn) status() Status {
	c.mu.Lock()
	defer c.mu.Unlock()
	s := Status{
		DenID: c.j.denID.String(), Fingerprint: denproto.Fingerprint(c.j.denID), Name: c.profile.Name, URL: c.profile.URL,
		Username: c.profile.Member.Username, DisplayName: c.profile.Member.DisplayName, Role: c.profile.Member.Role,
		Own: c.own, State: c.state, Error: c.errMsg, Since: c.since.UnixMilli(),
		Seal: c.j.seal != nil, Requests: c.requestsLocked(),
		Link: c.linkStateLocked(), StartOver: c.j.link != nil && c.j.link.StartOver && c.state != StateRemoved && c.state != StateRevoked,
	}
	if c.den != nil {
		s.Retention = c.den.retention
		m := c.den.marks()
		s.Unread, s.Mentions = m.unread, m.mentions
		s.DMUnread, s.DMMentions = m.dmUnread, m.dmMentions
		// The calls kept from before a drop are stale.
		if c.state == StateConnected {
			s.InCalls = m.inCalls
		}
		s.Icon = c.iconLocked()
	}
	return s
}

// remarkLocked notes the den's marks as they are now, and reports whether
// they changed since its status last said. c.mu is held.
func (c *conn) remarkLocked() bool {
	if c.den == nil {
		return false
	}
	m := c.den.marks()
	changed := m != c.marked
	c.marked = m
	return changed
}

func (c *conn) setState(state State, msg string) {
	c.mu.Lock()
	changed := c.state != state || c.errMsg != msg
	out := func(s State) bool { return s == StateRemoved || s == StateRevoked }
	regroup := out(c.state) != out(state)
	if changed {
		c.state, c.errMsg, c.since = state, msg, time.Now()
	}
	c.mu.Unlock()
	// A den this device is out of counts for nothing in the people.
	if regroup {
		c.m.regroup()
	}
	if changed {
		c.m.notify()
	}
}

// run keeps the den connected until ctx ends or the device is revoked.
func (c *conn) run(ctx context.Context) {
	b := backoff{min: 500 * time.Millisecond, max: 30 * time.Second}
	for ctx.Err() == nil {
		if _, err := c.session(ctx); err != nil {
			if ctx.Err() != nil {
				return
			}
			if revoked(err) {
				c.logf(true, "it no longer accepts this device")
				c.setState(StateRevoked, "This den no longer accepts this device.")
				c.dropCache()
				return
			}
			c.logf(false, "couldn't sign in: %s", unreached(err))
			c.setState(StateOffline, describe(err))
			c.pause(ctx, b.next())
			continue
		}
		connectedAt, code, why, err := c.stream(ctx)
		if ctx.Err() != nil {
			return
		}
		// Why the connection closed goes to the log at info, with how long
		// it was up, by the wall clock. One that never came up
		// goes at debug, since a den that's down fails every half minute.
		up := c.m.wall().Sub(connectedAt)
		if connectedAt.IsZero() {
			c.logf(false, "couldn't connect: %s", why)
		} else {
			c.logf(true, "its connection closed after %s: %s", up.Round(time.Second), why)
		}
		if !connectedAt.IsZero() && up >= time.Minute {
			b.reset()
		}
		var wait time.Duration
		msg := describe(err)
		switch {
		case code == websocket.StatusServiceRestart:
			// Spread 500 clients out instead of reconnecting at once.
			wait = jitter(500*time.Millisecond, 5*time.Second)
			msg = "The den is restarting."
		case code == denproto.CloseSessionExpired, errors.Is(err, errDialUnauthorized):
			c.dropToken()
			wait = b.next()
		case code == denproto.CloseRevoked:
			c.setState(farewell(err))
			c.dropCache()
			return
		case code == denproto.CloseTooSlow:
		case code == denproto.CloseRateLimited:
			wait = jitter(10*time.Second, 30*time.Second)
		default:
			wait = b.next()
		}
		c.setState(StateOffline, msg)
		c.pause(ctx, wait)
	}
}

// logf logs a line about the den's connection, at info or at debug,
// naming the den by its ID as the page shows it, and its name.
func (c *conn) logf(info bool, format string, args ...any) {
	s := c.status()
	args = append([]any{s.Fingerprint, s.Name}, args...)
	if info {
		c.m.log.Infof("Den %s, %q: "+format, args...)
	} else {
		c.m.log.Debugf("Den %s, %q: "+format, args...)
	}
}

// pause waits between reconnects, or until poked.
func (c *conn) pause(ctx context.Context, d time.Duration) {
	t := time.NewTimer(d)
	defer t.Stop()
	select {
	case <-ctx.Done():
	case <-t.C:
	case <-c.wake:
	}
}

// poke has the den reconnect now rather than after its backoff, as when
// the member gives it a new address.
func (c *conn) poke() {
	select {
	case c.wake <- struct{}{}:
	default:
	}
}

// farewell describes a den closing the socket for good, by its reason.
func farewell(err error) (State, string) {
	var ce websocket.CloseError
	if errors.As(err, &ce) {
		switch ce.Reason {
		case denproto.CloseReasonBanned:
			return StateRemoved, "You were banned from this den."
		case denproto.CloseReasonRemoved:
			return StateRemoved, "You were removed from this den."
		case denproto.CloseReasonLeft:
			return StateRemoved, "You left this den."
		case denproto.CloseReasonKeyRevoked:
			return StateRevoked, "This device was signed out of this den. Sign in again with your den password."
		case denproto.CloseReasonPasswordChanged:
			return StateRevoked, "Your den password was changed on another device, which signed this one out. " +
				"Sign in again with the new password; if you didn't change it, use a recovery code."
		case denproto.CloseReasonStartedOver:
			return StateRevoked, "You reset your DM recovery key on another device, which signed this one out. " +
				"Sign in again, and approve it from that device."
		}
	}
	return StateRevoked, "This den no longer accepts this device. Sign in again with your den password."
}

func revoked(err error) bool {
	return denproto.IsCode(err, denproto.CodeUnauthorized) || denproto.IsCode(err, denproto.CodeKeyRevoked) ||
		denproto.IsCode(err, denproto.CodeBanned)
}

func describe(err error) string {
	if err == nil {
		return ""
	}
	var moved *MovedError
	if errors.As(err, &moved) {
		return "The den moved to " + moved.URL + ". " + describe(moved.Err)
	}
	var perr *denproto.Error
	if errors.As(err, &perr) {
		switch perr.Code {
		case denproto.CodeProtocolUnsupported:
			return "This den needs a newer or older Dens."
		case denproto.CodeRateLimited:
			return "The den asked us to slow down."
		case denproto.CodeDenNotCreated:
			return "The den isn't set up yet."
		}
		if msg, ok := ExplainStatus(perr); ok {
			return msg
		}
		return "The den refused the connection (" + ShownCode(perr) + ")."
	}
	switch {
	case errors.Is(err, denproto.ErrWrongIdentity):
		return "The server at the den's address can't prove it is this den."
	case errors.Is(err, ErrMoveRefused):
		return "Dens won't follow it there: the address is on this computer, or plain http."
	case errors.Is(err, errFollowLater):
		return "Dens checks a den's new address once a minute."
	}
	return Explain(err)
}

// wall reads the wall clock without Go's monotonic reading: Go measures
// between two times by their monotonic readings when both hold one, and
// the monotonic clock stops while a phone sleeps (android.md's A phone
// sleeps). A session's expiry, and how long a connection lasted, go by the
// wall clock alone.
func (m *Manager) wall() time.Time { return m.Now().Round(0) }

// session returns a token that is valid for at least a minute, signing in
// again when needed. Page requests and the socket share it.
func (c *conn) session(ctx context.Context) (denproto.Bytes, error) {
	valid := func() denproto.Bytes {
		c.mu.Lock()
		defer c.mu.Unlock()
		if c.token != nil && c.expires.Sub(c.m.wall()) > c.m.MinTokenLife {
			return c.token
		}
		return nil
	}
	if t := valid(); t != nil {
		return t, nil
	}
	c.loginMu.Lock()
	defer c.loginMu.Unlock()
	if t := valid(); t != nil {
		return t, nil
	}
	a, nonce, err := c.challenge(ctx)
	if err != nil {
		return nil, err
	}
	keyID := denproto.ID(c.j.key.Public())
	var resp denproto.SessionResponse
	err = a.call(ctx, http.MethodPost, "/api/auth/login", nil, denproto.LoginRequest{
		KeyID: keyID, Nonce: nonce, Proof: c.j.key.Sign(denproto.ProofMessage(c.j.denID, keyID, nonce)),
	}, &resp)
	if err != nil {
		return nil, err
	}
	if err := denproto.Size("token", resp.Token, denproto.TokenSize); err != nil {
		return nil, err
	}
	c.setToken(resp.Token, time.UnixMilli(resp.ExpiresAt))
	return resp.Token, nil
}

func (c *conn) setToken(token denproto.Bytes, expires time.Time) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.token, c.expires = token, expires
}

func (c *conn) dropToken() {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.token = nil
}

func (c *conn) expiry() time.Time {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.expires
}

// remote is where the den is reached, which changes when it moves.
func (c *conn) remote() *api {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.api
}

// challenge gets a nonce from the den, following it to a new address it
// signs and keeping that address from then on.
func (c *conn) challenge(ctx context.Context) (*api, denproto.Bytes, error) {
	old := c.remote()
	a, nonce, _, err := old.reach(ctx, c.j.denID, &c.follows)
	if err != nil || a == old {
		return a, nonce, err
	}
	return a, nonce, c.moveTo(ctx, a)
}

// moveTo keeps a den's new address, where it has just proven itself.
func (c *conn) moveTo(ctx context.Context, a *api) error {
	c.mu.Lock()
	c.api = a
	p := c.profile
	p.URL = a.base
	c.profile = p
	c.mu.Unlock()
	c.m.log.Infof("A den moved to a new address")
	c.m.notify()
	return updateProfile(ctx, c.m.db, c.m.v, c.j.denID, p)
}

// call makes an authenticated request, signing in again once if the den
// no longer accepts the token.
func (c *conn) call(ctx context.Context, method, path string, req, resp any) error {
	token, err := c.session(ctx)
	if err != nil {
		return err
	}
	err = c.remote().call(ctx, method, path, token, req, resp)
	if denproto.IsCode(err, denproto.CodeUnauthorized) {
		c.dropToken()
		if token, err = c.session(ctx); err != nil {
			return err
		}
		err = c.remote().call(ctx, method, path, token, req, resp)
	}
	return err
}

// dialSocket opens the den's socket at the protocol's version the den and
// this build share, as far as the client knows, and returns that version.
// Where the den's answer shows they share another, as a den that updated
// since the client last heard from it, or an older one that refuses this
// build's, it dials again, once, at that one: a socket keeps the version it
// opened at, so one left at an older version would go without notes until
// it next reconnected.
func dialSocket(ctx context.Context, a *api, u string, token denproto.Bytes, opts websocket.DialOptions) (*websocket.Conn, *http.Response, int, error) {
	for attempt := 0; ; attempt++ {
		opts.HTTPHeader = http.Header{}
		a.headers(opts.HTTPHeader, token)
		speaking := a.speaks()
		ws, resp, err := websocket.Dial(ctx, u, &opts)
		// The den's range, so the next upgrade goes at a version it speaks.
		changed := resp != nil && a.heard(resp.Header)
		if attempt > 0 || !changed || a.speaks() == speaking {
			return ws, resp, speaking, err
		}
		if ws != nil {
			ws.CloseNow()
		}
	}
}

// stream holds one WebSocket connection until it closes, and returns when
// it came up (zero if it never did), its close status, and why it closed,
// for the log.
func (c *conn) stream(ctx context.Context) (connectedAt time.Time, code websocket.StatusCode, why string, err error) {
	token, err := c.session(ctx)
	if err != nil {
		return time.Time{}, -1, "couldn't sign in: " + unreached(err), err
	}
	a := c.remote()
	u := a.base + "/api/ws"
	q := url.Values{}
	if c.epoch != "" {
		q.Set("resume", c.epoch+"."+strconv.FormatUint(c.seq, 10))
	}
	// A client that kept the list of members asks only for the changes to
	// it.
	c.mu.Lock()
	c.sentMembers = nil
	if c.members != nil && c.den != nil {
		c.sentMembers = c.members
		q.Set("members", denproto.MembersCursor(c.members.epoch, c.members.version))
	}
	c.mu.Unlock()
	if len(q) > 0 {
		u += "?" + q.Encode()
	}
	c.setState(StateConnecting, "")
	// Each of the den's pings has renew look at the time. The
	// socket hears pings as it reads, so this mustn't block.
	pinged := make(chan struct{}, 1)
	ws, resp, speaking, err := dialSocket(ctx, a, u, token, websocket.DialOptions{HTTPClient: a.client,
		CompressionMode: websocket.CompressionNoContextTakeover,
		OnPingReceived: func(context.Context, []byte) bool {
			select {
			case pinged <- struct{}{}:
			default:
			}
			return true
		}})
	if err != nil {
		if resp != nil && resp.StatusCode == http.StatusUnauthorized {
			return time.Time{}, -1, "it no longer accepts the session", errDialUnauthorized
		}
		if resp != nil {
			err = denproto.ReadError(resp)
		}
		return time.Time{}, -1, unreached(err), err
	}
	defer ws.CloseNow()
	// Notes come only on a socket speaking a version with them.
	c.speaking = speaking
	ws.SetReadLimit(denproto.MaxBody)
	c.mu.Lock()
	c.ws = ws
	c.mu.Unlock()
	defer func() {
		c.mu.Lock()
		c.ws = nil
		c.mu.Unlock()
		// The den ends a call with the socket that joined it.
		c.m.denDropped(c.j.denID.String())
	}()

	sctx, cancel := context.WithCancel(ctx)
	// The socket's helpers end before stream does: renew signs with the
	// device key, which closes once run returns, as the den is forgotten
	// or the service stops.
	var helpers sync.WaitGroup
	defer helpers.Wait()
	defer cancel()
	helpers.Add(2)
	var pingLost atomic.Bool
	go func() {
		defer helpers.Done()
		if !c.ping(sctx, ws) {
			pingLost.Store(true)
			cancel()
		}
	}()
	go func() {
		defer helpers.Done()
		c.renew(sctx, ws, pinged)
	}()
	for {
		_, data, err := ws.Read(sctx)
		if err != nil {
			code := websocket.CloseStatus(err)
			why := "the connection broke"
			switch {
			case pingLost.Load():
				why = "a ping went unanswered"
			case code >= 0:
				why = fmt.Sprintf("the den closed it with %d", code)
			}
			return connectedAt, code, why, err
		}
		events, err := denproto.DecodeFrame(data)
		if err != nil {
			ws.Close(websocket.StatusInvalidFramePayloadData, "malformed frame")
			return connectedAt, -1, "a frame didn't decode", err
		}
		var forward []denproto.Event
		fresh := false
		for _, e := range events {
			out, ok, err := c.apply(ctx, e)
			if err != nil {
				c.m.log.Warnf("den protocol violation: %v", err)
				ws.Close(websocket.StatusPolicyViolation, "protocol violation")
				return connectedAt, -1, "the den broke the protocol", err
			}
			if ok {
				forward = append(forward, out)
			}
			if e.T == denproto.EventReady || e.T == denproto.EventResumed {
				if connectedAt.IsZero() {
					connectedAt = c.m.wall()
					c.logf(false, "its connection is up")
				}
				c.setState(StateConnected, "")
				fresh = true
			}
		}
		// The den forgets focus with each connection and snapshot, and a
		// rename made while the socket was down reached no den. Neither
		// did a read of its icon, and a socket that resumes brings no
		// snapshot to ask for it by.
		if fresh {
			c.mu.Lock()
			focus := c.focus
			c.mu.Unlock()
			c.send(ws, denproto.EventFocus, denproto.Focus{Channels: append([]string{}, focus...)})
			c.wakeLabel()
			c.kickIcon()
		}
		c.tellReads(forward)
	}
}

// tellReads gives the pages a frame's events, with the read states that
// changed since they were last told, each with its last message's time,
// and updates their dens list when the den's marks changed. The marks are
// counted again whatever the frame held: a deleted channel takes its read
// state with it, and a call's members change with no read state at all.
func (c *conn) tellReads(events []denproto.Event) {
	c.telling.Lock()
	defer c.telling.Unlock()
	var reads []denproto.ReadState
	var untimed []string
	remarked := false
	c.mu.Lock()
	if c.den != nil {
		reads = c.den.takeTouched()
		untimed = c.den.untimed(reads)
		remarked = c.remarkLocked()
	}
	c.mu.Unlock()
	c.timeReads(reads, untimed)
	if len(events) > 0 || len(reads) > 0 {
		c.m.publish(PageEvent{DenID: c.j.denID.String(), Events: events, Reads: reads})
	}
	if remarked {
		c.m.notify()
	}
}

// apply handles one event from the den, and returns what to forward to
// the page, if anything. Everything a den sends is checked before it is
// kept or forwarded: dens are other people's servers.
func (c *conn) apply(ctx context.Context, e denproto.Event) (denproto.Event, bool, error) {
	defer func() {
		if e.Seq > c.seq {
			c.seq = e.Seq
		}
	}()
	switch e.T {
	case denproto.EventReady:
		var r denproto.Ready
		if err := json.Unmarshal(e.D, &r); err != nil {
			return e, false, fmt.Errorf("malformed ready: %w", err)
		}
		// Only the members changed since the list this socket named, and
		// the calls' starts as they were, which a call going on keeps.
		var prev map[string]denproto.Member
		var kinds map[string]string
		var starts map[string]int64
		c.mu.Lock()
		if since := r.Sync.MembersSince; since != nil && c.den != nil && c.sentMembers != nil && *since == c.sentMembers.version {
			prev = c.den.members
		}
		if c.den != nil {
			kinds, starts = maps.Clone(c.den.kinds), c.den.starts
		} else {
			kinds = c.keptKinds
		}
		c.mu.Unlock()
		state := newState()
		if err := state.load(c.j.denID, r, prev, kinds, starts, c.m.wall()); err != nil {
			return e, false, err
		}
		state.notes = c.speaking >= denproto.NotesVersion
		c.gen.Store(time.Now().UnixNano())
		c.epoch, c.seq = r.Epoch, r.Seq
		if err := c.updateProfile(ctx, r.Den, &r.Me); err != nil {
			return e, false, err
		}
		c.mu.Lock()
		c.den = state
		c.remarkLocked()
		c.members = &membersCursor{epoch: r.Sync.Epoch, version: r.Sync.Version}
		// A list the den sent whole holds the members' links, which a list
		// an older Dens kept may lack.
		if r.Sync.MembersSince == nil {
			c.linksKept = true
		}
		c.stateDirty, c.membersDirty = true, true
		clear(c.dmFiles)
		c.dmFileN = 0
		clear(c.verdicts)
		// The identities the den gives now, against those kept.
		met := c.meetLocked()
		relinked := c.relinkLocked()
		c.mu.Unlock()
		if met {
			c.identitiesChanged(ctx)
		}
		if relinked {
			c.m.regroup()
		}
		c.wakeIdentities()
		c.m.keysDue(c.j.denID.String())
		c.m.notify()
		// What the member can see may have changed, so files cached in
		// memory go too, those on disk as far as the den's changes say,
		// and the page drops what it holds for this den and loads it
		// again.
		c.m.files.drop(c.j.denID.String())
		c.cacheReady(r)
		// The cache may have started again, and the icon may be another.
		c.kickIcon()
		c.tellReadNotices(r.ReadStates)
		c.m.publish(PageEvent{DenID: c.j.denID.String(), Reset: true})
		return e, false, nil
	case denproto.EventDenUpdated:
		var d denproto.Den
		if err := json.Unmarshal(e.D, &d); err != nil {
			return e, false, fmt.Errorf("malformed den.updated: %w", err)
		}
		if !cleanLimits(d) {
			return e, false, errMalformed
		}
		c.mu.Lock()
		retained := false
		// The icon the den had, where it names another now or none, and
		// whether the one the status names changed.
		var replaced string
		iconChanged := false
		if c.den != nil {
			retained = c.den.retention != d.Retention
			c.den.limits, c.den.callLimits, c.den.retention, c.den.soundLimits = d.Limits, d.CallLimits, d.Retention, d.SoundLimits
			c.den.emojiLimits, c.den.sealedCalls, c.den.disappearing = d.EmojiLimits, d.SealedCalls, d.Disappearing
			c.den.spoilers, c.den.moveMembers, c.den.eventLimits = d.Spoilers, d.MoveMembers, d.EventLimits
			c.den.nameStyles, c.den.relay, c.den.away, c.den.readAll = d.NameStyles, d.Relay, d.Away, d.ReadAll
			c.den.auditLog, c.den.membersSeen, c.den.forward, c.den.forwardLinks, c.den.hasRoles = d.AuditLog, d.MembersSeen, d.Forward, d.ForwardLinks, d.Roles
			c.den.hasCollections, c.den.links = d.Collections, d.Links
			shown := c.iconLocked()
			if icon := denproto.IconID(d); icon != c.den.icon || d.Icons != c.den.icons {
				replaced = c.den.icon
				c.den.icons, c.den.icon = d.Icons, icon
				// The cache keeps it for the page to show while the den is away.
				c.stateDirty = true
			}
			iconChanged = c.iconLocked() != shown
		}
		c.mu.Unlock()
		c.m.relayChanged()
		if err := c.updateProfile(ctx, d, nil); err != nil {
			return e, false, err
		}
		if replaced != "" {
			c.m.files.drop(c.j.denID.String(), replaced)
			c.dropFiles([]string{replaced})
		}
		if retained || iconChanged {
			c.m.notify()
		}
		// Emoji turned on fetch their files, and another icon is fetched.
		c.kickFill()
		c.kickIcon()
		// The page shows the den's name, limits and retention; the address
		// is this install's business, and the icon reaches the page in the
		// den's status, once its file is checked.
		out, err := denproto.NewEvent(e.T, e.Seq, denproto.Den{ID: c.j.denID, Name: c.status().Name, Limits: d.Limits,
			CallLimits: d.CallLimits, Retention: d.Retention, SoundLimits: d.SoundLimits, EmojiLimits: d.EmojiLimits,
			SealedCalls: d.SealedCalls, ForwardLinks: d.ForwardLinks, Roles: d.Roles, Collections: d.Collections, Icons: d.Icons})
		return out, err == nil, err
	case denproto.EventVoiceOffer, denproto.EventVoiceEnded, denproto.EventVoiceResumed, denproto.EventVoiceRefused, denproto.EventVoiceTalking,
		denproto.EventVoiceSounding, denproto.EventVoiceKey, denproto.EventVoiceMove:
		// These go to the page holding the call, not to every page.
		return e, false, c.callEvent(ctx, e)
	case denproto.EventRelaySignal:
		// A box from another of the member's devices, for Relay.
		var b denproto.RelaySignalEvent
		if err := json.Unmarshal(e.D, &b); err != nil || denproto.CheckRelaySignalEvent(b) != nil {
			return e, false, errors.New("malformed relay.signal")
		}
		c.relayBox(b)
		return e, false, nil
	case denproto.EventDeviceUpdated:
		var d denproto.DeviceUpdated
		if err := json.Unmarshal(e.D, &d); err != nil || denproto.CheckDevice(denproto.Device{KeyID: d.KeyID, Label: d.Label}) != nil {
			return e, false, errors.New("malformed device.updated")
		}
		out, err := denproto.NewEvent(e.T, e.Seq, d)
		return out, err == nil, err
	case denproto.EventDeviceConnected:
		var d denproto.DeviceConnected
		if err := json.Unmarshal(e.D, &d); err != nil || len(d.KeyID) != denproto.IDSize {
			return e, false, errors.New("malformed device.connected")
		}
		c.deviceConnected(d.KeyID)
		return e, false, nil
	case denproto.EventRecordUpdated:
		// Another device of this member's wrote their record.
		var u denproto.RecordUpdated
		if json.Unmarshal(e.D, &u) == nil {
			c.mu.Lock()
			newer := u.Revision > c.ids.Revision
			c.mu.Unlock()
			if newer {
				c.wakeIdentities()
			}
		}
		return e, false, nil
	case denproto.EventLinkUpdated:
		// The member's row was written, by another device of theirs or by
		// this one, whose own write this device already knows.
		var u denproto.LinkUpdated
		if json.Unmarshal(e.D, &u) == nil {
			c.mu.Lock()
			newer := u.Revision > c.j.link.Revision
			c.mu.Unlock()
			if newer {
				c.wakeLink()
			}
		}
		return e, false, nil
	case denproto.EventAuthRenewed:
		var r denproto.Renewed
		if json.Unmarshal(e.D, &r) == nil {
			until := time.UnixMilli(r.ExpiresAt)
			c.mu.Lock()
			later := until.After(c.expires)
			if later {
				c.expires = until
			}
			c.mu.Unlock()
			if later {
				c.logf(false, "its session was renewed, with %s left", until.Sub(c.m.wall()).Round(time.Second))
			}
		}
		return e, false, nil
	}
	c.mu.Lock()
	if c.den == nil {
		c.mu.Unlock()
		return e, false, nil
	}
	out, ok, err := c.den.applyEvent(c.j.denID, e, c.profile.Member, c.m.wall())
	me := c.profile.Member.ID
	gone := c.den.gone
	c.den.gone = nil
	// The message as the den sent it, for the cache, which keeps a DM's
	// sealed.
	var kept *denproto.Message
	// What it may notify the member of, or, for their own, the channel
	// they read by sending it; or an event they're interested in
	// that started, which the den tells them alone.
	var notice *notify.Message
	var own *denproto.Message
	var start *notify.Start
	// The message whose tallies an event changes, its reactions or
	// its poll's, for the cache.
	var tallied string
	if err == nil && ok && e.Seq != 0 {
		c.stateDirty = true
		if e.T == denproto.EventMemberJoined || e.T == denproto.EventMemberUpdated || e.T == denproto.EventMemberLeft ||
			e.T == denproto.EventMemberRolesUpdated || e.T == denproto.EventRoleDeleted {
			c.membersDirty = true
		}
	}
	switch {
	case err != nil:
	// One the state dropped, as an older den's group DM's, goes nowhere.
	case ok && (e.T == denproto.EventMessageCreated || e.T == denproto.EventMessageUpdated):
		// A DM's message reaches the page opened, or saying why it can't be.
		var m denproto.Message
		if json.Unmarshal(out.D, &m) == nil {
			kept = &m
			opened := PageMessage{Message: m}
			if m.Sealed != nil || c.privateLocked(m.ChannelID) {
				opened = c.openLocked(m)
				out, err = denproto.NewEvent(out.T, out.Seq, opened)
			} else {
				c.noteLocked(m)
			}
			switch {
			case e.T != denproto.EventMessageCreated:
			case m.AuthorID == me:
				own = &m
			default:
				notice = c.noticeLocked(opened.Message, opened.Locked != "")
			}
		}
	case e.T == denproto.EventDMSignedKey:
		var k denproto.SignedKey
		if json.Unmarshal(e.D, &k) == nil {
			delete(c.verdicts, k.ID)
		}
	case !ok:
	case e.T == denproto.EventDMReactions:
		// A DM's set reaches the page opened, or as none where this device
		// can't open it.
		var d denproto.DMReactions
		if json.Unmarshal(out.D, &d) == nil {
			set, _ := c.openSetLocked(d.ChannelID, d.MessageID, d.SealedReactions)
			set.MemberID, set.Revision = d.MemberID, d.Revision
			if set.Emoji == nil {
				set.Emoji = []string{}
			}
			out, err = denproto.NewEvent(out.T, out.Seq, PageDMReactions{MessageID: d.MessageID, ChannelID: d.ChannelID, PageReactionSet: set})
			tallied = d.MessageID
		}
	case e.T == denproto.EventEventStarted:
		var ev denproto.DenEvent
		if json.Unmarshal(out.D, &ev) == nil {
			start = c.startNoticeLocked(ev.ID)
		}
	case e.T == denproto.EventReactionAdded || e.T == denproto.EventReactionRemoved || e.T == denproto.EventReactionCleared ||
		e.T == denproto.EventPollUpdated || e.T == denproto.EventPollEnded:
		var r struct {
			MessageID string `json:"message_id"`
		}
		if json.Unmarshal(out.D, &r) == nil {
			tallied = r.MessageID
		}
	}
	// A member's identity the den gives now is checked against the one
	// kept for them, and a new DM keeps its other member's; this
	// member's own, if the den holds another, is published again.
	// A member's proof is checked again as their record or their identity
	// changes, or as they leave.
	met, republish, relinked := false, false, false
	if err == nil && ok {
		switch e.T {
		case denproto.EventMemberJoined, denproto.EventMemberUpdated:
			var m denproto.Member
			if json.Unmarshal(out.D, &m) == nil {
				met = c.meetLocked(m.ID)
				own := c.ownHashLocked()
				republish = m.ID == me && c.den.identities && own != nil && m.Identity != denproto.Bytes(own).String()
				relinked = c.relinkLocked(m.ID)
			}
		case denproto.EventMemberLeft:
			var l denproto.MemberLeft
			if json.Unmarshal(out.D, &l) == nil {
				relinked = c.relinkLocked(l.ID)
			}
		case denproto.EventChannelCreated:
			met = c.meetLocked()
		}
	}
	requests := e.T == denproto.EventDeviceRequest || e.T == denproto.EventDeviceRequestEnded
	c.mu.Unlock()
	// The den tells only the members interested in an event that it
	// started, which the logs say, as they say a call's turns.
	if start != nil {
		c.logf(true, "event %s, which the member is interested in, started", start.Event)
	}
	// Who is in the install's call may have changed, or a member's identity,
	// which changes the member's key for it.
	if err == nil && ok && (e.T == denproto.EventVoiceState || e.T == denproto.EventMemberUpdated) {
		c.m.keysDue(c.j.denID.String())
	}
	// Relay links to the device that holds the member's call.
	if err == nil && ok && e.T == denproto.EventVoiceState {
		c.m.relayChanged()
	}
	if met {
		c.identitiesChanged(ctx)
	}
	if relinked {
		c.m.regroup()
	}
	if republish {
		c.wakeIdentities()
	}
	if err == nil && tallied != "" {
		c.tallies.add(e)
		c.cacheTally(e, tallied)
	}
	// A new emoji or a new image fetches its files.
	if err == nil && (e.T == denproto.EventEmojiCreated || e.T == denproto.EventEmojiUpdated) {
		c.kickFill()
	}
	if requests && err == nil {
		c.requestChanged(e)
	}
	if err == nil && ok {
		c.tellNotices(e, out, notice, own, start)
	}
	if err == nil && ok {
		c.cacheMessageEvent(e, kept)
	}
	if len(gone) > 0 {
		c.m.files.drop(c.j.denID.String(), gone...)
		c.dropFiles(gone)
		c.mu.Lock()
		c.dropDMFilesLocked(gone...)
		c.mu.Unlock()
	}
	// A deleted channel, or a retention pass, takes files the memory
	// cache can't tell were theirs, so all of them go; the cache on disk
	// knows what each file is on.
	if err == nil && (e.T == denproto.EventChannelDeleted || e.T == denproto.EventMessagesExpired) {
		c.m.files.drop(c.j.denID.String())
		c.cacheEvent(e)
	}
	if err == nil && ok {
		switch out.T {
		case denproto.EventMemberUpdated:
			var m denproto.Member
			if json.Unmarshal(out.D, &m) == nil && m.ID == me {
				return out, ok, c.updateMe(ctx, m)
			}
		case denproto.EventMemberRolesUpdated, denproto.EventRoleDeleted:
			c.mu.Lock()
			m, has := c.den.members[me]
			c.mu.Unlock()
			if has {
				return out, ok, c.updateMe(ctx, m)
			}
		}
	}
	return out, ok, err
}

// updateMe keeps this member's own account current as the den reports a
// change to it, such as a new role.
func (c *conn) updateMe(ctx context.Context, m denproto.Member) error {
	c.mu.Lock()
	p := c.profile
	p.Member = m
	changed := !sameProfile(p, c.profile)
	c.profile = p
	c.mu.Unlock()
	if !changed {
		return nil
	}
	c.m.notify()
	return updateProfile(ctx, c.m.db, c.m.v, c.j.denID, p)
}

// send writes one client frame to the den. Frames are hints the den
// repeats on its side as needed, so a failed write is only dropped.
func (c *conn) send(ws *websocket.Conn, t string, data any) {
	_ = writeFrame(ws, t, data)
}

func writeFrame(ws *websocket.Conn, t string, data any) error {
	e, err := denproto.NewEvent(t, 0, data)
	if err != nil {
		return err
	}
	frame, err := denproto.EncodeFrame(e)
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	return ws.Write(ctx, websocket.MessageText, frame)
}

// sendFrame writes a client frame to the den, and reports whether it
// could: a call needs to know, where a hint doesn't.
func (c *conn) sendFrame(t string, data any) error {
	c.mu.Lock()
	ws := c.ws
	c.mu.Unlock()
	if ws == nil {
		return errNotConnected
	}
	return writeFrame(ws, t, data)
}

var errNotConnected = errors.New("the den isn't connected")

// setFocus records the channels the pages show and tells the den.
func (c *conn) setFocus(channels []string) {
	c.mu.Lock()
	if slices.Equal(c.focus, channels) {
		c.mu.Unlock()
		return
	}
	c.focus = channels
	ws := c.ws
	c.mu.Unlock()
	if ws != nil {
		c.send(ws, denproto.EventFocus, denproto.Focus{Channels: channels})
	}
}

// typing tells the den this member is typing in a channel.
func (c *conn) typing(channel string) {
	c.mu.Lock()
	ws := c.ws
	c.mu.Unlock()
	if ws != nil {
		c.send(ws, denproto.EventTyping, denproto.Typing{ChannelID: channel})
	}
}

// updateProfile keeps the den's name and address, and this member's
// account, current. A den that names another identity is refused.
func (c *conn) updateProfile(ctx context.Context, d denproto.Den, me *denproto.Member) error {
	if !denproto.Equal(d.ID, c.j.denID) {
		return errors.New("the den described itself with another identity")
	}
	c.mu.Lock()
	p := c.profile
	if name, err := denproto.CleanName(d.Name, denproto.MaxNameRunes); err == nil {
		p.Name = name
	}
	// The den this install hosts is reached on loopback and keeps its
	// public address; any other's address changes once the den proves
	// itself there, which moveTo keeps.
	var follow string
	if u, err := denproto.NormalizeDenURL(d.URL); err == nil {
		if c.own {
			p.URL = u
		} else if u != c.api.base && checkMove(c.api.base, u) == nil {
			follow = u
		}
	}
	if me != nil {
		if m, ok := cleanMember(*me); ok {
			p.Member = m
		}
	}
	changed := !sameProfile(p, c.profile)
	c.profile = p
	c.mu.Unlock()
	if follow != "" && c.follows.take() {
		go c.follow(ctx, follow)
	}
	if !changed {
		return nil
	}
	c.m.notify()
	return updateProfile(ctx, c.m.db, c.m.v, c.j.denID, p)
}

func sameProfile(a, b Profile) bool {
	return a.URL == b.URL && a.Name == b.Name && sameMember(a.Member, b.Member)
}

func sameMember(a, b denproto.Member) bool {
	return a.ID == b.ID && a.Username == b.Username && a.DisplayName == b.DisplayName &&
		a.Role == b.Role && a.JoinedAt == b.JoinedAt && a.LeftAt == b.LeftAt &&
		a.Bio == b.Bio && a.Avatar == b.Avatar && a.Banner == b.Banner &&
		a.Identity == b.Identity && a.NameStyle == b.NameStyle &&
		a.Status == b.Status && a.StatusUntil == b.StatusUntil &&
		slices.Equal(a.RoleIDs, b.RoleIDs)
}

// follow moves to the address the den announced once it proves itself
// there, so this session's token stops going to the old one. If it can't
// be reached yet, the den stays where it is, and a later challenge there
// sends it on. The caller has taken the den's follow gate.
func (c *conn) follow(ctx context.Context, url string) {
	a := &api{base: url, client: c.m.HTTP, agent: c.m.agent}
	if _, _, err := a.challenge(ctx, c.j.denID); err == nil {
		_ = c.moveTo(ctx, a)
	}
}

func cleanMember(m denproto.Member) (denproto.Member, bool) {
	username, err := denproto.NormalizeUsername(m.Username)
	if err != nil || !validID(m.ID) || m.JoinedAt < 0 || m.LeftAt < 0 || denproto.CheckBio(m.Bio) != nil ||
		denproto.CheckImage(m.Avatar) != nil || denproto.CheckImage(m.Banner) != nil || (m.Identity != "" && m.IdentityHash() == nil) ||
		denproto.CheckSentNameStyle(m.NameStyle) != nil || m.StatusUntil < 0 || (m.Status == "" && m.StatusUntil != 0) {
		return m, false
	}
	if m.Status != "" {
		status, err := denproto.CleanStatus(m.Status)
		if err != nil {
			return m, false
		}
		m.Status = status
	}
	display, err := denproto.CleanName(m.DisplayName, denproto.MaxNameRunes)
	if err != nil {
		return m, false
	}
	switch m.Role {
	case denproto.RoleMember, denproto.RoleModerator, denproto.RoleOwner:
	default:
		return m, false
	}
	if denproto.CheckRoleIDs(m.RoleIDs) != nil {
		return m, false
	}
	// A proof whose sizes don't check links nothing, and costs the rest of
	// the member nothing either.
	if m.Link != nil && m.Link.Check() != nil {
		m.Link = nil
	}
	if len(m.RoleIDs) == 0 {
		m.RoleIDs = nil
	} else {
		m.RoleIDs = slices.Clone(m.RoleIDs)
	}
	m.Username, m.DisplayName = username, display
	return m, true
}

// ping checks the connection is alive until ctx ends, and reports false
// once a ping goes unanswered: a den that stops answering is reconnected
// rather than waited on.
func (c *conn) ping(ctx context.Context, ws *websocket.Conn) bool {
	t := time.NewTicker(c.m.PingInterval)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return true
		case <-t.C:
			pctx, pcancel := context.WithTimeout(ctx, c.m.PingTimeout)
			err := ws.Ping(pctx)
			pcancel()
			if err != nil {
				return ctx.Err() != nil
			}
		}
	}
}

// renew extends the session on the open socket before it expires. If the
// den doesn't confirm, it tries again; if the token runs out anyway, the den
// closes the socket with 4001 and run signs in again.
//
// It goes by the wall clock, as the token's expiry does, and looks at it as
// its timer fires and as each of the den's pings arrives: Go's
// timers run on the monotonic clock, which stops while a phone sleeps, so
// there the timer fires late, by hours on a desk, while the den's ping,
// every 30 seconds, wakes a sleeping phone anyway.
func (c *conn) renew(ctx context.Context, ws *websocket.Conn, pinged <-chan struct{}) {
	var tried time.Time
	for {
		due := c.expiry().Add(-c.m.RenewLead)
		if retry := tried.Add(c.m.RenewRetry); retry.After(due) {
			due = retry
		}
		if now := c.m.wall(); now.Before(due) {
			t := time.NewTimer(due.Sub(now))
			select {
			case <-ctx.Done():
				t.Stop()
				return
			case <-t.C:
			case <-pinged:
				t.Stop()
			}
			continue
		}
		tried = c.m.wall()
		if _, nonce, err := c.challenge(ctx); err == nil {
			keyID := denproto.ID(c.j.key.Public())
			e, _ := denproto.NewEvent(denproto.EventAuthRenew, 0, denproto.Renew{
				Nonce: nonce, Proof: c.j.key.Sign(denproto.ProofMessage(c.j.denID, keyID, nonce)),
			})
			if frame, err := denproto.EncodeFrame(e); err == nil {
				_ = ws.Write(ctx, websocket.MessageText, frame)
			}
		}
	}
}

type backoff struct {
	min, max, cur time.Duration
}

// next returns an exponential delay with full jitter.
func (b *backoff) next() time.Duration {
	if b.cur == 0 {
		b.cur = b.min
	} else {
		b.cur = min(b.cur*2, b.max)
	}
	return time.Duration(rand.Int64N(int64(b.cur)) + 1)
}

func (b *backoff) reset() { b.cur = 0 }

func jitter(lo, hi time.Duration) time.Duration {
	return lo + time.Duration(rand.Int64N(int64(hi-lo)))
}

// sleep waits for d, and reports false if ctx ended first.
func sleep(ctx context.Context, d time.Duration) bool {
	if d <= 0 {
		return ctx.Err() == nil
	}
	t := time.NewTimer(d)
	defer t.Stop()
	select {
	case <-ctx.Done():
		return false
	case <-t.C:
		return true
	}
}

// Package denclient is the client side of the den protocol: the dens this
// install has joined, joining new ones, and keeping each one connected
// with sign-in, session renewal, resume and backoff. The page reaches it
// through the client listener; browsers never talk to dens.
//
// For the page it keeps each den's state, its events among it, which the
// page reads offline; fetches history, files and the den's emoji through
// the cache, applying reactions' and polls' events to the cache's copies;
// makes the smaller copies of photos and videos, and animated pictures,
// before they're sent; relays calls, and turns each call's length into its
// start on this computer's clock; sets a DM's time to disappear, and takes
// what the cache let go of at its time off the pages and out of the
// notifications; approves new devices, with the sign-in codes it makes for
// the page to draw (codes.go, with rsc.io/qr); and tells notify what may
// notify the member (notices.go).
//
// What's sealed is sealed and opened here: DMs, their files and spoilers,
// and their reactions' sets; identities, this member's published and
// others' kept on first use, with their changes, the codes compared and
// the record written every hour; the DM keys sealed to identities; a
// sealed call's keys, made as its members change and handed to the page
// whole; the member's notes, under the key their seal makes; and the
// boxes between the member's devices for Relay. It checks what a den
// sends, as a profile's badges and a member's name style, and keeps the
// protocol version each den shares.
package denclient

import (
	"cmp"
	"context"
	"crypto/tls"
	"database/sql"
	"errors"
	"fmt"
	"net/http"
	"net/netip"
	"os"
	"runtime"
	"slices"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"
	"unicode/utf8"

	"github.com/Data-Corruption/dens.chat/internal/cache"
	"github.com/Data-Corruption/dens.chat/internal/denproto"
	"github.com/Data-Corruption/dens.chat/internal/media/ffmpeg"
	"github.com/Data-Corruption/dens.chat/internal/vault"
	"github.com/Data-Corruption/dens.chat/pkg/xlog"
)

// OwnDen describes the den this install hosts, and the loopback address
// its own client reaches it at. ok is false when there is none yet.
type OwnDen func() (den denproto.Den, loopback string, ok bool)

// ErrNotStarted reports a request before the manager is running.
var ErrNotStarted = errors.New("den connections are still starting; try again in a moment")

// ErrAlreadyJoined reports joining a den twice.
var ErrAlreadyJoined = errors.New("you've already joined this den")

// ErrUnknownDen reports a den this install hasn't joined.
var ErrUnknownDen = errors.New("you haven't joined that den")

// InputError is a problem with what the member entered. Its message is
// written for them and safe to show as is.
type InputError struct{ Err error }

func (e *InputError) Error() string { return e.Err.Error() }
func (e *InputError) Unwrap() error { return e.Err }

func inputError(err error) error { return &InputError{Err: err} }

// Manager holds a connection to every joined den.
type Manager struct {
	db    *sql.DB
	v     *vault.Vault
	log   *xlog.Logger
	own   OwnDen
	agent string

	// label names this device among the member's on the dens it joins or
	// signs in to: the computer, by its name, unless the app names it
	// otherwise, as by the name the member gave it. labelMu guards it.
	labelMu sync.Mutex
	label   string

	// HTTP reaches dens; it trusts the system's certificate authorities.
	HTTP *http.Client
	// Transfer carries files to and from dens, over HTTP's connections
	// but without its time limit, since a large file can take minutes on
	// a home connection. A transfer ends with its request instead.
	Transfer *http.Client
	files    *fileCache
	// Cache keeps what other dens send on disk; without it, as in
	// most tests, files come from the den each time, but for the small
	// ones the memory cache keeps.
	Cache *cache.Store

	// Timings from docs/dev/protocol/sync.md; tests shorten them. A token is used only
	// while it has MinTokenLife left, and renewed RenewLead before expiry.
	MinTokenLife time.Duration
	RenewLead    time.Duration
	RenewRetry   time.Duration
	PingInterval time.Duration
	PingTimeout  time.Duration
	// A connection that fails waits up to BackoffMin to try again, the
	// most doubling to BackoffMax as it goes on failing; one a den closed
	// as it restarts waits between RestartMin and RestartMax.
	BackoffMin, BackoffMax time.Duration
	RestartMin, RestartMax time.Duration
	// Now reads the wall clock, which a session's expiry and how long a
	// connection lasted go by; tests move it ahead, as a phone's
	// goes ahead of its monotonic clock while it sleeps.
	Now func() time.Time
	// RecordEvery is how often each connected device writes the member's
	// record of the identities they kept: an hour, which tests and
	// a development instance shorten.
	RecordEvery time.Duration

	joinMu sync.Mutex

	// epoch and changes version what Watch reports: a page keeps the
	// newest statuses it has seen, from the stream or a fetch.
	epoch   string
	changes atomic.Uint64

	mu      sync.Mutex
	ctx     context.Context
	conns   []*conn
	watches map[chan struct{}]struct{}
	streams map[chan PageEvent]struct{}
	wg      sync.WaitGroup

	// focus is the channel each page shows in each den: page, den, channel.
	focusMu sync.Mutex
	focus   map[string]map[string]string

	// signIns are sign-ins on this device waiting for another of the
	// member's to approve them, by an ID of this manager's; guarded by mu.
	signIns   map[string]*pendingSignIn
	signInSeq uint64

	// link is the code this device shows a new one, one at a time, guarded
	// by linkMu, which is taken after a den's linkOpenMu and before carryMu
	// and mu.
	linkMu sync.Mutex
	link   *linkOut

	// carries are the carries this device makes for devices it approved,
	// and carried those made for it, by an ID of this manager's; bringing
	// names the carry signing this device in to a den, by the den's ID.
	// carryMu guards them and what changes in each, and is taken before
	// mu and a connection's, never after.
	carryMu  sync.Mutex
	carries  map[string]*carryOut
	carried  map[string]*carryIn
	bringing map[string]string
	carrySeq uint64
	// CarryUnit is what a carry's waits are counted in: a second, which
	// tests shorten.
	CarryUnit time.Duration

	// call is the install's one call, if it holds one, and withheld
	// the members whose keys for calls its pages don't get, as a
	// development build's browser checks ask; guarded by callMu.
	callMu   sync.Mutex
	call     *activeCall
	withheld map[string]bool
	// OnCall hears whether the install holds a call as that changes: the
	// shortcut helper reads keys only during one. hookMu keeps its
	// calls in order, each with the state as it is then.
	OnCall func(active bool)
	hookMu sync.Mutex
	// Notices hears what the dens' events say of the member's
	// notifications.
	Notices Notices
	// Relay hears the boxes between the member's devices, and what it
	// links for; set before Run.
	Relay Relay

	// follows are uploads the page follows, by its keys.
	followMu sync.Mutex
	follows  map[string]*following
	// animating holds an animated picture being made, one at a
	// time, since each takes a core for as long as it lasts.
	animating chan struct{}
	// PageOfferWait is how long the page has to answer an offer of a
	// video's copy, and PageQuiet how long it may go quiet while it makes
	// one, before the module makes it instead.
	PageOfferWait time.Duration
	PageQuiet     time.Duration
	// IconTimeout is how long a read of a den's icon may take, its wait for
	// another read of it and the den's answer together; tests shorten it.
	IconTimeout time.Duration

	// LookupHost resolves a den's name to the addresses its calls' media
	// goes to, and LocalAddrs lists this machine's, for a den on it; tests
	// keep both on loopback.
	LookupHost func(ctx context.Context, host string) ([]netip.Addr, error)
	LocalAddrs func() ([]netip.Addr, error)

	// startOverMu holds one change of seals at a time: a start over, a
	// den's own, Start over everywhere or its finish, a seal typed, one an
	// approval hands over, one a recovery code's sign-in lets go, and a
	// join's reading of the install's. So two never give a den's seal and
	// the install's from different presses, none lands a seal between a
	// press's dens, and a den's wait for a start over is read, carried and
	// ended under it. A start over holds it through its requests to dens,
	// so what waits for it holds nothing a den has already taken that
	// isn't kept yet, or runs off the page's request. It's taken after
	// joinMu. peopleMu holds one change to the person links at a time.
	// recordMu holds one save of any den's record at a time, a block's of
	// several at once among them, and is taken before a connection's mu.
	startOverMu sync.Mutex
	peopleMu    sync.Mutex
	recordMu    sync.Mutex

	// TempDir holds files while they're prepared for sending, sealed with
	// keys that live only in memory.
	TempDir string
	// Media runs the media module, which takes video, audio and photos
	// browsers can't show; without it they aren't sent.
	Media *ffmpeg.Runner
}

// PageEvent carries a den's checked events to the page, or tells it to
// drop what it holds for the den and load it again (Reset). Reads are the
// read states the events changed, so unread marks and mention counts come
// from one place.
type PageEvent struct {
	DenID  string               `json:"den"`
	Reset  bool                 `json:"reset,omitempty"`
	Events []denproto.Event     `json:"events,omitempty"`
	Reads  []denproto.ReadState `json:"reads,omitempty"`
}

// Stream returns a channel of page events, and a function to stop. A
// stream that falls behind is closed; the page then reloads everything.
func (m *Manager) Stream() (<-chan PageEvent, func()) {
	ch := make(chan PageEvent, 256)
	m.mu.Lock()
	m.streams[ch] = struct{}{}
	m.mu.Unlock()
	return ch, func() {
		m.mu.Lock()
		defer m.mu.Unlock()
		if _, ok := m.streams[ch]; ok {
			delete(m.streams, ch)
			close(ch)
		}
	}
}

func (m *Manager) publish(e PageEvent) {
	m.mu.Lock()
	defer m.mu.Unlock()
	for ch := range m.streams {
		select {
		case ch <- e:
		default:
			delete(m.streams, ch)
			close(ch)
		}
	}
}

// New returns a manager; Run starts it.
func New(db *sql.DB, v *vault.Vault, log *xlog.Logger, userAgent string, own OwnDen) *Manager {
	// A den answers within ResponseHeaderTimeout of hearing a whole
	// request, uploads included; a file's body then takes what it takes.
	transport := &http.Transport{TLSClientConfig: &tls.Config{MinVersion: tls.VersionTLS12}, ResponseHeaderTimeout: requestTimeout}
	// An answer that sends the client elsewhere is taken as it is, and
	// fails: the client asks a den only at an address it proved
	// itself at, which the protocol's moves go through.
	stay := func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	return &Manager{
		db: db, v: v, log: log, own: own, agent: userAgent, label: ComputerLabel(""), epoch: denproto.Random(8).String(),
		HTTP:          &http.Client{Timeout: requestTimeout, Transport: transport, CheckRedirect: stay},
		Transfer:      &http.Client{Transport: transport, CheckRedirect: stay},
		files:         newFileCache(),
		MinTokenLife:  time.Minute,
		RenewLead:     10 * time.Minute,
		RenewRetry:    30 * time.Second,
		PingInterval:  20 * time.Second,
		PingTimeout:   10 * time.Second,
		BackoffMin:    500 * time.Millisecond,
		BackoffMax:    30 * time.Second,
		RestartMin:    500 * time.Millisecond,
		RestartMax:    5 * time.Second,
		RecordEvery:   DefaultRecordEvery,
		IconTimeout:   requestTimeout,
		Now:           time.Now,
		watches:       map[chan struct{}]struct{}{},
		streams:       map[chan PageEvent]struct{}{},
		focus:         map[string]map[string]string{},
		signIns:       map[string]*pendingSignIn{},
		carries:       map[string]*carryOut{},
		carried:       map[string]*carryIn{},
		bringing:      map[string]string{},
		CarryUnit:     time.Second,
		follows:       map[string]*following{},
		animating:     make(chan struct{}, 1),
		PageOfferWait: pageOfferWait,
		PageQuiet:     pageQuiet,
		LookupHost:    lookupHost,
		LocalAddrs:    localAddrs,
		TempDir:       os.TempDir(),
	}
}

// ComputerLabel names this computer on dens by name, or by its hostname
// with none, and its system, such as "Pearl (Windows)".
func ComputerLabel(name string) string {
	host := name
	if host == "" {
		var err error
		if host, err = os.Hostname(); err != nil {
			host = ""
		}
	}
	system := map[string]string{"linux": "Linux", "windows": "Windows", "android": "Android"}[runtime.GOOS]
	if system == "" {
		system = runtime.GOOS
	}
	return DeviceLabel(host, system)
}

// DeviceLabel names a device on dens by its name and, in parentheses at
// the end, what it is, which the page shows under the name: a computer's
// system, as "Pearl (Windows)", or a phone's model, as "Galaxy S24 Ultra
// (SM-S928U1)". It's made as dens take a label: what a name can't
// show taken out, and a long name, or what it is, cut to fit. A device
// with no name to show is "Dens".
func DeviceLabel(name, detail string) string {
	what, _ := denproto.CleanName(detail, len(detail))
	what = cut(what, maxDetailRunes)
	suffix := " (" + what + ")"
	room := max(1, denproto.MaxLabelRunes-utf8.RuneCountInString(suffix))
	clean, err := denproto.CleanName(name, len(name))
	clean = cut(clean, room)
	if err != nil || clean == "" {
		clean = "Dens"
	}
	if what == "" {
		suffix = ""
	}
	if label, err := denproto.CleanName(clean+suffix, denproto.MaxLabelRunes); err == nil {
		return label
	}
	return "Dens"
}

// PhoneLabel names a phone on dens by the name its owner knows it by,
// Android's device name, and its model. A phone with no name of
// its own, or one that's its model, as a Pixel's is, is its model on
// Android, as "Pixel 9 Pro (Android)".
func PhoneLabel(name, model string) string {
	n, _ := denproto.CleanName(name, len(name))
	m, _ := denproto.CleanName(model, len(model))
	switch {
	case n == "" && m == "":
		return DeviceLabel("", "Android")
	case n == "" || strings.EqualFold(n, m):
		return DeviceLabel(cmp.Or(n, m), "Android")
	case m == "":
		return DeviceLabel(n, "Android")
	}
	return DeviceLabel(n, m)
}

// maxDetailRunes is the most of a label what a device is takes, which
// leaves its name room.
const maxDetailRunes = 32

// cut is s cut to at most n runes, without the space it may then end in.
func cut(s string, n int) string {
	if r := []rune(s); len(r) > n {
		return strings.TrimSpace(string(r[:n]))
	}
	return s
}

// Run connects every joined den and keeps them connected until ctx ends.
func (m *Manager) Run(ctx context.Context) error {
	joined, err := loadJoined(ctx, m.db, m.v)
	if err == nil {
		if err = m.dropStrandedLinks(ctx); err != nil {
			for _, j := range joined {
				j.close()
			}
		}
	}
	if err != nil {
		// A stop cuts the start's reads and writes short, and is no
		// failure.
		if ctx.Err() != nil {
			return nil
		}
		return err
	}
	m.mu.Lock()
	m.ctx = ctx
	for _, j := range joined {
		m.startLocked(j, nil, time.Time{})
	}
	m.mu.Unlock()
	m.notify()
	// The cache lets disappearing messages go at their time.
	if m.Cache != nil {
		m.Cache.OnDisappear(m.disappeared)
	}
	<-ctx.Done()
	if m.Cache != nil {
		m.Cache.OnDisappear(nil)
	}
	m.wg.Wait()
	m.mu.Lock()
	for _, c := range m.conns {
		c.j.close()
		c.dropAllKept()
	}
	m.mu.Unlock()
	m.dropSignIns()
	return nil
}

// startLocked starts a connection. The caller holds m.mu.
func (m *Manager) startLocked(j *joined, token denproto.Bytes, expires time.Time) {
	c := m.newConn(j, token, expires)
	m.conns = append(m.conns, c)
	m.runLocked(c)
}

// newConn makes a connection to a joined den, which runLocked starts. The
// caller holds m.mu.
func (m *Manager) newConn(j *joined, token denproto.Bytes, expires time.Time) *conn {
	ids := j.identities
	if ids == nil {
		ids = newKept()
	}
	c := &conn{m: m, j: j, profile: j.profile, state: StateConnecting, since: time.Now(), token: token, expires: expires,
		done: make(chan struct{}), wake: make(chan struct{}, 1),
		ids: ids, verdicts: map[string]string{}, copies: map[string]denproto.Bytes{}, idDue: make(chan struct{}, 1),
		labelDue: make(chan struct{}, 1), dmFiles: map[string]map[int64]dmFile{},
		uploads: map[string]dmUpload{}, approvals: map[string]*approval{}, approved: map[string]RequestView{},
		kept: map[string]*kept{}, owners: map[string]fileOwner{}, syncDue: make(chan struct{}, 1),
		fillDue: make(chan struct{}, 1), iconDue: make(chan struct{}, 1)}
	c.api, c.own = m.apiFor(j.denID, j.profile.URL)
	// The page shows the den as it last was until it sends a snapshot, or
	// while it's away.
	c.restoreKept()
	return c
}

// runLocked starts a connection the caller has put among m.conns. The
// caller holds m.mu.
func (m *Manager) runLocked(c *conn) {
	ctx, stop := context.WithCancel(m.ctx)
	c.stop = stop
	m.wg.Add(1)
	go func() {
		defer m.wg.Done()
		defer close(c.done)
		work := make(chan struct{})
		go func() {
			defer close(work)
			c.idWork(ctx)
		}()
		labeling := make(chan struct{})
		go func() {
			defer close(labeling)
			c.labelWork(ctx)
		}()
		syncing := make(chan struct{})
		go func() {
			defer close(syncing)
			c.cacheWork(ctx)
		}()
		icon := make(chan struct{})
		go func() {
			defer close(icon)
			c.iconWork(ctx)
		}()
		c.run(ctx)
		<-work
		<-labeling
		<-syncing
		<-icon
	}()
}

// forget stops a den's connection and deletes what this install keeps for
// it, its device key and profile. The accounts there the member put
// together with others stay: see forgetForGood.
func (m *Manager) forget(ctx context.Context, c *conn) error {
	return m.forgetDen(ctx, c, false)
}

// forgetDen is forget, which for good deletes the den's person links in
// the write that deletes the den, so neither is left without the other.
func (m *Manager) forgetDen(ctx context.Context, c *conn, forGood bool) error {
	m.mu.Lock()
	m.conns = slices.DeleteFunc(m.conns, func(x *conn) bool { return x == c })
	m.mu.Unlock()
	c.stop()
	<-c.done
	c.j.close()
	c.dropAllKept()
	c.dropCache()
	m.dropDenFocus(c.j.denID.String())
	if m.Notices != nil {
		m.Notices.Forgot(c.j.denID.String())
	}
	m.notify()
	if forGood {
		m.peopleMu.Lock()
		defer m.peopleMu.Unlock()
	}
	tx, err := m.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("forget den: %w", err)
	}
	defer tx.Rollback() //nolint:errcheck // no-op after commit
	if _, err := tx.ExecContext(ctx, `DELETE FROM joined_dens WHERE den_id = ?`, []byte(c.j.denID)); err != nil {
		return fmt.Errorf("forget den: %w", err)
	}
	if forGood {
		if _, err := tx.ExecContext(ctx, `DELETE FROM person_links WHERE den_id = ?`, []byte(c.j.denID)); err != nil {
			return fmt.Errorf("forget a den's person links: %w", err)
		}
		if _, err := tx.ExecContext(ctx, loneGroups); err != nil {
			return fmt.Errorf("forget a den's person links: %w", err)
		}
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("forget den: %w", err)
	}
	if forGood {
		// The people changed after the list did.
		m.notify()
	}
	m.log.Infof("Forgot a den")
	return nil
}

// apiFor reaches the den this install hosts over loopback, and any other
// den at its address. own reports which it is.
func (m *Manager) apiFor(denID []byte, url string) (a *api, own bool) {
	base := url
	if info, loopback, ok := m.own(); ok && denproto.Equal(info.ID, denID) {
		base, own = loopback, true
	}
	return &api{base: base, client: m.HTTP, agent: m.agent, own: own}, own
}

// Watch returns a channel that receives after any den's status changes,
// and a function to stop watching.
func (m *Manager) Watch() (<-chan struct{}, func()) {
	ch := make(chan struct{}, 1)
	m.mu.Lock()
	m.watches[ch] = struct{}{}
	m.mu.Unlock()
	return ch, func() {
		m.mu.Lock()
		delete(m.watches, ch)
		m.mu.Unlock()
	}
}

// Version says how far the dens' statuses have changed: within one epoch,
// a higher count is newer. Read it before the statuses it goes with.
func (m *Manager) Version() (epoch string, count uint64) {
	return m.epoch, m.changes.Load()
}

func (m *Manager) notify() {
	m.changes.Add(1)
	m.mu.Lock()
	for ch := range m.watches {
		select {
		case ch <- struct{}{}:
		default:
		}
	}
	m.mu.Unlock()
	// A den connecting or dropping, or a seal arriving, changes what
	// Relay may link through.
	m.relayChanged()
}

// HostingChanged tells the pages that hosting turned on or off,
// and has this install's own den, once it has joined it, connect again at
// once rather than after its backoff.
func (m *Manager) HostingChanged() {
	m.mu.Lock()
	for _, c := range m.conns {
		if c.own {
			c.poke()
		}
	}
	m.mu.Unlock()
	m.notify()
}

// Changed tells the pages that something the dens view shows changed
// outside the dens, as the record of this install's den's export.
func (m *Manager) Changed() { m.notify() }

// OwnDenGone has the den this install hosted reached at its address, as
// any other den is, once its copy here is gone. Its connection
// starts again there, in its place on the list and with the channels the
// pages show, keeping the account; the device signs in afresh.
func (m *Manager) OwnDenGone() {
	m.mu.Lock()
	var own []*conn
	for _, c := range m.conns {
		if c.own {
			own = append(own, c)
		}
	}
	m.mu.Unlock()
	for _, c := range own {
		c.stop()
		<-c.done
		c.dropAllKept()
		c.mu.Lock()
		focus := c.focus
		c.mu.Unlock()
		m.mu.Lock()
		if i := slices.Index(m.conns, c); i >= 0 && m.ctx != nil && m.ctx.Err() == nil {
			next := m.newConn(c.j, nil, time.Time{})
			next.focus = focus
			m.conns[i] = next
			m.runLocked(next)
		}
		m.mu.Unlock()
	}
	m.notify()
}

// CheckDen reaches a den at url as a member's install would, and checks
// it proves the identity denID there: how the install that hosted
// it finds another computer serves it now, before it lets its copy go.
// Describe words its error for the member.
func (m *Manager) CheckDen(ctx context.Context, denID []byte, url string) error {
	a := &api{base: url, client: m.HTTP, agent: m.agent}
	_, _, err := a.challenge(ctx, denID)
	return err
}

// Describe words a failure to reach a den for the member, as a den's
// status does.
func Describe(err error) string { return describe(err) }

// Statuses lists the joined dens in the order they were joined.
func (m *Manager) Statuses() []Status {
	m.mu.Lock()
	conns := append([]*conn(nil), m.conns...)
	m.mu.Unlock()
	out := make([]Status, 0, len(conns))
	for _, c := range conns {
		out = append(out, c.status())
	}
	return out
}

func (m *Manager) find(denID string) (*conn, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	for _, c := range m.conns {
		if c.j.denID.String() == denID {
			return c, nil
		}
	}
	return nil, ErrUnknownDen
}

// Preview checks an invite string's den and describes it.
func (m *Manager) Preview(ctx context.Context, invite string) (denproto.Den, error) {
	inv, err := denproto.DecodeInvite(invite)
	if err != nil {
		return denproto.Den{}, inputError(err)
	}
	a, _ := m.apiFor(inv.DenID, inv.URL)
	a, _, _, err = a.reach(ctx, inv.DenID, nil)
	if err != nil {
		return denproto.Den{}, err
	}
	return preview(ctx, a, inv.DenID, inv.Code)
}

func preview(ctx context.Context, a *api, denID, code []byte) (denproto.Den, error) {
	var resp denproto.JoinPreviewResponse
	if err := a.call(ctx, http.MethodPost, "/api/join/preview", nil, denproto.JoinPreviewRequest{Invite: code}, &resp); err != nil {
		return denproto.Den{}, err
	}
	if !denproto.Equal(resp.Den.ID, denID) {
		return denproto.Den{}, errors.New("the den described itself with another identity")
	}
	name, err := denproto.CleanName(resp.Den.Name, denproto.MaxNameRunes)
	if err != nil {
		return denproto.Den{}, fmt.Errorf("the den's name is invalid: %w", err)
	}
	resp.Den.Name = name
	return resp.Den, nil
}

// JoinRequest is what a member enters to join a den.
type JoinRequest struct {
	Username    string
	DisplayName string
	Password    string
}

// Joined is a den this install just joined: its status, and what the
// member keeps safe, shown once: their recovery codes, and their DM seal
// where this den made it. One the install had already is left out: seeing
// it takes the local password, or the phone's screen lock.
type Joined struct {
	Status        Status   `json:"den"`
	RecoveryCodes []string `json:"recovery_codes"`
	Seal          string   `json:"seal"`
}

// Join redeems an invite string.
func (m *Manager) Join(ctx context.Context, invite string, req JoinRequest) (Joined, error) {
	inv, err := denproto.DecodeInvite(invite)
	if err != nil {
		return Joined{}, inputError(err)
	}
	return m.join(ctx, inv.DenID, inv.Code, inv.URL, req)
}

// JoinOwn redeems the owner invite of the den this install hosts.
func (m *Manager) JoinOwn(ctx context.Context, code []byte, req JoinRequest) (Joined, error) {
	own, _, ok := m.own()
	if !ok {
		return Joined{}, errors.New("this install hosts no den")
	}
	return m.join(ctx, own.ID, code, own.URL, req)
}

func (m *Manager) join(ctx context.Context, denID, code []byte, url string, req JoinRequest) (Joined, error) {
	username, err := denproto.NormalizeUsername(req.Username)
	if err != nil {
		return Joined{}, inputError(err)
	}
	displayName, err := denproto.CleanName(req.DisplayName, denproto.MaxNameRunes)
	if err != nil {
		return Joined{}, inputError(fmt.Errorf("display name: %w", err))
	}
	if err := vault.ValidatePassword(req.Password); err != nil {
		return Joined{}, inputError(err)
	}
	m.mu.Lock()
	started := m.ctx != nil
	m.mu.Unlock()
	if !started {
		return Joined{}, ErrNotStarted
	}
	if c, err := m.find(denproto.Bytes(denID).String()); err == nil && !gone(c) {
		return Joined{}, ErrAlreadyJoined
	}
	// Two joins of one den at once would both pass the check above.
	m.joinMu.Lock()
	defer m.joinMu.Unlock()
	if c, err := m.find(denproto.Bytes(denID).String()); err == nil && !gone(c) {
		return Joined{}, ErrAlreadyJoined
	}
	// The member's DM seal here is the one this install's other dens use,
	// so they have one to keep. The first den makes it. A start over waits
	// for the join, or the join for it: one between the read and the den
	// kept would leave this den on the seal it let go, and not waiting.
	m.startOverMu.Lock()
	defer m.startOverMu.Unlock()
	seal, err := installSeal(ctx, m.db, m.v)
	if err != nil {
		return Joined{}, err
	}
	made := seal == nil
	if made {
		seal = denproto.NewSeal()
	}
	defer clear(seal)
	sealCheck, err := denproto.SealCheck(seal, denID)
	if err != nil {
		return Joined{}, err
	}

	a, _ := m.apiFor(denID, url)
	// An invite made before the den moved leads to where it is now.
	a, nonce, _, err := a.reach(ctx, denID, nil)
	if err != nil {
		return Joined{}, err
	}
	if !a.own {
		url = a.base
	}
	info, err := preview(ctx, a, denID, code)
	if err != nil {
		return Joined{}, err
	}
	key, err := vault.GenerateSigningKey()
	if err != nil {
		return Joined{}, err
	}
	keyID := denproto.ID(key.Public())
	var resp denproto.JoinResponse
	err = a.call(ctx, http.MethodPost, "/api/join", nil, denproto.JoinRequest{
		Invite: code, Username: username, DisplayName: displayName,
		Verifier:  denproto.Verifier(req.Password, denID, username),
		PublicKey: denproto.Bytes(key.Public()), DeviceLabel: m.Label(),
		Nonce: nonce, Proof: key.Sign(denproto.ProofMessage(denID, keyID, nonce)), SealCheck: sealCheck,
	}, &resp)
	if err != nil {
		key.Close()
		return Joined{}, err
	}
	member, ok := cleanMember(resp.Member)
	if !ok || denproto.Size("token", resp.Token, denproto.TokenSize) != nil || len(resp.RecoveryCodes) != denproto.RecoveryCodes {
		key.Close()
		return Joined{}, errors.New("the den's answer to joining is malformed")
	}
	// This device was out of the den; joining again replaces what it kept
	// of it, once the den has let it in.
	if c, err := m.find(denproto.Bytes(denID).String()); err == nil {
		if err := m.forget(ctx, c); err != nil {
			key.Close()
			return Joined{}, err
		}
	}
	secret, err := vault.NewSecret(seal)
	if err != nil {
		key.Close()
		return Joined{}, err
	}
	j := &joined{denID: denID, profile: Profile{URL: url, Name: info.Name, Member: member}, key: key, joinedAt: time.Now(), seal: secret}
	if err := insertJoined(ctx, m.db, m.v, j); err != nil {
		j.close()
		return Joined{}, err
	}
	if made {
		if err := setInstallSeal(ctx, m.db, m.v, seal); err != nil {
			m.log.Errorf("keep the DM seal for new dens: %v", err)
		}
	}
	m.mu.Lock()
	m.startLocked(j, resp.Token, time.UnixMilli(resp.ExpiresAt))
	c := m.conns[len(m.conns)-1]
	m.mu.Unlock()
	m.notify()
	m.log.Infof("Joined a den")
	out := Joined{Status: c.status(), RecoveryCodes: resp.RecoveryCodes}
	if made {
		out.Seal = denproto.FormatSeal(seal)
	}
	return out, nil
}

// CreateInvite makes an invite on a joined den and returns its invite
// string, which can't be shown again.
func (m *Manager) CreateInvite(ctx context.Context, denID string, req denproto.InviteCreateRequest) (string, denproto.Invite, error) {
	c, err := m.find(denID)
	if err != nil {
		return "", denproto.Invite{}, err
	}
	var inv denproto.Invite
	if err := c.call(ctx, http.MethodPost, "/api/invites", req, &inv); err != nil {
		return "", denproto.Invite{}, err
	}
	if err := denproto.Size("code", inv.Code, denproto.InviteCodeSize); err != nil {
		return "", denproto.Invite{}, err
	}
	url := c.status().URL
	return denproto.EncodeInvite(c.j.denID, inv.Code, url), inv, nil
}

// Invites lists a den's usable invites.
func (m *Manager) Invites(ctx context.Context, denID string) ([]denproto.Invite, error) {
	c, err := m.find(denID)
	if err != nil {
		return nil, err
	}
	var list denproto.InviteList
	if err := c.call(ctx, http.MethodGet, "/api/invites", nil, &list); err != nil {
		return nil, err
	}
	for i := range list.Invites {
		list.Invites[i].Code = nil
	}
	return list.Invites, nil
}

// RevokeInvite deletes an invite on a den.
func (m *Manager) RevokeInvite(ctx context.Context, denID, inviteID string) error {
	c, err := m.find(denID)
	if err != nil {
		return err
	}
	return c.call(ctx, http.MethodDelete, "/api/invites/"+inviteID, nil, nil)
}

// CheckAddress reaches a den at its public address, even when this install
// hosts it and normally uses loopback, and checks it proves its identity
// there. It is how an owner finds out whether members can reach the den.
func (m *Manager) CheckAddress(ctx context.Context, denID string) error {
	c, err := m.find(denID)
	if err != nil {
		return err
	}
	return m.CheckDen(ctx, c.j.denID, c.status().URL)
}

// Relocate gives a den a new address, for one that moved while this
// install was away and whose old address no longer answers. The den must
// prove its pinned identity there, and sign that address, before this
// install uses it.
func (m *Manager) Relocate(ctx context.Context, denID, address string) (Status, error) {
	c, err := m.find(denID)
	if err != nil {
		return Status{}, err
	}
	if c.own {
		return Status{}, inputError(errors.New("this computer hosts that den, and reaches it without an address"))
	}
	url, err := denproto.ReadDenURL(address)
	if err != nil {
		return Status{}, inputError(errors.New("enter the den's address, such as den.example.com"))
	}
	a := &api{base: url, client: m.HTTP, agent: m.agent}
	if a, _, _, err = a.reach(ctx, c.j.denID, nil); err != nil {
		return Status{}, err
	}
	if err := c.moveTo(ctx, a); err != nil {
		return Status{}, err
	}
	c.poke()
	return c.status(), nil
}

// UpdateDen changes the name, address, upload limits, limits for calls or
// retention period of a den this member owns.
func (m *Manager) UpdateDen(ctx context.Context, denID string, req denproto.DenUpdateRequest) error {
	c, err := m.find(denID)
	if err != nil {
		return err
	}
	if req.Limits != nil {
		if err := denproto.CheckLimits(*req.Limits); err != nil {
			return inputError(err)
		}
	}
	if req.CallLimits != nil {
		if err := denproto.CheckCallLimits(*req.CallLimits); err != nil {
			return inputError(err)
		}
	}
	if req.Retention != nil {
		if err := denproto.CheckRetention(*req.Retention); err != nil {
			return inputError(err)
		}
	}
	if req.SoundLimits != nil {
		if err := denproto.CheckSoundLimits(*req.SoundLimits); err != nil {
			return inputError(err)
		}
	}
	if req.EmojiLimits != nil {
		if err := denproto.CheckEmojiLimits(*req.EmojiLimits); err != nil {
			return inputError(err)
		}
	}
	var info denproto.Den
	return c.call(ctx, http.MethodPatch, "/api/den", req, &info)
}

// RetentionPreview says what a retention period of days would delete now
// in a den this member owns.
func (m *Manager) RetentionPreview(ctx context.Context, denID string, days int) (denproto.RetentionPreview, error) {
	var p denproto.RetentionPreview
	c, err := m.find(denID)
	if err != nil {
		return p, err
	}
	if days < 1 || days > denproto.MaxRetention {
		return p, inputError(fmt.Errorf("retention is 1 to %d days", denproto.MaxRetention))
	}
	if err := c.call(ctx, http.MethodGet, "/api/den/retention?days="+strconv.Itoa(days), nil, &p); err != nil {
		return p, err
	}
	if p.Messages < 0 || p.Bytes < 0 {
		return p, errors.New("the den's answer is malformed")
	}
	return p, nil
}

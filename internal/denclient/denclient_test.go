package denclient_test

import (
	"bytes"
	"context"
	"crypto/tls"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/Data-Corruption/dens.chat/internal/app"
	"github.com/Data-Corruption/dens.chat/internal/cache"
	"github.com/Data-Corruption/dens.chat/internal/den"
	"github.com/Data-Corruption/dens.chat/internal/denclient"
	"github.com/Data-Corruption/dens.chat/internal/denproto"
	"github.com/Data-Corruption/dens.chat/internal/media/ffmpeg"
	"github.com/Data-Corruption/dens.chat/internal/platform/database/vaultstore"
	denhttp "github.com/Data-Corruption/dens.chat/internal/platform/http/den"
	"github.com/Data-Corruption/dens.chat/internal/vault"
	"github.com/Data-Corruption/dens.chat/pkg/xlog"
)

// The test binary is its own media worker, as ffmpeg.TestWorkerEnv says.
func TestMain(m *testing.M) {
	if os.Getenv(ffmpeg.TestWorkerEnv) == "1" {
		os.Exit(ffmpeg.Work(os.Stdin, os.Stdout))
	}
	code := m.Run()
	if err := denclient.DropMigrated(); err != nil {
		fmt.Fprintln(os.Stderr, err)
		code = max(code, 1)
	}
	os.Exit(code)
}

// parallel runs a test beside the package's others where the run asks
// for it, as scripts/test.sh does on a development machine. CI's jobs
// and -windows don't, and run the package one test at a time.
func parallel(t *testing.T) {
	t.Helper()
	if os.Getenv("DENS_TEST_PARALLEL") != "" {
		t.Parallel()
	}
}

// store is one install's database, vault and log, and its media module,
// which its den and client share; and its client's cache, when the test
// gives it one.
type store struct {
	db      *sql.DB
	v       *vault.Vault
	log     *xlog.Logger
	storage den.Storage
	cache   *cache.Store
	// cacheDir is where the cache keeps its database and files.
	cacheDir string
}

func newStore(t *testing.T) store {
	t.Helper()
	dir := t.TempDir()
	log, err := xlog.New(filepath.Join(dir, "logs"), "error")
	if err != nil {
		t.Fatal(err)
	}
	db, err := denclient.MigratedDB(filepath.Join(dir, "db"), log)
	if err != nil {
		t.Fatal(err)
	}
	v, err := vault.New(denproto.Random(vault.KeySize))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close(); v.Close(); log.Close() })
	// The service sets the vault up at its first start.
	if err := vaultstore.Init(context.Background(), db, v.CheckValue()); err != nil {
		t.Fatal(err)
	}
	storage := den.Storage{Dir: filepath.Join(dir, "uploads"), Temp: filepath.Join(dir, "tmp"),
		Media: ffmpeg.TestRunner(nil)}
	for _, d := range []string{storage.Dir, storage.Temp} {
		if err := os.MkdirAll(d, 0o700); err != nil {
			t.Fatal(err)
		}
	}
	return store{db: db, v: v, log: log, storage: storage, cache: nil}
}

// newCachedStore is an install whose client keeps a cache, which outlasts
// the client's restarts as the install's does.
func newCachedStore(t *testing.T) store {
	t.Helper()
	s := newStore(t)
	s.cacheDir = filepath.Join(t.TempDir(), "cache")
	c, err := cache.Open(s.cacheDir, s.v, s.log, 0)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { c.Close() })
	s.cache = c
	return s
}

// denHost runs a den the way an install does: a public TLS address (Caddy's
// part, here https://example.com, which httptest's certificate covers) and
// a plain loopback listener for the owner's own client.
type denHost struct {
	t        *testing.T
	s        store
	d        *den.Den
	public   *httptest.Server
	loopback *httptest.Server
	handler  http.Handler
	// The ports the servers stand behind, through restarts.
	publicPort, loopbackPort *port
	// files counts the requests for files and previews the den answers,
	// history those for pages of history, changes those for what changed
	// since a version, and uploads those that upload; requests counts
	// every request but those for the member's record, which records
	// counts; upgrades are the members cursors the socket upgrades named,
	// and sends the bodies of the messages sent.
	files, history, changes, uploads, requests, records atomic.Int64
	upgradeMu                                           sync.Mutex
	upgrades                                            []string
	sends                                               []json.RawMessage
	// swaps answers a file's GET with another's, as a den that serves
	// bytes of its own under a file would.
	swaps map[string]string
	// held are the files whose GETs the den answers with headers and no
	// body, each until its channel closes, and holding counts those it
	// holds now.
	held    map[string]chan struct{}
	holding atomic.Int64
	// front, when set, stands in front of the den's router, as a den that
	// lies does: it gets each request, and answers it, by the den or not.
	front func(w http.ResponseWriter, r *http.Request, den http.Handler)
}

// lie puts front in front of the den's router, or with nil takes it away.
func (h *denHost) lie(front func(w http.ResponseWriter, r *http.Request, den http.Handler)) {
	h.upgradeMu.Lock()
	defer h.upgradeMu.Unlock()
	h.front = front
}

// swap has the den answer GETs of file's blob with other's, until restore.
func (h *denHost) swap(file, other string) {
	h.upgradeMu.Lock()
	defer h.upgradeMu.Unlock()
	if h.swaps == nil {
		h.swaps = map[string]string{}
	}
	h.swaps["/api/files/"+file] = "/api/files/" + other
}

func (h *denHost) restore() {
	h.upgradeMu.Lock()
	defer h.upgradeMu.Unlock()
	clear(h.swaps)
}

// hold has the den answer GETs of file's blob with its headers and no
// body, as a den that stalls would, until the test ends or the request
// does.
func (h *denHost) hold(file string) {
	h.t.Helper()
	release := make(chan struct{})
	h.upgradeMu.Lock()
	if h.held == nil {
		h.held = map[string]chan struct{}{}
	}
	h.held["/api/files/"+file] = release
	h.upgradeMu.Unlock()
	h.t.Cleanup(func() { close(release) })
}

func startDen(t *testing.T, s store, lifetime time.Duration) *denHost {
	t.Helper()
	h := &denHost{t: t, s: s, publicPort: holdPort(t), loopbackPort: holdPort(t)}
	h.open(lifetime, nil)
	t.Cleanup(h.stop)
	return h
}

// port is a loopback address a den's servers take turns behind for the
// whole test, so it isn't let go as the den restarts, when another test's
// server could take it. While no server stands behind it, it hangs up on
// what connects, as a stopped den's address refuses it.
type port struct {
	ln     net.Listener
	mu     sync.Mutex
	behind *portListener
}

func holdPort(t *testing.T) *port {
	t.Helper()
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { ln.Close() })
	p := &port{ln: ln}
	go func() {
		for {
			c, err := ln.Accept()
			if err != nil {
				return
			}
			p.mu.Lock()
			l := p.behind
			p.mu.Unlock()
			if l == nil || !l.give(c) {
				c.Close()
			}
		}
	}()
	return p
}

// listener stands a server behind the port, until the listener closes.
func (p *port) listener() net.Listener {
	l := &portListener{p: p, conns: make(chan net.Conn), done: make(chan struct{})}
	p.mu.Lock()
	p.behind = l
	p.mu.Unlock()
	return l
}

type portListener struct {
	p     *port
	conns chan net.Conn
	done  chan struct{}
	once  sync.Once
}

func (l *portListener) give(c net.Conn) bool {
	select {
	case l.conns <- c:
		return true
	case <-l.done:
		return false
	}
}

func (l *portListener) Accept() (net.Conn, error) {
	select {
	case c := <-l.conns:
		return c, nil
	case <-l.done:
		return nil, net.ErrClosed
	}
}

func (l *portListener) Close() error {
	l.once.Do(func() {
		close(l.done)
		l.p.mu.Lock()
		if l.p.behind == l {
			l.p.behind = nil
		}
		l.p.mu.Unlock()
	})
	return nil
}

func (l *portListener) Addr() net.Addr { return l.p.ln.Addr() }

// open starts the den and its servers behind its ports.
func (h *denHost) open(lifetime time.Duration, tlsConfig *tls.Config) {
	h.t.Helper()
	d, err := den.Open(context.Background(), h.s.db, h.s.v, h.s.log, h.s.storage)
	if err != nil {
		h.t.Fatal(err)
	}
	d.TokenLifetime = lifetime
	d.PresenceDelay = 50 * time.Millisecond
	d.PollDelay = 50 * time.Millisecond
	h.d = d
	routes := denhttp.New(&app.App{Den: d, Log: h.s.log})
	handler := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/api/me/record" {
			h.records.Add(1)
		} else {
			h.requests.Add(1)
		}
		switch p := r.URL.Path; {
		case strings.HasPrefix(p, "/api/files/"):
			h.files.Add(1)
			h.upgradeMu.Lock()
			if other, ok := h.swaps[p]; ok {
				r.URL.Path = other
			}
			release := h.held[p]
			h.upgradeMu.Unlock()
			if release != nil {
				h.holding.Add(1)
				defer h.holding.Add(-1)
				w.Header().Set("Content-Length", "4096")
				w.WriteHeader(http.StatusOK)
				_ = http.NewResponseController(w).Flush()
				select {
				case <-release:
				case <-r.Context().Done():
				}
				return
			}
		case r.Method == http.MethodGet && strings.HasPrefix(p, "/api/channels/") && strings.HasSuffix(p, "/messages"):
			h.history.Add(1)
		case p == "/api/changes":
			h.changes.Add(1)
		case r.Method == http.MethodPost && strings.HasPrefix(p, "/api/uploads"):
			h.uploads.Add(1)
		case p == "/api/ws":
			h.upgradeMu.Lock()
			h.upgrades = append(h.upgrades, r.URL.Query().Get("members"))
			h.upgradeMu.Unlock()
		case r.Method == http.MethodPost && strings.HasPrefix(p, "/api/channels/") && strings.HasSuffix(p, "/messages"):
			body, _ := io.ReadAll(r.Body)
			r.Body = io.NopCloser(bytes.NewReader(body))
			h.upgradeMu.Lock()
			h.sends = append(h.sends, body)
			h.upgradeMu.Unlock()
		}
		h.upgradeMu.Lock()
		front := h.front
		h.upgradeMu.Unlock()
		if front != nil {
			front(w, r, routes)
			return
		}
		routes.ServeHTTP(w, r)
	})
	h.handler = handler
	h.public = httptest.NewUnstartedServer(handler)
	h.loopback = httptest.NewUnstartedServer(handler)
	h.public.Listener.Close()
	h.public.Listener = h.publicPort.listener()
	h.loopback.Listener.Close()
	h.loopback.Listener = h.loopbackPort.listener()
	h.public.TLS = tlsConfig
	h.public.StartTLS()
	h.loopback.Start()
}

func (h *denHost) stop() {
	if h.public == nil {
		return
	}
	// The order of a real shutdown: close the listeners, then tell sockets
	// the den is restarting.
	h.public.Listener.Close()
	h.loopback.Listener.Close()
	h.d.CloseSockets(2 * time.Second)
	h.public.Close()
	h.loopback.Close()
	h.d.Close()
	h.public = nil
}

// restart replaces the den process on the same addresses: a new epoch.
func (h *denHost) restart() {
	h.t.Helper()
	tlsConfig := h.public.TLS
	lifetime := h.d.TokenLifetime
	h.stop()
	h.open(lifetime, tlsConfig)
}

// elsewhere serves the den at another public address, which it gives, as
// a den that moved does: https://example.com at another port.
func (h *denHost) elsewhere(t *testing.T) string {
	t.Helper()
	srv := httptest.NewTLSServer(h.handler)
	t.Cleanup(srv.Close)
	_, port, _ := net.SplitHostPort(srv.Listener.Addr().String())
	return "https://example.com:" + port
}

func (h *denHost) own() denclient.OwnDen {
	return func() (denproto.Den, string, bool) {
		info, ok := h.d.Info()
		return info, h.loopback.URL, ok
	}
}

// client starts a Manager whose HTTP client trusts the test certificate and
// reaches example.com at the den's public server.
func (h *denHost) client(t *testing.T, own denclient.OwnDen, setup ...func(*denclient.Manager)) *denclient.Manager {
	t.Helper()
	m, _ := h.clientVia(t, newStore(t), own, h.public.Listener.Addr().String(), setup...)
	return m
}

// clientFrom starts a Manager on an install's store, as the service does
// at every start, and returns a function that stops it.
func (h *denHost) clientFrom(t *testing.T, s store, own denclient.OwnDen) (*denclient.Manager, func()) {
	t.Helper()
	return h.clientVia(t, s, own, h.public.Listener.Addr().String())
}

// clientVia starts a Manager as clientFrom does, which reaches example.com
// at address, and example.com at another port at that port on loopback.
// setup changes it before it starts.
func (h *denHost) clientVia(t *testing.T, s store, own denclient.OwnDen, address string, setup ...func(*denclient.Manager)) (*denclient.Manager, func()) {
	t.Helper()
	m := denclient.New(s.db, s.v, s.log, "dens-test", own)
	m.Cache = s.cache
	m.TempDir = t.TempDir()
	m.Media = s.storage.Media
	transport := h.public.Client().Transport.(*http.Transport).Clone()
	transport.DialContext = func(ctx context.Context, network, addr string) (net.Conn, error) {
		if host, port, err := net.SplitHostPort(addr); err == nil && host == "example.com" {
			addr = address
			if port != "443" {
				addr = net.JoinHostPort("127.0.0.1", port)
			}
		}
		return (&net.Dialer{}).DialContext(ctx, network, addr)
	}
	// The clients keep the rest of what New gave them, as their refusal
	// of redirects.
	m.HTTP.Timeout, m.HTTP.Transport = 10*time.Second, transport
	m.Transfer.Transport = transport
	// Calls' media goes to the den's loopback ports, as its name does above.
	loopback := func() ([]netip.Addr, error) { return []netip.Addr{netip.MustParseAddr("127.0.0.1")}, nil }
	m.LocalAddrs = loopback
	m.LookupHost = func(context.Context, string) ([]netip.Addr, error) { return loopback() }
	m.MinTokenLife = 200 * time.Millisecond
	m.RenewLead = 600 * time.Millisecond
	m.RenewRetry = 100 * time.Millisecond
	m.BackoffMin, m.BackoffMax = 50*time.Millisecond, 500*time.Millisecond
	m.RestartMin, m.RestartMax = 50*time.Millisecond, 250*time.Millisecond
	for _, f := range setup {
		f(m)
	}
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() {
		defer close(done)
		if err := m.Run(ctx); err != nil {
			t.Error(err)
		}
	}()
	var once sync.Once
	stop := func() { once.Do(func() { cancel(); <-done }) }
	t.Cleanup(stop)
	return m, stop
}

func noOwnDen() (denproto.Den, string, bool) { return denproto.Den{}, "", false }

// waitFor polls until cond holds for the manager's only den.
func waitFor(t *testing.T, m *denclient.Manager, what string, cond func(denclient.Status) bool) denclient.Status {
	t.Helper()
	deadline := time.Now().Add(10 * time.Second)
	for {
		list := m.Statuses()
		if len(list) == 1 && cond(list[0]) {
			return list[0]
		}
		if time.Now().After(deadline) {
			t.Fatalf("timed out waiting for %s: %+v", what, list)
		}
		time.Sleep(20 * time.Millisecond)
	}
}

func connected(s denclient.Status) bool { return s.State == denclient.StateConnected }

func join(t *testing.T, m *denclient.Manager, invite, username string) denclient.Status {
	t.Helper()
	req := denclient.JoinRequest{Username: username, DisplayName: strings.ToUpper(username[:1]) + username[1:], Password: "correct horse"}
	var err error
	for range 100 { // Run may not have started yet
		_, err = m.Join(context.Background(), invite, req)
		if err != denclient.ErrNotStarted {
			break
		}
		time.Sleep(10 * time.Millisecond)
	}
	if err != nil {
		t.Fatal(err)
	}
	return waitFor(t, m, username+" connected", connected)
}

// The waits a member's Dens keeps are the protocol's and the design's,
// whatever the tests shorten them to.
func TestShippedWaits(t *testing.T) {
	parallel(t)
	m := denclient.New(nil, nil, nil, "dens-test", noOwnDen)
	transport := func(c *http.Client) time.Duration { return c.Transport.(*http.Transport).ResponseHeaderTimeout }
	for _, w := range []struct {
		name      string
		got, want time.Duration
	}{
		{"MinTokenLife", m.MinTokenLife, time.Minute},
		{"RenewLead", m.RenewLead, 10 * time.Minute},
		{"RenewRetry", m.RenewRetry, 30 * time.Second},
		{"PingInterval", m.PingInterval, 20 * time.Second},
		{"PingTimeout", m.PingTimeout, 10 * time.Second},
		{"BackoffMin", m.BackoffMin, 500 * time.Millisecond},
		{"BackoffMax", m.BackoffMax, 30 * time.Second},
		{"RestartMin", m.RestartMin, 500 * time.Millisecond},
		{"RestartMax", m.RestartMax, 5 * time.Second},
		{"RecordEvery", m.RecordEvery, time.Hour},
		{"CarryUnit", m.CarryUnit, time.Second},
		{"PageOfferWait", m.PageOfferWait, 10 * time.Second},
		{"PageQuiet", m.PageQuiet, 30 * time.Second},
		{"IconTimeout", m.IconTimeout, 30 * time.Second},
		{"HTTP.Timeout", m.HTTP.Timeout, 30 * time.Second},
		{"HTTP's ResponseHeaderTimeout", transport(m.HTTP), 30 * time.Second},
		{"Transfer.Timeout", m.Transfer.Timeout, 0},
		{"Transfer's ResponseHeaderTimeout", transport(m.Transfer), 30 * time.Second},
	} {
		if w.got != w.want {
			t.Errorf("%s is %v, not %v", w.name, w.got, w.want)
		}
	}
}

func TestJoinConnectAndRestart(t *testing.T) {
	parallel(t)
	h := startDen(t, newStore(t), time.Hour)
	code, err := h.d.Create(context.Background(), "Test Den", "https://example.com")
	if err != nil {
		t.Fatal(err)
	}

	owner := h.client(t, h.own())
	var joined denclient.Status
	for range 100 {
		joined, err = status(owner.JoinOwn(context.Background(), code, denclient.JoinRequest{Username: "alice", DisplayName: "Alice", Password: "correct horse"}))
		if err != denclient.ErrNotStarted {
			break
		}
		time.Sleep(10 * time.Millisecond)
	}
	if err != nil {
		t.Fatal(err)
	}
	if !joined.Own || joined.Role != denproto.RoleOwner || joined.URL != "https://example.com" {
		t.Fatalf("owner status %+v", joined)
	}
	waitFor(t, owner, "owner connected", connected)

	invite, _, err := owner.CreateInvite(context.Background(), joined.DenID, denproto.InviteCreateRequest{})
	if err != nil {
		t.Fatal(err)
	}
	member := h.client(t, noOwnDen)
	info, err := member.Preview(context.Background(), invite)
	if err != nil || info.Name != "Test Den" {
		t.Fatalf("preview %+v, %v", info, err)
	}
	status := join(t, member, invite, "bob")
	if status.Own || status.Role != denproto.RoleMember || status.Name != "Test Den" {
		t.Fatalf("member status %+v", status)
	}
	if _, err := member.Join(context.Background(), invite, denclient.JoinRequest{Username: "bob2", DisplayName: "B", Password: "correct horse"}); err != denclient.ErrAlreadyJoined {
		t.Fatalf("second join: %v", err)
	}

	name := "Renamed Den"
	if err := owner.UpdateDen(context.Background(), joined.DenID, denproto.DenUpdateRequest{Name: &name}); err != nil {
		t.Fatal(err)
	}
	waitFor(t, member, "the rename to arrive", func(s denclient.Status) bool { return s.Name == name })

	epoch := h.d.Hub.Epoch()
	h.restart()
	if h.d.Hub.Epoch() == epoch {
		t.Fatal("the restarted den kept its epoch")
	}
	waitFor(t, member, "reconnect after a den restart", func(s denclient.Status) bool {
		return connected(s) && s.Since > status.Since
	})
	name = "After Restart"
	if err := owner.UpdateDen(context.Background(), joined.DenID, denproto.DenUpdateRequest{Name: &name}); err != nil {
		t.Fatal(err)
	}
	waitFor(t, member, "events after the restart", func(s denclient.Status) bool { return s.Name == name })
}

// A client stopped as it starts stops cleanly, though the stop cuts its
// start's reads and writes short.
func TestStoppedAsItStarts(t *testing.T) {
	parallel(t)
	s := newStore(t)
	ctx := context.Background()
	// Another writer holds the database, so the start waits inside its
	// transaction until the stop.
	conn, err := s.db.Conn(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	if _, err := conn.ExecContext(ctx, `BEGIN IMMEDIATE`); err != nil {
		t.Fatal(err)
	}
	defer conn.ExecContext(ctx, `ROLLBACK`) //nolint:errcheck // the test's own hold
	m := denclient.New(s.db, s.v, s.log, "dens-test", noOwnDen)
	run, stop := context.WithCancel(ctx)
	done := make(chan error, 1)
	go func() { done <- m.Run(run) }()
	time.Sleep(100 * time.Millisecond)
	stop()
	select {
	case err := <-done:
		if err != nil {
			t.Fatalf("a client stopped as it started: %v", err)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("a client stopped as it started went on")
	}
}

func TestRenewalKeepsTheSocket(t *testing.T) {
	// Serial: each renewal must reach the den within its 600 ms lead, which tests beside it could slow past.
	h := startDen(t, newStore(t), 1500*time.Millisecond)
	code, err := h.d.Create(context.Background(), "Short Tokens", "https://example.com")
	if err != nil {
		t.Fatal(err)
	}
	m := h.client(t, h.own())
	for range 100 {
		_, err = m.JoinOwn(context.Background(), code, denclient.JoinRequest{Username: "alice", DisplayName: "Alice", Password: "correct horse"})
		if err != denclient.ErrNotStarted {
			break
		}
		time.Sleep(10 * time.Millisecond)
	}
	if err != nil {
		t.Fatal(err)
	}
	first := waitFor(t, m, "connected", connected)
	// Three token lifetimes: without renewal the den would close the socket
	// with 4001, and the status would change.
	time.Sleep(4500 * time.Millisecond)
	now := m.Statuses()[0]
	if !connected(now) || now.Since != first.Since {
		t.Fatalf("the socket didn't survive renewal: %+v, first connected %+v", now, first)
	}
}

// A sleeping phone's monotonic clock stops, and Go's timers with it, while
// its wall clock goes on. With the renewal's timer held, set for 50
// minutes on the monotonic clock, the session is renewed at the den's next
// ping once the wall clock passes the renewal's time, and not before; and
// the connection's log says how long it lasted by the wall clock.
func TestRenewalByTheWallClock(t *testing.T) {
	// Serial: it gives the renewal 2 seconds, which tests beside it could slow past.
	h := startDen(t, newStore(t), time.Hour)
	h.d.PingInterval = 100 * time.Millisecond
	code, err := h.d.Create(context.Background(), "Asleep", "https://example.com")
	if err != nil {
		t.Fatal(err)
	}
	s := newStore(t)
	if err := s.log.SetLevel("info"); err != nil {
		t.Fatal(err)
	}
	// ahead is how far the client's wall clock has gone past its monotonic
	// clock, as a phone's does while it sleeps.
	var ahead atomic.Int64
	m, _ := h.clientVia(t, s, h.own(), h.public.Listener.Addr().String(), func(m *denclient.Manager) {
		m.MinTokenLife, m.RenewLead, m.RenewRetry = time.Minute, 10*time.Minute, 30*time.Second
		m.Now = func() time.Time { return time.Now().Add(time.Duration(ahead.Load())) }
	})
	for range 100 {
		_, err = m.JoinOwn(context.Background(), code, denclient.JoinRequest{Username: "alice", DisplayName: "Alice", Password: "correct horse"})
		if err != denclient.ErrNotStarted {
			break
		}
		time.Sleep(10 * time.Millisecond)
	}
	if err != nil {
		t.Fatal(err)
	}
	first := waitFor(t, m, "connected", connected)
	expires := func() int64 {
		t.Helper()
		var at int64
		if err := h.s.db.QueryRow(`SELECT MAX(expires_at) FROM den_sessions`).Scan(&at); err != nil {
			t.Fatal(err)
		}
		return at
	}
	signedIn := expires()

	// Ten pings come while the renewal's time is 50 minutes off.
	time.Sleep(time.Second)
	if expires() != signedIn {
		t.Fatal("the session was renewed ahead of its time")
	}

	ahead.Store(int64(55 * time.Minute))
	passed := time.Now()
	for expires() == signedIn {
		if time.Since(passed) > 5*time.Second {
			t.Fatal("the den's pings didn't renew the session once the wall clock passed its time")
		}
		time.Sleep(10 * time.Millisecond)
	}
	if took := time.Since(passed); took > 2*time.Second {
		t.Errorf("the session was renewed %v after the wall clock passed its time, with the den pinging every 100 ms", took)
	}
	if now := m.Statuses()[0]; !connected(now) || now.Since != first.Since {
		t.Fatalf("the socket didn't stay up: %+v, first connected %+v", now, first)
	}

	// The connection lasted a second or two by the monotonic clock, and 55
	// minutes by the wall clock, which the log says.
	h.restart()
	closed := regexp.MustCompile(`its connection closed after (\S+): the den closed it with 1012`)
	var lasted string
	for deadline := time.Now().Add(10 * time.Second); lasted == ""; {
		logs, err := s.log.Newest(1 << 20)
		if err != nil {
			t.Fatal(err)
		}
		if got := closed.FindSubmatch(logs); got != nil {
			lasted = string(got[1])
		} else if time.Now().After(deadline) {
			t.Fatalf("no line about the connection closing in the log:\n%s", logs)
		}
		time.Sleep(20 * time.Millisecond)
	}
	if d, err := time.ParseDuration(lasted); err != nil || d < 55*time.Minute || d > 56*time.Minute {
		t.Errorf("the log says the connection lasted %s, not 55 minutes", lasted)
	}
}

func TestPinnedIdentityMismatch(t *testing.T) {
	parallel(t)
	h := startDen(t, newStore(t), time.Hour)
	if _, err := h.d.Create(context.Background(), "Real Den", "https://example.com"); err != nil {
		t.Fatal(err)
	}
	m := h.client(t, noOwnDen)
	forged := denproto.EncodeInvite(denproto.Random(denproto.IDSize), denproto.Random(denproto.InviteCodeSize), "https://example.com")
	if _, err := m.Preview(context.Background(), forged); !errors.Is(err, denproto.ErrWrongIdentity) {
		t.Fatalf("preview of a den with another identity: %v", err)
	}
}

// An https:// address in front of the plain den listener, which the owner
// can't notice (their own client uses loopback), is explained, caught by
// the address test, and fixed by changing the address.
func TestAddressProblems(t *testing.T) {
	parallel(t)
	h := startDen(t, newStore(t), time.Hour)
	wrong := strings.Replace(h.loopback.URL, "http:", "https:", 1)
	code, err := h.d.Create(context.Background(), "Misaddressed", wrong)
	if err != nil {
		t.Fatal(err)
	}
	owner := h.client(t, h.own())
	var joined denclient.Status
	for range 100 {
		joined, err = status(owner.JoinOwn(context.Background(), code, denclient.JoinRequest{Username: "alice", DisplayName: "Alice", Password: "correct horse"}))
		if err != denclient.ErrNotStarted {
			break
		}
		time.Sleep(10 * time.Millisecond)
	}
	if err != nil {
		t.Fatal(err)
	}
	waitFor(t, owner, "owner connected over loopback", connected)

	invite, _, err := owner.CreateInvite(context.Background(), joined.DenID, denproto.InviteCreateRequest{})
	if err != nil {
		t.Fatal(err)
	}
	member := h.client(t, noOwnDen)
	_, err = member.Preview(context.Background(), invite)
	if msg := denclient.Explain(err); !strings.Contains(msg, "answers plain HTTP") {
		t.Fatalf("preview through the wrong scheme explained as %q (%v)", msg, err)
	}
	if msg := denclient.Explain(owner.CheckAddress(context.Background(), joined.DenID)); !strings.Contains(msg, "answers plain HTTP") {
		t.Fatalf("the owner's address test explained %q", msg)
	}

	right := h.loopback.URL
	if err := owner.UpdateDen(context.Background(), joined.DenID, denproto.DenUpdateRequest{URL: &right}); err != nil {
		t.Fatal(err)
	}
	waitFor(t, owner, "the new address", func(s denclient.Status) bool { return s.URL == right })
	if err := owner.CheckAddress(context.Background(), joined.DenID); err != nil {
		t.Fatalf("address test after the fix: %v", err)
	}
	invite, _, err = owner.CreateInvite(context.Background(), joined.DenID, denproto.InviteCreateRequest{})
	if err != nil {
		t.Fatal(err)
	}
	join(t, member, invite, "bob")
}

// chatDen starts a den with an owner (alice) and a member (bob), both
// connected, and a channel; setup changes bob's Manager before it starts.
func chatDen(t *testing.T, setup ...func(*denclient.Manager)) (h *denHost, owner, member *denclient.Manager, denID, channelID string) {
	t.Helper()
	h = startDen(t, newStore(t), time.Hour)
	h.d.RelaxLimits() // the tests send faster than members may
	code, err := h.d.Create(context.Background(), "Chat Den", "https://example.com")
	if err != nil {
		t.Fatal(err)
	}
	owner = h.client(t, h.own())
	var joined denclient.Status
	for range 100 {
		joined, err = status(owner.JoinOwn(context.Background(), code, denclient.JoinRequest{Username: "alice", DisplayName: "Alice", Password: "correct horse"}))
		if err != denclient.ErrNotStarted {
			break
		}
		time.Sleep(10 * time.Millisecond)
	}
	if err != nil {
		t.Fatal(err)
	}
	denID = joined.DenID
	waitFor(t, owner, "owner connected", connected)
	invite, _, err := owner.CreateInvite(context.Background(), denID, denproto.InviteCreateRequest{})
	if err != nil {
		t.Fatal(err)
	}
	member = h.client(t, noOwnDen, setup...)
	join(t, member, invite, "bob")
	name := "general"
	if err := owner.Manage(context.Background(), denID, "channels", http.MethodPost, "", denproto.ChannelRequest{Name: &name}); err != nil {
		t.Fatal(err)
	}
	for _, m := range []*denclient.Manager{owner, member} {
		deadline := time.Now().Add(5 * time.Second)
		for {
			v, err := m.View(denID)
			if err == nil && len(v.Channels) == 1 {
				channelID = v.Channels[0].ID
				break
			}
			if time.Now().After(deadline) {
				t.Fatalf("the channel never reached a client: %+v %v", v, err)
			}
			time.Sleep(20 * time.Millisecond)
		}
	}
	return h, owner, member, denID, channelID
}

func send(t *testing.T, m *denclient.Manager, denID, channelID, text string) denproto.Message {
	t.Helper()
	msg, err := m.Send(context.Background(), denID, channelID, denclient.PageSend{SendRequest: denproto.SendRequest{Nonce: denproto.Random(16), Text: text}})
	if err != nil {
		t.Fatal(err)
	}
	return msg.Message
}

// status is the status of a den just joined.
func status(j denclient.Joined, err error) (denclient.Status, error) { return j.Status, err }

// collect reads message.created events from a page stream until it has
// want distinct messages, failing on a duplicate.
func collect(t *testing.T, stream <-chan denclient.PageEvent, want int) []string {
	t.Helper()
	var ids []string
	seen := map[string]bool{}
	timeout := time.After(10 * time.Second)
	for len(ids) < want {
		select {
		case e, ok := <-stream:
			if !ok {
				t.Fatal("the page stream closed")
			}
			for _, ev := range e.Events {
				if ev.T != denproto.EventMessageCreated {
					continue
				}
				var m denproto.Message
				json.Unmarshal(ev.D, &m)
				if seen[m.ID] {
					t.Fatalf("message %s arrived twice", m.ID)
				}
				seen[m.ID] = true
				ids = append(ids, m.ID)
			}
		case <-timeout:
			t.Fatalf("got %d of %d messages: %v", len(ids), want, ids)
		}
	}
	return ids
}

// A member whose connection drops catches up on reconnect without gaps or
// duplicates: the den replays what they missed.
func TestChatCatchUp(t *testing.T) {
	parallel(t)
	h, owner, member, denID, channelID := chatDen(t)
	stream, stop := member.Stream()
	defer stop()
	var sent []string
	for i := range 3 {
		sent = append(sent, send(t, owner, denID, channelID, fmt.Sprintf("before %d", i)).ID)
	}
	got := collect(t, stream, 3)

	view, _ := member.View(denID)
	bob, _ := denproto.ParseID(view.Me.ID)
	h.d.CloseMemberSockets(bob, denproto.CloseTooSlow, "too slow")
	for i := range 5 {
		sent = append(sent, send(t, owner, denID, channelID, fmt.Sprintf("while away %d", i)).ID)
	}
	got = append(got, collect(t, stream, 5)...)
	if strings.Join(got, ",") != strings.Join(sent, ",") {
		t.Fatalf("the member got %v, want %v", got, sent)
	}

	page, err := member.History(context.Background(), denID, channelID, denclient.HistoryQuery{Limit: 3})
	if err != nil || len(page.Messages) != 3 || page.Messages[2].ID != sent[7] || !page.HasOlder {
		t.Fatalf("history: %+v %v", page, err)
	}
	older, err := member.History(context.Background(), denID, channelID, denclient.HistoryQuery{Before: page.Messages[0].ID})
	if err != nil || len(older.Messages) != 5 || older.HasOlder {
		t.Fatalf("older: %+v %v", older, err)
	}
	if _, err := member.History(context.Background(), denID, "../den", denclient.HistoryQuery{}); err == nil {
		t.Fatal("a path in place of a channel ID was passed on")
	}
}

func TestChatEditsAndMentions(t *testing.T) {
	parallel(t)
	h, owner, member, denID, channelID := chatDen(t)
	msg := send(t, member, denID, channelID, "first draft")
	edited, err := member.Edit(context.Background(), denID, channelID, msg.ID, denclient.PageEdit{EditRequest: denproto.EditRequest{Revision: 1, Text: "second draft"}})
	if err != nil || edited.Revision != 2 {
		t.Fatalf("edit: %+v %v", edited, err)
	}
	_, err = member.Edit(context.Background(), denID, channelID, msg.ID, denclient.PageEdit{EditRequest: denproto.EditRequest{Revision: 1, Text: "stale"}})
	var conflict *denclient.ErrEditConflict
	if !errors.As(err, &conflict) || conflict.Current.Text != "second draft" {
		t.Fatalf("stale edit: %v", err)
	}

	reply, err := owner.Send(context.Background(), denID, channelID, denclient.PageSend{SendRequest: denproto.SendRequest{Nonce: denproto.Random(16), Text: "a reply", ReplyTo: msg.ID}})
	if err != nil || reply.Reply == nil || reply.Reply.Text != "second draft" {
		t.Fatalf("reply: %+v %v", reply, err)
	}
	page, err := member.History(context.Background(), denID, channelID, denclient.HistoryQuery{})
	if err != nil || len(page.Messages) != 2 || page.Messages[1].Reply == nil || page.Messages[1].Reply.AuthorID != msg.AuthorID {
		t.Fatalf("the reply's preview in history: %+v %v", page, err)
	}

	stream, stop := member.Stream()
	defer stop()
	mention := send(t, owner, denID, channelID, "hey @bob")
	// The page gets the counted read state with the event.
	timeout := time.After(5 * time.Second)
	for counted := false; !counted; {
		select {
		case e := <-stream:
			for _, r := range e.Reads {
				counted = counted || (r.ChannelID == channelID && r.MentionCount == 1 && r.LastMessage == mention.ID)
			}
		case <-timeout:
			t.Fatal("the page never got the mention's read state")
		}
	}
	readState := func() denproto.ReadState {
		v, _ := member.View(denID)
		for _, r := range v.ReadStates {
			if r.ChannelID == channelID {
				return r
			}
		}
		return denproto.ReadState{}
	}
	deadline := time.Now().Add(5 * time.Second)
	for readState().MentionCount != 1 || readState().LastMessage != mention.ID {
		if time.Now().After(deadline) {
			t.Fatalf("the mention wasn't counted: %+v", readState())
		}
		time.Sleep(20 * time.Millisecond)
	}
	if err := member.MarkRead(context.Background(), denID, channelID, mention.ID); err != nil {
		t.Fatal(err)
	}
	for readState().MentionCount != 0 || readState().ReadPosition != mention.ID {
		if time.Now().After(deadline) {
			t.Fatalf("reading didn't clear the mention: %+v", readState())
		}
		time.Sleep(20 * time.Millisecond)
	}
	_ = h
}

// The dens list marks each den with its channels unread and the mentions
// waiting in them, and the pages hear as messages and reading move
// them.
func TestStatusMarksWhatWaits(t *testing.T) {
	parallel(t)
	_, owner, member, denID, channelID := chatDen(t)
	marks := func() (unread, mentions int) {
		for _, s := range member.Statuses() {
			if s.DenID == denID {
				return s.Unread, s.Mentions
			}
		}
		return -1, -1
	}
	watch, stop := member.Watch()
	defer stop()
	// waitMarks waits for the marks, waking only as the pages would be
	// told, so a change they aren't told of fails.
	waitMarks := func(unread, mentions int, what string) {
		t.Helper()
		deadline := time.After(5 * time.Second)
		for {
			if u, m := marks(); u == unread && m == mentions {
				return
			}
			select {
			case <-watch:
			case <-deadline:
				if u, m := marks(); u != unread || m != mentions {
					t.Fatalf("%s: %d unread and %d mentions, not %d and %d", what, u, m, unread, mentions)
				}
				t.Fatalf("%s: the marks changed, but the pages weren't told", what)
			}
		}
	}
	waitMarks(0, 0, "before anything was said")
	send(t, owner, denID, channelID, "nobody in particular")
	waitMarks(1, 0, "a message")
	send(t, owner, denID, channelID, "hey @bob")
	waitMarks(1, 1, "a mention")
	send(t, member, denID, channelID, "my own reply")
	waitMarks(0, 0, "the member's own message, which reads the channel")
	first := send(t, owner, denID, channelID, "hey again @bob")
	send(t, owner, denID, channelID, "and once more @bob")
	waitMarks(1, 2, "two more mentions")
	if err := member.MarkRead(context.Background(), denID, channelID, first.ID); err != nil {
		t.Fatal(err)
	}
	waitMarks(1, 1, "read up to the first of them")
}

// Mark all as read, from the member's Dens through the den's route, moves
// every channel and DM they see to its newest message, telling their pages
// of each, and writes no position where they can't see: a staff-only
// channel, or the owner's DM with carol.
func TestMarkAllReadThroughTheDen(t *testing.T) {
	parallel(t)
	h, owner, member, denID, general := chatDen(t)
	ctx := context.Background()
	staffOnly, name := true, "staff"
	if err := owner.Manage(ctx, denID, "channels", http.MethodPost, "", denproto.ChannelRequest{Name: &name, StaffOnly: &staffOnly}); err != nil {
		t.Fatal(err)
	}
	staff := viewOf(t, owner, denID, "the staff channel", func(v denclient.View) bool { return len(v.Channels) == 2 }).Channels
	staffID := staff[slices.IndexFunc(staff, func(c denproto.Channel) bool { return c.StaffOnly })].ID
	send(t, owner, denID, general, "one")
	last := send(t, owner, denID, general, "two")
	send(t, owner, denID, staffID, "for staff")
	dm := openDM(t, owner, member, denID)
	readyDM(t, owner, member, denID, dm)
	psst := send(t, owner, denID, dm, "psst")
	invite, _, err := owner.CreateInvite(ctx, denID, denproto.InviteCreateRequest{})
	if err != nil {
		t.Fatal(err)
	}
	carol := h.client(t, noOwnDen)
	join(t, carol, invite, "carol")
	theirs := openDM(t, owner, carol, denID)
	readyDM(t, owner, carol, denID, theirs)
	send(t, owner, denID, theirs, "not bob's")

	reads := func(v denclient.View) map[string]denproto.ReadState {
		out := map[string]denproto.ReadState{}
		for _, r := range v.ReadStates {
			out[r.ChannelID] = r
		}
		return out
	}
	v := viewOf(t, member, denID, "general and the DM unread", func(v denclient.View) bool {
		r := reads(v)
		return r[general].LastMessage == last.ID && r[dm].LastMessage == psst.ID && r[general].ReadPosition == "" && r[dm].ReadPosition == ""
	})
	if !v.ReadAll {
		t.Fatal("the den's info doesn't say it marks every channel read")
	}
	stream, stop := member.Stream()
	defer stop()
	if err := member.MarkAllRead(ctx, denID); err != nil {
		t.Fatal(err)
	}
	told := map[string]bool{}
	timeout := time.After(5 * time.Second)
	for !told[general] || !told[dm] {
		select {
		case e := <-stream:
			for _, r := range e.Reads {
				if r.ReadPosition == r.LastMessage && r.ReadPosition != "" {
					told[r.ChannelID] = true
				}
			}
		case <-timeout:
			t.Fatalf("the pages were told of %v, not general and the DM", told)
		}
	}
	viewOf(t, member, denID, "general and the DM read", func(v denclient.View) bool {
		r := reads(v)
		return r[general].ReadPosition == last.ID && r[dm].ReadPosition == psst.ID
	})
	bob, _ := denproto.ParseID(me(t, member, denID).ID)
	for _, id := range []string{staffID, theirs} {
		cid, _ := denproto.ParseID(id)
		var n int
		if err := h.s.db.QueryRow(`SELECT count(*) FROM den_read_states WHERE member_id = ? AND channel_id = ?`, bob, cid).Scan(&n); err != nil {
			t.Fatal(err)
		}
		if n != 0 {
			t.Errorf("bob has a read position in channel %s, which he can't see", id)
		}
	}
}

// A den restart resyncs: the page is told to reload, and history still
// pages from the den.
func TestChatResetAfterRestart(t *testing.T) {
	parallel(t)
	h, owner, member, denID, channelID := chatDen(t)
	send(t, owner, denID, channelID, "before the restart")
	stream, stop := member.Stream()
	defer stop()
	h.restart()
	timeout := time.After(10 * time.Second)
	for reset := false; !reset; {
		select {
		case e := <-stream:
			reset = e.Reset
		case <-timeout:
			t.Fatal("no reset after the den restarted")
		}
	}
	page, err := member.History(context.Background(), denID, channelID, denclient.HistoryQuery{})
	if err != nil || len(page.Messages) != 1 {
		t.Fatalf("history after the restart: %+v %v", page, err)
	}
}

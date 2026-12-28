package denclient

import (
	"context"
	"crypto/ed25519"
	"encoding/json"
	"errors"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/coder/websocket"

	"github.com/Data-Corruption/dens.chat/internal/denproto"
	"github.com/Data-Corruption/dens.chat/internal/vault"
)

// The approving device brings a den only where it's connected by a ready
// on this connection, the den takes a device from another, the device's
// seal there is in use and no start over waits; every other den is left,
// with the reason the new device shows.
func TestWhyACarryLeavesADen(t *testing.T) {
	parallel(t)
	seal, err := vault.NewSecret(denproto.NewSeal())
	if err != nil {
		t.Fatal(err)
	}
	defer seal.Close()
	for _, tc := range []struct {
		name   string
		change func(*conn)
		want   string
	}{
		{"connected, with its seal", func(*conn) {}, ""},
		{"signed out", func(c *conn) { c.state = StateRevoked }, denproto.CarrySignedOut},
		{"retrying", func(c *conn) { c.state = StateOffline }, denproto.CarryOffline},
		{"connecting", func(c *conn) { c.state = StateConnecting }, denproto.CarryOffline},
		{"no socket", func(c *conn) { c.ws = nil }, denproto.CarryOffline},
		{"no state yet", func(c *conn) { c.den = nil }, denproto.CarryOffline},
		{"a den without the route", func(c *conn) { c.den.vouch = false }, denproto.CarryOld},
		{"no seal, or one set aside", func(c *conn) { c.j.seal, c.j.parked = nil, seal }, denproto.CarryNoKey},
		{"a start over waiting", func(c *conn) { c.j.startOver = true }, denproto.CarryWaiting},
		{"signed out of a den that waits", func(c *conn) { c.state, c.j.startOver = StateRevoked, true }, denproto.CarrySignedOut},
	} {
		c := &conn{state: StateConnected, ws: &websocket.Conn{}, den: &denState{vouch: true}, j: &joined{seal: seal}}
		tc.change(c)
		if got := carryWhyLocked(c); got != tc.want {
			t.Errorf("%s: %q, want %q", tc.name, got, tc.want)
		}
	}
}

// A device shows a code for a den it's connected to that takes one, whose
// seal it holds in use: what the new device would be handed.
func TestWhichDensACodeIsFor(t *testing.T) {
	parallel(t)
	seal, err := vault.NewSecret(denproto.NewSeal())
	if err != nil {
		t.Fatal(err)
	}
	defer seal.Close()
	for name, change := range map[string]func(*conn){
		"":                     func(*conn) {},
		"retrying":             func(c *conn) { c.state = StateOffline },
		"no socket":            func(c *conn) { c.ws = nil },
		"no state yet":         func(c *conn) { c.den = nil },
		"an older den":         func(c *conn) { c.den.deviceLinks = false },
		"no way for the carry": func(c *conn) { c.den.relay = false },
		"no seal in use":       func(c *conn) { c.j.seal, c.j.parked = nil, seal },
		"a start over waiting": func(c *conn) { c.j.startOver = true },
	} {
		c := &conn{state: StateConnected, ws: &websocket.Conn{}, den: &denState{deviceLinks: true, relay: true}, j: &joined{seal: seal}}
		change(c)
		if got := c.linksLocked(); got != (name == "") {
			t.Errorf("%q: %v", name, got)
		}
	}
}

// A v1.17.0 den's ready says nothing of taking a device from another, so
// a carry leaves it for a sign-in by hand.
func TestAnOlderDenTakesNoCarry(t *testing.T) {
	parallel(t)
	o := readOlderDen(t)
	if o.Ready.Den.Vouch || o.Ready.Den.CollectionLinks {
		t.Fatal("v1.17.0's capture says what it couldn't")
	}
	s := newState()
	if err := s.load(o.Ready.Den.ID, o.Ready, nil, nil, nil, time.Now()); err != nil {
		t.Fatal(err)
	}
	seal, err := vault.NewSecret(denproto.NewSeal())
	if err != nil {
		t.Fatal(err)
	}
	defer seal.Close()
	c := &conn{state: StateConnected, ws: &websocket.Conn{}, den: s, j: &joined{seal: seal}}
	if got := carryWhyLocked(c); got != denproto.CarryOld {
		t.Fatalf("an older den: %q", got)
	}
}

// nowhere is an address nothing answers at: it hangs up on what
// connects, where a dial to a closed port waits out its time limit under
// WSL's mirrored networking.
func nowhere(t *testing.T) string {
	t.Helper()
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { ln.Close() })
	go func() {
		for {
			c, err := ln.Accept()
			if err != nil {
				return
			}
			c.Close()
		}
	}()
	return "http://" + ln.Addr().String()
}

// approvalAt is a manager with one den, at an address nothing answers,
// where this device answered a sign-in whose exchange made key.
func approvalAt(t *testing.T, key []byte) (m *Manager, den, request, digits string) {
	t.Helper()
	m = testManager(t)
	m.Now = time.Now
	m.carries, m.carried, m.bringing = map[string]*carryOut{}, map[string]*carryIn{}, map[string]string{}
	device, err := vault.GenerateSigningKey()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(device.Close)
	seal, err := vault.NewSecret(denproto.NewSeal())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(seal.Close)
	id := denproto.Bytes(denproto.Random(denproto.IDSize))
	check := strings.Repeat("12345678", denproto.CheckDigits/8)
	r := denproto.DeviceRequest{ID: denproto.Random(denproto.RequestIDSize), KeyID: denproto.Random(denproto.IDSize),
		ExpiresAt: time.Now().Add(time.Minute).UnixMilli()}
	c := &conn{m: m, j: &joined{denID: id, key: device, seal: seal}, api: &api{base: nowhere(t), client: &http.Client{Timeout: 2 * time.Second}},
		approvals: map[string]*approval{r.ID.String(): {context: []byte("x"), result: &denproto.Result{Key: key, Check: check}, request: r}}}
	m.conns = []*conn{c}
	return m, id.String(), r.ID.String(), denproto.FormatCheckHalf(denproto.CheckHalf(check, true))
}

// An approval whose exchange key was cleared, as a request's end clears
// it, hands nothing over: no seal is sealed under the key of zeros that's
// left, which anyone holds, the den isn't asked, and no carry is kept.
// v1.18.0 copied the key's slice outside the lock, and sealed with
// whatever it held by then.
func TestAnApprovalWithAClearedKeyHandsNothingOver(t *testing.T) {
	parallel(t)
	m, den, request, digits := approvalAt(t, make([]byte, denproto.DMKeySize))
	err := m.ApproveSignIn(context.Background(), den, request, digits)
	var input *InputError
	if !errors.As(err, &input) || !strings.Contains(err.Error(), "isn't waiting any more") {
		t.Fatalf("approving with a cleared key: %v", err)
	}
	if len(m.carries) != 0 {
		t.Fatal("a carry was kept for an approval that handed nothing over")
	}
	// With its key, the same approval goes on to the den, which nothing
	// answers here: the refusal above was the key's.
	m, den, request, digits = approvalAt(t, denproto.Random(denproto.DMKeySize))
	if err := m.ApproveSignIn(context.Background(), den, request, digits); err == nil || errors.As(err, &input) {
		t.Fatalf("approving with the exchange's key, at a den away: %v", err)
	}
	if len(m.carries) != 0 {
		t.Fatal("a carry was kept for an approval the den never took")
	}
}

// A sign-in that fails as it's kept lets its device key go, and leaves
// nothing a dismissal after it would let go twice.
func TestAFailedFinishLetsTheKeyGo(t *testing.T) {
	parallel(t)
	m := testManager(t)
	m.Now = time.Now
	m.signIns = map[string]*pendingSignIn{}
	key, err := vault.GenerateSigningKey()
	if err != nil {
		t.Fatal(err)
	}
	den := denproto.Bytes(denproto.Random(denproto.IDSize))
	// The den's answer names another den, which the finish refuses before
	// it keeps anything.
	p := &pendingSignIn{view: SignInView{ID: "1", Stage: SignInApproved, Checked: true}, denID: den, username: "bob", key: key,
		result:  &denproto.Result{Key: denproto.Random(denproto.DMKeySize), Check: strings.Repeat("1", denproto.CheckDigits)},
		session: &denproto.SignInResponse{}, handover: denproto.Random(denproto.HandoverSize), stop: func() {}}
	m.signIns["1"] = p
	m.finishSignIn(context.Background(), p)
	if p.view.Stage != SignInFailed || p.key != nil {
		t.Fatalf("a finish the den's answer failed left the sign-in %+v", p.view)
	}
	if _, open := key.TrySign([]byte("x")); open {
		t.Fatal("a failed sign-in kept its device key")
	}
	m.DismissSignIn("1")
	m.finishSignIn(context.Background(), p)
	if len(m.signIns) != 0 || len(m.conns) != 0 {
		t.Fatal("a dismissed sign-in finished")
	}
}

// Approving the same device again, as a den that goes on listing its
// request has the member do, keeps the carry there is: its answer stands,
// and it still has its keys to take back.
func TestASecondApprovalKeepsTheCarry(t *testing.T) {
	parallel(t)
	m := testManager(t)
	m.Now = time.Now
	m.carries, m.carried, m.bringing = map[string]*carryOut{}, map[string]*carryIn{}, map[string]string{}
	ctx, cancel := context.WithCancel(context.Background())
	m.ctx = ctx
	defer m.wg.Wait()
	defer cancel()
	den, device := denproto.Bytes(denproto.Random(denproto.IDSize)), denproto.Bytes(denproto.Random(denproto.IDSize))
	key, err := denproto.CarryKey(denproto.Random(denproto.DMKeySize))
	if err != nil {
		t.Fatal(err)
	}
	ends := time.Now().Add(time.Minute).UnixMilli()
	m.startCarry(den, device, key, ends, false)
	m.carryMu.Lock()
	if len(m.carries) != 1 {
		t.Fatalf("%d carries for one approval", len(m.carries))
	}
	var first *carryOut
	for _, o := range m.carries {
		first = o
		o.state = carryDeclined
	}
	m.carryMu.Unlock()
	m.startCarry(den, device, key, ends, false)
	m.carryMu.Lock()
	defer m.carryMu.Unlock()
	if len(m.carries) != 1 || m.carries[first.id] != first || first.state != carryDeclined {
		t.Fatalf("a second approval left %d carries, the first %q", len(m.carries), first.state)
	}
	// Another device's approval is a carry of its own.
	m.carryMu.Unlock()
	m.startCarry(den, denproto.Random(denproto.IDSize), key, ends, false)
	m.carryMu.Lock()
	if len(m.carries) != 2 {
		t.Fatalf("%d carries for two devices", len(m.carries))
	}
}

// A sign-in dismissed as its answer comes clears its keys, so the exchange
// waits for the lock that's done under, and takes none it cleared.
func TestDismissingASignInAsItsAnswerComes(t *testing.T) {
	parallel(t)
	m := testManager(t)
	key, err := vault.GenerateSigningKey()
	if err != nil {
		t.Fatal(err)
	}
	ctx, stop := context.WithCancel(context.Background())
	p := &pendingSignIn{key: key, stop: stop, context: []byte("a test's")}
	var offer denproto.ExchangeOffer
	if p.starter, offer, err = denproto.StartExchange(p.context); err != nil {
		t.Fatal(err)
	}
	_, answer, err := denproto.AnswerExchange(p.context, offer)
	if err != nil {
		t.Fatal(err)
	}
	done := make(chan error, 1)
	m.mu.Lock()
	go func() {
		_, _, err := m.finishAnswer(ctx, p, answer)
		done <- err
	}()
	select {
	case <-done:
		t.Error("the exchange used its keys while they could be cleared")
		done <- context.Canceled
	case <-time.After(200 * time.Millisecond):
	}
	p.end(SignInCancelled, "")
	m.mu.Unlock()
	if err := <-done; !errors.Is(err, context.Canceled) {
		t.Errorf("the exchange went on past the dismissal: %v", err)
	}
}

// What asks a den in the background may outlast the den here: forgotten as
// its challenge is on the way, it fails the request, and signs nothing.
func TestADenForgottenAsItsChallengeComes(t *testing.T) {
	parallel(t)
	pub, identity, err := ed25519.GenerateKey(nil)
	if err != nil {
		t.Fatal(err)
	}
	device, err := vault.GenerateSigningKey()
	if err != nil {
		t.Fatal(err)
	}
	var logins atomic.Int64
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/auth/challenge" {
			logins.Add(1)
			return
		}
		var req denproto.ChallengeRequest
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			t.Error(err)
		}
		device.Close()
		nonce, url := denproto.Random(denproto.NonceSize), "https://den.example.com"
		denproto.WriteJSON(w, http.StatusOK, denproto.ChallengeResponse{Nonce: nonce, DenKey: denproto.Bytes(pub), URL: url,
			DenSig: ed25519.Sign(identity, denproto.DenChallengeMessage(req.ClientNonce, nonce, url))})
	}))
	t.Cleanup(srv.Close)
	m := testManager(t)
	m.Now = time.Now
	c := &conn{m: m, j: &joined{denID: denproto.ID(pub), key: device}, api: &api{base: srv.URL, client: srv.Client(), own: true}}
	if err := c.call(context.Background(), http.MethodGet, "/api/me/devices", nil, nil); !errors.Is(err, ErrNotStarted) {
		t.Errorf("the request ended with %v", err)
	}
	if logins.Load() != 0 {
		t.Error("the den was asked for a session with a key let go")
	}
}

// Done, pressed as the new device's first message lands, hides a carry the
// member already allowed, and declines one still offered.
func TestDoneDeclinesNoAllowedCarry(t *testing.T) {
	parallel(t)
	m := testManager(t)
	m.carries = map[string]*carryOut{}
	for _, allowed := range []bool{true, false} {
		o := &carryOut{id: "c1", allowed: allowed, state: CarryOffer, asked: make(chan struct{}, 1)}
		m.carries[o.id] = o
		m.DismissCarry(o.id)
		if declined := o.state == carryDeclined; declined == allowed || o.hidden != allowed || len(o.asked) == 1 == allowed {
			t.Errorf("allowed %t: state %q, hidden %t, %d answers", allowed, o.state, o.hidden, len(o.asked))
		}
	}
}

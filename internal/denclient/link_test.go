package denclient_test

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"sync/atomic"
	"testing"

	"github.com/Data-Corruption/dens.chat/internal/denclient"
	"github.com/Data-Corruption/dens.chat/internal/denproto"
)

// showCode opens a link at a den, once the device can.
func showCode(t *testing.T, m *denclient.Manager, den string) denclient.LinkCodeView {
	t.Helper()
	soon(t, "the den to take a code", func() bool { return statusAt(m, den).Links })
	code, err := m.OpenLink(context.Background(), den)
	if err != nil {
		t.Fatal(err)
	}
	if code.Code == nil || m.Link() == nil || m.Link().Stage != denclient.LinkOpen {
		t.Fatalf("the code shown: %+v %+v", code, m.Link())
	}
	return code
}

func readCode(m *denclient.Manager, den string, code denclient.LinkCodeView) (denclient.SignInView, error) {
	return m.LinkSignIn(context.Background(), denclient.LinkSignInRequest{Den: code.URL, DenID: den, Secret: code.Secret})
}

func linkAt(t *testing.T, m *denclient.Manager, stage string) denclient.LinkView {
	t.Helper()
	var got denclient.LinkView
	soon(t, "the link "+stage, func() bool {
		if l := m.Link(); l != nil {
			got = *l
		}
		return got.Stage == stage
	})
	return got
}

// toAsking takes a code as far as the question, which waits.
func (p *carryPair) toAsking(t *testing.T) (denclient.LinkView, denclient.SignInView) {
	t.Helper()
	code := showCode(t, p.bob, p.den1)
	in, err := readCode(p.laptop, p.den1, code)
	if err != nil {
		t.Fatal(err)
	}
	return linkAt(t, p.bob, denclient.LinkAsking), in
}

func (p *carryPair) nobodyIn(t *testing.T) {
	t.Helper()
	if n := len(devicesAt(t, p.bob, p.den1)); n != 1 {
		t.Errorf("%d devices at the den", n)
	}
	if len(p.laptop.Statuses()) != 0 {
		t.Error("the new device is in a den")
	}
}

func signInEnds(t *testing.T, m *denclient.Manager, id, stage string) denclient.SignInView {
	t.Helper()
	return waitSignIn(t, m, id, func(v denclient.SignInView) bool { return v.Stage == stage })
}

// One code and one Allow sign a new device in to every den the member is
// in, with their seal at each, no digits and no offer to answer. Until
// Allow, nothing is in.
func TestACodeSignsADeviceInEverywhere(t *testing.T) {
	parallel(t)
	p := newCarryPair(t)
	link, in := p.toAsking(t)
	if link.Label != p.laptop.Label() || link.DenID != p.den1 || !in.Linked || in.Username != "bob" || in.DenName != "First Den" || in.Half != "" {
		t.Fatalf("the question %+v, and the new device's wait %+v", link, in)
	}
	p.nobodyIn(t)
	if n := len(statusAt(p.bob, p.den1).Requests); n != 0 {
		t.Errorf("%d sign-ins to approve by digits", n)
	}
	var offered atomic.Bool
	watch, stop := p.bob.Watch()
	defer stop()
	go func() {
		for range watch {
			for _, c := range p.bob.Carries() {
				if c.State == denclient.CarryOffer {
					offered.Store(true)
				}
			}
		}
	}()
	if err := p.bob.AllowLink(context.Background(), link.ID); err != nil {
		t.Fatal(err)
	}
	ready := linkAt(t, p.bob, denclient.LinkReady)
	signInEnds(t, p.laptop, in.ID, denclient.SignInDone)
	p.connected(t, p.laptop)
	if started := offerFrom(t, p.bob, p.den1, denclient.CarryStarted); started.ID != ready.Carry || started.Label != p.laptop.Label() {
		t.Errorf("the carry %+v isn't the link's %+v", started, ready)
	}
	if offered.Load() {
		t.Error("the member was asked again about their other dens")
	}
	for _, den := range []string{p.den1, p.den2} {
		want, _ := p.bob.ShowSeal(den)
		if got, err := p.laptop.ShowSeal(den); err != nil || got != want {
			t.Errorf("the seal at a den: %v", err)
		}
	}
	if err := p.bob.AllowLink(context.Background(), link.ID); err == nil {
		t.Error("allowed twice")
	}
}

// A device signed in by someone's code holds their seal for their dens. A
// den its next member joins by themself gets one of its own.
func TestASealHandedOverIsntTheNextJoins(t *testing.T) {
	parallel(t)
	p := newCarryPair(t)
	ctx := context.Background()
	link, in := p.toAsking(t)
	if err := p.bob.AllowLink(ctx, link.ID); err != nil {
		t.Fatal(err)
	}
	signInEnds(t, p.laptop, in.ID, denclient.SignInDone)
	p.connected(t, p.laptop)
	handed, err := p.bob.ShowSeal(p.den2)
	if err != nil {
		t.Fatal(err)
	}
	if err := p.laptop.RevokeDevice(ctx, p.den2, ownKeyAt(t, p.laptop, p.den2)); err != nil {
		t.Fatal(err)
	}
	signedOut(t, p.laptop, p.den2)
	if err := p.laptop.Forget(ctx, p.den2); err != nil {
		t.Fatal(err)
	}
	invite, _, err := p.carol.CreateInvite(ctx, p.den2, denproto.InviteCreateRequest{})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := p.laptop.Join(ctx, invite, denclient.JoinRequest{Username: "dave", DisplayName: "Dave", Password: "correct horse"}); err != nil {
		t.Fatal(err)
	}
	if own, err := p.laptop.ShowSeal(p.den2); err != nil || own == handed {
		t.Fatalf("a den joined later starts with the seal handed over: %v", err)
	}
}

func ownKeyAt(t *testing.T, m *denclient.Manager, den string) string {
	t.Helper()
	for _, d := range devicesAt(t, m, den) {
		if d.Current {
			return d.KeyID.String()
		}
	}
	t.Fatal("the device isn't at the den")
	return ""
}

// With a den away, Allow still signs the device in to the first, and the
// other is left with why.
func TestACodeWithADenAway(t *testing.T) {
	parallel(t)
	p := newCarryPair(t)
	takeDown(t, p.h2, p.bob, p.den2)
	link, in := p.toAsking(t)
	if err := p.bob.AllowLink(context.Background(), link.ID); err != nil {
		t.Fatal(err)
	}
	signInEnds(t, p.laptop, in.ID, denclient.SignInDone)
	carriedFrom(t, p.laptop, p.den1, func(c denclient.CarriedView) bool {
		return len(c.Dens) == 1 && c.Dens[0].State == denclient.CarryLeftOut && c.Dens[0].Why == denproto.CarryOffline
	})
}

// Not me keeps the device out, and tells it.
func TestNotMe(t *testing.T) {
	parallel(t)
	p := newCarryPair(t)
	link, in := p.toAsking(t)
	p.bob.CloseLink(context.Background(), link.ID)
	signInEnds(t, p.laptop, in.ID, denclient.SignInRefused)
	if err := p.bob.AllowLink(context.Background(), link.ID); err == nil {
		t.Error("allowed after Not me")
	}
	p.nobodyIn(t)
}

// A code works once, and one closed or typed wrong not at all. A device
// that's in the den already is told so before the code is spent.
func TestACodeThatDoesntSignIn(t *testing.T) {
	parallel(t)
	p := newCarryPair(t)
	ctx := context.Background()
	code := showCode(t, p.bob, p.den1)
	if _, err := readCode(p.alice, p.den1, code); !isInput(err) || !strings.Contains(err.Error(), "already in First Den") {
		t.Fatalf("a device already in: %v", err)
	}
	wrong := code
	wrong.Secret = denproto.FormatRecoveryCode(denproto.Random(denproto.LinkSecretSize))
	if _, err := readCode(p.laptop, p.den1, wrong); !denproto.IsCode(err, denproto.CodeUnauthorized) {
		t.Fatalf("a wrong code: %v", err)
	}
	if _, err := readCode(p.laptop, p.den2, code); err == nil {
		t.Fatal("a code took a server for another den")
	}
	// Typed, with no den ID, it still works.
	if _, err := readCode(p.laptop, "", code); err != nil {
		t.Fatalf("the code typed: %v", err)
	}
	if _, err := readCode(p.laptop, p.den1, code); !denproto.IsCode(err, denproto.CodeUnauthorized) {
		t.Fatalf("a code used twice: %v", err)
	}
	closed := showCode(t, p.bob, p.den1)
	p.bob.CloseLink(ctx, closed.ID)
	if _, err := readCode(p.laptop, p.den1, closed); !denproto.IsCode(err, denproto.CodeUnauthorized) {
		t.Fatalf("a closed code: %v", err)
	}
}

// Both devices end a sign-in ten minutes on by their own clocks, though
// the den never does.
func TestADenThatNeverEndsACode(t *testing.T) {
	parallel(t)
	p := newCarryPair(t)
	link, in := p.toAsking(t)
	pastTheWindow(p.bobAhead)
	if err := p.bob.AllowLink(context.Background(), link.ID); err == nil {
		t.Fatal("allowed past its time")
	}
	pastTheWindow(p.laptopAhead)
	// Its question to the den, up to 20 seconds long, ends first.
	linkAt(t, p.bob, denclient.LinkEnded)
	soon(t, "the new device's wait to end", func() bool {
		for _, v := range p.laptop.SignIns() {
			if v.ID == in.ID {
				return v.Stage == denclient.SignInExpired || v.Stage == denclient.SignInCancelled
			}
		}
		return false
	})
	p.nobodyIn(t)
}

// Restarted, the device that showed a code has forgotten its secret: the
// new device hears at once.
func TestARestartEndsACode(t *testing.T) {
	parallel(t)
	p := newCarryPair(t)
	_, in := p.toAsking(t)
	p.restartBob(t)
	p.connected(t, p.bob)
	signInEnds(t, p.laptop, in.ID, denclient.SignInCancelled)
	if p.bob.Link() != nil {
		t.Error("the code outlived a restart")
	}
	p.nobodyIn(t)
}

// Where the den's answer to Allow is lost, the device hears that the new
// one is in by asking, and signs it in to the other dens all the same.
func TestTheAnswerToAllowIsLost(t *testing.T) {
	parallel(t)
	p := newCarryPair(t)
	link, in := p.toAsking(t)
	p.h1.lie(func(w http.ResponseWriter, r *http.Request, d http.Handler) {
		if strings.HasSuffix(r.URL.Path, "/approve") {
			d.ServeHTTP(httptest.NewRecorder(), r)
			panic(http.ErrAbortHandler)
		}
		d.ServeHTTP(w, r)
	})
	_ = p.bob.AllowLink(context.Background(), link.ID)
	linkAt(t, p.bob, denclient.LinkReady)
	signInEnds(t, p.laptop, in.ID, denclient.SignInDone)
	p.connected(t, p.laptop)
}

// between is a den in the middle: it runs an exchange of its own with each
// device, which it can, and lacks the code's secret, which the two hold.
type between struct {
	mu       sync.Mutex
	context  []byte
	starter  denproto.Starter
	toOld    denproto.ExchangeReveal
	oldKey   denproto.Bytes
	toNew    denproto.Responder
	newKey   denproto.Bytes
	newOffer denproto.ExchangeOffer
	answer   denproto.ExchangeAnswer
	// confirm makes the confirmation it passes on from the new device's.
	confirm func(b *between, theirs denproto.Bytes) denproto.Bytes
}

func rewrite[T any](t *testing.T, r *http.Request, change func(*T)) {
	var v T
	if err := json.NewDecoder(r.Body).Decode(&v); err != nil {
		t.Errorf("%s: %v", r.URL.Path, err)
	}
	change(&v)
	b, _ := json.Marshal(v)
	r.Body, r.ContentLength = io.NopCloser(bytes.NewReader(b)), int64(len(b))
}

func (b *between) front(t *testing.T) func(w http.ResponseWriter, r *http.Request, den http.Handler) {
	must := func(err error) {
		if err != nil {
			t.Errorf("the den in the middle: %v", err)
		}
	}
	return func(w http.ResponseWriter, r *http.Request, den http.Handler) {
		b.mu.Lock()
		defer den.ServeHTTP(w, r)
		defer b.mu.Unlock()
		switch p := r.URL.Path; {
		case p == "/api/auth/link":
			rewrite(t, r, func(req *denproto.LinkLoginRequest) {
				var err error
				b.newOffer = req.Offer
				b.context = denproto.LinkExchangeContext(b.context, denproto.Hash(req.PublicKey))
				b.starter, req.Offer, err = denproto.StartExchange(b.context)
				must(err)
			})
		case strings.HasSuffix(p, "/answer"):
			rewrite(t, r, func(req *denproto.DeviceAnswerRequest) {
				reveal, res, err := b.starter.Finish(req.Answer)
				must(err)
				b.toOld, b.oldKey = reveal, res.Key
				b.toNew, req.Answer, err = denproto.AnswerExchange(b.context, b.newOffer)
				must(err)
			})
		case p == "/api/auth/pending/reveal":
			rewrite(t, r, func(req *denproto.KeyRevealRequest) {
				res, err := b.toNew.Finish(req.Reveal)
				must(err)
				b.newKey = res.Key
				req.Reveal, req.Confirm = b.toOld, b.confirm(b, req.Confirm)
			})
		}
	}
}

// A den in the middle of a code's exchange gets no further than the
// question: with an exchange of its own on each side, another name for the
// new device, or no proof, the member is never asked and nobody's let in.
func TestADenBetweenTheDevicesIsNeverAllowed(t *testing.T) {
	parallel(t)
	guess := func(b *between, _ denproto.Bytes) denproto.Bytes {
		key, _ := denproto.LinkKey(b.oldKey, denproto.Random(denproto.LinkSecretSize))
		confirm, _ := denproto.LinkConfirm(key, "Galaxy S24")
		return confirm
	}
	pass := func(_ *between, theirs denproto.Bytes) denproto.Bytes { return theirs }
	for name, lie := range map[string]func(p *carryPair) func(http.ResponseWriter, *http.Request, http.Handler){
		"both exchanges its own, the proof passed on": func(p *carryPair) func(http.ResponseWriter, *http.Request, http.Handler) {
			id, _ := denproto.ParseBytes(p.den1, denproto.IDSize)
			return (&between{context: id, confirm: pass}).front(t)
		},
		"both exchanges its own, the secret guessed": func(p *carryPair) func(http.ResponseWriter, *http.Request, http.Handler) {
			id, _ := denproto.ParseBytes(p.den1, denproto.IDSize)
			return (&between{context: id, confirm: guess}).front(t)
		},
		"another name": func(*carryPair) func(http.ResponseWriter, *http.Request, http.Handler) {
			return func(w http.ResponseWriter, r *http.Request, den http.Handler) {
				if r.URL.Path == "/api/auth/link" {
					rewrite(t, r, func(req *denproto.LinkLoginRequest) { req.DeviceLabel = "Bob's other phone" })
				}
				den.ServeHTTP(w, r)
			}
		},
		"no proof": func(*carryPair) func(http.ResponseWriter, *http.Request, http.Handler) {
			return func(w http.ResponseWriter, r *http.Request, den http.Handler) {
				if r.URL.Path == "/api/auth/pending/reveal" {
					rewrite(t, r, func(req *denproto.KeyRevealRequest) { req.Confirm = make([]byte, denproto.LinkConfirmSize) })
				}
				den.ServeHTTP(w, r)
			}
		},
	} {
		t.Run(name, func(t *testing.T) {
			p := newCarryPair(t)
			code := showCode(t, p.bob, p.den1)
			p.h1.lie(lie(p))
			var asked atomic.Bool
			watch, stop := p.bob.Watch()
			defer stop()
			go func() {
				for range watch {
					if l := p.bob.Link(); l != nil && l.Stage == denclient.LinkAsking {
						asked.Store(true)
					}
				}
			}()
			in, err := readCode(p.laptop, p.den1, code)
			if err != nil {
				t.Fatal(err)
			}
			link := linkAt(t, p.bob, denclient.LinkFailed)
			if asked.Load() {
				t.Error("the member was asked")
			}
			if err := p.bob.AllowLink(context.Background(), link.ID); err == nil {
				t.Error("allowed")
			}
			signInEnds(t, p.laptop, in.ID, denclient.SignInCancelled)
			p.nobodyIn(t)
		})
	}
}

// The new device takes no seal from a den that lets it in by itself: one
// the den made up opens under the exchange's key alone.
func TestADenCantHandOverASealOfItsOwn(t *testing.T) {
	parallel(t)
	p := newCarryPair(t)
	id, _ := denproto.ParseBytes(p.den1, denproto.IDSize)
	b := &between{context: id, confirm: func(_ *between, theirs denproto.Bytes) denproto.Bytes { return theirs }}
	code := showCode(t, p.bob, p.den1)
	front := b.front(t)
	info, _ := p.h1.d.Info()
	me := statusAt(p.bob, p.den1)
	p.h1.lie(func(w http.ResponseWriter, r *http.Request, den http.Handler) {
		b.mu.Lock()
		key := b.newKey
		b.mu.Unlock()
		if r.URL.Path != "/api/auth/pending" || key == nil {
			front(w, r, den)
			return
		}
		seal := denproto.NewSeal()
		handover, _ := denproto.SealHandover(key, b.context, seal)
		check, _ := denproto.SealCheck(seal, id)
		denproto.WriteJSON(w, http.StatusOK, denproto.PendingStatus{Version: 99, Status: denproto.PendingApproved, Handover: handover,
			Session: &denproto.SignInResponse{Token: denproto.Random(denproto.TokenSize), ExpiresAt: 1 << 50, Den: info, SealCheck: check,
				Member: denproto.Member{ID: "1", Username: me.Username, DisplayName: me.DisplayName, Role: me.Role, JoinedAt: 1}}})
	})
	in, err := readCode(p.laptop, p.den1, code)
	if err != nil {
		t.Fatal(err)
	}
	if v := signInEnds(t, p.laptop, in.ID, denclient.SignInFailed); !strings.Contains(v.Error, "doesn't open") {
		t.Errorf("it failed as %q", v.Error)
	}
	if len(p.laptop.Statuses()) != 0 {
		t.Error("the new device is in the den")
	}
}

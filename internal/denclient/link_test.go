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
	"time"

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

// readCode signs m in by a code, once m is running.
func readCode(m *denclient.Manager, den string, code denclient.LinkCodeView) (denclient.SignInView, error) {
	for try := 0; ; try++ {
		in, err := m.LinkSignIn(context.Background(), denclient.LinkSignInRequest{Den: code.URL, DenID: den, Secret: code.Secret})
		if err != denclient.ErrNotStarted || try == 500 {
			return in, err
		}
		time.Sleep(20 * time.Millisecond)
	}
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
	// Done closes the dialog, and undoes nothing.
	p.bob.CloseLink(link.ID, false)
	if n := len(devicesAt(t, p.bob, p.den1)); n != 2 || len(p.bob.Carries()) != 1 || statusAt(p.laptop, p.den1).State != denclient.StateConnected {
		t.Errorf("closing what was allowed left %d devices and %d carries", n, len(p.bob.Carries()))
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

// A device signed out of a den it joined by itself holds its own seal
// there. Someone's code for that den brings their seal, which its install
// starts no other den with.
func TestAStrangersCodeReplacesNoInstallSeal(t *testing.T) {
	parallel(t)
	p := newCarryPair(t)
	ctx := context.Background()
	invite, _, err := p.carol.CreateInvite(ctx, p.den2, denproto.InviteCreateRequest{})
	if err != nil {
		t.Fatal(err)
	}
	soon(t, "the join, once the device has started", func() bool {
		_, err = p.laptop.Join(ctx, invite, denclient.JoinRequest{Username: "dave", DisplayName: "Dave", Password: "correct horse"})
		return err != denclient.ErrNotStarted
	})
	if err != nil {
		t.Fatal(err)
	}
	soon(t, "the den joined", func() bool { return statusAt(p.laptop, p.den2).State == denclient.StateConnected })
	if installSealOf(t, p.laptopStore) == "" {
		t.Fatal("joining made the install no seal")
	}
	if err := p.laptop.RevokeDevice(ctx, p.den2, ownKeyAt(t, p.laptop, p.den2)); err != nil {
		t.Fatal(err)
	}
	signedOut(t, p.laptop, p.den2)
	in, err := readCode(p.laptop, p.den2, showCode(t, p.bob, p.den2))
	if err != nil {
		t.Fatal(err)
	}
	if err := p.bob.AllowLink(ctx, linkAt(t, p.bob, denclient.LinkAsking).ID); err != nil {
		t.Fatal(err)
	}
	signInEnds(t, p.laptop, in.ID, denclient.SignInDone)
	soon(t, "the install to let go of its seal", func() bool { return installSealOf(t, p.laptopStore) == "" })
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
	p.bob.CloseLink(link.ID, true)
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
	p.bob.CloseLink(closed.ID, false)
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
	link, in := p.toAsking(t)
	p.restartBob(t)
	p.connected(t, p.bob)
	signInEnds(t, p.laptop, in.ID, denclient.SignInCancelled)
	if p.bob.Link() != nil {
		t.Error("the code outlived a restart")
	}
	p.nobodyIn(t)
	// A page open since before takes a new code for none it closed then.
	if code := showCode(t, p.bob, p.den1); code.ID == link.ID {
		t.Errorf("the first code after a restart goes by the last one's ID, %s", code.ID)
	}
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
	// Right but for the secret: its exchange with the old device, and the
	// new one's name.
	guess := func(label string) func(*between, denproto.Bytes) denproto.Bytes {
		return func(b *between, _ denproto.Bytes) denproto.Bytes {
			key, _ := denproto.LinkKey(b.oldKey, denproto.Random(denproto.LinkSecretSize))
			confirm, _ := denproto.LinkConfirm(key, label)
			return confirm
		}
	}
	pass := func(_ *between, theirs denproto.Bytes) denproto.Bytes { return theirs }
	for name, lie := range map[string]func(p *carryPair) func(http.ResponseWriter, *http.Request, http.Handler){
		"both exchanges its own, the proof passed on": func(p *carryPair) func(http.ResponseWriter, *http.Request, http.Handler) {
			id, _ := denproto.ParseBytes(p.den1, denproto.IDSize)
			return (&between{context: id, confirm: pass}).front(t)
		},
		"both exchanges its own, the secret guessed": func(p *carryPair) func(http.ResponseWriter, *http.Request, http.Handler) {
			id, _ := denproto.ParseBytes(p.den1, denproto.IDSize)
			return (&between{context: id, confirm: guess(p.laptop.Label())}).front(t)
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
// the den made up is sealed under its exchange's key and a guess at the
// secret.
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
		guessed, _ := denproto.LinkKey(key, denproto.Random(denproto.LinkSecretSize))
		handover, _ := denproto.SealHandover(guessed, b.context, seal)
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

func isLinkPath(r *http.Request) bool { return r.URL.Path == "/api/me/device-link" }

// Not me after an Allow that failed still keeps the device out. Where the
// den never heard Allow, it's refused; where it did, and every answer was
// lost, the device is signed out there and carried nowhere.
func TestNotMeAfterAnAllowThatFailed(t *testing.T) {
	parallel(t)
	for name, heard := range map[string]bool{"the den never heard": false, "its answers were lost": true} {
		t.Run(name, func(t *testing.T) {
			p := newCarryPair(t)
			link, in := p.toAsking(t)
			var refusals atomic.Int64
			p.h1.lie(func(w http.ResponseWriter, r *http.Request, den http.Handler) {
				switch {
				case strings.HasSuffix(r.URL.Path, "/approve"):
					if heard {
						den.ServeHTTP(httptest.NewRecorder(), r)
					}
					panic(http.ErrAbortHandler)
				case isLinkPath(r), strings.HasSuffix(r.URL.Path, "/refuse") && refusals.Add(1) == 1:
					panic(http.ErrAbortHandler)
				}
				den.ServeHTTP(w, r)
			})
			if err := p.bob.AllowLink(context.Background(), link.ID); err == nil {
				t.Fatal("Allow didn't fail")
			}
			p.bob.CloseLink(link.ID, true)
			if heard {
				signedOut(t, p.laptop, p.den1)
			} else {
				signInEnds(t, p.laptop, in.ID, denclient.SignInRefused)
			}
			soon(t, "the device gone from the den", func() bool { return len(devicesAt(t, p.bob, p.den1)) == 1 })
			if len(p.bob.Carries()) != 0 || len(devicesAt(t, p.bob, p.den2)) != 1 {
				t.Error("the device turned away was carried to the other den")
			}
		})
	}
}

// While an Allow is still out, closing the question elsewhere, as on
// another page, leaves it standing. Not me there undoes it, whether it's
// heard before the den's answer or just after, and Allow says so.
func TestClosingAsAllowIsOut(t *testing.T) {
	parallel(t)
	type run struct {
		p       *carryPair
		link    denclient.LinkView
		in      denclient.SignInView
		allowed chan error
		release func()
	}
	allowing := func(t *testing.T) run {
		p := newCarryPair(t)
		link, in := p.toAsking(t)
		taken, release := make(chan struct{}), make(chan struct{})
		var once, free sync.Once
		p.h1.lie(func(w http.ResponseWriter, r *http.Request, den http.Handler) {
			if isLinkPath(r) && r.Method == http.MethodGet {
				<-release // so Allow's own answer is the first heard
			}
			den.ServeHTTP(w, r)
			if strings.HasSuffix(r.URL.Path, "/approve") {
				once.Do(func() { close(taken) })
				<-release
			}
		})
		r := run{p: p, link: link, in: in, allowed: make(chan error, 1), release: func() { free.Do(func() { close(release) }) }}
		t.Cleanup(r.release)
		go func() { r.allowed <- p.bob.AllowLink(context.Background(), link.ID) }()
		<-taken
		return r
	}
	t.Run("closed", func(t *testing.T) {
		r := allowing(t)
		r.p.bob.CloseLink(r.link.ID, false)
		r.release()
		if err := <-r.allowed; err != nil {
			t.Errorf("Allow: %v", err)
		}
		// Where Allow was pressed, the page goes on to say it's ready.
		if l := linkAt(t, r.p.bob, denclient.LinkReady); l.ID != r.link.ID {
			t.Errorf("another link is ready: %+v", l)
		}
		signInEnds(t, r.p.laptop, r.in.ID, denclient.SignInDone)
		r.p.connected(t, r.p.laptop)
	})
	t.Run("Not me", func(t *testing.T) {
		r := allowing(t)
		r.p.bob.CloseLink(r.link.ID, true)
		soon(t, "the device gone from the den", func() bool { return len(devicesAt(t, r.p.bob, r.p.den1)) == 1 })
		r.release()
		if err := <-r.allowed; err == nil {
			t.Error("Allow says it let in a device turned away")
		}
		if len(r.p.bob.Carries()) != 0 {
			t.Error("a carry started")
		}
	})
	t.Run("Not me, once it's ready", func(t *testing.T) {
		r := allowing(t)
		r.release()
		if err := <-r.allowed; err != nil {
			t.Fatal(err)
		}
		signInEnds(t, r.p.laptop, r.in.ID, denclient.SignInDone)
		r.p.connected(t, r.p.laptop)
		r.p.bob.CloseLink(r.link.ID, true)
		for _, den := range []string{r.p.den1, r.p.den2} {
			signedOut(t, r.p.laptop, den)
		}
		soon(t, "the carry to end", func() bool { return len(r.p.bob.Carries()) == 0 })
	})
}

// A den that takes a request and says nothing holds neither device past
// its ten minutes for that request's own time limit.
func TestADenThatGoesSilentEndsInTime(t *testing.T) {
	parallel(t)
	for path, showing := range map[string]bool{"/answer": true, "/auth/pending/reveal": false, "/auth/pending": false} {
		t.Run(path, func(t *testing.T) {
			p := newCarryPair(t)
			ahead := p.laptopAhead
			if showing {
				ahead = p.bobAhead
			}
			code := showCode(t, p.bob, p.den1)
			var met atomic.Int64
			dropped := make(chan bool, 8)
			p.h1.lie(func(w http.ResponseWriter, r *http.Request, den http.Handler) {
				if !strings.HasSuffix(r.URL.Path, path) {
					den.ServeHTTP(w, r)
					return
				}
				// The first brings the clock to three seconds before the end,
				// and the next hears nothing.
				if met.Add(1) == 1 {
					ahead.Store(int64(10*time.Minute - 3*time.Second))
					if r.Method == http.MethodGet {
						// Hung up on, Go would ask again in the same call.
						w.WriteHeader(http.StatusBadGateway)
						return
					}
					panic(http.ErrAbortHandler)
				}
				_, _ = io.Copy(io.Discard, r.Body) // or the server misses the hang-up
				select {
				case <-r.Context().Done():
					dropped <- true
				case <-time.After(7 * time.Second):
					dropped <- false
				}
				panic(http.ErrAbortHandler)
			})
			in, err := readCode(p.laptop, p.den1, code)
			if err != nil {
				t.Fatal(err)
			}
			if !<-dropped {
				t.Error("a silent den held the device past its time")
			}
			if showing {
				linkAt(t, p.bob, denclient.LinkEnded)
			} else {
				signInEnds(t, p.laptop, in.ID, denclient.SignInExpired)
			}
		})
	}
}

// Ten minutes end a sign-in on both devices though the den hangs up on the
// one request each can't go on without.
func TestADenThatHangsUpEndsInTime(t *testing.T) {
	parallel(t)
	hangUpOn := func(p *carryPair, path string) *atomic.Bool {
		met := new(atomic.Bool)
		p.h1.lie(func(w http.ResponseWriter, r *http.Request, den http.Handler) {
			if strings.HasSuffix(r.URL.Path, path) {
				met.Store(true)
				panic(http.ErrAbortHandler)
			}
			den.ServeHTTP(w, r)
		})
		return met
	}
	t.Run("the device showing the code", func(t *testing.T) {
		p := newCarryPair(t)
		met := hangUpOn(p, "/answer")
		in, err := readCode(p.laptop, p.den1, showCode(t, p.bob, p.den1))
		if err != nil {
			t.Fatal(err)
		}
		soon(t, "the answer refused", met.Load)
		pastTheWindow(p.bobAhead)
		linkAt(t, p.bob, denclient.LinkEnded)
		signInEnds(t, p.laptop, in.ID, denclient.SignInCancelled)
	})
	t.Run("the new device", func(t *testing.T) {
		p := newCarryPair(t)
		met := hangUpOn(p, "/auth/pending/reveal")
		in, err := readCode(p.laptop, p.den1, showCode(t, p.bob, p.den1))
		if err != nil {
			t.Fatal(err)
		}
		soon(t, "the reveal refused", met.Load)
		pastTheWindow(p.laptopAhead)
		signInEnds(t, p.laptop, in.ID, denclient.SignInExpired)
	})
}

// A close the den hears late ends the code it was for, not the next.
func TestALateCloseLeavesTheNextCode(t *testing.T) {
	parallel(t)
	p := newCarryPair(t)
	first := showCode(t, p.bob, p.den1)
	held, release, closed := make(chan struct{}), make(chan struct{}), make(chan struct{})
	var before, after sync.Once
	p.h1.lie(func(w http.ResponseWriter, r *http.Request, den http.Handler) {
		if !isLinkPath(r) || r.Method != http.MethodDelete {
			den.ServeHTTP(w, r)
			return
		}
		before.Do(func() { close(held) })
		<-release
		den.ServeHTTP(w, r)
		after.Do(func() { close(closed) })
	})
	p.bob.CloseLink(first.ID, false)
	<-held
	next := showCode(t, p.bob, p.den1)
	close(release)
	<-closed
	if _, err := readCode(p.laptop, p.den1, next); err != nil {
		t.Fatalf("the next code: %v", err)
	}
}

// A den that never answers as this device ends a code there holds up no
// code for another, nor the page that closes it: not after a restart, with
// a code for the slow den asked for too, nor as another code takes its
// place.
func TestASlowDenHoldsUpNoOthersCode(t *testing.T) {
	parallel(t)
	slow := func(p *carryPair) (held chan struct{}, release func()) {
		held = make(chan struct{})
		free := make(chan struct{})
		var before, after sync.Once
		p.h2.lie(func(w http.ResponseWriter, r *http.Request, den http.Handler) {
			if isLinkPath(r) && r.Method == http.MethodDelete {
				before.Do(func() { close(held) })
				<-free
			}
			den.ServeHTTP(w, r)
		})
		return held, func() { after.Do(func() { close(free) }) }
	}
	quick := func(t *testing.T, what string, f func()) {
		t.Helper()
		done := make(chan struct{})
		go func() {
			defer close(done)
			f()
		}()
		select {
		case <-done:
		case <-time.After(5 * time.Second):
			t.Errorf("%s waited for the slow den", what)
		}
	}
	other := func(t *testing.T, p *carryPair) func() {
		return func() {
			if _, err := p.bob.OpenLink(context.Background(), p.den1); err != nil {
				t.Errorf("the other den's code: %v", err)
			}
		}
	}
	t.Run("after a restart", func(t *testing.T) {
		p := newCarryPair(t)
		held, release := slow(p)
		t.Cleanup(release)
		p.restartBob(t)
		<-held
		for _, den := range []string{p.den1, p.den2} {
			soon(t, "the dens to take a code", func() bool { return statusAt(p.bob, den).Links })
		}
		waited := make(chan struct{})
		go func() {
			defer close(waited)
			_, _ = p.bob.OpenLink(context.Background(), p.den2)
		}()
		time.Sleep(100 * time.Millisecond)
		quick(t, "the other den's code", other(t, p))
		release()
		<-waited
	})
	t.Run("as another code takes its place", func(t *testing.T) {
		p := newCarryPair(t)
		showCode(t, p.bob, p.den2)
		held, release := slow(p)
		t.Cleanup(release)
		quick(t, "the other den's code", other(t, p))
		<-held
	})
	t.Run("as it's closed", func(t *testing.T) {
		p := newCarryPair(t)
		code := showCode(t, p.bob, p.den2)
		held, release := slow(p)
		t.Cleanup(release)
		quick(t, "closing", func() { p.bob.CloseLink(code.ID, false) })
		<-held
	})
}

// A code read as its time ends here, before this device heard, ends for
// the new device too.
func TestACodeReadTooLateEndsOnBoth(t *testing.T) {
	parallel(t)
	p := newCarryPair(t)
	code := showCode(t, p.bob, p.den1)
	p.h1.lie(func(w http.ResponseWriter, r *http.Request, den http.Handler) {
		if isLinkPath(r) && r.Method == http.MethodGet {
			panic(http.ErrAbortHandler)
		}
		den.ServeHTTP(w, r)
	})
	in, err := readCode(p.laptop, p.den1, code)
	if err != nil {
		t.Fatal(err)
	}
	pastTheWindow(p.bobAhead)
	linkAt(t, p.bob, denclient.LinkEnded)
	signInEnds(t, p.laptop, in.ID, denclient.SignInCancelled)
}

// A den that answers at once with nothing new isn't asked again at once,
// by either device.
func TestADenWithNothingNewIsAskedSlowly(t *testing.T) {
	parallel(t)
	p := newCarryPair(t)
	code := showCode(t, p.bob, p.den1)
	var links, signIns atomic.Int64
	p.h1.lie(func(w http.ResponseWriter, r *http.Request, den http.Handler) {
		switch {
		case isLinkPath(r) && r.Method == http.MethodGet:
			links.Add(1)
			denproto.WriteJSON(w, http.StatusOK, denproto.LinkStatus{Status: denproto.PendingWaiting})
		case r.URL.Path == "/api/auth/pending":
			signIns.Add(1)
			denproto.WriteJSON(w, http.StatusOK, denproto.PendingStatus{Status: denproto.PendingWaiting})
		default:
			den.ServeHTTP(w, r)
		}
	})
	// Reading the code answers the link's first question.
	if _, err := readCode(p.laptop, p.den1, code); err != nil {
		t.Fatal(err)
	}
	soon(t, "both devices to ask", func() bool { return links.Load() > 0 && signIns.Load() > 0 })
	links.Store(0)
	signIns.Store(0)
	time.Sleep(1500 * time.Millisecond)
	if l, s := links.Load(), signIns.Load(); l > 12 || s > 12 {
		t.Errorf("in a second and a half the den was asked %d and %d times", l, s)
	}
}

// A den that turns Allow down has let nothing in, so closing tells the new
// device, unless an earlier Allow's answer was lost, which the den may have
// taken.
func TestClosingAfterADenTurnedAllowDown(t *testing.T) {
	parallel(t)
	for name, lost := range map[string]bool{"turned down": false, "turned down once an answer was lost": true} {
		t.Run(name, func(t *testing.T) {
			p := newCarryPair(t)
			link, in := p.toAsking(t)
			hold, release := make(chan struct{}), sync.OnceFunc(func() {})
			if lost {
				release = sync.OnceFunc(func() { close(hold) })
				defer release()
			}
			var allows atomic.Int64
			p.h1.lie(func(w http.ResponseWriter, r *http.Request, den http.Handler) {
				switch {
				case strings.HasSuffix(r.URL.Path, "/approve") && lost && allows.Add(1) == 1:
					den.ServeHTTP(httptest.NewRecorder(), r)
					panic(http.ErrAbortHandler)
				case strings.HasSuffix(r.URL.Path, "/approve"):
					denproto.WriteError(w, &denproto.Error{Status: http.StatusTooManyRequests, Code: denproto.CodeRateLimited})
				case lost && isLinkPath(r) && r.Method == http.MethodGet:
					<-hold // so the presses come before the den's word
					den.ServeHTTP(w, r)
				default:
					den.ServeHTTP(w, r)
				}
			})
			presses := 1
			if lost {
				presses = 2
			}
			for range presses {
				if err := p.bob.AllowLink(context.Background(), link.ID); err == nil {
					t.Fatal("Allow didn't fail")
				}
			}
			p.bob.CloseLink(link.ID, false)
			release()
			if lost {
				linkAt(t, p.bob, denclient.LinkReady)
				signInEnds(t, p.laptop, in.ID, denclient.SignInDone)
				return
			}
			signInEnds(t, p.laptop, in.ID, denclient.SignInRefused)
			p.nobodyIn(t)
		})
	}
}

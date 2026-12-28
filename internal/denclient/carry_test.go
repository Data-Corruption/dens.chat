package denclient_test

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/Data-Corruption/dens.chat/internal/denclient"
	"github.com/Data-Corruption/dens.chat/internal/denproto"
)

// carryPair is Bob in two dens on the device that approves, and a second
// device of his new to both, each with its carries quickened and a wall
// clock the test moves ahead.
type carryPair struct {
	*twoDens
	laptop                *denclient.Manager
	stopLaptop            func()
	laptopStore           store
	bobAhead, laptopAhead *atomic.Int64
}

func quickCarries(ahead *atomic.Int64) func(*denclient.Manager) {
	return func(m *denclient.Manager) {
		m.CarryUnit = 40 * time.Millisecond
		m.Now = func() time.Time { return time.Now().Add(time.Duration(ahead.Load())) }
	}
}

func newCarryPair(t *testing.T) *carryPair {
	t.Helper()
	l := newTwoDens(t)
	p := &carryPair{twoDens: l, laptopStore: newStore(t), bobAhead: new(atomic.Int64), laptopAhead: new(atomic.Int64)}
	address := l.h1.public.Listener.Addr().String()
	l.stopBob()
	l.bob, l.stopBob = l.h1.clientVia(t, l.bobStore, noOwnDen, address, quickCarries(p.bobAhead))
	l.connected(t, l.bob)
	p.laptop, p.stopLaptop = l.h1.clientVia(t, p.laptopStore, noOwnDen, address, quickCarries(p.laptopAhead))
	return p
}

// pastTheWindow moves a device's wall clock past any carry's end.
func pastTheWindow(ahead *atomic.Int64) { ahead.Store(int64(11 * time.Minute)) }

// offerFrom waits for the approving device to list the carry from a den,
// in a state.
func offerFrom(t *testing.T, m *denclient.Manager, den, state string) denclient.CarryView {
	t.Helper()
	var got denclient.CarryView
	soon(t, "a carry "+state, func() bool {
		for _, c := range m.Carries() {
			if c.DenID == den && c.State == state {
				got = c
				return true
			}
		}
		return false
	})
	return got
}

// carriedFrom waits for the new device to list what the carry from a den
// brings, once match holds.
func carriedFrom(t *testing.T, m *denclient.Manager, den string, match func(denclient.CarriedView) bool) denclient.CarriedView {
	t.Helper()
	var got denclient.CarriedView
	soon(t, "what the other device brings", func() bool {
		for _, c := range m.Carried() {
			if c.DenID == den && match(c) {
				got = c
				return true
			}
		}
		return false
	})
	return got
}

func devicesAt(t *testing.T, m *denclient.Manager, den string) []denproto.Device {
	t.Helper()
	list, err := m.Devices(context.Background(), den)
	if err != nil {
		t.Fatal(err)
	}
	return list.Devices
}

// A device approved at one den is signed in to the member's other den by
// the device that approved it, once the member says so there: it asks,
// the offer names it and the den, and started, the new device is in the
// den under a key of its own, with the member's seal there in use. The
// den lists it by its own label. The window's end leaves the key it used,
// and what the device kept outlasts a restart.
func TestACarrySignsANewDeviceInToTheOtherDen(t *testing.T) {
	parallel(t)
	p := newCarryPair(t)
	seal, err := p.bob.ShowSeal(p.den2)
	if err != nil {
		t.Fatal(err)
	}
	if b, _ := json.Marshal(p.bob.Carries()); string(b) != "[]" {
		t.Fatalf("no carry lists as %s", b)
	}
	if b, _ := json.Marshal(p.bob.Carried()); string(b) != "[]" {
		t.Fatalf("nothing carried lists as %s", b)
	}
	approveBob(t, p.laptop, p.bob, p.den1)
	offer := offerFrom(t, p.bob, p.den1, denclient.CarryOffer)
	if offer.Label != p.laptop.Label() || len(offer.Dens) != 1 || offer.Dens[0].DenID != p.den2 || !offer.Dens[0].Bring ||
		offer.Dens[0].Name != "Second Den" || offer.Dens[0].URL != statusAt(p.bob, p.den2).URL || offer.Dens[0].Why != "" {
		t.Fatalf("the offer: %+v", offer)
	}
	if ends := time.UnixMilli(offer.ExpiresAt); ends.Before(time.Now()) || ends.After(time.Now().Add(10*time.Minute)) {
		t.Fatalf("the offer ends at %v", ends)
	}
	// Nothing comes before the member says so.
	if got := statusAt(p.laptop, p.den2); got.DenID != "" || len(p.laptop.Carried()) != 0 {
		t.Fatalf("the new device before the carry started: %+v %+v", got, p.laptop.Carried())
	}
	if n := len(devicesAt(t, p.bob, p.den2)); n != 1 {
		t.Fatalf("%d devices at the other den before the carry started", n)
	}
	if err := p.bob.StartCarry(offer.ID); err != nil {
		t.Fatal(err)
	}
	if err := p.bob.StartCarry(offer.ID); !errors.Is(err, denclient.ErrNoCarry) {
		t.Fatalf("a carry started twice: %v", err)
	}
	p.connected(t, p.laptop)
	if shown, err := p.laptop.ShowSeal(p.den2); err != nil || shown != seal {
		t.Fatalf("the new device's seal at the den it was carried into: %v", err)
	}
	if st := statusAt(p.laptop, p.den2); !st.Seal || st.Username != "bob" || st.URL != statusAt(p.bob, p.den2).URL {
		t.Fatalf("the den on the new device: %+v", st)
	}
	if got := installSealOf(t, p.laptopStore); got != "" {
		t.Error("the seal it was handed became the new device's for dens it joins itself")
	}
	devices := devicesAt(t, p.bob, p.den2)
	if len(devices) != 2 {
		t.Fatalf("%d devices at the den carried into", len(devices))
	}
	for _, d := range devices {
		if !d.Current && d.Label != p.laptop.Label() {
			t.Errorf("the den lists the new device as %q", d.Label)
		}
	}
	started := offerFrom(t, p.bob, p.den1, denclient.CarryStarted)
	soon(t, "the approving device to show the den vouched", func() bool {
		c := offerFrom(t, p.bob, p.den1, denclient.CarryStarted)
		return len(c.Dens) == 1 && c.Dens[0].State == denclient.CarryVouched
	})
	if started.ID != offer.ID {
		t.Errorf("the carry started as %q, offered as %q", started.ID, offer.ID)
	}
	carriedFrom(t, p.laptop, p.den1, func(c denclient.CarriedView) bool {
		return c.Active && len(c.Dens) == 1 && c.Dens[0].DenID == p.den2 && c.Dens[0].State == denclient.CarryDone &&
			c.Dens[0].Username == "bob" && c.Dens[0].Name == "Second Den"
	})
	// The window ends on both: nothing is listed, and the key in use stays.
	pastTheWindow(p.laptopAhead)
	pastTheWindow(p.bobAhead)
	soon(t, "both carries to end", func() bool { return len(p.bob.Carries()) == 0 && len(p.laptop.Carried()) == 0 })
	if n := len(devicesAt(t, p.bob, p.den2)); n != 2 {
		t.Fatalf("%d devices at the den once the window ended", n)
	}
	// What a carry brought is kept as any den is.
	p.stopLaptop()
	laptop, _ := p.h1.clientFrom(t, p.laptopStore, noOwnDen)
	p.connected(t, laptop)
	if shown, err := laptop.ShowSeal(p.den2); err != nil || shown != seal {
		t.Fatalf("the seal at the den carried into, after a restart: %v", err)
	}
}

// A den the approving device can't reach is left: the offer says so, the
// new device lists it as a sign-in to fill in, with where it is and who
// the member is there, and that sign-in is pinned to the den the other
// device named, so a server at its address that proves another den is
// refused. Signed in to by hand, it shows done, and the entry goes by
// itself once the window has ended.
func TestACarryLeavesADenItsDeviceCantReach(t *testing.T) {
	// Serial: 400 ms with no offer proves nothing if tests beside it slow the devices.
	p := newCarryPair(t)
	ctx := context.Background()
	url := statusAt(p.bob, p.den2).URL
	down := takeDown(t, p.h2, p.bob, p.den2)
	approveBob(t, p.laptop, p.bob, p.den1)
	offer := offerFrom(t, p.bob, p.den1, denclient.CarryOffer)
	if len(offer.Dens) != 1 || offer.Dens[0].Bring || offer.Dens[0].Why != denproto.CarryOffline {
		t.Fatalf("the offer with the other den away: %+v", offer)
	}
	if err := p.bob.StartCarry(offer.ID); err != nil {
		t.Fatal(err)
	}
	carried := carriedFrom(t, p.laptop, p.den1, func(c denclient.CarriedView) bool { return len(c.Dens) == 1 })
	if d := carried.Dens[0]; d.DenID != p.den2 || d.State != denclient.CarryLeftOut || d.Why != denproto.CarryOffline ||
		d.URL != url || d.Username != "bob" || d.Name != "Second Den" {
		t.Fatalf("the den left: %+v", d)
	}
	if got := statusAt(p.laptop, p.den2); got.DenID != "" {
		t.Fatalf("a den left is on the new device: %+v", got)
	}
	down.Store(false)
	p.connected(t, p.bob)
	// The first den's address, pinned to the second den, proves another.
	wrong := denclient.SignInRequest{Den: statusAt(p.bob, p.den1).URL, DenID: p.den2, Username: "bob", Password: "correct horse"}
	if _, err := signIn(t, p.laptop, wrong); !errors.Is(err, denproto.ErrWrongIdentity) {
		t.Fatalf("a sign-in pinned to another den than the address proves: %v", err)
	}
	if _, err := p.laptop.SignIn(ctx, denclient.SignInRequest{Den: url, DenID: "x", Username: "bob", Password: "correct horse"}); !isInput(err) {
		t.Fatalf("a sign-in pinned to no den: %v", err)
	}
	signInApproved(t, p.laptop, p.bob, p.den2, denclient.SignInRequest{Den: url, DenID: p.den2, Username: "bob", Password: "correct horse"}, true)
	carriedFrom(t, p.laptop, p.den1, func(c denclient.CarriedView) bool {
		return len(c.Dens) == 1 && c.Dens[0].State == denclient.CarryDone && c.Dens[0].Why == ""
	})
	// That approval offers nothing: the new device is in every den now,
	// and says so as it asks.
	time.Sleep(400 * time.Millisecond)
	for _, c := range p.bob.Carries() {
		if c.DenID == p.den2 || c.State != denclient.CarryStarted {
			t.Errorf("a device in every den was offered %+v", c)
		}
	}
	pastTheWindow(p.laptopAhead)
	soon(t, "the entry to go", func() bool { return len(p.laptop.Carried()) == 0 })
}

// An entry with a den still left stays once the window ends, no longer
// active, until the member dismisses it.
func TestWhatACarryLeftStaysUntilDismissed(t *testing.T) {
	parallel(t)
	p := newCarryPair(t)
	takeDown(t, p.h2, p.bob, p.den2)
	approveBob(t, p.laptop, p.bob, p.den1)
	if err := p.bob.StartCarry(offerFrom(t, p.bob, p.den1, denclient.CarryOffer).ID); err != nil {
		t.Fatal(err)
	}
	carriedFrom(t, p.laptop, p.den1, func(c denclient.CarriedView) bool { return c.Active && len(c.Dens) == 1 })
	pastTheWindow(p.laptopAhead)
	left := carriedFrom(t, p.laptop, p.den1, func(c denclient.CarriedView) bool { return !c.Active })
	if len(left.Dens) != 1 || left.Dens[0].State != denclient.CarryLeftOut || left.Dens[0].Why != denproto.CarryOffline {
		t.Fatalf("what stays once the window ended: %+v", left)
	}
	p.laptop.DismissCarried(left.ID)
	if got := p.laptop.Carried(); len(got) != 0 {
		t.Fatalf("dismissed, it lists %+v", got)
	}
	p.laptop.DismissCarried(left.ID)
}

// Declined, a carry brings nothing: the offer goes for good, the new
// device hears that nothing comes and lists nothing, and no key is
// registered anywhere.
func TestACarryDeclinedBringsNothing(t *testing.T) {
	// Serial: 600 ms with nothing brought proves nothing if tests beside it slow the devices.
	p := newCarryPair(t)
	approveBob(t, p.laptop, p.bob, p.den1)
	offer := offerFrom(t, p.bob, p.den1, denclient.CarryOffer)
	p.bob.DismissCarry(offer.ID)
	if got := p.bob.Carries(); len(got) != 0 {
		t.Fatalf("declined, the approving device lists %+v", got)
	}
	if err := p.bob.StartCarry(offer.ID); !errors.Is(err, denclient.ErrNoCarry) {
		t.Fatalf("a declined carry started: %v", err)
	}
	if err := p.bob.StartCarry("c999"); !errors.Is(err, denclient.ErrNoCarry) {
		t.Fatalf("a carry that never was started: %v", err)
	}
	// Long enough for the new device to ask again and be told.
	time.Sleep(600 * time.Millisecond)
	if got := statusAt(p.laptop, p.den2); got.DenID != "" || len(p.laptop.Carried()) != 0 || len(p.bob.Carries()) != 0 {
		t.Fatalf("declined, the new device has %+v and lists %+v", got, p.laptop.Carried())
	}
	if n := len(devicesAt(t, p.bob, p.den2)); n != 1 {
		t.Fatalf("%d devices at the other den after a carry declined", n)
	}
}

// refuse has a den answer a path as a den away would, while on holds.
func refuse(h *denHost, path string) *atomic.Bool {
	var on atomic.Bool
	on.Store(true)
	h.lie(func(w http.ResponseWriter, r *http.Request, d http.Handler) {
		if on.Load() && r.URL.Path == path {
			http.Error(w, "away", http.StatusServiceUnavailable)
			return
		}
		d.ServeHTTP(w, r)
	})
	return &on
}

// A key the approving device registered that the new device never signed
// in with is taken back as the window ends: the den lists one device
// again. The new device shows the den as one it wasn't brought into.
func TestAKeyNobodyUsedIsTakenBack(t *testing.T) {
	parallel(t)
	p := newCarryPair(t)
	// The den takes no sign-in by key, so the new one is never used.
	refuse(p.h2, "/api/auth/login")
	approveBob(t, p.laptop, p.bob, p.den1)
	if err := p.bob.StartCarry(offerFrom(t, p.bob, p.den1, denclient.CarryOffer).ID); err != nil {
		t.Fatal(err)
	}
	soon(t, "the new device's key registered", func() bool { return len(devicesAt(t, p.bob, p.den2)) == 2 })
	soon(t, "the approving device to show the den vouched", func() bool {
		c := offerFrom(t, p.bob, p.den1, denclient.CarryStarted)
		return len(c.Dens) == 1 && c.Dens[0].State == denclient.CarryVouched
	})
	carriedFrom(t, p.laptop, p.den1, func(c denclient.CarriedView) bool {
		return len(c.Dens) == 1 && c.Dens[0].State == denclient.CarryBringing
	})
	pastTheWindow(p.laptopAhead)
	carriedFrom(t, p.laptop, p.den1, func(c denclient.CarriedView) bool {
		return !c.Active && len(c.Dens) == 1 && c.Dens[0].State == denclient.CarryLeftOut && c.Dens[0].Why == denproto.CarryFailed
	})
	if got := statusAt(p.laptop, p.den2); got.DenID != "" {
		t.Fatalf("a den it couldn't sign in to is on the new device: %+v", got)
	}
	// The den doesn't answer the first time it's asked to take the key
	// back, and is asked again; the carry is listed no more meanwhile.
	var asked atomic.Int64
	p.h2.lie(func(w http.ResponseWriter, r *http.Request, d http.Handler) {
		if r.Method == http.MethodDelete && strings.HasPrefix(r.URL.Path, "/api/me/devices/") && asked.Add(1) == 1 {
			http.Error(w, "away", http.StatusServiceUnavailable)
			return
		}
		d.ServeHTTP(w, r)
	})
	pastTheWindow(p.bobAhead)
	soon(t, "the carry listed no more", func() bool { return len(p.bob.Carries()) == 0 })
	soon(t, "the unused key taken back", func() bool { return asked.Load() >= 2 && len(devicesAt(t, p.bob, p.den2)) == 1 })
}

// A sign-in still out as the window ends is waited for, and the new device
// lists its den all the while: read then, the list isn't taken for one
// with nothing left to sign in to, and ends with the den to sign in to by
// hand.
func TestACarryWaitingOnASignInAsItEndsKeepsItsList(t *testing.T) {
	parallel(t)
	p := newCarryPair(t)
	// The den holds the new key's sign-in until let go, then refuses it.
	out, let := make(chan struct{}, 64), make(chan struct{})
	t.Cleanup(func() { close(let) })
	p.h2.lie(func(w http.ResponseWriter, r *http.Request, d http.Handler) {
		if r.URL.Path == "/api/auth/login" {
			select {
			case out <- struct{}{}:
			default:
			}
			<-let
			http.Error(w, "away", http.StatusServiceUnavailable)
			return
		}
		d.ServeHTTP(w, r)
	})
	approveBob(t, p.laptop, p.bob, p.den1)
	if err := p.bob.StartCarry(offerFrom(t, p.bob, p.den1, denclient.CarryOffer).ID); err != nil {
		t.Fatal(err)
	}
	select {
	case <-out:
	case <-time.After(30 * time.Second):
		t.Fatal("the new device never tried its key at the den")
	}
	pastTheWindow(p.laptopAhead)
	deadline := time.Now().Add(30 * time.Second)
	for ended := false; !ended; time.Sleep(10 * time.Millisecond) {
		list := p.laptop.Carried()
		if len(list) != 1 || len(list[0].Dens) != 1 || list[0].Dens[0].State != denclient.CarryBringing {
			t.Fatalf("with its sign-in still out, the new device lists %+v", list)
		}
		ended = !list[0].Active
		if time.Now().After(deadline) {
			t.Fatal("the carry never ended")
		}
	}
	let <- struct{}{}
	carriedFrom(t, p.laptop, p.den1, func(c denclient.CarriedView) bool {
		return !c.Active && len(c.Dens) == 1 && c.Dens[0].State == denclient.CarryLeftOut && c.Dens[0].Why == denproto.CarryFailed
	})
}

// A den the member started over at since the carry's list was made is
// left: the seal boxed for it is no longer theirs there, so the approving
// device registers no key, and tells the new device, which shows the den
// as one to sign in to by hand.
func TestAStartOverSinceTheListLeavesTheDen(t *testing.T) {
	parallel(t)
	p := newCarryPair(t)
	ctx := context.Background()
	// The new device can't reach the den to ask for its key to be
	// registered until the start over is done.
	block := refuse(p.h2, "/api/auth/challenge")
	approveBob(t, p.laptop, p.bob, p.den1)
	if err := p.bob.StartCarry(offerFrom(t, p.bob, p.den1, denclient.CarryOffer).ID); err != nil {
		t.Fatal(err)
	}
	carriedFrom(t, p.laptop, p.den1, func(c denclient.CarriedView) bool {
		return len(c.Dens) == 1 && c.Dens[0].State == denclient.CarryBringing
	})
	if _, err := p.bob.StartOver(ctx, p.den2, "correct horse"); err != nil {
		t.Fatal(err)
	}
	block.Store(false)
	carriedFrom(t, p.laptop, p.den1, func(c denclient.CarriedView) bool {
		return len(c.Dens) == 1 && c.Dens[0].State == denclient.CarryLeftOut && c.Dens[0].Why == denproto.CarryFailed
	})
	soon(t, "the approving device to show the den left", func() bool {
		c := offerFrom(t, p.bob, p.den1, denclient.CarryStarted)
		return len(c.Dens) == 1 && c.Dens[0].State == denclient.CarryLeftOut
	})
	if got := statusAt(p.laptop, p.den2); got.DenID != "" {
		t.Fatalf("a den started over at is on the new device: %+v", got)
	}
	if n := len(devicesAt(t, p.bob, p.den2)); n != 1 {
		t.Fatalf("%d devices at a den the carry left", n)
	}
}

// A device signed out of both dens by Start over everywhere, approved
// again at one, is carried back into the other: the row it kept there is
// replaced, with the new seal in use, which is its install's from the
// first sign-in on.
func TestACarryBringsBackADeviceSignedOutOfBoth(t *testing.T) {
	parallel(t)
	p := newCarryPair(t)
	ctx := context.Background()
	approveBob(t, p.laptop, p.bob, p.den1)
	first := offerFrom(t, p.bob, p.den1, denclient.CarryOffer)
	approveBob(t, p.laptop, p.bob, p.den2)
	// Signed in to the other den by hand, the device says it's in it as
	// it asks again, and the offer left unanswered goes.
	soon(t, "the offer of a den the device is in to go", func() bool { return len(p.bob.Carries()) == 0 })
	if err := p.bob.StartCarry(first.ID); !errors.Is(err, denclient.ErrNoCarry) {
		t.Fatalf("an offer that went started: %v", err)
	}
	out, err := p.bob.StartOverEverywhere(ctx, map[string]string{p.den1: "correct horse", p.den2: "correct horse"})
	if err != nil {
		t.Fatal(err)
	}
	signedOut(t, p.laptop, p.den1)
	signedOut(t, p.laptop, p.den2)
	approveBob(t, p.laptop, p.bob, p.den1)
	var offer denclient.CarryView
	soon(t, "the offer for the device approved again", func() bool {
		for _, c := range p.bob.Carries() {
			if c.DenID == p.den1 && c.State == denclient.CarryOffer {
				offer = c
			}
		}
		return offer.ID != ""
	})
	if err := p.bob.StartCarry(offer.ID); err != nil {
		t.Fatal(err)
	}
	p.connected(t, p.laptop)
	for _, den := range []string{p.den1, p.den2} {
		if shown, err := p.laptop.ShowSeal(den); err != nil || shown != out.Seal {
			t.Errorf("the device's seal at a den it's back in: %v", err)
		}
	}
	if got := installSealOf(t, p.laptopStore); got != "" {
		t.Error("carried back, the device starts new dens with a seal it was handed")
	}
}

// A den that takes the new device's key and then says another seal's
// check than the one the approving device boxed loses the new device
// nothing: the seal is kept for the den, set aside and used for nothing,
// its install's seal stays, and once the den's check is the seal's again
// the device uses it, nothing typed.
func TestACarriedSealTheDenDisownsIsSetAside(t *testing.T) {
	parallel(t)
	p := newCarryPair(t)
	held, err := p.bob.ShowSeal(p.den2)
	if err != nil {
		t.Fatal(err)
	}
	// The key is registered, and signs in only once the den lies.
	block := refuse(p.h2, "/api/auth/login")
	approveBob(t, p.laptop, p.bob, p.den1)
	if err := p.bob.StartCarry(offerFrom(t, p.bob, p.den1, denclient.CarryOffer).ID); err != nil {
		t.Fatal(err)
	}
	soon(t, "the new device's key registered", func() bool { return len(devicesAt(t, p.bob, p.den2)) == 2 })
	var honest []byte
	if err := p.h2.s.db.QueryRow(`SELECT seal_check FROM den_members WHERE username = 'bob'`).Scan(&honest); err != nil {
		t.Fatal(err)
	}
	if _, err := p.h2.s.db.Exec(`UPDATE den_members SET seal_check = ? WHERE username = 'bob'`, []byte(denproto.Random(denproto.SealCheckSize))); err != nil {
		t.Fatal(err)
	}
	p.h2.restart()
	block.Store(false)
	soon(t, "the carried seal set aside", func() bool {
		st := statusAt(p.laptop, p.den2)
		return st.State == denclient.StateConnected && !st.Seal
	})
	if got := installSealOf(t, p.laptopStore); got != "" {
		t.Error("a den's check changed the new device's install seal")
	}
	id, _ := denproto.ParseBytes(p.den2, denproto.IDSize)
	var kept []byte
	if err := p.laptopStore.db.QueryRow(`SELECT dm_seal FROM joined_dens WHERE den_id = ?`, []byte(id)).Scan(&kept); err != nil || len(kept) == 0 {
		t.Fatalf("the seal set aside isn't kept: %v", err)
	}
	if _, err := p.h2.s.db.Exec(`UPDATE den_members SET seal_check = ? WHERE username = 'bob'`, honest); err != nil {
		t.Fatal(err)
	}
	p.h2.restart()
	soon(t, "the carried seal in use again", func() bool {
		st := statusAt(p.laptop, p.den2)
		return st.State == denclient.StateConnected && st.Seal
	})
	if shown, err := p.laptop.ShowSeal(p.den2); err != nil || shown != held {
		t.Errorf("the seal back in use isn't the one carried: %v", err)
	}
}

// A den that signs a new address as the new device comes to sign in has
// that address checked once, not at each of the device's tries: a den
// would otherwise have a member's device ask a host of its choosing every
// few seconds for the carry's ten minutes.
func TestACarriedDeviceChecksADensNewAddressOnce(t *testing.T) {
	// Serial: a second for every device to check the address may not be enough with tests beside it.
	p := newCarryPair(t)
	block := refuse(p.h2, "/api/auth/challenge")
	approveBob(t, p.laptop, p.bob, p.den1)
	if err := p.bob.StartCarry(offerFrom(t, p.bob, p.den1, denclient.CarryOffer).ID); err != nil {
		t.Fatal(err)
	}
	carriedFrom(t, p.laptop, p.den1, func(c denclient.CarriedView) bool {
		return len(c.Dens) == 1 && c.Dens[0].State == denclient.CarryBringing
	})
	// The den moves to an address where nothing proves its key.
	port, conns := countConns(t)
	moved := "https://example.com:" + port
	if err := p.carol.UpdateDen(context.Background(), p.den2, denproto.DenUpdateRequest{URL: &moved}); err != nil {
		t.Fatal(err)
	}
	block.Store(false)
	soon(t, "the new address checked", func() bool { return conns.Load() > 0 })
	// Every device in the den checks it once, each when it next asks; the
	// new device then goes on trying, dozens of times in these seconds.
	time.Sleep(time.Second)
	checked := conns.Load()
	time.Sleep(3 * time.Second)
	if again := conns.Load() - checked; again != 0 {
		t.Fatalf("the den's new address was checked %d more times within the minute", again)
	}
	if got := statusAt(p.laptop, p.den2); got.DenID != "" {
		t.Fatalf("a den that proved itself nowhere is on the new device: %+v", got)
	}
}

// A den that moved since the approving device boxed its address signs the
// new one at the old, where the new device finds it; its tries go on at
// the address that proved the den, so it's signed in within seconds, not
// at one try a minute.
func TestACarryFollowsADenThatMoved(t *testing.T) {
	parallel(t)
	p := newCarryPair(t)
	block := refuse(p.h2, "/api/auth/challenge")
	approveBob(t, p.laptop, p.bob, p.den1)
	if err := p.bob.StartCarry(offerFrom(t, p.bob, p.den1, denclient.CarryOffer).ID); err != nil {
		t.Fatal(err)
	}
	carriedFrom(t, p.laptop, p.den1, func(c denclient.CarriedView) bool {
		return len(c.Dens) == 1 && c.Dens[0].State == denclient.CarryBringing
	})
	moved := p.h2.elsewhere(t)
	if err := p.carol.UpdateDen(context.Background(), p.den2, denproto.DenUpdateRequest{URL: &moved}); err != nil {
		t.Fatal(err)
	}
	block.Store(false)
	p.connected(t, p.laptop)
	if got := statusAt(p.laptop, p.den2).URL; got != moved {
		t.Fatalf("the den carried into is kept at %q, not where it moved to", got)
	}
}

// A join shows the DM seal it made, and never one the install had, which
// takes the local password or the screen lock to see.
func TestAJoinShowsNoSealItDidntMake(t *testing.T) {
	parallel(t)
	l := newTwoDens(t)
	desk := l.h1.client(t, noOwnDen)
	first := joinWithCodes(t, l.alice, desk, l.den1, "dora")
	if shown, err := desk.ShowSeal(l.den1); err != nil || first.Seal == "" || first.Seal != shown {
		t.Fatalf("the first join shows %q, want the seal it made: %v", first.Seal, err)
	}
	invite, _, err := l.carol.CreateInvite(context.Background(), l.den2, denproto.InviteCreateRequest{})
	if err != nil {
		t.Fatal(err)
	}
	second, err := desk.Join(context.Background(), invite, denclient.JoinRequest{Username: "dora", DisplayName: "Dora", Password: "old password"})
	if err != nil {
		t.Fatal(err)
	}
	if second.Seal != "" {
		t.Error("the second join shows the install's seal")
	}
	if a, err := desk.ShowSeal(l.den2); err != nil || a != first.Seal {
		t.Errorf("the second den isn't on the install's seal: %v", err)
	}
}

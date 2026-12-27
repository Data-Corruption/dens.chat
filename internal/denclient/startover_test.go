package denclient_test

import (
	"bytes"
	"context"
	"net/http"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/Data-Corruption/dens.chat/internal/denclient"
	"github.com/Data-Corruption/dens.chat/internal/denproto"
)

// soon polls cond for longer than waitFor does, since a den that went away
// comes back after a backoff.
func soon(t *testing.T, what string, cond func() bool) {
	t.Helper()
	deadline := time.Now().Add(30 * time.Second)
	for !cond() {
		if time.Now().After(deadline) {
			t.Fatalf("timed out waiting for %s", what)
		}
		time.Sleep(20 * time.Millisecond)
	}
}

// statusAt is a manager's status for a den.
func statusAt(m *denclient.Manager, denID string) denclient.Status {
	for _, s := range m.Statuses() {
		if s.DenID == denID {
			return s
		}
	}
	return denclient.Status{}
}

// memberAt is a member's ID at a den, by username, as m sees it.
func memberAt(t *testing.T, m *denclient.Manager, denID, username string) string {
	t.Helper()
	id := ""
	viewOf(t, m, denID, "the member "+username, func(v denclient.View) bool {
		for _, member := range v.Members {
			if member.Username == username {
				id = member.ID
			}
		}
		return id != ""
	})
	return id
}

// twoDens are First Den, Alice's, and Second Den, Carol's, with Bob in
// both, on a store his install restarts from, and Alice in both.
type twoDens struct {
	h1, h2       *denHost
	alice, carol *denclient.Manager
	bob          *denclient.Manager
	bobStore     store
	stopBob      func()
	den1, den2   string
}

func newTwoDens(t *testing.T) *twoDens {
	t.Helper()
	ctx := context.Background()
	l := &twoDens{}
	l.h1 = startDen(t, newStore(t), time.Hour)
	l.h1.d.RelaxLimits()
	code, err := l.h1.d.Create(ctx, "First Den", "https://example.com")
	if err != nil {
		t.Fatal(err)
	}
	l.alice = l.h1.client(t, l.h1.own())
	var joined denclient.Status
	for range 100 {
		joined, err = status(l.alice.JoinOwn(ctx, code, denclient.JoinRequest{Username: "alice", DisplayName: "Alice", Password: "correct horse"}))
		if err != denclient.ErrNotStarted {
			break
		}
		time.Sleep(10 * time.Millisecond)
	}
	if err != nil {
		t.Fatal(err)
	}
	l.den1 = joined.DenID
	invite, _, err := l.alice.CreateInvite(ctx, l.den1, denproto.InviteCreateRequest{})
	if err != nil {
		t.Fatal(err)
	}
	l.bobStore = newStore(t)
	l.bob, l.stopBob = l.h1.clientFrom(t, l.bobStore, noOwnDen)
	join(t, l.bob, invite, "bob")
	l.h2, l.carol, l.den2, _ = secondDen(t, l.bob)
	invite2, _, err := l.carol.CreateInvite(ctx, l.den2, denproto.InviteCreateRequest{})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := l.alice.Join(ctx, invite2, denclient.JoinRequest{Username: "alice", DisplayName: "Alice", Password: "correct horse"}); err != nil {
		t.Fatal(err)
	}
	for _, den := range []string{l.den1, l.den2} {
		memberAt(t, l.bob, den, "alice")
	}
	return l
}

// restartBob stops Bob's install and starts it again from its store.
func (l *twoDens) restartBob(t *testing.T) {
	t.Helper()
	l.stopBob()
	l.bob, l.stopBob = l.h1.clientFrom(t, l.bobStore, noOwnDen)
}

// downFront refuses every request while down holds, as a den away would.
func downFront(h *denHost, down *atomic.Bool) {
	h.lie(func(w http.ResponseWriter, r *http.Request, d http.Handler) {
		if down.Load() {
			http.Error(w, "away", http.StatusServiceUnavailable)
			return
		}
		d.ServeHTTP(w, r)
	})
}

// takeDown has a den refuse everyone until it's brought back, and waits
// for a member's client to see it away.
func takeDown(t *testing.T, h *denHost, m *denclient.Manager, denID string) *atomic.Bool {
	t.Helper()
	var down atomic.Bool
	down.Store(true)
	downFront(h, &down)
	// It restarts, so every socket closes and none opens again until it's
	// back.
	h.restart()
	soon(t, "the den away", func() bool { return statusAt(m, denID).State != denclient.StateConnected })
	return &down
}

// installSealOf is the seal an install starts new dens with, as its store
// keeps it, formatted as the page shows a den's.
func installSealOf(t *testing.T, s store) string {
	t.Helper()
	var sealed []byte
	if err := s.db.QueryRow(`SELECT dm_seal FROM vault WHERE id = 1`).Scan(&sealed); err != nil {
		t.Fatal(err)
	}
	if sealed == nil {
		return ""
	}
	seal, err := s.v.Open(sealed, []byte("vault.dm_seal"))
	if err != nil {
		t.Fatal(err)
	}
	return denproto.FormatSeal(seal)
}

// sealCheckAt is the check of a member's seal a den holds.
func sealCheckAt(t *testing.T, h *denHost, denID, shown string) bool {
	t.Helper()
	seal, err := denproto.ParseSeal(shown)
	if err != nil {
		t.Fatal(err)
	}
	id, err := denproto.ParseBytes(denID, denproto.IDSize)
	if err != nil {
		t.Fatal(err)
	}
	want, err := denproto.SealCheck(seal, id)
	if err != nil {
		t.Fatal(err)
	}
	var n int
	if err := h.s.db.QueryRow(`SELECT count(*) FROM den_members WHERE username = 'bob' AND seal_check = ?`, []byte(want)).Scan(&n); err != nil {
		t.Fatal(err)
	}
	return n == 1
}

// Start over everywhere with a den away starts over at the den connected
// with a new seal, which becomes the install's; the den away waits,
// flagged, across a restart of the install, and once it's back takes a
// seal of its own on its password, which is the install's from then on.
func TestStartOverEverywhereWithADenAway(t *testing.T) {
	parallel(t)
	l := newTwoDens(t)
	ctx := context.Background()
	before, err := l.bob.ShowSeal(l.den1)
	if err != nil {
		t.Fatal(err)
	}
	down := takeDown(t, l.h2, l.bob, l.den2)
	out, err := l.bob.StartOverEverywhere(ctx, map[string]string{l.den1: "correct horse", l.den2: "correct horse"})
	if err != nil {
		t.Fatal(err)
	}
	if out.Seal == "" || out.Seal == before || len(out.Dens) != 2 {
		t.Fatalf("started over: %+v", out)
	}
	for _, d := range out.Dens {
		if want := d.DenID == l.den1; d.Done != want || (d.Error == "") != want {
			t.Errorf("den %s: %+v", d.DenID, d)
		}
	}
	if !statusAt(l.bob, l.den2).StartOver || statusAt(l.bob, l.den1).StartOver {
		t.Fatal("the den away isn't the one flagged")
	}
	if got := installSealOf(t, l.bobStore); got != out.Seal {
		t.Error("the install's seal isn't the one shown")
	}
	if shown, err := l.bob.ShowSeal(l.den1); err != nil || shown != out.Seal || !sealCheckAt(t, l.h1, l.den1, out.Seal) {
		t.Errorf("the den started over doesn't hold the seal shown: %v", err)
	}
	if shown, err := l.bob.ShowSeal(l.den2); err != nil || shown != before || !sealCheckAt(t, l.h2, l.den2, before) {
		t.Errorf("the den away doesn't keep its seal: %v", err)
	}
	if _, err := l.bob.FinishStartOver(ctx, l.den2, "correct horse"); err == nil {
		t.Error("finished at a den away")
	}

	l.restartBob(t)
	down.Store(false)
	soon(t, "the flagged den connected", func() bool { return statusAt(l.bob, l.den2).State == denclient.StateConnected })
	if !statusAt(l.bob, l.den2).StartOver || statusAt(l.bob, l.den1).StartOver {
		t.Fatal("the flag didn't outlast a restart")
	}
	if _, err := l.bob.FinishStartOver(ctx, l.den2, "wrong horse"); !denproto.IsCode(err, denproto.CodeWrongPassword) {
		t.Fatalf("a wrong password: %v", err)
	}
	if !statusAt(l.bob, l.den2).StartOver {
		t.Fatal("a wrong password finished the den")
	}
	own, err := l.bob.FinishStartOver(ctx, l.den2, "correct horse")
	if err != nil {
		t.Fatal(err)
	}
	if statusAt(l.bob, l.den2).StartOver {
		t.Error("still flagged once finished")
	}
	if _, err := l.bob.FinishStartOver(ctx, l.den2, "correct horse"); !isInput(err) {
		t.Errorf("finished twice: %v", err)
	}
	if own == out.Seal || own == before {
		t.Fatal("the finish gave the den a seal another den holds")
	}
	for den, want := range map[string]string{l.den1: out.Seal, l.den2: own} {
		h := map[string]*denHost{l.den1: l.h1, l.den2: l.h2}[den]
		if shown, err := l.bob.ShowSeal(den); err != nil || shown != want || !sealCheckAt(t, h, den, want) {
			t.Errorf("den %s doesn't hold the seal shown for it: %v", den, err)
		}
	}
	if got := installSealOf(t, l.bobStore); got != own {
		t.Error("the finish's seal isn't the install's")
	}
	l.restartBob(t)
	soon(t, "both dens connected again", func() bool {
		return statusAt(l.bob, l.den1).State == denclient.StateConnected && statusAt(l.bob, l.den2).State == denclient.StateConnected
	})
	if statusAt(l.bob, l.den2).StartOver {
		t.Error("the finish didn't outlast a restart")
	}
}

// With no den started over, nothing changes: no flag, and the install's
// seal as it was.
func TestStartOverEverywhereWithNoneDone(t *testing.T) {
	parallel(t)
	l := newTwoDens(t)
	before := installSealOf(t, l.bobStore)
	if _, err := l.bob.StartOverEverywhere(context.Background(), map[string]string{l.den1: "wrong horse"}); err == nil {
		t.Fatal("started over with no den done")
	}
	for _, d := range []string{l.den1, l.den2} {
		if statusAt(l.bob, d).StartOver {
			t.Errorf("den %s flagged", d)
		}
	}
	if got := installSealOf(t, l.bobStore); got != before || got == "" {
		t.Error("the install's seal changed")
	}
}

// A den's own Start over, at a den Start over everywhere left waiting,
// finishes it there.
func TestADensOwnStartOverFinishesAWaitingDen(t *testing.T) {
	parallel(t)
	l := newTwoDens(t)
	ctx := context.Background()
	if _, err := l.bob.StartOverEverywhere(ctx, map[string]string{l.den1: "correct horse"}); err != nil {
		t.Fatal(err)
	}
	if !statusAt(l.bob, l.den2).StartOver {
		t.Fatal("a den given no password isn't flagged")
	}
	seal, err := l.bob.StartOver(ctx, l.den2, "correct horse")
	if err != nil {
		t.Fatal(err)
	}
	if statusAt(l.bob, l.den2).StartOver {
		t.Error("still flagged after the den's own start over")
	}
	if got := installSealOf(t, l.bobStore); got != seal {
		t.Error("the install's seal isn't the den's new one")
	}
}

// From its first den done, Start over everywhere's seal is the install's,
// whatever seal that den held before, so a den joined next starts with
// the seal the member was shown.
func TestStartOverEverywhereMakesItsSealTheInstalls(t *testing.T) {
	parallel(t)
	l := newTwoDens(t)
	ctx := context.Background()
	// Each den on a seal of its own, the install's being Second Den's.
	for _, den := range []string{l.den1, l.den2} {
		if _, err := l.bob.StartOver(ctx, den, "correct horse"); err != nil {
			t.Fatal(err)
		}
	}
	out, err := l.bob.StartOverEverywhere(ctx, map[string]string{l.den1: "correct horse"})
	if err != nil {
		t.Fatal(err)
	}
	if got := installSealOf(t, l.bobStore); got != out.Seal {
		t.Fatal("the install's seal isn't the one shown")
	}
}

// setDenCheck has a den hold the check of a seal for Bob, as it does once
// it took a start over with that seal, and restarts it.
func setDenCheck(t *testing.T, h *denHost, denID, shown string) {
	t.Helper()
	seal, err := denproto.ParseSeal(shown)
	if err != nil {
		t.Fatal(err)
	}
	id, err := denproto.ParseBytes(denID, denproto.IDSize)
	if err != nil {
		t.Fatal(err)
	}
	check, err := denproto.SealCheck(seal, id)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := h.s.db.Exec(`UPDATE den_members SET seal_check = ? WHERE username = 'bob'`, []byte(check)); err != nil {
		t.Fatal(err)
	}
	h.restart()
}

// A den that took a start over whose answer this device never kept holds
// the check of a seal the device hasn't got for it. As the den's ready
// lands the device sets its old seal aside, and where the den waited it
// waits still: nothing is taken for it unasked, whatever its check is,
// and the member's Finish gives it a new seal.
func TestAStartOverTheDenTookAloneWaitsStill(t *testing.T) {
	// Serial: 200 ms with no seal given proves nothing if tests beside it slow the client.
	l := newTwoDens(t)
	ctx := context.Background()
	before, err := l.bob.ShowSeal(l.den2)
	if err != nil {
		t.Fatal(err)
	}
	out, err := l.bob.StartOverEverywhere(ctx, map[string]string{l.den1: "correct horse"})
	if err != nil {
		t.Fatal(err)
	}
	if !statusAt(l.bob, l.den2).StartOver {
		t.Fatal("the den given no password isn't flagged")
	}
	// The den holds the install's seal's check, as it would had a start
	// over with that seal reached it and its answer been lost.
	l.stopBob()
	setDenCheck(t, l.h2, l.den2, out.Seal)
	l.bob, l.stopBob = l.h1.clientFrom(t, l.bobStore, noOwnDen)
	soon(t, "the den's old seal set aside", func() bool {
		st := statusAt(l.bob, l.den2)
		return st.State == denclient.StateConnected && !st.Seal
	})
	time.Sleep(200 * time.Millisecond)
	if st := statusAt(l.bob, l.den2); st.Seal || !st.StartOver {
		t.Fatalf("a den's word alone gave it a seal here, or ended its wait: %+v", st)
	}
	own, err := l.bob.FinishStartOver(ctx, l.den2, "correct horse")
	if err != nil {
		t.Fatal(err)
	}
	if own == out.Seal || own == before || !sealCheckAt(t, l.h2, l.den2, own) {
		t.Fatal("the finish didn't give the den a seal of its own")
	}
	if st := statusAt(l.bob, l.den2); !st.Seal || st.StartOver {
		t.Fatalf("the den finished: %+v", st)
	}
}

// A finish gives a waiting den a new seal, never one kept for it. Had it
// given the install's, a den that serves the old seal's check again, the
// old key typed there, would make the old seal the install's, and the
// finish would hand the waiting den the seal it has, shutting nobody out.
func TestAFinishGivesNoSealAnyDenHolds(t *testing.T) {
	// Serial: 200 ms with the wait kept proves nothing if tests beside it slow the client.
	l := newTwoDens(t)
	ctx := context.Background()
	old, err := l.bob.ShowSeal(l.den1)
	if err != nil {
		t.Fatal(err)
	}
	out, err := l.bob.StartOverEverywhere(ctx, map[string]string{l.den1: "correct horse"})
	if err != nil {
		t.Fatal(err)
	}
	setDenCheck(t, l.h1, l.den1, old)
	soon(t, "First Den's new seal set aside", func() bool {
		st := statusAt(l.bob, l.den1)
		return st.State == denclient.StateConnected && !st.Seal
	})
	if err := l.bob.TypeSeal(ctx, l.den1, old); err != nil {
		t.Fatal(err)
	}
	if got := installSealOf(t, l.bobStore); got != old {
		t.Fatal("the old seal typed where the newer was the install's didn't become it")
	}
	l.restartBob(t)
	soon(t, "Second Den connected again", func() bool { return statusAt(l.bob, l.den2).State == denclient.StateConnected })
	time.Sleep(200 * time.Millisecond)
	if !statusAt(l.bob, l.den2).StartOver || !sealCheckAt(t, l.h2, l.den2, old) {
		t.Fatal("the den that never started over waits no more")
	}
	own, err := l.bob.FinishStartOver(ctx, l.den2, "correct horse")
	if err != nil {
		t.Fatal(err)
	}
	if own == old || own == out.Seal || sealCheckAt(t, l.h2, l.den2, old) || !sealCheckAt(t, l.h2, l.den2, own) {
		t.Fatal("the finish left the waiting den on a seal another den holds")
	}
	if statusAt(l.bob, l.den2).StartOver || installSealOf(t, l.bobStore) != own {
		t.Error("the finish's seal isn't the install's, or the den waits still")
	}
}

// A start over isn't tied to the page that asked for it: with its request
// gone, as a tab closed, the den that takes the seal has it kept here, the
// rest wait, and a finish goes the same way.
func TestAStartOverOutlastsThePageThatAskedForIt(t *testing.T) {
	parallel(t)
	l := newTwoDens(t)
	gone, cancel := context.WithCancel(context.Background())
	cancel()
	out, err := l.bob.StartOverEverywhere(gone, map[string]string{l.den1: "correct horse"})
	if err != nil {
		t.Fatal(err)
	}
	if shown, err := l.bob.ShowSeal(l.den1); err != nil || shown != out.Seal || !sealCheckAt(t, l.h1, l.den1, out.Seal) {
		t.Fatalf("the den that took the seal: %v", err)
	}
	if got := installSealOf(t, l.bobStore); got != out.Seal || !statusAt(l.bob, l.den2).StartOver {
		t.Fatal("the install's seal and the other den's wait weren't kept")
	}
	own, err := l.bob.FinishStartOver(gone, l.den2, "correct horse")
	if err != nil {
		t.Fatal(err)
	}
	if shown, err := l.bob.ShowSeal(l.den2); err != nil || shown != own || statusAt(l.bob, l.den2).StartOver {
		t.Fatalf("the den finished: %v", err)
	}
	next, err := l.bob.StartOver(gone, l.den1, "correct horse")
	if err != nil {
		t.Fatal(err)
	}
	if shown, err := l.bob.ShowSeal(l.den1); err != nil || shown != next || installSealOf(t, l.bobStore) != next {
		t.Fatalf("a den's own start over: %v", err)
	}
}

// Two finishes of one waiting den start it over once: the second waits
// for the first, finds the den finished, and asks it nothing.
func TestTwoFinishesStartADenOverOnce(t *testing.T) {
	// Serial: 300 ms for the second finish to read the den's wait may not be enough with tests beside it.
	l := newTwoDens(t)
	ctx := context.Background()
	if _, err := l.bob.StartOverEverywhere(ctx, map[string]string{l.den1: "correct horse"}); err != nil {
		t.Fatal(err)
	}
	if !statusAt(l.bob, l.den2).StartOver {
		t.Fatal("the den given no password isn't flagged")
	}
	// The den holds the first start over it's asked for until let go.
	var asked atomic.Int32
	held, letGo := make(chan struct{}), make(chan struct{})
	l.h2.lie(func(w http.ResponseWriter, r *http.Request, d http.Handler) {
		if r.Method == http.MethodPost && r.URL.Path == "/api/me/seal" && asked.Add(1) == 1 {
			close(held)
			<-letGo
		}
		d.ServeHTTP(w, r)
	})
	type finished struct {
		seal string
		err  error
	}
	done := make(chan finished, 2)
	finish := func() {
		seal, err := l.bob.FinishStartOver(ctx, l.den2, "correct horse")
		done <- finished{seal, err}
	}
	go finish()
	select {
	case <-held:
	case <-time.After(30 * time.Second):
		close(letGo)
		t.Fatal("the den was never asked to start over")
	}
	go finish()
	// Long enough for the second to have read the den's wait, were it
	// read before the first is done.
	time.Sleep(300 * time.Millisecond)
	close(letGo)
	var seal string
	refused := 0
	for range 2 {
		f := <-done
		switch {
		case f.err == nil:
			seal = f.seal
		case isInput(f.err):
			refused++
		default:
			t.Fatalf("a finish: %v", f.err)
		}
	}
	if seal == "" || refused != 1 || asked.Load() != 1 {
		t.Fatalf("two finishes asked the den %d times, and %d found it finished", asked.Load(), refused)
	}
	if shown, err := l.bob.ShowSeal(l.den2); err != nil || shown != seal || !sealCheckAt(t, l.h2, l.den2, seal) || statusAt(l.bob, l.den2).StartOver {
		t.Fatalf("the den doesn't hold the one seal shown: %v", err)
	}
}

// A start over ends a den's wait in the write that keeps its seal. Kept
// in a write of its own, a stop before it would leave the den, started
// over, saying it waits, and its Finish starting it over once more.
func TestAStartOverEndsADensWaitWithTheSealItKeeps(t *testing.T) {
	parallel(t)
	l := newTwoDens(t)
	ctx := context.Background()
	if _, err := l.bob.StartOverEverywhere(ctx, map[string]string{l.den1: "correct horse"}); err != nil {
		t.Fatal(err)
	}
	if !statusAt(l.bob, l.den2).StartOver {
		t.Fatal("the den given no password isn't flagged")
	}
	// A stop between the two writes: one that ends a wait and keeps no
	// seal with it fails.
	if _, err := l.bobStore.db.Exec(`CREATE TRIGGER stop_between BEFORE UPDATE OF start_over ON joined_dens
		WHEN NEW.start_over = 0 AND NEW.dm_seal IS OLD.dm_seal BEGIN SELECT RAISE(ABORT, 'stopped'); END`); err != nil {
		t.Fatal(err)
	}
	own, err := l.bob.FinishStartOver(ctx, l.den2, "correct horse")
	if err != nil {
		t.Fatal(err)
	}
	l.restartBob(t)
	soon(t, "the den connected again", func() bool { return statusAt(l.bob, l.den2).State == denclient.StateConnected })
	if statusAt(l.bob, l.den2).StartOver {
		t.Fatal("a den that started over says it waits, the install started again")
	}
	if shown, err := l.bob.ShowSeal(l.den2); err != nil || shown != own {
		t.Fatalf("the den's seal isn't the one its finish showed: %v", err)
	}
}

// laptopIn is a second device of Bob's, approved into both dens by his
// first, on a store it restarts from.
type laptopIn struct {
	m     *denclient.Manager
	store store
	stop  func()
}

func (l *twoDens) laptop(t *testing.T) *laptopIn {
	t.Helper()
	d := &laptopIn{store: newStore(t)}
	d.m, d.stop = l.h1.clientFrom(t, d.store, noOwnDen)
	t.Cleanup(func() { d.stop() })
	for _, den := range []string{l.den1, l.den2} {
		approveBob(t, d.m, l.bob, den)
	}
	l.connected(t, d.m)
	return d
}

func (d *laptopIn) restart(t *testing.T, l *twoDens) {
	t.Helper()
	d.stop()
	d.m, d.stop = l.h1.clientFrom(t, d.store, noOwnDen)
}

// connected waits for a device of Bob's to be connected to the dens named,
// or to both.
func (l *twoDens) connected(t *testing.T, m *denclient.Manager, dens ...string) {
	t.Helper()
	if len(dens) == 0 {
		dens = []string{l.den1, l.den2}
	}
	soon(t, "the device connected", func() bool {
		for _, den := range dens {
			if statusAt(m, den).State != denclient.StateConnected {
				return false
			}
		}
		return true
	})
}

// signedOut waits for a den to have signed a device out.
func signedOut(t *testing.T, m *denclient.Manager, denID string) {
	t.Helper()
	soon(t, "the device signed out", func() bool { return statusAt(m, denID).State == denclient.StateRevoked })
}

// signOutOthers signs a member's other devices out of a den, from m.
func signOutOthers(t *testing.T, m *denclient.Manager, denID string) {
	t.Helper()
	ctx := context.Background()
	list, err := m.Devices(ctx, denID)
	if err != nil {
		t.Fatal(err)
	}
	for _, d := range list.Devices {
		if d.Current {
			continue
		}
		if err := m.RevokeDevice(ctx, denID, d.KeyID.String()); err != nil {
			t.Fatal(err)
		}
	}
}

// A den Start over everywhere left waiting waits still once the device,
// signed out there, is approved again with the seal the den had, and
// across a restart: the den never started over. Approved again with
// another seal, the den having started over from the member's other
// device, it waits no more.
func TestAWaitingDenWaitsStillOnceApprovedAgain(t *testing.T) {
	parallel(t)
	l := newTwoDens(t)
	ctx := context.Background()
	laptop := l.laptop(t)
	if _, err := laptop.m.StartOverEverywhere(ctx, map[string]string{l.den1: "correct horse"}); err != nil {
		t.Fatal(err)
	}
	if !statusAt(laptop.m, l.den2).StartOver {
		t.Fatal("the den given no password isn't flagged")
	}
	signOutOthers(t, l.bob, l.den2)
	signedOut(t, laptop.m, l.den2)
	approveBob(t, laptop.m, l.bob, l.den2)
	if !statusAt(laptop.m, l.den2).StartOver {
		t.Fatal("approved again with the seal the den had, the den waits no more")
	}
	laptop.restart(t, l)
	l.connected(t, laptop.m, l.den2)
	if !statusAt(laptop.m, l.den2).StartOver {
		t.Fatal("the den's wait didn't outlast a restart")
	}

	next, err := l.bob.StartOver(ctx, l.den2, "correct horse")
	if err != nil {
		t.Fatal(err)
	}
	signedOut(t, laptop.m, l.den2)
	approveBob(t, laptop.m, l.bob, l.den2)
	if shown, err := laptop.m.ShowSeal(l.den2); err != nil || shown != next {
		t.Fatalf("the seal handed over: %v", err)
	}
	if statusAt(laptop.m, l.den2).StartOver {
		t.Fatal("approved again with the seal of a start over made since, the den waits still")
	}
	laptop.restart(t, l)
	l.connected(t, laptop.m, l.den2)
	if statusAt(laptop.m, l.den2).StartOver {
		t.Fatal("the den waits again, the install started again")
	}
}

// A recovery code brings no seal, and only the den's check says whether
// its seal changed since: the den waits still, whatever its check, through
// the member typing its key, until it's finished. A den's word ends no
// wait.
func TestAWaitingDenWaitsStillAfterARecoveryCode(t *testing.T) {
	parallel(t)
	l := newTwoDens(t)
	ctx := context.Background()
	laptop := l.laptop(t)
	codes, err := l.bob.NewRecoveryCodes(ctx, l.den2, "correct horse")
	if err != nil {
		t.Fatal(err)
	}
	before, err := laptop.m.ShowSeal(l.den2)
	if err != nil {
		t.Fatal(err)
	}
	recover := func(m *denclient.Manager, code string) {
		t.Helper()
		in, err := signIn(t, m, denclient.SignInRequest{Den: statusAt(l.carol, l.den2).URL, Username: "bob", Password: "correct horse", RecoveryCode: code})
		if err != nil || in.Den.DenID != l.den2 {
			t.Fatalf("sign in with a recovery code: %v", err)
		}
	}
	if _, err := laptop.m.StartOverEverywhere(ctx, map[string]string{l.den1: "correct horse"}); err != nil {
		t.Fatal(err)
	}
	if !statusAt(laptop.m, l.den2).StartOver {
		t.Fatal("the den given no password isn't flagged")
	}
	signOutOthers(t, l.bob, l.den2)
	signedOut(t, laptop.m, l.den2)
	recover(laptop.m, codes[0])
	if st := statusAt(laptop.m, l.den2); !st.StartOver || st.Seal {
		t.Fatalf("signed in again by a code, the den on the seal it had: %+v", st)
	}
	laptop.restart(t, l)
	l.connected(t, laptop.m, l.den2)
	if !statusAt(laptop.m, l.den2).StartOver {
		t.Fatal("the den's wait didn't outlast a restart")
	}
	// The key typed is the den's as it was, so the den waits still.
	if err := laptop.m.TypeSeal(ctx, l.den2, before); err != nil {
		t.Fatal(err)
	}
	if st := statusAt(laptop.m, l.den2); !st.StartOver || !st.Seal {
		t.Fatalf("the key typed: %+v", st)
	}

	// Bob's first device, signed out by the code, signs in by one too and
	// starts the den over. The den's check is another seal's now, which a
	// den that never started over could as well say.
	signedOut(t, l.bob, l.den2)
	recover(l.bob, codes[1])
	signedOut(t, laptop.m, l.den2)
	l.connected(t, l.bob, l.den2)
	if _, err := l.bob.StartOver(ctx, l.den2, "correct horse"); err != nil {
		t.Fatal(err)
	}
	recover(laptop.m, codes[2])
	if st := statusAt(laptop.m, l.den2); !st.StartOver || st.Seal {
		t.Fatalf("signed in again by a code, the den's check another seal's: %+v", st)
	}
	laptop.restart(t, l)
	l.connected(t, laptop.m, l.den2)
	if !statusAt(laptop.m, l.den2).StartOver {
		t.Fatal("the den's wait didn't outlast a restart")
	}
	own, err := laptop.m.FinishStartOver(ctx, l.den2, "correct horse")
	if err != nil {
		t.Fatal(err)
	}
	if st := statusAt(laptop.m, l.den2); st.StartOver || !st.Seal || !sealCheckAt(t, l.h2, l.den2, own) {
		t.Fatalf("finished: %+v", st)
	}
}

// keptWaiting is whether an install's store keeps a den as waiting for a
// start over.
func keptWaiting(t *testing.T, s store, denID string) bool {
	t.Helper()
	id, err := denproto.ParseBytes(denID, denproto.IDSize)
	if err != nil {
		t.Fatal(err)
	}
	var kept bool
	if err := s.db.QueryRow(`SELECT start_over FROM joined_dens WHERE den_id = ?`, []byte(id)).Scan(&kept); err != nil {
		t.Fatal(err)
	}
	return kept
}

// A recovery code's sign-in waits for a press under way, which took the
// den's connection before the den signed the device out and flags it once
// its first den is done. Signed in between, the den would be flagged in
// the store and not on the page.
func TestARecoveryCodeSignsInOnceAPressIsDone(t *testing.T) {
	// Serial: 500 ms for a sign-in that waited for nothing to end may not be enough with tests beside it.
	l := newTwoDens(t)
	ctx := context.Background()
	laptop := l.laptop(t)
	codes, err := l.bob.NewRecoveryCodes(ctx, l.den2, "correct horse")
	if err != nil {
		t.Fatal(err)
	}
	// First Den holds the press's start over until let go.
	held, letGo := make(chan struct{}), make(chan struct{})
	var once sync.Once
	l.h1.lie(func(w http.ResponseWriter, r *http.Request, d http.Handler) {
		if r.Method == http.MethodPost && r.URL.Path == "/api/me/seal" {
			once.Do(func() { close(held) })
			<-letGo
		}
		d.ServeHTTP(w, r)
	})
	pressed := make(chan error, 1)
	go func() {
		_, err := laptop.m.StartOverEverywhere(ctx, map[string]string{l.den1: "correct horse"})
		pressed <- err
	}()
	select {
	case <-held:
	case <-time.After(30 * time.Second):
		close(letGo)
		t.Fatal("the den was never asked to start over")
	}
	signOutOthers(t, l.bob, l.den2)
	signedOut(t, laptop.m, l.den2)
	signed := make(chan error, 1)
	go func() {
		_, err := laptop.m.SignIn(ctx, denclient.SignInRequest{Den: statusAt(l.carol, l.den2).URL, Username: "bob", Password: "correct horse", RecoveryCode: codes[0]})
		signed <- err
	}()
	// Long enough for the sign-in to be done, were it to wait for nothing.
	time.Sleep(500 * time.Millisecond)
	close(letGo)
	if err := <-pressed; err != nil {
		t.Fatalf("the press: %v", err)
	}
	if err := <-signed; err != nil {
		t.Fatalf("the sign-in: %v", err)
	}
	l.connected(t, laptop.m, l.den2)
	if told, kept := statusAt(laptop.m, l.den2).StartOver, keptWaiting(t, laptop.store, l.den2); !told || !kept {
		t.Fatalf("the den never started over: the page is told it waits (%v), the store keeps that it does (%v)", told, kept)
	}
}

// approveBob signs a device of Bob's in at a den, approved by another.
func approveBob(t *testing.T, m, approver *denclient.Manager, denID string) {
	t.Helper()
	signInApproved(t, m, approver, denID, denclient.SignInRequest{Den: statusAt(approver, denID).URL, Username: "bob", Password: "correct horse"}, true)
}

// A second device, approved into both dens and given their seal by its
// member, starts new dens with it. After Start over everywhere on the first device signs it
// out, the seal it's handed as it's approved again leaves its install with
// none, so a den it joins next starts with one of its own, not the one let
// go, whatever sign-ins failed there first.
func TestAReapprovedDeviceStartsNewDensWithItsOwnSeal(t *testing.T) {
	parallel(t)
	l := newTwoDens(t)
	ctx := context.Background()
	old, err := l.bob.ShowSeal(l.den1)
	if err != nil {
		t.Fatal(err)
	}
	laptopStore := newStore(t)
	laptop, stop := l.h1.clientFrom(t, laptopStore, noOwnDen)
	defer stop()
	for _, den := range []string{l.den1, l.den2} {
		approveBob(t, laptop, l.bob, den)
	}
	if got := installSealOf(t, laptopStore); got != "" {
		t.Fatal("the seal it was handed became the second device's install's")
	}
	// Typed by its member, it is.
	if err := laptop.TypeSeal(ctx, l.den1, old); err != nil {
		t.Fatal(err)
	}
	if got := installSealOf(t, laptopStore); got != old {
		t.Fatal("the second device's install doesn't start with the seal typed into it")
	}
	out, err := l.bob.StartOverEverywhere(ctx, map[string]string{l.den1: "correct horse", l.den2: "correct horse"})
	if err != nil {
		t.Fatal(err)
	}
	soon(t, "the second device signed out of both", func() bool {
		return statusAt(laptop, l.den1).State == denclient.StateRevoked && statusAt(laptop, l.den2).State == denclient.StateRevoked
	})
	if got := installSealOf(t, laptopStore); got != old {
		t.Fatal("signing out changed the second device's install seal")
	}
	// A sign-in the den refuses leaves the den on the device as it was,
	// with the seal that says which one an approval's takes the place of.
	url := statusAt(l.bob, l.den1).URL
	if _, err := laptop.SignIn(ctx, denclient.SignInRequest{Den: url, Username: "bob", Password: "a wrong password"}); err == nil {
		t.Fatal("a wrong password signed in")
	}
	if got := statusAt(laptop, l.den1).State; got != denclient.StateRevoked {
		t.Fatalf("a sign-in the den refused left the den %q on the device", got)
	}
	approveBob(t, laptop, l.bob, l.den1)
	if got := installSealOf(t, laptopStore); got != "" {
		t.Errorf("approved again, the second device starts new dens with the seal let go: %t, or the one handed over: %t", got == old, got == out.Seal)
	}
	if shown, err := laptop.ShowSeal(l.den1); err != nil || shown != out.Seal {
		t.Errorf("the second device's seal at the den: %v", err)
	}
}

// Only the seal a den let go is replaced as the install's. A device whose
// install starts new dens with another seal than the one it held at a den
// keeps its own when that den hands it a new one.
func TestASealHandedOverLeavesAnotherInstallSealAlone(t *testing.T) {
	parallel(t)
	l := newTwoDens(t)
	ctx := context.Background()
	laptopStore := newStore(t)
	laptop, stop := l.h1.clientFrom(t, laptopStore, noOwnDen)
	defer stop()
	for _, den := range []string{l.den1, l.den2} {
		approveBob(t, laptop, l.bob, den)
	}
	// The second device starts over at First Den alone: its install's seal
	// is that den's new one, and Second Den's is the old one still.
	own, err := laptop.StartOver(ctx, l.den1, "correct horse")
	if err != nil {
		t.Fatal(err)
	}
	// The first device starts over at Second Den, which signs the second
	// out there; approved again, it's handed that den's new seal.
	other, err := l.bob.StartOver(ctx, l.den2, "correct horse")
	if err != nil {
		t.Fatal(err)
	}
	soon(t, "the second device signed out of Second Den", func() bool { return statusAt(laptop, l.den2).State == denclient.StateRevoked })
	approveBob(t, laptop, l.bob, l.den2)
	if shown, err := laptop.ShowSeal(l.den2); err != nil || shown != other {
		t.Fatalf("the second device's seal at Second Den: %v", err)
	}
	if got := installSealOf(t, laptopStore); got != own {
		t.Error("a seal handed over where the device held another than its install's replaced the install's")
	}
}

// An install restored from a backup made before it started over holds the
// seal the den let go, and is still signed in. As the den's ready lands it
// sets the seal aside: it says it has none, publishes no identity from it,
// and keeps it on disk. The member's seal typed takes its place, there and
// as the install's.
func TestARestoredInstallSetsAsideTheSealTheDenLetGo(t *testing.T) {
	// Serial: 300 ms with nothing published proves nothing if tests beside it slow the client.
	l := newTwoDens(t)
	ctx := context.Background()
	old, err := l.bob.ShowSeal(l.den1)
	if err != nil {
		t.Fatal(err)
	}
	backup := map[string][]byte{}
	rows, err := l.bobStore.db.Query(`SELECT den_id, dm_seal FROM joined_dens`)
	if err != nil {
		t.Fatal(err)
	}
	for rows.Next() {
		var id, seal []byte
		if err := rows.Scan(&id, &seal); err != nil {
			t.Fatal(err)
		}
		backup[string(id)] = seal
	}
	rows.Close()
	var installBackup []byte
	if err := l.bobStore.db.QueryRow(`SELECT dm_seal FROM vault WHERE id = 1`).Scan(&installBackup); err != nil {
		t.Fatal(err)
	}
	next, err := l.bob.StartOver(ctx, l.den1, "correct horse")
	if err != nil {
		t.Fatal(err)
	}
	// Bob's identity as the den shows it to Alice, which is the new seal's
	// once his install has published it.
	identity := func() string {
		v, err := l.alice.View(l.den1)
		if err != nil {
			t.Fatal(err)
		}
		for _, member := range v.Members {
			if member.Username == "bob" {
				return member.Identity
			}
		}
		return ""
	}
	published := identityOf(t, next, l.den1)
	soon(t, "the new identity published", func() bool { return identity() == published })

	l.stopBob()
	for id, seal := range backup {
		if _, err := l.bobStore.db.Exec(`UPDATE joined_dens SET dm_seal = ? WHERE den_id = ?`, seal, []byte(id)); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := l.bobStore.db.Exec(`UPDATE vault SET dm_seal = ? WHERE id = 1`, installBackup); err != nil {
		t.Fatal(err)
	}
	l.bob, l.stopBob = l.h1.clientFrom(t, l.bobStore, noOwnDen)
	soon(t, "the restored install connected, its seal set aside", func() bool {
		st := statusAt(l.bob, l.den1)
		return st.State == denclient.StateConnected && !st.Seal
	})
	if !statusAt(l.bob, l.den2).Seal {
		t.Error("a den that holds the restored seal lost it too")
	}
	if _, err := l.bob.ShowSeal(l.den1); err == nil {
		t.Error("the seal set aside is shown")
	}
	// Nothing is published from it: the den keeps the identity it had.
	time.Sleep(300 * time.Millisecond)
	if got := identity(); got != published {
		t.Error("the restored install published the old seal's identity")
	}
	var kept []byte
	id, _ := denproto.ParseBytes(l.den1, denproto.IDSize)
	if err := l.bobStore.db.QueryRow(`SELECT dm_seal FROM joined_dens WHERE den_id = ?`, []byte(id)).Scan(&kept); err != nil || !bytes.Equal(kept, backup[string(id)]) {
		t.Errorf("the seal set aside isn't kept as it was: %v", err)
	}
	if err := l.bob.TypeSeal(ctx, l.den1, old); !isInput(err) {
		t.Errorf("the old seal typed: %v", err)
	}
	if err := l.bob.TypeSeal(ctx, l.den1, next); err != nil {
		t.Fatal(err)
	}
	if st := statusAt(l.bob, l.den1); !st.Seal {
		t.Error("no seal once the den's was typed")
	}
	if got := installSealOf(t, l.bobStore); got != next {
		t.Error("the install still starts new dens with the seal the den let go")
	}
	if got := identity(); got != published {
		t.Error("the identity changed once the seal was typed")
	}
	// It reads the same from a restart on.
	l.restartBob(t)
	soon(t, "the install connected again with its seal", func() bool {
		st := statusAt(l.bob, l.den1)
		return st.State == denclient.StateConnected && st.Seal
	})
}

// identityOf is the hash of the identity a seal makes at a den, as a
// member's record shows it.
func identityOf(t *testing.T, shown, denID string) string {
	t.Helper()
	seal, err := denproto.ParseSeal(shown)
	if err != nil {
		t.Fatal(err)
	}
	id, err := denproto.ParseBytes(denID, denproto.IDSize)
	if err != nil {
		t.Fatal(err)
	}
	keys, err := denproto.DeriveIdentity(seal, id)
	if err != nil {
		t.Fatal(err)
	}
	defer keys.Close()
	return denproto.Bytes(keys.Public().Hash()).String()
}

// A den that answers ready with a check of its own choosing has the seal
// set aside, not lost: once its check is the seal's again, the device uses
// it again, nothing typed.
func TestADensLieAboutTheCheckLosesNoSeal(t *testing.T) {
	parallel(t)
	l := newTwoDens(t)
	held, err := l.bob.ShowSeal(l.den1)
	if err != nil {
		t.Fatal(err)
	}
	id, _ := denproto.ParseBytes(l.den1, denproto.IDSize)
	var honest []byte
	if err := l.h1.s.db.QueryRow(`SELECT seal_check FROM den_members WHERE username = 'bob'`).Scan(&honest); err != nil {
		t.Fatal(err)
	}
	if _, err := l.h1.s.db.Exec(`UPDATE den_members SET seal_check = ? WHERE username = 'bob'`, []byte(denproto.Random(denproto.SealCheckSize))); err != nil {
		t.Fatal(err)
	}
	l.h1.restart()
	soon(t, "the seal set aside", func() bool {
		st := statusAt(l.bob, l.den1)
		return st.State == denclient.StateConnected && !st.Seal
	})
	if got := installSealOf(t, l.bobStore); got != held {
		t.Error("a den's check changed the install's seal")
	}
	var kept []byte
	if err := l.bobStore.db.QueryRow(`SELECT dm_seal FROM joined_dens WHERE den_id = ?`, []byte(id)).Scan(&kept); err != nil || len(kept) == 0 {
		t.Fatalf("the seal set aside isn't kept: %v", err)
	}
	if _, err := l.h1.s.db.Exec(`UPDATE den_members SET seal_check = ? WHERE username = 'bob'`, honest); err != nil {
		t.Fatal(err)
	}
	l.h1.restart()
	soon(t, "the seal in use again", func() bool {
		st := statusAt(l.bob, l.den1)
		return st.State == denclient.StateConnected && st.Seal
	})
	if shown, err := l.bob.ShowSeal(l.den1); err != nil || shown != held {
		t.Errorf("the seal back in use isn't the one held: %v", err)
	}
}

package denclient_test

import (
	"bytes"
	"context"
	"net/http"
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

// approveBob signs a device of Bob's in at a den, approved by another.
func approveBob(t *testing.T, m, approver *denclient.Manager, denID string) {
	t.Helper()
	signInApproved(t, m, approver, denID, denclient.SignInRequest{Den: statusAt(approver, denID).URL, Username: "bob", Password: "correct horse"}, true)
}

// A second device, approved into both dens, starts new dens with the seal
// they share. After Start over everywhere on the first device signs it
// out, the seal it's handed as it's approved again takes that one's place
// as its install's, so a den it joins next doesn't start with the seal
// that was let go, whatever sign-ins failed there first.
func TestAReapprovedDeviceStartsNewDensWithTheNewSeal(t *testing.T) {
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
	if got := installSealOf(t, laptopStore); got != old {
		t.Fatal("the second device's install doesn't start with the seal it was handed")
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
	if got := installSealOf(t, laptopStore); got != out.Seal {
		t.Error("approved again, the second device still starts new dens with the seal let go")
	}
	if shown, err := laptop.ShowSeal(l.den1); err != nil || shown != out.Seal {
		t.Errorf("the second device's seal at the den: %v", err)
	}
}

// Only the seal a den let go is replaced as the install's. A device whose
// install starts new dens with another seal than the one it held at a den
// keeps its own when that den hands it a new one.
func TestASealHandedOverLeavesAnotherInstallSealAlone(t *testing.T) {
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

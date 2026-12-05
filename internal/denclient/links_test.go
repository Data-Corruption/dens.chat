package denclient_test

import (
	"bytes"
	"context"
	"encoding/binary"
	"encoding/json"
	"errors"
	"io"
	"maps"
	"net"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"slices"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/Data-Corruption/dens.chat/internal/den"
	"github.com/Data-Corruption/dens.chat/internal/denclient"
	"github.com/Data-Corruption/dens.chat/internal/denproto"
	"github.com/Data-Corruption/dens.chat/internal/platform/database"
	"github.com/Data-Corruption/dens.chat/internal/platform/database/config"
	"github.com/Data-Corruption/dens.chat/internal/types"
)

// soon polls cond for longer than eventually does, since a den that went
// away comes back after a backoff.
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

// meAt is a member's own ID at a den.
func meAt(t *testing.T, m *denclient.Manager, denID string) int64 {
	t.Helper()
	v := viewOf(t, m, denID, "the member's own account", func(v denclient.View) bool { return v.Me.ID != "" })
	id, err := denproto.ParseID(v.Me.ID)
	if err != nil {
		t.Fatal(err)
	}
	return id
}

// rowOf is a member's link row as the den keeps it.
func linkRowOf(t *testing.T, h *denHost, member int64) denproto.Link {
	t.Helper()
	row, err := h.d.Link(context.Background(), &den.Session{MemberID: member})
	if err != nil {
		t.Fatal(err)
	}
	return row
}

// provenAt reports whether the member's row at a den holds a proof that
// checks against the identity the den holds for them.
func provenAt(t *testing.T, h *denHost, member int64) bool {
	t.Helper()
	row := linkRowOf(t, h, member)
	m, err := h.d.Member(context.Background(), member)
	if err != nil {
		t.Fatal(err)
	}
	info, _ := h.d.Info()
	return row.Proof != nil && row.Proof.Verify(info.ID, member, m.IdentityHash())
}

// answer gives an install's answer to linking.
func answer(t *testing.T, m *denclient.Manager, on bool) {
	t.Helper()
	if err := m.AnswerLinking(context.Background(), on); err != nil {
		t.Fatal(err)
	}
}

// linkWrites counts the writes of a member's link row a den takes, and
// passes every request on.
func linkWrites(h *denHost) *atomic.Int64 {
	var n atomic.Int64
	h.lie(func(w http.ResponseWriter, r *http.Request, d http.Handler) {
		if r.URL.Path == "/api/me/link" && r.Method == http.MethodPut {
			n.Add(1)
		}
		d.ServeHTTP(w, r)
	})
	return &n
}

// linkedDens are two dens, First Den, Alice's, and Second Den, Carol's,
// both with Bob, whose install answered on; and Alice in both.
type linkedDens struct {
	h1, h2       *denHost
	alice, carol *denclient.Manager
	bob          *denclient.Manager
	bobStore     store
	stopBob      func()
	den1, den2   string
	bob1, bob2   int64
}

func twoDens(t *testing.T, on bool) *linkedDens {
	t.Helper()
	ctx := context.Background()
	l := &linkedDens{}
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
	l.bob1, l.bob2 = meAt(t, l.bob, l.den1), meAt(t, l.bob, l.den2)
	if on {
		answer(t, l.bob, true)
		l.waitLinked(t)
	}
	return l
}

// waitLinked waits for Bob's link to show at both dens, one key, and for
// Alice to count his two accounts as one person.
func (l *linkedDens) waitLinked(t *testing.T) {
	t.Helper()
	soon(t, "Bob linked at both dens", func() bool {
		r1, r2 := linkRowOf(t, l.h1, l.bob1), linkRowOf(t, l.h2, l.bob2)
		return statusAt(l.bob, l.den1).Link == "on" && statusAt(l.bob, l.den2).Link == "on" &&
			r1.Proof != nil && r2.Proof != nil && bytes.Equal(r1.Proof.Key, r2.Proof.Key)
	})
	soon(t, "Alice counting Bob as one person", func() bool { return l.onePerson() })
}

// onePerson reports whether Alice counts Bob's accounts in both dens as
// one person, and no one else.
func (l *linkedDens) onePerson() bool {
	people := l.alice.People()
	want := []denclient.LinkedAccount{{DenID: l.den1, MemberID: denproto.FormatID(l.bob1)}, {DenID: l.den2, MemberID: denproto.FormatID(l.bob2)}}
	slices.SortFunc(want, func(a, b denclient.LinkedAccount) int {
		if a.DenID < b.DenID {
			return -1
		}
		return 1
	})
	return len(people) == 1 && slices.Equal(people[0], want)
}

// On at both dens: one key, each proof checking, and a reader in both
// counting one person; Bob counts none, since his own accounts are left
// out.
func TestLinkedAtTwoDens(t *testing.T) {
	l := twoDens(t, true)
	if !provenAt(t, l.h1, l.bob1) || !provenAt(t, l.h2, l.bob2) {
		t.Fatal("a proof doesn't check against the identity the den holds")
	}
	r1, r2 := linkRowOf(t, l.h1, l.bob1), linkRowOf(t, l.h2, l.bob2)
	if r1.Count != 1 || r2.Count != 1 {
		t.Errorf("a first key's count: %d and %d", r1.Count, r2.Count)
	}
	if len(l.bob.People()) != 0 {
		t.Errorf("Bob counts his own accounts: %+v", l.bob.People())
	}
	// The page hears of people in the dens list alone.
	v := viewOf(t, l.alice, l.den1, "Bob in the view", func(v denclient.View) bool { return len(v.Members) == 2 })
	for _, m := range v.Members {
		if m.Link != nil {
			t.Errorf("the page got member %s's proof", m.ID)
		}
	}
	if err := l.bob.AnswerLinking(context.Background(), false); !errors.Is(err, denclient.ErrLinkingAnswered) {
		t.Errorf("a second answer: %v", err)
	}
	// Nor does a member handed to the page alone carry it.
	if p, err := l.alice.Profile(context.Background(), l.den1, denproto.FormatID(l.bob1)); err != nil || p.Member.Link != nil {
		t.Errorf("Bob's profile: %v, a proof %t", err, p.Member.Link != nil)
	}
	if m, err := l.bob.SetStatus(context.Background(), l.den1, denproto.StatusRequest{Status: "here"}); err != nil || m.Link != nil {
		t.Errorf("Bob's status set: %v, a proof %t", err, m.Link != nil)
	}
	// A change to Bob's profile at a den keeps what the den shows of his link.
	name := "Robert"
	if m, err := l.bob.UpdateProfile(context.Background(), l.den1, denproto.ProfileRequest{DisplayName: &name}); err != nil || m.Link != nil {
		t.Fatalf("Bob's profile changed: %v, a proof %t", err, m.Link != nil)
	}
	viewOf(t, l.alice, l.den1, "Bob's new name", func(v denclient.View) bool {
		m, _ := memberIn(v, denproto.FormatID(l.bob1))
		return m.DisplayName == name
	})
	if !l.onePerson() {
		t.Error("Alice stopped counting Bob as one person as he changed his name")
	}
}

// Answering off owes an off to every den, the one away too: each is
// written off, over a row whose copy opens, as it connects.
func TestAnsweringOffWritesOffEverywhere(t *testing.T) {
	l := twoDens(t, true)
	l.stopBob()
	if _, err := config.Update(l.bobStore.db, func(cfg *types.Configuration) error {
		cfg.Linking = nil
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	var stop func()
	l.bob, stop = l.h1.clientFrom(t, l.bobStore, noOwnDen)
	defer stop()
	soon(t, "both dens connected", func() bool {
		return statusAt(l.bob, l.den1).State == denclient.StateConnected && statusAt(l.bob, l.den2).State == denclient.StateConnected
	})
	down := takeDown(t, l.h2, l.bob, l.den2)
	answer(t, l.bob, false)
	soon(t, "the den connected written off", func() bool { r := linkRowOf(t, l.h1, l.bob1); return !r.Linked })
	if statusAt(l.bob, l.den2).Link != "off" {
		t.Errorf("the den away shows %q", statusAt(l.bob, l.den2).Link)
	}
	down.Store(false)
	soon(t, "the den away written off as it connects", func() bool { r := linkRowOf(t, l.h2, l.bob2); return !r.Linked })
	soon(t, "Alice counting no one", func() bool { return len(l.alice.People()) == 0 })
}

// The switch turning a den on refuses, saying so, where it can't write the
// key yet, as when another connected den's row hasn't read; the row stays
// off, and what's remembered with it.
func TestTheSwitchSaysWhenItCantLinkYet(t *testing.T) {
	l := twoDens(t, false)
	answer(t, l.bob, false)
	soon(t, "both dens kept apart", func() bool {
		r1, r2 := linkRowOf(t, l.h1, l.bob1), linkRowOf(t, l.h2, l.bob2)
		return r1.Revision > 0 && !r1.Linked && r2.Revision > 0 && !r2.Linked
	})
	l.h2.lie(func(w http.ResponseWriter, r *http.Request, d http.Handler) {
		if r.URL.Path == "/api/me/link" && r.Method == http.MethodGet {
			http.Error(w, "away", http.StatusServiceUnavailable)
			return
		}
		d.ServeHTTP(w, r)
	})
	restartDen(t, l.h2, l.bob, l.den2)
	before := linkRowOf(t, l.h1, l.bob1)
	if _, err := l.bob.SetDenLink(context.Background(), l.den1, true); err == nil {
		t.Fatal("turned on with another den's row unread")
	}
	if got := linkRowOf(t, l.h1, l.bob1); got.Revision != before.Revision || got.Linked {
		t.Errorf("the row was written: %+v", got)
	}
	if got := statusAt(l.bob, l.den1).Link; got != "off" {
		t.Errorf("the den shows %q", got)
	}
	// Once the other den's row reads, the switch links the den.
	l.h2.lie(nil)
	restartDen(t, l.h2, l.bob, l.den2)
	soon(t, "the other den's row read", func() bool {
		_, err := l.bob.SetDenLink(context.Background(), l.den1, true)
		return err == nil
	})
	if !provenAt(t, l.h1, l.bob1) || statusAt(l.bob, l.den1).Link != "on" {
		t.Error("the switch didn't link the den")
	}
}

// A den turned off in the settings is one write there, which shows no
// proof, and the other den is untouched; a reader counts one person no
// more.
func TestADenTurnedOffInTheSettings(t *testing.T) {
	l := twoDens(t, true)
	before1, before2 := linkRowOf(t, l.h1, l.bob1), linkRowOf(t, l.h2, l.bob2)
	writes1, writes2 := linkWrites(l.h1), linkWrites(l.h2)
	state, err := l.bob.SetDenLink(context.Background(), l.den2, false)
	if err != nil || state != "off" {
		t.Fatalf("turned off: %q %v", state, err)
	}
	after2 := linkRowOf(t, l.h2, l.bob2)
	if after2.Linked || after2.Proof != nil || after2.Revision != before2.Revision+1 {
		t.Errorf("the row turned off: %+v, from revision %d", after2, before2.Revision)
	}
	soon(t, "Alice counting no one", func() bool { return len(l.alice.People()) == 0 })
	time.Sleep(300 * time.Millisecond)
	if got := linkRowOf(t, l.h1, l.bob1); got.Revision != before1.Revision || writes1.Load() != 0 {
		t.Errorf("the other den was written: %d writes, revision %d from %d", writes1.Load(), got.Revision, before1.Revision)
	}
	if writes2.Load() != 1 {
		t.Errorf("%d writes at the den turned off", writes2.Load())
	}
	// Turned on again, the proof is back.
	if state, err := l.bob.SetDenLink(context.Background(), l.den2, true); err != nil || state != "on" {
		t.Fatalf("turned on: %q %v", state, err)
	}
	soon(t, "Alice counting Bob again", l.onePerson)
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

// Reset link with a den away writes the new key at the den connected, one
// count up, and misses the other, which the pass heals as it connects.
func TestResetLinkWithADenAway(t *testing.T) {
	l := twoDens(t, true)
	old := linkRowOf(t, l.h1, l.bob1).Proof.Key
	down := takeDown(t, l.h2, l.bob, l.den2)
	reset, err := l.bob.ResetLink(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if !slices.Equal(reset.Reached, []string{l.den1}) || len(reset.Cleared) != 0 || !slices.Equal(reset.Missed, []string{l.den2}) {
		t.Fatalf("reset: %+v", reset)
	}
	r1 := linkRowOf(t, l.h1, l.bob1)
	if bytes.Equal(r1.Proof.Key, old) || r1.Count != 2 || !provenAt(t, l.h1, l.bob1) {
		t.Fatalf("the den reached: %+v", r1)
	}
	if l.onePerson() {
		// Alice's view may lag; it never counts two keys as one.
		soon(t, "Alice counting no one while the dens disagree", func() bool { return len(l.alice.People()) == 0 })
	}
	down.Store(false)
	soon(t, "the den away healed", func() bool {
		r2 := linkRowOf(t, l.h2, l.bob2)
		return r2.Proof != nil && bytes.Equal(r2.Proof.Key, r1.Proof.Key) && r2.Count == 2
	})
	if !provenAt(t, l.h2, l.bob2) {
		t.Error("the healed den's proof doesn't check")
	}
	soon(t, "Alice counting Bob again", l.onePerson)
}

// Start over everywhere with a den away starts over at the den connected
// and resets the link there; the den away waits, flagged, writes no
// link with the old seal, and once finished by its password takes the
// new key.
func TestStartOverEverywhereWithADenAway(t *testing.T) {
	l := twoDens(t, true)
	ctx := context.Background()
	down := takeDown(t, l.h2, l.bob, l.den2)
	out, err := l.bob.StartOverEverywhere(ctx, map[string]string{l.den1: "correct horse", l.den2: "correct horse"})
	if err != nil {
		t.Fatal(err)
	}
	if out.Seal == "" || len(out.Dens) != 2 {
		t.Fatalf("started over: %+v", out)
	}
	for _, d := range out.Dens {
		if want := d.DenID == l.den1; d.Done != want || (d.Error == "") != want {
			t.Errorf("den %s: %+v", d.DenID, d)
		}
	}
	if !slices.Equal(out.Reset.Reached, []string{l.den1}) || !slices.Equal(out.Reset.Missed, []string{l.den2}) {
		t.Errorf("the reset: %+v", out.Reset)
	}
	if !statusAt(l.bob, l.den2).StartOver || statusAt(l.bob, l.den1).StartOver {
		t.Fatal("the den away isn't the one flagged")
	}
	if !provenAt(t, l.h1, l.bob1) {
		t.Error("the den started over has no proof that checks")
	}
	left := linkRowOf(t, l.h1, l.bob1)
	if statusAt(l.bob, l.den2).Link != "" {
		t.Errorf("the flagged den shows %q", statusAt(l.bob, l.den2).Link)
	}
	// Back, the den waits for its password; the reset it missed clears the
	// old key's proof there, with the old seal signing nothing.
	down.Store(false)
	soon(t, "the flagged den connected", func() bool { return statusAt(l.bob, l.den2).State == denclient.StateConnected })
	soon(t, "the old proof cleared at the flagged den", func() bool {
		r := linkRowOf(t, l.h2, l.bob2)
		return r.Linked && r.Proof == nil && r.Count == left.Count
	})
	if err := l.bob.FinishStartOver(ctx, l.den2, "wrong horse"); !denproto.IsCode(err, denproto.CodeWrongPassword) {
		t.Fatalf("a wrong password: %v", err)
	}
	if err := l.bob.FinishStartOver(ctx, l.den2, "correct horse"); err != nil {
		t.Fatal(err)
	}
	if statusAt(l.bob, l.den2).StartOver {
		t.Error("still flagged once finished")
	}
	// The last den finished, the link is reset again: a key newer than the
	// one Start over everywhere left, at both.
	soon(t, "a newer key at both dens", func() bool {
		r1, r2 := linkRowOf(t, l.h1, l.bob1), linkRowOf(t, l.h2, l.bob2)
		return r1.Proof != nil && r2.Proof != nil && bytes.Equal(r1.Proof.Key, r2.Proof.Key) &&
			!bytes.Equal(r1.Proof.Key, left.Proof.Key) && r1.Count > left.Count && provenAt(t, l.h1, l.bob1) && provenAt(t, l.h2, l.bob2)
	})
	soon(t, "Alice counting Bob again", l.onePerson)
	// The seal shown is the one each den now checks.
	for _, d := range []string{l.den1, l.den2} {
		if shown, err := l.bob.ShowSeal(d); err != nil || shown != out.Seal {
			t.Errorf("den %s's seal isn't the one shown: %v", d, err)
		}
	}
}

// With no den started over, nothing changes.
func TestStartOverEverywhereWithNoneDone(t *testing.T) {
	l := twoDens(t, true)
	if _, err := l.bob.StartOverEverywhere(context.Background(), map[string]string{l.den1: "wrong horse"}); err == nil {
		t.Fatal("started over with no den done")
	}
	for _, d := range []string{l.den1, l.den2} {
		if statusAt(l.bob, d).StartOver {
			t.Errorf("den %s flagged", d)
		}
	}
}

// oneDen is First Den with Alice and Bob, Bob's install on a store it
// restarts on.
func oneDen(t *testing.T, on bool, setup ...func(*denclient.Manager)) (h *denHost, alice, bob *denclient.Manager, s store, stop func(), denID string, bobID int64) {
	t.Helper()
	h, alice, _, denID, _ = chatDen(t)
	invite, _, err := alice.CreateInvite(context.Background(), denID, denproto.InviteCreateRequest{})
	if err != nil {
		t.Fatal(err)
	}
	s = newStore(t)
	bob, stop = h.clientVia(t, s, noOwnDen, h.public.Listener.Addr().String(), setup...)
	join(t, bob, invite, "bobby")
	bobID = meAt(t, bob, denID)
	if on {
		answer(t, bob, true)
		soon(t, "Bob linked", func() bool { return provenAt(t, h, bobID) && statusAt(bob, denID).Link == "on" })
	}
	return h, alice, bob, s, stop, denID, bobID
}

// restartDen has a den's members connect again, which runs their pass.
func restartDen(t *testing.T, h *denHost, m *denclient.Manager, denID string) {
	t.Helper()
	h.restart()
	soon(t, "the member connected again", func() bool { return statusAt(m, denID).State == denclient.StateConnected })
}

// A den that drops the row: a device that remembered on writes it on
// again, one that remembered off writes it off, and one that remembered
// nothing takes the install's answer.
func TestADenThatDropsTheRow(t *testing.T) {
	h, _, bob, s, stop, denID, bobID := oneDen(t, true)
	drop := func() {
		if _, err := h.s.db.Exec(`DELETE FROM den_links WHERE member_id = ?`, bobID); err != nil {
			t.Fatal(err)
		}
	}
	drop()
	restartDen(t, h, bob, denID)
	soon(t, "remembered on, written again", func() bool { return provenAt(t, h, bobID) })

	if _, err := bob.SetDenLink(context.Background(), denID, false); err != nil {
		t.Fatal(err)
	}
	drop()
	restartDen(t, h, bob, denID)
	soon(t, "remembered off, written again", func() bool { r := linkRowOf(t, h, bobID); return r.Revision > 0 && !r.Linked })

	// Nothing remembered: the install's answer, on.
	stop()
	if _, err := s.db.Exec(`UPDATE joined_dens SET link = NULL`); err != nil {
		t.Fatal(err)
	}
	drop()
	bob, stop = h.clientFrom(t, s, noOwnDen)
	defer stop()
	soon(t, "nothing remembered, the install's answer taken", func() bool { return provenAt(t, h, bobID) })
}

// denRow is a member's row as the den's table holds it, every column.
type denRow struct {
	revision, linked, count            int64
	key, linkSig, idSig, maker, sealed []byte
}

func readDenRow(t *testing.T, h *denHost, member int64) denRow {
	t.Helper()
	var r denRow
	if err := h.s.db.QueryRow(`SELECT revision, linked, key_count, link_key, link_sig, id_sig, maker, sealed FROM den_links WHERE member_id = ?`, member).
		Scan(&r.revision, &r.linked, &r.count, &r.key, &r.linkSig, &r.idSig, &r.maker, &r.sealed); err != nil {
		t.Fatal(err)
	}
	return r
}

func writeDenRow(t *testing.T, h *denHost, member int64, r denRow) {
	t.Helper()
	if _, err := h.s.db.Exec(`UPDATE den_links SET revision = ?, linked = ?, key_count = ?, link_key = ?, link_sig = ?, id_sig = ?, maker = ?, sealed = ?
		WHERE member_id = ?`, r.revision, r.linked, r.count, r.key, r.linkSig, r.idSig, r.maker, r.sealed, member); err != nil {
		t.Fatal(err)
	}
}

// A den that replays an older row is no answer, and is written over.
func TestADenThatReplaysAnOlderRow(t *testing.T) {
	h, _, bob, _, _, denID, bobID := oneDen(t, true)
	ctx := context.Background()
	old := readDenRow(t, h, bobID)
	for _, on := range []bool{false, true} {
		if _, err := bob.SetDenLink(ctx, denID, on); err != nil {
			t.Fatal(err)
		}
	}
	newer := readDenRow(t, h, bobID)
	writeDenRow(t, h, bobID, old)
	restartDen(t, h, bob, denID)
	soon(t, "the replay written over", func() bool {
		r := readDenRow(t, h, bobID)
		return r.revision == old.revision+1 && provenAt(t, h, bobID)
	})
	if got := readDenRow(t, h, bobID); !bytes.Equal(got.key, newer.key) {
		t.Error("the key written over the replay isn't the install's")
	}
}

// An old copy served at a newer revision doesn't open, so it's no answer,
// and the device writes its own over it.
func TestAnOldCopyAtANewerRevision(t *testing.T) {
	h, _, bob, _, _, denID, bobID := oneDen(t, true)
	ctx := context.Background()
	old := readDenRow(t, h, bobID)
	for _, on := range []bool{false, true} {
		if _, err := bob.SetDenLink(ctx, denID, on); err != nil {
			t.Fatal(err)
		}
	}
	served := readDenRow(t, h, bobID)
	served.sealed = old.sealed
	writeDenRow(t, h, bobID, served)
	restartDen(t, h, bob, denID)
	soon(t, "the old copy written over", func() bool {
		r := readDenRow(t, h, bobID)
		return r.revision == served.revision+1 && !bytes.Equal(r.sealed, old.sealed)
	})
}

// A den that says on with no copy that opens is never taken as on: a
// device that remembered off writes off over it.
func TestOnWithNoCopyThatOpens(t *testing.T) {
	h, _, bob, _, _, denID, bobID := oneDen(t, true)
	if _, err := bob.SetDenLink(context.Background(), denID, false); err != nil {
		t.Fatal(err)
	}
	off := readDenRow(t, h, bobID)
	lie := denRow{revision: off.revision + 5, linked: 1, count: 9, key: denproto.Random(32), linkSig: denproto.Random(64),
		idSig: denproto.Random(64), maker: denproto.Random(64), sealed: denproto.Random(80)}
	writeDenRow(t, h, bobID, lie)
	restartDen(t, h, bob, denID)
	soon(t, "off written over the lie", func() bool {
		r := linkRowOf(t, h, bobID)
		return r.Revision == lie.revision+1 && !r.Linked
	})
	if statusAt(bob, denID).Link != "off" {
		t.Errorf("the den shows %q", statusAt(bob, denID).Link)
	}
}

// A den that takes an off and holds it back, showing the old proof to
// others, goes on linking the member until Reset link, after which the
// reader counts it no more.
func TestAStoredOffHeldBack(t *testing.T) {
	l := twoDens(t, true)
	// Second Den answers the off as written, and writes nothing.
	l.h2.lie(func(w http.ResponseWriter, r *http.Request, d http.Handler) {
		if r.URL.Path != "/api/me/link" {
			d.ServeHTTP(w, r)
			return
		}
		row := linkRowOf(t, l.h2, l.bob2)
		if r.Method == http.MethodPut {
			var req denproto.LinkWrite
			_ = json.NewDecoder(r.Body).Decode(&req)
			row = denproto.Link{Revision: req.Revision + 1, Linked: req.Linked}
		} else {
			row = denproto.Link{Revision: row.Revision + 1}
		}
		denproto.WriteJSON(w, http.StatusOK, row)
	})
	if state, err := l.bob.SetDenLink(context.Background(), l.den2, false); err != nil || state != "off" {
		t.Fatalf("turned off: %q %v", state, err)
	}
	if !l.onePerson() || !provenAt(t, l.h2, l.bob2) {
		t.Fatal("the den didn't hold the proof back")
	}
	reset, err := l.bob.ResetLink(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if !slices.Equal(reset.Reached, []string{l.den1}) {
		t.Errorf("reset: %+v", reset)
	}
	soon(t, "Alice counting no one", func() bool { return len(l.alice.People()) == 0 })
}

// The count goes round a circle: a key at the last count is reset to
// count 1, and a device still holding the key at the last count takes the
// reset's, writing nothing over it.
func TestTheCountWraps(t *testing.T) {
	last := int64(denproto.MaxLinkCount)
	h, _, bob, s, stop, denID, bobID := oneDen(t, false)
	ctx := context.Background()
	// Another device of Bob's left a count one short of the last.
	if _, err := h.s.db.Exec(`INSERT INTO den_links (member_id, revision, linked, key_count, updated_at) VALUES (?, 4, 1, ?, 0)`,
		bobID, last-1); err != nil {
		t.Fatal(err)
	}
	answer(t, bob, true)
	soon(t, "a first key at the last count", func() bool { return provenAt(t, h, bobID) && linkRowOf(t, h, bobID).Count == last })
	var held []byte
	if err := s.db.QueryRow(`SELECT link_key FROM vault WHERE id = 1`).Scan(&held); err != nil {
		t.Fatal(err)
	}
	reset, err := bob.ResetLink(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if !slices.Equal(reset.Reached, []string{denID}) {
		t.Fatalf("reset: %+v", reset)
	}
	after := linkRowOf(t, h, bobID)
	if after.Count != 1 || !provenAt(t, h, bobID) {
		t.Fatalf("the reset at the last count: %+v", after)
	}
	stop()
	if _, err := s.db.Exec(`UPDATE vault SET link_key = ? WHERE id = 1`, held); err != nil {
		t.Fatal(err)
	}
	bob, stop = h.clientFrom(t, s, noOwnDen)
	defer stop()
	soon(t, "the reset's key taken over the last count's", func() bool {
		var key []byte
		_ = s.db.QueryRow(`SELECT link_key FROM vault WHERE id = 1`).Scan(&key)
		return !bytes.Equal(key, held)
	})
	if got := linkRowOf(t, h, bobID); got.Revision != after.Revision {
		t.Errorf("the reset's row was written over: revision %d from %d", got.Revision, after.Revision)
	}
}

// insertCounts gives Bob's rows at two dens a clear count each, as another
// device of his left them, with no proof.
func insertCounts(t *testing.T, l *linkedDens, count1, count2 int64) {
	t.Helper()
	for _, row := range []struct {
		h      *denHost
		member int64
		count  int64
	}{{l.h1, l.bob1, count1}, {l.h2, l.bob2, count2}} {
		if _, err := row.h.s.db.Exec(`INSERT INTO den_links (member_id, revision, linked, key_count, updated_at) VALUES (?, 4, 1, ?, 0)`,
			row.member, row.count); err != nil {
			t.Fatal(err)
		}
	}
}

// A first key is one above the highest clear count on the rows, round the
// circle: a den showing the last count leaves it at 1, and stops nothing.
func TestAClearCountAtTheLastStopsNothing(t *testing.T) {
	l := twoDens(t, false)
	insertCounts(t, l, 5, denproto.MaxLinkCount)
	answer(t, l.bob, true)
	soon(t, "a first key at 1 at both dens", func() bool {
		r1, r2 := linkRowOf(t, l.h1, l.bob1), linkRowOf(t, l.h2, l.bob2)
		return provenAt(t, l.h1, l.bob1) && provenAt(t, l.h2, l.bob2) && r1.Count == 1 && r2.Count == 1
	})
}

// A count past the last is malformed, and counts for nothing toward a
// first key's.
func TestACountPastTheLastIsMalformed(t *testing.T) {
	l := twoDens(t, false)
	insertCounts(t, l, 5, denproto.MaxLinkCount+1)
	answer(t, l.bob, true)
	soon(t, "a first key one above the count that stands", func() bool {
		r1, r2 := linkRowOf(t, l.h1, l.bob1), linkRowOf(t, l.h2, l.bob2)
		return provenAt(t, l.h1, l.bob1) && provenAt(t, l.h2, l.bob2) && r1.Count == 6 && r2.Count == 6
	})
}

// Reset link counts no row's clear count, which a den alone sets: one at
// the ceiling leaves the reset one above the install's count.
func TestResetLinkReadsNoClearCount(t *testing.T) {
	h, _, bob, _, _, denID, bobID := oneDen(t, true)
	if _, err := h.s.db.Exec(`UPDATE den_links SET key_count = ? WHERE member_id = ?`, int64(denproto.MaxLinkCount), bobID); err != nil {
		t.Fatal(err)
	}
	reset, err := bob.ResetLink(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if !slices.Equal(reset.Reached, []string{denID}) {
		t.Errorf("reset: %+v", reset)
	}
	if r := linkRowOf(t, h, bobID); r.Count != 2 || !provenAt(t, h, bobID) {
		t.Errorf("the reset's row: %+v", r)
	}
}

// Start over everywhere shows the new seal and says so where the reset
// after it failed, rather than that no den was linked.
func TestStartOverEverywhereSaysWhereTheResetFailed(t *testing.T) {
	_, _, bob, s, _, denID, _ := oneDen(t, true)
	// The new key can't be kept.
	if _, err := s.db.Exec(`CREATE TRIGGER link_key_refused BEFORE UPDATE OF link_key ON vault BEGIN SELECT RAISE(ABORT, 'refused'); END`); err != nil {
		t.Fatal(err)
	}
	out, err := bob.StartOverEverywhere(context.Background(), map[string]string{denID: "correct horse"})
	if err != nil {
		t.Fatal(err)
	}
	if out.Seal == "" || out.ResetError == "" {
		t.Errorf("started over: seal %t, reset error %q", out.Seal != "", out.ResetError)
	}
}

// copyLinkKey gives one install another's link key, as two installs of a
// member's that took it from one den hold it.
func copyLinkKey(t *testing.T, from, to store) {
	t.Helper()
	ad := []byte("vault.link_key")
	var sealed []byte
	if err := from.db.QueryRow(`SELECT link_key FROM vault WHERE id = 1`).Scan(&sealed); err != nil || sealed == nil {
		t.Fatalf("the install's key: %v", err)
	}
	plain, err := from.v.Open(sealed, ad)
	if err != nil {
		t.Fatal(err)
	}
	if sealed, err = to.v.Seal(plain, ad); err != nil {
		t.Fatal(err)
	}
	if _, err := to.db.Exec(`UPDATE vault SET link_key = ? WHERE id = 1`, sealed); err != nil {
		t.Fatal(err)
	}
}

// A key another account in the den holds is refused, shows taken, and is
// tried once a connect.
func TestLinkTakenTriedOnceAConnect(t *testing.T) {
	h, alice, _, bobStore, _, denID, _ := oneDen(t, true)
	ctx := context.Background()
	// Bob's second account, on an install holding the same key.
	invite, _, err := alice.CreateInvite(ctx, denID, denproto.InviteCreateRequest{})
	if err != nil {
		t.Fatal(err)
	}
	s := newStore(t)
	other, stop := h.clientFrom(t, s, noOwnDen)
	join(t, other, invite, "bobtoo")
	stop()
	copyLinkKey(t, bobStore, s)
	writes := linkWrites(h)
	other, stop = h.clientFrom(t, s, noOwnDen)
	defer stop()
	waitFor(t, other, "the second account connected", connected)
	answer(t, other, true)
	soon(t, "the key refused as taken", func() bool { return statusAt(other, denID).Link == "taken" })
	// Another look in the same connection writes nothing more.
	seal, err := other.ShowSeal(denID)
	if err != nil {
		t.Fatal(err)
	}
	if err := other.TypeSeal(ctx, denID, seal); err != nil {
		t.Fatal(err)
	}
	time.Sleep(500 * time.Millisecond)
	if writes.Load() != 1 {
		t.Fatalf("%d writes in one connection", writes.Load())
	}
	restartDen(t, h, other, denID)
	soon(t, "tried again on a new connection", func() bool { return writes.Load() == 2 })
	if statusAt(other, denID).Link != "taken" {
		t.Errorf("the den shows %q", statusAt(other, denID).Link)
	}
	// A taken den can still be turned off, and Reset link leaves it alone.
	if state, err := other.SetDenLink(ctx, denID, false); err != nil || state != "off" {
		t.Fatalf("turned off: %q %v", state, err)
	}
	otherID := meAt(t, other, denID)
	off := linkRowOf(t, h, otherID)
	reset, err := other.ResetLink(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if len(reset.Reached)+len(reset.Cleared)+len(reset.Missed) != 0 {
		t.Errorf("the reset wrote the den turned off: %+v", reset)
	}
	if got := linkRowOf(t, h, otherID); got.Revision != off.Revision || got.Linked {
		t.Errorf("the den turned off was written: %+v", got)
	}
}

// A den that keeps serving an old row is written once a connect.
func TestAnOldRowServedIsWrittenOnceAConnect(t *testing.T) {
	h, _, bob, _, _, denID, bobID := oneDen(t, false)
	ctx := context.Background()
	var writes atomic.Int64
	h.lie(func(w http.ResponseWriter, r *http.Request, d http.Handler) {
		if r.URL.Path == "/api/me/link" {
			if r.Method == http.MethodGet {
				denproto.WriteJSON(w, http.StatusOK, denproto.Link{})
				return
			}
			writes.Add(1)
		}
		d.ServeHTTP(w, r)
	})
	answer(t, bob, true)
	soon(t, "the first write", func() bool { return writes.Load() == 1 && provenAt(t, h, bobID) })
	seal, err := bob.ShowSeal(denID)
	if err != nil {
		t.Fatal(err)
	}
	if err := bob.TypeSeal(ctx, denID, seal); err != nil {
		t.Fatal(err)
	}
	time.Sleep(500 * time.Millisecond)
	if writes.Load() != 1 {
		t.Fatalf("%d writes in one connection", writes.Load())
	}
}

// An install with no answer, as one an earlier release kept, reads and
// writes no den's row, and shows nothing of a link.
func TestNoAnswerReadsNothing(t *testing.T) {
	h, _, bob, _, _, denID, _ := oneDen(t, false)
	var reads atomic.Int64
	h.lie(func(w http.ResponseWriter, r *http.Request, d http.Handler) {
		if r.URL.Path == "/api/me/link" {
			reads.Add(1)
		}
		d.ServeHTTP(w, r)
	})
	restartDen(t, h, bob, denID)
	time.Sleep(500 * time.Millisecond)
	if reads.Load() != 0 {
		t.Errorf("%d requests for the row with no answer", reads.Load())
	}
	if got := statusAt(bob, denID).Link; got != "" {
		t.Errorf("the den shows %q with no answer", got)
	}
}

// newDenFor starts a den of its own owner's, which m joins as bob with
// the join's box as given; m reaches it at example.com at its own port.
func newDenFor(t *testing.T, m *denclient.Manager, name string, link *bool) (*denHost, string) {
	t.Helper()
	ctx := context.Background()
	h := startDen(t, newStore(t), time.Hour)
	h.d.RelaxLimits()
	_, port, _ := net.SplitHostPort(h.public.Listener.Addr().String())
	code, err := h.d.Create(ctx, name, "https://example.com:"+port)
	if err != nil {
		t.Fatal(err)
	}
	owner := h.client(t, h.own())
	var joined denclient.Status
	for range 100 {
		joined, err = status(owner.JoinOwn(ctx, code, denclient.JoinRequest{Username: "owner", DisplayName: "Owner", Password: "correct horse"}))
		if err != denclient.ErrNotStarted {
			break
		}
		time.Sleep(10 * time.Millisecond)
	}
	if err != nil {
		t.Fatal(err)
	}
	invite, _, err := owner.CreateInvite(ctx, joined.DenID, denproto.InviteCreateRequest{})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := m.Join(ctx, invite, denclient.JoinRequest{Username: "bob", DisplayName: "Bob", Password: "correct horse", Link: link}); err != nil {
		t.Fatal(err)
	}
	return h, joined.DenID
}

// An install that answered off keeps every den apart; joining as someone
// new, a ticked box links that den, an unticked one keeps it apart, and
// none takes the install's answer.
func TestTheJoinsBoxDecidesItsDen(t *testing.T) {
	h, _, bob, _, _, denID, bobID := oneDen(t, false)
	answer(t, bob, false)
	soon(t, "the first den kept apart", func() bool {
		r := linkRowOf(t, h, bobID)
		return r.Revision > 0 && !r.Linked && statusAt(bob, denID).Link == "off"
	})
	on, off := true, false
	for _, c := range []struct {
		name   string
		link   *bool
		linked bool
	}{{"Ticked Den", &on, true}, {"Unticked Den", &off, false}, {"Boxless Den", nil, false}} {
		h2, den2 := newDenFor(t, bob, c.name, c.link)
		bob2 := meAt(t, bob, den2)
		soon(t, c.name+" decided", func() bool {
			r := linkRowOf(t, h2, bob2)
			if c.linked {
				return provenAt(t, h2, bob2) && statusAt(bob, den2).Link == "on"
			}
			return r.Revision > 0 && !r.Linked && statusAt(bob, den2).Link == "off"
		})
	}
	if r := linkRowOf(t, h, bobID); r.Linked {
		t.Error("a den joined linked turned the first den on")
	}
}

// An install restored from a backup made before a reset takes the den's
// copy at the higher count, writing nothing over it, and takes a den
// turned off since as off.
func TestARestoredInstallTakesTheDensKey(t *testing.T) {
	l := twoDens(t, true)
	ctx := context.Background()
	db := l.bobStore.db
	var backupKey []byte
	if err := db.QueryRow(`SELECT link_key FROM vault WHERE id = 1`).Scan(&backupKey); err != nil {
		t.Fatal(err)
	}
	backup := map[string][]byte{}
	rows, err := db.Query(`SELECT den_id, link FROM joined_dens`)
	if err != nil {
		t.Fatal(err)
	}
	for rows.Next() {
		var id, link []byte
		if err := rows.Scan(&id, &link); err != nil {
			t.Fatal(err)
		}
		backup[string(id)] = link
	}
	rows.Close()
	if _, err := l.bob.ResetLink(ctx); err != nil {
		t.Fatal(err)
	}
	if _, err := l.bob.SetDenLink(ctx, l.den2, false); err != nil {
		t.Fatal(err)
	}
	r1 := linkRowOf(t, l.h1, l.bob1)
	if r1.Count != 2 {
		t.Fatalf("the reset's count: %d", r1.Count)
	}

	l.stopBob()
	if _, err := db.Exec(`UPDATE vault SET link_key = ? WHERE id = 1`, backupKey); err != nil {
		t.Fatal(err)
	}
	for id, link := range backup {
		if _, err := db.Exec(`UPDATE joined_dens SET link = ? WHERE den_id = ?`, link, []byte(id)); err != nil {
			t.Fatal(err)
		}
	}
	bob, stop := l.h1.clientFrom(t, l.bobStore, noOwnDen)
	defer stop()
	soon(t, "the den's key taken", func() bool {
		var key []byte
		_ = db.QueryRow(`SELECT link_key FROM vault WHERE id = 1`).Scan(&key)
		return !bytes.Equal(key, backupKey)
	})
	soon(t, "the den turned off taken as off", func() bool { return statusAt(bob, l.den2).Link == "off" })
	if got := linkRowOf(t, l.h1, l.bob1); got.Revision != r1.Revision {
		t.Errorf("the den reached by the reset was written over: revision %d from %d", got.Revision, r1.Revision)
	}
	// The install holds the reset's key: turned on, Second Den gets it.
	if _, err := bob.SetDenLink(ctx, l.den2, true); err != nil {
		t.Fatal(err)
	}
	if r2 := linkRowOf(t, l.h2, l.bob2); r2.Proof == nil || !bytes.Equal(r2.Proof.Key, r1.Proof.Key) || r2.Count != 2 {
		t.Errorf("Second Den turned on with another key: %+v", r2)
	}
}

// A v1.18 kept state, which dropped its members' links, has the first
// socket after the update ask for the list of members whole, once; the
// next asks for the changes alone.
func TestAV118KeptStateAsksForTheMembersWhole(t *testing.T) {
	h, owner, _, denID, _ := chatDen(t)
	s := newCachedStore(t)
	_, stop := cachedMember(t, h, owner, denID, s)
	stop()
	id, err := denproto.ParseBytes(denID, denproto.IDSize)
	if err != nil {
		t.Fatal(err)
	}
	state, err := s.cache.State(id)
	if err != nil || state == nil {
		t.Fatalf("the kept state: %v", err)
	}
	var kept map[string]json.RawMessage
	if err := json.Unmarshal(state, &kept); err != nil {
		t.Fatal(err)
	}
	if string(kept["links_kept"]) != "true" {
		t.Fatalf("this build's kept state says nothing of links: %s", kept["links_kept"])
	}
	delete(kept, "links_kept")
	if state, err = json.Marshal(kept); err != nil {
		t.Fatal(err)
	}
	if err := s.cache.SaveState(id, state); err != nil {
		t.Fatal(err)
	}
	lastUpgrade := func() string {
		h.upgradeMu.Lock()
		defer h.upgradeMu.Unlock()
		return h.upgrades[len(h.upgrades)-1]
	}
	_, stop = restartMember(t, h, s, func() {})
	if got := lastUpgrade(); got != "" {
		t.Fatalf("the first socket after the update named the kept list: %q", got)
	}
	_, stop = restartMember(t, h, s, stop)
	defer stop()
	if lastUpgrade() == "" {
		t.Error("the socket after asked for the list whole again")
	}
}

// A den's own Start over clears the proof there; the pass the new seal
// wakes writes the key again under the new identity, on the same
// connection, which already wrote that key under the old one.
func TestADensOwnStartOverIsLinkedAgain(t *testing.T) {
	h, _, bob, _, _, denID, bobID := oneDen(t, true)
	before := linkRowOf(t, h, bobID)
	if _, err := bob.StartOver(context.Background(), denID, "correct horse"); err != nil {
		t.Fatal(err)
	}
	soon(t, "the key written again under the new identity", func() bool {
		r := linkRowOf(t, h, bobID)
		return r.Revision > before.Revision && r.Proof != nil && bytes.Equal(r.Proof.Key, before.Proof.Key) && provenAt(t, h, bobID)
	})
}

// A den Reset link missed, where this device holds no DM recovery key, is
// cleared as it connects: the old key's proof goes and the switch stays on.
func TestAMissedDenWithNoSealIsClearedAsItConnects(t *testing.T) {
	l := twoDens(t, true)
	ctx := context.Background()
	l.stopBob()
	den2, err := denproto.ParseBytes(l.den2, denproto.IDSize)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := l.bobStore.db.Exec(`UPDATE joined_dens SET dm_seal = NULL WHERE den_id = ?`, []byte(den2)); err != nil {
		t.Fatal(err)
	}
	var stop func()
	l.bob, stop = l.h1.clientFrom(t, l.bobStore, noOwnDen)
	defer stop()
	soon(t, "both dens connected", func() bool {
		return statusAt(l.bob, l.den1).State == denclient.StateConnected && statusAt(l.bob, l.den2).State == denclient.StateConnected
	})
	down := takeDown(t, l.h2, l.bob, l.den2)
	reset, err := l.bob.ResetLink(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if !slices.Equal(reset.Missed, []string{l.den2}) {
		t.Fatalf("reset: %+v", reset)
	}
	down.Store(false)
	soon(t, "the old proof cleared as the den connects", func() bool {
		r := linkRowOf(t, l.h2, l.bob2)
		return r.Linked && r.Proof == nil && r.Count == 2
	})
	if got := statusAt(l.bob, l.den2).Link; got != "key" {
		t.Errorf("the den with no seal shows %q", got)
	}
	// Given its seal, the den takes the new key with its proof.
	seal, err := l.bob.ShowSeal(l.den1)
	if err != nil {
		t.Fatal(err)
	}
	if err := l.bob.TypeSeal(ctx, l.den2, seal); err != nil {
		t.Fatal(err)
	}
	r1 := linkRowOf(t, l.h1, l.bob1)
	soon(t, "the new key proved at the den once its seal is typed", func() bool {
		r2 := linkRowOf(t, l.h2, l.bob2)
		return r2.Proof != nil && bytes.Equal(r2.Proof.Key, r1.Proof.Key) && provenAt(t, l.h2, l.bob2)
	})
}

// A den Reset link cleared for want of its DM recovery key owes nothing
// more: its switch stays on, so the pass writes the new key with its proof
// once the seal is typed.
func TestAClearedDenTakesTheKeyOnceItsSealIsTyped(t *testing.T) {
	l := twoDens(t, true)
	ctx := context.Background()
	l.stopBob()
	den2, err := denproto.ParseBytes(l.den2, denproto.IDSize)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := l.bobStore.db.Exec(`UPDATE joined_dens SET dm_seal = NULL WHERE den_id = ?`, []byte(den2)); err != nil {
		t.Fatal(err)
	}
	var stop func()
	l.bob, stop = l.h1.clientFrom(t, l.bobStore, noOwnDen)
	defer stop()
	soon(t, "both dens connected", func() bool {
		return statusAt(l.bob, l.den1).State == denclient.StateConnected && statusAt(l.bob, l.den2).State == denclient.StateConnected
	})
	reset, err := l.bob.ResetLink(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if !slices.Equal(reset.Reached, []string{l.den1}) || !slices.Equal(reset.Cleared, []string{l.den2}) {
		t.Fatalf("reset: %+v", reset)
	}
	if r := linkRowOf(t, l.h2, l.bob2); !r.Linked || r.Proof != nil || r.Count != 2 {
		t.Fatalf("the cleared row: %+v", r)
	}
	seal, err := l.bob.ShowSeal(l.den1)
	if err != nil {
		t.Fatal(err)
	}
	if err := l.bob.TypeSeal(ctx, l.den2, seal); err != nil {
		t.Fatal(err)
	}
	r1 := linkRowOf(t, l.h1, l.bob1)
	soon(t, "the new key proved at the cleared den", func() bool {
		r2 := linkRowOf(t, l.h2, l.bob2)
		return r2.Proof != nil && bytes.Equal(r2.Proof.Key, r1.Proof.Key) && provenAt(t, l.h2, l.bob2)
	})
	soon(t, "Alice counting Bob again", l.onePerson)
}

// An off the den refuses for its rate limit is tried again on the same
// connection, after the pass's wait, rather than kept as its one write.
func TestARateLimitedWriteIsTriedAgain(t *testing.T) {
	h, _, bob, _, _, _, bobID := oneDen(t, false, func(m *denclient.Manager) { m.LinkRetry = 300 * time.Millisecond })
	// Another device of Bob's left the row on.
	if _, err := h.s.db.Exec(`INSERT INTO den_links (member_id, revision, linked, key_count, updated_at) VALUES (?, 3, 1, 1, 0)`, bobID); err != nil {
		t.Fatal(err)
	}
	var puts atomic.Int64
	h.lie(func(w http.ResponseWriter, r *http.Request, d http.Handler) {
		if r.URL.Path == "/api/me/link" && r.Method == http.MethodPut && puts.Add(1) == 1 {
			denproto.WriteError(w, denproto.Errorf(http.StatusTooManyRequests, denproto.CodeRateLimited, "slow down"))
			return
		}
		d.ServeHTTP(w, r)
	})
	answer(t, bob, false)
	soon(t, "the off written once the limit passed", func() bool {
		r := linkRowOf(t, h, bobID)
		return r.Revision > 3 && !r.Linked
	})
	if puts.Load() != 2 {
		t.Errorf("%d writes", puts.Load())
	}
}

// stripLinksKept takes the marker out of a den's kept state, as a v1.18
// cache holds it.
func stripLinksKept(t *testing.T, s store, denID string) {
	t.Helper()
	id, err := denproto.ParseBytes(denID, denproto.IDSize)
	if err != nil {
		t.Fatal(err)
	}
	state, err := s.cache.State(id)
	if err != nil || state == nil {
		t.Fatalf("the kept state: %v", err)
	}
	var kept map[string]json.RawMessage
	if err := json.Unmarshal(state, &kept); err != nil {
		t.Fatal(err)
	}
	delete(kept, "links_kept")
	if state, err = json.Marshal(kept); err != nil {
		t.Fatal(err)
	}
	if err := s.cache.SaveState(id, state); err != nil {
		t.Fatal(err)
	}
}

// Where the members' save fails, no state saved after it says their links
// are kept, so the next start still asks for the list whole.
func TestAFailedMembersSaveLeavesTheListToAskForWhole(t *testing.T) {
	h, owner, _, denID, channelID := chatDen(t)
	s := newCachedStore(t)
	_, stop := cachedMember(t, h, owner, denID, s)
	stop()
	stripLinksKept(t, s, denID)
	db, err := database.Open(filepath.Join(s.cacheDir, "cache.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if _, err := db.Exec(`CREATE TRIGGER members_refused BEFORE UPDATE OF members ON dens BEGIN SELECT RAISE(ABORT, 'refused'); END`); err != nil {
		t.Fatal(err)
	}
	member, stop := h.clientFrom(t, s, noOwnDen)
	waitFor(t, member, "the member connected", connected)
	// A change to the state alone, after the members' save failed.
	send(t, owner, denID, channelID, "after the members' save failed")
	waitFor(t, member, "the message marked unread", func(s denclient.Status) bool { return s.Unread > 0 })
	stop()
	if _, err := db.Exec(`DROP TRIGGER members_refused`); err != nil {
		t.Fatal(err)
	}
	h.upgradeMu.Lock()
	n := len(h.upgrades)
	h.upgradeMu.Unlock()
	member, stop = h.clientFrom(t, s, noOwnDen)
	defer stop()
	waitFor(t, member, "the member connected again", connected)
	h.upgradeMu.Lock()
	first := h.upgrades[n]
	h.upgradeMu.Unlock()
	if first != "" {
		t.Errorf("the socket named a kept list the links may be missing from: %q", first)
	}
}

// slowReads holds a den's answer to a read of the member's row a moment,
// so another den's is read first.
func slowReads(h *denHost) {
	h.lie(func(w http.ResponseWriter, r *http.Request, d http.Handler) {
		if r.URL.Path == "/api/me/link" && r.Method == http.MethodGet {
			time.Sleep(500 * time.Millisecond)
		}
		d.ServeHTTP(w, r)
	})
}

// A copy that opens at a den not read yet is the member's key: an install
// that holds none takes it, and makes none over it, whichever den is read
// first, and when the settings' switch turns on another den first.
func TestACopyThatOpensIsTakenNotMadeOver(t *testing.T) {
	l := twoDens(t, true)
	ctx := context.Background()
	key := linkRowOf(t, l.h2, l.bob2).Proof.Key
	forget := func() {
		t.Helper()
		l.stopBob()
		for _, q := range []string{`UPDATE vault SET link_key = NULL WHERE id = 1`, `UPDATE joined_dens SET link = NULL`} {
			if _, err := l.bobStore.db.Exec(q); err != nil {
				t.Fatal(err)
			}
		}
		if _, err := l.h1.s.db.Exec(`DELETE FROM den_links WHERE member_id = ?`, l.bob1); err != nil {
			t.Fatal(err)
		}
	}
	for _, first := range []*denHost{l.h1, l.h2} {
		forget()
		other := l.h2
		if first == l.h2 {
			other = l.h1
		}
		slowReads(other)
		l.bob, l.stopBob = l.h1.clientFrom(t, l.bobStore, noOwnDen)
		soon(t, "First Den given the copy's key", func() bool {
			r := linkRowOf(t, l.h1, l.bob1)
			return r.Proof != nil && bytes.Equal(r.Proof.Key, key)
		})
		other.lie(nil)
	}
	// The switch, with Second Den's row not read yet.
	if _, err := l.bob.SetDenLink(ctx, l.den1, false); err != nil {
		t.Fatal(err)
	}
	l.stopBob()
	if _, err := l.bobStore.db.Exec(`UPDATE vault SET link_key = NULL WHERE id = 1`); err != nil {
		t.Fatal(err)
	}
	den2, err := denproto.ParseBytes(l.den2, denproto.IDSize)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := l.bobStore.db.Exec(`UPDATE joined_dens SET link = NULL WHERE den_id = ?`, []byte(den2)); err != nil {
		t.Fatal(err)
	}
	l.h2.lie(func(w http.ResponseWriter, r *http.Request, d http.Handler) {
		if r.URL.Path == "/api/me/link" && r.Method == http.MethodGet {
			http.Error(w, "away", http.StatusServiceUnavailable)
			return
		}
		d.ServeHTTP(w, r)
	})
	l.bob, l.stopBob = l.h1.clientFrom(t, l.bobStore, noOwnDen)
	soon(t, "both dens connected", func() bool {
		return statusAt(l.bob, l.den1).Link == "off" && statusAt(l.bob, l.den2).State == denclient.StateConnected
	})
	l.h2.lie(nil)
	if state, err := l.bob.SetDenLink(ctx, l.den1, true); err != nil || state != "on" {
		t.Fatalf("turned on: %q %v", state, err)
	}
	for _, h := range []*denHost{l.h1, l.h2} {
		member := l.bob1
		if h == l.h2 {
			member = l.bob2
		}
		if r := linkRowOf(t, h, member); r.Proof == nil || !bytes.Equal(r.Proof.Key, key) {
			t.Errorf("a key was made over the copy that opened: %+v", r)
		}
	}
}

// dropSeal restarts an install's client with no DM seal at a den, as one
// that signed in by a recovery code holds none, and returns the seal it
// held, to type later.
func dropSeal(t *testing.T, h *denHost, m *denclient.Manager, s store, stop func(), denID string) (*denclient.Manager, func(), string) {
	t.Helper()
	seal, err := m.ShowSeal(denID)
	if err != nil {
		t.Fatal(err)
	}
	stop()
	id, err := denproto.ParseBytes(denID, denproto.IDSize)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.db.Exec(`UPDATE joined_dens SET dm_seal = NULL WHERE den_id = ?`, []byte(id)); err != nil {
		t.Fatal(err)
	}
	m, stop = h.clientFrom(t, s, noOwnDen)
	soon(t, "the client back with no seal", func() bool {
		st := statusAt(m, denID)
		return st.State == denclient.StateConnected && !st.Seal
	})
	return m, stop, seal
}

// A device with no DM recovery key that remembers a den off leaves another
// device's newer on alone, across its reconnect, and says it needs the
// key; once the key is typed, the copy opens and it reads on.
func TestAKeylessDeviceLeavesAnotherDevicesOnAlone(t *testing.T) {
	h, _, desk, _, _, denID, bobID := oneDen(t, false)
	ctx := context.Background()
	s := newStore(t)
	laptop, stop := h.clientFrom(t, s, noOwnDen)
	signInApproved(t, laptop, desk, denID, denclient.SignInRequest{Den: "https://example.com", Username: "bobby", Password: "correct horse"}, true)
	laptop, stop, seal := dropSeal(t, h, laptop, s, stop, denID)
	defer func() { stop() }()
	answer(t, laptop, false)
	soon(t, "the laptop's off written", func() bool { r := linkRowOf(t, h, bobID); return r.Revision > 0 && !r.Linked })
	answer(t, desk, true)
	soon(t, "the desk read the den off", func() bool { return statusAt(desk, denID).Link == "off" })
	if state, err := desk.SetDenLink(ctx, denID, true); err != nil || state != "on" {
		t.Fatalf("the desk turned the den on: %q %v", state, err)
	}
	on := linkRowOf(t, h, bobID)
	soon(t, "the laptop says it needs the key", func() bool { return statusAt(laptop, denID).Link == "key" })
	time.Sleep(500 * time.Millisecond)
	if got := linkRowOf(t, h, bobID); got.Revision != on.Revision {
		t.Fatalf("the keyless device wrote over the other's on: %+v", got)
	}
	restartDen(t, h, laptop, denID)
	time.Sleep(500 * time.Millisecond)
	if got := linkRowOf(t, h, bobID); got.Revision != on.Revision {
		t.Fatalf("the keyless device wrote over the other's on as it reconnected: %+v", got)
	}
	if err := laptop.TypeSeal(ctx, denID, seal); err != nil {
		t.Fatal(err)
	}
	soon(t, "the laptop reads the den on", func() bool { return statusAt(laptop, denID).Link == "on" })
	if got := linkRowOf(t, h, bobID); got.Revision != on.Revision {
		t.Errorf("the row was written once the key was typed: %+v", got)
	}
}

// A den that serves a keyless device remembering off an on row at a newer
// revision, with nothing that opens, gets no write; once the key is typed,
// the copy doesn't open and off is written.
func TestAKeylessDeviceLeavesAGarbageOnAlone(t *testing.T) {
	h, _, bob, s, stop, denID, bobID := oneDen(t, false)
	bob, stop, seal := dropSeal(t, h, bob, s, stop, denID)
	defer func() { stop() }()
	answer(t, bob, false)
	soon(t, "the off written", func() bool { r := linkRowOf(t, h, bobID); return r.Revision > 0 && !r.Linked })
	off := readDenRow(t, h, bobID)
	lie := denRow{revision: off.revision + 5, linked: 1, count: 9, key: denproto.Random(32), linkSig: denproto.Random(64),
		idSig: denproto.Random(64), maker: denproto.Random(64), sealed: denproto.Random(80)}
	writeDenRow(t, h, bobID, lie)
	restartDen(t, h, bob, denID)
	time.Sleep(500 * time.Millisecond)
	if got := linkRowOf(t, h, bobID); got.Revision != lie.revision {
		t.Fatalf("the keyless device wrote over the den's on: %+v", got)
	}
	if got := statusAt(bob, denID).Link; got != "key" {
		t.Errorf("the den shows %q", got)
	}
	if err := bob.TypeSeal(context.Background(), denID, seal); err != nil {
		t.Fatal(err)
	}
	soon(t, "off written once the key is typed", func() bool {
		r := linkRowOf(t, h, bobID)
		return r.Revision == lie.revision+1 && !r.Linked
	})
}

// A second device of the member's, beside a reset made on a device with no
// seal at a den, writes the new key there with its proof; the first,
// owing that den a reset, finds its own key there and leaves it, through
// its reconnects.
func TestASecondDevicesProofOfTheNewKeyStays(t *testing.T) {
	l := twoDens(t, true)
	ctx := context.Background()
	// The desk, a second device of Bob's at both dens, with their seals.
	desk, stopDesk := l.h1.clientFrom(t, newStore(t), noOwnDen)
	defer stopDesk()
	for _, den := range []string{l.den1, l.den2} {
		signInApproved(t, desk, l.bob, den, denclient.SignInRequest{Den: statusAt(l.bob, den).URL, Username: "bob", Password: "correct horse"}, true)
	}
	answer(t, desk, true)
	soon(t, "the desk linked at both", func() bool {
		return statusAt(desk, l.den1).Link == "on" && statusAt(desk, l.den2).Link == "on"
	})
	// The phone holds no seal at First Den, and resets while it's away.
	l.bob, l.stopBob, _ = dropSeal(t, l.h1, l.bob, l.bobStore, l.stopBob, l.den1)
	down := takeDown(t, l.h1, l.bob, l.den1)
	reset, err := l.bob.ResetLink(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if !slices.Equal(reset.Reached, []string{l.den2}) || !slices.Equal(reset.Missed, []string{l.den1}) {
		t.Fatalf("reset: %+v", reset)
	}
	l.stopBob()
	key := linkRowOf(t, l.h2, l.bob2).Proof.Key
	down.Store(false)
	soon(t, "the desk wrote the new key at First Den", func() bool {
		r := linkRowOf(t, l.h1, l.bob1)
		return r.Proof != nil && bytes.Equal(r.Proof.Key, key) && provenAt(t, l.h1, l.bob1)
	})
	at := linkRowOf(t, l.h1, l.bob1)
	l.bob, l.stopBob = l.h1.clientFrom(t, l.bobStore, noOwnDen)
	soon(t, "the phone back at First Den", func() bool { return statusAt(l.bob, l.den1).State == denclient.StateConnected })
	time.Sleep(500 * time.Millisecond)
	if got := linkRowOf(t, l.h1, l.bob1); got.Revision != at.Revision {
		t.Fatalf("the phone wrote over the desk's proof of the new key: %+v", got)
	}
	restartDen(t, l.h1, l.bob, l.den1)
	time.Sleep(500 * time.Millisecond)
	if got := linkRowOf(t, l.h1, l.bob1); got.Revision != at.Revision {
		t.Fatalf("the phone wrote over the desk's proof as it reconnected: %+v", got)
	}
}

// A reset a den missed is kept on the device: a client stopped between the
// reset and the den's return clears the old key's proof there as it
// starts.
func TestAResetOwedOutlastsARestart(t *testing.T) {
	h, _, bob, s, stop, denID, bobID := oneDen(t, true)
	ctx := context.Background()
	bob, stop, _ = dropSeal(t, h, bob, s, stop, denID)
	down := takeDown(t, h, bob, denID)
	reset, err := bob.ResetLink(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if !slices.Equal(reset.Missed, []string{denID}) {
		t.Fatalf("reset: %+v", reset)
	}
	stop()
	down.Store(false)
	bob, stop = h.clientFrom(t, s, noOwnDen)
	defer stop()
	soon(t, "the old proof cleared as the client starts", func() bool {
		r := linkRowOf(t, h, bobID)
		return r.Linked && r.Proof == nil && r.Count == 2
	})
}

// A den's own Reset key at the last den Start over everywhere left
// waiting finishes it, and resets the link once more.
func TestADensOwnStartOverFinishesTheLastWaitingDen(t *testing.T) {
	l := twoDens(t, true)
	ctx := context.Background()
	down := takeDown(t, l.h2, l.bob, l.den2)
	if _, err := l.bob.StartOverEverywhere(ctx, map[string]string{l.den1: "correct horse", l.den2: "correct horse"}); err != nil {
		t.Fatal(err)
	}
	left := linkRowOf(t, l.h1, l.bob1)
	down.Store(false)
	soon(t, "the waiting den connected", func() bool { return statusAt(l.bob, l.den2).State == denclient.StateConnected })
	if _, err := l.bob.StartOver(ctx, l.den2, "correct horse"); err != nil {
		t.Fatal(err)
	}
	if statusAt(l.bob, l.den2).StartOver {
		t.Error("still waiting once started over")
	}
	soon(t, "a newer key at both dens", func() bool {
		r1, r2 := linkRowOf(t, l.h1, l.bob1), linkRowOf(t, l.h2, l.bob2)
		return r1.Proof != nil && r2.Proof != nil && bytes.Equal(r1.Proof.Key, r2.Proof.Key) &&
			!bytes.Equal(r1.Proof.Key, left.Proof.Key) && provenAt(t, l.h1, l.bob1) && provenAt(t, l.h2, l.bob2)
	})
}

// setLinkKey gives an install a link key and its count, as the vault keeps
// them: the seed, then the count, big-endian.
func setLinkKey(t *testing.T, s store, seed []byte, count int64) {
	t.Helper()
	plain := binary.BigEndian.AppendUint64(slices.Clone(seed), uint64(count))
	sealed, err := s.v.Seal(plain, []byte("vault.link_key"))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.db.Exec(`UPDATE vault SET link_key = ? WHERE id = 1`, sealed); err != nil {
		t.Fatal(err)
	}
}

// installKey is an install's link key's public half, and its sealed form,
// nil while it holds none.
func installKey(t *testing.T, s store) (denproto.Bytes, []byte) {
	t.Helper()
	var sealed []byte
	if err := s.db.QueryRow(`SELECT link_key FROM vault WHERE id = 1`).Scan(&sealed); err != nil {
		t.Fatal(err)
	}
	if len(sealed) == 0 {
		return nil, nil
	}
	plain, err := s.v.Open(sealed, []byte("vault.link_key"))
	if err != nil {
		t.Fatal(err)
	}
	return denproto.LinkPublic(plain[:denproto.LinkSeedSize]), sealed
}

// approve signs a new device of Bob's in at a den, approved by another.
func approve(t *testing.T, m, approver *denclient.Manager, denID string) {
	t.Helper()
	signInApproved(t, m, approver, denID, denclient.SignInRequest{Den: statusAt(approver, denID).URL, Username: "bob", Password: "correct horse"}, true)
}

// secondDevice is another install of Bob's, approved at both dens.
func secondDevice(t *testing.T, l *linkedDens) (*denclient.Manager, store, func()) {
	t.Helper()
	s := newStore(t)
	m, stop := l.h1.clientFrom(t, s, noOwnDen)
	for _, den := range []string{l.den1, l.den2} {
		approve(t, m, l.bob, den)
	}
	answer(t, m, true)
	soon(t, "the second device linked at both", func() bool {
		return statusAt(m, l.den1).Link == "on" && statusAt(m, l.den2).Link == "on"
	})
	return m, s, stop
}

// rowAt is a member's row at a den.
type rowAt struct {
	h      *denHost
	member int64
}

// onOneKey reports the key the first install and the desk hold, where
// both shared dens' rows show it too, and any others given, and nil while
// they don't.
func onOneKey(t *testing.T, l *linkedDens, deskStore store, others []rowAt) []byte {
	t.Helper()
	key, _ := installKey(t, l.bobStore)
	deskKey, _ := installKey(t, deskStore)
	if key == nil || !bytes.Equal(deskKey, key) {
		return nil
	}
	for _, at := range append([]rowAt{{l.h1, l.bob1}, {l.h2, l.bob2}}, others...) {
		if r := linkRowOf(t, at.h, at.member); r.Proof == nil || !bytes.Equal(r.Proof.Key, key) {
			return nil
		}
	}
	return key
}

// resetSettles waits for the first install and the desk to settle on one
// key at both shared dens, and at the others given, whichever key it is,
// then presses Reset link on the first, and finds every install and all
// those rows on a new key, with none of the lost device's keys on a row.
func resetSettles(t *testing.T, l *linkedDens, deskStore store, others []rowAt, lostKeys ...[]byte) {
	t.Helper()
	var settled []byte
	soon(t, "every install settled on one key at every den", func() bool {
		key := onOneKey(t, l, deskStore, others)
		if key == nil {
			return false
		}
		time.Sleep(300 * time.Millisecond)
		settled = onOneKey(t, l, deskStore, others)
		return bytes.Equal(settled, key)
	})
	if _, err := l.bob.ResetLink(context.Background()); err != nil {
		t.Fatal(err)
	}
	soon(t, "every install and every row on a new key", func() bool {
		key := onOneKey(t, l, deskStore, others)
		return key != nil && !bytes.Equal(key, settled)
	})
	for _, at := range append([]rowAt{{l.h1, l.bob1}, {l.h2, l.bob2}}, others...) {
		r := linkRowOf(t, at.h, at.member)
		for _, lost := range lostKeys {
			if r.Proof == nil || bytes.Equal(r.Proof.Key, lost) {
				t.Errorf("a row shows a key the lost device holds")
			}
		}
	}
}

// Whoever holds a lost device, with its seal and a session at a den Start
// over everywhere left waiting, writes a key of their own there, which
// another of the member's devices takes. Once the member has finished
// that den and signed the other device in again at both dens, whether at
// the finished den before the waiting den is finished or after, Reset link
// on the first install leaves every install and both rows on a new key,
// and the lost device's key on no row.
func TestResetLinkAfterStartOverEverywhereShutsOutALostDevicesKey(t *testing.T) {
	// A subtest an order, so the first's installs and dens are closed before
	// the second's start: together they hold more key memory than Windows
	// lets a process lock.
	for _, order := range []struct {
		name  string
		early bool
	}{{"signed in before the finish", true}, {"signed in after the finish", false}} {
		early := order.early
		t.Run(order.name, func(t *testing.T) {
			l := twoDens(t, true)
			ctx := context.Background()
			desk, deskStore, stopDesk := secondDevice(t, l)
			lostStore := newStore(t)
			lost, stopLost := l.h1.clientFrom(t, lostStore, noOwnDen)
			approve(t, lost, l.bob, l.den2)
			answer(t, lost, true)
			stopLost()
			old := linkRowOf(t, l.h1, l.bob1)
			before := linkRowOf(t, l.h2, l.bob2)

			down := takeDown(t, l.h2, l.bob, l.den2)
			if _, err := l.bob.StartOverEverywhere(ctx, map[string]string{l.den1: "correct horse", l.den2: "correct horse"}); err != nil {
				t.Fatal(err)
			}
			soon(t, "the desk signed out of First Den", func() bool { return statusAt(desk, l.den1).State == denclient.StateRevoked })
			down.Store(false)
			soon(t, "the reset Second Den owed made", func() bool { return linkRowOf(t, l.h2, l.bob2).Revision > before.Revision })
			// The lost device writes a key of its own, a long way ahead.
			seed := denproto.NewLinkSeed()
			theirs := denproto.LinkPublic(seed)
			setLinkKey(t, lostStore, seed, old.Count+1<<20)
			lost, stopLost = l.h1.clientFrom(t, lostStore, noOwnDen)
			soon(t, "the lost device's key at Second Den", func() bool {
				r := linkRowOf(t, l.h2, l.bob2)
				return r.Proof != nil && bytes.Equal(r.Proof.Key, theirs)
			})
			soon(t, "the desk taking it", func() bool { key, _ := installKey(t, deskStore); return bytes.Equal(key, theirs) })
			if early {
				approve(t, desk, l.bob, l.den1)
			}
			if err := l.bob.FinishStartOver(ctx, l.den2, "correct horse"); err != nil {
				t.Fatal(err)
			}
			soon(t, "the desk signed out of Second Den", func() bool { return statusAt(desk, l.den2).State == denclient.StateRevoked })
			if !early {
				approve(t, desk, l.bob, l.den1)
			}
			approve(t, desk, l.bob, l.den2)
			resetSettles(t, l, deskStore, nil, theirs, old.Proof.Key)
			stopLost()
			stopDesk()
		})
	}
}

// A second install away, holding the old key, while the first follows a
// count written half the circle ahead, under a public key above the old
// one, and starts over everywhere: once the second is back to a revoked
// answer at each den and signed in again at both, Reset link on the first
// leaves every install and both rows on a new key, and none of the lost
// device's keys on a row.
func TestResetLinkAfterADeviceAwayComesBack(t *testing.T) {
	l := twoDens(t, true)
	ctx := context.Background()
	_, deskStore, stopDesk := secondDevice(t, l)
	lostStore := newStore(t)
	lost, stopLost := l.h1.clientFrom(t, lostStore, noOwnDen)
	approve(t, lost, l.bob, l.den1)
	answer(t, lost, true)
	stopLost()
	stopDesk()
	old := linkRowOf(t, l.h1, l.bob1)
	seed := denproto.NewLinkSeed()
	for bytes.Compare(denproto.LinkPublic(seed), old.Proof.Key) <= 0 {
		seed = denproto.NewLinkSeed()
	}
	theirs := denproto.LinkPublic(seed)
	setLinkKey(t, lostStore, seed, old.Count+denproto.MaxLinkCount/2)
	lost, stopLost = l.h1.clientFrom(t, lostStore, noOwnDen)
	defer stopLost()
	soon(t, "the first device taking the lost device's key", func() bool { key, _ := installKey(t, l.bobStore); return bytes.Equal(key, theirs) })
	if _, err := l.bob.StartOverEverywhere(ctx, map[string]string{l.den1: "correct horse", l.den2: "correct horse"}); err != nil {
		t.Fatal(err)
	}
	desk, stopDesk := l.h1.clientFrom(t, deskStore, noOwnDen)
	defer func() { stopDesk() }()
	soon(t, "a revoked answer at each den", func() bool {
		return statusAt(desk, l.den1).State == denclient.StateRevoked && statusAt(desk, l.den2).State == denclient.StateRevoked
	})
	approve(t, desk, l.bob, l.den1)
	approve(t, desk, l.bob, l.den2)
	resetSettles(t, l, deskStore, nil, theirs, old.Proof.Key)
}

// keptApartByTheLaptop is a den with Bob's desk, which holds its seal, and
// his laptop, which holds none and keeps the den apart, and the den turned
// on since by the desk's switch. It returns the laptop, its store and the
// seal to type there.
func keptApartByTheLaptop(t *testing.T, setup ...func(*denclient.Manager)) (h *denHost, desk, laptop *denclient.Manager, s store, stop func(), denID string, bobID int64, seal string) {
	t.Helper()
	h, _, desk, _, _, denID, bobID = oneDen(t, false)
	ctx := context.Background()
	s = newStore(t)
	laptop, stop = h.clientVia(t, s, noOwnDen, h.public.Listener.Addr().String(), setup...)
	signInApproved(t, laptop, desk, denID, denclient.SignInRequest{Den: "https://example.com", Username: "bobby", Password: "correct horse"}, true)
	laptop, stop, seal = dropSeal(t, h, laptop, s, stop, denID)
	answer(t, laptop, false)
	soon(t, "the laptop's off written", func() bool { r := linkRowOf(t, h, bobID); return r.Revision > 0 && !r.Linked })
	answer(t, desk, true)
	soon(t, "the desk read the den off", func() bool { return statusAt(desk, denID).Link == "off" })
	if state, err := desk.SetDenLink(ctx, denID, true); err != nil || state != "on" {
		t.Fatalf("the desk turned the den on: %q %v", state, err)
	}
	soon(t, "the laptop says it needs the key", func() bool { return statusAt(laptop, denID).Link == "key" })
	return h, desk, laptop, s, stop, denID, bobID, seal
}

// Reset link on a device with no seal at a den it keeps apart, which
// another of the member's devices turned on, leaves the den's row as that
// device left it and lists it as needing the key; once the key is typed,
// the copy opens and the row takes the install's new key, with no off
// written.
func TestResetLinkLeavesADenKeptApartItCantRead(t *testing.T) {
	h, _, laptop, s, stop, denID, bobID, seal := keptApartByTheLaptop(t)
	defer func() { stop() }()
	ctx := context.Background()
	on := linkRowOf(t, h, bobID)
	reset, err := laptop.ResetLink(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if !slices.Equal(reset.NeedsKey, []string{denID}) || len(reset.Reached)+len(reset.Cleared)+len(reset.Missed) != 0 {
		t.Fatalf("reset: %+v", reset)
	}
	if got := linkRowOf(t, h, bobID); got.Revision != on.Revision || got.Proof == nil || !bytes.Equal(got.Proof.Key, on.Proof.Key) {
		t.Fatalf("the den's row isn't as the desk left it: %+v", got)
	}
	keptOnTheKey(t, h, laptop, s, denID, bobID, seal)
}

// keptOnTheKey types the den's key on the laptop and finds the row on the
// laptop's key, its proof checking, and never off.
func keptOnTheKey(t *testing.T, h *denHost, laptop *denclient.Manager, s store, denID string, bobID int64, seal string) {
	t.Helper()
	var writes []bool
	h.lie(func(w http.ResponseWriter, r *http.Request, d http.Handler) {
		if r.URL.Path == "/api/me/link" && r.Method == http.MethodPut {
			var req denproto.LinkWrite
			body, _ := io.ReadAll(r.Body)
			_ = json.Unmarshal(body, &req)
			h.upgradeMu.Lock()
			writes = append(writes, req.Linked)
			h.upgradeMu.Unlock()
			r.Body = io.NopCloser(bytes.NewReader(body))
		}
		d.ServeHTTP(w, r)
	})
	if err := laptop.TypeSeal(context.Background(), denID, seal); err != nil {
		t.Fatal(err)
	}
	soon(t, "the row on the laptop's new key", func() bool {
		key, _ := installKey(t, s)
		r := linkRowOf(t, h, bobID)
		return key != nil && r.Proof != nil && bytes.Equal(r.Proof.Key, key) && provenAt(t, h, bobID)
	})
	h.upgradeMu.Lock()
	defer h.upgradeMu.Unlock()
	if slices.Contains(writes, false) {
		t.Error("an off was written once the key was typed")
	}
}

// The same with the reset owed: a read of the den's row that failed at the
// reset leaves it owing one, and its pass leaves the row as the desk left
// it too, until the key is typed.
func TestAResetOwedLeavesADenKeptApartItCantRead(t *testing.T) {
	h, _, laptop, s, stop, denID, bobID, seal := keptApartByTheLaptop(t)
	defer func() { stop() }()
	ctx := context.Background()
	on := linkRowOf(t, h, bobID)
	h.lie(func(w http.ResponseWriter, r *http.Request, d http.Handler) {
		if r.URL.Path == "/api/me/link" && r.Method == http.MethodGet {
			http.Error(w, "away", http.StatusServiceUnavailable)
			return
		}
		d.ServeHTTP(w, r)
	})
	reset, err := laptop.ResetLink(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if !slices.Equal(reset.Missed, []string{denID}) {
		t.Fatalf("reset: %+v", reset)
	}
	h.lie(nil)
	restartDen(t, h, laptop, denID)
	time.Sleep(500 * time.Millisecond)
	if got := linkRowOf(t, h, bobID); got.Revision != on.Revision {
		t.Fatalf("the reset owed wrote over the desk's on: %+v", got)
	}
	keptOnTheKey(t, h, laptop, s, denID, bobID, seal)
}

// The desk's own den: a den the desk alone is in, linked, which neither
// the first install nor the lost device is in.
func desksOwnDen(t *testing.T, desk *denclient.Manager) rowAt {
	t.Helper()
	on := true
	h, denID := newDenFor(t, desk, "Desk's Den", &on)
	at := rowAt{h, meAt(t, desk, denID)}
	soon(t, "the desk linked at its own den", func() bool { return provenAt(t, at.h, at.member) })
	return at
}

// The member's sequence where the desk has a den of its own: whoever holds
// a lost device writes a key of their own at the den Start over everywhere
// left waiting; the desk takes it, and writes it at its own den. Once the
// member has finished the waiting den and signed the desk in again at both
// shared dens, Reset link on the first install leaves every install and
// all three rows on a new key, the desk's own den's among them, and
// neither the lost device's key nor the old key on a row.
func TestResetLinkAfterStartOverEverywhereReachesTheDesksOwnDen(t *testing.T) {
	l := twoDens(t, true)
	ctx := context.Background()
	desk, deskStore, stopDesk := secondDevice(t, l)
	defer stopDesk()
	own := desksOwnDen(t, desk)
	lostStore := newStore(t)
	lost, stopLost := l.h1.clientFrom(t, lostStore, noOwnDen)
	approve(t, lost, l.bob, l.den2)
	answer(t, lost, true)
	stopLost()
	old := linkRowOf(t, l.h1, l.bob1)
	before := linkRowOf(t, l.h2, l.bob2)

	down := takeDown(t, l.h2, l.bob, l.den2)
	if _, err := l.bob.StartOverEverywhere(ctx, map[string]string{l.den1: "correct horse", l.den2: "correct horse"}); err != nil {
		t.Fatal(err)
	}
	soon(t, "the desk signed out of First Den", func() bool { return statusAt(desk, l.den1).State == denclient.StateRevoked })
	down.Store(false)
	soon(t, "the reset Second Den owed made", func() bool { return linkRowOf(t, l.h2, l.bob2).Revision > before.Revision })
	seed := denproto.NewLinkSeed()
	theirs := denproto.LinkPublic(seed)
	setLinkKey(t, lostStore, seed, old.Count+1<<20)
	lost, stopLost = l.h1.clientFrom(t, lostStore, noOwnDen)
	defer stopLost()
	soon(t, "the lost device's key at the desk's own den", func() bool {
		r := linkRowOf(t, own.h, own.member)
		return r.Proof != nil && bytes.Equal(r.Proof.Key, theirs)
	})
	if err := l.bob.FinishStartOver(ctx, l.den2, "correct horse"); err != nil {
		t.Fatal(err)
	}
	soon(t, "the desk signed out of Second Den", func() bool { return statusAt(desk, l.den2).State == denclient.StateRevoked })
	approve(t, desk, l.bob, l.den1)
	approve(t, desk, l.bob, l.den2)
	resetSettles(t, l, deskStore, []rowAt{own}, theirs, old.Proof.Key)
}

// The same with the desk away, holding the old key, with a den of its own,
// while the first install follows a key the lost device wrote half the
// circle ahead and starts over everywhere.
func TestResetLinkAfterADeviceAwayReachesItsOwnDen(t *testing.T) {
	l := twoDens(t, true)
	ctx := context.Background()
	desk, deskStore, stopDesk := secondDevice(t, l)
	own := desksOwnDen(t, desk)
	lostStore := newStore(t)
	lost, stopLost := l.h1.clientFrom(t, lostStore, noOwnDen)
	approve(t, lost, l.bob, l.den1)
	answer(t, lost, true)
	stopLost()
	stopDesk()
	old := linkRowOf(t, l.h1, l.bob1)
	seed := denproto.NewLinkSeed()
	for bytes.Compare(denproto.LinkPublic(seed), old.Proof.Key) <= 0 {
		seed = denproto.NewLinkSeed()
	}
	theirs := denproto.LinkPublic(seed)
	setLinkKey(t, lostStore, seed, old.Count+denproto.MaxLinkCount/2)
	lost, stopLost = l.h1.clientFrom(t, lostStore, noOwnDen)
	defer stopLost()
	soon(t, "the first device taking the lost device's key", func() bool { key, _ := installKey(t, l.bobStore); return bytes.Equal(key, theirs) })
	if _, err := l.bob.StartOverEverywhere(ctx, map[string]string{l.den1: "correct horse", l.den2: "correct horse"}); err != nil {
		t.Fatal(err)
	}
	desk, stopDesk = l.h1.clientFrom(t, deskStore, noOwnDen)
	defer func() { stopDesk() }()
	soon(t, "a revoked answer at each shared den", func() bool {
		return statusAt(desk, l.den1).State == denclient.StateRevoked && statusAt(desk, l.den2).State == denclient.StateRevoked
	})
	approve(t, desk, l.bob, l.den1)
	approve(t, desk, l.bob, l.den2)
	resetSettles(t, l, deskStore, []rowAt{own}, theirs, old.Proof.Key)
}

// A den Start over everywhere left waiting keeps the seal a lost device may
// hold, so the key the reset made never goes under it: a link pass that
// reads the den's row as the den is finished, after the den's answer and
// before the new seal is kept, seals no copy with the old seal.
func TestFinishingADenSealsNoCopyWithItsOldSeal(t *testing.T) {
	l := twoDens(t, true)
	ctx := context.Background()
	shown, err := l.bob.ShowSeal(l.den2)
	if err != nil {
		t.Fatal(err)
	}
	oldSeal, err := denproto.ParseSeal(shown)
	if err != nil {
		t.Fatal(err)
	}
	oldKey := linkRowOf(t, l.h2, l.bob2).Proof.Key
	down := takeDown(t, l.h2, l.bob, l.den2)
	if _, err := l.bob.StartOverEverywhere(ctx, map[string]string{l.den1: "correct horse", l.den2: "correct horse"}); err != nil {
		t.Fatal(err)
	}
	down.Store(false)
	soon(t, "the flagged den connected", func() bool { return statusAt(l.bob, l.den2).State == denclient.StateConnected })
	soon(t, "the old proof cleared at the flagged den", func() bool {
		r := linkRowOf(t, l.h2, l.bob2)
		return r.Linked && r.Proof == nil
	})

	// The den holds its answer to the start over, and then to the read of
	// its row that follows, until each is let go.
	var startedOver atomic.Bool
	answered, read, reading := make(chan struct{}), make(chan struct{}), make(chan struct{}, 1)
	var answer, release sync.Once
	t.Cleanup(func() {
		answer.Do(func() { close(answered) })
		release.Do(func() { close(read) })
	})
	var writes []denproto.LinkWrite
	l.h2.lie(func(w http.ResponseWriter, r *http.Request, d http.Handler) {
		switch {
		case r.URL.Path == "/api/me/seal" && r.Method == http.MethodPost:
			rec := httptest.NewRecorder()
			d.ServeHTTP(rec, r)
			if rec.Code == http.StatusOK {
				startedOver.Store(true)
				<-answered
			}
			maps.Copy(w.Header(), rec.Header())
			w.WriteHeader(rec.Code)
			_, _ = w.Write(rec.Body.Bytes())
			return
		case r.URL.Path == "/api/me/link" && r.Method == http.MethodGet && startedOver.Load():
			select {
			case reading <- struct{}{}:
				<-read
			default:
			}
		case r.URL.Path == "/api/me/link" && r.Method == http.MethodPut:
			var req denproto.LinkWrite
			body, _ := io.ReadAll(r.Body)
			_ = json.Unmarshal(body, &req)
			l.h2.upgradeMu.Lock()
			writes = append(writes, req)
			l.h2.upgradeMu.Unlock()
			r.Body = io.NopCloser(bytes.NewReader(body))
		}
		d.ServeHTTP(w, r)
	})
	finished := make(chan error, 1)
	go func() { finished <- l.bob.FinishStartOver(ctx, l.den2, "correct horse") }()
	select {
	case <-reading:
	case <-time.After(20 * time.Second):
		t.Fatal("no pass read the den's row as it started over")
	}
	// The install's database is held, so whatever the finish keeps next
	// waits there, the den's answer in hand, while the pass goes on.
	hold, err := l.bobStore.db.BeginTx(ctx, nil)
	if err != nil {
		t.Fatal(err)
	}
	var let sync.Once
	t.Cleanup(func() { let.Do(func() { _ = hold.Rollback() }) })
	answer.Do(func() { close(answered) })
	for deadline := time.Now().Add(time.Second); statusAt(l.bob, l.den2).StartOver && time.Now().Before(deadline); {
		time.Sleep(10 * time.Millisecond)
	}
	release.Do(func() { close(read) })
	time.Sleep(300 * time.Millisecond)
	let.Do(func() { _ = hold.Rollback() })
	if err := <-finished; err != nil {
		t.Fatal(err)
	}
	soon(t, "one key at both dens, proved", func() bool {
		r1, r2 := linkRowOf(t, l.h1, l.bob1), linkRowOf(t, l.h2, l.bob2)
		return r1.Proof != nil && r2.Proof != nil && bytes.Equal(r1.Proof.Key, r2.Proof.Key) && provenAt(t, l.h1, l.bob1) && provenAt(t, l.h2, l.bob2)
	})
	l.h2.lie(nil)
	info, _ := l.h2.d.Info()
	l.h2.upgradeMu.Lock()
	defer l.h2.upgradeMu.Unlock()
	for _, w := range writes {
		if w.Copy == nil {
			continue
		}
		seed, _, err := denproto.OpenLinkCopy(oldSeal, info.ID, l.bob2, w.Revision+1, w.Copy)
		if err != nil {
			continue
		}
		which := "the key the reset made"
		if bytes.Equal(denproto.LinkPublic(seed), oldKey) {
			which = "the key from before"
		}
		clear(seed)
		t.Errorf("a copy of %s, written over revision %d, opens with the seal the den held before it started over", which, w.Revision)
	}
}

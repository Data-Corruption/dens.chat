package denclient

import (
	"context"
	"errors"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/Data-Corruption/dens.chat/internal/build"
	"github.com/Data-Corruption/dens.chat/internal/denproto"
	"github.com/Data-Corruption/dens.chat/internal/platform/database"
	"github.com/Data-Corruption/dens.chat/internal/platform/database/vaultstore"
	"github.com/Data-Corruption/dens.chat/internal/vault"
	"github.com/Data-Corruption/dens.chat/pkg/xlog"
)

// peopleInstall is an install's database and vault, set up as the service
// sets them up, with dens it's in that no den answers for.
func peopleInstall(t *testing.T) *Manager {
	t.Helper()
	dir := t.TempDir()
	log, err := xlog.New(filepath.Join(dir, "logs"), "error")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { log.Close() })
	db, err := database.New(filepath.Join(dir, "db"), log, build.BuildInfo{DefaultLogLevel: "warn"}, database.ApplyPendingMigrations)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	v, err := vault.New(denproto.Random(vault.KeySize))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(v.Close)
	if err := vaultstore.Init(context.Background(), db, v.CheckValue()); err != nil {
		t.Fatal(err)
	}
	return &Manager{db: db, v: v, log: log}
}

// denOf adds a den the install is in as member 1, with the members named,
// and returns its ID as the page names it.
func denOf(t *testing.T, m *Manager, members ...string) string {
	t.Helper()
	key, err := vault.GenerateSigningKey()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(key.Close)
	c := &conn{m: m, j: &joined{denID: denproto.Random(denproto.IDSize), key: key, joinedAt: time.Now()}, profile: Profile{Member: denproto.Member{ID: "1"}},
		state: StateConnected, den: newState()}
	if err := insertJoined(context.Background(), m.db, m.v, c.j); err != nil {
		t.Fatal(err)
	}
	for _, id := range append([]string{"1"}, members...) {
		c.den.members[id] = denproto.Member{ID: id}
	}
	m.conns = append(m.conns, c)
	return c.j.denID.String()
}

func people(t *testing.T, m *Manager) [][]LinkedAccount {
	t.Helper()
	out, err := m.People(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	return out
}

// persons sorts a wanted list as People orders its own.
func persons(groups ...[]LinkedAccount) [][]LinkedAccount {
	for _, g := range groups {
		slices.SortFunc(g, compareAccounts)
	}
	slices.SortFunc(groups, func(a, b []LinkedAccount) int { return compareAccounts(a[0], b[0]) })
	return groups
}

func samePeople(a, b [][]LinkedAccount) bool {
	return slices.EqualFunc(a, b, func(x, y []LinkedAccount) bool { return slices.Equal(x, y) })
}

func isInputError(err error) bool {
	var input *InputError
	return errors.As(err, &input)
}

// Two accounts in two dens are one person once the member links them, a
// third joins them, and two persons linked become one where no den holds
// an account of each. An account taken out leaves the rest together, and
// one left alone is nobody's.
func TestThePeopleTheMemberPutTogether(t *testing.T) {
	m := peopleInstall(t)
	ctx := context.Background()
	a, b, c, d := denOf(t, m, "2", "3"), denOf(t, m, "2"), denOf(t, m, "2"), denOf(t, m, "2")
	at := func(den, member string) LinkedAccount { return LinkedAccount{DenID: den, MemberID: member} }
	if got := people(t, m); got == nil || len(got) != 0 {
		t.Fatalf("with nobody linked: %v", got)
	}
	link := func(x, y LinkedAccount) {
		t.Helper()
		if err := m.LinkPeople(ctx, x, y); err != nil {
			t.Fatal(err)
		}
	}
	link(at(a, "2"), at(b, "2"))
	if got, want := people(t, m), persons([]LinkedAccount{at(a, "2"), at(b, "2")}); !samePeople(got, want) {
		t.Fatalf("two linked: %v", got)
	}
	// Linked again, either way round, nothing changes.
	link(at(b, "2"), at(a, "2"))
	// A second person, then the two as one.
	link(at(c, "2"), at(d, "2"))
	if got, want := people(t, m), persons([]LinkedAccount{at(a, "2"), at(b, "2")}, []LinkedAccount{at(c, "2"), at(d, "2")}); !samePeople(got, want) {
		t.Fatalf("two persons: %v", got)
	}
	link(at(b, "2"), at(c, "2"))
	whole := persons([]LinkedAccount{at(a, "2"), at(b, "2"), at(c, "2"), at(d, "2")})
	if got := people(t, m); !samePeople(got, whole) {
		t.Fatalf("the two as one: %v", got)
	}
	// The person has an account in the first den, so its other member
	// joins them by no link, whichever account names them.
	for _, with := range []LinkedAccount{at(b, "2"), at(d, "2")} {
		if err := m.LinkPeople(ctx, at(a, "3"), with); !isInputError(err) {
			t.Errorf("a second account of one den linked: %v", err)
		}
		if err := m.LinkPeople(ctx, with, at(a, "3")); !isInputError(err) {
			t.Errorf("a second account of one den linked: %v", err)
		}
	}
	if got := people(t, m); !samePeople(got, whole) {
		t.Fatalf("after the refusals: %v", got)
	}
	// One taken out leaves three; an account never linked changes nothing.
	for _, out := range []LinkedAccount{at(d, "2"), at(a, "3"), at(d, "2")} {
		if err := m.UnlinkPerson(ctx, out); err != nil {
			t.Fatal(err)
		}
	}
	if got, want := people(t, m), persons([]LinkedAccount{at(a, "2"), at(b, "2"), at(c, "2")}); !samePeople(got, want) {
		t.Fatalf("one taken out: %v", got)
	}
	for _, out := range []LinkedAccount{at(a, "2"), at(b, "2")} {
		if err := m.UnlinkPerson(ctx, out); err != nil {
			t.Fatal(err)
		}
	}
	if got := people(t, m); len(got) != 0 {
		t.Fatalf("the last two taken apart: %v", got)
	}
	var rows int
	if err := m.db.QueryRow(`SELECT count(*) FROM person_links`).Scan(&rows); err != nil || rows != 0 {
		t.Errorf("an account left alone is kept: %d rows, %v", rows, err)
	}
}

// Two persons with an account each in one den stay two.
func TestTwoPersonsOfOneDenStayTwo(t *testing.T) {
	m := peopleInstall(t)
	ctx := context.Background()
	a, b, c := denOf(t, m, "2", "3"), denOf(t, m, "2"), denOf(t, m, "2")
	at := func(den, member string) LinkedAccount { return LinkedAccount{DenID: den, MemberID: member} }
	for _, pair := range [][2]LinkedAccount{{at(a, "2"), at(b, "2")}, {at(a, "3"), at(c, "2")}} {
		if err := m.LinkPeople(ctx, pair[0], pair[1]); err != nil {
			t.Fatal(err)
		}
	}
	before := people(t, m)
	if err := m.LinkPeople(ctx, at(b, "2"), at(c, "2")); !isInputError(err) {
		t.Fatalf("two persons of one den linked: %v", err)
	}
	if got := people(t, m); len(got) != 2 || !samePeople(got, before) {
		t.Fatalf("after the refusal: %v", got)
	}
}

// A link names another member, still in a den this device is in, by an
// account in each of two dens.
func TestWhatALinkRefuses(t *testing.T) {
	m := peopleInstall(t)
	ctx := context.Background()
	a, b := denOf(t, m, "2", "3"), denOf(t, m, "2", "4")
	at := func(den, member string) LinkedAccount { return LinkedAccount{DenID: den, MemberID: member} }
	left := m.conns[1].den.members["4"]
	left.LeftAt = 5
	m.conns[1].den.members["4"] = left
	unknown := denproto.Bytes(denproto.Random(denproto.IDSize)).String()
	for what, pair := range map[string][2]LinkedAccount{
		"two accounts of one den":   {at(a, "2"), at(a, "3")},
		"the member's own account":  {at(a, "1"), at(b, "2")},
		"the member's own, second":  {at(a, "2"), at(b, "1")},
		"a member the den has none": {at(a, "9"), at(b, "2")},
		"a member who left":         {at(a, "2"), at(b, "4")},
		"no member":                 {at(a, ""), at(b, "2")},
		"a den never joined":        {at(unknown, "2"), at(b, "2")},
		"no den":                    {at("", "2"), at(b, "2")},
	} {
		if err := m.LinkPeople(ctx, pair[0], pair[1]); err == nil {
			t.Errorf("%s linked", what)
		}
	}
	// A den this device is out of, or whose members it doesn't hold.
	m.conns[1].state = StateRevoked
	if err := m.LinkPeople(ctx, at(a, "2"), at(b, "2")); !isInputError(err) {
		t.Errorf("an account in a den this device is signed out of linked: %v", err)
	}
	m.conns[1].state, m.conns[1].den = StateConnected, nil
	if err := m.LinkPeople(ctx, at(a, "2"), at(b, "2")); !isInputError(err) {
		t.Errorf("an account in a den with no state linked: %v", err)
	}
	if got := people(t, m); len(got) != 0 {
		t.Fatalf("a refusal linked: %v", got)
	}
	for what, out := range map[string]LinkedAccount{"no den": at("", "2"), "no member": at(a, ""), "a member that's no ID": at(a, "two")} {
		if err := m.UnlinkPerson(ctx, out); !isInputError(err) {
			t.Errorf("%s taken out: %v", what, err)
		}
	}
}

// A den this device is out of counts for nothing while it is, and its
// accounts are kept: signed in again, the person is whole. The member's
// own account there, as after signing in as another member, is nobody's.
func TestPeopleFollowTheDensThisDeviceIsIn(t *testing.T) {
	m := peopleInstall(t)
	ctx := context.Background()
	a, b, c := denOf(t, m, "2"), denOf(t, m, "2"), denOf(t, m, "2")
	at := func(den, member string) LinkedAccount { return LinkedAccount{DenID: den, MemberID: member} }
	for _, with := range []string{b, c} {
		if err := m.LinkPeople(ctx, at(a, "2"), at(with, "2")); err != nil {
			t.Fatal(err)
		}
	}
	whole := persons([]LinkedAccount{at(a, "2"), at(b, "2"), at(c, "2")})
	for _, out := range []State{StateRevoked, StateRemoved} {
		m.conns[2].state = out
		if got, want := people(t, m), persons([]LinkedAccount{at(a, "2"), at(b, "2")}); !samePeople(got, want) {
			t.Fatalf("with a den %s: %v", out, got)
		}
	}
	m.conns[1].state = StateRevoked
	if got := people(t, m); len(got) != 0 {
		t.Fatalf("one account left in a den this device is in: %v", got)
	}
	m.conns[1].state, m.conns[2].state = StateConnected, StateOffline
	if got := people(t, m); !samePeople(got, whole) {
		t.Fatalf("back in both: %v", got)
	}
	m.conns[2].profile.Member.ID = "2"
	if got, want := people(t, m), persons([]LinkedAccount{at(a, "2"), at(b, "2")}); !samePeople(got, want) {
		t.Fatalf("the member's own account counted: %v", got)
	}
	m.conns[2].profile.Member.ID = "1"
}

// forgetRow deletes a den's row as forgetting the den does, which nothing
// here can run: no connection of these dens' is up to stop.
func forgetRow(t *testing.T, m *Manager, i int) {
	t.Helper()
	if _, err := m.db.Exec(`DELETE FROM joined_dens WHERE den_id = ?`, []byte(m.conns[i].j.denID)); err != nil {
		t.Fatal(err)
	}
	m.conns = slices.Delete(m.conns, i, i+1)
}

func linkRows(t *testing.T, m *Manager) int {
	t.Helper()
	var rows int
	if err := m.db.QueryRow(`SELECT count(*) FROM person_links`).Scan(&rows); err != nil {
		t.Fatal(err)
	}
	return rows
}

// A den signed in to again is forgotten before the sign-in is done, and
// keeps its accounts; one whose sign-in never finished has them still at
// the next start, with no den for the page to reach them by. They go
// then, with whoever that leaves alone.
func TestTheLinksOfADenGoneGoAtStart(t *testing.T) {
	m := peopleInstall(t)
	ctx := context.Background()
	a, b, c := denOf(t, m, "2"), denOf(t, m, "2"), denOf(t, m, "2", "3")
	d := denOf(t, m, "3")
	at := func(den, member string) LinkedAccount { return LinkedAccount{DenID: den, MemberID: member} }
	for _, with := range []string{b, c} {
		if err := m.LinkPeople(ctx, at(a, "2"), at(with, "2")); err != nil {
			t.Fatal(err)
		}
	}
	if err := m.LinkPeople(ctx, at(c, "3"), at(d, "3")); err != nil {
		t.Fatal(err)
	}
	if err := m.dropStrandedLinks(ctx); err != nil {
		t.Fatal(err)
	}
	if got := linkRows(t, m); got != 5 {
		t.Fatalf("a start with every den kept left %d rows of 5", got)
	}
	forgetRow(t, m, 2)
	if got := linkRows(t, m); got != 5 {
		t.Fatalf("a den forgotten for a sign-in kept %d rows of 5", got)
	}
	if err := m.dropStrandedLinks(ctx); err != nil {
		t.Fatal(err)
	}
	if got, want := people(t, m), persons([]LinkedAccount{at(a, "2"), at(b, "2")}); !samePeople(got, want) {
		t.Fatalf("after a start: %v", got)
	}
	if got := linkRows(t, m); got != 2 {
		t.Errorf("%d rows kept, of the 2 of dens this install keeps", got)
	}
}

// An account the member linked and then signed in as is nobody's, and the
// page shows no person for it; it stands in no other account's way.
func TestAnAccountSignedInAsGivesWay(t *testing.T) {
	m := peopleInstall(t)
	ctx := context.Background()
	a, b := denOf(t, m, "2", "3"), denOf(t, m, "2")
	at := func(den, member string) LinkedAccount { return LinkedAccount{DenID: den, MemberID: member} }
	if err := m.LinkPeople(ctx, at(a, "2"), at(b, "2")); err != nil {
		t.Fatal(err)
	}
	m.conns[0].profile.Member.ID = "2"
	m.conns[0].den.members["1"] = denproto.Member{ID: "1"}
	if got := people(t, m); len(got) != 0 {
		t.Fatalf("the member's own account is someone: %v", got)
	}
	if err := m.LinkPeople(ctx, at(a, "3"), at(b, "2")); err != nil {
		t.Fatalf("another account of the den, with the member's own in the way: %v", err)
	}
	if got, want := people(t, m), persons([]LinkedAccount{at(a, "3"), at(b, "2")}); !samePeople(got, want) {
		t.Fatalf("people: %v", got)
	}
	if got := linkRows(t, m); got != 2 {
		t.Errorf("%d rows, the member's own account's among them", got)
	}
}

// Two persons who each have an account in a den this device is signed out
// of can't be one, and the refusal says where: the page shows neither
// account to separate.
func TestALinkRefusedOverADenSignedOutOf(t *testing.T) {
	m := peopleInstall(t)
	ctx := context.Background()
	a, b, z := denOf(t, m, "2"), denOf(t, m, "2"), denOf(t, m, "2", "3")
	at := func(den, member string) LinkedAccount { return LinkedAccount{DenID: den, MemberID: member} }
	if err := errors.Join(m.LinkPeople(ctx, at(a, "2"), at(z, "2")), m.LinkPeople(ctx, at(b, "2"), at(z, "3"))); err != nil {
		t.Fatal(err)
	}
	err := m.LinkPeople(ctx, at(a, "2"), at(b, "2"))
	if !errors.Is(err, errPersonDen) {
		t.Fatalf("two persons with an account each in a den this device is in: %v", err)
	}
	m.conns[2].state = StateRevoked
	err = m.LinkPeople(ctx, at(a, "2"), at(b, "2"))
	if !errors.Is(err, errPersonAway) || !strings.Contains(err.Error(), "signed out") {
		t.Fatalf("the same, signed out of that den: %v", err)
	}
	if got := linkRows(t, m); got != 4 {
		t.Errorf("a refused link left %d rows of 4", got)
	}
}

// A link to a den forgotten between its check and its write is refused:
// nothing would drop it.
func TestNoLinkToADenForgotten(t *testing.T) {
	m := peopleInstall(t)
	a, b := denOf(t, m, "2"), denOf(t, m, "2")
	if _, err := m.db.Exec(`DELETE FROM joined_dens WHERE den_id = ?`, []byte(m.conns[1].j.denID)); err != nil {
		t.Fatal(err)
	}
	err := m.LinkPeople(context.Background(), LinkedAccount{DenID: a, MemberID: "2"}, LinkedAccount{DenID: b, MemberID: "2"})
	if !errors.Is(err, ErrUnknownDen) {
		t.Fatalf("a link to a den with no row: %v", err)
	}
	if got := linkRows(t, m); got != 0 {
		t.Errorf("%d rows written", got)
	}
}

// A den this device is out of answers no start_over: nothing can finish
// it there.
func TestADenThisDeviceIsOutOfWaitsForNothing(t *testing.T) {
	c := &conn{m: &Manager{}, j: &joined{denID: denproto.Random(denproto.IDSize), startOver: true}, state: StateConnected}
	if !c.status().StartOver {
		t.Fatal("a den waiting on Start over everywhere doesn't say so")
	}
	for _, state := range []State{StateRemoved, StateRevoked} {
		c.state = state
		if c.status().StartOver {
			t.Errorf("a den this device is %s from waits on Start over everywhere", state)
		}
	}
}

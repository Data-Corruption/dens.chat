package denclient_test

import (
	"context"
	"slices"
	"testing"
	"time"

	"github.com/Data-Corruption/dens.chat/internal/denclient"
)

// onePerson reports whether an install counts the two accounts as one
// person, and nobody else.
func onePerson(t *testing.T, m *denclient.Manager, a, b denclient.LinkedAccount) bool {
	t.Helper()
	people, err := m.People(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	return len(people) == 1 && len(people[0]) == 2 && slices.Contains(people[0], a) && slices.Contains(people[0], b)
}

func nobody(t *testing.T, m *denclient.Manager) bool {
	t.Helper()
	people, err := m.People(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	return len(people) == 0
}

// Bob puts Alice's accounts in two dens together. Neither den hears of it,
// and Alice's own install, in both dens, counts nobody. The person outlasts
// a restart; counts for nothing while Bob's device is signed out of one of
// the dens; is whole again once it signs in there again, which replaces
// what the install kept of the den; and goes when Bob leaves a den.
func TestAPersonPutTogetherByHand(t *testing.T) {
	// Serial: it counts the dens' requests across a link, and beside other tests an install's own late one lands among them.
	l := newTwoDens(t)
	ctx := context.Background()
	a := denclient.LinkedAccount{DenID: l.den1, MemberID: memberAt(t, l.bob, l.den1, "alice")}
	b := denclient.LinkedAccount{DenID: l.den2, MemberID: memberAt(t, l.bob, l.den2, "alice")}
	// Alice's install is still asking the second den what follows a join:
	// the count starts once both dens have heard nothing for a moment.
	var requests int64
	for quiet := time.Now(); time.Since(quiet) < 200*time.Millisecond; time.Sleep(10 * time.Millisecond) {
		if got := l.h1.requests.Load() + l.h2.requests.Load(); got != requests {
			requests, quiet = got, time.Now()
		}
	}
	if err := l.bob.LinkPeople(ctx, a, b); err != nil {
		t.Fatal(err)
	}
	if !onePerson(t, l.bob, a, b) {
		t.Fatal("Bob doesn't count Alice as one person")
	}
	if got := l.h1.requests.Load() + l.h2.requests.Load(); got != requests {
		t.Errorf("linking asked a den something: %d requests", got-requests)
	}
	if !nobody(t, l.alice) {
		t.Error("Alice's install counts someone")
	}
	l.restartBob(t)
	soon(t, "the person again after a restart", func() bool { return onePerson(t, l.bob, a, b) })

	// A second device starts over at Second Den, which signs the first out
	// there; approved again, the first device is in the den as it was.
	laptop, stop := l.h1.clientFrom(t, newStore(t), noOwnDen)
	defer stop()
	soon(t, "Bob connected to Second Den again", func() bool { return statusAt(l.bob, l.den2).State == denclient.StateConnected })
	approveBob(t, laptop, l.bob, l.den2)
	if _, err := laptop.StartOver(ctx, l.den2, "correct horse"); err != nil {
		t.Fatal(err)
	}
	soon(t, "the first device signed out of Second Den", func() bool { return statusAt(l.bob, l.den2).State == denclient.StateRevoked })
	if !nobody(t, l.bob) {
		t.Error("a den Bob's device is signed out of still counts")
	}
	approveBob(t, l.bob, laptop, l.den2)
	memberAt(t, l.bob, l.den2, "alice")
	if !onePerson(t, l.bob, a, b) {
		t.Fatal("signing in again lost the person")
	}

	if err := l.bob.Leave(ctx, l.den2); err != nil {
		t.Fatal(err)
	}
	if !nobody(t, l.bob) {
		t.Fatal("a person outlasted leaving one of their dens")
	}
	var rows int
	if err := l.bobStore.db.QueryRow(`SELECT count(*) FROM person_links`).Scan(&rows); err != nil || rows != 0 {
		t.Errorf("the links of a den left are kept: %d rows, %v", rows, err)
	}
}

// A den that's away and removed from the device takes its accounts with
// it, as a den left does. Accounts of a den the install keeps nothing of,
// as a sign-in again that never finished leaves them, go as it starts.
func TestADenRemovedTakesItsLinks(t *testing.T) {
	parallel(t)
	l := newTwoDens(t)
	ctx := context.Background()
	a := denclient.LinkedAccount{DenID: l.den1, MemberID: memberAt(t, l.bob, l.den1, "alice")}
	b := denclient.LinkedAccount{DenID: l.den2, MemberID: memberAt(t, l.bob, l.den2, "alice")}
	if err := l.bob.LinkPeople(ctx, a, b); err != nil {
		t.Fatal(err)
	}
	rows := func() (n int) {
		t.Helper()
		if err := l.bobStore.db.QueryRow(`SELECT count(*) FROM person_links`).Scan(&n); err != nil {
			t.Fatal(err)
		}
		return n
	}
	if _, err := l.bobStore.db.Exec(`INSERT INTO person_links (group_id, den_id, member_id) VALUES (7, ?, '2'), (7, ?, '3')`,
		[]byte("a den this install kept once...."), []byte("and another it kept once........")); err != nil {
		t.Fatal(err)
	}
	l.restartBob(t)
	soon(t, "the person again after a restart", func() bool { return onePerson(t, l.bob, a, b) })
	if got := rows(); got != 2 {
		t.Fatalf("%d rows after a start, of the 2 of dens the install keeps", got)
	}

	takeDown(t, l.h2, l.bob, l.den2)
	if err := l.bob.Forget(ctx, l.den2); err != nil {
		t.Fatal(err)
	}
	if !nobody(t, l.bob) {
		t.Fatal("a person outlasted removing one of their dens")
	}
	if got := rows(); got != 0 {
		t.Errorf("the links of a den removed are kept: %d rows", got)
	}
}

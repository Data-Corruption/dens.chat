package denclient_test

import (
	"context"
	"encoding/json"
	"net/http"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/Data-Corruption/dens.chat/internal/den"
	"github.com/Data-Corruption/dens.chat/internal/denclient"
	"github.com/Data-Corruption/dens.chat/internal/denproto"
	"github.com/Data-Corruption/dens.chat/internal/types"
)

func setBlocked(t *testing.T, m *denclient.Manager, denID, member string, on bool) {
	t.Helper()
	if err := m.SetBlocked(context.Background(), denID, member, on); err != nil {
		t.Fatal(err)
	}
}

func blocks(m *denclient.Manager, denID, member string) bool {
	v, _ := m.View(denID)
	return slices.Contains(v.Blocked, member)
}

func writeRecord(t *testing.T, m *denclient.Manager, denID string) {
	t.Helper()
	if err := denclient.WriteRecord(m, denID); err != nil {
		t.Fatal(err)
	}
}

// Someone blocked notifies the member of nothing, by a mention, an
// @everyone or a DM; their DM counts nowhere, their mention doesn't
// count; what showed of theirs is taken back; and the block asks the den
// nothing. Unblocked, they notify again and the DM's count is back.
func TestBlockedNotifiesNothing(t *testing.T) {
	// Serial: it counts the den's requests.
	heard := &notices{}
	h, owner, member, denID, general := chatDen(t, func(m *denclient.Manager) { m.Notices = heard })
	alice := me(t, owner, denID).ID
	dm := openDM(t, owner, member, denID)
	readyDM(t, owner, member, denID, dm)
	first := send(t, owner, denID, general, "hey @bob")
	if m := heard.waitMessage(t, first.ID); m.AuthorID != alice {
		t.Fatalf("the notice names %q as its author", m.AuthorID)
	}
	waitFor(t, member, "the mention counted", func(s denclient.Status) bool { return s.Mentions == 1 })

	var mu sync.Mutex
	var asked []string
	h.lie(func(w http.ResponseWriter, r *http.Request, d http.Handler) {
		mu.Lock()
		asked = append(asked, r.Method+" "+r.URL.Path)
		mu.Unlock()
		d.ServeHTTP(w, r)
	})
	mu.Lock()
	asked = nil
	mu.Unlock()
	setBlocked(t, member, denID, alice, true)
	heard.waitSaid(t, "blocked "+alice)
	time.Sleep(200 * time.Millisecond)
	mu.Lock()
	if i := slices.IndexFunc(asked, func(a string) bool { return strings.Contains(a, "record") || strings.HasPrefix(a, "P") }); i >= 0 {
		t.Errorf("a block asked the den %q", asked)
	}
	mu.Unlock()
	h.lie(nil)

	hidden := []string{send(t, owner, denID, general, "@bob again").ID, send(t, owner, denID, general, "@everyone").ID, sendDM(t, owner, denID, dm, "psst").ID}
	viewOf(t, member, denID, "the blocked member's DM", func(v denclient.View) bool {
		return slices.ContainsFunc(v.ReadStates, func(r denproto.ReadState) bool { return r.ChannelID == dm && r.MentionCount == 1 })
	})
	if s := waitFor(t, member, "the status", connected); s.Mentions != 1 || s.DMUnread != 0 || s.DMMentions != 0 || s.Unread != 1 {
		t.Errorf("while blocked the den counts %+v", s)
	}
	heard.mu.Lock()
	for _, m := range heard.messages {
		if slices.Contains(hidden, m.ID) {
			t.Errorf("someone blocked notified the member: %+v", m)
		}
	}
	heard.mu.Unlock()

	setBlocked(t, member, denID, alice, false)
	waitFor(t, member, "the DM's count back", func(s denclient.Status) bool { return s.DMUnread == 1 && s.DMMentions == 1 })
	heard.waitMessage(t, send(t, owner, denID, general, "@bob hello").ID)
}

// A hub takes back what shows of someone just blocked, and leaves what
// shows of others.
func TestBlockingTakesBackNotifications(t *testing.T) {
	parallel(t)
	heard := &notices{}
	hub, page := newHub(t, types.Notifications{DMs: true, Mentions: true})
	_, owner, member, denID, general := chatDen(t, func(m *denclient.Manager) { m.Notices = tee{hub, heard} })
	alice := me(t, owner, denID).ID
	heard.waitMessage(t, send(t, owner, denID, general, "hey @bob").ID)
	setBlocked(t, member, denID, alice, true)
	soon(t, "the notification taken back", func() bool {
		_, _, withdrawn := page.took()
		return slices.Contains(withdrawn, denID+"/"+general)
	})
}

// A block reaches the member's other device through the record, as does an
// unblock; it survives a restart; and an older Dens of theirs that writes
// the record without it, or that updates having read past it, loses
// nothing.
func TestBlocksOnEveryDevice(t *testing.T) {
	parallel(t)
	h, owner, desk, denID, _ := chatDen(t)
	alice, bob := me(t, owner, denID).ID, me(t, desk, denID).ID
	laptop := h.client(t, noOwnDen)
	signInApproved(t, laptop, desk, denID, denclient.SignInRequest{Den: "https://example.com", Username: "bob", Password: "correct horse"}, false)
	waitFor(t, laptop, "the laptop connected", connected)

	setBlocked(t, desk, denID, alice, true)
	if !blocks(desk, denID, alice) || blocks(laptop, denID, alice) {
		t.Fatal("a block is at once on its own device alone")
	}
	writeRecord(t, desk, denID)
	soon(t, "the block on the laptop", func() bool { return blocks(laptop, denID, alice) })

	// The laptop as v1.24.0 left it: at the record's revision, without the
	// blocks. Its write takes them in first, though the revision isn't new.
	if err := denclient.LoseBlocks(laptop, denID); err != nil {
		t.Fatal(err)
	}
	writeRecord(t, laptop, denID)
	if !blocks(laptop, denID, alice) {
		t.Fatal("a device that updated read past the block")
	}

	// A device still on v1.24.0 writes the record, its entries left out.
	id, _ := denproto.ParseID(bob)
	s := &den.Session{MemberID: id}
	ctx := context.Background()
	shown, err := desk.ShowSeal(denID)
	if err != nil {
		t.Fatal(err)
	}
	seal, _ := denproto.ParseSeal(shown)
	info, _ := h.d.Info()
	open := func() (int64, map[string]json.RawMessage) {
		t.Helper()
		rec, err := h.d.Record(ctx, s)
		if err != nil {
			t.Fatal(err)
		}
		plain, err := denproto.OpenRecord(seal, info.ID, id, rec.Revision, rec.Sealed)
		if err != nil {
			t.Fatal(err)
		}
		held := map[string]json.RawMessage{}
		if err := json.Unmarshal(plain, &held); err != nil {
			t.Fatal(err)
		}
		return rec.Revision, held
	}
	revision, held := open()
	if held["blocked"] == nil {
		t.Fatalf("the record holds no blocks: %v", held)
	}
	delete(held, "blocked")
	plain, _ := json.Marshal(held)
	sealed, err := denproto.SealRecord(seal, info.ID, id, revision+1, plain)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := h.d.WriteRecord(ctx, s, denproto.RecordWrite{Revision: revision, Sealed: sealed}); err != nil {
		t.Fatal(err)
	}
	writeRecord(t, desk, denID)
	if !blocks(desk, denID, alice) {
		t.Fatal("an older Dens's write unblocked")
	}
	if _, held := open(); held["blocked"] == nil {
		t.Fatal("the next write didn't put the blocks back")
	}

	setBlocked(t, laptop, denID, alice, false)
	writeRecord(t, laptop, denID)
	soon(t, "the unblock on the desk", func() bool { return !blocks(desk, denID, alice) })
}

// Two accounts put together as one person are blocked in each den at once,
// and one unblocked alone once they're separate. The blocks outlast a
// restart, and a sign-in again, which the den had not heard of them for.
func TestBlockingAPerson(t *testing.T) {
	parallel(t)
	l := newTwoDens(t)
	ctx := context.Background()
	a := denclient.LinkedAccount{DenID: l.den1, MemberID: memberAt(t, l.bob, l.den1, "alice")}
	b := denclient.LinkedAccount{DenID: l.den2, MemberID: memberAt(t, l.bob, l.den2, "alice")}
	both := func(what string, one, two bool) {
		t.Helper()
		if blocks(l.bob, l.den1, a.MemberID) != one || blocks(l.bob, l.den2, b.MemberID) != two {
			t.Fatalf("%s: blocked %v in First Den and %v in Second Den", what, !one, !two)
		}
	}
	setBlocked(t, l.bob, l.den1, a.MemberID, true)
	if err := l.bob.LinkPeople(ctx, a, b); err != nil {
		t.Fatal(err)
	}
	both("linked after the block", true, false)
	setBlocked(t, l.bob, l.den1, a.MemberID, false)
	setBlocked(t, l.bob, l.den2, b.MemberID, true)
	both("blocked", true, true)
	l.restartBob(t)
	soon(t, "both connected", func() bool {
		return statusAt(l.bob, l.den1).State == denclient.StateConnected && statusAt(l.bob, l.den2).State == denclient.StateConnected
	})
	both("after a restart", true, true)

	laptop, stop := l.h1.clientFrom(t, newStore(t), noOwnDen)
	defer stop()
	approveBob(t, laptop, l.bob, l.den2)
	if _, err := laptop.StartOver(ctx, l.den2, "correct horse"); err != nil {
		t.Fatal(err)
	}
	soon(t, "the first device signed out of Second Den", func() bool { return statusAt(l.bob, l.den2).State == denclient.StateRevoked })
	approveBob(t, l.bob, laptop, l.den2)
	memberAt(t, l.bob, l.den2, "alice")
	both("after signing in again", true, true)

	if err := l.bob.UnlinkPerson(ctx, a); err != nil {
		t.Fatal(err)
	}
	setBlocked(t, l.bob, l.den1, a.MemberID, false)
	both("one unblocked once separate", false, true)

	if err := l.bob.SetBlocked(ctx, l.den1, memberAt(t, l.bob, l.den1, "bob"), true); !isInput(err) {
		t.Errorf("blocking one's own account: %v", err)
	}
	if err := l.bob.SetBlocked(ctx, l.den1, "nobody", true); !isInput(err) {
		t.Errorf("blocking no one: %v", err)
	}
}

// A den that's away, or that leaves someone out of its members, holds up no
// block of theirs at another: the member's own link says who they are there.
func TestBlockingAPersonAtADenAway(t *testing.T) {
	parallel(t)
	l := newTwoDens(t)
	a := denclient.LinkedAccount{DenID: l.den1, MemberID: memberAt(t, l.bob, l.den1, "alice")}
	b := denclient.LinkedAccount{DenID: l.den2, MemberID: memberAt(t, l.bob, l.den2, "alice")}
	if err := l.bob.LinkPeople(context.Background(), a, b); err != nil {
		t.Fatal(err)
	}
	down := takeDown(t, l.h2, l.bob, l.den2)
	defer down.Store(false)
	// Started again with nothing kept of the den away.
	l.restartBob(t)
	l.connected(t, l.bob, l.den1)
	setBlocked(t, l.bob, l.den1, a.MemberID, true)
	if !blocks(l.bob, l.den1, a.MemberID) || !blocks(l.bob, l.den2, b.MemberID) {
		t.Fatal("a person wasn't blocked in each den")
	}
	// One chosen there by their account alone is still checked.
	if err := l.bob.SetBlocked(context.Background(), l.den2, "424242", true); !isInput(err) {
		t.Errorf("blocking someone unknown at a den away: %v", err)
	}
}

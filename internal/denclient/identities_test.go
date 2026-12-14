package denclient_test

import (
	"context"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/Data-Corruption/dens.chat/internal/den"
	"github.com/Data-Corruption/dens.chat/internal/denclient"
	"github.com/Data-Corruption/dens.chat/internal/denproto"
)

// shortRecord has a Manager write the member's record every moment rather
// than every hour, as a development instance writes it often.
func shortRecord(m *denclient.Manager) { m.RecordEvery = 300 * time.Millisecond }

// codeOf returns what a member's Dens shows to compare codes with another.
func codeOf(t *testing.T, m *denclient.Manager, denID, member string) denclient.CodeView {
	t.Helper()
	v, err := m.Code(context.Background(), denID, member)
	if err != nil {
		t.Fatal(err)
	}
	return v
}

// Two members who start a DM write at once, neither typing a digit: each
// Dens makes the DM a key as it sends, the den keeps one, and the slower
// takes it, so both read both.
func TestDMsOpenAtOnce(t *testing.T) {
	parallel(t)
	h, owner, member, denID, _ := chatDen(t)
	dm := openDM(t, owner, member, denID)
	readyDM(t, owner, member, denID, dm)
	var wg sync.WaitGroup
	sent := make([]denclient.PageMessage, 2)
	errs := make([]error, 2)
	for i, m := range []*denclient.Manager{owner, member} {
		wg.Go(func() {
			sent[i], errs[i] = m.Send(context.Background(), denID, dm, denclient.PageSend{SendRequest: denproto.SendRequest{Nonce: denproto.Random(16), Text: "hi from " + string(rune('a'+i))}})
		})
	}
	wg.Wait()
	for i, err := range errs {
		if err != nil || sent[i].Locked != "" {
			t.Fatalf("send %d: %+v %v", i, sent[i], err)
		}
	}
	if sent[0].KeyID != sent[1].KeyID {
		t.Fatalf("the two sent under keys %s and %s", sent[0].KeyID, sent[1].KeyID)
	}
	for _, m := range []*denclient.Manager{owner, member} {
		got := history(t, m, denID, dm)
		if len(got) != 2 || got[0].Locked != "" || got[1].Locked != "" || !strings.HasPrefix(got[0].Text, "hi from") {
			t.Fatalf("history: %+v", got)
		}
	}
	var live, all int
	if err := h.s.db.QueryRow(`SELECT count(*) FILTER (WHERE retired IS NULL), count(*) FROM den_dm_keys WHERE channel_id = ?`, dm).Scan(&live, &all); err != nil ||
		live != 1 || all != 1 {
		t.Fatalf("the DM has %d keys, %d live: %v", all, live, err)
	}
}

// Comparing codes: each member's own to read out, and the other's typed
// as they read it out; own digits and wrong ones refused; a match marks
// the other verified, asking nothing of the den, and reaches the member's
// other device with the record's next write.
func TestComparingCodes(t *testing.T) {
	// Serial: 200 ms with no request proves nothing if tests beside it slow the client.
	h, owner, member, denID, _ := chatDen(t, shortRecord)
	ctx := context.Background()
	dm := openDM(t, owner, member, denID)
	readyDM(t, owner, member, denID, dm)
	alice, bob := me(t, owner, denID).ID, me(t, member, denID).ID
	aliceSees, bobSees := codeOf(t, owner, denID, bob), codeOf(t, member, denID, alice)
	if aliceSees.Verified || len(strings.ReplaceAll(aliceSees.Mine, " ", "")) != denproto.CodeDigits || strings.Count(aliceSees.Mine, " ") != 4 {
		t.Fatalf("alice's view: %+v", aliceSees)
	}
	if own := codeOf(t, owner, denID, alice); own.Mine != aliceSees.Mine {
		t.Fatalf("alice's own code %q, beside bob %q", own.Mine, aliceSees.Mine)
	}

	before := h.requests.Load()
	if _, err := owner.Compare(ctx, denID, bob, aliceSees.Mine); !isInput(err) {
		t.Fatalf("alice typing her own digits: %v", err)
	}
	if _, err := owner.Compare(ctx, denID, bob, "0000 0000 0000 0000 0000"); !isInput(err) {
		t.Fatalf("the wrong digits: %v", err)
	}
	// Bob reads out his own code, which alice types with dashes.
	got, err := owner.Compare(ctx, denID, bob, strings.ReplaceAll(bobSees.Mine, " ", "-"))
	if err != nil || !got.Verified {
		t.Fatalf("alice's comparison: %+v %v", got, err)
	}
	// Bob's devices write his record meanwhile, every moment here, as
	// alice's would every hour, whatever she did.
	time.Sleep(200 * time.Millisecond)
	if after := h.requests.Load(); after != before {
		t.Fatalf("comparing asked the den %d times", after-before)
	}
	if v, _ := owner.View(denID); !v.Identities[bob].Verified {
		t.Fatalf("bob as alice's Dens kept him: %+v", v.Identities[bob])
	}

	// Bob's second device sees his comparison once his record's written.
	laptop := h.client(t, noOwnDen, shortRecord)
	signInApproved(t, laptop, member, denID, denclient.SignInRequest{Den: "https://example.com", Username: "bob", Password: "correct horse"}, false)
	waitFor(t, laptop, "the laptop connected", connected)
	if _, err := member.Compare(ctx, denID, alice, aliceSees.Mine); err != nil {
		t.Fatal(err)
	}
	viewOf(t, laptop, denID, "alice verified on bob's laptop", func(v denclient.View) bool { return v.Identities[alice].Verified })
}

// A member who starts over shows as changed wherever others meet them,
// and their mark goes; where the other had verified them, the DM holds
// until they compare again or send anyway.
func TestKeysChangedHold(t *testing.T) {
	parallel(t)
	_, owner, member, denID, _ := chatDen(t)
	ctx := context.Background()
	dm := openDM(t, owner, member, denID)
	readyDM(t, owner, member, denID, dm)
	alice, bob := me(t, owner, denID).ID, me(t, member, denID).ID
	sendDM(t, member, denID, dm, "before")
	if _, err := owner.Compare(ctx, denID, bob, codeOf(t, member, denID, alice).Mine); err != nil {
		t.Fatal(err)
	}
	if _, err := member.StartOver(ctx, denID, "correct horse"); err != nil {
		t.Fatal(err)
	}
	v := viewOf(t, owner, denID, "bob's keys changed", func(v denclient.View) bool { return len(v.Identities[bob].Changes) == 1 })
	if k := v.Identities[bob]; k.Verified || !k.Held {
		t.Fatalf("bob as alice's Dens kept him after the change: %+v", k)
	}
	if code := codeOf(t, owner, denID, bob); code.Verified || !code.Held {
		t.Fatalf("comparing with bob after the change: %+v", code)
	}
	if _, err := owner.Send(ctx, denID, dm, denclient.PageSend{SendRequest: denproto.SendRequest{Nonce: denproto.Random(16), Text: "held"}}); !isInput(err) ||
		!strings.Contains(err.Error(), "keys changed") {
		t.Fatalf("sending while the DM holds: %v", err)
	}
	// Send anyway: nothing compared, but the DM takes messages, under a
	// key sealed to bob's new identity.
	if err := owner.SendAnyway(ctx, denID, bob); err != nil {
		t.Fatal(err)
	}
	after := sendDM(t, owner, denID, dm, "after")
	if got := history(t, member, denID, dm); len(got) != 2 || got[1].Text != "after" || got[0].Locked != "lost" || got[1].KeyID != after.KeyID {
		t.Fatalf("bob's history: %+v", got)
	}
	if code := codeOf(t, owner, denID, bob); code.Verified || code.Held {
		t.Fatalf("after sending anyway: %+v", code)
	}
	// Comparing his new code marks him again.
	if got, err := owner.Compare(ctx, denID, bob, codeOf(t, member, denID, alice).Mine); err != nil || !got.Verified {
		t.Fatalf("comparing again: %+v %v", got, err)
	}
}

// The hold stands where the other member's Dens made the DM's new key:
// nothing goes under it, a message, an edit or a reaction, until the
// member sends anyway.
func TestHoldOverTheirKey(t *testing.T) {
	parallel(t)
	_, owner, member, denID, _ := chatDen(t)
	ctx := context.Background()
	dm := openDM(t, owner, member, denID)
	readyDM(t, owner, member, denID, dm)
	alice, bob := me(t, owner, denID).ID, me(t, member, denID).ID
	mine := sendDM(t, owner, denID, dm, "before")
	if _, err := owner.Compare(ctx, denID, bob, codeOf(t, member, denID, alice).Mine); err != nil {
		t.Fatal(err)
	}
	if _, err := member.StartOver(ctx, denID, "correct horse"); err != nil {
		t.Fatal(err)
	}
	theirs := sendDM(t, member, denID, dm, "a new key")
	viewOf(t, owner, denID, "bob's keys changed, and his key", func(v denclient.View) bool {
		return v.Identities[bob].Held && slices.ContainsFunc(v.DMKeys, func(k denclient.PageKey) bool { return k.ID == theirs.KeyID })
	})
	held := func(what string, err error) {
		t.Helper()
		if !isInput(err) || !strings.Contains(err.Error(), "keys changed") {
			t.Fatalf("%s while the DM holds: %v", what, err)
		}
	}
	_, err := owner.Send(ctx, denID, dm, denclient.PageSend{SendRequest: denproto.SendRequest{Nonce: denproto.Random(16), Text: "held"}})
	held("sending", err)
	_, err = owner.Edit(ctx, denID, dm, mine.ID, denclient.PageEdit{EditRequest: denproto.EditRequest{Revision: mine.Revision, Text: "held too"}, Shown: mine.Shown})
	held("editing", err)
	_, err = owner.React(ctx, denID, dm, theirs.ID, denclient.PageReaction{Emoji: "👍", On: true})
	held("reacting", err)
	if err := owner.SendAnyway(ctx, denID, bob); err != nil {
		t.Fatal(err)
	}
	if after := sendDM(t, owner, denID, dm, "after"); after.KeyID != theirs.KeyID {
		t.Fatalf("sent anyway under %s, not bob's key %s", after.KeyID, theirs.KeyID)
	}
}

// A DM held since the other member's keys changed holds on every device of
// the member's until they compare or send anyway: one that never held, as
// a device signed in after the change, holds once it reads the record, and
// its own write lifts nothing, whichever device writes first. Send anyway
// on one lifts it on both.
func TestHoldOnEveryDevice(t *testing.T) {
	parallel(t)
	for _, holderFirst := range []bool{true, false} {
		name := map[bool]string{true: "the holding device writes first", false: "the new device writes first"}[holderFirst]
		t.Run(name, func(t *testing.T) {
			parallel(t)
			h, desk, member, denID, _ := chatDen(t)
			ctx := context.Background()
			dm := openDM(t, desk, member, denID)
			readyDM(t, desk, member, denID, dm)
			alice, bob := me(t, desk, denID).ID, me(t, member, denID).ID
			sendDM(t, member, denID, dm, "before")
			if _, err := desk.Compare(ctx, denID, bob, codeOf(t, member, denID, alice).Mine); err != nil {
				t.Fatal(err)
			}
			if _, err := member.StartOver(ctx, denID, "correct horse"); err != nil {
				t.Fatal(err)
			}
			viewOf(t, desk, denID, "bob held on alice's desk", func(v denclient.View) bool { return v.Identities[bob].Held })
			// Each write pulls what the other device wrote first, so what a
			// device holds after it is what the merge made.
			write := func(m *denclient.Manager) {
				t.Helper()
				if err := denclient.WriteRecord(m, denID); err != nil {
					t.Fatal(err)
				}
			}
			holds := func(what string, m *denclient.Manager) {
				t.Helper()
				if v, _ := m.View(denID); !v.Identities[bob].Held {
					t.Fatalf("%s: bob isn't held: %+v", what, v.Identities[bob])
				}
				_, err := m.Send(ctx, denID, dm, denclient.PageSend{SendRequest: denproto.SendRequest{Nonce: denproto.Random(16), Text: "held"}})
				if !isInput(err) || !strings.Contains(err.Error(), "keys changed") {
					t.Fatalf("%s: sending while the DM holds: %v", what, err)
				}
			}

			if holderFirst {
				write(desk)
			}
			laptop := h.client(t, noOwnDen)
			signInApproved(t, laptop, desk, denID, denclient.SignInRequest{Den: "https://example.com", Username: "alice", Password: "correct horse"}, false)
			waitFor(t, laptop, "the laptop connected", connected)
			if holderFirst {
				viewOf(t, laptop, denID, "bob held on the laptop, from the record", func(v denclient.View) bool { return v.Identities[bob].Held })
				write(laptop)
				write(desk)
			} else {
				// The den holds no record yet: the laptop keeps bob unheld,
				// as it can't know, and writes so.
				viewOf(t, laptop, denID, "bob kept on the laptop", func(v denclient.View) bool { _, ok := v.Identities[bob]; return ok })
				write(laptop)
				write(desk)
				holds("the desk after the laptop wrote", desk)
				write(laptop)
			}
			holds("the desk", desk)
			holds("the laptop", laptop)

			chooser, other := laptop, desk
			if !holderFirst {
				chooser, other = desk, laptop
			}
			if err := chooser.SendAnyway(ctx, denID, bob); err != nil {
				t.Fatal(err)
			}
			write(chooser)
			write(other)
			for what, m := range map[string]*denclient.Manager{"the desk": desk, "the laptop": laptop} {
				if v, _ := m.View(denID); v.Identities[bob].Held {
					t.Fatalf("%s after Send anyway on one: %+v", what, v.Identities[bob])
				}
				sendDM(t, m, denID, dm, "after, from "+what)
			}
		})
	}
}

// The keys a den gives for a member as a Dens makes a DM's key must hash
// to the identity kept for them: a den that swaps in others, naming the
// same identity, gets no key made, and nothing sent.
func TestDMKeysForTheIdentityKept(t *testing.T) {
	parallel(t)
	h, owner, member, denID, _ := chatDen(t)
	dm := openDM(t, owner, member, denID)
	readyDM(t, owner, member, denID, dm)
	swapKeys(t, h, me(t, member, denID).ID)
	_, err := owner.Send(context.Background(), denID, dm, denclient.PageSend{SendRequest: denproto.SendRequest{Nonce: denproto.Random(16), Text: "to the den's keys"}})
	if !isInput(err) || !strings.Contains(err.Error(), "keys just changed") {
		t.Fatalf("sending with keys that aren't bob's identity: %v", err)
	}
	var keys int
	if err := h.s.db.QueryRow(`SELECT count(*) FROM den_dm_keys WHERE channel_id = ?`, dm).Scan(&keys); err != nil || keys != 0 {
		t.Fatalf("the DM has %d keys: %v", keys, err)
	}
}

// swapKeys has the den give another identity's keys for a member, while
// it names the identity they published.
func swapKeys(t *testing.T, h *denHost, member string) {
	t.Helper()
	info, _ := h.d.Info()
	other, err := denproto.DeriveIdentity(denproto.NewSeal(), info.ID)
	if err != nil {
		t.Fatal(err)
	}
	defer other.Close()
	pub := other.Public()
	id, _ := denproto.ParseID(member)
	if res, err := h.s.db.Exec(`UPDATE den_identities SET kem = ?, sig = ? WHERE member_id = ?`, []byte(pub.KEM), []byte(pub.Sig), id); err != nil {
		t.Fatal(err)
	} else if n, _ := res.RowsAffected(); n != 1 {
		t.Fatalf("swapped %d members' keys", n)
	}
}

// A DM whose key both members checked before v1.9.0 reads and sends as it
// did: messages go out under that key, sealed with each member's copy
// under their seal, and no new key is made for it.
func TestLegacyDMs(t *testing.T) {
	parallel(t)
	h, owner, member, denID, _ := chatDen(t)
	dm := openDM(t, owner, member, denID)
	readyDM(t, owner, member, denID, dm)
	info, _ := h.d.Info()
	channel, _ := denproto.ParseID(dm)
	res, err := h.s.db.Exec(`INSERT INTO den_dm_keys (channel_id, started_by, started_at, stage) VALUES (?, ?, 1, 'revealed')`, channel, me(t, owner, denID).ID)
	if err != nil {
		t.Fatal(err)
	}
	id, _ := res.LastInsertId()
	key := denproto.Random(denproto.DMKeySize)
	var checks []denproto.DMKeyCheck
	copies := map[string]denproto.Bytes{}
	for _, m := range []*denclient.Manager{owner, member} {
		shown, err := m.ShowSeal(denID)
		if err != nil {
			t.Fatal(err)
		}
		seal, _ := denproto.ParseSeal(shown)
		who, _ := denproto.ParseID(me(t, m, denID).ID)
		sealed, err := denproto.SealDMKey(seal, info.ID, channel, id, who, key)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := h.s.db.Exec(`INSERT INTO den_dm_key_members (key_id, member_id, sealed, checked_at) VALUES (?, ?, ?, 2)`, id, who, sealed); err != nil {
			t.Fatal(err)
		}
		copies[denproto.FormatID(who)] = sealed
		checks = append(checks, denproto.DMKeyCheck{MemberID: denproto.FormatID(who), At: 2})
	}
	// Each member's Dens hears of it as the den sent it before v1.9.0.
	for who, sealed := range copies {
		k := denproto.DMKey{ID: denproto.FormatID(id), ChannelID: dm, StartedBy: me(t, owner, denID).ID, StartedAt: 1,
			Stage: denproto.StageRevealed, Checks: checks, Sealed: sealed}
		whoID, _ := denproto.ParseID(who)
		if err := h.d.Hub.Publish(denproto.EventDMKey, k, den.OnlyMember(whoID)); err != nil {
			t.Fatal(err)
		}
	}
	for _, m := range []*denclient.Manager{owner, member} {
		viewOf(t, m, denID, "the key from before", func(v denclient.View) bool {
			for _, k := range v.DMKeys {
				if k.ID == denproto.FormatID(id) && len(k.Checks) == 2 && !k.Signed {
					return true
				}
			}
			return false
		})
	}
	a := sendDM(t, owner, denID, dm, "as it did")
	b := sendDM(t, member, denID, dm, "and back")
	if a.KeyID != denproto.FormatID(id) || b.KeyID != a.KeyID {
		t.Fatalf("sent under %s and %s, not the key from before", a.KeyID, b.KeyID)
	}
	for _, m := range []*denclient.Manager{owner, member} {
		if got := history(t, m, denID, dm); len(got) != 2 || got[0].Text != "as it did" || got[1].Text != "and back" {
			t.Fatalf("history: %+v", got)
		}
	}
	var signed int
	h.s.db.QueryRow(`SELECT count(*) FROM den_dm_keys WHERE statement IS NOT NULL`).Scan(&signed)
	if signed != 0 {
		t.Fatalf("%d keys were made for a DM that has one", signed)
	}
}

// A record on the den that doesn't open with the member's seal, as junk a
// den could hold, is written over with what this device kept, rather than
// stopping every write after it.
func TestRecordThatDoesntOpen(t *testing.T) {
	parallel(t)
	h, owner, member, denID, _ := chatDen(t, shortRecord)
	dm := openDM(t, owner, member, denID)
	readyDM(t, owner, member, denID, dm)
	alice, bob := me(t, owner, denID).ID, me(t, member, denID).ID
	id, _ := denproto.ParseID(bob)
	s := &den.Session{MemberID: id}
	ctx := context.Background()
	deadline := time.Now().Add(10 * time.Second)
	var rec denproto.Record
	for {
		var err error
		if rec, err = h.d.Record(ctx, s); err != nil {
			t.Fatal(err)
		}
		if rec.Revision > 0 || time.Now().After(deadline) {
			break
		}
		time.Sleep(50 * time.Millisecond)
	}
	if rec.Revision == 0 {
		t.Fatal("bob's Dens never wrote his record")
	}
	junk, err := h.d.WriteRecord(ctx, s, denproto.RecordWrite{Revision: rec.Revision, Sealed: denproto.Random(16<<10 + 40)})
	if err != nil {
		t.Fatal(err)
	}
	shown, err := member.ShowSeal(denID)
	if err != nil {
		t.Fatal(err)
	}
	seal, _ := denproto.ParseSeal(shown)
	info, _ := h.d.Info()
	for deadline = time.Now().Add(10 * time.Second); ; time.Sleep(50 * time.Millisecond) {
		rec, err = h.d.Record(ctx, s)
		if err != nil {
			t.Fatal(err)
		}
		if rec.Revision > junk.Revision {
			break
		}
		if time.Now().After(deadline) {
			t.Fatalf("the junk record stays at revision %d", rec.Revision)
		}
	}
	plain, err := denproto.OpenRecord(seal, info.ID, id, rec.Revision, rec.Sealed)
	if err != nil || !strings.Contains(string(plain), `"`+alice+`"`) {
		t.Fatalf("the record written over the junk: %q %v", plain, err)
	}
}

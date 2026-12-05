package den

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"slices"
	"strings"
	"testing"

	"github.com/Data-Corruption/dens.chat/internal/denproto"
)

// signLink makes a proved write of a link key over a revision, as a client
// makes one: the key's claim to the member under an identity, that
// identity's signature, and the copy sealed with seal for the next
// revision. Tests give it what no client would, to make proofs that fail.
func signLink(t *testing.T, denID []byte, member int64, id *denproto.IdentityKeys, seal []byte, revision int64, seed []byte, count int64) denproto.LinkWrite {
	t.Helper()
	key := denproto.LinkPublic(seed)
	claim, err := denproto.SignLinkClaim(seed, denID, member, id.Public().Hash())
	if err != nil {
		t.Fatal(err)
	}
	ack, err := id.SignLink(denID, member, key)
	if err != nil {
		t.Fatal(err)
	}
	copied, err := denproto.SealLinkCopy(seal, denID, member, revision+1, seed, count)
	if err != nil {
		t.Fatal(err)
	}
	return denproto.LinkWrite{Revision: revision, Linked: true, Count: count, Key: key, LinkSig: claim, IDSig: ack, Copy: copied}
}

// linkWrite is signLink for a member of this den, with the identity and
// seal their client holds.
func (f *fixture) linkWrite(member, revision int64, seed []byte, count int64) denproto.LinkWrite {
	f.t.Helper()
	info, _ := f.d.Info()
	return signLink(f.t, info.ID, member, f.identityOf(member), f.seals[member], revision, seed, count)
}

// writeLink writes a member's link, failing the test on a refusal.
func (f *fixture) writeLink(s *Session, w denproto.LinkWrite) denproto.Link {
	f.t.Helper()
	l, err := f.d.WriteLink(context.Background(), s, w)
	if err != nil {
		f.t.Fatalf("member %d's link over revision %d: %v", s.MemberID, w.Revision, err)
	}
	return l
}

// linkRow is a member's row as the den keeps it: its revision, switch and
// count, and how many of the five proof columns aren't NULL.
type linkRow struct {
	revision, count int64
	linked          bool
	set             int
}

func (f *fixture) linkRow(member int64) (linkRow, bool) {
	f.t.Helper()
	var r linkRow
	err := f.db.QueryRow(`SELECT revision, linked, key_count, (link_key IS NOT NULL) + (link_sig IS NOT NULL) + (id_sig IS NOT NULL)
		+ (maker IS NOT NULL) + (sealed IS NOT NULL) FROM den_links WHERE member_id = ?`, member).Scan(&r.revision, &r.linked, &r.count, &r.set)
	if errors.Is(err, sql.ErrNoRows) {
		return r, false
	}
	if err != nil {
		f.t.Fatal(err)
	}
	return r, true
}

// A member's row is written over the revision read, and a write over
// another is refused before anything else in it is checked. A proved row
// keeps the identity the den holds as its maker, and the copy as it came;
// an off row and one on with the count alone hold none of the five.
func TestLinkWrites(t *testing.T) {
	f, _, bob := chatFixture(t)
	ctx := context.Background()
	info, _ := f.d.Info()
	if l, err := f.d.Link(ctx, bob); err != nil || l.Revision != 0 || l.Linked || l.Count != 0 || l.Proof != nil || l.Copy != nil {
		t.Fatalf("before the first write: %+v %v", l, err)
	}
	f.publish(bob.MemberID)
	id := f.identityOf(bob.MemberID).Public()
	seed := denproto.NewLinkSeed()
	l := f.writeLink(bob, f.linkWrite(bob.MemberID, 0, seed, 3))
	if l.Revision != 1 || !l.Linked || l.Count != 3 || l.Proof == nil || !l.Proof.Verify(info.ID, bob.MemberID, id.Hash()) ||
		!bytes.Equal(l.Proof.Maker.KEMHash, denproto.KEMHash(id.KEM)) || !bytes.Equal(l.Proof.Maker.Sig, id.Sig) {
		t.Fatalf("the first write: %+v", l)
	}
	read, err := f.d.Link(ctx, bob)
	if err != nil || read.Revision != 1 || !read.Linked || read.Count != 3 || !sameProof(read.Proof, l.Proof) || !bytes.Equal(read.Copy, l.Copy) {
		t.Fatalf("the row read back: %+v %v", read, err)
	}
	opened, count, err := denproto.OpenLinkCopy(f.seals[bob.MemberID], info.ID, bob.MemberID, read.Revision, read.Copy)
	if err != nil || !bytes.Equal(opened, seed) || count != 3 {
		t.Fatalf("the copy doesn't open as bob sealed it: %d %v", count, err)
	}
	if r, _ := f.linkRow(bob.MemberID); r != (linkRow{revision: 1, linked: true, count: 3, set: 5}) {
		t.Fatalf("the proved row: %+v", r)
	}

	// A stale revision is refused first, a proof that wouldn't check too,
	// so the device reads again rather than giving up.
	_, err = f.d.WriteLink(ctx, bob, f.linkWrite(bob.MemberID, 0, seed, 3))
	wantCode(t, err, denproto.CodeEditConflict)
	bad := f.linkWrite(bob.MemberID, 0, seed, 3)
	bad.IDSig = denproto.Random(denproto.SignatureSize)
	_, err = f.d.WriteLink(ctx, bob, bad)
	wantCode(t, err, denproto.CodeEditConflict)
	short := f.linkWrite(bob.MemberID, 1, seed, 3)
	short.Copy = nil
	for name, w := range map[string]denproto.LinkWrite{
		"a revision below 0":       {Revision: -1},
		"an off row with a count":  {Revision: 1, Count: 3},
		"an off row with a key":    {Revision: 1, Key: l.Proof.Key},
		"on with no count":         {Revision: 1, Linked: true},
		"a count past the ceiling": {Revision: 1, Linked: true, Count: denproto.MaxLinkCount + 1},
		"a proof with no copy":     short,
	} {
		if _, err := f.d.WriteLink(ctx, bob, w); !denproto.IsCode(err, denproto.CodeInvalidField) {
			t.Errorf("%s: %v", name, err)
		}
	}

	// Off: the switch alone.
	if l := f.writeLink(bob, denproto.LinkWrite{Revision: 1}); l.Revision != 2 || l.Linked || l.Count != 0 || l.Proof != nil || l.Copy != nil {
		t.Fatalf("off: %+v", l)
	}
	if r, _ := f.linkRow(bob.MemberID); r != (linkRow{revision: 2}) {
		t.Fatalf("the off row: %+v", r)
	}
	// On with the count alone: the switch and the count.
	if l := f.writeLink(bob, denproto.LinkWrite{Revision: 2, Linked: true, Count: 4}); l.Revision != 3 || !l.Linked || l.Count != 4 || l.Proof != nil || l.Copy != nil {
		t.Fatalf("on with the count alone: %+v", l)
	}
	if r, _ := f.linkRow(bob.MemberID); r != (linkRow{revision: 3, linked: true, count: 4}) {
		t.Fatalf("the row on with the count alone: %+v", r)
	}
	// A count below the row's is taken: the den doesn't compare them.
	if l := f.writeLink(bob, f.linkWrite(bob.MemberID, 3, seed, 2)); l.Revision != 4 || l.Count != 2 || l.Proof == nil {
		t.Fatalf("a lower count: %+v", l)
	}
}

// A proof checks against the identity the member publishes now: one made
// for another member, at another den or by another identity is refused,
// as is any from a member who has published none, and the row stays as it
// was.
func TestLinkProofsThatFail(t *testing.T) {
	f, owner, bob := chatFixture(t)
	ctx := context.Background()
	info, _ := f.d.Info()
	carol := f.member(owner, "carol")
	seed := denproto.NewLinkSeed()
	_, err := f.d.WriteLink(ctx, bob, f.linkWrite(bob.MemberID, 0, seed, 1))
	wantCode(t, err, denproto.CodeInvalidField)

	f.publish(bob.MemberID)
	f.publish(carol.MemberID)
	stranger, err := denproto.DeriveIdentity(denproto.NewSeal(), info.ID)
	if err != nil {
		t.Fatal(err)
	}
	defer stranger.Close()
	for name, w := range map[string]denproto.LinkWrite{
		"carol's":            f.linkWrite(carol.MemberID, 0, seed, 1),
		"another den's":      signLink(t, denproto.Random(denproto.IDSize), bob.MemberID, f.identityOf(bob.MemberID), f.seals[bob.MemberID], 0, seed, 1),
		"another identity's": signLink(t, info.ID, bob.MemberID, stranger, f.seals[bob.MemberID], 0, seed, 1),
	} {
		if _, err := f.d.WriteLink(ctx, bob, w); !denproto.IsCode(err, denproto.CodeInvalidField) {
			t.Errorf("%s: %v", name, err)
		}
	}
	if r, ok := f.linkRow(bob.MemberID); ok {
		t.Fatalf("a refused write left a row: %+v", r)
	}
	// The same key, as bob's client signs it, goes in.
	f.writeLink(bob, f.linkWrite(bob.MemberID, 0, seed, 1))
}

// One account holds a key in a den: another's write of it is refused and
// the first keeps it, writing it again as it likes, until its row lets it
// go.
func TestLinkTaken(t *testing.T) {
	f, owner, bob := chatFixture(t)
	ctx := context.Background()
	carol := f.member(owner, "carol")
	f.publish(bob.MemberID)
	f.publish(carol.MemberID)
	seed := denproto.NewLinkSeed()
	first := f.writeLink(bob, f.linkWrite(bob.MemberID, 0, seed, 1))
	_, err := f.d.WriteLink(ctx, carol, f.linkWrite(carol.MemberID, 0, seed, 1))
	wantCode(t, err, denproto.CodeLinkTaken)
	if r, ok := f.linkRow(carol.MemberID); ok {
		t.Fatalf("carol's refused write left a row: %+v", r)
	}
	if l, _ := f.d.Link(ctx, bob); l.Revision != 1 || !sameProof(l.Proof, first.Proof) {
		t.Fatalf("bob's row after carol's write: %+v", l)
	}
	if m, _ := f.d.Member(ctx, bob.MemberID); !sameProof(m.Link, first.Proof) {
		t.Fatalf("bob's record after carol's write: %+v", m.Link)
	}
	f.writeLink(bob, f.linkWrite(bob.MemberID, 1, seed, 1))
	f.writeLink(carol, f.linkWrite(carol.MemberID, 0, denproto.NewLinkSeed(), 1))
	f.writeLink(bob, denproto.LinkWrite{Revision: 2})
	f.writeLink(carol, f.linkWrite(carol.MemberID, 1, seed, 1))

	// The index refuses a key that got past the check with the same error.
	_, err = f.db.Exec(`INSERT INTO den_links (member_id, revision, linked, key_count, link_key, link_sig, id_sig, maker, sealed, updated_at)
		VALUES (?, 1, 1, 1, ?, ?, ?, ?, ?, 0)`, owner.MemberID, []byte(denproto.LinkPublic(seed)), denproto.Random(64), denproto.Random(64),
		denproto.Random(64), denproto.Random(denproto.LinkCopySize))
	wantCode(t, linkWriteError(err), denproto.CodeLinkTaken)
}

// Starting over clears a proof, which names the identity the old seal
// made, and the copy it sealed, at the row's next revision, keeping the
// switch and the count, and everyone hears the member without it; a row
// with no proof stays as it was.
func TestLinkStartOver(t *testing.T) {
	f, owner, bob := chatFixture(t)
	ctx := context.Background()
	info, _ := f.d.Info()
	carol := f.member(owner, "carol")
	dave := f.member(owner, "dave")
	f.publish(bob.MemberID)
	seed := denproto.NewLinkSeed()
	f.writeLink(bob, f.linkWrite(bob.MemberID, 0, seed, 5))
	f.writeLink(carol, denproto.LinkWrite{Revision: 0, Linked: true, Count: 2})
	f.writeLink(dave, denproto.LinkWrite{Revision: 0})
	sub, _, _, _ := f.d.Hub.Subscribe(owner.MemberID, true, "", 0)
	defer f.d.Hub.Unsubscribe(sub)
	before := f.sync(owner)
	for name, s := range map[string]*Session{"bob": bob, "carol": carol, "dave": dave} {
		seal := denproto.NewSeal()
		check, _ := denproto.SealCheck(seal, info.ID)
		if _, err := f.d.StartOver(ctx, s, denproto.StartOverRequest{Verifier: f.verifier(name, "password"), SealCheck: check}); err != nil {
			t.Fatalf("%s starts over: %v", name, err)
		}
		f.seals[s.MemberID] = seal
	}
	for s, want := range map[*Session]linkRow{bob: {revision: 2, linked: true, count: 5}, carol: {revision: 1, linked: true, count: 2}, dave: {revision: 1}} {
		if r, _ := f.linkRow(s.MemberID); r != want {
			t.Errorf("member %d's row after starting over: %+v, want %+v", s.MemberID, r, want)
		}
	}
	for {
		heard := nextEvent[denproto.Member](t, sub, denproto.EventMemberUpdated)
		if heard.ID == sid(bob) {
			if heard.Link != nil {
				t.Fatalf("alice heard bob still linked: %+v", heard.Link)
			}
			break
		}
	}
	r, err := f.d.snapshot(ctx, owner.MemberID, true, 0, &membersCursor{epoch: before.Epoch, version: before.Version})
	if err != nil {
		t.Fatal(err)
	}
	if i := slices.IndexFunc(r.Members, func(m denproto.Member) bool { return m.ID == sid(bob) }); r.Sync.MembersSince == nil || i < 0 || r.Members[i].Link != nil {
		t.Fatalf("bob in the members changed since: %+v", r.Members)
	}
	// The new seal's identity links the same key again.
	f.publish(bob.MemberID)
	if l := f.writeLink(bob, f.linkWrite(bob.MemberID, 2, seed, 5)); l.Revision != 3 || l.Proof == nil {
		t.Fatalf("linked again: %+v", l)
	}
}

// Leaving, a removal and a ban each delete the member's row, and one who
// comes back starts from none.
func TestLinkGoesWithTheMember(t *testing.T) {
	f, owner, bob := chatFixture(t)
	ctx := context.Background()
	carol := f.member(owner, "carol")
	dave := f.member(owner, "dave")
	for _, s := range []*Session{bob, carol, dave} {
		f.publish(s.MemberID)
		f.writeLink(s, f.linkWrite(s.MemberID, 0, denproto.NewLinkSeed(), 1))
	}
	if err := f.d.Leave(ctx, bob); err != nil {
		t.Fatal(err)
	}
	if err := f.d.Remove(ctx, owner, sid(carol), denproto.RemoveRequest{}); err != nil {
		t.Fatal(err)
	}
	if err := f.d.Remove(ctx, owner, sid(dave), denproto.RemoveRequest{Ban: true}); err != nil {
		t.Fatal(err)
	}
	for _, s := range []*Session{bob, carol, dave} {
		if r, ok := f.linkRow(s.MemberID); ok {
			t.Errorf("member %d's row after they went: %+v", s.MemberID, r)
		}
		if m, _ := f.d.Member(ctx, s.MemberID); m.Link != nil {
			t.Errorf("member %d shows a link after they went", s.MemberID)
		}
	}
	joined, err := f.joinAs(f.invite(owner, 1).Code, "bob", "password", newDevice(), f.seals[bob.MemberID])
	if err != nil {
		t.Fatal(err)
	}
	back, _ := f.d.Authenticate(ctx, joined.Token)
	if l, err := f.d.Link(ctx, back); err != nil || l.Revision != 0 || l.Linked {
		t.Fatalf("bob's row as he comes back: %+v %v", l, err)
	}
}

// A linked member's proof reaches everyone: in ready, as member.updated,
// among the members changed since a cursor and fetched alone. Their own
// sessions alone hear each revision, and a write that changes nothing
// shown tells nobody else.
func TestLinkIsShown(t *testing.T) {
	f, owner, bob := chatFixture(t)
	ctx := context.Background()
	f.publish(bob.MemberID)
	start := f.sync(owner)
	mine, _, _, _ := f.d.Hub.Subscribe(bob.MemberID, false, "", 0)
	defer f.d.Hub.Unsubscribe(mine)
	theirs, _, _, _ := f.d.Hub.Subscribe(owner.MemberID, true, "", 0)
	defer f.d.Hub.Unsubscribe(theirs)
	seed := denproto.NewLinkSeed()
	l := f.writeLink(bob, f.linkWrite(bob.MemberID, 0, seed, 1))
	if u := nextEvent[denproto.LinkUpdated](t, mine, denproto.EventLinkUpdated); u.Revision != 1 {
		t.Fatalf("bob's sessions heard %+v", u)
	}

	bobIn := func(members []denproto.Member) *denproto.LinkProof {
		t.Helper()
		i := slices.IndexFunc(members, func(m denproto.Member) bool { return m.ID == sid(bob) })
		if i < 0 {
			t.Fatal("bob isn't among the members")
		}
		return members[i].Link
	}
	snap, err := f.d.snapshot(ctx, owner.MemberID, true, 0, nil)
	if err != nil || !sameProof(bobIn(snap.Members), l.Proof) {
		t.Fatalf("bob in alice's ready: %v", err)
	}
	if own, err := f.d.snapshot(ctx, bob.MemberID, false, 0, nil); err != nil || !sameProof(own.Me.Link, l.Proof) {
		t.Fatalf("bob's own record in his ready: %v", err)
	}
	away, err := f.d.snapshot(ctx, owner.MemberID, true, 0, &membersCursor{epoch: start.Epoch, version: start.Version})
	if err != nil || away.Sync.MembersSince == nil || len(away.Members) != 1 || !sameProof(bobIn(away.Members), l.Proof) {
		t.Fatalf("the members changed since alice was away: %+v %v", away.Members, err)
	}
	if p, err := f.d.Profile(ctx, owner, sid(bob)); err != nil || !sameProof(p.Link, l.Proof) {
		t.Fatalf("bob fetched alone: %v", err)
	}

	// The same key and signatures with a new copy show nothing new.
	before := f.version()
	f.writeLink(bob, f.linkWrite(bob.MemberID, 1, seed, 1))
	if f.version() != before {
		t.Fatal("a write that changed nothing shown is in the change log")
	}
	if u := nextEvent[denproto.LinkUpdated](t, mine, denproto.EventLinkUpdated); u.Revision != 2 {
		t.Fatalf("bob's sessions heard %+v", u)
	}
	f.writeLink(bob, denproto.LinkWrite{Revision: 2, Linked: true, Count: 1})
	if f.version() == before {
		t.Fatal("clearing the proof isn't in the change log")
	}

	// Alice heard bob linked, then not, and no revision of his row.
	f.send(owner, f.newChannel(owner, "general", denproto.ChannelRequest{}).ID, "marker")
	var heard []*denproto.LinkProof
	for e := range theirs.Events {
		if e.T == denproto.EventLinkUpdated {
			t.Fatal("alice heard of bob's row")
		}
		if e.T == denproto.EventMemberUpdated {
			var m denproto.Member
			if err := json.Unmarshal(e.D, &m); err != nil {
				t.Fatal(err)
			}
			heard = append(heard, m.Link)
		}
		if e.T == denproto.EventMessageCreated {
			break
		}
	}
	if len(heard) != 2 || !sameProof(heard[0], l.Proof) || heard[1] != nil {
		t.Fatalf("alice heard bob as %+v", heard)
	}
}

// member118 is a member as v1.18.0's client decoded one, knowing nothing
// of the link.
type member118 struct {
	ID          string             `json:"id"`
	Username    string             `json:"username"`
	DisplayName string             `json:"display_name"`
	Role        string             `json:"role"`
	JoinedAt    int64              `json:"joined_at"`
	LeftAt      int64              `json:"left_at,omitempty"`
	Bio         string             `json:"bio,omitempty"`
	Avatar      denproto.Image     `json:"avatar,omitzero"`
	Banner      denproto.Image     `json:"banner,omitzero"`
	Identity    string             `json:"identity,omitempty"`
	NameStyle   denproto.NameStyle `json:"name_style,omitzero"`
	Status      string             `json:"status,omitempty"`
	StatusUntil int64              `json:"status_until,omitempty"`
	RoleIDs     []string           `json:"role_ids,omitempty"`
}

// A linked member, as member.updated and ready carry them, decodes as
// v1.18.0's client decoded a member, with everything it knew as it was.
func TestV118ClientReadsALinkedMember(t *testing.T) {
	f, owner, bob := chatFixture(t)
	ctx := context.Background()
	f.publish(bob.MemberID)
	sub, _, _, _ := f.d.Hub.Subscribe(owner.MemberID, true, "", 0)
	defer f.d.Hub.Unsubscribe(sub)
	f.writeLink(bob, f.linkWrite(bob.MemberID, 0, denproto.NewLinkSeed(), 1))
	want, err := f.d.Member(ctx, bob.MemberID)
	if err != nil || want.Link == nil {
		t.Fatalf("bob: %+v %v", want, err)
	}
	check := func(what string, raw []byte) {
		t.Helper()
		if !strings.Contains(string(raw), `"link":`) {
			t.Fatalf("%s carries no link: %s", what, raw)
		}
		var got member118
		if err := json.Unmarshal(raw, &got); err != nil {
			t.Fatalf("%s as v1.18.0 reads it: %v", what, err)
		}
		if got.ID != want.ID || got.Username != want.Username || got.DisplayName != want.DisplayName || got.Role != want.Role ||
			got.JoinedAt != want.JoinedAt || got.Identity != want.Identity || got.Identity == "" {
			t.Errorf("%s as v1.18.0 reads it is %+v", what, got)
		}
		strict := json.NewDecoder(bytes.NewReader(raw))
		strict.DisallowUnknownFields()
		if err := strict.Decode(&member118{}); err == nil {
			t.Errorf("%s, read refusing unknown fields, has nothing new", what)
		}
	}
	check("member.updated", nextEvent[json.RawMessage](t, sub, denproto.EventMemberUpdated))
	snap, err := f.d.snapshot(ctx, owner.MemberID, true, 0, nil)
	if err != nil {
		t.Fatal(err)
	}
	ready, err := json.Marshal(snap)
	if err != nil {
		t.Fatal(err)
	}
	var parts struct {
		Members []json.RawMessage `json:"members"`
	}
	if err := json.Unmarshal(ready, &parts); err != nil {
		t.Fatal(err)
	}
	i := slices.IndexFunc(snap.Members, func(m denproto.Member) bool { return m.ID == sid(bob) })
	if i < 0 || len(parts.Members) != len(snap.Members) {
		t.Fatalf("ready's members: %d of %d", len(parts.Members), len(snap.Members))
	}
	check("ready's member", parts.Members[i])
}

package denclient

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/Data-Corruption/dens.chat/internal/build"
	"github.com/Data-Corruption/dens.chat/internal/denproto"
	"github.com/Data-Corruption/dens.chat/internal/platform/database"
	"github.com/Data-Corruption/dens.chat/internal/platform/database/vaultstore"
	"github.com/Data-Corruption/dens.chat/internal/vault"
	"github.com/Data-Corruption/dens.chat/pkg/xlog"

	"github.com/coder/websocket"
)

// The table a device decides a den's row by, row by row in its order: off
// at any revision; on below the revision remembered, a replay, which is no
// answer; on from a copy that opened, which settles against the install's
// key; and anything else, which takes what's remembered for the den, or
// else the install's answer. An owed off writes off over all but an off
// row; the settings' switch and Reset link decide as their own.
func TestTheLinkDecisionTable(t *testing.T) {
	low, high := bytes.Repeat([]byte{1}, denproto.LinkKeySize), bytes.Repeat([]byte{2}, denproto.LinkKeySize)
	on := func(rev int64) denproto.Link {
		return denproto.Link{Revision: rev, Linked: true, Count: 3, Proof: &denproto.LinkProof{}}
	}
	opened := func(f linkFacts, key []byte, count int64, verifies bool) linkFacts {
		f.opened, f.openKey, f.openCount, f.verifies = true, key, count, verifies
		return f
	}
	held := func(f linkFacts, key []byte, count int64) linkFacts {
		f.key, f.count = key, count
		return f
	}
	sealed := linkFacts{sealed: true, answer: true}
	for _, c := range []struct {
		name  string
		f     linkFacts
		class linkClass
		take  bool
		write linkWriteKind
	}{
		{"off", linkFacts{row: denproto.Link{Revision: 4}, sealed: true, answer: true}, rowOff, false, writeNothing},
		{"off below the revision remembered", linkFacts{row: denproto.Link{Revision: 2}, kept: linkKept{Revision: 9, Answer: answerOn}, sealed: true},
			rowOff, false, writeNothing},
		{"no row, remembered on", linkFacts{kept: linkKept{Answer: answerOn}, sealed: true}, rowNone, false, writeOwn},
		{"no row, remembered off", linkFacts{kept: linkKept{Answer: answerOff}, sealed: true, answer: true}, rowNone, false, writeOff},
		{"no row, nothing remembered, the install on", sealed, rowNone, false, writeOwn},
		{"no row, nothing remembered, the install on, no seal", linkFacts{answer: true}, rowNone, false, writeNothing},
		{"no row, nothing remembered, the install off", linkFacts{sealed: true}, rowNone, false, writeOff},
		{"a replay, though its copy opens", opened(linkFacts{row: on(3), kept: linkKept{Revision: 5, Answer: answerOn}, sealed: true}, high, 9, true),
			rowNone, false, writeOwn},
		{"on, the install holding none", opened(linkFacts{row: on(3), sealed: true}, low, 1, true), rowOn, true, writeNothing},
		{"on, the den's key the higher count", held(opened(linkFacts{row: on(3), sealed: true}, low, 4, true), high, 3), rowOn, true, writeNothing},
		{"on, one count, the den's key the higher", held(opened(linkFacts{row: on(3), sealed: true}, high, 3, true), low, 3), rowOn, true, writeNothing},
		{"on, the install's the higher", held(opened(linkFacts{row: on(3), sealed: true}, high, 3, true), low, 4), rowOn, false, writeOwn},
		{"on, the same key, a proof that doesn't check now", held(opened(linkFacts{row: on(3), sealed: true}, low, 3, false), low, 3),
			rowOn, false, writeOwn},
		{"on, taken, a proof that doesn't check now", opened(linkFacts{row: on(3), sealed: true}, low, 3, false), rowOn, true, writeOwn},
		{"on, settled", held(opened(linkFacts{row: on(3), sealed: true}, low, 3, true), low, 3), rowOn, false, writeNothing},
		{"on, a copy that doesn't open", linkFacts{row: on(3), kept: linkKept{Answer: answerOn}, sealed: true}, rowNone, false, writeOwn},
		{"on, a copy that doesn't open, remembered off", linkFacts{row: on(3), kept: linkKept{Answer: answerOff}, sealed: true}, rowNone, false, writeOff},
		{"on with no proof, nothing remembered", linkFacts{row: denproto.Link{Revision: 2, Linked: true, Count: 1}, sealed: true, answer: true},
			rowNone, false, writeOwn},
		{"an off owed, over an on that opens", opened(linkFacts{row: on(3), kept: linkKept{OweOff: true}, sealed: true, answer: true}, low, 2, true),
			rowOn, true, writeOff},
		{"an off owed, over no row", linkFacts{kept: linkKept{OweOff: true, Answer: answerOn}, sealed: true, answer: true}, rowNone, false, writeOff},
		{"an off owed, an off row", linkFacts{row: denproto.Link{Revision: 2}, kept: linkKept{OweOff: true}}, rowOff, false, writeNothing},
		{"the switch off, over an off row", linkFacts{mode: modeOff, row: denproto.Link{Revision: 2}}, rowOff, false, writeOff},
		{"the switch on, over an off row", linkFacts{mode: modeOn, row: denproto.Link{Revision: 2}, sealed: true}, rowOff, false, writeOwn},
		{"the switch on, an off owed", linkFacts{mode: modeOn, kept: linkKept{OweOff: true, Answer: answerOff}, sealed: true}, rowNone, false, writeOwn},
		{"Reset link, no seal", linkFacts{mode: modeReset, kept: linkKept{Answer: answerOn}}, rowNone, false, writeCount},
		{"Reset link, remembered off", linkFacts{mode: modeReset, kept: linkKept{Answer: answerOff}, sealed: true}, rowNone, false, writeOff},
		{"Reset link, an off row", linkFacts{mode: modeReset, row: denproto.Link{Revision: 2}, sealed: true}, rowOff, false, writeNothing},
		{"Reset link over the old key", held(opened(linkFacts{mode: modeReset, row: on(3), sealed: true}, low, 3, true), high, 4),
			rowOn, false, writeOwn},
		{"no seal, another device's newer on, remembered off", linkFacts{row: on(5), kept: linkKept{Answer: answerOff, Revision: 3}},
			rowNone, false, writeNothing},
		{"no seal, a stale on, remembered off", linkFacts{row: on(3), kept: linkKept{Answer: answerOff, Revision: 3}}, rowNone, false, writeOff},
		{"no seal, a newer on, an off owed", linkFacts{row: on(5), kept: linkKept{Answer: answerOn, OweOff: true, Revision: 3}}, rowNone, false, writeOff},
		{"no seal, a newer on, the switch off", linkFacts{mode: modeOff, row: on(5), kept: linkKept{Answer: answerOff, Revision: 3}}, rowNone, false, writeOff},
		{"no seal, a newer on, Reset link", linkFacts{mode: modeReset, row: on(5), kept: linkKept{Answer: answerOff, Revision: 3}}, rowNone, false, writeNothing},
		{"no seal, a newer on, Reset link, remembered on", linkFacts{mode: modeReset, row: on(5), kept: linkKept{Answer: answerOn, Revision: 3}}, rowNone, false, writeCount},
	} {
		d := decideLink(c.f)
		if d.class != c.class || d.take != c.take || d.write != c.write {
			t.Errorf("%s: class %d, take %t, write %d; want %d, %t, %d", c.name, d.class, d.take, d.write, c.class, c.take, c.write)
		}
	}
}

// openLinkDB is an install's database and vault, set up as the service
// sets them up.
func openLinkDB(t *testing.T) (*Manager, func()) {
	t.Helper()
	dir := t.TempDir()
	log, err := xlog.New(filepath.Join(dir, "logs"), "error")
	if err != nil {
		t.Fatal(err)
	}
	db, err := database.New(filepath.Join(dir, "db"), log, build.BuildInfo{DefaultLogLevel: "warn"}, database.ApplyPendingMigrations)
	if err != nil {
		log.Close()
		t.Fatal(err)
	}
	v, err := vault.New(denproto.Random(vault.KeySize))
	if err != nil {
		db.Close()
		log.Close()
		t.Fatal(err)
	}
	closeAll := func() { db.Close(); v.Close(); log.Close() }
	if err := vaultstore.Init(context.Background(), db, v.CheckValue()); err != nil {
		closeAll()
		t.Fatal(err)
	}
	return &Manager{db: db, v: v, log: log}, closeAll
}

// The install's key is its seed and count, sealed in the vault, and a
// count past the ceiling doesn't read; what a den remembers reads back as
// written, nothing where none was kept, and an answer no Dens writes
// doesn't read.
func TestWhatTheLinkKeeps(t *testing.T) {
	m, closeAll := openLinkDB(t)
	defer closeAll()
	ctx := context.Background()
	key, count, err := loadLinkKey(ctx, m.db, m.v)
	if err != nil || key != nil || count != 0 {
		t.Fatalf("a new install's key: %v %d %v", key != nil, count, err)
	}
	seed := denproto.NewLinkSeed()
	if err := storeLinkKey(ctx, m.db, m.v, seed, 7); err != nil {
		t.Fatal(err)
	}
	key, count, err = loadLinkKey(ctx, m.db, m.v)
	if err != nil || count != 7 || !bytes.Equal(key.Copy(), seed) {
		t.Fatalf("the key read back: %d %v", count, err)
	}
	key.Close()
	if err := storeLinkKey(ctx, m.db, m.v, seed, denproto.MaxLinkCount+1); err == nil {
		t.Error("a count past the ceiling was kept")
	}
	if err := storeLinkKey(ctx, m.db, m.v, seed, denproto.MaxLinkCount); err != nil {
		t.Errorf("a count at the ceiling: %v", err)
	}

	den := denproto.Random(denproto.IDSize)
	k, err := loadLink(m.v, den, nil)
	if err != nil || *k != (linkKept{}) {
		t.Fatalf("NULL: %+v %v", k, err)
	}
	want := linkKept{Answer: answerOff, OweOff: true, Revision: 12, StartOver: true}
	sealed, err := sealLink(m.v, den, want)
	if err != nil {
		t.Fatal(err)
	}
	if k, err := loadLink(m.v, den, sealed); err != nil || *k != want {
		t.Errorf("read back: %+v %v", k, err)
	}
	if _, err := loadLink(m.v, denproto.Random(denproto.IDSize), sealed); err == nil {
		t.Error("another den's opened")
	}
	bad, _ := m.v.Seal([]byte(`{"answer":"maybe"}`), linkAD(den))
	if _, err := loadLink(m.v, den, bad); err == nil {
		t.Error("an answer no Dens writes read")
	}
	// The released form's names, as the plan gives them.
	plain, _ := json.Marshal(want)
	if string(plain) != `{"answer":"off","owe_off":true,"revision":12,"start_over":true}` {
		t.Errorf("the kept form: %s", plain)
	}
}

// linkedMember is a member at a den whose link key made a proof there.
type linkedMember struct {
	id       string
	identity denproto.Bytes
	proof    denproto.LinkProof
}

func linkMember(t *testing.T, den []byte, id int64, seed []byte) linkedMember {
	t.Helper()
	keys, err := denproto.DeriveIdentity(denproto.NewSeal(), den)
	if err != nil {
		t.Fatal(err)
	}
	defer keys.Close()
	identity := keys.Public().Hash()
	return linkedMember{id: denproto.FormatID(id), identity: identity, proof: proveLink(t, keys, seed, den, id, identity)}
}

func proveLink(t *testing.T, keys *denproto.IdentityKeys, seed, den []byte, id int64, identity []byte) denproto.LinkProof {
	t.Helper()
	key := denproto.LinkPublic(seed)
	claim, err := denproto.SignLinkClaim(seed, den, id, identity)
	if err != nil {
		t.Fatal(err)
	}
	ack, err := keys.SignLink(den, id, key)
	if err != nil {
		t.Fatal(err)
	}
	return denproto.LinkProof{Key: key, LinkSig: claim, IDSig: ack, Maker: keys.Maker()}
}

// readerConn is a den as the reader sees it, this member being member 1.
func readerConn(den []byte, members ...linkedMember) *conn {
	c := &conn{j: &joined{denID: den}, profile: Profile{Member: denproto.Member{ID: "1"}}, ids: newKept(), den: newState()}
	for _, lm := range members {
		proof := lm.proof
		c.den.members[lm.id] = denproto.Member{ID: lm.id, Identity: lm.identity.String(), Link: &proof}
	}
	return c
}

// A reader counts accounts in two dens as one person where both show one
// key with a proof that checks; a key on two accounts of one den counts
// for neither; and a proof made for another member, another den or
// another identity, or one that checks against the den's identity but not
// the one this device kept, counts for nothing. The member's own account,
// and one who left, count for nothing either.
func TestTheReaderCountsOnePerson(t *testing.T) {
	denA, denB := denproto.Random(denproto.IDSize), denproto.Random(denproto.IDSize)
	carol, dave := denproto.NewLinkSeed(), denproto.NewLinkSeed()
	carolA, carolB := linkMember(t, denA, 7, carol), linkMember(t, denB, 3, carol)
	a, b := readerConn(denA, carolA), readerConn(denB, carolB)
	a.relinkLocked()
	b.relinkLocked()
	people := groupPeople(map[string]map[string]string{denproto.Bytes(denA).String(): a.linked, denproto.Bytes(denB).String(): b.linked})
	if len(people) != 1 || len(people[0]) != 2 {
		t.Fatalf("one person in two dens: %+v", people)
	}

	// Another account at A showing Carol's key: neither counts there.
	mallory := linkMember(t, denA, 9, carol)
	a = readerConn(denA, carolA, mallory)
	a.relinkLocked()
	if people := groupPeople(map[string]map[string]string{"a": a.linked, "b": b.linked}); len(people) != 0 {
		t.Errorf("one key on two accounts of a den: %+v", people)
	}

	// Proofs made for another member, den or identity.
	forOther := carolA
	forOther.id = "8"
	elsewhere := carolA
	elsewhere.proof = carolB.proof
	otherIdentity := carolA
	otherIdentity.identity = linkMember(t, denA, 7, dave).identity
	for name, lm := range map[string]linkedMember{"another member's": forOther, "another den's": elsewhere, "another identity's": otherIdentity} {
		c := readerConn(denA, lm)
		if c.relinkLocked(); len(c.linked) != 0 {
			t.Errorf("a proof made for %s counted", name)
		}
	}
	// Checks against the den's identity, not the one kept here.
	kept := readerConn(denA, carolA)
	kept.ids.Record.Members[carolA.id] = &keptIdentity{Hash: linkMember(t, denA, 7, dave).identity}
	if kept.relinkLocked(); len(kept.linked) != 0 {
		t.Error("a proof that checks against the den's identity but not the one kept counted")
	}
	kept.ids.Record.Members[carolA.id].Hash = carolA.identity
	if !kept.relinkLocked() || len(kept.linked) != 1 {
		t.Error("the kept identity's proof didn't count once kept")
	}

	// The member's own account, and a member who left.
	own := carolA
	own.id = "1"
	left := readerConn(denA, carolA)
	m := left.den.members[carolA.id]
	m.LeftAt = 5
	left.den.members[carolA.id] = m
	for name, c := range map[string]*conn{"own": readerConn(denA, own), "left": left} {
		if c.relinkLocked(); len(c.linked) != 0 {
			t.Errorf("a member's %s account counted", name)
		}
	}

	// Leaving takes what was counted with it.
	a = readerConn(denA, carolA)
	a.relinkLocked()
	m = a.den.members[carolA.id]
	m.LeftAt = 5
	a.den.members[carolA.id] = m
	if !a.relinkLocked(carolA.id) || len(a.linked) != 0 {
		t.Error("a member who left still counts")
	}
}

// People come in a stable order: each person's accounts by den and then
// member, and people by their first account.
func TestPeopleInAStableOrder(t *testing.T) {
	dens := map[string]map[string]string{
		"b": {"10": "k1", "2": "k2"},
		"a": {"9": "k1", "30": "k2", "4": "k3"},
	}
	want := [][]LinkedAccount{
		{{DenID: "a", MemberID: "9"}, {DenID: "b", MemberID: "10"}},
		{{DenID: "a", MemberID: "30"}, {DenID: "b", MemberID: "2"}},
	}
	for range 10 {
		if got := groupPeople(dens); !slices.EqualFunc(got, want, func(a, b []LinkedAccount) bool { return slices.Equal(a, b) }) {
			t.Fatalf("%+v, want %+v", got, want)
		}
	}
}

// A member a v1.18 den sends has no link and reads as it did; a proof
// whose sizes don't check is dropped, the member kept.
func TestAMembersLink(t *testing.T) {
	old := `{"id":"5","username":"carol","display_name":"Carol","role":"member","joined_at":1}`
	var m denproto.Member
	if err := json.Unmarshal([]byte(old), &m); err != nil {
		t.Fatal(err)
	}
	if got, ok := cleanMember(m); !ok || got.Link != nil {
		t.Errorf("a v1.18 den's member: %+v %t", got, ok)
	}
	m.Link = &denproto.LinkProof{Key: denproto.Random(5)}
	if got, ok := cleanMember(m); !ok || got.Link != nil {
		t.Errorf("a proof that doesn't check its sizes: %+v %t", got.Link, ok)
	}
}

// An approval hands over the member's DM seal alone, at the size released,
// and no link key.
func TestTheHandoverHoldsNoLinkKey(t *testing.T) {
	if denproto.HandoverSize != 72 {
		t.Errorf("the handover is %d bytes, released at 72", denproto.HandoverSize)
	}
}

// openSocket is a socket to nothing in particular, which stands for a
// den's open one.
func openSocket(t *testing.T) *websocket.Conn {
	t.Helper()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if ws, err := websocket.Accept(w, r, nil); err == nil {
			_, _, _ = ws.Read(r.Context())
		}
	}))
	t.Cleanup(srv.Close)
	ws, _, err := websocket.Dial(context.Background(), "ws"+strings.TrimPrefix(srv.URL, "http"), nil)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { ws.CloseNow() })
	return ws
}

// A den that doesn't say links is read and written nothing, and shows
// old; nor is any den while the install has no answer, which shows
// nothing.
func TestAnOlderDenIsLeftAlone(t *testing.T) {
	m := &Manager{}
	c := &conn{m: m, j: &joined{denID: denproto.Random(denproto.IDSize), link: &linkKept{}}, den: newState(), ws: openSocket(t)}
	c.gen.Store(1)
	// The connection has no address: any read or write would fail on it.
	if _, err := c.writeLink(context.Background(), modePass); err != errLinkIdle {
		t.Fatalf("with no answer: %v", err)
	}
	if got := c.linkStateLocked(); got != "" {
		t.Errorf("with no answer it shows %q", got)
	}
	m.setAnswer(true)
	if _, err := c.writeLink(context.Background(), modePass); err != errLinkIdle {
		t.Fatalf("a den without links: %v", err)
	}
	if got := c.linkStateLocked(); got != "old" {
		t.Errorf("a den without links shows %q", got)
	}
	c.den.links = true
	c.j.link.Answer = answerOff
	if got := c.linkStateLocked(); got != "off" {
		t.Errorf("a den kept apart shows %q", got)
	}
}

// A member whose keys the den changed since this device verified them
// links nothing while their DMs hold, whatever the den's proof under the
// new keys says, and counts again once the member sends anyway.
func TestAHeldMemberLinksNothing(t *testing.T) {
	den := denproto.Random(denproto.IDSize)
	carol := linkMember(t, den, 7, denproto.NewLinkSeed())
	c := readerConn(den, carol)
	if !c.ids.Record.meet(carol.id, carol.identity, 1, true) {
		t.Fatal("carol's identity wasn't kept")
	}
	c.ids.Record.Members[carol.id].Verified = true
	if c.relinkLocked(); len(c.linked) != 1 {
		t.Fatal("a verified member's proof didn't count")
	}
	// The den gives carol keys of its own, with a proof for its key.
	swapped := linkMember(t, den, 7, denproto.NewLinkSeed())
	proof := swapped.proof
	c.den.members[carol.id] = denproto.Member{ID: carol.id, Identity: swapped.identity.String(), Link: &proof}
	if !c.ids.Record.meet(carol.id, swapped.identity, 2, true) || !c.ids.Record.Members[carol.id].Held {
		t.Fatal("the change didn't hold carol's DMs")
	}
	if c.relinkLocked(carol.id); len(c.linked) != 0 {
		t.Fatalf("a held member counts, by the den's key: %+v", c.linked)
	}
	k := c.ids.Record.Members[carol.id]
	k.Held, k.LetGo = false, slices.Clone(k.Hash)
	if c.relinkLocked(carol.id); c.linked[carol.id] != string(swapped.proof.Key) {
		t.Error("a member sent anyway at doesn't count")
	}
}

// A member's proof is verified once, and again only where the proof or the
// identity checked against changed.
func TestProofsAreVerifiedOnceUntilOneChanges(t *testing.T) {
	den := denproto.Random(denproto.IDSize)
	var members []linkedMember
	for i := range 20 {
		members = append(members, linkMember(t, den, int64(10+i), denproto.NewLinkSeed()))
	}
	c := readerConn(den, members...)
	calls := 0
	was := verifyLinkProof
	verifyLinkProof = func(p denproto.LinkProof, denID []byte, member int64, identity []byte) bool {
		calls++
		return was(p, denID, member, identity)
	}
	defer func() { verifyLinkProof = was }()
	c.relinkLocked()
	if calls != 20 || len(c.linked) != 20 {
		t.Fatalf("the first pass: %d checks, %d linked", calls, len(c.linked))
	}
	calls = 0
	c.relinkLocked()
	if calls != 0 {
		t.Errorf("%d checks with nothing changed", calls)
	}
	// One member's proof changes, and another's kept identity.
	other := linkMember(t, den, 10, denproto.NewLinkSeed())
	proof := other.proof
	c.den.members[members[0].id] = denproto.Member{ID: members[0].id, Identity: other.identity.String(), Link: &proof}
	c.ids.Record.Members[members[1].id] = &keptIdentity{Hash: other.identity}
	calls = 0
	c.relinkLocked()
	if calls != 2 || len(c.linked) != 19 {
		t.Errorf("after two changes: %d checks, %d linked", calls, len(c.linked))
	}
}

// The list says on only where the last row read or written holds a proof;
// a den where Start over everywhere waits says nothing; key is for a den
// with no seal alone.
func TestWhatTheListSaysOfADen(t *testing.T) {
	m := &Manager{}
	m.setAnswer(true)
	secret, err := vault.NewSecret(denproto.NewSeal())
	if err != nil {
		t.Fatal(err)
	}
	defer secret.Close()
	c := &conn{m: m, j: &joined{denID: denproto.Random(denproto.IDSize), link: &linkKept{Answer: answerOn}, seal: secret}, den: newState()}
	c.den.links = true
	// A den away, or not read yet in this connection, shows what's
	// remembered.
	if got := c.linkStateLocked(); got != "on" {
		t.Errorf("remembered on, the row not read: %q", got)
	}
	c.gen.Store(7)
	c.linkGen = 7
	c.linkRow = denproto.Link{Revision: 3, Linked: true, Count: 2}
	if got := c.linkStateLocked(); got != "" {
		t.Errorf("on with no proof: %q", got)
	}
	c.linkRow.Proof = &denproto.LinkProof{}
	if got := c.linkStateLocked(); got != "on" {
		t.Errorf("on with a proof: %q", got)
	}
	c.j.link.StartOver = true
	if got := c.linkStateLocked(); got != "" {
		t.Errorf("waiting on Start over everywhere: %q", got)
	}
	c.j.link.StartOver = false
	c.j.seal = nil
	if got := c.linkStateLocked(); got != "key" {
		t.Errorf("with no seal: %q", got)
	}
	// With no seal, a row on newer than the one remembered, read in this
	// connection, needs the seal, whatever's remembered.
	c.j.link.Answer = answerOff
	if got := c.linkStateLocked(); got != "key" {
		t.Errorf("with no seal, remembered off, a newer row on: %q", got)
	}
	// An older one is a replay over the off this device wrote, and an off
	// owed is the member's own.
	c.j.link.Revision = 4
	if got := c.linkStateLocked(); got != "off" {
		t.Errorf("with no seal, remembered off, a replayed row on: %q", got)
	}
	c.j.link.Revision, c.j.link.Answer, c.j.link.OweOff = 0, "", true
	if got := c.linkStateLocked(); got != "off" {
		t.Errorf("with no seal, an off owed, a newer row on: %q", got)
	}
	c.j.link.OweOff, c.j.link.Answer = false, answerOff
	// A den this device is out of says nothing.
	c.state = StateRevoked
	if got := c.linkStateLocked(); got != "" {
		t.Errorf("a den this device is signed out of: %q", got)
	}
}

// The device with no seal at a den, a cell a mode, a row and what it
// remembers: under Reset link, pressed or owed, an on row newer than the
// one remembered gets the count alone where the device wants the den on,
// and nothing where it wants it off, remembering nothing of the row, or
// where the row shows the install's own key, which pays a reset owed. The
// rest are as the table above has them. A reset owed goes through the
// pass's turn into one.
func TestTheNoSealGrid(t *testing.T) {
	own, other := bytes.Repeat([]byte{7}, denproto.LinkKeySize), bytes.Repeat([]byte{8}, denproto.LinkKeySize)
	rows := map[string]denproto.Link{
		"a newer on":                        {Revision: 5, Linked: true, Count: 3, Proof: &denproto.LinkProof{Key: other}},
		"a newer on with the install's key": {Revision: 5, Linked: true, Count: 3, Proof: &denproto.LinkProof{Key: own}},
		"an on at the revision remembered":  {Revision: 3, Linked: true, Count: 3, Proof: &denproto.LinkProof{Key: other}},
		"an older on":                       {Revision: 2, Linked: true, Count: 3, Proof: &denproto.LinkProof{Key: other}},
		"an off row":                        {Revision: 5},
		"no row":                            {},
	}
	remembered := []struct {
		name    string
		answer  string
		install bool
	}{{"remembering on", answerOn, true}, {"remembering off", answerOff, true},
		{"remembering nothing, the install on", "", true}, {"remembering nothing, the install off", "", false}}
	modes := map[string]func(*linkFacts){
		"a pass":         func(f *linkFacts) {},
		"Reset link":     func(f *linkFacts) { f.mode = modeReset },
		"a reset owed":   func(f *linkFacts) { f.kept.OweReset = true },
		"the switch off": func(f *linkFacts) { f.mode = modeOff },
		"an off owed":    func(f *linkFacts) { f.kept.OweOff = true },
		"the switch on":  func(f *linkFacts) { f.mode = modeOn },
	}
	type cell struct {
		write       linkWriteKind
		leave, pays bool
	}
	var (
		none  = cell{}
		off   = cell{write: writeOff}
		count = cell{write: writeCount}
		left  = cell{leave: true}
		paid  = cell{leave: true, pays: true}
	)
	// Each line's cells: remembering on, off, and nothing with the install
	// on, then off.
	grid := []struct {
		mode, row string
		cells     [4]cell
	}{
		{"a pass", "a newer on", [4]cell{left, left, left, left}},
		{"a pass", "a newer on with the install's key", [4]cell{left, left, left, left}},
		{"a pass", "an on at the revision remembered", [4]cell{none, off, none, off}},
		{"a pass", "an older on", [4]cell{none, off, none, off}},
		{"a pass", "an off row", [4]cell{none, none, none, none}},
		{"a pass", "no row", [4]cell{none, off, none, off}},
		{"Reset link", "a newer on", [4]cell{count, left, count, left}},
		{"Reset link", "a newer on with the install's key", [4]cell{paid, paid, paid, paid}},
		{"Reset link", "an on at the revision remembered", [4]cell{count, off, count, off}},
		{"Reset link", "an older on", [4]cell{count, off, count, off}},
		{"Reset link", "an off row", [4]cell{none, none, none, none}},
		{"Reset link", "no row", [4]cell{count, off, count, off}},
		{"a reset owed", "a newer on", [4]cell{count, left, count, left}},
		{"a reset owed", "a newer on with the install's key", [4]cell{paid, paid, paid, paid}},
		{"a reset owed", "an on at the revision remembered", [4]cell{count, off, count, off}},
		{"a reset owed", "an older on", [4]cell{count, off, count, off}},
		{"a reset owed", "an off row", [4]cell{none, none, none, none}},
		{"a reset owed", "no row", [4]cell{count, off, count, off}},
		{"the switch off", "a newer on", [4]cell{off, off, off, off}},
		{"the switch off", "a newer on with the install's key", [4]cell{off, off, off, off}},
		{"the switch off", "an on at the revision remembered", [4]cell{off, off, off, off}},
		{"the switch off", "an older on", [4]cell{off, off, off, off}},
		{"the switch off", "an off row", [4]cell{off, off, off, off}},
		{"the switch off", "no row", [4]cell{off, off, off, off}},
		{"an off owed", "a newer on", [4]cell{off, off, off, off}},
		{"an off owed", "a newer on with the install's key", [4]cell{off, off, off, off}},
		{"an off owed", "an on at the revision remembered", [4]cell{off, off, off, off}},
		{"an off owed", "an older on", [4]cell{off, off, off, off}},
		{"an off owed", "an off row", [4]cell{none, none, none, none}},
		{"an off owed", "no row", [4]cell{off, off, off, off}},
		{"the switch on", "a newer on", [4]cell{none, none, none, none}},
		{"the switch on", "a newer on with the install's key", [4]cell{none, none, none, none}},
		{"the switch on", "an on at the revision remembered", [4]cell{none, none, none, none}},
		{"the switch on", "an older on", [4]cell{none, none, none, none}},
		{"the switch on", "an off row", [4]cell{none, none, none, none}},
		{"the switch on", "no row", [4]cell{none, none, none, none}},
	}
	if len(grid) != len(modes)*len(rows) {
		t.Fatalf("the grid has %d lines of %d", len(grid), len(modes)*len(rows))
	}
	for _, line := range grid {
		for i, r := range remembered {
			f := linkFacts{row: rows[line.row], kept: linkKept{Answer: r.answer, Revision: 3}, answer: r.install, key: own, count: 3}
			modes[line.mode](&f)
			f.mode = decisionMode(f.mode, f.kept)
			d := decideLink(f)
			want, class := line.cells[i], rowNone
			if line.row == "an off row" {
				class = rowOff
			}
			if d.class != class || d.take || d.write != want.write || d.leave != want.leave || d.pays != want.pays {
				t.Errorf("%s, %s, %s: class %d, take %t, write %d, leave %t, pays %t; want class %d, write %d, leave %t, pays %t",
					line.mode, line.row, r.name, d.class, d.take, d.write, d.leave, d.pays, class, want.write, want.leave, want.pays)
			}
		}
	}
}

// A den this device is out of answers no start_over: nothing can finish
// it there.
func TestADenThisDeviceIsOutOfWaitsForNothing(t *testing.T) {
	m := &Manager{}
	m.setAnswer(true)
	c := &conn{m: m, j: &joined{denID: denproto.Random(denproto.IDSize), link: &linkKept{StartOver: true}}, state: StateConnected}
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

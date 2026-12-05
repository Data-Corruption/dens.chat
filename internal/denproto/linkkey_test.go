package denproto

import (
	"bytes"
	"encoding/json"
	"errors"
	"flag"
	"os"
	"testing"
)

var updateLink = flag.Bool("update-link", false, "rewrite testdata/link.json, a link's proof and copy as this Dens makes them")

// linkFixture is testdata/link.json: a member's seal, a den, a link key and
// its count, and the proof and the copy a Dens made of them for that den's
// row at a revision.
type linkFixture struct {
	DenID    Bytes     `json:"den_id"`
	Member   int64     `json:"member"`
	Seal     Bytes     `json:"seal"`
	Seed     Bytes     `json:"seed"`
	Count    int64     `json:"count"`
	Revision int64     `json:"revision"`
	Identity Bytes     `json:"identity"`
	Proof    LinkProof `json:"proof"`
	Copy     Bytes     `json:"copy"`
}

// linked is a member's identity at a den with a link key and the proof it
// makes there.
type linked struct {
	den, seal, seed, identity []byte
	member                    int64
	keys                      *IdentityKeys
	proof                     LinkProof
}

func newLinked(t *testing.T, seal, den, seed []byte, member int64) linked {
	t.Helper()
	keys, err := DeriveIdentity(seal, den)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(keys.Close)
	l := linked{den: den, seal: seal, seed: seed, member: member, keys: keys, identity: keys.Public().Hash()}
	l.proof = l.prove(t, den, member)
	return l
}

// prove makes the proof the member's Dens would for an account at a den.
func (l linked) prove(t *testing.T, den []byte, member int64) LinkProof {
	t.Helper()
	key := LinkPublic(l.seed)
	claim, err := SignLinkClaim(l.seed, den, member, l.identity)
	if err != nil {
		t.Fatal(err)
	}
	ack, err := l.keys.SignLink(den, member, key)
	if err != nil {
		t.Fatal(err)
	}
	return LinkProof{Key: key, LinkSig: claim, IDSig: ack, Maker: l.keys.Maker()}
}

// A proof links the account it was made for, at its den, under the identity
// the reader holds for it, and nothing else: not another den, another
// member or another identity, and not with either signature another key's.
func TestLinkProofLinksItsAccountAlone(t *testing.T) {
	alice := newLinked(t, NewSeal(), Random(IDSize), NewLinkSeed(), 7)
	if !alice.proof.Verify(alice.den, alice.member, alice.identity) {
		t.Fatal("a proof doesn't check for the account it was made for")
	}
	otherDen := Random(IDSize)
	// Alice at another den has another identity, from the same seal.
	elsewhere := newLinked(t, alice.seal, otherDen, alice.seed, 7)
	mallory := newLinked(t, NewSeal(), alice.den, NewLinkSeed(), 9)
	for name, ok := range map[string]bool{
		"at another den":                 alice.proof.Verify(otherDen, alice.member, alice.identity),
		"for another member":             alice.proof.Verify(alice.den, 8, alice.identity),
		"under another identity":         alice.proof.Verify(alice.den, alice.member, mallory.identity),
		"another den's, moved here":      elsewhere.proof.Verify(alice.den, alice.member, alice.identity),
		"another den's, with this maker": withMaker(elsewhere.proof, alice.proof.Maker).Verify(alice.den, alice.member, alice.identity),
	} {
		if ok {
			t.Errorf("a proof checks %s", name)
		}
	}

	// Mallory holds no link key of Alice's: her own key's claim over
	// Alice's account doesn't pass with Alice's public key, and Alice's
	// identity never signed for hers.
	theirs, err := SignLinkClaim(mallory.seed, alice.den, alice.member, alice.identity)
	if err != nil {
		t.Fatal(err)
	}
	forged := alice.proof
	forged.LinkSig = theirs
	if forged.Verify(alice.den, alice.member, alice.identity) {
		t.Error("a claim another link key signed checks under Alice's public key")
	}
	forged = alice.proof
	forged.Key, forged.LinkSig = LinkPublic(mallory.seed), theirs
	if forged.Verify(alice.den, alice.member, alice.identity) {
		t.Error("Alice's account checks under a link key her identity never signed for")
	}

	// The holder of Alice's link key can't put it on an account whose
	// identity they don't hold: the den's member 9 is Mallory's, and only
	// her identity signs for it.
	stolen := mallory.proof
	claim, err := SignLinkClaim(alice.seed, mallory.den, mallory.member, mallory.identity)
	if err != nil {
		t.Fatal(err)
	}
	stolen.Key, stolen.LinkSig = LinkPublic(alice.seed), claim
	if stolen.Verify(mallory.den, mallory.member, mallory.identity) {
		t.Error("a link key's holder linked an account without its identity's signature")
	}
	// And with both, as when the account is theirs, it links.
	ack, err := mallory.keys.SignLink(mallory.den, mallory.member, stolen.Key)
	if err != nil {
		t.Fatal(err)
	}
	stolen.IDSig = ack
	if !stolen.Verify(mallory.den, mallory.member, mallory.identity) {
		t.Error("a proof with both signatures doesn't check")
	}

	for name, p := range map[string]LinkProof{
		"a short key":       {Key: alice.proof.Key[:31], LinkSig: alice.proof.LinkSig, IDSig: alice.proof.IDSig, Maker: alice.proof.Maker},
		"no maker":          {Key: alice.proof.Key, LinkSig: alice.proof.LinkSig, IDSig: alice.proof.IDSig},
		"a short signature": {Key: alice.proof.Key, LinkSig: alice.proof.LinkSig[:63], IDSig: alice.proof.IDSig, Maker: alice.proof.Maker},
		"nothing":           {},
	} {
		if p.Check() == nil || p.Verify(alice.den, alice.member, alice.identity) {
			t.Errorf("a proof with %s passes", name)
		}
	}
}

func withMaker(p LinkProof, m KeyMaker) LinkProof {
	p.Maker = m
	return p
}

// A copy opens for the den, the member and the revision it was sealed
// for, with that den's seal, and for nothing else, so a den can't serve
// an old copy as the current row's, nor one member's as another's.
func TestLinkCopyOpensAtItsRevisionAlone(t *testing.T) {
	seal, den, seed := NewSeal(), Random(IDSize), NewLinkSeed()
	sealed, err := SealLinkCopy(seal, den, 7, 3, seed, 5)
	if err != nil {
		t.Fatal(err)
	}
	if len(sealed) != LinkCopySize {
		t.Fatalf("a copy is %d bytes, not %d", len(sealed), LinkCopySize)
	}
	got, count, err := OpenLinkCopy(seal, den, 7, 3, sealed)
	if err != nil || !bytes.Equal(got, seed) || count != 5 {
		t.Fatalf("a copy opened to count %d, %v", count, err)
	}
	flipped := bytes.Clone(sealed)
	flipped[len(flipped)-1] ^= 1
	for name, open := range map[string]func() ([]byte, int64, error){
		"at a later revision":    func() ([]byte, int64, error) { return OpenLinkCopy(seal, den, 7, 4, sealed) },
		"at an earlier revision": func() ([]byte, int64, error) { return OpenLinkCopy(seal, den, 7, 2, sealed) },
		"for another member":     func() ([]byte, int64, error) { return OpenLinkCopy(seal, den, 8, 3, sealed) },
		"at another den":         func() ([]byte, int64, error) { return OpenLinkCopy(seal, Random(IDSize), 7, 3, sealed) },
		"with another seal":      func() ([]byte, int64, error) { return OpenLinkCopy(NewSeal(), den, 7, 3, sealed) },
		"changed":                func() ([]byte, int64, error) { return OpenLinkCopy(seal, den, 7, 3, flipped) },
		"cut short":              func() ([]byte, int64, error) { return OpenLinkCopy(seal, den, 7, 3, sealed[:len(sealed)-1]) },
	} {
		if got, _, err := open(); !errors.Is(err, ErrSealedOpen) || got != nil {
			t.Errorf("a copy opened %s: %v", name, err)
		}
	}
	// The record's key seals nothing of the link: a copy is under a key
	// of its own.
	k, err := sealKey(seal, den)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := openWith(k, sealed, linkCopyAD(den, 7, 3)); err == nil {
		t.Error("a copy opens with the key the record is sealed with")
	}
	for _, count := range []int64{0, -1, MaxLinkCount + 1} {
		if _, err := SealLinkCopy(seal, den, 7, 3, seed, count); err == nil {
			t.Errorf("a copy took the count %d", count)
		}
	}
	if _, err := SealLinkCopy(seal, den, 7, 3, seed, MaxLinkCount); err != nil {
		t.Errorf("a copy refused the highest count: %v", err)
	}
	if _, err := SealLinkCopy(seal, den, 7, 0, seed, 1); err == nil {
		t.Error("a copy was sealed for revision 0, which no row is at")
	}
}

// The higher count wins, then the higher public key, and a key never
// outranks itself, so two devices settle on one.
func TestLinkOutranks(t *testing.T) {
	low, high := []byte{1, 2}, []byte{1, 3}
	for _, c := range []struct {
		count     int64
		key       []byte
		thanCount int64
		thanKey   []byte
		want      bool
	}{
		{2, low, 1, high, true},
		{1, high, 2, low, false},
		{1, high, 1, low, true},
		{1, low, 1, high, false},
		{1, low, 1, low, false},
		{1, low, 0, nil, true},
		// Round the circle: 1 comes after the last count, a count just
		// under half of it ahead is the newer, one just over half is the
		// older, and two straight across fall to the keys.
		{1, low, MaxLinkCount, high, true},
		{MaxLinkCount, high, 1, low, false},
		{MaxLinkCount/2 - 1 + 5, low, 5, high, true},
		{5, high, MaxLinkCount/2 - 1 + 5, low, false},
		{MaxLinkCount/2 + 1 + 5, high, 5, low, false},
		{5, low, MaxLinkCount/2 + 1 + 5, high, true},
		{MaxLinkCount/2 + 5, high, 5, low, true},
		{5, low, MaxLinkCount/2 + 5, high, false},
		{MaxLinkCount/2 + 5, low, 5, high, false},
		{5, high, MaxLinkCount/2 + 5, low, true},
	} {
		if got := LinkOutranks(c.count, c.key, c.thanCount, c.thanKey); got != c.want {
			t.Errorf("%d %v outranks %d %v: %v, want %v", c.count, c.key, c.thanCount, c.thanKey, got, c.want)
		}
	}
}

// Of two keys that differ, one outranks the other, whatever their counts,
// and a new key's count always outranks the one it follows: no count is
// the last.
func TestLinkCountsHaveNoTop(t *testing.T) {
	low, high := []byte{1, 2}, []byte{1, 3}
	counts := []int64{1, 2, 3, MaxLinkCount/2 - 1, MaxLinkCount / 2, MaxLinkCount/2 + 1, MaxLinkCount/2 + 2, MaxLinkCount - 1, MaxLinkCount}
	for _, a := range counts {
		if next := NextLinkCount(a); next < 1 || next > MaxLinkCount || !LinkOutranks(next, low, a, high) || LinkOutranks(a, high, next, low) {
			t.Errorf("the count after %d is %d, which doesn't outrank it", a, next)
		}
		for _, b := range counts {
			if LinkOutranks(a, low, b, high) == LinkOutranks(b, high, a, low) {
				t.Errorf("counts %d and %d: both keys outrank the other, or neither", a, b)
			}
		}
	}
	if NextLinkCount(0) != 1 || NextLinkCount(MaxLinkCount) != 1 {
		t.Errorf("the first count is %d, and the one after the last %d", NextLinkCount(0), NextLinkCount(MaxLinkCount))
	}
}

// A write is off with nothing of the key, on with all of the proof and the
// copy, or on with the count alone.
func TestLinkWriteIsOneOfThree(t *testing.T) {
	key, sig, sealed := Random(LinkKeySize), Random(SignatureSize), Random(LinkCopySize)
	proved := LinkWrite{Revision: 1, Linked: true, Count: 2, Key: key, LinkSig: sig, IDSig: sig, Copy: sealed}
	for name, w := range map[string]LinkWrite{
		"off":               {Revision: 4},
		"the first, off":    {},
		"on with a proof":   proved,
		"on, cleared":       {Revision: 1, Linked: true, Count: 2},
		"the highest count": {Linked: true, Count: MaxLinkCount},
	} {
		if err := w.Check(); err != nil {
			t.Errorf("%s is refused: %v", name, err)
		}
	}
	with := func(change func(*LinkWrite)) LinkWrite {
		w := proved
		change(&w)
		return w
	}
	for name, w := range map[string]LinkWrite{
		"off with a count":       {Count: 1},
		"off with a key":         {Key: key},
		"off with a copy":        {Copy: sealed},
		"off with a proof":       with(func(w *LinkWrite) { w.Linked, w.Count = false, 0 }),
		"on with no count":       {Linked: true},
		"a count past the top":   {Linked: true, Count: MaxLinkCount + 1},
		"a revision below 0":     {Revision: -1},
		"a proof with no copy":   with(func(w *LinkWrite) { w.Copy = nil }),
		"a proof with no key":    with(func(w *LinkWrite) { w.Key = nil }),
		"one signature":          with(func(w *LinkWrite) { w.IDSig = nil }),
		"a short key":            with(func(w *LinkWrite) { w.Key = key[:31] }),
		"a long copy":            with(func(w *LinkWrite) { w.Copy = append(bytes.Clone(sealed), 0) }),
		"a proof with no count":  with(func(w *LinkWrite) { w.Count = 0 }),
		"a copy alone, on":       {Linked: true, Count: 1, Copy: sealed},
		"a key alone, on":        {Linked: true, Count: 1, Key: key},
		"a short link signature": with(func(w *LinkWrite) { w.LinkSig = sig[:10] }),
	} {
		if w.Check() == nil {
			t.Errorf("%s is taken", name)
		}
	}
}

// The link's forms as this Dens first made them, which every later one
// reads: the two signatures, which Ed25519 makes the same each time, and a
// sealed copy, which opens to the key and the count. Run with -update-link
// to write the file again, which a released form never is.
func TestLinkReadsItsFirstForms(t *testing.T) {
	const path = "testdata/link.json"
	if *updateLink {
		f := linkFixture{DenID: Random(IDSize), Member: 1000123, Seal: Bytes(NewSeal()), Seed: NewLinkSeed(), Count: 3, Revision: 2}
		l := newLinked(t, f.Seal, f.DenID, f.Seed, f.Member)
		f.Identity, f.Proof = l.identity, l.proof
		var err error
		if f.Copy, err = SealLinkCopy(f.Seal, f.DenID, f.Member, f.Revision, f.Seed, f.Count); err != nil {
			t.Fatal(err)
		}
		b, err := json.MarshalIndent(f, "", "  ")
		if err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, append(b, '\n'), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	b, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	var f linkFixture
	if err := json.Unmarshal(b, &f); err != nil {
		t.Fatal(err)
	}
	l := newLinked(t, f.Seal, f.DenID, f.Seed, f.Member)
	if !bytes.Equal(l.identity, f.Identity) {
		t.Fatal("the seal makes another identity than the one kept")
	}
	if !f.Proof.Verify(f.DenID, f.Member, f.Identity) {
		t.Error("the proof kept no longer checks")
	}
	for name, pair := range map[string][2][]byte{
		"public key":           {l.proof.Key, f.Proof.Key},
		"link key's signature": {l.proof.LinkSig, f.Proof.LinkSig},
		"identity's signature": {l.proof.IDSig, f.Proof.IDSig},
		"maker's X-Wing hash":  {l.proof.Maker.KEMHash, f.Proof.Maker.KEMHash},
		"maker's signing key":  {l.proof.Maker.Sig, f.Proof.Maker.Sig},
	} {
		if !bytes.Equal(pair[0], pair[1]) {
			t.Errorf("the %s this Dens makes isn't the one kept", name)
		}
	}
	seed, count, err := OpenLinkCopy(f.Seal, f.DenID, f.Member, f.Revision, f.Copy)
	if err != nil || !bytes.Equal(seed, f.Seed) || count != f.Count {
		t.Errorf("the copy kept opens to count %d, %v", count, err)
	}
	// The layouts, spelled out, so a change to either shows here and not
	// only as a signature that stopped checking.
	wantClaim := join([]byte("dens-link-v1"), f.DenID, u64(f.Member), f.Identity)
	wantAck := join([]byte("dens-link-id-v1"), f.DenID, u64(f.Member), f.Proof.Key)
	if !bytes.Equal(linkClaim(f.DenID, f.Member, f.Identity), wantClaim) || !bytes.Equal(linkAck(f.DenID, f.Member, f.Proof.Key), wantAck) {
		t.Error("a signed layout changed")
	}
	if want := join([]byte("dens-link-copy-v1"), f.DenID, u64(f.Member), u64(f.Revision)); !bytes.Equal(linkCopyAD(f.DenID, f.Member, f.Revision), want) {
		t.Error("what a copy is bound to changed")
	}
}

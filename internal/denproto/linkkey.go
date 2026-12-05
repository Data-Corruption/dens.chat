package denproto

import (
	"bytes"
	"crypto/ed25519"
	"crypto/hkdf"
	"crypto/sha256"
	"encoding/binary"
	"errors"
	"fmt"

	"golang.org/x/crypto/chacha20poly1305"
)

// The link.
//
// A member's devices share a link key, an Ed25519 seed made at random, and
// a count, which says which of two keys is the newer. Counts go round a
// circle, so a newer key can always be made: one that had a top could be
// written there by whoever held a device, and never reset again. At each den the
// member links, their Dens publishes the key's public half with a proof of
// two signatures: the link key's over the den, the member and their
// identity there, and that identity's over the den, the member and the
// public key. Neither the key's holder nor the account's can make it
// alone, and one made for an account or a den doesn't pass at another. A
// reader counts two accounts in two dens as one person when both show one
// public key, each with a proof that checks.
//
// The den also keeps a copy of the key and its count for the member's
// other devices, sealed under a key from that den's seal and bound to the
// revision of the row it's written at, so the den can't pass an old copy
// off as the current one. A den the member keeps apart holds a row that
// says so, and nothing of the key.

const (
	// LinkSeedSize is a link key: an Ed25519 seed.
	LinkSeedSize = ed25519.SeedSize
	// LinkKeySize is a link key's public half, which a linked den shows.
	LinkKeySize = ed25519.PublicKeySize
	// LinkCopySize is a den's sealed copy of a key and its count: a nonce,
	// the seed, the count and the tag.
	LinkCopySize = chacha20poly1305.NonceSizeX + LinkSeedSize + 8 + chacha20poly1305.Overhead
	// MaxLinkCount is the most a key's count is, and how many counts the
	// circle holds: the count after it is 1. A row past it is malformed.
	MaxLinkCount = 1 << 32
)

const (
	linkClaimContext = "dens-link-v1"
	linkAckContext   = "dens-link-id-v1"
	linkCopyContext  = "dens-link-copy-v1"
)

// EventLinkUpdated is the member's link row, written at a new revision,
// sent to their own sessions.
const EventLinkUpdated = "link.updated"

// CodeLinkTaken refuses a link key another account in the den holds: one
// account holds a public key in a den.
const CodeLinkTaken = "link_taken"

var errLink = errors.New("a link is a public key, two signatures and the identity that made one of them")

// LinkProof is what a den shows of a linked member, on their record: the
// link key's public half, the link key's signature over the den, the
// member and their identity, the identity's over the den, the member and
// the public key, and that identity as the den held it when the proof was
// written, which hashes to the identity the proof names.
type LinkProof struct {
	Key     Bytes    `json:"key"`
	LinkSig Bytes    `json:"link_sig"`
	IDSig   Bytes    `json:"id_sig"`
	Maker   KeyMaker `json:"maker"`
}

// Check checks a proof's sizes.
func (p LinkProof) Check() error {
	if len(p.Key) != LinkKeySize || len(p.LinkSig) != SignatureSize || len(p.IDSig) != SignatureSize ||
		len(p.Maker.KEMHash) != sha256.Size || len(p.Maker.Sig) != ed25519.PublicKeySize {
		return errLink
	}
	return nil
}

// Verify reports whether the proof links a den's member whose identity
// the reader holds as identity, its hash: the proof's maker hashes to it,
// and both signatures check. A reader gives the identity it kept for the
// member, or the den's where it kept none, never one from the proof.
func (p LinkProof) Verify(denID []byte, member int64, identity []byte) bool {
	if p.Check() != nil || len(denID) != IDSize || member <= 0 || len(identity) != IdentityHashSize {
		return false
	}
	if !bytes.Equal(IdentityHash(p.Maker.KEMHash, p.Maker.Sig), identity) {
		return false
	}
	return ed25519.Verify(ed25519.PublicKey(p.Key), linkClaim(denID, member, identity), p.LinkSig) &&
		ed25519.Verify(ed25519.PublicKey(p.Maker.Sig), linkAck(denID, member, p.Key), p.IDSig)
}

// linkClaim is what the link key signs: "dens-link-v1" ‖ den_id ‖ member ‖
// identity, the account it claims and the identity it claims it under.
func linkClaim(denID []byte, member int64, identity []byte) []byte {
	return join([]byte(linkClaimContext), denID, u64(member), identity)
}

// linkAck is what the identity signs: "dens-link-id-v1" ‖ den_id ‖ member
// ‖ key, the link key its account takes.
func linkAck(denID []byte, member int64, key []byte) []byte {
	return join([]byte(linkAckContext), denID, u64(member), key)
}

// NewLinkSeed makes a link key.
func NewLinkSeed() []byte { return Random(LinkSeedSize) }

// LinkPublic returns a link key's public half, or nil for a seed that
// isn't one.
func LinkPublic(seed []byte) Bytes {
	if len(seed) != LinkSeedSize {
		return nil
	}
	key := ed25519.NewKeyFromSeed(seed)
	defer clear(key)
	return Bytes(bytes.Clone(key.Public().(ed25519.PublicKey)))
}

// SignLinkClaim signs, with the link key, that a den's member under an
// identity is the key's holder.
func SignLinkClaim(seed, denID []byte, member int64, identity []byte) (Bytes, error) {
	if len(seed) != LinkSeedSize || len(denID) != IDSize || member <= 0 || len(identity) != IdentityHashSize {
		return nil, errors.New("a link's claim names a den, a member and their identity")
	}
	key := ed25519.NewKeyFromSeed(seed)
	defer clear(key)
	return ed25519.Sign(key, linkClaim(denID, member, identity)), nil
}

// SignLink signs, with the identity, that its member at a den takes a link
// key, by its public half.
func (k *IdentityKeys) SignLink(denID []byte, member int64, key []byte) (Bytes, error) {
	if len(denID) != IDSize || member <= 0 || len(key) != LinkKeySize {
		return nil, errors.New("a link names a den, a member and a public key")
	}
	return ed25519.Sign(k.sig, linkAck(denID, member, key)), nil
}

// LinkOutranks reports whether a link key outranks another: the newer
// count wins, one ahead of the other by less than half the circle, and at
// one count, or at two straight across it, the higher public key, so two
// devices that each hold one always settle on the same.
func LinkOutranks(count int64, key []byte, thanCount int64, thanKey []byte) bool {
	const half = MaxLinkCount / 2
	if ahead := ((count-thanCount)%MaxLinkCount + MaxLinkCount) % MaxLinkCount; ahead != 0 && ahead != half {
		return ahead < half
	}
	return bytes.Compare(key, thanKey) > 0
}

// NextLinkCount is the count a new key takes after one at count, or after
// none at 0: one on, and 1 after the last.
func NextLinkCount(count int64) int64 {
	if count < 1 || count >= MaxLinkCount {
		return 1
	}
	return count + 1
}

// linkCopyKey is what a den's copy is sealed with: a key from the member's
// seal at that den, under a label of its own.
func linkCopyKey(seal, denID []byte) ([]byte, error) {
	if len(seal) != SealSize || len(denID) != IDSize {
		return nil, errors.New("a link's copy is sealed with a seal, for a den")
	}
	return hkdf.Key(sha256.New, seal, denID, linkCopyContext, chacha20poly1305.KeySize)
}

// linkCopyAD binds a copy to the den, the member and the revision of the
// row it's written at.
func linkCopyAD(denID []byte, member, revision int64) []byte {
	return join([]byte(linkCopyContext), denID, u64(member), u64(revision))
}

// SealLinkCopy seals a link key and its count for the member's other
// devices at a den, for the revision the row is written at.
func SealLinkCopy(seal, denID []byte, member, revision int64, seed []byte, count int64) (Bytes, error) {
	if len(seed) != LinkSeedSize || count < 1 || count > MaxLinkCount || member <= 0 || revision < 1 {
		return nil, fmt.Errorf("a link's copy holds a key and a count of 1 to %d", int64(MaxLinkCount))
	}
	k, err := linkCopyKey(seal, denID)
	if err != nil {
		return nil, err
	}
	defer clear(k)
	// One buffer, cleared: appending to a clone of the seed would leave the
	// clone behind as the count outgrew it.
	plain := make([]byte, LinkSeedSize+8)
	defer clear(plain)
	copy(plain, seed)
	binary.BigEndian.PutUint64(plain[LinkSeedSize:], uint64(count))
	return sealWith(k, plain, linkCopyAD(denID, member, revision))
}

// OpenLinkCopy opens a den's copy of the member's link key, as written at
// a revision, and returns the key and its count. The caller clears the
// seed.
func OpenLinkCopy(seal, denID []byte, member, revision int64, sealed []byte) ([]byte, int64, error) {
	if len(sealed) != LinkCopySize {
		return nil, 0, ErrSealedOpen
	}
	k, err := linkCopyKey(seal, denID)
	if err != nil {
		return nil, 0, err
	}
	defer clear(k)
	plain, err := openWith(k, sealed, linkCopyAD(denID, member, revision))
	if err != nil || len(plain) != LinkSeedSize+8 {
		return nil, 0, ErrSealedOpen
	}
	defer clear(plain)
	count := binary.BigEndian.Uint64(plain[LinkSeedSize:])
	if count < 1 || count > MaxLinkCount {
		return nil, 0, ErrSealedOpen
	}
	return bytes.Clone(plain[:LinkSeedSize]), int64(count), nil
}

// Link is a member's own row at a den, as GET /api/me/link answers and a
// write does: its revision, 0 before the first write, when the rest says
// nothing; the switch; and, on a linked row, the count in the clear, the
// proof and the sealed copy. A row that's on with no proof is one a start
// over cleared, or a reset that couldn't sign there. An off row carries
// the switch alone.
type Link struct {
	Revision int64      `json:"revision"`
	Linked   bool       `json:"linked"`
	Count    int64      `json:"count,omitempty"`
	Proof    *LinkProof `json:"proof,omitempty"`
	Copy     Bytes      `json:"copy,omitempty"`
}

// LinkWrite writes a member's row over the revision read, one of three
// ways. Off: the switch alone. On: the count, the public key, both
// signatures and the copy, sealed for the next revision. On with the count
// alone: the proof and the copy cleared and the switch left on, for a
// device that holds no seal at the den to sign with.
type LinkWrite struct {
	Revision int64 `json:"revision"`
	Linked   bool  `json:"linked"`
	Count    int64 `json:"count,omitempty"`
	Key      Bytes `json:"key,omitempty"`
	LinkSig  Bytes `json:"link_sig,omitempty"`
	IDSig    Bytes `json:"id_sig,omitempty"`
	Copy     Bytes `json:"copy,omitempty"`
}

// Proved reports whether the write carries a proof.
func (w LinkWrite) Proved() bool {
	return w.Key != nil || w.LinkSig != nil || w.IDSig != nil || w.Copy != nil
}

// Check checks a write is one of the three a row takes.
func (w LinkWrite) Check() error {
	switch {
	case w.Revision < 0:
		return errors.New("revision: 0 or more")
	case !w.Linked:
		if w.Count != 0 || w.Proved() {
			return errors.New("an off row holds nothing of the key")
		}
		return nil
	case w.Count < 1 || w.Count > MaxLinkCount:
		return fmt.Errorf("count: 1 to %d", int64(MaxLinkCount))
	case !w.Proved():
		return nil
	case len(w.Key) != LinkKeySize || len(w.LinkSig) != SignatureSize || len(w.IDSig) != SignatureSize || len(w.Copy) != LinkCopySize:
		return errors.New("a linked row holds a public key, two signatures and a sealed copy")
	}
	return nil
}

// LinkUpdated says the member's link row is at a new revision.
type LinkUpdated struct {
	Revision int64 `json:"revision"`
}

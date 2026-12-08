package denproto

import (
	"crypto/hkdf"
	"crypto/sha256"
	"encoding/json"
	"errors"

	"golang.org/x/crypto/chacha20poly1305"
)

// Carrying a new device into a member's other dens.
//
// A device another of the member's just approved at one den is signed in
// to their other dens by that device. The two share a carry key, made by
// HKDF from the key of the exchange that approved it, under a label of its
// own, so it is as good as the digits the member compared. Boxes sealed
// under it cross the den of the approval as Relay's do, in relay.signal
// frames of Relay's size, which that den passes and can't open. For each
// other den the approving device boxes where it is and the member's DM
// seal there; the new device makes a device key and boxes its public half
// back; and the approving device registers that key on its own session,
// at POST /api/me/devices. The new device asks and the approving one
// answers, so only the new device repeats itself.

const (
	carryKeyContext   = "dens-carry-v1"
	carryBoxContext   = "dens-carry-box-v1"
	vouchProofContext = "dens-vouch-v1"
)

// MaxMemberDevices is how many devices a member has before POST
// /api/me/devices adds no more.
const MaxMemberDevices = 32

// CodeSealChanged refuses a device key vouched with another seal's check
// than the member's now: they started over since the seal was handed on.
const CodeSealChanged = "seal_changed"

// CarryKey makes the key a carry's boxes are sealed with, from the key of
// the exchange that approved the new device. A key of all zeros is a key
// that was cleared, and makes none.
func CarryKey(exchangeKey []byte) (Bytes, error) {
	if len(exchangeKey) != DMKeySize || Equal(exchangeKey, make([]byte, DMKeySize)) {
		return nil, errors.New("a carry key comes from an exchange's key")
	}
	return hkdf.Key(sha256.New, exchangeKey, nil, carryKeyContext, chacha20poly1305.KeySize)
}

// CarryBoxAD binds a carry's box to the den it crosses, the new device by
// its key ID there, and its direction, so a box read back to its sender, or
// in another den, opens nowhere.
func CarryBoxAD(denID, newKeyID []byte, toNew bool) []byte {
	dir := byte(0)
	if toNew {
		dir = 1
	}
	return join([]byte(carryBoxContext), denID, newKeyID, []byte{dir})
}

// Kinds of a carry's box. The new device sends hello and key; the
// approving device answers with bring, left and end.
const (
	CarryHello = "hello" // the new device is signed in and asks what comes
	CarryBring = "bring" // a den the approving device signs it in to
	CarryLeft  = "left"  // a den it can't, to sign in to by hand
	CarryKeyOf = "key"   // the new device's key for a den brought
	CarryEnd   = "end"   // nothing comes: declined, or no other den
)

// Why a den is left for a sign-in by hand.
const (
	CarryOffline   = "offline"    // not connected on the approving device
	CarrySignedOut = "signed_out" // that device is out of it
	CarryNoKey     = "no_key"     // it holds no DM seal in use there
	CarryWaiting   = "waiting"    // Start over everywhere isn't finished there
	CarryOld       = "old"        // the den has no route to vouch at
	CarryFailed    = "failed"     // tried, and not brought
)

// CarryBox is what a carry's box holds, by its kind. A hello carries the
// new device's Label, and In, the first CarryInSize bytes of the ID of each
// den it's in already, so those aren't offered. A bring carries the den, its place I of N in the
// list, where it is, the member there as the approving device knows them,
// and their seal there; a left the same without the seal, and Why. A key
// carries the den, the new device's public key for it, and its Label.
type CarryBox struct {
	T           string `json:"t"`
	I           int    `json:"i,omitempty"`
	N           int    `json:"n,omitempty"`
	Den         Bytes  `json:"den,omitempty"`
	URL         string `json:"url,omitempty"`
	Name        string `json:"name,omitempty"`
	Member      string `json:"member,omitempty"`
	Username    string `json:"username,omitempty"`
	DisplayName string `json:"display_name,omitempty"`
	Role        string `json:"role,omitempty"`
	Seal        Bytes  `json:"seal,omitempty"`
	Why         string `json:"why,omitempty"`
	Key         Bytes  `json:"key,omitempty"`
	Label       string `json:"label,omitempty"`
	In          Bytes  `json:"in,omitempty"`
}

// CarryInSize is how much of a den's ID a hello names it by, and
// MaxCarryIn how many dens it names: what fits its box beside the longest
// label. A den past them is offered, and found signed in to.
const (
	CarryInSize = 6
	MaxCarryIn  = 60
)

// MaxCarryDens bounds the list a carry offers, which a device holds in
// memory for its ten minutes.
const MaxCarryDens = 100

var errCarryBox = errors.New("malformed carry box")

// CheckCarryBox reports whether a box is one its reader takes: of its
// kind's shape, and no longer than Relay's box holds.
func CheckCarryBox(b CarryBox) error {
	if err := b.check(); err != nil {
		return err
	}
	note, err := json.Marshal(b)
	clear(note)
	if err != nil || len(note) > MaxRelayNote {
		return errCarryBox
	}
	return nil
}

// SealCarryBox seals a box under a carry's key, at Relay's size.
func SealCarryBox(key, ad []byte, b CarryBox) (Bytes, error) {
	if err := b.check(); err != nil {
		return nil, err
	}
	note, err := json.Marshal(b)
	if err != nil {
		return nil, err
	}
	defer clear(note)
	return SealRelayBox(key, ad, note)
}

// OpenCarryBox opens a box under a carry's key and checks its shape. One
// that doesn't open is Relay's, or nobody's: ErrSealedOpen.
func OpenCarryBox(key, ad, box []byte) (CarryBox, error) {
	note, err := OpenRelayBox(key, ad, box)
	if err != nil {
		return CarryBox{}, err
	}
	defer clear(note)
	var b CarryBox
	if err := json.Unmarshal(note, &b); err != nil {
		return CarryBox{}, errCarryBox
	}
	if err := b.check(); err != nil {
		clear(b.Seal)
		return CarryBox{}, err
	}
	return b, nil
}

// check holds each kind of box to what it carries. A box comes from the
// member's own other device, so this guards against a newer or broken
// Dens, not an attacker. A reader drops a box of a kind it doesn't know,
// and ignores a field it doesn't.
func (b CarryBox) check() error {
	label := func() bool {
		name, err := CleanName(b.Label, MaxLabelRunes)
		return err == nil && name == b.Label
	}
	place := func() bool {
		if len(b.Den) != IDSize || b.N < 1 || b.N > MaxCarryDens || b.I < 0 || b.I >= b.N {
			return false
		}
		if u, err := NormalizeDenURL(b.URL); err != nil || u != b.URL {
			return false
		}
		if name, err := CleanName(b.Name, MaxNameRunes); err != nil || name != b.Name {
			return false
		}
		u, err := NormalizeUsername(b.Username)
		return err == nil && u == b.Username
	}
	switch b.T {
	case CarryHello:
		if !label() || len(b.In)%CarryInSize != 0 || len(b.In) > CarryInSize*MaxCarryIn {
			return errCarryBox
		}
	case CarryEnd:
	case CarryBring:
		if !place() || len(b.Seal) != SealSize {
			return errCarryBox
		}
		if _, err := ParseID(b.Member); err != nil {
			return errCarryBox
		}
		if name, err := CleanName(b.DisplayName, MaxNameRunes); err != nil || name != b.DisplayName {
			return errCarryBox
		}
		if b.Role != RoleMember && b.Role != RoleModerator && b.Role != RoleOwner {
			return errCarryBox
		}
	case CarryLeft:
		if !place() || len(b.Seal) != 0 {
			return errCarryBox
		}
		// Any reason of a reason's shape, so a later Dens can give one
		// this one has no words for.
		if !carryWhy(b.Why) {
			return errCarryBox
		}
	case CarryKeyOf:
		if len(b.Den) != IDSize || len(b.Key) != PublicKeySize || !label() {
			return errCarryBox
		}
	default:
		return errCarryBox
	}
	return nil
}

// carryWhy reports whether why is shaped as a reason a den is left: up to
// 32 lowercase letters and underscores.
func carryWhy(why string) bool {
	if len(why) == 0 || len(why) > 32 {
		return false
	}
	for _, r := range why {
		if (r < 'a' || r > 'z') && r != '_' {
			return false
		}
	}
	return true
}

// VouchRequest registers another device key for the session's member: the
// new device's public key and label; the check of the DM seal the calling
// device handed it, which must be the member's now; and the calling
// device's proof, its key's signature over VouchMessage for a nonce of the
// den's, so a session's token alone registers nothing.
type VouchRequest struct {
	PublicKey   Bytes  `json:"public_key"`
	DeviceLabel string `json:"device_label"`
	SealCheck   Bytes  `json:"seal_check"`
	Nonce       Bytes  `json:"nonce"`
	Proof       Bytes  `json:"proof"`
}

// VouchMessage is what a device signs to vouch for another's key:
// "dens-vouch-v1" ‖ den_id ‖ key_id ‖ nonce ‖ the new public key. Its
// context is its own, so a proof made to sign in vouches for nothing.
func VouchMessage(denID, keyID, nonce, newKey []byte) []byte {
	return join([]byte(vouchProofContext), denID, keyID, nonce, newKey)
}

package denproto

import (
	"bytes"
	"crypto/ed25519"
	"errors"
	"strings"
	"testing"
)

func carryKeyOf(t *testing.T) Bytes {
	t.Helper()
	key, err := CarryKey(Random(DMKeySize))
	if err != nil {
		t.Fatal(err)
	}
	return key
}

// A carry's key comes from an exchange's key alone: one of another size,
// or one that was cleared, makes none, and two exchanges make two keys.
func TestCarryKey(t *testing.T) {
	x := Random(DMKeySize)
	a, err := CarryKey(x)
	if err != nil || len(a) != 32 || bytes.Equal(a, x) {
		t.Fatalf("a carry key: %d bytes, %v", len(a), err)
	}
	if b, _ := CarryKey(x); !bytes.Equal(a, b) {
		t.Error("one exchange made two carry keys")
	}
	if b, _ := CarryKey(Random(DMKeySize)); bytes.Equal(a, b) {
		t.Error("two exchanges made one carry key")
	}
	for name, bad := range map[string][]byte{"cleared": make([]byte, DMKeySize), "short": x[:DMKeySize-1], "none": nil} {
		if _, err := CarryKey(bad); err == nil {
			t.Errorf("a %s key made a carry key", name)
		}
	}
}

func bringBox() CarryBox {
	return CarryBox{T: CarryBring, I: 1, N: 3, Den: Random(IDSize), URL: "https://den.example.com", Name: "Raid Night",
		Member: "7", Username: "sam", DisplayName: "Sam", Role: RoleMember, Seal: NewSeal()}
}

// A box opens under its carry's key for the den it crossed, the new
// device it's for and the way it went, and nowhere else: not read back to
// its sender, not in another den, not for another device, and not as one
// of Relay's, which is how a device older than carries meets it.
func TestACarryBoxOpensForItsCarryAlone(t *testing.T) {
	key, den, device := carryKeyOf(t), Random(IDSize), Random(IDSize)
	b := bringBox()
	box, err := SealCarryBox(key, CarryBoxAD(den, device, true), b)
	if err != nil {
		t.Fatal(err)
	}
	if len(box) != RelayBoxSize {
		t.Fatalf("a carry's box is %d bytes, not Relay's %d", len(box), RelayBoxSize)
	}
	got, err := OpenCarryBox(key, CarryBoxAD(den, device, true), box)
	if err != nil || got.T != CarryBring || !bytes.Equal(got.Seal, b.Seal) || !bytes.Equal(got.Den, b.Den) || got.URL != b.URL ||
		got.Name != b.Name || got.Member != b.Member || got.Username != b.Username || got.DisplayName != b.DisplayName ||
		got.Role != b.Role || got.I != 1 || got.N != 3 {
		t.Fatalf("the box opened as %+v: %v", got, err)
	}
	for name, open := range map[string]func() error{
		"read back to its sender": func() error { _, err := OpenCarryBox(key, CarryBoxAD(den, device, false), box); return err },
		"in another den":          func() error { _, err := OpenCarryBox(key, CarryBoxAD(Random(IDSize), device, true), box); return err },
		"for another device":      func() error { _, err := OpenCarryBox(key, CarryBoxAD(den, Random(IDSize), true), box); return err },
		"under another carry":     func() error { _, err := OpenCarryBox(carryKeyOf(t), CarryBoxAD(den, device, true), box); return err },
		"as one of Relay's": func() error {
			relay, err := RelayKey(b.Seal, den)
			if err != nil {
				t.Fatal(err)
			}
			_, err = OpenRelayBox(relay, RelayBoxAD(den, 7, device, nil), box)
			return err
		},
	} {
		if err := open(); !errors.Is(err, ErrSealedOpen) {
			t.Errorf("a box %s: %v", name, err)
		}
	}
	// One of Relay's, under the member's seal, is none of a carry's.
	relay, err := RelayKey(b.Seal, den)
	if err != nil {
		t.Fatal(err)
	}
	theirs, err := SealRelayBox(relay, RelayBoxAD(den, 7, device, nil), []byte(`{"t":"hello","label":"x"}`))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := OpenCarryBox(key, CarryBoxAD(den, device, false), theirs); !errors.Is(err, ErrSealedOpen) {
		t.Errorf("one of Relay's boxes under a carry's key: %v", err)
	}
}

// Each kind of box holds what its kind carries and no more, and one that
// doesn't is neither sealed nor taken once opened.
func TestWhatACarryBoxHolds(t *testing.T) {
	key, ad := carryKeyOf(t), CarryBoxAD(Random(IDSize), Random(IDSize), true)
	pub := Bytes(make(ed25519.PublicKey, PublicKeySize))
	left := bringBox()
	left.T, left.Seal, left.Why, left.Member, left.DisplayName, left.Role = CarryLeft, nil, CarryOffline, "", "", ""
	change := func(b CarryBox, f func(*CarryBox)) CarryBox { f(&b); return b }
	for name, b := range map[string]CarryBox{
		"hello":                       {T: CarryHello, Label: "Pearl (Linux)"},
		"hello from a device in dens": {T: CarryHello, Label: "Pearl (Linux)", In: Random(3 * CarryInSize)},
		"end":                         {T: CarryEnd},
		"bring":                       bringBox(),
		"left":                        left,
		"key":                         {T: CarryKeyOf, Den: Random(IDSize), Key: pub, Label: "Pearl (Linux)"},
		// A reason a later Dens gives, which this one has no words for.
		"left for a reason unknown": change(left, func(b *CarryBox) { b.Why = "moved_away" }),
	} {
		if err := CheckCarryBox(b); err != nil {
			t.Errorf("a %s box: %v", name, err)
		}
		box, err := SealCarryBox(key, ad, b)
		if err != nil {
			t.Errorf("seal a %s box: %v", name, err)
			continue
		}
		if got, err := OpenCarryBox(key, ad, box); err != nil || got.T != b.T {
			t.Errorf("open a %s box: %+v %v", name, got, err)
		}
	}
	for name, b := range map[string]CarryBox{
		"of no kind":                    {},
		"of an unknown kind":            {T: "take"},
		"hello with a label unclean":    {T: CarryHello, Label: " Pearl "},
		"hello with a long label":       {T: CarryHello, Label: strings.Repeat("x", MaxLabelRunes+1)},
		"hello with half a den":         {T: CarryHello, Label: "Pearl", In: Random(CarryInSize + 1)},
		"hello in too many dens":        {T: CarryHello, Label: "Pearl", In: Random(CarryInSize * (MaxCarryIn + 1))},
		"bring with no seal":            change(bringBox(), func(b *CarryBox) { b.Seal = nil }),
		"bring with a short seal":       change(bringBox(), func(b *CarryBox) { b.Seal = b.Seal[:SealSize-1] }),
		"bring with a short den":        change(bringBox(), func(b *CarryBox) { b.Den = b.Den[:IDSize-1] }),
		"bring past the list":           change(bringBox(), func(b *CarryBox) { b.I = b.N }),
		"bring of a list too long":      change(bringBox(), func(b *CarryBox) { b.N = MaxCarryDens + 1 }),
		"bring of no list":              change(bringBox(), func(b *CarryBox) { b.I, b.N = 0, 0 }),
		"bring at a plain http address": change(bringBox(), func(b *CarryBox) { b.URL = "http://den.example.com" }),
		"bring at an address with a path": change(bringBox(), func(b *CarryBox) {
			b.URL = "https://den.example.com/api"
		}),
		"bring with a username unclean": change(bringBox(), func(b *CarryBox) { b.Username = "Sam" }),
		"bring with no member":          change(bringBox(), func(b *CarryBox) { b.Member = "" }),
		"bring with an unknown role":    change(bringBox(), func(b *CarryBox) { b.Role = "admin" }),
		"left with a seal":              change(left, func(b *CarryBox) { b.Seal = NewSeal() }),
		"left with no reason":           change(left, func(b *CarryBox) { b.Why = "" }),
		"left for a reason unshaped":    change(left, func(b *CarryBox) { b.Why = "Tired!" }),
		"left for a reason too long":    change(left, func(b *CarryBox) { b.Why = strings.Repeat("a", 33) }),
		"key with a short key":          {T: CarryKeyOf, Den: Random(IDSize), Key: pub[:PublicKeySize-1], Label: "Pearl"},
		"key for no den":                {T: CarryKeyOf, Key: pub, Label: "Pearl"},
	} {
		if err := CheckCarryBox(b); err == nil {
			t.Errorf("a box %s passed", name)
		}
		if _, err := SealCarryBox(key, ad, b); err == nil {
			t.Errorf("a box %s was sealed", name)
		}
	}
}

// The longest box a den makes fits Relay's: its names at their longest in
// bytes, as JSON writes them, at the longest address.
func TestTheLongestCarryBoxFits(t *testing.T) {
	b := bringBox()
	b.I, b.N = MaxCarryDens-1, MaxCarryDens
	b.URL = "https://" + strings.Repeat("a", maxURLLength-len("https://"))
	// "<" is one rune a name may hold that JSON writes as six bytes.
	b.Name, b.DisplayName = strings.Repeat("<", MaxNameRunes), strings.Repeat("<", MaxNameRunes)
	b.Username = strings.Repeat("a", 32)
	b.Member = "9223372036854775807"
	b.Role = RoleModerator
	if name, err := CleanName(b.Name, MaxNameRunes); err != nil || name != b.Name {
		t.Fatalf("the test's name isn't one a den takes: %v", err)
	}
	if u, err := NormalizeUsername(b.Username); err != nil || u != b.Username {
		t.Skipf("the test's username isn't one a den takes: %v", err)
	}
	if err := CheckCarryBox(b); err != nil {
		t.Fatalf("the longest box doesn't fit Relay's: %v", err)
	}
	hello := CarryBox{T: CarryHello, Label: strings.Repeat("<", MaxLabelRunes), In: Random(CarryInSize * MaxCarryIn)}
	if err := CheckCarryBox(hello); err != nil {
		t.Fatalf("the longest hello doesn't fit Relay's: %v", err)
	}
}

// A vouch's proof is over the den, the vouching device, the den's nonce
// and the new key, under a context of its own: it's no proof to sign in
// with, and none for another key.
func TestVouchMessage(t *testing.T) {
	den, key, nonce, pub := Random(IDSize), Random(IDSize), Random(NonceSize), Random(PublicKeySize)
	m := VouchMessage(den, key, nonce, pub)
	if !bytes.HasPrefix(m, []byte("dens-vouch-v1")) {
		t.Fatal("a vouch's message doesn't start with its context")
	}
	if bytes.Equal(m, ProofMessage(den, key, nonce)) || bytes.HasPrefix(m, ProofMessage(den, key, nonce)) {
		t.Error("a vouch's message is a sign-in's")
	}
	if bytes.Equal(m, VouchMessage(den, key, nonce, Random(PublicKeySize))) {
		t.Error("two keys make one message")
	}
	if !KnownCode(CodeSealChanged) {
		t.Error("seal_changed isn't one of the protocol's codes")
	}
}

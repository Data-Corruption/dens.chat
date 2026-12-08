package denproto

import (
	"bytes"
	"encoding/json"
	"os"
	"reflect"
	"testing"
)

// carryVector is the carry's formats as v1.19.0 speaks them, in
// testdata/carry.json: two devices of different versions make the same
// key, bind a box alike and read each other's, and a den of another
// version checks the same proof.
type carryVector struct {
	About       string   `json:"about"`
	ExchangeKey Bytes    `json:"exchange_key"`
	CarryKey    Bytes    `json:"carry_key"`
	Den         Bytes    `json:"den"`
	NewKeyID    Bytes    `json:"new_key_id"`
	ADToNew     Bytes    `json:"ad_to_new"`
	ADFromNew   Bytes    `json:"ad_from_new"`
	Box         Bytes    `json:"box"`
	Holds       CarryBox `json:"holds"`
	Hello       Bytes    `json:"hello"`
	HelloHolds  CarryBox `json:"hello_holds"`
	Left        Bytes    `json:"left"`
	LeftHolds   CarryBox `json:"left_holds"`
	Key         Bytes    `json:"key"`
	KeyHolds    CarryBox `json:"key_holds"`
	End         Bytes    `json:"end"`
	EndHolds    CarryBox `json:"end_holds"`
	Vouch       struct {
		Den       Bytes `json:"den"`
		KeyID     Bytes `json:"key_id"`
		Nonce     Bytes `json:"nonce"`
		PublicKey Bytes `json:"public_key"`
		Message   Bytes `json:"message"`
	} `json:"vouch"`
}

// The carry's formats are v1.19.0's: a device or a den of another version
// makes the same key from an exchange's, binds a box the same way, reads
// the same box, and signs or checks the same message for a vouch.
func TestCarryFormatsAsReleased(t *testing.T) {
	b, err := os.ReadFile("testdata/carry.json")
	if err != nil {
		t.Fatal(err)
	}
	var v carryVector
	if err := json.Unmarshal(b, &v); err != nil {
		t.Fatal(err)
	}
	if key, err := CarryKey(v.ExchangeKey); err != nil || !bytes.Equal(key, v.CarryKey) {
		t.Errorf("the carry key from the exchange's: %v", err)
	}
	if !bytes.Equal(CarryBoxAD(v.Den, v.NewKeyID, true), v.ADToNew) || !bytes.Equal(CarryBoxAD(v.Den, v.NewKeyID, false), v.ADFromNew) {
		t.Error("a box's associated data changed")
	}
	if !bytes.HasPrefix(v.ADToNew, []byte("dens-carry-box-v1")) || v.ADToNew[len(v.ADToNew)-1] != 1 || v.ADFromNew[len(v.ADFromNew)-1] != 0 {
		t.Error("the released associated data isn't the context, the den, the device and the way")
	}
	for name, c := range map[string]struct {
		box, ad Bytes
		holds   CarryBox
	}{
		"bring": {v.Box, v.ADToNew, v.Holds}, "left": {v.Left, v.ADToNew, v.LeftHolds}, "end": {v.End, v.ADToNew, v.EndHolds},
		"hello": {v.Hello, v.ADFromNew, v.HelloHolds}, "key": {v.Key, v.ADFromNew, v.KeyHolds},
	} {
		got, err := OpenCarryBox(v.CarryKey, c.ad, c.box)
		if err != nil {
			t.Errorf("the released %s doesn't open: %v", name, err)
			continue
		}
		if !reflect.DeepEqual(got, c.holds) {
			t.Errorf("the released %s opens as %+v, not %+v", name, got, c.holds)
		}
	}
	// The names a box's fields go by, which another version reads.
	var raw map[string]json.RawMessage
	if err := json.Unmarshal(b, &raw); err != nil {
		t.Fatal(err)
	}
	for box, names := range map[string][]string{
		"holds":       {"t", "i", "n", "den", "url", "name", "member", "username", "display_name", "role", "seal"},
		"left_holds":  {"t", "i", "n", "den", "url", "name", "member", "username", "display_name", "role", "why"},
		"hello_holds": {"t", "label", "in"},
		"key_holds":   {"t", "den", "key", "label"},
		"end_holds":   {"t"},
	} {
		var fields map[string]json.RawMessage
		if err := json.Unmarshal(raw[box], &fields); err != nil {
			t.Fatal(err)
		}
		if len(fields) != len(names) {
			t.Errorf("%s holds %d fields, not %d", box, len(fields), len(names))
		}
		for _, name := range names {
			if _, ok := fields[name]; !ok {
				t.Errorf("%s no longer carries %q", box, name)
			}
		}
	}
	if msg := VouchMessage(v.Vouch.Den, v.Vouch.KeyID, v.Vouch.Nonce, v.Vouch.PublicKey); !bytes.Equal(msg, v.Vouch.Message) {
		t.Error("the message a vouch's proof signs changed")
	}
}

// The words and limits two versions of Dens must agree on, spelled out: a
// constant renamed in Go keeps its name on the wire.
func TestCarryWordsAsReleased(t *testing.T) {
	for got, want := range map[string]string{
		CarryHello: "hello", CarryBring: "bring", CarryLeft: "left", CarryKeyOf: "key", CarryEnd: "end",
		CarryOffline: "offline", CarrySignedOut: "signed_out", CarryNoKey: "no_key", CarryWaiting: "waiting",
		CarryOld: "old", CarryFailed: "failed", CodeSealChanged: "seal_changed",
	} {
		if got != want {
			t.Errorf("%q was released as %q", got, want)
		}
	}
	// A device reads no more than these of another version's, and a den
	// takes no more devices.
	if CarryInSize != 6 || MaxCarryIn != 60 || MaxCarryDens != 100 || MaxMemberDevices != 32 {
		t.Error("a limit of the carry's changed")
	}
	b, err := json.Marshal(VouchRequest{PublicKey: Bytes{1}, DeviceLabel: "phone", SealCheck: Bytes{2}, Nonce: Bytes{3}, Proof: Bytes{4}})
	if want := `{"public_key":"AQ","device_label":"phone","seal_check":"Ag","nonce":"Aw","proof":"BA"}`; err != nil || string(b) != want {
		t.Errorf("a vouch goes as %s, not %s (%v)", b, want, err)
	}
	// The flags a device looks for before it saves a link or vouches.
	b, err = json.Marshal(Den{CollectionLinks: true, Vouch: true})
	var flags map[string]any
	if err != nil || json.Unmarshal(b, &flags) != nil || flags["collection_links"] != true || flags["vouch"] != true {
		t.Errorf("a den's flags go as %s (%v)", b, err)
	}
}

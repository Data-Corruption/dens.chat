package den

import (
	"context"
	"crypto/ed25519"
	"encoding/json"
	"testing"
	"time"

	"github.com/Data-Corruption/dens.chat/internal/denproto"
)

// voucher is a member with the device they joined on, whose key signs
// their vouches, and the seal they joined with.
type voucher struct {
	f    *fixture
	s    *Session
	dev  device
	seal denproto.Bytes
}

func newVoucher(t *testing.T, f *fixture, code []byte, username string) voucher {
	t.Helper()
	dev := newDevice()
	joined, err := f.join(code, username, dev)
	if err != nil {
		t.Fatal(err)
	}
	s, err := f.d.Authenticate(context.Background(), joined.Token)
	if err != nil {
		t.Fatal(err)
	}
	return voucher{f: f, s: s, dev: dev, seal: f.seals[s.MemberID]}
}

// request makes a vouch for key as the voucher's own device makes one:
// the check of the member's seal, and a proof over a nonce of the den's.
func (v voucher) request(key ed25519.PublicKey) denproto.VouchRequest {
	v.f.t.Helper()
	info, _ := v.f.d.Info()
	check, err := denproto.SealCheck(v.seal, info.ID)
	if err != nil {
		v.f.t.Fatal(err)
	}
	nonce, _ := v.f.proof(v.dev)
	return denproto.VouchRequest{PublicKey: denproto.Bytes(key), DeviceLabel: "phone", SealCheck: check, Nonce: nonce,
		Proof: ed25519.Sign(v.dev.key, denproto.VouchMessage(info.ID, v.dev.id(), nonce, key))}
}

func (f *fixture) login(dev device) (denproto.SessionResponse, error) {
	nonce, proof := f.proof(dev)
	return f.d.Login(context.Background(), denproto.LoginRequest{KeyID: dev.id(), Nonce: nonce, Proof: proof})
}

func (f *fixture) deviceOf(s *Session, id []byte) (denproto.Device, bool) {
	f.t.Helper()
	list, err := f.d.Devices(context.Background(), s)
	if err != nil {
		f.t.Fatal(err)
	}
	for _, d := range list.Devices {
		if denproto.Equal(d.KeyID, id) {
			return d, true
		}
	}
	return denproto.Device{}, false
}

// A device of a member's registers another key for them, which then signs
// in by itself: no password, no request, and no session until it does.
// Only the member's sessions hear of it.
func TestVouchAddsADeviceThatSignsIn(t *testing.T) {
	f := newFixture(t)
	ctx := context.Background()
	gail := newVoucher(t, f, f.create(), "gail")
	inv, err := f.d.CreateInvite(ctx, gail.s, denproto.InviteCreateRequest{})
	if err != nil {
		t.Fatal(err)
	}
	hank := newVoucher(t, f, inv.Code, "hank")
	mine, _, _, _ := f.d.Hub.Subscribe(gail.s.MemberID, true, "", 0)
	theirs, _, _, _ := f.d.Hub.Subscribe(hank.s.MemberID, false, "", 0)

	phone := newDevice()
	if _, err := f.login(phone); !denproto.IsCode(err, denproto.CodeUnauthorized) {
		t.Fatalf("a key nobody vouched for signed in: %v", err)
	}
	dev, err := f.d.Vouch(ctx, gail.s, gail.request(phone.key.Public().(ed25519.PublicKey)))
	if err != nil {
		t.Fatal(err)
	}
	if !denproto.Equal(dev.KeyID, phone.id()) || dev.Label != "phone" || dev.LastSeenAt >= dev.CreatedAt || denproto.CheckDevice(dev) != nil {
		t.Fatalf("the device vouched: %+v", dev)
	}
	e := <-mine.Events
	var added denproto.Device
	if json.Unmarshal(e.D, &added); e.T != denproto.EventDeviceAdded || !denproto.Equal(added.KeyID, phone.id()) {
		t.Fatalf("the member's sessions heard %s %+v", e.T, added)
	}
	if got := drain(theirs); len(got) != 0 {
		t.Fatalf("another member heard %v", got)
	}
	var sessions int
	if err := f.db.QueryRow(`SELECT count(*) FROM den_sessions WHERE key_id = ?`, []byte(phone.id())).Scan(&sessions); err != nil || sessions != 0 {
		t.Fatalf("a vouched key holds %d sessions before it signs in, %v", sessions, err)
	}

	resp, err := f.login(phone)
	if err != nil {
		t.Fatalf("the vouched key signs in: %v", err)
	}
	s, err := f.d.Authenticate(ctx, resp.Token)
	if err != nil || s.MemberID != gail.s.MemberID {
		t.Fatalf("it is signed in as %+v, %v", s, err)
	}
	if listed, ok := f.deviceOf(gail.s, phone.id()); !ok || listed.LastSeenAt < listed.CreatedAt {
		t.Fatalf("once signed in, the device reads %+v", listed)
	}
	// A key a carry made and its device didn't keep is one the device
	// signs out itself, with the session it just got.
	if err := f.d.RevokeDevice(ctx, s, phone.id()); err != nil {
		t.Fatalf("the device signing its own key out: %v", err)
	}
	if _, ok := f.deviceOf(gail.s, phone.id()); ok {
		t.Fatal("a key its device signed out is still the member's")
	}
	if _, err := f.login(phone); !denproto.IsCode(err, denproto.CodeUnauthorized) {
		t.Fatalf("a key its device signed out signed in: %v", err)
	}
}

// What the den refuses: a seal's check that isn't the member's, a proof
// that isn't the calling device's over this nonce and this key, a key it
// holds already, and a member's thirty-third device.
func TestWhatAVouchRefuses(t *testing.T) {
	f := newFixture(t)
	ctx := context.Background()
	gail := newVoucher(t, f, f.create(), "gail")
	inv, err := f.d.CreateInvite(ctx, gail.s, denproto.InviteCreateRequest{})
	if err != nil {
		t.Fatal(err)
	}
	hank := newVoucher(t, f, inv.Code, "hank")
	info, _ := f.d.Info()
	phone := newDevice()
	pub := phone.key.Public().(ed25519.PublicKey)

	req := gail.request(pub)
	req.SealCheck, _ = denproto.SealCheck(denproto.NewSeal(), info.ID)
	_, err = f.d.Vouch(ctx, gail.s, req)
	wantCode(t, err, denproto.CodeSealChanged)

	// The proof is the calling session's own device's.
	req = gail.request(pub)
	req.Proof = ed25519.Sign(hank.dev.key, denproto.VouchMessage(info.ID, gail.dev.id(), req.Nonce, pub))
	_, err = f.d.Vouch(ctx, gail.s, req)
	wantCode(t, err, denproto.CodeBadSignature)
	// Over this key, not another.
	other := newDevice()
	req = gail.request(other.key.Public().(ed25519.PublicKey))
	req.PublicKey = denproto.Bytes(pub)
	_, err = f.d.Vouch(ctx, gail.s, req)
	wantCode(t, err, denproto.CodeBadSignature)
	// A proof made to sign in vouches for nothing.
	nonce, signIn := f.proof(gail.dev)
	req = gail.request(pub)
	req.Nonce, req.Proof = nonce, signIn
	_, err = f.d.Vouch(ctx, gail.s, req)
	wantCode(t, err, denproto.CodeBadSignature)
	// A nonce works once, and a refused vouch spent it.
	_, err = f.d.Vouch(ctx, gail.s, req)
	wantCode(t, err, denproto.CodeBadNonce)
	// A session vouches as its own member, whoever's seal it names.
	req = hank.request(pub)
	req.SealCheck, _ = denproto.SealCheck(gail.seal, info.ID)
	_, err = f.d.Vouch(ctx, hank.s, req)
	wantCode(t, err, denproto.CodeSealChanged)

	for name, bad := range map[string]func(*denproto.VouchRequest){
		"public_key":   func(r *denproto.VouchRequest) { r.PublicKey = r.PublicKey[:16] },
		"seal_check":   func(r *denproto.VouchRequest) { r.SealCheck = nil },
		"nonce":        func(r *denproto.VouchRequest) { r.Nonce = nil },
		"proof":        func(r *denproto.VouchRequest) { r.Proof = r.Proof[:10] },
		"device_label": func(r *denproto.VouchRequest) { r.DeviceLabel = "" },
	} {
		req := gail.request(pub)
		bad(&req)
		if _, err := f.d.Vouch(ctx, gail.s, req); !denproto.IsCode(err, denproto.CodeInvalidField) {
			t.Fatalf("a vouch with a bad %s: %v", name, err)
		}
	}
	if _, ok := f.deviceOf(gail.s, phone.id()); ok {
		t.Fatal("a refused vouch registered the key")
	}

	if _, err := f.d.Vouch(ctx, gail.s, gail.request(pub)); err != nil {
		t.Fatal(err)
	}
	_, err = f.d.Vouch(ctx, gail.s, gail.request(pub))
	wantCode(t, err, denproto.CodeKeyExists)
	// Another member can't take a key that is someone's.
	_, err = f.d.Vouch(ctx, hank.s, hank.request(pub))
	wantCode(t, err, denproto.CodeKeyExists)

	// Hank has one device; thirty-one more are the cap.
	for i := 1; i < denproto.MaxMemberDevices; i++ {
		if _, err := f.d.Vouch(ctx, hank.s, hank.request(newDevice().key.Public().(ed25519.PublicKey))); err != nil {
			t.Fatalf("device %d: %v", i+1, err)
		}
	}
	_, err = f.d.Vouch(ctx, hank.s, hank.request(newDevice().key.Public().(ed25519.PublicKey)))
	wantCode(t, err, denproto.CodeForbidden)
}

// A new password signs out the device that vouches, and the write that
// registers a key looks for that device itself, so a vouch whose proof was
// checked before the password changed adds nothing after it. The password
// changes here where Vouch reads the den's clock, between the two.
func TestANewPasswordEndsAVouch(t *testing.T) {
	f := newFixture(t)
	ctx := context.Background()
	gail := newVoucher(t, f, f.create(), "gail")
	laptop := newDevice()
	if _, err := f.d.Vouch(ctx, gail.s, gail.request(laptop.key.Public().(ed25519.PublicKey))); err != nil {
		t.Fatal(err)
	}
	resp, err := f.login(laptop)
	if err != nil {
		t.Fatal(err)
	}
	onLaptop, err := f.d.Authenticate(ctx, resp.Token)
	if err != nil {
		t.Fatal(err)
	}
	theirs := newDevice()
	req := gail.request(theirs.key.Public().(ed25519.PublicKey))
	clock := f.d.now
	changed := false
	f.d.now = func() time.Time {
		if !changed {
			changed = true
			out, err := f.d.ChangePassword(ctx, onLaptop, denproto.PasswordChangeRequest{
				Verifier: f.verifier("gail", "password"), NewVerifier: f.verifier("gail", "second")})
			if err != nil || out.SignedOut != 1 {
				t.Errorf("the new password signed out %d devices, %v", out.SignedOut, err)
			}
		}
		return clock()
	}
	_, err = f.d.Vouch(ctx, gail.s, req)
	f.d.now = clock
	wantCode(t, err, denproto.CodeKeyRevoked)
	if _, ok := f.deviceOf(onLaptop, theirs.id()); ok {
		t.Fatal("a key vouched by a device the new password signed out is the member's")
	}
}

// A start over and a vouch are a write each, so a key is never registered
// for a seal the member replaced: the start over signs out a key vouched
// before it, and refuses one vouched after with the seal from before.
func TestAStartOverEndsAVouch(t *testing.T) {
	f := newFixture(t)
	ctx := context.Background()
	gail := newVoucher(t, f, f.create(), "gail")
	info, _ := f.d.Info()
	before := newDevice()
	if _, err := f.d.Vouch(ctx, gail.s, gail.request(before.key.Public().(ed25519.PublicKey))); err != nil {
		t.Fatal(err)
	}
	fresh := denproto.NewSeal()
	check, _ := denproto.SealCheck(fresh, info.ID)
	if _, err := f.d.StartOver(ctx, gail.s, denproto.StartOverRequest{Verifier: f.verifier("gail", "password"), SealCheck: check}); err != nil {
		t.Fatal(err)
	}
	if _, ok := f.deviceOf(gail.s, before.id()); ok {
		t.Fatal("a key vouched before a start over outlived it")
	}
	if _, err := f.login(before); !denproto.IsCode(err, denproto.CodeUnauthorized) {
		t.Fatalf("it signs in after the start over: %v", err)
	}
	after := newDevice()
	_, err := f.d.Vouch(ctx, gail.s, gail.request(after.key.Public().(ed25519.PublicKey)))
	wantCode(t, err, denproto.CodeSealChanged)
	gail.seal = fresh
	if _, err := f.d.Vouch(ctx, gail.s, gail.request(after.key.Public().(ed25519.PublicKey))); err != nil {
		t.Fatalf("a vouch with the new seal's check: %v", err)
	}
}

// A key vouched and never used is taken back; one that signed in is not,
// though the den's clock stepped back since it was vouched.
func TestRevokeUnusedDevice(t *testing.T) {
	f := newFixture(t)
	ctx := context.Background()
	gail := newVoucher(t, f, f.create(), "gail")
	inv, err := f.d.CreateInvite(ctx, gail.s, denproto.InviteCreateRequest{})
	if err != nil {
		t.Fatal(err)
	}
	hank := newVoucher(t, f, inv.Code, "hank")
	unused, used := newDevice(), newDevice()
	for _, dev := range []device{unused, used} {
		if _, err := f.d.Vouch(ctx, gail.s, gail.request(dev.key.Public().(ed25519.PublicKey))); err != nil {
			t.Fatal(err)
		}
	}
	f.clock = f.clock.Add(-time.Hour)
	if _, err := f.login(used); err != nil {
		t.Fatal(err)
	}
	sub, _, _, _ := f.d.Hub.Subscribe(gail.s.MemberID, true, "", 0)

	// Another member's key reads as no key.
	err = f.d.RevokeUnusedDevice(ctx, hank.s, unused.id())
	wantCode(t, err, denproto.CodeNotFound)
	err = f.d.RevokeUnusedDevice(ctx, gail.s, used.id())
	wantCode(t, err, denproto.CodeKeyExists)
	if _, ok := f.deviceOf(gail.s, used.id()); !ok {
		t.Fatal("a key that signed in was taken back")
	}
	// The device a member joined on signed in as it was made.
	err = f.d.RevokeUnusedDevice(ctx, gail.s, gail.dev.id())
	wantCode(t, err, denproto.CodeKeyExists)

	if err := f.d.RevokeUnusedDevice(ctx, gail.s, unused.id()); err != nil {
		t.Fatal(err)
	}
	if _, ok := f.deviceOf(gail.s, unused.id()); ok {
		t.Fatal("the unused key is still there")
	}
	var removed denproto.DeviceRemoved
	e := <-sub.Events
	if json.Unmarshal(e.D, &removed); e.T != denproto.EventDeviceRemoved || !denproto.Equal(removed.KeyID, unused.id()) {
		t.Fatalf("the member's sessions heard %s %+v", e.T, removed)
	}
	err = f.d.RevokeUnusedDevice(ctx, gail.s, unused.id())
	wantCode(t, err, denproto.CodeNotFound)
	if _, err := f.login(unused); !denproto.IsCode(err, denproto.CodeUnauthorized) {
		t.Fatalf("the key taken back signs in: %v", err)
	}
}

// A key vouched for that never signed in approves nothing, so a member
// whose only other row is one signs in with a recovery code.
func TestAnUnusedKeyIsNoDeviceToApprove(t *testing.T) {
	f := newFixture(t)
	ctx := context.Background()
	gail := newVoucher(t, f, f.create(), "gail")
	unused := newDevice()
	if _, err := f.d.Vouch(ctx, gail.s, gail.request(unused.key.Public().(ed25519.PublicKey))); err != nil {
		t.Fatal(err)
	}
	if err := f.d.RevokeDevice(ctx, gail.s, gail.s.KeyID); err != nil {
		t.Fatal(err)
	}
	_, err := f.askSignIn("gail", "password", newDevice())
	wantCode(t, err, denproto.CodeNoOtherDevice)

	if _, err := f.login(unused); err != nil {
		t.Fatal(err)
	}
	if _, err := f.askSignIn("gail", "password", newDevice()); err != nil {
		t.Fatalf("with the key signed in, a sign-in doesn't wait for it: %v", err)
	}
}

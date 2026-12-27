package den

import (
	"context"
	"crypto/ed25519"
	"testing"
	"time"

	"github.com/Data-Corruption/dens.chat/internal/denproto"
)

// open opens a link from the voucher's device, and returns its secret.
func (v voucher) open() []byte {
	v.f.t.Helper()
	secret := denproto.Random(denproto.LinkSecretSize)
	if _, err := v.f.d.OpenLink(context.Background(), v.s, v.opening(secret)); err != nil {
		v.f.t.Fatal(err)
	}
	return secret
}

func (v voucher) opening(secret []byte) denproto.LinkOpenRequest {
	v.f.t.Helper()
	info, _ := v.f.d.Info()
	ticket, err := denproto.LinkTicket(secret, info.ID)
	if err != nil {
		v.f.t.Fatal(err)
	}
	nonce, _ := v.f.proof(v.dev)
	return denproto.LinkOpenRequest{TicketHash: denproto.Hash(ticket), Nonce: nonce,
		Proof: ed25519.Sign(v.dev.key, denproto.LinkOpenMessage(info.ID, v.dev.id(), nonce, denproto.Hash(ticket)))}
}

// redeem spends a secret's ticket from a new device.
func (f *fixture) redeem(secret []byte, dev device) (denproto.PendingSignIn, denproto.Starter, error) {
	f.t.Helper()
	info, _ := f.d.Info()
	ticket, err := denproto.LinkTicket(secret, info.ID)
	if err != nil {
		f.t.Fatal(err)
	}
	starter, offer, err := denproto.StartExchange(denproto.LinkExchangeContext(info.ID, dev.id()))
	if err != nil {
		f.t.Fatal(err)
	}
	nonce, proof := f.proof(dev)
	p, err := f.d.LinkLogin(context.Background(), denproto.LinkLoginRequest{Ticket: ticket, PublicKey: dev.pub(), DeviceLabel: "phone", Nonce: nonce, Proof: proof, Offer: offer})
	return p, starter, err
}

// toApprove takes a link as far as Allow: redeemed, answered, revealed. It
// returns the new device's token, the request and what approves it.
func (v voucher) toApprove(dev device) (denproto.PendingSignIn, denproto.Bytes, denproto.ApproveRequest) {
	v.f.t.Helper()
	ctx := context.Background()
	info, _ := v.f.d.Info()
	secret := v.open()
	p, starter, err := v.f.redeem(secret, dev)
	if err != nil {
		v.f.t.Fatal(err)
	}
	st, err := v.f.d.Link(ctx, v.s, 0)
	if err != nil || st.Request == nil || st.Status != denproto.PendingWaiting {
		v.f.t.Fatalf("the link once redeemed: %+v %v", st, err)
	}
	if err := denproto.CheckDeviceRequest(*st.Request); err != nil {
		v.f.t.Fatal(err)
	}
	xctx := denproto.LinkExchangeContext(info.ID, st.Request.KeyID)
	responder, answer, err := denproto.AnswerExchange(xctx, st.Request.Offer)
	if err != nil {
		v.f.t.Fatal(err)
	}
	if _, err := v.f.d.AnswerRequest(ctx, v.s, st.Request.ID, denproto.DeviceAnswerRequest{Answer: answer}); err != nil {
		v.f.t.Fatal(err)
	}
	reveal, fresh, err := starter.Finish(answer)
	if err != nil {
		v.f.t.Fatal(err)
	}
	key, err := denproto.LinkKey(fresh.Key, secret)
	if err != nil {
		v.f.t.Fatal(err)
	}
	confirm, _ := denproto.LinkConfirm(key, "phone")
	wantCode(v.f.t, v.f.d.RevealPending(ctx, p.PendingToken, denproto.KeyRevealRequest{Reveal: reveal}), denproto.CodeInvalidField)
	if err := v.f.d.RevealPending(ctx, p.PendingToken, denproto.KeyRevealRequest{Reveal: reveal, Confirm: confirm}); err != nil {
		v.f.t.Fatal(err)
	}
	st, err = v.f.d.Link(ctx, v.s, st.Version+1)
	if err != nil || st.Request.Reveal == nil || !denproto.Equal(st.Request.Confirm, confirm) {
		v.f.t.Fatalf("the link once revealed: %+v %v", st, err)
	}
	old, err := responder.Finish(*st.Request.Reveal)
	if err != nil || !denproto.Equal(old.Key, fresh.Key) {
		v.f.t.Fatalf("the exchange: %v", err)
	}
	handover, err := denproto.SealHandover(key, xctx, v.seal)
	if err != nil {
		v.f.t.Fatal(err)
	}
	return p, st.Request.ID, denproto.ApproveRequest{Handover: handover}
}

// second signs a member in on another device, by the old way.
func (v voucher) second(username string) *Session {
	v.f.t.Helper()
	in, err := v.f.signIn(v.s, username, "password", newDevice())
	if err != nil {
		v.f.t.Fatal(err)
	}
	s, err := v.f.d.Authenticate(context.Background(), in.Token)
	if err != nil {
		v.f.t.Fatal(err)
	}
	return s
}

// A code signs one new device in, with no password, once the device that
// showed it allows it. Nobody else, the member's other devices among them,
// is told of the request or may act on it.
func TestALinkSignsOneDeviceIn(t *testing.T) {
	f := newFixture(t)
	ctx := context.Background()
	gail := newVoucher(t, f, f.create(), "gail")
	other := gail.second("gail")
	sub, _, _, _ := f.d.Hub.Subscribe(other.MemberID, false, "", 0)
	defer f.d.Hub.Unsubscribe(sub)

	phone := newDevice()
	p, id, approve := gail.toApprove(phone)
	if p.Username != "gail" || p.DenName == "" {
		t.Fatalf("the new device isn't told who it signs in as: %+v", p)
	}
	if n := len(f.d.memberRequests(gail.s.MemberID)); n != 0 {
		t.Fatalf("%d of the member's devices' list holds a link's request", n)
	}
	if n := len(sub.Events); n != 0 {
		t.Fatalf("the member's other device heard %d events", n)
	}
	_, err := f.d.Link(ctx, other, 0)
	wantCode(t, err, denproto.CodeNotFound)
	_, err = f.d.AnswerRequest(ctx, other, id, denproto.DeviceAnswerRequest{})
	if err == nil {
		t.Fatal("another device answered")
	}
	wantCode(t, f.d.ApproveRequest(ctx, other, id, approve), denproto.CodeNotFound)
	wantCode(t, f.d.RefuseRequest(ctx, other, id), denproto.CodeNotFound)

	if err := f.d.ApproveRequest(ctx, gail.s, id, approve); err != nil {
		t.Fatal(err)
	}
	st, err := f.d.Pending(ctx, p.PendingToken, 0)
	if err != nil || st.Status != denproto.PendingApproved || st.Session == nil || !denproto.Equal(st.Handover, approve.Handover) {
		t.Fatalf("the new device once allowed: %+v %v", st, err)
	}
	if _, err := f.d.Authenticate(ctx, st.Session.Token); err != nil {
		t.Fatal(err)
	}
	// An answer to Allow that was lost is there to ask after.
	if st, err := f.d.Link(ctx, gail.s, 0); err != nil || st.Status != denproto.PendingApproved {
		t.Fatalf("the link once allowed: %+v %v", st, err)
	}
	if _, ok := f.deviceOf(gail.s, phone.id()); !ok {
		t.Fatal("the new device isn't listed")
	}
}

// A ticket is spent once, by whoever comes first, for three minutes, and
// one the den doesn't know, a spent one, one that lapsed and one that was
// replaced or closed are refused alike.
func TestWhatEndsALinksTicket(t *testing.T) {
	f := newFixture(t)
	ctx := context.Background()
	gail := newVoucher(t, f, f.create(), "gail")
	refused := func(what string, secret []byte) {
		t.Helper()
		if _, _, err := f.redeem(secret, newDevice()); err != errLinkTicket {
			t.Errorf("%s: %v", what, err)
		}
	}
	refused("a ticket nobody opened", denproto.Random(denproto.LinkSecretSize))

	secret := gail.open()
	// A device registered already is refused, and the ticket is still good.
	if _, _, err := f.redeem(secret, gail.dev); !denproto.IsCode(err, denproto.CodeInvalidField) {
		t.Errorf("a device that's in: %v", err)
	}
	first, _, err := f.redeem(secret, newDevice())
	if err != nil {
		t.Fatal(err)
	}
	refused("a spent ticket", secret)

	// Another code ends the first, with the sign-in it started.
	replaced := gail.open()
	if st, err := f.d.Pending(ctx, first.PendingToken, 0); err != nil || st.Status != denproto.PendingCancelled {
		t.Errorf("a sign-in whose code was replaced: %+v %v", st, err)
	}
	gail.open()
	refused("a replaced ticket", replaced)

	closed := gail.open()
	f.d.CloseLink(gail.s, denproto.Random(denproto.LinkTicketSize))
	if len(f.d.requests.links) != 1 {
		t.Error("a close for another ticket ended this one")
	}
	f.d.CloseLink(gail.s, nil)
	refused("a closed ticket", closed)

	lapsed := gail.open()
	f.clock = f.clock.Add(linkLifetime)
	refused("a lapsed ticket", lapsed)

	// Redeemed, the sign-in lasts as any does, past its ticket's time.
	p, _, err := f.redeem(gail.open(), newDevice())
	if err != nil {
		t.Fatal(err)
	}
	f.clock = f.clock.Add(requestLifetime - time.Second)
	if st, err := f.d.Pending(ctx, p.PendingToken, 0); err != nil || st.Status != denproto.PendingWaiting {
		t.Errorf("a sign-in within its time: %+v %v", st, err)
	}
	f.clock = f.clock.Add(time.Second)
	if _, err := f.d.Pending(ctx, p.PendingToken, 0); !denproto.IsCode(err, denproto.CodeUnauthorized) {
		t.Errorf("a sign-in past its time: %v", err)
	}
	_, err = f.d.Link(ctx, gail.s, 0)
	wantCode(t, err, denproto.CodeNotFound)
}

// Opening takes the device's own proof over this ticket: a session's token
// alone, a login's proof or a nonce used before opens none.
func TestOpeningALinkTakesTheDevicesProof(t *testing.T) {
	f := newFixture(t)
	ctx := context.Background()
	gail := newVoucher(t, f, f.create(), "gail")
	req := gail.opening(denproto.Random(denproto.LinkSecretSize))
	other := req
	other.TicketHash = denproto.Random(denproto.LinkTicketSize)
	_, err := f.d.OpenLink(ctx, gail.s, other)
	wantCode(t, err, denproto.CodeBadSignature)
	_, err = f.d.OpenLink(ctx, gail.s, req)
	wantCode(t, err, denproto.CodeBadNonce)
	req.Nonce, req.Proof = f.proof(gail.dev)
	_, err = f.d.OpenLink(ctx, gail.s, req)
	wantCode(t, err, denproto.CodeBadSignature)
	req = gail.opening(denproto.Random(denproto.LinkSecretSize))
	req.Proof = nil
	_, err = f.d.OpenLink(ctx, gail.s, req)
	wantCode(t, err, denproto.CodeInvalidField)
	if len(f.d.requests.links) != 0 {
		t.Fatal("a refused opening left a link")
	}
}

// A new password, a start over, leaving and the opening device's sign-out
// each end its code, and the sign-in one started.
func TestWhatEndsAMembersLinks(t *testing.T) {
	ctx := context.Background()
	for name, act := range map[string]func(f *fixture, gail voucher, other *Session) error{
		"a new password": func(f *fixture, gail voucher, other *Session) error {
			_, err := f.d.ChangePassword(ctx, gail.s, denproto.PasswordChangeRequest{Verifier: f.verifier("gail", "password"), NewVerifier: f.verifier("gail", "second")})
			return err
		},
		"a start over": func(f *fixture, gail voucher, other *Session) error {
			info, _ := f.d.Info()
			check, _ := denproto.SealCheck(denproto.NewSeal(), info.ID)
			_, err := f.d.StartOver(ctx, gail.s, denproto.StartOverRequest{Verifier: f.verifier("gail", "password"), SealCheck: check})
			return err
		},
		"leaving": func(f *fixture, gail voucher, other *Session) error { return f.d.Leave(ctx, gail.s) },
		"the device's sign-out": func(f *fixture, gail voucher, other *Session) error {
			return f.d.RevokeDevice(ctx, other, gail.s.KeyID)
		},
	} {
		for _, redeemed := range []bool{false, true} {
			f := newFixture(t)
			owner := newVoucher(t, f, f.create(), "owner")
			gail := newVoucher(t, f, f.invite(owner.s, 1).Code, "gail")
			other := gail.second("gail")
			if !redeemed {
				secret := gail.open()
				if err := act(f, gail, other); err != nil {
					t.Fatalf("%s: %v", name, err)
				}
				if _, _, err := f.redeem(secret, newDevice()); err != errLinkTicket {
					t.Errorf("a ticket after %s: %v", name, err)
				}
				continue
			}
			p, id, approve := gail.toApprove(newDevice())
			if err := act(f, gail, other); err != nil {
				t.Fatalf("%s: %v", name, err)
			}
			if st, err := f.d.Pending(ctx, p.PendingToken, 0); err != nil || st.Status != denproto.PendingCancelled {
				t.Errorf("a sign-in after %s: %+v %v", name, st, err)
			}
			wantCode(t, f.d.ApproveRequest(ctx, gail.s, id, approve), denproto.CodeNotFound)
		}
	}
}

// Allow checks in its own write what a start over, a new password or a
// sign-out changes, since each cancels what waits only after its own: one
// that comes between the two brings no device in on a seal, or by a
// device, the member just gave up.
func TestAllowRacingWhatEndsALink(t *testing.T) {
	ctx := context.Background()
	for name, change := range map[string]string{
		"a start over":   `UPDATE den_members SET seal_check = randomblob(length(seal_check)) WHERE username = 'gail'`,
		"a new password": `UPDATE den_members SET verifier_hash = randomblob(length(verifier_hash)) WHERE username = 'gail'`,
		"a sign-out":     `DELETE FROM den_devices WHERE member_id = (SELECT id FROM den_members WHERE username = 'gail')`,
	} {
		f := newFixture(t)
		gail := newVoucher(t, f, f.create(), "gail")
		phone := newDevice()
		p, id, approve := gail.toApprove(phone)
		if _, err := f.db.Exec(change); err != nil {
			t.Fatal(err)
		}
		wantCode(t, f.d.ApproveRequest(ctx, gail.s, id, approve), denproto.CodeNotFound)
		if st, err := f.d.Pending(ctx, p.PendingToken, 0); err != nil || st.Status != denproto.PendingCancelled {
			t.Errorf("after %s: %+v %v", name, st, err)
		}
		var n int
		if err := f.db.QueryRow(`SELECT count(*) FROM den_devices WHERE key_id = ?`, []byte(phone.id())).Scan(&n); err != nil || n != 0 {
			t.Errorf("after %s, %d devices came in: %v", name, n, err)
		}
	}
}

// The device showing a code hears it spent, and refused it, the new device
// hears that.
func TestALinkIsHeardAsItMoves(t *testing.T) {
	f := newFixture(t)
	ctx := context.Background()
	gail := newVoucher(t, f, f.create(), "gail")
	secret := gail.open()
	if st, err := f.d.Link(ctx, gail.s, -1); err != nil || st.Version != 0 || st.Request != nil {
		t.Fatalf("a link nobody redeemed: %+v %v", st, err)
	}
	heard := make(chan denproto.LinkStatus, 1)
	go func() {
		st, _ := f.d.Link(ctx, gail.s, 0)
		heard <- st
	}()
	p, _, err := f.redeem(secret, newDevice())
	if err != nil {
		t.Fatal(err)
	}
	st := <-heard
	if st.Request == nil || st.Request.Label != "phone" {
		t.Fatalf("the device showing the code heard %+v", st)
	}
	if err := f.d.RefuseRequest(ctx, gail.s, st.Request.ID); err != nil {
		t.Fatal(err)
	}
	if st, err := f.d.Pending(ctx, p.PendingToken, 1); err != nil || st.Status != denproto.PendingRefused {
		t.Fatalf("the new device once refused: %+v %v", st, err)
	}
	if info, _ := f.d.Info(); !info.DeviceLinks {
		t.Fatal("the den does not say it links devices")
	}
}

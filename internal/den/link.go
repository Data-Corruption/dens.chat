package den

import (
	"context"
	"crypto/ed25519"
	"database/sql"
	"errors"
	"net/http"
	"time"

	"github.com/Data-Corruption/dens.chat/internal/denproto"
)

// Linking a new device by one code (see denproto's link.go). One of the
// member's devices opens a link with the hash of a ticket; the new device
// spends the ticket in the den password's place, and its sign-in then
// waits for that device alone, as one with a password waits for any. The
// den tells nobody else: the opening device asks after its link, as the
// new device asks after its sign-in. Links live in memory.

// linkLifetime is how long a ticket nobody spent lasts.
const linkLifetime = 3 * time.Minute

var (
	errLinkGone   = denproto.Errorf(http.StatusNotFound, denproto.CodeNotFound, "no such link, or it ended")
	errLinkTicket = denproto.Errorf(http.StatusUnauthorized, denproto.CodeUnauthorized, "that code ran out or was used")
)

// deviceLink is a code one of a member's devices shows. The hash of the
// member's password and their seal's check are as it was opened, which
// approving its sign-in checks again.
type deviceLink struct {
	member     int64
	opener     []byte // the key ID of the device that opened it
	ticketHash []byte
	verifier   []byte
	sealCheck  []byte
	expires    time.Time
	changed    chan struct{} // closed as its ticket is spent, or it ends unspent
	request    *deviceRequest
}

// dropLink ends a link and what it started, unless that was approved. The
// caller holds mu.
func (rs *requests) dropLink(l *deviceLink) {
	if rs.links[string(l.opener)] == l {
		delete(rs.links, string(l.opener))
	}
	if l.request == nil {
		close(l.changed)
	} else if l.request.waiting() {
		l.request.change(denproto.PendingCancelled)
	}
}

// dropLinks ends the links of devices signed out.
func (d *Den) dropLinks(keys [][]byte) {
	d.requests.mu.Lock()
	defer d.requests.mu.Unlock()
	for _, key := range keys {
		if l := d.requests.links[string(key)]; l != nil {
			d.requests.dropLink(l)
		}
	}
}

// OpenLink opens a link from the session's device, in place of the last it
// opened, with what that started. The device proves its own key over it:
// approving takes a session alone, so without this a stolen token would
// add a device.
func (d *Den) OpenLink(ctx context.Context, s *Session, req denproto.LinkOpenRequest) (denproto.LinkOpened, error) {
	for _, f := range []struct {
		name  string
		value denproto.Bytes
		size  int
	}{{"ticket_hash", req.TicketHash, denproto.LinkTicketSize}, {"nonce", req.Nonce, denproto.NonceSize}, {"proof", req.Proof, denproto.SignatureSize}} {
		if err := denproto.Size(f.name, f.value, f.size); err != nil {
			return denproto.LinkOpened{}, err
		}
	}
	var pub []byte
	l := &deviceLink{member: s.MemberID, opener: append([]byte{}, s.KeyID...), ticketHash: req.TicketHash, changed: make(chan struct{})}
	err := d.db.QueryRowContext(ctx, `SELECT v.public_key, m.verifier_hash, m.seal_check FROM den_devices v JOIN den_members m ON m.id = v.member_id
		WHERE v.key_id = ? AND m.id = ? AND m.left_at IS NULL AND m.banned_at IS NULL`, s.KeyID, s.MemberID).Scan(&pub, &l.verifier, &l.sealCheck)
	if errors.Is(err, sql.ErrNoRows) {
		return denproto.LinkOpened{}, errVouchRevoked
	}
	if err != nil {
		return denproto.LinkOpened{}, err
	}
	if !d.consumeNonce(req.Nonce) {
		return denproto.LinkOpened{}, denproto.Errorf(http.StatusUnauthorized, denproto.CodeBadNonce, "the nonce is unknown, used or expired")
	}
	info, _ := d.Info()
	if !ed25519.Verify(ed25519.PublicKey(pub), denproto.LinkOpenMessage(info.ID, s.KeyID, req.Nonce, req.TicketHash), req.Proof) {
		return denproto.LinkOpened{}, denproto.Errorf(http.StatusUnauthorized, denproto.CodeBadSignature, "the proof doesn't verify")
	}
	now := d.now()
	l.expires = now.Add(linkLifetime)
	rs := &d.requests
	rs.mu.Lock()
	defer rs.mu.Unlock()
	rs.prune(now)
	if old := rs.links[string(l.opener)]; old != nil {
		rs.dropLink(old)
	}
	if len(rs.links) >= maxRequests {
		return denproto.LinkOpened{}, denproto.Errorf(http.StatusTooManyRequests, denproto.CodeRateLimited, "too many links open")
	}
	rs.links[string(l.opener)] = l
	return denproto.LinkOpened{ExpiresAt: l.expires.UnixMilli()}, nil
}

// CloseLink ends the link of the session's device, if it has one, and with
// a ticket's hash only if it's that ticket's: a close that comes late
// leaves the link opened since.
func (d *Den) CloseLink(s *Session, ticketHash []byte) {
	d.requests.mu.Lock()
	defer d.requests.mu.Unlock()
	if l := d.requests.links[string(s.KeyID)]; l != nil && (ticketHash == nil || denproto.Equal(l.ticketHash, ticketHash)) {
		d.requests.dropLink(l)
	}
}

// Link tells the device that opened a link where it stands, once it has
// moved past the version the device last saw, or after pendingWait.
func (d *Den) Link(ctx context.Context, s *Session, after int64) (denproto.LinkStatus, error) {
	timer := time.NewTimer(pendingWait)
	defer timer.Stop()
	// The link asked after, which another opened meanwhile isn't.
	var asked *deviceLink
	for {
		d.requests.mu.Lock()
		d.requests.prune(d.now())
		l := d.requests.links[string(s.KeyID)]
		if l == nil || l.member != s.MemberID || asked != nil && l != asked {
			d.requests.mu.Unlock()
			return denproto.LinkStatus{}, errLinkGone
		}
		asked = l
		st, wait := denproto.LinkStatus{Status: denproto.PendingWaiting}, l.changed
		if r := l.request; r != nil {
			view := r.view
			st, wait = denproto.LinkStatus{Version: r.version, Status: r.status, Request: &view}, r.changed
		}
		d.requests.mu.Unlock()
		if st.Version > after {
			return st, nil
		}
		select {
		case <-wait:
		case <-timer.C:
			return st, nil
		case <-ctx.Done():
			return denproto.LinkStatus{}, ctx.Err()
		}
	}
}

// LinkLogin signs in on a new device with a link's ticket, which it
// spends, and holds the device for the one that opened the link to allow.
func (d *Den) LinkLogin(ctx context.Context, req denproto.LinkLoginRequest) (denproto.PendingSignIn, error) {
	if err := denproto.Size("ticket", req.Ticket, denproto.LinkTicketSize); err != nil {
		return denproto.PendingSignIn{}, err
	}
	if err := denproto.Size("public_key", req.PublicKey, denproto.PublicKeySize); err != nil {
		return denproto.PendingSignIn{}, err
	}
	label, err := denproto.CleanName(req.DeviceLabel, denproto.MaxLabelRunes)
	if err != nil {
		return denproto.PendingSignIn{}, invalid("device_label: %v", err)
	}
	if err := req.Offer.Check(); err != nil {
		return denproto.PendingSignIn{}, invalid("offer: %v", err)
	}
	if err := d.checkProof(req.PublicKey, req.Nonce, req.Proof); err != nil {
		return denproto.PendingSignIn{}, err
	}
	keyID := denproto.ID(ed25519.PublicKey(req.PublicKey))
	hash := denproto.Hash(req.Ticket)
	find := func() *deviceLink {
		d.requests.prune(d.now())
		for _, l := range d.requests.links {
			if l.request == nil && denproto.Equal(l.ticketHash, hash) {
				return l
			}
		}
		return nil
	}
	d.requests.mu.Lock()
	l := find()
	d.requests.mu.Unlock()
	if l == nil {
		return denproto.PendingSignIn{}, errLinkTicket
	}
	// What the ticket can't be spent on is refused before it is.
	var username string
	var taken bool
	err = d.db.QueryRowContext(ctx, `SELECT m.username, EXISTS (SELECT 1 FROM den_devices WHERE key_id = ?1) FROM den_members m JOIN den_devices v ON v.member_id = m.id
		WHERE m.id = ?2 AND v.key_id = ?3 AND m.left_at IS NULL AND m.banned_at IS NULL`, []byte(keyID), l.member, l.opener).Scan(&username, &taken)
	if errors.Is(err, sql.ErrNoRows) {
		return denproto.PendingSignIn{}, errLinkTicket
	}
	if err != nil {
		return denproto.PendingSignIn{}, err
	}
	if taken {
		return denproto.PendingSignIn{}, invalid("that device key is already registered")
	}
	info, _ := d.Info()
	now := d.now()
	token := denproto.Random(denproto.TokenSize)
	r := &deviceRequest{
		view: denproto.DeviceRequest{
			ID: denproto.Random(denproto.RequestIDSize), KeyID: keyID, Label: label,
			RequestedAt: now.UnixMilli(), ExpiresAt: now.Add(requestLifetime).UnixMilli(), Offer: req.Offer,
		},
		tokenHash: denproto.Hash(token), member: l.member, username: username, pub: req.PublicKey, verifier: l.verifier,
		status: denproto.PendingWaiting, version: 1, changed: make(chan struct{}), link: l,
	}
	rs := &d.requests
	rs.mu.Lock()
	defer rs.mu.Unlock()
	if find() != l {
		return denproto.PendingSignIn{}, errLinkTicket
	}
	if len(rs.byID) >= maxRequests {
		return denproto.PendingSignIn{}, denproto.Errorf(http.StatusTooManyRequests, denproto.CodeRateLimited, "too many sign-ins waiting")
	}
	l.request = r
	close(l.changed)
	rs.byID[string(r.view.ID)] = r
	rs.byToken[string(r.tokenHash)] = r
	d.log.Infof("Member %d asked to sign in on a new device, by a code", l.member)
	return denproto.PendingSignIn{PendingToken: token, ExpiresAt: r.view.ExpiresAt, Username: username, DenName: info.Name}, nil
}

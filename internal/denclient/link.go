package denclient

import (
	"context"
	"errors"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/Data-Corruption/dens.chat/internal/denproto"
	"github.com/Data-Corruption/dens.chat/internal/vault"
)

// Linking a new device by one code (see denproto's link.go). This device
// makes a secret, opens a link at one den and shows the code. Once the new
// device spends it, the two run their exchange with nobody typing: the new
// device proves the secret, the member presses Allow here, and this device
// hands over their seal and starts the carry to their other dens. The new
// device's side is a sign-in like any that waits for approval.

const (
	// linkShown is how long this device takes a code for good, by its own
	// clock, and linkLife how long either device goes on with the sign-in
	// it started, whatever the den says of its time.
	linkShown = 3 * time.Minute
	linkLife  = 10 * time.Minute
	// pollGap is the least time between two questions to a den after a
	// link or a sign-in, which it answers late unless something is new.
	pollGap = 200 * time.Millisecond
)

// Stages of a link on the device that shows its code.
const (
	LinkOpen     = "open"     // the code waits for a new device
	LinkChecking = "checking" // one used it, and hasn't proven the secret
	LinkAsking   = "asking"   // it has: the member allows it, or doesn't
	LinkReady    = "ready"    // allowed, and signed in
	LinkEnded    = "ended"    // the code ran out, or the sign-in did
	LinkFailed   = "failed"   // what came didn't come from the new device
)

// LinkView is a link on the device that shows its code. The code isn't in
// it: that takes the local password, and goes to the page that gave it.
// Carry is the carry that Allow started.
type LinkView struct {
	ID        string `json:"id"`
	DenID     string `json:"den_id"`
	DenName   string `json:"den_name"`
	Stage     string `json:"stage"`
	Label     string `json:"label,omitempty"`
	ExpiresAt int64  `json:"expires_at"`
	Carry     string `json:"carry,omitempty"`
}

// LinkCodeView is a link's code, to scan and to type. An address too long
// for a code to scan leaves the one to type.
type LinkCodeView struct {
	ID     string `json:"id"`
	URL    string `json:"url"`
	Secret string `json:"secret"`
	Code   *Code  `json:"code,omitempty"`
}

// linkOut is the link this device shows. m.linkMu guards what changes.
type linkOut struct {
	view   LinkView
	denID  denproto.Bytes
	secret []byte
	hash   denproto.Bytes // the ticket's, which names the link to its den
	ends   time.Time
	stop   context.CancelFunc

	// Of the sign-in that spent the ticket: as it was answered, since what
	// the den says of it later binds nothing.
	request   denproto.DeviceRequest
	responder *denproto.Responder
	key       denproto.Bytes // the link key, once the new device proved it
	allowed   bool           // Allow was sent, heard back or not
}

func (l *linkOut) over() bool {
	return l.view.Stage == LinkReady || l.view.Stage == LinkEnded || l.view.Stage == LinkFailed
}

// endLocked ends a link and lets go of what it held; m.linkMu is held.
func (l *linkOut) endLocked(stage string) {
	l.view.Stage = stage
	l.stop()
	clear(l.secret)
	clear(l.key)
	if l.responder != nil {
		clear(l.responder.X)
		clear(l.responder.Shared)
	}
	l.key, l.responder = nil, nil
}

// linksLocked reports whether this device can show a den's code; c.mu is
// held.
func (c *conn) linksLocked() bool {
	return c.state == StateConnected && c.ws != nil && c.den != nil && c.den.deviceLinks && c.den.relay && c.j.seal != nil && !c.j.startOver
}

// Link is the link this device shows, or nil.
func (m *Manager) Link() *LinkView {
	m.linkMu.Lock()
	defer m.linkMu.Unlock()
	if m.link == nil {
		return nil
	}
	v := m.link.view
	return &v
}

// OpenLink makes a code for a new device to sign in to a den by, and
// follows it. It ends the one before. The caller has checked the local
// password.
func (m *Manager) OpenLink(ctx context.Context, denID string) (LinkCodeView, error) {
	c, err := m.find(denID)
	if err != nil {
		return LinkCodeView{}, err
	}
	base := m.running()
	if base == nil {
		return LinkCodeView{}, ErrNotStarted
	}
	c.mu.Lock()
	links, url, name := c.linksLocked(), c.profile.URL, c.profile.Name
	c.mu.Unlock()
	if !links {
		return LinkCodeView{}, inputError(errors.New("this device can't show a code for that den right now"))
	}
	m.CloseLink("", false)
	c.linkOpenMu.Lock()
	defer c.linkOpenMu.Unlock()
	secret := denproto.Random(denproto.LinkSecretSize)
	ticket, err := denproto.LinkTicket(secret, c.j.denID)
	if err != nil {
		return LinkCodeView{}, err
	}
	hash := denproto.Hash(ticket)
	clear(ticket)
	_, nonce, err := c.challenge(ctx)
	if err != nil {
		return LinkCodeView{}, err
	}
	// The den may be forgotten meanwhile, and its key let go.
	proof, ok := c.j.key.TrySign(denproto.LinkOpenMessage(c.j.denID, denproto.ID(c.j.key.Public()), nonce, hash))
	if !ok {
		return LinkCodeView{}, ErrNotStarted
	}
	opened := m.wall()
	if err := c.call(ctx, http.MethodPost, "/api/me/device-link", denproto.LinkOpenRequest{TicketHash: hash, Nonce: nonce, Proof: proof}, nil); err != nil {
		return LinkCodeView{}, err
	}
	out := LinkCodeView{URL: url, Secret: denproto.FormatRecoveryCode(secret)}
	if text, err := denproto.LinkCode(url, c.j.denID, secret); err == nil {
		if code, err := QRCode(text); err == nil {
			out.Code = &code
		}
	}
	c.mu.Lock()
	c.linkDropped = true
	c.mu.Unlock()
	lctx, stop := context.WithCancel(base)
	m.linkMu.Lock()
	l := &linkOut{denID: c.j.denID, secret: secret, hash: hash, ends: opened.Add(linkShown), stop: stop}
	// Random, since a page kept open through a restart knows the last ones.
	l.view = LinkView{ID: denproto.Random(8).String(), DenID: denID, DenName: name, Stage: LinkOpen, ExpiresAt: l.ends.UnixMilli()}
	out.ID = l.view.ID
	// Another den's code may have opened meanwhile, which waited for
	// nothing of this one's.
	tell := m.letGoLocked("", false)
	m.link = l
	m.linkMu.Unlock()
	m.background(tell)
	m.wg.Add(1)
	go func() {
		defer m.wg.Done()
		m.followLink(lctx, c, l)
	}()
	m.notify()
	m.log.Infof("Opened a link for a new device")
	return out, nil
}

// running is the context everything here stops with, or nil before Run.
func (m *Manager) running() context.Context {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.ctx
}

// background runs f until this service stops, or not at all where it isn't
// running or f is nil.
func (m *Manager) background(f func(context.Context)) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if f == nil || m.ctx == nil || m.ctx.Err() != nil {
		return
	}
	base := m.ctx
	m.wg.Add(1)
	go func() {
		defer m.wg.Done()
		f(base)
	}()
}

// CloseLink stops showing a link, by its ID or whichever there is, and
// ends what it started, unless the member allowed it: with refuse, their
// Not me, that is undone too. The den hears in the background, since it may
// be slow to.
func (m *Manager) CloseLink(id string, refuse bool) {
	m.linkMu.Lock()
	tell := m.letGoLocked(id, refuse)
	m.linkMu.Unlock()
	m.notify()
	m.background(tell)
}

// letGoLocked lets go of a link as CloseLink does, and returns what tells
// its den, or nil with nothing to tell. m.linkMu is held.
func (m *Manager) letGoLocked(id string, refuse bool) func(context.Context) {
	l := m.link
	if l == nil || id != "" && l.view.ID != id {
		return nil
	}
	if l.allowed && !l.over() && !refuse {
		// Its answer is still out, which followLink sees to its end, and a
		// page that pressed Allow shows.
		return nil
	}
	m.link = nil
	stage, carry := l.view.Stage, l.view.Carry
	switch {
	case refuse && stage == LinkReady:
		// Allow was heard just as they pressed Not me.
	case l.over():
		return nil
	default:
		l.endLocked(LinkEnded)
		if stage != LinkAsking {
			return func(ctx context.Context) { m.endAtDen(ctx, l) }
		}
	}
	return func(ctx context.Context) {
		m.refuseCarry(carry)
		for wait := 2 * time.Second; !m.refuseLink(ctx, l) && sleep(ctx, m.carryWait(wait)); {
			wait = min(2*wait, time.Minute)
		}
	}
}

// endAtDen ends a link at its den, by its ticket's hash.
func (m *Manager) endAtDen(ctx context.Context, l *linkOut) {
	c, err := m.find(l.view.DenID)
	if err != nil {
		return
	}
	if err := c.call(ctx, http.MethodDelete, "/api/me/device-link?ticket_hash="+l.hash.String(), nil, nil); err != nil {
		m.log.Warnf("end a link: %v", logged(err))
	}
}

// refuseLink turns away the device that read a code, and reports whether
// that's settled. An Allow the den took may have let it in: it's signed out
// then.
func (m *Manager) refuseLink(ctx context.Context, l *linkOut) bool {
	c, err := m.find(l.view.DenID)
	if err != nil {
		return true
	}
	err = c.call(ctx, http.MethodPost, "/api/me/device-requests/"+l.request.ID.String()+"/refuse", nil, nil)
	if denproto.IsCode(err, denproto.CodeNotFound) {
		var in bool
		if in, err = m.listed(ctx, l); in {
			err = m.RevokeDevice(ctx, l.view.DenID, l.request.KeyID.String())
		}
	}
	if err == nil || revoked(err) {
		return true
	}
	m.log.Warnf("turn a new device away: %v", logged(err))
	return false
}

// listed reports whether a link's den lists the device that read its code.
func (m *Manager) listed(ctx context.Context, l *linkOut) (bool, error) {
	list, err := m.Devices(ctx, l.view.DenID)
	if err != nil {
		return false, err
	}
	for _, d := range list.Devices {
		if denproto.Equal(d.KeyID, l.request.KeyID) {
			return true, nil
		}
	}
	return false, nil
}

// dropOldLink ends the link a den still has of this device's from before
// this service last started, which forgot its secret: the new device hears
// at once that it needs another code.
func (m *Manager) dropOldLink(ctx context.Context, c *conn) {
	c.linkOpenMu.Lock()
	defer c.linkOpenMu.Unlock()
	c.mu.Lock()
	drop := !c.linkDropped && c.den != nil && c.den.deviceLinks
	c.mu.Unlock()
	if !drop {
		return
	}
	if err := c.call(ctx, http.MethodDelete, "/api/me/device-link", nil, nil); err != nil {
		m.log.Warnf("end a link from before a restart: %v", logged(err))
		return
	}
	c.mu.Lock()
	c.linkDropped = true
	c.mu.Unlock()
}

// followLink asks the den after a link until it ends, one way or another,
// or its time by this device's own clock does.
func (m *Manager) followLink(ctx context.Context, c *conn, l *linkOut) {
	end := func(stage string) {
		m.linkMu.Lock()
		if !l.over() {
			l.endLocked(stage)
		}
		m.linkMu.Unlock()
		m.notify()
	}
	// The den is told of an end it didn't give, so the new device hears.
	endHere := func(stage string) {
		end(stage)
		m.endAtDen(m.running(), l)
	}
	after := int64(0)
	var asked time.Time
	for {
		if !sleep(ctx, pollGap-time.Since(asked)) {
			return
		}
		asked = time.Now()
		m.linkMu.Lock()
		left := l.ends.Sub(m.wall())
		m.linkMu.Unlock()
		if left <= 0 {
			endHere(LinkEnded)
			return
		}
		var st denproto.LinkStatus
		rctx, cancel := context.WithTimeout(ctx, min(left, requestTimeout))
		err := c.call(rctx, http.MethodGet, "/api/me/device-link?after="+strconv.FormatInt(after, 10), nil, &st)
		cancel()
		if ctx.Err() != nil {
			return
		}
		// A code opened since takes this one's place at the den.
		m.linkMu.Lock()
		replaced := err == nil && l.request.ID != nil && (st.Request == nil || !denproto.Equal(st.Request.ID, l.request.ID))
		m.linkMu.Unlock()
		if replaced || denproto.IsCode(err, denproto.CodeNotFound) || revoked(err) {
			// A den that restarted after it let the device in forgot the
			// link, and lists the device.
			if m.linkLetIn(ctx, l) {
				m.linkReady(l)
			} else {
				end(LinkEnded)
			}
			return
		}
		if err != nil {
			sleep(ctx, m.carryWait(2*time.Second))
			continue
		}
		if st.Version <= after {
			continue
		}
		after = st.Version
		switch st.Status {
		case denproto.PendingWaiting:
			err = m.answerLink(ctx, c, l, st.Request)
		case denproto.PendingAnswered:
			err = m.proveLink(l, st.Request)
		case denproto.PendingApproved:
			// A den that says so of a device nobody allowed has let it in
			// by itself, with nothing of the member's.
			m.linkMu.Lock()
			allowed := l.allowed
			m.linkMu.Unlock()
			if allowed {
				m.linkReady(l)
			} else {
				end(LinkFailed)
			}
			return
		default:
			end(LinkEnded)
			return
		}
		if err != nil {
			m.log.Warnf("a new device's sign-in by a code: %v", logged(err))
			if ctx.Err() != nil {
				return
			}
			stage := LinkEnded
			if errors.Is(err, errLinkProof) {
				stage = LinkFailed
			}
			endHere(stage)
			return
		}
	}
}

var errLinkProof = errors.New("what came of the code isn't from the device that read it")

// answerLink answers the sign-in that spent a link's ticket. Anyone who
// saw the code may have, so it goes no further than the exchange alone.
func (m *Manager) answerLink(ctx context.Context, c *conn, l *linkOut, r *denproto.DeviceRequest) error {
	if r == nil || denproto.CheckDeviceRequest(*r) != nil || r.Answer != nil {
		return errLinkProof
	}
	responder, answer, err := denproto.AnswerExchange(denproto.LinkExchangeContext(l.denID, r.KeyID), r.Offer)
	if err != nil {
		return errLinkProof
	}
	m.linkMu.Lock()
	if l.over() || l.responder != nil {
		m.linkMu.Unlock()
		return errLinkProof
	}
	l.request, l.responder = *r, &responder
	l.view.Stage = LinkChecking
	l.ends = m.wall().Add(linkLife)
	l.view.ExpiresAt = l.ends.UnixMilli()
	ends := l.ends
	m.linkMu.Unlock()
	m.notify()
	return m.untilTold(ctx, ends, func(ctx context.Context) error {
		return c.call(ctx, http.MethodPost, "/api/me/device-requests/"+r.ID.String()+"/answer", denproto.DeviceAnswerRequest{Answer: answer}, nil)
	})
}

var errLinkTime = errors.New("the den answered nothing in the sign-in's time")

// untilTold makes a request of a den until it answers or ends comes by
// this device's own clock, and takes one it heard before as told: the
// answer to the first was lost.
func (m *Manager) untilTold(ctx context.Context, ends time.Time, ask func(context.Context) error) error {
	for {
		left := ends.Sub(m.wall())
		if left <= 0 {
			return errLinkTime
		}
		actx, cancel := context.WithTimeout(ctx, min(left, requestTimeout))
		err := ask(actx)
		cancel()
		var perr *denproto.Error
		if err == nil || errors.As(err, &perr) {
			if denproto.IsCode(err, denproto.CodeKeyExists) {
				return nil
			}
			return err
		}
		if !sleep(ctx, m.carryWait(2*time.Second)) {
			return ctx.Err()
		}
	}
}

// proveLink checks that the new device holds the code's secret and goes by
// the name the den gives it, before the member is asked about it.
func (m *Manager) proveLink(l *linkOut, r *denproto.DeviceRequest) error {
	if r == nil || denproto.CheckDeviceRequest(*r) != nil {
		return errLinkProof
	}
	if r.Reveal == nil {
		return nil // answered, and not yet revealed
	}
	defer m.notify()
	m.linkMu.Lock()
	defer m.linkMu.Unlock()
	if l.over() || l.responder == nil {
		return errLinkProof
	}
	if l.key != nil {
		return nil
	}
	res, err := l.responder.Finish(*r.Reveal)
	if err != nil {
		return errLinkProof
	}
	defer clear(res.Key)
	key, err := denproto.LinkKey(res.Key, l.secret)
	if err != nil {
		return errLinkProof
	}
	confirm, err := denproto.LinkConfirm(key, r.Label)
	if err != nil || !denproto.Equal(confirm, r.Confirm) {
		clear(key)
		return errLinkProof
	}
	l.key, l.view.Label, l.view.Stage = key, r.Label, LinkAsking
	return nil
}

// AllowLink lets the new device in, on the member's word: this device hands
// it their seal, under the link key. An answer that's lost is asked after
// by followLink.
func (m *Manager) AllowLink(ctx context.Context, id string) error {
	gone := inputError(errors.New("that code ran out or was used: show a new one"))
	m.linkMu.Lock()
	l := m.link
	if l == nil || l.view.ID != id || l.view.Stage != LinkAsking || !m.wall().Before(l.ends) {
		m.linkMu.Unlock()
		return gone
	}
	key := append(denproto.Bytes{}, l.key...)
	r := l.request
	m.linkMu.Unlock()
	defer clear(key)
	c, err := m.find(l.view.DenID)
	if err != nil {
		return err
	}
	var handover denproto.Bytes
	if err := c.useSeal(func(seal []byte) error {
		handover, err = denproto.SealHandover(key, denproto.LinkExchangeContext(l.denID, r.KeyID), seal)
		return err
	}); err != nil {
		return err
	}
	m.linkMu.Lock()
	if l.view.Stage != LinkAsking {
		m.linkMu.Unlock()
		return gone
	}
	before := l.allowed
	l.allowed = true
	m.linkMu.Unlock()
	// Off the page's request, which may go before the den answers.
	err = c.call(offRequest(ctx), http.MethodPost, "/api/me/device-requests/"+r.ID.String()+"/approve", denproto.ApproveRequest{Handover: handover}, nil)
	// Not found, it ended, or this is a second press on one the den took,
	// which followLink hears.
	if err != nil && !denproto.IsCode(err, denproto.CodeNotFound) {
		// Turned down, the den let nothing in, so closing goes on to tell the
		// new device, unless an earlier Allow's answer was lost.
		var no *denproto.Error
		if errors.As(err, &no) && no.Status >= 400 && no.Status < 500 {
			m.linkMu.Lock()
			l.allowed = before
			m.linkMu.Unlock()
		}
		return err
	}
	if err == nil {
		m.linkReady(l)
	}
	m.linkMu.Lock()
	defer m.linkMu.Unlock()
	if l.over() && l.view.Stage != LinkReady {
		return gone // by Not me on another page, or by its time
	}
	return nil
}

// linkReady starts the carry for a device the den let in on this member's
// Allow, once, however this device heard.
func (m *Manager) linkReady(l *linkOut) {
	m.linkMu.Lock()
	if l.over() || l.key == nil {
		m.linkMu.Unlock()
		return
	}
	carry, err := denproto.CarryKey(l.key)
	if err == nil {
		l.view.Carry = m.startCarry(l.denID, l.request.KeyID, carry, l.ends.UnixMilli(), true)
		clear(carry)
	}
	l.endLocked(LinkReady)
	m.linkMu.Unlock()
	m.notify()
}

// linkLetIn reports whether a den that forgot a link lists the device it
// was for, which only this member's Allow could have let in.
func (m *Manager) linkLetIn(ctx context.Context, l *linkOut) bool {
	m.linkMu.Lock()
	allowed := l.allowed
	m.linkMu.Unlock()
	if !allowed {
		return false
	}
	in, err := m.listed(ctx, l)
	return in && err == nil
}

// LinkSignInRequest is a code read or typed on a new device. DenID comes
// with one read, and pins the den.
type LinkSignInRequest struct {
	Den    string
	DenID  string
	Secret string
}

// LinkSignIn signs this device in to a den by a code another of the
// member's shows: it spends the code's ticket, and waits to be allowed.
func (m *Manager) LinkSignIn(ctx context.Context, req LinkSignInRequest) (SignInView, error) {
	secret, err := denproto.ParseRecoveryCode(req.Secret)
	if err != nil {
		return SignInView{}, inputError(errors.New("that code isn't right: it's 16 letters and numbers"))
	}
	url, err := denproto.NormalizeDenURL(strings.TrimSpace(req.Den))
	if err != nil {
		return SignInView{}, inputError(errors.New("enter the address your other device shows, such as https://den.example.com"))
	}
	var denID denproto.Bytes
	if req.DenID != "" {
		if denID, err = denproto.ParseBytes(req.DenID, denproto.IDSize); err != nil {
			return SignInView{}, inputError(errors.New("that code isn't right: scan it again"))
		}
	}
	if info, _, ok := m.own(); ok && denID == nil && info.URL == url {
		denID = info.ID
	}
	m.mu.Lock()
	started := m.ctx != nil
	m.mu.Unlock()
	if !started {
		return SignInView{}, ErrNotStarted
	}
	m.joinMu.Lock()
	defer m.joinMu.Unlock()
	a := &api{base: url, client: m.HTTP, agent: m.agent}
	if denID != nil {
		a, _ = m.apiFor(denID, url)
	}
	a, nonce, denID, err := a.reach(ctx, denID, nil)
	if err != nil {
		return SignInView{}, err
	}
	if !a.own {
		url = a.base
	}
	// Before the ticket is spent, so the code still works elsewhere.
	if c, err := m.find(denID.String()); err == nil && !gone(c) {
		c.mu.Lock()
		name := c.profile.Name
		c.mu.Unlock()
		return SignInView{}, inputError(errors.New("this device is already in " + name + ". For another den, use Add a device in that den's menu"))
	}
	ticket, err := denproto.LinkTicket(secret, denID)
	if err != nil {
		return SignInView{}, err
	}
	key, err := vault.GenerateSigningKey()
	if err != nil {
		return SignInView{}, err
	}
	keyID := denproto.ID(key.Public())
	p := &pendingSignIn{denID: denID, api: a, url: url, key: key, context: denproto.LinkExchangeContext(denID, keyID), secret: secret, label: m.Label()}
	err = m.ask(ctx, p, func(offer denproto.ExchangeOffer) (denproto.PendingSignIn, error) {
		var pending denproto.PendingSignIn
		if err := a.call(ctx, http.MethodPost, "/api/auth/link", nil, denproto.LinkLoginRequest{
			Ticket: ticket, PublicKey: denproto.Bytes(key.Public()), DeviceLabel: p.label,
			Nonce: nonce, Proof: key.Sign(denproto.ProofMessage(denID, keyID, nonce)), Offer: offer,
		}, &pending); err != nil {
			return pending, err
		}
		username, err := denproto.NormalizeUsername(pending.Username)
		name, nameErr := denproto.CleanName(pending.DenName, denproto.MaxNameRunes)
		if err != nil || nameErr != nil {
			return pending, errors.New("the den's answer to signing in is malformed")
		}
		p.username, p.view.DenName, p.view.Linked = username, name, true
		return pending, nil
	})
	if err != nil {
		key.Close()
		clear(secret)
		return SignInView{}, err
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	return p.view, nil
}

package denclient

import (
	"context"
	"crypto/ed25519"
	"errors"
	"net/http"
	"slices"
	"strconv"
	"sync"
	"time"

	"github.com/Data-Corruption/dens.chat/internal/denproto"
	"github.com/Data-Corruption/dens.chat/internal/vault"
)

// Signing in once. A device another of the member's just approved at one
// den is signed in to their other dens by that device, behind its local
// password. The two share a carry key from the approval's exchange, and
// pass boxes under it through the den of the approval, which can't open
// them. The new device asks and the approving one answers, so only the new
// device repeats itself: it asks what comes, and for each den offered
// makes a device key and boxes its public half; the approving device
// registers that key on its own session, with the check of the seal it
// handed over, and the new device signs in by it. Nothing of a carry is
// kept on disk but the dens the new device comes to hold, and a restart
// ends one.

// carryLife is how long a carry runs at most, by the clock of the device
// that made it: the den's word for when the sign-in's request ends is its
// own, and could be years off.
const carryLife = 10 * time.Minute

// Stages of a carry on the device that approved.
const (
	CarryOffer    = "offer"    // the new device asked, and the member hasn't answered
	CarryStarted  = "started"  // the member gave the local password
	carryDeclined = "declined" // the member said no; the new device is told at its next ask
)

// A den's state in a carry, on either device.
const (
	CarryVouched  = "vouched"  // on the approving device: the new key is registered there
	CarryBringing = "bringing" // on the new device: it's being signed in
	CarryDone     = "done"     // on the new device: signed in
	CarryLeftOut  = "left"     // a sign-in by hand
)

// CarryDenView is a den of a carry as the approving device's page shows it.
type CarryDenView struct {
	DenID string `json:"den_id"`
	Name  string `json:"name"`
	URL   string `json:"url"`
	Bring bool   `json:"bring"`
	Why   string `json:"why,omitempty"`
	State string `json:"state,omitempty"`
}

// CarryView is a carry on the device that approved: an offer to answer, or
// one under way.
type CarryView struct {
	ID        string         `json:"id"`
	DenID     string         `json:"den_id"`
	Label     string         `json:"label"`
	ExpiresAt int64          `json:"expires_at"`
	State     string         `json:"state"`
	Dens      []CarryDenView `json:"dens"`
	// Allowed marks one the member allowed with the device's sign-in.
	Allowed bool `json:"allowed,omitempty"`
}

// CarriedDenView is a den the other device offered, as the new device's
// page shows it.
type CarriedDenView struct {
	DenID    string `json:"den_id"`
	Name     string `json:"name"`
	URL      string `json:"url"`
	Username string `json:"username"`
	State    string `json:"state"`
	Why      string `json:"why,omitempty"`
}

// CarriedView is a carry on the new device: what the other device brings,
// and what it left for a sign-in by hand.
type CarriedView struct {
	ID        string           `json:"id"`
	DenID     string           `json:"den_id"`
	ExpiresAt int64            `json:"expires_at"`
	Active    bool             `json:"active"`
	Dens      []CarriedDenView `json:"dens"`
}

// carryDen is a den of a carry on the approving device. Its seal, as
// boxed, stays until the carry ends, to tell a seal replaced since.
type carryDen struct {
	denID    denproto.Bytes
	box      denproto.CarryBox
	bring    bool
	state    string
	vouching bool
	// keyID is the new device's key for the den, once it boxed one; noted
	// says this device asked the den to register it, heard back or not.
	keyID denproto.Bytes
	noted bool
}

// carryOut is a carry this device makes for one it approved. m.carryMu
// guards what changes: label, state, hidden and dens.
type carryOut struct {
	id     string
	den    denproto.Bytes // of the approval
	newKey denproto.Bytes // the new device's key ID there
	key    *vault.Secret
	ends   time.Time
	boxes  chan denproto.CarryBox
	asked  chan struct{} // the member answered the offer
	stop   context.CancelFunc
	// work is what the carry has out: its requests to dens, and the list
	// on its way to the new device.
	work sync.WaitGroup

	// allowed says the member allowed it with the device's sign-in.
	allowed bool

	label  string
	state  string
	hidden bool
	// refused says the member turned the new device away: the carry ends,
	// and every key it vouched for goes, used or not.
	refused bool
	// over says the window ended: nothing of the carry is listed, and no
	// box is its, while it takes back what it vouched for.
	over    bool
	sending bool
	dens    []*carryDen
	// in names the dens the new device said it's in already, each by the
	// start of its ID; a hello replaces it whole.
	in map[string]bool
}

// carriedDen is a den the other device offered this one.
type carriedDen struct {
	box   denproto.CarryBox
	state string
	why   string
	stop  context.CancelFunc // ends its tries
}

// carryIn is a carry the device that approved this one makes for it.
// m.carryMu guards what changes.
type carryIn struct {
	id     string
	den    denproto.Bytes // of the approval
	ownKey denproto.Bytes // this device's key ID there
	key    *vault.Secret
	ends   time.Time
	boxes  chan denproto.CarryBox
	stop   context.CancelFunc
	work   sync.WaitGroup

	n      int
	dens   []*carriedDen
	ended  bool // the other device said nothing comes
	active bool
	// over says the window ended and no try is out: each den stands as
	// it will, where active alone goes while a last sign-in is waited for.
	over   bool
	hidden bool
}

// carryWindow is when a carry ends: the den's word for the request's end,
// or carryLife from now, whichever is first.
func (m *Manager) carryWindow(expiresAt int64, from time.Time) time.Time {
	ends := from.Add(carryLife)
	if den := time.UnixMilli(expiresAt); den.Before(ends) {
		return den
	}
	return ends
}

// startCarry keeps a carry for a device this one just approved at a den,
// under the key of that approval's exchange, and returns its ID. The den
// has let the device in. allowed says the member's Allow was for this too,
// so the new device's first ask starts it, with no offer.
func (m *Manager) startCarry(den, newKey denproto.Bytes, key []byte, expiresAt int64, allowed bool) string {
	secret, err := vault.NewSecret(key)
	if err != nil {
		return ""
	}
	m.mu.Lock()
	base := m.ctx
	m.mu.Unlock()
	if base == nil {
		secret.Close()
		return ""
	}
	ctx, stop := context.WithCancel(base)
	m.carryMu.Lock()
	m.carrySeq++
	o := &carryOut{allowed: allowed, id: "c" + strconv.FormatUint(m.carrySeq, 10), den: den, newKey: newKey, key: secret,
		ends: m.carryWindow(expiresAt, m.wall()), boxes: make(chan denproto.CarryBox, 64), asked: make(chan struct{}, 1), stop: stop}
	// One carry a device approved. Approving the same key again, as a den
	// that goes on listing its request has the member do, changes nothing
	// of the carry there is: it keeps the member's answer, and the keys it
	// vouched for to take back.
	for _, old := range m.carries {
		if denproto.Equal(old.den, den) && denproto.Equal(old.newKey, newKey) {
			m.carryMu.Unlock()
			stop()
			secret.Close()
			return old.id
		}
	}
	m.carries[o.id] = o
	m.carryMu.Unlock()
	m.wg.Add(1)
	go func() {
		defer m.wg.Done()
		m.runCarry(ctx, o)
	}()
	return o.id
}

// carryTick is how often a carry looks at the wall clock for its end: a
// phone's timers stop while it sleeps, so none is set for the end itself.
const carryTick = 2 * time.Second

// runCarry answers the new device's boxes until the carry's window ends,
// then takes back each key it vouched for that nobody used.
func (m *Manager) runCarry(ctx context.Context, o *carryOut) {
	tick := time.NewTicker(m.carryWait(carryTick))
	defer tick.Stop()
	for running := true; running; {
		select {
		case <-ctx.Done():
			running = false
		case <-tick.C:
			m.carryMu.Lock()
			running = m.wall().Before(o.ends) && !o.refused
			m.carryMu.Unlock()
		case b := <-o.boxes:
			m.carryAsk(ctx, o, b)
		case <-o.asked:
			m.carryAnswer(ctx, o)
		}
	}
	// A key the service's stop leaves vouched stays, as one does where the
	// service is killed.
	stopping := ctx.Err() != nil
	o.work.Wait()
	// The key and the recovery keys go as the window ends: taking keys
	// back needs neither, and may take minutes of a den that doesn't answer.
	m.carryMu.Lock()
	o.over = true
	refused := o.refused
	var noted []*carryDen
	for _, d := range o.dens {
		clear(d.box.Seal)
		if d.noted {
			noted = append(noted, d)
		}
	}
	m.carryMu.Unlock()
	o.key.Close()
	m.notify()
	if !stopping {
		var back sync.WaitGroup
		for _, d := range noted {
			back.Add(1)
			go func() {
				defer back.Done()
				m.takeBack(ctx, d.denID, d.keyID, refused)
			}()
		}
		back.Wait()
	}
	m.carryMu.Lock()
	delete(m.carries, o.id)
	m.carryMu.Unlock()
	m.notify()
}

// carryWait is one of a carry's waits, counted in m.CarryUnit for d's
// seconds.
func (m *Manager) carryWait(d time.Duration) time.Duration {
	unit := m.CarryUnit
	if unit <= 0 {
		unit = time.Second
	}
	return time.Duration(float64(d) / float64(time.Second) * float64(unit))
}

// refuseCarry ends the carry for a device its member turned away.
func (m *Manager) refuseCarry(id string) {
	m.carryMu.Lock()
	defer m.carryMu.Unlock()
	if o := m.carries[id]; o != nil {
		o.refused = true
	}
}

// takeBack takes back a key this device vouched for at a den, where it
// never signed in, which the den decides, or with used all the same. A key the den never took, or
// one in use, is left as it is; a den that doesn't answer is asked three
// times over a minute, and keeps the key past that.
func (m *Manager) takeBack(ctx context.Context, den, keyID denproto.Bytes, used bool) {
	path := "/api/me/devices/" + keyID.String()
	if !used {
		path += "?unused=1"
	}
	for try := 1; ; try++ {
		c, err := m.find(den.String())
		if err != nil || gone(c) {
			return
		}
		rctx, cancel := context.WithTimeout(ctx, requestTimeout)
		err = c.call(rctx, http.MethodDelete, path, nil, nil)
		cancel()
		if err == nil || denproto.IsCode(err, denproto.CodeNotFound) || denproto.IsCode(err, denproto.CodeKeyExists) {
			return
		}
		if try == 3 || !sleep(ctx, m.carryWait(20*time.Second)) {
			m.log.Warnf("take back a device key nobody used: %v", logged(err))
			return
		}
	}
}

// sendCarry seals a box under a carry's key and sends it through the den
// of the approval: to the new device by its key, or to every other device
// of the member's from it, which has no way to name the one that approved.
func (m *Manager) sendCarry(den, newKey denproto.Bytes, key *vault.Secret, toNew bool, b denproto.CarryBox) error {
	c, err := m.find(den.String())
	if err != nil {
		return err
	}
	c.mu.Lock()
	passes := c.den != nil && c.den.relay
	c.mu.Unlock()
	if !passes {
		return ErrNoRelay
	}
	var box denproto.Bytes
	if err := key.Use(func(k []byte) error {
		var err error
		box, err = denproto.SealCarryBox(k, denproto.CarryBoxAD(den, newKey, toNew), b)
		return err
	}); err != nil {
		return err
	}
	var to denproto.Bytes
	if toNew {
		to = newKey
	}
	return c.sendFrame(denproto.EventRelaySignal, denproto.RelaySignal{To: to, Box: box})
}

// carryBox hands a box from another of the member's devices to the carry
// it opens under, and reports whether one took it. Called on the
// connection's read loop, so it only opens and queues.
func (m *Manager) carryBox(c *conn, own denproto.Bytes, b denproto.RelaySignalEvent) bool {
	type try struct {
		key   *vault.Secret
		ad    []byte
		boxes chan denproto.CarryBox
	}
	var tries []try
	m.carryMu.Lock()
	for _, o := range m.carries {
		if !o.over && denproto.Equal(o.den, c.j.denID) && denproto.Equal(o.newKey, b.From) {
			tries = append(tries, try{o.key, denproto.CarryBoxAD(o.den, o.newKey, false), o.boxes})
		}
	}
	for _, in := range m.carried {
		if denproto.Equal(in.den, c.j.denID) && in.active && denproto.Equal(in.ownKey, own) {
			tries = append(tries, try{in.key, denproto.CarryBoxAD(in.den, in.ownKey, true), in.boxes})
		}
	}
	m.carryMu.Unlock()
	for _, t := range tries {
		var box denproto.CarryBox
		err := t.key.Use(func(k []byte) error {
			var err error
			box, err = denproto.OpenCarryBox(k, t.ad, b.Box)
			return err
		})
		if errors.Is(err, denproto.ErrSealedOpen) {
			continue
		}
		if err == nil {
			select {
			case t.boxes <- box:
			default:
				clear(box.Seal)
			}
		}
		// A box that opened and is malformed is the carry's all the same.
		return true
	}
	return false
}

// carryList lists the dens a carry from den would bring and leave, as the
// approving device holds them now, but for those the new device is in.
// With seals, each den brought carries the member's seal there, for its
// box; the caller holds m.startOverMu.
func (m *Manager) carryList(den denproto.Bytes, in map[string]bool, seals bool) []*carryDen {
	m.mu.Lock()
	conns := slices.Clone(m.conns)
	m.mu.Unlock()
	var list []*carryDen
	for _, c := range conns {
		if denproto.Equal(c.j.denID, den) || in[string(c.j.denID[:denproto.CarryInSize])] {
			continue
		}
		c.mu.Lock()
		why := carryWhyLocked(c)
		p := c.profile
		b := denproto.CarryBox{T: denproto.CarryLeft, Den: c.j.denID, URL: p.URL, Name: p.Name, Username: p.Member.Username, Why: why}
		if why == "" {
			b.T, b.Member, b.DisplayName, b.Role = denproto.CarryBring, p.Member.ID, p.Member.DisplayName, p.Member.Role
			if seals {
				b.Seal = c.j.seal.Copy()
			}
		}
		removed := c.state == StateRemoved
		c.mu.Unlock()
		// A den the member left or was removed from is nothing to sign in
		// to, and one whose box the new device wouldn't take is left out
		// before the list is counted, so the count is of boxes that arrive.
		shape := b
		shape.I, shape.N = 0, 1
		if why == "" && !seals {
			shape.Seal = make(denproto.Bytes, denproto.SealSize)
		}
		if removed || denproto.CheckCarryBox(shape) != nil {
			clear(b.Seal)
			continue
		}
		list = append(list, &carryDen{denID: c.j.denID, box: b, bring: why == ""})
	}
	if len(list) > denproto.MaxCarryDens {
		for _, d := range list[denproto.MaxCarryDens:] {
			clear(d.box.Seal)
		}
		list = list[:denproto.MaxCarryDens]
	}
	for i, d := range list {
		d.box.I, d.box.N = i, len(list)
	}
	return list
}

// carryWhyLocked says why the approving device can't bring a den, or ""
// where it can: connected by a ready on this connection, with the route,
// its seal in use, and no start over waiting. c.mu is held.
func carryWhyLocked(c *conn) string {
	switch {
	case c.state == StateRevoked || c.state == StateRemoved:
		return denproto.CarrySignedOut
	case c.state != StateConnected || c.ws == nil || c.den == nil:
		return denproto.CarryOffline
	case !c.den.vouch:
		return denproto.CarryOld
	case c.j.seal == nil:
		return denproto.CarryNoKey
	case c.j.startOver:
		return denproto.CarryWaiting
	}
	return ""
}

// carryAsk takes a box from the new device.
func (m *Manager) carryAsk(ctx context.Context, o *carryOut, b denproto.CarryBox) {
	switch b.T {
	case denproto.CarryHello:
		m.carryMu.Lock()
		state := o.state
		if state == "" {
			o.label = b.Label
		}
		// Until the member answers, the offer follows the dens the new
		// device is in, as a den it signs in to by hand meanwhile.
		unanswered := state == "" || state == CarryOffer
		if unanswered {
			o.in = map[string]bool{}
			for i := 0; i+denproto.CarryInSize <= len(b.In); i += denproto.CarryInSize {
				o.in[string(b.In[i:i+denproto.CarryInSize])] = true
			}
		}
		in := o.in
		m.carryMu.Unlock()
		if unanswered {
			// With no other den it isn't in, there's nothing to ask the
			// member.
			next := CarryOffer
			if len(m.carryList(o.den, in, false)) == 0 {
				next = carryDeclined
			}
			m.carryMu.Lock()
			changed := o.state == state && next != state
			if changed {
				o.state = next
			}
			offered := o.state == CarryOffer
			m.carryMu.Unlock()
			if offered && o.allowed {
				// StartCarry has the loop answer.
				_ = m.StartCarry(o.id)
				return
			}
			if changed {
				m.notify()
			}
			if offered {
				return
			}
		}
		m.carryAnswer(ctx, o)
	case denproto.CarryKeyOf:
		m.carryKey(ctx, o, b)
	}
}

// carryAnswer answers the new device's ask as the carry stands: the list
// once the member started it, that nothing comes where they declined, and
// nothing while they haven't answered.
func (m *Manager) carryAnswer(ctx context.Context, o *carryOut) {
	m.carryMu.Lock()
	none := o.state == carryDeclined || (o.state == CarryStarted && len(o.dens) == 0)
	list := o.state == CarryStarted && len(o.dens) > 0 && !o.sending
	if list {
		o.sending = true
	}
	m.carryMu.Unlock()
	if none {
		_ = m.sendCarry(o.den, o.newKey, o.key, true, denproto.CarryBox{T: denproto.CarryEnd})
	}
	if !list {
		return
	}
	// Apart from the carry's own loop, which takes the new device's keys
	// as the list goes out.
	o.work.Add(1)
	go func() {
		defer o.work.Done()
		m.sendList(ctx, o)
		m.carryMu.Lock()
		o.sending = false
		m.carryMu.Unlock()
	}()
}

// carryPace is the time between a list's boxes. The den drops what passes
// 30 boxes a member at once and three a second after, and the new device
// answers each den brought with a box of its own, so a list of any length
// goes out under it; a box dropped is asked for again.
const carryPace = 700 * time.Millisecond

// sendList sends the new device a started carry's list, a box a den.
func (m *Manager) sendList(ctx context.Context, o *carryOut) {
	for i := 0; ; i++ {
		m.carryMu.Lock()
		if i >= len(o.dens) {
			m.carryMu.Unlock()
			return
		}
		d := o.dens[i]
		b := d.box
		if d.bring && d.state == CarryLeftOut {
			b = leftBox(d.box)
		}
		m.carryMu.Unlock()
		if (i > 0 && !sleep(ctx, m.carryWait(carryPace))) || !m.wall().Before(o.ends) {
			return
		}
		_ = m.sendCarry(o.den, o.newKey, o.key, true, b)
	}
}

// leftBox is the box for a den first offered and then not brought.
func leftBox(b denproto.CarryBox) denproto.CarryBox {
	return denproto.CarryBox{T: denproto.CarryLeft, I: b.I, N: b.N, Den: b.Den, URL: b.URL, Name: b.Name, Username: b.Username, Why: denproto.CarryFailed}
}

// carryKey takes the new device's key for a den: it vouches for the first
// one it's given for a den it brings, once, and answers a den it doesn't
// bring, or gave up on, with that.
func (m *Manager) carryKey(ctx context.Context, o *carryOut, b denproto.CarryBox) {
	keyID := denproto.ID(ed25519.PublicKey(b.Key))
	m.carryMu.Lock()
	var d *carryDen
	if o.state == CarryStarted {
		for _, x := range o.dens {
			if denproto.Equal(x.denID, b.Den) {
				d = x
			}
		}
	}
	if d == nil {
		m.carryMu.Unlock()
		return
	}
	if !d.bring || d.state == CarryLeftOut {
		box := leftBox(d.box)
		if !d.bring {
			box = d.box
		}
		m.carryMu.Unlock()
		_ = m.sendCarry(o.den, o.newKey, o.key, true, box)
		return
	}
	// One key a den a carry, and one request for it at a time.
	if d.state == CarryVouched || d.vouching || (d.keyID != nil && !denproto.Equal(d.keyID, keyID)) {
		m.carryMu.Unlock()
		return
	}
	d.vouching, d.keyID = true, keyID
	m.carryMu.Unlock()
	o.work.Add(1)
	go func() {
		defer o.work.Done()
		state := m.vouch(ctx, o, d, b)
		m.carryMu.Lock()
		d.vouching = false
		if state != "" {
			d.state = state
		}
		m.carryMu.Unlock()
		if state == CarryLeftOut {
			_ = m.sendCarry(o.den, o.newKey, o.key, true, leftBox(d.box))
		}
		if state != "" {
			m.notify()
		}
	}()
}

// vouch registers the new device's key at a den this device brings, and
// returns the den's state after: vouched, left for good, or "" where it's
// worth another try at the new device's next ask.
func (m *Manager) vouch(ctx context.Context, o *carryOut, d *carryDen, b denproto.CarryBox) string {
	if !m.wall().Before(o.ends) {
		return ""
	}
	c, err := m.find(d.denID.String())
	if err != nil {
		return CarryLeftOut
	}
	// The seal is read where every change of seals on this device is
	// made, and held for no request: the den compares its check as it
	// registers the key, which covers a change made anywhere.
	m.startOverMu.Lock()
	c.mu.Lock()
	why := carryWhyLocked(c)
	same := false
	if why == "" {
		_ = c.j.seal.Use(func(seal []byte) error {
			same = denproto.Equal(seal, d.box.Seal)
			return nil
		})
	}
	c.mu.Unlock()
	m.startOverMu.Unlock()
	switch {
	case why == denproto.CarryOffline:
		return ""
	case why != "" || !same:
		return CarryLeftOut
	}
	check, err := denproto.SealCheck(d.box.Seal, d.denID)
	if err != nil {
		return CarryLeftOut
	}
	ctx, cancel := context.WithTimeout(ctx, requestTimeout)
	defer cancel()
	_, nonce, err := c.challenge(ctx)
	if err != nil {
		return ""
	}
	// The den may be forgotten meanwhile, and its key let go.
	proof, ok := c.j.key.TrySign(denproto.VouchMessage(d.denID, denproto.ID(c.j.key.Public()), nonce, b.Key))
	if !ok {
		return CarryLeftOut
	}
	req := denproto.VouchRequest{PublicKey: b.Key, DeviceLabel: b.Label, SealCheck: check, Nonce: nonce, Proof: proof}
	// Noted before the den is asked, so the window's end takes back a key
	// whose answer never came.
	m.carryMu.Lock()
	d.noted = true
	m.carryMu.Unlock()
	err = c.call(ctx, http.MethodPost, "/api/me/devices", req, nil)
	switch {
	case err == nil:
		m.log.Infof("Vouched for a new device's key at a den")
		return CarryVouched
	case denproto.IsCode(err, denproto.CodeKeyExists):
		// An earlier request the den took, whose answer was lost: the key
		// is among this member's devices, or it's someone else's.
		list, err := m.Devices(ctx, d.denID.String())
		if err != nil {
			return ""
		}
		for _, dev := range list.Devices {
			if denproto.Equal(dev.KeyID, d.keyID) {
				return CarryVouched
			}
		}
		return CarryLeftOut
	case revoked(err), denproto.IsCode(err, denproto.CodeSealChanged), denproto.IsCode(err, denproto.CodeForbidden),
		denproto.IsCode(err, denproto.CodeNotFound), denproto.IsCode(err, denproto.CodeInvalidField),
		denproto.IsCode(err, denproto.CodeBadSignature), denproto.IsCode(err, denproto.CodeMalformed):
		m.log.Warnf("a den refused a new device's key: %v", logged(err))
		return CarryLeftOut
	}
	return ""
}

// Carries lists the carries this device makes that the new device asked
// for, oldest first: offers to answer, and those under way.
func (m *Manager) Carries() []CarryView {
	type offer struct {
		view CarryView
		den  denproto.Bytes
		in   map[string]bool
	}
	var offers []offer
	out := []CarryView{}
	m.carryMu.Lock()
	for _, o := range m.carries {
		if o.hidden || o.over || (o.state != CarryOffer && o.state != CarryStarted) || (o.state == CarryOffer && o.allowed) {
			continue
		}
		v := CarryView{ID: o.id, DenID: o.den.String(), Label: o.label, ExpiresAt: o.ends.UnixMilli(), State: o.state, Dens: []CarryDenView{}, Allowed: o.allowed}
		if o.state == CarryOffer {
			offers = append(offers, offer{v, o.den, o.in})
			continue
		}
		for _, d := range o.dens {
			v.Dens = append(v.Dens, carryDenView(d))
		}
		out = append(out, v)
	}
	m.carryMu.Unlock()
	// An offer's list is as the dens stand now, and fixed as it starts.
	for _, x := range offers {
		for _, d := range m.carryList(x.den, x.in, false) {
			x.view.Dens = append(x.view.Dens, carryDenView(d))
		}
		out = append(out, x.view)
	}
	slices.SortFunc(out, func(a, b CarryView) int { return carryOrder(a.ID, b.ID) })
	return out
}

func carryDenView(d *carryDen) CarryDenView {
	v := CarryDenView{DenID: d.denID.String(), Name: d.box.Name, URL: d.box.URL, Bring: d.bring, State: d.state}
	if !d.bring {
		v.Why = d.box.Why
	}
	return v
}

// carryOrder orders two carries' IDs, a letter and a count, oldest first.
func carryOrder(a, b string) int {
	x, _ := strconv.ParseUint(a[1:], 10, 64)
	y, _ := strconv.ParseUint(b[1:], 10, 64)
	switch {
	case x < y:
		return -1
	case x > y:
		return 1
	}
	return 0
}

// ErrNoCarry is a carry that ended, was answered, or never was.
var ErrNoCarry = errors.New("that offer isn't open any more")

// StartCarry starts a carry the new device asked for: the dens this
// device can bring are fixed as they stand, and the new device is told.
// The caller has checked the local password.
func (m *Manager) StartCarry(id string) error {
	m.carryMu.Lock()
	o := m.carries[id]
	ok := o != nil && !o.over && o.state == CarryOffer && m.wall().Before(o.ends)
	var in map[string]bool
	if ok {
		in = o.in
	}
	m.carryMu.Unlock()
	if !ok {
		return ErrNoCarry
	}
	// No start over lands a seal between two dens of the list.
	m.startOverMu.Lock()
	list := m.carryList(o.den, in, true)
	m.startOverMu.Unlock()
	m.carryMu.Lock()
	if m.carries[id] != o || o.over || o.state != CarryOffer {
		m.carryMu.Unlock()
		for _, d := range list {
			clear(d.box.Seal)
		}
		return ErrNoCarry
	}
	o.dens, o.state = list, CarryStarted
	m.carryMu.Unlock()
	select {
	case o.asked <- struct{}{}:
	default:
	}
	m.notify()
	m.log.Infof("Started signing a new device in to %d other dens", len(list))
	return nil
}

// DismissCarry declines a carry the member hasn't started, for good, or
// stops listing one under way, which runs on.
func (m *Manager) DismissCarry(id string) {
	m.carryMu.Lock()
	o := m.carries[id]
	if o == nil {
		m.carryMu.Unlock()
		return
	}
	// One allowed with the sign-in passes through the offer on its own.
	declined := o.state == CarryOffer && !o.allowed
	if declined {
		o.state = carryDeclined
	} else {
		o.hidden = true
	}
	m.carryMu.Unlock()
	if declined {
		select {
		case o.asked <- struct{}{}:
		default:
		}
	}
	m.notify()
}

// startCarried keeps this device's side of a carry: it was just approved
// at a den, under the exchange whose key this is, and asks the device
// that approved it what comes.
func (m *Manager) startCarried(den, ownKey denproto.Bytes, key []byte, ends time.Time) {
	secret, err := vault.NewSecret(key)
	if err != nil {
		return
	}
	m.mu.Lock()
	base := m.ctx
	m.mu.Unlock()
	if base == nil {
		secret.Close()
		return
	}
	ctx, stop := context.WithCancel(base)
	m.carryMu.Lock()
	m.carrySeq++
	in := &carryIn{id: "k" + strconv.FormatUint(m.carrySeq, 10), den: den, ownKey: ownKey, key: secret, ends: ends,
		boxes: make(chan denproto.CarryBox, 2*denproto.MaxCarryDens), stop: stop, active: true}
	m.carried[in.id] = in
	m.carryMu.Unlock()
	m.wg.Add(1)
	go func() {
		defer m.wg.Done()
		m.runCarried(ctx, in)
	}()
}

// runCarried asks the device that approved this one what comes, takes its
// answers, and at the window's end leaves what wasn't brought as sign-ins
// to fill in.
func (m *Manager) runCarried(ctx context.Context, in *carryIn) {
	tick := time.NewTicker(m.carryWait(carryTick))
	defer tick.Stop()
	// It asks at once, then after 2 seconds, 4, 8 and every 10.
	gap := m.carryWait(2 * time.Second)
	var next time.Time
	for running := true; running; {
		// It asks until it holds the whole list, or hears nothing comes.
		m.carryMu.Lock()
		asks := !in.ended && (in.n == 0 || len(in.dens) < in.n)
		m.carryMu.Unlock()
		if now := time.Now(); asks && !now.Before(next) {
			if m.sendCarry(in.den, in.ownKey, in.key, false, denproto.CarryBox{T: denproto.CarryHello, Label: m.Label(), In: m.carryIn()}) == nil {
				next = now.Add(gap)
				gap = min(2*gap, m.carryWait(10*time.Second))
			}
		}
		select {
		case <-ctx.Done():
			running = false
		case <-tick.C:
			running = m.wall().Before(in.ends)
		case b := <-in.boxes:
			m.carryTold(ctx, in, b)
			// More of the list may be on its way.
			next = time.Now().Add(m.carryWait(5 * time.Second))
		}
	}
	// A login out as the window ends is kept if it succeeds: the tries
	// are told to stop, and waited for.
	m.carryMu.Lock()
	in.active = false
	for _, d := range in.dens {
		if d.stop != nil {
			d.stop()
		}
	}
	m.carryMu.Unlock()
	in.work.Wait()
	m.carryMu.Lock()
	left := false
	for _, d := range in.dens {
		clear(d.box.Seal)
		if d.state == CarryBringing {
			d.state, d.why = CarryLeftOut, denproto.CarryFailed
		}
		left = left || (d.state == CarryLeftOut && !m.joinedLocked(d.box.Den))
		m.unbringLocked(in, d)
	}
	in.over = true
	// With nothing left to sign in to by hand, there's nothing to list.
	if !left || in.hidden || ctx.Err() != nil {
		delete(m.carried, in.id)
	}
	m.carryMu.Unlock()
	in.key.Close()
	m.notify()
}

// carryIn names the dens this device is in, each by the start of its ID,
// for a hello.
func (m *Manager) carryIn() denproto.Bytes {
	m.mu.Lock()
	conns := slices.Clone(m.conns)
	m.mu.Unlock()
	var in denproto.Bytes
	for _, c := range conns {
		if !gone(c) && len(in) < denproto.CarryInSize*denproto.MaxCarryIn {
			in = append(in, c.j.denID[:denproto.CarryInSize]...)
		}
	}
	return in
}

// joinedLocked reports whether this device is in a den, and not out of
// it. m.carryMu may be held: it takes m.mu and the connection's.
func (m *Manager) joinedLocked(den denproto.Bytes) bool {
	c, err := m.find(den.String())
	return err == nil && !gone(c)
}

// unbringLocked lets go of a den a carry was bringing; m.carryMu is held.
func (m *Manager) unbringLocked(in *carryIn, d *carriedDen) {
	if m.bringing[string(d.box.Den)] == in.id {
		delete(m.bringing, string(d.box.Den))
	}
}

// carryTold takes a box from the device that approved this one.
func (m *Manager) carryTold(ctx context.Context, in *carryIn, b denproto.CarryBox) {
	defer m.notify()
	switch b.T {
	case denproto.CarryEnd:
		m.carryMu.Lock()
		in.ended = true
		m.carryMu.Unlock()
	case denproto.CarryLeft:
		m.carryMu.Lock()
		d := in.find(b.Den)
		switch {
		case d == nil:
			in.add(b, CarryLeftOut, b.Why)
		case d.state == CarryBringing:
			// Final for its den: the tries end, and a bring after it is
			// taken for nothing.
			d.state, d.why = CarryLeftOut, b.Why
			if d.stop != nil {
				d.stop()
			}
			m.unbringLocked(in, d)
		}
		m.carryMu.Unlock()
	case denproto.CarryBring:
		// This device's own den, by its public key, is none to sign in to.
		m.carryMu.Lock()
		if in.find(b.Den) != nil || denproto.Equal(b.Den, in.den) {
			m.carryMu.Unlock()
			clear(b.Seal)
			return
		}
		d := in.add(b, CarryBringing, "")
		// In it already, a sign-in of its own waiting there, or another
		// carry bringing it: nothing to do, and its state follows the den.
		if m.joinedLocked(b.Den) || m.signingIn(b.Den) || m.bringing[string(b.Den)] != "" {
			m.carryMu.Unlock()
			return
		}
		m.bringing[string(b.Den)] = in.id
		bctx, stop := context.WithCancel(ctx)
		d.stop = stop
		in.work.Add(1)
		m.carryMu.Unlock()
		go func() {
			defer in.work.Done()
			defer stop()
			m.bring(bctx, in, d)
		}()
	}
}

func (in *carryIn) find(den denproto.Bytes) *carriedDen {
	for _, d := range in.dens {
		if denproto.Equal(d.box.Den, den) {
			return d
		}
	}
	return nil
}

// add lists a den the other device named; m.carryMu is held.
func (in *carryIn) add(b denproto.CarryBox, state, why string) *carriedDen {
	if in.n == 0 {
		in.n = b.N
	}
	d := &carriedDen{box: b, state: state, why: why}
	if len(in.dens) < denproto.MaxCarryDens {
		in.dens = append(in.dens, d)
		slices.SortStableFunc(in.dens, func(a, b *carriedDen) int { return a.box.I - b.box.I })
	}
	return d
}

// signingIn reports whether a sign-in of this device's own waits at a den.
func (m *Manager) signingIn(den denproto.Bytes) bool {
	m.mu.Lock()
	defer m.mu.Unlock()
	for _, p := range m.signIns {
		if p.key != nil && denproto.Equal(p.denID, den) {
			return true
		}
	}
	return false
}

// bring signs this device in to a den the other device offered: it makes
// a device key, boxes its public half for the other device to register,
// and tries the key at the den until it's let in, the den is kept some
// other way, or ctx ends, as the window's end and a left for the den end
// it. An unknown key answers as a revoked one does, so the tries are made
// outside a connection, which would take that as final.
func (m *Manager) bring(ctx context.Context, in *carryIn, d *carriedDen) {
	den := d.box.Den
	key, err := vault.GenerateSigningKey()
	if err != nil {
		return
	}
	// kept takes the key; any other way out lets it go.
	kept := false
	defer func() {
		if !kept {
			key.Close()
		}
	}()
	keyID := denproto.ID(key.Public())
	box := denproto.CarryBox{T: denproto.CarryKeyOf, Den: den, Key: denproto.Bytes(key.Public()), Label: m.Label()}
	first, _ := m.apiFor(den, d.box.URL)
	wait := backoff{min: m.carryWait(time.Second), max: m.carryWait(10 * time.Second)}
	// The den proves itself, its ID pinned, before the other device is
	// asked to vouch there, and again for each try's nonce. A new address
	// it signs is checked once a minute, as a connection checks one, so a
	// den sends this device's tries nowhere of its choosing.
	var follows followGate
	reach := func() (*api, denproto.Bytes, bool) {
		a, nonce, _, err := first.reach(ctx, den, &follows)
		var moved *MovedError
		switch {
		case err == nil:
			// An address where the den proved its key is where it's
			// asked from here on, so a den that moved isn't found again
			// at each try, a minute apart.
			first = a
			return a, nonce, true
		case errors.Is(err, denproto.ErrWrongIdentity), errors.As(err, &moved) && errors.Is(moved.Err, ErrMoveRefused):
			m.carryLeft(in, d)
			return nil, nil, false
		}
		return nil, nil, true
	}
	// Its key is boxed again only as the time since the last grows, to
	// half a minute: the den drops what passes its limit on a member's
	// boxes, which every den this device is being brought into shares.
	asked := false
	gap := m.carryWait(2 * time.Second)
	var again time.Time
	for ctx.Err() == nil {
		if m.joinedLocked(den) {
			return
		}
		a, nonce, ok := reach()
		if !ok {
			return
		}
		if a == nil {
			sleep(ctx, wait.next())
			continue
		}
		if asked {
			var resp denproto.SessionResponse
			err := a.call(context.WithoutCancel(ctx), http.MethodPost, "/api/auth/login", nil, denproto.LoginRequest{
				KeyID: keyID, Nonce: nonce, Proof: key.Sign(denproto.ProofMessage(den, keyID, nonce)),
			}, &resp)
			if err == nil && denproto.Size("token", resp.Token, denproto.TokenSize) == nil {
				kept = m.keepCarried(context.WithoutCancel(ctx), in, d, a, key, resp)
				return
			}
		}
		// Not asked yet, not vouched for yet, or the last ask was lost.
		if now := time.Now(); !now.Before(again) && m.sendCarry(in.den, in.ownKey, in.key, false, box) == nil {
			asked = true
			again = now.Add(gap)
			gap = min(2*gap, m.carryWait(30*time.Second))
		}
		sleep(ctx, m.carryWait(500*time.Millisecond)+wait.next())
	}
}

// carryLeft leaves a den this device was bringing for a sign-in by hand.
func (m *Manager) carryLeft(in *carryIn, d *carriedDen) {
	m.carryMu.Lock()
	if d.state == CarryBringing {
		d.state, d.why = CarryLeftOut, denproto.CarryFailed
	}
	m.unbringLocked(in, d)
	m.carryMu.Unlock()
	m.notify()
}

// keepCarried keeps a den the device's key was just let in to, with the
// seal the other device handed over, as an approved sign-in is kept (see
// finishSignIn): a row this device kept from when it was out of the den
// says which seal the new one takes the place of, and whether Start over
// everywhere waits there still. It reports whether the key is the den's
// now. Where the den came to be kept some other way meanwhile, the key is
// signed out with the session it just got, since a key that signed in is
// one the other device no longer takes back.
func (m *Manager) keepCarried(ctx context.Context, in *carryIn, d *carriedDen, a *api, key *vault.SigningKey, resp denproto.SessionResponse) bool {
	den := d.box.Den
	keyID := denproto.ID(key.Public())
	// The den is asked once the locks below are let go, so one that
	// answers slowly holds up no sign-in and no start over.
	out := false
	signOut := func() { out = true }
	defer func() {
		if !out {
			return
		}
		// Asked again only while the service runs: its stop waits for
		// one request, not three.
		m.mu.Lock()
		running := m.ctx
		m.mu.Unlock()
		for try := 1; ; try++ {
			err := a.call(ctx, http.MethodDelete, "/api/me/devices/"+keyID.String(), resp.Token, nil, nil)
			if err == nil || denproto.IsCode(err, denproto.CodeNotFound) || revoked(err) {
				return
			}
			if try == 3 || running == nil || !sleep(running, m.carryWait(2*time.Second)) {
				m.log.Warnf("sign out a key a carry made and didn't keep: %v", logged(err))
				return
			}
		}
	}()
	m.joinMu.Lock()
	defer m.joinMu.Unlock()
	m.startOverMu.Lock()
	defer m.startOverMu.Unlock()
	var was *vault.Secret
	defer func() {
		if was != nil {
			was.Close()
		}
	}()
	waits := false
	var blocks *keptIdentities
	if c, err := m.find(den.String()); err == nil {
		if !gone(c) {
			signOut()
			m.carryMu.Lock()
			m.unbringLocked(in, d)
			m.carryMu.Unlock()
			return false
		}
		was, waits, blocks = c.heldSeal(), c.waitsStill(d.box.Seal), c.keptBlocks(d.box.Member)
		if err := m.forget(ctx, c); err != nil {
			signOut()
			m.carryLeft(in, d)
			return false
		}
	}
	secret, err := vault.NewSecret(d.box.Seal)
	if err != nil {
		signOut()
		m.carryLeft(in, d)
		return false
	}
	url := d.box.URL
	if !a.own {
		url = a.base
	}
	// The den's and the member's names are the other device's, until the
	// den's first ready gives its own.
	j := &joined{denID: den, profile: Profile{URL: url, Name: d.box.Name, Member: denproto.Member{
		ID: d.box.Member, Username: d.box.Username, DisplayName: d.box.DisplayName, Role: d.box.Role,
	}}, key: key, joinedAt: time.Now(), seal: secret, startOver: waits, identities: blocks}
	if err := insertJoined(ctx, m.db, m.v, j); err != nil {
		secret.Close()
		signOut()
		m.carryLeft(in, d)
		return false
	}
	m.keepInstallSeal(ctx, d.box.Seal, was, true)
	m.mu.Lock()
	m.startLocked(j, resp.Token, time.UnixMilli(resp.ExpiresAt))
	m.mu.Unlock()
	m.carryMu.Lock()
	d.state = CarryDone
	m.unbringLocked(in, d)
	m.carryMu.Unlock()
	m.notify()
	m.log.Infof("Signed in to a den on this device, carried by another")
	return true
}

// Carried lists what other devices of the member's bring this one, and
// left for it to sign in to by hand, oldest first, once a list is in.
func (m *Manager) Carried() []CarriedView {
	out := []CarriedView{}
	m.carryMu.Lock()
	defer m.carryMu.Unlock()
	for id, in := range m.carried {
		if in.hidden || len(in.dens) == 0 {
			continue
		}
		v := CarriedView{ID: in.id, DenID: in.den.String(), ExpiresAt: in.ends.UnixMilli(), Active: in.active, Dens: []CarriedDenView{}}
		left := false
		for _, d := range in.dens {
			dv := CarriedDenView{DenID: d.box.Den.String(), Name: d.box.Name, URL: d.box.URL, Username: d.box.Username, State: d.state, Why: d.why}
			// Signed in by whatever way: the den says.
			if m.joinedLocked(d.box.Den) {
				dv.State, dv.Why = CarryDone, ""
			}
			left = left || dv.State == CarryLeftOut
			v.Dens = append(v.Dens, dv)
		}
		// Once it's over, with the last den left signed in to by hand,
		// there's nothing more to list.
		if in.over && !left {
			delete(m.carried, id)
			continue
		}
		out = append(out, v)
	}
	slices.SortFunc(out, func(a, b CarriedView) int { return carryOrder(a.ID, b.ID) })
	return out
}

// DismissCarried stops listing what another device brought this one; dens
// still being brought are brought.
func (m *Manager) DismissCarried(id string) {
	m.carryMu.Lock()
	in := m.carried[id]
	if in == nil {
		m.carryMu.Unlock()
		return
	}
	in.hidden = true
	if in.over {
		delete(m.carried, id)
	}
	m.carryMu.Unlock()
	m.notify()
}

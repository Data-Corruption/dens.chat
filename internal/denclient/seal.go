package denclient

import (
	"bytes"
	"context"
	"errors"
	"net/http"

	"github.com/Data-Corruption/dens.chat/internal/denproto"
	"github.com/Data-Corruption/dens.chat/internal/vault"
)

// The DM seal: 32 random bytes that seal this member's copies of
// their DM keys on a den. It never leaves their devices, except sealed for
// a new one of theirs. An install keeps one it starts new dens with; each
// den keeps its own, which is the same one unless this device got it from
// another of the member's, or the member started over there.

// setSeal gives this device a den's seal, keeps it, and publishes the
// identity it makes. startedOver says the den took the seal by a start
// over, so Start over everywhere waits there no more: a seal the member
// typed is the den's as it was, and ends no wait.
func (c *conn) setSeal(ctx context.Context, seal []byte, startedOver bool) error {
	secret, err := vault.NewSecret(seal)
	if err != nil {
		return err
	}
	if err := storeSeal(ctx, c.m.db, c.m.v, c.j.denID, seal, startedOver); err != nil {
		secret.Close()
		return err
	}
	c.mu.Lock()
	if startedOver {
		c.j.startOver = false
	}
	// A seal set aside is the one before, as one in use is.
	if c.j.seal == nil && c.j.parked != nil {
		c.j.seal, c.j.parked = c.j.parked, nil
		c.ownHash = nil
	}
	before := c.ownHashLocked()
	old := c.j.seal
	c.j.seal = secret
	// The identity comes from the seal, and the keys opened here were kept
	// sealed with the old one.
	c.ownHash = nil
	clear(c.copies)
	clear(c.verdicts)
	// The identity before goes in the record, for an older Dens of the
	// member's (see identityRecord).
	now := c.ownHashLocked()
	replaced := before != nil && !bytes.Equal(before, now)
	if replaced {
		c.ids.Record.Own = withPast(c.ids.Record.Own, now, before)
	}
	c.mu.Unlock()
	c.m.keepInstallSeal(ctx, seal, old, false)
	if old != nil {
		old.Close()
	}
	if replaced {
		c.identitiesChanged(ctx)
	}
	c.wakeIdentities()
	c.m.notify()
	// Messages the page couldn't open may open now.
	c.m.publish(PageEvent{DenID: c.j.denID.String(), Reset: true})
	return nil
}

// keepInstallSeal makes seal the one this install starts new dens with
// where it has none, or where the one it has is was, the seal a den of
// the member's just let go for seal: a den joined next would otherwise
// start with a seal whoever holds a lost device may hold too. One another
// device handed over is never kept: whoever's code a new device reads would
// otherwise hold the seal of every den it joined after. The install then
// has none, and makes its own at its next join. A caller that changes a
// seal holds m.startOverMu.
func (m *Manager) keepInstallSeal(ctx context.Context, seal []byte, was *vault.Secret, handed bool) {
	have, err := installSeal(ctx, m.db, m.v)
	if err != nil {
		m.log.Errorf("read the DM seal for new dens: %v", err)
		return
	}
	defer clear(have)
	keep := have == nil && !handed
	if have != nil && was != nil && !denproto.Equal(have, seal) {
		_ = was.Use(func(old []byte) error {
			keep = denproto.Equal(old, have)
			return nil
		})
	}
	if !keep {
		return
	}
	if handed {
		seal = nil
	}
	if err := setInstallSeal(ctx, m.db, m.v, seal); err != nil {
		m.log.Errorf("keep the DM seal for new dens: %v", err)
	}
}

// checkSealLocked sets this device's seal for the den aside where the
// den's check isn't that seal's, and takes it back where it is again. A
// seal the den let go, as an install restored from a backup made before a
// start over holds, makes an identity nobody else has and seals copies no
// other device opens, so it's used for nothing. The check is the den's
// word alone, so the seal stays kept on this device: only the member's own
// seal typed, or a start over, takes its place. Called as a den's ready
// lands, never on the state the cache kept, whose check may be older than
// the seal. c.mu is held.
func (c *conn) checkSealLocked() {
	held := c.j.seal
	if held == nil {
		held = c.j.parked
	}
	if held == nil || c.den == nil {
		return
	}
	matches := false
	_ = held.Use(func(seal []byte) error {
		check, err := denproto.SealCheck(seal, c.j.denID)
		matches = err == nil && denproto.Equal(check, c.den.sealCheck)
		return nil
	})
	if matches == (c.j.seal != nil) {
		return
	}
	if !matches {
		c.parkSealLocked()
		c.m.log.Warnf("Set this device's DM seal aside at a den whose check it doesn't match")
		return
	}
	c.j.seal, c.j.parked = held, nil
	c.ownHash = nil
	clear(c.copies)
	clear(c.verdicts)
	c.m.log.Infof("This device's DM seal matches a den's check again, and is in use again")
}

// parkSealLocked sets the seal in use aside, with the identity it makes
// and the keys it opened. c.mu is held.
func (c *conn) parkSealLocked() {
	if c.j.seal == nil {
		return
	}
	c.j.seal, c.j.parked = nil, c.j.seal
	c.ownHash = nil
	clear(c.copies)
	clear(c.verdicts)
}

// heldSeal copies the seal this device keeps for the den, in use or set
// aside, or returns nil with none; the caller closes it.
func (c *conn) heldSeal() *vault.Secret {
	c.mu.Lock()
	defer c.mu.Unlock()
	held := c.j.seal
	if held == nil {
		held = c.j.parked
	}
	if held == nil {
		return nil
	}
	seal := held.Copy()
	defer clear(seal)
	out, err := vault.NewSecret(seal)
	if err != nil {
		return nil
	}
	return out
}

// TypeSeal gives this device the member's DM seal at a den, as they saved
// it: after a recovery code, with no other device to hand it over, or
// where the one this device kept is no longer the den's.
func (m *Manager) TypeSeal(ctx context.Context, denID, typed string) error {
	// Not while a start over is giving this den another seal; and the den
	// is found under the lock, as StartOver finds it.
	m.startOverMu.Lock()
	defer m.startOverMu.Unlock()
	c, err := m.find(denID)
	if err != nil {
		return err
	}
	seal, err := denproto.ParseSeal(typed)
	if err != nil {
		return inputError(err)
	}
	defer clear(seal)
	check, err := denproto.SealCheck(seal, c.j.denID)
	if err != nil {
		return err
	}
	c.mu.Lock()
	var want []byte
	if c.den != nil {
		want = c.den.sealCheck
	}
	c.mu.Unlock()
	if want == nil {
		return inputError(errors.New("this den isn't connected yet; try again once it is"))
	}
	if !denproto.Equal(check, want) {
		return inputError(errors.New("that isn't your DM recovery key for this den. Check it against what you saved; if you can't find it, reset it"))
	}
	return c.setSeal(ctx, seal, false)
}

// StartOver gives the member a new DM seal at a den, for when they've lost
// theirs and every device that held it, or to shut out a stolen device.
// It takes their den password. The keys of their DMs there retire, what
// they sealed stays unreadable to this member, and each DM gets a new key,
// sealed to their new identity, with its next message; their other devices
// there are signed out. It returns the new seal, which is shown once.
func (m *Manager) StartOver(ctx context.Context, denID, password string) (string, error) {
	m.startOverMu.Lock()
	defer m.startOverMu.Unlock()
	// Found under the lock: a sign-in that held it may have replaced the
	// den's connection.
	c, err := m.find(denID)
	if err != nil {
		return "", err
	}
	return m.startOverAt(offRequest(ctx), c, password)
}

// startOverAt is StartOver at a den found. The caller holds
// m.startOverMu, and gives a context from offRequest.
func (m *Manager) startOverAt(ctx context.Context, c *conn, password string) (string, error) {
	seal := denproto.NewSeal()
	defer clear(seal)
	if err := c.startOver(ctx, seal, password); err != nil {
		return "", err
	}
	// Dens this install joins from now on start with it too.
	if err := setInstallSeal(ctx, m.db, m.v, seal); err != nil {
		m.log.Errorf("keep the DM seal for new dens: %v", err)
	}
	m.log.Infof("Started over with a new DM seal at a den")
	return denproto.FormatSeal(seal), nil
}

// offRequest is a start over's context: the page's request that asked for
// it, without its end. A den may take a start over just as the page that
// asked goes, and the seal it took is then kept here all the same; each
// request to a den still has its own time limit.
func offRequest(ctx context.Context) context.Context { return context.WithoutCancel(ctx) }

// startOver starts the member over at the den with seal, on their den
// password, which a den's own Start over and Start over everywhere share.
// Nothing waits at the den after it, which the write that keeps the seal
// keeps too. The caller holds m.startOverMu, and gives a context from
// offRequest.
func (c *conn) startOver(ctx context.Context, seal []byte, password string) error {
	check, err := denproto.SealCheck(seal, c.j.denID)
	if err != nil {
		return err
	}
	req := denproto.StartOverRequest{Verifier: denproto.Verifier(password, c.j.denID, c.status().Username), SealCheck: check}
	var out denproto.StartedOver
	if err := c.call(ctx, http.MethodPost, "/api/me/seal", req, &out); err != nil {
		return err
	}
	// The den holds the new check from here, so the old seal is set aside
	// before the new one is kept: if keeping it fails, this device says it
	// needs the den's seal, and signs nothing with the old one.
	c.mu.Lock()
	if c.den != nil {
		c.den.sealCheck = check
	}
	c.parkSealLocked()
	c.mu.Unlock()
	return c.setSeal(ctx, seal, true)
}

// ShowSeal returns the member's DM seal at a den, to save. The caller has
// checked the local password first.
func (m *Manager) ShowSeal(denID string) (string, error) {
	c, err := m.find(denID)
	if err != nil {
		return "", err
	}
	var shown string
	if err := c.useSeal(func(seal []byte) error {
		shown = denproto.FormatSeal(seal)
		return nil
	}); err != nil {
		return "", err
	}
	return shown, nil
}

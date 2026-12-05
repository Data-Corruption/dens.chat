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
// identity it makes.
func (c *conn) setSeal(ctx context.Context, seal []byte) error {
	secret, err := vault.NewSecret(seal)
	if err != nil {
		return err
	}
	if err := storeSeal(ctx, c.m.db, c.m.v, c.j.denID, seal); err != nil {
		secret.Close()
		return err
	}
	if have, err := installSeal(ctx, c.m.db, c.m.v); err == nil && have == nil {
		if err := setInstallSeal(ctx, c.m.db, c.m.v, seal); err != nil {
			c.m.log.Errorf("keep the DM seal for new dens: %v", err)
		}
	} else {
		clear(have)
	}
	c.mu.Lock()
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

// TypeSeal gives this device the member's DM seal at a den, as they saved
// it: after a recovery code, with no other device to hand it over.
func (m *Manager) TypeSeal(ctx context.Context, denID, typed string) error {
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
	return c.setSeal(ctx, seal)
}

// StartOver gives the member a new DM seal at a den, for when they've lost
// theirs and every device that held it, or to shut out a stolen device.
// It takes their den password. The keys of their DMs there retire, what
// they sealed stays unreadable to this member, and each DM needs a new
// check before anything more is sent in it; their other devices there are
// signed out. It returns the new seal, which is shown once.
func (m *Manager) StartOver(ctx context.Context, denID, password string) (string, error) {
	c, err := m.find(denID)
	if err != nil {
		return "", err
	}
	seal := denproto.NewSeal()
	defer clear(seal)
	finished, err := c.startOver(ctx, seal, password)
	if err != nil {
		return "", err
	}
	// Dens this install joins from now on start with it too.
	if err := setInstallSeal(ctx, m.db, m.v, seal); err != nil {
		m.log.Errorf("keep the DM seal for new dens: %v", err)
	}
	m.log.Infof("Started over with a new DM seal at a den")
	// At a den Start over everywhere waited on, this finishes it.
	if finished {
		m.resetAfterStartOver(ctx)
	}
	return denproto.FormatSeal(seal), nil
}

// startOver starts the member over at the den with seal, on their den
// password, which Start over everywhere and a den's own Start over share,
// and finishes a start over Start over everywhere left waiting here, which
// it reports.
func (c *conn) startOver(ctx context.Context, seal []byte, password string) (bool, error) {
	check, err := denproto.SealCheck(seal, c.j.denID)
	if err != nil {
		return false, err
	}
	req := denproto.StartOverRequest{Verifier: denproto.Verifier(password, c.j.denID, c.status().Username), SealCheck: check}
	var out denproto.StartedOver
	if err := c.call(ctx, http.MethodPost, "/api/me/seal", req, &out); err != nil {
		return false, err
	}
	c.mu.Lock()
	if c.den != nil {
		c.den.sealCheck = check
	}
	flagged := c.j.link.StartOver
	c.mu.Unlock()
	if err := c.setSeal(ctx, seal); err != nil {
		return false, err
	}
	if !flagged {
		return false, nil
	}
	// Cleared only once the new seal is this den's: a link pass between the
	// den's answer and that would seal the install's key with the old one.
	// The pass the seal woke may have found the den still waiting, so it
	// runs again.
	c.mu.Lock()
	c.j.link.StartOver = false
	c.mu.Unlock()
	if err := c.saveLink(ctx); err != nil {
		c.m.log.Errorf("keep this member's link at a den: %v", err)
	}
	c.wakeLink()
	c.m.notify()
	return true, nil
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

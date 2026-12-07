package denclient

import (
	"context"
	"errors"
	"fmt"
	"slices"

	"github.com/Data-Corruption/dens.chat/internal/denproto"
)

// Start over everywhere, for a lost device: one new DM seal, given to each
// den connected by that den's own Start over, on its password. A den that
// couldn't take it then waits, as joined_dens.start_over, a flag on this
// device alone that keeps no seal for it: the member finishes it there
// with that den's own start over, which makes it a seal of its own.

// StartOverDen is how Start over everywhere went at one den: done, or a
// line saying why not.
type StartOverDen struct {
	DenID string `json:"den_id"`
	Done  bool   `json:"done"`
	Error string `json:"error,omitempty"`
}

// StartedOverEverywhere is what Start over everywhere did: the member's
// new DM recovery key, shown once, and each den.
type StartedOverEverywhere struct {
	Seal string         `json:"seal"`
	Dens []StartOverDen `json:"dens"`
}

// StartOverEverywhere starts the member over with one new DM seal at each
// den connected whose password is given. A den offline, without a password
// or refusing it waits, flagged; one this device is signed out of is left
// alone, since it's in no den there to start over. With none done nothing
// changes; from the first done, the seal is the install's, as after a
// den's own start over.
func (m *Manager) StartOverEverywhere(ctx context.Context, passwords map[string]string) (StartedOverEverywhere, error) {
	m.startOverMu.Lock()
	defer m.startOverMu.Unlock()
	ctx = offRequest(ctx)
	m.mu.Lock()
	conns := slices.Clone(m.conns)
	m.mu.Unlock()
	conns = slices.DeleteFunc(conns, gone)
	seal := denproto.NewSeal()
	defer clear(seal)
	out := StartedOverEverywhere{Dens: []StartOverDen{}}
	done := 0
	for _, c := range conns {
		d := StartOverDen{DenID: c.j.denID.String()}
		password := passwords[d.DenID]
		c.mu.Lock()
		connected := c.ws != nil && c.den != nil
		c.mu.Unlock()
		switch {
		case !connected:
			d.Error = "This den is offline. Finish once it's connected."
		case password == "":
			d.Error = "No password was given for this den."
		default:
			if err := c.startOver(ctx, seal, password); err != nil {
				d.Error = startOverLine(err)
			} else {
				d.Done = true
			}
		}
		if d.Done {
			if done++; done == 1 {
				// Kept before the next den is asked, so a stop between dens
				// leaves each of the rest to finish.
				if err := m.flagStartOver(ctx, seal, conns, c); err != nil {
					return out, err
				}
			}
		}
		out.Dens = append(out.Dens, d)
	}
	if done == 0 {
		if len(out.Dens) == 1 {
			return StartedOverEverywhere{}, inputError(errors.New(out.Dens[0].Error))
		}
		return StartedOverEverywhere{}, inputError(errors.New("No den started over. Check each den's password, and that it's connected."))
	}
	m.log.Infof("Started over with a new DM seal at %d of %d dens", done, len(out.Dens))
	out.Seal = denproto.FormatSeal(seal)
	return out, nil
}

// flagStartOver makes seal the install's and flags every den but the one
// done, in one write, so a stop between dens leaves each of the rest
// saying it waits.
func (m *Manager) flagStartOver(ctx context.Context, seal []byte, conns []*conn, done *conn) error {
	sealed, err := m.v.Seal(seal, installSealAD)
	if err != nil {
		return err
	}
	var waiting [][]byte
	for _, c := range conns {
		if c != done {
			waiting = append(waiting, c.j.denID)
		}
	}
	tx, err := m.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback() //nolint:errcheck // no-op after commit
	res, err := tx.ExecContext(ctx, `UPDATE vault SET dm_seal = ? WHERE id = 1`, sealed)
	if err != nil {
		return fmt.Errorf("store the install's DM seal: %w", err)
	}
	if n, _ := res.RowsAffected(); n != 1 {
		return errors.New("the vault isn't set up")
	}
	for _, den := range waiting {
		if _, err := tx.ExecContext(ctx, `UPDATE joined_dens SET start_over = 1 WHERE den_id = ?`, den); err != nil {
			return fmt.Errorf("keep a den's start over: %w", err)
		}
	}
	if err := tx.Commit(); err != nil {
		return err
	}
	for _, c := range conns {
		if c != done {
			c.mu.Lock()
			c.j.startOver = true
			c.mu.Unlock()
		}
	}
	m.notify()
	return nil
}

// waiting says whether Start over everywhere waits at the den.
func (c *conn) waiting() bool {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.j.startOver
}

// waitsStill says whether Start over everywhere, having left the den
// waiting, waits there still once an approval hands this device seal for
// it: where seal is the one the device kept for the den, or it kept none.
// Another seal is a den that started over since, which a device of the
// member's says by handing it over, never the den alone. The caller holds
// m.startOverMu.
func (c *conn) waitsStill(seal []byte) bool {
	c.mu.Lock()
	defer c.mu.Unlock()
	if !c.j.startOver {
		return false
	}
	held := c.j.seal
	if held == nil {
		held = c.j.parked
	}
	if held == nil {
		return true
	}
	same := true
	_ = held.Use(func(was []byte) error {
		same = denproto.Equal(was, seal)
		return nil
	})
	return same
}

// startOverLine says why a den didn't start over, in the page's words.
func startOverLine(err error) string {
	var perr *denproto.Error
	switch {
	case denproto.IsCode(err, denproto.CodeWrongPassword):
		return "That isn't your den password."
	case errors.As(err, &perr):
		if msg, ok := ExplainStatus(perr); ok {
			return msg
		}
		return "The den refused it (" + ShownCode(perr) + ")."
	}
	return Explain(err)
}

// FinishStartOver starts the member over at a den Start over everywhere
// left waiting, on that den's password, as the den's own Start over does:
// with a new seal of the den's own, shown once, which is the install's
// from then on. No seal is kept for a waiting den to be given later: one
// kept would be a seal some den holds already whenever the install's own
// had moved to it since.
func (m *Manager) FinishStartOver(ctx context.Context, denID, password string) (string, error) {
	// The wait is read under the lock a start over holds, so the second
	// of two finishes finds the den finished, and starts it over no
	// second time.
	m.startOverMu.Lock()
	defer m.startOverMu.Unlock()
	c, err := m.find(denID)
	if err != nil {
		return "", err
	}
	c.mu.Lock()
	waits, connected := c.j.startOver, c.ws != nil && c.den != nil
	c.mu.Unlock()
	if !waits || gone(c) {
		return "", inputError(errors.New("Starting over is finished at this den already."))
	}
	if !connected {
		return "", inputError(errors.New("This den is offline. Finish once it's connected."))
	}
	return m.startOverAt(offRequest(ctx), c, password)
}

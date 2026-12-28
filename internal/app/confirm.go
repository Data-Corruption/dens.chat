package app

import (
	"context"
	"crypto/rand"
	"errors"
	"sync"
	"time"

	"github.com/Data-Corruption/dens.chat/internal/layout"
)

// What proves the member is the one at this device, before it shows a key
// or lets another device in: the local password, or, in the Android app
// with none set, the phone's screen lock, which the shell asks Android
// for. Each ask is for one act and holds its request until the shell
// answers, so nothing is left over that a later request could spend.

// Act is what a screen lock is asked for, which the shell puts in its own
// words on Android's prompt.
type Act string

const (
	ActShowKey     Act = "show_key"
	ActAddDevice   Act = "add_device"
	ActSetPassword Act = "set_password"
)

// confirmWait is how long the member has to answer Android's prompt.
const confirmWait = time.Minute

var (
	// ErrPasswordSet is setting a first local password where one is set.
	ErrPasswordSet = errors.New("a local password is already set")
	// ErrNoScreenLock is an ask on a phone that has no screen lock.
	ErrNoScreenLock = errors.New("the phone has no screen lock")
	// ErrNotConfirmed is a prompt the member cancelled or left.
	ErrNotConfirmed = errors.New("the screen lock's prompt wasn't answered")
	// ErrCantAsk is an ask that never reached the member.
	ErrCantAsk = errors.New("the app couldn't ask for the screen lock")
	// ErrAsking is an ask while another's prompt is up.
	ErrAsking = errors.New("the screen lock is being asked for already")
	// ErrAskedTooOften is asks arriving faster than allowed, which keeps a
	// page from putting the prompt up again each time it's cancelled.
	ErrAskedTooOften = errors.New("the screen lock was asked for too often")
)

// ConfirmShell is the shell, as it's asked for the screen lock.
type ConfirmShell interface {
	Confirm(id string, act Act) error
	// Unconfirm takes an ask back, whose prompt then goes.
	Unconfirm(id string)
}

type confirmState struct {
	mu    sync.Mutex
	shell ConfirmShell
	ask   *confirmAsk
	// wait stands in for confirmWait in the tests.
	wait time.Duration
}

type confirmAsk struct {
	id     string
	answer chan error
}

// end answers the ask that waits, if any, which spends it.
func (c *confirmState) end(err error) {
	if c.ask != nil {
		c.ask.answer <- err
		c.ask = nil
	}
}

// ScreenLockConfirms reports whether the phone's screen lock stands in for
// the local password: in the Android app, until one is set.
func (a *App) ScreenLockConfirms(ctx context.Context) (bool, error) {
	if a.Layout.Form != layout.Android {
		return false, nil
	}
	set, err := a.PasswordSet(ctx)
	return !set, err
}

// ConfirmMember checks the member is the one asking for act: by the local
// password, or by the screen lock where that stands in for it.
func (a *App) ConfirmMember(ctx context.Context, password string, act Act) error {
	screen, err := a.ScreenLockConfirms(ctx)
	if err != nil {
		return err
	}
	if screen {
		return a.askScreenLock(ctx, act)
	}
	return a.VerifyPassword(ctx, password)
}

// ConfirmByScreenLock takes the phone's screen lock where that stands in
// for the local password, for an act a computer asks no local password for.
func (a *App) ConfirmByScreenLock(ctx context.Context, act Act) error {
	if screen, err := a.ScreenLockConfirms(ctx); err != nil || !screen {
		return err
	}
	return a.askScreenLock(ctx, act)
}

// SetFirstPassword sets the local password where none is set. In the
// Android app it takes the screen lock: whoever borrowed an unlocked phone
// would otherwise set one of their own, and pass every check with it.
func (a *App) SetFirstPassword(ctx context.Context, password string) error {
	if err := a.ConfirmByScreenLock(ctx, ActSetPassword); err != nil {
		return err
	}
	a.passwordMu.Lock()
	defer a.passwordMu.Unlock()
	// Looked at again under the lock: another page may have set one while
	// the prompt was up.
	set, err := a.PasswordSet(ctx)
	if err != nil {
		return err
	}
	if set {
		return ErrPasswordSet
	}
	return a.setPasswordLocked(ctx, password)
}

// askScreenLock has the shell ask for the screen lock, and waits for its
// answer, for confirmWait at most.
func (a *App) askScreenLock(ctx context.Context, act Act) error {
	c := &a.confirm
	ask := &confirmAsk{id: rand.Text(), answer: make(chan error, 1)}
	c.mu.Lock()
	shell, wait := c.shell, c.wait
	switch {
	case shell == nil:
		c.mu.Unlock()
		return ErrCantAsk
	case c.ask != nil:
		c.mu.Unlock()
		return ErrAsking
	case !a.passwordLimiter.Allow():
		c.mu.Unlock()
		return ErrAskedTooOften
	}
	c.ask = ask
	c.mu.Unlock()
	defer func() {
		c.mu.Lock()
		defer c.mu.Unlock()
		if c.ask == ask {
			c.ask = nil
		}
	}()
	if wait == 0 {
		wait = confirmWait
	}
	if err := shell.Confirm(ask.id, act); err != nil {
		return ErrCantAsk
	}
	ctx, cancel := context.WithTimeout(ctx, wait)
	defer cancel()
	select {
	case err := <-ask.answer:
		return err
	case <-ctx.Done():
		// The page left, or the minute passed.
		shell.Unconfirm(ask.id)
		return ErrNotConfirmed
	}
}

// ScreenLockAnswered is the shell s's answer to the ask id: "yes", "no",
// "none" for a phone with no screen lock, or anything else for a prompt
// that never showed. An answer to no ask that waits goes nowhere.
func (a *App) ScreenLockAnswered(s ConfirmShell, id, answer string) {
	c := &a.confirm
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.ask == nil || c.shell != s || c.ask.id != id {
		return
	}
	switch answer {
	case "yes":
		c.end(nil)
	case "no":
		c.end(ErrNotConfirmed)
	case "none":
		c.end(ErrNoScreenLock)
	default:
		c.end(ErrCantAsk)
	}
}

// SetConfirmShell is the shell connecting. An ask of the one before goes
// unanswered, so it ends.
func (a *App) SetConfirmShell(s ConfirmShell) {
	a.confirm.mu.Lock()
	defer a.confirm.mu.Unlock()
	a.confirm.end(ErrCantAsk)
	a.confirm.shell = s
}

// DropConfirmShell is the shell s disconnecting, which ends its ask.
func (a *App) DropConfirmShell(s ConfirmShell) {
	a.confirm.mu.Lock()
	defer a.confirm.mu.Unlock()
	if a.confirm.shell == s {
		a.confirm.end(ErrCantAsk)
		a.confirm.shell = nil
	}
}

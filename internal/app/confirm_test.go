package app

import (
	"context"
	"errors"
	"sync"
	"testing"
	"time"

	"github.com/Data-Corruption/dens.chat/internal/build"

	"golang.org/x/time/rate"
)

// fakeShell keeps the asks put to it, and those taken back.
type fakeShell struct {
	asked, back chan string
	fail        error
}

func newFakeShell() *fakeShell {
	return &fakeShell{asked: make(chan string, 8), back: make(chan string, 8)}
}

func (f *fakeShell) Confirm(id string, _ Act) error {
	f.asked <- id
	return f.fail
}
func (f *fakeShell) Unconfirm(id string) { f.back <- id }

// asking is an App that asks a shell, as often as a test likes, and a
// function that asks and gives its ID and what comes of it.
func asking(t *testing.T) (*App, *fakeShell, func(ctx context.Context) (string, chan error)) {
	t.Helper()
	a := New(build.BuildInfo{})
	a.passwordLimiter = rate.NewLimiter(rate.Inf, 1)
	s := newFakeShell()
	a.SetConfirmShell(s)
	return a, s, func(ctx context.Context) (string, chan error) {
		done := make(chan error, 1)
		go func() { done <- a.askScreenLock(ctx, ActShowKey) }()
		return <-s.asked, done
	}
}

// An ask not answered within its minute is taken back and refused, and an
// answer that comes after answers nothing, the next ask among them.
func TestALateAnswerConfirmsNothing(t *testing.T) {
	a, s, ask := asking(t)
	a.confirm.wait = 30 * time.Millisecond
	id, done := ask(context.Background())
	if err := <-done; !errors.Is(err, ErrNotConfirmed) {
		t.Fatalf("an ask nobody answered = %v", err)
	}
	if back := <-s.back; back != id {
		t.Fatalf("took back %s, want %s", back, id)
	}
	a.ScreenLockAnswered(s, id, "yes")
	a.confirm.wait = 0
	second, done := ask(context.Background())
	a.ScreenLockAnswered(s, id, "yes")
	select {
	case err := <-done:
		t.Fatalf("the first ask's late answer ended the second: %v", err)
	case <-time.After(30 * time.Millisecond):
	}
	a.ScreenLockAnswered(s, second, "no")
	if err := <-done; !errors.Is(err, ErrNotConfirmed) {
		t.Fatalf("the second ask = %v", err)
	}
}

// An answer is spent on the ask it was for: said again, or with no ask
// waiting, it confirms nothing.
func TestAnAnswerIsSpentOnce(t *testing.T) {
	a, s, ask := asking(t)
	a.ScreenLockAnswered(s, "", "yes")
	a.ScreenLockAnswered(s, "unasked", "yes")
	id, done := ask(context.Background())
	a.ScreenLockAnswered(s, id, "yes")
	a.ScreenLockAnswered(s, id, "yes")
	if err := <-done; err != nil {
		t.Fatal(err)
	}
	_, done = ask(context.Background())
	a.ScreenLockAnswered(s, id, "yes")
	select {
	case err := <-done:
		t.Fatalf("a spent answer ended the next ask: %v", err)
	case <-time.After(30 * time.Millisecond):
	}
	a.DropConfirmShell(s)
	if err := <-done; !errors.Is(err, ErrCantAsk) {
		t.Fatalf("the shell gone, its ask = %v", err)
	}
}

// One ask waits at a time, a page that left takes its own back, only the
// shell asked may answer, and a shell that closes, or gives way to another,
// ends its ask.
func TestAnAskEndsWithItsPageAndItsShell(t *testing.T) {
	a, s, ask := asking(t)
	ctx, leave := context.WithCancel(context.Background())
	id, done := ask(ctx)
	if err := a.askScreenLock(context.Background(), ActShowKey); !errors.Is(err, ErrAsking) {
		t.Fatalf("a second ask meanwhile = %v", err)
	}
	leave()
	if err := <-done; !errors.Is(err, ErrNotConfirmed) {
		t.Fatalf("an ask whose page left = %v", err)
	}
	if back := <-s.back; back != id {
		t.Fatalf("took back %s, want %s", back, id)
	}

	id, done = ask(context.Background())
	other := newFakeShell()
	a.ScreenLockAnswered(other, id, "yes")
	a.DropConfirmShell(other)
	select {
	case err := <-done:
		t.Fatalf("another shell ended the ask: %v", err)
	case <-time.After(30 * time.Millisecond):
	}
	a.SetConfirmShell(other)
	if err := <-done; !errors.Is(err, ErrCantAsk) {
		t.Fatalf("the ask of a shell another took the place of = %v", err)
	}
	other.fail = errors.New("the stream closed")
	if err := a.askScreenLock(context.Background(), ActShowKey); !errors.Is(err, ErrCantAsk) {
		t.Fatalf("an ask that couldn't be sent = %v", err)
	}
	a.DropConfirmShell(other)
	if err := a.askScreenLock(context.Background(), ActShowKey); !errors.Is(err, ErrCantAsk) {
		t.Fatalf("with no shell = %v", err)
	}
}

// Asks past the limiter's pace never reach the member.
func TestThePromptCantBePutUpAgainAndAgain(t *testing.T) {
	a := New(build.BuildInfo{})
	s := newFakeShell()
	a.SetConfirmShell(s)
	var wg sync.WaitGroup
	defer wg.Wait()
	for i := range 6 {
		done := make(chan error, 1)
		wg.Go(func() { done <- a.askScreenLock(context.Background(), ActShowKey) })
		select {
		case id := <-s.asked:
			a.ScreenLockAnswered(s, id, "no")
			<-done
		case err := <-done:
			if !errors.Is(err, ErrAskedTooOften) || i < 3 {
				t.Fatalf("ask %d = %v", i+1, err)
			}
			return
		}
	}
	t.Fatal("six asks in a row all reached the member")
}

// Only yes lets the act go on, whatever else the shell says.
func TestOnlyYesConfirms(t *testing.T) {
	for answer, want := range map[string]error{
		"yes": nil, "no": ErrNotConfirmed, "none": ErrNoScreenLock,
		"failed": ErrCantAsk, "": ErrCantAsk, "YES": ErrCantAsk, "true": ErrCantAsk,
	} {
		a, s, ask := asking(t)
		id, done := ask(context.Background())
		a.ScreenLockAnswered(s, id, answer)
		if err := <-done; !errors.Is(err, want) {
			t.Errorf("%q = %v, want %v", answer, err, want)
		}
	}
}

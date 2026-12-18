package host

import (
	"context"
	"slices"
	"sync"
	"testing"
	"time"
)

// The capture opens the default output's loopback through WASAPI, says
// it reads, and returns as its context ends; the opt-in test,
// TestCaptureAppHearsItsAppAlone, measures what it hands over. A computer
// with no output, as a CI runner may be, says so, and the test stops there.
func TestCaptureSoundOpensTheLoopback(t *testing.T) {
	var mu sync.Mutex
	var frames int
	var problems []string
	take := func(pcm []int16, _ int) {
		mu.Lock()
		defer mu.Unlock()
		frames += len(pcm) / 2
	}
	problem := func(why string) {
		mu.Lock()
		defer mu.Unlock()
		problems = append(problems, why)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	start := time.Now()
	if err := CaptureSound(ctx, take, problem); err != nil {
		t.Fatal(err)
	}
	if d := time.Since(start); d > 3*time.Second {
		t.Errorf("the capture returned %s after it started, its context ending at 2 s", d)
	}
	mu.Lock()
	defer mu.Unlock()
	if slices.Contains(problems, noSoundOutput) {
		t.Skip(noSoundOutput)
	}
	if len(problems) == 0 || problems[0] != "" {
		t.Fatalf("the capture never said it reads: %q", problems)
	}
	t.Logf("read %d frames, nothing playing perhaps", frames)
}

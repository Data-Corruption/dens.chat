package denclient

import (
	"context"
	"encoding/json"
	"errors"
	"image"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"testing"
	"time"

	"github.com/Data-Corruption/dens.chat/internal/cache"
	"github.com/Data-Corruption/dens.chat/internal/denproto"
	"github.com/Data-Corruption/dens.chat/internal/media"
)

// A refusal writes a size as the page does, from the cases the page's
// tests read too.
func TestFormatSizeIsThePages(t *testing.T) {
	parallel(t)
	data, err := os.ReadFile(filepath.Join("testdata", "sizes.json"))
	if err != nil {
		t.Fatal(err)
	}
	var file struct {
		Cases [][2]any `json:"cases"`
	}
	if err := json.Unmarshal(data, &file); err != nil || len(file.Cases) == 0 {
		t.Fatalf("the cases: %v", err)
	}
	for _, c := range file.Cases {
		n, want := int64(c[0].(float64)), c[1].(string)
		if got := formatSize(n); got != want {
			t.Errorf("%d bytes: %q, not %q", n, got, want)
		}
	}
}

// How long a video lasts is rounded up to a tenth of a second, so one just
// past a limit reads as past it, and a limit down; and a video's refusals
// say what it is and what's taken, in seconds and sizes.
func TestSeconds(t *testing.T) {
	parallel(t)
	for _, c := range []struct {
		us   int64
		up   bool
		want string
	}{
		{10_000_000, true, "10 seconds"}, {10_040_000, true, "10.1 seconds"}, {10_040_000, false, "10 seconds"}, {4_318_664, false, "4.3 seconds"},
		{21_738_333, true, "21.8 seconds"}, {500_000, false, "0.5 seconds"}, {1_080_000, false, "1 second"}, {900_001, true, "1 second"},
	} {
		if got := seconds(c.us, c.up); got != c.want {
			t.Errorf("%d µs: %q, not %q", c.us, got, c.want)
		}
	}
	m := &Manager{}
	for err, want := range map[error]string{
		&media.VideoTooLong{US: 12_400_000, Max: 10_000_000}: "This video lasts 12.4 seconds, and an emoji's can last 10 seconds at most. Try a shorter clip.",
		// Its container said less, and its frames went on.
		&media.VideoTooLong{Max: 10_000_000}: "This video lasts longer than the 10 seconds an emoji's can. Try a shorter clip.",
		&media.VideoTooHeavy{FitsUS: 4_318_664, US: 9_050_000, Width: 1080, Height: 1920}: "At 1080 by 1920, a video can be an emoji for 4.3 seconds at most, " +
			"and this one lasts 9.1 seconds. Try a shorter clip.",
		&media.VideoTooHeavy{FitsUS: 1_080_000, Width: 3840, Height: 2160}: "At 3840 by 2160, a video can be an emoji for 1 second at most. Try a shorter clip.",
		// The work ran out as it decoded, past the end its container gave.
		&media.VideoTooHeavy{FitsUS: 6_000_000, US: 6_000_000, Width: 640, Height: 360}: "Dens can't make an emoji of this video in time. " +
			"Try a shorter or smaller clip.",
		&media.VideoTooLarge{Size: 40 << 20, Max: 32 << 20}: "This video is 40 MB, and Dens makes an emoji of one of 32 MB at most. Try a shorter clip.",
		media.ErrVideoKind: "Dens can't read this video's frames. Try one a phone recorded.",
		media.ErrNoVideo:   "This file has no video to make an emoji of.",
	} {
		var input *InputError
		if got := m.videoError(err); !errors.As(got, &input) || got.Error() != want {
			t.Errorf("%v: %q", err, got)
		}
	}
}

// An emoji is fitted to what its den takes: the owner's limit, or 512 KiB
// for a den that sends none, as every den before v1.20.0, or whose state
// hasn't come; and a badge to 512 KiB whatever the owner set. A profile's
// pictures aren't fitted.
func TestAnAnimatedPicturesLimit(t *testing.T) {
	parallel(t)
	c := &conn{}
	for _, l := range []*denproto.EmojiLimits{nil, {Emojis: 50}, {Emojis: 50, AnimatedSize: 1 << 20}, {Emojis: 50, AnimatedSize: 128 << 10}} {
		want := 512 << 10
		c.den = nil
		if l != nil {
			c.den = &denState{emojiLimits: l}
			if l.AnimatedSize > 0 {
				want = l.AnimatedSize
			}
		}
		if most, fitted := c.animatedLimit(animatedEmoji); most != want || !fitted {
			t.Errorf("an emoji in a den of %+v: %d %v", l, most, fitted)
		}
		if most, fitted := c.animatedLimit(animatedBadge); most != 512<<10 || !fitted {
			t.Errorf("a badge in a den of %+v: %d %v", l, most, fitted)
		}
	}
	for _, p := range []string{denproto.ProfileAvatar, denproto.ProfileBanner, "icon"} {
		if _, fitted := c.animatedLimit(p); fitted {
			t.Errorf("%s is fitted", p)
		}
	}

	// A badge is square, give or take a crop's rounding, which it's cut to.
	if r, err := fittedCrop(animatedBadge, image.Rect(4, 4, 105, 104)); err != nil || r != image.Rect(4, 4, 104, 104) {
		t.Errorf("a badge a pixel wider: %v %v", r, err)
	}
	if _, err := fittedCrop(animatedBadge, image.Rect(0, 0, 100, 90)); err == nil {
		t.Error("a badge that isn't square")
	}
	if r, err := fittedCrop(animatedEmoji, image.Rect(0, 0, 300, 90)); err != nil || r != image.Rect(0, 0, 300, 90) {
		t.Errorf("an emoji of any shape: %v %v", r, err)
	}
	if _, err := fittedCrop(animatedEmoji, image.Rectangle{}); err == nil {
		t.Error("an emoji of nothing")
	}
}

// A refusal for size says what the GIF came out as at its smallest, then
// what the den takes, each as the page writes a size, and no other size.
func TestAFitsRefusalSaysBothSizes(t *testing.T) {
	parallel(t)
	size := regexp.MustCompile(`[0-9][0-9.,]* (?:KB|MB)`)
	for _, picture := range []string{animatedEmoji, animatedBadge, "video"} {
		err := fitRefusal(picture, &media.FitError{Size: 151552, Max: 128 << 10})
		var input *InputError
		if got := size.FindAllString(err.Error(), -1); !errors.As(err, &input) || len(got) != 2 || got[0] != "148 KB" || got[1] != "128 KB" {
			t.Errorf("%s: %q", picture, err)
		}
	}
	err := tooLargeFile(animatedEmoji, 40<<20)
	if got := size.FindAllString(err.Error(), -1); len(got) != 2 || got[0] != "40 MB" || got[1] != "32 MB" {
		t.Errorf("a file too large: %q", err)
	}
}

// An animated picture is made one at a time, and a job that ends in a
// panic, as a module's answer once could bring one about, gives its turn
// up like any other: the next is made.
func TestAnAnimationsTurnIsGivenUpHoweverItEnds(t *testing.T) {
	parallel(t)
	m := &Manager{animating: make(chan struct{}, 1)}
	ctx := context.Background()
	func() {
		defer func() {
			if recover() == nil {
				t.Error("the job's panic didn't come through")
			}
		}()
		_, _ = m.animate(ctx, func() ([]byte, error) { panic("the module's answer") })
	}()
	if _, err := m.animate(ctx, func() ([]byte, error) { return nil, errors.New("refused") }); err == nil {
		t.Error("a job's error is lost")
	}
	done, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	if gif, err := m.animate(done, func() ([]byte, error) { return []byte("gif"), nil }); err != nil || string(gif) != "gif" {
		t.Errorf("the turn after a panic: %q, %v", gif, err)
	}
	// One waiting its turn stops as its request does.
	m.animating <- struct{}{}
	stopped, stop := context.WithCancel(ctx)
	stop()
	if _, err := m.animate(stopped, func() ([]byte, error) { return nil, nil }); !errors.Is(err, context.Canceled) {
		t.Errorf("a wait whose request ended: %v", err)
	}
}

// sizedSource is a den's file of a size it says, and whether it was closed.
type sizedSource struct {
	size   int64
	closed bool
}

func (s *sizedSource) ReadAt([]byte, int64) (int, error) { return 0, io.EOF }
func (s *sizedSource) Size() int64                       { return s.size }
func (s *sizedSource) Close() error                      { s.closed = true; return nil }

// A device fetches every emoji a den lists, unasked, so it takes none
// larger than the most an owner can let an emoji be, whatever the den
// sends: that one is closed, and left at the den.
func TestAnEmojisFileIsHeldToTheMostAnEmojiCanBe(t *testing.T) {
	parallel(t)
	most := &sizedSource{size: denproto.MaxAnimatedEmojiSize}
	if src, err := emojiSource(most); err != nil || src != cache.Source(most) || most.closed {
		t.Errorf("an emoji of the most one can be: %v, closed %v", err, most.closed)
	}
	over := &sizedSource{size: denproto.MaxAnimatedEmojiSize + 1}
	if src, err := emojiSource(over); !errors.Is(err, errEmojiTooLarge) || src != nil || !over.closed {
		t.Errorf("one a byte larger: %v, closed %v", err, over.closed)
	}
}

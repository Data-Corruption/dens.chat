package denclient

import (
	"encoding/json"
	"strings"
	"testing"
	"time"

	"github.com/Data-Corruption/dens.chat/internal/denproto"
)

// A den older than the owner's limit for an animated emoji's size sends
// emoji_limits with the count alone, as v1.17.0's capture has it and
// v1.19.0 sent it: the client keeps the limits as sent, gives the page no
// size to offer, and holds an animated emoji to the 512 KiB every den
// took. A den that sends a size within its bounds is kept with it, and one
// that sends a size outside them is refused, as for any limit.
func TestAnOlderDenSetsNoAnimatedEmojiSize(t *testing.T) {
	parallel(t)
	o := readOlderDen(t)
	denID, me := o.Ready.Den.ID, o.Ready.Me
	if l := o.Ready.Den.EmojiLimits; l == nil || l.AnimatedSize != 0 {
		t.Fatalf("the capture's emoji limits are %+v", l)
	}
	s := newState()
	if err := s.load(denID, o.Ready, nil, nil, nil, time.Now()); err != nil {
		t.Fatalf("an older den's snapshot: %v", err)
	}
	v := s.view(Status{}, me)
	if v.EmojiLimits == nil || v.EmojiLimits.Emojis != 50 || v.EmojiLimits.AnimatedSize != 0 {
		t.Fatalf("an older den's emoji limits in the view: %+v", v.EmojiLimits)
	}
	if got := denproto.AnimatedEmojiSize(v.EmojiLimits); got != 512<<10 {
		t.Errorf("an older den's animated emoji takes %d", got)
	}
	b, err := json.Marshal(v)
	if err != nil || !strings.Contains(string(b), `"emoji_limits":{"emojis":50}`) {
		t.Errorf("the page reads the limits as %v, in %.200s", err, b)
	}

	for size, clean := range map[int]bool{
		denproto.MinAnimatedEmojiSize: true, 1 << 20: true, denproto.MaxAnimatedEmojiSize: true,
		1: false, denproto.MinAnimatedEmojiSize - 1: false, denproto.MaxAnimatedEmojiSize + 1: false, -1: false,
	} {
		r := o.Ready
		r.Den.EmojiLimits = &denproto.EmojiLimits{Emojis: 50, AnimatedSize: size}
		s := newState()
		err := s.load(denID, r, nil, nil, nil, time.Now())
		if (err == nil) != clean {
			t.Errorf("a den whose animated emoji takes %d: %v", size, err)
			continue
		}
		if !clean {
			continue
		}
		v := s.view(Status{}, me)
		if denproto.AnimatedEmojiSize(v.EmojiLimits) != size {
			t.Errorf("a den that set %d gives the page %+v", size, v.EmojiLimits)
		}
	}
}

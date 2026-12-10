package denproto

import (
	"encoding/json"
	"strings"
	"testing"
)

func TestEmojiLimits(t *testing.T) {
	for _, l := range []EmojiLimits{DefaultEmojiLimits, {Emojis: 0}, {Emojis: MaxEmojis},
		{Emojis: 50, AnimatedSize: MinAnimatedEmojiSize}, {Emojis: 0, AnimatedSize: MaxAnimatedEmojiSize}} {
		if err := CheckEmojiLimits(l); err != nil {
			t.Errorf("%+v: %v", l, err)
		}
	}
	for _, l := range []EmojiLimits{{Emojis: -1}, {Emojis: MaxEmojis + 1}, {Emojis: 50, AnimatedSize: -1}, {Emojis: 50, AnimatedSize: 1},
		{Emojis: 50, AnimatedSize: MinAnimatedEmojiSize - 1}, {Emojis: 50, AnimatedSize: MaxAnimatedEmojiSize + 1}} {
		if CheckEmojiLimits(l) == nil {
			t.Errorf("%+v passed", l)
		}
	}
}

// v1190EmojiLimits is emoji_limits as v1.19.0 has it, before an animated
// emoji's size was the owner's to set.
type v1190EmojiLimits struct {
	Emojis int `json:"emojis"`
}

// The animated size is an added field. A den older than it sends none,
// which reads as the size every den held to before, and so does a den
// with no limits at all; a client older than it reads a den's limits
// without it, and its update, which names none, checks. A den never sends
// the field at 0, so a page tells a den that has the limit from one that
// doesn't.
func TestAnimatedEmojiSizeAcrossVersions(t *testing.T) {
	var older EmojiLimits
	if err := json.Unmarshal([]byte(`{"emojis":50}`), &older); err != nil || CheckEmojiLimits(older) != nil {
		t.Fatalf("an older den's limits: %+v, %v, %v", older, err, CheckEmojiLimits(older))
	}
	if older.AnimatedSize != 0 || AnimatedEmojiSize(&older) != DefaultAnimatedEmojiSize || AnimatedEmojiSize(nil) != DefaultAnimatedEmojiSize {
		t.Errorf("an older den's animated emoji takes %d, and one of a den with no limits %d; want %d",
			AnimatedEmojiSize(&older), AnimatedEmojiSize(nil), DefaultAnimatedEmojiSize)
	}
	if DefaultAnimatedEmojiSize != 512<<10 {
		t.Errorf("the size a den holds to with no limit of its own is %d, not the 512 KiB every release held to", DefaultAnimatedEmojiSize)
	}
	if b, err := json.Marshal(older); err != nil || string(b) != `{"emojis":50}` {
		t.Errorf("limits with no animated size go as %s, %v", b, err)
	}

	set := EmojiLimits{Emojis: 50, AnimatedSize: 1 << 20}
	b, err := json.Marshal(set)
	if err != nil || string(b) != `{"emojis":50,"animated_size":1048576}` {
		t.Fatalf("a den's limits go as %s, %v", b, err)
	}
	if AnimatedEmojiSize(&set) != 1<<20 {
		t.Errorf("an animated emoji takes %d where the owner set %d", AnimatedEmojiSize(&set), 1<<20)
	}
	var read v1190EmojiLimits
	if err := json.Unmarshal(b, &read); err != nil || read.Emojis != 50 {
		t.Errorf("v1.19.0 reads %s as %+v, %v", b, read, err)
	}
	// v1.19.0's update, as this version reads it.
	sent, err := json.Marshal(v1190EmojiLimits{Emojis: 60})
	if err != nil {
		t.Fatal(err)
	}
	var update EmojiLimits
	if err := json.Unmarshal(sent, &update); err != nil || CheckEmojiLimits(update) != nil || update.AnimatedSize != 0 {
		t.Errorf("v1.19.0's update reads as %+v, %v, %v", update, err, CheckEmojiLimits(update))
	}
	if DefaultEmojiLimits.AnimatedSize != DefaultAnimatedEmojiSize || CheckEmojiLimits(DefaultEmojiLimits) != nil {
		t.Errorf("a new den's limits are %+v", DefaultEmojiLimits)
	}
}

// A name is lowercased on entry, as a username is, and is 2 to 32 of a-z,
// 0-9 and _.
func TestNormalizeEmojiName(t *testing.T) {
	for in, want := range map[string]string{
		"party":                 "party",
		"  Party_Parrot ":       "party_parrot",
		"a1":                    "a1",
		strings.Repeat("x", 32): strings.Repeat("x", 32),
	} {
		if got, err := NormalizeEmojiName(in); err != nil || got != want {
			t.Errorf("%q: %q, %v; want %q", in, got, err, want)
		}
	}
	for _, in := range []string{"", "a", strings.Repeat("x", 33), "party-parrot", ":party:", "party parrot", "pärty", "😀😀"} {
		if got, err := NormalizeEmojiName(in); err == nil {
			t.Errorf("%q passed as %q", in, got)
		}
	}
}

func TestCheckEmoji(t *testing.T) {
	good := Emoji{ID: "7", Name: "party", Image: Image{ID: "12", Width: 128, Height: 64, Animated: true}, AddedBy: "3", AddedAt: 1}
	if err := CheckEmoji(good); err != nil {
		t.Fatal(err)
	}
	for name, change := range map[string]func(*Emoji){
		"no ID":             func(e *Emoji) { e.ID = "" },
		"no image":          func(e *Emoji) { e.Image.ID = "x" },
		"nobody added it":   func(e *Emoji) { e.AddedBy = "" },
		"no name":           func(e *Emoji) { e.Name = "" },
		"a name in capital": func(e *Emoji) { e.Name = "Party" },
		"a name with a dot": func(e *Emoji) { e.Name = "par.ty" },
		"no width":          func(e *Emoji) { e.Image.Width = 0 },
		"too wide":          func(e *Emoji) { e.Image.Width = MaxEmojiSide + 1 },
		"too high":          func(e *Emoji) { e.Image.Height = MaxEmojiSide + 1 },
		"no time":           func(e *Emoji) { e.AddedAt = 0 },
	} {
		e := good
		change(&e)
		if CheckEmoji(e) == nil {
			t.Errorf("%s: passed", name)
		}
	}
}

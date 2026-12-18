package host

import (
	"slices"
	"strings"
	"testing"
	"unicode/utf8"
)

// An app's name is another program's word: it's listed and picked without
// control characters, its space runs each one space, at most 64
// characters long, and an app with nothing left isn't listed at all. A
// name that went through once comes out the same again, so a pick by it
// finds its app.
func TestSoundAppName(t *testing.T) {
	long := strings.Repeat("é", 70)
	cases := []struct{ raw, want string }{
		{"Firefox", "Firefox"},
		{"  Half-Life  2 \t", "Half-Life 2"},
		{"a\x00b\x1b[31mc\u0085d\u202e", "ab[31mc d\u202e"},
		{"line\none\r\ntwo", "line one two"},
		{"", ""},
		{" \t\n", ""},
		{"\x00\x01", ""},
		{"bad\xffutf8", "badutf8"},
		{long, strings.Repeat("é", 64)},
		{strings.Repeat("a", 63) + " b", strings.Repeat("a", 63)},
		{strings.Repeat("a", 62) + " b", strings.Repeat("a", 62) + " b"},
		{"<img src=x onerror=alert(1)>", "<img src=x onerror=alert(1)>"},
		{"chrome.exe", "chrome.exe"},
	}
	for _, c := range cases {
		got := SoundAppName(c.raw)
		if got != c.want {
			t.Errorf("SoundAppName(%q) = %q, want %q", c.raw, got, c.want)
		}
		if again := SoundAppName(got); again != got {
			t.Errorf("SoundAppName(%q) = %q the second time", got, again)
		}
		if n := utf8.RuneCountInString(got); n > soundAppRunes || !utf8.ValidString(got) {
			t.Errorf("SoundAppName(%q) is %d characters, valid %v", c.raw, n, utf8.ValidString(got))
		}
	}
}

// A list names each app once, in order whatever case its name is in, and
// at most MostSoundApps of them, so no list outgrows the line it's sent
// on.
func TestSoundAppNames(t *testing.T) {
	got := SoundAppNames([]string{"music", "Game", "", "game", "Game", " Music ", "\x00", "Zed", "alpha"})
	want := []string{"alpha", "Game", "game", "Music", "music", "Zed"}
	if !slices.Equal(got, want) {
		t.Errorf("the list is %q, want %q", got, want)
	}
	var many []string
	for i := range 3 * MostSoundApps {
		many = append(many, strings.Repeat("x", i+1))
	}
	if got := SoundAppNames(many); len(got) != MostSoundApps {
		t.Errorf("a list of %d apps, at most %d", len(got), MostSoundApps)
	}
	if got := SoundAppNames(nil); got == nil || len(got) != 0 {
		t.Errorf("no apps is %#v, want an empty list", got)
	}
}

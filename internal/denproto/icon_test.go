package denproto

import "testing"

// TestCheckIcon checks what an icon is: a still PNG, JPEG or WebP, square,
// 64 to 512 pixels a side, of 1 byte to 2 MiB.
func TestCheckIcon(t *testing.T) {
	for _, c := range []struct {
		what          string
		mediaType     string
		width, height int
		size          int64
		animated      bool
		ok            bool
	}{
		{"a PNG", "image/png", 256, 256, 9000, false, true},
		{"a JPEG", "image/jpeg", 256, 256, 9000, false, true},
		{"a WebP", "image/webp", 256, 256, 9000, false, true},
		{"the smallest", "image/png", MinIconSide, MinIconSide, 1, false, true},
		{"the largest", "image/png", MaxIconSide, MaxIconSide, MaxIconSize, false, true},
		{"a GIF", "image/gif", 256, 256, 9000, false, false},
		{"an SVG", "image/svg+xml", 256, 256, 9000, false, false},
		{"no type", "", 256, 256, 9000, false, false},
		{"an animated PNG", "image/png", 256, 256, 9000, true, false},
		{"an animated WebP", "image/webp", 256, 256, 9000, true, false},
		{"a wide one", "image/png", 256, 255, 9000, false, false},
		{"a tall one", "image/png", 255, 256, 9000, false, false},
		{"a small one", "image/png", MinIconSide - 1, MinIconSide - 1, 9000, false, false},
		{"a large one", "image/png", MaxIconSide + 1, MaxIconSide + 1, 9000, false, false},
		{"no sides", "image/png", 0, 0, 9000, false, false},
		{"negative sides", "image/png", -64, -64, 9000, false, false},
		{"a heavy one", "image/png", 256, 256, MaxIconSize + 1, false, false},
		{"an empty one", "image/png", 256, 256, 0, false, false},
	} {
		if err := CheckIcon(c.mediaType, c.width, c.height, c.size, c.animated); (err == nil) != c.ok {
			t.Errorf("%s: %v", c.what, err)
		}
	}
}

// TestIconID checks that a den's icon is named only by an ID as a den
// writes one, in a den that says it keeps an icon: a client puts it in an
// address.
func TestIconID(t *testing.T) {
	for icon, want := range map[string]string{
		"7":                    "7",
		"9223372036854775807":  "9223372036854775807",
		"":                     "",
		"+7":                   "",
		"-7":                   "",
		"07":                   "",
		"0":                    "",
		" 7":                   "",
		"7 ":                   "",
		"7.0":                  "",
		"0x7":                  "",
		"seven":                "",
		"7/thumb":              "",
		"../uploads":           "",
		"7?channel=1":          "",
		"９":                    "",
		"9223372036854775808":  "",
		"12345678901234567890": "",
	} {
		if got := IconID(Den{Icons: true, Icon: icon}); got != want {
			t.Errorf("the icon %q is taken as %q, not %q", icon, got, want)
		}
	}
	if got := IconID(Den{Icon: "7"}); got != "" {
		t.Errorf("a den that keeps no icon names %q", got)
	}
}

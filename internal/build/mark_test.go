package build

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// The mark's copies outside the binary, the site's icon and the Flatpak's,
// are the mark, and where a file draws the D itself, Android's two icons and
// the site's logo, it draws the mark's.
func TestMarkCopiesAreTheMark(t *testing.T) {
	read := func(path string) string {
		t.Helper()
		data, err := os.ReadFile(filepath.Join("..", "..", path))
		if err != nil {
			t.Fatal(err)
		}
		return string(data)
	}
	for _, path := range []string{"docs/static/favicon.svg", "scripts/flatpak/chat.dens.Dens.svg"} {
		// A checkout may end the file's line as its system does.
		if strings.TrimRight(read(path), "\r\n") != Mark {
			t.Errorf("%s isn't the mark", path)
		}
	}
	for _, path := range []string{
		"android/res/drawable/icon.xml",
		"android/res/drawable/notification.xml",
		"docs/layouts/_partials/landing/logo.html",
	} {
		if !strings.Contains(read(path), `"`+MarkD+`"`) {
			t.Errorf("%s doesn't draw the mark's D", path)
		}
	}
	if !strings.Contains(Mark, `d="`+MarkD+`"`) {
		t.Error("the mark doesn't draw its D")
	}
}

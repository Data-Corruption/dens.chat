package denclient

import (
	"context"
	"encoding/json"
	"testing"
	"time"

	"github.com/Data-Corruption/dens.chat/internal/denproto"
)

// A den's icon is a file's ID as the den writes one, from a den that says
// it keeps icons: anything else is no icon, in its snapshot and in its
// den.updated, and reaches neither a path asked of the den nor the page.
func TestAnIconsIDIsChecked(t *testing.T) {
	parallel(t)
	o := readOlderDen(t)
	cases := []struct {
		icons      bool
		icon, want string
	}{
		{true, "7", "7"}, {true, "", ""}, {true, "+7", ""}, {true, "07", ""}, {true, "-7", ""}, {true, "0", ""}, {true, " 7", ""},
		{true, "7/thumb", ""}, {true, "../uploads/7", ""}, {true, "7?x=1", ""}, {true, "abc", ""},
		{true, "99999999999999999999", ""}, {false, "7", ""}, {true, "12", "12"},
	}
	for _, tc := range cases {
		r := o.Ready
		r.Den.Icons, r.Den.Icon = tc.icons, tc.icon
		s := newState()
		if err := s.load(r.Den.ID, r, nil, nil, nil, time.Now()); err != nil {
			t.Fatalf("a snapshot whose den names the icon %q: %v", tc.icon, err)
		}
		if s.icons != tc.icons || s.icon != tc.want {
			t.Errorf("a snapshot's icon %q, icons %t: kept as %q, icons %t", tc.icon, tc.icons, s.icon, s.icons)
		}
	}

	c, _, _ := olderConn(t, o)
	ctx := context.Background()
	for i, tc := range cases {
		d := o.Ready.Den
		d.Icons, d.Icon = tc.icons, tc.icon
		e, err := denproto.NewEvent(denproto.EventDenUpdated, uint64(40+i), d)
		if err != nil {
			t.Fatal(err)
		}
		out, ok, err := c.apply(ctx, e)
		if !ok || err != nil {
			t.Fatalf("a den.updated naming the icon %q: %t, %v", tc.icon, ok, err)
		}
		if c.den.icons != tc.icons || c.den.icon != tc.want {
			t.Errorf("a den.updated's icon %q, icons %t: kept as %q, icons %t", tc.icon, tc.icons, c.den.icon, c.den.icons)
		}
		// The page hears whether the den keeps icons; the file is the
		// status's to name, once checked.
		var page map[string]json.RawMessage
		if err := json.Unmarshal(out.D, &page); err != nil {
			t.Fatal(err)
		}
		if _, has := page["icon"]; has || (string(page["icons"]) == "true") != tc.icons {
			t.Errorf("the page's den.updated for the icon %q: %s", tc.icon, out.D)
		}
		if got := c.isIcon(tc.icon); got != (tc.want != "") {
			t.Errorf("the den's icon %q is a file to open as one: %t", tc.icon, got)
		}
		// No copy of it checked: the den is away, and the cache holds none.
		if again := c.checkIcon(ctx); again || c.status().Icon != "" {
			t.Errorf("an icon %q this device holds no copy of: named %q, asked again %t", tc.icon, c.status().Icon, again)
		}
	}
}

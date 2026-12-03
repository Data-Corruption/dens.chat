package den

import (
	"bytes"
	"context"
	"encoding/json"
	"image"
	"image/png"
	"math/rand/v2"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/Data-Corruption/dens.chat/internal/denproto"
)

// denUpdated reads the next den.updated a subscription holds, as its JSON
// and decoded.
func denUpdated(t *testing.T, sub *Sub) (string, denproto.Den) {
	t.Helper()
	raw := nextEvent[json.RawMessage](t, sub, denproto.EventDenUpdated)
	var info denproto.Den
	if err := json.Unmarshal(raw, &info); err != nil {
		t.Fatal(err)
	}
	return string(raw), info
}

// TestTheOwnerSetsTheIcon checks that the owner alone sets the den's icon
// from one of their uploads, replaces it and clears it; that every member
// hears of each in a den.updated naming the file, finds it in their
// snapshot and opens it, a plain member included; that the icon outlives
// an upload's hour and the den's restart, and stays out of an invite's
// preview; that a replaced or cleared icon's file goes; and that the audit
// log says who changed it.
func TestTheOwnerSetsTheIcon(t *testing.T) {
	f, owner, member := chatFixture(t)
	ctx := context.Background()
	carol := f.moderator(owner, "carol")
	sub, _, _, _ := f.d.Hub.Subscribe(member.MemberID, false, "", 0)
	defer func() { f.d.Hub.Unsubscribe(sub) }()

	if info, _ := f.d.Info(); !info.Icons || info.Icon != "" {
		t.Fatalf("a new den says of its icon %v, %q", info.Icons, info.Icon)
	}
	first := testPNG(t, 256, 256)
	for _, s := range []*Session{member, carol} {
		_, err := f.d.SetIcon(ctx, s, denproto.IconRequest{FileID: f.mustUpload(s, "icon.png", first).ID})
		wantCode(t, err, denproto.CodeForbidden)
		wantCode(t, f.d.ClearIcon(ctx, s), denproto.CodeForbidden)
	}
	// With no icon, clearing changes nothing, and tells no one.
	if err := f.d.ClearIcon(ctx, owner); err != nil {
		t.Fatal(err)
	}
	if got := drain(sub); slices.Contains(got, denproto.EventDenUpdated) {
		t.Errorf("clearing no icon told members %v", got)
	}

	up := f.mustUpload(owner, "icon.png", first)
	info, err := f.d.SetIcon(ctx, owner, denproto.IconRequest{FileID: up.ID})
	if err != nil || !info.Icons || info.Icon != up.ID {
		t.Fatalf("the icon set: %+v, %v", info, err)
	}
	if raw, heard := denUpdated(t, sub); heard.Icon != up.ID || !heard.Icons || !strings.Contains(raw, `"icon":"`+up.ID+`"`) {
		t.Errorf("members heard %s", raw)
	}
	if got, _ := f.d.Info(); got.Icon != up.ID {
		t.Errorf("the den says its icon is %q", got.Icon)
	}
	snap, err := f.d.snapshot(ctx, member.MemberID, false, 0, nil)
	if err != nil || snap.Den.Icon != up.ID || !snap.Den.Icons {
		t.Errorf("a member's snapshot says of the icon %v, %q, %v", snap.Den.Icons, snap.Den.Icon, err)
	}
	// Every member's page draws it, so a plain member opens it.
	if got, err := f.read(member, up.ID, false); err != nil || !bytes.Equal(got, first) {
		t.Errorf("a member read the icon: %d bytes, %v", len(got), err)
	}
	// The den took the upload: it isn't one waiting to be used any more.
	_, err = f.d.SetIcon(ctx, owner, denproto.IconRequest{FileID: up.ID})
	wantCode(t, err, denproto.CodeInvalidField)
	f.clock = f.clock.Add(uploadExpiry + time.Minute)
	f.d.sweepUploads()
	if _, err := f.read(member, up.ID, false); err != nil {
		t.Errorf("the icon after an upload's hour: %v", err)
	}

	// An invite's holder isn't a member yet, and learns of no file.
	if preview, err := f.d.Preview(ctx, f.invite(owner, 1).Code); err != nil || preview.Icon != "" {
		t.Errorf("a preview names the icon %q, %v", preview.Icon, err)
	}

	second := testJPEG(t, 64, 64)
	up2 := f.mustUpload(owner, "icon.jpg", second)
	before, _ := f.stored()
	if info, err = f.d.SetIcon(ctx, owner, denproto.IconRequest{FileID: up2.ID}); err != nil || info.Icon != up2.ID {
		t.Fatalf("the icon replaced: %+v, %v", info, err)
	}
	if raw, heard := denUpdated(t, sub); heard.Icon != up2.ID {
		t.Errorf("members heard %s", raw)
	}
	if _, err := f.read(owner, up.ID, false); !denproto.IsCode(err, denproto.CodeNotFound) {
		t.Errorf("the icon replaced still opens: %v", err)
	}
	if after, _ := f.stored(); len(after) >= len(before) {
		t.Errorf("replacing the icon left %d stored files of %d", len(after), len(before))
	}
	var n int
	if err := f.db.QueryRow(`SELECT count(*) FROM den_named_files WHERE kind = 'icon'`).Scan(&n); err != nil || n != 1 {
		t.Errorf("the den keeps %d icons, %v", n, err)
	}

	f.d.Hub.Unsubscribe(sub)
	f.open()
	sub, _, _, _ = f.d.Hub.Subscribe(member.MemberID, false, "", 0)
	if got, _ := f.d.Info(); !got.Icons || got.Icon != up2.ID {
		t.Fatalf("the den opened again says of its icon %v, %q", got.Icons, got.Icon)
	}
	if got, err := f.read(member, up2.ID, false); err != nil || !bytes.Equal(got, second) {
		t.Errorf("a member read the icon after a restart: %d bytes, %v", len(got), err)
	}

	before, _ = f.stored()
	if err := f.d.ClearIcon(ctx, owner); err != nil {
		t.Fatal(err)
	}
	if raw, heard := denUpdated(t, sub); heard.Icon != "" || !heard.Icons || strings.Contains(raw, `"icon"`) {
		t.Errorf("members heard %s", raw)
	}
	if got, _ := f.d.Info(); got.Icon != "" {
		t.Errorf("the den says its icon is %q", got.Icon)
	}
	if _, err := f.read(owner, up2.ID, false); !denproto.IsCode(err, denproto.CodeNotFound) {
		t.Errorf("the icon cleared still opens: %v", err)
	}
	if after, _ := f.stored(); len(after) >= len(before) {
		t.Errorf("clearing the icon left %d stored files of %d", len(after), len(before))
	}
	f.open()
	if got, _ := f.d.Info(); got.Icon != "" {
		t.Errorf("the den opened again says its icon is %q", got.Icon)
	}

	// Set, replaced and cleared: three changes to the den, none with a
	// value.
	log, err := f.d.AuditLog(ctx, owner, "")
	if err != nil {
		t.Fatal(err)
	}
	changed := 0
	for _, l := range log.Lines {
		if err := denproto.CheckAuditLine(l); err != nil {
			t.Errorf("the line %+v: %v", l, err)
		}
		if l.Kind != denproto.AuditDenUpdated {
			continue
		}
		if l.By != denproto.FormatID(owner.MemberID) || !slices.Equal(l.Changes, []denproto.AuditChange{{Field: "icon"}}) {
			t.Errorf("the log's line for the icon is %+v", l)
		}
		changed++
	}
	if changed != 3 {
		t.Errorf("the log holds %d changes to the icon, not 3", changed)
	}
}

// TestTheDensIconChecks checks what the den takes as its icon: a still PNG,
// JPEG or WebP, square, 64 to 512 pixels a side and at most 2 MiB, an
// upload of the owner's own waiting to be used.
func TestTheDensIconChecks(t *testing.T) {
	f, owner, member := chatFixture(t)
	ctx := context.Background()
	set := func(id string) error {
		_, err := f.d.SetIcon(ctx, owner, denproto.IconRequest{FileID: id})
		return err
	}

	// Sixteen bits a channel of noise: a square within an icon's sides that
	// no PNG of eight could weigh.
	heavy := image.NewNRGBA64(image.Rect(0, 0, 512, 512))
	for i := range heavy.Pix {
		heavy.Pix[i] = byte(rand.IntN(256))
	}
	var heavyPNG bytes.Buffer
	if err := png.Encode(&heavyPNG, heavy); err != nil {
		t.Fatal(err)
	}
	if heavyPNG.Len() <= denproto.MaxIconSize {
		t.Fatalf("the heavy PNG is %d bytes", heavyPNG.Len())
	}

	for name, data := range map[string][]byte{
		"animated.gif":  testGIF(t, 128, 128, 4, false),
		"still.gif":     testGIF(t, 128, 128, 1, false),
		"animated.png":  animatedPNG(testPNG(t, 128, 128)),
		"wide.png":      testPNG(t, 128, 96),
		"high.jpg":      testJPEG(t, 100, 200),
		"small.png":     testPNG(t, 63, 63),
		"large.png":     testPNG(t, 513, 513),
		"heavy.png":     heavyPNG.Bytes(),
		"not_image.wav": testWAV(),
	} {
		up, err := f.upload(owner, name, data)
		if err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		if err := set(up.ID); !denproto.IsCode(err, denproto.CodeInvalidField) {
			t.Errorf("%s as the icon: %v", name, err)
		}
	}
	if info, _ := f.d.Info(); info.Icon != "" {
		t.Fatalf("a refused upload became the icon %q", info.Icon)
	}

	// Someone else's upload, an emoji's image, no upload, and no ID at all.
	theirs := f.mustUpload(member, "icon.png", testPNG(t, 128, 128))
	emoji := f.mustAddEmoji(owner, "square", testPNG(t, 64, 64))
	for what, id := range map[string]string{"another member's upload": theirs.ID, "an emoji's image": emoji.Image.ID, "no upload": "999", "no ID": "icon"} {
		if err := set(id); !denproto.IsCode(err, denproto.CodeInvalidField) {
			t.Errorf("%s as the icon: %v", what, err)
		}
	}
	// An upload past its hour is one the sweep takes.
	late := f.mustUpload(owner, "late.png", testPNG(t, 128, 128))
	f.clock = f.clock.Add(uploadExpiry + time.Second)
	if err := set(late.ID); !denproto.IsCode(err, denproto.CodeInvalidField) {
		t.Errorf("an expired upload as the icon: %v", err)
	}

	for name, data := range map[string][]byte{"least.png": testPNG(t, 64, 64), "most.jpg": testJPEG(t, 512, 512)} {
		up := f.mustUpload(owner, name, data)
		if err := set(up.ID); err != nil {
			t.Errorf("%s as the icon: %v", name, err)
		}
		if info, _ := f.d.Info(); info.Icon != up.ID {
			t.Errorf("after %s the icon is %q", name, info.Icon)
		}
	}
	// The emoji is as it was: an icon replaced takes only its own file.
	if _, err := f.read(member, emoji.Image.ID, false); err != nil {
		t.Errorf("the emoji's image: %v", err)
	}
}

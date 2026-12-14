package denclient_test

import (
	"bytes"
	"context"
	"errors"
	"image"
	"image/png"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/Data-Corruption/dens.chat/internal/denclient"
	"github.com/Data-Corruption/dens.chat/internal/denproto"
	"github.com/Data-Corruption/dens.chat/internal/media"
)

// emojiPNG is a still emoji, as the page draws one.
func emojiPNG(t *testing.T, w, h int) []byte {
	t.Helper()
	img := image.NewNRGBA(image.Rect(0, 0, w, h))
	for i := range img.Pix {
		img.Pix[i] = byte(i * 7)
	}
	var b bytes.Buffer
	if err := png.Encode(&b, img); err != nil {
		t.Fatal(err)
	}
	return b.Bytes()
}

// addEmoji adds a still emoji to a den, as staff's page does.
func addEmoji(t *testing.T, m *denclient.Manager, denID, name string, data []byte) denproto.Emoji {
	t.Helper()
	up := upload(t, m, denID, name+".png", data)
	e, err := m.AddEmoji(context.Background(), denID, name, up.ID)
	if err != nil {
		t.Fatal(err)
	}
	return e
}

// emojiNames lists the den's emoji in a view, by name.
func emojiNames(v denclient.View) []string {
	var names []string
	for _, e := range v.Emoji {
		names = append(names, e.Name)
	}
	return names
}

// An animated GIF or WebP becomes an emoji as a GIF this service makes, at
// most 128 pixels on its longer side, its shape kept, never enlarged, and
// smaller until it's within the 512 KiB the den takes.
func TestAnimatedEmoji(t *testing.T) {
	parallel(t)
	_, owner, _, denID, _ := chatDen(t)
	ctx := context.Background()
	send := func(crop image.Rectangle, data []byte) (denclient.Uploaded, error) {
		return owner.UploadAnimated(ctx, denID, "emoji", crop, "dance.gif", int64(len(data)), bytes.NewReader(data), "")
	}
	for _, c := range []struct {
		crop          image.Rectangle
		width, height int
	}{
		{image.Rect(0, 0, 400, 200), 128, 64},
		{image.Rect(0, 0, 90, 300), 38, 128},
		// A small part, where the bar starts and leaves, isn't enlarged.
		{image.Rect(0, 100, 40, 120), 40, 20},
	} {
		up, err := send(c.crop, animatedGIF(t, 400, 300, 3))
		if err != nil || up.Type != "image/gif" || up.Width != c.width || up.Height != c.height || !up.Animated {
			t.Fatalf("%v: %+v %v", c.crop, up, err)
		}
		if _, err := owner.AddEmoji(ctx, denID, "dance_"+denproto.FormatID(int64(c.width)), up.ID); err != nil {
			t.Fatalf("%v: %v", c.crop, err)
		}
	}
	// 548 KiB at 128 pixels, and 413 at 112.
	up, err := send(image.Rect(0, 0, 128, 128), noisyGIF(t, 128, 128, 24))
	if err != nil || up.Width != 112 || up.Height != 112 || up.Size > 512<<10 {
		t.Errorf("an emoji past its 512 KB at 128 pixels: %+v %v", up, err)
	}
	var input *denclient.InputError
	if _, err := send(image.Rect(0, 0, 0, 0), animatedGIF(t, 40, 40, 2)); !errors.As(err, &input) {
		t.Errorf("an emoji of nothing: %v", err)
	}
}

// An emoji is fitted to the size its den's owner sets. A badge holds to
// 512 KiB whatever the owner set, and is square. A phone's video becomes an
// emoji, and a WebM is refused by its kind.
func TestAnEmojiIsFittedToItsDen(t *testing.T) {
	parallel(t)
	_, owner, _, denID, _ := chatDen(t)
	ctx := context.Background()
	limit := func(size int) {
		t.Helper()
		l := denproto.EmojiLimits{Emojis: 50, AnimatedSize: size}
		if err := owner.UpdateDen(ctx, denID, denproto.DenUpdateRequest{EmojiLimits: &l}); err != nil {
			t.Fatal(err)
		}
		viewOf(t, owner, denID, "the den's limit", func(v denclient.View) bool { return v.EmojiLimits != nil && v.EmojiLimits.AnimatedSize == size })
	}
	send := func(picture string, crop image.Rectangle, data []byte) (denclient.Uploaded, error) {
		return owner.UploadAnimated(ctx, denID, picture, crop, picture+".gif", int64(len(data)), bytes.NewReader(data), "")
	}
	add := func(name string, up denclient.Uploaded) {
		t.Helper()
		if _, err := owner.AddEmoji(ctx, denID, name, up.ID); err != nil {
			t.Fatalf("the den takes :%s:: %v", name, err)
		}
	}
	square := image.Rect(0, 0, 128, 128)
	// 548 KiB at 128 pixels and 413 at 112; 182 at 128, 137 at 112 and 102
	// at 96.
	busy, lighter := noisyGIF(t, 128, 128, 24), noisyGIF(t, 128, 128, 8)

	limit(128 << 10)
	up, err := send("emoji", square, lighter)
	if err != nil || up.Width != 96 || up.Size > 128<<10 {
		t.Fatalf("at 128 KB: %+v %v", up, err)
	}
	add("lighter", up)
	up, err = send("badge", square, lighter)
	if err != nil || up.Width != 128 || up.Height != 128 || up.Size <= 128<<10 {
		t.Errorf("a badge in a den of 128 KB: %+v %v", up, err)
	}
	if _, err := send("badge", image.Rect(0, 0, 128, 100), lighter); err == nil || !strings.Contains(err.Error(), "square") {
		t.Errorf("a badge that isn't square: %v", err)
	}

	limit(1 << 20)
	up, err = send("emoji", square, busy)
	if err != nil || up.Width != 128 || up.Size <= 512<<10 || up.Size > 1<<20 {
		t.Fatalf("at 1 MB: %+v %v", up, err)
	}
	add("busy", up)

	clip, err := os.ReadFile(filepath.Join("..", "media", "ffmpeg", "testdata", "late-sound.mp4"))
	if err != nil {
		t.Fatal(err)
	}
	up, err = send("emoji", image.Rectangle{}, clip)
	if err != nil || up.Type != "image/gif" || !up.Animated || up.Width != 128 || up.Height != 96 {
		t.Fatalf("a video: %+v %v", up, err)
	}
	add("clip", up)
	if _, err := send("emoji", image.Rect(0, 0, 80, 60), clip); err == nil {
		t.Error("a video with a part framed")
	}
	webm, err := os.ReadFile(filepath.Join("..", "media", "ffmpeg", "testdata", "vp9.webm"))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := send("emoji", image.Rectangle{}, webm); err == nil || !strings.Contains(err.Error(), "WebM") ||
		!strings.Contains(err.Error(), "MP4, MOV or MKV") {
		t.Errorf("a WebM: %v", err)
	}
}

// TestTheDensEmojiComeAheadOfTheirUse checks that a member's service
// fetches the den's emoji into the cache as their list arrives and
// changes, so a page showing one fetches nothing from the den; that an
// emoji the cache let go of brings every one it lacks; and that a deleted
// emoji's image leaves the cache, while the member is there and while
// they're away.
func TestTheDensEmojiComeAheadOfTheirUse(t *testing.T) {
	parallel(t)
	h, owner, _, denID, _ := chatDen(t)
	ctx := context.Background()
	s := newCachedStore(t)
	member, stop := cachedMember(t, h, owner, denID, s)
	defer func() { stop() }()
	den, err := denproto.ParseBytes(denID, denproto.IDSize)
	if err != nil {
		t.Fatal(err)
	}
	whole := func(e denproto.Emoji, thumb bool) bool {
		id, _ := denproto.ParseID(e.Image.ID)
		ok, err := s.cache.Whole(den, id, thumb)
		if err != nil {
			t.Fatal(err)
		}
		return ok
	}

	wave := addEmoji(t, owner, denID, "wave", emojiPNG(t, 96, 96))
	anim := animatedGIF(t, 200, 100, 3)
	up, err := owner.UploadAnimated(ctx, denID, "emoji", image.Rect(0, 0, 200, 100), "dance.gif", int64(len(anim)), bytes.NewReader(anim), "")
	if err != nil {
		t.Fatal(err)
	}
	dance, err := owner.AddEmoji(ctx, denID, "Dance", up.ID)
	if err != nil || dance.Name != "dance" || !dance.Image.Animated {
		t.Fatalf("%+v %v", dance, err)
	}
	v := viewOf(t, member, denID, "the den's emoji", func(v denclient.View) bool { return len(v.Emoji) == 2 })
	if !slices.Equal(emojiNames(v), []string{"dance", "wave"}) || v.EmojiLimits == nil || *v.EmojiLimits != denproto.DefaultEmojiLimits {
		t.Fatalf("the member sees the emoji %q and the limits %+v", emojiNames(v), v.EmojiLimits)
	}
	eventually(t, "the emoji's images, and the moving one's preview, in the cache", func() bool {
		return whole(wave, false) && whole(dance, false) && whole(dance, true)
	})

	// The page shows them from the cache alone.
	before := h.files.Load()
	for _, f := range []struct {
		e     denproto.Emoji
		thumb bool
	}{{wave, false}, {dance, false}, {dance, true}} {
		data, kind, err := fetch(t, member, denID, f.e.Image.ID, f.thumb)
		if err != nil || len(data) == 0 || !kind.Image() {
			t.Fatalf("%s: %v %s", f.e.Name, err, kind)
		}
	}
	if data, kind, _ := fetch(t, member, denID, dance.Image.ID, false); kind != media.GIF || len(data) == 0 {
		t.Errorf("the moving emoji is %s", kind)
	}
	if got := h.files.Load() - before; got != 0 {
		t.Errorf("showing the emoji fetched %d files from the den", got)
	}

	// One the cache let go of brings every one it lacks, so the den can't
	// tell which showed.
	if err := s.cache.Clear(); err != nil {
		t.Fatal(err)
	}
	before = h.files.Load()
	if _, _, err := fetch(t, member, denID, wave.Image.ID, false); err != nil {
		t.Fatal(err)
	}
	if got := h.files.Load() - before; got != 3 || !whole(dance, false) || !whole(dance, true) {
		t.Errorf("an emoji the cache let go of fetched %d files", got)
	}

	// Deleted while the member is there, the image leaves the cache; a new
	// emoji comes as it's added.
	if err := owner.DeleteEmoji(ctx, denID, dance.ID); err != nil {
		t.Fatal(err)
	}
	eventually(t, "a deleted emoji's image to leave the cache", func() bool { return !whole(dance, false) && !whole(dance, true) })
	if _, _, err := fetch(t, member, denID, dance.Image.ID, false); !denproto.IsCode(err, denproto.CodeNotFound) {
		t.Errorf("a deleted emoji's image: %v", err)
	}
	party := addEmoji(t, owner, denID, "party", emojiPNG(t, 64, 32))
	eventually(t, "a new emoji's image in the cache", func() bool { return whole(party, false) })

	// Deleted while the member is away, the snapshot they come back to
	// says it went.
	stop()
	if err := owner.DeleteEmoji(ctx, denID, wave.ID); err != nil {
		t.Fatal(err)
	}
	h.restart()
	member, stop = restartMember(t, h, s, stop)
	viewOf(t, member, denID, "the emoji left", func(v denclient.View) bool { return slices.Equal(emojiNames(v), []string{"party"}) })
	eventually(t, "the emoji deleted while away to leave the cache", func() bool { return !whole(wave, false) })
	if !whole(party, false) {
		t.Error("the emoji left went from the cache")
	}

	// Turned off, emoji stay on the list and come as they show, where no
	// message shows them: in the list of them that staff keep.
	another := addEmoji(t, owner, denID, "another", emojiPNG(t, 16, 16))
	eventually(t, "another emoji's image in the cache", func() bool { return whole(another, false) })
	off := denproto.EmojiLimits{Emojis: 0}
	if err := owner.UpdateDen(ctx, denID, denproto.DenUpdateRequest{EmojiLimits: &off}); err != nil {
		t.Fatal(err)
	}
	viewOf(t, member, denID, "emoji off", func(v denclient.View) bool { return v.EmojiLimits != nil && v.EmojiLimits.Emojis == 0 })
	if err := s.cache.Clear(); err != nil {
		t.Fatal(err)
	}
	before = h.files.Load()
	if _, _, err := fetch(t, member, denID, party.Image.ID, false); err != nil {
		t.Errorf("an emoji's image while emoji are off: %v", err)
	}
	if got := h.files.Load() - before; got != 1 || whole(another, false) {
		t.Errorf("an emoji's image while emoji are off fetched %d files", got)
	}
}

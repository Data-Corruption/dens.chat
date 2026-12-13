package denclient_test

import (
	"bytes"
	"context"
	"errors"
	"image"
	"image/png"
	"net"
	"net/http"
	"sync"
	"testing"
	"time"

	"github.com/Data-Corruption/dens.chat/internal/denclient"
	"github.com/Data-Corruption/dens.chat/internal/denproto"
	"github.com/Data-Corruption/dens.chat/internal/media"
)

// iconOf is the icon a client's dens list names for its only den.
func iconOf(m *denclient.Manager) string {
	if list := m.Statuses(); len(list) == 1 {
		return list[0].Icon
	}
	return "?"
}

// iconWatch waits for a client's dens list to name an icon, waking only as
// its pages would be told, so a change they aren't told of fails.
type iconWatch struct {
	who   string
	m     *denclient.Manager
	watch <-chan struct{}
}

func watchIcon(t *testing.T, who string, m *denclient.Manager) iconWatch {
	t.Helper()
	watch, stop := m.Watch()
	t.Cleanup(stop)
	return iconWatch{who, m, watch}
}

func (w iconWatch) wait(t *testing.T, what string, want func(icon string) bool) string {
	t.Helper()
	deadline := time.After(10 * time.Second)
	for {
		if icon := iconOf(w.m); want(icon) {
			return icon
		}
		select {
		case <-w.watch:
		case <-deadline:
			if icon := iconOf(w.m); !want(icon) {
				t.Fatalf("%s, for %s: the dens list names the icon %q", what, w.who, icon)
			}
			t.Fatalf("%s, for %s: the icon changed, but the pages weren't told", what, w.who)
		}
	}
}

func is(want string) func(string) bool { return func(icon string) bool { return icon == want } }

func side(t *testing.T, data []byte) int {
	t.Helper()
	c, err := png.DecodeConfig(bytes.NewReader(data))
	if err != nil || c.Width != c.Height {
		t.Fatalf("an icon's file: %+v %v", c, err)
	}
	return c.Width
}

// The owner sets the den's icon from an upload, replaces it and clears
// it, and every member's dens list names its file once their Dens holds a
// copy that checked, which the page then gets: the owner's from their own
// den, a member's, and a member's with a cache, which shows it with the
// den away.
func TestTheDensIcon(t *testing.T) {
	parallel(t)
	h, owner, member, denID, _ := chatDen(t)
	ctx := context.Background()
	s := newCachedStore(t)
	carol, stopCarol := cachedMember(t, h, owner, denID, s)
	defer func() { stopCarol() }()
	den, err := denproto.ParseBytes(denID, denproto.IDSize)
	if err != nil {
		t.Fatal(err)
	}
	kept := func(id string) bool {
		t.Helper()
		file, _ := denproto.ParseID(id)
		ok, err := s.cache.Whole(den, file, false)
		if err != nil {
			t.Fatal(err)
		}
		return ok
	}
	watches := []iconWatch{watchIcon(t, "the owner", owner), watchIcon(t, "a member", member), watchIcon(t, "a member with a cache", carol)}
	for _, w := range watches {
		if v := viewOf(t, w.m, denID, "the den's state", func(v denclient.View) bool { return v.Icons }); v.Icon != "" {
			t.Fatalf("%s sees the icon %q before one is set", w.who, v.Icon)
		}
	}

	// Only the owner sets it.
	theirs := upload(t, member, denID, "mine.png", emojiPNG(t, 64, 64))
	if err := member.SetIcon(ctx, denID, theirs.ID); !denproto.IsCode(err, denproto.CodeForbidden) {
		t.Errorf("a member set the icon: %v", err)
	}
	if err := member.ClearIcon(ctx, denID); !denproto.IsCode(err, denproto.CodeForbidden) {
		t.Errorf("a member cleared the icon: %v", err)
	}
	if err := owner.SetIcon(ctx, denID, "abc"); err == nil {
		t.Error("an upload with no ID became the icon")
	}

	first := upload(t, owner, denID, "icon.png", emojiPNG(t, 64, 64))
	if err := owner.SetIcon(ctx, denID, first.ID); err != nil {
		t.Fatal(err)
	}
	for _, w := range watches {
		w.wait(t, "the icon set", is(first.ID))
		if v := viewOf(t, w.m, denID, "the icon in the den's state", func(v denclient.View) bool { return v.Icon != "" }); v.Icon != first.ID || !v.Icons {
			t.Errorf("%s's state names the icon %q", w.who, v.Icon)
		}
	}
	if !kept(first.ID) {
		t.Error("the cache doesn't hold the icon the dens list names")
	}
	// The page shows it from what each Dens holds.
	before := h.files.Load()
	for _, w := range watches {
		data, kind, err := fetch(t, w.m, denID, first.ID, false)
		if err != nil || kind != media.PNG || side(t, data) != 64 {
			t.Errorf("%s's icon: %s, %v", w.who, kind, err)
		}
		if _, _, err := fetch(t, w.m, denID, first.ID, true); !denproto.IsCode(err, denproto.CodeNotFound) {
			t.Errorf("%s's icon has a preview: %v", w.who, err)
		}
	}
	if got := h.files.Load() - before; got != 0 {
		t.Errorf("showing the icon fetched %d files from the den", got)
	}

	// With the den out of reach, a Dens started again shows the icon it
	// kept.
	stopCarol()
	away, stopAway := h.clientVia(t, s, noOwnDen, hangUp(t))
	waitFor(t, away, "the kept icon, with the den away", func(s denclient.Status) bool { return !connected(s) && s.Icon == first.ID })
	if data, _, err := fetch(t, away, denID, first.ID, false); err != nil || side(t, data) != 64 {
		t.Errorf("the kept icon, with the den away: %v", err)
	}
	if v, err := away.View(denID); err != nil || v.Icon != first.ID || !v.Icons {
		t.Errorf("the kept state, with the den away: %q %v", v.Icon, err)
	}
	stopAway()
	carol, stopCarol = restartMember(t, h, s, func() {})
	watches[2] = watchIcon(t, "a member with a cache", carol)
	watches[2].wait(t, "the icon after a restart", is(first.ID))
	// The snapshot says which of the den's named files went while this
	// Dens was away: not its icon's.
	if err := denclient.SyncCacheAgain(carol, denID); err != nil {
		t.Fatal(err)
	}
	if !kept(first.ID) {
		t.Error("the icon left the cache with the files the snapshot doesn't name")
	}

	// Another takes its place, and the first leaves.
	second := upload(t, owner, denID, "icon.png", emojiPNG(t, 128, 128))
	if err := owner.SetIcon(ctx, denID, second.ID); err != nil {
		t.Fatal(err)
	}
	for _, w := range watches {
		w.wait(t, "the icon replaced", is(second.ID))
		if data, _, err := fetch(t, w.m, denID, second.ID, false); err != nil || side(t, data) != 128 {
			t.Errorf("%s's second icon: %v", w.who, err)
		}
		if _, _, err := fetch(t, w.m, denID, first.ID, false); !denproto.IsCode(err, denproto.CodeNotFound) {
			t.Errorf("%s still opens the icon replaced: %v", w.who, err)
		}
	}
	eventually(t, "the icon replaced to leave the cache", func() bool { return !kept(first.ID) && kept(second.ID) })

	// An icon set since the snapshot stays as the den's changes are read.
	if err := denclient.SyncCacheAgain(carol, denID); err != nil {
		t.Fatal(err)
	}
	if !kept(second.ID) || iconOf(carol) != second.ID {
		t.Error("the icon left the cache as its den's changes were read")
	}

	if err := owner.ClearIcon(ctx, denID); err != nil {
		t.Fatal(err)
	}
	for _, w := range watches {
		w.wait(t, "the icon cleared", is(""))
		if v := viewOf(t, w.m, denID, "the state without the icon", func(v denclient.View) bool { return v.Icon == "" }); !v.Icons {
			t.Errorf("%s's den keeps no icons once its icon is cleared", w.who)
		}
		if _, _, err := fetch(t, w.m, denID, second.ID, false); !denproto.IsCode(err, denproto.CodeNotFound) {
			t.Errorf("%s still opens the icon cleared: %v", w.who, err)
		}
	}
	eventually(t, "the icon cleared to leave the cache", func() bool { return !kept(second.ID) })
	if err := owner.ClearIcon(ctx, denID); err != nil {
		t.Errorf("clearing no icon: %v", err)
	}
}

// A den names any file it likes as its icon and answers for it as it
// likes: one that isn't a still image within an icon's bounds is no icon,
// neither named in the dens list nor given to the page, whether the den
// sent it at first or once the member's Dens let its copy go.
func TestAnIconThatIsntOne(t *testing.T) {
	parallel(t)
	h, owner, member, denID, _ := chatDen(t)
	ctx := context.Background()
	s := newCachedStore(t)
	carol, stopCarol := cachedMember(t, h, owner, denID, s)
	defer stopCarol()
	den, err := denproto.ParseBytes(denID, denproto.IDSize)
	if err != nil {
		t.Fatal(err)
	}
	kept := func(id string) bool {
		t.Helper()
		file, _ := denproto.ParseID(id)
		ok, err := s.cache.Whole(den, file, false)
		if err != nil {
			t.Fatal(err)
		}
		return ok
	}
	watches := []iconWatch{watchIcon(t, "the owner", owner), watchIcon(t, "a member", member), watchIcon(t, "a member with a cache", carol)}

	// The den's files that aren't icons: a moving emoji, and a still one
	// that isn't square.
	anim := animatedGIF(t, 96, 96, 3)
	up, err := owner.UploadAnimated(ctx, denID, "emoji", image.Rect(0, 0, 96, 96), "dance.gif", int64(len(anim)), bytes.NewReader(anim), "")
	if err != nil {
		t.Fatal(err)
	}
	dance, err := owner.AddEmoji(ctx, denID, "dance", up.ID)
	if err != nil || !dance.Image.Animated {
		t.Fatalf("%+v %v", dance, err)
	}
	wide := addEmoji(t, owner, denID, "wide", emojiPNG(t, 96, 64))
	for _, w := range watches {
		viewOf(t, w.m, denID, "the emoji", func(v denclient.View) bool { return len(v.Emoji) == 2 })
	}

	icon := upload(t, owner, denID, "icon.png", emojiPNG(t, 64, 64))
	refused := func(what string) {
		t.Helper()
		for _, w := range watches {
			if _, _, err := fetch(t, w.m, denID, icon.ID, false); !denproto.IsCode(err, denproto.CodeNotFound) {
				t.Errorf("%s: %s was given the den's file: %v", what, w.who, err)
			}
			w.wait(t, what, is(""))
		}
		if kept(icon.ID) {
			t.Errorf("%s: the cache keeps the file", what)
		}
	}
	h.swap(icon.ID, dance.Image.ID)
	before := h.files.Load()
	if err := owner.SetIcon(ctx, denID, icon.ID); err != nil {
		t.Fatal(err)
	}
	for _, w := range watches {
		viewOf(t, w.m, denID, "the den's state to name its icon", func(v denclient.View) bool { return v.Icons })
	}
	// Each Dens asks the den for the file once, and names no icon.
	eventually(t, "each Dens to fetch the icon", func() bool { return h.files.Load()-before >= 3 })
	for _, w := range watches {
		if icon := iconOf(w.m); icon != "" {
			t.Errorf("%s's dens list names a moving image as the icon %q", w.who, icon)
		}
		if v, err := w.m.View(denID); err != nil || v.Icon != "" {
			t.Errorf("%s's state names a moving image as the icon %q, %v", w.who, v.Icon, err)
		}
	}
	refused("a moving image")
	h.swap(icon.ID, wide.Image.ID)
	refused("an image that isn't square")

	// The den answers with the icon: a page that asks finds it, and the
	// dens list names it from then on.
	h.restore()
	for _, w := range watches {
		if data, kind, err := fetch(t, w.m, denID, icon.ID, false); err != nil || kind != media.PNG || side(t, data) != 64 {
			t.Errorf("%s's icon once the den sends it: %s, %v", w.who, kind, err)
		}
		w.wait(t, "the icon once the den sends it", is(icon.ID))
	}
	if !kept(icon.ID) {
		t.Error("the cache doesn't hold the icon that checked")
	}

	// A copy that checked is what the page gets, whatever the den answers
	// since.
	h.swap(icon.ID, dance.Image.ID)
	for _, w := range watches {
		if data, _, err := fetch(t, w.m, denID, icon.ID, false); err != nil || side(t, data) != 64 {
			t.Errorf("%s's kept icon: %v", w.who, err)
		}
	}
	// Once the cache lets the copy go, the den's answer is checked again.
	if err := s.cache.Clear(); err != nil {
		t.Fatal(err)
	}
	if _, _, err := fetch(t, carol, denID, icon.ID, false); !denproto.IsCode(err, denproto.CodeNotFound) {
		t.Errorf("a moving image in place of the copy the cache let go: %v", err)
	}
	watches[2].wait(t, "a moving image in place of the copy the cache let go", is(""))
	if kept(icon.ID) {
		t.Error("the cache keeps the moving image")
	}
	if iconOf(owner) != icon.ID || iconOf(member) != icon.ID {
		t.Error("the others' icons went with one member's cache")
	}
}

// link is a client's way to its den, which a test hangs up and brings
// back: while it's down, the connections through it are closed and none
// opens.
type link struct {
	mu    sync.Mutex
	down  bool
	conns []net.Conn
}

var errLinkDown = errors.New("the link is down")

// through has a client reach its den by the link; it's a setup for
// clientVia.
func (l *link) through(m *denclient.Manager) {
	transport := m.Transfer.Transport.(*http.Transport)
	dial := transport.DialContext
	transport.DialContext = func(ctx context.Context, network, addr string) (net.Conn, error) {
		l.mu.Lock()
		down := l.down
		l.mu.Unlock()
		if down {
			return nil, errLinkDown
		}
		c, err := dial(ctx, network, addr)
		if err != nil {
			return nil, err
		}
		l.mu.Lock()
		defer l.mu.Unlock()
		if l.down {
			c.Close()
			return nil, errLinkDown
		}
		l.conns = append(l.conns, c)
		return c, nil
	}
}

func (l *link) set(up bool) {
	l.mu.Lock()
	defer l.mu.Unlock()
	l.down = !up
	if !up {
		for _, c := range l.conns {
			c.Close()
		}
		l.conns = nil
	}
}

// linkedMember joins a den as carol from an install with a cache, by a
// link the test hangs up, its Dens set up as the test says.
func linkedMember(t *testing.T, h *denHost, owner *denclient.Manager, denID string, s store, way *link, setup ...func(*denclient.Manager)) (*denclient.Manager, func()) {
	t.Helper()
	invite, _, err := owner.CreateInvite(context.Background(), denID, denproto.InviteCreateRequest{})
	if err != nil {
		t.Fatal(err)
	}
	m, stop := h.clientVia(t, s, noOwnDen, h.public.Listener.Addr().String(), append(setup, way.through)...)
	join(t, m, invite, "carol")
	return m, stop
}

// An icon whose read failed in passing is asked for again while its den
// is there: at once where a page's request ended before the den's answer,
// and as the den comes back on the same socket, resumed, which brings no
// snapshot to ask by.
func TestAnIconIsAskedForAgain(t *testing.T) {
	parallel(t)
	h, owner, _, denID, _ := chatDen(t)
	ctx := context.Background()
	s := newCachedStore(t)
	var way link
	carol, stop := linkedMember(t, h, owner, denID, s, &way)
	defer stop()
	w := watchIcon(t, "a member with a cache", carol)
	icon := upload(t, owner, denID, "icon.png", emojiPNG(t, 64, 64))
	if err := owner.SetIcon(ctx, denID, icon.ID); err != nil {
		t.Fatal(err)
	}
	w.wait(t, "the icon set", is(icon.ID))

	// The cache let the copy go, and the page gave up its request.
	if err := s.cache.Clear(); err != nil {
		t.Fatal(err)
	}
	ended, cancel := context.WithCancel(ctx)
	cancel()
	if f, err := carol.OpenFile(ended, denID, icon.ID, denclient.FileAt{}, false); err == nil {
		f.Close()
		t.Fatal("a request that had ended opened the icon")
	}
	w.wait(t, "the icon after a page's request for it ended", is(icon.ID))

	// The copy gone again, and the den out of reach as a page asks.
	stream, stopStream := carol.Stream()
	defer stopStream()
	if err := s.cache.Clear(); err != nil {
		t.Fatal(err)
	}
	way.set(false)
	waitFor(t, carol, "the den out of reach", func(s denclient.Status) bool { return !connected(s) })
	if _, _, err := fetch(t, carol, denID, icon.ID, false); err == nil {
		t.Fatal("the icon opened with no copy kept and its den out of reach")
	}
	w.wait(t, "the icon with no copy kept and its den out of reach", is(""))
	way.set(true)
	waitFor(t, carol, "the den back", connected)
	w.wait(t, "the icon once its den is back", is(icon.ID))
	for {
		select {
		case e := <-stream:
			if e.Reset {
				t.Error("the den sent a snapshot, where this means a socket that resumed")
			}
			continue
		default:
		}
		break
	}
}

// heldIcon is a den whose icon carol's Dens checked and its cache then let
// go, and which from now on sends the file's headers and holds its body
// back. A read of the icon takes carol's Dens two seconds at most.
func heldIcon(t *testing.T) (h *denHost, owner, carol *denclient.Manager, denID, icon string) {
	t.Helper()
	h, owner, _, denID, _ = chatDen(t)
	s := newCachedStore(t)
	carol, stop := linkedMember(t, h, owner, denID, s, &link{}, func(m *denclient.Manager) { m.IconTimeout = 2 * time.Second })
	t.Cleanup(stop)
	w := watchIcon(t, "a member with a cache", carol)
	up := upload(t, owner, denID, "icon.png", emojiPNG(t, 64, 64))
	if err := owner.SetIcon(context.Background(), denID, up.ID); err != nil {
		t.Fatal(err)
	}
	w.wait(t, "the icon set", is(up.ID))
	if err := s.cache.Clear(); err != nil {
		t.Fatal(err)
	}
	h.hold(up.ID)
	return h, owner, carol, denID, up.ID
}

// A den that holds its icon's body back keeps a page's request for it only
// as long as a read of an icon may take.
func TestAHeldIconEndsAPagesRequest(t *testing.T) {
	// Serial: the icon's first read gets 2 seconds, which tests beside it could slow past.
	_, _, carol, denID, icon := heldIcon(t)
	start := time.Now()
	asked := make(chan error, 1)
	go func() {
		_, _, err := fetch(t, carol, denID, icon, false)
		asked <- err
	}()
	select {
	case err := <-asked:
		if took := time.Since(start); err == nil || took < time.Second {
			t.Errorf("a request for an icon whose body never came ended in %s: %v", took.Round(time.Millisecond), err)
		}
	case <-time.After(10 * time.Second):
		t.Fatal("a page's request for the icon is still waiting on the den, long past a read's time")
	}
	waitFor(t, carol, "no icon named", func(s denclient.Status) bool { return s.Icon == "" })
}

// A member leaves a den that holds its icon's body back under a page's
// request, with the den's next word sending the icon's worker to wait
// behind that read: the den goes from this Dens once the read's time
// passes.
func TestLeavingADenThatHoldsItsIcon(t *testing.T) {
	// Serial: 200 ms for the icon's worker to reach its wait may not be enough with tests beside it.
	h, owner, carol, denID, icon := heldIcon(t)
	ctx := context.Background()
	asked := make(chan error, 1)
	go func() {
		_, _, err := fetch(t, carol, denID, icon, false)
		asked <- err
	}()
	eventually(t, "the den to hold the page's request", func() bool { return h.holding.Load() == 1 })
	name := "Renamed"
	if err := owner.UpdateDen(ctx, denID, denproto.DenUpdateRequest{Name: &name}); err != nil {
		t.Fatal(err)
	}
	waitFor(t, carol, "the den's word", func(s denclient.Status) bool { return s.Name == name })
	// The worker, woken by the den's word, reaches its wait for the read.
	time.Sleep(200 * time.Millisecond)
	left := make(chan error, 1)
	go func() { left <- carol.Leave(ctx, denID) }()
	select {
	case err := <-left:
		if err != nil {
			t.Errorf("leaving: %v", err)
		}
	case <-time.After(10 * time.Second):
		t.Fatal("leaving the den is still waiting on a read of its icon, long past a read's time")
	}
	if list := carol.Statuses(); len(list) != 0 {
		t.Errorf("the den stays after leaving: %+v", list)
	}
	select {
	case err := <-asked:
		if err == nil {
			t.Error("an icon whose body never came opened")
		}
	case <-time.After(10 * time.Second):
		t.Error("the page's request for the icon is still waiting")
	}
}

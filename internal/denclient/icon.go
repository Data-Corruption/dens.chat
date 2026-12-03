package denclient

import (
	"bytes"
	"context"
	"errors"
	"io"
	"net/http"
	"time"

	"github.com/Data-Corruption/dens.chat/internal/cache"
	"github.com/Data-Corruption/dens.chat/internal/denproto"
	"github.com/Data-Corruption/dens.chat/internal/media"
)

// A den's icon: a still image its owner sets, which the page shows for the
// den. The den names the file in its description, and a den says what it
// likes, so this service fetches the file ahead of its use, as it does an
// emoji's, checks that it's an icon, and only then names it to the page, in
// the den's status. The page's request for it is answered with the bytes
// that checked, read and checked again, and with nothing else.
//
// The cache keeps the file as one of the den's named files, under the
// file's own ID, since the den names no other for it: what the latest
// snapshot names stays, and the rest goes (see syncCache). The install's
// own den, which the cache doesn't follow, keeps it in memory.

// How long after the den couldn't be asked for its icon it's asked again,
// at first and at most.
const (
	iconRetry    = time.Minute
	iconRetryMax = time.Hour
)

// errNoIcon answers a page asking for a file a den calls its icon that
// isn't one, as it would for a file the den lacks.
var errNoIcon error = &denproto.Error{Status: http.StatusNotFound, Code: denproto.CodeNotFound, Message: "the den has no such icon"}

// errIconRefused is a file that isn't an icon, whatever its den calls it.
var errIconRefused = errors.New("the den's icon isn't a still image within an icon's bounds")

// SetIcon makes an upload of the member's, waiting to be used, the icon of
// a den they own, in place of the one it had.
func (m *Manager) SetIcon(ctx context.Context, denID, uploadID string) error {
	c, err := m.iconDen(denID)
	if err != nil {
		return err
	}
	if err := checkID("upload", uploadID); err != nil {
		return err
	}
	var info denproto.Den
	return c.call(ctx, http.MethodPut, "/api/den/icon", denproto.IconRequest{FileID: uploadID}, &info)
}

// ClearIcon removes the icon of a den the member owns.
func (m *Manager) ClearIcon(ctx context.Context, denID string) error {
	c, err := m.iconDen(denID)
	if err != nil {
		return err
	}
	return c.call(ctx, http.MethodDelete, "/api/den/icon", nil, nil)
}

// iconDen finds a den that keeps an icon: one older than icons has no
// route to ask.
func (m *Manager) iconDen(denID string) (*conn, error) {
	c, err := m.find(denID)
	if err != nil {
		return nil, err
	}
	c.mu.Lock()
	icons := c.den != nil && c.den.icons
	c.mu.Unlock()
	if !icons {
		return nil, inputError(errors.New("This den runs an older Dens, which keeps no icon."))
	}
	return c, nil
}

// iconLocked returns the den's icon as its status names it: the file the
// den names, once this device checked a copy of it. The caller holds c.mu.
func (c *conn) iconLocked() string {
	if c.den == nil || c.den.icon == "" || c.den.icon != c.iconKept {
		return ""
	}
	return c.den.icon
}

// isIcon reports whether a file is the one the den names as its icon.
func (c *conn) isIcon(fileID string) bool {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.den != nil && c.den.icon != "" && c.den.icon == fileID
}

func (c *conn) kickIcon() {
	select {
	case c.iconDue <- struct{}{}:
	default:
	}
}

// iconWork keeps the den's icon checked: as the service starts, for a copy
// kept from before, which shows while the den is away, and whenever the
// den describes itself again.
func (c *conn) iconWork(ctx context.Context) {
	wait := iconRetry
	for {
		var retry <-chan time.Time
		if c.checkIcon(ctx) {
			retry = time.After(wait)
			wait = min(2*wait, iconRetryMax)
		} else {
			wait = iconRetry
		}
		select {
		case <-ctx.Done():
			return
		case <-c.iconDue:
			wait = iconRetry
		case <-retry:
		}
	}
}

// checkIcon reads the icon the den names, fetching it where this device
// lacks it, and checks it, after which the den's status names it or
// doesn't. It reports whether to try again later: the den was connected
// and couldn't be asked.
func (c *conn) checkIcon(ctx context.Context) (again bool) {
	c.mu.Lock()
	id := ""
	if c.den != nil {
		id = c.den.icon
	}
	settled := id == "" || id == c.iconRefused
	online := c.ws != nil
	c.mu.Unlock()
	if settled {
		return false
	}
	// A den that's away is asked once it's back, when its socket wakes
	// this again.
	if !online && !c.holdsIcon(id) {
		c.iconRead(id, errors.New("the den is away"))
		return false
	}
	_, _, err := c.readIcon(ctx, id)
	c.iconRead(id, err)
	return err != nil && !errors.Is(err, errIconRefused) && ctx.Err() == nil && c.connected()
}

// iconRead notes how reading the den's icon went: one that checked is
// named in the den's status from then on, one that isn't an icon is
// refused, its copies dropped, and fetched again only as a page asks for
// it, and one that couldn't be read isn't named until it is. The pages'
// dens list hears of a change.
func (c *conn) iconRead(id string, err error) {
	refused := errors.Is(err, errIconRefused)
	c.mu.Lock()
	shown := c.iconLocked()
	switch {
	case err == nil:
		c.iconKept = id
		if c.iconRefused == id {
			c.iconRefused = ""
		}
	case c.iconKept == id:
		c.iconKept = ""
	}
	if refused {
		c.iconRefused = id
	}
	changed := c.iconLocked() != shown
	c.mu.Unlock()
	if refused {
		c.m.files.drop(c.j.denID.String(), id)
		c.dropFiles([]string{id})
	}
	if changed {
		c.m.notify()
	}
}

// holdsIcon reports whether this device holds the file whole, so reading
// it asks the den nothing.
func (c *conn) holdsIcon(id string) bool {
	if !c.cached() {
		_, _, ok := c.m.files.get(cacheKey{den: c.j.denID.String(), file: id})
		return ok
	}
	file, err := denproto.ParseID(id)
	if err != nil {
		return false
	}
	whole, err := c.m.Cache.Whole(c.j.denID, file, false)
	return err == nil && whole
}

// openIcon answers the page's request for the den's icon: the file as
// this device holds it, or as the den sends it now, checked again, since
// the cache may have let a copy go and the den answers as it likes. An
// icon has no preview.
func (c *conn) openIcon(ctx context.Context, id string, thumb bool) (*OpenedFile, error) {
	if thumb {
		return nil, errNoIcon
	}
	data, kind, err := c.readIcon(ctx, id)
	c.iconRead(id, err)
	if errors.Is(err, errIconRefused) {
		return nil, errNoIcon
	}
	if err != nil {
		// The list names no icon now, so no page asks again: the worker
		// does, while the den is there.
		c.kickIcon()
		return nil, err
	}
	return inMemory(data, kind), nil
}

// readIcon reads the file a den names as its icon, whole, from this
// device's copy or else from the den, and checks it as the den checked
// the upload it was set from: errIconRefused for anything but a still PNG,
// JPEG or WebP, square, within an icon's sides and size.
func (c *conn) readIcon(ctx context.Context, id string) ([]byte, media.Kind, error) {
	// A den may hold the file's body back, and reads wait their turn
	// here, where a wait sees no context. So each read ends within a time
	// counted from before its wait, and a page's request, or the worker as
	// its connection stops, waits about that long at most.
	ctx, cancel := context.WithTimeout(ctx, c.m.IconTimeout)
	defer cancel()
	c.iconMu.Lock()
	defer c.iconMu.Unlock()
	file, err := denproto.ParseID(id)
	if err != nil {
		return nil, 0, errIconRefused
	}
	// The icon is the den's own file, sealed by no message's key.
	open := func() (cache.Source, error) { return c.fileSource(ctx, fileRef{id: id}) }
	key := cacheKey{den: c.j.denID.String(), file: id}
	var data []byte
	if c.cached() {
		h, err := c.m.Cache.File(c.j.denID, file, false, cache.Owner{}, cache.Owner{Named: file}, open)
		if err != nil {
			return nil, 0, err
		}
		data, err = readWhole(h, h.Size())
		h.Close()
		if err != nil {
			return nil, 0, err
		}
	} else if kept, _, ok := c.m.files.get(key); ok {
		data = kept
	} else {
		src, err := open()
		if err != nil {
			return nil, 0, err
		}
		data, err = readWhole(src, src.Size())
		src.Close()
		if err != nil {
			return nil, 0, err
		}
	}
	kind := media.Sniff(data[:min(len(data), media.SniffLen)])
	res, err := media.Verify(io.Discard, bytes.NewReader(data), kind)
	if err != nil || denproto.CheckIcon(kind.MIME(), res.Width, res.Height, int64(len(data)), res.Animated) != nil {
		return nil, 0, errIconRefused
	}
	if !c.cached() {
		c.m.files.put(key, data, kind)
	}
	return data, kind, nil
}

// readWhole reads a file a den says is an icon, of the size it states,
// which no icon's passes.
func readWhole(r io.ReaderAt, size int64) ([]byte, error) {
	if size < 1 || size > denproto.MaxIconSize {
		return nil, errIconRefused
	}
	data := make([]byte, size)
	if _, err := io.ReadFull(io.NewSectionReader(r, 0, size), data); err != nil {
		return nil, err
	}
	return data, nil
}

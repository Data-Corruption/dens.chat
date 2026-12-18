package client

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"time"

	"github.com/Data-Corruption/dens.chat/internal/platform/host"
	"github.com/Data-Corruption/dens.chat/internal/shortcuts"

	"github.com/coder/websocket"
	"golang.org/x/time/rate"
)

// A share's sound from one app, which the shortcut helper reads where the
// browser shares none: the page that shares opens a socket here, at
// shareSoundPath, which lasts while the share does. On it the page asks
// for the apps playing sound while its picker is open, and names the one
// to read; the service answers with the list, by name, as it changes, and
// with the app's sound, as Relay's listening sends another device's. An
// app's name is another program's word: it crosses this socket in frames
// alone, never in an address, and the service keeps and logs none.
//
// The page sends text:
//
//	{"t":"list","on":true}        the picker opened, or closed
//	{"t":"pick","app":"NAME"}     the app to read, as it was listed, or "" for none
//
// The service sends text:
//
//	{"t":"apps","apps":["NAME"],"problem":"WHY"}   the apps playing, while asked; or why there's no list
//	{"t":"problem","why":"WHY"}                    what keeps the picked app's sound from being read, "" once it's read
//	{"t":"ended","why":"WHY"}                      why the socket ends, just before it closes
//
// and binary, the sound: several packets to a message, each under its
// length, 4 bytes little-endian, as streamSound writes Relay's; a packet
// is its place in the stream, in frames, 4 bytes little-endian, then one
// of the helper's pieces, its rate and 240 frames of 16-bit stereo.
const shareSoundPath = "/api/share/sound"

const (
	frameList    = "list"
	framePick    = "pick"
	frameApps    = "apps"
	frameProblem = "problem"
	frameEnded   = "ended"
)

// Why a share's sound ends: the install holds no call, another page's
// socket took its place, or the service stops.
const (
	soundEndedCall    = "call"
	soundEndedPage    = "page"
	soundEndedClosing = "closing"
)

// pageSoundFrame is a frame the page sends.
type pageSoundFrame struct {
	T   string `json:"t"`
	On  bool   `json:"on"`
	App string `json:"app"`
}

// readPageSoundFrame reads a frame the page sent, and says whether it is
// one: a list, or a pick whose app is a name as the service lists them,
// or none.
func readPageSoundFrame(text []byte) (pageSoundFrame, bool) {
	var f pageSoundFrame
	if json.Unmarshal(text, &f) != nil {
		return pageSoundFrame{}, false
	}
	switch f.T {
	case frameList:
		return pageSoundFrame{T: frameList, On: f.On}, true
	case framePick:
		if host.SoundAppName(f.App) != f.App {
			return pageSoundFrame{}, false
		}
		return pageSoundFrame{T: framePick, App: f.App}, true
	}
	return pageSoundFrame{}, false
}

// appsFrame is the apps playing sound, or why there's no list.
func appsFrame(apps []string, problem string) []byte {
	if apps == nil {
		apps = []string{}
	}
	b, _ := json.Marshal(struct {
		T       string   `json:"t"`
		Apps    []string `json:"apps"`
		Problem string   `json:"problem,omitempty"`
	}{frameApps, apps, problem})
	return b
}

// problemFrame is what keeps the picked app's sound from being read, or
// "" once it's read.
func problemFrame(why string) []byte {
	b, _ := json.Marshal(map[string]string{"t": frameProblem, "why": why})
	return b
}

// soundEndedFrame is why the socket ends.
func soundEndedFrame(why string) []byte {
	b, _ := json.Marshal(map[string]string{"t": frameEnded, "why": why})
	return b
}

// What the page may send: frames of at most 1024 bytes, 10 a second after
// a burst of 20. The rest are passed over and the socket kept, since the
// page is the member's own and a share outlasts a stray frame.
const (
	mostPageSoundFrame = 1024
	pageSoundRate      = 10
	pageSoundBurst     = 20
	// closingWrite is how long a stopping service gives the page's socket
	// to take why.
	closingWrite = time.Second
)

// handleShareSound is the socket of a page that shares its screen, for
// its share's sound, while the install holds a call: the hub's session,
// with the list and the picked app's sound written as they come, until the
// session ends, when it says why, or the page closes the socket, which
// ends the session and with it the helper's reading.
func (rt *router) handleShareSound(w http.ResponseWriter, r *http.Request) {
	// Accept checks the Origin against the Host, which the Host guard has
	// already pinned to this listener, so other sites can't open it.
	c, err := websocket.Accept(w, r, &websocket.AcceptOptions{CompressionMode: websocket.CompressionDisabled})
	if err != nil {
		return
	}
	defer c.CloseNow()
	s, err := rt.a.Shortcuts.OpenAppSound()
	if err != nil {
		soundEnded(r.Context(), c, soundEndedCall)
		return
	}
	defer s.Close()
	ctx, cancel := context.WithCancel(r.Context())
	defer cancel()
	// A read whose context ends closes the socket, so the reader's outlives
	// the service's stopping, and the page can still be told why; the
	// socket closing as this returns ends it.
	go readShareSound(context.WithoutCancel(ctx), cancel, c, s)
	writeSound(ctx, c, soundFeed{batch: defaultBatch, packets: s.Packets(), done: s.Done(), why: s.Why, told: s.Changed(),
		texts: func() [][]byte {
			var out [][]byte
			news := s.Take()
			if l := news.List; l != nil {
				out = append(out, appsFrame(l.Apps, l.Problem))
			}
			if why := news.Problem; why != nil {
				out = append(out, problemFrame(*why))
			}
			return out
		}})
	// The request's context ends only as the service stops.
	if r.Context().Err() != nil {
		wctx, wcancel := context.WithTimeout(context.WithoutCancel(r.Context()), closingWrite)
		defer wcancel()
		soundEnded(wctx, c, soundEndedClosing)
	}
}

// readShareSound hands the session the page's lists and picks until the
// socket closes, then cancels. A frame that isn't one, is too long, or
// comes past the rate is passed over.
func readShareSound(ctx context.Context, cancel context.CancelFunc, c *websocket.Conn, s *shortcuts.AppSound) {
	defer cancel()
	// A read limit would close the socket on a frame too long; it's read
	// through and passed over instead.
	c.SetReadLimit(-1)
	limit := rate.NewLimiter(pageSoundRate, pageSoundBurst)
	buf := make([]byte, mostPageSoundFrame+1)
	for {
		kind, msg, err := c.Reader(ctx)
		if err != nil {
			return
		}
		n, err := io.ReadFull(msg, buf)
		switch {
		case err == nil:
			// Longer than a frame may be: the rest is read through, which
			// the next frame needs.
			if _, err := io.Copy(io.Discard, msg); err != nil {
				return
			}
		case !errors.Is(err, io.EOF) && !errors.Is(err, io.ErrUnexpectedEOF):
			return
		}
		allowed := limit.Allow()
		if !allowed || kind != websocket.MessageText || n > mostPageSoundFrame {
			continue
		}
		f, ok := readPageSoundFrame(buf[:n])
		switch {
		case !ok:
		case f.T == frameList:
			s.List(f.On)
		case f.T == framePick:
			s.Pick(f.App)
		}
	}
}

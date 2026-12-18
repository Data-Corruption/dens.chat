package client

import (
	"context"
	"encoding/binary"
	"net/http"
	"strconv"
	"time"

	"github.com/Data-Corruption/dens.chat/internal/relay"

	"github.com/coder/websocket"
	"github.com/go-chi/chi/v5"
)

// Relay: the member's other installs, as they said they're here,
// and another device's sound, played by the page that listens,
// and this computer's, which the member stops sending.
func (rt *router) mountRelay(r chi.Router) {
	r.Get("/api/relay/devices", rt.handleRelayDevices)
	r.Get("/api/relay/listen", rt.handleRelayListen)
	r.Post("/api/relay/stop", rt.handleRelayStop)
}

// handleRelayDevices lists the member's other installs that said they're
// here, and asks them again; and says whether the member refused
// this install its network, where the system asks them, as Android does.
func (rt *router) handleRelayDevices(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, map[string]any{"devices": rt.a.Relay.Devices(), "refused": rt.a.Relay.Refused()})
}

// How the sound reaches the page: binary messages of several packets, so
// the page wakes a fraction as often, each packet its length, 4 bytes
// little-endian, then the packet. A message waits for its last packet at
// most a packet's time past them all, so one cut short by a gap goes as
// it is.
const (
	defaultBatch = 4
	mostBatch    = 16
	packetTime   = 5 * time.Millisecond
	soundWrite   = 5 * time.Second
)

// handleRelayListen is a page's listening to another of the member's
// devices' sound, by its Relay ID, which lasts while the socket
// does: the packets, batch to a message, then as it ends a text message
// saying why, before the socket closes. The page closing the socket stops
// it, and a newer listening takes over from it.
func (rt *router) handleRelayListen(w http.ResponseWriter, r *http.Request) {
	batch, err := strconv.Atoi(r.URL.Query().Get("batch"))
	if err != nil || batch < 1 || batch > mostBatch {
		batch = defaultBatch
	}
	// Accept checks the Origin against the Host, which the Host guard has
	// already pinned to this listener, so other sites can't open it.
	c, err := websocket.Accept(w, r, &websocket.AcceptOptions{CompressionMode: websocket.CompressionDisabled})
	if err != nil {
		return
	}
	defer c.CloseNow()
	l, err := rt.a.Relay.Listen(r.URL.Query().Get("device"))
	if err != nil {
		soundEnded(r.Context(), c, relay.WhyUnshared)
		return
	}
	defer l.Stop()
	streamSound(r.Context(), c, batch, l.Packets(), l.Done(), l.Why)
}

// streamSound writes the packets to the page's socket, batch to a
// message, until done, when it says why and closes the socket, or until
// the page closes it or ctx ends.
func streamSound(ctx context.Context, c *websocket.Conn, batch int, packets <-chan []byte, done <-chan struct{}, why func() string) {
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	// The page sends nothing; its closing ends the read.
	c.SetReadLimit(1024)
	go func() {
		defer cancel()
		for {
			if _, _, err := c.Read(ctx); err != nil {
				return
			}
		}
	}()
	writeSound(ctx, c, soundFeed{batch: batch, packets: packets, done: done, why: why})
}

// soundFeed is what a page's sound socket carries: the packets, batch to
// a message, until done, when it says why; and, as told says there are
// some, the text frames texts returns. A feed with no text leaves told
// nil.
type soundFeed struct {
	batch   int
	packets <-chan []byte
	done    <-chan struct{}
	why     func() string
	told    <-chan struct{}
	texts   func() [][]byte
}

// writeSound writes a feed to the page's socket until it's done, when it
// says why and closes the socket, until a write fails, or until ctx ends.
func writeSound(ctx context.Context, c *websocket.Conn, f soundFeed) {
	var msg []byte
	n := 0
	wait := time.NewTimer(time.Hour)
	wait.Stop()
	defer wait.Stop()
	write := func(kind websocket.MessageType, b []byte) bool {
		wctx, wcancel := context.WithTimeout(ctx, soundWrite)
		defer wcancel()
		return c.Write(wctx, kind, b) == nil
	}
	send := func() bool {
		ok := write(websocket.MessageBinary, msg)
		msg, n = msg[:0], 0
		return ok
	}
	for {
		select {
		case <-ctx.Done():
			return
		case <-f.done:
			if n > 0 && !send() {
				return
			}
			soundEnded(ctx, c, f.why())
			return
		case <-f.told:
			for _, text := range f.texts() {
				if !write(websocket.MessageText, text) {
					return
				}
			}
		case pkt := <-f.packets:
			msg = binary.LittleEndian.AppendUint32(msg, uint32(len(pkt)))
			msg = append(msg, pkt...)
			if n++; n == 1 {
				wait.Reset(time.Duration(f.batch+1) * packetTime)
			}
			if n >= f.batch {
				wait.Stop()
				if !send() {
					return
				}
			}
		case <-wait.C:
			if n > 0 && !send() {
				return
			}
		}
	}
}

// soundEnded tells the page why its sound ended, and closes the socket.
func soundEnded(ctx context.Context, c *websocket.Conn, why string) {
	wctx, cancel := context.WithTimeout(ctx, soundWrite)
	defer cancel()
	if c.Write(wctx, websocket.MessageText, soundEndedFrame(why)) == nil {
		_ = c.Close(websocket.StatusNormalClosure, "")
	}
}

// handleRelayStop stops this computer's sound going to the device that
// listens, which is told.
func (rt *router) handleRelayStop(w http.ResponseWriter, _ *http.Request) {
	rt.a.Relay.StopSharing()
	writeJSON(w, map[string]bool{"ok": true})
}

//go:build !android

package host

import (
	"bytes"
	"context"
	"encoding/binary"
	"errors"
	"maps"
	"net"
	"slices"
	"sync"
	"time"

	"github.com/jfreymuth/pulse/proto"
)

// Linux lists the apps playing from the server's playback streams and
// their clients, and reads an app's sound on a recording of each of its
// streams made directly on the stream (DirectOnInputIndex), naming no
// source: PulseAudio refuses the default monitor for a stream on another
// output. The list and the capture each speak on a connection of their
// own, kept current by the server's events for playback streams, and each
// of the capture's recordings on another.
const (
	// appWait is how long the mix waits on a stream that has gone quiet
	// before it hands on the others' sound without it: a paused stream
	// gets nothing.
	appWait = 30 * time.Millisecond
	// appMost is how much of a stream's sound the mix holds, 200 ms of
	// samples, the oldest going past it.
	appMost = soundRate / 5 * 2
	// appFlush is how often the mix hands on what it holds once every
	// stream has gone quiet, since no piece comes to do it.
	appFlush = 10 * time.Millisecond
	// appOpens is how often a stream is recorded in appOpenSpan at most,
	// whatever asks, so a server that ends every recording at once isn't
	// asked forever; a stream refused is asked for again at the first ping
	// after the span lapses.
	appOpens = 5
)

var (
	// appOpenSpan is a variable for the tests, which shorten it.
	appOpenSpan = 5 * time.Second
	// appMostRecs is how many of an app's streams are recorded at once,
	// each a connection of the server's, which PulseAudio and pipewire-pulse
	// hold to 64 for every program together; a stream past it is asked for
	// again at a ping. A variable for the tests.
	appMostRecs = 16
	// appKept, where a test sets it, hears how much an app's capture keeps
	// of its streams and recordings, each appFlush.
	appKept func(n int)
)

// WatchSoundApps lists the apps of the server's playback streams, and
// lists them again as its events for them come. Where no server answers,
// or the one there stops, it hands an empty list, so no stale one stands,
// and tries again each second.
func WatchSoundApps(ctx context.Context, apps func(names []string)) error {
	var last []string
	hand := func(names []string) {
		if last != nil && slices.Equal(last, names) {
			return
		}
		last = slices.Clone(names)
		apps(names)
	}
	for ctx.Err() == nil {
		_ = watchApps(ctx, hand)
		if ctx.Err() != nil {
			return nil
		}
		hand([]string{})
		soundPause(ctx, time.Second)
	}
	return nil
}

// watchApps lists the apps on one connection until ctx ends or the
// server stops answering, listing them all again after each event.
func watchApps(ctx context.Context, hand func([]string)) error {
	changed := make(chan struct{}, 1)
	closed := make(chan struct{})
	var once sync.Once
	c, conn, err := pulseConnect(func(msg any) {
		switch m := msg.(type) {
		case *proto.SubscribeEvent:
			if m.Event.GetFacility() == proto.EventSinkSinkInput {
				select {
				case changed <- struct{}{}:
				default:
				}
			}
		case *proto.ConnectionClosed:
			once.Do(func() { close(closed) })
		}
	})
	if err != nil {
		return errNoServer
	}
	defer conn.Close()
	defer context.AfterFunc(ctx, func() { _ = conn.Close() })()
	// Subscribed before the first list, no stream is missed between them.
	if c.Request(&proto.Subscribe{Mask: proto.SubscriptionMaskSinkInput}, nil) != nil {
		return errServerLost
	}
	ping := time.NewTicker(time.Second)
	defer ping.Stop()
	for {
		names, err := listSoundApps(c)
		if err != nil {
			return err
		}
		hand(names)
	wait:
		for {
			select {
			case <-ctx.Done():
				return nil
			case <-closed:
				return errServerLost
			case <-changed:
				break wait
			case <-ping.C:
				// Only an end of file says the connection closed: a server
				// that hangs, or resets it, says nothing.
				if c.Request(&proto.GetServerInfo{}, &proto.GetServerInfoReply{}) != nil {
					return errServerLost
				}
			}
		}
	}
}

// listSoundApps names the apps of the server's playback streams.
func listSoundApps(c *proto.Client) ([]string, error) {
	var inputs proto.GetSinkInputInfoListReply
	if c.Request(&proto.GetSinkInputInfoList{}, &inputs) != nil {
		return nil, errServerLost
	}
	clients := map[uint32]proto.PropList{}
	raw := make([]string, 0, len(inputs))
	for _, in := range inputs {
		name, err := soundAppOf(c, in, clients)
		if err != nil {
			return nil, err
		}
		raw = append(raw, name)
	}
	return SoundAppNames(raw), nil
}

// soundAppOf is the name a playback stream plays under, as SoundAppName
// writes it: its client's application name, else its own, else its
// client's or its own program's; "" for a stream with none. clients, where
// given, keeps the clients asked for.
func soundAppOf(c *proto.Client, in *proto.GetSinkInputInfoReply, clients map[uint32]proto.PropList) (string, error) {
	var client proto.PropList
	if in.ClientIndex != proto.Undefined {
		var ok bool
		if client, ok = clients[in.ClientIndex]; !ok {
			var info proto.GetClientInfoReply
			switch err := c.Request(&proto.GetClientInfo{ClientIndex: in.ClientIndex}, &info); {
			case err == nil:
				client = info.Properties
			case !refused(err):
				return "", errServerLost
			}
			if clients != nil {
				clients[in.ClientIndex] = client
			}
		}
	}
	for _, raw := range []string{
		propString(client, "application.name"), propString(in.Properties, "application.name"),
		propString(client, "application.process.binary"), propString(in.Properties, "application.process.binary"),
	} {
		if name := SoundAppName(raw); name != "" {
			return name, nil
		}
	}
	return "", nil
}

// propString is a property's text, "" where it has none: the protocol's
// own String gives a placeholder for a value that isn't text.
func propString(p proto.PropList, key string) string {
	v := p[key]
	if len(v) == 0 || v[len(v)-1] != 0 {
		return ""
	}
	return string(v[:len(v)-1])
}

// refused is the server's own no to one request, as against a connection
// lost or a server too slow to answer, after which a recording asked for
// may still have been made.
func refused(err error) bool {
	var e proto.Error
	return errors.As(err, &e)
}

// CaptureApp reads every playback stream that plays under name, each on
// a recording of its own, mixed as their pieces come. Where no server
// answers it says so and tries again each second.
//
// Each recording is on a connection of its own: pipewire-pulse serves a
// connection's third recording, and those after it, late, in lumps the mix
// drops. So whatever a recording's connection is told of a recording is
// told of that one, and the connection hears the streams' events too, in
// order with the recording's sound.
//
// PipeWire hands a recording whose stream is gone to the default source,
// a member's microphone: as the stream ends, and when it ended before the
// recording opened. So each recording is opened corked, NoMove and with
// node.dont-fallback; its connection hears the streams' events before it
// asks after the stream, and once the recording is open asks again, and it
// is taken from only if that is still the stream it was, playing under the
// name; and none of its sound is taken once its connection hears that its
// stream went, or that it was killed or moved, from the next piece on the
// wire. A stream is asked for again at each change event, which a change
// of its name comes with.
func CaptureApp(ctx context.Context, name string, take func(pcm []int16, rate int), problem func(why string)) error {
	for ctx.Err() == nil {
		err := captureApp(ctx, name, take, problem)
		if ctx.Err() != nil {
			return nil
		}
		if err != nil {
			problem(err.Error())
			soundPause(ctx, time.Second)
		}
	}
	return nil
}

// appCapture is the capture of an app: a connection that lists the
// playback streams and hears their events, and the recordings, each on a
// connection of its own. The readers mark what the server says at once,
// under mu, ordered with the pieces around it on the wire, and leave what
// needs a request to the worker, through jobs: a request from a reader
// would wait on itself.
type appCapture struct {
	c    *proto.Client
	conn net.Conn
	name string
	take func([]int16, int)

	mu sync.Mutex
	// closed is the capture ended: nothing more reaches take, and a
	// recording's connection made since is closed at once.
	closed bool
	// recs are the recordings whose connections are open.
	recs []*appRec
	// mixing are the recordings whose sound is taken, and those ended
	// with sound still held.
	mixing []*appRec
	jobs   []appJob
	wake   chan struct{}
	acc    []int32
	out    []int16

	// opens is the worker's alone: each stream's recordings asked for
	// lately.
	opens map[uint32]appBudget
}

// appRec is a recording of one playback stream, the one recording its
// connection holds.
type appRec struct {
	input uint32
	conn  net.Conn
	// live is its stream checked: its sound is taken, from the uncork that
	// follows on.
	live bool
	// dead is its stream gone, the recording killed or moved, or its
	// connection closed: none of its sound is taken from then on.
	dead  bool
	queue []int16
	part  []byte
	last  time.Time
}

// appJob is what the worker does next: an event for a playback stream, a
// recording that ended, or the listing connection closed.
type appJob struct {
	event  proto.SubscriptionEventType
	input  uint32
	rec    *appRec
	closed bool
}

type appBudget struct {
	since time.Time
	n     int
	// refused is a recording of the stream refused, asked for again at a
	// ping once the span lapses.
	refused bool
}

// appStream is a playback stream as a check found it.
type appStream struct {
	client uint32
	props  proto.PropList
}

// same says whether two checks found one stream, not two given one index:
// by client and object.serial, which pipewire-pulse never gives twice, or
// where there's none, as on PulseAudio, by the whole property list.
func (a *appStream) same(b *appStream) bool {
	if a.client != b.client {
		return false
	}
	serial := propString(a.props, "object.serial")
	if serial != propString(b.props, "object.serial") {
		return false
	}
	return serial != "" || maps.EqualFunc(a.props, b.props, func(x, y proto.PropListEntry) bool { return bytes.Equal(x, y) })
}

// captureApp captures the app until ctx ends or the server stops
// answering.
func captureApp(ctx context.Context, name string, take func([]int16, int), problem func(string)) error {
	s := &appCapture{name: name, take: take, wake: make(chan struct{}, 1), opens: map[uint32]appBudget{}}
	c, conn, err := pulseConnect(s.heard)
	if err != nil {
		return errNoServer
	}
	s.c, s.conn = c, conn
	// Every connection closes as ctx ends, a recording's being opened too,
	// so no request waits out its time.
	stop := context.AfterFunc(ctx, s.shut)
	defer func() {
		stop()
		s.shut()
	}()
	// Subscribed before the first list, no stream is missed between them.
	if c.Request(&proto.Subscribe{Mask: proto.SubscriptionMaskSinkInput}, nil) != nil {
		return errServerLost
	}
	problem("")
	var inputs proto.GetSinkInputInfoListReply
	if c.Request(&proto.GetSinkInputInfoList{}, &inputs) != nil {
		return errServerLost
	}
	clients := map[uint32]proto.PropList{}
	for _, in := range inputs {
		app, err := soundAppOf(c, in, clients)
		if err != nil {
			return err
		}
		if app == "" || app != name {
			continue
		}
		if err := s.open(in.SinkInputIndex); err != nil {
			return err
		}
	}
	return s.work(ctx)
}

// shut ends the capture: nothing more reaches take, and every connection
// closes.
func (s *appCapture) shut() {
	s.mu.Lock()
	s.closed = true
	recs := s.recs
	s.recs = nil
	s.mu.Unlock()
	for _, r := range recs {
		_ = r.conn.Close()
	}
	_ = s.conn.Close()
}

// heard is the listing connection's reader handing on the server's
// events.
func (s *appCapture) heard(msg any) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closed {
		return
	}
	switch m := msg.(type) {
	case *proto.SubscribeEvent:
		if m.Event.GetFacility() == proto.EventSinkSinkInput {
			s.queue(appJob{event: m.Event.GetType(), input: m.Index})
		}
	case *proto.ConnectionClosed:
		s.queue(appJob{closed: true})
	}
}

// heardOn is a recording's connection's reader handing on what the server
// sent: what it says of a recording is of r, whatever index it names.
func (s *appCapture) heardOn(r *appRec, msg any) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closed {
		return
	}
	switch m := msg.(type) {
	case *proto.DataPacket:
		if !r.live || r.dead {
			return
		}
		now := time.Now()
		r.add(m.Data)
		r.last = now
		s.emit(now)
	case *proto.SubscribeEvent:
		// A recording whose stream went may be the default source's from
		// the next piece on: it's marked here, before that piece is read.
		// The listing connection's event ends it.
		if m.Event.GetFacility() == proto.EventSinkSinkInput && m.Event.GetType() == proto.EventRemove && m.Index == r.input {
			r.dead = true
		}
	case *proto.RecordStreamKilled, *proto.RecordStreamMoved, *proto.ConnectionClosed:
		// Killed, as PulseAudio's is as its stream moves to another output,
		// the stream staying; moved, which a recording on a stream is only
		// off it, as PipeWire's is to the default source as its stream
		// goes; or its connection gone.
		r.dead = true
		s.queue(appJob{rec: r})
	}
}

// queue hands the worker a job, under mu.
func (s *appCapture) queue(j appJob) {
	s.jobs = append(s.jobs, j)
	select {
	case s.wake <- struct{}{}:
	default:
	}
}

// work does the readers' jobs until ctx ends or the server stops
// answering.
func (s *appCapture) work(ctx context.Context) error {
	ping := time.NewTicker(time.Second)
	defer ping.Stop()
	flush := time.NewTicker(appFlush)
	defer flush.Stop()
	for {
		select {
		case <-ctx.Done():
			return nil
		case <-flush.C:
			s.mu.Lock()
			if !s.closed {
				s.emit(time.Now())
			}
			if appKept != nil {
				appKept(len(s.recs) + len(s.mixing) + len(s.opens))
			}
			s.mu.Unlock()
			continue
		case <-ping.C:
			// Only an end of file says the connection closed: a server that
			// hangs, or resets it, says nothing.
			if s.c.Request(&proto.GetServerInfo{}, &proto.GetServerInfoReply{}) != nil {
				return errServerLost
			}
			if err := s.retry(); err != nil {
				return err
			}
			continue
		case <-s.wake:
		}
		for {
			s.mu.Lock()
			jobs := s.jobs
			s.jobs = nil
			s.mu.Unlock()
			if len(jobs) == 0 {
				break
			}
			for _, j := range jobs {
				if err := s.do(j); err != nil {
					return err
				}
			}
		}
	}
}

func (s *appCapture) do(j appJob) error {
	switch {
	case j.closed:
		return errServerLost
	case j.rec != nil:
		// PulseAudio kills a recording as its stream moves to another
		// output, and the stream stays.
		s.release(j.rec)
		if s.recording(j.rec.input) != nil {
			return nil
		}
		return s.open(j.rec.input)
	case j.event == proto.EventRemove:
		// Every recording at the index goes at once, with whatever of its
		// stream's last moment its own connection hasn't read yet: one of
		// a stream given the index since is opened again at that one's new
		// event.
		delete(s.opens, j.input)
		s.mu.Lock()
		var gone []*appRec
		for _, r := range s.recs {
			if r.input == j.input {
				gone = append(gone, r)
			}
		}
		s.mu.Unlock()
		for _, r := range gone {
			s.release(r)
		}
		return nil
	default:
		// A new stream, or a change to one, its name's among them.
		return s.open(j.input)
	}
}

// recording is a stream's recording that isn't dead, if it has one.
func (s *appCapture) recording(input uint32) *appRec {
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, r := range s.recs {
		if r.input == input && !r.dead {
			return r
		}
	}
	return nil
}

// spend counts a recording of a stream about to be asked for, and says
// whether it may be.
func (s *appCapture) spend(input uint32) bool {
	b := s.opens[input]
	if now := time.Now(); now.Sub(b.since) > appOpenSpan {
		b = appBudget{since: now}
	}
	if b.n >= appOpens {
		b.refused = true
		s.opens[input] = b
		return false
	}
	b.n++
	s.opens[input] = b
	return true
}

// later has a stream the capture has no room for asked for again at a
// ping, once its span lapses.
func (s *appCapture) later(input uint32) {
	b := s.opens[input]
	b.refused = true
	s.opens[input] = b
}

// retry asks again after each stream the cap refused once its span has
// lapsed: the events that asked came within it, and none may come again.
func (s *appCapture) retry() error {
	var due []uint32
	for input, b := range s.opens {
		if b.refused && time.Since(b.since) > appOpenSpan {
			b.refused = false
			s.opens[input] = b
			due = append(due, input)
		}
	}
	for _, input := range due {
		if err := s.open(input); err != nil {
			return err
		}
	}
	return nil
}

// open records a playback stream if it plays under the app's name, and
// releases a recording of it that no longer does.
func (s *appCapture) open(input uint32) error {
	first, err := s.check(s.c, input)
	if err != nil {
		return err
	}
	// A recording ends with its stream's remove event, or its own killed
	// or moved: an event for a stream recorded asks only after its name.
	if old := s.recording(input); old != nil {
		if first != nil {
			return nil
		}
		s.release(old)
	}
	if first == nil {
		return nil
	}
	s.mu.Lock()
	held := len(s.recs)
	s.mu.Unlock()
	if held >= appMostRecs {
		s.later(input)
		return nil
	}
	// Counted only for a stream found playing under the name, so one gone
	// keeps no count its remove event has already cleared.
	if !s.spend(input) {
		return nil
	}
	return s.record(input)
}

// record makes a recording of a playback stream on a connection of its
// own. It opens corked and is taken from only once its stream, asked for
// again, is still the one it was and plays under the name: PipeWire opens a
// recording on a stream already gone on the default source, where it
// ignores the property, and an index may name another stream by then, the
// app's own next track among them. The connection hears the streams' events
// before it first asks, so a stream gone since is either found gone or
// heard of before the second answer.
func (s *appCapture) record(input uint32) error {
	r := &appRec{input: input}
	c, conn, err := pulseConnect(func(msg any) { s.heardOn(r, msg) })
	if err != nil {
		// A server that takes no more connections.
		s.later(input)
		return nil
	}
	s.mu.Lock()
	if s.closed {
		s.mu.Unlock()
		_ = conn.Close()
		return nil
	}
	r.conn = conn
	s.recs = append(s.recs, r)
	s.mu.Unlock()
	done := false
	defer func() {
		if !done {
			s.release(r)
		}
	}()
	if c.Request(&proto.Subscribe{Mask: proto.SubscriptionMaskSinkInput}, nil) != nil {
		return errServerLost
	}
	first, err := s.check(c, input)
	if err != nil || first == nil {
		return err
	}
	var reply proto.CreateRecordStreamReply
	if err := c.Request(&proto.CreateRecordStream{
		SampleSpec:         proto.SampleSpec{Format: proto.FormatInt16LE, Channels: 2, Rate: soundRate},
		ChannelMap:         proto.ChannelMap{proto.ChannelLeft, proto.ChannelRight},
		ChannelVolumes:     proto.ChannelVolumes{0x100, 0x100},
		SourceIndex:        proto.Undefined,
		BufferMaxLength:    proto.Undefined,
		BufferFragSize:     soundPiece,
		AdjustLatency:      true,
		Corked:             true,
		NoMove:             true,
		DirectOnInputIndex: input,
		Properties: proto.PropList{
			"media.name":         proto.PropListString("Screen share's sound"),
			"node.dont-fallback": proto.PropListString("true"),
		},
	}, &reply); err != nil {
		if refused(err) {
			return nil
		}
		return errServerLost
	}
	if reply.Rate != soundRate || reply.Channels != 2 || reply.Format != proto.FormatInt16LE {
		return nil
	}
	again, err := s.check(c, input)
	if err != nil {
		return err
	}
	s.mu.Lock()
	live := again != nil && first.same(again) && !r.dead
	if live {
		r.live = true
		s.mixing = append(s.mixing, r)
	}
	s.mu.Unlock()
	if !live {
		return nil
	}
	for _, req := range []proto.RequestArgs{
		&proto.FlushRecordStream{StreamIndex: reply.StreamIndex},
		&proto.CorkRecordStream{StreamIndex: reply.StreamIndex, Corked: false},
	} {
		if err := c.Request(req, nil); err != nil {
			if !refused(err) {
				return errServerLost
			}
			return nil
		}
	}
	done = true
	return nil
}

// check asks after a playback stream on a connection: as it is now, or nil
// where it's gone or doesn't play under the app's name.
func (s *appCapture) check(c *proto.Client, input uint32) (*appStream, error) {
	var in proto.GetSinkInputInfoReply
	if err := c.Request(&proto.GetSinkInputInfo{SinkInputIndex: input}, &in); err != nil {
		if refused(err) {
			return nil, nil
		}
		return nil, errServerLost
	}
	app, err := soundAppOf(c, &in, nil)
	if err != nil {
		return nil, err
	}
	// A stream with no name is no app's, whatever name was asked for.
	if app == "" || app != s.name {
		return nil, nil
	}
	return &appStream{client: in.ClientIndex, props: in.Properties}, nil
}

// release ends a recording by closing its connection, which frees it.
func (s *appCapture) release(r *appRec) {
	s.mu.Lock()
	r.dead = true
	held := slices.Contains(s.recs, r)
	s.recs = slices.DeleteFunc(s.recs, func(o *appRec) bool { return o == r })
	s.mu.Unlock()
	if held {
		_ = r.conn.Close()
	}
}

// add queues a piece of a recording's sound, under mu.
func (r *appRec) add(b []byte) {
	// A piece that splits a frame would swap the channels from there on.
	if len(r.part) > 0 {
		n := min(4-len(r.part), len(b))
		r.part = append(r.part, b[:n]...)
		b = b[n:]
		if len(r.part) < 4 {
			return
		}
		r.queue = append(r.queue, int16(binary.LittleEndian.Uint16(r.part)), int16(binary.LittleEndian.Uint16(r.part[2:])))
		r.part = r.part[:0]
	}
	whole := len(b) &^ 3
	for i := 0; i < whole; i += 2 {
		r.queue = append(r.queue, int16(binary.LittleEndian.Uint16(b[i:])))
	}
	r.part = append(r.part, b[whole:]...)
	if over := len(r.queue) - appMost; over > 0 {
		r.queue = r.queue[:copy(r.queue, r.queue[over:])]
	}
}

// emit hands take as much sound as every stream that played within
// appWait holds, each recording's mixed in, or all that's held where none
// did, under mu. A lone stream's goes on as it comes, so nothing is paced
// by this clock, which drifts from the server's.
func (s *appCapture) emit(now time.Time) {
	n := -1
	for _, r := range s.mixing {
		if !r.dead && !r.last.IsZero() && now.Sub(r.last) < appWait && (n < 0 || len(r.queue) < n) {
			n = len(r.queue)
		}
	}
	if n < 0 {
		n = 0
		for _, r := range s.mixing {
			n = max(n, len(r.queue))
		}
	}
	if n > 0 {
		s.acc = slices.Grow(s.acc[:0], n)[:n]
		clear(s.acc)
		for _, r := range s.mixing {
			k := min(n, len(r.queue))
			for i, v := range r.queue[:k] {
				s.acc[i] += int32(v)
			}
			r.queue = r.queue[:copy(r.queue, r.queue[k:])]
		}
		s.out = s.out[:0]
		for _, v := range s.acc {
			s.out = append(s.out, int16(max(-32768, min(32767, v))))
		}
		s.take(s.out, soundRate)
	}
	s.mixing = slices.DeleteFunc(s.mixing, func(r *appRec) bool { return r.dead && len(r.queue) == 0 })
}

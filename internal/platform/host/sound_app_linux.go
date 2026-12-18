//go:build !android

package host

import (
	"bytes"
	"context"
	"encoding/binary"
	"errors"
	"maps"
	"slices"
	"sync"
	"time"

	"github.com/jfreymuth/pulse/proto"
)

// Linux lists the apps playing from the server's playback streams and
// their clients, and reads an app's sound on a recording of each of its
// streams made directly on the stream (DirectOnInputIndex), naming no
// source: PulseAudio refuses the default monitor for a stream on another
// output. Each speaks on a connection of its own, kept current by the
// server's events for playback streams.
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
// PipeWire hands a recording whose stream is gone to the default source,
// a member's microphone: as the stream ends, and when it ended before the
// recording opened. So each recording is opened corked, NoMove and with
// node.dont-fallback; its stream is asked for once it's open, and it is
// taken from only if that is still the stream it was, playing under the
// name; and none of its sound is taken once the server says its stream
// went, or the recording was killed or moved, from the next piece on the
// wire. A recording whose index the server gives another is read no more,
// nor is the other, since a notice at it could be either's. A stream is
// asked for again at each change event, which a change of its name comes
// with.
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

// appCapture is one connection's capture of an app. Its reader marks
// what the server says at once, under mu, ordered with the pieces around
// it on the wire, and leaves what needs a request to the worker, through
// jobs: a request from the reader would wait on itself.
type appCapture struct {
	c    *proto.Client
	name string
	take func([]int16, int)

	mu sync.Mutex
	// closed is the capture ended: nothing more reaches take.
	closed bool
	// recs are the recordings the server holds for the capture, by index.
	recs map[uint32]*appRec
	// early is what the server said of a recording whose create's reply
	// the worker hadn't yet read, by its index: killed (true) or moved.
	early map[uint32]bool
	// opening is the recording being opened, from before its stream is
	// first asked for, so a remove event for it ends the attempt.
	opening *appRec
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

// appRec is a recording of one playback stream.
type appRec struct {
	input, index uint32
	// live is its stream checked: its sound is taken, from the uncork that
	// follows on.
	live bool
	// dead is its stream gone, or the recording killed or moved: none of
	// its sound is taken from then on.
	dead bool
	// killed is the recording ended by the server: there's nothing to
	// delete.
	killed bool
	queue  []int16
	part   []byte
	last   time.Time
}

// appJob is what the worker does next: an event for a playback stream, or
// a stream to ask after again as one, a recording that ended, or the
// connection closed.
type appJob struct {
	event  proto.SubscriptionEventType
	input  uint32
	rec    *appRec
	closed bool
}

type appBudget struct {
	since time.Time
	n     int
	// refused is a recording of the stream refused in the span, asked for
	// again once it lapses.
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

// captureApp captures the app on one connection, until ctx ends or the
// server stops answering.
func captureApp(ctx context.Context, name string, take func([]int16, int), problem func(string)) error {
	s := &appCapture{
		name: name, take: take, wake: make(chan struct{}, 1),
		recs: map[uint32]*appRec{}, early: map[uint32]bool{}, opens: map[uint32]appBudget{},
	}
	c, conn, err := pulseConnect(s.heard)
	if err != nil {
		return errNoServer
	}
	s.c = c
	stop := context.AfterFunc(ctx, func() { _ = conn.Close() })
	defer func() {
		stop()
		s.mu.Lock()
		s.closed = true
		s.mu.Unlock()
		_ = conn.Close()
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

// heard is the connection's reader handing on what the server sent.
func (s *appCapture) heard(msg any) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closed {
		return
	}
	switch m := msg.(type) {
	case *proto.DataPacket:
		r := s.recs[m.StreamIndex]
		if r == nil || !r.live || r.dead {
			return
		}
		now := time.Now()
		r.add(m.Data)
		r.last = now
		s.emit(now)
	case *proto.SubscribeEvent:
		if m.Event.GetFacility() != proto.EventSinkSinkInput {
			return
		}
		// A recording whose stream went may be the default source's from
		// the next piece on: it's marked here, before that piece is read,
		// not when the worker comes to it.
		if m.Event.GetType() == proto.EventRemove {
			for _, r := range s.recs {
				if r.input == m.Index {
					r.dead = true
				}
			}
			if s.opening != nil && s.opening.input == m.Index {
				s.opening.dead = true
			}
		}
		s.queue(appJob{event: m.Event.GetType(), input: m.Index})
	case *proto.RecordStreamKilled:
		s.ended(m.StreamIndex, true)
	case *proto.RecordStreamMoved:
		// A recording on a stream is moved only off it, as PipeWire moves
		// one whose stream went to the default source.
		s.ended(m.StreamIndex, false)
	case *proto.ConnectionClosed:
		s.queue(appJob{closed: true})
	}
}

// ended marks a recording the server killed or moved, under mu.
func (s *appCapture) ended(index uint32, killed bool) {
	r := s.recs[index]
	if r == nil {
		// The worker has yet to read its create's reply, which came first.
		s.early[index] = s.early[index] || killed
		return
	}
	r.dead = true
	if killed {
		r.killed = true
		delete(s.recs, index)
	}
	s.queue(appJob{rec: r})
}

// queue hands the worker a job, under mu.
func (s *appCapture) queue(j appJob) {
	s.jobs = append(s.jobs, j)
	select {
	case s.wake <- struct{}{}:
	default:
	}
}

// work does the reader's jobs until ctx ends or the server stops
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
				appKept(len(s.recs) + len(s.early) + len(s.mixing) + len(s.opens))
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
		// Killed or moved: PulseAudio kills a recording as its stream moves
		// to another output, and the stream stays.
		if err := s.release(j.rec); err != nil {
			return err
		}
		if s.recording(j.rec.input) != nil {
			return nil
		}
		return s.open(j.rec.input)
	case j.event == proto.EventRemove:
		delete(s.opens, j.input)
		s.mu.Lock()
		var gone []*appRec
		for _, r := range s.recs {
			if r.input == j.input && r.dead {
				gone = append(gone, r)
			}
		}
		s.mu.Unlock()
		for _, r := range gone {
			if err := s.release(r); err != nil {
				return err
			}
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
// releases a recording of it that no longer does. A new recording opens
// corked and is taken from only once its stream, asked for again, is
// still the one it was and plays under the name: PipeWire opens a
// recording on a stream already gone on the default source, where it
// ignores the property, and an index may name another stream by then, the
// app's own next track among them.
func (s *appCapture) open(input uint32) error {
	r := &appRec{input: input}
	s.mu.Lock()
	s.opening = r
	s.mu.Unlock()
	defer func() {
		s.mu.Lock()
		if s.opening == r {
			s.opening = nil
		}
		s.mu.Unlock()
	}()
	first, err := s.check(input)
	if err != nil {
		return err
	}
	// A recording ends with its stream's remove event, or its own killed
	// or moved: an event for a stream recorded asks only after its name.
	if old := s.recording(input); old != nil {
		if first != nil {
			return nil
		}
		if err := s.release(old); err != nil {
			return err
		}
	}
	// Counted only for a stream found playing under the name, so one gone
	// keeps no count its remove event has already cleared.
	if first == nil || !s.spend(input) {
		return nil
	}
	var reply proto.CreateRecordStreamReply
	if err := s.c.Request(&proto.CreateRecordStream{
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
	s.mu.Lock()
	r.index = reply.StreamIndex
	// A server that gives an index again while the capture holds a
	// recording at it leaves no telling which of the two a notice at it is
	// for, one read before this reply among them: neither is read, the new
	// one holds the index until its one delete, so a late notice lands on
	// it, and both streams are asked for again.
	if old := s.recs[r.index]; old != nil {
		old.dead, r.dead = true, true
		s.recs[r.index] = r
		s.mixing = slices.DeleteFunc(s.mixing, func(m *appRec) bool { return m == old })
		s.queue(appJob{event: proto.EventChange, input: r.input})
		if old.input != r.input {
			s.queue(appJob{event: proto.EventChange, input: old.input})
		}
		s.mu.Unlock()
		return s.release(r)
	}
	killed, early := s.early[r.index]
	delete(s.early, r.index)
	if early {
		r.dead, r.killed = true, killed
		s.queue(appJob{rec: r})
	}
	if !r.killed {
		s.recs[r.index] = r
	}
	s.mu.Unlock()
	if early {
		return nil
	}
	if reply.Rate != soundRate || reply.Channels != 2 || reply.Format != proto.FormatInt16LE {
		return s.release(r)
	}
	again, err := s.check(input)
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
		return s.release(r)
	}
	for _, req := range []proto.RequestArgs{
		&proto.FlushRecordStream{StreamIndex: r.index},
		&proto.CorkRecordStream{StreamIndex: r.index, Corked: false},
	} {
		if err := s.c.Request(req, nil); err != nil {
			if !refused(err) {
				return errServerLost
			}
			return s.release(r)
		}
	}
	return nil
}

// check asks after a playback stream: as it is now, or nil where it's
// gone or doesn't play under the app's name.
func (s *appCapture) check(input uint32) (*appStream, error) {
	var in proto.GetSinkInputInfoReply
	if err := s.c.Request(&proto.GetSinkInputInfo{SinkInputIndex: input}, &in); err != nil {
		if refused(err) {
			return nil, nil
		}
		return nil, errServerLost
	}
	app, err := soundAppOf(s.c, &in, nil)
	if err != nil {
		return nil, err
	}
	// A stream with no name is no app's, whatever name was asked for.
	if app == "" || app != s.name {
		return nil, nil
	}
	return &appStream{client: in.ClientIndex, props: in.Properties}, nil
}

// release deletes a recording the server still holds for the capture.
// One it killed, or one already deleted, is left alone: PipeWire gives a
// freed index to the next recording, which a late delete would end.
func (s *appCapture) release(r *appRec) error {
	s.mu.Lock()
	r.dead = true
	held := s.recs[r.index] == r
	s.mu.Unlock()
	if !held {
		return nil
	}
	err := s.c.Request(&proto.DeleteRecordStream{StreamIndex: r.index}, nil)
	s.mu.Lock()
	if s.recs[r.index] == r {
		delete(s.recs, r.index)
	}
	s.mu.Unlock()
	if err != nil && !refused(err) {
		return errServerLost
	}
	return nil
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

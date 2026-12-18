//go:build !android

package host

import (
	"context"
	"fmt"
	"maps"
	"net"
	"slices"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/jfreymuth/pulse/proto"
)

// The stand-in's playback streams, as an app's capture sees a server's:
// clients with their properties, streams each playing a signal of its
// own, a microphone as the default source, and recordings made directly
// on a stream, which end as PulseAudio's or PipeWire's do in the mode the
// stand-in is given.
//
// A signal is a stream's place in frames, counted in a band of its own:
// its left the ones, its right the thousands. So every sample a capture
// hands on says whose it is, and every frame where in its stream it was.
const (
	bandGame  = 1000
	bandGame2 = 2000
	bandMusic = 6000
	bandMic   = -20000
	// The app's sound is one of its streams, or two of them mixed;
	// another app's, or the microphone's, mixed with them or not, falls
	// outside.
	gameLowest, gameHighest = bandGame, bandGame + bandGame2 + 2*999
	// standInPiece is the frames a stream sends at a time, 5 ms.
	standInPiece = 240
)

// standInMode is how the stand-in's recordings on streams end.
type standInMode struct {
	// PulseAudio's: a recording is killed as its stream ends, before the
	// stream's remove event, and as it moves to another output; one on a
	// stream already gone is refused.
	killOnEnd, killOnMove, refuseGone bool
	// PipeWire's, each where it holds to them: NoMove keeps a recording
	// whose stream ended linked to nothing, and node.dont-fallback=true
	// refuses one on a stream already gone. Where it doesn't, the recording
	// goes to the microphone, and says so after the remove event.
	noMove, noFallback bool
	// lag is how long PipeWire's events come after what they tell of,
	// the microphone's sound reaching a recording moved to it meanwhile.
	lag time.Duration
	// movedFirst tells a recording it moved before the microphone's sound
	// comes on it; micAfterEvent moves it as the remove event goes, sending
	// the event and the microphone's sound in one write.
	movedFirst, micAfterEvent bool
	// reuse gives a freed recording's index to the next, as PipeWire does.
	reuse bool
	// ignoreCork sends on a recording corked as on one that runs.
	ignoreCork bool
	// serials gives each stream an object.serial no other stream gets, as
	// pipewire-pulse does; PulseAudio, and an older PipeWire, give none.
	serials bool
	// killMade and moveMade kill, or move to the microphone, that many of
	// the recordings made next, the notice in the same write as the
	// create's reply.
	killMade, moveMade int
	// lumps serves a connection's third recording, and those after it,
	// late, standInLump at a time, as pipewire-pulse 1.4.2 does.
	lumps bool
}

// standInLump is how much of a recording's sound the lumps mode holds
// before it sends it.
const standInLump = 300 * time.Millisecond

var (
	standInPulseAudio = standInMode{killOnEnd: true, killOnMove: true, refuseGone: true}
	standInPipeWire   = standInMode{noMove: true, noFallback: true, lag: 50 * time.Millisecond, reuse: true, serials: true, lumps: true}
	// A PipeWire that ignores the property, its events lagging or not;
	// NoMove; or tells of the move before the microphone's sound comes.
	standInPipeWireNoProperty       = standInMode{noMove: true, lag: 50 * time.Millisecond, reuse: true, serials: true}
	standInPipeWireNoPropertyAtOnce = standInMode{noMove: true, reuse: true, serials: true}
	standInPipeWireNoCork           = standInMode{noMove: true, lag: 50 * time.Millisecond, reuse: true, ignoreCork: true, serials: true}
	standInPipeWireNoNoMove         = standInMode{noFallback: true, micAfterEvent: true, reuse: true, serials: true}
	standInPipeWireMovedFirst       = standInMode{noFallback: true, movedFirst: true, lag: 50 * time.Millisecond, reuse: true, serials: true}
)

// noSerials is a mode as an older PipeWire's, its streams with no serial.
func noSerials(m standInMode) standInMode {
	m.serials = false
	return m
}

// standInApps is the stand-in's playback streams, under its mu.
type standInApps struct {
	mode    standInMode
	hook    func(at string, input uint32)
	period  time.Duration
	ticking bool
	clients map[uint32]proto.PropList
	inputs  map[uint32]*standInInput
	next    uint32
	serial  uint32
	mic     standInInput
	all     []*standInConn
	lagged  chan standInLater
	facts   standInFacts
}

// standInFacts is what the stand-in did, for the tests to hold it to.
type standInFacts struct {
	// creates are the recordings on streams asked for, as asked.
	creates []standInRec
	// The recordings refused; deleted by their client, or with its
	// connection as it closed; and killed.
	refused, deleted, killed int
	// lists and infos count the lists of streams asked for, and the
	// streams asked after one by one.
	lists, infos int
	// micLinked counts the recordings ever linked to the microphone.
	micLinked int
	// sent is the frames sent on recordings, by their signal's band.
	sent map[int]int
	// told is the streams whose end, or another stream at their index,
	// the stand-in's events told of; newAt when each stream's coming was.
	told  map[uint32]bool
	newAt map[uint32]time.Time
}

type standInInput struct {
	index, client, sink, serial uint32
	props                       proto.PropList
	band, n                     int
	corked                      bool
}

// What a recording records.
const (
	fromStream = iota
	fromMic
	fromNothing
)

type standInRec struct {
	conn           *standInConn
	index, input   uint32
	from           int
	corked, noMove bool
	props          proto.PropList
	// nth is how many recordings its connection held as it was made; held
	// is what the lumps mode holds of its sound, since the first of it.
	nth       int
	held      [][]byte
	heldSince time.Time
}

// standInConn is a connection to the stand-in: its writes, each one
// write of whole packets, and, under the stand-in's mu, its recordings on
// streams and whether it's subscribed.
type standInConn struct {
	c   net.Conn
	wmu sync.Mutex

	subscribed, app bool
	recs            map[uint32]*standInRec
	next            uint32
	// checks are the streams recorded on whose next GetSinkInputInfo is
	// the capture's check.
	checks map[uint32]bool
}

type standInLater struct {
	due time.Time
	f   func()
}

func newStandInApps() standInApps {
	return standInApps{
		period: 5 * time.Millisecond, next: 100,
		clients: map[uint32]proto.PropList{}, inputs: map[uint32]*standInInput{},
		mic:    standInInput{band: bandMic},
		lagged: make(chan standInLater, 1024),
		facts:  standInFacts{sent: map[int]int{}, told: map[uint32]bool{}, newAt: map[uint32]time.Time{}},
	}
}

func (sc *standInConn) write(msgs ...[]byte) error {
	sc.wmu.Lock()
	defer sc.wmu.Unlock()
	_, err := sc.c.Write(slices.Concat(msgs...))
	return err
}

func (s *pulseStandIn) joined(c net.Conn) *standInConn {
	sc := &standInConn{c: c, recs: map[uint32]*standInRec{}, checks: map[uint32]bool{}}
	s.mu.Lock()
	s.all = append(s.all, sc)
	s.mu.Unlock()
	return sc
}

func (s *pulseStandIn) left(sc *standInConn) {
	s.mu.Lock()
	s.all = slices.DeleteFunc(s.all, func(o *standInConn) bool { return o == sc })
	s.facts.deleted += len(sc.recs)
	s.mu.Unlock()
}

// piece is a stream's next 5 ms of its signal.
func (in *standInInput) piece() []byte {
	b := make([]byte, 4*standInPiece)
	for i := range standInPiece {
		putSample(b[4*i:], in.band+in.n%1000)
		putSample(b[4*i+2:], in.band+in.n/1000%1000)
		in.n++
	}
	return b
}

func putSample(b []byte, v int) {
	u := uint16(int16(v))
	b[0], b[1] = byte(u), byte(u>>8)
}

func refusal(tag uint32, e proto.Error) []byte {
	return command(proto.OpError, tag, &struct{ Code uint32 }{uint32(e)})
}

func eventFrame(t proto.SubscriptionEventType, x uint32) []byte {
	return command(proto.OpSubscribeEvent, 0xFFFFFFFF, &proto.SubscribeEvent{Event: proto.EventSinkSinkInput | t, Index: x})
}

func movedFrame(r *standInRec) []byte {
	return command(proto.OpRecordStreamMoved, 0xFFFFFFFF, &proto.RecordStreamMoved{
		StreamIndex: r.index, DestIndex: 99, DestName: "mic", BufferMaxLength: 1 << 16, BufferFragSize: 4 * standInPiece})
}

func killedFrame(r *standInRec) []byte {
	return command(proto.OpRecordStreamKilled, 0xFFFFFFFF, &proto.RecordStreamKilled{StreamIndex: r.index})
}

// inputInfo is a stream's info, under mu.
func (s *pulseStandIn) inputInfo(in *standInInput) *proto.GetSinkInputInfoReply {
	props := maps.Clone(in.props)
	if s.mode.serials {
		props["object.serial"] = str(strconv.FormatUint(uint64(in.serial), 10))
	}
	return &proto.GetSinkInputInfoReply{
		SinkInputIndex: in.index, MediaName: "track", ModuleIndex: proto.Undefined, ClientIndex: in.client, SinkIndex: in.sink,
		SampleSpec: proto.SampleSpec{Format: proto.FormatInt16LE, Channels: 2, Rate: soundRate}, ChannelMap: proto.ChannelMap{1, 2},
		ChannelVolumes: proto.ChannelVolumes{0x10000, 0x10000}, Driver: "stand-in", Properties: props,
	}
}

// serveApp answers the requests about playback streams and recordings on
// them, and says whether it did.
func (s *pulseStandIn) serveApp(sc *standInConn, op, tag uint32, args []any) bool {
	switch op {
	case proto.OpSubscribe:
		s.at("subscribe", proto.Undefined)
		s.mu.Lock()
		sc.subscribed = true
		_ = sc.write(command(proto.OpReply, tag))
		s.mu.Unlock()
	case proto.OpGetSinkInputInfoList:
		s.mu.Lock()
		s.facts.lists++
		var list []any
		for _, x := range slices.Sorted(maps.Keys(s.inputs)) {
			list = append(list, s.inputInfo(s.inputs[x]))
		}
		_ = sc.write(command(proto.OpReply, tag, list...))
		s.mu.Unlock()
	case proto.OpGetSinkInputInfo:
		x, _ := args[0].(uint32)
		s.mu.Lock()
		s.facts.infos++
		if in := s.inputs[x]; in == nil {
			_ = sc.write(refusal(tag, proto.ErrNoSuchEntity))
		} else {
			_ = sc.write(command(proto.OpReply, tag, s.inputInfo(in)))
		}
		check := sc.checks[x]
		delete(sc.checks, x)
		s.mu.Unlock()
		if check {
			s.at("checked", x)
		}
	case proto.OpGetClientInfo:
		x, _ := args[0].(uint32)
		s.mu.Lock()
		if p, ok := s.clients[x]; !ok {
			_ = sc.write(refusal(tag, proto.ErrNoSuchEntity))
		} else {
			_ = sc.write(command(proto.OpReply, tag, &proto.GetClientInfoReply{ClientIndex: x, ModuleIndex: proto.Undefined, Driver: "stand-in", Properties: p}))
		}
		s.mu.Unlock()
	case proto.OpCreateRecordStream:
		if len(args) < 18 || args[17] == uint32(proto.Undefined) {
			return false
		}
		s.createOn(sc, tag, args)
	case proto.OpCorkRecordStream, proto.OpFlushRecordStream, proto.OpDeleteRecordStream:
		index, _ := args[0].(uint32)
		s.mu.Lock()
		if !sc.app {
			s.mu.Unlock()
			return false
		}
		r := sc.recs[index]
		if r == nil {
			_ = sc.write(refusal(tag, proto.ErrNoSuchEntity))
			s.mu.Unlock()
			return true
		}
		msgs := [][]byte{command(proto.OpReply, tag)}
		switch op {
		case proto.OpCorkRecordStream:
			r.corked, _ = args[1].(bool)
			// A recording that runs gets its source's sound at once.
			msgs = append(msgs, s.pieceFor(r)...)
		case proto.OpDeleteRecordStream:
			delete(sc.recs, index)
			s.facts.deleted++
		}
		_ = sc.write(msgs...)
		s.mu.Unlock()
		if op == proto.OpCorkRecordStream && !r.corked {
			s.at("uncorked", r.input)
		}
	default:
		return false
	}
	return true
}

// createOn makes a recording on a stream, or on the microphone where the
// stream is gone and the mode lets it fall back.
func (s *pulseStandIn) createOn(sc *standInConn, tag uint32, args []any) {
	x, _ := args[17].(uint32)
	s.at("create", x)
	s.mu.Lock()
	r := &standInRec{conn: sc, input: x, nth: len(sc.recs)}
	r.corked, _ = args[5].(bool)
	r.noMove, _ = args[12].(bool)
	r.props, _ = args[16].(proto.PropList)
	s.facts.creates = append(s.facts.creates, *r)
	sc.app = true
	switch {
	case s.inputs[x] != nil:
		r.from = fromStream
	case s.mode.refuseGone, s.mode.noFallback && propString(r.props, "node.dont-fallback") == "true":
		s.facts.refused++
		_ = sc.write(refusal(tag, proto.ErrNoSuchEntity))
		s.mu.Unlock()
		s.at("created", x)
		return
	default:
		r.from = fromMic
		s.facts.micLinked++
	}
	switch {
	case s.mode.reuse:
		for sc.recs[r.index] != nil {
			r.index++
		}
	default:
		r.index = sc.next
		sc.next++
	}
	sc.recs[r.index] = r
	sc.checks[x] = true
	msgs := [][]byte{command(proto.OpReply, tag, &proto.CreateRecordStreamReply{
		StreamIndex: r.index, SourceOutputIndex: 500 + r.index, BufferMaxLength: 1 << 16, BufferFragSize: 4 * standInPiece,
		SampleSpec: proto.SampleSpec{Format: proto.FormatInt16LE, Channels: 2, Rate: soundRate}, ChannelMap: proto.ChannelMap{1, 2},
		SourceIndex: standInSinks["speakers"], SourceName: "speakers.monitor",
	})}
	switch {
	case s.mode.killMade > 0:
		s.mode.killMade--
		delete(sc.recs, r.index)
		s.facts.killed++
		msgs = append(msgs, killedFrame(r))
	case s.mode.moveMade > 0:
		s.mode.moveMade--
		r.from = fromMic
		s.facts.micLinked++
		msgs = append(msgs, movedFrame(r))
	}
	if sc.recs[r.index] == r {
		msgs = append(msgs, s.pieceFor(r)...)
	}
	_ = sc.write(msgs...)
	s.mu.Unlock()
	s.at("created", x)
}

// source is what a recording records now, if it plays.
func (s *pulseStandIn) source(r *standInRec) *standInInput {
	var in *standInInput
	switch r.from {
	case fromStream:
		in = s.inputs[r.input]
	case fromMic:
		in = &s.mic
	}
	if in == nil || in.corked || (r.corked && !s.mode.ignoreCork) {
		return nil
	}
	return in
}

// pieceFor is a recording's next piece, sent out of the clock's turn,
// under mu.
func (s *pulseStandIn) pieceFor(r *standInRec) [][]byte {
	in := s.source(r)
	if in == nil {
		return nil
	}
	s.facts.sent[in.band] += standInPiece
	return [][]byte{frame(r.index, in.piece())}
}

// tick plays every stream, and sends each recording its source's piece,
// each period.
func (s *pulseStandIn) tick(period time.Duration) {
	t := time.NewTicker(period)
	defer t.Stop()
	for {
		select {
		case <-s.done:
			return
		case <-t.C:
		}
		s.mu.Lock()
		pieces := map[*standInInput][]byte{}
		piece := func(in *standInInput) []byte {
			p, ok := pieces[in]
			if !ok {
				p = in.piece()
				pieces[in] = p
			}
			return p
		}
		for _, in := range s.inputs {
			if !in.corked {
				piece(in)
			}
		}
		piece(&s.mic)
		for _, sc := range s.all {
			var msgs [][]byte
			for _, r := range sc.recs {
				in := s.source(r)
				if in == nil {
					continue
				}
				s.facts.sent[in.band] += standInPiece
				if !s.mode.lumps || r.nth < 2 {
					msgs = append(msgs, frame(r.index, piece(in)))
					continue
				}
				if len(r.held) == 0 {
					r.heldSince = time.Now()
				}
				r.held = append(r.held, frame(r.index, piece(in)))
				if time.Since(r.heldSince) >= standInLump {
					msgs = append(msgs, r.held...)
					r.held = nil
				}
			}
			if len(msgs) > 0 {
				_ = sc.write(msgs...)
			}
		}
		s.mu.Unlock()
	}
}

// runLater runs what announce put off, in order, under mu.
func (s *pulseStandIn) runLater() {
	for {
		select {
		case <-s.done:
			return
		case l := <-s.lagged:
			select {
			case <-s.done:
				return
			case <-time.After(time.Until(l.due)):
			}
			s.mu.Lock()
			l.f()
			s.mu.Unlock()
		}
	}
}

// announce runs f, which tells the clients something, at once or after
// the mode's lag, in the order asked, under mu.
func (s *pulseStandIn) announce(f func()) {
	if s.mode.lag == 0 {
		f()
		return
	}
	s.lagged <- standInLater{time.Now().Add(s.mode.lag), f}
}

func (s *pulseStandIn) broadcast(msgs ...[]byte) {
	for _, sc := range s.all {
		if sc.subscribed {
			_ = sc.write(msgs...)
		}
	}
}

func (s *pulseStandIn) setMode(m standInMode) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.mode = m
}

func (s *pulseStandIn) setPeriod(d time.Duration) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.period = d
}

// setHook has f called as a capture's recording on a stream reaches a
// point: its create asked for, and answered; its check answered; it
// uncorked; and as any connection asks to hear the server's events,
// before it does, with no stream.
func (s *pulseStandIn) setHook(f func(at string, input uint32)) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.hook = f
}

func (s *pulseStandIn) at(point string, input uint32) {
	s.mu.Lock()
	f := s.hook
	s.mu.Unlock()
	if f != nil {
		f(point, input)
	}
}

func (s *pulseStandIn) client(p proto.PropList) uint32 {
	s.mu.Lock()
	defer s.mu.Unlock()
	x := uint32(10 + len(s.clients))
	s.clients[x] = p
	return x
}

// add starts a stream of a client's, playing a band's signal.
func (s *pulseStandIn) add(client uint32, band int, props proto.PropList) uint32 {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.next++
	s.addLocked(s.next, client, band, props)
	return s.next
}

// addAt starts a stream at an index of the stand-in's choosing, as one
// that takes a gone stream's.
func (s *pulseStandIn) addAt(x, client uint32, band int, props proto.PropList) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.addLocked(x, client, band, props)
}

func (s *pulseStandIn) addLocked(x, client uint32, band int, props proto.PropList) {
	if props == nil {
		props = proto.PropList{}
	}
	s.serial++
	s.inputs[x] = &standInInput{index: x, client: client, sink: 1, serial: s.serial, props: props, band: band}
	if !s.ticking {
		s.ticking = true
		go s.tick(s.period)
	}
	s.announce(func() {
		s.facts.newAt[x] = time.Now()
		s.broadcast(eventFrame(proto.EventNew, x))
	})
}

// end ends a stream, its recordings going as the mode has them go.
func (s *pulseStandIn) end(x uint32) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.inputs[x] == nil {
		return
	}
	delete(s.inputs, x)
	var moving []*standInRec
	for _, sc := range s.all {
		var now [][]byte
		for _, r := range sc.recs {
			if r.input != x || r.from != fromStream {
				continue
			}
			switch {
			case s.mode.killOnEnd:
				now = append(now, killedFrame(r))
				delete(sc.recs, r.index)
				s.facts.killed++
			case s.mode.noMove && r.noMove:
				r.from = fromNothing
			case s.mode.micAfterEvent:
				moving = append(moving, r)
			default:
				r.from = fromMic
				s.facts.micLinked++
				if s.mode.movedFirst {
					now = append(now, movedFrame(r))
				} else {
					moving = append(moving, r)
				}
			}
		}
		if len(now) > 0 {
			_ = sc.write(now...)
		}
	}
	s.announce(func() {
		s.facts.told[x] = true
		for _, sc := range s.all {
			var msgs [][]byte
			if sc.subscribed {
				msgs = append(msgs, eventFrame(proto.EventRemove, x))
			}
			for _, r := range moving {
				if r.conn != sc || sc.recs[r.index] != r {
					continue
				}
				if s.mode.micAfterEvent {
					r.from = fromMic
					s.facts.micLinked++
					for range 4 {
						msgs = append(msgs, s.pieceFor(r)...)
					}
				}
				msgs = append(msgs, movedFrame(r))
			}
			if len(msgs) > 0 {
				_ = sc.write(msgs...)
			}
		}
	})
}

// move moves a stream to another output.
func (s *pulseStandIn) move(x uint32) {
	s.mu.Lock()
	defer s.mu.Unlock()
	in := s.inputs[x]
	if in == nil {
		return
	}
	in.sink++
	if s.mode.killOnMove {
		for _, sc := range s.all {
			var now [][]byte
			for _, r := range sc.recs {
				if r.input == x && r.from == fromStream {
					now = append(now, killedFrame(r))
					delete(sc.recs, r.index)
					s.facts.killed++
				}
			}
			if len(now) > 0 {
				_ = sc.write(now...)
			}
		}
	}
	s.announce(func() { s.broadcast(eventFrame(proto.EventChange, x)) })
}

// cork pauses a stream, or plays it again.
func (s *pulseStandIn) cork(x uint32, corked bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if in := s.inputs[x]; in != nil {
		in.corked = corked
		s.announce(func() { s.broadcast(eventFrame(proto.EventChange, x)) })
	}
}

// replace gives a stream's index to another client's stream, its
// recordings getting the new one's sound, as a server would whose index
// comes back while a capture asks after it.
func (s *pulseStandIn) replace(x, client uint32, band int) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if in := s.inputs[x]; in != nil {
		s.serial++
		in.client, in.band, in.n, in.serial = client, band, 0, s.serial
		s.announce(func() {
			s.facts.told[x] = true
			s.broadcast(eventFrame(proto.EventRemove, x), eventFrame(proto.EventNew, x))
		})
	}
}

// rename has a stream play under a name of its own, and a band's signal,
// the stream the same one: told as a change.
func (s *pulseStandIn) rename(x uint32, name string, band int) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if in := s.inputs[x]; in != nil {
		in.props = maps.Clone(in.props)
		in.props["application.name"] = str(name)
		in.band, in.n = band, 0
		s.announce(func() { s.broadcast(eventFrame(proto.EventChange, x)) })
	}
}

// retitle changes a property of a stream's other than its name, as a
// player's next title, told as a change.
func (s *pulseStandIn) retitle(x uint32, title string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if in := s.inputs[x]; in != nil {
		in.props = maps.Clone(in.props)
		in.props["media.title"] = str(title)
		s.announce(func() { s.broadcast(eventFrame(proto.EventChange, x)) })
	}
}

// change tells of a change to a stream that changes nothing a capture
// asks after, as its volume's.
func (s *pulseStandIn) change(x uint32) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.announce(func() { s.broadcast(eventFrame(proto.EventChange, x)) })
}

// waitSent waits, from the stand-in's side, as a hook does, until it has
// sent n frames of a band's signal on recordings.
func (s *pulseStandIn) waitSent(band, n int) {
	end := time.Now().Add(5 * time.Second)
	for {
		var sent int
		s.fact(func(f *standInFacts) { sent = f.sent[band] })
		if sent >= n {
			return
		}
		if time.Now().After(end) {
			s.t.Errorf("the stand-in sent %d frames of band %d in 5 s, not %d", sent, band, n)
			return
		}
		time.Sleep(time.Millisecond)
	}
}

func (s *pulseStandIn) fact(f func(*standInFacts)) {
	s.mu.Lock()
	defer s.mu.Unlock()
	f(&s.facts)
}

// recordingsOn counts the recordings asked for on a stream that the
// stand-in still holds, and those of them on the microphone.
func (s *pulseStandIn) recordingsOn(x uint32) (n, mic int) {
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, sc := range s.all {
		for _, r := range sc.recs {
			if r.input == x {
				n++
				if r.from == fromMic {
					mic++
				}
			}
		}
	}
	return n, mic
}

// connected counts the connections open to the stand-in.
func (s *pulseStandIn) connected() int {
	s.mu.Lock()
	defer s.mu.Unlock()
	return len(s.all)
}

func str(s string) proto.PropListEntry { return proto.PropListString(s) }

// startCapture runs CaptureApp until the test ends, or until the stop it
// returns, which fails the test unless the capture returns nil at once,
// or if a problem it heard names the app.
func startCapture(t *testing.T, name string) (*heard, func()) {
	h := &heard{}
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan error, 1)
	go func() { done <- CaptureApp(ctx, name, h.take, h.problem) }()
	stop := sync.OnceFunc(func() {
		cancel()
		select {
		case err := <-done:
			if err != nil {
				t.Errorf("the capture ended with %v", err)
			}
		case <-time.After(time.Second):
			t.Errorf("the capture went on a second after its context ended")
		}
		h.mu.Lock()
		defer h.mu.Unlock()
		for _, p := range h.problems {
			if strings.Contains(p, name) || (p != "" && p != errNoServer.Error() && p != errServerLost.Error()) {
				t.Errorf("the capture's problem %q isn't one of its fixed ones", p)
			}
		}
	})
	t.Cleanup(stop)
	return h, stop
}

// strays are the samples a capture of Game handed on that aren't Game's:
// how many, and the first few.
func strays(h *heard) (int, []int16) {
	h.mu.Lock()
	defer h.mu.Unlock()
	var n int
	var some []int16
	for _, v := range h.frames {
		if v < gameLowest || v > gameHighest {
			if n++; len(some) < 8 {
				some = append(some, v)
			}
		}
	}
	return n, some
}

// inBand counts the samples in a stream's band.
func inBand(h *heard, band int) int {
	h.mu.Lock()
	defer h.mu.Unlock()
	n := 0
	for _, v := range h.frames {
		if int(v) >= band && int(v) < band+1000 {
			n++
		}
	}
	return n
}

// inOrder says whether frames are a stream's signal, each frame of it
// once and in order.
func inOrder(pcm []int16, band int) error {
	last := -1
	for i := 0; i+1 < len(pcm); i += 2 {
		ones, thousands := int(pcm[i])-band, int(pcm[i+1])-band
		if ones < 0 || ones > 999 || thousands < 0 || thousands > 999 {
			return fmt.Errorf("frame %d is %d/%d, not the stream's", i/2, pcm[i], pcm[i+1])
		}
		at := thousands*1000 + ones
		if last >= 0 && at != (last+1)%1_000_000 {
			return fmt.Errorf("frame %d is the stream's %d, after its %d", i/2, at, last)
		}
		last = at
	}
	return nil
}

// startWatch runs WatchSoundApps until the test ends, handing on each
// list it hands, which next waits for.
func startWatch(t *testing.T) (next func() []string) {
	lists := make(chan []string, 256)
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan error, 1)
	go func() { done <- WatchSoundApps(ctx, func(names []string) { lists <- names }) }()
	t.Cleanup(func() {
		cancel()
		select {
		case err := <-done:
			if err != nil {
				t.Errorf("the watch ended with %v", err)
			}
		case <-time.After(time.Second):
			t.Errorf("the watch went on a second after its context ended")
		}
	})
	return func() []string {
		t.Helper()
		select {
		case l := <-lists:
			if l == nil {
				t.Fatal("the watch handed a nil list")
			}
			return l
		case <-time.After(5 * time.Second):
			t.Fatal("no list came in 5 s")
			return nil
		}
	}
}

// The apps are named by their streams' clients, else by the streams'
// own names, else by their programs; each once, written as SoundAppName
// writes it, in order, at most MostSoundApps; and a stream with no name
// isn't listed. A list comes as the server's events say the streams
// changed, and only where it differs from the last.
func TestWatchSoundAppsListsTheAppsPlaying(t *testing.T) {
	s := newPulseStandIn(t)
	s.setMode(standInPulseAudio)
	firefox := s.client(proto.PropList{"application.name": str("Firefox"), "application.process.binary": str("firefox-esr")})
	ff1 := s.add(firefox, bandGame, nil)
	ff2 := s.add(firefox, bandGame, nil)
	s.add(s.client(proto.PropList{"application.name": str(" Music\tPlayer\n")}), bandGame, nil)
	s.add(s.client(proto.PropList{}), bandGame, proto.PropList{"application.name": str("Game")})
	mpv := s.add(s.client(proto.PropList{"application.process.binary": str("mpv")}), bandGame, nil)
	s.add(s.client(proto.PropList{"application.name": proto.PropListEntry("not text"), "application.process.binary": str("tool")}), bandGame, nil)
	s.add(proto.Undefined, bandGame, proto.PropList{"application.name": str("Loopback")})
	s.add(s.client(proto.PropList{"application.name": str("\x00\x1b")}), bandGame, nil)
	s.add(s.client(proto.PropList{}), bandGame, nil)
	next := startWatch(t)

	want := []string{"Firefox", "Game", "Loopback", "mpv", "Music Player", "tool"}
	if got := next(); !slices.Equal(got, want) {
		t.Fatalf("the list is %q, want %q", got, want)
	}
	// Neither changes the list; the next one does.
	s.end(ff1)
	s.cork(mpv, true)
	s.add(s.client(proto.PropList{"application.name": str("Zed")}), bandGame, nil)
	want = append(want, "Zed")
	if got := next(); !slices.Equal(got, want) {
		t.Fatalf("the list is %q, want %q, with no list the same as the last before it", got, want)
	}
	s.end(ff2)
	want = want[1:]
	if got := next(); !slices.Equal(got, want) {
		t.Fatalf("with Firefox's streams gone the list is %q, want %q", got, want)
	}

	all := slices.Clone(want)
	for i := range 2 * MostSoundApps {
		name := fmt.Sprintf("App %02d", i)
		all = append(all, name)
		s.add(s.client(proto.PropList{"application.name": str(name)}), bandGame, nil)
	}
	for want := SoundAppNames(all); ; {
		got := next()
		if len(got) > MostSoundApps {
			t.Fatalf("a list of %d apps", len(got))
		}
		if slices.Equal(got, want) {
			break
		}
	}
}

// Where the server goes the list is empty, so no stale one stands, and
// comes back with it; where none answers at all, the list is empty from
// the start.
func TestWatchSoundAppsWithNoServer(t *testing.T) {
	t.Run("gone", func(t *testing.T) {
		s := newPulseStandIn(t)
		s.add(s.client(proto.PropList{"application.name": str("Game")}), bandGame, nil)
		next := startWatch(t)
		for i, want := range [][]string{{"Game"}, {}, {"Game"}} {
			if got := next(); !slices.Equal(got, want) {
				t.Fatalf("list %d is %q, want %q", i, got, want)
			}
			if i == 0 {
				s.dropAll()
			}
		}
	})
	t.Run("none", func(t *testing.T) {
		s := newPulseStandIn(t)
		_ = s.ln.Close()
		start := time.Now()
		next := startWatch(t)
		if got := next(); len(got) != 0 || time.Since(start) > 2*time.Second {
			t.Fatalf("with no server the list is %q after %s", got, time.Since(start))
		}
	})
}

// A capture of one app hands on its sound alone, at 48 kHz, not another
// app's playing beside it, nor the microphone's; each recording asked for
// corked, NoMove and with no fallback.
func TestCaptureAppReadsOneAppAlone(t *testing.T) {
	for _, mode := range []struct {
		name string
		mode standInMode
	}{{"pulseaudio", standInPulseAudio}, {"pipewire", standInPipeWire}} {
		t.Run(mode.name, func(t *testing.T) {
			s := newPulseStandIn(t)
			s.setMode(mode.mode)
			game := s.add(s.client(proto.PropList{"application.name": str("Game")}), bandGame, nil)
			s.add(s.client(proto.PropList{"application.name": str("Music")}), bandMusic, nil)
			h, stop := startCapture(t, "Game")
			waitUntil(t, "a second of the app's sound", func() bool { return h.count() >= soundRate })
			stop()

			if n, some := strays(h); n > 0 {
				t.Fatalf("%d samples not the app's: %v", n, some)
			}
			h.mu.Lock()
			err := inOrder(h.frames, bandGame)
			rates, problems := slices.Clone(h.rates), slices.Clone(h.problems)
			h.mu.Unlock()
			if err != nil {
				t.Error(err)
			}
			if !slices.Equal(rates, []int{soundRate}) || !slices.Equal(problems, []string{""}) {
				t.Errorf("the capture reported rates %v and problems %q", rates, problems)
			}
			s.fact(func(f *standInFacts) {
				if len(f.creates) != 1 {
					t.Fatalf("%d recordings asked for", len(f.creates))
				}
				r := f.creates[0]
				if r.input != game || !r.corked || !r.noMove || propString(r.props, "node.dont-fallback") != "true" {
					t.Errorf("the recording was asked for on %d, corked %v, NoMove %v, with %q", r.input, r.corked, r.noMove, r.props)
				}
			})
		})
	}
}

// An app's streams are mixed, and a stream of it that comes, as a
// player's next track, is recorded within moments of its new event.
func TestCaptureAppMixesAnAppsStreams(t *testing.T) {
	s := newPulseStandIn(t)
	s.setMode(standInPulseAudio)
	game := s.client(proto.PropList{"application.name": str("Game")})
	g1 := s.add(game, bandGame, nil)
	g2 := s.add(game, bandGame2, nil)
	s.add(s.client(proto.PropList{"application.name": str("Music")}), bandMusic, nil)
	h, stop := startCapture(t, "Game")
	waitUntil(t, "half a second of the app's sound", func() bool { return h.count() >= soundRate/2 })
	h.mu.Lock()
	last := slices.Clone(h.frames[len(h.frames)-soundRate/2:])
	h.mu.Unlock()
	for i, v := range last {
		if v < bandGame+bandGame2 || v > gameHighest {
			t.Fatalf("sample %d of the last quarter second is %d, not both streams mixed", i, v)
		}
	}

	s.end(g1)
	s.end(g2)
	waitUntil(t, "the streams' recordings gone", func() bool {
		a, _ := s.recordingsOn(g1)
		b, _ := s.recordingsOn(g2)
		return a+b == 0
	})
	before := h.count()
	g3 := s.add(game, bandGame, nil)
	waitUntil(t, "the next track's sound", func() bool { return h.count() > before })
	var told time.Time
	s.fact(func(f *standInFacts) { told = f.newAt[g3] })
	delay := time.Since(told)
	t.Logf("the next track's sound came %s after its new event", delay.Round(time.Millisecond))
	if delay > 500*time.Millisecond {
		t.Errorf("the next track's sound came %s after its new event", delay)
	}
	stop()
	if n, some := strays(h); n > 0 {
		t.Fatalf("%d samples not the app's: %v", n, some)
	}
}

// An app playing three streams at once is heard whole, every frame with
// all three in it, from a server that serves a connection's third
// recording late, in lumps, as pipewire-pulse 1.4.2 does.
func TestCaptureAppReadsThreeStreamsWhole(t *testing.T) {
	// Each band is more than twice the most a stream's place adds to it,
	// so a frame of all three is told from a frame of two.
	bands := []int{3000, 4000, 5000}
	all := 0
	for _, b := range bands {
		all += b
	}
	whole := func(v int16) bool { return int(v) >= all && int(v) <= all+len(bands)*999 }
	s := newPulseStandIn(t)
	s.setMode(standInPipeWire)
	game := s.client(proto.PropList{"application.name": str("Game")})
	for _, b := range bands {
		s.add(game, b, nil)
	}
	h, stop := startCapture(t, "Game")
	waitUntil(t, "the three streams mixed", func() bool {
		h.mu.Lock()
		defer h.mu.Unlock()
		return len(h.frames) > 0 && whole(h.frames[len(h.frames)-1])
	})
	from := h.count()
	waitUntil(t, "half a second more", func() bool { return h.count() >= from+soundRate/2 })
	stop()
	h.mu.Lock()
	defer h.mu.Unlock()
	for i, v := range h.frames[2*from : 2*(from+soundRate/2)] {
		if !whole(v) {
			t.Fatalf("sample %d of the half second after the three were first mixed is %d, not all three", i, v)
		}
	}
}

// A lone stream's sound is handed on as it comes, every frame once and
// in order, whether the server's clock runs fast or slow against the
// helper's.
func TestCaptureAppHandsOnEveryFrameOnce(t *testing.T) {
	for _, pace := range []float64{1.01, 0.99} {
		t.Run(strconv.FormatFloat(pace, 'f', 2, 64), func(t *testing.T) {
			s := newPulseStandIn(t)
			s.setMode(standInPulseAudio)
			s.setPeriod(time.Duration(float64(5*time.Millisecond) / pace))
			x := s.add(s.client(proto.PropList{"application.name": str("Game")}), bandGame, nil)
			h, stop := startCapture(t, "Game")
			waitUntil(t, "3 s of sound", func() bool { return h.count() >= 3*soundRate })
			// Paused, not ended, to count what was sent: a stream's end can
			// cut its last moment, which helper.md states.
			s.cork(x, true)
			var sent int
			s.fact(func(f *standInFacts) { sent = f.sent[bandGame] })
			waitUntil(t, "every frame sent", func() bool { return h.count() >= sent })
			stop()
			h.mu.Lock()
			defer h.mu.Unlock()
			if len(h.frames)/2 != sent {
				t.Errorf("%d frames came of %d sent", len(h.frames)/2, sent)
			}
			if err := inOrder(h.frames, bandGame); err != nil {
				t.Error(err)
			}
		})
	}
}

// No sample of the microphone's, nor of another app's, reaches a capture
// of an app, whichever way the server ends a recording whose stream went,
// and wherever between the recording's create and its sound the stream
// ends. Each ends on what the stand-in did: the end told, the stream's
// recordings gone, and the app's next track heard after them, behind
// everything sent before it; or on the first sample not the app's.
func TestCaptureAppNeverHandsOnAnotherSource(t *testing.T) {
	modes := []struct {
		name string
		mode standInMode
		// What the mode may do, a server's own doing: link a recording to
		// the microphone, and send the microphone's sound on one.
		micLinked, micSent bool
	}{
		{"pulseaudio", standInPulseAudio, false, false},
		{"pipewire", standInPipeWire, false, false},
		{"pipewire ignoring the property", standInPipeWireNoProperty, true, false},
		{"pipewire ignoring nomove", standInPipeWireNoNoMove, true, true},
		{"pipewire telling of the move first", standInPipeWireMovedFirst, true, true},
	}
	for _, m := range modes {
		for _, at := range []string{"create", "created", "checked", "uncorked", "playing"} {
			t.Run(m.name+"/"+at, func(t *testing.T) {
				s := newPulseStandIn(t)
				s.setMode(m.mode)
				game := s.client(proto.PropList{"application.name": str("Game")})
				x := s.add(game, bandGame, nil)
				s.add(s.client(proto.PropList{"application.name": str("Music")}), bandMusic, nil)
				s.setHook(func(point string, input uint32) {
					if point == at && input == x {
						s.end(x)
					}
				})
				h, stop := startCapture(t, "Game")
				if at == "playing" {
					waitUntil(t, "the app's sound", func() bool { return h.count() >= 2*standInPiece })
					s.end(x)
				}
				waitUntil(t, "the stream's end told, and its recordings gone", func() bool {
					if n, _ := strays(h); n > 0 {
						return true
					}
					var told bool
					s.fact(func(f *standInFacts) { told = f.told[x] })
					n, _ := s.recordingsOn(x)
					return told && n == 0
				})
				before := h.count()
				s.add(game, bandGame, nil)
				waitUntil(t, "the next track's sound", func() bool { return h.count() >= before+2*standInPiece })
				stop()

				if n, some := strays(h); n > 0 {
					t.Errorf("%d samples not the app's reached the capture: %v", n, some)
				}
				s.fact(func(f *standInFacts) {
					if !m.micLinked && f.micLinked > 0 {
						t.Errorf("%d recordings were linked to the microphone", f.micLinked)
					}
					if !m.micSent && f.sent[bandMic] > 0 {
						t.Errorf("%d frames of the microphone's were sent", f.sent[bandMic])
					}
				})
			})
		}
	}
}

// A stream's index that names another stream by the time the capture
// asks after its recording, the stream's events still to come: another
// app's, whose sound the capture hands on none of; or the app's own next
// track, the recording opened on the gone one's index linked to the
// microphone unless the property says no.
func TestCaptureAppAsAnIndexComesBack(t *testing.T) {
	t.Run("another app's", func(t *testing.T) {
		s := newPulseStandIn(t)
		s.setMode(standInPipeWire)
		game := s.client(proto.PropList{"application.name": str("Game")})
		music := s.client(proto.PropList{"application.name": str("Music")})
		x := s.add(game, bandGame, nil)
		s.setHook(func(point string, input uint32) {
			if point == "created" && input == x {
				s.replace(x, music, bandMusic)
			}
		})
		h, stop := startCapture(t, "Game")
		waitUntil(t, "the index's new stream told, and the recording gone", func() bool {
			if n, _ := strays(h); n > 0 {
				return true
			}
			var told bool
			s.fact(func(f *standInFacts) { told = f.told[x] })
			n, _ := s.recordingsOn(x)
			return told && n == 0
		})
		before := h.count()
		s.add(game, bandGame, nil)
		waitUntil(t, "the next track's sound", func() bool { return h.count() >= before+2*standInPiece })
		stop()
		if n, some := strays(h); n > 0 {
			t.Errorf("%d samples not the app's reached the capture: %v", n, some)
		}
	})
	// Where PipeWire ignores the property, the check tells the next track
	// from the gone stream by its serial, or, with none, by its client or
	// its properties; where none of those differ, by the gone stream's
	// remove event, if it comes at once, read before the check's reply.
	for _, m := range []struct {
		name string
		mode standInMode
		// another is the next track another client's of the app's; props
		// its properties, where not the gone one's.
		another bool
		props   proto.PropList
	}{
		{"the app's", standInPipeWire, false, nil},
		{"the app's, the property ignored", standInPipeWireNoProperty, false, nil},
		{"the app's, the property ignored, with no serials, another client's", noSerials(standInPipeWireNoProperty), true, nil},
		{"the app's, the property ignored, with no serials, another title", noSerials(standInPipeWireNoProperty), false, proto.PropList{"media.title": str("Next")}},
		{"the app's, told at once, the property ignored", standInPipeWireNoPropertyAtOnce, false, nil},
		{"the app's, told at once, the property ignored, with no serials", noSerials(standInPipeWireNoPropertyAtOnce), false, nil},
	} {
		t.Run(m.name, func(t *testing.T) {
			s := newPulseStandIn(t)
			s.setMode(m.mode)
			game := s.client(proto.PropList{"application.name": str("Game")})
			next := game
			if m.another {
				next = s.client(proto.PropList{"application.name": str("Game")})
			}
			x := s.add(game, bandGame, nil)
			s.setHook(func(point string, input uint32) {
				switch {
				case input != x:
				case point == "create":
					s.end(x)
				case point == "created":
					s.setHook(nil)
					s.addAt(x, next, bandGame2, m.props)
				}
			})
			h, stop := startCapture(t, "Game")
			waitUntil(t, "the next track's sound, at the gone one's index, and no recording on the microphone", func() bool {
				if n, _ := strays(h); n > 0 {
					return true
				}
				var told bool
				s.fact(func(f *standInFacts) { told = f.told[x] })
				_, mic := s.recordingsOn(x)
				return told && mic == 0 && inBand(h, bandGame2) >= 2*standInPiece
			})
			stop()
			if n, some := strays(h); n > 0 {
				t.Errorf("%d samples not the app's reached the capture: %v", n, some)
			}
			s.fact(func(f *standInFacts) {
				if m.mode.noFallback && f.micLinked > 0 {
					t.Errorf("%d recordings were linked to the microphone", f.micLinked)
				}
				// One linked there is deleted as it was made, corked:
				// uncorked, the server sends its sound, taken or not.
				if f.sent[bandMic] > 0 {
					t.Errorf("%d frames of the microphone's were sent", f.sent[bandMic])
				}
			})
		})
	}
}

// A stream that ends before its recording's connection hears the
// streams' events, the app's next track taking its index as the recording
// is made, isn't taken for the one that ended: the connection asks after
// the stream once it hears them, and finds it gone. Asked before that, or
// on the listing connection's word, the stream would pass the check after
// the create, with the property ignored and no serial to tell the tracks
// apart, and the recording made on its index is the microphone's.
func TestCaptureAppHearsTheStreamsBeforeItAsks(t *testing.T) {
	s := newPulseStandIn(t)
	s.setMode(noSerials(standInPipeWireNoPropertyAtOnce))
	game := s.client(proto.PropList{"application.name": str("Game")})
	x := s.add(game, bandGame, nil)
	var ended, added atomic.Bool
	next := func() {
		if added.CompareAndSwap(false, true) {
			s.addAt(x, game, bandGame2, nil)
		}
	}
	s.setHook(func(point string, input uint32) {
		var listed bool
		s.fact(func(f *standInFacts) { listed = f.lists > 0 })
		switch {
		// The listing connection subscribes before it lists, a recording's
		// after.
		case point == "subscribe" && listed && ended.CompareAndSwap(false, true):
			s.end(x)
		case point == "created" && input == x:
			next()
		}
	})
	h, stop := startCapture(t, "Game")
	waitUntil(t, "the stream's end told, and the recording's connection gone", func() bool {
		if n, _ := strays(h); n > 0 {
			return true
		}
		var told bool
		s.fact(func(f *standInFacts) { told = f.told[x] })
		return told && s.connected() == 1
	})
	next()
	waitUntil(t, "the next track's sound", func() bool {
		n, _ := strays(h)
		return n > 0 || inBand(h, bandGame2) >= 2*standInPiece
	})
	stop()
	if n, some := strays(h); n > 0 {
		t.Errorf("%d samples not the app's reached the capture: %v", n, some)
	}
}

// PulseAudio kills a recording as its stream moves to another output,
// and the stream plays on: the capture records it again.
func TestCaptureAppRecordsAMovedStreamAgain(t *testing.T) {
	s := newPulseStandIn(t)
	s.setMode(standInPulseAudio)
	x := s.add(s.client(proto.PropList{"application.name": str("Game")}), bandGame, nil)
	h, stop := startCapture(t, "Game")
	waitUntil(t, "the app's sound", func() bool { return h.count() >= soundRate/10 })
	s.move(x)
	before := h.count()
	waitUntil(t, "the moved stream's sound", func() bool { return h.count() >= before+soundRate/10 })
	stop()
	s.fact(func(f *standInFacts) {
		if len(f.creates) != 2 || f.killed != 1 {
			t.Errorf("%d recordings asked for, %d killed, want 2 and 1", len(f.creates), f.killed)
		}
	})
	if n, some := strays(h); n > 0 {
		t.Errorf("%d samples not the app's: %v", n, some)
	}
}

// A capture with no server to connect to says so, and tries again each
// second until one answers, as it does once the one it read from goes;
// as its context ends it returns at once, closing its connection.
func TestCaptureAppWithNoServer(t *testing.T) {
	s := newPulseStandIn(t)
	s.setMode(standInPulseAudio)
	_ = s.ln.Close()
	h, stop := startCapture(t, "Game")
	said := func(why string) int {
		h.mu.Lock()
		defer h.mu.Unlock()
		n := 0
		for _, p := range h.problems {
			if p == why {
				n++
			}
		}
		return n
	}
	lastProblem := func() string {
		h.mu.Lock()
		defer h.mu.Unlock()
		return h.problems[len(h.problems)-1]
	}
	waitUntil(t, "the capture saying twice there's no server", func() bool { return said(errNoServer.Error()) >= 2 })

	s.add(s.client(proto.PropList{"application.name": str("Game")}), bandGame, nil)
	s.listen()
	waitUntil(t, "sound once the server answers", func() bool { return h.count() > 0 })
	if last := lastProblem(); last != "" {
		t.Errorf("the capture's last problem is %q with the server answering", last)
	}

	s.dropAll()
	waitUntil(t, "the capture saying the server stopped answering", func() bool { return said(errServerLost.Error()) == 1 })
	before := h.count()
	waitUntil(t, "sound once the server answers again", func() bool { return h.count() >= before+2*standInPiece })
	if last := lastProblem(); last != "" {
		t.Errorf("the capture's last problem is %q with the server answering again", last)
	}

	start := time.Now()
	stop()
	if d := time.Since(start); d > time.Second {
		t.Errorf("the capture took %s to end", d)
	}
	waitUntil(t, "the capture's connections closed", func() bool { return s.connected() == 0 })
	if n, some := strays(h); n > 0 {
		t.Errorf("%d samples not the app's: %v", n, some)
	}
}

// A server that sends on a corked recording, one it opened on the
// microphone for a stream already gone, has none of it taken while the
// capture waits on the check that finds the stream gone.
func TestCaptureAppTakesNothingBeforeItsCheck(t *testing.T) {
	s := newPulseStandIn(t)
	s.setMode(standInPipeWireNoCork)
	game := s.client(proto.PropList{"application.name": str("Game")})
	x := s.add(game, bandGame, nil)
	s.setHook(func(point string, input uint32) {
		switch {
		case input != x:
		case point == "create":
			s.end(x)
		case point == "created":
			// The check's request waits behind this, the microphone's
			// pieces coming meanwhile.
			s.waitSent(bandMic, 3*standInPiece)
		}
	})
	h, stop := startCapture(t, "Game")
	waitUntil(t, "the stream's end told, and its recordings gone", func() bool {
		if n, _ := strays(h); n > 0 {
			return true
		}
		var told bool
		s.fact(func(f *standInFacts) { told = f.told[x] })
		n, _ := s.recordingsOn(x)
		return told && n == 0
	})
	before := h.count()
	s.add(game, bandGame, nil)
	waitUntil(t, "the next track's sound", func() bool { return h.count() >= before+2*standInPiece })
	stop()
	if n, some := strays(h); n > 0 {
		t.Errorf("%d samples not the app's reached the capture: %v", n, some)
	}
	s.fact(func(f *standInFacts) {
		if f.sent[bandMic] == 0 {
			t.Errorf("the stand-in sent none of the microphone's sound, so the test tells nothing")
		}
	})
}

// A stream of the app that pauses is waited for no longer than appWait:
// the others play on alone at the server's pace, and it's mixed in again
// as it plays.
func TestCaptureAppPlaysOnPastAPausedStream(t *testing.T) {
	s := newPulseStandIn(t)
	s.setMode(standInPulseAudio)
	game := s.client(proto.PropList{"application.name": str("Game")})
	s.add(game, bandGame, nil)
	g2 := s.add(game, bandGame2, nil)
	h, stop := startCapture(t, "Game")
	waitUntil(t, "a quarter second of sound", func() bool { return h.count() >= soundRate/4 })
	tail := func(frames int) []int16 {
		h.mu.Lock()
		defer h.mu.Unlock()
		return slices.Clone(h.frames[len(h.frames)-2*frames:])
	}

	s.cork(g2, true)
	before, paused := h.count(), time.Now()
	waitUntil(t, "half a second of sound with a stream paused", func() bool { return h.count() >= before+soundRate/2 })
	t.Logf("half a second of sound came in %s with a stream paused", time.Since(paused).Round(time.Millisecond))
	for i, v := range tail(soundRate / 4) {
		if v < bandGame || v >= bandGame+1000 {
			t.Fatalf("sample %d of the last quarter second is %d, not the playing stream's alone", i, v)
		}
	}

	s.cork(g2, false)
	waitUntil(t, "both streams mixed again", func() bool { return tail(1)[0] >= bandGame+bandGame2 })
	before = h.count()
	waitUntil(t, "a quarter second more", func() bool { return h.count() >= before+soundRate/4 })
	for i, v := range tail(soundRate / 4) {
		if v < bandGame+bandGame2 || v > gameHighest {
			t.Fatalf("sample %d of the last quarter second is %d, not both streams mixed", i, v)
		}
	}
	stop()
	if n, some := strays(h); n > 0 {
		t.Errorf("%d samples not the app's: %v", n, some)
	}
}

// A recording whose stream played under another name between the check
// before its create and the one after, the stream the same one, has none
// of what came before its check taken: a server that sends on a corked
// recording gives it the other name's sound meanwhile.
func TestCaptureAppTakesNothingBeforeACheckThatPasses(t *testing.T) {
	s := newPulseStandIn(t)
	s.setMode(standInMode{noMove: true, noFallback: true, lag: 50 * time.Millisecond, reuse: true, ignoreCork: true, serials: true})
	x := s.add(s.client(proto.PropList{}), bandGame, proto.PropList{"application.name": str("Game")})
	s.setHook(func(point string, input uint32) {
		switch {
		case input != x:
		case point == "create":
			s.rename(x, "Music", bandMusic)
		case point == "created":
			s.setHook(nil)
			s.waitSent(bandMusic, 3*standInPiece)
			s.rename(x, "Game", bandGame)
		}
	})
	h, stop := startCapture(t, "Game")
	waitUntil(t, "the app's sound", func() bool {
		n, _ := strays(h)
		return n > 0 || h.count() >= soundRate/10
	})
	stop()
	if n, some := strays(h); n > 0 {
		t.Errorf("%d samples not the app's reached the capture: %v", n, some)
	}
}

// A recording the server kills, or moves to the microphone, in the same
// write as its create's reply, before the capture holds it by its index,
// has none of its sound taken, and its stream, playing on, is recorded
// again.
func TestCaptureAppRecordingEndedAsItOpens(t *testing.T) {
	for _, c := range []struct {
		name string
		mode standInMode
	}{
		{"killed", standInMode{killOnEnd: true, killOnMove: true, refuseGone: true, killMade: 1}},
		{"moved", standInMode{noMove: true, noFallback: true, reuse: true, serials: true, moveMade: 1}},
	} {
		t.Run(c.name, func(t *testing.T) {
			s := newPulseStandIn(t)
			game := s.client(proto.PropList{"application.name": str("Game")})
			h, stop := startCapture(t, "Game")
			creates := func() int {
				var n int
				s.fact(func(f *standInFacts) { n = len(f.creates) })
				return n
			}
			// Whether the connection's reader or the capture's worker comes to
			// the recording first is the scheduler's: turns enough take both.
			const turns = 5
			for range turns {
				s.setMode(c.mode)
				asked, before := creates(), h.count()
				x := s.add(game, bandGame, nil)
				waitUntil(t, "the stream recorded again, and its sound", func() bool {
					n, _ := strays(h)
					return n > 0 || (creates() >= asked+2 && h.count() >= before+2*standInPiece)
				})
				s.end(x)
				waitUntil(t, "the stream's recordings gone", func() bool {
					n, _ := s.recordingsOn(x)
					return n == 0
				})
			}
			stop()
			if n, some := strays(h); n > 0 {
				t.Errorf("%d samples not the app's reached the capture: %v", n, some)
			}
			s.fact(func(f *standInFacts) {
				if f.killed+f.micLinked < turns {
					t.Errorf("the stand-in killed %d recordings and moved %d as it made them, not %d", f.killed, f.micLinked, turns)
				}
			})
		})
	}
}

// A server that kills every recording as it makes it is asked for a
// stream's at most appOpens times in appOpenSpan, whatever events come for
// the stream meanwhile, as a volume fading sends; each of those costs one
// check at most. The capture stays connected, and ends at once with its
// context.
func TestCaptureAppStopsOpeningAgain(t *testing.T) {
	for _, fade := range []bool{false, true} {
		t.Run(map[bool]string{false: "killed", true: "killed, fading"}[fade], func(t *testing.T) {
			s := newPulseStandIn(t)
			s.setMode(standInMode{killOnEnd: true, killOnMove: true, refuseGone: true, killMade: 1 << 30})
			x := s.add(s.client(proto.PropList{"application.name": str("Game")}), bandGame, nil)
			h, stop := startCapture(t, "Game")
			facts := func() (creates, infos int) {
				s.fact(func(f *standInFacts) { creates, infos = len(f.creates), f.infos })
				return creates, infos
			}
			waitUntil(t, "the stream's recordings asked for", func() bool {
				n, _ := facts()
				return n >= appOpens
			})
			const changes = 100
			_, from := facts()
			if fade {
				for range changes {
					s.change(x)
					time.Sleep(time.Millisecond)
				}
			}
			// What doesn't come has nothing to wait on but time.
			time.Sleep(300 * time.Millisecond)
			creates, infos := facts()
			if creates > appOpens {
				t.Errorf("%d recordings asked for, more than %d", creates, appOpens)
			}
			if fade && infos-from > changes+2 {
				t.Errorf("%d changes cost %d checks", changes, infos-from)
			}
			s.fact(func(f *standInFacts) {
				if f.lists != 1 {
					t.Errorf("the capture listed the streams %d times, starting over", f.lists)
				}
			})
			h.mu.Lock()
			problems := slices.Clone(h.problems)
			h.mu.Unlock()
			if !slices.Equal(problems, []string{""}) {
				t.Errorf("the capture's problems are %q", problems)
			}
			stop()
		})
	}
}

// A change event has the stream asked after again, one check for each at
// most: one recorded that no longer plays under the app's name is no
// longer read, and one of another name's that now plays under it is. A
// change to its other properties, with no serial to tell it by, as on
// PulseAudio, leaves its recording reading on.
func TestCaptureAppFollowsAStreamsName(t *testing.T) {
	t.Run("away", func(t *testing.T) {
		s := newPulseStandIn(t)
		s.setMode(standInPulseAudio)
		x := s.add(s.client(proto.PropList{}), bandGame, proto.PropList{"application.name": str("Game")})
		h, stop := startCapture(t, "Game")
		waitUntil(t, "the app's sound", func() bool { return h.count() >= 2*standInPiece })
		s.rename(x, "Music", bandGame)
		waitUntil(t, "the renamed stream's recording deleted", func() bool {
			n, _ := s.recordingsOn(x)
			return n == 0
		})
		stop()
		s.fact(func(f *standInFacts) {
			if f.deleted != 1 {
				t.Errorf("the capture deleted %d recordings", f.deleted)
			}
		})
	})
	t.Run("to the app's", func(t *testing.T) {
		s := newPulseStandIn(t)
		s.setMode(standInPulseAudio)
		x := s.add(s.client(proto.PropList{}), bandMusic, proto.PropList{"application.name": str("Music")})
		h, stop := startCapture(t, "Game")
		waitUntil(t, "the streams listed", func() bool {
			var lists int
			s.fact(func(f *standInFacts) { lists = f.lists })
			return lists > 0
		})
		s.rename(x, "Game", bandGame)
		waitUntil(t, "the renamed stream's sound", func() bool { return h.count() >= 2*standInPiece })
		stop()
		if n, some := strays(h); n > 0 {
			t.Errorf("%d samples not the app's: %v", n, some)
		}
	})
	t.Run("another title", func(t *testing.T) {
		s := newPulseStandIn(t)
		s.setMode(standInPulseAudio)
		x := s.add(s.client(proto.PropList{"application.name": str("Game")}), bandGame, nil)
		h, stop := startCapture(t, "Game")
		waitUntil(t, "the app's sound", func() bool { return h.count() >= 2*standInPiece })
		var from int
		s.fact(func(f *standInFacts) { from = f.infos })
		const changes = 10
		s.retitle(x, "Next")
		for range changes - 1 {
			s.change(x)
		}
		waitUntil(t, "the changes checked", func() bool {
			var infos int
			s.fact(func(f *standInFacts) { infos = f.infos })
			return infos-from >= changes
		})
		before := h.count()
		waitUntil(t, "the app's sound going on", func() bool { return h.count() >= before+soundRate/10 })
		s.fact(func(f *standInFacts) {
			if len(f.creates) != 1 || f.deleted != 0 || f.infos-from != changes {
				t.Errorf("%d changes had %d recordings asked for, %d deleted, %d checks", changes, len(f.creates), f.deleted, f.infos-from)
			}
		})
		stop()
	})
}

// keptBy has the test hear what app captures keep, until it ends, after
// their stop; the wait it returns waits for nothing kept.
func keptBy(t *testing.T) (waitNone func()) {
	var kept atomic.Int64
	kept.Store(-1)
	appKept = func(n int) { kept.Store(int64(n)) }
	t.Cleanup(func() { appKept = nil })
	return func() {
		t.Helper()
		end := time.Now().Add(10 * time.Second)
		for kept.Load() != 0 {
			if time.Now().After(end) {
				t.Fatalf("the capture keeps %d entries of streams and recordings gone", kept.Load())
			}
			time.Sleep(10 * time.Millisecond)
		}
	}
}

// Streams that come and go, each recording's moved notice after its
// stream's remove event, as PipeWire's come, leave nothing kept of them.
func TestCaptureAppKeepsNothingOfGoneStreams(t *testing.T) {
	waitNone := keptBy(t)
	s := newPulseStandIn(t)
	s.setMode(standInPipeWireNoNoMove)
	game := s.client(proto.PropList{"application.name": str("Game")})
	music := s.client(proto.PropList{"application.name": str("Music")})
	h, stop := startCapture(t, "Game")
	for range 8 {
		before := h.count()
		x := s.add(game, bandGame, nil)
		m := s.add(music, bandMusic, nil)
		waitUntil(t, "the app's sound", func() bool { return h.count() >= before+2*standInPiece })
		s.end(x)
		s.end(m)
		waitUntil(t, "the stream's end told, and its recordings gone", func() bool {
			var told bool
			s.fact(func(f *standInFacts) { told = f.told[x] })
			n, _ := s.recordingsOn(x)
			return told && n == 0
		})
	}
	waitNone()
	stop()
	if n, some := strays(h); n > 0 {
		t.Errorf("%d samples not the app's: %v", n, some)
	}
}

// shortSpan has appOpenSpan last d until the test ends, after the captures
// it starts next, whose stops run first.
func shortSpan(t *testing.T, d time.Duration) {
	was := appOpenSpan
	appOpenSpan = d
	t.Cleanup(func() { appOpenSpan = was })
}

// createTimes has the test hear when the stand-in is asked for each
// recording on a stream.
func createTimes(s *pulseStandIn) func() []time.Time {
	var mu sync.Mutex
	var at []time.Time
	s.setHook(func(point string, _ uint32) {
		if point == "create" {
			mu.Lock()
			at = append(at, time.Now())
			mu.Unlock()
		}
	})
	return func() []time.Time {
		mu.Lock()
		defer mu.Unlock()
		return slices.Clone(at)
	}
}

// A stream the cap left unrecorded is recorded again once its span lapses,
// at the next ping, though no event comes to ask: one PulseAudio moves from
// output to output faster than the cap allows, as a headset that flaps.
// And a server that kills every recording is asked for at most appOpens in
// a span from the first of them, span after span: the next span's first
// comes more than a span after the last one's.
func TestCaptureAppOpensAgainAsItsSpanLapses(t *testing.T) {
	// Short of the ping's second, so a span lapses before the first ping.
	const span = 600 * time.Millisecond
	t.Run("moved", func(t *testing.T) {
		shortSpan(t, span)
		s := newPulseStandIn(t)
		s.setMode(standInPulseAudio)
		x := s.add(s.client(proto.PropList{"application.name": str("Game")}), bandGame, nil)
		creates := createTimes(s)
		h, stop := startCapture(t, "Game")
		waitUntil(t, "the app's sound", func() bool { return h.count() >= 2*standInPiece })
		for i := range appOpens + 1 {
			s.move(x)
			if i < appOpens-1 {
				waitUntil(t, "the moved stream recorded again", func() bool {
					n, _ := s.recordingsOn(x)
					return n == 1 && len(creates()) == i+2
				})
			}
		}
		before := h.count()
		waitUntil(t, "the stream recorded again after its span, and its sound", func() bool {
			n, _ := s.recordingsOn(x)
			return n == 1 && len(creates()) > appOpens && h.count() >= before+soundRate/10
		})
		stop()
		at := creates()
		if len(at) != appOpens+1 {
			t.Fatalf("%d recordings asked for, not %d", len(at), appOpens+1)
		}
		if d := at[appOpens].Sub(at[0]); d <= span || d > span+1500*time.Millisecond {
			t.Errorf("the stream was recorded again %s after its first recording, its span %s", d.Round(time.Millisecond), span)
		}
		s.fact(func(f *standInFacts) {
			if f.killed != appOpens {
				t.Errorf("the stand-in killed %d recordings, not %d", f.killed, appOpens)
			}
		})
		if n, some := strays(h); n > 0 {
			t.Errorf("%d samples not the app's: %v", n, some)
		}
	})
	t.Run("killed", func(t *testing.T) {
		shortSpan(t, span)
		s := newPulseStandIn(t)
		s.setMode(standInMode{killOnEnd: true, killOnMove: true, refuseGone: true, killMade: 1 << 30})
		s.add(s.client(proto.PropList{"application.name": str("Game")}), bandGame, nil)
		creates := createTimes(s)
		_, stop := startCapture(t, "Game")
		waitUntil(t, "two spans' recordings asked for", func() bool { return len(creates()) >= 2*appOpens })
		// What doesn't come has nothing to wait on but time; the next ping is
		// most of a second off.
		time.Sleep(200 * time.Millisecond)
		stop()
		var spans []int
		var first time.Time
		for _, a := range creates() {
			if spans == nil || a.Sub(first) > span {
				first = a
				spans = append(spans, 0)
			}
			spans[len(spans)-1]++
		}
		if !slices.Equal(spans, []int{appOpens, appOpens}) {
			t.Errorf("the recordings asked for, span by span, are %v, not %d in each of two", spans, appOpens)
		}
	})
}

// An app's streams are recorded so many at once, each a connection of the
// server's; one past them is recorded at a ping once another ends.
func TestCaptureAppRecordsSoManyAtOnce(t *testing.T) {
	was := appMostRecs
	appMostRecs = 2
	t.Cleanup(func() { appMostRecs = was })
	s := newPulseStandIn(t)
	s.setMode(standInPulseAudio)
	game := s.client(proto.PropList{"application.name": str("Game")})
	streams := []uint32{s.add(game, bandGame, nil), s.add(game, bandGame2, nil), s.add(game, bandGame, nil)}
	held := func() (n int) {
		for _, x := range streams {
			k, _ := s.recordingsOn(x)
			n += k
		}
		return n
	}
	h, stop := startCapture(t, "Game")
	waitUntil(t, "two streams recorded", func() bool { return held() == 2 })
	// What doesn't come has nothing to wait on but time.
	time.Sleep(300 * time.Millisecond)
	if n, _ := s.recordingsOn(streams[2]); n != 0 || held() != 2 {
		t.Fatalf("%d recordings held, %d of them the third stream's", held(), n)
	}
	s.end(streams[0])
	waitUntil(t, "the third stream recorded once the first ended", func() bool {
		n, _ := s.recordingsOn(streams[2])
		return n == 1 && held() == 2
	})
	stop()
	if n, some := strays(h); n > 0 {
		t.Errorf("%d samples not the app's: %v", n, some)
	}
}

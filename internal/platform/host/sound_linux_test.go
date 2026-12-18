//go:build !android

package host

import (
	"bufio"
	"bytes"
	"context"
	"encoding/binary"
	"errors"
	"io"
	"math"
	"net"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/jfreymuth/pulse/proto"
)

// pulseStandIn is a PulseAudio server for the capture's tests, speaking
// as much of the native protocol as the capture asks of one, at its
// version 13: two outputs, each with its monitor, the default between
// them, and a recording that stays on the monitor it opened on, as
// PulseAudio's own does as the default changes. A recording, once it
// runs, gets a ramp of 16-bit stereo in 5 ms pieces. Its playback streams,
// and recordings made on them, are in sound_app_linux_test.go.
type pulseStandIn struct {
	t    *testing.T
	path string
	ln   net.Listener
	done chan struct{}

	mu      sync.Mutex
	def     string
	streams []standInStream
	conns   []net.Conn
	frames  int
	standInApps
}

// standInStream is a recording: the monitor it's on and its properties.
type standInStream struct {
	source uint32
	props  proto.PropList
}

// The outputs: their names, and their monitors' indexes.
var standInSinks = map[string]uint32{"speakers": 10, "headphones": 11}

func newPulseStandIn(t *testing.T) *pulseStandIn {
	path := filepath.Join(t.TempDir(), "native")
	t.Setenv("PULSE_SERVER", "unix:"+path)
	t.Setenv("PULSE_COOKIE", filepath.Join(t.TempDir(), "none"))
	s := &pulseStandIn{t: t, path: path, def: "speakers", done: make(chan struct{}), standInApps: newStandInApps()}
	s.listen()
	go s.runLater()
	t.Cleanup(func() {
		close(s.done)
		s.mu.Lock()
		ln := s.ln
		for _, c := range s.conns {
			_ = c.Close()
		}
		s.mu.Unlock()
		_ = ln.Close()
	})
	return s
}

// listen takes connections at the stand-in's socket, as a server that
// starts.
func (s *pulseStandIn) listen() {
	ln, err := net.Listen("unix", s.path)
	if err != nil {
		s.t.Fatal(err)
	}
	s.mu.Lock()
	s.ln = ln
	s.mu.Unlock()
	go s.accept(ln)
}

func (s *pulseStandIn) accept(ln net.Listener) {
	for {
		c, err := ln.Accept()
		if err != nil {
			return
		}
		s.mu.Lock()
		s.conns = append(s.conns, c)
		s.mu.Unlock()
		go s.serve(c)
	}
}

func (s *pulseStandIn) setDefault(name string) {
	s.mu.Lock()
	s.def = name
	s.mu.Unlock()
}

// dropAll closes every connection, as a server that stops.
func (s *pulseStandIn) dropAll() {
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, c := range s.conns {
		_ = c.Close()
	}
	s.conns = nil
}

func (s *pulseStandIn) recordings() []standInStream {
	s.mu.Lock()
	defer s.mu.Unlock()
	return slices.Clone(s.streams)
}

func (s *pulseStandIn) serve(c net.Conn) {
	sc := s.joined(c)
	defer s.left(sc)
	r := bufio.NewReader(c)
	send := func(channel uint32, payload []byte) error { return sc.write(frame(channel, payload)) }
	reply := func(tag uint32, fields ...any) { _ = sc.write(command(proto.OpReply, tag, fields...)) }
	stream := -1
	for {
		head := make([]byte, 20)
		if _, err := io.ReadFull(r, head); err != nil {
			return
		}
		body := make([]byte, binary.BigEndian.Uint32(head))
		if _, err := io.ReadFull(r, body); err != nil {
			return
		}
		vals, err := decodeValues(body)
		if err != nil || len(vals) < 2 {
			s.t.Errorf("the stand-in couldn't read a request: %v", err)
			return
		}
		op, tag := vals[0].(uint32), vals[1].(uint32)
		args := vals[2:]
		if s.serveApp(sc, op, tag, args) {
			continue
		}
		s.mu.Lock()
		def := s.def
		s.mu.Unlock()
		switch op {
		case proto.OpAuth:
			reply(tag, &proto.AuthReply{Version: 13})
		case proto.OpSetClientName:
			reply(tag, &proto.SetClientNameReply{ClientIndex: 1})
		case proto.OpSubscribe, proto.OpFlushRecordStream, proto.OpDeleteRecordStream:
			reply(tag)
		case proto.OpCreateRecordStream:
			var props proto.PropList
			for _, a := range args {
				if p, ok := a.(proto.PropList); ok {
					props = p
					break
				}
			}
			s.mu.Lock()
			s.streams = append(s.streams, standInStream{source: standInSinks[def], props: props})
			stream = len(s.streams) - 1
			s.mu.Unlock()
			reply(tag, &proto.CreateRecordStreamReply{StreamIndex: uint32(stream), SourceOutputIndex: uint32(100 + stream),
				BufferMaxLength: 1 << 16, BufferFragSize: 960, SampleSpec: proto.SampleSpec{Format: 3, Channels: 2, Rate: 48000},
				ChannelMap: proto.ChannelMap{1, 2}, SourceIndex: standInSinks[def], SourceName: def + ".monitor"})
		case proto.OpCorkRecordStream:
			reply(tag)
			if corked, _ := args[1].(bool); !corked && stream >= 0 {
				go s.play(uint32(stream), send)
			}
		case proto.OpGetServerInfo:
			reply(tag, &proto.GetServerInfoReply{PackageName: "stand-in", DefaultSampleSpec: proto.SampleSpec{Format: 3, Channels: 2, Rate: 48000},
				DefaultSinkName: def})
		case proto.OpGetSinkInfo:
			reply(tag, &proto.GetSinkInfoReply{SinkName: def, SampleSpec: proto.SampleSpec{Format: 3, Channels: 2, Rate: 48000}, ChannelMap: proto.ChannelMap{1, 2},
				ChannelVolumes: proto.ChannelVolumes{0x10000, 0x10000}, MonitorSourceIndex: standInSinks[def], MonitorSourceName: def + ".monitor",
				Properties: proto.PropList{}})
		case proto.OpGetSourceOutputInfoList:
			var list []any
			for i, st := range s.recordings() {
				list = append(list, &proto.GetSourceOutputInfoReply{SourceOutpuIndex: uint32(100 + i), SourceIndex: st.source,
					SampleSpec: proto.SampleSpec{Format: 3, Channels: 2, Rate: 48000}, ChannelMap: proto.ChannelMap{1, 2}, Properties: st.props})
			}
			reply(tag, list...)
		case proto.OpGetSourceInfo:
			index, _ := args[0].(uint32)
			name := ""
			for n, i := range standInSinks {
				if i == index {
					name = n + ".monitor"
				}
			}
			reply(tag, &proto.GetSourceInfoReply{SourceIndex: index, SourceName: name, SampleSpec: proto.SampleSpec{Format: 3, Channels: 2, Rate: 48000},
				ChannelMap: proto.ChannelMap{1, 2}, ChannelVolumes: proto.ChannelVolumes{0x10000, 0x10000}, Properties: proto.PropList{}})
		default:
			s.t.Errorf("the stand-in has no answer to request %d", op)
			return
		}
	}
}

// play sends a recording a ramp, frame by frame, in 5 ms pieces, until
// its connection closes.
func (s *pulseStandIn) play(stream uint32, send func(uint32, []byte) error) {
	tick := time.NewTicker(5 * time.Millisecond)
	defer tick.Stop()
	for range tick.C {
		piece := make([]byte, 240*4)
		s.mu.Lock()
		for i := 0; i < 240; i++ {
			v := uint16(int16(s.frames % 30000))
			binary.LittleEndian.PutUint16(piece[4*i:], v)
			binary.LittleEndian.PutUint16(piece[4*i+2:], v)
			s.frames++
		}
		s.mu.Unlock()
		if send(stream, piece) != nil {
			return
		}
	}
}

// tagged writes a uint32 as a tagstruct does.
func tagged(b *bytes.Buffer, v uint32) {
	b.WriteByte('L')
	_ = binary.Write(b, binary.BigEndian, v)
}

// frame is a packet on a channel: a recording's, or 0xFFFFFFFF, the
// commands'.
func frame(channel uint32, payload []byte) []byte {
	b := make([]byte, 20+len(payload))
	binary.BigEndian.PutUint32(b, uint32(len(payload)))
	binary.BigEndian.PutUint32(b[4:], channel)
	copy(b[20:], payload)
	return b
}

// command is a command's packet: a reply, an event, a recording killed.
func command(op, tag uint32, fields ...any) []byte {
	var b bytes.Buffer
	tagged(&b, op)
	tagged(&b, tag)
	for _, f := range fields {
		encodeValue(&b, f)
	}
	return frame(0xFFFFFFFF, b.Bytes())
}

// encodeValue writes a reply's fields as PulseAudio's tagstruct does, as
// the protocol's own writer would at version 13.
func encodeValue(b *bytes.Buffer, v any) {
	rv := reflect.ValueOf(v).Elem()
	rt := rv.Type()
	for i := 0; i < rv.NumField(); i++ {
		if tag := string(rt.Field(i).Tag); tag != "" {
			if ver, err := strconv.Atoi(tag); err == nil && ver > 13 {
				continue
			}
		}
		switch f := rv.Field(i).Interface().(type) {
		case string:
			if f == "" {
				b.WriteByte('N')
			} else {
				b.WriteByte('t')
				b.WriteString(f)
				b.WriteByte(0)
			}
		case uint32:
			tagged(b, f)
		case proto.Version:
			tagged(b, uint32(f))
		case proto.SubscriptionEventType:
			tagged(b, uint32(f))
		case bool:
			if f {
				b.WriteByte('1')
			} else {
				b.WriteByte('0')
			}
		case proto.SampleSpec:
			b.Write([]byte{'a', f.Format, f.Channels})
			_ = binary.Write(b, binary.BigEndian, f.Rate)
		case proto.ChannelMap:
			b.Write([]byte{'m', byte(len(f))})
			b.Write(f)
		case proto.ChannelVolumes:
			b.Write([]byte{'v', byte(len(f))})
			for _, x := range f {
				_ = binary.Write(b, binary.BigEndian, uint32(x))
			}
		case proto.Microseconds:
			b.WriteByte('U')
			_ = binary.Write(b, binary.BigEndian, uint64(f))
		case proto.Volume:
			b.WriteByte('V')
			_ = binary.Write(b, binary.BigEndian, uint32(f))
		case proto.PropList:
			b.WriteByte('P')
			for k, x := range f {
				b.WriteByte('t')
				b.WriteString(k)
				b.WriteByte(0)
				tagged(b, uint32(len(x)))
				b.WriteByte('x')
				_ = binary.Write(b, binary.BigEndian, uint32(len(x)))
				b.Write(x)
			}
			b.WriteByte('N')
		default:
			panic("the stand-in can't write a " + rt.Field(i).Type.String())
		}
	}
}

// decodeValues reads a request's tagstruct, each value as the Go value
// the protocol's own types hold it in.
func decodeValues(body []byte) ([]any, error) {
	r := bytes.NewReader(body)
	u32 := func() uint32 {
		var v uint32
		_ = binary.Read(r, binary.BigEndian, &v)
		return v
	}
	str := func() string {
		var s []byte
		for {
			c, err := r.ReadByte()
			if err != nil || c == 0 {
				return string(s)
			}
			s = append(s, c)
		}
	}
	var out []any
	for r.Len() > 0 {
		t, _ := r.ReadByte()
		switch t {
		case 'L', 'V':
			out = append(out, u32())
		case 't':
			out = append(out, str())
		case 'N':
			out = append(out, "")
		case '1', '0':
			out = append(out, t == '1')
		case 'B':
			c, _ := r.ReadByte()
			out = append(out, c)
		case 'R', 'r', 'U':
			var v uint64
			_ = binary.Read(r, binary.BigEndian, &v)
			out = append(out, v)
		case 'a':
			f, _ := r.ReadByte()
			ch, _ := r.ReadByte()
			out = append(out, proto.SampleSpec{Format: f, Channels: ch, Rate: u32()})
		case 'x':
			x := make([]byte, u32())
			_, _ = io.ReadFull(r, x)
			out = append(out, x)
		case 'm':
			n, _ := r.ReadByte()
			m := make([]byte, n)
			_, _ = io.ReadFull(r, m)
			out = append(out, proto.ChannelMap(m))
		case 'v':
			n, _ := r.ReadByte()
			v := make(proto.ChannelVolumes, n)
			for i := range v {
				v[i] = proto.Volume(u32())
			}
			out = append(out, v)
		case 'P':
			p := proto.PropList{}
			for {
				k, _ := r.ReadByte()
				if k == 'N' {
					break
				}
				key := str()
				_, _ = r.ReadByte()
				u32()
				_, _ = r.ReadByte()
				x := make([]byte, u32())
				_, _ = io.ReadFull(r, x)
				p[key] = x
			}
			out = append(out, p)
		default:
			return out, errors.New("a tagstruct value of type " + string(t))
		}
	}
	return out, nil
}

// heard keeps what a capture hands over.
type heard struct {
	mu       sync.Mutex
	frames   []int16
	rates    []int
	problems []string
}

func (h *heard) take(pcm []int16, rate int) {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.frames = append(h.frames, pcm...)
	if len(h.rates) == 0 || h.rates[len(h.rates)-1] != rate {
		h.rates = append(h.rates, rate)
	}
}

func (h *heard) problem(why string) {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.problems = append(h.problems, why)
}

func (h *heard) count() int {
	h.mu.Lock()
	defer h.mu.Unlock()
	return len(h.frames) / 2
}

func waitUntil(t *testing.T, what string, ok func() bool) {
	t.Helper()
	end := time.Now().Add(10 * time.Second)
	for !ok() {
		if time.Now().After(end) {
			t.Fatalf("timed out waiting for %s", what)
		}
		time.Sleep(10 * time.Millisecond)
	}
}

// The capture records the default output's monitor over PulseAudio's
// protocol, 16-bit stereo at 48 kHz, as the server sends it; and opens
// again on the new default's monitor once its recording has sat on the
// old one's for two seconds, which PulseAudio leaves it on.
func TestCaptureSoundFollowsTheDefaultOutput(t *testing.T) {
	s := newPulseStandIn(t)
	h := &heard{}
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan error, 1)
	go func() { done <- CaptureSound(ctx, h.take, h.problem) }()
	defer func() {
		cancel()
		if err := <-done; err != nil {
			t.Errorf("the capture ended with %v", err)
		}
	}()

	waitUntil(t, "a second of sound", func() bool { return h.count() >= 48000 })
	h.mu.Lock()
	ramp := slices.Clone(h.frames[:2000])
	rates, problems := slices.Clone(h.rates), slices.Clone(h.problems)
	h.mu.Unlock()
	for i := 0; i+1 < len(ramp); i += 2 {
		if ramp[i] != ramp[i+1] || (i >= 2 && ramp[i] != ramp[i-2]+1) {
			t.Fatalf("the capture's frames aren't the server's ramp: %v", ramp[max(0, i-4):i+4])
		}
	}
	if !slices.Equal(rates, []int{48000}) || !slices.Equal(problems, []string{""}) {
		t.Errorf("the capture reported rates %v and problems %q", rates, problems)
	}
	streams := s.recordings()
	if len(streams) != 1 || streams[0].source != standInSinks["speakers"] || streams[0].props[streamKey] == nil {
		t.Fatalf("the server's recordings: %+v", streams)
	}

	s.setDefault("headphones")
	moved := time.Now()
	waitUntil(t, "a recording on the new default's monitor", func() bool {
		r := s.recordings()
		return len(r) == 2 && r[1].source == standInSinks["headphones"]
	})
	if d := time.Since(moved); d < 900*time.Millisecond || d > 4*time.Second {
		t.Errorf("the capture followed the default after %s, not two seconds of its stream astray", d)
	}
	before := h.count()
	waitUntil(t, "sound from the new recording", func() bool { return h.count() > before+4800 })
}

// A server that goes away is tried again each second, and a capture with
// none to connect to says so.
func TestCaptureSoundWithNoServer(t *testing.T) {
	s := newPulseStandIn(t)
	h := &heard{}
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan error, 1)
	go func() { done <- CaptureSound(ctx, h.take, h.problem) }()
	waitUntil(t, "sound", func() bool { return h.count() > 4800 })

	_ = s.ln.Close()
	s.dropAll()
	waitUntil(t, "the capture saying there's no server", func() bool {
		h.mu.Lock()
		defer h.mu.Unlock()
		return slices.Contains(h.problems, errNoServer.Error())
	})
	cancel()
	if err := <-done; err != nil {
		t.Errorf("the capture ended with %v", err)
	}
}

// TestCaptureProbe reads this computer's sound where DENS_CAPTURE_PROBE
// is set, as the Flatpak e2e runs it inside the Flatpak's sandbox, through
// the socket its permission gives it: from the first sound, which may take
// the server a while, for two seconds, failing unless a tone comes, at
// least -20 dB, and nearly all of it.
func TestCaptureProbe(t *testing.T) {
	if os.Getenv("DENS_CAPTURE_PROBE") == "" {
		t.Skip("set DENS_CAPTURE_PROBE to read this computer's sound")
	}
	h := &heard{}
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan error, 1)
	start := time.Now()
	go func() { done <- CaptureSound(ctx, h.take, h.problem) }()
	for h.count() == 0 {
		if time.Since(start) > 10*time.Second {
			h.mu.Lock()
			defer h.mu.Unlock()
			t.Fatalf("no sound came in 10 s, the capture's problems %q", h.problems)
		}
		time.Sleep(10 * time.Millisecond)
	}
	first := time.Since(start)
	h.mu.Lock()
	from := len(h.frames)
	h.mu.Unlock()
	time.Sleep(2 * time.Second)
	cancel()
	if err := <-done; err != nil {
		t.Fatal(err)
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	frames := h.frames[from:]
	var sum float64
	for _, v := range frames {
		sum += float64(v) * float64(v)
	}
	level := math.Inf(-1)
	if len(frames) > 0 {
		level = 20 * math.Log10(math.Sqrt(sum/float64(len(frames)))/32768)
	}
	t.Logf("read the first sound %s after opening, then %d frames in 2 s at %v, at %.1f dB, its problems %q", first.Round(time.Millisecond),
		len(frames)/2, h.rates, level, h.problems)
	if len(frames)/2 < 2*48000*9/10 || level < -20 {
		t.Fatalf("no tone came: %d frames at %.1f dB", len(frames)/2, level)
	}
}

// toneLevel is the loudest a tone is in interleaved 16-bit stereo at
// 48 kHz, in either channel, in dBFS, a full-scale sine reading 0: by
// Goertzel's filter over each 100 ms Hann window in turn, which is
// normalised by the window's sum, not its length.
func toneLevel(pcm []int16, hz float64) float64 {
	const n = soundRate / 10
	w := make([]float64, n)
	var sum float64
	for i := range w {
		w[i] = 0.5 - 0.5*math.Cos(2*math.Pi*float64(i)/n)
		sum += w[i]
	}
	k := 2 * math.Cos(2*math.Pi*hz/soundRate)
	best := math.Inf(-1)
	for at := 0; at+2*n <= len(pcm); at += 2 * n {
		for ch := range 2 {
			var s1, s2 float64
			for i, wi := range w {
				s1, s2 = wi*float64(pcm[at+2*i+ch])+k*s1-s2, s1
			}
			amp := 2 * math.Sqrt(max(0, s1*s1+s2*s2-k*s1*s2)) / sum
			best = max(best, 20*math.Log10(amp/32768))
		}
	}
	return best
}

// sine is seconds of a tone at a level in dBFS, in the left channel and,
// if both, the right.
func sine(hz, level, seconds float64, both bool) []int16 {
	amp := 32768 * math.Pow(10, level/20)
	out := make([]int16, 2*int(seconds*soundRate))
	for i := range len(out) / 2 {
		v := int16(math.Max(-32768, math.Min(32767, math.Round(amp*math.Sin(2*math.Pi*hz*float64(i)/soundRate)))))
		out[2*i] = v
		if both {
			out[2*i+1] = v
		}
	}
	return out
}

// The probe's measure reads a full-scale sine at 0 dBFS, a quieter one at
// its level, in either channel, and nothing of it at another tone's
// frequency.
func TestToneLevel(t *testing.T) {
	cases := []struct {
		hz, level float64
		both      bool
	}{{440, 0, true}, {440, -20, true}, {660, -20, false}, {1000, -40, true}}
	for _, c := range cases {
		pcm := sine(c.hz, c.level, 0.5, c.both)
		if got := toneLevel(pcm, c.hz); math.Abs(got-c.level) > 0.1 {
			t.Errorf("%g Hz at %g dBFS reads %.2f", c.hz, c.level, got)
		}
		for _, other := range []float64{440, 660, 1000} {
			if other != c.hz {
				if got := toneLevel(pcm, other); got > c.level-60 {
					t.Errorf("%g Hz at %g dBFS reads %.1f at %g Hz", c.hz, c.level, got, other)
				}
			}
		}
	}
	if got := toneLevel(nil, 440); !math.IsInf(got, -1) {
		t.Errorf("no sound reads %.1f", got)
	}
}

// TestCaptureAppProbe reads one app's sound on this computer where
// DENS_CAPTURE_APP_PROBE is set, NAME,HZ,OTHERHZ[,SECONDS[,gaps]], as the
// Flatpak e2e runs it in the Flatpak's sandbox: it waits up to 10 s for
// the app to be listed, then reads it from its first sound for SECONDS,
// 2 unless given, and fails unless HZ came at -26 dBFS or more in some
// 100 ms, OTHERHZ never above -60, and, unless gaps, nearly every frame.
func TestCaptureAppProbe(t *testing.T) {
	spec := os.Getenv("DENS_CAPTURE_APP_PROBE")
	if spec == "" {
		t.Skip("set DENS_CAPTURE_APP_PROBE to NAME,HZ,OTHERHZ[,SECONDS[,gaps]] to read an app's sound on this computer")
	}
	f := strings.Split(spec, ",")
	if len(f) < 3 || len(f) > 5 || (len(f) == 5 && f[4] != "gaps") {
		t.Fatalf("DENS_CAPTURE_APP_PROBE is %q, not NAME,HZ,OTHERHZ[,SECONDS[,gaps]]", spec)
	}
	name, seconds, gaps := f[0], 2.0, len(f) == 5
	hz, err1 := strconv.ParseFloat(f[1], 64)
	other, err2 := strconv.ParseFloat(f[2], 64)
	var err3 error
	if len(f) > 3 {
		seconds, err3 = strconv.ParseFloat(f[3], 64)
	}
	if err := errors.Join(err1, err2, err3); err != nil || seconds <= 0 {
		t.Fatalf("DENS_CAPTURE_APP_PROBE is %q: %v", spec, err)
	}

	lists := make(chan []string, 1024)
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan error, 1)
	go func() {
		done <- WatchSoundApps(ctx, func(names []string) {
			select {
			case lists <- names:
			default:
			}
		})
	}()
	start := time.Now()
	var counts []int
	for listed := false; !listed; {
		select {
		case names := <-lists:
			counts = append(counts, len(names))
			listed = slices.Contains(names, name)
		case <-time.After(10*time.Second - time.Since(start)):
			cancel()
			<-done
			t.Fatalf("%q wasn't listed in 10 s: %d lists came, of %v apps", name, len(counts), counts)
		}
	}
	listedAfter := time.Since(start)
	cancel()
	if err := <-done; err != nil {
		t.Fatal(err)
	}

	h := &heard{}
	ctx, cancel = context.WithCancel(context.Background())
	defer cancel()
	start = time.Now()
	go func() { done <- CaptureApp(ctx, name, h.take, h.problem) }()
	for h.count() == 0 {
		if time.Since(start) > 10*time.Second {
			cancel()
			<-done
			h.mu.Lock()
			defer h.mu.Unlock()
			t.Fatalf("no sound came in 10 s, the capture's problems %q", h.problems)
		}
		time.Sleep(10 * time.Millisecond)
	}
	first := time.Since(start)
	h.mu.Lock()
	from := len(h.frames)
	h.mu.Unlock()
	time.Sleep(time.Duration(seconds * float64(time.Second)))
	cancel()
	if err := <-done; err != nil {
		t.Fatal(err)
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	frames := h.frames[from:]
	level, otherLevel := toneLevel(frames, hz), toneLevel(frames, other)
	t.Logf("listed after %s; the first sound %s after opening, then %d frames in %g s at %v; %g Hz at %.1f dBFS, %g Hz at %.1f; problems %q",
		listedAfter.Round(time.Millisecond), first.Round(time.Millisecond), len(frames)/2, seconds, h.rates, hz, level, other, otherLevel, h.problems)
	if level < -26 || otherLevel > -60 || (!gaps && float64(len(frames)/2) < 0.9*seconds*soundRate) {
		t.Fatalf("%d frames, %g Hz at %.1f dBFS and %g Hz at %.1f", len(frames)/2, hz, level, other, otherLevel)
	}
}

//go:build linux

package main

import (
	"crypto/rand"
	"encoding/binary"
	"encoding/hex"
	"flag"
	"fmt"
	"math"
	"os"
	"strconv"
	"strings"
	"sync"
	"time"

	"dens.chat/spikes/m29-app-sound/measure"
	"github.com/jfreymuth/pulse/proto"
)

const (
	rate  = 48000
	piece = 240 // 5 ms
	// streamKey tells the probe's own record streams from others.
	streamKey = "dens.spike"
)

// stream is one recording on one sink input, its pieces queued for the
// mixer.
type stream struct {
	index, output, input uint32
	opened               time.Time
	first                time.Duration
	frames               int64
	queue                []int16
	started              bool
	short, dropped       int
	removedAt            time.Time
	key                  string
}

// rec records every playback stream of one app at once, each on its own
// record stream (DirectOnInputIndex), and mixes them in Go into one
// 48 kHz stereo signal, measured each second at -freqs. It follows the
// app's streams as they come and go by the subscription. With -beside it
// reads the default output's monitor at once on a connection of its own,
// as Relay's capture does, measured apart.
func rec(args []string) error {
	fs := flag.NewFlagSet("rec", flag.ExitOnError)
	pick := fs.String("app", "", "the app: its application.name, or binary:NAME, or pid:N")
	secs := fs.Float64("secs", 10, "how long to record")
	freqs := fs.String("freqs", "440,660,880", "the tones to measure")
	source := fs.String("source", "", `the source to name: "" (none), "default" (@DEFAULT_MONITOR@) or "sink" (the stream's sink's monitor)`)
	noMove := fs.Bool("nomove", false, "ask the server not to move the recording")
	beside := fs.Bool("beside", false, "read the default output's monitor at once, as Relay does")
	quiet := fs.Bool("quiet", false, "print only the summary")
	wav := fs.String("wav", "", "write the mix to this file")
	lean := fs.Bool("lean", false, "only read and count, as the shipped capture would, to measure CPU")
	index := fs.Int("index", -1, "also record this sink input, by its index, whatever it is, gone or not")
	extra := fs.String("props", "", "more properties of each recording, as key=value,key=value")
	fs.Parse(args)
	if *pick == "" {
		return fmt.Errorf("-app is required")
	}
	var fl []float64
	for _, s := range strings.Split(*freqs, ",") {
		f, err := strconv.ParseFloat(s, 64)
		if err != nil {
			return err
		}
		fl = append(fl, f)
	}
	start := time.Now()
	stamp := func() string { return fmt.Sprintf("%7.3f", time.Since(start).Seconds()) }
	logf := func(format string, a ...any) {
		if !*quiet {
			fmt.Printf(stamp()+" "+format+"\n", a...)
		}
	}
	cpu0 := cpuTime()

	var mu sync.Mutex
	streams := map[uint32]*stream{} // by record stream index
	k, err := connect("Dens spike rec", func(index uint32, b []byte) {
		mu.Lock()
		defer mu.Unlock()
		s := streams[index]
		if s == nil {
			return
		}
		if s.frames == 0 {
			s.first = time.Since(s.opened)
		}
		n := len(b) / 4
		s.frames += int64(n)
		if *lean {
			return
		}
		for i := 0; i < 2*n; i++ {
			s.queue = append(s.queue, int16(binary.LittleEndian.Uint16(b[2*i:])))
		}
		// Hold at most 200 ms; past that the mixer fell behind.
		if over := len(s.queue) - 2*rate/5; over > 0 {
			s.queue = s.queue[over:]
			s.dropped += over / 2
		}
	})
	if err != nil {
		return err
	}
	defer k.close()
	if err := k.c.Request(&proto.Subscribe{Mask: proto.SubscriptionMaskSinkInput | proto.SubscriptionMaskSourceInput}, nil); err != nil {
		return fmt.Errorf("subscribe: %w", err)
	}

	matches := func(a app) bool {
		switch {
		case strings.HasPrefix(*pick, "binary:"):
			return a.client != nil && prop(a.client.Properties, "application.process.binary") == (*pick)[7:]
		case strings.HasPrefix(*pick, "pid:"):
			return a.client != nil && prop(a.client.Properties, "application.process.id") == (*pick)[4:]
		}
		return a.name() == *pick
	}
	byInput := map[uint32]*stream{}
	open := func(a app) {
		in := a.input
		if byInput[in.SinkInputIndex] != nil {
			return
		}
		srcName := ""
		switch *source {
		case "default":
			srcName = "@DEFAULT_MONITOR@"
		case "sink":
			var sink proto.GetSinkInfoReply
			if err := k.c.Request(&proto.GetSinkInfo{SinkIndex: in.SinkIndex}, &sink); err == nil {
				srcName = sink.MonitorSourceName
			}
		}
		id := make([]byte, 8)
		_, _ = rand.Read(id)
		key := hex.EncodeToString(id)
		s := &stream{input: in.SinkInputIndex, opened: time.Now(), key: key}
		props := proto.PropList{"media.name": proto.PropListString("Dens spike app sound"), streamKey: proto.PropListString(key)}
		for _, kv := range strings.Split(*extra, ",") {
			if k, v, ok := strings.Cut(kv, "="); ok {
				props[k] = proto.PropListString(v)
			}
		}
		var reply proto.CreateRecordStreamReply
		err := k.c.Request(&proto.CreateRecordStream{
			SampleSpec:         proto.SampleSpec{Format: proto.FormatInt16LE, Channels: 2, Rate: rate},
			ChannelMap:         proto.ChannelMap{proto.ChannelLeft, proto.ChannelRight},
			ChannelVolumes:     proto.ChannelVolumes{0x100, 0x100},
			SourceIndex:        proto.Undefined,
			SourceName:         srcName,
			BufferMaxLength:    proto.Undefined,
			BufferFragSize:     piece * 4,
			AdjustLatency:      true,
			NoMove:             *noMove,
			DirectOnInputIndex: in.SinkInputIndex,
			Properties:         props,
		}, &reply)
		if err != nil {
			logf("open on sink-input #%d (%q, source %q): %v", in.SinkInputIndex, in.MediaName, srcName, err)
			return
		}
		s.index, s.output = reply.StreamIndex, reply.SourceOutputIndex
		mu.Lock()
		streams[s.index] = s
		mu.Unlock()
		byInput[in.SinkInputIndex] = s
		where := sourceOf(k, s.output)
		logf("recording sink-input #%d %q (%s) as stream %d, source-output #%d on %q, %s %dch %dHz, frag %d",
			in.SinkInputIndex, in.MediaName, a.name(), s.index, s.output, where, fmtName(reply.Format), reply.Channels, reply.Rate, reply.BufferFragSize)
		if reply.Rate != rate || reply.Channels != 2 || reply.Format != proto.FormatInt16LE {
			logf("  not the format asked for")
		}
	}
	as, err := apps(k)
	if err != nil {
		return err
	}
	for _, a := range as {
		if matches(a) {
			open(a)
		}
	}
	if *index >= 0 {
		// A stream that may be gone already, as one that ended between
		// its new event and the recording.
		open(app{input: &proto.GetSinkInputInfoReply{SinkInputIndex: uint32(*index), MediaName: "by index"}})
	}

	// Beside: the default output's monitor, as Relay reads it.
	var besideWin *measure.Window
	var besideMu sync.Mutex
	var besideFrames int64
	if *beside {
		besideWin = &measure.Window{Rate: rate, Frames: rate}
		var pcm []int16
		bk, err := connect("Dens spike relay", func(_ uint32, b []byte) {
			besideMu.Lock()
			defer besideMu.Unlock()
			pcm = pcm[:0]
			for i := 0; i+2 <= len(b); i += 2 {
				pcm = append(pcm, int16(binary.LittleEndian.Uint16(b[i:])))
			}
			besideFrames += int64(len(pcm) / 2)
			if !*lean {
				besideWin.Add(pcm)
			}
		})
		if err != nil {
			return err
		}
		defer bk.close()
		var reply proto.CreateRecordStreamReply
		if err := bk.c.Request(&proto.CreateRecordStream{
			SampleSpec:         proto.SampleSpec{Format: proto.FormatInt16LE, Channels: 2, Rate: rate},
			ChannelMap:         proto.ChannelMap{proto.ChannelLeft, proto.ChannelRight},
			ChannelVolumes:     proto.ChannelVolumes{0x100, 0x100},
			SourceIndex:        proto.Undefined,
			SourceName:         "@DEFAULT_MONITOR@",
			BufferMaxLength:    proto.Undefined,
			BufferFragSize:     piece * 4,
			AdjustLatency:      true,
			DirectOnInputIndex: proto.Undefined,
			Properties:         proto.PropList{"media.name": proto.PropListString("Dens spike Relay")},
		}, &reply); err != nil {
			return fmt.Errorf("the default monitor: %w", err)
		}
		logf("beside: the default output's monitor, %dHz", reply.Rate)
	}

	// The mixer: every 5 ms of the wall clock, a piece of each stream that
	// has started (20 ms queued), summed with saturation.
	win := &measure.Window{Rate: rate, Frames: rate}
	var wavOut []int16
	mix := make([]int32, 2*piece)
	out := make([]int16, 2*piece)
	var mixed int64
	// Silence in 10 ms blocks, for the gaps between tracks.
	var silentRun int
	var gaps []int
	var reports []measure.Report
	tick := time.NewTicker(5 * time.Millisecond)
	defer tick.Stop()
	second := time.NewTicker(time.Second)
	defer second.Stop()
	tickC, secondC := tick.C, second.C
	if *lean {
		tick.Stop()
		second.Stop()
		tickC, secondC = nil, nil
	}
	end := time.After(time.Duration(*secs * float64(time.Second)))
	next := time.Now()
	var killed []string
	for {
		select {
		case <-end:
			cpu := cpuTime() - cpu0
			wall := time.Since(start)
			if *wav != "" {
				writeWav(*wav, wavOut)
			}
			mu.Lock()
			for _, s := range streams {
				logf("stream %d on sink-input #%d still open: %d frames, first after %v, short %d, dropped %d",
					s.index, s.input, s.frames, s.first.Round(time.Millisecond), s.short, s.dropped)
			}
			mu.Unlock()
			mu.Lock()
			var got int64
			for _, s := range streams {
				got += s.frames
			}
			mu.Unlock()
			fmt.Printf("summary: recorded %d frames on open streams (%.0f/s)\n", got, float64(got)/wall.Seconds())
			fmt.Printf("summary: app=%q mixed=%d frames (%.0f/s) cpu=%.2f%% of a core, gaps(ms)=%v, killed=%v\n",
				*pick, mixed, float64(mixed)/wall.Seconds(), 100*cpu.Seconds()/wall.Seconds(), gaps, killed)
			if len(reports) > 0 {
				fmt.Printf("summary: median levels %s\n", median(reports))
			}
			if *beside {
				besideMu.Lock()
				fmt.Printf("summary: beside, the default monitor: %d frames (%.0f/s)\n", besideFrames, float64(besideFrames)/wall.Seconds())
				besideMu.Unlock()
			}
			return nil
		case m := <-k.msgs:
			switch m := m.(type) {
			case *proto.SubscribeEvent:
				fac, typ := m.Event.GetFacility(), m.Event.GetType()
				switch {
				case fac == proto.EventSinkSinkInput && typ == proto.EventNew:
					var in proto.GetSinkInputInfoReply
					if err := k.c.Request(&proto.GetSinkInputInfo{SinkInputIndex: m.Index}, &in); err != nil {
						logf("new sink-input #%d gone before asked: %v", m.Index, err)
						continue
					}
					a := app{input: &in}
					var cl proto.GetClientInfoReply
					if err := k.c.Request(&proto.GetClientInfo{ClientIndex: in.ClientIndex}, &cl); err == nil {
						a.client = &cl
					}
					logf("new sink-input #%d %q of %q", m.Index, in.MediaName, a.name())
					if matches(a) {
						open(a)
					}
				case fac == proto.EventSinkSinkInput && typ == proto.EventRemove:
					logf("sink-input #%d removed", m.Index)
					if s := byInput[m.Index]; s != nil {
						s.removedAt = time.Now()
						// Where the recording sits once its stream went,
						// if the server kept it.
						go func(s *stream) {
							time.Sleep(300 * time.Millisecond)
							mu.Lock()
							alive := streams[s.index] != nil
							mu.Unlock()
							if alive {
								k.msgs <- fmt.Sprintf("after its stream went, stream %d still records, on %q", s.index, sourceOf(k, s.output))
							}
						}(s)
					}
				case fac == proto.EventSinkSourceOutput && typ == proto.EventChange:
					mu.Lock()
					var mine *stream
					for _, s := range streams {
						if s.output == m.Index {
							mine = s
						}
					}
					mu.Unlock()
					if mine != nil && !mine.removedAt.IsZero() {
						logf("source-output #%d (ours) changed: now on %q", m.Index, sourceOf(k, m.Index))
					}
				}
			case *proto.RecordStreamKilled:
				mu.Lock()
				s := streams[m.StreamIndex]
				delete(streams, m.StreamIndex)
				mu.Unlock()
				if s != nil {
					delete(byInput, s.input)
					after := "before its stream's removal event"
					if !s.removedAt.IsZero() {
						after = fmt.Sprintf("%v after its stream's removal event", time.Since(s.removedAt).Round(time.Millisecond))
					}
					logf("stream %d (sink-input #%d) killed %s: %d frames (%.0f ms), first after %v",
						s.index, s.input, after, s.frames, float64(s.frames)/rate*1000, s.first.Round(time.Millisecond))
					killed = append(killed, fmt.Sprintf("#%d:%dms", s.input, s.frames*1000/rate))
					// A stream moved to another output kills its recording
					// on PulseAudio, and stays: record it again.
					var in proto.GetSinkInputInfoReply
					if err := k.c.Request(&proto.GetSinkInputInfo{SinkInputIndex: s.input}, &in); err == nil {
						a := app{input: &in}
						var cl proto.GetClientInfoReply
						if err := k.c.Request(&proto.GetClientInfo{ClientIndex: in.ClientIndex}, &cl); err == nil {
							a.client = &cl
						}
						logf("sink-input #%d is still there, on sink #%d: recording it again", s.input, in.SinkIndex)
						open(a)
					}
				}
			case *proto.RecordStreamMoved:
				logf("%s", describe(m))
			case string:
				logf("%s", m)
			default:
				if s := describe(m); s != "" {
					logf("%s", s)
				}
			}
		case <-secondC:
			r := win.Take(fl)
			if len(win.Left) > 0 || true {
				reports = append(reports, r)
			}
			mu.Lock()
			n := len(streams)
			mu.Unlock()
			logf("mix: %s (streams %d)", r, n)
			if *beside {
				besideMu.Lock()
				if len(besideWin.Left) >= rate/2 {
					logf("beside: %s", besideWin.Take(fl))
				}
				besideMu.Unlock()
			}
		case <-tickC:
			// Catch up to the wall clock a piece at a time.
			for !next.After(time.Now()) {
				next = next.Add(5 * time.Millisecond)
				clear(mix)
				mu.Lock()
				for _, s := range streams {
					if !s.started {
						if len(s.queue) < 2*rate/50 {
							continue
						}
						s.started = true
					}
					n := min(len(s.queue), 2*piece)
					if n < 2*piece {
						s.short++
					}
					for i := 0; i < n; i++ {
						mix[i] += int32(s.queue[i])
					}
					s.queue = s.queue[n:]
				}
				mu.Unlock()
				var energy float64
				for i, v := range mix {
					out[i] = int16(max(-32768, min(32767, v)))
					energy += float64(v) * float64(v)
				}
				mixed += piece
				win.Add(out)
				if *wav != "" {
					wavOut = append(wavOut, out...)
				}
				// A piece under -60 dBFS RMS counts as silence.
				if math.Sqrt(energy/float64(len(mix))) < 32.8 {
					silentRun++
				} else {
					if silentRun >= 4 {
						gaps = append(gaps, silentRun*5)
					}
					silentRun = 0
				}
			}
		}
	}
}

// sourceOf names the source a source-output records from.
func sourceOf(k *conn, output uint32) string {
	var o proto.GetSourceOutputInfoReply
	if err := k.c.Request(&proto.GetSourceOutputInfo{SourceOutpuIndex: output}, &o); err != nil {
		return "(gone: " + err.Error() + ")"
	}
	var src proto.GetSourceInfoReply
	if err := k.c.Request(&proto.GetSourceInfo{SourceIndex: o.SourceIndex}, &src); err != nil {
		return fmt.Sprintf("source #%d", o.SourceIndex)
	}
	return src.SourceName
}

// median is each tone's median level over the reports, in each channel.
func median(rs []measure.Report) measure.Report {
	out := measure.Report{Freqs: rs[0].Freqs}
	pick := func(get func(measure.Report) float64) float64 {
		vs := make([]float64, 0, len(rs))
		for _, r := range rs {
			vs = append(vs, get(r))
		}
		for i := range vs {
			for j := i + 1; j < len(vs); j++ {
				if vs[j] < vs[i] {
					vs[i], vs[j] = vs[j], vs[i]
				}
			}
		}
		return vs[len(vs)/2]
	}
	for i := range out.Freqs {
		out.Left = append(out.Left, pick(func(r measure.Report) float64 { return r.Left[i] }))
		out.Right = append(out.Right, pick(func(r measure.Report) float64 { return r.Right[i] }))
	}
	out.RMSL = pick(func(r measure.Report) float64 { return r.RMSL })
	out.RMSR = pick(func(r measure.Report) float64 { return r.RMSR })
	return out
}

// cpuTime is the process's user and system time.
func cpuTime() time.Duration {
	b, err := os.ReadFile("/proc/self/stat")
	if err != nil {
		return 0
	}
	s := string(b)
	f := strings.Fields(s[strings.LastIndexByte(s, ')')+2:])
	u, _ := strconv.ParseInt(f[11], 10, 64)
	sy, _ := strconv.ParseInt(f[12], 10, 64)
	return time.Duration(u+sy) * time.Second / 100
}

func writeWav(path string, pcm []int16) {
	f, err := os.Create(path)
	if err != nil {
		return
	}
	defer f.Close()
	n := uint32(len(pcm) * 2)
	h := make([]byte, 44)
	copy(h, "RIFF")
	binary.LittleEndian.PutUint32(h[4:], 36+n)
	copy(h[8:], "WAVEfmt ")
	binary.LittleEndian.PutUint32(h[16:], 16)
	binary.LittleEndian.PutUint16(h[20:], 1)
	binary.LittleEndian.PutUint16(h[22:], 2)
	binary.LittleEndian.PutUint32(h[24:], rate)
	binary.LittleEndian.PutUint32(h[28:], rate*4)
	binary.LittleEndian.PutUint16(h[32:], 4)
	binary.LittleEndian.PutUint16(h[34:], 16)
	copy(h[36:], "data")
	binary.LittleEndian.PutUint32(h[40:], n)
	f.Write(h)
	b := make([]byte, n)
	for i, v := range pcm {
		binary.LittleEndian.PutUint16(b[2*i:], uint16(v))
	}
	f.Write(b)
}

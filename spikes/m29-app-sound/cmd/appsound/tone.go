//go:build linux

package main

import (
	"encoding/binary"
	"flag"
	"fmt"
	"math"
	"math/rand/v2"
	"os/exec"
	"strconv"
	"strings"
	"sync"
	"time"

	"dens.chat/spikes/m29-app-sound/measure"
	"github.com/jfreymuth/pulse/proto"
)

// tone plays as one client, named -name, one stream per frequency in
// -freqs at once, each in -tracks tracks of -track seconds with -gap
// between them, every track a new stream (a sink input), as a player
// between tracks does; -tracks 0 plays one track for ever. -cork-at and
// -cork-for pause the first stream once, as a player's pause does.
func tone(args []string) error {
	fs := flag.NewFlagSet("tone", flag.ExitOnError)
	name := fs.String("name", "Tone", "the client's application.name")
	freqs := fs.String("freqs", "440", "one stream per frequency, comma-separated")
	level := fs.Float64("db", -20, "level in dBFS")
	sink := fs.String("sink", "", "the sink to play to, else the default")
	tracks := fs.Int("tracks", 0, "tracks per stream; 0 plays for ever")
	track := fs.Float64("track", 3, "seconds per track")
	gap := fs.Duration("gap", 300*time.Millisecond, "time between tracks")
	rate := fs.Int("rate", 48000, "the stream's rate")
	side := fs.String("chan", "both", "both, left or right")
	corkAt := fs.Duration("cork-at", 0, "pause the first stream this long in")
	corkFor := fs.Duration("cork-for", time.Second, "and for this long")
	latency := fs.Duration("latency", 40*time.Millisecond, "the stream's target buffer")
	flash := fs.Duration("flash", 0, "every this long, turn X's root window white and play 100 ms of the tone with it, then black; silent between")
	fs.Parse(args)
	// Each frequency may end in L or R, its stream playing in that
	// channel alone; "noise" is white noise.
	var fl []float64
	var sides []string
	for _, s := range strings.Split(*freqs, ",") {
		side := *side
		switch {
		case strings.HasSuffix(s, "L"):
			s, side = s[:len(s)-1], "left"
		case strings.HasSuffix(s, "R"):
			s, side = s[:len(s)-1], "right"
		}
		f := -1.0
		if s != "noise" {
			var err error
			if f, err = strconv.ParseFloat(s, 64); err != nil {
				return err
			}
		}
		fl = append(fl, f)
		sides = append(sides, side)
	}

	var mu sync.Mutex
	players := map[uint32]*player{}
	k, err := connect(*name, nil)
	if err != nil {
		return err
	}
	defer k.close()
	// The server asks each stream for more as it plays.
	go func() {
		for m := range k.msgs {
			switch m := m.(type) {
			case *proto.Request:
				mu.Lock()
				p := players[m.StreamIndex]
				mu.Unlock()
				if p != nil {
					p.more(int(m.Length))
				}
			case *proto.Underflow, *proto.Started:
			default:
				if s := describe(m); s != "" {
					fmt.Println("tone:", s)
				}
			}
		}
	}()

	var wg sync.WaitGroup
	start := time.Now()
	for i, f := range fl {
		wg.Add(1)
		go func(i int, f float64) {
			defer wg.Done()
			for t := 0; *tracks == 0 || t < *tracks; t++ {
				if t > 0 {
					time.Sleep(*gap)
				}
				frames := int64(*track * float64(*rate))
				if *tracks == 0 {
					frames = -1
				}
				p := &player{k: k, rate: *rate, freq: f, level: *level, frames: frames,
					left: sides[i] != "right", right: sides[i] != "left"}
				if *flash > 0 {
					p.gate = flasher(*rate, *flash, start)
				}
				var reply proto.CreatePlaybackStreamReply
				tlen := uint32(*latency) / uint32(time.Millisecond) * uint32(*rate) / 1000 * 4
				err := k.c.Request(&proto.CreatePlaybackStream{
					SampleSpec:            proto.SampleSpec{Format: proto.FormatInt16LE, Channels: 2, Rate: uint32(*rate)},
					ChannelMap:            proto.ChannelMap{proto.ChannelLeft, proto.ChannelRight},
					SinkIndex:             proto.Undefined,
					SinkName:              *sink,
					BufferMaxLength:       proto.Undefined,
					BufferTargetLength:    tlen,
					BufferPrebufferLength: proto.Undefined,
					BufferMinimumRequest:  proto.Undefined,
					// A stream of its own, as libpulse gives each, unsynced.
					SyncID:         uint32(i*1000 + t + 1),
					ChannelVolumes: proto.ChannelVolumes{proto.VolumeNorm, proto.VolumeNorm},
					AdjustLatency:  true,
					Properties: proto.PropList{
						"media.name": proto.PropListString(fmt.Sprintf("%s %gHz track %d", *name, f, t+1)),
					},
				}, &reply)
				if err != nil {
					fmt.Println("tone: create:", err)
					return
				}
				p.index = reply.StreamIndex
				mu.Lock()
				players[p.index] = p
				mu.Unlock()
				fmt.Printf("tone %7.3f %gHz track %d on sink-input #%d sink %q %dHz\n", time.Since(start).Seconds(), f, t+1, reply.SinkInputIndex, reply.SinkName, reply.Rate)
				p.more(int(reply.Missing))
				if i == 0 && t == 0 && *corkAt > 0 {
					go func() {
						time.Sleep(*corkAt)
						k.c.Request(&proto.CorkPlaybackStream{StreamIndex: p.index, Corked: true}, nil)
						fmt.Printf("tone %7.3f corked\n", time.Since(start).Seconds())
						time.Sleep(*corkFor)
						k.c.Request(&proto.CorkPlaybackStream{StreamIndex: p.index, Corked: false}, nil)
						fmt.Printf("tone %7.3f uncorked\n", time.Since(start).Seconds())
					}()
				}
				<-p.done()
				// The rest plays out before the stream goes, as a player's does.
				k.c.Request(&proto.DrainPlaybackStream{StreamIndex: p.index}, nil)
				k.c.Request(&proto.DeletePlaybackStream{StreamIndex: p.index}, nil)
				fmt.Printf("tone %7.3f %gHz track %d ended after %d frames\n", time.Since(start).Seconds(), f, t+1, p.at)
				mu.Lock()
				delete(players, p.index)
				mu.Unlock()
			}
		}(i, f)
	}
	wg.Wait()
	return nil
}

// player writes one stream's sine as the server asks for it, until it
// has written its frames.
type player struct {
	k                 *conn
	index             uint32
	rate              int
	freq, level       float64
	left, right       bool
	frames, at        int64
	mu                sync.Mutex
	finished          chan struct{}
	finishedOnce      sync.Once
	pcm               []int16
	buf               []byte
	initialized, over bool
	// gate, where set, shapes each block, given its first frame.
	gate func(pcm []int16, at int64)
}

func (p *player) done() <-chan struct{} {
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.finished == nil {
		p.finished = make(chan struct{})
	}
	return p.finished
}

func (p *player) more(bytes int) {
	p.done()
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.over || bytes <= 0 {
		return
	}
	n := bytes / 4
	if p.frames >= 0 && p.at+int64(n) >= p.frames {
		n = int(p.frames - p.at)
		p.over = true
	}
	if n > 0 {
		if cap(p.pcm) < 2*n {
			p.pcm = make([]int16, 2*n)
			p.buf = make([]byte, 4*n)
		}
		pcm := p.pcm[:2*n]
		if p.freq < 0 {
			amp := 32767 * math.Pow(10, p.level/20)
			for i := 0; i < n; i++ {
				pcm[2*i], pcm[2*i+1] = int16(amp*(2*rand.Float64()-1)), int16(amp*(2*rand.Float64()-1))
			}
			p.at += int64(n)
		} else {
			p.at = measure.Sine(pcm, p.rate, p.freq, p.level, p.at, p.left, p.right)
		}
		if p.gate != nil {
			p.gate(pcm, p.at-int64(n))
		}
		buf := p.buf[:4*n]
		for i, v := range pcm {
			binary.LittleEndian.PutUint16(buf[2*i:], uint16(v))
		}
		p.k.c.Send(p.index, buf)
	}
	if p.over {
		p.finishedOnce.Do(func() { close(p.finished) })
	}
}

// flasher gates a stream to 100 ms of sound every period, and turns X's
// root window white as each burst is written and black 300 ms later. The
// burst is placed by frames written, which the server asks for a stream's
// latency ahead, so the window turns as its burst is written; the
// difference is the stream's latency, 40 ms unless set.
func flasher(rate int, period time.Duration, start time.Time) func([]int16, int64) {
	every := int64(period.Seconds() * float64(rate))
	burst := int64(rate / 10)
	n := 0
	return func(pcm []int16, at int64) {
		for i := 0; i < len(pcm)/2; i++ {
			f := at + int64(i)
			if f%every >= burst {
				pcm[2*i], pcm[2*i+1] = 0, 0
			}
			if f%every == 0 {
				n++
				fmt.Printf("flash %d at %.3f\n", n, time.Since(start).Seconds())
				exec.Command("xsetroot", "-solid", "white").Start()
				go func() {
					time.Sleep(300 * time.Millisecond)
					exec.Command("xsetroot", "-solid", "black").Run()
				}()
			}
		}
	}
}

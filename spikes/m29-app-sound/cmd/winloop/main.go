//go:build windows

// winloop is the spike's probe of one app's sound on Windows: WASAPI's
// process loopback, activated with ActivateAudioInterfaceAsync, beside
// the default output's loopback Relay reads.
//
//	winloop tone -freq F -db L -secs S [-delay D] [-spawn]   play a tone, or have a child play it
//	winloop leg                                              the leg, start to end, with its own tones
//
// Nothing it prints names a program it didn't start.
package main

import (
	"errors"
	"flag"
	"fmt"
	"math"
	"os"
	"os/exec"
	"runtime"
	"strconv"
	"strings"
	"time"
	"unsafe"

	"dens.chat/spikes/m29-app-sound/measure"
	"golang.org/x/sys/windows"
)

func main() {
	if len(os.Args) < 2 {
		fmt.Fprintln(os.Stderr, "usage: winloop tone|leg ...")
		os.Exit(2)
	}
	var err error
	switch os.Args[1] {
	case "tone":
		err = tone(os.Args[2:])
	case "leg":
		err = leg(os.Args[2:])
	default:
		err = fmt.Errorf("unknown command %q", os.Args[1])
	}
	if err != nil {
		fmt.Fprintln(os.Stderr, "error:", err)
		os.Exit(1)
	}
}

func com() func() {
	runtime.LockOSThread()
	if err := windows.CoInitializeEx(0, windows.COINIT_MULTITHREADED); err != nil && !errors.Is(err, windows.Errno(1)) {
		panic(err)
	}
	return func() {
		windows.CoUninitialize()
		runtime.UnlockOSThread()
	}
}

// tone plays a sine on the default output through WASAPI, shared mode,
// 16-bit stereo at 48 kHz converted to the output's format; with -spawn
// it starts a child of its own that plays it, and waits, so the tone
// comes from a process below this one.
func tone(args []string) error {
	fs := flag.NewFlagSet("tone", flag.ExitOnError)
	freq := fs.Float64("freq", 440, "Hz")
	level := fs.Float64("db", -70, "dBFS")
	secs := fs.Float64("secs", 5, "how long")
	delay := fs.Duration("delay", 0, "wait this long before opening the output")
	spawn := fs.Bool("spawn", false, "have a child play it")
	fs.Parse(args)
	if *spawn {
		self, _ := os.Executable()
		cmd := exec.Command(self, "tone", "-freq", fmt.Sprint(*freq), "-db", fmt.Sprint(*level), "-secs", fmt.Sprint(*secs), "-delay", delay.String())
		cmd.Stdout, cmd.Stderr = os.Stdout, os.Stderr
		if err := cmd.Start(); err != nil {
			return err
		}
		fmt.Printf("tone parent %d started child %d\n", os.Getpid(), cmd.Process.Pid)
		return cmd.Wait()
	}
	time.Sleep(*delay)
	defer com()()
	dev, err := defaultDevice()
	if err != nil {
		return err
	}
	defer dev.release()
	var client *comObject
	if err := dev.call(activate, uintptr(unsafe.Pointer(&iidAudioClient)), 0x17, 0, uintptr(unsafe.Pointer(&client))); err != nil {
		return err
	}
	defer client.release()
	const rate = 48000
	f := pcm16(rate)
	if err := client.call(initialize, 0, 0x80000000|0x08000000, 2_000_000, 0, uintptr(unsafe.Pointer(&f)), 0); err != nil {
		return fmt.Errorf("render init: %w", err)
	}
	var size uint32
	client.call(getBufferSize, uintptr(unsafe.Pointer(&size)))
	var render *comObject
	if err := client.call(getService, uintptr(unsafe.Pointer(&iidAudioRenderClient)), uintptr(unsafe.Pointer(&render))); err != nil {
		return err
	}
	defer render.release()
	if err := client.call(startClient); err != nil {
		return err
	}
	defer client.call(stopClient)
	var at int64
	end := time.Now().Add(time.Duration(*secs * float64(time.Second)))
	for time.Now().Before(end) {
		var pad uint32
		client.call(getCurrentPadding, uintptr(unsafe.Pointer(&pad)))
		// Keep 50 ms queued.
		want := int(rate/20) - int(pad)
		if want > 0 && want <= int(size-pad) {
			var data *int16
			if err := render.call(renderGetBuffer, uintptr(want), uintptr(unsafe.Pointer(&data))); err == nil {
				buf := unsafe.Slice(data, want*2)
				at = measure.Sine(buf, rate, *freq, *level, at, true, true)
				render.call(renderReleaseBuffer, uintptr(want), 0)
			}
		}
		time.Sleep(10 * time.Millisecond)
	}
	return nil
}

// capture reads a loopback until done says so, handing each piece and
// its flags to take.
type capture struct {
	rate                    int
	secs                    float64
	frames, silent, packets int64
	firstAt                 time.Duration
	err                     error
}

func readLoop(client *comObject, rate int, secs float64, take func([]int16, bool)) *capture {
	c := &capture{rate: rate, secs: secs}
	var reader *comObject
	if err := client.call(getService, uintptr(unsafe.Pointer(&iidAudioCaptureClient)), uintptr(unsafe.Pointer(&reader))); err != nil {
		c.err = fmt.Errorf("GetService: %w", err)
		return c
	}
	defer reader.release()
	if err := client.call(startClient); err != nil {
		c.err = fmt.Errorf("Start: %w", err)
		return c
	}
	defer client.call(stopClient)
	start := time.Now()
	end := start.Add(time.Duration(secs * float64(time.Second)))
	silence := make([]int16, 4800*2)
	for time.Now().Before(end) {
		for {
			var next uint32
			if err := reader.call(getNextPacketSize, uintptr(unsafe.Pointer(&next))); err != nil {
				c.err = fmt.Errorf("GetNextPacketSize after %v: %w", time.Since(start).Round(time.Millisecond), err)
				return c
			}
			if next == 0 {
				break
			}
			var data *int16
			var frames, flags uint32
			if err := reader.call(getBuffer, uintptr(unsafe.Pointer(&data)), uintptr(unsafe.Pointer(&frames)),
				uintptr(unsafe.Pointer(&flags)), 0, 0); err != nil {
				c.err = fmt.Errorf("GetBuffer after %v: %w", time.Since(start).Round(time.Millisecond), err)
				return c
			}
			if c.packets == 0 {
				c.firstAt = time.Since(start)
			}
			c.packets++
			c.frames += int64(frames)
			isSilent := flags&0x2 != 0 || data == nil
			if isSilent {
				c.silent += int64(frames)
				if len(silence) < int(frames)*2 {
					silence = make([]int16, frames*2)
				}
				take(silence[:frames*2], true)
			} else {
				take(unsafe.Slice(data, frames*2), false)
			}
			reader.call(releaseBuffer, uintptr(frames))
		}
		time.Sleep(5 * time.Millisecond)
	}
	return c
}

// capProcess reads one process tree's sound, measured each second at
// freqs, its lines prefixed with label.
func capProcess(label string, pid uint32, mode uint32, rate int, secs float64, freqs []float64, quiet bool) (*capture, []measure.Report, error) {
	defer com()()
	client, err := processLoopback(pid, mode)
	if err != nil {
		return nil, nil, err
	}
	defer client.release()
	// The loopback has no mix format of its own; it takes the one asked for.
	var mix *waveFormat
	mixErr := client.call(getMixFormat, uintptr(unsafe.Pointer(&mix)))
	if mixErr == nil {
		windows.CoTaskMemFree(unsafe.Pointer(mix))
	}
	f := pcm16(rate)
	flags := uintptr(0x00020000 | 0x80000000 | 0x08000000) // loopback, autoconvert, default SRC
	if err := client.call(initialize, 0, flags, 2_000_000, 0, uintptr(unsafe.Pointer(&f)), 0); err != nil {
		return nil, nil, fmt.Errorf("Initialize at %d Hz: %w", rate, err)
	}
	if !quiet {
		fmt.Printf("%s: process loopback of %d (mode %d) at %d Hz, GetMixFormat: %v\n", label, pid, mode, rate, mixErr)
	}
	win := &measure.Window{Rate: rate, Frames: rate}
	var reports []measure.Report
	start := time.Now()
	c := readLoop(client, rate, secs, func(pcm []int16, _ bool) {
		if win.Add(pcm) {
			r := win.Take(freqs)
			reports = append(reports, r)
			if !quiet {
				fmt.Printf("%s %6.2f %s\n", label, time.Since(start).Seconds(), r)
			}
		}
	})
	return c, reports, nil
}

// capDefault reads the default output's loopback, as Relay does, asking
// for rate; it measures nothing, and keeps nothing, since it hears the
// whole computer.
func capDefault(rate int, secs float64) (*capture, int, error) {
	defer com()()
	dev, err := defaultDevice()
	if err != nil {
		return nil, 0, err
	}
	defer dev.release()
	var client *comObject
	if err := dev.call(activate, uintptr(unsafe.Pointer(&iidAudioClient)), 0x17, 0, uintptr(unsafe.Pointer(&client))); err != nil {
		return nil, 0, err
	}
	defer client.release()
	var mix *waveFormat
	if err := client.call(getMixFormat, uintptr(unsafe.Pointer(&mix))); err != nil {
		return nil, 0, err
	}
	mixRate := int(mix.SamplesPerSec)
	windows.CoTaskMemFree(unsafe.Pointer(mix))
	if rate == 0 {
		rate = mixRate
	}
	f := pcm16(rate)
	if err := client.call(initialize, 0, 0x00020000|0x80000000|0x08000000, 2_000_000, 0, uintptr(unsafe.Pointer(&f)), 0); err != nil {
		return nil, mixRate, fmt.Errorf("Initialize at %d Hz: %w", rate, err)
	}
	c := readLoop(client, rate, secs, func([]int16, bool) {})
	return c, mixRate, nil
}

// cpuTime is this process's user and kernel time.
func cpuTime() time.Duration {
	var c, e, k, u windows.Filetime
	if windows.GetProcessTimes(windows.CurrentProcess(), &c, &e, &k, &u) != nil {
		return 0
	}
	return time.Duration(k.Nanoseconds() + u.Nanoseconds())
}

// session is an audio session on the default output.
type session struct {
	pid    uint32
	state  uint32
	peak   float32
	name   string
	system bool
}

func sessions() ([]session, error) {
	defer com()()
	dev, err := defaultDevice()
	if err != nil {
		return nil, err
	}
	defer dev.release()
	var mgr *comObject
	if err := dev.call(activate, uintptr(unsafe.Pointer(&iidSessionManager2)), 0x17, 0, uintptr(unsafe.Pointer(&mgr))); err != nil {
		return nil, fmt.Errorf("IAudioSessionManager2: %w", err)
	}
	defer mgr.release()
	var list *comObject
	if err := mgr.call(getSessionEnumerator, uintptr(unsafe.Pointer(&list))); err != nil {
		return nil, err
	}
	defer list.release()
	var n int32
	list.call(sessionCount, uintptr(unsafe.Pointer(&n)))
	var out []session
	for i := int32(0); i < n; i++ {
		var ctl *comObject
		if list.call(getSession, uintptr(i), uintptr(unsafe.Pointer(&ctl))) != nil {
			continue
		}
		s := session{}
		ctl.call(sessionState, uintptr(unsafe.Pointer(&s.state)))
		var dn *uint16
		if ctl.call(sessionDisplayName, uintptr(unsafe.Pointer(&dn))) == nil && dn != nil {
			s.name = windows.UTF16PtrToString(dn)
			windows.CoTaskMemFree(unsafe.Pointer(dn))
		}
		if c2, err := ctl.query(&iidSessionControl2); err == nil {
			c2.call(sessionProcessID, uintptr(unsafe.Pointer(&s.pid)))
			r, _, _ := syscallSyscallN(c2.vtbl[15], uintptr(unsafe.Pointer(c2)))
			s.system = r == 0
			c2.release()
		}
		if m, err := ctl.query(&iidMeterInformation); err == nil {
			m.call(peakValue, uintptr(unsafe.Pointer(&s.peak)))
			m.release()
		}
		ctl.release()
		out = append(out, s)
	}
	return out, nil
}

// imageName is a process's executable's name.
func imageName(pid uint32) string {
	h, err := windows.OpenProcess(windows.PROCESS_QUERY_LIMITED_INFORMATION, false, pid)
	if err != nil {
		return "?"
	}
	defer windows.CloseHandle(h)
	buf := make([]uint16, 512)
	n := uint32(len(buf))
	if windows.QueryFullProcessImageName(h, 0, &buf[0], &n) != nil {
		return "?"
	}
	p := windows.UTF16ToString(buf[:n])
	return p[strings.LastIndexAny(p, `\/`)+1:]
}

func db(x float64) string {
	if x <= measure.Floor {
		return "-inf"
	}
	return strconv.FormatFloat(x, 'f', 1, 64)
}

func medianOf(rs []measure.Report, i int) float64 {
	if len(rs) == 0 {
		return math.Inf(-1)
	}
	vs := make([]float64, 0, len(rs))
	for _, r := range rs {
		vs = append(vs, r.Left[i])
	}
	for a := range vs {
		for b := a + 1; b < len(vs); b++ {
			if vs[b] < vs[a] {
				vs[a], vs[b] = vs[b], vs[a]
			}
		}
	}
	return vs[len(vs)/2]
}

//go:build windows

package main

import (
	"bufio"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"flag"
	"fmt"
	"math"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"syscall"
	"time"
	"unsafe"

	"dens.chat/spikes/m29-app-sound/measure"
	"golang.org/x/sys/windows"
)

func syscallSyscallN(fn uintptr, args ...uintptr) (uintptr, uintptr, error) {
	r1, r2, err := syscall.SyscallN(fn, args...)
	return r1, r2, err
}

// started holds every process the leg started, stopped by PID at its end.
var started []*exec.Cmd

func start(args ...string) (*exec.Cmd, error) {
	self, _ := os.Executable()
	cmd := exec.Command(self, args...)
	cmd.Stdout, cmd.Stderr = os.Stdout, os.Stderr
	if err := cmd.Start(); err != nil {
		return nil, err
	}
	started = append(started, cmd)
	return cmd, nil
}

func stopAll() {
	for _, c := range started {
		if c.ProcessState == nil {
			c.Process.Kill()
			c.Wait()
		}
	}
}

// ours lists the sessions of the PIDs given, and counts the rest.
func ours(label string, pids map[uint32]string) {
	ss, err := sessions()
	if err != nil {
		fmt.Printf("%s: sessions: %v\n", label, err)
		return
	}
	others, otherActive := 0, 0
	for _, s := range ss {
		if who, ok := pids[s.pid]; ok {
			fmt.Printf("%s: session of %s, pid %d (%s), state %d, peak %.6f, display name %q\n", label, who, s.pid, imageName(s.pid), s.state, s.peak, s.name)
			continue
		}
		others++
		if s.state == 1 {
			otherActive++
		}
	}
	fmt.Printf("%s: %d other sessions, %d of them active (not named here)\n", label, others, otherActive)
}

func leg(args []string) error {
	fs := flag.NewFlagSet("leg", flag.ExitOnError)
	level := fs.Float64("db", -70, "the tones' level, dBFS")
	cpuSecs := fs.Float64("cpu", 20, "seconds of each CPU run")
	only := fs.String("only", "", "run only these parts, comma-separated: rate,list,include,tree,exit,before,convert,default,cpu,edge")
	fs.Parse(args)
	defer stopAll()
	want := func(part string) bool {
		return *only == "" || strings.Contains(","+*only+",", ","+part+",")
	}
	lv := fmt.Sprint(*level)
	freqs := []float64{440, 550, 660, 1000}

	if want("rate") {
		c, mixRate, err := capDefault(0, 0.2)
		_ = c
		fmt.Printf("default output: mix rate %d Hz (%v)\n", mixRate, err)
	}

	a, err := start("tone", "-freq", "440", "-db", lv, "-secs", "600")
	if err != nil {
		return err
	}
	b, err := start("tone", "-freq", "660", "-db", lv, "-secs", "600")
	if err != nil {
		return err
	}
	time.Sleep(1500 * time.Millisecond)
	pidA, pidB := uint32(a.Process.Pid), uint32(b.Process.Pid)

	if want("list") {
		fmt.Println("### list: the audio sessions on the default output")
		ours("list", map[uint32]string{pidA: "tone A (440 Hz)", pidB: "tone B (660 Hz)"})
	}

	if want("include") {
		fmt.Printf("### include: tone A's process (440 Hz) alone, tone B (660 Hz) playing, both at %s dBFS\n", lv)
		c, rs, err := capProcess("A", pidA, 0, 48000, 4, freqs, false)
		report("include A", c, rs, err)
	}

	if want("tree") {
		fmt.Println("### tree: a parent whose child plays 550 Hz; the parent's tree, then the child alone")
		p, err := start("tone", "-spawn", "-freq", "550", "-db", lv, "-secs", "12")
		if err != nil {
			return err
		}
		time.Sleep(1500 * time.Millisecond)
		c, rs, err := capProcess("tree", uint32(p.Process.Pid), 0, 48000, 3, freqs, false)
		report("parent's tree", c, rs, err)
	}

	if want("exit") {
		fmt.Println("### exit: a tone of 3 s at 1000 Hz, its capture held 7 s")
		t, err := start("tone", "-freq", "1000", "-db", lv, "-secs", "3")
		if err != nil {
			return err
		}
		time.Sleep(300 * time.Millisecond)
		go func() {
			t.Wait()
			fmt.Printf("exit: the tone's process ended at %s\n", time.Now().Format("15:04:05.000"))
		}()
		fmt.Printf("exit: capture starts at %s\n", time.Now().Format("15:04:05.000"))
		c, rs, err := capProcess("exit", uint32(t.Process.Pid), 0, 48000, 7, freqs, false)
		report("after exit", c, rs, err)
	}

	if want("before") {
		fmt.Println("### before: the capture opened on a process that opens its output 2 s later")
		t, err := start("tone", "-freq", "1000", "-db", lv, "-secs", "4", "-delay", "2s")
		if err != nil {
			return err
		}
		time.Sleep(200 * time.Millisecond)
		c, rs, err := capProcess("before", uint32(t.Process.Pid), 0, 48000, 5, freqs, false)
		report("opened before", c, rs, err)
	}

	if want("convert") {
		fmt.Println("### convert: tone A's process asked for at 44.1 and 96 kHz")
		for _, r := range []int{44100, 96000} {
			c, rs, err := capProcess(fmt.Sprintf("A@%d", r), pidA, 0, r, 3, freqs, true)
			report(fmt.Sprintf("include A at %d Hz", r), c, rs, err)
		}
	}

	if want("default") {
		fmt.Println("### default: the default output's loopback, as Relay reads it, asked for other rates (frames counted, nothing measured)")
		for _, r := range []int{0, 48000, 44100, 96000} {
			c, mixRate, err := capDefault(r, 2)
			if err != nil {
				fmt.Printf("default at %d (mix %d): %v\n", r, mixRate, err)
				continue
			}
			fmt.Printf("default at %d (mix %d): %d frames in 2 s (%.0f/s), first packet after %v, err %v\n", r, mixRate, c.frames, float64(c.frames)/2, c.firstAt.Round(time.Millisecond), c.err)
		}
	}

	if want("cpu") {
		fmt.Printf("### cpu: %g s each: the default loopback alone, tone A's process alone, both at once\n", *cpuSecs)
		run := func(label string, def, proc bool) {
			var wg sync.WaitGroup
			t0, w0 := cpuTime(), time.Now()
			var cd, cp *capture
			if def {
				wg.Add(1)
				go func() { defer wg.Done(); cd, _, _ = capDefault(48000, *cpuSecs) }()
			}
			if proc {
				wg.Add(1)
				go func() { defer wg.Done(); cp, _, _ = capProcess("cpu", pidA, 0, 48000, *cpuSecs, nil, true) }()
			}
			wg.Wait()
			used, wall := cpuTime()-t0, time.Since(w0)
			fmt.Printf("cpu %s: %.2f%% of a core over %v", label, 100*used.Seconds()/wall.Seconds(), wall.Round(time.Millisecond))
			if cd != nil {
				fmt.Printf(", default %d frames", cd.frames)
			}
			if cp != nil {
				fmt.Printf(", process %d frames", cp.frames)
			}
			fmt.Println()
		}
		run("default alone", true, false)
		run("process alone", false, true)
		run("both", true, true)
	}

	if want("edge") {
		fmt.Println("### edge: a headless Edge of a throwaway profile playing 1000 Hz, captured by its first process's tree")
		edge(*level, freqs)
	}
	return nil
}

func report(label string, c *capture, rs []measure.Report, err error) {
	if err != nil {
		fmt.Printf("%s: %v\n", label, err)
		return
	}
	fmt.Printf("%s: %d frames (%.0f/s), %d silent, first packet after %v, ended with %v; median 440=%s 550=%s 660=%s 1000=%s dBFS\n",
		label, c.frames, float64(c.frames)/c.secs, c.silent, c.firstAt.Round(time.Millisecond), c.err,
		db(medianOf(rs, 0)), db(medianOf(rs, 1)), db(medianOf(rs, 2)), db(medianOf(rs, 3)))
}

// edge starts Edge headless with a profile of its own in this run's
// directory, has it play a tone at level, captures its first process's
// tree, and closes it through its DevTools protocol.
func edge(level float64, freqs []float64) {
	exe := `C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe`
	dir, _ := os.Getwd()
	profile := filepath.Join(dir, "edge-profile")
	gain := fmt.Sprintf("%g", math.Pow(10, level/20))
	page := "data:text/html," + strings.ReplaceAll(`<script>
const c = new AudioContext(); const o = c.createOscillator(); const g = c.createGain();
o.frequency.value = 1000; g.gain.value = GAIN; o.connect(g).connect(c.destination); o.start();
document.title = c.state;
</script>`, "GAIN", gain)
	cmd := exec.Command(exe, "--headless=new", "--remote-debugging-port=9339", "--user-data-dir="+profile,
		"--no-first-run", "--no-default-browser-check", "--autoplay-policy=no-user-gesture-required", page)
	if err := cmd.Start(); err != nil {
		fmt.Println("edge: start:", err)
		return
	}
	started = append(started, cmd)
	pid := uint32(cmd.Process.Pid)
	fmt.Printf("edge: started, first process %d\n", pid)
	time.Sleep(4 * time.Second)
	tree := descendants(pid)
	names := map[uint32]string{}
	for p := range tree {
		names[p] = "Edge's tree"
	}
	names[pid] = "Edge's first process"
	ours("edge", names)
	c, rs, err := capProcess("edge", pid, 0, 48000, 3, freqs, false)
	report("Edge's tree", c, rs, err)
	ws, err := devtools("http://127.0.0.1:9339/json/version")
	if err == nil {
		err = wsSend(ws, `{"id":1,"method":"Browser.close"}`)
	}
	done := make(chan struct{})
	go func() { cmd.Wait(); close(done) }()
	select {
	case <-done:
		fmt.Println("edge: closed through its protocol:", err)
	case <-time.After(10 * time.Second):
		fmt.Println("edge: didn't close; stopping its first process", err)
		cmd.Process.Kill()
	}
	// Its other processes go with it; wait for them before the profile goes.
	for i := 0; i < 50 && len(descendants(pid)) > 0; i++ {
		time.Sleep(100 * time.Millisecond)
	}
	if left := descendants(pid); len(left) > 0 {
		fmt.Printf("edge: %d processes of its tree still run\n", len(left))
	}
}

// descendants are the processes below pid, from a snapshot of all.
func descendants(pid uint32) map[uint32]bool {
	snap, err := windows.CreateToolhelp32Snapshot(windows.TH32CS_SNAPPROCESS, 0)
	if err != nil {
		return nil
	}
	defer windows.CloseHandle(snap)
	parent := map[uint32]uint32{}
	var e windows.ProcessEntry32
	e.Size = uint32(unsafe.Sizeof(e))
	for err := windows.Process32First(snap, &e); err == nil; err = windows.Process32Next(snap, &e) {
		parent[e.ProcessID] = e.ParentProcessID
	}
	out := map[uint32]bool{}
	for changed := true; changed; {
		changed = false
		for p, pp := range parent {
			if (pp == pid || out[pp]) && !out[p] && p != pid {
				out[p] = true
				changed = true
			}
		}
	}
	return out
}

func devtools(url string) (string, error) {
	r, err := http.Get(url)
	if err != nil {
		return "", err
	}
	defer r.Body.Close()
	var v struct {
		WS string `json:"webSocketDebuggerUrl"`
	}
	if err := json.NewDecoder(r.Body).Decode(&v); err != nil {
		return "", err
	}
	return v.WS, nil
}

// wsSend opens a WebSocket and sends one text frame on it.
func wsSend(url, text string) error {
	rest := strings.TrimPrefix(url, "ws://")
	host, path, _ := strings.Cut(rest, "/")
	conn, err := net.DialTimeout("tcp", host, 2*time.Second)
	if err != nil {
		return err
	}
	defer conn.Close()
	key := make([]byte, 16)
	rand.Read(key)
	fmt.Fprintf(conn, "GET /%s HTTP/1.1\r\nHost: %s\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: %s\r\nSec-WebSocket-Version: 13\r\n\r\n",
		path, host, base64.StdEncoding.EncodeToString(key))
	br := bufio.NewReader(conn)
	status, err := br.ReadString('\n')
	if err != nil || !strings.Contains(status, "101") {
		return fmt.Errorf("upgrade: %q %v", status, err)
	}
	for {
		line, err := br.ReadString('\n')
		if err != nil {
			return err
		}
		if line == "\r\n" {
			break
		}
	}
	payload := []byte(text)
	frame := []byte{0x81, 0x80 | byte(len(payload))}
	mask := make([]byte, 4)
	rand.Read(mask)
	frame = append(frame, mask...)
	for i, c := range payload {
		frame = append(frame, c^mask[i%4])
	}
	_, err = conn.Write(frame)
	time.Sleep(300 * time.Millisecond)
	return err
}

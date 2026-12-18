package host

import (
	"bufio"
	"bytes"
	"context"
	"errors"
	"io"
	"math"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
)

// A process is read alone unless a process of another executable, by
// SoundAppName's name, with a session playing, runs anywhere below it by
// the parents' IDs recorded: one beside it, below another, or without a
// session playing doesn't count, and one made before its recorded parent,
// its first parent gone, does. Parents' IDs naming each other or a process
// its own parent end the walk.
func TestAppStrays(t *testing.T) {
	rows := []processRow{
		{0, 0, "[System Process]", 0},
		{4, 0, "System", 0},
		{50, 4, "explorer.exe", 100},
		{200, 50, "chrome.exe", 200},
		{201, 200, "chrome.exe", 210},
		{202, 200, "chrome.exe", 220},
		{203, 200, "vlc.exe", 230},
		{100, 50, "firefox.exe", 300},
		{101, 100, "firefox.exe", 310},
		{110, 100, "vlc.exe", 320},
		{120, 101, "helper.exe", 330},
		{121, 101, "Firefox.exe", 335},
		{125, 120, "deep.exe", 340},
		{130, 100, "old.exe", 250},
		{131, 130, "older.exe", 260},
		{140, 100, "locked.exe", 0},
		{150, 151, "loop.exe", 0},
		{151, 150, "loop.exe", 0},
		{160, 160, "self.exe", 0},
		{170, 100, "same.exe", 300},
		{180, 999, "orphan.exe", 400},
	}
	cases := []struct {
		what    string
		read    uint32
		name    string
		playing []uint32
		want    bool
	}{
		{"a browser's audio process", 201, "chrome.exe", []uint32{201}, false},
		{"another program beside it", 201, "chrome.exe", []uint32{201, 203}, false},
		{"a child of another name playing", 100, "firefox.exe", []uint32{100, 110}, true},
		{"that child with no session", 100, "firefox.exe", []uint32{100}, false},
		{"a child of the same name playing", 100, "firefox.exe", []uint32{100, 101}, false},
		{"a grandchild of another name below one of the same", 100, "firefox.exe", []uint32{100, 120}, true},
		{"three steps down", 100, "firefox.exe", []uint32{125}, true},
		{"the same name in another case", 100, "firefox.exe", []uint32{121}, true},
		{"a child made before its recorded parent", 100, "firefox.exe", []uint32{130}, true},
		{"below a child made before its recorded parent", 100, "firefox.exe", []uint32{131}, true},
		{"a child whose time can't be told", 100, "firefox.exe", []uint32{140}, true},
		{"a child made the moment its parent was", 100, "firefox.exe", []uint32{170}, true},
		{"a session's process gone", 100, "firefox.exe", []uint32{998}, false},
		{"two naming each other, elsewhere", 100, "firefox.exe", []uint32{150, 151}, false},
		{"its own parent, elsewhere", 100, "firefox.exe", []uint32{160}, false},
		{"its own parent, read", 160, "self.exe", []uint32{160}, false},
		{"one of two naming each other, read", 150, "other.exe", []uint32{151}, true},
		{"a process read that's gone from the snapshot", 999, "app.exe", []uint32{180}, true},
		{"a process read with no app's name", 100, "", []uint32{101}, true},
	}
	for _, c := range cases {
		if got := len(strays(rows, c.read, c.name, c.playing)) > 0; got != c.want {
			t.Errorf("%s: strays is %v", c.what, got)
		}
	}

	// A process read is left out where it's a child of another read, whose
	// loopback carries it, and not where it's further down.
	covers := []struct {
		what  string
		pid   uint32
		reads []uint32
		want  bool
	}{
		{"a child of one read", 101, []uint32{100, 101}, true},
		{"a browser's audio process, its first read too", 201, []uint32{200, 201}, true},
		{"a grandchild of one read", 120, []uint32{100, 120}, false},
		{"a child made before its recorded parent", 130, []uint32{100, 130}, false},
		{"a process read alone", 100, []uint32{100}, false},
		{"its own parent", 160, []uint32{160}, false},
		{"a process gone", 998, []uint32{100, 998}, false},
	}
	for _, c := range covers {
		if got := covered(rows, c.pid, c.reads); got != c.want {
			t.Errorf("%s: covered is %v", c.what, got)
		}
	}
}

// appLooks runs appReads over a look for each of sights as lookForApp
// does, from no legs and no strays caught: each of a sight's app's
// processes becomes a leg, one tried opens unless refused names it, one
// refused is due again five looks on, and one not read is shut. It gives
// what each look read, by ID, and what it said.
func appLooks(name string, sights []appSight, refused ...uint32) (reads [][]uint32, whys []string) {
	type leg struct {
		open bool
		wait int
	}
	legs := map[uint32]*leg{}
	var caught []uint32
	for _, sight := range sights {
		for _, pid := range sight.app {
			if legs[pid] == nil {
				legs[pid] = &leg{}
			}
		}
		states := map[uint32]legState{}
		for pid, l := range legs {
			states[pid] = legState{open: l.open, due: l.wait == 0}
		}
		var read []uint32
		var why string
		read, why, caught = appReads(sight, name, states, caught, false, func(pid uint32) bool {
			if slices.Contains(refused, pid) {
				legs[pid].wait = 5
				return false
			}
			legs[pid].open = true
			return true
		})
		for pid, l := range legs {
			l.open = l.open && slices.Contains(read, pid)
			l.wait = max(l.wait-1, 0)
		}
		read = slices.Clone(read)
		slices.Sort(read)
		reads, whys = append(reads, read), append(whys, why)
	}
	return reads, whys
}

// Of the app's processes in a line, each read covers its child, whose
// sound its loopback carries, and not its grandchild. One covered, or not
// read, as a parent Windows refuses or one another program plays below,
// covers nothing, look after look. One starting to play above a child read
// takes its place at that look.
func TestAppReadsParentsFirst(t *testing.T) {
	rows := []processRow{
		{50, 4, "explorer.exe", 100},
		{200, 50, "chrome.exe", 200},
		{201, 200, "chrome.exe", 210},
		{300, 50, "app.exe", 300},
		{301, 300, "app.exe", 310},
		{302, 301, "app.exe", 320},
		{303, 302, "app.exe", 330},
		{304, 300, "other.exe", 340},
		{310, 50, "app.exe", 300},
		{311, 310, "app.exe", 310},
	}
	sight := func(app ...uint32) appSight { return appSight{playing: app, app: app, rows: rows} }
	looks := func(n int, s appSight) []appSight { return slices.Repeat([]appSight{s}, n) }
	each := func(n int, read ...uint32) [][]uint32 { return slices.Repeat([][]uint32{read}, n) }
	cases := []struct {
		what    string
		name    string
		sights  []appSight
		refused []uint32
		want    [][]uint32
	}{
		{"three in a line", "app.exe", looks(3, sight(300, 301, 302)), nil, each(3, 300, 302)},
		{"four in a line", "app.exe", looks(3, sight(300, 301, 302, 303)), nil, each(3, 300, 302)},
		{"a browser's audio process, its first read too", "chrome.exe", looks(3, sight(200, 201)), nil, each(3, 200)},
		{"a parent Windows refuses", "app.exe", looks(12, sight(310, 311)), []uint32{310}, each(12, 311)},
		{"a parent another program plays below", "app.exe",
			looks(3, appSight{playing: []uint32{300, 301, 304}, app: []uint32{300, 301}, rows: rows}), nil, each(3, 301)},
		{"a parent starting to play above a child read", "app.exe",
			[]appSight{sight(301), sight(301), sight(300, 301), sight(300, 301)}, nil, [][]uint32{{301}, {301}, {300}, {300}}},
	}
	for _, c := range cases {
		reads, whys := appLooks(c.name, c.sights, c.refused...)
		for i := range reads {
			if !slices.Equal(reads[i], c.want[i]) || whys[i] != "" {
				t.Errorf("%s: look %d read %v, saying %q; want %v", c.what, i+1, reads[i], whys[i], c.want[i])
			}
		}
	}
}

// A program of another name below the app's process refuses it from the
// look that sees its session playing for as long as it holds a session,
// paused or closed, and is forgotten once it holds none: one never seen
// playing doesn't refuse it, nor does the process given a forgotten one's
// ID. The app's own processes are read whatever their sessions' state.
func TestAppReadsWhatPlays(t *testing.T) {
	explorer, app := processRow{50, 4, "explorer.exe", 100}, processRow{400, 50, "app.exe", 200}
	other, quiet, next := processRow{401, 400, "other.exe", 210}, processRow{402, 400, "quiet.exe", 220}, processRow{401, 400, "next.exe", 230}
	const inactive, expired = 0, 2
	looks := []struct {
		what     string
		rows     []processRow
		sessions []audioSession
		read     []uint32
		why      string
	}{
		{"a child whose session never played", []processRow{explorer, app, other},
			[]audioSession{{400, inactive}, {401, inactive}}, []uint32{400}, ""},
		{"the child playing", []processRow{explorer, app, other},
			[]audioSession{{400, sessionActive}, {401, sessionActive}}, nil, appStrays},
		{"the child paused", []processRow{explorer, app, other},
			[]audioSession{{400, sessionActive}, {401, inactive}}, nil, appStrays},
		{"the child's session closed", []processRow{explorer, app, other},
			[]audioSession{{400, sessionActive}, {401, expired}}, nil, appStrays},
		{"the child's session gone", []processRow{explorer, app, other},
			[]audioSession{{400, sessionActive}}, []uint32{400}, ""},
		{"the child with a session again, not playing", []processRow{explorer, app, other},
			[]audioSession{{400, sessionActive}, {401, inactive}}, []uint32{400}, ""},
		{"the child gone, and one that never plays", []processRow{explorer, app, quiet},
			[]audioSession{{400, sessionActive}, {402, inactive}}, []uint32{400}, ""},
		{"the gone child's ID another program's, not playing", []processRow{explorer, app, quiet, next},
			[]audioSession{{400, sessionActive}, {402, inactive}, {401, inactive}}, []uint32{400}, ""},
	}
	var sights []appSight
	for _, l := range looks {
		nameOf := func(pid uint32) (string, error) {
			for _, r := range l.rows {
				if r.pid == pid {
					return r.name, nil
				}
			}
			return "", errNotTheApp
		}
		s := sightOf(l.sessions, "app.exe", nil, nameOf)
		s.rows = l.rows
		sights = append(sights, s)
	}
	reads, whys := appLooks("app.exe", sights)
	for i, l := range looks {
		if !slices.Equal(reads[i], l.read) || whys[i] != l.why {
			t.Errorf("look %d, %s: read %v, saying %q; want %v, saying %q", i+1, l.what, reads[i], whys[i], l.read, l.why)
		}
	}
}

// The list names the processes of sessions playing, each once, and never
// the system sounds'; a capture looks at every session's for its app's.
func TestSessionPIDs(t *testing.T) {
	sessions := []audioSession{{0, sessionActive}, {10, sessionActive}, {11, 0}, {12, 2}, {10, sessionActive}, {13, sessionActive}, {11, sessionActive}}
	if got := sessionPIDs(sessions, true); !slices.Equal(got, []uint32{10, 13, 11}) {
		t.Errorf("the playing sessions' processes are %v", got)
	}
	if got := sessionPIDs(sessions, false); !slices.Equal(got, []uint32{10, 11, 12, 13}) {
		t.Errorf("every session's processes are %v", got)
	}
	if got := sessionPIDs(nil, true); len(got) != 0 {
		t.Errorf("no sessions give %v", got)
	}
}

// One loopback goes through as it comes; two are summed and clipped; one
// behind the other holds it back up to the lag and then counts as silent,
// so nothing queued outgrows the lag; and one dropped holds nothing back.
func TestAppMix(t *testing.T) {
	var m appMix
	check := func(what string, got, want []int16) {
		t.Helper()
		if !slices.Equal(got, want) {
			t.Errorf("%s: %v, want %v", what, got, want)
		}
		for key, q := range m.queued {
			if len(q) > 8 {
				t.Errorf("%s: %d samples wait of %d", what, len(q), key)
			}
		}
	}
	check("nothing", m.next(8), nil)
	m.add(1, []int16{1, -1, 2, -2, 9, 9}, 2)
	check("one loopback", m.next(8), []int16{1, -1, 2, -2})
	check("one, emptied", m.next(8), nil)
	m.add(1, nil, 2)
	check("silence", m.next(8), []int16{0, 0, 0, 0})

	m.add(1, []int16{30000, -30000, 5, 6}, 2)
	m.add(2, []int16{10000, -10000, 1, 1}, 2)
	check("two summed", m.next(8), []int16{32767, -32768, 6, 7})

	m.add(1, []int16{1, 1, 2, 2, 3, 3}, 3)
	check("one behind, within the lag", m.next(8), nil)
	m.add(1, []int16{4, 4, 5, 5, 6, 6}, 3)
	check("one behind, past the lag", m.next(8), []int16{1, 1, 2, 2})
	m.add(2, []int16{10, 10, 20, 20}, 2)
	check("the one behind, back", m.next(8), []int16{13, 13, 24, 24})
	m.drop(2)
	check("the other dropped", m.next(8), []int16{5, 5, 6, 6})
	m.drop(1)
	check("none", m.next(8), nil)
}

// needSoundOutput skips a test on a computer with no sound output, as CI's
// Windows runner is.
func needSoundOutput(t *testing.T) {
	t.Helper()
	done, err := comThread()
	if err != nil {
		t.Fatal(err)
	}
	defer done()
	devices, err := audioDevices()
	if err != nil {
		t.Fatal(err)
	}
	defer devices.release()
	var dev *comObject
	err = devices.call(getDefaultAudioEndpoint, eRender, eConsole, uintptr(unsafe.Pointer(&dev)))
	if hr := hresult(0); errors.As(err, &hr) && hr == notFound {
		t.Skip(noSoundOutput)
	}
	if err != nil {
		t.Fatal(err)
	}
	dev.release()
}

// The watcher hands a list at once, whatever plays, each name as
// SoundAppName writes it, in SoundAppNames' order, and returns as its
// context ends. A computer with no sound output lists nothing.
func TestWatchSoundAppsLists(t *testing.T) {
	var mu sync.Mutex
	var lists [][]string
	var first time.Duration
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	start := time.Now()
	err := WatchSoundApps(ctx, func(names []string) {
		mu.Lock()
		defer mu.Unlock()
		if len(lists) == 0 {
			first = time.Since(start)
		}
		lists = append(lists, names)
	})
	if err != nil {
		t.Fatal(err)
	}
	if d := time.Since(start); d > 3*time.Second {
		t.Errorf("the watcher returned %s after it started, its context ending at 2 s", d)
	}
	mu.Lock()
	defer mu.Unlock()
	if len(lists) == 0 {
		t.Fatal("no list in 2 s")
	}
	for i, l := range lists {
		if l == nil || !slices.Equal(SoundAppNames(l), l) {
			t.Errorf("list %d isn't as SoundAppNames writes it: %d names, nil %v", i, len(l), l == nil)
		}
	}
	t.Logf("%d lists in 2 s, the first after %s with %d apps", len(lists), first.Round(time.Millisecond), len(lists[0]))
}

// A process loopback activates for this test's own process, through the
// completion handler's callbacks, reads a second without an error, nothing
// playing, and closes. Then the capture, given this process to read, says
// nothing is wrong and returns within a second of its context's end.
func TestAppLoopbackOpensForThisProcess(t *testing.T) {
	needSoundOutput(t)
	self := uint32(os.Getpid())
	name, err := pidAppName(self)
	if err != nil {
		t.Fatal(err)
	}
	done, err := comThread()
	if err != nil {
		t.Fatal(err)
	}
	defer done()

	h, err := appProcess(self, name)
	if err != nil {
		t.Fatal(err)
	}
	l := &appLeg{process: h}
	if err := l.open(context.Background(), self); err != nil {
		l.close()
		t.Fatalf("the loopback of this process: %v", err)
	}
	var mix appMix
	frames := 0
	for end := time.Now().Add(time.Second); time.Now().Before(end); time.Sleep(readEvery) {
		if err := l.read(&mix, self); err != nil {
			l.close()
			t.Fatalf("reading the loopback: %v", err)
		}
		frames += len(mix.next(mixLag)) / 2
	}
	l.close()
	t.Logf("the loopback read %d frames in a second", frames)

	var problems []string
	var rates []int
	got, odd := 0, 0
	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	see := func([]uint32) (appSight, error) { return appSight{app: []uint32{self}}, nil }
	take := func(pcm []int16, rate int) {
		got += len(pcm) / 2
		odd += len(pcm) % 2
		if !slices.Contains(rates, rate) {
			rates = append(rates, rate)
		}
	}
	if err := captureApp(ctx, name, see, take, func(why string) { problems = append(problems, why) }); err != nil {
		t.Fatal(err)
	}
	end, _ := ctx.Deadline()
	if d := time.Since(end); d > time.Second {
		t.Errorf("the capture returned %s after its context ended", d)
	}
	if !slices.Equal(problems, []string{""}) {
		t.Errorf("the capture said %q", problems)
	}
	if odd != 0 || len(rates) > 1 || len(rates) == 1 && rates[0] != soundRate {
		t.Errorf("%d pieces of half a frame, at %v", odd, rates)
	}
	t.Logf("the capture read %d frames in a second, at %v", got, rates)
}

// A capture reading this process stops at the look that shows another
// program playing below it: it says so without naming the app, hands on
// nothing while it does, and reads again at the look that shows the
// program gone.
func TestCaptureAppRefusesWhatPlaysBelow(t *testing.T) {
	needSoundOutput(t)
	self := uint32(os.Getpid())
	name, err := pidAppName(self)
	if err != nil {
		t.Fatal(err)
	}
	done, err := comThread()
	if err != nil {
		t.Fatal(err)
	}
	defer done()
	const other = 0xFFFFFFF0
	looks := 0
	see := func([]uint32) (appSight, error) {
		looks++
		sight := appSight{playing: []uint32{self}, app: []uint32{self}, rows: []processRow{{pid: self, parent: 4, name: name}}}
		if looks%2 == 1 {
			sight.playing = append(sight.playing, other)
			sight.rows = append(sight.rows, processRow{pid: other, parent: self, name: "dens-test-other.exe"})
		}
		return sight, nil
	}
	var problems []string
	frames, refusedFrames := 0, 0
	ctx, cancel := context.WithTimeout(context.Background(), 2500*time.Millisecond)
	defer cancel()
	err = captureApp(ctx, name, see, func(pcm []int16, _ int) {
		frames += len(pcm) / 2
		if problems[len(problems)-1] != "" {
			refusedFrames += len(pcm) / 2
		}
	}, func(why string) { problems = append(problems, why) })
	if err != nil {
		t.Fatal(err)
	}
	if !slices.Equal(problems, []string{"", appStrays, "", appStrays}) || refusedFrames != 0 {
		t.Errorf("over %d looks the capture said %q, handing on %d frames while it said why", looks, problems, refusedFrames)
	}
	for _, why := range problems {
		if why != "" && strings.Contains(why, name) {
			t.Errorf("a problem names the app: %q", why)
		}
	}
	t.Logf("%d frames in %d looks", frames, looks)
}

// A capture of a name nothing plays under says nothing's wrong, hands on
// nothing, and returns as its context ends.
func TestCaptureAppOfNothingPlaying(t *testing.T) {
	needSoundOutput(t)
	var problems []string
	frames := 0
	ctx, cancel := context.WithTimeout(context.Background(), 1500*time.Millisecond)
	defer cancel()
	err := CaptureApp(ctx, "dens-test-nothing-plays-this.exe",
		func(pcm []int16, _ int) { frames += len(pcm) / 2 },
		func(why string) { problems = append(problems, why) })
	if err != nil {
		t.Fatal(err)
	}
	end, _ := ctx.Deadline()
	if d := time.Since(end); d > time.Second {
		t.Errorf("the capture returned %s after its context ended", d)
	}
	if !slices.Equal(problems, []string{""}) || frames != 0 {
		t.Errorf("the capture said %q and handed on %d frames", problems, frames)
	}
}

// A capture reads a process only once the handle it holds shows it runs
// the app's executable: by another name, or the same in another case, it
// reads nothing of it. And that handle sees the process end.
func TestAppProcessIsTheApp(t *testing.T) {
	self := uint32(os.Getpid())
	name, err := pidAppName(self)
	if err != nil {
		t.Fatal(err)
	}
	others := []string{"", "dens-not-this.exe", name + " ", strings.ToUpper(name), strings.ToLower(name)}
	for _, other := range others {
		if other == name {
			continue
		}
		if h, err := appProcess(self, other); !errors.Is(err, errNotTheApp) {
			if err == nil {
				windows.CloseHandle(h)
			}
			t.Errorf("this process taken as another app's: %v", err)
		}
	}
	h, err := appProcess(self, name)
	if err != nil {
		t.Fatalf("this process not taken as its own app's: %v", err)
	}
	windows.CloseHandle(h)

	cmd := exec.Command("ping", "-n", "30", "127.0.0.1")
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	pid := uint32(cmd.Process.Pid)
	ping, err := pidAppName(pid)
	if err != nil {
		cmd.Process.Kill()
		cmd.Wait()
		t.Fatal(err)
	}
	h, err = appProcess(pid, ping)
	if err != nil {
		cmd.Process.Kill()
		cmd.Wait()
		t.Fatal(err)
	}
	defer windows.CloseHandle(h)
	if processEnded(h) {
		t.Error("a process running seen as ended")
	}
	cmd.Process.Kill()
	cmd.Wait()
	if !processEnded(h) {
		t.Error("a process ended seen as running")
	}
	if h2, err := appProcess(pid, ping); err == nil {
		windows.CloseHandle(h2)
		t.Error("a process ended taken as the app's")
	}
}

// A capture whose app runs in a process Windows won't open for it, as
// another user's, says Windows refused it. A computer where every
// process opens, as for an administrator's, skips it.
func TestCaptureAppSaysWhenRefused(t *testing.T) {
	rows, err := processRows()
	if err != nil {
		t.Fatal(err)
	}
	var closed uint32
	for _, r := range rows {
		h, err := windows.OpenProcess(windows.PROCESS_QUERY_LIMITED_INFORMATION|windows.SYNCHRONIZE, false, r.pid)
		if err == nil {
			windows.CloseHandle(h)
		} else if r.pid != 0 && errors.Is(err, windows.ERROR_ACCESS_DENIED) {
			closed = r.pid
			break
		}
	}
	if closed == 0 {
		t.Skip("every process opens for this test")
	}
	var problems []string
	ctx, cancel := context.WithTimeout(context.Background(), 300*time.Millisecond)
	defer cancel()
	see := func([]uint32) (appSight, error) { return appSight{app: []uint32{closed}}, nil }
	err = captureApp(ctx, "dens-test.exe", see, func([]int16, int) { t.Error("the capture handed on sound") },
		func(why string) { problems = append(problems, why) })
	if err != nil {
		t.Fatal(err)
	}
	if !slices.Equal(problems, []string{"", appRefused}) {
		t.Errorf("the capture said %q", problems)
	}
}

// toneLevel is the opt-in test's tones' level: quiet enough to pass
// unheard, loud enough to measure.
const toneLevel = -70.0

// otherTone is the frequency of the opt-in test's third tone, a program of
// another name that the first app's processes start.
const otherTone = 880

// The opt-in test plays three tones on this computer's output, each from a
// copy of this test under a name of its own, so it runs only where
// DENS_SOUND_TEST is set, as from WSL:
//
//	GOOS=windows go test -c -o host.test.exe ./internal/platform/host
//	DENS_SOUND_TEST=1 WSLENV=DENS_SOUND_TEST/w ./host.test.exe -test.run TestCaptureAppHearsItsAppAlone -test.v
//
// The first app's tone comes from a child of the same name, as a
// browser's comes from its audio process. The watcher, started before
// either, lists both, and the computer's loopback hears both at their
// level, after the output's volume, at 48 kHz. The first app's capture
// reads the child, not its top. With a program of another name playing
// that the child started, before the capture or as it reads, it says so
// and hands on nothing, that program paused or playing again too; with
// that program gone it hears its own tone alone; and one the top started,
// beside the child, it neither hears nor counts.
func TestCaptureAppHearsItsAppAlone(t *testing.T) {
	if os.Getenv("DENS_SOUND_TEST") == "" {
		t.Skip("plays tones at -70 dBFS on this computer: set DENS_SOUND_TEST to run it")
	}
	needSoundOutput(t)
	exe, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	dir := t.TempDir()
	const appA, appB, appC = "dens-tone-a.exe", "dens-tone-b.exe", "dens-tone-c.exe"
	for _, app := range []string{appA, appB, appC} {
		data, err := os.ReadFile(exe)
		if err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(dir, app), data, 0o755); err != nil {
			t.Fatal(err)
		}
	}

	var mu sync.Mutex
	var latest []string
	everListed := false
	wctx, wcancel := context.WithCancel(context.Background())
	watched := make(chan error, 1)
	go func() {
		watched <- WatchSoundApps(wctx, func(names []string) {
			mu.Lock()
			defer mu.Unlock()
			latest = names
			everListed = everListed || slices.Contains(names, appA) && slices.Contains(names, appB)
		})
	}()
	defer func() {
		wcancel()
		if err := <-watched; err != nil {
			t.Errorf("the watcher: %v", err)
		}
	}()
	time.Sleep(200 * time.Millisecond)
	// until waits for cond, checked each 50 ms, or fails the test.
	until := func(within time.Duration, what string, cond func() bool) {
		t.Helper()
		for end := time.Now().Add(within); !cond(); time.Sleep(50 * time.Millisecond) {
			if time.Now().After(end) {
				t.Fatalf("%s: not in %s", what, within)
			}
		}
	}
	listing := func(app string) func() bool {
		return func() bool {
			mu.Lock()
			defer mu.Unlock()
			return slices.Contains(latest, app)
		}
	}

	a, toA := startTone(t, filepath.Join(dir, appA), 440, filepath.Join(dir, appC))
	startTone(t, filepath.Join(dir, appB), 660, "")
	until(5*time.Second, "the watcher listing both tones' apps", func() bool {
		mu.Lock()
		defer mu.Unlock()
		return everListed
	})

	// The computer's loopback, measured over 3 s once its first piece came.
	var whole []int16
	var wholeProblems []string
	var first, last time.Time
	counted := 0
	sctx, scancel := context.WithTimeout(context.Background(), 3500*time.Millisecond)
	err = CaptureSound(sctx, func(pcm []int16, _ int) {
		now := time.Now()
		if first.IsZero() {
			first = now
		} else {
			counted += len(pcm) / 2
			last = now
		}
		for i := 0; i+1 < len(pcm); i += 2 {
			whole = append(whole, pcm[i])
		}
	}, func(why string) { wholeProblems = append(wholeProblems, why) })
	scancel()
	if err != nil || !slices.Equal(wholeProblems, []string{""}) || len(whole) < soundRate {
		t.Fatalf("the computer's loopback said %q and read %d frames: %v", wholeProblems, len(whole), err)
	}
	rate := float64(counted) / last.Sub(first).Seconds()
	tail := whole[len(whole)-soundRate:]
	wholeA, wholeB, floor := toneDB(tail, 440), toneDB(tail, 660), max(toneDB(tail, 550), toneDB(tail, 1000))
	level := toneLevel + outputVolume(t)
	t.Logf("the computer's loopback: %.0f frames a second over %s, the tones at %.1f and %.1f dBFS, at %.1f with the output's volume, and %.1f between",
		rate, last.Sub(first).Round(time.Millisecond), wholeA, wholeB, level, floor)
	if math.Abs(rate-soundRate) > soundRate*0.02 {
		t.Errorf("the computer's loopback came at %.0f frames a second", rate)
	}
	switch {
	case floor > level-30:
		t.Logf("other sound plays on this computer, at %.1f dBFS between the tones: their level in its loopback goes unmeasured", floor)
	case math.Abs(wholeA-level) > 1 || math.Abs(wholeB-level) > 1:
		t.Errorf("the computer's loopback heard the tones at %.1f and %.1f dBFS, not %.1f", wholeA, wholeB, level)
	}

	done, err := comThread()
	if err != nil {
		t.Fatal(err)
	}
	devices, err := audioDevices()
	if err != nil {
		done()
		t.Fatal(err)
	}
	sight, err := lookAtApp(devices, appA, nil)
	devices.release()
	done()
	var child uint32
	for _, r := range sight.rows {
		if r.parent == uint32(a.Process.Pid) && r.name == appA {
			child = r.pid
		}
	}
	if err != nil || child == 0 || !slices.Equal(sight.app, []uint32{child}) {
		t.Fatalf("the first app's processes to read are %v (%v), want its top's child, %d", sight.app, err, child)
	}

	command := func(line string) {
		t.Helper()
		if _, err := io.WriteString(toA, line+"\n"); err != nil {
			t.Fatal(err)
		}
	}
	command("child other")
	until(5*time.Second, "the watcher listing the program the app started", listing(appC))

	// The first app's capture runs through every step, its pieces and its
	// problems kept with when they came, and how much it had heard then.
	var left []int16
	var takes []time.Time
	var marks []int
	var rates []int
	var problems []string
	var said []time.Time
	ctx, cancel := context.WithCancel(context.Background())
	captured := make(chan error, 1)
	began := time.Now()
	go func() {
		captured <- CaptureApp(ctx, appA, func(pcm []int16, rate int) {
			mu.Lock()
			defer mu.Unlock()
			for i := 0; i+1 < len(pcm); i += 2 {
				left = append(left, pcm[i])
			}
			takes, marks = append(takes, time.Now()), append(marks, len(left))
			if !slices.Contains(rates, rate) {
				rates = append(rates, rate)
			}
		}, func(why string) {
			mu.Lock()
			defer mu.Unlock()
			problems = append(problems, why)
			said = append(said, time.Now())
		})
	}()
	stopped := false
	stop := func() {
		if !stopped {
			stopped = true
			cancel()
			if err := <-captured; err != nil {
				t.Errorf("the capture: %v", err)
			}
		}
	}
	defer stop()
	saying := func(why string) func() bool {
		return func() bool {
			mu.Lock()
			defer mu.Unlock()
			return len(problems) > 0 && problems[len(problems)-1] == why
		}
	}
	// heardBy is how much the capture had handed on by at, with mu held.
	heardBy := func(at time.Time) int {
		n := 0
		for i, take := range takes {
			if !take.After(at) {
				n = marks[i]
			}
		}
		return n
	}
	// refused checks that the capture says a program the app started
	// plays within 3 s of from, and then hands on nothing for 1.5 s: since
	// from too where all is set.
	refused := func(what string, from time.Time, all bool) {
		t.Helper()
		for end := from.Add(3 * time.Second); !saying(appStrays)() && time.Now().Before(end); {
			time.Sleep(50 * time.Millisecond)
		}
		if !saying(appStrays)() {
			mu.Lock()
			defer mu.Unlock()
			t.Errorf("%s: the capture said %q, and heard the program at %.1f dBFS",
				what, problems, toneDB(left[max(len(left)-soundRate, 0):], otherTone))
			return
		}
		mu.Lock()
		at := said[len(said)-1]
		mu.Unlock()
		time.Sleep(1500 * time.Millisecond)
		mu.Lock()
		defer mu.Unlock()
		since := at
		if all {
			since = from
		}
		after := len(left) - heardBy(since)
		if passed := left[heardBy(from):heardBy(at)]; len(passed) > 0 {
			t.Logf("%s: the capture said why %s after, handing on %d frames meanwhile, the program's tone in them at %.1f dBFS",
				what, at.Sub(from).Round(time.Millisecond), len(passed), toneDB(passed, otherTone))
		} else {
			t.Logf("%s: the capture said why %s after, handing on nothing meanwhile", what, at.Sub(from).Round(time.Millisecond))
		}
		if after > 0 {
			t.Errorf("%s: the capture handed on %d frames once it said why", what, after)
		}
	}
	// still checks that the capture, saying a program the app started plays
	// at from, says nothing else and hands on nothing from then until 1.5 s
	// from now.
	still := func(what string, from time.Time) {
		t.Helper()
		time.Sleep(1500 * time.Millisecond)
		mu.Lock()
		defer mu.Unlock()
		n := 0
		for n < len(said) && !said[n].After(from) {
			n++
		}
		since, heard := problems[max(n-1, 0):], left[heardBy(from):]
		if !slices.Equal(since, []string{appStrays}) || len(heard) > 0 {
			level := math.Inf(-1)
			if len(heard) > 0 {
				level = toneDB(heard, otherTone)
			}
			t.Errorf("%s: the capture said %q, handing on %d frames, the program's tone in them at %.1f dBFS",
				what, since, len(heard), level)
		}
	}
	// hears measures the last second the capture handed on, and the most
	// time between its pieces since from.
	hears := func(what string, from time.Time) {
		t.Helper()
		start := time.Now()
		until(5*time.Second, what+": a second of sound", func() bool {
			mu.Lock()
			defer mu.Unlock()
			return len(left) >= soundRate && len(takes) > 0 && takes[len(takes)-1].Sub(start) > 1500*time.Millisecond
		})
		mu.Lock()
		defer mu.Unlock()
		var gap time.Duration
		for i := 1; i < len(takes); i++ {
			if takes[i-1].After(from) {
				gap = max(gap, takes[i].Sub(takes[i-1]))
			}
		}
		second := left[len(left)-soundRate:]
		own, other, third := toneDB(second, 440), toneDB(second, 660), toneDB(second, otherTone)
		t.Logf("%s: its own tone at %.1f dBFS, the other app's at %.1f, the program's at %.1f; %s at most between pieces",
			what, own, other, third, gap.Round(time.Millisecond))
		if math.Abs(own-toneLevel) > 1 || other > -100 || third > -100 {
			t.Errorf("%s: the capture heard its own tone at %.1f dBFS, the other app's at %.1f, and the program's at %.1f",
				what, own, other, third)
		}
		// The helper fills silence after 60 ms without a piece: the looks each
		// second, on the reading thread, must stay well short of that.
		if gap > 40*time.Millisecond {
			t.Errorf("%s: %s between pieces", what, gap)
		}
		if why := problems[len(problems)-1]; why != "" {
			t.Errorf("%s: the capture says %q", what, why)
		}
	}

	refused("a program the playing process started before the capture", began, true)
	paused := time.Now()
	command("child other pause")
	until(5*time.Second, "the watcher no longer listing the program paused", func() bool { return !listing(appC)() })
	still("the program paused", paused)
	resumed := time.Now()
	command("child other play")
	until(5*time.Second, "the watcher listing the program playing again", listing(appC))
	still("the program playing again", resumed)
	command("child alone")
	until(5*time.Second, "the watcher no longer listing the program", func() bool { return !listing(appC)() })
	until(3*time.Second, "the capture reading", saying(""))
	hears("the app alone", time.Now().Add(200*time.Millisecond))
	// A program the top starts is beside the process playing, not below it.
	command("other")
	until(5*time.Second, "the watcher listing the program the top started", listing(appC))
	hears("a program the top started", time.Now())
	command("alone")
	until(5*time.Second, "the watcher no longer listing the program", func() bool { return !listing(appC)() })
	sent := time.Now()
	command("child other")
	until(5*time.Second, "the watcher listing the program the playing process started", listing(appC))
	refused("a program the playing process started as the capture reads", sent, false)

	stop()
	mu.Lock()
	defer mu.Unlock()
	if !slices.Equal(rates, []int{soundRate}) {
		t.Errorf("the capture's rates are %v", rates)
	}
	for _, why := range problems {
		if strings.Contains(why, "dens-tone") {
			t.Errorf("a problem names the app: %q", why)
		}
	}
	t.Logf("the capture said %q", problems)
}

// outputVolume is what the default output's volume does to its loopback,
// in dB: the loopback comes after a volume Windows applies itself, and
// before one the device does.
func outputVolume(t *testing.T) float64 {
	t.Helper()
	done, err := comThread()
	if err != nil {
		t.Fatal(err)
	}
	defer done()
	devices, err := audioDevices()
	if err != nil {
		t.Fatal(err)
	}
	defer devices.release()
	var dev *comObject
	if err := devices.call(getDefaultAudioEndpoint, eRender, eConsole, uintptr(unsafe.Pointer(&dev))); err != nil {
		t.Fatal(err)
	}
	defer dev.release()
	var volume *comObject
	if err := dev.call(activate, uintptr(unsafe.Pointer(&iidAudioEndpointVolume)), clsctxAll, 0, uintptr(unsafe.Pointer(&volume))); err != nil {
		t.Fatal(err)
	}
	defer volume.release()
	var db float32
	var hardware uint32
	if err := volume.call(getMasterVolumeLevel, uintptr(unsafe.Pointer(&db))); err != nil {
		t.Fatal(err)
	}
	if err := volume.call(queryHardwareSupport, uintptr(unsafe.Pointer(&hardware))); err != nil {
		t.Fatal(err)
	}
	if hardware&hardwareVolume != 0 {
		return 0
	}
	return float64(db)
}

// startTone starts exe as TestAppSoundTone playing freq until the test
// ends, and returns it with its stdin. Where other names an executable, a
// child of exe's plays the tone in its place, and stdin's "other" starts
// other playing otherTone as a child of exe's, "child other" as a child of
// the one playing; "other pause" and "other play" pause and resume it, as
// "child other pause" and "child other play" do the child's, and "alone"
// and "child alone" end it.
func startTone(t *testing.T, exe string, freq int, other string) (*exec.Cmd, io.Writer) {
	t.Helper()
	cmd := exec.Command(exe, "-test.run=^TestAppSoundTone$")
	cmd.Env = append(os.Environ(), "DENS_SOUND_TONE="+strconv.Itoa(freq), "DENS_SOUND_TONE_SPAWN=", "DENS_SOUND_TONE_OTHER="+other)
	if other != "" {
		cmd.Env = append(cmd.Env, "DENS_SOUND_TONE_SPAWN=1")
	}
	out := &bytes.Buffer{}
	cmd.Stdout, cmd.Stderr = out, out
	in, err := cmd.StdinPipe()
	if err != nil {
		t.Fatal(err)
	}
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		in.Close()
		if err := cmd.Wait(); err != nil {
			t.Errorf("a tone: %v\n%s", err, out)
		}
	})
	return cmd, in
}

// TestAppSoundTone is TestCaptureAppHearsItsAppAlone's tone: where
// DENS_SOUND_TONE names a frequency it plays it until its stdin closes,
// or a minute passes, from a child of the same executable where
// DENS_SOUND_TONE_SPAWN is set. Where DENS_SOUND_TONE_OTHER names an
// executable, stdin's "other" starts it playing otherTone, and "alone"
// ends it; a line after "child " goes to the child, and one after
// "other " to the other. "pause" and "play" pause and resume the tone.
func TestAppSoundTone(t *testing.T) {
	freq, err := strconv.ParseFloat(os.Getenv("DENS_SOUND_TONE"), 64)
	if err != nil {
		t.Skip("TestCaptureAppHearsItsAppAlone's tone")
	}
	var child *exec.Cmd
	var toChild io.WriteCloser
	if os.Getenv("DENS_SOUND_TONE_SPAWN") != "" {
		exe, err := os.Executable()
		if err != nil {
			t.Fatal(err)
		}
		child = exec.Command(exe, "-test.run=^TestAppSoundTone$")
		child.Env = append(os.Environ(), "DENS_SOUND_TONE_SPAWN=")
		child.Stdout, child.Stderr = os.Stderr, os.Stderr
		if toChild, err = child.StdinPipe(); err == nil {
			err = child.Start()
		}
		if err != nil {
			t.Fatal(err)
		}
	}
	stop := make(chan struct{})
	pause := make(chan bool, 4)
	go func() {
		defer close(stop)
		var other *exec.Cmd
		var toOther io.WriteCloser
		alone := func() {
			if other != nil {
				toOther.Close()
				if err := other.Wait(); err != nil {
					t.Errorf("the other program: %v", err)
				}
				other = nil
			}
		}
		defer alone()
		lines := bufio.NewScanner(os.Stdin)
		for lines.Scan() {
			switch line, path := lines.Text(), os.Getenv("DENS_SOUND_TONE_OTHER"); {
			case strings.HasPrefix(line, "child "):
				if toChild != nil {
					io.WriteString(toChild, strings.TrimPrefix(line, "child ")+"\n")
				}
			case strings.HasPrefix(line, "other "):
				if other != nil {
					io.WriteString(toOther, strings.TrimPrefix(line, "other ")+"\n")
				}
			case line == "pause" || line == "play":
				pause <- line == "pause"
			case line == "other" && other == nil && path != "":
				other = exec.Command(path, "-test.run=^TestAppSoundTone$")
				other.Env = append(os.Environ(), "DENS_SOUND_TONE="+strconv.Itoa(otherTone), "DENS_SOUND_TONE_SPAWN=", "DENS_SOUND_TONE_OTHER=")
				other.Stdout, other.Stderr = os.Stderr, os.Stderr
				var err error
				if toOther, err = other.StdinPipe(); err == nil {
					err = other.Start()
				}
				if err != nil {
					t.Errorf("the other program: %v", err)
					other = nil
				}
			case line == "alone":
				alone()
			}
		}
	}()
	if child == nil {
		if err := playTone(stop, pause, freq); err != nil {
			t.Fatal(err)
		}
		return
	}
	<-stop
	toChild.Close()
	if err := child.Wait(); err != nil {
		t.Fatal(err)
	}
}

var (
	iidAudioRenderClient   = windows.GUID{Data1: 0xF294ACFC, Data2: 0x3146, Data3: 0x4483, Data4: [8]byte{0xA7, 0xBF, 0xAD, 0xDC, 0xA7, 0xC2, 0x60, 0xE2}}
	iidAudioEndpointVolume = windows.GUID{Data1: 0x5CDF2C82, Data2: 0x841E, Data3: 0x4546, Data4: [8]byte{0x97, 0x22, 0x0C, 0xF7, 0x40, 0x78, 0x22, 0x9A}}
)

// The methods the opt-in test calls, by their place in each table.
const (
	clientBufferSize     = 4 // IAudioClient
	clientPadding        = 6
	renderGetBuffer      = 3 // IAudioRenderClient
	renderReleaseBuffer  = 4
	getMasterVolumeLevel = 8 // IAudioEndpointVolume
	queryHardwareSupport = 18
	// ENDPOINT_HARDWARE_SUPPORT_VOLUME
	hardwareVolume = 1
)

// playTone plays a sine at toneLevel on the default output, 50 ms ahead,
// until stop closes or a minute passes, its stream stopped as pause hands
// it true, which leaves its session inactive, and started as it hands
// false.
func playTone(stop <-chan struct{}, pause <-chan bool, freq float64) error {
	done, err := comThread()
	if err != nil {
		return err
	}
	defer done()
	devices, err := audioDevices()
	if err != nil {
		return err
	}
	defer devices.release()
	var dev *comObject
	if err := devices.call(getDefaultAudioEndpoint, eRender, eConsole, uintptr(unsafe.Pointer(&dev))); err != nil {
		return err
	}
	defer dev.release()
	var client *comObject
	if err := dev.call(activate, uintptr(unsafe.Pointer(&iidAudioClient)), clsctxAll, 0, uintptr(unsafe.Pointer(&client))); err != nil {
		return err
	}
	defer client.release()
	want := soundFormat()
	if err := client.call(initialize, 0, streamAutoConvertPCM|streamSRCDefault, captureBuffer, 0, uintptr(unsafe.Pointer(&want)), 0); err != nil {
		return err
	}
	var size uint32
	if err := client.call(clientBufferSize, uintptr(unsafe.Pointer(&size))); err != nil {
		return err
	}
	var render *comObject
	if err := client.call(getService, uintptr(unsafe.Pointer(&iidAudioRenderClient)), uintptr(unsafe.Pointer(&render))); err != nil {
		return err
	}
	defer render.release()
	if err := client.call(startClient); err != nil {
		return err
	}
	defer client.call(stopClient)
	amp := 32767 * math.Pow(10, toneLevel/20)
	step := 2 * math.Pi * freq / soundRate
	tick := time.NewTicker(readEvery)
	defer tick.Stop()
	until := time.After(time.Minute)
	at := 0
	for {
		var pad uint32
		if err := client.call(clientPadding, uintptr(unsafe.Pointer(&pad))); err != nil {
			return err
		}
		if n := min(soundRate/20, int(size)) - int(pad); n > 0 {
			var data *int16
			if err := render.call(renderGetBuffer, uintptr(n), uintptr(unsafe.Pointer(&data))); err != nil {
				return err
			}
			buf := unsafe.Slice(data, n*2)
			for i := range n {
				v := int16(math.Round(amp * math.Sin(step*float64(at))))
				buf[2*i], buf[2*i+1] = v, v
				at++
			}
			if err := render.call(renderReleaseBuffer, uintptr(n), 0); err != nil {
				return err
			}
		}
		select {
		case <-stop:
			return nil
		case <-until:
			return nil
		case p := <-pause:
			method := startClient
			if p {
				method = stopClient
			}
			if err := client.call(method); err != nil {
				return err
			}
		case <-tick.C:
		}
	}
}

// toneDB is the level of freq in x, at soundRate, in dB of full scale, by
// Goertzel's filter.
func toneDB(x []int16, freq float64) float64 {
	w := 2 * math.Pi * freq / soundRate
	c := 2 * math.Cos(w)
	var s1, s2 float64
	for _, v := range x {
		s1, s2 = float64(v)+c*s1-s2, s1
	}
	re, im := s1-s2*math.Cos(w), s2*math.Sin(w)
	return 20 * math.Log10(2*math.Hypot(re, im)/float64(len(x))/32767)
}

package host

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"maps"
	"math"
	"runtime"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"syscall"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
)

// Windows reads one app's sound through WASAPI's process loopback, which
// carries what a process and its children play, in the format asked for:
// it has none of its own. The default output's audio sessions name the
// processes that play, a browser's its audio process, and each second the
// capture reads each of those that runs the app's executable, never a
// process above it, nor a child of one it reads, whose loopback carries
// it, and none with another program playing below it. A process loopback
// goes on in silence once its process ends, and a process ID passes to
// another process once nothing holds the one that had it, so the capture
// opens each process, checks through that handle that it runs the app's
// executable, holds it while it reads its loopback, and closes the
// loopback as the process ends.

var (
	mmdevapi                        = windows.NewLazySystemDLL("mmdevapi.dll")
	procActivateAudioInterfaceAsync = mmdevapi.NewProc("ActivateAudioInterfaceAsync")

	iidAudioSessionManager2      = windows.GUID{Data1: 0x77AA99A0, Data2: 0x1BD6, Data3: 0x484F, Data4: [8]byte{0x8B, 0xC7, 0x2C, 0x65, 0x4C, 0x9A, 0x9B, 0x6F}}
	iidAudioSessionControl2      = windows.GUID{Data1: 0xBFB7FF88, Data2: 0x7239, Data3: 0x4FC9, Data4: [8]byte{0x8F, 0xA2, 0x07, 0xC9, 0x50, 0xBE, 0x9C, 0x6D}}
	iidUnknown                   = windows.GUID{Data4: [8]byte{0xC0, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x46}}
	iidAgileObject               = windows.GUID{Data1: 0x94EA2B94, Data2: 0xE9CC, Data3: 0x49E0, Data4: [8]byte{0xC0, 0xFF, 0xEE, 0x64, 0xCA, 0x8F, 0x5B, 0x90}}
	iidActivateCompletionHandler = windows.GUID{Data1: 0x41D949AB, Data2: 0x9862, Data3: 0x444A, Data4: [8]byte{0x80, 0xF6, 0xC2, 0x61, 0x33, 0x4D, 0xA5, 0xEB}}
)

// The methods called, by their place in each interface's table.
const (
	getSessionEnumerator = 5  // IAudioSessionManager2
	sessionCount         = 3  // IAudioSessionEnumerator
	getSession           = 4  //
	sessionState         = 3  // IAudioSessionControl
	sessionProcessID     = 14 // IAudioSessionControl2
	getActivateResult    = 3  // IActivateAudioInterfaceAsyncOperation
)

const (
	// processLoopbackDevice is the device a process loopback activates on.
	processLoopbackDevice = `VAD\Process_Loopback`
	// AUDIOCLIENT_ACTIVATION_TYPE_PROCESS_LOOPBACK, and the mode that takes
	// in the process's tree.
	activationProcessLoopback = 1
	loopbackIncludeTree       = 0
	vtBlob                    = 65
	sessionActive             = 1
	eNoInterface              = 0x80004002

	// lookEvery is how often the watcher lists the apps playing, and a
	// capture looks for its app's processes.
	lookEvery = time.Second
	// activateWithin is how long Windows has to hand over a loopback.
	activateWithin = 2 * time.Second
	// retryRefused spaces the tries at a process Windows refused a loopback.
	retryRefused = 5 * time.Second
	// mixLag is how far, in samples, one loopback may fall behind another
	// before the mix takes it as silent up to there: 50 ms.
	mixLag = soundRate / 20 * 2

	// What keeps an app's capture from reading, which never names the app.
	appsUnseen = "the helper can't see which programs play sound"
	appRefused = "Windows wouldn't let the helper read the app's sound"
	appStrays  = "a program this app started is playing sound too, so the app isn't read"
)

// errNotTheApp is a process that no longer runs, or not the app's executable.
var errNotTheApp = errors.New("not a running process of the app")

// WatchSoundApps lists the apps with a session playing on the default
// output each second, on a thread of its own in COM's multithreaded
// apartment.
func WatchSoundApps(ctx context.Context, apps func(names []string)) error {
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
	tick := time.NewTicker(lookEvery)
	defer tick.Stop()
	var last []string
	for first := true; ; first = false {
		if names := playingApps(devices); first || !slices.Equal(names, last) {
			apps(names)
			last = names
		}
		select {
		case <-ctx.Done():
			return nil
		case <-tick.C:
		}
	}
}

// playingApps names the apps with a session playing on the default
// output: none where it can't tell, as with no output at all.
func playingApps(devices *comObject) []string {
	sessions, err := outputSessions(devices)
	if err != nil {
		return SoundAppNames(nil)
	}
	var raw []string
	for _, pid := range sessionPIDs(sessions, true) {
		if name, err := pidAppName(pid); err == nil {
			raw = append(raw, name)
		}
	}
	return SoundAppNames(raw)
}

// CaptureApp reads everything that plays under name until ctx ends, on a
// thread of its own in COM's multithreaded apartment.
func CaptureApp(ctx context.Context, name string, take func(pcm []int16, rate int), problem func(why string)) error {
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
	see := func(held []uint32) (appSight, error) { return lookAtApp(devices, name, held) }
	return captureApp(ctx, name, see, take, problem)
}

// captureApp reads, mixed, the loopbacks of the app's processes that see
// shows each second, given those it holds already, until ctx ends.
func captureApp(ctx context.Context, name string, see func(held []uint32) (appSight, error), take func([]int16, int), problem func(string)) error {
	legs := map[uint32]*appLeg{}
	defer func() {
		for _, l := range legs {
			l.close()
		}
	}()
	var mix appMix
	var caught []uint32
	said := ""
	problem(said)
	tick := time.NewTicker(readEvery)
	defer tick.Stop()
	var look time.Time
	for {
		if now := time.Now(); !now.Before(look) {
			look = now.Add(lookEvery)
			var why string
			why, caught = lookForApp(ctx, name, see, legs, caught, &mix)
			if ctx.Err() != nil {
				return nil
			}
			if why != said {
				said = why
				problem(why)
			}
		}
		for pid, l := range legs {
			if l.reader == nil {
				continue
			}
			if err := l.read(&mix, pid); err != nil {
				// Opened again at the next look, as after its device goes.
				l.shut()
				mix.drop(pid)
			}
		}
		if pcm := mix.next(mixLag); len(pcm) > 0 {
			take(pcm, soundRate)
		}
		select {
		case <-ctx.Done():
			return nil
		case <-tick.C:
		}
	}
}

// lookForApp closes the legs whose process ended, opens one on each
// process of the app's that plays and isn't held yet, and reads those
// appReads picks; it says what keeps the capture from reading, or "", and
// gives the strays caught, as appReads does.
func lookForApp(ctx context.Context, name string, see func([]uint32) (appSight, error), legs map[uint32]*appLeg, caught []uint32, mix *appMix) (string, []uint32) {
	for pid, l := range legs {
		if processEnded(l.process) {
			l.close()
			delete(legs, pid)
			mix.drop(pid)
		}
	}
	sight, err := see(slices.Collect(maps.Keys(legs)))
	if err != nil {
		// Without the sessions and the processes, nothing shows what plays
		// below a process read.
		for pid, l := range legs {
			l.shut()
			mix.drop(pid)
		}
		var hr hresult
		if errors.As(err, &hr) && hr == notFound {
			return noSoundOutput, caught
		}
		return appsUnseen, caught
	}
	refused := false
	for _, pid := range sight.app {
		if legs[pid] != nil {
			continue
		}
		// A process Windows won't open, as another user's, is one the
		// capture can't read, unlike one that ended or isn't the app's.
		h, err := appProcess(pid, name)
		switch {
		case err == nil:
			legs[pid] = &appLeg{process: h}
		case errors.Is(err, windows.ERROR_ACCESS_DENIED):
			refused = true
		}
	}
	now := time.Now()
	states := make(map[uint32]legState, len(legs))
	for pid, l := range legs {
		states[pid] = legState{open: l.client != nil, due: !now.Before(l.retry)}
	}
	reads, why, caught := appReads(sight, name, states, caught, refused, func(pid uint32) bool {
		l := legs[pid]
		if err := l.open(ctx, pid); err != nil {
			l.retry = now.Add(retryRefused)
		}
		return l.client != nil
	})
	for pid, l := range legs {
		if !slices.Contains(reads, pid) {
			// Nothing more of it goes on, nor what of it waits in the mix.
			l.shut()
			mix.drop(pid)
		}
	}
	return why, caught
}

// legState is what a look knows of a leg as it begins: whether its
// loopback is open, and whether it may be tried, any retry lapsed.
type legState struct{ open, due bool }

// appReads decides, parents first, which of legs a look reads, trying
// each it would read that's closed and due, and says what keeps the
// capture from reading, or "": refused says a process of the app's
// wouldn't open. Only a parent read, its loopback open by then, covers its
// child, so one below a process covered, or below one Windows refuses, is
// read itself. Of caught, the strays seen playing below a leg before, it
// keeps those still running with a session, and adds those seen now.
func appReads(sight appSight, name string, legs map[uint32]legState, caught []uint32, refused bool, try func(pid uint32) bool) (reads []uint32, why string, kept []uint32) {
	// A stray counts while it plays, and once caught so while it holds any
	// session: one paused keeps its parent unread, rather than passing up
	// to a look of its sound each time it plays again.
	for _, pid := range caught {
		if slices.Contains(sight.sessions, pid) && slices.ContainsFunc(sight.rows, func(r processRow) bool { return r.pid == pid }) {
			kept = append(kept, pid)
		}
	}
	counted := append(slices.Clone(sight.playing), kept...)
	strayed := false
	for _, pid := range parentsFirst(sight.rows, slices.Collect(maps.Keys(legs))) {
		if found := strays(sight.rows, pid, name, counted); len(found) > 0 {
			strayed = true
			for _, s := range found {
				if !slices.Contains(kept, s) {
					kept = append(kept, s)
				}
			}
			continue
		}
		if covered(sight.rows, pid, reads) {
			continue
		}
		if s := legs[pid]; s.open || s.due && try(pid) {
			reads = append(reads, pid)
		} else {
			refused = true
		}
	}
	switch {
	case len(reads) > 0:
	case strayed:
		why = appStrays
	case refused:
		why = appRefused
	}
	return reads, why, kept
}

// comThread puts the calling goroutine on a thread of its own in COM's
// multithreaded apartment, until done.
func comThread() (done func(), err error) {
	runtime.LockOSThread()
	// S_FALSE says the thread was in the apartment already, which still
	// takes its CoUninitialize.
	if err := windows.CoInitializeEx(0, windows.COINIT_MULTITHREADED); err != nil && !errors.Is(err, windows.Errno(1)) {
		runtime.UnlockOSThread()
		return nil, fmt.Errorf("COM: %w", err)
	}
	return func() {
		windows.CoUninitialize()
		runtime.UnlockOSThread()
	}, nil
}

// audioDevices is the enumerator of the computer's audio devices.
func audioDevices() (*comObject, error) {
	var devices *comObject
	if r, _, _ := procCoCreateInstance.Call(uintptr(unsafe.Pointer(&clsidDeviceEnumerator)), 0, clsctxAll,
		uintptr(unsafe.Pointer(&iidDeviceEnumerator)), uintptr(unsafe.Pointer(&devices))); int32(r) < 0 {
		return nil, fmt.Errorf("the audio devices: %w", hresult(r))
	}
	return devices, nil
}

// audioSession is one of the default output's audio sessions: the
// process it names, and its state.
type audioSession struct {
	pid, state uint32
}

// outputSessions lists the default output's audio sessions, from a
// manager and enumerator made afresh, since an enumerator keeps the
// sessions of its moment.
func outputSessions(devices *comObject) ([]audioSession, error) {
	var dev *comObject
	if err := devices.call(getDefaultAudioEndpoint, eRender, eConsole, uintptr(unsafe.Pointer(&dev))); err != nil {
		return nil, err
	}
	defer dev.release()
	var manager *comObject
	if err := dev.call(activate, uintptr(unsafe.Pointer(&iidAudioSessionManager2)), clsctxAll, 0, uintptr(unsafe.Pointer(&manager))); err != nil {
		return nil, fmt.Errorf("the output's sessions: %w", err)
	}
	defer manager.release()
	var list *comObject
	if err := manager.call(getSessionEnumerator, uintptr(unsafe.Pointer(&list))); err != nil {
		return nil, fmt.Errorf("the output's sessions: %w", err)
	}
	defer list.release()
	var n int32
	if err := list.call(sessionCount, uintptr(unsafe.Pointer(&n))); err != nil {
		return nil, fmt.Errorf("the output's sessions: %w", err)
	}
	sessions := make([]audioSession, 0, max(n, 0))
	for i := range n {
		var control *comObject
		if err := list.call(getSession, uintptr(i), uintptr(unsafe.Pointer(&control))); err != nil {
			continue
		}
		s, err := sessionOf(control)
		control.release()
		if err == nil {
			sessions = append(sessions, s)
		}
	}
	return sessions, nil
}

// sessionOf is a session's process and state. A session of several
// processes names the one that made it.
func sessionOf(control *comObject) (audioSession, error) {
	var s audioSession
	if err := control.call(sessionState, uintptr(unsafe.Pointer(&s.state))); err != nil {
		return s, err
	}
	control2, err := control.query(&iidAudioSessionControl2)
	if err != nil {
		return s, err
	}
	defer control2.release()
	return s, control2.call(sessionProcessID, uintptr(unsafe.Pointer(&s.pid)))
}

// sessionPIDs is the processes of sessions, each once, of those playing
// alone where playing is set, and never the system sounds', process 0.
func sessionPIDs(sessions []audioSession, playing bool) []uint32 {
	var pids []uint32
	for _, s := range sessions {
		if s.pid == 0 || playing && s.state != sessionActive || slices.Contains(pids, s.pid) {
			continue
		}
		pids = append(pids, s.pid)
	}
	return pids
}

// appSight is what a look sees: the processes with a session on the
// default output, of any state, and those with one playing; those with a
// session not held already that run the app's executable; and every
// process running, taken after the sessions, so each session's process
// that still runs is among them.
type appSight struct {
	sessions, playing, app []uint32
	rows                   []processRow
}

// lookAtApp is what the computer shows now of the app's sessions and what
// plays below them, given the processes held already.
func lookAtApp(devices *comObject, name string, held []uint32) (appSight, error) {
	sessions, err := outputSessions(devices)
	if err != nil {
		return appSight{}, err
	}
	s := sightOf(sessions, name, held, pidAppName)
	if s.rows, err = processRows(); err != nil {
		return appSight{}, err
	}
	timeRows(s.rows, append(slices.Clone(s.app), held...))
	return s, nil
}

// sightOf is what a look sees of sessions, given the processes held
// already, nameOf naming the one a process plays under; the processes
// running it leaves to its caller. The app's processes count by a session
// of any state, since one paused may play again.
func sightOf(sessions []audioSession, name string, held []uint32, nameOf func(pid uint32) (string, error)) appSight {
	var s appSight
	s.sessions, s.playing = sessionPIDs(sessions, false), sessionPIDs(sessions, true)
	for _, pid := range s.sessions {
		if n, err := nameOf(pid); err == nil && n == name && !slices.Contains(held, pid) {
			s.app = append(s.app, pid)
		}
	}
	return s
}

// processRow is a process in a snapshot of them all: the parent it was
// made by, as recorded then, its executable's name as SoundAppName writes
// it, and when it was made, in 100 ns since 1601, or 0 where that can't be
// told.
type processRow struct {
	pid, parent uint32
	name        string
	created     int64
}

// processRows is a snapshot of the processes running, untimed.
func processRows() ([]processRow, error) {
	snap, err := windows.CreateToolhelp32Snapshot(windows.TH32CS_SNAPPROCESS, 0)
	if err != nil {
		return nil, fmt.Errorf("the processes: %w", err)
	}
	defer windows.CloseHandle(snap)
	var rows []processRow
	e := windows.ProcessEntry32{Size: uint32(unsafe.Sizeof(windows.ProcessEntry32{}))}
	for err = windows.Process32First(snap, &e); err == nil; err = windows.Process32Next(snap, &e) {
		rows = append(rows, processRow{pid: e.ProcessID, parent: e.ParentProcessID, name: SoundAppName(exeName(windows.UTF16ToString(e.ExeFile[:])))})
	}
	if !errors.Is(err, windows.ERROR_NO_MORE_FILES) {
		return nil, fmt.Errorf("the processes: %w", err)
	}
	return rows, nil
}

// timeRows tells when each of pids was made, and its parent: all that
// covered and parentsFirst compare.
func timeRows(rows []processRow, pids []uint32) {
	at := make(map[uint32]int, len(rows))
	for i, r := range rows {
		at[r.pid] = i
	}
	timed := make([]bool, len(rows))
	stamp := func(pid uint32) {
		if i, ok := at[pid]; ok && !timed[i] {
			timed[i] = true
			rows[i].created = processCreated(pid)
		}
	}
	for _, pid := range pids {
		stamp(pid)
		if i, ok := at[pid]; ok {
			stamp(rows[i].parent)
		}
	}
}

// processCreated is when the process pid was made, in 100 ns since 1601,
// or 0 where it can't be told.
func processCreated(pid uint32) int64 {
	h, err := windows.OpenProcess(windows.PROCESS_QUERY_LIMITED_INFORMATION, false, pid)
	if err != nil {
		return 0
	}
	defer windows.CloseHandle(h)
	var created, exited, kernel, user windows.Filetime
	if err := windows.GetProcessTimes(h, &created, &exited, &kernel, &user); err != nil {
		return 0
	}
	return int64(created.HighDateTime)<<32 | int64(created.LowDateTime)
}

// strays is the processes of playing that run another executable than
// name anywhere below read, whose loopback may carry their sound. One that
// starts playing is seen at the next look, so up to a second of it can
// pass; one playing only to another output has no session here.
func strays(rows []processRow, read uint32, name string, playing []uint32) []uint32 {
	byPID := rowsByPID(rows)
	var found []uint32
	for _, pid := range playing {
		if r, ok := byPID[pid]; ok && pid != read && r.name != name && below(byPID, r, read) {
			found = append(found, pid)
		}
	}
	return found
}

// below says whether r descends from top by the parents' IDs recorded,
// whatever their times: a loopback may take in a process whose first
// parent ended and whose ID top holds now. Parents' IDs can name each
// other, so the walk stops at a process it saw.
func below(byPID map[uint32]processRow, r processRow, top uint32) bool {
	seen := map[uint32]bool{r.pid: true}
	for r.parent != top {
		up, ok := byPID[r.parent]
		if !ok || seen[up.pid] {
			return false
		}
		seen[up.pid] = true
		r = up
	}
	return true
}

// covered says whether pid is a child of one of reads, whose loopback
// carries its sound already; a grandchild's it doesn't. Unlike below, it
// takes no process made before its recorded parent as its child: a
// mistake here reads one twice or not at all, and lets no other program
// in.
func covered(rows []processRow, pid uint32, reads []uint32) bool {
	byPID := rowsByPID(rows)
	r, ok := byPID[pid]
	return ok && slices.Contains(reads, r.parent) && childOf(r, rowOf(byPID, r.parent))
}

// parentsFirst is legs, each after the legs above it, each step up a
// child of the next, and otherwise by ID.
func parentsFirst(rows []processRow, legs []uint32) []uint32 {
	byPID := rowsByPID(rows)
	depth := make(map[uint32]int, len(legs))
	for _, pid := range legs {
		seen := map[uint32]bool{}
		for r, ok := byPID[pid]; ok && !seen[r.pid] && slices.Contains(legs, r.parent) && childOf(r, rowOf(byPID, r.parent)); r, ok = byPID[r.parent] {
			seen[r.pid] = true
			depth[pid]++
		}
	}
	sorted := slices.Clone(legs)
	slices.SortFunc(sorted, func(a, b uint32) int { return cmp.Or(cmp.Compare(depth[a], depth[b]), cmp.Compare(a, b)) })
	return sorted
}

// rowsByPID is rows by their processes' IDs.
func rowsByPID(rows []processRow) map[uint32]processRow {
	byPID := make(map[uint32]processRow, len(rows))
	for _, r := range rows {
		byPID[r.pid] = r
	}
	return byPID
}

// rowOf is the row of pid, untimed where the snapshot hasn't one.
func rowOf(byPID map[uint32]processRow, pid uint32) processRow {
	if r, ok := byPID[pid]; ok {
		return r
	}
	return processRow{pid: pid}
}

// childOf says whether r is a child of p. A process made before the one
// its recorded parent's ID names now isn't its child, the ID having passed
// on; one either of whose times can't be told may be.
func childOf(r, p processRow) bool {
	return r.parent == p.pid && r.pid != p.pid && (r.created == 0 || p.created == 0 || r.created >= p.created)
}

// exeName is the last element of an executable's path.
func exeName(path string) string {
	return path[strings.LastIndexAny(path, `\/`)+1:]
}

// pidAppName is the name the process pid plays under.
func pidAppName(pid uint32) (string, error) {
	h, err := windows.OpenProcess(windows.PROCESS_QUERY_LIMITED_INFORMATION, false, pid)
	if err != nil {
		return "", err
	}
	defer windows.CloseHandle(h)
	return processAppName(h)
}

// processAppName is the name a process plays under: its executable's, as
// SoundAppName writes it.
func processAppName(h windows.Handle) (string, error) {
	buf := make([]uint16, windows.MAX_PATH)
	for {
		n := uint32(len(buf))
		err := windows.QueryFullProcessImageName(h, 0, &buf[0], &n)
		if err == nil {
			return SoundAppName(exeName(windows.UTF16ToString(buf[:n]))), nil
		}
		if !errors.Is(err, windows.ERROR_INSUFFICIENT_BUFFER) || len(buf) >= windows.MAX_LONG_PATH {
			return "", err
		}
		buf = make([]uint16, windows.MAX_LONG_PATH)
	}
}

// appProcess opens the process pid once the handle shows it runs and
// plays under name. Held while its loopback is read, the handle keeps the
// ID from passing to another process meanwhile.
func appProcess(pid uint32, name string) (windows.Handle, error) {
	h, err := windows.OpenProcess(windows.PROCESS_QUERY_LIMITED_INFORMATION|windows.SYNCHRONIZE, false, pid)
	if err != nil {
		return 0, err
	}
	if n, err := processAppName(h); err != nil || name == "" || n != name || processEnded(h) {
		windows.CloseHandle(h)
		return 0, errNotTheApp
	}
	return h, nil
}

// processEnded says whether a process has ended, or can't be asked.
func processEnded(h windows.Handle) bool {
	ev, err := windows.WaitForSingleObject(h, 0)
	return err != nil || ev == windows.WAIT_OBJECT_0
}

// appLeg reads the loopback of one of an app's processes, holding the
// process open meanwhile. One Windows refused holds the process with no
// loopback until its retry, and one not read for now holds it with none.
type appLeg struct {
	process        windows.Handle
	client, reader *comObject
	retry          time.Time
}

// open starts reading the loopback of pid's tree.
func (l *appLeg) open(ctx context.Context, pid uint32) error {
	client, err := activateAppLoopback(ctx, pid)
	if err != nil {
		return err
	}
	want := soundFormat()
	if err := client.call(initialize, 0, streamLoopback|streamAutoConvertPCM|streamSRCDefault, captureBuffer, 0,
		uintptr(unsafe.Pointer(&want)), 0); err != nil {
		client.release()
		return fmt.Errorf("the app's loopback: %w", err)
	}
	var reader *comObject
	if err := client.call(getService, uintptr(unsafe.Pointer(&iidAudioCaptureClient)), uintptr(unsafe.Pointer(&reader))); err != nil {
		client.release()
		return fmt.Errorf("the app's loopback's reader: %w", err)
	}
	if err := client.call(startClient); err != nil {
		reader.release()
		client.release()
		return fmt.Errorf("start the app's loopback: %w", err)
	}
	l.client, l.reader = client, reader
	return nil
}

// read hands mix what the loopback holds, under key.
func (l *appLeg) read(mix *appMix, key uint32) error {
	for {
		var next uint32
		if err := l.reader.call(getNextPacketSize, uintptr(unsafe.Pointer(&next))); err != nil {
			return err
		}
		if next == 0 {
			return nil
		}
		var data *byte
		var frames, flags uint32
		if err := l.reader.call(getBuffer, uintptr(unsafe.Pointer(&data)), uintptr(unsafe.Pointer(&frames)),
			uintptr(unsafe.Pointer(&flags)), 0, 0); err != nil {
			return err
		}
		if flags&bufferSilent != 0 || data == nil {
			mix.add(key, nil, int(frames))
		} else {
			mix.add(key, unsafe.Slice((*int16)(unsafe.Pointer(data)), frames*2), int(frames))
		}
		if err := l.reader.call(releaseBuffer, uintptr(frames)); err != nil {
			return err
		}
	}
}

// shut stops the loopback and lets it go, keeping the process.
func (l *appLeg) shut() {
	if l.client != nil {
		l.client.call(stopClient)
	}
	l.reader.release()
	l.client.release()
	l.client, l.reader = nil, nil
}

// close lets the loopback go, then the process.
func (l *appLeg) close() {
	l.shut()
	windows.CloseHandle(l.process)
}

// appMix sums the loopbacks of an app's processes, which Windows
// clocks alike but hands over at moments of their own.
type appMix struct {
	queued map[uint32][]int16
	sum    []int32
	out    []int16
}

// add queues frames of a loopback's sound: pcm, or silence where it's nil.
func (m *appMix) add(key uint32, pcm []int16, frames int) {
	if m.queued == nil {
		m.queued = map[uint32][]int16{}
	}
	q := m.queued[key]
	if pcm == nil {
		n := len(q)
		q = slices.Grow(q, frames*2)[:n+frames*2]
		clear(q[n:])
	} else {
		q = append(q, pcm[:frames*2]...)
	}
	m.queued[key] = q
}

// drop forgets a loopback, and what of it waits.
func (m *appMix) drop(key uint32) { delete(m.queued, key) }

// next takes what every loopback has queued, summed and clipped, the
// slice good until the next call. A loopback more than lag samples behind
// the fullest is taken as silent up to there, so one that stalls holds
// the others back that long at most.
func (m *appMix) next(lag int) []int16 {
	if len(m.queued) == 0 {
		return nil
	}
	longest, shortest := 0, math.MaxInt
	for _, q := range m.queued {
		longest, shortest = max(longest, len(q)), min(shortest, len(q))
	}
	n := max(shortest, longest-lag)
	if n <= 0 {
		return nil
	}
	m.sum = slices.Grow(m.sum[:0], n)[:n]
	clear(m.sum)
	for key, q := range m.queued {
		took := min(n, len(q))
		for i, v := range q[:took] {
			m.sum[i] += int32(v)
		}
		m.queued[key] = q[:copy(q, q[took:])]
	}
	m.out = slices.Grow(m.out[:0], n)[:n]
	for i, s := range m.sum {
		m.out[i] = int16(min(max(s, math.MinInt16), math.MaxInt16))
	}
	return m.out
}

// activationParams is AUDIOCLIENT_ACTIVATION_PARAMS for a process loopback.
type activationParams struct {
	kind, pid, mode uint32
}

// blobVariant is a PROPVARIANT holding a BLOB: the blob's size and
// pointer fall where each platform's alignment puts a PROPVARIANT's.
type blobVariant struct {
	vt       uint16
	reserved [3]uint16
	size     uint32
	data     unsafe.Pointer
}

// activation is the handler ActivateAudioInterfaceAsync calls once it's
// done, on a thread of Windows': a Go object on a table of callbacks,
// answering as IUnknown, IActivateAudioInterfaceCompletionHandler and
// IAgileObject. It holds what Windows reads, the device's path and the
// parameters, and the event the capture waits on, and lives until Windows
// and the capture have let it go, which a capture that stopped waiting can
// do first.
type activation struct {
	vtbl   *[4]uintptr
	refs   atomic.Int32
	done   windows.Handle
	device *uint16
	params activationParams
	blob   blobVariant
}

var (
	activationTable [4]uintptr
	activationOnce  sync.Once
	// activations holds the handlers Windows may still call, which the
	// collector can't see it holding.
	activationsMu sync.Mutex
	activations   = map[*activation]struct{}{}
)

// newActivation makes a handler for a loopback of pid's tree, holding one
// reference for its caller.
func newActivation(pid uint32) (*activation, error) {
	// Go never frees a callback, so the table is made once, as the first
	// loopback is asked for.
	activationOnce.Do(func() {
		activationTable = [4]uintptr{
			// QueryInterface's slot is Windows' memory, holding anything:
			// storing a pointer there would have the collector read it as one.
			syscall.NewCallback(func(a *activation, iid *windows.GUID, out *uintptr) uintptr {
				if *iid != iidUnknown && *iid != iidActivateCompletionHandler && *iid != iidAgileObject {
					*out = 0
					return eNoInterface
				}
				a.refs.Add(1)
				*out = uintptr(unsafe.Pointer(a))
				return 0
			}),
			syscall.NewCallback(func(a *activation) uintptr { return uintptr(uint32(a.refs.Add(1))) }),
			syscall.NewCallback(func(a *activation) uintptr { return uintptr(uint32(a.release())) }),
			syscall.NewCallback(func(a *activation, _ uintptr) uintptr {
				windows.SetEvent(a.done)
				return 0
			}),
		}
	})
	device, err := windows.UTF16PtrFromString(processLoopbackDevice)
	if err != nil {
		return nil, err
	}
	done, err := windows.CreateEvent(nil, 1, 0, nil)
	if err != nil {
		return nil, fmt.Errorf("an event: %w", err)
	}
	a := &activation{vtbl: &activationTable, done: done, device: device}
	a.refs.Store(1)
	a.params = activationParams{kind: activationProcessLoopback, pid: pid, mode: loopbackIncludeTree}
	a.blob = blobVariant{vt: vtBlob, size: uint32(unsafe.Sizeof(a.params)), data: unsafe.Pointer(&a.params)}
	activationsMu.Lock()
	activations[a] = struct{}{}
	activationsMu.Unlock()
	return a, nil
}

// release lets one reference go, and the handler with the last.
func (a *activation) release() int32 {
	n := a.refs.Add(-1)
	if n == 0 {
		windows.CloseHandle(a.done)
		activationsMu.Lock()
		delete(activations, a)
		activationsMu.Unlock()
	}
	return n
}

// wait waits for Windows to call the handler, until ctx ends.
func (a *activation) wait(ctx context.Context) error {
	until := time.Now().Add(activateWithin)
	for {
		ev, err := windows.WaitForSingleObject(a.done, 50)
		switch {
		case err != nil:
			return fmt.Errorf("wait for the app's loopback: %w", err)
		case ev == windows.WAIT_OBJECT_0:
			return nil
		case ctx.Err() != nil:
			return ctx.Err()
		case time.Now().After(until):
			return errors.New("the app's loopback never came")
		}
	}
}

// activateAppLoopback is an audio client on the loopback of pid's tree.
func activateAppLoopback(ctx context.Context, pid uint32) (*comObject, error) {
	if err := procActivateAudioInterfaceAsync.Find(); err != nil {
		return nil, err
	}
	a, err := newActivation(pid)
	if err != nil {
		return nil, err
	}
	defer a.release()
	var op *comObject
	if r, _, _ := procActivateAudioInterfaceAsync.Call(uintptr(unsafe.Pointer(a.device)), uintptr(unsafe.Pointer(&iidAudioClient)),
		uintptr(unsafe.Pointer(&a.blob)), uintptr(unsafe.Pointer(a)), uintptr(unsafe.Pointer(&op))); int32(r) < 0 {
		return nil, fmt.Errorf("ask for the app's loopback: %w", hresult(r))
	}
	defer op.release()
	if err := a.wait(ctx); err != nil {
		return nil, err
	}
	var result int32
	var client *comObject
	if err := op.call(getActivateResult, uintptr(unsafe.Pointer(&result)), uintptr(unsafe.Pointer(&client))); err != nil {
		return nil, fmt.Errorf("the app's loopback: %w", err)
	}
	if result < 0 || client == nil {
		client.release()
		return nil, fmt.Errorf("the app's loopback: %w", hresult(uint32(result)))
	}
	return client, nil
}

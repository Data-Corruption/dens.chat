package service_test

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/Data-Corruption/dens.chat/internal/app"
	"github.com/Data-Corruption/dens.chat/internal/build"
	"github.com/Data-Corruption/dens.chat/internal/control"
	"github.com/Data-Corruption/dens.chat/internal/layout"
	"github.com/Data-Corruption/dens.chat/internal/maintenance"
	"github.com/Data-Corruption/dens.chat/internal/notify"
	"github.com/Data-Corruption/dens.chat/internal/platform/host"
	"github.com/Data-Corruption/dens.chat/internal/service"
	"github.com/Data-Corruption/dens.chat/internal/ui"
)

// androidHome gives the Android app's form the files directory its shell
// names, with the key the shell wrapped in its control directory, and a
// data key where this platform's LoadHostKey finds one: on Linux, as
// systemd gives an installed service its key, standing in for the shell's
// pipe.
func androidHome(t *testing.T, key []byte) layout.Layout {
	t.Helper()
	files := filepath.Join(t.TempDir(), "files")
	t.Setenv("XDG_DATA_HOME", files)
	l, err := layout.New("dens", "main", layout.Android)
	if err != nil {
		t.Fatal(err)
	}
	for _, dir := range []string{files, filepath.Dir(l.Root), l.Root, l.Control} {
		if err := os.Mkdir(dir, 0o700); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.WriteFile(l.HostKey, []byte("wrapped by the shell"), 0o600); err != nil {
		t.Fatal(err)
	}
	setAndroidKey(t, key)
	return l
}

func setAndroidKey(t *testing.T, key []byte) {
	t.Helper()
	credentials := t.TempDir()
	if err := os.WriteFile(filepath.Join(credentials, host.HostKeyCredential), key, 0o600); err != nil {
		t.Fatal(err)
	}
	t.Setenv("CREDENTIALS_DIRECTORY", credentials)
}

func androidBuild(version string) build.BuildInfo {
	return build.BuildInfo{Name: "dens", Version: version, DefaultLogLevel: "warn"}
}

// runAndroid opens the Android app's instance as bi and runs its service
// until the returned stop, or returns why it didn't start.
func runAndroid(t *testing.T, bi build.BuildInfo, port int) (*app.App, control.Client, func(), error) {
	t.Helper()
	a := app.New(bi)
	form := layout.Android
	if err := a.Open(app.OpenOptions{Instance: "main", DevClientPort: port, Form: &form}); err != nil {
		_ = a.Close()
		return nil, control.Client{}, nil, err
	}
	pages, err := ui.New()
	if err != nil {
		t.Fatal(err)
	}
	a.UI = pages
	ctx, cancel := context.WithCancel(context.Background())
	ready := make(chan struct{})
	done := make(chan error, 1)
	go func() { done <- service.Run(ctx, a, func() { close(ready) }) }()
	select {
	case <-ready:
	case err := <-done:
		cancel()
		_ = a.Close()
		return nil, control.Client{}, nil, err
	}
	me, err := host.CurrentUser()
	if err != nil {
		t.Fatal(err)
	}
	client := control.Client{Endpoint: a.Layout.ControlEndpoint, Server: host.ControlServer{Account: me}, Timeout: 10 * time.Second}
	stopped := false
	stop := func() {
		if stopped {
			return
		}
		stopped = true
		cancel()
		if err := <-done; err != nil {
			t.Errorf("service.Run: %v", err)
		}
		if err := a.Close(); err != nil {
			t.Errorf("Close: %v", err)
		}
	}
	t.Cleanup(stop)
	return a, client, stop, nil
}

// The Android app's service starts from the key its shell hands it, greets
// the shell's stream with where the page is, and hosts no den. A key that
// isn't the data's, and data a newer version wrote, are refused.
func TestAndroidServiceStartsFromTheShellsKey(t *testing.T) {
	key := bytes.Repeat([]byte{3}, host.HostKeySize)
	l := androidHome(t, key)
	port := freePort(t)
	a, client, stop, err := runAndroid(t, androidBuild("v1.5.0"), port)
	if err != nil {
		t.Fatalf("the service didn't start: %v", err)
	}
	if a.Layout.Root != l.Root || a.Instance.ClientPort != port {
		t.Fatalf("root %s on port %d, want %s on %d", a.Layout.Root, a.Instance.ClientPort, l.Root, port)
	}

	stream, err := client.Open(control.Request{Op: control.OpShell})
	if err != nil {
		t.Fatalf("open the shell's stream: %v", err)
	}
	msg, err := stream.Recv()
	if err != nil {
		t.Fatal(err)
	}
	var hello struct{ Version, Page string }
	if err := json.Unmarshal(msg.D, &hello); err != nil || msg.T != "hello" {
		t.Fatalf("first line %s %s, %v; want hello", msg.T, msg.D, err)
	}
	if want := "http://localhost:" + strconv.Itoa(port) + "/"; hello.Version != "v1.5.0" || hello.Page != want {
		t.Fatalf("hello %+v, want v1.5.0 and %s", hello, want)
	}
	if err := stream.Send(control.MessagePing, nil); err != nil {
		t.Fatal(err)
	}
	_ = stream.Close()

	if err := a.Hosting.Set(context.Background(), true); !errors.Is(err, app.ErrCantHost) {
		t.Fatalf("turning hosting on = %v, want refused", err)
	}
	// The start publishes ready once it has its key, just after it answers.
	var state maintenance.State
	for range 100 {
		if state, err = maintenance.ReadState(l.State); err == nil && state.Phase == maintenance.PhaseReady {
			break
		}
		time.Sleep(20 * time.Millisecond)
	}
	if err != nil || state.Phase != maintenance.PhaseReady || state.Version != "v1.5.0" {
		t.Fatalf("lifecycle state %+v, %v; want ready at v1.5.0", state, err)
	}
	stop()

	setAndroidKey(t, bytes.Repeat([]byte{4}, host.HostKeySize))
	if _, _, _, err := runAndroid(t, androidBuild("v1.5.0"), port); err == nil || !strings.Contains(err.Error(), "another installation") {
		t.Fatalf("a start with another key = %v, want refused", err)
	}
	setAndroidKey(t, key)
	_, _, _, err = runAndroid(t, androidBuild("v1.4.0"), port)
	if rolled := (*maintenance.RolledBackError)(nil); !errors.As(err, &rolled) {
		t.Fatalf("an older build over newer data = %v, want refused", err)
	}
}

// next is the next line on a stream but a ping.
func next(t *testing.T, s *control.Stream) control.Message {
	t.Helper()
	for {
		msg, err := s.Recv()
		if err != nil {
			t.Fatal(err)
		}
		if msg.T != control.MessagePing {
			return msg
		}
	}
}

// The shell's stream carries the notifications the shell posts:
// whether the member turned any on, each one to post and each to take
// back, and the shell's word on the app being in front and on Android
// letting it post them.
func TestTheShellPostsNotifications(t *testing.T) {
	androidHome(t, bytes.Repeat([]byte{3}, host.HostKeySize))
	a, client, _, err := runAndroid(t, androidBuild("v1.5.0"), freePort(t))
	if err != nil {
		t.Fatalf("the service didn't start: %v", err)
	}
	stream, err := client.Open(control.Request{Op: control.OpShell})
	if err != nil {
		t.Fatal(err)
	}
	defer stream.Close()
	if msg := next(t, stream); msg.T != "hello" {
		t.Fatalf("first line %s, want hello", msg.T)
	}
	if msg := next(t, stream); msg.T != "notifying" || string(msg.D) != `{"on":false}` {
		t.Fatalf("second line %s %s, want notifying off", msg.T, msg.D)
	}
	if err := stream.Send("notifies", map[string]bool{"on": true}); err != nil {
		t.Fatal(err)
	}
	// A channel at All messages asks, as a kind turned on does.
	for _, level := range []notify.Level{notify.LevelAll, notify.LevelMentions} {
		if err := a.Notify.SetLevel("d1", "5", level); err != nil {
			t.Fatal(err)
		}
		if msg, want := next(t, stream), fmt.Sprintf(`{"on":%v}`, level == notify.LevelAll); msg.T != "notifying" || string(msg.D) != want {
			t.Fatalf("with a channel at %s: %s %s, want %s", level, msg.T, msg.D, want)
		}
	}
	if err := a.Notify.SetKinds(notify.Kinds{DMs: new(true)}); err != nil {
		t.Fatal(err)
	}
	if msg := next(t, stream); msg.T != "notifying" || string(msg.D) != `{"on":true}` {
		t.Fatalf("after DMs turned on: %s %s, want notifying on", msg.T, msg.D)
	}
	for range 100 {
		if st := a.Notify.Status(); st.Shell != nil && st.Shell.Allowed {
			break
		}
		time.Sleep(20 * time.Millisecond)
	}
	if st := a.Notify.Status(); st.Shell == nil || !st.Shell.Allowed {
		t.Fatalf("the status says %+v of the shell, which said Android lets it post", st.Shell)
	}

	// With the app behind, a DM posts through the shell.
	if err := stream.Send("front", map[string]bool{"on": false}); err != nil {
		t.Fatal(err)
	}
	a.Notify.Message(notify.Message{Den: "d1", DenName: "Den", Channel: "7", DM: true, ID: "10", Author: "Alice", Text: "hi"})
	msg := next(t, stream)
	var n notify.Notification
	if err := json.Unmarshal(msg.D, &n); err != nil || msg.T != "notify" || n.Key != "d1/7" || n.Title != "Alice" || n.Text != "hi" || n.Path != "/den/d1/7#message=10" {
		t.Fatalf("got %s %s, want the DM's notification", msg.T, msg.D)
	}
	a.Notify.Cleared("d1", "7", "10")
	if msg := next(t, stream); msg.T != "unnotify" || string(msg.D) != `{"keys":["d1/7"]}` {
		t.Fatalf("after the DM was read: %s %s, want it taken back", msg.T, msg.D)
	}
}

// The phone's name and its model, which the shell gives Dens, name its
// device on the dens it joins, where its hostname would say only
// localhost, until the member gives it a name.
func TestThePhonesNameAndModelAreItsDevicesLabel(t *testing.T) {
	androidHome(t, bytes.Repeat([]byte{3}, host.HostKeySize))
	t.Setenv(app.DeviceNameEnv, "Galaxy S24 Ultra")
	t.Setenv(app.DeviceModelEnv, "SM-S928U1")
	a, _, _, err := runAndroid(t, androidBuild("v1.6.0"), freePort(t))
	if err != nil {
		t.Fatalf("the service didn't start: %v", err)
	}
	if a.Dens.Label() != "Galaxy S24 Ultra (SM-S928U1)" {
		t.Fatalf("the device's label is %q, want the phone's name and model", a.Dens.Label())
	}
	// A name the member gives takes the phone's, its model kept.
	if err := a.SetDeviceName("Matt's phone"); err != nil || a.Dens.Label() != "Matt's phone (SM-S928U1)" {
		t.Fatalf("named, the device's label is %q, %v", a.Dens.Label(), err)
	}
}

// The shell paints its bars with the page's background, which the page
// says over its stream as its theme changes, and the shell hears over its
// own: at each change, in the order the page said them, and as it
// connects, where the page has said one. A color that isn't one goes
// nowhere.
func TestTheShellPaintsTheBarsWithThePagesTheme(t *testing.T) {
	androidHome(t, bytes.Repeat([]byte{3}, host.HostKeySize))
	a, client, _, err := runAndroid(t, androidBuild("v1.6.0"), freePort(t))
	if err != nil {
		t.Fatalf("the service didn't start: %v", err)
	}
	page := pairOnly(t, a, client).stream()
	page.next("dens")
	shell := func() *control.Stream {
		s, err := client.Open(control.Request{Op: control.OpShell})
		if err != nil {
			t.Fatal(err)
		}
		for _, want := range []string{"hello", "notifying"} {
			if msg := next(t, s); msg.T != want {
				t.Fatalf("got %s, want %s", msg.T, want)
			}
		}
		return s
	}
	bars := func(s *control.Stream, want string) {
		t.Helper()
		if msg := next(t, s); msg.T != "bars" || string(msg.D) != `{"color":"`+want+`"}` {
			t.Fatalf("got %s %s, want bars %s", msg.T, msg.D, want)
		}
	}

	first := shell()
	page.send("bars", map[string]string{"color": "#1D232A"})
	bars(first, "#1d232a")
	_ = first.Close()

	again := shell()
	defer again.Close()
	bars(again, "#1d232a")
	for _, color := range []string{"#FFFFFF", "#ffffff", "red", "#fff", "#12345g", "", "#00FF7F"} {
		page.send("bars", map[string]string{"color": color})
	}
	bars(again, "#ffffff")
	bars(again, "#00ff7f")
	if err := a.SetBars("blue"); !errors.Is(err, app.ErrBarsColor) {
		t.Fatalf("a color that isn't one: %v", err)
	}
	if err := a.SetBars("#123456"); err != nil {
		t.Fatal(err)
	}
	bars(again, "#123456")
}

// Relay on the phone: the member turning Keybind relay on has the
// shell told Relay wants the network, which it asks Android for, and the
// shell's word on that reaches the settings' list of devices: refused, it
// says so. A shell that connects again hears it at once.
func TestTheShellAsksForTheLocalNetwork(t *testing.T) {
	androidHome(t, bytes.Repeat([]byte{3}, host.HostKeySize))
	a, client, _, err := runAndroid(t, androidBuild("v1.12.0"), freePort(t))
	if err != nil {
		t.Fatalf("the service didn't start: %v", err)
	}
	b := pairOnly(t, a, client)
	shell := func() *control.Stream {
		s, err := client.Open(control.Request{Op: control.OpShell})
		if err != nil {
			t.Fatal(err)
		}
		for _, want := range []string{"hello", "notifying"} {
			if msg := next(t, s); msg.T != want {
				t.Fatalf("got %s, want %s", msg.T, want)
			}
		}
		return s
	}
	relayed := func(s *control.Stream, want string) {
		t.Helper()
		if msg := next(t, s); msg.T != "relay" || string(msg.D) != want {
			t.Fatalf("got %s %s, want relay %s", msg.T, msg.D, want)
		}
	}
	get := func(path string) (v map[string]any) {
		t.Helper()
		_, body := b.do("GET", path, nil)
		if err := json.Unmarshal(body, &v); err != nil {
			t.Fatal(err)
		}
		return v
	}
	refused := func() any { return get("/api/relay/devices")["refused"] }
	if r := get("/api/settings")["relay"].(map[string]any); fmt.Sprint(r["can"]) != "[keys]" || refused() != false {
		t.Fatalf("the phone's Relay settings: %v, refused %v", r, refused())
	}

	first := shell()
	b.expect(http.StatusOK, "turn Keybind relay on", "POST", "/api/settings", map[string]bool{"relayKeys": true})
	relayed(first, `{"on":true,"listening":false}`)
	if err := first.Send("local", map[string]bool{"on": false, "refused": true}); err != nil {
		t.Fatal(err)
	}
	for range 100 {
		if refused() == true {
			break
		}
		time.Sleep(20 * time.Millisecond)
	}
	if refused() != true {
		t.Fatal("the settings don't say the member refused it")
	}
	_ = first.Close()

	again := shell()
	defer again.Close()
	relayed(again, `{"on":true,"listening":false}`)
	if err := again.Send("local", map[string]bool{"on": true}); err != nil {
		t.Fatal(err)
	}
	for range 100 {
		if refused() == false {
			break
		}
		time.Sleep(20 * time.Millisecond)
	}
	if refused() != false {
		t.Fatal("the settings still say the member refused it, once allowed")
	}
}

// With no local password set, what a borrowed phone mustn't do takes the
// phone's screen lock, which the shell asks Android for: each ask names its
// act and is answered once, by its ID. Setting a password takes it too, and
// from then on the password is asked for in its place.
func TestTheScreenLockStandsInForAPassword(t *testing.T) {
	androidHome(t, bytes.Repeat([]byte{3}, host.HostKeySize))
	a, client, _, err := runAndroid(t, androidBuild("v1.24.0"), freePort(t))
	if err != nil {
		t.Fatalf("the service didn't start: %v", err)
	}
	b := pairOnly(t, a, client)
	status := func() string { return b.expect(http.StatusOK, "the status", "GET", "/api/status", nil) }
	if s := status(); !strings.Contains(s, `"passwordSet":false`) || !strings.Contains(s, `"screenLock":true`) {
		t.Fatalf("a new phone's status: %s", s)
	}
	const show, approve = "/api/dens/d1/seal/show", "/api/dens/d1/requests/r1/approve"
	if code, body := b.do("POST", show, map[string]string{}); code != http.StatusServiceUnavailable {
		t.Fatalf("with no shell to ask: %d %s", code, body)
	}

	shell, err := client.Open(control.Request{Op: control.OpShell})
	if err != nil {
		t.Fatal(err)
	}
	defer shell.Close()
	for _, want := range []string{"hello", "notifying"} {
		if msg := next(t, shell); msg.T != want {
			t.Fatalf("got %s, want %s", msg.T, want)
		}
	}
	type ask struct{ ID, Act string }
	type result struct {
		code int
		body string
	}
	// during makes a request, and gives the ask it put to the shell.
	during := func(path string, body any) (ask, chan result) {
		t.Helper()
		done := make(chan result, 1)
		go func() {
			code, body := b.do("POST", path, body)
			done <- result{code, string(body)}
		}()
		msg := next(t, shell)
		var q ask
		if err := json.Unmarshal(msg.D, &q); err != nil || msg.T != "confirm" || q.ID == "" {
			t.Fatalf("%s: got %s %s, want an ask", path, msg.T, msg.D)
		}
		return q, done
	}
	answer := func(id, answer string) {
		t.Helper()
		if err := shell.Send("confirmed", map[string]string{"id": id, "answer": answer}); err != nil {
			t.Fatal(err)
		}
	}

	// A den this phone isn't in is only looked for once it's confirmed.
	// The limiter takes three asks at once, then one every two seconds.
	for i, c := range []struct {
		path, act, answer string
		code              int
	}{
		{show, "show_key", "yes", http.StatusNotFound},
		{"/api/dens/d1/link", "add_device", "yes", http.StatusNotFound},
		{"/api/carries/c1", "add_device", "yes", http.StatusNotFound},
		{approve, "add_device", "yes", http.StatusNotFound},
		{"/api/dens/d1/seal/start-over", "show_key", "yes", http.StatusNotFound},
		{"/api/dens/d1/start-over/finish", "show_key", "yes", http.StatusNotFound},
		{"/api/dens/start-over", "show_key", "no", http.StatusForbidden},
	} {
		if i >= 3 {
			time.Sleep(2 * time.Second)
		}
		q, done := during(c.path, map[string]string{})
		if q.Act != c.act {
			t.Errorf("%s asks for %s, want %s", c.path, q.Act, c.act)
		}
		// An answer to another ask, as one that came late, does nothing.
		answer("another", "yes")
		select {
		case r := <-done:
			t.Fatalf("%s: another ask's answer ended it: %d %s", c.path, r.code, r.body)
		case <-time.After(50 * time.Millisecond):
		}
		answer(q.ID, c.answer)
		if r := <-done; r.code != c.code {
			t.Errorf("%s answered %s: %d %s, want %d", c.path, c.answer, r.code, r.body, c.code)
		}
		// Nor does the same answer again, to the next.
		answer(q.ID, "yes")
	}

	// A backup needs a password, which the control endpoint doesn't set.
	time.Sleep(2 * time.Second)
	if code, body := b.do("POST", "/api/backup", map[string]string{}); code != http.StatusConflict {
		t.Errorf("a backup with no password: %d %s", code, body)
	}
	if err := client.Call(control.Request{Op: control.OpPassword, NewPassword: localPassword}, nil); err == nil || !strings.Contains(err.Error(), "settings") {
		t.Errorf("a first password over the control endpoint = %v, want refused", err)
	}
	time.Sleep(2 * time.Second)
	q, done := during("/api/password", map[string]string{"password": localPassword})
	if q.Act != "set_password" {
		t.Errorf("the first password asks for %s", q.Act)
	}
	answer(q.ID, "no")
	if r := <-done; r.code != http.StatusForbidden || !strings.Contains(status(), `"passwordSet":false`) {
		t.Fatalf("a first password with no screen lock entered: %d %s, then %s", r.code, r.body, status())
	}
	time.Sleep(2 * time.Second)
	q, done = during("/api/password", map[string]string{"password": localPassword})
	answer(q.ID, "yes")
	if r := <-done; r.code != http.StatusOK {
		t.Fatalf("a first password: %d %s", r.code, r.body)
	}
	if s := status(); !strings.Contains(s, `"passwordSet":true`) || strings.Contains(s, "screenLock") {
		t.Fatalf("the status with a password set: %s", s)
	}
	time.Sleep(4 * time.Second)
	if code, body := b.do("POST", show, map[string]string{}); code != http.StatusForbidden || !strings.Contains(string(body), "wrong password") {
		t.Errorf("a key with a password set and none given: %d %s", code, body)
	}
	if code, body := b.do("POST", show, map[string]string{"password": localPassword}); code != http.StatusNotFound {
		t.Errorf("a key by the password: %d %s", code, body)
	}
	// Where a password stands in for the screen lock, approving by digits
	// asks for neither, as on a computer.
	if code, body := b.do("POST", approve, map[string]string{"digits": "1234 5678 9012 3456"}); code != http.StatusNotFound {
		t.Errorf("approving by digits with a password set: %d %s", code, body)
	}
	if code, body := b.do("POST", "/api/password", map[string]string{"password": "another password"}); code != http.StatusConflict {
		t.Errorf("a first password over one set: %d %s", code, body)
	}
}

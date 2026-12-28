package service

import (
	"context"
	"encoding/json"

	"github.com/Data-Corruption/dens.chat/internal/app"
	"github.com/Data-Corruption/dens.chat/internal/control"
	"github.com/Data-Corruption/dens.chat/internal/notify"
	"github.com/Data-Corruption/dens.chat/internal/platform/http/guard"
	"github.com/Data-Corruption/dens.chat/internal/relay"
	"github.com/Data-Corruption/dens.chat/internal/types"
)

// The stream between the Android app's shell and the service. The
// shell opens it once the service answers, and again whenever it closes,
// as when the shell starts the service again. Lines on it, besides pings:
// the service sends hello first, saying what the shell needs to show the
// page, then notify for a notification to post, which replaces
// its channel's, unnotify for those to take back, and notifying, whether
// the member has any turned on, which the shell asks Android to let it
// post. It sends update, a newer release's APK the updater
// checked, which the shell posts is ready, and install, the member asking
// the page to install it, which the shell hands to Android's installer.
// It sends bars, the page's background, which the shell paints
// its status and navigation bars with, as the stream opens, where the page
// has said one, and as it changes. It sends relay, what Relay
// wants of Android: on, for which the shell asks the member to let the app
// reach its network, and listening, for which it plays as media with Wi-Fi
// kept awake and the page held as shown. It sends confirm, for which the
// shell asks Android for the phone's screen lock, saying what for, and
// unconfirm, which takes that prompt back; the shell answers each confirm
// once, by its ID, with confirmed. The shell sends front as the app
// comes in front and leaves it, notifies, whether Android lets it post
// notifications, and local, whether Android lets it reach its
// network and whether the member refused that, as the stream opens and as
// each changes.
const (
	msgShellHello     = "hello"
	msgShellNotify    = "notify"
	msgShellUnnotify  = "unnotify"
	msgShellNotifying = "notifying"
	msgShellUpdate    = "update"
	msgShellInstall   = "install"
	msgShellBars      = "bars"
	msgShellRelay     = "relay"
	msgShellConfirm   = "confirm"
	msgShellUnconfirm = "unconfirm"
	msgShellConfirmed = "confirmed"
	msgShellFront     = "front"
	msgShellNotifies  = "notifies"
	msgShellLocal     = "local"
)

// shellHello is the service's first line on the stream: its version, and
// the page's address, whose port the instance config holds.
type shellHello struct {
	Version string `json:"version"`
	Page    string `json:"page"`
}

// shellSwitch is a line that turns something on or off.
type shellSwitch struct {
	On bool `json:"on"`
}

// shellBars is the color the shell paints its bars with, as #rrggbb.
type shellBars struct {
	Color string `json:"color"`
}

// shellUnnotify names the notifications to take back, by their keys.
type shellUnnotify struct {
	Keys []string `json:"keys"`
}

// shellLocal is whether Android lets the app reach its network, and
// whether the member refused when asked.
type shellLocal struct {
	On      bool `json:"on"`
	Refused bool `json:"refused"`
}

// shellConfirm asks for the screen lock: the ask's ID, and the act it's
// for. Taken back, it names the ID alone.
type shellConfirm struct {
	ID  string  `json:"id"`
	Act app.Act `json:"act,omitempty"`
}

// shellConfirmed is the shell's answer to the ask ID.
type shellConfirmed struct {
	ID     string `json:"id"`
	Answer string `json:"answer"`
}

// shellPlace is the shell, as a place notifications show.
type shellPlace struct{ s *control.Stream }

func (p shellPlace) Show(n notify.Notification) bool { return p.s.Send(msgShellNotify, n) == nil }

func (p shellPlace) Withdraw(keys []string) {
	_ = p.s.Send(msgShellUnnotify, shellUnnotify{Keys: keys})
}

func (p shellPlace) Settings(s types.Notifications) {
	_ = p.s.Send(msgShellNotifying, shellSwitch{On: s.DMs || s.Mentions || s.AllMessages()})
}

// The shell, as the updater tells it of an update.
func (p shellPlace) UpdateReady(u app.UpdateReady)   { _ = p.s.Send(msgShellUpdate, u) }
func (p shellPlace) InstallUpdate(u app.UpdateReady) { _ = p.s.Send(msgShellInstall, u) }

// The shell, as it paints its bars with the page's background.
func (p shellPlace) Bars(color string) { _ = p.s.Send(msgShellBars, shellBars{Color: color}) }

// The shell, as it hears what Relay wants of Android.
func (p shellPlace) Relay(w relay.Wants) { _ = p.s.Send(msgShellRelay, w) }

// The shell, as it's asked for the phone's screen lock.
func (p shellPlace) Confirm(id string, act app.Act) error {
	return p.s.Send(msgShellConfirm, shellConfirm{ID: id, Act: act})
}

func (p shellPlace) Unconfirm(id string) { _ = p.s.Send(msgShellUnconfirm, shellConfirm{ID: id}) }

// shellStream serves the shell's stream until either side closes it, or
// the service stops.
func shellStream(a *app.App) func(ctx context.Context, s *control.Stream) error {
	return func(ctx context.Context, s *control.Stream) error {
		ctx, cancel := context.WithCancel(ctx)
		defer cancel()
		context.AfterFunc(ctx, func() { _ = s.Close() })
		hello := shellHello{Version: a.BuildInfo().Version, Page: guard.PageOrigin(a.Instance.ClientPort) + "/"}
		if err := s.Send(msgShellHello, hello); err != nil {
			return err
		}
		a.Log.Info("The app's shell connected")
		place := shellPlace{s}
		a.Notify.SetShell(place)
		defer a.Notify.DropShell(place)
		a.SetUpdateShell(place)
		defer a.DropUpdateShell(place)
		a.SetBarsShell(place)
		defer a.DropBarsShell(place)
		a.SetRelayShell(place)
		defer a.DropRelayShell(place)
		a.SetConfirmShell(place)
		defer a.DropConfirmShell(place)
		go s.KeepAlive(ctx)
		for {
			// A newer shell's lines this service doesn't know, it ignores.
			msg, err := s.Recv()
			if err != nil {
				a.Log.Info("The app's shell disconnected")
				return err
			}
			var on shellSwitch
			switch msg.T {
			case msgShellFront:
				if json.Unmarshal(msg.D, &on) == nil {
					a.Notify.SetFront(on.On)
				}
			case msgShellNotifies:
				if json.Unmarshal(msg.D, &on) == nil {
					a.Notify.SetAllowed(on.On)
				}
			case msgShellLocal:
				var local shellLocal
				if json.Unmarshal(msg.D, &local) == nil {
					a.Relay.SetLocal(local.On, local.Refused)
				}
			case msgShellConfirmed:
				var c shellConfirmed
				if json.Unmarshal(msg.D, &c) == nil {
					a.ScreenLockAnswered(place, c.ID, c.Answer)
				}
			}
		}
	}
}

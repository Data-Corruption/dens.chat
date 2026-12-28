// Package app composes the service process: it checks the installation,
// takes the lifecycle lease, and opens the logs, the vault and the database
// that the service's components share. CLI commands other than the service
// never open an instance's storage; they talk to the service over the
// control endpoint or, elevated, run a maintenance transaction.
package app

import (
	"cmp"
	"context"
	"database/sql"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/Data-Corruption/dens.chat/internal/build"
	"github.com/Data-Corruption/dens.chat/internal/cache"
	"github.com/Data-Corruption/dens.chat/internal/den"
	"github.com/Data-Corruption/dens.chat/internal/denclient"
	"github.com/Data-Corruption/dens.chat/internal/denproto"
	"github.com/Data-Corruption/dens.chat/internal/instance"
	"github.com/Data-Corruption/dens.chat/internal/layout"
	"github.com/Data-Corruption/dens.chat/internal/maintenance"
	"github.com/Data-Corruption/dens.chat/internal/media/ffmpeg"
	"github.com/Data-Corruption/dens.chat/internal/notify"
	"github.com/Data-Corruption/dens.chat/internal/pairing"
	"github.com/Data-Corruption/dens.chat/internal/platform/database"
	"github.com/Data-Corruption/dens.chat/internal/platform/database/clientsessions"
	"github.com/Data-Corruption/dens.chat/internal/platform/database/config"
	"github.com/Data-Corruption/dens.chat/internal/platform/database/sounds"
	"github.com/Data-Corruption/dens.chat/internal/platform/database/vaultstore"
	"github.com/Data-Corruption/dens.chat/internal/platform/host"
	"github.com/Data-Corruption/dens.chat/internal/platform/http/guard"
	"github.com/Data-Corruption/dens.chat/internal/platform/release"
	"github.com/Data-Corruption/dens.chat/internal/relay"
	"github.com/Data-Corruption/dens.chat/internal/shortcuts"
	"github.com/Data-Corruption/dens.chat/internal/types"
	"github.com/Data-Corruption/dens.chat/internal/ui"
	"github.com/Data-Corruption/dens.chat/internal/vault"
	"github.com/Data-Corruption/dens.chat/pkg/xlog"

	"golang.org/x/time/rate"
)

type CleanupFunc func() error

// App is the service's composition root.
type App struct {
	Log      *xlog.Logger
	DB       *sql.DB
	Layout   layout.Layout
	Instance instance.Config
	Vault    *vault.Vault
	UI       *ui.UI
	Pairing  *pairing.Store
	Lease    *maintenance.Lease
	// Den is the den this instance holds, created or not, which it serves
	// while hosting is on.
	Den *den.Den
	// Hosting is the switch that serves it, which the service runs.
	Hosting Hosting
	// Flatpak is what the Flatpak's service does in the member's session;
	// nil in the other forms.
	Flatpak Flatpak
	// RememberingChanged, if set, is told when the Flatpak's remembered
	// copy of its key comes or goes.
	RememberingChanged func()
	// Dens keeps the dens this instance has joined connected.
	Dens *denclient.Manager
	// Shortcuts carries the voice keys from the desktop user's helper to
	// the pages, and the notifications it shows to the helper.
	Shortcuts *shortcuts.Hub
	// Notify decides what notifies the member, and where it shows.
	Notify *notify.Hub
	// Relay links this install with the member's others on its network,
	// and carries the voice keys of one to the call another holds.
	Relay *relay.Relay
	// Cache is the client's cache of other dens' files.
	Cache *cache.Store
	// Media runs the media module's jobs, the den's and the client's, one
	// at a time.
	Media *ffmpeg.Runner

	ReleaseSource release.ReleaseSource
	UserAgent     string

	buildInfo build.BuildInfo

	// cleanupMu guards cleanup, to which an unlock adds as the service
	// runs.
	cleanupMu   sync.Mutex
	cleanup     []CleanupFunc
	cleanupOnce sync.Once
	closeErr    error

	// snapshotKept is the snapshot this start kept of an older version's
	// data, for the log.
	snapshotKept string
	// keys is the Flatpak's locked start and its remembered key.
	keys keyState
	// RetrieveSecret asks the member's keyring for the app's secret, as
	// host.RetrieveSecret does; tests answer for it.
	RetrieveSecret func(ctx context.Context, wait time.Duration) ([]byte, error)

	updateCheckMu sync.Mutex
	// apk is the Android app's updater's.
	apk apkUpdate
	// bars is the page's background, for the shell's bars.
	bars barsState
	// relayShell is what Relay asks of Android, for the shell.
	relayShell relayShellState
	// confirm is the ask for the phone's screen lock, for the shell.
	confirm confirmState
	// Argon2id makes each password check expensive; the limiter keeps a
	// local caller from turning that into a denial of service.
	passwordMu      sync.Mutex
	passwordLimiter *rate.Limiter
}

// Hosting turns serving the den on and off from the settings.
type Hosting interface {
	// State says whether hosting is on, and whether the den serves.
	State() HostingState
	// Set turns hosting on or off. Turning it on binds the den's ports,
	// and fails, changing nothing, while another program holds one.
	Set(ctx context.Context, on bool) error
	// WhileOff runs f with hosting held off: turning it on waits for f,
	// which doesn't run while hosting is on, failing with ErrHostingOn.
	WhileOff(f func() error) error
}

// ErrHostingOn is a den's export or removal while hosting is on.
var ErrHostingOn = errors.New("hosting is on")

// HostingState is hosting as the page shows it. Serving is whether the
// den listens now; while hosting is on and it doesn't, Problem says why.
type HostingState struct {
	On      bool
	Serving bool
	Problem string
}

// PortError is hosting that can't bind one of the den's ports, as one
// another program holds, or one the system keeps for itself. It names the
// port and the installer flag that moves it.
type PortError struct {
	Port    int
	Network string // tcp or udp
	// Flag and Parameter set the port in dens install and install.ps1.
	Flag, Parameter string
	Err             error
}

func (e *PortError) Error() string {
	return fmt.Sprintf("Hosting can't listen on port %d (%s): another program holds it, or the system keeps it. "+
		"Free it, or move the den to another port by running the installer again with %s, or %s on Windows.",
		e.Port, strings.ToUpper(e.Network), e.Flag, e.Parameter)
}

func (e *PortError) Unwrap() error { return e.Err }

// DeviceNameEnv and DeviceModelEnv are where the Android app's shell gives
// Dens the phone's name, as its owner knows it from Android's settings,
// and its model, Build.MODEL, which dens list the phone by among the
// member's devices, where its hostname would say only localhost.
const (
	DeviceNameEnv  = "DENS_DEVICE_NAME"
	DeviceModelEnv = "DENS_DEVICE_MODEL"
)

// devRecordEvery is how often a development instance writes a member's
// record of the identities they kept, where an installed one writes it
// every hour.
const devRecordEvery = 20 * time.Second

// ErrCantHost is turning hosting on in a form that hosts no den.
var ErrCantHost = errors.New("hosting a den needs Dens installed on Linux or Windows, where it keeps running when nobody is signed in")

// ErrNoPassword reports that no local password has been set yet.
var ErrNoPassword = errors.New("no local password is set yet")

// ErrTooManyAttempts reports password checks arriving faster than allowed.
var ErrTooManyAttempts = errors.New("too many password attempts; wait a moment and try again")

func New(buildInfo build.BuildInfo) *App {
	return &App{
		buildInfo:       buildInfo,
		Pairing:         pairing.New(),
		passwordLimiter: rate.NewLimiter(rate.Every(2*time.Second), 3),
		RetrieveSecret:  host.RetrieveSecret,
	}
}

func (a *App) BuildInfo() build.BuildInfo { return a.buildInfo }

// FormOf is the form a process of this build runs in: on Android,
// Android, a development build's too, since the app's shell runs either;
// elsewhere a development build's is Development; the release binary
// in Dens's Flatpak sandbox the Flatpak, so it runs as it is; and every
// other Installed.
func FormOf(bi build.BuildInfo) layout.Form {
	switch {
	case runtime.GOOS == "android":
		return layout.Android
	case bi.DevMode:
		return layout.Development
	case inFlatpak():
		return layout.Flatpak
	}
	return layout.Installed
}

// OpenOptions select the instance and a development instance's defaults.
type OpenOptions struct {
	Instance string
	// LogLevel overrides the configured level for this run.
	LogLevel string
	// DevClientPort is the client port of a new development instance.
	DevClientPort int
	// DevDenPort, when set, gives a development instance's den that port
	// and turns its hosting on. Installed instances get their ports from
	// the installer, and hosting from the settings.
	DevDenPort int
	// DevMediaPorts, where set, are the UDP and TCP ports of a development
	// instance's calls, so two can host dens on one machine.
	DevMediaPorts [2]int
	// Form, where set, is the form to open as in place of the one FormOf
	// finds: tests run the Flatpak's service outside its sandbox.
	Form *layout.Form
	// Waiting runs once where the Flatpak's start finds another service
	// holding its instance, before it waits for that one to stop: it
	// tells that service it's there.
	Waiting func()
}

// Open prepares the service. Every failure wraps host.ErrRefused: a service
// that can't open its installation must not be restarted in a loop.
func (a *App) Open(opts OpenOptions) error {
	if err := a.open(opts); err != nil {
		if errors.Is(err, host.ErrRefused) {
			return err
		}
		return fmt.Errorf("%w: %w", host.ErrRefused, err)
	}
	return nil
}

func (a *App) open(opts OpenOptions) error {
	bi := a.buildInfo
	if bi.Version == "" {
		return errors.New("this build has no version")
	}
	form := FormOf(bi)
	if opts.Form != nil {
		form = *opts.Form
	}
	l, err := layout.New(bi.Name, opts.Instance, form)
	if err != nil {
		return err
	}
	a.Layout = l
	var lease *maintenance.Lease
	if l.Form.Session() {
		if err := a.prepareSession(opts); err != nil {
			return fmt.Errorf("prepare the %s instance: %w", l.Form, err)
		}
		lease, err = maintenance.AcquireSessionLease(l, bi.Version, a.sessionOptions(opts))
		err = a.explainRollback(err)
	} else {
		lease, err = maintenance.AcquireServiceLease(l, bi.Version)
	}
	if err != nil {
		return err
	}
	a.Lease = lease
	a.AddCleanup(lease.Close)
	if err := l.CheckControl(l.ServiceControlFiles()...); err != nil {
		return err
	}
	if err := l.CheckData(); err != nil {
		return err
	}
	if err := l.EnsureData(); err != nil {
		return err
	}

	a.Log, err = xlog.New(l.Logs, "debug")
	if err != nil {
		return fmt.Errorf("open logs: %w", err)
	}
	a.Log.Infof("Starting %s %s, instance %s (%s, mode %d)", bi.Name, bi.Version, l.Instance, l.Form, lease.Mode)
	if a.snapshotKept != "" {
		a.Log.Infof("Kept a snapshot of the data from %s, before updating it, in %s", lease.State.Version, a.snapshotKept)
	}
	// tmp holds files only while the service works on them: uploads
	// arriving, files being prepared for sending, a backup's snapshot. So
	// whatever a crash left there goes before anything uses it.
	if err := emptyDir(l.Temp); err != nil {
		return fmt.Errorf("empty %s: %w", l.Temp, err)
	}

	a.Instance, err = instance.Read(l.InstanceConfig)
	if err != nil {
		return err
	}
	if a.Instance.Name != l.Instance {
		return fmt.Errorf("instance config names %q, not %q", a.Instance.Name, l.Instance)
	}

	// The Flatpak finds its key in what the database holds, so it opens
	// that first; the others' come from the host.
	var key []byte
	if l.Form != layout.Flatpak {
		if key, err = a.loadKey(); err != nil {
			return err
		}
		defer clear(key)
	}

	policy := database.RequireCurrentSchema
	if lease.Mode == maintenance.StartMigrate {
		policy = database.ApplyPendingMigrations
	}
	a.DB, err = database.New(l.DB, a.Log, bi, policy)
	if err != nil {
		return fmt.Errorf("open database: %w", err)
	}
	a.AddCleanup(func() error {
		_, stateErr := config.Update(a.DB, func(cfg *types.Configuration) error {
			cfg.LastShutdownVersion = bi.Version
			return nil
		})
		return errors.Join(stateErr, a.DB.Close())
	})
	if l.Form == layout.Flatpak {
		if key, err = a.flatpakStartKey(); err != nil {
			return err
		}
		defer clear(key)
	}
	if lease.State.Phase == maintenance.PhaseRestoring {
		// Pairing belongs to a machine's browsers, not to the data: a
		// restored backup starts with none paired.
		if err := clientsessions.DeleteAll(context.Background(), a.DB); err != nil {
			return err
		}
		a.Log.Info("Cleared the browser sessions of the restored backup")
	}

	exe, err := os.Executable()
	if err != nil {
		return fmt.Errorf("find this binary: %w", err)
	}
	a.Media = ffmpeg.NewRunner([]string{exe, ffmpeg.WorkerCommand}, host.StartLowPriority,
		func(s string) { a.Log.Debugf("Media module: %s", s) })

	cfg, err := a.prepareHosting(lease.State.Phase, opts.DevDenPort != 0)
	if err != nil {
		return err
	}
	level := cfg.LogLevel
	if opts.LogLevel != "" {
		level = opts.LogLevel
	}
	if l.Form == layout.Development {
		level = "debug"
	}
	if err := a.Log.SetLevel(level); err != nil {
		return err
	}
	a.UserAgent = bi.UserAgent()
	a.ReleaseSource = &release.GenericReleaseSource{UserAgent: a.UserAgent}

	a.keys.unlocked = make(chan struct{})
	if key == nil {
		a.keys.locked = true
		a.Log.Info("Starting locked: the local password opens Dens")
		return nil
	}
	if err := a.unlock(key); err != nil {
		return err
	}
	close(a.keys.unlocked)
	return nil
}

// unlock finishes opening the app with its data key: the vault, and what
// needs it, the den, the dens this instance joined, the voice keys' hub and
// the cache. The Flatpak, which starts locked, does it once the member's
// local password or its remembered copy opens the key.
func (a *App) unlock(key []byte) error {
	l, mode, phase := a.Layout, a.Lease.Mode, a.Lease.State.Phase
	v, err := vault.New(key)
	if err != nil {
		return fmt.Errorf("hold data key: %w", err)
	}
	if err := a.checkVault(v, mode); err != nil {
		v.Close()
		return err
	}
	a.Vault = v
	a.AddCleanup(func() error { a.Vault.Close(); return nil })

	// Any instance may host, so each opens its den, which before it's
	// created is one row's read; the service serves it while hosting is on.
	storage := den.Storage{Dir: l.Uploads, Temp: l.Temp, Media: a.Media}
	if a.Den, err = den.Open(context.Background(), a.DB, a.Vault, a.Log, storage); err != nil {
		return err
	}
	a.AddCleanup(func() error { a.Den.Close(); return nil })
	if phase == maintenance.PhaseRestoring {
		// A backup lacks what came after it, which members' clients may
		// hold, so their caches of this den go, and its counters move
		// on, so nothing new takes the ID of what it lacks, which links to
		// messages may name.
		if err := a.Den.NewSyncEpoch(context.Background()); err != nil {
			return fmt.Errorf("start the restored den's sync epoch: %w", err)
		}
		if err := a.Den.AdvanceIDs(context.Background()); err != nil {
			return fmt.Errorf("move the restored den's IDs on: %w", err)
		}
	}
	if l.Form == layout.Development {
		a.Den.RelaxLimits()
		// The browser checks see messages disappear in seconds.
		a.Den.ShortTimes = true
	}

	cfg, err := config.View(a.DB)
	if err != nil {
		return err
	}
	a.Dens = denclient.New(a.DB, a.Vault, a.Log, a.UserAgent, a.OwnDen)
	if l.Form == layout.Development {
		// The browser checks see a comparison reach a member's other device
		// in moments, not within the hour.
		a.Dens.RecordEvery = devRecordEvery
	}
	a.Shortcuts = shortcuts.NewHub(a.buildInfo.Version, guard.PageOrigin(a.Instance.ClientPort), cfg.VoiceKeys, a.Log)
	a.Shortcuts.UseDesktop(cfg.DesktopKeys, func(on bool) {
		if _, err := config.Update(a.DB, func(c *types.Configuration) error {
			c.DesktopKeys = on
			return nil
		}); err != nil {
			a.Log.Warnf("Couldn't keep the member's use of the desktop's keys: %v", err)
		}
	})
	a.Dens.OnCall = a.Shortcuts.SetCall
	if a.Relay, err = a.newRelay(cfg, phase == maintenance.PhaseRestoring); err != nil {
		return err
	}
	a.Dens.Relay = a.Relay
	a.Notify = notify.New(a.Log, cfg.Notifications, func(n types.Notifications) error {
		_, err := config.Update(a.DB, func(c *types.Configuration) error {
			c.Notifications = n
			return nil
		})
		return err
	}, a.Shortcuts, l.Form == layout.Android)
	// The sounds the member replaced with files of their own, which
	// the pages hear of with the notifications' status.
	own, err := sounds.List(context.Background(), a.DB)
	if err != nil {
		return err
	}
	for name, version := range own {
		a.Notify.SetOwn(name, version)
	}
	a.Dens.Notices = a.Notify
	a.Dens.TempDir = l.Temp
	a.Dens.Media = a.Media
	if a.Cache, err = cache.Open(l.Cache, a.Vault, a.Log, cfg.CacheLimit); err != nil {
		return err
	}
	a.AddCleanup(a.Cache.Close)
	a.Dens.Cache = a.Cache
	return nil
}

// newRelay makes the install's Relay, with its Relay ID, which the
// first start of a version with Relay makes, and gives the dens and Relay
// the install's label. A restore makes the ID afresh and forgets the name
// the member gave the install: both name the computer, which a backup
// restored elsewhere isn't.
func (a *App) newRelay(cfg *types.Configuration, restoring bool) (*relay.Relay, error) {
	if cfg.RelayID == "" || restoring {
		var err error
		if cfg, err = config.Update(a.DB, func(c *types.Configuration) error {
			c.RelayID = relay.NewID().String()
			if restoring {
				c.DeviceName = ""
			}
			return nil
		}); err != nil {
			return nil, err
		}
	}
	id, err := relay.ParseID(cfg.RelayID)
	if err != nil {
		return nil, err
	}
	label := a.DeviceLabel(cfg.DeviceName)
	a.Dens.SetLabel(label)
	return relay.New(relay.Config{ID: id, Name: label, Keys: cfg.RelayKeys, Sound: cfg.RelaySound, CanSound: a.CanShareSound(),
		AsksLocal: a.Layout.Form == layout.Android, Loopback: a.Layout.Form == layout.Development, Dens: a.Dens, Hub: a.Shortcuts,
		Log: a.Log, Wants: a.relayWants}), nil
}

// DeviceLabel is this install's label on dens and in Relay with the name
// the member gave it, or with "" the computer's name, or the phone's, which
// the shell gives: the name, then what the device is in parentheses.
func (a *App) DeviceLabel(name string) string {
	if a.Layout.Form == layout.Android {
		return denclient.PhoneLabel(cmp.Or(name, os.Getenv(DeviceNameEnv)), os.Getenv(DeviceModelEnv))
	}
	return denclient.ComputerLabel(name)
}

// SetDeviceName gives this install the name the member chose, or with ""
// the computer's or the phone's again, and tells the dens and Relay.
func (a *App) SetDeviceName(name string) error {
	if _, err := config.Update(a.DB, func(c *types.Configuration) error {
		c.DeviceName = name
		return nil
	}); err != nil {
		return err
	}
	label := a.DeviceLabel(name)
	a.Dens.SetLabel(label)
	a.Relay.SetName(label)
	return nil
}

// CanShareSound reports whether the install shares its computer's sound
// with the member's others: every form whose helper reads it, a
// desktop's, which the Android app isn't.
func (a *App) CanShareSound() bool { return a.Layout.Form != layout.Android }

// prepareHosting settles the hosting switch as the service starts, and
// returns the configuration with it. The first start of a version
// that has the switch takes it from the den role v1.0's installer gave the
// instance, so one that hosted keeps hosting and every other starts off;
// from then on the switch alone decides. A restored backup starts off, as
// its browsers start unpaired: hosting is the machine's choice, not the
// data's. A development instance given a den port turns it on, as that
// gave it the den role before.
func (a *App) prepareHosting(phase maintenance.Phase, devDen bool) (*types.Configuration, error) {
	cfg, err := config.View(a.DB)
	if err != nil {
		return nil, err
	}
	var on bool
	var why string
	switch {
	case !a.CanHost():
		on, why = false, "since the "+a.Layout.Form.String()+" hosts no den"
	case phase == maintenance.PhaseRestoring:
		on, why = false, "after the restore"
	case devDen && a.Layout.Form == layout.Development:
		on, why = true, "for the den port this run gave"
	case cfg.Hosting == nil:
		on, why = a.Instance.Den.Enabled, "from the den role in the instance config"
	default:
		return cfg, nil
	}
	if cfg.Hosting != nil && *cfg.Hosting == on {
		return cfg, nil
	}
	if on {
		a.Log.Infof("Hosting is on, %s", why)
	} else {
		a.Log.Infof("Hosting is off, %s", why)
	}
	return config.Update(a.DB, func(c *types.Configuration) error {
		c.SetHosting(on)
		return nil
	})
}

// CanHost reports whether the instance may host its den. The Flatpak may
// not: it runs in the member's session, which a den has to outlive, and
// has no Caddy beside it. Nor may the Android app, on a phone.
func (a *App) CanHost() bool {
	switch a.Layout.Form {
	case layout.Flatpak, layout.Android:
		return false
	}
	return true
}

// emptyDir removes everything in dir, leaving dir itself.
func emptyDir(dir string) error {
	entries, err := os.ReadDir(dir)
	if err != nil {
		return err
	}
	for _, e := range entries {
		if err := os.RemoveAll(filepath.Join(dir, e.Name())); err != nil {
			return err
		}
	}
	return nil
}

// OwnDen describes the den this instance hosts, and where its own client
// reaches it: the den listener on loopback, not the public address, so it
// works before DNS and Caddy do and behind routers without hairpin NAT.
func (a *App) OwnDen() (denproto.Den, string, bool) {
	if a.Den == nil {
		return denproto.Den{}, "", false
	}
	info, ok := a.Den.Info()
	return info, "http://127.0.0.1:" + strconv.Itoa(a.Instance.Den.Port), ok
}

func (a *App) loadKey() ([]byte, error) {
	switch a.Layout.Form {
	case layout.Installed, layout.Android:
		return host.LoadHostKey(a.Layout.HostKey)
	case layout.Development:
		return host.LoadOrCreateDevKey(a.Layout.HostKey)
	}
	return nil, fmt.Errorf("the %s has no data key", a.Layout.Form)
}

// checkVault ties the data key in v to this database. A first start
// records the key's check value; every later start requires a match, so a
// data directory paired with the wrong key is refused rather than read as
// garbage.
func (a *App) checkVault(v *vault.Vault, mode maintenance.StartMode) error {
	ctx := context.Background()
	row, err := vaultstore.Get(ctx, a.DB)
	if err != nil {
		return err
	}
	if row == nil {
		if mode != maintenance.StartMigrate {
			return errors.New("the database has no vault; run the installer")
		}
		a.Log.Info("Initializing vault")
		return vaultstore.Init(ctx, a.DB, v.CheckValue())
	}
	if err := v.VerifyCheckValue(row.CheckValue); err != nil {
		return fmt.Errorf("%w: the host-bound key belongs to another installation", err)
	}
	return nil
}

// prepareSession creates a session form's instance the way an installer
// creates an installed one: directories, an instance config naming its
// user, and a lifecycle state that lets this binary start.
func (a *App) prepareSession(opts OpenOptions) error {
	l := a.Layout
	if err := l.EnsureSession(); err != nil {
		return err
	}
	cfg, err := instance.Read(l.InstanceConfig)
	changed := false
	if errors.Is(err, fs.ErrNotExist) {
		me, err := host.CurrentUser()
		if err != nil {
			return err
		}
		cfg = instance.Default(l.Instance)
		cfg.DesktopUser = me
		switch {
		case l.Form == layout.Flatpak:
			cfg.ClientPort = instance.FlatpakClientPort
		case l.Form == layout.Android && a.buildInfo.DevMode:
			cfg.ClientPort = instance.AndroidDevClientPort
		case l.Form == layout.Android:
			// The app's updater checks the release host its release
			// names, as an installer records where it installed from.
			cfg.ReleaseURL = a.buildInfo.ReleaseURL
		}
		if opts.DevClientPort != 0 {
			cfg.ClientPort = opts.DevClientPort
		}
		changed = true
	} else if err != nil {
		return err
	}
	// The den's ports matter only where the instance may host.
	if l.Form == layout.Development {
		if opts.DevDenPort != 0 && cfg.Den.Port != opts.DevDenPort {
			cfg.Den.Port = opts.DevDenPort
			changed = true
		}
		for i, port := range []*int{&cfg.Den.MediaUDPPort, &cfg.Den.MediaTCPPort} {
			if p := opts.DevMediaPorts[i]; p != 0 && *port != p {
				*port = p
				changed = true
			}
		}
	}
	if changed {
		data, err := instance.Encode(cfg)
		if err != nil {
			return err
		}
		if err := maintenance.WriteFileAtomic(l.InstanceConfig, data, nil); err != nil {
			return err
		}
	}
	// A development instance's key is a file of its own, made now so the
	// control directory's checks find it.
	if l.Form == layout.Development {
		key, err := host.LoadOrCreateDevKey(l.HostKey)
		if err != nil {
			return err
		}
		clear(key)
	}
	return nil
}

// MarkSessionReady publishes ready once a session form's start has done
// what its transition needed, as an installer does once the service it
// started is up. A restore's data replaced the instance's, which goes now.
func (a *App) MarkSessionReady() error {
	l := a.Layout
	if err := maintenance.MarkSessionReady(l, a.buildInfo.Version); err != nil {
		return err
	}
	if a.Lease.State.Phase != maintenance.PhaseRestoring {
		return nil
	}
	replaced, err := filepath.Glob(l.Data + ".replaced-*")
	if err != nil {
		return err
	}
	for _, dir := range replaced {
		if err := os.RemoveAll(dir); err != nil {
			a.Log.Warnf("Couldn't remove the data the restore replaced, in %s: %v", dir, err)
			continue
		}
		a.Log.Infof("Removed the data the restore replaced, from %s", dir)
	}
	return nil
}

// PasswordSet reports whether a local password has been set.
func (a *App) PasswordSet(ctx context.Context) (bool, error) {
	row, err := vaultstore.Get(ctx, a.DB)
	if err != nil {
		return false, err
	}
	return row != nil && row.PasswordWrap != "", nil
}

// VerifyPassword checks the local password, rate limited.
func (a *App) VerifyPassword(ctx context.Context, password string) error {
	if !a.passwordLimiter.Allow() {
		return ErrTooManyAttempts
	}
	a.passwordMu.Lock()
	defer a.passwordMu.Unlock()
	row, err := vaultstore.Get(ctx, a.DB)
	if err != nil {
		return err
	}
	if row == nil || row.PasswordWrap == "" {
		return ErrNoPassword
	}
	if a.Locked() {
		return ErrLocked
	}
	wrap, err := vault.UnmarshalWrap(row.PasswordWrap)
	if err != nil {
		return err
	}
	return a.Vault.VerifyPassword(wrap, password)
}

// SetPassword wraps the data key with a new local password, whatever was
// set before: its callers check the member first.
func (a *App) SetPassword(ctx context.Context, password string) error {
	a.passwordMu.Lock()
	defer a.passwordMu.Unlock()
	return a.setPasswordLocked(ctx, password)
}

// ChangePassword sets the local password where none is set yet, as the
// page's first pairing does, or changes it given the current one, which
// wraps the data key anew and changes nothing else. It reports
// whether the password it set was the first. The check of the current
// one is rate limited, as every check is.
func (a *App) ChangePassword(ctx context.Context, current, next string) (bool, error) {
	if err := vault.ValidatePassword(next); err != nil {
		return false, err
	}
	a.passwordMu.Lock()
	defer a.passwordMu.Unlock()
	if a.Locked() {
		return false, ErrLocked
	}
	row, err := vaultstore.Get(ctx, a.DB)
	if err != nil {
		return false, err
	}
	first := row == nil || row.PasswordWrap == ""
	if !first {
		if !a.passwordLimiter.Allow() {
			return false, ErrTooManyAttempts
		}
		wrap, err := vault.UnmarshalWrap(row.PasswordWrap)
		if err != nil {
			return false, err
		}
		if err := a.Vault.VerifyPassword(wrap, current); err != nil {
			return false, err
		}
	}
	return first, a.setPasswordLocked(ctx, next)
}

func (a *App) setPasswordLocked(ctx context.Context, password string) error {
	wrap, err := a.Vault.WrapWithPassword(password)
	if err != nil {
		return err
	}
	encoded, err := vault.MarshalWrap(wrap)
	if err != nil {
		return err
	}
	return vaultstore.SetPasswordWrap(ctx, a.DB, encoded)
}

// Close runs cleanup functions in reverse order, logs their joined failure
// while the logger is still alive, and closes the logger last. What asks
// the keyring stops first, before what it would use.
func (a *App) Close() error {
	a.cleanupOnce.Do(func() {
		a.keys.stop()
		a.cleanupMu.Lock()
		defer a.cleanupMu.Unlock()
		var joined error
		for _, f := range slices.Backward(a.cleanup) {
			if err := f(); err != nil {
				joined = errors.Join(joined, err)
			}
		}
		if joined != nil && a.Log != nil {
			a.Log.Errorf("cleanup failed: %v", joined)
		}
		if a.Log != nil {
			joined = errors.Join(joined, a.Log.Close())
		}
		a.closeErr = joined
	})
	return a.closeErr
}

func (a *App) AddCleanup(f CleanupFunc) {
	if f != nil {
		a.cleanupMu.Lock()
		a.cleanup = append(a.cleanup, f)
		a.cleanupMu.Unlock()
	}
}

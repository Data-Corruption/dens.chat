// Package den is the den this install hosts. The den listener's router
// (internal/platform/http/den) is a thin HTTP layer over it.
//
// It owns the den's identity key; its members, invites, sessions and
// devices, a sign-in on a new device waiting for the member's approval;
// the event hub, its sockets and the change log clients sync from;
// channels, messages, reactions, polls and staff's @everyone; uploads and
// files, spoilers among them, and retention; the den's emoji and its
// soundboard's sounds; calls' rules, staff moving members between calls,
// and each call's length and each voice channel's longest call
// (callrecords.go); events and their badges (events.go, badges.go);
// members' profiles and name styles; and staff's audit log, with when each
// member was last seen (audit.go). One timer (timer.go) ends polls,
// deletes disappearing messages, starts and ends events, gives badges,
// writes the length of a call past its channel's record, and sweeps the
// audit log, each at its time.
//
// What members seal it keeps without reading, and passes on: DMs, with the
// keys sealed to their members' identities; a sealed call's keys; each
// member's sealed record and their notes; and the boxes Relay sends
// between a member's devices, which it keeps nowhere. A client speaking an
// older protocol version gets none of what it can't read: no notes below
// version 3. An older Dens that asks for a group DM, which version 2
// brought, reads that they're gone.
//
// Every method returns protocol errors (*denproto.Error) for anything a
// client did wrong, and plain errors for the den's own failures.
package den

import (
	"context"
	"crypto/ed25519"
	"crypto/subtle"
	"database/sql"
	"errors"
	"fmt"
	"net"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/Data-Corruption/dens.chat/internal/denproto"
	"github.com/Data-Corruption/dens.chat/internal/media/ffmpeg"
	"github.com/Data-Corruption/dens.chat/internal/platform/database"
	"github.com/Data-Corruption/dens.chat/internal/sfu"
	"github.com/Data-Corruption/dens.chat/internal/vault"
	"github.com/Data-Corruption/dens.chat/pkg/xlog"
)

// Defaults from docs/dev/protocol/auth.md, and the sockets' from
// docs/dev/protocol.md's Rate limits.
const (
	DefaultTokenLifetime = time.Hour
	nonceLifetime        = 60 * time.Second
	maxNonces            = 100_000
	ownerInviteLifetime  = time.Hour
	defaultInviteExpiry  = 24 * time.Hour
	maxInviteExpiry      = 30 * 24 * time.Hour
	maxInviteUses        = 100
	maxSocketsPerMember  = 5
)

var identityAD = []byte("den.private_key")

// ErrAlreadyCreated reports a second attempt to create the den.
var ErrAlreadyCreated = errors.New("this install's den already exists")

// Den is the den hosted by this install.
type Den struct {
	db    *sql.DB
	v     *vault.Vault
	log   *xlog.Logger
	Hub   *Hub
	files *fileStore

	// TokenLifetime is how long a session token lasts before renewal.
	TokenLifetime time.Duration
	now           func() time.Time

	mu   sync.RWMutex
	info *denproto.Den
	key  *vault.SigningKey
	// update keeps changes to the den's description in order, so mu is held
	// only to swap the new one in, never across a database write that every
	// request reading the description would wait on.
	update sync.Mutex

	// nonces are the sign-in nonces outstanding, and nonceOrder[nonceHead:]
	// the same in the order they were handed out, which is the order they
	// expire in.
	nonceMu    sync.Mutex
	nonces     map[string]time.Time
	nonceOrder []issuedNonce
	nonceHead  int

	// changes orders edits and ticks, and their events, so a message's
	// updates go out in the order of its revisions.
	changes sync.Mutex
	// keys orders changes to DM keys, and their events.
	keys sync.Mutex
	// calendar orders changes to events, the timer's among them, and their
	// events.
	calendar sync.Mutex
	// roles orders custom role CRUD, staff rank changes and member role updates
	// against socket subscribe so a connecting socket never subscribes with a
	// stale staff flag or role mask. Lock order when multiple are needed:
	// roles -> calendar -> calls -> Hub / db. The calls' registry writes a
	// call's record after it lets go, and a room's changes under it, since
	// an added entry's ID goes out with the change.
	roles sync.RWMutex
	// collections orders collection mutations and their events.
	collections sync.Mutex
	// requests are sign-ins waiting for approval.
	requests requests

	limits struct {
		challenge, join, login, socket, write, send, typing, upload, password, passwordName, call, talk, voiceKey, relay *limiter
		// messages and messageBytes are each member's budget across every
		// channel and DM.
		messages, messageBytes *limiter
	}
	sockets  *socketSet
	presence *presence
	calls    callRegistry
	// expiry deletes messages that pass the retention period, and
	// pruner forgets changes older than clients may ask for.
	expiry expiry
	pruner pruner
	// timer ends polls at their time, deletes disappearing
	// messages at theirs, and starts and ends events, and
	// pollBatch gathers the polls whose votes changed for the next batch of
	// totals.
	timer     dueTimer
	pollBatch pollBatch

	// PresenceDelay is how long presence changes gather before they're
	// announced, and PollDelay how long a poll's votes gather before its
	// totals go out; tests shorten them.
	PresenceDelay time.Duration
	PollDelay     time.Duration
	// CallHold is how long a call whose socket closed waits for its device
	// to take it back; tests shorten it.
	CallHold time.Duration
	// PingInterval is how often the den pings each socket. Each ping wakes
	// a sleeping phone, whose client checks its session's renewal then;
	// tests shorten it.
	PingInterval time.Duration
	// ShortTimes lets members set a DM's messages to disappear after a few
	// seconds, and make events of a few seconds, which a development
	// instance's den takes for the browser checks, as tests do.
	ShortTimes bool
}

// Session is an authenticated session.
type Session struct {
	TokenHash []byte
	MemberID  int64
	KeyID     []byte
	Role      string
	ExpiresAt time.Time
	// Version is the protocol version the request speaks, which the den's
	// router sets; a session that speaks one before notes sees nothing of
	// them.
	Version int
}

// kindVersion is the protocol's version a session or socket speaks, at
// least, to see a channel of a kind: 3 for notes, and 0, any, for the
// kinds every version has.
func kindVersion(kind string) int {
	if kind == denproto.KindNotes {
		return denproto.NotesVersion
	}
	return 0
}

// Storage is where the den keeps uploads: Dir holds them sealed, and
// Temp, on the same filesystem, holds uploads still arriving. Media runs
// the media module, which strips video and audio again and makes their
// previews; without it the den refuses them.
type Storage struct {
	Dir, Temp string
	Media     *ffmpeg.Runner
}

// Open loads the den, if this install has created one.
func Open(ctx context.Context, db *sql.DB, v *vault.Vault, log *xlog.Logger, storage Storage) (*Den, error) {
	d := &Den{
		db: db, v: v, log: log, Hub: NewHub(), files: newFileStore(storage),
		TokenLifetime: DefaultTokenLifetime,
		CallHold:      denproto.CallHold,
		now:           time.Now,
		nonces:        map[string]time.Time{},
		requests:      newRequests(),
		sockets:       newSocketSet(),
		presence:      newPresence(),
		calls:         newCallRegistry(),
		PresenceDelay: defaultPresenceDelay,
		PollDelay:     defaultPollDelay,
		PingInterval:  defaultPingInterval,
	}
	d.limits.challenge = newLimiter(30, 2*time.Second, 100_000)
	d.limits.join = newLimiter(10, 6*time.Minute, 100_000)
	d.limits.login = newLimiter(30, 2*time.Second, 100_000)
	d.limits.socket = newLimiter(20, 3*time.Second, 100_000)
	d.limits.write = newLimiter(30, time.Second/3, 100_000)
	d.limits.send = newLimiter(5, time.Second, 100_000)
	d.limits.typing = newLimiter(1, 2*time.Second, 100_000)
	d.limits.upload = newLimiter(20, 3*time.Second, 100_000)
	d.limits.password = newLimiter(10, 6*time.Minute, 100_000)
	d.limits.passwordName = newLimiter(10, 6*time.Minute, 100_000)
	d.limits.call = newLimiter(10, 6*time.Second, 100_000)
	d.limits.talk = newLimiter(denproto.TalksPerSecond, time.Second/denproto.TalksPerSecond, 100_000)
	d.limits.voiceKey = newLimiter(denproto.VoiceKeysPer10s, 10*time.Second/denproto.VoiceKeysPer10s, 100_000)
	d.limits.relay = newLimiter(denproto.RelaySignalsPer10s, 10*time.Second/denproto.RelaySignalsPer10s, 100_000)
	d.limits.messages = newLimiter(10, time.Second/2, 100_000)
	d.limits.messageBytes = newLimiter(256<<10, time.Second/(16<<10), 100_000)

	var name, url string
	var pub, sealed []byte
	var limits denproto.Limits
	var calls denproto.CallLimits
	var sounds denproto.SoundLimits
	var emoji denproto.EmojiLimits
	var events denproto.EventLimits
	var retention int
	err := db.QueryRowContext(ctx, `SELECT name, url, public_key, private_key, file_size, member_storage, den_storage,
		call_members, den_callers, shares, share_viewers, share_bitrate, share_height, share_fps, retention,
		sounds, sound_longest, sound_wait, emojis, emoji_animated_size, member_events FROM den WHERE id = 1`).
		Scan(&name, &url, &pub, &sealed, &limits.FileSize, &limits.MemberStorage, &limits.DenStorage,
			&calls.Members, &calls.Callers, &calls.Shares, &calls.ShareViewers, &calls.ShareBitrate, &calls.ShareHeight, &calls.ShareFPS,
			&retention, &sounds.Sounds, &sounds.Longest, &sounds.Wait, &emoji.Emojis, &emoji.AnimatedSize, &events.MemberEvents)
	if errors.Is(err, sql.ErrNoRows) {
		// A den erased here may have left files, had the service stopped
		// before they went.
		if err := d.tidyFiles(ctx); err != nil {
			return nil, fmt.Errorf("tidy uploads: %w", err)
		}
		return d, nil
	}
	if err != nil {
		return nil, fmt.Errorf("load den: %w", err)
	}
	seed, err := v.Open(sealed, identityAD)
	if err != nil {
		return nil, fmt.Errorf("open den identity key: %w", err)
	}
	defer clear(seed)
	if err := d.holdKey(seed, pub); err != nil {
		return nil, err
	}
	d.info = &denproto.Den{ID: denproto.ID(pub), Name: name, URL: url, Limits: limits, CallLimits: calls, Retention: retention,
		SoundLimits: sounds, EmojiLimits: &emoji, EventLimits: &events, SealedCalls: true, Disappearing: true, Spoilers: true, MoveMembers: true, Away: true,
		NameStyles: true, Relay: true, ReadAll: true, AuditLog: true, MembersSeen: true, Forward: true, ForwardLinks: true, DeviceNames: true, Status: true, Roles: true,
		Collections: true, CollectionLinks: true, Vouch: true, DeviceLinks: true, Icons: true, Watch: true}
	if err := d.loadIcon(ctx); err != nil {
		d.key.Close()
		return nil, fmt.Errorf("load the icon: %w", err)
	}
	if err := d.loadRoleSlots(ctx); err != nil {
		d.key.Close()
		return nil, fmt.Errorf("load roles: %w", err)
	}
	if err := d.tidyFiles(ctx); err != nil {
		d.key.Close()
		return nil, fmt.Errorf("tidy uploads: %w", err)
	}
	return d, nil
}

// SetClock has the den read the time from now, for tests that move it.
func (d *Den) SetClock(now func() time.Time) {
	d.now = now
	d.Hub.now = now
}

// holdKey keeps the identity key in locked memory, after checking it
// against the stored public key.
func (d *Den) holdKey(seed, pub []byte) error {
	key, err := vault.NewSigningKey(seed)
	if err != nil {
		return fmt.Errorf("den identity key: %w", err)
	}
	if !denproto.Equal(key.Public(), pub) {
		key.Close()
		return errors.New("den identity key doesn't match its public key")
	}
	d.key = key
	return nil
}

// Start runs the den as hosting starts: calls on its media ports,
// the sockets the den listener takes, deleting messages past the
// retention period, forgetting old changes, and its timer, which ends
// polls, deletes disappearing messages, and starts and ends events. The caller serves the den
// listener once it returns.
func (d *Den) Start(udp *net.UDPConn, tcp net.Listener, cfg sfu.Config) error {
	if err := d.StartCalls(udp, tcp, cfg); err != nil {
		return err
	}
	d.openSockets()
	d.StartRetention()
	d.StartPruning()
	d.StartTimer()
	return nil
}

// Stop ends what Start started, as hosting stops: it tells every client
// the den is restarting and waits up to timeout for their sockets to
// close, which ends their calls, then closes the media ports. The caller
// closes the den listener first, so no client reconnects meanwhile.
// Everything the den holds stays, and it can start again.
func (d *Den) Stop(timeout time.Duration) {
	d.CloseSockets(timeout)
	if err := d.StopCalls(); err != nil {
		d.log.Warnf("stop calls: %v", err)
	}
	d.StopRetention()
	d.StopPruning()
	d.StopTimer()
}

// Close ends calls, stops sweeping uploads, deleting old messages, ending
// polls, deleting disappearing ones, and starting and ending events, and
// releases the identity key.
func (d *Den) Close() {
	if err := d.StopCalls(); err != nil {
		d.log.Warnf("stop calls: %v", err)
	}
	d.StopRetention()
	d.StopPruning()
	d.StopTimer()
	d.pollBatch.close()
	d.files.stop()
	d.mu.Lock()
	defer d.mu.Unlock()
	if d.key != nil {
		d.key.Close()
		d.key = nil
	}
}

// Info returns the den's description, and false before it is created.
func (d *Den) Info() (denproto.Den, bool) {
	d.mu.RLock()
	defer d.mu.RUnlock()
	if d.info == nil {
		return denproto.Den{}, false
	}
	return *d.info, true
}

// Create creates the den and returns the one-use code of its owner invite,
// which the owner's own client redeems like any other invite.
func (d *Den) Create(ctx context.Context, name, url string) ([]byte, error) {
	name, err := denproto.CleanName(name, denproto.MaxNameRunes)
	if err != nil {
		return nil, fmt.Errorf("den name: %w", err)
	}
	if url, err = denproto.NormalizeDenURL(url); err != nil {
		return nil, err
	}
	d.mu.Lock()
	defer d.mu.Unlock()
	if d.info != nil {
		return nil, ErrAlreadyCreated
	}
	pub, priv, err := ed25519.GenerateKey(nil)
	if err != nil {
		return nil, err
	}
	seed := priv.Seed()
	defer clear(priv)
	defer clear(seed)
	sealed, err := d.v.Seal(seed, identityAD)
	if err != nil {
		return nil, err
	}
	code := denproto.Random(denproto.InviteCodeSize)
	now := d.now()
	limits := denproto.Limits{FileSize: denproto.DefaultFileSize, MemberStorage: denproto.DefaultMemberStorage, DenStorage: denproto.DefaultDenStorage}
	calls := denproto.DefaultCallLimits
	sounds := denproto.DefaultSoundLimits
	emoji := denproto.DefaultEmojiLimits
	events := denproto.DefaultEventLimits
	err = d.tx(ctx, func(tx *sql.Tx) error {
		if _, err := tx.ExecContext(ctx,
			`INSERT INTO den (id, name, url, public_key, private_key, created_at, file_size, member_storage, den_storage,
				call_members, den_callers, shares, share_viewers, share_bitrate, share_height, share_fps, sync_epoch,
				sounds, sound_longest, sound_wait, emojis, emoji_animated_size, member_events)
			VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			name, url, []byte(pub), sealed, now.UnixMilli(), limits.FileSize, limits.MemberStorage, limits.DenStorage,
			calls.Members, calls.Callers, calls.Shares, calls.ShareViewers, calls.ShareBitrate, calls.ShareHeight, calls.ShareFPS,
			denproto.Random(denproto.SyncEpochSize), sounds.Sounds, sounds.Longest, sounds.Wait, emoji.Emojis, emoji.AnimatedSize,
			events.MemberEvents); err != nil {
			return fmt.Errorf("store den: %w", err)
		}
		_, err := tx.ExecContext(ctx,
			`INSERT INTO den_invites (code_hash, role, created_by, created_at, expires_at, max_uses) VALUES (?, 'owner', NULL, ?, ?, 1)`,
			denproto.Hash(code), now.UnixMilli(), now.Add(ownerInviteLifetime).UnixMilli())
		return err
	})
	if err != nil {
		return nil, err
	}
	if err := d.holdKey(seed, pub); err != nil {
		return nil, err
	}
	d.info = &denproto.Den{ID: denproto.ID(pub), Name: name, URL: url, Limits: limits, CallLimits: calls, SoundLimits: sounds,
		EmojiLimits: &emoji, EventLimits: &events, SealedCalls: true, Disappearing: true, Spoilers: true, MoveMembers: true, Away: true, NameStyles: true,
		Relay: true, ReadAll: true, AuditLog: true, MembersSeen: true, Forward: true, ForwardLinks: true, DeviceNames: true, Status: true, Roles: true, Collections: true,
		CollectionLinks: true, Vouch: true, DeviceLinks: true, Icons: true, Watch: true}
	d.log.Infof("Den created")
	return code, nil
}

// OwnerInvite issues a one-time owner invite, which lasts an hour.
// Whoever redeems it becomes the owner, and the owner before them a
// moderator. The den's machine has the last word on who owns it, so
// only its desktop user asks for one, with the local password, through
// the service's control endpoint (dens den owner-invite).
func (d *Den) OwnerInvite(ctx context.Context) ([]byte, error) { return d.ownerInvite(ctx, false) }

// SetupInvite issues an owner invite while the den has no owner, so setup
// can finish if the owner's first join failed. The page asks for it
// without the local password, so it never hands on a den with an owner.
func (d *Den) SetupInvite(ctx context.Context) ([]byte, error) { return d.ownerInvite(ctx, true) }

func (d *Den) ownerInvite(ctx context.Context, unowned bool) ([]byte, error) {
	if _, ok := d.Info(); !ok {
		return nil, errors.New("the den hasn't been created")
	}
	code := denproto.Random(denproto.InviteCodeSize)
	now := d.now()
	err := d.tx(ctx, func(tx *sql.Tx) error {
		if unowned {
			owned, err := owned(ctx, tx)
			if err != nil {
				return err
			}
			if owned {
				return errors.New("the den already has an owner")
			}
		}
		_, err := tx.ExecContext(ctx,
			`INSERT INTO den_invites (code_hash, role, created_by, created_at, expires_at, max_uses) VALUES (?, 'owner', NULL, ?, ?, 1)`,
			denproto.Hash(code), now.UnixMilli(), now.Add(ownerInviteLifetime).UnixMilli())
		return err
	})
	if err != nil {
		return nil, err
	}
	return code, nil
}

// Owned reports whether the den has an owner, which setting it up gives it:
// until then the page offers to finish, with SetupInvite, and a den moved
// here from another computer has one already.
func (d *Den) Owned(ctx context.Context) (bool, error) {
	if _, ok := d.Info(); !ok {
		return false, nil
	}
	return owned(ctx, d.db)
}

func owned(ctx context.Context, q querier) (bool, error) {
	var owners int
	if err := q.QueryRowContext(ctx, `SELECT count(*) FROM den_members WHERE role = 'owner'`).Scan(&owners); err != nil {
		return false, err
	}
	return owners > 0, nil
}

// Erase deletes the den from this install, once another computer serves
// it: every den table's rows in one transaction, with secure_delete
// on as ever, then its stored files, as the backups being written let them
// go, and its identity and key, and what it held in memory, so Info
// reports none. The caller keeps hosting off throughout, so no socket or
// call is open. The database's log is checkpointed, so the den's pages
// leave it too.
func (d *Den) Erase(ctx context.Context) error {
	d.update.Lock()
	defer d.update.Unlock()
	if _, ok := d.Info(); !ok {
		return errors.New("the den hasn't been created")
	}
	var blobs [][]byte
	err := d.tx(ctx, func(tx *sql.Tx) error {
		// The den's tables refer to each other, so their keys are checked
		// once they're all empty.
		if _, err := tx.ExecContext(ctx, `PRAGMA defer_foreign_keys = ON`); err != nil {
			return err
		}
		var err error
		if blobs, err = deleteFiles(ctx, tx, `1`); err != nil {
			return err
		}
		tables, err := database.Tables(ctx, tx)
		if err != nil {
			return err
		}
		for _, table := range tables {
			if !database.IsDenTable(table) {
				continue
			}
			if _, err := tx.ExecContext(ctx, `DELETE FROM "`+strings.ReplaceAll(table, `"`, `""`)+`"`); err != nil {
				return fmt.Errorf("empty %s: %w", table, err)
			}
			// IDs a den created here later takes start again, and the
			// counts don't stay behind.
			if _, err := tx.ExecContext(ctx, `DELETE FROM sqlite_sequence WHERE name = ?`, table); err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		return fmt.Errorf("remove the den: %w", err)
	}
	d.mu.Lock()
	d.info = nil
	if d.key != nil {
		d.key.Close()
		d.key = nil
	}
	d.mu.Unlock()
	d.forget()
	d.files.stop()
	d.files.remove(blobs)
	if _, err := d.db.ExecContext(ctx, `PRAGMA wal_checkpoint(TRUNCATE)`); err != nil {
		d.log.Warnf("Couldn't checkpoint the database after removing the den: %v", err)
	}
	d.log.Info("Removed the den from this install")
	return nil
}

// forget drops what the den held in memory of its members, as erasing it
// does: sign-ins outstanding and waiting for approval, who's online, and
// the ring of recent events.
func (d *Den) forget() {
	d.nonceMu.Lock()
	clear(d.nonces)
	clear(d.nonceOrder)
	d.nonceOrder, d.nonceHead = d.nonceOrder[:0], 0
	d.nonceMu.Unlock()
	d.requests.mu.Lock()
	clear(d.requests.byID)
	clear(d.requests.byToken)
	d.requests.mu.Unlock()
	d.presence.mu.Lock()
	clear(d.presence.sockets)
	clear(d.presence.announced)
	d.presence.mu.Unlock()
	d.Hub.forget()
}

// Update changes the den's name, address, upload limits, limits for calls,
// retention period, or limits for its soundboard, its emoji or its events.
// Only the owner may.
func (d *Den) Update(ctx context.Context, s *Session, req denproto.DenUpdateRequest) (denproto.Den, error) {
	if s.Role != denproto.RoleOwner {
		return denproto.Den{}, denproto.Errorf(http.StatusForbidden, denproto.CodeForbidden, "only the owner changes the den")
	}
	d.update.Lock()
	defer d.update.Unlock()
	before, _ := d.Info()
	info := before
	var err error
	if req.Name != nil {
		if info.Name, err = denproto.CleanName(*req.Name, denproto.MaxNameRunes); err != nil {
			return denproto.Den{}, denproto.Errorf(http.StatusBadRequest, denproto.CodeInvalidField, "name: %v", err)
		}
	}
	if req.URL != nil {
		if info.URL, err = denproto.NormalizeDenURL(*req.URL); err != nil {
			return denproto.Den{}, denproto.Errorf(http.StatusBadRequest, denproto.CodeInvalidField, "url: %v", err)
		}
	}
	if req.Limits != nil {
		if err := denproto.CheckLimits(*req.Limits); err != nil {
			return denproto.Den{}, denproto.Errorf(http.StatusBadRequest, denproto.CodeInvalidField, "limits: %v", err)
		}
		info.Limits = *req.Limits
	}
	if req.CallLimits != nil {
		if err := denproto.CheckCallLimits(*req.CallLimits); err != nil {
			return denproto.Den{}, denproto.Errorf(http.StatusBadRequest, denproto.CodeInvalidField, "call_limits: %v", err)
		}
		info.CallLimits = *req.CallLimits
	}
	if req.Retention != nil {
		if err := denproto.CheckRetention(*req.Retention); err != nil {
			return denproto.Den{}, denproto.Errorf(http.StatusBadRequest, denproto.CodeInvalidField, "retention: %v", err)
		}
		info.Retention = *req.Retention
	}
	// Limits hold as a sound is added: lowering one leaves the sounds
	// already added.
	if req.SoundLimits != nil {
		if err := denproto.CheckSoundLimits(*req.SoundLimits); err != nil {
			return denproto.Den{}, denproto.Errorf(http.StatusBadRequest, denproto.CodeInvalidField, "sound_limits: %v", err)
		}
		info.SoundLimits = *req.SoundLimits
	}
	// As for sounds, lowering the count or the size leaves the emoji
	// already added. An update that names no size is an older client's,
	// which knows of none, so the den's stays.
	if req.EmojiLimits != nil {
		if err := denproto.CheckEmojiLimits(*req.EmojiLimits); err != nil {
			return denproto.Den{}, denproto.Errorf(http.StatusBadRequest, denproto.CodeInvalidField, "emoji_limits: %v", err)
		}
		l := *req.EmojiLimits
		if l.AnimatedSize == 0 {
			l.AnimatedSize = denproto.AnimatedEmojiSize(info.EmojiLimits)
		}
		info.EmojiLimits = &l
	}
	// Lowering a member's limit leaves the events they made already, which
	// they still change and cancel.
	if req.EventLimits != nil {
		if err := denproto.CheckEventLimits(*req.EventLimits); err != nil {
			return denproto.Den{}, denproto.Errorf(http.StatusBadRequest, denproto.CodeInvalidField, "event_limits: %v", err)
		}
		l := *req.EventLimits
		info.EventLimits = &l
	}
	c, sl := info.CallLimits, info.SoundLimits
	el := denproto.DefaultEmojiLimits
	if info.EmojiLimits != nil {
		el = *info.EmojiLimits
	}
	vl := denproto.DefaultEventLimits
	if info.EventLimits != nil {
		vl = *info.EventLimits
	}
	changes := denChanges(before, info)
	err = d.tx(ctx, func(tx *sql.Tx) error {
		if _, err := tx.ExecContext(ctx, `UPDATE den SET name = ?, url = ?, file_size = ?, member_storage = ?, den_storage = ?,
			call_members = ?, den_callers = ?, shares = ?, share_viewers = ?, share_bitrate = ?, share_height = ?, share_fps = ?,
			retention = ?, sounds = ?, sound_longest = ?, sound_wait = ?, emojis = ?, emoji_animated_size = ?, member_events = ? WHERE id = 1`,
			info.Name, info.URL, info.Limits.FileSize, info.Limits.MemberStorage, info.Limits.DenStorage,
			c.Members, c.Callers, c.Shares, c.ShareViewers, c.ShareBitrate, c.ShareHeight, c.ShareFPS, info.Retention,
			sl.Sounds, sl.Longest, sl.Wait, el.Emojis, denproto.AnimatedEmojiSize(&el), vl.MemberEvents); err != nil || len(changes) == 0 {
			return err
		}
		return d.audit(ctx, tx, auditLine{kind: denproto.AuditDenUpdated, by: s.MemberID, details: denproto.AuditDetails{Changes: changes}})
	})
	if err != nil {
		return denproto.Den{}, err
	}
	if len(changes) > 0 {
		d.audited()
	}
	d.mu.Lock()
	d.info = &info
	d.mu.Unlock()
	retained := before.Retention != info.Retention
	if err := d.Hub.Publish(denproto.EventDenUpdated, info, Everyone); err != nil {
		return info, err
	}
	// A shorter period deletes what passed it at once.
	if retained {
		d.planExpiry(true)
	}
	return info, nil
}

// issuedNonce is a nonce the den handed out, and when it expires.
type issuedNonce struct {
	nonce   string
	expires time.Time
}

// Challenge proves the den's identity key and issues a single-use nonce.
func (d *Den) Challenge(clientNonce []byte) (denproto.ChallengeResponse, error) {
	if err := denproto.Size("client_nonce", clientNonce, denproto.NonceSize); err != nil {
		return denproto.ChallengeResponse{}, err
	}
	nonce := denproto.Random(denproto.NonceSize)
	d.issueNonce(string(nonce))

	d.mu.RLock()
	defer d.mu.RUnlock()
	return denproto.ChallengeResponse{
		Nonce:  nonce,
		DenKey: denproto.Bytes(d.key.Public()),
		DenSig: d.key.Sign(denproto.DenChallengeMessage(clientNonce, nonce, d.info.URL)),
		URL:    d.info.URL,
	}, nil
}

// issueNonce records a nonce as outstanding. With maxNonces outstanding, the
// oldest goes, rather than the den refusing every sign-in until some
// expire. A client uses its nonce within moments of getting it, so to take
// one a flood would have to win maxNonces challenges in those moments.
func (d *Den) issueNonce(nonce string) {
	now := d.now()
	d.nonceMu.Lock()
	defer d.nonceMu.Unlock()
	// The order is the order of expiry, so what expired is at its front, as
	// are nonces spent already, which consumeNonce leaves here.
	for d.nonceHead < len(d.nonceOrder) {
		oldest := &d.nonceOrder[d.nonceHead]
		if len(d.nonceOrder)-d.nonceHead < maxNonces && !now.After(oldest.expires) {
			break
		}
		delete(d.nonces, oldest.nonce)
		*oldest = issuedNonce{}
		d.nonceHead++
	}
	// The rest move down once they take less than half the slice, so
	// handing out a nonce never copies them all.
	if d.nonceHead > 0 && d.nonceHead >= len(d.nonceOrder)-d.nonceHead {
		n := copy(d.nonceOrder, d.nonceOrder[d.nonceHead:])
		clear(d.nonceOrder[n:])
		d.nonceOrder, d.nonceHead = d.nonceOrder[:n], 0
	}
	expires := now.Add(nonceLifetime)
	d.nonces[nonce] = expires
	d.nonceOrder = append(d.nonceOrder, issuedNonce{nonce: nonce, expires: expires})
}

// consumeNonce spends a nonce, reporting whether it was outstanding.
func (d *Den) consumeNonce(nonce []byte) bool {
	d.nonceMu.Lock()
	defer d.nonceMu.Unlock()
	exp, ok := d.nonces[string(nonce)]
	delete(d.nonces, string(nonce))
	return ok && !d.now().After(exp)
}

// checkProof spends the nonce and verifies the device's proof over it.
func (d *Den) checkProof(pub, nonce, proof []byte) error {
	if err := denproto.Size("nonce", nonce, denproto.NonceSize); err != nil {
		return err
	}
	if err := denproto.Size("proof", proof, denproto.SignatureSize); err != nil {
		return err
	}
	if !d.consumeNonce(nonce) {
		return denproto.Errorf(http.StatusUnauthorized, denproto.CodeBadNonce, "the nonce is unknown, used or expired")
	}
	info, _ := d.Info()
	msg := denproto.ProofMessage(info.ID, denproto.ID(pub), nonce)
	if !ed25519.Verify(ed25519.PublicKey(pub), msg, proof) {
		return denproto.Errorf(http.StatusUnauthorized, denproto.CodeBadSignature, "the proof doesn't verify")
	}
	return nil
}

var errInviteInvalid = denproto.Errorf(http.StatusGone, denproto.CodeInviteInvalid, "the invite is unknown, expired or used up")

// Preview describes the den to someone holding a valid invite.
func (d *Den) Preview(ctx context.Context, code []byte) (denproto.Den, error) {
	if len(code) != denproto.InviteCodeSize {
		return denproto.Den{}, errInviteInvalid
	}
	var n int
	err := d.db.QueryRowContext(ctx,
		`SELECT count(*) FROM den_invites WHERE code_hash = ? AND expires_at > ? AND uses < max_uses`,
		denproto.Hash(code), d.now().UnixMilli()).Scan(&n)
	if err != nil {
		return denproto.Den{}, err
	}
	if n == 0 {
		return denproto.Den{}, errInviteInvalid
	}
	info, _ := d.Info()
	info.Limits = denproto.Limits{}
	info.CallLimits = denproto.CallLimits{}
	info.Retention = 0
	info.SoundLimits = denproto.SoundLimits{}
	info.EmojiLimits = nil
	info.EventLimits = nil
	// The icon's file opens to members alone.
	info.Icon = ""
	return info, nil
}

// Join redeems an invite: it creates the member and their first device,
// and returns a session and the member's recovery codes. A former member
// who gives their username and password comes back as themselves, with
// their history, unless they were banned.
func (d *Den) Join(ctx context.Context, req denproto.JoinRequest) (denproto.JoinResponse, error) {
	for _, f := range []struct {
		name  string
		value denproto.Bytes
		size  int
	}{
		{"invite", req.Invite, denproto.InviteCodeSize},
		{"verifier", req.Verifier, denproto.VerifierSize},
		{"public_key", req.PublicKey, denproto.PublicKeySize},
		{"seal_check", req.SealCheck, denproto.SealCheckSize},
	} {
		if err := denproto.Size(f.name, f.value, f.size); err != nil {
			return denproto.JoinResponse{}, err
		}
	}
	username, err := denproto.NormalizeUsername(req.Username)
	if err != nil {
		return denproto.JoinResponse{}, denproto.Errorf(http.StatusBadRequest, denproto.CodeInvalidField, "username: %v", err)
	}
	displayName, err := denproto.CleanName(req.DisplayName, denproto.MaxNameRunes)
	if err != nil {
		return denproto.JoinResponse{}, denproto.Errorf(http.StatusBadRequest, denproto.CodeInvalidField, "display_name: %v", err)
	}
	label, err := denproto.CleanName(req.DeviceLabel, denproto.MaxLabelRunes)
	if err != nil {
		return denproto.JoinResponse{}, denproto.Errorf(http.StatusBadRequest, denproto.CodeInvalidField, "device_label: %v", err)
	}
	if err := d.checkProof(req.PublicKey, req.Nonce, req.Proof); err != nil {
		return denproto.JoinResponse{}, err
	}

	now := d.now()
	token := denproto.Random(denproto.TokenSize)
	codes := make([][]byte, denproto.RecoveryCodes)
	for i := range codes {
		codes[i] = denproto.Random(denproto.RecoveryCodeSize)
	}
	keyID := denproto.ID(ed25519.PublicKey(req.PublicKey))
	var member denproto.Member
	var retired, demoted []int64
	d.keys.Lock()
	defer d.keys.Unlock()
	err = d.tx(ctx, func(tx *sql.Tx) error {
		var inviteID int64
		var role string
		err := tx.QueryRowContext(ctx,
			`SELECT id, role FROM den_invites WHERE code_hash = ? AND expires_at > ? AND uses < max_uses`,
			denproto.Hash(req.Invite), now.UnixMilli()).Scan(&inviteID, &role)
		if errors.Is(err, sql.ErrNoRows) {
			return errInviteInvalid
		}
		if err != nil {
			return err
		}
		id, joinedAt, err := claimUsername(ctx, tx, username, req.Verifier)
		if err != nil {
			return err
		}
		if role == denproto.RoleOwner {
			// A den has one owner: whoever redeems an owner invite takes
			// over, and the owner before them stays on as a moderator.
			if demoted, err = demoteOwner(ctx, tx, now); err != nil {
				return err
			}
		}
		if id != 0 {
			if _, err := tx.ExecContext(ctx,
				`UPDATE den_members SET display_name = ?, role = ?, invite_id = ?, left_at = NULL WHERE id = ?`,
				displayName, role, inviteID, id); err != nil {
				return err
			}
			// Coming back with another seal is starting over: nothing opens
			// the copies of DM keys the old one sealed.
			var sealCheck []byte
			if err := tx.QueryRowContext(ctx, `SELECT seal_check FROM den_members WHERE id = ?`, id).Scan(&sealCheck); err != nil {
				return err
			}
			if !denproto.Equal(sealCheck, req.SealCheck) {
				if retired, err = resetSeal(ctx, tx, id, req.SealCheck, now.UnixMilli()); err != nil {
					return err
				}
			}
		} else {
			joinedAt = now.UnixMilli()
			res, err := tx.ExecContext(ctx,
				`INSERT INTO den_members (username, display_name, role, verifier_hash, joined_at, invite_id, seal_check) VALUES (?, ?, ?, ?, ?, ?, ?)`,
				username, displayName, role, denproto.Hash(req.Verifier), joinedAt, inviteID, []byte(req.SealCheck))
			if err != nil {
				return err
			}
			if id, err = res.LastInsertId(); err != nil {
				return err
			}
		}
		// Clients that kept the list of members get the joiner's record
		// with their next snapshot.
		if err := logMember(ctx, tx, id, now); err != nil {
			return err
		}
		// The den changed hands by an invite its machine made.
		for _, owner := range demoted {
			if err := d.audit(ctx, tx, auditLine{kind: denproto.AuditRoleChanged, member: owner, details: denproto.AuditDetails{
				Changes: []denproto.AuditChange{{Field: "role", From: denproto.RoleOwner, To: denproto.RoleModerator}},
				Owner:   denproto.FormatID(id)}}); err != nil {
				return err
			}
		}
		if _, err := tx.ExecContext(ctx,
			`INSERT INTO den_devices (key_id, member_id, public_key, label, created_at, last_seen_at) VALUES (?, ?, ?, ?, ?, ?)`,
			[]byte(keyID), id, []byte(req.PublicKey), label, now.UnixMilli(), now.UnixMilli()); err != nil {
			return denproto.Errorf(http.StatusBadRequest, denproto.CodeInvalidField, "that device key is already registered")
		}
		for _, code := range codes {
			if _, err := tx.ExecContext(ctx, `INSERT INTO den_recovery_codes (code_hash, member_id) VALUES (?, ?)`,
				denproto.Hash(code), id); err != nil {
				return err
			}
		}
		if _, err := tx.ExecContext(ctx, `UPDATE den_invites SET uses = uses + 1 WHERE id = ?`, inviteID); err != nil {
			return err
		}
		if err := insertSession(ctx, tx, token, id, keyID, now, now.Add(d.TokenLifetime)); err != nil {
			return err
		}
		member = denproto.Member{ID: strconv.FormatInt(id, 10), Username: username, DisplayName: displayName, Role: role, JoinedAt: joinedAt}
		return nil
	})
	if err != nil {
		return denproto.JoinResponse{}, err
	}
	if len(demoted) > 0 {
		d.audited()
	}
	shown := make([]string, len(codes))
	for i, code := range codes {
		shown[i] = denproto.FormatRecoveryCode(code)
	}
	d.log.Infof("Member %s joined", member.ID)
	if err := d.Hub.Publish(denproto.EventMemberJoined, member, Everyone); err != nil {
		return denproto.JoinResponse{}, err
	}
	for _, id := range demoted {
		d.log.Infof("Member %s is the owner now, and member %d a moderator", member.ID, id)
		m, err := d.Member(ctx, id)
		if err != nil {
			return denproto.JoinResponse{}, err
		}
		if err := d.Hub.Publish(denproto.EventMemberUpdated, m, Everyone); err != nil {
			return denproto.JoinResponse{}, err
		}
	}
	if err := d.publishKeys(ctx, retired...); err != nil {
		return denproto.JoinResponse{}, err
	}
	return denproto.JoinResponse{Member: member, Token: token, ExpiresAt: now.Add(d.TokenLifetime).UnixMilli(), RecoveryCodes: shown}, nil
}

// demoteOwner makes the den's owner a moderator within tx, as an owner
// invite is redeemed, and returns who it was. Moderators are staff too, so
// what they see stays the same.
func demoteOwner(ctx context.Context, tx *sql.Tx, now time.Time) ([]int64, error) {
	rows, err := tx.QueryContext(ctx, `SELECT id FROM den_members WHERE role = 'owner'`)
	if err != nil {
		return nil, err
	}
	var owners []int64
	for rows.Next() {
		var id int64
		if err := rows.Scan(&id); err != nil {
			rows.Close()
			return nil, err
		}
		owners = append(owners, id)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}
	for _, id := range owners {
		if _, err := tx.ExecContext(ctx, `UPDATE den_members SET role = 'moderator' WHERE id = ?`, id); err != nil {
			return nil, err
		}
		if err := logMember(ctx, tx, id, now); err != nil {
			return nil, err
		}
	}
	return owners, nil
}

var errUsernameTaken = denproto.Errorf(http.StatusConflict, denproto.CodeUsernameTaken, "that username is taken")

// claimUsername checks whether a joining member may take a username. It
// returns 0 for a free username, or the ID and first join time of the
// former member it belongs to, when the verifier proves the joiner is them.
// A wrong verifier gets the same answer as a taken name, so an invite
// can't be used to learn who used to be here. Nobody new takes the name
// staff's @everyone mentions everyone by: a member who had it from
// before keeps it, and comes back to it.
func claimUsername(ctx context.Context, tx *sql.Tx, username string, verifier []byte) (id, joinedAt int64, err error) {
	var hash []byte
	var left, banned sql.NullInt64
	err = tx.QueryRowContext(ctx, `SELECT id, verifier_hash, joined_at, left_at, banned_at FROM den_members WHERE username = ?`, username).
		Scan(&id, &hash, &joinedAt, &left, &banned)
	if errors.Is(err, sql.ErrNoRows) && username == denproto.Everyone {
		return 0, 0, errUsernameTaken
	}
	if errors.Is(err, sql.ErrNoRows) {
		return 0, 0, nil
	}
	if err != nil {
		return 0, 0, err
	}
	if banned.Valid {
		return 0, 0, denproto.Errorf(http.StatusForbidden, denproto.CodeBanned, "that username is banned from this den")
	}
	if !left.Valid || subtle.ConstantTimeCompare(hash, denproto.Hash(verifier)) != 1 {
		return 0, 0, errUsernameTaken
	}
	return id, joinedAt, nil
}

// Login starts a session for a registered device.
func (d *Den) Login(ctx context.Context, req denproto.LoginRequest) (denproto.SessionResponse, error) {
	if err := denproto.Size("key_id", req.KeyID, denproto.IDSize); err != nil {
		return denproto.SessionResponse{}, err
	}
	var memberID int64
	var pub []byte
	err := d.db.QueryRowContext(ctx, `SELECT member_id, public_key FROM den_devices WHERE key_id = ?`, []byte(req.KeyID)).
		Scan(&memberID, &pub)
	if errors.Is(err, sql.ErrNoRows) {
		// Spend the nonce anyway, so an unknown key can't probe with it.
		d.consumeNonce(req.Nonce)
		return denproto.SessionResponse{}, denproto.Errorf(http.StatusUnauthorized, denproto.CodeUnauthorized, "unknown device")
	}
	if err != nil {
		return denproto.SessionResponse{}, err
	}
	if err := d.checkProof(pub, req.Nonce, req.Proof); err != nil {
		return denproto.SessionResponse{}, err
	}
	now := d.now()
	token := denproto.Random(denproto.TokenSize)
	err = d.tx(ctx, func(tx *sql.Tx) error {
		if _, err := tx.ExecContext(ctx, `DELETE FROM den_sessions WHERE expires_at <= ?`, now.UnixMilli()); err != nil {
			return err
		}
		// Never before the key was made, whatever the clock did since: a
		// key seen before it was made is one that never signed in.
		if _, err := tx.ExecContext(ctx, `UPDATE den_devices SET last_seen_at = max(?, created_at) WHERE key_id = ?`, now.UnixMilli(), []byte(req.KeyID)); err != nil {
			return err
		}
		return insertSession(ctx, tx, token, memberID, req.KeyID, now, now.Add(d.TokenLifetime))
	})
	if err != nil {
		return denproto.SessionResponse{}, err
	}
	return denproto.SessionResponse{Token: token, ExpiresAt: now.Add(d.TokenLifetime).UnixMilli()}, nil
}

func insertSession(ctx context.Context, tx *sql.Tx, token []byte, member int64, keyID []byte, now, expires time.Time) error {
	_, err := tx.ExecContext(ctx,
		`INSERT INTO den_sessions (token_hash, member_id, key_id, created_at, expires_at) VALUES (?, ?, ?, ?, ?)`,
		denproto.Hash(token), member, keyID, now.UnixMilli(), expires.UnixMilli())
	return err
}

var errUnauthorized = denproto.Errorf(http.StatusUnauthorized, denproto.CodeUnauthorized, "missing, unknown or expired token")

// Authenticate returns the session a bearer token belongs to.
func (d *Den) Authenticate(ctx context.Context, token []byte) (*Session, error) {
	if len(token) != denproto.TokenSize {
		return nil, errUnauthorized
	}
	s := &Session{TokenHash: denproto.Hash(token)}
	var expires int64
	err := d.db.QueryRowContext(ctx, `
		SELECT s.member_id, s.key_id, s.expires_at, m.role
		FROM den_sessions s JOIN den_members m ON m.id = s.member_id
		WHERE s.token_hash = ? AND s.expires_at > ?`,
		s.TokenHash, d.now().UnixMilli()).Scan(&s.MemberID, &s.KeyID, &expires, &s.Role)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, errUnauthorized
	}
	if err != nil {
		return nil, err
	}
	s.ExpiresAt = time.UnixMilli(expires)
	return s, nil
}

// Renew extends a session by the token lifetime, given a fresh proof from
// its device.
func (d *Den) Renew(ctx context.Context, s *Session, nonce, proof []byte) (time.Time, error) {
	var pub []byte
	err := d.db.QueryRowContext(ctx, `SELECT public_key FROM den_devices WHERE key_id = ?`, s.KeyID).Scan(&pub)
	if errors.Is(err, sql.ErrNoRows) {
		return time.Time{}, denproto.Errorf(http.StatusForbidden, denproto.CodeKeyRevoked, "the device key was revoked")
	}
	if err != nil {
		return time.Time{}, err
	}
	if err := d.checkProof(pub, nonce, proof); err != nil {
		return time.Time{}, err
	}
	now := d.now()
	expires := now.Add(d.TokenLifetime)
	// A session renews on its socket for as long as that stays up, so its
	// device was last seen now, not at its sign-in.
	err = d.tx(ctx, func(tx *sql.Tx) error {
		res, err := tx.ExecContext(ctx, `UPDATE den_sessions SET expires_at = ? WHERE token_hash = ? AND expires_at > ?`,
			expires.UnixMilli(), s.TokenHash, now.UnixMilli())
		if err != nil {
			return err
		}
		if n, _ := res.RowsAffected(); n == 0 {
			return errUnauthorized
		}
		_, err = tx.ExecContext(ctx, `UPDATE den_devices SET last_seen_at = max(?, created_at) WHERE key_id = ?`, now.UnixMilli(), s.KeyID)
		return err
	})
	if err != nil {
		return time.Time{}, err
	}
	return expires, nil
}

// Logout ends a session and closes its sockets.
func (d *Den) Logout(ctx context.Context, s *Session) error {
	if _, err := d.db.ExecContext(ctx, `DELETE FROM den_sessions WHERE token_hash = ?`, s.TokenHash); err != nil {
		return err
	}
	d.sockets.closeSession(s.TokenHash, 1000, "logged out")
	return nil
}

// CreateInvite makes an invite. Moderators and the owner may.
func (d *Den) CreateInvite(ctx context.Context, s *Session, req denproto.InviteCreateRequest) (denproto.Invite, error) {
	if !IsStaff(s.Role) {
		return denproto.Invite{}, forbidden("only moderators and the owner create invites")
	}
	expiry := defaultInviteExpiry
	if req.ExpiresIn != 0 {
		expiry = time.Duration(req.ExpiresIn) * time.Second
	}
	if expiry < time.Minute || expiry > maxInviteExpiry {
		return denproto.Invite{}, denproto.Errorf(http.StatusBadRequest, denproto.CodeInvalidField, "expires_in must be a minute to 30 days")
	}
	uses := req.MaxUses
	if uses == 0 {
		uses = 1
	}
	if uses < 1 || uses > maxInviteUses {
		return denproto.Invite{}, denproto.Errorf(http.StatusBadRequest, denproto.CodeInvalidField, "max_uses must be 1 to %d", maxInviteUses)
	}
	now := d.now()
	code := denproto.Random(denproto.InviteCodeSize)
	var id int64
	err := d.tx(ctx, func(tx *sql.Tx) error {
		res, err := tx.ExecContext(ctx,
			`INSERT INTO den_invites (code_hash, role, created_by, created_at, expires_at, max_uses) VALUES (?, 'member', ?, ?, ?, ?)`,
			denproto.Hash(code), s.MemberID, now.UnixMilli(), now.Add(expiry).UnixMilli(), uses)
		if err != nil {
			return err
		}
		if id, err = res.LastInsertId(); err != nil {
			return err
		}
		return d.audit(ctx, tx, auditLine{kind: denproto.AuditInviteCreated, by: s.MemberID, details: denproto.AuditDetails{Ref: denproto.FormatID(id)}})
	})
	if err != nil {
		return denproto.Invite{}, err
	}
	d.audited()
	return denproto.Invite{
		ID: strconv.FormatInt(id, 10), Code: code, CreatedBy: denproto.FormatID(s.MemberID), CreatedAt: now.UnixMilli(),
		ExpiresAt: now.Add(expiry).UnixMilli(), MaxUses: uses,
	}, nil
}

// Invites lists the invites that can still be used, without their codes.
func (d *Den) Invites(ctx context.Context, s *Session) ([]denproto.Invite, error) {
	if !IsStaff(s.Role) {
		return nil, forbidden("only moderators and the owner manage invites")
	}
	rows, err := d.db.QueryContext(ctx, `
		SELECT id, created_by, created_at, expires_at, max_uses, uses FROM den_invites
		WHERE role = 'member' AND expires_at > ? AND uses < max_uses ORDER BY id`, d.now().UnixMilli())
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	invites := []denproto.Invite{}
	for rows.Next() {
		var inv denproto.Invite
		var id int64
		var by sql.NullInt64
		if err := rows.Scan(&id, &by, &inv.CreatedAt, &inv.ExpiresAt, &inv.MaxUses, &inv.Uses); err != nil {
			return nil, err
		}
		inv.ID = strconv.FormatInt(id, 10)
		if by.Valid {
			inv.CreatedBy = denproto.FormatID(by.Int64)
		}
		invites = append(invites, inv)
	}
	return invites, rows.Err()
}

// RevokeInvite deletes an invite.
func (d *Den) RevokeInvite(ctx context.Context, s *Session, id int64) error {
	if !IsStaff(s.Role) {
		return forbidden("only moderators and the owner manage invites")
	}
	err := d.tx(ctx, func(tx *sql.Tx) error {
		res, err := tx.ExecContext(ctx, `DELETE FROM den_invites WHERE id = ? AND role = 'member'`, id)
		if err != nil {
			return err
		}
		if n, _ := res.RowsAffected(); n == 0 {
			return denproto.Errorf(http.StatusNotFound, denproto.CodeNotFound, "no such invite")
		}
		return d.audit(ctx, tx, auditLine{kind: denproto.AuditInviteRevoked, by: s.MemberID, details: denproto.AuditDetails{Ref: denproto.FormatID(id)}})
	})
	if err != nil {
		return err
	}
	d.audited()
	return nil
}

func (d *Den) tx(ctx context.Context, fn func(*sql.Tx) error) error {
	tx, err := d.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	if err := fn(tx); err != nil {
		_ = tx.Rollback()
		return err
	}
	return tx.Commit()
}

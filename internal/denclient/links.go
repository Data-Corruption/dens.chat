package denclient

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"net/http"
	"slices"
	"strings"
	"time"

	"github.com/Data-Corruption/dens.chat/internal/denproto"
	"github.com/Data-Corruption/dens.chat/internal/platform/database/config"
	"github.com/Data-Corruption/dens.chat/internal/types"
	"github.com/Data-Corruption/dens.chat/internal/vault"
)

// The link. A member's devices share a link key and its count (see
// denproto's linkkey.go); each den the member links shows the key's public
// half on their record, with a proof, and keeps a copy of the key sealed
// for their other devices. This install holds one key, which changes only
// when a den's copy outranks it, at Reset link, or as the device makes its
// first; it remembers, for each den, what it last read or wrote there; and
// it has one answer, nil until the member gives it, while it reads and
// writes no den's row.
//
// Every write of a den's row goes through writeLink, one at a time a den:
// the pass at each snapshot, the settings' switch, Reset link and Start
// over everywhere. The reader counts two accounts in two dens as one person
// where both show one key, each with a proof that checks against the
// identity this device kept for the member, or the den's where it kept
// none.

// DefaultLinkRetry is how long a den whose row didn't read waits before
// it's read again.
const DefaultLinkRetry = time.Minute

// What a device remembers a den's answer as.
const (
	answerOn  = "on"
	answerOff = "off"
)

// The install's answer, as Manager.answer holds it.
const (
	answerUnset int32 = iota
	answerYes
	answerNo
)

var (
	// ErrLinkingAnswered refuses a second answer: each den's switch is in
	// the settings from then on.
	ErrLinkingAnswered = errors.New("linking is answered already; each den's switch is in the settings")
	// ErrLinkingUnanswered refuses what needs the install's answer first.
	ErrLinkingUnanswered = errors.New("answer whether to link your accounts first")

	errLinkOffline  = inputError(errors.New("This den is offline. Try again once it's connected."))
	errLinkOld      = inputError(errors.New("This den can't link accounts yet."))
	errLinkNoSeal   = inputError(errors.New("Enter your DM recovery key for this den first."))
	errLinkFinish   = inputError(errors.New("Finish starting over at this den first."))
	errLinkNotYet   = inputError(errors.New("This den can't be linked yet. Try again in a moment."))
	errLinkConflict = errors.New("the member's link row changed meanwhile")
	errLinkIdle     = errors.New("the link isn't kept at this den now")
)

// linkReadError is a row that didn't read, which the pass reads again
// later: a key's making waits on every connected den's read.
type linkReadError struct{ err error }

func (e *linkReadError) Error() string { return "read the member's link row: " + e.err.Error() }
func (e *linkReadError) Unwrap() error { return e.err }

// linkKept is what this device remembers of the member's link at a den,
// sealed in joined_dens.link: the den's answer, as last read or written;
// an off it has still to write there; the highest revision of the row it
// read or wrote; Start over everywhere still to finish there; and a Reset
// link that missed the den, which its pass makes as it connects.
type linkKept struct {
	Answer    string `json:"answer,omitempty"`
	OweOff    bool   `json:"owe_off,omitempty"`
	Revision  int64  `json:"revision,omitempty"`
	StartOver bool   `json:"start_over,omitempty"`
	OweReset  bool   `json:"owe_reset,omitempty"`
}

var linkKeyAD = []byte("vault.link_key")

func linkAD(denID []byte) []byte { return append([]byte("joined_dens.link:"), denID...) }

// loadLink opens what this device remembers of the link at a den, nothing
// where it kept none.
func loadLink(v *vault.Vault, denID, sealed []byte) (*linkKept, error) {
	k := &linkKept{}
	if sealed == nil {
		return k, nil
	}
	plain, err := v.Open(sealed, linkAD(denID))
	if err != nil {
		return nil, fmt.Errorf("open the link kept for a den: %w", err)
	}
	if err := json.Unmarshal(plain, k); err != nil {
		return nil, fmt.Errorf("read the link kept for a den: %w", err)
	}
	if (k.Answer != "" && k.Answer != answerOn && k.Answer != answerOff) || k.Revision < 0 {
		return nil, errors.New("the link kept for a den holds what no Dens writes")
	}
	return k, nil
}

func sealLink(v *vault.Vault, denID []byte, k linkKept) ([]byte, error) {
	plain, err := json.Marshal(k)
	if err != nil {
		return nil, err
	}
	return v.Seal(plain, linkAD(denID))
}

type execer interface {
	ExecContext(ctx context.Context, query string, args ...any) (sql.Result, error)
}

// storeLink keeps what this device remembers of the link at a den.
func storeLink(ctx context.Context, db execer, v *vault.Vault, denID []byte, k linkKept) error {
	sealed, err := sealLink(v, denID, k)
	if err != nil {
		return err
	}
	if _, err := db.ExecContext(ctx, `UPDATE joined_dens SET link = ? WHERE den_id = ?`, sealed, denID); err != nil {
		return fmt.Errorf("keep the link kept for a den: %w", err)
	}
	return nil
}

// loadLinkKey opens the install's link key and its count, nil and 0 while
// it holds none. The key is the seed and then the count, as eight bytes
// big-endian, as a den's copy holds them.
func loadLinkKey(ctx context.Context, db *sql.DB, v *vault.Vault) (*vault.Secret, int64, error) {
	var sealed []byte
	if err := db.QueryRowContext(ctx, `SELECT link_key FROM vault WHERE id = 1`).Scan(&sealed); err != nil {
		return nil, 0, fmt.Errorf("read the install's link key: %w", err)
	}
	if sealed == nil {
		return nil, 0, nil
	}
	plain, err := v.Open(sealed, linkKeyAD)
	if err != nil {
		return nil, 0, fmt.Errorf("open the install's link key: %w", err)
	}
	defer clear(plain)
	if len(plain) != denproto.LinkSeedSize+8 {
		return nil, 0, errors.New("the install's link key isn't one")
	}
	count := binary.BigEndian.Uint64(plain[denproto.LinkSeedSize:])
	if count < 1 || count > denproto.MaxLinkCount {
		return nil, 0, errors.New("the install's link key has a count past the ceiling")
	}
	key, err := vault.NewSecret(plain[:denproto.LinkSeedSize])
	if err != nil {
		return nil, 0, err
	}
	return key, int64(count), nil
}

// storeLinkKey keeps the install's link key and its count.
func storeLinkKey(ctx context.Context, db *sql.DB, v *vault.Vault, seed []byte, count int64) error {
	if len(seed) != denproto.LinkSeedSize || count < 1 || count > denproto.MaxLinkCount {
		return errors.New("a link key is a seed and a count of 1 to the ceiling")
	}
	plain := make([]byte, denproto.LinkSeedSize+8)
	defer clear(plain)
	copy(plain, seed)
	binary.BigEndian.PutUint64(plain[denproto.LinkSeedSize:], uint64(count))
	sealed, err := v.Seal(plain, linkKeyAD)
	if err != nil {
		return err
	}
	res, err := db.ExecContext(ctx, `UPDATE vault SET link_key = ? WHERE id = 1`, sealed)
	if err != nil {
		return fmt.Errorf("keep the install's link key: %w", err)
	}
	if n, _ := res.RowsAffected(); n != 1 {
		return errors.New("the vault isn't set up")
	}
	return nil
}

// loadLinking reads the install's answer and its key as the manager
// starts.
func (m *Manager) loadLinking(ctx context.Context) error {
	cfg, err := config.View(m.db)
	if err != nil {
		return err
	}
	if cfg.Linking != nil {
		m.setAnswer(*cfg.Linking)
	}
	key, count, err := loadLinkKey(ctx, m.db, m.v)
	if err != nil {
		return err
	}
	m.linkMu.Lock()
	m.linkKey, m.linkCount = key, count
	m.linkMu.Unlock()
	return nil
}

// closeLinkKey releases the install's key as the manager stops.
func (m *Manager) closeLinkKey() {
	m.linkMu.Lock()
	defer m.linkMu.Unlock()
	if m.linkKey != nil {
		m.linkKey.Close()
		m.linkKey, m.linkCount = nil, 0
	}
}

// answered returns the install's answer, and false until it's given.
func (m *Manager) answered() (on, given bool) {
	switch m.answer.Load() {
	case answerYes:
		return true, true
	case answerNo:
		return false, true
	}
	return false, false
}

func (m *Manager) setAnswer(on bool) {
	if on {
		m.answer.Store(answerYes)
	} else {
		m.answer.Store(answerNo)
	}
}

// AnswerLinking keeps the member's one answer to linking their accounts
// across dens, and has every den's row read and written by it. Off owes an
// off to every den the install is in, connected or not, kept with the
// answer in one transaction, so no den that opens is ever taken as on
// first.
func (m *Manager) AnswerLinking(ctx context.Context, on bool) error {
	m.mu.Lock()
	conns := slices.Clone(m.conns)
	m.mu.Unlock()
	// What a den remembers is kept by saveLink alone, which waits, so
	// none lands over the offs owed here.
	for _, c := range conns {
		c.linkSaving.Lock()
	}
	defer func() {
		for _, c := range conns {
			c.linkSaving.Unlock()
		}
	}()
	tx, err := m.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback() //nolint:errcheck // no-op after commit
	if _, err := config.UpdateTx(tx, func(cfg *types.Configuration) error {
		if cfg.Linking != nil {
			return ErrLinkingAnswered
		}
		cfg.Linking = &on
		return nil
	}); err != nil {
		return err
	}
	if !on {
		for _, c := range conns {
			c.mu.Lock()
			k := *c.j.link
			c.mu.Unlock()
			k.OweOff = true
			if err := storeLink(ctx, tx, m.v, c.j.denID, k); err != nil {
				return err
			}
		}
	}
	if err := tx.Commit(); err != nil {
		return err
	}
	if !on {
		for _, c := range conns {
			c.mu.Lock()
			c.j.link.OweOff = true
			c.mu.Unlock()
		}
	}
	m.setAnswer(on)
	m.log.Infof("Linking answered for the install")
	m.wakeLinks(nil)
	m.notify()
	return nil
}

// The row as a device classes it, by the table in docs/dev: off, on from a
// copy it opened, or no answer.
type linkClass int

const (
	rowNone linkClass = iota
	rowOff
	rowOn
)

// What a device writes to a den's row: nothing, off, its own key with a
// proof and a copy, or on with the count alone.
type linkWriteKind int

const (
	writeNothing linkWriteKind = iota
	writeOff
	writeOwn
	writeCount
)

// Who writes: the pass, the settings' switch on or off, or Reset link.
type linkMode int

const (
	modePass linkMode = iota
	modeOn
	modeOff
	modeReset
)

// linkFacts is what a decision on a den's row goes by: the row and what's
// remembered of the den; the install's answer; whether the device may sign
// with this den's seal; whether the row's copy opened here, holding the
// key its proof shows, and at what count; whether the proof checks against
// the identity this device makes now; and the install's key and count, nil
// with none.
type linkFacts struct {
	mode      linkMode
	row       denproto.Link
	kept      linkKept
	answer    bool
	sealed    bool
	opened    bool
	openKey   []byte
	openCount int64
	verifies  bool
	key       []byte
	count     int64
}

// linkDecision is what a device does with a row: how it classes it,
// whether the install takes the row's key, what it writes, whether it
// leaves the row as one it can't read, remembering nothing of it, and
// whether the row pays a reset owed there.
type linkDecision struct {
	class linkClass
	take  bool
	write linkWriteKind
	leave bool
	pays  bool
}

// classifyLink classes a row, trying the table's rows in order. No row at
// all reads as revision 0, which is no answer, never off.
func classifyLink(f linkFacts) linkClass {
	switch {
	case f.row.Revision > 0 && !f.row.Linked:
		return rowOff
	case f.row.Linked && f.row.Revision < f.kept.Revision:
		return rowNone
	case f.row.Linked && f.opened:
		return rowOn
	}
	return rowNone
}

// decisionMode is the mode a decision on a den's row is made in: a pass at
// a den a reset missed decides as Reset link does.
func decisionMode(mode linkMode, k linkKept) linkMode {
	if mode == modePass && k.OweReset {
		return modeReset
	}
	return mode
}

// decideLink decides what a device does with a den's row.
func decideLink(f linkFacts) linkDecision {
	d := linkDecision{class: classifyLink(f)}
	key, count := f.key, f.count
	if d.class == rowOn && (key == nil || denproto.LinkOutranks(f.openCount, f.openKey, count, key)) {
		d.take = true
		key, count = f.openKey, f.openCount
	}
	wants := f.kept.Answer
	if wants == "" {
		wants = answerOff
		if f.answer {
			wants = answerOn
		}
	}
	switch {
	case f.mode == modeOff:
		d.write = writeOff
		return d
	case f.kept.OweOff && f.mode != modeOn:
		if d.class != rowOff {
			d.write = writeOff
		}
		return d
	case d.class == rowOff:
		// Only the settings' switch turns an off row on.
		if f.mode == modeOn && f.sealed {
			d.write = writeOwn
		}
		return d
	case d.class == rowOn:
		if !bytes.Equal(key, f.openKey) || count != f.openCount || !f.verifies {
			d.write = writeOwn
		}
		return d
	}
	// An on row newer than the one remembered, which this device can't
	// open, may be another device of the member's turning the den on.
	newer := !f.sealed && f.row.Linked && f.row.Revision > f.kept.Revision
	switch {
	case newer && f.mode == modePass:
		// It's left alone, and remembered as it was, so a den can't have a
		// den kept apart taken as on once the key is typed.
		d.leave = true
	case newer && f.mode == modeReset && f.key != nil && f.row.Proof != nil && bytes.Equal(f.row.Proof.Key, f.key):
		// Another device of the member's wrote the install's key there.
		d.leave, d.pays = true, true
	case newer && f.mode == modeReset && wants == answerOff:
		// A den this device keeps apart and can't read: the row is another
		// device's on, which the copy settles once the key is typed here.
		d.leave = true
	case newer && f.mode == modeReset:
		// The count alone clears the old key's proof and leaves the switch
		// on.
		d.write = writeCount
	case wants == answerOff && f.mode != modeOn:
		d.write = writeOff
	case f.sealed:
		d.write = writeOwn
	case f.mode == modeReset:
		d.write = writeCount
	}
	return d
}

// maySign reports whether the device may open and sign with a den's seal:
// it holds one, and Start over everywhere doesn't wait there, where the
// seal is one a lost device may hold.
func (k linkKept) maySign(seal bool) bool { return seal && !k.StartOver }

// keptApart reports whether the device keeps the den apart, by an off it
// owes, by what it remembers or, remembering nothing, by the install's
// answer: a pass there would write no key.
func (k linkKept) keptApart(on bool) bool {
	return k.OweOff || k.Answer == answerOff || (k.Answer == "" && !on)
}

// settles reports whether the row holds the install's key with a proof
// that checks, as decided, which a write put off after isn't.
func (d linkDecision) settles(mode linkMode) bool {
	return d.class == rowOn && d.write == writeNothing && mode != modeOff
}

// signedBy is the decision where the den may not hold this device's
// identity for the member: with another, or none, it would refuse the
// proof; Reset link still clears the old one.
func (d linkDecision) signedBy(published bool, mode linkMode) linkDecision {
	if d.write == writeOwn && !published {
		d.write = writeNothing
		if mode == modeReset {
			d.write = writeCount
		}
	}
	return d
}

// withKey is the decision by the key the install holds once one was taken
// or made, with none where holds is false: the count alone needs one, and
// a row the count alone left on at the install's count holds nothing of
// the old key to clear, so the reset owed there is made.
func (d linkDecision) withKey(holds bool, count int64, owed bool, row denproto.Link) linkDecision {
	if d.write == writeCount && !holds {
		d.write = writeNothing
	}
	if owed && d.write == writeCount && row.Linked && row.Proof == nil && row.Count == count {
		d.write, d.pays = writeNothing, true
	}
	return d
}

// decided is what a device remembers of a den once it decided on its row,
// before any write: the row's revision, but for one it leaves; off from an
// off row, and on from a copy that opened; and a reset owed there as made
// where the row is settled, off, or pays it.
func (k linkKept) decided(d linkDecision, row denproto.Link, mode linkMode, settled bool) linkKept {
	if !d.leave {
		k.Revision = max(k.Revision, row.Revision)
	}
	switch {
	case d.class == rowOff && d.write == writeNothing && mode != modeOn:
		k.Answer, k.OweOff = answerOff, false
	case d.class == rowOn && d.write != writeOff:
		k.Answer = answerOn
	}
	if settled || d.class == rowOff || d.pays {
		k.OweReset = false
	}
	// The settings' switch turning the den on finds it on already.
	if settled && mode == modeOn {
		k.OweOff = false
	}
	return k
}

// landed is what a device remembers of a den once its write over row
// landed. What the den wrote is the revision it was asked to write over,
// and one more; its answer says no more than that. Any write that lands is
// the reset owed there.
func (k linkKept) landed(row denproto.Link, write linkWriteKind) linkKept {
	k.Revision = max(k.Revision, row.Revision+1)
	k.Answer, k.OweOff = answerOn, false
	if write == writeOff {
		k.Answer = answerOff
	}
	k.OweReset = false
	return k
}

// linkSeen is a connected den's row as last read, whether that was in this
// connection, and the count of the copy that opened there, 0 where none
// did.
type linkSeen struct {
	read   bool
	row    denproto.Link
	opened int64
}

// firstKeyFloor returns the highest clear count on the rows read at the
// connected dens, and false while one of those isn't read in its
// connection, or holds a copy that opened here and isn't taken yet. A
// clear count stands where it's 1 to the last, and counts for nothing past
// it.
func firstKeyFloor(seen []linkSeen) (int64, bool) {
	var floor int64
	for _, s := range seen {
		if !s.read {
			return 0, false
		}
		// A copy that opened is the member's key, which its den's pass takes.
		if s.opened > 0 {
			return 0, false
		}
		if s.row.Linked && s.row.Count >= 1 && s.row.Count <= denproto.MaxLinkCount {
			floor = max(floor, s.row.Count)
		}
	}
	return floor, true
}

// resetCount is the count Reset link's key takes: the one after that of
// the key that outranks, of the install's, nil with none, and those on the
// copies that opened at the dens read. A den alone sets a row's clear
// count, so it counts only where the install holds no key and no copy
// opened, as toward a first key's.
func resetCount(key []byte, count int64, seen []linkSeen) int64 {
	for _, s := range seen {
		if s.opened > 0 && s.row.Proof != nil && (key == nil || denproto.LinkOutranks(s.opened, s.row.Proof.Key, count, key)) {
			key, count = s.row.Proof.Key, s.opened
		}
	}
	if key == nil {
		for _, s := range seen {
			if s.row.Linked && s.row.Count >= 1 && s.row.Count <= denproto.MaxLinkCount {
				count = max(count, s.row.Count)
			}
		}
	}
	return denproto.NextLinkCount(count)
}

// linkWritten is a write made to a den's row: in which snapshot's
// connection, the switch, and the key and identity a proved one carried.
type linkWritten struct {
	gen      int64
	linked   bool
	key      string
	identity string
}

// repeats reports whether a pass would make the write its connection made
// last. One key and switch a den once a connection, taken or refused, so a
// den that keeps serving an old row is written once, not in a loop; a
// refusal for the den's rate limit isn't that write, and the pass tries it
// again after its wait.
func (w linkWritten) repeats(mode linkMode, write linkWriteKind, last linkWritten) bool {
	return mode == modePass && write != writeNothing && last == w
}

// linkResult is what one decision on a den's row came to: how the row
// was classed, what was written, whether the row held the install's key
// with a proof that checks already, whether it showed the install's key
// where this device can't check the proof, and whether a reset left it,
// a den this device keeps apart and can't read, for want of its key.
type linkResult struct {
	class    linkClass
	wrote    linkWriteKind
	settled  bool
	shown    bool
	needsKey bool
}

// linkConnectedLocked reports whether the den is connected and keeps link
// rows, as its last snapshot said. c.mu is held.
func (c *conn) linkConnectedLocked() bool { return c.ws != nil && c.den != nil && c.den.links }

// linkReadLocked reports whether the den's row was read in this
// snapshot's connection. c.mu is held.
func (c *conn) linkReadLocked() bool {
	gen := c.gen.Load()
	return gen != 0 && c.linkGen == gen
}

// linkStateLocked is the den's link as the dens list shows it. c.mu is
// held.
func (c *conn) linkStateLocked() string {
	if c.j.link == nil {
		return ""
	}
	on, given := c.m.answered()
	switch {
	case !given, c.state == StateRemoved, c.state == StateRevoked:
		return ""
	case c.ws != nil && c.den != nil && c.gen.Load() != 0 && !c.den.links:
		return "old"
	case c.j.link.StartOver:
		// The page asks for the den's password first.
		return ""
	case c.linkTaken:
		return "taken"
	case c.j.seal == nil && c.linkReadLocked() && c.linkRow.Linked && c.linkRow.Revision > c.j.link.Revision && !c.j.link.OweOff:
		// A row on that this device can't open, newer than it remembers,
		// whatever that was; an older one is a replay, and an off owed is
		// the member's own.
		return "key"
	}
	k := c.j.link
	switch {
	case k.OweOff || k.Answer == answerOff:
		return "off"
	case k.Answer == answerOn || (k.Answer == "" && on):
		if c.j.seal == nil {
			return "key"
		}
		// On is a row that shows a proof, as read or written in this
		// connection, not one the count alone left on; a den away, or not
		// read yet, shows what's remembered.
		if k.Answer == answerOn && (!c.linkReadLocked() || c.linkRow.Proof != nil) {
			return "on"
		}
	}
	return ""
}

// wakeLink has idWork run the link pass.
func (c *conn) wakeLink() {
	select {
	case c.linkDue <- struct{}{}:
	default:
	}
}

// wakeLinks runs the link pass at every den but one, as the install's key
// changes.
func (m *Manager) wakeLinks(except *conn) {
	m.mu.Lock()
	defer m.mu.Unlock()
	for _, c := range m.conns {
		if c != except {
			c.wakeLink()
		}
	}
}

// wakeWaiting runs the link pass again at the dens but one whose write
// waits for a key, once every connected den's row is read, as making one
// needs. Before then, two dens that wait would wake each other without
// end.
func (m *Manager) wakeWaiting(except *conn) {
	if _, read := m.linkFloor(); !read {
		return
	}
	m.mu.Lock()
	conns := slices.Clone(m.conns)
	m.mu.Unlock()
	for _, c := range conns {
		c.mu.Lock()
		waiting := c.linkWaiting
		c.mu.Unlock()
		if waiting && c != except {
			c.wakeLink()
		}
	}
}

// saveLink keeps what this device remembers of the den, as it is when
// the save runs, so an earlier save never lands over a later.
func (c *conn) saveLink(ctx context.Context) error {
	c.linkSaving.Lock()
	defer c.linkSaving.Unlock()
	c.mu.Lock()
	k := *c.j.link
	c.mu.Unlock()
	return storeLink(ctx, c.m.db, c.m.v, c.j.denID, k)
}

// linkPass is the pass at a den, which reads its row and writes what the
// table says, once its socket is up.
func (c *conn) linkPass(ctx context.Context) error {
	_, err := c.writeLink(ctx, modePass)
	return err
}

// writeLink is the one path every write of the den's row takes. It
// publishes the member's identity first, since a proved write needs the
// den to hold it, and one lock covers its read, decision and write. A row
// written meanwhile is read and decided again, three times at most.
func (c *conn) writeLink(ctx context.Context, mode linkMode) (linkResult, error) {
	if _, given := c.m.answered(); !given {
		return linkResult{}, errLinkIdle
	}
	c.mu.Lock()
	ready := c.linkConnectedLocked()
	c.mu.Unlock()
	if !ready {
		return linkResult{}, errLinkIdle
	}
	if err := c.publishIdentity(ctx); err != nil && ctx.Err() == nil {
		c.m.log.Warnf("publish this member's identity at a den: %v", logged(err))
	}
	c.linkMu.Lock()
	defer c.linkMu.Unlock()
	for range 3 {
		res, err := c.linkStep(ctx, mode)
		if errors.Is(err, errLinkConflict) {
			continue
		}
		return res, err
	}
	return linkResult{}, errors.New("the member's link row kept changing")
}

// linkRead is a den's row as read, with what this device made of it.
type linkRead struct {
	facts linkFacts
	// seed is the key the row's copy holds, where it opened; the caller
	// clears it.
	seed []byte
	me   int64
	// own is the identity the seal makes here, and published says the den
	// holds it for the member, without which a proved write is refused.
	own       denproto.Bytes
	published bool
}

// readLink reads the den's row and notes it for this connection, opening
// its copy where the device may. c.linkMu is held.
func (c *conn) readLink(ctx context.Context, mode linkMode) (linkRead, error) {
	var row denproto.Link
	if err := c.call(ctx, http.MethodGet, "/api/me/link", nil, &row); err != nil {
		return linkRead{}, &linkReadError{err}
	}
	gen := c.gen.Load()
	c.mu.Lock()
	me, _ := denproto.ParseID(c.meLocked())
	kept := *c.j.link
	sealed := kept.maySign(c.j.seal != nil)
	own := c.ownHashLocked()
	published := own != nil && c.profile.Member.Identity == own.String()
	c.mu.Unlock()
	r := linkRead{me: me, own: own, published: published}
	r.facts = linkFacts{mode: mode, row: row, kept: kept, sealed: sealed}
	r.facts.answer, _ = c.m.answered()
	// A den Start over everywhere hasn't reached still holds the seal a
	// lost device may hold, so nothing is opened or signed with it.
	if sealed && me > 0 && row.Linked && row.Proof != nil && row.Proof.Check() == nil {
		_ = c.useSeal(func(seal []byte) error {
			seed, count, err := denproto.OpenLinkCopy(seal, c.j.denID, me, row.Revision, row.Copy)
			if err != nil {
				return nil
			}
			if !bytes.Equal(denproto.LinkPublic(seed), row.Proof.Key) {
				clear(seed)
				return nil
			}
			r.seed = seed
			r.facts.opened, r.facts.openKey, r.facts.openCount = true, slices.Clone(row.Proof.Key), count
			return nil
		})
		r.facts.verifies = own != nil && row.Proof.Verify(c.j.denID, me, own)
	}
	opened := int64(0)
	if classifyLink(r.facts) == rowOn {
		opened = r.facts.openCount
	}
	c.mu.Lock()
	c.linkGen, c.linkRow, c.linkOpened = gen, row, opened
	c.mu.Unlock()
	// A den that waits for every row's read to make a key may go on now.
	c.m.wakeWaiting(c)
	return r, nil
}

// linkStep reads the den's row once, decides, and writes. c.linkMu is
// held.
func (c *conn) linkStep(ctx context.Context, mode linkMode) (linkResult, error) {
	r, err := c.readLink(ctx, mode)
	if err != nil {
		return linkResult{}, err
	}
	defer clear(r.seed)
	f, row := r.facts, r.facts.row
	gen := c.gen.Load()
	m := c.m
	owed := mode == modePass && f.kept.OweReset
	f.mode = decisionMode(mode, f.kept)

	m.linkMu.Lock()
	f.key, f.count = m.linkPublicLocked()
	d := decideLink(f)
	settled := d.settles(mode)
	changedKey, waiting := false, false
	if d.take {
		if err := m.keepKeyLocked(ctx, r.seed, f.openCount); err != nil {
			m.linkMu.Unlock()
			return linkResult{}, err
		}
		changedKey = true
		c.logf(true, "this install took the member's link key from its row")
	}
	d = d.signedBy(r.published, f.mode)
	if d.write == writeOwn && m.linkKey == nil {
		made, unread, err := m.makeKeyLocked(ctx)
		if err != nil {
			m.linkMu.Unlock()
			return linkResult{}, err
		}
		if made {
			changedKey = true
		} else {
			d.write, waiting = writeNothing, unread
		}
	}
	d = d.withKey(m.linkKey != nil, m.linkCount, owed, row)
	var w denproto.LinkWrite
	var what linkWritten
	switch d.write {
	case writeOff:
		w, what = denproto.LinkWrite{Revision: row.Revision}, linkWritten{gen: gen}
	case writeCount:
		w = denproto.LinkWrite{Revision: row.Revision, Linked: true, Count: m.linkCount}
		what = linkWritten{gen: gen, linked: true}
	case writeOwn:
		count := m.linkCount
		err = m.linkKey.Use(func(seed []byte) error {
			var err error
			w, err = c.provedWrite(row, seed, count, r.me)
			return err
		})
		what = linkWritten{gen: gen, linked: true, key: string(w.Key), identity: string(r.own)}
	}
	m.linkMu.Unlock()
	if changedKey {
		m.wakeLinks(c)
	}
	if err != nil {
		return linkResult{}, err
	}

	c.mu.Lock()
	before := c.linkStateLocked()
	keptBefore := *c.j.link
	k := c.j.link
	*k = k.decided(d, row, mode, settled)
	if settled {
		c.linkTaken = false
	}
	c.linkWaiting = waiting
	skip := what.repeats(mode, d.write, c.linkWrote)
	c.mu.Unlock()
	res := linkResult{class: d.class, settled: settled, shown: d.pays, needsKey: d.leave && !d.pays && f.mode == modeReset}
	if d.write == writeNothing || skip {
		c.linkChanged(ctx, before, keptBefore)
		// The switch says so where it turned nothing on, rather than show on
		// over a row the next pass reads as off.
		if mode == modeOn && !settled {
			return res, errLinkNotYet
		}
		return res, nil
	}

	var wrote denproto.Link
	err = c.call(ctx, http.MethodPut, "/api/me/link", w, &wrote)
	if denproto.IsCode(err, denproto.CodeEditConflict) {
		c.linkChanged(ctx, before, keptBefore)
		return res, errLinkConflict
	}
	var perr *denproto.Error
	c.mu.Lock()
	// A refusal for the den's rate limit passes, so the write is tried
	// again on this connection, after the pass's wait.
	if err == nil || errors.As(err, &perr) && !denproto.IsCode(err, denproto.CodeRateLimited) {
		c.linkWrote = what
	}
	switch {
	case err == nil:
		*k = k.landed(row, d.write)
		c.linkRow = wrote
		c.linkTaken = false
	case denproto.IsCode(err, denproto.CodeLinkTaken):
		c.linkTaken = true
	}
	c.mu.Unlock()
	c.linkChanged(ctx, before, keptBefore)
	if err != nil {
		if perr != nil {
			c.logf(true, "it refused this member's link row (%s)", ShownCode(perr))
		}
		return res, err
	}
	c.logf(false, "this member's link row was written")
	res.wrote = d.write
	return res, nil
}

// linkChanged keeps what the device remembers of the den where it
// changed, and tells the pages where its link shows otherwise.
func (c *conn) linkChanged(ctx context.Context, before string, keptBefore linkKept) {
	c.mu.Lock()
	after, kept := c.linkStateLocked(), *c.j.link
	c.mu.Unlock()
	if kept != keptBefore {
		if err := c.saveLink(ctx); err != nil {
			c.m.log.Errorf("keep this member's link at a den: %v", err)
		}
	}
	if after != before {
		c.m.notify()
	}
}

// provedWrite is the den's row with the install's key: its public half,
// the link key's signature and the identity's, and the copy, sealed for
// the revision the den writes it at.
func (c *conn) provedWrite(row denproto.Link, seed []byte, count, me int64) (denproto.LinkWrite, error) {
	w := denproto.LinkWrite{Revision: row.Revision, Linked: true, Count: count, Key: denproto.LinkPublic(seed)}
	if err := c.ownIdentity(func(k *denproto.IdentityKeys) error {
		var err error
		if w.LinkSig, err = denproto.SignLinkClaim(seed, c.j.denID, me, k.Public().Hash()); err != nil {
			return err
		}
		w.IDSig, err = k.SignLink(c.j.denID, me, w.Key)
		return err
	}); err != nil {
		return w, err
	}
	err := c.useSeal(func(seal []byte) error {
		var err error
		w.Copy, err = denproto.SealLinkCopy(seal, c.j.denID, me, row.Revision+1, seed, count)
		return err
	})
	return w, err
}

// linkPublicLocked returns the install's key's public half and its count,
// nil with none. m.linkMu is held.
func (m *Manager) linkPublicLocked() ([]byte, int64) {
	if m.linkKey == nil {
		return nil, 0
	}
	var pub []byte
	_ = m.linkKey.Use(func(seed []byte) error {
		pub = denproto.LinkPublic(seed)
		return nil
	})
	return pub, m.linkCount
}

// keepKeyLocked makes a key the install's, kept in the vault before it's
// used. m.linkMu is held.
func (m *Manager) keepKeyLocked(ctx context.Context, seed []byte, count int64) error {
	key, err := vault.NewSecret(seed)
	if err != nil {
		return err
	}
	if err := storeLinkKey(ctx, m.db, m.v, seed, count); err != nil {
		key.Close()
		return err
	}
	if m.linkKey != nil {
		m.linkKey.Close()
	}
	m.linkKey, m.linkCount = key, count
	return nil
}

// makeKeyLocked makes the install's first key where the rules let it:
// every connected den that keeps link rows read in its snapshot's
// connection, at the count after the highest on those rows that aren't
// off, round the circle. It reports whether it made one, and whether a
// den's row is still to read. m.linkMu is held.
func (m *Manager) makeKeyLocked(ctx context.Context) (made, unread bool, err error) {
	floor, read := m.linkFloor()
	if !read {
		return false, true, nil
	}
	seed := denproto.NewLinkSeed()
	defer clear(seed)
	if err := m.keepKeyLocked(ctx, seed, denproto.NextLinkCount(floor)); err != nil {
		return false, false, err
	}
	m.log.Infof("Made this install's link key")
	return true, false, nil
}

// linkFloor returns the highest clear count on the rows read at the
// connected dens that keep link rows, and false while one of those isn't
// read in its snapshot's connection, or holds a copy that opened here and
// isn't taken yet. A clear count stands where it's 1 to the last, and
// counts for nothing past it.
func (m *Manager) linkFloor() (int64, bool) {
	m.mu.Lock()
	conns := slices.Clone(m.conns)
	m.mu.Unlock()
	var seen []linkSeen
	for _, c := range conns {
		c.mu.Lock()
		if c.linkConnectedLocked() {
			seen = append(seen, linkSeen{read: c.linkReadLocked(), row: c.linkRow, opened: c.linkOpened})
		}
		c.mu.Unlock()
	}
	return firstKeyFloor(seen)
}

// holdsKey reports whether the install holds a link key.
func (m *Manager) holdsKey() bool {
	m.linkMu.Lock()
	defer m.linkMu.Unlock()
	return m.linkKey != nil
}

// passUnread runs the pass at each connected den that keeps link rows and
// wasn't read in its snapshot's connection, as making a key needs: a copy
// that opens there is the member's key, taken rather than made over.
func (m *Manager) passUnread(ctx context.Context, except *conn) {
	m.mu.Lock()
	conns := slices.Clone(m.conns)
	m.mu.Unlock()
	for _, c := range conns {
		c.mu.Lock()
		due := c != except && c.linkConnectedLocked() && !c.linkReadLocked()
		c.mu.Unlock()
		if !due {
			continue
		}
		var refused *denproto.Error
		if _, err := c.writeLink(ctx, modePass); err != nil && !errors.As(err, &refused) && ctx.Err() == nil {
			c.m.log.Warnf("keep this member's link at a den: %v", logged(err))
		}
	}
}

// SetDenLink turns the member's link at a den on or off, the settings'
// switch: off is one write of the switch there, and on the proved write,
// the only one that turns an off row on. It returns the den's link as the
// dens list shows it.
func (m *Manager) SetDenLink(ctx context.Context, denID string, on bool) (string, error) {
	c, err := m.find(denID)
	if err != nil {
		return "", err
	}
	if _, given := m.answered(); !given {
		return "", ErrLinkingUnanswered
	}
	c.mu.Lock()
	connected := c.ws != nil && c.den != nil && c.gen.Load() != 0
	links := connected && c.den.links
	seal, flagged := c.j.seal != nil, c.j.link.StartOver
	c.mu.Unlock()
	switch {
	case !connected:
		return "", errLinkOffline
	case !links:
		return "", errLinkOld
	case on && !seal:
		return "", errLinkNoSeal
	case on && flagged:
		return "", errLinkFinish
	}
	mode := modeOff
	if on {
		mode = modeOn
		// A key is made only once every connected den's row is read.
		if !m.holdsKey() {
			m.passUnread(ctx, c)
		}
	}
	if _, err := c.writeLink(ctx, mode); err != nil && !denproto.IsCode(err, denproto.CodeLinkTaken) {
		if errors.Is(err, errLinkIdle) {
			return "", errLinkOffline
		}
		return "", err
	}
	return c.status().Link, nil
}

// LinkReset is what Reset link did: the dens it wrote the new key at with
// its proof, those where it cleared the proof and kept the switch on for
// want of the den's recovery key, those it would have written and didn't,
// offline or refused, which the pass resets as they connect, and those it
// left, kept apart here, where another device's on can't be read without
// the den's recovery key, whose copy settles them once it's typed.
type LinkReset struct {
	Reached  []string `json:"reached"`
	Cleared  []string `json:"cleared"`
	Missed   []string `json:"missed"`
	NeedsKey []string `json:"needs_key"`
}

// ResetLink makes the install a new link key, at the count after that of
// the key that outranks, of the install's and those on the copies that
// opened on the connected dens' rows, kept in the vault before any write,
// and writes it at each connected den whose row isn't off. A den alone
// sets a row's clear count, so it counts only where the install holds no
// key and no copy opened, as toward a first key's. Each den it misses owes
// a reset, which its pass makes.
func (m *Manager) ResetLink(ctx context.Context) (LinkReset, error) {
	out := LinkReset{Reached: []string{}, Cleared: []string{}, Missed: []string{}, NeedsKey: []string{}}
	on, given := m.answered()
	if !given {
		return out, ErrLinkingUnanswered
	}
	m.mu.Lock()
	conns := slices.Clone(m.conns)
	m.mu.Unlock()
	var live, missed []*conn
	for _, c := range conns {
		c.mu.Lock()
		connected := c.linkConnectedLocked()
		old := c.den != nil && c.gen.Load() != 0 && !c.den.links
		k := *c.j.link
		c.mu.Unlock()
		if connected {
			c.linkMu.Lock()
			r, err := c.readLink(ctx, modeReset)
			c.linkMu.Unlock()
			clear(r.seed)
			if err == nil {
				live = append(live, c)
				continue
			}
			c.m.log.Warnf("read this member's link row at a den: %v", logged(err))
			missed = append(missed, c)
			continue
		}
		// A den away is missed where its pass would write the new key.
		if old || k.keptApart(on) || gone(c) {
			continue
		}
		missed = append(missed, c)
	}
	m.linkMu.Lock()
	key, count := m.linkPublicLocked()
	seen := make([]linkSeen, 0, len(live))
	for _, c := range live {
		c.mu.Lock()
		seen = append(seen, linkSeen{read: true, row: c.linkRow, opened: c.linkOpened})
		c.mu.Unlock()
	}
	seed := denproto.NewLinkSeed()
	err := m.keepKeyLocked(ctx, seed, resetCount(key, count, seen))
	clear(seed)
	m.linkMu.Unlock()
	if err != nil {
		return out, err
	}
	m.log.Infof("Reset this install's link key")
	for _, c := range live {
		res, err := c.writeLink(ctx, modeReset)
		den := c.j.denID.String()
		switch {
		case err != nil:
			if ctx.Err() == nil {
				c.m.log.Warnf("write this member's link row at a den: %v", logged(err))
			}
			missed = append(missed, c)
		case res.wrote == writeOwn, res.settled, res.shown:
			// A pass the new key woke, here or on another of the member's
			// devices, may have written it there first.
			out.Reached = append(out.Reached, den)
		case res.wrote == writeCount:
			// The pass writes the key there once the device may sign: the
			// switch stays on, which it remembers.
			out.Cleared = append(out.Cleared, den)
		case res.needsKey:
			out.NeedsKey = append(out.NeedsKey, den)
		}
	}
	for _, c := range missed {
		out.Missed = append(out.Missed, c.j.denID.String())
		c.mu.Lock()
		owed := c.j.link.OweReset
		c.j.link.OweReset = true
		c.mu.Unlock()
		if !owed {
			if err := c.saveLink(ctx); err != nil {
				m.log.Errorf("keep this member's link at a den: %v", err)
			}
		}
	}
	m.wakeLinks(nil)
	return out, nil
}

// resetLine says why Reset link failed, in the page's words.
func resetLine(err error) string {
	var input *InputError
	if errors.As(err, &input) {
		return input.Error()
	}
	return "Your link wasn't reset. Press Reset link once your dens are connected."
}

// StartOverDen is how Start over everywhere went at one den: done, or a
// line saying why not.
type StartOverDen struct {
	DenID string `json:"den_id"`
	Done  bool   `json:"done"`
	Error string `json:"error,omitempty"`
}

// StartedOverEverywhere is what Start over everywhere did: the member's
// new DM recovery key, shown once; each den; and the Reset link it ran.
type StartedOverEverywhere struct {
	Seal  string         `json:"seal"`
	Dens  []StartOverDen `json:"dens"`
	Reset LinkReset      `json:"reset"`
	// ResetError is a line for the page where the reset failed.
	ResetError string `json:"reset_error,omitempty"`
}

// StartOverEverywhere starts the member over at every den with one new DM
// seal, for a lost device: each connected den with a password given, by
// its own Start over, on its password. A den offline, without a password
// or refusing it waits, flagged on this device, until it's finished with
// the install's seal. With none done nothing changes; otherwise the
// install's seal becomes the new one and Reset link runs.
func (m *Manager) StartOverEverywhere(ctx context.Context, passwords map[string]string) (StartedOverEverywhere, error) {
	m.mu.Lock()
	conns := slices.Clone(m.conns)
	m.mu.Unlock()
	seal := denproto.NewSeal()
	defer clear(seal)
	out := StartedOverEverywhere{Dens: []StartOverDen{}, Reset: LinkReset{Reached: []string{}, Cleared: []string{}, Missed: []string{}, NeedsKey: []string{}}}
	done := map[*conn]bool{}
	for _, c := range conns {
		if gone(c) {
			continue
		}
		d := StartOverDen{DenID: c.j.denID.String()}
		password := passwords[d.DenID]
		c.mu.Lock()
		connected := c.ws != nil && c.den != nil
		c.mu.Unlock()
		switch {
		case !connected:
			d.Error = "This den is offline. Finish once it's connected."
		case password == "":
			d.Error = "No password was given for this den."
		default:
			if _, err := c.startOver(ctx, seal, password); err != nil {
				d.Error = startOverLine(err)
			} else {
				d.Done = true
			}
		}
		if d.Done {
			done[c] = true
			if len(done) == 1 {
				// From the first den on, the install's seal and the flags of
				// the dens still to start over are kept before any other, so
				// a stop between dens leaves each to finish.
				if err := m.flagStartOver(ctx, seal, conns, c); err != nil {
					return out, err
				}
			}
		}
		out.Dens = append(out.Dens, d)
	}
	if len(done) == 0 {
		if len(out.Dens) == 1 && out.Dens[0].Error != "" {
			return StartedOverEverywhere{}, inputError(errors.New(out.Dens[0].Error))
		}
		return StartedOverEverywhere{}, inputError(errors.New("No den started over. Check each den's password, and that it's connected."))
	}
	m.log.Infof("Started over with a new DM seal at %d of %d dens", len(done), len(out.Dens))
	// The seal is shown whatever the reset comes to: it's shown once, and
	// the dens started over check it already.
	if _, given := m.answered(); given {
		if reset, err := m.ResetLink(ctx); err != nil {
			m.log.Errorf("Reset the link after starting over everywhere: %v", logged(err))
			out.ResetError = resetLine(err)
		} else {
			out.Reset = reset
		}
	}
	out.Seal = denproto.FormatSeal(seal)
	return out, nil
}

// flagStartOver makes seal the install's and flags every den but the one
// done that Start over everywhere hasn't reached yet.
func (m *Manager) flagStartOver(ctx context.Context, seal []byte, conns []*conn, done *conn) error {
	if err := setInstallSeal(ctx, m.db, m.v, seal); err != nil {
		return err
	}
	for _, c := range conns {
		if c == done || gone(c) {
			continue
		}
		c.mu.Lock()
		c.j.link.StartOver = true
		c.mu.Unlock()
		if err := c.saveLink(ctx); err != nil {
			return err
		}
	}
	m.notify()
	return nil
}

// startOverLine says why a den didn't start over, in the page's words.
func startOverLine(err error) string {
	var perr *denproto.Error
	switch {
	case denproto.IsCode(err, denproto.CodeWrongPassword):
		return "That isn't your den password."
	case errors.As(err, &perr):
		if msg, ok := ExplainStatus(perr); ok {
			return msg
		}
		return "The den refused it (" + ShownCode(perr) + ")."
	}
	return Explain(err)
}

// FinishStartOver starts the member over at a den Start over everywhere
// flagged, with the install's seal, on that den's password.
func (m *Manager) FinishStartOver(ctx context.Context, denID, password string) error {
	c, err := m.find(denID)
	if err != nil {
		return err
	}
	c.mu.Lock()
	flagged := c.j.link.StartOver
	c.mu.Unlock()
	if !flagged {
		return inputError(errors.New("Starting over is finished at this den already."))
	}
	seal, err := installSeal(ctx, m.db, m.v)
	if err != nil {
		return err
	}
	if seal == nil {
		return errors.New("the install holds no DM seal to finish with")
	}
	defer clear(seal)
	if _, err := c.startOver(ctx, seal, password); err != nil {
		return err
	}
	m.log.Infof("Finished starting over at a den")
	m.resetAfterStartOver(ctx)
	return nil
}

// resetAfterStartOver resets the link once Start over everywhere waits at
// no den: until the last was finished, a device still holding its old seal
// there could read the new key from a copy another of the member's devices
// wrote there.
func (m *Manager) resetAfterStartOver(ctx context.Context) {
	if _, given := m.answered(); !given || m.startOverWaits() {
		return
	}
	if _, err := m.ResetLink(ctx); err != nil {
		m.log.Errorf("Reset the link after starting over everywhere: %v", logged(err))
	}
}

// startOverWaits reports whether Start over everywhere waits to finish at
// a den.
func (m *Manager) startOverWaits() bool {
	m.mu.Lock()
	conns := slices.Clone(m.conns)
	m.mu.Unlock()
	for _, c := range conns {
		c.mu.Lock()
		waits := c.j.link.StartOver
		c.mu.Unlock()
		if waits && !gone(c) {
			return true
		}
	}
	return false
}

// LinkedAccount is one of a person's accounts, in a den.
type LinkedAccount struct {
	DenID    string `json:"den_id"`
	MemberID string `json:"member_id"`
}

// linkVerdict is what a member's proof came to, checked against an
// identity, both kept as they were.
type linkVerdict struct {
	identity, proof string
	ok              bool
}

// relinkLocked checks the proofs of the den's members, or those named,
// against the identity this device kept for each, or the den's where it
// kept none, and keeps the key of each that checks. The member's own
// account, one who left, and one whose keys changed since this member
// verified them, until they compare again or send anyway, count for
// nothing. A proof is checked again only where it or the identity changed.
// It reports whether what it keeps changed. c.mu is held.
func (c *conn) relinkLocked(members ...string) bool {
	if c.den == nil {
		changed := len(c.linked) > 0
		c.linked, c.linkVerdicts = nil, nil
		return changed
	}
	if c.linked == nil {
		c.linked = map[string]string{}
	}
	if c.linkVerdicts == nil {
		c.linkVerdicts = map[string]linkVerdict{}
	}
	if members == nil {
		for id := range c.den.members {
			members = append(members, id)
		}
		for id := range c.linkVerdicts {
			if _, ok := c.den.members[id]; !ok {
				members = append(members, id)
			}
		}
	}
	me := c.meLocked()
	changed := false
	for _, id := range members {
		key := ""
		m, ok := c.den.members[id]
		k := c.ids.Record.Members[id]
		// A den that gave a verified member new keys would link them to a
		// key of its own.
		held := k != nil && k.Held && !k.letGo()
		if ok && id != me && m.LeftAt == 0 && m.Link != nil && !held {
			identity := m.IdentityHash()
			if k != nil {
				identity = k.Hash
			}
			p := m.Link
			proof := string(p.Key) + string(p.LinkSig) + string(p.IDSig) + string(p.Maker.KEMHash) + string(p.Maker.Sig)
			v, seen := c.linkVerdicts[id]
			if !seen || v.identity != string(identity) || v.proof != proof {
				v = linkVerdict{identity: string(identity), proof: proof}
				if member, err := denproto.ParseID(id); err == nil {
					v.ok = verifyLinkProof(*p, c.j.denID, member, identity)
				}
				c.linkVerdicts[id] = v
			}
			if v.ok {
				key = string(p.Key)
			}
		} else {
			delete(c.linkVerdicts, id)
		}
		if c.linked[id] != key {
			changed = true
			if key == "" {
				delete(c.linked, id)
			} else {
				c.linked[id] = key
			}
		}
	}
	return changed
}

// verifyLinkProof checks a member's proof, a seam the tests count calls
// through.
var verifyLinkProof = func(p denproto.LinkProof, denID []byte, member int64, identity []byte) bool {
	return p.Verify(denID, member, identity)
}

// groupPeople counts accounts in two or more dens that show one key as
// one person. Within a den, a key on two accounts counts for neither.
func groupPeople(dens map[string]map[string]string) [][]LinkedAccount {
	byKey := map[string][]LinkedAccount{}
	for den, linked := range dens {
		count := map[string]int{}
		for _, key := range linked {
			count[key]++
		}
		for member, key := range linked {
			if count[key] == 1 {
				byKey[key] = append(byKey[key], LinkedAccount{DenID: den, MemberID: member})
			}
		}
	}
	groups := [][]LinkedAccount{}
	for _, accounts := range byKey {
		if len(accounts) < 2 {
			continue
		}
		slices.SortFunc(accounts, compareAccounts)
		groups = append(groups, accounts)
	}
	slices.SortFunc(groups, func(a, b []LinkedAccount) int { return compareAccounts(a[0], b[0]) })
	return groups
}

func compareAccounts(a, b LinkedAccount) int {
	if c := strings.Compare(a.DenID, b.DenID); c != 0 {
		return c
	}
	return compareIDs(a.MemberID, b.MemberID)
}

// regroup counts the people across the dens again, from each den's
// checked proofs, and tells the pages where that changed. A den this
// device is out of counts for nothing.
func (m *Manager) regroup() {
	m.mu.Lock()
	conns := slices.Clone(m.conns)
	m.mu.Unlock()
	dens := map[string]map[string]string{}
	for _, c := range conns {
		c.mu.Lock()
		if c.den != nil && c.state != StateRemoved && c.state != StateRevoked && len(c.linked) > 0 {
			dens[c.j.denID.String()] = maps.Clone(c.linked)
		}
		c.mu.Unlock()
	}
	groups := groupPeople(dens)
	m.peopleMu.Lock()
	changed := !slices.EqualFunc(groups, m.people, func(a, b []LinkedAccount) bool { return slices.Equal(a, b) })
	m.people = groups
	m.peopleMu.Unlock()
	if changed {
		m.notify()
	}
}

// People lists the accounts the reader counts as one person, each list
// one person's accounts in two or more dens, in a stable order.
func (m *Manager) People() [][]LinkedAccount {
	m.peopleMu.Lock()
	defer m.peopleMu.Unlock()
	out := make([][]LinkedAccount, 0, len(m.people))
	for _, g := range m.people {
		out = append(out, slices.Clone(g))
	}
	return out
}

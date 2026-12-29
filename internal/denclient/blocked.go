package denclient

import (
	"cmp"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"slices"

	"github.com/Data-Corruption/dens.chat/internal/denproto"
)

// Blocking. Whom a member blocked at a den is what their own Dens shows
// them, kept in their record (see identities.go), so it reaches their
// other devices with the record's hourly write and nothing asks the den
// for it. Neither the den nor the member blocked is told.

// maxBlocked is the most entries a block adds to: a block that would make
// one more is refused. A merge takes what it's given past it, and nothing
// is ever dropped to make room, since a dropped unblock would let an older
// device's block stand again.
const maxBlocked = 2000

// maxBlockedAt bounds an entry's time as it's read, so the millisecond
// past it, which a later choice takes, is always a time too.
const maxBlockedAt = 1 << 53

// blockEntry is the member's last choice about another: whether they're
// blocked, and when, by the clock of the device that chose. An unblock is
// kept, or an older copy would block again.
type blockEntry struct {
	At int64 `json:"at"`
	On bool  `json:"on"`
}

// over reports whether an entry stands over another for the same member:
// the later does, and of two of one time the block.
func (b blockEntry) over(o blockEntry) bool {
	return b.At > o.At || (b.At == o.At && b.On && !o.On)
}

func (r *identityRecord) blocks(member string) bool { return r.Blocked[member].On }

// mergeBlocked takes in another copy's entries, each member's the one that
// stands over the other. It returns the members who are blocked now and
// weren't, and whether any entry changed.
func (r *identityRecord) mergeBlocked(theirs map[string]blockEntry) (added []string, changed bool) {
	for id, t := range theirs {
		ours, have := r.Blocked[id]
		if !validID(id) || t.At <= 0 || t.At > maxBlockedAt || (have && !t.over(ours)) {
			continue
		}
		r.setBlocked(id, t)
		changed = true
		if t.On && !ours.On {
			added = append(added, id)
		}
	}
	return added, changed
}

func (r *identityRecord) setBlocked(member string, e blockEntry) {
	if r.Blocked == nil {
		r.Blocked = map[string]blockEntry{}
	}
	r.Blocked[member] = e
}

// blockedLocked lists whom the member blocked, latest first. The caller
// holds c.mu.
func (c *conn) blockedLocked() []string {
	out := []string{}
	for id, b := range c.ids.Record.Blocked {
		if b.On {
			out = append(out, id)
		}
	}
	slices.SortFunc(out, func(a, b string) int {
		return cmp.Or(cmp.Compare(c.ids.Record.Blocked[b].At, c.ids.Record.Blocked[a].At), compareIDs(a, b))
	})
	return out
}

// EventBlocked is the page's event with whom the member blocked at a den,
// as View lists them, whenever that changes.
const EventBlocked = "blocked"

// blockedChanged tells the pages whom the member blocked now, and takes
// back what shows of those just blocked.
func (c *conn) blockedChanged(added []string) {
	c.mu.Lock()
	page := c.blockedLocked()
	marked := c.remarkLocked()
	c.mu.Unlock()
	den := c.j.denID.String()
	if e, err := denproto.NewEvent(EventBlocked, 0, page); err == nil {
		c.m.publish(PageEvent{DenID: den, Events: []denproto.Event{e}})
	}
	if c.m.Notices != nil {
		for _, id := range added {
			c.m.Notices.Blocked(den, id)
		}
	}
	if marked {
		c.m.notify()
	}
}

// keptBlocks is whom the member blocked here, for a sign-in that takes
// this connection's place as member: the den may not hold a block made
// since the last write. Another account's are its own.
func (c *conn) keptBlocks(member string) *keptIdentities {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.meLocked() != member || len(c.ids.Record.Blocked) == 0 {
		return nil
	}
	k := newKept()
	k.Record.Blocked = maps.Clone(c.ids.Record.Blocked)
	return k
}

// SetBlocked blocks a member at a den, or unblocks them, on this device at
// once, and with them each account the member put together with theirs. No
// den is asked anything: each den's record takes its entry with the next
// hourly write.
func (m *Manager) SetBlocked(ctx context.Context, denID, memberID string, on bool) error {
	if !validID(memberID) {
		return errNoAccount
	}
	c, err := m.find(denID)
	if err != nil {
		return err
	}
	people, err := m.People(ctx)
	if err != nil {
		return err
	}
	at := LinkedAccount{DenID: c.j.denID.String(), MemberID: memberID}
	accounts := []LinkedAccount{at}
	if i := slices.IndexFunc(people, func(p []LinkedAccount) bool { return slices.Contains(p, at) }); i >= 0 {
		accounts = people[i]
	}
	m.recordMu.Lock()
	changed, err := m.setBlocked(ctx, accounts, at, on)
	m.recordMu.Unlock()
	if err != nil {
		return err
	}
	for _, b := range changed {
		var added []string
		if on {
			added = []string{b.member}
		}
		b.c.blockedChanged(added)
	}
	return nil
}

// blockChange is one account's entry as SetBlocked changes it.
type blockChange struct {
	c      *conn
	member string
	was    blockEntry
	had    bool
	entry  blockEntry
}

// setBlocked sets the entries of accounts and keeps every den's record in
// one write, or changes none. at is the account the member chose, which
// must be one they can block. The caller holds m.recordMu.
func (m *Manager) setBlocked(ctx context.Context, accounts []LinkedAccount, at LinkedAccount, on bool) (changed []blockChange, err error) {
	undo := func() {
		for _, b := range changed {
			b.c.mu.Lock()
			// A merge meanwhile may have brought a later choice.
			if b.c.ids.Record.Blocked[b.member] == b.entry {
				if b.had {
					b.c.ids.Record.Blocked[b.member] = b.was
				} else {
					delete(b.c.ids.Record.Blocked, b.member)
				}
			}
			b.c.mu.Unlock()
		}
	}
	defer func() {
		if err != nil {
			undo()
			changed = nil
		}
	}()
	type row struct{ den, sealed []byte }
	var rows []row
	for _, a := range accounts {
		c, err := m.find(a.DenID)
		if err != nil {
			if a == at {
				return changed, err
			}
			continue // forgotten since the people were read
		}
		c.mu.Lock()
		b, err := c.setBlockedLocked(a.MemberID, on, a == at)
		var plain []byte
		if err == nil && b != nil {
			changed = append(changed, *b)
			plain, err = json.Marshal(c.ids)
		}
		c.mu.Unlock()
		if err != nil {
			return changed, err
		}
		if b == nil {
			continue
		}
		sealed, err := m.v.Seal(plain, identitiesAD(c.j.denID))
		if err != nil {
			return changed, err
		}
		rows = append(rows, row{c.j.denID, sealed})
	}
	if len(rows) == 0 {
		return changed, nil
	}
	tx, err := m.db.BeginTx(ctx, nil)
	if err != nil {
		return changed, err
	}
	defer tx.Rollback() //nolint:errcheck // no-op after commit
	for _, r := range rows {
		if err := storeSealedIdentities(ctx, tx, r.den, r.sealed); err != nil {
			return changed, err
		}
	}
	return changed, tx.Commit()
}

// setBlockedLocked sets a member's entry in this den's record, or returns
// nil where it says so already. chosen is whether the member chose this
// account: one they linked with it was checked as they linked it, and what
// its den says of its members now, or a den away, must hold up no block at
// another. The caller holds c.mu.
func (c *conn) setBlockedLocked(member string, on, chosen bool) (*blockChange, error) {
	was, had := c.ids.Record.Blocked[member]
	if was.On == on {
		return nil, nil
	}
	if on {
		if member == c.meLocked() {
			return nil, inputError(errors.New("That's your own account."))
		}
		if chosen && c.den == nil {
			return nil, inputError(errors.New("That den hasn't loaded yet. Try again in a moment."))
		}
		if chosen && !had {
			if _, ok := c.den.members[member]; !ok {
				return nil, inputError(errors.New("That member isn't in the den."))
			}
		}
		if !had && len(c.ids.Record.Blocked) >= maxBlocked {
			return nil, inputError(fmt.Errorf("You can block at most %d people in a den.", maxBlocked))
		}
	}
	// Past the entry it replaces, whatever this device's clock says, or the
	// one it replaces would stand on the member's other devices.
	b := &blockChange{c: c, member: member, was: was, had: had, entry: blockEntry{At: max(c.m.wall().UnixMilli(), was.At+1), On: on}}
	c.ids.Record.setBlocked(member, b.entry)
	return b, nil
}

// execer is a database or a transaction.
type execer interface {
	ExecContext(ctx context.Context, query string, args ...any) (sql.Result, error)
}

func storeSealedIdentities(ctx context.Context, db execer, denID, sealed []byte) error {
	if _, err := db.ExecContext(ctx, `UPDATE joined_dens SET identities = ? WHERE den_id = ?`, sealed, denID); err != nil {
		return fmt.Errorf("keep the identities kept for a den: %w", err)
	}
	return nil
}

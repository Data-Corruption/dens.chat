package denclient

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"slices"
	"strings"

	"github.com/Data-Corruption/dens.chat/internal/denproto"
)

// Person links: the accounts the member put together as one person across
// dens, by hand, kept on this install alone, in person_links. No den is
// told of one, nothing proves one and none reaches the member's other
// devices. A link is the member's own word, which merges what the page
// shows and nothing more: each den's thread keeps its own keys, hold and
// verified check.

// LinkedAccount is one of a person's accounts, in a den.
type LinkedAccount struct {
	DenID    string `json:"den_id"`
	MemberID string `json:"member_id"`
}

func compareAccounts(a, b LinkedAccount) int {
	if c := strings.Compare(a.DenID, b.DenID); c != 0 {
		return c
	}
	return compareIDs(a.MemberID, b.MemberID)
}

// People lists the accounts the member put together, each list one
// person's accounts in two or more dens, in a stable order. A den this
// device isn't in, or is out of, counts for nothing while it is, and a
// person left with one account isn't listed; the member's own account in a
// den is nobody's.
func (m *Manager) People(ctx context.Context) ([][]LinkedAccount, error) {
	me := m.ownAccounts()
	rows, err := m.db.QueryContext(ctx, `SELECT group_id, den_id, member_id FROM person_links ORDER BY group_id`)
	if err != nil {
		return nil, fmt.Errorf("read the person links: %w", err)
	}
	defer rows.Close()
	groups := map[int64][]LinkedAccount{}
	for rows.Next() {
		var group int64
		var den []byte
		var member string
		if err := rows.Scan(&group, &den, &member); err != nil {
			return nil, fmt.Errorf("read the person links: %w", err)
		}
		a := LinkedAccount{DenID: denproto.Bytes(den).String(), MemberID: member}
		if own, in := me[a.DenID]; in && own != member {
			groups[group] = append(groups[group], a)
		}
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("read the person links: %w", err)
	}
	out := [][]LinkedAccount{}
	for _, accounts := range groups {
		if len(accounts) < 2 {
			continue
		}
		slices.SortFunc(accounts, compareAccounts)
		out = append(out, accounts)
	}
	slices.SortFunc(out, func(a, b []LinkedAccount) int { return compareAccounts(a[0], b[0]) })
	return out, nil
}

// ownAccounts is the member's own ID in each den this device is in, by
// the den's ID as the page names it.
func (m *Manager) ownAccounts() map[string]string {
	m.mu.Lock()
	conns := slices.Clone(m.conns)
	m.mu.Unlock()
	me := map[string]string{}
	for _, c := range conns {
		if !gone(c) {
			me[c.j.denID.String()] = c.memberID()
		}
	}
	return me
}

// account checks an account the member is linking: another member, still
// in a den this device is in, as that den's state has them. It returns
// the den's ID.
func (m *Manager) account(a LinkedAccount) ([]byte, error) {
	c, err := m.find(a.DenID)
	if err != nil {
		return nil, err
	}
	if gone(c) {
		return nil, inputError(errors.New("This device is signed out of that den."))
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	if a.MemberID == c.meLocked() {
		return nil, inputError(errors.New("That's your own account."))
	}
	if c.den == nil {
		return nil, inputError(errors.New("That den hasn't loaded yet. Try again in a moment."))
	}
	if member, ok := c.den.members[a.MemberID]; !ok || member.LeftAt != 0 {
		return nil, inputError(errors.New("That member isn't in the den."))
	}
	return c.j.denID, nil
}

var (
	errNoAccount = inputError(errors.New("That isn't an account."))
	errPersonDen = inputError(errors.New("This person already has an account in that den. Separate it first."))
	// errPersonAway is errPersonDen where the page shows no such account
	// to separate: People leaves out a den this device is out of.
	errPersonAway = inputError(errors.New("They each have an account in a den this device is signed out of, so they can't be one person. Sign in there again and separate one first."))
)

// groupOf returns the group an account is in, 0 for none.
func groupOf(ctx context.Context, tx *sql.Tx, den []byte, member string) (int64, error) {
	var group int64
	err := tx.QueryRowContext(ctx, `SELECT group_id FROM person_links WHERE den_id = ? AND member_id = ?`, den, member).Scan(&group)
	if errors.Is(err, sql.ErrNoRows) {
		return 0, nil
	}
	return group, err
}

// LinkPeople puts two accounts in two dens together as one person, with
// the accounts each was put together with before. A person has one account
// a den: two in one den are two members to it, and merge nothing.
func (m *Manager) LinkPeople(ctx context.Context, a, b LinkedAccount) error {
	for _, x := range []LinkedAccount{a, b} {
		if _, err := denproto.ParseBytes(x.DenID, denproto.IDSize); err != nil || !validID(x.MemberID) {
			return errNoAccount
		}
	}
	if a.DenID == b.DenID {
		return inputError(errors.New("Two accounts in one den can't be one person."))
	}
	denA, err := m.account(a)
	if err != nil {
		return err
	}
	denB, err := m.account(b)
	if err != nil {
		return err
	}
	me := m.ownAccounts()
	m.peopleMu.Lock()
	defer m.peopleMu.Unlock()
	tx, err := m.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback() //nolint:errcheck // no-op after commit
	// A den forgotten since the accounts were checked would keep the link
	// with nothing left to drop it.
	var kept int
	if err := tx.QueryRowContext(ctx, `SELECT count(*) FROM joined_dens WHERE den_id IN (?, ?)`, denA, denB).Scan(&kept); err != nil {
		return err
	}
	if kept != 2 {
		return ErrUnknownDen
	}
	groups := func() (int64, int64, error) {
		groupA, err := groupOf(ctx, tx, denA, a.MemberID)
		if err != nil {
			return 0, 0, err
		}
		groupB, err := groupOf(ctx, tx, denB, b.MemberID)
		return groupA, groupB, err
	}
	groupA, groupB, err := groups()
	if err != nil {
		return err
	}
	// An account the member has since signed in as is nobody's, and People
	// shows none: in a person this link touches it goes, so it stands in no
	// other's way, and with it whoever that leaves alone.
	for den, own := range me {
		id, err := denproto.ParseBytes(den, denproto.IDSize)
		if err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `DELETE FROM person_links WHERE den_id = ? AND member_id = ? AND group_id IN (?, ?)`,
			[]byte(id), own, groupA, groupB); err != nil {
			return err
		}
	}
	if _, err := tx.ExecContext(ctx, loneGroups); err != nil {
		return err
	}
	if groupA, groupB, err = groups(); err != nil {
		return err
	}
	// joins adds an account to a group that has none in its den.
	joins := func(group int64, den []byte, member string) error {
		var taken bool
		if err := tx.QueryRowContext(ctx, `SELECT EXISTS (SELECT 1 FROM person_links WHERE group_id = ? AND den_id = ?)`, group, den).Scan(&taken); err != nil {
			return err
		}
		if taken {
			return errPersonDen
		}
		_, err := tx.ExecContext(ctx, `INSERT INTO person_links (group_id, den_id, member_id) VALUES (?, ?, ?)`, group, den, member)
		return err
	}
	switch {
	case groupA != 0 && groupA == groupB:
		return nil
	case groupA == 0 && groupB == 0:
		var next int64
		if err := tx.QueryRowContext(ctx, `SELECT COALESCE(MAX(group_id), 0) + 1 FROM person_links`).Scan(&next); err != nil {
			return err
		}
		if err := errors.Join(joins(next, denA, a.MemberID), joins(next, denB, b.MemberID)); err != nil {
			return err
		}
	case groupB == 0:
		if err := joins(groupA, denB, b.MemberID); err != nil {
			return err
		}
	case groupA == 0:
		if err := joins(groupB, denA, a.MemberID); err != nil {
			return err
		}
	default:
		shared, err := sharedDens(ctx, tx, groupA, groupB)
		if err != nil {
			return err
		}
		if len(shared) > 0 {
			// Separate, on the page, reaches only an account People shows.
			if slices.ContainsFunc(shared, func(den string) bool { _, in := me[den]; return in }) {
				return errPersonDen
			}
			return errPersonAway
		}
		if _, err := tx.ExecContext(ctx, `UPDATE person_links SET group_id = ? WHERE group_id = ?`, groupA, groupB); err != nil {
			return err
		}
	}
	if err := tx.Commit(); err != nil {
		return err
	}
	m.notify()
	return nil
}

// sharedDens is the dens two groups each hold an account in, by their IDs
// as the page names them.
func sharedDens(ctx context.Context, tx *sql.Tx, a, b int64) ([]string, error) {
	rows, err := tx.QueryContext(ctx, `SELECT x.den_id FROM person_links x JOIN person_links y ON x.den_id = y.den_id
		WHERE x.group_id = ? AND y.group_id = ?`, a, b)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []string
	for rows.Next() {
		var den []byte
		if err := rows.Scan(&den); err != nil {
			return nil, err
		}
		out = append(out, denproto.Bytes(den).String())
	}
	return out, rows.Err()
}

// loneGroups deletes each account left as its group's only one.
const loneGroups = `DELETE FROM person_links WHERE group_id IN (SELECT group_id FROM person_links GROUP BY group_id HAVING count(*) < 2)`

// UnlinkPerson takes an account out of the person it was put together
// with, which leaves the rest together where two or more remain.
func (m *Manager) UnlinkPerson(ctx context.Context, a LinkedAccount) error {
	den, err := denproto.ParseBytes(a.DenID, denproto.IDSize)
	if err != nil || !validID(a.MemberID) {
		return errNoAccount
	}
	m.peopleMu.Lock()
	defer m.peopleMu.Unlock()
	tx, err := m.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback() //nolint:errcheck // no-op after commit
	if _, err := tx.ExecContext(ctx, `DELETE FROM person_links WHERE den_id = ? AND member_id = ?`, []byte(den), a.MemberID); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, loneGroups); err != nil {
		return err
	}
	if err := tx.Commit(); err != nil {
		return err
	}
	m.notify()
	return nil
}

// dropStrandedLinks deletes the accounts of dens this install no longer
// keeps, as the service starts: a den signed out of and then signed in to
// again is forgotten first and keeps its accounts for when it's back, so
// a sign-in that never finished leaves them with no den, which the page
// can't reach. No sign-in waits at start.
func (m *Manager) dropStrandedLinks(ctx context.Context) error {
	m.peopleMu.Lock()
	defer m.peopleMu.Unlock()
	tx, err := m.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback() //nolint:errcheck // no-op after commit
	done, err := tx.ExecContext(ctx, `DELETE FROM person_links WHERE den_id NOT IN (SELECT den_id FROM joined_dens)`)
	if err != nil {
		return fmt.Errorf("forget the person links of dens gone: %w", err)
	}
	if _, err := tx.ExecContext(ctx, loneGroups); err != nil {
		return fmt.Errorf("forget the person links of dens gone: %w", err)
	}
	if err := tx.Commit(); err != nil {
		return err
	}
	if n, _ := done.RowsAffected(); n > 0 {
		m.log.Infof("Forgot %d person links of dens this install no longer keeps", n)
	}
	return nil
}

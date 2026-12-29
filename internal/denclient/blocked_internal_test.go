package denclient

import (
	"context"
	"encoding/json"
	"fmt"
	"maps"
	"slices"
	"testing"
	"time"

	"github.com/Data-Corruption/dens.chat/internal/denproto"
)

// Three devices' entries for one member come to one choice, whatever order
// and however often they merge: the latest, and of two of one time the
// block. A missing entry is no choice.
func TestMergingBlocks(t *testing.T) {
	parallel(t)
	all := []*blockEntry{nil, {At: 1, On: true}, {At: 1}, {At: 2, On: true}, {At: 2}, {At: 3, On: true}}
	set := func(e *blockEntry) map[string]blockEntry {
		if e == nil {
			return nil
		}
		return map[string]blockEntry{"7": *e}
	}
	for _, a := range all {
		for _, b := range all {
			for _, c := range all {
				var want *blockEntry
				for _, e := range []*blockEntry{a, b, c} {
					if e != nil && (want == nil || e.At > want.At || (e.At == want.At && e.On)) {
						want = e
					}
				}
				for _, order := range [][]*blockEntry{{a, b, c}, {a, c, b}, {b, a, c}, {b, c, a}, {c, a, b}, {c, b, a}} {
					var r, pair identityRecord
					for _, e := range order {
						r.mergeBlocked(set(e))
					}
					// The other two merged first come to the same.
					pair.mergeBlocked(set(order[1]))
					pair.mergeBlocked(set(order[2]))
					var first identityRecord
					first.mergeBlocked(set(order[0]))
					first.mergeBlocked(pair.Blocked)
					if !maps.Equal(r.Blocked, set(want)) || !maps.Equal(first.Blocked, set(want)) {
						t.Fatalf("%v in turn make %v, and the last two first %v, want %v", order, r.Blocked, first.Blocked, want)
					}
					if added, changed := r.mergeBlocked(maps.Clone(r.Blocked)); changed || added != nil {
						t.Fatalf("merging %v again changed it", r.Blocked)
					}
				}
			}
		}
	}
	// What no device writes counts for nothing.
	var r identityRecord
	if _, changed := r.mergeBlocked(map[string]blockEntry{"x": {At: 1, On: true}, "1": {On: true}, "2": {At: -4, On: true}, "3": {At: maxBlockedAt + 1, On: true}}); changed {
		t.Errorf("took in %v", r.Blocked)
	}
}

// A choice stands over the one it replaces though this device's clock is
// behind it, choosing the same again changes nothing, and one more than
// the most is refused while an unblock and a merge never are.
func TestBlockingInTheRecord(t *testing.T) {
	parallel(t)
	c, _, _ := testConn(t)
	c.m = &Manager{Now: time.Now}
	ahead := c.m.wall().UnixMilli() + 1e9
	c.ids.Record.Blocked = map[string]blockEntry{"2": {At: ahead, On: true}}
	if b, err := c.setBlockedLocked("2", true, true); b != nil || err != nil {
		t.Fatalf("blocking again: %+v %v", b, err)
	}
	if b, err := c.setBlockedLocked("2", false, true); err != nil || b.entry != (blockEntry{At: ahead + 1}) {
		t.Fatalf("unblocking under a clock behind: %+v %v", b, err)
	}
	for i := range maxBlocked - 1 {
		c.ids.Record.Blocked[fmt.Sprint(100+i)] = blockEntry{At: 1}
	}
	c.den.members["9000"] = denproto.Member{ID: "9000"}
	if _, err := c.setBlockedLocked("9000", true, true); err == nil {
		t.Error("one more than the most was blocked")
	}
	if b, err := c.setBlockedLocked("2", true, true); err != nil || b == nil {
		t.Errorf("blocking someone with an entry, at the most: %+v %v", b, err)
	}
	if added, _ := c.ids.Record.mergeBlocked(map[string]blockEntry{"9000": {At: 5, On: true}}); !slices.Equal(added, []string{"9000"}) || len(c.ids.Record.Blocked) != maxBlocked+1 {
		t.Errorf("a merge past the most: %v, %d entries", added, len(c.ids.Record.Blocked))
	}
	if _, err := c.setBlockedLocked("1", true, true); err == nil {
		t.Error("the member blocked themselves")
	}
	if _, err := c.setBlockedLocked("123456", true, true); err == nil {
		t.Error("someone not in the den was blocked")
	}
	delete(c.ids.Record.Blocked, "100")
	delete(c.ids.Record.Blocked, "101")
	if b, err := c.setBlockedLocked("123456", true, false); err != nil || b == nil {
		t.Errorf("blocking an account the member linked, which its den leaves out: %+v %v", b, err)
	}
}

// A record too large gives up members' identities before whom the member
// blocked, and one that can't fit is an error rather than a hang.
func TestRecordKeepsBlocks(t *testing.T) {
	parallel(t)
	r := identityRecord{Members: map[string]*keptIdentity{}}
	for i := range 4000 {
		r.Members[fmt.Sprint(i+1)] = &keptIdentity{Hash: denproto.Random(denproto.IdentityHashSize), KeptAt: int64(i)}
	}
	for i := range maxBlocked {
		r.setBlocked(fmt.Sprint(i+1), blockEntry{At: 1_798_000_000_000, On: i%2 == 0})
	}
	out, err := r.encode()
	if err != nil || len(out) > denproto.MaxRecord {
		t.Fatalf("encoded to %d bytes: %v", len(out), err)
	}
	var back identityRecord
	if err := json.Unmarshal(out, &back); err != nil {
		t.Fatal(err)
	}
	if !maps.Equal(back.Blocked, r.Blocked) || len(back.Members) == 0 {
		t.Fatalf("%d of %d blocks and %d members kept", len(back.Blocked), len(r.Blocked), len(back.Members))
	}
	for i := range 20000 {
		r.setBlocked(fmt.Sprint(i+1), blockEntry{At: 1_798_000_000_000, On: true})
	}
	if _, err := r.encode(); err == nil {
		t.Error("a record too large was written")
	}
}

// The record as v1.24.0 wrote it, which knows no blocks, reads with none
// and keeps those here.
func TestRecordAsV1240WroteIt(t *testing.T) {
	parallel(t)
	const wrote = `{"members":{"2":{"h":"AQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQE","t":1798000000000,"v":true}},"own":["AgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgI"]}`
	var old identityRecord
	if err := json.Unmarshal([]byte(wrote), &old); err != nil {
		t.Fatal(err)
	}
	if old.Blocked != nil || old.Members["2"] == nil || !old.Members["2"].Verified {
		t.Fatalf("read as %+v", old)
	}
	again, err := json.Marshal(&old)
	if err != nil || string(again) != wrote {
		t.Errorf("with no blocks it's written as %s, not as v1.24.0 did: %v", again, err)
	}
	r := identityRecord{Members: map[string]*keptIdentity{}, Blocked: map[string]blockEntry{"2": {At: 4, On: true}}}
	r.merge(old)
	if added, changed := r.mergeBlocked(old.Blocked); changed || added != nil || !r.blocks("2") {
		t.Errorf("an older Dens's record changed the blocks: %v", r.Blocked)
	}
}

// A DM with someone blocked counts nowhere, their mention in a channel
// doesn't count as it arrives, and unblocking gives the DM's count back.
func TestBlockedCountsNowhere(t *testing.T) {
	parallel(t)
	s := newState()
	s.channels["1"] = denproto.Channel{ID: "1", Kind: denproto.KindText}
	s.channels["2"] = denproto.Channel{ID: "2", Kind: denproto.KindDM, Members: []string{"7", "8"}}
	s.reads["1"], s.reads["2"] = denproto.ReadState{ChannelID: "1"}, denproto.ReadState{ChannelID: "2"}
	me := denproto.Member{ID: "7", Username: "bob"}
	blocked := true
	s.hides = func(id string) bool { return blocked && id == "8" }
	s.noteMessage(denproto.Message{ID: "10", ChannelID: "2", AuthorID: "8"}, me)
	s.noteMessage(denproto.Message{ID: "11", ChannelID: "1", AuthorID: "8", Text: "hey @bob", Everyone: true}, me)
	if got, want := s.marks(), (marks{unread: 1}); got != want {
		t.Fatalf("while blocked: %+v, want %+v", got, want)
	}
	s.noteMessage(denproto.Message{ID: "12", ChannelID: "1", AuthorID: "9", Text: "hey @bob"}, me)
	blocked = false
	if got, want := s.marks(), (marks{unread: 2, mentions: 2, dmUnread: 1, dmMentions: 1}); got != want {
		t.Fatalf("once unblocked: %+v, want %+v", got, want)
	}
}

// LoseBlocks leaves a member's Dens as v1.24.0 left one that read a record
// with blocks in it: at the record's revision, with none of them.
func LoseBlocks(m *Manager, denID string) error {
	c, err := m.find(denID)
	if err != nil {
		return err
	}
	c.mu.Lock()
	c.ids.Record.Blocked = nil
	c.mu.Unlock()
	c.keepRevision(context.Background())
	return nil
}

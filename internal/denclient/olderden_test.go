package denclient

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/Data-Corruption/dens.chat/internal/cache"
	"github.com/Data-Corruption/dens.chat/internal/denproto"
	"github.com/Data-Corruption/dens.chat/internal/vault"
)

// olderDen is what a v1.17.0 den sent bob, who sees a text channel, 1, his
// DMs with alice, 2, and carol, 3, and his notes, 4: his snapshot, the
// events as alice wrote in their DM, he read it, she deleted it and the
// owner renamed the den; and the state his v1.17.0 Dens kept in its cache,
// with its members. None of it says when a channel's last message was
// sent, or names an icon.
type olderDen struct {
	Ready   denproto.Ready    `json:"ready"`
	Events  []denproto.Event  `json:"events"`
	Kept    keptState         `json:"kept"`
	Members []denproto.Member `json:"kept_members"`
}

// The message alice sent in the capture, and when.
const (
	olderMessage   = "6"
	olderMessageAt = 1_790_000_360_000
)

func readOlderDen(t *testing.T) olderDen {
	t.Helper()
	b, err := os.ReadFile("testdata/v1.17.0-den.json")
	if err != nil {
		t.Fatal(err)
	}
	for _, field := range []string{"last_message_at", `"icons"`, `"icon"`} {
		if strings.Contains(string(b), field) {
			t.Fatalf("v1.17.0's capture holds %s", field)
		}
	}
	var o olderDen
	if err := json.Unmarshal(b, &o); err != nil {
		t.Fatal(err)
	}
	return o
}

func readOf(reads []denproto.ReadState, channel string) denproto.ReadState {
	i := slices.IndexFunc(reads, func(r denproto.ReadState) bool { return r.ChannelID == channel })
	if i < 0 {
		return denproto.ReadState{}
	}
	return reads[i]
}

// A v1.17.0 den's snapshot and events read as they did: the den keeps no
// icon, and a channel's last message has a time only once the den sends
// the message itself.
func TestAnOlderDenSaysNoTimes(t *testing.T) {
	parallel(t)
	o := readOlderDen(t)
	denID, me := o.Ready.Den.ID, o.Ready.Me
	s := newState()
	if err := s.load(denID, o.Ready, nil, nil, nil, time.Now()); err != nil {
		t.Fatalf("a v1.17.0 den's snapshot: %v", err)
	}
	v := s.view(Status{}, me)
	if s.icons || s.icon != "" || v.Icons || v.Icon != "" {
		t.Errorf("a v1.17.0 den's icon: %t %q, in the view %t %q", s.icons, s.icon, v.Icons, v.Icon)
	}
	if len(v.ReadStates) != 4 {
		t.Fatalf("the read states: %+v", v.ReadStates)
	}
	for _, r := range v.ReadStates {
		if r.LastMessage == "" || r.LastMessageAt != 0 {
			t.Errorf("a v1.17.0 den's read state: %+v", r)
		}
	}
	// The DMs and the notes are what the page orders by time.
	untimed := s.untimed(v.ReadStates)
	slices.Sort(untimed)
	if !slices.Equal(untimed, []string{"2", "3", "4"}) {
		t.Errorf("the channels to find a time for: %v", untimed)
	}

	want := map[string]denproto.ReadState{
		// Another's message in a DM counts as a mention of the member.
		denproto.EventMessageCreated: {ChannelID: "2", ReadPosition: "3", MentionCount: 1, LastMessage: olderMessage, LastMessageAt: olderMessageAt},
		// Reading keeps the last message and its time, which the event
		// doesn't say.
		denproto.EventReadStateUpdated: {ChannelID: "2", ReadPosition: olderMessage, LastMessage: olderMessage, LastMessageAt: olderMessageAt},
		// The den names the message before it, and no time.
		denproto.EventMessageDeleted: {ChannelID: "2", ReadPosition: olderMessage, LastMessage: "3"},
	}
	seen := map[string]bool{}
	for _, e := range o.Events {
		if e.T == denproto.EventDenUpdated {
			continue // the connection's, below
		}
		if _, _, err := s.applyEvent(denID, e, me, time.Now()); err != nil {
			t.Fatalf("a v1.17.0 den's %s: %v", e.T, err)
		}
		if w, ok := want[e.T]; ok && !seen[e.T] {
			if got := s.reads["2"]; got != w {
				t.Errorf("after %s: %+v, not %+v", e.T, got, w)
			}
		}
		seen[e.T] = true
	}
	if got := s.reads["2"]; got != want[denproto.EventMessageDeleted] {
		t.Errorf("after the last of the events: %+v", got)
	}
	if len(seen) != 3 {
		t.Errorf("the capture's events: %v", seen)
	}
}

// olderConn is bob's connection to the v1.17.0 den, its snapshot read,
// on an install that keeps a cache, with a page's stream.
func olderConn(t *testing.T, o olderDen) (*conn, *Manager, <-chan PageEvent) {
	t.Helper()
	m := testManager(t)
	m.Now = time.Now
	m.files = newFileCache()
	m.streams = map[chan PageEvent]struct{}{}
	v, err := vault.New(denproto.Random(vault.KeySize))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(v.Close)
	store, err := cache.Open(filepath.Join(t.TempDir(), "cache"), v, m.log, 0)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { store.Close() })
	m.Cache = store
	key, err := vault.GenerateSigningKey()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(key.Close)
	c := &conn{m: m, j: &joined{denID: o.Ready.Den.ID, key: key}, den: newState(), ids: newKept(), verdicts: map[string]string{},
		copies: map[string]denproto.Bytes{}, dmFiles: map[string]map[int64]dmFile{}, api: &api{base: o.Ready.Den.URL}}
	c.profile.Member, c.profile.Name = o.Ready.Me, o.Ready.Den.Name
	if err := c.den.load(o.Ready.Den.ID, o.Ready, nil, nil, nil, time.Now()); err != nil {
		t.Fatal(err)
	}
	m.conns = []*conn{c}
	stream, stop := m.Stream()
	t.Cleanup(stop)
	return c, m, stream
}

// With a den that says no times, a DM's or the notes' last message has the
// time of the newest message of the channel this device kept, in the
// state the page loads and in each read state its stream carries, and none
// where it kept nothing.
func TestAnOlderDensTimesComeFromWhatsKept(t *testing.T) {
	parallel(t)
	o := readOlderDen(t)
	c, m, stream := olderConn(t, o)
	ctx := context.Background()
	den := o.Ready.Den.ID.String()
	state := func(channel string) denproto.ReadState {
		t.Helper()
		v, err := m.View(den)
		if err != nil {
			t.Fatal(err)
		}
		return readOf(v.ReadStates, channel)
	}
	// told is the read state of bob's DM with alice the page's stream just
	// carried.
	told := func(what string) denproto.ReadState {
		t.Helper()
		for {
			select {
			case e := <-stream:
				if r := readOf(e.Reads, "2"); r.ChannelID != "" {
					return r
				}
			default:
				t.Fatalf("%s: the stream carried no read state of the DM", what)
			}
		}
	}
	for _, ch := range []string{"1", "2", "3", "4"} {
		if r := state(ch); r.LastMessage == "" || r.LastMessageAt != 0 {
			t.Errorf("with nothing kept, channel %s: %+v", ch, r)
		}
	}

	// The page loads the DM: its history holds the last message.
	const at = 1_790_000_120_000
	page := denproto.History{Messages: []denproto.Message{
		{ID: "2", ChannelID: "2", AuthorID: "2", CreatedAt: at, Revision: 1},
		{ID: "3", ChannelID: "2", AuthorID: "1", CreatedAt: at + 60_000, Revision: 1}}}
	c.keepPage(2, HistoryQuery{}, page, 0, 0)
	want := denproto.ReadState{ChannelID: "2", ReadPosition: "3", LastMessage: "3", LastMessageAt: at + 60_000}
	if r := told("a page of history"); r != want {
		t.Errorf("the stream after a page of history: %+v", r)
	}
	if r := state("2"); r != want {
		t.Errorf("the state after a page of history: %+v", r)
	}
	if r := state("3"); r.LastMessageAt != 0 {
		t.Errorf("a DM with nothing kept: %+v", r)
	}

	// The den's events, as the connection takes them.
	wants := []denproto.ReadState{
		{ChannelID: "2", ReadPosition: "3", MentionCount: 1, LastMessage: olderMessage, LastMessageAt: olderMessageAt},
		{ChannelID: "2", ReadPosition: olderMessage, LastMessage: olderMessage, LastMessageAt: olderMessageAt},
		// The delete names no time: it's the kept message's.
		{ChannelID: "2", ReadPosition: olderMessage, LastMessage: "3", LastMessageAt: at + 60_000},
		{ChannelID: "2", ReadPosition: olderMessage, LastMessage: "3", LastMessageAt: at + 60_000},
	}
	// A den's new name is written to the install's database, which this
	// connection lacks: it has the name already.
	c.profile.Name = "Renamed"
	for _, e := range o.Events {
		out, ok, err := c.apply(ctx, e)
		if err != nil {
			t.Fatalf("a v1.17.0 den's %s: %v", e.T, err)
		}
		if e.T == denproto.EventDenUpdated {
			var d denproto.Den
			if !ok || json.Unmarshal(out.D, &d) != nil || d.Icons || d.Icon != "" || d.Name != "Renamed" {
				t.Errorf("a v1.17.0 den's den.updated, for the page: %t %s", ok, out.D)
			}
			continue
		}
		var forward []denproto.Event
		if ok {
			forward = append(forward, out)
		}
		c.tellReads(forward)
		if len(wants) == 0 {
			t.Fatalf("an event the test doesn't expect: %s", e.T)
		}
		if r := told(e.T); r != wants[0] {
			t.Errorf("the stream after %s: %+v, not %+v", e.T, r, wants[0])
		}
		if r := state("2"); r != wants[0] {
			t.Errorf("the state after %s: %+v, not %+v", e.T, r, wants[0])
		}
		wants = wants[1:]
	}
	if len(wants) != 0 {
		t.Errorf("events the capture lacks: %+v", wants)
	}
	if s := c.status(); s.Icon != "" || s.Name != "Renamed" {
		t.Errorf("the den's status: %+v", s)
	}
	if v, err := m.View(den); err != nil || v.Icons || v.Icon != "" {
		t.Errorf("the den's state after its events: icons %t, icon %q, %v", v.Icons, v.Icon, err)
	}

	// A den that keeps no icon has no route to set one.
	for what, err := range map[string]error{"set": m.SetIcon(ctx, den, "1"), "cleared": m.ClearIcon(ctx, den)} {
		var input *InputError
		if !errors.As(err, &input) || !strings.Contains(err.Error(), "older Dens") {
			t.Errorf("an icon %s on a v1.17.0 den: %v", what, err)
		}
	}
}

// The state v1.17.0 kept reads with no icon and no times, and what this
// version keeps beside them reads back.
func TestKeptStateFromBeforeIcons(t *testing.T) {
	parallel(t)
	o := readOlderDen(t)
	s, err := restore(o.Ready.Den.ID, o.Kept, o.Members)
	if err != nil {
		t.Fatalf("v1.17.0's kept state: %v", err)
	}
	if s.icons || s.icon != "" {
		t.Errorf("v1.17.0's kept icon: %t %q", s.icons, s.icon)
	}
	if len(s.reads) != 4 {
		t.Fatalf("the kept read states: %+v", s.reads)
	}
	for _, r := range s.reads {
		if r.LastMessage == "" || r.LastMessageAt != 0 {
			t.Errorf("v1.17.0's kept read state: %+v", r)
		}
	}

	s.icons, s.icon = true, "12"
	r := s.reads["2"]
	setLast(&r, r.LastMessage, olderMessageAt)
	s.reads["2"] = r
	again := func(k keptState) *denState {
		t.Helper()
		b, err := json.Marshal(k)
		if err != nil {
			t.Fatal(err)
		}
		var back keptState
		if err := json.Unmarshal(b, &back); err != nil {
			t.Fatal(err)
		}
		s, err := restore(o.Ready.Den.ID, back, o.Members)
		if err != nil {
			t.Fatal(err)
		}
		return s
	}
	k, _ := s.kept()
	if back := again(k); !back.icons || back.icon != "12" || back.reads["2"] != r {
		t.Errorf("the state kept and read back: %t %q %+v", back.icons, back.icon, back.reads["2"])
	}
	// What the cache holds is checked as a den's answer is.
	for _, icon := range []string{"+12", "012", "12/thumb", "abc"} {
		k.Den.Icon = icon
		if back := again(k); !back.icons || back.icon != "" {
			t.Errorf("a kept icon of %q: %q", icon, back.icon)
		}
	}
	k.Den.Icons, k.Den.Icon = false, "12"
	if back := again(k); back.icons || back.icon != "" {
		t.Errorf("a kept icon with no icons: %q", back.icon)
	}
}

package den

import (
	"bytes"
	"context"
	"encoding/json"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/Data-Corruption/dens.chat/internal/denproto"
)

// readStateOf is a member's read state for a channel in the snapshot a
// Dens of their version gets.
func (f *fixture) readStateOf(s *Session, channel string) denproto.ReadState {
	f.t.Helper()
	snap, err := f.d.snapshotAt(context.Background(), s.MemberID, IsStaff(s.Role), 0, s.Version, 0, nil)
	if err != nil {
		f.t.Fatal(err)
	}
	i := slices.IndexFunc(snap.ReadStates, func(r denproto.ReadState) bool { return r.ChannelID == channel })
	if i < 0 {
		f.t.Fatalf("no read state for channel %s", channel)
	}
	return snap.ReadStates[i]
}

// TestLastMessageAt checks that each read state in a snapshot says when its
// channel's newest message was sent, in a channel, a DM and the member's
// notes, and nothing for a channel with none; that a deleted message's
// event carries the time of the newest left, by a member's delete, a ban's
// and a disappearing message's, and none once the channel is empty; and
// that a read state's event says where its member read to and nothing of
// the newest message, which a client keeps as it had it.
func TestLastMessageAt(t *testing.T) {
	f, owner, bob := notesFixture(t)
	ctx := context.Background()
	general := f.newChannel(owner, "general", denproto.ChannelRequest{})
	empty := f.newChannel(owner, "empty", denproto.ChannelRequest{})
	sub, _, _, _ := f.d.Hub.Subscribe(bob.MemberID, false, "", 0)
	defer f.d.Hub.Unsubscribe(sub)
	// Each message a minute after the one before, so each time is its own.
	send := func(s *Session, channel, text string) denproto.Message {
		f.clock = f.clock.Add(time.Minute)
		m := f.send(s, channel, text)
		if m.CreatedAt != f.clock.UnixMilli() {
			t.Fatalf("the message sent at %d says %d", f.clock.UnixMilli(), m.CreatedAt)
		}
		return m
	}
	deleted := func(what string, id string, last denproto.Message) {
		t.Helper()
		raw := nextEvent[json.RawMessage](t, sub, denproto.EventMessageDeleted)
		var d denproto.MessageDeleted
		if err := json.Unmarshal(raw, &d); err != nil {
			t.Fatal(err)
		}
		if d.ID != id || d.LastMessage == nil || *d.LastMessage != last.ID || d.LastMessageAt != last.CreatedAt {
			t.Fatalf("%s: %s, the newest left being %s of %d", what, raw, last.ID, last.CreatedAt)
		}
		if last.ID == "" && strings.Contains(string(raw), "last_message_at") {
			t.Errorf("%s: an empty channel's event names a time: %s", what, raw)
		}
	}
	none := denproto.Message{}

	m1 := send(owner, general.ID, "first")
	m2 := send(owner, general.ID, "second")
	m3 := send(owner, general.ID, "third")
	if r := f.readStateOf(bob, general.ID); r.LastMessage != m3.ID || r.LastMessageAt != m3.CreatedAt {
		t.Fatalf("the channel's read state: %+v, its newest being %s of %d", r, m3.ID, m3.CreatedAt)
	}
	r := f.readStateOf(bob, empty.ID)
	if b, err := json.Marshal(r); err != nil || r.LastMessageAt != 0 || strings.Contains(string(b), "last_message_at") {
		t.Fatalf("an empty channel's read state: %s, %v", b, err)
	}

	dm, err := f.d.OpenDM(ctx, owner, denproto.DMRequest{MemberID: denproto.FormatID(bob.MemberID)})
	if err != nil {
		t.Fatal(err)
	}
	kept := send(owner, dm.ID, "to bob")
	notes, err := f.d.OpenNotes(ctx, bob)
	if err != nil {
		t.Fatal(err)
	}
	f.clock = f.clock.Add(time.Minute)
	note, err := f.note(bob, notes, "a note", "")
	if err != nil {
		t.Fatal(err)
	}
	if r := f.readStateOf(bob, dm.ID); r.LastMessage != kept.ID || r.LastMessageAt != kept.CreatedAt {
		t.Errorf("the DM's read state: %+v", r)
	}
	if r := f.readStateOf(bob, notes.ID); r.LastMessage != note.ID || r.LastMessageAt != note.CreatedAt || note.CreatedAt != f.clock.UnixMilli() {
		t.Errorf("the notes' read state: %+v", r)
	}

	// A member's delete: of one that wasn't the newest, of the newest, and
	// of the only one.
	drainEvents(sub)
	if err := f.d.Delete(ctx, owner, m2.ID); err != nil {
		t.Fatal(err)
	}
	deleted("deleting one that wasn't the newest", m2.ID, m3)
	if err := f.d.Delete(ctx, owner, m3.ID); err != nil {
		t.Fatal(err)
	}
	deleted("deleting the newest", m3.ID, m1)
	if r := f.readStateOf(bob, general.ID); r.LastMessage != m1.ID || r.LastMessageAt != m1.CreatedAt {
		t.Errorf("the read state after the newest went: %+v", r)
	}
	only := send(owner, empty.ID, "only")
	if err := f.d.Delete(ctx, owner, only.ID); err != nil {
		t.Fatal(err)
	}
	deleted("deleting the only one", only.ID, none)

	// A ban's: every message of carol's names what its channel is left
	// with.
	carol := f.member(owner, "carol")
	spam := []denproto.Message{send(carol, general.ID, "spam"), send(carol, general.ID, "more"), send(carol, empty.ID, "and here")}
	if err := f.d.Remove(ctx, owner, denproto.FormatID(carol.MemberID), denproto.RemoveRequest{Ban: true, DeleteMessages: 3600}); err != nil {
		t.Fatal(err)
	}
	for range spam {
		raw := nextEvent[json.RawMessage](t, sub, denproto.EventMessageDeleted)
		var d denproto.MessageDeleted
		if err := json.Unmarshal(raw, &d); err != nil {
			t.Fatal(err)
		}
		want := m1
		if d.ChannelID == empty.ID {
			want = none
		}
		if d.LastMessage == nil || *d.LastMessage != want.ID || d.LastMessageAt != want.CreatedAt {
			t.Errorf("a ban's delete: %s, the newest left being %q of %d", raw, want.ID, want.CreatedAt)
		}
	}

	// A disappearing message's.
	f.setExpiry(owner, dm.ID, denproto.ExpiresHour)
	gone := send(owner, dm.ID, "soon gone")
	f.clock = time.UnixMilli(gone.ExpiresAt)
	if err := f.d.deleteDue(ctx); err != nil {
		t.Fatal(err)
	}
	deleted("a disappearing message", gone.ID, kept)
	if r := f.readStateOf(bob, dm.ID); r.LastMessage != kept.ID || r.LastMessageAt != kept.CreatedAt {
		t.Errorf("the DM's read state once its newest disappeared: %+v", r)
	}

	// Reading: the event is the member's position alone.
	drainEvents(sub)
	if err := f.d.MarkRead(ctx, bob, general.ID, denproto.ReadRequest{MessageID: m1.ID}); err != nil {
		t.Fatal(err)
	}
	raw := nextEvent[json.RawMessage](t, sub, denproto.EventReadStateUpdated)
	var read denproto.ReadState
	if err := json.Unmarshal(raw, &read); err != nil || read.ReadPosition != m1.ID || read.LastMessage != "" || read.LastMessageAt != 0 ||
		strings.Contains(string(raw), "last_message") {
		t.Errorf("reading told bob %s, %v", raw, err)
	}
}

// What v1.17.0's client made of the den: its description and a read state,
// which it decoded as it found them, reading past what it didn't know.
type (
	den117 struct {
		ID           denproto.Bytes        `json:"id"`
		Name         string                `json:"name"`
		URL          string                `json:"url"`
		Limits       denproto.Limits       `json:"limits,omitzero"`
		CallLimits   denproto.CallLimits   `json:"call_limits,omitzero"`
		Retention    int                   `json:"retention,omitempty"`
		SoundLimits  denproto.SoundLimits  `json:"sound_limits,omitzero"`
		EmojiLimits  *denproto.EmojiLimits `json:"emoji_limits,omitempty"`
		EventLimits  *denproto.EventLimits `json:"event_limits,omitempty"`
		SealedCalls  bool                  `json:"sealed_calls,omitempty"`
		Disappearing bool                  `json:"disappearing,omitempty"`
		Spoilers     bool                  `json:"spoilers,omitempty"`
		MoveMembers  bool                  `json:"move_members,omitempty"`
		NameStyles   bool                  `json:"name_styles,omitempty"`
		Away         bool                  `json:"away,omitempty"`
		ReadAll      bool                  `json:"read_all,omitempty"`
		Relay        bool                  `json:"relay,omitempty"`
		AuditLog     bool                  `json:"audit_log,omitempty"`
		MembersSeen  bool                  `json:"members_seen,omitempty"`
		Forward      bool                  `json:"forward,omitempty"`
		ForwardLinks bool                  `json:"forward_links,omitempty"`
		DeviceNames  bool                  `json:"device_names,omitempty"`
		Status       bool                  `json:"status,omitempty"`
		Roles        bool                  `json:"roles,omitempty"`
		Collections  bool                  `json:"collections,omitempty"`
	}
	readState117 struct {
		ChannelID    string `json:"channel_id"`
		LastMessage  string `json:"last_message_id,omitempty"`
		ReadPosition string `json:"message_id,omitempty"`
		MentionCount int    `json:"mention_count"`
		Closed       bool   `json:"closed,omitempty"`
	}
	messageDeleted117 struct {
		ID          string   `json:"id"`
		ChannelID   string   `json:"channel_id"`
		Files       []string `json:"files,omitempty"`
		LastMessage *string  `json:"last_message_id,omitempty"`
	}
)

// as117 decodes what the den sent as v1.17.0's client did, into v, and
// checks that the den did send the fields that client doesn't know, each
// of which a decoder that refuses unknown fields stops at.
func as117(t *testing.T, what string, raw []byte, v any, unknown ...string) {
	t.Helper()
	if err := json.Unmarshal(raw, v); err != nil {
		t.Fatalf("%s as v1.17.0 reads it: %v", what, err)
	}
	for _, field := range unknown {
		if !strings.Contains(string(raw), `"`+field+`":`) {
			t.Errorf("%s lacks %s: %s", what, field, raw)
		}
	}
	strict := json.NewDecoder(bytes.NewReader(raw))
	strict.DisallowUnknownFields()
	if err := strict.Decode(v); (err != nil) != (len(unknown) > 0) {
		t.Errorf("%s, read refusing unknown fields, with %q new: %v", what, unknown, err)
	}
}

// TestV117ClientReadsThisDen checks that what this den sends with the
// fields v1.18.0 added, a snapshot's den and read states, a den.updated and
// a deleted message's event, decodes as v1.17.0's client decoded it, with
// everything that client knew as it was.
func TestV117ClientReadsThisDen(t *testing.T) {
	f, owner, bob := chatFixture(t)
	ctx := context.Background()
	general := f.newChannel(owner, "general", denproto.ChannelRequest{})
	first := f.send(owner, general.ID, "first")
	f.clock = f.clock.Add(time.Minute)
	second := f.send(owner, general.ID, "second")
	up := f.mustUpload(owner, "icon.png", testPNG(t, 128, 128))
	sub, _, _, _ := f.d.Hub.Subscribe(bob.MemberID, false, "", 0)
	defer f.d.Hub.Unsubscribe(sub)
	if _, err := f.d.SetIcon(ctx, owner, denproto.IconRequest{FileID: up.ID}); err != nil {
		t.Fatal(err)
	}
	info, _ := f.d.Info()

	checkDen := func(what string, raw []byte) {
		t.Helper()
		var got den117
		as117(t, what, raw, &got, "icons", "icon")
		if !bytes.Equal(got.ID, info.ID) || got.Name != info.Name || got.URL != info.URL || got.Limits != info.Limits ||
			got.CallLimits != info.CallLimits || got.SoundLimits != info.SoundLimits || got.EmojiLimits == nil || got.EventLimits == nil ||
			!got.Roles || !got.Collections || !got.SealedCalls || !got.Status {
			t.Errorf("%s as v1.17.0 reads it is %+v", what, got)
		}
	}

	snap, err := f.d.snapshot(ctx, bob.MemberID, false, 0, nil)
	if err != nil {
		t.Fatal(err)
	}
	ready, err := json.Marshal(snap)
	if err != nil {
		t.Fatal(err)
	}
	var parts struct {
		Den        json.RawMessage   `json:"den"`
		ReadStates []json.RawMessage `json:"read_states"`
	}
	if err := json.Unmarshal(ready, &parts); err != nil || len(parts.ReadStates) != 1 {
		t.Fatalf("the snapshot holds %d read states, %v", len(parts.ReadStates), err)
	}
	checkDen("ready's den", parts.Den)
	var read readState117
	as117(t, "ready's read state", parts.ReadStates[0], &read, "last_message_at")
	if read != (readState117{ChannelID: general.ID, LastMessage: second.ID}) {
		t.Errorf("ready's read state as v1.17.0 reads it is %+v", read)
	}

	checkDen("den.updated", nextEvent[json.RawMessage](t, sub, denproto.EventDenUpdated))

	if err := f.d.Delete(ctx, owner, second.ID); err != nil {
		t.Fatal(err)
	}
	var deleted messageDeleted117
	as117(t, "message.deleted", nextEvent[json.RawMessage](t, sub, denproto.EventMessageDeleted), &deleted, "last_message_at")
	if deleted.ID != second.ID || deleted.ChannelID != general.ID || deleted.LastMessage == nil || *deleted.LastMessage != first.ID {
		t.Errorf("message.deleted as v1.17.0 reads it is %+v", deleted)
	}

	// A read state's event gained nothing.
	if err := f.d.MarkRead(ctx, bob, general.ID, denproto.ReadRequest{MessageID: first.ID}); err != nil {
		t.Fatal(err)
	}
	read = readState117{}
	as117(t, "read_state.updated", nextEvent[json.RawMessage](t, sub, denproto.EventReadStateUpdated), &read)
	if read != (readState117{ChannelID: general.ID, ReadPosition: first.ID}) {
		t.Errorf("read_state.updated as v1.17.0 reads it is %+v", read)
	}
}

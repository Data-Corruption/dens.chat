package denclient

import (
	"testing"
	"time"

	"github.com/Data-Corruption/dens.chat/internal/denproto"
)

func strPtr(s string) *string { return &s }

// A delete carrying last_message_id updates the channel's read state and
// clears unread marks live, ignores stale out-of-order deletes, stays
// compatible with older dens that omit it, and rejects malformed values.
func TestMessageDeletedUpdatesReadState(t *testing.T) {
	parallel(t)
	me := denproto.Member{ID: "7"}
	apply := func(t *testing.T, s *denState, seq uint64, d denproto.MessageDeleted) error {
		t.Helper()
		e, err := denproto.NewEvent(denproto.EventMessageDeleted, seq, d)
		if err != nil {
			t.Fatal(err)
		}
		_, _, err = s.applyEvent(nil, e, me, time.Now())
		return err
	}

	// Deleting the newest message clears unread on an unopened channel, both
	// when reverting to an already-read message and when emptying the channel.
	s := newState()
	s.channels["1"] = denproto.Channel{ID: "1", Kind: denproto.KindText, Name: "general"}
	s.channels["2"] = denproto.Channel{ID: "2", Kind: denproto.KindText, Name: "empty"}
	s.reads["1"] = denproto.ReadState{ChannelID: "1", LastMessage: "11", ReadPosition: "10"}
	s.reads["2"] = denproto.ReadState{ChannelID: "2", LastMessage: "1"}
	if m := s.marks(); m.unread != 2 {
		t.Fatalf("before deletes: %+v", m)
	}
	if err := apply(t, s, 1, denproto.MessageDeleted{ID: "11", ChannelID: "1", LastMessage: strPtr("10")}); err != nil {
		t.Fatal(err)
	}
	if r := s.reads["1"]; r.LastMessage != "10" || r.ReadPosition != "10" {
		t.Fatalf("channel 1 after delete: %+v", r)
	}
	if err := apply(t, s, 2, denproto.MessageDeleted{ID: "1", ChannelID: "2", LastMessage: strPtr("")}); err != nil {
		t.Fatal(err)
	}
	if r := s.reads["2"]; r.LastMessage != "" || r.ReadPosition != "" {
		t.Fatalf("channel 2 after delete: %+v", r)
	}
	if m := s.marks(); m.unread != 0 {
		t.Fatalf("after deletes: %+v", m)
	}
	if touched := s.takeTouched(); len(touched) != 2 || touched[0].ChannelID != "1" || touched[1].ChannelID != "2" {
		t.Fatalf("touched: %+v", touched)
	}

	// Deleting a non-newest message keeps unread intact without touching;
	// deleting the newest while another unread message remains updates
	// LastMessage and keeps unread intact.
	s.reads["1"] = denproto.ReadState{ChannelID: "1", LastMessage: "12", ReadPosition: "10"}
	if err := apply(t, s, 3, denproto.MessageDeleted{ID: "11", ChannelID: "1", LastMessage: strPtr("12")}); err != nil {
		t.Fatal(err)
	}
	if r := s.reads["1"]; r.LastMessage != "12" || len(s.takeTouched()) != 0 {
		t.Fatalf("non-newest delete changed state: %+v", r)
	}
	if err := apply(t, s, 4, denproto.MessageDeleted{ID: "12", ChannelID: "1", LastMessage: strPtr("11")}); err != nil {
		t.Fatal(err)
	}
	if r := s.reads["1"]; r.LastMessage != "11" || s.marks().unread != 1 || len(s.takeTouched()) != 1 {
		t.Fatalf("newest delete leaving unread 11: %+v %+v", r, s.marks())
	}

	// Out-of-order delete of an older message cannot regress LastMessage past
	// a newer message already received.
	s.reads["1"] = denproto.ReadState{ChannelID: "1", LastMessage: "15", ReadPosition: "10"}
	if err := apply(t, s, 5, denproto.MessageDeleted{ID: "14", ChannelID: "1", LastMessage: strPtr("13")}); err != nil {
		t.Fatal(err)
	}
	if r := s.reads["1"]; r.LastMessage != "15" || len(s.takeTouched()) != 0 {
		t.Fatalf("out-of-order delete regressed LastMessage: %+v", r)
	}

	// Older den omitting LastMessage leaves reads untouched and succeeds.
	if err := apply(t, s, 6, denproto.MessageDeleted{ID: "15", ChannelID: "1"}); err != nil {
		t.Fatalf("older den delete: %v", err)
	}
	if r := s.reads["1"]; r.LastMessage != "15" || len(s.takeTouched()) != 0 {
		t.Fatalf("older den delete modified reads: %+v", r)
	}

	// Hostile den sending a malformed LastMessage fails closed.
	for _, bad := range []string{"0", "01", "-1", "abc", "99999999999999999999"} {
		if err := apply(t, s, 7, denproto.MessageDeleted{ID: "15", ChannelID: "1", LastMessage: strPtr(bad)}); err != errMalformed {
			t.Errorf("malformed LastMessage %q: got %v, want errMalformed", bad, err)
		}
	}
	if r := s.reads["1"]; r.LastMessage != "15" {
		t.Fatalf("malformed events changed reads: %+v", r)
	}
}

// The marks say the DMs' part of what's unread and of the mentions, a
// closed DM and the member's notes aside, and the members in the den's
// calls.
func TestMarksCountDMsAndCalls(t *testing.T) {
	parallel(t)
	s := newState()
	s.channels["1"] = denproto.Channel{ID: "1", Kind: denproto.KindText}
	s.channels["2"] = denproto.Channel{ID: "2", Kind: denproto.KindDM, Members: []string{"7", "8"}}
	s.channels["3"] = denproto.Channel{ID: "3", Kind: denproto.KindDM, Members: []string{"7", "9"}}
	s.channels["4"] = denproto.Channel{ID: "4", Kind: denproto.KindNotes, Members: []string{"7"}}
	s.channels["5"] = denproto.Channel{ID: "5", Kind: denproto.KindVoice}
	s.channels["6"] = denproto.Channel{ID: "6", Kind: denproto.KindDM, Members: []string{"7", "10"}}
	s.channels["7"] = denproto.Channel{ID: "7", Kind: denproto.KindVoice}
	s.reads["1"] = denproto.ReadState{ChannelID: "1", LastMessage: "10", MentionCount: 2}
	s.reads["2"] = denproto.ReadState{ChannelID: "2", LastMessage: "11", ReadPosition: "5", MentionCount: 3}
	s.reads["3"] = denproto.ReadState{ChannelID: "3", LastMessage: "12", MentionCount: 1, Closed: true}
	s.reads["4"] = denproto.ReadState{ChannelID: "4", LastMessage: "13"}
	s.reads["6"] = denproto.ReadState{ChannelID: "6", LastMessage: "14", ReadPosition: "14"}
	if got, want := s.marks(), (marks{unread: 2, mentions: 5, dmUnread: 1, dmMentions: 3}); got != want {
		t.Errorf("the marks: %+v, not %+v", got, want)
	}
	s.calls["5"] = denproto.Call{ChannelID: "5", Members: []denproto.CallMember{{ID: "8"}, {ID: "9"}}}
	s.calls["7"] = denproto.Call{ChannelID: "7", Members: []denproto.CallMember{{ID: "10"}}}
	if got, want := s.marks(), (marks{unread: 2, mentions: 5, dmUnread: 1, dmMentions: 3, inCalls: 3}); got != want {
		t.Errorf("the marks with two calls: %+v, not %+v", got, want)
	}
}

// The time of a channel's last message moves with the message: a den's
// delete and its read states say it, a message brings its own, reading
// keeps it, and it goes with the last message. A negative one is a den
// breaking the protocol.
func TestLastMessageAtMovesWithTheMessage(t *testing.T) {
	parallel(t)
	me := denproto.Member{ID: "7"}
	s := newState()
	s.channels["1"] = denproto.Channel{ID: "1", Kind: denproto.KindText, Name: "general"}
	s.reads["1"] = denproto.ReadState{ChannelID: "1", LastMessage: "11", LastMessageAt: 1100, ReadPosition: "10"}
	apply := func(typ string, seq uint64, d any) error {
		t.Helper()
		e, err := denproto.NewEvent(typ, seq, d)
		if err != nil {
			t.Fatal(err)
		}
		_, _, err = s.applyEvent(nil, e, me, time.Now())
		return err
	}
	check := func(what string, want denproto.ReadState) {
		t.Helper()
		if got := s.reads["1"]; got != want {
			t.Errorf("%s: %+v, not %+v", what, got, want)
		}
	}

	if err := apply(denproto.EventMessageCreated, 1, denproto.Message{ID: "12", ChannelID: "1", AuthorID: "8", CreatedAt: 1200, Revision: 1, Text: "hi"}); err != nil {
		t.Fatal(err)
	}
	check("a message", denproto.ReadState{ChannelID: "1", LastMessage: "12", LastMessageAt: 1200, ReadPosition: "10"})
	// The den's event says where the member read to, and no last message.
	if err := apply(denproto.EventReadStateUpdated, 2, denproto.ReadState{ChannelID: "1", ReadPosition: "12", LastMessage: "99", LastMessageAt: 9900}); err != nil {
		t.Fatal(err)
	}
	check("the member read", denproto.ReadState{ChannelID: "1", LastMessage: "12", LastMessageAt: 1200, ReadPosition: "12"})
	if err := apply(denproto.EventMessageDeleted, 3, denproto.MessageDeleted{ID: "12", ChannelID: "1", LastMessage: strPtr("11"), LastMessageAt: 1100}); err != nil {
		t.Fatal(err)
	}
	check("a delete that says the time", denproto.ReadState{ChannelID: "1", LastMessage: "11", LastMessageAt: 1100, ReadPosition: "12"})
	// An older den's names the message alone.
	if err := apply(denproto.EventMessageDeleted, 4, denproto.MessageDeleted{ID: "11", ChannelID: "1", LastMessage: strPtr("10")}); err != nil {
		t.Fatal(err)
	}
	check("a delete that says no time", denproto.ReadState{ChannelID: "1", LastMessage: "10", ReadPosition: "12"})
	if err := apply(denproto.EventMessageDeleted, 5, denproto.MessageDeleted{ID: "10", ChannelID: "1", LastMessage: strPtr("9"), LastMessageAt: -1}); err != errMalformed {
		t.Errorf("a delete with a negative time: %v", err)
	}
	check("after a delete that didn't read", denproto.ReadState{ChannelID: "1", LastMessage: "10", ReadPosition: "12"})
	// A time with no message left is no time.
	if err := apply(denproto.EventMessageDeleted, 6, denproto.MessageDeleted{ID: "10", ChannelID: "1", LastMessage: strPtr(""), LastMessageAt: 900}); err != nil {
		t.Fatal(err)
	}
	if got := s.reads["1"]; got.LastMessage != "" || got.LastMessageAt != 0 {
		t.Errorf("a delete that left no message: %+v", got)
	}

	// A snapshot's read states, checked alike.
	if r, ok := cleanRead(denproto.ReadState{ChannelID: "1", LastMessage: "5", LastMessageAt: 500}); !ok || r.LastMessageAt != 500 {
		t.Errorf("a read state with a time: %+v %t", r, ok)
	}
	if r, ok := cleanRead(denproto.ReadState{ChannelID: "1", LastMessageAt: 500}); !ok || r.LastMessageAt != 0 {
		t.Errorf("a read state with a time and no message: %+v %t", r, ok)
	}
	if _, ok := cleanRead(denproto.ReadState{ChannelID: "1", LastMessage: "5", LastMessageAt: -500}); ok {
		t.Error("a read state with a negative time read")
	}
}

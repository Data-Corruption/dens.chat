package denclient

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"reflect"
	"strings"
	"testing"

	"github.com/Data-Corruption/dens.chat/internal/denproto"

	"github.com/coder/websocket"
)

// The voice channel the tests' call is in, and another.
const (
	roomChannel  = "41"
	otherChannel = "42"
)

// denSocket puts a socket under c whose den's end gives the frames c
// sends, in order.
func denSocket(t *testing.T, c *conn) <-chan denproto.Event {
	t.Helper()
	frames := make(chan denproto.Event, 64)
	s := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		ws, err := websocket.Accept(w, r, nil)
		if err != nil {
			return
		}
		defer ws.CloseNow()
		for {
			_, data, err := ws.Read(r.Context())
			if err != nil {
				return
			}
			events, err := denproto.DecodeFrame(data)
			if err != nil {
				return
			}
			for _, e := range events {
				frames <- e
			}
		}
	}))
	ws, _, err := websocket.Dial(context.Background(), "ws"+strings.TrimPrefix(s.URL, "http"), nil)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		ws.CloseNow()
		s.Close()
	})
	c.mu.Lock()
	c.ws = ws
	c.mu.Unlock()
	return frames
}

// holdCall gives page the install's call, in channel of denID, and the
// events it gets.
func holdCall(m *Manager, page, denID, channel string) <-chan CallEvent {
	events := make(chan CallEvent, 16)
	m.callMu.Lock()
	m.call = &activeCall{page: page, den: denID, channel: channel, fp: "den", deliver: func(e CallEvent) {
		select {
		case events <- e:
		default:
		}
	}}
	m.callMu.Unlock()
	return events
}

// roomConn is a connection to the v1.17.0 capture's den, as one that
// keeps rooms where watch says so.
func roomConn(t *testing.T, watch bool) (*conn, *Manager, olderDen) {
	t.Helper()
	o := readOlderDen(t)
	o.Ready.Den.Watch = watch
	c, m, _ := olderConn(t, o)
	return c, m, o
}

func roomEvent(t *testing.T, name string, d any) denproto.Event {
	t.Helper()
	e, err := denproto.NewEvent(name, 0, d)
	if err != nil {
		t.Fatal(err)
	}
	return e
}

func rawEvent(name, d string) denproto.Event {
	return denproto.Event{T: name, D: json.RawMessage(d)}
}

// A page's frame for its room reaches the den only from the page holding a
// call there, and only as the wire has it: one that doesn't read as a
// room's frame goes nowhere.
func TestARoomsFramesGoToTheDenForTheCall(t *testing.T) {
	parallel(t)
	c, m, o := roomConn(t, true)
	den := o.Ready.Den.ID.String()
	frames := denSocket(t, c)
	open := []byte(`{"open":true}`)

	m.SendRoom("p1", den, denproto.EventWatchOpen, open)
	holdCall(m, "p1", den, roomChannel)
	m.SendRoom("p2", den, denproto.EventWatchOpen, open)
	m.SendRoom("p1", "another", denproto.EventWatchOpen, open)
	for _, f := range []struct{ t, body string }{
		{denproto.EventWatchAdd, `{"video":"not a video"}`},
		{denproto.EventWatchAdd, `{"video":"dQw4w9WgXcQ"`},
		{denproto.EventWatchSeek, `{"counter":3,"position_ms":-1}`},
		{denproto.EventWatchPlay, `{"counter":-1,"playing":true}`},
		{denproto.EventWatchMove, `{"entry":"5","before":"5"}`},
		{denproto.EventWatchChannel, `{"channel_id":"1","days":3}`},
		{denproto.EventWatchState, `{"channel_id":"41","counter":0,"position_ms":0}`},
		{denproto.EventVoiceLeave, `{}`},
		{"watch.dance", `{}`},
	} {
		m.SendRoom("p1", den, f.t, []byte(f.body))
	}
	// What the den gets is the frame as the wire has it, a field the page
	// added dropped, and a body the page left out read as empty.
	m.SendRoom("p1", den, denproto.EventWatchAdd, []byte(`{"video":"dQw4w9WgXcQ","title":"<b>hi</b>"}`))
	m.SendRoom("p1", den, denproto.EventWatchClear, nil)
	m.SendRoom("p1", den, denproto.EventWatchChannel, []byte(`{"channel_id":"1","days":7}`))
	for _, want := range []denproto.Event{
		rawEvent(denproto.EventWatchAdd, `{"video":"dQw4w9WgXcQ"}`),
		rawEvent(denproto.EventWatchClear, `{}`),
		rawEvent(denproto.EventWatchChannel, `{"channel_id":"1","days":7}`),
	} {
		got := <-frames
		if got.T != want.T || string(got.D) != string(want.D) {
			t.Errorf("the den got %s %s, not %s %s", got.T, got.D, want.T, want.D)
		}
	}

	// The call gone, its room's frames go nowhere.
	m.LeaveCall("p1", den)
	if got := <-frames; got.T != denproto.EventVoiceLeave {
		t.Errorf("the den got %s after the call's leave", got.T)
	}
	m.SendRoom("p1", den, denproto.EventWatchOpen, open)
	holdCall(m, "p2", den, roomChannel)
	m.SendRoom("p2", den, denproto.EventWatchOpen, []byte(`{"open":false}`))
	if got := <-frames; got.T != denproto.EventWatchOpen || string(got.D) != `{"open":false}` {
		t.Errorf("the den got %s %s, not the new call's close", got.T, got.D)
	}
}

// The den's word on a room reaches the page holding the call in its
// channel, and no other page: one for another channel or another den, or
// while no call is held, goes nowhere, and so does one that doesn't check
// out, which leaves the den's connection up.
func TestARoomsEventsReachThePageHoldingTheCall(t *testing.T) {
	parallel(t)
	c, m, o := roomConn(t, true)
	ctx := context.Background()
	den := o.Ready.Den.ID.String()
	apply := func(e denproto.Event) error {
		t.Helper()
		_, ok, err := c.apply(ctx, e)
		if ok {
			t.Errorf("%s %s went to every page", e.T, e.D)
		}
		return err
	}
	quiet := func(events <-chan CallEvent, what string) {
		t.Helper()
		select {
		case e := <-events:
			t.Errorf("%s reached the page: %+v", what, e)
		default:
		}
	}
	state := denproto.WatchState{ChannelID: roomChannel, Counter: 4, Playing: true, PositionMS: 61_000, StaffControls: true,
		Queue:   []denproto.WatchEntry{{ID: "5", Video: "dQw4w9WgXcQ", By: "1"}, {ID: "6", Video: "aqz-KE-bpKQ", By: "2"}},
		Viewers: []string{"1", "2"}}

	// No call is held.
	if err := apply(roomEvent(t, denproto.EventWatchState, state)); err != nil {
		t.Fatalf("a room's state with no call: %v", err)
	}
	// Another den's call in a channel of the same ID.
	elsewhere := holdCall(m, "p1", "another", roomChannel)
	for name, d := range map[string]any{
		denproto.EventWatchState:   state,
		denproto.EventWatchRefused: denproto.WatchRefused{ChannelID: roomChannel, What: denproto.EventWatchAdd, Reason: denproto.RefusedQueued},
		denproto.EventWatchAdded:   denproto.WatchAdded{ChannelID: roomChannel, Added: 3},
	} {
		if err := apply(roomEvent(t, name, d)); err != nil {
			t.Fatalf("%s for another den's call: %v", name, err)
		}
		quiet(elsewhere, name+" for another den's call")
	}

	events := holdCall(m, "p1", den, roomChannel)
	next := func(what string) CallEvent {
		t.Helper()
		select {
		case e := <-events:
			if e.DenID != den || e.Channel != roomChannel {
				t.Errorf("%s came for %s %s", what, e.DenID, e.Channel)
			}
			return e
		default:
			t.Fatalf("%s didn't reach the page", what)
			return CallEvent{}
		}
	}
	if err := apply(roomEvent(t, denproto.EventWatchState, state)); err != nil {
		t.Fatal(err)
	}
	if e := next("the room's state"); e.Room == nil || !reflect.DeepEqual(*e.Room, state) {
		t.Errorf("the room's state reached the page as %+v", e.Room)
	}
	// A room with nothing in it gives the page lists, not nulls.
	if err := apply(rawEvent(denproto.EventWatchState, `{"channel_id":"41","counter":0,"position_ms":0}`)); err != nil {
		t.Fatal(err)
	}
	if b, _ := json.Marshal(next("an empty room")); !strings.Contains(string(b), `"queue":[]`) || !strings.Contains(string(b), `"viewers":[]`) {
		t.Errorf("an empty room reached the page as %s", b)
	}
	other := state
	other.ChannelID = otherChannel
	for name, d := range map[string]any{
		denproto.EventWatchState:   other,
		denproto.EventWatchRefused: denproto.WatchRefused{ChannelID: otherChannel, What: denproto.EventWatchAdd, Reason: denproto.RefusedQueued},
		denproto.EventWatchAdded:   denproto.WatchAdded{ChannelID: otherChannel, Added: 3},
	} {
		if err := apply(roomEvent(t, name, d)); err != nil {
			t.Fatalf("%s for another channel: %v", name, err)
		}
		quiet(events, name+" for another channel")
	}

	for _, r := range []struct{ sent, want denproto.WatchRefused }{
		{denproto.WatchRefused{ChannelID: roomChannel, What: denproto.EventWatchAdd, Reason: denproto.RefusedQueued},
			denproto.WatchRefused{ChannelID: roomChannel, What: denproto.EventWatchAdd, Reason: denproto.RefusedQueued}},
		{denproto.WatchRefused{ChannelID: roomChannel, What: denproto.EventWatchSeek, Reason: denproto.RefusedStaffControls},
			denproto.WatchRefused{ChannelID: roomChannel, What: denproto.EventWatchSeek, Reason: denproto.RefusedStaffControls}},
		// A reason the page doesn't know is a failure.
		{denproto.WatchRefused{ChannelID: roomChannel, What: denproto.EventWatchPlay, Reason: "<b>no</b>"},
			denproto.WatchRefused{ChannelID: roomChannel, What: denproto.EventWatchPlay, Reason: denproto.VoiceFailed}},
	} {
		if err := apply(roomEvent(t, denproto.EventWatchRefused, r.sent)); err != nil {
			t.Fatal(err)
		}
		if e := next("a refusal"); e.RoomRefused == nil || *e.RoomRefused != r.want {
			t.Errorf("%+v reached the page as %+v", r.sent, e.RoomRefused)
		}
	}
	added := denproto.WatchAdded{ChannelID: roomChannel, Added: 12, Left: 3}
	if err := apply(roomEvent(t, denproto.EventWatchAdded, added)); err != nil {
		t.Fatal(err)
	}
	if e := next("a count"); e.RoomAdded == nil || *e.RoomAdded != added {
		t.Errorf("%+v reached the page as %+v", added, e.RoomAdded)
	}
	// A count of none is a count all the same.
	if err := apply(roomEvent(t, denproto.EventWatchAdded, denproto.WatchAdded{ChannelID: roomChannel})); err != nil {
		t.Fatal(err)
	}
	if b, _ := json.Marshal(next("a count of none")); !strings.Contains(string(b), `"room_added":{"channel_id":"41","added":0,"left":0}`) {
		t.Errorf("a count of none reached the page as %s", b)
	}

	malformed := map[string]denproto.Event{}
	for name, s := range map[string]func(*denproto.WatchState){
		"an empty room playing":    func(s *denproto.WatchState) { s.Queue = nil },
		"a position out of bounds": func(s *denproto.WatchState) { s.PositionMS = denproto.MaxWatchPosition + 1 },
		"a counter below 0":        func(s *denproto.WatchState) { s.Counter = -1 },
		"a video that isn't one": func(s *denproto.WatchState) {
			s.Queue = []denproto.WatchEntry{{ID: "5", Video: "javascript:", By: "1"}}
		},
		"a video twice": func(s *denproto.WatchState) {
			s.Queue = append(s.Queue, denproto.WatchEntry{ID: "7", Video: s.Queue[0].Video, By: "1"})
		},
		"a viewer twice":                func(s *denproto.WatchState) { s.Viewers = []string{"1", "1"} },
		"a channel that isn't one":      func(s *denproto.WatchState) { s.ChannelID = "041" },
		"a passed video that isn't one": func(s *denproto.WatchState) { s.Passed = "<b>" },
		"an entry by nobody":            func(s *denproto.WatchState) { s.Queue = []denproto.WatchEntry{{ID: "5", Video: "dQw4w9WgXcQ"}} },
		"an entry's ID that isn't one": func(s *denproto.WatchState) {
			s.Queue = []denproto.WatchEntry{{ID: "x", Video: "dQw4w9WgXcQ", By: "1"}}
		},
	} {
		bad := state
		bad.Queue, bad.Viewers = append([]denproto.WatchEntry{}, state.Queue...), append([]string{}, state.Viewers...)
		s(&bad)
		malformed["a state with "+name] = roomEvent(t, denproto.EventWatchState, bad)
	}
	malformed["a state that isn't JSON"] = rawEvent(denproto.EventWatchState, `{"channel_id":`)
	malformed["a refusal of a den's event"] = roomEvent(t, denproto.EventWatchRefused,
		denproto.WatchRefused{ChannelID: roomChannel, What: denproto.EventWatchState, Reason: denproto.RefusedQueued})
	malformed["a refusal for no channel"] = roomEvent(t, denproto.EventWatchRefused,
		denproto.WatchRefused{What: denproto.EventWatchAdd, Reason: denproto.RefusedQueued})
	malformed["a count below 0"] = roomEvent(t, denproto.EventWatchAdded, denproto.WatchAdded{ChannelID: roomChannel, Added: -1})
	malformed["a count past a queue"] = roomEvent(t, denproto.EventWatchAdded,
		denproto.WatchAdded{ChannelID: roomChannel, Added: denproto.MaxWatchQueue + 1})
	for name, e := range malformed {
		if err := apply(e); err != nil {
			t.Errorf("%s closed the den's connection: %v", name, err)
		}
		quiet(events, name)
	}

	// The den ends the call: what it says of the room after goes nowhere.
	if err := apply(roomEvent(t, denproto.EventVoiceEnded, denproto.VoiceEnded{ChannelID: roomChannel, Reason: denproto.VoiceMoved})); err != nil {
		t.Fatal(err)
	}
	if e := next("the call's end"); e.Ended != denproto.VoiceMoved {
		t.Errorf("the call ended %+v", e)
	}
	if err := apply(roomEvent(t, denproto.EventWatchState, state)); err != nil {
		t.Fatal(err)
	}
	quiet(events, "a room's state after the call's end")
}

// A den's watch reaches the view, the den.updated the page gets and the
// state the cache keeps, and a den that says none, as a v1.20.0 den
// says none, gives none.
func TestADenSaysWhetherItKeepsRooms(t *testing.T) {
	parallel(t)
	b, err := os.ReadFile("testdata/v1.17.0-den.json")
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(b), `"watch"`) {
		t.Fatal("v1.17.0's capture holds watch")
	}
	c, m, o := roomConn(t, false)
	ctx := context.Background()
	den := o.Ready.Den.ID.String()
	says := func(what string, want bool) {
		t.Helper()
		v, err := m.View(den)
		if err != nil {
			t.Fatal(err)
		}
		k, members := c.den.kept()
		b, err := json.Marshal(k)
		if err != nil {
			t.Fatal(err)
		}
		var back keptState
		if err := json.Unmarshal(b, &back); err != nil {
			t.Fatal(err)
		}
		s, err := restore(o.Ready.Den.ID, back, members)
		if err != nil {
			t.Fatal(err)
		}
		if v.Watch != want || s.view(Status{}, o.Ready.Me).Watch != want {
			t.Errorf("%s: the view says watch %t, as the cache kept it %t", what, v.Watch, s.watch)
		}
	}
	says("a den that says none", false)
	// v1.17.0 kept no watch.
	if s, err := restore(o.Ready.Den.ID, o.Kept, o.Members); err != nil || s.watch {
		t.Errorf("v1.17.0's kept state: watch %t, %v", s != nil && s.watch, err)
	}

	// The capture's own den.updated, which says none, and then with watch.
	var updated denproto.Event
	for _, e := range o.Events {
		if e.T == denproto.EventDenUpdated {
			updated = e
		}
	}
	var d denproto.Den
	if err := json.Unmarshal(updated.D, &d); err != nil {
		t.Fatal(err)
	}
	// A den's new name is written to the install's database, which this
	// connection lacks.
	c.profile.Name = d.Name
	update := func(watch bool) {
		t.Helper()
		var fields map[string]json.RawMessage
		if err := json.Unmarshal(updated.D, &fields); err != nil {
			t.Fatal(err)
		}
		if watch {
			fields["watch"] = json.RawMessage("true")
		}
		e := updated
		e.D, _ = json.Marshal(fields)
		out, ok, err := c.apply(ctx, e)
		if err != nil || !ok {
			t.Fatalf("den.updated: %t, %v", ok, err)
		}
		var page map[string]json.RawMessage
		if err := json.Unmarshal(out.D, &page); err != nil {
			t.Fatal(err)
		}
		if got := string(page["watch"]); (watch && got != "true") || (!watch && got != "") {
			t.Errorf("den.updated with watch %t reached the page with %q", watch, got)
		}
	}
	update(false)
	says("den.updated saying none", false)
	update(true)
	says("den.updated saying watch", true)
	update(false)
	says("den.updated saying none again", false)

	s := newState()
	o.Ready.Den.Watch = true
	if err := s.load(o.Ready.Den.ID, o.Ready, nil, nil, nil, c.m.wall()); err != nil {
		t.Fatal(err)
	}
	if !s.view(Status{}, o.Ready.Me).Watch {
		t.Error("a snapshot saying watch gave a view without it")
	}
}

// A den that keeps no rooms, as a v1.20.0 den, sends no watch.*: a call
// there goes as it did, its page's events carrying nothing of a room.
func TestACallWhereTheDenKeepsNoRooms(t *testing.T) {
	parallel(t)
	c, m, o := roomConn(t, false)
	ctx := context.Background()
	den := o.Ready.Den.ID.String()
	events := holdCall(m, "p1", den, roomChannel)
	sounding := "2"
	for _, s := range []struct {
		e    denproto.Event
		want string
	}{
		{roomEvent(t, denproto.EventVoiceTalking, denproto.VoiceTalking{ChannelID: roomChannel, Members: []string{"1"}}),
			`{"den":"` + den + `","channel":"41","talking":["1"]}`},
		{roomEvent(t, denproto.EventVoiceSounding, denproto.VoiceSounding{ChannelID: roomChannel, MemberID: sounding}),
			`{"den":"` + den + `","channel":"41","sounding":"2"}`},
		{roomEvent(t, denproto.EventVoiceRefused, denproto.VoiceRefused{ChannelID: roomChannel, What: denproto.RefusedShare, Reason: denproto.RefusedFull}),
			`{"den":"` + den + `","channel":"41","refused":{"what":"share","reason":"full"}}`},
		{roomEvent(t, denproto.EventVoiceEnded, denproto.VoiceEnded{ChannelID: roomChannel, Reason: denproto.VoiceDisconnectedByStaff}),
			`{"den":"` + den + `","channel":"41","ended":"disconnected_by_staff"}`},
	} {
		if _, ok, err := c.apply(ctx, s.e); err != nil || ok {
			t.Fatalf("%s: %t, %v", s.e.T, ok, err)
		}
		select {
		case e := <-events:
			if b, _ := json.Marshal(e); string(b) != s.want {
				t.Errorf("%s reached the page as %s, not %s", s.e.T, b, s.want)
			}
		default:
			t.Errorf("%s didn't reach the page", s.e.T)
		}
	}
}

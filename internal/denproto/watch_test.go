package denproto

import (
	"encoding/json"
	"fmt"
	"reflect"
	"strings"
	"testing"
)

func TestParseWatchFrame(t *testing.T) {
	good := []struct {
		t, body string
		want    any
	}{
		{EventWatchOpen, `{"open":true}`, &WatchOpen{Open: true}},
		{EventWatchPlay, `{"counter":3,"playing":true}`, &WatchPlay{Counter: 3, Playing: true}},
		{EventWatchPlay, `{"counter":0,"playing":false}`, &WatchPlay{}},
		{EventWatchSeek, `{"counter":4,"position_ms":61500}`, &WatchSeek{Counter: 4, PositionMS: 61500}},
		{EventWatchSeek, fmt.Sprintf(`{"counter":4,"position_ms":%d}`, MaxWatchPosition), &WatchSeek{Counter: 4, PositionMS: MaxWatchPosition}},
		{EventWatchNext, `{"counter":5}`, &WatchCounter{Counter: 5}},
		{EventWatchEnded, `{"counter":5}`, &WatchCounter{Counter: 5}},
		{EventWatchUnplayable, `{"counter":5}`, &WatchCounter{Counter: 5}},
		{EventWatchAdd, `{"video":"dQw4w9WgXcQ"}`, &WatchAdd{Video: "dQw4w9WgXcQ"}},
		{EventWatchRemove, `{"entry":"12"}`, &WatchEntryRef{Entry: "12"}},
		{EventWatchMove, `{"entry":"12","before":"9"}`, &WatchMove{Entry: "12", Before: "9"}},
		{EventWatchMove, `{"entry":"12"}`, &WatchMove{Entry: "12"}},
		{EventWatchClear, `{}`, &struct{}{}},
		{EventWatchClear, ``, &struct{}{}},
		{EventWatchStaff, `{"on":true}`, &WatchStaff{On: true}},
		{EventWatchChannel, `{"channel_id":"7","days":1}`, &WatchChannel{ChannelID: "7", Days: 1}},
		{EventWatchChannel, `{"channel_id":"7","days":7}`, &WatchChannel{ChannelID: "7", Days: 7}},
		// A later client's fields are ignored, as the protocol requires.
		{EventWatchPlay, `{"counter":3,"playing":true,"rate":2}`, &WatchPlay{Counter: 3, Playing: true}},
	}
	for _, c := range good {
		got, err := ParseWatchFrame(c.t, []byte(c.body))
		if err != nil || !reflect.DeepEqual(got, c.want) {
			t.Errorf("%s %s: %#v, %v; want %#v", c.t, c.body, got, err, c.want)
		}
		if !WatchFrame(c.t) {
			t.Errorf("WatchFrame(%q) is false", c.t)
		}
	}
	bad := []struct{ t, body string }{
		{"watch.state", `{}`},
		{"voice.watch", `{"member_id":"1","on":true}`},
		{"watch.nope", `{}`},
		{EventWatchPlay, `{"counter":-1,"playing":true}`},
		{EventWatchPlay, `{"counter":"3"}`},
		{EventWatchPlay, `[]`},
		{EventWatchSeek, `{"counter":1,"position_ms":-1}`},
		{EventWatchSeek, fmt.Sprintf(`{"counter":1,"position_ms":%d}`, MaxWatchPosition+1)},
		{EventWatchSeek, `{"counter":1,"position_ms":1.5}`},
		{EventWatchNext, `{"counter":-2}`},
		{EventWatchAdd, `{"video":"dQw4w9WgXc"}`},
		{EventWatchAdd, `{"video":"dQw4w9WgXcQ&list=x"}`},
		{EventWatchAdd, `{"video":"../../../../x"}`},
		{EventWatchAdd, `{}`},
		{EventWatchRemove, `{"entry":"0"}`},
		{EventWatchRemove, `{"entry":"012"}`},
		{EventWatchRemove, `{"entry":"x"}`},
		{EventWatchMove, `{"entry":"12","before":"12"}`},
		{EventWatchMove, `{"entry":"12","before":"-1"}`},
		{EventWatchMove, `{"before":"9"}`},
		{EventWatchChannel, `{"channel_id":"7","days":30}`},
		{EventWatchChannel, `{"channel_id":"7"}`},
		{EventWatchChannel, `{"channel_id":"","days":1}`},
	}
	for _, c := range bad {
		if got, err := ParseWatchFrame(c.t, []byte(c.body)); err == nil {
			t.Errorf("%s %s was taken as %#v", c.t, c.body, got)
		}
	}
}

func goodWatchState() WatchState {
	return WatchState{ChannelID: "2", Counter: 9, Playing: true, PositionMS: 61500, StaffControls: true,
		Queue:   []WatchEntry{{ID: "4", Video: "dQw4w9WgXcQ", By: "1"}, {ID: "7", Video: "jNQXAC9IVRw", By: "3"}},
		Viewers: []string{"1", "3"}, Passed: "MeJVWBSsPAY"}
}

// A room's state as the wire carries it, which a v1.21.0 page reads: its
// names are fixed once released.
func TestWatchStateOnTheWire(t *testing.T) {
	b, err := json.Marshal(goodWatchState())
	if err != nil {
		t.Fatal(err)
	}
	want := `{"channel_id":"2","counter":9,"playing":true,"position_ms":61500,"staff_controls":true,` +
		`"queue":[{"id":"4","video":"dQw4w9WgXcQ","by":"1"},{"id":"7","video":"jNQXAC9IVRw","by":"3"}],"viewers":["1","3"],"passed":"MeJVWBSsPAY"}`
	if string(b) != want {
		t.Errorf("a room's state is\n%s\nwant\n%s", b, want)
	}
	empty, err := json.Marshal(WatchState{ChannelID: "2", Queue: []WatchEntry{}, Viewers: []string{}})
	if err != nil || string(empty) != `{"channel_id":"2","counter":0,"position_ms":0,"queue":[],"viewers":[]}` {
		t.Errorf("an empty room is %s, %v", empty, err)
	}
	var info Den
	if err := json.Unmarshal([]byte(`{"watch":true}`), &info); err != nil || !info.Watch {
		t.Errorf("a den's info with watch reads %v, %v", info.Watch, err)
	}
	if err := json.Unmarshal([]byte(`{}`), &info); err != nil {
		t.Fatal(err)
	}
	var older Den
	if err := json.Unmarshal([]byte(`{"name":"Den"}`), &older); err != nil || older.Watch {
		t.Errorf("a den older than watch together reads %v, %v", older.Watch, err)
	}
}

func TestCheckWatchState(t *testing.T) {
	if err := CheckWatchState(goodWatchState()); err != nil {
		t.Fatalf("a good room: %v", err)
	}
	if err := CheckWatchState(WatchState{ChannelID: "2"}); err != nil {
		t.Errorf("an empty room: %v", err)
	}
	full := goodWatchState()
	full.Queue = nil
	for i := range MaxWatchQueue {
		full.Queue = append(full.Queue, WatchEntry{ID: FormatID(int64(i + 1)), Video: fmt.Sprintf("%011d", i), By: "1"})
	}
	if err := CheckWatchState(full); err != nil {
		t.Errorf("a full queue: %v", err)
	}
	for i := range full.Queue {
		full.Queue[i].Video = full.Queue[0].Video
	}
	if err := CheckWatchState(full); err != nil {
		t.Errorf("one video all through the queue: %v", err)
	}
	crowd := goodWatchState()
	crowd.Viewers = nil
	for i := range MaxCallMembers {
		crowd.Viewers = append(crowd.Viewers, FormatID(int64(i+1)))
	}
	if err := CheckWatchState(crowd); err != nil {
		t.Errorf("a full call watching: %v", err)
	}
	bad := map[string]func(s *WatchState){
		"no channel":          func(s *WatchState) { s.ChannelID = "" },
		"a channel not an ID": func(s *WatchState) { s.ChannelID = "general" },
		"a counter below 0":   func(s *WatchState) { s.Counter = -1 },
		"a position below 0":  func(s *WatchState) { s.PositionMS = -1 },
		"a position past":     func(s *WatchState) { s.PositionMS = MaxWatchPosition + 1 },
		"a queue past": func(s *WatchState) {
			s.Queue = append(full.Queue, WatchEntry{ID: "999", Video: "zzzzzzzzzzz", By: "1"})
		},
		"an entry twice":        func(s *WatchState) { s.Queue[1].ID = s.Queue[0].ID },
		"a video not an ID":     func(s *WatchState) { s.Queue[0].Video = "javascript:" },
		"an entry not an ID":    func(s *WatchState) { s.Queue[0].ID = "0" },
		"an entry by no one":    func(s *WatchState) { s.Queue[0].By = "" },
		"viewers past a call":   func(s *WatchState) { s.Viewers = append(crowd.Viewers, "999") },
		"a viewer twice":        func(s *WatchState) { s.Viewers = []string{"1", "1"} },
		"a viewer not an ID":    func(s *WatchState) { s.Viewers = []string{"me"} },
		"a passed video not ID": func(s *WatchState) { s.Passed = "<b>" },
		"an empty room playing": func(s *WatchState) { s.Queue = nil },
	}
	for name, spoil := range bad {
		s := goodWatchState()
		s.Queue = append([]WatchEntry{}, s.Queue...)
		spoil(&s)
		if err := CheckWatchState(s); err == nil {
			t.Errorf("%s was taken", name)
		}
	}
}

func TestCleanWatchRefused(t *testing.T) {
	for _, reason := range []string{RefusedStaffControls, RefusedQueued, RefusedFull, RefusedStaffMuted, VoiceNotFound, VoiceForbidden, VoiceRateLimited} {
		r, err := CleanWatchRefused(WatchRefused{ChannelID: "2", What: EventWatchAdd, Reason: reason})
		if err != nil || r.Reason != reason {
			t.Errorf("%s came out %q, %v", reason, r.Reason, err)
		}
	}
	r, err := CleanWatchRefused(WatchRefused{ChannelID: "2", What: EventWatchSeek, Reason: "<script>"})
	if err != nil || r.Reason != VoiceFailed {
		t.Errorf("an unknown reason came out %q, %v", r.Reason, err)
	}
	for _, x := range []WatchRefused{
		{ChannelID: "", What: EventWatchAdd, Reason: RefusedFull},
		{ChannelID: "2", What: EventWatchState, Reason: RefusedFull},
		{ChannelID: "2", What: "voice.share", Reason: RefusedFull},
	} {
		if _, err := CleanWatchRefused(x); err == nil {
			t.Errorf("%+v was taken", x)
		}
	}
	if err := CheckWatchAdded(WatchAdded{ChannelID: "7", Added: 12, Left: 3}); err != nil {
		t.Errorf("a count: %v", err)
	}
	for _, a := range []WatchAdded{{ChannelID: "x"}, {ChannelID: "7", Added: -1}, {ChannelID: "7", Added: MaxWatchQueue + 1}, {ChannelID: "7", Left: -1}} {
		if err := CheckWatchAdded(a); err == nil {
			t.Errorf("%+v was taken", a)
		}
	}
	if !strings.HasPrefix(EventWatchState, "watch.") {
		t.Error("the room's events aren't watch.*")
	}
}

package client

import (
	"encoding/json"
	"testing"

	"github.com/Data-Corruption/dens.chat/internal/denproto"
)

// TestPageMarksReachTheDen checks that a join's and a mute's marks, as the
// page sends them, reach what the service sends the den whole.
func TestPageMarksReachTheDen(t *testing.T) {
	for _, c := range []struct {
		frame string
		want  denproto.VoiceMute
	}{
		{`{"t":"voice.join","d":{"den":"d","channel":"41","muted":true,"deafened":false,"away":true,"sealed":true}}`,
			denproto.VoiceMute{Muted: true, Away: true}},
		{`{"t":"voice.mute","d":{"den":"d","muted":true,"deafened":true,"away":true}}`,
			denproto.VoiceMute{Muted: true, Deafened: true, Away: true}},
		{`{"t":"voice.mute","d":{"den":"d","muted":false,"deafened":false,"away":false}}`, denproto.VoiceMute{}},
	} {
		var msg pageMessage
		if err := json.Unmarshal([]byte(c.frame), &msg); err != nil {
			t.Fatal(err)
		}
		if got := msg.marks(); got != c.want {
			t.Errorf("%s: marks %+v, want %+v", c.frame, got, c.want)
		}
	}
}

// TestARoomsFrameKeepsItsBody checks that a page's frame for its room
// keeps its body as the page sent it, for the den's client to read
// through the wire's rules.
func TestARoomsFrameKeepsItsBody(t *testing.T) {
	for _, c := range []struct{ frame, room string }{
		{`{"t":"watch.add","d":{"den":"d","room":{"video":"dQw4w9WgXcQ","title":"x"}}}`, `{"video":"dQw4w9WgXcQ","title":"x"}`},
		{`{"t":"watch.seek","d":{"den":"d","room":{"counter":3,"position_ms":61000}}}`, `{"counter":3,"position_ms":61000}`},
		{`{"t":"watch.clear","d":{"den":"d"}}`, ``},
	} {
		var msg pageMessage
		if err := json.Unmarshal([]byte(c.frame), &msg); err != nil {
			t.Fatal(err)
		}
		if !denproto.WatchFrame(msg.T) || string(msg.D.Room) != c.room {
			t.Errorf("%s: %s with %q", c.frame, msg.T, msg.D.Room)
		}
	}
}

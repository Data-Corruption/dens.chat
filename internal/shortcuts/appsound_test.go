package shortcuts

import (
	"encoding/json"
	"testing"

	"github.com/Data-Corruption/dens.chat/internal/control"
	"github.com/Data-Corruption/dens.chat/internal/types"
)

// What a share's sound adds to the helper's stream, as it's written: the
// state's apps, app and pick, left out while none is asked, so a state
// reads as it did; the helper's list of apps, a list even when empty; the
// pick an appsound line speaks of, which a sound line leaves out; what it
// can do; and a request of its own beside Relay's, naming its pick.
func TestAnAppsSoundOnTheStream(t *testing.T) {
	for _, c := range []struct {
		v    any
		want string
	}{
		{state{Keys: map[string]types.VoiceKey{}, Call: true}, `{"keys":{},"call":true,"desktop":false}`},
		{state{Keys: map[string]types.VoiceKey{}, Call: true, Apps: true, App: "Half-Life 2"},
			`{"keys":{},"call":true,"desktop":false,"apps":true,"app":"Half-Life 2"}`},
		{state{Keys: map[string]types.VoiceKey{}, Call: true, App: "Half-Life 2", Pick: 7},
			`{"keys":{},"call":true,"desktop":false,"app":"Half-Life 2","pick":7}`},
		{soundNote{Problem: "its stream went", Pick: 7}, `{"problem":"its stream went","pick":7}`},
		{soundNote{Problem: ""}, `{"problem":""}`},
		{control.Request{Op: control.OpAppSound, Pick: 7}, `{"op":"app-sound","pick":7}`},
		{control.Request{Op: control.OpSound}, `{"op":"sound"}`},
		{appsNote{Apps: []string{"Game", "Music"}}, `{"apps":["Game","Music"]}`},
		{appsNote{Apps: []string{}, Problem: "no PulseAudio or PipeWire server answers"},
			`{"apps":[],"problem":"no PulseAudio or PipeWire server answers"}`},
		{Source{Covers: []string{}, AppSound: true}, `{"covers":[],"appSound":true}`},
		{Source{Covers: []string{}}, `{"covers":[]}`},
	} {
		got, err := json.Marshal(c.v)
		if err != nil || string(got) != c.want {
			t.Errorf("%#v is written %s (%v), want %s", c.v, got, err, c.want)
		}
	}
	var st state
	if err := json.Unmarshal([]byte(`{"keys":{},"call":true,"desktop":false,"sound":true}`), &st); err != nil || st.Apps || st.App != "" || st.Pick != 0 || !st.Sound {
		t.Errorf("a state that asks for no app reads as %+v (%v)", st, err)
	}
	var n soundNote
	if err := json.Unmarshal([]byte(`{"problem":"the output went"}`), &n); err != nil || n.Problem != "the output went" || n.Pick != 0 {
		t.Errorf("a sound line reads as %+v (%v)", n, err)
	}
	if msgApps != "apps" || msgAppSound != "appsound" || control.OpAppSound != "app-sound" || control.OpAppSound == control.OpSound {
		t.Errorf("the lines are %q and %q, the request %q", msgApps, msgAppSound, control.OpAppSound)
	}
}

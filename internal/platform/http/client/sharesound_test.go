package client

import (
	"encoding/json"
	"os"
	"reflect"
	"testing"
)

// soundCases are the frames of a share's sound socket, which the page's
// tests read too (internal/ui/test/appsound.test.js): what each side
// sends, as text, and what the other makes of it, null for a frame it
// passes over; built marks the ones a side writes itself.
type soundCases struct {
	Page    []soundCase `json:"page"`
	Service []soundCase `json:"service"`
}

type soundCase struct {
	Name  string          `json:"name"`
	Text  string          `json:"text"`
	Want  json.RawMessage `json:"want"`
	Built bool            `json:"built"`
}

func readSoundCases(t *testing.T) soundCases {
	t.Helper()
	b, err := os.ReadFile("testdata/sharesound.json")
	if err != nil {
		t.Fatal(err)
	}
	var cases soundCases
	if err := json.Unmarshal(b, &cases); err != nil {
		t.Fatal(err)
	}
	if len(cases.Page) == 0 || len(cases.Service) == 0 {
		t.Fatal("no cases")
	}
	return cases
}

// The service takes from the page a list or a pick, a pick's app only as
// a name the service could have listed, and passes over anything else.
func TestThePagesSoundFrames(t *testing.T) {
	for _, c := range readSoundCases(t).Page {
		got, ok := readPageSoundFrame([]byte(c.Text))
		if string(c.Want) == "null" {
			if ok {
				t.Errorf("%s: %s read as %+v, want it passed over", c.Name, c.Text, got)
			}
			continue
		}
		var want pageSoundFrame
		if err := json.Unmarshal(c.Want, &want); err != nil {
			t.Fatalf("%s: %v", c.Name, err)
		}
		if !ok || got != want {
			t.Errorf("%s: %s read as %+v (%v), want %+v", c.Name, c.Text, got, ok, want)
		}
	}
}

// The service writes its frames as the page reads them.
func TestTheServicesSoundFrames(t *testing.T) {
	built := 0
	for _, c := range readSoundCases(t).Service {
		if !c.Built {
			continue
		}
		built++
		var want struct {
			T       string   `json:"t"`
			Apps    []string `json:"apps"`
			Problem string   `json:"problem"`
			Why     string   `json:"why"`
		}
		if err := json.Unmarshal(c.Want, &want); err != nil {
			t.Fatalf("%s: %v", c.Name, err)
		}
		var frame []byte
		switch want.T {
		case frameApps:
			frame = appsFrame(want.Apps, want.Problem)
		case frameProblem:
			frame = problemFrame(want.Why)
		case frameEnded:
			frame = soundEndedFrame(want.Why)
		default:
			t.Fatalf("%s: no frame of kind %q", c.Name, want.T)
		}
		var got, text any
		if err := json.Unmarshal(frame, &got); err != nil {
			t.Fatalf("%s: %v", c.Name, err)
		}
		if err := json.Unmarshal([]byte(c.Text), &text); err != nil {
			t.Fatalf("%s: %v", c.Name, err)
		}
		if !reflect.DeepEqual(got, text) {
			t.Errorf("%s: written %s, want %s", c.Name, frame, c.Text)
		}
	}
	if built < 5 {
		t.Errorf("only %d frames the service writes are among the cases", built)
	}
	if string(appsFrame(nil, "")) != `{"t":"apps","apps":[]}` {
		t.Errorf("no apps is written %s", appsFrame(nil, ""))
	}
	if soundEndedCall != "call" || soundEndedPage != "page" || soundEndedClosing != "closing" || shareSoundPath != "/api/share/sound" {
		t.Error("the socket's path or its endings changed")
	}
}

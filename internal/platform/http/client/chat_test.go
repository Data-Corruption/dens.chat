package client

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/Data-Corruption/dens.chat/internal/app"
	"github.com/Data-Corruption/dens.chat/internal/denclient"
	"github.com/Data-Corruption/dens.chat/internal/denproto"

	"github.com/go-chi/chi/v5"
)

// The page gives the token of the message it shows in the body of each
// action on it, an edit's, a tick's and a forward's as shown and a
// reply's target's as reply_shown, which the handlers read, strict as they
// are with a field they don't know. One that isn't the message shown any
// more is the member's to hear of, in the page's words.
func TestChatActionsTakeTheToken(t *testing.T) {
	rt := &router{a: &app.App{Dens: &denclient.Manager{}}}
	r := chi.NewRouter()
	rt.mountChat(r)
	token, nonce := denproto.Random(72).String(), denproto.Random(denproto.NonceBytes).String()
	for name, tc := range map[string]struct{ method, path, body, field string }{
		"an edit":    {http.MethodPatch, "/api/dens/x/messages/5?channel=2", `{"revision":1,"text":"hi"`, "shown"},
		"a tick":     {http.MethodPost, "/api/dens/x/messages/5/tasks/0?channel=2", `{"checked":true,"text":"milk"`, "shown"},
		"a forward":  {http.MethodPost, "/api/dens/x/messages/5/forward?channel=2", `{"den":"x","channel":"3","nonce":"` + nonce + `"`, "shown"},
		"a reply":    {http.MethodPost, "/api/dens/x/channels/2/messages", `{"nonce":"` + nonce + `","text":"hi","reply_to":"5"`, "reply_shown"},
		"no token":   {http.MethodPatch, "/api/dens/x/messages/5?channel=2", `{"revision":1,"text":"hi"`, ""},
		"not base64": {http.MethodPatch, "/api/dens/x/messages/5?channel=2", `{"revision":1,"text":"hi"`, "shown!"},
		"a typo":     {http.MethodPatch, "/api/dens/x/messages/5?channel=2", `{"revision":1,"text":"hi"`, "shwon"},
	} {
		body, want := tc.body+`,"`+tc.field+`":"`+token+`"}`, http.StatusNotFound
		switch tc.field {
		case "":
			body = tc.body + "}"
		case "shown!":
			body, want = tc.body+`,"shown":"not base64url!"}`, http.StatusBadRequest
		case "shwon":
			want = http.StatusBadRequest
		}
		w := httptest.NewRecorder()
		r.ServeHTTP(w, httptest.NewRequest(tc.method, tc.path, strings.NewReader(body)))
		// Read, the request reaches a service that has joined no den.
		if w.Code != want || want == http.StatusNotFound && !strings.Contains(w.Body.String(), "haven't joined that den") {
			t.Errorf("%s answered %d %q", name, w.Code, w.Body.String())
		}
	}

	// A file's swap and remove take it too, from the member's files; a
	// channel's file comes off with no body at all.
	files := chi.NewRouter()
	rt.mountFiles(files)
	for name, tc := range map[string]struct {
		path, body string
		want       int
	}{
		"a remove":            {"remove", `{"shown":"` + token + `"}`, http.StatusNotFound},
		"a remove, no body":   {"remove", ``, http.StatusNotFound},
		"a remove, no token":  {"remove", `{}`, http.StatusNotFound},
		"a remove, a typo":    {"remove", `{"shwon":"` + token + `"}`, http.StatusBadRequest},
		"a remove, not JSON":  {"remove", `shown`, http.StatusBadRequest},
		"a swap":              {"swap", `{"upload":"7","shown":"` + token + `"}`, http.StatusNotFound},
		"a swap, no token":    {"swap", `{"upload":"7"}`, http.StatusNotFound},
		"a swap, no body":     {"swap", ``, http.StatusBadRequest},
		"a swap, not base64":  {"swap", `{"upload":"7","shown":"not base64url!"}`, http.StatusBadRequest},
		"a swap, more fields": {"swap", `{"upload":"7","shown":"` + token + `","message":"6"}`, http.StatusBadRequest},
	} {
		w := httptest.NewRecorder()
		files.ServeHTTP(w, httptest.NewRequest(http.MethodPost, "/api/dens/x/messages/5/files/9/"+tc.path+"?channel=2", strings.NewReader(tc.body)))
		if w.Code != tc.want || tc.want == http.StatusNotFound && !strings.Contains(w.Body.String(), "haven't joined that den") {
			t.Errorf("%s answered %d %q", name, w.Code, w.Body.String())
		}
	}

	w := httptest.NewRecorder()
	rt.denError(w, httptest.NewRequest(http.MethodPatch, "/api/dens/x/messages/5", nil), denclient.ErrNotShown)
	if w.Code != http.StatusBadRequest || !strings.Contains(w.Body.String(), "That isn't the message shown here anymore. Reload to see the conversation as it is now.") {
		t.Errorf("an action on a message that isn't the one shown answered %d %q", w.Code, w.Body.String())
	}
}

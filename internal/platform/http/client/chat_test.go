package client

import (
	"errors"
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

// A send refused because a file it names isn't waiting to be sent any more
// reaches the page as 410, which it answers by sending the files again:
// this service's own word that it forgot a DM's upload, and a den's
// refusal of a detail of a message with files, which is how it refuses an
// upload it dropped. Any other refusal, and a message with no files, is
// answered as it was.
func TestASendWhoseUploadIsGoneAnswersGone(t *testing.T) {
	rt := &router{}
	answer := func(err error, files bool) int {
		w := httptest.NewRecorder()
		rt.sendError(w, httptest.NewRequest(http.MethodPost, "/api/dens/x/channels/5/messages", nil), err, files)
		return w.Code
	}
	den := func(status int, code string) error {
		return &denproto.Error{Status: status, Code: code, Message: "attachments: no such upload waiting to be sent"}
	}
	for _, c := range []struct {
		name  string
		err   error
		files bool
		want  int
	}{
		{"a DM's upload this service forgot", &denclient.InputError{Err: denclient.ErrUploadGone}, true, http.StatusGone},
		{"a detail the den refuses, with files", den(http.StatusBadRequest, denproto.CodeInvalidField), true, http.StatusGone},
		{"a detail the den refuses, with none", den(http.StatusBadRequest, denproto.CodeInvalidField), false, http.StatusBadGateway},
		{"a den that says slow down", den(http.StatusTooManyRequests, denproto.CodeRateLimited), true, http.StatusBadGateway},
		{"a den that forbids it", den(http.StatusForbidden, denproto.CodeForbidden), true, http.StatusBadGateway},
		{"another detail this service refuses", &denclient.InputError{Err: errors.New("a message has at most 10 files")}, true, http.StatusBadRequest},
		{"a den out of reach", denclient.ErrOffline, true, http.StatusServiceUnavailable},
	} {
		if got := answer(c.err, c.files); got != c.want {
			t.Errorf("%s: %d, want %d", c.name, got, c.want)
		}
	}
}

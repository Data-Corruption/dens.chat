package client

import (
	"context"
	"database/sql"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"

	"github.com/Data-Corruption/dens.chat/internal/app"
	"github.com/Data-Corruption/dens.chat/internal/build"
	"github.com/Data-Corruption/dens.chat/internal/denclient"
	"github.com/Data-Corruption/dens.chat/internal/denproto"
	"github.com/Data-Corruption/dens.chat/internal/platform/database"
	"github.com/Data-Corruption/dens.chat/internal/platform/database/vaultstore"
	"github.com/Data-Corruption/dens.chat/internal/vault"
	"github.com/Data-Corruption/dens.chat/pkg/xlog"
	"github.com/go-chi/chi/v5"
)

// installOf is an install's database, vault and log, with no den joined
// and no local password.
func installOf(t *testing.T) (*sql.DB, *vault.Vault, *xlog.Logger) {
	t.Helper()
	ctx := context.Background()
	dir := t.TempDir()
	log, err := xlog.New(filepath.Join(dir, "logs"), "error")
	if err != nil {
		t.Fatal(err)
	}
	db, err := database.New(filepath.Join(dir, "db"), log, build.BuildInfo{DefaultLogLevel: "warn"}, database.ApplyPendingMigrations)
	if err != nil {
		log.Close()
		t.Fatal(err)
	}
	v, err := vault.New(denproto.Random(vault.KeySize))
	if err != nil {
		db.Close()
		log.Close()
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close(); v.Close(); log.Close() })
	if err := vaultstore.Init(ctx, db, v.CheckValue()); err != nil {
		t.Fatal(err)
	}
	return db, v, log
}

func noDenOfItsOwn() (denproto.Den, string, bool) { return denproto.Den{}, "", false }

// peopleRouter is a router over an install that's in no den.
func peopleRouter(t *testing.T) *router {
	t.Helper()
	db, v, log := installOf(t)
	return &router{a: &app.App{Dens: denclient.New(db, v, log, "dens-test", noDenOfItsOwn), Log: log}}
}

func post(handle http.HandlerFunc, path, body string) *httptest.ResponseRecorder {
	w := httptest.NewRecorder()
	handle(w, httptest.NewRequest(http.MethodPost, path, strings.NewReader(body)))
	return w
}

// The person links' routes answer a link that names a den this install
// isn't in, two accounts of one den, or no account, each in the page's
// words, and take out an account that was never linked without complaint.
func TestThePeopleRoutes(t *testing.T) {
	rt := peopleRouter(t)
	den := func() string { return denproto.Bytes(denproto.Random(denproto.IDSize)).String() }
	one := den()
	for body, want := range map[string]struct {
		code int
		says string
	}{
		`{"a":{"den_id":"` + den() + `","member_id":"2"},"b":{"den_id":"` + den() + `","member_id":"3"}}`: {http.StatusNotFound, ""},
		`{"a":{"den_id":"` + one + `","member_id":"2"},"b":{"den_id":"` + one + `","member_id":"3"}}`:     {http.StatusBadRequest, "one den"},
		`{"a":{"den_id":"x","member_id":"2"},"b":{"den_id":"x","member_id":"3"}}`:                         {http.StatusBadRequest, "isn't an account"},
		`{"a":{"den_id":"` + den() + `","member_id":"2"}}`:                                                {http.StatusBadRequest, "isn't an account"},
		`{}`: {http.StatusBadRequest, "isn't an account"},
		`[]`: {http.StatusBadRequest, ""},
	} {
		if w := post(rt.handleLinkPeople, "/", body); w.Code != want.code || !strings.Contains(w.Body.String(), want.says) {
			t.Errorf("link %s: %d %s", body, w.Code, w.Body)
		}
	}
	for body, want := range map[string]int{
		`{"den_id":"` + den() + `","member_id":"2"}`: http.StatusNoContent,
		`{"den_id":"` + den() + `"}`:                 http.StatusBadRequest,
		`{}`:                                         http.StatusBadRequest,
	} {
		if w := post(rt.handleUnlinkPerson, "/", body); w.Code != want {
			t.Errorf("unlink %s: %d %s", body, w.Code, w.Body)
		}
	}
}

// Start over everywhere's routes answer an install with no den to start
// over, and a finish at a den it isn't in, in the page's words, and give
// no key.
func TestTheStartOverRoutes(t *testing.T) {
	rt := peopleRouter(t)
	for _, body := range []string{`{}`, `{"passwords":{}}`, `{"passwords":{"x":"a den's password"}}`} {
		w := post(rt.handleStartOverEverywhere, "/", body)
		if w.Code != http.StatusBadRequest || !strings.Contains(w.Body.String(), "No den started over") || strings.Contains(w.Body.String(), "seal") {
			t.Errorf("start over everywhere %s: %d %s", body, w.Code, w.Body)
		}
	}
	if w := post(rt.handleStartOverEverywhere, "/", `[]`); w.Code != http.StatusBadRequest {
		t.Errorf("start over everywhere with no object: %d %s", w.Code, w.Body)
	}
	// The den comes from the path, which a handler called alone has none of.
	if w := post(rt.handleFinishStartOver, "/", `{"password":"a den's password"}`); w.Code != http.StatusNotFound {
		t.Errorf("a finish at a den this install isn't in: %d %s", w.Code, w.Body)
	}
}

// The block's route answers a member's ID that is none, and a den this
// install isn't in, in the page's words.
func TestTheBlockedRoute(t *testing.T) {
	r := chi.NewRouter()
	peopleRouter(t).mountMembers(r)
	den := denproto.Bytes(denproto.Random(denproto.IDSize)).String()
	for _, tc := range []struct {
		path, body string
		code       int
	}{
		{"/api/dens/" + den + "/members/2/blocked", `{"on":true}`, http.StatusNotFound},
		{"/api/dens/" + den + "/members/x/blocked", `{"on":true}`, http.StatusBadRequest},
		{"/api/dens/" + den + "/members/2/blocked", `[]`, http.StatusBadRequest},
	} {
		w := httptest.NewRecorder()
		r.ServeHTTP(w, httptest.NewRequest(http.MethodPut, tc.path, strings.NewReader(tc.body)))
		if w.Code != tc.code {
			t.Errorf("%s %s: %d %s, want %d", tc.path, tc.body, w.Code, w.Body, tc.code)
		}
	}
}

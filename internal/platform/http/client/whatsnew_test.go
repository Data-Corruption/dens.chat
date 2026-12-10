package client

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/Data-Corruption/dens.chat/internal/app"
	"github.com/Data-Corruption/dens.chat/internal/build"
	"github.com/Data-Corruption/dens.chat/internal/platform/database/clientsessions"
	"github.com/Data-Corruption/dens.chat/internal/ui"
	"github.com/Data-Corruption/dens.chat/internal/whatsnew"

	"github.com/go-chi/chi/v5"
)

// What's new is the changelog the binary carries, for a paired browser
// alone: a prerelease's notes are its release's, and a banner is the
// address its asset is served at.
func TestWhatsNew(t *testing.T) {
	db, _, log := installOf(t)
	a := app.New(build.BuildInfo{Name: "dens", Version: "v1.19.0-m27.2"})
	a.DB, a.Log = db, log
	a.Instance.ClientPort = 7357
	const banner = "/assets/whatsnew/v1.19.0.0123456789abcdef.gif"
	a.UI = &ui.UI{Assets: map[string]*ui.Asset{whatsnew.BannerAsset("v1.19.0"): {URLPath: banner}}}
	rt := &router{a: a, cookieName: "dens_session_7357"}
	r := chi.NewRouter()
	rt.routes(r)
	ask := func(token string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(http.MethodGet, "/api/whatsnew", nil)
		req.Host = "localhost:7357"
		if token != "" {
			req.AddCookie(&http.Cookie{Name: rt.cookieName, Value: token})
		}
		w := httptest.NewRecorder()
		r.ServeHTTP(w, req)
		return w
	}
	for _, token := range []string{"", "no-such-session"} {
		if w := ask(token); w.Code != http.StatusUnauthorized {
			t.Fatalf("with the session %q: %d %s, want 401", token, w.Code, w.Body)
		}
	}
	const token = "a-paired-browser"
	if err := clientsessions.Create(context.Background(), db, hashToken(token), time.Now()); err != nil {
		t.Fatal(err)
	}
	w := ask(token)
	if w.Code != http.StatusOK || w.Header().Get("Content-Type") != "application/json" {
		t.Fatalf("paired: %d %s %s", w.Code, w.Header().Get("Content-Type"), w.Body)
	}
	var news struct {
		Current  string           `json:"current"`
		Releases []map[string]any `json:"releases"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &news); err != nil {
		t.Fatal(err)
	}
	if news.Current != "v1.19.0" {
		t.Errorf("current is %q, want v1.19.0", news.Current)
	}
	by := map[string]map[string]any{}
	for _, rel := range news.Releases {
		by[rel["version"].(string)] = rel
	}
	if got := by["v1.19.0"]["banner"]; got != banner {
		t.Errorf("v1.19.0's banner is %v, want %s", got, banner)
	}
	if _, ok := by["v1.18.0"]["banner"]; ok {
		t.Error("v1.18.0, with no banner among the assets, names one")
	}
	if first, ok := by["v1.0.0"]; !ok || first["date"] != "2026-10-13" || len(first["sections"].([]any)) != 1 {
		t.Errorf("v1.0.0 reads %v", first)
	}
	if last := news.Releases[len(news.Releases)-1]["version"]; last != "v1.0.0" {
		t.Errorf("the oldest release is %v, last", last)
	}
}

// A build with no page's assets, as a bare test's, has no banners.
func TestNoBannerWithoutThePage(t *testing.T) {
	rt := &router{a: app.New(build.BuildInfo{Name: "dens", Version: "v1.19.0"})}
	if got := rt.banner("v1.19.0"); got != "" {
		t.Errorf("a banner with no page: %q", got)
	}
}

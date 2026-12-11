package client

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/Data-Corruption/dens.chat/internal/app"
	"github.com/Data-Corruption/dens.chat/internal/build"
	"github.com/Data-Corruption/dens.chat/internal/ui"
)

// The call's window is an empty document under the page's headers: it
// loads nothing, and the page draws into it.
func TestTheCallsWindowIsEmpty(t *testing.T) {
	a := app.New(build.BuildInfo{Name: "dens", Version: "v1.21.0"})
	pages, err := ui.New()
	if err != nil {
		t.Fatal(err)
	}
	a.UI = pages
	a.Instance.ClientPort = 18000
	h := New(a)

	w := httptest.NewRecorder()
	r := httptest.NewRequest(http.MethodGet, "http://localhost:18000/call-window", nil)
	h.ServeHTTP(w, r)
	if w.Code != http.StatusOK {
		t.Fatalf("status %d, want 200", w.Code)
	}
	for name, want := range map[string]string{
		"Content-Type":    "text/html; charset=utf-8",
		"Cache-Control":   "no-store",
		"Referrer-Policy": "no-referrer",
	} {
		if got := w.Header().Get(name); got != want {
			t.Errorf("%s: %q, want %q", name, got, want)
		}
	}
	if csp := w.Header().Get("Content-Security-Policy"); !strings.Contains(csp, "frame-src https://www.youtube-nocookie.com;") || !strings.Contains(csp, "script-src 'self' 'wasm-unsafe-eval';") {
		t.Errorf("not the page's CSP: %q", csp)
	}
	body := w.Body.String()
	for _, loads := range []string{"<script", "<link", "<iframe", "<img", "<style", "src=", "href="} {
		if strings.Contains(body, loads) {
			t.Errorf("the window's document has %s:\n%s", loads, body)
		}
	}

	// Another host is refused, as for the page.
	w = httptest.NewRecorder()
	h.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "http://dens.example:18000/call-window", nil))
	if w.Code == http.StatusOK {
		t.Errorf("served at another host")
	}
}

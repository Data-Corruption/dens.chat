package den

import (
	"net/http"
	"testing"

	"github.com/Data-Corruption/dens.chat/internal/app"
	"github.com/Data-Corruption/dens.chat/internal/platform/http/routetest"

	"github.com/go-chi/chi/v5"
)

// TestNoRouteTwice: chi drops the first of two routes on one method and
// path without a word.
func TestNoRouteTwice(t *testing.T) {
	r := routetest.New(chi.NewRouter())
	routes(r, newHandler(&app.App{}))
	for _, route := range r.Twice() {
		t.Errorf("%s is registered twice", route)
	}
}

// The den's router, which Caddy exposes, serves none of the local page's
// sockets: a share's sound from one app and Relay's listening are the
// client router's alone.
func TestTheDenServesNoLocalSocket(t *testing.T) {
	r := chi.NewRouter()
	routes(r, newHandler(&app.App{}))
	if !r.Match(chi.NewRouteContext(), http.MethodGet, "/healthz") {
		t.Fatal("the den's router doesn't know its own health route, so this test tells nothing")
	}
	for _, path := range []string{"/api/share/sound", "/api/relay/listen"} {
		if r.Match(chi.NewRouteContext(), http.MethodGet, path) {
			t.Errorf("the den's router serves %s", path)
		}
	}
}

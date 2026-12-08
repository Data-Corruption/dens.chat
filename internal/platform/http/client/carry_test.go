package client

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/Data-Corruption/dens.chat/internal/app"
	"github.com/Data-Corruption/dens.chat/internal/build"
	"github.com/Data-Corruption/dens.chat/internal/denclient"
)

// Starting a carry hands a new device the member's seals, so it's behind
// the local password, checked before the carry is looked for: an install
// with none set answers 409, a wrong one 403, and only the right one goes
// on, to a carry that isn't there. Declining and dismissing answer 204
// whatever is left of what they name.
func TestStartingACarryTakesTheLocalPassword(t *testing.T) {
	ctx := context.Background()
	db, v, log := installOf(t)
	a := app.New(build.BuildInfo{})
	a.DB, a.Vault, a.Log = db, v, log
	a.Dens = denclient.New(db, v, log, "dens-test", noDenOfItsOwn)
	rt := &router{a: a}
	if w := post(rt.handleStartCarry, "/", `{"password":"correct horse battery"}`); w.Code != http.StatusConflict {
		t.Fatalf("a carry started with no local password set: %d %s", w.Code, w.Body)
	}
	if err := a.SetPassword(ctx, "correct horse battery"); err != nil {
		t.Fatal(err)
	}
	// Three checks in all, which the limiter allows at once.
	for body, want := range map[string]int{
		`{"password":"a wrong password"}`: http.StatusForbidden,
		`[]`:                              http.StatusBadRequest,
	} {
		if w := post(rt.handleStartCarry, "/", body); w.Code != want {
			t.Errorf("start %s: %d %s", body, w.Code, w.Body)
		}
	}
	w := post(rt.handleStartCarry, "/", `{"password":"correct horse battery"}`)
	if w.Code != http.StatusNotFound || !strings.Contains(w.Body.String(), "isn't open any more") {
		t.Errorf("a carry that isn't there, with the password: %d %s", w.Code, w.Body)
	}
	for name, handle := range map[string]http.HandlerFunc{"an offer": rt.handleDismissCarry, "what was carried": rt.handleDismissCarried} {
		w := httptest.NewRecorder()
		handle(w, httptest.NewRequest(http.MethodDelete, "/", nil))
		if w.Code != http.StatusNoContent {
			t.Errorf("dismissing %s that's gone: %d %s", name, w.Code, w.Body)
		}
	}
}

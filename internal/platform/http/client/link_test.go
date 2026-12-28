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

// A code for a new device signs it in to every den this one is in, so
// showing one takes the local password, checked before the den is looked
// for. Allow answers only a link that waits for it, and closing one that's
// gone is no failure.
func TestShowingACodeTakesTheLocalPassword(t *testing.T) {
	db, v, log := installOf(t)
	a := app.New(build.BuildInfo{})
	a.DB, a.Vault, a.Log = db, v, log
	a.Dens = denclient.New(db, v, log, "dens-test", noDenOfItsOwn)
	rt := &router{a: a}
	if w := post(rt.handleOpenLink, "/", `{"password":"correct horse battery"}`); w.Code != http.StatusConflict {
		t.Fatalf("a code with no local password set: %d %s", w.Code, w.Body)
	}
	if err := a.SetPassword(context.Background(), "correct horse battery"); err != nil {
		t.Fatal(err)
	}
	if w := post(rt.handleOpenLink, "/", `{"password":"a wrong password"}`); w.Code != http.StatusForbidden {
		t.Errorf("a code with the wrong password: %d %s", w.Code, w.Body)
	}
	if w := post(rt.handleOpenLink, "/", `{"password":"correct horse battery"}`); w.Code != http.StatusNotFound {
		t.Errorf("a code for a den this device isn't in: %d %s", w.Code, w.Body)
	}
	if w := post(rt.handleAllowLink, "/", ""); w.Code < 400 || !strings.Contains(w.Body.String(), "ran out or was used") {
		t.Errorf("allowing a link that isn't there: %d %s", w.Code, w.Body)
	}
	w := httptest.NewRecorder()
	rt.handleCloseLink(w, httptest.NewRequest(http.MethodDelete, "/", nil))
	if w.Code != http.StatusNoContent {
		t.Errorf("closing a link that's gone: %d %s", w.Code, w.Body)
	}
	if w := post(rt.handleLinkSignIn, "/", `{"den":"https://den.example.com","secret":"SHORT"}`); w.Code != http.StatusBadRequest {
		t.Errorf("a code that isn't one: %d %s", w.Code, w.Body)
	}
}

// What kept a phone's screen lock from confirming the member reaches the
// page as words they can act on.
func TestTheScreenLocksAnswersInWords(t *testing.T) {
	for _, c := range []struct {
		err  error
		code int
		says string
	}{
		{app.ErrNoScreenLock, http.StatusConflict, "Set a screen lock"},
		{app.ErrNotConfirmed, http.StatusForbidden, "didn't confirm"},
		{app.ErrCantAsk, http.StatusServiceUnavailable, "couldn't ask"},
		{app.ErrAsking, http.StatusConflict, "already asking"},
		{app.ErrAskedTooOften, http.StatusTooManyRequests, "Wait a moment"},
	} {
		w := httptest.NewRecorder()
		passwordError(w, httptest.NewRequest(http.MethodPost, "/", nil), c.err)
		if w.Code != c.code || !strings.Contains(w.Body.String(), c.says) {
			t.Errorf("%v: %d %s", c.err, w.Code, w.Body)
		}
	}
}

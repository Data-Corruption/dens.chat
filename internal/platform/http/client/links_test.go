package client

import (
	"context"
	"encoding/json"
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
)

// A den that refuses a link key as another account's says so in the
// page's words.
func TestALinkTakenIsSaidInThePagesWords(t *testing.T) {
	e := &denproto.Error{Status: http.StatusConflict, Code: denproto.CodeLinkTaken, Message: "<b>the den's own words</b>"}
	if got := denMessage(e); got != "Another of your accounts in this den holds the link." {
		t.Errorf("%q", got)
	}
}

// The answer and a den's switch each say on or off; a body that says
// neither is refused before anything is asked of the dens.
func TestALinkAnswerSaysOnOrOff(t *testing.T) {
	rt := &router{}
	for name, handle := range map[string]http.HandlerFunc{"the answer": rt.handleLinking, "a den's switch": rt.handleDenLink} {
		w := httptest.NewRecorder()
		handle(w, httptest.NewRequest(http.MethodPost, "/", strings.NewReader(`{}`)))
		if w.Code != http.StatusBadRequest {
			t.Errorf("%s with neither answered %d", name, w.Code)
		}
	}
}

// Reset link hands the page the dens it left for want of their DM recovery
// keys, an empty list as the others are where there are none.
func TestResetLinkHandsThePageTheDensNeedingAKey(t *testing.T) {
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
	m := denclient.New(db, v, log, "dens-test", func() (denproto.Den, string, bool) { return denproto.Den{}, "", false })
	if err := m.AnswerLinking(ctx, true); err != nil {
		t.Fatal(err)
	}
	w := httptest.NewRecorder()
	(&router{a: &app.App{Dens: m}}).handleResetLink(w, httptest.NewRequest(http.MethodPost, "/api/linking/reset", nil))
	var body map[string]json.RawMessage
	if err := json.Unmarshal(w.Body.Bytes(), &body); err != nil {
		t.Fatalf("%d %s: %v", w.Code, w.Body, err)
	}
	for _, list := range []string{"reached", "cleared", "missed", "needs_key"} {
		if string(body[list]) != "[]" {
			t.Errorf("%s: %s", list, body[list])
		}
	}
}

package den

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"maps"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"

	"github.com/Data-Corruption/dens.chat/internal/denproto"

	"github.com/go-chi/chi/v5"
)

// A personal collection's links go in, list and come out over HTTP, and its items read as a Dens older than links reads them: items
// alone, counted alone.
func TestCollectionLinksOverHTTP(t *testing.T) {
	f := newFixture(t)
	ownerToken, _ := f.owner()
	bobToken := f.member(ownerToken, "bob")
	info, _ := f.d.Info()
	away := denproto.Bytes(denproto.Random(denproto.IDSize))

	do := func(method, path string, body any, token denproto.Bytes) (int, []byte) {
		t.Helper()
		var data []byte
		if body != nil {
			data, _ = json.Marshal(body)
		}
		req, _ := http.NewRequest(method, f.srv.URL+path, bytes.NewReader(data))
		req.Header.Set(denproto.HeaderVersion, "3")
		req.Header.Set("Authorization", "Bearer "+token.String())
		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer resp.Body.Close()
		raw, err := io.ReadAll(resp.Body)
		if err != nil {
			t.Fatal(err)
		}
		return resp.StatusCode, raw
	}
	refused := func(what string, status int, raw []byte, wantStatus int, code string) {
		t.Helper()
		var e struct {
			Error denproto.Error `json:"error"`
		}
		if status != wantStatus || json.Unmarshal(raw, &e) != nil || e.Error.Code != code {
			t.Errorf("%s: %d %s, want %d %s", what, status, raw, wantStatus, code)
		}
	}

	name := "general"
	status, raw := do(http.MethodPost, "/api/channels", denproto.ChannelRequest{Name: &name}, ownerToken)
	var ch denproto.Channel
	if status != http.StatusCreated || json.Unmarshal(raw, &ch) != nil {
		t.Fatalf("create channel: %d %s", status, raw)
	}
	status, raw = do(http.MethodPost, "/api/channels/"+ch.ID+"/messages", denproto.SendRequest{Nonce: denproto.Random(denproto.NonceBytes), Text: "a guide"}, bobToken)
	var msg denproto.Message
	if status != http.StatusCreated || json.Unmarshal(raw, &msg) != nil {
		t.Fatalf("send: %d %s", status, raw)
	}
	saved := "Saved"
	status, raw = do(http.MethodPost, "/api/collections", denproto.CollectionRequest{Name: &saved}, bobToken)
	var col denproto.Collection
	if status != http.StatusCreated || json.Unmarshal(raw, &col) != nil {
		t.Fatalf("create collection: %d %s", status, raw)
	}
	if status, raw = do(http.MethodPost, "/api/collections/"+col.ID+"/items", denproto.CollectionItemRequest{MessageID: msg.ID}, bobToken); status != http.StatusOK {
		t.Fatalf("add item: %d %s", status, raw)
	}

	status, raw = do(http.MethodPost, "/api/collections/"+col.ID+"/links", denproto.CollectionLinkRequest{DenID: away, ChannelID: "4", MessageID: "5"}, bobToken)
	var added denproto.CollectionLinkEvent
	if status != http.StatusOK || json.Unmarshal(raw, &added) != nil || added.Links != 1 || added.AddedAt == 0 || !denproto.Equal(added.DenID, away) {
		t.Fatalf("add link: %d %s", status, raw)
	}
	t.Logf("POST /api/collections/%s/links answers %s", col.ID, raw)

	status, raw = do(http.MethodGet, "/api/collections/"+col.ID+"/links", nil, bobToken)
	var list denproto.CollectionLinks
	if status != http.StatusOK || json.Unmarshal(raw, &list) != nil || len(list.Links) != 1 || list.Collection.Count != 1 || list.Collection.Links != 1 {
		t.Fatalf("list links: %d %s", status, raw)
	}
	t.Logf("GET /api/collections/%s/links answers %s", col.ID, raw)

	// The items read as v1.18.0 read them: the collection and its items, the
	// count of items alone, and no link.
	status, raw = do(http.MethodGet, "/api/collections/"+col.ID+"/items", nil, bobToken)
	if status != http.StatusOK {
		t.Fatalf("items: %d %s", status, raw)
	}
	var top map[string]json.RawMessage
	if err := json.Unmarshal(raw, &top); err != nil || !slices.Equal(slices.Sorted(maps.Keys(top)), []string{"collection", "items"}) {
		t.Fatalf("the items' answer holds %v: %s", slices.Sorted(maps.Keys(top)), raw)
	}
	var items []map[string]json.RawMessage
	if err := json.Unmarshal(top["items"], &items); err != nil || len(items) != 1 {
		t.Fatalf("the items: %s", top["items"])
	}
	if strings.Contains(string(raw), "den_id") || strings.Contains(string(raw), away.String()) || strings.Contains(string(raw), `"channel_id":"4"`) {
		t.Fatalf("the items' answer names a link: %s", raw)
	}
	// What v1.18.0 decodes a collection into, with plain json.Unmarshal.
	var older struct {
		Collection struct {
			ID        string `json:"id"`
			ChannelID string `json:"channel_id,omitempty"`
			Name      string `json:"name"`
			WhoAdds   string `json:"who_adds,omitempty"`
			Count     int    `json:"count"`
			CreatedBy string `json:"created_by,omitempty"`
			CreatedAt int64  `json:"created_at"`
		} `json:"collection"`
		Items []denproto.CollectionItem `json:"items"`
	}
	if err := json.Unmarshal(raw, &older); err != nil || older.Collection.ID != col.ID || older.Collection.Count != 1 || len(older.Items) != 1 || older.Items[0].Message.ID != msg.ID {
		t.Fatalf("as v1.18.0 reads the items: %+v %v", older, err)
	}

	// Refusals.
	status, raw = do(http.MethodPost, "/api/collections/"+col.ID+"/links", denproto.CollectionLinkRequest{DenID: info.ID, ChannelID: "4", MessageID: "6"}, bobToken)
	refused("a link to this den", status, raw, http.StatusBadRequest, denproto.CodeInvalidField)
	status, raw = do(http.MethodPost, "/api/collections/"+col.ID+"/links", map[string]string{"den_id": "not*base64", "channel_id": "4", "message_id": "6"}, bobToken)
	refused("a den ID that isn't base64url", status, raw, http.StatusBadRequest, denproto.CodeMalformed)
	status, raw = do(http.MethodPost, "/api/collections/"+col.ID+"/links", denproto.CollectionLinkRequest{DenID: away, ChannelID: "4", MessageID: "6"}, ownerToken)
	refused("another member's collection", status, raw, http.StatusNotFound, denproto.CodeNotFound)
	status, raw = do(http.MethodGet, "/api/collections/"+col.ID+"/links", nil, ownerToken)
	refused("listing another member's collection", status, raw, http.StatusNotFound, denproto.CodeNotFound)
	status, raw = do(http.MethodDelete, "/api/collections/"+col.ID+"/links/"+info.ID.String()+"/5", nil, bobToken)
	refused("removing a link to this den", status, raw, http.StatusBadRequest, denproto.CodeInvalidField)

	status, raw = do(http.MethodDelete, "/api/collections/"+col.ID+"/links/"+away.String()+"/5", nil, bobToken)
	var removed denproto.CollectionLinkEvent
	if status != http.StatusOK || json.Unmarshal(raw, &removed) != nil || removed.Links != 0 || removed.AddedAt != 0 || removed.MessageID != "5" {
		t.Fatalf("remove link: %d %s", status, raw)
	}
	t.Logf("DELETE /api/collections/%s/links/%s/5 answers %s", col.ID, away, raw)
	status, raw = do(http.MethodDelete, "/api/collections/"+col.ID+"/links/"+away.String()+"/5", nil, bobToken)
	refused("removing it again", status, raw, http.StatusNotFound, denproto.CodeNotFound)
}

// A failure on a route whose path names another den is logged without it.
func TestCollectionLinkFailuresLogNoDen(t *testing.T) {
	f := newFixture(t)
	away := denproto.Bytes(denproto.Random(denproto.IDSize)).String()
	h := &handler{d: f.d, log: f.log}
	r := httptest.NewRequest(http.MethodDelete, "/api/collections/1/links/"+away+"/5", nil)
	rc := chi.NewRouteContext()
	rc.URLParams.Add("id", "1")
	rc.URLParams.Add("den_id", away)
	rc.URLParams.Add("message_id", "5")
	r = r.WithContext(context.WithValue(r.Context(), chi.RouteCtxKey, rc))
	w := httptest.NewRecorder()
	h.failLink(w, r, errors.New("the disk is gone"))
	if w.Code != http.StatusInternalServerError {
		t.Fatalf("a failure answered %d", w.Code)
	}
	f.logged("DELETE /api/collections/1/links/{den_id}/5: the disk is gone")
	if logs, err := f.log.Newest(1 << 20); err != nil || strings.Contains(string(logs), away) {
		t.Fatalf("the log names another den: %s %v", logs, err)
	}
}

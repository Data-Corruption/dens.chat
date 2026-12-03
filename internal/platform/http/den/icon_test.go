package den

import (
	"bytes"
	"encoding/json"
	"net/http"
	"testing"

	"github.com/Data-Corruption/dens.chat/internal/denproto"

	"github.com/coder/websocket"
)

// TestIconOverHTTP checks the den's icon's routes: the owner sets it from
// an upload of theirs and clears it, a member does neither, a member's
// socket hears each change and opens with the icon in its snapshot, and
// every member opens the icon's file until it's cleared.
func TestIconOverHTTP(t *testing.T) {
	f := newFixture(t)
	ownerToken, _ := f.owner()
	bobToken := f.member(ownerToken, "bob")
	upload := func(token denproto.Bytes, side int) denproto.File {
		file := emojiPNG(t, side, side)
		resp := f.upload(token, "icon.png", bytes.NewReader(file), int64(len(file)))
		defer resp.Body.Close()
		var up denproto.File
		if resp.StatusCode != http.StatusCreated || json.NewDecoder(resp.Body).Decode(&up) != nil {
			t.Fatalf("upload an icon: %d %v", resp.StatusCode, denproto.ReadError(resp))
		}
		return up
	}
	// The den's description in the next den.updated a socket reads.
	updated := func(c *websocket.Conn) denproto.Den {
		t.Helper()
		for {
			for _, e := range read(t, c) {
				if e.T != denproto.EventDenUpdated {
					continue
				}
				var info denproto.Den
				if err := json.Unmarshal(e.D, &info); err != nil {
					t.Fatal(err)
				}
				return info
			}
		}
	}
	file := func(token denproto.Bytes, id string) int {
		return f.call(http.MethodGet, "/api/files/"+id, token, nil, nil)
	}

	conn, events := f.dial(bobToken, "")
	defer conn.CloseNow()
	var ready denproto.Ready
	if err := json.Unmarshal(events[0].D, &ready); err != nil || !ready.Den.Icons || ready.Den.Icon != "" {
		t.Fatalf("a den with no icon opens a socket with %v, %q, %v", ready.Den.Icons, ready.Den.Icon, err)
	}

	wantError(t, f.put("/api/den/icon", bobToken, denproto.IconRequest{FileID: upload(bobToken, 128).ID}), http.StatusForbidden, denproto.CodeForbidden)
	if status := f.call(http.MethodDelete, "/api/den/icon", bobToken, nil, nil); status != http.StatusForbidden {
		t.Errorf("a member clearing the icon: %d", status)
	}
	wantError(t, f.put("/api/den/icon", ownerToken, denproto.IconRequest{FileID: upload(ownerToken, 32).ID}), http.StatusBadRequest, denproto.CodeInvalidField)
	wantError(t, f.put("/api/den/icon", ownerToken, map[string]any{"file_id": 7}), http.StatusBadRequest, denproto.CodeMalformed)
	if status := f.call(http.MethodPut, "/api/den/icon", nil, denproto.IconRequest{FileID: "1"}, nil); status != http.StatusUnauthorized {
		t.Errorf("setting the icon with no session: %d", status)
	}

	up := upload(ownerToken, 128)
	var info denproto.Den
	if status := f.call(http.MethodPut, "/api/den/icon", ownerToken, denproto.IconRequest{FileID: up.ID}, &info); status != http.StatusOK || !info.Icons || info.Icon != up.ID {
		t.Fatalf("set: %d %+v", status, info)
	}
	if heard := updated(conn); heard.Icon != up.ID || !heard.Icons {
		t.Errorf("bob heard of the icon %q", heard.Icon)
	}
	if status := file(bobToken, up.ID); status != http.StatusOK {
		t.Errorf("a member opening the icon: %d", status)
	}
	again, events := f.dial(bobToken, "")
	defer again.CloseNow()
	if err := json.Unmarshal(events[0].D, &ready); err != nil || ready.Den.Icon != up.ID {
		t.Errorf("a socket opens with the icon %q, %v", ready.Den.Icon, err)
	}

	if status := f.call(http.MethodDelete, "/api/den/icon", ownerToken, nil, nil); status != http.StatusNoContent {
		t.Fatalf("clear: %d", status)
	}
	if heard := updated(conn); heard.Icon != "" || !heard.Icons {
		t.Errorf("bob heard of the icon %q once it was cleared", heard.Icon)
	}
	if status := file(ownerToken, up.ID); status != http.StatusNotFound {
		t.Errorf("a cleared icon's file: %d", status)
	}
	if status := f.call(http.MethodDelete, "/api/den/icon", ownerToken, nil, nil); status != http.StatusNoContent {
		t.Errorf("clearing no icon: %d", status)
	}
}

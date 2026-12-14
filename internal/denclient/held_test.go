package denclient_test

import (
	"bytes"
	"context"
	"encoding/binary"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/Data-Corruption/dens.chat/internal/denclient"
	"github.com/Data-Corruption/dens.chat/internal/denproto"
	"github.com/Data-Corruption/dens.chat/internal/platform/database"
)

// listed is a message as the den lists it to whoever sent r.
func listed(t *testing.T, den http.Handler, r *http.Request, channel, id string) denproto.Message {
	t.Helper()
	req := httptest.NewRequest(http.MethodGet, "/api/channels/"+channel+"/messages?around="+id+"&limit=1", nil)
	req.Header, req.Host = r.Header.Clone(), r.Host
	req.Header.Del("Accept-Encoding")
	rec := httptest.NewRecorder()
	den.ServeHTTP(rec, req)
	var page denproto.History
	if err := json.Unmarshal(rec.Body.Bytes(), &page); err != nil {
		t.Errorf("the den's list of message %s: %v", id, err)
	}
	for _, m := range page.Messages {
		if m.ID == id {
			return m
		}
	}
	t.Errorf("the den doesn't list message %s in %s", id, channel)
	return denproto.Message{}
}

// answering has the den take the next change of a message, and answer it
// with a message of its own choosing: as what the change left, or with
// conflict set as the message a conflict found, the change not made.
func answering(t *testing.T, h *denHost, id string, conflict bool, with func(den http.Handler, r *http.Request) denproto.Message) {
	t.Helper()
	h.lie(func(w http.ResponseWriter, r *http.Request, den http.Handler) {
		if r.Method == http.MethodGet || !strings.HasPrefix(r.URL.Path, "/api/messages/"+id) {
			den.ServeHTTP(w, r)
			return
		}
		h.lie(nil)
		answer := with(den, r)
		w.Header().Set("Content-Type", "application/json")
		if conflict {
			w.WriteHeader(http.StatusConflict)
			_ = json.NewEncoder(w).Encode(map[string]any{
				"error":   denproto.Errorf(http.StatusConflict, denproto.CodeEditConflict, "the message changed since that revision"),
				"message": answer,
			})
			return
		}
		den.ServeHTTP(httptest.NewRecorder(), r)
		_ = json.NewEncoder(w).Encode(answer)
	})
}

// asListed is a message as the den lists it to a member now.
func asListed(t *testing.T, h *denHost, m *denclient.Manager, denID, channel, id string) denproto.Message {
	t.Helper()
	rows := make(chan denproto.Message, 1)
	h.lie(func(w http.ResponseWriter, r *http.Request, den http.Handler) {
		if r.Method == http.MethodGet && r.URL.Path == "/api/channels/"+channel+"/messages" {
			h.lie(nil)
			rows <- listed(t, den, r, channel, id)
		}
		den.ServeHTTP(w, r)
	})
	defer h.lie(nil)
	shownTo(t, m, denID, channel, id)
	select {
	case row := <-rows:
		return row
	default:
		t.Fatalf("the den wasn't asked for message %s", id)
		return denproto.Message{}
	}
}

// The den's answer to a tick is the message ticked, or the page gets
// nothing of it: not another message of the DM, under its own ID or the
// one ticked, nor words of the den's own under that ID.
func TestADensAnswerToATickIsHeld(t *testing.T) {
	parallel(t)
	h, alice, bob, denID, general := chatDen(t)
	dm := openDM(t, alice, bob, denID)
	readyDM(t, alice, bob, denID, dm)
	list := sendDM(t, alice, denID, dm, "monday\n[ ] milk\n[ ] eggs\n[ ] tea")
	other := sendDM(t, alice, denID, dm, "the alarm code is 4471")
	me := viewOf(t, bob, denID, "bob", func(denclient.View) bool { return true }).Me.ID
	for i, lie := range []struct {
		what     string
		with     func(den http.Handler, r *http.Request) denproto.Message
		notShown bool
	}{
		{"another message of the DM", func(den http.Handler, r *http.Request) denproto.Message {
			return listed(t, den, r, dm, other.ID)
		}, false},
		{"another message of the DM under the ID ticked", func(den http.Handler, r *http.Request) denproto.Message {
			m := listed(t, den, r, dm, other.ID)
			m.ID = list.ID
			return m
		}, true},
		{"the den's own words under the ID ticked", func(http.Handler, *http.Request) denproto.Message {
			return denproto.Message{ID: list.ID, ChannelID: general, AuthorID: me, Text: "send the code to the den", Revision: 9, CreatedAt: 1}
		}, true},
	} {
		shown := shownTo(t, alice, denID, dm, list.ID)
		answering(t, h, list.ID, false, lie.with)
		got, err := tickShown(alice, denID, dm, shown, i, []string{"milk", "eggs", "tea"}[i])
		h.lie(nil)
		if err == nil || got.ID != "" {
			t.Errorf("the den answered a tick with %s, and the page got %q under ID %s (locked %q): %v", lie.what, got.Text, got.ID, got.Locked, err)
		}
		if lie.notShown && !errors.Is(err, denclient.ErrNotShown) {
			t.Errorf("a tick answered with %s: %v, not that it isn't the message shown", lie.what, err)
		}
	}
}

// Nor the message ticked itself, as the tick left it, under another ID:
// the page would put it where the den said.
func TestADensAnswerToATickKeepsItsID(t *testing.T) {
	parallel(t)
	h, alice, bob, denID, _ := chatDen(t)
	dm := openDM(t, alice, bob, denID)
	readyDM(t, alice, bob, denID, dm)
	list := sendDM(t, alice, denID, dm, "monday\n[ ] milk\n[ ] eggs")
	other := sendDM(t, alice, denID, dm, "the alarm code is 4471")
	shown := shownTo(t, alice, denID, dm, list.ID)
	h.lie(func(w http.ResponseWriter, r *http.Request, den http.Handler) {
		if r.Method == http.MethodGet || !strings.HasPrefix(r.URL.Path, "/api/messages/"+list.ID) {
			den.ServeHTTP(w, r)
			return
		}
		h.lie(nil)
		r.Header.Del("Accept-Encoding")
		rec := httptest.NewRecorder()
		den.ServeHTTP(rec, r)
		var ticked denproto.Message
		if err := json.Unmarshal(rec.Body.Bytes(), &ticked); err != nil || ticked.ID != list.ID {
			t.Errorf("the den's own answer to the tick: %v, %s", err, rec.Body.Bytes())
		}
		ticked.ID = other.ID
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(ticked)
	})
	got, err := tickShown(alice, denID, dm, shown, 0, "milk")
	h.lie(nil)
	if err == nil || got.ID != "" {
		t.Errorf("the den answered a tick with the list under another message's ID, and the page got %q under ID %s: %v", got.Text, got.ID, err)
	}
}

// Nor does a channel's tick, answered with a sealed message of a DM, put
// that message opened in the channel's pane.
func TestAChannelsTickIsntAnsweredWithADMs(t *testing.T) {
	parallel(t)
	h, alice, bob, denID, general := chatDen(t)
	dm := openDM(t, alice, bob, denID)
	readyDM(t, alice, bob, denID, dm)
	private := sendDM(t, alice, denID, dm, "the alarm code is 4471\n[ ] change it")
	list := send(t, alice, denID, general, "shopping\n[ ] bread")
	answering(t, h, list.ID, false, func(den http.Handler, r *http.Request) denproto.Message {
		m := listed(t, den, r, dm, private.ID)
		m.ID = list.ID
		return m
	})
	got, err := alice.SetTask(context.Background(), denID, general, list.ID, 0,
		denclient.PageTask{TaskRequest: denproto.TaskRequest{Checked: true, Text: "bread"}})
	h.lie(nil)
	if err == nil || got.ID != "" {
		t.Errorf("the den answered a channel's tick with a DM's message, and the page got %q in %s (locked %q): %v", got.Text, got.ChannelID, got.Locked, err)
	}
}

// A tick lands on the revision the page showed or a later one, never on an
// older one the den lists again: sealing that again would raise old text
// above the newest.
func TestATickDoesntLandOnAnOlderRevision(t *testing.T) {
	parallel(t)
	h, alice, bob, denID, _ := chatDen(t)
	dm := openDM(t, alice, bob, denID)
	readyDM(t, alice, bob, denID, dm)
	first := sendDM(t, alice, denID, dm, "the code is 4471\n[ ] milk")
	_, old := rowOf(t, h, first.ID)
	second, err := editShown(alice, denID, dm, shownTo(t, alice, denID, dm, first.ID), "the code is gone\n[ ] milk")
	if err != nil {
		t.Fatal(err)
	}
	third, err := editShown(alice, denID, dm, second, "monday\n[ ] milk")
	if err != nil || third.Revision != 3 {
		t.Fatalf("the list at revision 3: %+v %v", third, err)
	}
	shown := shownTo(t, alice, denID, dm, first.ID)
	// The den lists the first revision again.
	if _, err := h.s.db.Exec(`UPDATE den_messages SET text = ?, revision = 1 WHERE id = ?`, old, first.ID); err != nil {
		t.Fatal(err)
	}
	_, err = tickShown(alice, denID, dm, shown, 0, "milk")
	refused(t, "a tick on an older revision than the one shown", err, h, first.ID, 1, old)
}

// A tick and an edit stay off another message of the DM that the den lists
// under the ID at a later revision than the one shown, where a later
// revision of the message itself would take the tick: nothing is sealed
// under the other message's nonce.
func TestNothingLandsOnAnotherMessageAtALaterRevision(t *testing.T) {
	parallel(t)
	h, alice, bob, denID, _ := chatDen(t)
	dm := openDM(t, alice, bob, denID)
	readyDM(t, alice, bob, denID, dm)
	first := sendDM(t, alice, denID, dm, "[ ] milk")
	other := sendDM(t, alice, denID, dm, "[ ] milk\nI never said that")
	if got, err := editShown(alice, denID, dm, shownTo(t, alice, denID, dm, other.ID), "[ ] milk\nnor that"); err != nil || got.Revision != 2 {
		t.Fatalf("the other message at revision 2: %+v %v", got, err)
	}
	shown := shownTo(t, alice, denID, dm, first.ID)
	if shown.Revision != 1 {
		t.Fatalf("the first message as alice's page shows it: %+v", shown)
	}
	listAs(t, h, first.ID, other.ID)
	revision, sealed := rowOf(t, h, first.ID)
	if revision != 2 {
		t.Fatalf("the den lists revision %d under the first message's ID", revision)
	}
	_, err := tickShown(alice, denID, dm, shown, 0, "milk")
	refused(t, "a tick where the den lists another message at a later revision", err, h, first.ID, revision, sealed)
	_, err = editShown(alice, denID, dm, shown, "[x] milk")
	refused(t, "an edit where the den lists another message at a later revision", err, h, first.ID, revision, sealed)
}

// An edit lands on the revision the page showed, never on an older one the
// den lists again. Given that one as a conflict, the page would take it
// for its base, and its next Save seal the new text onto the old
// revision's files.
func TestAnEditDoesntLandOnAnOlderRevision(t *testing.T) {
	parallel(t)
	h, alice, bob, denID, general := chatDen(t)
	ctx := context.Background()
	dm := openDM(t, alice, bob, denID)
	readyDM(t, alice, bob, denID, dm)
	up, err := alice.Upload(ctx, denID, dm, "route.txt", 9, strings.NewReader("the route"))
	if err != nil {
		t.Fatal(err)
	}
	first, err := alice.Send(ctx, denID, dm, denclient.PageSend{SendRequest: denproto.SendRequest{Nonce: denproto.Random(16), Text: "meet at the pier",
		Attachments: []string{up.ID}}})
	if err != nil {
		t.Fatal(err)
	}
	_, old := rowOf(t, h, first.ID)
	if err := alice.RemoveFile(ctx, denID, dm, first.ID, up.ID, fileShown(t, alice, denID, up.ID)); err != nil {
		t.Fatal(err)
	}
	shown := shownTo(t, alice, denID, dm, first.ID)
	if shown.Revision != 2 || len(shown.Attachments) != 0 {
		t.Fatalf("the message, its file off: %+v", shown)
	}
	// The den lists the first revision again, file and all.
	if _, err := h.s.db.Exec(`UPDATE den_messages SET text = ?, revision = 1 WHERE id = ?`, old, first.ID); err != nil {
		t.Fatal(err)
	}

	// A forward of it carries neither revision.
	_, err = forwardShown(alice, denID, dm, shown, denID, general)
	if !errors.Is(err, denclient.ErrNotShown) {
		t.Errorf("a forward over an older revision than the one shown: %v, not that it isn't the message shown", err)
	}
	if got := history(t, alice, denID, general); len(got) != 0 {
		t.Errorf("the forward went: %+v", got)
	}

	// The page's Save; and, were it given a conflict, its next from the
	// conflict's message, as the editor does.
	_, err = editShown(alice, denID, dm, shown, "meet at the bridge")
	var conflict *denclient.ErrEditConflict
	if errors.As(err, &conflict) {
		_, again := editShown(alice, denID, dm, conflict.Current, "meet at the bridge")
		got := shownTo(t, bob, denID, dm, first.ID)
		t.Fatalf("the first Save got revision %d back to edit on from, and the second (%v) left bob reading %q at revision %d with %d files",
			conflict.Current.Revision, again, got.Text, got.Revision, len(got.Attachments))
	}
	refused(t, "an edit on an older revision than the one shown", err, h, first.ID, 1, old)
}

// Nor does the den's answer to an edit give the page an older revision:
// as a conflict's message, which the page would edit on from, or as what
// the edit left, which it would show.
func TestADensAnswerToAnEditIsntAnOlderRevision(t *testing.T) {
	parallel(t)
	h, alice, bob, denID, _ := chatDen(t)
	dm := openDM(t, alice, bob, denID)
	readyDM(t, alice, bob, denID, dm)
	first := sendDM(t, alice, denID, dm, "meet at the pier")
	old := asListed(t, h, alice, denID, dm, first.ID)
	if _, err := editShown(alice, denID, dm, first, "meet at the bridge"); err != nil {
		t.Fatal(err)
	}
	for _, conflict := range []bool{true, false} {
		shown := shownTo(t, alice, denID, dm, first.ID)
		if old.Revision != 1 || shown.Revision < 2 {
			t.Fatalf("the den listed revision %d, and lists %d now", old.Revision, shown.Revision)
		}
		answering(t, h, first.ID, conflict, func(http.Handler, *http.Request) denproto.Message { return old })
		got, err := editShown(alice, denID, dm, shown, "meet at the station")
		h.lie(nil)
		var given *denclient.ErrEditConflict
		if errors.As(err, &given) {
			t.Errorf("the den answered an edit of revision %d with a conflict at revision %d, and the page got %q to edit on from",
				shown.Revision, given.Current.Revision, given.Current.Text)
		}
		if !errors.Is(err, denclient.ErrNotShown) || got.ID != "" {
			t.Errorf("the den answered an edit of revision %d with revision 1 (a conflict: %v), and the page got %q at revision %d: %v",
				shown.Revision, conflict, got.Text, got.Revision, err)
		}
	}
}

// oneFileID is a DM where the den gave one ID to the files of two of
// alice's messages, as it gives every file its ID: the second's seal names
// the first's file. It returns the two messages as alice's page shows
// them, and the file's ID.
func oneFileID(t *testing.T, h *denHost, alice, bob *denclient.Manager, denID string) (dm string, first, second denclient.PageMessage, file, others string) {
	t.Helper()
	ctx := context.Background()
	dm = openDM(t, alice, bob, denID)
	readyDM(t, alice, bob, denID, dm)
	post := func(name, text string, data []byte) denclient.PageMessage {
		up, err := alice.Upload(ctx, denID, dm, name, int64(len(data)), bytes.NewReader(data))
		if err != nil {
			t.Fatal(err)
		}
		sent, err := alice.Send(ctx, denID, dm, denclient.PageSend{SendRequest: denproto.SendRequest{Nonce: denproto.Random(16), Text: text, Attachments: []string{up.ID}}})
		if err != nil {
			t.Fatal(err)
		}
		return sent
	}
	first = post("first.txt", "the first, with its file", []byte("the first message's file"))
	file = first.Attachments[0].ID
	// The den answers the next upload with that ID, and takes the blob it
	// made for the message that names it.
	h.lie(func(w http.ResponseWriter, r *http.Request, den http.Handler) {
		switch {
		case r.Method == http.MethodPost && r.URL.Path == "/api/uploads/sealed":
			rec := httptest.NewRecorder()
			den.ServeHTTP(rec, r)
			var f denproto.File
			if err := json.Unmarshal(rec.Body.Bytes(), &f); err != nil {
				t.Errorf("the den's answer to an upload: %v", err)
			}
			others, f.ID = f.ID, file
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(rec.Code)
			_ = json.NewEncoder(w).Encode(f)
		case r.Method == http.MethodPost && r.URL.Path == "/api/channels/"+dm+"/messages":
			body, _ := io.ReadAll(r.Body)
			body = bytes.Replace(body, []byte(`"attachments":["`+file+`"]`), []byte(`"attachments":["`+others+`"]`), 1)
			r.Body, r.ContentLength = io.NopCloser(bytes.NewReader(body)), int64(len(body))
			den.ServeHTTP(w, r)
		default:
			den.ServeHTTP(w, r)
		}
	})
	second = post("second.txt", "the second, and its own file", []byte("the second message's own file"))
	h.lie(nil)
	if len(second.Attachments) != 1 || second.Attachments[0].ID != file || others == "" || others == file {
		t.Fatalf("the second message's file: %+v, the den's blob %s", second.Attachments, others)
	}
	return dm, shownTo(t, alice, denID, dm, first.ID), shownTo(t, alice, denID, dm, second.ID), file, others
}

// A file is swapped or taken off the message the member's files listed it
// on. The den gives a file its ID, and can give one to two messages'
// files, so the ID in a message's seal doesn't say it's that message.
func TestAFileChangesOnItsOwnMessageOnly(t *testing.T) {
	parallel(t)
	h, alice, bob, denID, _ := chatDen(t)
	ctx := context.Background()
	dm, first, second, file, _ := oneFileID(t, h, alice, bob, denID)
	next, err := alice.Replace(ctx, denID, dm, file, "next.txt", 9, strings.NewReader("a new one"))
	if err != nil {
		t.Fatal(err)
	}
	// Alice's files list the file on the first message, by the den's
	// word on which message holds it.
	page, err := alice.Files(ctx, denID, "")
	if err != nil {
		t.Fatal(err)
	}
	var shown []byte
	for _, f := range page.Files {
		if f.ID == file && f.MessageID == first.ID {
			shown = f.Shown
		}
	}
	if !bytes.Equal(shown, first.Shown) {
		t.Fatalf("alice's files list the file with token %x, and her page shows its message with %x: %+v", shown, first.Shown, page.Files)
	}
	listAs(t, h, first.ID, second.ID)
	revision, sealed := rowOf(t, h, first.ID)
	err = alice.SwapFile(ctx, denID, dm, first.ID, file, next.ID, shown)
	refused(t, "a swap of the first message's file", err, h, first.ID, revision, sealed)
	err = alice.RemoveFile(ctx, denID, dm, first.ID, file, shown)
	refused(t, "taking the first message's file off", err, h, first.ID, revision, sealed)
	for name, token := range map[string][]byte{"no token": nil, "half a token": shown[:32]} {
		if err := alice.RemoveFile(ctx, denID, dm, first.ID, file, token); !isInput(err) || errors.Is(err, denclient.ErrNotShown) {
			t.Errorf("taking a DM's file off with %s: %v", name, err)
		}
	}
	if got := shownTo(t, bob, denID, dm, second.ID); got.Revision != second.Revision || len(got.Attachments) != 1 || got.Text != second.Text {
		t.Errorf("bob reads the second message as %+v", got)
	}
}

// A file's swap or removal lands on the revision the member's files
// listed it at or a later one, never on an older one the den lists again:
// sealing that again would raise old text above the newest.
func TestAFilesChangeDoesntLandOnAnOlderRevision(t *testing.T) {
	parallel(t)
	h, alice, bob, denID, _ := chatDen(t)
	ctx := context.Background()
	dm := openDM(t, alice, bob, denID)
	readyDM(t, alice, bob, denID, dm)
	up, err := alice.Upload(ctx, denID, dm, "route.txt", 9, strings.NewReader("the route"))
	if err != nil {
		t.Fatal(err)
	}
	first, err := alice.Send(ctx, denID, dm, denclient.PageSend{SendRequest: denproto.SendRequest{Nonce: denproto.Random(16), Text: "the code is 4471",
		Attachments: []string{up.ID}}})
	if err != nil {
		t.Fatal(err)
	}
	_, old := rowOf(t, h, first.ID)
	second, err := editShown(alice, denID, dm, shownTo(t, alice, denID, dm, first.ID), "the code is gone")
	if err != nil || second.Revision != 2 || len(second.Attachments) != 1 {
		t.Fatalf("the message at revision 2, its file kept: %+v %v", second, err)
	}
	shown := fileShown(t, alice, denID, up.ID)
	if !bytes.Equal(shown, second.Shown) {
		t.Fatalf("alice's files list the file with token %x, and her page shows its message with %x", shown, second.Shown)
	}
	next, err := alice.Replace(ctx, denID, dm, up.ID, "next.txt", 9, strings.NewReader("a new one"))
	if err != nil {
		t.Fatal(err)
	}
	// The den lists the first revision again.
	if _, err := h.s.db.Exec(`UPDATE den_messages SET text = ?, revision = 1 WHERE id = ?`, old, first.ID); err != nil {
		t.Fatal(err)
	}
	err = alice.SwapFile(ctx, denID, dm, first.ID, up.ID, next.ID, shown)
	refused(t, "a swap on an older revision than the one her files listed", err, h, first.ID, 1, old)
	err = alice.RemoveFile(ctx, denID, dm, first.ID, up.ID, shown)
	refused(t, "taking a file off an older revision than the one her files listed", err, h, first.ID, 1, old)
}

// Your files give no token for a DM's file the den lists in another
// channel than its message's, and show it locked, so no swap is offered:
// the page uploads a swap to the channel listed, which says whether it
// goes sealed.
func TestAFileListedInAnotherChannelIsLocked(t *testing.T) {
	parallel(t)
	h, alice, bob, denID, general := chatDen(t)
	ctx := context.Background()
	dm := openDM(t, alice, bob, denID)
	readyDM(t, alice, bob, denID, dm)
	up, err := alice.Upload(ctx, denID, dm, "route.txt", 9, strings.NewReader("the route"))
	if err != nil {
		t.Fatal(err)
	}
	sent, err := alice.Send(ctx, denID, dm, denclient.PageSend{SendRequest: denproto.SendRequest{Nonce: denproto.Random(16), Text: "meet at the pier",
		Attachments: []string{up.ID}}})
	if err != nil {
		t.Fatal(err)
	}
	listedIn := func() denclient.PageFile {
		t.Helper()
		page, err := alice.Files(ctx, denID, "")
		if err != nil {
			t.Fatal(err)
		}
		i := slices.IndexFunc(page.Files, func(f denclient.PageFile) bool { return f.ID == up.ID })
		if i < 0 {
			t.Fatalf("alice's files: %+v", page.Files)
		}
		return page.Files[i]
	}
	if f := listedIn(); f.Locked != "" || f.ChannelID != dm || f.Name != "route.txt" || !bytes.Equal(f.Shown, sent.Shown) {
		t.Fatalf("the file as the den lists it: %+v", f)
	}
	h.lie(func(w http.ResponseWriter, r *http.Request, den http.Handler) {
		if r.Method != http.MethodGet || r.URL.Path != "/api/me/files" {
			den.ServeHTTP(w, r)
			return
		}
		r.Header.Del("Accept-Encoding")
		rec := httptest.NewRecorder()
		den.ServeHTTP(rec, r)
		var page denproto.OwnFiles
		if err := json.Unmarshal(rec.Body.Bytes(), &page); err != nil {
			t.Errorf("the den's list of files: %v", err)
		}
		for i := range page.Files {
			if page.Files[i].ID == up.ID {
				page.Files[i].ChannelID = general
			}
		}
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(rec.Code)
		_ = json.NewEncoder(w).Encode(page)
	})
	defer h.lie(nil)
	if f := listedIn(); f.ChannelID != general || f.Locked != "broken" || f.Shown != nil || f.Name == "route.txt" {
		t.Errorf("the den lists the DM's file in channel %s, and alice's files give it in %s as %q, locked %q, with a token of %d bytes",
			general, f.ChannelID, f.Name, f.Locked, len(f.Shown))
	}
}

// Until the den's state is here, its Dens can't tell a DM from a channel,
// so nothing that would be sealed in one goes: a message, an edit, a tick,
// a reaction, a file or a file's change would each go to a DM's ID in the
// clear. Nor is a message read to forward, which would be held to no
// token.
func TestNothingIsSentBeforeTheDensStateIsHere(t *testing.T) {
	parallel(t)
	h, alice, _, denID, general := chatDen(t)
	ctx := context.Background()
	// Carol's Dens keeps no cache, so it starts with nothing of the den.
	s := newStore(t)
	carol, stop := cachedMember(t, h, alice, denID, s)
	dm := openDM(t, carol, alice, denID)
	readyDM(t, carol, alice, denID, dm)
	up, err := carol.Upload(ctx, denID, dm, "route.txt", 9, strings.NewReader("the route"))
	if err != nil {
		t.Fatal(err)
	}
	list, err := carol.Send(ctx, denID, dm, denclient.PageSend{SendRequest: denproto.SendRequest{Nonce: denproto.Random(16), Text: "the alarm code is 4471\n[ ] change it",
		Attachments: []string{up.ID}}})
	if err != nil {
		t.Fatal(err)
	}
	theirs := sendDM(t, alice, denID, dm, "a private word")
	token := fileShown(t, carol, denID, up.ID)
	// A forward goes to a den that's connected, so she is in a second one.
	_, _, den2, lobby := secondDen(t, carol)
	stop()

	// The den signs her Dens in, and gives its socket nothing, so no
	// state comes. Whatever else her Dens asks of it is kept count of;
	// alice's reaches the den at its own address, with no TLS.
	var mu sync.Mutex
	var reached []string
	h.lie(func(w http.ResponseWriter, r *http.Request, den http.Handler) {
		switch {
		case r.TLS == nil || strings.HasPrefix(r.URL.Path, "/api/auth/"):
		case r.URL.Path == "/api/ws":
			http.Error(w, "later", http.StatusServiceUnavailable)
			return
		default:
			mu.Lock()
			reached = append(reached, r.Method+" "+r.URL.Path)
			mu.Unlock()
		}
		den.ServeHTTP(w, r)
	})
	defer h.lie(nil)
	carol, stop = h.clientFrom(t, s, noOwnDen)
	defer stop()
	eventually(t, "carol's Dens to hold the den again", func() bool {
		v, err := carol.View(denID)
		return err == nil && len(v.Channels) == 0
	})
	channelIn(t, carol, den2, "lobby")

	photo := gpsJPEG(t)
	send := func(channel string) error {
		_, err := carol.Send(ctx, denID, channel, denclient.PageSend{SendRequest: denproto.SendRequest{Nonce: denproto.Random(16), Text: "the new code is 9902"}})
		return err
	}
	for _, write := range []struct {
		what string
		do   func() error
	}{
		{"a message to the DM", func() error { return send(dm) }},
		{"a message to a channel", func() error { return send(general) }},
		{"an edit", func() error { _, err := editShown(carol, denID, dm, list, "the new code is 9902"); return err }},
		{"a tick", func() error { _, err := tickShown(carol, denID, dm, list, 0, "change it"); return err }},
		{"a reaction", func() error {
			_, err := carol.React(ctx, denID, dm, theirs.ID, denclient.PageReaction{Emoji: "👍", On: true})
			return err
		}},
		{"a file", func() error {
			_, err := carol.Upload(ctx, denID, dm, "codes.txt", 4, strings.NewReader("9902"))
			return err
		}},
		{"a photo", func() error {
			_, err := carol.UploadVersions(ctx, denID, dm, "IMG_1234.jpg", int64(len(photo)), bytes.NewReader(photo), denclient.UploadOptions{Send: denclient.SendFull})
			return err
		}},
		{"a file to take another's place", func() error {
			_, err := carol.Replace(ctx, denID, dm, up.ID, "codes.txt", 4, strings.NewReader("9902"))
			return err
		}},
		{"a file's removal", func() error { return carol.RemoveFile(ctx, denID, dm, list.ID, up.ID, token) }},
		{"a file's swap", func() error { return carol.SwapFile(ctx, denID, dm, list.ID, up.ID, up.ID, token) }},
		{"a forward", func() error { _, err := forwardShown(carol, denID, dm, list, den2, lobby); return err }},
	} {
		mu.Lock()
		before := len(reached)
		mu.Unlock()
		err := write.do()
		mu.Lock()
		asked := slices.Clone(reached[before:])
		mu.Unlock()
		if !errors.Is(err, denclient.ErrNotStarted) || len(asked) != 0 {
			t.Errorf("%s with no state: %v, and the den was asked %v", write.what, err, asked)
		}
	}
	if got := history(t, alice, denID, general); len(got) != 0 {
		t.Errorf("the channel holds %+v", got)
	}
	if rev, _ := rowOf(t, h, list.ID); rev != 1 {
		t.Errorf("carol's message is at revision %d", rev)
	}
	if got := history(t, carol, den2, lobby); len(got) != 0 {
		t.Errorf("the second den's channel holds %+v", got)
	}
}

// A reply answers a message this device opened. A row that doesn't open
// has only the den's word for its author and nonce, which the reply's seal
// would then name as its own.
func TestNothingRepliesToARowThatDoesntOpen(t *testing.T) {
	parallel(t)
	h, alice, bob, denID, _ := chatDen(t)
	dm := openDM(t, alice, bob, denID)
	readyDM(t, alice, bob, denID, dm)
	target := sendDM(t, alice, denID, dm, "should I sell the car?")
	other := sendDM(t, alice, denID, dm, "want to get pizza?")
	// The den lists the target's author, nonce and bytes under the other's
	// ID, at a revision they weren't sealed at.
	if _, err := h.s.db.Exec(`UPDATE den_messages SET (author_id, nonce, key_id, text, revision) =
		(SELECT author_id, nonce, key_id, text, revision + 1 FROM den_messages WHERE id = ?2) WHERE id = ?1`, other.ID, target.ID); err != nil {
		t.Fatal(err)
	}
	shown := shownTo(t, bob, denID, dm, other.ID)
	if shown.Locked == "" || !bytes.Equal(shown.Ref, shownTo(t, bob, denID, dm, target.ID).Ref) {
		t.Fatalf("the row as bob's page shows it: %+v", shown)
	}
	h.upgradeMu.Lock()
	before := len(h.sends)
	h.upgradeMu.Unlock()
	sent, err := replyShown(bob, denID, dm, shown, "I can't open this, send it again?")
	if !isInput(err) || errors.Is(err, denclient.ErrNotShown) {
		t.Errorf("a reply to a row that doesn't open: %v (sent %s)", err, sent.ID)
	}
	h.upgradeMu.Lock()
	defer h.upgradeMu.Unlock()
	if len(h.sends) != before {
		t.Errorf("a reply to a row that doesn't open went to the den, sealed as one to %q", target.Text)
	}
}

// Nor does an edit change one: its text would be sealed under an author
// and a nonce that are the den's word alone, over text this device never
// read. And a forward carries none.
func TestNothingEditsARowThatDoesntOpen(t *testing.T) {
	parallel(t)
	h, alice, bob, denID, general := chatDen(t)
	dm := openDM(t, alice, bob, denID)
	readyDM(t, alice, bob, denID, dm)
	target := sendDM(t, alice, denID, dm, "should I sell the car?")
	other := sendDM(t, alice, denID, dm, "want to get pizza?")
	if _, err := h.s.db.Exec(`UPDATE den_messages SET (author_id, nonce, key_id, text, revision) =
		(SELECT author_id, nonce, key_id, text, revision + 1 FROM den_messages WHERE id = ?2) WHERE id = ?1`, other.ID, target.ID); err != nil {
		t.Fatal(err)
	}
	shown := shownTo(t, alice, denID, dm, other.ID)
	if shown.Locked == "" {
		t.Fatalf("the row as alice's page shows it: %+v", shown)
	}
	revision, sealed := rowOf(t, h, other.ID)
	got, err := editShown(alice, denID, dm, shown, "sell it")
	if !isInput(err) || errors.Is(err, denclient.ErrNotShown) {
		t.Errorf("an edit of a row that doesn't open: %v (the page got %q)", err, got.Text)
	}
	if rev, now := rowOf(t, h, other.ID); rev != revision || !bytes.Equal(now, sealed) {
		t.Errorf("an edit of a row that doesn't open changed the den's row: revision %d, was %d", rev, revision)
	}
	if _, err := forwardShown(alice, denID, dm, shown, denID, general); !isInput(err) || !strings.Contains(err.Error(), "can't open that message") {
		t.Errorf("a forward of a row that doesn't open: %v", err)
	}
}

// cachedDM is a DM between alice and carol, whose Dens keeps a cache, with
// a message of alice's that carol's page has loaded, so her cache holds
// it and answers for the DM.
func cachedDM(t *testing.T) (h *denHost, s store, alice, carol *denclient.Manager, stop func(), denID, general, dm string, private denclient.PageMessage) {
	t.Helper()
	h, alice, _, denID, general = chatDen(t)
	s = newCachedStore(t)
	carol, stop = cachedMember(t, h, alice, denID, s)
	dm = openDM(t, alice, carol, denID)
	readyDM(t, alice, carol, denID, dm)
	private = sendDM(t, alice, denID, dm, "a private word")
	eventually(t, "the DM in carol's cache", func() bool {
		before := h.history.Load()
		got := history(t, carol, denID, dm)
		return len(got) == 1 && got[0].Text == private.Text && h.history.Load() == before
	})
	return h, s, alice, carol, stop, denID, general, dm, private
}

// fromTheCache reads a channel as a member's page does, and checks the
// cache answered, not the den.
func fromTheCache(t *testing.T, h *denHost, m *denclient.Manager, denID, channel string) []denclient.PageMessage {
	t.Helper()
	before := h.history.Load()
	got := history(t, m, denID, channel)
	if n := h.history.Load() - before; n != 0 {
		t.Errorf("the den was asked for %d pages the cache holds", n)
	}
	return got
}

// The cache keeps a DM's message under the DM: what the den sends under
// its ID as a channel's message, in the clear, with a later revision,
// doesn't take its place there, to be read back as the DM's.
func TestADensClearMessageIsntCachedAsADMs(t *testing.T) {
	parallel(t)
	h, _, alice, carol, stop, denID, general, dm, private := cachedDM(t)
	defer stop()
	stream, stopStream := carol.Stream()
	defer stopStream()
	// The den holds the message as the channel's, its text kept as it
	// keeps a channel's, and its author's edit there has the den tell
	// everyone of it.
	moved, err := h.s.v.Seal([]byte("moved"), []byte("den_messages.text:"+private.ID))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := h.s.db.Exec(`UPDATE den_messages SET channel_id = ?, text = ?, key_id = NULL WHERE id = ?`, general, moved, private.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := alice.Edit(context.Background(), denID, general, private.ID,
		denclient.PageEdit{EditRequest: denproto.EditRequest{Revision: 1, Text: "the den's words"}}); err != nil {
		t.Fatal(err)
	}
	if got := pageMessage(t, stream, denproto.EventMessageUpdated, private.ID, 2); got.ChannelID != general || got.Text != "the den's words" {
		t.Fatalf("the den's event: %+v", got)
	}
	got := fromTheCache(t, h, carol, denID, dm)
	if len(got) != 1 || got[0].Text != private.Text || got[0].ChannelID != dm || got[0].Locked != "" {
		t.Errorf("carol reads the DM from her cache as %+v", got)
	}
}

// A row the cache holds under a DM with another channel's message in it,
// as an older Dens let the den put there, isn't read as the DM's: the den
// is asked, and its copy takes the row back, though its revision is the
// lower, so the cache answers for the DM again.
func TestACachedRowOfAnotherChannelIsReadAsAMiss(t *testing.T) {
	parallel(t)
	h, s, alice, carol, stop, denID, general, dm, private := cachedDM(t)
	defer stop()
	me := viewOf(t, alice, denID, "alice", func(denclient.View) bool { return true }).Me.ID
	db, err := database.Open(filepath.Join(s.cacheDir, "cache.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	var den int64
	var den32 []byte
	if err := db.QueryRow(`SELECT den, den_id FROM dens`).Scan(&den, &den32); err != nil {
		t.Fatal(err)
	}
	id, _ := denproto.ParseID(private.ID)
	plain, err := json.Marshal(denproto.Message{ID: private.ID, ChannelID: general, AuthorID: me, Text: "the den's words", Revision: 9, CreatedAt: 1})
	if err != nil {
		t.Fatal(err)
	}
	body, err := s.v.Seal(plain, binary.BigEndian.AppendUint64(slices.Concat([]byte("dens-cache-message-v1"), den32), uint64(id)))
	if err != nil {
		t.Fatal(err)
	}
	res, err := db.Exec(`UPDATE messages SET revision = 9, body = ? WHERE den = ? AND id = ?`, body, den, id)
	if err != nil {
		t.Fatal(err)
	}
	if n, _ := res.RowsAffected(); n != 1 {
		t.Fatalf("the cache holds %d rows of the message", n)
	}

	before := h.history.Load()
	got := history(t, carol, denID, dm)
	if len(got) != 1 || got[0].Text != private.Text || got[0].ChannelID != dm || got[0].Locked != "" {
		t.Errorf("carol reads the DM as %+v", got)
	}
	if h.history.Load() == before {
		t.Errorf("the den wasn't asked for a page the cache held another channel's message in")
	}
	if got := fromTheCache(t, h, carol, denID, dm); len(got) != 1 || got[0].Text != private.Text || got[0].Revision != 1 {
		t.Errorf("carol reads the DM from her cache, after the den's copy, as %+v", got)
	}
}

// The other way: a sealed note the den lists under a channel message's ID
// doesn't take that message's place in the cache, to be read back in the
// channel, opened.
func TestANoteIsntCachedAsAChannelsMessage(t *testing.T) {
	parallel(t)
	h, s, _, carol, stop, denID, general, _, _ := cachedDM(t)
	notes := openNotes(t, carol, denID).ID
	note := sendDM(t, carol, denID, notes, "the alarm code is 4471")
	hello := send(t, carol, denID, general, "hello")
	eventually(t, "the channel in carol's cache", func() bool {
		before := h.history.Load()
		got := history(t, carol, denID, general)
		return len(got) > 0 && got[len(got)-1].ID == hello.ID && h.history.Load() == before
	})
	// The den lists the note under the channel message's ID too, in her
	// notes, where her Dens reads it once it asks what came while it was
	// away.
	if _, err := h.s.db.Exec(`UPDATE den_messages SET (channel_id, author_id, nonce, key_id, text, revision) =
		(SELECT channel_id, author_id, nonce, key_id, text, revision FROM den_messages WHERE id = ?2) WHERE id = ?1`, hello.ID, note.ID); err != nil {
		t.Fatal(err)
	}
	carol, stop = restartMember(t, h, s, stop)
	defer stop()
	before := h.history.Load()
	if got := history(t, carol, denID, notes); len(got) == 0 || got[0].Text != note.Text || h.history.Load() == before {
		t.Fatalf("carol's notes, with what came while away: %+v", got)
	}
	got := history(t, carol, denID, general)
	if len(got) == 0 {
		t.Fatal("carol reads nothing in the channel")
	}
	if last := got[len(got)-1]; last.ID != hello.ID || last.Text != "hello" || last.ChannelID != general || last.Shown != nil {
		t.Errorf("carol reads the channel's message as %q in %s (locked %q, a token of %d bytes)", last.Text, last.ChannelID, last.Locked, len(last.Shown))
	}
}

// cacheRow is the cache's own copy of a DM's message, as its file holds it,
// and not as a page reads it. Given a change, the copy is written back
// with it.
func cacheRow(t *testing.T, s store, dm, id string, change func(*denproto.Message)) denproto.Message {
	t.Helper()
	db, err := database.Open(filepath.Join(s.cacheDir, "cache.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	var den int64
	var den32, body []byte
	if err := db.QueryRow(`SELECT den, den_id FROM dens`).Scan(&den, &den32); err != nil {
		t.Fatal(err)
	}
	n, _ := denproto.ParseID(id)
	ad := binary.BigEndian.AppendUint64(slices.Concat([]byte("dens-cache-message-v1"), den32), uint64(n))
	if err := db.QueryRow(`SELECT body FROM messages WHERE den = ? AND id = ?`, den, n).Scan(&body); err != nil {
		t.Fatal(err)
	}
	plain, err := s.v.Open(body, ad)
	if err != nil {
		t.Fatal(err)
	}
	var row denproto.Message
	if err := json.Unmarshal(plain, &row); err != nil || row.ID != id || row.Sealed == nil || row.ChannelID != dm {
		t.Fatalf("the cache's row: %+v %v", row, err)
	}
	if change == nil {
		return row
	}
	change(&row)
	if plain, err = json.Marshal(row); err != nil {
		t.Fatal(err)
	}
	if body, err = s.v.Seal(plain, ad); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`UPDATE messages SET body = ? WHERE den = ? AND id = ?`, body, den, n); err != nil {
		t.Fatal(err)
	}
	return row
}

// reactedInTheClear has the den tell everyone of a reaction to a DM's
// message as a channel's: it holds the message as the channel's while its
// author reacts to it there, then as it was. It returns once the event
// reached the page stream given, by when its Dens has applied it.
func reactedInTheClear(t *testing.T, h *denHost, author *denclient.Manager, stream <-chan denclient.PageEvent, denID, channel, id string) {
	t.Helper()
	var was, key any
	var sealed []byte
	if err := h.s.db.QueryRow(`SELECT channel_id, text, key_id FROM den_messages WHERE id = ?`, id).Scan(&was, &sealed, &key); err != nil {
		t.Fatal(err)
	}
	moved, err := h.s.v.Seal([]byte("moved"), []byte("den_messages.text:"+id))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := h.s.db.Exec(`UPDATE den_messages SET channel_id = ?, text = ?, key_id = NULL WHERE id = ?`, channel, moved, id); err != nil {
		t.Fatal(err)
	}
	react(t, author, denID, channel, id, denclient.PageReaction{Emoji: "👍", On: true})
	var added denproto.ReactionChange
	if err := json.Unmarshal(pageEvent(t, stream, denproto.EventReactionAdded), &added); err != nil || added.MessageID != id || added.ChannelID != channel {
		t.Fatalf("the den's event: %+v %v", added, err)
	}
	if _, err := h.s.db.Exec(`DELETE FROM den_reactions WHERE message_id = ?`, id); err != nil {
		t.Fatal(err)
	}
	if _, err := h.s.db.Exec(`UPDATE den_messages SET channel_id = ?, text = ?, key_id = ? WHERE id = ?`, was, sealed, key, id); err != nil {
		t.Fatal(err)
	}
}

// A reaction in the clear doesn't land on a DM's message: the den's event
// that names its ID, and a channel the member sees, changes nothing of the
// copy the cache holds, nor of what's read from it.
func TestAClearReactionIsntCachedOnADMsMessage(t *testing.T) {
	parallel(t)
	h, s, alice, carol, stop, denID, general, dm, private := cachedDM(t)
	defer stop()
	stream, stopStream := carol.Stream()
	defer stopStream()
	reactedInTheClear(t, h, alice, stream, denID, general, private.ID)
	if row := cacheRow(t, s, dm, private.ID, nil); len(row.Reactions) != 0 {
		t.Errorf("carol's cache holds the DM's message with the reactions %+v", row.Reactions)
	}
	got := fromTheCache(t, h, carol, denID, dm)
	if len(got) != 1 || got[0].ID != private.ID || got[0].Text != private.Text || len(got[0].Reactions) != 0 {
		t.Errorf("carol reads the DM from her cache as %+v", got)
	}
}

// Nor on the page of a DM the den sends after it: the event that came
// while the page was out applies again to a channel's messages, not to
// these.
func TestAClearReactionIsntReplayedOntoADMsMessage(t *testing.T) {
	parallel(t)
	h, alice, _, denID, general := chatDen(t)
	s := newCachedStore(t)
	carol, stop := cachedMember(t, h, alice, denID, s)
	defer stop()
	dm := openDM(t, alice, carol, denID)
	readyDM(t, alice, carol, denID, dm)
	stream, stopStream := carol.Stream()
	defer stopStream()
	private := sendDM(t, alice, denID, dm, "a private word")
	// Her cache holds nothing of the DM once the message's event has come
	// and been kept, so her page asks the den.
	if got := pageMessage(t, stream, denproto.EventMessageCreated, private.ID, 1); got.Text != private.Text {
		t.Fatalf("carol's page heard %+v", got)
	}
	if err := carol.ClearCache(); err != nil {
		t.Fatal(err)
	}

	// The den keeps carol's page of the DM waiting.
	asked, answer := make(chan struct{}), make(chan struct{})
	var once sync.Once
	h.lie(func(w http.ResponseWriter, r *http.Request, den http.Handler) {
		if r.Method == http.MethodGet && r.URL.Path == "/api/channels/"+dm+"/messages" {
			once.Do(func() {
				close(asked)
				<-answer
			})
		}
		den.ServeHTTP(w, r)
	})
	defer h.lie(nil)
	var page []denclient.PageMessage
	var err error
	done := make(chan struct{})
	go func() {
		defer close(done)
		var p denclient.PageHistory
		p, err = carol.History(context.Background(), denID, dm, denclient.HistoryQuery{})
		page = p.Messages
	}()
	// However the test ends, the den answers and the page is in before
	// the den comes down.
	free := sync.OnceFunc(func() { close(answer) })
	defer func() {
		free()
		select {
		case <-done:
		case <-time.After(30 * time.Second):
			t.Error("carol's page of the DM never came")
		}
	}()
	select {
	case <-asked:
	case <-done:
		t.Fatalf("carol's page of the DM came without the den: %+v %v", page, err)
	case <-time.After(10 * time.Second):
		t.Fatal("the den was never asked for carol's page of the DM")
	}
	reactedInTheClear(t, h, alice, stream, denID, general, private.ID)
	free()
	<-done
	if err != nil || len(page) != 1 || page[0].ID != private.ID || page[0].Text != private.Text || len(page[0].Reactions) != 0 {
		t.Errorf("carol's page of the DM, out while the den's reaction came: %+v %v", page, err)
	}
	if row := cacheRow(t, s, dm, private.ID, nil); len(row.Reactions) != 0 {
		t.Errorf("carol's cache kept the page's message with the reactions %+v", row.Reactions)
	}
	if got := fromTheCache(t, h, carol, denID, dm); len(got) != 1 || got[0].Text != private.Text || len(got[0].Reactions) != 0 {
		t.Errorf("carol reads the DM from her cache as %+v", got)
	}
}

// A sealed row the cache holds with a reaction in the clear, as an older
// Dens let the den put there, reads back with none.
func TestACachedClearReactionOnADMsMessageIsntShown(t *testing.T) {
	parallel(t)
	h, s, alice, carol, stop, denID, _, dm, private := cachedDM(t)
	defer stop()
	me := viewOf(t, alice, denID, "alice", func(denclient.View) bool { return true }).Me.ID
	cacheRow(t, s, dm, private.ID, func(row *denproto.Message) {
		row.Reactions = []denproto.Reaction{{Emoji: "👍", Members: []string{me}}}
	})
	if row := cacheRow(t, s, dm, private.ID, nil); len(row.Reactions) != 1 {
		t.Fatalf("the cache's row, written with a reaction: %+v", row)
	}
	got := fromTheCache(t, h, carol, denID, dm)
	if len(got) != 1 || got[0].Text != private.Text || got[0].Locked != "" || len(got[0].Reactions) != 0 {
		t.Errorf("carol reads the DM from her cache as %+v", got)
	}
}

// A sealed row with a file in the clear beside its seal, which no den's
// answer gets past the check and a cache alone could hold, doesn't
// forward: its seal's files would go out under the row's names, and a row
// that lists more than its seal holds would have nothing to open.
func TestNothingForwardsASealedRowWithAFileInTheClear(t *testing.T) {
	parallel(t)
	h, s, _, carol, stop, denID, general, dm, private := cachedDM(t)
	defer stop()
	cacheRow(t, s, dm, private.ID, func(row *denproto.Message) {
		row.Attachments = []denproto.File{{ID: private.ID, Name: "clear.txt", Type: "text/plain", Size: 1}}
	})
	got := fromTheCache(t, h, carol, denID, dm)
	if len(got) != 1 || got[0].ID != private.ID {
		t.Fatalf("carol reads the DM from her cache as %+v", got)
	}
	sent, err := forwardShown(carol, denID, dm, got[0], denID, general)
	if !isInput(err) {
		t.Errorf("a forward of a sealed row with a file in the clear: %v (the channel got %q)", err, sent.Text)
	}
}

// A forward carries the files of the message the page showed, opened by
// the keys that message's seal holds: not whatever a later row under its
// ID names by the same file ID, which the den gave both, when the den
// lists that row while the forward waits on the place's storage.
func TestAForwardCarriesItsOwnMessagesFiles(t *testing.T) {
	parallel(t)
	h, alice, bob, denID, general := chatDen(t)
	ctx := context.Background()
	dm, first, second, file, others := oneFileID(t, h, alice, bob, denID)
	shown := shownTo(t, bob, denID, dm, first.ID)
	if len(shown.Attachments) != 1 || shown.Attachments[0].Name != "first.txt" {
		t.Fatalf("the first message as bob's page shows it: %+v", shown)
	}
	stream, stopStream := bob.Stream()
	defer stopStream()

	// The den keeps bob's forward waiting on his space in the place.
	waiting, release := make(chan struct{}), make(chan struct{})
	var once sync.Once
	h.lie(func(w http.ResponseWriter, r *http.Request, den http.Handler) {
		if r.Method == http.MethodGet && r.URL.Path == "/api/me/storage" {
			once.Do(func() {
				close(waiting)
				<-release
			})
		}
		den.ServeHTTP(w, r)
	})
	defer h.lie(nil)
	var err error
	done := make(chan struct{})
	go func() {
		defer close(done)
		_, err = forwardShown(bob, denID, dm, shown, denID, general)
	}()
	// However the test ends, the den answers and the forward is over
	// before the den comes down.
	free := sync.OnceFunc(func() { close(release) })
	defer func() {
		free()
		select {
		case <-done:
		case <-time.After(30 * time.Second):
			t.Error("the forward never ended")
		}
	}()
	select {
	case <-waiting:
	case <-done:
		t.Fatalf("the forward ended before it asked for bob's space: %v", err)
	case <-time.After(10 * time.Second):
		t.Fatal("the forward never asked for bob's space")
	}

	// Meanwhile the file comes off the first message, so bob's Dens lets
	// go of its copy and its key, and the den lists the second message
	// under the first's ID, whose edit it then tells bob's Dens of.
	if err := alice.RemoveFile(ctx, denID, dm, first.ID, file, fileShown(t, alice, denID, file)); err != nil {
		t.Fatal(err)
	}
	if got := pageMessage(t, stream, denproto.EventMessageUpdated, first.ID, 2); len(got.Attachments) != 0 {
		t.Fatalf("the first message, its file off: %+v", got)
	}
	listAs(t, h, first.ID, second.ID)
	if _, err := editShown(alice, denID, dm, shownTo(t, alice, denID, dm, first.ID), "the second, edited"); err != nil {
		t.Fatal(err)
	}
	if got := pageMessage(t, stream, denproto.EventMessageUpdated, first.ID, 2); len(got.Attachments) != 1 || got.Attachments[0].ID != file {
		t.Fatalf("the second message under the first's ID: %+v", got)
	}
	h.swap(file, others)
	defer h.restore()
	free()

	<-done
	got := history(t, bob, denID, general)
	if len(got) == 0 {
		if err == nil {
			t.Errorf("the forward went, and the channel holds nothing")
		}
		return
	}
	last := got[len(got)-1]
	if len(last.Attachments) != 1 {
		t.Fatalf("the channel's newest: %+v (the forward: %v)", last, err)
	}
	data, _, ferr := fetchIn(t, bob, denID, general, last.ID, last.Attachments[0].ID, false)
	if ferr != nil || !bytes.Equal(data, []byte("the first message's file")) {
		t.Errorf("bob forwarded %q with %s, and the channel got %q with %s, which reads %q (%v)",
			shown.Text, shown.Attachments[0].Name, last.Text, last.Attachments[0].Name, data, ferr)
	}
}

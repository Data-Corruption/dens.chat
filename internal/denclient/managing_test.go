package denclient_test

import (
	"bytes"
	"context"
	"slices"
	"testing"

	"github.com/Data-Corruption/dens.chat/internal/denclient"
	"github.com/Data-Corruption/dens.chat/internal/denproto"
)

func ids(files []denproto.File) []string {
	var out []string
	for _, f := range files {
		out = append(out, f.ID)
	}
	return out
}

// messageIn finds a message in a client's history of a channel.
func messageIn(t *testing.T, m *denclient.Manager, denID, channel, id string) (denclient.PageMessage, bool) {
	t.Helper()
	for _, msg := range history(t, m, denID, channel) {
		if msg.ID == id {
			return msg, true
		}
	}
	return denclient.PageMessage{}, false
}

// A member at their limit frees space by swapping and deleting files:
// the list shows what uses each, and the others see the change.
func TestManagingFiles(t *testing.T) {
	parallel(t)
	_, owner, member, denID, channelID := chatDen(t)
	ctx := context.Background()
	limits := denproto.Limits{FileSize: 1 << 20, MemberStorage: 1 << 20, DenStorage: 1 << 30}
	if err := owner.UpdateDen(ctx, denID, denproto.DenUpdateRequest{Limits: &limits}); err != nil {
		t.Fatal(err)
	}
	viewOf(t, member, denID, "the new limits", func(v denclient.View) bool { return v.Limits == limits })
	big := upload(t, member, denID, "big.bin", bytes.Repeat([]byte("b"), 600<<10))
	small := upload(t, member, denID, "small.txt", []byte("small"))
	sent, err := member.Send(ctx, denID, channelID, denclient.PageSend{SendRequest: denproto.SendRequest{Nonce: denproto.Random(16), Text: "two files", Attachments: []string{big.ID, small.ID}}})
	if err != nil {
		t.Fatal(err)
	}

	page, err := member.Files(ctx, denID, "")
	if err != nil || len(page.Files) != 2 || page.Files[0].ID != big.ID || page.Files[0].MessageID != sent.ID ||
		page.Files[0].ChannelID != channelID || page.Files[0].Excerpt != "two files" {
		t.Fatalf("the list: %+v %v", page, err)
	}
	half := bytes.Repeat([]byte("h"), 500<<10)
	if _, err := member.Upload(ctx, denID, "", "half.bin", int64(len(half)), bytes.NewReader(half)); !denproto.IsCode(err, denproto.CodeQuotaExceeded) {
		t.Fatalf("an upload past the limit: %v", err)
	}

	// The swap counts against the space the big file frees.
	up, err := member.Replace(ctx, denID, "", big.ID, "half.bin", int64(len(half)), bytes.NewReader(half))
	if err != nil {
		t.Fatal(err)
	}
	if err := member.SwapFile(ctx, denID, channelID, sent.ID, big.ID, up.ID, nil); err != nil {
		t.Fatal(err)
	}
	viewed := func(what string, want ...string) {
		t.Helper()
		got, _ := messageIn(t, owner, denID, channelID, sent.ID)
		if !slices.Equal(ids(got.Attachments), want) || got.EditedAt == 0 {
			t.Fatalf("the owner sees %s as %v", what, ids(got.Attachments))
		}
	}
	viewed("the swap", up.ID, small.ID)
	if _, _, err := fetch(t, owner, denID, big.ID, false); !denproto.IsCode(err, denproto.CodeNotFound) {
		t.Fatalf("the swapped file: %v", err)
	}

	// Deleting takes a file off its message, which keeps its text, and a
	// message left with nothing goes.
	if err := member.RemoveFile(ctx, denID, channelID, sent.ID, small.ID, nil); err != nil {
		t.Fatal(err)
	}
	viewed("the delete", up.ID)
	alone := upload(t, member, denID, "alone.txt", []byte("alone"))
	lonely, err := member.Send(ctx, denID, channelID, denclient.PageSend{SendRequest: denproto.SendRequest{Nonce: denproto.Random(16), Attachments: []string{alone.ID}}})
	if err != nil {
		t.Fatal(err)
	}
	if err := member.RemoveFile(ctx, denID, channelID, lonely.ID, alone.ID, nil); err != nil {
		t.Fatal(err)
	}
	if _, ok := messageIn(t, owner, denID, channelID, lonely.ID); ok {
		t.Fatal("a message left with nothing stayed")
	}

	// An upload taken off the composer frees its space at once.
	waiting := upload(t, member, denID, "waiting.bin", bytes.Repeat([]byte("w"), 100<<10))
	before, _ := member.Storage(ctx, denID)
	if err := member.DropUpload(ctx, denID, waiting.ID); err != nil {
		t.Fatal(err)
	}
	if after, _ := member.Storage(ctx, denID); before.Used-after.Used != 100<<10 {
		t.Fatalf("space freed by dropping an upload: %d", before.Used-after.Used)
	}
}

// A DM's files are listed opened, and swap and delete as a channel's do,
// with the message sealed again.
func TestManagingDMFiles(t *testing.T) {
	parallel(t)
	_, owner, member, denID, _ := chatDen(t)
	ctx := context.Background()
	dm := openDM(t, owner, member, denID)
	readyDM(t, owner, member, denID, dm)
	photo := gpsJPEG(t)
	up, err := owner.Upload(ctx, denID, dm, "IMG_2001.jpg", int64(len(photo)), bytes.NewReader(photo))
	if err != nil {
		t.Fatal(err)
	}
	sent, err := owner.Send(ctx, denID, dm, denclient.PageSend{SendRequest: denproto.SendRequest{Nonce: denproto.Random(16), Text: "a photo for you", Attachments: []string{up.ID}}})
	if err != nil {
		t.Fatal(err)
	}
	page, err := owner.Files(ctx, denID, "")
	if err != nil || len(page.Files) != 1 {
		t.Fatalf("the list: %+v %v", page, err)
	}
	if f := page.Files[0]; f.ID != up.ID || f.Name != "IMG_2001.jpg" || f.Thumb == nil || f.Excerpt != "a photo for you" || f.ChannelID != dm || f.Locked != "" {
		t.Fatalf("a DM's file in the list: %+v", f)
	}

	other := gpsJPEG(t)
	next, err := owner.Replace(ctx, denID, dm, up.ID, "IMG_2002.jpg", int64(len(other)), bytes.NewReader(other))
	if err != nil {
		t.Fatal(err)
	}
	if err := owner.SwapFile(ctx, denID, dm, sent.ID, up.ID, next.ID, fileShown(t, owner, denID, up.ID)); err != nil {
		t.Fatal(err)
	}
	seen, _ := messageIn(t, member, denID, dm, sent.ID)
	if len(seen.Attachments) != 1 || seen.Attachments[0].ID != next.ID || seen.Attachments[0].Name != "IMG_2002.jpg" || seen.Text != "a photo for you" {
		t.Fatalf("the other member sees the swap as %+v", seen)
	}
	if _, _, err := fetchIn(t, member, denID, dm, sent.ID, next.ID, true); err != nil {
		t.Fatalf("the new file's preview: %v", err)
	}
	if err := owner.RemoveFile(ctx, denID, dm, sent.ID, next.ID, fileShown(t, owner, denID, next.ID)); err != nil {
		t.Fatal(err)
	}
	if seen, _ := messageIn(t, member, denID, dm, sent.ID); len(seen.Attachments) != 0 || seen.Text != "a photo for you" {
		t.Fatalf("the other member sees the delete as %+v", seen)
	}
	if page, err := owner.Files(ctx, denID, ""); err != nil || len(page.Files) != 0 {
		t.Fatalf("the list after: %+v %v", page, err)
	}
}

// A photo sent as a spoiler shows as one to the other member, in a channel
// from the den's word on the file and in a DM from inside the seal, where
// the den keeps nothing of it; a file swapped into its place is one too,
// and a spoiler names one of the message's files.
func TestSpoilersReachTheOtherMember(t *testing.T) {
	parallel(t)
	h, owner, member, denID, channelID := chatDen(t)
	ctx := context.Background()
	photo := gpsJPEG(t)
	spoiled := func(m denclient.PageMessage) []bool {
		var out []bool
		for _, f := range m.Attachments {
			out = append(out, f.Spoiler)
		}
		return out
	}

	up, err := owner.Upload(ctx, denID, channelID, "ending.jpg", int64(len(photo)), bytes.NewReader(photo))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := owner.Send(ctx, denID, channelID, denclient.PageSend{SendRequest: denproto.SendRequest{Nonce: denproto.Random(16), Text: "x", Spoilers: []string{up.ID}}}); err == nil {
		t.Fatal("a spoiler that isn't among the message's files went")
	}
	sent, err := owner.Send(ctx, denID, channelID, denclient.PageSend{SendRequest: denproto.SendRequest{Nonce: denproto.Random(16), Attachments: []string{up.ID}, Spoilers: []string{up.ID}}})
	if err != nil {
		t.Fatal(err)
	}
	if seen, _ := messageIn(t, member, denID, channelID, sent.ID); !slices.Equal(spoiled(seen), []bool{true}) {
		t.Fatalf("the other member sees the channel's photo as %+v", seen.Attachments)
	}

	dm := openDM(t, owner, member, denID)
	readyDM(t, owner, member, denID, dm)
	up, err = owner.Upload(ctx, denID, dm, "ending.jpg", int64(len(photo)), bytes.NewReader(photo))
	if err != nil {
		t.Fatal(err)
	}
	plain, err := owner.Upload(ctx, denID, dm, "credits.jpg", int64(len(photo)), bytes.NewReader(photo))
	if err != nil {
		t.Fatal(err)
	}
	sent, err = owner.Send(ctx, denID, dm, denclient.PageSend{SendRequest: denproto.SendRequest{Nonce: denproto.Random(16), Attachments: []string{up.ID, plain.ID}, Spoilers: []string{up.ID}}})
	if err != nil || !slices.Equal(spoiled(sent), []bool{true, false}) {
		t.Fatalf("sending the DM's spoiler: %+v %v", sent, err)
	}
	if seen, _ := messageIn(t, member, denID, dm, sent.ID); !slices.Equal(spoiled(seen), []bool{true, false}) {
		t.Fatalf("the other member sees the DM's photos as %+v", seen.Attachments)
	}
	var marked int
	if err := h.s.db.QueryRow(`SELECT count(*) FROM den_files WHERE spoiler != 0 AND sealed != 0`).Scan(&marked); err != nil || marked != 0 {
		t.Fatalf("the den keeps %d of the DM's spoilers, %v", marked, err)
	}

	other := gpsJPEG(t)
	next, err := owner.Replace(ctx, denID, dm, up.ID, "ending, again.jpg", int64(len(other)), bytes.NewReader(other))
	if err != nil {
		t.Fatal(err)
	}
	if err := owner.SwapFile(ctx, denID, dm, sent.ID, up.ID, next.ID, fileShown(t, owner, denID, up.ID)); err != nil {
		t.Fatal(err)
	}
	if seen, _ := messageIn(t, member, denID, dm, sent.ID); len(seen.Attachments) != 2 || seen.Attachments[0].ID != next.ID ||
		!slices.Equal(spoiled(seen), []bool{true, false}) {
		t.Fatalf("the other member sees the swap as %+v", seen.Attachments)
	}
}

// fileShown is the token a member's list of files gives a file's message,
// which the page sends back to swap the file or take it off; a channel's
// file has none.
func fileShown(t *testing.T, m *denclient.Manager, denID, fileID string) []byte {
	t.Helper()
	page, err := m.Files(context.Background(), denID, "")
	if err != nil {
		t.Fatal(err)
	}
	for _, f := range page.Files {
		if f.ID == fileID {
			return f.Shown
		}
	}
	t.Fatalf("file %s isn't among the member's files: %+v", fileID, page.Files)
	return nil
}

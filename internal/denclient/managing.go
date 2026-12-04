package denclient

import (
	"context"
	"errors"
	"net/http"
	"net/url"
	"slices"

	"github.com/Data-Corruption/dens.chat/internal/denproto"
)

// Managing files: this member's files on a den, largest first, and
// taking one off its message or swapping it for another. A file's bytes
// never change under its ID, so both are edits of the message: the den
// changes a channel's, and this service seals a DM's again.

// PageFile is one of this member's files as the page lists it. A DM's
// comes opened, with its name and preview, or says why it can't be.
type PageFile struct {
	denproto.OwnFile
	Locked string `json:"locked,omitempty"`
	// Shown is the token of the message a DM's or a note's file is on,
	// which the page gives back to swap the file or take it off.
	Shown denproto.Bytes `json:"shown,omitempty"`
}

// FilesPage is a page of this member's files, largest first; Next
// continues it.
type FilesPage struct {
	Files []PageFile `json:"files"`
	Next  string     `json:"next,omitempty"`
}

// Files lists a page of this member's files on a den. after is the Next
// of the page before, or empty for the first.
func (m *Manager) Files(ctx context.Context, denID, after string) (FilesPage, error) {
	c, err := m.find(denID)
	if err != nil {
		return FilesPage{}, err
	}
	if len(after) > 64 {
		return FilesPage{}, inputError(errors.New("that isn't a page of files"))
	}
	var page denproto.OwnFiles
	if err := c.call(ctx, http.MethodGet, "/api/me/files?after="+url.QueryEscape(after), nil, &page); err != nil {
		return FilesPage{}, err
	}
	if denproto.CheckOwnFiles(page) != nil {
		return FilesPage{}, errMalformed
	}
	// A DM's files are blobs, named by the messages they're on, which also
	// hold each file's preview as a blob of its own.
	opened := map[string]PageMessage{}
	previews := map[string]bool{}
	for _, msg := range page.Messages {
		pm := c.open(msg)
		opened[msg.ID] = pm
		for _, f := range pm.Attachments {
			if thumb := c.previewOf(f.ID, msg.ID); thumb != "" {
				previews[thumb] = true
			}
		}
	}
	out := FilesPage{Files: []PageFile{}, Next: page.Next}
	c.noteOwnFiles(page.Files)
	for _, f := range page.Files {
		pf := PageFile{OwnFile: f}
		if f.Sealed {
			if previews[f.ID] {
				continue // it goes with its file
			}
			// A sealed message's mark is its seal's alone.
			pf.Forwarded = false
			pm, ok := opened[f.MessageID]
			switch {
			// The page uploads a swap to the channel the den lists the
			// file in, which says whether it goes sealed: one that isn't
			// its message's gets no token, and so no swap.
			case !ok || pm.ChannelID != f.ChannelID:
				pf.Locked = lockedBroken
			case pm.Locked != "":
				pf.Locked, pf.Shown = pm.Locked, pm.Shown
			default:
				pf.Shown = pm.Shown
				i := slices.IndexFunc(pm.Attachments, func(a denproto.File) bool { return a.ID == f.ID })
				if i < 0 {
					pf.Locked = lockedBroken
					break
				}
				pf.File, pf.Excerpt, pf.Forwarded = pm.Attachments[i], denproto.Excerpt(pm.Text), pm.Forwarded
			}
		}
		out.Files = append(out.Files, pf)
	}
	return out, nil
}

// previewOf is the blob of a DM file's preview, as the message it's on
// names it, or empty.
func (c *conn) previewOf(fileID, messageID string) string {
	message, _ := denproto.ParseID(messageID)
	c.mu.Lock()
	defer c.mu.Unlock()
	if t := c.dmFiles[fileID][message].file.Thumb; t != nil {
		return t.ID
	}
	return ""
}

// DropUpload deletes one of this member's uploads waiting to be sent, so
// its space is free at once rather than within the hour. A DM's goes with
// its preview.
func (m *Manager) DropUpload(ctx context.Context, denID, uploadID string) error {
	c, err := m.find(denID)
	if err != nil {
		return err
	}
	if err := checkID("upload", uploadID); err != nil {
		return err
	}
	blobs := []string{uploadID}
	c.mu.Lock()
	if u, ok := c.uploads[uploadID]; ok {
		if u.file.Thumb != nil {
			blobs = append(blobs, u.file.Thumb.ID)
		}
		delete(c.uploads, uploadID)
	}
	c.mu.Unlock()
	c.dropKept(blobs[:1])
	for _, id := range blobs {
		if err := c.call(ctx, http.MethodDelete, "/api/uploads/"+id, nil, nil); err != nil {
			return err
		}
	}
	return nil
}

// RemoveFile takes one of this member's files off the message it's on,
// which deletes it. A message that would be left with neither text nor
// files is deleted instead. In a DM or notes, shown is the token the
// member's files listed the file with.
func (m *Manager) RemoveFile(ctx context.Context, denID, channelID, messageID, fileID string, shown []byte) error {
	return m.changeFile(ctx, denID, channelID, messageID, fileID, "", shown)
}

// SwapFile puts an upload made with Replace in the place of the file it
// replaces, on that file's message, which deletes the file. In a DM or
// notes, shown is the token the member's files listed the file with.
func (m *Manager) SwapFile(ctx context.Context, denID, channelID, messageID, fileID, uploadID string, shown []byte) error {
	if err := checkID("upload", uploadID); err != nil {
		return err
	}
	return m.changeFile(ctx, denID, channelID, messageID, fileID, uploadID, shown)
}

// errEmpty is a change of files that would leave a message with nothing.
var errEmpty = errors.New("the message would be empty")

// changeFile takes a file off its message, or with upload set, puts that
// in its place. An edit that lands meanwhile doesn't stop it: it tries
// again on the message as that left it, which in a DM or notes is each
// time the message the member's files listed, as a tick's is.
func (m *Manager) changeFile(ctx context.Context, denID, channelID, messageID, fileID, upload string, shown []byte) error {
	c, err := m.find(denID)
	if err != nil {
		return err
	}
	for _, id := range [][2]string{{"channel", channelID}, {"message", messageID}, {"file", fileID}} {
		if err := checkID(id[0], id[1]); err != nil {
			return err
		}
	}
	var with *denproto.DMFile
	var at held
	dm, err := c.sealedPlace(channelID)
	if err != nil {
		return err
	}
	if dm {
		if at, err = parseShown(shown); err != nil {
			return err
		}
	}
	if dm && upload != "" {
		c.mu.Lock()
		u, ok := c.uploads[upload]
		c.mu.Unlock()
		if !ok || u.channel != channelID {
			return inputError(errors.New("the new file isn't ready to go in this DM any more; add it again"))
		}
		with = &u.file
	}
	for attempt := 0; ; attempt++ {
		if dm {
			err = c.changeDMFile(ctx, channelID, messageID, fileID, with, at)
		} else {
			err = c.changeChannelFile(ctx, channelID, messageID, fileID, upload)
		}
		if errors.Is(err, errEmpty) {
			return c.call(ctx, http.MethodDelete, "/api/messages/"+messageID, nil, nil)
		}
		var conflict *ErrEditConflict
		if !errors.As(err, &conflict) || attempt == 2 {
			if err == nil && with != nil {
				c.sentUploads(blobsOf(*with))
			} else if err == nil && upload != "" {
				c.sentUploads([]string{upload})
			}
			return err
		}
	}
}

// changeChannelFile changes a file of a channel's message: the den keeps
// the message's files apart from its text, so the edit names them.
func (c *conn) changeChannelFile(ctx context.Context, channelID, messageID, fileID, upload string) error {
	current, err := c.message(ctx, channelID, messageID)
	if err != nil {
		return err
	}
	files, err := swapIn(fileIDs(current.Attachments), fileID, upload)
	if err != nil {
		return err
	}
	if len(files) == 0 && denproto.CheckMessageText(current.Text, false) != nil {
		return errEmpty
	}
	_, err = c.change(ctx, http.MethodPatch, messageID, "",
		denproto.EditRequest{Revision: current.Revision, Text: current.Text, Attachments: &files}, nil, 0)
	return err
}

// changeDMFile changes a file of a DM's message, which lists its files in
// its sealed text: the message is sealed again with the new list, and the
// edit names every blob it keeps. The den gives a file its ID, and can
// give one to two messages' files, so the row is held to the message at
// names, not taken for it by the ID its seal lists.
func (c *conn) changeDMFile(ctx context.Context, channelID, messageID, fileID string, with *denproto.DMFile, at held) error {
	_, err := c.editShown(ctx, channelID, messageID, 0, nil, func(p *denproto.DMPayload) (bool, error) {
		i := slices.IndexFunc(p.Files, func(f denproto.DMFile) bool { return f.ID == fileID })
		if i < 0 {
			return false, inputError(errors.New("that file isn't on that message any more"))
		}
		if with != nil && p.Forwarded {
			return false, inputError(errors.New("a forward's file comes off it, and takes no other in its place"))
		}
		if with != nil {
			// The file in its place is a spoiler if it was, as the
			// den keeps a channel's.
			replacing := *with
			replacing.Spoiler = p.Files[i].Spoiler
			p.Files[i] = replacing
		} else {
			p.Files = slices.Delete(p.Files, i, i+1)
		}
		if len(p.Files) == 0 && denproto.CheckMessageText(p.Text, false) != nil {
			return false, errEmpty
		}
		return true, nil
	}, true, at, notOlder)
	return err
}

// swapIn takes id out of a list of files, or puts with in its place.
func swapIn(files []string, id, with string) ([]string, error) {
	i := slices.Index(files, id)
	if i < 0 {
		return nil, inputError(errors.New("that file isn't on that message any more"))
	}
	if with != "" {
		files[i] = with
		return files, nil
	}
	return slices.Delete(files, i, i+1), nil
}

func fileIDs(fs []denproto.File) []string {
	out := []string{}
	for _, f := range fs {
		out = append(out, f.ID)
	}
	return out
}

// blobsOf is every blob a DM's file takes: its own and its preview's.
func blobsOf(f denproto.DMFile) []string {
	if f.Thumb != nil {
		return []string{f.ID, f.Thumb.ID}
	}
	return []string{f.ID}
}

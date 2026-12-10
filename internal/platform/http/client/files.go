package client

import (
	"bytes"
	"context"
	"errors"
	"image"
	"io"
	"mime"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/Data-Corruption/dens.chat/internal/denclient"
	"github.com/Data-Corruption/dens.chat/internal/denproto"

	"github.com/coder/websocket"
	"github.com/go-chi/chi/v5"
)

func (rt *router) mountFiles(r chi.Router) {
	r.Post("/api/dens/{den}/uploads", rt.handleUpload)
	r.Get("/api/dens/{den}/files/{file}", rt.handleFile(false))
	r.Get("/api/dens/{den}/files/{file}/thumb", rt.handleFile(true))
	r.Post("/api/dens/{den}/uploads/{file}/thumb", rt.handleSetThumb)
	r.Get("/api/dens/{den}/uploads/{file}/versions/{version}", rt.handleVersion)
	r.Post("/api/dens/{den}/uploads/{file}/switch", rt.handleSwitchVersion)
	r.Get("/api/dens/{den}/progress/{key}", rt.handleFollowUpload)
	r.Post("/api/dens/{den}/progress/{key}/full", rt.handleSendFullSize)
	r.Get("/api/dens/{den}/storage", rt.handleStorage)
	r.Get("/api/dens/{den}/files", rt.handleOwnFiles)
	r.Delete("/api/dens/{den}/uploads/{file}", rt.handleDropUpload)
	r.Post("/api/dens/{den}/messages/{message}/files/{file}/remove", rt.handleRemoveFile)
	r.Post("/api/dens/{den}/messages/{message}/files/{file}/swap", rt.handleSwapFile)
}

// handleUpload passes a file from the page to a den. The page sends the
// file's bytes as they are; images lose their metadata on the way. The
// page names the channel the file is for, since a DM's goes sealed, and
// the file it replaces, if any. A file for a message says which
// version of a photo or video it sends, smaller or full, and it then goes
// with both kept for the page to compare, and names the key the page
// follows its progress by while a video's copy is made. An animated
// GIF or WebP for a profile names its picture, and comes as it is, with
// the part of it the member framed, which this service makes into a GIF of
// the picture's size; one for the den's emoji names "emoji", and one for
// an event's badge "badge", and becomes a GIF of the size the den takes. A
// video for an emoji comes with no part framed, and takes the whole of it.
func (rt *router) handleUpload(w http.ResponseWriter, r *http.Request) {
	name, err := url.PathUnescape(r.Header.Get(denproto.HeaderFilename))
	if err != nil {
		jsonError(w, http.StatusBadRequest, "The file's name couldn't be read.")
		return
	}
	if r.ContentLength < 0 {
		jsonError(w, http.StatusLengthRequired, "The upload didn't say how large it is.")
		return
	}
	q := r.URL.Query()
	den, channel, replaces, send := chi.URLParam(r, "den"), q.Get("channel"), q.Get("replaces"), q.Get("send")
	var up denclient.Uploaded
	switch {
	case q.Has("picture"):
		var crop image.Rectangle
		if crop, err = pictureCrop(q); err == nil {
			up, err = rt.a.Dens.UploadAnimated(r.Context(), den, q.Get("picture"), crop, name, r.ContentLength, r.Body, replaces)
		}
	case send != "":
		up, err = rt.a.Dens.UploadVersions(r.Context(), den, channel, name, r.ContentLength, r.Body, denclient.UploadOptions{
			Send: denclient.Send(send), Replaces: replaces, Progress: q.Get("progress"), PageCopies: q.Get("copier") == "page"})
	case replaces != "":
		up, err = rt.a.Dens.Replace(r.Context(), den, channel, replaces, name, r.ContentLength, r.Body)
	default:
		up, err = rt.a.Dens.Upload(r.Context(), den, channel, name, r.ContentLength, r.Body)
	}
	if err != nil {
		// The page stops an upload when the member takes the file off;
		// nobody is left to tell.
		if r.Context().Err() != nil {
			return
		}
		// A browser still sending the file doesn't read the answer, and
		// takes the connection closing under it for Dens going away. So
		// the rest of the file is read and dropped first, which takes
		// moments on this computer.
		_, _ = io.Copy(io.Discard, io.LimitReader(r.Body, denproto.MaxFileSize))
		rt.denError(w, r, err)
		return
	}
	writeJSON(w, up)
}

// pictureCrop is the part of an animated picture the member framed, or
// none where the page sends none.
func pictureCrop(q url.Values) (image.Rectangle, error) {
	if !q.Has("crop") {
		return image.Rectangle{}, nil
	}
	return parseCrop(q.Get("crop"))
}

// parseCrop reads the part of an image a member framed, as
// "x,y,width,height" in its pixels.
func parseCrop(s string) (image.Rectangle, error) {
	parts := strings.Split(s, ",")
	var v []int
	for _, part := range parts {
		n, err := strconv.Atoi(part)
		if err != nil || n < 0 || n > 1<<16 {
			break
		}
		v = append(v, n)
	}
	if len(parts) != 4 || len(v) != 4 {
		return image.Rectangle{}, &denclient.InputError{Err: errors.New("The part of the picture to keep couldn't be read.")}
	}
	return image.Rect(v[0], v[1], v[0]+v[2], v[1]+v[3]), nil
}

// handleSetThumb passes the preview the page drew for a video it uploaded,
// which the media module couldn't make one for.
func (rt *router) handleSetThumb(w http.ResponseWriter, r *http.Request) {
	up, err := rt.a.Dens.SetThumb(r.Context(), chi.URLParam(r, "den"), chi.URLParam(r, "file"), r.ContentLength, r.Body)
	if err != nil {
		if r.Context().Err() != nil {
			return
		}
		rt.denError(w, r, err)
		return
	}
	writeJSON(w, up)
}

// handleFile serves a file, or its preview, to the page, where the page
// shows it: under a message, in its channel, which a DM's file opens as
// that message seals it.
// Only a file that turned out to be an image of a kind Dens reads, or
// video or audio in a container the media module writes, shows inline, as
// that type; anything else downloads, and never as a type the browser
// would render. Byte ranges let a player seek. The sandbox keeps even a
// file opened on its own from running anything, and no-store keeps it out
// of the browser's cache.
func (rt *router) handleFile(thumb bool) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		q := r.URL.Query()
		at := denclient.FileAt{Channel: q.Get("channel"), Message: q.Get("message")}
		f, err := rt.a.Dens.OpenFile(r.Context(), chi.URLParam(r, "den"), chi.URLParam(r, "file"), at, thumb)
		if err != nil {
			if r.Context().Err() != nil {
				return // the page moved on, as it does when a message scrolls away
			}
			rt.denError(w, r, err)
			return
		}
		defer f.Close()
		serveFile(w, r, f)
	}
}

// handleVersion serves one of the two versions kept of a photo or video
// waiting to be sent, smaller or full, for the page to compare them.
// Each is a JPEG, a PNG or an MP4 this service made or stripped, served as
// any file is, with byte ranges for a player.
func (rt *router) handleVersion(w http.ResponseWriter, r *http.Request) {
	f, err := rt.a.Dens.OpenVersion(chi.URLParam(r, "den"), chi.URLParam(r, "file"), denclient.Send(chi.URLParam(r, "version")))
	if err != nil {
		rt.denError(w, r, err)
		return
	}
	defer f.Close()
	serveFile(w, r, f)
}

// handleSwitchVersion switches a photo or video waiting to be sent to its
// other version, and answers with the upload that takes its place.
func (rt *router) handleSwitchVersion(w http.ResponseWriter, r *http.Request) {
	var body struct {
		To string `json:"to"`
	}
	if !decodeJSON(w, r, &body) {
		return
	}
	up, err := rt.a.Dens.SwitchVersion(r.Context(), chi.URLParam(r, "den"), chi.URLParam(r, "file"), denclient.Send(body.To))
	if err != nil {
		rt.denError(w, r, err)
		return
	}
	writeJSON(w, up)
}

// handleFollowUpload serves the socket of the page following an upload by
// its key: how far the upload has come, making a video's smaller copy and
// sending it to the den, and in Chrome and Edge, the copy the page
// makes itself.
func (rt *router) handleFollowUpload(w http.ResponseWriter, r *http.Request) {
	// Accept checks the Origin against the Host, which the Host guard has
	// already pinned to this listener, so other sites can't open it.
	c, err := websocket.Accept(w, r, nil)
	if err != nil {
		return
	}
	defer c.CloseNow()
	c.SetReadLimit(denclient.MaxPageMessage)
	if err := rt.a.Dens.FollowUpload(r.Context(), chi.URLParam(r, "den"), chi.URLParam(r, "key"), pageSocket{c}); err != nil {
		_ = c.Close(websocket.StatusPolicyViolation, "no such upload to follow")
		return
	}
	_ = c.Close(websocket.StatusNormalClosure, "")
}

// pageSocket is the page's end of an upload it follows, as denclient reads
// and writes it.
type pageSocket struct{ c *websocket.Conn }

func (s pageSocket) Read(ctx context.Context) (bool, []byte, error) {
	typ, data, err := s.c.Read(ctx)
	return typ == websocket.MessageText, data, err
}

func (s pageSocket) Write(ctx context.Context, text bool, data []byte) error {
	typ := websocket.MessageBinary
	if text {
		typ = websocket.MessageText
	}
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	return s.c.Write(ctx, typ, data)
}

// handleSendFullSize has an upload making a video's copy send the video
// full size instead, which the upload then answers with.
func (rt *router) handleSendFullSize(w http.ResponseWriter, r *http.Request) {
	if err := rt.a.Dens.SendFullSize(chi.URLParam(r, "den"), chi.URLParam(r, "key")); err != nil {
		rt.denError(w, r, err)
		return
	}
	writeJSON(w, map[string]bool{"ok": true})
}

// serveFile serves a file to the page: inline, as exactly what it is, only
// when that's an image of a kind Dens reads, or video or audio in a
// container the media module writes, and otherwise as a download.
func serveFile(w http.ResponseWriter, r *http.Request, f *denclient.OpenedFile) {
	h := w.Header()
	h.Set("Cache-Control", "no-store")
	h.Set("Content-Security-Policy", "default-src 'none'; sandbox")
	name, download := r.URL.Query()["download"]
	var inline string
	switch {
	case download:
	case f.Kind.Image():
		inline = f.Kind.MIME()
	default:
		inline = f.PlayType()
	}
	if inline != "" {
		h.Set("Content-Type", inline)
		h.Set("Content-Disposition", "inline")
	} else {
		h.Set("Content-Type", "application/octet-stream")
		disposition := "attachment"
		if len(name) > 0 {
			if d := mime.FormatMediaType("attachment", map[string]string{"filename": denproto.CleanFilename(name[0])}); d != "" {
				disposition = d
			}
		}
		h.Set("Content-Disposition", disposition)
	}
	http.ServeContent(w, r, "", time.Time{}, f)
}

func (rt *router) handleStorage(w http.ResponseWriter, r *http.Request) {
	st, err := rt.a.Dens.Storage(r.Context(), chi.URLParam(r, "den"))
	if err != nil {
		rt.denError(w, r, err)
		return
	}
	writeJSON(w, st)
}

// handleOwnFiles lists a page of this member's files on a den, largest
// first.
func (rt *router) handleOwnFiles(w http.ResponseWriter, r *http.Request) {
	page, err := rt.a.Dens.Files(r.Context(), chi.URLParam(r, "den"), r.URL.Query().Get("after"))
	if err != nil {
		rt.denError(w, r, err)
		return
	}
	writeJSON(w, page)
}

// handleDropUpload deletes an upload waiting to be sent, which the page
// took off the composer, so its space is free at once.
func (rt *router) handleDropUpload(w http.ResponseWriter, r *http.Request) {
	if err := rt.a.Dens.DropUpload(r.Context(), chi.URLParam(r, "den"), chi.URLParam(r, "file")); err != nil {
		rt.denError(w, r, err)
		return
	}
	writeJSON(w, map[string]bool{"ok": true})
}

// decodeJSONOrNone decodes a body as decodeJSON does, and takes no body at
// all as nothing given, as a channel's file comes off.
func decodeJSONOrNone(w http.ResponseWriter, r *http.Request, v any) bool {
	data, err := io.ReadAll(http.MaxBytesReader(w, r.Body, maxJSONBody))
	if err == nil && len(bytes.TrimSpace(data)) == 0 {
		return true
	}
	r.Body = io.NopCloser(bytes.NewReader(data))
	return decodeJSON(w, r, v)
}

// handleRemoveFile takes one of this member's files off its message. In a
// DM or notes the page gives the token the list of files gave it.
func (rt *router) handleRemoveFile(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Shown denproto.Bytes `json:"shown"`
	}
	if !decodeJSONOrNone(w, r, &body) {
		return
	}
	err := rt.a.Dens.RemoveFile(r.Context(), chi.URLParam(r, "den"), r.URL.Query().Get("channel"), chi.URLParam(r, "message"),
		chi.URLParam(r, "file"), body.Shown)
	if err != nil {
		rt.denError(w, r, err)
		return
	}
	writeJSON(w, map[string]bool{"ok": true})
}

// handleSwapFile puts an upload made to replace one of this member's files
// in that file's place.
func (rt *router) handleSwapFile(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Upload string         `json:"upload"`
		Shown  denproto.Bytes `json:"shown"`
	}
	if !decodeJSON(w, r, &body) {
		return
	}
	err := rt.a.Dens.SwapFile(r.Context(), chi.URLParam(r, "den"), r.URL.Query().Get("channel"), chi.URLParam(r, "message"),
		chi.URLParam(r, "file"), body.Upload, body.Shown)
	if err != nil {
		rt.denError(w, r, err)
		return
	}
	writeJSON(w, map[string]bool{"ok": true})
}

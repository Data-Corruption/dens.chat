package client

import (
	"net/http"

	"github.com/Data-Corruption/dens.chat/internal/denproto"

	"github.com/go-chi/chi/v5"
)

func (rt *router) mountMembers(r chi.Router) {
	r.Get("/api/dens/{den}/members/{member}", rt.handleProfile)
	r.Patch("/api/dens/{den}/me", rt.handleUpdateProfile)
	r.Put("/api/dens/{den}/me/status", rt.handleSetStatus)
	r.Put("/api/dens/{den}/me/badges/{event}", rt.handleSetBadgeHidden)
	r.Put("/api/dens/{den}/members/{member}/role", rt.handleSetRole)
	r.Post("/api/dens/{den}/members/{member}/remove", rt.handleRemoveMember)
	r.Post("/api/dens/{den}/members/{member}/disconnect", rt.handleDisconnectFromCall)
	r.Post("/api/dens/{den}/members/{member}/move", rt.handleMoveMember)
	r.Post("/api/dens/{den}/members/{member}/voice-mute", rt.handleStaffMute)
	r.Get("/api/dens/{den}/members/{member}/code", rt.handleCode)
	r.Post("/api/dens/{den}/members/{member}/compare", rt.handleCompare)
	r.Post("/api/dens/{den}/members/{member}/send-anyway", rt.handleSendAnyway)
	r.Put("/api/dens/{den}/members/{member}/blocked", rt.handleSetBlocked)
	r.Get("/api/dens/{den}/bans", rt.handleBans)
	r.Get("/api/dens/{den}/audit", rt.handleAuditLog)
	r.Get("/api/dens/{den}/seen", rt.handleMembersSeen)
	r.Delete("/api/dens/{den}/bans/{member}", rt.handleUnban)
	r.Post("/api/dens/{den}/dms", rt.handleOpenDM)
	r.Post("/api/dens/{den}/notes", rt.handleOpenNotes)
	r.Post("/api/dens/{den}/dms/{channel}/close", rt.handleCloseDM)
	r.Put("/api/dens/{den}/dms/{channel}/expiry", rt.handleSetExpiry)
	r.Post("/api/dens/{den}/leave", rt.handleLeave)
	r.Delete("/api/dens/{den}", rt.handleForget)
}

func (rt *router) handleProfile(w http.ResponseWriter, r *http.Request) {
	m, err := rt.a.Dens.Profile(r.Context(), chi.URLParam(r, "den"), chi.URLParam(r, "member"))
	if err != nil {
		rt.denError(w, r, err)
		return
	}
	writeJSON(w, m)
}

func (rt *router) handleUpdateProfile(w http.ResponseWriter, r *http.Request) {
	var req denproto.ProfileRequest
	if !decodeJSON(w, r, &req) {
		return
	}
	m, err := rt.a.Dens.UpdateProfile(r.Context(), chi.URLParam(r, "den"), req)
	if err != nil {
		rt.denError(w, r, err)
		return
	}
	writeJSON(w, m)
}

func (rt *router) handleSetStatus(w http.ResponseWriter, r *http.Request) {
	var req denproto.StatusRequest
	if !decodeJSON(w, r, &req) {
		return
	}
	m, err := rt.a.Dens.SetStatus(r.Context(), chi.URLParam(r, "den"), req)
	if err != nil {
		rt.denError(w, r, err)
		return
	}
	writeJSON(w, m)
}

// handleSetBadgeHidden hides a badge the member earned from their profile
// card, or shows it again.
func (rt *router) handleSetBadgeHidden(w http.ResponseWriter, r *http.Request) {
	var req denproto.BadgeHiddenRequest
	if !decodeJSON(w, r, &req) {
		return
	}
	if err := rt.a.Dens.SetBadgeHidden(r.Context(), chi.URLParam(r, "den"), chi.URLParam(r, "event"), req.Hidden); err != nil {
		rt.denError(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (rt *router) handleSetRole(w http.ResponseWriter, r *http.Request) {
	var req denproto.RoleRequest
	if !decodeJSON(w, r, &req) {
		return
	}
	if err := rt.a.Dens.SetRole(r.Context(), chi.URLParam(r, "den"), chi.URLParam(r, "member"), req.Role); err != nil {
		rt.denError(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (rt *router) handleRemoveMember(w http.ResponseWriter, r *http.Request) {
	var req denproto.RemoveRequest
	if !decodeJSON(w, r, &req) {
		return
	}
	if err := rt.a.Dens.RemoveMember(r.Context(), chi.URLParam(r, "den"), chi.URLParam(r, "member"), req); err != nil {
		rt.denError(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// handleMoveMember moves a member's call to another voice channel, as
// staff.
func (rt *router) handleMoveMember(w http.ResponseWriter, r *http.Request) {
	var req denproto.MoveRequest
	if !decodeJSON(w, r, &req) {
		return
	}
	if err := rt.a.Dens.MoveMember(r.Context(), chi.URLParam(r, "den"), chi.URLParam(r, "member"), req.ChannelID); err != nil {
		rt.denError(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (rt *router) handleDisconnectFromCall(w http.ResponseWriter, r *http.Request) {
	if err := rt.a.Dens.DisconnectFromCall(r.Context(), chi.URLParam(r, "den"), chi.URLParam(r, "member")); err != nil {
		rt.denError(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (rt *router) handleStaffMute(w http.ResponseWriter, r *http.Request) {
	var req denproto.VoiceMuteRequest
	if !decodeJSON(w, r, &req) {
		return
	}
	if err := rt.a.Dens.SetStaffMute(r.Context(), chi.URLParam(r, "den"), chi.URLParam(r, "member"), req.Muted); err != nil {
		rt.denError(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (rt *router) handleBans(w http.ResponseWriter, r *http.Request) {
	bans, err := rt.a.Dens.Bans(r.Context(), chi.URLParam(r, "den"))
	if err != nil {
		rt.denError(w, r, err)
		return
	}
	writeJSON(w, map[string]any{"bans": bans})
}

// handleAuditLog answers staff with a page of the den's audit log.
func (rt *router) handleAuditLog(w http.ResponseWriter, r *http.Request) {
	log, err := rt.a.Dens.AuditLog(r.Context(), chi.URLParam(r, "den"), r.URL.Query().Get("before"))
	if err != nil {
		rt.denError(w, r, err)
		return
	}
	writeJSON(w, log)
}

// handleMembersSeen answers staff with when each member was last seen.
func (rt *router) handleMembersSeen(w http.ResponseWriter, r *http.Request) {
	seen, err := rt.a.Dens.MembersSeen(r.Context(), chi.URLParam(r, "den"))
	if err != nil {
		rt.denError(w, r, err)
		return
	}
	writeJSON(w, map[string]any{"seen": seen})
}

func (rt *router) handleUnban(w http.ResponseWriter, r *http.Request) {
	if err := rt.a.Dens.Unban(r.Context(), chi.URLParam(r, "den"), chi.URLParam(r, "member")); err != nil {
		rt.denError(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (rt *router) handleOpenDM(w http.ResponseWriter, r *http.Request) {
	var req denproto.DMRequest
	if !decodeJSON(w, r, &req) {
		return
	}
	c, err := rt.a.Dens.OpenDM(r.Context(), chi.URLParam(r, "den"), req.MemberID)
	if err != nil {
		rt.denError(w, r, err)
		return
	}
	writeJSON(w, c)
}

// handleOpenNotes answers with the member's notes, which the den makes
// the first time.
func (rt *router) handleOpenNotes(w http.ResponseWriter, r *http.Request) {
	c, err := rt.a.Dens.OpenNotes(r.Context(), chi.URLParam(r, "den"))
	if err != nil {
		rt.denError(w, r, err)
		return
	}
	writeJSON(w, c)
}

func (rt *router) handleCloseDM(w http.ResponseWriter, r *http.Request) {
	if err := rt.a.Dens.CloseDM(r.Context(), chi.URLParam(r, "den"), chi.URLParam(r, "channel")); err != nil {
		rt.denError(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// handleSetExpiry sets how long a DM's messages stay after they're sent.
func (rt *router) handleSetExpiry(w http.ResponseWriter, r *http.Request) {
	var req denproto.ExpiryRequest
	if !decodeJSON(w, r, &req) {
		return
	}
	if err := rt.a.Dens.SetExpiry(r.Context(), chi.URLParam(r, "den"), chi.URLParam(r, "channel"), req.ExpiresAfter); err != nil {
		rt.denError(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (rt *router) handleLeave(w http.ResponseWriter, r *http.Request) {
	if err := rt.a.Dens.Leave(r.Context(), chi.URLParam(r, "den")); err != nil {
		rt.denError(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (rt *router) handleForget(w http.ResponseWriter, r *http.Request) {
	if err := rt.a.Dens.Forget(r.Context(), chi.URLParam(r, "den")); err != nil {
		rt.denError(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// handleCode gives what the page shows to compare codes with a member:
// this member's own code, and whether they verified the other;
// with this member's own ID, their code alone.
func (rt *router) handleCode(w http.ResponseWriter, r *http.Request) {
	view, err := rt.a.Dens.Code(r.Context(), chi.URLParam(r, "den"), chi.URLParam(r, "member"))
	if err != nil {
		rt.denError(w, r, err)
		return
	}
	writeJSON(w, view)
}

// handleCompare takes the digits the member typed as the other read out
// their code. It asks nothing of the den.
func (rt *router) handleCompare(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Digits string `json:"digits"`
	}
	if !decodeJSON(w, r, &body) {
		return
	}
	view, err := rt.a.Dens.Compare(r.Context(), chi.URLParam(r, "den"), chi.URLParam(r, "member"), body.Digits)
	if err != nil {
		rt.denError(w, r, err)
		return
	}
	writeJSON(w, view)
}

// handleSendAnyway lets the DMs with a member whose keys changed since
// this member verified them take messages again.
func (rt *router) handleSendAnyway(w http.ResponseWriter, r *http.Request) {
	if err := rt.a.Dens.SendAnyway(r.Context(), chi.URLParam(r, "den"), chi.URLParam(r, "member")); err != nil {
		rt.denError(w, r, err)
		return
	}
	writeJSON(w, map[string]bool{"ok": true})
}

// handleSetBlocked blocks a member here, or unblocks them, which no den is
// told of.
func (rt *router) handleSetBlocked(w http.ResponseWriter, r *http.Request) {
	var body struct {
		On bool `json:"on"`
	}
	if !decodeJSON(w, r, &body) {
		return
	}
	if err := rt.a.Dens.SetBlocked(r.Context(), chi.URLParam(r, "den"), chi.URLParam(r, "member"), body.On); err != nil {
		rt.denError(w, r, err)
		return
	}
	writeJSON(w, map[string]bool{"ok": true})
}

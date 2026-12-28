package client

import (
	"errors"
	"net/http"

	"github.com/Data-Corruption/dens.chat/internal/app"
	"github.com/Data-Corruption/dens.chat/internal/denclient"

	"github.com/go-chi/chi/v5"
)

// Signing in once: the offer on the device that approved another, and
// what the new device lists of it. Both lists come with the dens list.

func (rt *router) mountCarry(r chi.Router) {
	r.Post("/api/carries/{id}", rt.handleStartCarry)
	r.Delete("/api/carries/{id}", rt.handleDismissCarry)
	r.Delete("/api/carried/{id}", rt.handleDismissCarried)
}

// handleStartCarry starts signing a device this one approved in to the
// member's other dens, which hands it their DM seal at each: after the
// local password, or the phone's screen lock, like showing one.
func (rt *router) handleStartCarry(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Password string `json:"password"`
	}
	if !decodeJSON(w, r, &body) {
		return
	}
	if err := rt.a.ConfirmMember(r.Context(), body.Password, app.ActAddDevice); err != nil {
		passwordError(w, r, err)
		return
	}
	err := rt.a.Dens.StartCarry(chi.URLParam(r, "id"))
	if errors.Is(err, denclient.ErrNoCarry) {
		jsonError(w, http.StatusNotFound, "That offer isn't open any more.")
		return
	}
	if err != nil {
		rt.denError(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// handleDismissCarry declines an offer, or stops listing a carry under
// way.
func (rt *router) handleDismissCarry(w http.ResponseWriter, r *http.Request) {
	rt.a.Dens.DismissCarry(chi.URLParam(r, "id"))
	w.WriteHeader(http.StatusNoContent)
}

// handleDismissCarried stops listing what another device brought this one.
func (rt *router) handleDismissCarried(w http.ResponseWriter, r *http.Request) {
	rt.a.Dens.DismissCarried(chi.URLParam(r, "id"))
	w.WriteHeader(http.StatusNoContent)
}

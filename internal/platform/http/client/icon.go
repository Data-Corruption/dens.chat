package client

import (
	"net/http"

	"github.com/go-chi/chi/v5"
)

// The den's icon: its owner's page sets it by an upload, a square PNG it
// drew, and clears it. Every page shows it by its file, which the den's
// files serve once this service checked it.
func (rt *router) mountIcon(r chi.Router) {
	r.Put("/api/dens/{den}/icon", rt.handleSetIcon)
	r.Delete("/api/dens/{den}/icon", rt.handleClearIcon)
}

func (rt *router) handleSetIcon(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Upload string `json:"upload"`
	}
	if !decodeJSON(w, r, &body) {
		return
	}
	if err := rt.a.Dens.SetIcon(r.Context(), chi.URLParam(r, "den"), body.Upload); err != nil {
		rt.denError(w, r, err)
		return
	}
	writeJSON(w, map[string]bool{"ok": true})
}

func (rt *router) handleClearIcon(w http.ResponseWriter, r *http.Request) {
	if err := rt.a.Dens.ClearIcon(r.Context(), chi.URLParam(r, "den")); err != nil {
		rt.denError(w, r, err)
		return
	}
	writeJSON(w, map[string]bool{"ok": true})
}

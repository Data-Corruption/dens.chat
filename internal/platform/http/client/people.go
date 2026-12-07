package client

import (
	"net/http"

	"github.com/Data-Corruption/dens.chat/internal/denclient"

	"github.com/go-chi/chi/v5"
)

// mountPeople mounts the person links' routes: the member puts two
// accounts in two dens together as one person, or takes one out. Both are
// this install's alone, and reach no den.
func (rt *router) mountPeople(r chi.Router) {
	r.Post("/api/people/link", rt.handleLinkPeople)
	r.Post("/api/people/unlink", rt.handleUnlinkPerson)
}

func (rt *router) handleLinkPeople(w http.ResponseWriter, r *http.Request) {
	var body struct {
		A denclient.LinkedAccount `json:"a"`
		B denclient.LinkedAccount `json:"b"`
	}
	if !decodeJSON(w, r, &body) {
		return
	}
	if err := rt.a.Dens.LinkPeople(r.Context(), body.A, body.B); err != nil {
		rt.denError(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (rt *router) handleUnlinkPerson(w http.ResponseWriter, r *http.Request) {
	var body denclient.LinkedAccount
	if !decodeJSON(w, r, &body) {
		return
	}
	if err := rt.a.Dens.UnlinkPerson(r.Context(), body); err != nil {
		rt.denError(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

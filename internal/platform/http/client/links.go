package client

import (
	"errors"
	"net/http"

	"github.com/Data-Corruption/dens.chat/internal/denclient"
	"github.com/Data-Corruption/dens.chat/internal/denproto"

	"github.com/go-chi/chi/v5"
)

// mountLinks mounts the link's routes: the install's one answer, each
// den's switch, Reset link, and Start over everywhere with its finish.
func (rt *router) mountLinks(r chi.Router) {
	r.Post("/api/linking", rt.handleLinking)
	r.Post("/api/linking/reset", rt.handleResetLink)
	r.Put("/api/dens/{den}/link", rt.handleDenLink)
	r.Post("/api/seal/start-over", rt.handleStartOverEverywhere)
	r.Post("/api/dens/{den}/seal/finish", rt.handleFinishStartOver)
}

// linkError answers what needs the install's answer, or refuses a second.
func (rt *router) linkError(w http.ResponseWriter, r *http.Request, err error) {
	switch {
	case errors.Is(err, denclient.ErrLinkingAnswered):
		jsonError(w, http.StatusConflict, "Linking is answered already: each den's switch is in the settings.")
	case errors.Is(err, denclient.ErrLinkingUnanswered):
		jsonError(w, http.StatusConflict, "Choose whether to link your accounts first.")
	default:
		rt.denError(w, r, err)
	}
}

// handleLinking takes the install's one answer, which an updated install
// asks for on a screen of its own.
func (rt *router) handleLinking(w http.ResponseWriter, r *http.Request) {
	var body struct {
		On *bool `json:"on"`
	}
	if !decodeJSON(w, r, &body) {
		return
	}
	if body.On == nil {
		jsonError(w, http.StatusBadRequest, "Say whether to link your accounts.")
		return
	}
	if err := rt.a.Dens.AnswerLinking(r.Context(), *body.On); err != nil {
		rt.linkError(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// handleDenLink turns the member's link at a den on or off, and answers
// the den's link as the dens list shows it.
func (rt *router) handleDenLink(w http.ResponseWriter, r *http.Request) {
	var body struct {
		On *bool `json:"on"`
	}
	if !decodeJSON(w, r, &body) {
		return
	}
	if body.On == nil {
		jsonError(w, http.StatusBadRequest, "Say whether to link this den.")
		return
	}
	state, err := rt.a.Dens.SetDenLink(r.Context(), chi.URLParam(r, "den"), *body.On)
	if err != nil {
		rt.linkError(w, r, err)
		return
	}
	writeJSON(w, map[string]string{"link": state})
}

// handleResetLink makes the install a new link key and writes it at the
// connected dens, saying which it reached, cleared and missed.
func (rt *router) handleResetLink(w http.ResponseWriter, r *http.Request) {
	reset, err := rt.a.Dens.ResetLink(r.Context())
	if err != nil {
		rt.linkError(w, r, err)
		return
	}
	writeJSON(w, reset)
}

// handleStartOverEverywhere starts the member over at every den with one
// new DM recovery key, each on its own password, and shows the key once.
func (rt *router) handleStartOverEverywhere(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Passwords map[string]string `json:"passwords"`
	}
	if !decodeJSON(w, r, &body) {
		return
	}
	out, err := rt.a.Dens.StartOverEverywhere(r.Context(), body.Passwords)
	if err != nil {
		rt.linkError(w, r, err)
		return
	}
	writeJSON(w, out)
}

// handleFinishStartOver finishes Start over everywhere at a den that
// waited for it, on that den's password.
func (rt *router) handleFinishStartOver(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Password string `json:"password"`
	}
	if !decodeJSON(w, r, &body) {
		return
	}
	err := rt.a.Dens.FinishStartOver(r.Context(), chi.URLParam(r, "den"), body.Password)
	if denproto.IsCode(err, denproto.CodeWrongPassword) {
		jsonError(w, http.StatusForbidden, "That isn't your den password.")
		return
	}
	if err != nil {
		rt.denError(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

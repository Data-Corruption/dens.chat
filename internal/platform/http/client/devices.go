package client

import (
	"net/http"

	"github.com/Data-Corruption/dens.chat/internal/app"
	"github.com/Data-Corruption/dens.chat/internal/denclient"
	"github.com/Data-Corruption/dens.chat/internal/denproto"

	"github.com/go-chi/chi/v5"
)

func (rt *router) mountDevices(r chi.Router) {
	r.Post("/api/dens/signin", rt.handleSignIn)
	r.Post("/api/dens/link", rt.handleLinkSignIn)
	r.Post("/api/dens/signin/{id}/check", rt.handleCheckSignIn)
	r.Delete("/api/dens/signin/{id}", rt.handleDismissSignIn)
	r.Post("/api/dens/{den}/password", rt.handleDenPassword)
	r.Post("/api/dens/{den}/recovery-codes", rt.handleRecoveryCodes)
	r.Get("/api/dens/{den}/devices", rt.handleDevices)
	r.Delete("/api/dens/{den}/devices/{key}", rt.handleRevokeDevice)
	r.Post("/api/dens/{den}/requests/{id}/answer", rt.handleAnswerSignIn)
	r.Post("/api/dens/{den}/requests/{id}/approve", rt.handleApproveSignIn)
	r.Post("/api/dens/{den}/requests/{id}/refuse", rt.handleRefuseSignIn)
	r.Delete("/api/dens/{den}/requests/{id}", rt.handleDismissApproved)
	r.Get("/api/dens/{den}/device-code", rt.handleDeviceCode)
	r.Post("/api/dens/{den}/link", rt.handleOpenLink)
	r.Post("/api/links/{id}/allow", rt.handleAllowLink)
	r.Delete("/api/links/{id}", rt.handleCloseLink)
	r.Get("/api/dens/{den}/requests/{id}/code", rt.handleDigitsCode)
	r.Post("/api/dens/{den}/seal", rt.handleTypeSeal)
	r.Post("/api/dens/{den}/seal/start-over", rt.handleStartOver)
	r.Post("/api/dens/{den}/seal/show", rt.handleShowSeal)
	r.Post("/api/dens/start-over", rt.handleStartOverEverywhere)
	r.Post("/api/dens/{den}/start-over/finish", rt.handleFinishStartOver)
}

// handleSignIn signs this machine in to a den the member is in already,
// with the den password or a recovery code.
func (rt *router) handleSignIn(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Den string `json:"den"`
		// DenID is the den's ID where another of the member's devices
		// named it.
		DenID        string `json:"den_id"`
		Username     string `json:"username"`
		Password     string `json:"password"`
		RecoveryCode string `json:"recovery_code"`
	}
	if !decodeJSON(w, r, &body) {
		return
	}
	signedIn, err := rt.a.Dens.SignIn(r.Context(), denclient.SignInRequest{
		Den: body.Den, DenID: body.DenID, Username: body.Username, Password: body.Password, RecoveryCode: body.RecoveryCode,
	})
	if denproto.IsCode(err, denproto.CodeUnauthorized) {
		msg := "That username and password don't match an account on this den."
		if body.RecoveryCode != "" {
			msg = "That username and recovery code don't match an account on this den. Each code works once."
		}
		jsonError(w, http.StatusUnauthorized, msg)
		return
	}
	if err != nil {
		rt.denError(w, r, err)
		return
	}
	writeJSON(w, signedIn)
}

// handleLinkSignIn signs this machine in to a den by a code another of the
// member's devices shows.
func (rt *router) handleLinkSignIn(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Den    string `json:"den"`
		DenID  string `json:"den_id"`
		Secret string `json:"secret"`
	}
	if !decodeJSON(w, r, &body) {
		return
	}
	view, err := rt.a.Dens.LinkSignIn(r.Context(), denclient.LinkSignInRequest{Den: body.Den, DenID: body.DenID, Secret: body.Secret})
	switch {
	case denproto.IsCode(err, denproto.CodeUnauthorized):
		jsonError(w, http.StatusUnauthorized, "That code ran out or was used. Show a new one.")
		return
	case denproto.IsCode(err, denproto.CodeNotFound):
		jsonError(w, http.StatusNotFound, "That den needs an update for this. Use Sign in another way.")
		return
	case err != nil:
		rt.denError(w, r, err)
		return
	}
	writeJSON(w, view)
}

// handleOpenLink shows a code for a new device to sign in to a den by,
// after the local password, or the phone's screen lock: whoever holds the
// code asks to sign in as the member.
func (rt *router) handleOpenLink(w http.ResponseWriter, r *http.Request) {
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
	view, err := rt.a.Dens.OpenLink(r.Context(), chi.URLParam(r, "den"))
	if err != nil {
		rt.denError(w, r, err)
		return
	}
	writeJSON(w, view)
}

// handleAllowLink lets in the device that read the code.
func (rt *router) handleAllowLink(w http.ResponseWriter, r *http.Request) {
	if err := rt.a.Dens.AllowLink(r.Context(), chi.URLParam(r, "id")); err != nil {
		rt.denError(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// handleCloseLink stops showing a code, and turns away the device that
// read it unless it was allowed, or with ?refuse=1, Not me, all the same.
func (rt *router) handleCloseLink(w http.ResponseWriter, r *http.Request) {
	rt.a.Dens.CloseLink(chi.URLParam(r, "id"), r.URL.Query().Get("refuse") == "1")
	w.WriteHeader(http.StatusNoContent)
}

func (rt *router) handleDenPassword(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Current      string `json:"current"`
		RecoveryCode string `json:"recovery_code"`
		Password     string `json:"password"`
	}
	if !decodeJSON(w, r, &body) {
		return
	}
	changed, err := rt.a.Dens.ChangePassword(r.Context(), chi.URLParam(r, "den"), body.Current, body.RecoveryCode, body.Password)
	if err != nil {
		rt.denError(w, r, err)
		return
	}
	writeJSON(w, changed)
}

func (rt *router) handleRecoveryCodes(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Password string `json:"password"`
	}
	if !decodeJSON(w, r, &body) {
		return
	}
	codes, err := rt.a.Dens.NewRecoveryCodes(r.Context(), chi.URLParam(r, "den"), body.Password)
	if err != nil {
		rt.denError(w, r, err)
		return
	}
	writeJSON(w, map[string]any{"recovery_codes": codes})
}

func (rt *router) handleDevices(w http.ResponseWriter, r *http.Request) {
	list, err := rt.a.Dens.Devices(r.Context(), chi.URLParam(r, "den"))
	if err != nil {
		rt.denError(w, r, err)
		return
	}
	writeJSON(w, list)
}

func (rt *router) handleRevokeDevice(w http.ResponseWriter, r *http.Request) {
	if err := rt.a.Dens.RevokeDevice(r.Context(), chi.URLParam(r, "den"), chi.URLParam(r, "key")); err != nil {
		rt.denError(w, r, err)
		return
	}
	writeJSON(w, map[string]bool{"ok": true})
}

// handleCheckSignIn takes the digits the approving device shows, typed
// into this one.
func (rt *router) handleCheckSignIn(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Digits string `json:"digits"`
	}
	if !decodeJSON(w, r, &body) {
		return
	}
	if err := rt.a.Dens.CheckSignIn(r.Context(), chi.URLParam(r, "id"), body.Digits); err != nil {
		rt.denError(w, r, err)
		return
	}
	writeJSON(w, map[string]bool{"ok": true})
}

func (rt *router) handleDismissSignIn(w http.ResponseWriter, r *http.Request) {
	rt.a.Dens.DismissSignIn(chi.URLParam(r, "id"))
	writeJSON(w, map[string]bool{"ok": true})
}

// handleAnswerSignIn starts approving a sign-in on a new device from this
// one.
func (rt *router) handleAnswerSignIn(w http.ResponseWriter, r *http.Request) {
	if err := rt.a.Dens.AnswerSignIn(r.Context(), chi.URLParam(r, "den"), chi.URLParam(r, "id")); err != nil {
		rt.denError(w, r, err)
		return
	}
	writeJSON(w, map[string]bool{"ok": true})
}

// handleApproveSignIn takes the digits the new device shows, and if they
// match, lets it in with the member's DM seal.
func (rt *router) handleApproveSignIn(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Digits string `json:"digits"`
	}
	if !decodeJSON(w, r, &body) {
		return
	}
	if err := rt.a.ConfirmByScreenLock(r.Context(), app.ActAddDevice); err != nil {
		passwordError(w, r, err)
		return
	}
	if err := rt.a.Dens.ApproveSignIn(r.Context(), chi.URLParam(r, "den"), chi.URLParam(r, "id"), body.Digits); err != nil {
		rt.denError(w, r, err)
		return
	}
	writeJSON(w, map[string]bool{"ok": true})
}

// handleDismissApproved stops showing a sign-in this device approved.
func (rt *router) handleDismissApproved(w http.ResponseWriter, r *http.Request) {
	if err := rt.a.Dens.DismissApproved(chi.URLParam(r, "den"), chi.URLParam(r, "id")); err != nil {
		rt.denError(w, r, err)
		return
	}
	writeJSON(w, map[string]bool{"ok": true})
}

func (rt *router) handleRefuseSignIn(w http.ResponseWriter, r *http.Request) {
	if err := rt.a.Dens.RefuseSignIn(r.Context(), chi.URLParam(r, "den"), chi.URLParam(r, "id")); err != nil {
		rt.denError(w, r, err)
		return
	}
	writeJSON(w, map[string]bool{"ok": true})
}

// handleTypeSeal gives this device the member's DM seal, as they saved it.
func (rt *router) handleTypeSeal(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Seal string `json:"seal"`
	}
	if !decodeJSON(w, r, &body) {
		return
	}
	if err := rt.a.Dens.TypeSeal(r.Context(), chi.URLParam(r, "den"), body.Seal); err != nil {
		rt.denError(w, r, err)
		return
	}
	writeJSON(w, map[string]bool{"ok": true})
}

// handleStartOver gives the member a new DM seal at a den, with their den
// password, and shows it once.
func (rt *router) handleStartOver(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Password string `json:"password"`
	}
	if !decodeJSON(w, r, &body) {
		return
	}
	// The seal a reset makes is the one dens joined later get, so whoever
	// borrowed the phone mustn't come to hold it.
	if err := rt.a.ConfirmByScreenLock(r.Context(), app.ActShowKey); err != nil {
		passwordError(w, r, err)
		return
	}
	seal, err := rt.a.Dens.StartOver(r.Context(), chi.URLParam(r, "den"), body.Password)
	if denproto.IsCode(err, denproto.CodeWrongPassword) {
		jsonError(w, http.StatusForbidden, "That isn't your den password.")
		return
	}
	if err != nil {
		rt.denError(w, r, err)
		return
	}
	writeJSON(w, map[string]string{"seal": seal})
}

// handleStartOverEverywhere starts the member over at every den with one
// new DM seal, each on its own password, and shows the seal once.
func (rt *router) handleStartOverEverywhere(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Passwords map[string]string `json:"passwords"`
	}
	if !decodeJSON(w, r, &body) {
		return
	}
	if err := rt.a.ConfirmByScreenLock(r.Context(), app.ActShowKey); err != nil {
		passwordError(w, r, err)
		return
	}
	out, err := rt.a.Dens.StartOverEverywhere(r.Context(), body.Passwords)
	if err != nil {
		rt.denError(w, r, err)
		return
	}
	writeJSON(w, out)
}

// handleFinishStartOver finishes Start over everywhere at a den that
// waited for it, on that den's password, and shows the den's new seal
// once.
func (rt *router) handleFinishStartOver(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Password string `json:"password"`
	}
	if !decodeJSON(w, r, &body) {
		return
	}
	if err := rt.a.ConfirmByScreenLock(r.Context(), app.ActShowKey); err != nil {
		passwordError(w, r, err)
		return
	}
	seal, err := rt.a.Dens.FinishStartOver(r.Context(), chi.URLParam(r, "den"), body.Password)
	if denproto.IsCode(err, denproto.CodeWrongPassword) {
		jsonError(w, http.StatusForbidden, "That isn't your den password.")
		return
	}
	if err != nil {
		rt.denError(w, r, err)
		return
	}
	writeJSON(w, map[string]string{"seal": seal})
}

// handleShowSeal shows the member's DM seal at a den, after the local
// password, or the phone's screen lock, like any other key this install
// holds.
func (rt *router) handleShowSeal(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Password string `json:"password"`
	}
	if !decodeJSON(w, r, &body) {
		return
	}
	if err := rt.a.ConfirmMember(r.Context(), body.Password, app.ActShowKey); err != nil {
		passwordError(w, r, err)
		return
	}
	seal, err := rt.a.Dens.ShowSeal(chi.URLParam(r, "den"))
	if err != nil {
		rt.denError(w, r, err)
		return
	}
	writeJSON(w, map[string]string{"seal": seal})
}

// handleDeviceCode is Add device's code for a den.
func (rt *router) handleDeviceCode(w http.ResponseWriter, r *http.Request) {
	view, err := rt.a.Dens.DeviceCode(chi.URLParam(r, "den"))
	if err != nil {
		rt.denError(w, r, err)
		return
	}
	writeJSON(w, view)
}

// handleDigitsCode is the code of the digits this device shows for a
// sign-in it answered.
func (rt *router) handleDigitsCode(w http.ResponseWriter, r *http.Request) {
	code, err := rt.a.Dens.DigitsCode(chi.URLParam(r, "den"), chi.URLParam(r, "id"))
	if err != nil {
		rt.denError(w, r, err)
		return
	}
	writeJSON(w, code)
}

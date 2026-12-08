package den

import (
	"net/http"

	dens "github.com/Data-Corruption/dens.chat/internal/den"
	"github.com/Data-Corruption/dens.chat/internal/denproto"

	"github.com/go-chi/chi/v5"
)

func (h *handler) passwordLogin(w http.ResponseWriter, r *http.Request) {
	if !h.limitIP(w, r, dens.LimitPassword) {
		return
	}
	var req denproto.PasswordLoginRequest
	if !h.decode(w, r, &req) {
		return
	}
	resp, err := h.d.PasswordLogin(r.Context(), req)
	if err != nil {
		h.fail(w, r, err)
		return
	}
	denproto.WriteJSON(w, http.StatusAccepted, resp)
}

func (h *handler) recover(w http.ResponseWriter, r *http.Request) {
	if !h.limitIP(w, r, dens.LimitPassword) {
		return
	}
	var req denproto.RecoverRequest
	if !h.decode(w, r, &req) {
		return
	}
	resp, err := h.d.Recover(r.Context(), req)
	if err != nil {
		h.fail(w, r, err)
		return
	}
	denproto.WriteJSON(w, http.StatusOK, resp)
}

func (h *handler) changePassword(w http.ResponseWriter, r *http.Request) {
	if !h.limitWrite(w, r) {
		return
	}
	var req denproto.PasswordChangeRequest
	if !h.decode(w, r, &req) {
		return
	}
	left, err := h.d.ChangePassword(r.Context(), session(r), req)
	if err != nil {
		h.fail(w, r, err)
		return
	}
	denproto.WriteJSON(w, http.StatusOK, left)
}

func (h *handler) newRecoveryCodes(w http.ResponseWriter, r *http.Request) {
	if !h.limitWrite(w, r) {
		return
	}
	var req denproto.RecoveryCodesRequest
	if !h.decode(w, r, &req) {
		return
	}
	codes, err := h.d.NewRecoveryCodes(r.Context(), session(r), req)
	if err != nil {
		h.fail(w, r, err)
		return
	}
	denproto.WriteJSON(w, http.StatusOK, codes)
}

func (h *handler) devices(w http.ResponseWriter, r *http.Request) {
	list, err := h.d.Devices(r.Context(), session(r))
	if err != nil {
		h.fail(w, r, err)
		return
	}
	denproto.WriteJSON(w, http.StatusOK, list)
}

func (h *handler) vouchDevice(w http.ResponseWriter, r *http.Request) {
	if !h.limitWrite(w, r) {
		return
	}
	var req denproto.VouchRequest
	if !h.decode(w, r, &req) {
		return
	}
	dev, err := h.d.Vouch(r.Context(), session(r), req)
	if err != nil {
		h.fail(w, r, err)
		return
	}
	denproto.WriteJSON(w, http.StatusCreated, dev)
}

func (h *handler) renameDevice(w http.ResponseWriter, r *http.Request) {
	if !h.limitWrite(w, r) {
		return
	}
	keyID, err := denproto.ParseBytes(chi.URLParam(r, "key"), denproto.IDSize)
	if err != nil {
		h.fail(w, r, denproto.Errorf(http.StatusNotFound, denproto.CodeNotFound, "no such device"))
		return
	}
	var req denproto.DeviceLabelRequest
	if !h.decode(w, r, &req) {
		return
	}
	dev, err := h.d.RenameDevice(r.Context(), session(r), keyID, req)
	if err != nil {
		h.fail(w, r, err)
		return
	}
	denproto.WriteJSON(w, http.StatusOK, dev)
}

func (h *handler) revokeDevice(w http.ResponseWriter, r *http.Request) {
	if !h.limitWrite(w, r) {
		return
	}
	keyID, err := denproto.ParseBytes(chi.URLParam(r, "key"), denproto.IDSize)
	if err != nil {
		h.fail(w, r, denproto.Errorf(http.StatusNotFound, denproto.CodeNotFound, "no such device"))
		return
	}
	// ?unused=1 takes back a key only where it never signed in.
	revoke := h.d.RevokeDevice
	if r.URL.Query().Get("unused") != "" {
		revoke = h.d.RevokeUnusedDevice
	}
	if err := revoke(r.Context(), session(r), keyID); err != nil {
		h.fail(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

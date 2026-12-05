package den

import (
	"net/http"

	"github.com/Data-Corruption/dens.chat/internal/denproto"
)

// The member's link row, written over the revision read.

func (h *handler) link(w http.ResponseWriter, r *http.Request) {
	l, err := h.d.Link(r.Context(), session(r))
	if err != nil {
		h.fail(w, r, err)
		return
	}
	denproto.WriteJSON(w, http.StatusOK, l)
}

func (h *handler) writeLink(w http.ResponseWriter, r *http.Request) {
	if !h.limitWrite(w, r) {
		return
	}
	var req denproto.LinkWrite
	if !h.decode(w, r, &req) {
		return
	}
	l, err := h.d.WriteLink(r.Context(), session(r), req)
	if err != nil {
		h.fail(w, r, err)
		return
	}
	denproto.WriteJSON(w, http.StatusOK, l)
}

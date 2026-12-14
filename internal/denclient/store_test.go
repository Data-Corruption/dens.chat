package denclient_test

import (
	"testing"

	"github.com/Data-Corruption/dens.chat/internal/denclient"
)

// A device signed in with a recovery code holds no DM seal, and starts
// again before the member types theirs: what it doesn't hold is kept as
// nothing, not as something no seal opens.
func TestASignInWithNoSealStartsAgain(t *testing.T) {
	parallel(t)
	h, owner, _, denID, _ := chatDen(t)
	desk := h.client(t, noOwnDen)
	joined := joinWithCodes(t, owner, desk, denID, "dora")
	s := newStore(t)
	fresh, stop := h.clientFrom(t, s, noOwnDen)
	if _, err := signIn(t, fresh, denclient.SignInRequest{Den: "https://example.com", Username: "dora", Password: "next password",
		RecoveryCode: joined.RecoveryCodes[0]}); err != nil {
		t.Fatal(err)
	}
	waitFor(t, fresh, "the fresh machine connected", connected)
	stop()
	fresh, stop = h.clientFrom(t, s, noOwnDen)
	if st := waitFor(t, fresh, "the fresh machine connected again", connected); st.Seal {
		t.Error("a device that never had the seal holds one")
	}
	// An earlier release kept the seal it didn't hold as an empty blob.
	stop()
	if _, err := s.db.Exec(`UPDATE joined_dens SET dm_seal = X''`); err != nil {
		t.Fatal(err)
	}
	fresh, stop = h.clientFrom(t, s, noOwnDen)
	defer stop()
	if st := waitFor(t, fresh, "the released form read", connected); st.Seal {
		t.Error("an empty blob read as a seal")
	}
}

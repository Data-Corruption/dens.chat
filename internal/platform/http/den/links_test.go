package den

import (
	"context"
	"encoding/json"
	"net/http"
	"testing"

	"github.com/Data-Corruption/dens.chat/internal/denproto"
)

// The link's routes answer as the protocol says: a member with no row
// reads revision 0, off; a write answers with the row as written; a stale
// revision, a write that isn't one of the three, a proof that doesn't
// check and another account's key are each refused with their code.
func TestLinkRoutes(t *testing.T) {
	f := newFixture(t)
	alice, _ := f.owner()
	bob := f.member(alice, "bob")
	carol := f.member(alice, "carol")
	ctx := context.Background()
	info, _ := f.d.Info()

	var raw json.RawMessage
	if status := f.call(http.MethodGet, "/api/me/link", bob, nil, &raw); status != http.StatusOK || string(raw) != `{"revision":0,"linked":false}` {
		t.Fatalf("the row before a write: %d %s", status, raw)
	}
	if status := f.call(http.MethodGet, "/api/me/link", nil, nil, nil); status != http.StatusUnauthorized {
		t.Fatalf("the row with no session: %d", status)
	}

	// prove publishes an identity for the member, made from a seal of its
	// own, and signs a link key with it and the key, as their client does.
	prove := func(token denproto.Bytes, revision int64, seed []byte) (denproto.LinkWrite, denproto.Bytes) {
		t.Helper()
		s, err := f.d.Authenticate(ctx, token)
		if err != nil {
			t.Fatal(err)
		}
		seal := denproto.NewSeal()
		k, err := denproto.DeriveIdentity(seal, info.ID)
		if err != nil {
			t.Fatal(err)
		}
		defer k.Close()
		if status := f.call(http.MethodPut, "/api/me/identity", token, k.Public(), nil); status != http.StatusOK {
			t.Fatalf("publish an identity: %d", status)
		}
		key := denproto.LinkPublic(seed)
		claim, _ := denproto.SignLinkClaim(seed, info.ID, s.MemberID, k.Public().Hash())
		ack, _ := k.SignLink(info.ID, s.MemberID, key)
		copied, _ := denproto.SealLinkCopy(seal, info.ID, s.MemberID, revision+1, seed, 1)
		return denproto.LinkWrite{Revision: revision, Linked: true, Count: 1, Key: key, LinkSig: claim, IDSig: ack, Copy: copied}, k.Public().Hash()
	}
	seed := denproto.NewLinkSeed()
	write, identity := prove(bob, 0, seed)
	b, _ := f.d.Authenticate(ctx, bob)
	var l denproto.Link
	if status := f.call(http.MethodPut, "/api/me/link", bob, write, &l); status != http.StatusOK || l.Revision != 1 || !l.Linked || l.Count != 1 ||
		l.Proof == nil || !l.Proof.Verify(info.ID, b.MemberID, identity) || !denproto.Equal(l.Copy, write.Copy) {
		t.Fatalf("a proved write: %d %+v", status, l)
	}
	var read denproto.Link
	if status := f.call(http.MethodGet, "/api/me/link", bob, nil, &read); status != http.StatusOK || read.Revision != 1 || read.Proof == nil ||
		!denproto.Equal(read.Proof.Key, write.Key) || !denproto.Equal(read.Copy, write.Copy) {
		t.Fatalf("the row read back: %d %+v", status, read)
	}

	wantError(t, f.put("/api/me/link", bob, write), http.StatusConflict, denproto.CodeEditConflict)
	wantError(t, f.put("/api/me/link", bob, denproto.LinkWrite{Revision: 1, Linked: true}), http.StatusBadRequest, denproto.CodeInvalidField)
	forged := write
	forged.Revision, forged.LinkSig = 1, denproto.Random(denproto.SignatureSize)
	wantError(t, f.put("/api/me/link", bob, forged), http.StatusBadRequest, denproto.CodeInvalidField)
	taken, _ := prove(carol, 0, seed)
	wantError(t, f.put("/api/me/link", carol, taken), http.StatusConflict, denproto.CodeLinkTaken)

	if status := f.call(http.MethodPut, "/api/me/link", bob, denproto.LinkWrite{Revision: 1}, &raw); status != http.StatusOK || string(raw) != `{"revision":2,"linked":false}` {
		t.Fatalf("off: %d %s", status, raw)
	}
}

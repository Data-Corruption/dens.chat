package den

import (
	"bytes"
	"context"
	"crypto/ed25519"
	"crypto/sha256"
	"database/sql"
	"errors"
	"net/http"

	"github.com/Data-Corruption/dens.chat/internal/denproto"

	"github.com/ncruces/go-sqlite3"
)

// The link. The den keeps one row a member: whether they show as one
// person with their accounts in other dens, at a revision each write moves
// on. A linked row holds the count of their link key and, with a proof,
// the key's public half, its signature and their identity's, that identity
// as it was, and their copy of the key and count, sealed with their seal,
// which the den can't open. An off row holds the switch alone. What it
// checks keeps honest clients in step: a write over the revision read, a
// proof that checks against the identity the member publishes now, and one
// account a key. Readers check the proof themselves and trust none of this.

var (
	errLinkConflict = denproto.Errorf(http.StatusConflict, denproto.CodeEditConflict, "the link was written since that revision")
	errLinkTaken    = denproto.Errorf(http.StatusConflict, denproto.CodeLinkTaken, "another account in this den holds that link key")
)

// readLink returns a member's row, at revision 0 and off before their
// first write.
func readLink(ctx context.Context, q querier, member int64) (denproto.Link, error) {
	var l denproto.Link
	var key, linkSig, idSig, maker, sealed []byte
	err := q.QueryRowContext(ctx, `SELECT revision, linked, key_count, link_key, link_sig, id_sig, maker, sealed FROM den_links
		WHERE member_id = ?`, member).Scan(&l.Revision, &l.Linked, &l.Count, &key, &linkSig, &idSig, &maker, &sealed)
	if errors.Is(err, sql.ErrNoRows) {
		return denproto.Link{}, nil
	}
	if err != nil {
		return denproto.Link{}, err
	}
	if l.Proof = linkProof(key, linkSig, idSig, maker); l.Proof != nil {
		l.Copy = sealed
	}
	return l, nil
}

// linkProof makes a proof from its columns, or nil where the row holds
// none. The maker is kept as the SHA-256 of its X-Wing key, then its
// Ed25519 key.
func linkProof(key, linkSig, idSig, maker []byte) *denproto.LinkProof {
	if key == nil || linkSig == nil || idSig == nil || len(maker) != sha256.Size+ed25519.PublicKeySize {
		return nil
	}
	return &denproto.LinkProof{Key: key, LinkSig: linkSig, IDSig: idSig,
		Maker: denproto.KeyMaker{KEMHash: maker[:sha256.Size], Sig: maker[sha256.Size:]}}
}

// sameProof reports whether two rows show the same of their member.
func sameProof(a, b *denproto.LinkProof) bool {
	if a == nil || b == nil {
		return a == b
	}
	return bytes.Equal(a.Key, b.Key) && bytes.Equal(a.LinkSig, b.LinkSig) && bytes.Equal(a.IDSig, b.IDSig) &&
		bytes.Equal(a.Maker.KEMHash, b.Maker.KEMHash) && bytes.Equal(a.Maker.Sig, b.Maker.Sig)
}

// Link returns the member's row, at revision 0 and off before their first
// write.
func (d *Den) Link(ctx context.Context, s *Session) (denproto.Link, error) {
	return readLink(ctx, d.db, s.MemberID)
}

// WriteLink writes the member's row over the revision read, or refuses
// with edit_conflict once another device wrote since. A proof must check
// against the identity they publish now, which the den keeps as its maker,
// and a key another account in the den holds is refused. A change to what
// the den shows of them reaches everyone as member.updated, and their own
// sessions hear of each revision, so their other devices read it at once.
func (d *Den) WriteLink(ctx context.Context, s *Session, req denproto.LinkWrite) (denproto.Link, error) {
	if err := req.Check(); err != nil {
		return denproto.Link{}, invalid("%v", err)
	}
	info, _ := d.Info()
	now := d.now()
	var out denproto.Link
	var shown bool
	// Held through the events, as a start over holds it, so the
	// member.updated of two writes, or of a write and a start over, go out
	// in the order the rows were written.
	d.keys.Lock()
	defer d.keys.Unlock()
	err := d.tx(ctx, func(tx *sql.Tx) error {
		was, err := readLink(ctx, tx, s.MemberID)
		if err != nil {
			return err
		}
		if was.Revision != req.Revision {
			return errLinkConflict
		}
		out = denproto.Link{Revision: req.Revision + 1, Linked: req.Linked, Count: req.Count}
		// NULL itself where the row holds no proof: a nil slice can be
		// stored as an empty blob.
		var key, linkSig, idSig, maker, sealed any
		if req.Proved() {
			p, ok, err := publishedIdentity(ctx, tx, s.MemberID)
			if err != nil {
				return err
			}
			if !ok {
				return invalid("key: a link names your identity, and you've published none")
			}
			proof := denproto.LinkProof{Key: req.Key, LinkSig: req.LinkSig, IDSig: req.IDSig,
				Maker: denproto.KeyMaker{KEMHash: denproto.KEMHash(p.kem), Sig: p.sig}}
			if !proof.Verify(info.ID, s.MemberID, p.hash) {
				return invalid("link_sig, id_sig: they don't check against your identity")
			}
			var taken bool
			if err := tx.QueryRowContext(ctx, `SELECT EXISTS (SELECT 1 FROM den_links WHERE link_key = ? AND member_id != ?)`,
				[]byte(req.Key), s.MemberID).Scan(&taken); err != nil {
				return err
			}
			if taken {
				return errLinkTaken
			}
			out.Proof, out.Copy = &proof, req.Copy
			key, linkSig, idSig, sealed = []byte(req.Key), []byte(req.LinkSig), []byte(req.IDSig), []byte(req.Copy)
			maker = append(bytes.Clone(proof.Maker.KEMHash), proof.Maker.Sig...)
		}
		_, err = tx.ExecContext(ctx, `INSERT INTO den_links (member_id, revision, linked, key_count, link_key, link_sig, id_sig, maker, sealed, updated_at)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
			ON CONFLICT (member_id) DO UPDATE SET revision = excluded.revision, linked = excluded.linked, key_count = excluded.key_count,
				link_key = excluded.link_key, link_sig = excluded.link_sig, id_sig = excluded.id_sig, maker = excluded.maker,
				sealed = excluded.sealed, updated_at = excluded.updated_at`,
			s.MemberID, out.Revision, out.Linked, out.Count, key, linkSig, idSig, maker, sealed, now.UnixMilli())
		if err != nil {
			return linkWriteError(err)
		}
		if shown = !sameProof(was.Proof, out.Proof); !shown {
			return nil
		}
		return logMember(ctx, tx, s.MemberID, now)
	})
	if err != nil {
		return denproto.Link{}, err
	}
	if shown {
		d.log.Infof("Member %d changed what their link shows", s.MemberID)
		m, err := d.Member(ctx, s.MemberID)
		if err != nil {
			return out, err
		}
		if err := d.Hub.Publish(denproto.EventMemberUpdated, m, Everyone); err != nil {
			return out, err
		}
	}
	return out, d.Hub.Publish(denproto.EventLinkUpdated, denproto.LinkUpdated{Revision: out.Revision}, OnlyMember(s.MemberID))
}

// linkWriteError refuses a key the unique index finds on another account,
// should one get past the check before it.
func linkWriteError(err error) error {
	if errors.Is(err, sqlite3.CONSTRAINT_UNIQUE) {
		return errLinkTaken
	}
	return err
}

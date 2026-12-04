package denclient

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/binary"
	"errors"
	"slices"

	"github.com/Data-Corruption/dens.chat/internal/denproto"
)

// Held to the message shown. A sealed message's seal binds it to the den,
// the channel, its author, its nonce, its key and its revision, and not to
// the ID the den lists it under, so a den that lies can list another
// message of a DM under an ID. The page therefore gets a token with each
// sealed message, and gives it back with an action on that message, which
// this service takes only on a row that is still the message it showed.
// The token is the page's and this service's alone: it never goes to the
// den, and isn't logged.

const (
	refContext   = "dens-dm-ref-v1"
	shownContext = "dens-dm-shown-v1"
	refSize      = sha256.Size
	shownSize    = refSize + 8 + refSize
)

// ErrNotShown is an action on a sealed message where the den lists another
// message under its ID than the one the page showed.
var ErrNotShown = inputError(errors.New("That isn't the message shown here anymore. Reload to see the conversation as it is now."))

// errNoShown is an action in a DM or notes without the message's token,
// which the page sends with every one.
var errNoShown = inputError(errors.New("Reload the page, then try that again."))

// errForwardMoved is a forward of a message that changed since the page
// showed it, which would carry text the member hasn't seen.
var errForwardMoved = inputError(errors.New("That message changed. Look at it again before you forward it."))

// errReplyLocked is a reply to a row this device can't open, whose author
// and nonce are the den's word alone.
var errReplyLocked = inputError(errors.New("This device can't open that message, so it can't reply to it."))

// PageSend is a message as the page sends it. ReplyShown is the token of
// the message it replies to, which a reply in a DM or notes needs.
type PageSend struct {
	denproto.SendRequest
	ReplyShown denproto.Bytes `json:"reply_shown,omitempty"`
}

// PageEdit is an edit as the page asks for it. Shown is the token of the
// message it edits, which an edit in a DM or notes needs.
type PageEdit struct {
	denproto.EditRequest
	Shown denproto.Bytes `json:"shown,omitempty"`
}

// PageTask is a tick as the page asks for it. Shown is the token of the
// message whose task it ticks, which a tick in a DM or notes needs.
type PageTask struct {
	denproto.TaskRequest
	Shown denproto.Bytes `json:"shown,omitempty"`
}

// held is what the page showed of a sealed message: which message, and
// which revision of it, by its number and by a digest of what it sealed.
type held struct {
	ref, rev []byte
	revision uint64
}

// heldTo is how far an action is held to what the page showed.
type heldTo int

const (
	// toRevision is an edit's and a forward's: the revision shown, since
	// they carry on from its text. A later one is the message, moved on.
	toRevision heldTo = iota
	// notOlder is a tick's and a file's change: the revision shown or
	// a later one, as ticks in a row land.
	notOlder
	// toMessage is a reply's: the message, at any revision.
	toMessage
)

// parseShown reads the token the page gives with an action in a DM or
// notes.
func parseShown(shown []byte) (held, error) {
	if len(shown) != shownSize {
		return held{}, errNoShown
	}
	return held{ref: shown[:refSize], revision: binary.BigEndian.Uint64(shown[refSize:]), rev: shown[refSize+8:]}, nil
}

func digest(context string, parts ...[]byte) denproto.Bytes {
	h := sha256.New()
	h.Write([]byte(context))
	for _, p := range parts {
		h.Write(p)
	}
	return h.Sum(nil)
}

func be64(n int64) []byte { return binary.BigEndian.AppendUint64(nil, uint64(n)) }

// messageRef names a sealed message by what its seal binds it to for as
// long as it lasts: the den, the channel, its author and its nonce.
func messageRef(denID []byte, channel, author string, nonce []byte) denproto.Bytes {
	ch, _ := denproto.ParseID(channel)
	who, _ := denproto.ParseID(author)
	return digest(refContext, denID, be64(ch), be64(who), be64(int64(len(nonce))), nonce)
}

// shownOf is a sealed row's token for the page: its ref, and its ref with
// this revision's number and a digest of this revision of it, the key,
// revision and sealed bytes its seal binds. A row that isn't sealed has
// none.
func (c *conn) shownOf(m denproto.Message) (ref, shown denproto.Bytes) {
	if m.Sealed == nil {
		return nil, nil
	}
	ref = messageRef(c.j.denID, m.ChannelID, m.AuthorID, m.Nonce)
	key, _ := denproto.ParseID(m.KeyID)
	rev := digest(shownContext, ref, be64(key), be64(int64(m.Revision)), be64(int64(len(m.Sealed))), m.Sealed)
	return ref, slices.Concat(ref, be64(int64(m.Revision)), rev)
}

// stillShown holds an action to the row it's about to use. It's
// ErrNotShown where the row is another message than the page showed; and
// but for a reply, an older revision of it, or other bytes at the revision
// shown, since sealing those again would raise them above the newest, and
// an edit's conflict would hand them to the page to edit on from. For an
// edit or a forward, moved says the row is a later revision of that
// message.
func (c *conn) stillShown(row denproto.Message, at held, how heldTo) (moved bool, err error) {
	ref, shown := c.shownOf(row)
	if !bytes.Equal(ref, at.ref) {
		return false, ErrNotShown
	}
	switch {
	case how == toMessage || bytes.Equal(shown[refSize+8:], at.rev):
		return false, nil
	case uint64(row.Revision) <= at.revision:
		return false, ErrNotShown
	}
	return how == toRevision, nil
}

// replyRef names the message a reply in a DM or notes answers, for the
// reply's seal: the author and nonce of the row the den lists under
// target, once that row is the message the page showed and opens here. A
// later revision of it is the same message.
func (c *conn) replyRef(ctx context.Context, channelID, target string, shown []byte) (*denproto.ReplyRef, error) {
	at, err := parseShown(shown)
	if err != nil {
		return nil, err
	}
	row, err := c.message(ctx, channelID, target)
	if err != nil {
		return nil, err
	}
	if _, err := c.stillShown(row, at, toMessage); err != nil {
		return nil, err
	}
	// Its author and nonce are the den's word until its seal opens under
	// them.
	c.fetchKeys(ctx, channelID, []denproto.Message{row})
	c.mu.Lock()
	if c.den == nil {
		c.mu.Unlock()
		return nil, ErrNotStarted
	}
	_, locked := c.openPayloadLocked(row.ChannelID, row.AuthorID, row.KeyID, row.Nonce, row.Revision, row.Sealed)
	c.mu.Unlock()
	if locked != "" {
		return nil, errReplyLocked
	}
	return &denproto.ReplyRef{Author: row.AuthorID, Nonce: row.Nonce}, nil
}

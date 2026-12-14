package denclient

import (
	"bytes"
	"crypto/sha256"
	"encoding/binary"
	"encoding/json"
	"os"
	"reflect"
	"slices"
	"testing"

	"github.com/Data-Corruption/dens.chat/internal/denproto"
	"github.com/Data-Corruption/dens.chat/internal/vault"
)

// sealedPlace is a DM or the notes in denproto's
// testdata/sealed/v1.17.0.json: what a v1.17.0 den listed of it to bob,
// the DM's key, and each message as bob's v1.17.0 Dens gave it to the
// page.
type sealedPlace struct {
	Channel denproto.Channel   `json:"channel"`
	KeyID   string             `json:"key_id"`
	Key     denproto.Bytes     `json:"key"`
	Listed  []denproto.Message `json:"listed"`
	Read    []json.RawMessage  `json:"read"`
}

type sealedFixture struct {
	DenID  denproto.Bytes `json:"den_id"`
	Member string         `json:"member"`
	Seal   string         `json:"seal"`
	DM     sealedPlace    `json:"dm"`
	Notes  sealedPlace    `json:"notes"`
}

func readSealedFixture(t *testing.T) sealedFixture {
	t.Helper()
	b, err := os.ReadFile("../denproto/testdata/sealed/v1.17.0.json")
	if err != nil {
		t.Fatal(err)
	}
	var fx sealedFixture
	if err := json.Unmarshal(b, &fx); err != nil {
		t.Fatal(err)
	}
	return fx
}

// sealedConn is bob's connection to the capture's den, with his DM and his
// notes; with the seal, it holds his seal, which makes the notes' key, and
// his copy of the DM's key, kept under that seal as a key from before
// v1.9.0 is, which takes no identities to check.
func sealedConn(t *testing.T, fx sealedFixture, withSeal bool) *conn {
	t.Helper()
	c := &conn{m: testManager(t), j: &joined{denID: fx.DenID}, den: newState(), ids: newKept(), verdicts: map[string]string{},
		copies: map[string]denproto.Bytes{}, dmFiles: map[string]map[int64]dmFile{}}
	c.profile.Member = denproto.Member{ID: fx.Member}
	c.den.channels[fx.DM.Channel.ID] = fx.DM.Channel
	c.den.channels[fx.Notes.Channel.ID] = fx.Notes.Channel
	seal, err := denproto.ParseSeal(fx.Seal)
	if err != nil {
		t.Fatal(err)
	}
	ch, _ := denproto.ParseID(fx.DM.Channel.ID)
	key, _ := denproto.ParseID(fx.DM.KeyID)
	me, _ := denproto.ParseID(fx.Member)
	copied, err := denproto.SealDMKey(seal, fx.DenID, ch, key, me, fx.DM.Key)
	if err != nil {
		t.Fatal(err)
	}
	c.den.keys[fx.DM.KeyID] = denproto.DMKey{ID: fx.DM.KeyID, ChannelID: fx.DM.Channel.ID, Sealed: copied}
	if withSeal {
		secret, err := vault.NewSecret(seal)
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(secret.Close)
		c.j.seal = secret
	}
	return c
}

// asJSON is a value as its JSON reads back.
func asJSON(t *testing.T, v any) any {
	t.Helper()
	b, err := json.Marshal(v)
	if err != nil {
		t.Fatal(err)
	}
	var out any
	if err := json.Unmarshal(b, &out); err != nil {
		t.Fatal(err)
	}
	return out
}

// What a v1.17.0 Dens sealed reaches the page as that Dens gave it: a DM's
// and a note's messages, a reply with its quote, which the den names, a
// forward, a photo and the reactions, with a token each, and none saying
// what it replies to. A device without the seal gets each locked, with the
// same token and no word of a reply, as does one that hasn't the den's
// state yet.
func TestReadsWhatV1170Sealed(t *testing.T) {
	parallel(t)
	fx := readSealedFixture(t)
	c, locked, starting := sealedConn(t, fx, true), sealedConn(t, fx, false), sealedConn(t, fx, true)
	starting.den = nil
	replies := 0
	for _, place := range []sealedPlace{fx.DM, fx.Notes} {
		if len(place.Listed) == 0 || len(place.Listed) != len(place.Read) {
			t.Fatalf("%s lists %d messages, read as %d", place.Channel.Kind, len(place.Listed), len(place.Read))
		}
		for i, m := range place.Listed {
			if err := denproto.CheckMessage(m); err != nil {
				t.Fatal(err)
			}
			c.mu.Lock()
			got := c.openLocked(m)
			c.mu.Unlock()
			locked.mu.Lock()
			shut := locked.openLocked(m)
			locked.mu.Unlock()
			if len(got.Ref) != refSize || len(got.Shown) != shownSize || got.ReplyRef != nil {
				t.Errorf("message %s: ref %s, token %s, reply's %s", m.ID, got.Ref, got.Shown, got.ReplyRef)
			}
			if shut.Locked != lockedNoSeal || shut.Text != "" || shut.ReplyTo != "" || shut.Reply != nil || shut.ReplyRef != nil ||
				!bytes.Equal(shut.Ref, got.Ref) || !bytes.Equal(shut.Shown, got.Shown) {
				t.Errorf("message %s without the seal: %+v", m.ID, shut)
			}
			if early := starting.open(m); early.Locked != lockedBroken || early.ReplyTo != "" || early.Reply != nil ||
				!bytes.Equal(early.Ref, got.Ref) || !bytes.Equal(early.Shown, got.Shown) {
				t.Errorf("message %s before the den's state is here: %+v", m.ID, early)
			}
			if m.ReplyTo != "" {
				replies++
				if got.ReplyTo != m.ReplyTo || got.Reply == nil || got.Reply.Locked {
					t.Errorf("message %s, a reply: %+v", m.ID, got)
				}
			}
			// History's, as v1.17.0 gave it, but for the token.
			got.Ref, got.Shown, got.Nonce = nil, nil, nil
			var want any
			if err := json.Unmarshal(place.Read[i], &want); err != nil {
				t.Fatal(err)
			}
			if page := asJSON(t, got); !reflect.DeepEqual(page, want) {
				t.Errorf("message %s reaches the page as\n%v\nand v1.17.0 gave it\n%v", m.ID, page, want)
			}
		}
	}
	if replies != 2 {
		t.Errorf("the capture holds %d replies", replies)
	}
}

// The limit of a reply's target in its seal: a v1.17.0 Dens that edits a
// reply seals it again without the field it doesn't know, and the reply
// then reads as one an older Dens sent, under whichever message the den
// names. Until then it shows only under the message its seal names.
func TestAnOlderDensEditDropsAReplysTarget(t *testing.T) {
	parallel(t)
	fx := readSealedFixture(t)
	c := sealedConn(t, fx, true)
	ch, _ := denproto.ParseID(fx.DM.Channel.ID)
	keyID, _ := denproto.ParseID(fx.DM.KeyID)
	seal := func(author int64, nonce []byte, revision int, p any) denproto.Bytes {
		t.Helper()
		ad := denproto.MessageAD{DenID: fx.DenID, Channel: ch, Author: author, Nonce: nonce, KeyID: keyID, Revision: revision}
		var payload denproto.DMPayload
		b, err := json.Marshal(p)
		if err != nil || json.Unmarshal(b, &payload) != nil {
			t.Fatal(err)
		}
		sealed, err := denproto.SealDMMessage(fx.DM.Key, ad, payload)
		if err != nil {
			t.Fatal(err)
		}
		return sealed
	}
	listed := func(id string, author int64, nonce []byte, revision int, sealed denproto.Bytes) denproto.Message {
		return denproto.Message{ID: id, ChannelID: fx.DM.Channel.ID, AuthorID: denproto.FormatID(author), CreatedAt: 1, Revision: revision,
			Nonce: nonce, Sealed: sealed, KeyID: fx.DM.KeyID}
	}
	quote := func(m denproto.Message) *denproto.Reply {
		return &denproto.Reply{AuthorID: m.AuthorID, Sealed: m.Sealed, KeyID: m.KeyID, Nonce: m.Nonce, Revision: m.Revision}
	}
	open := func(m denproto.Message) PageMessage {
		t.Helper()
		if err := denproto.CheckMessage(m); err != nil {
			t.Fatal(err)
		}
		c.mu.Lock()
		defer c.mu.Unlock()
		return c.openLocked(m)
	}
	n1, n2, n3 := denproto.Random(denproto.NonceBytes), denproto.Random(denproto.NonceBytes), denproto.Random(denproto.NonceBytes)
	none := &denproto.ReplyRef{}
	pizza := listed("21", 1, n1, 1, seal(1, n1, 1, denproto.DMPayload{Text: "want to get pizza?", ReplyRef: none}))
	car := listed("22", 1, n2, 1, seal(1, n2, 1, denproto.DMPayload{Text: "should I sell the car?", ReplyRef: none}))
	yes := listed("23", 2, n3, 1, seal(2, n3, 1, denproto.DMPayload{Text: "yes!", ReplyRef: &denproto.ReplyRef{Author: "1", Nonce: n1}}))

	yes.ReplyTo, yes.Reply = pizza.ID, quote(pizza)
	if got := open(yes); got.Reply == nil || got.Reply.Text != "want to get pizza?" || !bytes.Equal(got.ReplyRef, open(pizza).Ref) {
		t.Fatalf("a reply under its message: %+v", got)
	}
	yes.ReplyTo, yes.Reply = car.ID, quote(car)
	if got := open(yes); got.Reply != nil || !bytes.Equal(got.ReplyRef, open(pizza).Ref) {
		t.Fatalf("a reply the den hung on another message: %+v", got)
	}
	// The den's quote names the seal's author and nonce, with another
	// message's sealed text: it shows as one that doesn't open.
	forged := quote(car)
	forged.Nonce = n1
	yes.ReplyTo, yes.Reply = pizza.ID, forged
	if got := open(yes); got.Reply == nil || !got.Reply.Locked || got.Reply.Text != "" {
		t.Fatalf("a quote of another message's text under the target's nonce: %+v", got.Reply)
	}

	// v1.17.0's edit: the payload as it reads it, sealed at the next
	// revision.
	edited := listed("23", 2, n3, 2, seal(2, n3, 2, struct {
		Text string `json:"text"`
	}{"yes! at eight"}))
	edited.ReplyTo, edited.Reply = car.ID, quote(car)
	if got := open(edited); got.Reply == nil || got.Reply.Text != "should I sell the car?" || got.ReplyTo != car.ID || got.ReplyRef != nil {
		t.Errorf("a reply an older Dens edited, as the den hangs it: %+v", got)
	}
}

// A sealed message's quote comes sealed, which the den's answers are held
// to; the cache's copy isn't, so a quote in the clear there, the den's
// words, shows as no quote, on a reply of an older Dens too, whose seal
// says nothing of what it answers.
func TestASealedMessageShowsNoQuoteInTheClear(t *testing.T) {
	parallel(t)
	fx := readSealedFixture(t)
	c := sealedConn(t, fx, true)
	replies := 0
	for _, m := range slices.Concat(fx.DM.Listed, fx.Notes.Listed) {
		if m.Reply == nil {
			continue
		}
		replies++
		m.Reply = &denproto.Reply{AuthorID: m.Reply.AuthorID, Text: "the den's words"}
		c.mu.Lock()
		got := c.openLocked(m)
		c.mu.Unlock()
		if got.Locked != "" || got.Reply != nil {
			t.Errorf("message %s (locked %q) quotes %+v", m.ID, got.Locked, got.Reply)
		}
	}
	if replies != 2 {
		t.Errorf("the capture holds %d replies", replies)
	}
}

// Nor reactions in the clear, which a cache an older Dens filled may hold
// on a sealed row: with the den's state, or before it's here.
func TestASealedMessageShowsNoClearReactions(t *testing.T) {
	parallel(t)
	fx := readSealedFixture(t)
	c, starting := sealedConn(t, fx, true), sealedConn(t, fx, true)
	starting.den = nil
	for _, m := range slices.Concat(fx.DM.Listed, fx.Notes.Listed) {
		m.Reactions = []denproto.Reaction{{Emoji: "👍", Members: []string{fx.Member}}}
		c.mu.Lock()
		got := c.openLocked(m)
		c.mu.Unlock()
		if got.Locked != "" || len(got.Reactions) != 0 {
			t.Errorf("message %s (locked %q) shows %+v", m.ID, got.Locked, got.Reactions)
		}
		if early := starting.open(m); len(early.Reactions) != 0 {
			t.Errorf("message %s, before the den's state is here, shows %+v", m.ID, early.Reactions)
		}
	}
}

// The token is the contract's: a ref of the den, the channel, the author
// and the nonce, and with it the revision's number and a digest of the
// key, the revision and the sealed bytes, so every part of a row the seal
// binds tells in it, the revision's parts after the ref alone. An edit and
// a forward are held to the revision, a tick and a file's change to that
// one or a later, never an older nor other bytes at the same, and a reply
// to the message.
func TestTheTokenOfASealedRow(t *testing.T) {
	parallel(t)
	den := denproto.Random(denproto.IDSize)
	c := &conn{j: &joined{denID: den}}
	row := denproto.Message{ID: "9", ChannelID: "5", AuthorID: "2", Revision: 3, Nonce: denproto.Random(denproto.NonceBytes),
		Sealed: denproto.Random(80), KeyID: "7"}
	u64 := func(n int) []byte { return binary.BigEndian.AppendUint64(nil, uint64(n)) }
	sum := func(parts ...[]byte) []byte {
		h := sha256.Sum256(slices.Concat(parts...))
		return h[:]
	}
	wantRef := sum([]byte("dens-dm-ref-v1"), den, u64(5), u64(2), u64(16), row.Nonce)
	wantRev := sum([]byte("dens-dm-shown-v1"), wantRef, u64(7), u64(3), u64(80), row.Sealed)
	ref, shown := c.shownOf(row)
	if !bytes.Equal(ref, wantRef) || !bytes.Equal(shown, slices.Concat(wantRef, u64(3), wantRev)) || len(shown) != 72 {
		t.Fatalf("ref %x and token %x, not %x, revision 3 and %x", ref, shown, wantRef, wantRev)
	}
	at, err := parseShown(shown)
	if err != nil {
		t.Fatal(err)
	}
	type verdict struct {
		moved bool
		err   error
	}
	var same, moved, not = verdict{}, verdict{moved: true}, verdict{err: ErrNotShown}
	for name, tc := range map[string]struct {
		change                    func(*denproto.Message)
		revision, later, anywhere verdict
	}{
		"the same row":       {func(*denproto.Message) {}, same, same, same},
		"another ID":         {func(m *denproto.Message) { m.ID = "10" }, same, same, same},
		"a later revision":   {func(m *denproto.Message) { m.Revision = 4 }, moved, same, same},
		"later, other bytes": {func(m *denproto.Message) { m.Revision, m.Sealed = 5, denproto.Random(90) }, moved, same, same},
		"an older revision":  {func(m *denproto.Message) { m.Revision = 2 }, not, not, same},
		"the first revision": {func(m *denproto.Message) { m.Revision, m.Sealed = 1, denproto.Random(80) }, not, not, same},
		"another key":        {func(m *denproto.Message) { m.KeyID = "8" }, not, not, same},
		"other bytes":        {func(m *denproto.Message) { m.Sealed = denproto.Random(80) }, not, not, same},
		"another author":     {func(m *denproto.Message) { m.AuthorID = "3" }, not, not, not},
		"another nonce":      {func(m *denproto.Message) { m.Nonce = denproto.Random(denproto.NonceBytes) }, not, not, not},
		"another channel":    {func(m *denproto.Message) { m.ChannelID = "6" }, not, not, not},
		// Another message is another whatever its revision: at a later one
		// the revision's own check would let it by.
		"another author, later":  {func(m *denproto.Message) { m.AuthorID, m.Revision = "3", 4 }, not, not, not},
		"another nonce, later":   {func(m *denproto.Message) { m.Nonce, m.Revision = denproto.Random(denproto.NonceBytes), 4 }, not, not, not},
		"another channel, later": {func(m *denproto.Message) { m.ChannelID, m.Revision = "6", 4 }, not, not, not},
		"in the clear":           {func(m *denproto.Message) { m.Sealed, m.KeyID, m.Text = nil, "", "hi" }, not, not, not},
	} {
		m := row
		tc.change(&m)
		for how, want := range map[heldTo]verdict{toRevision: tc.revision, notOlder: tc.later, toMessage: tc.anywhere} {
			if moved, err := c.stillShown(m, at, how); moved != want.moved || err != want.err {
				t.Errorf("%s, held as %d: moved %v, %v", name, how, moved, err)
			}
		}
	}
	other := &conn{j: &joined{denID: denproto.Random(denproto.IDSize)}}
	for _, how := range []heldTo{toRevision, notOlder, toMessage} {
		if _, err := other.stillShown(row, at, how); err != ErrNotShown {
			t.Errorf("another den's row, held as %d: %v", how, err)
		}
	}
	for _, short := range [][]byte{nil, ref, shown[:64], shown[:71], append(slices.Clone(shown), 0)} {
		if _, err := parseShown(short); err != errNoShown {
			t.Errorf("a token of %d bytes: %v", len(short), err)
		}
	}
	if ref, shown := c.shownOf(denproto.Message{ID: "9", ChannelID: "5", AuthorID: "2", Revision: 1, Text: "hi"}); ref != nil || shown != nil {
		t.Errorf("a channel's message has a token")
	}
}

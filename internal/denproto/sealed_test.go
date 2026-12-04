package denproto

import (
	"bytes"
	"encoding/json"
	"flag"
	"os"
	"reflect"
	"slices"
	"strings"
	"testing"
)

// The released forms of what a Dens seals in a DM and in notes, in
// testdata/sealed, whose README.txt says how each file was made:
// v1.17.0.json, what a v1.17.0 Dens sealed, which every later one reads,
// and reply-ref.json, what this one seals, which v1.17.0 reads.

var updateSealed = flag.Bool("update", false, "rewrite testdata/sealed/reply-ref.json, the messages this Dens seals for v1.17.0 to read")

// sealedPlace is a DM or the notes in v1.17.0.json: what a v1.17.0 den
// listed of it to bob, the DM's key, and how bob's v1.17.0 Dens read each
// message.
type sealedPlace struct {
	Channel Channel   `json:"channel"`
	KeyID   string    `json:"key_id"`
	Key     Bytes     `json:"key"`
	Listed  []Message `json:"listed"`
	Read    []struct {
		ID            string         `json:"id"`
		Text          string         `json:"text"`
		Attachments   []File         `json:"attachments"`
		Forwarded     bool           `json:"forwarded"`
		ForwardSource *ForwardSource `json:"forward_source"`
		Reply         *struct {
			AuthorID string `json:"author_id"`
			Text     string `json:"text"`
		} `json:"reply"`
		DMReactions []struct {
			MemberID string   `json:"member_id"`
			Revision int      `json:"revision"`
			Emoji    []string `json:"emoji"`
		} `json:"dm_reactions"`
	} `json:"read"`
}

type sealedFixture struct {
	DenID  Bytes       `json:"den_id"`
	Member string      `json:"member"`
	Seal   string      `json:"seal"`
	DM     sealedPlace `json:"dm"`
	Notes  sealedPlace `json:"notes"`
}

func readSealedFixture(t *testing.T) sealedFixture {
	t.Helper()
	b, err := os.ReadFile("testdata/sealed/v1.17.0.json")
	if err != nil {
		t.Fatal(err)
	}
	var fx sealedFixture
	if err := json.Unmarshal(b, &fx); err != nil {
		t.Fatal(err)
	}
	return fx
}

// What a v1.17.0 Dens sealed opens as it read it: a DM's and a note's
// messages, edited and ticked, a reply and what it quotes, a forward with
// its source and one without, a photo, and each member's reactions, which
// stay bound as ReactionsAD binds them. None says what it replies to: a
// reply's target came beside the seal.
func TestOpensWhatV1170Sealed(t *testing.T) {
	fx := readSealedFixture(t)
	seal, err := ParseSeal(fx.Seal)
	if err != nil {
		t.Fatal(err)
	}
	notesKey, err := NotesKey(seal, fx.DenID)
	if err != nil {
		t.Fatal(err)
	}
	var replies, plain, sourced, forwards, filed, edited, sets int
	for _, place := range []struct {
		name string
		sealedPlace
		key []byte
	}{{"the DM", fx.DM, fx.DM.Key}, {"the notes", fx.Notes, notesKey}} {
		if len(place.Listed) == 0 || len(place.Listed) != len(place.Read) {
			t.Fatalf("%s lists %d messages, read as %d", place.name, len(place.Listed), len(place.Read))
		}
		ch, _ := ParseID(place.Channel.ID)
		open := func(author, keyID string, nonce []byte, revision int, sealed []byte) DMPayload {
			t.Helper()
			who, _ := ParseID(author)
			key, _ := ParseID(keyID)
			ad := MessageAD{DenID: fx.DenID, Channel: ch, Author: who, Nonce: nonce, KeyID: key, Revision: revision}
			p, err := OpenDMMessage(place.key, ad, sealed)
			if err != nil {
				t.Fatalf("%s: a message of %s at revision %d: %v", place.name, author, revision, err)
			}
			raw, err := openWith(place.key, sealed, ad.bytes())
			if err != nil || bytes.Contains(raw, []byte("reply_ref")) || p.ReplyRef != nil {
				t.Fatalf("%s: v1.17.0 sealed what a message replies to: %s", place.name, raw)
			}
			return p
		}
		for i, m := range place.Listed {
			want := place.Read[i]
			if err := CheckMessage(m); err != nil || m.ID != want.ID || m.ChannelID != place.Channel.ID {
				t.Fatalf("%s: message %s as the den lists it: %v", place.name, m.ID, err)
			}
			p := open(m.AuthorID, m.KeyID, m.Nonce, m.Revision, m.Sealed)
			names := []string{}
			for _, f := range p.Files {
				names = append(names, f.Name)
			}
			read := []string{}
			for _, f := range want.Attachments {
				read = append(read, f.Name)
			}
			if p.Text != want.Text || p.Forwarded != want.Forwarded || !reflect.DeepEqual(p.ForwardSource, want.ForwardSource) || !slices.Equal(names, read) {
				t.Errorf("%s: message %s opens as %+v, and v1.17.0 read %+v", place.name, m.ID, p, want)
			}
			switch {
			case m.Reply != nil:
				replies++
				if m.ReplyTo == "" || want.Reply == nil {
					t.Fatalf("%s: message %s's reply: %+v", place.name, m.ID, m)
				}
				quoted := open(m.Reply.AuthorID, m.Reply.KeyID, m.Reply.Nonce, m.Reply.Revision, m.Reply.Sealed)
				if Excerpt(quoted.Text) != want.Reply.Text || m.Reply.AuthorID != want.Reply.AuthorID {
					t.Errorf("%s: message %s quotes %q, and v1.17.0 read %q", place.name, m.ID, quoted.Text, want.Reply.Text)
				}
			case !p.Forwarded:
				plain++
			}
			if p.Forwarded {
				forwards++
			}
			if p.ForwardSource != nil {
				sourced++
			}
			if len(p.Files) > 0 {
				filed++
			}
			if m.Revision > 1 {
				edited++
			}
			if len(m.DMReactions) != len(want.DMReactions) {
				t.Fatalf("%s: message %s has %d sets, and v1.17.0 read %d", place.name, m.ID, len(m.DMReactions), len(want.DMReactions))
			}
			for j, r := range m.DMReactions {
				sets++
				mid, _ := ParseID(m.ID)
				who, _ := ParseID(r.MemberID)
				key, _ := ParseID(r.KeyID)
				set, err := OpenReactions(place.key, ReactionsAD{DenID: fx.DenID, Channel: ch, Message: mid, Member: who, KeyID: key, Revision: r.Revision}, r.Sealed)
				if err != nil || !slices.Equal(set.Emoji, want.DMReactions[j].Emoji) || r.MemberID != want.DMReactions[j].MemberID {
					t.Errorf("%s: %s's reactions on message %s open as %v, and v1.17.0 read %v: %v", place.name, r.MemberID, m.ID, set.Emoji, want.DMReactions[j].Emoji, err)
				}
				// Bound to its message: it opens on no other.
				if _, err := OpenReactions(place.key, ReactionsAD{DenID: fx.DenID, Channel: ch, Message: mid + 1, Member: who, KeyID: key, Revision: r.Revision}, r.Sealed); err == nil {
					t.Errorf("%s: %s's reactions on message %s open on another", place.name, r.MemberID, m.ID)
				}
			}
		}
	}
	if replies < 2 || plain < 3 || sourced < 1 || forwards <= sourced || filed < 2 || edited < 1 || sets < 2 {
		t.Errorf("the capture holds %d replies, %d plain messages, %d forwards, %d with a source, %d with files, %d edited and %d sets of reactions",
			replies, plain, forwards, sourced, filed, edited, sets)
	}
}

// v1170Payload is DMPayload as v1.17.0 had it. That Dens reads a sealed
// message into it past the fields it doesn't know, checks it by rules
// CheckDMPayload still holds, and seals it again from it on an edit.
type v1170Payload struct {
	Text          string         `json:"text"`
	Files         []DMFile       `json:"files,omitempty"`
	Forwarded     bool           `json:"forwarded,omitempty"`
	ForwardSource *ForwardSource `json:"forward_source,omitempty"`
}

func (p v1170Payload) check() error {
	return CheckDMPayload(DMPayload{Text: p.Text, Files: p.Files, Forwarded: p.Forwarded, ForwardSource: p.ForwardSource})
}

// replyRefFixture is reply-ref.json: messages of one DM this Dens sealed,
// and what each seals.
type replyRefFixture struct {
	DenID    Bytes  `json:"den_id"`
	Channel  string `json:"channel"`
	KeyID    string `json:"key_id"`
	Key      Bytes  `json:"key"`
	Messages []struct {
		What     string    `json:"what"`
		Author   string    `json:"author"`
		Nonce    Bytes     `json:"nonce"`
		Revision int       `json:"revision"`
		Sealed   Bytes     `json:"sealed"`
		Payload  DMPayload `json:"payload"`
	} `json:"messages"`
}

func (fx replyRefFixture) ad(i int) MessageAD {
	ch, _ := ParseID(fx.Channel)
	key, _ := ParseID(fx.KeyID)
	who, _ := ParseID(fx.Messages[i].Author)
	return MessageAD{DenID: fx.DenID, Channel: ch, Author: who, Nonce: fx.Messages[i].Nonce, KeyID: key, Revision: fx.Messages[i].Revision}
}

// writeReplyRefFixture seals the messages of reply-ref.json anew.
func writeReplyRefFixture(t *testing.T, path string) {
	t.Helper()
	fx := replyRefFixture{DenID: Random(IDSize), Channel: "5", KeyID: "9", Key: Random(DMKeySize)}
	target := &ReplyRef{Author: "1", Nonce: Random(NonceBytes)}
	file := DMFile{ID: "11", Key: Random(32), Name: "map.png", Type: "image/png", Size: 1234, Width: 800, Height: 600,
		Thumb: &DMThumb{ID: "12", Width: 640, Height: 480}, Spoiler: true}
	for _, m := range []struct {
		what     string
		revision int
		payload  DMPayload
	}{
		{"a reply", 1, DMPayload{Text: "eight works <for me> & mine", ReplyRef: target}},
		{"a message that replies to nothing", 1, DMPayload{Text: "the plan:\n[ ] tent", ReplyRef: &ReplyRef{}}},
		{"a reply with a file, edited", 3, DMPayload{Text: "the map", Files: []DMFile{file}, ReplyRef: target}},
		{"a forward, which replies to nothing", 1, DMPayload{Text: "the trailhead is past the bridge", Forwarded: true,
			ForwardSource: &ForwardSource{DenID: Random(IDSize), ChannelID: "1", MessageID: "3"}, ReplyRef: &ReplyRef{}}},
	} {
		i := len(fx.Messages)
		fx.Messages = append(fx.Messages, struct {
			What     string    `json:"what"`
			Author   string    `json:"author"`
			Nonce    Bytes     `json:"nonce"`
			Revision int       `json:"revision"`
			Sealed   Bytes     `json:"sealed"`
			Payload  DMPayload `json:"payload"`
		}{What: m.what, Author: "2", Nonce: Random(NonceBytes), Revision: m.revision, Payload: m.payload})
		sealed, err := SealDMMessage(fx.Key, fx.ad(i), m.payload)
		if err != nil {
			t.Fatal(err)
		}
		fx.Messages[i].Sealed = sealed
	}
	b, err := json.MarshalIndent(fx, "", "  ")
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, append(b, '\n'), 0o644); err != nil {
		t.Fatal(err)
	}
}

// What this Dens seals, with what a message replies to inside, a v1.17.0
// Dens reads as it reads its own: it passes the field over. Its edit of
// one seals it again without the field, so the message then reads as one
// an older Dens sent, whose target the den names.
func TestV1170ReadsAReplysTarget(t *testing.T) {
	const path = "testdata/sealed/reply-ref.json"
	if *updateSealed {
		writeReplyRefFixture(t, path)
	}
	b, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	var fx replyRefFixture
	if err := json.Unmarshal(b, &fx); err != nil {
		t.Fatal(err)
	}
	var named, none int
	for i, m := range fx.Messages {
		ad := fx.ad(i)
		got, err := OpenDMMessage(fx.Key, ad, m.Sealed)
		if err != nil || !reflect.DeepEqual(got, m.Payload) || got.ReplyRef == nil {
			t.Fatalf("%s opens as %+v: %v", m.What, got, err)
		}
		if got.ReplyRef.None() {
			none++
		} else {
			named++
		}
		raw, err := openWith(fx.Key, m.Sealed, ad.bytes())
		if err != nil || !bytes.Contains(raw, []byte(`"reply_ref":{`)) {
			t.Fatalf("%s seals %s: %v", m.What, raw, err)
		}
		var old v1170Payload
		if err := json.Unmarshal(raw, &old); err != nil {
			t.Fatalf("v1.17.0 reads %s: %v", m.What, err)
		}
		if err := old.check(); err != nil {
			t.Fatalf("v1.17.0 checks %s: %v", m.What, err)
		}
		if old.Text != got.Text || !reflect.DeepEqual(old.Files, got.Files) || old.Forwarded != got.Forwarded || !reflect.DeepEqual(old.ForwardSource, got.ForwardSource) {
			t.Errorf("v1.17.0 reads %s as %+v", m.What, old)
		}

		// Its edit, as SealDMMessage wrote one then.
		var buf bytes.Buffer
		enc := json.NewEncoder(&buf)
		enc.SetEscapeHTML(false)
		if err := enc.Encode(old); err != nil {
			t.Fatal(err)
		}
		ad.Revision++
		again, err := sealWith(fx.Key, buf.Bytes(), ad.bytes())
		if err != nil {
			t.Fatal(err)
		}
		edited, err := OpenDMMessage(fx.Key, ad, again)
		if err != nil || edited.ReplyRef != nil || edited.Text != got.Text || len(edited.Files) != len(got.Files) {
			t.Errorf("%s, edited by v1.17.0, opens as %+v: %v", m.What, edited, err)
		}
	}
	if named < 2 || none < 2 {
		t.Errorf("the capture holds %d messages that name what they reply to, and %d that reply to nothing", named, none)
	}
}

// A message's seal says what it replies to by an author and a nonce, or
// that it replies to nothing, or, from an older Dens, nothing of it; one
// that names half a message, or what no message has, doesn't open.
func TestAReplysTargetInTheSeal(t *testing.T) {
	key := Random(DMKeySize)
	ad := MessageAD{DenID: testDen, Channel: 5, Author: 2, Nonce: Random(NonceBytes), KeyID: 1, Revision: 1}
	nonce := Random(NonceBytes)
	for name, tc := range map[string]struct {
		ref  *ReplyRef
		want string
	}{
		"a reply":                    {&ReplyRef{Author: "1", Nonce: nonce}, `"reply_ref":{"author":"1","nonce":"` + nonce.String() + `"}`},
		"a reply to nothing":         {&ReplyRef{}, `"reply_ref":{}`},
		"an older Dens's":            {nil, ""},
		"an author without a nonce":  {&ReplyRef{Author: "1"}, "refused"},
		"a nonce without an author":  {&ReplyRef{Nonce: nonce}, "refused"},
		"a short nonce":              {&ReplyRef{Author: "1", Nonce: nonce[:8]}, "refused"},
		"a long nonce":               {&ReplyRef{Author: "1", Nonce: append(Random(1), nonce...)}, "refused"},
		"an author that's no member": {&ReplyRef{Author: "alice", Nonce: nonce}, "refused"},
		"member zero":                {&ReplyRef{Author: "0", Nonce: nonce}, "refused"},
	} {
		sealed, err := SealDMMessage(key, ad, DMPayload{Text: "hi", ReplyRef: tc.ref})
		if err != nil {
			t.Fatal(err)
		}
		got, err := OpenDMMessage(key, ad, sealed)
		if tc.want == "refused" {
			if err == nil {
				t.Errorf("%s opened: %+v", name, got.ReplyRef)
			}
			continue
		}
		raw, _ := openWith(key, sealed, ad.bytes())
		if err != nil || !reflect.DeepEqual(got.ReplyRef, tc.ref) || !strings.Contains(string(raw), tc.want) ||
			tc.ref == nil && strings.Contains(string(raw), "reply_ref") {
			t.Errorf("%s seals %s and opens as %+v: %v", name, raw, got.ReplyRef, err)
		}
		if tc.ref.None() != (name == "a reply to nothing") {
			t.Errorf("%s: None is %v", name, tc.ref.None())
		}
	}
}

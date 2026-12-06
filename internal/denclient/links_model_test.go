package denclient

import (
	"encoding/binary"
	"fmt"
	"hash/fnv"
	"strings"

	"github.com/Data-Corruption/dens.chat/internal/denproto"
)

// The model of docs/dev/design/states.md: what each of a member's installs
// keeps of the link and what each den keeps of the member, as plain values;
// each move as a function on them; and a search that plays the moves in
// every order to a depth, checking the page's sentences after each.
//
// A pass decides by the client's own functions: decideLink, decisionMode,
// maySign, what linkStep makes of a decision (settles, signedBy, withKey,
// repeats) and what it remembers (decided, landed), a first key's floor and
// Reset link's count. The model copies the client only where it reads,
// seals and sends, and the den throughout. Seals, identities, keys and
// copies are numbers: an identity is the seal that makes it, and a copy
// opens under the seal it was sealed with, at the revision it was sealed
// for.

const (
	mDevs = 4 // three of the member's installs, and the lost device
	mDens = 3
	mLost = 3 // the lost device, which whoever holds it moves
	mKeys = 24
)

// Where an install stands at a den, as far as it knows.
const (
	jNone int8 = iota // never in, or forgotten
	jIn               // signed in
	jOut              // signed out, which it has heard
	jGone             // out for good: the member left or was removed
)

// What a switch, an answer or a box says.
const (
	mUnset int8 = iota
	mOn
	mOff
)

// mRow is a member's row at a den. The proof is its key and the identity
// that signed it; the copy is the seal it's under, the revision it's
// sealed for and the count it holds.
type mRow struct {
	rev       int16
	linked    bool
	count     int64
	key       int8
	by        int8
	copySeal  int8
	copyRev   int16
	copyCount int64
}

// mKept is linkKept, small enough to hash.
type mKept struct {
	answer                      int8
	rev                         int16
	oweOff, startOver, oweReset bool
}

func (k mKept) kept() linkKept {
	out := linkKept{OweOff: k.oweOff, Revision: int64(k.rev), StartOver: k.startOver, OweReset: k.oweReset}
	switch k.answer {
	case mOn:
		out.Answer = answerOn
	case mOff:
		out.Answer = answerOff
	}
	return out
}

func keptOf(k linkKept) mKept {
	out := mKept{rev: int16(k.Revision), oweOff: k.OweOff, startOver: k.StartOver, oweReset: k.OweReset}
	switch k.Answer {
	case answerOn:
		out.answer = mOn
	case answerOff:
		out.answer = mOff
	}
	return out
}

// mJoin is what an install keeps of a den, and what its connection there
// holds.
type mJoin struct {
	state int8
	seal  int8 // the den's seal here, 0 with none
	kept  mKept
	up    bool
	// The connection's, gone with it: whether the row was read in it; the
	// row as last read, its switch, proof's key and clear count; the count
	// of the copy that opened; and the write it made last.
	read      bool
	seenOn    bool
	seenKey   int8
	seenCount int64
	opened    int64
	wrote     linkWriteKind
	wroteKey  int8
	wroteBy   int8
	// For the sentences: the seal held here when Start over everywhere
	// flagged the den, the row's revision as Reset link was last pressed,
	// and the writes a pass made in this connection.
	flagged  int8
	resetRev int16
	writes   int8
	// For the rules tried: a den signed in to again where no copy has opened
	// since, and the seal held here before a sign-in by a recovery code.
	again bool
	prior int8
}

// What an install is in the middle of.
const (
	pNone int8 = iota
	pReset
	pFinish
)

// mProc is a move an install is partway through: Reset link, with the
// dens still to write and those missed, or a start over, with its seal
// and whether Start over everywhere waited there.
type mProc struct {
	kind         int8
	den          int8
	step         int8
	live, missed uint8
	seal         int8
	flagged      bool
}

// mDev is an install: its answer, its link key and count, the seal it
// starts new dens with and finishes a waiting one with, and each den.
type mDev struct {
	answer int8
	key    int8
	count  int64
	seal   int8
	dens   [mDens]mJoin
	proc   mProc
	// For the sentences: the key its last Reset link made, and whether that
	// press ran whole.
	resetKey int8
	whole    bool
	// For a rule tried: the seals a start over replaced, as bits.
	dead uint16
}

// mDen is what a den keeps of the member: whether they're in it, the seal
// its check names, the identity they publish, the devices signed in, and
// their row. The rest is what a den does alone: a row kept to replay,
// writes taken and held back, link_taken answered, and keys of its own
// given the member.
type mDen struct {
	member   bool
	seal     int8
	identity int8
	in       [mDevs]bool
	row      mRow
	old      mRow
	hold     int8 // 1 holds offs back, 2 every write
	taken    bool
	forged   bool
}

// mKey is a link key: its public half as an order, whether whoever holds
// the lost device has its seed, and whether Reset link made another in its
// place.
type mKey struct {
	rank    int16
	known   bool
	retired bool
}

type mState struct {
	devs  [mDevs]mDev
	dens  [mDens]mDen
	keys  [mKeys]mKey
	nkey  int8
	nseal int8
	// bent is set once a den moved alone or the holder moved: what holds
	// of honest dens is checked only before.
	bent bool
	// pressed is the install that pressed Start over everywhere, and one
	// more.
	pressed int8
}

// Ranks a key's public half takes: the member's, in the order made, and
// the holder's, above or below them all.
const (
	rankBelow  int16 = 0x1000
	rankMember int16 = 0x4000
	rankAbove  int16 = 0x7000
)

func (s *mState) newKey(rank int16, known bool) int8 {
	s.nkey++
	if int(s.nkey) >= mKeys {
		panic("the model ran out of keys")
	}
	s.keys[s.nkey] = mKey{rank: rank + int16(s.nkey), known: known}
	return s.nkey
}

func (s *mState) newSeal() int8 {
	s.nseal++
	return s.nseal
}

// pub is a key's public half, nil with none.
func (s *mState) pub(k int8) []byte {
	if k == 0 {
		return nil
	}
	r := s.keys[k].rank
	return []byte{byte(r >> 8), byte(r)}
}

func (s *mState) link(r mRow) denproto.Link {
	l := denproto.Link{Revision: int64(r.rev), Linked: r.linked, Count: r.count}
	if r.key != 0 {
		l.Proof = &denproto.LinkProof{Key: s.pub(r.key)}
	}
	return l
}

// outranks reports whether an install's key outranks another's, by the
// protocol's order.
func (s *mState) outranks(count int64, key int8, than int64, thanKey int8) bool {
	return denproto.LinkOutranks(count, s.pub(key), than, s.pub(thanKey))
}

// holds reports whether whoever holds the lost device has a seal.
func (s *mState) holds(seal int8) bool {
	if seal == 0 {
		return false
	}
	l := &s.devs[mLost]
	if l.seal == seal {
		return true
	}
	for x := range l.dens {
		if l.dens[x].seal == seal {
			return true
		}
	}
	return false
}

// opens reports whether a row's copy opens under a seal.
func (r mRow) opens(seal int8) bool {
	return seal != 0 && r.linked && r.key != 0 && r.copySeal == seal && r.copyRev == r.rev &&
		r.copyCount >= 1 && r.copyCount <= denproto.MaxLinkCount
}

// learn gives whoever holds the lost device each key they can read: one
// whose copy opens under a seal they hold, at a den they're signed in to.
func (s *mState) learn() {
	for x := range s.dens {
		den := &s.dens[x]
		if den.in[mLost] && den.row.key != 0 && s.holds(den.row.copySeal) && den.row.opens(den.row.copySeal) {
			s.keys[den.row.key].known = true
		}
	}
}

// mRules is what the model plays by: the client's own decisions, and where
// a test takes a fix out or tries a rule, something in their place.
type mRules struct {
	decide  func(linkFacts) linkDecision
	mode    func(linkMode, linkKept) linkMode
	decided func(k linkKept, d linkDecision, row denproto.Link, mode linkMode, settled bool) linkKept
	landed  func(k linkKept, d linkDecision, row denproto.Link) linkKept
	// reset is the count Reset link's key takes, and false where it makes
	// none; next is the count a first key takes after a floor.
	reset func(key []byte, count int64, seen []linkSeen) (int64, bool)
	next  func(int64) int64
	// noOweReset has Reset link owe nothing to the dens it missed.
	noOweReset bool
	// flagFirst has a start over clear the waiting flag before the new
	// seal is kept.
	flagFirst bool
	// Rules tried against the model, none of them the client's. forget: an
	// install signed out of a den forgets its link key. takeAgain: an
	// install that signs in to a den again takes that den's key whatever
	// the counts, and keeps it at a count above both, or with noBump at the
	// den's count. waitAgain: until a copy opens there, it writes no key of
	// its own there. retire: an install handed a new seal at a den, in place
	// of one it held, opens and signs nothing with the old one at its other
	// dens, each of which owes a reset.
	forget, takeAgain, noBump, waitAgain, retire bool
}

// theRules are the client's.
func theRules() *mRules {
	return &mRules{
		decide:  decideLink,
		mode:    decisionMode,
		decided: linkKept.decided,
		landed:  func(k linkKept, d linkDecision, row denproto.Link) linkKept { return k.landed(row, d.write) },
		reset: func(key []byte, count int64, seen []linkSeen) (int64, bool) {
			return resetCount(key, count, seen), true
		},
		next: denproto.NextLinkCount,
	}
}

// mStep is one decision on a den's row, for the sentences: who decided and
// how, the facts, the decision as made and as written, and what the device
// remembered before and after.
type mStep struct {
	d, x          int
	mode          linkMode
	facts         linkFacts
	seal          int8
	published     bool
	first, last   linkDecision
	took, made    bool
	skipped       bool
	sent, landed  bool
	before, after mKept
	keyWas, key   int8
}

// mReset is a press of Reset link, for the sentences: whether it made a
// key, and whether that key outranks the one the install held, or a copy
// it opened did.
type mReset struct {
	d      int
	made   bool
	newest bool
}

// mRun plays moves on a state by a set of rules, noting each decision and
// each reset.
type mRun struct {
	r      *mRules
	steps  []mStep
	resets []mReset
}

// hear is an install learning a den signed it out, on a live socket or as
// it connects, or that the member is out of the den for good.
func (m *mRun) hear(s *mState, d, x int, gone bool) {
	if d == mLost {
		return
	}
	j := &s.devs[d].dens[x]
	j.state = jOut
	if gone {
		j.state = jGone
	}
	m.drop(j)
	j.up = false
	if m.r.forget && !gone {
		s.devs[d].key, s.devs[d].count = 0, 0
	}
}

// drop ends a connection.
func (m *mRun) drop(j *mJoin) {
	j.read, j.seenOn, j.seenKey, j.seenCount, j.opened = false, false, 0, 0, 0
	j.wrote, j.wroteKey, j.wroteBy, j.writes = writeNothing, 0, 0, 0
}

// signOut is a den signing a device out. A connected one hears at once.
func (m *mRun) signOut(s *mState, x, d int) {
	s.dens[x].in[d] = false
	if d != mLost && s.devs[d].dens[x].state == jIn && s.devs[d].dens[x].up {
		m.hear(s, d, x, false)
	}
}

// depart is the member leaving a den, by any session: the row goes, and
// every socket closes with the reason.
func (m *mRun) depart(s *mState, x int) {
	den := &s.dens[x]
	den.member, den.row, den.old = false, mRow{}, mRow{}
	for d := range den.in {
		den.in[d] = false
		if d != mLost && s.devs[d].dens[x].state == jIn && s.devs[d].dens[x].up {
			m.hear(s, d, x, true)
		}
	}
}

// put is a den taking a write over the row's revision: off, the count
// alone, or a key with its proof and copy, which must check against the
// identity the member publishes. It reports whether the den answered that
// it landed.
func (m *mRun) put(s *mState, x int, w mRow) bool {
	den := &s.dens[x]
	if w.key != 0 && (den.identity == 0 || den.identity != w.by || den.taken) {
		return false
	}
	if den.hold == 2 || (den.hold == 1 && !w.linked) {
		return true
	}
	w.rev = den.row.rev + 1
	if w.key != 0 {
		w.copyRev = w.rev
	}
	// The row kept to replay is the last it held, not one it dropped.
	if den.row != (mRow{}) {
		den.old = den.row
	}
	den.row = w
	return true
}

// seen is what an install's connected dens showed, for a first key's floor
// and Reset link's count.
func (s *mState) seen(d int, only uint8) []linkSeen {
	var out []linkSeen
	for x := range s.devs[d].dens {
		j := &s.devs[d].dens[x]
		if j.state != jIn || !j.up || only&(1<<x) == 0 {
			continue
		}
		row := denproto.Link{Linked: j.seenOn, Count: j.seenCount}
		if j.seenKey != 0 {
			row.Proof = &denproto.LinkProof{Key: s.pub(j.seenKey)}
		}
		out = append(out, linkSeen{read: j.read, row: row, opened: j.opened})
	}
	return out
}

const allDens = uint8(1<<mDens - 1)

// look is readLink: the den's row as this device makes it out, noted for
// its connection.
func (m *mRun) look(s *mState, d, x int, mode linkMode) (linkFacts, bool) {
	dev, j, den := &s.devs[d], &s.devs[d].dens[x], &s.dens[x]
	row, kept := den.row, j.kept.kept()
	f := linkFacts{mode: mode, row: s.link(row), kept: kept, sealed: kept.maySign(j.seal != 0), answer: dev.answer == mOn}
	if m.r.retire && dev.dead&(1<<j.seal) != 0 {
		f.sealed = false
	}
	published := j.seal != 0 && den.identity == j.seal
	if f.sealed && row.linked && row.key != 0 {
		if row.opens(j.seal) {
			f.opened, f.openKey, f.openCount = true, s.pub(row.key), row.copyCount
		}
		f.verifies = row.by == j.seal
	}
	j.read, j.seenOn, j.seenKey, j.seenCount, j.opened = true, row.linked, row.key, row.count, 0
	if classifyLink(f) == rowOn {
		j.opened = f.openCount
	}
	return f, published
}

// step is writeLink with linkStep: the identity published, the row read,
// decided and written. It reports whether it ran, and whether a write it
// sent was refused.
func (m *mRun) step(s *mState, d, x int, mode linkMode) (ran, refused bool) {
	dev, j, den := &s.devs[d], &s.devs[d].dens[x], &s.dens[x]
	if dev.answer == mUnset || j.state != jIn || !j.up {
		return false, false
	}
	// A device publishes the identity its seal makes where the den holds
	// another, or none.
	if j.seal != 0 && den.identity != j.seal && !den.forged {
		den.identity = j.seal
	}
	f, published := m.look(s, d, x, mode)
	st := mStep{d: d, x: x, mode: mode, seal: j.seal, published: published, before: j.kept, keyWas: dev.key}
	row := den.row
	owed := mode == modePass && f.kept.OweReset
	f.mode = m.r.mode(mode, f.kept)
	if m.r.takeAgain && j.again && f.opened && classifyLink(f) == rowOn {
		// The rule tried: the den's key whatever the counts, kept at a
		// count above both.
		count := f.openCount
		if dev.key != 0 && s.outranks(dev.count, dev.key, count, row.key) {
			count = dev.count
		}
		switch {
		case m.r.noBump:
			dev.key, dev.count, st.took = row.key, f.openCount, true
		case dev.key != row.key || dev.count != f.openCount:
			dev.key, dev.count, st.took = row.key, denproto.NextLinkCount(count), true
		}
	}
	if f.opened {
		j.again = false
	}
	f.key, f.count = s.pub(dev.key), dev.count
	st.facts = f
	dec := m.r.decide(f)
	st.first = dec
	settled := dec.settles(mode)
	if dec.take {
		dev.key, dev.count, st.took = row.key, f.openCount, true
	}
	dec = dec.signedBy(published, f.mode)
	if m.r.waitAgain && j.again && dec.write == writeOwn && mode == modePass {
		dec.write = writeNothing
	}
	if dec.write == writeOwn && dev.key == 0 {
		if floor, read := firstKeyFloor(s.seen(d, allDens)); read {
			dev.key, dev.count, st.made = s.newKey(rankMember, false), m.r.next(floor), true
		} else {
			dec.write = writeNothing
		}
	}
	dec = dec.withKey(dev.key != 0, dev.count, owed, f.row)
	st.last = dec
	var w mRow
	what := linkWritten{gen: 1}
	switch dec.write {
	case writeCount:
		w, what.linked = mRow{linked: true, count: dev.count}, true
	case writeOwn:
		w = mRow{linked: true, count: dev.count, key: dev.key, by: j.seal, copySeal: j.seal, copyCount: dev.count}
		what.linked, what.key, what.identity = true, string(s.pub(dev.key)), string([]byte{byte(j.seal)})
	}
	kept := m.r.decided(f.kept, dec, f.row, mode, settled)
	var last linkWritten
	if j.wrote != writeNothing {
		last = linkWritten{gen: 1, linked: j.wrote != writeOff}
		if j.wrote == writeOwn {
			last.key, last.identity = string(s.pub(j.wroteKey)), string([]byte{byte(j.wroteBy)})
		}
	}
	st.skipped = what.repeats(mode, dec.write, last)
	if dec.write != writeNothing && !st.skipped {
		st.sent = true
		st.landed = m.put(s, x, w)
		// Taken or refused, it is the connection's write.
		j.wrote, j.wroteKey, j.wroteBy = dec.write, w.key, w.by
		if mode == modePass {
			j.writes++
		}
		if st.landed {
			kept = m.r.landed(kept, dec, f.row)
		}
	}
	j.kept = keptOf(kept)
	st.after, st.key = j.kept, dev.key
	m.steps = append(m.steps, st)
	return true, st.sent && !st.landed
}

// resetBegin is Reset link as far as its key kept: each connected den's
// row read, the dens away that a pass would write noted as missed, and a
// new key made.
func (m *mRun) resetBegin(s *mState, d int) bool {
	dev := &s.devs[d]
	if dev.answer == mUnset || dev.proc.kind != pNone {
		return false
	}
	var live, missed uint8
	for x := range dev.dens {
		j := &dev.dens[x]
		j.resetRev = s.dens[x].row.rev
		switch {
		case j.state == jIn && j.up:
			m.look(s, d, x, modeReset)
			live |= 1 << x
		case j.state == jIn && !j.kept.kept().keptApart(dev.answer == mOn):
			missed |= 1 << x
		}
	}
	count, ok := m.r.reset(s.pub(dev.key), dev.count, s.seen(d, live))
	dev.resetKey, dev.whole = 0, false
	if !ok {
		m.resets = append(m.resets, mReset{d: d})
		return true
	}
	was, wasCount := dev.key, dev.count
	s.keys[was].retired = was != 0
	dev.key, dev.count = s.newKey(rankMember, false), count
	note := mReset{d: d, made: true, newest: was == 0 || s.outranks(count, dev.key, wasCount, was)}
	for x := range dev.dens {
		if j := &dev.dens[x]; live&(1<<x) != 0 && j.opened > 0 && s.outranks(j.opened, j.seenKey, wasCount, was) {
			note.newest = true
		}
	}
	m.resets = append(m.resets, note)
	dev.resetKey = dev.key
	dev.proc = mProc{kind: pReset, live: live, missed: missed}
	return true
}

// resetStep is Reset link's write at its next den or, with none left, what
// it owes the dens it missed, kept.
func (m *mRun) resetStep(s *mState, d int) bool {
	dev := &s.devs[d]
	p := &dev.proc
	if p.kind != pReset {
		return false
	}
	for x := range dev.dens {
		if p.live&(1<<x) == 0 {
			continue
		}
		p.live &^= 1 << x
		if ran, refused := m.step(s, d, x, modeReset); !ran || refused {
			p.missed |= 1 << x
		}
		return true
	}
	for x := range dev.dens {
		if p.missed&(1<<x) != 0 && !m.r.noOweReset {
			dev.dens[x].kept.oweReset = true
		}
	}
	dev.proc, dev.whole = mProc{}, true
	return true
}

func (m *mRun) reset(s *mState, d int) bool {
	if !m.resetBegin(s, d) {
		return false
	}
	for m.resetStep(s, d) {
	}
	return true
}

// startOverDen is a den starting the member over from a session, on their
// password: its check names the new seal, their identity goes, the row's
// proof and copy go at its next revision, and every other device is
// signed out.
func (m *mRun) startOverDen(s *mState, d, x int, seal int8) bool {
	den := &s.dens[x]
	j := &s.devs[d].dens[x]
	if j.state != jIn || !j.up || !den.in[d] {
		return false
	}
	den.seal = seal
	if !den.forged {
		den.identity = 0
	}
	if den.row.key != 0 {
		den.old = den.row
		den.row.rev++
		den.row.key, den.row.by, den.row.copySeal, den.row.copyRev, den.row.copyCount = 0, 0, 0, 0, 0
	}
	for e := range den.in {
		if e != d && den.in[e] {
			m.signOut(s, x, e)
		}
	}
	return true
}

// keepSeal is a den's new seal kept on the device.
func (m *mRun) keepSeal(s *mState, d, x int, seal int8) {
	s.devs[d].dens[x].seal = seal
	if s.devs[d].seal == 0 {
		s.devs[d].seal = seal
	}
}

// retire is the rule tried: a seal another took the place of at a den is
// one a lost device may hold, at every den.
func (m *mRun) retire(s *mState, d, x int, was, now int8) {
	if !m.r.retire || was == 0 || was == now {
		return
	}
	dev := &s.devs[d]
	dev.dead |= 1 << was
	for y := range dev.dens {
		if o := &dev.dens[y]; y != x && o.state == jIn && o.seal == was {
			o.kept.oweReset = true
		}
	}
}

// startOver is a start over at a den, whole: the den's answer, the seal
// kept, and the waiting flag cleared. It reports whether the den started
// over, and whether Start over everywhere waited there.
func (m *mRun) startOver(s *mState, d, x int, seal int8) (done, finished bool) {
	if !m.startOverDen(s, d, x, seal) {
		return false, false
	}
	j := &s.devs[d].dens[x]
	finished = j.kept.startOver
	m.keepSeal(s, d, x, seal)
	j.kept.startOver = false
	return true, finished
}

// waits reports whether Start over everywhere waits at a den the install
// is still in.
func (s *mState) waits(d int) bool {
	for x := range s.devs[d].dens {
		if j := &s.devs[d].dens[x]; j.state == jIn && j.kept.startOver {
			return true
		}
	}
	return false
}

// afterStartOver resets the link once no den waits.
func (m *mRun) afterStartOver(s *mState, d int) {
	if s.devs[d].answer != mUnset && !s.waits(d) {
		m.reset(s, d)
	}
}

// everywhere is Start over everywhere: one new seal, each connected den
// with a password started over with it, the rest flagged from the first
// done on, and then Reset link; cut, it stops after its first den.
func (m *mRun) everywhere(s *mState, d int, passwords uint8, cut bool) bool {
	dev := &s.devs[d]
	if dev.proc.kind != pNone {
		return false
	}
	seal := s.nseal + 1
	done := 0
	for x := range dev.dens {
		j := &dev.dens[x]
		if j.state != jIn || !j.up || passwords&(1<<x) == 0 {
			continue
		}
		if ok, _ := m.startOver(s, d, x, seal); !ok {
			continue
		}
		done++
		if done == 1 {
			s.nseal, dev.seal = seal, seal
			for y := range dev.dens {
				if o := &dev.dens[y]; y != x && o.state == jIn {
					o.kept.startOver = true
					o.flagged = o.seal
				}
			}
			if cut {
				break
			}
		}
	}
	if done == 0 {
		return false
	}
	s.pressed = int8(d) + 1
	if !cut && dev.answer != mUnset {
		m.reset(s, d)
	}
	return true
}

// Which key whoever holds the lost device writes.
const (
	hAbove int8 = iota // a new one, its public half above every other
	hBelow             // a new one, below
	hOwn               // the one the lost device held
	hShown             // the one the row shows, where they have it
	hCount             // none: the count alone, which takes a session and no seal
)

// hLast is the circle's last count, where the others are steps on from the
// row's.
const hLast = int64(-1)

const mHalf = int64(denproto.MaxLinkCount / 2)

func wrap(count int64) int64 {
	return ((count-1)%denproto.MaxLinkCount+denproto.MaxLinkCount)%denproto.MaxLinkCount + 1
}

// The moves.
type mOp int8

const (
	opPass mOp = iota
	opOnline
	opOffline
	opRestart
	opAnswer
	opJoin
	opApprove
	opRecover
	opTypeSeal
	opSwitch
	opReset
	opResetBegin
	opResetStep
	opStartOver
	opEverywhere
	opEverywhereCut
	opFinish
	opFinishBegin
	opFinishStep
	opSignOut
	opLeave
	opDenDrop
	opDenReplay
	opDenOldCopy
	opDenOff
	opDenHold
	opDenCount
	opDenTaken
	opDenSignOut
	opDenNewKeys
	opHolderWrite
	opHolderOff
	opHolderLeave
	opHolderSignOut
)

// mMove is a move: the install and the den it's made on, and what it
// takes, a device, a switch, a box or the dens given a password in a, and
// a count in n.
type mMove struct {
	op   mOp
	d, x int8
	a    int8
	n    int64
}

var (
	devNames = [mDevs]string{"A", "B", "C", "the lost device"}
	denNames = [mDens]string{"X", "Y", "Z"}
	onOff    = [3]string{"", "on", "off"}
)

func (mv mMove) String() string {
	d, x := devNames[mv.d], denNames[mv.x]
	switch mv.op {
	case opPass:
		return fmt.Sprintf("%s's pass at %s", d, x)
	case opOnline:
		return fmt.Sprintf("%s connects to %s", d, x)
	case opOffline:
		return fmt.Sprintf("%s loses %s", d, x)
	case opRestart:
		return fmt.Sprintf("%s's service stops and starts", d)
	case opAnswer:
		return fmt.Sprintf("%s answers %s", d, onOff[mv.a])
	case opJoin:
		return fmt.Sprintf("%s joins %s%s", d, x, [3]string{"", ", its box ticked", ", its box unticked"}[mv.a])
	case opApprove:
		return fmt.Sprintf("%s signs in to %s, approved by %s", d, x, devNames[mv.a])
	case opRecover:
		return fmt.Sprintf("%s signs in to %s by a recovery code", d, x)
	case opTypeSeal:
		return fmt.Sprintf("%s has %s's seal typed", d, x)
	case opSwitch:
		return fmt.Sprintf("%s's switch for %s %s", d, x, onOff[mv.a])
	case opReset:
		return fmt.Sprintf("%s: Reset link", d)
	case opResetBegin:
		return fmt.Sprintf("%s: Reset link, as far as its key kept", d)
	case opResetStep:
		return fmt.Sprintf("%s: Reset link's next step", d)
	case opStartOver:
		return fmt.Sprintf("%s: Start over at %s", d, x)
	case opEverywhere, opEverywhereCut:
		var dens []string
		for i := range denNames {
			if mv.a&(1<<i) != 0 {
				dens = append(dens, denNames[i])
			}
		}
		cut := ""
		if mv.op == opEverywhereCut {
			cut = ", stopped after its first den"
		}
		return fmt.Sprintf("%s: Start over everywhere, passwords for %s%s", d, strings.Join(dens, " and "), cut)
	case opFinish:
		return fmt.Sprintf("%s finishes %s", d, x)
	case opFinishBegin:
		return fmt.Sprintf("%s finishes %s, as far as the den's answer", d, x)
	case opFinishStep:
		return fmt.Sprintf("%s: the finish's next step", d)
	case opSignOut:
		return fmt.Sprintf("%s signs %s out of %s", d, devNames[mv.a], x)
	case opLeave:
		return fmt.Sprintf("%s leaves %s", d, x)
	case opDenDrop:
		return fmt.Sprintf("%s drops the row", x)
	case opDenReplay:
		return fmt.Sprintf("%s replays the row before", x)
	case opDenOldCopy:
		return fmt.Sprintf("%s serves the row %d revisions on", x, max(1, mv.n))
	case opDenOff:
		return fmt.Sprintf("%s serves an off row at revision %d", x, mv.n)
	case opDenHold:
		return fmt.Sprintf("%s holds %s back", x, [3]string{"", "offs", "writes"}[mv.a])
	case opDenCount:
		return fmt.Sprintf("%s sets the clear count to %d", x, mv.n)
	case opDenTaken:
		return fmt.Sprintf("%s answers link_taken", x)
	case opDenSignOut:
		return fmt.Sprintf("%s signs %s out", x, devNames[mv.a])
	case opDenNewKeys:
		return fmt.Sprintf("%s gives the member keys of its own", x)
	case opHolderWrite:
		at := fmt.Sprintf("%d on", mv.n)
		if mv.n == hLast {
			at = "at the last count"
		}
		return fmt.Sprintf("the holder writes %s at %s, %s", [5]string{"a key above", "a key below", "the lost device's key", "the key the row shows", "the count alone"}[mv.a], x, at)
	case opHolderOff:
		return fmt.Sprintf("the holder turns %s off", x)
	case opHolderLeave:
		return fmt.Sprintf("the holder leaves %s", x)
	case opHolderSignOut:
		return fmt.Sprintf("the holder signs %s out of %s", devNames[mv.a], x)
	}
	return "?"
}

func trace(moves []mMove) string {
	var b strings.Builder
	for i, mv := range moves {
		fmt.Fprintf(&b, "\n  %2d. %s", i+1, mv)
	}
	return b.String()
}

// apply plays a move, and reports false where it can't be made.
func (m *mRun) apply(s *mState, mv mMove) bool {
	d, x := int(mv.d), int(mv.x)
	dev, den := &s.devs[d], &s.dens[x]
	j := &dev.dens[x]
	in := j.state == jIn && j.up
	switch mv.op {
	case opPass:
		if ran, _ := m.step(s, d, x, modePass); !ran {
			return false
		}

	case opOnline:
		if j.state != jIn || j.up {
			return false
		}
		if !den.in[d] {
			// A device that was away isn't told why.
			m.hear(s, d, x, false)
			return true
		}
		j.up = true

	case opOffline:
		if !in {
			return false
		}
		m.drop(j)
		j.up = false

	case opRestart:
		// What a move was partway through is lost, and every connection is
		// a new one.
		dev.proc = mProc{}
		for y := range dev.dens {
			o := &dev.dens[y]
			if o.state != jIn || !o.up {
				continue
			}
			m.drop(o)
			if !s.dens[y].in[d] {
				m.hear(s, d, y, false)
			}
		}

	case opAnswer:
		if dev.answer != mUnset {
			return false
		}
		dev.answer = mv.a
		if mv.a == mOff {
			for y := range dev.dens {
				if dev.dens[y].state != jNone {
					dev.dens[y].kept.oweOff = true
				}
			}
		}

	case opJoin:
		if den.member || j.state == jIn || j.state == jOut {
			return false
		}
		if dev.seal == 0 {
			dev.seal = s.newSeal()
		}
		// Coming back with another seal is starting over.
		if den.seal != dev.seal && !den.forged {
			den.identity = 0
		}
		den.member, den.seal, den.row, den.old = true, dev.seal, mRow{}, mRow{}
		den.in = [mDevs]bool{}
		den.in[d] = true
		*j = mJoin{state: jIn, seal: dev.seal, up: true}
		switch mv.a {
		case mOn:
			j.kept.answer = mOn
		case mOff:
			j.kept.answer, j.kept.oweOff = mOff, true
		}

	case opApprove:
		by := &s.devs[mv.a].dens[x]
		if !den.member || j.state == jIn || int(mv.a) == d || by.state != jIn || !by.up || !den.in[mv.a] || by.seal == 0 {
			return false
		}
		was := j.seal
		*j = mJoin{state: jIn, up: true, again: j.state != jNone, flagged: j.flagged}
		den.in[d] = true
		// The seal handed over is the install's too, where it had none.
		m.keepSeal(s, d, x, by.seal)
		m.retire(s, d, x, was, by.seal)

	case opRecover:
		if !den.member || j.state == jIn {
			return false
		}
		// The code's sign-in signs every other device out.
		for e := range den.in {
			if e != d && den.in[e] {
				m.signOut(s, x, e)
			}
		}
		*j = mJoin{state: jIn, up: true, again: j.state != jNone, flagged: j.flagged, prior: j.seal}
		den.in[d] = true

	case opTypeSeal:
		if !in || j.seal != 0 || den.seal == 0 {
			return false
		}
		m.keepSeal(s, d, x, den.seal)
		m.retire(s, d, x, j.prior, den.seal)

	case opSwitch:
		if dev.answer == mUnset || !in || (mv.a == mOn && !j.kept.kept().maySign(j.seal != 0)) {
			return false
		}
		mode := modeOff
		if mv.a == mOn {
			mode = modeOn
			// A key is made only once every connected den's row is read.
			if dev.key == 0 {
				for y := range dev.dens {
					if o := &dev.dens[y]; y != x && o.state == jIn && o.up && !o.read {
						m.step(s, d, y, modePass)
					}
				}
			}
		}
		m.step(s, d, x, mode)

	case opReset:
		return m.reset(s, d)
	case opResetBegin:
		return m.resetBegin(s, d)
	case opResetStep:
		return m.resetStep(s, d)

	case opStartOver:
		if dev.proc.kind != pNone {
			return false
		}
		seal := s.nseal + 1
		ok, finished := m.startOver(s, d, x, seal)
		if !ok {
			return false
		}
		// Dens this install joins from now on start with it too.
		s.nseal, dev.seal = seal, seal
		if finished {
			m.afterStartOver(s, d)
		}

	case opEverywhere:
		return m.everywhere(s, d, uint8(mv.a), false)
	case opEverywhereCut:
		return m.everywhere(s, d, uint8(mv.a), true)

	case opFinish:
		if dev.proc.kind != pNone || !j.kept.startOver || dev.seal == 0 {
			return false
		}
		if ok, _ := m.startOver(s, d, x, dev.seal); !ok {
			return false
		}
		m.afterStartOver(s, d)

	case opFinishBegin:
		if dev.proc.kind != pNone || !j.kept.startOver || dev.seal == 0 || !m.startOverDen(s, d, x, dev.seal) {
			return false
		}
		dev.proc = mProc{kind: pFinish, den: mv.x, seal: dev.seal, flagged: true}

	case opFinishStep:
		p := &dev.proc
		if p.kind != pFinish {
			return false
		}
		o := &dev.dens[p.den]
		// The seal kept, then the flag cleared, in the client's order.
		seal := p.step == 0
		if m.r.flagFirst {
			seal = p.step == 1
		}
		if seal {
			m.keepSeal(s, d, int(p.den), p.seal)
		} else {
			o.kept.startOver = false
		}
		if p.step++; p.step == 2 {
			dev.proc = mProc{}
			m.afterStartOver(s, d)
		}

	case opSignOut:
		if !in || !den.in[d] || !den.in[mv.a] {
			return false
		}
		m.signOut(s, x, int(mv.a))
		if int(mv.a) == d {
			m.hear(s, d, x, false)
		}

	case opLeave:
		if !in || !den.in[d] {
			return false
		}
		m.depart(s, x)

	case opDenDrop:
		if den.row == (mRow{}) {
			return false
		}
		if den.row.key != 0 {
			den.old = den.row
		}
		den.row, s.bent = mRow{}, true

	case opDenReplay:
		if den.old == den.row || den.old == (mRow{}) {
			return false
		}
		den.old, den.row, s.bent = den.row, den.old, true

	case opDenOldCopy:
		// The copy is sealed for the revision it was written at, and opens
		// at no other.
		if den.row.key == 0 {
			return false
		}
		den.row.rev += int16(max(1, mv.n))
		s.bent = true

	case opDenOff:
		// An off row needs nothing of the member's.
		if off := (mRow{rev: int16(mv.n)}); mv.n < 1 || den.row == off {
			return false
		}
		if den.row.key != 0 {
			den.old = den.row
		}
		den.row, s.bent = mRow{rev: int16(mv.n)}, true

	case opDenHold:
		if den.hold == mv.a || mv.a < 1 {
			return false
		}
		den.hold, s.bent = mv.a, true

	case opDenCount:
		if !den.row.linked || den.row.count == mv.n {
			return false
		}
		den.row.count, s.bent = mv.n, true

	case opDenTaken:
		if den.taken {
			return false
		}
		den.taken, s.bent = true, true

	case opDenSignOut:
		if !den.in[mv.a] {
			return false
		}
		m.signOut(s, x, int(mv.a))
		s.bent = true

	case opDenNewKeys:
		if den.forged {
			return false
		}
		den.forged, den.identity, s.bent = true, -1, true

	case opHolderWrite:
		seal := s.devs[mLost].dens[x].seal
		if !den.in[mLost] || !den.member || (seal == 0 && mv.a != hCount) {
			return false
		}
		from := den.row.count
		if den.row.opens(seal) {
			from = den.row.copyCount
		}
		if !den.row.linked || from < 1 {
			from = s.devs[mLost].count
		}
		count := wrap(from + mv.n)
		if mv.n == hLast {
			count = denproto.MaxLinkCount
		}
		if mv.a == hCount {
			if next := (mRow{linked: true, count: count}); den.row.key == 0 && den.row.linked && den.row.count == count || !m.put(s, x, next) {
				return false
			}
			s.bent = true
			break
		}
		var key int8
		switch mv.a {
		case hAbove:
			key = s.newKey(rankAbove, true)
		case hBelow:
			key = s.newKey(rankBelow, true)
		case hShown:
			if key = den.row.key; key == 0 || !s.keys[key].known {
				return false
			}
		default:
			if key = s.devs[mLost].key; key == 0 {
				return false
			}
		}
		// With a session and the seal, the identity is theirs to publish.
		if !den.forged {
			den.identity = seal
		}
		if !m.put(s, x, mRow{linked: true, count: count, key: key, by: seal, copySeal: seal, copyCount: count}) {
			return false
		}
		s.bent = true

	case opHolderOff:
		if !den.in[mLost] || !den.member || !den.row.linked {
			return false
		}
		m.put(s, x, mRow{})
		s.bent = true

	case opHolderLeave:
		if !den.in[mLost] || !den.member {
			return false
		}
		m.depart(s, x)
		s.bent = true

	case opHolderSignOut:
		if !den.in[mLost] || !den.in[mv.a] || int(mv.a) == mLost {
			return false
		}
		m.signOut(s, x, int(mv.a))
		s.bent = true
	}
	s.learn()
	return true
}

// quiet reports whether the passes have nothing left to do: none changes
// anything.
func (s *mState) quiet(r *mRules) bool {
	for d := 0; d < mLost; d++ {
		for x := range s.dens {
			next := *s
			m := &mRun{r: r}
			if m.apply(&next, mMove{op: opPass, d: int8(d), x: int8(x)}) && next != *s {
				return false
			}
		}
	}
	return true
}

// settle runs passes, in every order, until none changes anything, and
// returns each state they can end in, or false past a bound, where they
// don't end.
func (s *mState) settle(r *mRules) ([]mState, bool) {
	seen := map[mState]bool{*s: true}
	todo := []mState{*s}
	var ends []mState
	for len(todo) > 0 {
		cur := todo[len(todo)-1]
		todo = todo[:len(todo)-1]
		end := true
		for d := 0; d < mLost; d++ {
			for x := range cur.dens {
				next := cur
				m := &mRun{r: r}
				if !m.apply(&next, mMove{op: opPass, d: int8(d), x: int8(x)}) || next == cur {
					continue
				}
				end = false
				if !seen[next] {
					if len(seen) > 20000 {
						return nil, false
					}
					seen[next] = true
					todo = append(todo, next)
				}
			}
		}
		if end {
			ends = append(ends, cur)
		}
	}
	return ends, true
}

// sum is a state's digest, by which the search knows one it has met.
func (s *mState) sum() [2]uint64 {
	var buf [8]byte
	h1, h2 := fnv.New64a(), fnv.New64()
	put := func(vs ...int64) {
		for _, v := range vs {
			binary.LittleEndian.PutUint64(buf[:], uint64(v))
			h1.Write(buf[:])
			h2.Write(buf[:])
		}
	}
	bit := func(bs ...bool) {
		var v int64
		for i, b := range bs {
			if b {
				v |= 1 << i
			}
		}
		put(v)
	}
	row := func(r mRow) {
		put(int64(r.rev), r.count, int64(r.key), int64(r.by), int64(r.copySeal), int64(r.copyRev), r.copyCount)
		bit(r.linked)
	}
	for d := range s.devs {
		dev := &s.devs[d]
		put(int64(dev.answer), int64(dev.key), dev.count, int64(dev.seal), int64(dev.resetKey), int64(dev.dead))
		p := dev.proc
		put(int64(p.kind), int64(p.den), int64(p.step), int64(p.live), int64(p.missed), int64(p.seal))
		bit(dev.whole, p.flagged)
		for x := range dev.dens {
			j := &dev.dens[x]
			put(int64(j.state), int64(j.seal), int64(j.kept.answer), int64(j.kept.rev), int64(j.seenKey), j.seenCount, j.opened,
				int64(j.wrote), int64(j.wroteKey), int64(j.wroteBy), int64(j.flagged), int64(j.resetRev), int64(j.writes), int64(j.prior))
			bit(j.kept.oweOff, j.kept.startOver, j.kept.oweReset, j.up, j.read, j.seenOn, j.again)
		}
	}
	for x := range s.dens {
		den := &s.dens[x]
		put(int64(den.seal), int64(den.identity))
		bit(den.member, den.in[0], den.in[1], den.in[2], den.in[3], den.taken, den.forged)
		put(int64(den.hold))
		row(den.row)
		row(den.old)
	}
	for k := range s.keys {
		put(int64(s.keys[k].rank))
		bit(s.keys[k].known, s.keys[k].retired)
	}
	put(int64(s.nkey), int64(s.nseal), int64(s.pressed))
	bit(s.bent)
	return [2]uint64{h1.Sum64(), h2.Sum64()}
}

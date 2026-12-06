package denclient

import (
	"testing"

	"github.com/Data-Corruption/dens.chat/internal/denproto"
)

// The model's scenes: the moves of docs/dev/design/states.md played in
// every order to a depth, by the client's rules, with every sentence
// checked.

var (
	ab  = []int8{dA, dB}
	xy  = []int8{nX, nY}
	all = append(theSentences(), honestSentences()...)
)

// Two installs in two dens, with honest dens and no lost device: the
// switch, Reset link, a den's Start over, Start over everywhere and its
// finish, signing in again, and connections that come and go.
func TestTheModelTwoInstallsTwoDens(t *testing.T) {
	t.Parallel()
	start := linked(t, map[int8][]int8{nX: {dA, dB}, nY: {dA, dB}})
	sc := &mScene{start: start, depth: 5, rules: theRules(), say: all, moves: moves(
		over(opPass, ab, xy),
		over(opOffline, []int8{dB}, xy), over(opOnline, []int8{dB}, xy),
		over(opSwitch, ab, []int8{nY}, mOn), over(opSwitch, ab, []int8{nY}, mOff),
		[]mMove{mv(opReset, dA, 0), mv(opReset, dB, 0), mv(opRestart, dA, 0)},
		[]mMove{mv(opStartOver, dA, nX), mv(opEverywhere, dA, 0, 1), mv(opEverywhere, dA, 0, 3), mv(opFinish, dA, nY)},
		[]mMove{mv(opApprove, dB, nX, dA), mv(opApprove, dB, nY, dA)},
	)}
	sc.holds(t)
}

// reconnected is a state with every install's connections new.
func reconnected(t *testing.T, s mState) mState {
	t.Helper()
	return play(t, theRules(), s, nil, mv(opRestart, dA, 0), mv(opRestart, dB, 0), mv(opRestart, dC, 0))
}

// An install from nothing: the first den joined, the answer either way, a
// second den with its box ticked or not, a second install signed in by
// approval or by a recovery code, with its seal typed or not, the switch,
// Reset link, a device signed out, and a den left and joined again.
func TestTheModelANewInstall(t *testing.T) {
	t.Parallel()
	sc := &mScene{depth: 7, rules: theRules(), say: all, moves: moves(
		[]mMove{mv(opJoin, dA, nX), mv(opJoin, dA, nY, mOn), mv(opJoin, dA, nY, mOff)},
		[]mMove{mv(opAnswer, dA, 0, mOn), mv(opAnswer, dA, 0, mOff), mv(opAnswer, dB, 0, mOn), mv(opAnswer, dB, 0, mOff)},
		over(opPass, ab, xy),
		[]mMove{mv(opApprove, dB, nX, dA), mv(opApprove, dB, nY, dA), mv(opRecover, dB, nX), mv(opTypeSeal, dB, nX)},
		[]mMove{mv(opSwitch, dA, nX, mOn), mv(opSwitch, dA, nX, mOff), mv(opSwitch, dB, nX, mOn), mv(opSwitch, dB, nX, mOff)},
		[]mMove{mv(opReset, dA, 0), mv(opReset, dB, 0), mv(opOnline, dA, nX)},
		[]mMove{mv(opSignOut, dA, nX, dB), mv(opSignOut, dB, nX, dB), mv(opLeave, dA, nY), mv(opOnline, dB, nY)},
	)}
	sc.holds(t)
}

// What a den does alone, with two installs in it and in a second den: a
// row dropped, replayed, its copy served at a newer revision, an off held
// back, a clear count set, link_taken answered, a device signed out and
// the member given keys of the den's own, between the installs' passes,
// their switches and Reset link.
func TestTheModelADenAlone(t *testing.T) {
	t.Parallel()
	start := linked(t, map[int8][]int8{nX: {dA, dB}, nY: {dA, dB}})
	alone := []mMove{mv(opDenDrop, 0, nX), mv(opDenReplay, 0, nX), mv(opDenOldCopy, 0, nX), {op: opDenOldCopy, x: nX, n: 100},
		{op: opDenOff, x: nX, n: 1}, {op: opDenOff, x: nX, n: 100}, mv(opDenHold, 0, nX, 1), mv(opDenHold, 0, nX, 2),
		{op: opDenCount, x: nX, n: denproto.MaxLinkCount}, {op: opDenCount, x: nX, n: mHalf + 1},
		mv(opDenTaken, 0, nX), mv(opDenSignOut, 0, nX, dB), mv(opDenNewKeys, 0, nX)}
	sc := &mScene{start: start, depth: 5, rules: theRules(), say: append(append([]mSentence{}, all...), noReturn(nY, false)), moves: moves(alone,
		over(opPass, ab, xy), over(opOnline, []int8{dB}, []int8{nX}),
		over(opSwitch, []int8{dA}, []int8{nX}, mOn), over(opSwitch, []int8{dA}, []int8{nX}, mOff),
		[]mMove{mv(opReset, dA, 0), mv(opStartOver, dA, nX), mv(opApprove, dB, nX, dA), mv(opRecover, dB, nX), mv(opTypeSeal, dB, nX)},
	)}
	sc.holds(t)

	// However the den moved, the passes end once it stops.
	sc = &mScene{start: reconnected(t, start), depth: 5, rules: theRules(), say: append(theSentences(), comesToRest()),
		moves: moves(alone, over(opPass, ab, []int8{nX}), []mMove{mv(opSwitch, dA, nX, mOff)})}
	sc.holds(t)
}

// Whoever holds a lost device, with its seals and its sessions: a key
// written at any count, its public half above or below the member's, the
// lost device's own key written on, a den turned off or left, and a
// device signed out, between two installs' passes and their Reset link.
func TestTheModelALostDevice(t *testing.T) {
	t.Parallel()
	start := linked(t, map[int8][]int8{nX: {dA, dB, mLost}, nY: {dA, dB, mLost}})
	var holder []mMove
	for _, key := range []int8{hAbove, hBelow, hOwn} {
		for _, on := range []int64{1, 1 << 20, mHalf - 1, mHalf, mHalf + 1, hLast} {
			holder = append(holder, mMove{op: opHolderWrite, x: nX, a: key, n: on})
		}
	}
	other := []mMove{mv(opHolderOff, 0, nX), {op: opHolderWrite, x: nX, a: hCount, n: 1}, mv(opHolderLeave, 0, nY), mv(opHolderSignOut, 0, nX, dB)}
	ours := moves(over(opPass, ab, xy), over(opOffline, []int8{dB}, []int8{nX}), over(opOnline, []int8{dB}, []int8{nX}),
		[]mMove{mv(opReset, dA, 0), mv(opReset, dB, 0), mv(opSwitch, dA, nX, mOn)})
	// Every key at every count, and then fewer of them, further.
	sc := &mScene{start: start, depth: 3, rules: theRules(), say: all, moves: moves(holder, other, ours)}
	sc.holds(t)
	few := []mMove{{op: opHolderWrite, x: nX, a: hAbove, n: 1 << 20}, {op: opHolderWrite, x: nX, a: hAbove, n: mHalf},
		{op: opHolderWrite, x: nX, a: hOwn, n: mHalf - 1}, {op: opHolderWrite, x: nX, a: hBelow, n: hLast}}
	sc = &mScene{start: start, depth: 5, rules: theRules(), say: all, moves: moves(few, other, ours)}
	sc.holds(t)
}

// A move's steps, with the passes and the service's stops between them:
// Reset link as far as its key kept and then a den at a time, Start over
// everywhere stopped after its first den, and a finish as the den's
// answer, the seal kept and the flag cleared.
func TestTheModelMovesInSteps(t *testing.T) {
	t.Parallel()
	start := linked(t, map[int8][]int8{nX: {dA, dB}, nY: {dA, dB}})
	sc := &mScene{start: start, depth: 7, rules: theRules(), say: all, moves: moves(
		over(opPass, ab, xy), over(opOffline, []int8{dA}, xy), over(opOnline, []int8{dA}, xy),
		[]mMove{mv(opResetBegin, dA, 0), mv(opResetStep, dA, 0), mv(opRestart, dA, 0)},
		[]mMove{mv(opEverywhereCut, dA, 0, 3), mv(opEverywhere, dA, 0, 1), mv(opFinishBegin, dA, nY), mv(opFinishStep, dA, 0), mv(opFinish, dA, nX)},
		[]mMove{mv(opApprove, dB, nX, dA)},
	)}
	sc.holds(t)
}

// The scenes a finding broke in.

// recovered is a second install's sign-in by a recovery code, its seal
// typed or not, beside the first's dens and answers.
func recovered() *mScene {
	return &mScene{depth: 6, moves: moves(
		[]mMove{mv(opJoin, dA, nX), mv(opAnswer, dA, 0, mOn), mv(opAnswer, dB, 0, mOn), mv(opAnswer, dB, 0, mOff)},
		over(opPass, ab, []int8{nX}),
		[]mMove{mv(opRecover, dB, nX), mv(opTypeSeal, dB, nX), mv(opReset, dB, 0), mv(opSwitch, dB, nX, mOff)},
	)}
}

// waiting is Start over everywhere on the first install with the second
// den away or given no password, the second install signed in again where
// it was signed out, and the dens coming and going for the first.
func waiting(t *testing.T) *mScene {
	return &mScene{start: linked(t, map[int8][]int8{nX: {dA, dB}, nY: {dA, dB}}), depth: 7, moves: moves(
		over(opPass, ab, xy), over(opOffline, []int8{dA}, []int8{nY}), over(opOnline, []int8{dA}, []int8{nY}),
		[]mMove{mv(opEverywhere, dA, 0, 1), mv(opApprove, dB, nX, dA)},
	)}
}

// finishing is a waiting den finished a step at a time, with the first
// install's passes and its service's stops between.
func finishing(t *testing.T) *mScene {
	start := linked(t, map[int8][]int8{nX: {dA, dB, mLost}, nY: {dA, dB, mLost}})
	start = play(t, theRules(), start, all, mv(opEverywhere, dA, 0, 1))
	return &mScene{start: start, depth: 6, moves: moves(over(opPass, []int8{dA}, xy),
		[]mMove{mv(opFinishBegin, dA, nY), mv(opFinishStep, dA, 0), mv(opRestart, dA, 0)})}
}

// lostScene is Start over everywhere pressed on the first install for a
// lost device, the second den waiting unless every den starts over at
// once, and what follows: whoever holds the lost device writing keys, the
// waiting den finished, and the second install signed in again.
type lostScene struct {
	// own puts the second install in a den of its own; leave lets the
	// holder leave the waiting den; unheard lets the second install lose
	// the waiting den; away starts the second install away, the holder
	// writing before every den starts over at once; early lets the second
	// install sign in again before the holder writes.
	own, leave, unheard, away bool
	// ownSeal gives the second install's own den a seal of its own.
	ownSeal bool
	depth   int
}

func (l lostScene) scene(t *testing.T) *mScene {
	t.Helper()
	dens := map[int8][]int8{nX: {dA, dB, mLost}, nY: {dA, dB, mLost}}
	b := xy
	if l.own {
		dens[nZ] = []int8{dB}
		b = []int8{nX, nY, nZ}
	}
	start := linked(t, dens)
	if l.ownSeal {
		start = rested(t, theRules(), play(t, theRules(), start, all, mv(opStartOver, dB, nZ)))
	}
	list := moves(over(opPass, []int8{dA}, xy), over(opPass, []int8{dB}, b),
		[]mMove{mv(opApprove, dB, nX, dA), mv(opApprove, dB, nY, dA)})
	if l.away {
		start = play(t, theRules(), start, all, mv(opOffline, dB, nX), mv(opOffline, dB, nY))
		list = append(list, mMove{op: opHolderWrite, x: nX, a: hAbove, n: mHalf}, mv(opEverywhere, dA, 0, 3),
			mv(opOnline, dB, nX), mv(opOnline, dB, nY))
	} else {
		start = play(t, theRules(), start, all, mv(opEverywhere, dA, 0, 1))
		list = append(list, mMove{op: opHolderWrite, x: nY, a: hAbove, n: 1 << 20}, mv(opFinish, dA, nY))
	}
	if l.leave {
		list = append(list, mv(opHolderLeave, 0, nY))
	}
	if l.unheard {
		list = append(list, mv(opOffline, dB, nY), mv(opOnline, dB, nY))
	}
	return &mScene{start: start, depth: l.depth, moves: list}
}

// with is a scene by other rules, checking other sentences.
func (sc *mScene) with(r *mRules, say ...mSentence) *mScene {
	out := *sc
	out.rules, out.say = r, say
	return &out
}

// Rules with a fix taken out.

// straight is the count as the plan first had it, with a top: the higher
// count wins, Reset link counts on from the highest it reads, a row's
// clear count among them, and makes no key at the last count.
func straight() *mRules {
	// The counts the scenes write, in an order with no way round: those by
	// the last count sit above the low ones, less than half the circle off.
	flat := func(c int64) int64 {
		if c > mHalf {
			return c - mHalf
		}
		return c
	}
	r := theRules()
	r.decide = func(f linkFacts) linkDecision {
		f.count, f.openCount = flat(f.count), flat(f.openCount)
		return decideLink(f)
	}
	r.reset = func(key []byte, count int64, seen []linkSeen) (int64, bool) {
		for _, s := range seen {
			count = max(count, s.opened)
			if s.row.Linked && s.row.Count <= denproto.MaxLinkCount {
				count = max(count, s.row.Count)
			}
		}
		return count + 1, count < denproto.MaxLinkCount
	}
	return r
}

// cell is the client's rules with one cell of the device with no seal, at
// an on row newer than it remembers, as it was.
func cell(was func(f linkFacts, d linkDecision) linkDecision) *mRules {
	r := theRules()
	r.decide = func(f linkFacts) linkDecision {
		d := decideLink(f)
		if d.class == rowNone && !f.sealed && newerOn(f) && f.mode != modeOff && f.mode != modeOn && !f.kept.OweOff {
			return was(f, d)
		}
		return d
	}
	// A row left and written remembered nothing of the write.
	r.landed = func(k linkKept, d linkDecision, row denproto.Link) linkKept {
		if d.leave {
			return k
		}
		return k.landed(row, d.write)
	}
	return r
}

// Each of M26.3's findings, with its fix taken out, breaks a sentence in a
// scene that holds by the client's rules.
func TestTheModelFailsOnEachFindingWithItsFixOut(t *testing.T) {
	twoDens := func() mState { return linked(t, map[int8][]int8{nX: {dA, dB, mLost}, nY: {dA, dB, mLost}}) }
	for _, c := range []struct {
		name     string
		scene    func() *mScene
		without  *mRules
		sentence mSentence
	}{
		{"the count written at a ceiling, by whoever holds a device", func() *mScene {
			return &mScene{start: twoDens(), depth: 3, moves: moves(over(opPass, ab, xy),
				[]mMove{{op: opHolderWrite, x: nX, a: hAbove, n: hLast}, mv(opReset, dA, 0)})}
		}, straight(), the(sResetKey)},
		{"the count set at a ceiling, by a den alone", func() *mScene {
			return &mScene{start: twoDens(), depth: 3, moves: moves(over(opPass, ab, xy),
				[]mMove{{op: opDenCount, x: nX, n: denproto.MaxLinkCount}, mv(opReset, dA, 0)})}
		}, straight(), the(sResetKey)},
		{"no seal, a pass, wanting the den off: off", recovered, cell(func(f linkFacts, d linkDecision) linkDecision {
			if f.mode == modePass && !wantsOn(f) {
				d.leave, d.write = false, writeOff
			}
			return d
		}), the(sOff)},
		{"no seal, Reset link, wanting the den off: off", recovered, cell(func(f linkFacts, d linkDecision) linkDecision {
			if f.mode == modeReset && !wantsOn(f) {
				d.leave, d.write = false, writeOff
			}
			return d
		}), the(sOff)},
		{"no seal, Reset link, wanting the den off: the count alone, nothing remembered", recovered, cell(func(f linkFacts, d linkDecision) linkDecision {
			if f.mode == modeReset && !wantsOn(f) && !d.pays {
				d.leave, d.write = true, writeCount
			}
			return d
		}), the(sCountAlone)},
		{"no seal, a reset owed, the row showing the install's own key: the count alone", func() *mScene { return waiting(t) },
			cell(func(f linkFacts, d linkDecision) linkDecision {
				if f.mode == modeReset && d.pays {
					d.leave, d.pays, d.write = false, false, writeCount
				}
				return d
			}), the(sCountAlone)},
		{"a den Reset link missed, with no seal, owed nothing", func() *mScene { return waiting(t) },
			func() *mRules { r := theRules(); r.noOweReset = true; return r }(), reaches(true)},
		{"a waiting den's flag cleared before its new seal is kept", func() *mScene { return finishing(t) },
			func() *mRules { r := theRules(); r.flagFirst = true; return r }(), the(sWaitingSeal)},
		{"a den left waiting, with another install signed in there", func() *mScene { return lostScene{depth: 6}.scene(t) },
			theRules(), shutOut(false, true)},
		{"counts moved round the circle past an install that was away", func() *mScene { return lostScene{away: true, depth: 7}.scene(t) },
			theRules(), shutOut(false, true)},
	} {
		t.Run(c.name, func(t *testing.T) {
			sc := c.scene()
			sc.with(c.without, c.sentence).breaks(t, c.sentence.name)
			// By the client's rules, and for the last two with the last press
			// of Reset link, it holds.
			say := append(append([]mSentence{}, all...), shutOut(true, true))
			sc.with(theRules(), say...).holds(t)
		})
	}
}

// What a sentence leaves out, each a trace the model finds: the page says
// so beside the sentence, and a rule that closed one would fail here.
func TestTheModelFindsWhatTheSentencesLeaveOut(t *testing.T) {
	t.Parallel()
	twoDens := func() mState { return linked(t, map[int8][]int8{nX: {dA, dB, mLost}, nY: {dA, dB, mLost}}) }
	for _, c := range []struct {
		name     string
		scene    func() *mScene
		sentence mSentence
	}{
		// The last press of Reset link comes once the installs have settled,
		// which nothing on the page says.
		{"Reset link pressed before the installs settle", func() *mScene { return lostScene{depth: 6}.scene(t) }, shutOut(true, false)},
		// A stop between Reset link keeping its key and keeping what it owes.
		{"the service stopped partway through Reset link", func() *mScene {
			sc := waiting(t)
			sc.moves = append(sc.moves, mv(opResetBegin, dA, 0), mv(opResetStep, dA, 0), mv(opRestart, dA, 0))
			sc.depth = 9
			return sc
		}, reaches(false)},
		// The circle's order isn't one: three keys can each outrank the next.
		{"a key written straight across the circle", func() *mScene {
			return &mScene{start: twoDens(), depth: 3, moves: moves(over(opPass, ab, xy),
				[]mMove{{op: opHolderWrite, x: nX, a: hAbove, n: mHalf}, mv(opReset, dA, 0)})}
		}, mSentence{name: "Reset link's key outranks the one its install held", turn: func(t *mTurn) string {
			for _, st := range t.resets {
				d := &t.next.devs[st.d]
				if was := &t.prev.devs[st.d]; was.key != 0 && !t.next.outranks(d.count, d.key, was.count, was.key) {
					return devNames[st.d] + "'s new key doesn't outrank its old"
				}
			}
			return ""
		}}},
		// Open, for the author: signing in again forgets that a den waits.
		// Signed out of a waiting den, by whoever holds the lost device, the
		// den or itself, and approved there again by an install on the old
		// seal, the pressing install seals its new key with that seal, and
		// nothing is left to finish.
		{"a waiting den signed in to again", func() *mScene {
			start := play(t, theRules(), twoDens(), all, mv(opEverywhere, dA, 0, 2))
			return &mScene{start: start, depth: 4, moves: moves(over(opPass, ab, xy), []mMove{mv(opHolderSignOut, 0, nX, dA),
				mv(opDenSignOut, 0, nX, dA), mv(opSignOut, dA, nX, dA), mv(opApprove, dA, nX, dB)})}
		}, the(sWaitingSeal)},
		// A den the pressing install isn't in, where the lost device stays
		// signed in: after the whole sequence, the install that is in it writes
		// each key Reset link makes there, under the seal the lost device holds.
		func() struct {
			name     string
			scene    func() *mScene
			sentence mSentence
		} {
			var was int8
			return struct {
				name     string
				scene    func() *mScene
				sentence mSentence
			}{"the lost device signed in to a den Start over everywhere didn't reach", func() *mScene {
				r := theRules()
				start := linked(t, map[int8][]int8{nX: {dA, dB, mLost}, nY: {dA, dB, mLost}, nZ: {dB, mLost}})
				start = rested(t, r, play(t, r, start, all, mv(opEverywhere, dA, 0, 3), mv(opApprove, dB, nX, dA), mv(opApprove, dB, nY, dA)))
				was = start.devs[dA].key
				return &mScene{start: start, depth: 2, moves: moves(over(opPass, []int8{dA}, xy), over(opPass, []int8{dB}, []int8{nX, nY, nZ}),
					[]mMove{mv(opReset, dA, 0)})}
			}, mSentence{name: "after the sequence, whoever holds the lost device has no key an install holds", state: func(r *mRules, s *mState) string {
				if s.devs[dA].key == was {
					return ""
				}
				ends, _ := s.settle(r)
				for i := range ends {
					if why := known(&ends[i]); why != "" {
						return "once the passes are done, " + why
					}
				}
				return ""
			}}}
		}(),
	} {
		t.Run(c.name, func(t *testing.T) {
			c.scene().with(theRules(), c.sentence).breaks(t, c.sentence.name)
		})
	}
}

// A waiting den finishes with the install's seal, which a den's own Start
// over since has made another: not the one Start over everywhere showed.
func TestTheModelFinishesWithTheInstallsSeal(t *testing.T) {
	r := theRules()
	s := linked(t, map[int8][]int8{nX: {dA}, nY: {dA}, nZ: {dA}})
	s = play(t, r, s, all, mv(opEverywhere, dA, 0, 1))
	everywhere := s.devs[dA].seal
	if s.devs[dA].dens[nX].seal != everywhere || !s.devs[dA].dens[nY].kept.startOver || !s.devs[dA].dens[nZ].kept.startOver {
		t.Fatal("Start over everywhere didn't leave two dens waiting on its seal")
	}
	// A den's own Start over finishes that den, with a seal of its own.
	s = play(t, r, s, all, mv(opStartOver, dA, nZ))
	own := s.devs[dA].seal
	if own == everywhere || s.devs[dA].dens[nZ].seal != own || s.devs[dA].dens[nZ].kept.startOver {
		t.Fatal("a den's own Start over didn't finish it with a new seal")
	}
	was := s.devs[dA].key
	s = play(t, r, s, all, mv(opFinish, dA, nY))
	if got := s.devs[dA].dens[nY].seal; got != own {
		t.Errorf("the last den finished with seal %d, not the install's, %d", got, own)
	}
	// Finishing the last den resets the link again.
	if s.devs[dA].key == was {
		t.Error("finishing the last waiting den made no new key")
	}
}

// The rules tried against the model for the lost device, none of them the
// client's: can one make the last press of Reset link unnecessary?
func TestTheModelTriesRules(t *testing.T) {
	t.Parallel()
	forget := func() *mRules { r := theRules(); r.forget = true; return r }
	again := func() *mRules { r := theRules(); r.takeAgain = true; return r }
	carried := func() *mRules {
		r := theRules()
		r.retire, r.takeAgain, r.noBump, r.waitAgain = true, true, true, true
		return r
	}
	unpressed := shutOut(false, true)
	for _, c := range []struct {
		name   string
		rules  func() *mRules
		scene  lostScene
		breaks bool
	}{
		// An install signed out of a den forgets its link key: the rule
		// M26.3 built and took out.
		{"forgetting holds with one den waiting", forget, lostScene{depth: 9}, false},
		{"forgetting holds past an install that was away", forget, lostScene{away: true, depth: 8}, false},
		{"forgetting fails on an install with a den of its own", forget, lostScene{own: true, depth: 7}, true},
		{"forgetting fails on an install that was away, with a den of its own", forget, lostScene{away: true, own: true, depth: 8}, true},
		{"forgetting fails on a waiting den left on a live socket", forget, lostScene{leave: true, depth: 5}, true},
		{"forgetting fails on a sign-out not yet heard", forget, lostScene{unheard: true, depth: 9}, true},
		// An install that signs in to a den again takes that den's key
		// whatever the counts, and keeps it at a count above both.
		{"taking the den's key fails on an install signed in again before the waiting den is finished", again, lostScene{depth: 7}, true},
		{"taking the den's key fails on a waiting den left", again, lostScene{leave: true, depth: 6}, true},
		{"taking the den's key holds past an install that was away", again, lostScene{away: true, depth: 8}, false},
		// A count above both isn't one on a circle: a key written straight
		// across it comes back.
		{"a count above both fails on an install that was away, with a den of its own", again, lostScene{away: true, own: true, depth: 8}, true},
		// The waiting flag carried to the other installs: one handed a new
		// seal at a den opens and signs nothing with the old one elsewhere,
		// and takes the den's key at the den's count.
		{"the flag carried holds with one den waiting", carried, lostScene{depth: 9}, false},
		{"the flag carried holds on an install with a den of its own", carried, lostScene{own: true, depth: 8}, false},
		{"the flag carried holds on a waiting den left", carried, lostScene{leave: true, depth: 8}, false},
		{"the flag carried holds on a sign-out not yet heard", carried, lostScene{unheard: true, depth: 9}, false},
		{"the flag carried holds past an install that was away", carried, lostScene{away: true, depth: 8}, false},
		{"the flag carried holds past an install that was away, with a den of its own", carried, lostScene{away: true, own: true, depth: 8}, false},
		{"the flag carried fails where that den has a seal of its own", carried, lostScene{own: true, ownSeal: true, depth: 7}, true},
	} {
		t.Run(c.name, func(t *testing.T) {
			sc := c.scene.scene(t).with(c.rules(), unpressed)
			if c.breaks {
				sc.breaks(t, unpressed.name)
			} else {
				sc.holds(t)
			}
		})
	}
}

// Three more things the page says the rules come to, each played.
func TestTheModelPlaysWhatElseThePageSays(t *testing.T) {
	r := theRules()
	// A proof the count alone cleared is written again with the key the
	// reset replaced, by an install on the den's old seal: at once where
	// that isn't its connection's last write, and else once it connects
	// anew.
	for _, first := range []int8{dA, dB} {
		other := dA + dB - first
		s := linked(t, map[int8][]int8{nX: {dA, dB}, nY: {first, other}})
		old := s.devs[dB].key
		s = play(t, r, s, all, mv(opEverywhere, dA, 0, 1))
		if row := s.dens[nY].row; !row.linked || row.key != 0 {
			t.Fatalf("Start over everywhere left the waiting den's row %+v", row)
		}
		s = rested(t, r, s)
		if first == dB {
			// The second install wrote the den's row as it joined.
			if s.dens[nY].row.key != 0 {
				t.Fatal("the proof came back in the connection that wrote it")
			}
			s = rested(t, r, play(t, r, s, all, mv(opOffline, dB, nY), mv(opOnline, dB, nY)))
		}
		if s.dens[nY].row.key != old {
			t.Errorf("the waiting den shows key %d, not the one the reset replaced, %d", s.dens[nY].row.key, old)
		}
	}

	// A start over clears the copy, so an install that remembers a den off
	// from before another turned it on writes off again once it finishes
	// the den.
	s := linked(t, map[int8][]int8{nX: {dA, dB}, nY: {dA, dB}})
	s = rested(t, r, play(t, r, s, all, mv(opSwitch, dA, nY, mOff), mv(opOffline, dA, nY)))
	s = play(t, r, s, all, mv(opSwitch, dB, nY, mOn))
	if !s.dens[nY].row.linked || s.dens[nY].row.key == 0 {
		t.Fatal("the second install's switch didn't turn the den on")
	}
	s = play(t, r, s, all, mv(opEverywhere, dA, 0, 1), mv(opOnline, dA, nY), mv(opPass, dA, nY))
	if !s.dens[nY].row.linked {
		t.Fatal("the waiting den was turned off before it was finished")
	}
	s = rested(t, r, play(t, r, s, all, mv(opFinish, dA, nY)))
	if s.dens[nY].row.linked {
		t.Error("the den stayed on, where the page says the first install writes off again")
	}

	// A den that goes on serving other rows draws a write for each: its
	// key over a row dropped, off once an off row is served and the row
	// dropped, and its key again once the newest row is served and dropped.
	s = reconnected(t, linked(t, map[int8][]int8{nX: {dA}}))
	pass := mv(opPass, dA, nX)
	s = play(t, r, s, all, mv(opDenDrop, 0, nX), pass, mMove{op: opDenOff, x: nX, n: 1}, pass, mv(opDenDrop, 0, nX), pass,
		mv(opDenReplay, 0, nX), pass, mv(opDenDrop, 0, nX), pass)
	if got := s.devs[dA].dens[nX].writes; got != 3 {
		t.Errorf("the den drew %d writes in one connection, not the three the page says", got)
	}

	// The installs are settled only on one key at one count, each
	// connected: with the holder's key at another count on an install away
	// from the den the press reaches, the last Reset link is written over.
	s = linked(t, map[int8][]int8{nX: {dA, dB, mLost}, nY: {dB, mLost}})
	s = rested(t, r, play(t, r, s, all, mv(opEverywhere, dA, 0, 1), mv(opApprove, dB, nX, dA)))
	s = rested(t, r, play(t, r, s, all, mMove{op: opHolderWrite, x: nY, a: hAbove, n: 1}))
	theirs := s.devs[dA].key
	if !s.keys[theirs].known || s.devs[dB].key != theirs {
		t.Fatal("the installs didn't take the key the holder wrote at the second install's den")
	}
	s = play(t, r, s, all, mv(opOffline, dB, nX), mMove{op: opHolderWrite, x: nY, a: hShown, n: 1 << 30}, mv(opPass, dB, nY),
		mv(opSignOut, dB, nY, mLost))
	if !startedOver(&s) || !holderOut(&s) || signedIn(&s) || oneKey(&s) == "" {
		t.Fatal("the installs count as signed in again and settled, with one away and their counts apart")
	}
	if s.devs[dA].key != s.devs[dB].key || s.dens[nX].row.key != theirs || s.dens[nY].row.key != theirs {
		t.Fatal("the installs and rows don't show one public key")
	}
	s = rested(t, r, play(t, r, s, all, mv(opReset, dA, 0), mv(opOnline, dB, nX)))
	if known(&s) == "" {
		t.Error("Reset link held, where the page says the second install's count writes it over")
	}

	// An off held back reaches no other install, which writes the member's
	// new key there after Reset link.
	s = linked(t, map[int8][]int8{nX: {dA, dB}, nY: {dA, dB}})
	s = play(t, r, s, all, mv(opDenHold, 0, nX, 1), mv(opSwitch, dA, nX, mOff), mv(opReset, dA, 0))
	if s.devs[dA].dens[nX].kept.answer != mOff {
		t.Fatal("the first install doesn't remember the den off")
	}
	s = rested(t, r, s)
	if key := s.dens[nX].row.key; key != s.devs[dA].key {
		t.Errorf("the den that held the off back shows key %d, not the new one, %d", key, s.devs[dA].key)
	}

	// A den that replays an older row to an install holding no key gives
	// it the key Reset link replaced, which it writes at a den with no row
	// to outrank it.
	s = linked(t, map[int8][]int8{nX: {dA}})
	replaced := s.devs[dA].key
	s = play(t, r, s, all, mv(opReset, dA, 0), mv(opAnswer, dC, 0, mOn), mv(opApprove, dC, nX, dA), mv(opJoin, dC, nY, mOn),
		mv(opDenReplay, 0, nX), mv(opPass, dC, nX), mv(opPass, dC, nY))
	if !s.keys[replaced].retired || s.devs[dC].key != replaced || s.dens[nY].row.key != replaced {
		t.Errorf("the new install holds key %d and its own den shows %d, not the replaced key, %d", s.devs[dC].key, s.dens[nY].row.key, replaced)
	}

	// A den that shows keys of its own and serves the row at another
	// revision has an install that owes a reset there clear a proof of its
	// own key: nothing opens, and it may not write the key again.
	s = linked(t, map[int8][]int8{nX: {dA, dB}, nY: {dA, dB}})
	s = play(t, r, s, all, mv(opOffline, dA, nX), mv(opReset, dA, 0), mv(opPass, dB, nY), mv(opPass, dB, nX))
	if s.dens[nX].row.key != s.devs[dA].key {
		t.Fatal("the second install didn't carry the new key to the den the first was away from")
	}
	_, found := playOn(t, r, s, theSentences(), mv(opDenNewKeys, 0, nX), mv(opDenOldCopy, 0, nX), mv(opOnline, dA, nX), mv(opPass, dA, nX))
	if len(found) != 1 || found[0].sentence != sCountAlone {
		t.Errorf("the pass broke %v, where the page says it clears a proof of its own key", found)
	}

	// Sentence 9 is of the install that pressed. Another, signed in again
	// where the start over finished, takes the new key there and writes it
	// at the waiting den under the old seal; finishing that den resets the
	// link.
	s = linked(t, map[int8][]int8{nX: {dA, dB}, nY: {dA, dB}})
	oldSeal := s.dens[nX].seal
	s = play(t, r, s, all, mv(opEverywhere, dA, 0, 2), mv(opApprove, dB, nY, dA), mv(opPass, dB, nY), mv(opPass, dB, nX))
	made := s.devs[dA].key
	if row := s.dens[nX].row; row.key != made || row.copySeal != oldSeal {
		t.Fatalf("the waiting den shows key %d under seal %d, not the new key, %d, under the old seal, %d", row.key, row.copySeal, made, oldSeal)
	}
	s = play(t, r, s, all, mv(opFinish, dA, nX))
	if row := s.dens[nX].row; s.devs[dA].key == made || row.key != s.devs[dA].key || row.copySeal == oldSeal {
		t.Errorf("finishing the den left key %d under seal %d, where the install holds %d", row.key, row.copySeal, s.devs[dA].key)
	}

	// A sign-in again forgets a reset owed. With the den's seal the row
	// heals by its copy, the install's key outranking it; signed in by a
	// recovery code, not until its seal is typed.
	s = linked(t, map[int8][]int8{nX: {dA, dB}, nY: {dA}})
	replaced = s.devs[dA].key
	s = play(t, r, s, all, mv(opOffline, dA, nX), mv(opReset, dA, 0))
	if !s.devs[dA].dens[nX].kept.oweReset {
		t.Fatal("Reset link owes nothing at the den it missed")
	}
	again := []mMove{mv(opSignOut, dB, nX, dA), mv(opOnline, dA, nX)}
	byCode := play(t, r, s, all, append(again, mv(opRecover, dA, nX), mv(opPass, dA, nX))...)
	if byCode.devs[dA].dens[nX].kept.oweReset || byCode.dens[nX].row.key != replaced {
		t.Errorf("signed in by a recovery code, the install owes a reset still, or the den shows key %d, not the replaced one, %d", byCode.dens[nX].row.key, replaced)
	}
	byCode = play(t, r, byCode, all, mv(opTypeSeal, dA, nX), mv(opPass, dA, nX))
	if byCode.dens[nX].row.key != byCode.devs[dA].key {
		t.Errorf("with its seal typed, the den shows key %d, not the install's, %d", byCode.dens[nX].row.key, byCode.devs[dA].key)
	}
	byApproval := play(t, r, s, all, append(again, mv(opApprove, dA, nX, dB), mv(opPass, dA, nX))...)
	if byApproval.devs[dA].dens[nX].kept.oweReset || byApproval.dens[nX].row.key != byApproval.devs[dA].key {
		t.Errorf("signed in by approval, the den shows key %d, not the install's, %d", byApproval.dens[nX].row.key, byApproval.devs[dA].key)
	}

	// An off owed is forgotten the same way, and doesn't heal: a den joined
	// with its box unticked, signed out of before the off landed and signed
	// in to again, is linked by the install's answer.
	s = play(t, r, linked(t, map[int8][]int8{nX: {dA}}), all, mv(opJoin, dA, nY, mOff))
	if !s.devs[dA].dens[nY].kept.oweOff {
		t.Fatal("a den joined with its box unticked owes no off")
	}
	s = play(t, r, s, all, mv(opSignOut, dA, nY, dA), mv(opRecover, dA, nY), mv(opTypeSeal, dA, nY), mv(opPass, dA, nY))
	if row := s.dens[nY].row; !row.linked || row.key != s.devs[dA].key {
		t.Errorf("the den the member kept apart shows %+v, where the page says the install's key", row)
	}

	// After Start over everywhere the member's other installs keep the old
	// seal as their own: a den one of them joins next starts with a seal
	// the lost device holds.
	s = linked(t, map[int8][]int8{nX: {dA, dB, mLost}})
	s = play(t, r, s, all, mv(opEverywhere, dA, 0, 1), mv(opApprove, dB, nX, dA), mv(opJoin, dB, nY, mOn))
	if !s.holds(s.dens[nY].seal) || s.dens[nY].seal == s.dens[nX].seal {
		t.Errorf("the den the second install joined has seal %d, not the old one the lost device holds", s.dens[nY].seal)
	}

	// A restore from a backup made before a start over, the install set
	// back by hand: it holds the old seal with nothing waiting, on a device
	// the den never signed out, publishes the old identity and writes its
	// key under that seal.
	s = linked(t, map[int8][]int8{nX: {dA, dB}})
	backup := s.devs[dA]
	oldSeal = s.dens[nX].seal
	s = play(t, r, s, all, mv(opStartOver, dA, nX))
	if s.dens[nX].seal == oldSeal || s.dens[nX].identity == oldSeal {
		t.Fatal("the den's Start over left its seal or the member's identity")
	}
	s.devs[dA] = backup
	s = play(t, r, s, theSentences(), mv(opRestart, dA, 0), mv(opPass, dA, nX))
	if row := s.dens[nX].row; s.dens[nX].identity != oldSeal || row.key != s.devs[dA].key || row.copySeal != oldSeal {
		t.Errorf("the restored install left identity %d and a copy under seal %d, where the page says the old seal, %d", s.dens[nX].identity, row.copySeal, oldSeal)
	}
}

// What taking a den's key whatever the counts would cost beside: a den
// that signs an install out and replays the row before brings back a key
// Reset link replaced, at every den, where by the client's rules it brings
// back none.
func TestTheModelTriesADenAloneOnARule(t *testing.T) {
	t.Parallel()
	start := linked(t, map[int8][]int8{nX: {dA, dB}, nY: {dA, dB}})
	sc := &mScene{start: start, depth: 7, moves: moves(over(opPass, ab, xy),
		[]mMove{mv(opReset, dA, 0), mv(opDenReplay, 0, nX), mv(opDenSignOut, 0, nX, dB), mv(opApprove, dB, nX, dA)})}
	sc.with(theRules(), noReturn(nY, true)).holds(t)
	again := theRules()
	again.takeAgain = true
	sc.with(again, noReturn(nY, true)).breaks(t, sNoReturn)
}

package denclient

import (
	"bytes"
	"fmt"
)

// The sentences of docs/dev/design/states.md's What holds, each as a check
// on the model, named by its number there and what it says.
const (
	sNoAnswer     = "1: an install with no answer holds no key and decides nothing"
	sKeyHeld      = "2: a key is held only as made, or from a copy that opened"
	sRememberedOn = "3: a pass remembers a den on only from a copy that opened, or a write of on that landed"
	sOff          = "4: off is written only by the switch turned off, an off owed, or over no answer by an install that wants the den off"
	sCountAlone   = "5: the count alone is written only by Reset link, where the install may not sign, and wants the den on"
	sOffRow       = "6: over an off row only the settings' switch writes"
	sLeft         = "7: a row left is not written, and nothing of it is remembered but a reset owed as paid"
	sProved       = "8: a key is written with its proof only by an install that may sign there and wants the den on"
	sWaitingSeal  = "9: the install that pressed Start over everywhere seals nothing with the seal a den held when it was left waiting"
	sResetKey     = "10: Reset link always makes a key, which outranks the install's unless a copy it opened did"
	sComesToRest  = "11: once a den makes no further move, the passes come to rest"
	sNoReturn     = "12: a den alone brings no key Reset link replaced back to a den that showed the key in its place"
	sOneKey       = "13: installs that open a den's copy hold its key at its count"
	sReaches      = "14: once Reset link ran whole, no den it reached still shows the proof it did"
	sShutOut      = "15: after Start over everywhere, the installs signed in again and settled, and Reset link, no key the holder has is left"
	// 15 with a premise taken out, which the model shows it needs.
	sShutOutUnsettled = "15, Reset link pressed before the installs settle"
	sShutOutNoPress   = "15, with no Reset link pressed"
)

// wantsOn reports whether a device wants a den on: by what it remembers,
// or else its install's answer.
func wantsOn(f linkFacts) bool {
	if f.kept.Answer != "" {
		return f.kept.Answer == answerOn
	}
	return f.answer
}

// newerOn reports whether a row is on, at a revision above the one the
// device remembers.
func newerOn(f linkFacts) bool {
	return f.row.Linked && f.row.Revision > f.kept.Revision
}

func at(st *mStep) string { return fmt.Sprintf("%s at %s", devNames[st.d], denNames[st.x]) }

// theSentences are those that hold of every move.
func theSentences() []mSentence {
	return []mSentence{
		{name: sNoAnswer, turn: func(t *mTurn) string {
			for d := 0; d < mLost; d++ {
				if dev := &t.next.devs[d]; dev.answer == mUnset && dev.key != 0 {
					return devNames[d] + " holds a key"
				}
			}
			for i := range t.steps {
				if t.prev.devs[t.steps[i].d].answer == mUnset && t.next.devs[t.steps[i].d].answer == mUnset {
					return at(&t.steps[i]) + " decided"
				}
			}
			return ""
		}},
		{name: sKeyHeld, step: func(t *mTurn, st *mStep) string {
			if st.key != st.keyWas && !st.made && !(st.took && st.facts.opened && st.first.class == rowOn) {
				return at(st) + " came to hold a key it neither made nor opened"
			}
			return ""
		}},
		{name: sRememberedOn, step: func(t *mTurn, st *mStep) string {
			if st.after.answer == mOn && st.before.answer != mOn && st.first.class != rowOn && !(st.landed && st.last.write != writeOff) {
				return at(st) + " remembers on"
			}
			return ""
		}},
		{name: sOff, step: func(t *mTurn, st *mStep) string {
			f := st.facts
			if !st.sent || st.last.write != writeOff || st.mode == modeOff || f.kept.OweOff {
				return ""
			}
			if st.first.class != rowNone || wantsOn(f) {
				return at(st) + " wrote off over a row that answers, or wanting the den on"
			}
			if newerOn(f) && !f.sealed {
				return at(st) + " wrote off over an on row newer than it remembers, which it has no seal to open"
			}
			return ""
		}},
		{name: sCountAlone, step: func(t *mTurn, st *mStep) string {
			f := st.facts
			if !st.sent || st.last.write != writeCount {
				return ""
			}
			switch {
			case f.mode != modeReset:
				return at(st) + " wrote the count alone outside Reset link"
			case f.sealed && st.published:
				return at(st) + " wrote the count alone where it may sign"
			case f.kept.OweOff || (st.first.class != rowOn && !wantsOn(f)):
				return at(st) + " wrote the count alone at a den it keeps apart"
			case f.row.Proof != nil && f.key != nil && bytes.Equal(f.row.Proof.Key, f.key):
				return at(st) + " cleared a proof of its own install's key"
			}
			return ""
		}},
		{name: sOffRow, step: func(t *mTurn, st *mStep) string {
			if st.first.class == rowOff && st.sent && st.mode != modeOn && st.mode != modeOff {
				return at(st) + " wrote over an off row"
			}
			return ""
		}},
		{name: sLeft, step: func(t *mTurn, st *mStep) string {
			if !st.first.leave {
				return ""
			}
			was := st.before
			if st.first.pays {
				was.oweReset = false
			}
			if st.sent || st.after != was {
				return at(st) + " left a row and wrote it, or remembered it"
			}
			return ""
		}},
		{name: sProved, step: func(t *mTurn, st *mStep) string {
			f := st.facts
			if !st.sent || st.last.write != writeOwn {
				return ""
			}
			switch {
			case !f.sealed:
				return at(st) + " signed with no seal it may use"
			case !st.published:
				return at(st) + " signed where the den holds another identity"
			case f.kept.OweOff && st.mode != modeOn:
				return at(st) + " wrote its key with an off owed"
			case st.first.class != rowOn && !wantsOn(f) && st.mode != modeOn:
				return at(st) + " wrote its key at a den it keeps apart"
			}
			return ""
		}},
		{name: sWaitingSeal, step: func(t *mTurn, st *mStep) string {
			if st.sent && st.last.write == writeOwn && st.seal == t.next.devs[st.d].dens[st.x].flagged {
				return at(st) + " sealed a copy with it"
			}
			return ""
		}},
		{name: sResetKey, turn: func(t *mTurn) string {
			for _, r := range t.resets {
				if !r.made {
					return devNames[r.d] + "'s Reset link made no key"
				}
				if !r.newest {
					return devNames[r.d] + "'s Reset link made a key that doesn't outrank"
				}
			}
			return ""
		}},
	}
}

// comesToRest holds however a den has moved: once it makes no further
// move, the passes end, so no row it serves is written in a loop.
func comesToRest() mSentence {
	return mSentence{name: sComesToRest, state: func(r *mRules, s *mState) string {
		if _, ok := s.settle(r); !ok {
			return "the passes don't end"
		}
		return ""
	}}
}

// in reports whether an install is signed in to a den and connected, as
// the den has it too.
func (s *mState) in(d, x int) bool {
	j := &s.devs[d].dens[x]
	return j.state == jIn && j.up && s.dens[x].in[d]
}

// maySign reports whether a connected install may sign at a den, and the
// den holds its identity.
func (s *mState) maySign(d, x int) bool {
	j := &s.devs[d].dens[x]
	return s.in(d, x) && j.kept.kept().maySign(j.seal != 0) && s.dens[x].identity == j.seal
}

// honestSentences hold where no den moved alone and nobody holds a lost
// device, of states where the passes have nothing left to do.
func honestSentences() []mSentence {
	return []mSentence{
		{name: sOneKey, rest: func(r *mRules, s *mState) string {
			if s.bent {
				return ""
			}
			for x := range s.dens {
				row := s.dens[x].row
				for d := 0; d < mLost; d++ {
					dev, j := &s.devs[d], &s.devs[d].dens[x]
					if dev.answer == mUnset || !s.maySign(d, x) || !row.opens(j.seal) {
						continue
					}
					if dev.key != row.key || dev.count != row.copyCount {
						return fmt.Sprintf("%s opens %s's copy and holds another key", devNames[d], denNames[x])
					}
				}
			}
			return ""
		}},
		reaches(true),
	}
}

// reaches is Reset link's reach: once a den the pressing install is in and
// doesn't keep apart is connected and the passes are done, its row isn't
// as it was at the press with a proof of another key. whole asks it only
// of a press that ran to its end.
func reaches(whole bool) mSentence {
	return mSentence{name: sReaches, rest: func(r *mRules, s *mState) string {
		if s.bent {
			return ""
		}
		for d := 0; d < mLost; d++ {
			dev := &s.devs[d]
			if dev.resetKey == 0 || dev.key != dev.resetKey || dev.proc.kind != pNone || (whole && !dev.whole) {
				continue
			}
			for x := range s.dens {
				j, row := &dev.dens[x], s.dens[x].row
				if s.in(d, x) && !j.kept.kept().keptApart(dev.answer == mOn) && row.rev == j.resetRev && row.key != 0 && row.key != dev.key {
					return fmt.Sprintf("%s still shows the proof it did when %s pressed Reset link", denNames[x], devNames[d])
				}
			}
		}
		return ""
	}}
}

// oneKey says why the member's installs aren't settled, or nothing: every
// install in a den holds one key, and every den any of them is in shows
// it, or is off.
func oneKey(s *mState) string {
	var key int8
	var count int64
	for d := 0; d < mLost; d++ {
		dev := &s.devs[d]
		in := false
		for x := range dev.dens {
			in = in || dev.dens[x].state == jIn
		}
		if !in {
			continue
		}
		if dev.key == 0 {
			return devNames[d] + " holds no key"
		}
		if key != 0 && (dev.key != key || dev.count != count) {
			return devNames[d] + " holds another key"
		}
		key, count = dev.key, dev.count
	}
	for x := range s.dens {
		den := &s.dens[x]
		ours := false
		for d := 0; d < mLost; d++ {
			ours = ours || s.devs[d].dens[x].state == jIn
		}
		if !ours || !den.member || (den.row.rev > 0 && !den.row.linked) {
			continue
		}
		if den.row.key != key {
			return denNames[x] + " doesn't show the key"
		}
	}
	return ""
}

// known says where a key whoever holds the lost device has shows, on a
// row or in an install, or nothing.
func known(s *mState) string {
	for d := 0; d < mLost; d++ {
		if k := s.devs[d].key; k != 0 && s.keys[k].known {
			return devNames[d] + " holds a key whoever holds the lost device has"
		}
	}
	for x := range s.dens {
		if k := s.dens[x].row.key; k != 0 && s.keys[k].known && s.dens[x].member {
			return denNames[x] + " shows a key whoever holds the lost device has"
		}
	}
	return ""
}

// startedOver reports whether Start over everywhere was pressed and has
// finished at every den its install is in.
func startedOver(s *mState) bool {
	if s.pressed == 0 {
		return false
	}
	d := int(s.pressed) - 1
	return !s.waits(d) && s.devs[d].proc.kind == pNone
}

// holderOut reports whether whoever holds the lost device is signed in to
// no den an install of the member's is in.
func holderOut(s *mState) bool {
	for x := range s.dens {
		if !s.dens[x].in[mLost] {
			continue
		}
		for d := 0; d < mLost; d++ {
			if s.devs[d].dens[x].state != jNone && s.devs[d].dens[x].state != jGone {
				return false
			}
		}
	}
	return true
}

// signedIn reports whether every install of the member's is signed in
// again wherever it was: connected, with the den's seal, and nothing
// waiting or partway.
func signedIn(s *mState) bool {
	for d := 0; d < mLost; d++ {
		dev := &s.devs[d]
		if dev.proc.kind != pNone {
			return false
		}
		for x := range dev.dens {
			j := &dev.dens[x]
			if j.state == jNone || j.state == jGone {
				continue
			}
			if !s.in(d, x) || j.seal != s.dens[x].seal || j.kept.startOver {
				return false
			}
		}
	}
	return true
}

// shutOut is what Start over everywhere comes to. Once it has finished at
// every den, whoever holds the lost device is signed in to none of the
// member's dens and every install is signed in again: with press and
// settled, where the installs' passes end on one key, Reset link on any of
// them leaves every install and row on one key the holder hasn't. Without
// settled, the press comes as soon as the installs are signed in again;
// without press, the same is asked with no Reset link pressed at all.
func shutOut(press, settled bool) mSentence {
	name := sShutOut
	switch {
	case !press:
		name = sShutOutNoPress
	case !settled:
		name = sShutOutUnsettled
	}
	pressed := func(r *mRules, s mState) string {
		for d := 0; d < mLost; d++ {
			next := s
			m := &mRun{r: r}
			if !m.apply(&next, mMove{op: opReset, d: int8(d)}) {
				continue
			}
			ends, ok := next.settle(r)
			if !ok {
				return fmt.Sprintf("after %s's Reset link, the passes don't end", devNames[d])
			}
			for _, last := range ends {
				if why := known(&last); why != "" {
					return fmt.Sprintf("after %s's Reset link, %s", devNames[d], why)
				}
				if why := oneKey(&last); why != "" && settled {
					return fmt.Sprintf("after %s's Reset link, %s", devNames[d], why)
				}
			}
		}
		return ""
	}
	return mSentence{name: name, state: func(r *mRules, s *mState) string {
		if !startedOver(s) || !holderOut(s) || !signedIn(s) {
			return ""
		}
		if press && !settled {
			return pressed(r, *s)
		}
		ends, ok := s.settle(r)
		if !ok {
			return "the passes don't end"
		}
		for _, end := range ends {
			if !press {
				if why := known(&end); why != "" {
					return why
				}
				continue
			}
			if oneKey(&end) != "" {
				continue
			}
			if why := pressed(r, end); why != "" {
				return why
			}
		}
		return ""
	}}
}

// noReturn holds of a den that keeps to the protocol while another moves
// alone: once the passes are done it shows no key Reset link replaced.
// ahead asks it of every way the passes can end from each state, and not
// only of the states the search meets at rest.
func noReturn(x int8, ahead bool) mSentence {
	shows := func(s *mState) string {
		if k := s.dens[x].row.key; k != 0 && s.keys[k].retired {
			return denNames[x] + " shows a key Reset link replaced"
		}
		return ""
	}
	if !ahead {
		return mSentence{name: sNoReturn, rest: func(r *mRules, s *mState) string { return shows(s) }}
	}
	return mSentence{name: sNoReturn, state: func(r *mRules, s *mState) string {
		ends, ok := s.settle(r)
		if !ok {
			return "the passes don't end"
		}
		for i := range ends {
			if why := shows(&ends[i]); why != "" {
				return why
			}
		}
		return ""
	}}
}

// the is a sentence by its name.
func the(name string) mSentence {
	for _, sn := range append(append(theSentences(), honestSentences()...), comesToRest(), noReturn(nY, false)) {
		if sn.name == name {
			return sn
		}
	}
	panic("no sentence is named " + name)
}

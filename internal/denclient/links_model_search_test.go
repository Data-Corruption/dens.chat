package denclient

import (
	"fmt"
	"testing"
)

// The model's search: the moves of a scene played in every order to a
// depth, from one state, each state met once, with the sentences checked
// after every move.

// mTurn is a move as played: the states before and after, each decision
// made in it, and each reset.
type mTurn struct {
	prev, next *mState
	mv         mMove
	steps      []mStep
	resets     []mReset
}

// mSentence is a sentence of states.md as a check, which answers what broke
// it, or nothing: on a decision, on a move, on a state the search meets,
// and on one where the passes have nothing left to do.
type mSentence struct {
	name  string
	step  func(t *mTurn, st *mStep) string
	turn  func(t *mTurn) string
	state func(r *mRules, s *mState) string
	rest  func(r *mRules, s *mState) string
}

// mScene is a search: where it starts, the moves it plays, how deep, the
// rules it plays by and the sentences it checks.
type mScene struct {
	start mState
	moves []mMove
	depth int
	rules *mRules
	say   []mSentence
	// most bounds the states met, past which the search fails.
	most int
}

// mFound is a sentence broken, with why and the moves that led there.
type mFound struct {
	sentence, why string
	moves         []mMove
}

func (f mFound) String() string {
	return fmt.Sprintf("%q broke: %s%s", f.sentence, f.why, trace(f.moves))
}

// check runs the sentences over a move, and over the state it led to where
// that is new.
func check(say []mSentence, r *mRules, t *mTurn, fresh bool, found func(name, why string)) {
	for _, sn := range say {
		if sn.step != nil {
			for i := range t.steps {
				if why := sn.step(t, &t.steps[i]); why != "" {
					found(sn.name, why)
				}
			}
		}
		if sn.turn != nil {
			if why := sn.turn(t); why != "" {
				found(sn.name, why)
			}
		}
		if !fresh {
			continue
		}
		if sn.state != nil {
			if why := sn.state(r, t.next); why != "" {
				found(sn.name, why)
			}
		}
		if sn.rest != nil && t.next.quiet(r) {
			if why := sn.rest(r, t.next); why != "" {
				found(sn.name, why)
			}
		}
	}
}

// search plays the scene, and returns the first break of each sentence,
// by the fewest moves, and how many states it met.
func (sc *mScene) search(t *testing.T) (map[string]mFound, int) {
	t.Helper()
	type node struct {
		parent int32
		mv     mMove
	}
	type at struct {
		s  mState
		id int32
	}
	nodes := []node{{parent: -1}}
	met := map[[2]uint64]int32{sc.start.sum(): 0}
	level := []at{{sc.start, 0}}
	path := func(id int32, mv mMove) []mMove {
		moves := []mMove{mv}
		for ; nodes[id].parent >= 0; id = nodes[id].parent {
			moves = append([]mMove{nodes[id].mv}, moves...)
		}
		return moves
	}
	found := map[string]mFound{}
	most := sc.most
	if most == 0 {
		most = 400000
	}
	for depth := 0; depth < sc.depth && len(level) > 0; depth++ {
		var next []at
		for _, cur := range level {
			for _, mv := range sc.moves {
				s := cur.s
				m := &mRun{r: sc.rules}
				if !m.apply(&s, mv) || s == cur.s {
					continue
				}
				sum := s.sum()
				_, seen := met[sum]
				check(sc.say, sc.rules, &mTurn{prev: &cur.s, next: &s, mv: mv, steps: m.steps, resets: m.resets}, !seen, func(name, why string) {
					if _, ok := found[name]; !ok {
						found[name] = mFound{sentence: name, why: why, moves: path(cur.id, mv)}
					}
				})
				if seen {
					continue
				}
				id := int32(len(nodes))
				nodes = append(nodes, node{cur.id, mv})
				met[sum] = id
				if len(nodes) > most {
					t.Fatalf("the search met more than %d states at depth %d", most, depth+1)
				}
				next = append(next, at{s, id})
			}
		}
		level = next
	}
	return found, len(nodes)
}

// holds runs a scene and fails on any sentence broken.
func (sc *mScene) holds(t *testing.T) {
	t.Helper()
	found, states := sc.search(t)
	for _, sn := range sc.say {
		if f, ok := found[sn.name]; ok {
			t.Errorf("%v", f)
		}
	}
	t.Logf("%d states to depth %d, %d sentences", states, sc.depth, len(sc.say))
}

// breaks runs a scene and fails unless the sentence named breaks, and
// returns how.
func (sc *mScene) breaks(t *testing.T, name string) mFound {
	t.Helper()
	found, states := sc.search(t)
	f, ok := found[name]
	if !ok {
		t.Fatalf("%q held over %d states to depth %d", name, states, sc.depth)
	}
	t.Logf("%d states: %v", states, f)
	return f
}

// play plays moves from a state by the rules, failing where one can't be
// made or a sentence breaks, and returns where they end.
func play(t *testing.T, r *mRules, s mState, say []mSentence, moves ...mMove) mState {
	t.Helper()
	s, found := playOn(t, r, s, say, moves...)
	for _, f := range found {
		t.Errorf("%v", f)
	}
	return s
}

// playOn is play, returning the sentences broken rather than failing on
// them.
func playOn(t *testing.T, r *mRules, s mState, say []mSentence, moves ...mMove) (mState, []mFound) {
	t.Helper()
	var found []mFound
	for i, mv := range moves {
		prev := s
		m := &mRun{r: r}
		if !m.apply(&s, mv) {
			t.Fatalf("move %d can't be made: %s%s", i+1, mv, trace(moves[:i+1]))
		}
		check(say, r, &mTurn{prev: &prev, next: &s, mv: mv, steps: m.steps, resets: m.resets}, true, func(name, why string) {
			found = append(found, mFound{sentence: name, why: why, moves: moves[:i+1]})
		})
	}
	return s, found
}

// rested plays passes until none changes anything, and fails where they
// can end in more than one state.
func rested(t *testing.T, r *mRules, s mState) mState {
	t.Helper()
	ends, ok := s.settle(r)
	if !ok || len(ends) != 1 {
		t.Fatalf("the passes end in %d states", len(ends))
	}
	return ends[0]
}

// The installs and dens, by name.
const (
	dA, dB, dC = int8(0), int8(1), int8(2)
	nX, nY, nZ = int8(0), int8(1), int8(2)
)

func mv(op mOp, d, x int8, a ...int8) mMove {
	out := mMove{op: op, d: d, x: x}
	if len(a) > 0 {
		out.a = a[0]
	}
	return out
}

// over is a move for each of some installs at each of some dens.
func over(op mOp, devs, dens []int8, a ...int8) []mMove {
	var out []mMove
	for _, d := range devs {
		for _, x := range dens {
			out = append(out, mv(op, d, x, a...))
		}
	}
	return out
}

func moves(lists ...[]mMove) []mMove {
	var out []mMove
	for _, l := range lists {
		out = append(out, l...)
	}
	return out
}

// linked is a start: each den with the installs named in it, the first of
// them having joined and the rest approved by it, every install answering
// on, and every pass done, so all hold one key under one seal.
func linked(t *testing.T, dens map[int8][]int8) mState {
	t.Helper()
	var s mState
	r := theRules()
	var list []mMove
	answered, in := map[int8]bool{}, map[int8]bool{}
	for x := int8(0); x < mDens; x++ {
		for i, d := range dens[x] {
			switch {
			case i == 0 && in[d]:
				list = append(list, mv(opJoin, d, x, mOn))
			case i == 0:
				list = append(list, mv(opJoin, d, x))
			default:
				list = append(list, mv(opApprove, d, x, dens[x][0]))
			}
			in[d] = true
			if !answered[d] {
				answered[d] = true
				list = append(list, mv(opAnswer, d, 0, mOn))
			}
			list = append(list, mv(opPass, d, x))
		}
	}
	s = play(t, r, s, theSentences(), list...)
	s = rested(t, r, s)
	if why := oneKey(&s); why != "" {
		t.Fatalf("the start isn't linked: %s", why)
	}
	return s
}

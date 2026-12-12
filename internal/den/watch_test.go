package den

import (
	"slices"
	"testing"
	"time"

	"github.com/Data-Corruption/dens.chat/internal/denproto"
)

func TestMoveEntry(t *testing.T) {
	queue := []watchEntry{{id: 1}, {id: 2}, {id: 3}, {id: 4}}
	for _, c := range []struct {
		entry, before string
		want          []int64 // nil where nothing changes
	}{
		{"4", "1", []int64{1, 4, 2, 3}}, // to the top lands second
		{"3", "2", []int64{1, 3, 2, 4}},
		{"2", "", []int64{1, 3, 4, 2}}, // last
		{"1", "3", nil},                // the first doesn't move
		{"2", "3", nil},                // where it is
		{"4", "", nil},
		{"3", "9", nil}, // before no entry
		{"9", "", nil},
		{"x", "", nil},
	} {
		order, ok := moveEntry(queue, c.entry, c.before)
		var got []int64
		for _, e := range order {
			got = append(got, e.id)
		}
		if ok != (c.want != nil) || !slices.Equal(got, c.want) {
			t.Errorf("moving %s before %q gave %v, %t", c.entry, c.before, got, ok)
		}
	}
	if queue[1].id != 2 {
		t.Fatal("a move changed the queue it was given")
	}
}

func TestRoomPosition(t *testing.T) {
	now := time.Now()
	paused := roomWatch{start: now.Add(-time.Hour)}
	if got := paused.position(5000, now); got != 5000 {
		t.Errorf("a paused room counted on to %d", got)
	}
	playing := roomWatch{playing: true, start: now.Add(-1500 * time.Millisecond)}
	if got := playing.position(5000, now); got != 6500 {
		t.Errorf("a playing room at %d", got)
	}
	// A change made after the time asked of never counts back.
	if got := playing.position(5000, now.Add(-time.Hour)); got != 5000 {
		t.Errorf("a room counted back to %d", got)
	}
	if got := playing.position(denproto.MaxWatchPosition-100, now); got != denproto.MaxWatchPosition {
		t.Errorf("a room past its bound at %d", got)
	}
}

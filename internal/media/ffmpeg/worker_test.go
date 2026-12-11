package ffmpeg

import (
	"fmt"
	"strings"
	"testing"
)

// trapSink keeps the traps' reads from being left out.
var trapSink any

// A trap that is a memory bug is reported as one, as wasm2go's translation
// traps: an index or a slice past the module's memory, and an indirect
// call through a table entry past the table, nil, or of another type. Any
// other trap is reported as it always was.
func TestTrapReasonTellsAMemoryBug(t *testing.T) {
	trap := func(f func()) (r any) {
		defer func() { r = recover() }()
		f()
		return nil
	}
	mem := make([]byte, 4)
	table := []any{nil, func(int32) int32 { return 0 }}
	past, zero := 8, 0
	for _, c := range []struct {
		name   string
		f      func()
		memory bool
	}{
		{"an index past memory", func() { trapSink = mem[past] }, true},
		{"a slice past memory", func() { trapSink = mem[past:] }, true},
		{"an entry past the table", func() { trapSink = table[past].(func(int32) int32) }, true},
		{"a nil function pointer", func() { trapSink = table[0].(func(int32) int32) }, true},
		{"a function of another type", func() { trapSink = table[1].(func(int32, int32) int32) }, true},
		{"unreachable", func() { panic("unreachable") }, false},
		{"a division by zero", func() { trapSink = past / zero }, false},
		{"proc_exit", func() { panic(exitError{3}) }, false},
	} {
		r := trap(c.f)
		got := trapReason(r)
		if r == nil || strings.HasPrefix(got, memoryTrap) != c.memory || !c.memory && got != fmt.Sprintf("trap: %v", r) {
			t.Errorf("%s: %q", c.name, got)
		}
	}
}

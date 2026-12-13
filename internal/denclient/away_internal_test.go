package denclient

import (
	"context"
	"encoding/json"
	"testing"

	"github.com/Data-Corruption/dens.chat/internal/denproto"
)

// A den's word that it keeps Away reaches the page in its den.updated, as
// it reaches the view: the page holding a call shows Away by the last
// one it heard, and takes a den.updated that leaves it out as a den that
// keeps none.
func TestADenUpdatedTellsThePageOfAway(t *testing.T) {
	parallel(t)
	o := readOlderDen(t)
	c, m, _ := olderConn(t, o)
	ctx := context.Background()
	den := o.Ready.Den.ID.String()
	for i, away := range []bool{true, false, true} {
		d := o.Ready.Den
		d.Away = away
		e, err := denproto.NewEvent(denproto.EventDenUpdated, uint64(40+i), d)
		if err != nil {
			t.Fatal(err)
		}
		out, ok, err := c.apply(ctx, e)
		if !ok || err != nil {
			t.Fatalf("a den.updated with away %t: %t, %v", away, ok, err)
		}
		var page struct {
			Away bool `json:"away"`
		}
		if err := json.Unmarshal(out.D, &page); err != nil {
			t.Fatal(err)
		}
		v, err := m.View(den)
		if err != nil {
			t.Fatal(err)
		}
		if page.Away != away || v.Away != away {
			t.Errorf("a den.updated with away %t: the page's says %t, and the view %t", away, page.Away, v.Away)
		}
	}
}

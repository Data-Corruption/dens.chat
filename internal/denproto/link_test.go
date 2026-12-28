package denproto

import (
	"bytes"
	"encoding/json"
	"os"
	"testing"
)

// linkVector is testdata/link.json: what two devices and a den of
// different versions must make alike of one code's secret.
type linkVector struct {
	About       string `json:"about"`
	Secret      Bytes  `json:"secret"`
	Den         Bytes  `json:"den"`
	KeyID       Bytes  `json:"key_id"`
	Nonce       Bytes  `json:"nonce"`
	ExchangeKey Bytes  `json:"exchange_key"`
	Label       string `json:"label"`
	Typed       string `json:"typed"`
	Ticket      Bytes  `json:"ticket"`
	TicketHash  Bytes  `json:"ticket_hash"`
	Open        Bytes  `json:"open"`
	Context     Bytes  `json:"context"`
	LinkKey     Bytes  `json:"link_key"`
	Confirm     Bytes  `json:"confirm"`
}

func TestLinkFormats(t *testing.T) {
	b, err := os.ReadFile("testdata/link.json")
	if err != nil {
		t.Fatal(err)
	}
	var v linkVector
	if err := json.Unmarshal(b, &v); err != nil {
		t.Fatal(err)
	}
	ticket, err := LinkTicket(v.Secret, v.Den)
	if err != nil {
		t.Fatal(err)
	}
	key, err := LinkKey(v.ExchangeKey, v.Secret)
	if err != nil {
		t.Fatal(err)
	}
	confirm, err := LinkConfirm(key, v.Label)
	if err != nil {
		t.Fatal(err)
	}
	for name, c := range map[string][2]Bytes{
		"ticket":           {ticket, v.Ticket},
		"ticket's hash":    {Hash(ticket), v.TicketHash},
		"opening":          {LinkOpenMessage(v.Den, v.KeyID, v.Nonce, v.TicketHash), v.Open},
		"exchange context": {LinkExchangeContext(v.Den, v.KeyID), v.Context},
		"link key":         {key, v.LinkKey},
		"confirmation":     {confirm, v.Confirm},
	} {
		if !bytes.Equal(c[0], c[1]) {
			t.Errorf("the %s is %s, not %s", name, c[0], c[1])
		}
	}
	if got := FormatRecoveryCode(v.Secret); got != v.Typed {
		t.Errorf("the secret is typed %s, not %s", got, v.Typed)
	}
}

// Each value depends on all it's made from, so a ticket opens nothing at
// another den, and a den that lacks the secret, runs another exchange or
// changes the name makes no confirmation that passes.
func TestLinkBindsWhatItsMadeFrom(t *testing.T) {
	secret, den, x := Random(LinkSecretSize), Random(IDSize), Random(DMKeySize)
	ticket, _ := LinkTicket(secret, den)
	if other, _ := LinkTicket(secret, Random(IDSize)); Equal(ticket, other) {
		t.Error("a ticket is the same at another den")
	}
	key, _ := LinkKey(x, secret)
	confirm, _ := LinkConfirm(key, "phone")
	for name, c := range map[string]struct {
		x, secret []byte
		label     string
	}{
		"another secret":   {x, Random(LinkSecretSize), "phone"},
		"another exchange": {Random(DMKeySize), secret, "phone"},
		"another name":     {x, secret, "phone2"},
	} {
		k, err := LinkKey(c.x, c.secret)
		if err != nil {
			t.Fatal(err)
		}
		if got, _ := LinkConfirm(k, c.label); Equal(got, confirm) {
			t.Errorf("%s confirms alike", name)
		}
	}
	if _, err := LinkKey(make([]byte, DMKeySize), secret); err == nil {
		t.Error("a link key from no exchange")
	}
	if _, err := LinkKey(x, nil); err == nil {
		t.Error("a link key with no secret")
	}
	if _, err := LinkTicket(nil, den); err == nil {
		t.Error("a ticket with no secret")
	}
}

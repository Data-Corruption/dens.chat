package types

import (
	"encoding/json"
	"testing"
)

// A configuration an earlier release kept has no answer to linking, which
// reads as none given; once given, it reads back as given, false too.
func TestLinkingReadsUnansweredUntilGiven(t *testing.T) {
	released := `{"logLevel":"warn","updateNotifications":true,"backgroundUpdateChecks":true,"lastUpdateCheck":"0001-01-01T00:00:00Z",` +
		`"updateCheckSource":"","latestUpdateVersion":"","lastShutdownVersion":"v1.18.0","relayID":"00112233445566778899aabbccddeeff"}`
	var cfg Configuration
	if err := json.Unmarshal([]byte(released), &cfg); err != nil {
		t.Fatal(err)
	}
	if cfg.Linking != nil {
		t.Fatalf("a v1.18 configuration answered linking: %v", *cfg.Linking)
	}
	off := false
	cfg.Linking = &off
	data, err := json.Marshal(cfg)
	if err != nil {
		t.Fatal(err)
	}
	var back Configuration
	if err := json.Unmarshal(data, &back); err != nil {
		t.Fatal(err)
	}
	if back.Linking == nil || *back.Linking {
		t.Errorf("an answer of off read back as %v", back.Linking)
	}
}

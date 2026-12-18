package host

import (
	"context"
	"slices"
	"strings"
	"time"
	"unicode"
)

// The computer's sound, which Relay plays on another of the member's
// devices: the shortcut helper reads it, since it runs in the
// desktop session where the sound plays. Windows reads its default
// output's loopback through WASAPI, and Linux its default output's
// monitor over PulseAudio's protocol, which PipeWire speaks too. Each
// follows the default output as it changes, and opens again when its
// device goes. CaptureSound is the seam:
//
//	CaptureSound(ctx, take, problem) error
//
// reads until ctx ends, handing take each piece as the system gives it:
// frames of 16-bit stereo, interleaved, at a rate, the slice good only
// until take returns. problem hears why nothing reads, as each try to
// open fails, and "" as one succeeds. It returns nil as ctx ends, and
// errors.ErrUnsupported where nothing on the system can read it, as on
// Android.

// One app's sound, which a screen share carries where the browser shares
// none: the helper reads it too, on Linux each of the app's playback
// streams over PulseAudio's protocol, and on Windows its processes'
// loopback through WASAPI. An app is the name it plays under, its
// application's name on Linux and its executable's on Windows, as
// SoundAppName writes it, with everything that plays under that name. The
// seam is two more functions:
//
//	WatchSoundApps(ctx, apps) error
//	CaptureApp(ctx, name, take, problem) error
//
// WatchSoundApps hands apps the names of the apps playing sound now, as
// SoundAppNames orders them, and again as they change, until ctx ends.
// CaptureApp reads everything that plays under name until ctx ends,
// handing take its sound mixed, as CaptureSound does the computer's, at
// 48 kHz, and nothing while nothing plays under it; problem hears why
// nothing reads, and "" once something could. Each returns nil as ctx
// ends, and errors.ErrUnsupported where nothing on the system can do it.
//
// A name is another program's word: it goes to take's caller only through
// apps, and never into an error, a problem or a log. And no sound but the
// app's reaches take: a capture that can't tell whose sound it holds
// hands on none of it.

const (
	// soundRate is the rate every capture asks its system for, which
	// converts to it from the output's, so the page's player steps between
	// like rates and needs no filter of its own.
	soundRate = 48000
	// MostSoundApps is how many apps a list names at most.
	MostSoundApps = 32
	// soundAppRunes is how long an app's name is at most.
	soundAppRunes = 64
)

// SoundAppName is the name an app is listed and picked by, from the one
// it plays under: without control characters, its space runs each one
// space, cut to 64 characters; "" for one with no name left, which isn't
// listed. Two programs whose names come out alike are one app.
func SoundAppName(raw string) string {
	var b strings.Builder
	n, space := 0, false
	for _, r := range raw {
		switch {
		case unicode.IsSpace(r):
			space = n > 0
			continue
		case r == unicode.ReplacementChar || unicode.IsControl(r):
			continue
		}
		if space {
			if n+2 > soundAppRunes {
				break
			}
			b.WriteByte(' ')
			n++
			space = false
		}
		if n >= soundAppRunes {
			break
		}
		b.WriteRune(r)
		n++
	}
	return b.String()
}

// SoundAppNames is a list of apps from the names they play under: each as
// SoundAppName writes it, once, in order, the first MostSoundApps of them.
func SoundAppNames(raw []string) []string {
	out := make([]string, 0, min(len(raw), MostSoundApps))
	seen := make(map[string]bool, min(len(raw), MostSoundApps))
	for _, r := range raw {
		if name := SoundAppName(r); name != "" && !seen[name] {
			seen[name] = true
			out = append(out, name)
		}
	}
	slices.SortFunc(out, func(a, b string) int {
		if c := strings.Compare(strings.ToLower(a), strings.ToLower(b)); c != 0 {
			return c
		}
		return strings.Compare(a, b)
	})
	return out[:min(len(out), MostSoundApps)]
}

// soundPause waits before trying the sound again, or until ctx ends.
func soundPause(ctx context.Context, d time.Duration) {
	t := time.NewTimer(d)
	defer t.Stop()
	select {
	case <-ctx.Done():
	case <-t.C:
	}
}

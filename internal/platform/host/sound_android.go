package host

import (
	"context"
	"errors"
)

// CaptureSound reads nothing on Android: the phone plays a relay, and
// never shares its own sound.
func CaptureSound(context.Context, func([]int16, int), func(string)) error {
	return errors.ErrUnsupported
}

// WatchSoundApps lists nothing on Android, and CaptureApp reads nothing:
// the phone shares no screen.
func WatchSoundApps(context.Context, func([]string)) error { return errors.ErrUnsupported }

func CaptureApp(context.Context, string, func([]int16, int), func(string)) error {
	return errors.ErrUnsupported
}

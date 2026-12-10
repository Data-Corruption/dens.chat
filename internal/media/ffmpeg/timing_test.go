package ffmpeg_test

import (
	"context"
	"image"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/Data-Corruption/dens.chat/internal/denproto"
	"github.com/Data-Corruption/dens.chat/internal/media"
	"github.com/Data-Corruption/dens.chat/internal/media/ffmpeg"
)

// TestTimeAVideosEmoji times what a video's emoji takes on the machine it
// runs on, a phone's among them: the frames job, then the fit to the 512
// KiB a den takes, for each clip here and each that DENS_TIME_FRAMES_MORE
// lists, as a phone's own videos, which testdata is too small to hold. The
// test binary is its own worker, so the binary and testdata beside it are
// all a phone needs:
//
//	GOOS=android GOARCH=arm64 go test -c -o frames.test ./internal/media/ffmpeg
//	DENS_TIME_FRAMES=1 ./frames.test -test.run TimeAVideosEmoji -test.v
func TestTimeAVideosEmoji(t *testing.T) {
	if os.Getenv("DENS_TIME_FRAMES") != "1" {
		t.Skip("DENS_TIME_FRAMES=1 times a video's emoji")
	}
	ctx := context.Background()
	r := ffmpeg.TestRunner(nil)
	names := []string{"late-sound.mp4", "late-sound.mkv", "with-gps.mp4", "with-gps.mov", "grain-60fps.mp4"}
	for i, name := range names {
		names[i] = filepath.Join("testdata", name)
	}
	names = append(names, filepath.SplitList(os.Getenv("DENS_TIME_FRAMES_MORE"))...)
	for _, name := range names {
		var in ffmpeg.Buffer
		if filepath.Base(name) == "late-sound.mkv" {
			// The same clip in Matroska, copied by the module.
			var mp4 ffmpeg.Buffer
			if err := readInto(&mp4, filepath.Join("testdata", "late-sound.mp4")); err != nil {
				t.Fatal(err)
			}
			if _, err := r.Strip(ctx, &mp4, &in, "matroska"); err != nil {
				t.Fatal(err)
			}
		} else if err := readInto(&in, name); err != nil {
			t.Fatal(err)
		}
		start := time.Now()
		v, err := media.ReadVideo(ctx, r, &in, denproto.MaxEmojiSide)
		job := time.Since(start)
		if err != nil {
			t.Errorf("%s: %v, after %v", name, err, job)
			continue
		}
		side := 0
		start = time.Now()
		gif, err := media.Fit(image.Rect(0, 0, v.Width, v.Height), denproto.DefaultAnimatedEmojiSize, func(p media.AnimatedPicture) ([]byte, error) {
			side = max(p.Width, p.Height)
			return v.GIF(ctx, p)
		})
		fit := time.Since(start)
		t.Logf("%s (%d KiB): the job %.2f s, %d frames of %d × %d; the fit %.2f s, %d pixels, %d KiB, %v",
			filepath.Base(name), in.Size()>>10, job.Seconds(), v.Frames(), v.Width, v.Height, fit.Seconds(), side, len(gif)>>10, err)
	}
}

func readInto(b *ffmpeg.Buffer, path string) error {
	data, err := os.ReadFile(path)
	if err != nil {
		return err
	}
	_, err = b.WriteAt(data, 0)
	return err
}

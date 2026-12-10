package ffmpeg

import (
	"bytes"
	"context"
	"encoding/binary"
	"errors"
	"image"
	"image/jpeg"
	"testing"
)

// frameRecord is one of Frames' records, read back.
type frameRecord struct {
	width, height int
	us            int64
	pixels        []byte
}

// readFrames splits what Frames wrote into its records.
func readFrames(t *testing.T, data []byte) []frameRecord {
	t.Helper()
	var out []frameRecord
	for off := 0; off < len(data); {
		if len(data)-off < FrameHeader {
			t.Fatalf("a header cut short at %d", off)
		}
		w, h := int(binary.LittleEndian.Uint32(data[off:])), int(binary.LittleEndian.Uint32(data[off+4:]))
		us := int64(binary.LittleEndian.Uint64(data[off+8:]))
		off += FrameHeader
		if len(data)-off < w*h*4 {
			t.Fatalf("pixels cut short at %d", off)
		}
		out = append(out, frameRecord{w, h, us, data[off : off+w*h*4]})
		off += w * h * 4
	}
	return out
}

var emojiFrames = FrameLimits{MaxSide: 128, FPS: 15, MaxFrames: 150, MaxUS: 10_000_000, MaxWork: 1 << 28}

// Frames hands out a video's frames upright, scaled to fit the side asked
// for, the first at 0 and at most one in each fifteenth of a second after
// it, each opaque.
func TestFramesHandsOutAVideosFramesUpright(t *testing.T) {
	r := newRunner(t)
	cases := []struct {
		name          string
		frames        int
		width, height int
		skip          bool
	}{
		// A second at 30 frames a second, 160 × 120.
		{"late-sound.mp4", 15, 128, 96, false},
		// An iPhone's four seconds at 30, stored 568 × 320 and turned.
		{"with-gps.mov", 60, 72, 128, false},
		// Half a second at 60, of which every fourth frame is kept.
		{"quick-60fps.mp4", 8, 128, 96, true},
	}
	if raceOn {
		cases = cases[:1]
	}
	for _, c := range cases {
		out := &memFile{}
		f, err := r.Frames(context.Background(), load(t, c.name), out, emojiFrames)
		if err != nil {
			t.Fatalf("%s: %v", c.name, err)
		}
		if f.Frames != c.frames || f.Width != c.width || f.Height != c.height || f.Longer || f.Heavy || f.Decoded < f.Frames || f.Skip != c.skip {
			t.Fatalf("%s: %+v", c.name, f)
		}
		recs := readFrames(t, out.data)
		if len(recs) != f.Frames {
			t.Fatalf("%s: %d records for %d frames", c.name, len(recs), f.Frames)
		}
		for i, rec := range recs {
			if rec.width != f.Width || rec.height != f.Height {
				t.Fatalf("%s: frame %d is %d × %d", c.name, i, rec.width, rec.height)
			}
			// Each runs at a multiple of 15 frames a second, so the
			// frames kept are a fifteenth of a second apart.
			if i == 0 && rec.us != 0 || i > 0 && (rec.us-recs[i-1].us < 60_000 || rec.us-recs[i-1].us > 73_334) {
				t.Fatalf("%s: frame %d at %d µs, after %d", c.name, i, rec.us, recs[max(i-1, 0)].us)
			}
			for p := 3; p < len(rec.pixels); p += 4 {
				if rec.pixels[p] != 0xFF {
					t.Fatalf("%s: frame %d isn't opaque", c.name, i)
				}
			}
		}
		// The first frame is the poster, turned the same way, and not as
		// it would be turned half round.
		var poster memFile
		if _, err := r.Poster(context.Background(), load(t, c.name), &poster, 128, 2); err != nil {
			t.Fatal(err)
		}
		img, err := jpeg.Decode(bytes.NewReader(poster.data))
		if err != nil || img.Bounds() != image.Rect(0, 0, f.Width, f.Height) {
			t.Fatalf("%s: the poster: %v %v", c.name, img.Bounds(), err)
		}
		same, turned := 0, 0
		for y := range f.Height {
			for x := range f.Width {
				r, g, b, _ := img.At(x, y).RGBA()
				p := recs[0].pixels[4*(y*f.Width+x):]
				q := recs[0].pixels[4*((f.Height-1-y)*f.Width+f.Width-1-x):]
				for ch, v := range []uint32{r >> 8, g >> 8, b >> 8} {
					same += abs(int(v) - int(p[ch]))
					turned += abs(int(v) - int(q[ch]))
				}
			}
		}
		if n := f.Width * f.Height * 3; same > n*12 || turned < same*2 {
			t.Errorf("%s: the first frame is %d from the poster on average, and %d turned half round", c.name, same/n, turned/n)
		}
	}
}

func abs(n int) int { return max(n, -n) }

// Frames stops at a video that goes on past the frames or the time asked
// for, or whose decoding would take more than allowed, and says so, for
// the host to refuse it; a video it can't decode, and limits out of
// range, are unreadable.
func TestFramesStopsAtItsLimits(t *testing.T) {
	r := newRunner(t)
	ctx := context.Background()
	run := func(l FrameLimits) (Framed, int, error) {
		out := &memFile{}
		f, err := r.Frames(ctx, load(t, "late-sound.mp4"), out, l)
		return f, len(out.data), err
	}
	l := emojiFrames
	l.MaxFrames = 5
	if f, n, err := run(l); err != nil || !f.Longer || f.Frames != 5 || n != 5*(FrameHeader+128*96*4) {
		t.Errorf("past its frames: %+v, %d bytes, %v", f, n, err)
	}
	l = emojiFrames
	l.MaxUS = 400_000
	if f, _, err := run(l); err != nil || !f.Longer || f.Frames != 6 {
		t.Errorf("past its time: %+v %v", f, err)
	}
	// 30 frames of 160 × 120, as the container says, where 20 may decode.
	l = emojiFrames
	l.MaxWork = 20 * 160 * 120
	if f, n, err := run(l); err != nil || !f.Heavy || f.Frames != 0 || n != 0 || f.FitsUS < 600_000 || f.FitsUS > 700_000 {
		t.Errorf("past its work: %+v, %d bytes, %v", f, n, err)
	}
	// A video with no key frame, whose track says it lasts a tenth of what
	// it does: the decoder decodes its 29 pictures and hands none out, so
	// only its packets count against the work, 5 frames' here.
	l = emojiFrames
	l.MaxWork = 5 * 160 * 120
	hidden := &memFile{}
	if f, err := r.Frames(ctx, load(t, "no-key.mp4"), hidden, l); err != nil || !f.Heavy || f.Frames != 0 || f.Decoded != 0 || len(hidden.data) != 0 {
		t.Errorf("pictures decoded and never handed out: %+v, %v", f, err)
	}
	if _, err := r.Frames(ctx, load(t, "vp9.webm"), &memFile{}, emojiFrames); !errors.Is(err, ErrUnreadable) {
		t.Errorf("VP9: %v", err)
	}
	for _, bad := range []FrameLimits{
		{MaxSide: 8, FPS: 15, MaxFrames: 150, MaxUS: 1e7, MaxWork: 1 << 28},
		{MaxSide: 128, FPS: 0, MaxFrames: 150, MaxUS: 1e7, MaxWork: 1 << 28},
		{MaxSide: 128, FPS: 15, MaxFrames: 0, MaxUS: 1e7, MaxWork: 1 << 28},
		{MaxSide: 128, FPS: 15, MaxFrames: 150, MaxUS: 0, MaxWork: 1 << 28},
		{MaxSide: 128, FPS: 15, MaxFrames: 150, MaxUS: 1e7, MaxWork: 0},
	} {
		if _, _, err := run(bad); !errors.Is(err, ErrUnreadable) {
			t.Errorf("%+v: %v", bad, err)
		}
	}
}

package media

import (
	"bytes"
	"context"
	"encoding/binary"
	"errors"
	"image"
	"image/color/palette"
	"image/gif"
	"io"
	"math/rand/v2"
	"strings"
	"testing"

	"github.com/Data-Corruption/dens.chat/internal/media/ffmpeg"
)

// noisyGIF is a GIF whose every pixel changes each frame, which comes out
// large at any side.
func noisyGIF(t *testing.T, w, h, frames int) []byte {
	t.Helper()
	r := rand.New(rand.NewPCG(1, 2))
	g := &gif.GIF{}
	for range frames {
		img := image.NewPaletted(image.Rect(0, 0, w, h), palette.Plan9)
		for j := range img.Pix {
			img.Pix[j] = byte(r.IntN(256))
		}
		g.Image, g.Delay = append(g.Image, img), append(g.Delay, 5)
	}
	var b bytes.Buffer
	if err := gif.EncodeAll(&b, g); err != nil {
		t.Fatal(err)
	}
	return b.Bytes()
}

// The fit takes the first side whose GIF is within the limit, its shape
// kept; one within it at none is refused with what it came out as at the
// smallest; and a part smaller than a side is made at its own size alone.
func TestFitTakesTheFirstSideThatFits(t *testing.T) {
	ctx := context.Background()
	data := noisyGIF(t, 160, 120, 12)
	crop := image.Rect(0, 0, 160, 120)
	sizes := map[int]int{}
	var asked []int
	cropAt := func(p AnimatedPicture) ([]byte, error) {
		asked = append(asked, p.Width)
		return CropAnimation(ctx, data, GIF, p)
	}
	for _, side := range FitSides {
		gif, err := CropAnimation(ctx, data, GIF, AnimatedPicture{Crop: crop, Width: side, Height: side * 3 / 4, MaxSize: 1 << 30})
		if err != nil {
			t.Fatal(err)
		}
		sizes[side] = len(gif)
	}
	if !(sizes[128] > sizes[112] && sizes[112] > sizes[96] && sizes[96] > sizes[64]) {
		t.Fatalf("the sides' sizes: %v", sizes)
	}

	limit := (sizes[112] + sizes[96]) / 2
	got, err := Fit(crop, limit, cropAt)
	res, verr := Verify(io.Discard, bytes.NewReader(got), GIF)
	if err != nil || verr != nil || res.Width != 96 || res.Height != 72 || len(got) > limit || len(asked) != 3 {
		t.Fatalf("at %d: %v %v, %+v, %d bytes, tried %v", limit, err, verr, res, len(got), asked)
	}

	asked = nil
	_, err = Fit(crop, sizes[64]-1, cropAt)
	var fit *FitError
	if !errors.As(err, &fit) || fit.Size != sizes[64] || fit.Max != sizes[64]-1 || !errors.Is(err, ErrAnimationTooLong) || len(asked) != 5 {
		t.Fatalf("under the smallest: %v, tried %v", err, asked)
	}

	asked = nil
	small := image.Rect(10, 10, 60, 40)
	got, err = Fit(small, 1<<20, cropAt)
	if res, _ := Verify(io.Discard, bytes.NewReader(got), GIF); err != nil || res.Width != 50 || res.Height != 30 || len(asked) != 1 {
		t.Fatalf("a small part: %v %+v, tried %v", err, res, asked)
	}
	asked = nil
	if _, err := Fit(small, 16, cropAt); !errors.As(err, &fit) || len(asked) != 1 {
		t.Fatalf("a small part over its limit: %v, tried %v", err, asked)
	}
	if _, err := Fit(image.Rectangle{}, 1<<20, cropAt); !errors.Is(err, ErrNotFramed) {
		t.Fatalf("nothing framed: %v", err)
	}
}

// What a video's GIF shows, from the module's frames: its frames at most
// VideoFPS a second, each shown for its time, upright.
func videoGIF(t *testing.T, name string, want image.Point, frames, ms int) {
	t.Helper()
	ctx := context.Background()
	var in ffmpeg.Input
	if name == "late-sound.mkv" {
		// The same clip in Matroska, which phones' apps also write.
		var mkv ffmpeg.Buffer
		if _, err := ffmpeg.TestRunner(nil).Strip(ctx, moduleFile(t, "late-sound.mp4"), &mkv, "matroska"); err != nil {
			t.Fatal(err)
		}
		in = &mkv
	} else {
		in = moduleFile(t, name)
	}
	v, err := ReadVideo(ctx, ffmpeg.TestRunner(nil), in, 128)
	if err != nil {
		t.Fatalf("%s: %v", name, err)
	}
	if v.Width != want.X || v.Height != want.Y || v.Frames() != frames {
		t.Fatalf("%s: %d frames of %d × %d", name, v.Frames(), v.Width, v.Height)
	}
	data, err := Fit(image.Rect(0, 0, v.Width, v.Height), 512<<10, func(p AnimatedPicture) ([]byte, error) { return v.GIF(ctx, p) })
	if err != nil {
		t.Fatalf("%s: %v", name, err)
	}
	res, err := Verify(io.Discard, bytes.NewReader(data), GIF)
	if err != nil || !res.Animated || res.Width != want.X || res.Height != want.Y {
		t.Fatalf("%s: %+v %v", name, res, err)
	}
	g, err := gif.DecodeAll(bytes.NewReader(data))
	if err != nil {
		t.Fatal(err)
	}
	total := 0
	for _, d := range g.Delay {
		total += d * 10
	}
	// Frames that change nothing join the one before.
	if len(g.Image) > frames || total < ms-20 || total > ms+80 || g.LoopCount != 0 {
		t.Fatalf("%s: %d frames over %d ms, looping %d", name, len(g.Image), total, g.LoopCount)
	}
}

func TestAVideoBecomesAnEmojisGIF(t *testing.T) {
	// A second of 30 frames, at 160 × 120.
	videoGIF(t, "late-sound.mp4", image.Pt(128, 96), 15, 1000)
	videoGIF(t, "late-sound.mkv", image.Pt(128, 96), 15, 1000)
	if raceOn {
		t.Skip("decoding the iPhone's four seconds under the race detector takes a quarter of a minute")
	}
	// An iPhone's four seconds, stored on its side and turned a quarter.
	videoGIF(t, "with-gps.mov", image.Pt(72, 128), 60, 4000)
}

// A video Dens can't make a picture of is refused, saying why: past its
// file's size, its length or the frames it keeps, or the decoding it may
// take, as the container says; with no video in it; or in a codec the
// module doesn't decode, as a WebM is.
func TestAVideoPastItsLimitsIsRefused(t *testing.T) {
	ctx := context.Background()
	m := ffmpeg.TestRunner(nil)
	read := func(name string, l videoLimits) error {
		_, err := readVideo(ctx, m, moduleFile(t, name), 128, l)
		return err
	}
	var large *VideoTooLarge
	if err := read("late-sound.mp4", videoLimits{input: 1000, us: MaxVideoUS, frames: 150, work: maxVideoWork}); !errors.As(err, &large) ||
		large.Size != 35129 || large.Max != 1000 {
		t.Errorf("a file past its size: %v", err)
	}
	var long *VideoTooLong
	if err := read("late-sound.mp4", videoLimits{input: MaxVideoInput, us: 500_000, frames: 150, work: maxVideoWork}); !errors.As(err, &long) ||
		long.US < 1_000_000 || long.US > 1_100_000 || long.Max != 500_000 {
		t.Errorf("a clip past its length: %v", err)
	}
	// Its container says 1.05 seconds, counting its sound, which starts
	// late; its frames are within the second, which is what's held to.
	if err := read("late-sound.mp4", videoLimits{input: MaxVideoInput, us: 1_000_000, frames: 150, work: maxVideoWork}); err != nil {
		t.Errorf("a clip whose sound alone runs past the limit: %v", err)
	}
	// Frames past the limit, in a container that says a little over it.
	if err := read("late-sound.mp4", videoLimits{input: MaxVideoInput, us: 960_000, frames: 150, work: maxVideoWork}); !errors.As(err, &long) ||
		long.US < 1_000_000 || long.US > 1_100_000 || long.Max != 960_000 {
		t.Errorf("a clip a little past its length: %v", err)
	}
	if err := read("late-sound.mp4", videoLimits{input: MaxVideoInput, us: MaxVideoUS, frames: 5, work: maxVideoWork}); !errors.As(err, &long) {
		t.Errorf("a clip past its frames: %v", err)
	}
	var heavy *VideoTooHeavy
	// 30 frames of 160 × 120, where half a second's are allowed.
	if err := read("late-sound.mp4", videoLimits{input: MaxVideoInput, us: MaxVideoUS, frames: 150, work: 15 * 160 * 120}); !errors.As(err, &heavy) ||
		heavy.FitsUS < 490_000 || heavy.FitsUS > 510_000 || heavy.US < 1_000_000 || heavy.Width != 160 || heavy.Height != 120 {
		t.Errorf("a clip past its work: %v", err)
	}
	if !raceOn {
		// Six seconds of 640 × 360 at 60 frames a second, which its
		// container says need half of them decoded, and need all: the work
		// runs out as they decode, at the frame it reached.
		err := read("grain-60fps.mp4", videoLimits{input: MaxVideoInput, us: MaxVideoUS, frames: 150, work: 60_000_000})
		if !errors.As(err, &heavy) || heavy.FitsUS < 4_000_000 || heavy.FitsUS > 4_400_000 || heavy.US != 6_000_000 {
			t.Errorf("a clip whose work runs out as it decodes: %v", err)
		}
	}
	for name, want := range map[string]error{"vp9.webm": ErrVideoKind, "meta.mp4": ErrVideoKind, "tone.mp3": ErrNoVideo} {
		if err := read(name, defaultVideoLimits); !errors.Is(err, want) {
			t.Errorf("%s: %v", name, err)
		}
	}
}

// hostile stands in for a media module that's been taken over: it probes
// as a short H.264 video, and answers the frames job as told.
type hostile struct {
	framed  ffmpeg.Framed
	records []byte
}

func (h *hostile) Probe(context.Context, ffmpeg.Input) (ffmpeg.Probed, error) {
	return ffmpeg.Probed{DurationMS: 1000, Streams: []ffmpeg.Stream{{Type: "video", Codec: "h264", Width: 64, Height: 48, Decoder: true}}}, nil
}

func (h *hostile) Frames(_ context.Context, _ ffmpeg.Input, out ffmpeg.Output, _ ffmpeg.FrameLimits) (ffmpeg.Framed, error) {
	if _, err := out.WriteAt(h.records, 0); err != nil {
		return ffmpeg.Framed{}, &ffmpeg.JobError{Err: ffmpeg.ErrUnreadable, Reason: "Input/output error"}
	}
	return h.framed, nil
}

// record is a frame as the module writes one.
func record(w, h int, us int64, pixels int) []byte {
	b := binary.LittleEndian.AppendUint32(nil, uint32(w))
	b = binary.LittleEndian.AppendUint32(b, uint32(h))
	b = binary.LittleEndian.AppendUint64(b, uint64(us))
	return append(b, make([]byte, pixels)...)
}

// What the module answers is checked before any of it is used, and an
// answer that isn't what was asked for is refused, never repaired: too many
// frames, frames of sizes that differ or past the side asked for, pixels
// cut short, times out of order, closer than the frames a second asked for
// or past the limit, and more bytes than the frames allowed could take.
func TestTheModulesFramesAreChecked(t *testing.T) {
	ctx := context.Background()
	l := videoLimits{input: MaxVideoInput, us: 1_000_000, frames: 4, work: maxVideoWork}
	const w, h = 32, 24
	px := w * h * 4
	frame := func(us int64) []byte { return record(w, h, us, px) }
	join := func(parts ...[]byte) []byte { return bytes.Join(parts, nil) }
	good := ffmpeg.Framed{Frames: 3, Width: w, Height: h}
	// A video of 30 frames a second, every other frame, as its times come.
	ok := join(frame(0), frame(66_667), frame(133_333))
	v, err := readVideo(ctx, &hostile{framed: good, records: ok}, &ffmpeg.Buffer{}, 64, l)
	if err != nil || v.Frames() != 3 || v.Width != w || v.Height != h || v.ms[0] != 70 || v.ms[1] != 60 || v.ms[2] != 70 {
		t.Fatalf("a good answer: %v %+v", err, v)
	}

	with := func(f func(*ffmpeg.Framed)) ffmpeg.Framed {
		g := good
		f(&g)
		return g
	}
	for name, c := range map[string]struct {
		hostile
		reason string
	}{
		"more frames than allowed": {hostile{with(func(f *ffmpeg.Framed) { f.Frames = 5 }),
			join(frame(0), frame(66_667), frame(133_333), frame(200_000), frame(266_667))}, "described as"},
		"more records than it says":  {hostile{good, join(ok, frame(200_000))}, "past what they say"},
		"fewer records than it says": {hostile{good, join(frame(0), frame(66_667))}, "fewer than they say"},
		"no frames":                  {hostile{with(func(f *ffmpeg.Framed) { f.Frames = 0 }), nil}, "described as"},
		"sizes that differ":          {hostile{good, join(frame(0), record(w, h-1, 66_667, w*(h-1)*4), frame(133_333))}, "of another size"},
		"a side past the one asked":  {hostile{with(func(f *ffmpeg.Framed) { f.Width = 65 }), join(record(65, h, 0, 65*h*4))}, "described as"},
		"pixels cut short":           {hostile{good, join(frame(0), frame(66_667), frame(133_333)[:ffmpeg.FrameHeader+px-1])}, "cut short"},
		"a first frame after 0":      {hostile{good, join(frame(1), frame(66_667), frame(133_333))}, "out of time"},
		"times backwards":            {hostile{good, join(frame(0), frame(133_333), frame(66_667))}, "out of time"},
		"times that stand still":     {hostile{good, join(frame(0), frame(66_667), frame(66_667))}, "out of time"},
		"two in a fifteenth":         {hostile{good, join(frame(0), frame(66_667), frame(133_332))}, "more than VideoFPS a second"},
		"a time past the limit":      {hostile{good, join(frame(0), frame(66_667), frame(1_000_000))}, "out of time"},
		"a negative time":            {hostile{good, join(frame(0), frame(66_667), frame(-1))}, "out of time"},
		// One byte more than four frames of the side asked for could take.
		"bytes past the frames allowed": {hostile{with(func(f *ffmpeg.Framed) { f.Frames, f.Width, f.Height = 4, 64, 64 }),
			make([]byte, 4*(ffmpeg.FrameHeader+64*64*4)+1)}, "past the most asked for"},
	} {
		_, err := readVideo(ctx, &c.hostile, &ffmpeg.Buffer{}, 64, l)
		var job *ffmpeg.JobError
		if !errors.As(err, &job) || !errors.Is(err, ffmpeg.ErrFailed) || !strings.Contains(job.Reason, c.reason) {
			t.Errorf("%s: %v, for %q", name, err, c.reason)
		}
	}

	// A module that says the video went on, or takes too long to decode,
	// is taken at its word: it only refuses the member's own file.
	var long *VideoTooLong
	if _, err := readVideo(ctx, &hostile{framed: with(func(f *ffmpeg.Framed) { f.Longer = true }), records: ok}, &ffmpeg.Buffer{}, 64, l); !errors.As(err, &long) ||
		long.US != 0 || long.Max != l.us {
		t.Errorf("a video that goes on past what its container says: %v", err)
	}
	var heavy *VideoTooHeavy
	_, err = readVideo(ctx, &hostile{framed: ffmpeg.Framed{Heavy: true, FitsUS: 1 << 60}}, &ffmpeg.Buffer{}, 64, l)
	if !errors.As(err, &heavy) || heavy.FitsUS != l.us || heavy.Width != 64 {
		t.Errorf("a video too heavy to decode: %v", err)
	}
}

// Each frame shows from its own time to the next one's, rounded to a GIF's
// centiseconds from the clip's start, so a clip of 15 frames a second keeps
// its length.
func TestShowTimes(t *testing.T) {
	at := make([]int64, 15)
	for i := range at {
		at[i] = int64(i) * 1_000_000 / 15
	}
	total := 0
	for _, ms := range showTimes(at) {
		if ms != 60 && ms != 70 {
			t.Fatalf("a frame of %d ms", ms)
		}
		total += ms
	}
	if total != 1000 {
		t.Fatalf("15 frames a second show for %d ms", total)
	}
	if got := showTimes([]int64{0}); len(got) != 1 || got[0] != 70 {
		t.Fatalf("a frame alone: %v", got)
	}
}

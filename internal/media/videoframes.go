package media

import (
	"context"
	"encoding/binary"
	"errors"
	"fmt"
	"image"

	"github.com/Data-Corruption/dens.chat/internal/media/ffmpeg"
)

// A video as an animated picture: a short clip's frames, which the media
// module decodes (ffmpeg.Runner.Frames), written as an animation's are, for
// an animated emoji. The frames sit in memory, so what the module may hand
// back is bounded before it decodes and while it does, and every record is
// checked before any of it is used: the module reads a hostile file, so
// its answer is untrusted too.

// What a video may cost as an animated picture.
const (
	// VideoFPS is the most frames a second a video's GIF keeps: at 30 a
	// clip's GIF comes out twice the size, for motion an emoji's size
	// barely shows.
	VideoFPS = 15
	// MaxVideoUS is the longest a video may last, in microseconds: an
	// emoji is a moment, and a longer one fits in no limit.
	MaxVideoUS = 10_000_000
	// MaxVideoInput is the largest video read, held in memory as an
	// animation is: ten seconds of a phone's 1080p.
	MaxVideoInput = MaxAnimationInput
	// maxVideoFrames is what VideoFPS keeps of MaxVideoUS.
	maxVideoFrames = VideoFPS * MaxVideoUS / 1_000_000
	// maxVideoWork bounds the pixels the module decodes, which is what
	// takes the time: some four seconds of a phone's 1080p, decoded in
	// under ten seconds on a desktop.
	maxVideoWork = maxAnimationWork
)

// videoLimits are what a video may cost: the constants above, or smaller
// ones in tests.
type videoLimits struct {
	input  int64
	us     int64
	frames int
	work   int64
}

var defaultVideoLimits = videoLimits{input: MaxVideoInput, us: MaxVideoUS, frames: maxVideoFrames, work: maxVideoWork}

var (
	// ErrNoVideo is a file with no video in it.
	ErrNoVideo = errors.New("the file has no video")
	// ErrVideoKind is a video whose frames the module doesn't decode for a
	// picture: anything but H.264 and HEVC, as phones record.
	ErrVideoKind = errors.New("the video's frames can't be read for a picture")
)

// VideoTooLarge is a video file larger than a picture is made of.
type VideoTooLarge struct{ Size, Max int64 }

func (e *VideoTooLarge) Error() string {
	return fmt.Sprintf("the video is %d bytes, over the %d a picture is made of", e.Size, e.Max)
}

// VideoTooLong is a video that lasts longer than a picture's may: US is
// how long it lasts, or 0 where only its frames went on past Max.
type VideoTooLong struct{ US, Max int64 }

func (e *VideoTooLong) Error() string {
	return fmt.Sprintf("the video lasts %d µs, over %d", e.US, e.Max)
}

// VideoTooHeavy is a video whose frames take more decoding than a picture
// may: FitsUS is how long one of its size and frame rate may last, 0 where
// that isn't known, US how long it lasts, 0 where that isn't, and Width and
// Height the size it shows at.
type VideoTooHeavy struct {
	FitsUS, US    int64
	Width, Height int
}

func (e *VideoTooHeavy) Error() string {
	return fmt.Sprintf("a video of %d × %d may last %d µs, and this one lasts %d", e.Width, e.Height, e.FitsUS, e.US)
}

// Framer runs the jobs a video's frames take: an ffmpeg.Runner.
type Framer interface {
	Probe(ctx context.Context, in ffmpeg.Input) (ffmpeg.Probed, error)
	Frames(ctx context.Context, in ffmpeg.Input, out ffmpeg.Output, l ffmpeg.FrameLimits) (ffmpeg.Framed, error)
}

// VideoFrames are a video's frames, decoded and checked, each shown for
// its time, to make pictures of.
type VideoFrames struct {
	// Width and Height are each frame's, upright.
	Width, Height int
	frames        []*image.RGBA
	ms            []int
}

// ReadVideo has the module decode in's frames for pictures of them,
// upright, fitting side, at most VideoFPS a second. It refuses a video
// past what that may cost, as VideoTooLarge, VideoTooLong or VideoTooHeavy
// say, one with no video, and one in a codec other than H.264 and HEVC.
func ReadVideo(ctx context.Context, m Framer, in ffmpeg.Input, side int) (*VideoFrames, error) {
	return readVideo(ctx, m, in, side, defaultVideoLimits)
}

func readVideo(ctx context.Context, m Framer, in ffmpeg.Input, side int, l videoLimits) (*VideoFrames, error) {
	if side < 16 || side > 512 {
		return nil, fmt.Errorf("frames of %d pixels", side)
	}
	if n := in.Size(); n > l.input {
		return nil, &VideoTooLarge{Size: n, Max: l.input}
	}
	p, err := m.Probe(ctx, in)
	if err != nil {
		return nil, err
	}
	v, ok := p.Video()
	if !ok {
		return nil, ErrNoVideo
	}
	if !v.Decoder || v.Codec != "h264" && v.Codec != "hevc" {
		return nil, ErrVideoKind
	}
	// How long it lasts, as its container says, which counts its sound
	// too, so a clip cut to the limit can read a little past it. Only one
	// a tenth past is refused on that word, before any of it is decoded:
	// its frames' own times hold the rest to the limit.
	lasts := min(max(p.DurationMS, 0), 1<<40) * 1000
	if lasts > l.us+l.us/10 {
		return nil, &VideoTooLong{US: lasts, Max: l.us}
	}
	var buf ffmpeg.Buffer
	out := &ffmpeg.Limited{Output: &buf, Max: int64(l.frames) * int64(ffmpeg.FrameHeader+side*side*4)}
	f, err := m.Frames(ctx, in, out, ffmpeg.FrameLimits{MaxSide: side, FPS: VideoFPS, MaxFrames: l.frames, MaxUS: l.us, MaxWork: l.work})
	if out.Over() {
		return nil, untrusted("past the most asked for")
	}
	if err != nil {
		return nil, err
	}
	switch {
	case f.Heavy:
		return nil, &VideoTooHeavy{FitsUS: min(max(f.FitsUS, 0), l.us), US: lasts, Width: v.Width, Height: v.Height}
	case f.Longer && lasts > l.us:
		return nil, &VideoTooLong{US: lasts, Max: l.us}
	case f.Longer:
		// The container said it was within the limit.
		return nil, &VideoTooLong{Max: l.us}
	}
	return checkFrames(buf.Bytes(), f, side, l)
}

// untrusted is an answer from the module that isn't what it says.
func untrusted(reason string) error {
	return &ffmpeg.JobError{Err: ffmpeg.ErrFailed, Reason: "frames " + reason}
}

// checkFrames reads Frames' records, refusing any answer that isn't what
// was asked for: frames of the size it says, within side, each its pixels
// exactly, the first at 0 and each in a later 1/VideoFPS of a second than
// the one before, within the time allowed, as many as it says and no more
// than allowed, within the work an animation may cost, and nothing after
// them.
func checkFrames(data []byte, f ffmpeg.Framed, side int, l videoLimits) (*VideoFrames, error) {
	w, h := f.Width, f.Height
	if f.Frames < 1 || f.Frames > l.frames || w < 1 || h < 1 || w > side || h > side {
		return nil, untrusted(fmt.Sprintf("described as %d of %d × %d", f.Frames, w, h))
	}
	if 2*f.Frames*w*h > maxAnimationWork {
		return nil, ErrAnimationTooLarge
	}
	n := w * h * 4
	v := &VideoFrames{Width: w, Height: h}
	at := make([]int64, 0, f.Frames)
	for off := 0; off < len(data); {
		switch {
		case len(at) == f.Frames:
			return nil, untrusted("past what they say")
		case len(data)-off < ffmpeg.FrameHeader+n:
			return nil, untrusted("cut short")
		}
		hw, hh := binary.LittleEndian.Uint32(data[off:]), binary.LittleEndian.Uint32(data[off+4:])
		t := int64(binary.LittleEndian.Uint64(data[off+8:]))
		switch {
		case hw != uint32(w) || hh != uint32(h):
			return nil, untrusted("of another size")
		case len(at) == 0 && t != 0, len(at) > 0 && t <= at[len(at)-1], t >= l.us:
			return nil, untrusted("out of time")
		case len(at) > 0 && slot(t) == slot(at[len(at)-1]):
			return nil, untrusted("more than VideoFPS a second")
		}
		at = append(at, t)
		off += ffmpeg.FrameHeader
		v.frames = append(v.frames, &image.RGBA{Pix: data[off : off+n : off+n], Stride: 4 * w, Rect: image.Rect(0, 0, w, h)})
		off += n
	}
	if len(at) != f.Frames {
		return nil, untrusted("fewer than they say")
	}
	v.ms = showTimes(at)
	return v, nil
}

// slot is the 1/VideoFPS of a second a frame's time falls in, as the
// module counts them. A time is rounded to the microsecond, from a first
// frame's rounded too, so one a microsecond short of a slot's start is at
// it: a frame at 2/15 of a second comes as 133,333.
func slot(us int64) int64 { return (us + 1) * VideoFPS / 1_000_000 }

// showTimes gives how long each frame shows, in milliseconds, from when
// each starts, rounded to the centiseconds a GIF keeps from the clip's
// start, so the rounding doesn't add up over it. The last shows for the
// frames' average, or a frame of VideoFPS alone.
func showTimes(at []int64) []int {
	cs := func(us int64) int64 { return (us + 5000) / 10000 }
	n := len(at)
	end := at[n-1] + 1_000_000/VideoFPS
	if n > 1 {
		end = at[n-1] + (at[n-1]-at[0])/int64(n-1)
	}
	ms := make([]int, n)
	for i := range at {
		next := end
		if i+1 < n {
			next = at[i+1]
		}
		ms[i] = int(cs(next)-cs(at[i])) * 10
	}
	return ms
}

// GIF makes the frames into a GIF as p says, its crop in the frames'
// pixels, playing for ever.
func (v *VideoFrames) GIF(ctx context.Context, p AnimatedPicture) ([]byte, error) {
	if p.Width < 1 || p.Height < 1 || p.Width*p.Height > ThumbSize*ThumbSize {
		return nil, fmt.Errorf("a picture of %d × %d", p.Width, p.Height)
	}
	if p.Crop.Empty() || !p.Crop.In(image.Rect(0, 0, v.Width, v.Height)) {
		return nil, ErrNotFramed
	}
	s := newCropScaler(p.Crop, p.Width, p.Height)
	w := newGIFWriter(p.Width, p.Height, 0, p.MaxSize)
	for i, f := range v.frames {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		if err := w.add(s.scale(f), v.ms[i]); err != nil {
			return nil, err
		}
	}
	return w.finish()
}

// Frames is how many frames there are.
func (v *VideoFrames) Frames() int { return len(v.frames) }

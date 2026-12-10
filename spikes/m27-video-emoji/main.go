// Command m27-video-emoji measures what a short video comes out as through
// an animated emoji's GIF writer: each frame decoded, then cropped, scaled
// and written as CropAnimation does (media.CropFrames, which emoji.patch
// adds), at an emoji's sides and at three frame rates. `video` decodes with
// FFmpeg's own program (-ffmpeg), the FFmpeg the media module is built
// from; `module` decodes with the module's Frames job, which emoji.patch
// adds too, once scripts/ffmpeg.sh has made the module again.
//
//	go run . calibrate FILE.gif...            CropAnimation on GIFs, at 128, 96 and 64
//	go run . video -ffmpeg F [-out DIR] FILE...  each video's GIF at every side and rate
//	go run . jobs FILE...                     today's module jobs on each video, timed
//	go run . module [-ffmpeg F] [-out DIR] FILE...  the Frames job, then the fit M27.1 plans
package main

import (
	"bytes"
	"context"
	"encoding/binary"
	"encoding/json"
	"flag"
	"fmt"
	"image"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"github.com/Data-Corruption/dens.chat/internal/denproto"
	"github.com/Data-Corruption/dens.chat/internal/media"
	"github.com/Data-Corruption/dens.chat/internal/media/ffmpeg"
)

var sides = []int{128, 112, 96, 80, 64}

func main() {
	// The program is its own media worker, as a test binary is.
	if os.Getenv(ffmpeg.TestWorkerEnv) == "1" {
		os.Exit(ffmpeg.Work(os.Stdin, os.Stdout))
	}
	fs := flag.NewFlagSet(os.Args[0], flag.ExitOnError)
	ff := fs.String("ffmpeg", "", "FFmpeg's program, for decoding frames")
	out := fs.String("out", "", "where to write the GIFs")
	if len(os.Args) < 2 {
		fmt.Fprintln(os.Stderr, "usage: m27-video-emoji calibrate|video|jobs [flags] FILE...")
		os.Exit(2)
	}
	_ = fs.Parse(os.Args[2:])
	var err error
	switch os.Args[1] {
	case "calibrate":
		err = calibrate(fs.Args())
	case "video":
		err = videos(*ff, *out, fs.Args())
	case "jobs":
		err = jobs(fs.Args())
	case "module":
		err = moduleRoute(*ff, *out, fs.Args())
	default:
		err = fmt.Errorf("no command %q", os.Args[1])
	}
	if err != nil {
		fmt.Fprintln(os.Stderr, "error:", err)
		os.Exit(1)
	}
}

// picture is an emoji's AnimatedPicture for the whole of a w × h frame
// at a longer side of side, as denclient's animatedPicture makes it, with
// no cap, so every size shows.
func picture(w, h, side int) media.AnimatedPicture {
	long := max(w, h)
	side = min(long, side)
	return media.AnimatedPicture{Crop: image.Rect(0, 0, w, h), Width: max(1, (w*side+long/2)/long),
		Height: max(1, (h*side+long/2)/long), MaxSize: 1 << 30}
}

func kib(n int) string { return fmt.Sprintf("%d", (n+512)>>10) }

func under(n int) string {
	if n <= denproto.MaxAnimatedEmojiSize {
		return "yes"
	}
	return "no"
}

func calibrate(files []string) error {
	fmt.Println("| GIF | side | KiB | seconds |")
	fmt.Println("| --- | --- | --- | --- |")
	for _, f := range files {
		data, err := os.ReadFile(f)
		if err != nil {
			return err
		}
		cfg, _, err := image.DecodeConfig(bytes.NewReader(data))
		if err != nil {
			return err
		}
		for _, side := range []int{128, 96, 64} {
			t0 := time.Now()
			gif, err := media.CropAnimation(context.Background(), data, media.GIF, picture(cfg.Width, cfg.Height, side))
			if err != nil {
				return err
			}
			fmt.Printf("| %s | %d | %s | %.2f |\n", filepath.Base(f), side, kib(len(gif)), time.Since(t0).Seconds())
		}
	}
	return nil
}

// clip is a video's frames, decoded at one rate.
type clip struct {
	w, h   int
	fps    float64
	frames []*image.RGBA
	decode time.Duration
}

// probe gives a video's size and frame rate, by ffprobe beside ffmpeg.
func probe(ff, file string) (w, h int, fps float64, err error) {
	cmd := exec.Command(filepath.Join(filepath.Dir(ff), "ffprobe"), "-v", "error", "-select_streams", "v:0",
		"-show_entries", "stream=width,height,avg_frame_rate", "-of", "json", file)
	b, err := cmd.Output()
	if err != nil {
		return 0, 0, 0, err
	}
	var p struct {
		Streams []struct {
			Width, Height int
			Rate          string `json:"avg_frame_rate"`
		}
	}
	if err := json.Unmarshal(b, &p); err != nil || len(p.Streams) == 0 {
		return 0, 0, 0, fmt.Errorf("probing %s: %v", file, err)
	}
	s := p.Streams[0]
	num, den, _ := strings.Cut(s.Rate, "/")
	n, _ := strconv.ParseFloat(num, 64)
	d, _ := strconv.ParseFloat(den, 64)
	if d == 0 {
		d = 1
	}
	return s.Width, s.Height, n / d, nil
}

// decode decodes a video's frames as RGBA at its own size, at fps, or at
// its own rate where fps is 0.
func decode(ff, file string, w, h int, fps float64) (clip, error) {
	args := []string{"-v", "error", "-i", file}
	if fps > 0 {
		args = append(args, "-vf", fmt.Sprintf("fps=%g", fps))
	} else {
		args = append(args, "-fps_mode", "passthrough")
	}
	args = append(args, "-f", "rawvideo", "-pix_fmt", "rgba", "-")
	t0 := time.Now()
	raw, err := exec.Command(ff, args...).Output()
	if err != nil {
		return clip{}, fmt.Errorf("decoding %s: %w", file, err)
	}
	c := clip{w: w, h: h, fps: fps, decode: time.Since(t0)}
	n := 4 * w * h
	for off := 0; off+n <= len(raw); off += n {
		c.frames = append(c.frames, &image.RGBA{Pix: raw[off : off+n], Stride: 4 * w, Rect: image.Rect(0, 0, w, h)})
	}
	return c, nil
}

func videos(ff, out string, files []string) error {
	if ff == "" {
		return fmt.Errorf("no -ffmpeg")
	}
	if out != "" {
		if err := os.MkdirAll(out, 0o755); err != nil {
			return err
		}
	}
	fmt.Println("| video | rate | frames | side | GIF | KiB | under 512 KiB | writer s |")
	fmt.Println("| --- | --- | --- | --- | --- | --- | --- | --- |")
	for _, f := range files {
		w, h, own, err := probe(ff, f)
		if err != nil {
			return err
		}
		for _, fps := range []float64{0, 15, 10} {
			if fps >= own-0.5 && fps != 0 {
				continue
			}
			c, err := decode(ff, f, w, h, fps)
			if err != nil {
				return err
			}
			rate := fps
			if rate == 0 {
				rate = own
			}
			ms := make([]int, len(c.frames))
			for i := range ms {
				// What a GIF keeps: centiseconds, carried over so the clip
				// keeps its length.
				ms[i] = int(float64(i+1)*1000/rate+0.5) - int(float64(i)*1000/rate+0.5)
			}
			for _, side := range sides {
				p := picture(w, h, side)
				t0 := time.Now()
				gif, err := media.CropFrames(context.Background(), c.frames, ms, p)
				took := time.Since(t0)
				if err != nil {
					return err
				}
				fmt.Printf("| %s | %.4g | %d | %d | %d×%d | %s | %s | %.2f |\n", filepath.Base(f), rate, len(c.frames), side, p.Width, p.Height,
					kib(len(gif)), under(len(gif)), took.Seconds())
				if out != "" {
					name := fmt.Sprintf("%s-%gfps-%d.gif", strings.TrimSuffix(filepath.Base(f), filepath.Ext(f)), rate, side)
					if err := os.WriteFile(filepath.Join(out, name), gif, 0o644); err != nil {
						return err
					}
				}
			}
		}
	}
	return nil
}

// jobs times today's module jobs on each video: what a job costs to start,
// and what decoding costs in the module, which Encode does on its way to
// AV1.
func jobs(files []string) error {
	m := ffmpeg.TestRunner(func(string) {})
	ctx := context.Background()
	fmt.Println("| video | job | seconds | result |")
	fmt.Println("| --- | --- | --- | --- |")
	for _, f := range files {
		data, err := os.ReadFile(f)
		if err != nil {
			return err
		}
		in := new(ffmpeg.Buffer)
		if _, err := in.WriteAt(data, 0); err != nil {
			return err
		}
		name := filepath.Base(f)
		t0 := time.Now()
		p, err := m.Probe(ctx, in)
		fmt.Printf("| %s | Probe | %.2f | %s |\n", name, time.Since(t0).Seconds(), result(p, err))
		t0 = time.Now()
		s, err := m.Scan(ctx, in)
		fmt.Printf("| %s | Scan | %.2f | %s |\n", name, time.Since(t0).Seconds(), result(map[string]any{"frames": s.Frames, "fps": s.FPS, "end": s.EndUS}, err))
		t0 = time.Now()
		img, err := m.Poster(ctx, in, new(ffmpeg.Buffer), 128, 5)
		fmt.Printf("| %s | Poster, 128 | %.2f | %s |\n", name, time.Since(t0).Seconds(), result(img, err))
		for _, fps := range []int{15, 10} {
			t0 = time.Now()
			e, err := m.Encode(ctx, in, new(ffmpeg.Buffer), ffmpeg.Chunk{StartUS: 0, EndUS: s.EndUS, MaxSide: 128, FPS: fps, KBPS: 200}, nil)
			fmt.Printf("| %s | Encode, 128 at %d fps | %.2f | %s |\n", name, fps, time.Since(t0).Seconds(), result(e, err))
		}
	}
	return nil
}

// moduleRoute makes each video an emoji as M27.1's would: the module's
// Frames job decodes it, then the writer makes the GIF at 128 and, while it
// comes out over the limit, at 112, 96, 80 and 64. It prints each side's
// size and the seconds the job and the fit took in all.
func moduleRoute(ff, out string, files []string) error {
	m := ffmpeg.TestRunner(func(string) {})
	ctx := context.Background()
	fmt.Println("| video | rate | frames | job s | side | KiB | under 512 KiB | writer s | fit: side, KiB, s in all |")
	fmt.Println("| --- | --- | --- | --- | --- | --- | --- | --- | --- |")
	for _, f := range files {
		data, err := os.ReadFile(f)
		if err != nil {
			return err
		}
		in := new(ffmpeg.Buffer)
		if _, err := in.WriteAt(data, 0); err != nil {
			return err
		}
		own := 30.0
		if ff != "" {
			if _, _, r, err := probe(ff, f); err == nil {
				own = r
			}
		}
		rates := []int{int(own + 0.5)}
		for _, r := range []int{15, 10} {
			if r < rates[0] {
				rates = append(rates, r)
			}
		}
		for _, fps := range rates {
			t0 := time.Now()
			buf := new(ffmpeg.Buffer)
			fr, err := m.Frames(ctx, in, buf, 512, fps, 1000)
			job := time.Since(t0)
			if err != nil {
				fmt.Printf("| %s | %d | – | %.2f | – | – | – | – | error: %v |\n", filepath.Base(f), fps, job.Seconds(), err)
				break
			}
			frames, ms, err := records(buf.Bytes(), fps)
			if err != nil {
				return err
			}
			w, h := fr.Width, fr.Height
			fit, fitSide, fitSize := job, 0, 0
			for _, side := range sides {
				p := picture(w, h, side)
				t1 := time.Now()
				gif, err := media.CropFrames(ctx, frames, ms, p)
				took := time.Since(t1)
				if err != nil {
					return err
				}
				if fitSide == 0 {
					fit += took
					if len(gif) <= denproto.MaxAnimatedEmojiSize {
						fitSide, fitSize = side, len(gif)
					}
				}
				fitCol := ""
				if side == sides[len(sides)-1] {
					fitCol = fmt.Sprintf("%d, %s, %.2f", fitSide, kib(fitSize), fit.Seconds())
				}
				fmt.Printf("| %s | %d | %d | %.2f | %d | %s | %s | %.2f | %s |\n", filepath.Base(f), fps, fr.Frames, job.Seconds(), side,
					kib(len(gif)), under(len(gif)), took.Seconds(), fitCol)
				if out != "" {
					name := fmt.Sprintf("module-%s-%dfps-%d.gif", strings.TrimSuffix(filepath.Base(f), filepath.Ext(f)), fps, side)
					if err := os.WriteFile(filepath.Join(out, name), gif, 0o644); err != nil {
						return err
					}
				}
			}
		}
	}
	return nil
}

// records reads Frames' records: each frame, and how long it shows, to the
// next one's time, the last a 1/fps second.
func records(b []byte, fps int) ([]*image.RGBA, []int, error) {
	var frames []*image.RGBA
	var at []int64
	for len(b) > 0 {
		if len(b) < 16 {
			return nil, nil, fmt.Errorf("a record cut short")
		}
		w, h := int(binary.LittleEndian.Uint32(b)), int(binary.LittleEndian.Uint32(b[4:]))
		us := int64(binary.LittleEndian.Uint64(b[8:]))
		n := 4 * w * h
		if w < 1 || h < 1 || w > 512 || h > 512 || len(b) < 16+n {
			return nil, nil, fmt.Errorf("a record of %d × %d", w, h)
		}
		frames = append(frames, &image.RGBA{Pix: b[16 : 16+n], Stride: 4 * w, Rect: image.Rect(0, 0, w, h)})
		at = append(at, us)
		b = b[16+n:]
	}
	ms := make([]int, len(at))
	for i := range at {
		if i+1 < len(at) {
			ms[i] = int((at[i+1] - at[i] + 500) / 1000) // whole ms, as a GIF keeps centiseconds
		} else {
			ms[i] = 1000 / fps
		}
	}
	return frames, ms, nil
}

func result(v any, err error) string {
	if err != nil {
		return "error: " + err.Error()
	}
	b, _ := json.Marshal(v)
	s := string(b)
	if len(s) > 120 {
		s = s[:120] + "…"
	}
	return strings.ReplaceAll(s, "|", "/")
}

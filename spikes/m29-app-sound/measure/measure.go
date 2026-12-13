// Package measure takes the spike's one measure of a capture: the level of
// each test tone in it, by Goertzel's filter at the tone's frequency, in
// dB of full scale, with the whole signal's RMS beside it, over windows of
// interleaved 16-bit stereo.
package measure

import (
	"fmt"
	"math"
	"strings"
)

// Floor stands for a level below anything 16 bits can carry.
const Floor = -150.0

// Tone is a frequency's level in one channel over a window, in dBFS: a
// full-scale sine reads 0.
func Tone(ch []float64, rate int, freq float64) float64 {
	n := len(ch)
	if n == 0 {
		return Floor
	}
	k := 2 * math.Cos(2*math.Pi*freq/float64(rate))
	var s1, s2 float64
	for _, x := range ch {
		s0 := x + k*s1 - s2
		s2, s1 = s1, s0
	}
	power := s1*s1 + s2*s2 - k*s1*s2
	if power <= 0 {
		return Floor
	}
	amp := 2 * math.Sqrt(power) / float64(n)
	return db(amp / 32768)
}

// RMS is a channel's RMS in dBFS, a full-scale sine reading -3.
func RMS(ch []float64) float64 {
	if len(ch) == 0 {
		return Floor
	}
	var sum float64
	for _, x := range ch {
		sum += x * x
	}
	return db(math.Sqrt(sum/float64(len(ch))) / 32768)
}

func db(x float64) float64 {
	if x <= 0 {
		return Floor
	}
	return math.Max(Floor, 20*math.Log10(x))
}

// Window gathers interleaved stereo frames into channels until it holds a
// window's worth.
type Window struct {
	Rate        int
	Frames      int
	Left, Right []float64
}

// Add takes interleaved stereo and says whether the window is full.
func (w *Window) Add(pcm []int16) bool {
	for i := 0; i+1 < len(pcm); i += 2 {
		w.Left = append(w.Left, float64(pcm[i]))
		w.Right = append(w.Right, float64(pcm[i+1]))
	}
	return len(w.Left) >= w.Frames
}

// Report is a window's levels: each frequency's in each channel, and the
// RMS of each.
type Report struct {
	Freqs       []float64
	Left, Right []float64
	RMSL, RMSR  float64
}

// Take measures the window's first Frames frames and keeps the rest for
// the next.
func (w *Window) Take(freqs []float64) Report {
	n := min(w.Frames, len(w.Left))
	r := Report{Freqs: freqs, RMSL: RMS(w.Left[:n]), RMSR: RMS(w.Right[:n])}
	for _, f := range freqs {
		r.Left = append(r.Left, Tone(w.Left[:n], w.Rate, f))
		r.Right = append(r.Right, Tone(w.Right[:n], w.Rate, f))
	}
	w.Left = append(w.Left[:0], w.Left[n:]...)
	w.Right = append(w.Right[:0], w.Right[n:]...)
	return r
}

func (r Report) String() string {
	var b strings.Builder
	for i, f := range r.Freqs {
		if r.Left[i] == r.Right[i] || math.Abs(r.Left[i]-r.Right[i]) < 0.5 {
			fmt.Fprintf(&b, "%gHz=%s ", f, show(r.Left[i]))
		} else {
			fmt.Fprintf(&b, "%gHz=%s/%s ", f, show(r.Left[i]), show(r.Right[i]))
		}
	}
	fmt.Fprintf(&b, "rms=%s/%s", show(r.RMSL), show(r.RMSR))
	return b.String()
}

func show(v float64) string {
	if v <= Floor {
		return "-inf"
	}
	return fmt.Sprintf("%.1f", v)
}

// Sine fills interleaved stereo with a sine at freq and level dBFS from
// frame at on, in left, right or both channels, and returns the next frame.
func Sine(out []int16, rate int, freq, level float64, at int64, left, right bool) int64 {
	amp := 32767 * math.Pow(10, level/20)
	for i := 0; i+1 < len(out); i += 2 {
		v := int16(math.Round(amp * math.Sin(2*math.Pi*freq*float64(at)/float64(rate))))
		out[i], out[i+1] = 0, 0
		if left {
			out[i] = v
		}
		if right {
			out[i+1] = v
		}
		at++
	}
	return at
}

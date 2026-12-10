# Spike: a video as an emoji

For M27.1's *An animated emoji is fitted* and *A refusal says what's wrong in numbers*. Run in M27.0.

## The question

Can a short MP4 or WebM become an animated emoji's GIF: by a media module job that hands its decoded frames to `CropAnimation`'s writer, or by the page playing it and sending the frames? The bar: a two-second clip of 320 pixels comes out under the den's limit, 512 KiB, within a few seconds, on every form.

## The answer

Yes, by the module, for H.264 and HEVC in MP4, MOV or MKV, each of which was run. A job of 130 lines in the driver, `dm_frames`, hands out a video's frames as RGBA, upright, and the writer makes the GIF as it makes an animated GIF's: the member's 2.2-second clip comes out at 319 KiB at 128 pixels, and noisy 30-fps clips of the spike's own at 96 or 112 pixels through the fit M27.1 plans, or at 128 at 15 frames a second, each in under 0.7 seconds on this desktop. Measured on x86-64 Linux alone: a phone's arm64 wasn't, and M27.1's manual test on the S24 times it. The module as built decodes no VP8, VP9 or AV1, so a WebM isn't one; FFmpeg's own VP8 and VP9 decoders, added, make it one, for half a megabyte of module and 6 MB of binary.

## What was built

- `emoji.patch`: the driver's `dm_frames` (decode from the start, keep a frame once its time reaches the next 1/fps slot, as `dm_encode` keeps them; crop, stretch and turn as the container asks; scale to fit `max_side` ≤ 512, never enlarged; write each as a record of 16 bytes, width, height and time, then the RGBA pixels, in one write, a megabyte at most); `ffmpeg.OpFrames`, `Framed` and `Runner.Frames`; the worker's case; and `media.CropFrames`, `CropAnimation`'s cropping, scaling and GIF writer fed decoded frames. With the patch applied, `scripts/ffmpeg.sh` makes the module again.
- `vp9.patch`: `vp8` and `vp9` added to the module's decoders in `scripts/ffmpeg.sh`.
- `main.go`, a module of its own (`replace` to this tree), run from this directory once `emoji.patch` is applied and the module made again, since it calls both:
  - `go run . calibrate FILE.gif…`: `CropAnimation` with an emoji's settings, at 128, 96 and 64.
  - `go run . video -ffmpeg FFMPEG [-out DIR] FILE…`: frames decoded by the pinned FFmpeg's program, then `CropFrames` at every side and rate.
  - `go run . jobs FILE…`: today's jobs on each clip, timed.
  - `go run . module [-ffmpeg FFMPEG] [-out DIR] FILE…`: the `Frames` job, then the GIF at each side and the fit M27.1 plans: 128, then 112, 96, 80 and 64 while it's over 512 KiB.
- `fixtures.sh` makes the clips, each 320 × 318 and 2.2 s, as the member's is: `cam-30.mp4` (H.264, 30 fps: smooth color, a moving block, the frame shaking, and sensor noise that changes each frame), `busy-30.mp4` (H.264, 30 fps, a Mandelbrot zoom), `cam-30.webm` (VP9) and `cam-30-av1.mp4` (AV1) of the first, the first copied into MKV and MOV and made again in HEVC, and a clip with a display rotation. The member's clip and GIFs stay where they are, in `docs/local/target-emojis/`, and nothing made from them is kept here.

## What was measured

The machine: an AMD Ryzen 7 9800X3D (8 cores, 16 threads), WSL2, Go 1.26.7; the module route's runs with no emulator running, the calibration, `video` and `jobs` runs beside an idle one. The module from this tree's pins (FFmpeg 9.0.2, libaom 3.15.2, wasi-sdk 34, binaryen 133, wasm2go v0.4.16). Seconds are wall time, without the race detector.

**Calibration.** The harness gives what the planning session measured, so its settings are an emoji's:

| GIF | 128 | 96 | 64 |
| --- | --- | --- | --- |
| 903.gif (182 × 200, 72 frames) | 699 KiB, 0.15 s | 441 KiB, 0.11 s | 239 KiB, 0.09 s |
| 908.gif (220 × 220, 68 frames) | 625 KiB, 0.17 s | 397 KiB, 0.12 s | 220 KiB, 0.09 s |

**What the module decodes.** Its decoders are `hevc`, `h264`, `mjpeg`, `tiff`, `jpeg2000`, `psd` and `png`; VP8, VP9 and AV1 have parsers alone, which size a WebM without decoding it, and libaom is built without its decoder (`CONFIG_AV1_DECODER=0`). Its demuxers read MP4, MOV, 3GP (`mov`) and MKV and WebM (`matroska`). Run: `cam-30.webm` and `cam-30-av1.mp4` probe and scan, and their Poster and Encode fail, "Decoder not found".

**Today's jobs.** None hands out a frame past the first: Poster decodes the first frame alone and takes no time, Still takes images, and Encode decodes the whole clip but hands out AV1 packets, which the module can't decode. They time the module, though: Probe, Scan and Poster each took 0.01 s with the worker's start, and Encode at 128 decoded the member's 33 frames and encoded them in AV1 in 0.18 s.

**Building the job.** The module made again in 65 s from an empty `out/` (zlib, libaom and FFmpeg built for WebAssembly), then 13 to 14 s for each change to the driver, which only links again; the job added 1.5 KB to the module. Compiling the module's Go again took 33 s.

**The module route** (`go run . module`; side is the longer side; the fit's seconds are the job's and each try's until one fits):

| Clip | Rate | Frames | Job | 128 | 112 | 96 | 80 | 64 | Fit |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| member's (H.264, 15.07 fps) | 15 | 33 | 0.08 s | 319 | 256 | 201 | 155 | 112 | 128, 0.15 s |
| | 10 | 17 | 0.06 s | 192 | 154 | 120 | 92 | 66 | 128, 0.09 s |
| `cam-30.mp4` | 30 | 66 | 0.15 s | 803 | 620 | 462 | 333 | 230 | 96, 0.56 s |
| | 15 | 33 | 0.11 s | 417 | 321 | 240 | 173 | 119 | 128, 0.19 s |
| | 10 | 22 | 0.11 s | 284 | 219 | 163 | 117 | 81 | 128, 0.16 s |
| `busy-30.mp4` | 30 | 66 | 0.14 s | 605 | 482 | 374 | 285 | 204 | 112, 0.47 s |
| | 15 | 33 | 0.10 s | 356 | 285 | 221 | 166 | 120 | 128, 0.19 s |
| | 10 | 22 | 0.08 s | 253 | 204 | 157 | 118 | 85 | 128, 0.15 s |
| `cam-30.webm` (VP9), with `vp9.patch` | 30 | 66 | 0.22 s | 734 | 568 | 424 | 309 | 214 | 96, 0.62 s |
| | 15 | 33 | 0.18 s | 381 | 295 | 220 | 160 | 111 | 128, 0.25 s |
| | 10 | 22 | 0.18 s | 259 | 201 | 151 | 109 | 76 | 128, 0.24 s |

Sizes in KiB; the writer took 0.02 to 0.18 s a side. `fixtures.sh`'s noise is random, so a clip made again comes out a few KiB either way.

**The other kinds**, through the same job (the fit's side, KiB and seconds in all):

| Clip | Kind | 30 fps | 15 fps |
| --- | --- | --- | --- |
| `cam-30-hevc.mp4` (320 × 312) | MP4, HEVC | 96, 405, 0.63 s | 128, 376, 0.29 s |
| `cam-30.mkv` | MKV, H.264 | 96, 462, 0.55 s | 128, 417, 0.19 s |
| `cam-30.mov` | MOV, H.264 | 96, 462, 0.56 s | 128, 417, 0.19 s |
| `with-gps.mov`, the module's fixture: an iPhone 6's video, turned a quarter, 4 s | MOV, H.264 | 112, 493, 1.12 s (120 frames) | 128, 364, 0.51 s |
| `digits-rot90.mp4`, FFmpeg's numbered pattern, 320 × 240 with a display rotation of 90 | MP4, H.264 | – | 128, 63, 0.08 s |

The turned clips come out upright: the iPhone's as a GIF of 72 × 128 whose box art reads the right way up, the pattern's 96 × 128, turned as its matrix says. The same frames decoded by FFmpeg's program (`go run . video`) came out within 3 KiB of these, but for the member's clip at 10 fps: FFmpeg's `fps` filter makes 22 frames by repeating some, where the job keeps 17, every other one, which come out at 239 KiB against 192 at 128.

`vp9.patch` grew the module from 4,728,368 bytes to 5,203,424, its Go from 23.9 MB to 27.4 MB, and the spike's unstripped binary from 52.3 MB to 58.6 MB.

**How they look.** Frames of the GIFs, three times their size: each frame's own palette and the dithering leave gradients without bands, the sensor noise shows as fine grain, and the moving block and the zoom stay sharp at 96 and 128. The noise is what makes 30 fps large: it moves most pixels past the writer's hold of 4 levels each frame, so most of each frame is drawn again; at 15 fps there are half the frames to draw.

## What was read, not run

- **A phone.** The Android app runs the same Go on arm64; no phone was at hand, and the emulator is x86 under KVM, so nothing here times a phone. The job and the writer are single-threaded, and the slowest fit of a two-second clip took 0.63 s here: the bar holds on a phone whose core is up to four or five times slower than this desktop's, which is a guess, not a measurement. The app runs media jobs two at a time under its foreground service, and this is one.
- **Windows and the Flatpak** run the same translated module and writer as Linux, so the same work, at their machines' speed.
- **The page route.** The page could decode instead: WebCodecs' `VideoDecoder`, fed the packets the module's Demux job already hands the page for its video copies in Chrome and Edge (`media/webcodecs.go`), or a `<video>` of the file's blob URL (the CSP's `media-src` allows `blob:`) drawn to a canvas as it plays, frame by frame with `requestVideoFrameCallback`; then each frame read at the emoji's size (`getImageData`) and sent to a new client route for the service's writer, 4.3 MB of pixels for 66 frames at 128. What decodes would differ by browser: Chrome, Edge and Android's WebView decode H.264 and VP9 both ways, the WebView through Android's MediaCodec; Firefox decodes VP9, and H.264 only through the system's decoder (Windows' Media Foundation; on Linux a system FFmpeg or Cisco's OpenH264), with WebCodecs from Firefox 130; some Linux distributions' Chromium lacks H.264. The page route would take VP9 and AV1 where a browser decodes them, at the cost of a route, its checks, and an answer that differs by browser; the module answers the same on every form.

## The verdict

The plan's bar holds by the module route for H.264 and HEVC in MP4, MOV and MKV, what phones record, as measured on x86-64 Linux, which runs the same translated module as Windows, the Flatpak and the Android app. The Android app on a phone's arm64 is unmeasured: M27.1's manual test on the S24 times a video emoji. A WebM doesn't decode as the module is built.

## What M27.1's `emoji` worker builds

- The driver's `dm_frames`, as `emoji.patch` has it, and `Runner.Frames`, with the module made again (`scripts/ffmpeg.sh`) and committed, which CI checks (`--check`); the fuzz target (`fuzz_test.go`, `native.c`) gains `OpFrames` beside the jobs it runs. A frame at most 512 pixels a side is one write of the wire's megabyte.
- An emoji's video at 15 frames a second at most: a 30-fps clip's GIF is twice as large, and at 15 a two-second clip fits at 128.
- A bound before decoding: the job's output sits in memory, 27 MB for a 2.2-second 320-pixel clip at 30 fps, so the clip's length and the frames it keeps are capped (`maxAnimationFrames`, `maxAnimationWork`, or a few seconds), or the job scales frames to what the crop needs.
- `media.CropFrames`, or `CropAnimation` taking frames from a source, sharing its scaler and writer, behind the same fit (128, 112, 96, 80, 64).
- `denclient/pictures.go` takes MP4, MOV and MKV for an emoji: `Frames`, then the fit, then the upload as an animated emoji's.
- The page: the emoji picker's `accept` names the video kinds, and framing a video takes a still the canvas can draw, since `createImageBitmap` refuses an MP4: a `<video>`'s first frame drawn to the canvas, or the service's Poster.
- The refusal for anything else names the kinds: "A video can be an emoji as an MP4, MOV or MKV, as phones record them." WebM (`vp9.patch`, VP8 and VP9) goes to loose-ideas.md with its cost.

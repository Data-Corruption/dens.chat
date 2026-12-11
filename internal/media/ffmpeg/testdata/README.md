# Media test files

From [metadata-extractor-images](https://github.com/drewnoakes/metadata-extractor-images) at commit `651ad0e67aa8d43d358ad05f9bc07b52d8b9ac6e`, whose README says "You are free to use these media files however you wish", unchanged:

| File | Source | What it has |
| --- | --- | --- |
| `with-gps.mov` | `mov/with-gps.mov` | An iPhone 6's H.264 video turned a quarter, with AAC, a location, make and model in QuickTime keys, and Apple's user data in every frame |
| `with-gps.mp4` | `mp4/with-gps.mp4` | An Android phone's H.264 video, with a location in QuickTime user data |
| `rotated.heic` | `heic/Issue 263 dotnet.heic` | An iPhone XR's photo: 48 HEVC tiles turned a quarter, with EXIF and its GPS, and Apple's Display P3 profile |

Made with FFmpeg 9.0.2's `ffmpeg` command, each carrying what its container can hold, the location among it (the coordinates are the Eiffel Tower's): `meta.mp4` (with a chapter, a subtitle track of coordinates and cover art), `meta.mkv` (with a chapter, subtitles and an attachment), `meta.webm` (Opus, with subtitles), `meta.mp3` (ID3 with a picture; its frames are silent), `meta.m4a`, `meta.flac` (each with cover art), `meta.ogg` (Opus) and `meta.wav`. The video is FFmpeg's test pattern, 64 × 48 for a second, and the audio a 440 Hz tone. For example:

```sh
ffmpeg -f lavfi -i testsrc2=size=64x48:rate=10:duration=1 -f lavfi -i sine=frequency=440:duration=1 \
  -c:v mpeg4 -c:a aac -shortest av.mp4
ffmpeg -i av.mp4 -i chapters.txt -i coords.srt -i cover.jpg -map 0:v -map 0:a -map 2 -map 3 -map_chapters 1 \
  -c copy -c:s mov_text -c:v:1 mjpeg -disposition:v:1 attached_pic -movflags use_metadata_tags \
  -metadata location="+48.8584+002.2945/" -metadata com.apple.quicktime.location.ISO6709="+48.8584+002.2945+035.000/" \
  -metadata make=TestPhone -metadata model=TP-1 meta.mp4
```

`grain-60fps.mp4` is made the same way, with OpenH264 for its video, as BtbN's LGPL build of FFmpeg 9.0.2 carries it: H.264 at 60 frames a second, as phones record it, for six seconds, a keyframe every second, of the test pattern at 640 × 360 under a still grain, with a 440 Hz tone in AAC. At 1.3 MB it's over the smallest limit a den takes, 1 MiB, so its smaller copy is fitted to that, and it copies in moments.

```sh
ffmpeg -f lavfi -i "testsrc2=size=640x360:rate=60:duration=6,noise=alls=40:allf=u" \
  -f lavfi -i "sine=frequency=440:duration=6:sample_rate=48000" \
  -c:v libopenh264 -rc_mode bitrate -b:v 1600k -g 60 -allow_skip_frames 0 -c:a aac -b:a 128k -ac 2 \
  -map_metadata -1 -fflags +bitexact -flags:v +bitexact -flags:a +bitexact -movflags +faststart grain-60fps.mp4
```

`vp9.webm` is made with libvpx and libopus from the same build: VP9 at 640 × 360 and 30 frames a second for two seconds, a keyframe every second, of the test pattern under the still grain, with the tone in Opus, at 1.5 Mbps, so a smaller copy is worth making. The module doesn't decode VP9, so only a browser makes the copy.

```sh
ffmpeg -f lavfi -i "testsrc2=size=640x360:rate=30:duration=2,noise=alls=40:allf=u" \
  -f lavfi -i "sine=frequency=440:duration=2:sample_rate=48000" -c:v libvpx-vp9 -b:v 1500k -g 30 -c:a libopus -b:a 64k \
  -map_metadata -1 -fflags +bitexact -flags:v +bitexact -flags:a +bitexact vp9.webm
```

`late-sound.mp4` is made the same way: H.264 at 160 × 120 and 30 frames a second for a second, of the test pattern, its track counted at 90 kHz as phones count video, with the tone in AAC at 44.1 kHz starting 50 ms late, less AAC's own lead-in. The late start is an empty edit, which Firefox played seconds late in a movie whose timescale is the two's least common multiple, as FFmpeg 9 picks it.

```sh
ffmpeg -f lavfi -i "testsrc2=size=160x120:rate=30:duration=1" -itsoffset 0.05 -f lavfi -i "sine=frequency=440:duration=1:sample_rate=44100" \
  -map 0:v -map 1:a -c:v libopenh264 -b:v 200k -g 30 -c:a aac -b:a 64k -video_track_timescale 90000 \
  -map_metadata -1 -fflags +bitexact -flags:v +bitexact -flags:a +bitexact -movflags +faststart late-sound.mp4
```

`quick-60fps.mp4` is made the same way, for an emoji's frames: H.264 at 160 × 120 and 60 frames a second for half a second, of the test pattern, with no sound. At four times the frames an emoji keeps, the frames job tells the decoder to skip what nothing refers to.

```sh
ffmpeg -f lavfi -i "testsrc2=size=160x120:rate=60:duration=0.5" -c:v libopenh264 -b:v 200k -g 30 \
  -map_metadata -1 -fflags +bitexact -flags:v +bitexact -movflags +faststart quick-60fps.mp4
```

`no-key.mp4` is `late-sound.mp4`'s video with its one key frame dropped, so a decoder decodes its 29 pictures and hands none out, and with its track's length, the fourth field of its `mdhd`, then written by hand as 9,000 where it was 87,000: a tenth of a second, a tenth of what its frames take. The frames job counts its packets against the work.

```sh
ffmpeg -i late-sound.mp4 -an -c copy -bsf:v noise=drop=key -map_metadata -1 -fflags +bitexact -movflags +faststart no-key.mp4
```

`tone.mp3` is made the same way, for the soundboard's browser check, whose page prepares sounds from the kinds of files members have: a 660 Hz tone for a second and a half, in MP3 at 64 kbps, with no tags.

```sh
ffmpeg -f lavfi -i "sine=frequency=660:duration=1.5:sample_rate=44100" -c:a libmp3lame -b:a 64k -ac 1 \
  -map_metadata -1 -fflags +bitexact -flags:a +bitexact tone.mp3
```

`many-pictures.mp4` is H.264 of a gray 64 × 48 for two seconds at 30, every frame a key frame, made the same way and then merged thirty to a packet by hand, so the decoder decodes 30 pictures in each of its two packets and hands out one. The merge rewrites the sample tables of the file below, whose `moov` follows its `mdat`, so no offset moves: `stsz` and `stco` give two samples, each thirty in a row, `stsc` one sample a chunk, and `stts` each the first's 512 ticks; `mdhd`, `mvhd` and `tkhd` give the lengths those come to, and `edts` goes.

```sh
ffmpeg -f lavfi -i "color=gray:size=64x48:rate=30:duration=2" -c:v libopenh264 -b:v 100k -g 1 \
  -map_metadata -1 -fflags +bitexact -flags:v +bitexact idr.mp4
```

`crop-wrap.mkv` is a Matroska file written by hand around the ten samples of the file below, whose container crop wraps: a left of 1,000 and a right of 2^64 - 999. Its elements: an EBML header of DocType `matroska`, version 4; a Segment of an Info (TimestampScale 1,000,000), one TrackEntry (number 1, `V_MPEG4/ISO/AVC`, the file's `avcC` as its CodecPrivate, DefaultDuration 33,333,333, and a Video of PixelWidth 64, PixelHeight 48, PixelCropLeft and PixelCropRight, each crop in eight bytes), and one Cluster holding the samples as SimpleBlocks 33 ms apart, the first a key frame. Its tests set the crop by rewriting those eight bytes.

```sh
ffmpeg -f lavfi -i "testsrc2=size=64x48:rate=30:duration=0.3333" -c:v libopenh264 -b:v 100k -g 30 \
  -map_metadata -1 -fflags +bitexact -flags:v +bitexact crop-src.mp4
```

`cut-60fps.mp4` is H.264 at 64 × 48 and 60 frames a second for a second and a half, of the test pattern, with one key frame and every other frame a B frame nothing refers to, cut to its last half second by a stream copy, which keeps the 60 packets from the key frame to the cut, never handed out. BtbN's build's encoders write no frame nothing refers to, so its video is made with Ubuntu 24.04's FFmpeg 6.1.1 and its x264 (core 164 r3108), and the cut with FFmpeg 9.0.2. The frames job skips its B frames, so its 90 packets are nearly twice its 46 pictures, and pin the work in packets apart from the work in pictures.

```sh
ffmpeg -f lavfi -i "testsrc2=size=64x48:rate=60:duration=1.5" -c:v libx264 -b:v 200k \
  -x264-params "keyint=90:min-keyint=90:scenecut=0:bframes=1:b-adapt=0:b-pyramid=none" \
  -map_metadata -1 -fflags +bitexact -flags:v +bitexact skip-src.mp4
ffmpeg -ss 1 -i skip-src.mp4 -c copy -an -map_metadata -1 -fflags +bitexact -movflags +faststart cut-60fps.mp4
```

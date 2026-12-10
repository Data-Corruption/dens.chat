#!/usr/bin/env bash
# Makes the spike's clips with the pinned FFmpeg, each 320 × 318 and 2.2
# seconds, as the sample a member sent is, into DIR:
#   cam-30.mp4   H.264 at 30 fps: smooth color, a moving block, the frame
#                shaking a little, and sensor noise that changes each frame,
#                as a phone's camera gives
#   busy-30.mp4  H.264 at 30 fps: a Mandelbrot zoom, detail moving everywhere
#   cam-30.webm  cam-30 in VP9, and cam-30-av1.mp4 in AV1, for what the
#                module decodes
#   cam-30.mkv, cam-30.mov, cam-30-hevc.mp4, digits-rot90.mp4: the other
#                containers, HEVC, and a turned clip
#
# Usage: TOOLS_DIR=/path/to/tools spikes/m27-video-emoji/fixtures.sh DIR
set -euo pipefail
dir=${1:?usage: fixtures.sh DIR}
ffs=("${TOOLS_DIR:?}"/ffmpeg-n*-linux64-lgpl-*/bin/ffmpeg)
ff=${ffs[0]}
mkdir -p "$dir"
cd "$dir"
q=(-hide_banner -loglevel error -y)
cam="[0][1]overlay=x='120+80*sin(2*PI*t/2.2)':y='140+30*cos(2*PI*t/1.1)',crop=320:318:'20+8*sin(5*t)':'20+6*cos(7*t)',noise=alls=12:allf=t,format=yuv420p"
"$ff" "${q[@]}" -f lavfi -i "gradients=s=360x358:r=30:n=4:speed=0.03:c0=0x203040:c1=0xc08040:c2=0x40a060:c3=0xe0d0b0" \
  -f lavfi -i "color=c=0x802020:s=80x80:r=30" -filter_complex "$cam" -t 2.2 -c:v libopenh264 -b:v 1500k cam-30.mp4
"$ff" "${q[@]}" -f lavfi -i "mandelbrot=s=320x318:rate=30" -t 2.2 -pix_fmt yuv420p -c:v libopenh264 -b:v 1500k busy-30.mp4
"$ff" "${q[@]}" -i cam-30.mp4 -c:v libvpx-vp9 -b:v 1500k cam-30.webm
"$ff" "${q[@]}" -i cam-30.mp4 -c:v libaom-av1 -b:v 1500k -cpu-used 8 cam-30-av1.mp4
# The other kinds: cam-30 copied into MKV and MOV, in HEVC (kvazaar, which
# takes sides of eights), and FFmpeg's numbered pattern with a display
# rotation, to see the frames come out turned.
"$ff" "${q[@]}" -i cam-30.mp4 -c copy cam-30.mkv
"$ff" "${q[@]}" -i cam-30.mp4 -c copy cam-30.mov
"$ff" "${q[@]}" -i cam-30.mp4 -vf crop=320:312 -c:v libkvazaar -b:v 1500k cam-30-hevc.mp4 2>/dev/null
"$ff" "${q[@]}" -f lavfi -i testsrc=size=320x240:rate=15 -t 2 -c:v libopenh264 -pix_fmt yuv420p digits.mp4
"$ff" "${q[@]}" -display_rotation 90 -i digits.mp4 -c copy digits-rot90.mp4
ls -l cam-30.mp4 busy-30.mp4 cam-30.webm cam-30-av1.mp4 cam-30.mkv cam-30.mov cam-30-hevc.mp4 digits-rot90.mp4

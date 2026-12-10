#!/usr/bin/env bash
# Makes the share spike's files with the pinned FFmpeg: a photo, a short
# clip and a 20-second 1080p video, into DIR.
#
# Usage: TOOLS_DIR=/path/to/tools spikes/m27-share/fixtures.sh DIR
set -euo pipefail
dir=${1:?usage: fixtures.sh DIR}
ffs=("${TOOLS_DIR:?}"/ffmpeg-n*-linux64-lgpl-*/bin/ffmpeg)
ff=${ffs[0]}
mkdir -p "$dir"
cd "$dir"
"$ff" -hide_banner -loglevel error -y -f lavfi -i testsrc2=size=1280x960:rate=1 -frames:v 1 -q:v 3 st-photo.jpg
"$ff" -hide_banner -loglevel error -y -f lavfi -i testsrc2=size=320x318:rate=15 -t 2.2 -c:v libopenh264 -pix_fmt yuv420p st-clip.mp4
"$ff" -hide_banner -loglevel error -y -f lavfi -i "testsrc2=size=1920x1080:rate=30,noise=alls=40:allf=t" -t 20 \
  -c:v libopenh264 -b:v 12M -pix_fmt yuv420p st-big.mp4
ls -l st-*
sha256sum st-*

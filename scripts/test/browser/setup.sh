#!/usr/bin/env bash
# Sets up the browser checks' Incus container, or brings an existing one up
# to date: Debian 13 with Chromium, Firefox ESR, Xvfb, PulseAudio, and dunst
# for the desktop's notifications, a user tester, and in tester's
# home this branch's development binary and v1.17.0's, the voice probe, the
# pinned Node.js, the media the checks send, this directory, and the public
# site's build. Then run a check with run.sh.
#
# The checks drive real browsers through the page's features, calls
# among them. CI doesn't run them: they're the check before each
# manual test, run by hand, and they take minutes each. A check measures
# what a feature delivers, as the other page receives it, such as the
# samples it decodes and the frames its worker opens, rather than what a
# page set up: a share's sound once had its transform and its track in
# place while it reached nobody.
#
# Usage: scripts/test/browser/setup.sh [--no-build]
#   --no-build  push the binaries already built instead of building them,
#               which fails once a build.sh has emptied out/ of them
#
# Building runs ./scripts/build.sh, which empties out/, the other
# harnesses' logs in it too.
#
# Needs a local Incus daemon with access to the images: remote, as the
# lifecycle e2e does. CONTAINER names the container (dens-browsers).

set -euo pipefail
cd "$(dirname "$0")/../../.."
# shellcheck source=scripts/build/go.sh
source scripts/build/go.sh

CONTAINER=${CONTAINER:-dens-browsers}
# OLDER is the release whose development build hosts the second den in the
# collections check: one before v1.19.0, whose dens keep no collection
# links, whatever the latest release is.
OLDER=v1.17.0
build=true
case ${1:-} in
    --no-build) build=false ;;
    "") ;;
    *) echo "usage: $0 [--no-build]" >&2; exit 2 ;;
esac

as_tester() {
    incus exec "$CONTAINER" --user 1000 --group 1000 --cwd /home/tester \
        --env HOME=/home/tester --env XDG_RUNTIME_DIR=/run/user/1000 -- "$@"
}

# push FILE DEST copies a file into tester's home. A binary a running
# instance holds can't be written over, so it goes in beside and moves.
push() {
    incus file push --quiet --uid 1000 --gid 1000 --mode "${3:-0644}" "$1" "$CONTAINER/home/tester/$2.new"
    incus exec "$CONTAINER" -- mv -f "/home/tester/$2.new" "/home/tester/$2"
}

if ! incus info "$CONTAINER" >/dev/null 2>&1; then
    image=images:debian/13
    incus image info dens-e2e/debian-13 >/dev/null 2>&1 && image=dens-e2e/debian-13
    echo "Creating $CONTAINER from $image ..."
    incus launch "$image" "$CONTAINER"
    for _ in $(seq 60); do
        incus exec "$CONTAINER" -- getent hosts deb.debian.org >/dev/null 2>&1 && break
        sleep 1
    done
fi
# Whole, since grep -q leaves incus writing to a closed pipe, which
# pipefail counts as failing.
grep -q '^Status: RUNNING' <<<"$(incus info "$CONTAINER")" || incus start "$CONTAINER"
# all.sh copies the container into its lanes by the stamp this writes
# last, so a setup that fails partway leaves none to copy by.
incus exec "$CONTAINER" -- rm -f /home/tester/setup-stamp

# What the container needs, which each run sees to.
packages=(chromium firefox-esr xvfb xauth pulseaudio pulseaudio-utils dbus-user-session python3 curl ca-certificates
    fonts-dejavu-core fonts-liberation fonts-noto-color-emoji espeak-ng procps iptables sudo dunst)
if ! incus exec "$CONTAINER" -- dpkg-query -W "${packages[@]}" >/dev/null 2>&1; then
    incus exec "$CONTAINER" -- sh -c "apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends ${packages[*]} >/dev/null"
fi
incus exec "$CONTAINER" -- sh -c 'id tester >/dev/null 2>&1 || useradd -m -u 1000 -s /bin/bash tester'
# The calls check cuts the browsers' UDP to the den's media port, and this
# is all tester may run as root.
incus exec "$CONTAINER" -- sh -c 'echo "tester ALL=(root) NOPASSWD: /usr/sbin/iptables" >/etc/sudoers.d/tester-iptables && chmod 0440 /etc/sudoers.d/tester-iptables'
# The instances' control sockets, PulseAudio's and D-Bus's live in the
# runtime directory, which lingering keeps without a login.
incus exec "$CONTAINER" -- loginctl enable-linger tester
for _ in $(seq 30); do
    incus exec "$CONTAINER" -- test -d /run/user/1000 && break
    sleep 1
done

if $build; then
    ./scripts/build.sh
    mkdir -p out/browser
    go test -c -o out/browser/voice-probe ./internal/platform/http/client
    # OLDER's tree, built with this one's tools, whose pins it shares.
    older=$(mktemp -d)
    # A build that fails leaves no worktree registered.
    trap 'git worktree remove --force "$older/tree" 2>/dev/null; rm -rf "$older"' EXIT
    git worktree add --quiet --detach "$older/tree" "$OLDER"
    ln -s "$PWD/tools" "$older/tree/tools"
    (cd "$older/tree" && ./scripts/build.sh >/dev/null)
    cp "$older/tree/out/linux-amd64" out/browser/dens-dev-older
    git worktree remove --force "$older/tree"
    rmdir "$older"
    trap - EXIT
fi
node=$(./scripts/vendor.sh node | sed -n 's/^node=//p')
media=$(./scripts/vendor.sh browser-media | sed -n 's/^browser-media=//p')

echo "Pushing to $CONTAINER ..."
push out/linux-amd64 dens-dev 0755
push out/browser/dens-dev-older dens-dev-older 0755
push out/browser/voice-probe voice-probe 0755
push "$node" node 0755
as_tester mkdir -p photos videos sounds browser
for file in iphone-5.jpg pixel-2.jpg; do push "$media/$file" "photos/$file"; done
push internal/media/ffmpeg/testdata/rotated.heic photos/iphone-xr.heic
for file in iphone-x-h264.mov iphone-12-pro-hevc.mov; do push "$media/$file" "videos/$file"; done
push internal/media/ffmpeg/testdata/grain-60fps.mp4 videos/grain-60fps.mp4
push internal/media/ffmpeg/testdata/vp9.webm videos/vp9.webm
push internal/media/ffmpeg/testdata/late-sound.mp4 videos/late-sound.mp4
push internal/media/ffmpeg/testdata/with-gps.mp4 clip.mp4
push internal/media/ffmpeg/testdata/tone.mp3 sounds/tone.mp3
for file in trailer-init-0.m4s trailer-chunk-0-1.m4s trailer-chunk-0-2.m4s trailer-init-1.m4s trailer-chunk-1-1.m4s trailer-chunk-1-2.m4s; do
    push "internal/steam/testdata/$file" "videos/$file"
done
for file in scripts/test/browser/*; do push "$file" "browser/$(basename "$file")" 0755; done

# The public site, for the site check: built as the Docs workflow
# builds it, but for the address site-prep.sh serves it at. It's quick, so
# it's built each time, --no-build or not.
hugo=$(./scripts/vendor.sh hugo | sed -n 's/^hugo=//p')
rm -rf out/browser/site out/browser/site.tgz
mkdir -p out/browser
(cd docs && HUGO_ENVIRONMENT=production "$hugo" --quiet --minify --panicOnWarning \
    --baseURL http://127.0.0.1:18313/ --destination ../out/browser/site)
tar -C out/browser/site -czf out/browser/site.tgz .
push out/browser/site.tgz site.tgz
as_tester sh -c 'rm -rf site && mkdir site && tar -C site -xzf site.tgz && rm site.tgz'

# Speech for the fake microphones, about a minute of it, and a photo that
# isn't from a phone.
as_tester sh -c '[ -s speech.wav ] || espeak-ng -s 150 -w speech.wav -f browser/speech.txt'
as_tester sh -c '[ -s photo.jpg ] || ./node browser/make-photo.mjs photo.jpg'
# Each setup's own, so that all.sh's lanes are copied again after it.
as_tester sh -c "echo '$(date -u +%Y-%m-%dT%H:%M:%SZ) $SRANDOM$SRANDOM' >setup-stamp"
echo "Ready: run a check with scripts/test/browser/run.sh CHECK [BROWSER...]"

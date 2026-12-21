#!/usr/bin/env bash

# Android e2e: the Android app's development APK, built from this
# tree, in Android's emulator, joining a den behind Caddy in the browser
# checks' container, as a member's phone does.
#
# In Android 17's emulator, its screen 390 CSS pixels wide, the app
# installs, makes its data key in the Keystore, starts Dens and pairs its
# page without a token; the page takes a local password and joins the den
# through its forms, typed into by Android's keyboard, with a
# picture and an audit of each screen, and the den lists the phone by the
# name the emulator has, with its model under it; a message goes each way
# from the composer; a phone photo goes as a smaller copy, and saved from
# the viewer it reaches Downloads with no GPS or camera left in it. A call
# with the den's owner goes on through two and a half minutes off screen,
# most of them silent and sealed both ways, as the app holds its
# page as shown, and lets the page and the microphone go once the call ends.
#
# The phone's DM with the den's owner opens at once, and the two compare
# codes; and the member's notes open at version 3 of the protocol, and a note written there reads back, sealed on
# the den. A DM from the owner while the app is behind the others
# posts its notification, whose tap opens the page at the message,
# in place on the page that shows, and another, read on the den, has
# its notification taken back. Other apps share to Dens: a photo with text,
# sent by am start as the intent's data to the app stopped, text alone, and two files from
# the Files app by taps, each picked for a place, which then holds them,
# its files through the page's own chooser, and sent by the member; a
# share of the app's own file (file:) is refused, as is one naming a photo
# the app saved itself, with no grant; a share dismissed by Back leaves the
# composer's paperclip to Android's picker, which attaches nothing of it,
# and an address the shell didn't write gets none of its files. A file of
# the page's own address in the main frame runs no script, and Back still
# returns to the page. The DM's messages are set to go after a day,
# for the walk to find. An event the member marked Interested posts its
# notification as it starts, the phone's screen off, whose tap opens the
# page's events at it, and its end takes it back. Dens killed under
# the shell starts again, and the app force-stopped and opened again keeps
# its page's session; a link opens outside the page, and Back leaves it.
#
# Another app's share reaches the place the member picks and no further:
# a photo sent to the app while it's stopped, as the intent's data, lands
# in a channel's box with its text, and goes at the member's Send; text
# alone lands in the DM's; a file: address naming the app's own log is
# refused, its text alone going on; a share dismissed fills no later
# chooser, the paperclip opening Android's picker; and two files picked
# in the Files app land in the DM's box together.
#
# At 390 CSS pixels, by Android's own taps and swipes, the member
# gets around the phone layout's panes, from the rail to a channel, the list
# and the members, a swipe let go in motion never going against itself
# after the lift, and the channel dimmed or undimmed as a finger drags past halfway,
# and Back walks up them to the DMs list, closing the
# settings on the way, and out of the app. By touch, a long press opens a
# message's actions in a sheet, which a swipe down closes, and Back too; the
# keyboard comes up, shown beside the emulator's own, leaving the composer
# and the newest message in sight, and three lines go by the send button;
# and a tip opens on a tap and closes on the next. With the owner's name in
# a font and a color, the settings and Manage open as lists of pages, which
# Back walks out of, and the phone's settings hold no keyboard shortcuts or
# screen share; the viewer, on a message's two photos, moves to the second by a
# swipe, zooms by a double tap, and Back closes it; and a dialog, a sheet,
# closes by a swipe down. The owner reacts to the member's message,
# which the phone's page shows as a chip, and the member reacts to the
# owner's from the long press's quick row. The owner posts a poll,
# which the member votes on by taps, and the den counts.
#
# In a call with the owner, joined from the list, whose row shows the call's
# length, and from a text channel never back to the list, the member finds
# the call's bar and its button, watches the owner's share docked above the
# channel, full screen and back, mutes and unmutes with the button, holds it
# to talk through Android's own touch, ringing for the owner only while it's
# held, has it let go as the notification shade comes down mid-press, plays
# the soundboard's sound and hears the owner's, hears the owner leave and
# join again, the page playing the sounds through the call's context,
# and leaves from the bar. Alone in Lounge, the member opens the call's
# room, which plays YouTube's videos, so the harness needs the internet:
# two videos queued by their links, the player full screen through the
# shell, and the next video in the frame the room has, still full screen.
#
# An install of the member's own beside the owner's signs in through the
# phone's approval and shares that computer's sound, a tone; on the phone,
# by Android's own taps, Keybind relay goes on, which has Android ask to let
# Dens reach its network, allowed on its dialog, and Listen plays the
# install's sound across the link from the emulator, as media, the page held
# as shown and Wi-Fi kept awake, moving into a call's context as the phone
# joins one and back as it leaves, until Stop lets them go.
#
# Then every member's screen is walked for its picture and the audit of its
# layout, which fails on a control under 24 pixels, a list's row under 44 or
# a control only a hover shows (scripts/test/android/walk.mjs), and walked
# again with Android's font scale at 1.3, as a member with larger text has
# it. The host package's tests, which hold Android's seams, run in the
# emulator as the app.
#
# Then the app's release, from the fixture releases
# (scripts/test/android/releases.sh), updates itself: its updater
# refuses a newer release whose checksums another workflow signed, before
# downloading its APK, then, at the member's Check now in the page's
# settings, checks the release signed as it should be; the app joins
# a den, over which the notices strip shows the update until the member
# dismisses it there, while the settings keep it; and the tap on its
# notification hands the APK to Android's installer, which updates the app
# to it. Android 12's emulator, whose WebView is older than the page needs,
# runs Dens and says to update the WebView, and the release's app updates
# itself there too, checking again as Dens starts again.
#
# It runs in two persistent containers: dens-browsers, which
# scripts/test/browser/setup.sh makes and the den runs in, and
# dens-android, which scripts/test/android/setup.sh makes, with the
# emulator. Both stay; the emulators stop at the end.
#
# Usage:
#   ./scripts/test-android-e2e.sh              # build first: the den's binary, then the APKs
#   ./scripts/test-android-e2e.sh --no-build   # use the builds already in out/
#   ./scripts/test-android-e2e.sh --build-only # build, and run nothing: test.sh -all's first step
#
# It holds dens-browsers as a browser pass does, by all.sh's lock, and
# waits for one under way to end.
#
# Logs go to out/android-e2e-logs/<run>/.

set -euo pipefail
exec </dev/null

# flock holds the lock and runs this script again as its child, without
# the lock's descriptor, so what the run leaves behind in the background
# can't keep dens-browsers taken.
LOCK=/tmp/dens-browser-pass-dens-browsers.lock
if [[ -z "${DENS_BROWSERS_HELD:-}" ]]; then
  flock -n "$LOCK" true || echo ">> Waiting for dens-browsers: $(cat "$LOCK" 2>/dev/null)"
  DENS_BROWSERS_HELD=1 exec flock -o "$LOCK" bash "$0" "$@"
fi
echo "the Android e2e, PID $$, started $(date -u +%Y-%m-%dT%H:%M:%SZ)" >"$LOCK"

cd "$(dirname "$0")/.."
# shellcheck source=build/go.sh
source scripts/build/go.sh

build=true build_only=false
case ${1:-} in
  --no-build) build=false ;;
  --build-only) build_only=true ;;
  "") ;;
  *) echo "usage: $0 [--no-build|--build-only]" >&2; exit 2 ;;
esac
[[ "$(uname -m)" == x86_64 ]] || { echo "error: the Android e2e needs an x86_64 host" >&2; exit 1; }

CONTAINER=${CONTAINER:-dens-android}
APP=chat.dens.Dens.dev
# The release's app, from the fixture releases, which updates itself, and
# where the e2e serves their host: the emulator's loopback, which adb
# forwards to the container's.
RELEASE_APP=chat.dens.Dens
RELEASES_PORT=18480
# Where desk answers the walk's call, in dens-browsers.
DESK_PORT=18590
# The den the release's app joins, on the emulator's loopback, which
# adb forwards to the container's, and the page of the instance hosting it.
LOOP_DEN_PORT=18695
LOOP_PAGE_PORT=18694
# The development build empties out/, so the run's logs wait for the
# builds in a directory of their own.
RUN_LOG_DIR=$(mktemp -d)
NEW=emulator-5554
OLD=emulator-5556
passed=false

adb() { incus exec "$CONTAINER" -- /opt/android/sdk/platform-tools/adb -s "$serial" "$@"; }
phone() { scripts/test/android/phone.sh "$serial" "$@"; }
check() { incus exec "$CONTAINER" -- /root/node /root/check.mjs "$serial" "$@" | tee -a "$RUN_LOG_DIR/checks-$serial.log"; }
den() { scripts/test/android/den.sh "$@"; }
shell_log() { adb shell run-as "$APP" cat files/shell/shell.log | tr -d '\r'; }
# front is the app's activity on top.
front() { [[ $(adb shell dumpsys activity activities) =~ topResumedActivity=[^$'\n']*$APP/ ]]; }
# tap TRIES REGEX taps the first thing on screen whose text matches REGEX,
# or its description, as Android's accessibility names a page's buttons in
# a WebView, trying once a second, and keeps the screen's layout in the
# logs if it never comes, without a picture: a screen-SERIAL.png beside it
# is an earlier wait's. A WebView's node below the screen can dump with no
# height at its foot, where the tap does nothing: swipe it into view first.
tap() {
  local tries=$1 re=$2 bounds
  for _ in $(seq "$tries"); do
    bounds=$(adb exec-out uiautomator dump /dev/tty 2>/dev/null | grep -oE "(text|content-desc)=\"($re)\"[^>]*bounds=\"\[[0-9]+,[0-9]+\]\[[0-9]+,[0-9]+\]\"" |
      head -n 1 | grep -oE '\[[0-9]+,[0-9]+\]\[[0-9]+,[0-9]+\]' | tr -c '0-9\n' ' ' || :)
    if [[ -n "$bounds" ]]; then
      read -r x1 y1 x2 y2 <<<"$bounds"
      adb shell input tap $(((x1 + x2) / 2)) $(((y1 + y2) / 2))
      return 0
    fi
    sleep 1
  done
  adb exec-out uiautomator dump /dev/tty >"$RUN_LOG_DIR/screen-$serial.xml" 2>/dev/null || :
  return 1
}
# hold TRIES REGEX presses the first thing on screen REGEX names, as tap
# finds it, long enough for a long press.
hold() {
  local tries=$1 re=$2 bounds
  for _ in $(seq "$tries"); do
    bounds=$(adb exec-out uiautomator dump /dev/tty 2>/dev/null | grep -oE "(text|content-desc)=\"($re)\"[^>]*bounds=\"\[[0-9]+,[0-9]+\]\[[0-9]+,[0-9]+\]\"" |
      head -n 1 | grep -oE '\[[0-9]+,[0-9]+\]\[[0-9]+,[0-9]+\]' | tr -c '0-9\n' ' ' || :)
    if [[ -n "$bounds" ]]; then
      read -r x1 y1 x2 y2 <<<"$bounds"
      adb shell input swipe $(((x1 + x2) / 2)) $(((y1 + y2) / 2)) $(((x1 + x2) / 2)) $(((y1 + y2) / 2)) 900
      return 0
    fi
    sleep 1
  done
  adb exec-out uiautomator dump /dev/tty >"$RUN_LOG_DIR/screen-$serial.xml" 2>/dev/null || :
  return 1
}
ok() { printf '✓ %s\n' "$*"; }
fail() {
  printf '✗ %s\n' "$*" >&2
  exit 1
}

# waitfor TRIES WHAT COMMAND... runs the command once a second until it
# succeeds.
waitfor() {
  local tries=$1 what=$2
  shift 2
  for _ in $(seq "$tries"); do
    "$@" >/dev/null 2>&1 && return 0
    sleep 1
  done
  # What the screen showed, for the logs.
  if [[ -n "${serial:-}" ]]; then
    adb exec-out uiautomator dump /dev/tty >"$RUN_LOG_DIR/screen-$serial.xml" 2>/dev/null || :
    adb exec-out screencap -p >"$RUN_LOG_DIR/screen-$serial.png" 2>/dev/null || :
  fi
  fail "waited $tries s for $what"
}

# loop_den up|invite|down is a den the release's app can join,
# which a den behind Caddy isn't, since a release build can't be given its
# authority's root: a development instance in $CONTAINER, as loopden,
# hosting one at http://127.0.0.1:$LOOP_DEN_PORT, the binary the browsers'
# container runs.
loop_den() {
  local base=http://127.0.0.1:$LOOP_PAGE_PORT link uid
  uid=$(incus exec "$CONTAINER" -- id -u loopden)
  in_box() { incus exec "$CONTAINER" --user "$uid" --group "$uid" --cwd /home/loopden --env HOME=/home/loopden --env XDG_RUNTIME_DIR=/home/loopden/run -- "$@"; }
  loop_api() {
    if [[ $# -ge 3 ]]; then
      in_box curl -sS --fail-with-body -b jar -c jar -X "$1" -H "Origin: $base" -H 'Content-Type: application/json' --data "$3" "$base$2"
    else
      in_box curl -sS --fail-with-body -b jar -c jar -X "$1" -H "Origin: $base" "$base$2"
    fi
  }
  loop_id() { loop_api GET /api/dens | python3 -c 'import json, sys; print(next(x["den_id"] for x in json.load(sys.stdin)["dens"] if x["own"]))'; }
  case $1 in
    up)
      loop_den down
      incus file pull -q dens-browsers/home/tester/dens-dev "$RUN_LOG_DIR/dens-dev"
      incus file push -q --mode 0755 --uid "$uid" --gid "$uid" "$RUN_LOG_DIR/dens-dev" "$CONTAINER/home/loopden/dens-dev"
      rm -f "$RUN_LOG_DIR/dens-dev"
      in_box sh -c 'rm -rf .local/share/dens-dev/loopden jar run && mkdir -m 0700 run'
      # The instance keeps its PID, which stops it: its shell becomes it.
      in_box sh -c "echo \$\$ >den.pid && exec ./dens-dev -i loopden service run --port $LOOP_PAGE_PORT --den-port $LOOP_DEN_PORT \
        --media-udp-port 18696 --media-tcp-port 18697 >den.log 2>&1" &
      waitfor 30 "the loopback den's instance" in_box curl -s -o /dev/null "$base/api/status"
      link=$(in_box ./dens-dev -i loopden open --print)
      loop_api POST /api/pair "{\"token\":\"${link#*#token=}\"}" >/dev/null
      loop_api POST /api/password '{"password":"local password"}' >/dev/null
      loop_api POST /api/den "{\"name\":\"Loopback Den\",\"url\":\"http://127.0.0.1:$LOOP_DEN_PORT\",\"username\":\"keeper\",\"display_name\":\"Keeper\",\"password\":\"keeper den password\"}" >/dev/null
      ;;
    invite)
      loop_api POST "/api/dens/$(loop_id)/invites" '{"expires_in":3600,"max_uses":1}' | python3 -c 'import json, sys; print(json.load(sys.stdin)["invite"])'
      ;;
    down)
      # shellcheck disable=SC2016 # the container's shell expands it
      in_box sh -c 'test -f den.pid && kill "$(cat den.pid)" 2>/dev/null; rm -f den.pid' || :
      ;;
  esac
}

# type_field N TEXT taps the Nth text field on screen, as Android's
# accessibility lists a page's, and types TEXT into it.
type_field() {
  local bounds
  bounds=$(adb exec-out uiautomator dump /dev/tty 2>/dev/null | grep -oE '<node [^>]*class="android.widget.EditText"[^>]*>' | sed -n "${1}p" |
    grep -oE 'bounds="\[[0-9]+,[0-9]+\]\[[0-9]+,[0-9]+\]"' | grep -oE '\[[0-9]+,[0-9]+\]\[[0-9]+,[0-9]+\]' | tr -c '0-9\n' ' ' || :)
  [[ -n "$bounds" ]] || { adb exec-out uiautomator dump /dev/tty >"$RUN_LOG_DIR/screen-$serial.xml" 2>/dev/null || :; return 1; }
  read -r x1 y1 x2 y2 <<<"$bounds"
  adb shell input tap $(((x1 + x2) / 2)) $(((y1 + y2) / 2))
  sleep 1
  adb shell input text "${2// /%s}"
}

# stop_releases_host stops the fixture releases' host, if it runs.
stop_releases_host() {
  # shellcheck disable=SC2016 # the container's shell expands it
  incus exec "$CONTAINER" -- sh -c 'test -f /root/releases.pid && kill "$(cat /root/releases.pid)" 2>/dev/null; rm -f /root/releases.pid' || :
}

finish() {
  local status=$?
  trap - EXIT
  for serial in $NEW $OLD; do
    # adb waits for a device that isn't there.
    incus exec "$CONTAINER" -- /opt/android/sdk/platform-tools/adb devices | grep -q "^${serial}[[:space:]]*device" || continue
    phone pull >/dev/null 2>&1 && cp -r "out/android/$serial" "$RUN_LOG_DIR/" 2>/dev/null || :
    adb logcat -d --uid="$(adb shell pm list packages -U "$APP" 2>/dev/null | sed -n 's/.*uid:\([0-9]*\).*/\1/p' | tr -d '\r')" \
      >"$RUN_LOG_DIR/logcat-$serial.txt" 2>/dev/null || :
    # The release's app, from the fixture releases, which run-as can't read.
    if adb shell pm list packages "$RELEASE_APP" 2>/dev/null | grep -q "package:$RELEASE_APP\b"; then
      ANDROID_APP=$RELEASE_APP phone log >"$RUN_LOG_DIR/logcat-release-$serial.txt" 2>/dev/null || :
      adb logcat -d -s PackageInstaller:* ActivityTaskManager:I >"$RUN_LOG_DIR/logcat-installer-$serial.txt" 2>/dev/null || :
    fi
  done
  stop_releases_host
  loop_den down
  incus exec dens-browsers -- curl -s -m 3 -X POST "http://127.0.0.1:$DESK_PORT/quit" >/dev/null 2>&1 || :
  # The member's install beside desk's, its log kept.
  incus exec dens-browsers -- cat /home/tester/android-den/rden.log >"$RUN_LOG_DIR/twin.log" 2>/dev/null || :
  den twin down >/dev/null 2>&1 || :
  # The emulator keeps a density it was given across restarts, and its
  # keyboard's setting, font scale and full screen's notice.
  serial=$NEW
  if incus exec "$CONTAINER" -- /opt/android/sdk/platform-tools/adb devices | grep -q "^${serial}[[:space:]]*device"; then
    adb shell wm density reset || :
    adb shell settings put secure show_ime_with_hard_keyboard 0 || :
    adb shell settings put system font_scale 1.0 || :
    adb shell settings delete secure immersive_mode_confirmations || :
  fi
  incus exec "$CONTAINER" -- /root/box.sh halt 5554 || :
  incus exec "$CONTAINER" -- /root/box.sh halt 5556 || :
  if $passed; then
    printf '\nAndroid e2e: PASSED\nLogs: %s\n' "$RUN_LOG_DIR"
  else
    printf '\nAndroid e2e: FAILED\nLogs: %s\n' "$RUN_LOG_DIR"
    [[ "$status" -ne 0 ]] || status=1
  fi
  exit "$status"
}
# builds makes what the run installs: the den's binary, in dens-browsers,
# the APKs, and the fixture releases.
builds() {
  echo ">> Building the den's binary, and putting it in dens-browsers"
  scripts/test/browser/setup.sh >"$RUN_LOG_DIR/browser-setup.log" 2>&1 || { tail -n 30 "$RUN_LOG_DIR/browser-setup.log"; fail "setting up dens-browsers"; }
  echo ">> Building the APKs"
  ./scripts/build.sh --android >"$RUN_LOG_DIR/build.log" 2>&1 || { tail -n 30 "$RUN_LOG_DIR/build.log"; fail "building the APKs"; }
  echo ">> Building the fixture releases"
  rm -rf out/android-releases
  scripts/test/android/releases.sh out/android-releases >"$RUN_LOG_DIR/releases.log" 2>&1 ||
    { tail -n 30 "$RUN_LOG_DIR/releases.log"; fail "building the fixture releases"; }
}

# Before the trap: nothing has started that finish would stop.
if $build_only; then
  builds
  rm -rf "$RUN_LOG_DIR"
  exit 0
fi

trap finish EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

if $build; then
  builds
fi
built=$RUN_LOG_DIR
RUN_LOG_DIR="$PWD/out/android-e2e-logs/$(date -u +%Y%m%dT%H%M%SZ)-$$"
mkdir -p "$RUN_LOG_DIR"
mv "$built"/* "$RUN_LOG_DIR/" 2>/dev/null || :
rmdir "$built"
[[ -f out/android-amd64.apk ]] || fail "no out/android-amd64.apk: build it with ./scripts/build.sh --android"
[[ -f out/android-releases/version ]] || fail "no fixture releases: build them with scripts/test/android/releases.sh out/android-releases"
# The host package's tests, built as the app runs Dens: cgo through the
# NDK, for the emulator.
tools=$(./scripts/vendor.sh android 2>/dev/null | sed -n 's/^android=//p')
GOOS=android GOARCH=amd64 CGO_ENABLED=1 CC="$tools/ndk/toolchains/llvm/prebuilt/linux-x86_64/bin/x86_64-linux-android31-clang" \
  go test -c -ldflags=-checklinkname=0 -o "$RUN_LOG_DIR/host.test" ./internal/platform/host

echo ">> Setting up $CONTAINER"
scripts/test/android/setup.sh >"$RUN_LOG_DIR/android-setup.log" 2>&1 || { tail -n 30 "$RUN_LOG_DIR/android-setup.log"; fail "setting up $CONTAINER"; }
echo ">> Starting the den"
den up | tee -a "$RUN_LOG_DIR/den.log"
general=$(den general)

incus file push -q scripts/test/browser/screens.mjs scripts/test/android/walk.mjs scripts/test/android/drive.mjs "$CONTAINER/root/"
walk() { incus exec "$CONTAINER" --env WALK_PREFIX="${WALK_PREFIX:-phone-}" -- /root/node /root/walk.mjs "$serial" /root/walk /root/walk-ctx.json "$@" | tee -a "$RUN_LOG_DIR/walk-$serial.log"; }
incus exec "$CONTAINER" -- rm -rf /root/walk

echo ">> Android 17"
serial=$NEW
incus exec "$CONTAINER" -- /root/box.sh boot a17 5554
adb uninstall "$APP" >/dev/null 2>&1 || :
# The phone layout, at 390 CSS pixels, its 1080-pixel screen at 443
# dpi, from the first screen on; and a name of the phone's own, as a
# phone's owner gives it in Android's settings, which dens list it by
# beside its model.
adb shell wm density 443
adb shell settings put system font_scale 1.0
adb shell "settings put global device_name 'Dens e2e phone'"
# Android says once, as an app first hides the bars, how to leave full
# screen, and its notice takes the Back that should leave it: a
# phone's member reads it once, and the walk has read it.
adb shell settings put secure immersive_mode_confirmations confirmed
phone install amd64 >/dev/null
# The app's first start makes its key and pairs its page; trusting the
# den's authority needs the app's files, so Dens starts again with it.
phone start
waitfor 60 "the page" check paired
phone trust >/dev/null
adb shell input keyevent KEYCODE_HOME
sleep 2
# The app's icon as Android draws it, for the logs: nothing reads it.
adb shell am start -a android.settings.APPLICATION_DETAILS_SETTINGS -d "package:$APP" >/dev/null 2>&1 || :
sleep 2
adb exec-out screencap -p >"$RUN_LOG_DIR/icon-$serial.png" 2>/dev/null || :
adb shell input keyevent KEYCODE_HOME
phone stop
phone start
waitfor 60 "the page again" check paired
[[ $(shell_log | grep -c 'page: pairing the page') == 1 ]] || fail "the page paired more than once"
shell_log | grep -q 'keys: made the data key' || fail "no data key made"
ok "installed: the shell made the data key in the Keystore, started Dens, and paired the page without a token"

# The den keeps the members runs before made: each run's is new. The page
# takes the local password and joins through its forms, with the keyboard
# shown beside the emulator's own.
member=android_$(date +%s)
printf '{"invite":"%s","member":"%s","name":"%s","password":"%s den password","local":"phone local password","device":"Dens e2e phone","model":"%s"}\n' \
  "$(den invite)" "$member" "${member^}" "$member" "$(adb shell getprop ro.product.model | tr -d '\r')" | incus exec "$CONTAINER" -- sh -c 'cat > /root/walk-ctx.json'
adb shell settings put secure show_ime_with_hard_keyboard 1
walk first || fail "setting the local password and joining the den through the page's forms"
adb shell settings put secure show_ime_with_hard_keyboard 0
ok "the page took the local password and joined the den through its forms, by Android's taps and keyboard, and the den lists the phone by its name, with its model under it"
phone drive go "$(phone drive eval 'location.origin' | tr -d '"')/" >/dev/null
check general
check say "hello from the phone"
den say "$general" "hello from desk" >/dev/null
check heard "hello from desk"
# A link to the page's own address would load in the WebView, in place,
# and the page reads its address's fragment: a message's shows as text.
own_page=$(phone drive eval 'location.origin' | tr -d '"')
den say "$general" "mine $own_page/#share=1&text=not%20yours and theirs https://example.com/elsewhere" >/dev/null
check heard "theirs https://example.com/elsewhere"
linked=$(phone drive eval "JSON.stringify([...document.querySelectorAll('[data-id] a[href]')].map((a) => a.href).filter((h) => h.startsWith(location.origin) || h.includes('example.com/elsewhere')))")
[[ $linked == *'https://example.com/elsewhere'* && $linked != *"$own_page"* ]] || fail "the links drawn of desk's message: $linked"
ok "joined the den, a message went each way, and a link to the page's own address showed as text"

incus file push -q "$(./scripts/vendor.sh browser-media 2>/dev/null | sed -n 's/^browser-media=//p')/pixel-2.jpg" "$CONTAINER/root/pixel-2.jpg"
incus exec "$CONTAINER" -- sh -c "/opt/android/sdk/platform-tools/adb -s $serial shell -T \"run-as $APP sh -c 'mkdir -p files/e2e && cat > files/e2e/pixel-2.jpg'\" </root/pixel-2.jpg"
check photo "/data/user/0/$APP/files/e2e/pixel-2.jpg"
# A run before that failed left its photo in Downloads, which outlives the
# app that saved it, and MediaStore numbers a name only 32 times: those go
# first. This run's is then the name that's new, once the shell has
# written it.
adb shell "rm -f /sdcard/Download/pixel-2*"
downloads() { adb shell ls /sdcard/Download/ | tr -d '\r' | grep '^pixel-2' || :; }
saved() { shell_log | grep -q 'download: saved'; }
before=$(downloads)
check download
waitfor 30 "the photo saved" saved
name=$(downloads | grep -vxF -e "$before" | head -n 1)
[[ -n "$name" ]] || fail "no new photo in Downloads"
adb pull "/sdcard/Download/$name" /root/saved.jpg >/dev/null 2>&1
incus file pull -q "$CONTAINER/root/saved.jpg" "$RUN_LOG_DIR/saved.jpg"
written=$(shell_log | sed -n 's/.*download: saved \([0-9]*\) bytes.*/\1/p' | tail -n 1)
[[ "$(stat -c %s "$RUN_LOG_DIR/saved.jpg")" == "$written" ]] || fail "Downloads holds $(stat -c %s "$RUN_LOG_DIR/saved.jpg") bytes of the $written the shell wrote"
exiftool=$(./scripts/vendor.sh exiftool 2>/dev/null | sed -n 's/^exiftool=//p')
left=$("$exiftool" -s -s -s -GPS:all -Make -Model -DateTimeOriginal "$RUN_LOG_DIR/saved.jpg")
[[ -z "$left" ]] || fail "the saved photo kept: $left"
# It stays for the shares, where it's a file the app itself saved, and
# goes after.
kept_photo=$name
ok "a phone photo went as its smaller copy, and saved from the viewer it reached Downloads, its GPS and camera gone"

# A file of the page's own address in the main frame, as an address typed
# would open it, runs no script, so the page can't step back from it
# itself: Back still returns to the page.
shown_file=$(phone drive eval "document.querySelector('img[src*=\"/files/\"]')?.src || ''" | tr -d '"')
[[ $shown_file == http://localhost:*/api/dens/*/files/* ]] || fail "no photo's address on the page: $shown_file"
phone drive go "$shown_file" >/dev/null
at_file() { [[ $(phone drive url) == */api/dens/*/files/* ]]; }
waitfor 10 "the photo's file in the main frame" at_file
adb shell input keyevent KEYCODE_BACK
on_page() { [[ $(phone drive eval '!!document.querySelector("[data-frame]")' 2>/dev/null) == true ]]; }
waitfor 15 "the page again, by Back" on_page
front || fail "Back from the file left the app"
shell_log | grep -q 'page: stepped back from a document that runs no script' || fail "Back returned from the file by the page's own step back, not the WebView's"
ok "a file of the page's own address, in the main frame, ran no script, and Back returned to the page"

# A call with desk, whose fake microphone speaks but for most of the two
# and a half minutes the phone's screen is off. The emulator's microphone
# hears silence, so the phone's page hears and sends nothing then: Chromium
# would freeze a page that quiet a minute after it hid, but the app tells
# its WebView it shows while the page has the microphone.
echo ">> A call, off screen"
# The den seals its calls: each page's notes on its frames, which
# its Dens logs at debug, say what it sealed and opened on the voices'
# track.
phone drive api POST /api/settings '{"logLevel":"debug"}' | grep -q '^200' || fail "turning the phone's debug logs on"
incus file push -q --uid 1000 --gid 1000 scripts/test/android/call.mjs dens-browsers/home/tester/browser/call.mjs
incus exec dens-browsers --user 1000 --group 1000 --cwd /home/tester/browser --env HOME=/home/tester --env XDG_RUNTIME_DIR=/run/user/1000 -- \
  /home/tester/node call.mjs desk 215 quiet 20 150 >"$RUN_LOG_DIR/call-desk.log" 2>&1 &
desk_call=$!
sleep 5
incus exec "$CONTAINER" -- /root/node /root/call.mjs phone 200 "$serial" >"$RUN_LOG_DIR/call-phone.log" 2>&1 &
phone_call=$!
sleep 3
[[ $(phone allow) == "allowed 2" ]] || fail "Android didn't ask for the microphone and notifications"
granted() { shell_log | grep -q 'page: granted it the microphone'; }
waitfor 20 "the page to get the microphone" granted
routed() { shell_log | grep -q 'audio: the call plays on the loudspeaker as the call starts'; }
waitfor 20 "the call's route" routed
# Whole, since grep -q leaves adb writing to a closed pipe, which
# pipefail counts as failing.
services() { adb shell dumpsys activity services "$APP"; }
[[ $(services) == *'types=0x40000080'* ]] || fail "the service hasn't the microphone's type"
[[ $(adb shell dumpsys notification --noredact) == *'In a call, on the loudspeaker'* ]] || fail "no call in the service's notification"
ok "Android asked for the microphone and notifications, the service took the microphone's type, and the call went to the loudspeaker"
sleep 8
adb shell input keyevent KEYCODE_SLEEP
off=$(date +%s%3N)
sleep 150
adb shell input keyevent KEYCODE_WAKEUP
on=$(date +%s%3N)
adb shell wm dismiss-keyguard >/dev/null 2>&1 || :
wait "$phone_call" || fail "the phone's side of the call: $(tail -n 3 "$RUN_LOG_DIR/call-phone.log")"
wait "$desk_call" || fail "desk's side of the call: $(tail -n 3 "$RUN_LOG_DIR/call-desk.log")"
"$(./scripts/vendor.sh node 2>/dev/null | sed -n 's/^node=//p')" scripts/test/android/call.mjs judge \
  "$RUN_LOG_DIR/call-phone.log" "$RUN_LOG_DIR/call-desk.log" "$off" "$on" | tee "$RUN_LOG_DIR/call-judged.log" ||
  fail "the call off screen"
# Each side sealed what it sent and opened what the other did, and
# neither page stopped a sender its browser sent around its seal.
frames() { grep -oE 'voice frames sealed [0-9]+, opened [0-9]+(, [0-9]+ empty)?, dropped [0-9]+' | tail -n 1; }
both() { [[ "$1" =~ frames\ sealed\ ([0-9]+),\ opened\ ([0-9]+) ]] && ((BASH_REMATCH[1] > 0 && BASH_REMATCH[2] > 0)); }
phone_log=$(phone drive eval "fetch('/api/logs').then((r) => r.text())" || :)
desk_log=$(den api GET /api/logs || :)
phone_frames=$(frames <<<"$phone_log" || :)
desk_frames=$(frames <<<"$desk_log" || :)
both "$phone_frames" || fail "the phone's notes don't show its call sealed both ways: ${phone_frames:-none}"
both "$desk_frames" || fail "desk's notes don't show its call sealed both ways: ${desk_frames:-none}"
! grep -q 'its browser sent .* unsealed' <<<"$phone_log$desk_log" || fail "a page stopped a sender its browser sent around its seal"
ok "the call was sealed both ways, by the pages' notes: the phone's $phone_frames, desk's $desk_frames"
ended() { shell_log | grep -q 'service: the page stopped recording, so its call is over'; }
waitfor 25 "the call's end" ended
shell_log | grep -q 'page: no longer held' || fail "the page still held after its call"
[[ $(services) == *'types=0x40000000'* ]] || fail "the service kept the microphone's type after the call"
ok "the call held through $(((on - off) / 1000)) s off screen, both ways, and once it ended the service let the microphone and the page go"

# Notifications. Desk and the phone's member's DM opens at once,
# and they compare codes, each typing the code the other reads out;
# the member turns DMs on in the page's settings. Android asked for notifications at the call, which the
# member allowed, so it doesn't ask again. A DM from desk while the app is
# behind the others posts through the shell, and its tap opens the page at
# the message; read on the den, the next is taken back.
echo ">> A DM's notification"
pagejson() { phone drive eval "fetch('$1').then((r) => r.json()).then((v) => $2)" | tr -d '"'; }
den_id=$(pagejson /api/dens 'v.dens[0].den_id')
member_id=$(pagejson "/api/dens/$den_id/state" 'v.me.id')
dm=$(den dm "$member_id")
desk_id=$(den api GET "/api/dens/$den_id/state" | python3 -c 'import json, sys; print(json.load(sys.stdin)["me"]["id"])')
# Each shows its own code once its Dens kept the other's identity.
desk_code="" phone_code=""
for _ in $(seq 60); do
  desk_code=$(den api GET "/api/dens/$den_id/members/$member_id/code" 2>/dev/null | python3 -c 'import json, sys; print(json.load(sys.stdin).get("mine", ""))' || :)
  phone_code=$(pagejson "/api/dens/$den_id/members/$desk_id/code" "v.mine || ''")
  [[ -n "$desk_code" && -n "$phone_code" ]] && break
  sleep 0.5
done
[[ -n "$desk_code" && -n "$phone_code" ]] || fail "the members' codes never came"
den api POST "/api/dens/$den_id/members/$member_id/compare" "{\"digits\":\"$phone_code\"}" | grep -q '"verified":true' || fail "desk's comparison of codes"
phone drive api POST "/api/dens/$den_id/members/$desk_id/compare" "{\"digits\":\"$desk_code\"}" | grep -q '^200' || fail "the phone's comparison of codes"
ok "the phone's DM with desk opened at once, and the two compared codes"
# The member's notes, at version 3 of the protocol, which the
# phone's Dens and desk's den both speak: the phone opens them, which the
# den makes, writes one, and reads it back opened under the key its seal
# makes; desk's den holds it, sealed, in the member's notes alone.
[[ $(pagejson "/api/dens/$den_id/state" 'v.has_notes') == true ]] || fail "the phone's Dens has no notes at desk's den"
phone drive api POST "/api/dens/$den_id/notes" | grep -q '^200' || fail "opening the notes"
notes=$(pagejson "/api/dens/$den_id/state" "(v.channels.find((c) => c.kind === 'notes') || {}).id || ''")
[[ -n "$notes" ]] || fail "the notes never reached the phone's Dens"
nonce=$(python3 -c 'import secrets; print(secrets.token_urlsafe(16))')
phone drive api POST "/api/dens/$den_id/channels/$notes/messages" "{\"nonce\":\"$nonce\",\"text\":\"a note on the phone\"}" | grep -q '^200' ||
  fail "writing a note"
noted() { [[ $(pagejson "/api/dens/$den_id/channels/$notes/messages" "v.messages.some((m) => m.text === 'a note on the phone' && !m.locked)") == true ]]; }
waitfor 20 "the note read back on the phone" noted
held=$(incus exec dens-browsers --user 1000 --group 1000 -- python3 -c '
import sqlite3, sys
db = sqlite3.connect("/home/tester/.local/share/dens-dev/sden/data/db/app.db")
print(*db.execute("SELECT count(*), sum(instr(text, CAST(? AS BLOB)) > 0) FROM den_messages WHERE channel_id = ?", ("a note on the phone", int(sys.argv[1]))).fetchone())
' "$notes")
[[ "$held" == "1 0" ]] || fail "desk's den holds the notes as $held: one note, none in the clear, was wanted"
ok "the phone opened its member's notes at version 3 of the protocol, wrote one and read it back, which desk's den holds sealed"
phone drive api POST /api/settings '{"notifications":{"dms":true}}' | grep -q '^200' || fail "turning DMs on"
adb shell input keyevent KEYCODE_HOME
sleep 2
notifications() { adb shell dumpsys notification --noredact | tr -d '\r'; }
shows() { [[ $(notifications) == *"$1"* ]]; }
first=$(den say "$dm" "a DM for the phone")
waitfor 20 "the DM's notification" shows "a DM for the phone"
[[ $(notifications) == *"pkg=$APP"*"channel=messages"* ]] || fail "the notification isn't the app's, in its Messages channel"
! shell_log | grep -q 'asking Android for POST_NOTIFICATIONS' || fail "Android was asked for notifications again"
# The page, which still shows behind the others, takes the tap in place,
# as a call on it needs: what it holds now is there after.
phone drive eval 'window.heldOver = true' >/dev/null
adb shell cmd statusbar expand-notifications
sleep 2
# The notification's icon, for the logs too.
adb exec-out screencap -p >"$RUN_LOG_DIR/shade-$serial.png" 2>/dev/null || :
bounds=$(adb exec-out uiautomator dump /dev/tty 2>/dev/null | grep -oE 'text="a DM for the phone"[^>]*bounds="\[[0-9]+,[0-9]+\]\[[0-9]+,[0-9]+\]"' |
  head -n 1 | grep -oE '\[[0-9]+,[0-9]+\]\[[0-9]+,[0-9]+\]' | tr -c '0-9\n' ' ' || :)
[[ -n "$bounds" ]] || fail "no notification to tap in the shade"
read -r x1 y1 x2 y2 <<<"$bounds"
adb shell input tap $(((x1 + x2) / 2)) $(((y1 + y2) / 2))
waitfor 20 "the page in front" front
check at "$den_id/$dm/$first" >/dev/null || fail "the tap didn't open the page at the DM's message"
shell_log | grep -q "page: opening a notification's message" || fail "the shell didn't open the message"
[[ $(phone drive eval 'window.heldOver === true') == true ]] || fail "the tap loaded the page again rather than opening the message on it"
ok "a DM posted its notification while the app was behind the others, and its tap opened the page at the message, in place"
adb shell input keyevent KEYCODE_HOME
sleep 2
second=$(den say "$dm" "another DM for the phone")
waitfor 20 "the second DM's notification" shows "another DM for the phone"
phone drive api PUT "/api/dens/$den_id/channels/$dm/read" "{\"message_id\":\"$second\"}" | grep -q '^200' || fail "reading the DM"
hidden() { ! shows "another DM for the phone"; }
waitfor 20 "the notification taken back" hidden
ok "read on the den, the DM's notification was taken back"
# Shares from other apps, each into the page that shows: its picker of
# places opens over it, and the member's tap on one puts the share in its
# box, the shell answering the page's own chooser with the share's files.
# The shell logs each share's counts, never what it holds.
echo ">> Shares from other apps"
shared() { shell_log | grep ' share: ' | tail -n 1; }
said() { [[ $(shared) == *"$1"* ]]; }
answered() { shell_log | grep -c "share: answered the page's chooser" || :; }
photo=share-$member.jpg
note=share-$member.txt
adb push /root/pixel-2.jpg "/sdcard/Download/$photo" >/dev/null
echo "a note shared from the Files app" | adb shell "cat > /sdcard/Download/$note"
media_id() {
  adb shell content query --uri content://media/external/images/media --projection _id --where "\"_display_name='$photo'\"" |
    tr -d '\r' | sed -n 's/.*_id=\([0-9]*\).*/\1/p' | head -n 1
}
indexed() { [[ -n "$(media_id)" ]]; }
waitfor 20 "the shared photo in MediaStore" indexed
uri=content://media/external/images/media/$(media_id)
# The first share starts the app, which loads the page with it; am grants
# the app only the intent's data, so the photo is both.
phone stop
adb shell "am start -a android.intent.action.SEND -t image/jpeg -d $uri --eu android.intent.extra.STREAM $uri --grant-read-uri-permission \
  --es android.intent.extra.TEXT 'a photo from another app' -p $APP" >/dev/null
waitfor 20 "the photo's share taken" said "took 1 files, text; refused 0, couldn't open 0"
waitfor 30 "the page" check paired
check share general 1 "a photo from another app" >/dev/null || fail "sharing the photo to general"
said "answered the page's chooser with 1 of 1 files" || fail "the shell didn't answer the page's chooser with the photo: $(shared)"
check sent "a photo from another app" "$photo" >/dev/null || fail "sending the shared photo"
ok "a photo and text shared by am start, as the intent's data, started the app, went to general, picked by a tap, its photo through the page's own chooser, and the member sent them"
text='shared text & 🦊 #tag 100%'
adb shell "am start -a android.intent.action.SEND -t text/plain --es android.intent.extra.TEXT '$text' -p $APP" >/dev/null
waitfor 10 "the text's share taken" said "took 0 files, text"
check share Desk 0 "$text" >/dev/null || fail "sharing text to the DM with desk"
check sent "$text" >/dev/null || fail "sending the shared text"
ok "text alone shared went whole to the DM with desk, and the member sent it"
# Another document of the page's address in the main frame, as the
# licenses the settings link to, reads no fragment: a share loads the page
# anew over it.
phone drive go "$own_page/licenses" >/dev/null
at_licenses() { [[ $(phone drive url) == */licenses ]]; }
waitfor 10 "the licenses in the main frame" at_licenses
adb shell "am start -a android.intent.action.SEND -t text/plain --es android.intent.extra.TEXT 'over the licenses' -p $APP" >/dev/null
waitfor 30 "the page, loaded anew" check paired
check share general 0 "over the licenses" >/dev/null || fail "sharing text over the licenses to general"
check sent "over the licenses" >/dev/null || fail "sending the text shared over the licenses"
ok "a share that came while the licenses showed loaded the page anew, and its text went"
# Any app, or adb, can name a file of the app's own: the shell takes
# content Uris of other apps alone.
own=file:///data/user/0/$APP/files/shell/shell.log
adb shell "am start -a android.intent.action.SEND -t text/plain -d $own --eu android.intent.extra.STREAM $own --es android.intent.extra.TEXT 'not the app files' -p $APP" >/dev/null
waitfor 10 "the file: share refused" said "took 0 files, text; refused 1, couldn't open 0"
check share general 0 "not the app files" >/dev/null || fail "the file: share's text, with no file, to general"
check sent "not the app files" >/dev/null || fail "sending the file: share's text"
ok "a share of the app's own file, by a file: Uri, was refused, and its text alone went"
# The photo the app saved to Downloads is the app's to read with no grant,
# and any app can name it: the shell takes none of MediaStore's that its
# sender didn't grant.
saved_id() {
  adb shell content query --uri content://media/external/downloads --projection _id --where "\"_display_name='$kept_photo'\"" |
    tr -d '\r' | sed -n 's/.*_id=\([0-9]*\).*/\1/p' | head -n 1
}
[[ -n "$(saved_id)" ]] || fail "the saved photo isn't in MediaStore's Downloads"
saved_uri=content://media/external/downloads/$(saved_id)
adb shell "am start -a android.intent.action.SEND -t image/jpeg --eu android.intent.extra.STREAM $saved_uri --es android.intent.extra.TEXT 'not the app download' -p $APP" >/dev/null
waitfor 10 "the app's own download refused" said "took 0 files, text; refused 1, couldn't open 0"
check share general 0 "not the app download" >/dev/null || fail "the ungranted share's text, with no file, to general"
check sent "not the app download" >/dev/null || fail "sending the ungranted share's text"
ok "a share naming the photo the app saved itself, with no grant, was refused, though the app can open it, and its text alone went"
# The same photo with its sender's grant, as a gallery shares it, is
# taken: Android records the grant though the app could read the photo.
adb shell "am start -a android.intent.action.SEND -t image/jpeg -d $saved_uri --eu android.intent.extra.STREAM $saved_uri --grant-read-uri-permission \
  --es android.intent.extra.TEXT 'the app download, granted' -p $APP" >/dev/null
waitfor 10 "the granted share of the app's download taken" said "took 1 files, text; refused 0, couldn't open 0"
check share general 1 "the app download, granted" >/dev/null || fail "sharing the granted download to general"
check sent "the app download, granted" "$kept_photo" >/dev/null || fail "sending the granted download"
adb shell rm "'/sdcard/Download/$kept_photo'"
ok "the same photo, granted by its sender as a gallery grants it, was taken, and the member sent it"
# A share dismissed holds its photo in the shell, which no other chooser
# gets: the composer's paperclip still opens Android's picker.
before=$(answered)
adb shell "am start -a android.intent.action.SEND -t image/jpeg -d $uri --eu android.intent.extra.STREAM $uri --grant-read-uri-permission -p $APP" >/dev/null
waitfor 10 "the share taken" said "took 1 files, no text"
check picker 1 "" >/dev/null || fail "no picker for the share"
adb shell input keyevent KEYCODE_BACK
check unpicked >/dev/null || fail "Back didn't dismiss the share's picker"
tap 10 'Add to this message' || fail "no paperclip in general's composer"
tap 10 'Attach files' || fail "no Attach files"
picking() { [[ $(adb shell dumpsys activity activities) =~ topResumedActivity=[^$'\n']*com.google.android.documentsui/ ]]; }
waitfor 10 "Android's picker" picking
adb shell input keyevent KEYCODE_BACK
waitfor 10 "the page in front" front
check box "" 0 >/dev/null || fail "something went in general's box"
[[ $(answered) == "$before" ]] || fail "the shell answered a chooser with a share dismissed"
ok "a share dismissed by Back left the composer's paperclip to Android's picker, which attached nothing of it"
# The shell still holds that photo. An address the shell didn't write, as
# a link's would be, names a share with a file and an ID of its own: the
# picker opens, and its pick gets nothing of the photo.
phone drive eval "location.hash = 'share=1&id=00000000000000000000000000000000&text=not%20the%20shell', true" >/dev/null
check picker 1 "not the shell" >/dev/null || fail "no picker for the address's share"
check refused general >/dev/null || fail "the address's share got a file"
[[ $(answered) == "$before" ]] || fail "the shell answered a chooser that asked by another ID"
said "a chooser asked by another share's ID, and got none" || fail "the shell didn't refuse the chooser by its ID, holding the photo: $(shared)"
adb shell input keyevent KEYCODE_BACK
check unpicked >/dev/null || fail "Back didn't dismiss the address's picker"
check box "" 0 >/dev/null || fail "something went in general's box"
ok "a share told by an address the shell didn't write got none of the photo the shell held: its chooser was refused"
# am sends one Uri at most, so two files come from the Files app.
adb shell am start -a android.intent.action.VIEW -d content://com.android.providers.downloads.documents/root/downloads -t vnd.android.document/root >/dev/null
hold 10 "$photo" || fail "no shared photo in the Files app"
tap 10 "$note" || fail "no shared note in the Files app"
tap 10 'Share' || fail "no Share in the Files app"
tap 10 'Dens \(development\)' || fail "no Dens in Android's share sheet"
waitfor 20 "the page in front" front
waitfor 10 "the Files app's share taken" said "took 2 files, no text; refused 0, couldn't open 0"
check share Desk 2 "" >/dev/null || fail "sharing two files to the DM with desk"
said "answered the page's chooser with 2 of 2 files" || fail "the shell didn't answer the page's chooser with both files: $(shared)"
check sent "" "$photo" "$note" >/dev/null || fail "sending the two shared files"
adb shell am force-stop com.google.android.documentsui
adb shell rm -f "/sdcard/Download/$photo" "/sdcard/Download/$note"
adb shell content delete --uri content://media/external/file --where "\"_display_name LIKE 'share-%'\""
ok "a photo and a note shared from the Files app, by taps, went to the DM with desk, both through the page's own chooser, and the member sent them"

# The DM's messages go after a day, as the phone check's DM's do, so the
# walk finds the line where its time was set, and the time in its header.
den api PUT "/api/dens/$den_id/dms/$dm/expiry" '{"expires_after":86400}' >/dev/null || fail "setting the DM's time"

# An event: desk makes one in Lounge, starting within the minute,
# which the phone's member marks Interested. With the phone's screen off,
# desk's den tells the phone's Dens as it starts, which posts the
# notification as a message's, in the Messages channel; awake, its tap
# opens the page's events at it, in place.
echo ">> An event's start, the screen off"
lounge=$(den api GET "/api/dens/$den_id/state" | python3 -c 'import json, sys; print(next(c["id"] for c in json.load(sys.stdin)["channels"] if c["name"] == "Lounge"))')
at=$(($(date +%s) * 1000 + 40000))
event=$(den api POST "/api/dens/$den_id/events" "{\"name\":\"Game night on the phone\",\"starts_at\":$at,\"ends_at\":$((at + 3600000)),\"channel_id\":\"$lounge\"}" |
  python3 -c 'import json, sys; print(json.load(sys.stdin)["id"])')
listed() { [[ $(pagejson "/api/dens/$den_id/state" "(v.events || []).some((e) => e.id === '$event')") == true ]]; }
waitfor 20 "the event on the phone" listed
phone drive api PUT "/api/dens/$den_id/events/$event/interest" | grep -q '^200' || fail "marking the event Interested"
adb shell input keyevent KEYCODE_SLEEP
asleep() { [[ $(adb shell dumpsys power | tr -d '\r') =~ mWakefulness=(Asleep|Dozing) ]]; }
waitfor 10 "the screen off" asleep
waitfor 90 "the event's notification" shows "Game night on the phone"
asleep || fail "the screen woke before the event's notification"
[[ $(notifications) == *"pkg=$APP"*"channel=messages"* ]] || fail "the event's notification isn't the app's, in its Messages channel"
shows "Live now in Lounge" || fail "the event's notification doesn't say it's live, in Lounge"
ok "with the phone's screen off, the event it marked Interested posted its notification as it started"
adb shell input keyevent KEYCODE_WAKEUP
adb shell wm dismiss-keyguard >/dev/null 2>&1 || :
phone drive eval 'window.heldOver = true' >/dev/null
adb shell cmd statusbar expand-notifications
sleep 2
tap 10 'Game night on the phone' || fail "no event's notification to tap in the shade"
waitfor 20 "the page in front" front
opened() { [[ $(phone drive eval "location.pathname === '/den/$den_id/events' && !!document.querySelector('[data-event=\"$event\"]')") == true ]]; }
waitfor 20 "the page's events open at the event" opened
[[ $(phone drive eval 'window.heldOver === true') == true ]] || fail "the tap loaded the page again rather than opening the event on it"
den api POST "/api/dens/$den_id/events/$event/end" >/dev/null || fail "ending the event"
gone() { ! shows "Game night on the phone"; }
waitfor 20 "the event's notification taken back" gone
ok "its tap opened the page's events at it, in place, and ended, its notification was taken back"

adb shell run-as "$APP" sh -c "'kill -9 \$(pidof libdens.so)'"
waitfor 30 "Dens started again" sh -c "scripts/test/android/phone.sh $serial log -s Dens:* | grep -q 'Dens ended (signal 9)'"
waitfor 30 "the page again" check paired
adb shell input keyevent KEYCODE_HOME
sleep 2
phone stop
phone start
waitfor 30 "the page after a force-stop" check paired
[[ $(shell_log | grep -c 'page: pairing the page') == 1 ]] || fail "the page paired again after a force-stop"
ok "Dens killed started again, and the app force-stopped kept its page's session"

page_origin=$(phone drive eval 'location.origin')
phone drive eval 'location.href = "https://example.com/", true' >/dev/null
waitfor 10 "the link to go out" sh -c "scripts/test/android/phone.sh $serial log -s Dens:* | grep -q 'a https link went out'"
[[ $(phone drive eval 'location.origin') == "$page_origin" ]] || fail "the page left for the link"
# The browser takes a while to come up the first time, and would come up
# over the page again: each move waits for the last.
behind() { ! front; }
waitfor 20 "the link's app in front" behind
adb shell am start -n "$APP/chat.dens.shell.PageActivity" >/dev/null 2>&1
waitfor 10 "the page in front again" front
# A page opened afresh starts in the place its member last went to: a
# den's list, a level above its first address, or the DMs list, which is
# that address. Back goes down to it, and from it leaves.
at_first() { [[ $(phone drive eval 'location.pathname') == '"/"' ]]; }
if ! at_first; then
  adb shell input keyevent KEYCODE_BACK
  waitfor 5 "Back to reach the page's first address" at_first
  front || fail "Back left the page above its first address"
fi
adb shell input keyevent KEYCODE_BACK
waitfor 5 "Back to leave the page at its first address" behind
ok "a link opened outside the page, and Back left it"

# The phone layout, in a page opened afresh, whose history begins at
# the DMs list. Desk sends a message of two photos, for the viewer's swipe.
echo ">> Getting around, at 390 pixels"
random=$(den channel random)
den api PATCH "/api/dens/$den_id/channels/$general" '{"description":"Anything goes here: say hi, and **be kind**.\nA second line, which shows once the description is opened."}' >/dev/null
photos="\"$(den upload photos/pixel-2.jpg one.jpg)\",\"$(den upload photos/iphone-5.jpg two.jpg)\""
den say "$general" "two photos from desk" "$photos" >/dev/null
phone start
waitfor 20 "the page in front" front
waitfor 30 "the page" check paired
printf '{"den":"%s","general":"%s","random":"%s","dm":"%s"}\n' "$den_id" "$general" "$random" "$dm" |
  incus exec "$CONTAINER" -- sh -c 'cat > /root/walk-ctx.json'
walk around || fail "getting around the phone layout"
ok "from the rail, by Android's own taps and swipes, the member got to a channel, the list and the members and back, a swipe never against itself after its lift and the channel's dim following a drag past halfway, and Back closed the settings, went up to the DMs list, and left the app"
# The emulator has a keyboard of its own, which keeps Android's from
# showing unless told to.
adb shell settings put secure show_ime_with_hard_keyboard 1
phone start
waitfor 20 "the page in front" front
walk touch || fail "touch at 390 pixels"
adb shell settings put secure show_ime_with_hard_keyboard 0
ok "by Android's own touch, a long press opened a message's actions in a sheet, which a swipe down and Back closed; with the keyboard up, the composer and the newest message stayed in sight, and three lines went by the send button; and a tip opened on a tap"
phone start
waitfor 20 "the page in front" front
# Desk's name in a font and a color, which the walk finds drawn in
# the WebView.
den api PATCH "/api/dens/$den_id/me" '{"name_style":{"font":"pacifico","color":"#c084fc"}}' >/dev/null
walk pages || fail "dialogs, the settings and the viewer at 390 pixels"
ok "the settings and Manage opened as lists of pages, which Back walked out of, and the phone's settings held no keyboard shortcuts or screen share; the viewer moved to a message's second photo by a swipe, zoomed by a double tap, and Back closed it; a dialog, a sheet, closed by a swipe down; and desk's name showed in its font"
# Reactions: desk reacts to the member's message, which the phone's
# page shows as a chip; the member reacts to desk's from the long press's
# quick row, by Android's own touch, which desk's page shows.
echo ">> Reactions, at 390 pixels"
nonce=$(python3 -c 'import base64, os; print(base64.urlsafe_b64encode(os.urandom(16)).decode().rstrip("="))')
phone_msg=$(phone drive api POST "/api/dens/$den_id/channels/$general/messages" "{\"nonce\":\"$nonce\",\"text\":\"react to this, desk\"}" |
  sed -n 's/^200 //p' | python3 -c 'import json, sys; print(json.load(sys.stdin)["id"])')
[[ -n "$phone_msg" ]] || fail "the member's message for desk to react to"
desk_msg=$(den say "$general" "react to this from the phone")
den api POST "/api/dens/$den_id/messages/$phone_msg/reactions?channel=$general" '{"emoji":"🎉","on":true}' >/dev/null
printf '{"den":"%s","general":"%s","random":"%s","dm":"%s","phone_msg":"%s","desk_msg":"%s"}\n' "$den_id" "$general" "$random" "$dm" "$phone_msg" "$desk_msg" |
  incus exec "$CONTAINER" -- sh -c 'cat > /root/walk-ctx.json'
phone start
waitfor 20 "the page in front" front
walk reactions || fail "reactions at 390 pixels"
reacted() {
  den api GET "/api/dens/$den_id/channels/$general/messages?around=$desk_msg&limit=1" |
    python3 -c 'import json, sys; m = json.load(sys.stdin)["messages"][0]; sys.exit(0 if any(sys.argv[1] in r["members"] for r in m.get("reactions", [])) else 1)' "$member_id"
}
waitfor 20 "the member's reaction on desk's page" reacted
ok "desk's reaction on the member's message showed as a chip on the phone's page, and the member's from the long press's quick row, by Android's own touch, reached desk's page"
# Polls: desk posts a poll, its totals as votes come in with who
# voted for what, and votes on it; the member votes from the phone's page
# by taps, and desk's den has their vote.
echo ">> A poll, at 390 pixels"
nonce=$(python3 -c 'import base64, os; print(base64.urlsafe_b64encode(os.urandom(16)).decode().rstrip("="))')
desk_poll=$(den api POST "/api/dens/$den_id/channels/$general/messages" \
  "{\"nonce\":\"$nonce\",\"text\":\"Train or bus home?\",\"poll\":{\"choices\":[\"Train\",\"Bus\"],\"hours\":1,\"show_voters\":\"always\",\"show_totals\":\"live\"}}" |
  python3 -c 'import json, sys; print(json.load(sys.stdin)["id"])')
[[ -n "$desk_poll" ]] || fail "desk's poll"
den api POST "/api/dens/$den_id/messages/$desk_poll/poll/vote" '{"choices":[0]}' >/dev/null
printf '{"den":"%s","general":"%s","random":"%s","dm":"%s","desk_poll":"%s"}\n' "$den_id" "$general" "$random" "$dm" "$desk_poll" |
  incus exec "$CONTAINER" -- sh -c 'cat > /root/walk-ctx.json'
phone start
waitfor 20 "the page in front" front
walk polls || fail "a poll at 390 pixels"
polled() {
  den api GET "/api/dens/$den_id/channels/$general/messages?around=$desk_poll&limit=1" |
    python3 -c 'import json, sys; p = json.load(sys.stdin)["messages"][0]["poll"]; sys.exit(0 if p["voted"] == 2 and sys.argv[1] in p["voters"][1] else 1)' "$member_id"
}
waitfor 20 "the member's vote on desk's poll" polled
ok "desk's poll showed on the phone's page, the member voted on it by Android's own touch, and desk's den counted the vote, with who cast it"
# Calls on a phone: desk, the den's owner in Chromium in
# dens-browsers, shares its screen in Lounge and answers the walk over
# HTTP with what its page shows of the call. The member joins from the
# list, whose Lounge row shows the call's length as desk's page does,
# and from general, never going back to the list, watches desk's
# share docked there, full screen and back, mutes and unmutes with the
# call's button, holds it to talk through Android's own touch, which desk
# sees ring only while it's held, holds it again as the notification shade
# comes down, which lets it go, and leaves from the bar. The den's
# soundboard holds Ping, which desk plays for the phone, and the phone from
# its bar for desk.
echo ">> A call by the call's button, at 390 pixels"
den sound Ping >/dev/null
incus file push -q --uid 1000 --gid 1000 scripts/test/android/desk.mjs dens-browsers/home/tester/browser/desk.mjs
incus exec dens-browsers --user 1000 --group 1000 --cwd /home/tester/browser --env HOME=/home/tester --env XDG_RUNTIME_DIR=/run/user/1000 -- \
  /home/tester/node desk.mjs "$DESK_PORT" 600 >"$RUN_LOG_DIR/desk.log" 2>&1 &
desk=$!
answering() { grep -q 'answering' "$RUN_LOG_DIR/desk.log"; }
waitfor 90 "desk in the call" answering
browsers_ip=$(incus exec dens-browsers -- ip -4 -o addr show eth0 | awk '{print $4}' | cut -d/ -f1)
printf '{"den":"%s","general":"%s","random":"%s","dm":"%s","desk":"http://%s:%s","name":"%s"}\n' \
  "$den_id" "$general" "$random" "$dm" "$browsers_ip" "$DESK_PORT" "${member^}" | incus exec "$CONTAINER" -- sh -c 'cat > /root/walk-ctx.json'
phone start
waitfor 20 "the page in front" front
walk call || fail "a call by the call's button"
wait "$desk" || fail "desk's side of the call: $(tail -n 3 "$RUN_LOG_DIR/desk.log")"
ok "in a call with desk, its length on Lounge's row as desk's page showed it, from general and never back to the list: the bar, desk's share docked above the channel, full screen and back, a tap on the call's button muting and unmuting, the button held to talk while desk saw the member ring and let go as the shade came down, desk's sound played from the call's track through the call's context and the phone's from its bar to desk, and the call left from the bar"
# The call's room, which plays YouTube's videos, so this needs the
# internet: the member alone in Lounge opens the room, queues two videos,
# and with the player full screen skips to the next, which plays in the
# frame the room has, still full screen.
echo ">> The call's room, full screen from one video to the next"
phone start
waitfor 20 "the page in front" front
walk room || fail "the call's room in the WebView"
ok "the call's room opened from its tile, two videos queued by their links played in the WebView, and the next one played in the frame the room had, still full screen through the shell, until Back"
# Relay: an install of the member's own on desk's computer, its
# sign-in approved on the phone, as a member's second device's is, so both
# hold the member's seal; it shares that computer's sound, which the phone
# plays from its Relay settings.
echo ">> Relay, from the emulator to the member's install beside desk's"
den twin up
sign_in=$(den twin api POST /api/dens/signin "{\"den\":\"$(den url)\",\"username\":\"$member\",\"password\":\"$member den password\"}" |
  python3 -c 'import json, sys; print(json.load(sys.stdin)["pending"]["id"])')
request=""
for _ in $(seq 80); do
  request=$(pagejson /api/dens "((v.dens.find((x) => x.den_id === '$den_id') || {}).requests || []).find((r) => !r.approved)?.id || ''")
  [[ -n "$request" ]] && break
  sleep 0.25
done
[[ -n "$request" ]] || fail "the phone never heard of the install's sign-in"
phone drive api POST "/api/dens/$den_id/requests/$request/answer" | grep -q '^200' || fail "answering the sign-in on the phone"
twin_half="" phone_half=""
for _ in $(seq 80); do
  twin_half=$(den twin api GET /api/dens | python3 -c "import json, sys; print(next((s.get('half', '') for s in json.load(sys.stdin).get('sign_ins') or [] if s['id'] == '$sign_in'), ''))")
  phone_half=$(pagejson /api/dens "(((v.dens.find((x) => x.den_id === '$den_id') || {}).requests || []).find((r) => r.id === '$request') || {}).half || ''")
  [[ -n "$twin_half" && -n "$phone_half" ]] && break
  sleep 0.25
done
[[ -n "$twin_half" && -n "$phone_half" ]] || fail "the sign-in's digits never came"
phone drive api POST "/api/dens/$den_id/requests/$request/approve" "{\"digits\":\"$twin_half\"}" | grep -q '^200' || fail "approving the sign-in on the phone"
den twin api POST "/api/dens/signin/$sign_in/check" "{\"digits\":\"$phone_half\"}" >/dev/null || fail "checking the phone's digits on the install"
twinned() { [[ $(den twin api GET /api/dens | python3 -c "import json, sys; print(any(x['den_id'] == '$den_id' and x['state'] == 'connected' for x in json.load(sys.stdin)['dens']))") == True ]]; }
waitfor 30 "the install connected as the member" twinned
den twin api POST /api/settings '{"relayKeys":true,"relaySound":true}' >/dev/null || fail "turning the install's Relay on"
den twin sound
phone start
waitfor 20 "the page in front" front
walk relay || fail "Relay on the phone"
den twin down
ok "Keybind relay on had Android ask to let Dens reach its network, which the member allowed, and Listen played the member's other install's sound across the link from the emulator, as media, the page held and Wi-Fi kept awake, in a call's context while the phone was in one and its own after, until Stop"
phone start
waitfor 20 "the page in front" front
walk screens || fail "the screens at 390 pixels"
ok "every member's screen at 390 pixels fits a finger, its picture and its audit in the logs"
# Larger text: Android's font scale at 1.3, which the WebView's
# text follows, as a member with larger text has it. A new font scale
# makes the activity, and its page, anew.
adb shell settings put system font_scale 1.3
phone start
waitfor 20 "the page in front" front
waitfor 30 "the page" check paired
WALK_PREFIX=large- walk screens || fail "the screens at 390 pixels, with larger text"
adb shell settings put system font_scale 1.0
mkdir -p "$RUN_LOG_DIR/walk-$serial"
incus exec "$CONTAINER" -- tar -C /root/walk -cf - . | tar -C "$RUN_LOG_DIR/walk-$serial" -xf -
adb shell wm density reset
ok "with Android's font scale at 1.3, every member's screen at 390 pixels still fits, its picture and its audit in the logs"

# As the app, as Dens runs there, with a short TMPDIR in its files: a
# socket's path under the app's own would pass the 107 bytes Linux allows.
incus file push -q "$RUN_LOG_DIR/host.test" "$CONTAINER/root/host.test"
adb push /root/host.test /data/local/tmp/host.test >/dev/null 2>&1
adb shell "run-as $APP sh -c 'mkdir -p files/e2e/t && cp /data/local/tmp/host.test files/e2e/ && cd files/e2e && TMPDIR=\$PWD/t ./host.test -test.v'" \
  >"$RUN_LOG_DIR/host-tests.log" 2>&1 || { grep -E '^(--- FAIL|FAIL)' "$RUN_LOG_DIR/host-tests.log" >&2; fail "the host package's tests, as the app"; }
ok "the host package's tests passed as the app: $(grep -c '^--- PASS' "$RUN_LOG_DIR/host-tests.log") passed, $(grep -c '^--- SKIP' "$RUN_LOG_DIR/host-tests.log") skipped"

# update_from_fixtures has the release's app update itself from the fixture
# releases, on the emulator at $serial:
# v99.0.1-e2e, installed as the browser would, finds v99.0.2-e2e on its
# release host. Served first with checksums another workflow signed, the
# updater refuses them before downloading the APK; served as signed, it
# downloads the APK and checks it, once Dens starts again or, with
# check-now, at the member's Check now in the page's settings,
# which the page reaches after its local password, set through its form:
# the page then says the update is ready, and the shell posts that it is.
# The tap hands it to Android's installer, which updates the app once the
# member confirms, and Android starts the app's service again.
update_from_fixtures() {
  echo ">> An update, from the fixture releases"
  release_log() { ANDROID_APP=$RELEASE_APP scripts/test/android/phone.sh "$serial" log -s Dens:* | tr -d '\r'; }
  # Whole, since grep -q leaves the log being written to a closed pipe,
  # which pipefail counts as failing.
  logged() { [[ $(release_log) == *"$1"* ]]; }
  version_of() { adb shell dumpsys package "$RELEASE_APP" | tr -d '\r' | sed -n 's/^ *versionName=//p' | head -n 1; }
  fetched() { incus exec "$CONTAINER" -- grep -c "GET /releases/v99.0.2-e2e/$1 " /root/releases.log || :; }
  host_dir=/root/android-releases/releases/v99.0.2-e2e
  incus exec "$CONTAINER" -- rm -rf /root/android-releases
  incus file push -q -r out/android-releases "$CONTAINER/root/"
  incus exec "$CONTAINER" -- sh -c "cp $host_dir/checksums.txt.cosign.bundle $host_dir/release.cosign.bundle && cp $host_dir/other.cosign.bundle $host_dir/checksums.txt.cosign.bundle"
  # The host keeps its PID, which stops it: its shell becomes it.
  incus exec "$CONTAINER" -- sh -c "echo \$\$ >/root/releases.pid && cd /root/android-releases && exec python3 -m http.server --bind 127.0.0.1 $RELEASES_PORT >/root/releases.log 2>&1" &
  sleep 1
  adb reverse "tcp:$RELEASES_PORT" "tcp:$RELEASES_PORT" >/dev/null
  adb uninstall "$RELEASE_APP" >/dev/null 2>&1 || :
  adb install --no-incremental /root/android-releases/releases/v99.0.1-e2e/android-amd64.apk >/dev/null
  [[ $(version_of) == v99.0.1-e2e ]] || fail "the release's app isn't v99.0.1-e2e"
  # What the member allowed by now: notifications, and installing apps from
  # Dens, which Android asks for at its first update.
  adb shell pm grant "$RELEASE_APP" android.permission.POST_NOTIFICATIONS 2>/dev/null || :
  adb shell appops set "$RELEASE_APP" REQUEST_INSTALL_PACKAGES allow
  adb shell am start -n "$RELEASE_APP/chat.dens.shell.PageActivity" >/dev/null
  bundle_fetched() { [[ $(fetched checksums.txt.cosign.bundle) -ge 1 ]]; }
  waitfor 90 "the release's checksums and their signature fetched" bundle_fetched
  sleep 5
  [[ $(fetched android-amd64.apk) == 0 ]] || fail "the updater downloaded an APK whose release another workflow signed"
  ! logged 'update: v99.0.2-e2e is ready' || fail "the shell offered a release another workflow signed"
  ok "the updater refused v99.0.2-e2e's checksums signed by another workflow, before downloading its APK"

  incus exec "$CONTAINER" -- cp "$host_dir/release.cosign.bundle" "$host_dir/checksums.txt.cosign.bundle"
  if [[ ${1:-} == check-now ]]; then
    shows_text() { adb exec-out uiautomator dump /dev/tty 2>/dev/null | grep -qE "(text|content-desc)=\"($1)\""; }
    waitfor 60 "the page's form for a local password" shows_text 'Set password'
    # The form sits in the window's middle, so the keyboard moves
    # it up as it opens: each field is found as it's typed in.
    for n in 1 2; do
      fields=$(adb exec-out uiautomator dump /dev/tty 2>/dev/null | grep -oE '<node [^>]*password="true"[^>]*>' |
        grep -oE 'bounds="\[[0-9]+,[0-9]+\]\[[0-9]+,[0-9]+\]"' | grep -oE '\[[0-9]+,[0-9]+\]\[[0-9]+,[0-9]+\]' | tr -c '0-9\n' ' ' || :)
      [[ $(grep -c . <<<"$fields") -ge 2 ]] || fail "the page's form for a local password shows no two fields"
      read -r x1 y1 x2 y2 <<<"$(sed -n "${n}p" <<<"$fields")"
      adb shell input tap $(((x1 + x2) / 2)) $(((y1 + y2) / 2))
      sleep 1
      adb shell input text 'local-password'
      sleep 1
    done
    adb shell input keyevent KEYCODE_ENTER
    tap 30 'Settings' || fail "the page with no den shows no Settings"
    tap 10 'System' || fail "the settings list no System"
    for _ in 1 2 3 4 5 6; do
      shows_text 'Check now' && break
      adb shell input swipe 540 1700 540 700 300
      sleep 1
    done
    tap 10 'Check now' || fail "System's Updates have no Check now"
    said=false
    for _ in $(seq 120); do
      shows_text 'Dens v99\.0\.2-e2e is ready to install\.' && said=true && break
      sleep 1
    done
    if ! $said; then
      adb exec-out uiautomator dump /dev/tty >"$RUN_LOG_DIR/screen-$serial.xml" 2>/dev/null || :
      fail "waited 120 s for the page's word that v99.0.2-e2e is ready"
    fi
    ok "Check now, in the page's settings, downloaded and checked v99.0.2-e2e at once, and the page says it's ready to install"

    # Back goes from System to the settings' list, then closes them, whose
    # title is the only text "Settings" (the cog has it as its name).
    for _ in 1 2 3 4; do
      adb exec-out uiautomator dump /dev/tty 2>/dev/null | grep -q 'text="Settings"' || break
      adb shell input keyevent KEYCODE_BACK
      sleep 1
    done
    shows_text 'Add a den' || fail "the settings didn't close to the page with no den"
    loop_den up
    adb reverse "tcp:$LOOP_DEN_PORT" "tcp:$LOOP_DEN_PORT" >/dev/null
    tap 20 'Add a den' || fail "the page with no den offers no Add a den"
    # The den's address comes first, then the invite.
    type_field 2 "$(loop_den invite)" || fail "Add a den has no field for the invite"
    adb shell input keyevent KEYCODE_ENTER
    tap 30 'Join as someone new' || fail "the invite showed no den to join"
    # Each field after the first is a Tab away, since the keyboard covers
    # the last ones' places on the screen.
    type_field 1 release || fail "joining has no field for a username"
    for value in Release 'release den password' 'release den password'; do
      adb shell input keyevent KEYCODE_TAB
      sleep 1
      adb shell input text "${value// /%s}"
    done
    adb shell input keyevent KEYCODE_ENTER
    waitfor 30 "the recovery codes" shows_text 'Copy'
    # They run past the screen, Copy and Done below them; a copy lets Done
    # through.
    for _ in 1 2 3; do
      adb shell input swipe 540 1700 540 600 300
      sleep 1
    done
    tap 10 'Copy' || fail "the recovery codes have no Copy"
    # Android 13 and later show what was copied in the screen's corner for
    # a few seconds, over Done, which a tap would open instead; a touch
    # anywhere else takes it away, here over the codes, which take no taps.
    sleep 1
    adb shell input tap 540 400
    sleep 1
    tap 10 'Done' || fail "the recovery codes have no Done"
    # Done opens the den joined, at its list, with the update in the
    # notices strip above it, where alone it has Dismiss; dismissed, it
    # stays in the settings' System, under the cog at the list's foot.
    in_den() { shows_text 'Dens v99\.0\.2-e2e is ready to install\.' && shows_text 'Dismiss'; }
    waitfor 30 "the update's notice in the strip, over the den" in_den
    tap 10 'Dismiss' || fail "the strip's notice has no Dismiss"
    sleep 2
    ! shows_text 'Dens v99\.0\.2-e2e is ready to install\.' || fail "the strip's notice stayed once dismissed"
    tap 10 'Settings' || fail "the den's list shows no Settings"
    tap 10 'System' || fail "the den's settings list no System"
    waitfor 10 "the update's notice in the settings' System, once dismissed in the strip" shows_text 'Dens v99\.0\.2-e2e is ready to install\.'
    ok "the app joined a den, over which the strip showed the update's notice until it was dismissed there, and the settings' System shows it still"
    loop_den down
    adb reverse --remove "tcp:$LOOP_DEN_PORT" >/dev/null 2>&1 || :
  else
    adb shell input keyevent KEYCODE_HOME
    adb shell am force-stop "$RELEASE_APP"
    adb shell am start -n "$RELEASE_APP/chat.dens.shell.PageActivity" >/dev/null
  fi
  ready() { logged 'update: v99.0.2-e2e is ready'; }
  waitfor 120 "the update ready" ready
  [[ $(fetched android-amd64.apk) == 1 ]] || fail "the updater fetched the APK $(fetched android-amd64.apk) times"
  adb shell input keyevent KEYCODE_HOME
  sleep 2
  offered() { shows "Dens v99.0.2-e2e is ready to install"; }
  waitfor 20 "the update's notification" offered
  [[ $(notifications) == *"pkg=$RELEASE_APP"*"channel=updates"* ]] || fail "the update's notification isn't the app's, in its Updates channel"
  ok "the updater checked v99.0.2-e2e's APK against its signed checksums, and the shell posted that it's ready"

  adb shell cmd statusbar expand-notifications
  sleep 2
  # On its own, not in the bundle Android makes of an app's quiet
  # notifications, whose tap would only open the app.
  tap 10 'Dens v99.0.2-e2e is ready to install' || fail "no update's notification to tap in the shade"
  handed() { logged "update: handed v99.0.2-e2e to Android's installer"; }
  waitfor 30 "the APK handed to Android's installer" handed
  tap 30 'Update|UPDATE|Install|INSTALL' || fail "Android's installer asked nothing to confirm"
  updated() { [[ $(version_of) == v99.0.2-e2e ]]; }
  waitfor 120 "the app updated to v99.0.2-e2e" updated
  up() { logged 'service: Dens v99.0.2-e2e is up'; }
  waitfor 60 "v99.0.2-e2e's Dens up" up
  logged 'start: MY_PACKAGE_REPLACED' || fail "Android didn't start the updated app's service"
  ok "the notification's tap handed the APK to Android's installer, which updated the app to v99.0.2-e2e, and Dens started again"
  incus exec "$CONTAINER" -- cp /root/releases.log /root/releases-host.log || :
  incus file pull -q "$CONTAINER/root/releases-host.log" "$RUN_LOG_DIR/releases-host.log" || :
  stop_releases_host
  adb reverse --remove "tcp:$RELEASES_PORT" >/dev/null 2>&1 || :
  adb uninstall "$RELEASE_APP" >/dev/null 2>&1 || :
}
update_from_fixtures check-now
incus exec "$CONTAINER" -- /root/box.sh halt 5554

echo ">> Android 12"
serial=$OLD
incus exec "$CONTAINER" -- /root/box.sh boot a12 5556
adb uninstall "$APP" >/dev/null 2>&1 || :
phone install amd64 >/dev/null
phone start
waitfor 60 "Dens on Android 12" sh -c "scripts/test/android/phone.sh $serial log -s Dens:* | grep -q 'Dens v.* is up'"
waitfor 10 "the WebView's note" sh -c "scripts/test/android/phone.sh $serial log -s Dens:* | grep -q 'the WebView is [0-9]*, older than'"
ok "on Android 12 Dens runs, and the app says to update the WebView, $(shell_log | sed -n 's/.*the WebView is \([0-9]*\), older.*/\1/p' | head -1)"
update_from_fixtures

passed=true

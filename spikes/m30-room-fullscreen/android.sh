#!/usr/bin/env bash
# The fullscreen spike's WebView leg, in the Android e2e's container and
# its Android 17 emulator, which the e2e uses too: one at a time.
#
#   spikes/m30-room-fullscreen/android.sh boot          boot the emulator, install this tree's development APK
#                                                       (./scripts/build.sh --android first), and start it
#   spikes/m30-room-fullscreen/android.sh run PHASE...  run drive-android.mjs, and pull its records into fixtures/
#   spikes/m30-room-fullscreen/android.sh halt          stop the emulator
set -euo pipefail
cd "$(dirname "$0")/../.."
CONTAINER=${CONTAINER:-dens-android}
SERIAL=${SERIAL:-emulator-5554}
here=spikes/m30-room-fullscreen
phone() { scripts/test/android/phone.sh "$SERIAL" "$@"; }

case ${1:-} in
  boot)
    incus exec "$CONTAINER" -- /root/box.sh boot a17 "${SERIAL#emulator-}"
    # Android says once how to leave full screen, and its notice takes the
    # first Back.
    incus exec "$CONTAINER" -- /opt/android/sdk/platform-tools/adb -s "$SERIAL" shell settings put secure immersive_mode_confirmations confirmed
    phone install amd64
    phone start
    for _ in $(seq 60); do
      phone drive eval "fetch('/api/status').then((r) => r.status)" 2>/dev/null | grep -q 200 && break
      sleep 1
    done
    phone drive eval 'location.href'
    ;;
  run)
    shift
    incus exec "$CONTAINER" -- mkdir -p /root/m30 /root/m30-fixtures
    incus exec "$CONTAINER" -- sh -c 'rm -f /root/m30-fixtures/*'
    incus file push -q scripts/test/android/drive.mjs "$CONTAINER/root/drive.mjs"
    for file in lib.mjs phases.mjs drive-android.mjs; do incus file push -q "$here/$file" "$CONTAINER/root/m30/$file"; done
    status=0
    incus exec "$CONTAINER" -- /root/node /root/m30/drive-android.mjs "$SERIAL" "$@" </dev/null || status=$?
    mkdir -p "$here/fixtures" out/m30-shots
    for f in $(incus exec "$CONTAINER" -- ls /root/m30-fixtures); do
      case $f in
        *.json) incus file pull -q "$CONTAINER/root/m30-fixtures/$f" "$here/fixtures/" ;;
        *) incus file pull -q "$CONTAINER/root/m30-fixtures/$f" out/m30-shots/ ;;
      esac
    done
    exit $status
    ;;
  halt)
    incus exec "$CONTAINER" -- /root/box.sh halt "${SERIAL#emulator-}"
    ;;
  *)
    sed -n '5,9p' "$0" >&2
    exit 2
    ;;
esac

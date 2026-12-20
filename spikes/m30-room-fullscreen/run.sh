#!/usr/bin/env bash
# Runs one of the fullscreen spike's drivers in a browsers container of its
# own, a copy of the one scripts/test/browser/setup.sh made with this
# tree's binary pushed in as dens-dev, then pulls the records it wrote
# into fixtures/.
#
#   spikes/m30-room-fullscreen/run.sh turn PHASE BROWSER   (see drive-turn.mjs)
#   spikes/m30-room-fullscreen/run.sh room BROWSER         (see drive-room.mjs)
set -euo pipefail
cd "$(dirname "$0")/../.."
CONTAINER=${CONTAINER:-dens-m30-spike}
here=spikes/m30-room-fullscreen
push() { incus file push --quiet --uid 1000 --gid 1000 --mode 0755 "$1" "$CONTAINER/home/tester/$2"; }
(cd scripts/test/browser && tar -c --mode=0755 -- *) |
    incus exec "$CONTAINER" --user 1000 --group 1000 -- tar -x -p -C /home/tester/browser
for file in "$here"/*.mjs "$here"/*-prep.sh; do push "$file" "browser/$(basename "$file")"; done
incus exec "$CONTAINER" --user 1000 --group 1000 -- rm -rf /home/tester/fixtures
incus exec "$CONTAINER" --user 1000 --group 1000 -- mkdir -p /home/tester/fixtures
status=0
incus exec "$CONTAINER" --user 1000 --group 1000 --cwd /home/tester \
    --env HOME=/home/tester --env XDG_RUNTIME_DIR=/run/user/1000 -- bash browser/check.sh "$@" </dev/null || status=$?
mkdir -p "$here/fixtures"
for f in $(incus exec "$CONTAINER" -- ls /home/tester/fixtures); do
    incus file pull --quiet "$CONTAINER/home/tester/fixtures/$f" "$here/fixtures/"
done
exit $status

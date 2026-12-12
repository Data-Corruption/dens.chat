#!/usr/bin/env bash
# Runs the controls spike's driver in the browser checks' container that
# scripts/test/browser/setup.sh made, with this tree's binary already
# there, then pulls the fixtures it wrote into fixtures/.
#
#   spikes/m28-controls/run.sh PHASE BROWSER...   (see drive-controls.mjs)
set -euo pipefail
cd "$(dirname "$0")/../.."
CONTAINER=${CONTAINER:-dens-browsers-2}
push() { incus file push --quiet --uid 1000 --gid 1000 --mode 0755 "$1" "$CONTAINER/home/tester/$2"; }
for file in scripts/test/browser/*; do push "$file" "browser/$(basename "$file")"; done
push spikes/m28-controls/drive-controls.mjs browser/drive-controls.mjs
push spikes/m28-controls/controls-prep.sh browser/controls-prep.sh
incus exec "$CONTAINER" --user 1000 --group 1000 -- rm -rf /home/tester/fixtures
incus exec "$CONTAINER" --user 1000 --group 1000 -- mkdir -p /home/tester/fixtures
status=0
incus exec "$CONTAINER" --user 1000 --group 1000 --cwd /home/tester \
    --env HOME=/home/tester --env XDG_RUNTIME_DIR=/run/user/1000 -- bash browser/check.sh controls "$@" || status=$?
for f in $(incus exec "$CONTAINER" -- ls /home/tester/fixtures); do
    incus file pull --quiet "$CONTAINER/home/tester/fixtures/$f" spikes/m28-controls/fixtures/
done
exit $status

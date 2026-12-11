#!/usr/bin/env bash
# Runs the window spike's driver in a browser checks' container that
# scripts/test/browser/setup.sh made: pushes this tree's development binary
# (out/linux-amd64, from ./scripts/build.sh) unless NO_BINARY is set, the
# checks' scripts, and this directory's driver and prep, then runs it.
#
#   spikes/m28-window/run.sh referrer chromium|firefox
#   spikes/m28-window/run.sh pane chromium|firefox blank|page root|portal
set -euo pipefail
cd "$(dirname "$0")/../.."
CONTAINER=${CONTAINER:-dens-browsers-2}
push() { incus file push --quiet --uid 1000 --gid 1000 --mode 0755 "$1" "$CONTAINER/home/tester/$2"; }
# Pushed beside it and moved over it, since running instances hold it.
if [[ -z ${NO_BINARY:-} ]]; then
    push out/linux-amd64 dens-dev.new
    incus exec "$CONTAINER" -- mv /home/tester/dens-dev.new /home/tester/dens-dev
fi
for file in scripts/test/browser/*; do push "$file" "browser/$(basename "$file")"; done
push spikes/m28-window/drive-spikewin.mjs browser/drive-spikewin.mjs
push spikes/m28-window/spikewin-prep.sh browser/spikewin-prep.sh
exec incus exec "$CONTAINER" --user 1000 --group 1000 --cwd /home/tester \
    --env HOME=/home/tester --env XDG_RUNTIME_DIR=/run/user/1000 -- bash browser/check.sh spikewin "$@"

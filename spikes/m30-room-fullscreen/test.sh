#!/usr/bin/env bash
# Plays the spike's records through the rules of room.patch: bundles
# turn.test.js as ./scripts/test.sh -js bundles the page's tests, and runs
# it on the pinned Node. The tree needs room.patch applied
# (git apply spikes/m30-room-fullscreen/room.patch).
set -euo pipefail
cd "$(dirname "$0")/../.."
grep -q 'function turnFrame' internal/ui/src/voice/room.js || { echo "apply spikes/m30-room-fullscreen/room.patch first" >&2; exit 2; }
paths=$(./scripts/vendor.sh esbuild preact node)
esbuild=$(sed -n 's/^esbuild=//p' <<<"$paths")
preact=$(sed -n 's/^preact=//p' <<<"$paths")
node=$(sed -n 's/^node=//p' <<<"$paths")
mkdir -p out/m30-spike
NODE_PATH="$preact" "$esbuild" spikes/m30-room-fullscreen/turn.test.js --bundle --platform=node --format=esm \
    --jsx=automatic --jsx-import-source=preact --target=es2022 --log-level=warning --outfile=out/m30-spike/turn.test.mjs
"$node" --test --test-reporter=spec out/m30-spike/turn.test.mjs

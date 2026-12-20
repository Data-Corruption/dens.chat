#!/usr/bin/env bash
# The feel check's den: the phone check's, with every kind of message, a
# DM, and carol, whom the voice probe plays, behind delay-proxy.mjs, which
# holds every byte to and from the den 25 ms: its address is the proxy's,
# so the members' clients reach it there, and bob's own message comes back
# a twentieth of a second after he sends it.
set -euo pipefail
pid=$(cat "$HOME/delay-proxy.pid" 2>/dev/null) && [[ $pid =~ ^[0-9]+$ ]] && kill "$pid" 2>/dev/null || true
nohup "$HOME/node" "$(dirname "$0")/delay-proxy.mjs" 18496 18485 25 >"$HOME/delay-proxy.log" 2>&1 &
echo $! >"$HOME/delay-proxy.pid"
export DEN_URL=http://127.0.0.1:18496
# shellcheck source=scripts/test/browser/phone-prep.sh
source "$(dirname "$0")/phone-prep.sh"
echo "DELAY=25"
# random gets pages of history to read back through, once alice's install
# has its den again.
for _ in $(seq 100); do
    [[ $(api alice GET /api/dens | json "next(x['state'] for x in d['dens'] if x['den_id'] == '$DEN')") == connected ]] && break
    sleep 0.2
done
for i in $(seq 1 150); do say alice "$random" "filler $i: a line of chat to give the channel some history"; done

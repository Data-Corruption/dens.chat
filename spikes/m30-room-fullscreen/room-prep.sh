#!/usr/bin/env bash
# The fullscreen spike's den, for its room: alice's install hosts it, with
# Lounge and a text channel, bob in it, and a window manager on the display
# alice's headed browser uses.
# shellcheck source=scripts/test/browser/lib.sh
source "$(dirname "$0")/lib.sh"
fresh
general=$(channel general)
speak
for _ in $(seq 50); do
    [[ -S /tmp/.X11-unix/X99 ]] && break
    sleep 0.1
done
pgrep -u "$UID" -x openbox >/dev/null || { DISPLAY=:99 nohup openbox >openbox.log 2>&1 & }
echo "DEN=$DEN"
echo "GENERAL=$general"
echo "LOUNGE=$LOUNGE"

#!/usr/bin/env bash
# The capture inside the Flatpak's sandbox: appsound runs in a sandbox of
# org.freedesktop.Platform with --socket=pulseaudio alone, as the Flatpak
# of Dens has it, while Game (440 Hz) and Music (660 Hz) play outside and
# FlatGame (550 Hz) in a sandbox of its own. Run as the session's user,
# with appsound in ~/spike.
set -uo pipefail
cd "$HOME" || exit
export XDG_RUNTIME_DIR=/run/user/$UID
A=$HOME/spike/appsound
RUNTIME=${RUNTIME:-org.freedesktop.Platform//26.08}
sandboxed() { flatpak run --socket=pulseaudio --filesystem="$HOME/spike" --command="$A" "$RUNTIME" "$@"; }
for s in main speakers; do
    pactl list short sinks | cut -f2 | grep -qx "$s" || pactl load-module module-null-sink sink_name="$s" >/dev/null
done
pactl set-default-sink main
echo "server: $(pactl info | sed -n 's/^Server Name: //p')"
pids=()
trap 'kill "${pids[@]}" 2>/dev/null; wait 2>/dev/null' EXIT
"$A" tone -name Game -freqs 440 >/dev/null 2>&1 &
pids+=($!)
"$A" tone -name Music -freqs 660 >/dev/null 2>&1 &
pids+=($!)
sandboxed tone -name FlatGame -freqs 550 >/dev/null 2>&1 &
pids+=($!)
timeout 3 tail -f /dev/null
echo "### the streams, listed from the sandbox"
sandboxed list -props
for app in Game FlatGame; do
    echo "### $app, recorded from the sandbox"
    sandboxed rec -app "$app" -secs 4 -nomove -freqs 440,550,660 -beside
done
echo "### Game's tracks, recorded from the sandbox"
kill "${pids[0]}"
(timeout 1 tail -f /dev/null; "$A" tone -name Game -freqs 440 -tracks 3 -track 2 -gap 300ms) >/dev/null 2>&1 &
pids+=($!)
sandboxed rec -app Game -secs 8 -nomove -freqs 440,550,660

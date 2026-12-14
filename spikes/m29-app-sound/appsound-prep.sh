#!/usr/bin/env bash
# The spike's page leg: alice's install hosts the den, with Lounge, and bob
# joins. Test apps play on main, the default output, each a client of its
# own: Game 440 Hz in the left channel and 550 Hz in the right, two
# streams; Music 660 Hz; Noise, white noise; and Clicker, silent but for
# 100 ms of 1 kHz every 2 s as X's root window turns white. The browsers
# play on speakers and hear a silent microphone, mic's monitor.
# shellcheck source=scripts/test/browser/lib.sh
source "$(dirname "$0")/lib.sh"
fresh
join carol
for s in main speakers mic; do
    pactl list short sinks | cut -f2 | grep -qx "$s" || pactl load-module module-null-sink sink_name="$s" >/dev/null
done
pactl set-default-sink main
pactl set-default-source mic.monitor
pkill -u "$UID" -x appsound || :
# Silence into mic keeps its monitor running: Firefox joining a call on a
# PipeWire source that sits idle hung, three times of three.
nohup ./appsound tone -name Silence -sink mic -freqs 440 -db -400 >silence.log 2>&1 &
nohup ./appsound tone -name Game -freqs 440L,550R -db -20 >game.log 2>&1 &
nohup ./appsound tone -name Music -freqs 660 -db -20 >music.log 2>&1 &
nohup ./appsound tone -name Noise -freqs noise -db -10 >noise.log 2>&1 &
DISPLAY=:99 nohup ./appsound tone -name Clicker -freqs 1000 -db -10 -flash 2s -latency 20ms >clicker.log 2>&1 &
echo "DEN=$DEN"

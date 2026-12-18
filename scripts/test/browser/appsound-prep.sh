#!/usr/bin/env bash
# The appsound check's den: alice's install hosts it, with Lounge; bob and
# carol join, and bob's laptop, m2e, signs in as him, so Relay links his
# two installs, the first sharing its computer's sound. Test apps play on
# "main", the default output, each under a name of its own: Zebra Game,
# 440 Hz on the left and 550 Hz on the right; Quokka Music, 1045 Hz; Tapir
# Tracks, 1595 Hz in tracks of a second, 300 ms apart, each a new stream;
# and one in silence whose name is markup. The browsers play into
# "speakers", and their microphone is "mic"'s monitor, the default source,
# a 2475 Hz tone: what a capture gone astray would carry. No tone is a
# harmonic of another app's or a sum or difference of its two, which an
# encoder makes of them, as twice 550 less 440 is 660; and each is far
# enough from the next that a tone cut short doesn't read as its
# neighbour.
# shellcheck source=scripts/test/browser/lib.sh
source "$(dirname "$0")/lib.sh"
fresh
join carol
laptop
api bob POST /api/settings '{"relaySound":true}' >/dev/null
for s in main speakers mic; do
    pactl list short sinks | cut -f2 | grep -qx "$s" || pactl load-module module-null-sink sink_name="$s" >/dev/null
done
pactl set-default-sink main
pactl set-default-source mic.monitor
# The apps of a check cut short play on: the track player first, which
# would start the next track, then every app's pacat, whose tone ends with
# it.
stop appsound-tracks
pkill -u "$UID" -f 'pacat --client-[n]ame=' || :

# app NAME SINK LEFT RIGHT plays a tone under NAME, for ever.
app() {
    # shellcheck disable=SC2016 # the inner shell's own
    nohup bash -c '"$HOME/node" browser/tone.mjs "$3" "$4" -20 | pacat --client-name="$1" -d "$2" --latency-msec=20 --format=s16le --rate=48000 --channels=2' _ "$@" >/dev/null 2>&1 &
}
app Microphone mic 2475 2475
app 'Zebra Game' main 440 550
app 'Quokka Music' main 1045 1045
app '<img src=x onerror="window.__pwned=1">' main 0 0
# shellcheck disable=SC2016
nohup bash -c 'while :; do "$HOME/node" browser/tone.mjs 1595 1595 -20 1 | pacat --client-name="Tapir Tracks" -d main --latency-msec=20 --format=s16le --rate=48000 --channels=2; sleep 0.3; done' appsound-tracks >/dev/null 2>&1 &
echo $! >appsound-tracks.pid
echo "DEN=$DEN"

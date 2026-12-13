#!/usr/bin/env bash
# The Linux leg, run as the session's user where ./appsound is, under
# PulseAudio or PipeWire's pipewire-pulse: test apps play tones at -20
# dBFS, Game at 440 Hz, Music at 660 and Other at 880 on another output,
# and appsound records Game alone and measures each tone in what it got.
#
#   ./linux-leg.sh [SECTION...]   isolate tracks idle streams cork move volume blip fallback cpu
set -uo pipefail
cd "$HOME" || exit
export XDG_RUNTIME_DIR=/run/user/$UID
A=./appsound

# Two outputs: main, the default, and speakers.
for s in main speakers; do
    pactl list short sinks | cut -f2 | grep -qx "$s" || pactl load-module module-null-sink sink_name="$s" >/dev/null
done
pactl set-default-sink main
echo "server: $(pactl info | sed -n 's/^Server Name: //p'), default sink $(pactl get-default-sink)"

pids=()
play() { "$A" tone "$@" >>tones.log 2>&1 & pids+=($!); }
quiet() { for p in "${pids[@]}"; do kill "$p" 2>/dev/null; done; wait 2>/dev/null; pids=(); }
pause() { timeout "$1" tail -f /dev/null; }
sinkinput() { "$A" list | sed -n "s/^sink-input #\([0-9]*\) .*name=\"$1\".*/\1/p" | head -1; }
sinkof() { "$A" list | sed -n "s/^sink-input #[0-9]* client #[0-9]* sink #\([0-9]*\) .*name=\"$1\".*/\1/p" | head -1; }
trap quiet EXIT
: >tones.log

isolate() {
    echo "### isolate: Game and Music on main, Other on speakers"
    play -name Game -freqs 440
    play -name Music -freqs 660
    play -name Other -freqs 880 -sink speakers
    pause 2
    "$A" list
    for src in "" sink default; do
        echo "-- rec Game, source \"$src\""
        "$A" rec -app Game -secs 4 -source "$src"
    done
    echo "-- Game moved to speakers, not the default"
    pactl move-sink-input "$(sinkinput Game)" speakers
    pause 1
    for src in "" default; do
        echo "-- rec Game, source \"$src\""
        "$A" rec -app Game -secs 3 -source "$src"
    done
    # The server remembers an app's output; Game goes back to main.
    pactl move-sink-input "$(sinkinput Game)" main
    quiet
}

tracks() {
    for nomove in false true; do
        echo "### tracks: Game plays 4 tracks of 2 s, 300 ms apart, each a new stream; Other on main; nomove=$nomove"
        play -name Other -freqs 880
        (pause 1; "$A" tone -name Game -freqs 440 -tracks 4 -track 2 -gap 300ms) >>tones.log 2>&1 &
        pids+=($!)
        "$A" rec -app Game -secs 11 -nomove="$nomove"
        quiet
    done
}

idle() {
    echo "### idle: Game alone on main, 3 tracks of 2 s 300 ms apart, Relay's monitor read beside"
    (pause 1; "$A" tone -name Game -freqs 440 -tracks 3 -track 2 -gap 300ms) >>tones.log 2>&1 &
    pids+=($!)
    "$A" rec -app Game -secs 9 -nomove -beside
    quiet
}

streams() {
    echo "### streams: Game plays 440 and 550 at once, each 2 tracks of 3 s; Music 660 on main"
    play -name Music -freqs 660
    (pause 1; "$A" tone -name Game -freqs 440,550 -tracks 2 -track 3 -gap 500ms) >>tones.log 2>&1 &
    pids+=($!)
    "$A" rec -app Game -secs 9 -nomove -freqs 440,550,660
    quiet
}

cork() {
    echo "### cork: Game pauses at 2 s for 1.5 s"
    play -name Game -freqs 440 -cork-at 2s -cork-for 1500ms
    play -name Other -freqs 880
    pause 0.5
    "$A" rec -app Game -secs 6
    quiet
}

move() {
    for nomove in false true; do
        echo "### move: Game's stream moved to speakers 2 s in, and back at 4; nomove=$nomove"
        play -name Game -freqs 440
        play -name Other -freqs 880
        pause 1
        (
            pause 2; pactl move-sink-input "$(sinkinput Game)" speakers; echo "Game's stream now on sink #$(sinkof Game)"
            pause 2; pactl move-sink-input "$(sinkinput Game)" main; echo "Game's stream now on sink #$(sinkof Game)"
        ) &
        mover=$!
        "$A" rec -app Game -secs 6 -nomove="$nomove"
        wait "$mover"
        quiet
    done
}

volume() {
    echo "### volume: Game's stream to 50% at 1.5 s, muted at 3, unmuted at 4.5; the output to 30% at 6, muted at 7.5, back at 9"
    play -name Game -freqs 440
    pause 1
    (
        pause 1.5; pactl set-sink-input-volume "$(sinkinput Game)" 50%
        pause 1.5; pactl set-sink-input-mute "$(sinkinput Game)" 1
        pause 1.5; pactl set-sink-input-mute "$(sinkinput Game)" 0; pactl set-sink-input-volume "$(sinkinput Game)" 100%
        pause 1.5; pactl set-sink-volume main 30%
        pause 1.5; pactl set-sink-mute main 1
        pause 1.5; pactl set-sink-mute main 0; pactl set-sink-volume main 100%
    ) &
    mover=$!
    "$A" rec -app Game -secs 10.5 -beside
    wait "$mover"
    quiet
}

blip() {
    echo "### blip: a recording opened on a stream already gone, and on tracks of 50 ms; Music and Other on main"
    play -name Music -freqs 660
    play -name Other -freqs 880
    "$A" tone -name Blip -freqs 440 -tracks 1 -track 0.2 >>tones.log 2>&1 &
    pause 0.1
    gone=$(sinkinput Blip)
    pause 1
    echo "-- sink-input #$gone, gone: $("$A" list | grep -c "name=\"Blip\"") left"
    "$A" rec -app nobody -index "$gone" -nomove -secs 3
    echo "-- the same, without NoMove"
    "$A" rec -app nobody -index "$gone" -secs 3
    echo "-- Game plays 6 tracks of 50 ms, 300 ms apart"
    (pause 0.5; "$A" tone -name Game -freqs 440 -tracks 6 -track 0.05 -gap 300ms) >>tones.log 2>&1 &
    pids+=($!)
    "$A" rec -app Game -nomove -secs 3.5
    quiet
}

fallback() {
    echo "### fallback: where a recording goes once its stream is gone. Music 660 and Other 880 on main; Mic 1000 on speakers, whose monitor is now the default source, as a microphone would be"
    play -name Music -freqs 660
    play -name Other -freqs 880
    play -name Mic -freqs 1000 -sink speakers
    was=$(pactl get-default-source)
    pactl set-default-source speakers.monitor
    pause 1
    # Blip's one track has played out and its stream is deleted as tone returns.
    gone=$("$A" tone -name Blip -freqs 440 -tracks 1 -track 0.2 | sed -n 's/.*on sink-input #\([0-9]*\).*/\1/p')
    pause 0.5
    for nomove in true false; do
        echo "-- a recording opened on sink-input #$gone, Blip's, ended ($("$A" list | grep -c '^sink-input.*name="Blip"') of Blip's left), nomove=$nomove"
        "$A" rec -app nobody -index "$gone" -nomove="$nomove" -secs 3 -freqs 440,660,880,1000
    done
    echo "-- the same, nomove=true, the recording's properties asking PipeWire for no fallback"
    "$A" rec -app nobody -index "$gone" -nomove -props node.dont-fallback=true -secs 3 -freqs 440,660,880,1000
    for nomove in true false; do
        echo "-- Game's track of 1 s ends, recorded on, nomove=$nomove"
        (pause 0.5; "$A" tone -name Game -freqs 440 -tracks 1 -track 1) >>tones.log 2>&1 &
        pids+=($!)
        "$A" rec -app Game -nomove="$nomove" -secs 4 -freqs 440,660,880,1000
    done
    echo "-- Game's track, nomove=true and no fallback asked"
    (pause 0.5; "$A" tone -name Game -freqs 440 -tracks 1 -track 1) >>tones.log 2>&1 &
    pids+=($!)
    "$A" rec -app Game -nomove -props node.dont-fallback=true -secs 4 -freqs 440,660,880,1000
    pactl set-default-source "$was"
    quiet
}

cpu() {
    echo "### cpu: 30 s each, reading only, as the shipped capture would: Relay's monitor, one app, both"
    play -name Game -freqs 440
    play -name Music -freqs 660
    pause 1
    "$A" rec -app nobody -beside -lean -secs 30 | grep summary
    "$A" rec -app Game -lean -secs 30 | grep summary
    "$A" rec -app Game -beside -lean -secs 30 | grep summary
    quiet
}

if [[ $# -eq 0 ]]; then
    set -- isolate tracks idle streams cork move volume blip fallback cpu
fi
for s; do "$s"; done

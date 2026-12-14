#!/usr/bin/env bash
# Sourced by each check's prep script in the browser container, as tester:
# development instances on loopback, started and paired from scratch, and
# what the checks need of the den, made through each member's API.
#
#   m2a  alice, who hosts the den: page 18484, den 18485, media 17881/17882
#   m2b  bob, a member: page 18486
#   m2c  carol, a member when a check needs one: page 18487; or the host
#        of a second den: den 18488, media 17883/17884, on v1.17.0's build
#        in the collections check
#   m2d  dave, a member when a check needs one: page 18489; or the host of
#        a third den in the signin check: den 18492, media 17885/17886
#   m2e  bob's laptop, his second device when a check needs one: page 18490
#   m2f  alice's laptop, her second device when a check needs one: page 18491
#
# The instances run in the background with their PIDs in ~/<instance>.pid
# and their output in ~/<instance>.log.

set -euo pipefail
cd "$HOME"
export XDG_RUNTIME_DIR=/run/user/$UID

declare -A PORT=([alice]=18484 [bob]=18486 [carol]=18487 [dave]=18489 [laptop]=18490 [alicelaptop]=18491)
declare -A INSTANCE=([alice]=m2a [bob]=m2b [carol]=m2c [dave]=m2d [laptop]=m2e [alicelaptop]=m2f)
DEN_URL=${DEN_URL:-http://127.0.0.1:18485}

# api WHO METHOD PATH [JSON] calls WHO's page API as their paired browser.
api() {
    local jar="$HOME/jar-${INSTANCE[$1]}" base="http://127.0.0.1:${PORT[$1]}"
    if [[ $# -ge 4 ]]; then
        curl -sS --fail-with-body -b "$jar" -c "$jar" -X "$2" -H "Origin: $base" -H "Content-Type: application/json" --data "$4" "$base$3"
    else
        curl -sS --fail-with-body -b "$jar" -c "$jar" -X "$2" -H "Origin: $base" "$base$3"
    fi
}

# json EXPR prints EXPR of the JSON on standard input, as d.
json() { python3 -c "import json, sys; d = json.load(sys.stdin); print($1)"; }

nonce() { python3 -c 'import base64, os; print(base64.urlsafe_b64encode(os.urandom(16)).decode().rstrip("="))'; }

# alive NAME prints the PID in NAME.pid while that process runs with the
# name in its command line, NAME a name or a path: a container restarted,
# or copied as all.sh's lanes are, keeps pid files whose PIDs other
# processes may hold now.
alive() {
    local pid
    pid=$(cat "$1.pid" 2>/dev/null) && [[ $pid =~ ^[0-9]+$ ]] || return 1
    [[ $(tr '\0' ' ' 2>/dev/null <"/proc/$pid/cmdline") == *"${1##*/}"* ]] || return 1
    echo "$pid"
}

stop() {
    local pid
    if pid=$(alive "$1"); then
        kill "$pid" 2>/dev/null || true
        while kill -0 "$pid" 2>/dev/null; do sleep 0.2; done
    fi
    rm -f "$1.pid"
}

# start INSTANCE [FLAGS...] starts an instance and waits for its page, on
# the binary DENS names, this branch's unless set.
start() {
    local name=$1 port
    shift
    port=$(sed -n 's/.*--port \([0-9]*\).*/\1/p' <<<"$*")
    nohup "${DENS:-./dens-dev}" -i "$name" service run "$@" >"$name.log" 2>&1 &
    echo $! >"$name.pid"
    for _ in $(seq 100); do
        curl -s -o /dev/null "http://127.0.0.1:$port/api/status" && return 0
        sleep 0.1
    done
    echo "instance $name didn't start: $(cat "$name.log")" >&2
    return 1
}

start_den() { start m2a --port 18484 --den-port 18485 --media-udp-port 17881 --media-tcp-port 17882; }

# pair WHO pairs WHO's instance with a cookie jar, as a browser, and sets
# the local password.
pair() {
    local url
    url=$("${DENS:-./dens-dev}" -i "${INSTANCE[$1]}" open --print)
    api "$1" POST /api/pair "{\"token\":\"${url#*#token=}\"}" >/dev/null
    api "$1" POST /api/password '{"password":"local password"}' >/dev/null
}

# invite prints a one-use invite to the den, from alice.
invite() { api alice POST "/api/dens/$DEN/invites" '{"expires_in":3600,"max_uses":1}' | json 'd["invite"]'; }

# join WHO starts WHO's instance, if it isn't alice's or bob's, and joins
# them to the den.
join() {
    local name=${INSTANCE[$1]}
    [[ $1 == bob ]] || start "$name" --port "${PORT[$1]}"
    pair "$1"
    api "$1" POST /api/dens/join "{\"invite\":\"$(invite)\",\"username\":\"$1\",\"display_name\":\"${1^}\",\"password\":\"$1 password\"}" >/dev/null
}

# fresh starts over: the display and sound the browsers use, then new
# instances for alice and bob, with a den alice owns at DEN_URL, its voice
# channel Lounge, and bob in it. It sets DEN and LOUNGE.
fresh() {
    local name at
    # A calls check cut short keeps its rules, which would put every later
    # check's calls on TCP.
    for at in --dport --sport; do
        while sudo -n /usr/sbin/iptables -D INPUT -p udp "$at" 17881 -j DROP 2>/dev/null; do :; done
    done
    for name in m2a m2b m2c m2d m2e m2f; do stop "$name"; done
    # An instance its pid file lost track of keeps its ports, and answers
    # there for the one started next.
    pkill -u "$UID" -f -- ' -i m2[a-f] service run' || :
    while pgrep -u "$UID" -f -- ' -i m2[a-f] service run' >/dev/null; do sleep 0.2; done
    rm -rf "$HOME/.local/share/dens-dev"/m2? "$HOME"/jar-m2?
    pgrep -u "$(id -u)" -x Xvfb >/dev/null || { nohup Xvfb :99 -screen 0 1600x900x24 >xvfb.log 2>&1 & }
    pulseaudio --check 2>/dev/null || pulseaudio --start --exit-idle-time=-1
    start_den
    start m2b --port 18486
    pair alice
    api alice POST /api/den "{\"name\":\"Voice Den\",\"url\":\"$DEN_URL\",\"username\":\"alice\",\"display_name\":\"Alice\",\"password\":\"den password\"}" >/dev/null
    DEN=$(api alice GET /api/dens | json 'next(x["den_id"] for x in d["dens"] if x["own"])')
    join bob
    # shellcheck disable=SC2034 # the prep scripts print it
    LOUNGE=$(channel Lounge voice)
}

# start_second starts carol's instance, m2c, as Second Den's host, on the
# binary SECOND_DENS names, or else DENS's: v1.17.0's in the collections
# check, whose den keeps no collection links. Every start of it goes
# through here, since one on another binary would migrate its den.
start_second() {
    DENS=${SECOND_DENS:-${DENS:-./dens-dev}} start m2c --port 18487 --den-port 18488 --media-udp-port 17883 --media-tcp-port 17884
}

# second_den WHO... starts carol's instance, m2c, which hosts Second Den on
# ports of its own, so it can stop while every WHO's install runs on, and
# joins each WHO to it; its text channel is lobby. It sets SECOND_DEN, and
# LOBBY once each WHO has the channel.
second_den() {
    local who
    start_second
    DENS=${SECOND_DENS:-${DENS:-./dens-dev}} pair carol
    api carol POST /api/den '{"name":"Second Den","url":"http://127.0.0.1:18488","username":"carol","display_name":"Carol","password":"den password"}' >/dev/null
    SECOND_DEN=$(api carol GET /api/dens | json 'next(x["den_id"] for x in d["dens"] if x["own"])')
    for who; do second_invite "$who"; done
    api carol POST "/api/dens/$SECOND_DEN/channels" '{"name":"lobby","kind":"text"}' >/dev/null
    for who; do second_lobby "$who"; done
}

# join_second WHO... joins each WHO to Second Den, once second_den made it,
# and sets LOBBY once each has the channel.
join_second() {
    local who
    for who; do
        second_invite "$who"
        second_lobby "$who"
    done
}

second_invite() {
    local invite
    invite=$(api carol POST "/api/dens/$SECOND_DEN/invites" '{"expires_in":3600,"max_uses":1}' | json 'd["invite"]')
    api "$1" POST /api/dens/join "{\"invite\":\"$invite\",\"username\":\"$1\",\"display_name\":\"${1^}\",\"password\":\"$1 password\"}" >/dev/null
}

second_lobby() {
    local seen=""
    for _ in $(seq 80); do
        seen=$(api "$1" GET "/api/dens/$SECOND_DEN/state" | json "next((c['id'] for c in d['channels'] if c['name'] == 'lobby'), '')")
        [[ -n $seen ]] && break
        sleep 0.25
    done
    [[ -n $seen ]] || { echo "$1 never saw Second Den's lobby" >&2; return 1; }
    # shellcheck disable=SC2034 # the prep scripts print it
    LOBBY=$seen
}

# channel NAME [KIND] [GROUP] makes a channel as alice, a text one unless
# KIND is voice, in the group whose ID is GROUP if there is one, and prints
# its ID once bob has it.
channel() {
    local id group=""
    [[ -n ${3:-} ]] && group=",\"group_id\":\"$3\""
    api alice POST "/api/dens/$DEN/channels" "{\"name\":\"$1\",\"kind\":\"${2:-text}\"$group}" >/dev/null
    for _ in $(seq 80); do
        id=$(api bob GET "/api/dens/$DEN/state" | json "next((c['id'] for c in d['channels'] if c['name'] == '$1'), '')")
        [[ -n $id ]] && { echo "$id"; return 0; }
        sleep 0.25
    done
    echo "bob never saw channel $1" >&2
    return 1
}

# group NAME makes a channel group as alice, and prints its ID once bob
# has it.
group() {
    local id
    api alice POST "/api/dens/$DEN/groups" "{\"name\":\"$1\"}" >/dev/null
    for _ in $(seq 80); do
        id=$(api bob GET "/api/dens/$DEN/state" | json "next((g['id'] for g in d['groups'] if g['name'] == '$1'), '')")
        [[ -n $id ]] && { echo "$id"; return 0; }
        sleep 0.25
    done
    echo "bob never saw group $1" >&2
    return 1
}

# upload WHO FILE NAME [CHANNEL] uploads a file as WHO, sealed for a DM or
# a group where CHANNEL is one, and prints its ID.
upload() {
    curl -sS --fail-with-body -b "$HOME/jar-${INSTANCE[$1]}" -c "$HOME/jar-${INSTANCE[$1]}" -X POST \
        -H "Origin: http://127.0.0.1:${PORT[$1]}" -H "Content-Type: application/octet-stream" -H "Dens-Filename: $3" \
        --data-binary "@$2" "http://127.0.0.1:${PORT[$1]}/api/dens/$DEN/uploads${4:+?channel=$4}" | json 'd["id"]'
}

# send WHO CHANNEL TEXT [FILE...] sends a message as WHO, with uploads by
# ID, and prints its ID. TEXT goes into JSON as it is.
send() {
    local who=$1 channel=$2 text=$3 files=""
    shift 3
    if (($#)); then
        files=$(printf '"%s",' "$@")
        files=${files%,}
    fi
    api "$who" POST "/api/dens/$DEN/channels/$channel/messages" \
        "{\"nonce\":\"$(nonce)\",\"text\":\"$text\",\"attachments\":[$files]}" | json 'd["id"]'
}

# open_dm A B opens a DM from A to B, and prints its ID once both their
# Dens have published their identities and kept each other's, so either's
# first message makes its key, with nothing to type.
open_dm() {
    local a b dm
    a=$(api "$1" GET "/api/dens/$DEN/state" | json 'd["me"]["id"]')
    b=$(api "$2" GET "/api/dens/$DEN/state" | json 'd["me"]["id"]')
    dm=$(api "$1" POST "/api/dens/$DEN/dms" "{\"member_id\":\"$b\"}" | json 'd["id"]')
    for _ in $(seq 80); do
        if [[ $(api "$1" GET "/api/dens/$DEN/state" | json "'$b' in (d.get('identities') or {}) and d['me'].get('identity', '') != ''") == True &&
            $(api "$2" GET "/api/dens/$DEN/state" | json "'$a' in (d.get('identities') or {}) and '$dm' in [c['id'] for c in d['channels']]") == True ]]; then
            echo "$dm"
            return 0
        fi
        sleep 0.25
    done
    echo "the DM's members never kept each other's identities" >&2
    return 1
}

# laptop [WHO] signs WHO, bob unless named, in on their laptop, m2e for
# bob and m2f for alice, with their den password, and has their first
# device approve it, each typing the other's digits as they would, so the
# laptop holds their seal.
laptop() {
    local who=${1:-bob} on=laptop id req="" a="" b="" password="bob password"
    [[ $who == alice ]] && on=alicelaptop password="den password"
    start "${INSTANCE[$on]}" --port "${PORT[$on]}"
    pair "$on"
    id=$(api "$on" POST /api/dens/signin "{\"den\":\"$DEN_URL\",\"username\":\"$who\",\"password\":\"$password\"}" | json 'd["pending"]["id"]')
    for _ in $(seq 80); do
        req=$(api "$who" GET /api/dens | json "next((r['id'] for x in d['dens'] if x['den_id'] == '$DEN' for r in x.get('requests') or [] if not r.get('approved')), '')")
        [[ -n $req ]] && break
        sleep 0.25
    done
    [[ -n $req ]] || { echo "$who's first device never heard of the sign-in" >&2; return 1; }
    api "$who" POST "/api/dens/$DEN/requests/$req/answer" >/dev/null
    for _ in $(seq 80); do
        a=$(api "$on" GET /api/dens | json "next((s.get('half', '') for s in d.get('sign_ins') or [] if s['id'] == '$id'), '')")
        b=$(api "$who" GET /api/dens | json "next((r.get('half', '') for x in d['dens'] if x['den_id'] == '$DEN' for r in x.get('requests') or [] if r['id'] == '$req'), '')")
        [[ -n $a && -n $b ]] && break
        sleep 0.25
    done
    [[ -n $a && -n $b ]] || { echo "the sign-in's digits never came" >&2; return 1; }
    api "$who" POST "/api/dens/$DEN/requests/$req/approve" "{\"digits\":\"$a\"}" >/dev/null
    api "$on" POST "/api/dens/signin/$id/check" "{\"digits\":\"$b\"}" >/dev/null
    for _ in $(seq 80); do
        [[ $(api "$on" GET /api/dens | json "any(x['den_id'] == '$DEN' and x['state'] == 'connected' for x in d['dens'])") == True ]] && return 0
        sleep 0.25
    done
    echo "$who's laptop never connected" >&2
    return 1
}

# carry [WHO] has WHO's first device, bob's unless named, sign their laptop
# in to their other dens once laptop has approved it: it waits for the
# offer, with each den in it one to bring, starts it with the local
# password, and waits for the laptop connected at each, with the DM seal.
# Then it stops listing the carry on both devices, so no page meets it.
carry() {
    local who=${1:-bob} on=laptop id="" dens den ok="" carried
    [[ $who == alice ]] && on=alicelaptop
    for _ in $(seq 80); do
        id=$(api "$who" GET /api/dens | json "next((c['id'] for c in d.get('carries') or [] if c['state'] == 'offer' and c['dens'] and all(x['bring'] for x in c['dens'])), '')")
        [[ -n $id ]] && break
        sleep 0.25
    done
    [[ -n $id ]] || { echo "$who's first device never offered to sign the laptop in to every other den: $(api "$who" GET /api/dens | json 'd.get("carries")')" >&2; return 1; }
    dens=$(api "$who" GET /api/dens | json "' '.join(x['den_id'] for c in d['carries'] if c['id'] == '$id' for x in c['dens'])")
    api "$who" POST "/api/carries/$id" '{"password":"local password"}' >/dev/null
    # The new device asks again less often while a den is slow, so each
    # gets 40 seconds.
    for den in $dens; do
        ok=""
        for _ in $(seq 160); do
            ok=$(api "$on" GET /api/dens | json "any(x['den_id'] == '$den' and x['state'] == 'connected' and x['seal'] for x in d['dens'])")
            [[ $ok == True ]] && break
            sleep 0.25
        done
        [[ $ok == True ]] || { echo "$who's laptop never connected at $den with the seal: $(api "$on" GET /api/dens | json 'd.get("carried")')" >&2; return 1; }
    done
    api "$who" DELETE "/api/carries/$id" >/dev/null
    for carried in $(api "$on" GET /api/dens | json "' '.join(k['id'] for k in d.get('carried') or [])"); do
        api "$on" DELETE "/api/carried/$carried" >/dev/null
    done
}

# restart_den restarts alice's instance in place, as an update would.
restart_den() {
    stop m2a
    start_den
}

# speak plays speech.wav into PulseAudio's null sink "speech", over and
# over, and makes its monitor the default source, which Firefox takes for
# its microphone with media 'pulse': Firefox's own fake one is a tone,
# which RNNoise takes for noise. The browsers play into another null sink,
# "speakers".
speak() {
    local sink
    for sink in speech speakers; do
        pactl list short sinks | cut -f2 | grep -qx "$sink" || pactl load-module module-null-sink "sink_name=$sink" >/dev/null
    done
    pactl set-default-sink speakers
    pactl set-default-source speech.monitor
    alive speech >/dev/null && return 0
    nohup bash -c 'while :; do paplay -d speech speech.wav; done' >/dev/null 2>&1 &
    echo $! >speech.pid
}

#!/usr/bin/env bash
# The full browser pass: every check run.sh's header lists, in Chromium and
# in Firefox, through run.sh, and summed up. It builds nothing: it runs
# what setup.sh last pushed, with this directory's scripts as they are
# when each check starts.
#
# Usage: scripts/test/browser/all.sh [OPTION...]
#   --pass chromium|firefox  one browser's pass; both unless given, Chromium's
#                            entries and then Firefox's
#   --lanes N                run the entries in N containers at once, as
#                            below, or as many as they fill; 1 unless given
#   --from ID                start at the entry ID, skipping those before it
#   --only ID...             these entries alone, in their passes' order, as to
#                            run a failed one again
#   --list                   print each entry's ID and command, in the order
#                            they're handed out, and run nothing
#   --continue DIR           add to an earlier run's directory and its summary,
#                            DIR its path or its name
#   --limit TIME             an entry's time limit, a count and s, m or h (20m)
#   --stop-after N           stop once N entries in a row have run out of time
#                            in one lane, as a container that needs a look has
#                            them; never unless given
#
# An entry is a check with one set of its arguments, and its ID PASS/CHECK,
# or PASS/CHECK-MODE where a check runs a mode at a time. Each ends as:
#   OK       its driver exited 0 and printed ALL OK, and no line starting BAD
#   BAD      its driver printed a line starting BAD
#   TIMEOUT  it ran out of time, whatever it printed
#   FAIL     anything else: a prep that failed, a driver that threw, no
#            container
# all.sh exits 0 only when every entry it ran ended OK.
#
# CONTAINER names the container (dens-browsers), as for run.sh, and takes
# one pass at a time, a second on it refused. One lane runs the entries
# one at a time, in their passes' order. --lanes N runs them in CONTAINER
# and its copies CONTAINER-2 to CONTAINER-N, an entry at a time in each,
# longest first, into one summary; youtube, watch and steam keep to
# CONTAINER, since every lane reaches YouTube from one address, and the
# checks that judge timing run last, three at a time. The
# copies, of 3.5 GB each, stay between passes and are all.sh's: it copies
# one again once setup.sh has run on CONTAINER since, and incus delete -f
# dens-browsers-N drops one. An entry's pictures and its instances' logs
# stay in the container that ran it, which with lanes its log's last line
# names. A lane where two entries in a row end FAIL takes no more: a
# container that can't start its instances would fail the whole queue,
# each in a second.
#
# A run leaves out/browser-pass/<run>/, named for its start in UTC and its
# PID. Its summary.txt opens with the containers, the commit and the start,
# takes a line as each entry ends (the result, the seconds, the ID and the
# command), and closes with the counts by result and the entries' time, an
# entry run again counting as it last ended, and with lanes the time by
# the clock. Each entry's output is PASS/NAME.log beside it, numbered from
# its second run on, its last line its result and exit status. Standard
# output gets the summary's lines as they land, and under one that isn't
# OK its BAD lines, or its log's last lines. ./scripts/build.sh, and so
# setup.sh, empties out/.

set -euo pipefail
START=$PWD
cd "$(dirname "$0")/../../.."

RUN_SH=scripts/test/browser/run.sh
export CONTAINER=${CONTAINER:-dens-browsers}
# A lane's copy is held to this: WSL's OOM killer restarts WSL, so a check
# that runs away dies in its lane instead.
LANE_MEMORY=4GiB

# The checks, in the order of run.sh's header, and how each runs:
#   one              it takes a BROWSER: an entry in each pass
#   two              it takes two: in each pass that pass's browser and then
#                    the other, so each browser takes each role once
#   both             it takes none and drives both browsers: once, in
#                    Firefox's pass, as review's four are Chromium's alone
#   modes MODE...    an entry a MODE, in the pass of the browser MODE names
#   chromium ARG...  Chromium alone: an entry an ARG, in Chromium's pass
TABLE='
calls         two
youtube       two
share         both
two-shares    both
retention     both
files         both
photos        one
videos        one
webcodecs     one
cache         one
history       one
keys          one
desktop       one
answers       one
hostile       one
hosting       one
move          one
fixes         one
switcher      one
messages      one
talk          one
callaudio     two
notify        one
audit         one
roles         one
collections   one
sounds        one
soundboard    one
pictures      one
emoji         one
reactions     one
polls         one
codes         one
disappearing  one
phone         modes chromium firefox firefox-mouse
site          modes chromium chromium-desktop firefox firefox-desktop
drag          two
notes         one
events        one
settings      one
names         one
relay         one
signin        one
steam         one
review        chromium desk-dark desk-light phone-dark phone-light
link          one
drafts        one
window        one
watch         two
appsound      one
feel          one
everyday      one
blocking      one
'

# About how long the longer entries take, in seconds, by ID, by name in
# either pass, or by check, the first of those found counting; the rest
# take DEFAULT_TIME. Lanes take the longest first, so only the long ones
# need be near.
TIMES='
phone-chromium        470
phone-firefox         470
phone-firefox-mouse   415
review                305
calls                 140
settings              128
feel                  100
codes                  90
everyday               90
blocking               80
link                   90
soundboard             85
relay                  85
appsound               76
watch                  72
fixes                  67
callaudio              64
notify                 63
site                   62
messages               62
videos                 58
webcodecs              52
youtube                50
events                 50
share                  49
sounds                 48
collections            47
'
DEFAULT_TIME=25

# The checks that keep to lane 1, every entry of each: they reach YouTube,
# which sees every lane at one address.
LANE_ONE='youtube watch steam'

# The checks that judge timing, which the other lanes' load fails: a
# buffer that never runs dry, a prompt within its wait, a sound's packets
# as a member joins partway, a tone's level second by second. Their
# entries run last, once fewer than QUIET_LANES entries are running, and
# that many at a time.
QUIET='relay callaudio watch soundboard desktop appsound'
QUIET_LANES=3

# COMMAND holds each entry's check and arguments by its ID, ENTRIES the
# checks that have an entry, and CHROMIUM and FIREFOX each pass's IDs in
# the order they run. LANE holds each lane's container by its number from
# 1, and LANE_ID, LANE_LOG, LANE_BEGAN, LANE_ROW and LANE_FAILS what it
# runs: the entry, its log, its start, and the timeouts and the FAILs in
# a row; LANE_SHUT is set once it takes no more. LANE_OF has the lane by
# its job's PID, while it runs.
declare -A COMMAND=() ENTRIES=() TIME=() OWN_CHECK=() QUIET_CHECK=() LANE_OF=() LAST=()
CHROMIUM=() FIREFOX=() SELECTED=() ONLY=() QUEUE=() OWN=() LOCKS=()
LANE=() LANE_ID=() LANE_LOG=() LANE_BEGAN=() LANE_ROW=() LANE_FAILS=() LANE_SHUT=()
PASS="" FROM="" CONTINUE="" LIST=false LIMIT=20m LIMIT_SECONDS=0 STOP_AFTER=0 LANES=1
RUN_DIR="" STARTED=0 CLOCK=0 NEXT="" REAPED=0 WHY="all.sh failed"

die() {
    echo "error: $*" >&2
    exit 2
}

usage() {
    awk '/^# Usage:/ { on = 1 } on && !/^# / { exit } on' scripts/test/browser/all.sh >&2
    exit 2
}

# entry PASS NAME CHECK [ARG...] adds the entry PASS/NAME, which runs CHECK
# with the ARGs.
entry() {
    local pass=$1 id=$1/$2
    shift 2
    [[ -z ${COMMAND[$id]:-} ]] || die "all.sh's table makes $id twice"
    COMMAND[$id]=$*
    ENTRIES[$1]=1
    if [[ $pass == chromium ]]; then CHROMIUM+=("$id"); else FIREFOX+=("$id"); fi
}

read_table() {
    local check shape arg pass
    local -a words
    while read -r -a words; do
        ((${#words[@]})) || continue
        check=${words[0]} shape=${words[1]:-}
        case $shape in
            one | two | both)
                ((${#words[@]} == 2)) || die "all.sh's table gives $check more than '$shape' takes"
                ;;
        esac
        case $shape in
            one)
                entry chromium "$check" "$check" chromium
                entry firefox "$check" "$check" firefox
                ;;
            two)
                entry chromium "$check" "$check" chromium firefox
                entry firefox "$check" "$check" firefox chromium
                ;;
            both) entry firefox "$check" "$check" ;;
            modes)
                for arg in "${words[@]:2}"; do
                    pass=${arg%%-*}
                    [[ $pass == chromium || $pass == firefox ]] || die "all.sh's table gives $check the mode $arg, which names no browser"
                    entry "$pass" "$check-$arg" "$check" "$arg"
                done
                ;;
            chromium)
                for arg in "${words[@]:2}"; do entry chromium "$check-$arg" "$check" "$arg"; done
                ;;
            *) die "all.sh's table doesn't say how $check runs: '$shape'" ;;
        esac
    done <<<"$TABLE"
}

# read_lanes fills TIME, OWN_CHECK and QUIET_CHECK, and stops on a name in
# TIMES, LANE_ONE or QUIET that the table has no such entry or check for.
read_lanes() {
    local id key secs more
    local -A known=()
    for id in "${!COMMAND[@]}"; do known[$id]=1 known[${id#*/}]=1; done
    for id in "${!ENTRIES[@]}"; do known[$id]=1; done
    while read -r key secs more; do
        [[ -n $key ]] || continue
        [[ -n ${known[$key]:-} ]] || die "all.sh's TIMES has $key, which is no check or entry"
        [[ $secs =~ ^[1-9][0-9]*$ && -z $more ]] || die "all.sh's TIMES gives $key something other than seconds"
        TIME[$key]=$secs
    done <<<"$TIMES"
    for key in $LANE_ONE; do
        [[ -n ${ENTRIES[$key]:-} ]] || die "all.sh's LANE_ONE has $key, which isn't a check"
        OWN_CHECK[$key]=1
    done
    for key in $QUIET; do
        [[ -n ${ENTRIES[$key]:-} ]] || die "all.sh's QUIET has $key, which isn't a check"
        QUIET_CHECK[$key]=1
    done
}

# estimate ID prints about how long the entry takes.
estimate() {
    local id=$1
    echo "${TIME[$id]:-${TIME[${id#*/}]:-${TIME[${COMMAND[$id]%% *}]:-$DEFAULT_TIME}}}"
}

# check_coverage stops on a check the pass would leave out, or couldn't
# run: one run.sh's header lists, or one with a driver, that has no entry,
# and an entry with no driver.
check_coverage() {
    local dir=scripts/test/browser file name
    local -a listed wrong=()
    mapfile -t listed < <(awk '/^# The checks/ { on = 1; next } on && !/^#/ { exit } on && /^#   [a-z]/ { print $2 }' "$RUN_SH")
    ((${#listed[@]})) || die "found no checks in $RUN_SH's header"
    for name in "${listed[@]}"; do
        [[ -n ${ENTRIES[$name]:-} ]] || wrong+=("$RUN_SH's header lists $name, which all.sh's table has no entry for")
    done
    for file in "$dir"/drive-*.mjs; do
        name=${file##*/drive-}
        name=${name%.mjs}
        [[ -n ${ENTRIES[$name]:-} ]] || wrong+=("$file has no entry in all.sh's table")
    done
    for name in "${!ENTRIES[@]}"; do
        [[ -f $dir/drive-$name.mjs ]] || wrong+=("all.sh's table has $name, which has no $dir/drive-$name.mjs")
    done
    ((${#wrong[@]} == 0)) || {
        printf 'error: %s\n' "${wrong[@]}" >&2
        exit 2
    }
}

# choose fills SELECTED: --pass's entries, or both passes', then --only's
# among them, then those from --from's on.
choose() {
    local id seen=false
    local -a kept=()
    case $PASS in
        chromium) SELECTED=("${CHROMIUM[@]}") ;;
        firefox) SELECTED=("${FIREFOX[@]}") ;;
        *) SELECTED=("${CHROMIUM[@]}" "${FIREFOX[@]}") ;;
    esac
    for id in "${ONLY[@]}" ${FROM:+"$FROM"}; do
        [[ -n ${COMMAND[$id]:-} ]] || die "no entry named $id: --list prints them"
        [[ -z $PASS || $id == "$PASS"/* ]] || die "$id isn't in --pass $PASS"
    done
    if ((${#ONLY[@]})); then
        for id in "${SELECTED[@]}"; do
            [[ " ${ONLY[*]} " != *" $id "* ]] || kept+=("$id")
        done
        SELECTED=("${kept[@]}")
    fi
    if [[ -n $FROM ]]; then
        kept=()
        for id in "${SELECTED[@]}"; do
            [[ $id != "$FROM" ]] || seen=true
            if $seen; then kept+=("$id"); fi
        done
        $seen || die "--from $FROM isn't among --only's entries"
        SELECTED=("${kept[@]}")
    fi
    ((${#SELECTED[@]})) || die "no entries to run"
}

# own ID says whether the entry keeps to lane 1, and quiet ID whether it
# runs last, with little beside it.
own() { [[ -n ${OWN_CHECK[${COMMAND[$1]%% *}]:-} ]]; }
quiet() { [[ -n ${QUIET_CHECK[${COMMAND[$1]%% *}]:-} ]]; }

# order fills the queues: QUEUE, which every lane takes from, and OWN,
# which lane 1 takes from first, each longest first with its quiet entries
# after the rest. It drops the lanes that would get nothing, and one lane
# takes SELECTED in its order.
order() {
    local id i=0 ours=0 useful
    local -a sorted
    for id in "${SELECTED[@]}"; do
        if own "$id"; then ours=$((ours + 1)); fi
    done
    useful=$((${#SELECTED[@]} - ours))
    ((ours == 0)) || useful=$((useful + 1 < LANES ? useful + 1 : LANES))
    ((useful >= LANES)) || LANES=$((useful > 1 ? useful : 1))
    if ((LANES == 1)); then
        QUEUE=("${SELECTED[@]}")
        return
    fi
    mapfile -t sorted < <(for id in "${SELECTED[@]}"; do
        echo "$(quiet "$id" && echo 1 || echo 0) $(estimate "$id") $((i++)) $id"
    done | sort -k1,1n -k2,2nr -k3,3n)
    for id in "${sorted[@]}"; do
        id=${id##* }
        if own "$id"; then OWN+=("$id"); else QUEUE+=("$id"); fi
    done
}

# may ID says whether the entry may start now: a quiet one only while
# fewer than QUIET_LANES entries run.
may() { ((LANES == 1 || ${#LANE_OF[@]} < QUIET_LANES)) || ! quiet "$1"; }

# next LANE sets NEXT to the entry the lane takes next, or to nothing.
next() {
    NEXT=""
    if (($1 == 1 && ${#OWN[@]})) && may "${OWN[0]}"; then
        NEXT=${OWN[0]}
        OWN=("${OWN[@]:1}")
    elif ((${#QUEUE[@]})) && may "${QUEUE[0]}"; then
        NEXT=${QUEUE[0]}
        QUEUE=("${QUEUE[@]:1}")
    fi
}

now() { date -u +%Y-%m-%dT%H:%M:%SZ; }

commit() {
    local c
    c=$(git rev-parse --short HEAD)
    [[ -z $(git --no-optional-locks status --porcelain) ]] || c+=-dirty
    echo "$c"
}

# say prints a line and adds it to the summary. A reader of standard output
# that went away doesn't end the pass, and a build that emptied out/ loses
# it only the lines from before.
say() {
    printf '%s\n' "$1" 2>/dev/null || :
    mkdir -p "$RUN_DIR"
    printf '%s\n' "$1" >>"$RUN_DIR/summary.txt"
}

# detail prints what goes under an entry that isn't OK: its BAD lines, or
# its log's last lines where it has none, and where its log is.
detail() {
    {
        grep '^BAD' "$1" || tail -n 5 "$1" || :
        echo "log: $1"
    } 2>/dev/null | sed 's/^/    /' 2>/dev/null || :
}

# tally prints the counts by result over the whole summary, an entry's last
# line standing for it, and the time all its lines add up to; with lanes,
# this run's time by the clock too.
tally() {
    local clock="" secs=$((SECONDS - CLOCK))
    ((LANES == 1)) || printf -v clock ', %dh%02dm%02ds by the clock in %d lanes' $((secs / 3600)) $((secs % 3600 / 60)) $((secs % 60)) "$LANES"
    awk -v clock="$clock" '
        $1 ~ /^(OK|BAD|FAIL|TIMEOUT)$/ && $2 ~ /^[0-9]+s$/ { last[$3] = $1; secs += $2 }
        END {
            for (id in last) { n[last[id]]++; all++ }
            printf "# %d OK, %d BAD, %d FAIL, %d TIMEOUT of %d, in %dh%02dm%02ds%s\n",
                n["OK"], n["BAD"], n["FAIL"], n["TIMEOUT"], all, secs / 3600, secs % 3600 / 60, secs % 60, clock
        }' "$RUN_DIR/summary.txt" 2>/dev/null || :
}

# lock takes every lane's lock, or refuses the pass. The checks share a
# container's instances, so a second run on it would spoil both. The
# locks are in /tmp, since build.sh empties out/ and every checkout
# reaches the containers, and this process alone holds them, so they go
# with it however it ends.
lock() {
    local name file fd
    for name in "${LANE[@]}"; do
        file=/tmp/dens-browser-pass-$name.lock
        exec {fd}>>"$file"
        flock -n "$fd" || die "a pass already runs on $name: $(cat "$file")"
        LOCKS+=("$fd")
    done
    for name in "${LANE[@]}"; do echo "PID $$, started $(now)" >"/tmp/dens-browser-pass-$name.lock"; done
}

# unlock closes the locks in a child, which would hold them past this
# process otherwise.
unlock() {
    local fd
    for fd in "${LOCKS[@]}"; do exec {fd}>&-; done
}

# ready NAME waits for a lane's runtime directory, as setup.sh does: the
# instances' sockets live there, and lingering makes it as the lane boots.
ready() {
    for _ in $(seq 60); do
        incus exec "$1" -- test -d /run/user/1000 2>/dev/null && return 0
        sleep 1
    done
    return 1
}

# keep_lanes makes lanes 2 to N copies of lane 1 as setup.sh last left it,
# by the stamp it writes there last: a lane that's missing, or that holds
# no note of being copied from that stamp, is copied again, side by side
# with the others. Then each lane runs, ready for a check.
keep_lanes() {
    local k name list status stamp failed=0
    local -A state=()
    local -a pids=() copy=() boot=()
    list=$(incus list --format csv --columns ns) || die "incus couldn't list the containers"
    while IFS=, read -r name status; do state[$name]=$status; done <<<"$list"
    [[ ${state[$CONTAINER]:-} == RUNNING ]] || die "$CONTAINER isn't running: setup.sh starts it"
    stamp=$(incus exec "$CONTAINER" -- cat /home/tester/setup-stamp 2>/dev/null) && [[ -n $stamp ]] ||
        die "$CONTAINER holds no stamp of a setup.sh that ended, which its lanes are copied from: run setup.sh"
    for ((k = 2; k <= LANES; k++)); do
        name=${LANE[k]}
        if [[ ! ${state[$name]:-} =~ ^(RUNNING|STOPPED)$ || $(incus config get "$name" user.dens-lane) != "$stamp" ]]; then
            copy+=("$name")
            continue
        fi
        [[ ${state[$name]} == RUNNING ]] || boot+=("$name")
        [[ $(incus config get "$name" limits.memory) == "$LANE_MEMORY" ]] || incus config set "$name" limits.memory="$LANE_MEMORY"
    done
    if ((${#copy[@]})); then
        echo "Copying $CONTAINER to ${copy[*]} ..."
        for name in "${copy[@]}"; do
            (
                unlock
                [[ -z ${state[$name]:-} ]] || incus delete -f "$name"
                incus copy "$CONTAINER" "$name"
                # Last, so that a copy cut short is made again.
                incus config set "$name" limits.memory="$LANE_MEMORY" user.dens-lane="$stamp"
            ) &
            pids+=($!)
        done
        for k in "${pids[@]}"; do wait "$k" || failed=1; done
        ((failed == 0)) || die "couldn't copy $CONTAINER to every lane"
        boot+=("${copy[@]}")
    fi
    ((${#boot[@]} == 0)) || incus start "${boot[@]}" || die "couldn't start ${boot[*]}"
    for ((k = 2; k <= LANES; k++)); do
        ready "${LANE[k]}" || die "${LANE[k]} has no /run/user/1000 a minute after it started"
    done
    # A lane just started holds pid files of processes that ran before,
    # whose PIDs its own processes may have now.
    for name in "${boot[@]}"; do
        incus exec "$name" -- sh -c 'rm -f /home/tester/*.pid'
    done
}

# begin LANE ID starts an entry in a lane, in the background, since bash
# holds a trap until a foreground command ends.
begin() {
    local k=$1 id=$2 log n=1 where=""
    local -a command
    read -r -a command <<<"${COMMAND[$id]}"
    log=$RUN_DIR/$id.log
    while [[ -e $log ]]; do
        n=$((n + 1))
        log=$RUN_DIR/$id.$n.log
    done
    mkdir -p "${log%/*}"
    ((LANES == 1)) || where=", in ${LANE[k]}"
    STARTED=$((STARTED + 1))
    printf '>> %s, %d of %d, at %s%s\n' "$id" "$STARTED" "${#SELECTED[@]}" "$(date -u +%H:%M:%SZ)" "$where" 2>/dev/null || :
    (
        unlock
        exec env CONTAINER="${LANE[k]}" timeout -k 30 "$LIMIT" "$RUN_SH" "${command[@]}" </dev/null >"$log" 2>&1
    ) &
    LANE_OF[$!]=$k
    LANE_ID[k]=$id LANE_LOG[k]=$log LANE_BEGAN[k]=$SECONDS
}

# reap waits for the first entry of any lane to end, adds its line to the
# summary, and frees its lane, which it sets REAPED to.
reap() {
    local pid="" status=0 k id log secs result line where=""
    # Without bash's own notice of a job a signal ended.
    wait -n -p pid "${!LANE_OF[@]}" 2>/dev/null || status=$?
    [[ -n $pid && -n ${LANE_OF[$pid]:-} ]] || die "lost track of the lanes' entries"
    k=${LANE_OF[$pid]}
    unset "LANE_OF[$pid]"
    id=${LANE_ID[k]} log=${LANE_LOG[k]} secs=$((SECONDS - LANE_BEGAN[k]))
    LANE_ID[k]=""
    # timeout exits 124, or as one killed where its command outlived TERM,
    # which a driver out of memory looks like too, but sooner.
    if ((status == 124)) || ((status == 137 && secs >= LIMIT_SECONDS)); then
        # What it leaves in the container, the next check's start clears:
        # its prep, driver and browsers, its instances, and the iptables
        # rules calls holds for under a minute.
        result=TIMEOUT
    elif grep -q '^BAD' "$log" 2>/dev/null; then
        result=BAD
    elif ((status == 0)) && grep -qx 'ALL OK' "$log" 2>/dev/null; then
        result=OK
    else
        result=FAIL
    fi
    printf -v line '%-7s %5ds  %-30s  %s %s' "$result" "$secs" "$id" "$RUN_SH" "${COMMAND[$id]}"
    say "$line"
    ((LANES == 1)) || where=", in ${LANE[k]}"
    printf '== %s: exit %d, %d seconds%s\n' "$result" "$status" "$secs" "$where" 2>/dev/null >>"$log" || :
    [[ $result == OK ]] || detail "$log"
    LAST[$id]=$result
    if [[ $result == TIMEOUT ]]; then LANE_ROW[k]=$((LANE_ROW[k] + 1)); else LANE_ROW[k]=0; fi
    if [[ $result == FAIL ]]; then LANE_FAILS[k]=$((LANE_FAILS[k] + 1)); else LANE_FAILS[k]=0; fi
    if ((LANES > 1 && LANE_FAILS[k] >= 2)) && [[ -z ${LANE_SHUT[k]} ]]; then
        LANE_SHUT[k]=1
        say "# ${LANE[k]} takes no more entries: two in a row failed there"
    fi
    REAPED=$k
}

# stop_after LANE stops the pass once the lane's timeouts in a row reach
# --stop-after, while anything is left to run.
stop_after() {
    local row=${LANE_ROW[$1]}
    ((STOP_AFTER > 0 && row >= STOP_AFTER)) || return 0
    ((${#QUEUE[@]} + ${#OWN[@]} + ${#LANE_OF[@]})) || return 0
    WHY="$row entries in a row ran out of time"
    ((LANES == 1)) || WHY+=" in ${LANE[$1]}"
    finish 1
}

# finish STATUS closes the summary and exits, however the run ends, and
# stops the entries under way: timeout passes the signal on to run.sh and
# all it started.
finish() {
    local pid id why=""
    local -a left=()
    trap - EXIT
    for pid in "${!LANE_OF[@]}"; do kill "$pid" 2>/dev/null || :; done
    for pid in "${!LANE_OF[@]}"; do wait "$pid" 2>/dev/null || :; done
    for id in "${SELECTED[@]}"; do
        [[ -n ${LAST[$id]:-} ]] || left+=("$id")
    done
    if ((LANES == 1)); then
        ((${#left[@]} == 0)) || why="not run: ${#left[@]} of ${#SELECTED[@]}, from ${left[0]}"
    else
        ((${#left[@]} == 0)) || why="not run: ${#left[@]} of ${#SELECTED[@]}: ${left[*]}"
    fi
    [[ -z $why ]] || say "# stopped: $WHY; $why"
    say "$(tally)"
    echo "Logs: $RUN_DIR" 2>/dev/null || :
    exit "$1"
}

main() {
    local options=$* id title rev k failed=0
    while (($#)); do
        case $1 in
            --pass) PASS=${2:-} ;;&
            --lanes) LANES=${2:-} ;;&
            --from) FROM=${2:-} ;;&
            --continue) CONTINUE=${2:-} ;;&
            --limit) LIMIT=${2:-} ;;&
            --stop-after) STOP_AFTER=${2:-} ;;&
            --pass | --lanes | --from | --continue | --limit | --stop-after)
                [[ -n ${2:-} ]] || usage
                shift 2
                ;;
            --only)
                shift
                while (($#)) && [[ $1 != --* ]]; do
                    ONLY+=("$1")
                    shift
                done
                ((${#ONLY[@]})) || usage
                ;;
            --list)
                LIST=true
                shift
                ;;
            *) usage ;;
        esac
    done
    [[ -z $PASS || $PASS == chromium || $PASS == firefox ]] || die "--pass takes chromium or firefox"
    [[ $LANES =~ ^[1-9][0-9]*$ ]] || die "--lanes takes a count from 1"
    [[ $LIMIT =~ ^([1-9][0-9]*)([smh])$ ]] || die "--limit takes a count and s, m or h, as 20m"
    case ${BASH_REMATCH[2]} in
        s) LIMIT_SECONDS=${BASH_REMATCH[1]} ;;
        m) LIMIT_SECONDS=$((BASH_REMATCH[1] * 60)) ;;
        h) LIMIT_SECONDS=$((BASH_REMATCH[1] * 3600)) ;;
    esac
    [[ $STOP_AFTER =~ ^(0|[1-9][0-9]*)$ ]] || die "--stop-after takes a count"
    [[ $CONTAINER =~ ^[A-Za-z0-9][A-Za-z0-9:._-]*$ ]] || die "CONTAINER doesn't name a container: $CONTAINER"

    read_table
    read_lanes
    check_coverage
    choose
    order
    if $LIST; then
        for id in "${OWN[@]}" "${QUEUE[@]}"; do
            printf '%-30s  %s %s\n' "$id" "$RUN_SH" "${COMMAND[$id]}"
        done
        exit 0
    fi
    [[ -x $RUN_SH ]] || die "$RUN_SH isn't executable"
    if [[ -n $CONTINUE ]]; then
        RUN_DIR=$CONTINUE
        [[ $RUN_DIR == /* ]] || RUN_DIR=$START/$RUN_DIR
        [[ -d $RUN_DIR ]] || RUN_DIR=out/browser-pass/$CONTINUE
        [[ -f $RUN_DIR/summary.txt ]] || die "no run to continue at $CONTINUE"
        RUN_DIR=$(realpath --relative-to=. "$RUN_DIR")
        title="Continued"
    else
        RUN_DIR=out/browser-pass/$(date -u +%Y%m%dT%H%M%SZ)-$$
        title="Browser pass ${RUN_DIR##*/}"
    fi
    rev=$(commit)
    trap '' PIPE

    LANE[1]=$CONTAINER
    for ((k = 2; k <= LANES; k++)); do LANE[k]=$CONTAINER-$k; done
    for ((k = 1; k <= LANES; k++)); do LANE_ID[k]="" LANE_ROW[k]=0 LANE_FAILS[k]=0 LANE_SHUT[k]=""; done
    lock
    ((LANES == 1)) || keep_lanes

    say "# $title"
    if ((LANES == 1)); then
        say "#   container  $CONTAINER"
    else
        say "#   containers ${LANE[*]}"
    fi
    say "#   commit     $rev"
    say "#   started    $(now)"
    say "#   entries    ${#SELECTED[@]}, by all.sh${options:+ $options}"
    CLOCK=$SECONDS

    trap 'finish $?' EXIT
    trap 'WHY="a signal"; exit 129' HUP
    trap 'WHY="a signal"; exit 130' INT
    trap 'WHY="a signal"; exit 143' TERM
    while :; do
        for ((k = 1; k <= LANES; k++)); do
            [[ -z ${LANE_ID[k]} && -z ${LANE_SHUT[k]} ]] || continue
            next "$k"
            [[ -z $NEXT ]] || begin "$k" "$NEXT"
        done
        ((${#LANE_OF[@]})) || break
        reap
        stop_after "$REAPED"
    done
    for id in "${SELECTED[@]}"; do
        [[ ${LAST[$id]:-} == OK ]] || failed=1
    done
    ((${#QUEUE[@]} + ${#OWN[@]} == 0)) || WHY="a lane took no more entries"
    finish "$failed"
}

# Bash reads a script as it runs. With everything in functions, and this
# the last line and never returning, it has read the whole file before a
# pass starts, so an edit to it can't reach a pass under way.
main "$@"

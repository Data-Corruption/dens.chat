#!/usr/bin/env bash
# The full browser pass: every check run.sh's header lists, in Chromium and
# in Firefox, one at a time through run.sh, and summed up. It takes hours,
# and builds nothing: it runs what setup.sh last pushed, with this
# directory's scripts as they are when each check starts.
#
# Usage: scripts/test/browser/all.sh [OPTION...]
#   --pass chromium|firefox  one browser's pass; both unless given, Chromium's
#                            entries and then Firefox's
#   --from ID                start at the entry ID, skipping those before it
#   --only ID...             these entries alone, in their passes' order, as to
#                            run a failed one again
#   --list                   print each entry's ID and command, and run nothing
#   --continue DIR           add to an earlier run's directory and its summary,
#                            DIR its path or its name
#   --limit TIME             an entry's time limit, a count and s, m or h (20m)
#   --stop-after N           stop once N entries in a row have run out of time,
#                            as a container that needs a look has them; never
#                            unless given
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
# CONTAINER names the container (dens-browsers), as for run.sh. A container
# takes one run at a time, a second on it refused, so two take a pass each:
#   CONTAINER=dens-browsers scripts/test/browser/all.sh --pass chromium
#   CONTAINER=dens-browsers-2 scripts/test/browser/all.sh --pass firefox
#
# A run leaves out/browser-pass/<run>/, named for its start in UTC and its
# PID. Its summary.txt opens with the container, the commit and the start,
# takes a line as each entry ends (the result, the seconds, the ID and the
# command), and closes with the counts by result and the entries' time, an
# entry run again counting as it last ended. Each entry's output is
# PASS/NAME.log beside it, numbered from its second run on, its last line
# its result and exit status. Standard output gets the summary's lines as
# they land, and under one that isn't OK its BAD lines, or its log's last
# lines. ./scripts/build.sh, and so setup.sh, empties out/.

set -euo pipefail
START=$PWD
cd "$(dirname "$0")/../../.."

RUN_SH=scripts/test/browser/run.sh
export CONTAINER=${CONTAINER:-dens-browsers}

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
'

# COMMAND holds each entry's check and arguments by its ID, ENTRIES the
# checks that have an entry, and CHROMIUM and FIREFOX each pass's IDs in
# the order they run.
declare -A COMMAND=() ENTRIES=()
CHROMIUM=() FIREFOX=() SELECTED=() ONLY=()
PASS="" FROM="" CONTINUE="" LIST=false LIMIT=20m LIMIT_SECONDS=0 STOP_AFTER=0
RUN_DIR="" RUNNING="" RESULT="" DONE=0 WHY="all.sh failed"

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
# line standing for it, and the time all its lines add up to.
tally() {
    awk '
        $1 ~ /^(OK|BAD|FAIL|TIMEOUT)$/ && $2 ~ /^[0-9]+s$/ { last[$3] = $1; secs += $2 }
        END {
            for (id in last) { n[last[id]]++; all++ }
            printf "# %d OK, %d BAD, %d FAIL, %d TIMEOUT of %d, in %dh%02dm%02ds\n",
                n["OK"], n["BAD"], n["FAIL"], n["TIMEOUT"], all, secs / 3600, secs % 3600 / 60, secs % 60
        }' "$RUN_DIR/summary.txt" 2>/dev/null || :
}

# run_entry ID runs an entry, adds its line to the summary and sets RESULT.
run_entry() {
    local id=$1 log n=1 status=0 began=$SECONDS secs line
    local -a command
    read -r -a command <<<"${COMMAND[$id]}"
    log=$RUN_DIR/$id.log
    while [[ -e $log ]]; do
        n=$((n + 1))
        log=$RUN_DIR/$id.$n.log
    done
    mkdir -p "${log%/*}"
    printf '>> %s, %d of %d, at %s\n' "$id" "$((DONE + 1))" "${#SELECTED[@]}" "$(date -u +%H:%M:%SZ)" 2>/dev/null || :
    # In the background, since bash holds a trap until a foreground command
    # ends.
    timeout -k 30 "$LIMIT" "$RUN_SH" "${command[@]}" </dev/null >"$log" 2>&1 9>&- &
    RUNNING=$!
    # Without bash's own notice of a job a signal ended.
    wait "$RUNNING" 2>/dev/null || status=$?
    RUNNING=""
    secs=$((SECONDS - began))
    # timeout exits 124, or as one killed where its command outlived TERM,
    # which a driver out of memory looks like too, but sooner.
    if ((status == 124)) || ((status == 137 && secs >= LIMIT_SECONDS)); then
        # What it leaves in the container, the next check's start clears:
        # its prep, driver and browsers, its instances, and the iptables
        # rules calls holds for under a minute.
        RESULT=TIMEOUT
    elif grep -q '^BAD' "$log" 2>/dev/null; then
        RESULT=BAD
    elif ((status == 0)) && grep -qx 'ALL OK' "$log" 2>/dev/null; then
        RESULT=OK
    else
        RESULT=FAIL
    fi
    printf -v line '%-7s %5ds  %-30s  %s %s' "$RESULT" "$secs" "$id" "$RUN_SH" "${COMMAND[$id]}"
    say "$line"
    printf '== %s: exit %d, %d seconds\n' "$RESULT" "$status" "$secs" 2>/dev/null >>"$log" || :
    [[ $RESULT == OK ]] || detail "$log"
}

# finish STATUS closes the summary and exits, however the run ends, and
# stops the entry under way: timeout passes the signal on to run.sh and all
# it started.
finish() {
    local left=$((${#SELECTED[@]} - DONE))
    trap - EXIT
    if [[ -n $RUNNING ]]; then
        kill "$RUNNING" 2>/dev/null || :
        wait "$RUNNING" 2>/dev/null || :
    fi
    ((left == 0)) || say "# stopped: $WHY; not run: $left of ${#SELECTED[@]}, from ${SELECTED[DONE]}"
    say "$(tally)"
    echo "Logs: $RUN_DIR" 2>/dev/null || :
    exit "$1"
}

main() {
    local options=$* lock=/tmp/dens-browser-pass-$CONTAINER.lock id title rev failed=0 row=0
    while (($#)); do
        case $1 in
            --pass) PASS=${2:-} ;;&
            --from) FROM=${2:-} ;;&
            --continue) CONTINUE=${2:-} ;;&
            --limit) LIMIT=${2:-} ;;&
            --stop-after) STOP_AFTER=${2:-} ;;&
            --pass | --from | --continue | --limit | --stop-after)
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
    [[ $LIMIT =~ ^([1-9][0-9]*)([smh])$ ]] || die "--limit takes a count and s, m or h, as 20m"
    case ${BASH_REMATCH[2]} in
        s) LIMIT_SECONDS=${BASH_REMATCH[1]} ;;
        m) LIMIT_SECONDS=$((BASH_REMATCH[1] * 60)) ;;
        h) LIMIT_SECONDS=$((BASH_REMATCH[1] * 3600)) ;;
    esac
    [[ $STOP_AFTER =~ ^(0|[1-9][0-9]*)$ ]] || die "--stop-after takes a count"
    [[ $CONTAINER =~ ^[A-Za-z0-9][A-Za-z0-9:._-]*$ ]] || die "CONTAINER doesn't name a container: $CONTAINER"

    read_table
    check_coverage
    choose
    if $LIST; then
        for id in "${SELECTED[@]}"; do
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

    # The checks share the container's instances, so a second run on it
    # would spoil both. The lock is in /tmp, since build.sh empties out/
    # and every checkout reaches the container, and this process alone
    # holds it, so it goes with it however it ends.
    exec 9>>"$lock"
    flock -n 9 || die "a pass already runs on $CONTAINER: $(cat "$lock")"
    echo "PID $$, started $(now)" >"$lock"

    say "# $title"
    say "#   container  $CONTAINER"
    say "#   commit     $rev"
    say "#   started    $(now)"
    say "#   entries    ${#SELECTED[@]}, by all.sh${options:+ $options}"

    trap 'finish $?' EXIT
    trap 'WHY="a signal"; exit 129' HUP
    trap 'WHY="a signal"; exit 130' INT
    trap 'WHY="a signal"; exit 143' TERM
    for id in "${SELECTED[@]}"; do
        run_entry "$id"
        DONE=$((DONE + 1))
        [[ $RESULT == OK ]] || failed=1
        if [[ $RESULT == TIMEOUT ]]; then row=$((row + 1)); else row=0; fi
        if ((STOP_AFTER > 0 && row >= STOP_AFTER && DONE < ${#SELECTED[@]})); then
            WHY="$row entries in a row ran out of time"
            finish 1
        fi
    done
    finish "$failed"
}

# Bash reads a script as it runs. With everything in functions, and this
# the last line and never returning, it has read the whole file before a
# pass starts, so an edit to it can't reach a pass under way.
main "$@"

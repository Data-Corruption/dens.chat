#!/bin/sh

# Runs inside the Flatpak e2e's container as root, one step per call; see
# test-flatpak-e2e.sh for the flow. The member is alice, whose systemd user
# manager runs her session bus and Flatpak's portal, and every call to the
# Flatpak's local API goes through her paired browser session (a cookie
# jar). The release host is a directory, served over HTTP, which the
# release pipeline's publisher writes the Flatpak to.

set -eu

APP=chat.dens.Dens
JAR=/root/cookies
BASE=http://127.0.0.1:8494
HOST=/srv/host
HOST_URL=http://127.0.0.1:8080/
REPO=$HOST/flatpak/repo
PASSWORD='local password'
export GNUPGHOME=/root/gnupg

uid() { id -u alice; }

# as_alice runs a command as alice, in her session.
as_alice() {
    runuser -u alice -- env XDG_RUNTIME_DIR="/run/user/$(uid)" DBUS_SESSION_BUS_ADDRESS="unix:path=/run/user/$(uid)/bus" "$@"
}

dens() { as_alice flatpak run --command=dens "$APP" "$@"; }

data=/home/alice/.var/app/$APP/data/dens/main

fail() {
    printf 'FAIL: %s\n' "$*" >&2
    for log in "$data"/data/logs/*.log; do
        [ -f "$log" ] && tail -n 40 "$log" >&2
    done
    exit 1
}

# api METHOD PATH [JSON] prints the response body and fails on an error status.
api() {
    if [ $# -ge 3 ]; then
        curl -sS --fail-with-body -b "$JAR" -c "$JAR" -X "$1" -H "Origin: $BASE" \
            -H "Content-Type: application/json" -d "$3" "$BASE$2"
    else
        curl -sS --fail-with-body -b "$JAR" -c "$JAR" -X "$1" -H "Origin: $BASE" "$BASE$2"
    fi
}

# code METHOD PATH [JSON] prints the response's status alone.
code() {
    if [ $# -ge 3 ]; then
        curl -sS -o /dev/null -w '%{http_code}' -b "$JAR" -c "$JAR" -X "$1" -H "Origin: $BASE" \
            -H "Content-Type: application/json" -d "$3" "$BASE$2"
    else
        curl -sS -o /dev/null -w '%{http_code}' -b "$JAR" -c "$JAR" -X "$1" -H "Origin: $BASE" "$BASE$2"
    fi
}

# json EXPR evaluates a Python expression over the JSON on stdin, as d.
json() {
    python3 -c "import json, sys; d = json.load(sys.stdin); print($1)"
}

# services counts Dens's services running: its sandboxes whose command is
# dens service run, and not the short ones, as the service's own that asks
# the newest build installed its version.
services() {
    service_pids | grep -c . || :
}

# service_pids lists those services' processes, a line each.
service_pids() {
    for pid in $(as_alice flatpak ps --columns=application,child-pid | awk -v app="$APP" '$1 == app { print $2 }'); do
        # A sandbox that ended since flatpak ps listed it has no cmdline.
        if { tr '\0' ' ' < "/proc/$pid/cmdline"; } 2>/dev/null | grep -q ' service run'; then
            echo "$pid"
        fi
    done
}

# churn starts and ends other sandboxes of the app, two at a time, until
# churn_stop, as other apps' do beside Dens on a member's desktop.
churn() {
    rm -f /tmp/churn-done
    for _ in 1 2; do
        while [ ! -e /tmp/churn-done ]; do
            as_alice flatpak run --command=true "$APP" >/dev/null 2>&1 || :
        done &
    done
}

churn_stop() {
    touch /tmp/churn-done
    wait
}

wait_stopped() {
    for _ in $(seq 1 120); do
        [ "$(services)" = 0 ] && return 0
        sleep 0.25
    done
    fail "Dens didn't stop"
}

# wait_status EXPR waits until EXPR, over /api/status as d, is True.
wait_status() {
    for _ in $(seq 1 "${2:-240}"); do
        [ "$(api GET /api/status 2>/dev/null | json "$1" 2>/dev/null)" = True ] && return 0
        sleep 0.5
    done
    api GET /api/status >&2 || :
    fail "the status never had $1"
}

step=$1
shift
case $step in
image)
    # What the container image holds: Flatpak and what making its commits
    # takes, the member, her session, and the freedesktop runtime.
    # The portal's frontend holds the permission store, which says the app
    # may update itself; it has no backends here, so no keyring.
    bash /root/scripts/flatpak.sh deps
    DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends \
        xdg-desktop-portal dbus-user-session curl python3 ca-certificates pulseaudio pulseaudio-utils >/dev/null
    useradd -m alice
    loginctl enable-linger alice
    for _ in $(seq 1 100); do
        [ -S "/run/user/$(uid)/bus" ] && break
        sleep 0.2
    done
    as_alice flatpak --user remote-add --if-not-exists flathub https://dl.flathub.org/repo/flathub.flatpakrepo
    as_alice flatpak --user install -y --noninteractive --no-related flathub org.freedesktop.Platform//26.08
    ;;
prepare)
    # An image made before the frontend was in it, or PulseAudio.
    for package in xdg-desktop-portal pulseaudio pulseaudio-utils; do
        dpkg -s "$package" >/dev/null 2>&1 ||
            DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends "$package" >/dev/null
    done
    # Flatpak's portal checks for updates every few seconds here, where it
    # checks every 30 minutes.
    mkdir -p /etc/systemd/user/flatpak-portal.service.d
    printf '[Service]\nExecStart=\nExecStart=/usr/libexec/flatpak-portal --poll-timeout=3\n' \
        > /etc/systemd/user/flatpak-portal.service.d/poll.conf
    for _ in $(seq 1 100); do
        [ -S "/run/user/$(uid)/bus" ] && break
        sleep 0.2
    done
    as_alice systemctl --user daemon-reload
    # A signing key, as the release's repository has, and the release
    # host the publisher writes to, served as the real one is.
    mkdir -p "$GNUPGHOME"
    chmod 0700 "$GNUPGHOME"
    gpg --batch --passphrase '' --quick-gen-key 'Dens e2e <e2e@dens.chat>' ed25519 sign never 2>/dev/null
    gpg --batch --export --armor > /root/key.asc
    gpg --batch --export-secret-keys --armor > /root/key.secret.asc
    gpgconf --kill gpg-agent
    printf 'Dens for aarch64, which this container never runs\n' > /root/dens-aarch64
    mkdir -p "$HOST"
    systemd-run --unit=dens-host python3 -m http.server 8080 --bind 127.0.0.1 --directory "$HOST" >/dev/null
    ;;
publish)
    # publish VERSION: release VERSION, and publish its Flatpak as the
    # release pipeline does.
    bash /root/scripts/test/flatpak-release.sh release "$HOST" "$1" "/root/dens-$1" /root/dens-aarch64
    bash /root/scripts/test/flatpak-release.sh publish "$HOST" "$HOST_URL" /root/key.secret.asc /root/key.asc >/root/publish.out 2>&1 ||
        fail "publishing $1 failed: $(cat /root/publish.out)"
    ;;
install)
    # From the link the site gives, as a member does. A static binary
    # needs none of the runtime's extensions.
    as_alice flatpak --user install -y --noninteractive --no-related "${HOST_URL}flatpak/$APP.flatpakref"
    # The app may install its own updates, as KDE asks the member once.
    as_alice flatpak permission-set flatpak updates "$APP" yes
    ;;
launch-twice)
    # Two launches at once both open the page, from one service: each
    # starts one, and the one that loses the lifecycle lock to the other
    # gives up once it has waited for it.
    as_alice flatpak run "$APP" launch > /root/launch-1.out 2>&1 &
    first=$!
    as_alice flatpak run "$APP" launch > /root/launch-2.out 2>&1 &
    second=$!
    wait "$first" || fail "a launch failed: $(cat /root/launch-1.out)"
    wait "$second" || fail "a launch failed: $(cat /root/launch-2.out)"
    grep -c 'Opened Dens in your browser' /root/launch-1.out /root/launch-2.out | grep -c ':1$' | grep -qx 2 ||
        fail "the launches didn't both open the page: $(cat /root/launch-1.out /root/launch-2.out)"
    for _ in $(seq 1 180); do
        [ "$(services)" = 1 ] && exit 0
        sleep 0.25
    done
    fail "$(services) services of Dens run"
    ;;
link)
    # link: the page's pairing link, as dens open prints it.
    dens open --print
    ;;
launch)
    # launch: open Dens from the apps menu, as its desktop file does; print
    # the launch's output.
    as_alice flatpak run "$APP" launch 2>&1
    ;;
pair)
    # pair URL: pair with a pairing link, and set the local password where
    # there's none yet.
    api POST /api/pair "{\"token\":\"${1#*#token=}\"}" >/dev/null
    if [ "$(api GET /api/status | json 'd["passwordSet"]')" = False ]; then
        api POST /api/password "{\"password\":\"$PASSWORD\"}" >/dev/null
    fi
    ;;
status)
    api GET /api/status
    ;;
quit)
    api POST /api/quit >/dev/null
    wait_stopped
    ;;
unlock)
    [ "$(code POST /api/settings)" = 423 ] || fail "the settings answered while locked"
    [ "$(code POST /api/unlock '{"password":"wrong wrong wrong"}')" = 403 ] || fail "a wrong password unlocked Dens"
    api POST /api/unlock "{\"password\":\"$PASSWORD\"}" >/dev/null
    wait_status 'not d["locked"]' 20
    ;;
remember)
    # With no keyring to take it, the key is kept in a file. The portal
    # has no Secret interface, which Dens waits up to a minute for.
    api POST /api/remember "{\"on\":true,\"password\":\"$PASSWORD\"}" >/dev/null
    for _ in $(seq 1 180); do
        where=$(api GET /api/settings | json 'd["remember"].get("where", "") if not d["remember"].get("asking") else ""')
        [ "$where" = file ] && break
        sleep 0.5
    done
    [ "$where" = file ] || fail "Remember kept the key in '$where'"
    [ -f "$data/control/datakey.file" ] || fail "the key's file isn't there"
    ;;
trust)
    # trust FILE: have the Flatpak trust the den's certificate authority,
    # whose runtime has a store of its own.
    cp "$1" "/home/alice/.var/app/$APP/den-ca.pem"
    chown alice: "/home/alice/.var/app/$APP/den-ca.pem"
    as_alice flatpak override --user --env=SSL_CERT_FILE="/home/alice/.var/app/$APP/den-ca.pem" "$APP"
    ;;
hosts)
    printf '%s %s\n' "$1" "$2" >> /etc/hosts
    ;;
join)
    # join INVITE: join as bob, through the den's Caddy.
    api POST /api/dens/join "{\"invite\":\"$1\",\"username\":\"bob\",\"display_name\":\"Bob\",\"password\":\"bob password\"}" |
        json 'd["den"]["role"]'
    ;;
permissions)
    # The Flatpak has PulseAudio's socket, for the sound Relay shares,
    # beside its others.
    perms=$(as_alice flatpak info --show-permissions "$APP")
    printf '%s\n' "$perms" | grep -q '^sockets=.*pulseaudio' || fail "the Flatpak's permissions: $perms"
    ;;
sound)
    # Dens's capture, as a test probe run inside the Flatpak's sandbox with
    # the app's permissions alone, reads through PulseAudio's socket, from
    # the member's own server, its default output a null sink two apps play
    # into, each a tone under a name of its own: the computer's sound, both
    # of them, as Relay shares it, then one app's alone, as a screen share
    # does, the other's tone unheard.
    as_alice pulseaudio --start --exit-idle-time=-1 >/dev/null 2>&1 || :
    for _ in $(seq 1 50); do
        [ -S "/run/user/$(uid)/pulse/native" ] && break
        sleep 0.2
    done
    as_alice pactl list short sinks | cut -f2 | grep -qx tone ||
        as_alice pactl load-module module-null-sink sink_name=tone >/dev/null
    as_alice pactl set-default-sink tone
    # tone NAME HERTZ SCALE plays a sine under NAME, at SCALE of 32768.
    tone() {
        as_alice sh -c "python3 -c '
import math, struct, sys
period = [int($3 * math.sin(2 * math.pi * $2 * i / 48000)) for i in range(2400)]
block = b\"\".join(struct.pack(\"<hh\", v, v) for v in period)
while True:
    sys.stdout.buffer.write(block)
' | pacat --client-name=$1 -d tone --latency-msec=20 --format=s16le --rate=48000 --channels=2" >/dev/null 2>&1 &
    }
    tone Game 440 16384
    tone Music 660 8192
    probe="/home/alice/.var/app/$APP/capture-probe"
    install -o alice -g alice -m 0755 /root/capture-probe "$probe"
    out=$(as_alice flatpak run --env=DENS_CAPTURE_PROBE=1 --command="$probe" "$APP" -test.run '^TestCaptureProbe$' -test.v 2>&1) || :
    app=$(as_alice flatpak run --env=DENS_CAPTURE_APP_PROBE=Game,440,660 --command="$probe" "$APP" -test.run '^TestCaptureAppProbe$' -test.v 2>&1) || :
    rm -f "$probe"
    if ! printf '%s\n' "$out" | grep -q '^--- PASS: TestCaptureProbe' || ! printf '%s\n' "$app" | grep -q '^--- PASS: TestCaptureAppProbe'; then
        # What the member's server holds, for whoever reads the failure.
        as_alice pactl info >&2 || :
        as_alice pactl list short sinks >&2 || :
        as_alice pactl list short sink-inputs >&2 || :
        as_alice pactl list short source-outputs >&2 || :
        as_alice journalctl --user -u pulseaudio.service -u pulseaudio.socket --no-pager -n 30 >&2 || :
        pkill -u alice -x pacat || :
        fail "the capture in the sandbox: $out
one app's: $app"
    fi
    # The tones' players, which outlive the shell that started them.
    pkill -u alice -x pacat || :
    printf '%s\n' "$out" | grep 'read the first sound' || :
    printf '%s\n' "$app" | grep 'listed after' || :
    ;;
wait-connected)
    for _ in $(seq 1 120); do
        [ "$(api GET /api/dens | json 'd["dens"][0]["state"] if d["dens"] else ""')" = connected ] && exit 0
        sleep 0.5
    done
    api GET /api/dens >&2
    fail "the den didn't connect"
    ;;
wait-update)
    # Flatpak's update monitor finds the build the repository has now.
    wait_status '"flatpakUpdate" in d and d["flatpakUpdate"]["available"] and d["flatpakUpdate"]["can_install"]'
    ;;
update)
    # update VERSION: install the update from the page, which restarts
    # into it; it migrates after a snapshot of the data before.
    api POST /api/update >/dev/null
    wait_status "d[\"version\"] == \"$1\""
    [ "$(services)" = 1 ] || fail "$(services) services of Dens run after the update"
    python3 -c "import json; d = json.load(open('$data/control/state.json')); print(d['phase'], d['version'])" |
        grep -qx "ready $1" || fail "the state after the update: $(cat "$data/control/state.json")"
    ls "$data"/snapshot/*.backup >/dev/null 2>&1 || fail "the update kept no snapshot"
    ;;
update-outside)
    # Update Dens as the software center does, outside it.
    as_alice flatpak --user update -y --noninteractive --no-related "$APP" >/dev/null
    ;;
wait-installed)
    # wait-installed VERSION: the page's next look finds VERSION installed,
    # which Dens asks the newest build installed, where Flatpak's update
    # monitor names commits alone.
    wait_status "d.get('flatpakUpdate', {}).get('version') == '$1'"
    ;;
restarts)
    # restarts N: restart from the page N times over, while other
    # sandboxes of the app start and end beside it. A sandbox's mounts
    # going can fail another's start, as Debian 13's Flatpak fails one
    # whose GL extension it resolves just then, and the service stops for
    # the one it starts, so each restart must still take over. The log
    # says each handover from here on, and a failure prints what the
    # member's session said meanwhile, without the churn's scopes, which
    # would bury it.
    dens logs --level info >/dev/null
    began=$(date '+%Y-%m-%d %H:%M:%S')
    churn
    lost() {
        churn_stop
        journalctl --no-pager -o short-precise --since "$began" "_UID=$(uid)" |
            grep -v 'Started app-flatpak-' | tail -n 60 >&2
        fail "$*"
    }
    for i in $(seq 1 "$1"); do
        before=$(service_pids)
        api POST /api/restart >/dev/null || lost "restart $i of $1 was refused"
        took=false
        for _ in $(seq 1 240); do
            now=$(service_pids)
            if [ -n "$now" ] && [ "$now" != "$before" ] && [ "$(echo "$now" | wc -l)" = 1 ] &&
                api GET /api/status >/dev/null 2>&1; then
                took=true
                break
            fi
            sleep 0.25
        done
        $took || lost "restart $i of $1 never took over: services $(service_pids)"
    done
    churn_stop
    ;;
unstartable)
    # unstartable N: restart from the page N times over while the newest
    # build can't run, its binary moved aside, beside other sandboxes as
    # the restarts are. Flatpak starts each sandbox, and its portal says
    # so, before the sandbox finds it has nothing to run, so a service that
    # stopped on the portal's word would leave Dens not running: each
    # restart fails, and the service stays.
    bin=/home/alice/.local/share/flatpak/app/$APP/current/active/files/bin/dens
    [ -x "$bin" ] || fail "the Flatpak's binary isn't at $bin"
    before=$(service_pids)
    [ -n "$before" ] || fail "no service of Dens runs to restart"
    mv "$bin" "$bin.aside"
    churn
    for i in $(seq 1 "$1"); do
        status=$(code POST /api/restart)
        now=$(service_pids)
        if [ "$status" != 500 ] || [ "$now" != "$before" ]; then
            churn_stop
            mv "$bin.aside" "$bin"
            fail "restart $i of $1 into a build that can't run answered $status, and left services $now of $before"
        fi
    done
    churn_stop
    mv "$bin.aside" "$bin"
    api GET /api/status >/dev/null || fail "Dens stopped answering after restarts that failed"
    ;;
restart)
    # restart VERSION: restart from the page into VERSION, which starts
    # locked, its key remembered nowhere since the restore.
    api POST /api/restart >/dev/null
    wait_status "d[\"version\"] == \"$1\""
    [ "$(services)" = 1 ] || fail "$(services) services of Dens run after the restart"
    ;;
rollback)
    # rollback VERSION: roll Dens back to the build of VERSION, as a member
    # can with flatpak, and launch it, which refuses the newer data.
    commit=$(ostree log --repo="$REPO" "app/$APP/$(uname -m)/stable" | awk -v v="Dens $1" '
        /^commit / { c = $2 } $0 ~ v { print c; exit }')
    [ -n "$commit" ] || fail "no commit of $1"
    as_alice flatpak update --user -y --noninteractive --commit="$commit" "$APP" >/dev/null
    api POST /api/quit >/dev/null || :
    wait_stopped
    if out=$(as_alice flatpak run "$APP" launch 2>&1); then
        fail "a rolled-back build started: $out"
    fi
    printf '%s\n' "$out" | grep -q 'rolled back' || fail "the refusal: $out"
    printf '%s\n' "$out" | grep -q 'restore' || fail "the refusal named no snapshot: $out"
    ;;
restore)
    # Restore the snapshot of the data from before the update, which the
    # rolled-back build reads; it starts locked, its remembered key gone.
    snapshot=$(ls "$data"/snapshot/*.backup)
    printf '%s\n' "$PASSWORD" | dens restore --yes --password-stdin "$snapshot"
    [ ! -e "$data/control/datakey.file" ] || fail "the restore kept the remembered key"
    ;;
*)
    fail "unknown step $step"
    ;;
esac

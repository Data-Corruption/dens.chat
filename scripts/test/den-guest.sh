#!/bin/sh

# Runs inside a den e2e container as root, one step per call; see
# test-den-e2e.sh for the flow. The desktop user is alice, and every call to
# the local API goes through her paired browser session (a cookie jar).
# INSTANCE and PORT pick another instance on the machine than main on 8484.

set -eu

INSTANCE=${INSTANCE:-main}
JAR=/root/cookies-$INSTANCE
BASE=http://127.0.0.1:${PORT:-8484}

fail() {
    printf 'FAIL: %s\n' "$*" >&2
    for unit in "dens@$INSTANCE" caddy-e2e; do
        systemctl status "$unit" --no-pager 2>/dev/null | head -n 15 >&2 || :
        journalctl -u "$unit" -b --no-pager -o cat 2>/dev/null | tail -n 30 >&2 || :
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

# json EXPR evaluates a Python expression over the JSON on stdin, as d.
json() {
    python3 -c "import json, sys; d = json.load(sys.stdin); print($1)"
}

# field DEN_ID CHANNEL_ID MESSAGE_ID NAME prints one field of a message as
# this client's page is given it, or nothing where it has none.
field() {
    api GET "/api/dens/$1/channels/$2/messages?limit=100" |
        json 'next(m for m in d["messages"] if m["id"] == "'"$3"'").get("'"$4"'", "")'
}

step=$1
shift
case $step in
prepare)
    # LXC's drop-in turns off NoNewPrivileges, credentials and more for
    # every service; mask it so the unit runs as it would on a real machine.
    if [ -e /run/systemd/system/service.d/zzz-lxc-service.conf ]; then
        mkdir -p /etc/systemd/system/service.d
        ln -sf /dev/null /etc/systemd/system/service.d/zzz-lxc-service.conf
        systemctl daemon-reload
    fi
    missing=""
    for tool in curl gzip python3; do
        command -v "$tool" >/dev/null 2>&1 || missing="$missing $tool"
    done
    # shellcheck disable=SC2086 # $missing is a list of package names
    if [ -n "$missing" ]; then
        if command -v apt-get >/dev/null 2>&1; then
            apt-get update -qq && apt-get install -y -qq --no-install-recommends ca-certificates $missing
        elif command -v dnf >/dev/null 2>&1; then
            dnf install -y -q $missing
        elif command -v pacman >/dev/null 2>&1; then
            pacman -Sy --noconfirm --needed --quiet $missing
        fi
    fi
    useradd -m alice
    ;;
install)
    SUDO_UID=$(id -u alice) SUDO_USER=alice sh /release/install.sh --release-url file:///release/ --skip-verify "$@"
    ;;
pair)
    url=$(runuser -u alice -- dens open --print --instance "$INSTANCE")
    api POST /api/pair "{\"token\":\"${url#*#token=}\"}" >/dev/null
    # The install's answer about linking goes with its first password, as
    # the page sends it.
    api POST /api/password '{"password":"local password","linking":true}' >/dev/null
    ;;
hosting-on)
    # Turn hosting on from the page, as the owner does.
    api POST /api/hosting '{"on":true,"password":"local password"}' | json 'd["serving"]' | grep -qx True ||
        fail "hosting didn't turn on"
    ;;
caddy)
    # caddy DEN_PORT: serve den.test with Caddy's internal CA, as root.
    mkdir -p /etc/caddy
    cat > /etc/caddy/Caddyfile <<EOF
{
	skip_install_trust
}
den.test {
	tls internal
	reverse_proxy 127.0.0.1:$1
}
EOF
    systemd-run --unit=caddy-e2e --property=Restart=on-failure --setenv=HOME=/root \
        /usr/local/bin/caddy run --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null
    root=/root/.local/share/caddy/pki/authorities/local/root.crt
    for _ in $(seq 1 100); do
        [ -f "$root" ] && exit 0
        sleep 0.2
    done
    fail "Caddy didn't create its certificate authority"
    ;;
trust)
    # trust FILE: add a CA certificate to the system store.
    if command -v update-ca-certificates >/dev/null 2>&1 && [ -d /usr/local/share/ca-certificates ]; then
        cp "$1" /usr/local/share/ca-certificates/dens-e2e.crt
        update-ca-certificates >/dev/null
    elif [ -d /etc/pki/ca-trust/source/anchors ]; then
        cp "$1" /etc/pki/ca-trust/source/anchors/dens-e2e.crt
        update-ca-trust
    elif [ -d /etc/ca-certificates/trust-source/anchors ]; then
        cp "$1" /etc/ca-certificates/trust-source/anchors/dens-e2e.crt
        update-ca-trust
    else
        fail "no system certificate store found"
    fi
    ;;
hosts)
    printf '%s %s\n' "$1" "$2" >> /etc/hosts
    ;;
rehost)
    # rehost IP NAME: point NAME at IP instead, as DNS does once a den
    # moves to another computer.
    sed -i "/[[:space:]]$2\$/d" /etc/hosts
    printf '%s %s\n' "$1" "$2" >> /etc/hosts
    ;;
create-den)
    # create-den URL: create the den and its owner; print its ID.
    api POST /api/den "{\"name\":\"E2E Den\",\"url\":\"$1\",\"username\":\"alice\",\"display_name\":\"Alice\",\"password\":\"den password\"}" |
        json 'd["den"]["den_id"] if len(d["recovery_codes"]) == 10 else ""'
    ;;
invite)
    api POST "/api/dens/$1/invites" '{"expires_in":3600,"max_uses":1}' | json 'd["invite"]'
    ;;
join)
    # join INVITE [USERNAME DISPLAY_NAME]: join, as bob unless named; print
    # the role, and keep the recovery codes.
    user=${2:-bob}
    name=$(api POST /api/dens/preview "{\"invite\":\"$1\"}" | json 'd["den"]["name"]')
    [ "$name" = "E2E Den" ] || fail "the preview named the den $name"
    api POST /api/dens/join "{\"invite\":\"$1\",\"username\":\"$user\",\"display_name\":\"${3:-Bob}\",\"password\":\"$user password\"}" \
        > /root/join.json
    json 'd["den"]["role"] if len(d["recovery_codes"]) == 10 else "no codes"' < /root/join.json
    ;;
owner-invite)
    # owner-invite: make an owner invite on the den's machine, as its
    # desktop user with the local password; print it.
    printf 'local password\n' | runuser -u alice -- dens den owner-invite --password-stdin --instance "$INSTANCE" |
        grep '^dens1:' || fail "dens den owner-invite printed no invite"
    ;;
hosting-on-cli)
    # hosting-on-cli: turn hosting on from the command line, as on a server
    # with no browser; print what it said.
    printf 'local password\n' | runuser -u alice -- dens den hosting on --password-stdin --yes --instance "$INSTANCE" >/root/hosting.out 2>&1 ||
        fail "dens den hosting on failed: $(cat /root/hosting.out)"
    cat /root/hosting.out
    ;;
hosting-off-cli)
    # hosting-off-cli: turn hosting off from the command line.
    runuser -u alice -- dens den hosting off --yes --instance "$INSTANCE" | grep -qx "Hosting is off." || fail "hosting didn't turn off"
    ;;
export)
    # export FILE: export the den from the command line to FILE, as its
    # desktop user.
    rm -f /home/alice/den.backup
    printf 'local password\n' | runuser -u alice -- dens den export --password-stdin -o /home/alice/den.backup --instance "$INSTANCE" \
        >/root/export.out 2>&1 || fail "dens den export failed: $(cat /root/export.out)"
    mv /home/alice/den.backup "$1"
    ;;
export-refused)
    # export-refused: print why exporting the den was refused.
    if printf 'local password\n' | runuser -u alice -- dens den export --password-stdin -o /home/alice/refused.backup \
        --instance "$INSTANCE" >/root/export.out 2>&1; then
        fail "the den was exported"
    fi
    cat /root/export.out
    ;;
restore)
    # restore FILE: restore a backup, or a den's export, as root; print what
    # the restore said.
    printf 'local password\n' | dens restore "$1" --password-stdin --yes --instance "$INSTANCE" >/root/restore.out 2>&1 ||
        fail "the restore failed: $(cat /root/restore.out)"
    cat /root/restore.out
    ;;
restore-refused)
    # restore-refused FILE: print why restoring FILE was refused, as root,
    # and fail if the refusal left a file beside the instance's database
    # that its service account doesn't own.
    if printf 'local password\n' | dens restore "$1" --password-stdin --yes --instance "$INSTANCE" >/root/restore.out 2>&1; then
        fail "the restore went ahead: $(cat /root/restore.out)"
    fi
    stray=$(find "/var/lib/dens/$INSTANCE/data/db" ! -user "dens-$INSTANCE")
    [ -z "$stray" ] || fail "the refused restore left files the service doesn't own: $stray"
    cat /root/restore.out
    ;;
remove-den)
    # remove-den: remove this computer's copy of the den, which another
    # serves now; print what it said. The service's resolver keeps the
    # hosts file it read for 5 seconds, as Go's does, so the den's new
    # address can take that long to reach it.
    for _ in $(seq 1 30); do
        if printf 'local password\n' | runuser -u alice -- dens den remove --password-stdin --yes --instance "$INSTANCE" >/root/remove.out 2>&1; then
            cat /root/remove.out
            exit 0
        fi
        grep -q "doesn't answer at" /root/remove.out || break
        sleep 1
    done
    fail "dens den remove failed: $(cat /root/remove.out)"
    ;;
remove-refused)
    # remove-refused: print why removing this computer's copy was refused.
    if printf 'local password\n' | runuser -u alice -- dens den remove --password-stdin --yes --instance "$INSTANCE" >/root/remove.out 2>&1; then
        fail "the den was removed"
    fi
    cat /root/remove.out
    ;;
pair-only)
    # pair-only: pair the browser session with an instance whose local
    # password is set, as one restored from an export is.
    url=$(runuser -u alice -- dens open --print --instance "$INSTANCE")
    api POST /api/pair "{\"token\":\"${url#*#token=}\"}" >/dev/null
    ;;
holds)
    # holds: print how many dens this instance joined, and whether the den
    # it holds has an owner.
    api GET /api/dens | json '"%d %s" % (len(d["dens"]), str(d["hosting"]["owned"]).lower())'
    ;;
wait-moved)
    # wait-moved: wait until the only den is connected at its address,
    # hosted elsewhere; print this member's role there.
    for _ in $(seq 1 120); do
        role=$(api GET /api/dens | json 'd["dens"][0]["role"] if d["dens"] and d["dens"][0]["state"] == "connected" and not d["dens"][0]["own"] else ""')
        [ -n "$role" ] && { printf '%s\n' "$role"; exit 0; }
        sleep 0.5
    done
    api GET /api/dens >&2
    fail "the den isn't connected at its address"
    ;;
wait-role)
    # wait-role ROLE: wait until this member's role in the only den is ROLE.
    for _ in $(seq 1 40); do
        [ "$(api GET /api/dens | json 'd["dens"][0]["role"]')" = "$1" ] && exit 0
        sleep 0.25
    done
    api GET /api/dens >&2
    fail "the role never became $1"
    ;;
code)
    # code N: print the Nth recovery code from joining.
    json "d['recovery_codes'][$1]" < /root/join.json
    ;;
seal)
    # seal: print the DM seal from joining, if it was made for this den.
    json 'd["seal"] if d["seal_new"] else ""' < /root/join.json
    ;;
type-seal)
    # type-seal DEN_ID SEAL: give this device the member's DM seal.
    api POST "/api/dens/$1/seal" "{\"seal\":\"$2\"}" >/dev/null
    ;;
has-seal)
    # has-seal: print whether this device holds the only den's DM seal.
    api GET /api/dens | json 'str(d["dens"][0]["seal"]).lower()'
    ;;
fingerprint)
    # fingerprint: print the only den's ID as the page shows it.
    api GET /api/dens | json 'd["dens"][0]["fingerprint"]'
    ;;
recover)
    # recover DEN USERNAME CODE PASSWORD: sign this instance in to a den it's
    # new to with a recovery code, which sets a new password; print how many
    # codes are left, how many other devices it signed out, and the den's ID
    # as the page shows it.
    api POST /api/dens/signin "{\"den\":\"$1\",\"username\":\"$2\",\"recovery_code\":\"$3\",\"password\":\"$4\"}" |
        json '"%d %d %s" % (d["recovery_codes_left"], d["signed_out"], d["den"]["fingerprint"])'
    ;;
sign-in)
    # sign-in DEN USERNAME PASSWORD: ask to sign this instance in with the
    # den password; print the sign-in's ID, which waits for approval.
    api POST /api/dens/signin "{\"den\":\"$1\",\"username\":\"$2\",\"password\":\"$3\"}" |
        json 'd["pending"]["id"] if d.get("pending") and d["pending"]["stage"] == "waiting" else ""'
    ;;
sign-in-half)
    # sign-in-half ID: print the digits this instance shows for a sign-in
    # waiting for approval, once the approving device answered.
    for _ in $(seq 1 120); do
        half=$(api GET /api/dens | json 'next((p["half"] for p in d["sign_ins"] if p["id"] == "'"$1"'" and p.get("half")), "")')
        [ -n "$half" ] && { printf '%s\n' "$half"; exit 0; }
        sleep 0.25
    done
    api GET /api/dens >&2
    fail "the sign-in never showed digits"
    ;;
check-sign-in)
    # check-sign-in ID DIGITS: type the approving device's digits.
    api POST "/api/dens/signin/$1/check" "{\"digits\":\"$2\"}" >/dev/null
    ;;
wait-signed-in)
    # wait-signed-in ID: wait until a sign-in is approved and done.
    for _ in $(seq 1 120); do
        stage=$(api GET /api/dens | json 'next((p["stage"] for p in d["sign_ins"] if p["id"] == "'"$1"'"), "gone")')
        case $stage in
        done) api DELETE "/api/dens/signin/$1" >/dev/null; exit 0 ;;
        waiting|check|approved) sleep 0.25 ;;
        *) fail "the sign-in ended as $stage" ;;
        esac
    done
    fail "the sign-in never finished"
    ;;
request)
    # request DEN_ID: print the ID of a sign-in waiting for this device's
    # approval, once it shows.
    for _ in $(seq 1 120); do
        id=$(api GET /api/dens | json 'next((r["id"] for x in d["dens"] if x["den_id"] == "'"$1"'" for r in x.get("requests") or [] if not r.get("approved")), "")')
        [ -n "$id" ] && { printf '%s\n' "$id"; exit 0; }
        sleep 0.25
    done
    fail "no sign-in asked for approval"
    ;;
answer)
    # answer DEN_ID REQUEST_ID: start approving a sign-in from this device;
    # print the digits it shows once the new device revealed.
    api POST "/api/dens/$1/requests/$2/answer" >/dev/null
    for _ in $(seq 1 120); do
        half=$(api GET /api/dens | json 'next((r.get("half", "") for x in d["dens"] if x["den_id"] == "'"$1"'" for r in x.get("requests") or [] if r["id"] == "'"$2"'"), "")')
        [ -n "$half" ] && { printf '%s\n' "$half"; exit 0; }
        sleep 0.25
    done
    fail "the new device never revealed"
    ;;
approve)
    # approve DEN_ID REQUEST_ID DIGITS: type the new device's digits, which
    # hands it the member's DM seal.
    api POST "/api/dens/$1/requests/$2/approve" "{\"digits\":\"$3\"}" >/dev/null
    ;;
approved-half)
    # approved-half DEN_ID REQUEST_ID: print the digits this device still
    # shows for a sign-in it approved.
    for _ in $(seq 1 120); do
        half=$(api GET /api/dens | json 'next((r["half"] for x in d["dens"] if x["den_id"] == "'"$1"'" for r in x.get("requests") or [] if r["id"] == "'"$2"'" and r.get("approved")), "")')
        [ -n "$half" ] && { printf '%s\n' "$half"; exit 0; }
        sleep 0.25
    done
    api GET /api/dens >&2
    fail "the approved sign-in doesn't show its digits"
    ;;
dismiss)
    # dismiss DEN_ID REQUEST_ID: stop showing a sign-in this device approved.
    api DELETE "/api/dens/$1/requests/$2" >/dev/null
    ;;
sign-in-refused)
    # sign-in-refused DEN USERNAME PASSWORD: print why signing in failed.
    status=$(curl -sS -b "$JAR" -c "$JAR" -X POST -H "Origin: $BASE" -H "Content-Type: application/json" \
        -d "{\"den\":\"$1\",\"username\":\"$2\",\"password\":\"$3\"}" \
        -o /root/signin.json -w '%{http_code}' "$BASE/api/dens/signin")
    [ "$status" -ge 400 ] || fail "signing in was accepted"
    json 'd["error"]' < /root/signin.json
    ;;
other-device)
    # other-device DEN_ID: print the key ID of this member's other device,
    # failing unless they have exactly two.
    key=$(api GET "/api/dens/$1/devices" |
        json '[x["key_id"] for x in d["devices"] if not x.get("current")][0] if len(d["devices"]) == 2 else ""')
    [ -n "$key" ] || fail "the member doesn't have exactly two devices"
    printf '%s\n' "$key"
    ;;
revoke)
    # revoke DEN_ID KEY_ID: sign one of this member's devices out.
    api DELETE "/api/dens/$1/devices/$2" >/dev/null
    ;;
wait-connected)
    # wait-connected SINCE: wait until the only den is connected, with a
    # state newer than SINCE (ms); print when it connected.
    for _ in $(seq 1 120); do
        since=$(api GET /api/dens | json 'd["dens"][0]["since"] if d["dens"] and d["dens"][0]["state"] == "connected" else 0')
        if [ "$since" -gt "$1" ]; then
            printf '%s\n' "$since"
            exit 0
        fi
        sleep 0.5
    done
    api GET /api/dens >&2
    fail "the den didn't connect"
    ;;
wait-link)
    # wait-link DEN_ID STATE: wait until the den's link reads STATE here:
    # on, off, or key where this install holds no DM seal for the den.
    for _ in $(seq 1 60); do
        link=$(api GET /api/dens | json 'next((x.get("link", "") for x in d["dens"] if x["den_id"] == "'"$1"'"), "")')
        [ "$link" = "$2" ] && exit 0
        sleep 0.5
    done
    fail "the den's link reads '$link', not '$2'"
    ;;
status)
    api GET /api/dens
    ;;
channel)
    # channel DEN_ID NAME [KIND]: create a channel, text unless KIND says
    # voice; print its ID once the den's event has reached this client.
    api POST "/api/dens/$1/channels" "{\"name\":\"$2\",\"kind\":\"${3:-text}\"}" >/dev/null
    for _ in $(seq 1 40); do
        id=$(api GET "/api/dens/$1/state" | json 'next((c["id"] for c in d["channels"] if c["name"] == "'"$2"'"), "")')
        [ -n "$id" ] && { printf '%s\n' "$id"; exit 0; }
        sleep 0.25
    done
    fail "channel $2 never appeared"
    ;;
named-channel)
    # named-channel DEN_ID NAME: print a channel's ID once it has reached
    # this client.
    for _ in $(seq 1 40); do
        id=$(api GET "/api/dens/$1/state" | json 'next((c["id"] for c in d["channels"] if c["name"] == "'"$2"'"), "")')
        [ -n "$id" ] && { printf '%s\n' "$id"; exit 0; }
        sleep 0.25
    done
    fail "channel $2 never reached this client"
    ;;
voice-probe)
    # voice-probe DEN_ID CHANNEL_ID MEMBER_ID udp|tcp [THEN [STAY]]: join the
    # call in a voice channel through the paired browser's session, as its
    # page would, with Pion in the browser's place, over that one network,
    # and pass once MEMBER_ID is heard and THEN holds (see TestVoiceProbe):
    # ride, restart, silence, ended:REASON, share, watch:MEMBER or
    # bitrate:BITS. With THEN, the probe creates /root/probe-ready once it
    # hears the member, for wait-ready. STAY is how many seconds it stays
    # in the call at the end.
    cookie=$(awk '$6 ~ /^dens_session_/ { print $6 "=" $7 }' "$JAR")
    [ -n "$cookie" ] || fail "no browser session to call with"
    ready=""
    [ -n "${5:-}" ] && ready=/root/probe-ready
    DENS_VOICE_PROBE=$BASE DENS_PROBE_COOKIE=$cookie DENS_PROBE_DEN=$1 DENS_PROBE_CHANNEL=$2 DENS_PROBE_HEAR=$3 \
        DENS_PROBE_NETWORK=$4 DENS_PROBE_THEN=${5:-} DENS_PROBE_STAY=${6:-} DENS_PROBE_READY=$ready \
        /root/voice-probe -test.run '^TestVoiceProbe$' -test.v -test.count=1 ||
        fail "the call over $4 didn't carry member $3's audio${5:+, then $5}"
    ;;
relay-probe)
    # relay-probe DEN_ID CHANNEL_ID: join the call in a voice channel, as
    # voice-probe does, and pass once push to talk, held on another of the
    # member's installs, reaches the page as a relayed press; then
    # create /tmp/relay-ready, which the stand-in helper waits for.
    cookie=$(awk '$6 ~ /^dens_session_/ { print $6 "=" $7 }' "$JAR")
    [ -n "$cookie" ] || fail "no browser session to call with"
    rm -f /tmp/relay-ready
    DENS_VOICE_PROBE=$BASE DENS_PROBE_COOKIE=$cookie DENS_PROBE_DEN=$1 DENS_PROBE_CHANNEL=$2 DENS_PROBE_HEAR='' \
        DENS_PROBE_NETWORK=udp DENS_PROBE_THEN=relayed DENS_PROBE_READY=/tmp/relay-ready \
        /root/voice-probe -test.run '^TestVoiceProbe$' -test.v -test.count=1 ||
        fail "push to talk held on another of the member's installs never reached the call"
    ;;
relay-keys)
    # relay-keys: turn Keybind relay on.
    api POST /api/settings '{"relayKeys":true}' >/dev/null
    ;;
helper-probe)
    # helper-probe: stand in for this instance's shortcut helper, as its
    # desktop user: once the service says a call is on, hold push to talk
    # until relay-probe has seen it (see TestHelperProbe).
    install -m 0755 /root/voice-probe /tmp/helper-probe
    runuser -u alice -- env DENS_HELPER_PROBE="$INSTANCE" DENS_HELPER_UNTIL=/tmp/relay-ready \
        /tmp/helper-probe -test.run '^TestHelperProbe$' -test.v -test.count=1 ||
        fail "the stand-in helper never held push to talk in a call"
    ;;
wait-ready)
    # wait-ready: wait until this install's voice probe has heard the other
    # side, and is waiting for what comes next.
    for _ in $(seq 1 360); do
        [ -f /root/probe-ready ] && { rm -f /root/probe-ready; exit 0; }
        sleep 0.25
    done
    fail "the voice probe never heard the other side"
    ;;
call-length)
    # call-length DEN_ID CHANNEL_ID: print how long the call in a voice
    # channel has gone on, in whole seconds by this machine's clock, from
    # the start this install's view gives it, or -1 for none.
    api GET "/api/dens/$1/state" | python3 -c '
import json, sys, time
d = json.load(sys.stdin)
c = next((c for c in d["calls"] if c["channel_id"] == sys.argv[1] and c.get("started_at")), None)
print(int(time.time() * 1000 - c["started_at"]) // 1000 if c else -1)' "$2"
    ;;
call-record)
    # call-record DEN_ID CHANNEL_ID: print a voice channel's longest call,
    # in milliseconds, as staff read it.
    api GET "/api/dens/$1/channels/$2/record" | json 'd["record_ms"]'
    ;;
audit)
    # audit DEN_ID: print the den's audit log as staff read it, newest
    # first, a line each: its kind, who acted and on whom, by member ID.
    api GET "/api/dens/$1/audit" | python3 -c '
import json, sys
for l in json.load(sys.stdin)["lines"]:
    print(" ".join(x for x in (l["kind"], l.get("by", ""), l.get("member_id", "")) if x))'
    ;;
voice-mute)
    # voice-mute DEN_ID MEMBER_ID true|false: mute a member in calls, as
    # staff, or lift it.
    api POST "/api/dens/$1/members/$2/voice-mute" "{\"muted\":$3}" >/dev/null
    ;;
disconnect)
    # disconnect DEN_ID MEMBER_ID: end a member's call, as staff.
    api POST "/api/dens/$1/members/$2/disconnect" "{}" >/dev/null
    ;;
channel-bitrate)
    # channel-bitrate DEN_ID CHANNEL_ID BITS: set a voice channel's bitrate,
    # as staff.
    api PATCH "/api/dens/$1/channels/$2" "{\"bitrate\":$3}" >/dev/null
    ;;
retention)
    # retention DEN_ID DAYS: keep messages DAYS days, or 0 for ever, as the
    # owner.
    api POST "/api/dens/$1/settings" "{\"retention\":$2}" >/dev/null
    ;;
retention-preview)
    # retention-preview DEN_ID DAYS: print how many messages a period of
    # DAYS would delete now.
    api GET "/api/dens/$1/retention?days=$2" | json 'd["messages"]'
    ;;
wait-retention)
    # wait-retention DEN_ID DAYS: wait until this client hears that the den
    # keeps messages DAYS days, 0 for ever.
    for _ in $(seq 1 40); do
        [ "$(api GET "/api/dens/$1/state" | json 'd["retention"]')" = "$2" ] && exit 0
        sleep 0.25
    done
    fail "the den's retention never reached $2 days here"
    ;;
wait-limit)
    # wait-limit DEN_ID BYTES: wait until this client hears that the den
    # takes files of at most BYTES, which a video's copy is fitted to.
    for _ in $(seq 1 40); do
        [ "$(api GET "/api/dens/$1/state" | json 'd["limits"]["file_size"]')" = "$2" ] && exit 0
        sleep 0.25
    done
    fail "the den's file size limit never reached $2 bytes here"
    ;;
wait-channel)
    # wait-channel DEN_ID: print the first channel's ID once one exists.
    for _ in $(seq 1 40); do
        id=$(api GET "/api/dens/$1/state" | json 'd["channels"][0]["id"] if d["channels"] else ""')
        [ -n "$id" ] && { printf '%s\n' "$id"; exit 0; }
        sleep 0.25
    done
    fail "no channel reached this client"
    ;;
send)
    # send DEN_ID CHANNEL_ID TEXT: post a message; print its ID.
    nonce=$(python3 -c 'import base64, os; print(base64.urlsafe_b64encode(os.urandom(16)).decode().rstrip("="))')
    api POST "/api/dens/$1/channels/$2/messages" "{\"nonce\":\"$nonce\",\"text\":\"$3\"}" | json 'd["id"]'
    ;;
wait-unread)
    # wait-unread DEN_ID CHANNEL_ID...: wait until each channel waits
    # unread here.
    den=$1
    shift
    for _ in $(seq 1 40); do
        waiting=$(api GET "/api/dens/$den/state" | json '" ".join(r["channel_id"] for r in d["read_states"] if (r.get("message_id") or "") != (r.get("last_message_id") or ""))')
        all=1
        for c in "$@"; do
            case " $waiting " in *" $c "*) ;; *) all=0 ;; esac
        done
        [ "$all" = 1 ] && exit 0
        sleep 0.25
    done
    fail "not all of $* waited unread here: $waiting"
    ;;
read-all)
    # read-all DEN_ID: mark every channel and DM this member sees read, and
    # wait until none waits unread here.
    api POST "/api/dens/$1/read" >/dev/null
    for _ in $(seq 1 40); do
        waiting=$(api GET "/api/dens/$1/state" | json '" ".join(r["channel_id"] for r in d["read_states"] if (r.get("message_id") or "") != (r.get("last_message_id") or ""))')
        [ -z "$waiting" ] && exit 0
        sleep 0.25
    done
    fail "after Mark all as read, still unread here: $waiting"
    ;;
send-shared)
    # send-shared DEN_ID CHANNEL_ID EDITOR_ID TEXT: post a message another
    # member may edit; print its ID. TEXT is JSON-escaped.
    nonce=$(python3 -c 'import base64, os; print(base64.urlsafe_b64encode(os.urandom(16)).decode().rstrip("="))')
    api POST "/api/dens/$1/channels/$2/messages" "{\"nonce\":\"$nonce\",\"text\":\"$4\",\"editors\":[\"$3\"]}" | json 'd["id"]'
    ;;
ticks)
    # ticks DEN_ID MESSAGE_ID N...: tick each task N, whose text is "item N".
    den=$1 message=$2
    shift 2
    for n in "$@"; do
        api POST "/api/dens/$den/messages/$message/tasks/$n" "{\"checked\":true,\"text\":\"item $n\"}" >/dev/null
    done
    ;;
text-of)
    # text-of DEN_ID CHANNEL_ID MESSAGE_ID: print a message's text, its
    # lines joined with |.
    api GET "/api/dens/$1/channels/$2/messages?limit=100" |
        json 'next(m["text"] for m in d["messages"] if m["id"] == "'"$3"'").replace("\n", "|")'
    ;;
forward)
    # forward DEN_ID CHANNEL_ID MESSAGE_ID TO_CHANNEL_ID: forward a message
    # to a place in the same den; print the forward's ID.
    nonce=$(python3 -c 'import base64, os; print(base64.urlsafe_b64encode(os.urandom(16)).decode().rstrip("="))')
    api POST "/api/dens/$1/messages/$3/forward?channel=$2" "{\"den\":\"$1\",\"channel\":\"$4\",\"nonce\":\"$nonce\"}" | json 'd["id"]'
    ;;
forwarded)
    # forwarded DEN_ID CHANNEL_ID MESSAGE_ID: print whether a message reads
    # as forwarded, true or false.
    api GET "/api/dens/$1/channels/$2/messages?limit=100" |
        json 'str(next(m.get("forwarded", False) for m in d["messages"] if m["id"] == "'"$3"'")).lower()'
    ;;
forward-source)
    # forward-source DEN_ID CHANNEL_ID MESSAGE_ID: print a message's
    # forward_source as "den_id channel_id message_id", or "none".
    api GET "/api/dens/$1/channels/$2/messages?limit=100" |
        json '(lambda s: "%s %s %s" % (s["den_id"], s["channel_id"], s["message_id"]) if s else "none")(next(m.get("forward_source") for m in d["messages"] if m["id"] == "'"$3"'"))'
    ;;
create-role)
    # create-role DEN_ID NAME: create a custom role; print its ID.
    api POST "/api/dens/$1/roles" "{\"name\":\"$2\"}" | json 'd["id"]'
    ;;
channel-gated)
    # channel-gated DEN_ID NAME ROLE_ID: create a text channel restricted
    # to ROLE_ID; print its ID once the den's event has reached this client.
    api POST "/api/dens/$1/channels" "{\"name\":\"$2\",\"kind\":\"text\",\"role_ids\":[\"$3\"]}" >/dev/null
    for _ in $(seq 1 40); do
        id=$(api GET "/api/dens/$1/state" | json 'next((c["id"] for c in d["channels"] if c["name"] == "'"$2"'"), "")')
        [ -n "$id" ] && { printf '%s\n' "$id"; exit 0; }
        sleep 0.25
    done
    fail "channel $2 never appeared"
    ;;
channel-hidden)
    # channel-hidden DEN_ID CHANNEL_ID NAME: fail if NAME is in this
    # client's state or if reading CHANNEL_ID's history succeeds.
    seen=$(api GET "/api/dens/$1/state" | json 'any(c["name"] == "'"$3"'" for c in d["channels"])')
    [ "$seen" = False ] || fail "hidden channel $3 appeared in state"
    status=$(curl -sS -b "$JAR" -c "$JAR" -H "Origin: $BASE" -o /dev/null -w '%{http_code}' \
        "$BASE/api/dens/$1/channels/$2/messages?limit=10")
    [ "$status" -ge 400 ] || fail "hidden channel $3 history returned $status"
    ;;
set-member-roles)
    # set-member-roles DEN_ID MEMBER_ID ROLE_ID: assign ROLE_ID to MEMBER_ID.
    api PUT "/api/dens/$1/members/$2/roles" "{\"role_ids\":[\"$3\"]}" >/dev/null
    ;;
channel-roles)
    # channel-roles DEN_ID CHANNEL_ID: print a channel's role IDs.
    api GET "/api/dens/$1/state" | json '" ".join(next(c.get("role_ids") or [] for c in d["channels"] if c["id"] == "'"$2"'"))'
    ;;
create-collection)
    # create-collection DEN_ID CHANNEL_ID NAME [WHO_ADDS]: create a
    # collection, personal when CHANNEL_ID is "-", else shared on
    # CHANNEL_ID; print its ID.
    if [ "$2" = "-" ]; then
        api POST "/api/dens/$1/collections" "{\"name\":\"$3\"}" | json 'd["id"]'
    else
        api POST "/api/dens/$1/channels/$2/collections" "{\"name\":\"$3\",\"who_adds\":\"${4:-everyone}\"}" | json 'd["id"]'
    fi
    ;;
collection-add)
    # collection-add DEN_ID COLLECTION_ID MESSAGE_ID: add MESSAGE_ID to a
    # collection.
    api POST "/api/dens/$1/collections/$2/items" "{\"message_id\":\"$3\"}" >/dev/null
    ;;
collection-info)
    # collection-info DEN_ID COLLECTION_ID: print "name count" for a
    # collection, or "none" if absent.
    api GET "/api/dens/$1/collections" |
        json 'next(("%s %d" % (c["name"], c["count"]) for c in d["collections"] if c["id"] == "'"$2"'"), "none")'
    ;;
collection-items)
    # collection-items DEN_ID COLLECTION_ID: print each item as "id text".
    api GET "/api/dens/$1/collections/$2/items" |
        json '"\n".join("%s %s" % (it["message"]["id"], it["message"]["text"]) for it in d["items"])'
    ;;
set-status)
    # set-status DEN_ID TEXT: set this member's status, with no end.
    api PUT "/api/dens/$1/me/status" "{\"status\":\"$2\"}" >/dev/null
    ;;
status-of)
    # status-of DEN_ID USERNAME: print a member's status as this client
    # holds it.
    api GET "/api/dens/$1/state" | json 'next(m.get("status", "") for m in d["members"] if m["username"] == "'"$2"'")'
    ;;
device-name)
    # device-name NAME: name this install.
    api POST /api/settings "{\"deviceName\":\"$1\"}" >/dev/null
    ;;
wait-device-label)
    # wait-device-label DEN_ID PREFIX: wait until the den lists this
    # device under a label that starts with PREFIX; print it.
    for _ in $(seq 1 40); do
        label=$(api GET "/api/dens/$1/devices" | json 'next(x["label"] for x in d["devices"] if x.get("current"))')
        case $label in "$2"*) printf '%s\n' "$label"; exit 0 ;; esac
        sleep 0.25
    done
    fail "the den lists this device as $label"
    ;;
history)
    # history DEN_ID CHANNEL_ID: print the channel's messages, oldest first.
    api GET "/api/dens/$1/channels/$2/messages?limit=100" | json '"\n".join(m["text"] for m in d["messages"])'
    ;;
member-id)
    # member-id DEN_ID USERNAME: print a member's ID.
    api GET "/api/dens/$1/state" | json 'next(m["id"] for m in d["members"] if m["username"] == "'"$2"'")'
    ;;
dm)
    # dm DEN_ID MEMBER_ID: open the DM with a member; print its ID.
    api POST "/api/dens/$1/dms" "{\"member_id\":\"$2\"}" | json 'd["id"]'
    ;;
notes)
    # notes DEN_ID: open this member's notes, which the den makes the first
    # time; print their ID.
    api POST "/api/dens/$1/notes" | json 'd["id"]'
    ;;
event)
    # event DEN_ID NAME CHANNEL_ID SECONDS: make an event in a voice
    # channel, starting in SECONDS and lasting an hour; print its ID.
    now=$(date +%s%3N)
    api POST "/api/dens/$1/events" \
        "{\"name\":\"$2\",\"channel_id\":\"$3\",\"starts_at\":$((now + $4 * 1000)),\"ends_at\":$((now + $4 * 1000 + 3600000))}" | json 'd["id"]'
    ;;
interested)
    # interested DEN_ID EVENT_ID: mark this member Interested in an event;
    # print how many are.
    api PUT "/api/dens/$1/events/$2/interest" | json 'd["interested"]'
    ;;
end-event)
    # end-event DEN_ID EVENT_ID: end a live event now.
    api POST "/api/dens/$1/events/$2/end" >/dev/null
    ;;
wait-event)
    # wait-event DEN_ID EVENT_ID STATE: wait until this member's Dens holds
    # an event as STATE: coming or live, with " mine" where they're
    # interested, or gone.
    got=""
    for _ in $(seq 1 120); do
        got=$(api GET "/api/dens/$1/state" |
            json "next((('live' if e.get('live') else 'coming') + (' mine' if e.get('mine') else '') for e in d.get('events') or [] if e['id'] == '$2'), 'gone')")
        [ "$got" = "$3" ] && exit 0
        sleep 0.5
    done
    fail "this member's Dens holds event $2 as $got, not $3"
    ;;
log-level)
    # log-level LEVEL: set this install's log level, as its settings do.
    api POST /api/settings "{\"logLevel\":\"$1\"}" >/dev/null
    ;;
started)
    # started EVENT_ID [TRIES]: wait, half a second at a time, until this
    # install's logs, at info or below, say the event, which its member is
    # interested in, started.
    for _ in $(seq 1 "${2:-60}"); do
        api GET /api/logs | grep -q "event $1, which the member is interested in, started" && exit 0
        sleep 0.5
    done
    fail "the service's logs never said event $1 started"
    ;;
wait-identity)
    # wait-identity DEN_ID MEMBER_ID: wait until this member's Dens has
    # published their identity and kept the other member's.
    for _ in $(seq 1 80); do
        [ "$(api GET "/api/dens/$1/state" | json "'$2' in (d.get('identities') or {}) and d['me'].get('identity', '') != ''")" = True ] && exit 0
        sleep 0.25
    done
    fail "this member's Dens never kept member $2's identity"
    ;;
own-code)
    # own-code DEN_ID MEMBER_ID: print this member's own code, as comparing
    # codes with a member shows it.
    api GET "/api/dens/$1/members/$2/code" | json 'd["mine"]'
    ;;
compare)
    # compare DEN_ID MEMBER_ID DIGITS: type the code the other member reads
    # out, which must match.
    [ "$(api POST "/api/dens/$1/members/$2/compare" "{\"digits\":\"$3\"}" | json 'd.get("verified", False)')" = True ] ||
        fail "the code didn't mark member $2 verified"
    ;;
compare-refused)
    # compare-refused DEN_ID MEMBER_ID DIGITS: print why digits were refused.
    status=$(curl -sS -b "$JAR" -c "$JAR" -X POST -H "Origin: $BASE" -H "Content-Type: application/json" \
        -d "{\"digits\":\"$3\"}" -o /root/compare.json -w '%{http_code}' "$BASE/api/dens/$1/members/$2/compare")
    [ "$status" -ge 400 ] || fail "the wrong digits were taken"
    json 'd["error"]' < /root/compare.json
    ;;
dm-sealed)
    # dm-sealed TEXT: fail if the den's database holds TEXT in the clear,
    # counting its write-ahead log.
    found=0
    for f in /var/lib/dens/main/data/db/*; do
        [ -f "$f" ] || continue
        found=$((found + 1))
        if grep -q "$1" "$f"; then
            fail "$f holds the DM's text"
        fi
    done
    [ "$found" -gt 0 ] || fail "no database files to look in"
    ;;
wait-dm)
    # wait-dm DEN_ID: print this member's DM's ID once it has arrived.
    for _ in $(seq 1 40); do
        id=$(api GET "/api/dens/$1/state" | json 'next((c["id"] for c in d["channels"] if c["kind"] == "dm"), "")')
        [ -n "$id" ] && { printf '%s\n' "$id"; exit 0; }
        sleep 0.25
    done
    fail "no DM reached this client"
    ;;
ban)
    # ban DEN_ID MEMBER_ID: remove a member and keep them out.
    api POST "/api/dens/$1/members/$2/remove" '{"ban":true}' >/dev/null
    ;;
wait-out)
    # wait-out STATE: wait until the only den has closed this device out,
    # as revoked or removed; print the reason it gives.
    for _ in $(seq 1 100); do
        reason=$(api GET /api/dens | json 'd["dens"][0]["error"] if d["dens"][0]["state"] == "'"$1"'" else ""')
        [ -n "$reason" ] && { printf '%s\n' "$reason"; exit 0; }
        sleep 0.1
    done
    api GET /api/dens >&2
    fail "the den never closed this device out as $1"
    ;;
upload)
    # upload DEN_ID FILE NAME [CHANNEL_ID]: upload a file as the page does,
    # for a channel, whose DM's go sealed; print its ID, whether metadata
    # came out, its size and whether it has a preview.
    curl -sS --fail-with-body -b "$JAR" -c "$JAR" -X POST -H "Origin: $BASE" \
        -H "Content-Type: application/octet-stream" -H "Dens-Filename: $3" \
        --data-binary "@$2" "$BASE/api/dens/$1/uploads?channel=${4:-}" |
        json 'd["id"] + " " + str(d.get("stripped", False)).lower() + " %dx%d " % (d["width"], d["height"]) + ("preview" if d.get("thumb") else "none")'
    ;;
upload-media)
    # upload-media DEN_ID FILE NAME [CHANNEL_ID]: upload a file as upload
    # does; print its ID, type, size, whether it has a preview, whether it
    # was converted, its name and its duration.
    curl -sS --fail-with-body -b "$JAR" -c "$JAR" -X POST -H "Origin: $BASE" \
        -H "Content-Type: application/octet-stream" -H "Dens-Filename: $3" \
        --data-binary "@$2" "$BASE/api/dens/$1/uploads?channel=${4:-}" |
        json '" ".join([d["id"], d["type"], "%dx%d" % (d.get("width", 0), d.get("height", 0)), "preview" if d.get("thumb") else "none", "converted" if d.get("converted") else "as-is", d["name"], str(d.get("duration_ms", 0))])'
    ;;
upload-versions)
    # upload-versions DEN_ID FILE NAME SEND [CHANNEL_ID]: upload a photo or
    # video for a message as the page does, sending it smaller or full;
    # print its ID, the version it went as and its size, and the full
    # size's size and whether it fits, or "none" for a file without
    # versions.
    curl -sS --fail-with-body -b "$JAR" -c "$JAR" -X POST -H "Origin: $BASE" \
        -H "Content-Type: application/octet-stream" -H "Dens-Filename: $3" \
        --data-binary "@$2" "$BASE/api/dens/$1/uploads?channel=${5:-}&send=$4" |
        json '" ".join([d["id"], d["versions"]["sent"] if d.get("versions") else "none", "%dx%d" % (d["width"], d["height"])] +
            (["%dx%d" % (d["versions"]["full"]["width"], d["versions"]["full"]["height"]),
              "fits" if d["versions"]["full"]["fits"] else "over"] if d.get("versions") else []))'
    ;;
switch)
    # switch DEN_ID UPLOAD_ID TO: switch a photo waiting to be sent to its
    # other version, smaller or full; print the upload that takes its
    # place, the version it is and its size.
    api POST "/api/dens/$1/uploads/$2/switch" "{\"to\":\"$3\"}" |
        json '" ".join([d["id"], d["versions"]["sent"], "%dx%d" % (d["width"], d["height"])])'
    ;;
clean)
    # clean FILE: fail if a video or photo still carries what the phone put
    # in it: its make and model, Apple's keys, EXIF, or a location.
    python3 - "$1" <<'PY'
import re, sys
d = open(sys.argv[1], "rb").read()
for marker in (b"com.apple.quicktime", b"iPhone", b"Exif", b"TestPhone"):
    if marker in d:
        sys.exit("the file still carries " + marker.decode())
if re.search(rb"[+-]\d{2}\.\d{3,}[+-]\d{3}\.\d{3,}", d):
    sys.exit("the file still carries a location")
PY
    ;;
mp4)
    # mp4 FILE: print the codec of an MP4's video, as its sample entry names
    # it, av01 for a video's smaller copy, and its size in bytes.
    python3 - "$1" <<'PY'
import os, sys
d = open(sys.argv[1], "rb").read()
codec = next((c for c in ("av01", "avc1", "hvc1", "hev1") if c.encode() in d), "none")
print(codec, os.path.getsize(sys.argv[1]))
PY
    ;;
range)
    # range DEN_ID FILE_ID WHOLE FROM TO [CHANNEL_ID MESSAGE_ID]: fetch bytes
    # FROM to TO of a file as a player seeking does, where the page shows
    # it, and fail unless they're those of WHOLE.
    curl -sS --fail-with-body -b "$JAR" -o /root/range -D /root/headers -r "$4-$5" "$BASE/api/dens/$1/files/$2${7:+?channel=$6&message=$7}"
    head -n 1 /root/headers | grep -q ' 206' || fail "a range came back as $(head -n 1 /root/headers)"
    tail -c +"$(($4 + 1))" "$3" | head -c "$(($5 - $4 + 1))" >/root/want
    cmp -s /root/range /root/want || fail "a range holds the wrong bytes"
    ;;
storage)
    # storage DEN_ID: print how many bytes this member's files take.
    api GET "/api/dens/$1/storage" | json 'd["used"]'
    ;;
limits)
    # limits DEN_ID FILE MEMBER DEN: set the den's upload limits, in bytes,
    # as the owner.
    api POST "/api/dens/$1/settings" "{\"limits\":{\"file_size\":$2,\"member_storage\":$3,\"den_storage\":$4}}" >/dev/null
    ;;
largest)
    # largest DEN_ID: print this member's largest file, from their list of
    # files, and the message it's on.
    api GET "/api/dens/$1/files" | json 'd["files"][0]["id"] + " " + d["files"][0].get("message_id", "")'
    ;;
swap)
    # swap DEN_ID CHANNEL_ID MESSAGE_ID FILE_ID PATH NAME: upload a file made
    # to replace one of this member's, and put it in that file's place;
    # print the new file's ID.
    id=$(curl -sS --fail-with-body -b "$JAR" -c "$JAR" -X POST -H "Origin: $BASE" \
        -H "Content-Type: application/octet-stream" -H "Dens-Filename: $6" \
        --data-binary "@$5" "$BASE/api/dens/$1/uploads?replaces=$4" | json 'd["id"]')
    api POST "/api/dens/$1/messages/$3/files/$4/swap?channel=$2" "{\"upload\":\"$id\"}" >/dev/null
    printf '%s\n' "$id"
    ;;
remove-file)
    # remove-file DEN_ID CHANNEL_ID MESSAGE_ID FILE_ID: take one of this
    # member's files off its message.
    api POST "/api/dens/$1/messages/$3/files/$4/remove?channel=$2" "{}" >/dev/null
    ;;
attachments)
    # attachments DEN_ID CHANNEL_ID MESSAGE_ID: print a message's files, as
    # this client sees it, or "gone" once it's deleted.
    api GET "/api/dens/$1/channels/$2/messages?around=$3&limit=1" | MESSAGE=$3 python3 -c '
import json, os, sys
d = json.load(sys.stdin)
m = next((m for m in d["messages"] if m["id"] == os.environ["MESSAGE"]), None)
print("gone" if m is None else " ".join(f["id"] for f in m.get("attachments") or []) or "none")'
    ;;
wait-gone)
    # wait-gone DEN_ID FILE_ID [CHANNEL_ID MESSAGE_ID]: wait until this
    # client no longer serves a file where the page showed it, once the
    # den's word that it's gone reached it.
    for _ in $(seq 1 40); do
        curl -s -o /dev/null --fail -b "$JAR" "$BASE/api/dens/$1/files/$2${4:+?channel=$3&message=$4}" || exit 0
        sleep 0.25
    done
    fail "file $2 is still served"
    ;;
edit)
    # edit DEN_ID CHANNEL_ID MESSAGE_ID TEXT: edit a message at its first
    # revision, as the page does.
    api PATCH "/api/dens/$1/messages/$3?channel=$2" "{\"revision\":1,\"text\":\"$4\"}" >/dev/null
    ;;
dm-edit)
    # dm-edit DEN_ID CHANNEL_ID MESSAGE_ID TEXT: edit a DM's message as the
    # page does, giving back the token of the message it was shown; print
    # the text it leaves, its lines joined with |. TEXT is JSON-escaped.
    api PATCH "/api/dens/$1/messages/$3?channel=$2" \
        "{\"revision\":$(field "$1" "$2" "$3" revision),\"text\":\"$4\",\"shown\":\"$(field "$1" "$2" "$3" shown)\"}" |
        json 'd["text"].replace("\n", "|")'
    ;;
dm-tick)
    # dm-tick DEN_ID CHANNEL_ID MESSAGE_ID N: tick task N of a DM's
    # message, whose text is "item N", with the token of the message
    # shown; print the text it leaves, its lines joined with |.
    api POST "/api/dens/$1/messages/$3/tasks/$4?channel=$2" \
        "{\"checked\":true,\"text\":\"item $4\",\"shown\":\"$(field "$1" "$2" "$3" shown)\"}" |
        json 'd["text"].replace("\n", "|")'
    ;;
dm-forward)
    # dm-forward DEN_ID CHANNEL_ID MESSAGE_ID TO_CHANNEL_ID: forward a DM's
    # message, with the token of the message shown, to a place in the same
    # den; print the forward's ID.
    nonce=$(python3 -c 'import base64, os; print(base64.urlsafe_b64encode(os.urandom(16)).decode().rstrip("="))')
    api POST "/api/dens/$1/messages/$3/forward?channel=$2" \
        "{\"den\":\"$1\",\"channel\":\"$4\",\"nonce\":\"$nonce\",\"shown\":\"$(field "$1" "$2" "$3" shown)\"}" | json 'd["id"]'
    ;;
dm-reply)
    # dm-reply DEN_ID CHANNEL_ID MESSAGE_ID TEXT: reply to a DM's message,
    # with the token of the message shown; print the reply's ID.
    nonce=$(python3 -c 'import base64, os; print(base64.urlsafe_b64encode(os.urandom(16)).decode().rstrip("="))')
    api POST "/api/dens/$1/channels/$2/messages" \
        "{\"nonce\":\"$nonce\",\"text\":\"$4\",\"reply_to\":\"$3\",\"reply_shown\":\"$(field "$1" "$2" "$3" shown)\"}" | json 'd["id"]'
    ;;
reply-of)
    # reply-of DEN_ID CHANNEL_ID MESSAGE_ID: print what a reply quotes, a
    # space, and whether its target is its seal's ("sealed") or the den's
    # word ("den").
    api GET "/api/dens/$1/channels/$2/messages?limit=100" |
        json '(lambda m: "%s %s" % ((m.get("reply") or {}).get("text", ""), "sealed" if m.get("reply_ref") and m.get("reply_ref") == next(t for t in d["messages"] if t["id"] == m["reply_to"]).get("ref") else "den"))(next(m for m in d["messages"] if m["id"] == "'"$3"'"))'
    ;;
shown)
    # shown DEN_ID CHANNEL_ID MESSAGE_ID: print the token of a DM's message
    # as this client's page is shown it.
    field "$1" "$2" "$3" shown
    ;;
refused)
    # refused METHOD PATH JSON: print why a call was refused.
    status=$(curl -sS -b "$JAR" -c "$JAR" -X "$1" -H "Origin: $BASE" -H "Content-Type: application/json" \
        -d "$3" -o /root/refused.json -w '%{http_code}' "$BASE$2")
    [ "$status" -ge 400 ] || fail "$1 $2 was taken"
    json 'd["error"]' < /root/refused.json
    ;;
delete)
    # delete DEN_ID MESSAGE_ID: delete a message for good.
    api DELETE "/api/dens/$1/messages/$2" >/dev/null
    ;;
cache)
    # cache: print how many bytes of other dens' files this client keeps.
    api GET /api/settings | json 'd["cacheUsed"]'
    ;;
send-file)
    # send-file DEN_ID CHANNEL_ID FILE_ID: send an upload with no text; print
    # the message's ID.
    nonce=$(python3 -c 'import base64, os; print(base64.urlsafe_b64encode(os.urandom(16)).decode().rstrip("="))')
    api POST "/api/dens/$1/channels/$2/messages" "{\"nonce\":\"$nonce\",\"text\":\"\",\"attachments\":[\"$3\"]}" | json 'd["id"]'
    ;;
fetch)
    # fetch DEN_ID FILE_ID OUT [thumb] [CHANNEL_ID MESSAGE_ID]: save a file,
    # or its preview, as the page gets it where it shows it, which a DM's
    # file takes; print the type it came as.
    path="/api/dens/$1/files/$2" out=$3
    shift 3
    if [ "${1:-}" = thumb ]; then
        path="$path/thumb"
        shift
    fi
    if [ $# -eq 2 ]; then
        path="$path?channel=$1&message=$2"
    fi
    curl -sS --fail-with-body -b "$JAR" -o "$out" -D /root/headers "$BASE$path"
    sed -n 's/^[Cc]ontent-[Tt]ype: *\([^;\r]*\).*/\1/p' /root/headers
    ;;
jpeg)
    # jpeg FILE: print a JPEG's stored size and what it carries besides the
    # image, failing if anything of the phone photo's metadata is left.
    python3 - "$1" <<'PY'
import struct, sys
d = open(sys.argv[1], "rb").read()
for marker in (b"TestPhone", b"GPSLatitude", b"Taken at home", b"ns.adobe.com"):
    if marker in d:
        sys.exit("the file still carries " + marker.decode())
i, kept, size = 2, [], None
while i + 4 <= len(d) and d[i] == 0xFF and d[i + 1] != 0xDA:
    m = d[i + 1]
    n = struct.unpack(">H", d[i + 2:i + 4])[0]
    p = d[i + 4:i + 2 + n]
    if p.startswith(b"Exif\0\0"):
        kept.append("orientation %d" % p[25])
    elif 0xE0 <= m <= 0xEF or m == 0xFE:
        kept.append(p.split(b"\0")[0].decode("latin-1"))
    elif 0xC0 <= m <= 0xC3:
        size = (struct.unpack(">H", p[3:5])[0], struct.unpack(">H", p[1:3])[0])
    i += 2 + n
print("%dx%d %s" % (size[0], size[1], ",".join(kept) or "nothing"))
PY
    ;;
sealed)
    # sealed: fail if any stored upload holds a JPEG in the clear.
    for f in /var/lib/dens/main/data/uploads/*; do
        [ -e "$f" ] || continue
        if grep -q JFIF "$f"; then
            fail "$f is stored in the clear"
        fi
    done
    find /var/lib/dens/main/data/uploads -type f | wc -l
    ;;
join-refused)
    # join-refused INVITE: try to join as bob again; print the refusal.
    status=$(curl -sS -b "$JAR" -c "$JAR" -X POST -H "Origin: $BASE" -H "Content-Type: application/json" \
        -d "{\"invite\":\"$1\",\"username\":\"bob\",\"display_name\":\"Bob\",\"password\":\"bob password\"}" \
        -o /root/join.json -w '%{http_code}' "$BASE/api/dens/join")
    [ "$status" -ge 400 ] || fail "joining again was accepted"
    json 'd["error"]' < /root/join.json
    ;;
*)
    printf 'unknown step %s\n' "$step" >&2
    exit 2
    ;;
esac

#!/usr/bin/env bash

# Den e2e on Linux: a second machine joins a den through Caddy, links its
# account there as the owner does, chats, stays connected across a den
# restart, and calls the owner through the
# den's media ports, over UDP and over TCP alone; the two start a private
# DM, and the member writes a note to self; the member recovers their
# account on a fresh install, which reads the DM and the notes once it has
# the seal, and signs the old one out; then a ban shuts them out, and an
# owner invite from the den's machine hands the den on.
#
# One Incus container hosts the den behind the pinned Caddy, serving
# https://den.test with Caddy's internal certificate authority. Another, on
# a different distro, trusts that authority, installs Dens and joins with an
# invite from the owner. The two chat, a YouTube link losing its tracking,
# the den's service restarts, and the member must reconnect with the whole
# history, a message they forwarded marked so, the owner's status, and the
# name they gave their install, which the den lists it by. The two then call each other in a voice channel, a test binary
# with Pion standing in for each one's browser, and each must hear the
# other: over UDP, and with the member's side over TCP alone. Both installs
# must give the call's length a second apart at most. The member's
# call must ride out Caddy restarting, and then its own service restarting,
# the den holding it while the member is away and the member taking it back
# on the same connection. A staff mute must silence the member, and a staff
# disconnect end their call, and the voice channel's longest call must hold
# through a den restart, after which the audit log holds each of the
# owner's acts. The member shares their screen, which the owner
# watches with its sound, and a voice channel's new bitrate reaches the call
# in progress. The member sends a phone photo that must arrive stripped, a
# phone video that must arrive stripped with its preview and play from any
# byte, and an iPhone HEIC that must arrive as a JPEG. The owner's retention
# period must reach the member and outlive the restart. At their limit, the
# member swaps a file for a smaller one and deletes another. A HEIC sent
# smaller must arrive as an upright copy in its own colors, and another
# switched to full size, full size, and a video over a lowered limit as an
# AV1 copy that fits, with its preview. The member's cache keeps what they
# viewed across both restarts, drops what went, and reads with the den
# stopped. The owner and the member write in a DM at the same moment,
# neither typing a digit, and compare codes, which asks nothing of the den;
# it carries text, a photo, a photo's and a video's smaller copies
# and a video the den stores only sealed. The member opens their notes and
# writes one, which they read back, the owner can't, and the den holds
# sealed. The owner makes an event in the voice channel, which the
# member marks Interested: as it starts the den tells the member's service,
# and not the owner's, and End now takes it off. The owner shares a
# checklist with the member, and the two tick different boxes at the same
# moment, all of which must stay. The owner writes in the channel and the
# DM, and the member's Mark all as read reads both at one request. A second instance on the member's machine
# stands in for a fresh one: it signs in by the den's address with a
# recovery code, whose new password must sign the first install out at once,
# and reads the DM only once the member types their DM seal, and their notes
# then too, the seal making their key. The new password alone doesn't sign
# the first install in again: the fresh one approves it, the two comparing
# digits, and hands it the seal, with which it reads the DM. Signed out once
# more from the fresh one's device list, it signs in again the same way,
# with the digits typed into the fresh one first, which must go on showing
# its own. With Keybind relay on in both, the first install holds a
# call, and the fresh one, which sees it, says hello through Caddy; the
# first answers, the two link across the member's machine, and push to talk
# held by the fresh one's stand-in helper reaches the first one's call as a
# relayed press. The owner then bans the member, whose connections must
# close at once, whose cache of the den empties, and who can't join again
# under the same name. Last, the den's machine makes an owner invite with
# dens den owner-invite, and whoever redeems it, on the member's machine
# under a new name, must own the den, with the owner before them a
# moderator.
#
# Before the recovery, the den moves to a server: the host exports it
# from the command line, which refuses while hosting is on, so the host
# turns hosting off first; a third container, on the den's distro, restores
# the export, turns hosting on with dens den hosting on and serves it behind
# Caddy, with the first host's certificate authority. den.test then points
# at the server, the first host's Caddy stops, and the first host removes
# its copy, which it refuses to while nothing else answers as the den. The
# member must reconnect by themselves, the owner's install must reach the
# den at its address as its owner, with its history and DMs, and refuse the
# export, which would replace its account there, and the two must chat and
# call through the server, where everything after the move happens. All
# three install from unsigned fixture releases through install.sh, like the
# lifecycle harness; the guest steps are in scripts/test/den-guest.sh.
#
# Usage:
#   ./scripts/test-den-e2e.sh
#   ./scripts/test-den-e2e.sh --den debian-13 --client fedora-44
#   KEEP_FAILED=true ./scripts/test-den-e2e.sh   # keep containers after a failure
#
# Logs go to out/den-e2e-logs/<run>/.

set -euo pipefail
# incus init reads instance config from a non-terminal stdin.
exec </dev/null

cd "$(dirname "$0")/.."

DEN_DISTRO=debian-13
CLIENT_DISTRO=fedora-44
while [[ $# -gt 0 ]]; do
  case "$1" in
    --den) DEN_DISTRO=$2; shift 2 ;;
    --client) CLIENT_DISTRO=$2; shift 2 ;;
    *) printf "error: unknown argument '%s'\n" "$1" >&2; exit 1 ;;
  esac
done
case "${KEEP_FAILED:-false}" in
  true) KEEP_FAILED=true ;;
  false|"") KEEP_FAILED=false ;;
  *) echo "error: KEEP_FAILED must be true or false" >&2; exit 1 ;;
esac

# shellcheck source=test/incus.sh
source scripts/test/incus.sh
# shellcheck source=build/go.sh
source scripts/build/go.sh
for distro in "$DEN_DISTRO" "$CLIENT_DISTRO"; do
  distro_spec "$distro" >/dev/null || { echo "error: unknown distro '$distro'" >&2; exit 1; }
done
incus_setup

RUN_LOG_DIR="$PWD/out/den-e2e-logs/$(date -u +%Y%m%dT%H%M%SZ)-$$"
mkdir -p "$RUN_LOG_DIR"
HARNESS_DIR=$(mktemp -d)
DEN="dens-den-e2e-den-$$"
CLIENT="dens-den-e2e-client-$$"
SERVER="dens-den-e2e-server-$$"
passed=false

finish() {
  local status=$?
  trap - EXIT
  if ! $passed && $KEEP_FAILED; then
    echo ">> Kept $DEN, $CLIENT and $SERVER for inspection: incus exec <name> -- bash"
  else
    "${INCUS[@]}" delete --force "$DEN" "$CLIENT" "$SERVER" >/dev/null 2>&1 || :
  fi
  rm -rf "$HARNESS_DIR"
  if $passed; then
    printf '\nDen e2e (%s den, %s client): PASSED\nLogs: %s\n' "$DEN_DISTRO" "$CLIENT_DISTRO" "$RUN_LOG_DIR"
  else
    printf '\nDen e2e (%s den, %s client): FAILED\nLogs: %s\n' "$DEN_DISTRO" "$CLIENT_DISTRO" "$RUN_LOG_DIR"
    [[ "$status" -ne 0 ]] || status=1
  fi
  exit "$status"
}
trap finish EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

case "$(uname -m)" in
  x86_64|amd64) target=linux-amd64 ;;
  aarch64|arm64) target=linux-arm64 ;;
  *) echo "error: unsupported host architecture $(uname -m)" >&2; exit 1 ;;
esac

guest() {
  local name=$1
  shift
  timeout 600 "${INCUS[@]}" exec "$name" -- sh /root/den-guest.sh "$@"
}

# member runs a step on the member's first install.
member() {
  guest "$CLIENT" "$@"
}

# fresh runs a step as instance fresh on the member's machine: the member's
# new install, with its own keys and none of the first one's data.
fresh() {
  timeout 600 "${INCUS[@]}" exec "$CLIENT" --env INSTANCE=fresh --env PORT=18484 -- sh /root/den-guest.sh "$@"
}

# approve_sign_in NEW OLD DEN_ID PASSWORD [old-first]: sign one of the
# member's installs in with the password, approved from another, each a
# function that runs a step there. Each shows digits, which the harness
# types into the other, as the member would: first into the old install
# with old-first, which must still show its own digits once it approved.
approve_sign_in() {
  local new=$1 old=$2 den_id=$3 password=$4 order=${5:-} id request new_half old_half shown
  id=$($new sign-in https://den.test bob "$password")
  [[ -n "$id" ]] || { echo "error: the password alone signed the device in" >&2; return 1; }
  request=$($old request "$den_id")
  old_half=$($old answer "$den_id" "$request")
  new_half=$($new sign-in-half "$id")
  [[ "$new_half" != "$old_half" ]] || { echo "error: both devices show the same digits" >&2; return 1; }
  if [[ "$order" == old-first ]]; then
    $old approve "$den_id" "$request" "$new_half"
    shown=$($old approved-half "$den_id" "$request")
    [[ "$shown" == "$old_half" ]] || { echo "error: once it approved, the old install shows $shown" >&2; return 1; }
    $new check-sign-in "$id" "$shown"
  else
    $new check-sign-in "$id" "$old_half"
    $old approve "$den_id" "$request" "$new_half"
  fi
  $new wait-signed-in "$id"
  $old dismiss "$den_id" "$request"
}

run() {
  echo ">> Building the fixture release and the voice probe, and fetching Caddy ..."
  scripts/test/fixture-releases.sh "$HARNESS_DIR/release" "$target"
  # The voice probe is a test binary: Pion standing in for each side's
  # browser in a call.
  GOOS=linux GOARCH=${target#linux-} CGO_ENABLED=0 go test -c -o "$HARNESS_DIR/voice-probe" ./internal/platform/http/client
  local caddy
  caddy=$(./scripts/vendor.sh caddy | sed -n 's/^caddy=//p')

  local name distro
  for name in "$DEN" "$CLIENT" "$SERVER"; do
    distro=$CLIENT_DISTRO
    [[ "$name" != "$CLIENT" ]] && distro=$DEN_DISTRO
    launch_container "$distro" "$name"
    push_release "$name" "$HARNESS_DIR/release"
    "${INCUS[@]}" file push -q scripts/test/den-guest.sh "$name/root/den-guest.sh"
    "${INCUS[@]}" file push -q --mode 0755 "$HARNESS_DIR/voice-probe" "$name/root/voice-probe"
    guest "$name" prepare
  done

  echo ">> Hosting a den behind Caddy on $DEN_DISTRO"
  "${INCUS[@]}" file push -q --mode 0755 "$caddy" "$DEN/usr/local/bin/caddy"
  guest "$DEN" install
  guest "$DEN" pair
  guest "$DEN" hosting-on
  guest "$DEN" caddy 8485
  local den_ip
  den_ip=$("${INCUS[@]}" list "$DEN" --format csv -c 4 | awk '{print $1}')
  [[ -n "$den_ip" ]] || { echo "error: the den container has no IPv4 address" >&2; return 1; }
  guest "$DEN" hosts 127.0.0.1 den.test
  # Once the den moves, the first host reaches it at den.test too, as any
  # member's install does.
  guest "$DEN" trust /root/.local/share/caddy/pki/authorities/local/root.crt

  echo ">> Trusting the den's certificate authority on $CLIENT_DISTRO"
  "${INCUS[@]}" file pull -q "$DEN/root/.local/share/caddy/pki/authorities/local/root.crt" - > "$HARNESS_DIR/root.crt"
  "${INCUS[@]}" file push -q "$HARNESS_DIR/root.crt" "$CLIENT/root/den-ca.crt"
  guest "$CLIENT" trust /root/den-ca.crt
  guest "$CLIENT" hosts "$den_ip" den.test
  guest "$CLIENT" install
  guest "$CLIENT" pair

  echo ">> Creating the den and inviting a member"
  local den_id invite role since
  den_id=$(guest "$DEN" create-den https://den.test)
  [[ -n "$den_id" ]] || { echo "error: creating the den returned no ID" >&2; return 1; }
  guest "$DEN" wait-connected 0 >/dev/null
  invite=$(guest "$DEN" invite "$den_id")

  echo ">> Joining from $CLIENT_DISTRO through Caddy"
  role=$(guest "$CLIENT" join "$invite")
  [[ "$role" == member ]] || { echo "error: joined as $role" >&2; return 1; }
  since=$(guest "$CLIENT" wait-connected 0)
  # Each install said yes to linking with its first password, and writes
  # its row at the den once its identity is there.
  guest "$DEN" wait-link "$den_id" on
  guest "$CLIENT" wait-link "$den_id" on
  echo ">> Both installs linked their accounts at the den"

  echo ">> Chatting"
  local channel history reply
  channel=$(guest "$DEN" channel "$den_id" general)
  [[ "$(guest "$CLIENT" wait-channel "$den_id")" == "$channel" ]] || { echo "error: the member sees another channel" >&2; return 1; }
  guest "$CLIENT" send "$den_id" "$channel" "hello from the member" >/dev/null
  reply=$(guest "$DEN" send "$den_id" "$channel" "hello back, @bob")
  history=$(guest "$DEN" history "$den_id" "$channel")
  [[ "$history" == $'hello from the member\nhello back, @bob' ]] || { echo "error: the owner's history is: $history" >&2; return 1; }

  echo ">> The owner has the den keep messages 30 days"
  [[ "$(guest "$DEN" retention-preview "$den_id" 1)" == "0" ]] ||
    { echo "error: a period of a day would delete messages sent just now" >&2; return 1; }
  guest "$DEN" retention "$den_id" 30
  guest "$CLIENT" wait-retention "$den_id" 30
  echo ">> The member heard the den's retention period"

  # The owner sets a status, the member forwards her message, and names
  # the install, which the den lists it by, each read again after the
  # restart. A role-gated channel and shared and personal collections also
  # cross the restart.
  local forwarded label alice_id bob_id raiders raids shared_col personal_col
  alice_id=$(guest "$DEN" member-id "$den_id" alice)
  bob_id=$(guest "$DEN" member-id "$den_id" bob)
  guest "$DEN" set-status "$den_id" "out walking"
  forwarded=$(guest "$CLIENT" forward "$den_id" "$channel" "$reply" "$channel")
  guest "$CLIENT" device-name "Bob's laptop"
  label=$(guest "$CLIENT" wait-device-label "$den_id" "Bob's laptop (")
  echo ">> The member named their install, which the den lists as $label"

  raiders=$(guest "$DEN" create-role "$den_id" Raiders)
  raids=$(guest "$DEN" channel-gated "$den_id" raids "$raiders")
  guest "$DEN" send "$den_id" "$raids" "meet at eight" >/dev/null
  guest "$CLIENT" channel-hidden "$den_id" "$raids" raids
  guest "$DEN" set-member-roles "$den_id" "$bob_id" "$raiders"
  [[ "$(guest "$CLIENT" named-channel "$den_id" raids)" == "$raids" ]] ||
    { echo "error: the member didn't see the role-gated channel once granted the role" >&2; return 1; }
  [[ "$(guest "$CLIENT" history "$den_id" "$raids")" == "meet at eight" ]] ||
    { echo "error: the member's gated channel history reads: $(guest "$CLIENT" history "$den_id" "$raids")" >&2; return 1; }
  echo ">> The role-gated channel stayed hidden until the role was granted"

  shared_col=$(guest "$DEN" create-collection "$den_id" "$channel" Pins everyone)
  guest "$CLIENT" collection-add "$den_id" "$shared_col" "$reply"
  personal_col=$(guest "$CLIENT" create-collection "$den_id" - Saved)
  guest "$CLIENT" collection-add "$den_id" "$personal_col" "$reply"

  echo ">> Restarting the den's service"
  "${INCUS[@]}" exec "$DEN" -- systemctl restart dens@main
  since=$(guest "$CLIENT" wait-connected "$since")
  guest "$CLIENT" wait-link "$den_id" on
  echo ">> The member reconnected after the restart, linked still"
  guest "$DEN" wait-connected 0 >/dev/null
  guest "$DEN" send "$den_id" "$channel" "after the restart" >/dev/null
  history=$(guest "$CLIENT" history "$den_id" "$channel")
  [[ "$history" == $'hello from the member\nhello back, @bob\nhello back, @bob\nafter the restart' ]] ||
    { echo "error: the member's history after the restart is: $history" >&2; return 1; }
  echo ">> The member's history is complete after the restart"
  [[ "$(guest "$CLIENT" forwarded "$den_id" "$channel" "$forwarded")" == true && "$(guest "$CLIENT" forwarded "$den_id" "$channel" "$reply")" == false ]] ||
    { echo "error: after the restart the forward doesn't read as forwarded, or its original does" >&2; return 1; }
  [[ "$(guest "$CLIENT" forward-source "$den_id" "$channel" "$forwarded")" == "$den_id $channel $reply" && "$(guest "$CLIENT" forward-source "$den_id" "$channel" "$reply")" == none ]] ||
    { echo "error: after the restart the forward's source is: $(guest "$CLIENT" forward-source "$den_id" "$channel" "$forwarded")" >&2; return 1; }
  [[ "$(guest "$CLIENT" named-channel "$den_id" raids)" == "$raids" && "$(guest "$CLIENT" channel-roles "$den_id" "$raids")" == "$raiders" && "$(guest "$CLIENT" history "$den_id" "$raids")" == "meet at eight" ]] ||
    { echo "error: the role-gated channel didn't hold after the restart" >&2; return 1; }
  [[ "$(guest "$CLIENT" collection-info "$den_id" "$shared_col")" == "Pins 1" && "$(guest "$CLIENT" collection-items "$den_id" "$shared_col")" == "$reply hello back, @bob" ]] ||
    { echo "error: the shared collection didn't hold after the restart" >&2; return 1; }
  [[ "$(guest "$CLIENT" collection-info "$den_id" "$personal_col")" == "Saved 1" && "$(guest "$CLIENT" collection-items "$den_id" "$personal_col")" == "$reply hello back, @bob" ]] ||
    { echo "error: the personal collection didn't hold after the restart" >&2; return 1; }
  [[ "$(guest "$DEN" collection-info "$den_id" "$shared_col")" == "Pins 1" && "$(guest "$DEN" collection-info "$den_id" "$personal_col")" == none ]] ||
    { echo "error: the owner's view of collections after the restart is wrong" >&2; return 1; }
  [[ "$(guest "$CLIENT" status-of "$den_id" alice)" == "out walking" ]] ||
    { echo "error: after the restart the member reads the owner's status as: $(guest "$CLIENT" status-of "$den_id" alice)" >&2; return 1; }
  [[ "$(guest "$CLIENT" wait-device-label "$den_id" "Bob's laptop (")" == "$label" ]] || return 1
  echo ">> The forward link, gated channel, collections, status and install name read the same through Caddy after the restart"
  guest "$CLIENT" wait-retention "$den_id" 30
  guest "$DEN" retention "$den_id" 0
  guest "$CLIENT" wait-retention "$den_id" 0
  echo ">> The retention period outlived the restart, and turned off reached the member"

  local linked linked_text
  linked=$(guest "$CLIENT" send "$den_id" "$channel" "watch https://youtu.be/dQw4w9WgXcQ?si=Xa1B2c3D4e5F6g7H&t=42")
  linked_text=$(guest "$DEN" text-of "$den_id" "$channel" "$linked")
  [[ "$linked_text" == "watch https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42" ]] ||
    { echo "error: a YouTube share link reached the channel as: $linked_text" >&2; return 1; }
  echo ">> A YouTube share link reached the channel without its tracking, with its timestamp"

  echo ">> A call through the den's media ports"
  local lounge network
  lounge=$(guest "$DEN" channel "$den_id" Lounge voice)
  [[ "$(guest "$CLIENT" named-channel "$den_id" Lounge)" == "$lounge" ]] || { echo "error: the member sees another voice channel" >&2; return 1; }
  # The owner's install reaches its den on this machine's own addresses;
  # the member's, at the address den.test resolves to. Over TCP alone, as
  # on a network that blocks UDP, the member's side takes the fallback port.
  for network in udp tcp; do
    guest "$DEN" voice-probe "$den_id" "$lounge" "$bob_id" udp >"$RUN_LOG_DIR/call-owner-$network.log" 2>&1 &
    local owner=$!
    if ! guest "$CLIENT" voice-probe "$den_id" "$lounge" "$alice_id" "$network" >"$RUN_LOG_DIR/call-member-$network.log" 2>&1; then
      wait "$owner" || :
      cat "$RUN_LOG_DIR/call-member-$network.log" "$RUN_LOG_DIR/call-owner-$network.log" >&2
      return 1
    fi
    wait "$owner" || { cat "$RUN_LOG_DIR/call-owner-$network.log" >&2; return 1; }
    # Each probe got the call's keys with the other's, which their services
    # sealed to each other's identity and passed through the den.
    local side
    for side in member owner; do
      grep -q "the call's keys: this member's numbered" "$RUN_LOG_DIR/call-$side-$network.log" ||
        { echo "error: the call's keys didn't pass between the services" >&2; return 1; }
    done
    echo ">> The owner and the member heard each other, the member over $network, their services passing their keys for the sealed call"
  done

  # The member's install reaches the den through Caddy, so restarting Caddy
  # drops its connection; the call's media goes straight to the den's ports
  # and keeps going, and the member's page takes the call back.
  echo ">> A call rides out the den's proxy restarting"
  local member_probe
  guest "$DEN" voice-probe "$den_id" "$lounge" "$bob_id" udp "" 45 >"$RUN_LOG_DIR/ride-owner.log" 2>&1 &
  owner=$!
  guest "$CLIENT" voice-probe "$den_id" "$lounge" "$alice_id" udp ride >"$RUN_LOG_DIR/ride-member.log" 2>&1 &
  member_probe=$!
  if ! guest "$CLIENT" wait-ready; then
    wait "$member_probe" "$owner" || :
    cat "$RUN_LOG_DIR/ride-member.log" "$RUN_LOG_DIR/ride-owner.log" >&2
    return 1
  fi
  # Each install gives the call's length from the den's, the member's
  # through Caddy, on its own clock: a second apart at most.
  local owner_length member_length owner_after
  owner_length=$(guest "$DEN" call-length "$den_id" "$lounge")
  member_length=$(guest "$CLIENT" call-length "$den_id" "$lounge")
  owner_after=$(guest "$DEN" call-length "$den_id" "$lounge")
  if ((owner_length < 0 || member_length < 0 || member_length < owner_length - 1 || member_length > owner_after + 1)); then
    wait "$member_probe" "$owner" || :
    echo "error: the call's length is ${owner_length}-${owner_after} s on the owner's install, $member_length s on the member's" >&2
    return 1
  fi
  echo ">> Both installs gave the call's length, $member_length s, the member's through Caddy"
  "${INCUS[@]}" exec "$DEN" -- systemctl restart caddy-e2e
  if ! wait "$member_probe"; then
    wait "$owner" || :
    cat "$RUN_LOG_DIR/ride-member.log" "$RUN_LOG_DIR/ride-owner.log" >&2
    return 1
  fi
  wait "$owner" || { cat "$RUN_LOG_DIR/ride-owner.log" >&2; return 1; }
  echo ">> The member's call rode out Caddy restarting, its audio crossing throughout"

  # The member's service restarts, as on an update: its page's socket and
  # its connection to the den close together, the den holds the call, and
  # the page takes it back once the service is back.
  echo ">> A call rides out the member's service restarting"
  guest "$DEN" voice-probe "$den_id" "$lounge" "$bob_id" udp "" 45 >"$RUN_LOG_DIR/restart-owner.log" 2>&1 &
  owner=$!
  guest "$CLIENT" voice-probe "$den_id" "$lounge" "$alice_id" udp restart >"$RUN_LOG_DIR/restart-member.log" 2>&1 &
  member_probe=$!
  if ! guest "$CLIENT" wait-ready; then
    wait "$member_probe" "$owner" || :
    cat "$RUN_LOG_DIR/restart-member.log" "$RUN_LOG_DIR/restart-owner.log" >&2
    return 1
  fi
  "${INCUS[@]}" exec "$CLIENT" -- systemctl restart dens@main
  if ! wait "$member_probe"; then
    wait "$owner" || :
    cat "$RUN_LOG_DIR/restart-member.log" "$RUN_LOG_DIR/restart-owner.log" >&2
    return 1
  fi
  wait "$owner" || { cat "$RUN_LOG_DIR/restart-owner.log" >&2; return 1; }
  echo ">> The member's call rode out its service restarting, its audio crossing throughout"

  echo ">> Staff mute the member in the call, then disconnect them"
  guest "$DEN" voice-probe "$den_id" "$lounge" "$bob_id" udp silence >"$RUN_LOG_DIR/staff-owner.log" 2>&1 &
  owner=$!
  guest "$CLIENT" voice-probe "$den_id" "$lounge" "$alice_id" udp ended:disconnected_by_staff >"$RUN_LOG_DIR/staff-member.log" 2>&1 &
  member_probe=$!
  if ! guest "$DEN" wait-ready || ! guest "$CLIENT" wait-ready; then
    wait "$member_probe" "$owner" || :
    cat "$RUN_LOG_DIR/staff-member.log" "$RUN_LOG_DIR/staff-owner.log" >&2
    return 1
  fi
  guest "$DEN" voice-mute "$den_id" "$bob_id" true
  if ! wait "$owner"; then
    wait "$member_probe" || :
    cat "$RUN_LOG_DIR/staff-owner.log" "$RUN_LOG_DIR/staff-member.log" >&2
    return 1
  fi
  guest "$DEN" voice-mute "$den_id" "$bob_id" false
  guest "$DEN" disconnect "$den_id" "$bob_id"
  wait "$member_probe" || { cat "$RUN_LOG_DIR/staff-member.log" >&2; return 1; }
  echo ">> A staff mute silenced the member for the owner, and a staff disconnect ended the member's call"

  # The member shares their screen, with sound, and the owner watches it:
  # Pion's VP9 packets cross the den's media ports, and the den asks the
  # sharer for a keyframe as the owner's section opens.
  echo ">> The member shares their screen, and the owner watches it"
  guest "$CLIENT" voice-probe "$den_id" "$lounge" "$alice_id" udp share 15 >"$RUN_LOG_DIR/share-member.log" 2>&1 &
  member_probe=$!
  if ! guest "$DEN" voice-probe "$den_id" "$lounge" "$bob_id" udp "watch:$bob_id" >"$RUN_LOG_DIR/share-owner.log" 2>&1; then
    wait "$member_probe" || :
    cat "$RUN_LOG_DIR/share-owner.log" "$RUN_LOG_DIR/share-member.log" >&2
    return 1
  fi
  wait "$member_probe" || { cat "$RUN_LOG_DIR/share-member.log" >&2; return 1; }
  # Both probes said they were ready, which nothing waited for here.
  guest "$DEN" wait-ready
  guest "$CLIENT" wait-ready
  echo ">> The owner watched the member's share, its screen and its sound, and the sharer got a keyframe request"

  # Staff change the voice channel's bitrate mid-call, and both members'
  # next offers ask for it.
  echo ">> A voice channel's new bitrate reaches the call in progress"
  guest "$DEN" voice-probe "$den_id" "$lounge" "$bob_id" udp bitrate:48000 >"$RUN_LOG_DIR/bitrate-owner.log" 2>&1 &
  owner=$!
  guest "$CLIENT" voice-probe "$den_id" "$lounge" "$alice_id" udp bitrate:48000 >"$RUN_LOG_DIR/bitrate-member.log" 2>&1 &
  member_probe=$!
  if ! guest "$DEN" wait-ready || ! guest "$CLIENT" wait-ready; then
    wait "$member_probe" "$owner" || :
    cat "$RUN_LOG_DIR/bitrate-member.log" "$RUN_LOG_DIR/bitrate-owner.log" >&2
    return 1
  fi
  guest "$DEN" channel-bitrate "$den_id" "$lounge" 48000
  if ! wait "$owner"; then
    wait "$member_probe" || :
    cat "$RUN_LOG_DIR/bitrate-owner.log" "$RUN_LOG_DIR/bitrate-member.log" >&2
    return 1
  fi
  wait "$member_probe" || { cat "$RUN_LOG_DIR/bitrate-member.log" >&2; return 1; }
  echo ">> Both members' next offers asked for the channel's new bitrate"

  # Lounge keeps its longest call, which the calls above set, through a
  # restart of the den.
  echo ">> A voice channel's longest call holds after the den restarts"
  local record
  record=$(guest "$DEN" call-record "$den_id" "$lounge")
  ((record > 0)) || { echo "error: Lounge has no longest call after its calls" >&2; return 1; }
  "${INCUS[@]}" exec "$DEN" -- systemctl restart dens@main
  since=$(guest "$CLIENT" wait-connected "$since")
  guest "$DEN" wait-connected 0 >/dev/null
  [[ "$(guest "$DEN" call-record "$den_id" "$lounge")" == "$record" ]] ||
    { echo "error: Lounge's longest call, $record ms, is $(guest "$DEN" call-record "$den_id" "$lounge") ms after the restart" >&2; return 1; }
  echo ">> Lounge's longest call, $record ms, held after the den restarted"

  # Each of staff's acts so far wrote its line, which the restart keeps:
  # the invite, the channels, the retention set and turned off, the role
  # and member roles, the shared collection, the staff mute and its
  # lifting, the disconnect, and the bitrate.
  local log want
  log=$(guest "$DEN" audit "$den_id")
  want=$(printf '%s\n' "channel.updated $alice_id" "call.disconnected $alice_id $bob_id" "call.unmuted $alice_id $bob_id" \
    "call.muted $alice_id $bob_id" "channel.created $alice_id" "den.updated $alice_id" "collection.created $alice_id" \
    "member.roles $alice_id $bob_id" "channel.created $alice_id" "role.created $alice_id" "den.updated $alice_id" \
    "channel.created $alice_id" "invite.created $alice_id")
  [[ "$log" == "$want" ]] || { printf 'error: the audit log after the restart reads:\n%s\n' "$log" >&2; return 1; }
  echo ">> The audit log holds each of staff's acts after the restart"


  echo ">> A phone photo with GPS data, through Caddy"
  local upload file stripped size preview kind stored
  "${INCUS[@]}" file push -q scripts/test/gps-photo.jpg "$CLIENT/root/gps-photo.jpg"
  upload=$(guest "$CLIENT" upload "$den_id" /root/gps-photo.jpg IMG_0001.jpg)
  read -r file stripped size preview <<<"$upload"
  # Orientation 6 turns the 400x300 photo a quarter: it shows 300x400.
  [[ "$stripped $size $preview" == "true 300x400 preview" ]] || { echo "error: the upload came back as: $upload" >&2; return 1; }
  guest "$CLIENT" send-file "$den_id" "$channel" "$file" >/dev/null
  kind=$(guest "$DEN" fetch "$den_id" "$file" /root/photo.jpg)
  [[ "$kind" == image/jpeg ]] || { echo "error: the photo came as $kind" >&2; return 1; }
  [[ "$(guest "$DEN" jpeg /root/photo.jpg)" == "400x300 JFIF,orientation 6" ]] ||
    { echo "error: the photo arrived as: $(guest "$DEN" jpeg /root/photo.jpg)" >&2; return 1; }
  kind=$(guest "$DEN" fetch "$den_id" "$file" /root/preview.jpg thumb)
  [[ "$kind" == image/jpeg && "$(guest "$DEN" jpeg /root/preview.jpg)" == "300x400 nothing" ]] ||
    { echo "error: the preview is $kind $(guest "$DEN" jpeg /root/preview.jpg)" >&2; return 1; }
  stored=$(guest "$DEN" sealed)
  echo ">> The photo arrived stripped, upright and with a preview; the den holds ${stored} sealed files"

  echo ">> A phone video with GPS data, and an iPhone HEIC, through Caddy"
  local media type name duration converted
  for media in with-gps.mov rotated.heic; do
    "${INCUS[@]}" file push -q "internal/media/ffmpeg/testdata/$media" "$CLIENT/root/$media"
  done
  read -r file type size preview converted name duration <<<"$(guest "$CLIENT" upload-media "$den_id" /root/with-gps.mov IMG_0003.MOV)"
  # 568x320, turned a quarter, for four seconds.
  [[ "$type $size $preview $converted $name" == "video/mp4 320x568 preview as-is IMG_0003.MOV" && "$duration" -gt 3900 ]] ||
    { echo "error: the video came back as: $file $type $size $preview $converted $name $duration" >&2; return 1; }
  local video_file=$file video_message heic_file heic_message
  video_message=$(guest "$CLIENT" send-file "$den_id" "$channel" "$file")
  kind=$(guest "$DEN" fetch "$den_id" "$file" /root/video.mp4)
  [[ "$kind" == video/mp4 ]] || { echo "error: the video came as $kind" >&2; return 1; }
  guest "$DEN" clean /root/video.mp4
  guest "$DEN" range "$den_id" "$file" /root/video.mp4 200000 299999
  kind=$(guest "$DEN" fetch "$den_id" "$file" /root/video-preview.jpg thumb)
  [[ "$kind" == image/jpeg && "$(guest "$DEN" jpeg /root/video-preview.jpg)" == "320x568 nothing" ]] ||
    { echo "error: the video's preview is $kind $(guest "$DEN" jpeg /root/video-preview.jpg)" >&2; return 1; }
  read -r file type size preview converted name duration <<<"$(guest "$CLIENT" upload-media "$den_id" /root/rotated.heic IMG_0004.HEIC)"
  [[ "$type $size $preview $converted $name" == "image/jpeg 3024x4032 preview converted IMG_0004.jpg" ]] ||
    { echo "error: the HEIC came back as: $file $type $size $preview $converted $name" >&2; return 1; }
  heic_file=$file
  heic_message=$(guest "$CLIENT" send-file "$den_id" "$channel" "$file")
  kind=$(guest "$DEN" fetch "$den_id" "$file" /root/heic.jpg)
  [[ "$kind" == image/jpeg && "$(guest "$DEN" jpeg /root/heic.jpg)" == "3024x4032 ICC_PROFILE" ]] ||
    { echo "error: the HEIC arrived as $kind $(guest "$DEN" jpeg /root/heic.jpg)" >&2; return 1; }
  guest "$DEN" clean /root/heic.jpg
  echo ">> The video arrived stripped with its preview and plays from any byte; the HEIC arrived as an upright JPEG in its own colors"

  echo ">> A member at their limit swaps a file for a smaller one, and deletes another"
  local used largest swapped
  used=$(guest "$CLIENT" storage "$den_id")
  # The member's space is exactly what their files take.
  guest "$DEN" limits "$den_id" 1048576 "$used" 21474836480
  if guest "$CLIENT" upload "$den_id" /root/gps-photo.jpg extra.jpg >/dev/null 2>&1; then
    echo "error: an upload past the member's space went through" >&2
    return 1
  fi
  largest=$(guest "$CLIENT" largest "$den_id")
  [[ "$largest" == "$heic_file $heic_message" ]] || { echo "error: the member's largest file is listed as: $largest" >&2; return 1; }
  swapped=$(guest "$CLIENT" swap "$den_id" "$channel" "$heic_message" "$heic_file" /root/gps-photo.jpg smaller.jpg)
  [[ "$(guest "$DEN" attachments "$den_id" "$channel" "$heic_message")" == "$swapped" ]] ||
    { echo "error: the owner sees the swapped message with: $(guest "$DEN" attachments "$den_id" "$channel" "$heic_message")" >&2; return 1; }
  guest "$DEN" wait-gone "$den_id" "$heic_file"
  guest "$CLIENT" remove-file "$den_id" "$channel" "$video_message" "$video_file"
  [[ "$(guest "$DEN" attachments "$den_id" "$channel" "$video_message")" == gone ]] ||
    { echo "error: the video's message, left with nothing, stayed" >&2; return 1; }
  (( $(guest "$CLIENT" storage "$den_id") < used / 2 )) || { echo "error: the member's files still take $(guest "$CLIENT" storage "$den_id") bytes" >&2; return 1; }
  guest "$DEN" limits "$den_id" 26214400 2147483648 21474836480
  echo ">> The swap took the HEIC's place within the member's space, the delete took the video and its message, and the owner sees both"

  echo ">> Photos go as smaller copies, unless the member sends one full size"
  local versions sent full fits switched
  versions=$(guest "$CLIENT" upload-versions "$den_id" /root/rotated.heic IMG_0006.HEIC smaller)
  read -r file sent size full fits <<<"$versions"
  [[ "$sent $size $full $fits" == "smaller 1920x2560 3024x4032 fits" ]] || { echo "error: the photo went as: $versions" >&2; return 1; }
  guest "$CLIENT" send-file "$den_id" "$channel" "$file" >/dev/null
  kind=$(guest "$DEN" fetch "$den_id" "$file" /root/copy.jpg)
  [[ "$kind" == image/jpeg && "$(guest "$DEN" jpeg /root/copy.jpg)" == "1920x2560 ICC_PROFILE" ]] ||
    { echo "error: the copy arrived as $kind $(guest "$DEN" jpeg /root/copy.jpg)" >&2; return 1; }
  guest "$DEN" clean /root/copy.jpg
  versions=$(guest "$CLIENT" upload-versions "$den_id" /root/rotated.heic IMG_0007.HEIC smaller)
  read -r file sent size full fits <<<"$versions"
  switched=$(guest "$CLIENT" switch "$den_id" "$file" full)
  read -r switched sent size <<<"$switched"
  [[ "$switched" != "$file" && "$sent $size" == "full 3024x4032" ]] || { echo "error: the switch came back as: $switched $sent $size" >&2; return 1; }
  guest "$CLIENT" send-file "$den_id" "$channel" "$switched" >/dev/null
  kind=$(guest "$DEN" fetch "$den_id" "$switched" /root/full.jpg)
  [[ "$kind" == image/jpeg && "$(guest "$DEN" jpeg /root/full.jpg)" == "3024x4032 ICC_PROFILE" ]] ||
    { echo "error: the full size arrived as $kind $(guest "$DEN" jpeg /root/full.jpg)" >&2; return 1; }
  echo ">> The HEIC went as an upright copy at 1920x2560 in its own colors, and the one switched to full size went full size"

  echo ">> A phone video too large for the den goes as a smaller copy that fits"
  local codec bytes
  "${INCUS[@]}" file push -q internal/media/ffmpeg/testdata/grain-60fps.mp4 "$CLIENT/root/grain-60fps.mp4"
  guest "$DEN" limits "$den_id" 1048576 2147483648 21474836480
  guest "$CLIENT" wait-limit "$den_id" 1048576
  # 1.3 MB of 640x360 at 60 frames a second, sent full size by the setting.
  versions=$(guest "$CLIENT" upload-versions "$den_id" /root/grain-60fps.mp4 grain.mp4 full)
  read -r file sent size full fits <<<"$versions"
  [[ "$sent $size $full $fits" == "smaller 640x360 640x360 over" ]] || { echo "error: the video went as: $versions" >&2; return 1; }
  guest "$CLIENT" send-file "$den_id" "$channel" "$file" >/dev/null
  kind=$(guest "$DEN" fetch "$den_id" "$file" /root/grain-copy.mp4)
  read -r codec bytes <<<"$(guest "$DEN" mp4 /root/grain-copy.mp4)"
  [[ "$kind $codec" == "video/mp4 av01" && "$bytes" -le 1048576 ]] ||
    { echo "error: the copy arrived as $kind, $codec of $bytes bytes" >&2; return 1; }
  guest "$DEN" clean /root/grain-copy.mp4
  guest "$DEN" range "$den_id" "$file" /root/grain-copy.mp4 100000 199999
  kind=$(guest "$DEN" fetch "$den_id" "$file" /root/grain-preview.jpg thumb)
  [[ "$kind" == image/jpeg && "$(guest "$DEN" jpeg /root/grain-preview.jpg)" == "640x360 nothing" ]] ||
    { echo "error: the copy's preview is $kind $(guest "$DEN" jpeg /root/grain-preview.jpg)" >&2; return 1; }
  guest "$DEN" limits "$den_id" 26214400 2147483648 21474836480
  guest "$CLIENT" wait-limit "$den_id" 26214400
  echo ">> The video went as an AV1 copy of ${bytes} bytes within the 1 MiB limit, with its preview, and plays from any byte"

  echo ">> The member's cache keeps what they viewed across both restarts, and drops what went"
  local cached_photo cached_message cached_video cached_video_message cached started to_edit to_delete
  "${INCUS[@]}" file push -q scripts/test/gps-photo.jpg "$DEN/root/gps-photo.jpg"
  "${INCUS[@]}" file push -q internal/media/ffmpeg/testdata/with-gps.mov "$DEN/root/with-gps.mov"
  read -r cached_photo _ <<<"$(guest "$DEN" upload "$den_id" /root/gps-photo.jpg cached.jpg "$channel")"
  cached_message=$(guest "$DEN" send-file "$den_id" "$channel" "$cached_photo")
  read -r cached_video _ <<<"$(guest "$DEN" upload-media "$den_id" /root/with-gps.mov cached.mov "$channel")"
  cached_video_message=$(guest "$DEN" send-file "$den_id" "$channel" "$cached_video")
  to_edit=$(guest "$DEN" send "$den_id" "$channel" "to be edited")
  to_delete=$(guest "$DEN" send "$den_id" "$channel" "to be deleted")
  # The member's page loads the channel, and shows its photo and video.
  guest "$CLIENT" history "$den_id" "$channel" >/dev/null
  guest "$CLIENT" fetch "$den_id" "$cached_photo" /root/cached-photo.jpg "$channel" "$cached_message" >/dev/null
  guest "$CLIENT" fetch "$den_id" "$cached_photo" /root/cached-preview.jpg thumb "$channel" "$cached_message" >/dev/null
  guest "$CLIENT" fetch "$den_id" "$cached_video" /root/cached-video.mp4 "$channel" "$cached_video_message" >/dev/null
  cached=$(guest "$CLIENT" cache)
  (( cached > 0 )) || { echo "error: the member's cache holds nothing" >&2; return 1; }
  # The member's service stops, the owner deletes the photo, and the den
  # restarts, so nothing remains of the delete but the den's changes.
  "${INCUS[@]}" exec "$CLIENT" -- systemctl stop dens@main
  guest "$DEN" delete "$den_id" "$cached_message"
  guest "$DEN" edit "$den_id" "$channel" "$to_edit" "edited while away"
  guest "$DEN" delete "$den_id" "$to_delete"
  "${INCUS[@]}" exec "$DEN" -- systemctl restart dens@main
  "${INCUS[@]}" exec "$CLIENT" -- systemctl start dens@main
  guest "$CLIENT" wait-connected 0 >/dev/null
  guest "$CLIENT" wait-gone "$den_id" "$cached_photo" "$channel" "$cached_message"
  # The edit and the delete reached the member's history.
  for _ in $(seq 20); do
    history=$(guest "$CLIENT" history "$den_id" "$channel")
    [[ "$history" == *"edited while away"* && "$history" != *"to be deleted"* ]] && break
    sleep 0.5
  done
  [[ "$history" == *"edited while away"* && "$history" != *"to be deleted"* ]] ||
    { echo "error: the member's history after the day away: $history" >&2; return 1; }
  # With the den stopped, the video plays from the member's cache, and the
  # channel reads from it.
  "${INCUS[@]}" exec "$DEN" -- systemctl stop dens@main
  history=$(guest "$CLIENT" history "$den_id" "$channel")
  [[ "$history" == *"edited while away"* && "$history" != *"to be deleted"* ]] ||
    { echo "error: the member's history with the den stopped: $history" >&2; return 1; }
  guest "$CLIENT" fetch "$den_id" "$cached_video" /root/cached-video-again.mp4 "$channel" "$cached_video_message" >/dev/null
  "${INCUS[@]}" exec "$CLIENT" -- cmp -s /root/cached-video.mp4 /root/cached-video-again.mp4 ||
    { echo "error: the cached video came back changed" >&2; return 1; }
  guest "$CLIENT" range "$den_id" "$cached_video" /root/cached-video.mp4 100000 199999 "$channel" "$cached_video_message"
  started=$(date +%s%3N)
  "${INCUS[@]}" exec "$DEN" -- systemctl start dens@main
  guest "$CLIENT" wait-connected "$started" >/dev/null
  echo ">> The deleted photo left the member's cache as they came back, an edit and a delete reached their history, and the video and the channel read from the cache with the den stopped"

  echo ">> A private DM, written at once, and the members' codes compared"
  local alice bob dm owner_code member_code refusal owner_send member_send sent
  bob=$(guest "$DEN" member-id "$den_id" bob)
  alice=$(member member-id "$den_id" alice)
  dm=$(guest "$DEN" dm "$den_id" "$bob")
  [[ "$(member wait-dm "$den_id")" == "$dm" ]] || { echo "error: the DM didn't reach the member" >&2; return 1; }
  guest "$DEN" wait-identity "$den_id" "$bob"
  member wait-identity "$den_id" "$alice"
  # Both write at the same moment, neither typing a digit: each Dens makes
  # the DM a key as it sends, and the slower takes the den's.
  guest "$DEN" send "$den_id" "$dm" "a private word" >/dev/null &
  owner_send=$!
  member send "$den_id" "$dm" "a word back" >/dev/null &
  member_send=$!
  wait "$owner_send" || { echo "error: the owner's DM wasn't sent" >&2; return 1; }
  wait "$member_send" || { echo "error: the member's DM wasn't sent" >&2; return 1; }
  history=$(member history "$den_id" "$dm")
  [[ "$history" == *"a private word"* && "$history" == *"a word back"* ]] || { echo "error: the member's DM reads: $history" >&2; return 1; }
  history=$(guest "$DEN" history "$den_id" "$dm")
  [[ "$history" == *"a private word"* && "$history" == *"a word back"* ]] || { echo "error: the owner's DM reads: $history" >&2; return 1; }
  # Each types the code the other reads out.
  owner_code=$(guest "$DEN" own-code "$den_id" "$bob")
  member_code=$(member own-code "$den_id" "$alice")
  [[ "$owner_code" != "$member_code" ]] || { echo "error: both members have the same code" >&2; return 1; }
  refusal=$(guest "$DEN" compare-refused "$den_id" "$bob" "0000 0000 0000 0000 0000")
  [[ "$refusal" == *"don't match"* ]] || { echo "error: the wrong digits: $refusal" >&2; return 1; }
  guest "$DEN" compare "$den_id" "$bob" "$member_code"
  member compare "$den_id" "$alice" "$owner_code"
  # The den can't read a DM, so the sender's Dens takes the tracking out.
  linked=$(guest "$DEN" send "$den_id" "$dm" "watch https://youtu.be/dQw4w9WgXcQ?si=Xa1B2c3D4e5F6g7H&t=42")
  linked_text=$(member text-of "$den_id" "$dm" "$linked")
  [[ "$linked_text" == "watch https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42" ]] ||
    { echo "error: a YouTube share link reached the DM as: $linked_text" >&2; return 1; }
  # The den can't read a DM either to edit it, tick it, forward it or
  # quote it, so each is the member's own Dens's, and held to the message
  # its page was shown: it gives the message's token back.
  local todo left answer quoted carried unheld
  todo=$(guest "$DEN" send "$den_id" "$dm" '[ ] item 0\n[ ] item 1')
  left=$(guest "$DEN" dm-tick "$den_id" "$dm" "$todo" 1)
  [[ "$left" == "[ ] item 0|[x] item 1" ]] || { echo "error: the owner's tick in the DM left: $left" >&2; return 1; }
  left=$(guest "$DEN" dm-edit "$den_id" "$dm" "$todo" '[x] item 0\n[x] item 1\n[ ] item 2')
  [[ "$left" == "[x] item 0|[x] item 1|[ ] item 2" ]] || { echo "error: the owner's edit in the DM left: $left" >&2; return 1; }
  # The member's page reads from its cache, which the den's events fill.
  for _ in $(seq 1 40); do
    left=$(member text-of "$den_id" "$dm" "$todo" 2>/dev/null) || left=""
    [[ "$left" == "[x] item 0|[x] item 1|[ ] item 2" ]] && break
    sleep 0.25
  done
  [[ "$left" == "[x] item 0|[x] item 1|[ ] item 2" ]] || { echo "error: the member reads the owner's list as: $left" >&2; return 1; }
  answer=$(member dm-reply "$den_id" "$dm" "$todo" "on it")
  quoted=$(guest "$DEN" reply-of "$den_id" "$dm" "$answer")
  [[ "$quoted" == "[x] item 0"*" sealed" ]] || { echo "error: the member's reply reached the owner quoting: $quoted" >&2; return 1; }
  carried=$(member dm-forward "$den_id" "$dm" "$todo" "$dm")
  [[ "$(member forwarded "$den_id" "$dm" "$carried")" == true && "$(member text-of "$den_id" "$dm" "$carried")" == "[x] item 0|[x] item 1|[ ] item 2" ]] ||
    { echo "error: the member's forward of the list reads: $(member text-of "$den_id" "$dm" "$carried")" >&2; return 1; }
  unheld=$(guest "$DEN" refused PATCH "/api/dens/$den_id/messages/$todo?channel=$dm" '{"revision":3,"text":"unheld"}')
  [[ "$unheld" == "Reload the page, then try that again."* ]] || { echo "error: an edit in the DM with no token: $unheld" >&2; return 1; }
  unheld=$(guest "$DEN" refused PATCH "/api/dens/$den_id/messages/$todo?channel=$dm" \
    "{\"revision\":3,\"text\":\"unheld\",\"shown\":\"$(guest "$DEN" shown "$den_id" "$dm" "$linked")\"}")
  [[ "$unheld" == "That isn't the message shown here anymore."* ]] || { echo "error: an edit with another message's token: $unheld" >&2; return 1; }
  [[ "$(guest "$DEN" text-of "$den_id" "$dm" "$todo")" == "[x] item 0|[x] item 1|[ ] item 2" ]] ||
    { echo "error: a refused edit changed the list" >&2; return 1; }
  echo ">> In the DM, a tick, an edit, a reply and a forward each gave back the token of the message shown, and an edit with none, or with another message's, was refused"
  upload=$(member upload "$den_id" /root/gps-photo.jpg IMG_0002.jpg "$dm")
  read -r file stripped size preview <<<"$upload"
  [[ "$stripped $size $preview" == "true 300x400 preview" ]] || { echo "error: the DM photo came back as: $upload" >&2; return 1; }
  sent=$(member send-file "$den_id" "$dm" "$file")
  guest "$DEN" history "$den_id" "$dm" >/dev/null
  kind=$(guest "$DEN" fetch "$den_id" "$file" /root/dm-photo.jpg "$dm" "$sent")
  [[ "$kind" == image/jpeg && "$(guest "$DEN" jpeg /root/dm-photo.jpg)" == "400x300 JFIF,orientation 6" ]] ||
    { echo "error: the DM photo arrived as $kind $(guest "$DEN" jpeg /root/dm-photo.jpg)" >&2; return 1; }
  kind=$(guest "$DEN" fetch "$den_id" "$file" /root/dm-preview.jpg thumb "$dm" "$sent")
  [[ "$kind" == image/jpeg ]] || { echo "error: the DM photo's preview came as $kind" >&2; return 1; }
  versions=$(member upload-versions "$den_id" /root/rotated.heic IMG_0008.HEIC smaller "$dm")
  read -r file sent size full fits <<<"$versions"
  [[ "$sent $size $full" == "smaller 1920x2560 3024x4032" ]] || { echo "error: the DM photo went as: $versions" >&2; return 1; }
  sent=$(member send-file "$den_id" "$dm" "$file")
  guest "$DEN" history "$den_id" "$dm" >/dev/null
  kind=$(guest "$DEN" fetch "$den_id" "$file" /root/dm-copy.jpg "$dm" "$sent")
  [[ "$kind" == image/jpeg && "$(guest "$DEN" jpeg /root/dm-copy.jpg)" == "1920x2560 ICC_PROFILE" ]] ||
    { echo "error: the DM photo's copy arrived as $kind $(guest "$DEN" jpeg /root/dm-copy.jpg)" >&2; return 1; }
  read -r file type size preview converted name duration <<<"$(member upload-media "$den_id" /root/with-gps.mov IMG_0005.MOV "$dm")"
  [[ "$type $size $preview" == "video/mp4 320x568 preview" && "$duration" -gt 3900 ]] ||
    { echo "error: the DM video came back as: $file $type $size $preview $duration" >&2; return 1; }
  sent=$(member send-file "$den_id" "$dm" "$file")
  # The owner's service learns the video's key from the message, which
  # the page reads before it asks for the file under it.
  guest "$DEN" history "$den_id" "$dm" >/dev/null
  kind=$(guest "$DEN" fetch "$den_id" "$file" /root/dm-video.mp4 "$dm" "$sent")
  [[ "$kind" == video/mp4 ]] || { echo "error: the DM video came as $kind" >&2; return 1; }
  guest "$DEN" clean /root/dm-video.mp4
  guest "$DEN" range "$den_id" "$file" /root/dm-video.mp4 200000 299999 "$dm" "$sent"
  versions=$(member upload-versions "$den_id" /root/with-gps.mov IMG_0009.MOV smaller "$dm")
  read -r file sent size full fits <<<"$versions"
  [[ "$sent $size $full $fits" == "smaller 320x568 320x568 fits" ]] || { echo "error: the DM video went as: $versions" >&2; return 1; }
  sent=$(member send-file "$den_id" "$dm" "$file")
  guest "$DEN" history "$den_id" "$dm" >/dev/null
  kind=$(guest "$DEN" fetch "$den_id" "$file" /root/dm-video-copy.mp4 "$dm" "$sent")
  read -r codec bytes <<<"$(guest "$DEN" mp4 /root/dm-video-copy.mp4)"
  [[ "$kind $codec" == "video/mp4 av01" ]] || { echo "error: the DM video's copy arrived as $kind $codec" >&2; return 1; }
  guest "$DEN" clean /root/dm-video-copy.mp4
  kind=$(guest "$DEN" fetch "$den_id" "$file" /root/dm-video-copy.jpg thumb "$dm" "$sent")
  [[ "$kind" == image/jpeg ]] || { echo "error: the DM video's copy has a preview of $kind" >&2; return 1; }
  guest "$DEN" dm-sealed "a private word"
  stored=$(guest "$DEN" sealed)
  echo ">> The DM opened at once, written by both at the same moment, and the members compared codes; its text, a link without its tracking, a photo, a photo's and a video's smaller copies and a video reached the other side, and the den holds ${stored} sealed files"

  echo ">> The member's notes, through Caddy"
  local notes
  notes=$(member notes "$den_id")
  [[ "$(member notes "$den_id")" == "$notes" ]] || { echo "error: the member's notes opened as another channel the second time" >&2; return 1; }
  member send "$den_id" "$notes" "a note to self" >/dev/null
  history=$(member history "$den_id" "$notes")
  [[ "$history" == "a note to self" ]] || { echo "error: the member's notes read: $history" >&2; return 1; }
  history=$(guest "$DEN" history "$den_id" "$notes" 2>&1 || :)
  [[ "$history" != *"a note to self"* ]] || { echo "error: the owner read the member's notes" >&2; return 1; }
  guest "$DEN" dm-sealed "a note to self"
  echo ">> The member's notes opened, the den making them once, and took a note the member reads back, which the owner can't and the den's database holds sealed"

  echo ">> An event's start, through Caddy"
  local event
  # Production builds log at warn: each install logs at info for it, which
  # says what reached its service.
  member log-level info
  guest "$DEN" log-level info
  event=$(guest "$DEN" event "$den_id" "Game night" "$lounge" 20)
  guest "$CLIENT" wait-event "$den_id" "$event" coming
  [[ "$(member interested "$den_id" "$event")" == 1 ]] || { echo "error: the member's mark wasn't counted" >&2; return 1; }
  guest "$CLIENT" wait-event "$den_id" "$event" "coming mine"
  # The den tells the interested member alone that it started, and the
  # owner, who isn't, that it's live.
  guest "$CLIENT" wait-event "$den_id" "$event" "live mine"
  member started "$event"
  guest "$DEN" wait-event "$den_id" "$event" live
  ! guest "$DEN" started "$event" 6 2>/dev/null || { echo "error: the owner's service, not interested, heard the event start" >&2; return 1; }
  guest "$DEN" end-event "$den_id" "$event"
  guest "$CLIENT" wait-event "$den_id" "$event" gone
  member log-level warn
  guest "$DEN" log-level warn
  echo ">> An event the member marked Interested started, which the den told their service alone, and End now took it off"

  echo ">> Two members tick one checklist at the same moment"
  local list owner_ticks member_ticks text
  list=$(guest "$DEN" send-shared "$den_id" "$channel" "$bob" '[ ] item 0\n[ ] item 1\n[ ] item 2\n[ ] item 3\n[ ] item 4\n[ ] item 5')
  guest "$DEN" ticks "$den_id" "$list" 0 2 4 &
  owner_ticks=$!
  guest "$CLIENT" ticks "$den_id" "$list" 1 3 5 &
  member_ticks=$!
  wait "$owner_ticks" || { echo "error: the owner's ticks failed" >&2; return 1; }
  wait "$member_ticks" || { echo "error: the member's ticks failed" >&2; return 1; }
  # The member's page reads from its cache, which the den's events fill,
  # and the last tick's can still be on its way.
  for _ in $(seq 1 40); do
    text=$(guest "$CLIENT" text-of "$den_id" "$channel" "$list")
    [[ "$text" == "[x] item 0|[x] item 1|[x] item 2|[x] item 3|[x] item 4|[x] item 5" ]] && break
    sleep 0.25
  done
  [[ "$text" == "[x] item 0|[x] item 1|[x] item 2|[x] item 3|[x] item 4|[x] item 5" ]] ||
    { echo "error: the checklist reads: $text" >&2; return 1; }
  echo ">> Every tick from both members stayed"

  echo ">> Mark all as read, through Caddy"
  guest "$DEN" send "$den_id" "$channel" "one to read" >/dev/null
  guest "$DEN" send "$den_id" "$dm" "and one more" >/dev/null
  member wait-unread "$den_id" "$channel" "$dm"
  member read-all "$den_id"
  echo ">> The channel and the DM waiting unread read as read at one request"

  echo ">> Moving the den to a server on $DEN_DISTRO"
  local before refusal said server_ip moved_at
  before=$(guest "$CLIENT" history "$den_id" "$channel")
  refusal=$(guest "$DEN" export-refused)
  [[ "$refusal" == *"hosting is on"* ]] || { echo "error: exporting with hosting on: $refusal" >&2; return 1; }
  guest "$DEN" hosting-off-cli
  guest "$DEN" export /root/den.backup
  refusal=$(guest "$DEN" remove-refused)
  [[ "$refusal" == *"doesn't answer at https://den.test"* ]] ||
    { echo "error: removing the den while nothing else serves it: $refusal" >&2; return 1; }
  echo ">> The export refused while hosting was on, and the first host keeps its copy while nothing else answers as the den"
  "${INCUS[@]}" file pull -q "$DEN/root/den.backup" "$HARNESS_DIR/den.backup"
  "${INCUS[@]}" file push -q "$HARNESS_DIR/den.backup" "$SERVER/root/den.backup"
  "${INCUS[@]}" file push -q --mode 0755 "$caddy" "$SERVER/usr/local/bin/caddy"
  guest "$SERVER" install
  said=$(guest "$SERVER" restore /root/den.backup)
  [[ "$said" == *"The export of the den E2E Den"* && "$said" == *"dens den hosting on"* ]] ||
    { echo "error: restoring the export said: $said" >&2; return 1; }
  said=$(guest "$SERVER" hosting-on-cli)
  [[ "$said" == *"E2E Den serves at https://den.test"* && "$said" == *"127.0.0.1:8485"* ]] ||
    { echo "error: hosting on the server said: $said" >&2; return 1; }
  # The server's Caddy issues den.test's certificate from the first host's
  # authority, which the members trust already.
  "${INCUS[@]}" exec "$DEN" -- tar -C /root/.local/share/caddy/pki/authorities -cf - local > "$HARNESS_DIR/ca.tar"
  "${INCUS[@]}" exec "$SERVER" -- mkdir -p /root/.local/share/caddy/pki/authorities
  "${INCUS[@]}" exec "$SERVER" -- tar -C /root/.local/share/caddy/pki/authorities -xf - < "$HARNESS_DIR/ca.tar"
  guest "$SERVER" caddy 8485
  guest "$SERVER" pair-only
  [[ "$(guest "$SERVER" holds)" == "0 true" ]] ||
    { echo "error: the server's dens and owner: $(guest "$SERVER" holds)" >&2; return 1; }
  server_ip=$("${INCUS[@]}" list "$SERVER" --format csv -c 4 | awk '{print $1}')
  [[ -n "$server_ip" ]] || { echo "error: the server container has no IPv4 address" >&2; return 1; }
  moved_at=$(date +%s%3N)
  guest "$CLIENT" rehost "$server_ip" den.test
  guest "$DEN" rehost "$server_ip" den.test
  "${INCUS[@]}" exec "$DEN" -- systemctl stop caddy-e2e
  guest "$CLIENT" wait-connected "$moved_at" >/dev/null
  history=$(guest "$CLIENT" history "$den_id" "$channel")
  [[ "$history" == "$before" ]] || { echo "error: the member's history on the server: $history" >&2; return 1; }
  echo ">> The server hosts the den from the command line, holding no account and offering nothing to set up, and the member reconnected by themselves, with its history"
  said=$(guest "$DEN" remove-den)
  [[ "$said" == *"Removed E2E Den from this computer"* ]] || { echo "error: removing the first host's copy said: $said" >&2; return 1; }
  [[ "$(guest "$DEN" wait-moved)" == owner ]] || { echo "error: the first host isn't the owner at the den's address" >&2; return 1; }
  [[ "$(guest "$DEN" sealed)" == 0 ]] || { echo "error: the first host keeps the den's files" >&2; return 1; }
  history=$(guest "$DEN" history "$den_id" "$channel")
  [[ "$history" == "$before" ]] || { echo "error: the owner's history at the den's address: $history" >&2; return 1; }
  history=$(guest "$DEN" history "$den_id" "$dm")
  [[ "$history" == *"a private word"* ]] || { echo "error: the owner's DM at the den's address: $history" >&2; return 1; }
  echo ">> The first host removed its copy, and reaches the den at its address as its owner, with its history and DMs"
  refusal=$(guest "$DEN" restore-refused /root/den.backup)
  [[ "$refusal" == *"has an account in 1 den; restoring a den's export replaces all"* ]] ||
    { echo "error: restoring the export over the first host's Dens: $refusal" >&2; return 1; }
  echo ">> The first host, which has the owner's account there, refuses the den's export, and its service reads on"
  guest "$DEN" send "$den_id" "$channel" "after the move" >/dev/null
  for _ in $(seq 20); do
    history=$(guest "$CLIENT" history "$den_id" "$channel")
    [[ "$history" == *"after the move" ]] && break
    sleep 0.5
  done
  [[ "$history" == *"after the move" ]] || { echo "error: the member's history after the move: $history" >&2; return 1; }
  guest "$DEN" voice-probe "$den_id" "$lounge" "$bob_id" udp >"$RUN_LOG_DIR/call-owner-moved.log" 2>&1 &
  owner=$!
  if ! guest "$CLIENT" voice-probe "$den_id" "$lounge" "$alice_id" udp >"$RUN_LOG_DIR/call-member-moved.log" 2>&1; then
    wait "$owner" || :
    cat "$RUN_LOG_DIR/call-member-moved.log" "$RUN_LOG_DIR/call-owner-moved.log" >&2
    return 1
  fi
  wait "$owner" || { cat "$RUN_LOG_DIR/call-owner-moved.log" >&2; return 1; }
  echo ">> The owner and the member chat and call through the server"

  echo ">> Recovering the member's account on a fresh install"
  local code left signed_out fingerprint key started took reason refusal
  code=$(guest "$CLIENT" code 0)
  guest "$CLIENT" install --instance fresh --client-port 18484
  fresh pair
  started=$(date +%s%3N)
  # By address, as someone with no invite would, and in the wrong case.
  read -r left signed_out fingerprint <<<"$(fresh recover https://den.test Bob "$code" "new bob password")"
  [[ "$left $signed_out" == "9 1" ]] ||
    { echo "error: recovering left $left codes and signed out $signed_out devices" >&2; return 1; }
  [[ "$fingerprint" == "$(guest "$DEN" fingerprint)" ]] ||
    { echo "error: the fresh install found den $fingerprint, not the owner's" >&2; return 1; }
  reason=$(guest "$CLIENT" wait-out revoked)
  took=$(( $(date +%s%3N) - started ))
  [[ "$reason" == "Your den password was changed on another device"* ]] ||
    { echo "error: the first install was told: $reason" >&2; return 1; }
  # The limit covers container execs; the den closes the socket itself
  # within milliseconds.
  (( took < 5000 )) || { echo "error: the new password took ${took} ms to sign the first install out" >&2; return 1; }
  fresh wait-connected 0 >/dev/null
  echo ">> The fresh install signed in with a recovery code, shows the owner's den ID, and signed the first install out within ${took} ms"
  local seal
  [[ "$(fresh has-seal)" == false ]] || { echo "error: a recovery code brought a DM seal" >&2; return 1; }
  # The den's row is on, and its copy of the link key opens with the seal
  # alone.
  fresh wait-link "$den_id" key
  history=$(fresh history "$den_id" "$dm")
  [[ "$history" != *"a private word"* ]] || { echo "error: the fresh install read the DM without the seal" >&2; return 1; }
  seal=$(member seal)
  [[ -n "$seal" ]] || { echo "error: joining showed no new DM seal" >&2; return 1; }
  history=$(fresh history "$den_id" "$notes")
  [[ "$history" != *"a note to self"* ]] || { echo "error: the fresh install read the notes without the seal" >&2; return 1; }
  fresh type-seal "$den_id" "$seal"
  fresh wait-link "$den_id" on
  history=$(fresh history "$den_id" "$dm")
  [[ "$history" == *"a private word"* ]] || { echo "error: with the seal typed, the DM reads: $history" >&2; return 1; }
  # The notes' key comes from the seal, so the fresh install reads what the
  # first wrote, through the server the den moved to.
  history=$(fresh history "$den_id" "$notes")
  [[ "$history" == "a note to self" ]] || { echo "error: with the seal typed, the notes read: $history" >&2; return 1; }
  echo ">> The fresh install reads the DM and the member's notes once the member typed their seal"
  refusal=$(member sign-in-refused https://den.test bob "bob password")
  [[ "$refusal" == *"don't match"* ]] || { echo "error: signing in with the old password: $refusal" >&2; return 1; }
  approve_sign_in member fresh "$den_id" "new bob password"
  member wait-connected 0 >/dev/null
  member wait-link "$den_id" on
  history=$(member history "$den_id" "$dm")
  [[ "$history" == *"a private word"* ]] || { echo "error: the approved install's DM reads: $history" >&2; return 1; }
  echo ">> The old password is gone; the new one signs the first install in again once the fresh one approves it, and hands it the seal"

  echo ">> Signing the first install out from the fresh one"
  key=$(fresh other-device "$den_id")
  started=$(date +%s%3N)
  fresh revoke "$den_id" "$key"
  reason=$(guest "$CLIENT" wait-out revoked)
  took=$(( $(date +%s%3N) - started ))
  [[ "$reason" == "This device was signed out of this den. Sign in again with your den password." ]] ||
    { echo "error: the first install was told: $reason" >&2; return 1; }
  (( took < 5000 )) || { echo "error: signing out took ${took} ms to reach the first install" >&2; return 1; }
  approve_sign_in member fresh "$den_id" "new bob password" old-first
  member wait-connected 0 >/dev/null
  echo ">> The first install was signed out within ${took} ms, and signed in again with the fresh one's approval, typed there first"

  echo ">> Keybind relay between the member's two installs"
  member relay-keys
  fresh relay-keys
  local helper_probe
  fresh helper-probe >"$RUN_LOG_DIR/relay-helper.log" 2>&1 &
  helper_probe=$!
  if ! member relay-probe "$den_id" "$lounge" >"$RUN_LOG_DIR/relay-probe.log" 2>&1; then
    kill "$helper_probe" 2>/dev/null || :
    wait "$helper_probe" || :
    cat "$RUN_LOG_DIR/relay-probe.log" "$RUN_LOG_DIR/relay-helper.log" >&2
    return 1
  fi
  wait "$helper_probe" || { cat "$RUN_LOG_DIR/relay-helper.log" >&2; return 1; }
  echo ">> The fresh install's hello and the first's answer passed through Caddy, the two linked, and push to talk held on the fresh one reached the call on the first"

  echo ">> Banning the member"
  guest "$CLIENT" status
  echo
  started=$(date +%s%3N)
  guest "$DEN" ban "$den_id" "$bob"
  reason=$(guest "$CLIENT" wait-out removed)
  took=$(( $(date +%s%3N) - started ))
  [[ "$reason" == "You were banned from this den." ]] || { echo "error: the member was told: $reason" >&2; return 1; }
  (( took < 5000 )) || { echo "error: the ban took ${took} ms to reach the member" >&2; return 1; }
  reason=$(fresh wait-out removed)
  [[ "$reason" == "You were banned from this den." ]] || { echo "error: the fresh install was told: $reason" >&2; return 1; }
  echo ">> The ban closed the member's connections within ${took} ms"
  cached=$(guest "$CLIENT" cache)
  [[ "$cached" == 0 ]] || { echo "error: the banned member's cache still holds $cached bytes" >&2; return 1; }
  echo ">> The ban emptied the member's cache of the den"
  invite=$(guest "$DEN" invite "$den_id")
  refusal=$(guest "$CLIENT" join-refused "$invite")
  [[ "$refusal" == *banned* ]] || { echo "error: rejoining after the ban: $refusal" >&2; return 1; }
  echo ">> The banned member can't come back as bob"

  # The den's machine, the server now, has the last word on who owns it.
  echo ">> The den's machine hands the den on with an owner invite"
  invite=$(guest "$SERVER" owner-invite)
  role=$(guest "$CLIENT" join "$invite" carol Carol)
  [[ "$role" == owner ]] || { echo "error: the owner invite joined carol as $role" >&2; return 1; }
  guest "$DEN" wait-role moderator
  echo ">> Whoever redeemed the owner invite owns the den, and the owner before them is a moderator"
  echo
  "${INCUS[@]}" exec "$SERVER" -- journalctl -u dens@main -b --no-pager -o cat | tail -n 20
}

run 2>&1 | tee "$RUN_LOG_DIR/den-e2e.log"
[[ "${PIPESTATUS[0]}" -eq 0 ]] && passed=true

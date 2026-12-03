#!/usr/bin/env bash
# The messages check's dens. Alice's install hosts hers: general, where bob
# and alice have written, a link of alice's among it, a message of bob's
# deleted since, alice's photo, and bob's links to messages, one at an
# address the den left and one to a den bob hasn't joined at the den's
# address; random, with a message of alice's and a spoiler of hers over a
# link, a mention, a channel's chip and an event's; staff, a staff-only
# channel bob can't see, with another; and a DM between bob and alice.
# Carol's install hosts Second Den, which bob joins too, with a link in
# its lobby to a message in alice's.
# shellcheck source=scripts/test/browser/lib.sh
source "$(dirname "$0")/lib.sh"
fresh
general=$(channel general)
random=$(channel random)
api alice POST "/api/dens/$DEN/channels" '{"name":"staff","kind":"text","staff_only":true}' >/dev/null
for _ in $(seq 80); do
    staff=$(api alice GET "/api/dens/$DEN/state" | json "next((c['id'] for c in d['channels'] if c['name'] == 'staff'), '')")
    [[ -n $staff ]] && break
    sleep 0.25
done
bob1=$(send bob "$general" "Bob's first")
send alice "$general" "Alice's first" >/dev/null
send alice "$general" "Alice's link https://example.com/a/page" >/dev/null
bob2=$(send bob "$general" "Bob's second")
gone=$(send bob "$general" "Bob's mistake")
api bob DELETE "/api/dens/$DEN/messages/$gone" >/dev/null
rnd=$(send alice "$random" "In random")
send alice "$random" "Covered ||see https://example.com/hidden and @bob in $DEN_URL/#c/$DEN/$general at $DEN_URL/#e/$DEN/999 soon||" >/dev/null
stf=$(send alice "$staff" "Staff only")
send bob "$general" "Bob's third" >/dev/null
send alice "$general" "Alice's photo" "$(upload alice photo.jpg beach.jpg)" >/dev/null
dm=$(open_dm bob alice)
# A den's ID, of no den bob joined.
other=NotAJoinedDenNotAJoinedDenNotAJoinedDen0000
send bob "$general" "here $DEN_URL/#m/$DEN/$general/$bob1 there $DEN_URL/#m/$DEN/$random/$rnd staff $DEN_URL/#m/$DEN/$staff/$stf gone $DEN_URL/#m/$DEN/$general/$gone away http://127.0.0.1:18499/#m/$other/1/2 moved http://old.example/#m/$DEN/$general/$bob1 taken $DEN_URL/#m/$other/$general/$bob1" >/dev/null

second_den bob
across="over there $DEN_URL/#m/$DEN/$general/$bob2"
DEN=$SECOND_DEN send bob "$LOBBY" "$across" >/dev/null

echo "DEN=$DEN"
echo "SECOND_DEN=$SECOND_DEN"
echo "GENERAL=$general"
echo "RANDOM_CHANNEL=$random"
echo "LOBBY=$LOBBY"
echo "BOB_FIRST=$bob1"
echo "BOB_SECOND=$bob2"
echo "DM=$dm"

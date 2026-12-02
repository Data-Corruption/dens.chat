#!/usr/bin/env bash
# The switcher check's dens. Alice's install hosts hers: general, the
# voice channel Stage, random, and long, each but Stage with alice's
# messages bob hasn't read, long's sixty, and staff, a staff-only channel
# bob can't see. Carol's install hosts Second Den, which bob joins too,
# with carol's welcome in its lobby.
# shellcheck source=scripts/test/browser/lib.sh
source "$(dirname "$0")/lib.sh"
fresh
general=$(channel general)
stage=$(channel Stage voice)
random=$(channel random)
long=$(channel long)
api alice POST "/api/dens/$DEN/channels" '{"name":"staff","kind":"text","staff_only":true}' >/dev/null
for _ in $(seq 80); do
    staff=$(api alice GET "/api/dens/$DEN/state" | json "next((c['id'] for c in d['channels'] if c['name'] == 'staff'), '')")
    [[ -n $staff ]] && break
    sleep 0.25
done
send alice "$general" "Hello from general" >/dev/null
send alice "$random" "Hello from random" >/dev/null
for i in $(seq 60); do send alice "$long" "Long line $i" >/dev/null; done

second_den bob
api carol POST "/api/dens/$SECOND_DEN/channels/$LOBBY/messages" "{\"nonce\":\"$(nonce)\",\"text\":\"Welcome to the lobby\"}" >/dev/null

echo "DEN=$DEN"
echo "SECOND_DEN=$SECOND_DEN"
echo "GENERAL=$general"
echo "RANDOM_CHANNEL=$random"
echo "LONG=$long"
echo "STAGE=$stage"
echo "STAFF=$staff"
echo "LOBBY=$LOBBY"

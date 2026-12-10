#!/usr/bin/env bash
# The drafts check's den: alice's install hosts it, with general and
# random, a message of alice's in each, and a DM between bob and alice with
# a message of hers; bob's Dens can make his notes.
# shellcheck source=scripts/test/browser/lib.sh
source "$(dirname "$0")/lib.sh"
fresh
general=$(channel general)
random=$(channel random)
send alice "$general" "Alice in general" >/dev/null
send alice "$random" "Alice in random" >/dev/null
dm=$(open_dm bob alice)
send alice "$dm" "Alice in the DM" >/dev/null
for _ in $(seq 80); do
    [[ $(api bob GET "/api/dens/$DEN/state" | json "bool(d.get('has_notes'))") == True ]] && break
    sleep 0.25
done
echo "DEN=$DEN"
echo "GENERAL=$general"
echo "RANDOM_CHANNEL=$random"
echo "DM=$dm"

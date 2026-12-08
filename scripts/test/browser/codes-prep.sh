#!/usr/bin/env bash
# The codes check's den: alice's install hosts it, bob joins, and a DM
# between them opens at once, neither having written yet; bob's laptop,
# m2e, signs in as him through his first device's approval, so it holds
# his seal and the record of what his Dens kept. Bob is in Second Den too,
# where carol writes to him in a DM before the laptop is anywhere, and his
# first device then signs the laptop in there by the offer that follows
# the approval, which neither lists after.
# shellcheck source=scripts/test/browser/lib.sh
source "$(dirname "$0")/lib.sh"
fresh
dm=$(open_dm alice bob)
second_den bob
second_dm=$(DEN=$SECOND_DEN open_dm carol bob)
second_msg=$(DEN=$SECOND_DEN send carol "$second_dm" "a sealed word from carol")
laptop
carry
echo "DEN=$DEN"
echo "DM=$dm"
echo "ALICE_ID=$(api alice GET "/api/dens/$DEN/state" | json 'd["me"]["id"]')"
echo "BOB_ID=$(api bob GET "/api/dens/$DEN/state" | json 'd["me"]["id"]')"
echo "SECOND_DEN=$SECOND_DEN"
echo "SECOND_DM=$second_dm"
echo "SECOND_MSG=$second_msg"

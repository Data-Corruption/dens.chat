#!/usr/bin/env bash
# The everyday check's dens: alice owns Voice Den, with #general and the
# call Lounge, and carol owns Second Den; bob, whose page the check reads,
# is a member of both, and has a DM with each.
# shellcheck source=scripts/test/browser/lib.sh
source "$(dirname "$0")/lib.sh"
fresh
speak
general=$(channel general)
second_den bob
dm=$(open_dm alice bob)
send alice "$dm" "a word from alice" >/dev/null
second_dm=$(DEN=$SECOND_DEN open_dm carol bob)
DEN=$SECOND_DEN send carol "$second_dm" "a word from carol" >/dev/null
echo "DEN=$DEN"
echo "SECOND_DEN=$SECOND_DEN"
echo "LOUNGE=$LOUNGE"
echo "GENERAL=$general"
echo "DM=$dm"
echo "SECOND_DM=$second_dm"

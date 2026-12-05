#!/usr/bin/env bash
# The link check's dens: two people who share two. Alice's install hosts
# hers, with bob in it; carol's hosts Second Den, which alice and bob both
# join; and a DM between alice and bob opens at each, neither having
# written yet. Alice's and carol's installs say yes to linking with their
# first password; bob's says nothing, so his page asks.
# shellcheck source=scripts/test/browser/lib.sh
source "$(dirname "$0")/lib.sh"
UNANSWERED=bob
fresh
dm=$(open_dm alice bob)
second_den alice bob
second_dm=$(DEN=$SECOND_DEN open_dm alice bob)
echo "DEN=$DEN"
echo "DEN_URL=$DEN_URL"
echo "SECOND_DEN=$SECOND_DEN"
echo "LOBBY=$LOBBY"
echo "DM=$dm"
echo "SECOND_DM=$second_dm"

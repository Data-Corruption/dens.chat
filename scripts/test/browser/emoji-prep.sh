#!/usr/bin/env bash
# The emoji check's den: alice's install hosts it, with #general, where
# alice says something, and a DM between alice and bob; and the images
# alice adds as emoji: a still face larger than an emoji, an animated GIF,
# and two of noise, one that comes out over a den's 512 KB at an emoji's
# full size and fits at a smaller one, and one over it at every size.
# shellcheck source=scripts/test/browser/lib.sh
source "$(dirname "$0")/lib.sh"
fresh
general=$(channel general)
dm=$(open_dm alice bob)
./node browser/make-emoji.mjs "Party Face.png" 256 160
./node browser/make-emoji.mjs dance.gif 160 160
./node browser/make-emoji.mjs fits.gif 160 160 60
./node browser/make-emoji.mjs never.gif 160 160 200
echo "DEN=$DEN"
echo "GENERAL=$general"
echo "DM=$dm"
echo "ALICE_MSG=$(send alice "$general" 'Hello from alice')"

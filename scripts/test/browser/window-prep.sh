#!/usr/bin/env bash
# The window check's den: alice's install hosts it, with Lounge and a text
# channel; Firefox's microphone plays speech.
# shellcheck source=scripts/test/browser/lib.sh
source "$(dirname "$0")/lib.sh"
fresh
general=$(channel general)
speak
echo "DEN=$DEN"
echo "GENERAL=$general"

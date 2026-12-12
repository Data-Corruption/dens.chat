#!/usr/bin/env bash
# The controls spike's instances: alice's and bob's, paired, with alice's den;
# the spike needs no channel, only pages under the shipped CSP.
# shellcheck source=scripts/test/browser/lib.sh
source "$(dirname "$0")/lib.sh"
fresh
echo "DEN=$DEN"

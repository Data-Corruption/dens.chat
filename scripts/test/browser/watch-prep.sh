#!/usr/bin/env bash
# The watch check's den: alice's install hosts it, with Lounge and a text
# channel whose day holds two YouTube links, one in code and one in a
# spoiler; Firefox's microphone plays speech.
# shellcheck source=scripts/test/browser/lib.sh
source "$(dirname "$0")/lib.sh"
fresh
general=$(channel general)
send alice "$general" 'tonight https://www.youtube.com/watch?v=dQw4w9WgXcQ' >/dev/null
send alice "$general" 'and the zoo https://www.youtube.com/watch?v=jNQXAC9IVRw' >/dev/null
# shellcheck disable=SC2016 # markdown's code span, not a command
send alice "$general" 'not this `https://www.youtube.com/watch?v=M7lc1UVf-VE`' >/dev/null
send alice "$general" 'nor this ||https://www.youtube.com/watch?v=kJQP7kiw5Fk||' >/dev/null
speak
echo "DEN=$DEN"
echo "GENERAL=$general"
echo "LOUNGE=$LOUNGE"

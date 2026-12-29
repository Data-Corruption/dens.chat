#!/usr/bin/env bash
# The blocking check's dens: alice owns Voice Den, with #general, a sound on
# its soundboard and the call Lounge, and carol owns Second Den; bob, whose
# page the check reads, is a member of both, as is carol, whom his install
# counts as one person, with a DM between them at each. Bob's browser plays
# into a null sink of its own, "ears", and carol's into "elsewhere".
# shellcheck source=scripts/test/browser/lib.sh
source "$(dirname "$0")/lib.sh"
fresh
speak
for sink in ears elsewhere; do
    pactl list short sinks | cut -f2 | grep -qx "$sink" || pactl load-module module-null-sink "sink_name=$sink" >/dev/null
done
general=$(channel general)
random=$(channel random)
second_den bob
api carol POST /api/dens/join "{\"invite\":\"$(invite)\",\"username\":\"carol\",\"display_name\":\"Carol\",\"password\":\"carol password\"}" >/dev/null
dm=$(open_dm carol bob)
second_dm=$(DEN=$SECOND_DEN open_dm carol bob)
here=$(api carol GET "/api/dens/$DEN/state" | json 'd["me"]["id"]')
there=$(api carol GET "/api/dens/$SECOND_DEN/state" | json 'd["me"]["id"]')
# His install may count her as one already, by her keys.
if [[ $(api bob GET /api/dens | json "any({a['member_id'] for a in g} >= {'$here', '$there'} for g in d.get('people') or [])") != True ]]; then
    api bob POST /api/people/link "{\"a\":{\"den_id\":\"$DEN\",\"member_id\":\"$here\"},\"b\":{\"den_id\":\"$SECOND_DEN\",\"member_id\":\"$there\"}}" >/dev/null
fi
./node browser/make-sound.mjs ping.ogg 1 noise
api alice POST "/api/dens/$DEN/soundboard" "{\"name\":\"Ping\",\"upload\":\"$(upload alice ping.ogg ping.ogg)\"}" >/dev/null
DEN=$SECOND_DEN send carol "$second_dm" "carol in the other den" >/dev/null
send carol "$dm" "carol before the block" >/dev/null
send alice "$general" "a word from alice" >/dev/null
send carol "$general" "carol says one" >/dev/null
theirs=$(send carol "$general" "carol says two")
api alice POST "/api/dens/$DEN/channels/$general/messages" "{\"nonce\":\"$(nonce)\",\"text\":\"alice answers carol\",\"reply_to\":\"$theirs\"}" >/dev/null
send carol "$general" "carol says three" >/dev/null
send alice "$general" "alice has the last word" >/dev/null
echo "DEN=$DEN"
echo "SECOND_DEN=$SECOND_DEN"
echo "LOUNGE=$LOUNGE"
echo "GENERAL=$general"
echo "RANDOM_ID=$random"
echo "DM=$dm"
echo "SECOND_DM=$second_dm"
echo "THEIRS=$theirs"
echo "CAROL_ID=$here"
echo "CAROL_SECOND=$there"

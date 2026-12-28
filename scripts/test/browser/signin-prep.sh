#!/usr/bin/env bash
# The signin check's den: alice's install hosts it, with general, and bob
# joins from his first device; his laptop, m2e, starts paired, named Bob's
# laptop and in no den, for him to sign in to it from its page, and so
# does his tablet, on m2f, named Bob's tablet. Bob's first
# device is in two other dens: Second Den, carol's, and Third Den, which
# dave's install, m2d, hosts and then stops, so it's offline there when
# the laptop's approval offers to sign it in to his other dens.
# shellcheck source=scripts/test/browser/lib.sh
source "$(dirname "$0")/lib.sh"
fresh
general=$(channel general)
second_den bob
start m2d --port "${PORT[dave]}" --den-port 18492 --media-udp-port 17885 --media-tcp-port 17886
pair dave
api dave POST /api/den '{"name":"Third Den","url":"http://127.0.0.1:18492","username":"dave","display_name":"Dave","password":"den password"}' >/dev/null
third=$(api dave GET /api/dens | json 'next(x["den_id"] for x in d["dens"] if x["own"])')
invite=$(api dave POST "/api/dens/$third/invites" '{"expires_in":3600,"max_uses":1}' | json 'd["invite"]')
api bob POST /api/dens/join "{\"invite\":\"$invite\",\"username\":\"bob\",\"display_name\":\"Bob\",\"password\":\"bob password\"}" >/dev/null
state() { api bob GET /api/dens | json "next((x['state'] for x in d['dens'] if x['den_id'] == '$third'), '')"; }
for _ in $(seq 80); do [[ $(state) == connected ]] && break; sleep 0.25; done
[[ $(state) == connected ]] || { echo "bob never connected at Third Den" >&2; exit 1; }
stop m2d
for _ in $(seq 80); do [[ $(state) != connected ]] && break; sleep 0.25; done
[[ $(state) != connected ]] || { echo "bob's first device never saw Third Den stop" >&2; exit 1; }
start m2e --port "${PORT[laptop]}"
pair laptop
start m2f --port "${PORT[alicelaptop]}"
pair alicelaptop
api alicelaptop POST /api/settings '{"deviceName":"Bob'"'"'s tablet"}' >/dev/null
api laptop POST /api/settings '{"deviceName":"Bob'"'"'s laptop"}' >/dev/null
echo "DEN=$DEN"
echo "DEN_URL=$DEN_URL"
echo "GENERAL=$general"
echo "SECOND_DEN=$SECOND_DEN"
echo "THIRD_DEN=$third"

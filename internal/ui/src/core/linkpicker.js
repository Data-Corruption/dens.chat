// Who Link with another account offers, worked out without drawing it: the
// members of the member's other dens an account can be put together with
// as one person on this device, a group a den; and whether it's offered.

import { nameRank } from '../chat/emoji.js';
import { hostOf, isGone } from './tile.js';

/** linksAccounts says whether the dens list, list, lets the member link
    accounts: it holds two or more dens this device is in */
export function linksAccounts(list) {
    return (list?.dens || []).filter((d) => !isGone(d)).length >= 2;
}

/** personOf is the accounts the dens list's people puts an account,
    { den_id, member_id }, with as one person, the account among them, or
    null where it's in no group */
export function personOf(people, account) {
    const groups = Array.isArray(people) ? people : [];
    return groups.find((g) => Array.isArray(g) && g.some((a) => a?.den_id === account.den_id && a.member_id === account.member_id)) || null;
}

const fold = (s) => (typeof s === 'string' ? s.trim().toLowerCase() : '');

const nameOf = (m) => (typeof m.display_name === 'string' && m.display_name) || (typeof m.username === 'string' && m.username) || '';

/** MOST is how many members the picker lists, as the switcher's list: a
    den chooses how many it has, and the box over them finds the rest. */
export const MOST = 50;

/** accountShown is an account, { den_id, member_id }, as the picker names
    it before it links: { den, host, member }, from the dens list, list,
    and every den's state by its ID; or null where this device is out of
    its den, the den's state isn't in, or no member still in the den is
    it */
export function accountShown(list, states, account) {
    const den = (list?.dens || []).find((d) => d.den_id === account?.den_id);
    if (!den || isGone(den)) return null;
    const s = states.get(den.den_id);
    const view = s?.loaded ? s.view : null;
    const member = (view?.members || []).find((m) => m && m.id === account.member_id && !m.left_at);
    return member ? { den, host: hostOf(den.url), member } : null;
}

/** linkCandidates lists who account, { den_id, member_id }, can be linked
    with, from the dens list, list, and every den's state by its ID, as the
    store holds them: { den, host, members } a den, in the list's order, of
    the dens this device is in whose state is in, but the account's own and
    those its person has an account in already. members are that den's
    members but this member's own account, those who left, and those whose
    own person has an account in a den the account's person has one in,
    since a person holds one account a den; by name, and none first for a
    name like the account's, which anyone can take. query, as typed, keeps
    those whose names match it. A den with nobody to offer is left out, and
    the list stops at MOST members: more says so. */
export function linkCandidates(list, states, account, query = '') {
    const people = list?.people;
    const taken = new Set((personOf(people, account) || []).map((a) => a?.den_id));
    taken.add(account.den_id);
    const meets = (denID, m) => (personOf(people, { den_id: denID, member_id: m.id }) || []).some((a) => taken.has(a?.den_id));
    const q = fold(query);
    const out = [];
    let room = MOST;
    for (const den of list?.dens || []) {
        if (isGone(den) || taken.has(den.den_id)) continue;
        const s = states.get(den.den_id);
        const view = s?.loaded ? s.view : null;
        if (!view) continue;
        const members = (view.members || [])
            .filter((m) => m && typeof m.id === 'string' && m.id !== view.me?.id && !m.left_at && !meets(den.den_id, m))
            .filter((m) => !q || [m.display_name, m.username].some((n) => typeof n === 'string' && nameRank(n, q) >= 0))
            .sort((a, b) => nameOf(a).localeCompare(nameOf(b)) || a.id.localeCompare(b.id));
        if (!members.length) continue;
        if (members.length > room) out.more = true;
        if (room > 0) out.push({ den, host: hostOf(den.url), members: members.slice(0, room) });
        room = Math.max(0, room - members.length);
    }
    return out;
}

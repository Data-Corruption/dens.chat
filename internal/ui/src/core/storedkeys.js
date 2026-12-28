// The browser's keys nothing reads: what v1.17 kept of a den's two tabs,
// for every den, and what the page keeps of a den, once the den has left
// the dens list. They go once a page load, as the service's list first
// holds a den, and no key outside these is ever removed; where they were
// all of Dens's the browser held, the last place is kept as the DMs place.

import { DMS_PLACE, conversationOf } from './lastplace.js';

// What v1.17 kept of each den's two tabs, the den's ID after the prefix.
const V117 = ['DENS_LIST_TAB:', 'DENS_LAST_CHANNEL:', 'DENS_LAST_DM:'];
// What the page keeps of each den, the den's ID after the prefix.
const PER_DEN = ['DENS_LAST_TEXT:', 'DENS_FOLDED:'];
// The last conversation, whose address names its den, the den last shown,
// and the last place.
const LAST_CONVERSATION = 'DENS_LAST_CONVERSATION';
const LAST_DEN = 'DENS_LAST_DEN';
const LAST_PLACE = 'DENS_LAST_PLACE';

// says is whether the dens list's dens say which dens this device is in:
// not with no den, which the service answers as it starts, before its
// dens are loaded, nor with anything but dens.
const says = (dens) => Array.isArray(dens) && dens.length > 0 && dens.every((d) => typeof d?.den_id === 'string' && d.den_id !== '');

// staleKeys is which of keys, the browser's, nothing reads, by dens, the
// dens list's, conversation, what the last conversation's key holds, and
// lastDen, what the den last shown's does: v1.17's, and those of a den the list doesn't hold, in any state; none
// where the list doesn't say.
export function staleKeys(keys, dens, conversation, lastDen) {
    if (!says(dens)) return [];
    const listed = new Set(dens.map((d) => d.den_id));
    return keys.filter((key) => {
        if (typeof key !== 'string') return false;
        if (V117.some((p) => key.startsWith(p))) return true;
        const prefix = PER_DEN.find((p) => key.startsWith(p));
        if (prefix) return !listed.has(key.slice(prefix.length));
        if (key === LAST_DEN) return !listed.has(lastDen);
        if (key !== LAST_CONVERSATION) return false;
        const at = conversationOf(conversation);
        return !!at && !listed.has(at.denID);
    });
}

// sweepKeys takes the keys nothing reads out of storage, by list, the
// dens list, and says whether the list said enough to. Storage that
// throws keeps what it holds.
export function sweepKeys(storage, list) {
    if (!says(list?.dens)) return false;
    try {
        // Named first, since each removal moves the keys after it.
        const keys = [];
        for (let i = 0; i < storage.length; i++) keys.push(storage.key(i));
        const stale = staleKeys(keys, list.dens, storage.getItem(LAST_CONVERSATION), storage.getItem(LAST_DEN));
        // A browser left with nothing of Dens's would read as new to it at
        // the next load, and be asked about link previews again: the last
        // place kept as the DMs place, which none kept means too, says
        // otherwise. It goes in first, so storage that refuses it loses
        // nothing.
        const left = keys.some((key) => typeof key === 'string' && key.startsWith('DENS_') && !stale.includes(key));
        if (stale.length > 0 && !left) storage.setItem(LAST_PLACE, DMS_PLACE);
        for (const key of stale) storage.removeItem(key);
    } catch {
        // The next page load tries again.
    }
    return true;
}

let swept = false;

// sweepStoredKeys sweeps this browser's storage once a page load, by the
// first dens list from the service that holds a den.
export function sweepStoredKeys(list) {
    if (swept) return;
    try {
        swept = sweepKeys(localStorage, list);
    } catch {
        // Storage can be unavailable (private windows).
    }
}

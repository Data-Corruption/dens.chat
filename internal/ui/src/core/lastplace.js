// The last place: where the member last went in any tab, a den or the DMs
// place, which a page opened at / starts in. The browser keeps it, as /
// or /den/<den_id> and nothing else.

import { chatRoute } from './nav.js';

const LAST_PLACE = 'DENS_LAST_PLACE';

// The key's two forms: the DMs place's, and a den's by its ID.
export const DMS_PLACE = '/';
export const denPlace = (denID) => `/den/${denID}`;

// keepPlace keeps a place, in one of its two forms, as the last.
export function keepPlace(place) {
    try {
        localStorage.setItem(LAST_PLACE, place);
    } catch {
        // Storage can be unavailable (private windows): the next page
        // starts in the DMs place.
    }
}

// keptPlace is what the browser keeps as the last place, as written, or
// ''.
export function keptPlace() {
    try {
        return localStorage.getItem(LAST_PLACE) || '';
    } catch {
        return '';
    }
}

// startAt is the den's address a page starts at, from what the browser
// kept and the dens list's dens: the den kept, while this device is in
// it; or '' for the DMs place, which anything else kept means too.
export function startAt(kept, dens) {
    const at = chatRoute(kept);
    if (!at || at.channelID || kept !== denPlace(at.denID)) return '';
    const den = dens.find((d) => d.den_id === at.denID);
    return den && den.state !== 'revoked' && den.state !== 'removed' ? kept : '';
}

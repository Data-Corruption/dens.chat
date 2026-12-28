// The last place: where the member last went in any tab, a den or the DMs
// place, which a page opened at / starts in. The browser keeps it, as /
// or /den/<den_id> and nothing else. Beside it the browser keeps the last
// conversation: what the DMs place last showed, a DM, the notes or a
// den's own collections, at its address, which the Direct messages button
// opens again on a wide window, and which goes as the member closes it;
// and the den last shown, by its ID, whose profile the DMs place shows,
// since the last place is the DMs place by then.

import { COLLECTIONS } from '../chat/collections.js';
import { placeOf } from '../chat/dmsplace.js';
import { chatRoute } from './nav.js';

const LAST_PLACE = 'DENS_LAST_PLACE';
const LAST_CONVERSATION = 'DENS_LAST_CONVERSATION';
const LAST_DEN = 'DENS_LAST_DEN';

// The key's two forms: the DMs place's, and a den's by its ID.
export const DMS_PLACE = '/';
export const denPlace = (denID) => `/den/${denID}`;

// conversationPlace is the address of what the DMs place shows of a den,
// ch: a DM's or the notes' ID, or its collections.
export const conversationPlace = (denID, ch) => `/den/${denID}/${ch}`;

function read(key) {
    try {
        return localStorage.getItem(key) || '';
    } catch {
        return '';
    }
}

function write(key, value) {
    try {
        localStorage.setItem(key, value);
    } catch {
        // Storage can be unavailable (private windows): the next page
        // starts in the DMs place, with nothing open.
    }
}

// keepPlace keeps a place, in one of its two forms, as the last, and a
// den's as the den last shown too.
export function keepPlace(place) {
    write(LAST_PLACE, place);
    if (place !== DMS_PLACE) write(LAST_DEN, chatRoute(place)?.denID || '');
}

// keptPlace is what the browser keeps as the last place, as written, or
// ''.
export function keptPlace() {
    return read(LAST_PLACE);
}

// joined says the dens list's dens hold a den, neither signed out nor
// removed.
const joined = (dens, id) => dens.some((d) => d.den_id === id && d.state !== 'revoked' && d.state !== 'removed');

// profileDen is the den whose profile of the member's the DMs place shows,
// by its ID: the open conversation's, open, else the den last shown, else
// the first of the dens list's this device is in, or '' with none.
export function profileDen(dens, open) {
    return [open, read(LAST_DEN)].find((id) => id && joined(dens, id)) || dens.find((d) => joined([d], d.den_id))?.den_id || '';
}

// startAt is the den's address a page starts at, from what the browser
// kept and the dens list's dens: the den kept, while this device is in
// it; or '' for the DMs place, which anything else kept means too.
export function startAt(kept, dens) {
    const at = chatRoute(kept);
    if (!at || at.channelID || kept !== denPlace(at.denID)) return '';
    return joined(dens, at.denID) ? kept : '';
}

// conversationOf reads a conversation's address, in its one form,
// /den/<den>/<id> or /den/<den>/collections: { denID, channelID }, or
// null for anything else.
export function conversationOf(path) {
    const at = typeof path === 'string' ? chatRoute(path) : null;
    if (!at || !(/^[0-9]+$/.test(at.channelID) || at.channelID === COLLECTIONS)) return null;
    return path === conversationPlace(at.denID, at.channelID) ? at : null;
}

// keepConversation keeps the address of what the DMs place shows, path,
// as the last conversation; anything else isn't kept.
export function keepConversation(path) {
    if (conversationOf(path)) write(LAST_CONVERSATION, path);
}

// keptConversation is the last conversation's address, as written, or ''.
export function keptConversation() {
    return read(LAST_CONVERSATION);
}

// forgetConversation forgets the last conversation where it's one of
// paths, so a conversation opened since, in this tab or another, stays.
export function forgetConversation(...paths) {
    try {
        const kept = localStorage.getItem(LAST_CONVERSATION);
        if (kept !== null && paths.includes(kept)) localStorage.removeItem(LAST_CONVERSATION);
    } catch {
        // As above.
    }
}

// What the last conversation opens now, as reopening says.
export const REOPENS = 'reopens';
export const GONE = 'gone';

// reopening says what the conversation kept, kept, opens now, by the dens
// list's dens and viewOf, which gives a den's state, or null while it
// isn't in: REOPENS where it opens in the DMs place; GONE where it opens
// nothing there, its den gone from the list, signed out or removed, or
// its state saying no such conversation, or a DM or the notes closed
// since, as on another device; and '' while the state can't say. It reads
// the kept thread alone, so a conversation of two dens whose kept thread
// is closed is GONE while its other thread is open.
export function reopening(kept, dens, viewOf) {
    const at = conversationOf(kept);
    if (!at || !joined(dens, at.denID)) return GONE;
    const view = viewOf(at.denID);
    // A state that holds no channel can't say: a den not connected that
    // kept nothing has none, and so has one just connected, until its
    // state loads again. So a den's collections kept where it shows no
    // channel never reopen.
    if (!view?.channels?.length) return '';
    if (at.channelID === COLLECTIONS) return view.has_collections ? REOPENS : GONE;
    if (placeOf(view, at.channelID) !== 'dms') return GONE;
    return view.read_states?.find((r) => r.channel_id === at.channelID)?.closed ? GONE : REOPENS;
}

// forgetLeft forgets the last conversation where its den is gone from
// dens, the dens list's, signed this device out or removed the member;
// what isn't a conversation's address goes too.
export function forgetLeft(dens) {
    const kept = keptConversation();
    const at = conversationOf(kept);
    if (kept && (!at || !joined(dens, at.denID))) forgetConversation(kept);
}

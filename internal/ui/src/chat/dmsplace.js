// The DMs place's list, worked out without drawing it: every den's DMs in
// one list, the most recently active first, a row a conversation, so one
// person's DMs in several dens are one row; one row for every den's notes;
// which dens' personal collections the one Collections row leads to; what
// stands in for a den whose DMs aren't known; and the accounts a row's
// menu links and separates. Who is one person is threads.js's to say.

import { compareIds, unread } from '../core/ids.js';
import { isGone } from '../core/tile.js';
import { isPrivate } from '../private/private.js';
import { COLLECTIONS } from './collections.js';
import { conversationsOf, newestThread, saneAt } from './threads.js';

// The time a read state's last message was sent, or 0 where the den said
// none, or nothing a sort can use.
const sentAt = (r) => (Number.isFinite(r?.last_message_at) && r.last_message_at > 0 ? r.last_message_at : 0);

// latest is a conversation's threads, thread first and the rest by their
// last messages, newest first, then by the list's order.
function latest(threads, thread, now) {
    const when = (t) => saneAt(t.read?.last_message_at, now);
    return [thread, ...threads.filter((t) => t !== thread).sort((a, b) => when(b) - when(a) || a.order - b.order)];
}

const isAt = (t, open) => !!open && open.den === t.denID && open.id === t.channel.id;

// rowOf is a conversation's row, drawn and opened from its newest thread,
// or with no time to go by from the one the address names.
function rowOf(conv, open, now) {
    const at = conv.threads.find((t) => isAt(t, open));
    const thread = newestThread(conv.threads, now, at?.key || '');
    const shown = latest(conv.threads, thread, now);
    return {
        key: conv.key, threads: conv.threads, thread, latest: shown, dens: shown.map((t) => t.den),
        den: thread.den, channel: thread.channel, read: thread.read, partner: thread.partner, order: thread.order,
        at: Math.max(...conv.threads.map((t) => sentAt(t.read))),
        away: conv.threads.every((t) => t.view.state !== 'connected'),
        unread: conv.threads.some((t) => unread(t.read)),
        mentions: conv.threads.reduce((n, t) => n + (t.read?.mention_count || 0), 0),
        // The member put the accounts together, so a check one den earned
        // says nothing of the account at another.
        verified: conv.threads.every((t) => !!(t.partner && t.view.identities?.[t.partner.id]?.verified)),
        open: !!at,
    };
}

// dmRows is what the DMs place lists, from the dens list's dens and
// people, what the store holds of each den, by its ID, and open, { den, id }
// of the address. rows are the DMs of the dens whose state is in, a row a
// conversation, but for a blocked member's, newest first by its threads'
// newest last_message_at, a den
// that sends none after those that do, in its own order; one whose every
// thread is closed keeps out unless one of them is open. A row is drawn
// from thread, its newest, whose den, channel, read and partner it
// carries, and names latest's dens, its threads' newest first.
// notes is one row for every den's notes, or null where no den keeps
// them: thread is the newest notes thread, null until a den makes them,
// and den the den it opens or makes them at, offline where none is made
// and no den that keeps them is connected. collections are the dens whose
// personal collections the Collections row leads to. keys are the dens
// connected with no DM recovery key on this device. lines say what the
// rows may lack, a den each: its state on its way ('loading'), not fetched
// ('failed', with why), in with nothing to list while the den isn't
// connected ('away'), where the page can't tell no DMs from none kept on
// this device, or a den that let this device go ('gone'), which lists
// nothing.
export function dmRows(dens, states, open = null, people = [], now = Date.now()) {
    const lines = [];
    const collections = [];
    const away = new Set();
    const keys = dens.filter((d) => d.state === 'connected' && d.seal === false);
    dens.forEach((d) => {
        if (isGone(d)) return lines.push({ den: d, why: 'gone' });
        const s = states.get(d.den_id);
        if (!s?.loaded) return lines.push({ den: d, why: 'loading' });
        if (!s.view) return lines.push({ den: d, why: 'failed', error: s.error });
        if (s.view.channels.length === 0 && s.view.state !== 'connected') {
            away.add(d.den_id);
            return lines.push({ den: d, why: 'away' });
        }
        if (s.view.has_collections) collections.push(d);
        return undefined;
    });
    const found = conversationsOf(dens, people, states);
    const rows = found.dms
        .filter((conv) => !conv.blocked && conv.threads.some((t) => !t.read?.closed || isAt(t, open)))
        .map((conv) => rowOf(conv, open, now));
    rows.sort((a, b) => b.at - a.at || a.order - b.order ||
        compareIds(b.read?.last_message_id, a.read?.last_message_id) || compareIds(b.channel.id, a.channel.id));
    return { rows, notes: notesRow(found, states, open, away, now), collections, keys, lines };
}

// notesRow is the one row of every den's notes, of what conversationsOf
// found, or null.
function notesRow(found, states, open, away, now) {
    const threads = found.notes?.threads || [];
    const at = found.notesAt.filter((d) => !away.has(d.den_id));
    if (!threads.length && !at.length) return null;
    const connected = (d) => states.get(d.den_id)?.view?.state === 'connected';
    if (threads.length) {
        const thread = newestThread(threads, now);
        const shown = latest(threads, thread, now);
        return { key: 'notes', threads, thread, den: thread.den, channel: thread.channel, dens: shown.map((t) => t.den), open: threads.some((t) => isAt(t, open)), offline: false };
    }
    const den = at.find(connected) || at[0];
    return { key: 'notes', threads, thread: null, den, channel: null, dens: [den], open: false, offline: !connected(den) };
}

// accountOf is a DM thread's other member, as people names an account,
// { den_id, member_id }, or null for a DM with nobody else in it.
export function accountOf(t) {
    const other = (t.channel.members || []).find((id) => id !== t.view.me?.id);
    return other ? { den_id: t.denID, member_id: other } : null;
}

// separable is the thread whose account a row's Separate takes out: of
// two, the older, the one the row isn't drawn from, or null. A row of
// more has none: which den goes is picked on the profile card, where
// each den stands with its address's host.
export function separable(row) {
    return row.threads.length === 2 ? row.latest[1] : null;
}

// mutedRow says every thread of a row is muted, by muted(den, channel).
export function mutedRow(row, muted) {
    return row.threads.every((t) => muted(t.denID, t.channel.id));
}

// stepInDMs is the conversation before (delta below 0) or after the one
// open, { den, id }, which any of its threads' addresses names, in the
// order the list draws them, the notes and then the DMs, as the { den, id }
// of its newest thread; null at an end, and with nothing of the list's
// open. Notes no den has made yet have nothing to step to.
export function stepInDMs(dens, states, open, delta, people = [], now = Date.now()) {
    if (!open) return null;
    const { rows, notes } = dmRows(dens, states, open, people, now);
    const order = [...(notes?.thread ? [notes] : []), ...rows];
    const at = order.findIndex((r) => r.threads.some((t) => isAt(t, open)));
    const to = at >= 0 && order[at + Math.sign(delta)];
    return to ? { den: to.thread.denID, id: to.thread.channel.id } : null;
}

// collectionsDen is the den the Collections row opens, of those dmRows
// gives: the one whose collections showed last, while it still has them,
// else the first; '' with none.
export function collectionsDen(collections, last) {
    return (collections.find((d) => d.den_id === last) || collections[0])?.den_id || '';
}

// placeOf says where what a den's address names shows: 'dms' for a DM, the
// notes or the member's own collections, 'den' for anything else of the
// den's, and '' for a channel's ID while the den's state, which alone says
// what kind it is, isn't in.
export function placeOf(view, channelID) {
    if (channelID === COLLECTIONS) return 'dms';
    if (!/^[0-9]+$/.test(channelID)) return 'den';
    if (!view) return '';
    return isPrivate(view.channels.find((c) => c.id === channelID)) ? 'dms' : 'den';
}

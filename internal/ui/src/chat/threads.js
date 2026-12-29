// One conversation across dens, worked out without drawing it. A thread is
// one den's DM, or the member's notes there. The DMs of one person in
// several of the member's dens are one conversation, as are every den's
// notes, and everything else is a conversation of one thread. The DMs
// list, the pane, the switcher and Forward all read it from here, so they
// agree on who is one person.
//
// A person is whatever the dens list's people says, the accounts the member
// put together on this device. A thread whose other member has left its den
// merges with nothing and is a conversation of its own; one whose keys
// changed stays merged, the hold its own thread's. So nothing here is kept:
// it's worked out again from the list and the store at each draw, and a
// conversation that was one comes apart as people says, or as a member
// leaves.

import { isGone } from '../core/tile.js';
import { isNotes } from '../private/private.js';
import { isBlocked } from './blocked.js';

// AHEAD is how far past this device's clock a den's time for a message may
// lie and still say which thread is the newest. A den chooses the times it
// gives, so one far ahead would otherwise start every box at that den.
export const AHEAD = 5 * 60 * 1000;

// threadKey names a thread among every den's: a channel's ID is its den's
// alone, and another den can give the same one.
export const threadKey = (denID, channelID) => `${denID}:${channelID}`;

// saneAt is a den's time for a message, in milliseconds, where it can say
// which is the newest: 0 for none, for nothing a sort can use, and for one
// further ahead of now than AHEAD.
export function saneAt(ms, now) {
    return Number.isFinite(ms) && ms > 0 && ms <= now + AHEAD ? ms : 0;
}

// personOf maps each account people names, as den:member, to its person. A
// den's two accounts in one person count for neither, as do an account's
// two persons: the service gives neither, and nothing here is to merge on
// a list it wouldn't write.
function personOf(people) {
    const out = new Map();
    const twice = new Set();
    (Array.isArray(people) ? people : []).forEach((group, person) => {
        if (!Array.isArray(group)) return;
        const dens = new Map();
        for (const a of group) {
            if (!a || typeof a.den_id !== 'string' || typeof a.member_id !== 'string') continue;
            dens.set(a.den_id, dens.has(a.den_id) ? null : a.member_id);
        }
        for (const [den, member] of dens) {
            if (member === null) continue;
            const key = `${den}:${member}`;
            if (out.has(key) || twice.has(key)) {
                out.delete(key);
                twice.add(key);
            } else {
                out.set(key, person);
            }
        }
    });
    return out;
}

const byDen = (a, b) => (a.denID < b.denID ? -1 : a.denID > b.denID ? 1 : 0);

// conversationsOf lists the member's conversations, from the dens list's
// dens and people and what the store holds of each den, by its ID.
//
// dms are the DMs, each { key, kind: 'dm', threads, blocked }, in no order. A
// thread is { key, denID, den, view, channel, read, partner, order }: den
// the dens list's entry, view the den's state, read the channel's read
// state or null, partner the other member's record there or null, and
// order the den's place in the list. One person's DMs are one
// conversation only where a DM exists in each den, which is all this can
// see; its threads go by their dens' IDs, the same in every pane, since
// two dens' rows of one millisecond show in that order.
//
// notes is every den's notes as one conversation, { key: 'notes', kind:
// 'notes', threads }, or null while no den has made any, and notesAt the
// dens that keep notes, in the list's order, where they can be made.
//
// A den whose state isn't in adds nothing, and its threads join as it
// lands; one that let this device go adds nothing either, and people
// counts it for nothing. A thread whose other member isn't in its den's
// members, or has left, is its own conversation, as is one whose other
// member is blocked there, which says so, blocked: the lists leave it out,
// and its address alone still finds it.
export function conversationsOf(dens, people, states) {
    const person = personOf(people);
    const dms = [];
    const merged = new Map();
    const notes = [];
    const notesAt = [];
    dens.forEach((d, order) => {
        if (isGone(d)) return;
        const s = states.get(d.den_id);
        const view = s?.loaded ? s.view : null;
        if (!view) return;
        if (view.has_notes) notesAt.push(d);
        const reads = new Map((view.read_states || []).map((r) => [r.channel_id, r]));
        const members = new Map((view.members || []).map((m) => [m.id, m]));
        for (const c of view.channels || []) {
            if (c.kind !== 'dm' && !isNotes(c)) continue;
            const t = { key: threadKey(d.den_id, c.id), denID: d.den_id, den: d, view, channel: c, read: reads.get(c.id) || null, partner: null, order };
            if (isNotes(c)) {
                notes.push(t);
                continue;
            }
            const other = (c.members || []).find((id) => id !== view.me?.id);
            t.partner = members.get(other) || null;
            const blocked = isBlocked(view, other);
            const p = t.partner && !t.partner.left_at && !blocked ? person.get(`${d.den_id}:${other}`) : undefined;
            const held = p === undefined ? null : merged.get(p);
            // A den has one DM with a member, so a second there is nothing
            // to merge on.
            if (held && !held.threads.some((x) => x.denID === t.denID)) {
                held.threads.push(t);
                continue;
            }
            const conv = { key: '', kind: 'dm', threads: [t], blocked };
            if (p !== undefined && !held) merged.set(p, conv);
            dms.push(conv);
        }
    });
    for (const conv of dms) {
        conv.threads.sort(byDen);
        conv.key = `dm:${conv.threads.map((t) => t.key).join('+')}`;
    }
    notes.sort(byDen);
    return { dms, notes: notes.length ? { key: 'notes', kind: 'notes', threads: notes } : null, notesAt };
}

// conversationAt is the conversation that holds a den's channel, of those
// conversationsOf gave, or null: a DM's address is one thread's, and opens
// the whole conversation.
export function conversationAt(found, denID, channelID) {
    const key = threadKey(denID, channelID);
    const has = (conv) => !!conv && conv.threads.some((t) => t.key === key);
    return found.dms.find(has) || (has(found.notes) ? found.notes : null);
}

// newestThread is the thread a conversation's newest message came through,
// by each den's own time for its last message, where that's sane (see
// saneAt): the thread a row opens, and where the box starts. With no time
// to go by it's the thread keyed fallback, or the first.
export function newestThread(threads, now, fallback = '') {
    let best = null;
    let at = 0;
    for (const t of threads) {
        const sent = saneAt(t.read?.last_message_at, now);
        if (sent > at) {
            best = t;
            at = sent;
        }
    }
    return best || threads.find((t) => t.key === fallback) || threads[0] || null;
}

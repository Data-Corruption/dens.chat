// What a channel's pane and a conversation's share of a message list, with
// no drawing: where a row sits and how the list is scrolled to it, which
// rows lie far from the view, what a message allows, where New goes and
// what to mark read, the panes' way to be told to jump to a message, where
// the member left each, and where one opens.

import { attachmentKind, placeOf } from './files.jsx';
import { compareIds } from '../core/ids.js';
import { SCREENS, farIds, pageSize } from '../core/paging.js';

export const EDGE = 600; // px from an end at which the next page loads
export const READ_EVERY = 2000; // ms between read position updates
const GROUP_GAP = 5 * 60 * 1000;
// DUE_WAIT is the longest the list waits to look again for messages whose
// time to disappear came, well within what a timer holds.
export const DUE_WAIT = 24 * 60 * 60 * 1000;

// pendingJump is a message to show once its channel opens, which the list
// of a member's files asks for, and a link to a message: the
// pane that opens on its channel jumps there rather than to the newest.
let pendingJump = null;
// jumpers are the panes open, each of which jumps to a message of its own
// channel where it is.
export const jumpers = new Set();

// takeJump hands a pane that opens the jump that waits, and forgets it,
// whether or not it was that pane's.
export function takeJump() {
    const jump = pendingJump;
    pendingJump = null;
    return jump;
}

// openAt has the pane showing a den's channel jump to a message, or to its
// newest with none, or the next one that opens on it.
export function openAt(denID, channelID, messageID) {
    for (const jump of jumpers) {
        if (jump(denID, channelID, messageID)) return;
    }
    pendingJump = { denID, channelID, messageID };
}

// NEW_ROOM is how far under the list's top a jump to the New line puts the
// first unread row, in px: room for the line over it, and a row's end
// above that. The bar over unread goes in the jump's own draw, so the
// list's top is its box's by then.
export const NEW_ROOM = 56;

// places holds where the member left each channel, DM and notes, by a key
// of its pane's: the topmost row in view, as an anchor. It's the page's
// memory, as a draft is, and written nowhere.
const places = new Map();

// keeps says whether a pane keeps a place, by its keys, one a thread: a
// channel's does, and a conversation's of one thread. One of several
// dens' threads keeps none: the page around a row is one den's to answer,
// and would hold the other dens' threads back until it came.
const keeps = (keys) => keys.length === 1;

// keepPlace keeps the place a pane is left at under its key, or forgets
// what its keys held: with none, as a pane left at its newest, which
// opens there, and for a pane that keeps no place, so what one of its
// threads kept alone doesn't come back once it's alone again.
export function keepPlace(keys, place) {
    for (const key of keys) {
        if (place && keeps(keys)) places.set(key, place);
        else places.delete(key);
    }
}

// forgetPlaces forgets every place kept.
export function forgetPlaces() {
    places.clear();
}

// opensAt is where a pane opens, the one rule for a channel's and a
// conversation's. A link's or a notification's message comes first, as
// jump; one that asked for the pane's newest, as a channel's link does,
// gets that; and with nothing asked the pane opens at place, where the
// member left it, or at its newest, with none kept or where it keeps
// none. keys name the pane's threads, and ours says whether a den's
// channel is the pane's.
export function opensAt(keys, ours) {
    const asked = takeJump();
    if (asked && ours(asked.denID, asked.channelID)) return asked.messageID ? { jump: asked } : {};
    const place = keeps(keys) ? places.get(keys[0]) : undefined;
    return place ? { place } : {};
}

// asSent is a message waiting to go as its row will show it once it's
// sent, for continues and the row: the member's own, at the time it was
// sent from here, never before own, the row over it in its den's thread,
// as that den's clock won't put it, and disappearing after lasts seconds
// where its DM's do. Another den's row is by another clock, and lends it
// no time.
export function asSent(p, me, lasts, own) {
    const at = Math.max(p.at || 0, own?.created_at || 0);
    return { author_id: me, created_at: at, text: p.text, reply_to: p.reply_to || '', expires_at: lasts ? at + lasts * 1000 : 0 };
}

// unreadOf is what a channel's bar over unread goes by, of its run and
// the read position it opened at, divider. lies is where the New line
// does: 'drawn' in the run, over the row uid; 'above' what's loaded, the
// run starting past the read position with more before it; 'below' it;
// or '' with none. count is the messages of others the run holds past the
// read position, more whether others lie beyond it, and since when the
// first was sent, where it's known. hidden holds the IDs of the messages
// drawn as hidden, which aren't counted.
export function unreadOf(list, divider, me, hidden = new Set()) {
    const none = { lies: '', uid: '', count: 0, more: false, since: 0 };
    const ms = list.messages;
    if (!divider || !list.loaded || !ms.length) return none;
    const at = ms.findIndex((m) => compareIds(m.id, divider) > 0);
    if (at < 0) return { ...none, lies: list.hasNewer ? 'below' : '' };
    const others = ms.slice(at).filter((m) => m.author_id !== me && !hidden.has(m.id));
    const count = others.length;
    if (at === 0 && list.hasOlder) return { ...none, lies: 'above', count, more: true };
    if (ms[at].author_id === me) return none;
    return { lies: 'drawn', uid: ms[at].id, count, more: list.hasNewer, since: (others[0] || ms[at]).created_at };
}

// continues says whether a message shows under the name of the one before
// it, as a run's later message: by the same author, on the same day,
// within GROUP_GAP, not a reply, disappearing after the same time, which
// a run's header shows, and with no line between them; in Compact never,
// as each message shows its own name.
export function continues(prev, m, line, between = false) {
    return !line && !between && !!prev && prev.author_id === m.author_id && !m.reply_to && !m.reply_ref && m.created_at - prev.created_at < GROUP_GAP &&
        new Date(prev.created_at).toDateString() === new Date(m.created_at).toDateString() && lasts(prev) === lasts(m);
}

// lasts is how long a message lasts before it disappears, 0 for always.
const lasts = (m) => (m.expires_at ? m.expires_at - m.created_at : 0);

// viewed is what the viewer shows from a message: its images, and which,
// but for spoilers still covered.
export function viewed(m, file, covered = new Set()) {
    const files = (m.attachments || []).filter((f) => attachmentKind(f) === 'image' && !covered.has(f.id));
    const index = files.findIndex((f) => f.id === file.id);
    return index < 0 ? null : { message: m.id, at: placeOf(m), files, index };
}

// editable says whether a member may edit a message and tick its tasks:
// its author, or another it names, while it opens, and unless it's a poll
// or a forward.
export function editable(m, me) {
    return !m.locked && !m.poll && !m.forwarded && (m.author_id === me.id || (m.editors || []).includes(me.id));
}

// dividerAt is where a channel's New divider goes, as the channel opens:
// after the read position when messages came after it, and nowhere when
// none did, so messages that arrive while it's open get none.
export function dividerAt(readPosition, lastMessage) {
    return readPosition && compareIds(lastMessage, readPosition) > 0 ? readPosition : '';
}

// readTarget is the message ID to mark read up to once the newest end of
// a channel is on screen, or '' when nothing past readUpTo waits. Taking
// the newer of the loaded tail and the read state's last_message_id clears
// an older den's unread mark even when its newest message was deleted
// before the channel opened, leaving older messages or none at all.
export function readTarget(list, readUpTo, lastMessage) {
    if (!list.loaded || list.hasNewer) return '';
    const tail = list.messages.length ? list.messages[list.messages.length - 1].id : '';
    const last = compareIds(lastMessage, tail) > 0 ? lastMessage : tail;
    return compareIds(last, readUpTo) > 0 ? last : '';
}

// NOT_THERE is what a quote's jump says where its den lists another message
// under the ID the quote names, or none.
export const NOT_THERE = "The original message isn't where this den lists it.";

// NOT_SHOWN is what a jump to a message that came says where the run still
// can't show it, as beside a den whose times hold the other dens' rows back,
// and what the way back to a place says where its row is gone.
export const NOT_SHOWN = "That message couldn't be shown here.";

// isRow says whether el is the row a uid names: a message's, or the line of
// a hidden run that holds it, whose uids name every message of the run, as
// a page can put one before the run's first.
export const isRow = (el, uid) => el.dataset.uid === uid || !!el.dataset.uids?.split(' ').includes(uid);

// rowsIn lists the rows a list lays out, each named by its uid.
export function rowsIn(box) {
    return [...box.querySelectorAll('[data-uid]')];
}

// topRow is the topmost row in view and where it sits, as an anchor that
// keeps it there as rows around it come and go, or null; skip passes over
// rows that are about to go. Rows lie in order down the list, so the first
// to reach into view is found by halving: a pane asks at each scroll.
// over is how tall the bar over unread stands, between the list's place
// and its box: a row sits by the place's top, which the bar doesn't move,
// so an anchor holds its row where it is on screen as the bar comes and
// goes.
export function topRow(box, skip, over = 0) {
    const top = box.getBoundingClientRect().top;
    const rows = rowsIn(box);
    let lo = 0;
    let hi = rows.length;
    while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (rows[mid].getBoundingClientRect().bottom > top) hi = mid;
        else lo = mid + 1;
    }
    for (const el of rows.slice(lo)) {
        if (!skip?.(el)) return { uid: el.dataset.uid, offset: el.getBoundingClientRect().top - top + over };
    }
    return null;
}

// placeAnchor scrolls a list to an anchor: its end, a row back where it sat,
// or a row a jump centers. The list scrolls itself, not what holds it:
// scrollIntoView can move the phone layout's row of panes too, in Firefox.
// A row is found by walking the rows, so no uid is read as a selector. It
// goes back by the top of the list's place, over above the box's (see
// topRow).
export function placeAnchor(box, a, over = 0) {
    if (a.bottom) {
        box.scrollTop = box.scrollHeight;
        return;
    }
    const want = a.uid || a.jump;
    const el = rowsIn(box).find((x) => isRow(x, want));
    if (!el) return;
    const centered = a.jump ? (box.clientHeight - el.offsetHeight) / 2 : a.offset - over;
    box.scrollTop += el.getBoundingClientRect().top - box.getBoundingClientRect().top - centered;
}

// farRows finds where a list's run reaches more than SCREENS screens beyond
// what's shown, by its rows as they're laid out: those are what a growing
// run gives up first.
export function farRows(box) {
    const view = box.getBoundingClientRect();
    const rows = rowsIn(box).map((el) => {
        const r = el.getBoundingClientRect();
        return { id: el.dataset.uid, top: r.top, bottom: r.bottom };
    });
    return farIds(rows, view.top, view.bottom, SCREENS * box.clientHeight);
}

// pageFor is how many messages the page beyond an end ("older" or "newer")
// asks for, by how tall the rows nearest that end are.
export function pageFor(box, end) {
    const rows = rowsIn(box);
    const near = end === 'older' ? rows.slice(0, 20) : rows.slice(-20);
    const height = near.reduce((sum, el) => sum + el.getBoundingClientRect().height, 0) / near.length;
    return pageSize(height, box.clientHeight);
}

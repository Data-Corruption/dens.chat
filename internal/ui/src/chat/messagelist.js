// What a channel's pane and a conversation's share of a message list, with
// no drawing: where a row sits and how the list is scrolled to it, which
// rows lie far from the view, what a message allows, where New goes and
// what to mark read, and the panes' way to be told to jump to a message.

import { attachmentKind, placeOf } from './files.jsx';
import { compareIds } from '../core/ids.js';
import { SCREENS, farIds, pageSize } from '../core/paging.js';

export const EDGE = 600; // px from an end at which the next page loads
export const READ_EVERY = 2000; // ms between read position updates
const GROUP_GAP = 5 * 60 * 1000;
// DUE_WAIT is the longest the list waits to look again for messages whose
// time to disappear came, well within what a timer holds.
export const DUE_WAIT = 24 * 60 * 60 * 1000;

// fileKey names a file the member is getting ready to send, among every
// pane's.
let nextKey = 1;
export function fileKey() {
    return nextKey++;
}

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
// can't show it, as beside a den whose times hold the other dens' rows back.
export const NOT_SHOWN = "That message couldn't be shown here.";

// rowsIn lists the rows a list lays out, each named by its uid.
export function rowsIn(box) {
    return [...box.querySelectorAll('[data-uid]')];
}

// topRow is the topmost row in view and where it sits, as an anchor that
// keeps it there as rows around it come and go, or null; skip passes over
// rows that are about to go.
export function topRow(box, skip) {
    const top = box.getBoundingClientRect().top;
    for (const el of rowsIn(box)) {
        if (skip?.(el)) continue;
        const rect = el.getBoundingClientRect();
        if (rect.bottom > top) return { uid: el.dataset.uid, offset: rect.top - top };
    }
    return null;
}

// placeAnchor scrolls a list to an anchor: its end, a row back where it sat,
// or a row a jump centers. The list scrolls itself, not what holds it:
// scrollIntoView can move the phone layout's row of panes too, in Firefox.
// A row is found by walking the rows, so no uid is read as a selector.
export function placeAnchor(box, a) {
    if (a.bottom) {
        box.scrollTop = box.scrollHeight;
        return;
    }
    const want = a.uid || a.jump;
    const el = rowsIn(box).find((x) => x.dataset.uid === want);
    if (!el) return;
    const centered = a.jump ? (box.clientHeight - el.offsetHeight) / 2 : a.offset;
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

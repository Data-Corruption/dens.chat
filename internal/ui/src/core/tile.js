// A den's tile on the rail, worked out without drawing it, from the den's
// row in the dens list: its letters where it has no icon, its marks, its
// words for a screen reader and for its tip, its menu, and where the arrow
// keys go. Everything a den names here is hostile, and none of it is proof
// of which den a tile is: the label and the tip say its address's host.

import { inOrder } from '../chat/lists.js';
import { leaveOffer } from './offline.js';

// isGone says a den let this device go, or its member: what the service
// still holds of it is from before, and nothing in it opens.
export const isGone = (den) => den.state === 'revoked' || den.state === 'removed';

const LETTER = /^[\p{L}\p{Nd}]$/u;
// A digit under a keycap is an emoji's.
const KEYCAP = /[0-9#*]️?⃣/g;

// tileLetters are a tile's, where its den has no icon: the first two
// letters or digits of its name, as written, with everything else passed
// over, marks, emoji, punctuation and what steers the direction of text
// among them; '' for a name with none. A letter written as a base and a
// mark that make one letter counts as that letter; a mark that makes none
// goes, so a stack of them can't run out of the tile.
export function tileLetters(name) {
    if (typeof name !== 'string') return '';
    const out = [];
    for (const ch of name.normalize('NFC').replace(KEYCAP, '')) {
        if (!LETTER.test(ch)) continue;
        out.push(ch);
        if (out.length === 2) break;
    }
    return out.join('');
}

const ID = /^[0-9]{1,32}$/;
const DEN = /^[A-Za-z0-9_-]+$/;

// tileIcon is the address of a den's icon, a file of the den's this device
// keeps, or '' with none: an ID goes into an address only in its own
// shape.
export function tileIcon(den) {
    const ok = typeof den.icon === 'string' && ID.test(den.icon) && typeof den.den_id === 'string' && DEN.test(den.den_id);
    return ok ? `/api/dens/${den.den_id}/files/${den.icon}` : '';
}

const count = (n) => (Number.isSafeInteger(n) && n > 0 ? n : 0);

// tileMarks are what a tile says waits in its den, by the list's counts:
// the mentions in its channels, whether any channel is unread, and how
// many are in its calls while it's connected. A DM counts on the DMs slot
// alone, so the DMs' part comes off each; a den that let this device go
// has nothing to read.
export function tileMarks(den) {
    const live = !isGone(den);
    return {
        mentions: live ? Math.max(0, count(den.mentions) - count(den.dm_mentions)) : 0,
        unread: live && count(den.unread) - count(den.dm_unread) > 0,
        calls: den.state === 'connected' ? count(den.in_calls) : 0,
    };
}

// slotCount is the DMs slot's: the messages waiting in DMs across the
// dens whose DMs the list holds.
export function slotCount(dens) {
    return dens.reduce((n, d) => n + (isGone(d) ? 0 : count(d.dm_mentions)), 0);
}

// shownCount is a count as a tile's badge has room for it.
export const shownCount = (n) => (n > 99 ? '99+' : String(n));

// STATES are the dot and the words for a den that isn't connected.
const STATES = {
    connecting: { dot: 'bg-info', words: 'Connecting' },
    offline: { dot: 'bg-warning', words: 'Offline' },
    revoked: { dot: 'bg-error', words: 'Signed out' },
    removed: { dot: 'bg-error', words: 'Not a member' },
};

// tileState is how a den that isn't connected shows, or null for one that
// is.
export function tileState(den) {
    if (den.state === 'connected') return null;
    return STATES[den.state] || { dot: 'bg-base-content/40', words: String(den.state || 'Not connected') };
}

// hostOf is an address's host, or the address where it doesn't read as
// one.
export function hostOf(url) {
    try {
        return new URL(url).host;
    } catch {
        return typeof url === 'string' ? url : '';
    }
}

const ROLES = { owner: 'Owner', moderator: 'Moderator', member: 'Member' };

// whoThere says who the member is in a den, and that this computer hosts
// it.
export function whoThere(den) {
    const who = isGone(den) ? `@${den.username}` : `Signed in as ${den.display_name} · ${ROLES[den.role] || den.role}`;
    return den.own ? `${who} · Hosted here` : who;
}

// tileLabel names a tile for a screen reader: the den's name first, then
// its address's host, what waits there and how it stands.
export function tileLabel(den) {
    const marks = tileMarks(den);
    return [
        den.name, hostOf(den.url),
        marks.mentions > 0 ? (marks.mentions === 1 ? '1 mention' : `${marks.mentions} mentions`) : marks.unread && 'unread',
        marks.calls > 0 && `${marks.calls} in calls`,
        tileState(den)?.words,
    ].filter(Boolean).join(', ');
}

// tileCalls is who is in each of a den's calls, by channel in the list's
// order, from the den's state while it's connected: the calls kept from
// before a drop are stale.
export function tileCalls(view) {
    if (view?.state !== 'connected') return [];
    const names = new Map(view.members.map((m) => [m.id, m.display_name]));
    const calls = new Map((view.calls || []).map((c) => [c.channel_id, c]));
    return inOrder(view).filter((c) => calls.get(c.id)?.members?.length > 0).map((c) => ({
        id: c.id, channel: c.name, members: calls.get(c.id).members.map((m) => names.get(m.id) || 'Someone'),
    }));
}

// tileMenu lists what a tile's menu holds, each also in the den's name
// menu or its pane, under the same words: Mark all as read, where the
// den's state, view, says the den does it, disabled with nothing unread;
// Manage; Add a device; Move up and Move down, by moves, what they'd send
// or null at that end, where there's more than one den; and last the ways
// out, but on the den this computer hosts: Sign out, disabled while the
// den can't hear it, and Leave den, whose dialog says what it can do for a
// den that can't be reached, and which its owner has only then. A den that let this device
// go has the way back in, where signing in again can be, and the way out.
export function tileMenu(den, view, moves = { up: null, down: null }) {
    const places = moves.up || moves.down ? [
        { key: 'up', label: 'Move up', icon: 'up', disabled: !moves.up },
        { key: 'down', label: 'Move down', icon: 'down', disabled: !moves.down },
    ] : [];
    if (isGone(den)) {
        return [
            ...places,
            ...(den.state === 'revoked' ? [{ key: 'signin', label: 'Sign in again', icon: 'reset' }] : []),
            { key: 'forget', label: 'Remove from this device', icon: 'delete', danger: true },
        ];
    }
    return [
        ...(view?.read_all ? [{ key: 'read', label: 'Mark all as read', icon: 'read', disabled: count(den.unread) === 0 }] : []),
        { key: 'manage', label: 'Manage', icon: 'settings' },
        { key: 'device', label: 'Add a device', icon: 'device' },
        ...places,
        ...(den.own ? [] : [{ key: 'signout', label: 'Sign out', icon: 'leave', danger: true, disabled: den.state !== 'connected' }]),
        ...(leaveOffer(den) ? [{ key: 'leave', label: 'Leave den', icon: 'delete', danger: true }] : []),
    ];
}

// railStep is the stop an arrow key, Home or End moves to from at, among
// the rail's stops in order, the ends holding; null for any other key.
export function railStep(stops, at, key) {
    const from = stops.indexOf(at);
    const to = { ArrowDown: from + 1, ArrowUp: from - 1, Home: 0, End: stops.length - 1 }[key];
    if (to === undefined || !stops.length) return null;
    return stops[Math.max(0, Math.min(stops.length - 1, to))];
}

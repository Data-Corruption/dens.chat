// One conversation over several dens' threads: each den keeps a part, a
// contiguous stretch of its own thread, paged by its own IDs, and the run
// shown is those parts merged by time. A den's IDs say nothing at another
// den and repeat there, so a row is named by its den and its ID together,
// and placed by its den's clock. It's kept apart from the list, as
// paging.js is, so the page's tests check it without a browser.
//
// A part is paging.js's run for one den, with how far it's known whole:
// low and high, the place of its oldest and newest rows as they landed,
// which a delete leaves where they were. Nothing shows past a part's low
// or high while its den has more that way: another den's rows out there
// may have this den's between them. Those rows are held, hidden, until the
// den that lags is paged up to them. from and to cut the run shown inside
// that, as a cut at WINDOW leaves it. A part whose den hasn't answered
// holds nothing and bounds nothing: the other dens' rows show without it
// until its page joins them.
//
// The one exception is the pin, the message a jump went to: while the run
// holds it, a part whose edge lies past it on its side doesn't bound the
// run that way, so the message shows whatever any den answers. A den
// chooses its rows' times and what it says lies beyond them, and only
// this keeps a den from hiding the message the member asked for.

import { compareIds } from './ids.js';
import { REACTIONS, WINDOW, mergeIn, withDelete, withExpired, withUpdate } from './paging.js';
import { POLLS, withPoll } from '../chat/polls.js';
import { withReaction } from '../chat/reactions.js';

const UNSTUCK = { older: '', newer: '' };

// uidOf names a row among every den's.
export const uidOf = (den, id) => `${den}/${id}`;

// tag marks a message with its den, as every row of a merged run is.
export function tag(den, m) {
    return m.den === den && m.uid === uidOf(den, m.id) ? m : { ...m, den, uid: uidOf(den, m.id) };
}

// tidied is a page's rows in ID order, each ID once, tagged: a den's part
// pages by its IDs, whatever order its den gave them in.
function tidied(den, rows) {
    const seen = new Set();
    return rows.filter((m) => !seen.has(m.id) && seen.add(m.id)).sort((a, b) => compareIds(a.id, b.id)).map((m) => tag(den, m));
}

// A part is loaded once its den answered or failed, and paged once a page
// of its came in. base is the place a row kept past a cut had, which rows
// cut away gave it: a row keeps its place however much of what came before
// it the part still holds. seen is the newest of its rows that showed and
// a cut from the top has taken out of the run: the member read past them.
const emptyPart = (den) => ({
    den, messages: [], hasOlder: false, hasNewer: false, loaded: false, paged: false, low: null, high: null, stuck: UNSTUCK, base: null, seen: '',
});

// emptyRun is the run before any den's page landed. The order of dens is
// the order rows placed in the same millisecond show in.
export function emptyRun(dens) {
    return { parts: dens.map(emptyPart), from: null, to: null, pin: null };
}

// A row's place: its den's time, never earlier than the row before it in
// its den, so a den whose clock was set back keeps its own order; then its
// den, then its ID.
function cmp(a, b) {
    return a.at - b.at || a.k - b.k || compareIds(a.id, b.id);
}

const placeOf = (r) => ({ at: r.at, k: r.k, id: r.id });

// placed lists a part's rows with their places, and held every part's, in
// order.
function placed(p, k) {
    let at = -Infinity;
    return p.messages.map((m) => {
        at = Math.max(at, m.created_at);
        if (p.base && m.id === p.base.id) at = Math.max(at, p.base.at);
        return { at, k, id: m.id, m };
    });
}

// based is a part after rows before its first were taken out, its new
// first row keeping the place it had.
function based(p, k, next) {
    const first = next.messages[0];
    if (!first || first.id === p.messages[0]?.id) return next;
    const was = placed(p, k).find((r) => r.id === first.id);
    return was ? { ...next, base: { id: first.id, at: was.at } } : next;
}

// replaced moves the run's places of a den's rows to where its part now
// places them, after older rows landed before them, which can lift the
// places of the rows after them where its den's clock was set back.
function replaced(run, k) {
    const rows = placed(run.parts[k], k);
    const at = (pl) => {
        if (!pl || pl.k !== k) return pl;
        const r = rows.find((x) => x.id === pl.id);
        return r ? { ...pl, at: r.at } : pl;
    };
    const p = run.parts[k];
    const high = p.high && rows.find((x) => x.id === p.high.id);
    const parts = high ? run.parts.map((q, i) => (i === k ? { ...q, high: { at: high.at, id: high.id } } : q)) : run.parts;
    return { ...run, parts, from: at(run.from), to: at(run.to) };
}

function held(run) {
    return run.parts.flatMap(placed).sort(cmp);
}

const indexOf = (run, den) => run.parts.findIndex((p) => p.den === den);

// pinAt is the place of the pinned row, while its den's part holds it.
function pinAt(run) {
    if (!run.pin) return null;
    const k = indexOf(run, run.pin.den);
    const r = k < 0 ? null : placed(run.parts[k], k).find((x) => x.id === run.pin.id);
    return r ? placeOf(r) : null;
}

const pagesOlder = (p) => p.hasOlder && !p.stuck.older && !!p.low;
const pagesNewer = (p) => p.hasNewer && !p.stuck.newer && !!p.high;

// past says a part bounds the run on the far side of the pin, where it
// counts for nothing: its oldest row placed after the pin, or its newest
// before it.
const pastOlder = (p, k, pin) => !!pin && pagesOlder(p) && cmp({ ...p.low, k }, pin) > 0;
const pastNewer = (p, k, pin) => !!pin && pagesNewer(p) && cmp({ ...p.high, k }, pin) < 0;

// edges finds how far the parts let the run reach: floor, the latest low
// among the parts with more before it, and ceil, the earliest high among
// those with more after, leaving out those past the pin.
function edges(run, pin) {
    let floor = null;
    let ceil = null;
    run.parts.forEach((p, k) => {
        if (pagesOlder(p) && !pastOlder(p, k, pin) && (!floor || cmp({ ...p.low, k }, floor) > 0)) floor = { ...p.low, k };
        if (pagesNewer(p) && !pastNewer(p, k, pin) && (!ceil || cmp({ ...p.high, k }, ceil) < 0)) ceil = { ...p.high, k };
    });
    return { floor, ceil };
}

// derive splits what's held into the rows shown and those hidden at each
// end.
function derive(run) {
    const pin = pinAt(run);
    const { floor, ceil } = edges(run, pin);
    const lo = floor && run.from ? (cmp(floor, run.from) > 0 ? floor : run.from) : floor || run.from;
    const hi = ceil && run.to ? (cmp(ceil, run.to) < 0 ? ceil : run.to) : ceil || run.to;
    const shown = [];
    const older = [];
    const newer = [];
    for (const r of held(run)) {
        if (lo && cmp(r, lo) < 0) older.push(r);
        else if (hi && cmp(r, hi) > 0) newer.push(r);
        else shown.push(r);
    }
    return { shown, older, newer, floor, ceil, pin };
}

// attached says the run holds the newest: nothing is hidden after it and
// no den that bounds it has more after its part.
function attached(run, d = derive(run)) {
    return !d.newer.length && !run.parts.some((p, k) => pagesNewer(p) && !pastNewer(p, k, d.pin));
}

// view is the run as the list shows it, in paging.js's shape: hasOlder and
// hasNewer say a load that way would bring more, from a den or from what's
// hidden. A den still waiting for its first page is in neither: it joins
// by itself, and the start of the conversation isn't known while one
// waits. loaded is true once any den's page is in, or every den failed.
// stuck lists the dens that can't be paged a way they have more, and why
// says why for each: an offline den past what this device kept (its
// error), 'empty', 'unmoved', 'failed', or 'unreached', a part past the
// pin. failed says why for each den that gave no first page. times holds
// each row's placed time, beside messages, and dens the order of dens,
// for placing lines among the rows. pin is the pinned row's uid, or null.
export function view(run) {
    const d = derive(run);
    const why = { older: {}, newer: {} };
    run.parts.forEach((p, k) => {
        why.older[p.den] = p.stuck.older || (pastOlder(p, k, d.pin) ? 'unreached' : '');
        why.newer[p.den] = p.stuck.newer || (pastNewer(p, k, d.pin) ? 'unreached' : '');
    });
    for (const side of ['older', 'newer']) for (const den of Object.keys(why[side])) if (!why[side][den]) delete why[side][den];
    return {
        messages: d.shown.map((r) => r.m),
        times: d.shown.map((r) => r.at),
        dens: run.parts.map((p) => p.den),
        loaded: run.parts.some((p) => p.paged) || (run.parts.length > 0 && run.parts.every((p) => p.loaded)),
        hasOlder: d.older.length > 0 || run.parts.some((p, k) => pagesOlder(p) && !pastOlder(p, k, d.pin)),
        hasNewer: d.newer.length > 0 || run.parts.some((p, k) => pagesNewer(p) && !pastNewer(p, k, d.pin)),
        hidden: { older: d.older.length, newer: d.newer.length },
        held: d.shown.length + d.older.length + d.newer.length,
        stuck: { older: Object.keys(why.older), newer: Object.keys(why.newer) },
        why,
        waiting: run.parts.filter((p) => !p.loaded).map((p) => p.den),
        pin: d.pin ? uidOf(run.pin.den, run.pin.id) : null,
        failed: Object.fromEntries(run.parts.filter((p) => p.loaded && !p.paged).map((p) => [p.den, p.stuck.older || p.stuck.newer])),
    };
}

function partFrom(den, k, got) {
    if (!got) return emptyPart(den);
    if (!got.page) {
        const why = got.error || 'unavailable';
        return { ...emptyPart(den), loaded: true, stuck: { older: why, newer: why } };
    }
    const p = { ...emptyPart(den), messages: tidied(den, got.page.messages), hasOlder: !!got.page.has_older, hasNewer: !!got.page.has_newer, loaded: true, paged: true };
    const rows = placed(p, k);
    if (rows.length) {
        p.low = { at: rows[0].at, id: rows[0].id };
        p.high = { at: rows[rows.length - 1].at, id: rows[rows.length - 1].id };
    } else if (p.hasOlder || p.hasNewer) {
        // A page that holds nothing, of a thread that has more, leaves
        // nothing to ask before or after.
        p.stuck = { older: p.hasOlder ? 'empty' : '', newer: p.hasNewer ? 'empty' : '' };
    }
    return p;
}

// fromPages is the run a page from each den makes: their newest, or, for a
// jump, the page of each around one time. got[i] is { page } for the den
// at i, { error } where it gave none, or nothing where it hasn't answered
// yet.
export function fromPages(dens, got) {
    return { parts: dens.map((den, k) => partFrom(den, k, got[k])), from: null, to: null, pin: null };
}

// kept drops the pin once its row is gone from the run, deleted or cut
// away: it doesn't come back with the row.
function kept(run) {
    return run.pin && !pinAt(run) ? { ...run, pin: null } : run;
}

function withPart(run, k, change) {
    return kept({ ...run, parts: run.parts.map((p, i) => (i === k ? change(p) : p)) });
}

// withPin pins the run to a den's row, as a jump does: the run shows it
// for as long as it holds it.
export function withPin(run, den, id) {
    return kept({ ...run, pin: { den, id } });
}

// landed puts a page into its den's part, at its older or newer end. A
// page that takes the part to no lower ID that way, or no higher, as the
// same page given again, stops the part bounding the run that way:
// otherwise a den could keep the other dens' rows hidden for as long as it
// answers. Time plays no part in it: a den whose clock was set back, or
// runs ahead, has rows whose times go the other way to its IDs.
function landed(run, k, page, side) {
    return withPart(run, k, (p) => {
        const rows = tidied(p.den, page.messages);
        const stuck = { ...p.stuck };
        const next = { ...p, stuck };
        if (side === 'older') {
            next.messages = mergeIn(rows, p.messages);
            next.hasOlder = !!page.has_older;
            stuck.older = !rows.length && page.has_older ? 'empty' : '';
        } else {
            next.messages = mergeIn(p.messages, rows);
            next.hasNewer = !!page.has_newer;
            stuck.newer = !rows.length && page.has_newer ? 'empty' : '';
        }
        const all = placed(next, k);
        if (!rows.length || !all.length) return next;
        const first = { at: all[0].at, id: all[0].id };
        const last = { at: all[all.length - 1].at, id: all[all.length - 1].id };
        if (side === 'older') {
            const moved = !p.low || compareIds(first.id, p.low.id) < 0;
            if (moved) next.low = first;
            else if (next.hasOlder) stuck.older = 'unmoved';
            if (!p.high) next.high = last;
        } else {
            const moved = !p.high || compareIds(last.id, p.high.id) > 0;
            if (moved) next.high = last;
            else if (next.hasNewer) stuck.newer = 'unmoved';
            if (!p.low) next.low = first;
        }
        return next;
    });
}

// pinned keeps the run shown as it is, at the end named, while what bounds
// it changes: what then lies past it waits, hidden, for the next load to
// show and cut, so the run never grows but by a load.
function pinned(run, side) {
    const { shown } = derive(run);
    if (!shown.length) return run;
    return side === 'older' ? { ...run, from: placeOf(shown[0]) } : { ...run, to: placeOf(shown[shown.length - 1]) };
}

// failed marks a den that gave no page one way, as an offline den past
// what this device kept: the run goes on without it that way.
export function failed(run, den, side, why) {
    const k = indexOf(run, den);
    if (k < 0) return run;
    return withPart(pinned(run, side), k, (p) => ({ ...p, loaded: true, stuck: { ...p.stuck, [side]: why || 'unavailable' } }));
}

// olderStep says what bringing older rows into view takes next: nothing
// but showing rows held hidden ({ reveal }), a page from one den before
// one of its IDs ({ den, before }), or null when nothing older is left.
// The den asked is the one that holds the run back, so a dense thread
// beside a sparse one is paged as often as it would be alone.
export function olderStep(run) {
    const d = derive(run);
    if (d.older.some((r) => !d.floor || cmp(r, d.floor) >= 0)) return { reveal: true };
    if (!d.floor) return null;
    return { den: run.parts[d.floor.k].den, before: d.floor.id };
}

export function newerStep(run) {
    const d = derive(run);
    if (d.newer.some((r) => !d.ceil || cmp(r, d.ceil) <= 0)) return { reveal: true };
    if (!d.ceil) return null;
    return { den: run.parts[d.ceil.k].den, after: d.ceil.id };
}

// endOf marks the row shown at one end of the run, by its den rather than
// its place in the list of dens, which a den joining or leaving moves.
export function endOf(run, side) {
    const { shown } = derive(run);
    const r = side === 'older' ? shown[0] : shown[shown.length - 1];
    return r ? { at: r.at, den: run.parts[r.k].den, id: r.id } : null;
}

// beyond counts the rows shown past a mark endOf made, at its end. The row
// it marked may be gone since: its place still divides the run.
export function beyond(run, side, mark) {
    const { shown } = derive(run);
    if (!mark) return shown.length;
    const at = { at: mark.at, k: indexOf(run, mark.den), id: mark.id };
    return shown.filter((r) => (side === 'older' ? cmp(r, at) < 0 : cmp(r, at) > 0)).length;
}

// withOlder adds a den's page from before its part, if one came, shows up
// to n more rows above the run, and cuts the run from below as paging.js's
// withOlder does: at below, a row's uid, and down to WINDOW. A den keeps
// its first row past the cut, hidden: it's what the den is next asked
// after, and the proof that nothing of its lies between.
export function withOlder(run, got, n, below) {
    const top = derive(run).shown[0];
    if (got) run = replaced(landed(run, indexOf(run, got.den), got.page, 'older'), indexOf(run, got.den));
    const open = derive({ ...run, from: null });
    const safe = top ? open.shown.filter((r) => cmp(r, top) < 0) : open.shown;
    const count = Math.max(1, Math.min(n, safe.length));
    run = { ...run, from: count < safe.length ? placeOf(safe[safe.length - count]) : null };
    return cutNewest(run, below);
}

// withNewer is withOlder the other way: a page from after a den's part,
// up to n more rows below the run, and a cut from above, at above and down
// to WINDOW. A run with nothing left after it is attached to the live
// tail.
export function withNewer(run, got, n, above) {
    const d = derive(run);
    const bottom = d.shown[d.shown.length - 1];
    if (got) run = landed(run, indexOf(run, got.den), got.page, 'newer');
    const open = derive({ ...run, to: null });
    const safe = bottom ? open.shown.filter((r) => cmp(r, bottom) > 0) : open.shown;
    const count = Math.max(1, Math.min(n, safe.length));
    run = { ...run, to: count < safe.length ? placeOf(safe[count - 1]) : null };
    return cutOldest(run, above);
}

// cutNewest and cutOldest keep the pinned row where it lies within WINDOW
// of the end they keep: only a member who moved further than that from it
// takes it out of the window.
function cutNewest(run, below) {
    const { shown, pin } = derive(run);
    let keep = shown.length;
    if (below) {
        const i = shown.findIndex((r) => r.m.uid === below);
        if (i > 0) keep = i;
    }
    keep = Math.min(keep, WINDOW);
    const at = pin ? shown.findIndex((r) => cmp(r, pin) === 0) : -1;
    if (at >= keep && at < WINDOW) keep = at + 1;
    if (keep >= shown.length) return run;
    const c = placeOf(shown[keep - 1]);
    const parts = run.parts.map((p, k) => {
        const rows = placed(p, k);
        const past = rows.findIndex((r) => cmp(r, c) > 0);
        if (past < 0 || past === rows.length - 1) return p;
        return {
            ...p, messages: p.messages.slice(0, past + 1), hasNewer: true, high: { at: rows[past].at, id: rows[past].id },
            stuck: { ...p.stuck, newer: '' },
        };
    });
    // A pinned row cut away has left the window, though its part may keep
    // it as the row past the cut.
    return kept({ ...run, parts, to: c, pin: pin && cmp(pin, c) > 0 ? null : run.pin });
}

function cutOldest(run, above) {
    const { shown, pin } = derive(run);
    let start = 0;
    if (above) {
        const i = shown.findIndex((r) => r.m.uid === above);
        if (i >= 0 && i < shown.length - 1) start = i + 1;
    }
    start = Math.max(start, shown.length - WINDOW);
    const at = pin ? shown.findIndex((r) => cmp(r, pin) === 0) : -1;
    if (at >= 0 && at < start && at >= shown.length - WINDOW) start = at;
    if (start <= 0) return run;
    const c = placeOf(shown[start]);
    const parts = run.parts.map((p, k) => {
        const rows = placed(p, k);
        let before = -1;
        for (let i = 0; i < rows.length && cmp(rows[i], c) < 0; i++) before = i;
        let seen = p.seen;
        for (const r of shown) if (r.k === k && cmp(r, c) < 0 && compareIds(r.id, seen) > 0) seen = r.id;
        if (before <= 0) return seen === p.seen ? p : { ...p, seen };
        // The row kept before the cut keeps the place it had, though the
        // rows that gave it that place go.
        const messages = p.messages.slice(before);
        const first = { at: rows[before].at, id: rows[before].id };
        return { ...p, messages, base: first, seen, hasOlder: true, low: first, stuck: { ...p.stuck, older: '' } };
    });
    return kept({ ...run, parts, from: c, pin: pin && cmp(pin, c) < 0 ? null : run.pin });
}

// withCreated takes a new message from a den. A run attached to the live
// tail shows it where its den's clock puts it, which is the end only if no
// other den's clock runs ahead; follow says the list follows the newest,
// and the run then gives up its far end as paging.js's atTail does. A run
// let go of the tail, or a full one the member reads further up (full),
// stays as it is shown: the den keeps the message hidden if it holds
// nothing past the run yet, and otherwise only notes it has more. One that
// lands inside a full run shown so gives up the run's newest row, as the
// member reads further up; at the tail, the oldest. Only a message the list
// follows takes the pinned row, once it lies past the window.
// It returns the run and where the message went: 'shown', with below, the
// rows under it; 'hidden'; 'held', already in its part; or 'missed'.
export function withCreated(run, den, d, { follow = false, full = false, above = null } = {}) {
    const k = indexOf(run, den);
    const part = run.parts[k];
    if (!part?.loaded) return { run, placed: 'missed' };
    if (part.messages.some((m) => m.id === d.id)) return { run, placed: 'held' };
    if (part.hasNewer) return { run, placed: 'missed' };
    const before = derive(run);
    const tail = attached(run, before);
    const append = (r) => withPart(r, k, (p) => {
        const next = { ...p, messages: mergeIn(p.messages, [tag(den, d)]) };
        next.high = highOf(next, k);
        if (!next.low) next.low = next.high;
        return next;
    });
    const where = (r) => {
        const { shown } = derive(r);
        const at = shown.findIndex((x) => x.m.uid === uidOf(den, d.id));
        return at < 0 ? { run: r, placed: 'hidden' } : { run: r, placed: 'shown', below: shown.length - 1 - at };
    };
    const over = (r) => derive(r).shown.length > WINDOW;
    if (tail && (follow || !full)) {
        // Nothing lies past an attached run, so no cut holds it. Followed,
        // the run gives up its oldest, the pinned row with it once it lies
        // past the window; otherwise no cut takes the pinned row, and the
        // newest end goes instead.
        run = append({ ...run, to: null });
        if (follow) return where(cutOldest(run, above));
        if (!over(run)) return where(run);
        const cut = cutOldest(run, above);
        return where(run.pin && !cut.pin ? cutNewest(run, null) : cut);
    }
    // The run stays as shown: what's shown now ends where it ends.
    const last = before.shown[before.shown.length - 1];
    if (tail && last) run = { ...run, to: placeOf(last) };
    if (derive(run).newer.some((r) => r.k === k)) {
        return { run: withPart(run, k, (p) => ({ ...p, hasNewer: true })), placed: 'missed' };
    }
    run = append(run);
    if (!over(run)) return where(run);
    const cut = cutNewest(run, null);
    return where(run.pin && !cut.pin ? cutOldest(run, null) : cut);
}

function highOf(p, k) {
    const rows = placed(p, k);
    const last = rows[rows.length - 1];
    return last ? { at: last.at, id: last.id } : p.high;
}

// tagAll tags a part's rows after one of paging.js's changes, which may
// put in a row as the den or the pane gave it.
const tagAll = (den, p) => ({ ...p, messages: p.messages.map((m) => tag(den, m)) });

// withEvent applies a den's event to its part, and to no other: an ID in
// it, and a retention pass's through, are that den's alone.
export function withEvent(run, den, e) {
    const k = indexOf(run, den);
    if (k < 0 || !e.d) return run;
    const d = e.d;
    // A pass that took a den's oldest rows leaves it nothing older, which
    // frees what the other dens hold from before them.
    if (e.t === 'messages.expired') return withPart(pinned(run, 'older'), k, (p) => based(p, k, withExpired(p, d.through)));
    return withPart(run, k, (p) => {
        if (e.t === 'message.updated') return tagAll(den, withUpdate(p, tag(den, d)));
        if (e.t === 'message.deleted') return based(p, k, withDelete(p, d));
        if (REACTIONS.has(e.t)) return withReaction(p, e.t, d);
        if (POLLS.has(e.t)) return withPoll(p, e.t, d);
        return p;
    });
}

// changed applies fn, one of paging.js's changes to a run of one channel,
// to a den's part alone, for what the pane applies itself. What fn puts in
// comes out tagged with the den, as every row of the run is. fn changes
// the rows the part holds and adds none.
export function changed(run, den, fn) {
    const k = indexOf(run, den);
    if (k < 0) return run;
    return withPart(run, k, (p) => tagAll(den, fn(p)));
}

// aimOf is the time a den joining the run is asked around: the pinned
// row's, while the run holds one, so the den's page reaches it and bounds
// the run as every honest part does; else null where the run holds the
// newest, which the den's newest page joins, or shows nothing; and
// otherwise the time of the last row shown.
export function aimOf(run) {
    const d = derive(run);
    if (d.pin) return d.pin.at;
    if (attached(run, d) || !d.shown.length) return null;
    return d.shown[d.shown.length - 1].at;
}

// short says a den's newest page, joining a run that holds the newest,
// starts after the run's first row shown while its den has older: paged on
// back, it would hide none of what's shown.
export function short(run, den, page) {
    const k = indexOf(run, den);
    const d = derive(run);
    if (k < 0 || !d.shown.length || !page.has_older || !page.messages.length) return false;
    const rows = placed({ messages: tidied(den, page.messages) }, k);
    return cmp(rows[0], d.shown[0]) > 0;
}

// fits says whether a page of a den would land beside what's shown: one
// whose edges leave the pinned row shown, while the run holds one; else,
// where the run holds the newest, a newest page; and otherwise a page
// whose edges leave a row shown. One that doesn't would hide the tail, or
// every row shown, for rows of its den elsewhere.
export function fits(run, den, page) {
    const k = indexOf(run, den);
    if (k < 0) return false;
    const d = derive(run);
    const p = partFrom(den, k, { page });
    const leaves = (r) => !p.low || ((!p.hasOlder || cmp(r, { ...p.low, k }) >= 0) && (!p.hasNewer || cmp(r, { ...p.high, k }) <= 0));
    if (d.pin) return leaves(d.pin);
    if (attached(run, d)) return !page.has_newer;
    return !d.shown.length || d.shown.some(leaves);
}

// joined puts the first page of a den that answered after the run showed,
// or its failure, into the den's part in place of what it held, applies
// the den's events that came while it was out, and cuts the run to WINDOW
// from the top, where the page lands at the newest or around the last row
// shown; from the bottom where the top holds the pinned row, though the
// run then lets go of the newest.
export function joined(run, den, got, events = []) {
    const k = indexOf(run, den);
    if (k < 0) return run;
    run = withPart(run, k, () => partFrom(den, k, got));
    for (const e of events) run = e.t === 'message.created' ? withCreated(run, den, e.d).run : withEvent(run, den, e);
    const top = cutOldest(run, null);
    if (run.pin && !top.pin) {
        const bottom = cutNewest(run, null);
        if (bottom.pin) return bottom;
    }
    return top;
}

// withThreads makes the run's parts those of dens, in that order: a den
// that stays keeps its part, unless it's among gone, and a den new to the
// run gets a part that waits for its page. A den that leaves takes its
// rows, and the rows still shown stay as they were: what it held back, or
// what a cut at its rows hid, waits past them for the next load to show
// without a fetch. Places name their den by its index, so each is moved
// with its den.
export function withThreads(run, dens, gone = []) {
    const leaving = new Set(run.parts.filter((p) => !dens.includes(p.den) || gone.includes(p.den)).map((p) => p.den));
    const parts = dens.map((den) => (!leaving.has(den) && run.parts.find((p) => p.den === den)) || emptyPart(den));
    const kOf = new Map(parts.map((p, k) => [p.den, k]));
    const denAt = (pl) => run.parts[pl.k].den;
    const moved = (pl) => pl && { ...pl, k: kOf.get(denAt(pl)) };
    const left = (pl) => !!pl && leaving.has(denAt(pl));
    const before = derive(run);
    const stay = before.shown.filter((r) => !left(r));
    if (!stay.length) {
        // Nothing shown is left to hold the view: the run shows what the
        // dens that stay hold, cut to WINDOW.
        const next = kept({ ...run, parts, from: null, to: null });
        return attached(next) ? cutOldest(next, null) : cutNewest(next, null);
    }
    const from = left(run.from) || left(before.floor) ? moved(placeOf(stay[0])) : moved(run.from);
    const to = left(run.to) || left(before.ceil) ? moved(placeOf(stay[stay.length - 1])) : moved(run.to);
    return kept({ ...run, parts, from, to });
}

// placeLines places one den's own lines, as where its keys changed or its
// disappearing time was set, among every row a view shows, by time: each
// goes before the first row placed later than it, keyed by that row's
// uid, whichever den the row is of. when(item) is the den's time for a
// line; at a row's very time, a line goes after the rows of its den and of
// the dens before it in the order. One before the first row while the run
// has older, or after the last while it has newer, waits for the rows
// around it; after the last, at the newest, it goes in after.
export function placeLines(v, den, items, when) {
    const before = new Map();
    const after = [];
    const order = new Map(v.dens.map((d, k) => [d, k]));
    const k = order.get(den) ?? -1;
    const lines = items.map((item) => ({ item, at: when(item) })).filter((x) => Number.isFinite(x.at)).sort((a, b) => a.at - b.at);
    for (const { item, at } of lines) {
        if (v.hasOlder && v.times.length && at < v.times[0]) continue;
        const i = v.messages.findIndex((m, j) => v.times[j] > at || (v.times[j] === at && (order.get(m.den) ?? -1) > k));
        if (i >= 0) {
            const uid = v.messages[i].uid;
            if (!before.has(uid)) before.set(uid, []);
            before.get(uid).push(item);
        } else if (!v.hasNewer) {
            after.push(item);
        }
    }
    return { before, after };
}

// newLine finds where the New divider goes: above the first row shown
// that lies past its own den's read position, as dividers has it for each
// den ('' where nothing waits), a den whose first such row is the
// member's own having none. Under it, another den's rows may be ones
// already read: read counts them.
export function newLine(messages, dividers, mine) {
    const first = new Map();
    for (const m of messages) {
        const at = dividers[m.den];
        if (!at || first.has(m.den) || compareIds(m.id, at) <= 0) continue;
        first.set(m.den, m);
    }
    const i = messages.findIndex((m) => first.get(m.den) === m && m.author_id !== mine[m.den]);
    if (i < 0) return { uid: '', read: 0 };
    const read = messages.slice(i).filter((m) => !dividers[m.den] || compareIds(m.id, dividers[m.den]) <= 0).length;
    return { uid: messages[i].uid, read };
}

// readCap is the lowest ID of a den's rows the run holds past after, the
// den's read position, and doesn't show: hidden behind another den's edge
// before the run, or anywhere after it. No read of the den may reach it,
// since the member hasn't seen it. A row before the run only past a cut is
// one the window let go of, as a channel's run lets go of its oldest, and
// one at or before its part's seen showed before a cut took it: neither
// is counted. null where there's none.
export function readCap(run, den, after) {
    const d = derive(run);
    const k = indexOf(run, den);
    const behind = (r) => !!d.floor && cmp(r, d.floor) < 0;
    const seen = run.parts[k]?.seen || '';
    let cap = null;
    for (const r of [...d.older.filter(behind), ...d.newer]) {
        if (r.k !== k || compareIds(r.id, after || '') <= 0 || compareIds(r.id, seen) <= 0) continue;
        if (!cap || compareIds(r.id, cap) < 0) cap = r.id;
    }
    return cap;
}

// readTargets is what marking read sends once the newest end is on screen:
// for each den with something past its own read position (readUpTo), its
// own newest ID, as messagelist.js's readTarget finds it for one den. No den
// is sent another's, nor anything at or past its readCap: where one holds,
// it's sent the newest of its rows shown below it, if any. Rows the run
// doesn't hold are as for one den: not known, and not counted.
export function readTargets(run, readUpTo, lastMessage) {
    const out = {};
    const v = view(run);
    if (!v.loaded || v.hasNewer) return out;
    const shown = new Set(v.messages.map((m) => m.uid));
    for (const p of run.parts) {
        if (!p.paged || p.hasNewer || p.stuck.newer) continue;
        const after = readUpTo[p.den] || '';
        const cap = readCap(run, p.den, after);
        let last = '';
        if (cap) {
            for (const m of p.messages) if (compareIds(m.id, cap) < 0 && shown.has(m.uid)) last = m.id;
        } else {
            const end = p.messages[p.messages.length - 1];
            if (end && !shown.has(end.uid) && compareIds(end.id, p.seen || '') > 0) continue;
            const tail = p.messages.length ? p.messages[p.messages.length - 1].id : '';
            const known = lastMessage[p.den] || '';
            last = compareIds(known, tail) > 0 ? known : tail;
        }
        if (compareIds(last, after) > 0) out[p.den] = last;
    }
    return out;
}

// denLines counts the places in a run where the den changes, each of which
// shows a line.
export function denLines(messages) {
    let n = 0;
    for (let i = 1; i < messages.length; i++) if (messages[i].den !== messages[i - 1].den) n++;
    return n;
}

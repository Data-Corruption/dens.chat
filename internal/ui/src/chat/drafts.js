// The page's memory of what the member is writing: a draft for each
// channel, each DM and each den's notes, by den and channel, holding the
// box's text, its reply, its files, the poll being written and the other
// editors picked. It lives while the page does and is written nowhere, so
// a reload or a restart empties it, and no unsent word is kept at rest.
//
// A draft's files upload whatever pane shows, a few at a time, and land
// here; one whose upload neared the hour a den keeps it waiting goes up
// again from the page's copy, the File the entry keeps. A draft goes as its message is
// sent, as the member empties it, and on a definite word that its place,
// its den or the page's hold on Dens is gone; never on what a list lacks
// for a moment, as while the service starts or a den signs in again.

import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { APIError, api } from '../core/api.js';
import { onEvent } from '../core/events.js';
import { compareIds } from '../core/ids.js';
import { isGone } from '../core/tile.js';
import { mayGoSmaller, progressKey, sendSmaller } from '../private/compare.jsx';
import { dens } from './denstore.js';
import { MAX_ATTACHMENTS, addPreview, formatSize, needsPreview, upload } from './files.jsx';
import { threadKey } from './threads.js';

// A den drops an upload it has waited an hour for, counted from when it
// stored it, a moment before the page heard; one older than this goes up
// again, leaving room for that moment, a video's preview and the send.
export const FRESH = 50 * 60 * 1000;

const NONE = Object.freeze([]);
const EMPTY = Object.freeze({ den: '', channel: '', text: '', reply: null, files: NONE, poll: null, editors: NONE });

// drafts holds each place's draft by draftKey; heard, for each, what a
// pane hears its changes by; and marks the keys of drafts that hold
// something, a new Set at each change of it, which markers hear.
const drafts = new Map();
const heard = new Map();
const markers = new Set();
// again holds what stops each file going up again for its message, by the
// file's key, with its den: these are no draft's any more.
const again = new Map();
// frees holds what stops each free of an upload, waiting its turn or
// under way, with its den.
const frees = new Set();
let marks = new Set();
let watching = false;
let nextKey = 1;

// draftKey names a place's draft: one den's channel, DM or notes.
export const draftKey = threadKey;

const empty = (d) => !d.text && !d.reply && !d.files.length && !d.poll && !d.editors.length;

/** holds says whether a draft holds something a row marks: text that
    isn't blank, a file or a poll */
export const holds = (d) => !!d && (!!d.text.trim() || d.files.length > 0 || !!d.poll);

/** draftOf is a place's draft, an empty one where it has none */
export function draftOf(den, channel) {
    return drafts.get(draftKey(den, channel)) || { ...EMPTY, den, channel };
}

/** hasDraft says whether a place's draft holds anything at all, a reply
    or other editors alone among it */
export const hasDraft = (den, channel) => drafts.has(draftKey(den, channel));

function put(key, next) {
    // What ends drafts is heard from before the first is kept, so the
    // first look at the dens list can't take a draft this call then marks.
    if (!empty(next)) watch();
    const was = drafts.get(key);
    if (next === was || (!was && empty(next))) return;
    if (empty(next)) drafts.delete(key);
    else drafts.set(key, next);
    heard.get(key)?.forEach((fn) => fn());
    if (holds(was) !== holds(next)) {
        marks = new Set(marks);
        if (holds(next)) marks.add(key);
        else marks.delete(key);
        markers.forEach((fn) => fn());
    }
}

/** changeDraft merges changes, or what they make of the draft as it is,
    into a place's draft */
export function changeDraft(den, channel, changes) {
    const was = draftOf(den, channel);
    put(draftKey(den, channel), { ...was, ...(typeof changes === 'function' ? changes(was) : changes) });
}

/** setDraftText puts text in a place's draft, in place of what it held,
    as the box does as the member types and a share does; nobody hears
    of it as typing */
export function setDraftText(den, channel, text) {
    changeDraft(den, channel, { text });
}

/** takeDraft empties a place's draft for the message it sends, and gives
    it as it was: its files go with the message, so nothing is freed */
export function takeDraft(den, channel) {
    const d = draftOf(den, channel);
    put(draftKey(den, channel), { ...EMPTY, den, channel });
    return d;
}

/** dropDraft empties a place's draft for good, stopping its uploads and
    freeing what they took at its den, unless free is false, as for a den
    that no longer takes this device */
export function dropDraft(den, channel, free = true) {
    const d = drafts.get(draftKey(den, channel));
    if (!d) return;
    d.files.forEach((f) => (free ? drop(f) : halt(f, false)));
    put(draftKey(den, channel), { ...EMPTY, den, channel });
}

/** forgetDen drops every draft of a den: one that let this device go, or
    one taken off it, freeing nothing where free is false, as the den is
    out of reach */
export function forgetDen(den, free = true) {
    for (const d of [...drafts.values()]) if (d.den === den) dropDraft(d.den, d.channel, free);
    for (const up of [...again.values()]) if (up.den === den) up.abort(free);
    if (!free) for (const f of [...frees]) if (f.den === den) f.abort();
}

/** forgetAll drops every draft, as when Dens locks: no unsent word stays
    in the page of a locked Dens, whose service can free nothing */
export function forgetAll() {
    for (const d of [...drafts.values()]) dropDraft(d.den, d.channel, false);
    for (const up of [...again.values()]) up.abort(false);
    for (const f of [...frees]) f.abort();
}

/** moveDraft takes a draft's text and poll to another place's, as a
    conversation's box moves to another den. A reply and files bind the
    box to their den, so it moves without them, and other editors are
    their own den's members, so they go with the old draft. Onto a draft
    that holds something of its own, as two threads' drafts merged by
    linking accounts, nothing moves: each stays its own thread's, and the
    box shows the one it now names. */
export function moveDraft(from, to) {
    const d = drafts.get(draftKey(from.den, from.channel));
    if (!d || hasDraft(to.den, to.channel)) return;
    dropDraft(from.den, from.channel);
    changeDraft(to.den, to.channel, { text: d.text, poll: d.poll });
}

/** useDraft is select's part of a place's draft, drawn again as that part
    changes and not otherwise: a list over the box isn't drawn again for
    each key the member presses. select is the same function each draw.
    It listens from the draw itself, not from the next paint, which a tab
    out of sight waits a second for: a box that just moved to a place
    holds what's typed there by the time Enter sends it. */
export function useDraft(den, channel, select = (d) => d) {
    const key = draftKey(den, channel);
    const [, bump] = useState(0);
    const seen = useRef(null);
    seen.current = select(draftOf(den, channel));
    useLayoutEffect(() => {
        const check = () => !same(select(draftOf(den, channel)), seen.current) && bump((n) => n + 1);
        if (!heard.has(key)) heard.set(key, new Set());
        const fns = heard.get(key);
        fns.add(check);
        // What changed between the draw and this.
        check();
        return () => {
            fns.delete(check);
            if (!fns.size && heard.get(key) === fns) heard.delete(key);
        };
    }, [key]);
    return seen.current;
}

// same says two of select's answers draw the same: a value, or an object
// whose every field is the same value.
function same(a, b) {
    if (a === b) return true;
    if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a)) return false;
    const ka = Object.keys(a);
    return ka.length === Object.keys(b).length && ka.every((k) => a[k] === b[k]);
}

/** useDraftMarks is the keys of the drafts that hold something, drawn
    again only as one starts or stops holding something, so a list's rows
    aren't drawn again for each key pressed */
export function useDraftMarks() {
    const [, bump] = useState(0);
    const seen = useRef(marks);
    seen.current = marks;
    useLayoutEffect(() => {
        const fn = () => marks !== seen.current && bump((n) => n + 1);
        markers.add(fn);
        fn();
        return () => markers.delete(fn);
    }, []);
    return marks;
}

// fileOf is a draft's file by its key, while it's on the draft.
const fileOf = (den, channel, key) => drafts.get(draftKey(den, channel))?.files.find((f) => f.key === key) || null;

/** changeFile merges changes into a file of a place's draft, while it's
    there */
export function changeFile(den, channel, key, changes) {
    const d = drafts.get(draftKey(den, channel));
    if (!d?.files.some((f) => f.key === key)) return;
    put(draftKey(den, channel), { ...d, files: d.files.map((f) => (f.key === key ? { ...f, ...changes } : f)) });
}

/** addDraftFiles starts uploading files the member picked, dropped,
    pasted or shared for a place's draft, up to what a message holds, and
    says why where it took fewer. limits are the den's, the store's where
    not given. A photo or video goes as a smaller copy unless the member
    turned copies off, and one over the den's limit may still go as its
    copy. Each is its den's and channel's from the moment it's added: its
    upload goes there, and it's switched and dropped there. */
export function addDraftFiles(den, channel, picked, limits = dens().den(den).view?.limits) {
    const all = [...picked];
    const space = MAX_ATTACHMENTS - draftOf(den, channel).files.length;
    const send = sendSmaller() ? 'smaller' : 'full';
    const added = all.slice(0, Math.max(0, space)).map((file) => {
        const entry = {
            key: nextKey++, den, channel, file, name: file.name || 'pasted image.png', size: file.size, progress: 0, progressKey: progressKey(), send,
        };
        if (limits?.file_size && file.size > limits.file_size && !mayGoSmaller(file)) {
            entry.error = `This file is larger than this den allows (${formatSize(limits.file_size)}).`;
        }
        return entry;
    });
    changeDraft(den, channel, (d) => ({ files: [...d.files, ...added] }));
    for (const entry of added) if (!entry.error) start(den, channel, entry.key);
    return all.length > space ? `A message holds at most ${MAX_ATTACHMENTS} files.` : '';
}

// A draft's uploads outlast the pane they began in, and a browser keeps
// six requests to the local service at most, which a den slow to take its
// uploads would hold from every other den's history and sends. So they
// take turns: PER_DEN to a den at a time and IN_ALL in all, which leaves
// the page two requests whatever a den does. A switch of a photo's
// version takes one too, since the service uploads the other version
// before it answers; a video's preview is made in its upload's turn,
// since the den says which uploads want one; and freeing what a file took
// takes one, since the service waits on the den for it, and a den can
// drop a draft of ten files at once. Whatever has a turn stops as its
// file or its den goes, or Dens locks: a request the page couldn't stop
// would keep its turn for as long as the den liked.
const PER_DEN = 2;
const IN_ALL = 4;
const waiting = [];
const going = new Map();

// turns starts each upload waiting whose den has room, oldest first.
function turns() {
    let all = 0;
    for (const n of going.values()) all += n;
    for (let i = 0; i < waiting.length && all < IN_ALL;) {
        const turn = waiting[i];
        const n = going.get(turn.den) || 0;
        if (n >= PER_DEN) {
            i++;
            continue;
        }
        waiting.splice(i, 1);
        going.set(turn.den, n + 1);
        all++;
        turn.go();
    }
}

// inTurn runs begin, which starts an upload to den as upload does, once
// den has room, and gives the upload's promise and a way to stop it,
// before its turn too. first puts it ahead of those waiting, as what a
// message being sent waits on goes before what only sits in a draft.
function inTurn(den, begin, first = false) {
    let up = null;
    let turn = null;
    const done = new Promise((resolve, reject) => {
        turn = {
            den,
            go() {
                up = begin();
                up.done.then(resolve, reject);
                up.done.catch(() => {}).then(() => {
                    const n = going.get(den) - 1;
                    if (n > 0) going.set(den, n);
                    else going.delete(den);
                    turns();
                });
            },
            stop: () => reject(new APIError('Upload stopped.', 0)),
        };
        if (first) waiting.unshift(turn);
        else waiting.push(turn);
        turns();
    });
    return {
        done,
        abort(...how) {
            if (up) return up.abort(...how);
            const i = waiting.indexOf(turn);
            if (i < 0) return undefined;
            waiting.splice(i, 1);
            return turn.stop();
        },
    };
}

// previewed is an upload, as upload gives it, with what follows it in its
// turn: a video's preview, which the den takes only while the upload waits
// to be sent, so the message waits for it. It resolves to the upload as it
// is then and when it finished, which the den's hour runs from, and
// stopping it stops whichever is under way. One stopped as its preview
// was made ends as one stopped, never as an upload a message could go
// on, and what it took is freed, unless whoever stopped it says nothing
// can be, as with its den out of reach.
function previewed(den, up) {
    const preview = new AbortController();
    let frees = true;
    return {
        done: up.done.then(async (result) => {
            const at = Date.now();
            if (!needsPreview(result)) return { result, at };
            const shown = await addPreview(den, result, preview.signal);
            if (preview.signal.aborted) {
                if (frees) freeUpload(den, result.id);
                throw new APIError('Upload stopped.', 0);
            }
            return { result: shown, at };
        }),
        abort(free = true) {
            frees = free;
            preview.abort();
            return up.abort();
        },
    };
}

// start uploads a draft's file as the version it goes as. What the upload
// answers lands only while the file still waits for that upload: one
// taken off, or started again, frees what came.
function start(den, channel, key, first = false) {
    const f = fileOf(den, channel, key);
    const attempt = {};
    const mine = () => fileOf(den, channel, key)?.attempt === attempt;
    const followed = (following) => {
        if (!mine()) return;
        changeFile(den, channel, key, { following });
        askFull(den, channel, key);
    };
    const up = inTurn(den, () => previewed(den, upload(den, channel, f.file, f.name, (progress) => mine() && changeFile(den, channel, key, { progress }), '', f.send,
        f.progressKey, followed)), first);
    changeFile(den, channel, key, { attempt, abort: up.abort });
    up.done.then(
        ({ result, at }) => {
            if (!mine()) return freeUpload(den, result.id);
            // Full size asked for on its way up, and up as its copy all
            // the same: asked too early or too late for the service to
            // stop the copy. Its version is switched, as once it's up.
            const full = !!fileOf(den, channel, key).wantsFull && result.versions?.sent === 'smaller' && result.versions.full.fits;
            changeFile(den, channel, key, { result, progress: 1, uploadedAt: at, wantsFull: false, askedFull: false });
            if (full) switchVersions([fileOf(den, channel, key)], 'full');
            return undefined;
        },
        (e) => mine() && changeFile(den, channel, key, { error: e.message }),
    );
}

// askFull asks the local service to stop making a file's copy and send
// it full size, once, where the member asked for that and the copy is
// being made: the upload then answers with the full size alone. A refusal
// leaves the wish for the upload's answer, which switches the file's
// version or says why it can't go full size.
function askFull(den, channel, key) {
    const f = fileOf(den, channel, key);
    if (!f?.wantsFull || f.askedFull || f.result || f.following?.stage !== 'copying') return;
    changeFile(den, channel, key, { askedFull: true });
    api.post(`/api/dens/${den}/progress/${f.progressKey}/full`, {}).catch(() => {});
}

/** sendAs has a draft's photo or video go as the version to, "full" or
    "smaller", wherever its upload is. Up, its version is switched, as the
    comparison's switch does. On its way up, the full size is asked of the
    local service while it makes the copy, and is otherwise kept as a wish
    until it does or the file is up; smaller takes a wish back, while the
    service wasn't asked. */
export function sendAs(den, channel, key, to) {
    const f = fileOf(den, channel, key);
    if (!f || f.error) return;
    if (f.result) {
        const versions = f.result.versions;
        if (versions && versions.sent !== to && !f.switching && (to !== 'full' || versions.full.fits)) switchVersions([f], to);
    } else if (to === 'full') {
        changeFile(den, channel, key, { wantsFull: true });
        askFull(den, channel, key);
    } else if (!f.askedFull) {
        changeFile(den, channel, key, { wantsFull: false });
    }
}

/** freeUpload frees what an upload waiting to be sent took at its den, at
    once rather than within the hour, in a turn of its den's, ahead of the
    uploads waiting there */
export function freeUpload(den, id) {
    const stop = new AbortController();
    const turn = inTurn(den, () => ({ done: api.del(`/api/dens/${den}/uploads/${id}`, stop.signal), abort: () => stop.abort() }), true);
    const free = { den, abort: turn.abort };
    frees.add(free);
    turn.done.catch(() => {}).then(() => frees.delete(free));
}

// halt stops what a file has under way: its upload, with its preview, and
// a switch of its version. free says what the upload took may be freed
// should it have landed, which its den out of reach can't be asked.
function halt(f, free) {
    f.abort?.(free);
    f.stopSwitch?.();
}

// drop stops what a file has under way, and frees what it took at its den.
function drop(f) {
    halt(f, true);
    if (f.result) freeUpload(f.den, f.result.id);
}

/** removeFile takes a file off a place's draft, freeing its upload */
export function removeFile(den, channel, key) {
    const f = fileOf(den, channel, key);
    if (!f) return;
    drop(f);
    changeDraft(den, channel, (d) => ({ files: d.files.filter((x) => x.key !== key) }));
}

/** switchVersions sends photos on a draft as the other version, to, which
    the local service uploads, dropping the one waiting. The message waits
    for it, as for an upload, and the file says which version it's on its
    way to (switchTo). A photo taken off or sent again meanwhile drops
    what it switched to. */
export function switchVersions(entries, to) {
    for (const f of entries) {
        const from = f.result;
        const stop = new AbortController();
        const turn = inTurn(f.den, () => ({ done: api.post(`/api/dens/${f.den}/uploads/${from.id}/switch`, { to }, stop.signal), abort: () => stop.abort() }));
        changeFile(f.den, f.channel, f.key, { switching: true, switchTo: to, switchError: '', stopSwitch: turn.abort });
        turn.done.then(
            (result) => {
                if (fileOf(f.den, f.channel, f.key)?.result?.id !== from.id) return freeUpload(f.den, result.id);
                changeFile(f.den, f.channel, f.key, { result, switching: false, switchTo: '', stopSwitch: null, uploadedAt: Date.now() });
                return undefined;
            },
            (e) => changeFile(f.den, f.channel, f.key, { switching: false, switchTo: '', stopSwitch: null, switchError: e.message }),
        );
    }
}

// stale says a file's upload neared the hour a den keeps it waiting.
const stale = (f) => !!f.result && !f.switching && Date.now() - (f.uploadedAt || 0) > FRESH;

/** refreshDraft sends each of a draft's files whose upload neared the
    den's hour again from the page's copy, as the version it went as, and
    says whether it started any: the message waits for them as for any
    upload. first is for a message being sent, whose files go before
    those waiting their turn. */
export function refreshDraft(den, channel, first = false) {
    const old = draftOf(den, channel).files.filter(stale);
    for (const f of old) {
        changeFile(den, channel, f.key, {
            result: null, progress: 0, uploadedAt: 0, following: null, switchError: '', send: f.result.versions?.sent || f.send, progressKey: progressKey(),
            wantsFull: false, askedFull: false,
        });
        freeUpload(den, f.result.id);
        start(den, channel, f.key, first);
    }
    return old.length > 0;
}

/** uploadAgain sends files of a message that went from their draft again
    from the page's copy, each as the version it went as, freeing what it
    took, and gives them with their new uploads and the first failure, if
    one failed, each that failed keeping the upload it had */
export async function uploadAgain(files) {
    const done = await Promise.allSettled(files.map(async (f) => {
        const up = inTurn(f.den, () => previewed(f.den, upload(f.den, f.channel, f.file, f.name, null, '', f.result?.versions?.sent || f.send, progressKey(), null)), true);
        again.set(f.key, { den: f.den, abort: up.abort });
        try {
            const { result, at } = await up.done;
            if (f.result) freeUpload(f.den, f.result.id);
            return { ...f, result, uploadedAt: at };
        } finally {
            if (again.get(f.key)?.abort === up.abort) again.delete(f.key);
        }
    }));
    return {
        files: done.map((d, i) => (d.status === 'fulfilled' ? d.value : files[i])),
        error: done.find((d) => d.status === 'rejected')?.reason || null,
    };
}

// watch hears, from the first draft on, what ends drafts: the stream and
// the den store start only then, under a page that's open.
function watch() {
    if (watching) return;
    watching = true;
    onEvent(hear);
    const store = dens();
    store.watch((id) => id === '' && listed(store.list()));
    listed(store.list());
}

const ofDen = (den) => [...drafts.values()].filter((d) => d.den === den);

function hear(msg) {
    // What the stream missed while it was down, a channel deleted or a
    // den's fresh ready among it, is in each den's state as it now stands.
    if (msg.t === 'reconnected') {
        new Set([...drafts.values()].map((d) => d.den)).forEach(looked);
        return;
    }
    if (msg.t !== 'den' || !ofDen(msg.d?.den).length) return;
    const den = msg.d.den;
    if (msg.d.reset) {
        looked(den);
        return;
    }
    for (const e of msg.d.events || []) {
        const d = e.d;
        if (!d) continue;
        if (e.t === 'channel.deleted') dropDraft(den, d.id);
        // A reply to a message gone would be refused: it goes from the
        // draft, as from a box that shows.
        else if (e.t === 'message.deleted') unreply(den, (r, channel) => channel === d.channel_id && r.id === d.id);
        else if (e.t === 'messages.expired') unreply(den, (r) => compareIds(r.id, d.through) <= 0);
    }
}

function unreply(den, gone) {
    for (const d of ofDen(den)) if (d.reply && gone(d.reply, d.channel)) changeDraft(den, d.channel, { reply: null });
}

// looked takes a den's fresh ready, which its reset follows, or the
// stream back: what the service then says of the den, while it's
// connected, is what the member sees, so a draft whose channel it lacks
// goes, as one that was deleted or that the member can no longer see. The
// store's own view can be the old one stamped connected, so the state is
// asked for here.
async function looked(den) {
    let v;
    try {
        v = await api.get(`/api/dens/${den}/state`);
    } catch {
        return;
    }
    if (v?.state !== 'connected' || !Array.isArray(v.channels)) return;
    const here = new Set(v.channels.map((c) => c?.id));
    for (const d of ofDen(den)) if (!here.has(d.channel)) dropDraft(den, d.channel);
}

// listed takes the dens list: a den that signed this device out, or whose
// member left or was removed or banned, takes its drafts with it. A den
// the list lacks may be signing in again, so its drafts stay.
function listed(list) {
    for (const d of list?.dens || []) if (isGone(d)) forgetDen(d.den_id, false);
}

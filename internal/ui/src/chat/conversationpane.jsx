// A conversation's pane: one person's DMs in several dens, or every den's
// notes, as one list, each den's thread paged by the run of
// conversation.js, with the box that names the den its next message goes
// through and the menu that changes it.

import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { api } from '../core/api.js';
import { onEvent } from '../core/events.js';
import { DenContext } from '../ui/avatar.jsx';
import { backgroundStyle } from '../appearance/background.js';
import { Notice, useBackground } from '../ui/components.jsx';
import { Compare, comparable, mayGoSmaller, progressKey, sendSmaller } from '../private/compare.jsx';
import { EmojiContext } from './denemoji.jsx';
import { DENSITY_COMPACT, useDensity } from '../appearance/density.js';
import { useStaffMarks } from '../ui/staffmarks.js';
import { denKey, keyOf, loadEmoji, noteUses } from './emoji.js';
import { MAX_ATTACHMENTS, Viewer, addPreview, formatSize, needsPreview, upload } from './files.jsx';
import { compareIds, newNonce } from '../core/ids.js';
import { channelLinkTo, linkTo } from './links.js';
import { OFFLINE_NOTE } from '../core/offline.js';
import { PAGE, REACTIONS, WINDOW, repliesTo, withDelete, withUpdate } from '../core/paging.js';
import { newLine, placeLines, readCap, readTargets, tag, uidOf } from '../core/merged.js';
import { conversation } from './conversation.js';
import { threadKey } from './threads.js';
import { mayReply, viaArrived, viaEmptied, viaJoined, viaPicked, viaReplied, viaSends, viaStart, viaThreads } from './via.js';
import { room, withReaction } from './reactions.js';
import { keptFor } from '../core/retention.js';
import { MENU, menuKeys } from '../ui/menus.jsx';
import { useNarrow } from '../core/nav.js';
import { isStaff } from '../people.jsx';
import { POLLS, withPoll } from './polls.js';
import { afterText, dueBy, keyChanges, nextDue } from '../private/private.js';
import { DMGate, KeyDivider, KeysChanged } from '../private/private.jsx';
import { ExpiryLine } from './disappearing.jsx';
import { Sheet } from '../ui/sheet.jsx';
import { useCoarse } from '../core/touch.js';
import { ChevronIcon, MenuIcon, TimerIcon } from '../ui/icons.jsx';
import { setFoot } from '../voice/voice.jsx';
import { Forward, placeName } from './forward.jsx';
import { LinkContext } from './msglinks.jsx';
import { SavePicker } from './collections.jsx';
import {
    DUE_WAIT, EDGE, NOT_SHOWN, NOT_THERE, READ_EVERY, continues, dividerAt, editable, farRows, fileKey, jumpers, pageFor, placeAnchor, rowsIn, takeJump, topRow,
    viewed,
} from './messagelist.js';
import { name } from './messageparts.jsx';
import { DayDivider, DeleteDialog, EditorsDialog, MessageRow, PendingRow, ReactingPicker } from './messagerow.jsx';
import { Composer } from './composer.jsx';

const EMPTY_VIEW = {
    messages: [], times: [], dens: [], hasOlder: false, hasNewer: false, loaded: false, stuck: { older: [], newer: [] }, why: { older: {}, newer: {} }, waiting: [], failed: {},
};

// idsOf is a thread as the run takes it: its den's and channel's IDs.
const idsOf = (t) => ({ den: t.den, channel: t.channel.id });

// denOfUid is the den of a row's uid: a message's ID is digits, so the den
// is all before the last slash.
const denOfUid = (uid) => uid.slice(0, uid.lastIndexOf('/'));
const idOfUid = (uid) => uid.slice(uid.lastIndexOf('/') + 1);

// useHeld is a state kept in a ref too as it's set, for a handler that
// reads it before the next draw.
function useHeld(initial) {
    const [value, setValue] = useState(initial);
    const ref = useRef(value);
    const set = (next) => {
        ref.current = typeof next === 'function' ? next(ref.current) : next;
        setValue(ref.current);
    };
    return [value, set, ref];
}

// ConversationPane shows a conversation, kind 'dm' or 'notes': one or more
// threads, each one den's DM with the same person or the member's notes
// there, merged by each den's time (see conversation.js), and at the den
// the address names. Two dens can give the same ID, so a row is named by
// its uid, drawn in its own den's context and acted on in its own den. A
// den that gave a member new keys can have put an account of its own here,
// so the box sends through the den via.js says, which nothing but the
// member's click moves while the box holds anything.
export function ConversationPane({ kind, threads, at, onProfile, onCompare, onTyping, onSide }) {
    const notes = kind === 'notes';
    const several = threads.length > 1;
    const byDen = new Map(threads.map((t) => [t.den, t]));
    const threadsRef = useRef(threads);
    threadsRef.current = threads;
    // known is each den's thread as last seen, which its rows draw by until
    // the run lets them go; knownThreads each thread by den and channel,
    // which a box stranded at a thread that left still names.
    const known = useRef(new Map());
    const knownThreads = useRef(new Map());
    for (const t of threads) {
        known.current.set(t.den, t);
        knownThreads.current.set(threadKey(t.den, t.channel.id), t);
    }
    const threadOf = (den) => threadsRef.current.find((t) => t.den === den) || null;
    const lastOf = (den) => byDen.get(den) || known.current.get(den) || null;

    const [list, setList] = useState(EMPTY_VIEW);
    const [pending, setPending] = useState([]);
    // highlight, menu, editing, reacting, saving, viewing and forwarded name
    // their row by its uid, beside the ref a sealed row carries.
    const [highlight, setHighlight] = useState(null);
    const [newCount, setNewCount] = useState(0);
    const [menu, setMenu] = useState(null);
    const [deleting, setDeleting] = useState(null);
    const [forwarding, setForwarding] = useState(null);
    const [forwarded, setForwarded] = useState(null);
    const forwardedTimer = useRef(null);
    useEffect(() => () => clearTimeout(forwardedTimer.current), []);
    const [reacting, setReacting] = useState(null);
    const [saving, setSaving] = useState(null);
    const [editing, setEditing] = useState(null);
    const [sharing, setSharing] = useState(null);
    // error is what the pane says went wrong, with the den it's of where it
    // is one's: a den's reload clears its own, never another's.
    const [errorOf, setErrorOf] = useState({ text: '', den: '' });
    const error = errorOf.text;
    const setError = (text, den = '') => setErrorOf({ text, den });
    const clearErrorOf = (den) => setErrorOf((e) => (e.den === den ? { text: '', den: '' } : e));
    const [viewing, setViewing] = useState(null);
    const [comparing, setComparing] = useState(null);
    const [dragging, setDragging] = useState(false);
    // What the box holds: its text, its files, the reply, the other editors
    // picked and whether they're being picked. The stream's handler decides
    // where the box goes, maybe before the next draw, so each is read from
    // its ref.
    const [text, setText, textRef] = useHeld('');
    const [files, setFiles, filesRef] = useHeld([]);
    const [replyTo, setReplyTo, replyRef] = useHeld(null);
    const [editors, setEditors, editorsRef] = useHeld([]);
    const [picking, setPicking, pickingRef] = useHeld(false);
    const holding = () => textRef.current !== '' || filesRef.current.length > 0 || !!replyRef.current || editorsRef.current.length > 0 || pickingRef.current;
    const [via, setVia, viaRef] = useHeld(() => viaStart(threads, at));

    const line = useDensity() === DENSITY_COMPACT;
    const marks = useStaffMarks();
    const background = useBackground();
    const narrow = useNarrow();
    const touch = useCoarse();
    const foot = useRef(null);
    const scroller = useRef(null);
    const content = useRef(null);
    const anchor = useRef(null);
    const loading = useRef({ older: false, newer: false });
    const atBottom = useRef(true);
    const lastTop = useRef(0);
    const listRef = useRef(list);
    listRef.current = list;
    const mounted = useRef(true);
    const readTimer = useRef(null);
    const unsent = useRef(Object.create(null));
    const highlightTimer = useRef(null);
    // Each thread keeps its own read position, by den and channel, and each
    // den its own New line, set once as its thread first shows.
    const readUpTo = useRef(Object.create(null));
    const readOf = (t) => readUpTo.current[threadKey(t.den, t.channel.id)] || '';
    const dividers = useRef(Object.create(null));
    for (const t of threads) {
        if (!(t.den in dividers.current)) dividers.current[t.den] = dividerAt(t.readPosition, t.lastMessage);
        if (compareIds(t.readPosition, readOf(t)) > 0) readUpTo.current[threadKey(t.den, t.channel.id)] = t.readPosition;
    }

    const conv = useRef(null);
    const late = useRef(null);
    if (!conv.current) {
        conv.current = conversation(threads.map(idsOf), (t, q) => api.get(`/api/dens/${t.den}/channels/${t.channel}/messages?${new URLSearchParams(q)}`), {
            onLate: (run) => late.current?.(run),
            // With one thread a page that failed says why, as a channel's
            // paging does, but from a den offline, whose own line says it.
            // With several the service's words name no den: the den's own
            // line says it once it's stuck.
            onError: (den, e) => mounted.current && threadsRef.current.length === 1 && !threadOf(den)?.offline && setError(e.message, den),
        });
    }
    // drawn is the run the list shows.
    const drawn = useRef(null);

    // moveVia moves the box by one of via.js's rules, and only so. The other
    // editors picked are members of the thread it named, so they don't go
    // with it.
    function moveVia(rule) {
        const was = viaRef.current;
        const next = rule(was);
        if (next === was) return;
        setVia(next);
        if (next.den !== was.den || next.channel !== was.channel) setEditors([]);
    }

    const topAnchor = (skip) => (scroller.current ? topRow(scroller.current, skip) : null);
    // kept is the anchor that holds what the member reads where it is as
    // rows above it change; at the newest, the list stays there by itself.
    const kept = () => (!atBottom.current || listRef.current.hasNewer ? topAnchor() : undefined);
    const far = () => (scroller.current ? farRows(scroller.current) : { above: null, below: null });
    const nextPage = (end) => (scroller.current ? pageFor(scroller.current, end) : PAGE);

    // draw shows the run as it now stands, at the anchor to where given, and
    // does nothing where the run didn't change: the list looks at its ends
    // as it draws, and would ask again for what it was just told isn't there.
    function draw(to) {
        const run = conv.current.run();
        if (run === drawn.current || !mounted.current) return;
        drawn.current = run;
        if (to !== undefined) anchor.current = to;
        setList(conv.current.view());
    }
    // staying is the anchor on the topmost row in view that the run, as it
    // now stands, still shows: a den that joins can hide rows at the top,
    // which the next older load brings back, and one that leaves takes its own.
    function staying() {
        const next = new Set(conv.current.view().messages.map((m) => m.uid));
        return topAnchor((el) => !next.has(el.dataset.uid));
    }
    // A den whose first page came after the others joins where the list is.
    late.current = () => {
        drawn.current = null;
        draw(atBottom.current && !listRef.current.hasNewer ? { bottom: true } : staying());
    };

    useLayoutEffect(() => {
        const box = scroller.current;
        const a = anchor.current;
        anchor.current = null;
        if (!box || !list.loaded) return;
        if (a) placeAnchor(box, a);
        // The jump's own landing keeps its pin; any other draw may let it go.
        if (a?.jump) landed.current = a.jump;
        else leavePin();
        // A list too short to scroll gets no scroll events.
        checkEdges();
    }, [list]);

    // dropHeld closes Forward and Let others edit as the list they opened
    // over is replaced: what the new one holds isn't what the member picked.
    function dropHeld() {
        setForwarding(null);
        setSharing(null);
    }

    // failedAlone is why a conversation of one thread shows nothing, as a
    // DM's pane says it: its den gave no first page.
    function failedAlone() {
        const only = threadsRef.current.length === 1 ? threadsRef.current[0].den : '';
        return (only && conv.current.view().failed?.[only]) || '';
    }

    // busy counts the loads under way that replace the run, loadNewest and
    // jumpTo, which the member's own messages wait for before they're
    // checked. One den's reload holds back only that den's.
    const busy = useRef(0);

    async function loadNewest() {
        let run = null;
        busy.current++;
        try {
            run = await conv.current.loadNewest();
        } catch (e) {
            setError(e.message);
            return;
        } finally {
            // Failed, replaced or landed, the member's own are checked again.
            busy.current--;
            settleOwed();
        }
        if (!run || !mounted.current) return;
        dropHeld();
        drawn.current = null;
        draw({ bottom: true });
        setNewCount(0);
        const why = failedAlone();
        setError(why, why ? threadsRef.current[0].den : '');
    }

    // reloadDen asks one den's part again, after its reset or a key it
    // lacked; the box keeps what it holds, and the other dens' rows stay
    // where the member reads them. Forward and Let others edit on one of its
    // rows close, as when a channel's list is replaced; the viewer and
    // Delete, which draw from their own state, stay open, as they did then;
    // anything else open on one closes only where the page that landed
    // doesn't hold that row. A reset or a key that comes while it's out asks
    // again once it lands.
    const reloading = useRef(new Map());
    function reloadDen(den) {
        if (reloading.current.has(den)) {
            reloading.current.get(den).again = true;
            return;
        }
        const out = { again: false };
        reloading.current.set(den, out);
        const done = conv.current.reload(den);
        draw(staying() || undefined);
        done.then((run) => {
            reloading.current.delete(den);
            if (!mounted.current) return;
            if (run) {
                // The page that landed is what the den's part now holds,
                // shown or held hidden for a moment past an edge.
                const held = new Set((run.parts.find((p) => p.den === den)?.messages || []).map((m) => m.uid));
                const its = (m) => !!m && m.den === den;
                setForwarding((m) => (its(m) ? null : m));
                setSharing((m) => (its(m) ? null : m));
                closeRows((uid) => denOfUid(uid) === den && !held.has(uid), false, true);
                const why = failedAlone();
                if (why) setError(why, den);
                else clearErrorOf(den);
            }
            if (out.again) reloadDen(den);
            settleOwed();
        });
    }

    // loadOlder and loadNewer are over before the list draws what they
    // made: it looks at its ends as it draws, and a load still marked under
    // way there would stop it paging. What lies far beyond the view is
    // measured before the page lands.
    async function loadOlder() {
        if (loading.current.older || !listRef.current.hasOlder) return;
        loading.current.older = true;
        let run = null;
        try {
            run = await conv.current.loadOlder({ n: nextPage('older'), below: far().below });
        } catch (e) {
            setError(e.message);
        } finally {
            loading.current.older = false;
        }
        if (run) draw(topAnchor());
    }

    async function loadNewer() {
        if (loading.current.newer || !listRef.current.hasNewer) return;
        loading.current.newer = true;
        let run = null;
        try {
            run = await conv.current.loadNewer({ n: nextPage('newer'), above: far().above });
        } catch (e) {
            setError(e.message);
        } finally {
            loading.current.newer = false;
        }
        if (run) draw(topAnchor());
        if (!conv.current.view().hasNewer) setNewCount(0);
    }

    // jumpTo shows a den's message, loading the page around it and the
    // other dens' around its time. A pane that opens on one it can't load
    // opens at the newest instead, saying why. A quote jumps with ref, the
    // message its seal names, which the den's page around it must list
    // under the ID before the run moves: where it lists another, or none,
    // the list stays where it is, rather than show another as the quoted.
    // A jump to a message the pane knows came, known, that still doesn't
    // show it says so, so a message never vanishes without a word.
    // It resolves 'shown' with the row drawn, 'missed' where it couldn't
    // show it, or null where its den left or a later load replaced it.
    async function jumpTo(den, id, opts) {
        const came = await jumpOnce(den, id, opts);
        // A jump that drew nothing leaves no draw to check them after.
        settleOwed();
        return came;
    }
    async function jumpOnce(den, id, { opening = false, ref, known = false } = {}) {
        if (!threadOf(den)) return null;
        const uid = uidOf(den, id);
        let moved = false;
        if (!conv.current.view().messages.some((m) => m.uid === uid)) {
            busy.current++;
            try {
                const accept = ref ? (page) => page.messages.find((m) => m.id === id)?.ref === ref : undefined;
                const made = await conv.current.jumpTo(den, id, accept);
                if (made === false) {
                    setError(NOT_THERE, den);
                    return 'missed';
                }
                if (!made) return null;
                moved = true;
            } catch (e) {
                if (opening) await loadNewest();
                setError(e.message, den);
                return 'missed';
            } finally {
                busy.current--;
            }
        }
        const row = conv.current.view().messages.find((m) => m.uid === uid);
        const missed = !!ref && (!row || row.ref !== ref);
        if (missed) setError(NOT_THERE, den);
        else if (known && !row) setError(NOT_SHOWN, den);
        if (moved) {
            dropHeld();
            drawn.current = null;
            draw(missed || !row ? staying() : { jump: uid });
        } else if (!missed) {
            // A jump to a row already drawn pins it too, in an earlier
            // pin's place, so no den's later answer hides it.
            if (row && conv.current.pin(den, id)) {
                drawn.current = null;
                draw({ jump: uid });
            } else {
                anchor.current = { jump: uid };
                setList((l) => ({ ...l }));
            }
        }
        if (missed || !row) return 'missed';
        mark(uid, row.ref);
        return 'shown';
    }

    // mark marks a row for a moment, as a jump does.
    function mark(uid, ref) {
        setHighlight({ uid, ref });
        clearTimeout(highlightTimer.current);
        highlightTimer.current = setTimeout(() => setHighlight(null), 2500);
    }

    // markRead sends each den its own newest ID, to its own channel, once
    // the newest end is on screen; no den is sent another's. Updates go out
    // at most every READ_EVERY.
    function markRead() {
        if (!atBottom.current || document.visibilityState !== 'visible') return;
        const newest = Object.create(null);
        const upTo = Object.create(null);
        for (const t of threadsRef.current) {
            newest[t.den] = t.lastMessage || '';
            upTo[t.den] = readOf(t);
        }
        const targets = readTargets(conv.current.run(), upTo, newest);
        for (const [den, id] of Object.entries(targets)) queueRead(den, threadOf(den)?.channel.id, id);
    }

    // queueRead holds a read to send a thread with the next, at most every
    // READ_EVERY.
    function queueRead(den, channel, id) {
        if (!channel) return;
        const held = unsent.current[den];
        if (!held || held.channel !== channel || compareIds(id, held.id) > 0) unsent.current[den] = { id, channel };
        if (!readTimer.current) readTimer.current = setTimeout(sendRead, READ_EVERY);
    }

    // readable is how far a thread may be told read, given id: never at or
    // past a row of its own the pane knows of and hasn't shown, one the run
    // holds unread and hidden, one on the bar or one a jump couldn't show,
    // but the newest shown row below that, or nothing.
    function readable(den, channel, id) {
        const t = threadsRef.current.find((x) => x.den === den && x.channel.id === channel);
        let cap = (t && readCap(conv.current.run(), den, readOf(t))) || '';
        for (const u of [...unseenRef.current, ...unshown.current]) {
            if (u.den === den && u.channel === channel && (!cap || compareIds(u.id, cap) < 0)) cap = u.id;
        }
        if (!cap || compareIds(id, cap) < 0) return id;
        let best = '';
        for (const m of listRef.current.messages) if (m.den === den && compareIds(m.id, cap) < 0 && compareIds(m.id, best) > 0) best = m.id;
        return best;
    }

    // sendRead sends each thread what was read there, through readable,
    // which every read the pane sends goes through. A den that doesn't take
    // it, as one offline, has the thread's position put back, so it's sent
    // again once the den is back and its newest shows.
    function sendRead() {
        readTimer.current = null;
        for (const [den, { id, channel }] of Object.entries(unsent.current)) {
            const key = threadKey(den, channel);
            const was = readUpTo.current[key] || '';
            const to = readable(den, channel, id);
            if (!to || compareIds(to, was) <= 0) continue;
            readUpTo.current[key] = to;
            api.put(`/api/dens/${den}/channels/${channel}/read`, { message_id: to }).catch(() => {
                if (readUpTo.current[key] === to) readUpTo.current[key] = was;
            });
        }
        unsent.current = Object.create(null);
    }

    const newestKey = threads.map((t) => `${t.den}:${t.lastMessage || ''}`).join(' ');
    useEffect(() => {
        markRead();
    }, [newestKey]);

    // toggled hears that a folded message opened or folded back: the
    // member is reading it, so the list stops following the newest until it
    // next sees where the view is.
    function toggled() {
        atBottom.current = false;
        requestAnimationFrame(checkEdges);
    }

    function scrolled() {
        leavePin();
        checkEdges();
    }

    // leavePin lets the run's pin go once its message isn't drawn, or lies
    // more than a screen from the view, whoever moved it there: the member,
    // or the list following the newest. It holds while they're at it, and
    // no longer. landed is the jump whose own landing leaves it.
    const landed = useRef(null);
    function leavePin() {
        const box = scroller.current;
        const pin = conv.current.view().pin;
        if (!box || !pin) return;
        if (landed.current === pin) {
            landed.current = null;
            return;
        }
        let near = listRef.current.messages.some((m) => m.uid === pin);
        const el = near && rowsIn(box).find((x) => x.dataset.uid === pin);
        if (el) {
            const view = box.getBoundingClientRect();
            const r = el.getBoundingClientRect();
            near = r.bottom >= view.top - box.clientHeight && r.top <= view.bottom + box.clientHeight;
        }
        if (near) return;
        const to = topAnchor();
        conv.current.unpin();
        drawn.current = null;
        draw(to || undefined);
    }

    function checkEdges() {
        const box = scroller.current;
        if (!box) return;
        const fromBottom = box.scrollHeight - box.scrollTop - box.clientHeight;
        // A resize can fire a scroll event without moving anything, before
        // the resize observer pins the list; only a move lets go of the end.
        if (box.scrollTop !== lastTop.current || fromBottom < 80) atBottom.current = fromBottom < 80;
        lastTop.current = box.scrollTop;
        if (box.scrollTop < EDGE) loadOlder();
        if (fromBottom < EDGE) loadNewer();
        if (atBottom.current && !listRef.current.hasNewer) {
            setNewCount(0);
            markRead();
        }
    }

    // unseen are messages that arrived from others while the list followed
    // the newest and that the run holds hidden, as above a den whose times
    // run ahead: the bottom isn't where they are, so reaching it doesn't
    // count them seen, and the bar goes to the earliest. A row that shows
    // leaves them. A thread unread by its own read state whose newest row
    // the run holds hidden from the first draw, where nothing arrives to
    // say so, puts in one for its den, once its page is in.
    // An entry also leaves as its thread leaves or is another channel, as
    // its row is deleted, and as its thread's own read state reaches it;
    // settled are the rows a jump from the bar showed or couldn't show,
    // which are never put in again.
    const [unseen, setUnseen, unseenRef] = useHeld([]);
    const settled = useRef(new Set());
    // unshown are the rows a jump from the bar couldn't show: off the bar,
    // but never covered by a read, until they'd leave it as an entry does.
    const unshown = useRef([]);
    function dropUnseen(gone) {
        unshown.current = unshown.current.filter((u) => !gone(u));
        if (unseenRef.current.some(gone)) setUnseen((us) => us.filter((u) => !gone(u)));
    }
    const readKeys = threads.map((t) => `${threadKey(t.den, t.channel.id)}:${t.readPosition || ''}`).join(' ');
    useLayoutEffect(() => {
        const shownNow = new Set(list.messages.map((m) => m.uid));
        const thread = (u) => threadsRef.current.find((t) => t.den === u.den && t.channel.id === u.channel);
        const stays = (u) => !shownNow.has(u.uid) && thread(u) && compareIds(u.id, readOf(thread(u))) > 0;
        unshown.current = unshown.current.filter(stays);
        let next = unseenRef.current.filter(stays);
        if (list.loaded && !list.hasNewer) {
            const run = conv.current.run();
            for (const t of threadsRef.current) {
                if (next.some((u) => u.den === t.den) || list.waiting?.includes(t.den) || list.failed?.[t.den]) continue;
                // A thread's entry is where its unread the run holds hidden
                // begin, so the bar goes there.
                const id = readCap(run, t.den, readOf(t));
                const uid = id && uidOf(t.den, id);
                if (uid && !shownNow.has(uid) && !settled.current.has(uid)) next = [...next, { den: t.den, channel: t.channel.id, id, uid }];
            }
        }
        if (next.length !== unseenRef.current.length || next.some((u, i) => u !== unseenRef.current[i])) setUnseen(next);
        settleOwed();
    }, [list, readKeys]);

    // toPresent is the bar's click: the earliest message held hidden, where
    // one is, or else the newest. One the jump showed has been seen: its
    // thread is told so, though newer rows lie below, as far as readable
    // lets it; one it couldn't show has had its word said. Either way it
    // leaves the bar for good.
    async function toPresent() {
        const first = unseenRef.current[0];
        if (!first) {
            if (listRef.current.hasNewer) loadNewest();
            else jumpToBottom();
            return;
        }
        const came = await jumpTo(first.den, first.id, { known: true });
        if (!came) return;
        settled.current.add(first.uid);
        setUnseen((us) => us.filter((u) => u.uid !== first.uid));
        if (came === 'shown') queueRead(first.den, first.channel, first.id);
        else unshown.current = [...unshown.current, first];
    }

    // owed are the member's own messages sent through this pane, or seen
    // arriving from another device, and not yet drawn. Whatever way a
    // message went, shown, above the newest, held hidden, missed and loaded
    // again, beside a run with newer, this one check ends each drawn, gone
    // to by a jump, or said not shown. One that shows leaves only once
    // nothing is under way that could hide it again: a load of the newest,
    // a jump, a reload or a den's first page. A pass starts one jump, the
    // earliest owed's, so it never cancels its own, and the next is taken
    // as that ends.
    const owed = useRef([]);
    function owe(t, id) {
        const uid = uidOf(t.den, id);
        if (!owed.current.some((o) => o.uid === uid)) owed.current.push({ den: t.den, id, uid, jumping: false });
        settleOwed();
    }
    function settleOwed() {
        if (!owed.current.length || !mounted.current) return;
        const v = conv.current.view();
        const shownNow = new Set(v.messages.map((m) => m.uid));
        const quiet = !busy.current && !reloading.current.size && !v.waiting.length;
        owed.current = owed.current.filter((o) => threadOf(o.den) && !(quiet && shownNow.has(o.uid)));
        if (busy.current || owed.current.some((o) => o.jumping)) return;
        const o = owed.current.find((x) => !shownNow.has(x.uid) && !v.waiting.includes(x.den) && !reloading.current.has(x.den));
        if (!o) return;
        o.jumping = true;
        jumpTo(o.den, o.id, { known: true }).then((came) => {
            o.jumping = false;
            // One it couldn't show has had its word said, and leaves.
            if (came === 'missed') owed.current = owed.current.filter((x) => x !== o);
            settleOwed();
        });
    }

    // Keep the newest message in view when the list or its box changes size.
    useEffect(() => {
        const box = scroller.current;
        if (!box || typeof ResizeObserver === 'undefined') return undefined;
        const observer = new ResizeObserver(() => {
            if (!atBottom.current || listRef.current.hasNewer) return;
            box.scrollTop = box.scrollHeight;
            lastTop.current = box.scrollTop;
        });
        observer.observe(box);
        observer.observe(content.current);
        return () => observer.disconnect();
    }, []);

    // The pane's foot says how tall it is, for the call's button above it.
    useLayoutEffect(() => {
        const el = foot.current;
        if (!el || typeof ResizeObserver === 'undefined') return undefined;
        const observer = new ResizeObserver(() => setFoot(el.offsetHeight));
        observer.observe(el);
        setFoot(el.offsetHeight);
        return () => {
            observer.disconnect();
            setFoot(0);
        };
    }, []);

    useEffect(() => {
        // A jump names a den's channel and its message: any of the
        // conversation's threads is this pane's.
        const ours = (d, c) => threadsRef.current.some((t) => t.den === d && t.channel.id === c);
        const asked = takeJump();
        const jump = asked && ours(asked.denID, asked.channelID) ? asked : null;
        if (jump?.messageID) jumpTo(jump.denID, jump.messageID, { opening: true });
        else loadNewest();
        const here = (d, c, id) => ours(d, c) && (id ? jumpTo(d, id) : listRef.current.hasNewer ? loadNewest() : jumpToBottom(), true);
        jumpers.add(here);
        const onVisible = () => markRead();
        document.addEventListener('visibilitychange', onVisible);
        // The stream coming back loads every den again; one den's reset
        // reloads that den alone, which no den can make the others' do.
        const stop = onEvent((msg) => {
            if (msg.t === 'reconnected') {
                loadNewest();
                return;
            }
            if (msg.t !== 'den' || !threadOf(msg.d.den)) return;
            if (msg.d.reset) {
                reloadDen(msg.d.den);
                return;
            }
            for (const e of msg.d.events || []) handleEvent(msg.d.den, e);
        });
        return () => {
            mounted.current = false;
            stop();
            jumpers.delete(here);
            document.removeEventListener('visibilitychange', onVisible);
            // Leaving sends what was read without waiting.
            clearTimeout(readTimer.current);
            sendRead();
            clearTimeout(highlightTimer.current);
            filesRef.current.forEach((f) => f.abort?.());
        };
    }, []);

    // The conversation's threads change under it as dens land, go offline
    // or as people says, by den and channel. The run keeps the rows of the
    // dens that stay, the view holds on the topmost of them, the box goes by
    // via.js, and what's open on a row of a thread that left closes. A den
    // whose thread is another channel now both left and joined.
    const threadsKey = threads.map((t) => threadKey(t.den, t.channel.id)).join(' ');
    const seenKey = useRef(threadsKey);
    useLayoutEffect(() => {
        if (seenKey.current === threadsKey) return;
        const was = new Set(seenKey.current.split(' '));
        const now = new Set(threadsKey.split(' '));
        seenKey.current = threadsKey;
        const left = new Set([...was].filter((k) => !now.has(k)).map((k) => k.slice(0, k.lastIndexOf(':'))));
        const joined = [...now].some((k) => !was.has(k));
        conv.current.setThreads(threads.map(idsOf));
        moveVia((v) => viaThreads(v, threads, at, holding()));
        // A den whose state landed after the pane opened may be the one the
        // newest message came through.
        if (joined) moveVia((v) => viaJoined(v, threads, at, holding()));
        if (left.size) closeRows((uid) => left.has(denOfUid(uid)), false);
        draw(staying() || undefined);
    }, [threadsKey]);

    // A box that holds nothing again starts again where it was stranded.
    const holdsNow = text !== '' || files.length > 0 || !!replyTo || editors.length > 0 || picking;
    const heldBefore = useRef(holdsNow);
    useLayoutEffect(() => {
        if (heldBefore.current && !holdsNow) moveVia((v) => viaEmptied(v, threadsRef.current, at));
        heldBefore.current = holdsNow;
    }, [holdsNow]);

    function handleEvent(den, e) {
        const t = threadOf(den);
        const d = e.d;
        if (!t || !d) return;
        // A retention pass reaches every channel of its den at once.
        if (e.t === 'messages.expired') return expired(den, e);
        if (d.channel_id !== t.channel.id) return;
        // As a DM's key comes or changes, what it sealed may open.
        if (e.t === 'dm.key') {
            if (reloading.current.has(den) || listRef.current.messages.some((m) => m.den === den && m.locked)) reloadDen(den);
            return;
        }
        if (e.t === 'message.created') return created(t, d);
        const uid = uidOf(den, d.id);
        if (e.t === 'message.updated') {
            // A swap or a delete changes what the viewer may show.
            setViewing((v) => (v && v.uid === uid ? seen(t, tag(den, d), v.files[v.index]) : v));
            conv.current.event(den, e);
            draw();
        } else if (e.t === 'message.deleted') {
            closeRows((x) => x === uid);
            dropUnseen((u) => u.uid === uid);
            conv.current.event(den, e);
            draw();
        } else if (REACTIONS.has(e.t) || POLLS.has(e.t)) {
            const to = kept();
            conv.current.event(den, e);
            draw(to);
        }
    }

    // created takes a message that arrived in a thread: the box follows its
    // den while it holds nothing, and the list shows it.
    function created(t, d) {
        if (d.nonce) setPending((p) => p.filter((x) => x.nonce !== d.nonce));
        // A den says who wrote a message. One that names the member, which
        // this pane didn't send, while the run is pinned to another den's
        // row is taken as someone else's: no den's word ends a jump to
        // another den's message by loading the newest or by a jump of its
        // own.
        const pin = conv.current.view().pin;
        const mine = d.author_id === t.me.id && (sentHere.current.has(d.nonce) || !pin || denOfUid(pin) === t.den);
        // The den moves the read position past a member's own message.
        if (mine && compareIds(d.id, readOf(t)) > 0) readUpTo.current[threadKey(t.den, t.channel.id)] = d.id;
        moveVia((v) => viaArrived(v, t.den, threadsRef.current, holding()));
        placeNew(t, d, mine);
    }

    // placeNew puts a new message where its den's clock puts it, which is
    // the end only while no other den's clock runs ahead. One that lands
    // above the newest while the list follows it is shown and marked, as
    // a jump does, and isn't read until the newest end shows again.
    function placeNew(t, d, mine) {
        const follow = atBottom.current || mine;
        const { above, below } = far();
        const full = !!below || listRef.current.messages.length >= WINDOW;
        const r = conv.current.event(t.den, { t: 'message.created', d }, { follow, full, above });
        if (r.placed === 'held') return;
        if (r.placed === 'missed') {
            // A den whose first page is still out brings the message with it;
            // either way it's owed its check.
            if (mine) {
                if (!conv.current.view().waiting.includes(t.den)) loadNewest();
                owe(t, d.id);
                return;
            }
            if (conv.current.view().hasNewer) setNewCount((n) => n + 1);
            draw(kept());
            return;
        }
        const uid = uidOf(t.den, d.id);
        // One the run holds hidden while the list follows the newest isn't
        // at the bottom: the member's own is owed a check, and another's
        // waits on the bar until it shows.
        if (r.placed === 'hidden' && mine) {
            draw(kept());
            owe(t, d.id);
            return;
        }
        if (r.placed === 'hidden' && follow) {
            setUnseen((us) => [...us, { den: t.den, channel: t.channel.id, id: d.id, uid }]);
            draw(kept());
            return;
        }
        if (r.placed === 'hidden' || !follow) {
            // The member reads further up: the bar counts it.
            setNewCount((n) => n + 1);
            draw(topAnchor());
            return;
        }
        if (r.below > 0 && !mine) {
            atBottom.current = false;
            draw({ jump: uid });
            mark(uid, d.ref);
            return;
        }
        draw({ bottom: true });
        setTimeout(markRead, 0);
    }

    // closeRows closes what's open on rows gone, by uid: the viewer, the
    // menu, the edit, the dialogs and the mark; and with box, the reply
    // being written to one. With own, the viewer and Delete, which draw
    // from their own state, stay.
    function closeRows(gone, box = true, own = false) {
        const of = (m) => !!m && gone(m.uid);
        if (!own) {
            setViewing((v) => (v && gone(v.uid) ? null : v));
            setDeleting((m) => (of(m) ? null : m));
        }
        setReacting((r) => (r && gone(r.uid) ? null : r));
        setSaving((s) => (s && gone(s.uid) ? null : s));
        setEditing((uid) => (uid && gone(uid) ? null : uid));
        setMenu((open) => (open && gone(open.uid) ? null : open));
        setForwarding((m) => (of(m) ? null : m));
        setSharing((m) => (of(m) ? null : m));
        setHighlight((h) => (h && gone(h.uid) ? null : h));
        if (box && of(replyRef.current)) setReplyTo(null);
    }

    // expired drops what a den's retention pass deleted: its messages up to
    // e.d.through, the den's IDs alone.
    function expired(den, e) {
        const { through } = e.d;
        closeRows((uid) => denOfUid(uid) === den && compareIds(idOfUid(uid), through) <= 0);
        dropUnseen((u) => u.den === den && compareIds(u.id, through) <= 0);
        conv.current.event(den, e);
        draw();
        // A run that lost every message it showed starts again from the newest.
        const v = conv.current.view();
        if (v.hasNewer && !v.messages.length) loadNewest();
    }

    // changed applies to a den's part what the pane learned itself: the
    // answer to the member's own reaction or tick, or messages whose time to
    // disappear came. hold keeps the view where it is.
    function changed(den, fn, hold = false) {
        const to = hold ? kept() : undefined;
        conv.current.change(den, fn);
        draw(to);
    }

    // A message that disappears leaves the list as its time comes, by this
    // computer's clock, each den's from its own part.
    const [looked, setLooked] = useState(0);
    useEffect(() => {
        const now = Date.now();
        const due = dueBy(list.messages, now);
        const next = nextDue(list.messages, now);
        if (!due.length && !next) return undefined;
        const timer = setTimeout(() => {
            const gone = dueBy(listRef.current.messages, Date.now());
            if (!gone.length) {
                setLooked((n) => n + 1);
                return;
            }
            const out = new Set(gone.map((m) => m.uid));
            closeRows((uid) => out.has(uid));
            dropUnseen((u) => out.has(u.uid));
            for (const den of new Set(gone.map((m) => m.den))) {
                const ids = gone.filter((m) => m.den === den).map((m) => m.id);
                conv.current.change(den, (p) => ids.reduce((l, id) => withDelete(l, { id }), p));
            }
            draw();
        }, due.length ? 0 : Math.min(next - now, DUE_WAIT));
        return () => clearTimeout(timer);
    }, [list.messages, looked]);

    // seen is what the viewer shows from a row, with its den.
    function seen(t, m, file, covered) {
        const v = viewed(m, file, covered);
        return v && { ...v, uid: uidOf(t.den, m.id), den: t.den };
    }

    // react adds the member's reaction to a message in its den, or takes it
    // back, and shows it at once. An emoji added counts toward their most
    // used, by its den's name for it.
    async function react(m, item, on) {
        const t = threadOf(m.den);
        if (!t) return;
        setError('');
        try {
            const res = await api.post(`/api/dens/${t.den}/messages/${m.id}/reactions?channel=${t.channel.id}`, { ...item, on });
            if (res.set) changed(t.den, (p) => withReaction(p, 'dm.reactions', { message_id: m.id, ...res.set }), true);
            else changed(t.den, (p) => withReaction(p, on ? 'reaction.added' : 'reaction.removed', { message_id: m.id, member_id: t.me.id, ...item }), true);
        } catch (e) {
            setError(e.message, t.den);
            return;
        }
        if (!on) return;
        loadEmoji().then((l) => {
            const own = item.emoji_id || (item.name && t.emoji?.byName.get(item.name)?.id);
            const key = own ? denKey(t.den, own) : item.emoji ? keyOf({ unicode: item.emoji }, t.den, null, l) : null;
            if (key) noteUses([key]);
        }, () => {});
    }

    function pickReaction(uid, item, chips) {
        const m = listRef.current.messages.find((x) => x.uid === uid);
        const t = m && threadOf(m.den);
        if (!t) return;
        const key = item.emoji ? `u:${item.emoji}` : `d:${item.emoji_id}`;
        const named = item.emoji_id && t.emoji?.all.find((e) => e.id === item.emoji_id)?.name;
        if (!room(chips, key) && !chips.some((c) => c.name && c.name === named)) {
            setError('A message holds at most 20 different emoji.', t.den);
            return;
        }
        react(m, item, true);
    }

    // pick takes the member's pick in the box's menu. A stranded box drops
    // the reply and the files that aren't the picked thread's, by den and
    // channel, and keeps the text.
    function pick(den) {
        const was = viaRef.current;
        const next = viaPicked(was, den, threadsRef.current, !!replyRef.current || filesRef.current.length > 0);
        if (next === was) return;
        if (was.stranded) {
            const theirs = (d, c) => d === next.den && c === next.channel;
            if (replyRef.current && !theirs(replyRef.current.den, replyRef.current.channel_id)) setReplyTo(null);
            const off = filesRef.current.filter((f) => !theirs(f.den, f.channel));
            off.forEach(dropUpload);
            if (off.length) setFiles((cur) => cur.filter((f) => !off.includes(f)));
        }
        moveVia(() => next);
    }

    // reply opens Reply on a message, which goes to its den: the box moves
    // there, unless files for another den are in it.
    function reply(t, m) {
        const v = viaRef.current;
        const attached = filesRef.current.length > 0;
        if (!mayReply(v, t.den, attached)) {
            if (!v.stranded) setError(`Remove the files to reply through ${t.name}.`);
            return;
        }
        moveVia((x) => viaReplied(x, t.den, threadsRef.current, attached));
        setReplyTo(m);
    }

    // boxThread is the thread the box sends through, by den and channel, or
    // null while it may not send: stranded, its thread gone, or holding a
    // reply or files of another thread.
    function boxThread() {
        const v = viaRef.current;
        const t = viaSends(v) ? threadOf(v.den) : null;
        if (!t || t.channel.id !== v.channel) return null;
        const reply = replyRef.current;
        if (reply && (reply.den !== t.den || reply.channel_id !== t.channel.id)) return null;
        if (filesRef.current.some((f) => f.den !== t.den || f.channel !== t.channel.id)) return null;
        return t;
    }

    // addFiles starts uploading files to the box's den and channel, whose
    // they are from then on. Uploads go ahead while the member writes.
    function addFiles(picked) {
        const t = boxThread();
        if (!t || t.closed || t.gate !== '') return;
        const all = [...picked];
        const space = MAX_ATTACHMENTS - filesRef.current.length;
        if (all.length > space) setError(`A message holds at most ${MAX_ATTACHMENTS} files.`);
        const added = all.slice(0, Math.max(0, space)).map((file) => {
            const entry = {
                key: fileKey(), den: t.den, channel: t.channel.id, file, name: file.name || 'pasted image.png', size: file.size, progress: 0,
                progressKey: progressKey(),
            };
            if (t.limits?.file_size && file.size > t.limits.file_size && !mayGoSmaller(file)) {
                entry.error = `This file is larger than this den allows (${formatSize(t.limits.file_size)}).`;
            }
            return entry;
        });
        setFiles((cur) => [...cur, ...added]);
        const send = sendSmaller() ? 'smaller' : 'full';
        for (const entry of added) {
            if (entry.error) continue;
            const up = upload(entry.den, entry.channel, entry.file, entry.name, (progress) => updateFile(entry.key, { progress }), '', send,
                entry.progressKey, (following) => updateFile(entry.key, { following }));
            entry.abort = up.abort;
            up.done.then(
                async (result) => {
                    if (needsPreview(result)) result = await addPreview(entry.den, result);
                    updateFile(entry.key, { result, progress: 1 });
                },
                (e) => updateFile(entry.key, { error: e.message }),
            );
        }
    }

    function updateFile(key, changes) {
        setFiles((cur) => cur.map((f) => (f.key === key ? { ...f, ...changes } : f)));
    }

    // switchVersions sends photos as the other version, at their den.
    function switchVersions(entries, to) {
        for (const f of entries) {
            const from = f.result;
            updateFile(f.key, { switching: true, switchError: '' });
            api.post(`/api/dens/${f.den}/uploads/${from.id}/switch`, { to }).then(
                (result) => {
                    if (!filesRef.current.some((x) => x.key === f.key)) {
                        api.del(`/api/dens/${f.den}/uploads/${result.id}`).catch(() => {});
                        return;
                    }
                    updateFile(f.key, { result, switching: false });
                },
                (e) => updateFile(f.key, { switching: false, switchError: e.message }),
            );
        }
    }

    // dropUpload stops a file's upload, or frees what it took at its den.
    function dropUpload(f) {
        f.abort?.();
        if (f.result) api.del(`/api/dens/${f.den}/uploads/${f.result.id}`).catch(() => {});
    }

    function removeFile(key) {
        const f = filesRef.current.find((x) => x.key === key);
        if (f) dropUpload(f);
        setFiles((cur) => cur.filter((x) => x.key !== key));
    }

    // trySend sends what the box holds through its den, or says false,
    // keeping it, where the box may not send.
    function trySend(words, poll) {
        const t = boxThread();
        if (!t) return false;
        const reply = replyRef.current;
        const held = filesRef.current;
        const entry = {
            nonce: newNonce(), den: t.den, channel: t.channel.id, text: words, reply_to: reply?.id || '', reply_shown: reply?.shown,
            attachments: held.map((f) => f.result), editors: editorsRef.current, poll, failed: false,
            spoilers: notes ? [] : held.filter((f) => f.spoiler && f.result).map((f) => f.result.id),
        };
        setReplyTo(null);
        setFiles([]);
        setEditors([]);
        send(entry);
        return true;
    }

    // send posts a message to the den and channel it was written for, and a
    // retry goes there again, only while that thread is in the conversation.
    // sentHere are the nonces of the messages this pane sent.
    const sentHere = useRef(new Set());
    async function send(entry) {
        if (threadOf(entry.den)?.channel.id !== entry.channel) return;
        sentHere.current.add(entry.nonce);
        if (listRef.current.hasNewer) loadNewest();
        setPending((p) => [...p.filter((x) => x.nonce !== entry.nonce), { ...entry, failed: false }]);
        anchor.current = { bottom: true };
        try {
            const m = await api.post(`/api/dens/${entry.den}/channels/${entry.channel}/messages`, {
                nonce: entry.nonce, text: entry.text, reply_to: entry.reply_to || undefined, reply_shown: entry.reply_shown,
                attachments: entry.attachments.length ? entry.attachments.map((f) => f.id) : undefined,
                editors: entry.editors.length ? entry.editors : undefined,
                poll: entry.poll || undefined,
                spoilers: entry.spoilers?.length ? entry.spoilers : undefined,
            });
            setPending((p) => p.filter((x) => x.nonce !== entry.nonce));
            const key = threadKey(entry.den, entry.channel);
            if (compareIds(m.id, readUpTo.current[key] || '') > 0) readUpTo.current[key] = m.id;
            const t = threadOf(entry.den);
            if (t && t.channel.id === entry.channel) {
                placeNew(t, { ...m, channel_id: entry.channel }, true);
                owe(t, m.id);
            }
        } catch (e) {
            setPending((p) => p.map((x) => (x.nonce === entry.nonce ? { ...x, failed: true, error: e.message } : x)));
        }
    }

    function editLast() {
        const own = listRef.current.messages.filter((m) => m.author_id === threadOf(m.den)?.me.id && !m.forwarded);
        if (own.length) setEditing(own[own.length - 1].uid);
    }

    function jumpToBottom() {
        anchor.current = { bottom: true };
        setNewCount(0);
        setList((l) => ({ ...l }));
    }

    // What each thread shows, and who may do what there, is its den's: in a
    // DM, the other member may edit a message with its author.
    const reacts = (t) => !!t.emoji?.known && !notes;
    const editorsBy = new Map();
    const candidatesOf = (t) => {
        if (!editorsBy.has(t.den)) {
            const other = !notes && t.dm ? t.members.get(t.dm.id) : null;
            editorsBy.set(t.den, other && other.id !== t.me.id && !other.left_at ? [other] : []);
        }
        return editorsBy.get(t.den);
    };
    const inDen = (den, render) => {
        const t = lastOf(den);
        return t ? <InDen t={t}>{render(t)}</InDen> : null;
    };

    const shown = list.messages;
    const byUid = new Map(shown.map((m) => [m.uid, m]));
    // still says whether the list holds the message a dialog opened on: a
    // row under its uid may be another message, which its ref tells.
    const still = (m) => !!m && byUid.has(m.uid) && byUid.get(m.uid).ref === m.ref;
    // Each den's own lines: where its keys changed before v1.9.0, before
    // the first of its rows under the new key; and by its time, wherever
    // that falls among every den's rows, where the other member's keys
    // changed since and who set its disappearing time. With two or more
    // threads each names its den, and stands under its den's line.
    const lines = new Map();
    const after = [];
    const put = (uid, line) => lines.set(uid, [...(lines.get(uid) || []), line]);
    for (const t of threads) {
        const named = several ? t.name : undefined;
        if (t.keys) {
            const names = (id) => (id === t.me.id ? 'You' : name(t.members.get(id)));
            const own = shown.filter((m) => m.den === t.den);
            for (const [id, words] of keyChanges(own, t.keys, names, t.me.id)) {
                put(uidOf(t.den, id), { t, at: Infinity, el: <KeyDivider key={`keys-${t.den}/${id}`} text={words} den={named} /> });
            }
        }
        const who = t.dm ? t.members.get(t.dm.id) : null;
        const changeLine = (when) => ({
            t, at: when,
            el: <KeysChanged key={`changed-${t.den}-${when}`} name={who ? who.display_name : 'The other member'} at={when} den={named}
                onCompare={() => who && onCompare?.(t.den, who)} />,
        });
        const changes = placeLines(list, t.den, t.dm ? t.changes || [] : [], (when) => when);
        for (const [uid, whens] of changes.before) whens.forEach((when) => put(uid, changeLine(when)));
        after.push(...changes.after.map(changeLine));
        if (t.channel.expires_set) {
            const set = t.channel.expires_set;
            const expiryLine = () => ({
                t, at: set.at,
                el: <ExpiryLine key={`expiry-${t.den}-${set.at}`} channel={t.channel} me={t.me.id} nameOf={(id) => name(t.members.get(id))} den={named} />,
            });
            const placed = placeLines(list, t.den, [set], (x) => x.at);
            for (const [uid] of placed.before) put(uid, expiryLine());
            after.push(...placed.after.map(expiryLine));
        }
    }
    const byTime = (a, b) => a.at - b.at;
    const mine = Object.create(null);
    for (const t of threads) mine[t.den] = t.me.id;
    const fresh = newLine(shown, dividers.current, mine).uid;
    const rows = [];
    let prev = null;
    // under is the den whose line what's drawn now stands under: a den's own
    // line counts as its den's, so the row after one of another den's names
    // its den again.
    let under = null;
    const head = (t, key, into) => {
        if (several && under !== t.den) into.push(<DenLine key={key} t={t} />);
        under = t.den;
    };
    for (const m of shown) {
        const t = lastOf(m.den);
        if (!t) continue;
        if (!prev || new Date(prev.created_at).toDateString() !== new Date(m.created_at).toDateString()) {
            rows.push(<DayDivider key={`day-${m.uid}`} time={m.created_at} />);
        }
        const before = rows.length;
        (lines.get(m.uid) || []).sort(byTime).forEach((x, i) => {
            head(x.t, `den-${m.uid}-${i}`, rows);
            rows.push(x.el);
        });
        // A line names the den above the first row and where it changes.
        head(t, `den-${m.uid}`, rows);
        const between = rows.length > before;
        if (m.uid === fresh) rows.push(<div key="unread" class="divider divider-error my-0 cursor-default select-none text-xs text-error">New</div>);
        const compact = continues(prev, m, line, between);
        // A reply's quote is looked up among its own den's rows, and is the
        // loaded copy only where that's the message its seal names.
        const target = m.reply_to ? byUid.get(uidOf(m.den, m.reply_to)) : null;
        const replied = m.reply_to ? (repliesTo(m, target) ? target : m.reply) : null;
        const open = t.gate === '' && !t.closed;
        rows.push(
            <InDen key={m.uid} t={t}>
                <MessageRow
                    uid={m.uid}
                    den={t.den}
                    m={m}
                    compact={compact}
                    line={line}
                    marks={marks}
                    author={t.members.get(m.author_id)}
                    replied={replied}
                    repliedAuthor={replied ? t.members.get(replied.author_id) : null}
                    me={t.me}
                    highlighted={highlight?.uid === m.uid && highlight.ref === m.ref}
                    editing={editing === m.uid}
                    canReply={!m.locked && open}
                    canEdit={editable(m, t.me)}
                    canShare={!notes && !m.locked && !m.poll && !m.forwarded && m.author_id === t.me.id}
                    canForward={!m.locked && !m.poll && (!!m.text.trim() || m.attachments?.length > 0)}
                    canSave={!!t.hasCollections && !m.locked && !t.closed}
                    note={forwarded?.uid === m.uid && forwarded.ref === m.ref ? forwarded.text : ''}
                    canDelete={m.author_id === t.me.id}
                    link={t.url ? linkTo(t.url, t.den, t.channel.id, m.id) : ''}
                    menuOpen={menu?.uid === m.uid}
                    menuAt={menu?.uid === m.uid ? menu.at : null}
                    narrow={narrow}
                    touch={touch}
                    editorNames={(m.editors || []).map((id) => name(t.members.get(id)))}
                    candidates={candidatesOf(t)}
                    canReact={reacts(t) && !m.locked && open}
                    canRemoveReactions={false}
                    nameOf={(id) => name(t.members.get(id))}
                    onReact={(item, on) => react(m, item, on)}
                    onReactPick={(from) => setReacting({ uid: m.uid, anchor: from })}
                    onRemoveReactions={() => {}}
                    onUpdated={(u) => changed(t.den, (p) => withUpdate(p, tag(t.den, u), true))}
                    onPolled={(type, d) => changed(t.den, (p) => withPoll(p, type, d), true)}
                    onProfile={(member, from) => onProfile?.(t.den, member, from)}
                    onMenu={(on, where) => setMenu(on ? { uid: m.uid, at: where } : null)}
                    onReply={() => reply(t, m)}
                    onEdit={() => setEditing(m.uid)}
                    onEditors={() => setSharing(m)}
                    onForward={() => setForwarding(m)}
                    onSave={(from) => setSaving({ uid: m.uid, anchor: from })}
                    onEditDone={() => setEditing(null)}
                    onDelete={() => setDeleting(m)}
                    onJump={(id) => jumpTo(t.den, id, { ref: m.reply_ref })}
                    onView={(f, covered) => setViewing(seen(t, m, f, covered))}
                    onToggle={toggled}
                    denID={t.den}
                    channelID={t.channel.id}
                />
            </InDen>,
        );
        prev = m;
    }
    after.sort(byTime).forEach((x, i) => {
        head(x.t, `den-after-${i}`, rows);
        rows.push(x.el);
    });
    // A message sent shows under the line of the den it went through.
    const sending = [];
    if (!list.hasNewer) {
        for (const p of pending) {
            const t = lastOf(p.den);
            if (!t) continue;
            head(t, `den-${p.nonce}`, sending);
            sending.push(
                <InDen key={p.nonce} t={t}>
                    <PendingRow p={p} me={t.me} line={line} onToggle={toggled} onRetry={byDen.get(p.den)?.channel.id === p.channel ? () => send(p) : null}
                        onDiscard={() => setPending((ps) => ps.filter((x) => x.nonce !== p.nonce))} />
                </InDen>,
            );
        }
    }

    // The box is its thread's, by den and channel: its composer, gate,
    // closed line and limits. A held or closed den's own line stands in the
    // box's place, the menu beside it, and an offline den keeps its box;
    // none is ever swapped for another.
    const vt = threads.find((t) => t.den === via.den && t.channel.id === via.channel)
        || knownThreads.current.get(threadKey(via.den, via.channel)) || threads[0];
    const stranded = via.stranded;
    const counted = newCount + unseen.length;
    const typers = [...new Map(threads.flatMap((t) => t.typing || []).map((m) => [m.display_name, m])).values()];
    // Where a den can't be paged back, or its first page isn't in, the
    // conversation's start isn't known, and a line says which den. An
    // offline den past what this device kept shows the rest once it's
    // connected; one that answered nothing further, or failed, couldn't be
    // loaded, which is said with one thread too, where nothing else says
    // why the list stopped. A single den whose first page failed has its
    // error.
    const stuck = (list.stuck?.older || []).filter((den) => byDen.has(den));
    const waiting = (list.waiting || []).filter((den) => byDen.has(den));
    const keptPast = (den, side) => {
        const why = list.why?.[side]?.[den] || '';
        return !!byDen.get(den).offline && !['unmoved', 'empty', 'failed', 'unreached'].includes(why);
    };
    const stopped = (den, side) => !keptPast(den, side) && (several || !list.failed?.[den]);
    const stuckNewer = (list.stuck?.newer || []).filter((den) => byDen.has(den) && !keptPast(den, 'newer') && !list.failed?.[den]);
    const home = byDen.get(at) || threads[0];
    const one = threads.length === 1 ? threads[0] : null;
    const withFiles = (e) => !stranded && !vt.closed && vt.gate === '' && [...(e.dataTransfer?.types || [])].includes('Files');
    const comparingFiles = comparable(files);
    return (
        <div
            class="relative flex min-h-0 flex-1 flex-col"
            data-message-pane
            onDragOver={(e) => {
                if (!withFiles(e)) return;
                e.preventDefault();
                setDragging(true);
            }}
            onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget) && setDragging(false)}
            onDrop={(e) => {
                if (!withFiles(e)) return;
                e.preventDefault();
                setDragging(false);
                addFiles(e.dataTransfer.files);
            }}
        >
            {dragging && (
                <div class="pointer-events-none absolute inset-2 z-10 flex items-center justify-center rounded-lg border-2 border-dashed border-primary bg-base-100/80 text-lg font-semibold">
                    Drop to attach
                </div>
            )}
            {threads.filter((t) => t.offline).map((t) => (
                <div key={t.den} role="status" class="cursor-default select-none border-b border-warning/40 bg-warning/10 px-4 py-1 text-sm" data-den-offline={t.den}>
                    {several ? <>{t.name} is offline. You're reading what this device kept of it.</> : OFFLINE_NOTE}
                </div>
            ))}
            <div ref={scroller} data-scroller class="min-h-0 flex-1 overflow-y-auto px-4 pb-6 pt-2" style={backgroundStyle(background)} onScroll={scrolled}>
                <div ref={content}>
                    {list.loaded && !list.hasOlder && !stuck.length && !waiting.length && (
                        <div class="cursor-default select-none py-6 text-center text-sm text-base-content/60">
                            {one ? (
                                notes ? (
                                    <>
                                        <p>{one.retention ? `Your notes are deleted after ${keptFor(one.retention)}.` : 'This is the start of your notes.'}</p>
                                        <p class="text-xs">End-to-end encrypted: only your devices can read them.</p>
                                    </>
                                ) : one.dm && (
                                    <>
                                        <p>
                                            {one.retention
                                                ? `Messages with ${one.dm.display_name} are deleted after ${keptFor(one.retention)}.`
                                                : `This is the start of your conversation with ${one.dm.display_name}.`}
                                        </p>
                                        <p class="text-xs">
                                            End-to-end encrypted: only the two of you can read it.{' '}
                                            <button type="button" class="link link-primary" onClick={() => onCompare?.(one.den, one.dm)}>Compare codes</button>
                                        </p>
                                    </>
                                )
                            ) : (
                                <>
                                    {notes ? (
                                        <>
                                            <p>This is the start of your notes.</p>
                                            <p class="text-xs">End-to-end encrypted: only your devices can read them.</p>
                                        </>
                                    ) : (
                                        <>
                                            {home.dm && <p>This is the start of your conversation with {home.dm.display_name}.</p>}
                                            <p class="text-xs">
                                                End-to-end encrypted: only the two of you can read it.{' '}
                                                <button type="button" class="link link-primary" onClick={() => onSide?.()}>Compare codes</button>
                                            </p>
                                        </>
                                    )}
                                    {threads.filter((t) => t.retention).map((t) => (
                                        <p key={t.den} class="text-xs">Messages through {t.name} are deleted after {keptFor(t.retention)}.</p>
                                    ))}
                                </>
                            )}
                        </div>
                    )}
                    {stuck.map((den) => (stopped(den, 'older') ? (
                        <StoppedLine key={den} t={byDen.get(den)} side={list.failed?.[den] ? 'all' : 'older'} />
                    ) : several && keptPast(den, 'older') && (
                        <div key={den} class="cursor-default select-none py-3 text-center text-xs text-base-content/60" data-den-stuck={den}>
                            Older messages through {byDen.get(den).name} show once it's connected.
                        </div>
                    )))}
                    {several && waiting.map((den) => (
                        <div key={den} class="cursor-default select-none py-1 text-center text-xs text-base-content/60" data-den-waiting={den}>
                            Waiting for {byDen.get(den).name}…
                        </div>
                    ))}
                    {/* A single den offline says so above, as a channel's does, and loads no further. */}
                    {list.hasOlder && !one?.offline && <div class="py-3 text-center"><span class="loading loading-dots loading-sm"></span></div>}
                    {!list.loaded && !error && <span class="loading loading-spinner"></span>}
                    {rows}
                    {stuckNewer.map((den) => <StoppedLine key={den} t={byDen.get(den)} side="newer" />)}
                    {sending}
                    {list.hasNewer && <div class="py-3 text-center"><span class="loading loading-dots loading-sm"></span></div>}
                </div>
            </div>
            {/* The pane's foot, the composer among it, which the call's button
                floats above. */}
            <div ref={foot}>
                {(list.hasNewer || counted > 0) && (
                    <div class="flex cursor-default select-none items-center justify-between bg-primary px-4 py-1 text-sm text-primary-content">
                        <span>
                            {counted > 0 ? `${counted} new message${counted === 1 ? '' : 's'}` : "You're viewing older messages"}
                        </span>
                        <button type="button" class="btn btn-ghost btn-xs" onClick={toPresent} data-to-present>
                            Jump to present
                        </button>
                    </div>
                )}
                {error && <Notice kind="error" class="mx-4 my-1">{error}</Notice>}
                <InDen t={vt}>
                    {/* A box stranded beside a single thread still says so, and
                        the menu picks that thread. */}
                    {(several || stranded) && <ViaRow via={via} thread={vt} threads={threads} bound={!stranded && (!!replyTo || files.length > 0)} onPick={pick} />}
                    {!stranded && !vt.closed && vt.gate !== '' && (
                        <DMGate denID={vt.den} gate={vt.gate} dm={vt.dm} notes={notes} onCompare={() => vt.dm && onCompare?.(vt.den, vt.dm)} />
                    )}
                    {!stranded && vt.closed ? (
                        <div class="cursor-default select-none border-t border-base-300 px-4 py-3 text-sm text-base-content/60">{vt.closed}</div>
                    ) : !stranded && vt.gate !== '' ? null : (
                        <Composer
                            denID={vt.den}
                            limits={vt.limits}
                            placeholder={notes ? 'Write a note' : vt.dm ? `Message @${vt.dm.username}` : 'Message'}
                            replyTo={replyTo}
                            replyAuthor={replyTo ? lastOf(replyTo.den)?.members.get(replyTo.author_id) : null}
                            typing={typers}
                            files={files}
                            onAddFiles={addFiles}
                            onRemoveFile={removeFile}
                            canSpoil={!notes}
                            onSpoiler={(key, on) => updateFile(key, { spoiler: on })}
                            onCompare={setComparing}
                            onCancelReply={() => setReplyTo(null)}
                            candidates={candidatesOf(vt)}
                            mentionable={null}
                            channels={vt.url ? vt.channels || null : null}
                            channelLink={(id) => channelLinkTo(vt.url, vt.den, id)}
                            polls={false}
                            everyone={false}
                            shares={!notes}
                            editors={editors}
                            onEditors={setEditors}
                            onSend={trySend}
                            onEditLast={editLast}
                            onTyping={() => viaSends(viaRef.current) && onTyping?.(viaRef.current.den)}
                            narrow={narrow}
                            touch={touch}
                            text={text}
                            onText={setText}
                            sharing={picking}
                            onSharing={setPicking}
                        />
                    )}
                </InDen>
            </div>
            {viewing && inDen(viewing.den, (t) => (
                <Viewer denID={t.den} at={viewing.at} files={viewing.files} index={viewing.index} onClose={() => setViewing(null)}
                    onIndex={(index) => setViewing((v) => v && { ...v, index })} />
            ))}
            {deleting && inDen(deleting.den, (t) => (
                <DeleteDialog denID={t.den} m={deleting} author={t.members.get(deleting.author_id)} me={t.me} onClose={() => setDeleting(null)} />
            ))}
            {still(sharing) && inDen(sharing.den, (t) => (
                <EditorsDialog denID={t.den} channelID={t.channel.id} m={sharing} candidates={candidatesOf(t)} onClose={() => setSharing(null)} />
            ))}
            {still(forwarding) && inDen(forwarding.den, (t) => (
                <Forward denID={t.den} channelID={t.channel.id} m={forwarding} onClose={() => setForwarding(null)}
                    onDone={(e) => {
                        setForwarding(null);
                        setForwarded({ uid: forwarding.uid, ref: forwarding.ref, text: `Forwarded to ${placeName(e)}` });
                        clearTimeout(forwardedTimer.current);
                        forwardedTimer.current = setTimeout(() => setForwarded(null), 2500);
                    }} />
            ))}
            {reacting && byUid.has(reacting.uid) && inDen(byUid.get(reacting.uid).den, (t) => (
                <ReactingPicker m={byUid.get(reacting.uid)} me={t.me} anchor={reacting.anchor} sheet={narrow}
                    onPick={(item, chips) => pickReaction(reacting.uid, item, chips)} onClose={() => setReacting(null)} />
            ))}
            {saving && byUid.has(saving.uid) && inDen(byUid.get(saving.uid).den, (t) => (
                <SavePicker denID={t.den} channelID="" messageID={byUid.get(saving.uid).id} collections={t.collections || []} staff={isStaff(t.role)}
                    anchor={saving.anchor} narrow={narrow} onClose={() => setSaving(null)} />
            ))}
            {comparing !== null && comparingFiles.some((f) => f.key === comparing) && inDen(comparingFiles[0].den, (t) => (
                <Compare denID={t.den} files={comparingFiles} index={comparingFiles.findIndex((f) => f.key === comparing)} limits={t.limits}
                    onIndex={(i) => setComparing(comparable(filesRef.current)[i]?.key ?? null)} onSwitch={switchVersions}
                    onClose={() => setComparing(null)} />
            ))}
        </div>
    );
}

// InDen gives what it holds its den's context: where its pictures come
// from, its emoji and what its links open.
function InDen({ t, children }) {
    return (
        <DenContext.Provider value={t.den}>
            <EmojiContext.Provider value={t.emoji ?? null}>
                <LinkContext.Provider value={t.links ?? null}>{children}</LinkContext.Provider>
            </EmojiContext.Provider>
        </DenContext.Provider>
    );
}

// DenLine heads a den's rows in a conversation of two or more threads: the
// den's name, its own choosing, and its address's host, each a text child
// of its own and never one string, so no name can write a host beside
// itself, and what's read is the text in order.
function DenLine({ t }) {
    return (
        <div class="divider my-1 h-auto cursor-default select-none text-xs text-base-content/60" data-den-line={t.den}>
            <span class="flex min-w-0 max-w-[80%] shrink flex-wrap items-baseline justify-center gap-x-1.5 whitespace-normal text-center">
                <span class="min-w-0 break-words">Through <span class="font-medium text-base-content/80" data-den-name>{t.name}</span></span>
                {' '}
                <span class="min-w-0 break-all text-base-content/50" data-den-host>{t.host}</span>
            </span>
        </div>
    );
}

// StoppedLine says a den's messages couldn't be loaded one way, side
// 'older' or 'newer', as from a den that answered nothing further, or at
// all, 'all', for one none of whose rows came: its name and its host, each
// a text child of its own.
function StoppedLine({ t, side }) {
    return (
        <div class="cursor-default select-none py-3 text-center text-xs text-base-content/60" data-den-stopped={t.den} data-side={side}>
            Couldn't load {side === 'all' ? 'messages' : `${side} messages`} from <span class="font-medium text-base-content/80" data-den-name>{t.name}</span>
            {' '}
            <span class="break-all text-base-content/50" data-den-host>{t.host}</span>
        </div>
    );
}

// VIA_BOUND is why the box's den doesn't change while it holds a reply or
// files, which are one den's.
const VIA_BOUND = 'Remove the reply and files to change den.';

// ViaRow names the den the box's next message goes through, with the menu
// that changes it, and what holds of that den: that its messages
// disappear, or that it left the conversation. bound disables the menu.
function ViaRow({ via, thread, threads, bound, onPick }) {
    const after = thread.channel?.expires_after || 0;
    return (
        <div class="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 px-4 pb-1 pt-1 text-xs text-base-content/70" data-via-row>
            {/* The button's own words say it, for whoever reads them. */}
            <span class="cursor-default select-none" aria-hidden="true">Through</span>
            <ViaMenu via={via} thread={thread} threads={threads} bound={bound} onPick={onPick} />
            {after > 0 && (
                <span class="inline-flex cursor-default select-none items-center gap-1" data-via-expiry>
                    <TimerIcon size="h-3 w-3" />
                    Disappears after {afterText(after)}
                </span>
            )}
            {via.stranded && (
                <p class="basis-full font-medium text-base-content" role="status" data-via-stranded={via.den}>
                    {thread.name} is no longer part of this conversation. Pick a den to send through.
                </p>
            )}
        </div>
    );
}

// SHEET_OPTION is a den's row in the box's menu as a sheet, two lines tall.
const SHEET_OPTION = 'flex min-h-12 w-full shrink-0 items-center gap-3 px-4 py-1 text-left hover:bg-base-200 focus-visible:bg-base-200 focus-visible:outline-none active:bg-base-300';

// ViaMenu is the box's den, as a button, and the menu of the conversation's
// dens that picks another: under it, or on the phone layout a sheet. The
// button has no label of its own: what's read is its text in order, the
// den's name and host each a text child of its own. Only a name is cut
// short: a host is drawn whole, wrapping, as its end is what tells one den
// from another.
function ViaMenu({ via, thread, threads, bound, onPick }) {
    const narrow = useNarrow();
    const [open, setOpen] = useState(false);
    const box = useRef(null);
    const opener = useRef(null);
    const list = useRef(null);
    const dropdown = open && !narrow && !bound;
    useEffect(() => {
        if (!dropdown) return undefined;
        (list.current?.querySelector('[aria-checked="true"]') || list.current?.querySelector('[role="menuitemradio"]'))?.focus();
        const away = (e) => !box.current?.contains(e.target) && setOpen(false);
        document.addEventListener('pointerdown', away);
        return () => document.removeEventListener('pointerdown', away);
    }, [dropdown]);
    function close() {
        setOpen(false);
        opener.current?.focus();
    }
    function choose(den) {
        close();
        onPick(den);
    }
    const options = threads.map((t) => (
        <ViaOption key={t.den} t={t} on={t.den === via.den && t.channel.id === via.channel} sheet={narrow} onPick={() => choose(t.den)} />
    ));
    return (
        <div ref={box} class="relative inline-flex min-w-0" title={bound ? VIA_BOUND : undefined}>
            <button ref={opener} type="button" class="btn btn-ghost btn-xs h-auto min-h-6 min-w-0 max-w-full flex-wrap justify-start gap-x-1 px-1 text-left font-normal normal-case"
                data-via={via.den}
                aria-haspopup="menu" aria-expanded={open && !bound} disabled={bound} onClick={() => setOpen(!open)}
                onKeyDown={(e) => {
                    if (e.key !== 'ArrowDown' || open) return;
                    e.preventDefault();
                    setOpen(true);
                }}>
                <span class="sr-only">Your next message goes through</span>
                {' '}
                <span class="min-w-0 truncate font-semibold text-base-content" data-via-name>{thread.name}</span>
                {' '}
                <span class="min-w-0 whitespace-normal break-all" data-via-host>{thread.host}</span>
                {' '}
                <span class="sr-only">Change den</span>
                <ChevronIcon down size="h-3 w-3" />
            </button>
            {bound && <span class="sr-only">{VIA_BOUND}</span>}
            {dropdown && (
                <ul ref={list} role="menu" aria-label="Den to send through" class={`${MENU} absolute bottom-full left-0 z-20 mb-1 w-64`}
                    onKeyDown={(e) => menuKeys(e, list.current, close, () => setOpen(false))}>
                    {options}
                </ul>
            )}
            {open && narrow && !bound && <Sheet label="Den to send through" onClose={() => setOpen(false)}>{options}</Sheet>}
        </div>
    );
}

// ViaOption is a den in the box's menu: its name and host, each its own
// element, and Offline or Verified where they hold.
function ViaOption({ t, on, sheet, onPick }) {
    const button = (
        <button type="button" role="menuitemradio" aria-checked={on} tabIndex={sheet ? undefined : -1} data-via-option={t.den} onClick={onPick}
            class={sheet ? SHEET_OPTION : 'pointer-coarse:min-h-11'}>
            <span class="flex min-w-0 flex-1 flex-col items-start text-left">
                <span class="max-w-full truncate font-medium">{t.name}</span>
                {' '}
                <span class="max-w-full whitespace-normal break-all text-xs text-base-content/60">{t.host}</span>
            </span>
            {t.offline && <>{' '}<span class="badge badge-ghost badge-sm shrink-0">Offline</span></>}
            {t.verified && <>{' '}<span class="badge badge-ghost badge-sm shrink-0">Verified</span></>}
            <span class={`h-3.5 w-3.5 shrink-0 ${on ? '' : 'invisible'}`}><MenuIcon name="read" size="h-3.5 w-3.5" /></span>
        </button>
    );
    return sheet ? button : <li role="none">{button}</li>;
}

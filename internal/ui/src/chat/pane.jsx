// What a channel's pane and a conversation's are both made of: the list
// as it's scrolled and put back where it was, where its view stands
// beside its newest message and its New line, with the bars that say so,
// a drag of files from another program over the pane, what's open over
// the rows, the watch for messages whose time to disappear came, and what
// both say to the service, a message sent from a draft among it. Each pane
// keeps its own list, read positions and rows, and gives these what
// differs; what the box holds is its place's draft's (drafts.js).

import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { api } from '../core/api.js';
import { newNonce } from '../core/ids.js';
import { freeUpload, uploadAgain } from './drafts.js';
import { denKey, keyOf, loadEmoji, noteUses } from './emoji.js';
import { PAGE } from '../core/paging.js';
import { room } from './reactions.js';
import { dueBy, nextDue } from '../private/private.js';
import { setFoot } from '../voice/voice.jsx';
import { placeName } from './forward.jsx';
import { dayTime } from '../ui/components.jsx';
import { DUE_WAIT, EDGE, farRows, keepPlace, pageFor, placeAnchor, rowsIn, topRow } from './messagelist.js';
import { clock } from './messagerow.jsx';

// useScroll is a pane's list as it's scrolled: scroller, its box, and
// content, what the box holds; anchor, where the next draw puts it, its
// end, a row back where it sat, or a row a jump centers (see placeAnchor);
// atBottom, whether the view is at the newest end; and lastTop, where it
// last was. top is the topmost row in view, as an anchor; far the rows far
// beyond the view; and nextPage how many messages the page beyond an end
// asks for. bar is what holds the bar over unread, above the box, over
// how tall it stands, and moved where the bar's coming or going put the
// list, until that move's scroll event comes (see NewBar): own says
// whether an event is that one, which is no look's to take.
export function useScroll() {
    const scroller = useRef(null);
    const content = useRef(null);
    const anchor = useRef(null);
    const atBottom = useRef(true);
    const lastTop = useRef(0);
    const bar = useRef(null);
    const moved = useRef(null);
    const over = () => bar.current?.offsetHeight || 0;
    const own = () => {
        const to = moved.current;
        moved.current = null;
        return to !== null && scroller.current?.scrollTop === to;
    };
    const top = (skip) => (scroller.current ? topRow(scroller.current, skip, over()) : null);
    const far = () => (scroller.current ? farRows(scroller.current) : { above: null, below: null });
    const nextPage = (end) => (scroller.current ? pageFor(scroller.current, end) : PAGE);
    return { scroller, content, anchor, atBottom, lastTop, bar, moved, over, own, top, far, nextPage };
}

// edges gives a pane its look at where its list is scrolled to, checkEdges,
// taken at each scroll and each draw: whether the view is at the newest
// end; the next page, older or newer, where it's near an end; and end,
// where it's at the newest end of a run that holds the newest message.
// toggled hears that a folded message opened or folded back. The member is
// reading it, so the list stops following the newest until it next sees
// where the view is: otherwise it would follow the message's change of
// size to the end.
export function edges({ scroller, atBottom, lastTop }, listRef, { older, newer, end }) {
    function checkEdges() {
        const box = scroller.current;
        if (!box) return;
        const fromBottom = box.scrollHeight - box.scrollTop - box.clientHeight;
        // A resize can fire a scroll event without moving anything, before
        // the resize observer pins the list; only a move lets go of the end.
        if (box.scrollTop !== lastTop.current || fromBottom < 80) atBottom.current = fromBottom < 80;
        lastTop.current = box.scrollTop;
        if (box.scrollTop < EDGE) older();
        if (fromBottom < EDGE) newer();
        if (atBottom.current && !listRef.current.hasNewer) end();
    }
    function toggled() {
        atBottom.current = false;
        requestAnimationFrame(checkEdges);
    }
    return { checkEdges, toggled };
}

// useAnchor puts the list where its anchor says as each run is drawn, and
// then tells the pane, placed, with the anchor it went to, if it had one.
export function useAnchor({ scroller, anchor, over, moved }, list, placed) {
    useLayoutEffect(() => {
        const box = scroller.current;
        const a = anchor.current;
        anchor.current = null;
        if (!box || !list.loaded) return;
        if (a) {
            placeAnchor(box, a, over());
            // The draw's own look takes this in, whatever the bar did first.
            moved.current = null;
        }
        placed(a);
    }, [list]);
}

// useEndPinned keeps the newest message in view when the list or its box
// changes size: a growing composer, a rotated phone, text rewrapping.
export function useEndPinned({ scroller, content, atBottom, lastTop }, listRef) {
    useEffect(() => {
        const box = scroller.current;
        if (!box || typeof ResizeObserver === 'undefined') return undefined;
        const observer = new ResizeObserver(() => {
            if (!atBottom.current || listRef.current.hasNewer) return;
            box.scrollTop = box.scrollHeight;
            // The scroll event this causes can arrive after more layout
            // changes; it isn't the member moving away from the end.
            lastTop.current = box.scrollTop;
        });
        observer.observe(box);
        observer.observe(content.current);
        return () => observer.disconnect();
    }, []);
}

// useWhere is where a pane's view stands, beside its newest message and
// its New line, which both panes keep one way:
//
//   - away, that the page put the view somewhere but the newest, by a
//     jump or at the place the member left, so the foot's bar offers the
//     way to the present though the run may hold the newest; and back,
//     where a quote's jump came from, which the bar offers beside it. went
//     sets them as such a draw is asked for, arrived clears them at the
//     newest, and takeBack takes the way back as it's used.
//   - here, where the view is now, as a place to come back to: the newest
//     end, or the topmost row in view where it sits.
//   - above, whether the New line lies above the view and hasn't been in
//     it, which the bar over the list shows by (see NewBar); read ends it,
//     as the member says they've read the channel or goes to the line.
//   - note, taken at each scroll and each draw with where the New line
//     lies, fresh (see unreadOf): it looks for the line, and records the
//     place the pane is left at, which keepPlace takes as the pane goes,
//     with keys() as they are then: a conversation is what its threads
//     are as it's left. A pane that never loaded keeps what was.
export function useWhere(scroll, listRef, keys) {
    const { scroller, atBottom } = scroll;
    const [away, setAway] = useState(false);
    const [back, setBack] = useState(null);
    const [above, setAbove] = useState(false);
    const seen = useRef(false);
    const place = useRef(undefined);
    const keysOf = useRef(keys);
    keysOf.current = keys;
    useEffect(() => () => {
        if (place.current !== undefined) keepPlace(keysOf.current(), place.current);
    }, []);

    const atNewest = () => atBottom.current && !listRef.current.hasNewer;
    const here = () => (atNewest() ? { bottom: true } : scroll.top());

    // A jump may leave the list's scrollTop as it was, which alone says
    // nothing of the end: the view counts as away until the next look
    // finds it there.
    function went(from = null) {
        atBottom.current = false;
        setAway(true);
        if (from) setBack((b) => b || from);
    }

    function arrived() {
        setAway(false);
        setBack(null);
    }

    function read() {
        seen.current = true;
        setAbove(false);
    }

    function note(fresh) {
        const box = scroller.current;
        if (!box || !listRef.current.loaded) return;
        place.current = atNewest() ? null : scroll.top();
        if (seen.current) return;
        let side = fresh.lies;
        if (side === 'drawn') {
            // The line stands over its row, so the row's top says where it is.
            const el = rowsIn(box).find((x) => x.dataset.uid === fresh.uid);
            if (!el) return;
            const view = box.getBoundingClientRect();
            const top = el.getBoundingClientRect().top;
            side = top <= view.top ? 'above' : top >= view.bottom ? 'below' : 'in';
        }
        seen.current = side === 'in';
        setAbove(side === 'above');
    }

    return { away, back, above, here, went, arrived, takeBack: () => setBack(null), read, note };
}

// newWords is what the bar over unread says of them: how many, with a +
// where the run doesn't hold them all, and since when, by the time alone
// for today's, where the first is known.
export function newWords({ count, more, since }, now = Date.now()) {
    const n = `${count}${more ? '+' : ''} new`;
    if (!since) return `${n} message${count === 1 && !more ? '' : 's'}`;
    const today = new Date(since).toDateString() === new Date(now).toDateString();
    return `${n} since ${today ? clock(since) : dayTime(since)}`;
}

// NewBar is the bar over a list while its New line lies above the view,
// fresh being what it says, or null with none to show; its click goes to
// the line. It takes room of its own above the list's box, never the
// list's: a player may scroll under the box's top edge, and nothing of the
// page's stands in front of one. So the box's top moves as the bar comes
// and goes, and in that draw the list is scrolled by as much, from where
// it last was, which keeps each row where it is on screen; at the newest
// end that is the end still, and within the bar's height of the list's
// top the rest is the browser's to hold. A scroll event follows a move,
// and only then: it's marked for the pane to pass over.
export function NewBar({ scroll, fresh, onClick }) {
    const { scroller, bar, lastTop, moved } = scroll;
    const height = useRef(0);
    useLayoutEffect(() => {
        const box = scroller.current;
        const by = (bar.current?.offsetHeight || 0) - height.current;
        height.current += by;
        if (!box || !by) return;
        const was = box.scrollTop;
        box.scrollTop = lastTop.current + by;
        lastTop.current = box.scrollTop;
        if (lastTop.current !== was) moved.current = lastTop.current;
    }, [!!fresh]);
    return (
        <div ref={bar} class="shrink-0">
            {fresh && (
                <button type="button" class="block w-full cursor-pointer select-none bg-primary px-4 py-1 text-center text-sm text-primary-content"
                    data-unread-bar onClick={onClick}>
                    {newWords(fresh)}
                </button>
            )}
        </div>
    );
}

// PresentBar is the bar at a pane's foot while its view is away from the
// newest message: how many came meanwhile, count, the way back to where a
// quote's jump came from, where back says there is one, and the way to the
// present.
export function PresentBar({ count, back, onBack, onPresent }) {
    return (
        <div class="flex cursor-default select-none flex-wrap items-center justify-between gap-x-2 bg-primary px-4 py-1 text-sm text-primary-content">
            <span>{count > 0 ? `${count} new message${count === 1 ? '' : 's'}` : "You're viewing older messages"}</span>
            <span class="flex flex-wrap items-center gap-x-1">
                {back && <button type="button" class="btn btn-ghost btn-xs" onClick={onBack} data-back-to-place>Back to where you were</button>}
                <button type="button" class="btn btn-ghost btn-xs" onClick={onPresent} data-to-present>Jump to present</button>
            </span>
        </div>
    );
}

// useFoot is a pane's foot, the composer among it, which says how tall it
// is, for the call's button that floats above it.
export function useFoot() {
    const foot = useRef(null);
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
    return foot;
}

// A drag begun in the page carries this type, which no drag from another
// program does: a picture dragged in the page lists Files too. It goes
// with the drag, so a drag whose end the page never hears leaves nothing
// behind.
export const DRAG_OWN = 'application/x-dens-page';
globalThis.window?.addEventListener?.('dragstart', (e) => e.dataTransfer?.setData(DRAG_OWN, '1'), true);

// fromOutside says a drag carries files from another program.
export function fromOutside(e) {
    const types = [...(e.dataTransfer?.types || [])];
    return types.includes('Files') && !types.includes(DRAG_OWN);
}

// useDrop takes files dragged over a pane from another program for the
// message being written, add, while the pane's box takes files, as takes
// says when asked. on are the pane's handlers, and veil what it shows
// while a drag is over it.
export function useDrop(takes, add) {
    const [dragging, setDragging] = useState(false);
    const withFiles = (e) => takes() && fromOutside(e);
    const on = {
        onDragOver: (e) => {
            if (!withFiles(e)) return;
            e.preventDefault();
            setDragging(true);
        },
        onDragLeave: (e) => !e.currentTarget.contains(e.relatedTarget) && setDragging(false),
        onDrop: (e) => {
            if (!withFiles(e)) return;
            e.preventDefault();
            setDragging(false);
            add(e.dataTransfer.files);
        },
    };
    const veil = dragging && (
        <div class="pointer-events-none absolute inset-2 z-10 flex items-center justify-center rounded-lg border-2 border-dashed border-primary bg-base-100/80 text-lg font-semibold">
            Drop to attach
        </div>
    );
    return { on, veil };
}

// useOverlays is what's open over a pane's rows, each row named as its
// pane names its rows, beside the ref a sealed row carries, so another
// message a den puts under the name meanwhile isn't taken for it:
//
//   - highlight, the row a jump marks for a moment, which mark sets; its
//     timer is the pane's to clear as it goes.
//   - menu, the message whose ⋯ menu is open, with where a right click
//     opened it, if one did.
//   - deleting, the message whose delete waits on the member's word.
//   - forwarding, the message Forward opened on, as it was then, and
//     forwarded, the one just sent, with where to, which its row says for
//     a moment; noteForward sets it as Forward is done.
//   - reacting, the message whose picker is open to react to it, with
//     what opened it, and saving, the one whose Save to collection picker
//     is open.
//   - editing, the message being edited, and sharing, the member's own
//     message whose other editors they're picking, as it was when they
//     started.
//   - viewing, what the viewer shows, and comparing, the key of the file
//     whose two versions the member compares.
//
// What closes as a row goes is each pane's own.
export function useOverlays() {
    const [highlight, setHighlight] = useState(null);
    const highlightTimer = useRef(null);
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
    const [viewing, setViewing] = useState(null);
    const [comparing, setComparing] = useState(null);

    function mark(row) {
        setHighlight(row);
        clearTimeout(highlightTimer.current);
        highlightTimer.current = setTimeout(() => setHighlight(null), 2500);
    }

    // dropHeld closes Forward and Let others edit as the list they opened
    // over is replaced: what the new one holds isn't what the member picked.
    function dropHeld() {
        setForwarding(null);
        setSharing(null);
    }

    function noteForward(row, place) {
        setForwarding(null);
        setForwarded({ ...row, text: `Forwarded to ${placeName(place)}` });
        clearTimeout(forwardedTimer.current);
        forwardedTimer.current = setTimeout(() => setForwarded(null), 2500);
    }

    return {
        highlight, setHighlight, highlightTimer, mark, menu, setMenu, deleting, setDeleting, forwarding, setForwarding, forwarded, noteForward,
        reacting, setReacting, saving, setSaving, editing, setEditing, sharing, setSharing, viewing, setViewing, comparing, setComparing, dropHeld,
    };
}

// useDue has a pane's messages leave its list as their time to disappear
// comes, by this computer's clock, as the den and the local service take
// them too: a page doesn't wait on them to stop showing one, as while the
// den is offline. gone takes those due, as the list holds them then.
export function useDue(list, listRef, gone) {
    const [looked, setLooked] = useState(0);
    useEffect(() => {
        const now = Date.now();
        const due = dueBy(list.messages, now);
        const next = nextDue(list.messages, now);
        if (!due.length && !next) return undefined;
        const timer = setTimeout(() => {
            const out = dueBy(listRef.current.messages, Date.now());
            if (out.length) gone(out);
            else setLooked((n) => n + 1);
        }, due.length ? 0 : Math.min(next - now, DUE_WAIT));
        return () => clearTimeout(timer);
    }, [list.messages, looked]);
}

// postMessage sends a den's channel a message waiting to go, as its entry
// holds it: its files are its draft's (drafts.js), and spoil says the
// place takes spoilers. The service answers 410 where a file of the
// message may be waiting to be sent no longer, a DM's it forgot as it
// started again or one the den dropped after its hour. Then each file
// goes up again from the page's copy, once, and the message is posted
// again; onFiles hears the files as they are then, for a retry.
export async function postMessage(den, channel, entry, onFiles = () => {}) {
    try {
        return await post(den, channel, entry, entry.files);
    } catch (e) {
        if (!entry.files.length || e.status !== 410) throw e;
    }
    const again = await uploadAgain(entry.files);
    onFiles(again.files);
    if (again.error) throw again.error;
    return post(den, channel, entry, again.files);
}

function post(den, channel, entry, files) {
    const spoilers = entry.spoil ? files.filter((f) => f.spoiler).map((f) => f.result.id) : [];
    return api.post(`/api/dens/${den}/channels/${channel}/messages`, {
        nonce: entry.nonce, text: entry.text, reply_to: entry.reply_to || undefined, reply_shown: entry.reply_shown,
        attachments: files.length ? files.map((f) => f.result.id) : undefined,
        editors: entry.editors.length ? entry.editors : undefined,
        poll: entry.poll || undefined,
        spoilers: spoilers.length ? spoilers : undefined,
    });
}

// outgoing is a message the box sends, as a pane's pending row holds it,
// from what its draft held: held, as takeDraft gave it. post sends the
// fields the den takes and no other.
export function outgoing(text, poll, held, editors, spoil) {
    return {
        nonce: newNonce(), text, reply_to: held.reply?.id || '', reply_shown: held.reply?.shown, files: held.files,
        attachments: held.files.map((f) => f.result), editors, poll, spoil, failed: false,
        // What its row draws until the den answers: the message it replies
        // to, and when it went.
        reply: held.reply || null, at: Date.now(),
    };
}

// discard frees the uploads of a message that didn't go and won't.
export function discard(entry) {
    for (const f of entry.files || []) if (f.result) freeUpload(f.den, f.result.id);
}

// NO_ROOM is what a pane says where a message has no room for the emoji
// picked.
export const NO_ROOM = 'A message holds at most 20 different emoji.';

// roomFor says whether a message's reactions, its chips, have room for
// what the picker picked: an emoji among them already, the den's by its
// name too, or one more.
export function roomFor(chips, item, emoji) {
    const key = item.emoji ? `u:${item.emoji}` : `d:${item.emoji_id}`;
    const named = item.emoji_id && emoji?.all.find((e) => e.id === item.emoji_id)?.name;
    return room(chips, key) || chips.some((c) => c.name && c.name === named);
}

// noteReaction counts an emoji the member reacted with toward their most
// used, by its den's name for it.
export function noteReaction(den, emoji, item) {
    loadEmoji().then((l) => {
        const own = item.emoji_id || (item.name && emoji?.byName.get(item.name)?.id);
        const key = own ? denKey(den, own) : item.emoji ? keyOf({ unicode: item.emoji }, den, null, l) : null;
        if (key) noteUses([key]);
    }, () => {});
}

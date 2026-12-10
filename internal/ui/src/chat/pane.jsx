// What a channel's pane and a conversation's are both made of: the list
// as it's scrolled and put back where it was, the files waiting to go
// with a message, a drag of files from another program over the pane,
// what's open over the rows, the watch for messages whose time to
// disappear came, and what both say to the service. Each pane keeps its
// own list, read positions and rows, and gives these what differs.

import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { api } from '../core/api.js';
import { mayGoSmaller, progressKey, sendSmaller } from '../private/compare.jsx';
import { denKey, keyOf, loadEmoji, noteUses } from './emoji.js';
import { MAX_ATTACHMENTS, addPreview, formatSize, needsPreview, upload } from './files.jsx';
import { PAGE } from '../core/paging.js';
import { room } from './reactions.js';
import { dueBy, nextDue } from '../private/private.js';
import { setFoot } from '../voice/voice.jsx';
import { placeName } from './forward.jsx';
import { DUE_WAIT, EDGE, farRows, pageFor, placeAnchor, topRow } from './messagelist.js';

// useScroll is a pane's list as it's scrolled: scroller, its box, and
// content, what the box holds; anchor, where the next draw puts it, its
// end, a row back where it sat, or a row a jump centers (see placeAnchor);
// atBottom, whether the view is at the newest end; and lastTop, where it
// last was. top is the topmost row in view, as an anchor; far the rows far
// beyond the view; and nextPage how many messages the page beyond an end
// asks for.
export function useScroll() {
    const scroller = useRef(null);
    const content = useRef(null);
    const anchor = useRef(null);
    const atBottom = useRef(true);
    const lastTop = useRef(0);
    const top = (skip) => (scroller.current ? topRow(scroller.current, skip) : null);
    const far = () => (scroller.current ? farRows(scroller.current) : { above: null, below: null });
    const nextPage = (end) => (scroller.current ? pageFor(scroller.current, end) : PAGE);
    return { scroller, content, anchor, atBottom, lastTop, top, far, nextPage };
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
export function useAnchor({ scroller, anchor }, list, placed) {
    useLayoutEffect(() => {
        const box = scroller.current;
        const a = anchor.current;
        anchor.current = null;
        if (!box || !list.loaded) return;
        if (a) placeAnchor(box, a);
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

let nextKey = 1;

// attachments is what a pane does with the files the member is getting
// ready to send. The pane keeps them, read through filesRef and set by
// setFiles, and each is its den's and channel's from the moment it's
// added: its upload goes there, and it's switched and dropped there.
export function attachments(filesRef, setFiles, setError) {
    function update(key, changes) {
        setFiles((cur) => cur.map((f) => (f.key === key ? { ...f, ...changes } : f)));
    }

    // add starts uploading files the member picked, dropped or pasted, up
    // to what a message holds. Uploads go ahead while they write. A photo
    // or video goes as a smaller copy unless the member turned copies off,
    // and one over the den's limit may still go as its copy. Each upload
    // has a key the chip follows it by while a video's copy is made.
    function add(picked, den, channel, limits) {
        const all = [...picked];
        const space = MAX_ATTACHMENTS - filesRef.current.length;
        if (all.length > space) setError(`A message holds at most ${MAX_ATTACHMENTS} files.`);
        const added = all.slice(0, Math.max(0, space)).map((file) => {
            const entry = {
                key: nextKey++, den, channel, file, name: file.name || 'pasted image.png', size: file.size, progress: 0, progressKey: progressKey(),
            };
            if (limits?.file_size && file.size > limits.file_size && !mayGoSmaller(file)) {
                entry.error = `This file is larger than this den allows (${formatSize(limits.file_size)}).`;
            }
            return entry;
        });
        setFiles((cur) => [...cur, ...added]);
        const send = sendSmaller() ? 'smaller' : 'full';
        for (const entry of added) {
            if (entry.error) continue;
            const up = upload(den, channel, entry.file, entry.name, (progress) => update(entry.key, { progress }), '', send,
                entry.progressKey, (following) => update(entry.key, { following }));
            entry.abort = up.abort;
            up.done.then(
                async (result) => {
                    // The message waits for the preview, which the den takes
                    // only while the upload waits to be sent.
                    if (needsPreview(result)) result = await addPreview(den, result);
                    update(entry.key, { result, progress: 1 });
                },
                (e) => update(entry.key, { error: e.message }),
            );
        }
    }

    // switchVersions sends photos on the message being written as the
    // other version, to, which the local service uploads, dropping the one
    // waiting. The message waits for it, as for an upload. A photo taken
    // off meanwhile drops what it switched to.
    function switchVersions(entries, to) {
        for (const f of entries) {
            const from = f.result;
            update(f.key, { switching: true, switchError: '' });
            api.post(`/api/dens/${f.den}/uploads/${from.id}/switch`, { to }).then(
                (result) => {
                    if (!filesRef.current.some((x) => x.key === f.key)) {
                        api.del(`/api/dens/${f.den}/uploads/${result.id}`).catch(() => {});
                        return;
                    }
                    update(f.key, { result, switching: false });
                },
                (e) => update(f.key, { switching: false, switchError: e.message }),
            );
        }
    }

    // drop stops a file's upload, or frees what it took at its den, so its
    // space is free at once.
    function drop(f) {
        f.abort?.();
        if (f.result) api.del(`/api/dens/${f.den}/uploads/${f.result.id}`).catch(() => {});
    }

    // remove takes a file off the message being written.
    function remove(key) {
        const f = filesRef.current.find((x) => x.key === key);
        if (f) drop(f);
        setFiles((cur) => cur.filter((x) => x.key !== key));
    }

    return { add, update, switchVersions, drop, remove };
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
// holds it.
export function postMessage(den, channel, entry) {
    return api.post(`/api/dens/${den}/channels/${channel}/messages`, {
        nonce: entry.nonce, text: entry.text, reply_to: entry.reply_to || undefined, reply_shown: entry.reply_shown,
        attachments: entry.attachments.length ? entry.attachments.map((f) => f.id) : undefined,
        editors: entry.editors.length ? entry.editors : undefined,
        poll: entry.poll || undefined,
        spoilers: entry.spoilers?.length ? entry.spoilers : undefined,
    });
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

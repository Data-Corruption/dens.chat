// A text channel's pane: its message list, paged as messages.jsx says,
// and its composer. One den's DM or notes given as a channel go through
// it too, as Appearance's preview and the tests give them.

import { useContext, useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { api } from '../core/api.js';
import { onEvent } from '../core/events.js';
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
import { canSeeChannel } from '../core/roles.js';
import { OFFLINE_NOTE } from '../core/offline.js';
import { PAGE, REACTIONS, WINDOW, atTail, fromPage, mergeIn, repliesTo, replayed, withDelete, withExpired, withNewer, withOlder, withUpdate } from '../core/paging.js';
import { room, withReaction } from './reactions.js';
import { RemoveReactions } from './reactions.jsx';
import { keptFor } from '../core/retention.js';
import { useNarrow } from '../core/nav.js';
import { isStaff, rank } from '../people.jsx';
import { POLLS, withPoll } from './polls.js';
import { dueBy, isPrivate, keyChanges, nextDue, placeAt } from '../private/private.js';
import { DMGate, KeyDivider, KeysChanged } from '../private/private.jsx';
import { ExpiryLine } from './disappearing.jsx';
import { useCoarse } from '../core/touch.js';
import { setFoot } from '../voice/voice.jsx';
import { Forward, placeName } from './forward.jsx';
import { SavePicker } from './collections.jsx';
import {
    DUE_WAIT, EDGE, NOT_THERE, READ_EVERY, continues, dividerAt, editable, farRows, fileKey, jumpers, pageFor, placeAnchor, readTarget, takeJump, topRow, viewed,
} from './messagelist.js';
import { name } from './messageparts.jsx';
import { DayDivider, DeleteDialog, EditorsDialog, MessageRow, PendingRow, ReactingPicker } from './messagerow.jsx';
import { Composer } from './composer.jsx';

// ChannelPane shows a text channel, or one den's DM given as a channel. dm
// is the other member of a DM, and keys the DM's keys; typing lists who is
// typing here; closed, when set, says why nothing can be sent; limits are
// the den's upload limits, and retention the days it keeps a message, 0
// for ever. lastMessage is the channel's newest, as its read state has it,
// and denURL the den's address, which links to its messages start with.
export function ChannelPane({ denID, denURL, channel, me, members, readPosition, lastMessage, role, dm, keys, gate = '', changes,
    typing, closed, limits, retention, offline, spoilers, hasCollections = false, collections = [], channels = null, onProfile, onCompare, onTyping }) {
    const [list, setList] = useState({ messages: [], hasOlder: false, hasNewer: false, loaded: false });
    const [pending, setPending] = useState([]);
    // highlight is the message a jump marks, by its ID and, in a DM, its
    // ref: another the den puts under the ID meanwhile doesn't wear the mark.
    const [highlight, setHighlight] = useState(null);
    const [newCount, setNewCount] = useState(0);
    const [replyTo, setReplyTo] = useState(null);
    // menu is the message whose ⋯ menu is open, with where a right click
    // opened it, if one did, and deleting the one whose delete
    // waits on the member's word.
    const [menu, setMenu] = useState(null);
    const [deleting, setDeleting] = useState(null);
    // forwarding is the message Forward opened on, as it was then, and
    // forwarded the one just sent, by ID and ref, with where to, which its
    // row says for a moment.
    const [forwarding, setForwarding] = useState(null);
    const [forwarded, setForwarded] = useState(null);
    const forwardedTimer = useRef(null);
    useEffect(() => () => clearTimeout(forwardedTimer.current), []);
    // reacting is the message whose picker is open to react to it, with
    // what opened it, and removing the one whose reactions staff take off.
    const [reacting, setReacting] = useState(null);
    const [removing, setRemoving] = useState(null);
    // saving is the message whose Save to collection picker is open.
    const [saving, setSaving] = useState(null);
    // A den older than reactions, which came with its emoji, takes none,
    // nor polls nor @everyone, which came with them. Polls go in
    // channels, and staff send @everyone there.
    const emoji = useContext(EmojiContext);
    // The member's notes are theirs alone: nobody reacts to them,
    // writes in them or shares their editing, and nothing in them goes as
    // a spoiler.
    const notes = channel.kind === 'notes';
    const reactions = !!emoji?.known && !notes;
    const polls = reactions && channel.kind === 'text';
    // A DM's and the notes' messages are sealed by their members.
    const sealed = isPrivate(channel);
    // Compact shows each message as a line.
    const line = useDensity() === DENSITY_COMPACT;
    const marks = useStaffMarks();
    const background = useBackground();
    // A photo or video goes as a spoiler in a DM, inside its seal, and in a
    // channel where the den keeps which files are.
    const canSpoil = !notes && (sealed || !!spoilers);
    // editors may edit the message being written, besides its author.
    const [editors, setEditors] = useState([]);
    const [editing, setEditing] = useState(null);
    // sharing is the member's own message whose other editors they're
    // picking, from its ⋯, as it was when they started.
    const [sharing, setSharing] = useState(null);
    // dropHeld closes Forward and Let others edit as the list they opened
    // over is replaced: what the new one holds isn't what the member picked.
    function dropHeld() {
        setForwarding(null);
        setSharing(null);
    }
    const [error, setError] = useState('');
    // files are the attachments the member is getting ready to send.
    const [files, setFiles] = useState([]);
    const filesRef = useRef(files);
    filesRef.current = files;
    const [viewing, setViewing] = useState(null);
    // comparing is the key of the file whose two versions the member
    // compares.
    const [comparing, setComparing] = useState(null);
    const [dragging, setDragging] = useState(false);
    const [divider] = useState(() => dividerAt(readPosition, lastMessage));
    // A finger works the messages by long presses, and on the phone
    // layout their actions open as a sheet.
    const narrow = useNarrow();
    const touch = useCoarse();
    // The call's button floats above the pane's foot, where the composer is.
    const foot = useRef(null);
    const scroller = useRef(null);
    const content = useRef(null);
    const anchor = useRef(null);
    const loading = useRef({ older: false, newer: false });
    const atBottom = useRef(true);
    const lastTop = useRef(0);
    const listRef = useRef(list);
    listRef.current = list;
    // While the den is offline, the note over the messages says why
    // the pages beyond what this computer kept don't load.
    const offlineRef = useRef(offline);
    offlineRef.current = offline;
    const lastMessageRef = useRef(lastMessage || '');
    lastMessageRef.current = lastMessage || '';
    const readUpTo = useRef(readPosition || '');
    if (compareIds(readPosition, readUpTo.current) > 0) readUpTo.current = readPosition;
    const readTimer = useRef(null);
    const unsentRead = useRef('');
    const highlightTimer = useRef(null);
    // loads counts the loads that replace the run, so a page that lands
    // after the run it was for was replaced is dropped. caught holds, for
    // each load out, the events that came while it was.
    const loads = useRef(0);
    const caught = useRef(new Set());
    const base = `/api/dens/${denID}/channels/${channel.id}/messages`;
    // candidates could edit a message here with its author: the members
    // who can see the channel, besides this one.
    const candidates = notes ? [] : [...members.values()]
        .filter((x) => x.id !== me.id && !x.left_at && (dm ? x.id === dm.id : canSeeChannel(channel, x)))
        .sort((a, b) => name(a).localeCompare(name(b)));

    // captureAnchor remembers where the topmost visible message sits, so
    // content added or trimmed around it doesn't move what's being read.
    function captureAnchor() {
        const a = scroller.current && topRow(scroller.current);
        if (a) anchor.current = a;
    }

    useLayoutEffect(() => {
        const box = scroller.current;
        const a = anchor.current;
        anchor.current = null;
        if (!box || !list.loaded) return;
        if (a) placeAnchor(box, a);
        // A list too short to scroll gets no scroll events.
        checkEdges();
    }, [list]);

    // fetchPage fetches a page, keeping the events that come while it's out
    // for replayed. A page that replaces the run counts as a new load; any
    // page is null once the run it was for was replaced.
    async function fetchPage(path, replaces) {
        const n = replaces ? ++loads.current : loads.current;
        const since = [];
        caught.current.add(since);
        try {
            const page = await api.get(path);
            return n === loads.current ? { page, since } : null;
        } finally {
            caught.current.delete(since);
        }
    }

    // A channel's rows are named by their IDs alone, as their uids.
    function far() {
        return scroller.current ? farRows(scroller.current) : { above: null, below: null };
    }

    function nextPage(end) {
        return scroller.current ? pageFor(scroller.current, end) : PAGE;
    }

    async function loadNewest() {
        try {
            const got = await fetchPage(`${base}?limit=${PAGE}`, true);
            if (!got) return;
            anchor.current = { bottom: true };
            dropHeld();
            setList(replayed(fromPage(got.page), got.since));
            setNewCount(0);
            setError('');
        } catch (e) {
            setError(e.message);
        }
    }

    // loadOlder adds the page before the run, and cuts what lies far below
    // the view, measured before the page lands: the anchor keeps the view
    // where it is, so what's below stays put.
    async function loadOlder() {
        const cur = listRef.current;
        if (loading.current.older || !cur.hasOlder || !cur.messages.length) return;
        loading.current.older = true;
        try {
            const got = await fetchPage(`${base}?before=${cur.messages[0].id}&limit=${nextPage('older')}`, false);
            if (!got) return;
            const { below } = far();
            captureAnchor();
            setList((l) => replayed(withOlder(l, got.page, below), got.since));
        } catch (e) {
            if (!offlineRef.current) setError(e.message);
        } finally {
            loading.current.older = false;
        }
    }

    async function loadNewer() {
        const cur = listRef.current;
        if (loading.current.newer || !cur.hasNewer || !cur.messages.length) return;
        loading.current.newer = true;
        try {
            const got = await fetchPage(`${base}?after=${cur.messages[cur.messages.length - 1].id}&limit=${nextPage('newer')}`, false);
            if (!got) return;
            const { above } = far();
            captureAnchor();
            setList((l) => replayed(withNewer(l, got.page, above), got.since));
            if (!got.page.has_newer) setNewCount(0);
        } catch (e) {
            if (!offlineRef.current) setError(e.message);
        } finally {
            loading.current.newer = false;
        }
    }

    // jumpTo shows a message, loading the page around it. A pane that
    // opens on one it can't load, as from a den that's offline, opens at
    // the newest instead, saying why. A reply's quote jumps with ref, the
    // message its seal names: where the den lists another under the ID, or
    // none, the list stays where it is, rather than show another as the quoted.
    async function jumpTo(id, opening, ref) {
        let next = null;
        if (!listRef.current.messages.some((m) => m.id === id)) {
            try {
                const got = await fetchPage(`${base}?around=${id}&limit=${PAGE}`, true);
                if (!got) return;
                next = replayed(fromPage(got.page), got.since);
            } catch (e) {
                if (opening) await loadNewest();
                setError(e.message);
                return;
            }
        }
        const row = (next || listRef.current).messages.find((m) => m.id === id);
        if (ref && (!row || row.ref !== ref)) {
            setError(NOT_THERE);
            return;
        }
        anchor.current = { jump: id };
        if (next) {
            dropHeld();
            setList(next);
        } else {
            setList((l) => ({ ...l }));
        }
        setHighlight({ id, ref: row?.ref });
        clearTimeout(highlightTimer.current);
        highlightTimer.current = setTimeout(() => setHighlight(null), 2500);
    }

    // markRead moves the read position to the newest message once it's on
    // screen. Updates go out at most every READ_EVERY, so a busy channel
    // costs the den one small write every few seconds, not one per message.
    function markRead() {
        if (!atBottom.current || document.visibilityState !== 'visible') return;
        const last = readTarget(listRef.current, readUpTo.current, lastMessageRef.current);
        if (!last) return;
        unsentRead.current = last;
        if (!readTimer.current) readTimer.current = setTimeout(sendRead, READ_EVERY);
    }

    function sendRead() {
        readTimer.current = null;
        const id = unsentRead.current;
        if (compareIds(id, readUpTo.current) <= 0) return;
        readUpTo.current = id;
        api.put(`/api/dens/${denID}/channels/${channel.id}/read`, { message_id: id }).catch(() => {});
    }

    useEffect(() => {
        if (lastMessage) markRead();
    }, [lastMessage]);

    // toggled hears that a folded message opened or folded back. The member
    // is reading it, so the list stops following the newest until it next
    // sees where the view is: otherwise it would follow the message's change
    // of size to the end.
    function toggled() {
        atBottom.current = false;
        requestAnimationFrame(checkEdges);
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

    // Keep the newest message in view when the list or its box changes
    // size: a growing composer, a rotated phone, text rewrapping.
    useEffect(() => {
        const box = scroller.current;
        if (!box || typeof ResizeObserver === 'undefined') return;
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
        const asked = takeJump();
        const jump = asked?.denID === denID && asked.channelID === channel.id ? asked.messageID : '';
        if (jump) jumpTo(jump, true);
        else loadNewest();
        const here = (d, c, id) => d === denID && c === channel.id && (id ? jumpTo(id) : listRef.current.hasNewer ? loadNewest() : jumpToBottom(), true);
        jumpers.add(here);
        const onVisible = () => markRead();
        document.addEventListener('visibilitychange', onVisible);
        const stop = onEvent((msg) => {
            if (msg.t === 'reconnected' || (msg.t === 'den' && msg.d.den === denID && msg.d.reset)) {
                loadNewest();
                return;
            }
            if (msg.t !== 'den' || msg.d.den !== denID || !msg.d.events) return;
            for (const e of msg.d.events) handleEvent(e);
        });
        return () => {
            stop();
            jumpers.delete(here);
            document.removeEventListener('visibilitychange', onVisible);
            // Leaving the channel sends what was read without waiting.
            clearTimeout(readTimer.current);
            sendRead();
            clearTimeout(highlightTimer.current);
            filesRef.current.forEach((f) => f.abort?.());
        };
    }, []);

    function handleEvent(e) {
        const d = e.d;
        // A retention pass reaches every channel at once.
        if (e.t === 'messages.expired' && d) return expired(e);
        if (!d || d.channel_id !== channel.id) return;
        caught.current.forEach((since) => since.push(e));
        // As a DM's key comes or changes, what it sealed may open.
        if (e.t === 'dm.key') {
            if (listRef.current.messages.some((m) => m.locked)) loadNewest();
            return;
        }
        if (e.t === 'message.created') {
            if (d.nonce) setPending((p) => p.filter((x) => x.nonce !== d.nonce));
            const mine = d.author_id === me.id;
            // The den moves the read position past a member's own message.
            if (mine && compareIds(d.id, readUpTo.current) > 0) readUpTo.current = d.id;
            const l = listRef.current;
            if (l.hasNewer) {
                if (mine) loadNewest();
                else setNewCount((n) => n + 1);
                return;
            }
            const follow = atBottom.current || mine;
            const { above, below } = far();
            if (!follow && (below || l.messages.length >= WINDOW)) {
                // The member is reading further up a run that's full: rather
                // than grow it, the list lets go of the live tail, as after a
                // jump, and the bar or scrolling down brings it back.
                setList((cur) => ({ ...cur, hasNewer: true }));
                setNewCount((n) => n + 1);
                return;
            }
            anchor.current = follow ? { bottom: true } : null;
            if (!follow) setNewCount((n) => n + 1);
            setList((cur) => (follow ? atTail(cur, d, above) : { ...cur, messages: mergeIn(cur.messages, [d]) }));
            if (follow) setTimeout(markRead, 0);
        } else if (e.t === 'message.updated') {
            // A swap or a delete changes what the viewer may show.
            setViewing((v) => (v && v.message === d.id ? viewed(d, v.files[v.index]) : v));
            setList((cur) => withUpdate(cur, d));
        } else if (e.t === 'message.deleted') {
            gone([d.id]);
        } else if (REACTIONS.has(e.t)) {
            holdView();
            setList((cur) => withReaction(cur, e.t, d));
        } else if (POLLS.has(e.t)) {
            holdView();
            setList((cur) => withPoll(cur, e.t, d));
        }
    }

    // gone takes deleted messages out of the list, with the file the viewer
    // shows, the reply being written and the edit under way, if they were
    // among them, and their quotes out of the replies to them.
    function gone(ids) {
        const out = new Set(ids);
        setViewing((v) => (v && out.has(v.message) ? null : v));
        setDeleting((m) => (m && out.has(m.id) ? null : m));
        setReacting((r) => (r && out.has(r.id) ? null : r));
        setRemoving((id) => (out.has(id) ? null : id));
        setSaving((s) => (s && out.has(s.id) ? null : s));
        setReplyTo((r) => (r && out.has(r.id) ? null : r));
        setEditing((id) => (out.has(id) ? null : id));
        setMenu((open) => (open && out.has(open.id) ? null : open));
        setForwarding((m) => (m && out.has(m.id) ? null : m));
        setSharing((m) => (m && out.has(m.id) ? null : m));
        setList((cur) => ids.reduce((l, id) => withDelete(l, { id, channel_id: channel.id }), cur));
    }

    // A message that disappears leaves the list as its time comes, by this
    // computer's clock, as the den and the local service take it too:
    // a page doesn't wait on them to stop showing it, as while
    // the den is offline.
    const [looked, setLooked] = useState(0);
    useEffect(() => {
        const now = Date.now();
        const due = dueBy(list.messages, now);
        const next = nextDue(list.messages, now);
        if (!due.length && !next) return undefined;
        const timer = setTimeout(() => {
            const ids = dueBy(listRef.current.messages, Date.now()).map((m) => m.id);
            if (ids.length) gone(ids);
            else setLooked((n) => n + 1);
        }, due.length ? 0 : Math.min(next - now, DUE_WAIT));
        return () => clearTimeout(timer);
    }, [list.messages, looked]);

    // holdView keeps what the member reads where it is as a message above
    // it changes size, as a reaction's row comes or goes, or wraps.
    // At the newest, the list stays there by itself.
    function holdView() {
        if (!atBottom.current || listRef.current.hasNewer) captureAnchor();
    }

    // react adds the member's reaction to a message, or takes it back, and
    // shows it at once: the den's word on it comes as an event, which
    // changes nothing more. An emoji added counts toward their most used.
    async function react(m, item, on) {
        setError('');
        try {
            const res = await api.post(`/api/dens/${denID}/messages/${m.id}/reactions?channel=${channel.id}`, { ...item, on });
            holdView();
            if (res.set) setList((cur) => withReaction(cur, 'dm.reactions', { message_id: m.id, ...res.set }));
            else setList((cur) => withReaction(cur, on ? 'reaction.added' : 'reaction.removed', { message_id: m.id, member_id: me.id, ...item }));
        } catch (e) {
            setError(e.message);
            return;
        }
        if (!on) return;
        loadEmoji().then((l) => {
            const den = item.emoji_id || (item.name && emoji?.byName.get(item.name)?.id);
            const key = den ? denKey(denID, den) : item.emoji ? keyOf({ unicode: item.emoji }, denID, null, l) : null;
            if (key) noteUses([key]);
        }, () => {});
    }

    // pickReaction reacts with what the picker picked, where the message
    // has room for another emoji.
    function pickReaction(id, item, chips) {
        const m = listRef.current.messages.find((x) => x.id === id);
        if (!m) return;
        const key = item.emoji ? `u:${item.emoji}` : `d:${item.emoji_id}`;
        const name = item.emoji_id && emoji?.all.find((e) => e.id === item.emoji_id)?.name;
        if (!room(chips, key) && !chips.some((c) => c.name && c.name === name)) {
            setError('A message holds at most 20 different emoji.');
            return;
        }
        react(m, item, true);
    }

    // expired drops what a retention pass deleted: every message up to
    // e.d.through, with the file the viewer shows, the reply being written
    // and the edit under way, if they were among them.
    function expired(e) {
        const { through } = e.d;
        caught.current.forEach((since) => since.push(e));
        const gone = (id) => compareIds(id, through) <= 0;
        const l = listRef.current;
        setViewing((v) => (v && gone(v.message) ? null : v));
        setReplyTo((r) => (r && gone(r.id) ? null : r));
        setEditing((id) => (id && gone(id) ? null : id));
        setDeleting((m) => (m && gone(m.id) ? null : m));
        setSaving((s) => (s && gone(s.id) ? null : s));
        setForwarding((m) => (m && gone(m.id) ? null : m));
        setSharing((m) => (m && gone(m.id) ? null : m));
        setList((cur) => withExpired(cur, through));
        // A run that lost every message it held starts again from the newest.
        if (l.hasNewer && l.messages.length && l.messages.every((m) => gone(m.id))) loadNewest();
    }

    // addFiles starts uploading files the member picked, dropped or pasted,
    // up to what a message holds. Uploads go ahead while they write. A
    // photo or video goes as a smaller copy unless the member turned copies
    // off, and one over the den's limit may still go as its copy. Each
    // upload has a key the chip follows it by while a video's copy is made.
    function addFiles(list) {
        const picked = [...list];
        const room = MAX_ATTACHMENTS - filesRef.current.length;
        if (picked.length > room) setError(`A message holds at most ${MAX_ATTACHMENTS} files.`);
        const added = picked.slice(0, Math.max(0, room)).map((file) => {
            const entry = {
                key: fileKey(), file, name: file.name || 'pasted image.png', size: file.size, progress: 0, progressKey: progressKey(),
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
            const up = upload(denID, channel.id, entry.file, entry.name, (progress) => updateFile(entry.key, { progress }), '', send,
                entry.progressKey, (following) => updateFile(entry.key, { following }));
            entry.abort = up.abort;
            up.done.then(
                async (result) => {
                    // The message waits for the preview, which the den takes
                    // only while the upload waits to be sent.
                    if (needsPreview(result)) result = await addPreview(denID, result);
                    updateFile(entry.key, { result, progress: 1 });
                },
                (e) => updateFile(entry.key, { error: e.message }),
            );
        }
    }

    function updateFile(key, changes) {
        setFiles((cur) => cur.map((f) => (f.key === key ? { ...f, ...changes } : f)));
    }

    // switchVersions sends photos on the message being written as the
    // other version, to, which the local service uploads, dropping the one
    // waiting. The message waits for it, as for an upload. A photo
    // taken off meanwhile drops what it switched to.
    function switchVersions(entries, to) {
        for (const f of entries) {
            const from = f.result;
            updateFile(f.key, { switching: true, switchError: '' });
            api.post(`/api/dens/${denID}/uploads/${from.id}/switch`, { to }).then(
                (result) => {
                    if (!filesRef.current.some((x) => x.key === f.key)) {
                        api.del(`/api/dens/${denID}/uploads/${result.id}`).catch(() => {});
                        return;
                    }
                    updateFile(f.key, { result, switching: false });
                },
                (e) => updateFile(f.key, { switching: false, switchError: e.message }),
            );
        }
    }

    // removeFile takes a file off the message being written: an upload in
    // progress stops, and one already up is dropped, so its space is free at
    // once.
    function removeFile(key) {
        const f = filesRef.current.find((x) => x.key === key);
        f?.abort?.();
        if (f?.result) api.del(`/api/dens/${denID}/uploads/${f.result.id}`).catch(() => {});
        setFiles((cur) => cur.filter((x) => x.key !== key));
    }

    async function send(text, poll, pendingEntry) {
        if (listRef.current.hasNewer) loadNewest();
        // reply_shown is the target as the member chose it, which a retry
        // sends again.
        const entry = pendingEntry || {
            nonce: newNonce(), text, reply_to: replyTo?.id || '', reply_shown: replyTo?.shown, attachments: files.map((f) => f.result), editors, poll,
            failed: false,
            spoilers: canSpoil ? files.filter((f) => f.spoiler && f.result).map((f) => f.result.id) : [],
        };
        setPending((p) => [...p.filter((x) => x.nonce !== entry.nonce), { ...entry, failed: false }]);
        if (!pendingEntry) {
            setReplyTo(null);
            setFiles([]);
            setEditors([]);
        }
        anchor.current = { bottom: true };
        try {
            const m = await api.post(base, {
                nonce: entry.nonce, text: entry.text, reply_to: entry.reply_to || undefined, reply_shown: entry.reply_shown,
                attachments: entry.attachments.length ? entry.attachments.map((f) => f.id) : undefined,
                editors: entry.editors.length ? entry.editors : undefined,
                poll: entry.poll || undefined,
                spoilers: entry.spoilers?.length ? entry.spoilers : undefined,
            });
            setPending((p) => p.filter((x) => x.nonce !== entry.nonce));
            if (compareIds(m.id, readUpTo.current) > 0) readUpTo.current = m.id;
            if (!listRef.current.hasNewer) {
                anchor.current = { bottom: true };
                const { above } = far();
                setList((cur) => atTail(cur, m, above));
            } else {
                loadNewest();
            }
        } catch (e) {
            setPending((p) => p.map((x) => (x.nonce === entry.nonce ? { ...x, failed: true, error: e.message } : x)));
        }
    }

    function editLast() {
        const mine = listRef.current.messages.filter((m) => m.author_id === me.id && !m.forwarded);
        if (mine.length) setEditing(mine[mine.length - 1].id);
    }

    // A DM takes messages unless something stands in its composer's
    // place.
    const canSend = !sealed || gate === '';
    const byId = new Map(list.messages.map((m) => [m.id, m]));
    // still says whether the list holds the message a dialog opened on: in
    // a DM a row under its ID may be another message, which its ref tells.
    const still = (m) => !!m && byId.has(m.id) && byId.get(m.id).ref === m.ref;
    const rows = [];
    let prev = null;
    // In a DM, dividers mark where its keys changed before v1.9.0, and
    // lines where the other member's keys changed since.
    const dividers = sealed && keys ? keyChanges(list.messages, keys, (id) => (id === me.id ? 'You' : name(members.get(id))), me.id) : new Map();
    // Where the other member's keys changed.
    const keyLines = (dm ? changes || [] : []).map((at) => ({ at, member: dm?.id }));
    const changed = sealed ? placeAt(list.messages, keyLines, (x) => x.at, list) : { before: new Map(), after: [] };
    const changeLine = ({ at, member }) => {
        const who = members.get(member);
        return <KeysChanged key={`changed-${member}-${at}`} name={who ? who.display_name : 'The other member'} at={at} onCompare={() => who && onCompare?.(who)} />;
    };
    // In a DM, the line that says who last set its time, and when.
    const expiry = sealed && channel.expires_set ? placeAt(list.messages, [channel.expires_set], (x) => x.at, list) : { before: new Map(), after: [] };
    const expiryLine = (x) => <ExpiryLine key={`expiry-${x.at}`} channel={channel} me={me.id} nameOf={(id) => name(members.get(id))} />;
    for (const m of list.messages) {
        const day = new Date(m.created_at).toDateString();
        if (!prev || new Date(prev.created_at).toDateString() !== day) {
            rows.push(<DayDivider key={`day-${m.id}`} time={m.created_at} />);
        }
        const rowsBefore = rows.length;
        if (dividers.has(m.id)) rows.push(<KeyDivider key={`keys-${m.id}`} text={dividers.get(m.id)} />);
        for (const x of changed.before.get(m.id) || []) rows.push(changeLine(x));
        for (const x of expiry.before.get(m.id) || []) rows.push(expiryLine(x));
        const between = rows.length > rowsBefore;
        if (divider && compareIds(m.id, divider) > 0 && (!prev || compareIds(prev.id, divider) <= 0) && m.author_id !== me.id) {
            rows.push(<div key="unread" class="divider divider-error my-0 cursor-default select-none text-xs text-error">New</div>);
        }
        const compact = continues(prev, m, line, between);
        // The loaded copy is newer than the den's preview, if there is one,
        // and if it's the message a DM's reply names under its seal.
        const target = byId.get(m.reply_to);
        const replied = m.reply_to ? (repliesTo(m, target) ? target : m.reply) : null;
        rows.push(
            <MessageRow
                key={m.id}
                uid={m.id}
                m={m}
                compact={compact}
                line={line}
                marks={marks}
                author={members.get(m.author_id)}
                replied={replied}
                repliedAuthor={replied ? members.get(replied.author_id) : null}
                me={me}
                highlighted={highlight?.id === m.id && highlight.ref === m.ref}
                editing={editing === m.id}
                canReply={!m.locked && !closed && canSend}
                canEdit={editable(m, me)}
                canShare={!notes && !m.locked && !m.poll && !m.forwarded && m.author_id === me.id}
                canForward={!m.locked && !m.poll && (!!m.text.trim() || m.attachments?.length > 0)}
                canSave={hasCollections && !m.locked && !closed}
                note={forwarded?.id === m.id && forwarded.ref === m.ref ? forwarded.text : ''}
                canDelete={m.author_id === me.id || (!sealed && rank(role) > rank(members.get(m.author_id)?.role))}
                link={denURL ? linkTo(denURL, denID, channel.id, m.id) : ''}
                menuOpen={menu?.id === m.id}
                menuAt={menu?.id === m.id ? menu.at : null}
                narrow={narrow}
                touch={touch}
                editorNames={(m.editors || []).map((id) => name(members.get(id)))}
                candidates={candidates}
                canReact={reactions && !m.locked && !closed && canSend}
                canRemoveReactions={!sealed && isStaff(role) &&
                    (m.reactions || []).some((r) => r.members.some((id) => rank(members.get(id)?.role) < rank(role)))}
                nameOf={(id) => name(members.get(id))}
                onReact={(item, on) => react(m, item, on)}
                onReactPick={(anchor) => setReacting({ id: m.id, anchor })}
                onRemoveReactions={() => setRemoving(m.id)}
                onUpdated={(u) => setList((cur) => withUpdate(cur, u, true))}
                onPolled={(t, d) => {
                    holdView();
                    setList((cur) => withPoll(cur, t, d));
                }}
                onProfile={onProfile}
                onMenu={(open, at) => setMenu(open ? { id: m.id, at } : null)}
                onReply={() => setReplyTo(m)}
                onEdit={() => setEditing(m.id)}
                onEditors={() => setSharing(m)}
                onForward={() => setForwarding(m)}
                onSave={(anchor) => setSaving({ id: m.id, anchor })}
                onEditDone={() => setEditing(null)}
                onDelete={() => setDeleting(m)}
                onJump={(id) => jumpTo(id, false, m.reply_ref)}
                onView={(f, covered) => setViewing(viewed(m, f, covered))}
                onToggle={toggled}
                denID={denID}
                channelID={channel.id}
            />,
        );
        prev = m;
    }
    rows.push(...changed.after.map(changeLine));
    rows.push(...expiry.after.map(expiryLine));

    // Files dragged over the pane attach to the message being written.
    const withFiles = (e) => !closed && [...(e.dataTransfer?.types || [])].includes('Files');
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
            {offline && (
                <div role="status" class="cursor-default select-none border-b border-warning/40 bg-warning/10 px-4 py-1 text-sm">
                    {OFFLINE_NOTE}
                </div>
            )}
            {/* The room at the bottom is where who's typing shows, over the list. */}
            <div ref={scroller} data-scroller class="min-h-0 flex-1 overflow-y-auto px-4 pb-6 pt-2" style={backgroundStyle(background)} onScroll={checkEdges}>
                <div ref={content}>
                    {list.loaded && !list.hasOlder && (
                        <div class="cursor-default select-none py-6 text-center text-sm text-base-content/60">
                            {notes ? (
                                <>
                                    <p>{retention ? `Your notes are deleted after ${keptFor(retention)}.` : 'This is the start of your notes.'}</p>
                                    <p class="text-xs">End-to-end encrypted: only your devices can read them.</p>
                                </>
                            ) : dm ? (
                                <>
                                    <p>
                                        {retention
                                            ? `Messages with ${dm.display_name} are deleted after ${keptFor(retention)}.`
                                            : `This is the start of your conversation with ${dm.display_name}.`}
                                    </p>
                                    <p class="text-xs">
                                        End-to-end encrypted: only the two of you can read it.{' '}
                                        <button type="button" class="link link-primary" onClick={() => onCompare?.(dm)}>Compare codes</button>
                                    </p>
                                </>
                            ) : (
                                <p>
                                    {retention
                                        ? `Messages in #${channel.name} are deleted after ${keptFor(retention)}.`
                                        : `This is the start of #${channel.name}.`}
                                </p>
                            )}
                        </div>
                    )}
                    {list.hasOlder && !offline && <div class="py-3 text-center"><span class="loading loading-dots loading-sm"></span></div>}
                    {!list.loaded && !error && <span class="loading loading-spinner"></span>}
                    {rows}
                    {!list.hasNewer && pending.map((p) => <PendingRow key={p.nonce} p={p} me={me} line={line} onToggle={toggled} onRetry={() => send(p.text, p.poll, p)} onDiscard={() => setPending((ps) => ps.filter((x) => x.nonce !== p.nonce))} />)}
                    {list.hasNewer && <div class="py-3 text-center"><span class="loading loading-dots loading-sm"></span></div>}
                </div>
            </div>
            {/* The pane's foot, the composer among it, which the call's button
                floats above. */}
            <div ref={foot}>
                {(list.hasNewer || newCount > 0) && (
                    <div class="flex cursor-default select-none items-center justify-between bg-primary px-4 py-1 text-sm text-primary-content">
                        <span>
                            {newCount > 0 ? `${newCount} new message${newCount === 1 ? '' : 's'}` : "You're viewing older messages"}
                        </span>
                        <button type="button" class="btn btn-ghost btn-xs" onClick={() => (list.hasNewer ? loadNewest() : jumpToBottom())}>
                            Jump to present
                        </button>
                    </div>
                )}
                {error && <Notice kind="error" class="mx-4 my-1">{error}</Notice>}
                {!closed && (channel.kind === 'dm' || notes) && gate !== '' && (
                    <DMGate denID={denID} gate={gate} dm={dm} notes={notes} onCompare={() => dm && onCompare?.(dm)} />
                )}
                {closed ? (
                    <div class="cursor-default select-none border-t border-base-300 px-4 py-3 text-sm text-base-content/60">{closed}</div>
                ) : !canSend ? null : (
                    <Composer
                        denID={denID}
                        limits={limits}
                        placeholder={notes ? 'Write a note' : dm ? `Message @${dm.username}` : `Message #${channel.name}`}
                        replyTo={replyTo}
                        replyAuthor={replyTo ? members.get(replyTo.author_id) : null}
                        typing={typing}
                        files={files}
                        onAddFiles={addFiles}
                        onRemoveFile={removeFile}
                        canSpoil={canSpoil}
                        onSpoiler={(key, on) => updateFile(key, { spoiler: on })}
                        onCompare={setComparing}
                        onCancelReply={() => setReplyTo(null)}
                        candidates={candidates}
                        mentionable={sealed ? null : candidates}
                        channels={denURL ? channels : null}
                        channelLink={(id) => channelLinkTo(denURL, denID, id)}
                        polls={polls}
                        everyone={polls && isStaff(role)}
                        shares={!notes}
                        editors={editors}
                        onEditors={setEditors}
                        onSend={(text, poll) => send(text, poll)}
                        onEditLast={editLast}
                        onTyping={onTyping}
                        narrow={narrow}
                        touch={touch}
                    />
                )}
            </div>
            {viewing && (
                <Viewer denID={denID} at={viewing.at} files={viewing.files} index={viewing.index} onClose={() => setViewing(null)}
                    onIndex={(index) => setViewing((v) => v && { ...v, index })} />
            )}
            {deleting && (
                <DeleteDialog denID={denID} m={deleting} author={members.get(deleting.author_id)} me={me} onClose={() => setDeleting(null)} />
            )}
            {still(sharing) && (
                <EditorsDialog denID={denID} channelID={channel.id} m={sharing} candidates={candidates} onClose={() => setSharing(null)} />
            )}
            {still(forwarding) && (
                <Forward denID={denID} channelID={channel.id} m={forwarding} onClose={() => setForwarding(null)}
                    onDone={(e) => {
                        setForwarding(null);
                        setForwarded({ id: forwarding.id, ref: forwarding.ref, text: `Forwarded to ${placeName(e)}` });
                        clearTimeout(forwardedTimer.current);
                        forwardedTimer.current = setTimeout(() => setForwarded(null), 2500);
                    }} />
            )}
            {reacting && byId.has(reacting.id) && (
                <ReactingPicker m={byId.get(reacting.id)} me={me} anchor={reacting.anchor} sheet={narrow}
                    onPick={(item, chips) => pickReaction(reacting.id, item, chips)} onClose={() => setReacting(null)} />
            )}
            {removing && byId.has(removing) && (
                <RemoveReactions denID={denID} m={byId.get(removing)} me={me} myRank={rank(role)} rankOf={(id) => rank(members.get(id)?.role)}
                    nameOf={(id) => name(members.get(id))} onClose={() => setRemoving(null)} />
            )}
            {saving && byId.has(saving.id) && (
                <SavePicker denID={denID} channelID={channel.kind === 'text' ? channel.id : ''} messageID={saving.id}
                    collections={collections} staff={isStaff(role)} anchor={saving.anchor} narrow={narrow} onClose={() => setSaving(null)} />
            )}
            {comparing !== null && comparable(files).some((f) => f.key === comparing) && (
                <Compare denID={denID} files={comparable(files)} index={comparable(files).findIndex((f) => f.key === comparing)} limits={limits}
                    onIndex={(i) => setComparing(comparable(filesRef.current)[i]?.key ?? null)} onSwitch={switchVersions}
                    onClose={() => setComparing(null)} />
            )}
        </div>
    );

    function jumpToBottom() {
        anchor.current = { bottom: true };
        setNewCount(0);
        setList((l) => ({ ...l }));
    }
}

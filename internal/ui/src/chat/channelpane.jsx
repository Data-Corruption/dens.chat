// A text channel's pane: its message list, paged as messages.jsx says,
// and its composer. It takes one den's DM or notes given as a channel
// too, which the page gives to the conversation's pane.

import { useContext, useEffect, useRef, useState } from 'preact/hooks';
import { api } from '../core/api.js';
import { onEvent } from '../core/events.js';
import { backgroundStyle } from '../appearance/background.js';
import { Notice, useBackground } from '../ui/components.jsx';
import { Compare, comparable } from '../private/compare.jsx';
import { EmojiContext } from './denemoji.jsx';
import { DENSITY_COMPACT, useDensity } from '../appearance/density.js';
import { useStaffMarks } from '../ui/staffmarks.js';
import { Viewer } from './files.jsx';
import { focusBox } from '../core/focus.js';
import { compareIds } from '../core/ids.js';
import { channelLinkTo, linkTo } from './links.js';
import { canSeeChannel } from '../core/roles.js';
import { OFFLINE_NOTE } from '../core/offline.js';
import { PAGE, REACTIONS, atTail, fromPage, mergeIn, mostOf, repliesTo, replayed, withDelete, withExpired, withNewer, withOlder, withUpdate } from '../core/paging.js';
import { withReaction } from './reactions.js';
import { RemoveReactions } from './reactions.jsx';
import { keptFor } from '../core/retention.js';
import { useNarrow } from '../core/nav.js';
import { isStaff, rank } from '../people.jsx';
import { POLLS, withPoll } from './polls.js';
import { isPrivate, keyChanges, placeAt } from '../private/private.js';
import { DMGate, KeyDivider, KeysChanged } from '../private/private.jsx';
import { ExpiryLine } from './disappearing.jsx';
import { useCoarse } from '../core/touch.js';
import { Forward } from './forward.jsx';
import { SavePicker } from './collections.jsx';
import { NEW_ROOM, NOT_SHOWN, NOT_THERE, READ_EVERY, asSent, continues, dividerAt, editable, jumpers, opensAt, readTarget, unreadOf, viewed } from './messagelist.js';
import { name } from './messageparts.jsx';
import { DayDivider, DeleteDialog, EditorsDialog, MessageRow, NewDivider, HiddenRun, PendingRow, ReactingPicker } from './messagerow.jsx';
import { threadKey } from './threads.js';
import { hiddenRuns } from './blocked.js';
import { DraftComposer } from './composer.jsx';
import { addDraftFiles, changeDraft, changeFile, draftOf, refreshDraft, removeFile, switchVersions, takeDraft, useDraft } from './drafts.js';
import {
    NO_ROOM, NewBar, PresentBar, discard, edges, noteReaction, outgoing, postMessage, roomFor, useAnchor, useDrop, useDue, useEndPinned, useFoot, useOverlays,
    useScroll, useWhere,
} from './pane.jsx';

// NOBODY is blocked, the same list at each draw.
const NOBODY = [];

// boxParts is what of a draft the pane draws: the box's text and poll are the
// box's own to draw.
const boxParts = (d) => ({ reply: d.reply, files: d.files, editors: d.editors });

// ChannelPane shows a text channel, or one den's DM given as a channel. dm
// is the other member of a DM, and keys the DM's keys; typing lists who is
// typing here; closed, when set, says why nothing can be sent; limits are
// the den's upload limits, and retention the days it keeps a message, 0
// for ever. lastMessage is the channel's newest, as its read state has it,
// and denURL the den's address, which links to its messages start with.
// blocked are the members blocked here, whose messages show as a line a run.
export function ChannelPane({ denID, denURL, channel, me, members, readPosition, lastMessage, role, dm, keys, gate = '', changes,
    typing, closed, limits, retention, offline, spoilers, hasCollections = false, collections = [], channels = null, blocked = NOBODY, onProfile, onCompare, onTyping }) {
    const [list, setList] = useState({ messages: [], hasOlder: false, hasNewer: false, loaded: false });
    const [pending, setPending] = useState([]);
    const [newCount, setNewCount] = useState(0);
    // The hidden messages the member asked to see, until they leave the
    // channel, or block or unblock someone.
    const blockedKey = blocked.join(' ');
    const [opened, setOpened] = useState({ key: '', ids: new Set() });
    const openedIDs = opened.key === blockedKey ? opened.ids : new Set();
    const showHidden = (ids) => setOpened((o) => ({ key: blockedKey, ids: new Set([...(o.key === blockedKey ? o.ids : []), ...ids]) }));
    // What the box holds is the channel's draft, which outlasts the pane:
    // the reply being written, its files, each this channel's, and the
    // other editors picked.
    const draft = useDraft(denID, channel.id, boxParts);
    const replyTo = draft.reply;
    const files = draft.files;
    const setReplyTo = (r) => changeDraft(denID, channel.id, (d) => ({ reply: typeof r === 'function' ? r(d.reply) : r }));
    // What's open over the rows names its message by its ID and, in a DM,
    // its ref.
    const overlays = useOverlays();
    const {
        highlight, menu, setMenu, deleting, setDeleting, forwarding, setForwarding, forwarded, reacting, setReacting, saving, setSaving,
        editing, setEditing, sharing, setSharing, viewing, setViewing, comparing, setComparing, dropHeld,
    } = overlays;
    // removing is the message whose reactions staff take off.
    const [removing, setRemoving] = useState(null);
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
    const [error, setError] = useState('');
    const addFiles = (picked) => {
        const why = addDraftFiles(denID, channel.id, picked, limits);
        if (why) setError(why);
    };
    // Files dragged over the pane attach to the message being written.
    const drop = useDrop(() => !closed, addFiles);
    const [divider] = useState(() => dividerAt(readPosition, lastMessage));
    // A finger works the messages by long presses, and on the phone
    // layout their actions open as a sheet.
    const narrow = useNarrow();
    const touch = useCoarse();
    // A channel's rows are named by their IDs alone, as their uids, so the
    // rows far from the view are IDs.
    const scroll = useScroll();
    const { scroller, content, anchor, atBottom, far, nextPage } = scroll;
    const loading = useRef({ older: false, newer: false });
    const listRef = useRef(list);
    listRef.current = list;
    // Where the view stands, and the place it's left at, kept for the
    // pane that next opens on the channel.
    const where = useWhere(scroll, listRef, () => [threadKey(denID, channel.id)]);
    // unread is where the New line lies and what the bar over it says, as
    // the list is drawn.
    const runs = hiddenRuns(list.messages, blocked, openedIDs, divider);
    const hidden = new Set([...runs.values()].flat().map((m) => m.id));
    const unread = unreadOf(list, divider, me.id, hidden);
    // hides says a message is one of theirs that isn't open, for what runs
    // between draws and before its run is worked out.
    const hidesNow = useRef(null);
    hidesNow.current = (m) => blocked.includes(m.author_id) && !openedIDs.has(m.id);
    const hides = (m) => hidesNow.current(m);
    // The effects below keep the first draw's jumpTo.
    const showNow = useRef(null);
    showNow.current = showHidden;
    const unreadRef = useRef(unread);
    unreadRef.current = unread;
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
    // editors may edit the message being written, besides its author: those
    // picked who still could, as a draft can outlast a member's place here.
    const editors = draft.editors.filter((id) => candidates.some((c) => c.id === id));
    const setEditors = (ids) => changeDraft(denID, channel.id, { editors: ids });

    // captureAnchor remembers where the topmost visible message sits, so
    // content added or trimmed around it doesn't move what's being read.
    function captureAnchor() {
        const a = scroll.top();
        if (a) anchor.current = a;
    }

    const { checkEdges, toggled } = edges(scroll, listRef, {
        older: loadOlder,
        newer: loadNewer,
        end: () => {
            setNewCount(0);
            where.arrived();
            markRead();
        },
    });
    // looked is taken at each scroll, and at each draw: a list too short
    // to scroll gets no scroll events. A scroll the bar over unread made,
    // to hold the rows where they are, is nothing to look at.
    function looked() {
        checkEdges();
        where.note(unreadRef.current);
    }
    function scrolled() {
        if (!scroll.own()) looked();
    }
    useAnchor(scroll, list, looked);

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
            setList((l) => replayed(withOlder(l, got.page, below, hides), got.since));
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
            setList((l) => replayed(withNewer(l, got.page, above, hides), got.since));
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
    // none, the list stays where it is, rather than show another as the
    // quoted; and with from, where the view was, which the bar then offers
    // the way back to.
    async function jumpTo(id, opening, ref, from) {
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
        // One a blocked member sent opens its run.
        if (row && hides(row)) showNow.current([id]);
        anchor.current = { jump: id };
        where.went(from);
        if (next) {
            dropHeld();
            setList(next);
        } else {
            setList((l) => ({ ...l }));
        }
        overlays.mark({ id, ref: row?.ref });
    }

    // toPlace puts the list back at a place, its row where it sat, loading
    // the page around it, and says false where it couldn't: the row is
    // gone, or its page didn't come, which leaves the list as it is.
    async function toPlace(place) {
        let next = null;
        if (!listRef.current.messages.some((m) => m.id === place.uid)) {
            let got = null;
            try {
                got = await fetchPage(`${base}?around=${place.uid}&limit=${PAGE}`, true);
            } catch {
                return false;
            }
            // A later load took this one's place.
            if (!got) return true;
            next = replayed(fromPage(got.page), got.since);
            if (!next.messages.some((m) => m.id === place.uid)) return false;
        }
        anchor.current = { uid: place.uid, offset: place.offset };
        where.went();
        if (next) {
            dropHeld();
            setList(next);
            setError('');
        } else {
            setList((l) => ({ ...l }));
        }
        return true;
    }

    // toNew is the click of the bar over unread: to the New line, in the
    // run where it's there, and otherwise in the page around the read
    // position, whose own row may be gone.
    async function toNew() {
        focusBox();
        let next = null;
        if (unreadRef.current.lies !== 'drawn') {
            try {
                const got = await fetchPage(`${base}?around=${divider}&limit=${PAGE}`, true);
                if (!got) return;
                next = replayed(fromPage(got.page), got.since);
            } catch (e) {
                setError(e.message);
                return;
            }
        }
        // The bar goes in the draw that places the line, so the line's
        // room is under the list's top as it then is.
        const { uid } = unreadOf(next || listRef.current, divider, me.id);
        anchor.current = uid ? { uid, offset: NEW_ROOM } : { bottom: true };
        where.went();
        if (uid) where.read();
        if (next) {
            dropHeld();
            setList(next);
        } else {
            setList((l) => ({ ...l }));
        }
    }

    // toNewest goes to the newest message, as the bar's Jump to present.
    function toNewest() {
        if (listRef.current.hasNewer) loadNewest();
        else jumpToBottom();
    }

    // goBack is the bar's Back to where you were, after a quote's jump.
    // Where the place can't be put back, its row gone since, the list
    // stays and the pane says so: the button is gone by then.
    async function goBack() {
        const to = where.back;
        where.takeBack();
        focusBox();
        if (to?.bottom) toNewest();
        else if (to && !(await toPlace(to))) setError(NOT_SHOWN);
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

    useEndPinned(scroll, listRef);
    // The call's button floats above the pane's foot, where the composer is.
    const foot = useFoot();

    useEffect(() => {
        // Coming back to a draft whose files waited near the den's hour
        // sends them again.
        refreshDraft(denID, channel.id);
        const to = opensAt([threadKey(denID, channel.id)], (d, c) => d === denID && c === channel.id);
        if (to.jump) jumpTo(to.jump.messageID, true);
        else if (to.place) toPlace(to.place).then((there) => there || loadNewest());
        else loadNewest();
        // Asked for its newest, as Esc asks, the channel is read: the bar
        // over unread goes.
        const here = (d, c, id) => {
            if (d !== denID || c !== channel.id) return false;
            if (id) {
                jumpTo(id);
            } else {
                where.read();
                toNewest();
            }
            return true;
        };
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
            clearTimeout(overlays.highlightTimer.current);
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
                else if (!hides(d)) setNewCount((n) => n + 1);
                return;
            }
            const follow = atBottom.current || mine;
            const { above, below } = far();
            if (!follow && (below || l.messages.length >= mostOf(l.messages, hides))) {
                // The member is reading further up a run that's full: rather
                // than grow it, the list lets go of the live tail, as after a
                // jump, and the bar or scrolling down brings it back.
                setList((cur) => ({ ...cur, hasNewer: true }));
                if (!hides(d)) setNewCount((n) => n + 1);
                return;
            }
            anchor.current = follow ? { bottom: true } : null;
            if (!follow && !hides(d)) setNewCount((n) => n + 1);
            setList((cur) => (follow ? atTail(cur, d, above, hides) : { ...cur, messages: mergeIn(cur.messages, [d]) }));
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

    useDue(list, listRef, (out) => gone(out.map((m) => m.id)));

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
        if (on) noteReaction(denID, emoji, item);
    }

    // pickReaction reacts with what the picker picked, where the message
    // has room for another emoji.
    function pickReaction(id, item, chips) {
        const m = listRef.current.messages.find((x) => x.id === id);
        if (!m) return;
        if (!roomFor(chips, item, emoji)) {
            setError(NO_ROOM);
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

    // trySend sends what the box holds, its draft emptied as it goes, or
    // says false, keeping it, while a file near the den's hour goes up
    // again: the message waits for it as for any upload. reply_shown is the
    // target as the member chose it, which a retry sends again.
    function trySend(text, poll) {
        if (refreshDraft(denID, channel.id, true)) return false;
        const sent = takeDraft(denID, channel.id);
        send(outgoing(text, poll, sent, sent.editors.filter((id) => candidates.some((c) => c.id === id)), canSpoil));
        return true;
    }

    async function send(entry) {
        if (listRef.current.hasNewer) loadNewest();
        setPending((p) => [...p.filter((x) => x.nonce !== entry.nonce), { ...entry, failed: false, at: Date.now() }]);
        anchor.current = { bottom: true };
        const uploaded = (files) => setPending((p) => p.map((x) => (x.nonce === entry.nonce ? { ...x, files, attachments: files.map((f) => f.result) } : x)));
        try {
            const m = await postMessage(denID, channel.id, entry, uploaded);
            setPending((p) => p.filter((x) => x.nonce !== entry.nonce));
            if (compareIds(m.id, readUpTo.current) > 0) readUpTo.current = m.id;
            if (!listRef.current.hasNewer) {
                anchor.current = { bottom: true };
                const { above } = far();
                setList((cur) => atTail(cur, m, above, hides));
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
        if (divider && compareIds(m.id, divider) > 0 && (!prev || compareIds(prev.id, divider) <= 0) && m.author_id !== me.id && unread.count > 0) {
            rows.push(<NewDivider key="unread" />);
        }
        if (hidden.has(m.id)) {
            const run = runs.get(m.id);
            if (run) rows.push(<HiddenRun key={`hidden-${m.id}`} run={run} onShow={() => {
                captureAnchor();
                toggled();
                showHidden(run.map((x) => x.id));
                setList((l) => ({ ...l }));
            }} />);
            prev = m;
            continue;
        }
        // Under a hidden run, whose line names nobody, a message shows its name.
        const compact = !hidden.has(prev?.id) && continues(prev, m, line, between);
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
                repliedHidden={!!replied && blocked.includes(replied.author_id) && (!target || hidden.has(target.id))}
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
                onJump={(id) => jumpTo(id, false, m.reply_ref, where.here())}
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
    // A message waiting to go is drawn as its row will be, so nothing moves
    // as the den answers: under the row before it, which is the run's last
    // or the one waiting before it. One that failed is no row to come, and
    // none is drawn under it.
    const sending = [];
    if (!list.hasNewer) {
        const mine = members.get(me.id) || me;
        let before = prev;
        let lined = changed.after.length + expiry.after.length > 0;
        for (const p of pending) {
            const m = asSent(p, me.id, channel.expires_after, before);
            if (!before || new Date(before.created_at).toDateString() !== new Date(m.created_at).toDateString()) {
                sending.push(<DayDivider key={`day-${p.nonce}`} time={m.created_at} />);
            }
            sending.push(
                <PendingRow key={p.nonce} p={p} m={m} me={me} author={mine} compact={continues(before, m, line, lined)} line={line} marks={marks}
                    repliedAuthor={p.reply ? members.get(p.reply.author_id) : null} editorNames={p.editors.map((id) => name(members.get(id)))}
                    onToggle={toggled} onProfile={onProfile} onJump={(id) => jumpTo(id, false, p.reply?.ref, where.here())} denID={denID}
                    onRetry={() => send(p)} onDiscard={() => {
                        discard(p);
                        setPending((ps) => ps.filter((x) => x.nonce !== p.nonce));
                    }} />,
            );
            if (p.failed) continue;
            before = m;
            lined = false;
        }
    }

    return (
        <div class="relative flex min-h-0 flex-1 flex-col" data-message-pane {...drop.on}>
            {drop.veil}
            {offline && (
                <div role="status" class="cursor-default select-none border-b border-warning/40 bg-warning/10 px-4 py-1 text-sm">
                    {OFFLINE_NOTE}
                </div>
            )}
            <NewBar scroll={scroll} fresh={where.above && unread.count > 0 ? unread : null} onClick={toNew} />
            {/* A list shorter than the pane sits at its foot, by the box. The
                room at the bottom is where who's typing shows, over the list. */}
            <div ref={scroller} data-scroller class="flex min-h-0 flex-1 flex-col overflow-y-auto px-4 pt-2" style={backgroundStyle(background)} onScroll={scrolled}>
                <div ref={content} class="mt-auto shrink-0 pb-6">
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
                    {!list.loaded && !error && <span class="appear-late"><span class="loading loading-spinner"></span></span>}
                    {rows}
                    {sending}
                    {list.hasNewer && <div class="py-3 text-center"><span class="loading loading-dots loading-sm"></span></div>}
                </div>
            </div>
            {/* The pane's foot, the composer among it, which the call's button
                floats above. */}
            <div ref={foot}>
                {(list.hasNewer || newCount > 0 || where.away) && (
                    <PresentBar count={newCount} back={where.back} onBack={goBack} onPresent={() => {
                        focusBox();
                        toNewest();
                    }} />
                )}
                {error && <Notice kind="error" class="mx-4 my-1">{error}</Notice>}
                {!closed && (channel.kind === 'dm' || notes) && gate !== '' && (
                    <DMGate denID={denID} gate={gate} dm={dm} notes={notes} onCompare={() => dm && onCompare?.(dm)} />
                )}
                {closed ? (
                    <div class="cursor-default select-none border-t border-base-300 px-4 py-3 text-sm text-base-content/60">{closed}</div>
                ) : !canSend ? null : (
                    <DraftComposer
                        den={denID}
                        channel={channel.id}
                        denID={denID}
                        limits={limits}
                        placeholder={notes ? 'Write a note' : dm ? `Message @${dm.username}` : `Message #${channel.name}`}
                        replyTo={replyTo}
                        replyAuthor={replyTo ? members.get(replyTo.author_id) : null}
                        typing={typing}
                        files={files}
                        onAddFiles={addFiles}
                        onRemoveFile={(key) => removeFile(denID, channel.id, key)}
                        canSpoil={canSpoil}
                        onSpoiler={(key, on) => changeFile(denID, channel.id, key, { spoiler: on })}
                        onCompare={setComparing}
                        onCancelReply={() => setReplyTo(null)}
                        candidates={candidates}
                        mentionable={sealed ? null : candidates.filter((x) => !blocked.includes(x.id))}
                        channels={denURL ? channels : null}
                        channelLink={(id) => channelLinkTo(denURL, denID, id)}
                        polls={polls}
                        everyone={polls && isStaff(role)}
                        shares={!notes}
                        editors={editors}
                        onEditors={setEditors}
                        onSend={trySend}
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
                    onDone={(e) => overlays.noteForward({ id: forwarding.id, ref: forwarding.ref }, e)} />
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
                <SavePicker denID={denID} channelID={channel.kind === 'text' ? channel.id : ''} messageChannelID={channel.id} messageID={saving.id}
                    collections={collections} staff={isStaff(role)} anchor={saving.anchor} narrow={narrow} onClose={() => setSaving(null)} />
            )}
            {comparing !== null && comparable(files).some((f) => f.key === comparing) && (
                <Compare denID={denID} files={comparable(files)} index={comparable(files).findIndex((f) => f.key === comparing)} limits={limits}
                    onIndex={(i) => setComparing(comparable(draftOf(denID, channel.id).files)[i]?.key ?? null)} onSwitch={switchVersions}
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

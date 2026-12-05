// A channel's message list and composer, and a conversation's: one
// person's DMs in several dens, or every den's notes, as one list, each
// den's thread paged by the run of conversation.js.
//
// The list holds one contiguous run of at most WINDOW messages, never the
// whole channel, and none that lie more than SCREENS screens beyond what's
// shown, so a run of photos holds far fewer than a run of text. Scrolling
// near either end loads the next page and cuts the far end, so memory
// stays flat however far back a member scrolls (see paging.js). While the
// run holds the newest message the list is attached to the live tail and
// new messages append, unless the member is reading far enough up that the
// run is full; jumping to an old message (a reply's quote) loads the page
// around it and detaches, and new messages then only update a "jump to
// present" bar.
//
// A DM's or a note's message comes with shown, a token of which message
// it is and at which revision, as the service gave it to the page. An
// edit, a tick, a forward and a reply send it back, and the service acts
// only where the den still lists that message under the ID: the ID alone
// is the den's word. A channel's message has none.

import { useContext, useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { api } from '../core/api.js';
import { HoverRow } from '../appearance/animations.js';
import { onEvent } from '../core/events.js';
import { Avatar, DenContext } from '../ui/avatar.jsx';
import { backgroundStyle } from '../appearance/background.js';
import { copyText } from '../core/clipboard.js';
import { Actions, Button, DocsLink, ErrorText, Notice, PLAIN, StatusText, SubmitButton, Tip, buttonClass, dayTime, useAction, useBackground } from '../ui/components.jsx';
import { Compare, comparable, mayGoSmaller, progressKey, progressLabel, sendSmaller, sentLabel } from '../private/compare.jsx';
import { EmojiContext } from './denemoji.jsx';
import { DENSITY_COMPACT, useDensity } from '../appearance/density.js';
import { useStaffMarks } from '../ui/staffmarks.js';
import { completeChannel, completeEmoji, completeMention, completionAt, denKey, emojiList, inTone, keyOf, loadEmoji, noteSent, noteUses, skinTone, unicodeKey } from './emoji.js';
import { Completions, EmojiPicker } from './emoji.jsx';
import {
    Attachments, MAX_ATTACHMENTS, Thumb, Viewer, addPreview, attachmentKind, formatSize, isImageFile, needsPreview, placeOf, thumbURL, upload,
} from './files.jsx';
import { compareIds, newNonce } from '../core/ids.js';
import { channelLinkTo, linkTo } from './links.js';
import { canSeeChannel } from '../core/roles.js';
import { OFFLINE_NOTE } from '../core/offline.js';
import {
    PAGE, REACTIONS, SCREENS, WINDOW, atTail, farIds, fromPage, mergeIn, pageSize, repliesTo, replayed, withDelete, withExpired, withNewer, withOlder,
    withUpdate,
} from '../core/paging.js';
import { newLine, placeLines, readCap, readTargets, tag, uidOf } from '../core/merged.js';
import { conversation } from './conversation.js';
import { threadKey } from './threads.js';
import { mayReply, viaArrived, viaEmptied, viaJoined, viaPicked, viaReplied, viaSends, viaStart, viaThreads } from './via.js';
import { reactionOf, room, withReaction } from './reactions.js';
import { QuickReactions, ReactionPicker, Reactions, RemoveReactions, useChips } from './reactions.jsx';
import { keptFor } from '../core/retention.js';
import { Markdown, Preview, sends } from './markdown.jsx';
import { Dialog } from '../manage.jsx';
import { COMPOSER_KEYS, KeyTable } from '../ui/shortcuts.jsx';
import { openShortcuts } from '../ui/dialogs.js';
import { MENU, MenuItems, SheetItems, menuKeys, ownsMenu, rightClick, usePlaced } from '../ui/menus.jsx';
import { Name } from '../appearance/names.jsx';
import { useNarrow } from '../core/nav.js';
import { RoleMark, isStaff, rank } from '../people.jsx';
import { POLLS, draftProblem, newDraft, pollRequest, withPoll } from './polls.js';
import { Poll, PollEditor } from './polls.jsx';
import { LOCKED, afterText, dueBy, isPrivate, keyChanges, nextDue, placeAt } from '../private/private.js';
import { DMGate, KeyDivider, KeysChanged } from '../private/private.jsx';
import { ExpiryLine } from './disappearing.jsx';
import { Sheet, SheetRow } from '../ui/sheet.jsx';
import { createPress, useCoarse } from '../core/touch.js';
import { BookmarkIcon, ChevronIcon, MenuIcon, PlusIcon, SmileyIcon, StatusIcon, TimerIcon } from '../ui/icons.jsx';
import { setFoot } from '../voice/voice.jsx';
import { Videos } from './youtube.jsx';
import { Forward, placeName } from './forward.jsx';
import { ForwardedLabel, LinkContext } from './msglinks.jsx';
import { Games } from './steam.jsx';
import { EventCards } from './denevents.jsx';
import { SavePicker } from './collections.jsx';

const EDGE = 600; // px from an end at which the next page loads
const READ_EVERY = 2000; // ms between read position updates
const GROUP_GAP = 5 * 60 * 1000;
// DUE_WAIT is the longest the list waits to look again for messages whose
// time to disappear came, well within what a timer holds.
const DUE_WAIT = 24 * 60 * 60 * 1000;

// MAX_EDITORS is how many others may edit a message with its author.
const MAX_EDITORS = 20;

// FOLD is how tall a message's text shows before it folds, in px: about 16
// lines. Taller text, such as a pasted log or a wall of blank lines, shows
// its top under a fade, and opens on request. The den keeps no limit on
// lines: it can't read a DM, and a hostile sender wouldn't keep one.
const FOLD = 400;

// joinNames lists names in a sentence.
function joinNames(names) {
    return names.length < 3 ? names.join(' and ') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

let nextKey = 1;

// pendingJump is a message to show once its channel opens, which the list
// of a member's files asks for, and a link to a message: the
// pane that opens on its channel jumps there rather than to the newest.
let pendingJump = null;
// jumpers are the panes open, each of which jumps to a message of its own
// channel where it is.
const jumpers = new Set();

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
const NOT_THERE = "The original message isn't where this den lists it.";

// NOT_SHOWN is what a jump to a message that came says where the run still
// can't show it, as beside a den whose times hold the other dens' rows back.
const NOT_SHOWN = "That message couldn't be shown here.";

// rowsIn lists the rows a list lays out, each named by its uid.
function rowsIn(box) {
    return [...box.querySelectorAll('[data-uid]')];
}

// topRow is the topmost row in view and where it sits, as an anchor that
// keeps it there as rows around it come and go, or null; skip passes over
// rows that are about to go.
function topRow(box, skip) {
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
function placeAnchor(box, a) {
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
function farRows(box) {
    const view = box.getBoundingClientRect();
    const rows = rowsIn(box).map((el) => {
        const r = el.getBoundingClientRect();
        return { id: el.dataset.uid, top: r.top, bottom: r.bottom };
    });
    return farIds(rows, view.top, view.bottom, SCREENS * box.clientHeight);
}

// pageFor is how many messages the page beyond an end ("older" or "newer")
// asks for, by how tall the rows nearest that end are.
function pageFor(box, end) {
    const rows = rowsIn(box);
    const near = end === 'older' ? rows.slice(0, 20) : rows.slice(-20);
    const height = near.reduce((sum, el) => sum + el.getBoundingClientRect().height, 0) / near.length;
    return pageSize(height, box.clientHeight);
}

// MessagePane shows a text channel, or with threads a conversation: a DM
// or the member's notes, one den's thread or several (see
// ConversationPane). Each keeps its own props, and its own way through.
export function MessagePane(props) {
    return props.threads ? <ConversationPane {...props} /> : <ChannelPane {...props} />;
}

// ChannelPane shows a text channel, or one den's DM given as a channel. dm
// is the other member of a DM, and keys the DM's keys; typing lists who is
// typing here; closed, when set, says why nothing can be sent; limits are
// the den's upload limits, and retention the days it keeps a message, 0
// for ever. lastMessage is the channel's newest, as its read state has it,
// and denURL the den's address, which links to its messages start with.
function ChannelPane({ denID, denURL, channel, me, members, readPosition, lastMessage, role, dm, keys, gate = '', changes,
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
        const jump = pendingJump?.denID === denID && pendingJump.channelID === channel.id ? pendingJump.messageID : '';
        pendingJump = null;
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
                key: nextKey++, file, name: file.name || 'pasted image.png', size: file.size, progress: 0, progressKey: progressKey(),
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
function ConversationPane({ kind, threads, at, onProfile, onCompare, onTyping, onSide }) {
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
        const jump = pendingJump && ours(pendingJump.denID, pendingJump.channelID) ? pendingJump : null;
        pendingJump = null;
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
                key: nextKey++, den: t.den, channel: t.channel.id, file, name: file.name || 'pasted image.png', size: file.size, progress: 0,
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

function DayDivider({ time }) {
    return <div class="divider my-1 cursor-default select-none text-xs text-base-content/50">{new Date(time).toLocaleDateString(undefined, { dateStyle: 'medium' })}</div>;
}

function name(member) {
    return member ? member.display_name : 'Unknown member';
}

function clock(ms) {
    // A 12-hour clock without its leading zero, as 6:09 PM; a 24-hour
    // locale keeps its two digits by itself.
    return new Date(ms).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}

// Quoted shows the first line of a message a reply quotes, that it has
// only files, or that it can't be opened.
function Quoted({ text, locked, me }) {
    if (locked) return <span class="italic">A message this device can't open</span>;
    return text.trim() ? <Preview text={text} me={me} /> : <span class="italic">Attachment</span>;
}

// MessageRow is a message in the list, with its ⋯ menu of what the member
// may do with it: link is the link to it, for Copy message link, and note
// a word on what was just done with it, as Forward's. A
// finger's long press opens the menu in the ⋯'s place, which a touch
// screen has none of, and on the phone layout, narrow, it's a sheet;
// a mouse's right click opens it at the pointer, menuAt. compact
// is a run's later message, under its first's name; line is Compact's row,
// each a line of its own. children go under its files, as
// Appearance's preview puts its photo. In a pane, uid names the row among
// every den's, and in a conversation den is its den.
export function MessageRow({ uid, den, m, compact, line, marks = false, author, replied, repliedAuthor, me, highlighted, editing, canReply, canEdit, canShare = false, canForward = false, canSave = false, canDelete, link, note = '', menuOpen, menuAt, narrow, touch, editorNames, canReact, canRemoveReactions, nameOf, onReact, onReactPick, onRemoveReactions, onUpdated, onPolled, onMenu, onReply, onEdit, onEditors, onForward, onSave, onEditDone, onDelete, onJump, onView, onProfile, onToggle, denID, channelID, children }) {
    const [error, setError] = useState('');
    // copied says for a moment what the member just copied.
    const [copied, setCopied] = useState('');
    const copiedTimer = useRef(null);
    const opening = useRef(onMenu);
    opening.current = onMenu;
    const press = useRef(null);
    press.current ||= createPress({ onLong: () => opening.current(true) });
    useEffect(() => () => {
        clearTimeout(copiedTimer.current);
        press.current.cancel();
    }, []);
    async function copy(what, done) {
        setError('');
        try {
            await copyText(what);
        } catch (e) {
            setError(e.message);
            return;
        }
        setCopied(done);
        clearTimeout(copiedTimer.current);
        copiedTimer.current = setTimeout(() => setCopied(''), 1500);
    }
    // Add reaction opens the picker beside the ⋯ it was picked from, or as
    // a sheet.
    const actions = [
        canReply && { key: 'reply', label: 'Reply', icon: 'reply', run: onReply },
        canForward && { key: 'forward', label: 'Forward', icon: 'forward', run: onForward },
        canSave && { key: 'save', label: 'Save to collection', icon: 'bookmark', run: (from) => onSave(from) },
        canReact && { key: 'react', label: 'Add reaction', icon: 'react', run: (from) => onReactPick(from) },
        canEdit && { key: 'edit', label: 'Edit', icon: 'edit', run: onEdit },
        canShare && { key: 'editors', label: 'Let others edit', icon: 'people', run: onEditors },
        !m.locked && m.text.trim() && { key: 'copy', label: 'Copy text', icon: 'copy', run: () => copy(m.text, 'Text copied') },
        link && { key: 'link', label: 'Copy message link', icon: 'link', run: () => copy(link, 'Link copied') },
        canRemoveReactions && { key: 'unreact', label: 'Remove reactions', icon: 'unreact', run: onRemoveReactions },
        canDelete && { key: 'delete', label: 'Delete', icon: 'delete', run: onDelete, danger: true },
    ].filter(Boolean);
    const { chips } = useChips(m, me.id);
    async function tick(n, checked, text) {
        setError('');
        try {
            onUpdated(await api.post(`/api/dens/${denID}/messages/${m.id}/tasks/${n}?channel=${channelID}`, { checked, text, shown: m.shown }));
        } catch (e) {
            // A list that changed meanwhile shows as it is now.
            if (e.status === 409 && e.data?.message) onUpdated(e.data.message);
            else setError(e.message);
            throw e;
        }
    }
    // The long press takes the place of the browser's own selection and
    // menu on a message, and a click it's followed by goes nowhere.
    const pressing = touch && !editing && actions.length > 0;
    const presses = pressing ? {
        onPointerDown: (e) => press.current.down(e),
        onPointerMove: (e) => press.current.move(e),
        onPointerUp: () => press.current.up(),
        onPointerCancel: () => press.current.cancel(),
        onContextMenu: (e) => e.preventDefault(),
    } : !touch && !editing && actions.length > 0 ? {
        onContextMenu: (e) => {
            if (!ownsMenu(e.target, getSelection(), e.currentTarget)) return;
            e.preventDefault();
            onMenu(true, narrow ? null : rightClick(e, e.currentTarget));
        },
    } : {};
    // Staff's mark, where the member shows them, centers on the name,
    // whose box keeps the line's baseline.
    const authorName = (
        <span class="flex items-center gap-1">
            <button type="button" class="font-semibold hover:underline" onClick={(e) => author && onProfile(author, e.currentTarget)}><Name member={author} /></button>
            {marks && <RoleMark role={author?.role} />}
        </span>
    );
    // In Compact, each message is a line of its time, its author's name and
    // its text: the name floats at the text's start, so the text
    // wraps under it, and the rest goes below, from the name's start.
    const lead = line ? (
        <span class="float-left mr-2 flex items-baseline gap-1">
            {authorName}
            {m.expires_at ? <Disappears at={m.expires_at} /> : null}
        </span>
    ) : null;
    let body = lead;
    if (m.locked) {
        body = <div>{lead}<p class="cursor-default select-none text-sm italic text-base-content/60">{LOCKED[m.locked] || LOCKED.broken}</p></div>;
    } else if (editing) {
        body = (
            <>
                {lead}
                <div class={line ? 'clear-both' : ''}>
                    <EditBox m={m} denID={denID} channelID={channelID} touch={touch} onDone={onEditDone} />
                </div>
            </>
        );
    } else if (m.text.trim() || m.edited_at) {
        body = (
            <Fold onToggle={onToggle}>
                {/* A quote beside the name starts past it, its bar too. */}
                <div class={`wrap-break-word ${line ? '[&_blockquote]:flow-root' : ''}`}>
                    {lead}
                    {m.text.trim() && <Markdown text={m.text} me={me} everyone={m.everyone} onTask={canEdit ? tick : undefined} big />}
                    {m.edited_at ? <span class="cursor-default select-none text-xs text-base-content/50" title={new Date(m.edited_at).toLocaleString()}> (edited)</span> : null}
                    {editorNames.length > 0 && (
                        <span class="cursor-default select-none text-xs text-base-content/50" title={`${joinNames(editorNames)} can edit this too`}> (shared)</span>
                    )}
                </div>
            </Fold>
        );
    }
    const below = (
        <>
            {m.poll && !m.locked && !editing && <Poll m={m} me={me} denID={denID} nameOf={nameOf} onPolled={onPolled} />}
            {m.attachments?.length > 0 && <Attachments denID={denID} at={placeOf(m)} files={m.attachments} onOpen={onView} />}
            {children}
            {!m.locked && !editing && m.text && <Videos text={m.text} />}
            {!m.locked && !editing && m.text && <Games text={m.text} />}
            {!m.locked && !editing && m.text && <EventCards text={m.text} />}
            <Reactions m={m} me={me} nameOf={nameOf} canReact={canReact} onToggle={(c, on) => onReact(reactionOf(c), on)} onAdd={onReactPick} />
            {error && <StatusText kind="error" role="alert">{error}</StatusText>}
        </>
    );
    // Its pictures, and that of the message it replies to, play under the
    // pointer.
    return (
        <HoverRow
            data-id={m.id}
            data-uid={uid || undefined}
            data-den={den || undefined}
            data-line={line ? '' : undefined}
            class={`group relative rounded px-2 ${line ? 'py-0.5' : compact ? 'py-0' : 'mt-2 py-0.5'} ${highlighted ? 'bg-warning/20' : menuOpen ? 'bg-row' : 'hover:bg-row'} ${pressing ? 'select-none' : ''}`}
            {...presses}
            onClickCapture={(e) => {
                if (!press.current.click()) return;
                e.preventDefault();
                e.stopPropagation();
            }}
        >
            {/* In Compact the quote sits over the name, past the time. */}
            {m.reply_to && replied && (
                <button type="button" class={`flex w-fit min-w-0 max-w-full items-center gap-1 text-left text-xs text-base-content/60 hover:text-base-content ${line ? 'pl-14' : 'pl-2'}`}
                    onClick={() => onJump(m.reply_to)}>
                    <Spine />
                    {!line && <Avatar member={repliedAuthor} size="sm" />}
                    <Name member={repliedAuthor} class="shrink-0 font-medium" />
                    <span class="truncate"><Quoted text={replied.text} locked={replied.locked} me={me} /></span>
                </button>
            )}
            {(m.reply_to || m.reply_ref) && !replied && (
                <div class={`flex items-center gap-1 text-xs italic text-base-content/50 ${line ? 'pl-14' : 'pl-2'}`}>
                    <Spine />
                    The original message was deleted.
                </div>
            )}
            <div class={`flex ${line ? 'gap-2' : 'gap-3'}`}>
                {line ? (
                    <span class="w-14 shrink-0 cursor-default select-none whitespace-nowrap text-xs leading-6 tabular-nums text-base-content/50"
                        title={new Date(m.created_at).toLocaleString()}>
                        {clock(m.created_at)}
                    </span>
                ) : (
                    <div class="relative w-9 shrink-0">
                        {compact ? (
                            // Out of the flow, so the time never makes a row taller.
                            // A touch screen has it in the long press's sheet.
                            <span class="invisible absolute -inset-x-1 top-1 cursor-default select-none whitespace-nowrap text-center text-[10px] text-base-content/50 group-hover:visible pointer-coarse:hidden">
                                {clock(m.created_at)}
                            </span>
                        ) : (
                            <button type="button" class="mt-0.5 rounded-full" onClick={(e) => author && onProfile(author, e.currentTarget)} aria-label={`${name(author)}'s profile`}>
                                <Avatar member={author} />
                            </button>
                        )}
                    </div>
                )}
                <div class="min-w-0 flex-1">
                    {!line && !compact && (
                        <div class="flex items-baseline gap-2">
                            {authorName}
                            <span class="text-xs text-base-content/50" title={new Date(m.created_at).toLocaleString()}>{clock(m.created_at)}</span>
                            {m.expires_at ? <Disappears at={m.expires_at} /> : null}
                        </div>
                    )}
                    {m.forwarded && !m.locked && (
                        <p class={`flex flex-wrap cursor-default select-none items-center gap-1 text-xs italic text-base-content/60 ${line ? 'clear-both' : ''}`} data-forwarded>
                            <MenuIcon name="forward" size="h-3 w-3 shrink-0" />
                            <ForwardedLabel source={m.forward_source} />
                        </p>
                    )}
                    {body}
                    {line ? <div class="clear-both">{below}</div> : below}
                </div>
            </div>
            {!editing && actions.length > 0 && (
                <MessageMenu open={menuOpen} at={menuAt} narrow={narrow} onOpen={onMenu} actions={actions} copied={copied || note} onReact={canReact ? onReactPick : null}
                    onReply={canReply ? onReply : null} onSave={canSave ? onSave : null} onEdit={canEdit && m.author_id === me.id ? onEdit : null} />
            )}
            {!editing && menuOpen && narrow && actions.length > 0 && (
                <Sheet label="Message actions" title={<MessageHeading m={m} author={author} editorNames={editorNames} />} onClose={() => onMenu(false)}>
                    {canReact && (
                        <QuickReactions denID={denID} chips={chips}
                            onReact={(item, on) => {
                                onMenu(false);
                                onReact(item, on);
                            }}
                            onMore={() => {
                                onMenu(false);
                                onReactPick(null);
                            }} />
                    )}
                    <SheetItems items={actions.filter((a) => a.key !== 'react')} picked={() => onMenu(false)} />
                </Sheet>
            )}
        </HoverRow>
    );
}

// ReactingPicker opens the picker to react to a message, and hands what's
// picked on with the message's chips, which say whether it has room for
// another emoji.
function ReactingPicker({ m, me, anchor, sheet, onPick, onClose }) {
    const { chips } = useChips(m, me.id);
    return <ReactionPicker anchor={anchor} sheet={sheet} onPick={(item) => onPick(item, chips)} onClose={onClose} />;
}

// MessageHeading heads a message's sheet with what a hover shows of it
// elsewhere: its author and time in full, when it was edited, and who
// else can edit it.
function MessageHeading({ m, author, editorNames }) {
    return (
        <>
            <p class="truncate"><span class="font-semibold">{name(author)}</span> <span class="text-base-content/60">{dayTime(m.created_at)}</span></p>
            {m.edited_at ? <p class="text-xs text-base-content/60">Edited {dayTime(m.edited_at)}</p> : null}
            {m.expires_at ? <p class="text-xs text-base-content/60">Disappears {dayTime(m.expires_at)}</p> : null}
            {editorNames.length > 0 && <p class="text-xs text-base-content/60">{joinNames(editorNames)} can edit this too</p>}
        </>
    );
}

// Disappears marks a message that disappears, and says when.
function Disappears({ at }) {
    const when = `Disappears ${new Date(at).toLocaleString()}`;
    return (
        <span class="self-center text-base-content/50" role="img" title={when} aria-label={when} data-disappears>
            <TimerIcon size="h-3 w-3" />
        </span>
    );
}

// MessageMenu is a message's hover bar, which shows on hover or focus, for
// a mouse and the keyboard: react, Reply, Edit on the member's own,
// then ⋯, the menu of what the member may do with the message, which
// a touch screen's long press opens without it, and a right click
// at the pointer, at. Under the ⋯, the menu opens toward whichever side of
// the list has room for it. Arrow keys move through it, and Escape, Tab or
// a press elsewhere closes it. On the phone layout, narrow, the ⋯ opens the
// message's sheet instead. copied says what the member just copied.
function MessageMenu({ open, at, narrow, onOpen, actions, copied, onReact, onReply, onSave, onEdit }) {
    const box = useRef(null);
    const button = useRef(null);
    const list = useRef(null);
    const [up, setUp] = useState(false);
    const dropdown = open && !narrow;
    usePlaced(dropdown ? at : null, list);
    useLayoutEffect(() => {
        if (!dropdown || !list.current) return;
        const view = box.current.closest('[data-scroller]')?.getBoundingClientRect();
        const at = box.current.getBoundingClientRect();
        const below = view ? view.bottom - at.bottom : Infinity;
        setUp(below < list.current.offsetHeight + 8 && at.top - view.top > below);
    }, [dropdown]);
    useEffect(() => {
        if (!dropdown) return undefined;
        list.current?.querySelector('[role="menuitem"]')?.focus();
        const away = (e) => !box.current?.contains(e.target) && onOpen(false);
        document.addEventListener('pointerdown', away);
        return () => document.removeEventListener('pointerdown', away);
    }, [dropdown]);
    function toggle() {
        onOpen(!open);
    }
    // close gives the focus back to the ⋯, unless what was picked takes
    // it, and hands what was picked the ⋯, beside which Add reaction opens
    // its picker.
    function close() {
        onOpen(false);
        button.current?.focus();
        return button.current;
    }
    const hidden = 'pointer-events-none opacity-0 group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:opacity-100';
    const tool = 'btn btn-ghost btn-xs btn-square h-7 w-7';
    // An open menu stands over the rows below it, and their bar. A touch
    // screen has none of the bar: its long press opens the sheet.
    return (
        <div ref={box} class={`absolute -top-4 right-2 flex items-center gap-1 ${dropdown ? 'z-20' : 'z-10'} ${dropdown || copied ? '' : hidden}`}>
            {copied && <span role="status" class="cursor-default select-none rounded bg-base-100 px-1.5 py-0.5 text-xs shadow">{copied}</span>}
            <div class="flex items-center rounded-box border border-base-content/10 bg-base-100 p-0.5 shadow pointer-coarse:hidden" data-message-bar>
                {onReact && (
                    <button type="button" class={tool} aria-label="Add a reaction" title="Add a reaction" data-react-button onClick={(e) => onReact(e.currentTarget)}>
                        <SmileyIcon size="h-4 w-4" />
                    </button>
                )}
                {onReply && (
                    <button type="button" class={tool} aria-label="Reply" title="Reply" data-reply-button onClick={onReply}>
                        <MenuIcon name="reply" />
                    </button>
                )}
                {onSave && (
                    <button type="button" class={tool} aria-label="Save to collection" title="Save to collection" data-save-button onClick={(e) => onSave(e.currentTarget)}>
                        <BookmarkIcon />
                    </button>
                )}
                {onEdit && (
                    <button type="button" class={tool} aria-label="Edit" title="Edit" data-edit-button onClick={onEdit}>
                        <MenuIcon name="edit" />
                    </button>
                )}
                <button ref={button} type="button" class={tool}
                    aria-label="Message actions" title="More" aria-haspopup="menu" aria-expanded={open} onClick={toggle}
                    onKeyDown={(e) => {
                        if (e.key !== 'ArrowDown' || open) return;
                        e.preventDefault();
                        toggle();
                    }}>
                    ⋯
                </button>
            </div>
            {dropdown && (
                <ul ref={list} role="menu" aria-label="Message actions" onKeyDown={(e) => menuKeys(e, list.current, close, () => onOpen(false))}
                    class={`${MENU} absolute z-20 w-48 ${at ? 'left-0 top-0' : up ? 'right-0 bottom-full mb-1' : 'right-0 top-full mt-1'}`}>
                    <MenuItems items={actions} picked={close} />
                </ul>
            )}
        </div>
    );
}

// DeleteDialog asks before a message is deleted, which is for everyone and
// for good, with its files. Staff deleting another member's message
// see whose it is. Closing it gives the focus back to the ⋯ that opened it.
function DeleteDialog({ denID, m, author, me, onClose }) {
    const act = useAction();
    const confirm = useRef(null);
    useEffect(() => {
        const opener = document.activeElement;
        confirm.current?.focus();
        const escape = (e) => e.key === 'Escape' && onClose();
        document.addEventListener('keydown', escape);
        return () => {
            document.removeEventListener('keydown', escape);
            if (opener?.isConnected) opener.focus();
        };
    }, []);
    const files = m.attachments?.length ? ', with its files' : '';
    const whose = m.author_id === me.id ? '' : author ? `This is @${author.username}'s message. ` : "This is another member's message. ";
    function remove() {
        act.run(async () => {
            await api.del(`/api/dens/${denID}/messages/${m.id}`);
            onClose();
        });
    }
    return (
        <Dialog title="Delete this message?" onClose={onClose}>
            <HoverRow class="flex min-w-0 cursor-default select-none items-center gap-2 rounded-box border border-base-300 p-2 text-sm">
                <Avatar member={author} size="sm" />
                <span class="shrink-0 font-medium">{name(author)}</span>
                <span class="min-w-0 truncate text-base-content/70"><Quoted text={m.text} locked={m.locked} me={me} /></span>
            </HoverRow>
            <p class="text-sm">{whose}It goes for everyone{files}, and can't be brought back.</p>
            <ErrorText message={act.error} />
            <Actions>
                <button ref={confirm} type="button" class={buttonClass('danger', 'sm', true)} disabled={act.busy} onClick={remove}>
                    {act.busy && <span class="loading loading-spinner loading-sm"></span>}
                    Delete
                </button>
                <Button kind="quiet" onClick={onClose}>Cancel</Button>
            </Actions>
        </Dialog>
    );
}

// Fold holds a message's text to FOLD px when it's taller, under a fade
// with Show more. The text is held from the first paint, so folding never
// moves the list; only the button comes after the text is measured, over
// the fade. onToggle hears that the member opened it or folded it back.
function Fold({ onToggle, children }) {
    const box = useRef(null);
    const content = useRef(null);
    const folding = useRef(false);
    const [over, setOver] = useState(false);
    const [open, setOpen] = useState(false);
    // Folding back from the end of a long message would leave the view far
    // below it, so the message comes back into view before the next frame,
    // its list scrolling alone, as a jump to a message does.
    useLayoutEffect(() => {
        if (!folding.current) return;
        folding.current = false;
        const el = box.current;
        const list = el?.closest('[data-scroller]');
        if (!list) return;
        const r = el.getBoundingClientRect();
        const view = list.getBoundingClientRect();
        if (r.top < view.top) list.scrollTop += r.top - view.top;
        else if (r.bottom > view.bottom) list.scrollTop += Math.min(r.bottom - view.bottom, r.top - view.top);
    }, [open]);
    useLayoutEffect(() => {
        const el = content.current;
        const measure = () => setOver(el.offsetHeight > FOLD);
        measure();
        if (typeof ResizeObserver === 'undefined') return undefined;
        // An edit or a narrower window can take the text over the line, or
        // back under it.
        const observer = new ResizeObserver(measure);
        observer.observe(el);
        return () => observer.disconnect();
    }, []);
    const folded = over && !open;
    return (
        <div ref={box} class="relative">
            <div class={`${open ? '' : 'max-h-100 overflow-hidden'} ${folded ? '[mask-image:linear-gradient(to_bottom,black_70%,transparent)]' : ''}`}>
                <div ref={content}>{children}</div>
            </div>
            {folded && (
                <button
                    type="button"
                    class={`${buttonClass('secondary', 'xs')} absolute bottom-1 left-0 shadow-sm`}
                    aria-expanded="false"
                    onClick={() => {
                        onToggle?.();
                        setOpen(true);
                    }}
                >
                    Show more
                </button>
            )}
            {over && open && (
                <button
                    type="button"
                    class={`${buttonClass('secondary', 'xs')} mt-1`}
                    aria-expanded="true"
                    onClick={() => {
                        onToggle?.();
                        folding.current = true;
                        setOpen(false);
                    }}
                >
                    Show less
                </button>
            )}
        </div>
    );
}

// Spine is the corner that joins a reply to the message it quotes.
function Spine() {
    return <span aria-hidden="true" class="ml-2 mt-1.5 h-2 w-5 shrink-0 self-start rounded-tl border-l-2 border-t-2 border-base-content/30"></span>;
}

function PendingRow({ p, me, line, onToggle, onRetry, onDiscard }) {
    const status = <span class="cursor-default select-none text-xs">{p.failed ? 'Not sent' : 'Sending…'}</span>;
    // In Compact, a line as the sent ones are.
    const lead = line ? <span class="float-left mr-2 flex items-baseline gap-2"><Name member={me} class="font-semibold" />{status}</span> : null;
    const below = (
        <>
            {p.attachments?.length > 0 && (
                <ul class="text-xs text-base-content/70">
                    {p.attachments.map((f) => <li key={f.id} class="truncate">{f.name} · {formatSize(f.size)}</li>)}
                </ul>
            )}
            {p.poll && (
                <ul class="text-xs text-base-content/70" aria-label="Choices">
                    {p.poll.choices.map((c, i) => <li key={i} class="truncate">○ {c}</li>)}
                </ul>
            )}
            {p.failed && (
                <div class="flex items-center gap-2 text-xs">
                    <SmallProblem>{p.error}</SmallProblem>
                    {onRetry && <Button kind="quiet" size="xs" onClick={onRetry}>Retry</Button>}
                    <Button kind="danger" size="xs" onClick={onDiscard}>Discard</Button>
                </div>
            )}
        </>
    );
    return (
        <HoverRow class={`flex rounded px-2 py-0.5 opacity-60 ${line ? 'gap-2' : 'mt-2 gap-3'}`}>
            <div class={`shrink-0 ${line ? 'w-14' : 'w-9'}`}>
                {!line && <Avatar member={me} />}
            </div>
            <div class="min-w-0 flex-1">
                {!line && (
                    <div class="flex items-baseline gap-2">
                        <Name member={me} class="font-semibold" />
                        {status}
                    </div>
                )}
                {p.text.trim() ? (
                    <Fold onToggle={onToggle}>
                        <div>
                            {lead}
                            <Markdown text={p.text} me={me} big />
                        </div>
                    </Fold>
                ) : lead}
                {line ? <div class="clear-both">{below}</div> : below}
            </div>
        </HoverRow>
    );
}

// EditBox edits a message against the revision it started from. If the
// message changed meanwhile, it shows the newer text and keeps the draft.
// Under it, one row: Save, Cancel and the keys; who else may edit
// it is its ⋯'s. With a finger, touch, ↵ starts a line, and Save saves.
function EditBox({ m, denID, channelID, touch, onDone }) {
    const [text, setText] = useState(m.text);
    const [base, setBase] = useState(m);
    const [conflict, setConflict] = useState(null);
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);
    // The box takes the focus with the caret at the end, however the edit
    // started: ↑ in the composer, or Edit in the message's menu.
    const box = useRef(null);
    useEffect(() => {
        const el = box.current;
        el?.focus();
        el?.setSelectionRange(el.value.length, el.value.length);
    }, []);
    async function save() {
        if (text === base.text) return onDone();
        setBusy(true);
        setError('');
        try {
            await api.patch(`/api/dens/${denID}/messages/${m.id}?channel=${channelID}`, { revision: base.revision, text, shown: base.shown });
            onDone();
        } catch (e) {
            if (e.status === 409 && e.data?.message) {
                setConflict(e.data.message);
                setBase(e.data.message);
            } else {
                setError(e.message);
            }
        } finally {
            setBusy(false);
        }
    }
    return (
        <div class="flex flex-col gap-1 py-1">
            {conflict && (
                <div class="rounded bg-warning/20 p-2 text-sm">
                    <p class="font-medium">This message changed while you were editing. It now reads:</p>
                    <Markdown text={conflict.text} />
                    <p class="text-xs">Your draft is below; saving replaces the newer text.</p>
                </div>
            )}
            <textarea
                ref={box}
                class="textarea focus-border w-full"
                rows={Math.min(8, text.split('\n').length + 1)}
                enterkeyhint={touch ? 'enter' : 'done'}
                value={text}
                onInput={(e) => setText(e.currentTarget.value)}
                onKeyDown={(e) => {
                    if (e.key === 'Escape') onDone();
                    if (sends(e, touch)) {
                        e.preventDefault();
                        save();
                    }
                }}
            ></textarea>
            {error && <StatusText kind="error" role="alert">{error}</StatusText>}
            <Actions class="text-xs">
                <Button kind="primary" size="xs" class="pointer-coarse:btn-sm" onClick={save} disabled={busy}>Save</Button>
                <Button kind="quiet" size="xs" class="pointer-coarse:btn-sm" onClick={onDone}>Cancel</Button>
                {!touch && <span class="ml-auto cursor-default select-none text-base-content/50">Enter to save, Escape to cancel</span>}
            </Actions>
        </div>
    );
}

// EditorsDialog picks who else may edit the member's own message and tick
// its boxes, from its ⋯: the message as it stands, its text
// unchanged, against the revision it opened at.
function EditorsDialog({ denID, channelID, m, candidates, onClose }) {
    const [editors, setEditors] = useState(m.editors || []);
    const [base] = useState(m);
    const act = useAction();
    const was = base.editors || [];
    const changed = editors.length !== was.length || editors.some((id) => !was.includes(id));
    return (
        <Dialog title="Who else can edit this" onClose={onClose}>
            <form class="flex flex-col gap-3" onSubmit={(e) => {
                e.preventDefault();
                if (!changed) return onClose();
                act.run(async () => {
                    await api.patch(`/api/dens/${denID}/messages/${m.id}?channel=${channelID}`, { revision: base.revision, text: base.text, editors, shown: base.shown });
                    onClose();
                });
            }}>
                <p class="text-sm">They can edit it and tick its boxes, but not delete it.</p>
                <EditorList candidates={candidates} selected={editors} onChange={setEditors} />
                <ErrorText message={act.error} />
                <Actions>
                    <SubmitButton busy={act.busy}>Save</SubmitButton>
                    <Button kind="quiet" onClick={onClose}>Cancel</Button>
                </Actions>
            </form>
        </Dialog>
    );
}

const MAX_TEXT = 4000;

// typingLine says who is typing, by display name.
export function typingLine(names) {
    if (names.length === 0) return '';
    if (names.length === 1) return `${names[0]} is typing…`;
    if (names.length === 2) return `${names[0]} and ${names[1]} are typing…`;
    if (names.length === 3) return `${names[0]}, ${names[1]} and ${names[2]} are typing…`;
    return 'Several people are typing…';
}

// Typing notices go out at most this often while someone types; the den
// shows them for a little longer than that.
const TYPING_EVERY = 3000;

// EditorList picks, among the members who could, who else may edit a
// message.
function EditorList({ candidates, selected, onChange }) {
    const [filter, setFilter] = useState('');
    const wanted = filter.trim().toLowerCase();
    const shown = candidates.filter((c) => !wanted || `${c.display_name} ${c.username}`.toLowerCase().includes(wanted));
    const full = selected.length >= MAX_EDITORS;
    if (candidates.length === 0) return <p class="text-xs text-base-content/60">Nobody else here can see this channel.</p>;
    return (
        <div class="flex flex-col gap-1">
            {candidates.length > 8 && (
                <input class="input input-sm w-full" placeholder="Find someone" value={filter} onInput={(e) => setFilter(e.currentTarget.value)} {...PLAIN} />
            )}
            <ul class="flex max-h-32 flex-wrap gap-x-4 gap-y-1 overflow-y-auto" aria-label="Members who can edit">
                {shown.map((c) => {
                    const on = selected.includes(c.id);
                    return (
                        <li key={c.id}>
                            <label class="flex min-h-6 cursor-pointer items-center gap-1.5 text-sm pointer-coarse:min-h-11 pointer-coarse:gap-2">
                                <input type="checkbox" class="checkbox checkbox-xs pointer-coarse:checkbox-sm" checked={on} disabled={!on && full}
                                    onChange={() => onChange(on ? selected.filter((id) => id !== c.id) : [...selected, c.id])} />
                                {c.display_name}
                            </label>
                        </li>
                    );
                })}
            </ul>
            {full && <p class="text-xs text-base-content/60">At most {MAX_EDITORS} others can edit a message.</p>}
        </div>
    );
}

// The message box is a line tall at least, 48 pixels, which with the room
// under its island stands level with the member's panel beside it, at the
// foot of the channel list.
const BOX_LEAST = 48;
// The box's padding, leaving room for the + and the emoji button, and its
// text, which the copy it's measured by shares.
const BOX_TEXT = 'py-3 pl-11 pr-10 text-sm/[1.5]';

/** boxHeight is the message box's height: its text's, from a line's up to
    half of the room its pane has, past which it scrolls */
export function boxHeight(text, room, least = BOX_LEAST) {
    return Math.max(least, Math.min(Math.ceil(text), Math.floor(room / 2)));
}

// Composer writes a message: its text, its files, a reply and who else may
// edit it. A smiley in the box's corner opens the emoji picker,
// and typing a colon and two characters, or in a channel an @, where a
// name or a mention may start, lists what completes it: mentionable are
// the members a mention may name, none in a DM, and with everyone, staff's
// @everyone first. With polls, the + makes the message a poll,
// whose question is its text. With onText, the text is the pane's (text),
// as with onSharing whether other editors are being picked (sharing), and
// onSend returning false keeps what the box holds.
export function Composer({ denID, limits, placeholder, replyTo, replyAuthor, typing, files, candidates, mentionable, everyone, channels = null, channelLink, polls, shares = true, editors, onEditors, onAddFiles, onRemoveFile, canSpoil, onSpoiler, onCompare, onCancelReply, onSend, onEditLast, onTyping, narrow, touch, text: heldText = '', onText, sharing: heldSharing = false, onSharing }) {
    const [ownText, setOwnText] = useState('');
    const text = onText ? heldText : ownText;
    const setText = onText || setOwnText;
    // poll is the poll being written, which goes without files or other
    // editors, and problem what kept it from going.
    const [poll, setPoll] = useState(null);
    const [problem, setProblem] = useState('');
    const emoji = useContext(EmojiContext);
    const den = emoji?.on ? emoji.list : [];
    // picking says the emoji picker is open; completing is what the caret
    // completes, with what it offers and the one marked, and dismissed the
    // text Escape closed it on, which stays closed until the text changes.
    const [picking, setPicking] = useState(false);
    const [completing, setCompleting] = useState(null);
    const dismissed = useRef(null);
    // picked counts the emoji put in by the picker and completion since the
    // last message went, which count as they go in, not again as it goes.
    const picked = useRef(new Map());
    // caret is where the caret goes once the text that put it there shows,
    // and refocus has the box take the focus back once the picker's sheet,
    // which gives it back to its opener, has closed.
    const caret = useRef(null);
    const refocus = useRef(false);
    const [ownSharing, setOwnSharing] = useState(false);
    const sharing = onSharing ? heldSharing : ownSharing;
    const setSharing = onSharing || setOwnSharing;
    // The + menu, and the guide to writing a message.
    const [adding, setAdding] = useState(false);
    const [guide, setGuide] = useState(false);
    useEffect(() => {
        if (!picking || narrow) return undefined;
        const away = (e) => {
            if (!e.target.closest?.('[data-emoji-picker]') && !e.target.closest?.('[data-emoji-button]')) setPicking(false);
        };
        const escape = (e) => {
            if (e.key === 'Escape') {
                setPicking(false);
                box.current?.focus();
            }
        };
        document.addEventListener('pointerdown', away);
        document.addEventListener('keydown', escape);
        return () => {
            document.removeEventListener('pointerdown', away);
            document.removeEventListener('keydown', escape);
        };
    }, [picking, narrow]);
    useEffect(() => {
        if (!adding || narrow) return undefined;
        const away = (e) => {
            if (!e.target.closest?.('[data-compose-menu]')) setAdding(false);
        };
        const escape = (e) => {
            if (e.key === 'Escape') setAdding(false);
        };
        document.addEventListener('pointerdown', away);
        document.addEventListener('keydown', escape);
        return () => {
            document.removeEventListener('pointerdown', away);
            document.removeEventListener('keydown', escape);
        };
    }, [adding, narrow]);
    const box = useRef(null);
    const bar = useRef(null);
    const mirror = useRef(null);
    const picker = useRef(null);
    const plus = useRef(null);
    const addList = useRef(null);
    useEffect(() => {
        if (adding && !narrow) addList.current?.querySelector('[role="menuitem"]:not(:disabled)')?.focus();
    }, [adding, narrow]);
    const lastTyping = useRef(0);
    // The box takes the focus without scrolling to it: on the phone layout
    // the row of panes is sliding to the channel as it opens, which Firefox
    // stops short at a focus that scrolls. A dialog opened meanwhile, as
    // the switcher, keeps it.
    useEffect(() => {
        if (!document.activeElement?.closest?.('[role="dialog"]')) box.current?.focus({ preventScroll: true });
    }, [replyTo]);
    // The box grows with its text up to half of its pane's room: the pane's
    // height, or less of it where a phone's keyboard covers the rest.
    useLayoutEffect(() => {
        const el = box.current;
        const copy = mirror.current;
        if (!el || !copy) return undefined;
        const pane = el.closest('[data-message-pane]') || bar.current?.parentElement;
        const viewport = window.visualViewport;
        const fit = () => {
            const room = Math.min(pane?.clientHeight || Infinity, viewport?.height || window.innerHeight);
            el.style.height = `${boxHeight(copy.offsetHeight, room)}px`;
        };
        fit();
        if (typeof ResizeObserver === 'undefined') return undefined;
        // The copy's height changes with the text and with the width it
        // wraps in.
        const watch = new ResizeObserver(fit);
        watch.observe(copy);
        if (pane) watch.observe(pane);
        viewport?.addEventListener('resize', fit);
        return () => {
            watch.disconnect();
            viewport?.removeEventListener('resize', fit);
        };
    }, []);
    // Files added however they came, dropped, pasted or picked, leave the
    // box ready for Enter.
    const fileCount = useRef(files.length);
    useEffect(() => {
        if (files.length > fileCount.current) box.current?.focus();
        fileCount.current = files.length;
    }, [files.length]);
    const length = [...text].length;
    const uploading = files.some((f) => (!f.result && !f.error) || f.switching);
    const failed = files.some((f) => f.error);
    const something = !!text.trim() || files.length > 0;
    function submit() {
        if (!something || length > MAX_TEXT || uploading || failed) return;
        const held = poll && draftProblem(poll, text);
        if (held) {
            setProblem(held);
            return;
        }
        if (onSend(text, poll ? pollRequest(poll) : undefined) === false) return;
        setPoll(null);
        setProblem('');
        // The emoji it holds count toward the member's most used, once the
        // list knows Unicode's.
        const sent = text;
        const counted = picked.current;
        picked.current = new Map();
        const byName = emoji?.on ? emoji.byName : null;
        loadEmoji().then((l) => noteSent(sent, denID, byName, counted, Date.now(), l), () => {});
        setText('');
        setCompleting(null);
        setSharing(false);
        lastTyping.current = 0;
    }
    function input(value, at) {
        setText(value);
        complete(value, at);
        const now = Date.now();
        if (value.trim() && now - lastTyping.current > TYPING_EVERY) {
            lastTyping.current = now;
            onTyping();
        }
    }
    // complete finds what the caret at at completes in value, and what that
    // offers, which needs the list of Unicode's emoji for a name.
    function complete(value, at) {
        const found = at == null ? null : completionAt(value, at, mentionable, channels);
        if (!found || dismissed.current === value) {
            setCompleting(null);
            return;
        }
        dismissed.current = null;
        let items;
        if (found.kind === 'member') {
            items = completeMention(found.query, mentionable, everyone);
        } else if (found.kind === 'channel') {
            items = completeChannel(found.query, channels);
        } else {
            const l = emojiList();
            if (!l) loadEmoji().then(() => box.current && complete(box.current.value, box.current.selectionStart), () => {});
            items = completeEmoji(found.query, den, l);
        }
        setCompleting(items.length ? { ...found, items, index: 0 } : null);
    }
    // putIn puts an emoji or a mention in place of from to to in the text,
    // and the caret after it, keeping the box's focus.
    function putIn(from, to, what) {
        const value = text.slice(0, from) + what + text.slice(to);
        caret.current = from + what.length;
        setText(value);
        setCompleting(null);
        box.current?.focus();
    }
    // used counts a use of an emoji the picker or completion put in.
    function used(item) {
        const key = item.den ? denKey(denID, item.den.id) : unicodeKey(item.unicode.emoji);
        noteUses([key]);
        picked.current.set(key, (picked.current.get(key) || 0) + 1);
    }
    // completeWith puts in what a completion offers: a mention, a channel's
    // link or an emoji, and a space after it.
    function completeWith(item) {
        const c = completing;
        if (!c) return;
        const end = c.start + 1 + c.query.length;
        if (item.everyone) return putIn(c.start, end, '@everyone ');
        if (item.member) return putIn(c.start, end, `@${item.member.username} `);
        if (item.channel) return putIn(c.start, end, `${channelLink(item.channel.id)} `);
        used(item);
        putIn(c.start, end, `${item.den ? `:${item.den.name}:` : inTone(item.unicode, skinTone())} `);
    }
    // pickEmoji puts an emoji picked in the picker in at the caret.
    function pickEmoji(item, what) {
        used(item);
        const el = box.current;
        refocus.current = true;
        putIn(el ? el.selectionStart : text.length, el ? el.selectionEnd : text.length, what);
    }
    useLayoutEffect(() => {
        if (caret.current == null || !box.current) return;
        box.current.setSelectionRange(caret.current, caret.current);
        caret.current = null;
    }, [text]);
    useEffect(() => {
        if (picking || !refocus.current) return;
        refocus.current = false;
        box.current?.focus();
    }, [picking]);
    function attach() {
        setAdding(false);
        picker.current?.click();
    }
    function share() {
        setAdding(false);
        setSharing(true);
    }
    function startPoll() {
        setAdding(false);
        setPoll(newDraft());
        setProblem('');
        box.current?.focus();
    }
    function help() {
        setAdding(false);
        setGuide(true);
    }
    // The + menu's items: attaching, sharing the editing, a poll, and the
    // guide to writing, last.
    const adds = [
        { key: 'attach', label: 'Attach files', icon: 'attach', disabled: files.length >= MAX_ATTACHMENTS || !!poll, run: attach },
        shares && { key: 'share', label: 'Let others edit', icon: 'people', disabled: !!poll, on: editors.length > 0, run: share },
        polls && { key: 'poll', label: 'Poll', icon: 'poll', disabled: files.length > 0 || editors.length > 0 || !!poll, on: !!poll, run: startPoll },
        { key: 'help', label: 'Formatting help', icon: 'info', run: help },
    ].filter(Boolean);
    const typers = typingLine(typing.map((m) => m.display_name));
    return (
        // The box is an island at the pane's foot, on the page's own
        // background, so the messages end at its top edge.
        <div ref={bar} class="relative px-4 pb-3" data-composer>
            {/* Who's typing, how the files are doing and the length float just
                above the composer, so it never jumps as they come and go. The
                line is always here, empty or not, for screen readers. */}
            <div class="pointer-events-none absolute inset-x-4 bottom-full flex cursor-default select-none items-end justify-between gap-2 pb-0.5 text-xs text-base-content/50">
                {typers ? (
                    <span class="truncate rounded bg-base-100 px-1 font-medium text-base-content/70" aria-live="polite">{typers}</span>
                ) : uploading ? (
                    <span class="rounded bg-base-100 px-1" aria-live="polite">Uploading… the message sends once the files are up.</span>
                ) : failed ? (
                    <span class="inline-flex items-center gap-1 rounded bg-base-100 px-1 text-base-content" aria-live="polite">
                        <span class="text-error"><StatusIcon kind="error" size="h-3 w-3" /></span>
                        Remove the files that couldn't be sent to send the rest.
                    </span>
                ) : (
                    <span aria-live="polite"></span>
                )}
                {length > MAX_TEXT - 500 && <span class={`rounded bg-base-100 px-1 ${length > MAX_TEXT ? 'text-error' : ''}`}>{length} / {MAX_TEXT}</span>}
            </div>
            <div class="flex items-end gap-2">
                <input ref={picker} type="file" multiple class="hidden" onChange={(e) => {
                    onAddFiles(e.currentTarget.files);
                    e.currentTarget.value = '';
                }} />
                <div class="message-island relative min-w-0 flex-1 rounded-field bg-bar">
                    {/* What stands above the text, in the island with it, scrolls
                        within a cap on a touch screen, so its keyboard leaves the
                        list room. */}
                    <div class="pointer-coarse:max-h-[30vh] pointer-coarse:overflow-y-auto [&:not(:empty)]:px-3 [&:not(:empty)]:pt-2">
                        {replyTo && (
                            <div class="mb-1 flex cursor-default select-none items-center gap-2 text-xs text-base-content/70">
                                <span class="min-w-0 truncate">
                                    Replying to <span class="font-medium">{name(replyAuthor)}</span>: <Quoted text={replyTo.text} locked={replyTo.locked} />
                                </span>
                                <button type="button" class="btn btn-ghost btn-xs relative touch-room" onClick={onCancelReply} aria-label="Cancel reply">✕</button>
                            </div>
                        )}
                        {files.length > 0 && (
                            <ul class="mb-2 flex flex-wrap gap-2" aria-label="Files to send">
                                {files.map((f) => (
                                    <FileChip key={f.key} denID={denID} f={f} limits={limits} canSpoil={canSpoil} onSpoiler={(on) => onSpoiler(f.key, on)}
                                        onRemove={() => onRemoveFile(f.key)} onCompare={() => onCompare(f.key)} />
                                ))}
                            </ul>
                        )}
                        {poll && (
                            <PollEditor draft={poll} problem={problem} onRemove={() => setPoll(null)} onChange={(d) => {
                                setPoll(d);
                                setProblem('');
                            }} />
                        )}
                        {sharing ? (
                            <div class="mb-2 flex flex-col gap-1 rounded border border-base-300 p-2">
                                <div class="flex items-center justify-between gap-2 text-xs text-base-content/70">
                                    <span>Who else can edit this message? They can also tick its boxes: lines that start with [ ].</span>
                                    <button type="button" class="btn btn-ghost btn-xs relative touch-room" onClick={() => setSharing(false)}>Done</button>
                                </div>
                                <EditorList candidates={candidates} selected={editors} onChange={onEditors} />
                            </div>
                        ) : editors.length > 0 && (
                            <div class="mb-1 flex cursor-default select-none items-center gap-2 text-xs text-base-content/70">
                                <span class="min-w-0 truncate">{joinNames(editors.map((id) => name(candidates.find((c) => c.id === id))))} can edit this too</span>
                                <button type="button" class="btn btn-ghost btn-xs relative touch-room" onClick={() => setSharing(true)}>Change</button>
                            </div>
                        )}
                    </div>
                    {adding && !narrow && (
                        <ul ref={addList} role="menu" aria-label="Add to this message" class={`${MENU} absolute bottom-full left-0 z-20 mb-1 w-56`} data-compose-menu
                            onKeyDown={(e) => menuKeys(e, e.currentTarget, () => {
                                setAdding(false);
                                plus.current?.focus();
                            }, () => setAdding(false))}>
                            {adds.map((a) => (
                                <li key={a.key} role="none">
                                    <button type="button" role="menuitem" class={`pointer-coarse:min-h-11 ${a.on ? 'text-primary' : ''}`} disabled={a.disabled}
                                        data-menu-item={a.key} onClick={a.run}>
                                        <MenuIcon name={a.icon} />
                                        {a.label}
                                    </button>
                                </li>
                            ))}
                        </ul>
                    )}
                    {adding && narrow && (
                        <Sheet label="Add to this message" onClose={() => setAdding(false)}>
                            {adds.map((a) => (
                                <SheetRow key={a.key} item={a.key} disabled={a.disabled} onClick={a.run}>
                                    <MenuIcon name={a.icon} />
                                    <span class={a.on ? 'text-primary' : ''}>{a.label}</span>
                                </SheetRow>
                            ))}
                        </Sheet>
                    )}
                    {completing && (
                        <Completions items={completing.items} index={completing.index} tone={skinTone()} onPick={completeWith}
                            onIndex={(index) => setCompleting((c) => c && { ...c, index })} />
                    )}
                    {picking && (
                        <EmojiPicker emoji={emoji} sheet={narrow} onPick={pickEmoji} onClose={() => setPicking(false)} />
                    )}
                    {/* The text laid out as the box lays it out, wrapped lines
                        and all, out of sight, which the box takes its height
                        from without being measured itself; clipped, so a
                        long text scrolls nothing around it. */}
                    <div aria-hidden="true" class="pointer-events-none invisible absolute inset-x-0 top-0 h-0 overflow-hidden">
                        <div ref={mirror} class={`whitespace-pre-wrap break-words ${BOX_TEXT}`}>{text}{'\u200b'}</div>
                    </div>
                    <textarea
                        ref={box}
                        class={`block min-h-12 w-full resize-none bg-transparent outline-none ${BOX_TEXT}`}
                        rows={1}
                        data-message-box
                        data-unsent={files.length > 0 || !!poll || !!replyTo ? '' : undefined}
                        placeholder={poll ? 'Ask your question' : placeholder}
                        enterkeyhint={touch ? 'enter' : 'send'}
                        value={text}
                        onBlur={() => setCompleting(null)}
                        onClick={(e) => complete(e.currentTarget.value, e.currentTarget.selectionStart)}
                        onKeyUp={(e) => {
                            if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) complete(e.currentTarget.value, e.currentTarget.selectionStart);
                        }}
                        onPaste={(e) => {
                            if (e.clipboardData?.files?.length) {
                                e.preventDefault();
                                onAddFiles(e.clipboardData.files);
                            }
                        }}
                        onInput={(e) => input(e.currentTarget.value, e.currentTarget.selectionStart)}
                        onKeyDown={(e) => {
                            // An open completion takes the arrows, Enter and Tab,
                            // and Escape closes it until the text changes.
                            if (completing && !e.isComposing) {
                                const n = completing.items.length;
                                if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                                    e.preventDefault();
                                    const step = e.key === 'ArrowDown' ? 1 : -1;
                                    setCompleting((c) => c && { ...c, index: (c.index + step + n) % n });
                                    return;
                                }
                                if ((e.key === 'Enter' && !e.shiftKey) || e.key === 'Tab') {
                                    e.preventDefault();
                                    completeWith(completing.items[completing.index]);
                                    return;
                                }
                                if (e.key === 'Escape') {
                                    e.preventDefault();
                                    e.stopPropagation();
                                    dismissed.current = text;
                                    setCompleting(null);
                                    return;
                                }
                            }
                            if (sends(e, touch)) {
                                e.preventDefault();
                                submit();
                            } else if (e.key === 'Escape' && replyTo) {
                                onCancelReply();
                            } else if (e.key === 'ArrowUp' && !text && !e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
                                e.preventDefault();
                                onEditLast();
                            }
                        }}
                    ></textarea>
                    {/* The + and the emoji picker sit inside the box, by its last
                        line, at either end. */}
                    <button ref={plus} type="button" data-compose-menu
                        class={`absolute bottom-3 left-3 flex h-6 w-6 items-center justify-center rounded-full hover:text-base-content touch-room ${adding ? 'text-base-content' : 'text-base-content/50'}`}
                        aria-label="Add to this message" title="Add to this message" aria-haspopup="menu" aria-expanded={adding}
                        onClick={() => setAdding(!adding)}
                        onKeyDown={(e) => {
                            if (e.key !== 'ArrowDown' || adding) return;
                            e.preventDefault();
                            setAdding(true);
                        }}>
                        <PlusIcon size="h-5 w-5" />
                    </button>
                    <button type="button" data-emoji-button
                        class={`absolute bottom-3 right-3 flex h-6 w-6 items-center justify-center rounded-full hover:text-base-content touch-room ${picking ? 'text-base-content' : 'text-base-content/50'}`}
                        aria-label="Emoji" title="Emoji" aria-haspopup="dialog" aria-expanded={picking}
                        onClick={() => {
                            setCompleting(null);
                            setPicking(!picking);
                        }}>
                        <SmileyIcon size="h-5 w-5" />
                    </button>
                </div>
                {/* A touch screen's keyboard has no Shift, so ↵ starts a line
                    and this sends; pressing it leaves the keyboard up. */}
                {touch && something && (
                    <button type="button" class="btn btn-primary btn-square h-12 w-12" aria-label="Send"
                        disabled={length > MAX_TEXT || uploading || failed}
                        onPointerDown={(e) => e.preventDefault()} onMouseDown={(e) => e.preventDefault()} onClick={submit}>
                        <SendIcon />
                    </button>
                )}
            </div>
            {guide && <WritingGuide touch={touch} onClose={() => setGuide(false)} />}
        </div>
    );
}

// SendIcon is a paper plane, flying right.
function SendIcon() {
    return (
        <svg viewBox="0 0 16 16" class="h-5 w-5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" aria-hidden="true">
            <path d="M2 2.5l12 5.5-12 5.5 2-5.5z" />
            <path d="M4 8h5" stroke-linecap="round" />
        </svg>
    );
}

// WritingGuide is what a member looks up while writing: the
// markdown subset, each example rendered as the list shows it, and the
// message box's keys, linking the rest of the page's, or on a touch screen
// how sending goes. The rest of writing a message is the guide's, linked
// at its foot.
function WritingGuide({ touch, onClose }) {
    useEffect(() => {
        const escape = (e) => e.key === 'Escape' && onClose();
        document.addEventListener('keydown', escape);
        return () => document.removeEventListener('keydown', escape);
    }, [onClose]);
    return (
        <Dialog title="Formatting help" onClose={onClose}>
            <div class="flex flex-col gap-4 text-sm">
                <table class="table table-sm" aria-label="Formatting">
                    <tbody>
                        {GUIDE_FORMATS.map(([source, note]) => (
                            <tr key={source}>
                                <td class="whitespace-pre-wrap font-mono text-xs">{source}</td>
                                <td><Markdown text={source} />{note && <p class="text-xs text-base-content/60">{note}</p>}</td>
                            </tr>
                        ))}
                    </tbody>
                </table>
                {touch ? (
                    <p>The button beside the box sends, and ↵ starts a new line.</p>
                ) : (
                    <>
                        <KeyTable label="Keys" rows={COMPOSER_KEYS} />
                        <div>
                            <Button kind="secondary" data-all-shortcuts onClick={() => {
                                onClose();
                                openShortcuts();
                            }}>All keyboard shortcuts</Button>
                        </div>
                    </>
                )}
                <p><DocsLink page="usage/#writing-messages" label="More on writing messages" /></p>
            </div>
        </Dialog>
    );
}

const GUIDE_FORMATS = [
    ['**bold**', ''],
    ['*italic* or _italic_', ''],
    ['~~struck through~~', ''],
    ['||spoiler||', 'Hidden until the reader clicks it.'],
    ['`code`', ''],
    ['```\ncode on\nseveral lines\n```', ''],
    ['> a quote', 'A line that starts with >.'],
];

// SmallProblem is what failed, in a line as small as what it sits in, as a
// file's chip: its words in the text's color, an icon in the error's.
function SmallProblem({ children }) {
    return (
        <p role="alert" class="flex items-start gap-1 text-base-content">
            <span class="mt-0.5 text-error"><StatusIcon kind="error" size="h-3 w-3" /></span>
            <span class="min-w-0">{children}</span>
        </p>
    );
}

// MetadataRemoved marks a file whose metadata came out before it left this
// computer, and says what that can be on hover, focus or a tap.
function MetadataRemoved({ id }) {
    return (
        <Tip id={id} label="Metadata removed" trigger={
            <svg viewBox="0 0 16 16" class="h-3.5 w-3.5 text-success" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"
                stroke-linejoin="round" aria-hidden="true">
                <circle cx="8" cy="8" r="6.5" />
                <path d="M5.2 8.3l1.9 1.9 3.8-4.1" />
            </svg>
        }>
            Metadata was removed from this file. That can include where and when it was made, and the phone or camera that made it.
        </Tip>
    );
}

// spoilable is a file waiting to go that may go as a spoiler: a photo or a
// video.
export function spoilable(f) {
    const type = f.result?.type || f.file?.type || '';
    return type.startsWith('image/') || type.startsWith('video/');
}

// FileChip is a file waiting to go with the message: its preview or icon,
// how far its upload is, the size it will send, whether its metadata came
// out, and whether a photo browsers can't show was turned into one they
// can, which then shows the preview the upload has. A photo or video with
// two versions says which one it goes as, and its size opens the
// comparison. While a video's copy is made, by the local service or
// this browser, it says how far that is, as the upload's socket tells it
// (following), and offers to send the video full size instead when the den
// takes it. A photo or video has Spoiler, where the message
// may carry one, canSpoil, which blurs its preview here as it'll show
// covered.
function FileChip({ denID, f, limits, canSpoil, onSpoiler, onRemove, onCompare }) {
    const done = !!f.result;
    const name = f.result?.name || f.name;
    const versions = f.result?.versions;
    // Once the file is with the local service, it may still be making a
    // smaller copy, or uploading, or switching versions.
    const busy = !done ? f.progress >= 1 : f.switching;
    const following = !done && !f.error ? f.following : null;
    const counting = progressLabel(following);
    const [askedFull, setAskedFull] = useState(false);
    const [fullError, setFullError] = useState('');
    const fullFits = !limits?.file_size || f.size <= limits.file_size;
    function sendFull() {
        setAskedFull(true);
        setFullError('');
        api.post(`/api/dens/${denID}/progress/${f.progressKey}/full`, {}).catch((e) => {
            setAskedFull(false);
            setFullError(e.message);
        });
    }
    return (
        <li class={`flex w-60 max-w-full items-center gap-2 rounded border bg-base-200 p-1.5 ${f.error ? 'border-error' : 'border-base-300'}`}>
            <span class={`shrink-0 overflow-hidden rounded ${f.spoiler ? '[&>*]:blur-sm' : ''}`}>
                {isImageFile(f.file) ? (
                    <Thumb file={f.file} size={40} />
                ) : f.result?.thumb ? (
                    <img src={thumbURL(denID, f.result.id)} alt="" class="h-10 w-10 shrink-0 rounded bg-base-300 object-cover" draggable={false} />
                ) : (
                    <span class="flex h-10 w-10 shrink-0 items-center justify-center rounded bg-base-300 text-xs">FILE</span>
                )}
            </span>
            <div class="min-w-0 flex-1 text-xs">
                <p class="truncate font-medium" title={name}>{name}</p>
                {f.error ? (
                    <SmallProblem>{f.error}</SmallProblem>
                ) : done ? (
                    <>
                        <p class="flex items-center gap-1 text-base-content/60">
                            {versions ? (
                                <button type="button" class="link inline-flex min-h-6 cursor-pointer items-center whitespace-nowrap text-base-content/60" onClick={onCompare}
                                    title={`Compare it with the ${versions.sent === 'smaller' ? 'full size' : 'smaller copy'}`}>
                                    {formatSize(f.result.size)} · {sentLabel(versions)}
                                </button>
                            ) : formatSize(f.result.size)}
                            {f.result.stripped && <MetadataRemoved id={`metadata-${f.key}`} />}
                        </p>
                        {versions?.sent === 'smaller' && !versions.full.fits && (
                            <p class="text-base-content/60">Its full size is over this den's limit</p>
                        )}
                        {f.result.converted && (
                            <p class="text-base-content/60">Sent as {f.result.type === 'image/png' ? 'PNG' : 'JPEG'}, which every browser shows</p>
                        )}
                        {f.switchError && <SmallProblem>{f.switchError}</SmallProblem>}
                        {busy && <progress class="progress progress-primary h-1.5 w-full"></progress>}
                    </>
                ) : busy && counting ? (
                    <>
                        <p class="truncate text-base-content/60">{counting}</p>
                        <progress class="progress progress-primary h-1.5 w-full" value={Math.round(following.done * 100)} max="100"></progress>
                        {following.stage === 'copying' && fullFits && !askedFull && (
                            <button type="button" class="link min-h-6 cursor-pointer text-base-content/60" onClick={sendFull}>
                                Send full size instead
                            </button>
                        )}
                        {fullError && <SmallProblem>{fullError}</SmallProblem>}
                    </>
                ) : busy ? (
                    <progress class="progress progress-primary h-1.5 w-full"></progress>
                ) : (
                    <progress class="progress progress-primary h-1.5 w-full" value={Math.round(f.progress * 100)} max="100"></progress>
                )}
                {canSpoil && !f.error && spoilable(f) && (
                    <button type="button" class={`btn btn-ghost btn-xs mt-0.5 ${f.spoiler ? 'btn-active' : ''}`} aria-pressed={!!f.spoiler}
                        title="Covered until it's clicked" onClick={() => onSpoiler(!f.spoiler)} data-spoiler-toggle>
                        Spoiler
                    </button>
                )}
            </div>
            <button type="button" class="btn btn-ghost btn-xs btn-square relative touch-room" onClick={onRemove} aria-label={`Remove ${f.name}`}>✕</button>
        </li>
    );
}

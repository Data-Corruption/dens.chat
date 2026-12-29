// A den's part of the page, for the frame's panes: its list of channels,
// the channel open, or the pane of the page's call, and the member list.
// A DM, the notes and the member's own collections are a den's too, and
// show in the DMs place, whose list is the frame's: the channel's pane and
// the profile beside it come from here, and the den's list holds none of
// them.

import { useEffect, useRef, useState } from 'preact/hooks';
import { api } from '../core/api.js';
import { HoverRow } from '../appearance/animations.js';
import { Avatar, DenContext } from '../ui/avatar.jsx';
import { EmojiContext, useDenEmoji } from './denemoji.jsx';
import { onConnection, sendTyping, showChannel } from '../core/events.js';
import { openAddDen, openAddDevice, openManage, openSettings } from '../ui/dialogs.js';
import { Actions, Button, ErrorText, Notice, StatusText, Tip, useAction, useNotifications } from '../ui/components.jsx';
import { BellIcon, BookmarkIcon, ChevronIcon as OpenIcon, CogIcon, HashIcon, ICON, LockIcon, MenuIcon, PlusIcon, ShieldIcon, SpeakerIcon, TagIcon } from '../ui/icons.jsx';
import { MenuButton, RowMenu, ownsMenu, rightClick, underOf } from '../ui/menus.jsx';
import { compareIds, unread } from '../core/ids.js';
import { Markdown, Preview, firstLine } from './markdown.jsx';
import { MessagePane, openAt } from './messages.jsx';
import { LinkContext } from './msglinks.jsx';
import { Name } from '../appearance/names.jsx';
import { nav, useNarrow } from '../core/nav.js';
import { levelMenu, levelOf, mutedIn, notifying, setLevel, withdraw } from '../core/notify.js';
import { showsOffline } from '../core/offline.js';
import { ChannelDialog, GroupDialog } from '../manage.jsx';
import { BlockMember, EditProfile, MemberList, ProfileCard, RemoveMember, alsoIn, isStaff, setBlocked } from '../people.jsx';
import { MemberRolesDialog } from '../roles.jsx';
import { roleTipText } from '../core/roles.js';
import { NO_CALLS, canCall } from '../core/platform.js';
import { dmGate, isNotes, isPrivate, notesGate, ownNotes, partnerOf } from '../private/private.js';
import { CodesDialog, VerifiedMark } from '../private/private.jsx';
import { ExpiryBadge } from './disappearing.jsx';
import { NotesIcon } from './notes.jsx';
import { EVENTS } from './denevents.js';
import { EventsPane, EventsRow, showEvent } from './denevents.jsx';
import { COLLECTIONS, channelCollectionsOf, channelCollectionsPath } from './collections.js';
import { CollectionsPane } from './collections.jsx';
import { RelayBar } from '../voice/relay.jsx';
import { createPress, useCoarse } from '../core/touch.js';
import { DockedPlayer } from '../voice/player.jsx';
import { openCall } from '../voice/voice.js';
import { DRAG_CHANNEL, DRAG_GROUP, DRAG_MEMBER, channelDrop, channelMoves, groupDrop, groupMoves, moveTargets } from '../core/drag.js';
import { CallBar, CallMembers, CallNotice, callState, useCall, useCallButton } from '../voice/voice.jsx';
import { CallPane } from '../voice/callpane.jsx';
import { setPaneShown } from '../voice/pane.js';
import { CallLength } from '../voice/calltimer.jsx';
import { inOrder, listed } from './lists.js';
import { copyText } from '../core/clipboard.js';
import { channelLinkTo } from './links.js';
import { onPageKey } from '../core/keys.js';
import { showDen } from '../core/switcher.js';
import { SwitcherButton } from '../ui/switcher.jsx';
import { QuietButton } from '../ui/quiet.jsx';
import { ownRowNote } from '../core/hosting.js';
import { hostOf, isGone } from '../core/tile.js';
import { isBlocked } from './blocked.js';
import { stepInDMs } from './dmsplace.js';
import { dens as denStore, useDen, useDensList } from './denstore.js';
import { draftKey, useDraftMarks } from './drafts.js';
import { threadKey } from './threads.js';
import {
    ConversationSide, DenScope, HeaderDens, candidates, conversationNow, dmsElsewhere, headerLabel, useConversation, usePaneThreads,
} from './conversation.jsx';

export { applyReads } from './denstore.js';

const MEMBERS_OPEN = 'DENS_MEMBERS_OPEN';
// The text channel last open in each den, which the den opens.
const LAST_TEXT = 'DENS_LAST_TEXT:';
// The groups folded in each den's channel list.
const FOLDED = 'DENS_FOLDED:';
// What the den's state dot says of each state that has no error to say
// why.
const STATE_WORDS = { connecting: 'Connecting', offline: 'Offline', revoked: 'Signed out', removed: 'Not a member' };

function stored(key) {
    try {
        return localStorage.getItem(key) || '';
    } catch {
        // Storage can be unavailable; defaults stand in.
        return '';
    }
}

function store(key, value) {
    try {
        localStorage.setItem(key, value);
    } catch {
        // As above.
    }
}

const hasMessages = (c) => c && (c.kind === 'text' || isPrivate(c));

// inDMsOf says whether what a den's address names shows in the DMs place, a
// DM, the notes or the member's own collections, by the den's state v.
const inDMsOf = (id, v) => id === COLLECTIONS || isPrivate(v?.channels.find((c) => c.id === id));

// denLinks is a den's LinkContext value. A link to a message opens it here,
// or in the den it points into, and a link to an event opens it in its
// den's events. A link into a DM goes to the DMs place where its den's
// state says it's one, and otherwise to its address, which the frame
// places once it knows.
function denLinks(denID, view, dens, navigate) {
    return {
        denID, view, dens,
        open: (den, channelID, messageID) => {
            openAt(den, channelID, messageID);
            if (inDMsOf(channelID, denStore().den(den).view)) nav().dm(den, channelID, 'chan');
            else navigate(`/den/${den}/${channelID}`);
        },
        openEvent: (den, eventID) => {
            showEvent(den, eventID);
            navigate(`/den/${den}/${EVENTS}`);
        },
    };
}

// muteIn mutes a den's notifications, or a channel's there, or unmutes
// them; the service's status says so to every page.
function muteIn(den, channel, on) {
    api.post(`/api/dens/${den}/notifications`, { channel, muted: on }).catch(() => {});
}

// denChannel is the text channel a den opens: the one last open in it,
// unless it's gone or out of sight, else the list's first.
export function denChannel(view, lastID) {
    const text = inOrder(view).filter((c) => c.kind === 'text');
    return text.find((c) => c.id === lastID) || text[0] || null;
}

// recentDMs is a den's DMs, the most recently active first: one closed
// since keeps out until it has a new message, unless it's the one open.
// The member's notes keep a place of their own, above them.
export function recentDMs(view, reads, open) {
    return view.channels
        .filter((c) => isPrivate(c) && !isNotes(c) && (!reads.get(c.id)?.closed || c.id === open))
        .sort((a, b) => compareIds(reads.get(b.id)?.last_message_id, reads.get(a.id)?.last_message_id) || compareIds(b.id, a.id));
}

// pick chooses the channel to show: the one the address names, a DM or
// the notes among them, else the text channel last open in this den, else
// its first. An address that names something else of the den's, as its
// events, shows none.
function pick(view, denID, channelID) {
    if (!view || (channelID && !/^[0-9]+$/.test(channelID))) return null;
    const shown = view.channels.find((c) => c.id === channelID);
    if (hasMessages(shown)) return shown;
    return denChannel(view, stored(LAST_TEXT + denID));
}

// readFolded reads the groups folded in a den's channel list, as the
// browser keeps them.
export function readFolded(text) {
    try {
        const ids = JSON.parse(text || '[]');
        return new Set(Array.isArray(ids) ? ids.filter((id) => typeof id === 'string') : []);
    } catch {
        return new Set();
    }
}

// foldedShows is what a folded group still shows of its channels: the one
// that's open, voice channels with a call in them, and those whose draft
// holds something, as drafted says, each with its pencil.
export function foldedShows(channels, open, calls, drafted = () => false) {
    return channels.filter((c) => c.id === open || (c.kind === 'voice' && calls.get(c.id)?.members.length > 0) || drafted(c));
}

// hiddenMarks is what a folded group's row says of the channels it hides:
// whether any is unread, and how many mentions they hold.
export function hiddenMarks(hidden, reads) {
    let mentions = 0;
    let any = false;
    for (const c of hidden) {
        const r = reads.get(c.id);
        if (c.kind !== 'text' || !r) continue;
        mentions += r.mention_count;
        any ||= unread(r);
    }
    return { unread: any, mentions };
}

// waits says whether anything in a den does, for Mark all as read: a
// blocked member's DM doesn't.
export function waits(view, reads = new Map(view.read_states.map((r) => [r.channel_id, r]))) {
    return view.channels.some((c) => hasMessages(c) && unread(reads.get(c.id)) && !(c.kind === 'dm' && isBlocked(view, partnerOf(c, view.me.id))));
}

// useKeyed is state that starts again as key changes, as a component's
// does under a new key.
function useKeyed(key, init) {
    const [held, setHeld] = useState(() => ({ key, value: init() }));
    const cur = held.key === key ? held : { key, value: init() };
    if (cur !== held) setHeld(cur);
    return [cur.value, (v) => setHeld((h) => ({ key: h.key, value: typeof v === 'function' ? v(h.value) : v }))];
}

// useDenPanes is a den's part of the frame's panes: what its list, its
// channel and the members' place hold, and the dialogs over them, for the
// frame to put in the panes it draws; not ready while the store holds no
// state of the den, or with no den, when each pane shows its own spinner.
// It keeps no den's state itself, so the frame calls it for whichever den
// shows, and what it does keep starts again with the den. pane is the pane
// the page's history shows on the phone layout: list, chan or side. list
// is the den's own list, and foot its row of the pane's foot, the member's
// panel; chan and side are what the address names, which
// for a DM, the notes and the member's collections the frame shows beside
// the DMs list.
export function useDenPanes({ denID, channelID, pane, navigate }) {
    // The den's state is the store's, which every den feeds: newDevice is
    // a device that just signed in to this member's account, whose notice
    // the store ends.
    const shared = denStore();
    const { view, error, online, typing, newDevice } = useDen(denID);
    // A dialog is its den's: this one's, or from a conversation another
    // thread's, by den, whose members and IDs are its own.
    const [dialog, setDialog] = useKeyed(denID, () => null);
    // openProfile opens a member's card beside from, what was clicked, or
    // closes it on a second click there.
    const openProfile = (m, from, den = denID) => setDialog((d) => (d?.kind === 'profile' && from && d.from === from && d.member.id === m.id
        && (d.den || denID) === den ? null : { kind: 'profile', member: m, from, den }));
    const narrow = useNarrow();
    // In a wider window the member list starts open where it fits beside
    // the channel, until the member closes it; on the phone layout
    // it's a pane of its own.
    const [membersOpen, setMembersOpen] = useState(() => {
        const kept = stored(MEMBERS_OPEN);
        return kept ? kept === '1' : window.matchMedia?.('(min-width: 768px)').matches ?? false;
    });
    const [visible, setVisible] = useState(document.visibilityState === 'visible');
    const [live, setLive] = useState(true);
    const { call: myCall } = useCall();
    // The call's button floats in the screen's corner, where the
    // phone layout's list keeps clear of it.
    const button = useCallButton() && narrow;
    // What the member muted here, and their channels at All messages,
    // which the bells show while anything notifies.
    const notifications = useNotifications();
    const muted = mutedIn(notifications, denID);
    const bells = notifying(notifications);
    // dens are every den's statuses, which links to messages find theirs
    // among, and this den's says whether this computer holds it.
    const all = useDensList();
    const dens = all?.dens || [];
    useEffect(() => onConnection(setLive), []);

    useEffect(() => {
        // The store asks for a den's state once, as the den joins the
        // list; one whose load failed is asked again as it's shown.
        shared.retry(denID);
        const onVisible = () => setVisible(document.visibilityState === 'visible');
        document.addEventListener('visibilitychange', onVisible);
        return () => {
            document.removeEventListener('visibilitychange', onVisible);
            showChannel(denID, '');
        };
    }, [denID]);

    // The page's call shows its pane at its voice channel's address while
    // it's there; otherwise the address shows the channel last shown.
    const callChannel = view && myCall?.den === denID && myCall.channel === channelID
        ? view.channels.find((c) => c.id === channelID && c.kind === 'voice') : null;
    const channel = callChannel ? null : pick(view, denID, channelID);
    // The players show nothing while the pane's stage holds the shares.
    useEffect(() => setPaneShown(!!callChannel), [!!callChannel]);
    useEffect(() => () => setPaneShown(false), []);
    // The den's events show in the channel's place, from its list, while
    // the den has them, and the member's own collections from the DMs
    // list.
    const eventsOpen = channelID === EVENTS && !!view?.event_limits;
    const collectionsOpen = channelID === COLLECTIONS && !!view?.has_collections;
    const channelColID = view?.has_collections ? channelCollectionsOf(channelID) : '';
    const channelCol = channelColID ? view.channels.find((c) => c.id === channelColID && c.kind === 'text') : null;
    const anyCollections = collectionsOpen || !!channelCol;
    // The den sends typing only where this member is looking, and the
    // service notifies them of nothing there; this page takes back
    // its own notification of what it shows, which the service may have
    // lost track of, as when the page's stream reconnected. A DM or the
    // notes are looked at in every den of their conversation, whose threads
    // change as dens land and as people says: the store is watched here,
    // since another den's change draws nothing of this again, and the
    // service is told only from here, so no order of effects undoes it.
    const shown = visible && channel ? channel.id : '';
    const privateShown = isPrivate(channel);
    useEffect(() => {
        if (!shown || !privateShown) {
            showChannel(denID, shown);
            if (shown) withdraw([`${denID}/${shown}`]);
            return undefined;
        }
        const held = new Map();
        let near = new Set();
        const sync = () => {
            const own = shared.den(denID).view;
            near = new Set(candidates(shared.list(), denID, own?.channels.find((c) => c.id === shown), own?.me?.id));
            const now = new Map(conversationNow(shared, denID, shown).map((t) => [t.denID, t.channel.id]));
            for (const den of [...held.keys()]) {
                if (now.has(den)) continue;
                showChannel(den, '');
                held.delete(den);
            }
            const fresh = [];
            for (const [den, id] of now) {
                showChannel(den, id);
                if (held.get(den) !== id) fresh.push(`${den}/${id}`);
                held.set(den, id);
            }
            if (fresh.length) withdraw(fresh);
        };
        sync();
        const stop = shared.watch((id) => (!id || near.has(id)) && sync());
        return () => {
            stop();
            // This den's is let go of above, as its ID changes or the page
            // goes.
            for (const den of held.keys()) if (den !== denID) showChannel(den, '');
        };
    }, [denID, shown, privateShown]);
    // shownID is what the channel's place shows, for the page's history:
    // a channel's ID, the call's voice channel's, EVENTS, collections, or
    // '' for none; and until the den's state is in, what the address
    // names, so a swipe then keeps it.
    let shownID = channelID;
    if (view) {
        shownID = channel ? channel.id : callChannel ? callChannel.id : eventsOpen ? EVENTS
            : collectionsOpen ? COLLECTIONS : channelCol ? channelCollectionsPath(channelCol.id) : '';
    }
    // The member's notes, which have nobody else to show beside
    // them.
    const notes = isNotes(channel);
    // The members' place: the member list, or beside a DM the other
    // member's profile; with the notes, the events, collections or the
    // call's pane, there's none.
    const hasSide = !notes && !eventsOpen && !anyCollections && !callChannel;
    // at is the pane on screen on the phone layout, '' in a wider window.
    const at = !narrow ? '' : pane === 'side' && hasSide ? 'side' : pane === 'list' || (!pane && !channelID) ? 'list' : 'chan';
    // A DM, the notes and the member's collections show in the DMs place,
    // whose list is the history's root; a den's own list is beneath
    // anything else of the den's. v is the den's state, this one's unless
    // given.
    const inDMs = (id, v = view) => inDMsOf(id, v);
    const go = (id, next, call) => (inDMs(id) ? nav().dm(denID, id, next) : nav().den(denID, id, next, call));
    const toPane = (next) => denID && go(shownID, next, !!callChannel);
    // The den's emoji, for every text the den's page shows.
    const emoji = useDenEmoji(denID, view?.emoji, view?.emoji_limits);
    // The switcher lists this den's channels from its view.
    useEffect(() => showDen(denID, view), [denID, view]);
    useEffect(() => () => showDen('', null), []);
    // Alt+↑, Alt+↓ and Esc act on what the page shows, which keyed holds
    // while the den's state is in: with no den, or one still on its way,
    // they do nothing, rather than act on the den shown before. The DMs
    // list has no row to step from then either: it lists a den's DMs
    // once its state is in.
    const keyed = useRef(null);
    keyed.current = null;
    useEffect(() => {
        const stops = [
            onPageKey('previous', () => keyed.current?.step(-1)),
            onPageKey('next', () => keyed.current?.step(1)),
            onPageKey('escape', () => keyed.current?.readHere()),
        ];
        return () => stops.forEach((stop) => stop());
    }, []);

    // Each den's links, this one's and those of a conversation's other
    // threads, the same value while its state and the dens are, as a
    // thread's must be for the pane to tell what changed.
    const navigated = useRef(navigate);
    navigated.current = navigate;
    const madeLinks = useRef(new Map());
    const linksOf = (den, v) => {
        const held = madeLinks.current.get(den);
        if (held && held.view === v && held.dens === dens) return held.value;
        const value = denLinks(den, v, dens, (to) => navigated.current(to));
        madeLinks.current.set(den, { view: v, dens, value });
        return value;
    };
    const links = linksOf(denID, view);
    // The same three around the panes whether the den is in or not, so
    // the frame's panes stay as its state lands.
    const wrap = (children) => (
        <DenContext.Provider value={denID}>
            <EmojiContext.Provider value={emoji}>
                <LinkContext.Provider value={links}>{children}</LinkContext.Provider>
            </EmojiContext.Provider>
        </DenContext.Provider>
    );
    // Until its state is in, a den is taken to have something beside its
    // channel.
    if (!view) return { ready: false, error, at, toPane, wrap, side: !!at || membersOpen };

    if (channel?.kind === 'text') store(LAST_TEXT + denID, channel.id);
    const members = new Map(view.members.map((m) => [m.id, m]));
    const reads = new Map(view.read_states.map((r) => [r.channel_id, r]));
    const staff = isStaff(view.role);
    const partner = (c) => members.get(c.members.find((id) => id !== view.me.id));
    const dm = channel?.kind === 'dm' ? partner(channel) : null;
    const gone = isGone(view);
    let closed = '';
    if (gone) closed = view.error || 'This den no longer accepts this device.';
    else if (dm?.left_at) closed = `${dm.display_name} is no longer in this den.`;
    const typers = channel
        ? [...(typing.get(channel.id)?.keys() || [])].filter((id) => id !== view.me.id && !isBlocked(view, id)).map((id) => members.get(id)).filter(Boolean)
        : [];
    const waiting = waits(view, reads);
    // What the channel's pane leads back to on the phone layout, and what
    // waits there: the den's other channels. A DM's or the notes' pane
    // counts the DMs list's itself (dmsElsewhere), from the dens of its
    // conversation, which this doesn't follow.
    const fromDMs = inDMs(shownID);
    const elsewhere = { mentions: 0, unread: false };
    if (!fromDMs) {
        for (const c of view.channels) {
            const r = reads.get(c.id);
            if (c.kind !== 'text' || c.id === channel?.id || !r) continue;
            elsewhere.mentions += r.mention_count;
            elsewhere.unread ||= unread(r);
        }
    }
    const listName = fromDMs ? 'Direct messages' : 'Channels';

    function openChannel(id) {
        go(id, 'chan');
    }

    // step opens the channel before or after the one shown, in the den's
    // list, passing voice channels; the den's events and a call's pane
    // step from the top or the end. A DM and the notes step through the
    // DMs place's list, every den's: the store is read as the key goes
    // down, since another den's change draws nothing here again.
    function step(by) {
        if (fromDMs) {
            const every = shared.list()?.dens || [];
            const states = new Map(every.map((d) => [d.den_id, shared.den(d.den_id)]));
            const to = stepInDMs(every, states, { den: denID, id: shownID }, by, shared.list()?.people);
            if (to) nav().dm(to.den, to.id, 'chan');
            return;
        }
        const rows = inOrder(view);
        let at = rows.findIndex((c) => c.id === (channel?.id || callChannel?.id));
        if (at < 0) at = by > 0 ? -1 : rows.length;
        for (let i = at + by; i >= 0 && i < rows.length; i += by) {
            if (hasMessages(rows[i])) return openChannel(rows[i].id);
        }
    }

    // readHere marks the channel shown read and goes to its newest message:
    // a DM or the notes every thread of their conversation, each to its own
    // den, read from the store as the key goes down.
    function readHere() {
        // A blocked member's DM stays unread, as nothing of it shows.
        if (!channel || (dm && isBlocked(view, dm.id))) return;
        const threads = isPrivate(channel) ? conversationNow(shared, denID, channel.id) : [{ denID, channel, read: reads.get(channel.id) }];
        for (const t of threads) {
            if (unread(t.read)) markRead(t.denID, t.channel, t.read).catch(() => {});
        }
        openAt(denID, channel.id, '');
    }
    keyed.current = { step, readHere };

    function toggleMembers() {
        if (narrow) return toPane(at === 'side' ? 'chan' : 'side');
        store(MEMBERS_OPEN, membersOpen ? '0' : '1');
        setMembersOpen(!membersOpen);
    }

    // openSide opens the profile's place, where each den of a conversation
    // has its own Compare codes; it never closes it, and the notes have none.
    function openSide() {
        if (!hasSide) return undefined;
        if (narrow) return toPane('side');
        if (!membersOpen) toggleMembers();
        return undefined;
    }

    // message opens the DM with a member of a den, which the den makes the
    // first time. The state this render holds is from before it, so the DM
    // goes to the DMs place by what it is, not by looking it up.
    async function message(den, member) {
        const opened = await api.post(`/api/dens/${den}/dms`, { member_id: member.id });
        await shared.reload(den);
        setDialog(null);
        nav().dm(den, opened.id, 'chan');
    }

    // openNotes opens the member's notes in a den, which the den makes the
    // first time; their address shows every den's notes as one.
    async function openNotes(den) {
        let mine = ownNotes(shared.den(den).view);
        if (!mine) {
            mine = await api.post(`/api/dens/${den}/notes`);
            await shared.reload(den);
        }
        setDialog(null);
        nav().dm(den, mine.id, 'chan');
    }

    // forget takes the den off this device; the list comes over plain
    // HTTP too, since a browser can hold the stream back.
    async function forget() {
        await api.del(`/api/dens/${denID}`);
        shared.refresh();
        navigate('/');
    }

    const mute = (channel, on) => muteIn(denID, channel, on);

    // On the phone layout the call shows across the top of the channel's
    // pane, under its header, with the shares the member watches docked
    // under it; a wider window has them beside the channel. The call's
    // pane is the call, and its stage holds the shares. Why a call ended,
    // or didn't start, shows here too, as a join's click opens its pane.
    const callTop = narrow && (
        <>
            <CallNotice denID={denID} />
            {!callChannel && <CallBar denID={denID} />}
            <RelayBar look="bar" />
            {!callChannel && <DockedPlayer />}
        </>
    );
    // The den this computer holds says so in its list while hosting is
    // off, where its owner would look for why nobody reaches it.
    const own = dens.find((d) => d.den_id === denID);
    const note = own && all?.hosting ? ownRowNote(own, all.hosting) : null;

    const list = (
        <>
                        <div class="shrink-0 border-b border-base-300 p-3" data-list-head>
                            <div class="flex items-center gap-2">
                                {/* The den's name opens its menu, as a server's name
                                    does elsewhere: Mark all as read, Manage, Add
                                    device, and for staff a new channel or group, which
                                    touch screens and keyboards reach here, having no
                                    right click. */}
                                <MenuButton key={`menu:${denID}`} label={`${view.name}'s menu`} title={view.name} align="left" box="min-w-0 flex-1" items={denMenu({
                                    staff: staff && !gone, readAll: !!view.read_all && !gone, unread: waiting, device: !gone,
                                }).map((i) => ({ ...i, run: {
                                    read: () => api.post(`/api/dens/${denID}/read`).catch(() => {}),
                                    manage: () => openManage(denID),
                                    device: () => openAddDevice(denID),
                                    channel: () => setDialog({ kind: 'channel' }),
                                    group: () => setDialog({ kind: 'group' }),
                                }[i.key] }))} button={{
                                    class: '-my-1 flex min-h-8 w-full min-w-0 cursor-pointer items-center gap-1 rounded px-1 text-left font-semibold hover:bg-base-300/60',
                                    title: 'Den menu', 'data-den-menu': true,
                                    children: <><span class="truncate">{view.name}</span><OpenIcon down size="h-4 w-4" /></>,
                                }} />
                                {staff && !gone && (
                                    <MenuButton key={`add:${denID}`} label="New channel or group" title="New channel or group"
                                        items={NEW_IN_DEN.map((i) => ({ ...i, run: () => setDialog({ kind: i.key }) }))}
                                        button={{ class: 'btn btn-ghost btn-sm btn-square relative -my-1 touch-room', title: 'New channel or group', 'data-tab-add': 'den', children: <PlusIcon /> }} />
                                )}
                                <SwitcherButton class="-my-1" />
                                {bells && (
                                    <button type="button" class="btn btn-ghost btn-xs btn-square relative -my-1 touch-room" aria-pressed={muted.den}
                                        aria-label={muted.den ? `Unmute ${view.name}` : `Mute ${view.name}`}
                                        title={muted.den ? "Unmute the den's notifications" : "Mute the den's notifications"}
                                        onClick={() => mute('', !muted.den)}>
                                        <BellIcon off={muted.den} />
                                    </button>
                                )}
                                {!(live && view.state === 'connected') && (
                                    <Tip id={`state-${denID}`} label="The den's connection" trigger={<span class="badge badge-xs badge-warning"></span>}>
                                        {live ? note?.label || view.error || STATE_WORDS[view.state] || view.state : 'Not in touch with Dens on this device.'}
                                    </Tip>
                                )}
                            </div>
                            {note ? (
                                <p class="mt-1 text-sm text-base-content/70" data-hosting-note>
                                    {note.text}{' '}
                                    <button type="button" class="link link-primary" onClick={() => openSettings('system')}>{note.action}</button>
                                </p>
                            ) : live && view.state !== 'connected' && <StatusText kind="warning" class="mt-1">{view.error || 'Reconnecting…'}</StatusText>}
                        </div>
                        <div class="flex min-h-0 flex-1 flex-col overflow-y-auto" data-list-scroll>
                            <ChannelList key={denID} denID={denID} view={view} reads={reads} members={members} open={channel?.id} alone={at === 'list'}
                                staff={staff} gone={gone}
                                muted={muted} bells={bells} onOpen={openChannel} onDialog={setDialog}
                                events={view.event_limits ? { open: eventsOpen, onOpen: () => openChannel(EVENTS) } : null} />
                            {/* Room for the call's button over the list's end, so
                                the last row clears it. */}
                            {button && <div class="h-11 shrink-0" aria-hidden="true"></div>}
                        </div>
        </>
    );
    const foot = <UserPanel me={view.me} online={live && view.state === 'connected'} onEdit={() => setDialog({ kind: 'edit' })} />;
    const chan = (
        <>
                        {gone && (
                            <Notice kind="warning" class="m-2">
                                <span>{closed}</span>
                                <Actions>
                                    {view.state === 'revoked' && (
                                        <Button kind="primary" onClick={() => openAddDen({ den: view.url, username: own?.username || view.me.username, name: view.name })}>
                                            Sign in again
                                        </Button>
                                    )}
                                    <Button kind="danger" onClick={forget}>Remove from this device</Button>
                                </Actions>
                            </Notice>
                        )}
                        {newDevice && !gone && (
                            <Notice kind="info" class="m-2">
                                <span>
                                    A new device signed in to your account here: <span class="font-medium">{newDevice.label}</span>. If it wasn't
                                    you, change your den password, which signs out every other device.
                                </span>
                                <Actions>
                                    <Button onClick={() => openSettings('password', denID)}>Change password</Button>
                                    <Button kind="quiet" onClick={() => shared.dismissDevice(denID)}>Dismiss</Button>
                                </Actions>
                            </Notice>
                        )}
                        {callChannel ? (
                            <>
                                {narrow && <RelayBar look="bar" />}
                                <CallPane key={denID} denID={denID} view={view} members={members} channel={callChannel} staffMuted={staffMuted(view, myCall)}
                                    lead={<ChannelsButton label={listName} elsewhere={elsewhere} onChannels={() => toPane('list')} />} onProfile={openProfile}
                                    onBlock={(m) => setDialog({ kind: 'block', member: m })}
                                    moving={staff && !gone && view.move_members ? { targets: (member) => moveTargets(view, member, callChannel.id) } : null} />
                            </>
                        ) : isPrivate(channel) ? (
                            <ConversationChan denID={denID} channelID={channel.id} live={live} top={callTop} bells={bells} notifications={notifications}
                                listName={listName} membersOpen={!at && membersOpen} linksOf={linksOf}
                                onProfile={(den, m, from) => openProfile(m, from, den)} onCompare={(den, m) => setDialog({ kind: 'codes', den, member: m })}
                                onSide={openSide} onMembers={toggleMembers} onChannels={() => toPane('list')} />
                        ) : channel ? (
                            <>
                                <ChannelHeader key={`${denID}:${channel.id}`} channel={channel} dm={dm} me={view.me} roles={view.roles} listName={listName} elsewhere={elsewhere}
                                    verified={!!(dm && view.identities?.[dm.id]?.verified)} onCompare={() => dm && setDialog({ kind: 'codes', member: dm })}
                                    online={dm && online.has(dm.id)} membersOpen={!at && membersOpen}
                                    muted={bells ? muted.channels.has(channel.id) : null} onMute={(on) => mute(channel.id, on)}
                                    level={bells ? levelOf(notifications, denID, channel.id) : null}
                                    onLevel={(level) => setLevel(denID, channel.id, level).catch(() => {})}
                                    onCollections={view.has_collections && channel.kind === 'text' ? () => openChannel(channelCollectionsPath(channel.id)) : null}
                                    onChannels={() => toPane('list')} onMembers={toggleMembers}
                                    onProfile={openProfile} />
                                {callTop}
                                <MessagePane
                                    key={`${denID}:${channel.id}`}
                                    denID={denID}
                                    denURL={view.url}
                                    channel={channel}
                                    me={view.me}
                                    members={members}
                                    readPosition={reads.get(channel.id)?.message_id}
                                    lastMessage={reads.get(channel.id)?.last_message_id}
                                    role={view.role}
                                    dm={dm}
                                    keys={isPrivate(channel) ? (view.dm_keys || []).filter((k) => k.channel_id === channel.id) : undefined}
                                    gate={channel.kind === 'dm' ? dmGate(view, channel) : notes ? notesGate(view) : ''}
                                    changes={channel.kind === 'dm' ? view.identities?.[partnerOf(channel, view.me.id)]?.changes : undefined}
                                    onCompare={(m) => setDialog({ kind: 'codes', member: m })}
                                    typing={typers}
                                    blocked={view.blocked}
                                    closed={closed}
                                    limits={view.limits}
                                    retention={view.retention}
                                    offline={showsOffline(live, view.state)}
                                    spoilers={!!view.spoilers}
                                    hasCollections={!!view.has_collections}
                                    collections={view.collections || []}
                                    channels={inOrder(view).filter((c) => c.kind === 'text')}
                                    onProfile={openProfile}
                                    onTyping={notes ? () => {} : () => sendTyping(denID, channel.id)}
                                />
                            </>
                        ) : eventsOpen ? (
                            <>
                                {callTop}
                                <EventsPane key={denID} denID={denID} view={view} members={members} onList={() => toPane('list')}
                                    onProfile={openProfile} />
                            </>
                        ) : anyCollections ? (
                            <>
                                {callTop}
                                <CollectionsPane key={denID} denID={denID} view={view} channel={channelCol} members={members}
                                    onList={() => toPane('list')}
                                    onBack={channelCol ? () => openChannel(channelCol.id) : null}
                                    onProfile={openProfile}
                                    onJump={(chID, msgID) => {
                                        openAt(denID, chID, msgID);
                                        openChannel(chID);
                                    }} />
                            </>
                        ) : (
                            <>
                                {callTop}
                                {/* A den with no text channel says so; an address that
                                    names nothing the den has shows the way back alone. */}
                                <div class="flex flex-col items-start gap-2 p-6 text-base-content/70">
                                    <button type="button" class="btn btn-ghost btn-sm md:hidden" onClick={() => toPane('list')}>Channels</button>
                                    {!denChannel(view, '') && <p>{staff ? 'This den has no text channels yet. Create one to start talking.' : 'This den has no text channels yet.'}</p>}
                                </div>
                            </>
                        )}
        </>
    );
    // Beside a DM, the member list's place shows the other member's
    // profile, and with a conversation of several dens each den's part.
    const side = hasSide && (at || membersOpen) && (
        <>
                            <div class="flex items-center justify-between border-b border-base-300 p-3">
                                <span class="font-semibold">{channel?.kind === 'dm' ? 'Profile' : 'Members'}</span>
                                <button type="button" class="btn btn-ghost btn-sm md:hidden" onClick={() => toPane('chan')}
                                    aria-label={channel?.kind === 'dm' ? 'Close the profile' : 'Close the member list'}>✕</button>
                            </div>
                            {channel?.kind === 'dm' ? (
                                <ConversationSide denID={denID} channelID={channel.id} live={live} onCompare={(den, m) => setDialog({ kind: 'codes', den, member: m })} />
                            ) : (
                                <MemberList key={denID} denID={denID} members={view.members.filter((m) => !isBlocked(view, m.id))} online={online} onProfile={openProfile}
                                    card={{
                                        me: view.me,
                                        role: gone ? 'member' : view.role,
                                        identities: view.keeps_identities ? view.identities || {} : null,
                                        hasRoles: !!view.has_roles && !gone,
                                        onMessage: (m) => message(denID, m),
                                        onNotes: view.has_notes && !gone ? () => openNotes(denID) : null,
                                        onCompare: (m) => setDialog({ kind: 'codes', member: m }),
                                        onRoles: (m) => setDialog({ kind: 'roles', member: m }),
                                        onEdit: () => setDialog({ kind: 'edit' }),
                                        onBlock: (m) => setDialog({ kind: 'block', member: m }),
                                        onRemove: (m) => setDialog({ kind: 'remove', member: m }),
                                    }} />
                            )}
        </>
    );
    // dialogs draws the dialog open in den's terms, v its state and present
    // who is online there: everything a card opens goes to its den.
    const dialogs = (den, v, present) => {
        const ms = new Map(v.members.map((m) => [m.id, m]));
        const out = isGone(v);
        const member = dialog.member && (ms.get(dialog.member.id) || dialog.member);
        const open = (d) => setDialog({ ...d, den });
        const close = () => setDialog(null);
        // A card opened from a conversation of several dens names the den
        // its check is of, since no check crosses a link. The conversation
        // is read from the store, as this follows one den alone.
        const where = dialog.kind === 'profile' && isPrivate(channel) && conversationNow(shared, denID, channel.id).length > 1 ? `in ${v.name}` : undefined;
        // Every den's state, read from the store as the card draws, says
        // which of the member's other dens they've left.
        const states = dialog.kind === 'profile' ? new Map(dens.map((d) => [d.den_id, shared.den(d.den_id)])) : null;
        return (
            <>
                {dialog.kind === 'channel' && <ChannelDialog denID={den} view={v} channel={dialog.channel} group={dialog.group} onClose={close} />}
                {dialog.kind === 'group' && <GroupDialog denID={den} view={v} group={dialog.group} onClose={close} />}
                {dialog.kind === 'profile' && (
                    <ProfileCard
                        key={`${den}:${dialog.member.id}`}
                        denID={den}
                        member={member}
                        from={dialog.from}
                        me={v.me}
                        role={out ? 'member' : v.role}
                        online={present.has(dialog.member.id)}
                        roles={v.roles}
                        hasRoles={!!v.has_roles && !out}
                        densList={all}
                        states={states}
                        onClose={close}
                        onMessage={(m) => message(den, m)}
                        onNotes={v.has_notes && !out ? () => openNotes(den) : null}
                        kept={v.keeps_identities ? v.identities?.[dialog.member.id] || {} : null}
                        where={where}
                        onCompare={(m) => open({ kind: 'codes', member: m })}
                        onRoles={(m) => open({ kind: 'roles', member: m })}
                        onEdit={() => open({ kind: 'edit' })}
                        blocked={isBlocked(v, dialog.member.id)}
                        onBlock={(m) => open({ kind: 'block', member: m })}
                        onRemove={(m) => open({ kind: 'remove', member: m })}
                    />
                )}
                {dialog.kind === 'roles' && <MemberRolesDialog denID={den} member={member} roles={v.roles || []} onClose={close} />}
                {dialog.kind === 'codes' && <CodesDialog denID={den} member={member} onClose={close} />}
                {dialog.kind === 'edit' && <EditProfile denID={den} me={ms.get(v.me.id) || v.me} limits={v.limits} nameStyles={!!v.name_styles} statuses={!!v.statuses}
                    onClose={close} />}
                {dialog.kind === 'block' && <BlockMember denID={den} member={member} linked={alsoIn(all, den, member.id)} onClose={close} />}
                {dialog.kind === 'remove' && <RemoveMember denID={den} member={dialog.member} onClose={close} />}
            </>
        );
    };
    // Another den's dialog draws in that den's own terms and state, which
    // this doesn't follow.
    const dialogDen = dialog?.den || denID;
    const over = dialog && (dialogDen === denID ? dialogs(denID, view, online) : (
        <DenScope key={dialogDen} den={dialogDen} links={linksOf}>{(v, present) => dialogs(dialogDen, v, present)}</DenScope>
    ));
    return { ready: true, error: '', at, toPane, wrap, list, foot, chan, side: side || false, over };
}

// ConversationChan is a DM's or the notes' pane: the conversation the
// address's thread is part of, under its header, drawn again for the
// changes of the dens of its threads, which the frame doesn't follow. The
// handlers take the den a thread is of, whose IDs are its own:
// onProfile(den, member, from) and onCompare(den, member); onSide opens the
// profile's place. top is what shows between the header and the messages.
function ConversationChan({ denID, channelID, live, top, bells, notifications, listName, membersOpen, linksOf, onProfile, onCompare, onSide, onMembers, onChannels }) {
    const { list, states, threads } = useConversation(denID, channelID);
    const shown = usePaneThreads(threads, states, live, linksOf);
    // A row, the switcher, a link or a notification can move the address
    // to another thread of the conversation shown; the pane stays, so what
    // its box holds and a jump it took stay too. An address that wasn't a
    // thread here as it last drew mounts a new pane.
    const mountedAs = useRef(null);
    const address = threadKey(denID, channelID);
    if (!mountedAs.current?.keys.has(address)) mountedAs.current = { n: (mountedAs.current?.n || 0) + 1, keys: null };
    mountedAs.current.keys = new Set(threads.map((t) => t.key));
    const paneKey = `conversation-${mountedAs.current.n}`;
    const here = shown.find((t) => t.den === denID);
    if (!here) return null;
    const merged = shown.length > 1;
    const blocked = here.dm && isBlocked(threads.find((t) => t.denID === denID)?.view, here.dm.id);
    // With more than one den joined, the header names the dens the
    // conversation goes through, each with its host.
    const dens = merged || (list?.dens.length || 0) > 1 ? shown.map((t) => ({ id: t.den, name: t.name, host: t.host })) : null;
    const typeIn = (den) => {
        const t = shown.find((x) => x.den === den);
        if (t?.channel.kind === 'dm') sendTyping(den, t.channel.id);
    };
    return (
        <>
            <ChannelHeader key={paneKey} channel={here.channel} dm={here.dm} me={here.me} listName={listName}
                elsewhere={dmsElsewhere(list?.dens || [], threads)} dens={dens}
                verified={shown.every((t) => t.verified)} where={merged ? 'in each den' : ''} badge={!merged}
                onCompare={merged ? onSide : () => here.dm && onCompare(denID, here.dm)}
                online={here.dm && !!states.get(denID)?.online?.has(here.dm.id)} membersOpen={membersOpen}
                muted={bells ? shown.every((t) => mutedIn(notifications, t.den).channels.has(t.channel.id)) : null}
                onMute={(on) => shown.forEach((t) => muteIn(t.den, t.channel.id, on))}
                level={null} onChannels={onChannels} onMembers={onMembers} onProfile={(m, from) => onProfile(denID, m, from)} />
            {top}
            {blocked ? <BlockedDM key={`blocked-${address}`} denID={denID} member={here.dm} /> : <MessagePane
                key={paneKey}
                kind={here.channel.kind === 'notes' ? 'notes' : 'dm'}
                threads={shown}
                at={denID}
                onProfile={onProfile}
                onCompare={onCompare}
                onTyping={typeIn}
                onSide={onSide}
            />}
        </>
    );
}

// BlockedDM stands in a DM's place while its other member is blocked, with
// the way back to what it holds.
function BlockedDM({ denID, member }) {
    const act = useAction();
    return (
        <div class="flex min-h-0 flex-1 flex-col items-start gap-3 p-6 text-sm" data-dm-blocked>
            <p>You blocked @{member.username}. Unblock them to see this DM, with what they sent meanwhile.</p>
            <ErrorText message={act.error} />
            <Button kind="primary" busy={act.busy} data-unblock={member.id} onClick={() => act.run(() => setBlocked(denID, member.id, false))}>Unblock</Button>
        </div>
    );
}

/** denMenu lists what the den's name opens: Mark all as read, where the
    den does it, disabled with nothing unread; Manage; Add a device, where
    device says the den still takes this one; and for staff a new channel
    or group */
export function denMenu({ staff = false, readAll = false, unread: waiting = false, device = false } = {}) {
    return [
        ...(readAll ? [{ key: 'read', label: 'Mark all as read', icon: 'read', disabled: !waiting }] : []),
        { key: 'manage', label: 'Manage', icon: 'settings' },
        ...(device ? [{ key: 'device', label: 'Add a device', icon: 'device' }] : []),
        ...(staff ? NEW_IN_DEN : []),
    ];
}

// NEW_IN_DEN is what makes a channel or a group: the + in the list's
// header and the den's name, a right click on the list's empty space, and
// in a group's menu a new channel in it.
export const NEW_IN_DEN = [
    { key: 'channel', label: 'New channel', icon: 'channel' },
    { key: 'group', label: 'New group', icon: 'group' },
];

/** channelMenu lists what a channel's menu holds: for a text channel
    Mark as read, where read says the member may, disabled with nothing
    unread, and Notifications, whose levels open beside it, level checked;
    and Copy link; then for staff its settings, and Move up and Move down,
    the drag's for touch screens and keyboards, each disabled at its end */
export function channelMenu(view, channel, { staff = false, read = true, unread: waiting = false, level = 'mentions' } = {}) {
    const text = channel.kind === 'text';
    const out = [
        ...(text && read ? [
            { key: 'read', label: 'Mark as read', icon: 'read', disabled: !waiting },
            { key: 'notifications', label: 'Notifications', icon: 'bell', items: levelMenu(level) },
        ] : []),
        ...(text ? [{ key: 'link', label: 'Copy link', icon: 'link' }] : []),
    ];
    if (!staff) return out;
    const moves = channelMoves(view, channel.id);
    return [
        ...out,
        { key: 'edit', label: 'Edit channel', icon: 'edit' },
        { key: 'up', label: 'Move up', icon: 'up', disabled: !moves.up, body: moves.up },
        { key: 'down', label: 'Move down', icon: 'down', disabled: !moves.down, body: moves.down },
    ];
}

/** dmMenu lists what a DM's menu holds: Mark as read,
    disabled with nothing unread, and Copy link, which only its members
    can open; with person, Link with another account; and with separate,
    the ID of the den whose account a row of two threads takes out,
    Separate, which names no den: a den chooses its name, and with two
    accounts either one out leaves both alone */
export function dmMenu({ read = true, unread: waiting = false, person = false, separate = '' } = {}) {
    return [
        ...(read ? [{ key: 'read', label: 'Mark as read', icon: 'read', disabled: !waiting }] : []),
        { key: 'link', label: 'Copy link', icon: 'link' },
        ...(person ? [{ key: 'person', label: 'Link with another account', icon: 'people' }] : []),
        ...(separate ? [{ key: `separate:${separate}`, label: 'Separate', icon: 'separate', den: separate }] : []),
    ];
}

// markRead marks a channel read to its newest message, as its read state
// r names it: the den changes nothing for it.
export function markRead(denID, c, r) {
    if (!r?.last_message_id) return Promise.resolve();
    return api.put(`/api/dens/${denID}/channels/${c.id}/read`, { message_id: r.last_message_id });
}

// useRowMenu gives a list's rows their menus. Each opens from a ⋯ beside
// its row, which shows on hover or focus, and stays while its menu is
// open; it shows once its row has the focus, since Tab passes over what's
// hidden. With a mouse a right click opens it at the pointer. A touch
// screen has no ⋯ there: a long press on the row opens its menu, as one on
// a message opens its actions. menu is the menu open: its row's key,
// where it opened, and what takes the focus back.
export function useRowMenu() {
    const touch = useCoarse();
    const [menu, setMenu] = useState(null);
    const pressed = useRef(null);
    const press = useRef(null);
    press.current ||= createPress({ onLong: (e) => pressed.current && setMenu({ key: pressed.current, at: { x: e.clientX, y: e.clientY } }) });
    // The click a long press may be followed by goes nowhere: not to the
    // row, nor to the menu it opened under the finger, which isn't the
    // row's, and whose backdrop would take it for a tap outside.
    useEffect(() => {
        const swallow = (e) => {
            if (!press.current.click()) return;
            e.preventDefault();
            e.stopPropagation();
        };
        document.addEventListener('click', swallow, true);
        return () => {
            document.removeEventListener('click', swallow, true);
            press.current.cancel();
        };
    }, []);
    // presses has a row's long press open its menu, key, in place of the
    // browser's own selection and menu, and a mouse's right click open it
    // at the pointer.
    const presses = (key) => (touch ? {
        onPointerDown: (e) => {
            pressed.current = key;
            press.current.down(e);
        },
        onPointerMove: (e) => press.current.move(e),
        onPointerUp: () => press.current.up(),
        onPointerCancel: () => press.current.cancel(),
        onContextMenu: (e) => e.preventDefault(),
    } : {
        onContextMenu: (e) => {
            const row = e.currentTarget;
            if (!ownsMenu(e.target, getSelection(), row)) return;
            e.preventDefault();
            setMenu({ key, at: rightClick(e, row) || underOf(row), back: row.querySelector('button') });
        },
    });
    // dots is the ⋯ that opens a row's menu, key, under it.
    const dots = (key, label, title, extra = '') => (
        <button type="button" class={`${DOTS} ${menu?.key === key ? 'visible' : 'invisible'} ${extra}`} title={title} aria-label={label}
            aria-haspopup="menu" aria-expanded={menu?.key === key}
            onClick={(e) => setMenu(menu?.key === key ? null : { key, at: underOf(e.currentTarget), back: e.currentTarget })}>
            ⋯
        </button>
    );
    return { menu, setMenu, presses, dots, touch };
}

export const DOTS = 'btn btn-ghost btn-xs btn-square group-hover:visible group-focus-within:visible pointer-coarse:hidden touch-room';

/** groupMenu lists what staff's menu of a group holds: a new channel in
    it, its settings, and Move up and Move down */
export function groupMenu(view, group) {
    const moves = groupMoves(view, group.id);
    return [
        { key: 'channel', label: 'New channel', icon: 'channel' },
        { key: 'edit', label: 'Edit group', icon: 'edit' },
        { key: 'up', label: 'Move up', icon: 'up', disabled: !moves.up, body: moves.up },
        { key: 'down', label: 'Move down', icon: 'down', disabled: !moves.down, body: moves.down },
    ];
}

// UserPanel is the member's own corner, the den's row of the list pane's
// foot, its middle level with the message box's beside it: their picture and
// name, which open their profile to edit, Do not disturb's moon and the
// cog for the settings. It keeps the list's color, so the call's lighter
// block above it shows at a glance. den, its status in the dens list, is
// given where nothing else says which den's profile it is: its name takes
// the username's line.
export function UserPanel({ me, online, den, onEdit }) {
    const edit = den ? `Edit your profile in ${den.name} (${hostOf(den.url)})` : 'Edit your profile';
    return (
        <div class="flex h-[73px] items-center gap-1 border-t border-base-300 px-2">
            <HoverRow as="button" type="button" class="flex min-w-0 flex-1 items-center gap-3 rounded px-1 py-1 text-left hover:bg-base-300/60"
                onClick={onEdit} aria-label={edit} title={edit} data-user-panel>
                <Avatar member={me} size="md" online={online} />
                <span class="min-w-0 leading-tight">
                    <Name member={me} class="block truncate text-sm font-medium" />
                    <span class="block truncate text-xs text-base-content/60">{den ? den.name : `@${me.username}`}</span>
                </span>
            </HoverRow>
            <QuietButton />
            <button type="button" class="btn btn-ghost btn-sm btn-square" aria-label="Settings" title="Settings" onClick={() => openSettings()}>
                <CogIcon />
            </button>
        </div>
    );
}

// rowLabel names a list's row by its name and what its marks say, when
// they say anything.
export function rowLabel(name, ...marks) {
    const said = marks.filter(Boolean);
    return said.length ? [name, ...said].join(', ') : undefined;
}

// LEVEL_WORDS name a text channel's levels in its bell's tip.
const LEVEL_WORDS = { all: 'All messages', mentions: 'Mentions', nothing: 'Nothing' };

// What a channel's or a DM's marks mean, which their tips say.
const STAFF_ONLY = 'Staff only: only moderators and the owner can see it.';
export const MUTED = "Muted: its messages don't notify you.";
const ALL_MESSAGES = 'All messages: each of its messages notifies you.';

// readStyle is how a row's name shows whether it waits to be read: bold at
// full strength, while one read is a little fainter, unless it's open or
// its call is the member's.
export function readStyle(unread, here) {
    if (unread) return 'font-bold text-base-content';
    return here ? '' : 'text-base-content/85';
}

// ROW is a channel's row in the list, shaded while it's open or its call is
// the member's, and ROW_BUTTON the button across it.
export const ROW = 'group relative flex min-h-8 select-none items-center gap-0.5 rounded pr-1 pointer-coarse:min-h-11';
export const rowShade = (here) => (here ? 'bg-base-300' : 'hover:bg-base-300/60');
export const ROW_BUTTON = 'flex min-w-0 flex-1 items-center gap-2 self-stretch rounded px-2 text-left after:absolute after:inset-0 after:rounded';

// DraftMark is a pencil on a row whose draft holds something, which its
// button's label says too.
export function DraftMark() {
    return (
        <span class="flex shrink-0 text-base-content/60" title="Draft" data-draft-mark>
            <MenuIcon name="edit" size="h-3.5 w-3.5" />
        </span>
    );
}

// UnreadPill marks a row with messages unread at its left edge, which tells
// it from one read in any theme, at a glance on a phone too.
export function UnreadPill() {
    return <span class="pointer-events-none absolute left-0 top-1/2 h-2 w-1 -translate-y-1/2 rounded-r-full bg-base-content" data-unread aria-hidden="true"></span>;
}

// Marks says on a button what waits behind it: how many mentions, or a dot
// for unread messages.
export function Marks({ mentions, unread }) {
    if (mentions > 0) return <span class="badge badge-error badge-xs absolute -right-1 -top-1">{mentions}</span>;
    if (unread) return <span class="absolute right-0.5 top-0.5 h-2 w-2 rounded-full bg-base-content"></span>;
    return null;
}

// ChevronIcon points down beside an unfolded group, and right beside a
// folded one.
function ChevronIcon({ folded }) {
    return (
        <svg class={`h-3 w-3 shrink-0 ${folded ? '-rotate-90' : ''}`} {...ICON}>
            <path d="M4 6l4 4 4-4" />
        </svg>
    );
}

// staffMuted says whether staff muted this member in their call in this
// den, which a staff mute outlasts.
export function staffMuted(view, call) {
    if (!call || !view?.me) return false;
    const c = (view.calls || []).find((x) => x.channel_id === call.channel);
    return !!c?.members.find((m) => m.id === view.me.id)?.staff_muted;
}

// muted holds the channels at Nothing and at All messages, which the
// rows mark while bells says anything notifies.
// events, while the den has them, puts its events' row at the list's top,
// open while their pane shows, which events.onOpen opens.
function ChannelList({ denID, view, reads, members, open, alone, staff, gone, muted, bells, onOpen, onDialog, events }) {
    const { ungrouped, groups } = listed(view);
    const calls = new Map((view.calls || []).map((c) => [c.channel_id, c]));
    const [folded, setFolded] = useState(() => readFolded(stored(FOLDED + denID)));
    function fold(id) {
        const next = new Set(folded);
        if (!next.delete(id)) next.add(id);
        store(FOLDED + denID, JSON.stringify([...next]));
        setFolded(next);
    }
    const { call, speaking, sounding, volumes, watched, share } = useCall();
    const watching = new Set(watched.map((w) => w.member));
    // menu is the menu open: its row's key, channel:ID, group:ID or list.
    // A text channel's opens for every member, a voice channel's and a
    // group's for staff alone, as does one on the list's empty space.
    const { menu, setMenu, presses, dots, touch } = useRowMenu();
    const drafted = useDraftMarks();
    const managed = staff && !gone;
    const [dragError, setDragError] = useState('');
    const patch = (path, body) => api.patch(`/api/dens/${denID}/${path}`, body).catch((err) => setDragError(err.message));
    // opened is the menu open, its items run.
    function opened() {
        if (!menu) return null;
        const [kind, id] = menu.key.split(':');
        if (kind === 'list') {
            return { label: 'New channel or group', items: NEW_IN_DEN.map((i) => ({ ...i, run: () => onDialog({ kind: i.key }) })) };
        }
        if (kind === 'channel') {
            const c = view.channels.find((x) => x.id === id);
            if (!c) return null;
            const run = {
                read: () => markRead(denID, c, reads.get(c.id)).catch((err) => setDragError(err.message)),
                link: () => copyText(channelLinkTo(view.url, denID, c.id)).catch((err) => setDragError(err.message)),
                edit: () => onDialog({ kind: 'channel', channel: c }),
            };
            const level = muted.channels.has(c.id) ? 'nothing' : muted.all.has(c.id) ? 'all' : 'mentions';
            const levels = (items) => items.map((l) => ({ ...l, run: () => setLevel(denID, c.id, l.key).catch((err) => setDragError(err.message)) }));
            return {
                label: `Options for ${c.name}`, title: c.kind === 'voice' ? c.name : `#${c.name}`,
                items: channelMenu(view, c, { staff: managed, read: !gone, unread: unread(reads.get(c.id)), level })
                    .map((i) => (i.items ? { ...i, items: levels(i.items) } : { ...i, run: run[i.key] || (() => patch(`channels/${c.id}`, i.body)) })),
            };
        }
        const g = view.groups.find((x) => x.id === id);
        if (!g) return null;
        const run = {
            channel: () => onDialog({ kind: 'channel', group: g.id }),
            edit: () => onDialog({ kind: 'group', group: g }),
        };
        return {
            label: `Options for the group ${g.name}`, title: g.name,
            items: groupMenu(view, g).map((i) => ({ ...i, run: run[i.key] || (() => patch(`groups/${g.id}`, i.body)) })),
        };
    }
    const shown = opened();
    // A right click on the list's empty space, past its rows, opens a new
    // channel or group there.
    const listMenu = !touch && managed ? {
        onContextMenu: (e) => {
            if (e.defaultPrevented || e.target.closest('[data-channel-row], [data-group-row], [data-call-member], [data-events-row], a, button, input')) return;
            e.preventDefault();
            setMenu({ key: 'list', at: { x: e.clientX, y: e.clientY }, back: null });
        },
    } : {};
    // With a mouse, staff drag channels and groups into order, and members
    // from one call onto another voice channel; touch screens and
    // keyboards keep the settings' Move up and Move down, and Move to in
    // the member's menu. held is what this list's drag carries, which only
    // a drag it started does, and drop where it would land.
    const drags = managed && !touch;
    const moves = managed && !!view.move_members;
    const held = useRef(null);
    const [drop, setDrop] = useState(null);
    const [dragging, setDragging] = useState('');
    function lift(e, type, what, id, from = '') {
        e.dataTransfer.setData(type, id);
        e.dataTransfer.effectAllowed = 'move';
        held.current = { what, id, from };
        setDragging(what);
        setDragError('');
    }
    function letGo() {
        held.current = null;
        setDrop(null);
        setDragging('');
    }
    function land(e, send) {
        e.preventDefault();
        e.stopPropagation();
        letGo();
        if (!send) return;
        send().catch((err) => setDragError(err.message));
    }
    // over takes a drag over a row where it can land, there, and with half
    // says whether it's past the row's middle.
    function over(e, key, half) {
        e.preventDefault();
        e.stopPropagation();
        e.dataTransfer.dropEffect = 'move';
        const r = e.currentTarget.getBoundingClientRect();
        const after = half ? e.clientY > r.top + r.height / 2 : undefined;
        setDrop((d) => (d?.key === key && d.after === after ? d : { key, after }));
    }
    const leave = (key) => (e) => !e.currentTarget.contains(e.relatedTarget) && setDrop((d) => (d?.key === key ? null : d));
    const pastMiddle = (e) => {
        const r = e.currentTarget.getBoundingClientRect();
        return e.clientY > r.top + r.height / 2;
    };
    const moveTo = (member, channel) => api.post(`/api/dens/${denID}/members/${member}/move`, { channel_id: channel });
    // A member's drag lands on a voice channel Move to would list for them.
    const takes = (h, c) => h?.what === 'member' && moveTargets(view, members.get(h.id), h.from).some((t) => t.id === c.id);
    // A channel's row takes a channel dropped beside it, and a voice
    // channel's a member dropped on it, from another call.
    const rowDrag = (c) => (drags ? {
        draggable: true,
        onDragStart: (e) => lift(e, DRAG_CHANNEL, 'channel', c.id),
        onDragEnd: letGo,
        onDragOver: (e) => {
            const h = held.current;
            if (h?.what === 'channel' && h.id !== c.id) over(e, c.id, true);
            else if (takes(h, c)) over(e, c.id, false);
        },
        onDragLeave: leave(c.id),
        onDrop: (e) => {
            const h = held.current;
            if (h?.what === 'channel') {
                const body = channelDrop(view, h.id, { group: c.group_id || '', near: c.id, after: pastMiddle(e) });
                land(e, body && (() => api.patch(`/api/dens/${denID}/channels/${h.id}`, body)));
            } else if (takes(h, c)) {
                land(e, () => moveTo(h.id, c.id));
            }
        },
    } : {});
    // A group's heading takes a group dropped beside it, and a channel
    // dropped on it, which goes first in the group.
    const headDrag = (g) => (drags ? {
        draggable: true,
        onDragStart: (e) => lift(e, DRAG_GROUP, 'group', g.id),
        onDragEnd: letGo,
        onDragOver: (e) => {
            const h = held.current;
            if (h?.what === 'group' && h.id !== g.id) over(e, `group-${g.id}`, true);
            else if (h?.what === 'channel') over(e, `group-${g.id}`, false);
        },
        onDragLeave: leave(`group-${g.id}`),
        onDrop: (e) => {
            const h = held.current;
            const body = h?.what === 'group' ? groupDrop(view, h.id, { near: g.id, after: pastMiddle(e) })
                : h?.what === 'channel' ? channelDrop(view, h.id, { group: g.id }) : null;
            const path = h?.what === 'group' ? 'groups' : 'channels';
            land(e, body && (() => api.patch(`/api/dens/${denID}/${path}/${h.id}`, body)));
        },
    } : {});
    // The channels in no group take a channel dropped past their last.
    const looseDrag = drags ? {
        onDragOver: (e) => held.current?.what === 'channel' && over(e, 'ungrouped', false),
        onDragLeave: leave('ungrouped'),
        onDrop: (e) => {
            const h = held.current;
            if (h?.what !== 'channel') return;
            const last = ungrouped.filter((c) => c.id !== h.id).at(-1);
            const body = channelDrop(view, h.id, last ? { group: '', near: last.id, after: true } : { group: '' });
            land(e, body && (() => api.patch(`/api/dens/${denID}/channels/${h.id}`, body)));
        },
    } : {};
    // dropMark marks where a drop would land: a line above or below a row,
    // or a ring round what it'd go into.
    const dropMark = (key) => {
        if (drop?.key !== key) return '';
        if (drop.after === undefined) return 'ring-2 ring-inset ring-primary';
        return drop.after ? 'shadow-[inset_0_-2px_0_0_var(--color-primary)]' : 'shadow-[inset_0_2px_0_0_var(--color-primary)]';
    };
    const item = (c) => {
        const r = reads.get(c.id);
        const isUnread = c.kind === 'text' && unread(r) && c.id !== open;
        const voice = c.kind === 'voice';
        const inCall = voice && call?.den === denID && call.channel === c.id;
        // The page's call shows how it stands on its channel's speaker:
        // green once connected, and yellow until then.
        const state = inCall ? callState(call.status) : '';
        const label = { den: view.name, channel: c.name };
        const hasMenu = c.kind === 'text' || managed;
        const isMuted = bells && muted.channels.has(c.id);
        const isAll = bells && muted.all.has(c.id);
        const mentions = c.id !== open ? r?.mention_count || 0 : 0;
        // The pane open shows its own draft, but for the phone layout's
        // list on screen alone, where no pane's box is in sight.
        const draft = (c.id !== open || alone) && drafted.has(draftKey(denID, c.id));
        return (
            <li key={c.id}>
                {/* The row's button reaches across it, under its marks, whose
                    tips say on a tap what they mean. */}
                <div class={`${ROW} ${hasMenu ? 'pr-8 pointer-coarse:pr-1' : ''} ${rowShade(c.id === open || inCall)} ${dropMark(c.id)}`}
                    data-channel-row={c.id} data-draft={draft ? '' : undefined} {...(hasMenu ? presses(`channel:${c.id}`) : {})} {...rowDrag(c)}>
                    <button
                        type="button"
                        class={ROW_BUTTON}
                        onClick={() => (voice ? openCall(denID, c.id, label) : onOpen(c.id))}
                        disabled={voice && gone}
                        title={voice ? (canCall() ? 'Join the call' : NO_CALLS) : undefined}
                        aria-label={rowLabel(c.name, state, draft && 'draft', c.staff_only && 'staff only', c.role_ids?.length && 'role-restricted', isMuted && 'muted', isAll && 'all messages', mentions && `${mentions} mentions`)}
                    >
                        <span class={!inCall ? 'text-base-content/50' : state === 'connected' ? 'text-success' : 'text-warning'} data-call-state={state || undefined}>
                            {voice ? <SpeakerIcon size="h-4 w-4" /> : <HashIcon />}
                        </span>
                        <span class={`truncate ${readStyle(isUnread, c.id === open || inCall)}`}>{c.name}</span>
                    </button>
                    {draft && <DraftMark />}
                    {isUnread && <UnreadPill />}
                    {c.staff_only && <Tip id={`staff-${c.id}`} label="Staff only" trigger={<ShieldIcon />}>{STAFF_ONLY}</Tip>}
                    {c.role_ids?.length > 0 && <Tip id={`roles-${c.id}`} label="Role-restricted" trigger={<TagIcon />}>{roleTipText(c.role_ids, view.roles)}</Tip>}
                    {isMuted && <Tip id={`muted-${c.id}`} label="Muted" trigger={<BellIcon off size="h-3.5 w-3.5" />}>{MUTED}</Tip>}
                    {isAll && <Tip id={`all-${c.id}`} label="All messages" trigger={<BellIcon ring size="h-3.5 w-3.5" />}>{ALL_MESSAGES}</Tip>}
                    {mentions > 0 && <span class="badge badge-error badge-xs ml-1">{mentions}</span>}
                    {/* The call's length, to everyone who sees the channel. */}
                    {voice && <CallLength call={calls.get(c.id)} />}
                    {hasMenu && dots(`channel:${c.id}`, `Options for ${c.name}`, 'Channel options', 'absolute right-1 top-1/2 -translate-y-1/2')}
                </div>
                {voice && (
                    <CallMembers denID={denID} call={calls.get(c.id)} members={members} me={view.me} speaking={inCall ? speaking : null}
                        sounding={inCall ? sounding : ''} deafened={inCall && !!call?.deafened} volumes={volumes} blocked={view.blocked}
                        onProfile={(m, from) => onDialog({ kind: 'profile', member: m, from })} onBlock={(m) => onDialog({ kind: 'block', member: m })} inCall={inCall} label={label}
                        watched={watching} previewing={!!share?.preview} identities={view.keeps_identities ? view.identities : null} since={call?.since}
                        moving={moves ? {
                            targets: (member) => moveTargets(view, member, c.id),
                            lift: drags ? (e, m) => lift(e, DRAG_MEMBER, 'member', m.id, c.id) : null,
                            letGo,
                        } : null} />
                )}
            </li>
        );
    };
    return (
        <nav aria-label="Channels" class="relative flex flex-1 flex-col gap-2 p-2" {...listMenu}>
            {events && (
                <ul class="flex flex-col">
                    <EventsRow events={view.events} open={events.open} onOpen={events.onOpen} />
                </ul>
            )}
            <ul class={`flex flex-col rounded ${dragging === 'channel' ? 'min-h-4' : ''} ${dropMark('ungrouped')}`} data-ungrouped {...looseDrag}>{ungrouped.map(item)}</ul>
            {groups.map(({ group: g, channels }) => {
                // A folded group keeps what's open or busy in sight, and its
                // row says what waits in the rest.
                const isFolded = folded.has(g.id);
                const shown = isFolded ? foldedShows(channels, open, calls, (c) => drafted.has(draftKey(denID, c.id))) : channels;
                const marks = isFolded ? hiddenMarks(channels.filter((c) => !shown.includes(c)), reads) : null;
                return (
                    <div key={g.id}>
                        <div class={`group flex min-h-6 select-none items-center justify-between gap-1 rounded px-2 text-xs font-semibold uppercase text-base-content/60 pointer-coarse:min-h-11 ${dropMark(`group-${g.id}`)}`}
                            data-group-row={g.id} {...(managed ? presses(`group:${g.id}`) : {})} {...headDrag(g)}>
                            <button type="button" class="flex min-w-0 flex-1 cursor-pointer items-center gap-1 self-stretch text-left uppercase hover:text-base-content"
                                aria-expanded={!isFolded} onClick={() => fold(g.id)}>
                                <ChevronIcon folded={isFolded} />
                                <span class="truncate">{g.name}</span>
                                {marks?.mentions > 0 && <span class="badge badge-error badge-xs font-normal normal-case">{marks.mentions}</span>}
                                {marks?.unread && !marks.mentions && <span class="h-2 w-2 shrink-0 rounded-full bg-base-content" aria-label="unread"></span>}
                            </button>
                            {managed && dots(`group:${g.id}`, `Options for the group ${g.name}`, 'Group options', 'relative font-normal normal-case')}
                        </div>
                        <ul class="flex flex-col">{shown.map(item)}</ul>
                    </div>
                );
            })}
            {dragError && <StatusText kind="error" role="alert" class="px-2">{dragError}</StatusText>}
            {shown && <RowMenu at={menu.at} label={shown.label} title={shown.title} items={shown.items} back={menu.back} onClose={() => setMenu(null)} />}
        </nav>
    );
}

function PeopleIcon() {
    return (
        <svg viewBox="0 0 16 16" class="h-4 w-4" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
            <circle cx="6" cy="5" r="2.5" />
            <path d="M1.5 13.5c0-2.5 2-4 4.5-4s4.5 1.5 4.5 4" />
            <path d="M10.5 3a2.5 2.5 0 010 5M12 9.5c1.5.5 2.5 2 2.5 4" />
        </svg>
    );
}

// ChannelsButton is the phone layout's way from the channel's pane to the
// list it came from, which label names, marked with what waits elsewhere
// in it.
function ChannelsButton({ label = 'Channels', elsewhere, onChannels }) {
    return (
        <button
            type="button"
            class="btn btn-ghost btn-sm btn-square relative md:hidden"
            onClick={onChannels}
            aria-label={elsewhere.mentions ? `${label}, ${elsewhere.mentions} unread mentions` : label}
        >
            <svg viewBox="0 0 16 16" class="h-4 w-4" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
                <path d="M2 4h12M2 8h12M2 12h12" />
            </svg>
            <Marks mentions={elsewhere.mentions} unread={elsewhere.unread} />
        </button>
    );
}

// ChannelHeader names the channel or the DM's other member. A channel's
// description shows its first line, which opens the rest when there is
// more than fits. While anything notifies, a text channel's bell opens its
// levels, level the one it's at, and a DM's mutes it: level and muted are
// null otherwise. listName names the list the phone layout's button leads
// back to. A DM's or the notes' conversation names its dens after the name,
// each with its host, where dens, { id, name, host }, are given; where
// ends the verified mark's words, as one den's check is that den's alone;
// and badge says whether the DM's disappearing time shows here.
export function ChannelHeader({ channel, dm, me, roles, listName, elsewhere, verified, onCompare, online, membersOpen, muted, onMute, level, onLevel,
    onCollections, onChannels, onMembers, onProfile, dens = null, where = '', badge = true }) {
    const [expanded, setExpanded] = useState(false);
    const line = useRef(null);
    const clipped = useClipped(line, channel.description);
    const hasMore = !!channel.description && channel.description.trim() !== firstLine(channel.description).trim();
    const expandable = hasMore || clipped || expanded;
    return (
        <header class="border-b border-base-300 px-4 py-2">
            <div class="flex min-w-0 items-center gap-2">
                <ChannelsButton label={listName} elsewhere={elsewhere} onChannels={onChannels} />
                {dm !== null && channel.kind === 'dm' ? (
                    <>
                        {/* The member and their verified mark are one row, which
                            the mark shows on hover over. Short of room, as
                            beside the profile on a narrow monitor, the
                            username gives way first, then the dens, and the
                            name last. */}
                        <HoverRow as="span" class="flex min-w-0 items-center gap-1">
                            <button type="button" class="flex min-w-0 items-center gap-2 rounded text-left hover:bg-base-200" onClick={(e) => dm && onProfile(dm, e.currentTarget)}
                                aria-label={dm && dens ? headerLabel(dm, dens) : undefined}>
                                <Avatar member={dm} size="sm" online={dm && !dm.left_at ? online : undefined} />
                                <Name member={dm} class="truncate font-semibold" />
                                {dm && <span class="hidden shrink-[1000000] truncate text-sm text-base-content/60 sm:inline">@{dm.username}</span>}
                                {dens && <HeaderDens dens={dens} />}
                            </button>
                            {verified && dm && <VerifiedMark id={`header-verified-${channel.id}`} name={dm.display_name} where={where} />}
                        </HoverRow>
                        {/* The lock says the DM is end-to-end encrypted, and
                            opens comparing codes. */}
                        <button type="button" class="btn btn-ghost btn-xs shrink-0 gap-1 font-normal text-base-content/60" onClick={onCompare}
                            title="End-to-end encrypted: only the two of you can read it. Compare codes to check nobody sits between you."
                            aria-label="End-to-end encrypted: compare codes">
                            <LockIcon size="h-3 w-3" />
                            Encrypted
                        </button>
                        {badge && channel.expires_after > 0 && <ExpiryBadge after={channel.expires_after} onClick={onMembers} />}
                    </>
                ) : channel.kind === 'notes' ? (
                    <>
                        <span class="flex min-w-0 items-center gap-2" data-notes-header>
                            <NotesIcon />
                            <span class="truncate font-semibold">Notes</span>
                            {dens && <HeaderDens dens={dens} />}
                        </span>
                        {/* Only the member's devices open them. */}
                        <Tip id={`header-notes-${channel.id}`} label="Encrypted" trigger={
                            <span class="flex shrink-0 items-center gap-1 text-xs text-base-content/60"><LockIcon size="h-3 w-3" />Encrypted</span>
                        }>
                            End-to-end encrypted: only your devices can read your notes.
                        </Tip>
                    </>
                ) : (
                    <span class="flex shrink-0 items-center gap-1 font-semibold">
                        <span class="text-base-content/50"><HashIcon /></span>
                        {channel.name}
                        {channel.staff_only && <Tip id={`header-staff-${channel.id}`} label="Staff only" trigger={<ShieldIcon />}>{STAFF_ONLY}</Tip>}
                        {channel.role_ids?.length > 0 && <Tip id={`header-roles-${channel.id}`} label="Role-restricted" trigger={<TagIcon />}>{roleTipText(channel.role_ids, roles)}</Tip>}
                    </span>
                )}
                {channel.description && (
                    <button
                        type="button"
                        class="flex min-h-8 min-w-0 items-center gap-1 rounded px-1 text-left text-sm text-base-content/60 enabled:hover:bg-base-200 enabled:hover:text-base-content disabled:cursor-default"
                        disabled={!expandable}
                        aria-expanded={expandable ? expanded : undefined}
                        title={expandable ? (expanded ? 'Hide the description' : 'Show the whole description') : undefined}
                        onClick={() => setExpanded(!expanded)}
                    >
                        <span ref={line} class="truncate">
                            <Preview text={channel.description} me={me} more={hasMore} />
                        </span>
                        {expandable && (
                            <svg viewBox="0 0 16 16" class={`h-3 w-3 shrink-0 transition-transform ${expanded ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
                                <path d="M4 6l4 4 4-4" />
                            </svg>
                        )}
                    </button>
                )}
                <div class="ml-auto flex shrink-0 items-center gap-1">
                    {onCollections && channel.kind === 'text' && (
                        <button type="button" class="btn btn-ghost btn-sm btn-square" onClick={onCollections}
                            aria-label="Channel collections" title="Channel collections" data-channel-collections>
                            <BookmarkIcon />
                        </button>
                    )}
                    {level && channel.kind === 'text' && (
                        <MenuButton label={`Notifications for #${channel.name}`} title={`#${channel.name}`}
                            items={levelMenu(level).map((l) => ({ ...l, run: () => onLevel(l.key) }))}
                            button={{ class: 'btn btn-ghost btn-sm btn-square', title: `Notifications: ${LEVEL_WORDS[level]}`, 'data-levels': level,
                                children: <BellIcon off={level === 'nothing'} ring={level === 'all'} /> }} />
                    )}
                    {muted !== null && channel.kind === 'dm' && (
                        <button type="button" class="btn btn-ghost btn-sm btn-square" aria-pressed={muted} onClick={() => onMute(!muted)}
                            aria-label={`${muted ? 'Unmute' : 'Mute'} the DM with ${dm ? dm.display_name : 'this member'}`}
                            title={muted ? 'Unmute its notifications' : 'Mute its notifications'}>
                            <BellIcon off={muted} />
                        </button>
                    )}
                    {channel.kind !== 'notes' && (
                        <button type="button" class={`btn btn-ghost btn-sm btn-square ${membersOpen ? 'btn-active' : ''}`} onClick={onMembers}
                            aria-label={channel.kind === 'dm' ? 'Profile' : 'Members'} aria-pressed={membersOpen}
                            title={channel.kind === 'dm' ? 'Profile' : 'Members'}>
                            {/* One person for a DM's profile, people for a list of them. */}
                            {channel.kind === 'dm' ? <MenuIcon name="profile" /> : <PeopleIcon />}
                        </button>
                    )}
                </div>
            </div>
            {expanded && channel.description && (
                <div class="mt-1 max-h-64 overflow-y-auto rounded bg-base-200 p-2 text-sm">
                    <Markdown text={channel.description} me={me} />
                </div>
            )}
        </header>
    );
}

// useClipped reports whether an element's text runs past its width, so a
// long first line counts as more to show.
function useClipped(ref, text) {
    const [clipped, setClipped] = useState(false);
    useEffect(() => {
        const el = ref.current;
        if (!el || typeof ResizeObserver === 'undefined') return;
        const check = () => setClipped(el.scrollWidth > el.clientWidth + 1);
        const observer = new ResizeObserver(check);
        observer.observe(el);
        check();
        return () => observer.disconnect();
    }, [text]);
    return clipped;
}

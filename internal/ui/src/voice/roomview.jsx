// The room, as the call's pane and the players show it: whether the
// member has it open, and its queue's panel shown, which the page keeps
// while its call lasts, and where its player shows, one place at a time;
// its tile among the call's while it's closed; and its panel, the queue
// with what adds to it, beside the player, or a sheet on the phone layout.
// The player and the bar under it are roomplayer.jsx's, and the room's
// rules room.js's.

import { createContext } from 'preact';
import { useContext, useEffect, useRef, useState } from 'preact/hooks';
import { api } from '../core/api.js';
import { useLayer, useNarrow } from '../core/nav.js';
import { onYouTubePlayers, setYouTubePlayers, youTubePlayers } from '../chat/links.js';
import { videoID } from '../chat/youtube.jsx';
import { inOrder } from '../chat/lists.js';
import { isStaff } from '../people.jsx';
import { Button, StatusText, Toggle, useBackdrop } from '../ui/components.jsx';
import { ChevronIcon, HashIcon, PlayIcon } from '../ui/icons.jsx';
import { Handle, useDragDown } from '../ui/sheet.jsx';
import { forgetRoom, restorePlayer } from './minimize.js';
import { TOLERANCES, mayChange, setTolerance, tolerance } from './room.js';
import { RoomPlayer } from './roomplayer.jsx';
import { clearRoomSaid, onCall, sendRoom } from './voice.js';

// MAX_QUEUE is how many videos a room's queue holds, as the den's
// denproto.MaxWatchQueue.
export const MAX_QUEUE = 100;
// DAYS are the spans a channel's links are added from, as the den's
// denproto.WatchDays.
const DAYS = [[1, 'Past day'], [7, 'Past week']];

// RoomWire is how the room reaches the call: the frames it sends, the
// call's snapshots it follows while open, and the den's answer it clears.
// The page has voice.js's; a test gives its own.
export const RoomWire = createContext({ send: sendRoom, onCall, clearSaid: clearRoomSaid });

// Open ----------------------------------------------------------------

// opened is the room this page has open: the call's key, how it reaches
// the call, what it follows of the call's snapshots, and whether its
// queue's panel shows. A call is its
// den, channel and start, so a move, which joins anew, and the call's end
// close it, and a rejoin after a drop, which keeps the page's call, keeps
// it open.
let opened = null;
const openListeners = new Set();

function told() {
    openListeners.forEach((fn) => fn());
}

export function callKey(call) {
    return call ? `${call.den} ${call.channel} ${call.since}` : '';
}

// roomOpen says whether the page has call's room open.
export function roomOpen(call) {
    return !!opened && !!call && opened.key === callKey(call);
}

// openRoom opens call's room, or with on false closes it, telling the
// den; while open, the page follows the call's snapshots through wire.
// Its queue's panel shows as panel says: an empty room's opens on it, one
// that plays on the video.
export function openRoom(call, on, wire = { send: sendRoom, onCall }, { panel = true } = {}) {
    if (!call || on === roomOpen(call)) return;
    if (!on) {
        closeOpened();
        return;
    }
    // A minimized player would hold the room's frame out of sight, where
    // YouTube's player may not play: every open, from wherever, shows it.
    restorePlayer();
    drop();
    const o = { key: callKey(call), send: wire.send, first: true, room: null, passed: '', panel };
    opened = o;
    o.send('watch.open', { open: true });
    const stop = wire.onCall((s) => follow(o, s));
    if (opened === o) o.stop = stop;
    else stop();
    told();
}

// closeOpened closes the room the page has open, telling the den.
function closeOpened() {
    const o = opened;
    if (!o) return;
    drop();
    o.send('watch.open', { open: false });
    told();
}

function drop() {
    const o = opened;
    opened = null;
    o?.stop?.();
}

// follow keeps the open room in step with the call's snapshot s: the
// call's end, or another call, closes it, and a video the room passed over
// is kept until the member dismisses it. The open is the member's alone;
// voice.js says it again where the den's room says otherwise.
function follow(o, s) {
    if (opened !== o) return;
    if (callKey(s.call) !== o.key) {
        drop();
        told();
        return;
    }
    // A den that stops keeping rooms closes the page's, which would
    // otherwise come back as YouTube's frame, with no click, should the
    // den keep them again.
    if (s.den && !s.den.watch) {
        closeOpened();
        return;
    }
    // The snapshot current at the click is the room as it was, whose
    // video passed over, if it says one, the member wasn't there for.
    if (o.first) {
        o.first = false;
        o.room = s.room;
        return;
    }
    if (!s.room || s.room === o.room) return;
    o.room = s.room;
    // A video passed over is said in the one state that passed it, so
    // the page keeps it until the member dismisses it.
    if (s.room.passed && videoID(s.room.passed)) {
        o.passed = s.room.passed;
        told();
    }
}

// Turning YouTube's players off closes the room, whose player is
// YouTube's, and a minimized player's tab no longer opens it.
onYouTubePlayers((on) => {
    if (on) return;
    closeOpened();
    forgetRoom();
});

// showPanel shows the open room's queue's panel, or hides it.
export function showPanel(on) {
    if (!opened || opened.panel === on) return;
    opened.panel = on;
    told();
}

// dismissPassed forgets the video the room passed over.
export function dismissPassed() {
    if (!opened?.passed) return;
    opened.passed = '';
    told();
}

// useRoomView is whether the page has call's room open, kept current, the
// video it passed over that the member hasn't dismissed, and whether its
// queue's panel shows.
export function useRoomView(call) {
    const [, setTick] = useState(0);
    useEffect(() => {
        const fn = () => setTick((n) => n + 1);
        openListeners.add(fn);
        return () => openListeners.delete(fn);
    }, []);
    const open = roomOpen(call);
    return { open, passed: open ? opened.passed : '', panel: open && opened.panel };
}

// roomPlace is where the open room's player shows, one place at a time:
// the call's window while it's open; the pane's stage while the pane
// shows; and as the member reads elsewhere, the docked player on the
// phone layout or the floating one. A frame moved is made again, so each
// place draws its own.
export function roomPlace({ open, win, pane, narrow }) {
    if (!open) return '';
    if (win) return 'window';
    if (pane) return 'stage';
    return narrow ? 'docked' : 'float';
}

// The link ------------------------------------------------------------

// LINK splits a link as Go's url.Parse does for the den's canonical:
// its scheme, its host as written, its path and its query, raw; a
// fragment goes.
const LINK = /^([A-Za-z][A-Za-z0-9+.-]*):\/\/([^/?#]*)([^?#]*)(?:\?([^#]*))?(?:#.*)?$/;

// linkVideo is the ID of the YouTube video a pasted link names, in any
// form the den writes as a video's link (denproto's canonical), or null:
// youtube.com's watch, shorts, live and embed, youtu.be, and
// youtube-nocookie.com's embed, the host exactly, with no port or name
// before it.
export function linkVideo(text) {
    const link = String(text ?? '').trim();
    const m = LINK.exec(link);
    if (!m || /[\s\x00-\x1f\x7f]/.test(link)) return null;
    const scheme = m[1].toLowerCase();
    if ((scheme !== 'http' && scheme !== 'https') || m[2].includes('@')) return null;
    const path = m[3];
    const query = m[4] ?? '';
    const seg = path.startsWith('/') ? path.slice(1).split('/') : [];
    let id = '';
    switch (m[2].toLowerCase()) {
        case 'youtube.com':
        case 'www.youtube.com':
        case 'm.youtube.com':
            if (path === '/watch') id = param(query, 'v');
            else if (seg.length === 2 && ['shorts', 'live', 'embed'].includes(seg[0])) id = seg[1];
            break;
        case 'youtu.be':
            if (seg.length === 1) id = seg[0];
            break;
        case 'youtube-nocookie.com':
        case 'www.youtube-nocookie.com':
            if (seg.length === 2 && seg[0] === 'embed') id = seg[1];
            break;
    }
    return videoID(id) ? id : null;
}

// param is the first value a raw query gives name, as it's written.
function param(query, name) {
    for (const p of query.split('&')) {
        const at = p.indexOf('=');
        if (at >= 0 && p.slice(0, at) === name) return p.slice(at + 1);
    }
    return '';
}

// What YouTube says of a video ------------------------------------------

// abouts holds what the service fetched of each video asked about, or the
// question while it's out, so the tile, a row and an add ask once. A
// failure isn't kept, and is asked again.
const abouts = new Map();
const MAX_ABOUTS = 300;

// aboutVideo asks the service about a video, as a cover does: found, with
// its title and whether it plays outside YouTube; missing, where YouTube
// doesn't have it; or failed.
export function aboutVideo(id) {
    if (!videoID(id)) return Promise.resolve({ failed: true });
    const kept = abouts.get(id);
    if (kept) return Promise.resolve(kept);
    const asked = api.get(`/api/youtube/${id}`).then(
        (v) => ({ found: true, title: typeof v?.title === 'string' ? v.title : '', playable: v?.playable === true }),
        (e) => (e?.status === 404 ? { missing: true } : { failed: true }),
    ).then((about) => {
        abouts.delete(id);
        if (!about.failed) {
            abouts.set(id, about);
            if (abouts.size > MAX_ABOUTS) abouts.delete(abouts.keys().next().value);
        }
        return about;
    });
    abouts.set(id, asked);
    return asked;
}

function usePlayers() {
    const [on, setOn] = useState(youTubePlayers);
    useEffect(() => onYouTubePlayers(setOn), []);
    return on;
}

// useSeen says whether el has come on screen, by an observer of its own
// window's, since the call's window is another.
function useSeen(el) {
    const [seen, setSeen] = useState(false);
    useEffect(() => {
        const Observer = el.current?.ownerDocument?.defaultView?.IntersectionObserver;
        if (!Observer) return undefined;
        const watch = new Observer((entries) => {
            if (entries.some((e) => e.isIntersecting)) {
                setSeen(true);
                watch.disconnect();
            }
        });
        watch.observe(el.current);
        return () => watch.disconnect();
    }, []);
    return seen;
}

// useTitle is a video's title, asked for once el comes on screen, while
// YouTube's players are on, since YouTube hears of each video asked
// about; '' until then.
export function useTitle(id, el) {
    const players = usePlayers();
    const seen = useSeen(el);
    const [about, setAbout] = useState(null);
    useEffect(() => {
        if (!players || !seen || !videoID(id)) return undefined;
        let live = true;
        aboutVideo(id).then((a) => live && setAbout({ id, ...a }));
        return () => {
            live = false;
        };
    }, [players, seen, id]);
    return players && about?.id === id ? about.title || '' : '';
}

// The tile -------------------------------------------------------------

// RoomTile is the room among the call's tiles while it's closed, box its
// size: what plays, by its title where players are on, or how many wait.
// A click opens the room; with YouTube's players off it first asks, in
// their switch's words, since the room's player is YouTube's.
export function RoomTile({ call, room, box }) {
    const wire = useContext(RoomWire);
    const narrow = useNarrow();
    const players = usePlayers();
    const [asking, setAsking] = useState(false);
    const self = useRef(null);
    const first = room?.queue?.[0]?.video || '';
    const title = useTitle(first, self);
    const count = room?.queue?.length || 0;
    const what = players ? title : count ? `${count} ${count === 1 ? 'video' : 'videos'} queued` : '';
    const label = 'Open the room to watch YouTube together';
    // An empty room opens on its panel, but on the phone layout, where the
    // panel is a sheet the member opens from the bar.
    const open = () => openRoom(call, true, wire, { panel: !count && !narrow });
    function click() {
        if (asking && !players) return;
        if (!youTubePlayers()) setAsking(true);
        else open();
    }
    const own = (fn) => (e) => {
        e.stopPropagation();
        fn();
    };
    return (
        <div ref={self} class="relative flex shrink-0 cursor-pointer flex-col overflow-hidden rounded-box bg-neutral text-sm text-neutral-content" style={box}
            data-room-tile onClick={click}>
            {asking && !players ? (
                <div class="flex size-full flex-col items-center justify-center gap-1 overflow-y-auto p-2 text-center text-xs" role="group"
                    aria-label="Play YouTube videos in Dens?" data-room-players>
                    <span class="font-semibold">Play YouTube videos in Dens?</span>
                    <span class="opacity-80">YouTube will see your IP address when previews load.</span>
                    <span class="flex flex-wrap justify-center gap-1">
                        <Button size="xs" kind="primary" data-room-players-on onClick={own(() => {
                            setAsking(false);
                            setYouTubePlayers(true);
                            open();
                        })}>
                            Turn on
                        </Button>
                        <Button size="xs" kind="quiet" class="text-neutral-content" onClick={own(() => setAsking(false))}>Not now</Button>
                    </span>
                </div>
            ) : (
                <button type="button" class="flex size-full min-w-0 flex-col items-center justify-center gap-1 px-3 py-2 text-center hover:brightness-110"
                    aria-label={label} title={label}>
                    <span class="flex items-center gap-1 text-xs font-semibold">
                        <PlayIcon />
                        Watch together
                    </span>
                    {what && <span class="max-w-full truncate text-xs opacity-80" data-room-what>{what}</span>}
                </button>
            )}
        </div>
    );
}

// RoomCell holds the room's player where it shows: the player, with the
// video playing and who added it for its bar, or while the room's state
// hasn't come, a line saying so. hidden keeps it, out of sight, while a
// share fills the stage, and filled has it fill the stage. controls are
// its bar's buttons beside next: the queue's panel, filling the stage and
// closing the room, where the place has them.
export function RoomCell({ room, den, where, hidden, filled, controls }) {
    const self = useRef(null);
    const first = room?.queue?.[0];
    const title = useTitle(first?.video || '', self);
    const now = first ? { title: title || 'A YouTube video', by: den?.names?.get?.(first.by) || 'Someone' } : null;
    return (
        <div ref={self} class={`relative size-full min-h-0 min-w-0 bg-black ${hidden ? 'hidden' : ''} ${filled ? 'col-span-full row-span-full' : ''}`}
            data-room-cell={where} data-room-filled={filled || undefined}>
            {room ? <RoomPlayer room={room} den={den} where={where} now={now} controls={controls} /> : (
                <span class="absolute inset-0 flex flex-col text-xs text-white/70">
                    <span class="flex min-h-0 flex-1 items-center justify-center gap-2 p-2 text-center">
                        <span class="loading loading-spinner loading-xs"></span>
                        Waiting for the room
                    </span>
                    {controls?.close && (
                        <span class="flex shrink-0 justify-end px-2 py-1">
                            <button type="button" class="btn btn-ghost btn-xs btn-square text-white" data-room-close aria-label="Close the room"
                                title="Close the room" onClick={controls.close}>✕</button>
                        </span>
                    )}
                </span>
            )}
        </div>
    );
}

// The panel ------------------------------------------------------------

// refusedWords says why the den refused the member's change of the room,
// from the reasons the page knows, whatever else the den said.
export function refusedWords({ what, reason } = {}) {
    switch (reason) {
        case 'staff_controls':
            return 'Staff only is on: only staff change the room.';
        case 'staff_muted':
            return "Staff muted you, so you can't change the room until they lift it.";
        case 'queued':
            return 'That video is in the queue already.';
        case 'full':
            return `The queue is full: it holds ${MAX_QUEUE} videos.`;
        case 'rate_limited':
            return "You're doing that too fast. Wait a moment and try again.";
        case 'forbidden':
            if (what === 'watch.channel') return "You can't add links from that channel.";
            if (what === 'watch.staff') return 'Only staff turn Staff only on or off.';
            return "You can't change the room.";
        case 'not_found':
            return what === 'watch.channel' ? "That channel isn't there." : "That isn't in the room any more.";
    }
    return "The den couldn't change the room.";
}

// addedWords says how many of a channel's links the den added, and how
// many it left for want of room. The den's count names the room's channel,
// so the channel is from, the one the page asked for.
export function addedWords({ added, left } = {}, channels = [], from = '') {
    const name = channels.find((c) => c.id === from)?.name;
    const where = name ? `#${name}` : 'that channel';
    if (!added && !left) return `No new YouTube links in ${where} to add.`;
    const did = `Added ${added} ${added === 1 ? 'video' : 'videos'} from ${where}`;
    return left ? `${did}; ${left} more didn't fit in the queue.` : `${did}.`;
}

export function passedWords(title) {
    return `YouTube won't play ${title ? `“${title}”` : 'a video'} for anyone watching, so it was skipped.`;
}

// RoomSaid is the room's notices, each in a line: the den's refusal of
// the member's change and its count of a channel's links, said, and a
// video passed over, passed, each dismissed by its ✕.
export function RoomSaid({ said, passed, channels }) {
    const wire = useContext(RoomWire);
    const self = useRef(null);
    const title = useTitle(passed, self);
    const lines = [];
    if (said?.refused) lines.push(['refused', 'warning', refusedWords(said.refused), wire.clearSaid]);
    else if (said?.added) lines.push(['added', 'info', addedWords(said.added, channels, said.from), wire.clearSaid]);
    if (passed) lines.push(['passed', 'warning', passedWords(title), dismissPassed]);
    return (
        <div ref={self} class={`flex flex-col gap-1 ${lines.length ? '' : 'hidden'}`} data-room-said={lines.length ? '' : undefined}>
            {lines.map(([kind, look, text, dismiss]) => (
                <div key={kind} class="flex items-start gap-1" data-room-notice={kind}>
                    <StatusText kind={look} size="xs" role="status" class="min-w-0 flex-1 items-start">{text}</StatusText>
                    <Button kind="quiet" size="xs" class="shrink-0" aria-label="Dismiss" onClick={dismiss}>✕</Button>
                </div>
            ))}
        </div>
    );
}

// RoomPanel is the room's queue's panel: its notices; one row that adds
// a pasted link, or a text channel's links of its past day or week; the
// videos up next, after the one playing; and More, which opens in place on
// clearing the queue, Staff only, for staff, and how far the member's
// player may stray from the room. What changes the room shows only where
// the member may change it. view is the den's, for its text channels; sheet
// has it fill the phone's sheet. It's a part of the pane, not a menu, so the
// call's window draws it too.
export function RoomPanel({ room, roomSaid, passed, den, view, sheet, style }) {
    const wire = useContext(RoomWire);
    const may = mayChange(room, den);
    const queue = room?.queue || [];
    const channels = view ? inOrder(view).filter((c) => c.kind === 'text') : [];
    return (
        <aside class={`flex min-h-0 shrink-0 flex-col gap-3 overflow-y-auto p-2 text-sm ${sheet ? 'px-4 pb-4' : 'rounded-box bg-base-200'}`}
            style={style} aria-label="The room's queue" data-room-panel>
            {may ? <AddRow queue={queue} channels={channels} send={wire.send} />
                : room?.staff_controls ? <p class="text-base-content/70" data-room-staff-only>Staff only</p> : null}
            <RoomSaid said={roomSaid} passed={passed} channels={channels} />
            {queue.length > 1 && (
                <section class="flex flex-col gap-1" aria-label="Up next">
                    <h3 class="text-xs font-semibold text-base-content/60">Up next</h3>
                    <ol class="flex flex-col gap-0.5">
                        {queue.slice(1).map((e, i) => (
                            <Entry key={e.id} entry={e} at={i + 1} queue={queue} may={may} names={den?.names} send={wire.send} />
                        ))}
                    </ol>
                </section>
            )}
            <More room={room} den={den} may={may} queue={queue} send={wire.send} />
        </aside>
    );
}

// AddRow adds to the queue: a pasted YouTube link, once the service says
// YouTube has the video and plays it outside YouTube, a refusal said here
// and nothing sent, nor anything where the service couldn't ask, since a
// video the page can't check is one it can't vouch for; or, with # pressed,
// the YouTube links of a text channel's past day or week, which the den
// finds.
function AddRow({ queue, channels, send }) {
    const [byChannel, setByChannel] = useState(false);
    const [link, setLink] = useState('');
    const [from, setFrom] = useState('');
    const [days, setDays] = useState(7);
    const [busy, setBusy] = useState(false);
    const [check, setCheck] = useState('');
    const asking = useRef(0);
    useEffect(() => () => {
        asking.current = -1;
    }, []);
    const channel = byChannel && channels.length > 0;
    const picked = channels.some((c) => c.id === from) ? from : channels[0]?.id;
    async function add(e) {
        e.preventDefault();
        const ask = ++asking.current;
        setCheck('');
        if (channel) {
            send('watch.channel', { channel_id: picked, days });
            return;
        }
        const id = linkVideo(link);
        const refused = !id ? "That isn't a link to a YouTube video."
            : queue.some((x) => x.video === id) ? 'That video is in the queue already.'
            : queue.length >= MAX_QUEUE ? `The queue is full: it holds ${MAX_QUEUE} videos.` : '';
        if (refused) {
            setCheck(refused);
            return;
        }
        setBusy(true);
        const about = await aboutVideo(id);
        // A later add, or the panel gone, leaves this one's answer.
        if (ask !== asking.current) return;
        setBusy(false);
        const unplayable = about.missing ? "YouTube doesn't have this video."
            : about.failed ? "Couldn't ask YouTube about this video. Try again."
            : !about.playable ? 'This video plays only on YouTube.' : '';
        if (unplayable) {
            setCheck(unplayable);
            return;
        }
        send('watch.add', { video: id });
        setLink('');
    }
    const hash = channel ? 'Paste a link instead' : "Add a channel's links instead";
    return (
        <form class="flex flex-col gap-1" onSubmit={add}>
            <span class="flex gap-1">
                {channels.length > 0 && (
                    <button type="button" class={`btn btn-sm btn-square shrink-0 ${channel ? 'btn-active' : ''}`} aria-pressed={channel} aria-label="A channel's links" title={hash}
                        data-room-from onClick={() => {
                            setCheck('');
                            setByChannel(!channel);
                        }}>
                        <HashIcon />
                    </button>
                )}
                {channel ? (
                    <select class="select select-sm min-w-0 flex-1" aria-label="The channel" value={picked} data-room-from-channel
                        onChange={(e) => setFrom(e.currentTarget.value)}>
                        {channels.map((c) => <option key={c.id} value={c.id}>#{c.name}</option>)}
                    </select>
                ) : (
                    <input class="input input-sm min-w-0 flex-1" type="text" inputmode="url" autocapitalize="none" autocorrect="off" spellcheck={false}
                        enterkeyhint="done" placeholder="Paste a YouTube link" aria-label="A YouTube link to add" value={link} data-room-link
                        onInput={(e) => setLink(e.currentTarget.value)} />
                )}
                <Button type="submit" size="sm" kind="primary" class="shrink-0" busy={busy} disabled={!channel && !link.trim()} data-room-add>Add</Button>
            </span>
            {channel && (
                <span class="join self-end" role="group" aria-label="From" data-room-days>
                    {DAYS.map(([n, words]) => (
                        <button key={n} type="button" class={`btn btn-xs join-item ${days === n ? 'btn-active' : ''}`} aria-pressed={days === n}
                            data-room-day={n} onClick={() => setDays(n)}>
                            {words}
                        </button>
                    ))}
                </span>
            )}
            {check && <StatusText kind="warning" size="xs" role="status" data-room-check>{check}</StatusText>}
        </form>
    );
}

// Entry is a row of the videos up next: its place, the video's title,
// asked for as the row comes on screen, and who added it. Where the member
// may change the room, it moves up and down, short of the one playing, and
// goes, its buttons showing on hover or focus, and always on a touch
// screen.
function Entry({ entry, at, queue, may, names, send }) {
    const self = useRef(null);
    const title = useTitle(entry.video, self);
    const by = names?.get?.(entry.by) || 'Someone';
    const name = title || 'A YouTube video';
    const move = (before) => send('watch.move', { entry: entry.id, before });
    const button = 'btn btn-ghost btn-xs btn-square touch-room';
    return (
        <li ref={self} class="group flex items-center gap-2 rounded px-1 py-1 hover:bg-base-300" data-room-entry={entry.id} data-room-video={entry.video}>
            <span class="w-5 shrink-0 text-center text-xs text-base-content/60">{at}</span>
            <span class="flex min-w-0 flex-1 flex-col">
                <span class="truncate" title={title || undefined}>{name}</span>
                <span class="truncate text-xs text-base-content/60">Added by {by}</span>
            </span>
            {may && (
                <span class="flex shrink-0 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 pointer-coarse:opacity-100">
                    {at > 1 && (
                        <button type="button" class={button} aria-label={`Move ${name} up`} title="Up" data-room-up onClick={() => move(queue[at - 1].id)}>
                            <ChevronIcon size="h-4 w-4" />
                        </button>
                    )}
                    {at < queue.length - 1 && (
                        <button type="button" class={button} aria-label={`Move ${name} down`} title="Down" data-room-down onClick={() => move(queue[at + 2]?.id || '')}>
                            <ChevronIcon down size="h-4 w-4" />
                        </button>
                    )}
                    <button type="button" class={button} aria-label={`Remove ${name}`} title="Remove" data-room-remove
                        onClick={() => send('watch.remove', { entry: entry.id })}>
                        ✕
                    </button>
                </span>
            )}
        </li>
    );
}

// More opens in place, a menu being what the call's window can't hold:
// clearing the queue, where the member may; Staff only, for staff; and the
// member's tolerance.
function More({ room, den, may, queue, send }) {
    const [open, setOpen] = useState(false);
    return (
        <div class="flex flex-col gap-3">
            <button type="button" class="flex items-center gap-1 self-start text-xs text-base-content/70 hover:text-base-content" aria-expanded={open}
                data-room-more onClick={() => setOpen(!open)}>
                More
                <ChevronIcon down={!open} size="h-3.5 w-3.5" />
            </button>
            {open && (
                <div class="flex flex-col gap-3" data-room-more-open>
                    {may && queue.length > 0 && (
                        <Button size="xs" kind="quiet" class="self-start" data-room-clear onClick={() => send('watch.clear', {})}>Clear the queue</Button>
                    )}
                    {isStaff(den?.role) && (
                        <Toggle id="room-staff" label="Staff only" hint="Only staff change what plays and the queue." checked={!!room?.staff_controls}
                            onChange={(on) => send('watch.staff', { on })} data-room-staff />
                    )}
                    <Tolerance />
                </div>
            )}
        </div>
    );
}

// Tolerance is how far the member's player may stray from the room
// before it's brought back, kept in this browser.
function Tolerance() {
    const [seconds, setSeconds] = useState(tolerance);
    return (
        <div class="flex items-center gap-2">
            <span class="min-w-0 flex-1">In step within</span>
            <select class="select select-sm w-auto" aria-label="In step within" value={String(seconds)} data-room-tolerance
                onChange={(e) => {
                    const n = Number(e.currentTarget.value);
                    if (setTolerance(n)) setSeconds(n);
                }}>
                {TOLERANCES.map((n) => <option key={n} value={String(n)}>{n} seconds</option>)}
            </select>
        </div>
    );
}

// RoomSheet is the queue's panel on the phone layout: a sheet from the screen's
// foot, which a swipe down, a tap above it, Back and Escape close. Its
// fields keep Tab, which a menu's sheet takes for closing. It takes the
// focus itself, as a layer does, rather than the link's field, whose
// keyboard would cover the queue, and gives it back as it closes.
export function RoomSheet({ onClose, children }) {
    const layer = useLayer(onClose);
    const backdrop = useBackdrop(onClose);
    const drag = useDragDown(onClose, (e) => !!e.target.closest('[data-sheet-top]') && !e.target.closest('button'));
    return (
        <div ref={layer} class="fixed inset-0 z-50 flex flex-col justify-end bg-black/40" {...backdrop}>
            <div ref={drag.ref} role="dialog" aria-modal="true" aria-label="Watch together" tabIndex={-1} style={drag.style} {...drag.handlers} data-room-sheet
                class="flex max-h-[85%] flex-col overflow-hidden rounded-t-box bg-base-100 pb-[env(safe-area-inset-bottom)] shadow-xl outline-none">
                <div data-sheet-top class="shrink-0 touch-none">
                    <Handle />
                    <div class="flex items-center justify-between gap-2 px-4 pb-1">
                        <span class="font-semibold">Watch together</span>
                        <button type="button" class="btn btn-ghost btn-sm btn-square" aria-label="Close" onClick={onClose}>✕</button>
                    </div>
                </div>
                <div class="flex min-h-0 flex-col overflow-y-auto overscroll-contain">{children}</div>
            </div>
        </div>
    );
}

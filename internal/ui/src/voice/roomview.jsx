// The room, as the call's pane and the players show it: whether the
// member has it open, which the page keeps while its call lasts, and
// where its player shows, one place at a time; its tile among the call's;
// and its drawer, the queue with what adds to it, beside the player, or a
// sheet on the phone layout. The player itself is roomplayer.jsx's, and
// the room's rules room.js's.

import { createContext } from 'preact';
import { useContext, useEffect, useRef, useState } from 'preact/hooks';
import { api } from '../core/api.js';
import { useLayer } from '../core/nav.js';
import { onYouTubePlayers, setYouTubePlayers, youTubePlayers } from '../chat/links.js';
import { videoID } from '../chat/youtube.jsx';
import { inOrder } from '../chat/lists.js';
import { isStaff } from '../people.jsx';
import { Button, StatusText, Tip, Toggle, useBackdrop } from '../ui/components.jsx';
import { ChevronIcon, PlayIcon } from '../ui/icons.jsx';
import { Handle, useDragDown } from '../ui/sheet.jsx';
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
// the call, and what it follows of the call's snapshots. A call is its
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
export function openRoom(call, on, wire = { send: sendRoom, onCall }) {
    if (!call || on === roomOpen(call)) return;
    if (!on) {
        closeOpened();
        return;
    }
    drop();
    const o = { key: callKey(call), send: wire.send, first: true, room: null, passed: '' };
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
// YouTube's.
onYouTubePlayers((on) => !on && closeOpened());

// dismissPassed forgets the video the room passed over.
export function dismissPassed() {
    if (!opened?.passed) return;
    opened.passed = '';
    told();
}

// useRoomView is whether the page has call's room open, kept current,
// and the video it passed over that the member hasn't dismissed.
export function useRoomView(call) {
    const [, setTick] = useState(0);
    useEffect(() => {
        const fn = () => setTick((n) => n + 1);
        openListeners.add(fn);
        return () => openListeners.delete(fn);
    }, []);
    const open = roomOpen(call);
    return { open, passed: open ? opened.passed : '' };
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
function useTitle(id, el) {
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

// watching says who has the room open, by names, a member's display name
// or Someone.
export function watching(viewers, names) {
    const named = (viewers || []).map((id) => names?.get?.(id) || 'Someone');
    if (!named.length) return 'Nobody watching';
    if (named.length === 1) return `${named[0]} watching`;
    if (named.length === 2) return `${named[0]} and ${named[1]} watching`;
    return `${named[0]} and ${named.length - 1} others watching`;
}

// RoomTile is the room among the call's tiles, box its size: what plays,
// by its title where players are on, and who watches. A click opens the
// room, or closes it; with YouTube's players off it first asks, in their
// switch's words, since the room's player is YouTube's. On the phone
// layout, with onQueue, a tap on the open room's tile opens the drawer's
// sheet instead, and its ✕ closes the room.
export function RoomTile({ call, room, den, box, onQueue }) {
    const wire = useContext(RoomWire);
    const { open } = useRoomView(call);
    const players = usePlayers();
    const [asking, setAsking] = useState(false);
    const self = useRef(null);
    const first = room?.queue?.[0]?.video || '';
    const title = useTitle(first, self);
    const count = room?.queue?.length || 0;
    const what = !count ? 'Nothing queued' : players ? title || 'A YouTube video' : `${count} ${count === 1 ? 'video' : 'videos'} queued`;
    const queue = open && !!onQueue;
    const label = queue ? "The room's queue" : open ? 'Close the room' : 'Open the room to watch YouTube together';
    // A click anywhere on the tile is its button's, as a share's tile is
    // one; what the tile holds besides keeps its own clicks.
    function click() {
        if (asking && !players) return;
        if (queue) onQueue();
        else if (open) openRoom(call, false, wire);
        else if (!youTubePlayers()) setAsking(true);
        else openRoom(call, true, wire);
    }
    const own = (fn) => (e) => {
        e.stopPropagation();
        fn();
    };
    return (
        <div ref={self} class="relative flex shrink-0 cursor-pointer flex-col overflow-hidden rounded-box bg-neutral text-sm text-neutral-content" style={box}
            data-room-tile data-room-open={open || undefined} onClick={click}>
            {asking && !players ? (
                <div class="flex size-full flex-col items-center justify-center gap-1 overflow-y-auto p-2 text-center text-xs" role="group"
                    aria-label="Play YouTube videos in Dens?" data-room-players>
                    <span class="font-semibold">Play YouTube videos in Dens?</span>
                    <span class="opacity-80">YouTube will see your IP address when previews load.</span>
                    <span class="flex flex-wrap justify-center gap-1">
                        <Button size="xs" kind="primary" data-room-players-on onClick={own(() => {
                            setAsking(false);
                            setYouTubePlayers(true);
                            openRoom(call, true, wire);
                        })}>
                            Turn on
                        </Button>
                        <Button size="xs" kind="quiet" class="text-neutral-content" onClick={own(() => setAsking(false))}>Not now</Button>
                    </span>
                </div>
            ) : (
                <button type="button" class="flex size-full min-w-0 flex-col items-center justify-center gap-1 px-6 py-2 text-center hover:brightness-110"
                    aria-label={label} title={label} data-room-queue={queue || undefined}>
                    <span class="flex items-center gap-1 text-xs font-semibold">
                        <PlayIcon />
                        Watch together
                    </span>
                    <span class="max-w-full truncate" data-room-what>{what}</span>
                    <span class="max-w-full truncate text-xs opacity-70">{watching(room?.viewers, den?.names)}</span>
                    <span class="text-xs opacity-70">{queue ? 'Queue' : open ? 'Close' : 'Open'}</span>
                </button>
            )}
            {queue && (
                <button type="button" class="btn btn-ghost btn-xs btn-square absolute right-1 top-1 text-neutral-content touch-room" data-room-close
                    aria-label="Close the room" title="Close the room" onClick={own(() => openRoom(call, false, wire))}>
                    ✕
                </button>
            )}
        </div>
    );
}

// RoomCell holds the room's player where it shows: the player, or while
// the room's state hasn't come, a line saying so. hidden keeps it, out of
// sight, while a share fills the stage.
export function RoomCell({ room, den, where, hidden }) {
    return (
        <div class={`relative size-full min-h-0 min-w-0 bg-black ${hidden ? 'hidden' : ''}`} data-room-cell={where}>
            {room ? <RoomPlayer room={room} den={den} where={where} /> : (
                <span class="absolute inset-0 flex items-center justify-center gap-2 p-2 text-center text-xs text-white/70">
                    <span class="loading loading-spinner loading-xs"></span>
                    Waiting for the room
                </span>
            )}
        </div>
    );
}

// The drawer -----------------------------------------------------------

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

// RoomDrawer is the room's drawer: its notices; a pasted link added;
// the queue, the first video the one playing; a channel's links added;
// Staff only, for staff; and how far the member's player may stray from
// the room. What changes the room shows only where the member may change
// it. view is the den's, for its text channels; sheet has it fill the
// phone's sheet. It's a part of the pane, not a menu, so the call's window
// draws it too.
export function RoomDrawer({ room, roomSaid, passed, den, view, sheet, style }) {
    const wire = useContext(RoomWire);
    const may = mayChange(room, den);
    const queue = room?.queue || [];
    const channels = view ? inOrder(view).filter((c) => c.kind === 'text') : [];
    return (
        <aside class={`flex min-h-0 shrink-0 flex-col gap-3 overflow-y-auto p-2 text-sm ${sheet ? 'px-4 pb-4' : 'rounded-box bg-base-200'}`}
            style={style} aria-label="Watch together" data-room-drawer>
            <RoomSaid said={roomSaid} passed={passed} channels={channels} />
            {may && <AddLink queue={queue} send={wire.send} />}
            <ol class="flex flex-col gap-1" aria-label="The queue">
                {queue.map((e, i) => (
                    <Entry key={e.id} entry={e} at={i} queue={queue} playing={!!room?.playing} may={may} names={den?.names} send={wire.send} />
                ))}
            </ol>
            {!queue.length && <p class="text-base-content/70">Nothing queued.</p>}
            {may && queue.length > 0 && (
                <Button size="xs" kind="quiet" class="self-start" data-room-clear onClick={() => wire.send('watch.clear', {})}>Clear the queue</Button>
            )}
            {may && channels.length > 0 && <FromChannel channels={channels} send={wire.send} />}
            {isStaff(den?.role) && (
                <Toggle id="room-staff" label="Staff only" hint="Only staff change what plays and the queue." checked={!!room?.staff_controls}
                    onChange={(on) => wire.send('watch.staff', { on })} data-room-staff />
            )}
            <Tolerance />
        </aside>
    );
}

// AddLink adds a pasted YouTube link to the queue, once the service says
// YouTube has the video and plays it outside YouTube: a refusal is said
// here, and nothing is sent. Nor is anything where the service couldn't
// ask, since a video the page can't check is one it can't vouch for.
function AddLink({ queue, send }) {
    const [link, setLink] = useState('');
    const [busy, setBusy] = useState(false);
    const [check, setCheck] = useState('');
    const asking = useRef(0);
    useEffect(() => () => {
        asking.current = -1;
    }, []);
    async function add(e) {
        e.preventDefault();
        const ask = ++asking.current;
        setCheck('');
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
        // A later add, or the drawer gone, leaves this one's answer.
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
    return (
        <form class="flex flex-col gap-1" onSubmit={add}>
            <span class="flex gap-1">
                <input class="input input-sm min-w-0 flex-1" type="text" inputmode="url" autocapitalize="none" autocorrect="off" spellcheck={false}
                    enterkeyhint="done" placeholder="Paste a YouTube link" aria-label="A YouTube link to add" value={link} data-room-link
                    onInput={(e) => setLink(e.currentTarget.value)} />
                <Button type="submit" size="sm" kind="primary" busy={busy} disabled={!link.trim()} data-room-add>Add</Button>
            </span>
            {check && <StatusText kind="warning" size="xs" role="status" data-room-check>{check}</StatusText>}
        </form>
    );
}

// Entry is a row of the queue: the video's title, asked for as the row
// comes on screen, and who added it. The first is the one playing, which
// doesn't move, and nothing moves above it; where the member may change
// the room, the rest move up and down, and any is removed.
function Entry({ entry, at, queue, playing, may, names, send }) {
    const self = useRef(null);
    const title = useTitle(entry.video, self);
    const by = names?.get?.(entry.by) || 'Someone';
    const name = title || 'A YouTube video';
    const move = (before) => send('watch.move', { entry: entry.id, before });
    const button = 'btn btn-ghost btn-xs btn-square touch-room';
    return (
        <li ref={self} class={`flex items-center gap-2 rounded px-1 py-1 ${at === 0 ? 'bg-base-300' : ''}`} data-room-entry={entry.id} data-room-video={entry.video}>
            <span class="w-5 shrink-0 text-center text-xs text-base-content/60">{at === 0 ? <PlayIcon /> : at + 1}</span>
            <span class="flex min-w-0 flex-1 flex-col">
                <span class="truncate" title={title || undefined}>{name}</span>
                <span class="truncate text-xs text-base-content/60">
                    {at === 0 ? `${playing ? 'Playing' : 'Paused'} · added by ${by}` : `Added by ${by}`}
                </span>
            </span>
            {may && at > 1 && (
                <button type="button" class={button} aria-label={`Move ${name} up`} data-room-up onClick={() => move(queue[at - 1].id)}>
                    <ChevronIcon size="h-4 w-4" />
                </button>
            )}
            {may && at > 0 && at < queue.length - 1 && (
                <button type="button" class={button} aria-label={`Move ${name} down`} data-room-down onClick={() => move(queue[at + 2]?.id || '')}>
                    <ChevronIcon down size="h-4 w-4" />
                </button>
            )}
            {may && (
                <button type="button" class={button} aria-label={at === 0 ? `Skip ${name}` : `Remove ${name}`} title={at === 0 ? 'Skip' : 'Remove'}
                    data-room-remove onClick={() => send('watch.remove', { entry: entry.id })}>
                    ✕
                </button>
            )}
        </li>
    );
}

// FromChannel adds the YouTube links of a text channel's past day or
// week, which the den finds.
function FromChannel({ channels, send }) {
    const [from, setFrom] = useState('');
    const [days, setDays] = useState(7);
    const picked = channels.some((c) => c.id === from) ? from : channels[0].id;
    return (
        <div class="flex flex-col gap-1" role="group" aria-label="Add a channel's links" data-room-from>
            <span>Add a channel's links</span>
            <span class="flex flex-wrap gap-1">
                <select class="select select-sm min-w-0 flex-1" aria-label="The channel" value={picked} data-room-from-channel
                    onChange={(e) => setFrom(e.currentTarget.value)}>
                    {channels.map((c) => <option key={c.id} value={c.id}>#{c.name}</option>)}
                </select>
                <select class="select select-sm w-auto" aria-label="From" value={String(days)} data-room-days
                    onChange={(e) => setDays(Number(e.currentTarget.value))}>
                    {DAYS.map(([n, words]) => <option key={n} value={String(n)}>{words}</option>)}
                </select>
                <Button size="sm" data-room-from-add onClick={() => send('watch.channel', { channel_id: picked, days })}>Add</Button>
            </span>
        </div>
    );
}

// Tolerance is how far the member's player may stray from the room
// before it's brought back, kept in this browser.
function Tolerance() {
    const [seconds, setSeconds] = useState(tolerance);
    return (
        <div class="flex items-center gap-2">
            <span class="flex min-w-0 flex-1 items-center">
                In step within
                <Tip id="room-tolerance-tip" label="About In step within" wrap="-my-1 inline-flex">
                    How far your player may drift from the room before Dens brings it back.
                </Tip>
            </span>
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

// RoomSheet is the drawer on the phone layout: a sheet from the screen's
// foot, which a swipe down, a tap above it, Back and Escape close. Its
// fields keep Tab, which a menu's sheet takes for closing. It takes the
// focus itself rather than the link's field, whose keyboard would cover
// the queue, and gives it back as it closes.
export function RoomSheet({ onClose, children }) {
    useLayer(onClose);
    const backdrop = useBackdrop(onClose);
    const drag = useDragDown(onClose, (e) => !!e.target.closest('[data-sheet-top]') && !e.target.closest('button'));
    useEffect(() => {
        const opener = document.activeElement;
        drag.ref.current?.focus({ preventScroll: true });
        return () => {
            if (opener?.isConnected) opener.focus({ preventScroll: true });
        };
    }, []);
    return (
        <div class="fixed inset-0 z-50 flex flex-col justify-end bg-black/40" {...backdrop}>
            <div ref={drag.ref} role="dialog" aria-modal="true" aria-label="Watch together" tabIndex={-1} style={drag.style} {...drag.handlers} data-room-sheet
                class="flex max-h-[85%] flex-col overflow-hidden rounded-t-box bg-base-100 pb-[env(safe-area-inset-bottom)] shadow-xl outline-none"
                onKeyDown={(e) => {
                    if (e.key !== 'Escape') return;
                    e.preventDefault();
                    e.stopPropagation();
                    onClose();
                }}>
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

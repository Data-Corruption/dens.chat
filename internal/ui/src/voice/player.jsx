// The player that floats over the page and plays the shares this member
// watches, and their own while they share, as a preview: they drag
// it by its bar and resize it from its corners, and the browser keeps
// where it was and its size. It holds every share side by side; clicking
// one makes it fill the player, while the others go on out of sight, and
// clicking it again puts it back. The phone layout docks it instead,
// across the top of the channel's pane. While the call's pane shows, here
// or in its window, its stage plays the shares, with the player's own
// tiles, and the player shows nothing. The room to watch YouTube together,
// while it's open, plays in the player too, as the member reads elsewhere,
// and fills it from its bar. Minimized, the floating player is out of
// sight, its shares playing on, until the call's block's tab brings it
// back; with the room in it, minimizing closes the room for the member.
// Its bar opens the call's pane too, here or in its window, whose stage
// takes the shares.

import { useEffect, useRef, useState } from 'preact/hooks';
import { Actions, Button, StatusText } from '../ui/components.jsx';
import { FullIcon, SoundIcon } from '../chat/files.jsx';
import { Dialog } from '../manage.jsx';
import { holdLayout, nav, useNarrow } from '../core/nav.js';
import { canPopOut } from '../core/platform.js';
import {
    callBlocks, forgetRoom, minimizeNote, minimizePlayer, minimizedNow, restorePlayer, setMinimizeNote, useCallBlocks, useMinimizedPlayer,
} from './minimize.js';
import { clampBox, defaultBox, dockedShown, nextShown, readPlayer, resizeBox, tileLayout } from './player.js';
import { BLOCKED, useOpenWindow } from './callpane.jsx';
import { useCallWindow } from './popout.js';
import { closePlayer, setPreview, setShareVolume, speakerID, toggleShareMute, unwatchShare } from './voice.js';
import { useCall } from './voice.jsx';
import { usePaneShown } from './pane.js';
import { RoomCell, callKey, openRoom, roomPlace, useRoomView } from './roomview.jsx';

const PLAYER = 'DENS_PLAYER';
// The bar's height, which the shares' room leaves out.
const BAR = 32;

function viewport() {
    return { w: window.innerWidth, h: window.innerHeight };
}

function keptBox() {
    let kept = null;
    try {
        kept = readPlayer(localStorage.getItem(PLAYER));
    } catch {
        // Storage can be unavailable; the player starts in its corner.
    }
    return clampBox(kept || defaultBox(viewport()), viewport());
}

function keepBox(box) {
    try {
        localStorage.setItem(PLAYER, JSON.stringify(box));
    } catch {
        // As above.
    }
}

// SELF is the key of the member's own screen among the player's tiles.
const SELF = 'self';

// tilesOf are the shares the player shows: those the member watches, and
// their own screen while they share it and show it. Their own plays from
// the capture, always silent, since they hear its sound already.
export function tilesOf(watched, share) {
    const own = share?.preview && share.stream ? [{ member: SELF, label: 'Your screen', stream: share.stream, volume: 0, self: true }] : [];
    return [...watched, ...own];
}

// SharePlayer is the floating player, over every page in a wider window,
// and nothing on the phone layout or while the call's pane shows, here or
// in its window, whose stage plays the shares. The open room plays among
// its shares.
export function SharePlayer() {
    return <FloatingPlayer {...useCall()} />;
}

// FloatingPlayer is SharePlayer, for the call's snapshot.
export function FloatingPlayer({ call, watched, share, room, den }) {
    const narrow = useNarrow();
    const pane = usePaneShown();
    const callWindow = useCallWindow();
    const { open } = useRoomView(call);
    const min = useMinimizedPlayer();
    const blocks = useCallBlocks();
    const floats = !narrow && !pane && !callWindow;
    const roomHere = roomPlace({ open: open && !!den?.watch, win: !!callWindow, pane, narrow }) === 'float';
    const [box, setBox] = useState(keptBox);
    const [focus, setFocus] = useState('');
    const [asking, setAsking] = useState(false);
    const [blocked, openWindow] = useOpenWindow();
    const drag = useRef(null);
    useEffect(() => {
        const fit = () => setBox((b) => clampBox(b, viewport()));
        window.addEventListener('resize', fit);
        return () => window.removeEventListener('resize', fit);
    }, []);
    const tiles = tilesOf(watched, share);
    const own = tiles.filter((w) => w.self);
    // Minimized holds while there's something to come back to, as the
    // pane, the call's window or the phone layout take the shares a while,
    // and ends for good, so a share watched later shows. An open room is
    // never in a minimized player, however it opened. It holds only while
    // a call's block is drawn to hold its tab, whose count is read again
    // here, since a block drawn with the player counts only after it; with
    // none, the player has no Minimize either.
    const held = minimizedNow(min, callKey(call), { held: tiles.length, roomOpen: open, rooms: !!den?.watch });
    const minimized = held && blocks > 0;
    useEffect(() => {
        if (min && (!held || callBlocks() === 0)) restorePlayer();
    }, [min, held, blocks]);
    // A den that stops keeping rooms leaves none for the tab to open again.
    useEffect(() => {
        if (min?.room && den && !den.watch) forgetRoom();
    }, [min, den?.watch]);
    useEffect(() => {
        if (!floats || !roomHere) setAsking(false);
    }, [floats, roomHere]);
    if (!floats || (!tiles.length && !roomHere && !minimized)) return null;
    // A click on a share fills the player with it; the room fills it from
    // its bar, since its player takes clicks as YouTube's.
    const filling = roomHere && tiles.length > 0;
    const focused = focus === ROOM ? (filling ? ROOM : '') : tiles.some((w) => w.member === focus) ? focus : '';
    useEffect(() => {
        if (focus === ROOM && !filling) setFocus('');
    }, [focus, filling]);
    const shown = focused === ROOM ? [] : focused ? tiles.filter((w) => w.member === focused) : tiles;
    // The room keeps its player out of sight while a share fills this.
    const roomShown = roomHere && (!focused || focused === ROOM);
    const { cols, rows } = tileLayout(shown.length + (roomShown ? 1 : 0), box.w, box.h - BAR);

    // A drag moves the player by its bar, or resizes it from a corner,
    // from where the pointer went down.
    function start(e, corner) {
        if (e.button !== 0) return;
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = { corner, x: e.clientX, y: e.clientY, box };
    }
    function move(e) {
        const d = drag.current;
        if (!d) return;
        const dx = e.clientX - d.x;
        const dy = e.clientY - d.y;
        setBox(d.corner ? resizeBox(d.box, d.corner, dx, dy, viewport()) : clampBox({ ...d.box, x: d.box.x + dx, y: d.box.y + dy }, viewport()));
    }
    function end() {
        if (!drag.current) return;
        drag.current = null;
        setBox((b) => {
            keepBox(b);
            return b;
        });
    }
    const handlers = { onPointerMove: move, onPointerUp: end, onPointerCancel: end };
    const hidden = tiles.length - shown.length + (roomHere && !roomShown ? 1 : 0);
    const name = (w) => (w.self ? 'Your screen' : `Watching ${w.label}`);
    const sharesTitle = shown.length === 1 ? name(shown[0])
        : `Watching ${watched.length === 1 ? watched[0].label : `${watched.length} shares`}${own.length ? ', and your screen' : ''}`;
    const title = !roomShown ? sharesTitle : !shown.length ? 'Watch together' : `Watch together, and ${tiles.length === 1 ? 'a share' : `${tiles.length} shares`}`;
    // Closing the player closes the room too, whose player it is.
    const close = () => {
        closePlayer();
        if (roomHere) openRoom(call, false);
    };
    // Minimizing keeps every share playing, out of sight. YouTube's player
    // may not play out of sight, so the room closes for the member first,
    // for the tab to open again, which a line says until they say not to.
    function minimize(quiet) {
        if (quiet) setMinimizeNote(false);
        if (roomHere) openRoom(call, false);
        minimizePlayer(callKey(call), roomHere);
        setAsking(false);
    }
    const askMinimize = () => (roomHere && minimizeNote() ? setAsking(true) : minimize(false));
    return (
        <>
            <section aria-label={tiles.length ? 'Screen shares' : 'Watch together'} data-minimized={minimized || undefined}
                class={`fixed z-40 rounded-box border border-base-300 bg-base-100 shadow-xl ${minimized ? 'hidden' : ''}`}
                style={{ left: `${box.x}px`, top: `${box.y}px`, width: `${box.w}px`, height: `${box.h}px` }}>
                {/* The corners round off what's inside, but not the handles,
                    which sit over them. */}
                <div class="flex h-full flex-col overflow-hidden rounded-box">
                    <div class="flex shrink-0 cursor-move touch-none select-none items-center gap-2 border-b border-base-300 bg-bar pl-3 pr-1"
                        style={{ height: `${BAR}px` }} onPointerDown={(e) => start(e, '')} {...handlers}>
                        <span class="min-w-0 flex-1 truncate text-sm font-medium">{title}</span>
                        {hidden > 0 && <span class="shrink-0 text-xs text-base-content/60">{hidden} more out of sight</span>}
                        {canPopOut() && (
                            <button type="button" class="btn btn-ghost btn-xs btn-square" title="Open the call in a window of its own" aria-label="Open the call in a window of its own"
                                data-player-window onPointerDown={(e) => e.stopPropagation()} onClick={openWindow}>
                                <WindowIcon />
                            </button>
                        )}
                        {blocks > 0 && (
                            <button type="button" class="btn btn-ghost btn-xs btn-square" title="Minimize" aria-label="Minimize" data-player-minimize
                                onPointerDown={(e) => e.stopPropagation()} onClick={askMinimize}>
                                <MinimizeIcon />
                            </button>
                        )}
                        <button type="button" class="btn btn-ghost btn-xs btn-square" title="Open the call" aria-label="Open the call" data-player-maximize
                            onPointerDown={(e) => e.stopPropagation()} onClick={() => nav().call(call.den, call.channel)}>
                            <MaximizeIcon />
                        </button>
                        <button type="button" class="btn btn-ghost btn-xs btn-square" title="Close the player"
                            aria-label={roomHere ? 'Close the player: close the room, stop watching every share, and hide your own'
                                : 'Close the player: stop watching every share, and hide your own'}
                            onPointerDown={(e) => e.stopPropagation()} onClick={close}>✕</button>
                    </div>
                    {blocked && <StatusText kind="warning" role="status" class="shrink-0 px-3 py-1">{BLOCKED}</StatusText>}
                    <div class="grid min-h-0 flex-1 gap-px bg-base-300"
                        style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`, gridTemplateRows: `repeat(${rows}, minmax(0, 1fr))` }}>
                        {roomHere && (
                            <RoomCell room={room} den={den} where="float" hidden={!roomShown} filled={focused === ROOM}
                                controls={{ fill: tiles.length ? { on: focused === ROOM, toggle: () => setFocus(focused === ROOM ? '' : ROOM) } : null }} />
                        )}
                        {tiles.map((w) => (
                            <Tile key={w.member} w={w} deafened={!!call?.deafened} hidden={!!focused && w.member !== focused} many={tiles.length + (roomHere ? 1 : 0) > 1}
                                focused={w.member === focused} onFocus={() => setFocus(w.member === focused ? '' : w.member)} />
                        ))}
                    </div>
                </div>
                {['nw', 'ne', 'sw', 'se'].map((corner) => (
                    <span key={corner} aria-hidden="true" onPointerDown={(e) => start(e, corner)} {...handlers}
                        class={`absolute z-10 h-3.5 w-3.5 touch-none ${corner.includes('n') ? '-top-px' : '-bottom-px'} ${corner.includes('w') ? '-left-px' : '-right-px'} ${corner === 'nw' || corner === 'se' ? 'cursor-nwse-resize' : 'cursor-nesw-resize'}`} />
                ))}
            </section>
            {asking && roomHere && <MinimizeRoom onMinimize={minimize} onClose={() => setAsking(false)} />}
        </>
    );
}

// MinimizeRoom says, before the player minimizes with the room in it,
// that the member leaves the room until they bring it back, with Don't
// show again.
function MinimizeRoom({ onMinimize, onClose }) {
    const [quiet, setQuiet] = useState(false);
    return (
        <Dialog title="Minimize watch together?" onClose={onClose} data-minimize-room="">
            <p class="text-sm">YouTube can't play while hidden, so you'll leave watch together until you open this window again.</p>
            <label class="label cursor-pointer justify-start gap-2 whitespace-normal">
                <input id="minimize-quiet" type="checkbox" class="checkbox checkbox-sm" checked={quiet} onChange={(e) => setQuiet(e.currentTarget.checked)} />
                <span class="text-sm text-base-content">Don't show again</span>
            </label>
            <Actions>
                <Button kind="primary" onClick={() => onMinimize(quiet)}>Minimize</Button>
                <Button kind="quiet" onClick={onClose}>Cancel</Button>
            </Actions>
        </Dialog>
    );
}

// MinimizeIcon is a window's minimize: a line across the button's middle,
// level with the ✕ beside it.
function MinimizeIcon() {
    return (
        <svg viewBox="0 0 16 16" class="h-3.5 w-3.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true">
            <path d="M3.5 8h9" />
        </svg>
    );
}

// MaximizeIcon is a window's maximize: a square.
function MaximizeIcon() {
    return (
        <svg viewBox="0 0 16 16" class="h-3.5 w-3.5" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
            <rect x="3.5" y="3.5" width="9" height="9" rx="1" />
        </svg>
    );
}

// DockedPlayer is the player on the phone layout: across the top of
// a text channel's pane, under the call's bar; above the frame's panes
// where no den's channel shows; or under a screen's call box; at
// the screen's width and the share's shape, up to half the screen's
// height. It shows one share at a time, the one the member last began to
// watch, with a button to the next; a tap on its picture plays it full
// screen, which the Android app's shell shows (onShowCustomView), and its
// ✕ stops watching it. While the call's pane is in its window, it shows
// nothing. The open room is one of those it shows, whose player stays
// while a share shows, out of sight, since a frame made again loads again.
export function DockedPlayer() {
    return <DockedPlayerOf {...useCall()} />;
}

// ROOM is the room's key among the players' shares, which no member's ID
// can be.
const ROOM = 'room';

// DockedPlayerOf is DockedPlayer, for the call's snapshot.
export function DockedPlayerOf({ call, watched, share, room, den }) {
    const callWindow = useCallWindow();
    const narrow = useNarrow();
    const pane = usePaneShown();
    const { open } = useRoomView(call);
    const roomHere = roomPlace({ open: open && !!den?.watch, win: !!callWindow, pane, narrow }) === 'docked';
    const [shown, setShown] = useState('');
    const [sizes, setSizes] = useState({});
    const known = useRef([]);
    const tiles = tilesOf(watched, share);
    const keys = [...tiles.map((w) => w.member), ...(roomHere ? [ROOM] : [])];
    const at = dockedShown(keys, known.current, shown);
    useEffect(() => {
        known.current = keys;
        if (at !== shown) setShown(at);
    }, [keys.join(' ')]);
    if (callWindow || !keys.length) return null;
    const w = tiles.find((t) => t.member === at);
    const [width, height] = (w && sizes[w.member]) || [16, 9];
    const place = keys.length > 1 ? `${keys.indexOf(at) + 1}/${keys.length}` : '';
    const onNext = () => setShown(nextShown(keys, at));
    return (
        <section aria-label={w ? 'Screen shares' : 'Watch together'} data-docked class="w-full shrink-0 bg-black"
            style={w ? { aspectRatio: `${width} / ${height}`, maxHeight: '50vh' } : undefined}>
            {roomHere && <DockedRoom call={call} room={room} den={den} hidden={!!w} place={w ? '' : place} onNext={onNext} />}
            {w && (
                <Tile key={w.member} w={w} deafened={!!call?.deafened} docked place={place} onNext={onNext}
                    onSize={(x, y) => x > 0 && y > 0 && setSizes((s) => ({ ...s, [w.member]: [x, y] }))} />
            )}
        </section>
    );
}

// DockedRoom is the room in the docked player: a bar that names it, with
// the next of the player's shares, place, and a ✕ that closes the room,
// over its player at the screen's width.
function DockedRoom({ call, room, den, hidden, place, onNext }) {
    const button = 'flex h-6 shrink-0 items-center justify-center rounded px-1.5 text-xs hover:bg-white/20';
    return (
        <div class={`flex flex-col ${hidden ? 'hidden' : ''}`}>
            <div class="flex h-8 items-center gap-1 px-2 text-white">
                <span class="min-w-0 flex-1 truncate text-xs">Watch together</span>
                {place && (
                    <button type="button" class={`${button} gap-0.5 tabular-nums`} onClick={onNext} aria-label={`The next share: this is ${place.replace('/', ' of ')}`}>
                        {place} <span aria-hidden="true">›</span>
                    </button>
                )}
                <button type="button" class={`${button} w-6 px-0`} title="Close the room" aria-label="Close the room" onClick={() => openRoom(call, false)}>✕</button>
            </div>
            <div class="flex w-full" style={{ aspectRatio: '16 / 9', maxHeight: 'calc(50vh - 2rem)' }}>
                <RoomCell room={room} den={den} where="docked" />
            </div>
        </div>
    );
}

// Tile plays one share: its picture, its sound at the member's level here,
// and controls of the page's own that show on hover or focus. The member's
// own share shows without sound, and its ✕ hides it, while they go on
// sharing. doc is the document the tile shows in: the page's, or the
// call's window's. docked has it fill the docked player, where a tap on the
// picture plays it full screen and, of several, place says which it is,
// with a button to the next; and it says its share's size through onSize.
export function Tile({ w, deafened, hidden, many, focused, onFocus, doc = document, docked, place, onNext, onSize }) {
    const frame = useRef(null);
    const video = useRef(null);
    const [playing, setPlaying] = useState(false);
    const [full, setFull] = useState(false);
    const [blocked, setBlocked] = useState(false);
    useEffect(() => {
        const el = video.current;
        el.srcObject = w.stream || null;
        setPlaying(false);
        // Another window may not play with sound until it's clicked.
        if (w.stream) el.play().then(() => setBlocked(false), (e) => setBlocked(doc !== document && e?.name === 'NotAllowedError'));
    }, [w.stream]);
    useEffect(() => {
        const el = video.current;
        el.volume = w.volume;
        el.muted = w.self || deafened || !!w.blocked || w.volume === 0;
    }, [w.volume, w.self, w.blocked, deafened]);
    useEffect(() => {
        const id = speakerID();
        if (id && video.current.setSinkId) video.current.setSinkId(id).catch(() => {});
        const onFull = () => setFull(doc.fullscreenElement === frame.current);
        doc.addEventListener('fullscreenchange', onFull);
        return () => doc.removeEventListener('fullscreenchange', onFull);
    }, []);
    // The page's layout holds while its share plays full screen.
    function toggleFull() {
        if (doc.fullscreenElement) {
            doc.exitFullscreen().catch(() => {});
            return;
        }
        if (doc === document) holdLayout(true);
        frame.current.requestFullscreen().catch(() => doc === document && holdLayout(false));
    }
    function play() {
        video.current.play().then(() => setBlocked(false), () => {});
    }
    const silent = deafened || w.blocked || w.volume === 0;
    const button = 'flex h-6 w-6 shrink-0 items-center justify-center rounded hover:bg-white/20';
    const sized = (e) => onSize?.(e.currentTarget.videoWidth, e.currentTarget.videoHeight);
    return (
        <div ref={frame} class={`group relative min-h-0 min-w-0 bg-black ${hidden ? 'hidden' : ''} ${focused ? 'col-span-full row-span-full' : ''} ${docked ? 'h-full w-full' : ''}`}>
            {/* A click makes one share of several fill the player, and
                another puts it back; docked, it plays it full screen. */}
            <video ref={video} class={`h-full w-full object-contain ${many || docked ? 'cursor-pointer' : ''}`} autoplay playsinline muted={w.self}
                aria-label={w.self ? w.label : `${w.label}'s screen`} onPlaying={() => setPlaying(true)} onLoadedMetadata={sized} onResize={sized}
                onClick={() => (docked ? toggleFull() : many && onFocus())} />
            {!playing && !blocked && (
                <span class="pointer-events-none absolute inset-0 flex items-center justify-center gap-2 p-2 text-center text-xs text-white/70">
                    <span class="loading loading-spinner loading-xs"></span>
                    {w.self ? 'Waiting for your screen' : `Waiting for ${w.label}'s screen`}
                </span>
            )}
            {blocked && (
                <span class="absolute inset-0 flex items-center justify-center p-2">
                    <Button onClick={play}>Play {w.label}'s screen</Button>
                </span>
            )}
            {/* A touch screen, which has no hover, always shows them. */}
            <div class="absolute inset-x-0 bottom-0 flex items-center gap-1 bg-linear-to-t from-black/70 to-transparent px-1 pb-1 pt-5 text-white opacity-0 transition-opacity group-hover:opacity-100 group-has-[:focus-visible]:opacity-100 pointer-coarse:opacity-100">
                <span class="min-w-0 flex-1 truncate px-1 text-xs">{w.label}</span>
                <div class={`group/volume relative shrink-0 ${w.self ? 'hidden' : 'flex'}`}>
                    <button type="button" class={button} onClick={() => toggleShareMute(w.member)} disabled={deafened || w.blocked}
                        title={deafened ? 'Deafened: you hear nothing of the call' : w.blocked ? "Blocked: you don't hear them" : silent ? 'Unmute' : 'Mute'} aria-label={silent ? 'Unmute' : 'Mute'}>
                        <SoundIcon muted={silent} />
                    </button>
                    <div class={`absolute bottom-full left-1/2 hidden -translate-x-1/2 pb-1 ${w.blocked ? '' : 'group-focus-within/volume:flex group-hover/volume:flex'}`}>
                        <div class="flex rounded bg-black/70 px-1 py-2">
                            <input type="range" class="h-16 w-6 cursor-pointer accent-white [direction:rtl] [writing-mode:vertical-lr]" min="0" max="1"
                                step="0.05" value={w.volume} onInput={(e) => setShareVolume(w.member, Number(e.currentTarget.value))}
                                aria-label={`Volume of ${w.label}'s share`} aria-orientation="vertical" aria-valuetext={`${Math.round(w.volume * 100)}%`} />
                        </div>
                    </div>
                </div>
                {place && (
                    <button type="button" class={`${button} w-auto gap-0.5 px-1.5 text-xs tabular-nums`} onClick={onNext}
                        aria-label={`The next share: this is ${place.replace('/', ' of ')}`}>
                        {place} <span aria-hidden="true">›</span>
                    </button>
                )}
                {doc.fullscreenEnabled && (
                    <button type="button" class={button} onClick={toggleFull} title={full ? 'Exit full screen' : 'Full screen'}
                        aria-label={full ? 'Exit full screen' : 'Full screen'}>
                        <FullIcon full={full} />
                    </button>
                )}
                {w.self ? (
                    <button type="button" class={button} onClick={() => setPreview(false)} title="Hide your screen. You go on sharing it."
                        aria-label="Hide your screen">
                        ✕
                    </button>
                ) : (
                    <button type="button" class={button} onClick={() => unwatchShare(w.member)} title="Stop watching"
                        aria-label={`Stop watching ${w.label}'s screen`}>
                        ✕
                    </button>
                )}
            </div>
        </div>
    );
}

// WindowIcon is a window with an arrow going out of it, for the call's.
export function WindowIcon() {
    return (
        <svg viewBox="0 0 16 16" class="h-3.5 w-3.5" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" aria-hidden="true">
            <path d="M7 3H3.5A1 1 0 0 0 2.5 4v8.5a1 1 0 0 0 1 1H12a1 1 0 0 0 1-1V9" />
            <path d="M9.5 2.5h4v4M13.5 2.5 8 8" />
        </svg>
    );
}

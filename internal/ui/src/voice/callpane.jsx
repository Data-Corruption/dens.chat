// The call's pane: the voice channel of the page's call, in the main pane.
// Its header says where the call is, how it stands while it isn't
// connected, its lock and its length; each member is a tile that rings as
// they talk, with their marks and their menu; a share is a tile marked
// LIVE until the member watches it, which puts it on the stage, the
// members' tiles in a row under it, which Members, at the foot's left
// edge, hides and shows; and the call's controls stand along its foot,
// labeled, in a row of their own, centred with Members there or not.
// Where the den keeps rooms, the room to watch YouTube together is a tile
// too while it's closed, and open, its player takes the stage beside the
// shares, its queue's panel on the right, or a sheet on the phone layout.
// The pane can move to a window of its own, which leaves to the main page
// the menus, dialogs and profiles, share and the notices, while the main
// pane's place says where it went.

import { render } from 'preact';
import { useContext, useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { Avatar, DenContext } from '../ui/avatar.jsx';
import { CallLength } from './calltimer.jsx';
import { CallLock } from './calllock.jsx';
import { Button, StatusText } from '../ui/components.jsx';
import { Name } from '../appearance/names.jsx';
import { AwayIcon, ChevronIcon, CogIcon, LockIcon, PlayIcon, ShieldIcon, SpeakerIcon, TagIcon } from '../ui/icons.jsx';
import { ownsMenu, rightClick, underOf } from '../ui/menus.jsx';
import { useNarrow } from '../core/nav.js';
import { RoleMark } from '../people.jsx';
import { canPopOut, canShare } from '../core/platform.js';
import { openSettings } from '../ui/dialogs.js';
import { isBlocked } from '../chat/blocked.js';
import { useDen } from '../chat/denstore.js';
import { closeCallWindow, openCallWindow, useCallWindow } from './popout.js';
import { GAP, ROW_ROOM, paneLayout, showMembers, shownCall, useMembersShown, usePaneShown } from './pane.js';
import { Tile, WindowIcon, tilesOf } from './player.jsx';
import { SoundboardButton } from './soundboard.jsx';
import { RoomCell, RoomPanel, RoomSaid, RoomSheet, RoomTile, RoomWire, openRoom, roomPlace, showPanel, useRoomView } from './roomview.jsx';
import { useStaffMarks } from '../ui/staffmarks.js';
import { createPress, useCoarse, useHoldsButton } from '../core/touch.js';
import {
    HeadphonesIcon, LeaveIcon, MemberMarks, MicIcon, MicLevel, MutedHint, ScreenIcon, notices, setFoot, shareWhy, useCall, useMemberMenu,
} from './voice.jsx';
import {
    byName, deafenedRings, leaveCall, rings, setAway, setDeafened, setMuted, setPreview, startShare, stopShare, volumeIn, watchShare,
} from './voice.js';

// WORDS says how a call stands while it isn't connected, in the header.
const WORDS = { joining: 'Joining…', connecting: 'Connecting…', reconnecting: 'Reconnecting…' };
// ROOM is the room's key among what fills the stage, which no member's ID
// can be.
const ROOM = 'room';
// BLOCKED says why the call's window didn't open, for a while.
export const BLOCKED = "This browser didn't open the window: allow pop-ups for Dens, and try again.";

// CallPane is the pane of the page's call, in channel: view is the den's,
// members its members by ID, and staffMuted whether staff muted this
// member. lead is what starts the header, the phone layout's way to the
// list. A member's name opens their profile through onProfile; moving
// gives staff Move to in a member's menu, as the list's rows do. While the
// pane is in its window, a line holds its place.
export function CallPane(props) {
    const state = useCall();
    const win = useCallWindow();
    if (!state.call) return null;
    if (win) return <CallWindowed lead={props.lead} />;
    return <Pane {...props} {...state} />;
}

// CallWindowed holds the pane's place while it's in its window: a line
// saying so, after lead, and a button that brings it back.
export function CallWindowed({ lead }) {
    return (
        <div class="flex min-h-12 items-center gap-2 border-b border-base-300 px-4 py-2 text-sm" data-call-windowed>
            {lead}
            <span class="min-w-0 flex-1">The call is in a window of its own</span>
            <Button size="xs" onClick={closeCallWindow}>Bring it back</Button>
        </div>
    );
}

// drawCall draws the call's pane into win, the call's window, as a root of
// its own, and returns what takes it away.
function drawCall(win) {
    const body = win.document.body;
    render(<WindowPane win={win} />, body);
    return () => render(null, body);
}

// useOpenWindow gives a button what opens the call's window, and whether
// the browser just refused it, for the button's own place to say.
export function useOpenWindow() {
    const [blocked, setBlocked] = useState(false);
    useEffect(() => {
        if (!blocked) return undefined;
        const t = setTimeout(() => setBlocked(false), 6000);
        return () => clearTimeout(t);
    }, [blocked]);
    return [blocked, () => !openCallWindow(drawCall) && setBlocked(true)];
}

// WindowPane is the pane in the call's window. No den's page is around it
// there, so it follows the page's call from the store, into the channel
// and den a move takes it to, keeping what it drew while the store has
// none of it, and gives its pictures their den.
function WindowPane({ win }) {
    const state = useCall();
    const denID = state.call?.den || '';
    const { view: stored } = useDen(denID);
    const kept = useRef(null);
    kept.current = shownCall(kept.current, stored, state.call);
    if (!kept.current) return null;
    const { view, channel } = kept.current;
    const mine = (view.calls || []).find((c) => c.channel_id === channel.id);
    const staffMuted = !!mine?.members.find((m) => m.id === view.me.id)?.staff_muted;
    return (
        <DenContext.Provider value={denID}>
            <Pane key={denID} denID={denID} view={view} members={new Map(view.members.map((m) => [m.id, m]))} channel={channel}
                staffMuted={staffMuted} win={win} {...state} />
        </DenContext.Provider>
    );
}

// observer is a ResizeObserver of the window el is in: the page's delivers
// with the page's rendering, which stops while the page is hidden.
function observer(el, fn) {
    return new el.ownerDocument.defaultView.ResizeObserver(fn);
}

// Pane is the call's pane while the page's call is known, so what measures
// it finds it from its first render. win is the call's window, where the
// pane draws in it.
export function Pane({ denID, view, members, channel, staffMuted, lead, onProfile, onBlock, moving, win, call, notice, speaking, sounding, volumes, share, shareNotice, watched, den, board, room, roomSaid }) {
    const narrow = useNarrow();
    const holds = useHoldsButton();
    const area = useRef(null);
    const foot = useRef(null);
    const [size, setSize] = useState({ w: 0, h: 0 });
    const [focus, setFocus] = useState('');
    const [blocked, openWindow] = useOpenWindow();
    const paneShown = usePaneShown();
    const membersShown = useMembersShown();
    const wire = useContext(RoomWire);
    const roomView = useRoomView(call);
    const me = view.me;
    // A change to the voice settings tells the call's listeners, so the
    // rings follow it at once.
    const ringsDeafened = deafenedRings();
    const menu = useMemberMenu({ denID, members, me, volumes, moving, blocked: view.blocked, onBlock });
    useLayoutEffect(() => {
        const el = area.current;
        // Less its padding, 8 pixels a side.
        const measure = () => setSize({ w: Math.max(0, el.clientWidth - 16), h: Math.max(0, el.clientHeight - 16) });
        measure();
        const watch = observer(el, measure);
        watch.observe(el);
        return () => watch.disconnect();
    }, []);
    // The call's button floats above the foot, as above the composer; it
    // floats over the main page alone, which the call's window isn't.
    useEffect(() => {
        if (win) return undefined;
        const el = foot.current;
        const watch = observer(el, () => setFoot(el.offsetHeight));
        watch.observe(el);
        setFoot(el.offsetHeight);
        return () => {
            watch.disconnect();
            setFoot(0);
        };
    }, []);
    // spare is how far from the foot's left edge the last line of the
    // row's buttons starts, which is what Members, standing there, has to
    // itself, in rem, as the classes both stand by are. It's read at each
    // draw, since a button's label changes its width.
    const row = useRef(null);
    const [spare, setSpare] = useState(0);
    useLayoutEffect(() => {
        const keys = [...(row.current?.childNodes || [])].filter((k) => k.nodeType === 1).map((k) => k.getBoundingClientRect());
        const last = keys[keys.length - 1];
        if (!last) return;
        // Where the row wraps, its last line is what stands level with its
        // last button; a pane that isn't shown has no boxes, and no room.
        const first = keys.find((k) => k.bottom > last.top) || last;
        const doc = foot.current.ownerDocument;
        const rem = parseFloat(doc.defaultView.getComputedStyle?.(doc.documentElement).fontSize) || 16;
        setSpare(Math.floor(first.left - foot.current.getBoundingClientRect().left) / rem);
    });
    const mine = (view.calls || []).find((c) => c.channel_id === channel.id);
    const inIt = byName(mine?.members || [], members);
    // The stage holds the shares watched, and the member's own while they
    // show it; the rest are tiles, a share's beside its member's.
    const stage = tilesOf(watched, share);
    const staged = new Set(stage.map((w) => (w.self ? me.id : w.member)));
    const shares = inIt.filter((m) => m.sharing && !staged.has(m.id) && (m.id !== me.id || share?.status === 'live'));
    // The room, where the den keeps rooms: a tile while it's closed; open,
    // its player is on this stage while it shows here, the page's or the
    // window's, with its queue's panel beside it where the member shows it,
    // or on the phone layout in a sheet.
    const watch = !!den?.watch;
    const roomOpen = watch && roomView.open;
    const roomHere = roomPlace({ open: roomOpen, win: !!win, pane: paneShown, narrow }) === (win ? 'window' : 'stage');
    const sheet = narrow && !win;
    const panel = roomHere && roomView.panel;
    // The call's button floats over the main page's foot, where the
    // members' row keeps it off the stage, so there the row stays.
    const hides = !!win || !holds;
    const layout = paneLayout(inIt.length + shares.length + (watch && !roomOpen ? 1 : 0), stage.length + (roomHere ? 1 : 0), size.w, size.h,
        panel && !sheet, membersShown || !hides);
    // A click on a share fills the stage with it; the room, whose player
    // takes clicks as YouTube's, fills it from its bar, until it or the
    // shares leave the stage.
    const filling = roomHere && stage.length > 0;
    const focused = focus === ROOM ? (filling ? ROOM : '') : stage.some((w) => w.member === focus) ? focus : '';
    useEffect(() => {
        if (focus === ROOM && !filling) setFocus('');
    }, [focus, filling]);
    // A tile's menu opens at the pane's level, placed within the window, so
    // the row of tiles under a stage, which scrolls, doesn't clip it.
    const menuOf = !win && menu.menu && inIt.find((m) => m.id === menu.menu.id && m.id !== me.id);
    // On the phone layout the block is off screen, so the pane says what
    // it would. The call's window says none of it: the page's block does,
    // and what a notice opens opens there.
    const lines = narrow && !win ? notices(call, notice, denID, staffMuted, shareNotice, holds) : [];
    // The room's notices stand in its panel, or in the pane's foot while
    // the panel is hidden.
    if (roomHere && !panel && (roomSaid || roomView.passed)) {
        lines.push(<RoomSaid key="room" said={roomSaid} passed={roomView.passed} channels={view.channels.filter((c) => c.kind === 'text')} />);
    }
    const queuePanel = panel && (
        <RoomPanel room={room} roomSaid={roomSaid} passed={roomView.passed} den={den} view={view} sheet={sheet}
            style={sheet ? undefined : { width: `${layout.stage?.drawer || 0}px` }} />
    );
    const controls = {
        queue: { open: panel, toggle: () => showPanel(!panel) },
        fill: stage.length ? { on: focused === ROOM, toggle: () => setFocus(focused === ROOM ? '' : ROOM) } : null,
        close: () => openRoom(call, false, wire),
    };
    const box = { width: `${layout.tiles.w}px`, height: `${layout.tiles.h}px` };
    const tiles = (
        <>
            {watch && !roomOpen && <RoomTile call={call} room={room} box={box} />}
            {inIt.map((m) => (
                <MemberTile key={m.id} m={m} member={members.get(m.id)} me={me} box={box} big={layout.tiles.h >= 132} watching={!!room?.viewers?.includes(m.id)}
                    blocked={isBlocked(view, m.id)} talking={!isBlocked(view, m.id) && rings(m, me.id, speaking, sounding, !!call.deafened, ringsDeafened)} identities={view.keeps_identities ? view.identities : null}
                    mutedHere={volumeIn(volumes || {}, denID, m.id) === 0} since={call.since} menu={win ? null : menu} onProfile={win ? null : onProfile} />
            ))}
            {shares.map((m) => <ShareTile key={`share-${m.id}`} m={m} name={members.get(m.id)?.display_name || 'Someone'} mine={m.id === me.id} box={box} />)}
        </>
    );
    return (
        <section class="relative flex min-h-0 flex-1 flex-col" aria-label={`${channel.name}, the call`} data-call-pane={channel.id}>
            <header class="flex min-h-12 items-center gap-2 border-b border-base-300 px-4 py-2">
                {lead}
                <span class="flex min-w-0 items-center gap-1 font-semibold">
                    <span class={call.status === 'connected' ? 'text-success' : 'text-warning'}><SpeakerIcon size="h-4 w-4" /></span>
                    <span class="truncate">{channel.name}</span>
                    {channel.staff_only && <ShieldIcon />}
                    {channel.role_ids?.length > 0 && <TagIcon />}
                </span>
                {WORDS[call.status] && <span role="status" class="shrink-0 text-sm text-warning" data-call-pane-status>{WORDS[call.status]}</span>}
                {win ? <LockMark call={call} /> : <CallLock call={call} den={den} />}
                <span class="flex-1"></span>
                <span class="relative shrink-0"><CallLength call={mine} where="pane-" /></span>
                {!win && canPopOut() && (
                    <button type="button" class="btn btn-ghost btn-xs btn-square relative shrink-0 touch-room" data-call-window
                        aria-label="Open the call in a window of its own" title="Open in a window of its own" onClick={openWindow}>
                        <WindowIcon />
                    </button>
                )}
            </header>
            {blocked && <StatusText kind="warning" role="status" class="px-4 pt-2">{BLOCKED}</StatusText>}
            <div ref={area} class={`min-h-0 flex-1 p-2 ${layout.stage ? 'flex flex-col overflow-hidden' : 'overflow-y-auto'}`}>
                {layout.stage && (
                    <div class="flex shrink-0" style={{ height: `${layout.stage.height}px`, gap: `${GAP}px` }}>
                        <div class="grid min-w-0 flex-1 gap-1 overflow-hidden rounded-box bg-base-300" data-call-stage
                            style={{ gridTemplateColumns: `repeat(${layout.stage.cols}, minmax(0, 1fr))`, gridTemplateRows: `repeat(${layout.stage.rows}, minmax(0, 1fr))` }}>
                            {roomHere && <RoomCell room={room} den={den} where={win ? 'window' : 'stage'} hidden={!!focused && focused !== ROOM}
                                filled={focused === ROOM} controls={controls} />}
                            {stage.map((w) => (
                                <Tile key={w.member} w={w} deafened={!!call.deafened} hidden={!!focused && w.member !== focused} many={stage.length + (roomHere ? 1 : 0) > 1}
                                    focused={w.member === focused} onFocus={() => setFocus(w.member === focused ? '' : w.member)} doc={win?.document} />
                            ))}
                        </div>
                        {!sheet && queuePanel}
                    </div>
                )}
                {layout.stage ? !layout.tiles.hidden && (
                    <div class="flex shrink-0 items-start overflow-x-auto"
                        style={{ gap: `${GAP}px`, marginTop: `${GAP}px`, height: `${ROW_ROOM}px`, justifyContent: 'safe center' }}
                        data-call-tiles>
                        {tiles}
                    </div>
                ) : (
                    <div class="grid content-center justify-center" style={{ gap: `${GAP}px`, minHeight: '100%', gridTemplateColumns: `repeat(${layout.tiles.cols}, ${layout.tiles.w}px)` }}
                        data-call-tiles>
                        {tiles}
                    </div>
                )}
            </div>
            {menuOf && menu.render(menuOf)}
            {sheet && queuePanel && <RoomSheet onClose={() => showPanel(false)}>{queuePanel}</RoomSheet>}
            {!win && menu.error && <StatusText kind="error" role="alert" class="px-4">{menu.error}</StatusText>}
            {/* The controls' row ends the foot, which ends the pane, and
                Members is no part of its layout, so the row stands where it
                did as a stage comes and goes, at any width. */}
            <div ref={foot} class="relative shrink-0 border-t border-base-300 bg-bar">
                {lines.length > 0 && <div class="flex flex-col gap-1 px-4 pt-2 text-xs">{lines}</div>}
                {layout.stage && hides && <Members spare={spare} shown={membersShown} />}
                <Foot row={row} call={call} share={share} den={den} board={board} sounding={sounding} win={win} />
            </div>
        </section>
    );
}

// LockMark is the lock in the call's window, which opens nothing there:
// its dialog would draw in the window but hear Escape and Back in the
// main page, whose block has the lock that opens it.
function LockMark({ call }) {
    // Until the page knows whether the den seals its calls, it says nothing.
    if (call.sealed === undefined) return null;
    const label = call.sealed ? 'The call is end-to-end encrypted' : "The call isn't end-to-end encrypted: this den runs an older Dens";
    return (
        <span role="img" class={`flex shrink-0 ${call.sealed ? 'text-base-content/60' : 'text-warning'}`} aria-label={label} title={label}
            data-call-lock={call.sealed ? 'sealed' : 'open'}>
            <LockIcon open={!call.sealed} />
        </span>
    );
}

// MemberTile is a member of the call: their picture, ringed while they
// talk, their name in its style, and their marks. Everyone else's has a ⋯
// for their menu, which a right click opens at the pointer, and a long
// press on a touch screen; the pane draws the menu. In the call's window
// there's no menu, and their name opens no profile.
function MemberTile({ m, member, me, box, big, talking, blocked, watching, mutedHere, identities, since, menu, onProfile }) {
    const touch = useCoarse();
    const marks = useStaffMarks();
    const press = useRef(null);
    const other = m.id !== me.id;
    press.current ||= createPress({ onLong: (e) => menu?.setMenu({ id: m.id, at: { x: e.clientX, y: e.clientY } }) });
    // The click a long press may be followed by goes nowhere.
    useEffect(() => {
        if (!menu) return undefined;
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
    const name = member?.display_name || 'Unknown member';
    const open = menu?.menu?.id === m.id;
    const opens = !other || !menu ? {} : touch ? {
        onPointerDown: (e) => press.current.down(e),
        onPointerMove: (e) => press.current.move(e),
        onPointerUp: () => press.current.up(),
        onPointerCancel: () => press.current.cancel(),
        onContextMenu: (e) => e.preventDefault(),
    } : {
        onContextMenu: (e) => {
            if (!ownsMenu(e.target, getSelection(), e.currentTarget)) return;
            e.preventDefault();
            menu.setMenu({ id: m.id, at: rightClick(e, e.currentTarget) || underOf(e.currentTarget) });
        },
    };
    const face = (
        <>
            <span class={`inline-flex shrink-0 rounded-full ring-offset-base-200 ${big ? 'ring-4 ring-offset-2' : 'ring-2 ring-offset-1'} ${talking ? 'ring-success' : 'ring-transparent'}`}>
                <Avatar member={member || { id: m.id }} size={big ? 'lg' : 'md'} />
            </span>
            <span class="flex min-w-0 max-w-full items-center gap-1">
                <Name member={member} class="truncate font-medium" />
                {marks && <RoleMark role={member?.role} />}
            </span>
        </>
    );
    return (
        <div class="group relative flex shrink-0 flex-col items-center justify-center gap-1.5 rounded-box bg-base-200 p-2 text-sm" style={box}
            data-call-tile={m.id} data-talking={talking || undefined} {...opens}>
            {onProfile ? (
                <button type="button" class="flex min-w-0 max-w-full flex-col items-center gap-1.5 rounded disabled:cursor-default" disabled={!member}
                    onClick={(e) => onProfile(member, e.currentTarget)}>
                    {face}
                </button>
            ) : (
                <span class="flex min-w-0 max-w-full flex-col items-center gap-1.5">{face}</span>
            )}
            {talking && <span class="sr-only">speaking</span>}
            <span class="flex min-h-4 items-center gap-1 text-base-content/70">
                <MemberMarks m={m} name={name} other={other} identities={identities} since={since} where="tile-" mutedHere={mutedHere} blocked={blocked} />
                {watching && (
                    <span role="img" class="flex" aria-label="watching together" title="Watching together" data-watching>
                        <PlayIcon size="h-3.5 w-3.5" />
                    </span>
                )}
            </span>
            {other && menu && (
                <button type="button" class="btn btn-ghost btn-xs absolute right-1 top-1 opacity-0 touch-room focus:opacity-100 group-hover:opacity-100 pointer-coarse:opacity-100"
                    data-call-menu aria-label={`Options for ${name} in the call`} aria-haspopup="menu" aria-expanded={open}
                    onClick={(e) => menu.setMenu(open ? null : { id: m.id, at: underOf(e.currentTarget) })}>⋯</button>
            )}
        </div>
    );
}

// ShareTile is a share nobody here watches yet, marked LIVE: a click
// watches it, which counts against its viewers and the den's upload, or
// for the member's own, shows it.
function ShareTile({ m, name, mine, box }) {
    const what = mine ? 'Show your screen' : `Watch ${name}'s screen`;
    return (
        <button type="button" class="flex shrink-0 flex-col items-center justify-center gap-1.5 rounded-box bg-neutral p-2 text-sm text-neutral-content hover:brightness-110"
            style={box} aria-label={what} title={what} data-share-tile={m.id} onClick={() => (mine ? setPreview(true) : watchShare(m.id, name))}>
            <span class="badge badge-error badge-sm font-semibold">LIVE</span>
            <span class="max-w-full truncate">{mine ? 'Your screen' : `${name}'s screen`}</span>
            <span class="text-xs opacity-70">{mine ? 'Show' : 'Watch'}</span>
        </button>
    );
}

// MEMBERS_WORD and MEMBERS_ICON are how much Members takes from the
// foot's left edge, in rem, by its classes: left-2, its button, which
// with its word is as wide as min-w-16 or its label within px-2 makes it,
// 5 at most, and without it w-12, and a gap-1 before the row.
const MEMBERS_WORD = 0.5 + 5 + 0.25;
const MEMBERS_ICON = 0.5 + 3 + 0.25;

// Members hides and shows the members' row under a stage. It stands
// against the foot's left edge, level with the last line of the row's
// buttons and out of the row's layout, in what that line leaves it,
// spare: with its word, or with less its icon alone; and with less than
// that on a line of its own over the row, in front of nothing.
function Members({ spare, shown }) {
    const act = { title: shown ? 'Hide members' : 'Show members', 'aria-pressed': shown, 'data-call-members': true, onClick: () => showMembers(!shown) };
    if (spare < MEMBERS_ICON) {
        return (
            <div class="flex px-2 pt-2">
                <button type="button" class="btn btn-ghost btn-xs gap-1 font-normal" aria-label="Members" {...act}>
                    <ChevronIcon down={shown} size="h-3.5 w-3.5" />
                    <span aria-hidden="true">Members</span>
                </button>
            </div>
        );
    }
    return <FootButton label="Members" wordless={spare < MEMBERS_WORD} class="absolute bottom-2 left-2" {...act}><ChevronIcon down={shown} /></FootButton>;
}

// Foot holds the call's controls, labeled: share, where the browser can,
// mute, deafen, Away, where the den keeps it, the soundboard, where the
// den has one, the voice settings and leave. The call's window, win,
// leaves share to the main page, with the soundboard and the voice
// settings: asked from the window, the browser's picker offers the main
// page's tab, every den in it. row takes the row's element.
function Foot({ row, call, share, den, board, sounding, win }) {
    const shareWait = call.status === 'joining' ? 'Joining the call' : shareWhy(call, den);
    return (
        <div ref={row} class="flex flex-wrap items-center justify-center gap-1 px-2 py-2" role="group" aria-label="The call's controls" data-call-foot>
            {!win && canShare() && (share ? (
                <FootButton label="Stop sharing" aria-label="Stop sharing your screen" pressed onClick={stopShare}><ScreenIcon on /></FootButton>
            ) : (
                <FootButton label="Share" aria-label="Share your screen" title={shareWait || 'Share your screen, a window or a tab with the call'}
                    disabled={!!shareWait} onClick={startShare}>
                    <ScreenIcon />
                </FootButton>
            ))}
            <span class="relative inline-flex">
                <FootButton label={call.muted ? 'Unmute' : 'Mute'} pressed={call.muted} danger={call.muted} class="relative" onClick={() => setMuted(!call.muted)}>
                    <MicLevel />
                    <span class="relative"><MicIcon off={call.muted} size="h-[18px] w-[18px]" /></span>
                </FootButton>
                <MutedHint up />
            </span>
            <FootButton label={call.deafened ? 'Undeafen' : 'Deafen'} pressed={call.deafened} danger={call.deafened} onClick={() => setDeafened(!call.deafened)}>
                <HeadphonesIcon off={call.deafened} size="h-[18px] w-[18px]" />
            </FootButton>
            {den?.away && (
                <FootButton label="Away" pressed={!!call.away} title={call.away ? "You're away. Click when you're back." : 'Mutes you, and shows you away to the call'}
                    data-away-button="pane" onClick={() => setAway(!call.away)}>
                    <AwayIcon />
                </FootButton>
            )}
            {!win && <SoundboardButton call={call} den={den} board={board} sounding={sounding} where="pane" />}
            {!win && <FootButton label="Voice settings" onClick={() => openSettings('voice')}><CogIcon /></FootButton>}
            <FootButton label="Leave" aria-label="Leave the call" danger onClick={leaveCall}><LeaveIcon /></FootButton>
        </div>
    );
}

// FootButton is one of the foot's buttons: its icon over its label, and
// named as the block's button that does the same; wordless, its icon
// alone, named and titled the same. class places it.
export function FootButton({ label, title, pressed, danger, disabled, wordless, onClick, children, class: place = '', ...rest }) {
    const color = danger ? 'text-error' : pressed ? 'text-success' : '';
    const name = rest['aria-label'] || label;
    return (
        <button type="button" class={`btn btn-ghost h-auto min-h-12 ${wordless ? 'w-12' : 'min-w-16'} flex-col gap-0.5 px-2 py-1 text-xs font-normal ${color} ${place}`}
            aria-pressed={pressed === undefined ? undefined : !!pressed} title={title || name} disabled={disabled} onClick={onClick} {...rest} aria-label={name}>
            {children}
            {!wordless && <span class="relative" aria-hidden="true">{label}</span>}
        </button>
    );
}

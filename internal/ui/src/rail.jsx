// The rail: the DMs slot, a tile a den and Add a den, down the list pane's
// left edge, drawn from the dens list alone, so it's up before any den's
// state is. A tile's click only switches to its den, and the slot's to the
// DMs place, on a wide window at the conversation last open there. What a
// tile shows, an icon or two letters, is the den's own choosing and proof
// of nothing: its label, its tip and its menu's head give the den's name
// and its address's host, as text, the host apart from the name wherever
// it's drawn. Tab stops at each of its stops, and the arrow keys move
// along them too. A tile dragged with a mouse, or moved by its menu, goes
// where it's put, an order this install keeps. Appearance chooses the slot's colours and its sign, and
// whether a tile shows its den's calls.

import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { SIGN_D, SIGN_MESSAGE, slotPaint, useSlot, useTileCalls } from './appearance/rail.js';
import { api } from './core/api.js';
import { DRAG_DEN, denDrop, denMoves } from './core/drag.js';
import { GONE, REOPENS, conversationOf, forgetConversation, keptConversation, reopening } from './core/lastplace.js';
import { nav, pathOf } from './core/nav.js';
import { markD } from './core/platform.js';
import { hostOf, railStep, shownCount, slotCount, tileCalls, tileIcon, tileLabel, tileLetters, tileMarks, tileMenu, tileState, whoThere } from './core/tile.js';
import { useRowMenu } from './chat/chat.jsx';
import { dens as denStore, useDen } from './chat/denstore.js';
import { forgetDen } from './chat/drafts.js';
import { MarkGlyph } from './ui/components.jsx';
import { useCoarse } from './core/touch.js';
import { openAddDen, openAddDevice, openExit, openManage } from './ui/dialogs.js';
import { ICON, MenuIcon, PlusIcon, SpeakerIcon } from './ui/icons.jsx';
import { MenuHead, RowMenu } from './ui/menus.jsx';

// A stop's button: 40 pixels in the rail's 56, with an outline for the
// keyboard's focus. FACE is what it shows, in a box that clips, ringed
// while its place is the one shown, HERE, or under the pointer, THERE.
const STOP = 'group relative flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center focus-visible:outline-2 focus-visible:outline-primary';
// The keyboard's outline stands off a stop, past its ring.
const OFF = 'focus-visible:outline-offset-4';
const FACE = 'pointer-events-none flex h-full w-full select-none items-center justify-center overflow-hidden bg-base-300';
const HERE = 'ring-2 ring-primary';
const THERE = 'group-hover:ring-2 group-hover:ring-base-content/30';
// The DMs slot has 4 pixels over it in the rail's head, so its rings are
// drawn inside its face, which nothing of its mark covers, and its outline
// stands 2 off, clear of them.
const SLOT_OFF = 'focus-visible:outline-offset-2';
const SLOT_HERE = 'ring-2 ring-inset ring-primary';
const SLOT_THERE = 'group-hover:ring-2 group-hover:ring-inset group-hover:ring-base-content/30';
// On colours, Dens's or the member's, the ring of the place shown stands
// on a ring of the rail's ground, twice as wide and under it, so it shows
// whatever the colours are.
const SLOT_HERE_PAINTED = 'inset-ring-2 inset-ring-primary ring-4 ring-inset ring-base-200';
// A count on a stop's corner. A stop's marks reach past its sides, and
// never past its top or its bottom: the stop above or under it has marks
// of its own, eight pixels away.
const COUNT = 'badge badge-error badge-xs pointer-events-none absolute -right-1 top-0';
// A line of a tile's tip: it clips to its own box, so marks stacked on a
// letter can't draw over the line under it, with a pixel of room for the
// marks a script does stack.
const LINE = 'shrink-0 overflow-hidden py-px';
// The most names a call's line in a tip holds.
const NAMES = 6;

// DenGlyph stands where a den's name has no letter or digit, on its tile
// and in Manage: a burrow's mouth, the page's own, where the den chose
// nothing to show.
export function DenGlyph() {
    return (
        <svg class="h-5 w-5" {...ICON}>
            <path d="M1.75 13.25h12.5M3 13.25V8.5a5 5 0 0 1 10 0v4.75M6.25 13.25v-2.5a1.75 1.75 0 0 1 3.5 0v2.5" />
        </svg>
    );
}

// Tile is a den's tile: its icon, or its name's letters where it has none
// or the icon doesn't load, in a box that clips; over the box's corners,
// its channels' mentions or a dot for unread ones at the top right, how
// many are in its calls at the bottom left, where no count of the tile
// under it reaches, while calls says the member has that on, and at the
// bottom right a dot for its state while it isn't connected, its face
// dimmed. stop holds what makes it one of the rail's stops, and tip the
// ID of its tip while that shows.
function Tile({ den, here, calls, stop, tip, onOver, onFocused }) {
    const [failed, setFailed] = useState('');
    const id = den.den_id;
    const address = tileIcon(den);
    const icon = address !== failed ? address : '';
    const letters = tileLetters(den.name);
    const marks = tileMarks(den);
    const state = tileState(den);
    return (
        <button type="button" ref={stop.at} class={`${STOP} ${OFF} rounded-xl`} aria-label={tileLabel(den)} aria-describedby={tip || undefined}
            aria-current={here ? 'page' : undefined} data-rail-den={id} data-state={den.state}
            onClick={() => nav().open(`/den/${id}`)}
            onKeyDown={stop.onKeyDown}
            onPointerEnter={(e) => e.pointerType === 'mouse' && onOver(true)}
            onPointerLeave={() => onOver(false)}
            onFocus={(e) => onFocused(e.currentTarget.matches?.(':focus-visible') ?? false)}
            onBlur={() => onFocused(false)}>
            {/* Nothing in the box takes the pointer, so a right click on an
                icon is the tile's, not a picture's. */}
            <span class={`${FACE} rounded-xl ${here ? HERE : THERE} ${state ? 'opacity-50' : ''}`}>
                {icon ? (
                    <img src={icon} alt="" class="h-full w-full object-cover" draggable={false} data-rail-icon onError={() => setFailed(icon)} />
                ) : (
                    <span dir="auto" class="whitespace-nowrap text-sm font-semibold leading-none" data-rail-letters>{letters || <DenGlyph />}</span>
                )}
            </span>
            {marks.mentions > 0 ? <span class={COUNT} data-rail-mentions>{shownCount(marks.mentions)}</span>
                : marks.unread && <span class="pointer-events-none absolute right-0 top-0 h-2.5 w-2.5 rounded-full bg-base-content ring-2 ring-base-200" data-rail-unread></span>}
            {calls && marks.calls > 0 && (
                <span class="pointer-events-none absolute -left-1 bottom-0 flex h-4 items-center gap-0.5 rounded-full bg-success px-1 text-[10px] font-semibold leading-none text-success-content ring-2 ring-base-200"
                    data-rail-call>
                    <SpeakerIcon size="h-2.5 w-2.5" />{shownCount(marks.calls)}
                </span>
            )}
            {state && <span class={`pointer-events-none absolute -right-0.5 bottom-0 h-3 w-3 rounded-full ring-2 ring-base-200 ${state.dot}`}></span>}
        </button>
    );
}

// TileTip is a tile's tip, beside it: the den's name, its address's host,
// who the member is there, how the den stands while it isn't connected,
// and who is in each call, once the store holds the den's state. It's
// fixed to the window, since the list of tiles scrolls and would clip it,
// and holds nothing to press. error is why the tile's menu's last pick
// failed.
function TileTip({ den, anchor, error }) {
    const { view } = useDen(den.den_id);
    const box = useRef(null);
    useLayoutEffect(() => {
        const el = box.current;
        const at = anchor?.getBoundingClientRect();
        if (!el || !at) return;
        el.style.left = `${Math.round(at.right + 10)}px`;
        el.style.top = `${Math.round(Math.max(8, Math.min(at.top, window.innerHeight - 8 - el.offsetHeight)))}px`;
    });
    const state = tileState(den);
    return (
        <div ref={box} id={`rail-tip-${den.den_id}`} role="tooltip" data-rail-tip={den.den_id}
            class="pointer-events-none fixed left-0 top-0 z-40 flex w-max max-w-[min(18rem,calc(100vw-5rem))] flex-col rounded-lg bg-neutral px-3 py-2 text-left text-xs text-neutral-content shadow-lg">
            <span class={`${LINE} break-words text-sm font-semibold`}>{den.name}</span>
            <span class={`${LINE} break-all opacity-80`}>{hostOf(den.url)}</span>
            <span class={`${LINE} break-words opacity-80`}>{whoThere(den)}</span>
            {state && <span class={`${LINE} break-words`}>{den.error || state.words}</span>}
            {tileCalls(view).map((c) => (
                <span key={c.id} class={`${LINE} flex items-start gap-1 break-words`}>
                    <SpeakerIcon size="mt-0.5 h-3 w-3" />
                    <span class="min-w-0">
                        {c.channel}: {c.members.slice(0, NAMES).join(', ')}{c.members.length > NAMES && ` and ${c.members.length - NAMES} more`}
                    </span>
                </span>
            ))}
            {error && <span role="alert" class={`${LINE} break-words font-semibold`}>{error}</span>}
        </div>
    );
}

// slotSign is the sign the slot shows: the mark's D where that's chosen
// and the shell carries it, else a message's icon.
const slotSign = (look) => (look.sign === SIGN_D && markD() ? SIGN_D : SIGN_MESSAGE);

/** SlotFace is the DMs slot's face, as the rail and Appearance draw it,
    for a look that readSlot gave: its sign on a tile's ground in the
    text's colour, or on the colours chosen in one that reads on them,
    ringed while here says the DMs place shows. The icon is filled and as
    wide as the D, so it weighs what the D does. */
export function SlotFace({ look, here = false }) {
    const paint = slotPaint(look);
    const ring = !here ? SLOT_THERE : paint ? SLOT_HERE_PAINTED : SLOT_HERE;
    return (
        <span class={`${FACE} rounded-full ${ring}`} style={paint ? { backgroundImage: paint.ground, color: paint.ink } : undefined}>
            {slotSign(look) === SIGN_D ? <MarkGlyph d={markD()} /> : <MenuIcon name="message" size="h-6 w-6 fill-current" />}
        </span>
    );
}

// openDMs goes to the DMs place: on a wide window straight to the
// conversation last open there, so Back from it shows the DMs list and
// no redirect, once its den's state says it's still there; else, and
// always on the phone layout, to the list at /. One gone is forgotten.
function openDMs(dens) {
    const kept = keptConversation();
    if (kept && !nav().narrow()) {
        // Where it shows already, it stays, closed or not: a closed DM
        // opened by a link shows while it's open, and the member is in it.
        if (pathOf(nav().trail) === kept) return;
        const now = reopening(kept, dens, (id) => denStore().den(id).view);
        if (now === REOPENS) {
            const { denID, channelID } = conversationOf(kept);
            nav().dm(denID, channelID, 'chan');
            return;
        }
        if (now === GONE) forgetConversation(kept);
    }
    nav().home();
}

// Rail takes the dens list's dens, shown, the ID of the den whose place
// shows, or '', and dms, whether the DMs place does. The DMs slot stands
// above the list of dens and outside it, the page's mark in a round, in
// the look the member chose, with the count of messages waiting in DMs
// across dens, which no tile counts.
export function Rail({ dens, shown, dms }) {
    const look = useSlot();
    const calls = useTileCalls();
    // A tile's menu opens on a right click, and on a touch screen a long
    // press; menu.key is its den's ID.
    const { menu, setMenu, presses } = useRowMenu();
    const [over, setOver] = useState('');
    const [focused, setFocused] = useState('');
    // failed is the den whose menu's pick failed, and why, shown in its
    // tip until the member turns to a tile again.
    const [failed, setFailed] = useState(null);
    const buttons = useRef(new Map());
    const stopOf = (id) => `den:${id}`;
    const stops = ['dms', ...dens.map((d) => stopOf(d.den_id)), 'add'];
    const stop = (key) => ({
        at: (el) => (el ? buttons.current.set(key, el) : buttons.current.delete(key)),
        onKeyDown: (e) => {
            const to = railStep(stops, key, e.key);
            if (!to) return;
            e.preventDefault();
            buttons.current.get(to)?.focus();
        },
    });
    const dmsStop = stop('dms');
    const addStop = stop('add');
    const waiting = slotCount(dens);

    const menuOf = menu && dens.find((d) => d.den_id === menu.key);
    const fail = (d) => (err) => setFailed({ den: d.den_id, message: err.message });
    // The order goes to the service, whose list comes back in it, for every
    // page of this install.
    const ids = dens.map((d) => d.den_id);
    const reorder = (d, order) => order && api.post('/api/dens/order', { dens: order }).then(() => denStore().refresh(), fail(d));
    // A touch screen's long press opens the menu, which moves a tile there.
    const drags = !useCoarse() && dens.length > 1;
    const held = useRef('');
    const [drop, setDrop] = useState(null);
    const letGo = () => {
        held.current = '';
        setDrop(null);
    };
    // landing is the tile a drop over the list would land beside: the first
    // whose middle is under the pointer, or past them all the last. The
    // whole list takes it, since the tiles stand apart.
    const landing = (e) => {
        const items = [...e.currentTarget.children];
        const i = items.findIndex((el) => {
            const r = el.getBoundingClientRect();
            return e.clientY < r.top + r.height / 2;
        });
        return i < 0 ? { near: ids.at(-1), after: true } : { near: ids[i], after: false };
    };
    const dropOf = (e) => {
        const at = landing(e);
        // Beside itself is where it is.
        const order = at.near === held.current ? null : denDrop(ids, held.current, at);
        return order && { ...at, order };
    };
    const listDrag = drags ? {
        onDragOver: (e) => {
            if (!held.current) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = 'move';
            const to = dropOf(e);
            setDrop((was) => (was?.near === to?.near && was?.after === to?.after ? was : to));
        },
        onDragLeave: (e) => !e.currentTarget.contains(e.relatedTarget) && setDrop(null),
        onDrop: (e) => {
            const d = dens.find((x) => x.den_id === held.current);
            if (!d) return;
            e.preventDefault();
            const to = dropOf(e);
            letGo();
            reorder(d, to?.order);
        },
    } : {};
    const tileDrag = (id) => (drags ? {
        draggable: true,
        onDragStart: (e) => {
            e.dataTransfer.setData(DRAG_DEN, id);
            e.dataTransfer.effectAllowed = 'move';
            held.current = id;
            setOver('');
        },
        onDragEnd: letGo,
    } : {});
    const run = (d) => ({
        read: () => api.post(`/api/dens/${d.den_id}/read`).catch(fail(d)),
        manage: () => openManage(d.den_id),
        device: () => openAddDevice(d.den_id),
        up: () => reorder(d, denMoves(ids, d.den_id).up),
        down: () => reorder(d, denMoves(ids, d.den_id).down),
        signout: () => openExit(d.den_id, 'signout'),
        leave: () => openExit(d.den_id, 'leave'),
        signin: () => openAddDen({ den: d.url, username: d.username, name: d.name }),
        // The list comes over plain HTTP too, since a browser can hold the
        // stream back.
        // A den taken off this device takes its drafts, with nothing left
        // to free at it.
        forget: () => api.del(`/api/dens/${d.den_id}`).then(() => {
            forgetDen(d.den_id, false);
            return denStore().refresh();
        }, fail(d)),
    });
    const tipID = menu ? '' : failed?.den || over || focused;
    const tipOf = tipID && dens.find((d) => d.den_id === tipID);
    return (
        <nav aria-label="Dens" class="relative flex w-14 shrink-0 flex-col items-center gap-2 border-r border-base-300 pb-2" data-rail
            onPointerDown={() => setFailed(null)}>
            {/* The slot's head is as tall as the list's head beside it,
                so the line under each is one line. */}
            <div class="rail-head flex w-full shrink-0 items-center justify-center border-b border-base-300" data-rail-head>
                <button type="button" ref={dmsStop.at} class={`${STOP} ${SLOT_OFF} rounded-full`} title="Direct messages"
                    aria-label={waiting > 0 ? `Direct messages, ${waiting} unread` : 'Direct messages'} aria-current={dms ? 'page' : undefined} data-rail-dms
                    data-slot-colors={look.colors} data-slot-sign={slotSign(look)}
                    onClick={() => openDMs(dens)} onKeyDown={dmsStop.onKeyDown}>
                    <SlotFace look={look} here={dms} />
                    {waiting > 0 && <span class={COUNT} data-rail-count>{shownCount(waiting)}</span>}
                </button>
            </div>
            {/* The tiles scroll where the window is short of them, and the
                slot and Add a den stay; what opens beside a tile is drawn
                outside the list, which would clip it. */}
            <ul aria-label="Dens" class="flex min-h-0 w-full flex-col items-center gap-2 overflow-y-auto overscroll-contain py-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" {...listDrag}>
                {dens.map((d) => {
                    const id = d.den_id;
                    const turn = (set) => (on) => {
                        if (on) setFailed(null);
                        set((was) => (on ? id : was === id ? '' : was));
                    };
                    return (
                        <li key={id} class="relative flex w-full shrink-0 justify-center" {...presses(id)} {...tileDrag(id)}>
                            {drop?.near === id && (
                                <span class={`pointer-events-none absolute inset-x-2 z-10 h-0.5 rounded bg-primary ${drop.after ? '-bottom-1' : '-top-1'}`} data-rail-drop></span>
                            )}
                            <Tile den={d} here={shown === id} calls={calls} stop={stop(stopOf(id))} tip={tipID === id ? `rail-tip-${id}` : ''}
                                onOver={turn(setOver)} onFocused={turn(setFocused)} />
                        </li>
                    );
                })}
            </ul>
            <button type="button" ref={addStop.at}
                class={`${STOP} ${OFF} rounded-full border border-dashed border-base-content/30 text-base-content/70 hover:bg-base-300 hover:text-base-content`}
                aria-label="Add a den" title="Add a den" data-rail-add onClick={() => openAddDen()} onKeyDown={addStop.onKeyDown}>
                <PlusIcon />
            </button>
            {tipOf && <TileTip key={tipOf.den_id} den={tipOf} anchor={buttons.current.get(stopOf(tipOf.den_id))} error={failed?.den === tipOf.den_id ? failed.message : ''} />}
            {/* No tip shows under a menu, nor at all on a touch screen, so
                the menu says which den it's of. */}
            {menuOf && (
                <RowMenu at={menu.at} label={`Options for ${menuOf.name}`} heading={<MenuHead name={menuOf.name} host={hostOf(menuOf.url)} />}
                    back={menu.back} onClose={() => setMenu(null)}
                    items={tileMenu(menuOf, denStore().den(menuOf.den_id).view, denMoves(ids, menuOf.den_id)).map((i) => ({ ...i, run: run(menuOf)[i.key] }))} />
            )}
        </nav>
    );
}

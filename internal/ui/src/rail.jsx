// The rail: the DMs slot, a tile a den and Add a den, down the list pane's
// left edge, drawn from the dens list alone, so it's up before any den's
// state is. A tile's click only switches to its den. What a tile shows, an
// icon or two letters, is the den's own choosing and proof of nothing: its
// label, its tip and its menu's head give the den's name and its address's
// host, as text, the host apart from the name wherever it's drawn. The
// rail is one Tab stop, which the arrow keys move along.

import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { api } from './core/api.js';
import { nav } from './core/nav.js';
import { markURL } from './core/platform.js';
import { hostOf, railStep, shownCount, slotCount, tileCalls, tileIcon, tileLabel, tileLetters, tileMarks, tileMenu, tileState, whoThere } from './core/tile.js';
import { useRowMenu } from './chat/chat.jsx';
import { dens as denStore, useDen } from './chat/denstore.js';
import { Mark } from './ui/components.jsx';
import { openAddDen, openAddDevice, openManage } from './ui/dialogs.js';
import { ICON, MenuIcon, PlusIcon, SpeakerIcon } from './ui/icons.jsx';
import { MenuHead, RowMenu } from './ui/menus.jsx';

// A stop's button: 40 pixels in the rail's 56, with an outline for the
// keyboard's focus. FACE is what it shows, in a box that clips, ringed
// while its place is the one shown, HERE, or under the pointer, THERE.
const STOP = 'group relative flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-primary';
const FACE = 'pointer-events-none flex h-full w-full select-none items-center justify-center overflow-hidden bg-base-300';
const HERE = 'ring-2 ring-primary';
const THERE = 'group-hover:ring-2 group-hover:ring-base-content/30';
// A count on a stop's corner.
const COUNT = 'badge badge-error badge-xs pointer-events-none absolute -right-1 -top-1';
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
// its channels' mentions or a dot for unread ones, how many are in its
// calls, and a dot for its state while it isn't connected, its face
// dimmed. stop holds what makes it one of the rail's stops, and tip the
// ID of its tip while that shows.
function Tile({ den, here, stop, tip, onOver, onFocused }) {
    const [failed, setFailed] = useState('');
    const id = den.den_id;
    const address = tileIcon(den);
    const icon = address !== failed ? address : '';
    const letters = tileLetters(den.name);
    const marks = tileMarks(den);
    const state = tileState(den);
    return (
        <button type="button" ref={stop.at} tabIndex={stop.tabIndex} class={`${STOP} rounded-xl`} aria-label={tileLabel(den)} aria-describedby={tip || undefined}
            aria-current={here ? 'page' : undefined} data-rail-den={id} data-state={den.state}
            onClick={() => nav().open(`/den/${id}`)}
            onKeyDown={stop.onKeyDown}
            onPointerEnter={(e) => e.pointerType === 'mouse' && onOver(true)}
            onPointerLeave={() => onOver(false)}
            onFocus={(e) => {
                stop.onFocus();
                onFocused(e.currentTarget.matches?.(':focus-visible') ?? false);
            }}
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
            {marks.calls > 0 && (
                <span class="pointer-events-none absolute -bottom-1 -right-1 flex h-4 items-center gap-0.5 rounded-full bg-success px-1 text-[10px] font-semibold leading-none text-success-content ring-2 ring-base-200"
                    data-rail-call>
                    <SpeakerIcon size="h-2.5 w-2.5" />{shownCount(marks.calls)}
                </span>
            )}
            {state && <span class={`pointer-events-none absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full ring-2 ring-base-200 ${state.dot}`}></span>}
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

// Rail takes the dens list's dens, shown, the ID of the den whose place
// shows, or '', and dms, whether the DMs place does. The DMs slot stands
// above the list of dens and outside it, the page's mark in a round, with
// the count of messages waiting in DMs across dens, which no tile counts.
export function Rail({ dens, shown, dms }) {
    // A tile's menu opens on a right click, and on a touch screen a long
    // press; menu.key is its den's ID.
    const { menu, setMenu, presses } = useRowMenu();
    const [over, setOver] = useState('');
    const [focused, setFocused] = useState('');
    // failed is the den whose menu's pick failed, and why, shown in its
    // tip until the member turns to a tile again.
    const [failed, setFailed] = useState(null);
    // The rail's one Tab stop is the place shown, until the arrow keys or
    // the focus move it; it's the place's again once that changes.
    const [moved, setMoved] = useState(null);
    const buttons = useRef(new Map());
    const stopOf = (id) => `den:${id}`;
    const stops = ['dms', ...dens.map((d) => stopOf(d.den_id)), 'add'];
    const current = dms ? 'dms' : shown ? stopOf(shown) : '';
    const at = moved && moved.from === current && stops.includes(moved.to) ? moved.to : stops.includes(current) ? current : 'dms';
    const stop = (key) => ({
        at: (el) => (el ? buttons.current.set(key, el) : buttons.current.delete(key)),
        tabIndex: key === at ? 0 : -1,
        onKeyDown: (e) => {
            const to = railStep(stops, key, e.key);
            if (!to) return;
            e.preventDefault();
            setMoved({ to, from: current });
            buttons.current.get(to)?.focus();
        },
        onFocus: () => key !== at && setMoved({ to: key, from: current }),
    });
    const dmsStop = stop('dms');
    const addStop = stop('add');
    const waiting = slotCount(dens);

    const menuOf = menu && dens.find((d) => d.den_id === menu.key);
    const fail = (d) => (err) => setFailed({ den: d.den_id, message: err.message });
    const run = (d) => ({
        read: () => api.post(`/api/dens/${d.den_id}/read`).catch(fail(d)),
        manage: () => openManage(d.den_id),
        device: () => openAddDevice(d.den_id),
        signin: () => openAddDen({ den: d.url, username: d.username, name: d.name }),
        // The list comes over plain HTTP too, since a browser can hold the
        // stream back.
        forget: () => api.del(`/api/dens/${d.den_id}`).then(() => denStore().refresh(), fail(d)),
    });
    const tipID = menu ? '' : failed?.den || over || focused;
    const tipOf = tipID && dens.find((d) => d.den_id === tipID);
    return (
        <nav aria-label="Dens" class="relative flex w-14 shrink-0 flex-col items-center gap-2 border-r border-base-300 py-2" data-rail
            onPointerDown={() => setFailed(null)}>
            <button type="button" ref={dmsStop.at} tabIndex={dmsStop.tabIndex} class={`${STOP} rounded-full`} title="Direct messages"
                aria-label={waiting > 0 ? `Direct messages, ${waiting} unread` : 'Direct messages'} aria-current={dms ? 'page' : undefined} data-rail-dms
                onClick={() => nav().home()} onKeyDown={dmsStop.onKeyDown} onFocus={dmsStop.onFocus}>
                <span class={`${FACE} rounded-full ${dms ? HERE : THERE}`}>
                    {markURL() ? <Mark size="h-10 w-10" /> : <MenuIcon name="message" size="h-5 w-5" />}
                </span>
                {waiting > 0 && <span class={COUNT} data-rail-count>{shownCount(waiting)}</span>}
            </button>
            <span class="h-px w-6 shrink-0 bg-base-content/20" aria-hidden="true"></span>
            {/* The tiles scroll where the window is short of them, and the
                slot and Add a den stay; what opens beside a tile is drawn
                outside the list, which would clip it. */}
            <ul aria-label="Dens" class="flex min-h-0 w-full flex-col items-center gap-2 overflow-y-auto overscroll-contain py-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                {dens.map((d) => {
                    const id = d.den_id;
                    const turn = (set) => (on) => {
                        if (on) setFailed(null);
                        set((was) => (on ? id : was === id ? '' : was));
                    };
                    return (
                        <li key={id} class="flex w-full shrink-0 justify-center" {...presses(id)}>
                            <Tile den={d} here={shown === id} stop={stop(stopOf(id))} tip={tipID === id ? `rail-tip-${id}` : ''}
                                onOver={turn(setOver)} onFocused={turn(setFocused)} />
                        </li>
                    );
                })}
            </ul>
            <button type="button" ref={addStop.at} tabIndex={addStop.tabIndex}
                class={`${STOP} rounded-full border border-dashed border-base-content/30 text-base-content/70 hover:bg-base-300 hover:text-base-content`}
                aria-label="Add a den" title="Add a den" data-rail-add onClick={() => openAddDen()} onKeyDown={addStop.onKeyDown} onFocus={addStop.onFocus}>
                <PlusIcon />
            </button>
            {tipOf && <TileTip key={tipOf.den_id} den={tipOf} anchor={buttons.current.get(stopOf(tipOf.den_id))} error={failed?.den === tipOf.den_id ? failed.message : ''} />}
            {/* No tip shows under a menu, nor at all on a touch screen, so
                the menu says which den it's of. */}
            {menuOf && (
                <RowMenu at={menu.at} label={`Options for ${menuOf.name}`} heading={<MenuHead name={menuOf.name} host={hostOf(menuOf.url)} />}
                    back={menu.back} onClose={() => setMenu(null)}
                    items={tileMenu(menuOf, denStore().den(menuOf.den_id).view).map((i) => ({ ...i, run: run(menuOf)[i.key] }))} />
            )}
        </nav>
    );
}

// The floating player, minimized: tucked away into a tab by the call's
// block while its shares play on, heard and not seen. It's the floating
// player's own, for the page's call alone, and the browser keeps none of
// it but whether minimizing with the room in the player still says first
// that it takes the member out of the room. No minimized player holds the
// room, since YouTube's player may not play out of sight: opening the room
// ends it (roomview.jsx's openRoom).

import { useEffect, useLayoutEffect, useState } from 'preact/hooks';

const NOTE = 'DENS_MINIMIZE_NOTE';
const OFF = 'off';
// chosen is the member's choice on this page, which lasts until it reloads
// where storage is unavailable.
let chosen = null;

/** minimizeNote says whether minimizing with the room in the player says
    so first: until the member ticks Don't show again */
export function minimizeNote() {
    let stored = chosen;
    try {
        stored = localStorage.getItem(NOTE) ?? chosen;
    } catch {
        // Storage can be unavailable (private windows).
    }
    return stored !== OFF;
}

export function setMinimizeNote(on) {
    chosen = on ? '' : OFF;
    try {
        if (on) localStorage.removeItem(NOTE);
        else localStorage.setItem(NOTE, OFF);
    } catch {
        // As above.
    }
}

// minimized is the player as the member minimized it: the key of the call
// it was minimized in (roomview.jsx's callKey), and whether the room was in
// it, to open again as it comes back; or null.
let minimized = null;
const listeners = new Set();

function told() {
    listeners.forEach((fn) => fn(minimized));
}

/** minimizePlayer minimizes the floating player in the call key, room
    saying whether the room was in it */
export function minimizePlayer(key, room) {
    minimized = { key, room: !!room };
    told();
}

/** restorePlayer shows the floating player again */
export function restorePlayer() {
    if (!minimized) return;
    minimized = null;
    told();
}

/** forgetRoom keeps the player minimized without the room to open again:
    turning YouTube's players off closes the room for good */
export function forgetRoom() {
    if (!minimized?.room) return;
    minimized = { ...minimized, room: false };
    told();
}

export function minimizedPlayer() {
    return minimized;
}

/** useMinimizedPlayer is minimizedPlayer, kept current */
export function useMinimizedPlayer() {
    const [min, setMin] = useState(minimized);
    useEffect(() => {
        setMin(minimized);
        listeners.add(setMin);
        return () => listeners.delete(setMin);
    }, []);
    return min;
}

// blocks counts the call's blocks drawn, which hold the tab that brings a
// minimized player back: on a screen with none, as one outside the frame,
// the player shows. Each counts in the draw that shows it and goes in the
// one that takes it away, so a block drawn again in one draw counts all
// along.
let blocks = 0;
const blockListeners = new Set();

function toldBlocks() {
    blockListeners.forEach((fn) => fn(blocks));
}

export function callBlocks() {
    return blocks;
}

/** useCallBlock counts the call's block that calls it while it's drawn */
export function useCallBlock() {
    useLayoutEffect(() => {
        blocks += 1;
        toldBlocks();
        return () => {
            blocks -= 1;
            toldBlocks();
        };
    }, []);
}

/** useCallBlocks is callBlocks, kept current */
export function useCallBlocks() {
    const [n, setN] = useState(blocks);
    useLayoutEffect(() => {
        setN(blocks);
        blockListeners.add(setN);
        return () => blockListeners.delete(setN);
    }, []);
    return n;
}

/** minimizedIn says whether min is the player minimized in the call key */
export function minimizedIn(min, key) {
    return !!min && !!key && min.key === key;
}

/** minimizedNow says whether the player stays minimized in the call key,
    holding held shares, where roomOpen says the room is open and rooms
    that the call's den keeps rooms: not with the room open, nor once it
    has nothing left to show, no share and no room to come back to */
export function minimizedNow(min, key, { held, roomOpen, rooms }) {
    if (!minimizedIn(min, key) || roomOpen) return false;
    return held > 0 || (min.room && rooms);
}

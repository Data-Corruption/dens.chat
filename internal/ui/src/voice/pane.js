// The call's pane, apart from its component so the tests can check it: how
// its tiles and its stage lay out, what its window draws, and whether it
// shows, which the players follow, showing nothing while it does.

import { useEffect, useState } from 'preact/hooks';
import { tileLayout } from './player.js';

// GAP is the room between tiles. A tile is 4:3, at most TILE_MOST wide, so
// one member alone isn't a wall, and at least TILE_LEAST, past which the
// tiles scroll. Under a stage they take a row ROW tall, in ROW_ROOM, which
// leaves room for its scroll bar.
export const GAP = 8;
const RATIO = 4 / 3;
const TILE_MOST = 320;
const TILE_LEAST = 96;
export const ROW = 104;
export const ROW_ROOM = ROW + 12;
// DRAWER is the widest the room's drawer stands beside the stage, which
// takes no more than DRAWER_SHARE of the pane's width, so a narrow window
// keeps its player.
export const DRAWER = 288;
const DRAWER_SHARE = 0.4;

// paneLayout lays out a call's pane, width by height: count tiles, the
// members', the shares not watched and the closed room's, and staged, the
// shares on the stage and the room's player. Without a stage the tiles take
// the pane, in the columns that make them largest; with one they take a row
// along its foot, which scrolls sideways, unless row says the member hid
// it, and the stage the rest, laid out as the player lays its shares, less
// the room's panel on its right where drawer says it stands there.
export function paneLayout(count, staged, width, height, drawer = false, row = true) {
    if (staged > 0) {
        const stageHeight = Math.max(0, height - (row ? ROW_ROOM + GAP : 0));
        const side = drawer ? Math.min(DRAWER, Math.floor(width * DRAWER_SHARE)) : 0;
        return {
            stage: { ...tileLayout(staged, Math.max(0, width - side - (side ? GAP : 0)), stageHeight), height: stageHeight, drawer: side },
            tiles: { row: true, hidden: !row, w: Math.round(ROW * RATIO), h: ROW },
        };
    }
    let best = { cols: 1, w: 0 };
    for (let cols = 1; cols <= count; cols++) {
        const rows = Math.ceil(count / cols);
        const w = Math.min(TILE_MOST, (width - GAP * (cols - 1)) / cols, ((height - GAP * (rows - 1)) / rows) * RATIO);
        // Of two as large, the wider, which keeps them in sight together.
        if (w >= best.w) best = { cols, w };
    }
    // Too many for the pane: as many across as fit, and the rest scroll.
    if (count > 0 && best.w < TILE_LEAST) {
        const cols = Math.max(1, Math.floor((width + GAP) / (TILE_LEAST + GAP)));
        best = { cols, w: Math.max(TILE_LEAST, (width - GAP * (cols - 1)) / cols) };
    }
    const w = Math.floor(best.w);
    return { stage: null, tiles: { row: false, cols: best.cols, w, h: Math.floor(w / RATIO) } };
}

// The members' row under a stage, which the member hides or shows from the
// pane's foot, in the page or the call's window. The browser keeps the
// choice: hidden as "0", and shown as nothing kept.
const MEMBERS = 'DENS_CALL_MEMBERS';

/** readMembersShown reads the choice the browser kept: hidden only where
    it holds that */
export function readMembersShown(text) {
    return text !== '0';
}

function keptMembers() {
    try {
        return localStorage.getItem(MEMBERS);
    } catch {
        // Storage can be unavailable (private windows).
        return null;
    }
}

let membersShown = readMembersShown(keptMembers());
const membersListeners = new Set();

export function showMembers(on) {
    if (membersShown === on) return;
    membersShown = on;
    try {
        if (on) localStorage.removeItem(MEMBERS);
        else localStorage.setItem(MEMBERS, '0');
    } catch {
        // As above: the choice lasts until the page reloads.
    }
    membersListeners.forEach((fn) => fn(on));
}

// useMembersShown is whether the members' row shows under a stage, kept
// current.
export function useMembersShown() {
    const [on, setOn] = useState(membersShown);
    useEffect(() => {
        setOn(membersShown);
        membersListeners.add(setOn);
        return () => membersListeners.delete(setOn);
    }, []);
    return on;
}

// shownCall is what the call's window draws of call: the den's state and
// the call's voice channel in it, from view, the store's. While the store
// has none, as for a den forgotten while the den holds the call, it's
// last, what the window drew before, so its controls stay, where last was
// that call's; the call's end closes the window.
export function shownCall(last, view, call) {
    if (!call) return null;
    const channel = view?.channels.find((c) => c.id === call.channel && c.kind === 'voice');
    if (channel) return { view, channel, den: call.den };
    return last?.den === call.den && last.channel.id === call.channel ? last : null;
}

// shown is whether the call's pane shows, for the players.
let shown = false;
const listeners = new Set();

export function setPaneShown(on) {
    if (on === shown) return;
    shown = on;
    listeners.forEach((fn) => fn(on));
}

export function usePaneShown() {
    const [on, setOn] = useState(shown);
    useEffect(() => {
        setOn(shown);
        listeners.add(setOn);
        return () => listeners.delete(setOn);
    }, []);
    return on;
}

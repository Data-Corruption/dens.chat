// Appearance's choices for the rail: whether a den's tile shows how many
// are in its calls, on until the member turns it off; and the DMs slot's
// look, its colours the theme's until chosen, Dens's own, or two of the
// member's, and its sign the mark's D or a message's icon. The browser
// keeps each, on this device alone: neither is part of a theme's code.

import { useEffect, useState } from 'preact/hooks';
import { contrast, textOn } from './themes.js';

const CALLS = 'DENS_TILE_CALLS';
const SLOT = 'DENS_DMS_SLOT';

/** The slot's colours: the theme's, Dens's own, or the member's two */
export const SLOT_THEME = 'theme';
export const SLOT_DENS = 'dens';
export const SLOT_OWN = 'own';
/** The slot's sign: the mark's D, or a message's icon */
export const SIGN_D = 'd';
export const SIGN_MESSAGE = 'message';
/** DENS_COLORS are Dens's own, the mark's, from its top left to its
    bottom right; the member's two start as its ends */
export const DENS_COLORS = ['#ff4f9a', '#8b5cf6', '#3b6cf6'];
export const SLOT_FROM = DENS_COLORS[0];
export const SLOT_TO = DENS_COLORS[2];

const HEX = /^#[0-9a-f]{6}$/;

/** readTileCalls reads the choice the browser kept: off only where it
    holds that */
export function readTileCalls(text) {
    return text !== 'off';
}

/** readSlot reads the slot's look as the browser kept it, each part what
    it starts as where it isn't one: its colours, the member's two as
    #rrggbb, and its sign */
export function readSlot(text) {
    let kept;
    try {
        kept = JSON.parse(text || 'null');
    } catch {
        kept = null;
    }
    if (!kept || typeof kept !== 'object' || Array.isArray(kept)) kept = {};
    const hex = (v, first) => (typeof v === 'string' && HEX.test(v) ? v : first);
    return {
        colors: [SLOT_DENS, SLOT_OWN].includes(kept.colors) ? kept.colors : SLOT_THEME,
        from: hex(kept.from, SLOT_FROM),
        to: hex(kept.to, SLOT_TO),
        sign: kept.sign === SIGN_MESSAGE ? SIGN_MESSAGE : SIGN_D,
    };
}

/** slotPaint is what the slot's round wears where its colours aren't the
    theme's, else null: its ground, the colours from its top left to its
    bottom right, and its sign's colour. Dens's are the mark's, whose D is
    white; on the member's two the sign is the one of their texts that
    reads better where it reads worse. look is read as the browser's is,
    so no colour reaches a style but as readSlot returns one. */
export function slotPaint(look) {
    const { colors, from, to } = readSlot(JSON.stringify(look ?? null));
    if (colors === SLOT_DENS) return { ground: `linear-gradient(135deg, ${DENS_COLORS[0]}, ${DENS_COLORS[1]} 55%, ${DENS_COLORS[2]})`, ink: '#ffffff' };
    if (colors !== SLOT_OWN) return null;
    const worst = (ink) => Math.min(contrast(ink, from), contrast(ink, to));
    const [ink] = [textOn(from), textOn(to)].sort((a, b) => worst(b) - worst(a));
    return { ground: `linear-gradient(135deg, ${from}, ${to})`, ink };
}

const listeners = new Set();
// chosen are the member's choices on this page, by key, which last until
// it reloads where storage is unavailable.
const chosen = {};

function stored(key) {
    try {
        return localStorage.getItem(key) ?? chosen[key] ?? null;
    } catch {
        // Storage can be unavailable (private windows).
        return chosen[key] ?? null;
    }
}

function store(key, value) {
    chosen[key] = value;
    try {
        if (value === null) localStorage.removeItem(key);
        else localStorage.setItem(key, value);
    } catch {
        // As above.
    }
    listeners.forEach((fn) => fn());
}

/** tileCalls says whether a den's tile shows how many are in its calls */
export function tileCalls() {
    return readTileCalls(stored(CALLS));
}

export function setTileCalls(on) {
    store(CALLS, on ? null : 'off');
}

/** slot is the DMs slot's look */
export function slot() {
    return readSlot(stored(SLOT));
}

/** setSlot keeps a change to the slot's look, the parts given: what
    isn't one is left as it starts */
export function setSlot(change) {
    store(SLOT, JSON.stringify(readSlot(JSON.stringify({ ...slot(), ...change }))));
}

// useKept is what read gives, kept current: read again as it starts
// listening, so a choice made before isn't missed.
function useKept(read) {
    const [choice, setChoice] = useState(read);
    useEffect(() => {
        const update = () => setChoice(read());
        update();
        listeners.add(update);
        return () => listeners.delete(update);
    }, []);
    return choice;
}

export function useTileCalls() {
    return useKept(tileCalls);
}

export function useSlot() {
    return useKept(slot);
}

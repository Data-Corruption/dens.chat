// Appearance's sizes: how wide a message's photos and videos, its YouTube
// players and its Steam cards show on a wide window, as the width of a
// landscape one, on nine stops, four of them named Small, Medium, Large and
// Largest; and a Steam card's layout, its picture above its facts or
// beside them, with the form a card takes from the two. Each still gives
// way to the pane, and a photo is never enlarged past its own pixels. The
// phone layout keeps Small, where the screen is the limit. The browser
// keeps each choice, as it keeps Density; until the member makes one,
// photos and videos are Medium, and players and Steam cards Small, the
// picture above.

import { useEffect, useState } from 'preact/hooks';
import { useNarrow } from '../core/nav.js';

/** STOPS are the widths a size is chosen from, in pixels */
export const STOPS = [320, 400, 480, 560, 640, 800, 960, 1120, 1280];
// NAMED are the four v1.22 had, by the names it kept them under, which
// the page still calls them.
const NAMED = { small: 400, medium: 640, large: 960, largest: 1280 };
const NAMES = { 400: 'Small', 640: 'Medium', 960: 'Large', 1280: 'Largest' };
const SMALL = NAMED.small;

/** stopName is a stop's name, where it has one, or '' */
export function stopName(width) {
    return (STOPS.includes(width) && NAMES[width]) || '';
}

/** stopLabel is a stop as its slider says it: its width, after its name
    where it has one */
export function stopLabel(width) {
    const name = stopName(width);
    return name ? `${name}, ${width} px` : `${width} px`;
}

/** MEDIA, PLAYERS and STEAM are the three size settings: the key that
    keeps a width, the one v1.22 kept a name under, which still reads where
    no width is kept and is never written, and the width until a choice */
export const MEDIA = { key: 'DENS_MEDIA_WIDTH', named: 'DENS_MEDIA_SIZE', first: NAMED.medium };
export const PLAYERS = { key: 'DENS_PLAYER_WIDTH', named: 'DENS_PLAYER_SIZE', first: NAMED.small };
export const STEAM = { key: 'DENS_STEAM_WIDTH', named: 'DENS_STEAM_SIZE', first: NAMED.small };

/** readWidth is a setting's width as its keys hold it: kept, the width's
    key's text, where it's a stop; else named, v1.22's, where it's a name;
    else the setting's first */
export function readWidth(setting, kept, named) {
    const width = STOPS.find((w) => String(w) === kept);
    if (width) return width;
    return typeof named === 'string' && Object.hasOwn(NAMED, named) ? NAMED[named] : setting.first;
}

// A Steam card's layout, kept apart from its size.
const LAYOUT = 'DENS_STEAM_LAYOUT';
export const ABOVE = 'above';
export const BESIDE = 'beside';
/** BESIDE_FROM is the narrowest card whose facts fit beside its picture:
    their rows stand 202 pixels high, which the picture, 16:9 and 56.25%
    of the card, reaches at 640. One chosen narrower stacks, whatever its
    layout */
export const BESIDE_FROM = NAMED.medium;
/** WIDE_FROM is the narrowest card whose facts, under its picture, fit
    one bar, its reviews, players and systems in a row */
export const WIDE_FROM = 800;
/** WIDE is the form of a card whose facts are that bar; its other two
    are its layouts, ABOVE with the facts in rows */
export const WIDE = 'wide';

/** readLayout is a Steam card's layout as its keys hold it: kept, the
    layout's key's text, where it's one; else beside where v1.22 kept
    Medium, the one size it drew that way, so no card changes with the
    update; else above */
export function readLayout(kept, named) {
    if (kept === ABOVE || kept === BESIDE) return kept;
    return named === 'medium' ? BESIDE : ABOVE;
}

/** steamBeside says whether a Steam card of a width shows its picture
    beside its facts */
export function steamBeside(width, layout) {
    return layout === BESIDE && width >= BESIDE_FROM;
}

/** steamForm is the form a Steam card takes, from the width chosen and
    the layout, never from the room the pane leaves it: BESIDE, or its
    picture above its facts, WIDE from WIDE_FROM and else ABOVE */
export function steamForm(width, layout) {
    if (steamBeside(width, layout)) return BESIDE;
    return width >= WIDE_FROM ? WIDE : ABOVE;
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
        localStorage.setItem(key, value);
    } catch {
        // As above.
    }
    listeners.forEach((fn) => fn());
}

/** width is the member's choice for a setting, a stop */
export function width(setting) {
    return readWidth(setting, stored(setting.key), stored(setting.named));
}

/** setWidth keeps a stop as a setting's choice; anything else is left.
    A Steam card's first width keeps the layout it then has with it, so
    what v1.22 kept says nothing of a card once a choice is made here. */
export function setWidth(setting, choice) {
    if (!STOPS.includes(choice)) return;
    if (setting === STEAM && stored(LAYOUT) === null) store(LAYOUT, steamLayout());
    store(setting.key, String(choice));
}

/** steamLayout is the member's choice of a Steam card's layout */
export function steamLayout() {
    return readLayout(stored(LAYOUT), stored(STEAM.named));
}

export function setSteamLayout(choice) {
    if (choice === ABOVE || choice === BESIDE) store(LAYOUT, choice);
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

/** useWidth is a setting's choice, kept current */
export function useWidth(setting) {
    return useKept(() => width(setting));
}

/** useShownWidth is the width a setting's things show at here: the
    choice, or Small on the phone layout */
export function useShownWidth(setting) {
    const choice = useWidth(setting);
    return useNarrow() ? SMALL : choice;
}

/** useSteamLayout is the Steam cards' layout, kept current */
export function useSteamLayout() {
    return useKept(steamLayout);
}

/** mediaBox is the box a photo or video fits at a width, four wide to
    three high; several in one message get a smaller one each */
export function mediaBox(width, several) {
    const w = Math.round((STOPS.includes(width) ? width : SMALL) * (several ? 0.6 : 1));
    return { w, h: Math.round(w * 0.75) };
}

/** playerBox sizes a YouTube player's box before anything in it loads:
    16:9 at the width, or a Short's 9:16, as tall as a landscape player is
    wide, up to 720 pixels, a window's worth. ratio is its class, spelled
    out so Tailwind keeps both. */
export function playerBox(width, short) {
    const w = STOPS.includes(width) ? width : SMALL;
    return short ? { width: Math.round((Math.min(w, 720) * 9) / 16), ratio: 'aspect-[9/16]' } : { width: w, ratio: 'aspect-video' };
}

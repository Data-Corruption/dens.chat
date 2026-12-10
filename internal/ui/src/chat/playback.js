// One embedded video plays at a time across the page, whether a YouTube
// player or a Steam trailer. Each player holds a token of its own, so
// another card or cover for the same video stays put. With One at a time
// on, an uploaded video or sound claims a token of its own too as it
// starts, so whatever started last plays alone; off, uploads play beside
// the players and each other.

let active = null;
const listeners = new Set();

function notify() {
    listeners.forEach((fn) => fn(active));
}

/** claimPlay makes token the one active player, stopping any other. */
export function claimPlay(token) {
    if (active === token) return;
    active = token;
    notify();
}

/** releasePlay clears the active player when token still holds it. */
export function releasePlay(token) {
    if (active !== token) return;
    active = null;
    notify();
}

/** isPlaying reports whether token is the one active player. */
export function isPlaying(token) {
    return active === token;
}

/** onPlayChange calls fn whenever the active player changes; returns stop. */
export function onPlayChange(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
}

// The browser keeps One at a time as '1' for on; anything else is off.
const ONE_AT_A_TIME = 'DENS_ONE_AT_A_TIME';

// oneAtATimeKept reads what the browser kept, value being the key's.
export const oneAtATimeKept = (value) => value === '1';

const oneListeners = new Set();
let one = null;

// oneAtATime reports whether an uploaded video or sound plays alone in
// this browser.
export function oneAtATime() {
    if (one === null) {
        try {
            one = oneAtATimeKept(localStorage.getItem(ONE_AT_A_TIME));
        } catch {
            // Storage can be unavailable; uploads play as they always have.
            one = false;
        }
    }
    return one;
}

// setOneAtATime keeps the choice, which holds from the next start: it
// pauses nothing by itself.
export function setOneAtATime(on) {
    one = on;
    try {
        if (on) localStorage.setItem(ONE_AT_A_TIME, '1');
        else localStorage.removeItem(ONE_AT_A_TIME);
    } catch {
        // As above; the choice lasts until the page reloads.
    }
    oneListeners.forEach((fn) => fn(on));
}

// onOneAtATime calls fn with the choice whenever it changes, until the
// function it returns is called.
export function onOneAtATime(fn) {
    oneListeners.add(fn);
    return () => oneListeners.delete(fn);
}

// The call's window: the call's whole pane in a window of the page's own,
// which the member can move to another monitor, resize and make full
// screen. It plays what the page already receives, so it needs no sign-in
// and no connection of its own.
//
// The pane opens in the service's own empty page, /call-window, since
// YouTube's player refuses a frame in a blank window, which sends no
// referrer. The page draws the pane there once that page has loaded, and
// the window follows the page's call. Closing or reloading it brings the
// pane back; leaving the call, its end, or closing or reloading the page
// closes it.

import { useEffect, useState } from 'preact/hooks';
import { nameFontsIn } from '../appearance/names.js';
import { dressTheme } from '../appearance/theme.js';
import { listenIn, onCall } from './voice.js';

// call is the call's window, while one is open.
let call = null;
const listeners = new Set();
let closesWithPage = false;

// SIZE is a new window's, which fits a 16:9 picture under its title bar.
const SIZE = { w: 960, h: 580 };
// The browser keeps where the window was and how large, as it goes, as
// { x, y, w, h } in the screen's pixels, and the next opens there. A
// browser may still hold it to the page's own screen. A window that's
// gone no longer says where it was, so the page reads its place each time
// it looks at it, and keeps the last it read.
const PLACE = 'DENS_CALL_WINDOW';
const whole = (v, least, most) => Number.isInteger(v) && v >= least && v <= most;

/** readWindowPlace reads the place the browser kept, or null for
    anything that isn't one: a window of a size a screen could hold, at a
    place a desk of screens could have */
export function readWindowPlace(text) {
    let kept;
    try {
        kept = JSON.parse(text || 'null');
    } catch {
        return null;
    }
    if (!kept || typeof kept !== 'object' || Array.isArray(kept)) return null;
    const { x, y, w, h } = kept;
    if (!whole(w, 320, 7680) || !whole(h, 240, 4320) || !whole(x, -16384, 16384) || !whole(y, -16384, 16384)) return null;
    return { x, y, w, h };
}

/** windowFeatures is what window.open is asked for: a popup of the place
    kept, or of a new window's size where the browser may put it */
export function windowFeatures(place) {
    if (!place) return `popup,width=${SIZE.w},height=${SIZE.h}`;
    return `popup,width=${place.w},height=${place.h},left=${place.x},top=${place.y}`;
}

/** placeOf is a window's place as the browser keeps it, or null where
    the window doesn't say */
export function placeOf(win) {
    const place = { x: win.screenX, y: win.screenY, w: win.innerWidth, h: win.innerHeight };
    return readWindowPlace(JSON.stringify(place));
}

// seePlace reads where the call's window is, once the pane is drawn there
// and while the window still says; first is where it was as it was drawn.
// A share played full screen there makes the window say the screen's size,
// which is no place to open the next at.
function seePlace(w) {
    try {
        const place = w.drawn && !w.win.closed && !w.win.document.fullscreenElement ? placeOf(w.win) : null;
        if (!place) return;
        w.first ||= place;
        w.place = place;
    } catch {
        // A window on its way out may not let itself be read.
    }
}

/** keptPlace is the place to keep for a window last seen at place: where
    nobody moved it since first, as it was drawn, the place it was asked
    for, and likewise its size. A browser may report another than it was
    asked for, as under a page's zoom, and the window would creep a little
    each time it opened. asked has no x and y for a window the browser
    placed. */
export function keptPlace(place, first, asked) {
    const moved = asked.x === undefined || place.x !== first.x || place.y !== first.y;
    const resized = place.w !== first.w || place.h !== first.h;
    return { x: moved ? place.x : asked.x, y: moved ? place.y : asked.y, w: resized ? place.w : asked.w, h: resized ? place.h : asked.h };
}

// keepPlace has the browser keep the last place the window was seen at;
// one never seen at a place leaves what's kept as it was.
function keepPlace(w) {
    seePlace(w);
    if (!w.place) return;
    try {
        localStorage.setItem(PLACE, JSON.stringify(keptPlace(w.place, w.first, w.asked)));
    } catch {
        // Storage can be unavailable (private windows).
    }
}

// The call's window is a column the pane fills, as the page's is.
const CALL_LOOK = 'm-0 flex h-screen flex-col overflow-hidden bg-base-100 text-base-content';
// CALL_TITLE is the call's window's, the same for every call: its page is
// an address of the service's, which the browser keeps in its history,
// where a den's and a channel's names don't belong.
const CALL_TITLE = 'Dens call';

// onPopOut calls fn as the call's window opens or closes; it returns a
// function that stops.
export function onPopOut(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
}

function changed() {
    listeners.forEach((fn) => fn());
}

// callWindow is the call's window once the pane is drawn there, or null.
export function callWindow() {
    return call?.drawn ? call.win : null;
}

// useCallWindow is callWindow, kept current.
export function useCallWindow() {
    const [win, setWin] = useState(callWindow);
    useEffect(() => {
        setWin(callWindow());
        return onPopOut(() => setWin(callWindow()));
    }, []);
    return win;
}

// openCallWindow opens the call's pane in a window of its own, or brings
// its window to the front, and reports whether the browser opened one.
// draw draws the pane into the window and returns a function that takes
// it away. follow is how the window follows the page's call: voice.js's
// onCall, or a test's.
export function openCallWindow(draw, follow = onCall) {
    if (call) {
        call.win.focus();
        return true;
    }
    let kept = null;
    try {
        kept = readWindowPlace(localStorage.getItem(PLACE));
    } catch {
        // Storage can be unavailable (private windows).
    }
    const win = window.open('/call-window', '', windowFeatures(kept));
    if (!win) return false;
    const w = { win, drawn: false, asked: kept || SIZE, first: null, place: null };
    call = w;
    // What goes in the window before its page loads goes with the blank
    // document that page replaces, whose going fires pagehide here too: so
    // the page draws, and hears the window go, from its load.
    win.addEventListener('load', () => {
        if (call !== w) return;
        dress(win.document, CALL_TITLE, CALL_LOOK);
        nameFontsIn(win.document);
        w.unlisten = listenIn(win);
        w.undraw = draw(win);
        w.drawn = true;
        seePlace(w);
        // A reload there loads the empty page again, with nothing drawn and
        // win.closed still false, so it goes as a close does.
        win.addEventListener('pagehide', () => callGone(w));
        changed();
    }, { once: true });
    // A browser may not say the window closed, and one closed before its
    // page loaded says nothing, so the page looks from the start.
    w.looking = setInterval(() => (win.closed ? callGone(w) : seePlace(w)), 1000);
    w.unfollow = follow((s) => !s.call && callGone(w));
    // A call that had ended closed the window before it could stop
    // following.
    if (call !== w) w.unfollow();
    closeWithPage();
    return true;
}

// closeCallWindow closes the call's window, if one is open, which brings
// the pane back.
export function closeCallWindow() {
    if (call) callGone(call);
}

// callGone takes the call's window away, once, however it went.
function callGone(w) {
    if (call !== w) return;
    call = null;
    keepPlace(w);
    forget(w);
    w.unfollow?.();
    try {
        w.undraw?.();
    } catch {
        // A window that closed takes what was drawn with it.
    }
    try {
        w.win.close();
    } catch {
        // Closed already.
    }
    changed();
}

function forget(w) {
    clearInterval(w.looking);
    try {
        w.unlisten?.();
    } catch {
        // A window that closed takes its listeners with it.
    }
}

// closeWithPage has the call's window close as the page closes or
// reloads.
function closeWithPage() {
    if (closesWithPage) return;
    closesWithPage = true;
    window.addEventListener('pagehide', closeCallWindow);
}

// dress gives a window the page's look: its title, stylesheet and theme,
// and look, its body's classes.
function dress(doc, title, look) {
    doc.title = title;
    for (const link of document.querySelectorAll('link[rel="stylesheet"]')) {
        const copy = doc.createElement('link');
        copy.rel = 'stylesheet';
        copy.href = link.href;
        doc.head.append(copy);
    }
    dressTheme(doc);
    doc.documentElement.lang = document.documentElement.lang;
    doc.body.className = look;
}

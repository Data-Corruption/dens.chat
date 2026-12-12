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
const SIZE = 'width=960,height=580';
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
    const win = window.open('/call-window', '', `popup,${SIZE}`);
    if (!win) return false;
    const w = { win, drawn: false };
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
        // A reload there loads the empty page again, with nothing drawn and
        // win.closed still false, so it goes as a close does.
        win.addEventListener('pagehide', () => callGone(w));
        changed();
    }, { once: true });
    // A browser may not say the window closed, and one closed before its
    // page loaded says nothing, so the page looks from the start.
    w.looking = setInterval(() => win.closed && callGone(w), 1000);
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

// Windows of the page's own, which the member can move to another
// monitor, resize and make full screen. They play what the page already
// receives, so they need no sign-in and no connection of their own.
//
// A share the member watches opens in a blank window of the page's
// origin, which the page fills with the share and its controls. Closing
// it brings the share back to the player; stopping watching, leaving the
// call or the share ending closes it.
//
// The call's whole pane opens in the service's own empty page,
// /call-window, since YouTube's player refuses a frame in a blank window,
// which sends no referrer. The page draws the pane there once that page
// has loaded, and the window follows the page's call. Closing or
// reloading it brings the pane back; leaving the call or its end closes
// it.
//
// Closing or reloading the page closes them all.

import { useEffect, useState } from 'preact/hooks';
import { nameFontsIn } from '../appearance/names.js';
import { dressTheme } from '../appearance/theme.js';
import { listenIn, onCall } from './voice.js';

// windows holds each share's open window, by the member whose share it
// plays, and call the call's, while one is open.
const windows = new Map();
let call = null;
const listeners = new Set();
let closesWithPage = false;

// SIZE is a new window's, which fits a 16:9 picture under its title bar.
const SIZE = 'width=960,height=580';
// A share's window is black, for the share to fill; the call's is a
// column the pane fills, as the page's is.
const SHARE_LOOK = 'm-0 h-screen overflow-hidden bg-black';
const CALL_LOOK = 'm-0 flex h-screen flex-col overflow-hidden bg-base-100 text-base-content';
// CALL_TITLE is the call's window's, the same for every call: its page is
// an address of the service's, which the browser keeps in its history,
// where a den's and a channel's names don't belong.
const CALL_TITLE = 'Dens call';

// poppedOut lists the members whose shares play in windows of their own,
// with their windows.
export function poppedOut() {
    return new Map([...windows].map(([member, w]) => [member, w.win]));
}

// onPopOut calls fn as a window opens or closes, the call's among them;
// it returns a function that stops.
export function onPopOut(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
}

function changed() {
    listeners.forEach((fn) => fn());
}

// popOut opens a member's share in a window of its own, named for label, or
// brings its window to the front, and reports whether the browser opened
// one: a browser that blocks pop-ups gives none.
export function popOut(member, label) {
    const open = windows.get(member);
    if (open) {
        open.win.focus();
        return true;
    }
    const win = window.open('', '', `popup,${SIZE}`);
    if (!win) return false;
    dress(win.document, `${label}'s screen`, SHARE_LOOK);
    const w = { win, unlisten: listenIn(win) };
    windows.set(member, w);
    // The window closing brings the share back. A browser may not say so as
    // it closes, so the page also looks.
    const back = () => {
        if (windows.get(member) !== w) return;
        windows.delete(member);
        forget(w);
        changed();
    };
    win.addEventListener('pagehide', back);
    w.looking = setInterval(() => win.closed && back(), 1000);
    closeWithPage();
    changed();
    return true;
}

// popIn closes a member's share's window, if one is open, which brings the
// share back to the player.
export function popIn(member) {
    const w = windows.get(member);
    if (!w) return;
    windows.delete(member);
    forget(w);
    try {
        w.win.close();
    } catch {
        // Closed already.
    }
    changed();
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

// closeWithPage has the page's windows close as the page closes or
// reloads.
function closeWithPage() {
    if (closesWithPage) return;
    closesWithPage = true;
    window.addEventListener('pagehide', () => {
        [...windows.keys()].forEach(popIn);
        closeCallWindow();
    });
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

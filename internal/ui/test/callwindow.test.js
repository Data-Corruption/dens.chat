// The call's pane in a window of its own, without a browser: the window's
// life, from its open through its page's load, where the page dresses and
// draws it under one title for every call, to its going, however it goes,
// which takes away what was drawn and keeps where it was, for the next to
// open there; the pane drawn there, with no menu, no profile, no share, no
// notices, no soundboard and no voice settings, measured by the window's
// own observer; and the line in the pane's place.

import './dom.js';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { h, render as mount } from 'preact';
import { callWindow, closeCallWindow, keptPlace, onPopOut, openCallWindow, placeOf, readWindowPlace, windowFeatures } from '../src/voice/popout.js';
import { BLOCKED, CallWindowed, Pane } from '../src/voice/callpane.jsx';
import { FloatingPlayer } from '../src/voice/player.jsx';
import { setVoice } from '../src/voice/voice.js';

const Node = document.createElement('div').constructor;

// The page's window: what it opens, as window.open gives next, null where
// the browser blocks it; its own pagehide; and its width, wide unless a
// test says, with a mouse.
const opened = [];
let next = null;
const page = {};
const layout = { wide: true };
const query = (wide) => (q) => ({ matches: q.includes('min-width') ? wide() : false, addEventListener() {}, removeEventListener() {} });
globalThis.window = {
    location: { protocol: 'http:', host: 'localhost:1' },
    open(url, name, features) {
        opened.push({ url, name, features });
        return next;
    },
    addEventListener: (type, fn) => (page[type] ||= []).push(fn),
    removeEventListener() {},
    matchMedia: query(() => layout.wide),
};
globalThis.open = window.open;
// What the browser keeps, the window's place among it.
const kept = new Map();
globalThis.localStorage = { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, String(v)), removeItem: (k) => kept.delete(k) };
const PLACE = 'DENS_CALL_WINDOW';
const keptPlaceNow = () => JSON.parse(kept.get(PLACE) ?? 'null');
// at puts a window at a place on the screen, as the browser says it; one
// that's gone says nothing.
const at = (win, x, y, w, h) => Object.assign(win, { screenX: x, screenY: y, innerWidth: w, innerHeight: h });
// A browser that shares screens and makes calls.
globalThis.RTCPeerConnection = class {};
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { userAgent: '', mediaDevices: { getDisplayMedia: async () => null } } });
// The page's stylesheet, theme and language, which the window takes.
document.querySelectorAll = (selector) => (selector === 'link[rel="stylesheet"]' ? [{ href: 'http://localhost:1/assets/css/output.css' }] : []);
document.documentElement.lang = 'en';
document.documentElement.setAttribute('data-theme', 'dark');
document.documentElement.style.getPropertyValue = () => '';
document.addEventListener = () => {};
document.removeEventListener = () => {};
// The phone layout's notices read the voice keys, which start the page's
// stream to the service: a socket that opens and says nothing, and a wait
// for it that doesn't hold the tests open.
globalThis.WebSocket = class {
    static CONNECTING = 0;
    static OPEN = 1;
    readyState = 1;
    addEventListener() {}
    send() {}
};
const realSetTimeout = setTimeout;
globalThis.setTimeout = (fn, ms, ...args) => {
    const t = realSetTimeout(fn, ms, ...args);
    if (ms >= 1000) t.unref();
    return t;
};

// The page's look at each window, every second, runs when a test says.
const looks = new Set();
const realSetInterval = setInterval;
const realClearInterval = clearInterval;
globalThis.setInterval = (fn, ms, ...args) => {
    if (ms !== 1000) return realSetInterval(fn, ms, ...args);
    const look = { fn };
    looks.add(look);
    return look;
};
globalThis.clearInterval = (t) => (looks.has(t) ? looks.delete(t) : realClearInterval(t));
const look = () => [...looks].forEach((l) => l.fn());

// listens gives an object listeners, kept by type in heard.
function listens(heard) {
    return {
        heard,
        addEventListener(type, fn, how) {
            (heard[type] ||= []).push({ fn, once: !!how?.once });
        },
        removeEventListener(type, fn) {
            heard[type] = (heard[type] || []).filter((l) => l.fn !== fn);
        },
    };
}

// callWin is a window as the browser opens one: the document its page
// loads, and what closing it does, a pagehide as it goes.
function callWin() {
    const head = document.createElement('head');
    head.append = (node) => head.appendChild(node);
    const doc = {
        title: 'Dens', documentElement: document.createElement('html'), head, body: document.createElement('body'),
        createElement: (name) => document.createElement(name), ...listens({}),
    };
    return {
        document: doc, closed: false, focused: 0, ...listens({}),
        fire(type) {
            for (const l of [...(this.heard[type] || [])]) {
                if (l.once) this.removeEventListener(type, l.fn);
                l.fn({ type });
            }
        },
        focus() {
            this.focused += 1;
        },
        close() {
            if (this.closed) return;
            this.closed = true;
            this.fire('pagehide');
        },
    };
}

// fakeCalls stands in for the page's call, which the window follows
// through onCall: first is how it stands as the window opens, and say
// tells of a change.
function fakeCalls(first = { call: { den: 'd1', channel: '5' } }) {
    const fns = new Set();
    return {
        onCall(fn) {
            fns.add(fn);
            fn(first);
            return () => fns.delete(fn);
        },
        say: (s) => [...fns].forEach((fn) => fn(s)),
        following: () => fns.size,
    };
}

// drawer draws a window, saying which, and counts what it took away.
function drawer() {
    const d = { drawn: [], taken: 0 };
    d.draw = (win) => {
        d.drawn.push(win);
        return () => (d.taken += 1);
    };
    return d;
}

// opens opens the call's window, from a fresh window, which place puts
// somewhere on the screen, and loads its page.
function opens(calls = fakeCalls(), d = drawer(), place = (w) => w) {
    const win = place(callWin());
    next = win;
    openCallWindow(d.draw, calls.onCall);
    win.fire('load');
    return { win, calls, d };
}

const marked = (name) => (n) => n.attributes[name] !== undefined;
const press = (node) => node.dispatch('click', { target: node });
const buttons = (node, out = []) => {
    if (node.localName === 'button') out.push(node);
    for (const child of node.childNodes || []) buttons(child, out);
    return out;
};
const labels = (node) => buttons(node).map((b) => b.attributes['aria-label']);
const wait = (ms = 60) => new Promise((resolve) => setTimeout(resolve, ms));

test("the call's window opens on the service's empty page, dressed and drawn once that page loads, and a second press brings it forward", () => {
    const win = callWin();
    next = win;
    const d = drawer();
    const calls = fakeCalls();
    let told = 0;
    const stop = onPopOut(() => (told += 1));
    const before = opened.length;
    try {
        assert.equal(openCallWindow(d.draw, calls.onCall), true);
        assert.deepEqual(opened.at(-1), { url: '/call-window', name: '', features: 'popup,width=960,height=580' });
        assert.equal(callWindow(), null, 'nothing drawn until its page loads');
        assert.deepEqual(d.drawn, []);
        // The blank document going, as the page arrives, fires pagehide on
        // the window: it stays.
        win.fire('pagehide');
        assert.equal(win.closed, false);

        win.fire('load');
        assert.equal(callWindow(), win);
        assert.deepEqual(d.drawn, [win]);
        assert.equal(told, 1);
        const doc = win.document;
        // The window's page is in the browser's history, on disk, where a
        // den's and a channel's names don't belong.
        assert.equal(doc.title, 'Dens call');
        assert.deepEqual(doc.head.childNodes.map((l) => [l.localName, l.rel, l.href]), [['link', 'stylesheet', 'http://localhost:1/assets/css/output.css']]);
        assert.equal(doc.documentElement.getAttribute('data-theme'), 'dark');
        assert.equal(doc.documentElement.lang, 'en');
        assert.match(doc.body.className, /\bflex-col\b/, 'a column the pane fills');
        assert.equal(win.heard.keydown.length, 1, 'the voice keys are heard there');

        assert.equal(openCallWindow(d.draw, calls.onCall), true);
        assert.equal(win.focused, 1);
        assert.equal(opened.length, before + 1, 'and none other opens');
        assert.deepEqual(d.drawn, [win]);
    } finally {
        stop();
        closeCallWindow();
    }
});

test('the window goes once, as it closes, reloads or is brought back, and as the page goes, and leaves nothing behind', () => {
    for (const how of ['reload', 'closed', 'back', 'page']) {
        const { win, calls, d } = opens();
        let told = 0;
        const stop = onPopOut(() => (told += 1));
        // A reload loads the empty page again, with win.closed still false;
        // a browser may say nothing of a close.
        if (how === 'reload') win.fire('pagehide');
        if (how === 'closed') {
            win.closed = true;
            look();
        }
        if (how === 'back') closeCallWindow();
        if (how === 'page') page.pagehide.forEach((fn) => fn());
        stop();
        assert.equal(callWindow(), null, how);
        assert.equal(win.closed, true, `${how}: closed`);
        assert.equal(d.taken, 1, `${how}: what was drawn taken away`);
        assert.equal(told, 1, `${how}: once`);
        assert.equal(win.heard.keydown.length, 0, `${how}: the keys heard there no more`);
        assert.equal(win.document.heard.visibilitychange.length, 0, `${how}: nor its visibility`);
        assert.equal(calls.following(), 0, `${how}: the call followed no more`);
        assert.equal(looks.size, 0, `${how}: the window looked at no more`);
    }
});

test('a window closed before its page loads is noticed, and never drawn; one the browser blocks is none', () => {
    const win = callWin();
    next = win;
    const d = drawer();
    openCallWindow(d.draw, fakeCalls().onCall);
    win.closed = true;
    look();
    win.fire('load');
    assert.deepEqual(d.drawn, []);
    assert.equal(callWindow(), null);
    assert.equal(looks.size, 0);

    next = null;
    assert.equal(openCallWindow(d.draw, fakeCalls().onCall), false);
    assert.equal(callWindow(), null);
    assert.equal(looks.size, 0);
});

test("the window follows the page's call through a move, and closes as it ends, or at once for one that ended as it opened", () => {
    const { win, calls, d } = opens();
    calls.say({ call: { den: 'd1', channel: '6' } });
    assert.equal(callWindow(), win, 'a move keeps it');
    calls.say({ call: null });
    assert.equal(callWindow(), null);
    assert.equal(win.closed, true);
    assert.equal(d.taken, 1);
    assert.equal(calls.following(), 0);

    const late = callWin();
    next = late;
    const ended = fakeCalls({ call: null });
    assert.equal(openCallWindow(drawer().draw, ended.onCall), true);
    assert.equal(late.closed, true);
    assert.equal(ended.following(), 0, 'it follows no call that ended');
    assert.equal(looks.size, 0);
    assert.equal(callWindow(), null);
});

// What the pane measures with: the observer of the window its element is
// in, realm.
let realm = null;
Object.defineProperty(Node.prototype, 'ownerDocument', { configurable: true, get: () => realm.document });
function realmOf() {
    const r = { observed: 0 };
    r.ResizeObserver = class {
        observe() {
            r.observed += 1;
        }
        disconnect() {}
    };
    r.document = { defaultView: r };
    return r;
}

// paneWin is the call's window as the pane takes it: its document, and its
// own width.
function paneWin(wide = true) {
    return { document: { ...listens({}) }, matchMedia: query(() => wide) };
}

const me = { id: '1', username: 'ana', display_name: 'Ana' };
const bob = { id: '2', username: 'bob', display_name: 'Bob' };
const calls = [{ channel_id: '5', members: [{ id: '1' }, { id: '2', muted: true }, { id: '3', sharing: true }] }];
const cat = { id: '3', username: 'cat', display_name: 'Cat' };
const view = { name: 'Den', me, members: [me, bob, cat], calls };
const den = { den: 'd1', me: '1', role: 'member', away: true, limits: {}, calls, soundLimits: { sounds: 50 }, sounds: [{ id: '1', name: 'Horn', duration_ms: 900 }] };
const paneProps = (more = {}) => ({
    denID: 'd1', view, members: new Map(view.members.map((m) => [m.id, m])), channel: { id: '5', name: 'Lounge' }, staffMuted: false,
    onProfile: () => {}, moving: null,
    call: { den: 'd1', channel: '5', status: 'connected', muted: false, deafened: false, sealed: true, since: 0 },
    notice: null, speaking: new Set(), sounding: '', volumes: {}, share: null, shareNotice: null, watched: [], den, board: { waitUntil: 0, notice: '' },
    ...more,
});

test("the pane in its window has no menu, no profile, no window button and a lock that opens nothing", async () => {
    const root = document.createElement('div');
    const own = realmOf();
    realm = own;
    try {
        mount(h(Pane, paneProps({ win: paneWin() })), root);
        await wait();
        assert.ok(root.find(marked('data-call-pane')));
        assert.ok(root.find(marked('data-call-tiles')));
        assert.ok(root.find(marked('data-share-tile')), "a share's tile, to watch it");
        assert.ok(own.observed > 0, "measured by the window's own observer");
        assert.equal(root.find(marked('data-call-menu')), null, 'no ⋯');
        assert.equal(root.find(marked('data-call-window')), null);
        const bobs = root.find((n) => n.attributes['data-call-tile'] === '2');
        assert.ok(!buttons(bobs).some((b) => b.find(marked('data-avatar'))), "a member's picture and name are plain, no button");
        assert.match(bobs.textContent, /Bob/);
        assert.equal(bobs.listeners.contextmenu, undefined, 'and a right click opens nothing');
        const lock = root.find(marked('data-call-lock'));
        assert.equal(lock.localName, 'span');
        assert.equal(lock.attributes['aria-label'], 'The call is end-to-end encrypted');
    } finally {
        mount(null, root);
    }

    // The same pane in the page has all of them.
    const page = realmOf();
    realm = page;
    try {
        mount(h(Pane, paneProps()), root);
        await wait();
        assert.ok(page.observed > 0);
        assert.equal(root.find(marked('data-call-menu')).attributes['aria-label'], 'Options for Bob in the call');
        const bobs = root.find((n) => n.attributes['data-call-tile'] === '2');
        assert.ok(buttons(bobs).some((b) => b.find(marked('data-avatar'))), 'their name opens their profile');
        const opener = root.find(marked('data-call-window'));
        assert.equal(opener.attributes['aria-label'], 'Open the call in a window of its own');
        assert.equal(opener.attributes.title, 'Open in a window of its own');
        assert.equal(root.find(marked('data-call-lock')).localName, 'button');
        assert.deepEqual(labels(root.find(marked('data-call-foot'))),
            ['Share your screen', 'Mute', 'Deafen', 'Away', 'Soundboard', 'Voice settings', 'Leave the call']);

        // A browser that blocks the window says so.
        next = null;
        press(opener);
        await wait(10);
        assert.equal(opened.at(-1).url, '/call-window');
        assert.match(root.find((n) => n.attributes.role === 'status').textContent, /allow pop-ups for Dens/);
        assert.equal(callWindow(), null);
    } finally {
        mount(null, root);
    }
});

test("the window's foot holds Mute, Deafen, Away and Leave alone: no Share, nor Stop sharing while the page shares", async () => {
    const root = document.createElement('div');
    realm = realmOf();
    const live = { status: 'live', sound: false, preview: false, stream: null };
    try {
        for (const share of [null, live]) {
            mount(h(Pane, paneProps({ win: paneWin(), share })), root);
            await wait();
            assert.deepEqual(labels(root.find(marked('data-call-foot'))), ['Mute', 'Deafen', 'Away', 'Leave the call'], share ? 'sharing' : 'not sharing');
            mount(null, root);
        }
        mount(h(Pane, paneProps({ share: live })), root);
        await wait();
        assert.ok(labels(root.find(marked('data-call-foot'))).includes('Stop sharing your screen'), "the page's foot stops it");
    } finally {
        mount(null, root);
    }
});

test("the pane in its window shows no notices, narrow or not: the block in the page has them, and Push to talk's opens the settings there", async () => {
    const root = document.createElement('div');
    realm = realmOf();
    const notice = /Push to talk has no key|Muted by staff/;
    setVoice({ mode: 'ptt' });
    // The page on the phone layout, whose own pane would show them.
    layout.wide = false;
    try {
        for (const wide of [false, true]) {
            mount(h(Pane, paneProps({ win: paneWin(wide), staffMuted: true })), root);
            await wait();
            const foot = root.find(marked('data-call-foot')).parentNode;
            assert.doesNotMatch(foot.textContent, notice, wide ? 'a wide window' : 'a narrow window');
            assert.ok(!buttons(foot).some((b) => /set one/.test(b.textContent)), 'no button to the voice settings');
            mount(null, root);
        }
        // The page's own pane on the phone layout, whose block is off screen,
        // shows them.
        mount(h(Pane, paneProps({ staffMuted: true })), root);
        await wait();
        assert.match(root.find(marked('data-call-foot')).parentNode.textContent, /Push to talk has no key: set one/);
    } finally {
        layout.wide = true;
        setVoice({ mode: 'voice' });
        mount(null, root);
    }
});

test("a share on the window's stage hears that window's full screen", async () => {
    const root = document.createElement('div');
    realm = realmOf();
    const watched = [{ member: '3', label: 'Cat', stream: null, volume: 1 }];
    const win = paneWin();
    try {
        mount(h(Pane, paneProps({ win, watched })), root);
        await wait();
        assert.ok(root.find(marked('data-call-stage')));
        assert.equal(win.document.heard.fullscreenchange.length, 1);
    } finally {
        mount(null, root);
    }
});

test("the pane's place says the call is in its window, after the header's lead, and Bring it back closes the window", async () => {
    const { win, d } = opens();
    const root = document.createElement('div');
    try {
        mount(h(CallWindowed, { lead: h('button', { 'data-lead': '' }, 'Channels') }), root);
        const line = root.find(marked('data-call-windowed'));
        assert.match(line.textContent, /The call is in a window of its own/);
        assert.equal(line.childNodes[0].attributes['data-lead'], '');
        press(buttons(line).find((b) => b.textContent === 'Bring it back'));
        assert.equal(callWindow(), null);
        assert.equal(win.closed, true);
        assert.equal(d.taken, 1);
    } finally {
        mount(null, root);
        closeCallWindow();
    }
});

test("the call's window's place reads only as one a screen could hold, and a new window asks for it", () => {
    const place = { x: -1920, y: 40, w: 1280, h: 720 };
    assert.deepEqual(readWindowPlace(JSON.stringify(place)), place, 'on a screen to the left');
    assert.deepEqual(readWindowPlace('{"x":0,"y":0,"w":320,"h":240,"more":1}'), { x: 0, y: 0, w: 320, h: 240 }, 'and nothing more');
    for (const junk of ['', 'null', '[]', '{', '"x"', '{"x":0,"y":0,"w":960}', '{"x":0,"y":0,"w":"960","h":580}', '{"x":0.5,"y":0,"w":960,"h":580}',
        '{"x":0,"y":0,"w":100,"h":580}', '{"x":0,"y":0,"w":960,"h":100}', '{"x":0,"y":0,"w":99999,"h":580}', '{"x":99999,"y":0,"w":960,"h":580}',
        '{"x":0,"y":-99999,"w":960,"h":580}', '{"x":null,"y":0,"w":960,"h":580}', '{"x":0,"y":0,"w":1e400,"h":580}']) {
        assert.equal(readWindowPlace(junk), null, junk);
    }
    assert.equal(windowFeatures(null), 'popup,width=960,height=580', 'a first window, where the browser puts it');
    assert.equal(windowFeatures(place), 'popup,width=1280,height=720,left=-1920,top=40');
    assert.deepEqual(placeOf({ screenX: 10, screenY: 20, innerWidth: 800, innerHeight: 600 }), { x: 10, y: 20, w: 800, h: 600 });
    assert.equal(placeOf({ screenX: 10.5, screenY: 20, innerWidth: 800, innerHeight: 600 }), null, "a window that doesn't say in whole pixels");
    assert.equal(placeOf({}), null, 'nor one that says nothing, as a closed one');
});

test("the call's window opens where the last one was, at the size it had, however that one went", () => {
    const moved = { x: -1800, y: 40, w: 1280, h: 720 };
    for (const how of ['reload', 'back', 'call', 'page', 'closed', 'unseen']) {
        kept.clear();
        const { win, calls } = opens(fakeCalls(), drawer(), (w) => at(w, 100, 50, 960, 580));
        // The member drags it to another screen and resizes it there.
        at(win, moved.x, moved.y, moved.w, moved.h);
        // Its place is read as it goes, where it still says.
        if (how === 'reload') win.fire('pagehide');
        if (how === 'back') closeCallWindow();
        if (how === 'call') calls.say({ call: null });
        if (how === 'page') page.pagehide.forEach((fn) => fn());
        // A window that's gone says nothing, so what the page last saw of
        // it is kept: closed by the member, and closed with no word of it.
        if (how === 'closed' || how === 'unseen') look();
        if (how === 'closed') {
            at(win, 0, 0, 0, 0);
            win.close();
        }
        if (how === 'unseen') {
            at(win, 0, 0, 0, 0);
            win.closed = true;
            look();
        }
        assert.equal(callWindow(), null, how);
        assert.deepEqual(keptPlaceNow(), moved, how);
        assert.deepEqual([...kept.keys()], [PLACE], `${how}: and nothing else`);

        const again = opens();
        assert.equal(opened.at(-1).features, 'popup,width=1280,height=720,left=-1800,top=40', `${how}: the next opens there`);
        closeCallWindow();
        assert.deepEqual(keptPlaceNow(), moved, `${how}: a window that says no place leaves what's kept`);
        assert.equal(again.win.closed, true);
    }
});

test("a place that isn't one is never kept: a window off every screen, one not yet drawn, and one that never says", () => {
    kept.clear();
    // Minimized, as Windows says it, after the page saw it at a place.
    const { win } = opens(fakeCalls(), drawer(), (w) => at(w, 100, 50, 960, 580));
    at(win, 300, 200, 800, 600);
    look();
    at(win, -32000, -32000, 160, 28);
    look();
    closeCallWindow();
    assert.deepEqual(keptPlaceNow(), { x: 300, y: 200, w: 800, h: 600 }, 'the last place it was seen at');

    // A share played full screen there makes the window the screen's size,
    // which the call's end then finds it at.
    kept.clear();
    const full = opens(fakeCalls(), drawer(), (w) => at(w, 100, 50, 960, 580));
    at(full.win, 300, 200, 800, 600);
    look();
    full.win.document.fullscreenElement = {};
    at(full.win, 0, 0, 1920, 1080);
    look();
    full.calls.say({ call: null });
    assert.deepEqual(keptPlaceNow(), { x: 300, y: 200, w: 800, h: 600 }, 'where it was before the full screen');

    // A window closed before its page loaded was never drawn.
    kept.clear();
    const early = at(callWin(), 10, 10, 960, 580);
    next = early;
    openCallWindow(drawer().draw, fakeCalls().onCall);
    look();
    closeCallWindow();
    assert.equal(kept.has(PLACE), false, 'nothing drawn, nothing kept');

    // What a page kept that is no place stays as it was, unread and
    // unwritten, while the window says none.
    kept.set(PLACE, '{"x":0,"y":0,"w":10,"h":10}');
    opens();
    assert.equal(opened.at(-1).features, 'popup,width=960,height=580');
    closeCallWindow();
    assert.equal(kept.get(PLACE), '{"x":0,"y":0,"w":10,"h":10}');
});

test("a window nobody moved or resized keeps the place it was asked for, whatever the browser says of it, so it doesn't creep from one open to the next", () => {
    const asked = { x: 200, y: 100, w: 1000, h: 700 };
    kept.clear();
    kept.set(PLACE, JSON.stringify(asked));
    // A browser under a page's zoom says another size and place than it
    // was asked for.
    let { win } = opens(fakeCalls(), drawer(), (w) => at(w, 160, 80, 800, 560));
    look();
    closeCallWindow();
    assert.deepEqual(keptPlaceNow(), asked, 'left alone');
    // Resized where it stands, its size is as the browser says, its place
    // as asked; and moved, the other way round.
    ({ win } = opens(fakeCalls(), drawer(), (w) => at(w, 160, 80, 800, 560)));
    at(win, 160, 80, 900, 560);
    closeCallWindow();
    assert.deepEqual(keptPlaceNow(), { x: 200, y: 100, w: 900, h: 560 }, 'resized');
    kept.set(PLACE, JSON.stringify(asked));
    ({ win } = opens(fakeCalls(), drawer(), (w) => at(w, 160, 80, 800, 560)));
    at(win, 400, 80, 800, 560);
    closeCallWindow();
    assert.deepEqual(keptPlaceNow(), { x: 400, y: 80, w: 1000, h: 700 }, 'moved');
    // A first window is where the browser put it, at a new window's size.
    kept.clear();
    opens(fakeCalls(), drawer(), (w) => at(w, 60, 70, 768, 464));
    closeCallWindow();
    assert.deepEqual(keptPlaceNow(), { x: 60, y: 70, w: 960, h: 580 });

    const first = { x: 1, y: 2, w: 800, h: 600 };
    assert.deepEqual(keptPlace(first, first, asked), asked);
    assert.deepEqual(keptPlace({ ...first, y: 3 }, first, asked), { x: 1, y: 3, w: 1000, h: 700 });
    assert.deepEqual(keptPlace({ ...first, h: 601 }, first, asked), { x: 200, y: 100, w: 800, h: 601 });
    assert.deepEqual(keptPlace(first, first, { w: 960, h: 580 }), { x: 1, y: 2, w: 960, h: 580 }, 'a window the browser placed');
});

test("a member muted for the member here has a struck speaker on their tile, at 0 alone, apart from their own mute's mark, in the page and the window", async () => {
    const root = document.createElement('div');
    realm = realmOf();
    const tile = (id) => root.find((n) => n.attributes['data-call-tile'] === id);
    try {
        for (const win of [undefined, paneWin()]) {
            const where = win ? 'the window' : 'the page';
            // Bob, who muted himself too, and Cat, at 0 for the member here.
            mount(h(Pane, paneProps({ win, volumes: { 'd1:2': 0, 'd1:3': 0, 'd1:1': 0 } })), root);
            await wait();
            for (const id of ['2', '3']) {
                const mark = tile(id).find(marked('data-muted-here'));
                assert.ok(mark, `${where}: ${id}`);
                assert.equal(mark.parentNode.attributes['aria-label'], 'muted for you', where);
                const tip = tile(id).find((n) => n.attributes.id === `tile-muted-here-${id}`);
                assert.equal(tip.attributes.role, 'tooltip');
                assert.equal(tip.textContent, 'Muted for you alone', where);
            }
            const own = buttons(tile('2')).filter((b) => b.attributes['aria-label'] === 'muted');
            assert.equal(own.length, 1, `${where}: his own mute keeps its mark, a struck microphone`);
            assert.equal(own[0].find(marked('data-muted-here')), null);
            assert.equal(buttons(tile('3')).some((b) => b.attributes['aria-label'] === 'muted'), false, `${where}: and one muted here alone has none of it`);
            assert.equal(tile('1').find(marked('data-muted-here')), null, `${where}: never the member's own`);

            mount(h(Pane, paneProps({ win, volumes: { 'd1:2': 0.05, 'd1:3': 2 } })), root);
            await wait();
            assert.equal(root.find(marked('data-muted-here')), null, `${where}: nothing at any other volume`);
            mount(h(Pane, paneProps({ win })), root);
            await wait();
            assert.equal(root.find(marked('data-muted-here')), null, `${where}: nor at full`);
            mount(null, root);
        }
    } finally {
        mount(null, root);
    }
});

test("the floating player's bar opens the call's window, says why where the browser blocks it, and has no such button on a browser with none", async () => {
    const root = document.createElement('div');
    const state = { call: { den: 'd1', channel: '5', status: 'connected', since: 1 }, watched: [{ member: '2', label: 'Bob', stream: null, volume: 1 }], share: null, room: null, den: null };
    const draw = async () => {
        mount(h(FloatingPlayer, { ...state }), root);
        await new Promise((r) => setTimeout(r, 130));
    };
    const pop = () => root.find((n) => n.attributes?.['data-player-window'] !== undefined);
    const press = async (b) => {
        b.dispatch('click', { target: b, currentTarget: b, preventDefault() {}, stopPropagation() {} });
        await new Promise((r) => setTimeout(r, 130));
    };
    const devices = navigator.mediaDevices.getDisplayMedia;
    try {
        await draw();
        const before = opened.length;
        next = null;
        await press(pop());
        assert.equal(opened.length, before + 1);
        assert.equal(opened.at(-1).url, '/call-window');
        assert.ok(root.textContent.includes(BLOCKED), 'the bar says the browser blocked it');

        navigator.mediaDevices.getDisplayMedia = undefined;
        await draw();
        assert.equal(pop(), null);
        assert.ok(root.find((n) => n.attributes?.['data-player-maximize'] !== undefined), 'the pane opens in the page all the same');
    } finally {
        navigator.mediaDevices.getDisplayMedia = devices;
        mount(null, root);
    }
});

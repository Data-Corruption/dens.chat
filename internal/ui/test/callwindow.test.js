// The call's pane in a window of its own, without a browser: the window's
// life, from its open through its page's load, where the page dresses and
// draws it under one title for every call, to its going, however it goes,
// which takes away what was drawn; the pane drawn there, with no menu, no
// profile, no share, no notices, no soundboard and no voice settings,
// measured by the window's own observer; and the line in the pane's place.

import './dom.js';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { h, render as mount } from 'preact';
import { callWindow, closeCallWindow, onPopOut, openCallWindow } from '../src/voice/popout.js';
import { CallWindowed, Pane } from '../src/voice/callpane.jsx';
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

// opens opens the call's window, from a fresh window, and loads its page.
function opens(calls = fakeCalls(), d = drawer()) {
    const win = callWin();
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

test("a share on the window's stage hears that window's full screen, and offers no window of its own", async () => {
    const root = document.createElement('div');
    realm = realmOf();
    const watched = [{ member: '3', label: 'Cat', stream: null, volume: 1 }];
    const opener = "Open Cat's screen in a window of its own";
    const win = paneWin();
    try {
        mount(h(Pane, paneProps({ win, watched })), root);
        await wait();
        const stage = root.find(marked('data-call-stage'));
        assert.ok(stage);
        assert.equal(win.document.heard.fullscreenchange.length, 1);
        assert.ok(!labels(stage).includes(opener));
        mount(null, root);
        mount(h(Pane, paneProps({ watched })), root);
        await wait();
        assert.ok(labels(root.find(marked('data-call-stage'))).includes(opener), 'in the page it has one');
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

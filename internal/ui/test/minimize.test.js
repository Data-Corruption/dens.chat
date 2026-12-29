// The floating player minimized, without a browser: its rules, for the
// page's call alone and kept by nothing; the player out of sight with its
// shares playing on and nothing dropped; the call's block's tab, which
// brings it back, with the room and without, and shows only where the
// player would float, as a click that asks to see something in it does; a
// share watched again by itself left out of sight; the line said first
// with the room in it, dismissed for good or left as it was; and each way
// a room's frame could come to be under a minimized player: the room
// opened on the pane's stage, in the call's window, or on the phone
// layout, then a text channel again.

import { browser, findAll, has, kept, layout, press, settle } from './page.js';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { h, render as mount } from 'preact';
import { setYouTubePlayers } from '../src/chat/links.js';
import { setPaneShown } from '../src/voice/pane.js';

globalThis.IntersectionObserver = class {
    constructor(cb) {
        this.cb = cb;
    }
    observe() {
        queueMicrotask(() => this.cb([{ isIntersecting: true }]));
    }
    disconnect() {}
};
globalThis.ResizeObserver = class {
    observe() {}
    disconnect() {}
};
// A mouse, as a desktop's, in a window as wide as layout says.
globalThis.window.matchMedia = (q) => ({ matches: q === '(pointer: coarse)' ? false : layout.wide, addEventListener() {}, removeEventListener() {} });
// A share's tile plays its stream, which the member's own preview has here.
Object.getPrototypeOf(document.createElement('div')).play = () => Promise.resolve();
// The page's theme, which the call's window takes as it loads.
document.documentElement.style.getPropertyValue = () => '';

const { RoomWire, openRoom, roomOpen } = await import('../src/voice/roomview.jsx');
const { callBlocks, minimizeNote, minimizePlayer, minimizedIn, minimizedNow, minimizedPlayer, restorePlayer, setMinimizeNote } = await import('../src/voice/minimize.js');
const { DockedPlayerOf, FloatingPlayer } = await import('../src/voice/player.jsx');
const { CallBlockOf, CallMembers, PlayerTab } = await import('../src/voice/voice.jsx');
const { Pane } = await import('../src/voice/callpane.jsx');
const { closeCallWindow, openCallWindow } = await import('../src/voice/popout.js');
const { listenForFocus } = await import('../src/core/focus.js');
const { nav } = await import('../src/core/nav.js');
// Escape closes the layer on top, as the app has the window hear it.
listenForFocus(window, () => nav().escape());

const ID = 'dQw4w9WgXcQ';
const OTHER = 'aaaaaaaaaaa';

// wire stands in for the call's: what the room sends, in order, and the
// call's snapshots, now the latest.
function wire(now) {
    const w = { sent: [], fns: new Set(), now };
    w.send = (t, body) => {
        w.sent.push([t, body]);
        return true;
    };
    w.onCall = (fn) => {
        w.fns.add(fn);
        fn(w.now);
        return () => w.fns.delete(fn);
    };
    w.clearSaid = () => {};
    // say tells of the call's next snapshot.
    w.say = (next) => {
        w.now = next;
        [...w.fns].forEach((fn) => fn(next));
    };
    return w;
}

const call = { den: 'd1', channel: '5', status: 'connected', muted: false, deafened: false, sealed: true, since: 1, label: { den: 'Den', channel: 'Lounge' } };
const KEY = 'd1 5 1';
const names = new Map([['1', 'Ana'], ['2', 'Bob']]);
const denOf = (more = {}) => ({
    den: 'd1', me: '1', role: 'member', watch: true, away: false, limits: {}, calls: [{ channel_id: '5', members: [{ id: '1' }, { id: '2', sharing: true }] }], names,
    soundLimits: null, sounds: [], ...more,
});
const roomOf = () => ({ channel_id: '5', counter: 4, playing: true, position_ms: 0, queue: [{ id: '31', video: ID, by: '2' }, { id: '32', video: OTHER, by: '2' }], viewers: [], at: 0 });
const bob = { member: '2', label: 'Bob', stream: null, volume: 1 };
const own = { status: 'live', sound: true, preview: true, stream: { id: 'own' } };
const snapshot = (more = {}) => ({ call, watched: [bob], share: null, room: roomOf(), den: denOf(), ...more });
const block = (s) => ({ denID: 'd1', roomy: false, notice: null, shareNotice: null, sounding: '', board: { waitUntil: 0, notice: '' }, speaking: new Set(), ...s });

// The call's pane, as roomview.test.js draws it.
const me = { id: '1', username: 'ana', display_name: 'Ana' };
const bobMember = { id: '2', username: 'bob', display_name: 'Bob' };
const paneProps = (s, more = {}) => ({
    denID: 'd1', members: new Map([me, bobMember].map((m) => [m.id, m])), channel: { id: '5', name: 'Lounge' }, staffMuted: false, onProfile: () => {}, moving: null,
    notice: null, speaking: new Set(), sounding: '', volumes: {}, shareNotice: null, board: { waitUntil: 0, notice: '' }, roomSaid: null,
    view: { name: 'Den', me, members: [me, bobMember], calls: s.den.calls, groups: [], channels: [{ id: '10', kind: 'text', name: 'general', position: 0 }, { id: '5', kind: 'voice', name: 'Lounge', position: 1 }] },
    ...s, ...more,
});

const one = (root, name, value) => root.find(has(name, value));
const click = (node) => node.dispatch('click', { target: node, currentTarget: node, preventDefault() {}, stopPropagation() {} });
const wait = () => settle(130);
const player = (root) => root.find((n) => n.localName === 'section');
const videos = (root) => findAll(root, (n) => n.localName === 'video');
const button = (root, text) => root.find((n) => n.localName === 'button' && n.textContent.trim() === text);

// draw mounts what, with w as the room's wire, and returns its root.
async function draw(w, what, root = document.createElement('div')) {
    mount(h(RoomWire.Provider, { value: w }, what), root);
    await wait();
    return root;
}

// page draws the floating player and the call's block, as the page has
// them, for the snapshot s.
const page = (w, s, root) => draw(w, h('div', null, h(FloatingPlayer, s), h(CallBlockOf, block(s))), root);

// minimized says whether root's player is minimized: out of sight, and
// marked so.
function minimized(root) {
    const section = player(root);
    const marked = section?.attributes['data-minimized'] !== undefined;
    assert.equal(marked, /\bhidden\b/.test(section?.attributes.class || ''), 'marked minimized exactly where it is hidden');
    return marked;
}

// noRoomMinimized holds the rule YouTube's policies ask for: no room's
// frame in a minimized player, however it came there.
function noRoomMinimized(root, what) {
    for (const section of findAll(root, has('data-minimized'))) {
        assert.equal(one(section, 'data-room-cell'), null, what);
        assert.equal(section.find((n) => n.localName === 'iframe'), null, what);
    }
}

// reset leaves the page as the next test expects: the room closed, the
// player shown, the line on, the pane hidden and the window wide.
function reset(w, ...roots) {
    openRoom(call, false, w);
    restorePlayer();
    setMinimizeNote(true);
    setPaneShown(false);
    layout.wide = true;
    for (const root of roots) mount(null, root);
}

test("minimized holds in its call while there's a share or a room to come back to, and never with the room open", () => {
    const shares = { key: KEY, room: false };
    const withRoom = { key: KEY, room: true };
    const cases = [
        [null, KEY, 1, false, true, false, 'nothing minimized'],
        [shares, KEY, 1, false, true, true, 'a share to come back to'],
        [shares, 'd1 5 2', 1, false, true, false, 'another call, as after a move'],
        [shares, '', 1, false, true, false, 'no call'],
        [shares, KEY, 0, false, true, false, 'nothing left to show'],
        [withRoom, KEY, 0, false, true, true, 'the room to come back to'],
        [withRoom, KEY, 0, false, false, false, 'a den without rooms has none'],
        [withRoom, KEY, 0, true, true, false, 'the room open'],
        [shares, KEY, 2, true, true, false, 'the room open beside shares'],
    ];
    for (const [min, key, held, roomOpen, rooms, want, what] of cases) assert.equal(minimizedNow(min, key, { held, roomOpen, rooms }), want, what);
    assert.equal(minimizedIn(shares, KEY), true);
    assert.equal(minimizedIn(shares, 'd1 5 2'), false);
    assert.equal(minimizedIn(null, KEY), false);
});

test("the player minimized is the page's alone, the browser keeping none of it; opening the room ends it, and turning players off forgets the room", () => {
    const w = wire(snapshot());
    const before = JSON.stringify([...kept]);
    try {
        minimizePlayer(KEY, true);
        assert.deepEqual(minimizedPlayer(), { key: KEY, room: true });
        assert.equal(JSON.stringify([...kept]), before, 'nothing kept');
        restorePlayer();
        assert.equal(minimizedPlayer(), null);

        minimizePlayer(KEY, true);
        openRoom(call, true, w);
        assert.equal(minimizedPlayer(), null, 'every open ends it');
        assert.equal(roomOpen(call), true);
        openRoom(call, false, w);

        minimizePlayer(KEY, true);
        setYouTubePlayers(false);
        assert.deepEqual(minimizedPlayer(), { key: KEY, room: false }, 'no room to open again');
    } finally {
        setYouTubePlayers(true);
        reset(w);
    }
});

test('minimized, the player keeps its shares and the preview playing out of sight, drops nothing, and the tab brings it back', async () => {
    const s = snapshot({ share: own });
    const w = wire(s);
    const root = await page(w, s);
    try {
        const before = videos(root);
        assert.equal(before.length, 2, "Bob's share and the member's own screen");
        assert.equal(one(root, 'data-player-tab'), null, 'no tab while the player shows');
        const bar = one(root, 'data-player-minimize').parentNode;
        const titles = findAll(bar, (n) => n.localName === 'button').map((b) => b.attributes.title);
        assert.deepEqual(titles, ['Minimize', 'Open the call', 'Close the player'], 'as a window has them');
        const min = one(root, 'data-player-minimize');
        assert.equal(min.attributes['aria-label'], 'Minimize');
        let stopped = false;
        min.dispatch('pointerdown', { button: 0, stopPropagation: () => (stopped = true) });
        assert.equal(stopped, true, 'a press on it drags nothing');

        click(min);
        await wait();
        assert.equal(minimized(root), true);
        assert.deepEqual(videos(root), before, 'the same tiles, still playing');
        assert.deepEqual(w.sent, [], 'nothing sent: every watch stands');
        assert.deepEqual(minimizedPlayer(), { key: KEY, room: false });
        const tab = one(root, 'data-player-tab');
        assert.ok(tab, 'the tab');
        assert.equal(tab.attributes.title, 'Show player');
        assert.equal(tab.attributes['aria-label'], 'Show player');
        assert.match(tab.attributes.class, /\babsolute\b.*\bleft-full\b|\bleft-full\b.*\babsolute\b/, 'out of the block');
        assert.match(one(root, 'data-player-tab').parentNode.attributes.class, /\brelative\b/, "the block holds it");

        click(tab);
        await wait();
        assert.equal(minimized(root), false);
        assert.equal(minimizedPlayer(), null);
        assert.deepEqual(videos(root), before, 'the same tiles, back in sight');
        assert.equal(one(root, 'data-player-tab'), null);
        assert.deepEqual(w.sent, []);
    } finally {
        reset(w, root);
    }
});

test('with the room in it, minimizing closes the room for the member, and the tab opens it again where it stands, the player shown', async () => {
    for (const watched of [[bob], []]) {
        const what = watched.length ? 'beside a share' : 'the room alone';
        setMinimizeNote(false);
        const s = snapshot({ watched });
        const w = wire(s);
        openRoom(call, true, w);
        w.sent.length = 0;
        const root = await page(w, s);
        try {
            assert.ok(one(root, 'data-room-cell'), what);
            const before = videos(root);
            click(one(root, 'data-player-minimize'));
            await wait();
            assert.deepEqual(w.sent, [['watch.open', { open: false }]], `the den hears the member left the room, and nothing more: ${what}`);
            assert.equal(roomOpen(call), false);
            assert.equal(minimized(root), true, what);
            assert.equal(one(root, 'data-room-cell'), null, `no frame left: ${what}`);
            assert.deepEqual(videos(root), before, 'the shares play on');
            assert.deepEqual(minimizedPlayer(), { key: KEY, room: true });

            click(one(root, 'data-player-tab'));
            await wait();
            assert.deepEqual(w.sent.at(-1), ['watch.open', { open: true }], what);
            assert.equal(roomOpen(call), true);
            assert.equal(minimized(root), false, what);
            assert.equal(one(root, 'data-room-cell')?.attributes['data-room-cell'], 'float', what);
            assert.equal(one(root, 'data-player-tab'), null);
            // Opened again on the video, not the queue's panel.
            setPaneShown(true);
            const pane = await draw(w, h(Pane, paneProps(s)));
            assert.ok(one(pane, 'data-room-cell'));
            assert.equal(one(pane, 'data-room-panel'), null, `on the video: ${what}`);
            mount(null, pane);
        } finally {
            reset(w, root);
        }
    }
});

test("with the room in the player, the line says so first: Cancel, Escape and Back leave all as it was, and Don't show again dismisses it for good", async () => {
    const s = snapshot();
    const w = wire(s);
    openRoom(call, true, w);
    w.sent.length = 0;
    const root = await page(w, s);
    const line = () => root.find(has('data-minimize-room'));
    async function ask() {
        click(one(root, 'data-player-minimize'));
        await wait();
        assert.ok(line(), 'the line');
        return line();
    }
    function unchanged(what) {
        assert.equal(line(), null, what);
        assert.deepEqual(w.sent, [], what);
        assert.equal(roomOpen(call), true, what);
        assert.equal(minimizedPlayer(), null, what);
        assert.equal(minimized(root), false, what);
        assert.equal(minimizeNote(), true, what);
        assert.equal(kept.has('DENS_MINIMIZE_NOTE'), false, what);
    }
    try {
        const d = await ask();
        assert.equal(d.attributes.role, 'dialog');
        assert.equal(d.attributes['aria-label'], 'Minimize watch together?');
        assert.match(d.textContent, /YouTube can't play while hidden, so you'll leave watch together until you open this window again\./);
        const quiet = d.find((n) => n.attributes.id === 'minimize-quiet');
        assert.equal(quiet.attributes.type, 'checkbox');
        assert.match(quiet.parentNode.textContent, /Don't show again/);
        assert.ok(button(d, 'Minimize') && button(d, 'Cancel'));
        assert.equal(player(root).parentNode.childNodes.includes(d.parentNode), true, 'beside the player, over the page');
        click(button(d, 'Cancel'));
        await wait();
        unchanged('Cancel');

        await ask();
        assert.equal(press('Escape'), true);
        await wait();
        unchanged('Escape');

        await ask();
        browser.back();
        await wait();
        unchanged('Back');

        const again = await ask();
        const box = again.find((n) => n.attributes.id === 'minimize-quiet');
        box.checked = true;
        box.dispatch('change', { target: box });
        await wait();
        click(button(line(), 'Minimize'));
        await wait();
        assert.equal(line(), null);
        assert.equal(kept.get('DENS_MINIMIZE_NOTE'), 'off', 'dismissed for good');
        assert.deepEqual(w.sent, [['watch.open', { open: false }]]);
        assert.equal(minimized(root), true);

        click(one(root, 'data-player-tab'));
        await wait();
        assert.equal(roomOpen(call), true);
        w.sent.length = 0;
        click(one(root, 'data-player-minimize'));
        await wait();
        assert.equal(line(), null, 'not said again');
        assert.deepEqual(w.sent, [['watch.open', { open: false }]], 'minimized at once');
        assert.equal(minimized(root), true);
    } finally {
        reset(w, root);
    }
});

test("the room opened on the pane's stage while the player is minimized shows in it, minimized no more, as the member reads a text channel again", async () => {
    setMinimizeNote(false);
    const s = snapshot();
    const w = wire(s);
    openRoom(call, true, w);
    const root = await page(w, s);
    let pane = null;
    try {
        click(one(root, 'data-player-minimize'));
        await wait();
        assert.equal(minimized(root), true);
        setPaneShown(true);
        await wait();
        assert.equal(player(root), null, 'the pane takes the shares');
        assert.equal(one(root, 'data-player-tab'), null, 'and no tab while it shows');
        assert.deepEqual(minimizedPlayer(), { key: KEY, room: true }, 'kept through it');
        pane = await draw(w, h(Pane, paneProps(s)));
        click(one(pane, 'data-room-tile'));
        await wait();
        assert.equal(minimizedPlayer(), null, 'opening the room ends it');
        noRoomMinimized(root, 'on the stage');
        mount(null, pane);
        setPaneShown(false);
        await wait();
        noRoomMinimized(root, 'a text channel again');
        assert.equal(minimized(root), false);
        assert.equal(one(root, 'data-room-cell')?.attributes['data-room-cell'], 'float', 'the room in the player, in sight');
        assert.ok(player(root).find((n) => n.localName === 'iframe'));
    } finally {
        if (pane) mount(null, pane);
        reset(w, root);
    }
});

// callWin is a window as the browser opens one for the call's pane.
function callWin() {
    const heard = {};
    const listens = (into) => ({
        addEventListener(type, fn) {
            (into[type] ||= []).push(fn);
        },
        removeEventListener(type, fn) {
            into[type] = (into[type] || []).filter((f) => f !== fn);
        },
    });
    const doc = { title: '', documentElement: document.createElement('html'), head: document.createElement('head'), body: document.createElement('body'), ...listens({}) };
    doc.head.append = (node) => doc.head.appendChild(node);
    doc.createElement = (name) => document.createElement(name);
    return {
        document: doc, closed: false, ...listens(heard), focus() {},
        fire(type) {
            for (const fn of [...(heard[type] || [])]) fn({ type });
        },
        close() {
            this.closed = true;
        },
    };
}

test("the call's window closed while the player is minimized: the room opened there shows in the player, minimized no more, and one left closed stays out of it", async () => {
    setMinimizeNote(false);
    const s = snapshot();
    const w = wire(s);
    const root = await page(w, s);
    const opened = globalThis.window.open;
    let win = null;
    let there = null;
    try {
        for (const roomThere of [false, true]) {
            const what = roomThere ? 'the room opened in the window' : 'the room left closed';
            openRoom(call, true, w);
            await wait();
            click(one(root, 'data-player-minimize'));
            await wait();
            assert.equal(minimized(root), true, what);
            win = callWin();
            globalThis.window.open = () => win;
            assert.equal(openCallWindow(() => () => {}, w.onCall), true);
            win.fire('load');
            await wait();
            assert.equal(player(root), null, `the window has the shares: ${what}`);
            assert.equal(one(root, 'data-player-tab'), null, `no tab while it's open: ${what}`);
            if (roomThere) {
                there = await draw(w, h(Pane, paneProps(s, { win: { document: { addEventListener() {}, removeEventListener() {} }, matchMedia: () => ({ matches: true }) } })));
                click(one(there, 'data-room-tile'));
                await wait();
                assert.equal(one(there, 'data-room-cell')?.attributes['data-room-cell'], 'window');
                mount(null, there);
                there = null;
            }
            closeCallWindow();
            await wait();
            noRoomMinimized(root, what);
            assert.equal(minimized(root), !roomThere, what);
            assert.equal(!!one(root, 'data-room-cell'), roomThere, what);
            assert.equal(!!one(root, 'data-player-tab'), !roomThere, what);
            openRoom(call, false, w);
            restorePlayer();
            await wait();
        }
    } finally {
        closeCallWindow();
        globalThis.window.open = opened;
        if (there) mount(null, there);
        reset(w, root);
    }
});

test('on the phone layout the docked player has the shares of a minimized player; the room opened there shows in the player, minimized no more, as the window widens', async () => {
    for (const roomThere of [false, true]) {
        const what = roomThere ? 'the room opened there' : 'the room left closed';
        setMinimizeNote(false);
        const s = snapshot();
        const w = wire(s);
        openRoom(call, true, w);
        let root = await page(w, s);
        let docked = null;
        let pane = null;
        try {
            click(one(root, 'data-player-minimize'));
            await wait();
            assert.equal(minimized(root), true);
            // The window narrows: the frame draws again for the phone layout.
            mount(null, root);
            layout.wide = false;
            root = await page(w, s);
            assert.equal(player(root), null, `no floating player: ${what}`);
            assert.equal(one(root, 'data-player-tab'), null, `nor its tab: ${what}`);
            docked = await draw(w, h(DockedPlayerOf, s));
            assert.ok(videos(docked).length, `the docked player has the share: ${what}`);
            assert.deepEqual(minimizedPlayer(), { key: KEY, room: true }, `kept: ${what}`);
            if (roomThere) {
                setPaneShown(true);
                pane = await draw(w, h(Pane, paneProps(s)));
                click(one(pane, 'data-room-tile'));
                await wait();
                mount(null, pane);
                pane = null;
                setPaneShown(false);
            }
            mount(null, docked);
            docked = null;
            mount(null, root);
            layout.wide = true;
            root = await page(w, s);
            noRoomMinimized(root, what);
            assert.equal(minimized(root), !roomThere, what);
            assert.equal(!!one(root, 'data-room-cell'), roomThere, what);
            assert.equal(!!one(root, 'data-player-tab'), !roomThere, what);
        } finally {
            if (docked) mount(null, docked);
            if (pane) mount(null, pane);
            reset(w, root);
        }
    }
});

test('minimized ends by itself once nothing is left to show, and with the call, so a share watched after shows', async () => {
    const s = snapshot();
    const w = wire(s);
    const root = await page(w, s);
    try {
        click(one(root, 'data-player-minimize'));
        await wait();
        assert.equal(minimized(root), true);
        // The member stops watching on the pane's stage, then reads a text
        // channel again, and later watches a share.
        setPaneShown(true);
        await page(w, snapshot({ watched: [] }), root);
        assert.equal(minimizedPlayer(), null, 'nothing left to show');
        setPaneShown(false);
        await page(w, s, root);
        assert.equal(minimized(root), false, 'a share watched after shows');
        assert.equal(one(root, 'data-player-tab'), null);

        click(one(root, 'data-player-minimize'));
        await wait();
        assert.equal(minimized(root), true);
        const next = { ...call, since: 2 };
        await page(w, snapshot({ call: next }), root);
        assert.equal(minimizedPlayer(), null, 'another call');
        assert.equal(minimized(root), false);
        assert.equal(one(root, 'data-player-tab'), null);

        await page(w, s, root);
        click(one(root, 'data-player-minimize'));
        await wait();
        await page(w, snapshot({ call: null, watched: [] }), root);
        assert.equal(minimizedPlayer(), null, 'the call ended');
    } finally {
        reset(w, root);
    }
});

test("the tab shows only where the player would float: not on the phone layout, nor while the call's pane shows", async () => {
    const s = snapshot();
    const w = wire(s);
    let root = await page(w, s);
    let tab = null;
    try {
        minimizePlayer(KEY, false);
        await wait();
        assert.ok(one(root, 'data-player-tab'));
        setPaneShown(true);
        await wait();
        assert.equal(one(root, 'data-player-tab'), null, 'the pane shows');
        setPaneShown(false);
        await wait();
        assert.ok(one(root, 'data-player-tab'));
        mount(null, root);
        layout.wide = false;
        tab = await draw(w, h(PlayerTab, { call }));
        assert.equal(one(tab, 'data-player-tab'), null, 'the phone layout');
        mount(null, tab);
        layout.wide = true;
        tab = await draw(w, h(PlayerTab, { call: { ...call, since: 2 } }));
        assert.equal(one(tab, 'data-player-tab'), null, 'another call');
        root = await page(w, s);
    } finally {
        if (tab) mount(null, tab);
        reset(w, root);
    }
});

// The call's rows in the channel list, Ana's own share, Bob's and Cat's
// each marked LIVE, those in watched watched here.
const cat = { member: '3', label: 'Cat', stream: null, volume: 1 };
const rowMembers = new Map([['1', 'Ana'], ['2', 'Bob'], ['3', 'Cat']].map(([id, n]) => [id, { id, username: n.toLowerCase(), display_name: n, role: 'member' }]));
const rows = (watched, more = {}) => h(CallMembers, {
    denID: 'd1', call: { channel_id: '5', members: [{ id: '1', sharing: true }, { id: '2', sharing: true }, { id: '3', sharing: true }] }, members: rowMembers,
    me: rowMembers.get('1'), speaking: new Set(), sounding: '', deafened: false, volumes: {}, onProfile() {}, inCall: true, label: call.label,
    watched: new Set(watched), previewing: false, identities: null, since: call.since, moving: null, ...more,
});
const labelled = (root, label) => root.find((n) => n.localName === 'button' && n.attributes['aria-label'] === label);

test("minimized, a LIVE click shows the player with the share it watches, and stopping a watch leaves it minimized", async () => {
    const s = snapshot();
    const w = wire(s);
    const root = await page(w, s);
    const marks = await draw(w, rows(['2']));
    try {
        click(one(root, 'data-player-minimize'));
        await wait();
        assert.equal(minimized(root), true);
        click(labelled(marks, "Stop watching Bob's screen"));
        await wait();
        assert.deepEqual(minimizedPlayer(), { key: KEY, room: false }, 'stopping a watch');
        click(labelled(marks, "Watch Cat's screen"));
        await wait();
        assert.equal(minimizedPlayer(), null, 'the watch brings it back');
        await page(w, snapshot({ watched: [bob, cat] }), root);
        assert.equal(minimized(root), false);
        assert.deepEqual(videos(root).map((v) => v.attributes['aria-label']), ["Bob's screen", "Cat's screen"]);
        assert.equal(one(root, 'data-player-tab'), null);
        assert.deepEqual(w.sent, [], 'no room to open');
    } finally {
        reset(w, root, marks);
    }
});

test('minimized with the room remembered, a LIVE click shows the player with the room open again where it stands, and the share', async () => {
    setMinimizeNote(false);
    const s = snapshot();
    const w = wire(s);
    openRoom(call, true, w);
    w.sent.length = 0;
    const root = await page(w, s);
    const marks = await draw(w, rows(['2']));
    let pane = null;
    try {
        click(one(root, 'data-player-minimize'));
        await wait();
        assert.deepEqual(minimizedPlayer(), { key: KEY, room: true });
        click(labelled(marks, "Watch Cat's screen"));
        await wait();
        assert.deepEqual(w.sent, [['watch.open', { open: false }], ['watch.open', { open: true }]]);
        assert.equal(roomOpen(call), true);
        assert.equal(minimizedPlayer(), null);
        await page(w, snapshot({ watched: [bob, cat] }), root);
        assert.equal(minimized(root), false);
        assert.equal(one(root, 'data-room-cell')?.attributes['data-room-cell'], 'float');
        assert.deepEqual(videos(root).map((v) => v.attributes['aria-label']), ["Bob's screen", "Cat's screen"]);
        // Opened again on the video, as the tab opens it.
        setPaneShown(true);
        pane = await draw(w, h(Pane, paneProps(s)));
        assert.equal(one(pane, 'data-room-panel'), null);
    } finally {
        if (pane) mount(null, pane);
        reset(w, root, marks);
    }
});

test("Show your screen in the player while minimized shows the player with the preview, from the share's row or the member's own LIVE mark, and hiding it leaves it minimized", async () => {
    const hidden = { ...own, preview: false };
    const s = snapshot({ share: hidden });
    const w = wire(s);
    const root = await page(w, s);
    const marks = await draw(w, rows(['2']));
    try {
        click(one(root, 'data-player-minimize'));
        await wait();
        assert.equal(minimized(root), true);
        click(labelled(root, 'Show your screen in the player'));
        await wait();
        assert.equal(minimizedPlayer(), null, "the share's row brings it back");
        await page(w, snapshot({ share: own }), root);
        assert.equal(minimized(root), false);
        assert.deepEqual(videos(root).map((v) => v.attributes['aria-label']), ["Bob's screen", 'Your screen']);

        click(one(root, 'data-player-minimize'));
        await wait();
        click(labelled(root, 'Hide your screen from the player'));
        await wait();
        assert.deepEqual(minimizedPlayer(), { key: KEY, room: false }, 'hiding it');
        await page(w, s, root);
        assert.equal(minimized(root), true);
        click(labelled(marks, 'Show your screen in the player'));
        await wait();
        assert.equal(minimizedPlayer(), null, 'the own LIVE mark brings it back');
        assert.deepEqual(w.sent, []);
    } finally {
        reset(w, root, marks);
    }
});

test('a share watched again by itself while minimized stays out of sight, the tab beside the block', async () => {
    const s = snapshot();
    const w = wire(s);
    const root = await page(w, s);
    try {
        click(one(root, 'data-player-minimize'));
        await wait();
        // Cat's share, which the page was watching as it ended, starts
        // again: the page watches it with no click.
        await page(w, snapshot({ watched: [bob, cat] }), root);
        assert.equal(minimized(root), true);
        assert.deepEqual(minimizedPlayer(), { key: KEY, room: false });
        assert.deepEqual(videos(root).map((v) => v.attributes['aria-label']), ["Bob's screen", "Cat's screen"], 'both play on');
        assert.ok(one(root, 'data-player-tab'));
    } finally {
        reset(w, root);
    }
});

test("a den that stops keeping rooms closes the page's room: Minimize then tucks the shares away with no line and no room, and rooms back mount no frame", async () => {
    const s = snapshot();
    const w = wire(s);
    openRoom(call, true, w);
    w.sent.length = 0;
    const root = await page(w, s);
    const frames = () => findAll(root, (n) => n.localName === 'iframe' || n.attributes['data-room-cell'] !== undefined);
    try {
        assert.equal(one(root, 'data-room-cell')?.attributes['data-room-cell'], 'float', 'beside a share');
        const off = snapshot({ den: denOf({ watch: false }) });
        w.say(off);
        await page(w, off, root);
        assert.equal(roomOpen(call), false, "the page's room closes");
        assert.deepEqual(w.sent, [['watch.open', { open: false }]], 'and the den hears it');
        assert.deepEqual(frames(), []);

        click(one(root, 'data-player-minimize'));
        await wait();
        assert.equal(root.find(has('data-minimize-room')), null, 'no line: no room');
        assert.equal(minimized(root), true, 'the shares tucked away');
        assert.deepEqual(minimizedPlayer(), { key: KEY, room: false }, 'no room remembered');

        w.say(s);
        await page(w, s, root);
        assert.deepEqual(frames(), [], 'rooms back, no frame without a click');
        assert.equal(roomOpen(call), false);
        assert.equal(minimized(root), true);
        assert.deepEqual(w.sent, [['watch.open', { open: false }]]);
    } finally {
        reset(w, root);
    }
});

test('a den that stops keeping rooms leaves a minimized player no room to open again', async () => {
    setMinimizeNote(false);
    const s = snapshot();
    const w = wire(s);
    openRoom(call, true, w);
    const root = await page(w, s);
    try {
        click(one(root, 'data-player-minimize'));
        await wait();
        assert.deepEqual(minimizedPlayer(), { key: KEY, room: true });
        await page(w, snapshot({ den: denOf({ watch: false }) }), root);
        assert.deepEqual(minimizedPlayer(), { key: KEY, room: false });
        await page(w, s, root);
        w.sent.length = 0;
        click(one(root, 'data-player-tab'));
        await wait();
        assert.deepEqual(w.sent, [], 'the tab opens no room');
        assert.equal(roomOpen(call), false);
        assert.equal(minimized(root), false);
    } finally {
        reset(w, root);
    }
});

test("minimized holds only while a call's block is drawn to hold its tab: on a screen with no frame the player shows again, and stays shown as the block comes back", async () => {
    const s = snapshot();
    const w = wire(s);
    const root = await draw(w, h(FloatingPlayer, s));
    let blockRoot = await draw(w, h(CallBlockOf, block(s)));
    try {
        assert.equal(callBlocks(), 1);
        click(one(root, 'data-player-minimize'));
        await wait();
        assert.equal(minimized(root), true, 'with the block drawn');
        assert.ok(one(blockRoot, 'data-player-tab'));
        // The frame gives way to a screen of its own, as the recovery codes
        // after joining a den, whose call box has no tab.
        mount(null, blockRoot);
        await wait();
        assert.equal(callBlocks(), 0);
        assert.equal(minimized(root), false, 'the player shows again');
        assert.equal(minimizedPlayer(), null);
        assert.equal(one(root, 'data-player-minimize'), null, 'with no Minimize while no block holds a tab');
        blockRoot = await draw(w, h(CallBlockOf, block(s)));
        assert.equal(minimized(root), false, 'and stays shown');
        assert.equal(one(blockRoot, 'data-player-tab'), null);
        assert.ok(one(root, 'data-player-minimize'));
    } finally {
        reset(w, root, blockRoot);
    }
});

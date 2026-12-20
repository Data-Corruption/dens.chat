// Members, against the left edge of the call's pane's foot: it hides and
// shows the members' row under a stage, from outside the controls' row,
// whose layout it's no part of, so the row is the same with it and
// without at any width; it shows its word where the row leaves room for
// it, its icon alone with less, and stands on a line of its own with less
// than that; and the browser keeps the choice, so a page that starts with
// the row kept hidden shows it hidden.

import './dom.js';
import assert from 'node:assert/strict';
import { test } from 'node:test';

const Node = document.createElement('div').constructor;

// What a page before this one kept: the members' row, hidden.
const kept = new Map([['DENS_CALL_MEMBERS', '0']]);
globalThis.localStorage = { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, String(v)), removeItem: (k) => kept.delete(k) };

// The page's window, wide, with a mouse, in a browser that shares screens
// and makes calls.
const query = (q) => ({ matches: q.includes('min-width'), addEventListener() {}, removeEventListener() {} });
globalThis.window = { location: { protocol: 'http:', host: 'localhost:1' }, addEventListener() {}, removeEventListener() {}, matchMedia: query };
globalThis.RTCPeerConnection = class {};
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { userAgent: '', mediaDevices: { getDisplayMedia: async () => null } } });
document.addEventListener = () => {};
document.removeEventListener = () => {};
// The pane reads the voice settings, which start the page's stream to the
// service: a socket that opens and says nothing, and a wait for it that
// doesn't hold the tests open.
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
// The pane measures itself with the observer of the window it's in.
const realm = { ResizeObserver: class { observe() {} disconnect() {} } };
realm.document = { defaultView: realm };
Object.defineProperty(Node.prototype, 'ownerDocument', { configurable: true, get: () => realm.document });

// The foot has a layout here: its row's buttons, 64 px wide and 4 apart,
// stand centred on one line in a pane pane.width wide, whose foot starts
// at its left edge. Nothing else has a box.
const pane = { width: 1200 };
const inRow = (n) => n.parentNode?.attributes['data-call-foot'] !== undefined;
Node.prototype.getBoundingClientRect = function rect() {
    if (!inRow(this)) return { left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0 };
    const keys = this.parentNode.childNodes;
    const left = (pane.width - (keys.length * 64 + (keys.length - 1) * 4)) / 2 + keys.indexOf(this) * 68;
    return { left, right: left + 64, top: 8, bottom: 56, width: 64, height: 48 };
};

const { h, render: mount } = await import('preact');
const { Pane } = await import('../src/voice/callpane.jsx');

const marked = (name) => (n) => n.attributes[name] !== undefined;
const press = (node) => node.dispatch('click', { target: node });
const buttons = (node, out = []) => {
    if (node.localName === 'button') out.push(node);
    for (const child of node.childNodes || []) buttons(child, out);
    return out;
};
const labels = (node) => buttons(node).map((b) => b.attributes['aria-label']);
const wait = (ms = 60) => new Promise((resolve) => setTimeout(resolve, ms));

const me = { id: '1', username: 'ana', display_name: 'Ana' };
const bob = { id: '2', username: 'bob', display_name: 'Bob' };
const cat = { id: '3', username: 'cat', display_name: 'Cat' };
const calls = [{ channel_id: '5', members: [{ id: '1' }, { id: '2' }, { id: '3', sharing: true }] }];
const view = { name: 'Den', me, members: [me, bob, cat], calls };
const den = { den: 'd1', me: '1', role: 'member', away: true, limits: {}, calls };
// A share watched puts a stage in the pane.
const STAGED = [{ member: '3', label: 'Cat', stream: null, volume: 1 }];
const paneProps = (more = {}) => ({
    denID: 'd1', view, members: new Map(view.members.map((m) => [m.id, m])), channel: { id: '5', name: 'Lounge' }, staffMuted: false,
    onProfile: () => {}, moving: null,
    call: { den: 'd1', channel: '5', status: 'connected', muted: false, deafened: false, sealed: true, since: 0 },
    notice: null, speaking: new Set(), sounding: '', volumes: {}, share: null, shareNotice: null, watched: [], den, board: { waitUntil: 0, notice: '' },
    ...more,
});
// The call's window as the pane takes it.
const paneWin = () => ({ document: { addEventListener() {}, removeEventListener() {} }, matchMedia: query });

test("a page that starts with the members' row kept hidden shows it hidden under a stage, and Members shows it again, which the browser keeps", async () => {
    const root = document.createElement('div');
    try {
        mount(h(Pane, paneProps({ watched: STAGED })), root);
        await wait();
        assert.ok(root.find(marked('data-call-stage')));
        assert.equal(root.find(marked('data-call-tiles')), null, 'hidden from the start');
        const members = () => root.find(marked('data-call-members'));
        assert.equal(members().attributes['aria-pressed'], 'false');
        assert.equal(members().attributes.title, 'Show members');

        press(members());
        await wait();
        assert.ok(root.find(marked('data-call-tiles')), 'shown');
        assert.equal(members().attributes['aria-pressed'], 'true');
        assert.equal(members().attributes.title, 'Hide members');
        assert.equal(kept.has('DENS_CALL_MEMBERS'), false, 'shown is nothing kept');

        press(members());
        await wait();
        assert.equal(root.find(marked('data-call-tiles')), null);
        assert.equal(kept.get('DENS_CALL_MEMBERS'), '0', 'hidden is kept');

        // Without a stage the tiles are the pane, whatever is kept.
        mount(h(Pane, paneProps()), root);
        await wait();
        assert.ok(root.find(marked('data-call-tiles')));
        assert.equal(members(), null);
        mount(h(Pane, paneProps({ watched: STAGED })), root);
        await wait();
        press(members());
        await wait();
        assert.equal(kept.has('DENS_CALL_MEMBERS'), false);
    } finally {
        mount(null, root);
    }
});

// Members takes 8 px from the foot's edge (left-2), its button, 80 at
// most with its word (min-w-16, or its label within px-2) and 48 without
// (w-12), and 4 before the row (gap-1): 92 with its word, 60 without, at
// the 16 px a rem is here.
const WORD = 92;
const ICON = 60;
const classes = (n) => (n.attributes.class || '').split(/\s+/).filter(Boolean);

test("Members is no part of the row's layout: the row is the same with it and without at any width, in the page and in the call's window, and Members shows its word, its icon or a line of its own by the room the row leaves", async () => {
    const root = document.createElement('div');
    // What says where the row stands: its classes and its foot's, what it
    // holds, and where each button is.
    const placed = (row) => ({
        row: row.attributes.class, foot: row.parentNode.attributes.class, keys: labels(row),
        at: row.childNodes.map((k) => k.getBoundingClientRect().left), ends: row.parentNode.childNodes.at(-1) === row,
    });
    try {
        for (const win of [undefined, paneWin()]) {
            const where = win ? 'the window' : 'the page';
            pane.width = 1200;
            mount(h(Pane, paneProps({ win })), root);
            await wait();
            const keys = root.find(marked('data-call-foot')).childNodes.length;
            const held = keys * 64 + (keys - 1) * 4;
            mount(null, root);
            // The room each side of the row, and the form Members takes in it.
            for (const [room, form] of [[400, 'word'], [WORD, 'word'], [WORD - 1, 'icon'], [ICON, 'icon'], [ICON - 1, 'line'], [4, 'line']]) {
                const what = `${where}, ${room} px beside the row`;
                pane.width = held + 2 * room;
                mount(h(Pane, paneProps({ win })), root);
                await wait();
                const without = placed(root.find(marked('data-call-foot')));
                assert.equal(root.find(marked('data-call-members')), null, `${what}: no stage, no Members`);

                mount(h(Pane, paneProps({ win, watched: STAGED })), root);
                await wait();
                const members = root.find(marked('data-call-members'));
                const row = root.find(marked('data-call-foot'));
                const foot = row.parentNode;
                assert.deepEqual(placed(row), without, `${what}: the row stands as it did`);
                assert.equal(without.ends, true, `${what}: the row ends the foot, so what's over it moves it nowhere`);
                assert.ok(classes(foot).includes('relative') && !classes(foot).some((c) => /^grid/.test(c)), `${what}: the foot lays out no column for Members`);
                assert.equal(row.contains(members), false, `${what}: outside the row`);
                assert.equal(root.find((n) => n.localName === 'header').find(marked('data-call-members')), null, `${what}: not in the header`);
                assert.equal(members.attributes['aria-label'], 'Members', what);
                assert.equal(members.attributes.title, 'Hide members', what);
                assert.equal(members.attributes['aria-pressed'], 'true', what);
                assert.equal(members.attributes.class.includes('text-success'), false, 'shown is how it starts, not lit');
                const word = members.find((n) => n.localName === 'span' && n.textContent === 'Members');
                if (form === 'line') {
                    const line = members.parentNode;
                    assert.equal(line.parentNode, foot, `${what}: a line of the foot's`);
                    assert.ok(foot.childNodes.indexOf(line) < foot.childNodes.indexOf(row), `${what}: over the row`);
                    assert.ok(!classes(members).includes('absolute') && !classes(line).includes('absolute'), `${what}: in room of its own, over none of the row`);
                    assert.ok(word, `${what}: with its word`);
                } else {
                    assert.equal(members.parentNode, foot, `${what}: in the foot`);
                    for (const c of ['absolute', 'bottom-2', 'left-2']) assert.ok(classes(members).includes(c), `${what}: ${c}, out of the row's layout`);
                    assert.equal(!!word, form === 'word', `${what}: its word ${form === 'word' ? 'shows' : "doesn't"}`);
                    assert.equal(classes(members).includes(form === 'word' ? 'min-w-16' : 'w-12'), true, what);
                }
                mount(null, root);
            }
        }
    } finally {
        pane.width = 1200;
        mount(null, root);
    }
});

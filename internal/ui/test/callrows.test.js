// A call's rows under its channel: a member the member here muted for
// themselves has a struck speaker on their row, at 0 alone and with no
// figure, apart from their own mute's mark; and Escape closes a row's
// menu as the menu's own press.

import './dom.js';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { h, render as mount } from 'preact';

// The page's window, wide, with a mouse, and what the whole document
// hears, which a row's menu listens to while it's open.
const heard = {};
globalThis.window = {
    innerWidth: 1000, innerHeight: 800, addEventListener() {}, removeEventListener() {},
    matchMedia: (q) => ({ matches: q.includes('min-width'), addEventListener() {}, removeEventListener() {} }),
};
document.addEventListener = (type, fn) => (heard[type] = fn);
document.removeEventListener = (type) => delete heard[type];
const kept = new Map();
globalThis.localStorage = { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, String(v)), removeItem: (k) => kept.delete(k) };
// The rows read the voice settings, which start the page's stream to the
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

const { CallMembers } = await import('../src/voice/voice.jsx');

const wait = (ms = 150) => new Promise((resolve) => setTimeout(resolve, ms));
const marked = (name) => (n) => n.attributes[name] !== undefined;
const buttons = (node, out = []) => {
    if (node.localName === 'button') out.push(node);
    for (const child of node.childNodes || []) buttons(child, out);
    return out;
};

const ana = { id: '1', username: 'ana', display_name: 'Ana' };
const bob = { id: '2', username: 'bob', display_name: 'Bob' };
const cat = { id: '3', username: 'cat', display_name: 'Cat' };
const dee = { id: '4', username: 'dee', display_name: 'Dee' };
const members = new Map([ana, bob, cat, dee].map((m) => [m.id, m]));
// Bob muted himself; Cat and Dee didn't.
const inCall = { channel_id: '5', members: [{ id: '1' }, { id: '2', muted: true }, { id: '3' }, { id: '4' }] };
const rows = (volumes, more = {}) => h(CallMembers, {
    denID: 'd1', call: inCall, members, me: ana, speaking: new Set(), sounding: '', deafened: false, volumes, onProfile() {}, inCall: true,
    label: { den: 'Den', channel: 'Lounge' }, ...more,
});

test("a member muted for the member here has a struck speaker on their row, at 0 alone, with no figure, apart from their own mute's mark", () => {
    const root = document.createElement('div');
    const row = (id) => root.find((n) => n.attributes['data-call-member'] === id);
    try {
        // Bob and Cat at 0 here, Dee turned down, and a 0 kept under the
        // member's own ID, which nothing writes.
        for (const page of [{ inCall: true }, { inCall: false, speaking: null }]) {
            const where = page.inCall ? "the page's call" : 'a call the page is not in';
            mount(rows({ 'd1:2': 0, 'd1:3': 0, 'd1:4': 0.05, 'd1:1': 0 }, page), root);
            for (const id of ['2', '3']) {
                const mark = row(id).find(marked('data-muted-here'));
                assert.ok(mark, `${where}: ${id}`);
                assert.equal(mark.parentNode.localName, 'button');
                assert.equal(mark.parentNode.attributes['aria-label'], 'muted for you', where);
                const tip = row(id).find((n) => n.attributes.id === `muted-here-${id}`);
                assert.equal(tip.attributes.role, 'tooltip');
                assert.equal(tip.textContent, 'Muted for you alone');
                assert.equal(mark.parentNode.attributes['aria-describedby'], `muted-here-${id}`);
            }
            const own = buttons(row('2')).filter((b) => b.attributes['aria-label'] === 'muted');
            assert.equal(own.length, 1, `${where}: Bob's own mute keeps its mark`);
            assert.equal(own[0].find(marked('data-muted-here')), null);
            assert.equal(buttons(row('3')).some((b) => b.attributes['aria-label'] === 'muted'), false, `${where}: Cat's microphone isn't muted, and nothing says it is`);
            assert.equal(row('4').find(marked('data-muted-here')), null, `${where}: turned down is no mute`);
            assert.equal(row('1').find(marked('data-muted-here')), null, `${where}: never the member's own row`);
            for (const id of ['1', '2', '3', '4']) {
                assert.doesNotMatch(row(id).textContent, /%|speaking/, `${where}: no figure on a row, nor a word a ring's reader looks for`);
            }
        }
        mount(rows({}), root);
        assert.equal(root.find(marked('data-muted-here')), null, 'at full, nothing');
        mount(rows({ 'd2:2': 0 }), root);
        assert.equal(root.find(marked('data-muted-here')), null, "nor for another den's member of the same ID");
    } finally {
        mount(null, root);
    }
});

test("Escape closes a row's menu as the menu's own press, and leaves one a voice key took", async () => {
    const root = document.createElement('div');
    const menu = () => root.find((n) => n.localName === 'div' && n.attributes['data-call-menu'] !== undefined);
    const open = async () => {
        const dots = buttons(root).find((b) => b.attributes['aria-label'] === 'Options for Bob in the call');
        dots.dispatch('click', { target: dots });
        await wait();
    };
    const key = (more = {}) => ({
        key: 'Escape', defaultPrevented: false,
        preventDefault() {
            this.defaultPrevented = true;
        },
        ...more,
    });
    try {
        mount(rows({}), root);
        await open();
        assert.ok(menu(), 'open');
        const other = key({ key: 'a' });
        heard.keydown(other);
        await wait(20);
        assert.ok(menu(), 'another key leaves it');
        assert.equal(other.defaultPrevented, false);
        const taken = key({ defaultPrevented: true });
        heard.keydown(taken);
        await wait(20);
        assert.ok(menu(), 'a press something took before it leaves it open');

        const press = key();
        heard.keydown(press);
        await wait();
        assert.equal(menu(), null, 'closed');
        assert.equal(press.defaultPrevented, true, "the press is taken, so what's open under the menu stays");
        assert.equal(heard.keydown, undefined, 'and the menu listens no more');
    } finally {
        mount(null, root);
    }
});

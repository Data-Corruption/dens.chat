// The call's row in the list's foot: the lock, the soundboard where the
// den has one and Away where it keeps it, beside the buttons every call
// has, and where a popup stands by its button: up from the row's, and down
// from a screen's box, which is at the top of its column.

import './dom.js';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { h, render as mount } from 'preact';
import { SoundboardButton } from '../src/voice/soundboard.jsx';
import { CallControls } from '../src/voice/voice.jsx';
import { popupAt } from '../src/ui/popup.js';

// What a popup asks of the page: the window's size, its button's place,
// and the presses and keys of the whole document.
const heard = {};
globalThis.window = { innerWidth: 1000, innerHeight: 800, addEventListener() {}, removeEventListener() {} };
document.addEventListener = (type, fn) => (heard[type] = fn);
document.removeEventListener = (type) => delete heard[type];
const Node = document.createElement('div').constructor;
Node.prototype.getBoundingClientRect = () => ({ left: 12, top: 700, bottom: 732 });
Node.prototype.contains = function contains(node) {
    for (let n = node; n; n = n.parentNode) if (n === this) return true;
    return false;
};

const wait = (ms = 10) => new Promise((resolve) => setTimeout(resolve, ms));
const marked = (name) => (n) => n.attributes[name] !== undefined;
const press = (node) => node.dispatch('click', { target: node });

const call = { den: 'd1', channel: '5', sealed: true, deafened: false };
const quiet = { den: 'd1', role: 'member', sounds: [] };
const loud = { den: 'd1', role: 'member', soundLimits: { sounds: 50 }, sounds: [{ id: '1', name: 'Horn', duration_ms: 900 }] };
const board = { waitUntil: 0, notice: '' };

test('a popup stands up from its button, or down, within the window', () => {
    assert.deepEqual(popupAt({ left: 12, top: 700, bottom: 732 }, false, 1000, 800, 288), { left: 12, bottom: 108 });
    assert.deepEqual(popupAt({ left: 12, top: 100, bottom: 132 }, true, 1000, 800, 288), { left: 12, top: 140 });
    assert.equal(popupAt({ left: 900, top: 700, bottom: 732 }, false, 1000, 800, 288).left, 704, 'kept from the right edge');
    assert.equal(popupAt({ left: -40, top: 700, bottom: 732 }, false, 1000, 800, 288).left, 8, 'and the left');
});

const during = { ...call, status: 'connected', muted: false, label: { den: 'Den', channel: 'Lounge' } };
const buttons = (node, out = []) => {
    if (node.localName === 'button') out.push(node);
    for (const child of node.childNodes || []) buttons(child, out);
    return out;
};
const labels = (root) => buttons(root).map((b) => b.attributes['aria-label']);

test("the row holds the lock, and the soundboard where the den has one, with no arrow to open them", async () => {
    const root = document.createElement('div');
    const show = (c, den) => mount(h(CallControls, { denID: 'd1', call: c, share: null, den, board, sounding: null }), root);
    try {
        show({ ...during, sealed: undefined }, quiet);
        assert.deepEqual(labels(root), ['Mute', 'Deafen', 'Leave the call'], 'what every call has, until the den says more');
        assert.equal(root.find(marked('data-call-more-button')), null, 'no arrow');

        show(during, quiet);
        assert.deepEqual(labels(root), ['The call is end-to-end encrypted: compare codes', 'Mute', 'Deafen', 'Leave the call']);
        assert.equal(root.find(marked('data-call-lock')).attributes['data-call-lock'], 'sealed');
        assert.equal(root.find(marked('data-soundboard-button')), null, 'no soundboard in a den without one');

        show(during, loud);
        assert.deepEqual(labels(root), ['The call is end-to-end encrypted: compare codes', 'Soundboard', 'Mute', 'Deafen', 'Leave the call']);
        const key = root.find(marked('data-soundboard-button'));
        assert.equal(key.attributes['data-soundboard-button'], 'block');
        assert.equal(!!root.find(marked('data-soundboard')), false, 'closed until pressed');
        window.matchMedia = () => ({ matches: true, addEventListener() {}, removeEventListener() {} });
        press(key);
        await wait();
        const popup = root.find(marked('data-soundboard'));
        assert.deepEqual({ ...popup.style }, { left: '12px', bottom: '108px', width: '288px' }, 'up from its button');
        heard.keydown({ key: 'Escape' });
        await wait();
        assert.equal(!!root.find(marked('data-soundboard')), false, 'Escape closes it');

        show({ ...during, sealed: false }, quiet);
        assert.match(root.find(marked('data-call-lock')).attributes.class, /text-warning/, "a call that isn't sealed marks its lock");
    } finally {
        mount(null, root);
        delete window.matchMedia;
    }
});

test('the row holds Away where the den keeps it, lit while the member is away', () => {
    const root = document.createElement('div');
    const show = (c, den) => mount(h(CallControls, { denID: 'd1', call: c, share: null, den, board, sounding: null }), root);
    try {
        show({ ...during, sealed: undefined }, { ...quiet, away: true });
        const key = root.find(marked('data-away-button'));
        assert.deepEqual(labels(root), ['Away', 'Mute', 'Deafen', 'Leave the call']);
        assert.equal(key.attributes['data-away-button'], 'block');
        assert.equal(key.attributes['aria-pressed'], 'false');
        show({ ...during, sealed: undefined, away: true }, { ...quiet, away: true });
        assert.equal(root.find(marked('data-away-button')).attributes['aria-pressed'], 'true');
        show(during, quiet);
        assert.equal(root.find(marked('data-away-button')), null, "none where the den doesn't keep it");
    } finally {
        mount(null, root);
    }
});

// The call's box on a screen outside the frame, as the recovery codes'
// after a join made mid-call, sits at the top of its column: a soundboard
// that stood up from it would stand above the window.
test("the soundboard's button is in a screen's box's row, and opens the soundboard down from it", async () => {
    const root = document.createElement('div');
    const placed = Node.prototype.getBoundingClientRect;
    // A window wider than the phone layout, where the soundboard is a
    // popup and not a sheet, with the box's button near its top.
    window.matchMedia = () => ({ matches: true, addEventListener() {}, removeEventListener() {} });
    Node.prototype.getBoundingClientRect = () => ({ left: 12, top: 100, bottom: 132 });
    const key = () => root.find(marked('data-soundboard-button'));
    try {
        mount(h(SoundboardButton, { call, den: loud, board, sounding: null, where: 'box' }), root);
        assert.equal(key().attributes['data-soundboard-button'], 'box');
        assert.equal(!!root.find(marked('data-soundboard')), false, 'closed until pressed');
        press(key());
        await wait();
        const popup = root.find(marked('data-soundboard'));
        assert.equal(popup?.attributes['data-soundboard'], 'box', "a popup, where the phone layout's sheet has no such mark");
        assert.deepEqual({ ...popup.style }, { left: '12px', top: '140px', width: '288px' }, 'placed by its top, under the button');
        assert.equal(Object.keys(popup.style).includes('bottom'), false, 'and not by its bottom, as one that stands up is');
        assert.match(popup.textContent, /Horn/, "with the den's sounds");
        mount(null, root);

        mount(h(CallControls, { call: during, share: null, den: loud, board, sounding: null, labeled: true }), root);
        assert.equal(key()?.attributes['data-soundboard-button'], 'box', "the labeled row, a box's, holds it");
        mount(h(CallControls, { denID: 'd1', call: during, share: null, den: loud, board, sounding: null }), root);
        assert.equal(key()?.attributes['data-soundboard-button'], 'block', "and the block's row, as its own");
    } finally {
        mount(null, root);
        delete window.matchMedia;
        Node.prototype.getBoundingClientRect = placed;
    }
});

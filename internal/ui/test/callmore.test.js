// The rest of the call's controls: the arrow in the call's block,
// the grid it opens, with the soundboard where the den has one, Away where
// it keeps it, and the call's lock, and where a popup stands by its button:
// up from the block's, and down from a screen's box, which is at the top
// of its column.

import './dom.js';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { h, render as mount } from 'preact';
import { CallMore } from '../src/voice/callmore.jsx';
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

test("the arrow opens the lock, and the soundboard where the den has one, and closes on a press elsewhere", async () => {
    const root = document.createElement('div');
    const show = (c, den) => mount(h(CallMore, { call: c, den, board, sounding: null }), root);
    try {
        show({ ...call, sealed: undefined }, quiet);
        assert.equal(root.find(marked('data-call-more-button')), null, 'no arrow with nothing to open');

        show(call, quiet);
        const arrow = root.find(marked('data-call-more-button'));
        assert.equal(arrow.attributes['aria-expanded'], 'false');
        assert.equal(root.find(marked('data-call-more')), null, 'closed until pressed');
        press(arrow);
        await wait();
        const grid = root.find(marked('data-call-more'));
        assert.ok(grid, 'the grid');
        assert.deepEqual({ ...grid.style }, { left: '12px', bottom: '108px' }, 'up from the arrow');
        assert.equal(arrow.attributes['aria-expanded'], 'true');
        assert.equal(grid.find(marked('data-call-lock')).attributes['data-call-lock'], 'sealed');
        assert.equal(grid.find(marked('data-soundboard-button')), null, 'no soundboard in a den without one');

        heard.pointerdown({ target: grid });
        await wait();
        assert.ok(root.find(marked('data-call-more')), 'a press in the grid leaves it open');
        heard.pointerdown({ target: document.createElement('div') });
        await wait();
        assert.equal(root.find(marked('data-call-more')), null, 'a press elsewhere closes it');

        show(call, loud);
        press(root.find(marked('data-call-more-button')));
        await wait();
        assert.equal(root.find(marked('data-soundboard-button')).attributes['data-soundboard-button'], 'block');
        heard.keydown({ key: 'Escape' });
        await wait();
        assert.equal(root.find(marked('data-call-more')), null, 'Escape closes it');

        show({ ...call, sealed: false }, quiet);
        assert.match(root.find(marked('data-call-more-button')).attributes.class, /text-warning/, "a call that isn't sealed marks the arrow");
    } finally {
        mount(null, root);
    }
});

test('the grid holds Away where the den keeps it, lit while the member is away', async () => {
    const root = document.createElement('div');
    const show = (c, den) => mount(h(CallMore, { call: c, den, board, sounding: null }), root);
    try {
        show({ ...call, sealed: undefined }, { ...quiet, away: true });
        press(root.find(marked('data-call-more-button')));
        await wait();
        const key = root.find(marked('data-away-button'));
        assert.ok(key, 'an arrow for Away alone');
        assert.equal(key.attributes['aria-pressed'], 'false');
        show({ ...call, away: true }, { ...quiet, away: true });
        await wait();
        assert.equal(root.find(marked('data-away-button')).attributes['aria-pressed'], 'true');
        mount(null, root);
        show(call, quiet);
        press(root.find(marked('data-call-more-button')));
        await wait();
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

        const during = { ...call, status: 'connected', muted: false, label: { den: 'Den', channel: 'Lounge' } };
        mount(h(CallControls, { call: during, share: null, den: loud, board, sounding: null, labeled: true }), root);
        assert.equal(key()?.attributes['data-soundboard-button'], 'box', "the labeled row, a box's, holds it");
        mount(h(CallControls, { denID: 'd1', call: during, share: null, den: loud, board, sounding: null }), root);
        assert.equal(!!key(), false, "the block's row keeps it behind the arrow");
    } finally {
        mount(null, root);
        delete window.matchMedia;
        Node.prototype.getBoundingClientRect = placed;
    }
});

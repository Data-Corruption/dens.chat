// The phone layout's row of panes, moved by the page: a slide once the
// row is placed, at once where the system asks for less motion, and either
// way the page's own move is no swipe, and the next swipe that settles is
// heard as one.

import { layout, settle, until } from './page.js';
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { h, render as mount } from 'preact';

layout.wide = false;
// The system's setting, which page.js's window answers as it does the
// layout's width.
const less = { motion: false };
globalThis.window.matchMedia = (q) => ({ matches: q.includes('prefers-reduced-motion') ? less.motion : layout.wide, addEventListener() {}, removeEventListener() {} });
const { slideBy, usePaneRow } = await import('../src/frame.jsx');

const root = document.createElement('div');
after(() => mount(null, root));

// The row as a browser lays it out on a phone 390 pixels wide: the list
// takes 85%, so the channel's snap point falls between two pixels.
const PANES = { list: [0, 331.5], chan: [331.5, 390] };
const swipes = [];
function Row({ at }) {
    return h('div', { ref: usePaneRow(at, (pane) => swipes.push(pane)) });
}
const draw = (at) => mount(h(Row, { at }), root);
draw('');
const row = root.childNodes[0];
const moves = [];
Object.assign(row, {
    scrollLeft: 0, clientWidth: 390, clientLeft: 0, onscrollend: null,
    getBoundingClientRect: () => ({ left: 0, width: 390 }),
    querySelector(selector) {
        const pane = PANES[/data-pane="(\w+)"/.exec(selector)?.[1]];
        return pane ? { getBoundingClientRect: () => ({ left: pane[0] - row.scrollLeft, width: pane[1] }) } : null;
    },
    // A slide ends on a whole pixel, as Firefox's does; an instant move
    // lands where it was sent.
    scrollTo({ left, behavior }) {
        moves.push(behavior);
        row.scrollLeft = behavior === 'smooth' ? Math.round(left) : left;
    },
});
// The browser says a scroll ended, wherever it left the row.
const ended = () => row.dispatch('scrollend');
const swipeTo = (left) => {
    row.dispatch('touchstart');
    row.scrollLeft = left;
    ended();
};

test('the row slides to a pane once it is placed, but moves at once where the system asks for less motion', () => {
    const asks = (reduce) => ({ matchMedia: (q) => ({ matches: q === '(prefers-reduced-motion: reduce)' && reduce }) });
    assert.equal(slideBy(false, asks(false)), 'instant', 'placing it is no slide');
    assert.equal(slideBy(true, asks(false)), 'smooth');
    assert.equal(slideBy(true, asks(true)), 'instant');
    assert.equal(slideBy(false, asks(true)), 'instant');
    assert.equal(slideBy(true, {}), 'smooth', "a window that can't say asks for nothing");
});

test("a slide to a pane ends on its snap point, and isn't taken for a swipe, which the next one is", async () => {
    draw('list');
    await until(() => row.listeners.scrollend, 'the row heard');
    assert.deepEqual(moves, [], 'the list is where the row starts');
    draw('chan');
    assert.deepEqual(moves, ['smooth']);
    assert.equal(row.scrollLeft, 332, 'short of the snap point, between two pixels');
    ended();
    assert.deepEqual([moves, row.scrollLeft], [['smooth', 'instant'], 331.5], 'snapped at once');
    ended();
    assert.deepEqual(swipes, [], "the page's own move");
    swipeTo(0);
    assert.deepEqual(swipes, ['list']);
});

test('with less motion asked for the row goes to a pane at once, and settles as a slide does', async () => {
    less.motion = true;
    moves.length = 0;
    swipes.length = 0;
    try {
        draw('list');
        draw('chan');
        assert.deepEqual([moves, row.scrollLeft], [['instant'], 331.5], 'at once, on the snap point');
        ended();
        assert.deepEqual([moves, swipes], [['instant'], []], "no snap left to make, and the page's own move is no swipe");
        swipeTo(0);
        assert.deepEqual(swipes, ['list'], 'the next swipe is heard');

        // A browser that says nothing of a scroll made at once leaves the
        // page waiting, until the member touches the row.
        draw('list');
        draw('chan');
        assert.deepEqual(moves, ['instant', 'instant']);
        swipeTo(0);
        assert.deepEqual(swipes, ['list', 'list']);
        await settle();
    } finally {
        less.motion = false;
    }
});

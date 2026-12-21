// The phone layout's row of panes, moved by the page: a slide once the
// row is placed, at once where the system asks for less motion, and either
// way the page's own move is no swipe, and the next swipe that settles is
// heard as one; and past halfway to a pane, a swipe has it ahead of the
// history before it settles, the slide after the lift the browser's own.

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
// live is the pane the row says is ahead of the history, as drawn
// last.
let live = '';
function Row({ at }) {
    const [ref, ahead] = usePaneRow(at, (pane) => swipes.push(pane));
    live = ahead;
    return h('div', { ref });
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
// The row scrolls to left, under a finger or by itself, at time t where
// it's given, and the page draws what that changed.
const scrollTo = async (left, t) => {
    row.scrollLeft = left;
    row.dispatch('scroll', t === undefined ? {} : { timeStamp: t });
    await settle();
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

test('a swipe past halfway to a pane has it ahead before it settles, and until the history has it', async () => {
    moves.length = 0;
    swipes.length = 0;
    draw('list');
    row.scrollLeft = 0;
    assert.equal(live, '');
    row.dispatch('touchstart');
    await scrollTo(165);
    assert.equal(live, '', 'short of halfway, the list is still nearest');
    await scrollTo(167);
    assert.equal(live, 'chan', 'past halfway');
    await scrollTo(160);
    assert.equal(live, '', 'dragged back before the finger lifts');
    await scrollTo(300);
    assert.equal(live, 'chan');
    row.scrollLeft = 331.5;
    ended();
    await settle();
    assert.deepEqual([swipes, live], [['chan'], 'chan'], 'settled, the history a step behind');
    draw('chan');
    assert.equal(live, '', 'the history has it');
    assert.deepEqual(moves, [], 'the row was there already');

    // And back the other way, the channel the one left.
    row.dispatch('touchstart');
    await scrollTo(160);
    assert.equal(live, 'list');
    draw('list');
    assert.equal(live, '');
});

test("the page's own slide puts no pane ahead, until the member takes the row over", async () => {
    draw('list');
    row.scrollLeft = 0;
    ended();
    await settle();
    moves.length = 0;
    draw('chan');
    assert.deepEqual(moves, ['smooth']);
    // The slide on its way, the list still nearest.
    await scrollTo(40);
    assert.equal(live, '', 'the history has the channel from the start');
    row.dispatch('touchstart');
    await scrollTo(60);
    assert.equal(live, 'list', "the member's hand on the row");
    row.scrollLeft = 0;
    ended();
    await settle();
    assert.deepEqual(swipes.slice(-1), ['list']);
    draw('list');
    assert.equal(live, '');
});

test("a finger's lift leaves the row the browser's to snap: the page holds and writes nothing", async () => {
    draw('list');
    row.scrollLeft = 0;
    ended();
    await settle();
    moves.length = 0;
    swipes.length = 0;
    row.dispatch('touchstart');
    for (const left of [60, 120, 200]) await scrollTo(left);
    assert.deepEqual([row.listeners.touchend, row.listeners.touchcancel, row.listeners.click], [undefined, undefined, undefined], 'nothing of the page hears the lift, or a tap');
    // The browser's snap goes on by itself after the lift.
    for (const left of [260, 310, 329]) await scrollTo(left);
    assert.deepEqual([row.style.overflowX, row.style.scrollSnapType, moves, swipes, live], [undefined, undefined, [], [], 'chan'], 'the row untouched on its way, the channel ahead');
    row.scrollLeft = 331.5;
    ended();
    await settle();
    assert.deepEqual(swipes, ['chan'], 'the swipe said as the browser rests the row');
    draw('chan');
});

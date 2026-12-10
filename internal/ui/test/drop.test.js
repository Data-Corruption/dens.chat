// Files dropped on a channel's pane come from another program alone: a
// drag begun in the page carries a type of the page's own from its start,
// so the pane refuses it, with no veil, as it would a picture dragged out
// of a message. The drag carries it, so a drag whose end never comes
// leaves the next drag from outside taken; and the channel list's own
// drags still say what they carry.

import { answers, browser, has, list, status, until, view } from './page.js';
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { h, render as mount } from 'preact';

// What the page listens for on the window, as it registers it.
const listening = [];
const { addEventListener } = globalThis.window;
globalThis.window.addEventListener = (type, fn, how) => {
    listening.push({ type, fn, capture: how === true || !!how?.capture });
    addEventListener(type, fn, how);
};
browser.open('/den/a/10');
const { Panes } = await import('./panes.js');
const { dens } = await import('../src/chat/denstore.js');
const { DRAG_CHANNEL, dragged } = await import('../src/core/drag.js');
const { DRAG_OWN } = await import('../src/chat/pane.jsx');

const root = document.createElement('div');
after(() => {
    mount(null, root);
    dens().stop();
});
const box = () => root.find(has('data-message-pane'));
const veiled = () => /Drop to attach/.test(box().textContent);

Object.assign(answers, {
    'GET /api/dens': list(1, status('a')),
    'GET /api/dens/a/state': view('a'),
    'GET /api/dens/a/channels/10/messages': { messages: [] },
});

// A drag's DataTransfer, as a browser gives the page's handlers: its
// types, which a handler's setData adds to at dragstart.
function transfer(...types) {
    return { types, files: [], setData(type) {
        if (!this.types.includes(type)) this.types.push(type);
    } };
}
// begin is a drag starting at an element of the page: the window hears
// dragstart first, as it listens on the way down.
function begin(dataTransfer) {
    const heard = listening.filter((l) => l.type === 'dragstart' && l.capture);
    assert.equal(heard.length, 1, 'the page hears every drag start, before the element it starts at');
    heard.forEach((l) => l.fn({ type: 'dragstart', dataTransfer }));
    return dataTransfer;
}
// over and drop are the drag at the pane, each saying whether the pane
// took it.
function at(type, dataTransfer) {
    let taken = false;
    box().dispatch(type, { dataTransfer, relatedTarget: null, preventDefault: () => { taken = true; } });
    return taken;
}
const leave = () => box().dispatch('DragLeave', { currentTarget: { contains: () => false }, relatedTarget: null });

test('files dragged in from another program are taken, under the veil', async () => {
    mount(h(Panes), root);
    await until(() => box(), "the channel's pane");
    const outside = transfer('Files');
    assert.equal(at('DragOver', outside), true);
    await until(veiled, 'the veil');
    assert.equal(at('Drop', outside), true);
    await until(() => !veiled(), 'the veil gone');
});

test('a picture dragged in the page lists Files too, and is refused, with no veil', async () => {
    const picture = begin(transfer('text/uri-list', 'text/html', 'Files'));
    assert.ok(picture.types.includes(DRAG_OWN), 'the drag carries the page\'s type from its start');
    assert.equal(at('DragOver', picture), false);
    assert.equal(at('Drop', picture), false);
    await new Promise((resolve) => setTimeout(resolve, 150));
    assert.equal(veiled(), false);
});

test('a drag begun in the page whose end never comes leaves the next one from outside taken', async () => {
    // A picture whose message went mid-drag: its dragend never reaches
    // the page.
    begin(transfer('Files'));
    const outside = transfer('Files');
    assert.equal(at('DragOver', outside), true);
    await until(veiled, 'the veil');
    leave();
    await until(() => !veiled(), 'the veil gone as the drag leaves');
});

test("the channel list's own drags still say what they carry", () => {
    const e = { dataTransfer: begin(transfer()) };
    e.dataTransfer.setData(DRAG_CHANNEL, '10');
    assert.equal(dragged(e), 'channel');
    assert.equal(at('DragOver', e.dataTransfer), false, 'and the pane takes no channel');
});

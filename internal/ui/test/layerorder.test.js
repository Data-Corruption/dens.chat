// A layer is in the history in the draw that shows it, and out in the one
// that takes it away, so Escape goes to what's on top as the member sees
// it: a second press right after the first, or one right after a dialog
// opens, is never taken by a layer that's gone, or missed by one just
// drawn. The effects that wait for a paint run well after a draw here, as
// in a busy page.

import { press, settle } from './page.js';
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { h, render as mount } from 'preact';

// With no frame to wait for, Preact holds the effects that follow a paint
// for a tenth of a second.
globalThis.requestAnimationFrame = undefined;
const { useState } = await import('preact/hooks');
const { listenForFocus } = await import('../src/core/focus.js');
const { nav, useLayer } = await import('../src/core/nav.js');
const { useSectionPage } = await import('../src/pages.jsx');

listenForFocus(window, () => nav().escape());

const root = document.createElement('div');
after(() => mount(null, root));

// A frame of sections, as the settings': a section's page over its list,
// and a dialog it opens over itself.
let closed = 0;
let open = null;
function Frame() {
    const [page, setPage] = useState(true);
    const [dialog, setDialog] = useState(false);
    open = () => setDialog(true);
    useLayer(() => closed++);
    useSectionPage(page, () => setPage(false));
    return h('div', { 'data-shows': page ? 'page' : 'list' }, dialog && h(Over, { onClose: () => setDialog(false) }));
}
function Over({ onClose }) {
    useLayer(onClose);
    return h('div', { 'data-over': '' });
}
const shows = () => root.find((n) => 'data-shows' in n.attributes).attributes['data-shows'];
const over = () => !!root.find((n) => 'data-over' in n.attributes);

test("Escape leaves a section's page for its list, and a press right after closes the frame", async () => {
    mount(h(Frame), root);
    await settle(150);
    assert.equal(press('Escape'), true);
    // The draw, and no paint's effects yet.
    await settle(10);
    assert.deepEqual([shows(), closed], ['list', 0]);
    assert.equal(press('Escape'), true);
    assert.equal(closed, 1, "the page's entry went with the page");
});

test('a dialog just drawn over the frame is the one Escape closes', async () => {
    closed = 0;
    open();
    await settle(10);
    assert.equal(over(), true);
    assert.equal(press('Escape'), true);
    await settle(10);
    assert.deepEqual([over(), closed], [false, 0], 'and the frame under it stays');
});

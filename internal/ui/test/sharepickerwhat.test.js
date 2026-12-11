// What the share picker says of the share above its places: how many
// files, and the start of the text, drawn as text on one line; and how
// many files are left once the chooser gave fewer.

import { answers, click, has, list, settle, status, until, view } from './page.js';
import assert from 'node:assert/strict';
import { after, afterEach, test } from 'node:test';
import { h, render as mount } from 'preact';

globalThis.location = globalThis.window.location;
Object.assign(Object.getPrototypeOf(document.createElement('input')), { oncancel: null, click() {} });

const { SharePicker } = await import('../src/chat/sharepicker.jsx');
const { forgetAll } = await import('../src/chat/drafts.js');
const { dens } = await import('../src/chat/denstore.js');

const box = document.createElement('div');
after(() => {
    mount(null, box);
    dens().stop();
});
afterEach(() => {
    mount(null, box);
    forgetAll();
});

Object.assign(answers, {
    'GET /api/dens': list(1, status('a')),
    'GET /api/dens/a/state': view('a'),
});
const what = () => box.find(has('data-share-what'));
const dialog = () => box.find(has('data-share-picker'));
async function open(share) {
    mount(h(SharePicker, { share, onClose() {} }), box);
    await until(() => box.find(has('data-switch', 'a:text:10')), 'the places');
}

test('it says how many files and how the text starts, above the places, in the dialog', async () => {
    await open({ files: 2, text: 'Look   at\nthis <b>link</b> https://example.com/a' });
    assert.ok(dialog().attributes.role === 'dialog');
    assert.ok(dialog().find(has('data-share-what')), 'in the dialog');
    assert.equal(what().textContent, '2 files,Look at this <b>link</b> https://example.com/a');
    assert.equal(what().find((n) => n.localName === 'b'), null, 'text, never markup');
    mount(null, box);
    await open({ files: 1, text: '' });
    assert.equal(what().textContent, '1 file');
    mount(null, box);
    await open({ files: 0, text: 'x'.repeat(500) });
    assert.equal(what().textContent, 'x'.repeat(120), 'its start alone');
});

test("once the chooser gave fewer files, it says how many it has", async () => {
    await open({ files: 3, text: 'three' });
    click(box.find(has('data-switch', 'a:text:10')));
    const input = box.find(has('data-share-files'));
    input.files = [{ name: 'one.txt', size: 3, type: 'text/plain' }];
    input.dispatch('change', { currentTarget: input });
    await settle(10);
    assert.equal(what().textContent, '1 file,three');
});

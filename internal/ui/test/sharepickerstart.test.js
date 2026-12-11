// A share that starts the app opens its picker before a den has
// connected: the picker lists a den's places once the den connects, and
// takes them once it's gone, asking a den's state one request at a time.

import { answers, has, hear, later, list, settle, status, until, view } from './page.js';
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

const place = (den) => box.find(has('data-switch', `${den}:text:10`));
const words = () => box.find(has('data-share-picker')).textContent;
const connecting = (id) => status(id, { state: 'connecting' });
// The stream keeps the newest list it heard, for whoever listens next, so
// each list here is newer than the test before's.
let version = 1;

test('a den that connects while the picker shows brings its places, and one that goes takes them', async () => {
    answers['GET /api/dens'] = list(version++, connecting('a'));
    answers['GET /api/dens/a/state'] = view('a', { state: 'connecting' });
    mount(h(SharePicker, { share: { files: 0, text: 'hello' }, onClose() {} }), box);
    await until(() => words().includes('Waiting for your dens'), 'the line that says it waits');
    assert.equal(place('a'), null, 'nothing of a den not connected');

    answers['GET /api/dens/a/state'] = view('a');
    hear({ t: 'dens', d: list(version++, status('a')) });
    await until(() => place('a'), "the den's places");
    assert.ok(!words().includes('Waiting for your dens'));

    answers['GET /api/dens/a/state'] = view('a', { state: 'offline' });
    hear({ t: 'dens', d: list(version++, status('a', { state: 'offline' })) });
    await until(() => !place('a'), 'no place of a den that went');
    assert.ok(words().includes('Nowhere to share this.'), 'nothing to wait for');
});

test("a den that connects while its state is being asked for is asked again as that answer lands, one request at a time", async () => {
    const slow = later();
    answers['GET /api/dens'] = list(version++, connecting('a'));
    answers['GET /api/dens/a/state'] = slow.answer;
    mount(h(SharePicker, { share: { files: 0, text: 'hello' }, onClose() {} }), box);
    await until(() => slow.asked > 0, "the den's state asked for");
    await settle(10);
    const [first, asks] = [slow.give, slow.asked];

    answers['GET /api/dens/a/state'] = view('a');
    hear({ t: 'dens', d: list(version++, status('a')) });
    await settle(10);
    assert.equal(slow.asked, asks, 'no second request while the first is out');
    assert.equal(place('a'), null);
    first(view('a', { state: 'connecting' }));
    await until(() => place('a'), "the den's places, by the ask that followed");
});

test('a list older than the one it holds is left', async () => {
    version += 2;
    answers['GET /api/dens'] = list(version, status('a'));
    answers['GET /api/dens/a/state'] = view('a');
    mount(h(SharePicker, { share: { files: 0, text: 'hello' }, onClose() {} }), box);
    await until(() => place('a'), "the den's places");
    hear({ t: 'dens', d: list(version - 1, connecting('a')) });
    await settle(10);
    assert.ok(place('a'), 'still there');
});

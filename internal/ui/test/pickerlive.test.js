// The place picker's list follows the dens as they connect, so what the
// member marked is held by its place, not by its row's number: a den that
// connects above the mark leaves Enter going where the member marked. And
// a den whose connection flaps has its state asked for one request at a
// time, not once a flap.

import { answers, asked, hear, list, settle, status, until, view } from './page.js';
import assert from 'node:assert/strict';
import { after, afterEach, test } from 'node:test';
import { h, render as mount } from 'preact';

globalThis.location = globalThis.window.location;
const { Forward } = await import('../src/chat/forward.jsx');
const { Switcher } = await import('../src/ui/switcher.jsx');
const { dens } = await import('../src/chat/denstore.js');

const box = document.createElement('div');
after(() => {
    mount(null, box);
    dens().stop();
});
afterEach(() => mount(null, box));

const key = (k) => ({ key: k, preventDefault() {}, stopPropagation() {}, isComposing: false });
const input = () => box.find((n) => n.localName === 'input' && n.attributes.role === 'combobox');
const marked = () => box.find((n) => n.attributes['aria-selected'] === 'true')?.attributes['data-switch'];
const rows = () => box.findAll ? box.findAll((n) => 'data-switch' in (n.attributes || {})) : [];
// The stream keeps the newest list it heard, so each here is newer.
let version = 1;

test("a den that connects above Forward's mark leaves the mark on its place, which Enter forwards to", async () => {
    answers['GET /api/dens'] = list(version++, status('a', { state: 'offline' }), status('b'));
    answers['GET /api/dens/a/state'] = view('a', { state: 'offline', forward: true });
    answers['GET /api/dens/b/state'] = view('b', { forward: true });
    answers['POST /api/dens/b/messages/5/forward'] = { ok: true };
    let done = null;
    mount(h(Forward, { denID: 'b', channelID: '10', m: { id: '5', shown: '' }, onClose() {}, onDone: (e) => { done = e; } }), box);
    await until(() => marked(), 'a row marked');
    input().dispatch('keydown', key('ArrowDown'));
    await until(() => marked() === 'b:text:11', 'the member marking random-b');

    answers['GET /api/dens/a/state'] = view('a', { forward: true });
    hear({ t: 'dens', d: list(version++, status('a'), status('b')) });
    await until(() => box.find((n) => n.attributes?.['data-switch'] === 'a:text:10'), "den a's places");
    assert.equal(marked(), 'b:text:11', 'the mark stays on its place');
    input().dispatch('keydown', key('Enter'));
    await until(() => done, 'the forward');
    assert.equal(done.key, 'b:text:11');
});

test('a marked place that goes with its den leaves nothing marked, and Enter picks nothing', async () => {
    answers['GET /api/dens'] = list(version++, status('a'), status('b'));
    answers['GET /api/dens/a/state'] = view('a', { forward: true });
    answers['GET /api/dens/b/state'] = view('b', { forward: true });
    let done = null;
    mount(h(Forward, { denID: 'b', channelID: '10', m: { id: '5', shown: '' }, onClose() {}, onDone: (e) => { done = e; } }), box);
    await until(() => box.find((n) => n.attributes?.['data-switch'] === 'a:text:10'), "den a's places");
    while (marked() !== 'a:text:10') {
        input().dispatch('keydown', key('ArrowDown'));
        await settle(5);
    }
    answers['GET /api/dens/a/state'] = view('a', { state: 'offline', forward: true });
    hear({ t: 'dens', d: list(version++, status('a', { state: 'offline' }), status('b')) });
    await until(() => !box.find((n) => n.attributes?.['data-switch'] === 'a:text:10'), "den a's places gone");
    assert.equal(marked(), undefined, 'nothing marked');
    input().dispatch('keydown', key('Enter'));
    await settle(20);
    assert.equal(done, null, 'nothing forwarded');
    input().dispatch('keydown', key('ArrowDown'));
    await until(() => marked(), 'the first row, by the arrow');
});

test("a den whose connection flaps has its state asked for one request at a time", async () => {
    answers['GET /api/dens'] = list(version++, status('a'));
    answers['GET /api/dens/a/state'] = view('a');
    mount(h(Switcher, { onClose() {} }), box);
    const asks = () => asked.filter((k) => k === 'GET /api/dens/a/state').length;
    await until(() => asks() >= 1, 'the first ask');
    await settle(10);
    const start = asks();
    const states = ['connecting', 'connected', 'offline'];
    for (let i = 0; i < 300; i++) {
        hear({ t: 'dens', d: list(version++, status('a', { state: states[i % 3] })) });
        if (i % 10 === 0) await settle(0);
    }
    await settle(30);
    assert.ok(asks() - start < 40, `${asks() - start} requests for 300 changes`);
});

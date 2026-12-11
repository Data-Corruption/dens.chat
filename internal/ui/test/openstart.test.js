// A tab any site can open at the page's address with a fragment that says
// where to open, as a notification's click does: the page opens there, and
// keeps neither the place nor the conversation, which are for where the
// member went themself. A click of theirs after it is kept as ever.

import { answers, browser, click, has, kept, list, settle, status, until, view } from './page.js';
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { h, render as mount } from 'preact';

const PLACE = 'DENS_LAST_PLACE';
const CONVERSATION = 'DENS_LAST_CONVERSATION';
kept.set(PLACE, '/den/b');
const writes = [];
const { setItem } = localStorage;
localStorage.setItem = (k, v) => {
    if (k === PLACE || k === CONVERSATION) writes.push([k, v]);
    setItem(k, v);
};
browser.open('/');
globalThis.window.location.hash = '#open=/den/a/40';
const { App } = await import('../src/app.jsx');
const { dens } = await import('../src/chat/denstore.js');

const root = document.createElement('div');
after(() => {
    mount(null, root);
    dens().stop();
});

Object.assign(answers, {
    'GET /api/status': { passwordSet: true, locked: false },
    'GET /api/dens': list(1, status('a'), status('b')),
    'GET /api/dens/a/state': view('a'),
    'GET /api/dens/b/state': view('b'),
    'GET /api/dens/a/channels/40/messages': { messages: [] },
    'GET /api/dens/b/channels/10/messages': { messages: [] },
});

test("a page opened at a fragment's conversation shows it and keeps nothing of it, until the member goes somewhere", async () => {
    mount(h(App, { instance: 'test', version: 'v0' }), root);
    await until(() => root.find(has('data-frame')), 'the frame');
    await until(() => browser.path() === '/den/a/40', "the fragment's conversation");
    await settle(50);
    assert.deepEqual(writes, [], 'neither key is written for where a fragment sent the page');
    assert.equal(kept.get(PLACE), '/den/b');
    assert.equal(kept.has(CONVERSATION), false);

    click(root.find(has('data-rail-den', 'b')));
    await until(() => browser.path().startsWith('/den/b'), 'den b');
    await settle(20);
    assert.ok(writes.some(([k, v]) => k === PLACE && v === '/den/b'), "the member's own click is kept");
    assert.equal(kept.has(CONVERSATION), false);
});

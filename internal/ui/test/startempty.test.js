// A page loaded while the service starts: its first dens list holds no
// den, since the dens aren't loaded yet, and the place the browser kept
// waits for a list that does.

import { answers, browser, has, hear, kept, layout, list, status, until, view } from './page.js';
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { h, render as mount } from 'preact';

layout.wide = false;
kept.set('DENS_LAST_PLACE', '/den/b');
browser.open('/');
const { App } = await import('../src/app.jsx');
const { dens } = await import('../src/chat/denstore.js');

const root = document.createElement('div');
after(() => {
    mount(null, root);
    dens().stop();
});

Object.assign(answers, {
    'GET /api/status': { passwordSet: true, locked: false },
    'GET /api/dens': list(1),
    'GET /api/dens/a/state': view('a'),
    'GET /api/dens/b/state': view('b'),
    'GET /api/dens/b/channels/10/messages': { messages: [] },
});

test('a page whose first dens list holds no den starts in the den kept once the list holds it', async () => {
    mount(h(App, { instance: 'test', version: 'v0' }), root);
    await until(() => root.find((e) => e.attributes && has('data-no-dens')(e)), 'the screen with no den');
    assert.equal(browser.path(), '/');
    hear({ t: 'dens', d: list(2, status('a'), status('b')) });
    await until(() => root.find(has('data-frame')), 'the frame');
    await until(() => browser.path() === '/den/b', 'the den kept');
    assert.equal(kept.get('DENS_LAST_PLACE'), '/den/b');
});

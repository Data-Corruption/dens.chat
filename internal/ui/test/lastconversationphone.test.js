// The last conversation on the phone layout: kept as the member opens
// one, as on a wide window, while a page opened at / shows the DMs list,
// and so does Direct messages, as a den's tile shows its list.

import { answers, browser, click, has, kept, layout, list, settle, status, until, view } from './page.js';
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { h, render as mount } from 'preact';

const KEY = 'DENS_LAST_CONVERSATION';
layout.wide = false;
kept.set('DENS_LAST_PLACE', '/');
kept.set(KEY, '/den/a/40');
browser.open('/');
const { App } = await import('../src/app.jsx');
const { dens } = await import('../src/chat/denstore.js');

const root = document.createElement('div');
after(() => {
    mount(null, root);
    dens().stop();
});
const pane = (name) => root.find(has('data-pane', name));
// On the phone layout the pane on screen is the one that isn't inert.
const onScreen = () => ['list', 'chan', 'side'].filter((p) => pane(p) && pane(p).attributes.inert !== 'true' && pane(p).inert !== true);

Object.assign(answers, {
    'GET /api/status': { passwordSet: true, locked: false },
    'GET /api/dens': list(1, status('a'), status('b')),
    'GET /api/dens/a/state': view('a'),
    'GET /api/dens/b/state': view('b'),
    'GET /api/dens/a/channels/40/messages': { messages: [] },
    'GET /api/dens/b/channels/40/messages': { messages: [] },
    'GET /api/dens/b/channels/10/messages': { messages: [] },
});

test('a page opened at / shows the DMs list, whatever conversation was kept', async () => {
    mount(h(App, { instance: 'test', version: 'v0' }), root);
    await until(() => root.find(has('data-dms-row', 'a:40')), 'the DMs list');
    await settle(150);
    assert.equal(browser.path(), '/');
    assert.deepEqual(browser.paths(), ['/']);
    assert.deepEqual(onScreen(), ['list']);
    assert.equal(kept.get(KEY), '/den/a/40', 'and keeps it');
});

test('a conversation opened is kept, and Direct messages shows the list', async () => {
    click(root.find(has('data-dms-row', 'b:40')));
    await until(() => browser.path() === '/den/b/40' && /Bo of b/.test(pane('chan').textContent), 'the DM');
    await until(() => kept.get(KEY) === '/den/b/40', 'it kept');
    click(root.find(has('data-rail-den', 'b')));
    await until(() => browser.path() === '/den/b' && onScreen()[0] === 'list', "a den's list");
    click(root.find(has('data-rail-dms')));
    await until(() => browser.path() === '/' && root.find(has('data-dms-list')), 'the DMs list');
    await settle(150);
    assert.equal(browser.path(), '/');
    assert.deepEqual(onScreen(), ['list']);
    assert.equal(kept.get(KEY), '/den/b/40', 'still kept');
});

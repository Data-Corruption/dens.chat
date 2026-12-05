// A browser new to Dens, paired with an install that holds its answer on
// linking already: asked about link previews alone, whose Continue keeps
// them in the browser, asks the service nothing, and opens the page.

import { answers, asked, has, kept, list, sent, submit, until } from './page.js';
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { h, render as mount } from 'preact';

// A browser new to Dens, read as the page loads: links.js is imported only
// once its storage is empty.
kept.clear();
const { App } = await import('../src/app.jsx');
const { dens } = await import('../src/chat/denstore.js');

const root = document.createElement('div');
after(() => {
    mount(null, root);
    dens().stop();
});

answers['GET /api/status'] = { passwordSet: true, locked: false, linking: true };
answers['GET /api/dens'] = list(1);

test("link previews' Continue keeps them in the browser and opens the page, asking the service nothing", async () => {
    mount(h(App, { instance: 'test', version: 'v0' }), root);
    await until(() => root.find(has('data-link-previews')), 'link previews');
    assert.equal(!!root.find(has('data-linking-ask')), false, 'no switch');
    const statuses = asked.filter((k) => k === 'GET /api/status').length;
    submit(root.find((n) => n.localName === 'form'));
    await until(() => root.find(has('data-no-dens')), 'the page');
    assert.deepEqual([kept.get('DENS_YOUTUBE'), kept.get('DENS_STEAM')], ['1', '1']);
    assert.equal(sent['POST /api/linking'], undefined, 'no answer sent');
    assert.equal(asked.filter((k) => k === 'GET /api/status').length, statuses, 'nor the status asked again');
});

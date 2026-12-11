// Dens restarted locked under a page that shows, as the Flatpak's is
// when it starts again: the page's stream drops, and as it finds the
// service again it hears that Dens is locked, shows the unlock screen and
// keeps no draft, where it would have gone on showing its dens until it
// next asked.

import { answers, browser, drop, has, kept, list, status, until, view } from './page.js';
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { h, render as mount } from 'preact';

kept.set('DENS_LAST_PLACE', '/');
browser.open('/');
const { App } = await import('../src/app.jsx');
const { dens } = await import('../src/chat/denstore.js');
const { hasDraft, setDraftText } = await import('../src/chat/drafts.js');

const root = document.createElement('div');
after(() => {
    mount(null, root);
    dens().stop();
});

Object.assign(answers, {
    'GET /api/status': { passwordSet: true, locked: false },
    'GET /api/dens': list(1, status('a')),
    'GET /api/dens/a/state': view('a'),
});

test('a page whose Dens came back locked says so as its stream finds the service again, and keeps no draft', async () => {
    mount(h(App, { instance: 'test', version: 'v0' }), root);
    await until(() => root.find(has('data-frame')), 'the frame');
    setDraftText('a', '10', 'half a thought');
    assert.equal(hasDraft('a', '10'), true);

    answers['GET /api/status'] = { passwordSet: true, locked: true, remember: { on: false } };
    drop();
    await until(() => root.find((e) => e.textContent === 'Unlock Dens'), 'the unlock screen');
    assert.ok(!root.find(has('data-frame')), 'the dens no longer show');
    await until(() => !hasDraft('a', '10'), 'what was being written to go');
});

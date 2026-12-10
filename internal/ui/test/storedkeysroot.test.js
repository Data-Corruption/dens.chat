// A v1.17.0 browser opened at /, as that release left it: no last place,
// which v1.17 never kept, so the page opens in the DMs place with no
// conversation open; and once the dens list is in, what v1.17 kept of a
// den's two tabs goes, every other key as it was.

import { answers, browser, has, kept, list, settle, status, until, view } from './page.js';
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { h, render as mount } from 'preact';

// Den a was left on its Direct messages tab with a DM open, in its second
// text channel before that, with Games folded; the member list was open.
const V117 = new Map([
    ['DENS_YOUTUBE', '1'], ['DENS_STEAM', '1'],
    ['DENS_LIST_TAB:a', 'dms'], ['DENS_LAST_CHANNEL:a', '40'], ['DENS_LAST_DM:a', '40'], ['DENS_LAST_TEXT:a', '11'], ['DENS_FOLDED:a', '["g1"]'],
    ['DENS_MEMBERS_OPEN', '1'],
]);
const GONE = /^DENS_(LIST_TAB|LAST_CHANNEL|LAST_DM):/;
kept.clear();
V117.forEach((value, key) => kept.set(key, value));
browser.open('/');
const { App } = await import('../src/app.jsx');
const { dens } = await import('../src/chat/denstore.js');
const { nav } = await import('../src/core/nav.js');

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

test('it opens in the DMs place, with no conversation open', async () => {
    mount(h(App, { instance: 'test', version: 'v0' }), root);
    await until(() => root.find(has('data-frame')) && root.find(has('data-dms-row', 'a:40')), 'the DMs list');
    await settle(150);
    assert.equal(browser.path(), '/');
    assert.deepEqual(browser.paths(), ['/']);
    assert.ok(root.find(has('data-no-dm')), 'Pick a conversation from the list.');
    assert.equal(nav().went, null);
});

test("what v1.17 kept of a den's two tabs goes once the list is in, and every other key is as it was", async () => {
    await until(() => !kept.has('DENS_LAST_DM:a'), 'the sweep');
    for (const [key, value] of V117) {
        if (GONE.test(key)) assert.equal(kept.has(key), false, `${key} goes`);
        else assert.equal(kept.get(key), value, `${key} stays as it was`);
    }
    assert.deepEqual([...kept.keys()].filter((key) => !V117.has(key)), [], 'nothing written in their place, Dens\'s other keys left');
});

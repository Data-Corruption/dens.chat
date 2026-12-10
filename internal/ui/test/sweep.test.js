// The browser's keys nothing reads go once a page load, and only once the
// service's dens list says which dens this device is in: not while the
// list fails or hasn't come, nor on a list with no den, which the service
// answers as it starts. Whether the browser is new to Dens is read before
// any of it, and a sweep that leaves nothing of Dens's keeps the last
// place as the DMs place, so neither this page nor the next asks about
// link previews because of the sweep.

import { answers, asked, browser, has, hear, kept, list, settle, status, until, view } from './page.js';
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { h, render as mount } from 'preact';

// A browser that kept nothing of Dens's but what nothing reads: v1.17's
// for den a, and a den it left.
kept.clear();
const STALE = new Map([
    ['DENS_LAST_DM:a', '40'], ['DENS_LIST_TAB:a', 'dms'], ['DENS_LAST_TEXT:left', '10'], ['DENS_FOLDED:left', '[]'], ['DENS_LAST_CONVERSATION', '/den/left/40'],
]);
STALE.forEach((value, key) => kept.set(key, value));
browser.open('/');
const { App } = await import('../src/app.jsx');
const { dens } = await import('../src/chat/denstore.js');
const { asksLinkPreviews, newToDens } = await import('../src/chat/links.js');

const root = document.createElement('div');
after(() => {
    mount(null, root);
    dens().stop();
});
const all = () => new Map(kept);

Object.assign(answers, {
    'GET /api/status': { passwordSet: true, locked: false },
    'GET /api/dens/a/state': view('a'),
    'GET /api/dens/b/state': view('b'),
});

test('a dens list that fails sweeps nothing, and the page waits for one', async () => {
    mount(h(App, { instance: 'test', version: 'v0' }), root);
    await until(() => root.find(has('role', 'status')), 'the page waiting');
    await settle(150);
    assert.ok(asked.includes('GET /api/dens'), 'the list asked for, and refused');
    assert.equal(root.find(has('data-frame')), null);
    assert.deepEqual(all(), STALE);
    assert.equal(asksLinkPreviews(), false, "a browser that kept Dens's keys isn't new to it");
});

test('nor does a list with no den, as the service answers while it starts', async () => {
    hear({ t: 'dens', d: list(1) });
    await until(() => root.find(has('data-no-dens')), 'the screen that adds a den');
    await settle(150);
    assert.deepEqual(all(), STALE);
});

test('the first list that holds a den sweeps what nothing reads, and the page goes on as the browser was when it loaded', async () => {
    hear({ t: 'dens', d: list(2, status('a')) });
    await until(() => root.find(has('data-frame')), 'the frame');
    await until(() => !kept.has('DENS_LAST_DM:a'), 'the sweep');
    assert.deepEqual([...kept], [['DENS_LAST_PLACE', '/']], 'the last place alone, as the DMs place');
    assert.equal(newToDens(localStorage), false, 'so the next page reads the browser as one that opened Dens');
    assert.equal(asksLinkPreviews(), false, 'and this one read it as it loaded, and asks nothing');
    assert.ok(!root.find((n) => /Continue/.test(n.textContent) && n.localName === 'button'), 'no screen asks about link previews');
});

test('and none after it: a den that leaves the list later keeps its keys until the next page load', async () => {
    kept.set('DENS_LAST_TEXT:a', '11');
    kept.set('DENS_FOLDED:a', '["g1"]');
    hear({ t: 'dens', d: list(3, status('b')) });
    await until(() => root.find(has('data-rail-den', 'b')) && !root.find(has('data-rail-den', 'a')), 'the list without a');
    await settle(150);
    assert.equal(kept.get('DENS_LAST_TEXT:a'), '11');
    assert.equal(kept.get('DENS_FOLDED:a'), '["g1"]');
});

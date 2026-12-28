// The last place: the den or the DMs place the member last went to, which
// the browser keeps as DENS_LAST_PLACE, and a page opened at / starts in.
// It's written as the member goes somewhere in this tab, and by nothing
// else, so a tab that sits idle never says where the member is.

import { answers, browser, click, has, hear, kept, later, layout, list, settle, status, until, view } from './page.js';
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { h, render as mount } from 'preact';

const KEY = 'DENS_LAST_PLACE';
layout.wide = false;
kept.set(KEY, '/den/b');
// Every write of the key, the same value again too.
const writes = [];
const set = globalThis.localStorage.setItem;
globalThis.localStorage.setItem = (k, v) => {
    if (k === KEY) writes.push(v);
    set(k, v);
};
browser.open('/');
const { App, readStart } = await import('../src/app.jsx');
const { dens } = await import('../src/chat/denstore.js');
const { nav } = await import('../src/core/nav.js');
const { DMS_PLACE, denPlace, keepPlace, profileDen, startAt } = await import('../src/core/lastplace.js');

const root = document.createElement('div');
after(() => {
    mount(null, root);
    dens().stop();
});
const pane = (name) => root.find(has('data-pane', name));
const tile = (id) => root.find(has('data-rail-den', id));

const stateA = later();
Object.assign(answers, {
    'GET /api/status': { passwordSet: true, locked: false },
    'GET /api/dens': list(1, status('a'), status('b')),
    'GET /api/dens/a/state': stateA.answer,
    'GET /api/dens/b/state': view('b'),
    'GET /api/dens/a/channels/40/messages': { messages: [] },
    'GET /api/dens/a/channels/11/messages': { messages: [] },
    'GET /api/dens/b/channels/40/messages': { messages: [] },
});

test('what was kept is used for a den this device is in, and for nothing else', () => {
    const joined = [status('a'), status('b', { state: 'offline' }), status('c', { state: 'revoked' }), status('d', { state: 'removed' }), status('e', { state: 'connecting' })];
    assert.equal(startAt('/den/a', joined), '/den/a');
    assert.equal(startAt('/den/b', joined), '/den/b', 'a den that is offline is still joined');
    assert.equal(startAt('/den/e', joined), '/den/e');
    assert.equal(startAt('/den/c', joined), '', 'a den that signed this device out');
    assert.equal(startAt('/den/d', joined), '', 'a den that removed the member');
    assert.equal(startAt('/den/z', joined), '', 'a den that left the list');
    assert.equal(startAt('/', joined), '', 'the DMs place');
    assert.equal(startAt('', joined), '', 'nothing kept');
    for (const other of ['/den/a/11', '/den/a/', '/den/a/dms', '/den/a/collections', '/den/a/events', '/den', '/settings', ' /den/a', '/den/a ', '/den/a?x=1',
        '/den/a#open=/den/b', 'den/a', '//den/a', 'https://den.example/den/a', 'javascript:alert(1)', '/DEN/a', '{"den":"a"}', 'null']) {
        assert.equal(startAt(other, joined), '', `${JSON.stringify(other)} is neither of its two forms`);
    }
});

test('it is read for a page opened at / with nowhere else to go', () => {
    const at = (pathname, hash = '') => readStart({ pathname, hash }).place;
    assert.equal(at('/'), '/den/b');
    assert.equal(at('/', '#token=abc'), '/den/b', 'dens open pairs the browser at /');
    assert.equal(at('/', '#open=/den/a/11'), '', 'the fragment names where to open');
    assert.equal(at('/', '#token=abc&open=/den/a/11&message=5'), '');
    assert.equal(at('/', '#open=nowhere'), '/den/b', 'a fragment that names nowhere the page knows');
    for (const path of ['/den/a', '/den/a/11', '/den/a/dms', '/den/a/collections', '/settings']) assert.equal(at(path), '', `${path} isn't /`);
});

test('a page opened at / starts in the den kept, the DMs list beneath it, and keeps nothing by starting', async () => {
    mount(h(App, { instance: 'test', version: 'v0' }), root);
    await until(() => root.find(has('data-frame')), 'the frame');
    assert.equal(browser.path(), '/den/b');
    assert.deepEqual(browser.paths(), ['/', '/den/b']);
    assert.deepEqual(nav().trail.map((s) => s.k), ['home', 'list']);
    await until(() => /general-b/.test(pane('list').textContent), "the den's list");
    assert.equal(tile('b').attributes['aria-current'], 'page');
    assert.deepEqual(writes, []);
    assert.equal(nav().went, null);
});

test("an event, a den's state and the page drawing again keep nothing", async () => {
    hear({ t: 'dens', d: list(2, status('a', { name: 'Renamed', mentions: 3 }), status('b', { unread: 1 })) });
    hear({ t: 'den', d: { den: 'b', events: [{ t: 'presence', d: { online: ['2'] } }], reads: [{ channel_id: '10', mention_count: 2, last_message_id: '9' }] } });
    await until(() => /Renamed/.test(tile('a').attributes['aria-label']), "the list's change");
    await settle(150);
    assert.deepEqual(writes, []);
    assert.equal(kept.get(KEY), '/den/b');
});

test('each move the member makes keeps the place it went to, once', async () => {
    click(root.find(has('data-rail-dms')));
    await until(() => writes.length === 1, 'the DMs place kept');
    assert.deepEqual(writes, ['/']);
    assert.equal(browser.path(), '/');

    click(root.find(has('data-dms-row', 'b:40')));
    await until(() => writes.length === 2, 'a DM');
    assert.equal(browser.path(), '/den/b/40');
    assert.deepEqual(writes, ['/', '/'], "a DM's place is the DMs place, whatever its address");

    click(tile('b'));
    await until(() => writes.length === 3, 'a den');
    nav().den('b', '11', 'chan');
    await until(() => writes.length === 4, 'a channel of it');
    assert.deepEqual(writes.slice(2), ['/den/b', '/den/b'], 'written again, since another tab may have written since');
    browser.back();
    await until(() => writes.length === 5, 'Back');
    browser.back();
    await until(() => writes.length === 6, 'Back again');
    assert.deepEqual(writes.slice(4), ['/den/b', '/'], 'Back is a move of theirs too');
    await settle(150);
    assert.equal(writes.length, 6);
});

test("a place the address doesn't say is kept once its den's state says it", async () => {
    nav().open('/den/a/40');
    await until(() => browser.path() === '/den/a/40' && stateA.give, 'the address shown');
    hear({ t: 'den', d: { den: 'b', events: [], reads: [{ channel_id: '11', mention_count: 1, last_message_id: '9' }] } });
    await settle(150);
    assert.equal(writes.length, 6, 'a channel or a DM: not known yet');
    stateA.give(view('a'));
    await until(() => writes.length === 7, 'the place kept');
    assert.equal(writes[6], '/');
    await until(() => nav().trail.length === 2, 'the trail corrected');
    await settle(150);
    assert.equal(writes.length, 7, 'the correction is no move of theirs');
});

// A released format: the entries v1.17 wrote stay in a tab's history, and
// a reload at the tab's address, which lands on /, leaves them ahead.
test("Forward onto an entry v1.17 wrote for a den's Direct messages tab ends in the DMs place, and keeps that", async () => {
    nav().home();
    await until(() => writes.length === 8 && browser.path() === '/', 'the DMs place');
    const root = browser.at();
    const home = { k: 'home' };
    const den = { k: 'list', den: 'a' };
    browser.ahead({ state: { trail: [home, den] }, path: '/den/a' }, { state: { trail: [home, den, { k: 'chan', den: 'a', ch: 'dms' }] }, path: '/den/a/dms' });
    browser.forward(2);
    await until(() => writes.length > 8, 'a place kept');
    await settle(150);
    assert.equal(browser.path(), '/');
    assert.equal(browser.at(), root, 'at the root, the entries still ahead');
    assert.deepEqual(writes.slice(8), ['/'], "the DMs place, once, and never the tab's den");
    assert.equal(kept.get(KEY), '/');
    assert.equal(startAt(kept.get(KEY), dens().list().dens), '', 'so the next page starts in the DMs place');
});

test('a den that leaves the list while shown keeps nothing', async () => {
    nav().den('a', '11', 'chan');
    await until(() => writes.length === 10, 'the den kept');
    assert.equal(writes[9], '/den/a');
    hear({ t: 'dens', d: list(3, status('b')) });
    await until(() => browser.path() === '/', 'the page at /');
    await settle(150);
    assert.equal(writes.length, 10);
    assert.equal(kept.get(KEY), '/den/a', 'which the next page finds unusable');
    assert.equal(startAt(kept.get(KEY), dens().list().dens), '');
});

test("the DMs place's profile is of the open conversation's den, else the den last shown, else the first still joined", () => {
    const list3 = [{ den_id: 'gone', state: 'revoked' }, { den_id: 'a', state: 'connected' }, { den_id: 'b', state: 'offline' }];
    kept.delete('DENS_LAST_DEN');
    assert.equal(profileDen(list3, ''), 'a', "none kept, as in a browser of v1.24.0's");
    keepPlace(denPlace('b'));
    keepPlace(DMS_PLACE);
    assert.equal(kept.get('DENS_LAST_DEN'), 'b', 'the DMs place leaves it');
    assert.equal(profileDen(list3, ''), 'b');
    assert.equal(profileDen(list3, 'a'), 'a');
    assert.equal(profileDen(list3, 'gone'), 'b', 'signed out there');
    keepPlace(denPlace('gone'));
    assert.equal(profileDen(list3, ''), 'a');
    assert.equal(profileDen([list3[0]], ''), '');
});

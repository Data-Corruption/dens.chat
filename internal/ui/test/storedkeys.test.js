// What the page keeps in the browser for a den, as v1.17.0 left it: a den
// opens its last text channel, with its folded groups and the member list
// as they were kept, and what v1.17 kept of the two tabs is left exactly
// as it was, neither read nor written: DENS_LIST_TAB, DENS_LAST_CHANNEL
// and DENS_LAST_DM.

import { answers, browser, click, has, kept, list, status, until, view } from './page.js';
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { h, render as mount } from 'preact';

// Den a was left on its Direct messages tab with no DM open, and den b
// with a DM open; each had been in its second text channel, with Games
// folded in a; and the member list was closed.
const V117 = new Map([
    ['DENS_LIST_TAB:a', 'dms'], ['DENS_LAST_CHANNEL:a', 'dms'], ['DENS_LAST_DM:a', '40'], ['DENS_LAST_TEXT:a', '11'], ['DENS_FOLDED:a', '["g1"]'],
    ['DENS_LIST_TAB:b', 'dms'], ['DENS_LAST_CHANNEL:b', '40'], ['DENS_LAST_DM:b', '40'], ['DENS_LAST_TEXT:b', '11'], ['DENS_FOLDED:b', '[]'],
    ['DENS_MEMBERS_OPEN', '0'],
]);
V117.forEach((value, key) => kept.set(key, value));
const GONE = /^DENS_(LIST_TAB|LAST_CHANNEL|LAST_DM):/;
// Every key the page reads, writes or removes, from its first import on.
const touched = { read: [], written: [] };
const { getItem, setItem, removeItem } = localStorage;
Object.assign(localStorage, {
    getItem: (key) => {
        touched.read.push(key);
        return getItem(key);
    },
    setItem: (key, value) => {
        touched.written.push(key);
        setItem(key, value);
    },
    removeItem: (key) => {
        touched.written.push(key);
        removeItem(key);
    },
});

browser.open('/den/a');
const { App } = await import('../src/app.jsx');
const { dens } = await import('../src/chat/denstore.js');
const { nav } = await import('../src/core/nav.js');

const root = document.createElement('div');
after(() => {
    mount(null, root);
    dens().stop();
});
const pane = (name) => root.find(has('data-pane', name));
const named = (text) => (n) => n.localName === 'button' && n.textContent.trim() === text;

const den = (id) => view(id, {
    groups: [{ id: 'g1', name: 'Games', position: 0 }],
    channels: [
        { id: '10', kind: 'text', name: `general-${id}`, position: 0 }, { id: '11', kind: 'text', name: `random-${id}`, position: 1 },
        { id: '12', kind: 'text', name: `chess-${id}`, position: 0, group_id: 'g1' }, { id: '40', kind: 'dm', members: ['1', '2'] },
    ],
    read_states: [
        { channel_id: '10', mention_count: 0 }, { channel_id: '11', mention_count: 0 }, { channel_id: '12', mention_count: 0 },
        { channel_id: '40', mention_count: 0, last_message_id: '5', message_id: '5' },
    ],
});
Object.assign(answers, {
    'GET /api/status': { passwordSet: true, locked: false, linking: true },
    'GET /api/dens': list(1, status('a'), status('b')),
    'GET /api/dens/a/state': den('a'),
    'GET /api/dens/b/state': den('b'),
    'GET /api/dens/a/channels/10/messages': { messages: [] },
    'GET /api/dens/a/channels/11/messages': { messages: [] },
    'GET /api/dens/b/channels/11/messages': { messages: [] },
});

test('a den v1.17 left on its Direct messages tab opens its last text channel, with its groups folded and the member list closed as kept', async () => {
    mount(h(App, { instance: 'test', version: 'v0' }), root);
    await until(() => pane('chan') && /random-a/.test(pane('chan').textContent), "the den's last text channel");
    assert.equal(browser.path(), '/den/a');
    assert.match(pane('list').textContent, /general-a/, "the den's own list, not its DMs");
    assert.doesNotMatch(pane('chan').textContent, /Bo of a/, 'not the DM that was last open');
    assert.match(pane('list').textContent, /Games/);
    assert.doesNotMatch(pane('list').textContent, /chess-a/, 'the group folded as kept');
    assert.equal(pane('side'), null, 'the member list closed as kept');
});

test('and one left with a DM open opens its last text channel too', async () => {
    nav().open('/den/b');
    await until(() => /random-b/.test(pane('chan').textContent), "the den's last text channel");
    assert.equal(browser.path(), '/den/b');
    assert.match(pane('list').textContent, /general-b/);
    assert.doesNotMatch(pane('chan').textContent, /Bo of b/, 'not the DM its last channel was');
    assert.match(pane('list').textContent, /chess-b/, 'no group folded here');
});

test('the last text channel, the folded groups and the member list are kept as before', async () => {
    nav().open('/den/a');
    await until(() => /random-a/.test(pane('chan').textContent), 'the first den again');
    click(pane('list').find(named('general-a')));
    await until(() => browser.path() === '/den/a/10' && /general-a/.test(pane('chan').textContent), 'another channel');
    assert.equal(kept.get('DENS_LAST_TEXT:a'), '10');
    click(pane('list').find((n) => n.localName === 'button' && n.attributes['aria-expanded'] === 'false' && /Games/.test(n.textContent)));
    await until(() => /chess-a/.test(pane('list').textContent), 'the group unfolded');
    assert.equal(kept.get('DENS_FOLDED:a'), '[]');
    click(pane('chan').find((n) => n.localName === 'button' && n.attributes['aria-label'] === 'Members'));
    await until(() => pane('side'), 'the member list');
    assert.equal(kept.get('DENS_MEMBERS_OPEN'), '1');
    assert.equal(kept.get('DENS_LAST_TEXT:b'), '11', "another den's is its own");
});

test("what v1.17 kept of a den's two tabs is left exactly as it was, never read and never written", () => {
    for (const [key, value] of V117) {
        if (GONE.test(key)) assert.equal(kept.get(key), value, key);
    }
    assert.deepEqual(touched.written.filter((key) => GONE.test(key)), [], 'none written or removed');
    assert.deepEqual(touched.read.filter((key) => GONE.test(key)), [], 'none read');
    for (const key of ['DENS_LAST_TEXT:a', 'DENS_FOLDED:a', 'DENS_MEMBERS_OPEN']) {
        assert.ok(touched.read.includes(key) && touched.written.includes(key), `${key} is read and written still`);
    }
});

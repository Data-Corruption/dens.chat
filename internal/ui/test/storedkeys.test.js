// What the page keeps in the browser for a den, as v1.17.0 left it: a den
// opens its last text channel, with its folded groups and the member list
// as they were kept; what v1.17 kept of the two tabs, DENS_LIST_TAB,
// DENS_LAST_CHANNEL and DENS_LAST_DM, goes unread once the dens list is
// in, as does what was kept of a den the member left; and every other key
// comes through the page's load as it was. Beside it, the sweep's rules:
// which keys go by the dens list, and none where the list says nothing.

import { answers, browser, click, has, kept, list, status, until, view } from './page.js';
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { h, render as mount } from 'preact';

// Den a was left on its Direct messages tab with no DM open, and den b
// with a DM open; each had been in its second text channel, with Games
// folded in a; den c was left since; and the member list was closed.
const V117 = new Map([
    ['DENS_LIST_TAB:a', 'dms'], ['DENS_LAST_CHANNEL:a', 'dms'], ['DENS_LAST_DM:a', '40'], ['DENS_LAST_TEXT:a', '11'], ['DENS_FOLDED:a', '["g1"]'],
    ['DENS_LIST_TAB:b', 'dms'], ['DENS_LAST_CHANNEL:b', '40'], ['DENS_LAST_DM:b', '40'], ['DENS_LAST_TEXT:b', '11'], ['DENS_FOLDED:b', '[]'],
    ['DENS_LIST_TAB:c', 'channels'], ['DENS_LAST_CHANNEL:c', '10'], ['DENS_LAST_TEXT:c', '10'], ['DENS_FOLDED:c', '["g2"]'],
    ['DENS_MEMBERS_OPEN', '0'],
]);
V117.forEach((value, key) => kept.set(key, value));
const V117_KEYS = /^DENS_(LIST_TAB|LAST_CHANNEL|LAST_DM):/;
const GONE = (key) => V117_KEYS.test(key) || key.endsWith(':c');
const before = new Map(kept);
// Every key the page reads, writes or removes, from its first import on.
const touched = { read: [], written: [], removed: [] };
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
        touched.removed.push(key);
        removeItem(key);
    },
});

browser.open('/den/a');
const { App } = await import('../src/app.jsx');
const { dens } = await import('../src/chat/denstore.js');
const { nav } = await import('../src/core/nav.js');
const { staleKeys, sweepKeys } = await import('../src/core/storedkeys.js');
const { newToDens } = await import('../src/chat/links.js');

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
    'GET /api/status': { passwordSet: true, locked: false },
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

test('what v1.17 kept of the two tabs goes, unread, and so does what was kept of a den the member left; every other key is as it was', async () => {
    await until(() => !kept.has('DENS_LAST_DM:a'), 'the sweep');
    for (const [key, value] of before) {
        if (GONE(key)) assert.equal(kept.has(key), false, `${key} goes`);
        else assert.equal(kept.get(key), value, `${key} stays as it was`);
    }
    assert.deepEqual(touched.read.filter(GONE), [], 'none read');
    assert.deepEqual(touched.written.filter(GONE), [], 'none written');
    assert.deepEqual(touched.removed.filter(GONE).sort(), [...before.keys()].filter(GONE).sort(), 'each removed once');
    assert.deepEqual(touched.removed.filter((key) => !GONE(key)), [], 'and nothing else');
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
    for (const key of ['DENS_LAST_TEXT:a', 'DENS_FOLDED:a', 'DENS_MEMBERS_OPEN']) {
        assert.ok(touched.read.includes(key) && touched.written.includes(key), `${key} is read and written still`);
    }
});

test('the sweep takes what nothing reads by the dens list: v1.17 kept for every den, and a den the list lacks, in any state, loses its keys alone', () => {
    const listed = [
        status('on'), status('wait', { state: 'connecting' }), status('off', { state: 'offline' }),
        status('out', { state: 'revoked' }), status('gone', { state: 'removed' }),
    ];
    const keys = [
        ...listed.flatMap((d) => [`DENS_LAST_TEXT:${d.den_id}`, `DENS_FOLDED:${d.den_id}`]),
        'DENS_LIST_TAB:on', 'DENS_LAST_CHANNEL:on', 'DENS_LAST_DM:on', 'DENS_LAST_DM:left', 'DENS_LAST_DM:',
        'DENS_LAST_TEXT:left', 'DENS_FOLDED:left',
        // Nothing of the allowlist's, whatever it looks like.
        'DENS_LAST_TEXT', 'DENS_LAST_TEXTleft', 'DENS_FOLDEDleft', 'dens_last_text:left', 'XDENS_LAST_TEXT:left', 'DENS_LAST_PLACE',
        'DENS_THEME', 'DENS_YOUTUBE', 'DENS_SOMETHING_NEW:left', 'other', 'DENS_LAST_CONVERSATIONS',
    ];
    assert.deepEqual(staleKeys(keys, listed, null).sort(), [
        'DENS_FOLDED:left', 'DENS_LAST_CHANNEL:on', 'DENS_LAST_DM:', 'DENS_LAST_DM:left', 'DENS_LAST_DM:on', 'DENS_LAST_TEXT:left', 'DENS_LIST_TAB:on',
    ]);
    const conversation = (kept) => staleKeys(['DENS_LAST_CONVERSATION'], listed, kept);
    assert.deepEqual(conversation('/den/left/40'), ['DENS_LAST_CONVERSATION'], "a conversation of a den that left goes");
    assert.deepEqual(conversation('/den/left/collections'), ['DENS_LAST_CONVERSATION']);
    for (const d of listed) assert.deepEqual(conversation(`/den/${d.den_id}/40`), [], `one of a den ${d.state} stays`);
    for (const other of ['', null, 'nowhere', '/den/left', '/den/left/40/', '/den/left/events']) {
        assert.deepEqual(conversation(other), [], `${JSON.stringify(other)} names no den's conversation`);
    }
});

// storage is a browser's storage holding entries, as [key, value].
function storage(entries) {
    const held = new Map(entries);
    return {
        held,
        get length() {
            return held.size;
        },
        key: (i) => [...held.keys()][i] ?? null,
        getItem: (k) => held.get(k) ?? null,
        setItem: (k, v) => held.set(k, String(v)),
        removeItem: (k) => held.delete(k),
    };
}

test('a list that says nothing of which dens this device is in sweeps nothing', () => {
    const keys = ['DENS_LAST_TEXT:a', 'DENS_FOLDED:a', 'DENS_LAST_DM:a', 'DENS_LIST_TAB:a', 'DENS_LAST_CONVERSATION'];
    for (const dens of [[], undefined, null, {}, 'a', [{}], [status('a'), { name: 'no ID' }], [status('a'), { den_id: '' }], [status('a'), null]]) {
        assert.deepEqual(staleKeys(keys, dens, '/den/z/40'), [], `${JSON.stringify(dens)}`);
    }
    const s = storage(keys.map((k) => [k, '1']));
    assert.equal(sweepKeys(s, { dens: [] }), false, 'the service, starting, answers no den');
    assert.equal(sweepKeys(s, null), false);
    assert.equal(s.held.size, keys.length);
    assert.equal(sweepKeys(s, list(1, status('b'))), true);
    assert.deepEqual([...s.held.keys()], ['DENS_LAST_CONVERSATION'], 'each named first, then removed: the conversation names no den');

    const throws = {
        get length() {
            throw new Error('denied');
        },
    };
    assert.equal(sweepKeys(throws, list(1, status('b'))), true, 'storage that throws keeps what it holds, and the page goes on');
    const stuck = storage(keys.map((k) => [k, '1']));
    stuck.removeItem = () => {
        throw new Error('denied');
    };
    assert.doesNotThrow(() => sweepKeys(stuck, list(1, status('b'))));
    assert.equal(stuck.held.size, keys.length);
});

test("a sweep that leaves nothing of Dens's keeps the last place as the DMs place, so the next page still reads the browser as one that opened Dens", () => {
    const listed = list(1, status('a'));
    const only117 = storage([['DENS_LIST_TAB:a', 'dms'], ['DENS_LAST_CHANNEL:a', '40'], ['DENS_LAST_DM:a', '40']]);
    sweepKeys(only117, listed);
    assert.deepEqual([...only117.held], [['DENS_LAST_PLACE', '/']], "v1.17's keys alone");
    assert.equal(newToDens(only117), false);
    const onlyLeft = storage([['DENS_LAST_TEXT:left', '10'], ['DENS_FOLDED:left', '[]']]);
    sweepKeys(onlyLeft, listed);
    assert.deepEqual([...onlyLeft.held], [['DENS_LAST_PLACE', '/']], "a left den's keys alone");
    assert.equal(newToDens(onlyLeft), false);

    const more = storage([['DENS_LAST_DM:a', '40'], ['DENS_LAST_TEXT:left', '10'], ['DENS_THEME', 'dark']]);
    sweepKeys(more, listed);
    assert.deepEqual([...more.held], [['DENS_THEME', 'dark']], 'any other key of Dens\'s left, nothing is written');
    for (const entries of [[], [['DENS_LAST_TEXT:a', '11']], [['other', '1']]]) {
        const none = storage(entries);
        sweepKeys(none, listed);
        assert.deepEqual([...none.held], entries, `a sweep that removes nothing writes nothing: ${JSON.stringify(entries)}`);
    }
});

test("the mark goes in before anything is removed: storage that refuses it keeps every key, and a key not of Dens's beside the stale ones doesn't stop it", () => {
    const listed = list(1, status('a'));
    const refusing = storage([['DENS_LAST_DM:a', '40'], ['DENS_LAST_TEXT:left', '10']]);
    refusing.setItem = () => {
        throw new Error('full');
    };
    assert.equal(sweepKeys(refusing, listed), true, 'the list said enough: the next page load tries again');
    assert.deepEqual([...refusing.held], [['DENS_LAST_DM:a', '40'], ['DENS_LAST_TEXT:left', '10']], 'every key in place');
    const beside = storage([['DENS_LAST_DM:a', '40'], ['OTHER', '1'], ['DENS_FOLDED:left', '[]']]);
    sweepKeys(beside, listed);
    assert.deepEqual([...beside.held], [['OTHER', '1'], ['DENS_LAST_PLACE', '/']]);
    assert.equal(newToDens(beside), false);
});

test('the den last shown goes with its den, and stays while the list holds it', () => {
    const dens = [{ den_id: 'a' }];
    assert.deepEqual(staleKeys(['DENS_LAST_DEN'], dens, null, 'a'), []);
    assert.deepEqual(staleKeys(['DENS_LAST_DEN'], dens, null, 'left'), ['DENS_LAST_DEN']);
    assert.deepEqual(staleKeys(['DENS_LAST_DEN'], [], null, 'left'), [], 'a list that says nothing');
});

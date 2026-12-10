// The last conversation, in a window wider than the phone layout: what
// the DMs place last showed, a DM, the notes or a den's own collections,
// which the browser keeps as DENS_LAST_CONVERSATION. It's written as the
// member opens one, by the rule the last place keeps, and goes as they
// close it, or as what it names goes. A page opened at / shows the DMs
// list with none open, as before, and keeps it; Direct messages goes
// straight to it, so Back from it shows the DMs list and nothing sends the
// page back, and stays put where it shows already.

import { answers, asked, browser, click, has, hear, kept, later, list, settle, status, until, view } from './page.js';
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { h, render as mount } from 'preact';

const KEY = 'DENS_LAST_CONVERSATION';
kept.set('DENS_LAST_PLACE', '/');
kept.set(KEY, '/den/b/40');
// Every write of the two keys, as [key, value], a removal's value null.
const writes = [];
const { setItem, removeItem } = localStorage;
Object.assign(localStorage, {
    setItem: (k, v) => {
        if (k === KEY || k === 'DENS_LAST_PLACE') writes.push([k, v]);
        setItem(k, v);
    },
    removeItem: (k) => {
        if (k === KEY) writes.push([k, null]);
        removeItem(k);
    },
});
// The steps the page takes through the history, back or forward.
let traversals = 0;
const { go } = globalThis.window.history;
globalThis.window.history.go = (delta) => {
    traversals++;
    go(delta);
};
browser.open('/');
const { App } = await import('../src/app.jsx');
const { dens } = await import('../src/chat/denstore.js');
const { nav } = await import('../src/core/nav.js');
const { GONE, REOPENS, conversationOf, reopening } = await import('../src/core/lastplace.js');

const root = document.createElement('div');
after(() => {
    mount(null, root);
    dens().stop();
});
const pane = (name) => root.find(has('data-pane', name));
const slot = () => root.find(has('data-rail-dms'));
const tile = (id) => root.find(has('data-rail-den', id));
const conversations = () => writes.filter(([k]) => k === KEY);
const closeOf = (item, who) => root.find(has('data-dms-item', item)).find(has('aria-label', `Close the DM with ${who}`));

// Den a keeps notes and collections; den c's state never comes.
const viewA = view('a', {
    has_notes: true, has_collections: true,
    channels: [
        { id: '10', kind: 'text', name: 'general-a', position: 0 }, { id: '11', kind: 'text', name: 'random-a', position: 1 },
        { id: '40', kind: 'dm', members: ['1', '2'] }, { id: '70', kind: 'notes', members: ['1'] },
    ],
    read_states: [
        { channel_id: '10', mention_count: 0 }, { channel_id: '11', mention_count: 0 },
        { channel_id: '40', mention_count: 0, last_message_id: '5', message_id: '5' }, { channel_id: '70', mention_count: 0 },
    ],
});
Object.assign(answers, {
    'GET /api/status': { passwordSet: true, locked: false },
    'GET /api/dens': list(1, status('a'), status('b'), status('c')),
    'GET /api/dens/a/state': viewA,
    'GET /api/dens/b/state': view('b'),
    'GET /api/dens/c/state': later().answer,
    'GET /api/dens/a/channels/10/messages': { messages: [] },
    'GET /api/dens/a/channels/11/messages': { messages: [] },
    'GET /api/dens/a/channels/40/messages': { messages: [] },
    'GET /api/dens/a/channels/70/messages': { messages: [] },
    'GET /api/dens/b/channels/10/messages': { messages: [] },
    'GET /api/dens/b/channels/40/messages': { messages: [] },
    'POST /api/dens/a/dms/40/close': {},
});

test('a conversation is kept in one form, and what it opens is the dens list\'s and its den\'s state\'s to say', () => {
    assert.deepEqual(conversationOf('/den/a/40'), { denID: 'a', channelID: '40' });
    assert.deepEqual(conversationOf('/den/a/collections'), { denID: 'a', channelID: 'collections' });
    for (const other of ['', null, '/', '/den/a', '/den/a/', '/den/a/40/', '/den/a/events', '/den/a/dms', '/den/a/channels/11/collections', ' /den/a/40', '/den/a/40?x', 'den/a/40']) {
        assert.equal(conversationOf(other), null, `${JSON.stringify(other)} isn't a conversation's address`);
    }
    const joined = [status('a'), status('b', { state: 'offline' }), status('out', { state: 'revoked' }), status('gone', { state: 'removed' })];
    const views = { a: viewA, b: view('b', { state: 'offline' }), out: view('out'), gone: view('gone') };
    const of = (kept, more = {}) => reopening(kept, joined, (id) => (id in more ? more[id] : views[id] || null));
    assert.equal(of('/den/a/40'), REOPENS);
    assert.equal(of('/den/a/70'), REOPENS, 'the notes');
    assert.equal(of('/den/a/collections'), REOPENS);
    assert.equal(of('/den/b/40'), REOPENS, 'a den offline, from what this device kept');
    assert.equal(of('/den/a/10'), GONE, 'a text channel is no conversation');
    assert.equal(of('/den/a/99'), GONE, 'no such channel');
    assert.equal(of('/den/b/collections'), GONE, 'a den that keeps no collections');
    assert.equal(of('/den/out/40'), GONE, 'a den that signed this device out');
    assert.equal(of('/den/gone/40'), GONE, 'a den that removed the member');
    assert.equal(of('/den/z/40'), GONE, 'a den that left the list');
    assert.equal(of('nowhere'), GONE);
    assert.equal(of('/den/a/40', { a: null }), '', "its den's state not in");
    assert.equal(of('/den/b/40', { b: view('b', { state: 'offline', channels: [] }) }), '', 'a den not connected that kept nothing to say');
});

test('a kept DM closed since, as on another device, opens nothing; one not closed reopens', () => {
    const closed = (more) => ({ ...viewA, read_states: viewA.read_states.map((r) => (r.channel_id === '40' ? { ...r, closed: true, ...more } : r)) });
    assert.equal(reopening('/den/a/40', [status('a')], () => closed()), GONE, 'a DM closed since');
    assert.equal(reopening('/den/a/40', [status('a')], () => closed({ closed: false })), REOPENS, 'one not closed');
});

test("a den's state that holds no channel says nothing, connected or not, as one just connected holds until it loads again", () => {
    assert.equal(reopening('/den/a/40', [status('a')], () => view('a', { state: 'offline', channels: [], read_states: [] })), '');
    assert.equal(reopening('/den/a/40', [status('a')], () => view('a', { channels: [], read_states: [] })), '');
});

// Two costs taken as they are; changing either is a choice.
test("a conversation of two dens whose kept thread alone is closed opens nothing, though its other thread is open", () => {
    const linked = [status('a'), status('b')];
    const closedA = { ...viewA, read_states: viewA.read_states.map((r) => (r.channel_id === '40' ? { ...r, closed: true } : r)) };
    const views = { a: closedA, b: view('b') };
    assert.equal(reopening('/den/a/40', linked, (id) => views[id]), GONE, 'Direct messages goes to /, and forgets it');
    assert.equal(reopening('/den/b/40', linked, (id) => views[id]), REOPENS, 'where the other thread was kept, it opens');
});

test("a den's collections kept where the den shows no channel never reopen", () => {
    for (const state of ['connected', 'offline']) {
        assert.equal(reopening('/den/a/collections', [status('a')], () => view('a', { state, has_collections: true, channels: [], read_states: [] })), '', state);
    }
});

test('a page opened at / where the DMs place was the last shows the DMs list with none open, keeps the conversation, and Direct messages then opens it', async () => {
    mount(h(App, { instance: 'test', version: 'v0' }), root);
    await until(() => root.find(has('data-frame')) && root.find(has('data-dms-row', 'b:40')), 'the DMs list');
    await settle(150);
    assert.equal(browser.path(), '/');
    assert.deepEqual(browser.paths(), ['/']);
    assert.ok(root.find(has('data-no-dm')), 'none open');
    assert.deepEqual(writes, [], 'nothing kept by starting');
    assert.equal(kept.get(KEY), '/den/b/40');
    click(slot());
    await until(() => browser.path() === '/den/b/40' && /Bo of b/.test(pane('chan').textContent), 'the conversation');
    assert.deepEqual(browser.paths(), ['/', '/den/b/40'], 'the DMs list beneath it');
    assert.deepEqual(nav().trail.map((s) => s.k), ['home', 'chan']);
    assert.equal(slot().attributes['aria-current'], 'page');
    await until(() => writes.length === 2, 'the move kept');
    assert.deepEqual(writes, [['DENS_LAST_PLACE', '/'], [KEY, '/den/b/40']], 'a move of the member\'s, kept as one opening it is');
});

test('Back from it shows the DMs list, and stays; the conversation stays kept', async () => {
    const count = writes.length;
    browser.back();
    await until(() => browser.path() === '/' && root.find(has('data-no-dm')), 'the DMs place');
    await settle(150);
    assert.equal(browser.path(), '/');
    assert.deepEqual(writes.slice(count), [['DENS_LAST_PLACE', '/']], 'a move to / is the DMs place, and no conversation');
    assert.equal(kept.get(KEY), '/den/b/40');
});

test('Direct messages goes straight to the conversation kept, from a den left by its tile, and Back from it shows the list', async () => {
    click(tile('a'));
    await until(() => browser.path() === '/den/a' && /general-a/.test(pane('chan').textContent), 'a den');
    assert.equal(kept.get(KEY), '/den/b/40', "a den's tile leaves it");
    const steps = traversals;
    click(slot());
    await until(() => browser.path() === '/den/b/40' && /Bo of b/.test(pane('chan').textContent), 'the conversation');
    assert.equal(traversals, steps, 'never by way of /');
    assert.deepEqual(browser.paths(), ['/', '/den/b/40'], "in the den's place");
    browser.back();
    await until(() => browser.path() === '/' && root.find(has('data-no-dm')), 'the DMs place');
    await settle(150);
    assert.equal(browser.path(), '/', 'and nothing sends it back');
});

test('opening a DM, the notes or a den\'s collections keeps it, as the member opens it and not as the page hears or draws', async () => {
    click(pane('list').find(has('data-dms-row', 'a:40')));
    await until(() => kept.get(KEY) === '/den/a/40', 'a DM kept');
    click(root.find(has('data-notes-row')).find((n) => n.localName === 'button'));
    await until(() => kept.get(KEY) === '/den/a/70', 'the notes kept');
    click(root.find(has('data-collections-row')).find((n) => n.localName === 'button'));
    await until(() => kept.get(KEY) === '/den/a/collections', 'the collections kept');
    await until(() => browser.path() === '/den/a/collections', 'the collections shown');
    const count = conversations().length;
    hear({ t: 'dens', d: list(2, status('a', { unread: 1 }), status('b'), status('c')) });
    hear({ t: 'den', d: { den: 'a', events: [{ t: 'presence', d: { online: ['2'] } }], reads: [{ channel_id: '40', mention_count: 1, last_message_id: '9' }] } });
    await settle(150);
    assert.equal(conversations().length, count, 'an event and a draw keep nothing');
    click(tile('b'));
    await until(() => browser.path() === '/den/b', 'another den');
    click(slot());
    await until(() => browser.path() === '/den/a/collections', 'the collections reopened');
});

test("the ✕ on the conversation open forgets it, and Direct messages opens none", async () => {
    click(pane('list').find(has('data-dms-row', 'a:40')));
    await until(() => browser.path() === '/den/a/40' && kept.get(KEY) === '/den/a/40', 'the DM');
    click(closeOf('a:40', 'Bo of a'));
    await until(() => browser.path() === '/' && root.find(has('data-no-dm')), 'the DMs place, nothing open');
    assert.equal(kept.has(KEY), false);
    click(tile('b'));
    await until(() => browser.path() === '/den/b', 'a den');
    click(slot());
    await until(() => browser.path() === '/' && root.find(has('data-no-dm')), 'the DMs place, still nothing open');
});

test("the ✕ on the kept conversation's row forgets it while it isn't open, and leaves another kept since", async () => {
    click(pane('list').find(has('data-dms-row', 'a:40')));
    await until(() => kept.get(KEY) === '/den/a/40', 'the DM kept');
    browser.back();
    await until(() => browser.path() === '/', 'the DMs place');
    click(closeOf('a:40', 'Bo of a'));
    await until(() => !kept.has(KEY), 'forgotten');
    assert.equal(browser.path(), '/');

    kept.set(KEY, '/den/b/40');
    click(closeOf('a:40', 'Bo of a'));
    await until(() => asked.filter((k) => k === 'POST /api/dens/a/dms/40/close').length === 3, 'closed again');
    await settle(20);
    assert.equal(kept.get(KEY), '/den/b/40', "another's stays");
});

test('a kept conversation that opens nothing now sends Direct messages to /, and goes; one whose den has yet to say stays', async () => {
    for (const gone of ['/den/a/99', '/den/a/10', '/den/z/40', 'nowhere']) {
        click(tile('b'));
        await until(() => browser.path() === '/den/b', 'a den');
        kept.set(KEY, gone);
        click(slot());
        await until(() => browser.path() === '/' && root.find(has('data-no-dm')), `the DMs place for ${gone}`);
        assert.equal(kept.has(KEY), false, `${gone} forgotten`);
    }
    click(tile('b'));
    await until(() => browser.path() === '/den/b', 'a den');
    kept.set(KEY, '/den/c/40');
    click(slot());
    await until(() => browser.path() === '/' && root.find(has('data-no-dm')), 'the DMs place');
    assert.equal(kept.get(KEY), '/den/c/40', "den c's state isn't in to say");
});

test('a kept DM closed since, as on another device, sends Direct messages to /, and goes; one not closed reopens', async () => {
    const reads = (closed) => hear({ t: 'den', d: { den: 'a', events: [], reads: [{ channel_id: '40', mention_count: 0, last_message_id: '5', message_id: '5', closed }] } });
    reads(true);
    click(tile('b'));
    await until(() => browser.path() === '/den/b', 'a den');
    kept.set(KEY, '/den/a/40');
    click(slot());
    await until(() => browser.path() === '/' && root.find(has('data-no-dm')), 'the DMs place, the closed DM not reopened');
    assert.equal(kept.has(KEY), false, 'the closed DM forgotten');
    reads(false);
    click(tile('b'));
    await until(() => browser.path() === '/den/b', 'a den');
    kept.set(KEY, '/den/a/40');
    click(slot());
    await until(() => browser.path() === '/den/a/40' && /Bo of a/.test(pane('chan').textContent), 'the DM, not closed, reopened');
    assert.equal(kept.get(KEY), '/den/a/40');
});

test('Direct messages stays put on the conversation it would open, closed or not', async () => {
    const reads = (closed) => hear({ t: 'den', d: { den: 'a', events: [], reads: [{ channel_id: '40', mention_count: 0, last_message_id: '5', message_id: '5', closed }] } });
    click(pane('list').find(has('data-dms-row', 'a:40')));
    await until(() => browser.path() === '/den/a/40' && /Bo of a/.test(pane('chan').textContent) && kept.get(KEY) === '/den/a/40', 'the DM, kept');
    const shown = pane('chan').find(has('data-message-pane'));
    for (const closed of [true, false]) {
        reads(closed);
        await settle(20);
        const steps = traversals;
        const paths = browser.paths();
        click(slot());
        await settle(150);
        assert.equal(browser.path(), '/den/a/40', `the address as it was, ${closed ? 'closed' : 'open'}`);
        assert.deepEqual(browser.paths(), paths);
        assert.equal(traversals, steps);
        assert.ok(pane('chan').find(has('data-message-pane')) === shown && /Bo of a/.test(pane('chan').textContent), 'the same pane');
        assert.equal(kept.get(KEY), '/den/a/40', 'still kept');
    }
});

test('a conversation goes as its den signs this device out, removes the member or leaves the list', async () => {
    kept.set(KEY, '/den/b/40');
    hear({ t: 'dens', d: list(3, status('a'), status('b', { state: 'revoked' }), status('c')) });
    await until(() => !kept.has(KEY), 'signed out');
    kept.set(KEY, '/den/a/40');
    hear({ t: 'dens', d: list(4, status('a', { state: 'removed' }), status('b', { state: 'revoked' }), status('c')) });
    await until(() => !kept.has(KEY), 'removed');
    kept.set(KEY, '/den/c/40');
    hear({ t: 'dens', d: list(5, status('a', { state: 'removed' }), status('b', { state: 'revoked' })) });
    await until(() => !kept.has(KEY), 'left the list');
});

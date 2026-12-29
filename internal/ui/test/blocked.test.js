// What blocking a member hides: their messages in a channel, a line a run,
// with Show, the New line and what the bars count among them; their DM in
// every list, and out of a conversation of several dens; and what the
// dialog and a call's menu offer.

import { click, findAll, has, hear, settle, until } from './page.js';
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { asked, channel, dens, fresh, loaded, root, row, scroller, serveDen, shown, view } from './listpane.js';
import { h, render } from 'preact';
import { hiddenRuns } from '../src/chat/blocked.js';
import { openAt, forgetPlaces } from './listpane.js';
import { conversationAt, conversationsOf } from '../src/chat/threads.js';
import { dmRows, stepInDMs } from '../src/chat/dmsplace.js';
import { forwardList, shareList, switcherList } from '../src/core/switcher.js';
import { WINDOW, withNewer, withOlder } from '../src/core/paging.js';

const { dmsElsewhere } = await import('../src/chat/conversation.jsx');
const { waits } = await import('../src/chat/chat.jsx');
const { BlockMember, ProfileCard } = await import('../src/people.jsx');

afterEach(fresh);

const T0 = Date.UTC(2026, 0, 1, 12);
const MIN = 60 * 1000;
const cy = { id: '3', username: 'cy', display_name: 'Cy' };
const people = () => new Map([{ id: '1', username: 'me', display_name: 'Me' }, { id: '2', username: 'bo', display_name: 'Bo' }, cy].map((m) => [m.id, m]));
// said is messages 1001 on, a minute apart, by each author in turn.
const said = (authors, more = {}) => authors.map((a, i) => row(1001 + i, T0 + i * MIN, { author_id: a, ...more[1001 + i] }));
const lines = () => findAll(root, has('data-hidden-run'));
const words = () => lines().map((n) => n.textContent);
const runsOf = (...args) => [...hiddenRuns(...args)].map(([id, run]) => `${id}:${run.length}`);

test('a run of blocked messages ends at another member, a new day and the New line, and one opened stays open', () => {
    const ms = said(['2', '2', '1', '2', '3', '2']);
    assert.deepEqual(runsOf(ms, []), []);
    assert.deepEqual(runsOf(ms, undefined), []);
    assert.deepEqual(runsOf(ms, ['2']), ['1001:2', '1004:1', '1006:1']);
    assert.deepEqual(runsOf(ms, ['2', '3']), ['1001:2', '1004:3'], "two blocked members' messages are one run");
    assert.deepEqual(runsOf(ms, ['2'], new Set(['1002'])), ['1004:1', '1006:1']);
    assert.deepEqual(runsOf(ms, ['2'], new Set(), '1001'), ['1001:1', '1002:1', '1004:1', '1006:1'], 'the New line lies in a run');
    ms[1] = { ...ms[1], created_at: T0 + 24 * 60 * MIN };
    assert.deepEqual(runsOf(ms.slice(0, 2), ['2']), ['1001:1', '1002:1']);
});

test("a long run of hidden messages is never cut for a page at one end, which would load the other for good", () => {
    const hides = (m) => m.author_id === '2';
    const ms = (from, n, who) => Array.from({ length: n }, (_, i) => row(from + i, T0 + i, { author_id: who }));
    const run = { messages: ms(5000, WINDOW, '2'), hasOlder: true, hasNewer: false, loaded: true };
    const older = withOlder(run, { messages: ms(4950, 50, '2'), has_older: true }, null, hides);
    assert.deepEqual([older.messages.length, older.hasNewer], [WINDOW + 50, false]);
    const newer = withNewer({ ...run, hasNewer: true, hasOlder: false }, { messages: ms(5000 + WINDOW, 50, '2'), has_newer: false }, null, hides);
    assert.deepEqual([newer.messages.length, newer.hasOlder], [WINDOW + 50, false]);
    assert.equal(withOlder(run, { messages: ms(4950, 50, '2'), has_older: true }, null).messages.length, WINDOW, 'shown, they are cut as any');
});

test("a channel shows a blocked member's messages as a line a run, Show brings one back, and a reply to one quotes nothing of it", async () => {
    serveDen('a', said(['3', '2', '2', '3', '2'], { 1004: { reply_to: '1002', reply: { author_id: '2', text: 'secret' } } }));
    channel({ members: people(), blocked: ['2'] });
    await loaded(2);
    assert.deepEqual(shown(), ['1001', '1004']);
    assert.deepEqual(words(), ['2 hidden messagesShow', '1 hidden messageShow']);
    const quote = () => root.find(has('data-quote'));
    assert.equal(quote().textContent, 'Hidden message');
    assert.doesNotMatch(root.textContent, /secret|message 1002/);
    click(lines()[0].find((n) => n.localName === 'button'));
    await until(() => shown().length === 4, 'the run');
    assert.deepEqual(words(), ['1 hidden messageShow'], 'the other run stays hidden');
    assert.match(quote().textContent, /Bo/, 'the quote of a message shown shows');
    // Unblocked, everything is there; blocked again, what was opened hides.
    channel({ members: people(), blocked: [] });
    await until(() => shown().length === 5, 'unblocked');
    channel({ members: people(), blocked: ['2'] });
    await until(() => shown().length === 4 || shown().length === 2, 'blocked again');
});

test("a run shown under one still hidden says whose it is", async () => {
    serveDen('a', said(['3', '2', '2', '3']));
    channel({ members: people(), blocked: ['2'], readPosition: '1002', lastMessage: '1004' });
    await until(() => lines().length === 2, 'a run each side of the New line');
    click(lines()[1].find((n) => n.localName === 'button'));
    await until(() => shown().includes('1003'), 'the run after the line');
    assert.deepEqual(words(), ['1 hidden messageShow']);
    assert.match(root.find(has('data-id', '1003')).textContent, /Bo/);
});

test("nothing waits in a den for a blocked member's DM", () => {
    const only = (blocked) => ({ ...state('a', blocked), read_states: [read('40', 5000)] });
    assert.equal(waits(only([])), true);
    assert.equal(waits(only(['2'])), false);
    assert.equal(waits(state('a', ['2'])), true, "another's DM does");
});

test('a jump to a hidden message opens its run and goes there', async () => {
    serveDen('a', said(['3', '2', '2', '3'], { 1004: { reply_to: '1002', reply: { author_id: '2', text: 'x' } } }));
    channel({ members: people(), blocked: ['2'] });
    await loaded(2);
    click(root.find(has('data-quote')));
    await until(() => shown().length === 4, 'the run it is in');
    assert.match(root.find(has('data-id', '1002')).attributes.class, /bg-warning/);
});

test('what a blocked member sends moves no count of new messages, and gets no New line of its own', async () => {
    const den = serveDen('a', said(['3', '3', '3', '3', '3', '3']));
    view.on = true;
    channel({ members: people(), blocked: ['2'] });
    await loaded(6);
    scroller().scrollTop = 0;
    await settle(20);
    const send = (id, who) => {
        const m = row(id, T0 + id * MIN, { author_id: who });
        den.add(m);
        hear({ t: 'den', d: { den: 'a', events: [{ t: 'message.created', d: m }] } });
    };
    send(1007, '2');
    await settle(20);
    assert.doesNotMatch(root.textContent, /1 new message/);
    send(1008, '3');
    await settle(20);
    assert.match(root.textContent, /1 new message/);
    await fresh();
    forgetPlaces();
    serveDen('a', said(['3', '2', '2']));
    channel({ members: people(), blocked: ['2'], readPosition: '1001', lastMessage: '1003' });
    await loaded(1);
    assert.equal(findAll(root, has('data-new-line')).length, 0);
});

// Two dens with a DM each with Bo, linked, and one with Cy.
const status = (id) => ({ den_id: id, name: `Den ${id}`, state: 'connected', url: `https://${id}.example`, dm_unread: 0 });
const read = (id, at, more = {}) => ({ channel_id: id, last_message_id: '9', message_id: '1', mention_count: 2, last_message_at: at, ...more });
const state = (id, blocked) => ({
    ...status(id), seal: true, me: { id: '1' }, members: [...people().values()], blocked, groups: [],
    channels: [{ id: '40', kind: 'dm', members: ['1', '2'] }, { id: '41', kind: 'dm', members: ['1', '3'] }], read_states: [read('40', 5000), read('41', 1000)],
});
const list = [status('a'), status('b')];
const BO = [[{ den_id: 'a', member_id: '2' }, { den_id: 'b', member_id: '2' }]];
const views = (a, b) => new Map([['a', state('a', a)], ['b', state('b', b)]]);
const states = (a, b) => new Map([...views(a, b)].map(([id, v]) => [id, { view: v, loaded: true, error: '' }]));

test("a blocked member's DM is in no list, and its address alone still finds it", () => {
    const at = states(['2'], ['2']);
    const rows = dmRows(list, at, { den: 'a', id: '40' }, BO, 6000).rows;
    assert.deepEqual(rows.map((r) => r.thread.key).sort(), ['a:41', 'b:41'], 'not even open');
    const v = views(['2'], ['2']);
    for (const found of [switcherList(list, v, 'a', '', BO, 6000), switcherList(list, v, 'a', 'bo', BO, 6000), forwardList(list, v, 'a', 'bo', BO, 6000), shareList(list, v, 'a', 'bo', BO, 6000)]) {
        assert.equal(found.filter((e) => e.kind === 'dm' && e.name === 'Bo').length, 0);
    }
    const conv = conversationAt(conversationsOf(list, BO, at), 'a', '40');
    assert.deepEqual([conv.blocked, conv.threads.map((t) => t.key)], [true, ['a:40']]);
    const next = stepInDMs(list, at, { den: 'a', id: '41' }, 1, BO, 6000);
    assert.notEqual(next?.id, '40', 'nor stepped to');
});

test("blocked in one den alone, a linked person's conversation goes on through the other", () => {
    const at = states(['2'], []);
    const row = dmRows(list, at, null, BO, 6000).rows.find((r) => r.channel.id === '40');
    assert.deepEqual([row.threads.map((t) => t.key), row.thread.key, row.mentions], [['b:40'], 'b:40', 2]);
    assert.equal(forwardList(list, views(['2'], []), 'a', 'bo', BO, 6000).find((e) => e.kind === 'dm').den, 'b');
});

test("a blocked member's DM on screen takes nothing off what waits elsewhere", () => {
    // The service counted Cy's alone.
    const each = [{ ...status('a'), dm_mentions: 2, dm_unread: 1 }];
    const threads = (blocked) => conversationsOf(each, [], new Map([['a', { view: state('a', blocked), loaded: true }]])).dms.filter((c) => c.threads[0].channel.id === '40')[0].threads;
    assert.equal(dmsElsewhere(each, threads(['2'])).unread, true);
    assert.equal(dmsElsewhere(each, threads([])).unread, false);
});

test('Block asks once, by username, and puts the block; a blocked member\'s card has Unblock in place of Message', async () => {
    const bo = people().get('2');
    let closed = 0;
    render(h(BlockMember, { denID: 'a', member: bo, linked: [{ den_id: 'b' }], onClose: () => closed++ }), root);
    const dialog = root.find(has('data-block-dialog'));
    assert.match(dialog.textContent, /Block @bo\?/);
    assert.match(dialog.textContent, /They aren't told, and can still read what you post in channels/);
    assert.ok(root.find(has('data-block-linked')));
    assert.equal(asked.filter((a) => a.key.startsWith('PUT')).length, 0, 'nothing before Block');
    click(findAll(root, (n) => n.localName === 'button' && n.textContent === 'Block')[0]);
    await until(() => closed === 1, 'the dialog');
    assert.deepEqual(asked.filter((a) => a.key.startsWith('PUT')).map((a) => [a.path, a.body]), [['/api/dens/a/members/2/blocked', { on: true }]]);
    const card = (blocked) => render(h(ProfileCard, { denID: 'a', member: bo, me: { id: '1' }, role: 'member', kept: null, blocked, onClose() {}, onMessage() {}, onBlock() {} }), root);
    const named = (text) => findAll(root, (n) => n.localName === 'button' && n.textContent === text);
    card(false);
    assert.deepEqual([named('Message').length, named('Unblock').length], [1, 0]);
    card(true);
    assert.deepEqual([named('Message').length, named('Unblock').length], [0, 1]);
    click(named('Unblock')[0]);
    await settle(20);
    assert.deepEqual(asked.filter((a) => a.key.startsWith('PUT')).at(-1).body, { on: false });
});

// One conversation across dens: which DMs are one person's, by the dens
// list's people, the accounts the member put together, and the members
// still in each den, and which thread is the newest.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AHEAD, conversationAt, conversationsOf, newestThread, saneAt, threadKey } from '../src/chat/threads.js';

const den = (id, state = 'connected') => ({ den_id: id, name: `Den ${id}`, state });
const dm = (id, other) => ({ id, kind: 'dm', members: ['1', other] });
const notes = (id) => ({ id, kind: 'notes', members: ['1'] });
const read = (id, at) => ({ channel_id: id, last_message_id: id, mention_count: 0, ...(at ? { last_message_at: at } : {}) });
const view = (d, channels, reads = [], more = {}) => ({
    ...d, me: { id: '1' }, members: [{ id: '1', display_name: 'Me' }, { id: '2', display_name: 'Bo' }, { id: '3', display_name: 'Cy' }],
    channels: [{ id: '10', kind: 'text', name: 'general' }, ...channels], read_states: reads, ...more,
});
const inStore = (v) => ({ view: v, error: '', loaded: true });
const store = (...views) => new Map(views.map((v) => [v.den_id, inStore(v)]));
const acct = (den_id, member_id) => ({ den_id, member_id });
const keys = (found) => found.dms.map((c) => c.threads.map((t) => t.key).join('+')).sort();

const a = den('a');
const b = den('b');
const c = den('c');
const viewA = view(a, [dm('40', '2'), dm('41', '3')], [read('40', 1000), read('41', 3000)]);
const viewB = view(b, [dm('40', '2'), dm('51', '3')], [read('40', 2000), read('51', 4000)]);
// Bo is member 2 in a and in b, as the member linked them.
const BO = [acct('a', '2'), acct('b', '2')];

test("one person's DMs in two dens are one conversation, and everyone else's are their own", () => {
    const found = conversationsOf([b, a], [BO], store(viewA, viewB));
    assert.deepEqual(keys(found), ['a:40+b:40', 'a:41', 'b:51'], 'the threads go by their dens, whatever the list\'s order, and one ID in two dens is two threads');
    const bo = conversationAt(found, 'b', '40');
    assert.equal(bo.kind, 'dm');
    assert.equal(bo.key, 'dm:a:40+b:40');
    assert.equal(bo, conversationAt(found, 'a', '40'), "either thread's address opens the one conversation");
    assert.deepEqual(bo.threads.map((t) => [t.denID, t.den.name, t.channel.id, t.partner.display_name, t.read.last_message_at, t.order]),
        [['a', 'Den a', '40', 'Bo', 1000, 1], ['b', 'Den b', '40', 'Bo', 2000, 0]]);
    assert.equal(conversationAt(found, 'a', '41').threads.length, 1);
    assert.equal(conversationAt(found, 'a', '10'), null, 'a text channel is no conversation');
    assert.equal(conversationAt(found, 'c', '40'), null);
});

test('with nobody linked, every DM is its own conversation', () => {
    for (const people of [[], undefined, null, 'x', [null, 'x', [null, {}, { den_id: 'a' }, { den_id: 1, member_id: 2 }]]]) {
        assert.deepEqual(keys(conversationsOf([a, b], people, store(viewA, viewB))), ['a:40', 'a:41', 'b:40', 'b:51'], JSON.stringify(people));
    }
});

test('a conversation merges only where a DM exists in each den', () => {
    const noDM = view(b, [dm('51', '3')], [read('51', 4000)]);
    const found = conversationsOf([a, b], [BO], store(viewA, noDM));
    assert.deepEqual(keys(found), ['a:40', 'a:41', 'b:51'], 'linked in b too, with no DM there: one thread');
    // Three dens, a DM in two of them.
    const viewC = view(c, [dm('60', '2')], [read('60', 500)]);
    const three = conversationsOf([a, b, c], [[...BO, acct('c', '2')]], store(viewA, noDM, viewC));
    assert.deepEqual(keys(three), ['a:40+c:60', 'a:41', 'b:51']);
});

test('a conversation comes apart, and comes together, as people says', () => {
    const states = store(viewA, viewB);
    assert.deepEqual(keys(conversationsOf([a, b], [BO], states)), ['a:40+b:40', 'a:41', 'b:51']);
    assert.deepEqual(keys(conversationsOf([a, b], [], states)), ['a:40', 'a:41', 'b:40', 'b:51'], 'the same store, the link gone');
    const cy = [acct('a', '3'), acct('b', '3')];
    assert.deepEqual(keys(conversationsOf([a, b], [BO, cy], states)), ['a:40+b:40', 'a:41+b:51']);
});

test("a den whose state isn't in adds nothing, and its thread joins as it lands", () => {
    const first = conversationsOf([a, b], [BO], new Map([['a', inStore(viewA)], ['b', { view: null, error: '', loaded: false }]]));
    assert.deepEqual(keys(first), ['a:40', 'a:41']);
    const failed = conversationsOf([a, b], [BO], new Map([['a', inStore(viewA)], ['b', { view: null, error: 'No answer.', loaded: true }]]));
    assert.deepEqual(keys(failed), ['a:40', 'a:41']);
    assert.deepEqual(keys(conversationsOf([a, b], [BO], store(viewA, viewB))), ['a:40+b:40', 'a:41', 'b:51']);
    assert.deepEqual(keys(conversationsOf([a, b], [BO], new Map())), []);
});

test('a den that let this device go is in no conversation, and an offline one stays in', () => {
    for (const state of ['revoked', 'removed']) {
        const gone = { ...b, state };
        assert.deepEqual(keys(conversationsOf([a, gone], [BO], store(viewA, { ...viewB, state }))), ['a:40', 'a:41'], state);
    }
    const away = { ...b, state: 'offline' };
    const found = conversationsOf([a, away], [BO], store(viewA, { ...viewB, state: 'offline' }));
    assert.deepEqual(keys(found), ['a:40+b:40', 'a:41', 'b:51']);
    assert.equal(conversationAt(found, 'b', '40').threads[1].den.state, 'offline');
});

test("a thread whose other member left its den merges with nothing, and the rest of the person's stay one", () => {
    const gone = (v, id) => ({ ...v, members: v.members.map((m) => (m.id === id ? { ...m, left_at: 5 } : m)) });
    assert.deepEqual(keys(conversationsOf([a, b], [BO], store(viewA, gone(viewB, '2')))), ['a:40', 'a:41', 'b:40', 'b:51'], 'Bo left b');
    assert.deepEqual(keys(conversationsOf([a, b], [BO], store(gone(viewA, '2'), viewB))), ['a:40', 'a:41', 'b:40', 'b:51'], 'or a');
    const viewC = view(c, [dm('60', '2')], [read('60', 500)]);
    const three = [[...BO, acct('c', '2')]];
    assert.deepEqual(keys(conversationsOf([a, b, c], three, store(viewA, gone(viewB, '2'), viewC))), ['a:40+c:60', 'a:41', 'b:40', 'b:51'],
        "Bo left the middle den, and a's and c's stay one");
    const left = conversationAt(conversationsOf([a, b], [BO], store(viewA, gone(viewB, '2'))), 'b', '40');
    assert.equal(left.threads[0].partner.left_at, 5, 'its partner still the record of who left');
    // A member the den's state holds nothing of is no one to merge.
    const unknown = { ...viewB, members: viewB.members.filter((m) => m.id !== '2') };
    assert.deepEqual(keys(conversationsOf([a, b], [BO], store(viewA, unknown))), ['a:40', 'a:41', 'b:40', 'b:51']);
});

test('a thread whose keys changed stays merged, the hold its own', () => {
    const held = { ...viewB, identities: { 2: { verified: true, held: true } } };
    const found = conversationsOf([a, b], [BO], store(viewA, held));
    assert.deepEqual(keys(found), ['a:40+b:40', 'a:41', 'b:51']);
    assert.deepEqual(conversationAt(found, 'a', '40').threads.map((t) => !!t.view.identities?.['2']?.held), [false, true]);
});

test('what the service would never write merges nothing', () => {
    const states = store(viewA, viewB);
    // Two accounts of one den in a person count for neither.
    const two = [[acct('a', '2'), acct('a', '3'), acct('b', '2')]];
    assert.deepEqual(keys(conversationsOf([a, b], two, states)), ['a:40', 'a:41', 'b:40', 'b:51']);
    // An account in two persons counts for neither.
    const twice = [[acct('a', '2'), acct('b', '2')], [acct('a', '2'), acct('b', '3')]];
    assert.deepEqual(keys(conversationsOf([a, b], twice, states)), ['a:40', 'a:41', 'b:40', 'b:51']);
    // A den's second DM with one member is its own conversation.
    const doubled = view(b, [dm('40', '2'), dm('52', '2')], [read('40', 2000), read('52', 100)]);
    assert.deepEqual(keys(conversationsOf([a, b], [BO], store(viewA, doubled))), ['a:40+b:40', 'a:41', 'b:52']);
    // The member's own accounts are never people's: one named there merges nothing of theirs.
    assert.deepEqual(keys(conversationsOf([a, b], [[acct('a', '1'), acct('b', '1')]], states)), ['a:40', 'a:41', 'b:40', 'b:51']);
});

test("every den's notes are one conversation, linked or not", () => {
    const withA = view(a, [dm('40', '2'), notes('70')], [read('40', 1000), read('70', 900)], { has_notes: true });
    const withB = view(b, [notes('70')], [read('70', 950)], { has_notes: true });
    const unmade = view(c, [], [], { has_notes: true });
    const none = conversationsOf([a, b], [], store(viewA, viewB));
    assert.equal(none.notes, null);
    assert.deepEqual(none.notesAt, []);
    const found = conversationsOf([c, b, a], [], store(withA, withB, unmade));
    assert.equal(found.notes.kind, 'notes');
    assert.deepEqual(found.notes.threads.map((t) => t.key), ['a:70', 'b:70'], "one ID in two dens is each den's own");
    assert.deepEqual(found.notes.threads.map((t) => t.partner), [null, null]);
    assert.deepEqual(found.notesAt.map((d) => d.den_id), ['c', 'b', 'a'], "where notes can be made, in the list's order");
    assert.equal(conversationAt(found, 'b', '70'), found.notes);
    assert.deepEqual(keys(found), ['a:40'], 'notes are no DM');
    const first = conversationsOf([c], [], store(unmade));
    assert.equal(first.notes, null, 'kept, and not made yet');
    assert.deepEqual(first.notesAt.map((d) => d.den_id), ['c']);
});

test("the newest thread goes by each den's time for its last message, and not by one too far ahead", () => {
    const now = 1_000_000;
    assert.equal(saneAt(now + AHEAD, now), now + AHEAD);
    assert.equal(saneAt(now + AHEAD + 1, now), 0);
    for (const bad of [0, -5, NaN, Infinity, undefined, null, '5']) assert.equal(saneAt(bad, now), 0, String(bad));
    const t = (key, at) => ({ key, read: at === undefined ? null : { last_message_at: at } });
    assert.equal(newestThread([t('a:40', 1000), t('b:40', 2000)], now).key, 'b:40');
    assert.equal(newestThread([t('a:40', 2000), t('b:40', 2000)], now).key, 'a:40', "a tie goes to the first, by the dens' order");
    assert.equal(newestThread([t('a:40', 1000), t('b:40', now + AHEAD + 1)], now).key, 'a:40', 'a den an hour ahead says nothing');
    assert.equal(newestThread([t('a:40'), t('b:40', 0)], now, 'b:40').key, 'b:40', 'with no time, the thread named');
    assert.equal(newestThread([t('a:40'), t('b:40')], now, 'c:1').key, 'a:40');
    assert.equal(newestThread([], now), null);
    assert.equal(threadKey('a', '40'), 'a:40');
});

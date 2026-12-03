// The DMs place's list across dens: what it shows of each den before and
// after that den's state is in.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { collectionsDen, dmRows, placeOf, stepInDMs } from '../src/chat/dmsplace.js';

const den = (id, state = 'connected') => ({ den_id: id, name: `Den ${id}`, state });
const dm = (id, other) => ({ id, kind: 'dm', members: ['1', other] });
const read = (id, at, more = {}) => ({ channel_id: id, last_message_id: id, mention_count: 0, ...(at ? { last_message_at: at } : {}), ...more });
const view = (d, channels, reads, more = {}) => ({
    ...d, me: { id: '1' }, members: [{ id: '1', display_name: 'Me' }, { id: '2', display_name: 'Bo' }, { id: '3', display_name: 'Cy' }],
    channels: [{ id: '10', kind: 'text', name: 'general' }, ...channels], read_states: reads, ...more,
});
const inStore = (v) => ({ view: v, error: '', loaded: true });
const OUT = { view: null, error: '', loaded: false };
const shown = (list) => list.rows.map((r) => `${r.den.den_id}/${r.channel.id}`);
const said = (list) => list.lines.map((l) => `${l.den.den_id}: ${l.why}`);

const a = den('a');
const b = den('b');
const c = den('c', 'offline');
const viewA = view(a, [dm('40', '2'), dm('41', '3')], [read('40', 1000), read('41', 3000)], { has_notes: true });
const viewB = view(b, [dm('50', '2'), dm('51', '3')], [read('50', 2000), read('51', 4000, { closed: true })]);

test("before a den's state is in, the list holds the other dens' DMs and a line for that den, and its rows land among them", () => {
    const first = dmRows([a, b], new Map([['a', inStore(viewA)], ['b', OUT]]));
    assert.deepEqual(shown(first), ['a/41', 'a/40']);
    assert.deepEqual(said(first), ['b: loading']);
    assert.equal(first.rows[0].partner.display_name, 'Cy');
    assert.equal(first.rows[0].den.name, 'Den a', 'each row names its den');
    assert.deepEqual(first.notes.map((n) => n.den.den_id), ['a'], 'a row of notes a den, where the den keeps them');

    const all = dmRows([a, b], new Map([['a', inStore(viewA)], ['b', inStore(viewB)]]));
    assert.deepEqual(shown(all), ['a/41', 'b/50', 'a/40'], "newest first across dens: the late den's row moves the rows under it");
    assert.deepEqual(said(all), []);
    assert.deepEqual(shown(dmRows([a, b], new Map([['a', inStore(viewA)], ['b', inStore(viewB)]]), { den: 'b', id: '51' })),
        ['b/51', 'a/41', 'b/50', 'a/40'], 'a closed DM that is open keeps its place');
    assert.deepEqual(said(dmRows([a, b], new Map())), ['a: loading', 'b: loading'], 'with the list alone: a line a den, and no rows');
});

test('a den that is offline lists what this device kept of it, and one with nothing to list says so, as does one that failed', () => {
    const kept = view(c, [dm('60', '2')], [read('60', 5000)]);
    const list = dmRows([a, c], new Map([['a', inStore(viewA)], ['c', inStore(kept)]]));
    assert.deepEqual(shown(list), ['c/60', 'a/41', 'a/40']);
    assert.equal(list.rows[0].away, true, 'marked as from a den not connected');
    // The service answers for a den it holds no state of with an empty one.
    const empty = { ...c, me: { id: '1' }, members: [], channels: [], read_states: [] };
    assert.deepEqual(said(dmRows([a, c], new Map([['a', inStore(viewA)], ['c', inStore(empty)]]))), ['c: away']);
    const noDMs = view(den('d'), [], []);
    assert.deepEqual(said(dmRows([den('d')], new Map([['d', inStore(noDMs)]]))), [], 'a connected den with no DMs has nothing to say');
    const failed = dmRows([a, b], new Map([['a', inStore(viewA)], ['b', { view: null, error: 'No answer.', loaded: true }]]));
    assert.deepEqual(failed.lines.map((l) => [l.den.den_id, l.why, l.error]), [['b', 'failed', 'No answer.']]);
});

test('a den that sends no time for its last messages lists after those that do, in its own order', () => {
    const older = view(b, [dm('50', '2'), dm('51', '3')], [read('50'), read('51')]);
    const list = dmRows([b, a], new Map([['a', inStore(viewA)], ['b', inStore(older)]]));
    assert.deepEqual(shown(list), ['a/41', 'a/40', 'b/51', 'b/50']);
});

test("a channel's place is its kind's, which only its den's state says", () => {
    assert.equal(placeOf(null, '40'), '', 'not known yet');
    assert.equal(placeOf(null, ''), 'den', "a den's own address, its events' and a channel's collections' are never a DM's");
    assert.equal(placeOf(null, 'events'), 'den');
    assert.equal(placeOf(null, 'channels/12/collections'), 'den');
    assert.equal(placeOf(null, 'collections'), 'dms', "the member's own collections show in the DMs place, whatever the den's state");
    assert.equal(placeOf(viewA, 'collections'), 'dms');
    assert.equal(placeOf(viewA, '40'), 'dms');
    assert.equal(placeOf(viewA, '10'), 'den');
    assert.equal(placeOf(viewA, '99'), 'den', "one the den doesn't hold shows as the den does");
    assert.equal(placeOf(view(a, [{ id: '70', kind: 'notes', members: ['1'] }], []), '70'), 'dms');
});

// A v1.17 den sends no last_message_at, and the service fills it from the
// messages this device kept, or leaves it out: the list sorts by whatever
// time each read state holds, whichever den it came from.
test('the list sorts by the time the service gives, whichever den sent it, and what has none goes last', () => {
    const old = view(b, [dm('50', '2'), dm('51', '3'), dm('52', '2')], [read('50', 2500), read('51'), read('52', 500)]);
    const list = dmRows([b, a], new Map([['a', inStore(viewA)], ['b', inStore(old)]]));
    assert.deepEqual(shown(list), ['a/41', 'b/50', 'a/40', 'b/52', 'b/51'], 'a time filled in sorts among the times a den sent');
    const odd = view(b, [dm('50', '2'), dm('51', '3')], [read('50', 0, { last_message_at: 'soon' }), read('51', 0, { last_message_at: -5 })]);
    assert.deepEqual(shown(dmRows([a, b], new Map([['a', inStore(viewA)], ['b', inStore(odd)]]))), ['a/41', 'a/40', 'b/51', 'b/50'], 'what is no time counts as none');
});

test('a den that let this device go lists nothing, and says so in a line of its own', () => {
    const out = { ...b, state: 'revoked' };
    const held = view(out, [dm('50', '2')], [read('50', 9000)], { has_notes: true, has_collections: true });
    const list = dmRows([a, out], new Map([['a', inStore(viewA)], ['b', inStore(held)]]));
    assert.deepEqual(shown(list), ['a/41', 'a/40'], 'what the service still holds of it is from before');
    assert.deepEqual(list.notes.map((n) => n.den.den_id), ['a']);
    assert.deepEqual(list.collections, []);
    assert.deepEqual(said(list), ['b: gone']);
    assert.deepEqual(said(dmRows([{ ...b, state: 'removed' }], new Map())), ['b: gone'], 'whether its state is in or not');
});

test("the notes' rows, the dens the Collections row leads to, and the dens that lack their DM recovery key", () => {
    const sealed = { ...a, seal: true };
    const unsealed = { ...b, seal: false };
    const away = { ...c, seal: false };
    const made = view(sealed, [{ id: '70', kind: 'notes', members: ['1'] }], [], { has_notes: true, has_collections: true });
    const none = view(unsealed, [dm('50', '2')], [read('50', 1)], { has_notes: true });
    const kept = view(away, [dm('60', '2')], [read('60', 2)], { has_collections: true });
    const list = dmRows([sealed, unsealed, away], new Map([['a', inStore(made)], ['b', inStore(none)], ['c', inStore(kept)]]));
    assert.deepEqual(list.notes.map((n) => [n.den.den_id, n.channel?.id || null]), [['a', '70'], ['b', null]], 'a row a den, its channel there once the den made it');
    assert.deepEqual(shown(list), ['c/60', 'b/50'], 'the notes are no DM');
    assert.deepEqual(list.collections.map((d) => d.den_id), ['a', 'c'], 'the dens whose state says they keep collections');
    assert.deepEqual(list.keys.map((d) => d.den_id), ['b'], 'a connected den with no key here; one not connected says nothing yet');
    assert.deepEqual(dmRows([a], new Map([['a', inStore(viewA)]])).keys, [], 'a list that says nothing of the key');
    assert.equal(collectionsDen(list.collections, ''), 'a', 'the first that has them');
    assert.equal(collectionsDen(list.collections, 'c'), 'c', 'the one whose collections showed last');
    assert.equal(collectionsDen(list.collections, 'b'), 'a', 'unless it has none any more');
    assert.equal(collectionsDen([], 'a'), '');
});

test("Alt+Up and Alt+Down step through the list as it's drawn: the notes, then the DMs, with no wrap", () => {
    const withNotes = view(a, [dm('40', '2'), dm('41', '3'), { id: '70', kind: 'notes', members: ['1'] }], [read('40', 1000), read('41', 3000)], { has_notes: true });
    const unmade = view(b, [dm('50', '2'), dm('51', '3')], [read('50', 2000), read('51', 4000, { closed: true })], { has_notes: true });
    const states = new Map([['a', inStore(withNotes)], ['b', inStore(unmade)]]);
    const dens = [a, b];
    // Drawn: a's notes (70), b's notes not made yet, then a/41, b/50, a/40.
    const at = (den, id) => ({ den, id });
    assert.deepEqual(stepInDMs(dens, states, at('a', '70'), 1), at('a', '41'), 'from the notes to the newest DM, past notes not made yet');
    assert.deepEqual(stepInDMs(dens, states, at('a', '41'), 1), at('b', '50'), "into another den's DM");
    assert.deepEqual(stepInDMs(dens, states, at('b', '50'), -1), at('a', '41'));
    assert.deepEqual(stepInDMs(dens, states, at('a', '41'), -1), at('a', '70'));
    assert.equal(stepInDMs(dens, states, at('a', '70'), -1), null, 'no wrap at the top');
    assert.equal(stepInDMs(dens, states, at('a', '40'), 1), null, 'nor at the end');
    assert.deepEqual(stepInDMs(dens, states, at('b', '51'), 1), at('a', '41'), 'a closed DM that is open has its place');
    assert.equal(stepInDMs(dens, states, null, 1), null, 'nothing open');
    assert.equal(stepInDMs(dens, states, at('a', 'collections'), 1), null, 'what is open is no row of the list');
    assert.equal(stepInDMs(dens, states, at('a', '10'), -1), null);
    assert.equal(stepInDMs(dens, new Map(), at('a', '40'), 1), null, "before any den's state is in");
});

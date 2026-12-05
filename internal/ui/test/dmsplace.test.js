// The DMs place's list across dens: what it shows of each den before and
// after that den's state is in.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { collectionsDen, dmRows, mutedRow, placeOf, stepInDMs } from '../src/chat/dmsplace.js';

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
    assert.equal(first.notes.den.den_id, 'a', 'a row of notes, where a den keeps them');
    assert.equal(first.notes.thread, null, 'none made yet');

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
    assert.deepEqual(list.notes.dens.map((d) => d.den_id), ['a']);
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
    assert.deepEqual([list.notes.den.den_id, list.notes.channel.id, list.notes.dens.map((d) => d.den_id)], ['a', '70', ['a']],
        'one row, opening the notes a den made, and naming the dens that made them');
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

// One person's DMs in several dens are one row, by the dens list's people.
const NOW = 100_000;
const acct = (den_id, member_id) => ({ den_id, member_id });
// Bo is member 2 in a and in b, Cy member 3 in both.
const BO = [acct('a', '2'), acct('b', '2')];
const CY = [acct('a', '3'), acct('b', '3')];
const both = () => new Map([['a', inStore(viewA)], ['b', inStore(viewB)]]);
const threadsOf = (r) => r.threads.map((t) => t.key);

test("a linked person's DMs in two dens are one row, at the newer one's time, opening the newer one's address", () => {
    const list = dmRows([a, b], both(), null, [BO], NOW);
    assert.deepEqual(shown(list), ['a/41', 'b/50'], "Bo's row draws from b, where the newer message came; Cy's closed DM in b stays out");
    const bo = list.rows[1];
    assert.deepEqual(threadsOf(bo), ['a:40', 'b:50']);
    assert.equal(bo.thread.key, 'b:50');
    assert.deepEqual([bo.den.den_id, bo.channel.id, bo.read.channel_id, bo.partner.display_name], ['b', '50', '50', 'Bo'], "a row's fields are its newest thread's");
    assert.equal(bo.at, 2000);
    assert.deepEqual(bo.dens.map((d) => d.den_id), ['b', 'a'], 'its dens, the newest first');
    // Each with no link: the rows as before.
    assert.deepEqual(shown(dmRows([a, b], both(), null, [], NOW)), ['a/41', 'b/50', 'a/40']);
    assert.deepEqual(shown(dmRows([a, b], both(), null, undefined, NOW)), ['a/41', 'b/50', 'a/40']);
    // Linked where only one den holds a DM with them: one thread.
    const noDM = view(b, [dm('51', '3')], [read('51', 4000)]);
    const one = dmRows([a, b], new Map([['a', inStore(viewA)], ['b', inStore(noDM)]]), null, [BO], NOW);
    assert.deepEqual(one.rows.map(threadsOf), [['b:51'], ['a:41'], ['a:40']]);
});

test("a row is unread where any thread is, its mentions the sum, away where no den of it is connected, muted where every thread is", () => {
    const unreadA = view(a, [dm('40', '2')], [read('40', 1000, { last_message_id: '9', message_id: '5', mention_count: 2 })]);
    const readB = view(b, [dm('50', '2')], [read('50', 2000, { message_id: '50', mention_count: 3 })]);
    const [bo] = dmRows([a, b], new Map([['a', inStore(unreadA)], ['b', inStore(readB)]]), null, [BO], NOW).rows;
    assert.equal(bo.thread.key, 'b:50');
    assert.equal(bo.unread, true, "a's thread waits, though b's, the newest, doesn't");
    assert.equal(bo.mentions, 5);
    assert.equal(bo.away, false);
    assert.equal(mutedRow(bo, (den, id) => den === 'a' && id === '40'), false, 'one thread muted is not the row');
    assert.equal(mutedRow(bo, () => true), true);

    const offB = { ...b, state: 'offline' };
    const offA = { ...a, state: 'offline' };
    const half = dmRows([a, offB], new Map([['a', inStore(unreadA)], ['b', inStore({ ...readB, state: 'offline' })]]), null, [BO], NOW).rows[0];
    assert.equal(half.away, false, 'one den connected');
    const none = dmRows([offA, offB], new Map([['a', inStore({ ...unreadA, state: 'offline' })], ['b', inStore({ ...readB, state: 'offline' })]]), null, [BO], NOW).rows[0];
    assert.equal(none.away, true);
});

test('a row stays out only where every thread is closed and none is open, and is open by either thread\'s address', () => {
    const closedA = view(a, [dm('40', '2')], [read('40', 1000, { closed: true })]);
    const closedB = view(b, [dm('50', '2')], [read('50', 2000, { closed: true })]);
    const openB = view(b, [dm('50', '2')], [read('50', 2000)]);
    const rows = (va, vb, open) => dmRows([a, b], new Map([['a', inStore(va)], ['b', inStore(vb)]]), open, [BO], NOW).rows;
    assert.deepEqual(rows(closedA, openB, null).map(threadsOf), [['a:40', 'b:50']], 'one thread closed keeps the row');
    assert.deepEqual(rows(closedA, closedB, null), []);
    for (const open of [{ den: 'a', id: '40' }, { den: 'b', id: '50' }]) {
        const [r] = rows(closedA, closedB, open);
        assert.deepEqual(threadsOf(r), ['a:40', 'b:50'], `every thread closed, open at ${open.den}`);
        assert.equal(r.open, true);
    }
    assert.equal(rows(closedA, openB, { den: 'a', id: '41' })[0].open, false);
});

test("the mark shows only where the member verified the account at every den of the row", () => {
    const ids = (verified) => ({ identities: { 2: { verified } } });
    const rowOf = (va, vb) => dmRows([a, b], new Map([['a', inStore({ ...viewA, ...va })], ['b', inStore({ ...viewB, ...vb })]]), null, [BO], NOW).rows.find((r) => r.threads.length > 1);
    assert.equal(rowOf(ids(true), ids(true)).verified, true);
    assert.equal(rowOf(ids(true), ids(false)).verified, false, "a's check says nothing of b's account");
    assert.equal(rowOf(ids(false), ids(true)).verified, false);
    assert.equal(rowOf({}, ids(true)).verified, false);
});

test('a row comes apart as people drops the link, and a late den joins it as its state lands', () => {
    const states = both();
    assert.deepEqual(dmRows([a, b], states, null, [BO, CY], NOW).rows.map(threadsOf), [['a:41', 'b:51'], ['a:40', 'b:50']],
        "Cy's row, b's thread closed but a's not, at the newer time");
    assert.deepEqual(dmRows([a, b], states, null, [CY], NOW).rows.map(threadsOf), [['a:41', 'b:51'], ['b:50'], ['a:40']], "Bo's link gone: two rows");

    const early = dmRows([a, b], new Map([['a', inStore(viewA)], ['b', OUT]]), null, [BO], NOW);
    assert.deepEqual(early.rows.map(threadsOf), [['a:41'], ['a:40']], "b's state not in: a's rows alone");
    assert.equal(early.rows[1].thread.key, 'a:40');
    assert.deepEqual(said(early), ['b: loading']);
    const late = dmRows([a, b], states, null, [BO], NOW);
    assert.deepEqual(late.rows.map(threadsOf), [['a:41'], ['a:40', 'b:50']], "b's thread joins a's row as it lands");
});

test("a den whose time for its last message is far ahead doesn't become the thread a row opens", () => {
    const ahead = view(b, [dm('50', '2')], [read('50', NOW + 60 * 60 * 1000)]);
    const [bo] = dmRows([a, b], new Map([['a', inStore(viewA)], ['b', inStore(ahead)]]), null, [BO], NOW).rows;
    assert.deepEqual(threadsOf(bo), ['a:40', 'b:50']);
    assert.equal(bo.thread.key, 'a:40', 'the row opens where the sane time is');
    assert.deepEqual(bo.dens.map((d) => d.den_id), ['a', 'b']);
    // With no time to go by, the row draws from the thread the address
    // names.
    const quietA = view(a, [dm('40', '2')], [read('40')]);
    const quietB = view(b, [dm('50', '2')], [read('50')]);
    const quiet = (open) => dmRows([a, b], new Map([['a', inStore(quietA)], ['b', inStore(quietB)]]), open, [BO], NOW).rows[0].thread.key;
    assert.equal(quiet(null), 'a:40');
    assert.equal(quiet({ den: 'b', id: '50' }), 'b:50');
});

test("every den's notes are one row, opening the newest, and with none made the first connected den that keeps them", () => {
    const notesIn = (d, id, at, more = {}) => view(d, [{ id, kind: 'notes', members: ['1'] }], [read(id, at)], { has_notes: true, ...more });
    const withA = notesIn(a, '70', 1000);
    const withB = notesIn(b, '70', 2000);
    const list = dmRows([a, b], new Map([['a', inStore(withA)], ['b', inStore(withB)]]), null, [], NOW);
    const n = list.notes;
    assert.deepEqual(threadsOf(n), ['a:70', 'b:70']);
    assert.deepEqual([n.thread.key, n.den.den_id, n.channel.id, n.open, n.offline], ['b:70', 'b', '70', false, false]);
    assert.deepEqual(n.dens.map((d) => d.den_id), ['b', 'a']);
    assert.deepEqual(shown(list), [], 'notes are no DM');
    assert.equal(dmRows([a, b], new Map([['a', inStore(withA)], ['b', inStore(withB)]]), { den: 'a', id: '70' }, [], NOW).notes.open, true, 'open by any notes thread');

    // None made: the first connected den of those that keep them.
    const unmade = (d, more = {}) => view(d, [], [], { has_notes: true, ...more });
    const offA = { ...a, state: 'offline' };
    const first = dmRows([offA, b, c], new Map([['a', inStore(unmade(offA))], ['b', inStore(unmade(b))], ['c', inStore(unmade(c))]]), null, [], NOW).notes;
    assert.deepEqual([first.thread, first.channel, first.den.den_id, first.dens.map((d) => d.den_id), first.offline], [null, null, 'b', ['b'], false]);
    const away = dmRows([offA], new Map([['a', inStore(unmade(offA))]]), null, [], NOW).notes;
    assert.deepEqual([away.den.den_id, away.offline], ['a', true], 'none connected to make them at');
    assert.equal(dmRows([a], new Map([['a', inStore(view(a, [], []))]]), null, [], NOW).notes, null, 'no den keeps them');
    // Notes made at an offline den are still the row's, and open there.
    const kept = dmRows([offA, b], new Map([['a', inStore(notesIn(offA, '70', 1000, { has_notes: false }))], ['b', inStore(unmade(b))]]), null, [], NOW).notes;
    assert.deepEqual([kept.thread.key, kept.den.den_id], ['a:70', 'a']);
});

test('Alt+Up and Alt+Down step a row at a time across a merged row, from either of its threads', () => {
    const withNotes = view(a, [dm('40', '2'), dm('41', '3'), { id: '70', kind: 'notes', members: ['1'] }], [read('40', 1000), read('41', 3000)], { has_notes: true });
    const states = new Map([['a', inStore(withNotes)], ['b', inStore(viewB)]]);
    const dens = [a, b];
    const at = (den, id) => ({ den, id });
    const step = (open, by) => stepInDMs(dens, states, open, by, [BO], NOW);
    // Drawn: the notes (a/70), a/41, then Bo's row of a/40 and b/50, drawn from b/50.
    assert.deepEqual(step(at('a', '41'), 1), at('b', '50'), "to the merged row's newest thread");
    assert.equal(step(at('b', '50'), 1), null, 'the merged row is the last');
    assert.equal(step(at('a', '40'), 1), null, 'from its other thread too');
    assert.deepEqual(step(at('a', '40'), -1), at('a', '41'), 'and up from either thread');
    assert.deepEqual(step(at('b', '50'), -1), at('a', '41'));
    assert.deepEqual(step(at('a', '41'), -1), at('a', '70'));
    assert.deepEqual(stepInDMs(dens, states, at('b', '50'), 1, [], NOW), at('a', '40'), 'with no link, each thread its own row');
});

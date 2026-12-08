// The Save picker beside the message's own den's collections: every other
// den connected that keeps links lists its personal collections under its
// name, which take the message as a link. No other den hears of the
// message until the member presses one of its rows.

import { answers, asked, click, findAll, has, list, sent, settle, status, type, until, view } from './page.js';
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { h, render as mount } from 'preact';

const { dens } = await import('../src/chat/denstore.js');
const { SavePicker } = await import('../src/chat/collections.jsx');

const root = document.createElement('div');
after(() => {
    mount(null, root);
    dens().stop();
});

// Dens' IDs, 32 bytes in base64url. A holds the message; B and G keep
// links; D keeps collections but no links, E keeps links and is away, and
// F keeps links and has no collection. Each den numbers its collections
// from 1.
const [A, B, D, E, F, G] = ['A', 'B', 'D', 'E', 'F', 'G'].map((c) => c.repeat(43));
const OTHERS = [B, D, E, F, G];
const col = (id, name, n, more = {}) => ({ id, name, count: n, created_at: Number(id) * 100, ...more });
const keeps = (id, name, collections, more = {}) => view(id, { name, has_collections: true, collection_links: true, collections, ...more });
const own = [col('1', 'Saved', 2), col('2', 'Recipes', 0), col('3', 'Guides', 1, { channel_id: '10', who_adds: 'everyone' })];
Object.assign(answers, {
    'GET /api/dens': list(1, status(A, { name: 'Den a' }), status(B, { name: 'Den b' }), status(D, { name: 'Den d' }),
        status(E, { name: 'Den e', state: 'offline' }), status(F, { name: 'Den f' }), status(G, { name: 'Den g' })),
    [`GET /api/dens/${A}/state`]: keeps(A, 'Den a', own),
    [`GET /api/dens/${B}/state`]: keeps(B, 'Den b', [
        col('1', 'Kept', 1, { links: 2 }), col('2', 'Pins', 0, { channel_id: '10', who_adds: 'everyone' }), col('3', 'Later', 0),
    ]),
    [`GET /api/dens/${D}/state`]: view(D, { name: 'Den d', has_collections: true, collections: [col('1', 'Older', 0)] }),
    [`GET /api/dens/${E}/state`]: keeps(E, 'Den e', [col('1', 'Away', 0)], { state: 'offline' }),
    [`GET /api/dens/${F}/state`]: keeps(F, 'Den f', []),
    [`GET /api/dens/${G}/state`]: keeps(G, 'Den g', [col('1', 'Quotes', 0)]),
    [`GET /api/dens/${A}/messages/301/collections`]: { collection_ids: ['1'] },
});

// The picker's rows: each one's den, if another's, its collection, its
// name and count, and whether it's ticked.
const rows = () => findAll(root, has('data-save-option')).map((n) => [
    n.attributes['data-save-den'] ? n.attributes['data-save-den'][0] : '', n.attributes['data-save-option'],
    n.find((c) => c.localName === 'span')?.textContent, n.textContent.replace(/^.*?(\d+)$/, '$1'), n.attributes['aria-checked'],
]);
const row = (den, id) => findAll(root, has('data-save-option', id)).find((n) => (n.attributes['data-save-den'] || '') === den);
const denNames = () => findAll(root, has('data-save-den-name')).map((n) => n.textContent);
// What the picker asked of a den, its state apart, which the page loads
// for every den joined whatever is open.
const askedOf = (den) => asked.filter((k) => k.includes(`/api/dens/${den}/`) && k !== `GET /api/dens/${den}/state`);
const picker = (more = {}) => h(SavePicker, { denID: A, channelID: '10', messageChannelID: '10', messageID: '301', collections: own, staff: false, anchor: null, narrow: false, onClose() {}, ...more });

test('opening and closing the picker asks no den anything but the message\'s own', async () => {
    mount(picker(), root);
    await until(() => row('', '1')?.attributes['aria-checked'] === 'true' && denNames().join() === 'Den b,Den g', "the own den's ticks, and the other dens listed");
    assert.deepEqual(rows(), [
        ['', '3', 'Guides', '1', 'false'],
        ['', '1', 'Saved', '2', 'true'],
        ['', '2', 'Recipes', '0', 'false'],
        ['B', '1', 'Kept', '3', 'false'],
        ['B', '3', 'Later', '0', 'false'],
        ['G', '1', 'Quotes', '0', 'false'],
    ], "the message's own den's rows as before, then each other den's personal ones, unticked, counted with their links");
    assert.equal(row(B, '1').attributes.disabled, undefined, 'and pressable at once');
    await settle(30);
    mount(null, root);
    await settle(30);
    for (const den of OTHERS) assert.deepEqual(askedOf(den), [], `nothing asked of ${den[0]}`);
});

test("a press on another den's row saves the message there as a link and ticks it, a second removes it, and the own den's take it as an item", async () => {
    mount(picker(), root);
    await until(() => denNames().length === 2 && row('', '1')?.attributes['aria-checked'] === 'true', 'the picker open');
    answers[`POST /api/dens/${B}/collections/1/links`] = { collection_id: '1', den_id: A, channel_id: '10', message_id: '301', added_at: 1, links: 3 };
    click(row(B, '1'));
    await until(() => row(B, '1').attributes['aria-checked'] === 'true', 'the link ticked');
    assert.deepEqual(sent[`POST /api/dens/${B}/collections/1/links`], { den_id: A, channel_id: '10', message_id: '301' });
    assert.deepEqual(askedOf(B), [`POST /api/dens/${B}/collections/1/links`], 'that den alone, and that once');
    assert.deepEqual(askedOf(G), []);

    answers[`DELETE /api/dens/${B}/collections/1/links/${A}/301`] = { collection_id: '1', den_id: A, channel_id: '10', message_id: '301', links: 2 };
    click(row(B, '1'));
    await until(() => row(B, '1').attributes['aria-checked'] === 'false', 'the link unticked');
    assert.deepEqual(askedOf(B).slice(1), [`DELETE /api/dens/${B}/collections/1/links/${A}/301`]);

    answers[`POST /api/dens/${A}/collections/2/items`] = { collection_id: '2', channel_id: '10', message_id: '301', count: 1 };
    click(row('', '2'));
    await until(() => row('', '2').attributes['aria-checked'] === 'true', 'the item ticked');
    assert.deepEqual(sent[`POST /api/dens/${A}/collections/2/items`], { message_id: '301' });
    assert.equal(row(B, '1').attributes['aria-checked'], 'false', "another den's collection of the same ID keeps its own tick");
    assert.equal(asked.some((k) => k.startsWith(`POST /api/dens/${A}/collections/2/links`)), false);
});

test('a save another den refuses leaves its row unticked, and says why as an item\'s failure does', async () => {
    // Den b has no answer for Later: it refuses.
    click(row(B, '3'));
    await until(() => !!root.find(has('data-notice', 'error')), 'the failure');
    assert.match(root.find(has('data-notice', 'error')).textContent, /no such thing/);
    assert.equal(row(B, '3').attributes['aria-checked'], 'false');
    assert.equal(row(B, '3').attributes.disabled, undefined, 'and it can be pressed again');
});

test("the filter reaches other dens' collections too", async () => {
    type(root.find(has('data-save-filter')), 'kep');
    await until(() => rows().length === 1, 'the filtered rows');
    assert.deepEqual(rows().map((r) => r[2]), ['Kept']);
    assert.deepEqual(denNames(), ['Den b']);
    type(root.find(has('data-save-filter')), 'zzz');
    await until(() => denNames().length === 0, 'a den none of whose collections match');
});

test("a message whose channel isn't given is offered to its own den's collections alone", async () => {
    mount(null, root);
    mount(picker({ channelID: '', messageChannelID: '' }), root);
    await until(() => rows().length === 2, "the own den's personal rows");
    await settle(20);
    assert.deepEqual(denNames(), []);
});

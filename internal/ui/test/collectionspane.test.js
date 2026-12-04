// The member's personal collections across dens: one pane lists every
// joined den's, each den's under its name, opens another den's at that
// den's address, and makes a new one in the den the member picks, the one
// whose collections show unless they pick another.

import { answers, asked, browser, button, click, dialog, findAll, has, hear, later, list, sent, settle, status, submit, type, until, view } from './page.js';
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { h, render as mount } from 'preact';

browser.open('/den/a/collections');
const { Panes, got } = await import('./panes.js');
const { dens } = await import('../src/chat/denstore.js');
const { nav } = await import('../src/core/nav.js');
const { collectionDens, personalByDen, tabCount } = await import('../src/chat/collections.js');

const root = document.createElement('div');
after(() => {
    mount(null, root);
    dens().stop();
});
// What the pane shows, as text and yes or no: an element never goes to an
// assertion, which would print the whole page on failing.
const pane = () => root.find(has('data-pane', 'chan'));
const groups = () => findAll(pane(), has('data-collections-den'));
const tabsIn = (g) => findAll(g, has('role', 'tab'));
const nameOf = (tab) => tab.find((n) => n.localName === 'span')?.textContent;
// The strip as it reads: each den's ID and name, then its collections.
const strip = () => groups().map((g) => [g.attributes['data-collections-den'], g.find(has('data-collections-den-name'))?.textContent, ...tabsIn(g).map(nameOf)]);
const tab = (den, name) => tabsIn(groups().find((g) => g.attributes['data-collections-den'] === den) || root).find((t) => nameOf(t) === name);
const open = () => findAll(pane(), has('role', 'tab')).filter((t) => t.attributes['aria-selected'] === 'true').map((t) => `${nameOf(t)} ${t.find(has('data-collection-count'))?.textContent}`);
const items = () => findAll(pane(), has('data-collection-item')).map((n) => n.attributes['data-collection-item']);
const shows = (hook) => !!pane().find(has(hook));
const requests = (key) => asked.filter((k) => k === key).length;

const col = (id, name, n, more = {}) => ({ id, name, count: n, created_at: Number(id) * 100, ...more });
const saved = (id, text) => ({ message: { id, channel_id: '10', author_id: '2', created_at: 1700000000000, text }, added_by: '1', added_at: 1700000000000 });
const keeps = (id, collections, more = {}) => view(id, { has_collections: true, collections, ...more });

// Dens a and b each keep collections, whose IDs are each den's own, so
// both have a 1. Den c's state is held back, d runs a Dens older than
// collections, e is away, and f keeps collections and has none yet.
const stateC = later();
const all = (version, ...rows) => list(version, ...rows);
const rows = () => [status('a'), status('b'), status('c'), status('d'), status('e', { state: 'offline' }), status('f')];
Object.assign(answers, {
    'GET /api/dens': all(1, ...rows()),
    'GET /api/dens/a/state': keeps('a', [col('1', 'Saved', 2), col('2', 'Recipes', 0), col('3', 'Guides', 1, { channel_id: '10', who_adds: 'staff' })]),
    'GET /api/dens/b/state': keeps('b', [col('1', 'Kept', 1), col('2', 'Later', 1)]),
    'GET /api/dens/c/state': stateC.answer,
    'GET /api/dens/d/state': view('d', { collections: [col('1', 'Never', 1)] }),
    'GET /api/dens/e/state': keeps('e', [col('7', 'Away', 4)], { state: 'offline' }),
    'GET /api/dens/f/state': keeps('f', []),
    'GET /api/dens/a/collections/1/items': { collection: col('1', 'Saved', 2), items: [saved('101', 'first'), saved('102', 'second')] },
    'GET /api/dens/b/collections/1/items': { collection: col('1', 'Kept', 1), items: [saved('201', 'kept')] },
    'GET /api/dens/b/collections/2/items': { collection: col('2', 'Later', 1), items: [saved('202', 'for later')] },
});

test("the pane lists every joined den's personal collections under its den's name, and nothing of a den that has none to give", async () => {
    mount(h(Panes), root);
    await until(() => got.panes.ready && items().length === 2 && groups().length === 3, 'the collections of the dens whose state is in');
    assert.deepEqual(strip(), [
        ['a', 'Den a', 'Saved', 'Recipes'],
        ['b', 'Den b', 'Kept', 'Later'],
        ['e', 'Den e', 'Away'],
    ], "in the list's order: a channel's shared collection, a den older than collections, one with none and one still on its way give nothing");
    assert.deepEqual(open(), ['Saved 2'], "one collection is open, though another den's has its ID");
    assert.equal(findAll(pane(), has('role', 'tablist')).map((n) => n.attributes['aria-label']).join(' | '), 'Collections in Den a | Collections in Den b | Collections in Den e');
    assert.equal(pane().find((n) => n.localName === 'header')?.find((n) => n.localName === 'button')?.attributes['aria-label'], 'Direct messages', "the phone layout's way back says where it goes");

    // A den's collections join the list as its state lands.
    stateC.give(keeps('c', [col('1', 'Arrived', 3)]));
    await until(() => groups().length === 4, "the late den's collections");
    assert.deepEqual(strip()[2], ['c', 'Den c', 'Arrived']);
    assert.deepEqual(items(), ['101', '102'], 'and what was open stays');
});

test("a pick of another den's collection opens it at that den's address, without fetching that den's first one on the way", async () => {
    const later2 = tab('b', 'Later');
    assert.equal(!!later2, true, "the other den's second collection, to pick");
    click(later2);
    await until(() => browser.path() === '/den/b/collections' && items().join() === '202', "the picked collection, at its den's address");
    assert.deepEqual(open(), ['Later 1']);
    assert.deepEqual(nav().trail.map((s) => s.k), ['home', 'chan'], 'in the DMs place');
    assert.equal(requests('GET /api/dens/b/collections/1/items'), 0, "the pick was there as the den's pane started");
    assert.deepEqual(strip().map((g) => g[0]), ['a', 'b', 'c', 'e'], 'the same list, from the other den');

    // One of the den shown opens in place.
    click(tab('b', 'Kept'));
    await until(() => items().join() === '201', "the den's other collection");
    assert.equal(browser.path(), '/den/b/collections');
});

// The form's dens to keep a new collection in, as their names, and the one
// chosen.
const keptIn = (form) => {
    const select = form.find(has('data-collection-den'));
    return select && { dens: findAll(select, (n) => n.localName === 'option').map((n) => `${n.attributes.value}:${n.textContent}`), chosen: select.attributes.value ?? select.value };
};

test('a new collection is made in the den whose collections show unless another is picked, of those that can keep one, and stays open as the den tells of it', async () => {
    click(pane().find(has('data-new-collection')));
    await until(() => findAll(root, dialog).length === 1, 'the form');
    const form = findAll(root, dialog)[0];
    assert.match(form.textContent, /New personal collection/);
    assert.deepEqual(keptIn(form), { dens: ['a:Den a', 'b:Den b', 'c:Den c', 'f:Den f'], chosen: 'b' },
        'each den that keeps collections and is there, one with none yet too; not one older than collections, nor one away');
    assert.match(form.textContent, /A collection holds messages from its own den\./);
    answers['POST /api/dens/b/collections'] = col('3', 'Quotes', 0);
    answers['GET /api/dens/b/collections/3/items'] = { collection: col('3', 'Quotes', 0), items: [] };
    type(form.find(has('data-collection-name')), 'Quotes');
    await until(() => form.find(has('data-collection-submit')).attributes.disabled === undefined, 'a name to submit');
    submit(form.find((n) => n.localName === 'form'));
    await until(() => findAll(root, dialog).length === 0, 'the form closed');
    assert.deepEqual(sent['POST /api/dens/b/collections'], { name: 'Quotes' });
    assert.equal(requests('POST /api/dens/a/collections'), 0);

    // The den tells of the new collection after the form's answer. The
    // pick that opened this pane, of Later, was for once.
    hear({ t: 'den', d: { den: 'b', events: [{ t: 'collection.created', d: col('3', 'Quotes', 0) }] } });
    await until(() => !!tab('b', 'Quotes'), "the new collection's tab");
    await settle(30);
    assert.deepEqual(open(), ['Quotes 0'], 'the collection just made, not the one the pane was opened at');
});

test("a new collection kept in another den is made there, and the pane moves to that den's, open at it once the den tells of it", async () => {
    click(pane().find(has('data-new-collection')));
    await until(() => findAll(root, dialog).length === 1, 'the form');
    const form = findAll(root, dialog)[0];
    form.find(has('data-collection-den')).dispatch('change', { currentTarget: { value: 'a' } });
    await until(() => keptIn(form)?.chosen === 'a', 'the other den chosen');
    answers['POST /api/dens/a/collections'] = col('4', 'Elsewhere', 0);
    answers['GET /api/dens/a/collections/4/items'] = { collection: col('4', 'Elsewhere', 0), items: [] };
    const before = requests('POST /api/dens/b/collections');
    type(form.find(has('data-collection-name')), 'Elsewhere');
    await until(() => form.find(has('data-collection-submit')).attributes.disabled === undefined, 'a name to submit');
    submit(form.find((n) => n.localName === 'form'));
    await until(() => browser.path() === '/den/a/collections', "the other den's collections");
    assert.deepEqual(sent['POST /api/dens/a/collections'], { name: 'Elsewhere' });
    assert.equal(requests('POST /api/dens/b/collections'), before, 'nothing made in the den that showed');
    assert.equal(findAll(root, dialog).length, 0, 'the form closed');

    hear({ t: 'den', d: { den: 'a', events: [{ t: 'collection.created', d: col('4', 'Elsewhere', 0) }] } });
    await until(() => !!tab('a', 'Elsewhere'), "the new collection's tab");
    await settle(30);
    assert.deepEqual(open(), ['Elsewhere 0']);
});

test('a den with none yet says so by name, under the other dens\' collections', async () => {
    nav().dm('f', 'collections', 'chan');
    await until(() => browser.path() === '/den/f/collections' && shows('data-collections-empty'), "the den's empty pane");
    assert.match(pane().find(has('data-collections-empty')).textContent, /^No personal collections in Den f yet\./);
    assert.deepEqual(strip().map((g) => g[0]), ['a', 'b', 'c', 'e'], "the other dens' are a click away");
    assert.deepEqual(open(), [], 'and none of them is open here');
    assert.equal(shows('data-new-collection'), true);
});

test("an away den's collection opens to why its messages can't be fetched, and a den that leaves the list or lets this device go loses its tabs", async () => {
    click(tab('e', 'Away'));
    await until(() => browser.path() === '/den/e/collections' && shows('data-collection-failed'), "the away den's collection");
    assert.deepEqual(open(), ['Away 4'], 'what its state holds, counted as the den last did');
    assert.equal(shows('data-collection-items-empty'), false);

    // Den c is removed from this device, and den b signs it out.
    hear({ t: 'dens', d: all(2, status('a'), status('b', { state: 'revoked' }), status('d'), status('e', { state: 'offline' }), status('f')) });
    await until(() => groups().length === 2, 'the two dens gone from the list of collections');
    assert.deepEqual(strip().map((g) => g[0]), ['a', 'e']);
});

test("the dens' collections as one list: who gives any, and the count the open tab shows", () => {
    const state = (v) => ({ view: v, loaded: true });
    const rowsOf = [status('a'), status('b'), status('c'), status('d'), status('e'), status('f'), status('g'), status('h', { state: 'revoked' }), status('i', { state: 'removed' })];
    const states = new Map([
        ['a', state(keeps('a', []))],
        ['b', state(keeps('b', [col('1', 'Kept', 1), col('2', 'Guides', 1, { channel_id: '10' })]))],
        ['c', { view: null, loaded: false }],
        ['d', state(view('d', { collections: [col('1', 'Never', 1)] }))],
        ['e', state(keeps('e', [col('1', 'Signed out', 1)], { state: 'revoked' }))],
        ['f', state(keeps('f', [col('1', 'Removed', 1)], { state: 'removed' }))],
        ['g', state(keeps('g', [col('1', 'Away', 1)], { state: 'offline' }))],
        // What the service still holds of a den that let this device go
        // is from before, and may say the den is there.
        ['h', state(keeps('h', [col('1', 'From before', 1)]))],
        ['i', state(keeps('i', [col('1', 'From before', 1)], { state: 'offline' }))],
    ]);
    const got = personalByDen(rowsOf, states);
    assert.deepEqual(got.map((g) => [g.den.den_id, ...g.cols.map((c) => c.name)]), [['a'], ['b', 'Kept'], ['g', 'Away']]);
    assert.deepEqual(personalByDen(null, states), []);
    assert.deepEqual(personalByDen(rowsOf, new Map()), []);


    // The dens a new one can be kept in: the one whose collections show,
    // however it stands, and each other that is there with room for one.
    const full = Array.from({ length: 20 }, (_, i) => col(String(i + 1), `c${i}`, 0));
    const pickFrom = [status('a'), status('b'), status('d'), status('g', { state: 'offline' }), status('j'), status('k', { state: 'connecting' })];
    const held = new Map([
        ['a', state(keeps('a', []))],
        ['b', state(keeps('b', [col('1', 'Kept', 1)]))],
        ['d', state(view('d', {}))],
        ['g', state(keeps('g', [col('1', 'Away', 1)], { state: 'offline' }))],
        ['j', state(keeps('j', full))],
        ['k', state(keeps('k', []))],
    ]);
    const names = (den) => collectionDens(den, pickFrom, held).map((d) => `${d.den_id}:${d.name}`);
    assert.deepEqual(names({ den_id: 'b', name: 'Den b' }), ['a:Den a', 'b:Den b'], 'not one older than collections, away, full or still connecting');
    assert.deepEqual(names({ den_id: 'g', name: 'Den g' }), ['a:Den a', 'b:Den b', 'g:Den g'], 'the den shown stays, away as it is');
    assert.deepEqual(names({ den_id: 'z', name: 'Den z' }), ['z:Den z', 'a:Den a', 'b:Den b'], 'and leads where the list has nothing of it');
    assert.deepEqual(collectionDens({ den_id: 'b', name: 'Den b' }, null, new Map()).map((d) => d.den_id), ['b']);

    assert.equal(tabCount(col('1', 'Saved', 3), null), 3, "the den's count, while the pane holds none of the collection's messages");
    assert.equal(tabCount(col('1', 'Saved', 3), [saved('1', 'a'), saved('2', 'b')]), 2);
    assert.equal(tabCount(col('1', 'Saved', 3), []), 0);
});

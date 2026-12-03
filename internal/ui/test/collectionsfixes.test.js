// The collections' pane where what it shows used to go wrong: the open
// tab's count once a saved message is gone, a fetch that failed, and a den
// that let this device go.

import { answers, asked, browser, button, click, findAll, has, hear, later, list, settle, status, until, view } from './page.js';
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { h, render as mount } from 'preact';

browser.open('/den/a/collections');
const { Panes, got } = await import('./panes.js');
const { dens } = await import('../src/chat/denstore.js');
const { nav } = await import('../src/core/nav.js');

const root = document.createElement('div');
after(() => {
    mount(null, root);
    dens().stop();
});
// What the pane shows, as text and yes or no. An element never goes to an
// assertion: one that fails prints what it was given, and from an element
// of a mounted page that is the whole page and all that drew it.
const pane = () => root.find(has('data-pane', 'chan'));
const tabs = () => findAll(pane(), has('role', 'tab'));
const open = () => tabs().find((t) => t.attributes['aria-selected'] === 'true');
const names = () => tabs().map((t) => t.find((n) => n.localName === 'span')?.textContent);
// The open tab's count: an ID is one den's, so the tab is found by what
// it is, not by its collection's ID.
const count = () => open()?.find(has('data-collection-count'))?.textContent;
const items = () => findAll(pane(), has('data-collection-item')).map((n) => n.attributes['data-collection-item']);
const shows = (hook) => !!pane().find(has(hook));
const requests = (key) => asked.filter((k) => k === key).length;

const col = (id, name, n, more = {}) => ({ id, name, count: n, created_at: Number(id) * 100, ...more });
const saved = (id, text) => ({ message: { id, channel_id: '10', author_id: '2', created_at: 1700000000000, text }, added_by: '1', added_at: 1700000000000 });
const said = (den, ...events) => hear({ t: 'den', d: { den, events } });

// Den a's Saved says 3, as the den last counted, and holds two messages:
// the third was deleted, which no count told. Den b is away, so nothing
// of its collection can be fetched, and den c signed this device out.
Object.assign(answers, {
    'GET /api/dens': list(1, status('a'), status('b', { state: 'offline' }), status('c', { state: 'revoked' })),
    'GET /api/dens/a/state': view('a', { has_collections: true, collections: [col('1', 'Saved', 3), col('2', 'Recipes', 1)] }),
    'GET /api/dens/b/state': view('b', { state: 'offline', has_collections: true, collections: [col('1', 'Kept', 2)] }),
    'GET /api/dens/c/state': view('c', { state: 'revoked', has_collections: true, collections: [col('1', 'Old', 1)] }),
    'GET /api/dens/a/collections/1/items': { collection: col('1', 'Saved', 2), items: [saved('101', 'first saved'), saved('102', 'second saved')] },
    'GET /api/dens/a/collections/2/items': { collection: col('2', 'Recipes', 1), items: [saved('103', 'a recipe')] },
});

test("the open collection's count is the messages it holds, as one saved is deleted and as the rest expire", async () => {
    mount(h(Panes), root);
    await until(() => got.panes.ready && items().length === 2, "the collection's messages");
    assert.equal(open()?.find((n) => n.localName === 'span')?.textContent, 'Saved');
    assert.equal(count(), '2', 'not the 3 the den last counted');

    said('a', { t: 'message.deleted', d: { id: '101', channel_id: '10' } });
    await until(() => items().length === 1, 'the deleted message gone');
    assert.equal(count(), '1');

    said('a', { t: 'messages.expired', d: { through: '102' } });
    await until(() => items().length === 0, 'the expired message gone');
    assert.equal(count(), '0');
    assert.equal(shows('data-collection-items-empty'), true, 'and now the collection is empty, which it says');
});

test('a fetch that failed shows why and a way to ask again, with no word that the collection is empty', async () => {
    nav().dm('b', 'collections', 'chan');
    await until(() => browser.path() === '/den/b/collections' && /no such thing/.test(pane().textContent), "the fetch's failure");
    assert.equal(shows('data-collection-items-empty'), false, 'a collection that may hold messages is not called empty');
    assert.equal(items().length, 0);
    assert.equal(count(), '2', "the den's own count stands while the pane holds none of its messages");

    // The den answers, and the member asks again.
    answers['GET /api/dens/b/collections/1/items'] = { collection: col('1', 'Kept', 2), items: [saved('201', 'kept one'), saved('202', 'kept two')] };
    const before = requests('GET /api/dens/b/collections/1/items');
    const retry = pane().find(button('Retry'));
    assert.equal(!!retry, true, 'a way to ask again');
    click(retry);
    await until(() => items().length === 2, "the collection's messages");
    assert.equal(requests('GET /api/dens/b/collections/1/items'), before + 1);
    assert.doesNotMatch(pane().textContent, /no such thing/, 'the failure goes as the messages come');
});

test("another collection's messages never show under the tab just picked", async () => {
    nav().dm('a', 'collections', 'chan');
    await until(() => browser.path() === '/den/a/collections' && items().length > 0, "den a's collection");
    const recipes = tabs().find((t) => /Recipes/.test(t.textContent));
    assert.equal(!!recipes, true, 'the other collection, to pick');
    // The den takes its time over the picked collection's messages.
    const held = later();
    answers['GET /api/dens/a/collections/2/items'] = held.answer;
    click(recipes);
    await until(() => held.asked === 1 && /Recipes/.test(open()?.textContent || ''), 'the tab picked, and its messages asked for');
    await settle(20);
    assert.deepEqual(items(), [], 'nothing of the collection shown before, while its own are on their way');
    assert.equal(shows('data-collection-items-empty'), false, 'and no word that it is empty');
    held.give({ collection: col('2', 'Recipes', 1), items: [saved('103', 'a recipe')] });
    await until(() => items().length === 1 && items()[0] === '103', "the picked collection's messages");
});

test('a den that let this device go lists no collections, and offers nothing to make', async () => {
    nav().dm('c', 'collections', 'chan');
    await until(() => browser.path() === '/den/c/collections' && got.panes.ready && shows('data-collections-header'), "the den's collections' pane");
    assert.equal(names().includes('Old'), false, "the collection this device can no longer open isn't listed");
    assert.equal(shows('data-new-collection'), false);
    assert.equal(shows('data-collections-empty'), false, 'nor is the member told they have none, and to save some');
    assert.equal(requests('GET /api/dens/c/collections/1/items'), 0, 'and nothing of it is asked for');
});

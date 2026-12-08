import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    COLLECTIONS, MAX_COLLECTIONS, MAX_COLLECTION_ITEMS, canRemoveCollectionItem, channelCollectionsOf, channelCollectionsPath,
    cleanLinks, linkDens, linkState, pickerSections, savedCount, savedInOrder, tabCount, withCollection, writableChannelCollections,
} from '../src/chat/collections.js';

test('channel collections route helpers round-trip valid channel IDs', () => {
    assert.equal(COLLECTIONS, 'collections');
    assert.equal(channelCollectionsPath('42'), 'channels/42/collections');
    assert.equal(channelCollectionsOf('channels/42/collections'), '42');
    assert.equal(channelCollectionsOf('collections'), '');
    assert.equal(channelCollectionsOf('channels/abc/collections'), '');
});

test('withCollection keeps creation order and applies live updates', () => {
    let list = [];
    list = withCollection(list, 'collection.created', { id: '2', name: 'Second', count: 0, created_at: 200 });
    list = withCollection(list, 'collection.created', { id: '1', channel_id: '10', name: 'First', who_adds: 'staff', count: 1, created_at: 100 });
    assert.deepEqual(list.map((c) => c.id), ['1', '2']);

    list = withCollection(list, 'collection.updated', { id: '1', channel_id: '10', name: 'Guides', who_adds: 'everyone', count: 1, created_at: 100 });
    assert.equal(list[0].name, 'Guides');
    assert.equal(list[0].who_adds, 'everyone');

    list = withCollection(list, 'collection.item_added', { collection_id: '1', channel_id: '10', message_id: '9', count: 2 });
    assert.equal(list[0].count, 2);

    list = withCollection(list, 'collection.item_removed', { collection_id: '1', channel_id: '10', message_id: '9', count: 1 });
    assert.equal(list[0].count, 1);

    list = withCollection(list, 'channel.deleted', { id: '10' });
    assert.deepEqual(list.map((c) => c.id), ['2'], 'channel delete drops its shared collections, keeping personal');

    list = withCollection(list, 'collection.deleted', { id: '2' });
    assert.deepEqual(list, []);
});

test('writableChannelCollections and canRemoveCollectionItem enforce permissions', () => {
    const cols = [
        { id: '1', channel_id: '10', name: 'Staff Col', who_adds: 'staff' },
        { id: '2', channel_id: '10', name: 'Open Col', who_adds: 'everyone' },
        { id: '3', channel_id: '11', name: 'Other Chan', who_adds: 'everyone' },
        { id: '4', name: 'Saved' },
    ];
    assert.deepEqual(writableChannelCollections(cols, '10', false).map((c) => c.id), ['2']);
    assert.deepEqual(writableChannelCollections(cols, '10', true).map((c) => c.id), ['1', '2']);
    assert.deepEqual(writableChannelCollections(cols, '', true), []);

    assert.equal(canRemoveCollectionItem(cols[3], { added_by: '99' }, '2', false), true, 'owner removes any personal item');
    assert.equal(canRemoveCollectionItem(cols[1], { added_by: '2' }, '2', false), true, 'adder removes own shared item');
    assert.equal(canRemoveCollectionItem(cols[1], { added_by: '1' }, '2', false), false, 'member cannot remove others');
    assert.equal(canRemoveCollectionItem(cols[1], { added_by: '1' }, '2', true), true, 'staff removes any shared item');
});

test('pickerSections offers lazy Saved when empty and quick-create for new names', () => {
    const shared = [
        { id: '1', channel_id: '10', name: 'Guides', who_adds: 'everyone' },
        { id: '2', channel_id: '10', name: 'Staff Pins', who_adds: 'staff' },
    ];
    // Zero personal collections -> virtual Saved shown.
    const empty = pickerSections({ collections: shared, channelID: '10', staff: false, query: '' });
    assert.equal(empty.lazySaved, true);
    assert.deepEqual(empty.shared.map((c) => c.id), ['1']);
    assert.equal(empty.createName, '');

    // Typing "Saved" matches virtual Saved without duplicating "+ Create".
    const typedSaved = pickerSections({ collections: shared, channelID: '10', staff: false, query: 'Saved' });
    assert.equal(typedSaved.lazySaved, true);
    assert.equal(typedSaved.createName, '');

    // Typing a new name hides virtual Saved and offers "+ Create".
    const typedNew = pickerSections({ collections: shared, channelID: '10', staff: false, query: '  Recipes  ' });
    assert.equal(typedNew.lazySaved, false);
    assert.equal(typedNew.createName, 'Recipes');

    // Once personal collections exist, virtual Saved disappears and duplicate names (any case) suppress create.
    const withPersonal = [...shared, { id: '9', name: 'Saved' }];
    const existing = pickerSections({ collections: withPersonal, channelID: '10', staff: true, query: 'saved' });
    assert.equal(existing.lazySaved, false);
    assert.deepEqual(existing.personal.map((c) => c.id), ['9']);
    assert.equal(existing.createName, '');

    // At 20 personal collections, quick-create is suppressed.
    const full = Array.from({ length: MAX_COLLECTIONS }, (_, i) => ({ id: String(i + 1), name: `P${i + 1}` }));
    const atCap = pickerSections({ collections: full, channelID: '', staff: false, query: 'One More' });
    assert.equal(atCap.createName, '');
});

// Dens' IDs, 32 bytes in base64url, as a link names them.
const B = 'b'.repeat(43);
const C = 'c'.repeat(43);

test("withCollection keeps a personal collection's count of links as its den tells of one added or removed", () => {
    let list = [{ id: '1', name: 'Saved', count: 2, created_at: 100 }, { id: '2', name: 'Later', count: 0, links: 1, created_at: 200 }];
    list = withCollection(list, 'collection.link_added', { collection_id: '1', den_id: B, channel_id: '10', message_id: '9', added_at: 5, links: 1 });
    assert.deepEqual(list.map((c) => [c.id, c.count, c.links]), [['1', 2, 1], ['2', 0, 1]], "the items' count stays the den's");
    list = withCollection(list, 'collection.link_removed', { collection_id: '2', den_id: B, channel_id: '10', message_id: '8', links: 0 });
    assert.deepEqual(list.map((c) => [c.id, c.count, c.links]), [['1', 2, 1], ['2', 0, 0]]);
    assert.deepEqual(withCollection(list, 'collection.link_added', { collection_id: '7', links: 3 }), list, 'one not held changes nothing');
});

test('a collection counts its items and its links, those the pane holds where it holds them', () => {
    assert.equal(savedCount({ count: 3 }), 3, 'a den older than links sends none');
    assert.equal(savedCount({ count: 3, links: 2 }), 5);
    const link = { den_id: B, channel_id: '10', message_id: '9', added_at: 1 };
    assert.equal(tabCount({ count: 3, links: 2 }, null), 5, "the den's counts, while the pane holds nothing");
    assert.equal(tabCount({ count: 3, links: 2 }, [{}], [link]), 2);
    assert.equal(tabCount({ count: 3, links: 2 }, [{}, {}], null), 4, 'a den older than links holds none');
    assert.equal(tabCount({ count: 3 }, [], []), 0);
});

test("a collection's links are held only as their IDs are shaped, none twice and no more than a collection holds", () => {
    const ok = { den_id: B, channel_id: '10', message_id: '9', added_at: 7 };
    assert.deepEqual(cleanLinks([ok, { ...ok, added_at: 8 }]), [ok], 'the first of two the same');
    for (const bad of [
        { ...ok, den_id: 'b' }, { ...ok, den_id: `${B}/` }, { ...ok, den_id: `../${B.slice(3)}` }, { ...ok, channel_id: '0' },
        { ...ok, channel_id: 10 }, { ...ok, message_id: '9/../../x' }, { ...ok, message_id: '12345678901234567890' }, null, 'x',
    ]) {
        assert.deepEqual(cleanLinks([bad]), [], JSON.stringify(bad));
    }
    assert.deepEqual(cleanLinks(null), []);
    const many = Array.from({ length: MAX_COLLECTION_ITEMS + 5 }, (_, i) => ({ ...ok, message_id: String(i + 1) }));
    assert.equal(cleanLinks(many).length, MAX_COLLECTION_ITEMS);
});

test("a collection's items and links show as one list, newest saved first", () => {
    const item = (id, at) => ({ message: { id }, added_at: at });
    const link = (den, id, at) => ({ den_id: den, channel_id: '10', message_id: id, added_at: at });
    const got = savedInOrder([item('5', 50), item('3', 30), item('2', 30)], [link(B, '5', 60), link(C, '4', 30), link(B, '1', 10)]);
    assert.deepEqual(got.map((s) => s.key), [`link:${B}:5`, 'item:5', 'item:3', 'item:2', `link:${C}:4`, `link:${B}:1`],
        "on a tie each keeps its den's order, items first; an item and a link of one ID are two");
    assert.deepEqual(savedInOrder([], null), []);
});

test("a link's card shows the message, or why not, from the dens list, the den's state and what its fetch gave", () => {
    const den = { den_id: B, state: 'connected' };
    const view = { state: 'connected' };
    const channel = { id: '10', kind: 'text' };
    const at = (more) => linkState({ listed: true, den, view, loaded: true, channel, got: null, ...more });
    assert.equal(at({ listed: false, den: null }), 'loading', "a den not found before the list is in isn't called one this device isn't in");
    assert.equal(at({ den: null }), 'away');
    assert.equal(at({ den: { ...den, state: 'revoked' } }), 'away');
    assert.equal(at({ den: { ...den, state: 'removed' } }), 'away');
    assert.equal(at({ view: { state: 'revoked' } }), 'away');
    assert.equal(at({ view: null, loaded: false }), 'loading');
    assert.equal(at({ view: null }), 'offline', "a den whose state couldn't be had");
    assert.equal(at({ channel: null }), 'gone');
    // What this device kept of a den away may lack the channel, or hold
    // nothing at all.
    for (const state of ['offline', 'connecting', 'error']) {
        assert.equal(at({ den: { ...den, state }, view: { state }, channel: null }), 'offline', `a channel missing from a den ${state}`);
    }
    assert.equal(at({}), 'loading');
    assert.equal(at({ got: { message: { id: '9' } } }), 'message');
    assert.equal(at({ got: { gone: true } }), 'gone');
    assert.equal(at({ got: { failed: true } }), 'offline');
    assert.equal(at({ got: { spent: true } }), 'offline', 'a card past its pane\'s fetches');
});

test("the Save picker lists other dens' personal collections, of each connected den that keeps links, under its den", () => {
    const state = (v) => ({ view: v, loaded: true });
    const keeps = (more) => ({ has_collections: true, collection_links: true, state: 'connected', ...more });
    const dens = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((id) => ({ den_id: id, name: `Den ${id}`, state: id === 'e' ? 'offline' : 'connected' }));
    const states = new Map([
        ['a', state(keeps({ collections: [{ id: '1', name: 'Saved', count: 1 }] }))],
        ['b', state(keeps({ collections: [{ id: '1', name: 'Kept', count: 0 }, { id: '2', name: 'Guides', channel_id: '10', count: 0 }] }))],
        ['c', state({ has_collections: true, state: 'connected', collections: [{ id: '1', name: 'Older', count: 0 }] })],
        ['d', state(keeps({ collections: [] }))],
        ['e', state(keeps({ state: 'offline', collections: [{ id: '1', name: 'Away', count: 0 }] }))],
        ['f', state(keeps({ state: 'revoked', collections: [{ id: '1', name: 'Gone', count: 0 }] }))],
        ['g', state(keeps({ collections: [{ id: '3', name: 'Recipes', count: 1, links: 2 }] }))],
    ]);
    const groups = linkDens('a', dens, states);
    assert.deepEqual(groups.map((g) => [g.den.den_id, ...g.cols.map((c) => c.name)]), [['b', 'Kept'], ['g', 'Recipes']],
        "not the message's own den, one older than links, one with none, one away, nor one that let this device go");

    const all = pickerSections({ collections: states.get('a').view.collections, query: '', others: groups });
    assert.deepEqual(all.personal.map((c) => c.name), ['Saved']);
    assert.deepEqual(all.others.map((g) => [g.den.den_id, ...g.cols.map((c) => c.id)]), [['b', '1'], ['g', '3']]);
    const filtered = pickerSections({ collections: states.get('a').view.collections, query: 'REC', others: groups });
    assert.deepEqual(filtered.others.map((g) => g.den.den_id), ['g'], 'a den none of whose collections match leaves the list');
    assert.equal(filtered.createName, 'REC', "a name another den's collection has is still one to make here");
    assert.deepEqual(pickerSections({ collections: [] }).others, []);
});

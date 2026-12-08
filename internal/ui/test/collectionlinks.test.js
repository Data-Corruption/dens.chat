// A personal collection's links to other dens' messages, in its pane: shown
// with its items, newest saved first; each card fetched only as it comes
// into view, through a den this device is in and a channel in that den's
// state; the message, or why it can't be shown; and removed by Remove
// alone.

import { answers, asked, browser, click, findAll, has, hear, list, settle, status, until, view } from './page.js';
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { h, render as mount } from 'preact';

// A card comes into view when the test says, as the browser's observer
// would tell it.
// With allInView, every card is in view as it's drawn.
const observers = [];
let allInView = false;
globalThis.IntersectionObserver = class {
    constructor(cb) {
        this.cb = cb;
        this.nodes = [];
        observers.push(this);
    }
    observe(node) {
        this.nodes.push(node);
        if (allInView) queueMicrotask(() => !this.done && this.cb([{ isIntersecting: true }]));
    }
    disconnect() {
        this.done = true;
    }
};
// reveal brings a card into view, once its observer watches it.
async function reveal(key) {
    const watching = () => observers.filter((o) => !o.done && o.nodes.some((n) => n.attributes['data-collection-link'] === key));
    await until(() => watching().length > 0, `the card ${key} watched`);
    watching().forEach((o) => o.cb([{ isIntersecting: true }]));
}

// A message is fetched by a path whose query names it, which page.js's
// answers leave out: these answer by the whole path, and fetched lists
// each.
// A message in den B's #random-B is had by any ID.
const pageFetch = globalThis.fetch;
const byPath = {};
const fetched = [];
const anyInRandom = /^\/api\/dens\/B{43}\/channels\/11\/messages\?around=([0-9]+)&limit=1$/;
globalThis.fetch = async (path, opts = {}) => {
    const any = anyInRandom.exec(path);
    if (!(path in byPath) && !any) return pageFetch(path, opts);
    fetched.push(path);
    let answer = path in byPath ? byPath[path] : { messages: [{ id: any[1], channel_id: '11', author_id: '2', created_at: 1, revision: 1, text: `random ${any[1]}` }] };
    if (typeof answer === 'function') answer = await answer();
    const failed = answer instanceof Error;
    return {
        ok: !failed, status: failed ? 503 : 200, headers: { get: () => null },
        text: async () => JSON.stringify(failed ? { error: answer.message } : answer),
    };
};

browser.open('/den/a/collections');
const { Panes, got } = await import('./panes.js');
const { dens } = await import('../src/chat/denstore.js');
const { nav } = await import('../src/core/nav.js');
const { LINK_AWAY, LINK_FAILED, LINK_GONE } = await import('../src/chat/collections.jsx');

const root = document.createElement('div');
after(() => {
    mount(null, root);
    dens().stop();
});

// Dens' IDs as a link names them, 32 bytes in base64url: B and C are
// joined, C offline, holding no channel 99 in what this device kept of
// it, R let this device go, and X was never joined here.
const B = 'B'.repeat(43);
const C = 'C'.repeat(43);
const R = 'R'.repeat(43);
const X = 'X'.repeat(43);
const T = 1700000000000;
const col = (id, name, n, more = {}) => ({ id, name, count: n, created_at: Number(id) * 100, ...more });
const link = (den, channel, message, at) => ({ den_id: den, channel_id: channel, message_id: message, added_at: T + at });
const key = (l) => `${l.den_id}:${l.message_id}`;
const message = (id, text, more = {}) => ({ id, channel_id: '10', author_id: '2', created_at: T, revision: 1, text, ...more });
const around = (den, channel, id) => `/api/dens/${den}/channels/${channel}/messages?around=${id}&limit=1`;

const shown = link(B, '10', '501', 50);
const failing = link(B, '10', '506', 45);
const goneOne = link(B, '10', '502', 40);
const hidden = link(B, '99', '503', 30);
const offHidden = link(C, '99', '602', 25);
const offline = link(C, '10', '601', 20);
const unkept = link(C, '10', '603', 15);
const notIn = link(X, '10', '701', 10);
const letGo = link(R, '10', '801', 0);
const rows = (cState = 'offline', bState = 'connected') => [
    status('a'), status(B, { name: 'Den b', state: bState }), status(C, { name: 'Den c', state: cState }), status(R, { state: 'revoked' }), status('k'),
];

// Den C is offline, and this computer didn't keep its message, until it's
// back.
let cBack = false;
Object.assign(answers, {
    'GET /api/dens': list(1, ...rows()),
    'GET /api/dens/a/state': view('a', {
        has_collections: true, collection_links: true,
        collections: [col('1', 'Saved', 1, { links: 8 }), col('2', 'Later', 2, { links: 3 })],
    }),
    [`GET /api/dens/${B}/state`]: view(B, { name: 'Den b', has_collections: true, collection_links: true }),
    [`GET /api/dens/${C}/state`]: view(C, { name: 'Den c', state: 'offline' }),
    [`GET /api/dens/${R}/state`]: view(R, { state: 'revoked' }),
    'GET /api/dens/a/collections/1/items': {
        collection: col('1', 'Saved', 1, { links: 8 }),
        items: [{ message: message('101', 'saved here'), added_by: '1', added_at: T + 35 }],
    },
    'GET /api/dens/a/collections/1/links': {
        collection: col('1', 'Saved', 1, { links: 8 }),
        // One the service would never pass on, shaped for another route.
        links: [shown, failing, goneOne, hidden, offHidden, offline, unkept, notIn, letGo, { den_id: '../../x', channel_id: '1', message_id: '1', added_at: T }],
    },
});
Object.assign(byPath, {
    [around(B, '10', '501')]: { messages: [message('501', 'from den b')] },
    // Around a message that's gone, the den starts at the next.
    [around(B, '10', '502')]: { messages: [message('503', 'the next one')] },
    [around(B, '10', '506')]: () => new Error('Something went wrong (HTTP 502).'),
    [around(C, '10', '601')]: () => (cBack ? { messages: [message('601', 'from den c')] } : new Error("This den is offline, and this computer hasn't kept these messages.")),
    // Offline, the service answers a message newer than what this device
    // kept of the channel with an empty page, as at the channel's end, and
    // says it read the page from what was kept.
    [around(C, '10', '603')]: () => (cBack ? { messages: [message('603', 'kept by den c')] } : { messages: [], kept_offline: true }),
});

const pane = () => root.find(has('data-pane', 'chan'));
const card = (l) => pane().find(has('data-collection-link', key(l)));
const stateOf = (l) => card(l)?.attributes['data-link-state'];
// What the pane lists, in its order: its items' IDs and its links' keys.
const listed = () => findAll(pane(), (n) => has('data-collection-item')(n) || has('data-collection-link')(n))
    .map((n) => n.attributes['data-collection-item'] ?? n.attributes['data-collection-link']);
const tabCount = (name) => findAll(pane(), has('role', 'tab')).find((t) => t.find((n) => n.localName === 'span')?.textContent === name)
    ?.find(has('data-collection-count'))?.textContent;
const asks = (den) => fetched.filter((p) => p.startsWith(`/api/dens/${den}/`)).length;

test('a collection shows its items and links together, newest saved first, and fetches no message before its card is in view', async () => {
    mount(h(Panes), root);
    await until(() => got.panes.ready && listed().length === 10, "the collection's items and links");
    assert.deepEqual(listed(), [key(shown), key(failing), key(goneOne), '101', key(hidden), key(offHidden), key(offline), key(unkept), key(notIn), key(letGo)],
        'and nothing of a link shaped for another route');
    assert.equal(tabCount('Saved'), '10', 'the item and the nine links held');
    assert.equal(tabCount('Later'), '5', "another collection's items and links, as its den counts them");
    await settle(30);
    assert.deepEqual(fetched, [], 'no card has come into view');
    assert.equal(asked.some((k) => k.endsWith('/messages')), false, 'nor any message fetched another way');
    assert.deepEqual([shown, failing, goneOne, offline].map(stateOf), ['loading', 'loading', 'loading', 'loading']);
    assert.deepEqual([hidden, offHidden, notIn, letGo].map(stateOf), ['gone', 'offline', 'away', 'away'], 'what the page knows without asking');
    assert.match(card(offHidden).textContent, /Den c is offline/, "a channel missing from what this device kept of a den away isn't called gone");
    assert.equal(card(offHidden).find(has('data-remove-link')), null);
    assert.equal(card(shown).find(has('data-link-den'))?.textContent, 'Den b', "a card names its den, as the dens list does");
    assert.equal(card(notIn).find(has('data-link-den')), null, 'one this device was never in has no name here');
});

test("each card shows its message, or why it can't, as it comes into view", async () => {
    await reveal(key(shown));
    await until(() => stateOf(shown) === 'message', "the other den's message");
    const m = card(shown);
    assert.match(m.textContent, /from den b/);
    assert.equal(m.find(has('data-link-den'))?.textContent, 'Den b');
    assert.equal(!!m.find(has('data-jump-message', '501')), true);
    assert.equal(!!m.find(has('data-remove-link', key(shown))), true);
    assert.equal(m.find(has('data-collection-item')), null, "another den's message is no item of this one's");
    assert.equal(m.find(has('data-remove-item')), null);

    await reveal(key(goneOne));
    await until(() => stateOf(goneOne) === 'gone', 'a message gone');
    assert.equal(card(goneOne).textContent.includes(LINK_GONE), true);
    assert.equal(!!card(goneOne).find(has('data-remove-link', key(goneOne))), true);

    await reveal(key(offline));
    await until(() => stateOf(offline) === 'offline', 'a den offline');
    assert.match(card(offline).textContent, /Den c is offline/);
    assert.equal(card(offline).find(has('data-remove-link')), null, 'no Remove while the den may yet give it');

    await reveal(key(unkept));
    await until(() => fetched.includes(around(C, '10', '603')), 'the message asked of the den away');
    await settle(20);
    assert.equal(stateOf(unkept), 'offline', "an empty page from a den away says nothing of the message");
    assert.match(card(unkept).textContent, /Den c is offline/);
    assert.equal(card(unkept).find(has('data-remove-link')), null);

    await reveal(key(failing));
    await until(() => stateOf(failing) === 'offline', 'a fetch that failed while its den is there');
    assert.equal(card(failing).textContent.includes(LINK_FAILED), true, "in the page's words");
    assert.doesNotMatch(card(failing).textContent, /HTTP 502/);
    assert.equal(card(failing).find(has('data-remove-link')), null);

    await reveal(key(hidden));
    await reveal(key(notIn));
    await reveal(key(letGo));
    await settle(30);
    assert.equal(asks(B), 3, "a channel not in its den's state is never asked of");
    assert.equal(asks(X) + asks(R), 0, 'nor a den this device was never in, or that let it go');
    assert.equal(asked.some((k) => k.endsWith('/messages')), false, 'nor any message fetched another way');
    for (const l of [notIn, letGo]) {
        assert.equal(stateOf(l), 'away');
        assert.equal(card(l).textContent.includes(LINK_AWAY), true);
        assert.equal(!!card(l).find(has('data-remove-link', key(l))), true);
    }
    assert.equal(card(hidden).textContent.includes(LINK_GONE), true, 'a channel out of sight reads as a message gone');
});

test('an offline den\'s card fetches again as its den comes back', async () => {
    cBack = true;
    hear({ t: 'dens', d: list(2, ...rows('connected')) });
    await until(() => stateOf(offline) === 'message', "the den's message, once it's back");
    assert.match(card(offline).textContent, /from den c/);
    await until(() => stateOf(unkept) === 'message', 'the message the den away answered as gone');
    assert.match(card(unkept).textContent, /kept by den c/);
    assert.equal(asks(C), 4);
    assert.equal(stateOf(offHidden), 'gone', 'and a channel missing from its state, now it says so itself');
});

test('a link leaves by Remove alone, and the cards follow its den as links are saved and removed elsewhere', async () => {
    assert.equal(asked.some((k) => k.startsWith('DELETE ')), false, 'a message gone removes nothing by itself');
    answers[`DELETE /api/dens/a/collections/1/links/${B}/502`] = { collection_id: '1', den_id: B, channel_id: '10', message_id: '502', links: 7 };
    click(card(goneOne).find(has('data-remove-link')));
    await until(() => !card(goneOne), 'the card removed');
    assert.equal(asked.filter((k) => k === `DELETE /api/dens/a/collections/1/links/${B}/502`).length, 1);
    assert.equal(tabCount('Saved'), '9');

    // The den tells of a link saved from another device, and one removed.
    const added = link(B, '11', '504', 60);
    hear({ t: 'den', d: { den: 'a', events: [
        { t: 'collection.link_added', d: { collection_id: '1', ...added, links: 6 } },
        { t: 'collection.link_removed', d: { collection_id: '1', den_id: X, channel_id: '10', message_id: '701', links: 5 } },
        { t: 'collection.link_added', d: { collection_id: '2', den_id: B, channel_id: '10', message_id: '9', added_at: T, links: 4 } },
    ] } });
    await until(() => listed()[0] === key(added) && !card(notIn), 'the link saved first, and the one removed gone');
    assert.equal(stateOf(added), 'loading', 'not fetched until it comes into view');
    assert.equal(tabCount('Saved'), '9');
    assert.equal(tabCount('Later'), '6', "another collection's links counted as its den tells");
});

test("a card shown follows its den's message, and Jump opens it in its own den", async () => {
    hear({ t: 'den', d: { den: B, events: [{ t: 'message.updated', d: message('501', 'edited in den b', { revision: 2 }) }] } });
    await until(() => /edited in den b/.test(card(shown)?.textContent || ''), 'the edit');

    click(card(shown).find(has('data-jump-message')));
    await until(() => browser.path() === `/den/${B}/10`, "the message in its den's channel");

    nav().dm('a', 'collections', 'chan');
    await until(() => browser.path() === '/den/a/collections' && listed().length > 0, 'the collection again');
    await reveal(key(shown));
    await until(() => stateOf(shown) === 'message', 'fetched again, in a pane of its own');
    // The card hears its den's events once its effect has run.
    await settle(30);
    hear({ t: 'den', d: { den: B, events: [{ t: 'message.deleted', d: { id: '501', channel_id: '10' } }] } });
    await until(() => stateOf(shown) === 'gone', 'the message deleted in its den');
    assert.equal(!!card(shown), true, 'and the link stays until it is removed');
    assert.equal(asked.includes(`DELETE /api/dens/a/collections/1/links/${B}/501`), false);
});

test("a link's event while the collection is being fetched asks again, so an answer from before it can't hide it", async () => {
    const pending = [];
    const newer = link(B, '10', '505', 70);
    const links = () => listed().filter((k) => k.includes(':'));
    answers['GET /api/dens/a/collections/1/links'] = () => new Promise((resolve) => pending.push(resolve));
    hear({ t: 'den', d: { den: 'a', events: [{ t: 'collection.item_added', d: { collection_id: '1', channel_id: '10', message_id: '102', count: 1 } }] } });
    await until(() => pending.length === 1, 'the collection asked for again');
    hear({ t: 'den', d: { den: 'a', events: [{ t: 'collection.link_added', d: { collection_id: '1', ...newer, links: 2 } }] } });
    await until(() => pending.length === 2, 'and again, for the link saved meanwhile');
    pending[0]({ collection: col('1', 'Saved', 1, { links: 1 }), links: [shown] });
    pending[1]({ collection: col('1', 'Saved', 1, { links: 2 }), links: [newer, shown] });
    await until(() => links().join() === [key(newer), key(shown)].join(), 'the links as the den holds them after the save');
});

test("a DM's message that this device couldn't open is fetched again as the DM's key comes", async () => {
    const dm = link(B, '40', '510', 80);
    let keyed = false;
    byPath[around(B, '40', '510')] = () => ({ messages: [keyed ? message('510', 'opened now', { channel_id: '40' }) : message('510', '', { channel_id: '40', locked: 'no_seal' })] });
    hear({ t: 'den', d: { den: 'a', events: [{ t: 'collection.link_added', d: { collection_id: '1', ...dm, links: 3 } }] } });
    await reveal(key(dm));
    await until(() => stateOf(dm) === 'message', 'the sealed message');
    assert.match(card(dm).textContent, /DM seal/);
    await settle(30);
    keyed = true;
    hear({ t: 'den', d: { den: B, events: [{ t: 'dm.key', d: { id: 'k1', channel_id: '40' } }] } });
    await until(() => /opened now/.test(card(dm)?.textContent || ''), 'the message opened');
    assert.equal(fetched.filter((p) => p === around(B, '40', '510')).length, 2);
});

test('a collection holds no more links than a collection can, whatever its den tells', async () => {
    const { MAX_COLLECTION_ITEMS } = await import('../src/chat/collections.js');
    const links = () => listed().filter((k) => k.includes(':'));
    const events = Array.from({ length: MAX_COLLECTION_ITEMS + 10 }, (_, i) => ({
        t: 'collection.link_added', d: { collection_id: '1', den_id: B, channel_id: '10', message_id: String(1000 + i), added_at: T + 100 + i, links: 1 },
    }));
    hear({ t: 'den', d: { den: 'a', events } });
    await until(() => links().length === MAX_COLLECTION_ITEMS, 'the collection full');
    await settle(30);
    assert.equal(links().length, MAX_COLLECTION_ITEMS);
    assert.equal(links().includes(`${B}:${1000 + MAX_COLLECTION_ITEMS}`), false, 'none past what a collection holds');
});

// Den k keeps collections; its fetches for links come from a bucket of
// its own, by the test's clock.
const realNow = Date.now;
let clock = realNow();
after(() => {
    Date.now = realNow;
});
const kState = (more = {}) => view('k', { name: 'Den k', has_collections: true, collection_links: true, collections: [col('1', 'Kept', 0)], ...more });
const random = (from) => fetched.filter((p) => anyInRandom.test(p) && Number(anyInRandom.exec(p)[1]) >= from).length;
const inRandom = (from, n) => Array.from({ length: n }, (_, i) => link(B, '11', String(from + i), from + i));

test('a den\'s collections fetch no more than twice what a collection holds, however it swaps links, and say so on the cards past it', async () => {
    const { LINK_FETCHES } = await import('../src/chat/collections.jsx');
    Date.now = () => clock;
    Object.assign(answers, {
        'GET /api/dens/k/state': kState(),
        'GET /api/dens/k/collections/1/items': { collection: col('1', 'Kept', 0), items: [] },
        'GET /api/dens/k/collections/1/links': { collection: col('1', 'Kept', 0), links: [] },
    });
    allInView = true;
    nav().dm('k', 'collections', 'chan');
    await until(() => browser.path() === '/den/k/collections' && !!pane().find(has('data-collection-items-empty')), "den k's collection, empty");
    const swap = (t, from, n) => hear({ t: 'den', d: { den: 'k', events: inRandom(from, n).map((l) => ({ t, d: { collection_id: '1', ...l, links: 1 } })) } });
    const half = LINK_FETCHES / 2;
    swap('collection.link_added', 2000, half);
    await until(() => random(2000) === half, 'the first links fetched');
    swap('collection.link_removed', 2000, half);
    swap('collection.link_added', 3000, half);
    await until(() => random(2000) === LINK_FETCHES, 'the second fetched');
    swap('collection.link_removed', 3000, half);
    swap('collection.link_added', 4000, 10);
    const past = inRandom(4000, 10);
    await until(() => past.every((l) => stateOf(l) === 'offline'), 'the cards past the budget');
    await settle(50);
    assert.equal(random(2000), LINK_FETCHES, 'none fetched past it');
    for (const l of past) {
        assert.equal(card(l).textContent.includes(LINK_FAILED), true);
        assert.equal(card(l).find(has('data-link-den'))?.textContent, 'Den b');
        assert.equal(card(l).find(has('data-remove-link')), null);
    }
});

test('a den that drops its collections and brings them back, so its pane is made again, gets no fetches afresh', async () => {
    answers['GET /api/dens/k/collections/1/links'] = { collection: col('1', 'Kept', 0, { links: 10 }), links: inRandom(5000, 10) };
    answers['GET /api/dens/k/state'] = kState({ has_collections: false, collection_links: false, collections: [] });
    hear({ t: 'den', d: { den: 'k', reset: true } });
    await until(() => !pane().find(has('data-collections-header')), 'the pane gone with the collections');
    answers['GET /api/dens/k/state'] = kState();
    hear({ t: 'den', d: { den: 'k', reset: true } });
    const again = inRandom(5000, 10);
    await until(() => again.every((l) => stateOf(l) === 'offline'), 'the pane made again, its cards in view');
    await settle(50);
    assert.equal(random(5000), 0, 'none fetched');
    assert.equal(again.every((l) => card(l).textContent.includes(LINK_FAILED)), true);
});

test('the bucket gives one more fetch for each two seconds, as a card next asks', async () => {
    clock += 2000;
    // Den b goes and comes back, and each card that couldn't fetch asks
    // again.
    hear({ t: 'dens', d: list(3, ...rows('connected', 'offline')) });
    await settle(30);
    hear({ t: 'dens', d: list(4, ...rows('connected', 'connected')) });
    await until(() => random(5000) === 1, 'one fetch');
    await settle(50);
    assert.equal(random(5000), 1, 'and no more');
    assert.equal(inRandom(5000, 10).filter((l) => stateOf(l) === 'message').length, 1);
    allInView = false;
});

test("an empty page read from what this device kept of a den that isn't connected isn't called gone, though the dens list still says connected; the den's own is", async () => {
    // Den c is connected, as the dens list says, but its socket went
    // before the list hears so, and the service answered from what it kept.
    // Den k's bucket, which the tests before spent, fills again.
    clock += 20 * 2000;
    let cAgain = false;
    const kept = link(C, '10', '604', 90);
    const ownWord = link(C, '10', '605', 91);
    byPath[around(C, '10', '604')] = () => (cAgain ? { messages: [message('604', 'there all along')] } : { messages: [], kept_offline: true });
    byPath[around(C, '10', '605')] = { messages: [] };
    hear({ t: 'den', d: { den: 'k', events: [kept, ownWord].map((l) => ({ t: 'collection.link_added', d: { collection_id: '1', ...l, links: 12 } })) } });
    await reveal(key(kept));
    await reveal(key(ownWord));
    await until(() => stateOf(kept) !== 'loading' && stateOf(ownWord) !== 'loading', 'both answered');
    assert.equal(stateOf(kept), 'offline', 'a page read from what was kept says nothing of the message');
    assert.equal(card(kept).textContent.includes(LINK_FAILED), true);
    assert.equal(card(kept).find(has('data-remove-link')), null);
    assert.equal(stateOf(ownWord), 'gone', "the den's own empty answer says it's gone");
    assert.equal(card(ownWord).textContent.includes(LINK_GONE), true);
    assert.equal(!!card(ownWord).find(has('data-remove-link', key(ownWord))), true);

    cAgain = true;
    hear({ t: 'dens', d: list(5, ...rows('offline', 'connected')) });
    await settle(30);
    hear({ t: 'dens', d: list(6, ...rows('connected', 'connected')) });
    await until(() => stateOf(kept) === 'message', 'asked again as its den comes back');
    assert.match(card(kept).textContent, /there all along/);
    assert.equal(fetched.filter((p) => p === around(C, '10', '605')).length, 1, 'a message its den said is gone is not asked again');
});

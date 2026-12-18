// The quick switcher's list across two dens: what it matches, by a name's
// start or a word's, and in what order, the unread first and the open
// den's before the other's; and before anything is typed, the unread
// alone. A linked person is listed once, and a den named beside a place
// has its host beside it, in the switcher's box and in Forward's.

import { answers, browser, click, findAll, has, list, sent, status, type, until } from './page.js';
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { h, render as mount } from 'preact';
import { inDMs, switcherList } from '../src/core/switcher.js';

browser.open('/');
const { Forward } = await import('../src/chat/forward.jsx');
const { Switcher } = await import('../src/ui/switcher.jsx');

const HOME = 'home';
const OTHER = 'other';
const dens = [
    { den_id: HOME, name: 'Home Den', unread: 1, mentions: 0 },
    { den_id: OTHER, name: 'Game Club', unread: 2, mentions: 1 },
];
const read = (id, last, at = last, mentions = 0) => ({ channel_id: id, last_message_id: last, message_id: at, mention_count: mentions });
const home = {
    me: { id: '1' },
    members: [{ id: '1', username: 'alice', display_name: 'Alice' }, { id: '2', username: 'bob', display_name: 'Bob Stone' }],
    groups: [{ id: 'g1', name: 'Games', position: 0 }],
    channels: [
        { id: '10', kind: 'text', name: 'general', position: 0 },
        { id: '11', kind: 'voice', name: 'Lounge', position: 1 },
        { id: '12', kind: 'text', name: 'game night', position: 0, group_id: 'g1' },
        { id: '90', kind: 'dm', members: ['1', '2'] },
        { id: '95', kind: 'notes', members: ['1'] },
    ],
    read_states: [read('10', '5'), read('12', '9', '3'), read('90', '7')],
};
const other = {
    me: { id: '7' },
    members: [{ id: '7', username: 'alice', display_name: 'Alice' }, { id: '8', username: 'gabe', display_name: 'Gabe' }, { id: '9', username: 'zed', display_name: 'Zed' }],
    groups: [],
    channels: [
        { id: '20', kind: 'text', name: 'general', position: 0 },
        { id: '21', kind: 'text', name: 'Galleries', position: 1 },
        { id: '30', kind: 'dm', members: ['7', '8'] },
    ],
    read_states: [read('20', '4', '1', 1), read('21', '2'), read('30', '6', '5')],
};
const views = new Map([[HOME, home], [OTHER, other]]);
const names = (list) => list.map((e) => `${e.den === HOME ? 'home' : 'other'}:${e.kind}:${e.name}`);

test('before anything is typed it lists the unread alone, the open den\'s first', () => {
    assert.deepEqual(names(switcherList(dens, views, HOME, '')), ['home:text:game night', 'other:text:general', 'other:dm:Gabe']);
    assert.deepEqual(names(switcherList(dens, views, OTHER, '  ')), ['other:text:general', 'other:dm:Gabe', 'home:text:game night']);
});

test('a few letters match the start of a name or of a word in it, across dens, the unread first', () => {
    // A den with something unread is among the unread.
    assert.deepEqual(names(switcherList(dens, views, HOME, 'ga')), [
        'home:text:game night', 'other:den:Game Club', 'other:dm:Gabe', 'other:text:Galleries',
    ]);
    assert.deepEqual(names(switcherList(dens, views, HOME, 'gen')), ['other:text:general', 'home:text:general']);
    assert.deepEqual(names(switcherList(dens, views, HOME, 'NIGHT')), ['home:text:game night']);
    // A DM by its member's display name or username, and a den by its name.
    assert.deepEqual(names(switcherList(dens, views, HOME, 'stone')), ['home:dm:Bob Stone']);
    assert.deepEqual(names(switcherList(dens, views, HOME, 'bo')), ['home:dm:Bob Stone']);
    assert.deepEqual(names(switcherList(dens, views, HOME, 'home')), ['home:den:Home Den']);
    // A voice channel, which Enter joins; never the member's notes.
    assert.deepEqual(names(switcherList(dens, views, HOME, 'lou')), ['home:voice:Lounge']);
    assert.deepEqual(switcherList(dens, views, HOME, 'notes'), []);
});

test("a den whose state couldn't be fetched is listed by its name alone", () => {
    const some = new Map([[HOME, home], [OTHER, null]]);
    assert.deepEqual(names(switcherList(dens, some, HOME, 'g')), ['home:text:game night', 'other:den:Game Club', 'home:text:general']);
});

test('each entry says where it opens and what waits in it', () => {
    const [night] = switcherList(dens, views, HOME, 'night');
    assert.deepEqual({ den: night.den, id: night.id, unread: night.unread, mentions: night.mentions, denName: night.denName },
        { den: HOME, id: '12', unread: true, mentions: 0, denName: 'Home Den' });
    const [general] = switcherList(dens, views, HOME, 'general');
    assert.equal(general.mentions, 1);
    const [dm] = switcherList(dens, views, HOME, 'bob');
    assert.equal(dm.detail, '@bob');
    const keys = switcherList(dens, views, HOME, 'g').map((e) => e.key);
    assert.equal(new Set(keys).size, keys.length);
});

test('switcher includes personal and visible channel collections by name and channel name', () => {
    const withCols = new Map([
        [HOME, {
            ...home,
            collections: [
                { id: '1', name: 'Saved', count: 2, created_at: 10 },
                { id: '2', channel_id: '10', name: 'Raid Guides', who_adds: 'everyone', count: 3, created_at: 20 },
                { id: '3', channel_id: '999', name: 'Hidden Col', who_adds: 'staff', count: 1, created_at: 30 },
            ],
        }],
        [OTHER, other],
    ]);
    assert.deepEqual(switcherList(dens, withCols, HOME, 'sav').map((e) => [e.kind, e.id, e.detail]), [
        ['collection', '1', 'Personal'],
    ]);
    assert.deepEqual(switcherList(dens, withCols, HOME, 'raid').map((e) => [e.kind, e.id, e.channelId, e.detail]), [
        ['channel_collection', '2', '10', '#general'],
    ]);
    assert.deepEqual(switcherList(dens, withCols, HOME, 'hidden'), [], 'collections of channels not in view stay hidden');
});

test('a den that let this device go is listed by its name alone, whatever state the service still holds of it', () => {
    const withCols = { ...other, collections: [{ id: '5', name: 'Gems', count: 1, created_at: 10 }, { id: '6', channel_id: '20', name: 'Guides', who_adds: 'everyone', count: 1, created_at: 20 }] };
    for (const state of ['revoked', 'removed']) {
        const gone = [dens[0], { ...dens[1], state }];
        const held = new Map([[HOME, home], [OTHER, withCols]]);
        assert.deepEqual(names(switcherList(gone, held, HOME, 'g')), ['home:text:game night', 'other:den:Game Club', 'home:text:general'], state);
        assert.deepEqual(names(switcherList(gone, held, HOME, '')), ['home:text:game night'], 'nor among the unread');
    }
    const here = new Map([[HOME, home], [OTHER, withCols]]);
    const offline = names(switcherList([dens[0], { ...dens[1], state: 'offline' }], here, HOME, 'g')).filter((n) => n.startsWith('other:'));
    assert.deepEqual(offline.sort(), [
        'other:channel_collection:Guides', 'other:collection:Gems', 'other:den:Game Club', 'other:dm:Gabe', 'other:text:Galleries', 'other:text:general',
    ], 'a den that is only offline lists what this device kept of it');
});

// Bob in home is Gabe in other, by the dens list's people.
const NOW = 100_000;
const LINK = [{ den_id: HOME, member_id: '2' }, { den_id: OTHER, member_id: '8' }];
const hosted = dens.map((d) => ({ ...d, url: `https://${d.den_id}.example` }));
const timed = (v, id, when, mentions = 0) => ({ ...v, read_states: v.read_states.map((r) => (r.channel_id === id ? { ...r, last_message_at: when, mention_count: mentions } : r)) });
const linked = (homeAt, otherAt) => new Map([[HOME, timed(home, '90', homeAt, 1)], [OTHER, timed(other, '30', otherAt, 2)]]);

test('a linked person is listed once, at the den of their newest thread, which it opens, unread where any thread is', () => {
    const views = linked(2000, 1000);
    assert.deepEqual(names(switcherList(hosted, views, HOME, '', [LINK], NOW)), ['home:text:game night', 'home:dm:Bob Stone', 'other:text:general'],
        "before anything is typed: other's thread waits, and the row is home's, the newer");
    const [bob] = switcherList(hosted, views, OTHER, 'bob', [LINK], NOW);
    assert.deepEqual([bob.den, bob.id, bob.key, bob.name, bob.detail, bob.unread, bob.mentions], [HOME, '90', 'home:dm:90', 'Bob Stone', '@bob', true, 3]);
    assert.deepEqual(bob.dens, [{ id: HOME, name: 'Home Den', host: 'home.example' }, { id: OTHER, name: 'Game Club', host: 'other.example' }],
        'its dens, the newest first, each with its host');
    for (const q of ['gabe', 'stone', 'bo']) assert.deepEqual(names(switcherList(hosted, views, HOME, q, [LINK], NOW)), ['home:dm:Bob Stone'], `${q}: once`);
    assert.deepEqual(names(switcherList(hosted, linked(1000, 2000), HOME, 'stone', [LINK], NOW)), ['other:dm:Gabe'], 'the newer in other');
    assert.deepEqual(names(switcherList(hosted, linked(1000, NOW + 3600_000), HOME, 'stone', [LINK], NOW)), ['home:dm:Bob Stone'],
        "a den far ahead of this device's clock doesn't become the one it opens");
    assert.deepEqual(names(switcherList(hosted, views, HOME, 'ga', [], NOW)).filter((n) => n.includes(':dm:')), ['other:dm:Gabe'], 'with no link, each its own');
});

test("an entry of another den's names it with its host, and a den's own entry has its host", () => {
    const views = new Map([[HOME, home], [OTHER, other]]);
    const [gabe] = switcherList(hosted, views, HOME, 'gabe', [], NOW);
    assert.deepEqual(gabe.dens, [{ id: OTHER, name: 'Game Club', host: 'other.example' }]);
    assert.deepEqual(switcherList(hosted, views, OTHER, 'gabe', [], NOW)[0].dens, [], 'none for the den shown');
    const [general] = switcherList(hosted, views, HOME, 'gal', [], NOW);
    assert.deepEqual([general.kind, general.dens.map((d) => d.host)], ['text', ['other.example']]);
    const [club] = switcherList(hosted, views, HOME, 'club', [], NOW);
    assert.deepEqual([club.kind, club.host, club.dens], ['den', 'other.example', []]);
});

test('a DM, the notes and a personal collection open in the DMs place, and the rest in their den', () => {
    const kinds = (list) => Object.fromEntries(list.map((kind) => [kind, inDMs({ kind })]));
    assert.deepEqual(kinds(['dm', 'notes', 'collection', 'channel_collection', 'text', 'voice', 'den']),
        { dm: true, notes: true, collection: true, channel_collection: false, text: false, voice: false, den: false });
});

// The boxes as the page opens them, over the service's answers.
const box = document.createElement('div');
after(() => mount(null, box));
const placeRows = () => findAll(box, has('data-switch')).map((n) => n.attributes['data-switch']);
const named = (key, attr) => findAll(box.find(has('data-switch', key)), has(attr)).map((n) => [n.attributes[attr], n.textContent]);
// A host is drawn whole, wrapping, so a long name can't cut its end or push
// it out of sight: the classes on it and on what holds it, up to its row,
// as one string a host each.
function hostClasses(key) {
    return findAll(box.find(has('data-switch', key)), has('data-switch-host')).map((n) => {
        const out = [];
        for (let at = n; at && !('data-switch' in at.attributes); at = at.parentNode) out.push(at.attributes.class || '');
        return out.join(' | ');
    });
}
const clipped = (classes) => /(^|\s)(truncate|overflow-hidden|text-ellipsis|max-w-\S+)(\s|$)/.test(classes);
const serve = (otherState) => {
    answers['GET /api/dens'] = { ...list(1, status(HOME, { name: 'Home Den' }), status(OTHER, { name: 'Game Club', state: otherState })), people: [LINK] };
    answers[`GET /api/dens/${HOME}/state`] = { ...timed(home, '90', 1000), state: 'connected', seal: true, forward: true, has_notes: true };
    answers[`GET /api/dens/${OTHER}/state`] = { ...timed(other, '30', 2000, 1), state: otherState, seal: true, forward: true };
};

test("Forward's row for a person names the den it goes through, with its host, and the forward goes to that den's DM", async () => {
    serve('offline');
    answers[`POST /api/dens/${HOME}/messages/77/forward`] = {};
    let done = null;
    mount(h(Forward, { denID: HOME, channelID: '10', m: { id: '77', shown: 1 }, onClose() {}, onDone: (e) => (done = e) }), box);
    await until(() => placeRows().includes('home:dm:90'), "Bob's row");
    assert.deepEqual(placeRows().filter((k) => k.includes(':dm:')), ['home:dm:90'], 'once, through home, since other is offline');
    assert.deepEqual(named('home:dm:90', 'data-switch-den'), [[HOME, 'Home Den']]);
    assert.deepEqual(named('home:dm:90', 'data-switch-host'), [[HOME, 'home.example']]);
    for (const c of hostClasses('home:dm:90')) {
        assert.match(c.split(' | ')[0], /(^|\s)break-all(\s|$)/, `the host wraps: ${c}`);
        assert.equal(clipped(c), false, `nothing cuts the host: ${c}`);
    }
    assert.deepEqual(placeRows().filter((k) => k.includes(':notes:')), ['home:notes:95'], 'the notes once');
    click(box.find(has('data-switch', 'home:dm:90')));
    await until(() => done, 'the forward sent');
    const body = sent[`POST /api/dens/${HOME}/messages/77/forward`];
    assert.deepEqual([body.den, body.channel], [HOME, '90'], 'to the den and the DM its row named');
    mount(null, box);
});

test("the switcher lists a person once, naming each of their dens with its host, and opens the newest thread", async () => {
    serve('connected');
    mount(h(Switcher, { onClose() {} }), box);
    await until(() => placeRows().includes('other:dm:30'), "the person's row");
    type(box.find((n) => n.localName === 'input'), 'stone');
    await until(() => placeRows().length === 1, 'the match');
    assert.deepEqual(placeRows(), ['other:dm:30'], "other's thread, the newer");
    assert.deepEqual(named('other:dm:30', 'data-switch-den'), [[OTHER, 'Game Club'], [HOME, 'Home Den']]);
    assert.deepEqual(named('other:dm:30', 'data-switch-host'), [[OTHER, 'other.example'], [HOME, 'home.example']]);
    assert.deepEqual(hostClasses('other:dm:30').map((c) => [/(^|\s)break-all(\s|$)/.test(c.split(' | ')[0]), clipped(c)]), [[true, false], [true, false]],
        "each den's host whole");
    type(box.find((n) => n.localName === 'input'), 'club');
    await until(() => placeRows()[0] === 'other:den:', "the den's row");
    assert.deepEqual(named('other:den:', 'data-switch-den'), [[OTHER, 'Game Club']]);
    assert.deepEqual(named('other:den:', 'data-switch-host'), [[OTHER, 'other.example']]);
    for (const key of ['other:den:']) {
        for (const c of hostClasses(key)) {
            assert.match(c.split(' | ')[0], /(^|\s)break-all(\s|$)/, `the den's host wraps: ${c}`);
            assert.equal(clipped(c), false, `nothing cuts the den's host: ${c}`);
        }
    }
    type(box.find((n) => n.localName === 'input'), 'gabe');
    await until(() => placeRows()[0] === 'other:dm:30', 'the match');
    click(box.find(has('data-switch', 'other:dm:30')));
    // The switcher's own entry goes first, a task later.
    await until(() => browser.path() === `/den/${OTHER}/30`, 'the thread opened');
    mount(null, box);
});

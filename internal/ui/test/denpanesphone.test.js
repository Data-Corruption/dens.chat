// What a den gives the frame's panes on the phone layout, where the
// history holds the list beneath what shows: a den's channel sits above
// its den's list, and a DM, the notes and the member's collections above
// the DMs list, the root, however the page got to them; Alt+↑ and Alt+↓
// step through whichever list that is; and the way back to it says what
// waits there.

import { answers, browser, button, click, has, hear, later, layout, list, press, settle, status, until, view } from './page.js';
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { h, render as mount } from 'preact';

layout.wide = false;
browser.open('/den/a/11');
const { Panes, got } = await import('./panes.js');
const { dens } = await import('../src/chat/denstore.js');
const { nav, paneOf } = await import('../src/core/nav.js');
const { forgetAll, setDraftText } = await import('../src/chat/drafts.js');

const root = document.createElement('div');
after(() => {
    mount(null, root);
    dens().stop();
});
const pane = (name) => root.find(has('data-pane', name));
const trail = () => nav().trail.map((s) => s.k);
// The way from the channel's pane back to its list, by what it's called,
// and whether it's marked with the dot of messages that wait unread.
const backButton = () => pane('chan').find((n) => n.localName === 'header')?.find((n) => n.localName === 'button' && /^(Channels|Direct messages)/.test(n.attributes['aria-label'] || ''));
const back = () => backButton()?.attributes['aria-label'];
const dot = () => !!backButton().find((n) => n.localName === 'span' && /\brounded-full\b/.test(n.attributes.class || ''));
const at = async (path, what) => {
    await until(() => browser.path() === path, what);
    await settle(20);
};

// Den a has a DM with Bo, 40, two messages waiting in it, and no notes
// yet; its general holds three mentions. Den c let this device go, with
// nine messages waiting in its DMs as the list still counts them, three of
// them in the one with Bo.
const channels = [
    { id: '10', kind: 'text', name: 'general-a', position: 0 }, { id: '11', kind: 'text', name: 'random-a', position: 1 },
    { id: '12', kind: 'text', name: 'chess-a', position: 2 }, { id: '20', kind: 'voice', name: 'lounge-a', position: 3 },
    { id: '40', kind: 'dm', members: ['1', '2'] },
];
const reads = [
    { channel_id: '10', mention_count: 3, last_message_id: '9', message_id: '5' }, { channel_id: '11', mention_count: 0 }, { channel_id: '12', mention_count: 0 },
    { channel_id: '40', mention_count: 2, last_message_id: '9', message_id: '5' },
];
const members = [
    { id: '1', username: 'me', display_name: 'Mel of a' }, { id: '2', username: 'bo', display_name: 'Bo of a' }, { id: '3', username: 'cy', display_name: 'Cy of a' },
];
const mine = (more = {}) => view('a', { has_notes: true, has_collections: true, members, channels, read_states: reads, ...more });
const stateA = later();
const left = status('c', { state: 'revoked', mentions: 9, unread: 3, dm_mentions: 9, dm_unread: 3 });
Object.assign(answers, {
    'GET /api/dens': list(1, status('a', { mentions: 5, unread: 2, dm_mentions: 2, dm_unread: 1 }), status('b', { mentions: 4, unread: 1, dm_mentions: 4, dm_unread: 1 }), left),
    'GET /api/dens/a/state': stateA.answer,
    'GET /api/dens/b/state': view('b'),
    'GET /api/dens/c/state': view('c', {
        state: 'revoked',
        read_states: [{ channel_id: '10', mention_count: 0 }, { channel_id: '11', mention_count: 0 }, { channel_id: '40', mention_count: 3, last_message_id: '9', message_id: '5' }],
    }),
});

test("before a den's state is in, the panes move without losing the channel the address names", async () => {
    mount(h(Panes), root);
    await until(() => stateA.give, "the den's state asked for");
    assert.equal(got.panes.ready, false);
    assert.equal(got.panes.at, 'chan');
    got.panes.toPane('side');
    await until(() => paneOf(nav().trail) === 'side', 'what is beside the channel');
    assert.equal(browser.path(), '/den/a/11');
    got.panes.toPane('chan');
    await until(() => paneOf(nav().trail) === 'chan', 'the channel again');
    assert.equal(browser.path(), '/den/a/11');
    assert.deepEqual(trail(), ['home', 'list', 'chan']);
    stateA.give(mine());
    await until(() => /random-a/.test(pane('chan').textContent), 'the channel the address names');
    assert.equal(back(), 'Channels, 3 unread mentions', "what waits in the den's other channels, its DMs aside");
});

test("Alt+↑ and Alt+↓ step through the den's channels, past voice, and never into a DM", async () => {
    press('ArrowDown', { altKey: true });
    await at('/den/a/12', 'the next channel');
    press('ArrowDown', { altKey: true });
    await settle(30);
    assert.equal(browser.path(), '/den/a/12', "the list's end: its DMs aren't after it");
    press('ArrowUp', { altKey: true });
    await at('/den/a/11', 'the channel before');
    assert.deepEqual(trail(), ['home', 'list', 'chan'], "a den's channel keeps its den's list beneath it");
});

test("the list on screen alone marks the open channel's draft too, which its own pane doesn't", async () => {
    const marked = () => !!root.find(has('data-channel-row', '11'))?.find(has('data-draft-mark'));
    setDraftText('a', '11', 'half a thought');
    await settle(20);
    assert.equal(marked(), false, "with the channel's box on screen");
    got.panes.toPane('list');
    await until(() => paneOf(nav().trail) === 'list', 'the list');
    await until(marked, "the pencil on the channel's row");
    got.panes.toPane('chan');
    await until(() => paneOf(nav().trail) === 'chan', 'the channel again');
    await until(() => !marked(), 'the pencil gone with the box back on screen');
    forgetAll();
    assert.deepEqual(trail(), ['home', 'list', 'chan']);
});

test('Message on a profile opens the DM in the DMs place, whichever the den made it, and its way back names the DMs list', async () => {
    // Cy has no DM with this member yet: the den makes one, 41.
    answers['POST /api/dens/a/dms'] = { id: '41', kind: 'dm', members: ['1', '3'] };
    answers['GET /api/dens/a/state'] = mine({ channels: [...channels, { id: '41', kind: 'dm', members: ['1', '3'] }], read_states: [...reads, { channel_id: '41', mention_count: 0 }] });
    click(pane('side').find((n) => n.localName === 'button' && /Cy of a/.test(n.textContent)));
    await until(() => root.find(button('Message')), "the member's card");
    click(root.find(button('Message')));
    await at('/den/a/41', 'the DM');
    assert.deepEqual(trail(), ['home', 'chan'], "no den's list beneath it");
    assert.deepEqual(browser.paths().slice(0, 2), ['/', '/den/a/41']);
    await until(() => /Cy of a/.test(pane('chan').textContent), "the DM's pane");
    assert.equal(back(), 'Direct messages, 6 unread mentions', "what waits in the DMs of the dens still joined, as the list counts them");

    nav().dm('a', '40', 'chan');
    await at('/den/a/40', 'the DM with messages waiting');
    await until(() => /Bo of a/.test(pane('chan').textContent), "the DM's pane");
    assert.equal(back(), 'Direct messages, 4 unread mentions', "the open DM's own aside");

    got.panes.toPane('side');
    await until(() => paneOf(nav().trail) === 'side', 'the profile beside it');
    assert.deepEqual(trail(), ['home', 'chan', 'side']);
    got.panes.toPane('list');
    await at('/', 'the DMs list');
    assert.deepEqual(trail(), ['home']);
});

test('the notes open in the DMs place too, made the first time', async () => {
    nav().den('a', '10', 'chan');
    await at('/den/a/10', "a den's channel");
    const notes = { id: '50', kind: 'notes', members: ['1'] };
    answers['POST /api/dens/a/notes'] = notes;
    answers['GET /api/dens/a/state'] = mine({ channels: [...channels, notes], read_states: [...reads, { channel_id: '50', mention_count: 0 }] });
    click(pane('side').find((n) => n.localName === 'button' && /Mel of a/.test(n.textContent)));
    await until(() => root.find(has('data-own-notes')), "the member's own card");
    click(root.find(has('data-own-notes')));
    await at('/den/a/50', 'the notes');
    assert.deepEqual(trail(), ['home', 'chan']);
    await until(() => pane('chan').find(has('data-notes-header')), "the notes' pane");
    assert.equal(pane('side').childNodes.length, 0, 'nothing beside the notes');
});

test("the member's collections show in the DMs place, and their way back is the DMs list", async () => {
    nav().dm('a', 'collections', 'chan');
    await at('/den/a/collections', 'the collections');
    assert.deepEqual(trail(), ['home', 'chan']);
    await until(() => got.panes.ready && /Collections/.test(pane('chan').textContent), "the collections' pane");
    press('ArrowDown', { altKey: true });
    await settle(30);
    assert.equal(browser.path(), '/den/a/collections', 'the collections are no row to step from');
    got.panes.toPane('list');
    await at('/', 'the DMs list');
    assert.deepEqual(trail(), ['home']);
});

test("a link into another den's DM goes to the DMs place, and one into its channel above its den's list", async () => {
    nav().den('a', '10', 'chan');
    await at('/den/a/10', "a den's channel");
    await until(() => dens().den('b').view, "the other den's state");
    got.links.open('b', '40', '77');
    await at('/den/b/40', "the other den's DM");
    assert.deepEqual(trail(), ['home', 'chan']);
    got.links.open('a', '11', '78');
    await at('/den/a/11', "a den's channel");
    assert.deepEqual(trail(), ['home', 'list', 'chan']);
});

test("in the DMs place Alt+↑ and Alt+↓ step through its list a row at a time, the notes and then every den's DMs, with no wrap at either end", async () => {
    // The notes, one row of a's and b's, which opens a's, the first by
    // den ID with no time to go by; then the DMs by their newest message:
    // a's with Bo, b's, a's with Cy.
    const read = (id, at) => ({ channel_id: id, mention_count: 0, last_message_id: '9', message_id: '9', last_message_at: at });
    answers['GET /api/dens/a/state'] = mine({
        channels: [...channels, { id: '41', kind: 'dm', members: ['1', '3'] }, { id: '50', kind: 'notes', members: ['1'] }],
        read_states: [...reads.slice(0, 3), read('40', 300), read('41', 100), { channel_id: '50', mention_count: 0 }],
    });
    answers['GET /api/dens/b/state'] = view('b', {
        has_notes: true, channels: [...view('b').channels, { id: '60', kind: 'notes', members: ['1'] }],
        read_states: [{ channel_id: '10', mention_count: 0 }, { channel_id: '11', mention_count: 0 }, read('40', 200), { channel_id: '60', mention_count: 0 }],
    });
    await Promise.all([dens().reload('a'), dens().reload('b')]);
    // The notes' row is found by either den's notes.
    nav().dm('b', '60', 'chan');
    await at('/den/b/60', "the other den's notes");
    press('ArrowDown', { altKey: true });
    await at('/den/a/40', 'the row below the notes');
    const down = ['/den/a/50', '/den/a/40', '/den/b/40', '/den/a/41'];
    nav().dm('a', '50', 'chan');
    await at(down[0], "the notes, the list's top");
    press('ArrowUp', { altKey: true });
    await settle(30);
    assert.equal(browser.path(), down[0], 'no wrap at the top');
    for (const path of down.slice(1)) {
        press('ArrowDown', { altKey: true });
        await at(path, `the row below, ${path}`);
        assert.deepEqual(trail(), ['home', 'chan'], 'above the DMs list, whichever den it is of');
    }
    press('ArrowDown', { altKey: true });
    await settle(30);
    assert.equal(browser.path(), down.at(-1), 'no wrap at the end');
    for (const path of down.slice(0, -1).reverse()) {
        press('ArrowUp', { altKey: true });
        await at(path, `the row above, ${path}`);
    }
    assert.deepEqual(trail(), ['home', 'chan']);

    // Another den's change draws nothing of this den's again, so the list
    // is read as the key goes down: b's DM, closed since, is passed.
    nav().dm('a', '40', 'chan');
    await at('/den/a/40', "the first den's DM");
    hear({ t: 'den', d: { den: 'b', reads: [{ ...read('40', 200), closed: true }] } });
    press('ArrowDown', { altKey: true });
    await at('/den/a/41', 'the row below the closed one');
});

test("the way back to the DMs list counts what the rail's DMs slot does: a den that let this device go adds nothing, its own DM open or not", async () => {
    nav().dm('c', '40', 'chan');
    await at('/den/c/40', 'a DM of the den that let this device go');
    await until(() => /Sign in again/.test(pane('chan').textContent) && back(), 'its pane');
    assert.equal(back(), 'Direct messages, 6 unread mentions', "nor is the open DM's own taken off a count it was never in");

    hear({ t: 'dens', d: list(2, status('a'), status('b'), left) });
    await until(() => back() === 'Direct messages', 'nothing waiting in the dens still joined');
    assert.equal(dot(), false, "no dot for the unread DMs of a den whose DMs the list doesn't hold");
    hear({ t: 'dens', d: list(3, status('a', { unread: 1, dm_unread: 1 }), status('b'), left) });
    await until(() => dot(), "the dot for a joined den's unread DM");
    assert.equal(back(), 'Direct messages');
});

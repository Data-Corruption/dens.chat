// What a den gives the frame's panes, in a window wider than the phone
// layout: its own list, with no DM and no tab in it, its name's menu, the
// owner's note while hosting is off, the way back in for a den that let
// this device go, and what starts again as another den shows, since one
// hook serves every den in turn.

import { answers, asked, browser, button, click, findAll, has, hear, kept, later, list, press, settle, status, until, view } from './page.js';
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { h, render as mount } from 'preact';

kept.set('DENS_LAST_TEXT:a', '11');
browser.open('/den/a');
const { Panes, got } = await import('./panes.js');
const { dens } = await import('../src/chat/denstore.js');
const { nav } = await import('../src/core/nav.js');
const { onOpenAddDen, onOpenAddDevice, onOpenSettings } = await import('../src/ui/dialogs.js');

const root = document.createElement('div');
after(() => {
    mount(null, root);
    dens().stop();
});
const pane = (name) => root.find(has('data-pane', name));
const item = (key) => root.find(has('data-menu-item', key));
const requests = (key) => asked.filter((k) => k === key).length;

// Den a is this member's own, which this computer holds; b and c are
// others', c's state held back.
const games = { id: 'g1', name: 'Games', position: 0 };
const mine = (more = {}) => view('a', {
    role: 'owner', has_notes: true, has_collections: true, event_limits: { events: 10 }, events: [], groups: [games],
    channels: [
        { id: '10', kind: 'text', name: 'general-a', position: 0 }, { id: '11', kind: 'text', name: 'random-a', position: 1 },
        { id: '12', kind: 'text', name: 'chess-a', position: 0, group_id: 'g1' },
        { id: '40', kind: 'dm', members: ['1', '2'] }, { id: '50', kind: 'notes', members: ['1'] },
    ],
    read_states: [
        { channel_id: '10', mention_count: 0, last_message_id: '9' }, { channel_id: '11', mention_count: 0 }, { channel_id: '12', mention_count: 0 },
        { channel_id: '40', mention_count: 2, last_message_id: '5' }, { channel_id: '50', mention_count: 0 },
    ],
    ...more,
});
const hosting = (enabled) => ({ can_host: true, enabled, den: 'Den a' });
const dens3 = (version, on, a = {}) => ({ ...list(version, status('a', { own: true, role: 'owner', ...a }), status('b'), status('c')), hosting: hosting(on) });
const stateC = later();
Object.assign(answers, {
    'GET /api/dens': dens3(1, true),
    'GET /api/dens/a/state': mine(),
    // Den b's general holds a message its member hasn't read, which the
    // page can't mark read: its history doesn't come.
    'GET /api/dens/b/state': view('b', {
        groups: [games], channels: [{ id: '10', kind: 'text', name: 'general-b', position: 0 }, { id: '12', kind: 'text', name: 'chess-b', position: 0, group_id: 'g1' }],
        read_states: [{ channel_id: '10', mention_count: 0, last_message_id: '9', message_id: '5' }, { channel_id: '12', mention_count: 0 }],
    }),
    'GET /api/dens/c/state': stateC.answer,
    'GET /api/dens/a/channels/10/messages': { messages: [] },
    'GET /api/dens/a/channels/11/messages': { messages: [] },
    'PUT /api/dens/b/channels/10/read': {},
    'DELETE /api/dens/a': {},
});

const opened = { devices: [], dens: [], settings: [] };
onOpenAddDevice((id) => opened.devices.push(id));
onOpenAddDen((start) => opened.dens.push(start));
onOpenSettings((at) => opened.settings.push(at));

test("a den's list holds its channels and its events, with no DM, no notes, no collections and no tab, and the den opens its last text channel", async () => {
    mount(h(Panes), root);
    await until(() => /general-a/.test(pane('list').textContent), "the den's list");
    const channels = pane('list').find((n) => n.localName === 'nav' && n.attributes['aria-label'] === 'Channels');
    assert.match(channels.textContent, /general-a.*random-a.*chess-a/);
    assert.ok(channels.find(has('data-events-row')), "the den's events stay in its list");
    assert.equal(findAll(pane('list'), has('role', 'tab')).length, 0, 'no tabs');
    assert.equal(pane('list').find((n) => n.attributes['aria-label'] === 'Direct messages'), null, 'no list of DMs');
    assert.equal(pane('list').find(has('data-dm-row')), null);
    assert.equal(pane('list').find(has('data-notes-row')), null, "the notes are the DMs place's");
    assert.equal(pane('list').find(has('data-collections-row')), null, "and so are the member's collections");
    assert.equal(pane('list').find((n) => n.localName === 'a' && n.attributes.href === '/'), null, 'no way Home, which the rail is');
    assert.ok(pane('list').find(has('data-den-menu')) && pane('list').find(has('data-switcher-button')));
    assert.ok(pane('list').find(has('data-tab-add', 'den')), "staff's new channel or group");
    assert.match(pane('chan').textContent, /random-a/, 'the text channel last open here, not the first');
    assert.equal(browser.path(), '/den/a');
    assert.ok(pane('side').find(button('Bo of a')) || /Bo of a/.test(pane('side').textContent), 'its members beside it');
});

test("the den's name opens Add a device, through the app's opener, and staff's + a new channel", async () => {
    click(pane('list').find(has('data-den-menu')));
    await until(() => item('device'), "the den's menu");
    assert.deepEqual(findAll(root, has('data-menu-item')).map((n) => n.textContent), ['Manage', 'Add a device', 'New channel', 'New group']);
    click(item('device'));
    assert.deepEqual(opened.devices, ['a']);
    await until(() => !item('device'), 'the menu closed');

    click(pane('list').find(has('data-tab-add', 'den')));
    await until(() => item('channel'), 'the + menu');
    click(item('channel'));
    await until(() => root.find(has('role', 'dialog')), 'the new channel dialog');
});

test('what a den keeps starts again as another den shows: its dialog, its folded groups, and the keys', async () => {
    // Fold Games in den a, which the browser keeps for that den alone.
    const fold = () => pane('list').find((n) => n.localName === 'button' && n.attributes['aria-expanded'] !== undefined && /Games/.test(n.textContent) && !n.attributes['aria-haspopup']);
    click(fold());
    await until(() => !/chess-a/.test(pane('list').textContent), 'the group folded');
    assert.equal(kept.get('DENS_FOLDED:a'), '["g1"]');

    nav().open('/den/b');
    await until(() => /general-b/.test(pane('list').textContent), 'the other den');
    assert.equal(root.find(has('role', 'dialog')), null, "the first den's dialog doesn't follow");
    assert.match(pane('list').textContent, /chess-b/, "nor its folded group, whose ID the other den's has");
    assert.equal(pane('list').find(has('data-tab-add')), null, 'a member has no +');
    click(pane('list').find(has('data-den-menu')));
    await until(() => item('manage'), "the other den's menu");
    assert.deepEqual(findAll(root, has('data-menu-item')).map((n) => n.textContent), ['Manage', 'Add a device']);

    // A den whose state isn't in has nothing the keys act on, and the den
    // before it isn't theirs any more.
    // Esc marks the channel shown read, and Alt+↓ steps to the next.
    press('Escape');
    await until(() => requests('PUT /api/dens/b/channels/10/read') === 1, 'Esc marking the channel read');
    nav().open('/den/c');
    await until(() => browser.path() === '/den/c' && got.panes.ready === false && stateC.give, 'a den on its way');
    assert.equal(item('manage'), null, "the menu left open doesn't follow either");
    press('ArrowDown', { altKey: true });
    press('Escape');
    await settle(30);
    assert.equal(browser.path(), '/den/c', 'Alt+↓ steps nowhere');
    assert.equal(requests('PUT /api/dens/b/channels/10/read'), 1, 'and Esc marks nothing read');
    stateC.give(view('c'));
    await until(() => /general-c/.test(pane('list').textContent), "the den's state");
    press('ArrowDown', { altKey: true });
    await until(() => browser.path() === '/den/c/11', "the den's next channel");

    nav().open('/den/a');
    await until(() => /general-a/.test(pane('list').textContent), 'the first den again');
    assert.equal(root.find(has('role', 'dialog')), null, 'its dialog was let go');
    assert.doesNotMatch(pane('list').textContent, /chess-a/, 'and its group is folded as the browser kept it');
});

test("the den this computer holds says so in its list's header while hosting is off, and no other den does", async () => {
    assert.equal(root.find(has('data-hosting-note')), null, 'hosting is on');
    hear({ t: 'dens', d: dens3(2, false) });
    await until(() => pane('list').find(has('data-hosting-note')), 'the note');
    const note = pane('list').find(has('data-hosting-note'));
    assert.match(note.textContent, /Members can't reach it until hosting is back on\./);
    click(note.find(button('Turn hosting on')));
    assert.deepEqual(opened.settings, [{ section: 'system', denID: '' }]);

    // Once it's exported the note says so, and leads to the same place.
    hear({ t: 'dens', d: { ...dens3(3, false), hosting: { ...hosting(false), exported: Date.UTC(2026, 9, 23, 15, 4) } } });
    await until(() => /You exported it on/.test(pane('list').find(has('data-hosting-note')).textContent), 'the note once exported');
    click(pane('list').find(has('data-hosting-note')).find(button('Open Hosting')));
    assert.deepEqual(opened.settings.at(-1), { section: 'system', denID: '' });
    assert.equal(opened.settings.length, 2);

    nav().open('/den/b');
    await until(() => /general-b/.test(pane('list').textContent), 'another den');
    assert.equal(root.find(has('data-hosting-note')), null, "a den this computer doesn't hold");
    hear({ t: 'dens', d: dens3(4, true) });
    nav().open('/den/a');
    await until(() => /general-a/.test(pane('list').textContent), 'the den again');
    assert.equal(root.find(has('data-hosting-note')), null, 'hosting back on');
});

test("a new device's notice shows in its den though another showed as it came, and Dismiss ends it", async () => {
    hear({ t: 'den', d: { den: 'b', events: [{ t: 'device.added', d: { label: 'Phone' } }] } });
    assert.doesNotMatch(pane('chan').textContent, /A new device signed in/);
    nav().open('/den/b');
    await until(() => /A new device signed in to your account here: Phone/.test(pane('chan').textContent), 'the notice');
    click(pane('chan').find(button('Dismiss')));
    await until(() => !/A new device signed in/.test(pane('chan').textContent), 'the notice gone');
    assert.equal(dens().den('b').newDevice, null);
    nav().open('/den/a');
    await until(() => /general-a/.test(pane('list').textContent), 'the first den');
});

test('a den that let this device go offers Sign in again, which opens Add a den at it, and its menu adds no device', async () => {
    hear({ t: 'dens', d: dens3(5, true, { state: 'revoked', error: 'Signed out by another device.' }) });
    await until(() => pane('chan').find(button('Sign in again')), 'the notice');
    assert.match(pane('chan').textContent, /Signed out by another device\./);
    click(pane('chan').find(button('Sign in again')));
    assert.deepEqual(opened.dens, [{ den: 'https://a.example', username: 'me', name: 'Den a' }]);
    assert.equal(browser.path(), '/den/a', 'the page stays where it is');
    click(pane('list').find(has('data-den-menu')));
    await until(() => item('manage'), "the den's menu");
    assert.deepEqual(findAll(root, has('data-menu-item')).map((n) => n.textContent), ['Manage']);
    click(item('manage'));

    click(pane('chan').find(button('Remove from this device')));
    await until(() => browser.path() === '/', 'the page at /');
    assert.equal(requests('DELETE /api/dens/a'), 1);
    assert.equal(got.panes.ready, false, 'no den shows');
});

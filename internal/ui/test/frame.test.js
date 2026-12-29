// The frame in a window wider than the phone layout: the rail, the strip
// and the panes are up from the dens list alone, each pane waits on its
// own den, and they stay, the same elements, as a den's state lands, as
// the den shown changes and in the DMs place. A den's panes read its
// state from the store, which every den's events feed.

import { answers, asked, browser, button, click, dialog, findAll, has, hear, kept, later, list, press, settle, status, until, view } from './page.js';
import made from '../../denclient/testdata/qrcodes.json';
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { h, render as mount } from 'preact';

browser.open('/den/a/11');
// The last place is where a page opened at / starts, and no other.
kept.set('DENS_LAST_PLACE', '/den/b');
const { App } = await import('../src/app.jsx');
const { dens } = await import('../src/chat/denstore.js');
const { nav } = await import('../src/core/nav.js');
const { openAddDen, openAddDevice, openExit } = await import('../src/ui/dialogs.js');
const { joinCall, leaveCall } = await import('../src/voice/voice.js');

const root = document.createElement('div');
// The page's timers end with it, so the run does.
after(() => {
    // A call left up would keep its timers, and the run, going.
    leaveCall();
    mount(null, root);
    dens().stop();
});
const pane = (name) => root.find(has('data-pane', name));
const waits = (name) => !!pane(name)?.find(has('data-pane-waiting'));
const tiles = () => findAll(root, has('data-rail-den'));
const rows = () => findAll(root, has('data-dms-row')).map((n) => n.attributes['data-dms-row']);
// The mentions a den's page marks, on a channel's row and on the phone
// layout's way to the list.
const badges = (in_) => [...new Set(findAll(in_, (n) => /\bbadge-error\b/.test(n.attributes.class || '')).map((n) => n.textContent))];
const states = (id) => asked.filter((p) => p === `GET /api/dens/${id}/state`).length;
// The frame's own elements, which a state landing or another den showing
// must leave in place.
const frame = () => [root.find(has('data-rail')), root.find(has('data-strip')), root.find(has('data-rail-dms')), ...tiles(), pane('list'), pane('chan')];
function same(before, what) {
    const now = frame();
    assert.equal(now.length, before.length, what);
    now.forEach((n, i) => assert.ok(n === before[i], `${what}: element ${i} is the one drawn before`));
}

const stateA = later();
const stateB = later();
Object.assign(answers, {
    'GET /api/status': { passwordSet: true, locked: false },
    'GET /api/dens': list(1, status('a'), status('b', { mentions: 2, unread: 1 })),
    'GET /api/dens/a/state': stateA.answer,
    'GET /api/dens/b/state': stateB.answer,
    'GET /api/dens/a/channels/11/messages': { messages: [] },
    'GET /api/dens/a/channels/10/messages': { messages: [] },
    'GET /api/dens/b/channels/10/messages': { messages: [] },
    'GET /api/dens/b/channels/40/messages': { messages: [] },
});

test('the frame draws from the dens list alone, and each pane waits on its own den', async () => {
    mount(h(App, { instance: 'test', version: 'v0' }), root);
    await until(() => root.find(has('data-frame')), 'the frame');
    assert.equal(states('a') + states('b'), 2, "each den's state is asked for");
    assert.ok(!stateA.give || !dens().den('a').loaded, 'and none is in');
    assert.deepEqual(tiles().map((n) => n.attributes['data-rail-den']), ['a', 'b'], 'a tile a den');
    assert.deepEqual(tiles().map((n) => n.attributes['aria-current']), [undefined, undefined], "which place a channel's is, only its den's state says");
    assert.deepEqual(badges(tiles()[1]), ['2'], "a tile's marks are the list's own");
    assert.ok(root.find(has('data-rail-dms')), 'the DMs slot');
    assert.ok(root.find(has('data-strip')), 'the notices strip');
    assert.ok(waits('list') && waits('chan') && waits('side'), 'a spinner a pane');
    assert.doesNotMatch(root.textContent, /general-a/);
    assert.equal(browser.path(), '/den/a/11', 'at the address it opened at, whatever the last place');
    assert.deepEqual(browser.paths(), ['/', '/den/a/11'], 'over the root, with no den between');
});

// Node prints what a failed assertion was given, in depth: a node of the
// mounted page that printed its parent would print the whole page and
// Preact's state with it, over and over, and never end.
test('a failed assertion over a node of the mounted page ends', () => {
    const node = root.find(has('data-pane', 'list'));
    assert.throws(() => assert.equal(node, null, 'given a node'), assert.AssertionError);
});

test("a den's state lands in its panes, which follow that den's events alone, and the frame stays", async () => {
    await until(() => stateA.give, "the den's state asked for");
    const before = frame();
    // What the stream says while the state is out goes on top of it.
    hear({ t: 'den', d: { den: 'a', events: [{ t: 'presence', d: { online: ['2'] } }] } });
    stateA.give(view('a'));
    await until(() => /general-a/.test(pane('list').textContent), "the den's channels");
    assert.ok(dens().den('a').online.has('2'));
    assert.ok(!waits('list') && !waits('chan') && !waits('side'));
    assert.match(pane('chan').textContent, /random-a/, 'the channel the address names');
    assert.equal(tiles()[0].attributes['aria-current'], 'page');
    same(before, "as the den's state lands");

    stateB.give(view('b'));
    await until(() => dens().den('b').view, "the other den's state");
    hear({ t: 'den', d: { den: 'b', events: [], reads: [{ channel_id: '11', mention_count: 7, last_message_id: '9' }] } });
    hear({ t: 'den', d: { den: 'a', events: [], reads: [{ channel_id: '10', mention_count: 3, last_message_id: '9' }] } });
    await until(() => badges(pane('list')).includes('3'), 'the mentions');
    assert.ok(!badges(pane('list')).includes('7'), "its own den's mentions, not the other's");
    hear({ t: 'dens', d: list(2, status('a', { name: 'Renamed' }), status('b', { mentions: 9, unread: 1 })) });
    await until(() => /Renamed/.test(pane('list').textContent), "the den's new name");
    assert.deepEqual(badges(tiles()[1]), ['9']);
    same(before, 'as events come');
});

test('another den shows in the same panes, from what the store held, with no request of its own', async () => {
    const before = frame();
    click(tiles()[1]);
    await until(() => /general-b/.test(pane('list').textContent), "the other den's channels");
    assert.equal(browser.path(), '/den/b');
    assert.doesNotMatch(root.textContent, /general-a/);
    assert.ok(badges(pane('list')).includes('7'), 'with what its events said while another den showed');
    assert.equal(states('b'), 1);
    assert.equal(states('a'), 1);
    assert.equal(tiles()[1].attributes['aria-current'], 'page');
    same(before, 'as the den shown changes');
});

test("the DMs place lists every den's DMs in the frame's list pane, and a DM shows there, in its den's panes", async () => {
    const before = frame();
    click(root.find(has('data-rail-dms')));
    await until(() => root.find(has('data-dms-list')), 'the DMs list');
    assert.equal(browser.path(), '/');
    assert.deepEqual(rows(), ['a:40', 'b:40']);
    assert.ok(root.find(has('data-no-dm')));
    assert.equal(!!pane('side'), false, 'nothing beside no conversation');
    assert.equal(root.find(has('data-rail-dms')).attributes['aria-current'], 'page');
    same(before, 'in the DMs place');

    click(root.find(has('data-dms-row', 'b:40')));
    await until(() => /Bo of b/.test(pane('chan').textContent), 'the DM');
    assert.equal(browser.path(), '/den/b/40', "a DM keeps its den's address");
    assert.ok(pane('list').find(has('data-dms-list')), 'and the DMs list beside it');
    assert.equal(root.find(has('data-rail-dms')).attributes['aria-current'], 'page', 'the slot marked, not its den');
    assert.equal(tiles()[1].attributes['aria-current'], undefined);
    assert.ok(pane('side'), "the other member's profile");
    same(before, 'with a DM open');

    // The pane's foot holds them under any list, the DMs place's too.
    hear({ t: 'relay', d: { sharing: { id: 'd1', name: 'Laptop' } } });
    await until(() => pane('list').find(has('data-relay-bar')), "Relay's bar under the DMs list");
    assert.match(pane('list').find(has('data-pane-foot')).textContent, /Sharing this computer's sound with Laptop/);
    await joinCall('a', '20', { den: 'Den a', channel: 'voice' });
    await until(() => pane('list').find(has('data-call-notice')), "the call's word, a browser here having no calls");
    assert.ok(pane('list').find(has('data-pane-foot')).find(has('data-call-notice')));
    click(pane('list').find(has('data-call-notice')).find(has('aria-label', 'Dismiss')));
    hear({ t: 'relay', d: {} });
    await until(() => !pane('list').find(has('data-relay-bar')) && !pane('list').find(has('data-call-notice')), 'both gone');
    same(before, 'as they come and go');
});

test("the list pane's foot runs under the rail and the list, and its last row is the list's own", async () => {
    const before = frame();
    const foot = () => pane('list').find(has('data-pane-foot'));
    const held = pane('list').childNodes.filter((n) => n.nodeType === 1);
    assert.ok(held.length === 2 && held[1] === foot(), 'the row of the rail and the list, then the foot');
    assert.ok(!!held[0].find(has('data-rail')) && !!held[0].find(has('data-pane-body')));
    assert.ok(!foot().find(has('data-rail')) && !pane('list').find(has('data-pane-body')).find(has('data-pane-foot')), 'under both, in neither');
    const cog = has('aria-label', 'Settings');
    const edits = () => foot().find(has('data-user-panel'))?.attributes['aria-label'];
    assert.ok(!!foot().find(cog));
    assert.match(edits(), /^Edit your profile in Den b/, "in the DMs place, the member's panel in the den of the DM open");
    click(tiles()[0]);
    await until(() => /general-a/.test(pane('list').textContent), "a den's list");
    assert.equal(edits(), 'Edit your profile', "in a den, the member's panel there");
    click(root.find(has('data-rail-dms')));
    await until(() => browser.path() === '/den/b/40' && /Bo of b/.test(pane('chan').textContent), 'the DMs place, at the DM open before');
    assert.match(edits(), /in Den b/, "the DM's den's again");
    same(before, 'through both');
});

test("a staff mute in the member's call shows wherever the call's block does: under the DMs list, and at the foot of a den's own", async () => {
    const before = frame();
    const block = () => pane('list').find(has('data-pane-foot'))?.textContent || '';
    // A browser that has calls, and has yet to give the page its
    // microphone: the call stands, joining, for as long as the test wants.
    const browsers = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    globalThis.RTCPeerConnection = class {
        close() {}
    };
    globalThis.AudioContext = class {
        resume = async () => {};
        close = async () => {};
    };
    Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'test', mediaDevices: { getUserMedia: () => new Promise(() => {}) } }, configurable: true });
    const mine = (more) => ({ channel_id: '20', members: [{ id: '1', ...more }] });
    const say = (more) => hear({ t: 'den', d: { den: 'a', events: [{ t: 'voice.state', d: { calls: [mine(more)] } }] } });
    answers['GET /api/dens/a/state'] = view('a', { call_limits: {}, calls: [mine()] });
    answers['GET /api/dens/a/channels/40/messages'] = { messages: [] };

    joinCall('a', '20', { den: 'Den a', channel: 'voice' });
    await until(() => /voice in Den a/.test(block()), 'the call under the DMs list');
    await until(() => states('a') === 2, "the call's den asked for");
    await settle(20);
    assert.doesNotMatch(block(), /Muted by staff/);
    say({ staff_muted: true });
    await settle(50);
    assert.equal(browser.path(), '/den/b/40');
    assert.match(block(), /Muted by staff: nobody hears you/, "beside another den's DM");
    click(root.find(has('data-dms-row', 'a:40')));
    await until(() => browser.path() === '/den/a/40' && /Bo of a/.test(pane('chan').textContent), "a DM of the call's den");
    assert.match(block(), /Muted by staff/, "beside a DM of the call's den");
    nav().home();
    await until(() => browser.path() === '/' && !!root.find(has('data-no-dm')), 'the DMs place');
    assert.match(block(), /Muted by staff/, 'with no conversation open');

    click(tiles()[0]);
    await until(() => /general-a/.test(pane('list').textContent), "the call's den's list");
    assert.match(pane('list').textContent, /Muted by staff: nobody hears you/, 'at the foot of its own list');
    click(tiles()[1]);
    await until(() => /general-b/.test(pane('list').textContent), "another den's list");
    assert.match(pane('list').textContent, /voice in Den a/, 'whose foot holds the call too');
    assert.match(pane('list').textContent, /Muted by staff/, 'and says it as well');

    click(root.find(has('data-rail-dms')));
    await until(() => /Muted by staff/.test(block()), 'the DMs place again');
    say({});
    await until(() => !/Muted by staff/.test(block()), 'the line gone as staff unmute them');
    assert.match(block(), /voice in Den a/, 'the call still there');
    leaveCall();
    await until(() => !/voice in Den a/.test(block()), 'the call left');
    delete globalThis.RTCPeerConnection;
    delete globalThis.AudioContext;
    Object.defineProperty(globalThis, 'navigator', browsers);

    click(root.find(has('data-dms-row', 'b:40')));
    await until(() => browser.path() === '/den/b/40' && /Bo of b/.test(pane('chan').textContent), 'the DM open before');
    same(before, 'through the call');
});

test('Add a den and Add a device open over the frame by their openers, and the list of keys by its key, and the frame stays as it was', async () => {
    const before = frame();
    const open = () => findAll(root, dialog);
    openAddDen();
    await until(() => open()[0]?.attributes['aria-label'] === 'Add a den', 'Add a den');
    same(before, 'under Add a den');
    click(open()[0].find(has('aria-label', 'Close')));
    await until(() => open().length === 0, 'Add a den closed');

    answers['GET /api/dens/a/device-code'] = { code: made.codes[2], url: 'https://a.example', username: 'me' };
    openAddDevice('a');
    await until(() => open()[0]?.find(has('data-old-way')), 'Add a device');
    assert.match(open()[0].textContent, /Renamed/, 'for the den asked for, not the one shown');
    same(before, 'under Add a device');
    click(open()[0].find(button('Close')) || open()[0].find(has('aria-label', 'Close')));
    await until(() => open().length === 0, 'Add a device closed');
    assert.equal(browser.path(), '/den/b/40', 'and the page where it was');

    assert.equal(press('/', { ctrlKey: true }), true, "the page's key, taken");
    await until(() => open().length === 1, 'the list of keys');
    same(before, 'under the list of keys');
    press('/', { ctrlKey: true });
    await until(() => open().length === 0, 'closed by its key');
});

test('Leave den asks in a dialog that names the den, works once the box is ticked, and takes the den off the page', async () => {
    const before = frame();
    const open = () => findAll(root, dialog);
    openExit('b', 'signout');
    answers['GET /api/dens/b/devices'] = { devices: [{ key_id: 'k1', label: 'Desk', current: true }], recovery_codes_left: 8 };
    await until(() => /your only device here/.test(open()[0]?.textContent || ''), 'the warning for an only device');
    assert.equal(open()[0].attributes['aria-label'], 'Sign out of Den b?');
    assert.ok(!open()[0].find(button('Sign out')).attributes.disabled);
    click(open()[0].find(button('Cancel')));
    await until(() => open().length === 0, 'closed');

    openExit('b', 'leave');
    await until(() => open()[0]?.attributes['aria-label'] === 'Leave Den b?', 'the dialog');
    assert.match(open()[0].textContent, /b\.example.*signed out on every device, and your messages stay/);
    const leave = () => open()[0].find(button('Leave den'));
    assert.ok(leave().attributes.disabled, 'not before the tick');
    const tick = open()[0].find(has('data-exit-sure'));
    tick.dispatch('change', { currentTarget: { checked: true } });
    await until(() => !leave().attributes.disabled, 'ticked');
    click(open()[0].find(button('Cancel')));
    await until(() => open().length === 0, 'closed, the den still there');
    assert.ok(!asked.some((key) => /\/leave$|^DELETE/.test(key)), 'nothing sent');
    same(before, 'under both');
});

test('a den shown that leaves the list sends the page to /, and with no den there is no frame', async () => {
    const written = kept.get('DENS_LAST_PLACE');
    assert.equal(kept.get('DENS_LAST_CONVERSATION'), '/den/b/40');
    hear({ t: 'dens', d: list(3, status('a')) });
    await until(() => browser.path() === '/', 'the page at /');
    assert.deepEqual(tiles().map((n) => n.attributes['data-rail-den']), ['a']);
    assert.deepEqual(rows(), ['a:40']);
    await settle(20);
    assert.equal(kept.get('DENS_LAST_PLACE'), written, "the page's own move isn't the member's");
    assert.equal(kept.has('DENS_LAST_CONVERSATION'), false, 'the conversation of a den that left goes');
    hear({ t: 'dens', d: list(4) });
    await until(() => !root.find(has('data-frame')), 'the frame gone');
    assert.equal(!!root.find(has('data-rail')), false);
    assert.ok(root.find(has('data-no-dens')), 'the screen that adds a den in its place');
    assert.ok(root.find((n) => n.localName === 'a' && n.attributes.href === '/settings' && n.attributes['aria-label'] === 'Settings'), "with the settings' cog");
});

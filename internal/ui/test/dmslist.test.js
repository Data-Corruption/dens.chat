// The DMs place's list, mounted over the store: every den's DMs in one
// list by their newest message, the notes' rows and the Collections row
// above them, a line for each den whose DMs it may lack, the line for a
// den whose DM recovery key this device lacks, and its foot.

import { answers, asked, browser, button, click, findAll, has, hear, later, layout, list, sent, settle, spinner, status, until, view } from './page.js';
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { h, render as mount } from 'preact';

browser.open('/');
const { DMsFoot, DMsList } = await import('../src/chat/dmsplace.jsx');
const { dens, useDensList } = await import('../src/chat/denstore.js');
const { LONG_PRESS } = await import('../src/core/touch.js');
const { onOpenLinkPicker, onOpenSettings } = await import('../src/ui/dialogs.js');
const { setVerifiedMarks } = await import('../src/core/verified.js');

const root = document.createElement('div');
after(() => {
    mount(null, root);
    dens().stop();
});

// The list as the frame holds it, under the store's list of dens.
function Page(props) {
    const listed = useDensList();
    return listed ? h(DMsList, { dens: listed.dens, open: null, ...props }) : null;
}
const draw = (props = {}) => mount(h(Page, props), root);

const rows = () => findAll(root, has('data-dms-row')).map((n) => n.attributes['data-dms-row']);
const row = (key) => root.find(has('data-dms-row', key));
const line = (id) => root.find(has('data-dms-line', id));
const lines = () => findAll(root, has('data-dms-line')).map((n) => n.attributes['data-dms-line']);
const notes = (id) => root.find(has('data-notes-row', id));
// The list's rows in the order drawn, by what each is.
const drawn = () => findAll(root.find(has('data-dms-list')), (n) => n.localName === 'li')
    .map((n) => ('data-notes-row' in n.attributes ? `notes:${n.attributes['data-notes-row']}` : 'data-collections-row' in n.attributes ? 'collections' : n.attributes['data-dms-item']));
const requests = (key) => asked.filter((k) => k === key).length;

const opened = [];
onOpenSettings((what) => opened.push(what));

// A DM's read state, with when its newest message came.
const read = (id, at, more = {}) => ({ channel_id: id, mention_count: 0, last_message_id: '5', message_id: '5', last_message_at: at, ...more });
const dm = (id, other) => ({ id, kind: 'dm', members: ['1', other] });
const people = (id) => [
    { id: '1', username: 'me', display_name: 'Me' }, { id: '2', username: 'bo', display_name: `Bo of ${id}` },
    { id: '3', username: 'cy', display_name: `Cy <i>of</i> ${id}` },
];
// Den a keeps notes and collections, and holds a DM unread and one closed;
// b, whose DM recovery key this device lacks, made no notes yet.
const viewA = view('a', {
    has_notes: true, has_collections: true, members: people('a'),
    channels: [{ id: '10', kind: 'text', name: 'general', position: 0 }, dm('40', '2'), dm('41', '3'), { id: '70', kind: 'notes', members: ['1'] }],
    read_states: [{ channel_id: '10', mention_count: 0 }, read('40', 3000, { last_message_id: '9', mention_count: 2 }), read('41', 9000, { closed: true }), { channel_id: '70', mention_count: 0 }],
});
const viewB = (more = {}) => view('b', { seal: false, has_notes: true, members: people('b'), channels: [dm('40', '3')], read_states: [read('40', 5000)], ...more });
const stateA = later();
const stateB = later();
const stateC = later();
const five = [status('a'), status('b', { seal: false }), status('c'), status('d', { state: 'revoked' }), status('e', { state: 'offline' })];
Object.assign(answers, {
    'GET /api/dens': list(1, ...five),
    'GET /api/dens/a/state': stateA.answer,
    'GET /api/dens/b/state': stateB.answer,
    'GET /api/dens/c/state': stateC.answer,
    'GET /api/dens/d/state': view('d', { state: 'revoked', has_notes: true, has_collections: true, read_states: [read('40', 99000)] }),
    'GET /api/dens/e/state': view('e', { state: 'offline', channels: [], read_states: [] }),
});

test("the list is up from the dens list alone, with a line for each den whose DMs it can't show yet", async () => {
    draw();
    await until(() => root.find(has('data-dms-list')), 'the list');
    const nav = root.find(has('data-dms-list'));
    assert.equal(nav.localName, 'nav');
    assert.equal(nav.attributes['aria-label'], 'Direct messages');
    await until(() => dens().den('e').loaded && dens().den('d').loaded, 'the states that came');
    await until(() => !line('e').find(spinner), "the offline den's line");
    assert.deepEqual(rows(), []);
    assert.deepEqual(lines(), ['a', 'b', 'c', 'd', 'e']);
    assert.ok(line('a').find(spinner) && line('b').find(spinner) && line('c').find(spinner), "a spinner and the den's name while its state is on its way");
    assert.equal(line('a').textContent, 'Den a');
    assert.equal(line('d').textContent, 'Den d: Signed out', 'a den that let this device go lists nothing the service still holds of it');
    assert.equal(line('e').textContent, "Den e isn't connected, and its DMs show once it is.");
    assert.ok(!root.find(has('data-dms-none')), 'no word of there being none while a den may hold some');
    assert.ok(!root.find(has('data-collections-row')));
    assert.ok(!root.find(has('data-notes-row')));

    assert.ok(root.find(has('data-key-needed', 'b')), "the key's line needs no state");
    assert.equal(findAll(root, has('data-key-needed')).length, 1);
    assert.ok(root.find(has('data-switcher-button')), 'the way to the switcher');
});

test("every den's DMs sort into one list by their newest message, under the notes and the Collections row", async () => {
    stateA.give(viewA);
    stateB.give(viewB());
    await until(() => rows().length === 2, 'the DMs');
    assert.deepEqual(rows(), ['b:40', 'a:40'], 'the newest first, whichever den it is in; a closed DM stays out');
    assert.deepEqual(drawn(), ['notes:a', 'collections', 'b:40', 'a:40'], "one row for every den's notes, opening the notes a made, and one row for collections");
    assert.deepEqual(lines(), ['c', 'd', 'e']);

    assert.equal(row('b:40').localName, 'button');
    assert.equal(row('b:40').find(has('data-dms-name')).textContent, 'Cy <i>of</i> b');
    assert.equal(findAll(root, (n) => n.localName === 'i').length, 0, "a member's name is text");
    assert.equal(row('b:40').find(has('data-dms-den')).textContent, 'Den b', 'its den named, with more than one joined');
    assert.equal(row('a:40').find(has('data-dms-den')).textContent, 'Den a');
    assert.equal(row('a:40').attributes['aria-label'], 'Bo of a, Den a, a.example, 2 mentions', "a den named is named with its address's host");
    assert.equal(root.find(has('data-dms-item', 'a:40')).find(has('data-dms-mentions')).textContent, '2');
    assert.ok(root.find(has('data-dms-item', 'a:40')).find(has('data-unread')));
    assert.ok(!root.find(has('data-dms-item', 'b:40')).find(has('data-unread')));
    assert.deepEqual(findAll(notes('a'), has('data-notes-den')).map((n) => `${n.attributes['data-notes-den']}:${n.textContent}`), ['a:Den a'],
        'named for the den that made them');

    click(row('b:40'));
    assert.equal(browser.path(), '/den/b/40', "a DM opens at its den's address");
    draw({ open: { den: 'a', id: '41' } });
    assert.deepEqual(rows(), ['a:41', 'b:40', 'a:40'], 'a closed DM that is open has its row');
    draw();
});

test("a den whose state didn't come says why, with a way to ask again", async () => {
    stateC.give(Promise.reject(new Error('the den is busy')));
    await until(() => !line('c').find(spinner), 'the failure');
    assert.match(line('c').textContent, /^Den c: the den is busy/);
    assert.equal(stateC.asked, 1);
    click(line('c').find(button('Try again')));
    await until(() => stateC.asked === 2, 'the state asked for again');
    stateC.give(view('c', { members: people('c'), read_states: [read('40', 1000)] }));
    await until(() => rows().length === 3, "the den's DM");
    assert.deepEqual(rows(), ['b:40', 'a:40', 'c:40']);
    assert.deepEqual(lines(), ['d', 'e']);
});

test("the line for a den whose DM recovery key this device lacks opens that den's password", () => {
    const needed = root.find(has('data-key-needed', 'b'));
    assert.match(needed.textContent, /^No DM recovery key for Den b on this device\./);
    click(needed.find(button('Enter it')));
    assert.deepEqual(opened, [{ section: 'password', denID: 'b' }]);
});

test("the notes open where a den made them, and where none did are made at the first connected den that keeps them; Collections opens a den's that has them", async () => {
    click(notes('a').find((n) => n.localName === 'button'));
    await until(() => browser.path() === '/den/a/70', "the den's notes");
    assert.equal(requests('POST /api/dens/a/notes'), 0);

    // a keeps no notes now, and b made none yet.
    answers['GET /api/dens/a/state'] = { ...viewA, has_notes: false, channels: viewA.channels.filter((c) => c.kind !== 'notes') };
    await dens().reload('a');
    await until(() => notes('b'), "b's row of notes");
    assert.equal(findAll(root, has('data-notes-row')).length, 1);
    const making = later();
    answers['POST /api/dens/b/notes'] = making.answer;
    click(notes('b').find((n) => n.localName === 'button'));
    await until(() => making.give, 'the notes asked for');
    // The member opens something else before the den answers.
    click(row('b:40'));
    assert.equal(browser.path(), '/den/b/40');
    const made = { id: '71', kind: 'notes', members: ['1'] };
    answers['GET /api/dens/b/state'] = viewB({ channels: [dm('40', '3'), made], read_states: [read('40', 5000), { channel_id: '71', mention_count: 0 }] });
    const states = requests('GET /api/dens/b/state');
    making.give(made);
    await until(() => requests('GET /api/dens/b/state') > states, "the den's state read again");
    await settle(50);
    assert.equal(browser.path(), '/den/b/40', 'the DM they opened meanwhile, not the notes');
    assert.equal(requests('POST /api/dens/b/notes'), 1);
    click(notes('b').find((n) => n.localName === 'button'));
    await until(() => browser.path() === '/den/b/71', 'the notes the den made');
    assert.equal(requests('POST /api/dens/b/notes'), 1, 'made once');
    assert.deepEqual(rows(), ['b:40', 'a:40', 'c:40'], 'the notes are no DM');
    delete answers['POST /api/dens/b/notes'];

    // a's notes again: neither has a time, so the row opens the first by its den.
    answers['GET /api/dens/a/state'] = viewA;
    await dens().reload('a');
    await until(() => notes('a'), "the row at a's notes");
    assert.deepEqual(findAll(notes('a'), has('data-notes-den')).map((n) => n.attributes['data-notes-den']), ['a', 'b']);

    click(root.find(has('data-collections-row')).find((n) => n.localName === 'button'));
    assert.equal(browser.path(), '/den/a/collections');
    assert.equal(findAll(root, has('data-collections-row')).length, 1);
});

test("a DM's count shows as a tile's does, whatever its den says", async () => {
    const count = () => root.find(has('data-dms-item', 'c:40')).find(has('data-dms-mentions'));
    hear({ t: 'den', d: { den: 'c', events: [], reads: [{ channel_id: '40', mention_count: 1234567890123, last_message_id: '9', last_message_at: 1000 }] } });
    await until(count, "the DM's count");
    assert.equal(count().textContent, '99+');
    hear({ t: 'den', d: { den: 'c', events: [], reads: [{ channel_id: '40', mention_count: 0, last_message_id: '9', last_message_at: 1000 }] } });
    await until(() => !count(), 'the count going');
});

test("a DM's ✕ closes it, the page going to / when it was open, and a failure shows under the list", async () => {
    const close = () => root.find(has('data-dms-item', 'a:40')).find(has('aria-label', 'Close the DM with Bo of a'));
    draw({ open: { den: 'a', id: '40' } });
    click(row('a:40'));
    assert.equal(browser.path(), '/den/a/40');
    click(close());
    await until(() => root.find(has('role', 'alert')), 'why it failed');
    assert.equal(root.find(has('role', 'alert')).textContent, 'no such thing');
    assert.equal(browser.path(), '/den/a/40');

    answers['POST /api/dens/a/dms/40/close'] = {};
    click(close());
    await until(() => browser.path() === '/', 'the page at /');
    assert.equal(requests('POST /api/dens/a/dms/40/close'), 2);
    assert.ok(!root.find(has('role', 'alert')));
    draw();
});

test('a close the den answers after the member opened something else leaves them where they went', async () => {
    const close = () => root.find(has('data-dms-item', 'a:40')).find(has('aria-label', 'Close the DM with Bo of a'));
    const closing = later();
    answers['POST /api/dens/a/dms/40/close'] = closing.answer;
    draw({ open: { den: 'a', id: '40' } });
    click(row('a:40'));
    assert.equal(browser.path(), '/den/a/40');
    click(close());
    await until(() => closing.give, 'the close asked for');
    click(row('b:40'));
    assert.equal(browser.path(), '/den/b/40');
    closing.give({});
    await settle(30);
    assert.equal(browser.path(), '/den/b/40', 'the DM they opened meanwhile, not /');
    answers['POST /api/dens/a/dms/40/close'] = {};
    draw();
});

test("a DM's row has the menu a text channel's has", { timeout: LONG_PRESS + 4000 }, async () => {
    const items = () => findAll(root, has('data-menu-item'));
    // A long press, a window that says yes to every media query being a
    // touch screen's.
    root.find(has('data-dms-item', 'a:40')).dispatch('pointerdown', { button: 0, clientX: 3, clientY: 4, pointerId: 1 });
    await until(() => items().length > 0, 'the menu');
    assert.deepEqual(items().map((n) => n.textContent.trim()), ['Mark as read', 'Copy link', 'Link with another account'], 'with Link, four dens being on this device');
    const head = root.find(has('data-menu-heading'));
    assert.equal(head?.find(has('data-menu-name'))?.textContent, 'Bo of a · Den a', 'with more than one den joined, whose DM it is and in which den');
    assert.equal(head?.find(has('data-menu-host'))?.textContent, 'a.example', "and the den's address's host, an element of its own");
    answers['PUT /api/dens/a/channels/40/read'] = {};
    click(items()[0]);
    await until(() => items().length === 0, 'the menu closed');
    await until(() => requests('PUT /api/dens/a/channels/40/read') === 1, 'the DM marked read');
});

test("the DMs place's row of the pane's foot holds the member's profile in the den of the DM open, which it names, and the settings' cog, and the list none", () => {
    const cog = has('aria-label', 'Settings');
    assert.ok(!root.find(cog), 'the list holds no foot of its own');
    const foot = document.createElement('div');
    const listed = dens().list().dens;
    const panel = () => foot.find(has('data-user-panel'));
    try {
        mount(h(DMsFoot, { dens: listed, open: 'b' }), foot);
        assert.match(panel().textContent, /Me.*Den b/, 'named, with more than one den joined');
        assert.equal(panel().attributes.title, 'Edit your profile in Den b (b.example)');
        mount(h(DMsFoot, { dens: listed, open: 'a' }), foot);
        assert.match(panel().textContent, /Den a/, 'another');
        mount(h(DMsFoot, { dens: listed.filter((d) => d.den_id === 'a') }), foot);
        assert.match(panel().textContent, /@me/, 'the one den alone goes unnamed');
        assert.ok(foot.find(cog), "the settings' cog");
        const was = opened.length;
        click(foot.find(cog));
        assert.equal(opened.length, was + 1, 'the cog opens the settings');
        opened.pop();
    } finally {
        mount(null, foot);
    }
});

test('with one den joined no row names it, and with no DM the list says so', async () => {
    hear({ t: 'dens', d: list(2, status('a')) });
    await until(() => rows().length === 1, "the one den's DMs");
    assert.deepEqual(drawn(), ['notes:a', 'collections', 'a:40']);
    assert.ok(!root.find(has('data-dms-den')));
    assert.ok(!root.find(has('data-notes-den')));
    assert.ok(notes('a').find(button('Notes')));
    assert.equal(row('a:40').attributes['aria-label'], 'Bo of a, 2 mentions');
    const dots = root.find(has('data-dms-item', 'a:40')).find(has('aria-label', 'Options for Bo of a'));
    click(dots);
    await until(() => root.find(has('data-pointer-menu')), "the row's menu");
    assert.ok(!root.find(has('data-menu-heading')), 'no heading with one den: the row beside it says whose it is');
    click(dots);
    await until(() => !root.find(has('data-pointer-menu')), 'the menu closed');
    // On the phone layout its sheet is titled with the member's name, in a
    // box that clips what marks stack out of its line.
    layout.wide = false;
    try {
        click(dots);
        await until(() => root.find(has('data-sheet-top')), 'the sheet');
        const title = root.find(has('data-sheet-top')).find((n) => n.localName === 'span' && n.textContent === 'Bo of a');
        assert.match(title?.attributes.class || '', /(^| )overflow-hidden( |$)/);
        assert.ok(!root.find(has('data-menu-host')), 'and no host, with one den');
        click(dots);
        await until(() => !root.find(has('data-sheet-top')), 'the sheet closed');
    } finally {
        layout.wide = true;
    }
    assert.ok(!root.find(has('data-key-needed')));
    assert.ok(!root.find(has('data-dms-none')));

    // Den e connects, with no DM in it, beside a den that let this device
    // go, which says nothing of DMs missing.
    answers['GET /api/dens/e/state'] = view('e', { channels: [], read_states: [] });
    hear({ t: 'dens', d: list(3, status('e'), status('d', { state: 'removed' })) });
    await until(() => root.find(has('data-dms-none')), 'the word that there are none');
    assert.match(root.find(has('data-dms-none')).textContent, /^No direct messages yet\./);
    assert.deepEqual(rows(), []);
    assert.deepEqual(lines(), ['d']);
    assert.equal(line('d').textContent, 'Den d: Not a member');
    assert.ok(!root.find(has('data-collections-row')), 'no den here has collections');
    assert.ok(!root.find(has('data-notes-row')));
});

// A den picks its name and can copy another's, and a member's name and
// picture a friend's: only the den's address's host tells the two rows
// apart.
test("two dens of one name are told apart by their hosts: in a row's label, on its den's name, in the key's line and in a row's menu's title", async () => {
    const twin = (id, at) => view(id, {
        has_notes: true, members: [{ id: '1', username: 'me', display_name: 'Me' }, { id: '2', username: 'bo', display_name: 'Bo' }],
        channels: [dm('40', '2'), { id: '70', kind: 'notes', members: ['1'] }], read_states: [read('40', at), { channel_id: '70', mention_count: 0 }],
    });
    answers['GET /api/dens/a/state'] = twin('a', 2000);
    answers['GET /api/dens/b/state'] = twin('b', 1000);
    hear({ t: 'dens', d: list(4, status('a', { name: 'Twin', seal: false }), status('b', { name: 'Twin', seal: false })) });
    await until(() => rows().length === 2, "the two dens' DMs");
    assert.deepEqual(rows(), ['a:40', 'b:40']);
    const said = (key) => [row(key).find(has('data-dms-name')).textContent, row(key).find(has('data-dms-den')).textContent];
    assert.deepEqual(said('a:40'), said('b:40'), 'the rows read alike');

    assert.equal(row('a:40').attributes['aria-label'], 'Bo, Twin, a.example');
    assert.equal(row('b:40').attributes['aria-label'], 'Bo, Twin, b.example');
    assert.equal(row('a:40').find(has('data-dms-den')).attributes.title, 'a.example');
    assert.equal(row('b:40').find(has('data-dms-den')).attributes.title, 'b.example');
    // One row for both dens' notes, which names each with its host.
    assert.equal(notes('a').find((n) => n.localName === 'button').attributes['aria-label'], 'Notes, Twin, a.example, Twin, b.example');
    assert.deepEqual(findAll(notes('a'), has('data-notes-den')).map((n) => [n.attributes['data-notes-den'], n.textContent, n.attributes.title]),
        [['a', 'Twin', 'a.example'], ['b', 'Twin', 'b.example']]);

    // The line that leads to entering a den's DM recovery key.
    const keyOf = (id) => root.find(has('data-key-needed', id));
    assert.equal(keyOf('a').textContent, keyOf('b').textContent, 'the two lines read alike');
    assert.equal(keyOf('a').find(has('title'))?.attributes.title, 'a.example');
    assert.equal(keyOf('b').find(has('title'))?.attributes.title, 'b.example');
    assert.equal(keyOf('a').find(has('title')).textContent, 'Twin', "on the den's name");

    // A row's menu is titled on the phone layout, where it's a sheet.
    layout.wide = false;
    try {
        for (const id of ['a', 'b']) {
            const dots = root.find(has('data-dms-item', `${id}:40`)).find(has('aria-label', 'Options for Bo'));
            click(dots);
            await until(() => root.find(has('data-sheet-top')), 'the sheet');
            assert.equal(root.find(has('data-sheet')).attributes['aria-label'], 'Options for Bo', "the menu's own name, as the checks find it");
            const top = root.find(has('data-sheet-top'));
            assert.equal(top.find(has('data-menu-name'))?.textContent, 'Bo · Twin');
            assert.equal(top.find(has('data-menu-host'))?.textContent, `${id}.example`, "the host an element of its own, under the names");
            click(dots);
            await until(() => !root.find(has('data-sheet-top')), 'the sheet closed');
        }
    } finally {
        layout.wide = true;
    }
});

// A linked person's DMs in two dens are one row: Bo is member 2 in a and
// in b, by the dens list's people.
const BO = [{ den_id: 'a', member_id: '2' }, { den_id: 'b', member_id: '2' }];
const linked = (id, at, more = {}) => view(id, {
    has_notes: true, members: people(id), identities: { 2: { verified: true } },
    channels: [dm('40', '2'), { id: '70', kind: 'notes', members: ['1'] }],
    read_states: [read('40', at), { channel_id: '70', mention_count: 0, last_message_at: at }],
    ...more,
});
const denNames = (key) => findAll(row(key), has('data-dms-den')).map((n) => [n.attributes['data-dms-den'], n.textContent, n.attributes.title]);
const marked = (key) => !!root.find(has('data-dms-item', key)).find(has('data-verified-mark'));

test("a linked person's DMs are one row, drawn from the newer, naming each den with its host, the newest first", async () => {
    setVerifiedMarks('always');
    answers['GET /api/dens/a/state'] = linked('a', 1000);
    answers['GET /api/dens/b/state'] = linked('b', 2000);
    hear({ t: 'dens', d: { ...list(5, status('a'), status('b')), people: [BO] } });
    await Promise.all([dens().reload('a'), dens().reload('b')]);
    await until(() => rows().length === 1, 'one row');
    assert.deepEqual(rows(), ['b:40'], "the newer thread's");
    assert.equal(root.find(has('data-dms-item')).attributes['data-dms-item'], 'b:40');
    assert.equal(row('b:40').attributes['data-dms-threads'], 'a:40 b:40', 'every thread, so a check finds the row by either');
    assert.equal(row('b:40').find(has('data-dms-name')).textContent, 'Bo of b', "the newest thread's account");
    assert.deepEqual(denNames('b:40'), [['b', 'Den b', 'b.example'], ['a', 'Den a', 'a.example']]);
    assert.equal(findAll(row('b:40'), (n) => n.localName === 'span' && n.textContent === 'Den b · Den a').length, 1, 'joined by a dot');
    assert.equal(row('b:40').attributes['aria-label'], 'Bo of b, Den b, b.example, Den a, a.example, verified');
    assert.ok(marked('b:40'), 'verified in each den');
    assert.deepEqual(findAll(notes('b'), has('data-notes-den')).map((n) => n.attributes['data-notes-den']), ['b', 'a'],
        "the notes' row opens b's, the newer, and names both");
    click(row('b:40'));
    assert.equal(browser.path(), '/den/b/40');
    draw({ open: { den: 'a', id: '40' } });
    assert.match(root.find(has('data-dms-item', 'b:40')).attributes.class, /(^| )bg-base-300( |$)/, "open by the other thread's address");
    draw();
});

test("a den whose name is markup, or copies the other's, reads as text beside its own host; the mark shows only where both dens' checks hold", async () => {
    hear({ t: 'dens', d: { ...list(6, status('a', { name: '<b>Twin</b>' }), status('b', { name: '<b>Twin</b>' })), people: [BO] } });
    await until(() => denNames('b:40')[0]?.[1] === '<b>Twin</b>', 'the new names');
    assert.deepEqual(denNames('b:40'), [['b', '<b>Twin</b>', 'b.example'], ['a', '<b>Twin</b>', 'a.example']]);
    assert.equal(findAll(root, (n) => n.localName === 'b').length, 0, "a den's name is text");
    assert.equal(row('b:40').attributes['aria-label'], 'Bo of b, <b>Twin</b>, b.example, <b>Twin</b>, a.example, verified');

    answers['GET /api/dens/a/state'] = linked('a', 1000, { identities: { 2: { verified: false } } });
    await dens().reload('a');
    await until(() => !marked('b:40'), 'the mark gone');
    assert.equal(row('b:40').attributes['aria-label'], 'Bo of b, <b>Twin</b>, b.example, <b>Twin</b>, a.example', "b's check says nothing of a's account");
    hear({ t: 'dens', d: { ...list(7, status('a'), status('b')), people: [BO] } });
    await until(() => denNames('b:40')[0]?.[1] === 'Den b', 'the names back');
});

test("a row's menu heads with each den and its host, and marks every thread read; its ✕ closes every thread", async () => {
    answers['GET /api/dens/a/state'] = linked('a', 1000, { read_states: [read('40', 1000, { last_message_id: '9' }), { channel_id: '70', mention_count: 0 }] });
    await dens().reload('a');
    await until(() => root.find(has('data-dms-item', 'b:40')).find(has('data-unread')), "a's thread unread");
    const dots = root.find(has('data-dms-item', 'b:40')).find(has('aria-label', 'Options for Bo of b'));
    click(dots);
    await until(() => root.find(has('data-pointer-menu')), "the row's menu");
    const head = root.find(has('data-menu-heading'));
    assert.deepEqual(findAll(head, has('data-menu-name')).map((n) => n.textContent), ['Bo of b · Den b', 'Den a']);
    assert.deepEqual(findAll(head, has('data-menu-host')).map((n) => n.textContent), ['b.example', 'a.example']);
    // Each host is drawn whole, wrapping, so a long name can't cut its end.
    assert.deepEqual(findAll(head, has('data-menu-host')).map((n) => {
        const c = n.attributes.class || '';
        return [/(^|\s)break-all(\s|$)/.test(c), /(^|\s)(truncate|text-ellipsis|max-w-\S+)(\s|$)/.test(c)];
    }), [[true, false], [true, false]]);
    answers['PUT /api/dens/a/channels/40/read'] = {};
    answers['PUT /api/dens/b/channels/40/read'] = {};
    const was = [requests('PUT /api/dens/a/channels/40/read'), requests('PUT /api/dens/b/channels/40/read')];
    click(root.find(has('data-menu-item', 'read')));
    await until(() => requests('PUT /api/dens/a/channels/40/read') > was[0] && requests('PUT /api/dens/b/channels/40/read') > was[1], 'both threads marked read');
    assert.equal(sent['PUT /api/dens/a/channels/40/read'].message_id, '9', "each den its own newest");
    await until(() => !root.find(has('data-pointer-menu')), 'the menu closed');
    // On the phone layout the sheet's top names the same.
    layout.wide = false;
    try {
        click(dots);
        await until(() => root.find(has('data-sheet-top')), 'the sheet');
        const top = root.find(has('data-sheet-top'));
        assert.deepEqual(findAll(top, has('data-menu-name')).map((n) => n.textContent), ['Bo of b · Den b', 'Den a']);
        assert.deepEqual(findAll(top, has('data-menu-host')).map((n) => n.textContent), ['b.example', 'a.example']);
        click(dots);
        await until(() => !root.find(has('data-sheet-top')), 'the sheet closed');
    } finally {
        layout.wide = true;
    }

    // One den refuses: the page stays, and says why.
    click(row('b:40'));
    assert.equal(browser.path(), '/den/b/40');
    delete answers['POST /api/dens/b/dms/40/close'];
    answers['POST /api/dens/a/dms/40/close'] = {};
    const closes = () => [requests('POST /api/dens/a/dms/40/close'), requests('POST /api/dens/b/dms/40/close')];
    const before = closes();
    const close = () => root.find(has('data-dms-item', 'b:40')).find(has('aria-label', 'Close the DM with Bo of b'));
    click(close());
    await until(() => root.find(has('role', 'alert')), 'why it failed');
    assert.deepEqual(closes(), [before[0] + 1, before[1] + 1], 'a close to each den');
    assert.equal(browser.path(), '/den/b/40');
    answers['POST /api/dens/b/dms/40/close'] = {};
    click(close());
    await until(() => browser.path() === '/', 'the page at /');
    assert.deepEqual(closes(), [before[0] + 2, before[1] + 2]);
});

test('the row comes apart as people drops the link', async () => {
    hear({ t: 'dens', d: list(8, status('a'), status('b')) });
    await until(() => rows().length === 2, 'two rows');
    assert.deepEqual(rows(), ['b:40', 'a:40']);
    assert.equal(row('a:40').attributes['data-dms-threads'], 'a:40');
    assert.deepEqual(denNames('a:40'), [['a', 'Den a', 'a.example']]);
});

test("with no notes made and no den that keeps them connected, the notes' row says why", async () => {
    const away = (id) => view(id, { state: 'offline', has_notes: true, members: people(id), channels: [dm('40', '2')], read_states: [read('40', 1000)] });
    answers['GET /api/dens/a/state'] = away('a');
    answers['GET /api/dens/b/state'] = away('b');
    hear({ t: 'dens', d: list(9, status('a', { state: 'offline' }), status('b', { state: 'offline' })) });
    await Promise.all([dens().reload('a'), dens().reload('b')]);
    await until(() => notes('a') && findAll(notes('a'), has('data-notes-den')).length === 1, "the notes' row");
    const made = requests('POST /api/dens/a/notes') + requests('POST /api/dens/b/notes');
    const path = browser.path();
    click(notes('a').find((n) => n.localName === 'button'));
    await until(() => root.find(has('role', 'alert')), 'why');
    assert.equal(root.find(has('role', 'alert')).textContent, 'No den that keeps notes is connected.');
    assert.equal(requests('POST /api/dens/a/notes') + requests('POST /api/dens/b/notes'), made);
    assert.equal(browser.path(), path);
    setVerifiedMarks('hover');
});

test("a row's menu links its member with another account, and Separate takes a row of two apart by its older thread, and one of three by den", async () => {
    const picked = [];
    const stop = onOpenLinkPicker((a) => picked.push(a));
    const items = () => findAll(root, has('data-menu-item')).map((n) => n.textContent.trim());
    const dots = (who) => root.find(has('aria-label', `Options for ${who}`));
    const menuOf = async (who) => {
        click(dots(who));
        await until(() => root.find(has('data-pointer-menu')), "the row's menu");
        return items();
    };
    const pick = async (key) => {
        click(root.find(has('data-menu-item', key)));
        await until(() => !root.find(has('data-pointer-menu')), 'the menu closed');
    };
    // separate picks Separate by its key, and gives what it posted.
    const separate = async (key) => {
        delete sent['POST /api/people/unlink'];
        await pick(key);
        await until(() => sent['POST /api/people/unlink'], 'the unlink');
        return sent['POST /api/people/unlink'];
    };
    try {
        answers['GET /api/dens/a/state'] = linked('a', 1000);
        answers['GET /api/dens/b/state'] = linked('b', 2000);
        answers['GET /api/dens/c/state'] = linked('c', 3000);
        answers['POST /api/people/unlink'] = {};
        hear({ t: 'dens', d: list(10, status('a'), status('b'), status('c')) });
        await Promise.all(['a', 'b', 'c'].map((id) => dens().reload(id)));
        await until(() => rows().length === 3, 'a row a den');
        assert.deepEqual(await menuOf('Bo of c'), ['Mark as read', 'Copy link', 'Link with another account'], 'one thread, nothing to separate');
        await pick('person');
        assert.deepEqual(picked, [{ den_id: 'c', member_id: '2' }], "the picker opened for the row's member in its den");

        hear({ t: 'dens', d: { ...list(11, status('a'), status('b'), status('c')), people: [BO] } });
        await until(() => rows().length === 2, "a's and b's threads one row");
        assert.deepEqual(await menuOf('Bo of b'), ['Mark as read', 'Copy link', 'Link with another account', 'Separate']);
        assert.deepEqual(await separate('separate:a'), { den_id: 'a', member_id: '2' }, "the older thread's account, the row being drawn from b's");
        assert.equal(rows().length, 2, 'the list left to change by itself');

        hear({ t: 'dens', d: { ...list(12, status('a'), status('b'), status('c')), people: [[...BO, { den_id: 'c', member_id: '2' }]] } });
        await until(() => rows().length === 1, 'one row of three threads');
        // A row of three has none: which den goes is picked on the card,
        // where each stands with its host.
        assert.deepEqual(await menuOf('Bo of c'), ['Mark as read', 'Copy link', 'Link with another account'], 'a row of three threads');
        await pick('person');
        assert.deepEqual(picked.at(-1), { den_id: 'c', member_id: '2' }, 'Link for the newest thread\'s account');

        // A den that takes another's name puts it in no menu.
        hear({ t: 'dens', d: { ...list(13, status('a', { name: 'Separate Den b' }), status('b', { name: 'Twin' }), status('c')), people: [BO] } });
        await until(() => rows().length === 2 && root.find(has('data-dms-den', 'a'))?.textContent === 'Separate Den b', 'the new names');
        assert.deepEqual(await menuOf('Bo of b'), ['Mark as read', 'Copy link', 'Link with another account', 'Separate']);
        await pick('link');
        hear({ t: 'dens', d: { ...list(14, status('a'), status('b'), status('c')), people: [[...BO, { den_id: 'c', member_id: '2' }]] } });
        await until(() => rows().length === 1 && root.find(has('data-dms-den', 'a'))?.textContent === 'Den a', 'the names back, and one row of three');

        // A partner who left c is their own row there, which offers no
        // Link, and a and b stay one.
        const left = people('c').map((m) => (m.id === '2' ? { ...m, left_at: 5 } : m));
        answers['GET /api/dens/c/state'] = linked('c', 3000, { members: left });
        await dens().reload('c');
        await until(() => rows().length === 2, "c's thread apart");
        assert.equal(row('c:40').attributes['data-dms-threads'], 'c:40');
        assert.equal(row('b:40').attributes['data-dms-threads'], 'a:40 b:40');
        assert.deepEqual(await menuOf('Bo of c'), ['Mark as read', 'Copy link']);
        await pick('link');

        // With one den this device is still in, there's nothing to link.
        hear({ t: 'dens', d: list(15, status('a'), status('b', { state: 'revoked' }), status('c', { state: 'removed' })) });
        await until(() => rows().length === 1, "a's row alone");
        assert.deepEqual(await menuOf('Bo of a'), ['Mark as read', 'Copy link']);
        await pick('link');
    } finally {
        stop();
    }
});

test("a Separate the service refuses says why under the list", async () => {
    delete answers['POST /api/people/unlink'];
    answers['GET /api/dens/c/state'] = linked('c', 3000);
    hear({ t: 'dens', d: { ...list(16, status('a'), status('b'), status('c')), people: [BO] } });
    await Promise.all(['a', 'b', 'c'].map((id) => dens().reload(id)));
    await until(() => rows().length === 2, 'a and b one row');
    click(root.find(has('aria-label', 'Options for Bo of b')));
    await until(() => root.find(has('data-pointer-menu')), "the row's menu");
    click(root.find(has('data-menu-item', 'separate:a')));
    await until(() => root.find(has('role', 'alert'))?.textContent === 'no such thing', "the service's line");
    assert.deepEqual(sent['POST /api/people/unlink'], { den_id: 'a', member_id: '2' });
});

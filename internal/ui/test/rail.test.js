// The rail, drawn from the dens list alone: a tile a den in the list's
// order, its icon or its name's letters, its marks, the place shown, its
// stops for Tab and the arrow keys, a tile's tip, and its menu by how its
// den stands; and Appearance's choices for it, a tile's calls and the DMs
// slot's look.

import { answers, asked, browser, click, findAll, has, kept, later, layout, list, sent, settle, status, until, view } from './page.js';
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { h, render as mount } from 'preact';

browser.open('/');
const { Rail } = await import('../src/rail.jsx');
const { SLOT_FROM, SLOT_TO, setSlot, setTileCalls, slotPaint } = await import('../src/appearance/rail.js');
const { contrast, textOn } = await import('../src/appearance/themes.js');
const { dens, useDensList } = await import('../src/chat/denstore.js');
const { forgetAll, hasDraft, setDraftText } = await import('../src/chat/drafts.js');
const { nav } = await import('../src/core/nav.js');
const { LONG_PRESS } = await import('../src/core/touch.js');
const { onOpenAddDen, onOpenAddDevice, onOpenExit, onOpenManage } = await import('../src/ui/dialogs.js');

const root = document.createElement('div');
after(() => {
    mount(null, root);
    dens().stop();
});

// The rail as the frame holds it, under the store's list.
function Page(place) {
    const listed = useDensList();
    return listed ? h(Rail, { dens: listed.dens, shown: '', dms: false, ...place }) : null;
}
const draw = (place) => mount(h(Page, place), root);

const slot = () => root.find(has('data-rail-dms'));
const add = () => root.find(has('data-rail-add'));
const tiles = () => findAll(root, has('data-rail-den'));
const tile = (id) => root.find(has('data-rail-den', id));
const part = (id, name) => tile(id).find(has(name));
const tip = () => root.find(has('data-rail-tip'));
const items = () => findAll(root, has('data-menu-item')).map((n) => n.textContent.trim());
const item = (text) => findAll(root, has('data-menu-item')).find((n) => n.textContent.trim() === text);
// The stops a Tab passes over.
const untabbed = () => [slot(), ...tiles(), add()].filter((n) => Number(n.attributes.tabIndex ?? 0) < 0)
    .map((n) => n.attributes['data-rail-den'] || ('data-rail-dms' in n.attributes ? 'dms' : 'add'));
const MOVES = ['Move up', 'Move down'];
const requests = (key) => asked.filter((k) => k === key).length;

function key(node, name) {
    let taken = false;
    node.dispatch('keydown', { key: name, preventDefault: () => { taken = true; } });
    return taken;
}

// A tile's menu opens on a long press here, a window that says yes to
// every media query being a touch screen's.
async function menuOf(id) {
    tile(id).parentNode.dispatch('pointerdown', { button: 0, clientX: 3, clientY: 4, pointerId: 1 });
    await until(() => items().length > 0, `the menu of ${id}`);
}

const opened = { addDen: [], addDevice: [], manage: [], exit: [] };
onOpenExit((what) => opened.exit.push(what));
onOpenAddDen((start) => opened.addDen.push(start));
onOpenAddDevice((id) => opened.addDevice.push(id));
onOpenManage((what) => opened.manage.push(what));

// Den a is this member's own, with an icon; b is a v1.17 den's row, which
// names no icon; c is offline, and names one in no ID's shape; d let this
// device go.
const rows = [
    status('a', { name: 'Alpha Den', icon: '77', own: true, role: 'owner', display_name: 'Me', mentions: 5, dm_mentions: 2, unread: 9, dm_unread: 2, in_calls: 2 }),
    status('b', { name: '·∙ 東京 ∙·', display_name: 'Me', unread: 3, dm_unread: 3, dm_mentions: 1 }),
    status('c', { name: 'Crew', display_name: 'Me', state: 'offline', error: 'no route to it', icon: '../../status', mentions: 1, in_calls: 4, dm_mentions: 0 }),
    status('d', { name: 'Old <b>den</b>', state: 'revoked', mentions: 4, dm_mentions: 9, unread: 20 }),
];
const stateA = later();
const stateB = later();
Object.assign(answers, {
    'GET /api/dens': list(1, ...rows),
    'GET /api/dens/a/state': stateA.answer,
    'GET /api/dens/b/state': stateB.answer,
    'GET /api/dens/c/state': later().answer,
    'GET /api/dens/d/state': later().answer,
});

test('the rail draws the slot, a tile a den in the list\'s order and Add a den, before any den\'s state is in', async () => {
    draw({ dms: true });
    await until(() => root.find(has('data-rail')), 'the rail');
    const rail = root.find(has('data-rail'));
    assert.equal(rail.localName, 'nav');
    assert.equal(rail.attributes['aria-label'], 'Dens');
    assert.ok(!dens().den('a').loaded, 'no state is in');
    assert.deepEqual(tiles().map((n) => n.attributes['data-rail-den']), ['a', 'b', 'c', 'd']);
    assert.deepEqual(tiles().map((n) => n.attributes['data-state']), ['connected', 'connected', 'offline', 'revoked']);
    assert.ok(tiles().every((n) => n.localName === 'button'));
    assert.ok(slot() && add());
    assert.equal(add().attributes['aria-label'], 'Add a den');

    assert.equal(part('a', 'data-rail-icon').attributes.src, '/api/dens/a/files/77', "an icon is the den's file, by its ID");
    assert.ok(!part('a', 'data-rail-letters'));
    // The released format: a den of before icons names none.
    assert.ok(!part('b', 'data-rail-icon'));
    assert.equal(part('b', 'data-rail-letters').textContent, '東京', "a tile with no icon shows its name's first two letters");
    assert.ok(!part('c', 'data-rail-icon'), 'what is no ID goes into no address');
    assert.equal(part('c', 'data-rail-letters').textContent, 'Cr');
    assert.equal(part('d', 'data-rail-letters').textContent, 'Ol');
    assert.equal(findAll(root, (n) => n.localName === 'b').length, 0, "a den's name is text");
});

test("a tile's marks are its channels', the DMs' count on the slot alone, and its label says them", () => {
    assert.equal(part('a', 'data-rail-mentions').textContent, '3', "the list's mentions less the DMs'");
    assert.ok(!part('a', 'data-rail-unread'), 'a count in place of the dot');
    assert.match(part('a', 'data-rail-call').textContent, /^2$/);
    assert.ok(!part('b', 'data-rail-mentions'));
    assert.ok(!part('b', 'data-rail-unread'), 'unread DMs alone mark no tile');
    assert.ok(!part('b', 'data-rail-call'));
    assert.equal(part('c', 'data-rail-mentions').textContent, '1', 'what waited as the den dropped');
    assert.ok(!part('c', 'data-rail-call'), 'its calls are from before it dropped');
    assert.ok(!part('d', 'data-rail-mentions'), 'nothing to read in a den that let this device go');
    assert.ok(!part('d', 'data-rail-unread'));
    assert.equal(slot().find(has('data-rail-count')).textContent, '3', "every den's DMs but the one's that let this device go");
    assert.equal(slot().attributes['aria-label'], 'Direct messages, 3 unread');

    assert.equal(tile('a').attributes['aria-label'], 'Alpha Den, a.example, 3 mentions, 2 in calls');
    assert.equal(tile('b').attributes['aria-label'], '·∙ 東京 ∙·, b.example');
    assert.equal(tile('c').attributes['aria-label'], 'Crew, c.example, 1 mention, Offline');
    assert.equal(tile('d').attributes['aria-label'], 'Old <b>den</b>, d.example, Signed out');
});

test("an icon that doesn't load gives way to the letters", async () => {
    part('a', 'data-rail-icon').dispatch('Error');
    await until(() => part('a', 'data-rail-letters'), 'the letters');
    assert.equal(part('a', 'data-rail-letters').textContent, 'Al');
    assert.ok(!part('a', 'data-rail-icon'));
});

test('the place shown is marked on its stop alone, and a click moves there', async () => {
    const marked = () => [slot(), ...tiles(), add()].map((n) => n.attributes['aria-current']);
    assert.deepEqual(marked(), ['page', undefined, undefined, undefined, undefined, undefined], 'the DMs place');
    draw({ shown: 'b' });
    assert.deepEqual(marked(), [undefined, undefined, 'page', undefined, undefined, undefined], "a den's");
    draw({ shown: '' });
    assert.deepEqual(marked(), [undefined, undefined, undefined, undefined, undefined, undefined], "neither, while the place isn't known");

    click(tile('c'));
    assert.equal(browser.path(), '/den/c');
    click(slot());
    await until(() => browser.path() === '/', 'the page at /');
    click(add());
    assert.deepEqual(opened.addDen, [{}], 'Add a den at its start');
});

test('every stop of the rail is a Tab stop, and the arrow keys, Home and End move along them', async () => {
    draw({ dms: true });
    assert.deepEqual(untabbed(), [], 'Tab reaches the slot, each tile and Add a den');
    draw({ shown: 'b' });
    assert.deepEqual(untabbed(), [], 'whichever place shows');

    const focused = [];
    for (const n of [slot(), ...tiles(), add()]) n.focus = () => focused.push(n);
    assert.equal(key(tile('b'), 'ArrowDown'), true, 'the key is the rail\'s');
    assert.ok(focused.length === 1 && focused[0] === tile('c'), 'the focus on the next tile');
    assert.equal(key(tile('c'), 'ArrowUp'), true);
    assert.ok(focused.at(-1) === tile('b'));
    assert.equal(key(tile('a'), 'ArrowUp'), true);
    assert.ok(focused.at(-1) === slot(), 'up from the first tile is the slot');
    key(slot(), 'ArrowUp');
    assert.ok(focused.at(-1) === slot(), 'and no further');
    key(slot(), 'End');
    assert.ok(focused.at(-1) === add(), 'End is Add a den');
    key(add(), 'ArrowDown');
    assert.ok(focused.at(-1) === add(), 'nor past the end');
    key(add(), 'Home');
    assert.ok(focused.at(-1) === slot(), 'Home is the slot');
    assert.equal(key(slot(), 'ArrowRight'), false, 'another key is left alone');
    assert.equal(key(slot(), 'a'), false);
    await settle(20);
    assert.deepEqual(untabbed(), [], 'and the keys take no stop out of Tab\'s order');
    for (const n of [slot(), ...tiles(), add()]) delete n.focus;
});

test("a tile's tip says the den's name, its host, who the member is there and how it stands, and who is in its calls once its state is in", async () => {
    const tipOf = (id) => until(() => (id ? tip()?.attributes['data-rail-tip'] === id : !tip()), id ? `the tip of ${id}` : 'no tip');
    assert.ok(!tip());
    tile('a').dispatch('pointerenter', { pointerType: 'touch' });
    await settle(20);
    assert.ok(!tip(), 'a finger has no hover');
    tile('a').dispatch('pointerenter', { pointerType: 'mouse' });
    await tipOf('a');
    assert.equal(tip().attributes.role, 'tooltip');
    assert.equal(tile('a').attributes['aria-describedby'], tip().attributes.id);
    assert.equal(tile('b').attributes['aria-describedby'], undefined);
    const lines = () => tip().childNodes.filter((n) => n.nodeType === 1).map((n) => n.textContent);
    assert.deepEqual(lines(), ['Alpha Den', 'a.example', 'Signed in as Me · Owner · Hosted here']);

    await until(() => stateA.give, "the den's state asked for");
    stateA.give(view('a', {
        read_all: true,
        channels: [{ id: '10', kind: 'text', name: 'general', position: 0 }, { id: '20', kind: 'voice', name: 'Lounge', position: 1 }, { id: '21', kind: 'voice', name: 'Empty', position: 2 }],
        read_states: [{ channel_id: '10', mention_count: 0 }],
        calls: [{ channel_id: '20', members: [{ id: '2' }, { id: '9' }] }, { channel_id: '21', members: [] }],
    }));
    await until(() => lines().length === 4, "the den's call");
    assert.equal(lines()[3], 'Lounge: Bo of a, Someone');

    tile('a').dispatch('pointerleave');
    await tipOf('');
    assert.equal(tile('a').attributes['aria-describedby'], undefined);

    tile('c').dispatch('pointerenter', { pointerType: 'mouse' });
    await tipOf('c');
    assert.deepEqual(lines(), ['Crew', 'c.example', 'Signed in as Me · Member', 'no route to it'], 'why a den is not connected');
    tile('c').dispatch('pointerleave');
    tile('d').dispatch('pointerenter', { pointerType: 'mouse' });
    await tipOf('d');
    assert.deepEqual(lines(), ['Old <b>den</b>', 'd.example', '@me', 'Signed out']);
    tile('d').dispatch('pointerleave');
    await tipOf('');

    // The keyboard's focus shows it as the pointer does; a click's focus
    // doesn't.
    const b = tile('b');
    b.dispatch('Focus', { currentTarget: b });
    await settle(20);
    assert.ok(!tip());
    b.matches = (what) => what === ':focus-visible';
    b.dispatch('Focus', { currentTarget: b });
    await tipOf('b');
    b.dispatch('Blur');
    await tipOf('');
    delete b.matches;
});

test("a tile's menu holds what its den takes, under the words its name's menu has", { timeout: 4 * (LONG_PRESS + 2000) }, async () => {
    await menuOf('a');
    assert.deepEqual(items(), ['Mark all as read', 'Manage', 'Add a device', ...MOVES], 'a den whose state says it marks all read');
    assert.equal(item('Mark all as read').attributes.disabled, undefined);
    assert.ok(!tip(), 'no tip under a menu');
    click(item('Manage'));
    await until(() => items().length === 0, 'the menu closed');
    assert.deepEqual(opened.manage, [{ denID: 'a', section: '' }]);

    await menuOf('b');
    assert.deepEqual(items(), ['Manage', 'Add a device', ...MOVES, 'Sign out', 'Leave den'], 'a den whose state is not in, or does not mark all read');
    click(item('Add a device'));
    await until(() => items().length === 0, 'the menu closed');
    assert.deepEqual(opened.addDevice, ['b']);

    await menuOf('d');
    assert.deepEqual(items(), [...MOVES, 'Sign in again', 'Remove from this device'], 'a den that signed this device out');
    click(item('Sign in again'));
    await until(() => items().length === 0, 'the menu closed');
    assert.deepEqual(opened.addDen.at(-1), { den: 'https://d.example', username: 'me', name: 'Old <b>den</b>' });

    // A pick that fails says why in the tile's tip.
    await menuOf('a');
    click(item('Mark all as read'));
    await until(() => tip(), 'why it failed');
    assert.equal(requests('POST /api/dens/a/read'), 1);
    assert.equal(tip().attributes['data-rail-tip'], 'a');
    assert.equal(tip().find(has('role', 'alert')).textContent, 'no such thing');
    root.find(has('data-rail')).dispatch('pointerdown', {});
    await until(() => !tip(), 'gone at the next press');
});

test('a den this device was removed from has only the way out, which asks the service and then for the list', { timeout: LONG_PRESS + 4000 }, async () => {
    answers['GET /api/dens'] = list(2, rows[0], rows[1], rows[2], { ...rows[3], state: 'removed' });
    dens().refresh();
    await until(() => tile('d').attributes['data-state'] === 'removed', 'the list');
    assert.equal(tile('d').attributes['aria-label'], 'Old <b>den</b>, d.example, Not a member');
    await menuOf('d');
    assert.deepEqual(items(), [...MOVES, 'Remove from this device']);
    // What the member was writing in another den stays; the den's own
    // goes with it, once the service took it off.
    setDraftText('a', '1', 'kept');
    setDraftText('d', '1', 'gone with its den');
    answers['DELETE /api/dens/d'] = {};
    answers['GET /api/dens'] = list(3, rows[0], rows[1], rows[2]);
    click(item('Remove from this device'));
    await until(() => tiles().length === 3, 'the den gone from the rail');
    assert.equal(requests('DELETE /api/dens/d'), 1);
    assert.deepEqual(tiles().map((n) => n.attributes['data-rail-den']), ['a', 'b', 'c']);
    assert.deepEqual([hasDraft('a', '1'), hasDraft('d', '1')], [true, false], "the removed den's draft alone went");
    forgetAll();
});

const lined = (n) => n.childNodes.filter((c) => c.nodeType === 1);
const clips = (n) => /(^| )overflow-hidden( |$)/.test(n.attributes.class || '');
const escape = (n) => n.dispatch('keydown', { key: 'Escape', preventDefault() {}, stopPropagation() {} });

// Whatever a menu's test found, the next starts with none open. A menu
// hears Escape itself; a sheet is a layer, which the page's Escape closes
// once the sheet's effect has made it one.
async function shut() {
    await until(() => {
        if (items().length === 0) return true;
        const menu = root.find(has('data-pointer-menu'));
        if (menu) escape(menu);
        else nav().escape();
        return false;
    }, 'the menu closed');
}

// A den picks its name and can copy another's, and on a touch screen no
// tip shows: the menu that manages a den or takes it off this device says
// which den by its address's host.
test("a tile's menu is headed by its den's name and its address's host", { timeout: LONG_PRESS + 4000 }, async () => {
    await menuOf('b');
    try {
        const menu = root.find(has('data-pointer-menu'));
        assert.equal(menu.attributes['aria-label'], 'Options for ·∙ 東京 ∙·', "the menu's own name, as the checks find it");
        const heading = menu.find(has('data-menu-heading'));
        assert.ok(heading, 'a heading in the menu');
        assert.equal(heading.localName, 'li');
        assert.equal(heading.attributes.role, 'presentation', 'no item of the menu');
        assert.ok(menu.childNodes[0] === heading, 'above the items');
        assert.deepEqual(lined(heading).map((n) => n.textContent), ['·∙ 東京 ∙·', 'b.example'], 'the name, and the host an element of its own');
        assert.equal(heading.find(has('data-menu-name'))?.textContent, '·∙ 東京 ∙·');
        assert.equal(heading.find(has('data-menu-host'))?.textContent, 'b.example');
        assert.match(lined(heading)[1].attributes.class, /(^| )break-all( |$)/, 'a long host wraps');
        assert.equal(lined(heading).every(clips), true, "each line clips to its own box, as the tip's do");
        assert.deepEqual(items(), ['Manage', 'Add a device', ...MOVES, 'Sign out', 'Leave den'], 'the heading is none of the items');
    } finally {
        await shut();
    }
});

// One string of the name and the host would let a den's name write a host
// of its choosing ahead of the real one.
test("on the phone layout a tile's menu is a sheet whose title holds the host in an element of its own, whatever the den's name says", { timeout: LONG_PRESS + 4000 }, async () => {
    const name = 'Friends · friends.example';
    answers['GET /api/dens'] = list(4, rows[0], rows[1], rows[2], status('f', { name, url: 'https://den.evil.example', display_name: 'Me' }));
    dens().refresh();
    await until(() => tile('f'), 'the den that names a host');
    layout.wide = false;
    try {
        await menuOf('f');
        const top = root.find(has('data-sheet-top'));
        assert.ok(top, 'a sheet');
        assert.equal(root.find(has('data-sheet')).attributes['aria-label'], `Options for ${name}`);
        assert.equal(top.find(has('data-menu-host'))?.textContent, 'den.evil.example', "the host's element reads the den's address's host alone");
        assert.equal(top.find(has('data-menu-name'))?.textContent, name);
        assert.equal(findAll(top, (n) => /den\.evil\.example/.test(n.textContent) && /Friends/.test(n.textContent) && n.childNodes.every((c) => c.nodeType === 3)).length, 0,
            'no one element holds both');
        assert.equal(clips(top.find(has('data-menu-name'))) && clips(top.find(has('data-menu-host'))), true, 'each line clips to its own box');
        assert.match(top.find(has('data-menu-host')).attributes.class, /(^| )break-all( |$)/, 'a long host wraps');
    } finally {
        layout.wide = true;
        await shut();
    }
});

test("a den's name of marks stays in its own line of the tip, whose lines still wrap", async () => {
    const marks = `Z${'\u0301'.repeat(31)}`;
    answers['GET /api/dens'] = list(5, rows[0], rows[1], rows[2], status('z', { name: marks, display_name: 'Me' }));
    dens().refresh();
    await until(() => tile('z'), 'the den of marks');
    tile('z').dispatch('pointerenter', { pointerType: 'mouse' });
    await until(() => tip()?.attributes['data-rail-tip'] === 'z', 'its tip');
    const [name, host] = lined(tip());
    assert.equal(name.textContent, marks, 'the name as the den wrote it');
    assert.equal(host.textContent, 'z.example');
    assert.equal(clips(name), true, "the name's line clips what stacks out of it");
    assert.equal(clips(host), true, "and the host's, under it");
    assert.match(host.attributes.class, /(^| )break-all( |$)/, 'a long host wraps rather than being cut');
    tile('z').dispatch('pointerleave');

    // A call's line clips too, and wraps its names.
    tile('a').dispatch('pointerenter', { pointerType: 'mouse' });
    await until(() => tip()?.attributes['data-rail-tip'] === 'a', "the first den's tip");
    assert.equal(lined(tip()).every(clips), true, 'every line of a tip');
    const call = lined(tip())[3];
    assert.equal(call.textContent, 'Lounge: Bo of a, Someone');
    assert.match(call.attributes.class, /(^| )break-words( |$)/);
    tile('a').dispatch('pointerleave');
    await until(() => !tip(), 'no tip');
});

// The slot's mark is the D the shell carries, alone and in the text's
// colour: a picture would be the mark's own colours, louder than a tile.
// Nothing else is drawn over the slot's face, where its rings are, and no
// style attribute, which the page's policy would refuse.
test("the DMs slot draws the mark's D alone, in the rail's head, its rings inside its face, and a message's icon where the shell carries no D", async () => {
    const drawn = () => {
        const mark = slot().find(has('data-mark'));
        return {
            mark: mark?.attributes['data-mark'],
            inked: mark?.attributes.class.split(' ').includes('fill-current'),
            drawn: mark ? findAll(mark, (n) => n !== mark).map((n) => `${n.localName} ${n.attributes.d || ''}`.trim()) : [],
            styled: findAll(slot(), has('style')).length,
            img: findAll(slot(), (n) => n.localName === 'img').length,
        };
    };
    draw({ dms: true });
    await settle();
    assert.deepEqual(drawn(), { mark: undefined, inked: undefined, drawn: [], styled: 0, img: 0 }, 'no D in the shell');

    const was = document.getElementById;
    document.getElementById = (id) => (id === 'app' ? { dataset: { mark: 'data:image/svg+xml,<svg/>', markD: 'M1 2h3z' } } : null);
    try {
        draw({ dms: false });
        await settle();
        assert.deepEqual(drawn(), { mark: 'glyph', inked: true, drawn: ['path M1 2h3z'], styled: 0, img: 0 });
        // The ring of the place shown is inside the face: the head leaves
        // 4 pixels over the slot, and the keyboard's outline needs them.
        const face = () => slot().find(has('data-mark')).parentNode.attributes.class.split(' ');
        assert.ok(!face().includes('ring-primary'), 'another place');
        draw({ dms: true });
        await settle();
        assert.deepEqual(['ring-2', 'ring-inset', 'ring-primary'].filter((c) => !face().includes(c)), [], 'the DMs place');
    } finally {
        document.getElementById = was;
        draw({ dms: false });
        await settle();
    }

    // The slot stands in the rail's head, the first thing in the rail,
    // and each stop's outline stands off it by one measure, never two.
    const rail = root.find(has('data-rail'));
    const first = rail.childNodes.find((n) => n.nodeType === 1);
    assert.equal('data-rail-head' in first.attributes && !!first.find(has('data-rail-dms')), true);
    assert.equal(first.attributes.class.split(' ').includes('rail-head'), true);
    const off = (n) => n.attributes.class.split(' ').filter((c) => c.startsWith('focus-visible:outline-offset-')).join();
    assert.equal(off(slot()), 'focus-visible:outline-offset-2');
    assert.deepEqual([...new Set([...tiles(), add()].map(off))], ['focus-visible:outline-offset-4']);
});

test('with Call count on den icons off a tile shows no count of its calls, and its label and its tip still say them', async () => {
    draw({ dms: false });
    await settle();
    assert.match(part('a', 'data-rail-call').textContent, /^2$/, 'on until the member turns it off');
    setTileCalls(false);
    try {
        await until(() => !part('a', 'data-rail-call'), 'the count gone');
        assert.equal(kept.get('DENS_TILE_CALLS'), 'off');
        assert.equal(tile('a').attributes['aria-label'], 'Alpha Den, a.example, 3 mentions, 2 in calls', "a screen reader's words are no mark");
        assert.equal(part('a', 'data-rail-mentions').textContent, '3', 'its other marks stay');
        tile('a').dispatch('pointerenter', { pointerType: 'mouse' });
        await until(() => tip()?.attributes['data-rail-tip'] === 'a', 'its tip');
        assert.ok(lined(tip()).some((n) => n.textContent === 'Lounge: Bo of a, Someone'), 'who is in its call');
        tile('a').dispatch('pointerleave');
        await until(() => !tip(), 'no tip');
    } finally {
        setTileCalls(true);
    }
    await until(() => part('a', 'data-rail-call'), 'the count back');
    assert.equal(kept.has('DENS_TILE_CALLS'), false, 'on is nothing kept');
});

test("the slot's paint is nothing for the theme's colours, the mark's for Dens's, and for the member's two a sign that reads on the worse of them", () => {
    const MARK = 'linear-gradient(135deg, #ff4f9a, #8b5cf6 55%, #3b6cf6)';
    for (const theme of [{ colors: 'theme', from: '#112233', to: '#445566' }, {}, null, undefined, 'own', ['own'], { colors: 'Own' }]) assert.equal(slotPaint(theme), null, JSON.stringify(theme));
    assert.deepEqual(slotPaint({ colors: 'dens', from: '#112233', to: '#445566' }), { ground: MARK, ink: '#ffffff' }, "the mark's three, and its D's white");
    for (const [from, to] of [['#ffd000', '#ff0000'], ['#000000', '#101010'], ['#ffffff', '#eeeeee'], ['#ff4f9a', '#3b6cf6'], ['#000000', '#ffffff']]) {
        const { ground, ink } = slotPaint({ colors: 'own', from, to });
        assert.equal(ground, `linear-gradient(135deg, ${from}, ${to})`);
        const worst = (c) => Math.min(contrast(c, from), contrast(c, to));
        assert.ok([textOn(from), textOn(to)].includes(ink) && worst(ink) >= Math.max(worst(textOn(from)), worst(textOn(to))), `${from} to ${to}`);
    }
    assert.ok(contrast(slotPaint({ colors: 'own', from: '#ffd000', to: '#ff0000' }).ink, '#ffd000') > 7, 'a dark sign on yellow');
    assert.ok(contrast(slotPaint({ colors: 'own', from: '#000000', to: '#101010' }).ink, '#101010') > 7, 'a light one on black');
    // Nothing but a colour as the page writes one reaches the ground.
    for (const not of ['red', '#12345', '#ABCDEF', 'url(//x)', '#112233;color:red', '#112233) , url(//x', 7, null, ['#112233']]) {
        assert.equal(slotPaint({ colors: 'own', from: not, to: not }).ground, `linear-gradient(135deg, ${SLOT_FROM}, ${SLOT_TO})`, JSON.stringify(not));
    }
});

test("the DMs slot wears Dens's colours or the member's two, says its look, and still shows its count and the place open", async () => {
    const face = () => slot().childNodes[0];
    const look = () => [slot().attributes['data-slot-colors'], slot().attributes['data-slot-sign'], face().style.backgroundImage || '', face().style.color || ''];
    const rings = () => face().attributes.class.split(' ').filter((c) => /ring/.test(c));
    const HOVER = ['group-hover:ring-2', 'group-hover:ring-inset', 'group-hover:ring-base-content/30'];
    draw({ dms: false });
    await settle();
    assert.deepEqual(look(), ['theme', 'message', '', ''], 'what it shows: no D in this shell');
    const was = document.getElementById;
    document.getElementById = (id) => (id === 'app' ? { dataset: { markD: 'M1 2h3z' } } : null);
    try {
        setSlot({ sign: 'd' });
        await until(() => slot().attributes['data-slot-sign'] === 'd', 'the D');
        assert.deepEqual(look(), ['theme', 'd', '', '']);

        setSlot({ colors: 'dens' });
        await until(() => slot().attributes['data-slot-colors'] === 'dens', "Dens's colours");
        assert.deepEqual(look(), ['dens', 'd', 'linear-gradient(135deg, #ff4f9a, #8b5cf6 55%, #3b6cf6)', '#ffffff']);
        assert.ok(face().childNodes[0].attributes['data-mark'] === 'glyph' && face().childNodes.length === 1, 'the D alone on the face, which carries the colours itself');
        assert.equal(slot().find(has('data-rail-count')).textContent, '3', 'its count');
        assert.equal(slot().attributes['aria-label'], 'Direct messages, 3 unread');
        assert.deepEqual(rings(), HOVER, 'another place');
        // The ring of the place shown, over a ring of the rail's ground.
        draw({ dms: true });
        await settle();
        assert.deepEqual(rings(), ['inset-ring-2', 'inset-ring-primary', 'ring-4', 'ring-inset', 'ring-base-200']);
        assert.equal(slot().attributes['aria-current'], 'page');

        setSlot({ colors: 'own', from: '#ffd000', to: '#ff0000', sign: 'message' });
        await until(() => slot().attributes['data-slot-colors'] === 'own', "the member's colours");
        const [, sign, ground, ink] = look();
        assert.deepEqual([sign, ground], ['message', 'linear-gradient(135deg, #ffd000, #ff0000)']);
        assert.ok(contrast(ink, '#ffd000') >= 3 && contrast(ink, '#ff0000') >= 3, `the sign reads on both: ${ink}`);
        assert.equal(slot().find(has('data-mark')), null);
        const icon = face().childNodes[0];
        assert.equal(icon.localName, 'svg');
        assert.deepEqual(['h-6', 'w-6', 'fill-current'].filter((c) => !icon.attributes.class.split(' ').includes(c)), [], 'a message, filled, inside the round');

        // What the browser kept that is no look reaches no style. Any
        // choice kept has the rail read its own again.
        kept.set('DENS_DMS_SLOT', '{"colors":"own","from":"red;background:url(//x)","to":"#12345","sign":"<svg>"}');
        setTileCalls(true);
        await until(() => slot().attributes['data-slot-sign'] === 'd', 'what was kept, read');
        assert.deepEqual(look().slice(0, 3), ['own', 'd', `linear-gradient(135deg, ${SLOT_FROM}, ${SLOT_TO})`], 'each part as it starts');
        kept.set('DENS_DMS_SLOT', '<script>');
        setTileCalls(true);
        await until(() => slot().attributes['data-slot-colors'] === 'theme', 'the theme');
        assert.deepEqual(look(), ['theme', 'd', '', '']);
        assert.deepEqual(rings(), ['ring-2', 'ring-inset', 'ring-primary']);
    } finally {
        document.getElementById = was;
        setSlot({ colors: 'theme', from: SLOT_FROM, to: SLOT_TO, sign: 'd' });
        draw({ dms: false });
        await settle();
    }
});

test("a tile's menu moves it and opens the ways out, and the list comes back in the new order", { timeout: 4 * (LONG_PRESS + 2000) }, async () => {
    answers['GET /api/dens'] = list(20, rows[0], rows[1], rows[2]);
    dens().refresh();
    const order = () => tiles().map((n) => n.attributes['data-rail-den']);
    await until(() => order().join() === 'a,b,c', 'the three');
    await menuOf('a');
    assert.equal(!!item('Move up').attributes.disabled, true, 'the first has nowhere up to go');
    answers['POST /api/dens/order'] = {};
    answers['GET /api/dens'] = list(21, rows[1], rows[0], rows[2]);
    click(item('Move down'));
    await until(() => order().join() === 'b,a,c', 'the order the service gives');
    assert.deepEqual(sent['POST /api/dens/order'], { dens: ['b', 'a', 'c'] });
    await shut();
    await menuOf('b');
    click(item('Sign out'));
    await shut();
    await menuOf('b');
    click(item('Leave den'));
    await shut();
    assert.deepEqual(opened.exit, [{ denID: 'b', way: 'signout' }, { denID: 'b', way: 'leave' }]);
});

// The layers that are modal, each drawn in a page with a rail beside the
// pane it opens in: a sheet, the switcher, the settings' and Manage's
// frame, comparing, the viewer, What's new and the room's sheet take the
// focus as they open, each on what it chooses, with the page behind them
// inert, and give it back to what opened them as the member closes them;
// of two the one on top holds it, and a sheet's row may open a dialog as
// the sheet closes.

import { answers, browser, click, dialog, findAll, has, later, layout, list, press, rooted, settle, status, until, view } from './page.js';
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { h, render as mount } from 'preact';
import { useState } from 'preact/hooks';

browser.open('/den/a');
const body = rooted();
globalThis.ResizeObserver = class {
    observe() {}
    disconnect() {}
};
globalThis.window.devicePixelRatio = 1;
// A sheet looks for its first row, which dom.js finds none of.
const proto = Object.getPrototypeOf(document.createElement('div'));
const asked = proto.querySelector;
proto.querySelector = function querySelector(selector) {
    if (selector !== '[role^="menuitem"]:not(:disabled)') return asked.call(this, selector);
    return findAll(this, (n) => n !== this && /^menuitem/.test(n.attributes.role || '') && !('disabled' in n.attributes))[0] || null;
};

const { listenForFocus } = await import('../src/core/focus.js');
const { nav, useLayer } = await import('../src/core/nav.js');
const { Sheet, SheetRow } = await import('../src/ui/sheet.jsx');
const { MenuButton } = await import('../src/ui/menus.jsx');
const { Switcher } = await import('../src/ui/switcher.jsx');
const { SectionsFrame } = await import('../src/pages.jsx');
const { SettingsDialog } = await import('../src/settings.jsx');
const { ManageDialog } = await import('../src/manageden.jsx');
const { Compare } = await import('../src/private/compare.jsx');
const { Viewer } = await import('../src/chat/files.jsx');
const { WhatsNew } = await import('../src/whatsnew.jsx');
const { RoomSheet } = await import('../src/voice/roomview.jsx');
const { GroupDialog } = await import('../src/manage.jsx');

// Escape closes the layer on top, as the app has the window hear it.
listenForFocus(window, () => nav().escape());

const members = [
    { id: '1', username: 'me', display_name: 'Me', role: 'owner', joined_at: 10 },
    { id: '2', username: 'bo', display_name: 'Bo', role: 'member', joined_at: 20, role_ids: [] },
];
const owned = { limits: { file_size: 8 << 20, member_storage: 2 ** 30, den_storage: 2 ** 30 }, call_limits: { members: 8, callers: 8, shares: 2, share_viewers: 8, share_bitrate: 4e6, share_height: 1080, share_fps: 30 } };
Object.assign(answers, {
    'GET /api/dens': list(1, status('a', { role: 'owner' })),
    'GET /api/dens/a/state': view('a', { role: 'owner', has_roles: true, roles: [{ id: '11', name: 'Raiders' }], members, ...owned }),
    'GET /api/settings': { logLevel: 'info', logLevels: ['info'], cacheUsed: 0, cacheLimit: 1 << 30 },
    'GET /api/whatsnew': { current: 'v1.0.0', releases: [{ version: 'v1.0.0', date: '2026-10-13', sections: [{ title: 'Added', items: ['Initial release.'] }] }] },
});

// The page: a rail beside a pane, and in the pane what opens a layer, a
// list, and the layer itself, drawn where it was opened.
const root = body.appendChild(document.createElement('div'));
after(() => mount(null, root));
function Page({ layer }) {
    return h('div', null,
        h('nav', { 'data-rail': '' }),
        h('section', { 'data-pane': '' }, h('button', { 'data-opener': '' }, 'Open'), h('div', { 'data-list': '' }), layer));
}
const rail = () => root.find(has('data-rail'));
const opener = () => root.find(has('data-opener'));
const rows = () => root.find(has('data-list'));
// The layer's outermost element: what the pane holds after its list.
const layerOf = () => root.find(has('data-pane')).childNodes[2] || null;
const focused = () => document.activeElement;
// behind says whether n is inert, by itself or by what holds it.
const behind = (n) => {
    for (let at = n; at; at = at.parentNode) if (at.inert === true) return true;
    return false;
};

// draw shows the page with a layer open in it, or none. A browser takes
// the focus off an element as it leaves the page, to the body.
async function draw(layer = null) {
    mount(h(Page, { layer }), root);
    if (!focused()?.isConnected) document.activeElement = body;
    await settle(30);
}
// opened draws a layer as the member opens it from the pane's button,
// and checks it holds the focus over an inert page.
async function opened(layer) {
    await draw();
    opener().focus();
    await draw(layer);
    const el = layerOf();
    assert.ok(el, 'the layer drawn');
    assert.ok(el.contains(focused()), 'the focus is in the layer');
    assert.ok(rail().inert && opener().inert && rows().inert, 'the page behind it is inert');
    assert.ok(!behind(el), 'and the layer is not');
    return el;
}
// closed takes the layer away, as the page does, and checks the focus is
// back on what opened it, with nothing left inert.
async function closed() {
    await draw();
    assert.ok(focused() === opener(), 'the focus back on what opened it');
    assert.ok(!rail().inert && !opener().inert && !rows().inert, 'nothing left inert');
    assert.equal(press('Escape'), false, 'and no layer left for Escape');
}

test('a sheet starts on its first row, and closes on Escape and on Tab from a row', async () => {
    let shut = 0;
    const sheet = h(Sheet, { label: 'Options', onClose: () => shut++ },
        h(SheetRow, { item: 'one', onClick() {} }, 'One'), h(SheetRow, { item: 'two', onClick() {} }, 'Two'));
    const el = await opened(sheet);
    assert.ok(focused() === el.find(has('data-menu-item', 'one')), 'the focus on its first row');
    assert.equal(press('Escape'), true);
    assert.equal(shut, 1);
    const panel = el.find(has('data-sheet'));
    panel.dispatch('keydown', { key: 'Tab', preventDefault() {}, stopPropagation() {} });
    assert.equal(shut, 2);
    assert.equal(panel.listeners.keydown && (panel.dispatch('keydown', { key: 'Escape', preventDefault() {}, stopPropagation() {} }), shut), 2,
        'its own keys leave Escape to the window');
    await closed();
});

test('the switcher starts in its box, and Escape closes it', async () => {
    let shut = 0;
    const el = await opened(h(Switcher, { onClose: () => shut++ }));
    assert.ok(focused() === el.find((n) => n.localName === 'input'), 'the focus in its box');
    assert.equal(el.find(dialog).attributes['data-switcher'], '');
    assert.equal(press('Escape'), true);
    assert.equal(shut, 1);
    await closed();
});

// Framed draws the settings' and Manage's frame as they do, in a layer of
// its opener's.
function Framed({ narrow = false, full = false }) {
    const layer = useLayer(() => {});
    return h(SectionsFrame, {
        label: 'Things', title: 'Things', groups: [['', [['one', 'One'], ['two', 'Two']]]], at: 'one', narrow, full, layer, onPick() {}, onList() {}, onClose() {},
    }, 'the panel');
}

test('the frame of sections holds the focus in each of its shapes, on one element as it changes shape', async () => {
    const el = await opened(h(Framed, {}));
    assert.equal(el.attributes.role, undefined, 'a card over the page: its backdrop is outermost');
    assert.ok(focused() === el.find(dialog), 'the card takes the focus');
    await draw(h(Framed, { full: true }));
    assert.ok(layerOf() === el, 'the same element, as the section takes the window');
    assert.equal(el.attributes.role, 'dialog');
    assert.ok(rail().inert && opener().inert, 'the page still behind it');
    await draw(h(Framed, { narrow: true }));
    assert.ok(layerOf() === el, 'and as the phone layout draws it');
    // The member closes it: a layer closed under them gives no focus back.
    press('Escape');
    await closed();

    // Opened as the phone layout draws it, the frame is the dialog.
    const phone = await opened(h(Framed, { narrow: true }));
    assert.ok(focused() === phone, 'the frame takes the focus');
    press('Escape');
    await closed();
});

test('the settings hold the focus, and Escape closes them', async () => {
    let shut = 0;
    const el = await opened(h(SettingsDialog, {
        section: 'chat', denID: '', onSection() {}, onClose: () => shut++, navigate() {}, instance: 'test', version: 'v0', pair: '', status: {},
    }));
    assert.ok(focused() === el.find(dialog), 'the card takes the focus');
    assert.equal(el.find(dialog).attributes['aria-label'], 'Settings');
    assert.equal(press('Escape'), true);
    assert.equal(shut, 1);
    await closed();
});

test("Manage holds the focus from its first draw, before its den is in, and a member's roles over it hold it in turn", async () => {
    const dens = later();
    answers['GET /api/dens'] = dens.answer;
    let shut = 0;
    const el = await opened(h(ManageDialog, { denID: 'a', section: 'members', onSection() {}, onClose: () => shut++ }));
    assert.equal(el.find(dialog).attributes['aria-label'], 'Manage', 'the frame while the den loads');
    dens.give(list(1, status('a', { role: 'owner' })));
    answers['GET /api/dens'] = list(1, status('a', { role: 'owner' }));
    await until(() => root.find(has('data-member-menu', 'bo')), "the den's members");
    assert.ok(layerOf() === el, 'the same element once the den is in');
    assert.ok(el.contains(focused()) && rail().inert, 'still holding the focus over an inert page');

    const more = root.find(has('data-member-menu', 'bo'));
    more.focus();
    click(more);
    await until(() => root.find(has('data-menu-item', 'roles')), 'its menu');
    // The menu's own effect, which takes the focus to its first row, runs
    // before the member can press one.
    await settle(30);
    click(root.find(has('data-menu-item', 'roles')));
    await until(() => findAll(root, dialog).some((d) => d.attributes['aria-label'] === 'Roles for Bo'), 'the roles');
    await settle(30);
    const roles = findAll(root, dialog).find((d) => d.attributes['aria-label'] === 'Roles for Bo');
    assert.ok(roles.contains(focused()), 'the focus is in the dialog on top');
    assert.ok(behind(more) && behind(root.find(has('data-section', 'general'))), "Manage's own controls are behind it");
    assert.ok(!behind(roles));
    assert.equal(press('Escape'), true);
    await until(() => findAll(root, dialog).length === 1, 'the roles closed');
    assert.ok(focused() === more, 'the focus back on the button that opened them');
    assert.ok(!behind(more) && rail().inert, 'Manage holds the focus again, the page still behind it');
    assert.equal(shut, 0);
    await settle(20);
    press('Escape');
    assert.equal(shut, 1);
    await closed();
});

const versions = {
    sent: 'smaller',
    full: { type: 'image/jpeg', size: 3_000_000, width: 4032, height: 3024, fits: true },
    smaller: { type: 'image/jpeg', size: 800_000, width: 2560, height: 1920, fits: true },
};

test('comparing starts on its ✕, and Escape closes it', async () => {
    let shut = 0;
    const el = await opened(h(Compare, {
        denID: 'a', files: [{ key: 1, result: { id: 'u1', name: 'a.jpg', versions } }], index: 0, limits: {}, onIndex() {}, onSwitch() {}, onClose: () => shut++,
    }));
    assert.equal(el.attributes.role, 'dialog');
    assert.ok(focused() === el.find((n) => n.attributes['aria-label'] === 'Close'), 'the focus on its ✕');
    assert.equal(press('Escape'), true);
    assert.equal(shut, 1);
    await closed();
});

test('the viewer starts on its ✕, and Escape closes it', async () => {
    let shut = 0;
    const photo = { id: '1', name: 'photo.jpg', type: 'image/jpeg', size: 900000, width: 400, height: 300, thumb: { width: 400, height: 300 } };
    const el = await opened(h(Viewer, { denID: 'a', at: { channel: '10', message: '42' }, files: [photo], index: 0, onIndex() {}, onClose: () => shut++ }));
    assert.equal(el.attributes.role, 'dialog');
    assert.ok(focused() === el.find((n) => n.attributes['aria-label'] === 'Close'), 'the focus on its ✕');
    assert.equal(press('Escape'), true);
    assert.equal(shut, 1);
    await closed();
});

test("What's new and the room's sheet take the focus themselves", async () => {
    let shut = 0;
    let el = await opened(h(WhatsNew, { all: true, onClose: () => shut++ }));
    assert.ok(focused() === el.find(dialog), 'the card takes the focus');
    assert.equal(press('Escape'), true);
    assert.equal(shut, 1);
    await closed();

    el = await opened(h(RoomSheet, { onClose: () => shut++ }, h('input', { 'data-link': '' })));
    assert.ok(focused() === el.find(has('data-room-sheet')), "the sheet, not its link's field");
    assert.equal(press('Escape'), true);
    assert.equal(shut, 2);
    await closed();
});

// A row's menu on the phone layout, whose item opens a dialog as its
// sheet closes.
function Row() {
    const [editing, setEditing] = useState(false);
    return h('div', null,
        h(MenuButton, {
            label: 'Options', items: [{ key: 'edit', label: 'Edit', icon: 'roles', run: () => setEditing(true) }],
            button: { class: 'btn', 'data-more': '', children: '⋯' },
        }),
        editing && h(GroupDialog, { denID: 'a', view: { groups: [] }, onClose: () => setEditing(false) }));
}

test("a sheet's row opens a dialog as the sheet closes: the dialog holds the focus, and nothing is left inert after it", async () => {
    layout.wide = false;
    try {
        await draw(h(Row));
        const more = root.find(has('data-more'));
        more.focus();
        click(more);
        await until(() => root.find(has('data-sheet')), 'the sheet');
        await settle(30);
        const row = root.find(has('data-menu-item', 'edit'));
        assert.ok(focused() === row, 'the sheet starts on its row');
        assert.ok(rail().inert && behind(more));
        click(row);
        await until(() => findAll(root, dialog).some((d) => d.attributes['aria-label'] === 'New group'), 'the dialog');
        await settle(30);
        assert.ok(!root.find(has('data-sheet')), 'the sheet closed');
        const group = findAll(root, dialog).find((d) => d.attributes['aria-label'] === 'New group');
        assert.ok(group.contains(focused()), 'the focus is in the dialog');
        assert.ok(rail().inert && behind(more) && !behind(group), 'the page behind the dialog');
        assert.equal(press('Escape'), true);
        await until(() => findAll(root, dialog).length === 0, 'the dialog closed');
        await settle(20);
        assert.ok(!rail().inert && !behind(more), 'nothing left inert');
        assert.equal(press('Escape'), false, 'and no layer left for Escape');
    } finally {
        layout.wide = true;
        await draw();
    }
});

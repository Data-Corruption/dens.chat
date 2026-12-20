// Escape: the window's one listener (focus.js) takes it to the layer on
// top, so each dialog closes on it, one layer a press, and one that asks
// first stays; what's open inside a dialog, a menu or a calendar, takes
// the press for itself and the dialog stays; a press a voice key took
// closes nothing; and the page's own Esc acts only with nothing open.

import {
    answers, browser, button, click, dialog, findAll, has, hearDocument, keyOn, list, press, settle, status, type, until, view,
} from './page.js';
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { h, render as mount } from 'preact';

browser.open('/den/a');
hearDocument();
const { listenForFocus } = await import('../src/core/focus.js');
const { nav } = await import('../src/core/nav.js');
const { listenForPageKeys, onPageKey } = await import('../src/core/keys.js');
const { AddDen } = await import('../src/addden.jsx');
const { CallLockDialog } = await import('../src/voice/calllock.jsx');
const { ChannelDialog, GroupDialog } = await import('../src/manage.jsx');
const { EventDialog } = await import('../src/chat/denevents.jsx');
const { CropDialog } = await import('../src/ui/crop.jsx');
const { CarryDialog } = await import('../src/private/carry.jsx');
const { ManageDialog } = await import('../src/manageden.jsx');
const { ShortcutsDialog } = await import('../src/ui/shortcuts.jsx');
const { ProfileCard } = await import('../src/people.jsx');

// The browser's parts a picture's crop goes through, which the page here
// lacks.
Object.assign(Object.getPrototypeOf(document.createElement('div')), {
    getContext: () => ({ setTransform() {}, clearRect() {}, beginPath() {}, rect() {}, arc() {}, fill() {}, drawImage() {} }),
    // Every element here shows, so a dialog or a menu in the page is one
    // the page's keys find open.
    getClientRects: () => [{}],
});
globalThis.createImageBitmap = async () => ({ width: 400, height: 300, close() {} });
globalThis.ResizeObserver = class {
    observe() {}
    disconnect() {}
};

const root = document.createElement('div');
after(() => mount(null, root));
// What the page's keys look for before Esc marks a channel read.
document.querySelectorAll = (selector) => (selector.includes('[role="dialog"]')
    ? findAll(root, (n) => ['dialog', 'menu', 'listbox'].includes(n.attributes.role) || 'data-sheet' in n.attributes) : []);

// The app's listener, as app.jsx sets it.
let stopFocus = listenForFocus(window, () => nav().escape());

const dialogs = () => findAll(root, dialog).map((d) => d.attributes['aria-label']);
// shown mounts what a test opens in place of what the last one left, once
// the history has dropped that one's entry, and waits for it to be a
// layer.
async function shown(vnode) {
    mount(null, root);
    await settle(20);
    mount(vnode, root);
    await settle(20);
}

const owned = { limits: { file_size: 8 << 20, member_storage: 2 ** 30, den_storage: 2 ** 30 }, call_limits: { members: 8, callers: 8, shares: 2, share_viewers: 8, share_bitrate: 4e6, share_height: 1080, share_fps: 30 } };
const members = [
    { id: '1', username: 'me', display_name: 'Me', role: 'owner', joined_at: 10 },
    { id: '2', username: 'bo', display_name: 'Bo', role: 'member', joined_at: 20, role_ids: [] },
];
Object.assign(answers, {
    'GET /api/dens': list(1, status('a', { role: 'owner' })),
    'GET /api/dens/a/state': view('a', { role: 'owner', icons: true, has_roles: true, roles: [{ id: '11', name: 'Raiders' }], members, ...owned }),
});

// The dialogs with no Escape of their own, which close by the window's.
const none = () => {};
const plain = {
    'Add a den': (onClose) => h(AddDen, { start: {}, signIns: [], dens: [status('a')], offerHosting: false, onJoined: none, onSignedIn: none, onClose, onPending: none }),
    "the call's lock": (onClose) => h(CallLockDialog, { call: { den: 'a', channel: '5', sealed: false }, den: null, onClose }),
    "a channel's dialog": (onClose) => h(ChannelDialog, { denID: 'a', view: { groups: [], has_roles: false, roles: [] }, onClose }),
    "a group's dialog": (onClose) => h(GroupDialog, { denID: 'a', view: { groups: [] }, group: { id: '7', name: 'Games' }, onClose }),
    "an event's form": (onClose) => h(EventDialog, { denID: 'a', view: { channels: [], role: 'owner' }, onClose }),
    'the picture crop': (onClose) => h(CropDialog, { file: new File(['x'], 'a.png', { type: 'image/png' }), shape: 'icon', busy: false, error: '', onCrop: none, onClose }),
    'the sign-in offer': (onClose) => h(CarryDialog, { carry: { id: 'c1', label: 'Phone', dens: [] }, onHide: onClose }),
    'Keyboard shortcuts': (onClose) => h(ShortcutsDialog, { onClose }),
};

for (const [name, make] of Object.entries(plain)) {
    test(`${name} closes on Escape, which takes the press`, async () => {
        let closed = 0;
        await shown(make(() => closed++));
        assert.equal(dialogs().length, 1, `one dialog: ${dialogs()}`);
        assert.equal(press('Escape', { shiftKey: true }), false, 'Shift+Escape is not Escape');
        assert.equal(closed, 0);
        assert.equal(press('Escape'), true);
        assert.equal(closed, 1);
    });
}

test('a press whose default a voice key took closes nothing', async () => {
    let closed = 0;
    await shown(h(GroupDialog, { denID: 'a', view: { groups: [] }, onClose: () => closed++ }));
    const taken = (e) => e.preventDefault();
    window.addEventListener('keydown', taken, true);
    try {
        press('Escape');
        assert.equal(closed, 0);
    } finally {
        window.removeEventListener('keydown', taken, true);
    }
    press('Escape');
    assert.equal(closed, 1);
});

// Manage, open at a section, with what the test does to it.
async function manage(section) {
    const at = { closed: 0 };
    await shown(h(ManageDialog, { denID: 'a', section, onSection: none, onClose: () => at.closed++ }));
    return at;
}
const item = (key) => root.find(has('data-menu-item', key));

test("a member's roles, opened over Manage, close alone, and Manage on the next press", async () => {
    const at = await manage('members');
    await until(() => root.find(has('data-member-menu', 'bo')), "the member's row");
    click(root.find(has('data-member-menu', 'bo')));
    await until(() => item('roles'), 'its menu');
    click(item('roles'));
    await until(() => dialogs().includes('Roles for Bo'), 'the roles');
    await settle(20);
    assert.equal(press('Escape'), true);
    await until(() => !dialogs().includes('Roles for Bo'), 'the roles closed');
    assert.deepEqual([dialogs(), at.closed], [['Manage Den a'], 0], 'Manage stays');
    await settle(20);
    press('Escape');
    assert.equal(at.closed, 1);
});

test("a menu open in Manage takes Escape for itself, and a member's removal closes before Manage", async () => {
    const at = await manage('members');
    await until(() => root.find(has('data-member-menu', 'bo')), "the member's row");
    const opener = root.find(has('data-member-menu', 'bo'));
    click(opener);
    await until(() => item('remove'), 'its menu');
    const e = keyOn(item('remove'), 'Escape');
    await until(() => !item('remove'), 'the menu closed');
    assert.equal(e.defaultPrevented, true, 'the press is the menu\'s');
    assert.deepEqual([dialogs(), at.closed], [['Manage Den a'], 0]);
    assert.ok(document.activeElement === opener, 'the focus back on its button');

    click(opener);
    await until(() => item('remove'), 'its menu again');
    // A voice key bound to Escape took the press: the menu stays.
    keyOn(item('remove'), 'Escape', { defaultPrevented: true });
    await settle(20);
    assert.ok(item('remove'));
    click(item('remove'));
    await until(() => dialogs().length === 2, 'the removal');
    await settle(20);
    press('Escape');
    await until(() => dialogs().length === 1, 'the removal closed');
    assert.equal(at.closed, 0);
});

test("the crop of a den's icon closes alone, and Manage with changes unsaved asks before it closes", async () => {
    const at = await manage('general');
    await until(() => root.find(has('data-den-icon-file')), 'the icon');
    const input = root.find(has('data-den-icon-file'));
    input.files = [new File(['x'], 'icon.png', { type: 'image/png' })];
    input.dispatch('change', { target: input });
    await until(() => dialogs().includes("The den's icon"), 'the crop');
    await settle(20);
    press('Escape');
    await until(() => !dialogs().includes("The den's icon"), 'the crop closed');
    assert.equal(at.closed, 0, 'Manage stays');

    await settle(20);
    const name = root.find((n) => n.localName === 'input' && n.attributes.type !== 'file' && (n.value ?? n.attributes.value) === 'Den a');
    type(name, 'Another name');
    await until(() => /unsaved changes/.test(root.textContent), 'the bar');
    assert.equal(press('Escape'), true, 'a layer that stays still takes the press');
    await until(() => root.find(button('Keep editing')), 'the question');
    assert.equal(at.closed, 0);
    click(root.find(button('Discard')));
    assert.equal(at.closed, 1);
});

test("an event's calendar, open in its form, takes Escape, and the form closes on the next", async () => {
    let closed = 0;
    await shown(h(EventDialog, { denID: 'a', view: { channels: [], role: 'owner' }, onClose: () => closed++ }));
    const field = root.find((n) => n.localName === 'button' && /^Day/.test(n.attributes['aria-label'] || ''));
    click(field);
    await until(() => root.find(has('data-calendar')), 'the month');
    const day = root.find(has('data-calendar')).find(has('data-day'));
    const e = keyOn(day, 'Escape');
    await until(() => !root.find(has('data-calendar')), 'the month closed');
    assert.deepEqual([e.defaultPrevented, closed], [true, 0]);
    assert.ok(document.activeElement === field, "the focus back on the day's field");
    // From its field, as after a click elsewhere in the form and back.
    click(field);
    await until(() => root.find(has('data-calendar')), 'the month again');
    assert.equal(keyOn(field, 'Escape').defaultPrevented, true);
    await until(() => !root.find(has('data-calendar')), 'closed from its field');
    assert.equal(closed, 0);
    // From the month's own ‹ and ›, where a click on one leaves the focus.
    for (const label of ['The month before', 'The month after']) {
        click(field);
        await until(() => root.find(has('data-calendar')), `the month, for ${label}`);
        const turn = root.find(has('data-calendar')).find((n) => n.attributes['aria-label'] === label);
        click(turn);
        await settle(20);
        assert.equal(keyOn(turn, 'Escape', { defaultPrevented: true }).defaultPrevented, true);
        assert.ok(root.find(has('data-calendar')), 'a press a voice key took leaves the month open');
        assert.equal(keyOn(turn, 'Escape').defaultPrevented, true, label);
        await until(() => !root.find(has('data-calendar')), `closed from ${label}`);
        assert.equal(closed, 0, `${label}: the form stays, with what was typed`);
        assert.ok(document.activeElement === field, "the focus back on the day's field");
    }
    keyOn(field, 'Escape');
    assert.equal(closed, 1);
});

test("a profile's card beside its name hears Escape itself and closes once, the focus back on the name", async () => {
    // The name clicked, in the page: the card is a layer too, with no
    // dialog's hold on the focus, so the window's listener must not close
    // it a second time.
    const from = document.createElement('button');
    from.isConnected = true;
    let closed = 0;
    const alice = { id: '1', display_name: 'Alice', username: 'alice', role: 'owner', joined_at: 1 };
    const bob = { id: '2', display_name: 'Bob', username: 'bob', role: 'member', joined_at: 1 };
    await shown(h(ProfileCard, {
        denID: 'a', me: alice, member: bob, role: 'owner', online: true, kept: null, from,
        onClose: () => closed++, onMessage: none, onNotes: null, onCompare: none, onEdit: none, onRemove: none,
    }));
    const card = root.find(has('data-profile-popover'));
    assert.ok(card, 'the card beside the name, on a wide window');
    assert.ok(document.activeElement === card, 'the card takes the focus itself');
    const e = keyOn(card, 'Escape');
    assert.deepEqual([e.defaultPrevented, closed], [true, 1]);
    assert.ok(document.activeElement === from, 'the focus back on the name');
});

// The page's keys hear Escape on the window too, before or after the
// focus's listener, as the app adds them.
for (const first of ['focus', 'keys']) {
    test(`Esc marks read only with nothing open, and never as a key held, the page's keys listening ${first === 'keys' ? 'before' : 'after'} the focus's`, async () => {
        let stopKeys;
        if (first === 'keys') {
            stopFocus();
            stopKeys = listenForPageKeys(window);
            stopFocus = listenForFocus(window, () => nav().escape());
        } else {
            stopKeys = listenForPageKeys(window);
        }
        let read = 0;
        const unset = onPageKey('escape', () => read++);
        try {
            let closed = 0;
            await shown(h(GroupDialog, { denID: 'a', view: { groups: [] }, onClose: () => {
                closed++;
                mount(null, root);
            } }));
            assert.equal(press('Escape'), true);
            assert.deepEqual([closed, read], [1, 0], 'the dialog closed, and nothing was marked read');
            await settle(20);
            // The key still down, the keyboard repeats it.
            assert.equal(press('Escape', { repeat: true }), false);
            assert.deepEqual([closed, read], [1, 0], 'the press that closed the dialog, held, marks nothing read');
            assert.equal(press('Escape'), true);
            assert.deepEqual([closed, read], [1, 1], 'with nothing open, Esc is the page\'s');
        } finally {
            unset();
            stopKeys();
        }
    });
}

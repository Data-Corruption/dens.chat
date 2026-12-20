// A layer the page closes under the member's hands, as its message is
// deleted by its author: the focus goes to nothing, so the Enter that was
// the layer's sends no draft, and where the member was in a field of it,
// the letters they go on typing reach no message box. Forward's picker,
// while a place's name is typed in it and before a letter is, and
// Delete's dialog, opened from a message's sheet on a narrow window.

import { button, click, dialog, findAll, has, hear, keyOn, press, rooted, settle, until } from './page.js';
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { asked, box, channel, fresh, loaded, root, row, rowOf, serveDen, write } from './listpane.js';

const body = rooted();
body.appendChild(root);
// The page finds its message box by a selector, which the tests' document
// answers with nothing: here it answers with the pane's box, as shown.
const proto = Object.getPrototypeOf(document.createElement('div'));
proto.getClientRects = () => [{}];
document.querySelectorAll = (selector) => (selector === '[data-message-box]' ? [box()].filter(Boolean) : []);
// The focus's owner tells a field by its tag, which dom.js leaves out.
Object.defineProperty(proto, 'tagName', { configurable: true, get() { return this.localName.toUpperCase(); } });
// The window: wide or the phone layout, always with a mouse.
const win = { wide: true };
globalThis.window.matchMedia = (q) => ({ matches: q === '(min-width: 48rem)' ? win.wide : q !== '(pointer: coarse)', addEventListener() {}, removeEventListener() {} });

const { listenForFocus } = await import('../src/core/focus.js');
const { nav } = await import('../src/core/nav.js');
listenForFocus(window, () => nav().escape());

afterEach(async () => {
    win.wide = true;
    await fresh();
});

const posted = () => asked.filter((a) => a.key === 'POST /api/dens/a/channels/10/messages');
const deleted = (id) => hear({ t: 'den', d: { den: 'a', events: [{ t: 'message.deleted', d: { id: String(id), channel_id: '10' } }] } });
// A browser takes the focus off an element that leaves the page.
const browserFocus = () => {
    if (!document.activeElement?.isConnected) document.activeElement = body;
};
const DRAFT = 'half a thought, not meant to go yet';
const actions = (id) => rowOf(id).find((n) => n.localName === 'button' && n.attributes['aria-label'] === 'Message actions');

// drafted opens den a's channel with two of Bo's messages and a draft in
// its box.
async function drafted() {
    serveDen('a', [row(1001, Date.now() - 60000), row(1002, Date.now() - 30000)]);
    channel({ role: 'owner' });
    await loaded(2);
    await write(DRAFT);
}

// unsent says the focus wasn't handed to the message box and nothing
// went: the Enter that was the layer's sends no draft.
async function unsent(what) {
    assert.ok(document.activeElement !== box(), `${what}: the focus isn't handed to the message box`);
    press('Enter');
    await settle(50);
    assert.deepEqual([posted().length, box().value], [0, DRAFT], `${what}: Enter sends nothing, and the draft is as it was`);
}

for (const typed of ['ge', '']) {
    test(`Forward's picker closed by its message's deletion, ${typed ? 'a place\'s name half typed' : 'before a letter is typed'}: the next letter goes nowhere and Enter sends nothing`, async () => {
        await drafted();
        click(actions(1002));
        await until(() => !!rowOf(1002).find(has('data-menu-item', 'forward')), "the menu's Forward");
        click(rowOf(1002).find(has('data-menu-item', 'forward')));
        const picker = () => findAll(root, dialog).find((n) => 'data-forward' in n.attributes);
        await until(() => !!picker(), 'the picker');
        await settle(150);
        const field = document.activeElement;
        assert.equal(field?.localName, 'input', "the focus in the picker's box, where the member types a place's name");
        for (const letter of typed) keyOn(field, letter);

        // Bo deletes the message himself, and the den says so.
        deleted(1002);
        await until(() => !picker(), 'the picker gone');
        await settle(150);
        browserFocus();
        assert.ok(document.activeElement !== box(), "the focus isn't handed to the message box");
        assert.equal(press('n'), false, 'the next letter keeps its default');
        assert.ok(document.activeElement !== box(), 'and goes to no message box');
        await unsent('the picker gone');

        // Until the member takes the page up again, as by Escape.
        press('Escape');
        press('n');
        assert.ok(document.activeElement === box(), 'then a letter is the message box\'s');
    });
}

// A member typing a place's name through an input method confirms each
// conversion with Enter, which picks nothing and is no close of the
// picker: in each shape a browser tells that Enter, on a narrow window,
// where the sheet's row that opened the picker is gone as it closes.
for (const [shape, confirm] of [['composing', { isComposing: true, keyCode: 229 }], ['as Process', { key: 'Process', keyCode: 229 }], ['after the composition ended', { keyCode: 229 }]]) {
    test(`Forward's picker closed by its message's deletion, a conversion just confirmed with Enter, told ${shape}: the focus isn't handed to the message box`, async () => {
        win.wide = false;
        await drafted();
        click(actions(1002));
        await until(() => !!rowOf(1002).find(has('data-menu-item', 'forward')), "the sheet's Forward");
        await settle(150);
        const item = rowOf(1002).find(has('data-menu-item', 'forward'));
        item.focus();
        click(item);
        const picker = () => findAll(root, dialog).find((n) => 'data-forward' in n.attributes);
        await until(() => !!picker(), 'the picker');
        await settle(150);
        const field = document.activeElement;
        assert.equal(field?.localName, 'input');
        for (let i = 0; i < 4; i++) keyOn(field, 'Process', { isComposing: i > 0, keyCode: 229 });
        keyOn(field, confirm.key || 'Enter', confirm);
        await settle(50);

        deleted(1002);
        await until(() => !picker(), 'the picker gone');
        await settle(150);
        browserFocus();
        assert.equal(press('n'), false, 'the next letter keeps its default');
        await unsent('the picker gone');
        press('Escape');
    });
}

// The sheet opens with the focus where it was: in the message box, as a
// right click leaves it or a browser whose buttons take no focus on a
// click, or on the page itself, as a press on the message's words puts it.
for (const [name, start] of [['in the message box', () => box().focus()], ['on the page', () => { document.activeElement = body; }]]) {
    test(`Delete's dialog on a narrow window, the focus ${name} as its sheet opened, closed by the message's deletion: the focus stays out of the message box, and the Enter meant for Delete sends nothing`, async () => {
        win.wide = false;
        await drafted();
        start();
        click(actions(1002));
        await until(() => !!rowOf(1002).find(has('data-sheet')), 'the sheet');
        await settle(150);
        const item = rowOf(1002).find(has('data-menu-item', 'delete'));
        // The row pressed has the focus, by the keyboard or a click.
        item.focus();
        click(item);
        const confirm = () => findAll(root, dialog).map((n) => n.find(button('Delete'))).find(Boolean);
        await until(() => !!confirm(), 'the question');
        await settle(150);
        assert.ok(document.activeElement === confirm(), 'the dialog opens on its Delete button: Enter deletes');

        deleted(1002);
        await until(() => !confirm(), 'the dialog gone');
        await settle(150);
        browserFocus();
        await unsent('the dialog gone');
    });
}

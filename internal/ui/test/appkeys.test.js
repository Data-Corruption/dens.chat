// The app's own listener for the focus, which nothing here adds but
// app.jsx: with the page mounted, Escape closes the dialog on top, one a
// press, where the page's own Esc does nothing; a letter typed with
// nothing open, the focus on the page, goes to the message box in view;
// and a dialog the member closes by the page's own key for it, or by the
// browser's Back, gives the focus back and holds no letter from the box.

import { answers, browser, dialog, findAll, has, keyOn, list, press, rooted, settle, status, until, view } from './page.js';
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { h, render as mount } from 'preact';

browser.open('/den/a/10');
const body = rooted();
const { App } = await import('../src/app.jsx');
const { dens } = await import('../src/chat/denstore.js');
const { nav } = await import('../src/core/nav.js');

const root = body.appendChild(document.createElement('div'));
// The page's timers end with it, so the run does.
after(() => {
    mount(null, root);
    dens().stop();
});
// The page finds what's open over it and its message box by selectors,
// which the tests' document answers with nothing: here it answers with
// what the page holds, each of them shown. The focus's owner tells a
// field by its tag, which dom.js leaves out.
const proto = Object.getPrototypeOf(document.createElement('div'));
proto.getClientRects = () => [{}];
// A key in a field asks whether the field is the message box.
proto.matches ??= function matches(sel) {
    return sel === '[data-message-box]' && 'data-message-box' in (this.attributes || {});
};
Object.defineProperty(proto, 'tagName', { configurable: true, get() { return this.localName.toUpperCase(); } });
document.querySelectorAll = (selector) => {
    if (selector === '[data-message-box]') return findAll(root, has('data-message-box'));
    return selector.includes('[role="dialog"]') ? findAll(root, dialog) : [];
};
const box = () => root.find(has('data-message-box'));
const open = () => findAll(root, dialog).map((d) => d.attributes['aria-label']);
// unfocus puts the focus on the page itself, as a click on its words does.
const unfocus = () => {
    document.activeElement = body;
};
// left is a browser taking the focus off an element that left the page.
const left = () => {
    if (!document.activeElement?.isConnected) document.activeElement = body;
};
const switcher = () => root.find(has('data-switcher'));

Object.assign(answers, {
    'GET /api/status': { passwordSet: true, locked: false },
    'GET /api/dens': list(1, status('a')),
    'GET /api/dens/a/state': view('a'),
    'GET /api/dens/a/channels/10/messages': { messages: [] },
});

test('the app has the window hear Escape for the dialog on top, and a letter for the message box', async () => {
    mount(h(App, { instance: 'test', version: 'v0' }), root);
    await until(() => !!box(), "the channel's message box");
    await settle(50);
    assert.deepEqual(open(), []);

    unfocus();
    assert.equal(press('h'), false, 'the letter keeps its default, which types it');
    assert.ok(document.activeElement === box(), 'and the message box has the focus');

    // The list of keys, by its own key: a dialog like any other.
    assert.equal(press('/', { ctrlKey: true }), true);
    await until(() => open().length === 1, 'the list of keys');
    await settle(30);
    unfocus();
    press('h');
    assert.ok(document.activeElement !== box(), 'under a dialog a letter goes to no box');
    assert.equal(press('Escape', { repeat: true }), false, 'a key held from before closes nothing');
    assert.equal(open().length, 1);
    assert.equal(press('Escape'), true, 'Escape is the dialog\'s');
    await until(() => open().length === 0, 'the dialog closed');
    await settle(30);

    unfocus();
    press('h');
    assert.ok(document.activeElement === box(), 'and with it closed a letter is the box\'s again');
});

// A layer the member closes by a way the page knows is theirs gives the
// focus back to the message box, which had it, and a letter typed next,
// from the page, is the box's.
async function back(what) {
    left();
    assert.ok(document.activeElement === box(), `${what}: the focus back in the message box, which had it`);
    unfocus();
    assert.equal(press('h'), false, `${what}: a letter keeps its default`);
    assert.ok(document.activeElement === box(), `${what}: and is the message box's`);
}

test('the switcher opened and closed by its own key, Ctrl+K, with nothing typed in it, gives the focus back, and the next letter is the message box\'s', async () => {
    box().focus();
    assert.equal(press('k', { ctrlKey: true }), true);
    await until(() => !!switcher(), 'the switcher');
    await settle(50);
    assert.equal(document.activeElement?.localName, 'input', "the focus in the switcher's box");
    assert.equal(press('k', { ctrlKey: true }), true);
    await until(() => !switcher(), 'the switcher closed by its key');
    await settle(50);
    await back('Ctrl+K twice');
});

test('the list of keys opened and closed by its own key, Ctrl+/, gives the focus back, and the next letter is the message box\'s', async () => {
    box().focus();
    assert.equal(press('/', { ctrlKey: true }), true);
    await until(() => open().length === 1, 'the list of keys');
    await settle(50);
    assert.ok(document.activeElement !== box());
    assert.equal(press('/', { ctrlKey: true }), true);
    await until(() => open().length === 0, 'the list closed by its key');
    await settle(50);
    await back('Ctrl+/ twice');
});

test("the browser's Back out of a dialog with a field, the switcher, gives the focus back, and the next letter is the message box's", async () => {
    box().focus();
    press('k', { ctrlKey: true });
    await until(() => !!switcher(), 'the switcher');
    // The page's clock is six seconds on as Back is pressed, so nothing
    // the member did in the switcher is what says the close is theirs.
    await settle(50);
    const now = performance.now.bind(performance);
    performance.now = () => now() + 6000;
    try {
        assert.equal(document.activeElement?.localName, 'input', "the focus in the switcher's box");
        browser.back();
        await until(() => !switcher(), 'the switcher closed by Back');
        await settle(50);
        await back('Back');
    } finally {
        performance.now = now;
    }
});

test("a move that lands while the member types in the switcher, as one a den's answer ends, closes it under them: the box that stays gets no focus back, and the letters they go on typing reach none", async () => {
    box().focus();
    press('k', { ctrlKey: true });
    await until(() => !!switcher(), 'the switcher');
    await settle(50);
    const field = document.activeElement;
    assert.equal(field?.localName, 'input', "the focus in the switcher's box");
    for (const letter of 'rand') keyOn(field, letter);
    // The page goes where it is, as opening a DM does once its den
    // answers, with the member in that DM already.
    nav().open('/den/a/10');
    await until(() => !switcher(), 'the switcher closed by the move');
    await settle(50);
    left();
    assert.ok(document.activeElement !== box(), "the focus isn't handed to the message box");
    assert.equal(press('o'), false);
    assert.ok(document.activeElement !== box(), "and the name's next letter goes to no message box");
    // Until the member takes the page up again.
    press('Escape');
    press('o');
    assert.ok(document.activeElement === box());
});

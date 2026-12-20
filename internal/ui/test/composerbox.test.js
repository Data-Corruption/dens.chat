// The message box, mounted: where it takes the focus as it's made, on a
// reply and as files land in its draft, on a desktop and where the focus
// would raise a keyboard;
// PageUp, PageDown and End from it; Escape for a reply, once what's open
// over the box has closed; Formatting help, a dialog like any other; the
// keys the page lists for it; and a video's chip, whose two lines stay
// from the moment it's added.

import { answers, asked, click, dialog, findAll, has, hearDocument, keyOn, later, press, sent, settle, until } from './page.js';
import assert from 'node:assert/strict';
import { after, afterEach, test } from 'node:test';
import { h, render as mount } from 'preact';

hearDocument();
// The box puts its caret after a draft's text as it comes back.
Object.getPrototypeOf(document.createElement('div')).setSelectionRange = () => {};
// The pointer, and whether the page has keys, as Android's app has none:
// page.js's window says yes to every query, the pointer's too.
const device = { coarse: false, keys: true };
globalThis.window.matchMedia = (q) => ({ matches: q === '(pointer: coarse)' ? device.coarse : true, addEventListener() {}, removeEventListener() {} });
document.getElementById = (id) => (id === 'app' ? { dataset: { keys: String(device.keys) } } : null);
// An upload waits for its test to finish it, and its progress has a
// socket of its own.
globalThis.location = globalThis.window.location;
const Stream = globalThis.WebSocket;
const follows = [];
globalThis.WebSocket = new Proxy(Stream, {
    construct: (Target, args) => (String(args[0]).includes('/progress/') ? follows[follows.push({ close() {}, send() {} }) - 1] : new Target(...args)),
});
const xhrs = [];
// progress says how far a test's first upload is, as the service does,
// once the whole file is with it.
function progress(stage, done = 0) {
    xhrs[0].upload.onprogress({ lengthComputable: true, loaded: 1, total: 1 });
    follows[0].onmessage({ data: JSON.stringify({ t: 'progress', stage, done }) });
}
globalThis.XMLHttpRequest = class {
    upload = {};
    open(method, url) {
        this.url = url;
        xhrs.push(this);
    }
    setRequestHeader() {}
    send() {}
    abort() {
        this.onabort?.();
        this.onloadend?.();
    }
    finish(answer) {
        Object.assign(this, { status: 200, responseText: JSON.stringify(answer) });
        this.onload();
        this.onloadend();
    }
};

const { Composer } = await import('../src/chat/composer.jsx');
const { addDraftFiles, draftOf, forgetAll, useDraft } = await import('../src/chat/drafts.js');
const { listenForFocus } = await import('../src/core/focus.js');
const { nav } = await import('../src/core/nav.js');
const { onPageKey } = await import('../src/core/keys.js');
const { COMPOSER_KEYS } = await import('../src/ui/shortcuts.jsx');

// Escape closes the layer on top, as the app has the window hear it.
listenForFocus(window, () => nav().escape());

const none = () => {};
const base = {
    denID: 'a', limits: {}, placeholder: 'Message', replyTo: null, replyAuthor: { display_name: 'Bo' }, typing: [], files: [], candidates: [], mentionable: null,
    everyone: false, polls: false, shares: false, editors: [], onEditors: none, onAddFiles: none, onRemoveFile: none, canSpoil: false, onSpoiler: none,
    onCompare: none, onCancelReply: none, onSend: none, onEditLast: none, onTyping: none, narrow: false, touch: false,
};
const root = document.createElement('div');
after(() => mount(null, root));
afterEach(async () => {
    mount(null, root);
    forgetAll();
    xhrs.length = 0;
    follows.length = 0;
    device.coarse = false;
    device.keys = true;
    await settle(20);
});
// draw shows the box with what a test gives it, in place of what it had.
async function draw(props = {}) {
    mount(h(Composer, { ...base, ...props }), root);
    await settle(30);
}
const box = () => root.find(has('data-message-box'));
// focused says whether the box has the focus; unfocus takes it away, as
// a tap elsewhere does.
const focused = () => document.activeElement === box();
const unfocus = () => {
    document.activeElement = null;
};
const reply = (id) => ({ id, author_id: '2', text: `message ${id}` });
// held is a file a draft holds, gone up.
const held = (key) => ({
    key, den: 'a', channel: '10', name: `${key}.txt`, size: 3, progress: 1, file: { name: `${key}.txt`, type: 'text/plain' },
    result: { id: `u${key}`, name: `${key}.txt`, size: 3, type: 'text/plain' },
});

test('on a desktop the box takes the focus as it is made, on a reply, as one is dropped and as files land in its draft', async () => {
    unfocus();
    await draw();
    assert.equal(focused(), true, 'as it is made');
    unfocus();
    await draw({ replyTo: reply('5') });
    assert.equal(focused(), true, 'a reply chosen');
    unfocus();
    await draw();
    assert.equal(focused(), true, 'and dropped');
    unfocus();
    await draw({ files: [held(1)] });
    assert.equal(focused(), true, 'a file dropped, pasted or picked: Enter sends it');
    unfocus();
    await draw({ files: [held(1), held(2)] });
    assert.equal(focused(), true, 'and another');
    unfocus();
    await draw({ files: [held(2)] });
    assert.equal(focused(), false, 'one removed moves no focus');
});

test('on a touch screen the box waits for a tap, whatever its draft holds, and takes the focus for a reply chosen now', async () => {
    device.coarse = true;
    unfocus();
    await draw({ place: 'a:10', text: 'half a thought', onText: none, replyTo: reply('5') });
    assert.equal(focused(), false, 'made with a draft that kept text and a reply');
    await draw({ place: 'a:10', text: 'half a thought', onText: none, replyTo: reply('6') });
    assert.equal(focused(), true, 'a reply chosen now');
    unfocus();
    await draw({ place: 'a:10', text: 'half a thought', onText: none });
    assert.equal(focused(), false, 'the reply dropped: no keyboard rises for it');
    await draw({ place: 'a:10', replyTo: reply('7') });
    assert.equal(focused(), true, 'and another chosen');

    // The box of a conversation stays as it moves to another den's draft,
    // whose kept reply is no more chosen now than one it was made with.
    unfocus();
    await draw({ place: 'b:10', replyTo: reply('9') });
    assert.equal(focused(), false, "another place's kept reply");
    await draw({ place: 'b:10', replyTo: reply('10') });
    assert.equal(focused(), true, 'a reply chosen there');

    // Files landing raise no keyboard either: a share into the place
    // shown, the phone's Attach files, and a box that moves to a draft
    // which kept some.
    unfocus();
    await draw({ place: 'b:10' });
    await draw({ place: 'b:10', files: [held(1), held(2)] });
    assert.equal(focused(), false, 'files landed in the draft shown');
    await draw({ place: 'b:10', files: [held(1), held(2), held(3)] });
    assert.equal(focused(), false, 'and one more');
    await draw({ place: 'a:10' });
    await draw({ place: 'c:10', files: [held(4)] });
    assert.equal(focused(), false, "another place's kept files");
});

test("in Android's app the box waits for a tap with a mouse too, files landing in its draft or not, and a box with no draft of its own takes a reply's focus", async () => {
    device.keys = false;
    unfocus();
    await draw();
    assert.equal(focused(), false);
    await draw({ files: [held(1)] });
    assert.equal(focused(), false, 'a share landed in the place shown');
    await draw({ replyTo: reply('5') });
    assert.equal(focused(), true);
});

// listed stands a list beside the box, as a pane has one, and keeps what
// it's asked to scroll by.
function listed(height = 640) {
    const scrolls = [];
    const list = { clientHeight: height, scrollBy: (how) => scrolls.push(how) };
    const pane = { querySelector: (selector) => (selector === '[data-scroller]' ? list : null) };
    box().closest = (selector) => (selector === '[data-message-pane]' ? pane : null);
    return scrolls;
}

test('PageUp and PageDown in the box scroll the list a page, at once, and leave the box as it was', async () => {
    let typed = 0;
    await draw({ text: 'half a thought', onText: () => typed++ });
    const scrolls = listed();
    assert.equal(keyOn(box(), 'PageUp').defaultPrevented, true, "the key is the list's, so the caret stays");
    assert.equal(keyOn(box(), 'PageDown').defaultPrevented, true);
    assert.deepEqual(scrolls, [{ top: -560, behavior: 'instant' }, { top: 560, behavior: 'instant' }]);
    assert.equal(typed, 0, 'the text untouched');

    assert.equal(keyOn(box(), 'PageUp', { shiftKey: true }).defaultPrevented, false, 'Shift+PageUp selects, as in any box');
    assert.equal(keyOn(box(), 'PageDown', { ctrlKey: true }).defaultPrevented, false);
    keyOn(box(), 'PageUp', { defaultPrevented: true });
    assert.equal(scrolls.length, 2, 'a voice key bound to the key took it');

    // With no list beside it, as in Appearance's preview, the key is the box's.
    box().closest = () => null;
    assert.equal(keyOn(box(), 'PageUp').defaultPrevented, false);
});

test('End in an empty box goes to the newest message, as Esc does, and is the box\'s own with anything in it', async () => {
    let read = 0;
    await draw();
    assert.equal(keyOn(box(), 'End').defaultPrevented, false, 'with nothing set for Esc, End is the box\'s');
    const unset = onPageKey('escape', () => read++);
    try {
        assert.equal(keyOn(box(), 'End').defaultPrevented, true);
        assert.equal(read, 1);
        assert.equal(keyOn(box(), 'End', { shiftKey: true }).defaultPrevented, false);
        assert.equal(keyOn(box(), 'Home').defaultPrevented, false, 'Home is left alone');
        await draw({ text: 'half a thought', onText: none });
        assert.equal(keyOn(box(), 'End').defaultPrevented, false, "text: End goes to its line's end");
        await draw({ replyTo: reply('5') });
        assert.equal(keyOn(box(), 'End').defaultPrevented, false, 'a reply');
        assert.equal(read, 1);
    } finally {
        unset();
    }
});

test('Escape in the box drops its reply, after the menu or the picker open over the box has closed', async () => {
    let dropped = 0;
    const props = { replyTo: reply('5'), onCancelReply: () => dropped++ };
    await draw(props);
    keyOn(box(), 'Escape', { defaultPrevented: true });
    assert.equal(dropped, 0, 'a voice key bound to Escape took the press');
    assert.equal(keyOn(box(), 'Escape').defaultPrevented, true, 'the press is the reply\'s');
    assert.equal(dropped, 1);

    const menu = () => root.find((n) => n.attributes.role === 'menu' && 'data-compose-menu' in n.attributes);
    click(root.find((n) => n.localName === 'button' && 'data-compose-menu' in n.attributes));
    await until(menu, 'the + menu');
    await settle(30);
    assert.equal(keyOn(box(), 'Escape').defaultPrevented, true);
    await until(() => !menu(), 'the menu closed');
    assert.equal(dropped, 1, 'and the reply stays for the next press');

    click(root.find(has('data-emoji-button')));
    await until(() => root.find(has('data-emoji-picker')), 'the picker');
    await settle(30);
    unfocus();
    assert.equal(keyOn(box(), 'Escape').defaultPrevented, true);
    await until(() => !root.find(has('data-emoji-picker')), 'the picker closed');
    assert.deepEqual([dropped, focused()], [1, true], 'the focus back in the box, its reply still there');
    keyOn(box(), 'Escape');
    assert.equal(dropped, 2);
});

test('Formatting help closes on Escape, and lists the keys that scroll the list and go to the newest', async () => {
    await draw();
    click(root.find((n) => n.localName === 'button' && 'data-compose-menu' in n.attributes));
    await until(() => root.find(has('data-menu-item', 'help')), 'the + menu');
    click(root.find(has('data-menu-item', 'help')));
    await until(() => root.find(dialog), 'the guide');
    await settle(30);
    const guide = root.find(dialog);
    assert.equal(guide.attributes['aria-label'], 'Formatting help');
    for (const key of ['Page Up', 'Page Down', 'End']) assert.ok(findAll(guide, (n) => n.localName === 'kbd').some((k) => k.textContent === key), key);
    assert.equal(press('Escape'), true);
    await until(() => !root.find(dialog), 'the guide closed');

    const whats = COMPOSER_KEYS.map(([, what]) => what);
    assert.equal(new Set(whats).size, whats.length, 'each row says what its own key does');
    assert.deepEqual(COMPOSER_KEYS.filter(([keys]) => ['Page Up', 'Page Down', 'End'].includes(keys[0])).map(([, what]) => what),
        ['Scroll up through the messages', 'Scroll down through the messages', 'Go to the newest message, in an empty box']);
});

// A video's two versions, as an upload answers with one.
const clip = (id, went) => ({
    id, name: 'clip.mp4', size: went === 'full' ? 9_000_000 : 1_000_000, type: 'video/mp4',
    versions: { sent: went, full: { type: 'video/mp4', size: 9_000_000, fits: true }, smaller: { type: 'video/mp4', size: 1_000_000, fits: true } },
});

test("a video's chip carries Send full size and Compare from the moment it's added, through a copy made in a moment and a switch", async () => {
    const compared = [];
    function Box() {
        const d = useDraft('a', '10');
        return h(Composer, { ...base, files: d.files, onCompare: (key) => compared.push(key) });
    }
    addDraftFiles('a', '10', [{ name: 'clip.mp4', size: 9_000_000, type: 'video/mp4' }, { name: 'notes.txt', size: 3, type: 'text/plain' }], { file_size: 25_000_000 });
    mount(h(Box), root);
    await settle(30);
    const chips = () => findAll(root, (n) => n.localName === 'li');
    const full = () => chips()[0].find(has('data-chip-full'));
    const compare = () => chips()[0].find(has('data-chip-compare'));
    // What a line says, which version a press sends, and whether it's on.
    const line = (n) => [n.textContent.trim(), n.attributes['data-chip-full'], n.attributes.disabled === undefined];
    const said = () => chips()[0].textContent;
    const key = draftOf('a', '10').files[0].key;

    assert.deepEqual(line(full()), ['Send full size', 'full', true], 'on its way up');
    assert.deepEqual(line(compare()), ['Compare', undefined, false], 'dimmed until there is a copy');
    assert.equal(chips()[1].find(has('data-chip-full')) || chips()[1].find(has('data-chip-compare')), null, 'a file with no copy has neither');

    progress('copying', 0.4);
    await until(() => /Smaller copy · 40%/.test(said()), 'the copy counted');
    assert.deepEqual(line(full()), ['Send full size', 'full', true]);
    xhrs[0].finish(clip('u1', 'smaller'));
    await until(() => said().includes('· smaller'), 'the copy up');
    assert.deepEqual([line(full()), line(compare())], [['Send full size', 'full', true], ['Compare', undefined, true]], 'the copy made, the offer stays');
    assert.doesNotMatch(said(), /instead/);
    click(compare());
    assert.deepEqual(compared, [key]);

    const other = later();
    answers['POST /api/dens/a/uploads/u1/switch'] = other.answer;
    click(full());
    await until(() => asked.includes('POST /api/dens/a/uploads/u1/switch'), 'the switch asked');
    assert.deepEqual(sent['POST /api/dens/a/uploads/u1/switch'], { to: 'full' });
    await until(() => full().textContent.trim() === 'Send smaller', 'the line turned');
    assert.deepEqual(line(full()), ['Send smaller', 'smaller', false], 'off while the full size goes up');
    other.give(clip('u2', 'full'));
    await until(() => said().includes('· full size'), 'the full size up');
    assert.deepEqual([line(full()), line(compare())], [['Send smaller', 'smaller', true], ['Compare', undefined, true]]);
});

test("Send full size pressed while a video's copy is made asks the service for it, and the chip keeps both lines once it's up with no copy", async () => {
    function Box() {
        const d = useDraft('a', '11');
        return h(Composer, { ...base, files: d.files });
    }
    addDraftFiles('a', '11', [{ name: 'clip.mp4', size: 9_000_000, type: 'video/mp4' }], {});
    mount(h(Box), root);
    await settle(30);
    const chip = () => root.find((n) => n.localName === 'li');
    const full = () => chip().find(has('data-chip-full'));
    const compare = () => chip().find(has('data-chip-compare'));
    const route = `POST /api/dens/a/progress/${draftOf('a', '11').files[0].progressKey}/full`;
    answers[route] = { ok: true };
    progress('copying', 0.2);
    await until(() => /Smaller copy/.test(chip().textContent), 'the copy counted');
    click(full());
    await until(() => asked.includes(route), 'the full size asked of the service');
    await until(() => full().textContent.trim() === 'Send smaller', 'the line turned');
    assert.ok('disabled' in full().attributes, 'the copy is stopped: nothing smaller to go back to');
    xhrs[0].finish({ id: 'u9', name: 'clip.mp4', size: 9_000_000, type: 'video/mp4' });
    await until(() => /8\.6 MB/.test(chip().textContent), 'the full size up');
    assert.deepEqual([full().textContent.trim(), 'disabled' in full().attributes, compare().textContent.trim(), 'disabled' in compare().attributes],
        ['Send smaller', true, 'Compare', true], 'both lines stay, off');
});

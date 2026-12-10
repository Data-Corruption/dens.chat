// Start over everywhere, for a lost device, in the settings' System: its
// card, Lost a device?, while the member is in a den this device is still
// signed in to; its dialog, a box a connected den; and what it did, the new
// key shown once in the section's place.

import { answers, findAll, has, hear, list, press, sent, settle, status, submit, type, until } from './page.js';
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { h, render as mount } from 'preact';

const { SECTIONS, SettingsDialog } = await import('../src/settings.jsx');

let copied = '';
Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'test', clipboard: { async writeText(t) { copied = t; } } }, configurable: true });

const root = document.createElement('div');
after(() => mount(null, root));

const button = (node, text) => node.find((n) => n.localName === 'button' && n.textContent.trim() === text);
const dialogs = () => findAll(root, (n) => n.attributes?.role === 'dialog' && n.attributes['aria-label'] !== 'Settings');
const cards = () => findAll(root, (n) => n.localName === 'section' && /\bcard\b/.test(n.attributes.class || ''));
const titles = () => cards().map((c) => c.find((n) => n.localName === 'h2')?.textContent.trim()).filter(Boolean);
const lost = () => cards().find((c) => c.find((n) => n.localName === 'h2')?.textContent.trim() === 'Lost a device?');

let version = 1;
const dens = [status('a'), status('b'), status('c', { seal: false }), status('f', { state: 'offline' })];
Object.assign(answers, {
    'GET /api/dens': list(version, ...dens),
    'GET /api/settings': { logLevel: 'info', logLevels: ['info', 'debug'], cacheUsed: 0, cacheLimit: 1 << 30 },
    'GET /api/hosting': { can_host: false, enabled: false },
});

// The settings hear Escape on the document, which page.js leaves deaf:
// what they listen with is kept here, for a test to press it to.
const documentKeys = [];
document.addEventListener = (type, fn) => type === 'keydown' && documentKeys.push(fn);
document.removeEventListener = (type, fn) => type === 'keydown' && documentKeys.includes(fn) && documentKeys.splice(documentKeys.indexOf(fn), 1);
// escape presses Escape as a browser tells the window's listeners, the
// capturing ones first, and then the document's.
function escape() {
    const defaultPrevented = press('Escape');
    for (const fn of [...documentKeys]) fn({ key: 'Escape', defaultPrevented, target: null });
}

let closed = 0;
mount(h(SettingsDialog, {
    section: 'system', denID: '', onSection() {}, onClose: () => closed++, navigate() {}, instance: 'test', version: 'v0', pair: '', status: {},
}), root);

test('the settings have no Linking section, and System holds Lost a device? under the local password, its one button Start over everywhere', async () => {
    assert.deepEqual(SECTIONS.map(([id]) => id), ['appearance', 'chat', 'notifications', 'voice', 'share', 'relay', 'system']);
    await until(() => lost(), 'the card');
    const at = titles();
    assert.equal(at.indexOf('Lost a device?'), at.indexOf('Local password') + 1, `after Local password, in ${at.join(', ')}`);
    const buttons = findAll(lost(), (n) => n.localName === 'button');
    assert.deepEqual(buttons.map((b) => b.textContent.trim()), ['Start over everywhere']);
    assert.ok('data-start-over-everywhere' in buttons[0].attributes);
    assert.match(buttons[0].attributes.class, /btn-ghost text-error/, 'a danger button, which opens its confirmation');
    for (const gone of ['data-link-den', 'data-link-state', 'data-unlink', 'data-reset-link', 'data-linking-ask']) {
        assert.equal(!!root.find(has(gone)), false, `no ${gone}`);
    }
});

test('Start over everywhere takes a box a connected den, says which wait offline, leaves a blank box out, and shows its key in the section\'s place', async () => {
    root.find(has('data-start-over-everywhere')).dispatch('click');
    await until(() => dialogs().length === 1, 'its dialog');
    const dialog = dialogs()[0];
    assert.equal(dialog.attributes['aria-label'], 'Start over everywhere');
    const said = dialog.find((n) => n.localName === 'p').textContent.replace(/\s+/g, ' ').trim();
    assert.equal(said, 'Makes one new DM recovery key for the dens that start over now, for a lost device. In each den, your DMs from before become unreadable to you, '
        + 'though not to the people you talked with, and your code changes, so they see your keys changed and anyone who compared codes with you does again. '
        + 'Your other devices are signed out, since they hold the old key.');
    assert.doesNotMatch(dialog.textContent, /link/i, 'nothing of a link');
    const boxes = findAll(dialog, has('data-start-over-password'));
    assert.deepEqual(boxes.map((b) => b.attributes['data-start-over-password']), ['a', 'b', 'c'], 'a box a connected den');
    assert.match(boxes[0].attributes.autocomplete, /current-password/);
    assert.equal(findAll(dialog, has('data-same-for-all')).length, 1, 'Same for all, once');
    // Each den's name and its address's host stand over its own box, each
    // an element of its own, so neither reads as the next den's.
    const named = (n) => [n.find(has('data-den-name')).textContent, n.find(has('data-den-host')).textContent];
    const fields = findAll(dialog, (n) => n.localName === 'fieldset');
    assert.deepEqual(fields.map((f) => [f.find(has('data-start-over-password')).attributes['data-start-over-password'], ...named(f.find((n) => n.localName === 'legend'))]),
        [['a', 'Den a', 'a.example'], ['b', 'Den b', 'b.example'], ['c', 'Den c', 'c.example']]);
    assert.equal(fields.some((f) => findAll(f, (n) => n.localName === 'p').length), false, 'and nothing under a box');
    const offline = findAll(dialog, has('data-start-over-offline'));
    assert.deepEqual(offline.map((n) => n.textContent.trim()), ["Den f f.example is offline: it finishes once it's connected, with a key of its own."]);
    assert.deepEqual(named(offline[0]), ['Den f', 'f.example']);

    type(boxes[0], 'pa');
    type(boxes[2], 'pc');
    await settle(20);
    answers['POST /api/dens/start-over'] = {
        seal: 'NEW1-KEY2', dens: [{ den_id: 'a', done: true }, { den_id: 'c', done: true }, { den_id: 'b', done: false, error: 'No password was given for this den.' }],
    };
    submit(dialog.find((n) => n.localName === 'form'));
    await until(() => root.find(has('data-new-seal')), 'the new key');
    assert.deepEqual(sent['POST /api/dens/start-over'], { passwords: { a: 'pa', c: 'pc' } });
    assert.equal(dialogs().length, 0, 'the dialog closed');
    assert.equal(root.find(has('data-new-seal')).textContent, 'NEW1-KEY2');
    const lines = findAll(root, has('data-started-over-den')).map((n) => `${n.attributes['data-done']}:${n.textContent.trim()}`);
    assert.deepEqual(lines, ['true:Den a a.example: started over.', 'true:Den c c.example: started over.', 'false:Den b b.example: No password was given for this den.']);
    assert.deepEqual(findAll(root, has('data-started-over-den')).map(named), [['Den a', 'a.example'], ['Den c', 'c.example'], ['Den b', 'b.example']], 'each den by its name and host');
    assert.doesNotMatch(root.find(has('data-started-over')).textContent, /Reset link/, 'and nothing to reset after it');
    assert.equal(!!lost(), false, "in the section's place");
    assert.equal(titles().includes('Local password'), false);

    const done = button(root, 'Done');
    assert.equal(done.attributes.disabled, 'true', 'Done waits for the key to be copied');
    button(root, 'Copy').dispatch('click');
    await until(() => button(root, 'Done').attributes.disabled === undefined, 'Done let through');
    assert.equal(copied, 'NEW1-KEY2');
    button(root, 'Done').dispatch('click');
    await until(() => lost(), 'the section again');
    assert.equal(!!root.find(has('data-new-seal')), false, 'and the key shown only the once');
});

test('Same for all hides the other boxes and sends the first to each connected den', async () => {
    root.find(has('data-start-over-everywhere')).dispatch('click');
    await until(() => dialogs().length === 1, 'its dialog');
    const dialog = () => dialogs()[0];
    dialog().find(has('data-same-for-all')).dispatch('change', { currentTarget: { checked: true } });
    await until(() => findAll(dialog(), has('data-start-over-password')).length === 1, 'one box');
    type(dialog().find(has('data-start-over-password')), 'same one');
    await settle(20);
    answers['POST /api/dens/start-over'] = { seal: 'K', dens: [] };
    submit(dialog().find((n) => n.localName === 'form'));
    await until(() => root.find(has('data-new-seal')), 'the new key');
    assert.deepEqual(sent['POST /api/dens/start-over'], { passwords: { a: 'same one', b: 'same one', c: 'same one' } });
    button(root, 'Copy').dispatch('click');
    await until(() => button(root, 'Done').attributes.disabled === undefined, 'Done let through');
    button(root, 'Done').dispatch('click');
    await until(() => lost(), 'the section again');
});

test('Start over everywhere refused keeps its dialog and says why, and Escape closes the dialog before the settings', async () => {
    root.find(has('data-start-over-everywhere')).dispatch('click');
    await until(() => dialogs().length === 1, 'its dialog');
    const inner = globalThis.fetch;
    const line = "No den started over. Check each den's password, and that it's connected.";
    globalThis.fetch = async (path, opts = {}) => {
        if (path === '/api/dens/start-over') return { ok: false, status: 400, headers: { get: () => null }, text: async () => JSON.stringify({ error: line }) };
        return inner(path, opts);
    };
    try {
        type(dialogs()[0].find(has('data-start-over-password')), 'wrong');
        await settle(20);
        submit(dialogs()[0].find((n) => n.localName === 'form'));
        await until(() => dialogs()[0]?.textContent.includes(line), "the service's line");
    } finally {
        globalThis.fetch = inner;
    }
    assert.equal(!!root.find(has('data-new-seal')), false);
    assert.ok(documentKeys.length > 0, "the settings' own Escape heard");
    escape();
    await until(() => dialogs().length === 0, 'the dialog closed');
    assert.equal(closed, 0, 'the settings still open');
    assert.ok(lost());
    escape();
    assert.equal(closed, 1, 'and the next Escape closes them');
});

test('Start over everywhere passes over a den that signed this device out, saying so, and one it was removed from, saying nothing', async () => {
    hear({ t: 'dens', d: list(++version, ...dens, status('r', { state: 'revoked' }), status('m', { state: 'removed' })) });
    await settle(20);
    root.find(has('data-start-over-everywhere')).dispatch('click');
    await until(() => dialogs().length === 1, 'its dialog');
    const dialog = dialogs()[0];
    assert.deepEqual(findAll(dialog, has('data-start-over-offline')).map((n) => n.attributes['data-start-over-offline']), ['f'], 'offline, the offline den alone');
    assert.deepEqual(findAll(dialog, has('data-start-over-signed-out')).map((n) => n.textContent.trim()), ["You're signed out of Den r r.example: it isn't started over."]);
    assert.doesNotMatch(dialog.textContent, /Den m/, 'and nothing of the den it was removed from');
    assert.equal(findAll(dialog, has('data-start-over-password')).some((b) => ['r', 'm'].includes(b.attributes['data-start-over-password'])), false, 'no box for either');
    button(dialog, 'Cancel').dispatch('click');
    await until(() => dialogs().length === 0, 'the dialog closed');
});

test("a den's name is text in the dialog, beside its address's host", async () => {
    const name = `<img src=x onerror=alert(1)>${'W'.repeat(300)}`;
    hear({ t: 'dens', d: list(++version, status('h', { name })) });
    await settle(20);
    root.find(has('data-start-over-everywhere')).dispatch('click');
    await until(() => dialogs().length === 1, 'its dialog');
    assert.ok(dialogs()[0].textContent.includes(name), 'as typed');
    assert.ok(dialogs()[0].textContent.includes('h.example'));
    assert.equal(findAll(root, (n) => n.localName === 'img' || n.localName === 'script').length, 0, 'and no element of it');
    assert.equal(findAll(dialogs()[0], has('data-same-for-all')).length, 1, 'Same for all beside the one box too');
    button(dialogs()[0], 'Cancel').dispatch('click');
    await until(() => dialogs().length === 0, 'the dialog closed');
});

test('with no den this device is still in, System holds no Lost a device?', async () => {
    hear({ t: 'dens', d: list(++version, status('r', { state: 'revoked' }), status('m', { state: 'removed' })) });
    await until(() => !lost(), 'the card gone');
    assert.ok(titles().includes('Local password'), 'the rest of System still there');
    hear({ t: 'dens', d: list(++version) });
    await settle(20);
    assert.equal(!!lost(), false, 'nor with no den at all');
    hear({ t: 'dens', d: list(++version, status('a', { state: 'offline' })) });
    await until(() => lost(), 'back with a den offline');
});

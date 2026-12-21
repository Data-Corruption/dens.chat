// The Flatpak's Unlock screen taken from under the member, as the keyring
// opens Dens while the page waits for the local password: the app shows,
// and the password they go on typing, half typed or not yet begun, reaches
// no message box, where its Enter would send it. Their own Unlock leaves
// the box the focus, as any page's opening does.

import { answers, asked, browser, drop, findAll, has, keyOn, list, press, rooted, settle, status, submit, view } from './page.js';
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { h, render as mount } from 'preact';

browser.open('/den/a/10');
globalThis.window.matchMedia = (q) => ({ matches: q !== '(pointer: coarse)', addEventListener() {}, removeEventListener() {} });
const body = rooted();
const { App } = await import('../src/app.jsx');
const { dens } = await import('../src/chat/denstore.js');

const root = body.appendChild(document.createElement('div'));
after(() => {
    mount(null, root);
    dens().stop();
});
const proto = Object.getPrototypeOf(document.createElement('div'));
proto.getClientRects = () => [{}];
// The focus's owner tells a field by its tag, which dom.js leaves out.
Object.defineProperty(proto, 'tagName', { configurable: true, get() { return this.localName.toUpperCase(); } });
// The page's keys ask a field what it is.
proto.matches ??= function matches(selector) {
    return selector === '[data-message-box]' && 'data-message-box' in (this.attributes || {});
};
const box = () => root.find(has('data-message-box'));
document.querySelectorAll = (selector) => {
    if (selector === '[data-message-box]') return findAll(root, has('data-message-box'));
    return selector.includes('[role="dialog"]') ? findAll(root, (n) => n.attributes?.role === 'dialog') : [];
};

const LOCKED = { passwordSet: true, locked: true, remember: { on: true } };
const OPEN = { passwordSet: true, locked: false, remember: { on: true } };
const POST = 'POST /api/dens/a/channels/10/messages';
Object.assign(answers, {
    'GET /api/status': LOCKED,
    'GET /api/dens': list(1, status('a')),
    'GET /api/dens/a/state': view('a'),
    'GET /api/dens/a/channels/10/messages': { messages: [] },
    [POST]: () => ({ id: '900', channel_id: '10', author_id: '1', created_at: Date.now(), revision: 1, text: 'x' }),
    'POST /api/unlock': () => {
        answers['GET /api/status'] = OPEN;
        return {};
    },
});

const field = () => root.find((n) => n.localName === 'input' && n.attributes.type === 'password');

// shows waits for what the page polls for, which takes it two seconds.
async function shows(cond, what) {
    for (let i = 0; i < 100; i++) {
        if (cond()) return;
        await settle(50);
    }
    throw new Error(`timed out waiting for ${what}`);
}

// typeOn presses each key where the focus is, as a member types on without
// looking up, a letter into whatever field takes it, and says where each
// landed. A browser takes the focus off a field that leaves the page.
function typeOn(keys) {
    const where = [];
    for (const key of keys) {
        if (!document.activeElement?.isConnected) document.activeElement = body;
        const at = document.activeElement;
        if (at === body) press(key);
        else keyOn(at, key);
        const now = document.activeElement;
        where.push(now === box() ? 'box' : now === body ? 'page' : now.localName);
        if (now === box() && key !== 'Enter') {
            now.value = (now.value || '') + key;
            now.dispatch('input', { target: now });
        }
    }
    return where;
}

// locked has the page show the Unlock screen: as it opens, and after that
// with Dens come back locked under it, as the Flatpak's does when it
// starts again, after a press of Escape, which ends what the member typed
// in last.
let mounted = false;
async function locked() {
    answers['GET /api/status'] = LOCKED;
    if (!mounted) {
        mounted = true;
        mount(h(App, { instance: 'test', version: 'v0' }), root);
    } else if (!field()) {
        press('Escape');
        drop();
    }
    await shows(() => !!field(), 'the Unlock screen');
    await settle(30);
}

test('the keyring opens Dens before a letter of the local password, and as it is half typed: the password typed on reaches no message box, and its Enter sends nothing', { timeout: 30000 }, async () => {
    for (const typed of ['', 'corr']) {
        const what = typed ? 'half typed' : 'not yet begun';
        await locked();
        const f = field();
        f.focus();
        for (const letter of typed) keyOn(f, letter);
        answers['GET /api/status'] = OPEN;
        await shows(() => !!box(), `the app, the password ${what}`);
        await settle(50);
        const before = asked.filter((k) => k === POST).length;
        const where = typeOn([...'ect-horse', 'Enter']);
        await settle(50);
        assert.deepEqual(where.filter((w) => w !== 'page'), [], `${what}: every key stays on the page`);
        assert.equal(box().value || '', '', `${what}: the box holds nothing`);
        assert.equal(asked.filter((k) => k === POST).length, before, `${what}: nothing is sent`);
    }
});

test("the member's own Unlock, by Enter, opens the app with its message box holding the focus", { timeout: 30000 }, async () => {
    await locked();
    const f = field();
    f.focus();
    for (const letter of 'correct') keyOn(f, letter);
    keyOn(f, 'Enter');
    submit(root.find((n) => n.localName === 'form'));
    await shows(() => !!box(), 'the app');
    await settle(50);
    assert.equal(document.activeElement, box());
});

// The share's row with an app's sound on offer: a button with the
// picked app's name, opening a menu of the apps playing sound under a
// first choice of none, or of the browser's own where it shares some; the
// browser Dens is in marked as carrying the call; a line for a problem or
// for nothing playing; and an app's name, which another program chose,
// drawn as text in a bdi and set in no attribute but the button's label.
// A share without it keeps its "no sound" tip.

import './dom.js';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { h, render as mount } from 'preact';

// A window wider than the phone layout, where the menu is a popup by its
// button; the popup hears presses and keys on the whole document.
const heard = {};
globalThis.window = {
    innerWidth: 1000, innerHeight: 800, addEventListener() {}, removeEventListener() {},
    matchMedia: () => ({ matches: true, addEventListener() {}, removeEventListener() {} }),
};
document.addEventListener = (type, fn) => (heard[type] = fn);
document.removeEventListener = (type) => delete heard[type];
Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { userAgent: 'Mozilla/5.0 (X11; Linux x86_64; rv:153.0) Gecko/20100101 Firefox/153.0' },
});
const Node = document.createElement('div').constructor;
Node.prototype.contains = function contains(node) {
    for (let n = node; n; n = n.parentNode) if (n === this) return true;
    return false;
};

const { ShareRow } = await import('../src/voice/voice.jsx');

const wait = (ms = 10) => new Promise((resolve) => setTimeout(resolve, ms));
const marked = (name) => (n) => n.attributes[name] !== undefined;
const all = (node, test, out = []) => {
    if (node.nodeType === 1 && test(node)) out.push(node);
    for (const child of node.childNodes || []) all(child, test, out);
    return out;
};
const call = { den: 'd1', channel: '5' };
const den = { me: '1', calls: [], names: new Map() };
const live = { status: 'live', sound: true, wanted: true, unsealed: false, preview: false, stream: null, ownSound: false };
const app = (more) => ({ picked: '', apps: [], listed: true, problem: '', ...more });
const MARKUP = '<img src=x onerror=alert(1)>';

test("an app's sound on offer: its button, and a menu of the apps playing, none first", async () => {
    const root = document.createElement('div');
    const show = (share) => mount(h(ShareRow, { call, share, den }), root);
    try {
        show({ ...live, app: app({ apps: ['Firefox', 'Game', MARKUP] }) });
        assert.equal(root.find((n) => n.attributes['aria-label'] === 'no sound'), null, 'no "no sound" tip, since the share has sound');
        const button = root.find(marked('data-app-sound-button'));
        assert.equal(button.attributes['aria-haspopup'], 'menu');
        assert.equal(button.attributes['aria-label'], 'App sound: none');
        assert.equal(button.attributes['aria-expanded'], 'false');
        assert.equal(root.find((n) => n.attributes.role === 'menu'), null, 'closed until pressed');

        button.dispatch('click', { target: button });
        await wait();
        const menu = root.find((n) => n.attributes.role === 'menu');
        assert.equal(menu.attributes['aria-label'], 'App sound');
        const choices = all(menu, (n) => n.attributes.role === 'menuitemradio');
        assert.deepEqual(choices.map((c) => c.attributes['aria-checked']), ['true', 'false', 'false', 'false']);
        assert.equal(choices[0].textContent, 'None');
        assert.equal(choices[0].attributes['data-app-sound-choice'], 'none');
        // The browser Dens is in says it carries the call, in a line of its own.
        assert.equal(choices[1].attributes['data-own-browser'], '');
        assert.equal(choices[1].find((n) => n.localName === 'bdi').textContent, 'Firefox');
        assert.equal(choices[1].textContent, 'FirefoxIncludes this call');
        assert.equal(choices[2].attributes['data-own-browser'], undefined);
        assert.equal(choices[2].textContent, 'Game');
        // A name that reads as markup is text, and in no attribute.
        assert.equal(choices[3].find((n) => n.localName === 'bdi').textContent, MARKUP);
        assert.equal(root.find((n) => n.localName === 'img'), null);
        for (const n of all(root, () => true)) {
            for (const [k, v] of Object.entries(n.attributes)) assert.ok(!v.includes('Game') && !v.includes('onerror'), `${n.localName}'s ${k}`);
        }
        assert.equal(root.find(marked('data-app-sound-line')), null, 'no line while apps play');
        // The press is the menu's: what it's open over never hears it as its own.
        let taken = 0;
        heard.keydown({ key: 'Escape', preventDefault: () => taken++ });
        assert.equal(taken, 1);
        await wait();
        assert.equal(root.find((n) => n.attributes.role === 'menu'), null, 'Escape closes it');

        // Picked, the button names it, the name drawn as text.
        show({ ...live, ownSound: true, app: app({ picked: MARKUP, apps: ['Game'] }) });
        const picked = root.find(marked('data-app-sound-button'));
        assert.equal(picked.attributes['aria-label'], `App sound: ${MARKUP}`);
        assert.equal(picked.find((n) => n.localName === 'bdi').textContent, MARKUP);
        picked.dispatch('click', { target: picked });
        await wait();
        const again = all(root, (n) => n.attributes.role === 'menuitemradio');
        assert.equal(again[0].textContent, "Browser's own", 'where the browser shares its own sound');
        assert.deepEqual(again.map((c) => c.attributes['aria-checked']), ['false', 'true', 'false'], 'the pick stays listed while it plays nothing');
        assert.equal(again[1].find((n) => n.localName === 'bdi').textContent, MARKUP);
    } finally {
        mount(null, root);
    }
});

test('the menu says in a line what stands in the way, or that nothing plays', async () => {
    const root = document.createElement('div');
    const open = async (share) => {
        mount(h(ShareRow, { call, share, den }), root);
        const button = root.find(marked('data-app-sound-button'));
        if (button.attributes['aria-expanded'] === 'false') button.dispatch('click', { target: button });
        await wait();
        return root.find(marked('data-app-sound-line'));
    };
    try {
        let line = await open({ ...live, app: app({ problem: "the shortcut helper isn't running" }) });
        assert.equal(line.attributes['data-app-sound-line'], 'problem');
        assert.equal(line.attributes.role, 'status');
        assert.equal(line.textContent, "The shortcut helper isn't running");
        assert.equal(all(root, (n) => n.attributes.role === 'menuitemradio').length, 1, 'none alone, with no list');
        line = await open({ ...live, app: app() });
        assert.equal(line.attributes['data-app-sound-line'], 'empty');
        assert.equal(line.textContent, 'Nothing is playing sound.');
        line = await open({ ...live, app: app({ listed: false }) });
        assert.equal(line, null, 'nothing said before the list comes');
    } finally {
        mount(null, root);
    }
});

test('a share with no sound and no app sound on offer keeps its tip, and has no button', () => {
    const root = document.createElement('div');
    try {
        mount(h(ShareRow, { call, share: { ...live, sound: false, app: null }, den }), root);
        assert.ok(root.find((n) => n.attributes['aria-label'] === 'no sound'));
        assert.equal(root.find(marked('data-app-sound-button')), null);
    } finally {
        mount(null, root);
    }
});

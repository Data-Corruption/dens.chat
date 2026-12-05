// The install's one answer on linking the member's accounts across dens,
// asked before any page while the service's status holds none: with a new
// install's first local password, on a card of its own for an install
// updated to it, and on link previews' card in a browser new to Dens.

import { answers, asked, has, kept, list, sent, settle, submit, type, until } from './page.js';
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { h, render as mount } from 'preact';

// A browser new to Dens, read as the page loads: links.js is imported only
// once its storage is empty.
kept.clear();
const { App } = await import('../src/app.jsx');
const { dens } = await import('../src/chat/denstore.js');

const root = document.createElement('div');
after(() => {
    mount(null, root);
    dens().stop();
});

const card = () => root.find(has('data-linking-card'));
const ask = () => root.find(has('data-linking-ask'));
const toggle = () => ask()?.find((n) => n.localName === 'input' && n.attributes.id === 'linking');
const on = (input) => 'checked' in input.attributes;
const statuses = () => asked.filter((k) => k === 'GET /api/status').length;
const form = () => root.find((n) => n.localName === 'form');
const page = () => root.find(has('data-no-dens'));

// inputs are a form's inputs of kind.
function inputs(node, kind, found = []) {
    if (node.localName === 'input' && node.attributes.type === kind) found.push(node);
    for (const child of node.childNodes || []) inputs(child, kind, found);
    return found;
}

answers['GET /api/dens'] = list(1);

// show mounts the page afresh, as it opens, for the service's status.
async function show(status) {
    mount(null, root);
    answers['GET /api/status'] = status;
    const before = statuses();
    mount(h(App, { instance: 'test', version: 'v0' }), root);
    await until(() => statuses() > before, 'the status');
}

test('a browser new to Dens on an install with an answer is asked about link previews alone', async () => {
    await show({ passwordSet: true, locked: false, linking: false });
    await until(() => root.find(has('data-link-previews')), 'link previews');
    assert.match(root.textContent, /This page is paired/);
    assert.equal(!!ask(), false, 'no switch');
    assert.equal(!!card(), false, 'nor the card that asks about linking');
});

test('a browser new to Dens on an install with no answer gets link previews and the switch on one card', async () => {
    await show({ passwordSet: true, locked: false });
    await until(() => card(), 'the card');
    assert.ok(card().find(has('data-link-previews')), 'link previews');
    assert.ok(card().find(has('data-linking-ask')), 'and the switch, on the same card');
    assert.equal(card().textContent.includes('Link your accounts'), false, "under the paired card's title");
    assert.ok(on(toggle()), 'on');
    assert.match(ask().textContent, /Link my accounts across dens/);
    assert.match(ask().textContent, /Anyone in two of your dens sees they're both you\./);
    assert.ok(ask().find((n) => n.localName === 'a' && n.attributes.href === 'https://dens.chat/docs/usage/#moving-between-dens'), 'with its guide');
    assert.equal(!!page(), false, 'before any page');

    answers['POST /api/linking'] = {};
    answers['GET /api/status'] = { passwordSet: true, locked: false, linking: true };
    const before = statuses();
    submit(form());
    await until(() => page(), 'the page');
    assert.deepEqual(sent['POST /api/linking'], { on: true });
    assert.deepEqual([kept.get('DENS_YOUTUBE'), kept.get('DENS_STEAM')], ['1', '1'], 'and the previews kept');
    assert.ok(statuses() > before, 'the status loaded again after answering');
    assert.equal(!!card(), false);
});

test("a new install's Set a local password asks about linking, on, and sends the answer with the password", async () => {
    await show({ passwordSet: false, locked: false });
    await until(() => ask(), 'the switch');
    assert.match(root.textContent, /Set a local password/);
    assert.ok(on(toggle()), 'on');
    assert.equal(!!root.find(has('data-link-previews')), false, 'previews answered already in this browser');
    toggle().dispatch('change', { currentTarget: { checked: false } });
    await settle();
    assert.equal(on(toggle()), false);
    const [password, confirm] = inputs(form(), 'password');
    type(password, 'correct horse');
    type(confirm, 'correct horse');
    await settle(20);
    answers['POST /api/password'] = {};
    answers['GET /api/status'] = { passwordSet: true, locked: false, linking: false };
    submit(form());
    await until(() => page(), 'the page');
    assert.deepEqual(sent['POST /api/password'], { password: 'correct horse', remember: false, linking: false });
    assert.equal(!!card(), false, 'and nothing asks again');
});

test("a first local password sends no answer where the service holds one", async () => {
    await show({ passwordSet: false, locked: false, linking: true });
    await until(() => form(), 'the form');
    assert.equal(!!ask(), false, 'no switch');
    const [password, confirm] = inputs(form(), 'password');
    type(password, 'correct horse');
    type(confirm, 'correct horse');
    await settle(20);
    answers['GET /api/status'] = { passwordSet: true, locked: false, linking: true };
    submit(form());
    await until(() => page(), 'the page');
    assert.deepEqual(sent['POST /api/password'], { password: 'correct horse', remember: false });
});

test('an updated install with no answer gets a card of its own before any page, and sends what the switch says', async () => {
    await show({ passwordSet: true, locked: false });
    await until(() => card(), 'the card');
    assert.match(card().textContent, /Link your accounts/);
    assert.match(card().textContent, /A friend in two of your dens becomes one conversation\./);
    assert.equal(!!card().find(has('data-link-previews')), false, 'the switch alone');
    assert.ok(on(toggle()), 'on');
    const buttons = [];
    (function walk(n) {
        if (n.localName === 'button') buttons.push(n.textContent.trim());
        for (const c of n.childNodes || []) walk(c);
    })(card());
    assert.deepEqual(buttons.filter((b) => b !== 'Open the guide'), ['Continue'], 'and one button, Continue');
    assert.equal(!!page(), false, 'before any page');

    toggle().dispatch('change', { currentTarget: { checked: false } });
    await settle();
    answers['GET /api/status'] = { passwordSet: true, locked: false, linking: false };
    submit(form());
    await until(() => page(), 'the page');
    assert.deepEqual(sent['POST /api/linking'], { on: false });
});

test('an answer, off or on, asks nothing', async () => {
    for (const linking of [false, true]) {
        await show({ passwordSet: true, locked: false, linking });
        await until(() => page(), `the page with ${linking}`);
        assert.equal(!!card(), false, `nothing asked with ${linking}`);
        assert.equal(!!ask(), false);
    }
});

test('an answer another page gave meanwhile stands, and the page opens', async () => {
    await show({ passwordSet: true, locked: false });
    await until(() => card(), 'the card');
    const inner = globalThis.fetch;
    globalThis.fetch = async (path, opts = {}) => {
        if (path === '/api/linking') {
            return { ok: false, status: 409, headers: { get: () => null }, text: async () => JSON.stringify({ error: 'The answer is given.' }) };
        }
        return inner(path, opts);
    };
    try {
        answers['GET /api/status'] = { passwordSet: true, locked: false, linking: true };
        submit(form());
        await until(() => page(), 'the page');
        assert.doesNotMatch(root.textContent, /The answer is given/);
    } finally {
        globalThis.fetch = inner;
    }
});

test("an answer another page gave that isn't the switch's keeps the card, saying so, and shows the answer that stands", async () => {
    await show({ passwordSet: true, locked: false });
    await until(() => card(), 'the card');
    toggle().dispatch('change', { currentTarget: { checked: false } });
    await settle();
    const inner = globalThis.fetch;
    const refused = "Linking is answered already: each den's switch is in the settings.";
    globalThis.fetch = async (path, opts = {}) => {
        if (path === '/api/linking') return { ok: false, status: 409, headers: { get: () => null }, text: async () => JSON.stringify({ error: refused }) };
        return inner(path, opts);
    };
    try {
        answers['GET /api/status'] = { passwordSet: true, locked: false, linking: true };
        submit(form());
        await until(() => card()?.textContent.includes(refused), "the service's line");
        assert.equal(!!page(), false, 'the card stays');
        assert.ok(on(toggle()), 'showing the answer that stands');
        submit(form());
        await until(() => page(), 'the page, once the member goes on');
    } finally {
        globalThis.fetch = inner;
    }
});

test('a refusal of the answer shows, and the card stays', async () => {
    await show({ passwordSet: true, locked: false });
    await until(() => card(), 'the card');
    delete answers['POST /api/linking'];
    submit(form());
    await until(() => /no such thing/.test(card()?.textContent || ''), 'the refusal');
    assert.equal(!!page(), false);
});

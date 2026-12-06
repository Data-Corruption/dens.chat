// A new install's first screen, Set a local password, in a browser new to
// Dens: the password, with link previews asked beside it, and nothing
// else; Set password sends the password alone, keeps the previews in the
// browser, and opens the page.

import { answers, has, kept, list, sent, settle, submit, type, until } from './page.js';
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

const form = () => root.find((n) => n.localName === 'form');
// inputs are a node's inputs.
function inputs(node, found = []) {
    if (node.localName === 'input') found.push(node);
    for (const child of node.childNodes || []) inputs(child, found);
    return found;
}

answers['GET /api/status'] = { passwordSet: false, locked: false };
answers['GET /api/dens'] = list(1);

test('Set a local password asks for the password and about link previews, and sends the password alone', async () => {
    mount(h(App, { instance: 'test', version: 'v0' }), root);
    await until(() => form(), 'the form');
    assert.match(root.textContent, /Set a local password/);
    assert.ok(root.find(has('data-link-previews')), 'link previews beside it');
    assert.equal(!!root.find(has('data-linking-ask')), false, 'and nothing about linking accounts');
    assert.equal(inputs(form()).filter((i) => i.attributes.type === 'checkbox' && i.attributes.id === 'linking').length, 0);
    const [password, confirm] = inputs(form()).filter((i) => i.attributes.type === 'password');
    type(password, 'correct horse');
    type(confirm, 'correct horse');
    await settle(20);
    answers['POST /api/password'] = {};
    answers['GET /api/status'] = { passwordSet: true, locked: false };
    submit(form());
    await until(() => root.find(has('data-no-dens')), 'the page');
    assert.deepEqual(sent['POST /api/password'], { password: 'correct horse', remember: false });
    assert.deepEqual([kept.get('DENS_YOUTUBE'), kept.get('DENS_STEAM')], ['1', '1'], 'the previews kept');
    assert.equal(sent['POST /api/linking'], undefined);
});

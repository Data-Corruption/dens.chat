// A new account's forms, the invite's join and Create your den, for an
// install already in a den: the account's fields and nothing more, sent as
// the den takes them.

import { answers, findAll, has, list, sent, settle, status, submit, type, until } from './page.js';
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { h, render as mount } from 'preact';

const { AddDen, HostDen } = await import('../src/addden.jsx');

const root = document.createElement('div');
after(() => mount(null, root));

const form = () => root.find((n) => n.localName === 'form');
const inputs = () => findAll(form(), (n) => n.localName === 'input');
const button = (text) => root.find((n) => n.localName === 'button' && n.textContent.trim() === text);
const none = () => {};

answers['POST /api/dens/preview'] = { den: { name: 'Den j', url: 'https://j.example' } };
answers['POST /api/dens/join'] = { den: status('j'), recovery_codes: [], seal: '', seal_new: false };
answers['POST /api/den'] = { den: status('h'), recovery_codes: [], seal: '', seal_new: false };
answers['GET /api/dens'] = list(1);

test('joining as someone new, with the install in a den already, asks the account alone and sends it alone', async () => {
    mount(h(AddDen, { start: {}, signIns: [], dens: [status('a'), status('b')], offerHosting: false, onJoined: none, onSignedIn: none, onClose: none, onPending: none }), root);
    await until(() => root.find(has('data-add', 'invite')), 'Add a den');
    root.find(has('data-add', 'invite')).dispatch('click');
    await until(() => root.find(has('data-way', 'invite')), "the invite's box");
    const way = root.find(has('data-way', 'invite'));
    type(way.find((n) => n.localName === 'input'), 'dens1:abc');
    await settle(20);
    submit(way);
    await until(() => button('Join as someone new'), "the invite's den");
    button('Join as someone new').dispatch('click');
    await until(() => /Display name/.test(root.textContent), 'the account');
    assert.deepEqual(inputs().map((i) => i.attributes.type || 'text'), ['text', 'text', 'password', 'password'], 'no box but the account\'s');
    assert.equal(!!root.find(has('id', 'link-den')), false);
    const [username, display, password, confirm] = inputs();
    type(username, 'me');
    type(display, 'Me');
    type(password, 'correct horse');
    type(confirm, 'correct horse');
    await settle(20);
    submit(form());
    await until(() => sent['POST /api/dens/join'], 'the join');
    assert.deepEqual(sent['POST /api/dens/join'], { invite: 'dens1:abc', username: 'me', display_name: 'Me', password: 'correct horse' });
});

test('Create your den, with the install in a den already, sends the den and its owner\'s account alone', async () => {
    mount(null, root);
    mount(h(HostDen, { hosting: { can_host: true, enabled: true, created: false }, onJoined: none, onClose: none }), root);
    await until(() => form(), 'the setup');
    assert.equal(findAll(form(), (n) => n.localName === 'input' && n.attributes.type === 'checkbox').length, 0, 'no box');
    const [name, url, username, display, password, confirm] = inputs();
    type(name, 'Den h');
    type(url, 'https://h.example');
    type(username, 'me');
    type(display, 'Me');
    type(password, 'correct horse');
    type(confirm, 'correct horse');
    await settle(20);
    submit(form());
    await until(() => sent['POST /api/den'], 'the den made');
    assert.deepEqual(sent['POST /api/den'], { name: 'Den h', url: 'https://h.example', username: 'me', display_name: 'Me', password: 'correct horse' });
});

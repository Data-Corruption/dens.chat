// The box that links a new account, in the invite's join and Create your
// den once the install is in a den: starting at the install's answer, sent
// as link, and absent at a first den and at a sign-in, which send none.

import { answers, findAll, has, list, sent, settle, status, submit, type, until, view } from './page.js';
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { h, render as mount } from 'preact';

const { AddDen, HostDen } = await import('../src/addden.jsx');

const root = document.createElement('div');
after(() => mount(null, root));

const box = () => root.find((n) => n.localName === 'input' && n.attributes.id === 'link-den');
const form = () => root.find((n) => n.localName === 'form');
const inputs = () => findAll(form(), (n) => n.localName === 'input' && n.attributes.type !== 'checkbox');
const button = (text) => root.find((n) => n.localName === 'button' && n.textContent.trim() === text);
const none = () => {};

answers['POST /api/dens/preview'] = { den: { name: 'Den j', url: 'https://j.example' } };
answers['POST /api/dens/join'] = { den: status('j'), recovery_codes: [], seal: '', seal_new: false };
answers['POST /api/den'] = { den: status('h'), recovery_codes: [], seal: '', seal_new: false };
answers['GET /api/dens'] = list(1);

// invited mounts Add a den for an install in dens, which answered
// linking, and goes from the invite to its den's choice.
async function invited(dens, linking = true) {
    mount(null, root);
    mount(h(AddDen, { start: {}, signIns: [], dens, offerHosting: false, linking, onJoined: none, onSignedIn: none, onClose: none, onPending: none }), root);
    await until(() => root.find(has('data-way', 'invite')), 'Add a den');
    const way = root.find(has('data-way', 'invite'));
    type(way.find((n) => n.localName === 'input'), 'dens1:abc');
    await settle(20);
    submit(way);
    await until(() => button('Join as someone new'), "the invite's den");
}

async function fill() {
    const [username, display, password, confirm] = inputs();
    type(username, 'me');
    type(display, 'Me');
    type(password, 'correct horse');
    type(confirm, 'correct horse');
    await settle(20);
}

test('joining as someone new, once the install is in a den, shows the box ticked on an install that answered On, and sends it as link', async () => {
    await invited([status('a')]);
    button('Join as someone new').dispatch('click');
    await until(() => box(), 'the box');
    assert.ok('checked' in box().attributes, 'ticked');
    assert.match(root.textContent, /Link this account to my other dens/);
    await fill();
    submit(form());
    await until(() => sent['POST /api/dens/join'], 'the join');
    assert.equal(sent['POST /api/dens/join'].link, true);

    delete sent['POST /api/dens/join'];
    await invited([status('a')]);
    button('Join as someone new').dispatch('click');
    await until(() => box(), 'the box');
    box().dispatch('change', { currentTarget: { checked: false } });
    await settle();
    assert.equal('checked' in box().attributes, false, 'unticked');
    await fill();
    submit(form());
    await until(() => sent['POST /api/dens/join'], 'the join');
    assert.equal(sent['POST /api/dens/join'].link, false, 'unticked, it keeps this den apart');
});

test('the box starts unticked on an install that answered Off, and ticking it sends link true', async () => {
    delete sent['POST /api/dens/join'];
    await invited([status('a')], false);
    button('Join as someone new').dispatch('click');
    await until(() => box(), 'the box');
    assert.equal('checked' in box().attributes, false, 'unticked');
    box().dispatch('change', { currentTarget: { checked: true } });
    await settle();
    assert.ok('checked' in box().attributes, 'ticked');
    await fill();
    submit(form());
    await until(() => sent['POST /api/dens/join'], 'the join');
    assert.equal(sent['POST /api/dens/join'].link, true);

    delete sent['POST /api/dens/join'];
    await invited([status('a')], false);
    button('Join as someone new').dispatch('click');
    await until(() => box(), 'the box');
    await fill();
    submit(form());
    await until(() => sent['POST /api/dens/join'], 'the join');
    assert.equal(sent['POST /api/dens/join'].link, false, 'left unticked, it keeps this den apart');
});

test("a first den shows no box and sends no link, so the install's answer stands", async () => {
    delete sent['POST /api/dens/join'];
    await invited([]);
    button('Join as someone new').dispatch('click');
    await until(() => /Display name/.test(root.textContent), 'the account');
    assert.equal(!!box(), false);
    await fill();
    submit(form());
    await until(() => sent['POST /api/dens/join'], 'the join');
    assert.equal('link' in sent['POST /api/dens/join'], false);
});

test('signing in shows no box and sends no link', async () => {
    await invited([status('a')]);
    answers['POST /api/dens/signin'] = { den: { den_id: 'j', name: 'Den j', url: 'https://j.example', seal: true }, recovery_codes_left: 3, signed_out: 0 };
    button('Sign in to my account there').dispatch('click');
    await until(() => /Den password/.test(root.textContent), 'the sign-in');
    assert.equal(!!box(), false);
    const [username, password] = inputs();
    type(username, 'me');
    type(password, 'correct horse');
    await settle(20);
    submit(form());
    await until(() => sent['POST /api/dens/signin'], 'the sign-in sent');
    assert.equal('link' in sent['POST /api/dens/signin'], false);
});

test("Create your den asks about the owner's link only once the install is in a den, starting at the install's answer", async () => {
    const hosting = { can_host: true, enabled: true, created: false };
    mount(null, root);
    mount(h(HostDen, { hosting, onJoined: none }), root);
    await until(() => root.find(has('data-host-den')), 'the setup');
    assert.equal(!!box(), false, 'on the page with no den');

    mount(null, root);
    mount(h(HostDen, { hosting, linkable: true, linking: false, onJoined: none, onClose: none }), root);
    await until(() => box(), 'the box');
    assert.equal('checked' in box().attributes, false, 'unticked on an install that answered Off');

    mount(null, root);
    mount(h(HostDen, { hosting, linkable: true, linking: true, onJoined: none, onClose: none }), root);
    await until(() => box(), 'the box');
    assert.ok('checked' in box().attributes, 'ticked on one that answered On');
    box().dispatch('change', { currentTarget: { checked: false } });
    await settle();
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
    assert.equal(sent['POST /api/den'].link, false);
});

test("Add a den over the page starts the box at the install's answer the status gives", async () => {
    const { App } = await import('../src/app.jsx');
    const { dens } = await import('../src/chat/denstore.js');
    const { openAddDen } = await import('../src/ui/dialogs.js');
    answers['GET /api/status'] = { passwordSet: true, locked: false, linking: false };
    answers['GET /api/dens'] = list(2, status('a'));
    answers['GET /api/dens/a/state'] = view('a');
    mount(null, root);
    mount(h(App, { instance: 'test', version: 'v0' }), root);
    try {
        await until(() => root.find(has('data-frame')), 'the frame');
        openAddDen();
        await until(() => root.find(has('data-way', 'invite')), 'Add a den');
        const way = root.find(has('data-way', 'invite'));
        type(way.find((n) => n.localName === 'input'), 'dens1:abc');
        await settle(20);
        submit(way);
        await until(() => button('Join as someone new'), "the invite's den");
        button('Join as someone new').dispatch('click');
        await until(() => box(), 'the box');
        assert.equal('checked' in box().attributes, false, 'unticked, the install having answered Off');
    } finally {
        mount(null, root);
        dens().stop();
    }
});

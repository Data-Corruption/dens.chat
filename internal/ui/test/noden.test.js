// With no den joined there is no frame: the page is the screen that adds
// one, whatever the address, with what the home page held but its list.
// Add a den and Add device's code open from anywhere by their openers, and
// the codes a join gives are a screen only Done closes, after which the
// member lands in the den.

import { answers, browser, button, click, dialog, findAll, has, hear, kept, list, sent, settle, status, submit, type, until, view } from './page.js';
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { h, render as mount } from 'preact';
import made from '../../denclient/testdata/qrcodes.json';

browser.open('/den/gone/11');
// The update's notice, dismissed in a den before this device left it.
kept.set('DENS_UPDATE_DISMISSED', 'v1.17.0|Dens v1.18.0 is available. To update, run:');
const { App } = await import('../src/app.jsx');
const { dens } = await import('../src/chat/denstore.js');
const { openAddDen, openAddDevice } = await import('../src/ui/dialogs.js');

const root = document.createElement('div');
after(() => {
    mount(null, root);
    dens().stop();
});
const open = () => findAll(root, dialog);
const cog = () => root.find((n) => n.localName === 'a' && n.attributes.href === '/settings' && n.attributes['aria-label'] === 'Settings');
const inputs = (form) => findAll(form, (n) => n.localName === 'input');
const pending = { id: 's1', url: 'https://den.example.com', username: 'bob', stage: 'waiting', checked: false, expires_at: Date.now() + 600000 };
const none = (version, more = {}) => ({ ...list(version), hosting: { can_host: true, enabled: false }, ...more });

let copied = '';
Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'test', clipboard: { async writeText(t) { copied = t; } } }, configurable: true });

Object.assign(answers, {
    'GET /api/status': { passwordSet: true, locked: false, linking: true, version: 'v1.17.0', updateVersion: 'v1.18.0', updateCommand: 'sudo dens update' },
    'GET /api/dens': none(1, { sign_ins: [pending] }),
    'GET /api/dens/j/state': view('j'),
    'GET /api/dens/j/channels/10/messages': { messages: [] },
});

test('with no den the page is the screen that adds one, whatever the address', async () => {
    mount(h(App, { instance: 'test', version: 'v0' }), root);
    await until(() => root.find(has('data-no-dens')), 'the screen');
    assert.equal(browser.path(), '/den/gone/11', 'at the address it opened at');
    assert.equal(!!root.find(has('data-frame')), false);
    assert.equal(!!root.find(has('data-rail')), false, 'no rail');
    assert.equal(!!root.find(has('data-strip')), false, 'and no strip');
    assert.ok(cog(), "the settings' cog");
    assert.ok(root.find(button('Add a den')));
    assert.ok(root.find(button('Host one on this computer')), 'where this install can host');
    assert.ok(root.find(has('data-home-call')), "Relay's bar and the call's box");
    const notice = root.find(has('data-update-notice'));
    assert.match(notice.textContent, /sudo dens update/, "the update's notice, whatever was dismissed");
    assert.equal(!!notice.find(button('Dismiss')), false);
    const card = root.find(has('data-signin-steps'));
    assert.match(card.textContent, /den\.example\.com.*Waiting for your other device/, 'a sign-in waiting here, as a card');
});

test("hosting's setup shows there once hosting is on, beside Add a den and the cog", async () => {
    hear({ t: 'dens', d: none(2, { hosting: { can_host: true, enabled: true, owned: false, created: true, name: 'Den h' } }) });
    await until(() => root.find(has('data-host-den')), "hosting's setup");
    assert.equal(open().length, 0, 'on the page, not over it');
    assert.match(root.textContent, /Finish setting up Den h/);
    assert.ok(cog() && root.find(button('Add a den')));
    assert.equal(!!root.find(button('Host one on this computer')), false);
    assert.equal(!!root.find(has('data-signin-steps')), false, 'the sign-in gone with the list that held it');
    assert.equal(!!root.find(has('id', 'link-den')), false, 'and no link box for a first den');
    hear({ t: 'dens', d: none(3) });
    await until(() => !root.find(has('data-host-den')), 'the setup gone');
});

test("Add a den opens by its opener, and a join's codes close only by Done, which lands the member in the den", async () => {
    openAddDen();
    await until(() => open()[0]?.find(has('data-way', 'invite')), 'Add a den');
    assert.equal(open()[0].attributes['aria-label'], 'Add a den');
    answers['POST /api/dens/preview'] = { den: { name: 'Den j', url: 'https://j.example' } };
    const invite = open()[0].find(has('data-way', 'invite'));
    type(inputs(invite)[0], 'dens1:abc');
    await settle(20);
    submit(invite);
    await until(() => open()[0]?.find(button('Join as someone new')), "the invite's den");
    click(open()[0].find(button('Join as someone new')));
    await until(() => /Display name/.test(open()[0]?.textContent || ''), 'the account');
    const joined = status('j');
    answers['POST /api/dens/join'] = { den: joined, recovery_codes: ['AAAA-BBBB'], seal: 'KEY1', seal_new: true };
    answers['GET /api/dens'] = { ...list(4, joined), hosting: { can_host: true, enabled: false } };
    const form = open()[0].find((n) => n.localName === 'form');
    assert.equal(inputs(form).length, 4, 'with no link box for a first den');
    const [username, display, password, confirm] = inputs(form);
    type(username, 'me');
    type(display, 'Me');
    type(password, 'correct horse');
    type(confirm, 'correct horse');
    await settle(20);
    submit(form);
    await until(() => /Save your recovery codes/.test(root.textContent), 'the codes');
    assert.equal(sent['POST /api/dens/join'].invite, 'dens1:abc');
    assert.equal('link' in sent['POST /api/dens/join'], false, "the install's answer standing");
    assert.equal(open().length, 0, 'a screen, not a dialog');
    assert.equal(!!root.find(has('aria-label', 'Close')), false);
    assert.equal(!!root.find(has('data-no-dens')), false, 'in place of the page');
    assert.equal(root.find(button('Done')).attributes.disabled, 'true');

    // The list has the den by now, and the codes stay until Done.
    await until(() => dens().list().dens.length === 1, 'the den in the list');
    await settle(50);
    assert.match(root.textContent, /AAAA-BBBB/);
    assert.equal(!!root.find(has('data-frame')), false);
    openAddDen();
    await settle(50);
    assert.equal(open().length, 0, 'nothing opens over them');

    click(root.find(button('Copy')));
    await until(() => root.find(button('Done')).attributes.disabled === undefined, 'Done let through');
    assert.match(copied, /AAAA-BBBB/);
    click(root.find(button('Done')));
    await until(() => root.find(has('data-frame')) && browser.path() === '/den/j', 'the den they joined');
    await until(() => /general-j/.test(root.find(has('data-pane', 'list')).textContent), "the den's channels");
    assert.ok(root.find(has('data-rail-den', 'j')));
    await until(() => kept.get('DENS_LAST_PLACE') === '/den/j', 'the den kept as the last place');
    assert.equal(open().length, 0, 'and what was asked for behind the codes stays shut');
});

test("Add device's code opens by its opener for a den of the list, and gives way to a sign-in that asks", async () => {
    answers['GET /api/dens/j/device-code'] = { code: made.codes[2], url: 'https://j.example', username: 'me' };
    openAddDevice('j');
    await until(() => open()[0]?.find(has('data-add-device')), "Add device's code");
    assert.equal(open()[0].attributes['aria-label'], 'Add device');
    assert.match(open()[0].textContent, /Den j.*https:\/\/j\.example.*me/);
    assert.ok(open()[0].find(has('data-qr')));

    const r = { id: 'r1', label: 'Laptop (Linux)', requested_at: 1, expires_at: Date.now() + 600000 };
    hear({ t: 'dens', d: { ...list(5, status('j', { requests: [r] })), hosting: { can_host: true, enabled: false } } });
    await until(() => open().length === 1 && open()[0].attributes['aria-label'] === 'Sign-in request', "the request's dialog in its place");

    openAddDevice('nowhere');
    await settle(50);
    assert.equal(open().length, 1, 'a den this device is not in has no code');
});

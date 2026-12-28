// Adding a device by one code: what the device that's in shows at each
// stage of the link in the dens list, and what the new one asks and shows.

import { addressed, answers, browser, button, click, dialog, findAll, has, hear, list, sent, settle, status, submit, type, until, view } from './page.js';
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { h, render as mount } from 'preact';
import made from '../../denclient/testdata/qrcodes.json';

browser.open('/den/a');
const { App } = await import('../src/app.jsx');
const { dens } = await import('../src/chat/denstore.js');
const { openAddDen, openAddDevice } = await import('../src/ui/dialogs.js');
const { linkDen, linkBlocked } = await import('../src/private/link.jsx');

const root = document.createElement('div');
after(() => {
    mount(null, root);
    dens().stop();
});
const open = () => findAll(root, dialog);
const inputs = () => findAll(open()[0], (n) => n.localName === 'input');
const soon = () => Date.now() + 180000;
let version = 1;
const joined = [status('a'), status('b', { links: true }), status('c', { links: true })];
const show = (more = {}, ds = joined) => hear({ t: 'dens', d: { ...list(++version, ...ds), ...more } });
const link = (stage, more = {}) => ({ id: 'l1', den_id: 'b', den_name: 'Den b', stage, expires_at: soon(), ...more });
const deletes = () => addressed.filter((a) => /^DELETE /.test(a));

Object.assign(answers, {
    'GET /api/status': { passwordSet: true, locked: false },
    'GET /api/dens': list(1, ...joined),
    'GET /api/dens/a/state': view('a'),
    'GET /api/dens/b/state': view('b'),
    'GET /api/dens/c/state': view('c'),
    'POST /api/dens/b/link': { id: 'l1', url: 'https://b.example', secret: 'ABCD-EFGH-IJKL-MNOP', code: made.codes[2] },
    'POST /api/dens/c/link': { id: 'l2', url: 'https://c.example', secret: 'QRST-UVWX-YZ23-4567', code: made.codes[2] },
    'POST /api/links/l1/allow': '',
    'DELETE /api/links/l1': '',
    'DELETE /api/links/l2': '',
    'DELETE /api/links/l3': '',
    'DELETE /api/links/l4': '',
    'DELETE /api/carries/k1': '',
});

test('the first den that can show a code is taken, or the one asked for, and one that can\'t says what is in the way', () => {
    assert.equal(linkDen(joined, '').den_id, 'b');
    assert.equal(linkDen(joined, 'a').den_id, 'a');
    assert.equal(linkDen([status('a')], ''), undefined);
    assert.equal(linkBlocked(status('b', { links: true })), '');
    assert.match(linkBlocked(status('a', { state: 'offline' })), /offline/);
    assert.match(linkBlocked(status('a', { seal: false })), /DM recovery key/);
    assert.equal(linkBlocked(status('a')), '', 'an older den, which has the older way');
});

test('a password shows the code, whose device is named before Allow, then its dens', async () => {
    mount(h(App, { instance: 'test', version: 'v0' }), root);
    await until(() => root.find(has('data-frame')), 'the frame');
    openAddDevice();
    await until(() => open()[0]?.find(has('data-link-start')), 'the password');
    assert.equal(open()[0].attributes['aria-label'], 'Add a device');
    type(inputs()[0], 'local pass');
    await settle(20);
    submit(open()[0].find((n) => n.localName === 'form'));
    await until(() => open()[0]?.find(has('data-qr')), 'the code');
    assert.deepEqual(sent['POST /api/dens/b/link'], { password: 'local pass' });
    assert.equal(open()[0].find(has('data-code-url')).textContent, 'https://b.example');
    assert.equal(open()[0].find(has('data-code-secret')).textContent, 'ABCD-EFGH-IJKL-MNOP');
    assert.equal(!!open()[0].find(button('Allow')), false);

    show({ link: link('open') });
    await settle(20);
    assert.ok(open()[0].find(has('data-qr')));
    show({ link: link('asking', { label: 'Galaxy S24' }) });
    await until(() => open()[0]?.find(button('Allow')), 'who asks');
    assert.equal(!!open()[0].find(has('data-qr')), false, 'the code gone');
    assert.match(open()[0].textContent, /Galaxy S24 wants to sign in as you\./);
    assert.ok(open()[0].find(button('Not me')));
    click(open()[0].find(button('Allow')));
    await until(() => 'POST /api/links/l1/allow' in sent, 'the answer');

    const carry = { id: 'k1', label: 'Galaxy S24', state: 'started', allowed: true, dens: [
        { den_id: 'c', name: 'Den c', bring: true, state: 'vouched' }, { den_id: 'a', name: 'Den a', bring: false, why: 'old' }] };
    show({ link: link('ready', { label: 'Galaxy S24', carry: 'k1' }), carries: [carry] });
    await until(() => open()[0]?.find(has('data-link-ready')), 'ready');
    assert.equal(open().length, 1, 'the carry in it, not over it');
    assert.match(open()[0].textContent, /Galaxy S24 is ready\./);
    assert.match(open()[0].textContent, /Den b.*Let in.*Den c.*Let in.*Den a.*Runs an older Dens/);
    click(open()[0].find(button('Done')));
    await until(() => open().length === 0, 'closed');
    await until(() => deletes().some((d) => d === 'DELETE /api/links/l1'), 'the link ended');
    assert.ok(deletes().some((d) => /carries\/k1/.test(d)), 'and its carry no longer listed');
    show();
    await settle(20);
});

test('a device that asks opens the dialog on a page that never showed the code, and Not me ends it', async () => {
    show({ link: link('open', { id: 'l3' }) });
    await settle(30);
    assert.equal(open().length, 0, 'an open code alone shows nothing');
    show({ link: link('asking', { id: 'l3', label: 'Pixel <b>' }) });
    await until(() => open()[0]?.find(button('Not me')), 'who asks');
    assert.equal(open()[0].find(has('data-link-label')).textContent, 'Pixel <b>');
    click(open()[0].find(button('Not me')));
    await until(() => deletes().includes('DELETE /api/links/l3?refuse=1'), 'the refusal');
    show();
    await until(() => open().length === 0, 'closed');
});

test('closing the question is no Not me, which alone undoes an Allow pressed on another page', async () => {
    show({ link: link('asking', { id: 'l4', label: 'Pixel' }) });
    await until(() => open()[0]?.find(button('Not me')), 'who asks');
    click(open()[0].find((n) => n.attributes?.['aria-label'] === 'Close'));
    await until(() => deletes().some((d) => /links\/l4/.test(d)), 'the close');
    assert.ok(deletes().includes('DELETE /api/links/l4'));
    show();
    await until(() => open().length === 0, 'closed');
});

test("a code that ends says so and asks the password again, and a den's menu makes that den's", async () => {
    openAddDevice('c');
    await until(() => open()[0]?.find(has('data-link-start')), 'the password');
    type(inputs()[0], 'local pass');
    await settle(20);
    submit(open()[0].find((n) => n.localName === 'form'));
    await until(() => open()[0]?.find(has('data-qr')), 'the code');
    show({ link: { ...link('open'), id: 'l2', den_id: 'c' } });
    await settle(20);
    show();
    await until(() => open()[0]?.find(has('data-link-ended')), 'the end');
    assert.match(open()[0].textContent, /That code ran out or was used\. Show a new one\./);
    click(open()[0].find(button('Show a new code')));
    await until(() => open()[0]?.find(has('data-link-start')), 'the password again');
    assert.equal(inputs()[0].value || '', '');
    click(open()[0].find(button('Cancel')));
    await until(() => open().length === 0, 'closed');
});

test('the new device types the code, waits for Allow, and opens the den', async () => {
    const p = { id: 's1', url: 'https://d.example', username: 'sam', den_name: 'Den d', den_id: 'd', linked: true, stage: 'waiting', checked: false, expires_at: soon() };
    answers['POST /api/dens/link'] = p;
    answers['DELETE /api/dens/signin/s1'] = '';
    answers['GET /api/dens/d/state'] = view('d');
    openAddDen({ way: 'code' });
    await until(() => open()[0]?.find(has('data-type-secret')), 'the boxes');
    type(open()[0].find(has('data-type-url')), 'd.example');
    type(open()[0].find(has('data-type-secret')), 'abcd efgh ijkl mnop');
    await settle(20);
    submit(open()[0].find((n) => n.localName === 'form'));
    await until(() => open()[0]?.find(has('data-link-steps')), 'the wait');
    assert.deepEqual(sent['POST /api/dens/link'], { den: 'd.example', secret: 'abcd efgh ijkl mnop' });
    assert.match(open()[0].textContent, /Signing in to Den d as @sam\. Press Allow on your other device\./);
    assert.doesNotMatch(open()[0].textContent, /digits|approve|recovery key/i);

    show({ sign_ins: [{ ...p, stage: 'refused' }] });
    await until(() => /turned this one away/.test(open()[0]?.textContent || ''), 'the refusal');
    show({ sign_ins: [{ ...p, stage: 'done' }] }, [...joined, status('d')]);
    await until(() => open().length === 0, 'closed by itself');
    await until(() => browser.path() === '/den/d', 'the den');
});

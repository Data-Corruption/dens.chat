// The notices strip, above the frame's panes: a line each for an update,
// a sign-in to approve whose dialog the member closed, a sign-in waiting
// on this device, hosting ready to set up, and a den where Start over
// everywhere waits to finish, each showing while there's something to do
// about it and leading to where that's done.

import { answers, browser, button, click, dialog, findAll, has, hear, kept, list, sent, settle, status, submit, type, until, view } from './page.js';
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { h, render as mount } from 'preact';

browser.open('/den/a/11');
const { App } = await import('../src/app.jsx');
const { dens } = await import('../src/chat/denstore.js');
const { openSettings } = await import('../src/ui/dialogs.js');

const root = document.createElement('div');
after(() => {
    mount(null, root);
    dens().stop();
});
const strip = () => root.find(has('data-strip'));
const lines = () => strip().childNodes.length;
const open = () => findAll(root, dialog);
const hosting = { can_host: true, enabled: false };
const said = (version, more = {}, a = {}) => hear({ t: 'dens', d: { ...list(version, status('a', a), status('b')), hosting, ...more } });

let copied = '';
Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'test', clipboard: { async writeText(t) { copied = t; } } }, configurable: true });

Object.assign(answers, {
    'GET /api/status': { passwordSet: true, locked: false, version: 'v1.17.0', updateVersion: 'v1.18.0', updateCommand: 'sudo dens update' },
    'GET /api/dens': { ...list(1, status('a'), status('b')), hosting },
    'GET /api/dens/a/state': view('a'),
    'GET /api/dens/b/state': view('b'),
    'GET /api/dens/c/state': view('c'),
    'GET /api/dens/a/channels/11/messages': { messages: [] },
    'GET /api/dens/c/channels/10/messages': { messages: [] },
});

test("an update is a line the member dismisses, and the settings' System shows it all the same", async () => {
    mount(h(App, { instance: 'test', version: 'v0' }), root);
    await until(() => strip()?.find(has('data-strip-update')), "the update's line");
    const line = strip().find(has('data-strip-update'));
    assert.match(line.textContent, /Dens v1\.18\.0 is available.*sudo dens update/);
    assert.equal(lines(), 1, 'and nothing else');
    const panes = root.find(has('data-pane', 'list')).parentNode;
    const order = root.find(has('data-frame')).childNodes;
    assert.ok(order.indexOf(strip()) < order.indexOf(panes), 'above the panes');

    click(line.find(button('Dismiss')));
    await until(() => lines() === 0, 'the line gone');
    assert.match(kept.get('DENS_UPDATE_DISMISSED'), /v1\.18\.0/);

    openSettings('system');
    await until(() => open()[0]?.find(has('data-update-notice')), "the settings' notice");
    const notice = open()[0].find(has('data-update-notice'));
    assert.match(notice.textContent, /sudo dens update/);
    assert.equal(!!notice.find(button('Dismiss')), false, 'with nothing to dismiss there');
    click(open()[0].find(has('aria-label', 'Close')));
    await until(() => open().length === 0, 'the settings closed');
});

test('a sign-in to approve whose dialog the member closed waits in a line for its den', async () => {
    const r = { id: 'r1', label: 'Laptop (Linux)', requested_at: 1, expires_at: Date.now() + 600000 };
    said(2, {}, { requests: [r] });
    await until(() => open().length === 1, "the request's dialog");
    assert.equal(lines(), 0, 'no line while its dialog is open');
    click(open()[0].find(has('aria-label', 'Close')));
    await until(() => strip().find(has('data-strip-request', 'a')), 'the line');
    assert.equal(open().length, 0);
    assert.match(strip().textContent, /A new device asks to sign in to Den a as you: Laptop \(Linux\)\./);

    said(3, {}, { requests: [r, { ...r, id: 'r2', label: 'Phone', requested_at: 2 }] });
    await until(() => open().length === 1, "the second request's dialog");
    click(open()[0].find(has('aria-label', 'Close')));
    await until(() => /2 new devices ask to sign in to Den a as you\./.test(strip().textContent), 'one line for the den');
    assert.equal(findAll(strip(), has('data-strip-request')).length, 1);

    click(strip().find(button('Show')));
    await until(() => open().length === 1 && lines() === 0, 'the oldest request again');
    assert.match(open()[0].textContent, /Laptop \(Linux\)/);
    said(4);
    await until(() => open().length === 0, 'the requests gone');
    assert.equal(lines(), 0);
});

test('a sign-in waiting on this device is a line whose Show opens Add a den at it', async () => {
    const p = { id: 's1', url: 'https://den.example.com', username: 'bob', stage: 'waiting', checked: false, expires_at: Date.now() + 600000 };
    said(5, { sign_ins: [p] });
    await until(() => strip().find(has('data-strip-signin', 's1')), 'the line');
    assert.match(strip().textContent, /Signing in to den\.example\.com: waiting for your other device\./);
    said(6, { sign_ins: [{ ...p, stage: 'check', half: '1234 5678' }] });
    await until(() => /compare digits with your other device/.test(strip().textContent), 'its next step');

    click(strip().find(button('Show')));
    await until(() => open()[0]?.find(has('data-signin-steps')), 'Add a den, at the sign-in');
    assert.equal(open()[0].attributes['aria-label'], 'den.example.com');
    assert.match(open()[0].textContent, /1234 5678/);
    click(open()[0].find(has('aria-label', 'Close')));
    await until(() => open().length === 0, 'the dialog closed');
    assert.ok(strip().find(has('data-strip-signin', 's1')), 'which leaves the sign-in waiting');

    // Given up for a recovery code, it goes on from its own den.
    said(7, { sign_ins: [p] });
    answers['DELETE /api/dens/signin/s1'] = {};
    click(strip().find(button('Show')));
    await until(() => open()[0]?.find(button('No other device? Use a recovery code')), 'the waiting step');
    click(open()[0].find(button('No other device? Use a recovery code')));
    await until(() => /Recovery code/.test(open()[0]?.textContent || ''), 'the recovery code');
    assert.equal(open()[0].find(has('data-den-address')).textContent, 'https://den.example.com');
    assert.equal(open()[0].find((n) => n.localName === 'input').attributes.value, 'bob');
    said(8);
    click(open()[0].find(has('aria-label', 'Close')));
    await until(() => open().length === 0 && lines() === 0, 'the line gone with the sign-in');
});

test('hosting ready to set up is a line that opens its setup, whose codes are a screen only Done closes, and the member lands in the den', async () => {
    const on = { can_host: true, enabled: true, owned: false, created: false };
    said(9, { hosting: on });
    await until(() => strip().find(has('data-strip-hosting')), 'the line');
    click(strip().find(button('Set up')));
    await until(() => open()[0]?.find(has('data-host-den')), "hosting's setup");
    assert.equal(open()[0].attributes['aria-label'], 'Create your den');
    click(open()[0].find(button('Cancel')));
    await until(() => open().length === 0, 'the setup closed');
    assert.ok(strip().find(has('data-strip-hosting')), 'the line still there');

    click(strip().find(button('Set up')));
    await until(() => open()[0]?.find(has('data-host-den')), "hosting's setup again");
    const made = status('c', { own: true, role: 'owner' });
    answers['POST /api/den'] = { den: made, recovery_codes: ['AAAA-BBBB', 'CCCC-DDDD'], seal: 'KEY1', seal_new: true };
    answers['GET /api/dens'] = { ...list(10, status('a'), status('b'), made), hosting: { ...on, owned: true, created: true } };
    const form = open()[0].find(has('data-host-den'));
    const [name, url, username, display, password, confirm] = findAll(form, (n) => n.localName === 'input');
    type(name, 'Den c');
    type(url, 'https://c.example');
    type(username, 'me');
    type(display, 'Me');
    type(password, 'correct horse');
    type(confirm, 'correct horse');
    await settle(20);
    submit(form);
    await until(() => /Save your recovery codes/.test(root.textContent), 'the codes');
    assert.deepEqual(sent['POST /api/den'], { name: 'Den c', url: 'https://c.example', username: 'me', display_name: 'Me', password: 'correct horse' });
    assert.equal(open().length, 0, 'not a dialog, which a tap outside it or Escape would close');
    assert.equal(!!root.find(has('aria-label', 'Close')), false, 'and with no ✕');
    assert.equal(!!root.find(has('data-frame')), false, 'in place of the frame');
    assert.match(root.textContent, /AAAA-BBBB.*CCCC-DDDD.*KEY1/);
    assert.equal(root.find(button('Done')).attributes.disabled, 'true', 'Done waits for them to be kept');

    browser.back();
    await until(() => browser.path() === '/', 'Back');
    assert.match(root.textContent, /AAAA-BBBB/, 'Back leaves them on screen');

    click(root.find(button('Copy')));
    await until(() => root.find(button('Done')).attributes.disabled === undefined, 'Done let through');
    assert.match(copied, /AAAA-BBBB/);
    click(root.find(button('Done')));
    await until(() => root.find(has('data-frame')) && browser.path() === '/den/c', 'the den they made');
    assert.doesNotMatch(root.textContent, /AAAA-BBBB/);
    await until(() => kept.get('DENS_LAST_PLACE') === '/den/c', 'the den kept as where they went last');
    assert.equal(!!strip().find(has('data-strip-hosting')), false, 'with nothing left to set up');
});

test("a den where starting over waits is a line once it's connected, whose Finish asks the den's password and shows the den's new key on a screen only Done closes", async () => {
    said(11, {}, { start_over: true, state: 'offline' });
    await until(() => dens().list()?.version === 11, 'the list');
    await settle(20);
    assert.equal(!!strip().find(has('data-strip-start-over')), false, 'none while the den is offline');

    said(12, {}, { start_over: true });
    await until(() => strip().find(has('data-strip-start-over', 'a')), 'the line');
    const line = strip().find(has('data-strip-start-over', 'a'));
    assert.match(line.textContent, /Starting over isn't finished at Den a\./);
    assert.equal(findAll(strip(), has('data-strip-start-over')).length, 1, 'for that den alone');

    click(line.find(button('Finish')));
    await until(() => open()[0]?.find(has('data-finish-den')), 'its dialog');
    const finishing = open()[0];
    assert.equal(finishing.attributes['aria-label'], 'Finish starting over');
    assert.match(finishing.find(has('data-finish-den')).textContent, /Den a.*a\.example/);
    assert.match(finishing.textContent.replace(/\s+/g, ' '),
        /Makes this den a new DM recovery key, shown once\. Your DMs here from before stop opening for you, and your other devices here are signed out\./);
    assert.equal(findAll(strip(), (n) => n.attributes?.role === 'dialog').length, 0, 'over the page, not in the strip');
    answers['POST /api/dens/a/start-over/finish'] = { seal: 'FIN1-KEY2' };
    type(finishing.find((n) => n.localName === 'input' && n.attributes.type === 'password'), 'den password');
    await settle(20);
    submit(finishing.find((n) => n.localName === 'form'));
    await until(() => open().length === 0, 'the dialog closed');
    assert.deepEqual(sent['POST /api/dens/a/start-over/finish'], { password: 'den password' });

    // The key shows in the page's place, as a join's codes do, where no
    // tap outside, Escape or Back loses it, and Done waits for it kept.
    await until(() => root.find(has('data-seal')), "the den's new key");
    assert.equal(root.find(has('data-seal')).textContent, 'FIN1-KEY2');
    assert.match(root.textContent, /Save your DM recovery key/);
    assert.match(root.textContent, /Den a · shown only now/);
    assert.equal(!!root.find(has('data-frame')), false, "in the page's place");
    const at = browser.path();
    assert.equal(root.find(button('Done')).attributes.disabled, 'true', 'Done waits');
    click(root.find(button('Copy')));
    await until(() => root.find(button('Done')).attributes.disabled === undefined, 'Done let through');
    assert.match(copied, /FIN1-KEY2/);
    click(root.find(button('Done')));
    await until(() => root.find(has('data-frame')) && !root.find(has('data-seal')), 'the page back');
    assert.equal(browser.path(), at, 'where the member was');

    said(13);
    await until(() => !strip().find(has('data-strip-start-over')), 'the line gone with the flag');
});

test("a den's name is text in the strip's line, whatever it holds", async () => {
    const name = `<b onclick=alert(1)>x</b>${'W'.repeat(300)}`;
    said(14, {}, { start_over: true, name });
    await until(() => strip().find(has('data-strip-start-over', 'a')), 'the line');
    const line = strip().find(has('data-strip-start-over', 'a'));
    assert.ok(line.textContent.includes(`Starting over isn't finished at ${name}.`), 'as typed');
    assert.equal(findAll(line, (n) => n.localName === 'b').length, 0, 'and no element of it');
    assert.match(line.find((n) => n.localName === 'p').attributes.class, /break-words/, 'wrapping, not overflowing');
    said(15);
    await until(() => !strip().find(has('data-strip-start-over')), 'the line gone');
});

test("a finish the service refuses shows its line in the dialog, which stays", async () => {
    said(16, {}, { start_over: true });
    await until(() => strip().find(has('data-strip-start-over', 'a')), 'the line');
    click(strip().find(has('data-strip-start-over', 'a')).find(button('Finish')));
    await until(() => open()[0]?.find(has('data-finish-den')), 'its dialog');
    const line = "That isn't your den password.";
    const inner = globalThis.fetch;
    globalThis.fetch = async (path, opts = {}) => {
        if (path === '/api/dens/a/start-over/finish') {
            sent['POST /api/dens/a/start-over/finish'] = JSON.parse(opts.body);
            return { ok: false, status: 403, headers: { get: () => null }, text: async () => JSON.stringify({ error: line }) };
        }
        return inner(path, opts);
    };
    try {
        const finishing = open()[0];
        type(finishing.find((n) => n.localName === 'input' && n.attributes.type === 'password'), 'den password');
        await settle(20);
        submit(finishing.find((n) => n.localName === 'form'));
        await until(() => open()[0]?.textContent.includes(line), "the service's line");
        assert.deepEqual(sent['POST /api/dens/a/start-over/finish'], { password: 'den password' });
        assert.equal(open().length, 1, 'the dialog stays');
    } finally {
        globalThis.fetch = inner;
    }
    click(open()[0].find(button('Cancel')));
    await until(() => open().length === 0, 'closed');
    said(17);
    await until(() => !strip().find(has('data-strip-start-over')), 'the line gone');
});

// A phone with no local password, whose screen lock stands in for one: the
// page opens with nothing asked, its first screen says link previews are
// on, and what a borrowed phone mustn't do asks for no password on the
// page, which the service has the phone ask for instead. A first password
// set in the settings puts the password's boxes back.

import { answers, browser, button, click, dialog, findAll, has, hear, kept, list, sent, settle, status, submit, type, until, view } from './page.js';
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { h, render as mount } from 'preact';

// A phone new to Dens, read as the page loads.
kept.clear();
browser.open('/');
const { App } = await import('../src/app.jsx');
const { dens } = await import('../src/chat/denstore.js');
const { openAddDevice, openSettings } = await import('../src/ui/dialogs.js');
const { DMKey, ResetKey } = await import('../src/private/private.jsx');
const { CarryDialog } = await import('../src/private/carry.jsx');
const { ScreenLock } = await import('../src/private/confirm.jsx');
const { setYouTubePlayers } = await import('../src/chat/links.js');

const root = document.createElement('div');
const aside = document.createElement('div');
after(() => {
    mount(null, root);
    mount(null, aside);
    dens().stop();
});
const passwords = (node) => findAll(node, (n) => n.localName === 'input' && n.attributes.type === 'password');
const form = (node) => node.find((n) => n.localName === 'form');
const lock = has('data-screen-lock');
const found = async (find, what) => {
    await until(find, what);
    return find();
};

Object.assign(answers, {
    'GET /api/status': { passwordSet: false, screenLock: true, locked: false },
    'GET /api/dens': list(1),
    'GET /api/dens/b/state': view('b'),
    'POST /api/dens/b/link': { id: 'l1', url: 'https://b.example', secret: 'ABCD-EFGH-IJKL-MNOP', code: '' },
    'POST /api/dens/b/seal/show': { seal: 'THE-KEY' },
    'POST /api/carries/k1': '',
    'POST /api/password': { ok: true },
    'GET /api/settings': { logLevel: 'warn', logLevels: ['warn'], cacheLimit: 0, notifications: {}, relay: { can: [] } },
});

test('the page opens with nothing asked, and says link previews are on', async () => {
    mount(h(App, { instance: 'main', version: 'v0' }), root);
    await until(() => root.find(has('data-no-dens')), 'the first screen');
    assert.equal(passwords(root).length, 0);
    assert.equal(!!root.find(has('data-link-previews')), false, 'no question about link previews');
    assert.deepEqual([kept.get('DENS_YOUTUBE'), kept.get('DENS_STEAM')], ['1', '1']);
    const line = root.find(has('data-previews-on'));
    assert.match(line.textContent, /YouTube and Steam previews are on/);
    click(line.find(button('Change')));
    await until(() => root.find(dialog), 'the settings');
    assert.match(root.find(dialog).textContent, /Play YouTube videos in Dens/);
    setYouTubePlayers(false);
    click(root.find(dialog).find((n) => n.attributes?.['aria-label'] === 'Close'));
    await until(() => !root.find(dialog), 'the settings closed');
    assert.equal(!!root.find(has('data-previews-on')), false, 'the line goes once it no longer holds');
});

test('Add a device asks for no password, and shows the code once the service has the screen lock', async () => {
    hear({ t: 'dens', d: list(2, status('b', { links: true })) });
    await until(() => root.find(has('data-frame')), 'the frame');
    openAddDevice();
    const start = await found(() => root.find(has('data-link-start')), 'Add a device');
    assert.equal(passwords(start).length, 0);
    assert.ok(start.find(lock), 'it says the phone will ask');
    submit(start);
    await until(() => root.find(has('data-link-code')), 'the code');
    assert.deepEqual(sent['POST /api/dens/b/link'], { password: '' });
});

test('a DM recovery key and the offer to sign a device in ask for none either, and with a password set both do', async () => {
    const show = (on, node) => mount(h(ScreenLock.Provider, { value: { on, refresh: async () => {} } }, node), aside);
    const den = { den_id: 'b', name: 'Den b', url: 'https://b.example', seal: true };
    show(true, h(DMKey, { den }));
    await settle(10);
    click(aside.find(button('Show key')));
    await until(() => form(aside), 'the form');
    assert.equal(passwords(aside).length, 0);
    assert.ok(aside.find(lock));
    submit(form(aside));
    await until(() => /THE-KEY/.test(aside.textContent), 'the key');

    // A reset takes the den password, and on such a phone the screen lock too.
    for (const on of [true, false]) {
        show(on, h(ResetKey, { key: `reset-${on}`, den, onDone() {} }));
        await settle(10);
        assert.equal(passwords(aside).length, 1);
        assert.equal(!!aside.find(lock), on);
    }

    const carry = { id: 'k1', label: 'Laptop', dens: [{ den_id: 'c', name: 'Den c', url: 'https://c.example', bring: true }], expires_at: Date.now() + 60000 };
    for (const on of [true, false]) {
        show(on, h(CarryDialog, { key: String(on), carry, onHide() {} }));
        await settle(10);
        assert.equal(passwords(aside).length, on ? 0 : 1);
        assert.equal(!!aside.find(lock), on);
    }
});

test('a backup waits for a password, whose first is set with no current one, and then the boxes are back', async () => {
    openSettings('system');
    const settings = await found(() => findAll(root, dialog).find((d) => d.find(has('data-backup-unset'))), "System's cards");
    assert.equal(!!settings.find(button('Back up')), false);
    click(settings.find(button('Set a password')));
    await until(() => passwords(settings).length === 2, 'the two boxes');
    for (const box of passwords(settings)) type(box, 'correct horse');
    await settle(10);
    answers['GET /api/status'] = { passwordSet: true, locked: false };
    submit(findAll(settings, (n) => n.localName === 'form').find((f) => passwords(f).length === 2));
    await until(() => settings.find(button('Back up')), 'the backup offered');
    assert.deepEqual(sent['POST /api/password'], { password: 'correct horse' });
    assert.ok(settings.find(button('Change password')));
    assert.match(settings.textContent, /Password set\./);
});

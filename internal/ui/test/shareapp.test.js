// A share that opens the Android app's page after an update: its picker
// shows over what's open, Manage too, asking the shell by the share's own
// ID; and what the update brought waits behind it, its release kept as
// seen only once its card shows.

import { answers, browser, dialog, findAll, has, kept, list, settle, status, until, view } from './page.js';
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { h, render as mount } from 'preact';

const SEEN = 'DENS_SEEN_VERSION';
const ID = '0123456789abcdef0123456789abcdef';
globalThis.document.getElementById = (id) => (id === 'app' ? { dataset: { inApp: 'true', keys: 'false' } } : null);
browser.open('/');
globalThis.window.location.hash = `#share=1&id=${ID}&text=hello`;
const { App } = await import('../src/app.jsx');
const { dens } = await import('../src/chat/denstore.js');
const { openManage } = await import('../src/ui/dialogs.js');

const root = document.createElement('div');
after(() => {
    mount(null, root);
    dens().stop();
});

// Manage, open for the owner, drafts the den's settings from its limits.
const limits = { limits: { file_size: 8 << 20, member_storage: 2 ** 30, den_storage: 2 ** 30 }, call_limits: { members: 8, callers: 8, shares: 2, share_viewers: 8, share_bitrate: 4e6, share_height: 1080, share_fps: 30 } };
Object.assign(answers, {
    'GET /api/status': { passwordSet: true, locked: false },
    'GET /api/dens': list(1, status('a', { role: 'owner' })),
    'GET /api/dens/a/state': view('a', { role: 'owner', ...limits }),
    'GET /api/whatsnew': { current: 'v1.20.0', releases: [{ version: 'v1.20.0', date: '2026-12-11', sections: [{ title: 'Added', items: ['Share to Dens.'] }] }] },
});

const picker = () => root.find(has('data-share-picker'));
const card = () => root.find(has('data-whatsnew'));

test("a share's picker shows over Manage, and what an update brought waits behind it, seen once it shows", async () => {
    assert.ok(kept.size > 0 && !kept.has(SEEN), 'a browser that knew Dens, and saw no release yet');
    mount(h(App, { instance: 'test', version: 'v1.20.0' }), root);
    // A dialog's entry in the history, which Back takes, comes in an effect
    // after it's drawn.
    await until(() => picker() && browser.at() === 1, "the share's picker, and its entry");
    assert.equal(root.find(has('data-share-files')).attributes.accept, `application/x-dens-share-${ID}`, "its input asks by the share's ID");
    await settle(30);
    assert.equal(card(), null, 'no card while the picker shows');
    assert.notEqual(kept.get(SEEN), 'v1.20.0', 'and its release not yet seen');

    openManage('a');
    await until(() => findAll(root, dialog).length === 2 && browser.at() === 2, 'Manage, and its entry');
    assert.equal(findAll(root, dialog).at(-1), picker(), 'the picker is drawn after Manage, so over it');

    // Back closes what's on top, a layer at a time.
    browser.back();
    await until(() => findAll(root, dialog).length === 1, 'one dialog left');
    browser.back();
    await until(() => findAll(root, dialog).filter((d) => d === picker()).length === 0 && card(), 'the card, once the picker is gone');
    await until(() => kept.get(SEEN) === 'v1.20.0', 'its release seen');
});

// A share picked for a person whose DMs in dens a and b are one
// conversation lands in the box their conversation shows: as it opens, and
// where it's open already with something in its box.

import { answers, browser, click, has, list, settle, status, type, until, view } from './page.js';
import assert from 'node:assert/strict';
import { after, afterEach, test } from 'node:test';
import { h, render as mount } from 'preact';

globalThis.window.matchMedia = (q) => ({ matches: q !== '(pointer: coarse)', addEventListener() {}, removeEventListener() {} });
Object.assign(Object.getPrototypeOf(document.createElement('textarea')), { value: '', setSelectionRange() {}, click() {} });
globalThis.ResizeObserver = class {
    observe() {}
    disconnect() {}
};

browser.open('/den/a/10');
const { Panes } = await import('./panes.js');
const { SharePicker } = await import('../src/chat/sharepicker.jsx');
const { dens } = await import('../src/chat/denstore.js');
const { nav } = await import('../src/core/nav.js');
const { draftOf, forgetAll } = await import('../src/chat/drafts.js');

const root = document.createElement('div');
const box = document.createElement('div');
after(() => {
    mount(null, box);
    mount(null, root);
    dens().stop();
});
afterEach(async () => {
    mount(null, box);
    nav().den('a', '10', 'chan');
    await settle(30);
    forgetAll();
});

// Bo is member 2 in both dens, linked by the dens list's people, with a
// DM, 40, in each; b's newer, so a box with nothing to go by starts there.
const BO = [{ den_id: 'a', member_id: '2' }, { den_id: 'b', member_id: '2' }];
const T0 = Date.UTC(2026, 0, 1);
const den = (id) => view(id, {
    keeps_identities: true,
    members: [{ id: '1', username: 'me', display_name: 'Me' }, { id: '2', username: 'bo', display_name: `Bo of ${id}`, identity: 'i' }],
    channels: [{ id: '10', kind: 'text', name: `general-${id}`, position: 0 }, { id: '40', kind: 'dm', members: ['1', '2'] }],
    read_states: [
        { channel_id: '10', mention_count: 0 },
        { channel_id: '40', mention_count: 0, last_message_id: '1000', message_id: '1000', last_message_at: id === 'a' ? T0 : T0 + 60000 },
    ],
});
const row = (id, at) => ({ id: '1000', channel_id: '40', author_id: '2', created_at: at, revision: 1, text: `from ${id}`, ref: `${id}-1000`, shown: `${id}-1000/1` });
Object.assign(answers, {
    'GET /api/dens': { ...list(1, status('a'), status('b')), people: [BO] },
    'GET /api/dens/a/state': den('a'),
    'GET /api/dens/b/state': den('b'),
    'GET /api/dens/a/channels/40/messages': { messages: [row('a', T0)], has_older: false, has_newer: false },
    'GET /api/dens/b/channels/40/messages': { messages: [row('b', T0 + 60000)], has_older: false, has_newer: false },
    'GET /api/dens/a/channels/10/messages': { messages: [] },
    'PUT /api/dens/a/channels/40/read': {},
    'PUT /api/dens/b/channels/40/read': {},
});

const pane = (name) => root.find(has('data-pane', name));
const msgBox = () => pane('chan').find(has('data-message-box'));
const via = () => pane('chan').find(has('data-via'))?.attributes['data-via'] ?? '';
const uid = (u) => pane('chan').find(has('data-uid', u));
const place = (key) => box.find(has('data-switch', key));

async function openDM(id, what) {
    nav().dm(id, '40', 'chan');
    await until(() => msgBox() && uid('a/1000') && uid('b/1000'), what);
    await settle(30);
}
async function pickDen(id) {
    click(pane('chan').find(has('data-via')));
    await until(() => pane('chan').find(has('data-via-option', id)), "the box's menu");
    click(pane('chan').find(has('data-via-option', id)));
    await settle();
}
async function share(text, key) {
    let closed = false;
    mount(h(SharePicker, { share: { files: 0, text }, onClose: () => (closed = true) }), box);
    await until(() => place(key), `Bo's place, ${key}`);
    click(place(key));
    await until(() => closed, 'the picker closed');
    mount(null, box);
}

test("a share for a person opens their conversation with it in the box, through the den the place named", async () => {
    mount(h(Panes), root);
    await until(() => msgBox()?.attributes.placeholder === 'Message #general-a', 'general');
    await share('from another app', 'b:dm:40');
    await until(() => msgBox() && uid('a/1000') && uid('b/1000'), "Bo's conversation");
    await settle(30);
    assert.equal(browser.path(), '/den/b/40');
    assert.deepEqual([via(), msgBox().value], ['b', 'from another app']);
});

test('a share for a person whose conversation is open with something in its box goes after it, through the den the box names', async () => {
    await openDM('b', "Bo's conversation");
    await pickDen('a');
    const b = msgBox();
    b.selectionStart = 4;
    type(b, 'mine');
    await settle();
    await share('more', 'a:dm:40');
    await settle(30);
    assert.deepEqual([via(), msgBox().value, draftOf('b', '40').text], ['a', 'mine\nmore', '']);
});

test("a share for a person whose conversation is open with an empty box aimed at the other den shows in the box",
    async () => {
        await openDM('a', "Bo's conversation");
        await pickDen('a');
        await share('shared', 'b:dm:40');
        await settle(30);
        assert.deepEqual([via(), msgBox().value], ['b', 'shared']);
    });

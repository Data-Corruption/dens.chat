// A conversation's draft in the frame's panes, Bo's DMs in dens a and b
// as one conversation: what the box holds comes back whole, through the
// den it was aimed at, as the member returns; a draft kept for one thread
// opens wherever its conversation is opened; one coming back tells nobody
// the member types; and separating the accounts leaves each draft with
// its own thread.

import { answers, browser, click, has, hear, list, sent, settle, status, type, until, view } from './page.js';
import assert from 'node:assert/strict';
import { after, afterEach, test } from 'node:test';
import { h, render as mount } from 'preact';

globalThis.window.matchMedia = (q) => ({ matches: q !== '(pointer: coarse)', addEventListener() {}, removeEventListener() {} });
Object.assign(Object.getPrototypeOf(document.createElement('textarea')), { value: '', setSelectionRange() {}, click() {} });
globalThis.ResizeObserver = class {
    observe() {}
    disconnect() {}
};
// The page's stream: what it tells the service of typing. An upload's
// progress has a socket of its own.
const typed = [];
class Stream extends globalThis.WebSocket {
    send(text) {
        const m = JSON.parse(text);
        if (m.t === 'typing') typed.push(m.d);
    }
}
globalThis.location = globalThis.window.location;
globalThis.WebSocket = new Proxy(Stream, {
    construct: (Target, args) => (String(args[0]).includes('/progress/') ? { close() {}, send() {} } : new Target(...args)),
});
const xhrs = [];
let aborted = 0;
globalThis.XMLHttpRequest = class {
    upload = {};
    open(method, url) {
        this.url = url;
        xhrs.push(this);
    }
    setRequestHeader() {}
    send() {}
    abort() {
        aborted++;
        this.onabort?.();
        this.onloadend?.();
    }
    finish(answer) {
        Object.assign(this, { status: 200, responseText: JSON.stringify(answer) });
        this.onload();
        this.onloadend();
    }
};

browser.open('/den/a/40');
const { Panes } = await import('./panes.js');
const { dens } = await import('../src/chat/denstore.js');
const { nav } = await import('../src/core/nav.js');
const { draftOf, forgetAll, hasDraft, setDraftText } = await import('../src/chat/drafts.js');

const root = document.createElement('div');
after(() => {
    mount(null, root);
    dens().stop();
});
afterEach(async () => {
    nav().den('a', '10', 'chan');
    await settle(30);
    forgetAll();
});

// Bo is member 2 in both dens, linked by the dens list's people, with a
// DM, 40, in each; b's newer, so a box with nothing to go by starts there.
const BO = [{ den_id: 'a', member_id: '2' }, { den_id: 'b', member_id: '2' }];
let version = 1;
const people = (linked = true) => ({ ...list(version++, status('a'), status('b')), people: linked ? [BO] : [] });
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
    'GET /api/dens': people(),
    'GET /api/dens/a/state': den('a'),
    'GET /api/dens/b/state': den('b'),
    'GET /api/dens/a/channels/40/messages': { messages: [row('a', T0)], has_older: false, has_newer: false },
    'GET /api/dens/b/channels/40/messages': { messages: [row('b', T0 + 60000)], has_older: false, has_newer: false },
    'GET /api/dens/a/channels/10/messages': { messages: [] },
    'PUT /api/dens/a/channels/40/read': {},
    'PUT /api/dens/b/channels/40/read': {},
});

const pane = (name) => root.find(has('data-pane', name));
const box = () => pane('chan').find(has('data-message-box'));
const composer = () => pane('chan').find(has('data-composer'));
const via = () => pane('chan').find(has('data-via'))?.attributes['data-via'] ?? '';
const uid = (u) => pane('chan').find(has('data-uid', u));
const fileNames = () => {
    const ul = composer().find(has('aria-label', 'Files to send'));
    return ul ? ul.childNodes.map((li) => li.find((x) => x.localName === 'p').textContent) : [];
};

async function write(text) {
    const b = box();
    b.selectionStart = text.length;
    type(b, text);
    await settle();
}
async function pickDen(id) {
    click(pane('chan').find(has('data-via')));
    await until(() => pane('chan').find(has('data-via-option', id)), "the box's menu");
    click(pane('chan').find(has('data-via-option', id)));
    await settle();
}
async function openDM(id, what) {
    nav().dm(id, '40', 'chan');
    await until(() => box() && uid('a/1000') && uid('b/1000'), what);
    await settle(30);
}
async function leave() {
    nav().den('a', '10', 'chan');
    await until(() => box()?.attributes.placeholder === 'Message #general-a', 'general');
    await settle(20);
}

test("a conversation's draft comes back whole, through the den its box was aimed at: text, reply, files and other editors", async () => {
    mount(h(Panes), root);
    await openDM('a', "Bo's conversation");
    assert.equal(via(), 'b', 'starting at the newer thread');
    await pickDen('a');
    assert.equal(via(), 'a');
    xhrs.length = 0;
    aborted = 0;
    await write('both dens, one draft');
    click(uid('a/1000').find(has('data-reply-button')));
    await until(() => /Replying to/.test(composer().textContent), 'the reply');
    const input = composer().find((n) => n.localName === 'input' && n.attributes.type === 'file');
    input.files = [{ name: 'for-a.txt', size: 3, type: 'text/plain' }];
    input.dispatch('change', { currentTarget: input });
    await settle();
    assert.equal(xhrs[0].url.split('?')[0], '/api/dens/a/uploads', "the file is den a's");
    click(composer().find(has('aria-label', 'Add to this message')));
    await until(() => composer().find(has('data-menu-item', 'share')), 'the + menu');
    click(composer().find(has('data-menu-item', 'share')));
    await until(() => composer().find(has('aria-label', 'Members who can edit')), 'who else can edit');
    composer().find(has('aria-label', 'Members who can edit')).find((n) => n.localName === 'input').dispatch('change');
    await settle();

    typed.length = 0;
    await leave();
    assert.equal(aborted, 0, 'leaving stopped no upload');
    xhrs[0].finish({ id: 'fa', name: 'for-a.txt', size: 3, type: 'text/plain' });
    await settle(10);
    assert.equal(draftOf('a', '40').files[0].result.id, 'fa', 'it landed in the draft');

    await openDM('a', 'the conversation again');
    assert.equal(via(), 'a', 'through den a, where it was aimed');
    assert.equal(box().value, 'both dens, one draft');
    assert.match(composer().textContent, /Replying to Bo of a: from a/);
    assert.deepEqual(fileNames(), ['for-a.txt']);
    assert.match(composer().textContent, /Bo of a can edit this too/);
    await settle(50);
    assert.deepEqual(typed, [], 'nobody told the member types');

    answers['POST /api/dens/a/channels/40/messages'] = () => ({ ...row('a', T0 + 120000), id: '1001', author_id: '1', text: sent['POST /api/dens/a/channels/40/messages'].text });
    box().dispatch('keydown', { key: 'Enter', preventDefault() {} });
    await until(() => sent['POST /api/dens/a/channels/40/messages'], 'sent through den a');
    const body = sent['POST /api/dens/a/channels/40/messages'];
    assert.deepEqual([body.text, body.reply_to, body.attachments, body.editors], ['both dens, one draft', '1000', ['fa'], ['2']]);
    await until(() => box().value === '', 'the box emptied');
    assert.equal(hasDraft('a', '40'), false);
});

test('a draft kept for one thread opens wherever its conversation is opened, and its box goes there', async () => {
    setDraftText('b', '40', 'kept for b');
    await openDM('a', "the conversation at den a's address");
    assert.equal(via(), 'b');
    assert.equal(box().value, 'kept for b');
    // The address's own thread's draft comes first, as a share lands there.
    await leave();
    setDraftText('a', '40', 'kept for a');
    await openDM('b', "the conversation at den b's address");
    assert.deepEqual([via(), box().value], ['b', 'kept for b']);
    await leave();
    await openDM('a', "at den a's again");
    assert.deepEqual([via(), box().value], ['a', 'kept for a']);
    // Picking the other den shows that thread's draft, and leaves this one.
    await pickDen('b');
    assert.deepEqual([via(), box().value, draftOf('a', '40').text], ['b', 'kept for b', 'kept for a']);
});

test("a DM's send refused as a file the service forgot, as after it restarted, sends the files again once and posts", async () => {
    await openDM('a', "Bo's conversation");
    assert.equal(via(), 'b');
    xhrs.length = 0;
    await write('after a restart');
    const input = composer().find((n) => n.localName === 'input' && n.attributes.type === 'file');
    input.files = [{ name: 'kept.txt', size: 3, type: 'text/plain' }];
    input.dispatch('change', { currentTarget: input });
    await settle();
    xhrs[0].finish({ id: 'k1', name: 'kept.txt', size: 3, type: 'text/plain' });
    await until(() => !composer().find((n) => n.localName === 'progress'), 'the file up');
    const path = '/api/dens/b/channels/40/messages';
    answers[`POST ${path}`] = () => ({ ...row('b', T0 + 120000), id: '1001', author_id: '1', text: sent[`POST ${path}`].text });
    const pageFetch = globalThis.fetch;
    globalThis.fetch = async (to, opts = {}) => {
        if (opts.method !== 'POST' || to !== path) return pageFetch(to, opts);
        globalThis.fetch = pageFetch;
        const text = async () => JSON.stringify({ error: "a file isn't ready to send in this DM any more; add it again" });
        return { ok: false, status: 410, headers: { get: () => null }, text };
    };
    box().dispatch('keydown', { key: 'Enter', preventDefault() {} });
    await until(() => xhrs.length === 2, 'the file sent again');
    assert.equal(xhrs[1].url.split('?')[0], '/api/dens/b/uploads');
    xhrs[1].finish({ id: 'k2', name: 'kept.txt', size: 3, type: 'text/plain' });
    await until(() => sent[`POST ${path}`]?.attachments?.[0] === 'k2', 'posted again with the new upload');
    assert.equal(sent[`POST ${path}`].text, 'after a restart');
});

test("separating the accounts leaves the draft with its own thread, whose own conversation opens on it", async () => {
    await openDM('a', "Bo's conversation");
    await pickDen('b');
    await write('meant for b');
    hear({ t: 'dens', d: people(false) });
    await until(() => pane('chan').find(has('data-via-stranded', 'b')), "the box stranded at den b's thread");
    assert.equal(box().value, 'meant for b');
    nav().dm('b', '40', 'chan');
    await until(() => box() && uid('b/1000') && !uid('a/1000'), "den b's own conversation");
    await settle(30);
    assert.equal(box().value, 'meant for b');
    hear({ t: 'dens', d: people(true) });
    await settle(30);
});

test('a thread that joins the conversation after it opened brings its draft to an empty box', async () => {
    setDraftText('a', '40', 'kept for a');
    // Den a is off the list as the conversation opens, at den b's address,
    // and comes back: its thread joins with its draft, and den b's message
    // is still the newest.
    hear({ t: 'dens', d: { ...list(version++, status('b')), people: [BO] } });
    await settle(30);
    assert.equal(draftOf('a', '40').text, 'kept for a', 'a den off the list for a moment keeps its draft');
    nav().dm('b', '40', 'chan');
    await until(() => box() && uid('b/1000') && !uid('a/1000'), "the conversation, den b's thread alone");
    assert.equal(box().value, '');
    hear({ t: 'dens', d: people() });
    await until(() => uid('a/1000'), "den a's thread, joined");
    await until(() => box().value === 'kept for a', 'its draft in the box');
    assert.equal(via(), 'a');
});


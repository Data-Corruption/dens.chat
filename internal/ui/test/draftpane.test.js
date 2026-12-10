// A channel's draft in the frame's panes: what the box holds comes back
// whole as the member returns, an upload goes on and lands while another
// channel shows, a file past the den's hour goes up again on return and on
// send, a send empties the draft, a refused one with files sends them again
// and posts, a draft coming back tells nobody the member types, the channel
// list's row is marked while another shows, and nothing of it reaches the
// browser.

import { answers, asked, browser, click, findAll, has, kept, list, sent, settle, status, type, until, view } from './page.js';
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { h, render as mount } from 'preact';

// A desktop's window: wide, with a mouse, so a message has its hover bar
// and Enter sends.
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
// Each upload waits for the test to finish it; aborted counts stops.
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
// Every value the page writes to the browser's storage, either kind.
const stored = [];
const setItem = globalThis.localStorage.setItem;
globalThis.localStorage.setItem = (k, v) => {
    stored.push(`${k}=${v}`);
    setItem(k, v);
};
const session = new Map();
globalThis.sessionStorage = {
    getItem: (k) => session.get(k) ?? null,
    setItem: (k, v) => {
        stored.push(`${k}=${v}`);
        session.set(k, String(v));
    },
    removeItem: (k) => session.delete(k),
};

browser.open('/den/a/10');
const { Panes } = await import('./panes.js');
const { dens } = await import('../src/chat/denstore.js');
const { nav } = await import('../src/core/nav.js');
const { FRESH, changeFile, draftOf, forgetAll, hasDraft } = await import('../src/chat/drafts.js');

const root = document.createElement('div');
afterEach(async () => {
    nav().den('a', '10', 'chan');
    await settle(20);
    forgetAll();
});

const T0 = Date.UTC(2026, 0, 1);
const hello = { id: '500', channel_id: '10', author_id: '2', created_at: T0, revision: 1, text: 'hello there' };
answers['GET /api/dens'] = list(1, status('a'));
answers['GET /api/dens/a/state'] = view('a', { emoji_limits: { emojis: 50 } });
answers['GET /api/dens/a/channels/10/messages'] = { messages: [hello], has_older: false, has_newer: false };
answers['GET /api/dens/a/channels/11/messages'] = { messages: [], has_older: false, has_newer: false };
answers['PUT /api/dens/a/channels/10/read'] = {};
let nextID = 600;
const posted = () => sent['POST /api/dens/a/channels/10/messages'];
answers['POST /api/dens/a/channels/10/messages'] = () => ({ ...hello, id: String(nextID++), author_id: '1', text: posted().text });

const pane = (name) => root.find(has('data-pane', name));
const box = () => pane('chan').find(has('data-message-box'));
const composer = () => pane('chan').find(has('data-composer'));
const row = (id) => pane('chan').find(has('data-id', id));
const channelRow = (id) => pane('list').find(has('data-channel-row', id));
const fileNames = () => {
    const ul = composer().find(has('aria-label', 'Files to send'));
    return ul ? ul.childNodes.map((li) => li.find((x) => x.localName === 'p').textContent) : [];
};
const uploading = () => !!composer().find((n) => n.localName === 'progress');
const marked = (id) => 'data-draft' in channelRow(id).attributes;
const label = (id) => channelRow(id).find((n) => n.localName === 'button').attributes['aria-label'] || '';

async function write(text) {
    const b = box();
    b.selectionStart = text.length;
    type(b, text);
    await settle();
}
function enter() {
    box().dispatch('keydown', { key: 'Enter', preventDefault() {} });
}
async function attach(name) {
    const input = composer().find((n) => n.localName === 'input' && n.attributes.type === 'file');
    input.files = [{ name, size: 3, type: 'text/plain' }];
    input.dispatch('change', { currentTarget: input });
    await settle();
}
async function openPlus(item) {
    click(composer().find(has('aria-label', 'Add to this message')));
    await until(() => composer().find(has('data-menu-item', item)), `the + menu's ${item}`);
    click(composer().find(has('data-menu-item', item)));
    await settle();
}
async function go(id, what) {
    nav().den('a', id, 'chan');
    const name = id === '10' ? 'general-a' : 'random-a';
    await until(() => box() && pane('chan').textContent.includes(`This is the start of #${name}.`), what);
    await settle(20);
}

test("a channel's draft comes back whole: its text, its reply, its files and its other editors, and its row says so while another channel shows", async () => {
    mount(h(Panes), root);
    await until(() => box() && row('500') && channelRow('10'), 'general');
    xhrs.length = 0;
    await write('half a thought');
    click(row('500').find(has('data-reply-button')));
    await until(() => /Replying to/.test(composer().textContent), 'the reply');
    await attach('notes.txt');
    xhrs[0].finish({ id: 'u1', name: 'notes.txt', size: 3, type: 'text/plain' });
    await until(() => !uploading(), 'the file up');
    await openPlus('share');
    await until(() => composer().find(has('aria-label', 'Members who can edit')), 'who else can edit');
    composer().find(has('aria-label', 'Members who can edit')).find((n) => n.localName === 'input').dispatch('change');
    await settle();
    assert.equal(marked('10'), false, "the open channel's row shows no pencil");

    await go('11', 'random');
    assert.ok(marked('10'), "general's row is marked");
    assert.ok(channelRow('10').find(has('data-draft-mark')), 'with a pencil');
    assert.equal(label('10'), 'general-a, draft');
    assert.equal(marked('11'), false);
    assert.equal(box().value, '', "random's box is its own");

    await go('10', 'general again');
    assert.equal(box().value, 'half a thought');
    assert.match(composer().textContent, /Replying to Bo of a: hello there/);
    assert.deepEqual(fileNames(), ['notes.txt']);
    assert.match(composer().textContent, /Bo of a can edit this too/);
    assert.equal(marked('10'), false);
    assert.equal(label('10'), '');

    // It goes as it was written, and goes from the draft.
    enter();
    await until(() => posted(), 'the message sent');
    assert.deepEqual([posted().text, posted().reply_to, posted().attachments, posted().editors], ['half a thought', '500', ['u1'], ['2']]);
    await until(() => box().value === '' && !composer().find(has('aria-label', 'Files to send')), 'the box emptied');
    assert.equal(hasDraft('a', '10'), false);
    await go('11', 'random');
    assert.equal(marked('10'), false, 'a sent draft leaves no pencil');
});

test('a poll being written comes back, and a row is marked for it alone', async () => {
    await go('11', 'random');
    await openPlus('poll');
    await until(() => composer().find(has('data-choice-input', '0')), "the poll's choices");
    await write('Tea or coffee?');
    type(composer().find(has('data-choice-input', '0')), 'Tea');
    await settle();
    await go('10', 'general');
    assert.ok(marked('11'));
    await go('11', 'random again');
    assert.equal(box().value, 'Tea or coffee?');
    assert.equal(composer().find(has('data-choice-input', '0')).value, 'Tea');
    // Emptied by the member, it's gone, and so is the pencil.
    click(composer().find((n) => n.localName === 'button' && n.textContent.trim() === 'Cancel'));
    await write('');
    await go('10', 'general');
    assert.equal(marked('11'), false);
    assert.equal(hasDraft('a', '11'), false);
});

test('leaving stops no upload: one that finishes while another channel shows lands in the draft', async () => {
    await go('10', 'general');
    xhrs.length = 0;
    aborted = 0;
    await attach('later.txt');
    assert.equal(xhrs.length, 1);
    await go('11', 'random');
    assert.equal(aborted, 0, 'nothing stopped');
    assert.ok(marked('10'));
    xhrs[0].finish({ id: 'u2', name: 'later.txt', size: 3, type: 'text/plain' });
    await settle(10);
    assert.equal(draftOf('a', '10').files[0].result.id, 'u2');
    await go('10', 'general again');
    assert.deepEqual(fileNames(), ['later.txt']);
    assert.equal(uploading(), false, 'up, as it landed');
});

test('a file past the hour goes up again as the member comes back, and as they send, the box keeping the message till it is up', async () => {
    await go('10', 'general');
    xhrs.length = 0;
    await write('with a file');
    await attach('old.txt');
    xhrs[0].finish({ id: 'o1', name: 'old.txt', size: 3, type: 'text/plain' });
    await until(() => !uploading(), 'the file up');
    await go('11', 'random');
    const key = draftOf('a', '10').files[0].key;
    changeFile('a', '10', key, { uploadedAt: Date.now() - FRESH - 1000 });
    await go('10', 'general again');
    await until(() => xhrs.length === 2, 'the file sent again');
    assert.equal(xhrs[1].url.split('?')[0], '/api/dens/a/uploads');
    await until(() => asked.includes('DELETE /api/dens/a/uploads/o1'), 'the old upload freed');
    assert.ok(uploading());
    xhrs[1].finish({ id: 'o2', name: 'old.txt', size: 3, type: 'text/plain' });
    await until(() => !uploading(), 'up again');

    // Near the hour again while the pane stayed: Enter sends it up first.
    changeFile('a', '10', key, { uploadedAt: Date.now() - FRESH - 1000 });
    delete sent['POST /api/dens/a/channels/10/messages'];
    enter();
    await until(() => xhrs.length === 3, 'sent up again on send');
    await settle(20);
    assert.equal(posted(), undefined, 'the message waits');
    assert.equal(box().value, 'with a file', 'in the box');
    xhrs[2].finish({ id: 'o3', name: 'old.txt', size: 3, type: 'text/plain' });
    await until(() => !uploading(), 'up');
    enter();
    await until(() => posted(), 'the message sent');
    assert.deepEqual(posted().attachments, ['o3']);
});

test('a send the den refuses with files sends each again from the page\'s copy, once, and posts again', async () => {
    await go('10', 'general');
    xhrs.length = 0;
    await write('try twice');
    await attach('again.txt');
    xhrs[0].finish({ id: 'g1', name: 'again.txt', size: 3, type: 'text/plain' });
    await until(() => !uploading(), 'the file up');
    // The den has dropped the upload: the first post is refused, as the
    // service answers a send whose file may be gone.
    const pageFetch = globalThis.fetch;
    globalThis.fetch = async (path, opts = {}) => {
        if (opts.method !== 'POST' || path !== '/api/dens/a/channels/10/messages') return pageFetch(path, opts);
        globalThis.fetch = pageFetch;
        const text = async () => JSON.stringify({ error: 'The den rejected one of the details you entered.' });
        return { ok: false, status: 410, headers: { get: () => null }, text };
    };
    delete sent['POST /api/dens/a/channels/10/messages'];
    enter();
    await until(() => xhrs.length === 2, 'the file sent again');
    xhrs[1].finish({ id: 'g2', name: 'again.txt', size: 3, type: 'text/plain' });
    await until(() => posted()?.attachments?.[0] === 'g2', 'posted again with the new upload');
    await until(() => findAll(pane('chan'), has('data-id')).some((n) => n.textContent.includes('try twice')), 'the message shown');
    assert.ok(asked.includes('DELETE /api/dens/a/uploads/g1'), 'the old one freed');
});

test("a send refused for another reason sends no file again, one refused again once its files went again stops there, and Discard frees its uploads", async () => {
    await go('10', 'general');
    xhrs.length = 0;
    await write('never');
    await attach('gone.txt');
    xhrs[0].finish({ id: 'n1', name: 'gone.txt', size: 3, type: 'text/plain' });
    await until(() => !uploading(), 'the file up');
    const pageFetch = globalThis.fetch;
    const refuse = (status, error) => {
        globalThis.fetch = async (path, opts = {}) => {
            if (opts.method !== 'POST' || path !== '/api/dens/a/channels/10/messages') return pageFetch(path, opts);
            return { ok: false, status, headers: { get: () => null }, text: async () => JSON.stringify({ error }) };
        };
    };
    const button = (name) => pane('chan').find((n) => n.localName === 'button' && n.textContent.trim() === name);
    // Not allowed, slowed down, out of reach: no file's upload is why.
    for (const [status, words] of [[502, "You're not allowed to do that on this den."], [400, 'a message has at most 10 files'], [503, 'This den is offline.']]) {
        refuse(status, words);
        if (button('Retry')) click(button('Retry'));
        else enter();
        await until(() => pane('chan').textContent.includes(words), `refused with ${status}`);
        assert.match(pane('chan').textContent, /Not sent/);
        assert.equal(xhrs.length, 1, `no file sent again after ${status}`);
    }
    // Its upload gone, and gone again once it went again: one round.
    refuse(410, 'The den rejected one of the details you entered.');
    click(button('Retry'));
    await until(() => xhrs.length === 2, 'the file sent again, once');
    xhrs[1].finish({ id: 'n2', name: 'gone.txt', size: 3, type: 'text/plain' });
    await until(() => pane('chan').textContent.includes('The den rejected one of the details you entered.'), 'the message not sent');
    assert.match(pane('chan').textContent, /Not sent/);
    assert.equal(xhrs.length, 2, 'and no more');
    globalThis.fetch = pageFetch;
    click(button('Discard'));
    await until(() => asked.includes('DELETE /api/dens/a/uploads/n2'), 'its upload freed');
    assert.equal(/Not sent/.test(pane('chan').textContent), false);
});

test('a draft coming back tells nobody the member is typing, and nothing of it reaches the browser\'s storage, history or address', async () => {
    await go('10', 'general');
    const storedBefore = stored.length;
    typed.length = 0;
    await write('secret words');
    assert.deepEqual(typed, [{ den: 'a', channel: '10' }], 'typing, as the member types');
    await attach('secret.txt');
    xhrs.at(-1).finish({ id: 's1', name: 'secret.txt', size: 3, type: 'text/plain' });
    await go('11', 'random');
    await go('10', 'general again');
    assert.equal(box().value, 'secret words');
    await settle(50);
    assert.deepEqual(typed, [{ den: 'a', channel: '10' }], 'and not again as it came back');

    const written = stored.slice(storedBefore).join('\n') + [...kept.values(), ...session.values()].join('\n');
    assert.equal(/secret/.test(written), false, `nothing in storage: ${written}`);
    assert.equal(/secret/.test(JSON.stringify(browser.paths()) + JSON.stringify(globalThis.window.history.state)), false, 'nor in the history');
    assert.equal(/secret/.test(globalThis.window.location.pathname + globalThis.window.location.search + globalThis.window.location.hash), false);
    // What's kept in the browser's storage is no draft's: no new key names one.
    assert.equal(stored.slice(storedBefore).some((s) => /draft/i.test(s.split('=')[0])), false);
    assert.ok(dens());
});

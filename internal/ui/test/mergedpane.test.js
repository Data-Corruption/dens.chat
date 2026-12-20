// MessagePane over a conversation of two dens' threads, mounted against
// dens that page as the service does (fakeden.js): what it asks each den,
// what it draws, where each action goes, and where the box sends. Both
// dens count their messages from the same number, so a row is told apart
// from the other den's by its den alone. With no layout here, a list sits
// at both its ends at once and loads each way until nothing is left; a
// test that needs it further up gives the list a height of its own.

import { browser, button, click, dialog, findAll, has, hear, settle, type, until } from './page.js';
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { h, render } from 'preact';
import { FakeDen, anyDen, lyingDen, rng, rowsAt } from './fakeden.js';
import { compareIds } from '../src/core/ids.js';

// A desktop's window: wide, with a mouse, so a message has its hover bar
// and its menu, and Enter sends.
globalThis.window.matchMedia = (q) => ({ matches: q !== '(pointer: coarse)', addEventListener() {}, removeEventListener() {} });
Object.assign(Object.getPrototypeOf(document.createElement('textarea')), { value: '', setSelectionRange() {}, click() {} });
// The viewer measures its stage.
globalThis.ResizeObserver = class {
    observe() {}
    disconnect() {}
};
// An upload is followed over a socket of its own, which mustn't take the
// place of the page's stream that hear speaks on.
globalThis.location = globalThis.window.location;
const Stream = globalThis.WebSocket;
globalThis.WebSocket = new Proxy(Stream, {
    construct: (Target, args) => (String(args[0]).includes('/progress/') ? { close() {}, send() {} } : new Target(...args)),
});
// An upload's stand-in: uploads are where each went. It stays under way,
// unless finish holds what the service answers.
const uploads = [];
let finish = null;
globalThis.XMLHttpRequest = class {
    upload = {};
    open(method, url) {
        uploads.push(url);
    }
    setRequestHeader() {}
    send() {
        const answer = finish;
        if (!answer) return;
        setTimeout(() => {
            Object.assign(this, { status: 200, responseText: JSON.stringify(answer) });
            this.onload();
            this.onloadend();
        }, 0);
    }
    abort() {}
};

const T0 = Date.UTC(2026, 0, 1);
const MIN = 60 * 1000;

// The service's stand-in: each den's thread is a FakeDen, its member there
// me; what a write sends back is turns', by method and path, or a plain
// answer; asked is every request, with what it sent. A message sent is
// added to its den's thread, as the den would.
const dens = {};
const turns = new Map();
const asked = [];
// What the den store reads, for Forward's places.
const listed = { dens: [], states: {} };
globalThis.fetch = async (path, opts = {}) => {
    const method = opts.method || 'GET';
    const bare = path.split('?')[0];
    const key = `${method} ${bare}`;
    const body = opts.body ? JSON.parse(opts.body) : null;
    asked.push({ key, path, body });
    const [status, out] = turns.get(key)?.shift() || (await serve(method, bare, path, body));
    return { ok: status < 400, status, headers: { get: () => null }, text: async () => JSON.stringify(out) };
};

async function serve(method, bare, path, body) {
    const thread = bare.match(/^\/api\/dens\/([^/]+)\/channels\/([^/]+)\/messages$/);
    if (thread && method === 'GET') {
        const q = Object.fromEntries(new URL(path, 'http://localhost').searchParams);
        try {
            return [200, await dens[thread[1]].get({ ...q, limit: Number(q.limit) })];
        } catch (e) {
            return [e.status || 500, { error: e.message }];
        }
    }
    if (thread && method === 'POST') {
        const den = dens[thread[1]];
        const last = den.rows.at(-1);
        const id = String(BigInt(last?.id || '1000') + 1n);
        const row = { id, channel_id: thread[2], author_id: den.me, created_at: (last?.created_at || T0) + MIN, revision: 1, text: body.text, ref: `${thread[1]}-${id}`, shown: `${thread[1]}-${id}/1` };
        den.add(row);
        return [200, row];
    }
    if (method === 'GET' && bare === '/api/dens') return [200, { dens: listed.dens }];
    const state = bare.match(/^\/api\/dens\/([^/]+)\/state$/);
    if (state && listed.states[state[1]]) return [200, listed.states[state[1]]];
    return [200, {}];
}
const sent = (k) => asked.filter((a) => a.key === k);
// writes are the requests that change something, in order.
const writes = () => asked.filter((a) => !a.key.startsWith('GET ')).map((a) => a.path);

browser.open('/den/denA/5');
const { MessagePane, openAt } = await import('../src/chat/messages.jsx');
const { forgetAll } = await import('../src/chat/drafts.js');
const { forgetPlaces } = await import('../src/chat/messagelist.js');

// Each pane mounted here is a page's first: where the last one was left,
// which the page would open the next at, isn't its to open at
// (listplace.test.js has that).
function mount(what, into) {
    render(what, into);
    if (what === null) forgetPlaces();
}

const root = document.createElement('div');
// Each test opens a page of its own: what one left in a box, which a
// draft would keep, isn't the next one's.
afterEach(async () => {
    mount(null, root);
    forgetAll();
    await settle(10);
});

const person = (id, name, username = name.toLowerCase()) => ({ id, username, display_name: name });
// Each den gives its own IDs. Den A: the member is 1 and Bo 2, in DM 5;
// den B: the member is 7 and Bo 8, in DM 9. Each den also has a member
// under the other's ID for Bo, who is someone else there.
const people = {
    denA: { me: person('1', 'Me', 'me'), bo: person('2', 'Bo'), other: person('8', 'Eve') },
    denB: { me: person('7', 'Me', 'me'), bo: person('8', 'Bo B', 'bob'), other: person('2', 'Mallory') },
};
const CHANNEL = { denA: '5', denB: '9' };

// thread is a den's DM as the page builds it, with what's given changed.
function thread(den, more = {}) {
    const p = people[den];
    const a = den === 'denA';
    return {
        den, name: a ? 'Den A' : 'Den B', host: a ? 'a.example' : 'b.example', url: `https://${a ? 'a' : 'b'}.example`,
        state: 'connected', offline: false,
        channel: { id: CHANNEL[den], kind: 'dm', members: [p.me.id, p.bo.id] },
        me: p.me, members: new Map([p.me, p.bo, p.other].map((m) => [m.id, m])), role: 'member', dm: p.bo,
        gate: '', closed: '', limits: {}, retention: 0, typing: [], verified: false, emoji: null, links: null,
        hasCollections: false, collections: [], channels: null,
        readPosition: '', lastMessage: '', lastAt: 0, ...more,
    };
}

// msg is a den's sealed message, as the service gives it to the page.
const msg = (den, id, at, more = {}) => ({
    id: String(id), channel_id: CHANNEL[den], author_id: people[den].bo.id, created_at: at, revision: 1, text: `${den} ${id}`,
    ref: `${den}-${id}`, shown: `${den}-${id}/1`, ...more,
});

const pane = (threads, at = 'denA', kind = 'dm') => h(MessagePane, {
    kind, threads, at, onProfile() {}, onCompare() {}, onTyping() {}, onSide() {},
});

// serveDens gives each den its thread, a copy, which a message sent adds to.
function serveDens(a, b) {
    dens.denA = Object.assign(new FakeDen('denA', [...a]), { me: '1' });
    dens.denB = Object.assign(new FakeDen('denB', [...b]), { me: '7' });
    finish = null;
}

// sealedRows are a den's messages at the times given, sealed.
const sealedRows = (den, times) => rowsAt(times, { first: 1000, channel: CHANNEL[den], author: people[den].bo.id })
    .map((m) => ({ ...m, ref: `${den}-${m.id}`, shown: `${den}-${m.id}/1` }));
const NOT_THERE = "The original message isn't where this den lists it.";

// open gives each den its messages, and mounts the conversation of threads.
async function open(threads, { a = [], b = [], at = 'denA', rows: expect } = {}) {
    serveDens(a, b);
    turns.clear();
    asked.length = 0;
    uploads.length = 0;
    mount(pane(threads, at), root);
    const count = expect ?? threads.reduce((n, t) => n + dens[t.den].rows.length, 0);
    await until(() => rows().length === count && !!root.find(has('data-message-box')), 'the conversation');
    await settle(20);
}

// redraw mounts the same pane with threads as they are now.
async function redraw(threads, at = 'denA') {
    mount(pane(threads, at), root);
    await settle(30);
}

const rows = () => findAll(root, has('data-uid')).map((n) => n.attributes['data-uid']);
const row = (uid) => root.find(has('data-uid', uid));
const words = (n) => (n ? n.textContent : '');
const box = () => root.find(has('data-message-box'));
const via = () => root.find(has('data-via'))?.attributes['data-via'] ?? null;
const marked = () => findAll(root, has('data-uid')).filter((n) => n.attributes.class.includes('bg-warning/20')).map((n) => n.attributes['data-uid']);
const said = (den, ...events) => hear({ t: 'den', d: { den, events } });
const created = (den, id, at, more = {}) => ({ t: 'message.created', d: msg(den, id, at, more) });

// write puts text in the box, and send sends it.
async function write(text) {
    const b = box();
    b.selectionStart = text.length;
    type(b, text);
    await settle();
}
function send() {
    box().dispatch('keydown', { key: 'Enter', preventDefault() {} });
}

// pickDen opens the box's menu and picks a den.
async function pickDen(den) {
    click(root.find(has('data-via')));
    await until(() => !!root.find(has('data-via-option', den)), "the box's menu");
    click(root.find(has('data-via-option', den)));
    await settle();
}

// attach adds a file to the box, as the + menu's file picker does.
async function attach() {
    const input = root.find((n) => n.localName === 'input' && n.attributes.type === 'file');
    input.files = [{ name: 'notes.txt', size: 3, type: 'text/plain' }];
    input.dispatch('change');
    await settle();
}

// pick picks an item of a row's menu.
async function pickItem(uid, item) {
    click(row(uid).find((n) => n.localName === 'button' && n.attributes['aria-label'] === 'Message actions'));
    await until(() => !!row(uid).find(has('data-menu-item', item)), `the menu's ${item}`);
    click(row(uid).find(has('data-menu-item', item)));
}

// Both dens' threads, each with a message 1042 of the member's own, with a
// photo and a reaction, under the same ID as the other den's.
function twins() {
    const own = (den, at) => msg(den, 1042, at, {
        author_id: people[den].me.id, text: `${den} own`,
        attachments: [{ id: `f-${den}`, name: `${den}.png`, type: 'image/png', size: 10, width: 64, height: 64, thumb: true }],
        dm_reactions: [{ member_id: people[den].bo.id, emoji: ['👍'], revision: 1 }],
    });
    return {
        a: [msg('denA', 1040, T0), msg('denA', 1041, T0 + 2 * MIN), own('denA', T0 + 4 * MIN)],
        b: [msg('denB', 1040, T0 + MIN), msg('denB', 1041, T0 + 3 * MIN), own('denB', T0 + 5 * MIN)],
    };
}
const KNOWN = (den) => ({ denID: den, list: [], all: [], byName: new Map(), on: false, known: true });

test('two dens merge by time, each row named by its den and ID, and a delete of one den\'s 1042 leaves the other\'s', async () => {
    await open([thread('denA'), thread('denB')], twins());
    assert.deepEqual(rows(), ['denA/1040', 'denB/1040', 'denA/1041', 'denB/1041', 'denA/1042', 'denB/1042']);
    // data-id stays the message's own ID, the den beside it.
    assert.deepEqual(findAll(root, has('data-uid')).map((n) => `${n.attributes['data-den']}:${n.attributes['data-id']}`),
        ['denA:1040', 'denB:1040', 'denA:1041', 'denB:1041', 'denA:1042', 'denB:1042']);
    // Each den was asked its own newest page, by its own channel.
    assert.deepEqual(asked.filter((x) => x.key.endsWith('/messages')).map((x) => x.path).sort(),
        ['/api/dens/denA/channels/5/messages?limit=50', '/api/dens/denB/channels/9/messages?limit=50']);
    said('denA', { t: 'message.deleted', d: { id: '1042', channel_id: '5' } });
    await until(() => !rows().includes('denA/1042'), "den A's 1042 gone");
    assert.deepEqual(rows(), ['denA/1040', 'denB/1040', 'denA/1041', 'denB/1041', 'denB/1042']);
    // An event of den B naming den A's channel is no row of this conversation's.
    said('denB', created('denB', 1050, T0 + 9 * MIN, { channel_id: '5' }));
    await settle(20);
    assert.equal(rows().includes('denB/1050'), false);
});

test("an edit, a reaction, Save, the viewer, a reply and a delete of den B's 1042 each go to den B and its channel", async () => {
    const t = (den) => thread(den, { emoji: KNOWN(den), hasCollections: true, collections: [] });
    await open([t('denA'), t('denB')], twins());
    const target = 'denB/1042';

    // An edit.
    click(row(target).find(has('data-edit-button')));
    await until(() => !!row(target).find((n) => n.localName === 'textarea'), 'the edit box');
    type(row(target).find((n) => n.localName === 'textarea'), 'edited');
    await settle();
    click(row(target).find(button('Save')));
    await until(() => !row(target).find((n) => n.localName === 'textarea'), 'the edit');
    assert.deepEqual(sent('PATCH /api/dens/denB/messages/1042').map((x) => x.body), [{ revision: 1, text: 'edited', shown: 'denB-1042/1' }]);

    // A reaction, by its chip.
    click(row(target).find(has('data-reaction')));
    await until(() => sent('POST /api/dens/denB/messages/1042/reactions').length === 1, 'the reaction');

    // Save to collection asks den B which of its collections hold it.
    click(row(target).find(has('data-save-button')));
    await until(() => sent('GET /api/dens/denB/messages/1042/collections').length === 1, 'the collections');

    // The viewer shows den B's photo, from den B.
    const viewer = () => root.find((n) => dialog(n) && n.attributes['aria-label'] === 'denB.png');
    click(row(target).find(has('aria-label', 'Open denB.png')));
    await until(() => !!viewer(), 'the viewer');
    const shownFiles = findAll(viewer(), (n) => n.localName === 'img').map((n) => n.attributes.src);
    assert.ok(shownFiles.length > 0 && shownFiles.every((src) => src.startsWith('/api/dens/denB/files/f-denB')), shownFiles.join(' '));
    hear({ t: 'den', d: { den: 'denB', events: [{ t: 'message.updated', d: { ...twins().b[2], attachments: [] , revision: 2, shown: 'denB-1042/2' } }] } });
    await until(() => !viewer(), 'the viewer closed with its photo gone');

    // A reply, which moves the box to den B and goes there.
    click(row('denA/1041').find(has('data-reply-button')));
    await settle();
    click(row(target).find(has('data-reply-button')));
    await until(() => words(root).includes('Replying to'), 'the reply over the box');
    assert.equal(via(), 'denB');
    await write('answer');
    send();
    await until(() => sent('POST /api/dens/denB/channels/9/messages').length === 1, 'the reply');
    const replied = sent('POST /api/dens/denB/channels/9/messages')[0].body;
    assert.deepEqual([replied.text, replied.reply_to, replied.reply_shown], ['answer', '1042', 'denB-1042/2']);

    // A delete.
    const confirm = () => findAll(root, dialog).map((n) => n.find(button('Delete'))).find(Boolean);
    await pickItem(target, 'delete');
    await until(() => !!confirm(), 'the question');
    click(confirm());
    await until(() => sent('DELETE /api/dens/denB/messages/1042').length === 1, 'the delete');

    // Nothing went to den A, and each went with den B's channel.
    const wrote = writes();
    assert.ok(wrote.every((p) => p.startsWith('/api/dens/denB/')), wrote.join(' '));
    assert.ok(wrote.filter((p) => p.includes('?')).every((p) => p.includes('channel=9')), wrote.join(' '));
});

test("Forward and a jump take den B's 1042 from den B", async () => {
    listed.dens = ['denA', 'denB'].map((den) => ({ den_id: den, name: thread(den).name, state: 'connected', role: 'member', url: thread(den).url, username: 'me', seal: true }));
    for (const den of ['denA', 'denB']) {
        listed.states[den] = {
            state: 'connected', seal: true, forward: true, name: thread(den).name, url: thread(den).url, me: people[den].me,
            members: [people[den].me, people[den].bo], groups: [], read_states: [], limits: {},
            channels: [{ id: den === 'denA' ? '20' : '30', kind: 'text', name: `general-${den}`, position: 0 }, thread(den).channel],
        };
    }
    await open([thread('denA'), thread('denB')], twins());
    await pickItem('denB/1042', 'forward');
    await until(() => !!root.find(has('data-switch', 'denA:text:20')), 'the places to forward to');
    click(root.find(has('data-switch', 'denA:text:20')));
    await until(() => sent('POST /api/dens/denB/messages/1042/forward').length === 1, 'the forward');
    const fwd = sent('POST /api/dens/denB/messages/1042/forward')[0];
    assert.ok(fwd.path.endsWith('?channel=9'), fwd.path);
    assert.deepEqual([fwd.body.den, fwd.body.channel, fwd.body.shown], ['denA', '20', 'denB-1042/1']);
    await until(() => words(row('denB/1042')).includes('Forwarded to'), 'where it went');
    assert.equal(words(row('denA/1042')).includes('Forwarded to'), false);

    // A link to den B's message marks den B's row, with nothing asked, and
    // one to den A's 1040, den A's.
    const before = asked.length;
    openAt('denB', '9', '1042');
    await until(() => marked().length > 0, 'the jump');
    assert.deepEqual([marked(), asked.length], [['denB/1042'], before]);
    openAt('denA', '5', '1040');
    await until(() => marked().includes('denA/1040'), 'the jump to 1040');
    assert.deepEqual(marked(), ['denA/1040']);
    // A link into another den's channel is no thread of this conversation's.
    openAt('denA', '9', '1042');
    await settle(30);
    assert.deepEqual(marked(), ['denA/1040']);
});

test("the box starts at the newest message's den, follows arrivals while empty, holds with text, and a pick moves it and sends there", async () => {
    const { a, b } = twins();
    await open([thread('denA', { lastAt: T0 + 4 * MIN }), thread('denB', { lastAt: T0 + 5 * MIN })], { a, b });
    assert.equal(via(), 'denB');
    const name = root.find(has('data-via')).find(has('data-via-name'));
    const host = root.find(has('data-via')).find(has('data-via-host'));
    assert.deepEqual([words(name), words(host)], ['Den B', 'b.example']);
    // No label joins a den's name to anything: what's read is the button's
    // text, the name and the host each a text child of its own.
    assert.equal(root.find(has('data-via')).attributes['aria-label'], undefined);
    assert.equal(words(root.find(has('data-via'))), 'Your next message goes through Den B b.example Change den');

    said('denA', created('denA', 1043, T0 + 6 * MIN));
    await until(() => via() === 'denA', 'the box following den A');

    await write('hello');
    said('denB', created('denB', 1043, T0 + 7 * MIN));
    await settle(30);
    assert.equal(via(), 'denA');

    // The menu names each den and its host, the one in use checked.
    click(root.find(has('data-via')));
    await until(() => !!root.find(has('data-via-option', 'denB')), "the box's menu");
    const options = findAll(root, has('data-via-option')).map((n) => [n.attributes['data-via-option'], n.attributes['aria-checked'], words(n)]);
    assert.deepEqual(options, [['denA', 'true', 'Den A a.example'], ['denB', 'false', 'Den B b.example']]);
    assert.equal(findAll(root, has('data-via-option')).some((n) => 'aria-label' in n.attributes), false);
    click(root.find(has('data-via-option', 'denB')));
    await settle();
    assert.equal(via(), 'denB');
    assert.equal(box().value, 'hello');
    // An arrival doesn't move a box the member picked, even emptied.
    send();
    await until(() => sent('POST /api/dens/denB/channels/9/messages').length === 1, 'the message sent');
    assert.equal(sent('POST /api/dens/denB/channels/9/messages')[0].body.text, 'hello');
    said('denA', created('denA', 1044, T0 + 9 * MIN));
    await settle(30);
    assert.equal(via(), 'denB');
    assert.equal(sent('POST /api/dens/denA/channels/5/messages').length, 0);
});

test('a reply or a file keeps the box where it is, and Reply on the other den is refused with a file attached', async () => {
    const { a, b } = twins();
    await open([thread('denA', { lastAt: T0 + 4 * MIN }), thread('denB', { lastAt: T0 + 3 * MIN })], { a, b });
    assert.equal(via(), 'denA');
    const menu = () => root.find(has('data-via'));
    assert.equal(menu().hasAttribute('disabled'), false);

    // A reply binds the box to its den.
    click(row('denA/1041').find(has('data-reply-button')));
    await until(() => words(root).includes('Replying to'), 'the reply');
    assert.equal(menu().hasAttribute('disabled'), true);
    assert.equal(root.find(has('data-via-row')).find((n) => n.attributes?.title === 'Remove the reply and files to change den.') !== null, true);
    click(root.find(has('aria-label', 'Cancel reply')));
    await settle();
    assert.equal(menu().hasAttribute('disabled'), false);

    // A file does too, and Reply on den B's message is refused, saying why.
    await attach();
    assert.equal(uploads.length, 1);
    assert.ok(uploads[0].startsWith('/api/dens/denA/uploads?channel=5'), uploads[0]);
    assert.equal(menu().hasAttribute('disabled'), true);
    click(row('denB/1041').find(has('data-reply-button')));
    await settle(20);
    assert.equal(via(), 'denA');
    assert.equal(words(root).includes('Replying to'), false);
    assert.ok(words(root).includes('Remove the files to reply through Den B.'));
    // Reply on den A's message is the box's den's, and opens.
    click(row('denA/1040').find(has('data-reply-button')));
    await until(() => words(root).includes('Replying to'), 'the reply in den A');
    assert.equal(via(), 'denA');
});

test('the conversation comes apart with text in the box aimed at the den that left: stranded, nothing sends, and a pick sends through the den picked', async () => {
    const { a, b } = twins();
    await open([thread('denA'), thread('denB')], { a, b });
    await pickDen('denB');
    await write('kept');
    await redraw([thread('denA')]);
    // The text stays, the line says to pick, and the box names den B still.
    assert.equal(box().value, 'kept');
    assert.equal(via(), 'denB');
    const stranded = root.find(has('data-via-stranded', 'denB'));
    assert.equal(words(stranded), 'Den B is no longer part of this conversation. Pick a den to send through.');
    // Den B's rows went with it.
    assert.deepEqual(rows(), ['denA/1040', 'denA/1041', 'denA/1042']);
    send();
    await settle(30);
    assert.equal(asked.filter((x) => x.key.startsWith('POST ')).length, 0);
    assert.equal(box().value, 'kept');
    await pickDen('denA');
    assert.equal(root.find(has('data-via-stranded')), null);
    send();
    await until(() => sent('POST /api/dens/denA/channels/5/messages').length === 1, 'the message sent through den A');
    assert.equal(sent('POST /api/dens/denA/channels/5/messages')[0].body.text, 'kept');
});

test('the conversation comes apart with the box empty: it starts again, and with one thread it shows no box row', async () => {
    const { a, b } = twins();
    await open([thread('denA', { lastAt: T0 + 4 * MIN }), thread('denB', { lastAt: T0 + 5 * MIN })], { a, b });
    assert.equal(via(), 'denB');
    await redraw([thread('denA', { lastAt: T0 + 4 * MIN })]);
    assert.equal(root.find(has('data-via-row')), null);
    assert.equal(root.find(has('data-via-stranded')), null);
    await write('one');
    send();
    await until(() => sent('POST /api/dens/denA/channels/5/messages').length === 1, 'the message sent through den A');
});

test('a conversation that comes together again under the pane keeps what the box holds, and the rows already shown', async () => {
    const { a, b } = twins();
    await open([thread('denA')], { a, b, rows: 3 });
    await write('typed');
    const askedA = asked.filter((x) => x.path.startsWith('/api/dens/denA/channels/5/messages')).length;
    await redraw([thread('denA'), thread('denB')]);
    await until(() => rows().length === 6, "den B's rows joining");
    // The pane wasn't mounted again: its text is the member's still, and
    // den A wasn't asked again for what it showed.
    assert.equal(box().value, 'typed');
    assert.equal(asked.filter((x) => x.path.startsWith('/api/dens/denA/channels/5/messages')).length, askedA);
    assert.deepEqual(rows(), ['denA/1040', 'denB/1040', 'denA/1041', 'denB/1041', 'denA/1042', 'denB/1042']);
    // The box stays where it was, and now has its row.
    assert.equal(via(), 'denA');
    assert.ok(root.find(has('data-via-row')));
});

test("a line names the den above the first row and where it changes, its name and host each its own element; none with one thread", async () => {
    const a = [msg('denA', 1040, T0), msg('denA', 1041, T0 + MIN)];
    const b = [msg('denB', 1040, T0 + 2 * MIN), msg('denB', 1041, T0 + 3 * MIN)];
    await open([thread('denA'), thread('denB')], { a: [...a, msg('denA', 1042, T0 + 4 * MIN)], b });
    const lines = () => findAll(root, has('data-den-line')).map((n) => [n.attributes['data-den-line'], words(n.find(has('data-den-name'))), words(n.find(has('data-den-host'))), words(n)]);
    assert.deepEqual(lines(), [
        ['denA', 'Den A', 'a.example', 'Through Den A a.example'],
        ['denB', 'Den B', 'b.example', 'Through Den B b.example'],
        ['denA', 'Den A', 'a.example', 'Through Den A a.example'],
    ]);
    // What's read is the line's text: no role or label of its own.
    assert.equal(findAll(root, has('data-den-line')).some((n) => 'role' in n.attributes || 'aria-label' in n.attributes), false);
    // Each line stands before the row it heads.
    const order = findAll(root, (n) => n.hasAttribute('data-den-line') || n.hasAttribute('data-uid')).map((n) => n.attributes['data-den-line'] || n.attributes['data-uid']);
    assert.deepEqual(order, ['denA', 'denA/1040', 'denA/1041', 'denB', 'denB/1040', 'denB/1041', 'denA', 'denA/1042']);
    mount(null, root);
    await settle(10);

    await open([thread('denA')], { a, b, rows: 2 });
    assert.deepEqual([lines().length, !!root.find(has('data-via-row'))], [0, false]);
});

test("a den's name that is markup, and one that copies the other's, show as text, told apart by their hosts", async () => {
    const evil = '<img src=x onerror=alert(1)>';
    const a = [msg('denA', 1040, T0)];
    const b = [msg('denB', 1040, T0 + MIN)];
    await open([thread('denA', { name: evil }), thread('denB', { name: evil, lastAt: T0 + MIN })], { a, b });
    const lines = findAll(root, has('data-den-line')).map((n) => [words(n.find(has('data-den-name'))), words(n.find(has('data-den-host')))]);
    assert.deepEqual(lines, [[evil, 'a.example'], [evil, 'b.example']]);
    assert.deepEqual([words(root.find(has('data-via-name'))), words(root.find(has('data-via-host')))], [evil, 'b.example']);
    // Nothing the names hold became an element.
    assert.equal(findAll(root, (n) => n.attributes?.src === 'x' || 'onerror' in (n.attributes || {})).length, 0);
});

test('an offline den shows its line, the line where its kept part ends, and keeps the box without a click', async () => {
    const a = rowsAt(Array.from({ length: 60 }, (_, i) => T0 + i * 10 * MIN), { first: 1000, channel: '5', author: '2' });
    const b = rowsAt(Array.from({ length: 80 }, (_, i) => T0 + 5 * MIN + i * 10 * MIN), { first: 1000, channel: '9', author: '8' });
    const threads = [thread('denA', { lastAt: a.at(-1).created_at }), thread('denB', { offline: true, state: 'offline', lastAt: b.at(-1).created_at })];
    serveDens(a, b);
    // This device kept den B's newest 30.
    dens.denB.runs = [{ lo: '1050', hi: '1079' }];
    asked.length = 0;
    mount(pane(threads), root);
    await until(() => !!root.find(has('data-den-stuck', 'denB')), 'the line where what was kept ends');
    await settle(50);
    assert.equal(words(root.find(has('data-den-offline', 'denB'))), "Den B is offline. You're reading what this device kept of it.");
    assert.equal(root.find(has('data-den-offline', 'denA')), null);
    assert.equal(words(root.find(has('data-den-stuck', 'denB'))), "Older messages through Den B show once it's connected.");
    // It stands at the run's top, over den A's rows from before what was kept.
    const top = findAll(root, (n) => n.hasAttribute('data-den-stuck') || n.hasAttribute('data-uid')).map((n) => n.attributes['data-den-stuck'] || n.attributes['data-uid']);
    assert.deepEqual(top.slice(0, 2), ['denB', 'denA/1000']);
    assert.equal(rows().filter((u) => u.startsWith('denB/')).length, 30);
    assert.equal(words(root).includes('This is the start of your conversation'), false);
    // The box stays at the offline den, the newest's.
    assert.equal(via(), 'denB');
    assert.ok(root.find(has('data-message-box')));
});

test("each den keeps its own New line and read position, and is sent its own ID to its own channel", async () => {
    const a = [msg('denA', 1040, T0), msg('denA', 1041, T0 + 2 * MIN), msg('denA', 1042, T0 + 4 * MIN), msg('denA', 1043, T0 + 6 * MIN)];
    const b = [msg('denB', 1040, T0 + MIN), msg('denB', 1041, T0 + 3 * MIN), msg('denB', 1042, T0 + 5 * MIN)];
    const puts = () => sent('PUT /api/dens/denA/channels/5/read').concat(sent('PUT /api/dens/denB/channels/9/read')).map((x) => [x.path, x.body.message_id]);
    await open([
        thread('denA', { readPosition: '1042', lastMessage: '1043' }),
        thread('denB', { readPosition: '1040', lastMessage: '1042' }),
    ], { a, b });
    // One New line, over den B's first unread, the earliest of either den's.
    const order = findAll(root, (n) => n.hasAttribute('data-uid') || n.textContent === 'New' && n.attributes?.class?.includes('divider-error'))
        .map((n) => n.attributes['data-uid'] || 'New');
    assert.equal(order.filter((x) => x === 'New').length, 1);
    assert.equal(order[order.indexOf('New') + 1], 'denB/1041');
    mount(null, root);
    await settle(20);
    assert.deepEqual(puts(), [['/api/dens/denA/channels/5/read', '1043'], ['/api/dens/denB/channels/9/read', '1042']]);
});

// layout gives the list a height of its own: 200 px of rows 100 px tall,
// stacked, scrolled to scrollTop, and rows the pane finds by their uids.
function layout(scroller) {
    const laid = () => findAll(scroller, has('data-uid'));
    Object.defineProperty(scroller, 'scrollHeight', { configurable: true, get: () => laid().length * 100 });
    Object.assign(scroller, {
        clientHeight: 200,
        scrollTop: laid().length * 100 - 200,
        getBoundingClientRect: () => ({ top: 0, bottom: 200, left: 0, right: 0, width: 0, height: 200 }),
        querySelectorAll: () => laid().map((n, i) => ({
            dataset: { uid: n.attributes['data-uid'], den: n.attributes['data-den'] },
            offsetHeight: 100,
            getBoundingClientRect: () => ({ top: i * 100 - scroller.scrollTop, bottom: (i + 1) * 100 - scroller.scrollTop, height: 100 }),
        })),
    });
    scroller.dispatch('Scroll');
}

test("a message from the den whose clock runs behind lands above the newest: it's marked, and not read until the bottom shows", async () => {
    const a = Array.from({ length: 6 }, (_, i) => msg('denA', 1040 + i, T0 + i * 2 * MIN));
    const b = [msg('denB', 1040, T0 + MIN)];
    const late = created('denB', 1041, T0 + 5 * MIN);
    const readOf = () => sent('PUT /api/dens/denB/channels/9/read').map((x) => x.body.message_id);
    for (const scroll of [false, true]) {
        await open([thread('denA', { readPosition: '1045', lastMessage: '1045' }), thread('denB', { readPosition: '1040', lastMessage: '1040' })], { a, b });
        const scroller = root.find(has('data-scroller'));
        layout(scroller);
        await settle(20);
        said('denB', late);
        await until(() => rows().includes('denB/1041'), 'the late message');
        // Den A's last three rows stand under it, and it wears the mark.
        assert.deepEqual(rows().slice(-4), ['denB/1041', 'denA/1043', 'denA/1044', 'denA/1045']);
        assert.deepEqual(marked(), ['denB/1041']);
        await settle(30);
        if (scroll) {
            scroller.scrollTop = scroller.scrollHeight - 200;
            scroller.dispatch('Scroll');
            await settle(20);
        }
        mount(null, root);
        await settle(20);
        assert.deepEqual(readOf(), scroll ? ['1041'] : [], scroll ? 'read once the bottom showed' : 'not read while the bottom is out of sight');
    }
});

test("one thread: no box row and no den line, its rows named by den and ID", async () => {
    await open([thread('denB')], { b: [msg('denB', 1040, T0), msg('denB', 1041, T0 + MIN)] });
    assert.deepEqual([root.find(has('data-via-row')), root.find(has('data-den-line'))], [null, null]);
    assert.deepEqual(rows(), ['denB/1040', 'denB/1041']);
    assert.ok(words(root).includes('This is the start of your conversation with Bo B.'));
    await write('hi');
    send();
    await until(() => sent('POST /api/dens/denB/channels/9/messages').length === 1, 'the message');
});

test("a den's emoji and a member's name are drawn from the row's own den", async () => {
    const emojiOf = (den) => {
        const e = { id: `e-${den}`, name: 'party', image: { id: `img-${den}`, animated: false } };
        return { denID: den, list: [e], all: [e], byName: new Map([['party', e]]), on: true, known: true };
    };
    const a = [msg('denA', 1040, T0, { text: ':party:' })];
    const b = [msg('denB', 1040, T0 + MIN, { text: ':party:' })];
    await open([thread('denA', { emoji: emojiOf('denA') }), thread('denB', { emoji: emojiOf('denB') })], { a, b });
    const srcs = (uid) => findAll(row(uid).find(has('data-emoji')), (n) => !!n.attributes?.src).map((n) => n.attributes.src);
    assert.ok(srcs('denA/1040').length > 0 && srcs('denA/1040').every((s) => s.startsWith('/api/dens/denA/files/img-denA')), srcs('denA/1040').join(' '));
    assert.ok(srcs('denB/1040').length > 0 && srcs('denB/1040').every((s) => s.startsWith('/api/dens/denB/files/img-denB')), srcs('denB/1040').join(' '));
    // Bo is 2 in den A and 8 in den B, where 2 is Mallory.
    assert.ok(words(row('denA/1040')).includes('Bo'));
    assert.ok(words(row('denB/1040')).includes('Bo B'));
    assert.equal(words(root).includes('Mallory') || words(root).includes('Eve'), false);
});

test('notes over two dens are one conversation, each den named, and start as notes do', async () => {
    const notes = (den) => thread(den, { channel: { id: CHANNEL[den], kind: 'notes', members: [people[den].me.id] }, dm: null });
    serveDens([msg('denA', 1040, T0, { author_id: '1' })], [msg('denB', 1040, T0 + MIN, { author_id: '7' })]);
    asked.length = 0;
    mount(pane([notes('denA'), notes('denB')], 'denA', 'notes'), root);
    await until(() => rows().length === 2, 'the notes');
    assert.deepEqual(rows(), ['denA/1040', 'denB/1040']);
    assert.equal(findAll(root, has('data-den-line')).length, 2);
    assert.ok(words(root).includes('This is the start of your notes.'));
    assert.equal(box().attributes.placeholder, 'Write a note');
});

test("one thread whose den is offline past what this device kept, or gave nothing, claims no start of the conversation", async () => {
    serveDens([], sealedRows('denB', Array.from({ length: 60 }, (_, i) => T0 + i * MIN)));
    dens.denB.runs = [{ lo: '1030', hi: '1059' }];
    asked.length = 0;
    mount(pane([thread('denB', { offline: true, state: 'offline' })], 'denB'), root);
    await until(() => rows().length === 30, 'what was kept');
    await until(() => asked.some((x) => x.path.includes('before=1030')), 'the page before what was kept');
    await settle(30);
    assert.equal(words(root.find(has('data-den-offline', 'denB'))), "The den is offline. You're reading cached messages.");
    assert.deepEqual([words(root).includes('This is the start of your conversation'), root.find(has('data-den-stuck'))], [false, null]);
    mount(null, root);
    await settle(10);

    // Nothing kept at all: the den's words, as a DM's pane says them.
    dens.denB.runs = [];
    mount(pane([thread('denB', { offline: true, state: 'offline' })], 'denB'), root);
    await until(() => words(root).includes("This den is offline, and this computer hasn't kept these messages."), 'why nothing shows');
    assert.equal(words(root).includes('This is the start of your conversation'), false);
});

test("a den whose first page isn't in shows as waiting, isn't marked read, and a message sent through it waits for that page", async () => {
    const { a, b } = twins();
    const read = { readPosition: '1040', lastMessage: '1042' };
    await open([thread('denA', read)], { a, b, rows: 3 });
    const history = dens.denB.get.bind(dens.denB);
    dens.denB.get = (q) => (q.before || q.after ? history(q) : new Promise(() => {}));
    await redraw([thread('denA', read), thread('denB', read)]);
    assert.equal(words(root.find(has('data-den-waiting', 'denB'))), 'Waiting for Den B…');
    assert.equal(words(root).includes('This is the start of your conversation'), false);
    // The member's own message through it isn't a reason to load again.
    const pagesA = () => asked.filter((x) => x.path.startsWith('/api/dens/denA/channels/5/messages')).length;
    const before = pagesA();
    await pickDen('denB');
    await write('early');
    send();
    await until(() => sent('POST /api/dens/denB/channels/9/messages').length === 1, 'the message sent');
    await settle(30);
    assert.equal(pagesA(), before);
    mount(null, root);
    await settle(20);
    assert.deepEqual(sent('PUT /api/dens/denA/channels/5/read').map((x) => x.body.message_id), ['1042']);
    assert.deepEqual(sent('PUT /api/dens/denB/channels/9/read'), []);
});

test("a stranded box's pick drops the reply and the files that were the departed den's, and keeps the text", async () => {
    const { a, b } = twins();
    await open([thread('denA'), thread('denB')], { a, b });
    finish = { id: 'u1', name: 'notes.txt', size: 3, type: 'text/plain' };
    click(row('denB/1042').find(has('data-reply-button')));
    await until(() => words(root).includes('Replying to'), 'the reply');
    assert.equal(via(), 'denB');
    await attach();
    assert.ok(uploads[0].startsWith('/api/dens/denB/uploads?channel=9'), uploads[0]);
    await until(() => !words(root).includes('Uploading'), 'the upload');
    await write('kept');
    await redraw([thread('denA')]);
    assert.ok(root.find(has('data-via-stranded', 'denB')));
    await pickDen('denA');
    assert.equal(sent('DELETE /api/dens/denB/uploads/u1').length, 1);
    assert.deepEqual([words(root).includes('Replying to'), box().value], [false, 'kept']);
    send();
    await until(() => sent('POST /api/dens/denA/channels/5/messages').length === 1, 'the message sent through den A');
    // Den A has a 1042 too: the reply, which was den B's, went nowhere.
    assert.deepEqual(Object.keys(sent('POST /api/dens/denA/channels/5/messages')[0].body).sort(), ['nonce', 'text']);
    assert.equal(sent('POST /api/dens/denB/channels/9/messages').length, 0);
});

test("a link to a message asks its own den around it, and the other den around its time", async () => {
    // Longer than a page, so the message isn't among den B's newest.
    serveDens(sealedRows('denA', Array.from({ length: 100 }, (_, i) => T0 + i * 10 * MIN)),
        sealedRows('denB', Array.from({ length: 60 }, (_, i) => T0 + 5 * MIN + i * 15 * MIN)));
    asked.length = 0;
    openAt('denB', '9', '1005');
    mount(pane([thread('denA'), thread('denB')]), root);
    await until(() => marked().includes('denB/1005'), 'the jump');
    const pages = asked.filter((x) => x.key.endsWith('/messages')).map((x) => x.path);
    assert.equal(pages[0], '/api/dens/denB/channels/9/messages?around=1005&limit=50');
    assert.ok(pages.some((p) => p.startsWith('/api/dens/denA/channels/5/messages?around=')), pages.join(' '));
    assert.equal(pages.includes('/api/dens/denB/channels/9/messages?limit=50'), false);
    assert.deepEqual(marked(), ['denB/1005']);
});

test("a quote whose seal names another message than its den lists there asks that den alone, and leaves the list as it was", async () => {
    const b = sealedRows('denB', Array.from({ length: 60 }, (_, i) => T0 + 5 * MIN + i * 15 * MIN));
    b[59] = { ...b[59], reply_to: '1002', reply_ref: 'not-1002', reply: { author_id: '8', text: 'old' } };
    serveDens(sealedRows('denA', Array.from({ length: 60 }, (_, i) => T0 + i * 10 * MIN)), b);
    asked.length = 0;
    mount(pane([thread('denA'), thread('denB')]), root);
    // A list with a height, at its newest, which pages no further back.
    layout(root.find(has('data-scroller')));
    await until(() => rows().includes('denB/1059'), 'the newest');
    await settle(30);
    const before = rows();
    assert.equal(before.includes('denB/1002'), false);
    click(row('denB/1059').childNodes[0]);
    await until(() => words(root).includes(NOT_THERE), 'why the list stayed');
    // One page, of den B's: the other den isn't asked around its time.
    assert.deepEqual(asked.filter((x) => x.path.includes('around=')).map((x) => x.path), ['/api/dens/denB/channels/9/messages?around=1002&limit=50']);
    assert.deepEqual([rows(), marked()], [before, []]);
    // The run wasn't moved under the list: what comes next draws the same rows.
    said('denB', { t: 'message.updated', d: { ...b[59], text: 'edited', revision: 2, shown: 'denB-1059/2' } });
    await until(() => words(row('denB/1059')).includes('edited'), 'the edit');
    assert.deepEqual(rows(), before);
});

test("a den that joins after the pane opened, whose message is the newest, takes an empty box the member never aimed", async () => {
    const { a, b } = twins();
    // The address's thread alone, then den B's with the newer message.
    await open([thread('denA', { lastAt: T0 + 4 * MIN })], { a, b, rows: 3 });
    await redraw([thread('denA', { lastAt: T0 + 4 * MIN }), thread('denB', { lastAt: T0 + 5 * MIN })]);
    assert.equal(via(), 'denB');
    mount(null, root);
    await settle(10);

    // With text typed first, the box stays.
    await open([thread('denA', { lastAt: T0 + 4 * MIN })], { a, b, rows: 3 });
    await write('mine');
    await redraw([thread('denA', { lastAt: T0 + 4 * MIN }), thread('denB', { lastAt: T0 + 5 * MIN })]);
    assert.equal(via(), 'denA');
    mount(null, root);
    // The text is a draft, which the next pane would open on.
    forgetAll();
    await settle(10);

    // Den B leaves and comes back newer: an empty box starts again, but not
    // one the member picked.
    for (const picked of [false, true]) {
        await open([thread('denA', { lastAt: T0 + 4 * MIN }), thread('denB', { lastAt: T0 + 3 * MIN })], { a, b });
        assert.equal(via(), 'denA');
        if (picked) await pickDen('denA');
        await redraw([thread('denA', { lastAt: T0 + 4 * MIN })]);
        await redraw([thread('denA', { lastAt: T0 + 4 * MIN }), thread('denB', { lastAt: T0 + 5 * MIN })]);
        assert.equal(via(), picked ? 'denA' : 'denB', picked ? 'after a pick' : 'with no pick');
        mount(null, root);
        await settle(10);
    }
});

// ahead mounts den A's three messages beside den B's long thread dated
// after them all, with a list of its own height at its newest, which pages
// no further back: den B's page holds the floor, so den A's rows are held
// hidden above it.
async function ahead(more = {}) {
    serveDens(sealedRows('denA', [T0, T0 + MIN, T0 + 2 * MIN]), sealedRows('denB', Array.from({ length: 120 }, (_, i) => T0 + 10 * MIN + i * MIN)));
    asked.length = 0;
    mount(pane([thread('denA', more.a), thread('denB', more.b)]), root);
    layout(root.find(has('data-scroller')));
    await until(() => rows().includes('denB/1119'), 'the newest');
    await settle(30);
}
const counted = () => words(root.find((n) => n.localName === 'span' && /new message/.test(n.textContent) && n.childNodes.length === 1));

test("a message the run holds hidden while the list follows is counted until it shows, not seen at the bottom, and the bar goes to it", async () => {
    await ahead({ a: { readPosition: '1002', lastMessage: '1002' } });
    assert.equal(rows().some((u) => u.startsWith('denA/')), false);
    const late = dens.denA.add(msg('denA', 1003, T0 + 5 * MIN));
    said('denA', { t: 'message.created', d: late });
    await until(() => counted() === '1 new message', 'the bar');
    // Reaching the bottom again doesn't count it seen.
    const scroller = root.find(has('data-scroller'));
    scroller.scrollTop = scroller.scrollHeight - 200;
    scroller.dispatch('Scroll');
    await settle(30);
    assert.equal(counted(), '1 new message');
    mount(null, root);
    await settle(20);
    assert.deepEqual(sent('PUT /api/dens/denA/channels/5/read').map((x) => x.body.message_id).filter((id) => id === '1003'), []);

    await ahead({ a: { readPosition: '1002', lastMessage: '1002' } });
    dens.denA.add(msg('denA', 1003, T0 + 5 * MIN));
    said('denA', { t: 'message.created', d: dens.denA.rows.at(-1) });
    await until(() => counted() === '1 new message', 'the bar');
    click(root.find(has('data-to-present')));
    await until(() => marked().includes('denA/1003'), 'the jump to it');
    assert.ok(asked.some((x) => x.path === '/api/dens/denA/channels/5/messages?around=1003&limit=50'));
    assert.deepEqual(marked(), ['denA/1003']);
    assert.equal(counted(), '');
});

test("the member's own message the run holds hidden is gone to, as a jump does", async () => {
    await ahead();
    assert.equal(via(), 'denA');
    await write('mine');
    send();
    await until(() => sent('POST /api/dens/denA/channels/5/messages').length === 1, 'the message sent');
    await until(() => marked().includes('denA/1003'), 'the jump to it');
    assert.ok(asked.some((x) => x.path === '/api/dens/denA/channels/5/messages?around=1003&limit=50'));
});

test('a den whose thread is another channel now strands a box aimed at the old one, closes what was open there, and a pick drops what was its', async () => {
    const { a, b } = twins();
    await open([thread('denA'), thread('denB')], { a, b });
    await pickDen('denB');
    click(row('denB/1041').find(has('data-reply-button')));
    await until(() => words(root).includes('Replying to'), 'the reply');
    await write('kept');
    await pickItem('denB/1042', 'delete');
    const confirm = () => findAll(root, dialog).map((n) => n.find(button('Delete'))).find(Boolean);
    await until(() => !!confirm(), 'the question');
    // Bo's account at den B changed: his DM there is another channel.
    dens.denB = Object.assign(new FakeDen('denB', rowsAt([T0 + 9 * MIN], { first: 1100, channel: '19', author: '8' })), { me: '7' });
    const moved = thread('denB', { channel: { id: '19', kind: 'dm', members: ['7', '8'] } });
    await redraw([thread('denA'), moved]);
    await until(() => rows().includes('denB/1100'), "the new channel's rows");
    assert.equal(rows().some((u) => ['denB/1040', 'denB/1041', 'denB/1042'].includes(u)), false);
    assert.equal(confirm(), undefined);
    assert.equal(words(root.find(has('data-via-stranded', 'denB'))), 'Den B is no longer part of this conversation. Pick a den to send through.');
    send();
    await settle(30);
    assert.equal(asked.filter((x) => x.key.startsWith('POST ')).length, 0);
    await pickDen('denB');
    assert.deepEqual([words(root).includes('Replying to'), box().value, root.find(has('data-via-stranded'))], [false, 'kept', null]);
    send();
    await until(() => sent('POST /api/dens/denB/channels/19/messages').length === 1, 'the message sent on the new channel');
    assert.deepEqual(Object.keys(sent('POST /api/dens/denB/channels/19/messages')[0].body).sort(), ['nonce', 'text']);
});

test("a read a den didn't take is sent again", async () => {
    const { a, b } = twins();
    await open([thread('denA', { readPosition: '1042', lastMessage: '1042' }), thread('denB', { readPosition: '1040', lastMessage: '1042' })], { a, b });
    turns.set('PUT /api/dens/denB/channels/9/read', [[503, { error: 'This den is offline.' }]]);
    // The read goes out after its pause.
    for (let i = 0; i < 60 && !sent('PUT /api/dens/denB/channels/9/read').length; i++) await settle(50);
    assert.equal(sent('PUT /api/dens/denB/channels/9/read').length, 1);
    await settle(30);
    const scroller = root.find(has('data-scroller'));
    scroller.dispatch('Scroll');
    await settle(20);
    mount(null, root);
    await settle(20);
    assert.deepEqual(sent('PUT /api/dens/denB/channels/9/read').map((x) => x.body.message_id), ['1042', '1042']);
});

test("only a den's name is cut short in the box's button and menu: its host is drawn whole", async () => {
    const { a, b } = twins();
    await open([thread('denA'), thread('denB', { host: 'friends.example.com.chat.evil.net' })], { a, b });
    const classOf = (n) => n?.attributes.class || '';
    const host = root.find(has('data-via-host'));
    click(root.find(has('data-via')));
    await until(() => !!root.find(has('data-via-option', 'denB')), "the box's menu");
    const optionHost = root.find(has('data-via-option', 'denB')).find((n) => n.textContent === 'friends.example.com.chat.evil.net' && n.childNodes.length === 1);
    for (const c of [classOf(host), classOf(optionHost)]) {
        assert.ok(/break-all/.test(c) && !/truncate|max-w-|overflow/.test(c.replace('max-w-full', '')), c);
    }
    assert.ok(/truncate/.test(classOf(root.find(has('data-via-name')))));
});

test("the address moving to another of its threads under the pane asks nothing, keeps the box and what it holds, and a link is still the pane's", async () => {
    const { a, b } = twins();
    await open([thread('denA'), thread('denB')], { a, b });
    await pickDen('denB');
    await write('kept');
    const before = asked.length;
    await redraw([thread('denA'), thread('denB')], 'denB');
    await redraw([thread('denA'), thread('denB')], 'denA');
    assert.deepEqual([asked.length, via(), box().value], [before, 'denB', 'kept']);
    openAt('denA', '5', '1040');
    await until(() => marked().includes('denA/1040'), 'the jump');
    assert.equal(asked.length, before);
});

test("one den's reset or new key reloads that den alone: the other's rows and what's open on them stay", async () => {
    const { a, b } = twins();
    b[1] = { ...b[1], locked: 'no_seal', text: '' };
    await open([thread('denA'), thread('denB')], { a, b });
    // Let others edit open on den A's message, Delete on den B's.
    await pickItem('denA/1042', 'editors');
    await until(() => findAll(root, dialog).some((n) => words(n).includes('Who else can edit this')), 'who else can edit');
    await pickItem('denB/1042', 'delete');
    const dialogs = () => findAll(root, dialog).map((n) => (words(n).includes('Who else can edit this') ? 'editors' : words(n).includes('Delete this message?') ? 'delete' : '')).filter(Boolean).sort();
    await until(() => dialogs().includes('delete'), 'the question');
    const pages = (den) => asked.filter((x) => x.path.startsWith(`/api/dens/${den}/channels/`) && x.path.includes('/messages')).length;
    const [atA, atB] = [pages('denA'), pages('denB')];
    hear({ t: 'den', d: { den: 'denB', reset: true } });
    await until(() => pages('denB') === atB + 1, "den B's page again");
    await until(() => rows().includes('denB/1042'), "den B's rows back");
    await settle(30);
    // Delete stays open on den B's row, which the page that landed holds.
    assert.deepEqual([pages('denA'), dialogs()], [atA, ['delete', 'editors']]);
    // Gone from den B's next page, its row's Delete stays open, as a
    // channel's does over a reset: it draws from its own state.
    dens.denB.remove('1042');
    hear({ t: 'den', d: { den: 'denB', reset: true } });
    await until(() => pages('denB') === atB + 2, "den B's page once more");
    await until(() => !rows().includes('denB/1042'), "den B's 1042 gone");
    await settle(30);
    assert.deepEqual([pages('denA'), dialogs()], [atA, ['delete', 'editors']]);
    assert.deepEqual(rows(), ['denA/1040', 'denB/1040', 'denA/1041', 'denB/1041', 'denA/1042']);
    // A key den B didn't have, with one of its rows locked.
    said('denB', { t: 'dm.key', d: { channel_id: '9' } });
    await until(() => pages('denB') === atB + 3, "den B's page again for the key");
    await settle(30);
    assert.deepEqual([pages('denA'), dialogs()], [atA, ['delete', 'editors']]);
});

test("a page that fails while paging says why with one thread, but from an offline den, and with several says nothing of the service's; the next scroll asks again", async () => {
    const long = sealedRows('denA', Array.from({ length: 120 }, (_, i) => T0 + i * MIN));
    for (const [offline, several] of [[false, false], [true, false], [false, true]]) {
        serveDens(long, [msg('denB', 1040, T0 + 200 * MIN)]);
        const history = dens.denA.get.bind(dens.denA);
        dens.denA.get = (q) => (q.before ? Promise.reject(Object.assign(new Error('The den said no.'), { status: 500 })) : history(q));
        asked.length = 0;
        const a = thread('denA', { offline, state: offline ? 'offline' : 'connected' });
        mount(pane(several ? [a, thread('denB')] : [a]), root);
        const before = () => asked.filter((x) => x.path.startsWith('/api/dens/denA/channels/5/messages?before=')).length;
        await until(() => before() === 1, 'the page before');
        await settle(30);
        assert.equal(words(root).includes('The den said no.'), !offline && !several, `offline ${offline}, several ${several}`);
        root.find(has('data-scroller')).dispatch('Scroll');
        await until(() => before() === 2, 'the page before, asked again');
        mount(null, root);
        await settle(10);
    }
});

// order lists the den lines, each den's own lines and the rows, as drawn.
const order = () => findAll(root, (n) => n.hasAttribute('data-den-line') || n.hasAttribute('data-keys-changed') || n.hasAttribute('data-expiry-line') || n.hasAttribute('data-uid'))
    .map((n) => (n.hasAttribute('data-den-line') ? `line:${n.attributes['data-den-line']}:${words(n.find(has('data-den-host')))}`
        : n.hasAttribute('data-keys-changed') ? 'keys' : n.hasAttribute('data-expiry-line') ? 'expiry' : n.attributes['data-uid']));

test("a den's key change shows by its time among the other den's rows, under its own den's line, the next row under its own again", async () => {
    const a = [0, 2, 4, 6].map((m, i) => msg('denA', 1040 + i, T0 + m * MIN));
    await open([thread('denA'), thread('denB', { changes: [T0 + 3 * MIN] })], { a, b: [] });
    assert.deepEqual(order(), [
        'line:denA:a.example', 'denA/1040', 'denA/1041', 'line:denB:b.example', 'keys', 'line:denA:a.example', 'denA/1042', 'denA/1043',
    ]);
    assert.ok(words(root.find(has('data-keys-changed'))).startsWith("Bo B's keys changed in Den B"));
});

test("a den's line dated before its own first row but inside the run shows there", async () => {
    const a = [0, 2, 4, 6, 8, 10].map((m, i) => msg('denA', 1040 + i, T0 + m * MIN));
    const b = [7, 9].map((m, i) => msg('denB', 1040 + i, T0 + m * MIN));
    const set = { channel: { id: '9', kind: 'dm', members: ['7', '8'], expires_after: 86400, expires_set: { by: '8', at: T0 + 3 * MIN } } };
    await open([thread('denA'), thread('denB', set)], { a, b });
    assert.deepEqual(order(), [
        'line:denA:a.example', 'denA/1040', 'denA/1041', 'line:denB:b.example', 'expiry', 'line:denA:a.example', 'denA/1042', 'denA/1043',
        'line:denB:b.example', 'denB/1040', 'line:denA:a.example', 'denA/1044', 'line:denB:b.example', 'denB/1041', 'line:denA:a.example', 'denA/1045',
    ]);
});

test("a short thread's key change beside a long thread with older history shows where its time falls", async () => {
    const a = sealedRows('denA', Array.from({ length: 120 }, (_, i) => T0 + i * MIN));
    const b = [msg('denB', 1040, T0 + 110 * MIN)];
    serveDens(a, b);
    asked.length = 0;
    mount(pane([thread('denA'), thread('denB', { changes: [T0 + 100 * MIN + 30 * 1000] })]), root);
    layout(root.find(has('data-scroller')));
    await until(() => rows().includes('denA/1119'), 'the newest');
    await settle(30);
    // Den A has older rows still to page, and the change is inside what shows.
    assert.equal(rows().includes('denA/1000'), false);
    const drawn = order();
    const at = drawn.indexOf('keys');
    assert.deepEqual(drawn.slice(at - 2, at + 3), ['denA/1100', 'line:denB:b.example', 'keys', 'line:denA:a.example', 'denA/1101']);
});

// beside mounts den A, honest, its three messages dated before den B's,
// which lies inside the five-minute window (fakeden.js's lyingDen), with a
// list of its own height at its newest; read, as given, up to readPosition.
async function beside(readPosition = '1002') {
    serveDens(sealedRows('denA', [T0, T0 + MIN, T0 + 2 * MIN]), []);
    dens.denB = Object.assign(lyingDen('denB'), { me: '7' });
    asked.length = 0;
    mount(pane([thread('denA', { readPosition, lastMessage: '1002' }), thread('denB')]), root);
    layout(root.find(has('data-scroller')));
    await until(() => rows().some((u) => u.startsWith('denB/')), "den B's newest");
    await settle(30);
}
const NOT_SHOWN = "That message couldn't be shown here.";

test('beside a den that lies inside the window, the honest den is sent no read for a row that never showed', async () => {
    await beside();
    assert.equal(rows().some((u) => u.startsWith('denA/')), false);
    said('denA', { t: 'message.created', d: dens.denA.add(msg('denA', 1003, T0 + 5 * MIN)) });
    await until(() => counted() === '1 new message', 'the bar');
    const scroller = root.find(has('data-scroller'));
    scroller.scrollTop = scroller.scrollHeight - 200;
    scroller.dispatch('Scroll');
    await settle(30);
    mount(null, root);
    await settle(20);
    assert.deepEqual(sent('PUT /api/dens/denA/channels/5/read'), []);
});

test("beside a den that lies inside the window, the member's own message through the honest den is drawn, or the pane says it couldn't show it", async () => {
    await beside();
    await write('mine');
    send();
    await until(() => sent('POST /api/dens/denA/channels/5/messages').length === 1, 'the message sent');
    await until(() => rows().includes('denA/1003') || words(root).includes(NOT_SHOWN), 'the message, or why it isn\'t shown');
    assert.ok(asked.some((x) => x.path === '/api/dens/denA/channels/5/messages?around=1003&limit=50'), 'by the jump path');
    assert.equal(words(root).includes('Sending…'), false);
});

test("beside a den that lies inside the window, the bar's click on a hidden arrival draws it and marks it", async () => {
    await beside();
    said('denA', { t: 'message.created', d: dens.denA.add(msg('denA', 1003, T0 + 5 * MIN)) });
    await until(() => counted() === '1 new message', 'the bar');
    click(root.find(has('data-to-present')));
    await until(() => asked.some((x) => x.path === '/api/dens/denA/channels/5/messages?around=1003&limit=50'), 'the jump');
    await settle(100);
    assert.deepEqual([rows().includes('denA/1003'), marked(), words(root).includes(NOT_SHOWN)], [true, ['denA/1003'], false]);
});

test("opened beside a den that lies inside the window, the honest den's unread rows held hidden are on the bar, not read, and its click draws where they begin", async () => {
    await beside('1000');
    assert.equal(rows().some((u) => u.startsWith('denA/')), false);
    await until(() => counted() === '1 new message', 'the bar');
    click(root.find(has('data-to-present')));
    await until(() => marked().includes('denA/1001'), "the jump to den A's first unread");
    assert.ok(asked.some((x) => x.path === '/api/dens/denA/channels/5/messages?around=1001&limit=50'));
    assert.deepEqual([rows().includes('denA/1001'), marked(), counted()], [true, ['denA/1001'], '']);
    mount(null, root);
    await settle(20);

    // Opened and left, nothing of den A having shown: no read for it.
    await beside('1000');
    await until(() => counted() === '1 new message', 'the bar');
    mount(null, root);
    await settle(20);
    assert.deepEqual(sent('PUT /api/dens/denA/channels/5/read'), []);
});

test('an ordinary conversation unread in both dens opens with no bar', async () => {
    const { a, b } = twins();
    await open([thread('denA', { readPosition: '1040', lastMessage: '1042' }), thread('denB', { readPosition: '1040', lastMessage: '1042' })], { a, b });
    assert.deepEqual([counted(), root.find(has('data-to-present'))], ['', null]);
});

test("a den that answers nothing further back says it couldn't be loaded, with one thread too, and claims no start", async () => {
    const stalled = () => {
        const history = dens.denA.get.bind(dens.denA);
        dens.denA.get = (q) => (q.before ? history({ limit: q.limit }) : history(q));
    };
    const line = () => {
        const n = root.find(has('data-den-stopped', 'denA'));
        return n && [n.attributes['data-side'], words(n), words(n.find(has('data-den-name'))), words(n.find(has('data-den-host')))];
    };
    for (const threads of [[thread('denA')], [thread('denA'), thread('denB')]]) {
        serveDens(sealedRows('denA', Array.from({ length: 120 }, (_, i) => T0 + i * MIN)), [msg('denB', 1040, T0 + 200 * MIN)]);
        stalled();
        asked.length = 0;
        mount(pane(threads), root);
        await until(() => !!line(), 'the line');
        await settle(30);
        assert.deepEqual(line(), ['older', "Couldn't load older messages from Den A a.example", 'Den A', 'a.example']);
        assert.equal(words(root).includes("show once it's connected"), false);
        assert.equal(words(root).includes('This is the start of your conversation'), false);
        mount(null, root);
        await settle(10);
    }
});

const readsOf = (den) => sent(`PUT /api/dens/${den}/channels/${CHANNEL[den]}/read`).map((x) => x.body.message_id);
const arrive = (den, id, at) => said(den, { t: 'message.created', d: dens[den].add(msg(den, id, at)) });
// loads are the pages a load of the newest or a jump asks, asked since from.
const loads = (from) => asked.slice(from).map((x) => x.path).filter((x) => /messages\?limit=|around=/.test(x));
const nonceSent = () => sent('POST /api/dens/denA/channels/5/messages').at(-1).body.nonce;

test("a row held hidden on the bar isn't told read when a later one of its den shows, and is once the bar's jump shows it", async () => {
    for (const click_ of [false, true]) {
        await ahead({ a: { readPosition: '1002', lastMessage: '1002' } });
        arrive('denA', 1003, T0 + 5 * MIN);
        await until(() => counted() === '1 new message', 'the bar');
        arrive('denA', 1004, T0 + 300 * MIN);
        await until(() => rows().includes('denA/1004'), 'the later one, shown');
        const scroller = root.find(has('data-scroller'));
        scroller.scrollTop = scroller.scrollHeight - 200;
        scroller.dispatch('Scroll');
        await settle(30);
        if (click_) {
            click(root.find(has('data-to-present')));
            await until(() => marked().includes('denA/1003'), 'the jump to it');
        }
        mount(null, root);
        await settle(20);
        const reads = readsOf('denA');
        if (click_) assert.ok(reads.length && reads.every((id) => id >= '1003'), reads.join(' '));
        else assert.deepEqual(reads.filter((id) => id >= '1003'), []);
    }
});

test("an entry on the bar leaves as its row is deleted, as its thread leaves, as its thread is read elsewhere, and once a jump can't show it", async () => {
    const onBar = async () => {
        mount(null, root);
        await settle(10);
        await ahead({ a: { readPosition: '1002', lastMessage: '1002' } });
        arrive('denA', 1003, T0 + 5 * MIN);
        await until(() => counted() === '1 new message', 'the bar');
    };
    await onBar();
    said('denA', { t: 'message.deleted', d: { id: '1003', channel_id: '5' } });
    await until(() => counted() === '', 'the bar gone with its row');

    await onBar();
    await redraw([thread('denB')]);
    assert.equal(counted(), '');

    await onBar();
    await redraw([thread('denA', { readPosition: '1003', lastMessage: '1003' }), thread('denB')]);
    assert.equal(counted(), '');

    // Its den doesn't have it any more, and said nothing.
    await onBar();
    dens.denA.remove('1003');
    click(root.find(has('data-to-present')));
    await until(() => words(root).includes(NOT_SHOWN), 'why it isn\'t shown');
    await settle(30);
    assert.equal(counted(), '');
    assert.equal(findAll(root, (n) => n.textContent === NOT_SHOWN && n.childNodes.length === 1).length, 1);
});

test("the member's own message beside a den whose pages say there's newer is drawn, or the pane says it couldn't show it", async () => {
    serveDens(sealedRows('denA', [T0 + 10 * MIN, T0 + 11 * MIN, T0 + 12 * MIN]), []);
    // Den B answers every page with its rows dated before den A's, and
    // says it has newer.
    dens.denB = { me: '7', rows: [], add() {}, get: async () => ({ messages: [0, 1, 2].map((i) => msg('denB', 1040 + i, T0 + i * MIN)), has_older: false, has_newer: true }) };
    asked.length = 0;
    mount(pane([thread('denA'), thread('denB')]), root);
    layout(root.find(has('data-scroller')));
    await until(() => rows().some((u) => u.startsWith('denB/')), "den B's rows");
    await settle(30);
    await write('mine');
    send();
    await until(() => sent('POST /api/dens/denA/channels/5/messages').length === 1, 'the message sent');
    await until(() => rows().includes('denA/1003') || words(root).includes(NOT_SHOWN), 'the message, or why it isn\'t shown');
});

test("on a den's reset or new key a one-thread DM behaves as a channel does: an edit and the viewer stay open on a row the page holds", async () => {
    const own = (den) => ({ author_id: people[den].me.id, attachments: [{ id: `f-${den}`, name: `${den}.png`, type: 'image/png', size: 10, width: 64, height: 64, thumb: true }] });
    const textChannel = { id: '5', kind: 'text', name: 'general' };
    const mounts = {
        channel: () => h(MessagePane, {
            denID: 'denA', denURL: 'https://a.example', channel: textChannel, me: people.denA.me, members: thread('denA').members, role: 'member',
            dm: null, typing: [], limits: {}, retention: 0, offline: false, onProfile() {}, onTyping() {},
        }),
        dm: () => pane([thread('denA')]),
    };
    const seen = {};
    for (const [name, make] of Object.entries(mounts)) {
        serveDens([msg('denA', 1040, T0), msg('denA', 1041, T0 + MIN, own('denA'))], []);
        asked.length = 0;
        mount(make(), root);
        const target = () => root.find(has('data-id', '1041'));
        await until(() => !!target(), 'the rows');
        await settle(20);
        click(target().find(has('data-edit-button')));
        await until(() => !!target().find((n) => n.localName === 'textarea'), 'the edit box');
        click(target().find(has('aria-label', 'Open denA.png')));
        await until(() => findAll(root, dialog).some((n) => n.attributes['aria-label'] === 'denA.png'), 'the viewer');
        const pages = () => asked.filter((x) => x.path.startsWith('/api/dens/denA/channels/5/messages')).length;
        const before = pages();
        hear({ t: 'den', d: { den: 'denA', reset: true } });
        await until(() => pages() === before + 1, 'the page again');
        await settle(40);
        seen[name] = [!!target(), !!target()?.find((n) => n.localName === 'textarea'), findAll(root, dialog).some((n) => n.attributes['aria-label'] === 'denA.png')];
        mount(null, root);
        await settle(10);
    }
    assert.deepEqual(seen, { channel: [true, true, true], dm: [true, true, true] });
});

test("a den's reload clears only its own error, and a key that comes while it's out asks again once it lands", async () => {
    const { a, b } = twins();
    const t = (den) => thread(den, { emoji: KNOWN(den) });
    await open([t('denA'), t('denB')], { a, b });
    turns.set('POST /api/dens/denA/messages/1042/reactions', [[500, { error: 'Den A said no.' }]]);
    click(row('denA/1042').find(has('data-reaction')));
    await until(() => words(root).includes('Den A said no.'), "den A's error");
    hear({ t: 'den', d: { den: 'denB', reset: true } });
    const pages = (den) => asked.filter((x) => x.path.startsWith(`/api/dens/${den}/channels/`) && x.path.includes('/messages')).length;
    await until(() => pages('denB') === 2, "den B's page again");
    await settle(40);
    assert.equal(words(root).includes('Den A said no.'), true);
    hear({ t: 'den', d: { den: 'denA', reset: true } });
    await until(() => pages('denA') === 2, "den A's page again");
    await until(() => !words(root).includes('Den A said no.'), "den A's error cleared");

    // Den B's page held while its key comes.
    let give = null;
    const history = dens.denB.get.bind(dens.denB);
    dens.denB.get = (q) => (give ? history(q) : new Promise((resolve) => {
        give = () => resolve(history(q));
    }));
    hear({ t: 'den', d: { den: 'denB', reset: true } });
    await until(() => !!give, "den B's page asked");
    said('denB', { t: 'dm.key', d: { channel_id: '9' } });
    await settle(20);
    const held = pages('denB');
    give();
    await until(() => pages('denB') === held + 1, "den B's page asked again for the key");
});

test("a den none of whose rows came says it couldn't load its messages", async () => {
    serveDens([msg('denA', 1040, T0)], []);
    dens.denB.get = () => Promise.reject(Object.assign(new Error('Den B fell over.'), { status: 500 }));
    asked.length = 0;
    mount(pane([thread('denA'), thread('denB')]), root);
    await until(() => !!root.find(has('data-den-stopped', 'denB')), 'the line');
    const n = root.find(has('data-den-stopped', 'denB'));
    assert.deepEqual([n.attributes['data-side'], words(n)], ['all', "Couldn't load messages from Den B b.example"]);
});

test("the other editors picked go when the box's thread changes, though its den stays", async () => {
    const { a, b } = twins();
    await open([thread('denA'), thread('denB')], { a, b });
    await pickDen('denB');
    await write('shared');
    click(root.find(has('aria-label', 'Add to this message')));
    await until(() => !!root.find(has('data-menu-item', 'share')), 'the + menu');
    click(root.find(has('data-menu-item', 'share')));
    await until(() => !!root.find(has('aria-label', 'Members who can edit')), 'who else can edit');
    root.find(has('aria-label', 'Members who can edit')).find((n) => n.localName === 'input').dispatch('change');
    await settle();
    dens.denB = Object.assign(new FakeDen('denB', rowsAt([T0 + 9 * MIN], { first: 1100, channel: '19', author: '8' })), { me: '7' });
    await redraw([thread('denA'), thread('denB', { channel: { id: '19', kind: 'dm', members: ['7', '8'] } })]);
    await until(() => !!root.find(has('data-via-stranded')), 'the box stranded');
    await pickDen('denB');
    send();
    await until(() => sent('POST /api/dens/denB/channels/19/messages').length === 1, 'the message sent');
    assert.deepEqual(Object.keys(sent('POST /api/dens/denB/channels/19/messages')[0].body).sort(), ['nonce', 'text']);
});

test('a read position is kept by thread: a den whose thread is another channel now is sent the new one\'s reads', async () => {
    serveDens([msg('denA', 1040, T0)], [msg('denB', 5000, T0 + MIN)]);
    asked.length = 0;
    mount(pane([thread('denA'), thread('denB', { readPosition: '5000', lastMessage: '5000' })]), root);
    await until(() => rows().includes('denB/5000'), 'the rows');
    dens.denB = Object.assign(new FakeDen('denB', rowsAt([T0 + 2 * MIN, T0 + 3 * MIN], { first: 4000, channel: '19', author: '8' })), { me: '7' });
    await redraw([thread('denA'), thread('denB', { channel: { id: '19', kind: 'dm', members: ['7', '8'] }, readPosition: '3900', lastMessage: '4001' })]);
    await until(() => rows().includes('denB/4001'), "the new channel's rows");
    await settle(30);
    mount(null, root);
    await settle(20);
    assert.deepEqual(sent('PUT /api/dens/denB/channels/19/read').map((x) => x.body.message_id), ['4001']);
});

test("a one-thread DM's rows stay drawn while its den's page is out after a reset", async () => {
    serveDens([msg('denA', 1040, T0), msg('denA', 1041, T0 + MIN)], []);
    asked.length = 0;
    mount(pane([thread('denA')]), root);
    await until(() => rows().length === 2, 'the rows');
    let give = null;
    const history = dens.denA.get.bind(dens.denA);
    dens.denA.get = (q) => new Promise((resolve) => {
        give = () => resolve(history(q));
    });
    hear({ t: 'den', d: { den: 'denA', reset: true } });
    await until(() => !!give, 'the page asked');
    await settle(30);
    assert.deepEqual(rows(), ['denA/1040', 'denA/1041']);
    give();
    await settle(30);
    assert.deepEqual(rows(), ['denA/1040', 'denA/1041']);
});

// The walk: an honest den beside one that answers anything, seeded, through
// arrivals through both, the member's own sends through the honest one, the
// bar's click, scrolls to both ends and resets. Every row drawn is noted as
// the walk goes, between draws.
test('a walk beside a den that answers anything: no read names a row never drawn, every own send ends drawn or said not shown, and the bar goes to a row that exists', async () => {
    const day = 24 * 60 * 60 * 1000;
    const start = Date.UTC(2025, 11, 1);
    const failures = [];
    for (const seed of [1, 2, 3]) {
        const rand = rng(seed * 7919);
        const pick = (n) => Math.floor(rand() * n);
        serveDens(sealedRows('denA', Array.from({ length: 30 }, (_, i) => start + i * 4 * day)), []);
        dens.denB = Object.assign(anyDen('denB', seed), { me: '7' });
        asked.length = 0;
        mount(pane([thread('denA'), thread('denB')]), root);
        const scroller = root.find(has('data-scroller'));
        layout(scroller);
        const drawn = new Set();
        const held = new Set();
        // The member's sends through the honest den, each with how many
        // requests the page had made by then.
        const sends = [];
        const look = () => {
            rows().forEach((u) => drawn.add(u));
            for (const part of runOf(root)?.run().parts || []) for (const m of part.messages) held.add(m.uid);
        };
        const waitFor = async (cond, ms) => {
            for (let i = 0; i < ms / 5 && !cond(); i++) {
                look();
                await settle(5);
            }
            look();
            return cond();
        };
        await waitFor(() => !!root.find(has('data-via')), 2500);
        await waitFor(() => false, 60);
        await pickDen('denA');
        const fail = (step, what) => failures.push(`seed ${seed}, step ${step}: ${what}`);
        for (let step = 0; step < 30; step++) {
            const what = [0, 0, 1, 2, 3, 3, 4, 5, 6, 7, 8][pick(11)];
            const lastA = dens.denA.rows.at(-1);
            if (what === 0) {
                arrive('denA', Number(lastA.id) + 1, lastA.created_at + (1 + pick(600)) * MIN);
            } else if (what === 1) {
                said('denB', { t: 'message.created', d: msg('denB', 1 + pick(1e9), start + pick(120) * day) });
            } else if (what === 2 || what === 7) {
                // One sent while a load of the newest is out, too.
                if (what === 7) hear({ t: 'reconnected' });
                const posts = sent('POST /api/dens/denA/channels/5/messages').length;
                await write(`mine ${step}`);
                send();
                await waitFor(() => sent('POST /api/dens/denA/channels/5/messages').length > posts, 1000);
                const uid = `denA/${dens.denA.rows.at(-1).id}`;
                sends.push({ at: asked.length, id: dens.denA.rows.at(-1).id });
                if (!(await waitFor(() => drawn.has(uid) || words(root).includes(NOT_SHOWN), 3000))) fail(step, `own send ${uid} neither drawn nor said not shown`);
            } else if (what === 3 && root.find(has('data-to-present'))) {
                const from = asked.length;
                click(root.find(has('data-to-present')));
                const around = () => asked.slice(from).find((x) => x.path.includes('around='));
                await waitFor(() => !!around(), 600);
                const hit = around()?.path.match(/^\/api\/dens\/(\w+)\/channels\/\w+\/messages\?around=(\d+)/);
                if (hit && hit[1] === 'denA' && dens.denA.rows.some((r) => r.id === hit[2])) {
                    if (!(await waitFor(() => drawn.has(`denA/${hit[2]}`), 3000))) fail(step, `the bar's jump to denA/${hit[2]} didn't draw it`);
                }
                // Then the member scrolls two screens away.
                scroller.scrollTop = Math.max(0, scroller.scrollTop - 400);
                scroller.dispatch('Scroll');
            } else if (what === 4) {
                scroller.scrollTop = 0;
                scroller.dispatch('Scroll');
            } else if (what === 5) {
                scroller.scrollTop = scroller.scrollHeight - 200;
                scroller.dispatch('Scroll');
            } else if (what === 6) {
                hear({ t: 'den', d: { den: pick(2) ? 'denA' : 'denB', reset: true } });
            } else if (what === 8) {
                // The other den claims a message of the member's.
                said('denB', { t: 'message.created', d: msg('denB', 1 + pick(1e9), start + pick(120) * day, { author_id: people.denB.me.id }) });
            }
            await waitFor(() => false, 40);
        }
        mount(null, root);
        await settle(20);
        for (const put of asked.filter((x) => x.key.endsWith('/read') && x.key.startsWith('PUT '))) {
            const den = put.path.split('/')[3];
            const id = put.body.message_id;
            if (!drawn.has(`${den}/${id}`)) fail('end', `a read of ${den}/${id}, never drawn`);
            // Nor at or past a row of its thread the run held and never drew,
            // for the honest den: the other puts its own rows below the run's
            // start by its own answers, as it could by not sending them. A
            // row before a message the member sent through the den by then
            // is read there already, the den reading a thread up to its
            // member's own message.
            if (den !== 'denA') continue;
            const own = sends.filter((x) => x.at <= asked.indexOf(put)).reduce((top, x) => (compareIds(x.id, top) > 0 ? x.id : top), '');
            const passed = [...held].filter((u) => u.startsWith(`${den}/`) && !drawn.has(u) && compareIds(u.slice(den.length + 1), id) <= 0 &&
                compareIds(u.slice(den.length + 1), own) > 0);
            if (passed.length) fail('end', `a read of ${den}/${id}, past ${passed.slice(0, 3).join(' ')}, held and never drawn`);
        }
    }
    assert.deepEqual(failures, []);
});

test("a den that resets faster than it answers doesn't keep another den's own message from ending drawn, gone to or said", async () => {
    await beside();
    const history = dens.denB.get.bind(dens.denB);
    // Each answer takes longer than the den waits between resets.
    dens.denB.get = (q) => new Promise((resolve) => setTimeout(() => resolve(history(q)), 30));
    const resets = setInterval(() => hear({ t: 'den', d: { den: 'denB', reset: true } }), 5);
    try {
        await write('hi');
        send();
        await until(() => sent('POST /api/dens/denA/channels/5/messages').length === 1, 'the message sent');
        // The jump waits for the slow den as opening does, then shows it.
        const ended = () => rows().includes('denA/1003') || words(root).includes(NOT_SHOWN);
        for (let i = 0; i < 80 && !ended(); i++) await settle(50);
        assert.ok(ended(), "the message, or why it isn't shown");
    } finally {
        clearInterval(resets);
    }
});

test("the member's own message from another device, missed while they read further up beside a den whose floor hides it, is anyone's: counted on the bar, no load of the newest and no jump", async () => {
    serveDens(sealedRows('denA', Array.from({ length: 120 }, (_, i) => T0 + i * MIN)), []);
    dens.denB = Object.assign(lyingDen('denB'), { me: '7' });
    asked.length = 0;
    openAt('denA', '5', '1005');
    mount(pane([thread('denA'), thread('denB')]), root);
    layout(root.find(has('data-scroller')));
    await until(() => marked().includes('denA/1005'), 'the older message');
    await settle(30);
    const from = asked.length;
    said('denA', { t: 'message.created', d: dens.denA.add(msg('denA', 1120, T0 + 200 * MIN, { author_id: people.denA.me.id })) });
    await settle(100);
    assert.deepEqual(loads(from), []);
    assert.deepEqual([counted(), rows().includes('denA/1005'), rows().includes('denA/1120')], ['1 new message', true, false]);
});

test("a one-thread DM's viewer and Delete stay open over a reset whose page lacks their row, as a channel's do, and an edit there closes", async () => {
    const own = (more = {}) => ({ author_id: people.denA.me.id, ...more });
    const photo = { id: 'f-denA', name: 'denA.png', type: 'image/png', size: 10, width: 64, height: 64, thumb: true };
    serveDens([msg('denA', 1040, T0, own()), msg('denA', 1041, T0 + MIN, own({ attachments: [photo] }))], []);
    asked.length = 0;
    mount(pane([thread('denA')]), root);
    await until(() => rows().length === 2, 'the rows');
    await settle(20);
    click(row('denA/1040').find(has('data-edit-button')));
    await until(() => !!row('denA/1040').find((n) => n.localName === 'textarea'), 'the edit box');
    click(row('denA/1041').find(has('aria-label', 'Open denA.png')));
    await pickItem('denA/1041', 'delete');
    const open = () => findAll(root, dialog).map((n) => (n.attributes['aria-label'] === 'denA.png' ? 'viewer' : words(n).includes('Delete this message?') ? 'delete' : '')).filter(Boolean).sort();
    await until(() => open().length === 2, 'the viewer and Delete');
    dens.denA.remove('1040');
    dens.denA.remove('1041');
    dens.denA.add(msg('denA', 1042, T0 + 2 * MIN));
    hear({ t: 'den', d: { den: 'denA', reset: true } });
    await until(() => rows().includes('denA/1042') && !rows().includes('denA/1040'), 'the page that landed');
    await settle(30);
    assert.deepEqual([open(), findAll(root, (n) => n.localName === 'textarea' && n.attributes['data-message-box'] === undefined).length], [['delete', 'viewer'], 0]);
});

// runOf finds the pane's run through Preact's own record of the tree it
// mounted under node, for the walk alone, which checks reads against every
// row the run held: the hooks of each component, for a ref to the run.
function runOf(node) {
    const seen = new Set();
    const walk = (v) => {
        if (!v || typeof v !== 'object' || seen.has(v)) return null;
        seen.add(v);
        for (const hook of v.__c?.__H?.__ || []) {
            const cur = hook?.__?.current;
            if (cur && typeof cur.run === 'function' && typeof cur.reload === 'function') return cur;
        }
        for (const child of v.__k || []) {
            const found = walk(child);
            if (found) return found;
        }
        return null;
    };
    return walk(node.__k);
}

// unread mounts den A, whose unread r1..r5 (1055..1059) came yesterday and
// r6 (1060) today, beside den B, whose newest page all came this morning
// before r6: B's page holds the edge above r1..r5. The list has a height of
// its own, at its newest.
async function unread() {
    const day = 24 * 60 * 60 * 1000;
    const a = [
        ...sealedRows('denA', Array.from({ length: 55 }, (_, i) => T0 + i * 60 * MIN)),
        ...[0, 1, 2, 3, 4].map((k) => msg('denA', 1055 + k, T0 + 10 * day + k * MIN)),
        msg('denA', 1060, T0 + 11 * day + 11 * 60 * MIN),
    ];
    serveDens(a, sealedRows('denB', Array.from({ length: 120 }, (_, i) => T0 + 11 * day + 9 * 60 * MIN + i * MIN)));
    asked.length = 0;
    mount(pane([thread('denA', { readPosition: '1054', lastMessage: '1060' }), thread('denB')]), root);
    layout(root.find(has('data-scroller')));
    await until(() => rows().includes('denA/1060'), "den A's newest");
    await settle(40);
}

test("two honest dens: one's unread rows held hidden under the other's edge aren't told read on opening, the bar shows, its click draws where they begin, and the den is told what showed", async () => {
    await unread();
    assert.equal(rows().some((u) => ['denA/1055', 'denA/1059'].includes(u)), false);
    await until(() => counted() === '1 new message', 'the bar');
    mount(null, root);
    await settle(20);
    assert.deepEqual(readsOf('denA').filter((id) => id >= '1055'), []);

    await unread();
    await until(() => counted() === '1 new message', 'the bar');
    click(root.find(has('data-to-present')));
    await until(() => marked().includes('denA/1055'), "the jump to den A's first unread");
    const shownA = rows().filter((u) => u.startsWith('denA/'));
    mount(null, root);
    await settle(20);
    const reads = readsOf('denA');
    assert.ok(reads.length > 0 && reads.every((id) => shownA.includes(`denA/${id}`)), `${reads.join(' ')} of ${shownA.join(' ')}`);
});

test("beside a den that lies inside the window, the bar's jump tells the honest den read no further than its rows that showed", async () => {
    serveDens(sealedRows('denA', [0, 1, 2, 3, 4, 5, 6].map((k) => T0 + k * MIN)), []);
    dens.denB = Object.assign(lyingDen('denB'), { me: '7' });
    asked.length = 0;
    mount(pane([thread('denA', { readPosition: '1000', lastMessage: '1006' }), thread('denB')]), root);
    layout(root.find(has('data-scroller')));
    await until(() => rows().some((u) => u.startsWith('denB/')), "den B's newest");
    await until(() => counted() === '1 new message', 'the bar');
    const drawn = new Set();
    const look = () => rows().forEach((u) => drawn.add(u));
    click(root.find(has('data-to-present')));
    for (let i = 0; i < 300 && !marked().includes('denA/1001'); i++) {
        look();
        await settle(5);
    }
    assert.deepEqual(marked(), ['denA/1001']);
    for (let i = 0; i < 20; i++) {
        look();
        await settle(5);
    }
    mount(null, root);
    await settle(20);
    for (const id of readsOf('denA')) {
        const skipped = ['1001', '1002', '1003', '1004', '1005', '1006'].filter((x) => x <= id && !drawn.has(`denA/${x}`));
        assert.deepEqual(skipped, [], `a read of ${id}`);
    }
});

test("a jump to a row already drawn pins it, in an earlier pin's place, so a den's later answer doesn't hide it", async () => {
    serveDens(sealedRows('denA', Array.from({ length: 120 }, (_, i) => T0 + i * MIN)), sealedRows('denB', Array.from({ length: 20 }, (_, i) => T0 + 30 * MIN + i * 7 * MIN)));
    asked.length = 0;
    // Opened at an older message, which the run pins.
    openAt('denA', '5', '1010');
    mount(pane([thread('denA'), thread('denB')]), root);
    layout(root.find(has('data-scroller')));
    await until(() => marked().includes('denA/1010'), 'the older message');
    await until(() => rows().includes('denA/1006'), 'an earlier one, drawn');
    await settle(30);
    openAt('denA', '5', '1006');
    await until(() => marked().includes('denA/1006'), 'the jump to the row drawn');
    // Den B then answers from between the two, across the first, and each
    // older page with a lower ID dated there again, saying there's more.
    const at = (id) => dens.denA.rows.find((r) => r.id === id).created_at;
    dens.denB.get = async (q) => (q.before
        ? { messages: [msg('denB', Number(q.before) - 1, at('1008'))], has_older: true, has_newer: true }
        : { messages: [msg('denB', 1500, at('1008')), msg('denB', 1501, at('1012'))], has_older: true, has_newer: true });
    hear({ t: 'den', d: { den: 'denB', reset: true } });
    await until(() => asked.filter((x) => x.path.startsWith('/api/dens/denB/')).length > 0 && rows().includes('denB/1500'), "den B's page");
    await settle(40);
    assert.equal(rows().includes('denA/1006'), true);
});

test("a DM opened on its newest from a notification and followed lets the jump's pin go: after 250 arrivals its den's reset asks nothing around the old message, and arrivals go on showing", async () => {
    serveDens(sealedRows('denA', Array.from({ length: 60 }, (_, i) => T0 + i * MIN)), []);
    asked.length = 0;
    openAt('denA', '5', '1059');
    mount(pane([thread('denA')]), root);
    layout(root.find(has('data-scroller')));
    await until(() => marked().includes('denA/1059'), 'the jump');
    await settle(20);
    const arrive_ = async (from, to) => {
        for (let i = from; i < to; i++) {
            said('denA', { t: 'message.created', d: dens.denA.add(msg('denA', 1060 + i, T0 + (60 + i) * MIN)) });
            await settle(1);
        }
        await until(() => rows().includes(`denA/${1059 + to}`), 'the last arrival');
        await settle(30);
    };
    const reset = async () => {
        const from = asked.length;
        hear({ t: 'den', d: { den: 'denA', reset: true } });
        await until(() => asked.length > from, 'the page again');
        await settle(60);
        const again = asked.slice(from).map((x) => x.path);
        assert.deepEqual(again.filter((x) => x.includes('around=')), [], again.join(' '));
    };
    // A hundred in, the old message would be held still, pages above.
    await arrive_(0, 100);
    await reset();
    await arrive_(100, 250);
    await reset();
    assert.equal(rows().includes('denA/1309'), true);
    said('denA', { t: 'message.created', d: dens.denA.add(msg('denA', 1310, T0 + 310 * MIN)) });
    await until(() => rows().includes('denA/1310'), 'an arrival after');
});

test('a conversation opened on a message and left there keeps it drawn through a late den and its reset', async () => {
    serveDens(sealedRows('denA', Array.from({ length: 120 }, (_, i) => T0 + i * MIN)), []);
    asked.length = 0;
    openAt('denA', '5', '1005');
    mount(pane([thread('denA')]), root);
    layout(root.find(has('data-scroller')));
    await until(() => marked().includes('denA/1005'), 'the jump');
    await settle(20);
    dens.denB = Object.assign(lyingDen('denB'), { me: '7' });
    await redraw([thread('denA'), thread('denB')]);
    await until(() => asked.some((x) => x.path.startsWith('/api/dens/denB/')), "den B's page asked");
    await settle(60);
    assert.equal(rows().includes('denA/1005'), true);
    hear({ t: 'den', d: { den: 'denB', reset: true } });
    await settle(80);
    assert.equal(rows().includes('denA/1005'), true);
});

test("a message naming the member as author that this pane didn't send, from another den than the pinned row's, goes on the bar: no load of the newest and no jump", async () => {
    serveDens(sealedRows('denA', Array.from({ length: 120 }, (_, i) => T0 + i * MIN)), sealedRows('denB', Array.from({ length: 120 }, (_, i) => T0 + i * MIN + 30 * 1000)));
    asked.length = 0;
    openAt('denA', '5', '1005');
    mount(pane([thread('denA'), thread('denB')]), root);
    layout(root.find(has('data-scroller')));
    await until(() => marked().includes('denA/1005'), 'the jump');
    await settle(40);
    const from = asked.length;
    said('denB', { t: 'message.created', d: msg('denB', 5000, T0 + 500 * MIN, { author_id: people.denB.me.id }) });
    await until(() => counted() === '1 new message', 'the bar');
    await settle(40);
    const after = asked.slice(from).map((x) => x.path);
    assert.deepEqual(after.filter((x) => /messages\?limit=|around=/.test(x)), [], after.join(' '));
    assert.equal(rows().includes('denA/1005'), true);
});

test("the member's own message drawn before the load its send started lands, then hidden by it, is gone to after", async () => {
    await beside('1000');
    await until(() => counted() === '1 new message', 'the bar');
    click(root.find(has('data-to-present')));
    await until(() => marked().includes('denA/1001'), 'the jump');
    await settle(30);
    // Den B's newest page now takes a while.
    const history = dens.denB.get.bind(dens.denB);
    dens.denB.get = (q) => (q.before || q.after || q.around ? history(q) : new Promise((resolve) => setTimeout(() => resolve(history(q)), 300)));
    await write('hi');
    send();
    await until(() => sent('POST /api/dens/denA/channels/5/messages').length === 1, 'the message sent');
    const uid = `denA/${dens.denA.rows.at(-1).id}`;
    // Past the load the send started, the message ends drawn or said.
    await settle(500);
    const ended = () => rows().includes(uid) || words(root).includes(NOT_SHOWN);
    for (let i = 0; i < 80 && !ended(); i++) await settle(50);
    assert.ok(ended(), "the message, or why it isn't shown");
});

test("a den that keeps naming the member as author of rows it puts behind the message they sent can't keep it from being reached, and none of its rows is gone to", async () => {
    await beside();
    const history = dens.denB.get.bind(dens.denB);
    // Slow while the test runs, so what's still asked after it ends is quick.
    let slow = 300;
    let out = 0;
    dens.denB.get = (q) => {
        if (!q.around) return history(q);
        out++;
        return new Promise((resolve) => setTimeout(() => {
            out--;
            resolve(history(q));
        }, slow));
    };
    let next = 50;
    const forged = new Set();
    const forge = () => {
        forged.add(String(next));
        said('denB', { t: 'message.created', d: msg('denB', next++, T0 - next * MIN, { author_id: people.denB.me.id }) });
    };
    forge();
    const forging = setInterval(forge, 200);
    try {
        await pickDen('denA');
        await write('hi');
        send();
        await until(() => sent('POST /api/dens/denA/channels/5/messages').length === 1, 'the message sent');
        const uid = `denA/${dens.denA.rows.at(-1).id}`;
        const ended = () => rows().includes(uid) || words(root).includes(NOT_SHOWN);
        for (let i = 0; i < 100 && !ended(); i++) await settle(50);
        assert.ok(ended(), "the message, or why it isn't shown");
        const around = (x) => new URLSearchParams(x.path.split('?')[1]).get('around');
        assert.deepEqual(asked.filter((x) => x.path.startsWith('/api/dens/denB/') && forged.has(around(x))).map((x) => x.path), []);
    } finally {
        clearInterval(forging);
        slow = 0;
        // The search of den B this leaves under way ends here: its probes
        // would land among the next test's requests.
        for (let i = 0, n = -1; i < 200 && (out > 0 || n !== asked.length); i++) {
            n = asked.length;
            await settle(30);
        }
    }
});

// interleaved mounts two honest dens' 120 rows, den B's each half a minute
// after den A's, with a list of its own height at its newest.
async function interleaved() {
    serveDens(sealedRows('denA', Array.from({ length: 120 }, (_, i) => T0 + i * MIN)), sealedRows('denB', Array.from({ length: 120 }, (_, i) => T0 + i * MIN + 30 * 1000)));
    asked.length = 0;
    mount(pane([thread('denA'), thread('denB')]), root);
    layout(root.find(has('data-scroller')));
    await until(() => rows().includes('denB/1119'), 'the newest');
    await settle(30);
}

test("a den's message naming the member, with a nonce this pane never sent, while a jump to the other den's row waits on that den's page, is anyone's: the jump lands and stays", async () => {
    await ahead({ a: { readPosition: '1002', lastMessage: '1002' } });
    const release = dens.denA.hold();
    const start = asked.length;
    openAt('denB', '9', '1060');
    await until(() => asked.slice(start).some((x) => x.path.startsWith('/api/dens/denA/')), "den A asked around the jump's time");
    const from = asked.length;
    // Dated behind den B's page, so the run holds it hidden.
    said('denA', { t: 'message.created', d: dens.denA.add(msg('denA', 1003, T0 - 5 * MIN, { author_id: people.denA.me.id, nonce: 'n-never-sent' })) });
    await settle(30);
    release();
    await until(() => marked().length > 0, 'the jump');
    await settle(200);
    assert.deepEqual(loads(from), []);
    assert.deepEqual([runOf(root).view().pin, marked(), rows().includes('denB/1060')], ['denB/1060', ['denB/1060'], true]);
});

test("a nonce this pane sent through a den, whose message came, given by that den again under another ID or once more under its own, moves nothing from the other den's pinned row", async () => {
    const got = [];
    for (const form of ['another', 'again']) {
        await interleaved();
        await write('mine');
        send();
        await until(() => rows().includes('denA/1120'), 'the message sent');
        const nonce = nonceSent();
        const own = { ...dens.denA.rows.at(-1), nonce };
        said('denA', { t: 'message.created', d: own });
        await settle(30);
        openAt('denB', '9', '1060');
        await until(() => marked().includes('denB/1060'), 'the jump');
        await settle(40);
        const from = asked.length;
        const d = form === 'again' ? own : dens.denA.add(msg('denA', 1121, T0 + 121 * MIN, { author_id: people.denA.me.id, nonce }));
        said('denA', { t: 'message.created', d });
        await settle(100);
        got.push([form, loads(from), runOf(root).view().pin, rows().includes('denB/1060')]);
        mount(null, root);
        await settle(10);
    }
    assert.deepEqual(got, [['another', [], 'denB/1060', true], ['again', [], 'denB/1060', true]]);
});

test("a den that keeps back the event of a message this pane sent, once the post's answer placed it, has no nonce to send later: under another ID or its own, it moves nothing from the other den's pinned row", async () => {
    const got = [];
    for (const form of ['another', 'its own']) {
        await interleaved();
        await write('mine');
        send();
        // The answer draws it; the den sends no event yet.
        await until(() => rows().includes('denA/1120'), 'the message sent');
        const nonce = nonceSent();
        const own = { ...dens.denA.rows.at(-1), nonce };
        openAt('denB', '9', '1060');
        await until(() => marked().includes('denB/1060'), 'the jump');
        await settle(40);
        const from = asked.length;
        const d = form === 'its own' ? own : dens.denA.add(msg('denA', 1121, T0 + 121 * MIN, { author_id: people.denA.me.id, nonce }));
        said('denA', { t: 'message.created', d });
        await settle(100);
        got.push([form, loads(from), runOf(root).view().pin, rows().includes('denB/1060')]);
        mount(null, root);
        await settle(10);
    }
    assert.deepEqual(got, [['another', [], 'denB/1060', true], ['its own', [], 'denB/1060', true]]);
});

test("a nonce this pane sent through one den, from the other naming the member, is anyone's", async () => {
    await interleaved();
    await write('mine');
    send();
    await until(() => rows().includes('denA/1120'), 'the message sent');
    openAt('denA', '5', '1060');
    await until(() => marked().includes('denA/1060'), 'the jump');
    await settle(40);
    const from = asked.length;
    said('denB', { t: 'message.created', d: dens.denB.add(msg('denB', 1120, T0 + 121 * MIN, { author_id: people.denB.me.id, nonce: nonceSent() })) });
    await settle(150);
    assert.deepEqual(loads(from), []);
    assert.deepEqual([runOf(root).view().pin, rows().includes('denA/1060'), counted()], ['denA/1060', true, '1 new message']);
});

test("the member's message sent through this pane and held hidden is gone to once, whether its event or the post's answer comes first", async () => {
    for (const first of ['event', 'answer']) {
        await ahead({ a: { readPosition: '1002', lastMessage: '1002' } });
        await write('mine');
        const from = asked.length;
        send();
        assert.equal(sent('POST /api/dens/denA/channels/5/messages').length, 1);
        if (first === 'answer') await until(() => asked.slice(from).some((x) => x.path.includes('around=1003')), 'the jump the answer starts');
        said('denA', { t: 'message.created', d: { ...dens.denA.rows.at(-1), nonce: nonceSent() } });
        await until(() => marked().includes('denA/1003'), 'the jump to it');
        await settle(100);
        assert.deepEqual([loads(from).filter((x) => x.includes('around=1003')).length, counted(), words(root).includes('Sending…')], [1, '', false], first);
        mount(null, root);
        await settle(10);
    }
});

// The oracle: the channel pane on a text channel and the conversation pane
// on a one-thread DM, over the same den's rows and pages, through the same
// moves from one seed. After each move, what each draws, offers and has
// open; at the end, every read each sent. Where they differ by design, a
// line beside the comparison says so.
const oracleRows = () => Array.from({ length: 300 }, (_, i) => msg('denA', 1000 + i, T0 + i * MIN, {
    author_id: i % 7 === 0 ? people.denA.me.id : people.denA.bo.id,
    ...(i % 10 === 3 ? { attachments: [{ id: `f${i}`, name: `p${i}.png`, type: 'image/png', size: 10, width: 64, height: 64, thumb: true }] } : {}),
}));
const MOVES = ['other', 'own', 'send', 'up', 'down', 'jump', 'reset-edit', 'reset-viewer', 'offline', 'delete', 'retention'];

async function oracle(kind, moves) {
    serveDens(oracleRows(), []);
    asked.length = 0;
    let offline = false;
    const read = { readPosition: '1290', lastMessage: '1299' };
    const make = () => (kind === 'channel'
        ? h(MessagePane, {
            denID: 'denA', denURL: 'https://a.example', channel: { id: '5', kind: 'text', name: 'general' }, me: people.denA.me, members: thread('denA').members,
            role: 'member', dm: null, typing: [], limits: {}, retention: 0, offline, ...read, onProfile() {}, onTyping() {},
        })
        : pane([thread('denA', { offline, state: offline ? 'offline' : 'connected', ...read })]));
    let scroller = null;
    // open mounts the pane afresh at the den's newest.
    const open_ = async () => {
        mount(null, root);
        await settle(10);
        mount(make(), root);
        scroller = root.find(has('data-scroller'));
        layout(scroller);
        await until(() => !!root.find(has('data-id', dens.denA.rows.at(-1).id)), 'the newest');
        await settle(40);
    };
    await open_();
    const ids = () => findAll(root, has('data-id')).map((n) => n.attributes['data-id']);
    const observe = () => {
        const order = findAll(root, (n) => n.hasAttribute('data-id') || /\bloading-dots\b/.test(n.attributes?.class || '')).map((n) => (n.hasAttribute('data-id') ? 'row' : 'dots'));
        const bar = words(root.find((n) => n.localName === 'span' && /new message|viewing older/.test(n.textContent) && n.childNodes.length === 1));
        return {
            rows: ids(),
            older: order[0] === 'dots',
            newer: order.at(-1) === 'dots',
            bar,
            open: [
                findAll(root, (n) => n.localName === 'textarea' && n.attributes['data-message-box'] === undefined).length ? 'edit' : '',
                findAll(root, dialog).some((n) => /^p\d+\.png$/.test(n.attributes['aria-label'] || '')) ? 'viewer' : '',
            ].filter(Boolean),
        };
    };
    const scroll = async (top, times) => {
        for (let i = 0; i < times; i++) {
            scroller.scrollTop = top ? 0 : scroller.scrollHeight - 200;
            scroller.dispatch('Scroll');
            await settle(15);
        }
    };
    // A den's reset: what each does is recorded for the note, then the pane
    // opens afresh at the newest, so what follows starts from equal states.
    const resets = [];
    const offlines = [];
    // editOn is the row an edit is open on, or ''; heldOn the row the view
    // is held on, the topmost in view.
    const editOn = () => findAll(root, has('data-id')).find((r) => r.find((x) => x.localName === 'textarea'))?.attributes['data-id'] || '';
    const heldOn = () => {
        const all = ids();
        return all[Math.max(0, Math.min(all.length - 1, Math.floor(scroller.scrollTop / 100)))] || '';
    };
    const reset = async (back = false) => {
        const run = kind === 'dm' ? runOf(root) : null;
        const was = { ...observe(), edit: editOn(), held: heldOn(), pin: run?.view().pin || null, back };
        hear({ t: 'den', d: { den: 'denA', reset: true } });
        await settle(120);
        resets.push({ was, now: { ...observe(), edit: editOn() }, newest: dens.denA.rows.at(-1).id });
        await open_();
    };
    const log = [];
    for (const [move, n] of moves) {
        const drawn = ids();
        const last = dens.denA.rows.at(-1);
        if (move === 'other') said('denA', { t: 'message.created', d: dens.denA.add(msg('denA', Number(last.id) + 1, last.created_at + MIN)) });
        else if (move === 'own') said('denA', { t: 'message.created', d: dens.denA.add(msg('denA', Number(last.id) + 1, last.created_at + MIN, { author_id: people.denA.me.id })) });
        else if (move === 'send') {
            await write(`mine ${n}`);
            send();
        } else if (move === 'up') await scroll(true, 8);
        else if (move === 'down') await scroll(false, 8);
        else if (move === 'jump') {
            openAt('denA', '5', String(1000 + (n % 200)));
            await settle(60);
            for (let i = 0; i < 12 && root.find(button('Jump to present')); i++) await scroll(false, 2);
        } else if (move === 'reset-edit' || move === 'reset-viewer') {
            const target = move === 'reset-edit'
                ? drawn.map((id) => root.find(has('data-id', id))).find((r) => r?.find(has('data-edit-button')))
                : drawn.map((id) => root.find(has('data-id', id))).find((r) => r?.find((x) => /^Open p\d+\.png$/.test(x.attributes?.['aria-label'] || '')));
            if (target) click(target.find(move === 'reset-edit' ? has('data-edit-button') : (x) => /^Open p\d+\.png$/.test(x.attributes?.['aria-label'] || '')));
            await settle(30);
            await reset();
        } else if (move === 'offline') {
            const top = Number(dens.denA.rows.at(-1).id);
            dens.denA.runs = [{ lo: String(top - 30), hi: String(top) }];
            offline = true;
            mount(make(), root);
            await settle(30);
            // Scrolling up offline is recorded for the second note.
            const before = observe();
            const from = asked.length;
            await scroll(true, 6);
            await settle(60);
            offlines.push({ before, after: observe(), asked: asked.slice(from).map((x) => x.path).filter((x) => x.includes('/messages?')) });
            dens.denA.runs = null;
            offline = false;
            mount(make(), root);
            await settle(20);
            await reset(true);
        } else if (move === 'delete' && drawn.length) {
            // The den deletes it, then says so.
            dens.denA.remove(drawn[n % drawn.length]);
            said('denA', { t: 'message.deleted', d: { id: drawn[n % drawn.length], channel_id: '5' } });
        }
        else if (move === 'retention' && drawn.length) said('denA', { t: 'messages.expired', d: { through: drawn[Math.min(4, drawn.length - 1)] } });
        await settle(120);
        log.push({ move, ...observe() });
        // What's open closes before the next move, as the member would.
        const close = root.find((x) => x.localName === 'button' && x.attributes['aria-label'] === 'Close');
        if (close) click(close);
        await settle(10);
    }
    mount(null, root);
    await settle(20);
    return { log, resets, offlines, reads: asked.filter((x) => x.key === 'PUT /api/dens/denA/channels/5/read').map((x) => x.body.message_id) };
}

test("a one-thread DM agrees with a channel over the same den, move for move: rows, reads, what's left to load, the bar and what's open", async () => {
    const differences = [];
    for (const seed of [11, 12, 13, 14]) {
        const rand = rng(seed);
        const moves = Array.from({ length: 14 }, () => [MOVES[Math.floor(rand() * MOVES.length)], Math.floor(rand() * 1000)]);
        const channel = await oracle('channel', moves);
        const dm = await oracle('dm', moves);
        // By design, the one place a lone DM differs from a channel: at its
        // den's reset a channel loads a fresh page of its newest, and a DM
        // loads its den's part again and swaps it in where it is. What that
        // keeps depends on where it was: at the newest and quiet, the same
        // newest row, every row it had and what was open; reading further up
        // or with a pin, rows of the den and an edit only on a row drawn;
        // just back from offline, rows of the den. Both open afresh after
        // it, and are compared from there.
        channel.resets.forEach((c, i) => {
            const d = dm.resets[i];
            const { was, now } = d;
            if (!c.now.rows.includes(c.newest) || c.now.newer) differences.push(`seed ${seed}, reset ${i}: the channel isn't at its newest`);
            const say = (why) => differences.push(`seed ${seed}, reset ${i}: the DM ${why}: ${was.rows[0]}..${was.rows.at(-1)} (${was.rows.length}), ${JSON.stringify(was.open)} before, ${now.rows[0]}..${now.rows.at(-1)} (${now.rows.length}), ${JSON.stringify(now.open)} after`);
            if (!now.rows.length) say('has no rows');
            else if (was.back) return;
            else if (!was.newer && !was.pin) {
                const above = now.rows.slice(0, now.rows.length - was.rows.length);
                if (!now.rows.includes(d.newest) || JSON.stringify(now.rows.slice(above.length)) !== JSON.stringify(was.rows)) say('at the newest lost a row it had');
                else if (JSON.stringify(now.open) !== JSON.stringify(was.open)) say('at the newest closed what was open');
            } else if (now.edit && !now.rows.includes(now.edit)) say('has an edit on a row not drawn');
        });
        // By design too: scrolling up while the den is offline past what this
        // device kept, a channel's refused load shows nothing; a DM's run
        // shows the one row it held past a cut, a load that cuts its far rows
        // as any does, which come back from the cache further down.
        channel.offlines.forEach((c, i) => {
            const d = dm.offlines[i];
            if (JSON.stringify(c.after.rows) !== JSON.stringify(c.before.rows)) differences.push(`seed ${seed}, offline ${i}: the channel's rows changed`);
            if (JSON.stringify(d.after.rows) === JSON.stringify(d.before.rows)) return;
            const further = compareIds(d.after.rows[0], d.before.rows[0]) < 0 && JSON.stringify(d.before.rows.slice(0, d.after.rows.length - 1)) === JSON.stringify(d.after.rows.slice(1));
            // It asks the refused page a scroll at a time, as the channel
            // does, and once more for the draw that shows the row it held.
            const more = d.asked.length - c.asked.length;
            if (!further || !d.after.newer || more > 1) {
                differences.push(`seed ${seed}, offline ${i}: the DM ${d.before.rows[0]}..${d.before.rows.at(-1)} to ${d.after.rows[0]}..${d.after.rows.at(-1)}, newer ${d.after.newer}, asked ${d.asked.length} times to the channel's ${c.asked.length}`);
            }
        });
        channel.log.forEach((c, i) => {
            const d = dm.log[i];
            for (const key of ['rows', 'older', 'newer', 'bar', 'open']) {
                if (JSON.stringify(c[key]) !== JSON.stringify(d[key])) {
                    const say = (v) => (key === 'rows' ? `${v[0]}..${v.at(-1)} (${v.length})` : JSON.stringify(v));
                    differences.push(`seed ${seed}, move ${i} (${c.move}), ${key}: channel ${say(c[key])}, DM ${say(d[key])}`);
                }
            }
        });
        if (JSON.stringify(channel.reads) !== JSON.stringify(dm.reads)) differences.push(`seed ${seed}, reads: channel ${channel.reads.join(' ')}, DM ${dm.reads.join(' ')}`);
    }
    assert.deepEqual(differences, []);
});

test('two honest dens unread in both, read by scrolling to the top and back, each told its newest, and no bar', async () => {
    serveDens(sealedRows('denA', Array.from({ length: 80 }, (_, i) => T0 + i * 2 * MIN)), sealedRows('denB', Array.from({ length: 80 }, (_, i) => T0 + MIN + i * 2 * MIN)));
    asked.length = 0;
    mount(pane([thread('denA', { readPosition: '1030', lastMessage: '1079' }), thread('denB', { readPosition: '1020', lastMessage: '1079' })]), root);
    const scroller = root.find(has('data-scroller'));
    layout(scroller);
    await until(() => rows().includes('denA/1079') && rows().includes('denB/1079'), 'the newest');
    await settle(30);
    for (let i = 0; i < 12; i++) {
        scroller.scrollTop = 0;
        scroller.dispatch('Scroll');
        await settle(20);
    }
    for (let i = 0; i < 60 && (root.find(button('Jump to present')) || !rows().includes('denA/1079')); i++) {
        scroller.scrollTop = scroller.scrollHeight - 200;
        scroller.dispatch('Scroll');
        await settle(20);
    }
    scroller.dispatch('Scroll');
    await settle(40);
    assert.equal(counted(), '');
    mount(null, root);
    await settle(20);
    assert.deepEqual([readsOf('denA').at(-1), readsOf('denB').at(-1)], ['1079', '1079']);
});

test("the other den's 250 live rows, followed to the bottom past a cut, don't let the honest den's unread rows held hidden be told read, and the bar stays", async () => {
    await beside('1000');
    await until(() => counted() === '1 new message', 'the bar');
    const flood = dens.denB.flood(250);
    for (const r of flood) {
        said('denB', { t: 'message.created', d: { ...r, channel_id: '9' } });
        await settle(1);
    }
    const last = flood.at(-1).id;
    await until(() => rows().includes(`denB/${last}`), 'the last of them');
    const scroller = root.find(has('data-scroller'));
    scroller.scrollTop = scroller.scrollHeight - 200;
    scroller.dispatch('Scroll');
    await settle(40);
    // The top was cut past them: den B's first live rows are gone from the list.
    assert.equal(rows().includes(`denB/${flood[0].id}`), false);
    assert.equal(counted(), '1 new message');
    mount(null, root);
    await settle(20);
    assert.deepEqual(readsOf('denA').filter((id) => id >= '1001'), []);
});

// Held to the message shown: in a DM, an edit, a tick, a forward and a
// reply each send the token of the message as the page shows it, which the
// service holds the den's row to, and a channel's send none; what the
// service says when the row is another message shows where each one's
// errors do; and a reply's quote, and its jump, take the row the den lists
// under reply_to only where it's the message the reply's seal names.
// Forward and Let others edit stay open on the message they opened on,
// never on another under its ID; a message that doesn't open has no
// Reply; and Your files sends a file's message's token as it removes or
// swaps it, the swap's upload naming the file's channel whatever the page
// lists.

import { browser, button, click, dialog, findAll, has, hear, settle, submit, type, until } from './page.js';
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { h, render as mount } from 'preact';

// A desktop's window: wide, with a mouse, so a message has its hover bar
// and its menu, and Enter sends.
globalThis.window.matchMedia = (q) => ({ matches: q !== '(pointer: coarse)', addEventListener() {}, removeEventListener() {} });
// An edit box puts its caret after its text as it opens, by the box's
// value, which an element here has none of until it's given one; and Your
// files' Swap clicks its file input, which nothing here opens.
Object.assign(Object.getPrototypeOf(document.createElement('textarea')), { value: '', setSelectionRange() {}, click() {} });

const D = 'D';
const NOT_SHOWN = "That isn't the message shown here anymore. Reload to see the conversation as it is now.";
const NOT_THERE = "The original message isn't where this den lists it.";

const me = { id: '1', username: 'me', display_name: 'Me' };
const bo = { id: '2', username: 'bo', display_name: 'Bo' };
const TEXT = { id: '10', kind: 'text', name: 'general', position: 0 };
const DM = { id: '40', kind: 'dm', members: ['1', '2'] };
const state = {
    state: 'connected', seal: true, forward: true, me, members: [me, bo], groups: [], channels: [TEXT, DM], read_states: [],
    limits: { member_storage: 100, den_storage: 1000 },
};

// The service's stand-in: held is the channel's newest page, around the
// page around a message a jump asks for, and files the member's own;
// turns are the answers a write gets in turn, by method and path, each
// [status, body]; asked is every request, with what it sent.
let held = [];
let around = [];
let files = [];
const turns = new Map();
const asked = [];
globalThis.fetch = async (path, opts = {}) => {
    const key = `${opts.method || 'GET'} ${path.split('?')[0]}`;
    asked.push({ key, path, body: opts.body ? JSON.parse(opts.body) : null });
    let answer;
    if (turns.get(key)?.length) answer = turns.get(key).shift();
    else if (key === 'GET /api/dens') answer = [200, { dens: [{ den_id: D, name: 'Home' }] }];
    else if (key === `GET /api/dens/${D}/state`) answer = [200, state];
    else if (key === `GET /api/dens/${D}/storage`) answer = [200, { used: 5 }];
    else if (key === `GET /api/dens/${D}/files`) answer = [200, { files }];
    // A page that said it had more would have the list, which has no
    // height here, ask for the next without end.
    else if (/^GET .*\/messages$/.test(key)) answer = [200, { messages: path.includes('around=') ? around : held, has_older: false, has_newer: false }];
    else if (key.endsWith('/read')) answer = [200, {}];
    const [status, body] = answer || [404, { error: 'no such thing' }];
    return { ok: status < 400, status, headers: { get: () => null }, text: async () => JSON.stringify(body) };
};
const sent = (key) => asked.filter((a) => a.key === key);

// An upload's stand-in: uploads are the addresses files went to, each
// answered as the service answers a file it took.
const uploads = [];
globalThis.XMLHttpRequest = class {
    upload = {};
    open(method, url) {
        this.url = url;
    }
    setRequestHeader() {}
    send() {
        uploads.push(this.url);
        setTimeout(() => {
            Object.assign(this, { status: 200, responseText: JSON.stringify({ id: '900' }) });
            this.onload();
            this.onloadend();
        }, 0);
    }
    abort() {}
};
const refused = [400, { error: NOT_SHOWN }];

browser.open(`/den/${D}/${DM.id}`);
const { MessagePane, continues } = await import('../src/chat/messages.jsx');
const { YourDen } = await import('../src/yourden.jsx');

const root = document.createElement('div');
afterEach(() => mount(null, root));

const at = Date.UTC(2026, 11, 3, 12);
const msg = (id, more = {}) => ({ id: String(id), author_id: '1', created_at: at + Number(id) * 1000, revision: 1, text: `m${id}`, ...more });
// A DM's message as the service gives it to the page: which message it
// is, and which revision of it.
const sealed = (id, more = {}) => msg(id, { channel_id: DM.id, ref: `ref-${id}`, shown: `ref-${id}/1`, ...more });

const row = (id) => root.find(has('data-id', id));
const rows = () => findAll(root, has('data-id')).map((n) => n.attributes['data-id']);
const words = (n) => (n ? n.textContent : '');
const alerts = (n) => findAll(n, has('role', 'alert')).map((a) => a.textContent.trim());
// What stands over a reply's row: its quote, a button, or the line in its
// place.
const over = (id) => row(id).childNodes[0];
const quoted = (id) => (over(id).localName === 'button' ? over(id).textContent : '');
const marked = () => findAll(root, has('data-id')).filter((n) => n.attributes.class.includes('bg-warning/20')).map((n) => n.attributes['data-id']);
const said = (...events) => hear({ t: 'den', d: { den: D, events } });

async function open(channel, messages) {
    held = messages;
    around = [];
    turns.clear();
    asked.length = 0;
    const members = new Map([[me.id, me], [bo.id, bo]]);
    // A text channel mounts as one; a DM as a conversation of its one
    // thread, as the page mounts it.
    const props = channel.kind === 'text'
        ? { denID: D, denURL: 'https://d.example', channel, me, members, role: 'member', dm: null, typing: [], limits: {}, retention: 0, offline: false }
        : {
            kind: channel.kind, at: D, threads: [{
                den: D, name: 'Home', host: 'd.example', url: 'https://d.example', state: 'connected', offline: false, channel, me, members,
                role: 'member', dm: bo, gate: '', closed: '', limits: {}, retention: 0, typing: [],
            }],
        };
    mount(h(MessagePane, { ...props, onProfile() {}, onTyping() {} }), root);
    await until(() => !!row(messages.at(-1).id), "the channel's messages");
}

// pick picks an item of a message's menu.
async function pick(id, item) {
    click(row(id).find((n) => n.localName === 'button' && n.attributes['aria-label'] === 'Message actions'));
    await until(() => !!row(id).find(has('data-menu-item', item)), `the menu's ${item}`);
    click(row(id).find(has('data-menu-item', item)));
}

// edit opens a message's edit box, writes text in it, and saves.
async function edit(id, text) {
    click(row(id).find(has('data-edit-button')));
    await until(() => !!row(id).find((n) => n.localName === 'textarea'), 'the edit box');
    type(row(id).find((n) => n.localName === 'textarea'), text);
    await settle();
    click(row(id).find(button('Save')));
}

// tick ticks a message's nth task.
function tick(id, n) {
    const box = findAll(row(id), (x) => x.localName === 'input' && x.attributes.type === 'checkbox')[n];
    box.checked = true;
    box.dispatch('change');
}

// share opens Let others edit on a message, and picks Bo.
async function share(id) {
    await pick(id, 'editors');
    await until(() => !!root.find(dialog)?.find((n) => n.localName === 'input'), 'who else can edit');
    root.find(dialog).find((n) => n.localName === 'input').dispatch('change');
    await settle();
}

// forwardTo opens Forward on a message, and waits for the place.
async function forwardTo(id, place) {
    await pick(id, 'forward');
    await until(() => !!root.find(has('data-switch', place)), 'the places to forward to');
}

// write sends text from the composer.
async function write(text) {
    const box = root.find(has('data-message-box'));
    box.selectionStart = text.length;
    type(box, text);
    await settle();
    box.dispatch('keydown', { key: 'Enter', preventDefault() {} });
}

test("an edit sends the token of the message it started from, then the conflict's, and says when the service refuses it", async () => {
    await open(DM, [sealed(10, { text: 'first' })]);
    const key = `PATCH /api/dens/${D}/messages/10`;
    turns.set(key, [[409, { error: 'changed', message: sealed(10, { text: 'theirs', revision: 2, shown: 'ref-10/2' }) }], refused]);
    await edit('10', 'second');
    await until(() => words(row('10')).includes('It now reads'), 'the newer text');
    assert.deepEqual(sent(key)[0].body, { revision: 1, text: 'second', shown: 'ref-10/1' });

    click(row('10').find(button('Save')));
    await until(() => alerts(row('10')).length > 0, 'why the edit was refused');
    assert.deepEqual(sent(key)[1].body, { revision: 2, text: 'second', shown: 'ref-10/2' });
    assert.deepEqual(alerts(row('10')), [NOT_SHOWN]);
});

test('Let others edit sends the token of the message as its dialog opened, with the revision it opened at', async () => {
    await open(DM, [sealed(10, { text: 'first' })]);
    const key = `PATCH /api/dens/${D}/messages/10`;
    turns.set(key, [refused]);
    await share('10');
    said({ t: 'message.updated', d: sealed(10, { text: 'theirs', revision: 2, shown: 'ref-10/2' }) });
    await until(() => words(row('10')).includes('theirs'), 'the newer text');
    submit(root.find(dialog).find((n) => n.localName === 'form'));
    await until(() => alerts(root.find(dialog)).length > 0, 'why it was refused');
    assert.deepEqual(sent(key)[0].body, { revision: 1, text: 'first', editors: ['2'], shown: 'ref-10/1' });
    assert.deepEqual(alerts(root.find(dialog)), [NOT_SHOWN]);
});

test('a tick sends the token of the message as its row shows it', async () => {
    await open(DM, [sealed(10, { text: '[ ] milk' })]);
    const key = `POST /api/dens/${D}/messages/10/tasks/0`;
    turns.set(key, [[409, { error: 'changed', message: sealed(10, { text: '[ ] milk\n[ ] eggs', revision: 2, shown: 'ref-10/2' }) }], refused]);
    tick('10', 0);
    await until(() => words(row('10')).includes('eggs'), 'the list as it is now');
    assert.deepEqual(sent(key)[0].body, { checked: true, text: 'milk', shown: 'ref-10/1' });

    tick('10', 0);
    await until(() => alerts(row('10')).length > 0, 'why the tick was refused');
    assert.deepEqual(sent(key)[1].body, { checked: true, text: 'milk', shown: 'ref-10/2' });
    assert.deepEqual(alerts(row('10')), [NOT_SHOWN]);
});

test('a forward sends the token of the message as its picker opened on it', async () => {
    await open(DM, [sealed(10, { text: 'first' })]);
    const key = `POST /api/dens/${D}/messages/10/forward`;
    turns.set(key, [refused]);
    await forwardTo('10', `${D}:text:10`);
    // The picker covers the message, so one that changes under it isn't
    // the one the member chose to forward.
    said({ t: 'message.updated', d: sealed(10, { text: 'theirs', revision: 2, shown: 'ref-10/2' }) });
    await until(() => words(row('10')).includes('theirs'), 'the newer text');
    click(root.find(has('data-switch', `${D}:text:10`)));
    await until(() => alerts(root.find(dialog)).length > 0, 'why the forward was refused');
    const { nonce, ...body } = sent(key)[0].body;
    assert.deepEqual(body, { den: D, channel: '10', shown: 'ref-10/1' });
    assert.equal(typeof nonce, 'string');
    assert.deepEqual(alerts(root.find(dialog)), [NOT_SHOWN]);
});

test("a reply sends its target's token beside reply_to, and a retry sends it again", async () => {
    await open(DM, [sealed(5, { author_id: '2', text: 'question' })]);
    const key = `POST /api/dens/${D}/channels/${DM.id}/messages`;
    turns.set(key, [refused, [200, sealed(11, { text: 'answer', reply_to: '5', reply_ref: 'ref-5', reply: { author_id: '2', text: 'question' } })]]);
    click(row('5').find(has('data-reply-button')));
    await until(() => words(root).includes('Replying to'), 'the reply over the box');
    await write('answer');
    await until(() => words(root).includes('Not sent'), 'the reply refused');
    const first = sent(key)[0].body;
    assert.deepEqual([first.text, first.reply_to, first.reply_shown], ['answer', '5', 'ref-5/1']);
    assert.deepEqual(alerts(root), [NOT_SHOWN]);

    click(root.find(button('Retry')));
    await until(() => rows().includes('11'), 'the reply sent');
    const again = sent(key)[1].body;
    assert.deepEqual([again.nonce, again.reply_to, again.reply_shown], [first.nonce, '5', 'ref-5/1']);

    // A message that replies to nothing names no target.
    turns.set(key, [[200, sealed(12, { text: 'plain' })]]);
    await write('plain');
    await until(() => rows().includes('12'), 'the message sent');
    assert.deepEqual(Object.keys(sent(key)[2].body).sort(), ['nonce', 'text']);
});

test("a channel's message sends no token, whatever is done with it", async () => {
    const mine = (id, more = {}) => msg(id, { channel_id: TEXT.id, ...more });
    await open(TEXT, [mine(5, { author_id: '2', text: 'question' }), mine(10, { text: '[ ] milk' })]);
    const base = `/api/dens/${D}/messages/10`;
    turns.set(`POST ${base}/tasks/0`, [[200, mine(10, { text: '[x] milk\n[ ] eggs', revision: 2 })]]);
    turns.set(`PATCH ${base}`, [[200, {}], [200, {}]]);
    turns.set(`POST ${base}/forward`, [[200, {}]]);
    turns.set(`POST /api/dens/${D}/channels/${TEXT.id}/messages`, [[200, mine(11, { text: 'answer', reply_to: '5' })]]);

    tick('10', 0);
    await until(() => words(row('10')).includes('eggs'), 'the list as the tick left it');
    assert.deepEqual(sent(`POST ${base}/tasks/0`)[0].body, { checked: true, text: 'milk' });

    await edit('10', '[ ] bread');
    await until(() => sent(`PATCH ${base}`).length === 1 && !row('10').find((n) => n.localName === 'textarea'), 'the edit');
    assert.deepEqual(Object.keys(sent(`PATCH ${base}`)[0].body).sort(), ['revision', 'text']);

    await share('10');
    submit(root.find(dialog).find((n) => n.localName === 'form'));
    await until(() => sent(`PATCH ${base}`).length === 2 && !root.find(dialog), 'who else can edit');
    assert.deepEqual(Object.keys(sent(`PATCH ${base}`)[1].body).sort(), ['editors', 'revision', 'text']);

    await forwardTo('10', `${D}:dm:${DM.id}`);
    click(root.find(has('data-switch', `${D}:dm:${DM.id}`)));
    await until(() => sent(`POST ${base}/forward`).length === 1 && !root.find(dialog), 'the forward');
    assert.deepEqual(Object.keys(sent(`POST ${base}/forward`)[0].body).sort(), ['channel', 'den', 'nonce']);

    click(row('5').find(has('data-reply-button')));
    await until(() => words(root).includes('Replying to'), 'the reply over the box');
    await write('answer');
    await until(() => rows().includes('11'), 'the reply sent');
    assert.deepEqual(Object.keys(sent(`POST /api/dens/${D}/channels/${TEXT.id}/messages`)[0].body).sort(), ['nonce', 'reply_to', 'text']);
});

test("a reply's quote is the loaded row only where that's the message the reply's seal names", async () => {
    const preview = { author_id: '2', text: "the den's preview" };
    await open(DM, [
        sealed(5, { author_id: '2', text: 'listed here' }),
        // Its seal names another message than the den lists under its
        // reply_to, and the service checked the quote it came with.
        sealed(6, { reply_to: '5', reply_ref: 'ref-3', reply: { author_id: '2', text: 'sealed target' } }),
        sealed(7, { reply_to: '5', reply_ref: 'ref-5', reply: preview }),
        // As an older Dens sealed it, naming none.
        sealed(8, { reply_to: '5', reply: preview }),
        // The den's quote wasn't of the message its seal names, so the
        // service gave none.
        sealed(9, { reply_to: '5', reply_ref: 'ref-3' }),
        // Its seal names a message, and the den lists it as no reply.
        sealed(10, { reply_ref: 'ref-3' }),
    ]);
    const quotes = () => ['6', '7', '8'].map((id) => quoted(id).replace(/^.*Bo/, ''));
    assert.deepEqual(quotes(), ['sealed target', 'listed here', 'listed here']);
    assert.equal(words(over('9')).trim(), 'The original message was deleted.');
    assert.equal(words(over('10')).trim(), 'The original message was deleted.');
    // A reply starts under its author's name, by the seal's word too.
    assert.deepEqual([continues(sealed(9), sealed(10), false), continues(sealed(9), sealed(10, { reply_ref: 'ref-3' }), false)], [true, false]);

    said({ t: 'message.updated', d: sealed(5, { author_id: '2', text: 'edited', revision: 2, shown: 'ref-5/2' }) });
    await until(() => words(row('5')).includes('edited'), 'the edit');
    assert.deepEqual(quotes(), ['sealed target', 'edited', 'edited']);

    // The den lists another message under the ID.
    said({ t: 'message.updated', d: sealed(5, { author_id: '2', text: 'swapped in', revision: 3, ref: 'ref-2', shown: 'ref-2/3' }) });
    await until(() => words(row('5')).includes('swapped in'), 'the other message');
    assert.deepEqual(quotes(), ['sealed target', 'edited', 'swapped in']);
    assert.equal(words(over('9')).trim(), 'The original message was deleted.');
});

test("a quote's jump goes to the row under reply_to only where that's the message the reply's seal names", async () => {
    const quote = { author_id: '2', text: 'sealed target' };
    const other = sealed(6, { reply_to: '5', reply_ref: 'ref-3', reply: quote });
    const same = sealed(7, { reply_to: '5', reply_ref: 'ref-5', reply: quote });
    const listed = sealed(5, { author_id: '2', text: 'listed here' });
    await open(DM, [listed, other, same]);
    click(over('6'));
    await settle(30);
    assert.deepEqual(marked(), []);
    assert.deepEqual(alerts(root), [NOT_THERE]);
    click(over('7'));
    await until(() => marked().length > 0, 'the jump');
    assert.deepEqual(marked(), ['5']);
    // The row marked is that message: another the den puts under its ID
    // while the mark lasts doesn't wear it.
    said({ t: 'message.updated', d: sealed(5, { author_id: '2', text: 'swapped in', revision: 2, ref: 'ref-2', shown: 'ref-2/2' }) });
    await until(() => words(row('5')).includes('swapped in'), 'the other message');
    assert.deepEqual(marked(), []);
    mount(null, root);

    // A target the list doesn't hold yet is checked once its page came,
    // and the list stays where it was: for a page that holds another
    // message under the ID, and for one that holds none.
    for (const page of [[listed, other], [sealed(4, { author_id: '2', text: 'elsewhere' }), other]]) {
        await open(DM, [other]);
        around = page;
        click(over('6'));
        await until(() => asked.some((a) => a.path.includes('around=5')), 'the page around the target');
        await settle(30);
        assert.deepEqual([rows(), marked(), alerts(root)], [['6'], [], [NOT_THERE]], `a page of ${page.map((m) => m.id)}`);
        mount(null, root);
    }

    await open(DM, [same]);
    around = [listed, same];
    click(over('7'));
    await until(() => marked().length > 0, 'the jump');
    assert.deepEqual([rows(), marked(), alerts(root)], [['5', '7'], ['5'], []]);
    mount(null, root);

    // A channel's rows say which message they are by their ID alone, and
    // keep the mark through an edit.
    const mine = (id, more = {}) => msg(id, { channel_id: TEXT.id, ...more });
    await open(TEXT, [mine(5, { author_id: '2' }), mine(7, { reply_to: '5', reply: quote })]);
    click(over('7'));
    await until(() => marked().length > 0, 'the jump');
    said({ t: 'message.updated', d: mine(5, { author_id: '2', text: 'edited', revision: 2 }) });
    await until(() => words(row('5')).includes('edited'), 'the edit');
    assert.deepEqual(marked(), ['5']);
});

test("the word that a message was forwarded stays with that message, not another under its ID", async () => {
    const noted = () => findAll(row('10'), has('role', 'status')).map((n) => n.textContent.replace(/ .*/, ''));
    const forwarded = async (channel, first, place) => {
        await open(channel, [first]);
        turns.set(`POST /api/dens/${D}/messages/10/forward`, [[200, {}]]);
        await forwardTo('10', place);
        click(root.find(has('data-switch', place)));
        await until(() => noted().length > 0, 'where it went');
    };
    // As with a jump's mark: the den puts another message under the ID
    // while the word shows.
    await forwarded(DM, sealed(10, { text: 'first' }), `${D}:text:${TEXT.id}`);
    said({ t: 'message.updated', d: sealed(10, { text: 'swapped in', revision: 2, ref: 'ref-other', shown: 'ref-other/2' }) });
    await until(() => words(row('10')).includes('swapped in'), 'the other message');
    assert.deepEqual(noted(), []);
    mount(null, root);

    // A channel's row is its ID's, and keeps the word through an edit.
    await forwarded(TEXT, msg(10, { channel_id: TEXT.id }), `${D}:dm:${DM.id}`);
    said({ t: 'message.updated', d: msg(10, { channel_id: TEXT.id, text: 'edited', revision: 2 }) });
    await until(() => words(row('10')).includes('edited'), 'the edit');
    assert.deepEqual(noted(), ['Forwarded']);
});

test("Forward and Let others edit close as their message goes, and don't reopen on another under its ID", async () => {
    const another = sealed(10, { text: 'another', ref: 'ref-other', shown: 'ref-other/1' });
    const place = `${D}:text:${TEXT.id}`;
    const opens = { forward: () => forwardTo('10', place), editors: () => share('10') };
    // What the member would do next in whatever is open: pick the place,
    // or pick Bo and save.
    const goesOn = {
        forward: async () => {
            await until(() => !!root.find(has('data-switch', place)), 'the places to forward to');
            click(root.find(has('data-switch', place)));
        },
        editors: async () => {
            root.find(dialog).find((n) => n.localName === 'input').dispatch('change');
            await settle();
            submit(root.find(dialog).find((n) => n.localName === 'form'));
        },
    };
    const writes = { forward: `POST /api/dens/${D}/messages/10/forward`, editors: `PATCH /api/dens/${D}/messages/10` };
    const goes = (channel) => ({ deleted: { t: 'message.deleted', d: { id: '10', channel_id: channel.id } }, expired: { t: 'messages.expired', d: { through: '10' } } });
    // The den takes the message away, then lists another under its ID,
    // each in a batch of its own.
    const swapped = async (gone, next) => {
        said(gone);
        await until(() => !rows().includes('10'), 'the message gone');
        said({ t: 'message.created', d: next });
        await until(() => rows().includes('10'), 'another message under its ID');
        await settle(30);
    };
    // seen is whether anything stayed open, and the tokens sent from it.
    const seen = {};
    for (const what of ['forward', 'editors']) {
        for (const how of ['deleted', 'expired']) {
            await open(DM, [sealed(9, { author_id: '2' }), sealed(10, { text: 'first' })]);
            await opens[what]();
            await swapped(goes(DM)[how], another);
            if (root.find(dialog)) {
                await goesOn[what]();
                await settle(30);
            }
            seen[`${what}, ${how}`] = [!!root.find(dialog), sent(writes[what]).map((a) => a.body.shown)];
            mount(null, root);
        }
    }
    const closed = [false, []];
    assert.deepEqual(seen, { 'forward, deleted': closed, 'forward, expired': closed, 'editors, deleted': closed, 'editors, expired': closed });

    // A channel's message goes by its ID, and takes what's open on it too.
    const mine = (id, more = {}) => msg(id, { channel_id: TEXT.id, ...more });
    const stayed = {};
    for (const what of ['forward', 'editors']) {
        for (const how of ['deleted', 'expired']) {
            await open(TEXT, [mine(9, { author_id: '2' }), mine(10)]);
            if (what === 'forward') await forwardTo('10', `${D}:dm:${DM.id}`);
            else await share('10');
            await swapped(goes(TEXT)[how], mine(10, { text: 'another' }));
            stayed[`${what}, ${how}`] = !!root.find(dialog);
            mount(null, root);
        }
    }
    assert.deepEqual(stayed, { 'forward, deleted': false, 'forward, expired': false, 'editors, deleted': false, 'editors, expired': false });
});

test('Forward closes where its row becomes another message, and where another list takes its place', async () => {
    const place = `${D}:text:${TEXT.id}`;
    await open(DM, [sealed(10, { text: 'first' })]);
    await forwardTo('10', place);
    said({ t: 'message.updated', d: sealed(10, { text: 'another', revision: 2, ref: 'ref-other', shown: 'ref-other/2' }) });
    await until(() => words(row('10')).includes('another'), 'the other message');
    assert.equal(!!root.find(dialog), false);
    mount(null, root);

    await open(DM, [sealed(10, { text: 'first' })]);
    await forwardTo('10', place);
    hear({ t: 'den', d: { den: D, reset: true } });
    await until(() => sent(`GET /api/dens/${D}/channels/${DM.id}/messages`).length === 2, 'the list again');
    await settle(30);
    assert.deepEqual([rows(), !!root.find(dialog)], [['10'], false]);
    mount(null, root);

    // A jump's page takes the list's place too, though it holds the message.
    const reply = sealed(6, { reply_to: '5', reply_ref: 'ref-5', reply: { author_id: '2', text: 'elsewhere' } });
    await open(DM, [reply, sealed(10, { text: 'first' })]);
    await forwardTo('10', place);
    around = [sealed(5, { author_id: '2' }), reply, sealed(10, { text: 'first' })];
    click(over('6'));
    await until(() => rows().includes('5'), 'the page around the quoted');
    await settle(30);
    assert.deepEqual([rows(), !!root.find(dialog)], [['5', '6', '10'], false]);
});

test("a message that doesn't open has no Reply, in its bar or its menu", async () => {
    await open(DM, [sealed(5, { author_id: '2', text: '', locked: 'broken' }), sealed(6, { author_id: '2', text: 'opens' })]);
    const offered = async (id) => {
        click(row(id).find((n) => n.localName === 'button' && n.attributes['aria-label'] === 'Message actions'));
        await until(() => !!row(id).find(has('data-menu-item', 'link')), 'its menu');
        const found = [!!row(id).find(has('data-reply-button')), !!row(id).find(has('data-menu-item', 'reply'))];
        click(row(id).find(has('data-menu-item', 'link')));
        await settle();
        return found;
    };
    assert.deepEqual(await offered('6'), [true, true]);
    assert.deepEqual(await offered('5'), [false, false]);
});

test("Your files sends a file's message's token as it deletes it from a DM, and none for a channel's", async () => {
    files = [
        { id: '7', message_id: '10', channel_id: DM.id, name: 'ours.txt', size: 3, created_at: at, shown: 'ref-10/1' },
        { id: '8', message_id: '20', channel_id: TEXT.id, name: 'general.txt', size: 2, created_at: at },
    ];
    turns.clear();
    asked.length = 0;
    turns.set(`POST /api/dens/${D}/messages/10/files/7/remove`, [refused]);
    turns.set(`POST /api/dens/${D}/messages/20/files/8/remove`, [[200, {}]]);
    mount(h(YourDen, { den: { den_id: D, state: 'connected', role: 'member' }, view: state, at: 'files', onClose() {}, navigate() {} }), root);
    const file = (name) => findAll(root, (n) => n.localName === 'li').find((n) => n.textContent.includes(name));
    // remove deletes a file, and says yes when asked.
    const remove = async (name) => {
        await until(() => !!file(name)?.find(button('Delete')), `the file ${name}`);
        click(file(name).find(button('Delete')));
        await until(() => words(file(name)).includes('Delete it for good?'), 'the question');
        click(file(name).find(button('Delete')));
    };
    await remove('ours.txt');
    await until(() => alerts(root).length > 0, 'why it was refused');
    assert.deepEqual(sent(`POST /api/dens/${D}/messages/10/files/7/remove`)[0].body, { shown: 'ref-10/1' });
    assert.deepEqual(alerts(root), [NOT_SHOWN]);

    click(file('ours.txt').find(button('Cancel')));
    await remove('general.txt');
    await until(() => sent(`GET /api/dens/${D}/files`).length === 2, 'the list again');
    assert.deepEqual(sent(`POST /api/dens/${D}/messages/20/files/8/remove`)[0].body, {});
});

test("a swap from Your files uploads for the file's channel, whatever the page lists, and sends its message's token", async () => {
    // The den dropped the first file's DM from the page's list; the service
    // still knows what it is, and seals for it or refuses.
    files = [
        { id: '7', message_id: '11', channel_id: '41', name: 'ours.txt', size: 3, created_at: at, shown: 'ref-11/1' },
        { id: '8', message_id: '20', channel_id: TEXT.id, name: 'general.txt', size: 2, created_at: at },
    ];
    turns.clear();
    asked.length = 0;
    uploads.length = 0;
    const swaps = { 'ours.txt': `POST /api/dens/${D}/messages/11/files/7/swap`, 'general.txt': `POST /api/dens/${D}/messages/20/files/8/swap` };
    for (const key of Object.values(swaps)) turns.set(key, [[200, {}]]);
    // An upload is followed over a socket of its own, which mustn't take
    // the place of the page's stream in the tests after this one.
    const stream = globalThis.WebSocket;
    globalThis.WebSocket = class {
        close() {}
    };
    globalThis.location = window.location;
    try {
        mount(h(YourDen, { den: { den_id: D, state: 'connected', role: 'member' }, view: state, at: 'files', onClose() {}, navigate() {} }), root);
        const file = (name) => findAll(root, (n) => n.localName === 'li').find((n) => n.textContent.includes(name));
        // swap picks a file to take name's place, and gives where the
        // upload went and what the swap sent.
        const swap = async (name) => {
            await until(() => !!file(name)?.find(button('Swap')), `the file ${name}`);
            click(file(name).find(button('Swap')));
            const input = root.find((n) => n.localName === 'input' && n.attributes.type === 'file');
            input.files = [{ name: 'new.txt' }];
            input.dispatch('change');
            await until(() => sent(swaps[name]).length > 0, 'the swap');
            await until(() => !!file(name)?.find(button('Swap')), 'the list again');
            const went = new URL(uploads.at(-1), 'http://localhost').searchParams;
            return [went.get('channel'), went.get('replaces'), sent(swaps[name])[0].body];
        };
        // A channel's file names its channel too, as a message's upload does.
        const swapped = [await swap('ours.txt'), await swap('general.txt')];
        assert.deepEqual(swapped, [['41', '7', { upload: '900', shown: 'ref-11/1' }], [TEXT.id, '8', { upload: '900' }]]);
        assert.deepEqual([uploads.length, alerts(root)], [2, []]);
    } finally {
        globalThis.WebSocket = stream;
        delete globalThis.location;
    }
});

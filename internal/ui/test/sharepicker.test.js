// A share from another of the phone's apps, which the Android app's shell
// tells the page of: the places it can go across two dens, and the
// picker over them, whose pick puts the share in that place's draft after
// what it holds, opens the place and closes, asking the shell for the
// files once, in the pick's own tap; and a draft that can't take the
// files, or files that didn't all come, which the picker says, staying
// open.

import { answers, asked, browser, click, findAll, has, later, list, settle, status, until, view } from './page.js';
import assert from 'node:assert/strict';
import { after, afterEach, test } from 'node:test';
import { h, render as mount } from 'preact';
import { shareList } from '../src/core/switcher.js';

// An upload's progress has a socket of its own.
globalThis.location = globalThis.window.location;
const Stream = globalThis.WebSocket;
globalThis.WebSocket = new Proxy(Stream, {
    construct: (Target, args) => (String(args[0]).includes('/progress/') ? { close() {}, send() {} } : new Target(...args)),
});
const xhrs = [];
globalThis.XMLHttpRequest = class {
    upload = {};
    open(method, url) {
        this.url = url;
        xhrs.push(this);
    }
    setRequestHeader() {}
    send() {}
    abort() {
        this.onabort?.();
        this.onloadend?.();
    }
};
// The picker's input, which the pick clicks: in a browser it opens the
// chooser, and here it counts. A browser names its cancel event in lower
// case, as Preact then does.
let clicks = 0;
Object.assign(Object.getPrototypeOf(document.createElement('input')), { oncancel: null, click: () => clicks++ });

browser.open('/');
const { SharePicker, added, refusal } = await import('../src/chat/sharepicker.jsx');
const { changeDraft, draftOf, forgetAll } = await import('../src/chat/drafts.js');
const { dens } = await import('../src/chat/denstore.js');

const box = document.createElement('div');
after(() => {
    mount(null, box);
    dens().stop();
});
afterEach(async () => {
    // A pick opens its place by a move that lands a task later: the next
    // test starts once it has, at the address it left.
    await until(() => browser.resting(), 'the history at rest');
    await settle();
    mount(null, box);
    forgetAll();
    clicks = 0;
    xhrs.length = 0;
});

// Two dens, a and b, each with two text channels, a voice channel, a DM
// with Bo, member 2, and a gated DM with Cy, member 3, whose account the
// den never kept; Bo is one person across both by the dens list's people.
const T0 = Date.UTC(2026, 0, 1);
const den = (id, more = {}) => view(id, {
    keeps_identities: true, has_notes: true, limits: { file_size: id === 'a' ? 1000 : 2000 },
    members: [{ id: '1', username: 'me', display_name: 'Me' }, { id: '2', username: 'bo', display_name: `Bo of ${id}`, identity: 'i' },
        { id: '3', username: 'cy', display_name: `Cy of ${id}` }],
    channels: [
        { id: '10', kind: 'text', name: `general-${id}`, position: 0 }, { id: '11', kind: 'text', name: `random-${id}`, position: 1 },
        { id: '12', kind: 'voice', name: `lounge-${id}`, position: 2 },
        { id: '40', kind: 'dm', members: ['1', '2'] }, { id: '41', kind: 'dm', members: ['1', '3'] },
    ],
    read_states: [
        { channel_id: '10', mention_count: 0 }, { channel_id: '11', mention_count: 0 },
        { channel_id: '40', mention_count: 0, last_message_id: '5', message_id: '5', last_message_at: id === 'a' ? T0 : T0 + 60000 },
    ],
    ...more,
});
const BO = [{ den_id: 'a', member_id: '2' }, { den_id: 'b', member_id: '2' }];
const densList = [status('a'), status('b')];
const states = (a = {}, b = {}) => new Map([['a', den('a', a)], ['b', den('b', b)]]);
const keys = (entries) => entries.map((e) => e.key);
const none = () => false;

test('a share may go to every text channel of the dens connected now, each person once and the notes once, never a voice channel or a den', () => {
    const all = shareList(densList, states({}, { forward: false }), 'a', '', [BO], T0 + 120000, none);
    assert.deepEqual(keys(all), ['a:text:10', 'a:text:11', 'a:notes:', 'b:text:10', 'b:text:11', 'b:dm:40'],
        "the open den's first; text channels whatever the den keeps of forwards; Bo through b's thread, the newer; notes not made, at the first den keeping them");
    const bo = all.find((e) => e.kind === 'dm');
    assert.deepEqual([bo.den, bo.id, bo.name, bo.dens.map((d) => d.id)], ['b', '40', 'Bo of b', ['b']], 'the den it goes through, named');
    assert.deepEqual(all.map((e) => e.limits.file_size), [1000, 1000, 1000, 2000, 2000, 2000], "each with its den's limits");
    assert.deepEqual(keys(shareList([status('a'), status('b', { state: 'offline' })], states({}, { state: 'offline' }), 'a', '', [BO], T0, none)),
        ['a:text:10', 'a:text:11', 'a:dm:40', 'a:notes:'], 'a den offline gives nothing, and Bo goes through a');
    assert.deepEqual(keys(shareList(densList, states({ seal: false }, { seal: false }), 'a', '', [BO], T0, none)),
        ['a:text:10', 'a:text:11', 'b:text:10', 'b:text:11'], 'without the seal, no DM and no notes');
});

test("a DM whose box is held, as by a den that keeps no member's account, is left out, and so is one whose member left", () => {
    const gated = shareList(densList, states({ keeps_identities: false }), 'a', 'bo', [], T0, none);
    assert.deepEqual(keys(gated), ['b:dm:40'], "Bo of a's box is held");
    const left = shareList(densList, states({}, {
        members: [{ id: '1', username: 'me', display_name: 'Me' }, { id: '2', username: 'bo', display_name: 'Bo of b', identity: 'i', left_at: 5 }],
    }), 'a', 'bo', [], T0, none);
    assert.deepEqual(keys(left), ['a:dm:40']);
    assert.deepEqual(keys(shareList(densList, states(), 'a', 'cy', [], T0, none)), [], "Cy's DMs are held in both");
});

test("a person's share goes through the thread that holds a draft, which their box opens on, and the notes through theirs", () => {
    const drafted = (den, channel) => den === 'a' && (channel === '40' || channel === '95');
    const notes = (id, channel, at) => ({
        channels: [...den(id).channels, { id: channel, kind: 'notes', members: ['1'] }],
        read_states: [...den(id).read_states, { channel_id: channel, mention_count: 0, last_message_id: '7', message_id: '7', last_message_at: at }],
    });
    const withNotes = new Map([['a', den('a', notes('a', '95', T0))], ['b', den('b', notes('b', '96', T0 + 60000))]]);
    assert.deepEqual(keys(shareList(densList, withNotes, 'a', '', [BO], T0 + 120000, none)).filter((k) => !k.includes(':text:')), ['b:dm:40', 'b:notes:96'],
        'with no draft, the newest');
    assert.deepEqual(keys(shareList(densList, withNotes, 'a', '', [BO], T0 + 120000, drafted)).filter((k) => !k.includes(':text:')), ['a:dm:40', 'a:notes:95'],
        "a's, which holds a draft");
});

test("a share's text goes after what the draft holds, and a draft that can't take its files says why", () => {
    assert.equal(added('', 'shared'), 'shared');
    assert.equal(added('mine', 'shared'), 'mine\nshared');
    assert.equal(added('mine ', 'shared'), 'mine shared');
    assert.equal(added('mine\n', 'shared'), 'mine\nshared');
    assert.equal(added('mine', ''), 'mine');
    const draft = (more) => ({ ...draftOf('a', '10'), ...more });
    assert.equal(refusal(draft({ poll: { options: [] } }), 0), '', 'text alone goes to a poll');
    assert.match(refusal(draft({ poll: { options: [] } }), 1), /poll/);
    assert.equal(refusal(draft({ files: Array(8).fill({}) }), 2), '');
    assert.equal(refusal(draft({ files: Array(9).fill({}) }), 2), 'A message holds at most 10 files, and the one there has 9.');
    assert.equal(refusal(draft({}), 11), 'A message holds at most 10 files.');
});

// The picker, over the service's answers.
Object.assign(answers, {
    'GET /api/dens': { ...list(1, ...densList), people: [BO] },
    'GET /api/dens/a/state': den('a'),
    'GET /api/dens/b/state': den('b'),
    'POST /api/dens/a/notes': { id: '95' },
});
const row = (key) => box.find(has('data-switch', key));
const input = () => box.find(has('data-share-files'));
const picker = () => box.find(has('data-share-picker'));
const shown = () => box.textContent;
const file = (name) => ({ name, size: 3, type: 'text/plain' });
let closed = 0;
// The ID the shell gives a share that has files, which the picker's input
// asks by.
const ID = '0123456789abcdef0123456789abcdef';
async function open(share, wait) {
    closed = 0;
    mount(h(SharePicker, { share: share.files ? { id: ID, ...share } : share, onClose: () => closed++, wait }), box);
    await until(() => row('b:text:10'), 'the places');
}
async function choose(f) {
    const at = input();
    at.files = f;
    at.dispatch('change', { currentTarget: at });
    await settle(10);
}

test("text alone goes in the place's draft after what's there, and the place opens; no chooser is asked", async () => {
    changeDraft('a', '10', { text: 'mine' });
    await open({ files: 0, text: 'look at this' });
    assert.equal(input(), null, 'no input for no files');
    click(row('a:text:10'));
    await until(() => closed, 'the picker closed');
    assert.equal(draftOf('a', '10').text, 'mine\nlook at this');
    await until(() => browser.path() === '/den/a/10', 'the place opened');
    assert.equal(clicks, 0);
});

test("files come through the picker's own input, clicked in the pick's handler, and land in the place's draft with the text", async () => {
    await open({ files: 2, text: 'two' });
    const at = input();
    assert.deepEqual([at.attributes.type, 'multiple' in at.attributes || at.multiple, at.attributes.accept], ['file', true, `application/x-dens-share-${ID}`],
        "asking by the share's own ID, which the shell answers alone");
    click(row('b:text:11'));
    assert.equal(clicks, 1, 'clicked as the row was');
    assert.equal(draftOf('b', '11').text, '', 'nothing in the draft before the files come');
    await choose([file('one.txt'), file('two.txt')]);
    await until(() => closed, 'the picker closed');
    const d = draftOf('b', '11');
    assert.deepEqual([d.text, d.files.map((f) => f.name)], ['two', ['one.txt', 'two.txt']]);
    assert.deepEqual(xhrs.map((x) => x.url.split('?')[0]), ['/api/dens/b/uploads', '/api/dens/b/uploads'], "uploading to the place's den");
    await until(() => browser.path() === '/den/b/11', 'the place opened');
});

test('a draft that holds a poll, or would hold too many files, takes none: the picker says why, stays open and asks for nothing', async () => {
    changeDraft('a', '10', { text: 'Lunch?', poll: { options: ['yes', 'no'] } });
    changeDraft('a', '11', { files: Array.from({ length: 9 }, (_, i) => ({ key: -1 - i, den: 'a', channel: '11', name: `${i}.txt`, size: 1 })) });
    await open({ files: 2, text: 'two' });
    click(row('a:text:10'));
    await settle(10);
    assert.match(shown(), /The message there is a poll, which takes no files\./);
    click(row('a:text:11'));
    await settle(10);
    assert.match(shown(), /A message holds at most 10 files, and the one there has 9\./);
    assert.deepEqual([clicks, closed, !!picker()], [0, 0, true]);
    assert.deepEqual([draftOf('a', '10').text, draftOf('a', '11').text, draftOf('a', '11').files.length], ['Lunch?', '', 9], 'nothing added');
    click(row('b:text:10'));
    await choose([file('one.txt'), file('two.txt')]);
    await until(() => closed, 'the picker closed');
    assert.deepEqual(draftOf('b', '10').files.map((f) => f.name), ['one.txt', 'two.txt'], 'another place takes them');
});

test("files that didn't all come are said, and the next pick adds what came without asking again", async () => {
    await open({ files: 3, text: 'three' });
    click(row('a:text:10'));
    await choose([file('one.txt')]);
    assert.match(shown(), /2 of the shared files couldn't be read\./);
    assert.deepEqual([closed, draftOf('a', '10').text], [0, ''], 'nothing added');
    click(row('b:text:10'));
    await until(() => closed, 'the picker closed');
    assert.equal(clicks, 1, 'asked once');
    assert.deepEqual([draftOf('b', '10').text, draftOf('b', '10').files.map((f) => f.name)], ['three', ['one.txt']]);
});

test('a chooser that gives no files, as when the shell let them go, is said', async () => {
    await open({ files: 1, text: '' });
    click(row('a:text:10'));
    input().dispatch('cancel', {});
    await settle(10);
    assert.match(shown(), /The shared files couldn't be read\./);
    assert.deepEqual([closed, draftOf('a', '10').files.length], [0, 0]);
});

test("a chooser that never answers, as an older WebView's given no files, is one that gave none: the next pick takes the text and asks no more", async () => {
    await open({ files: 1, text: 'a caption' }, 20);
    click(row('a:text:10'));
    await until(() => /The shared files couldn't be read\./.test(shown()), 'the picker saying so');
    assert.deepEqual([closed, draftOf('a', '10').text], [0, ''], 'nothing added');
    click(row('b:text:10'));
    await until(() => closed, 'the picker closed');
    assert.equal(clicks, 1, 'asked once');
    assert.deepEqual([draftOf('b', '10').text, draftOf('b', '10').files.length], ['a caption', 0]);
});

test("a pick whose picker closed before its place was ready lands nowhere, and takes no newer share's picker with it", async () => {
    const solo = { ...list(3, status('a')), people: [] };
    const notes = later();
    answers['GET /api/dens'] = solo;
    answers['POST /api/dens/a/notes'] = notes.answer;
    const at = browser.path();
    closed = 0;
    try {
        mount(h(SharePicker, { share: { files: 0, text: 'first' }, onClose: () => closed++ }), box);
        await until(() => row('a:notes:'), 'the notes, not made');
        click(row('a:notes:'));
        await until(() => notes.asked === 1, 'the notes asked for');
        // The member gives up and shares again: a newer picker shows.
        mount(h(SharePicker, { share: { files: 0, text: 'second' }, onClose: () => closed++ }), box);
        await until(() => row('a:notes:'), 'the newer picker');
        notes.give({ id: '95' });
        await settle(20);
        assert.equal(draftOf('a', '95').text, '', "nothing in the notes' draft");
        assert.deepEqual([closed, !!picker(), browser.path()], [0, true, at], 'the newer picker stays, and the page where it was');
    } finally {
        answers['GET /api/dens'] = { ...list(1, ...densList), people: [BO] };
        answers['POST /api/dens/a/notes'] = { id: '95' };
    }
});

test('the notes are made as they are picked, and take the share', async () => {
    const solo = { ...list(2, status('a')), people: [] };
    answers['GET /api/dens'] = solo;
    try {
        mount(h(SharePicker, { share: { files: 0, text: 'note to self' }, onClose: () => closed++ }), box);
        await until(() => row('a:notes:'), 'the notes, not made');
        click(row('a:notes:'));
        await until(() => closed, 'the picker closed');
        assert.ok(asked.includes('POST /api/dens/a/notes'), 'made');
        assert.equal(draftOf('a', '95').text, 'note to self');
        await until(() => browser.path() === '/den/a/95', 'the notes opened');
    } finally {
        answers['GET /api/dens'] = { ...list(1, ...densList), people: [BO] };
    }
});

test("a newer share takes the picker's place, with nothing of the last one's", async () => {
    await open({ files: 2, text: 'first' });
    click(row('a:text:10'));
    await choose([file('one.txt')]);
    assert.match(shown(), /couldn't be read/);
    mount(h(SharePicker, { share: { files: 0, text: 'second' }, onClose: () => closed++ }), box);
    await until(() => row('b:text:10'), 'the places again');
    assert.doesNotMatch(shown(), /couldn't be read/);
    click(row('b:text:10'));
    await until(() => closed, 'the picker closed');
    assert.deepEqual([draftOf('b', '10').text, draftOf('b', '10').files.length], ['second', 0]);
    assert.equal(findAll(box, has('data-share-files')).length, 0);
});

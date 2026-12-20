// The page's memory of drafts, from outside any pane: the setter for text
// and the adder for files a share calls, a list hearing only a draft's
// holding something flip, uploads that land and go, a file past the hour
// sent again, what ends a draft and what doesn't, the DMs list's rows
// and the notes' row marked with a pencil, and a photo or a video sent
// full size or smaller wherever its upload is.

import { answers, asked, browser, click, findAll, has, hear, later, list, sent, settle, status, until, view } from './page.js';
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { h, render as mount } from 'preact';

// An upload's progress has a socket of its own, which mustn't take the
// place of the page's stream that hear speaks on: follows keeps them, and
// progress says how far the last upload is, as the service does.
globalThis.location = globalThis.window.location;
const Stream = globalThis.WebSocket;
const follows = [];
globalThis.WebSocket = new Proxy(Stream, {
    construct: (Target, args) => (String(args[0]).includes('/progress/') ? follows[follows.push({ close() {}, send() {} }) - 1] : new Target(...args)),
});
const progress = (stage, done = 0) => follows.at(-1).onmessage({ data: JSON.stringify({ t: 'progress', stage, done }) });
// Each upload waits for the test to finish or fail it.
const xhrs = [];
globalThis.XMLHttpRequest = class {
    upload = {};
    aborted = false;
    open(method, url) {
        this.url = url;
        xhrs.push(this);
    }
    setRequestHeader() {}
    send() {}
    abort() {
        this.aborted = true;
        this.onabort?.();
        this.onloadend?.();
    }
    finish(answer) {
        Object.assign(this, { status: 200, responseText: JSON.stringify(answer) });
        this.onload();
        this.onloadend();
    }
};
const query = (x) => Object.fromEntries(new URL(x.url, 'http://localhost').searchParams);

browser.open('/');
const drafts = await import('../src/chat/drafts.js');
const { DMsList } = await import('../src/chat/dmsplace.jsx');
const { dens, useDensList } = await import('../src/chat/denstore.js');
const { addDraftFiles, changeDraft, changeFile, draftOf, forgetAll, holds, moveDraft, refreshDraft, removeFile, sendAs, setDraftText, takeDraft, useDraftMarks, FRESH } = drafts;

const root = document.createElement('div');
afterEach(async () => {
    mount(null, root);
    forgetAll();
    await settle(10);
});

const file = (name = 'notes.txt', type = 'text/plain') => ({ name, size: 3, type });
const deleted = (den, id) => asked.filter((k) => k === `DELETE /api/dens/${den}/uploads/${id}`).length;
let version = 1;
const said = (...ds) => hear({ t: 'dens', d: list(++version, ...ds) });

answers['GET /api/dens'] = list(1, status('a'), status('b'));
answers['GET /api/dens/a/state'] = view('a');
answers['GET /api/dens/b/state'] = view('b');

// A box hears its draft from the draw that shows it, not from some time
// after: what's typed the moment the box moves to another place is in the
// box the member sends from, whenever the browser next paints.
test('a box that moves to another place hears what is written there at once', async () => {
    let shown = null;
    const part = (d) => d.text;
    function Box({ channel }) {
        shown = drafts.useDraft('a', channel, part);
        return null;
    }
    function Marks() {
        shown = [...useDraftMarks()].join(' ');
        return null;
    }
    const turns = async () => {
        for (let i = 0; i < 10; i++) await Promise.resolve();
    };
    mount(h(Box, { channel: '10' }), root);
    await settle(20);
    mount(h(Box, { channel: '11' }), root);
    setDraftText('a', '11', 'typed at once');
    await turns();
    assert.equal(shown, 'typed at once');
    setDraftText('a', '10', 'elsewhere');
    await turns();
    assert.equal(shown, 'typed at once', 'and nothing of the place it left');

    mount(null, root);
    mount(h(Marks), root);
    setDraftText('a', '12', 'marked at once');
    await turns();
    assert.match(shown, /a:12/);
});

// A draft's uploads outlast the pane they began in, and a browser keeps
// six requests to the local service at most: so two go to a den at a time
// and four in all, and a den slow to take its own holds no other den's.
test("a den's uploads go two at a time and four in all, each starting as another ends, and one taken off while it waits never goes", async () => {
    xhrs.length = 0;
    const went = () => xhrs.map((x) => `${x.url.split('/')[3]}:${query(x).channel}`);
    const done = (x, id) => x.finish({ id, name: 'f.txt', size: 3, type: 'text/plain' });
    addDraftFiles('a', '10', [file('1.txt'), file('2.txt'), file('3.txt')], {});
    addDraftFiles('a', '11', [file('4.txt')], {});
    assert.deepEqual(went(), ['a:10', 'a:10'], 'two to a den at a time, whatever the channel');
    addDraftFiles('b', '10', [file('5.txt'), file('6.txt'), file('7.txt')], {});
    assert.deepEqual(went().slice(2), ['b:10', 'b:10'], 'another den goes beside it');
    addDraftFiles('c', '10', [file('8.txt')], {});
    assert.equal(xhrs.length, 4, 'and four in all');

    // The third of a's is taken off while it waits: it never goes.
    removeFile('a', '10', draftOf('a', '10').files[2].key);
    done(xhrs[0], 'u1');
    await settle(10);
    assert.deepEqual(went().slice(4), ['a:11'], "a's next goes as one of its two ends, and not the one taken off");
    // Den a takes nothing more: b's and c's still go.
    done(xhrs[2], 'u5');
    await settle(10);
    assert.deepEqual(went().slice(5), ['b:10']);
    done(xhrs[3], 'u6');
    await settle(10);
    assert.deepEqual(went().slice(6), ['c:10'], 'a den waiting for the four in all goes in its turn');
    // One stopped under way gives its turn up too.
    addDraftFiles('a', '12', [file('9.txt')], {});
    assert.equal(xhrs.length, 7);
    removeFile('a', '10', draftOf('a', '10').files[1].key);
    assert.equal(xhrs[1].aborted, true);
    await settle(10);
    assert.deepEqual(went().slice(7), ['a:12']);
    assert.equal(draftOf('a', '10').files[0].result.id, 'u1');
    for (const x of xhrs) if (!x.status && !x.aborted) x.abort();
});

// The service uploads a photo's other version before it answers a switch,
// so a switch takes a turn too; and what a message waits on as it's sent
// goes before what only waits in a draft.
test('a switch of versions takes a turn as an upload does, and a file sent again for its message goes before those waiting', async () => {
    xhrs.length = 0;
    const went = () => xhrs.map((x) => `${x.url.split('/')[3]}:${query(x).channel}`);
    const done = (x, id) => x.finish({ id, name: 'f.txt', size: 3, type: 'text/plain' });
    addDraftFiles('a', '10', [file('1.txt'), file('2.txt'), file('3.txt')], {});
    done(xhrs[0], 'u1');
    await settle(10);
    assert.equal(xhrs.length, 3, "two of den a's going again");
    answers['POST /api/dens/a/uploads/u1/switch'] = { id: 'u1b', name: '1.txt', size: 3, type: 'text/plain' };
    const switched = () => asked.filter((k) => k === 'POST /api/dens/a/uploads/u1/switch').length;
    const before = switched();
    drafts.switchVersions([draftOf('a', '10').files[0]], 'full');
    addDraftFiles('a', '11', [file('4.txt')], {});
    const again = drafts.uploadAgain([{ den: 'a', channel: '12', file: file('5.txt'), name: '5.txt', send: 'full' }]);
    await settle(10);
    assert.deepEqual([switched() - before, xhrs.length], [0, 3], "the switch and the rest wait while two of the den's are going");
    done(xhrs[1], 'u2');
    await settle(10);
    assert.deepEqual(went().slice(3), ['a:12'], "the message's file goes first, though it came last");
    assert.equal(switched() - before, 0);
    done(xhrs[2], 'u3');
    await until(() => switched() - before === 1, 'the switch, in its turn');
    await until(() => draftOf('a', '10').files[0].result.id === 'u1b', 'the other version landed');
    assert.deepEqual(went().slice(4), ['a:11'], 'and the file that waited longest after it');
    done(xhrs[3], 'u5');
    assert.equal((await again).files[0].result.id, 'u5');
    for (const x of xhrs) if (!x.status && !x.aborted) x.abort();
});

test("text and files reach a place's draft from outside any pane, and a list hears only a draft's holding something flip", async () => {
    let drawn = 0;
    let seen = null;
    function Rows() {
        drawn++;
        seen = useDraftMarks();
        return null;
    }
    mount(h(Rows), root);
    await settle(20);
    const before = drawn;

    setDraftText('a', '10', 'hello');
    await settle(20);
    assert.equal(draftOf('a', '10').text, 'hello');
    assert.ok(seen.has('a:10') && holds(draftOf('a', '10')));
    assert.equal(drawn, before + 1, 'drawn once as the draft starts holding something');
    setDraftText('a', '10', 'hello there');
    setDraftText('a', '10', 'hello there!');
    await settle(20);
    assert.equal(drawn, before + 1, 'and not again for more of the same');
    setDraftText('a', '10', '   ');
    await settle(20);
    assert.equal(drawn, before + 2, 'blank text holds nothing a row marks');
    assert.equal(seen.has('a:10'), false);

    // Files, as a share adds them: each uploads to its den and channel.
    xhrs.length = 0;
    assert.equal(addDraftFiles('a', '10', [file('one.txt'), file('two.txt')], {}), '');
    assert.equal(xhrs.length, 2);
    assert.deepEqual(xhrs.map((x) => [x.url.split('?')[0], query(x).channel]), [['/api/dens/a/uploads', '10'], ['/api/dens/a/uploads', '10']]);
    await settle(20);
    assert.ok(seen.has('a:10'), 'a file is something');
    const at = Date.now();
    xhrs[0].finish({ id: 'u1', name: 'one.txt', size: 3, type: 'text/plain' });
    await settle(10);
    const [one, two] = draftOf('a', '10').files;
    assert.equal(one.result.id, 'u1');
    assert.ok(one.uploadedAt >= at, 'remembering when its upload finished');
    assert.equal(two.result, undefined, 'the other still on its way');

    // A message holds ten files.
    const nine = Array.from({ length: 9 }, (_, i) => file(`f${i}.txt`));
    assert.equal(addDraftFiles('a', '10', nine, {}), 'A message holds at most 10 files.');
    assert.equal(draftOf('a', '10').files.length, 10);
});

test('a file taken off frees its upload, at once or as it lands, and one too large for the den goes nowhere', async () => {
    xhrs.length = 0;
    addDraftFiles('a', '10', [file('a.txt'), file('b.txt')], {});
    const [a, b] = draftOf('a', '10').files;
    xhrs[0].finish({ id: 'ua', name: 'a.txt', size: 3, type: 'text/plain' });
    await settle(10);
    removeFile('a', '10', a.key);
    assert.equal(deleted('a', 'ua'), 1, 'one up is freed');
    removeFile('a', '10', b.key);
    assert.ok(xhrs[1].aborted, 'one on its way stops');
    assert.equal(draftOf('a', '10').files.length, 0);

    // One that lands after it was taken off, the stop too late, is freed.
    xhrs.length = 0;
    addDraftFiles('a', '10', [file('c.txt')], {});
    const c = draftOf('a', '10').files[0];
    // The free before it has one of the den's turns for a moment.
    await until(() => xhrs.length === 1, "the upload's turn");
    const late = xhrs[0];
    late.abort = () => {};
    removeFile('a', '10', c.key);
    late.finish({ id: 'uc', name: 'c.txt', size: 3, type: 'text/plain' });
    await until(() => deleted('a', 'uc') === 1, 'the late upload freed');

    xhrs.length = 0;
    addDraftFiles('a', '10', [{ name: 'big.zip', size: 5000, type: 'application/zip' }], { file_size: 1000 });
    assert.equal(xhrs.length, 0);
    assert.match(draftOf('a', '10').files[0].error, /larger than this den allows \(1000 B\)/);
});

test('a file whose upload neared the hour goes up again from the page\'s copy, as the version it went as, and the old one is freed', async () => {
    xhrs.length = 0;
    addDraftFiles('a', '10', [file('photo.jpg', 'image/jpeg')], {});
    assert.equal(query(xhrs[0]).send, 'smaller', 'copies are on');
    xhrs[0].finish({ id: 'p1', name: 'photo.jpg', size: 3, type: 'image/jpeg', versions: { sent: 'full', full: { fits: true } } });
    await settle(10);
    const f = draftOf('a', '10').files[0];
    assert.equal(refreshDraft('a', '10'), false, 'nothing near the hour yet');
    assert.equal(xhrs.length, 1);

    changeFile('a', '10', f.key, { uploadedAt: Date.now() - FRESH - 1000, spoiler: true });
    assert.equal(refreshDraft('a', '10'), true);
    assert.equal(xhrs.length, 2, 'a new upload');
    assert.equal(query(xhrs[1]).send, 'full', 'as the full size it was switched to');
    assert.equal(deleted('a', 'p1'), 1, 'the old one freed');
    const again = draftOf('a', '10').files[0];
    assert.deepEqual([again.key, again.result, again.spoiler], [f.key, null, true], 'the same chip, waiting, still a spoiler');
    xhrs[1].finish({ id: 'p2', name: 'photo.jpg', size: 3, type: 'image/jpeg' });
    await settle(10);
    assert.equal(draftOf('a', '10').files[0].result.id, 'p2');
    assert.equal(refreshDraft('a', '10'), false);
});

test('a draft taken for its message frees nothing, and one moved to another den carries its text but no other editors', async () => {
    xhrs.length = 0;
    setDraftText('a', '40', 'for you');
    changeDraft('a', '40', { editors: ['2'] });
    addDraftFiles('a', '40', [file()], {});
    xhrs[0].finish({ id: 'u9', name: 'notes.txt', size: 3, type: 'text/plain' });
    await settle(10);
    const took = takeDraft('a', '40');
    assert.deepEqual([took.text, took.files.map((f) => f.result.id), took.editors], ['for you', ['u9'], ['2']]);
    assert.equal(drafts.hasDraft('a', '40'), false);
    assert.equal(deleted('a', 'u9'), 0, 'its file goes with the message');

    setDraftText('a', '40', 'moving');
    changeDraft('a', '40', { editors: ['2'] });
    moveDraft({ den: 'a', channel: '40' }, { den: 'b', channel: '40' });
    assert.deepEqual([draftOf('b', '40').text, draftOf('b', '40').editors], ['moving', []]);
    assert.equal(drafts.hasDraft('a', '40'), false);
    // Onto a draft of its own, as two threads' after a link, nothing moves.
    setDraftText('a', '40', 'mine');
    moveDraft({ den: 'a', channel: '40' }, { den: 'b', channel: '40' });
    assert.deepEqual([draftOf('a', '40').text, draftOf('b', '40').text], ['mine', 'moving']);
});

test("a deleted channel takes its draft and frees its uploads; an empty dens list, an offline den and one the list lacks take nothing", async () => {
    xhrs.length = 0;
    setDraftText('a', '11', 'in random');
    addDraftFiles('a', '11', [file()], {});
    xhrs[0].finish({ id: 'r1', name: 'notes.txt', size: 3, type: 'text/plain' });
    setDraftText('b', '10', 'in b');
    await settle(10);

    hear({ t: 'dens', d: list(++version) });
    said(status('a', { state: 'offline' }));
    said(status('a', { state: 'connecting' }));
    await settle(20);
    assert.deepEqual([draftOf('a', '11').text, draftOf('b', '10').text], ['in random', 'in b'], 'none of these is a word that a place is gone');

    hear({ t: 'den', d: { den: 'a', events: [{ t: 'channel.deleted', d: { id: '11' } }] } });
    await settle(10);
    assert.equal(drafts.hasDraft('a', '11'), false);
    assert.equal(deleted('a', 'r1'), 1);
    assert.equal(draftOf('b', '10').text, 'in b', "another den's same ID untouched");
});

test('a den that signs this device out, or that the member left, takes its drafts, and frees nothing it can no longer reach', async () => {
    xhrs.length = 0;
    setDraftText('a', '10', 'revoked');
    addDraftFiles('a', '10', [file()], {});
    xhrs[0].finish({ id: 'v1', name: 'notes.txt', size: 3, type: 'text/plain' });
    setDraftText('b', '10', 'left');
    await settle(10);
    said(status('a', { state: 'revoked' }), status('b'));
    await until(() => !drafts.hasDraft('a', '10'), "den a's draft gone");
    assert.equal(deleted('a', 'v1'), 0);
    assert.equal(draftOf('b', '10').text, 'left');
    said(status('a', { state: 'revoked' }), status('b', { state: 'removed' }));
    await until(() => !drafts.hasDraft('b', '10'), "den b's draft gone");
    said(status('a'), status('b'));
});

test("after a den's fresh ready, a draft whose channel the connected den no longer lists goes, and nothing else", async () => {
    setDraftText('a', '10', 'stays');
    setDraftText('a', '11', 'hidden now');
    setDraftText('b', '11', "b's own");
    // Not connected yet: what the service holds may be from before.
    answers['GET /api/dens/a/state'] = view('a', { state: 'offline', channels: [] });
    hear({ t: 'den', d: { den: 'a', reset: true } });
    await settle(20);
    assert.equal(draftOf('a', '11').text, 'hidden now');
    answers['GET /api/dens/a/state'] = view('a', { channels: [{ id: '10', kind: 'text', name: 'general-a', position: 0 }] });
    hear({ t: 'den', d: { den: 'a', reset: true } });
    await until(() => !drafts.hasDraft('a', '11'), 'the hidden channel\'s draft gone');
    assert.deepEqual([draftOf('a', '10').text, draftOf('b', '11').text], ['stays', "b's own"]);
    answers['GET /api/dens/a/state'] = view('a');
});

test('a reply to a message deleted, or past a retention pass, leaves its draft, and the rest stays', async () => {
    changeDraft('a', '10', { text: 'replying', reply: { id: '77', channel_id: '10', text: 'quoted' } });
    changeDraft('a', '11', { reply: { id: '77', channel_id: '11', text: 'another' } });
    hear({ t: 'den', d: { den: 'a', events: [{ t: 'message.deleted', d: { id: '77', channel_id: '10' } }] } });
    await settle(10);
    assert.deepEqual([draftOf('a', '10').reply, draftOf('a', '10').text], [null, 'replying']);
    assert.equal(draftOf('a', '11').reply.id, '77', "the same ID in another channel isn't it");
    hear({ t: 'den', d: { den: 'a', events: [{ t: 'messages.expired', d: { through: '80' } }] } });
    await settle(10);
    assert.equal(drafts.hasDraft('a', '11'), false, 'a draft that held only the reply is empty');
});

test('as Dens locks, every draft goes: its uploads stop, nothing is freed, and no row stays marked', async () => {
    let seen = null;
    function Rows() {
        seen = useDraftMarks();
        return null;
    }
    mount(h(Rows), root);
    xhrs.length = 0;
    setDraftText('a', '10', 'locked away');
    addDraftFiles('a', '10', [file('up.txt'), file('going.txt')], {});
    xhrs[0].finish({ id: 'l1', name: 'up.txt', size: 3, type: 'text/plain' });
    setDraftText('b', '11', 'and this');
    await settle(20);
    assert.deepEqual([...seen].sort(), ['a:10', 'b:11']);
    const before = asked.length;
    forgetAll();
    await settle(20);
    assert.equal(drafts.hasDraft('a', '10') || drafts.hasDraft('b', '11'), false);
    assert.ok(xhrs[1].aborted, 'the upload on its way stopped');
    assert.deepEqual(asked.slice(before).filter((k) => k.startsWith('DELETE')), [], "a locked Dens's service frees nothing");
    assert.equal(seen.size, 0);
});

test("the stream back looks again at each den holding drafts: a channel gone while it was down takes its draft", async () => {
    setDraftText('a', '11', 'gone while away');
    setDraftText('a', '10', 'still here');
    answers['GET /api/dens/a/state'] = view('a', { channels: [{ id: '10', kind: 'text', name: 'general-a', position: 0 }] });
    hear({ t: 'reconnected' });
    await until(() => !drafts.hasDraft('a', '11'), "the gone channel's draft");
    assert.equal(draftOf('a', '10').text, 'still here');
    answers['GET /api/dens/a/state'] = view('a');
});

// The DMs list as the frame holds it, over the store.
function Page({ open = null }) {
    const listed = useDensList();
    return listed ? h(DMsList, { dens: listed.dens, open }) : null;
}
const people = (id) => [{ id: '1', username: 'me', display_name: 'Me' }, { id: '2', username: 'bo', display_name: `Bo of ${id}` }];
const dmView = (id) => view(id, {
    has_notes: true, members: people(id),
    channels: [{ id: '10', kind: 'text', name: 'general', position: 0 }, { id: '40', kind: 'dm', members: ['1', '2'] }, { id: '70', kind: 'notes', members: ['1'] }],
    read_states: [{ channel_id: '10', mention_count: 0 }, { channel_id: '40', mention_count: 0, last_message_at: id === 'a' ? 2000 : 1000 }, { channel_id: '70', mention_count: 0 }],
});
const item = (key) => root.find(has('data-dms-item', key));
const notesRow = () => root.find(has('data-notes-row'));
const label = (n) => n.find((x) => x.localName === 'button').attributes['aria-label'] || '';

test("the DMs list marks a row whose draft holds something, of any of its threads, and the notes' row, but not the one open", async () => {
    answers['GET /api/dens/a/state'] = dmView('a');
    answers['GET /api/dens/b/state'] = dmView('b');
    said(status('a'), status('b'));
    await dens().reload('a');
    await dens().reload('b');
    mount(h(Page), root);
    await until(() => item('a:40') && item('b:40') && notesRow(), 'the rows');
    assert.equal(findAll(root, has('data-draft')).length, 0);

    setDraftText('a', '40', 'to Bo');
    await until(() => 'data-draft' in item('a:40').attributes, "Bo's row marked");
    assert.ok(item('a:40').find(has('data-draft-mark')), 'with the pencil');
    assert.match(label(item('a:40')), /, draft/);
    assert.equal('data-draft' in item('b:40').attributes, false);
    setDraftText('a', '40', '');
    await until(() => !('data-draft' in item('a:40').attributes), 'and unmarked as it empties');
    assert.equal(item('a:40').find(has('data-draft-mark')), null);

    // A poll or a file is something too; a reply alone isn't.
    changeDraft('a', '40', { reply: { id: '5', channel_id: '40', text: 'hi' } });
    await settle(20);
    assert.equal('data-draft' in item('a:40').attributes, false);
    changeDraft('a', '40', { reply: null });

    // The notes' row, any den's notes.
    setDraftText('b', '70', 'a note');
    await until(() => 'data-draft' in notesRow().attributes, "the notes' row marked");
    assert.ok(notesRow().find(has('data-draft-mark')));
    assert.match(label(notesRow()), /^Notes, .*, draft$/);

    // Open, a row's pane shows its draft, so it has no pencil.
    setDraftText('a', '40', 'to Bo');
    mount(h(Page, { open: { den: 'a', id: '40' } }), root);
    await settle(20);
    assert.equal('data-draft' in item('a:40').attributes, false);
    assert.ok('data-draft' in notesRow().attributes);
    mount(h(Page, { open: { den: 'b', id: '70' } }), root);
    await until(() => !('data-draft' in notesRow().attributes) && 'data-draft' in item('a:40').attributes, 'the notes open instead');

    // One person in both dens is one row, marked by either thread's draft.
    setDraftText('a', '40', '');
    setDraftText('b', '40', 'through b');
    hear({ t: 'dens', d: { ...list(++version, status('a'), status('b')), people: [[{ den_id: 'a', member_id: '2' }, { den_id: 'b', member_id: '2' }]] } });
    await until(() => findAll(root, has('data-dms-item')).length === 1, 'one row for Bo');
    const merged = findAll(root, has('data-dms-item'))[0];
    assert.equal(merged.attributes['data-dms-item'], 'a:40', "drawn from den a's newer thread");
    assert.ok('data-draft' in merged.attributes, "marked by den b's draft");
    said(status('a'), status('b'));
});

test('closing a DM drops its draft and frees its uploads', async () => {
    answers['GET /api/dens/a/state'] = dmView('a');
    said(status('a'));
    await dens().reload('a');
    mount(h(Page), root);
    await until(() => item('a:40'), "Bo's row");
    xhrs.length = 0;
    setDraftText('a', '40', 'never mind');
    addDraftFiles('a', '40', [file()], {});
    xhrs[0].finish({ id: 'd1', name: 'notes.txt', size: 3, type: 'text/plain' });
    await until(() => 'data-draft' in item('a:40').attributes, 'the row marked');
    answers['POST /api/dens/a/dms/40/close'] = {};
    click(item('a:40').find(has('aria-label', 'Close the DM with Bo of a')));
    await until(() => !drafts.hasDraft('a', '40'), 'the draft gone');
    assert.equal(deleted('a', 'd1'), 1);
});

test("closing a row of two dens' threads drops the draft of each that closed, whatever the other den answered", async () => {
    answers['GET /api/dens/a/state'] = dmView('a');
    answers['GET /api/dens/b/state'] = dmView('b');
    hear({ t: 'dens', d: { ...list(++version, status('a'), status('b')), people: [[{ den_id: 'a', member_id: '2' }, { den_id: 'b', member_id: '2' }]] } });
    await dens().reload('a');
    await dens().reload('b');
    mount(h(Page), root);
    await until(() => findAll(root, has('data-dms-item')).length === 1, 'one row for Bo');
    setDraftText('a', '40', 'for a');
    setDraftText('b', '40', 'for b');
    // Den b closes its DM; den a, asked too, answers that it can't.
    delete answers['POST /api/dens/a/dms/40/close'];
    answers['POST /api/dens/b/dms/40/close'] = {};
    const row = findAll(root, has('data-dms-item'))[0];
    click(row.find((n) => /^Close the DM with/.test(n.attributes?.['aria-label'] || '')));
    await until(() => !drafts.hasDraft('b', '40'), "den b's draft gone");
    await settle(20);
    assert.equal(draftOf('a', '40').text, 'for a', "den a's, whose DM didn't close, kept");
    said(status('a'), status('b'));
});


// A video with its two versions, as an upload answers with one: sent is
// the version that went, and fits whether the den takes its full size.
const clip = (id, sent, fits = true) => ({
    id, name: 'clip.mp4', size: sent === 'full' ? 9_000_000 : 1_000_000, type: 'video/mp4',
    versions: { sent, full: { type: 'video/mp4', size: 9_000_000, fits }, smaller: { type: 'video/mp4', size: 1_000_000, fits: true } },
});
// added adds a video to a place's draft, and gives what a test asks of it.
function added(channel) {
    xhrs.length = 0;
    addDraftFiles('a', channel, [file('clip.mp4', 'video/mp4')], {});
    const f = () => draftOf('a', channel).files[0];
    const full = `POST /api/dens/a/progress/${f().progressKey}/full`;
    answers[full] = { ok: true };
    return {
        f,
        key: f().key,
        askedFull: () => asked.filter((k) => k === full).length,
        switches: (id) => asked.filter((k) => k === `POST /api/dens/a/uploads/${id}/switch`).length,
    };
}

test("the full size asked for before a video's copy is being made waits for it, and is asked of the service once, which answers with the full size alone", async () => {
    const { f, key, askedFull } = added('20');
    sendAs('a', '20', key, 'full');
    assert.deepEqual([f().wantsFull, askedFull()], [true, 0], 'nothing the service can be asked yet');
    progress('preparing');
    assert.equal(askedFull(), 0);
    progress('copying', 0.1);
    progress('copying', 0.2);
    await settle(10);
    assert.equal(askedFull(), 1, 'asked as the copy starts, once');
    sendAs('a', '20', key, 'smaller');
    assert.equal(f().wantsFull, true, "what the service was asked isn't taken back");
    xhrs[0].finish({ id: 'u1', name: 'clip.mp4', size: 9_000_000, type: 'video/mp4' });
    await settle(10);
    assert.deepEqual([f().result.id, !!f().wantsFull, !!f().switching], ['u1', false, false], 'up at its full size, with no version to switch');
    sendAs('a', '20', key, 'smaller');
    await settle(10);
    assert.equal(!!f().switching, false, 'and none to go smaller as');
});

test("the full size asked for while the copy is made is asked at once, and a file up as its copy all the same is switched, as the comparison's switch does", async () => {
    const { f, key, askedFull, switches } = added('21');
    progress('copying', 0.9);
    // The service refuses: the copy was done as the page asked.
    delete answers[`POST /api/dens/a/progress/${f().progressKey}/full`];
    sendAs('a', '21', key, 'full');
    await settle(10);
    assert.equal(askedFull(), 1);
    const other = later();
    answers['POST /api/dens/a/uploads/u2/switch'] = other.answer;
    xhrs[0].finish(clip('u2', 'smaller'));
    await until(() => switches('u2') === 1, 'the switch');
    assert.deepEqual(sent['POST /api/dens/a/uploads/u2/switch'], { to: 'full' });
    assert.deepEqual([f().switching, f().switchTo, !!f().wantsFull], [true, 'full', false], 'on its way to its full size');
    other.give(clip('u3', 'full'));
    await until(() => f().result.id === 'u3', 'the full size up');
    assert.deepEqual([f().switching, f().switchTo], [false, '']);

    // Up, Send smaller and Send full size each switch it.
    answers['POST /api/dens/a/uploads/u3/switch'] = clip('u4', 'smaller');
    sendAs('a', '21', key, 'full');
    await settle(10);
    assert.equal(switches('u3'), 0, 'it goes full size already');
    sendAs('a', '21', key, 'smaller');
    await until(() => f().result.id === 'u4', 'the copy up again');
    assert.deepEqual(sent['POST /api/dens/a/uploads/u3/switch'], { to: 'smaller' });
});

test("a wish for the full size is taken back while the service wasn't asked, and one the den won't take leaves the copy", async () => {
    const one = added('22');
    sendAs('a', '22', one.key, 'full');
    sendAs('a', '22', one.key, 'smaller');
    assert.equal(!!one.f().wantsFull, false);
    progress('copying', 0.5);
    xhrs[0].finish(clip('u5', 'smaller'));
    await settle(20);
    assert.deepEqual([one.askedFull(), one.switches('u5'), one.f().result.id], [0, 0, 'u5'], 'the copy went, as first asked');

    // Asked while the file is still on its way to the service, and up as
    // a copy whose full size is over the den's limit.
    const two = added('23');
    sendAs('a', '23', two.key, 'full');
    xhrs[0].finish(clip('u6', 'smaller', false));
    await settle(20);
    assert.deepEqual([two.switches('u6'), !!two.f().wantsFull, !!two.f().switching], [0, false, false]);
    sendAs('a', '23', two.key, 'full');
    await settle(10);
    assert.equal(two.switches('u6'), 0, "nor does a press once it's up");
});

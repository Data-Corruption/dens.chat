// What takes a turn with a draft's uploads, and what gives it back: a
// video's preview, which the den says an upload wants, is made in its
// upload's turn and stops with it; a den that never takes one is left
// after a while; and a switch of versions, and a file going up again for
// its message, stop as their file or their den goes, or Dens locks; and
// freeing what a file took, which waits on the den too. A request the
// page couldn't stop would hold its turn, and one outside the turns a
// connection to the local service, for as long as a den liked.

import { answers, asked, browser, list, settle, status, until, view } from './page.js';
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';

globalThis.location = globalThis.window.location;
const Stream = globalThis.WebSocket;
globalThis.WebSocket = new Proxy(Stream, {
    construct: (Target, args) => (String(args[0]).includes('/progress/') ? { close() {}, send() {} } : new Target(...args)),
});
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
        if (this.status || this.aborted) return;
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
// A request held here never answers: it ends only as the page stops it,
// as a den that takes a request and says nothing leaves it.
const held = [];
// With frees set, a den holds each free too.
const holding = { frees: false };
const plain = globalThis.fetch;
globalThis.fetch = (path, opts = {}) => {
    const key = `${opts.method || 'GET'} ${path.split('?')[0]}`;
    if (!/\/(thumb|switch)$/.test(key) && !(holding.frees && key.startsWith('DELETE '))) return plain(path, opts);
    asked.push(key);
    return new Promise((resolve, reject) => {
        const h = { key, stopped: false };
        held.push(h);
        const stop = () => {
            h.stopped = true;
            reject(new DOMException('The operation was aborted.', 'AbortError'));
        };
        if (opts.signal?.aborted) stop();
        else opts.signal?.addEventListener('abort', stop);
    });
};
// The browser plays any video at once, and draws its frame.
const make = document.createElement.bind(document);
document.createElement = (tag) => {
    if (tag === 'canvas') return { getContext: () => ({ drawImage() {} }), toBlob: (done) => done(new Blob(['frame'])) };
    if (tag !== 'video') return make(tag);
    const video = {
        videoWidth: 640,
        videoHeight: 360,
        removeAttribute() {},
        load() {},
        set src(_) {
            setTimeout(() => video.onloadeddata?.(), 0);
        },
    };
    return video;
};

browser.open('/');
const drafts = await import('../src/chat/drafts.js');
const { addPreview } = await import('../src/chat/files.jsx');
const { addDraftFiles, draftOf, forgetAll, forgetDen, removeFile } = drafts;

afterEach(async () => {
    for (const x of xhrs) x.abort();
    forgetAll();
    await settle(10);
    xhrs.length = 0;
    held.length = 0;
    holding.frees = false;
});

const file = (name) => ({ name, size: 3, type: 'text/plain' });
const went = () => xhrs.map((x) => new URL(x.url, 'http://localhost').searchParams.get('channel'));
const freed = (id) => asked.filter((k) => k === `DELETE /api/dens/a/uploads/${id}`).length;
const video = (id) => ({ id, name: 'clip.webm', size: 3, type: 'video/webm', width: 640, height: 360 });

answers['GET /api/dens'] = list(1, status('a'), status('b'));
answers['GET /api/dens/a/state'] = view('a');
answers['GET /api/dens/b/state'] = view('b');

test("a video's preview is made in its upload's turn, and stops with its file", async () => {
    addDraftFiles('a', '10', [file('1.webm'), file('2.txt'), file('3.txt')], {});
    assert.deepEqual(went(), ['10', '10'], 'two to a den at a time');
    // The den says the first is a video with no preview: the page draws
    // one and sends it, which the den never takes.
    xhrs[0].finish(video('u1'));
    await settle(20);
    assert.deepEqual(held.map((h) => h.key), ['POST /api/dens/a/uploads/u1/thumb'], 'the preview goes to the den');
    assert.equal(xhrs.length, 2, "the den's third upload waits while the preview has the first's turn");
    assert.equal(draftOf('a', '10').files[0].result, undefined, 'and the message waits for it');

    removeFile('a', '10', draftOf('a', '10').files[0].key);
    await settle(20);
    assert.equal(held[0].stopped, true, "taking the file off stops its preview's request");
    assert.equal(xhrs.length, 3, 'which gives its turn to the next');
    assert.equal(freed('u1'), 1, 'and frees what it uploaded');
});

test('a den that never takes a preview is left after a while, and the upload goes without one', async () => {
    const before = held.length;
    const up = await addPreview('a', video('u2'), undefined, 30);
    assert.equal(held.length, before + 1);
    assert.equal(held[before].stopped, true, 'the request is stopped');
    assert.deepEqual(up, video('u2'), 'and the upload is as it was');
});

test("a preview's request stops as the page stops it, before it's drawn too", async () => {
    const stop = new AbortController();
    const made = addPreview('a', video('u3'), stop.signal);
    stop.abort();
    assert.deepEqual(await made, video('u3'));
    assert.equal(held.length, 0, 'nothing was sent');
});

test('a switch of versions stops with its file, and gives its turn back', async () => {
    addDraftFiles('a', '10', [file('1.jpg'), file('2.txt')], {});
    xhrs[0].finish({ id: 'p1', name: '1.jpg', size: 3, type: 'image/jpeg' });
    xhrs[1].finish({ id: 'p2', name: '2.txt', size: 3, type: 'text/plain' });
    await settle(10);
    // The den takes the switch and never answers; another switch has the
    // den's other turn, so a third file waits.
    drafts.switchVersions([draftOf('a', '10').files[0], draftOf('a', '10').files[1]], 'full');
    addDraftFiles('a', '11', [file('3.txt')], {});
    await settle(10);
    assert.deepEqual(held.map((h) => h.key), ['POST /api/dens/a/uploads/p1/switch', 'POST /api/dens/a/uploads/p2/switch']);
    assert.equal(xhrs.length, 2, "the den's two turns are the switches'");

    removeFile('a', '10', draftOf('a', '10').files[0].key);
    await settle(10);
    assert.equal(held[0].stopped, true, 'the file taken off stops its switch');
    assert.equal(held[1].stopped, false);
    assert.deepEqual(went().slice(2), ['11'], 'and the file waiting goes in its turn');
});

test('a draft dropped, its den gone, stops its switches, and Dens locking stops them all', async () => {
    addDraftFiles('a', '10', [file('1.jpg')], {});
    addDraftFiles('b', '10', [file('2.jpg')], {});
    xhrs[0].finish({ id: 'p1', name: '1.jpg', size: 3, type: 'image/jpeg' });
    xhrs[1].finish({ id: 'p2', name: '2.jpg', size: 3, type: 'image/jpeg' });
    await settle(10);
    drafts.switchVersions([draftOf('a', '10').files[0]], 'full');
    drafts.switchVersions([draftOf('b', '10').files[0]], 'full');
    await settle(10);
    forgetDen('a', false);
    await settle(10);
    assert.deepEqual(held.map((h) => h.stopped), [true, false], "a den forgotten stops its own drafts' switches alone");
    forgetAll();
    await settle(10);
    assert.deepEqual(held.map((h) => h.stopped), [true, true]);
});

test('a file going up again for its message stops as its den goes, and as Dens locks', async () => {
    const entry = (key, den) => ({ key, den, channel: '12', file: file(`${key}.txt`), name: `${key}.txt`, send: 'full' });
    const two = drafts.uploadAgain([entry(902, 'a')]);
    const three = drafts.uploadAgain([entry(903, 'b')]);
    await settle(10);
    assert.equal(xhrs.length, 2);

    forgetDen('a', false);
    assert.deepEqual(xhrs.map((x) => x.aborted), [true, false], "a den forgotten stops those going to it");
    assert.equal((await two).error.message, 'Upload stopped.');
    forgetAll();
    assert.deepEqual(xhrs.map((x) => x.aborted), [true, true]);
    await three;
    // Each gave its turn back: the den's two turns are free again.
    xhrs.length = 0;
    addDraftFiles('a', '10', [file('4.txt'), file('5.txt')], {});
    assert.equal(xhrs.length, 2);
});

test("a file going up again that's stopped as its preview is made ends as stopped, so its message isn't sent, and nothing is asked of a den out of reach", async () => {
    const again = drafts.uploadAgain([{ key: 904, den: 'a', channel: '12', file: file('904.webm'), name: '904.webm', send: 'full' }]);
    await settle(10);
    xhrs[0].finish(video('u9'));
    await settle(20);
    assert.deepEqual(held.map((h) => h.key), ['POST /api/dens/a/uploads/u9/thumb'], 'its preview goes to the den');
    forgetDen('a', false);
    const out = await again;
    assert.equal(out.error?.message, 'Upload stopped.', 'not a finished upload, which its message would be sent on');
    await settle(20);
    assert.equal(freed('u9'), 0, 'no free follows the den being forgotten');
});

test("freeing what a draft's files took takes turns as uploads do, so a den that holds each free holds two requests, and no other den's", async () => {
    const names = ['1.txt', '2.txt', '3.txt', '4.txt', '5.txt', '6.txt'];
    addDraftFiles('a', '10', names.map(file), {});
    for (let i = 0; i < names.length; i++) {
        await until(() => xhrs.length > i, `upload ${i + 1}`);
        xhrs[i].finish({ id: `f${i}`, name: names[i], size: 3, type: 'text/plain' });
        await settle(5);
    }
    holding.frees = true;
    // As a den that deletes the channel does, and then holds every free.
    drafts.dropDraft('a', '10');
    await settle(20);
    const frees = () => held.filter((h) => h.key.startsWith('DELETE /api/dens/a/uploads/'));
    assert.equal(frees().length, 2, 'two at a time');
    xhrs.length = 0;
    addDraftFiles('b', '10', [file('7.txt')], {});
    assert.equal(xhrs.length, 1, "another den's upload goes at once");
    // The den out of reach, its frees stop, the ones waiting too.
    forgetDen('a', false);
    await settle(20);
    assert.deepEqual(frees().map((h) => h.stopped), [true, true], 'none follows');
});

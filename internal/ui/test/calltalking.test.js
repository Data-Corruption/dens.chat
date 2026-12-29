// Who is talking, where the call's rows are out of sight: the block's line
// in another den or the DMs place, and the phone layout's bar. The words
// stand beside the line's status, which stays as it was for a screen
// reader and for what reads it; they follow the rings' rules, and a name
// is its member's, drawn as text.

import './dom.js';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { h, render as mount } from 'preact';

globalThis.window = { innerWidth: 1000, innerHeight: 800, location: { protocol: 'http:', host: 'localhost:1' }, addEventListener() {}, removeEventListener() {} };
document.addEventListener = () => {};
document.removeEventListener = () => {};
const kept = new Map();
globalThis.localStorage = { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, String(v)), removeItem: (k) => kept.delete(k) };
// The rings read the voice settings, which start the page's stream to the
// service: a socket that opens and says nothing, and a wait for it that
// doesn't hold the tests open.
globalThis.WebSocket = class {
    static CONNECTING = 0;
    static OPEN = 1;
    readyState = 1;
    addEventListener() {}
    send() {}
};
const realSetTimeout = setTimeout;
globalThis.setTimeout = (fn, ms, ...args) => {
    const t = realSetTimeout(fn, ms, ...args);
    if (ms >= 1000) t.unref();
    return t;
};

const { setVoice } = await import('../src/voice/voice.js');
const { CallBarOf, StatusLine, talkersIn } = await import('../src/voice/voice.jsx');

const marked = (name) => (n) => n.attributes[name] !== undefined;
const status = (root) => root.find((n) => n.attributes.role === 'status');
const said = (root) => root.find(marked('data-call-speaking'))?.textContent ?? null;

const HOSTILE = '<img src=x onerror=alert(1)>';
const names = new Map([['1', 'Ana'], ['2', 'Carol'], ['3', 'Bo'], ['4', 'Dee'], ['6', HOSTILE], ['7', 'Eve'], ['8', 'Zed']]);
const members = [{ id: '1' }, { id: '2' }, { id: '3' }, { id: '4', muted: true }, { id: '5' }, { id: '6' }, { id: '7', staff_muted: true }, { id: '8' }];
const den = { den: 'd1', me: '1', role: 'member', calls: [{ channel_id: '9', members: [{ id: '2' }] }, { channel_id: '5', members }], names, sounds: [] };
const call = { den: 'd1', channel: '5', status: 'connected', muted: false, deafened: false, label: { den: 'Voice Den', channel: 'Lounge' } };
const speaking = (...ids) => new Set(ids);

test("who talks is named by the rings' rules, in the list's order: never this member, nor one muted, nor anyone for a deafened page or a call that isn't connected", () => {
    assert.deepEqual(talkersIn(call, den, speaking()), []);
    assert.deepEqual(talkersIn(call, den, speaking('2')), ['Carol']);
    assert.deepEqual(talkersIn(call, den, speaking('2', '3')), ['Bo', 'Carol'], 'by name');
    assert.deepEqual(talkersIn(call, den, speaking('self', '1')), [], "the member's own talking is theirs to know");
    assert.deepEqual(talkersIn(call, den, speaking('4', '7')), [], 'muted, by themselves or by staff');
    assert.deepEqual(talkersIn(call, den, speaking('5')), ['Someone'], 'a member the page has no name for');
    assert.deepEqual(talkersIn(call, den, speaking('99')), [], 'nobody outside the call');
    assert.deepEqual(talkersIn({ ...call, deafened: true }, den, speaking('2')), [], 'deafened, nobody rings');
    setVoice({ ringsDeafened: true });
    assert.deepEqual(talkersIn({ ...call, deafened: true }, den, speaking('2')), ['Carol'], 'unless the member shows who talks while deafened');
    setVoice({ ringsDeafened: false });
    for (const state of ['joining', 'connecting', 'reconnecting']) assert.deepEqual(talkersIn({ ...call, status: state }, den, speaking('2')), [], state);
    assert.deepEqual(talkersIn(call, null, speaking('2')), [], "before the page knows the call's den");
    assert.deepEqual(talkersIn({ ...call, channel: '6' }, den, speaking('2')), [], 'a call the den lists nobody in');
});

test("the block's line names who is talking in another den and the DMs place, beside its status, and is as it was when nobody talks", () => {
    const root = document.createElement('div');
    const show = (denID, who, c = call) => mount(h(StatusLine, { denID, call: c, den, speaking: who }), root);
    try {
        for (const elsewhere of ['d2', undefined]) {
            show(elsewhere, speaking());
            const line = root.find(marked('data-call-status'));
            assert.equal(line.localName, 'button');
            assert.equal(said(root), null, 'nobody talks');
            assert.equal(status(root).textContent, 'Connected to Lounge in Voice Den');
            assert.equal(status(root).attributes.class, 'truncate text-base-content/80');

            const stood = status(root);
            show(elsewhere, speaking('2'));
            assert.equal(said(root), 'Carol talking');
            assert.equal(status(root), stood, 'the status is the element it was, with nothing new for a screen reader to read');
            assert.match(root.find(marked('data-call-speaking')).attributes.class, /\btruncate\b/, 'cut by the line');
            assert.equal(status(root).textContent, 'Connected to Lounge in Voice Den', 'the status stays, as it was');
            assert.equal(status(root).attributes.class, 'sr-only', 'for a screen reader alone');
            assert.equal(root.find(marked('data-call-speaking')).attributes.role, undefined, 'and the names are no status, read out at every word');
            assert.equal(root.find(marked('data-call-status')), line, 'the same line');

            show(elsewhere, speaking('2', '3'));
            assert.equal(said(root), 'Bo and Carol talking');
            show(elsewhere, speaking('2', '3', '8'));
            assert.equal(said(root), 'Bo and 2 others talking');
            show(elsewhere, speaking('2', '3', '8', '4', 'self'));
            assert.equal(said(root), 'Bo and 2 others talking', 'counting only who rings');

            show(elsewhere, speaking());
            assert.equal(said(root), null);
            assert.equal(status(root).attributes.class, 'truncate text-base-content/80');
        }
        // A call that isn't connected says how it stands.
        show('d2', speaking('2'), { ...call, status: 'reconnecting' });
        assert.equal(said(root), null);
        assert.equal(status(root).textContent, 'Reconnecting to Lounge in Voice Den…');
        // In the call's den the channel's rows show who talks: no line while
        // connected, and no names in the one that says how it stands.
        show('d1', speaking('2'));
        assert.equal(root.childNodes.length, 0);
        show('d1', speaking('2'), { ...call, status: 'reconnecting' });
        assert.equal(said(root), null);
        assert.equal(status(root).textContent, 'Reconnecting to Lounge…');
    } finally {
        mount(null, root);
    }
});

test("a name is its member's word, drawn as text and kept from turning the line around", () => {
    const root = document.createElement('div');
    try {
        mount(h(StatusLine, { denID: 'd2', call, den, speaking: speaking('6') }), root);
        assert.equal(said(root), `${HOSTILE} talking`);
        const words = root.find(marked('data-call-speaking'));
        assert.equal(words.find((n) => n.localName === 'img'), null, 'no element of its making');
        const name = words.find((n) => n.localName === 'bdi');
        assert.equal(name.textContent, HOSTILE);
        assert.deepEqual(name.childNodes.map((n) => n.nodeType), [3], 'text alone');
        mount(h(StatusLine, { denID: 'd2', call, den, speaking: speaking('2', '6') }), root);
        assert.deepEqual(root.find(marked('data-call-speaking')).childNodes.filter((n) => n.localName === 'bdi').map((n) => n.textContent), [HOSTILE, 'Carol']);
    } finally {
        mount(null, root);
    }
});

test("the phone layout's bar names who is talking in the call's den too, its status and its buttons as they were", () => {
    const root = document.createElement('div');
    const buttons = (node, out = []) => {
        if (node.localName === 'button') out.push(node);
        for (const child of node.childNodes || []) buttons(child, out);
        return out;
    };
    const labels = () => buttons(root).map((b) => b.attributes['aria-label']).filter(Boolean);
    const show = (denID, who) => mount(h(CallBarOf, { denID, call, den, sounding: '', board: { waitUntil: 0, notice: '' }, speaking: who }), root);
    try {
        show('d1', speaking());
        assert.ok(root.find(marked('data-call-bar')));
        assert.equal(said(root), null);
        assert.equal(status(root).textContent, 'Connected to Lounge');
        assert.equal(status(root).attributes.class, 'truncate text-sm');
        const before = labels();
        assert.deepEqual(before, ['Mute', 'Deafen', 'Leave the call']);

        show('d1', speaking('3'));
        assert.equal(said(root), 'Bo talking');
        assert.equal(status(root).textContent, 'Connected to Lounge', 'what reads the bar reads what it read');
        assert.equal(status(root).attributes.class, 'sr-only');
        assert.deepEqual(labels(), before);

        show('d2', speaking('2', '3'));
        assert.equal(said(root), 'Bo and Carol talking');
        assert.equal(status(root).textContent, 'Connected to Lounge in Voice Den');
        show('d2', speaking('self'));
        assert.equal(said(root), null);

        mount(h(CallBarOf, { denID: 'd1', call: null, den: null, speaking: speaking() }), root);
        assert.equal(root.childNodes.length, 0, 'no call, no bar');
    } finally {
        mount(null, root);
    }
});

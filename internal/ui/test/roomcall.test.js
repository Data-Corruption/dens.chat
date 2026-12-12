// The room through the page's call, joined through voice.js with stand-ins
// for the browser, the service and the den, as roomplayer.test.js has: the
// open the page last said, said again where the den's room disagrees, at
// most once a pace, whether it was lost across a hold or a rejoin, or
// refused; and a channel's links counted, said under the text channel the
// page asked for.

import './dom.js';
import assert from 'node:assert/strict';
import { after, test } from 'node:test';

const realSetTimeout = setTimeout;
const realClearTimeout = clearTimeout;
const wait = (ms = 5) => new Promise((r) => realSetTimeout(r, ms));
// The page's clock, which pace moves on.
const realNow = performance.now.bind(performance);
let skew = 0;
performance.now = () => realNow() + skew;
// The room's pace, 5 s, runs when a test says; the call's other timers,
// a resume's and a restart's among them, don't hold the tests open.
const paced = new Set();
globalThis.setTimeout = (fn, ms, ...args) => {
    if (ms === 5000) {
        const t = { fn, args };
        paced.add(t);
        return t;
    }
    const t = realSetTimeout(fn, ms, ...args);
    if (ms >= 1000) t.unref();
    return t;
};
globalThis.clearTimeout = (t) => (paced.has(t) ? paced.delete(t) : realClearTimeout(t));
function pace() {
    skew += 5000;
    const due = [...paced];
    paced.clear();
    due.forEach((t) => t.fn(...t.args));
}

const app = { dataset: { voiceWorklet: '/voice.worklet.js', rnnoiseModule: '/rnnoise.wasm' } };
Object.assign(document, {
    getElementById: (id) => (id === 'app' ? app : null),
    addEventListener() {},
    removeEventListener() {},
    hidden: false,
    visibilityState: 'visible',
    hasFocus: () => true,
    activeElement: null,
});
globalThis.window = {
    location: { protocol: 'http:', host: 'localhost:8484', pathname: '/den/den1/1', hash: '' },
    addEventListener() {},
    removeEventListener() {},
    history: { state: null, pushState() {}, replaceState() {}, go() {} },
    matchMedia: (q) => ({ matches: q.includes('min-width'), addEventListener() {}, removeEventListener() {} }),
};
const kept = new Map([['DENS_YOUTUBE', '1']]);
globalThis.localStorage = { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v), removeItem: (k) => kept.delete(k) };

const json = (body) => ({ ok: true, status: 200, headers: { get: () => null }, text: async () => JSON.stringify(body) });
const state = { me: { id: '7', role: 'member' }, call_limits: {}, calls: [], members: [], watch: true, channels: [{ id: 'lounge', name: 'Lounge', kind: 'voice' }] };
globalThis.fetch = async (url) => {
    if (url === '/api/dens/den1/state') return json(state);
    return { ok: false, status: 404, headers: { get: () => null }, text: async () => '' };
};

// sent is what the page told the service, in order.
const sent = [];
const sockets = [];
class Socket {
    static CONNECTING = 0;
    static OPEN = 1;
    readyState = Socket.OPEN;
    listeners = {};
    constructor() {
        sockets.push(this);
    }
    addEventListener(type, fn) {
        (this.listeners[type] ||= []).push(fn);
    }
    send(text) {
        sent.push(JSON.parse(text));
    }
    receive(msg) {
        for (const fn of this.listeners.message || []) fn({ data: JSON.stringify(msg) });
    }
}
globalThis.WebSocket = Socket;
const deliver = (msg) => sockets.at(-1).receive(msg);

class Track {
    readyState = 'live';
    enabled = true;
    stop() {
        this.readyState = 'ended';
    }
}
class Stream {
    constructor(tracks = [new Track()]) {
        this.tracks = tracks;
        this.id = 'local';
    }
    getTracks() {
        return this.tracks;
    }
    getAudioTracks() {
        return this.tracks;
    }
}
globalThis.MediaStream = Stream;
Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { userAgent: '', mediaDevices: { getUserMedia: async () => new Stream() } },
});
class AudioNode {
    connect(node) {
        return node;
    }
    disconnect() {}
}
globalThis.AudioContext = class {
    constructor(opts = {}) {
        this.sampleRate = opts.sampleRate || 44100;
        this.state = 'suspended';
        this.destination = new AudioNode();
        this.audioWorklet = { addModule: async () => {} };
    }
    async resume() {
        this.state = 'running';
    }
    async close() {
        this.state = 'closed';
    }
    createMediaStreamSource() {
        return new AudioNode();
    }
    createAnalyser() {
        return Object.assign(new AudioNode(), { fftSize: 2048, getFloatTimeDomainData: (b) => b.fill(0) });
    }
    createGain() {
        return Object.assign(new AudioNode(), { gain: { value: 1 } });
    }
    createMediaStreamDestination() {
        return Object.assign(new AudioNode(), { channelCount: 2, stream: new Stream() });
    }
};
globalThis.AudioWorkletNode = class extends AudioNode {
    port = { postMessage: () => {}, onmessage: null };
};
const peers = [];
globalThis.RTCPeerConnection = class {
    constructor() {
        peers.push(this);
    }
    connectionState = 'new';
    iceConnectionState = 'new';
    getTransceivers() {
        return [];
    }
    getStats() {
        return Promise.resolve(new Map());
    }
    close() {}
};
globalThis.Audio = class {
    srcObject = null;
    play() {
        return Promise.resolve();
    }
    pause() {}
};

const { joinCall, leaveCall, onCall, sendRoom } = await import('../src/voice/voice.js');
const { openRoom, roomOpen } = await import('../src/voice/roomview.jsx');

let seen = null;
onCall((s) => (seen = s));
after(() => leaveCall());

const room = (more = {}) => ({ channel_id: 'lounge', counter: 4, playing: true, position_ms: 30000, queue: [{ id: '9', video: 'dQw4w9WgXcQ', by: '7' }], viewers: ['7'], ...more });
// opens is each watch.open the page sent from at on, by what it said.
const opens = (at = 0) => sent.slice(at).filter((m) => m.t === 'watch.open').map((m) => m.d);
const said = (open) => ({ den: 'den1', room: { open } });

const viewing = (...ids) => room({ viewers: ids });
const refused = () => call({ room_refused: { channel_id: 'lounge', what: 'watch.open', reason: 'rate_limited' } });

async function join() {
    await joinCall('den1', 'lounge', { den: 'Den', channel: 'Lounge' });
    await wait();
    deliver({ t: 'dens', d: { dens: [{ den_id: 'den1', state: 'connected' }] } });
    deliver({ t: 'den', d: { den: 'den1', events: [{ t: 'voice.state', d: { full: true, calls: [{ channel_id: 'lounge', members: [{ id: '7' }] }] } }] } });
    call({ room: viewing() });
}
const call = (d) => deliver({ t: 'call', d: { den: 'den1', channel: 'lounge', ...d } });
// up has the call's media come up; hold has the service's connection to
// the den drop, which holds the call, and takeBack has the den take it
// back.
function up() {
    const peer = peers.at(-1);
    peer.connectionState = 'connected';
    peer.onconnectionstatechange();
}
const hold = () => call({ ended: 'disconnected' });
const takeBack = () => call({ resumed: true });

test("a room never opened says nothing, nor one whose open the den's room agrees with", async () => {
    await join();
    const from = sent.length;
    call({ room: viewing('8') });
    hold();
    takeBack();
    call({ room: viewing('8') });
    pace();
    assert.deepEqual(opens(from), [], 'never opened');
    openRoom(seen.call, true);
    call({ room: viewing('7') });
    call({ room: viewing('7', '8') });
    openRoom(seen.call, false);
    call({ room: viewing('8') });
    pace();
    assert.deepEqual(opens(from), [said(true), said(false)], "the member's alone");
    leaveCall();
});

test("an open said between a drop and the rejoin's join, which the den never heard, is said again as the rejoin's room comes without the member", async () => {
    await join();
    up();
    // The den failed the call: the page joins again, 500 ms on.
    call({ ended: 'failed' });
    assert.equal(seen.call.status, 'reconnecting');
    const from = sent.length;
    openRoom(seen.call, true);
    await wait(700);
    assert.equal(sent.slice(from).filter((m) => m.t === 'voice.join').length, 1, 'joined again');
    call({ room: viewing() });
    assert.deepEqual(opens(from), [said(true), said(true)]);
    call({ room: viewing('7') });
    pace();
    assert.deepEqual(opens(from), [said(true), said(true)], 'the den lists the member');
    assert.equal(roomOpen(seen.call), true);
    openRoom(seen.call, false);
    leaveCall();
});

test("a close or an open said while the call is held is said again as the den takes it back with its room as it was", async () => {
    await join();
    openRoom(seen.call, true);
    call({ room: viewing('7') });
    hold();
    // Said to a den that's away, and lost.
    openRoom(seen.call, false);
    let from = sent.length;
    takeBack();
    call({ room: viewing('7') });
    assert.deepEqual(opens(from), [said(false)]);
    call({ room: viewing() });

    pace();
    hold();
    openRoom(seen.call, true);
    from = sent.length;
    takeBack();
    call({ room: viewing() });
    assert.deepEqual(opens(from), [said(true)]);
    openRoom(seen.call, false);
    leaveCall();
});

test("a refused open stays open on the page and is said again a pace on, once a pace however much disagrees, until the den's room lists the member", async () => {
    await join();
    openRoom(seen.call, true);
    refused();
    assert.equal(roomOpen(seen.call), true, "the open is the member's");
    let from = sent.length;
    pace();
    assert.deepEqual(opens(from), [said(true)]);
    // The open said again is refused too, and a state without the member
    // comes within the pace.
    refused();
    from = sent.length;
    call({ room: viewing() });
    assert.deepEqual(opens(from), [], 'no second within the pace');
    pace();
    assert.deepEqual(opens(from), [said(true)], 'one as it ends');
    assert.equal(roomOpen(seen.call), true);
    call({ room: viewing('7') });
    pace();
    assert.deepEqual(opens(from), [said(true)]);
    openRoom(seen.call, false);
    leaveCall();
});

test("a refused close is said again a pace on, while the den's room lists the member", async () => {
    await join();
    openRoom(seen.call, true);
    call({ room: viewing('7') });
    openRoom(seen.call, false);
    refused();
    const from = sent.length;
    pace();
    assert.deepEqual(opens(from), [said(false)]);
    call({ room: viewing() });
    pace();
    assert.deepEqual(opens(from), [said(false)]);
    leaveCall();
});

test("states that disagree have the open said again once a pace, and the call's end stops the check", async () => {
    await join();
    openRoom(seen.call, true);
    call({ room: viewing('7') });
    // The den's room comes without the member.
    const from = sent.length;
    call({ room: viewing() });
    assert.deepEqual(opens(from), [said(true)]);
    call({ room: viewing('8') });
    call({ room: room({ counter: 5, viewers: [] }) });
    assert.deepEqual(opens(from), [said(true)], 'none again within the pace');
    pace();
    assert.deepEqual(opens(from), [said(true), said(true)], 'checked again as it ends');
    call({ room: viewing() });
    assert.equal(paced.size, 1);
    openRoom(seen.call, false);
    leaveCall();
    assert.equal(paced.size, 0, "the call's end clears it");
});

test("a channel's links counted are said under the text channel the page asked for, which the den doesn't name", async () => {
    await join();
    sendRoom('watch.channel', { channel_id: '10', days: 7 });
    call({ room_added: { channel_id: 'lounge', added: 2, left: 1 } });
    assert.deepEqual(seen.roomSaid.added, { channel_id: 'lounge', added: 2, left: 1 });
    assert.equal(seen.roomSaid.from, '10');
    // Another ask leaves the count said as it was, until its own answer.
    sendRoom('watch.channel', { channel_id: '11', days: 1 });
    call({ room: room({ counter: 5 }) });
    assert.equal(seen.roomSaid.from, '10');
    call({ room_added: { channel_id: 'lounge', added: 0, left: 0 } });
    assert.equal(seen.roomSaid.from, '11');
    leaveCall();
});

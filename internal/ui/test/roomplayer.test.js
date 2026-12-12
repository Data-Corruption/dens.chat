// The room's player, drawn without a browser: its frame made from the
// room, its handshake said after the frame's load and again until the
// player answers, its messages heard on the page's own window from the
// frame alone, Dens's bar sending each of its frames through the call,
// and the player's notices. A call is joined through voice.js, with
// stand-ins for the browser, the service and the den, as away.test.js has.

import './dom.js';
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { h, render as mount } from 'preact';

const realSetTimeout = setTimeout;
const wait = (ms = 130) => new Promise((r) => realSetTimeout(r, ms));
// The call's notices clear themselves seconds on, which doesn't hold the
// tests open.
globalThis.setTimeout = (fn, ms, ...args) => {
    const t = realSetTimeout(fn, ms, ...args);
    if (ms >= 1000) t.unref();
    return t;
};
// The page's clock, which a test moves on past what the player's rules
// wait for.
const realNow = performance.now.bind(performance);
let skew = 0;
performance.now = () => realNow() + skew;
const later = (ms) => (skew += ms);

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

// The page's window: its message listeners, which a test calls as the
// browser would.
const heard = new Set();
globalThis.window = {
    location: { protocol: 'http:', host: 'localhost:8484', pathname: '/den/den1/1', hash: '' },
    addEventListener(type, fn) {
        if (type === 'message') heard.add(fn);
    },
    removeEventListener(type, fn) {
        if (type === 'message') heard.delete(fn);
    },
    history: { state: null, pushState() {}, replaceState() {}, go() {} },
    matchMedia: (q) => ({ matches: q.includes('min-width'), addEventListener() {}, removeEventListener() {} }),
};
const kept = new Map();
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
globalThis.RTCPeerConnection = class {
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

// The player's second, which runs when a test says: every interval of a
// second set while a player mounts.
let catching = false;
const seconds = new Set();
const realSetInterval = setInterval;
const realClearInterval = clearInterval;
globalThis.setInterval = (fn, ms, ...args) => {
    if (!catching || ms !== 1000) return realSetInterval(fn, ms, ...args);
    const t = { fn };
    seconds.add(t);
    return t;
};
globalThis.clearInterval = (t) => (seconds.has(t) ? seconds.delete(t) : realClearInterval(t));
const second = () => [...seconds].forEach((t) => t.fn());

const { joinCall, leaveCall, onCall } = await import('../src/voice/voice.js');
const { RoomPlayer } = await import('../src/voice/roomplayer.jsx');
const { YOUTUBE } = await import('../src/voice/room.js');
const { claimPlay, releasePlay, setOneAtATime } = await import('../src/chat/playback.js');

let seen = null;
onCall((s) => (seen = s));

const ID = 'dQw4w9WgXcQ';
const room = (more = {}) => ({ channel_id: 'lounge', counter: 4, playing: true, position_ms: 30000, queue: [{ id: '9', video: ID, by: '7' }], viewers: ['7'], ...more });
const roomSent = () => sent.filter((m) => m.t.startsWith('watch.'));

async function join() {
    await joinCall('den1', 'lounge', { den: 'Den', channel: 'Lounge' });
    await wait(5);
    deliver({ t: 'den', d: { den: 'den1', events: [{ t: 'voice.state', d: { full: true, calls: [{ channel_id: 'lounge', members: [{ id: '7' }] }] } }] } });
}
const say = (r) => deliver({ t: 'call', d: { den: 'den1', channel: 'lounge', room: r } });

// draw mounts the player where, from the call's room and den as they
// stand, and draws it again as they change; the player takes a new room
// in an effect, about 100 ms on.
const root = document.createElement('div');
let where = 'stage';
const draw = () => mount(h(RoomPlayer, { room: seen.room, den: seen.den, where }), root);
onCall(() => seen?.room && root.firstChild && draw());
after(() => {
    mount(null, root);
    leaveCall();
});

const find = (name) => root.find((n) => name in n.attributes);
const frameOf = () => root.find((n) => n.localName === 'iframe');

// framed gives the frame's element a window, which says what the page
// posted to it, as a browser's frame has once it's in the page.
function framed() {
    const el = frameOf();
    el.contentWindow = { posted: [], postMessage(data, origin) {
        this.posted.push({ data: JSON.parse(data), origin });
    } };
    return el;
}
// tell has the frame's player send data, from source, its window unless
// a test says.
const tell = (data, { source = frameOf().contentWindow, origin = YOUTUBE } = {}) => {
    for (const fn of [...heard]) fn({ origin, source, data: JSON.stringify(data) });
};
const info = (i) => ({ event: 'infoDelivery', info: i, channel: 'widget', id: 1 });

async function start(r = room(), at = 'stage') {
    where = at;
    say(r);
    await wait(5);
    catching = true;
    draw();
    await wait();
    catching = false;
    return framed();
}

test("the player's frame is made from the room, says listening after its load and again until the player answers, and hears its frame alone", async () => {
    await join();
    const frame = await start();
    assert.equal(find('data-room-stage').attributes['data-room-stage'], ID);
    assert.ok('data-room-frame' in frame.attributes);
    assert.equal(frame.attributes.src ?? frame.src, `https://www.youtube-nocookie.com/embed/${ID}?autoplay=1&enablejsapi=1&start=30`);
    assert.equal(heard.size, 1, "the page's own window hears it");

    const win = frame.contentWindow;
    assert.deepEqual(win.posted, [], 'nothing before the load');
    frame.dispatch('load');
    const handshake = [
        { event: 'listening', id: 1, channel: 'widget' },
        ...['onStateChange', 'onError', 'onAutoplayBlocked'].map((e) => ({ event: 'command', func: 'addEventListener', args: [e], id: 1, channel: 'widget' })),
    ];
    assert.deepEqual(win.posted.map((p) => p.data), handshake);
    assert.ok(win.posted.every((p) => p.origin === YOUTUBE));
    // Unanswered, it's said again each second.
    second();
    assert.deepEqual(win.posted.slice(4).map((p) => p.data), handshake);

    // Another window's word, or another origin's, is no answer.
    tell({ event: 'initialDelivery', info: { playerState: 1, currentTime: 30, duration: 213, videoData: { video_id: ID } } }, { source: {} });
    tell({ event: 'initialDelivery', info: { playerState: 1, currentTime: 30, duration: 213, videoData: { video_id: ID } } }, { origin: 'https://www.youtube.com' });
    second();
    assert.equal(win.posted.length, 12);
    // The player's is, and the bar draws the length it reported.
    tell({ event: 'initialDelivery', info: { playerState: 1, currentTime: 30, duration: 213.061, videoData: { video_id: ID, isLive: false } } });
    second();
    assert.equal(win.posted.length, 12);
    await wait(5);
    assert.equal(find('data-room-seek').attributes.max, '213061');

    // A refusal from another window draws nothing.
    tell({ event: 'onError', info: 150 }, { source: {} });
    await wait(5);
    assert.equal(find('data-room-failed'), null);
});

test("Dens's bar sends the room's play, pause, seek and next through the call, and shows where it stands to a member who may not", async () => {
    const play = find('data-room-play');
    assert.equal(play.attributes['aria-pressed'], 'true');
    const from = sent.length;
    play.dispatch('click');
    const seek = find('data-room-seek');
    seek.dispatch('change', { currentTarget: { value: '120000' } });
    // Within the tolerance of the room, nothing.
    seek.dispatch('change', { currentTarget: { value: '30500' } });
    find('data-room-next').dispatch('click');
    assert.deepEqual(sent.slice(from), [
        { t: 'watch.play', d: { den: 'den1', room: { counter: 4, playing: false } } },
        { t: 'watch.seek', d: { den: 'den1', room: { counter: 4, position_ms: 120000 } } },
        { t: 'watch.next', d: { den: 'den1', room: { counter: 4 } } },
    ]);

    // The den's answer moves the player, and the bar.
    const win = frameOf().contentWindow;
    const posted = win.posted.length;
    say(room({ counter: 5, playing: false, position_ms: 31000 }));
    await wait();
    assert.deepEqual(win.posted.slice(posted).map((p) => p.data.func), ['pauseVideo']);
    assert.equal(find('data-room-play').attributes['aria-pressed'], 'false');

    // Staff only: the bar shows the room and sends nothing.
    say(room({ counter: 6, staff_controls: true }));
    await wait();
    for (const name of ['data-room-play', 'data-room-seek', 'data-room-next']) assert.ok('disabled' in find(name).attributes, name);
    assert.equal(find('data-room-play').attributes['aria-pressed'], 'true');
});

test("the notices: a member's own way with Catch up, YouTube's refusal with Try again, and Click to watch, in the window and where an autoplay is refused", async () => {
    say(room({ counter: 7 }));
    await wait();
    const win = frameOf().contentWindow;
    // A pause in the frame while the room plays, past the echo of any the
    // page asked for, is the member's own.
    tell(info({ playerState: 1, currentTime: 31 }));
    later(2500);
    tell(info({ playerState: 2, currentTime: 31.2 }));
    await wait(5);
    assert.match(find('data-room-behind').textContent, /Out of step/);
    let posted = win.posted.length;
    find('data-room-catch-up').dispatch('click');
    await wait(5);
    assert.equal(find('data-room-behind'), null);
    assert.ok(win.posted.slice(posted).some((p) => p.data.func === 'playVideo'));
    assert.deepEqual(roomSent().filter((m) => m.t !== 'watch.play' && m.t !== 'watch.seek' && m.t !== 'watch.next'), []);

    // YouTube's refusal is said, and Try again makes the frame again.
    let from = sent.length;
    tell({ event: 'onError', info: 150 });
    await wait(5);
    assert.match(find('data-room-failed').textContent, /won't play/);
    assert.deepEqual(sent.slice(from), [{ t: 'watch.unplayable', d: { den: 'den1', room: { counter: 7 } } }]);
    const old = frameOf();
    find('data-room-retry').dispatch('click');
    await wait(5);
    assert.notEqual(frameOf(), old);
    assert.equal(find('data-room-failed'), null);
    framed();

    // An autoplay refused asks for a click, which plays where the room is.
    tell({ event: 'initialDelivery', info: { playerState: 5, currentTime: 0, duration: 213, videoData: { video_id: ID } } });
    tell({ event: 'onAutoplayBlocked', info: null });
    await wait(5);
    const ask = find('data-room-click');
    assert.ok(ask);
    posted = frameOf().contentWindow.posted.length;
    ask.dispatch('click');
    await wait(5);
    assert.equal(find('data-room-click'), null);
    assert.ok(frameOf().contentWindow.posted.slice(posted).some((p) => p.data.func === 'playVideo'));

    // In the call's window it asks before anything plays there.
    mount(null, root);
    assert.equal(heard.size, 0, 'its listener goes with it');
    assert.equal(seconds.size, 0, 'and its second');
    await start(room({ counter: 8 }), 'window');
    assert.ok(find('data-room-click'));
    find('data-room-click').dispatch('click');
    await wait(5);
    assert.equal(find('data-room-click'), null);
    // An empty room has no frame, and no bar.
    say(room({ counter: 9, playing: false, queue: [] }));
    await wait();
    assert.equal(frameOf(), null);
    assert.equal(find('data-room-bar'), null);
    assert.equal(find('data-room-stage').attributes['data-room-stage'], '');
});

test('One at a time: the playing room claims its turn, and another player started pauses it as its member\'s own', async () => {
    setOneAtATime(true);
    mount(null, root);
    const frame = await start(room({ counter: 10 }));
    tell({ event: 'initialDelivery', info: { playerState: 3, currentTime: 30, duration: 213, videoData: { video_id: ID } } });
    tell(info({ playerState: 1, currentTime: 30 }));
    await wait(5);
    const other = {};
    const posted = frame.contentWindow.posted.length;
    claimPlay(other);
    await wait(5);
    assert.deepEqual(frame.contentWindow.posted.slice(posted).map((p) => p.data.func), ['pauseVideo']);
    assert.match(find('data-room-behind').textContent, /Out of step/);
    releasePlay(other);
    setOneAtATime(false);
});

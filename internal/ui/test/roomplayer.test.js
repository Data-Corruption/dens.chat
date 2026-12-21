// The room's player, drawn without a browser: its frame made from the
// room, its handshake said after the frame's load and again until the
// player answers, its messages heard on the page's own window from the
// frame alone, the member's act in the frame sent once it settles, the
// focus taken back, the stage's keys and Dens's bar sending their frames
// through the call, the member's step, with nothing over the frame, and
// the frame turned to the next video by a command, its element and its
// address kept. A call is joined through voice.js, with stand-ins for the
// browser, the service and the den, as away.test.js has.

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

// The frame's document's window, the page's own here: its blur, which a
// click in the frame brings, and which a test brings as the browser would.
const blurs = new Set();
globalThis.addEventListener = (type, fn) => type === 'blur' && blurs.add(fn);
globalThis.removeEventListener = (type, fn) => type === 'blur' && blurs.delete(fn);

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
    // The player's is.
    tell({ event: 'initialDelivery', info: { playerState: 1, currentTime: 30, duration: 213.061, videoData: { video_id: ID, isLive: false } } });
    second();
    assert.equal(win.posted.length, 12);
    await wait(5);
    assert.ok(find('data-room-next'));

    // A refusal from another window, both its halves, draws nothing.
    tell({ event: 'onError', info: 150 }, { source: {} });
    tell(info({ playerState: -1, currentTime: 0, duration: 0, videoData: { video_id: ID, errorCode: 'auth' } }), { source: {} });
    await wait(5);
    assert.equal(find('data-room-failed'), null);
});

// key is a keydown on the stage, as the browser gives one.
const key = (k, more = {}) => {
    const stage = find('data-room-stage');
    const e = { key: k, target: stage, repeat: false, defaultPrevented: false, ctrlKey: false, altKey: false, metaKey: false, shiftKey: false, ...more };
    e.preventDefault = () => (e.defaultPrevented = true);
    stage.dispatch('keydown', e);
    return e;
};

test("the stage's keys send the room's play, pause and seeks, Dens's bar its next, and Staff only leaves a member neither", async () => {
    const from = sent.length;
    assert.equal(key('k').defaultPrevented, true);
    key(' ');
    // The room stands at 30 s: 5 s on is past the tolerance, sent from
    // where the room stands.
    later(0);
    key('ArrowRight');
    key('j');
    // A voice key the member set is heard first, and a key with Ctrl isn't
    // YouTube's.
    assert.equal(key('k', { defaultPrevented: true }).defaultPrevented, true);
    assert.equal(key('k', { ctrlKey: true }).defaultPrevented, false);
    assert.equal(key('x').defaultPrevented, false);
    find('data-room-next').dispatch('click');
    const got = sent.slice(from);
    assert.deepEqual(got.map((m) => m.t), ['watch.play', 'watch.play', 'watch.seek', 'watch.seek', 'watch.next']);
    assert.deepEqual(got[0].d.room, { counter: 4, playing: false });
    assert.ok(Math.abs(got[2].d.room.position_ms - 35000) < 1000, `${got[2].d.room.position_ms}`);
    assert.ok(Math.abs(got[3].d.room.position_ms - 20000) < 1000, `${got[3].d.room.position_ms}`);

    // The den's answer moves the player.
    const win = frameOf().contentWindow;
    const posted = win.posted.length;
    say(room({ counter: 5, playing: false, position_ms: 31000 }));
    await wait();
    assert.deepEqual(win.posted.slice(posted).map((p) => p.data.func), ['pauseVideo']);

    // Staff only: no next, and the keys send nothing.
    say(room({ counter: 6, staff_controls: true }));
    await wait();
    assert.equal(find('data-room-next'), null);
    const before = sent.length;
    key('k');
    key('ArrowLeft');
    assert.equal(sent.length, before);
});

test("a member's act in YouTube's player, the frame holding the focus, goes to the room once it settles, and the stage takes the focus back", async () => {
    say(room({ counter: 20 }));
    await wait();
    const frame = frameOf();
    let focused = 0;
    find('data-room-stage').focus = () => {
        focused += 1;
        document.activeElement = null;
    };
    tell(info({ playerState: 1, currentTime: 31 }));
    later(2500);
    // Not held: the member's own, nothing sent.
    let from = sent.length;
    tell(info({ playerState: 2, currentTime: 33.4 }));
    await wait(700);
    assert.deepEqual(sent.slice(from).filter((m) => m.t.startsWith('watch.')), []);
    assert.match(find('data-room-step').textContent, /Out of step/);
    assert.equal(focused, 0);

    // Held, once caught up: a pause goes as the room's, and the stage takes
    // the focus back.
    find('data-room-catch-up').dispatch('click');
    tell(info({ playerState: 1, currentTime: 33.5 }));
    later(2500);
    document.activeElement = frame;
    from = sent.length;
    tell(info({ playerState: 2, currentTime: 36.1 }));
    await wait(5);
    assert.equal(sent.length, from, 'nothing before it settles');
    assert.doesNotMatch(find('data-room-step').textContent, /Out of step/);
    await wait(700);
    assert.deepEqual(sent.slice(from), [{ t: 'watch.play', d: { den: 'den1', room: { counter: 20, playing: false } } }]);
    assert.equal(focused, 1);
    assert.doesNotMatch(find('data-room-step').textContent, /Out of step/, 'the den\'s answer is on its way');
    document.activeElement = null;
});

test("the focus a click gave the frame is taken back 5 s on with no act; the stage's keys don't repeat, don't answer for a button in it, and catch up from the member's own way", async () => {
    say(room({ counter: 30 }));
    await wait();
    const frame = frameOf();
    let focused = 0;
    find('data-room-stage').focus = () => {
        focused += 1;
        document.activeElement = null;
    };
    // A click in the frame: the page's window blurs, the frame active.
    document.activeElement = frame;
    for (const fn of blurs) fn();
    await wait(80);
    second();
    assert.equal(focused, 0, 'not within 5 s of the click');
    later(5001);
    second();
    assert.equal(focused, 1, 'taken back 5 s on');
    // The frame active with no blur seen: taken back at the next second.
    document.activeElement = frame;
    second();
    assert.equal(focused, 2);

    const from = sent.length;
    key('k', { repeat: true });
    key('ArrowRight', { repeat: true });
    key(' ', { target: {} });
    assert.equal(sent.length, from, 'a held key, and a key on a button in the stage, send nothing');

    // The member's own way: their play key catches up, the room untouched.
    tell(info({ playerState: 1, currentTime: 31 }));
    later(2500);
    tell(info({ playerState: 2, currentTime: 33.4 }));
    await wait(5);
    assert.match(find('data-room-step').textContent, /Out of step/);
    const win = frame.contentWindow;
    const posted = win.posted.length;
    key('k');
    await wait(5);
    assert.equal(sent.length, from);
    assert.ok(win.posted.slice(posted).some((p) => p.data.func === 'playVideo'));
    assert.equal(find('data-room-step').textContent, '');
});

test("the member's step: their own way with Catch up, YouTube's refusal in the frame's place with Try again, and a play to press, in the window and where an autoplay is refused", async () => {
    say(room({ counter: 7 }));
    await wait();
    const win = frameOf().contentWindow;
    // A pause in the frame while the room plays, past the echo of any the
    // page asked for, is the member's own.
    tell(info({ playerState: 1, currentTime: 31 }));
    later(2500);
    tell(info({ playerState: 2, currentTime: 31.2 }));
    await wait(5);
    assert.match(find('data-room-step').textContent, /Out of step/);
    let posted = win.posted.length;
    find('data-room-catch-up').dispatch('click');
    await wait(5);
    assert.equal(find('data-room-catch-up'), null);
    assert.equal(find('data-room-step').textContent, '');
    assert.ok(win.posted.slice(posted).some((p) => p.data.func === 'playVideo'));
    assert.deepEqual(roomSent().filter((m) => m.t !== 'watch.play' && m.t !== 'watch.seek' && m.t !== 'watch.next'), []);

    // YouTube's refusal is said, the frame never turned, and Try again
    // makes the frame again.
    let from = sent.length;
    tell({ event: 'onError', info: 150 });
    await wait(5);
    assert.match(find('data-room-failed').textContent, /won't play/);
    assert.equal(frameOf(), null, 'the line stands in the frame\'s place, not over it');
    assert.deepEqual(sent.slice(from), [{ t: 'watch.unplayable', d: { den: 'den1', room: { counter: 7 } } }]);
    const old = frameOf();
    find('data-room-retry').dispatch('click');
    await wait(5);
    assert.notEqual(frameOf(), old);
    assert.equal(find('data-room-failed'), null);
    framed();

    // An autoplay refused: the bar says to press play on the video, its
    // own button, and once it plays, nothing.
    tell({ event: 'initialDelivery', info: { playerState: 5, currentTime: 0, duration: 213, videoData: { video_id: ID } } });
    tell({ event: 'onAutoplayBlocked', info: null });
    await wait(5);
    assert.equal(find('data-room-step').attributes['data-room-step'], 'press');
    posted = frameOf().contentWindow.posted.length;
    find('data-room-watch').dispatch('click');
    await wait(5);
    assert.ok(frameOf().contentWindow.posted.slice(posted).some((p) => p.data.func === 'playVideo'), 'Watch, under the player, starts it');
    tell(info({ playerState: 1, currentTime: 30 }));
    await wait(5);
    assert.equal(find('data-room-step').textContent, '');
    assert.equal(find('data-room-watch'), null);

    // In the call's window it says so before anything plays there.
    mount(null, root);
    assert.equal(heard.size, 0, 'its listener goes with it');
    assert.equal(seconds.size, 0, 'and its second');
    await start(room({ counter: 8 }), 'window');
    assert.equal(find('data-room-step').attributes['data-room-step'], 'press');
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
    assert.match(find('data-room-step').textContent, /Out of step/);
    releasePlay(other);
    setOneAtATime(false);
});

test("a new first video turns the frame: the same iframe, its address unchanged, the load posted to it, its mark the frame's key; a frame made again has a new key and a new address", async () => {
    const ZOO = 'jNQXAC9IVRw';
    mount(null, root);
    const frame = await start(room({ counter: 40 }));
    frame.dispatch('load');
    tell({ event: 'initialDelivery', info: { playerState: 1, currentTime: 30, duration: 213.061, videoData: { video_id: ID, isLive: false, errorCode: null } } });
    await wait(5);
    const src = frame.attributes.src;
    assert.equal(frame.attributes['data-room-frame'], '1');
    const posted = frame.contentWindow.posted.length;

    say(room({ counter: 41, position_ms: 0, queue: [{ id: '10', video: ZOO, by: '7' }] }));
    await wait();
    assert.equal(frameOf(), frame);
    assert.equal(frame.attributes.src, src);
    assert.equal(frame.attributes['data-room-frame'], '1');
    assert.equal(find('data-room-stage').attributes['data-room-stage'], ZOO);
    assert.deepEqual(frame.contentWindow.posted.slice(posted), [
        { data: { event: 'command', func: 'loadVideoById', args: [{ videoId: ZOO, startSeconds: 0 }], id: 1, channel: 'widget' }, origin: YOUTUBE },
    ]);
    // The player names the zoo and plays it, in the same frame.
    tell(info({ playerState: 3, currentTime: 0, duration: 0, videoData: { video_id: ZOO, isLive: false, errorCode: null } }));
    tell(info({ playerState: 1, currentTime: 0.02, duration: 19.021, videoData: { video_id: ZOO, isLive: false, errorCode: null } }));
    await wait(5);
    assert.equal(frameOf(), frame);
    assert.deepEqual(roomSent().filter((m) => m.d.room.counter === 41), []);

    // A suggestion clicked in it, another video: the frame made again where
    // the room stands, by a new address.
    tell(info({ playerState: 1, currentTime: 0, duration: 1343.661, videoData: { video_id: 'M7lc1UVf-VE', isLive: false, errorCode: null } }));
    await wait(5);
    const again = frameOf();
    assert.notEqual(again, frame);
    assert.equal(again.attributes['data-room-frame'], '2');
    assert.notEqual(again.attributes.src, src);
    assert.match(again.attributes.src, new RegExp(`/embed/${ZOO}\\?autoplay=1&enablejsapi=1`));
});

// named is a delivery naming video, as the player sends one with a state.
const named = (video, playerState, more = {}) => info({ playerState, currentTime: 0, duration: 0, videoData: { video_id: video, isLive: false, errorCode: null }, ...more });

test("in the call's window, a frame that has played asks for no press as it's turned and its next video loads; one that never played still does", async () => {
    const ZOO = 'jNQXAC9IVRw';
    mount(null, root);
    const frame = await start(room({ counter: 50 }), 'window');
    frame.dispatch('load');
    tell({ event: 'initialDelivery', info: { playerState: 5, currentTime: 30, duration: 213, videoData: { video_id: ID, isLive: false, errorCode: null } } });
    await wait(5);
    assert.equal(find('data-room-step').attributes['data-room-step'], 'press', 'before the member pressed play there');
    // The member pressed play in the window's frame.
    tell(named(ID, 3, { currentTime: 30, duration: 213.061 }));
    tell(named(ID, 1, { currentTime: 30.1, duration: 213.061 }));
    await wait(5);
    assert.equal(find('data-room-step').attributes['data-room-step'], '');

    say(room({ counter: 51, position_ms: 0, queue: [{ id: '11', video: ZOO, by: '7' }] }));
    await wait();
    assert.equal(frameOf(), frame);
    assert.deepEqual([find('data-room-step').attributes['data-room-step'], find('data-room-watch')], ['', null], 'turning');
    tell(named(ZOO, 3));
    tell(named(ZOO, 2));
    tell(named(ZOO, -1));
    tell(named(ZOO, 3));
    await wait(5);
    assert.deepEqual([find('data-room-step').attributes['data-room-step'], find('data-room-watch')], ['', null], 'loading');
    // A suggestion clicked in it: the frame made again, which hasn't played.
    tell(named('M7lc1UVf-VE', 1, { duration: 1343.661 }));
    await wait(5);
    assert.notEqual(frameOf(), frame);
    assert.equal(find('data-room-step').attributes['data-room-step'], 'press', 'made again');
});

test("the stage's seek keys go after a turn, before the next video's length is known", async () => {
    const ZOO = 'jNQXAC9IVRw';
    mount(null, root);
    const frame = await start(room({ counter: 60 }));
    frame.dispatch('load');
    tell({ event: 'initialDelivery', info: { playerState: 1, currentTime: 30, duration: 213.061, videoData: { video_id: ID, isLive: false, errorCode: null } } });
    await wait(5);
    say(room({ counter: 61, position_ms: 0, queue: [{ id: '12', video: ZOO, by: '7' }] }));
    await wait();
    tell(named(ZOO, 3));
    tell(named(ZOO, 2));
    tell(named(ZOO, -1));
    tell(named(ZOO, 3));
    await wait(5);
    const from = sent.length;
    key('ArrowRight');
    key('l');
    assert.deepEqual(sent.slice(from).map((m) => m.t), ['watch.seek', 'watch.seek']);
    assert.ok(Math.abs(sent[from].d.room.position_ms - 5000) < 1000, `${sent[from].d.room.position_ms}`);
});

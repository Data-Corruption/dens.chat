import assert from 'node:assert/strict';
import { test } from 'node:test';

// A share's sound from one app, as the page plays it: where the helper
// reads one and the member shares sound, the share's context is made in
// its click, before the browser's picker, and its track goes on the
// share's sound sender, sealed, from the start where the browser shares
// none, and in place of the browser's own while an app is picked. The
// picker's socket opens with it; one worklet node plays every pick, and a
// pick tells the den nothing. Everything goes with the share, with a
// sender sent around its seal, with the browser's picker closed or the
// call gone under it, and with a browser that can't make the player; the
// socket's end leaves no app picked, saying why as text. An app's name
// goes nowhere but the pick's frame.

const realSetTimeout = setTimeout;
globalThis.setTimeout = (fn, ms, ...args) => {
    const t = realSetTimeout(fn, ms, ...args);
    if (ms >= 1000) t.unref();
    return t;
};
// The check of the senders' seals, every second, runs when a test says.
const sealChecks = new Set();
const realSetInterval = setInterval;
const realClearInterval = clearInterval;
globalThis.setInterval = (fn, ms, ...args) => {
    if (ms === 1000) {
        const h = { fn };
        sealChecks.add(h);
        return h;
    }
    const t = realSetInterval(fn, ms, ...args);
    t.unref();
    return t;
};
globalThis.clearInterval = (h) => (sealChecks.has(h) ? sealChecks.delete(h) : realClearInterval(h));

const app = {
    dataset: {
        voiceWorklet: '/voice.worklet.js', rnnoiseModule: '/rnnoise.wasm', sframeWorker: '/sframe.worker.js', relayWorker: '/relay.worker.js',
        relayWorklet: '/relay.worklet.js',
    },
};
globalThis.document = {
    getElementById: (id) => (id === 'app' ? app : null),
    addEventListener() {},
    hidden: false,
    visibilityState: 'visible',
    hasFocus: () => true,
};
globalThis.window = { location: { protocol: 'http:', host: 'localhost:8484' }, addEventListener() {} };
globalThis.location = window.location;
const kept = new Map();
globalThis.localStorage = { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v), removeItem: (k) => kept.delete(k) };
globalThis.fetch = async (url) => {
    if (String(url).endsWith('/api/dens/den1/state')) {
        const body = JSON.stringify({ me: { id: '1', role: 'member' }, call_limits: {}, calls: [], members: [], sounds: [], identities: {}, sealed_calls: true, seal: true });
        return { ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => JSON.parse(body), text: async () => body };
    }
    return { ok: false, status: 404, headers: { get: () => null }, text: async () => '' };
};

// The page's stream to the service, whose every frame the test reads.
const sockets = [];
class Socket {
    static CONNECTING = 0;
    static OPEN = 1;
    readyState = Socket.OPEN;
    sent = [];
    raw = [];
    listeners = {};
    constructor() {
        sockets.push(this);
    }
    addEventListener(type, fn) {
        (this.listeners[type] ||= []).push(fn);
    }
    send(text) {
        this.raw.push(text);
        this.sent.push(JSON.parse(text));
    }
}
globalThis.WebSocket = Socket;
const deliver = (message) => (sockets.at(-1).listeners.message || []).forEach((fn) => fn({ data: JSON.stringify(message) }));
const sent = (t) => sockets.flatMap((s) => s.sent).filter((m) => m.t === t);

class Track {
    readyState = 'live';
    enabled = true;
    constructor(kind = 'audio') {
        this.kind = kind;
    }
    stop() {
        this.readyState = 'ended';
    }
    getSettings() {
        return { width: 1920, height: 1080 };
    }
}
class Stream {
    constructor(tracks = [new Track()], id = 'local') {
        this.tracks = tracks;
        this.id = id;
    }
    getTracks() {
        return this.tracks;
    }
    getAudioTracks() {
        return this.tracks.filter((t) => t.kind === 'audio');
    }
    getVideoTracks() {
        return this.tracks.filter((t) => t.kind === 'video');
    }
}
globalThis.MediaStream = Stream;

// What happened in what order: a share's context made, and the browser's
// picker asked.
const order = [];
// What the member shares: a screen, with its sound unless a test says,
// or nothing, where they close the browser's picker; the picker stays up
// while a test holds it.
let shareSound = false;
let pickerCloses = false;
let pickerHeld = null;
let display = null;
Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
        userAgent: '',
        mediaDevices: {
            getUserMedia: async () => new Stream(),
            getDisplayMedia: async () => {
                order.push('picker');
                if (pickerCloses) throw Object.assign(new Error('closed'), { name: 'NotAllowedError' });
                await pickerHeld;
                display = new Stream(shareSound ? [new Track('video'), new Track('audio')] : [new Track('video')], 'display');
                return display;
            },
        },
    },
});

class AudioNode {
    connected = [];
    connect(node) {
        this.connected.push(node);
        return node;
    }
    disconnect() {
        this.connected = [];
        this.disconnected = true;
    }
}
// contexts are every audio context made; a share's is the one that loads
// Relay's worklet, which a browser fails to where a test says, or has no
// worklets at all.
const contexts = [];
let worklets = true;
let noWorklets = false;
globalThis.AudioContext = class {
    sampleRate = 48000;
    state = 'running';
    destination = new AudioNode();
    modules = [];
    audioWorklet = {
        addModule: async (url) => {
            this.modules.push(url);
            if (url === '/relay.worklet.js' && !worklets) throw new Error('no worklet');
        },
    };
    constructor(options) {
        this.options = options;
        if (noWorklets) this.audioWorklet = undefined;
        contexts.push(this);
    }
    async resume() {
        this.resumed = true;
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
        order.push('context');
        this.dest = Object.assign(new AudioNode(), { channelCount: 2, stream: new Stream([new Track()], 'destination') });
        return this.dest;
    }
};
const nodes = [];
globalThis.AudioWorkletNode = class extends AudioNode {
    constructor(ctx, name, options) {
        super();
        Object.assign(this, { ctx, name, options });
        this.port = { got: [], postMessage: (m) => this.port.got.push(m), onmessage: null };
        nodes.push(this);
    }
};
const relayNodes = () => nodes.filter((n) => n.name === 'relay');
globalThis.MessageChannel = class {
    port1 = { end: 1 };
    port2 = { end: 2 };
};
globalThis.Audio = class {
    volume = 1;
    muted = false;
    paused = true;
    srcObject = null;
    play() {
        this.paused = false;
        return Promise.resolve();
    }
    pause() {
        this.paused = true;
    }
};

const { TRACKS, freshCounts } = await import('../assets/js/sframe.worker.js');

// The frames worker counts the frames each sealed sender hands it, as the
// real one does; Relay's records what the page posts it, and speaks when
// a test says.
let counts = freshCounts();
const workers = [];
globalThis.Worker = class {
    constructor(url) {
        this.url = url;
        this.posted = [];
        this.onmessage = null;
        workers.push(this);
    }
    postMessage(m) {
        this.posted.push(m);
        if (m.t === 'end') counts = freshCounts();
        if (m.t === 'counts') realSetTimeout(() => this.onmessage?.({ data: { t: 'counts', ...structuredClone(counts) } }), 0);
    }
    terminate() {
        this.terminated = true;
    }
};
const relayWorkers = () => workers.filter((w) => w.url === '/relay.worker.js');
const said = (w) => w.posted.filter((m) => typeof m.send === 'string').map((m) => JSON.parse(m.send));
class Transform {
    constructor(worker, options) {
        this.worker = worker;
        this.options = options;
    }
}
globalThis.RTCRtpScriptTransform = Transform;

// A sender as Chromium's acts: a transform runs only where it came while
// the sender was open, in the task of the offer that made it. Each track
// that goes on it notes whether it went sealed, around its transform, or
// in the clear.
class Sender {
    #transform = null;
    open = true;
    runs = false;
    track = null;
    went = [];
    packets = 0;
    get transform() {
        return this.#transform;
    }
    set transform(t) {
        this.#transform = t;
        this.runs = this.open && !!t;
    }
    async replaceTrack(track) {
        await new Promise((resolve) => realSetTimeout(resolve, 1));
        this.track = track;
        if (track) this.went.push(this.runs ? 'sealed' : this.#transform ? 'around' : 'clear');
    }
    getStats() {
        return Promise.resolve(new Map([['out', { type: 'outbound-rtp', packetsSent: this.packets }]]));
    }
    getParameters() {
        return { encodings: [{}] };
    }
    setParameters() {
        return Promise.resolve();
    }
}
const peers = [];
globalThis.RTCPeerConnection = class {
    closedAtOnce = new Set();
    constructor() {
        this.transceivers = [];
        peers.push(this);
    }
    getTransceivers() {
        return this.transceivers;
    }
    async setRemoteDescription({ sdp }) {
        await new Promise((resolve) => realSetTimeout(resolve, 1));
        const made = [];
        for (const section of sdp.split('\r\nm=').slice(1)) {
            const kind = section.slice(0, section.indexOf(' '));
            const mid = /a=mid:(\S+)/.exec(section)[1];
            if (this.transceivers.some((t) => t.mid === mid)) continue;
            const sender = new Sender();
            sender.open = !this.closedAtOnce.has(mid);
            this.transceivers.push({ mid, kind, direction: 'recvonly', sender, receiver: { transform: null } });
            made.push(sender);
        }
        setImmediate(() => made.forEach((s) => (s.open = false)));
    }
    async createAnswer() {
        return { type: 'answer', sdp: 'v=0\r\n' };
    }
    async setLocalDescription(d) {
        this.localDescription = { sdp: d.sdp };
    }
    getStats() {
        return Promise.resolve(new Map());
    }
    close() {}
};

const { UNPLAYABLE, appEndedText, listFrame, pickFrame } = await import('../src/voice/appsound.js');
const {
    UNSEALED_SOUND, clearShareNotice, joinCall, leaveCall, listAppSounds, onCall, pickAppSound, setShareSettings, startShare, stopShare,
} = await import('../src/voice/voice.js');
let state = null;
onCall((s) => (state = s));
const settle = () => new Promise((resolve) => realSetTimeout(resolve, 20));

let version = 0;
function offer(share) {
    const sections = [['audio', '0', 'recvonly'], ['audio', '1', 'sendonly']];
    if (share) sections.push(['video', '2', 'recvonly'], ['audio', '3', 'recvonly']);
    const sdp = `v=0\r\n${sections.map(([kind, mid, dir]) => `m=${kind} 9 UDP/TLS/RTP/SAVPF 111\r\na=mid:${mid}\r\na=${dir}`).join('\r\n')}\r\n`;
    deliver({ t: 'call', d: { den: 'den1', channel: 'lounge', offer: { version: ++version, sdp, udp_port: 1, tcp_port: 2 } } });
}

// join joins the call, its first offer answered, with the helper's word
// on an app's sound.
async function join(appSound = true) {
    await joinCall('den1', 'lounge', { den: 'Den', channel: 'Lounge' });
    version = 0;
    deliver({ t: 'keys', d: { keys: {}, helper: true, covers: [], appSound } });
    offer(false);
    await settle();
    return peers.at(-1);
}

// share starts a share, its sections added by the den's next offer.
async function share() {
    order.length = 0;
    await startShare();
    offer(true);
    await settle();
}

const soundSender = (pc) => pc.transceivers.find((t) => t.mid === '3').sender;
// player is the share's context, the one that loaded Relay's worklet.
const player = () => contexts.filter((c) => c.modules.includes('/relay.worklet.js')).at(-1);
const shareSays = () => sent('voice.share').length;
const offers = () => version;

test("where the browser shares no sound, the app's track goes from the start, sealed, the share saying it has sound", async () => {
    shareSound = false;
    const pc = await join();
    const contextsBefore = contexts.length;
    await share();
    assert.deepEqual(order, ['context', 'picker'], 'the context is made in the click, before the browser\'s picker');
    assert.equal(contexts.length, contextsBefore + 1);
    const ctx = player();
    assert.equal(ctx.options.sampleRate, 48000);
    assert.equal(sent('voice.share').at(-1).d.sound, true);
    assert.equal(state.share.sound, true, 'no "no sound" tip');
    assert.equal(state.share.ownSound, false);
    assert.deepEqual(state.share.app, { picked: '', apps: [], listed: false, problem: '' });
    const sender = soundSender(pc);
    assert.deepEqual(sender.went, ['sealed']);
    assert.equal(sender.track.kind, 'audio');
    assert.notEqual(sender.track, display.getAudioTracks()[0]);
    assert.equal(relayWorkers().length, 0, 'no socket until the picker opens');

    // The picker opens its socket, on the page's own origin, with no query.
    listAppSounds(true);
    const w = relayWorkers().at(-1);
    assert.equal(w.posted.find((m) => m.url).url, 'ws://localhost:8484/api/share/sound');
    assert.ok(w.posted.findIndex((m) => m.port) < w.posted.findIndex((m) => m.url));
    assert.deepEqual(said(w), [JSON.parse(listFrame(true))]);
    w.onmessage({ data: { t: 'text', text: '{"t":"apps","apps":["Game","Music"]}' } });
    assert.deepEqual(state.share.app.apps, ['Game', 'Music']);
    assert.equal(state.share.app.listed, true);

    // A pick plays through one node, made at the first, and tells the den
    // nothing.
    const says = shareSays();
    const offered = offers();
    ctx.resumed = false;
    pickAppSound('Game');
    assert.ok(ctx.resumed, 'the pick resumes the context in its click');
    await settle();
    assert.equal(relayNodes().length, 1);
    const node = relayNodes()[0];
    assert.equal(node.ctx, ctx);
    assert.deepEqual(node.options, { numberOfInputs: 0, outputChannelCount: [2], processorOptions: { buffer: 40 } });
    assert.ok(node.connected.length === 1 && node.connected[0].stream.getAudioTracks()[0] === sender.track, "it plays into the share's track");
    assert.equal(node.port.got.filter((m) => m.port).length, 1, "it takes the worker's packets");
    assert.equal(typeof node.port.onmessage, 'function', "the worklet's reports are heard, so none queue");
    node.port.onmessage({ data: { playing: true } });
    assert.equal(state.share.app.picked, 'Game');
    pickAppSound('Music');
    await settle();
    pickAppSound('');
    await settle();
    assert.deepEqual(said(w).slice(1), [JSON.parse(pickFrame('Game')), JSON.parse(pickFrame('Music')), JSON.parse(pickFrame(''))]);
    assert.equal(relayNodes().length, 1, 'another pick makes no node');
    assert.equal(relayWorkers().length, 1, 'nor a socket');
    assert.deepEqual(sender.went, ['sealed'], 'and leaves the sender as it was');
    assert.equal(shareSays(), says, 'no voice.share');
    assert.equal(offers(), offered, 'no offer');
    listAppSounds(false);
    assert.deepEqual(said(w).at(-1), JSON.parse(listFrame(false)));

    // The share's end takes everything with it.
    stopShare();
    await settle();
    assert.ok(w.terminated);
    assert.ok(w.posted.some((m) => m.stop));
    assert.ok(node.disconnected);
    assert.equal(sender.went.length, 1);
    assert.equal(ctx.state, 'closed');
    leaveCall();
});

test("where the browser shares its own sound, a pick swaps the app's on, sealed, and none puts the browser's back", async () => {
    shareSound = true;
    const pc = await join();
    await share();
    const own = display.getAudioTracks()[0];
    const sender = soundSender(pc);
    assert.equal(sender.track, own);
    assert.equal(state.share.ownSound, true);
    const says = shareSays();
    listAppSounds(true);
    pickAppSound('Game');
    await settle();
    const app = relayNodes().at(-1).connected[0].stream.getAudioTracks()[0];
    assert.equal(sender.track, app);
    pickAppSound('');
    await settle();
    assert.equal(sender.track, own);
    assert.equal(own.readyState, 'live', "the browser's own goes on");
    // Two picks at once leave the last on the sender.
    pickAppSound('Game');
    pickAppSound('');
    pickAppSound('Music');
    await settle();
    assert.equal(sender.track, app);
    assert.ok(sender.went.every((w) => w === 'sealed'), sender.went.join());
    assert.equal(shareSays(), says);

    // The socket's end leaves no app picked, the browser's own back on, and
    // says why; the picker opens another.
    const w = relayWorkers().at(-1);
    w.onmessage({ data: { t: 'ended', why: 'page' } });
    await settle();
    assert.ok(w.terminated);
    assert.equal(state.share.app.picked, '');
    assert.equal(sender.track, own);
    assert.equal(state.shareNotice.text, appEndedText('page'));
    assert.equal(state.share.app.problem, appEndedText('page'));
    const node = relayNodes().at(-1);
    const sockets = relayWorkers().length;
    listAppSounds(true);
    assert.equal(relayWorkers().length, sockets + 1);
    assert.deepEqual(said(relayWorkers().at(-1)), [JSON.parse(listFrame(true))]);
    assert.equal(node.port.got.filter((m) => m.port).length, 2, "the node takes the new socket's packets");
    assert.equal(relayNodes().at(-1), node, 'one node for the share');
    assert.equal(state.share.app.problem, '');
    // One that ends with nothing picked says so in the picker alone.
    clearShareNotice();
    const again = relayWorkers().at(-1);
    again.onmessage({ data: { t: 'closed' } });
    await settle();
    assert.ok(again.terminated);
    assert.equal(state.shareNotice, null);
    assert.equal(state.share.app.problem, appEndedText('closed'));
    assert.equal(sender.track, own);
    const ctx = player();
    leaveCall();
    assert.equal(ctx.state, 'closed', 'the call\'s end closes it');
    assert.equal(own.readyState, 'ended');
});

test("the browser's picker closed, or the call gone meanwhile, closes the share's context", async () => {
    shareSound = false;
    await join();
    pickerCloses = true;
    await startShare();
    pickerCloses = false;
    assert.equal(player().state, 'closed');
    assert.equal(state.share, null);
    assert.equal(state.shareNotice, null);
    leaveCall();

    // The call ends while the browser's picker is up.
    shareSound = true;
    await join();
    let pick;
    pickerHeld = new Promise((resolve) => (pick = resolve));
    order.length = 0;
    const starting = startShare();
    try {
        for (let i = 0; i < 20 && !order.includes('picker'); i++) await settle();
        assert.deepEqual(order, ['context', 'picker']);
        const ctx = player();
        assert.equal(ctx.state, 'running');
        const opened = relayWorkers().length;
        leaveCall();
        pick();
        await starting;
        assert.equal(ctx.state, 'closed', "the share's context");
        assert.equal(ctx.dest.stream.getAudioTracks()[0].readyState, 'ended', "the player's track");
        assert.ok(display.getTracks().every((t) => t.readyState === 'ended'), 'what the browser captured');
        assert.equal(state.share, null);
        assert.equal(relayWorkers().length, opened, 'no socket');
    } finally {
        pick();
        pickerHeld = null;
        leaveCall();
    }
});

test("why an app's sound stopped is text, from the table's own words alone", () => {
    const lost = appEndedText('closed');
    assert.match(lost, /lost touch/);
    for (const why of ['call', 'page', 'closing']) assert.notEqual(appEndedText(why), lost, why);
    for (const why of ['constructor', '__proto__', 'toString', 'hasOwnProperty', undefined, null, 5, {}, ['call']]) {
        assert.equal(appEndedText(why), lost, String(why));
    }
});

test("a socket's end the page has no word for says it lost touch, as text", async () => {
    shareSound = true;
    await join();
    try {
        await share();
        for (const why of ['constructor', ['call']]) {
            listAppSounds(true);
            const w = relayWorkers().at(-1);
            pickAppSound('Game');
            await settle();
            w.onmessage({ data: { t: 'ended', why } });
            await settle();
            assert.equal(state.share.app.problem, appEndedText('closed'), String(why));
            assert.equal(state.shareNotice.text, appEndedText('closed'), String(why));
        }
    } finally {
        leaveCall();
    }
});

test("a browser with no worklets closes the share's context, and the share starts without a picker", async () => {
    shareSound = false;
    await join();
    try {
        const before = contexts.length;
        noWorklets = true;
        try {
            await startShare();
        } finally {
            noWorklets = false;
        }
        offer(true);
        await settle();
        assert.equal(contexts.length, before + 1);
        assert.equal(contexts.at(-1).state, 'closed');
        assert.ok(state.share, 'the share starts');
        assert.equal(state.share.app, null, 'without a picker');
        assert.equal(sent('voice.share').at(-1).d.on, true);
    } finally {
        noWorklets = false;
        leaveCall();
    }
});

test("a browser that can't run the player says so, drops the pick, and takes no other", async () => {
    shareSound = true;
    const pc = await join();
    worklets = false;
    await share();
    worklets = true;
    const own = display.getAudioTracks()[0];
    listAppSounds(true);
    const w = relayWorkers().at(-1);
    const nodes = relayNodes().length;
    pickAppSound('Game');
    await settle();
    assert.equal(relayNodes().length, nodes);
    assert.equal(state.share.app.problem, UNPLAYABLE);
    assert.equal(state.share.app.picked, '');
    assert.equal(soundSender(pc).track, own, "the browser's own sound goes back on");
    assert.deepEqual(said(w).slice(1), [JSON.parse(pickFrame('Game')), JSON.parse(pickFrame(''))], 'and the service reads none');
    pickAppSound('Music');
    await settle();
    assert.equal(said(w).length, 3, 'another pick asks nothing');
    assert.equal(state.share.app.picked, '');
    assert.equal(soundSender(pc).track, own);
    assert.equal(state.share.app.problem, UNPLAYABLE);
    leaveCall();
});

test("a sound sender sent around its seal takes the app's sound and its picker away, and no later share offers it", async () => {
    shareSound = false;
    const pc = await join();
    pc.closedAtOnce.add('3');
    await share();
    const ctx = player();
    listAppSounds(true);
    const w = relayWorkers().at(-1);
    const sender = soundSender(pc);
    assert.deepEqual(sender.went, ['around']);
    sender.packets += 50;
    for (const h of [...sealChecks]) h.fn();
    await settle();
    assert.equal(sender.track, null);
    assert.equal(state.shareNotice.text, UNSEALED_SOUND);
    assert.equal(state.share.app, null, 'the picker goes');
    assert.equal(state.share.sound, false);
    assert.deepEqual(sent('voice.share').at(-1).d, { den: 'den1', on: true, sound: false });
    assert.equal(ctx.state, 'closed');
    assert.ok(w.terminated);
    stopShare();
    await settle();
    const before = contexts.length;
    await startShare();
    assert.equal(contexts.length, before, 'no context for a share whose sound would go unsealed');
    assert.equal(state.share.app, null);
    leaveCall();
});

test("without the helper's word, or with sound off in the settings, a share offers no app's sound", async () => {
    shareSound = false;
    await join(false);
    let before = contexts.length;
    await share();
    assert.equal(contexts.length, before);
    assert.equal(state.share.app, null);
    assert.equal(state.share.sound, false, 'the "no sound" tip stays');
    assert.equal(sent('voice.share').at(-1).d.sound, false);
    leaveCall();

    await join(true);
    setShareSettings({ sound: false });
    before = contexts.length;
    await share();
    assert.equal(contexts.length, before);
    assert.equal(state.share.app, null);
    setShareSettings({ sound: true });
    leaveCall();
});

test("an app's name goes to no den, no note and no storage", () => {
    assert.ok(sent('voice.note').length > 0, 'the call noted what it did');
    for (const text of sockets.flatMap((s) => s.raw)) assert.ok(!/Game|Music/.test(text), text);
    for (const v of kept.values()) assert.ok(!/Game|Music/.test(v), v);
});

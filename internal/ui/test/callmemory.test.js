// What a call remembers, as the page drives it through voice.js, with
// stand-ins for the browser, the service and the den: a share's mute, kept
// by den and sharer beside its level and read as the page starts; a mute
// the member set on another member, across that member's leaving and
// coming back; and a share the page was watching as it ended, watched again
// as its sharer starts another within five minutes, by the page's clock,
// which the tests move.

import assert from 'node:assert/strict';
import { after, test } from 'node:test';

const realSetTimeout = setTimeout;
const wait = (ms = 5) => new Promise((r) => realSetTimeout(r, ms));
// The call's own waits, as for an offer that never comes, outlast the
// tests, and don't hold the run open.
globalThis.setTimeout = (fn, ms, ...args) => {
    const t = realSetTimeout(fn, ms, ...args);
    if (ms >= 1000) t.unref();
    return t;
};
// The page's clock, which later moves on.
const realNow = performance.now.bind(performance);
let skew = 0;
performance.now = () => realNow() + skew;
const later = (minutes, seconds = 0) => (skew += (minutes * 60 + seconds) * 1000);

const app = { dataset: { voiceWorklet: '/voice.worklet.js', rnnoiseModule: '/rnnoise.wasm' } };
globalThis.document = {
    getElementById: (id) => (id === 'app' ? app : null),
    addEventListener() {},
    hidden: false,
    visibilityState: 'visible',
    hasFocus: () => true,
    activeElement: null,
};
globalThis.window = { location: { protocol: 'http:', host: 'localhost:8484' }, addEventListener() {} };

// What a page before this one kept: Cy's share muted at 40%, and Cy muted
// for the member here from 60%; and what no page writes, which reads as
// nothing.
const kept = new Map([
    ['DENS_SHARE_MUTES', '{"den1:9":true,"den1:8":"true","den2:8":1}'],
    ['DENS_SHARE_VOLUMES', '{"den1:9":0.4}'],
    ['DENS_VOLUMES', '{"den1:9":0}'],
    ['DENS_UNMUTED_VOLUMES', '{"den1:9":0.6}'],
]);
globalThis.localStorage = { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v), removeItem: (k) => kept.delete(k) };
const keptAt = (key) => JSON.parse(kept.get(key) || '{}');

// The den's state as the page fetches it while it joins: calls is who the
// den has in its calls then.
const den = { calls: [] };
const json = (body) => ({ ok: true, status: 200, headers: { get: () => null }, text: async () => JSON.stringify(body) });
globalThis.fetch = async (url) => {
    if (url === '/api/dens/den1/state') {
        return json({
            me: { id: '7', role: 'member' }, call_limits: { share_viewers: 8 }, calls: den.calls, blocked: den.blocked,
            members: [{ id: '7', display_name: 'Me' }, { id: '8', display_name: 'Bo' }, { id: '9', display_name: 'Cy' }],
        });
    }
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
    constructor(tracks = [new Track()], id = 'local') {
        this.tracks = tracks;
        this.id = id;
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
    port = { postMessage() {}, onmessage: null };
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
// elements are the media elements the page made, each playing a member.
const elements = [];
globalThis.Audio = class {
    volume = 1;
    muted = false;
    srcObject = null;
    constructor() {
        elements.push(this);
    }
    play() {
        return Promise.resolve();
    }
    pause() {}
};

const {
    closePlayer, joinCall, leaveCall, memberMuted, onCall, setDeafened, setMemberMuted, setShareVolume, setVolume, toggleShareMute, unwatchShare, watchShare,
} = await import('../src/voice/voice.js');

let seen = null;
onCall((s) => (seen = s));
after(() => leaveCall());

const LABEL = { den: 'Den', channel: 'Lounge' };
const ME = { id: '7' };
const sharing = (id) => ({ id, sharing: true });
// inCall is the den's word on who is in the call, and call a frame of the
// page's own call.
const inCall = (...members) => deliver({ t: 'den', d: { den: 'den1', events: [{ t: 'voice.state', d: { calls: [{ channel_id: 'lounge', members }] } }] } });
const call = (d) => deliver({ t: 'call', d: { den: 'den1', channel: 'lounge', ...d } });
const refuse = (member, reason) => call({ refused: { what: 'watch', member_id: member, reason } });

// join joins the call, its media up, the den listing this member in it.
async function join(...others) {
    await joinCall('den1', 'lounge', LABEL);
    await wait();
    deliver({ t: 'dens', d: { dens: [{ den_id: 'den1', state: 'connected' }] } });
    const peer = peers.at(-1);
    peer.connectionState = 'connected';
    peer.onconnectionstatechange();
    inCall(ME, ...others);
}
// comes has a share's stream come, as the den sends it once it took the
// watch; hears has a member's voice come, and returns the element playing
// it and the stream, which goes as they leave.
const comes = (member) => peers.at(-1).ontrack({ streams: [new Stream([new Track()], `screen-${member}`)], track: { kind: 'video' } });
function hears(member) {
    const stream = new Stream([new Track()], member);
    peers.at(-1).ontrack({ streams: [stream], track: { kind: 'audio' } });
    return { stream, element: elements.at(-1) };
}
function left({ stream }) {
    stream.tracks.length = 0;
    stream.onremovetrack();
}
// watch is the member's click on a share, whose stream then comes.
function watch(member, label) {
    watchShare(member, label);
    comes(member);
}
const watching = (member) => {
    const w = seen.watched.find((x) => x.member === member);
    return w ? { volume: w.volume, level: w.level } : null;
};
// watches are the watch frames the page sent from at on.
const watches = (at = 0) => sent.slice(at).filter((m) => m.t === 'voice.watch').map((m) => m.d);
const WATCH_BO = { den: 'den1', member_id: '8', on: true };

test("the browser's kept share mutes are read as the page starts, as the levels are, and only what the page writes is one", async () => {
    await join(sharing('8'), sharing('9'));
    watch('9', 'Cy');
    assert.deepEqual(watching('9'), { volume: 0, level: 0.4 }, 'muted, its level kept for the unmute');
    watch('8', 'Bo');
    assert.deepEqual(watching('8'), { volume: 1, level: 1 }, 'a mute kept as anything but true is none');
    toggleShareMute('9');
    assert.deepEqual(watching('9'), { volume: 0.4, level: 0.4 }, 'unmuted to its level');
    assert.equal(kept.has('DENS_SHARE_MUTES'), false, 'and with no mute left the key goes, what was no mute with it');
    leaveCall();
});

test("a share's mute is kept by den and sharer: watched again it starts muted, at its level once unmuted", async () => {
    await join(sharing('8'));
    watch('8', 'Bo');
    setShareVolume('8', 0.4);
    toggleShareMute('8');
    assert.deepEqual(watching('8'), { volume: 0, level: 0.4 });
    assert.deepEqual(keptAt('DENS_SHARE_MUTES'), { 'den1:8': true });
    assert.equal(keptAt('DENS_SHARE_VOLUMES')['den1:8'], 0.4, 'its level stays kept');
    unwatchShare('8');
    watch('8', 'Bo');
    assert.deepEqual(watching('8'), { volume: 0, level: 0.4 }, 'muted where it was');
    // Across the page's own call too.
    leaveCall();
    await join(sharing('8'));
    watch('8', 'Bo');
    assert.deepEqual(watching('8'), { volume: 0, level: 0.4 });
    toggleShareMute('8');
    assert.deepEqual(watching('8'), { volume: 0.4, level: 0.4 });
    assert.equal(kept.has('DENS_SHARE_MUTES'), false, 'unmuted, it drops out');
    unwatchShare('8');
    watch('8', 'Bo');
    assert.deepEqual(watching('8'), { volume: 0.4, level: 0.4 }, 'and starts unmuted');
    setShareVolume('8', 1);
    leaveCall();
});

test("a slide of a muted share's volume above 0 unmutes it, and a slide to 0 mutes it, as the next watch starts", async () => {
    await join(sharing('8'));
    watch('8', 'Bo');
    toggleShareMute('8');
    assert.deepEqual(keptAt('DENS_SHARE_MUTES'), { 'den1:8': true });
    setShareVolume('8', 0.6);
    assert.deepEqual(watching('8'), { volume: 0.6, level: 0.6 });
    assert.equal(kept.has('DENS_SHARE_MUTES'), false, 'slid past 0, it is no longer muted');
    unwatchShare('8');
    watch('8', 'Bo');
    assert.deepEqual(watching('8'), { volume: 0.6, level: 0.6 });
    setShareVolume('8', 0);
    assert.deepEqual(watching('8'), { volume: 0, level: 0.6 });
    assert.deepEqual(keptAt('DENS_SHARE_MUTES'), { 'den1:8': true }, 'slid to 0, it is');
    unwatchShare('8');
    watch('8', 'Bo');
    assert.deepEqual(watching('8'), { volume: 0, level: 0.6 });
    toggleShareMute('8');
    setShareVolume('8', 1);
    assert.equal(kept.has('DENS_SHARE_MUTES'), false);
    assert.deepEqual(keptAt('DENS_SHARE_VOLUMES'), { 'den1:9': 0.4 }, "Cy's level, as it was");
    leaveCall();
});

test('a member muted for the member here stays muted as they leave the call and come back, and unmutes to the volume they had', async () => {
    await join({ id: '8' }, { id: '9' });
    // Cy, whom a page before this one muted from 60%.
    const cy = hears('9');
    assert.equal(cy.element.volume, 0);
    assert.equal(memberMuted(seen.volumes, 'den1', '9'), true);
    const bo = hears('8');
    setVolume('den1', '8', 0.4);
    assert.equal(bo.element.volume, 0.4);
    setMemberMuted('den1', '8', true);
    assert.equal(bo.element.volume, 0);
    assert.deepEqual(keptAt('DENS_VOLUMES'), { 'den1:9': 0, 'den1:8': 0 });
    assert.deepEqual(keptAt('DENS_UNMUTED_VOLUMES'), { 'den1:9': 0.6, 'den1:8': 0.4 });

    // Bo leaves: the den takes their voice away, and the page lets go of
    // what played it.
    left(bo);
    inCall(ME, { id: '9' });
    assert.equal(bo.element.srcObject, null);
    // And comes back, in an element of their own.
    inCall(ME, { id: '8' }, { id: '9' });
    const back = hears('8');
    assert.notEqual(back.element, bo.element);
    assert.equal(back.element.volume, 0, 'still muted');
    assert.equal(memberMuted(seen.volumes, 'den1', '8'), true);

    // The member here leaves and joins again: the same.
    leaveCall();
    await join({ id: '8' }, { id: '9' });
    const again = hears('8');
    assert.equal(again.element.volume, 0, "across the page's own call too");
    setMemberMuted('den1', '8', false);
    assert.equal(again.element.volume, 0.4, 'unmuted to 40%');
    const cyAgain = hears('9');
    setMemberMuted('den1', '9', false);
    assert.equal(cyAgain.element.volume, 0.6, "and Cy to the 60% the page before kept");
    assert.deepEqual(keptAt('DENS_UNMUTED_VOLUMES'), {});
    setVolume('den1', '8', 1);
    setVolume('den1', '9', 1);
    leaveCall();
});

test('a share that ends while the page watches it is watched again as its sharer starts another within five minutes, with the frame a click sends', async () => {
    await join(sharing('8'));
    watch('8', 'Bo');
    const from = sent.length;
    inCall(ME, { id: '8' });
    assert.equal(watching('8'), null, 'ended, it leaves the player');
    later(4, 59);
    inCall(ME, sharing('8'));
    assert.deepEqual(watches(from), [WATCH_BO]);
    assert.deepEqual(seen.watched.map((w) => [w.member, w.label, w.volume]), [['8', 'Bo', 1]], 'under the name it had, at its level');
    comes('8');
    // And again each time, their leaving the call between too.
    inCall(ME);
    inCall(ME, { id: '8' });
    assert.deepEqual(watches(from), [WATCH_BO], 'not while they share nothing');
    inCall(ME, sharing('8'));
    assert.deepEqual(watches(from), [WATCH_BO, WATCH_BO]);
    leaveCall();
});

test('past five minutes a share that starts again stays a click, as does one the page never watched', async () => {
    await join(sharing('8'), sharing('9'));
    watch('8', 'Bo');
    const from = sent.length;
    inCall(ME, { id: '8' }, { id: '9' });
    later(5, 1);
    inCall(ME, sharing('8'), sharing('9'));
    assert.deepEqual(watches(from), [], 'neither is watched');
    assert.equal(seen.watched.length, 0);
    // Nor at its next start, however soon: it was forgotten.
    inCall(ME, { id: '8' });
    inCall(ME, sharing('8'));
    assert.deepEqual(watches(from), []);
    leaveCall();
});

test('a share the member stopped watching is not watched again, nor one that ended before they left the call or joined another', async () => {
    await join(sharing('8'));
    watch('8', 'Bo');
    unwatchShare('8');
    let from = sent.length;
    inCall(ME, { id: '8' });
    inCall(ME, sharing('8'));
    assert.deepEqual(watches(from), [], 'stopped by the member');

    watch('8', 'Bo');
    inCall(ME, { id: '8' });
    from = sent.length;
    leaveCall();
    await join(sharing('8'));
    inCall(ME, sharing('8'));
    assert.deepEqual(watches(from), [], 'a call the member left');

    watch('8', 'Bo');
    inCall(ME, { id: '8' });
    from = sent.length;
    await joinCall('den1', 'games', { den: 'Den', channel: 'Games' });
    await join(sharing('8'));
    inCall(ME, sharing('8'));
    assert.deepEqual(watches(from), [], 'another call between');
    leaveCall();
});

test("the player closed by its ✕ stops every watch, and a share that ended under it before isn't watched again", async () => {
    await join(sharing('8'), sharing('9'));
    watch('8', 'Bo');
    watch('9', 'Cy');
    // Bo's share ends, which the call remembers; then the member closes
    // the player.
    inCall(ME, { id: '8' }, sharing('9'));
    closePlayer();
    assert.equal(seen.watched.length, 0, 'the player holds nothing');
    const from = sent.length;
    later(2);
    inCall(ME, sharing('8'), sharing('9'));
    assert.deepEqual(watches(from), [], "Bo's next share stays a click");
    assert.equal(seen.watched.length, 0, 'and the player stays closed');
    inCall(ME, sharing('8'), { id: '9' });
    inCall(ME, sharing('8'), sharing('9'));
    assert.deepEqual(watches(from), [], "as does Cy's, which the ✕ stopped");
    // A click watches again, and that share is remembered as any.
    watch('8', 'Bo');
    inCall(ME, { id: '8' }, sharing('9'));
    inCall(ME, sharing('8'), sharing('9'));
    assert.deepEqual(watches(from), [WATCH_BO, WATCH_BO]);
    leaveCall();
});

test("the den's refusal of a watch the page made by itself stands: it shows as any refusal, and nothing asks again", async () => {
    await join(sharing('8'));
    watch('8', 'Bo');
    const from = sent.length;
    inCall(ME, { id: '8' });
    inCall(ME, sharing('8'));
    assert.deepEqual(watches(from), [WATCH_BO]);
    refuse('8', 'full');
    assert.equal(watching('8'), null);
    assert.match(seen.shareNotice.text, /as many viewers as the den allows \(8\)/);
    inCall(ME, { id: '8' });
    inCall(ME, sharing('8'));
    assert.deepEqual(watches(from), [WATCH_BO], 'not asked again at the next start');

    // One refused because the share had ended already isn't asked again
    // either, whichever the page hears first.
    for (const first of ['refusal', 'state']) {
        watch('8', 'Bo');
        const at = sent.length;
        inCall(ME, { id: '8' });
        inCall(ME, sharing('8'));
        assert.deepEqual(watches(at), [WATCH_BO], first);
        if (first === 'refusal') refuse('8', 'not_sharing');
        inCall(ME, { id: '8' });
        if (first === 'state') refuse('8', 'not_sharing');
        inCall(ME, sharing('8'));
        assert.deepEqual(watches(at), [WATCH_BO], `${first} first: once`);
        assert.equal(watching('8'), null);
    }
    leaveCall();
});

test("the page's own call coming back watches again what it watched, once its sharer shares again, whichever the page hears first of the den's refusal and its state", async () => {
    for (const first of ['refusal', 'state']) {
        await join(sharing('8'));
        watch('8', 'Bo');
        // The den failed the call: the page joins again, 500 ms on, and asks
        // for what it watched, as it always has.
        call({ ended: 'failed' });
        assert.equal(seen.call.status, 'reconnecting');
        const from = sent.length;
        await wait(700);
        assert.deepEqual(sent.slice(from).filter((m) => ['voice.join', 'voice.watch'].includes(m.t)).map((m) => m.t), ['voice.join', 'voice.watch'], first);
        // Bo isn't back yet, so the den refuses, and says who is in the call.
        if (first === 'refusal') refuse('8', 'not_sharing');
        inCall(ME);
        if (first === 'state') refuse('8', 'not_sharing');
        assert.equal(watching('8'), null, first);
        assert.equal(seen.shareNotice.text, 'That share has ended.');
        inCall(ME, { id: '8' });
        assert.deepEqual(watches(from), [WATCH_BO], `${first} first: nothing more until Bo shares`);
        inCall(ME, sharing('8'));
        assert.deepEqual(watches(from), [WATCH_BO, WATCH_BO], `${first} first: watched again`);
        assert.deepEqual(watching('8'), { volume: 1, level: 1 });
        assert.equal(seen.shareNotice, null, 'and the refusal is said no more');
        leaveCall();
    }

    // By the same bound.
    await join(sharing('8'));
    watch('8', 'Bo');
    call({ ended: 'failed' });
    const from = sent.length;
    await wait(700);
    refuse('8', 'not_sharing');
    inCall(ME);
    later(5, 1);
    inCall(ME, sharing('8'));
    assert.deepEqual(watches(from), [WATCH_BO], 'past five minutes, a click');
    leaveCall();
});

test('a call joined again by a click while it reconnects watches again what it watched, after its join and never before', async () => {
    await join(sharing('8'));
    watch('8', 'Bo');
    call({ ended: 'failed' });
    assert.equal(seen.call.status, 'reconnecting');
    const from = sent.length;
    // The den's state, as the page fetches it before it joins, lists this
    // member, as for a call another of their devices holds, and Bo sharing.
    den.calls = [{ channel_id: 'lounge', members: [ME, sharing('8')] }];
    try {
        await joinCall('den1', 'lounge', LABEL);
        await wait();
        assert.deepEqual(watches(from), [], 'nothing asked on the fetched state');
        assert.equal(watching('8'), null);
        inCall(ME, sharing('8'));
        assert.deepEqual(sent.slice(from).filter((m) => ['voice.join', 'voice.watch'].includes(m.t)).map((m) => m.t), ['voice.join', 'voice.watch']);
        assert.deepEqual(watching('8'), { volume: 1, level: 1 });
    } finally {
        den.calls = [];
        leaveCall();
    }
});

test('a share that starts again while the den is away is watched once the den takes the call back', async () => {
    await join(sharing('8'));
    watch('8', 'Bo');
    inCall(ME, { id: '8' });
    const from = sent.length;
    // The service's connection to the den drops, which holds the call.
    call({ ended: 'disconnected' });
    inCall(ME, sharing('8'));
    assert.deepEqual(watches(from), [], 'held, nothing can be asked');
    call({ resumed: true });
    assert.deepEqual(watches(from), [WATCH_BO]);
    comes('8');

    // One the member watched by a click meanwhile, and stopped watching,
    // is theirs to watch.
    inCall(ME, { id: '8' });
    call({ ended: 'disconnected' });
    inCall(ME, sharing('8'));
    watchShare('8', 'Bo');
    unwatchShare('8');
    const at = sent.length;
    call({ resumed: true });
    assert.deepEqual(watches(at), []);
    leaveCall();
});

test('a blocked member plays silent, voice, sound and share, rings for nothing, and is back at the volume they had once unblocked', async () => {
    const event = (e) => deliver({ t: 'den', d: { den: 'den1', events: [e] } });
    setVolume('den1', '8', 0.5);
    await join(sharing('8'), ME);
    const { element } = hears('8');
    const board = hears('soundboard').element;
    watch('8', 'Bo');
    setShareVolume('8', 0.4);
    const volumes = ['DENS_VOLUMES', 'DENS_SHARE_VOLUMES', 'DENS_SHARE_MUTES'].map((k) => kept.get(k));
    const share = () => seen.watched.find((w) => w.member === '8');
    call({ talking: ['8', '9'] });
    assert.deepEqual([element.muted, element.volume, share().blocked, seen.speaking.has('8')], [false, 0.5, false, true]);
    event({ t: 'blocked', d: ['8'] });
    assert.deepEqual([element.muted, share().blocked, share().volume], [true, true, 0.4]);
    assert.deepEqual([...seen.speaking], ['9'], 'the one who talks and is not blocked');
    call({ sounding: '8' });
    assert.equal(board.muted, true, "their sound, on the soundboard's one track");
    call({ sounding: '9' });
    assert.equal(board.muted, false, "another's");
    call({ sounding: '' });
    assert.equal(board.muted, true, 'no one named, since a sound can come before its name or outlast it');
    inCall({ id: '9' }, ME);
    assert.equal(board.muted, false, 'and heard whole with nobody blocked in the call');
    inCall(sharing('8'), { id: '9' }, ME);
    assert.equal(board.muted, true, 'until one is');
    call({ sounding: '9' });
    call({ ended: 'disconnected' });
    assert.equal(board.muted, true, 'the den away, which names no one, while its media still flows');
    call({ resumed: true });
    setDeafened(true);
    setDeafened(false);
    assert.equal(element.muted, true, 'undeafening brings back nobody blocked');
    event({ t: 'blocked', d: [] });
    assert.deepEqual([element.muted, element.volume, share().blocked, share().volume], [false, 0.5, false, 0.4]);
    assert.deepEqual(['DENS_VOLUMES', 'DENS_SHARE_VOLUMES', 'DENS_SHARE_MUTES'].map((k) => kept.get(k)), volumes, 'nothing kept changed');
    leaveCall();
    den.blocked = ['8'];
    await join(ME);
    assert.equal(hears('8').element.muted, true, 'from their first word in a call joined after');
    leaveCall();
    delete den.blocked;
    setVolume('den1', '8', 1);
});

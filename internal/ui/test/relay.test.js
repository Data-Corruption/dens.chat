// Relay's player, run in Node: the worklet's buffer as plain
// code, a block at a time as an output asks for them, its target
// following the output's stride, its steering, a gap the path left faded
// across, a run dry counted, and its start at its target; the worker
// cutting a message into packets, and carrying the page's words and the
// service's; and the member's buffer, and why a listening ended.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import './worklet-globals.js';
import { FADE, HEADER, MOST_STEER, Player } from '../assets/js/relay.worklet.js';
import { handler, split } from '../assets/js/relay.worker.js';
import { BUFFER_HIGH, BUFFER_LOW, bufferChoice, endedText, setBufferChoice } from '../src/voice/relay.js';

const RATE = 48000;
const FRAMES = 240;

// packet is a packet as the service sends one: its place, its rate, and
// frames that all hold value.
function packet(place, value = 0.5, rate = RATE, frames = FRAMES) {
    const buf = new ArrayBuffer(HEADER + frames * 4);
    const view = new DataView(buf);
    view.setUint32(0, place >>> 0, true);
    view.setUint32(4, rate, true);
    const pcm = new Int16Array(buf, HEADER);
    pcm.fill(Math.round(value * 32767));
    return buf;
}

// output plays blocks of 128 every stride milliseconds, feeding a packet
// whenever the source's clock, clock times the output's, says one is due,
// and returns what it played.
function output(player, { ms, stride = 128 / 48, clock = 1, feed = true, from = 0, lose = () => false }) {
    const played = [];
    let place = from;
    let wall = 0;
    let due = 0;
    const blocks = Math.round(ms / stride);
    for (let b = 0; b < blocks; b++) {
        wall += stride;
        // A block of 128 at the output's rate is this much of the source's.
        due += 128 * clock;
        while (feed && due >= FRAMES) {
            if (!lose(place)) player.packet(packet(place));
            place += FRAMES;
            due -= FRAMES;
        }
        const l = new Float32Array(128);
        const r = new Float32Array(128);
        player.render(l, r, wall);
        played.push(...l);
    }
    return { played, place };
}

test('the player keeps its buffer, starting once it holds it, and plays what came', () => {
    const p = new Player({ buffer: 40, rate: RATE });
    for (let i = 0; i < 7; i++) p.packet(packet(i * FRAMES));
    const l = new Float32Array(128);
    const r = new Float32Array(128);
    p.render(l, r, 0);
    assert.ok(l.every((x) => x === 0), 'nothing plays under its buffer of 40 ms');
    for (let i = 7; i < 12; i++) p.packet(packet(i * FRAMES));
    p.render(l, r, 3);
    assert.ok(p.playing);
    assert.ok(l[0] > 0 && l[0] < 0.1, 'it fades in');
    p.render(l, r, 6);
    assert.ok(Math.abs(l[64] - 0.5) < 0.01, `then plays the packets as they came: ${l[64]}`);
    const report = p.report();
    assert.equal(report.packets, 12);
    assert.ok(report.level < -5 && report.level > -8, `at their level: ${report.level} dB`);
});

test('its target follows the output: one and a half of its longest stride, and 10 ms', () => {
    const p = new Player({ buffer: 40, rate: RATE });
    output(p, { ms: 2000, stride: 10 });
    p.report();
    assert.equal(p.target, 40, 'an output asking every 10 ms leaves it at 40');
    output(p, { ms: 2000, stride: 100, from: 96000 });
    p.report();
    assert.equal(p.target, 160, 'one asking every 100 ms moves it to 160');
    const high = new Player({ buffer: 150, rate: RATE });
    output(high, { ms: 2000, stride: 10 });
    high.report();
    assert.equal(high.target, 150, 'never under the member\'s choice');
});

test('it plays a hair fast or slow to keep its buffer, never more than 0.5%', () => {
    // A source whose clock runs 0.3% fast against this output's: once
    // settled, the player plays that much faster, near its buffer.
    const fast = new Player({ buffer: 40, rate: RATE });
    const settled = output(fast, { ms: 20000, clock: 1.003 });
    fast.report();
    output(fast, { ms: 5000, clock: 1.003, from: settled.place });
    const r = fast.report();
    assert.ok(r.steer > 2000 && r.steer <= MOST_STEER * 1e6, `it plays faster, by ${r.steer} millionths`);
    assert.ok(r.depth > 40 && r.depth < 70, `and keeps near its buffer: ${r.depth} ms`);
    // A source 1% fast is more than it steers for: it skips the pile.
    const faster = new Player({ buffer: 40, rate: RATE });
    output(faster, { ms: 60000, clock: 1.01 });
    const f = faster.report();
    assert.ok(f.skips > 0 && f.steer <= MOST_STEER * 1e6, `${f.skips} skips, steering ${f.steer}`);
    const slow = new Player({ buffer: 40, rate: RATE });
    const before = output(slow, { ms: 20000, clock: 0.998 });
    slow.report();
    output(slow, { ms: 5000, clock: 0.998, from: before.place });
    const s = slow.report();
    assert.ok(s.steer < -1500, `and slower for a slow source, by ${s.steer} millionths`);
    assert.equal(s.dry + r.dry, 0, 'without running dry');
});

test('a packet lost on the way is counted, and faded across: out before the gap, in after it', () => {
    const p = new Player({ buffer: 40, rate: RATE });
    const lost = 20 * FRAMES;
    const { played } = output(p, { ms: 400, lose: (place) => place === lost });
    const r = p.report();
    assert.equal(r.lost, 1);
    assert.equal(r.dry, 0, 'the gap is silence, not a buffer run dry');
    // The gap plays where its place was: silent at its middle, and the
    // level falls to it and rises after it without a jump.
    let jump = 0;
    for (let i = 1; i < played.length; i++) jump = Math.max(jump, Math.abs(played[i] - played[i - 1]));
    assert.ok(jump < 0.5 / FADE * 2, `the steepest step is ${jump}, a fade's`);
    assert.ok(played.some((x) => x === 0) && played.at(-1) > 0.4, 'silent across the gap, and playing after');
});

test('a buffer that runs dry is counted, fades out what it had, and starts again once it holds its buffer', () => {
    const p = new Player({ buffer: 40, rate: RATE });
    const first = output(p, { ms: 300 });
    const { played } = output(p, { ms: 100, feed: false });
    let r = p.report();
    assert.equal(r.dry, 1);
    assert.ok(!r.playing);
    let jump = 0;
    for (let i = 1; i < played.length; i++) jump = Math.max(jump, Math.abs(played[i] - played[i - 1]));
    assert.ok(jump < 0.05, `it fades out, its steepest step ${jump}`);
    output(p, { ms: 300, from: first.place });
    r = p.report();
    assert.ok(r.playing && r.dry === 1, 'and plays again');
});

test('a packet older than the last is dropped, and a long gap or jump back starts the stream again', () => {
    const p = new Player({ buffer: 40, rate: RATE });
    for (let i = 0; i < 10; i++) p.packet(packet(i * FRAMES));
    p.packet(packet(3 * FRAMES));
    assert.equal(p.counts.stale, 1);
    p.packet(packet(RATE * 10));
    assert.equal(p.counts.lost, 0, 'ten seconds on is no loss to fill');
    assert.equal(p.written - p.read, FRAMES, 'it starts again from the packet');
    // A link made again starts its places over: it plays from there.
    p.packet(packet(0));
    p.packet(packet(FRAMES));
    assert.equal(p.counts.stale, 1, 'not taken for packets late');
    assert.equal(p.written - p.read, 2 * FRAMES, 'it starts again from the first');
});

test('a burst before the start leaves the buffer at its target, not past it, the older frames dropped', () => {
    const p = new Player({ buffer: 40, rate: RATE });
    // 100 ms at once, as a socket's first messages can come.
    for (let i = 0; i < 20; i++) p.packet(packet(i * FRAMES));
    const l = new Float32Array(128);
    const r = new Float32Array(128);
    p.render(l, r, 0);
    assert.ok(p.playing);
    assert.equal(p.written - p.read, 40 * 48 - 128, 'it played its first block from 40 ms before the newest');
    output(p, { ms: 2000, from: 20 * FRAMES });
    const report = p.report();
    assert.ok(report.depth < 48, `and stays near it: ${report.depth} ms`);
    assert.equal(report.skips, 0, 'which is no skip');
});

test('a buffer that ran dry starts again at its target, whatever came at once', () => {
    const p = new Player({ buffer: 40, rate: RATE });
    const first = output(p, { ms: 300 });
    output(p, { ms: 100, feed: false });
    assert.ok(!p.playing);
    for (let i = 0; i < 20; i++) p.packet(packet(first.place + i * FRAMES));
    const l = new Float32Array(128);
    p.render(l, new Float32Array(128), 400);
    assert.ok(p.playing);
    assert.equal(p.written - p.read, 40 * 48 - 128);
    assert.ok(l[0] > 0 && l[0] < 0.1, 'fading in');
});

test("a port after the worklet's first carries a stream of its own: what's buffered of the last goes", () => {
    globalThis.sampleRate = RATE;
    globalThis.currentTime = 0;
    const Processor = globalThis.registered.relay;
    const proc = new Processor({ processorOptions: { buffer: 40 } });
    const a = {};
    proc.port.onmessage({ data: { port: a } });
    for (let i = 0; i < 12; i++) a.onmessage({ data: packet(i * FRAMES) });
    assert.equal(proc.player.written - proc.player.read, 12 * FRAMES);
    const b = {};
    proc.port.onmessage({ data: { port: b } });
    assert.equal(a.onmessage, null, 'the last port is let go');
    assert.equal(proc.player.written - proc.player.read, 0);
    assert.ok(!proc.player.playing);
    // Its places start over, which the last stream's would take for late.
    b.onmessage({ data: packet(0) });
    assert.equal(proc.player.written - proc.player.read, FRAMES);
    assert.equal(proc.player.counts.stale, 0);
});

// socketFake is a socket for the worker's handler, which a test opens,
// closes and has the service speak on.
function socketFake() {
    const made = [];
    const open = (url) => {
        const s = { url, readyState: 0, sent: [], closed: false, send: (t) => s.sent.push(t), close: () => (s.closed = true) };
        made.push(s);
        return s;
    };
    return { made, open };
}

test("the worker sends the page's words once its socket opens, in order, and passes on the service's", () => {
    const { made, open } = socketFake();
    const posted = [];
    const handle = handler(open, (m) => posted.push(m));
    const port = { got: [], postMessage: (pkt) => port.got.push(pkt) };
    handle({ send: 'first' });
    handle({ port });
    handle({ url: 'ws://localhost:8484/api/share/sound' });
    handle({ send: 'second' });
    const s = made[0];
    assert.equal(s.url, 'ws://localhost:8484/api/share/sound');
    assert.deepEqual(s.sent, [], 'nothing goes before the socket opens');
    s.readyState = 1;
    s.onopen();
    assert.deepEqual(s.sent, ['first', 'second']);
    handle({ send: 'third' });
    assert.deepEqual(s.sent, ['first', 'second', 'third']);
    // The service's words, but for its end, reach the page as they came;
    // what isn't JSON doesn't.
    s.onmessage({ data: '{"t":"apps","apps":["Game"]}' });
    s.onmessage({ data: 'nonsense' });
    s.onmessage({ data: '{"t":"ended","why":"page"}' });
    assert.deepEqual(posted, [{ t: 'text', text: '{"t":"apps","apps":["Game"]}' }, { t: 'ended', why: 'page' }]);
    // Its sound goes to the player, a packet at a time.
    const msg = new Uint8Array([2, 0, 0, 0, 9, 8]);
    s.onmessage({ data: msg.buffer });
    assert.deepEqual(port.got.map((p) => [...new Uint8Array(p)]), [[9, 8]]);
    s.onclose();
    assert.deepEqual(posted.at(-1), { t: 'closed' });
});

test("the page's stop closes the worker's socket, which then says nothing", () => {
    const { made, open } = socketFake();
    const posted = [];
    const handle = handler(open, (m) => posted.push(m));
    handle({ url: 'ws://localhost:8484/api/relay/listen?device=1&batch=4' });
    handle({ stop: true });
    assert.ok(made[0].closed);
    assert.equal(made[0].onclose, null);
    assert.deepEqual(posted, []);
});

test('the worker cuts a message into its packets, each under its length', () => {
    const a = new Uint8Array([1, 2, 3]);
    const b = new Uint8Array([4, 5, 6, 7, 8]);
    const msg = new Uint8Array(4 + a.length + 4 + b.length);
    const view = new DataView(msg.buffer);
    view.setUint32(0, a.length, true);
    msg.set(a, 4);
    view.setUint32(4 + a.length, b.length, true);
    msg.set(b, 8 + a.length);
    const packets = split(msg.buffer);
    assert.deepEqual(packets.map((p) => [...new Uint8Array(p)]), [[1, 2, 3], [4, 5, 6, 7, 8]]);
    assert.deepEqual(split(msg.buffer.slice(0, 9)).length, 1, 'one cut short is left out');
});

test("the member's buffer, Low unless chosen, or High on a phone", () => {
    const store = new Map();
    globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
    try {
        assert.equal(bufferChoice(false), BUFFER_LOW);
        assert.equal(bufferChoice(true), BUFFER_HIGH);
        setBufferChoice(BUFFER_LOW);
        assert.equal(bufferChoice(true), BUFFER_LOW, 'chosen, it stays');
    } finally {
        delete globalThis.localStorage;
    }
});

test('why a listening ended, in a line', () => {
    assert.equal(endedText('taken', 'Desk'), 'Another of your devices took over listening to Desk.');
    assert.equal(endedText('stopped', 'Desk'), 'Desk stopped sharing.');
    assert.equal(endedText('apart', 'Desk'), "Desk isn't on this network.");
    assert.equal(endedText('local', 'Desk'), 'Android keeps Dens off your network.');
    assert.equal(endedText('nonsense', 'Desk'), 'Lost touch with Dens on this device.');
});

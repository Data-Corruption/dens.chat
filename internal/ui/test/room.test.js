// The room's rules, without a browser: where the room stands, who may
// change it, the member's tolerance, the frame's messages read and bounded,
// and the player following the room, played through on the reports the
// player spike recorded (testdata/player, each file saying what it holds
// and where it came from). Every message there came from the frame's
// window, at YouTube's origin, as a JSON string; data is it parsed.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    MAX_MESSAGE, SETTLE, TOLERANCES, YOUTUBE, following, mayChange, readMessage, roomPosition, setTolerance, step, tolerance,
} from '../src/voice/room.js';
import actsCommandsChromium from './testdata/player/acts-commands-chromium.json';
import actsCommandsFirefox from './testdata/player/acts-commands-firefox.json';
import actsInFrameFirefox from './testdata/player/acts-in-frame-firefox.json';
import actsMemberChromium from './testdata/player/acts-member-chromium.json';
import bufferingChromium from './testdata/player/buffering-chromium.json';
import commandsChromium from './testdata/player/commands-chromium.json';
import controlsChromium from './testdata/player/controls-chromium.json';
import endedChromium from './testdata/player/ended-chromium.json';
import lateHandshakeWebview from './testdata/player/late-handshake-webview.json';
import liveChromium from './testdata/player/live-chromium.json';
import refusedChromium from './testdata/player/refused-subscribed-chromium.json';
import seeksFirefox from './testdata/player/seeks-shipped-10-firefox.json';
import stopAt42sChromium from './testdata/player/stop-at-42s-chromium.json';
import windowNoClickChromium from './testdata/player/start-window-no-click-playVideo-chromium.json';

const kept = new Map();
globalThis.localStorage = { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, String(v)), removeItem: (k) => kept.delete(k) };

const room = (more = {}) => ({ channel_id: '2', counter: 4, playing: false, position_ms: 1000, queue: [{ id: '9', video: 'dQw4w9WgXcQ', by: '1' }], viewers: [], at: 500, ...more });
const den = (more = {}, member = {}) => ({ me: '1', role: 'member', calls: [{ channel_id: '2', members: [{ id: '1', ...member }, { id: '3' }] }], ...more });

test("the room's position counts on from its arrival only while it plays", () => {
    assert.equal(roomPosition(room(), 9000), 1000);
    assert.equal(roomPosition(room({ playing: true }), 2500), 3000);
    // A clock read before the room came never counts it back.
    assert.equal(roomPosition(room({ playing: true }), 100), 1000);
    assert.equal(roomPosition(null, 100), 0);
});

test("everyone in the call changes the room, or staff alone while staff have it, and never a member staff muted", () => {
    assert.equal(mayChange(room(), den()), true);
    assert.equal(mayChange(room({ staff_controls: true }), den()), false);
    assert.equal(mayChange(room({ staff_controls: true }), den({ role: 'moderator' })), true);
    assert.equal(mayChange(room({ staff_controls: true }), den({ role: 'owner' })), true);
    assert.equal(mayChange(room(), den({}, { staff_muted: true })), false);
    assert.equal(mayChange(room({ staff_controls: true }), den({ role: 'owner' }, { staff_muted: true })), false);
    // Only a member of this channel's call.
    assert.equal(mayChange(room({ channel_id: '5' }), den()), false);
    assert.equal(mayChange(room(), den({ me: '7' })), false);
    assert.equal(mayChange(room(), null), false);
    assert.equal(mayChange(null, den()), false);
});

test("the tolerance is 2, 3 or 10 seconds, kept in the browser, and a v1.20.0 browser's keys read 3", () => {
    kept.clear();
    // A v1.20.0 browser's keys hold none for it.
    kept.set('DENS_MUTED', '1');
    kept.set('DENS_YOUTUBE', '1');
    assert.equal(tolerance(), 3);
    assert.deepEqual(TOLERANCES, [2, 3, 10]);
    for (const s of TOLERANCES) {
        assert.equal(setTolerance(s), true);
        assert.equal(kept.get('DENS_WATCH_TOLERANCE'), String(s));
        assert.equal(tolerance(), s);
    }
    for (const s of [1, 0, -2, 2.5, '2', null, 30]) assert.equal(setTolerance(s), false, String(s));
    assert.equal(tolerance(), 10);
    for (const bad of ['1', ' 2', '2.0', '02', 'ten', '']) {
        kept.set('DENS_WATCH_TOLERANCE', bad);
        assert.equal(tolerance(), 3, JSON.stringify(bad));
    }
    const broken = globalThis.localStorage;
    globalThis.localStorage = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); } };
    try {
        assert.equal(tolerance(), 3);
        assert.equal(setTolerance(2), false);
    } finally {
        globalThis.localStorage = broken;
    }
});

const FIXTURES = [
    actsCommandsChromium, actsCommandsFirefox, actsInFrameFirefox, actsMemberChromium, bufferingChromium, commandsChromium, endedChromium,
    lateHandshakeWebview, liveChromium, refusedChromium, seeksFirefox, stopAt42sChromium, windowNoClickChromium, controlsChromium,
];

// playing is a room playing video from its start at the clock's 0.
const playing = (video, more = {}) => room({ counter: 4, playing: true, position_ms: 0, at: 0, queue: [{ id: '9', video, by: '1' }], viewers: ['1'], ...more });

// event is a message as the frame's player sends it, from source.
const event = (data, source, more = {}) => ({ origin: YOUTUBE, source, data: JSON.stringify(data), ...more });

const COMMANDS = new Set(['pauseVideo', 'playVideo', 'seekTo']);
const sends = (log) => log.flatMap((l) => l.fx.filter((e) => e.send).map((e) => e.send));
const posts = (log) => log.flatMap((l) => l.fx.filter((e) => e.post).map((e) => ({ ms: l.ms, ...e.post })));

// replay plays a fixture through the rules from room: the page's commands
// as it sent them and its player's messages as the page heard them, each
// at its ms, with a fresh frame at each mark that says one, and a tick
// every second until ticks. Each window a frame of the rules' has is its
// own, and the fixture's messages come from the frame its mark made, so a
// frame the rules make again hears no more of them. With own, it notes
// each report the rules take for the member's own, at its ms, and has them
// follow the room again, to tell the next.
function replay(fx, { from = playing(fx.video), tol = Infinity, ticks = 0, own = null, until = Infinity } = {}) {
    const items = [];
    for (const x of fx.sent) if (COMMANDS.has(x.data.func)) items.push({ ms: x.ms, order: 1, ev: { t: 'sent', func: x.data.func, args: x.data.args } });
    for (const m of fx.marks) if (m.label.startsWith('fresh frame')) items.push({ ms: m.ms, order: 0, fresh: true });
    for (const m of fx.messages) items.push({ ms: m.ms, order: 2, data: m.data });
    for (let t = 1000; t <= ticks; t += 1000) items.push({ ms: t, order: 3, ev: { t: 'tick' } });
    items.sort((a, b) => a.ms - b.ms || a.order - b.order);
    const windows = new Map();
    const windowOf = (s) => {
        if (!windows.has(s.frame?.key)) windows.set(s.frame?.key, {});
        return windows.get(s.frame?.key);
    };
    let [s] = step(following(), { t: 'room', room: from }, 0, tol);
    let source = windowOf(s);
    let fresh = 0;
    const log = [];
    for (const it of items) {
        if (it.ms > until) break;
        let ev = it.ev;
        if (it.fresh) {
            if (fresh++ === 0) continue;
            ev = { t: 'retry' };
        } else if (it.data) {
            const report = readMessage(event(it.data, source), windowOf(s), s.video);
            if (!report) {
                log.push({ ms: it.ms, unread: it.data, fx: [], s });
                continue;
            }
            ev = { t: 'heard', report };
        }
        const [next, effects] = step(s, ev, it.ms, tol);
        s = next;
        if (it.fresh) source = windowOf(s);
        log.push({ ms: it.ms, ev, fx: effects, s });
        if (own && s.own) {
            own.push(it.ms);
            s = { ...s, own: false };
        }
    }
    return { s, log };
}

// near says whether the member's own was told within ms after a mark.
const near = (told, at, ms) => told.some((t) => t >= at && t - at <= ms);
const markOf = (fx, label) => fx.marks.find((m) => m.label === label).ms;

test("the frame's messages are read only from its window, at YouTube's origin, as JSON strings of their shape and bounds", () => {
    const frame = {};
    const id = 'dQw4w9WgXcQ';
    const info = (more) => ({ event: 'infoDelivery', info: { playerState: 1, currentTime: 12.5, duration: 213.061, videoData: { video_id: id, isLive: false }, ...more }, channel: 'widget', id: 1 });
    assert.deepEqual(readMessage(event(info(), frame), frame, id), { time: 12.5, length: 213.061, state: 1, matched: true, live: false });
    // The player's whole first report, as it came, with everything the
    // page doesn't read in it.
    for (const m of refusedChromium.messages) assert.notEqual(readMessage(event(m.data, frame), frame, refusedChromium.video), null, m.data.event);
    assert.deepEqual(readMessage(event(refusedChromium.messages[0].data, frame), frame, refusedChromium.video),
        { first: true, time: 0, length: 0, state: -1, matched: true, live: false, errored: true });
    assert.deepEqual(readMessage(event({ event: 'onError', info: 150 }, frame), frame, id), { error: 150 });
    assert.deepEqual(readMessage(event({ event: 'onStateChange', info: 3 }, frame), frame, id), { state: 3 });
    assert.deepEqual(readMessage(event({ event: 'onAutoplayBlocked', info: null }, frame), frame, id), { blocked: true });
    assert.deepEqual(readMessage(event({ event: 'onReady', info: null }, frame), frame, id), {});
    // Another video is named, never kept; no ID names none.
    assert.deepEqual(readMessage(event(info({ videoData: { video_id: 'jNQXAC9IVRw' } }), frame), frame, id), { time: 12.5, length: 213.061, state: 1, other: true });
    assert.deepEqual(readMessage(event(info({ videoData: { video_id: '' } }), frame), frame, id), { time: 12.5, length: 213.061, state: 1 });
    // Nothing else is read, whatever it says.
    assert.deepEqual(readMessage(event(info({ title: '<img src=x onerror=alert(1)>', videoData: { video_id: id, title: 'x', author: 'y' } }), frame), frame, id),
        { time: 12.5, length: 213.061, state: 1, matched: true });

    // By origin.
    for (const origin of ['https://www.youtube.com', 'http://www.youtube-nocookie.com', 'https://youtube-nocookie.com', 'https://www.youtube-nocookie.com.example.org', 'null', '', undefined]) {
        assert.equal(readMessage(event(info(), frame, { origin }), frame, id), null, String(origin));
    }
    // By source: another window, the page's own, none, and no frame yet.
    assert.equal(readMessage(event(info(), {}), frame, id), null);
    assert.equal(readMessage(event(info(), globalThis), frame, id), null);
    assert.equal(readMessage(event(info(), null), frame, id), null);
    assert.equal(readMessage(event(info(), null), null, id), null);
    assert.equal(readMessage(event(info(), undefined), undefined, id), null);
    // By shape: not a string, not JSON, not an object, no event, an info
    // that isn't one, and fields of the wrong kind.
    for (const data of [info(), [1], 42, null, new ArrayBuffer(8)]) assert.equal(readMessage({ origin: YOUTUBE, source: frame, data }, frame, id), null);
    for (const data of ['{', 'null', '[]', '"infoDelivery"', '{"info":{}}', '{"event":3}']) assert.equal(readMessage({ origin: YOUTUBE, source: frame, data }, frame, id), null, data);
    for (const bad of [
        { event: 'infoDelivery', info: null }, { event: 'infoDelivery', info: [1] }, { event: 'initialDelivery', info: 'x' },
        info({ playerState: 4 }), info({ playerState: '1' }), info({ playerState: 1.5 }), info({ playerState: null }),
        info({ videoData: null }), info({ videoData: [] }), info({ videoData: { video_id: 7 } }), info({ videoData: { isLive: 'true' } }),
        { event: 'onStateChange', info: 9 }, { event: 'onStateChange', info: '2' }, { event: 'onError', info: '150' }, { event: 'onError', info: 1.5 },
    ]) {
        assert.equal(readMessage(event(bad, frame), frame, id), null, JSON.stringify(bad));
    }
    // Numbers out of bounds.
    for (const t of [-1, 1e10 + 1, Infinity, NaN, '12', null, 1e400]) {
        assert.equal(readMessage(event(info({ currentTime: t }), frame), frame, id), null, `currentTime ${t}`);
        assert.equal(readMessage(event(info({ duration: t }), frame), frame, id), null, `duration ${t}`);
    }
    assert.equal(readMessage(event(info({ currentTime: 1e10 }), frame), frame, id).time, 1e10);
    // By size: the largest the player sent comes in, and past the bound
    // nothing is parsed.
    const padded = (n) => JSON.stringify(info({ pad: 'x'.repeat(n) }));
    const fits = padded(0).length;
    assert.notEqual(readMessage({ origin: YOUTUBE, source: frame, data: padded(MAX_MESSAGE - fits) }, frame, id), null);
    assert.equal(readMessage({ origin: YOUTUBE, source: frame, data: padded(MAX_MESSAGE - fits + 1) }, frame, id), null);
    assert.ok(MAX_MESSAGE > 13459 * 2, "twice the player's largest message, its captions' list");
});

test("a delivery's errorCode says whether the video it names has an error: a string that isn't empty says it has, null or an empty one that it hasn't, and none or any other kind says neither, the rest of the delivery read as it is", () => {
    const frame = {};
    const id = 'MeJVWBSsPAY';
    const info = (videoData) => event({ event: 'infoDelivery', info: { playerState: -1, videoData: { video_id: id, ...videoData } }, channel: 'widget', id: 1 }, frame);
    assert.deepEqual(readMessage(info({ errorCode: 'auth' }), frame, id), { state: -1, matched: true, errored: true });
    assert.deepEqual(readMessage(info({ errorCode: 'ump.spsrejectfailure' }), frame, 'dQw4w9WgXcQ'), { state: -1, other: true, errored: true });
    for (const clean of [{ errorCode: null }, { errorCode: '' }]) {
        assert.deepEqual(readMessage(info(clean), frame, id), { state: -1, matched: true, clean: true }, JSON.stringify(clean));
    }
    for (const neither of [{}, ...[150, 0, true, false, {}, { code: 'auth' }, [], ['auth']].map((errorCode) => ({ errorCode }))]) {
        assert.deepEqual(readMessage(info(neither), frame, id), { state: -1, matched: true }, JSON.stringify(neither));
    }
    // A refusal's own deliveries, as they came.
    const named = refusedChromium.messages[0].data;
    assert.equal(named.info.videoData.errorCode, 'auth');
    assert.equal(readMessage(event(named, frame), frame, refusedChromium.video).errored, true);
});

test("the page's own pauses, plays and seeks are told as their echoes, in Chromium and Firefox, Firefox's late play among them", () => {
    for (const fx of [actsCommandsChromium, actsCommandsFirefox, seeksFirefox, commandsChromium]) {
        const told = [];
        const { log } = replay(fx, { own: told, until: fx === commandsChromium ? markOf(fx, 'loadVideoById zoo') : Infinity });
        assert.deepEqual(told, [], `${fx.scenario}-${fx.browser}: nothing the page asked for is its member's`);
        assert.ok(log.filter((l) => l.ev?.t === 'sent').length >= 3, `${fx.scenario}-${fx.browser} sent commands`);
        assert.deepEqual(sends(log), []);
    }
});

test("a member's pause, play and seek in the frame are their own, a seek while paused too, and in Firefox as in Chromium", () => {
    const told = [];
    replay(actsMemberChromium, { own: told });
    const fx = actsMemberChromium;
    for (const m of fx.marks.filter((m) => m.label.startsWith('member'))) {
        assert.ok(near(told, m.ms, 100), `${m.label} at ${m.ms}, told at ${told}`);
    }
    // The page's own seek while paused, and its play after, are its echoes.
    assert.ok(!near(told, markOf(fx, 'command seekTo 100 while paused'), 5000));
    // Nothing else is told, but the frame's clicks that took the keys
    // first, each a pause.
    const pauses = fx.messages.filter((m) => m.data.event === 'onStateChange' && m.data.info === 2).map((m) => m.ms);
    for (const t of told) {
        const after = fx.marks.filter((m) => m.label.startsWith('member') && t >= m.ms && t - m.ms <= 1000);
        assert.ok(after.length || pauses.includes(t), `told at ${t}`);
    }

    // Firefox's, made inside the frame: a pause, a seek while paused, which
    // its player reports, and a play.
    const firefox = [];
    replay(actsInFrameFirefox, { own: firefox });
    const at = (label) => markOf(actsInFrameFirefox, label);
    assert.equal(firefox.length, 3, `told at ${firefox}`);
    assert.ok(near(firefox, at('the video paused inside the frame'), 100));
    assert.ok(near(firefox, at('the video seeked inside the frame'), 150));
    assert.ok(near(firefox, at('the video played inside the frame'), 100));
});

test('buffering is no act, its time slower than the clock, and the end of it neither', () => {
    const told = [];
    const { log } = replay(bufferingChromium, { own: told, ticks: 30000, tol: 3 });
    assert.deepEqual(told, []);
    const states = log.filter((l) => l.ev?.t === 'heard' && l.ev.report.state !== undefined).map((l) => l.ev.report.state);
    assert.ok(states.includes(3) && states.lastIndexOf(1) > states.indexOf(3), 'it buffered, and played on');
});

test("the end is said at the room's count, once a judge's pace at its counter, and not at the player's", () => {
    // The room started two seconds after the player did, so the player ends
    // first; the room reaches the 19.021 s the frame reported later.
    const startedAt = 594 + 2000;
    const from = playing(endedChromium.video, { position_ms: 12000, at: startedAt });
    const { s, log } = replay(endedChromium, { from, ticks: 12000, tol: 3 });
    const end = endedChromium.messages.find((m) => m.data.info?.playerState === 0);
    const playerEnd = end.ms;
    // The longest length its reports said: its last says 19 s after 19.021.
    const length = Math.max(...endedChromium.messages.map((m) => m.data.info?.duration ?? 0)) * 1000;
    const roomEnd = startedAt + (length - 12000);
    const ended = log.filter((l) => l.fx.some((e) => e.send?.t === 'watch.ended'));
    assert.ok(playerEnd < roomEnd);
    assert.deepEqual(ended.map((l) => l.ms), [Math.ceil(roomEnd / 1000) * 1000]);
    assert.deepEqual(sends(ended), [{ t: 'watch.ended', body: { counter: 4 } }]);
    assert.equal(s.length, length);

    // It's said again while it holds at that counter, a judge's pace on,
    // since a frame can be lost; the next video ends nothing.
    let [after, fx] = step(s, { t: 'tick' }, ended[0].ms + 4999, 3);
    assert.deepEqual(fx, []);
    [after, fx] = step(after, { t: 'tick' }, ended[0].ms + 5000, 3);
    assert.deepEqual(fx, [{ send: { t: 'watch.ended', body: { counter: 4 } } }]);
    [after, fx] = step(after, { t: 'room', room: playing('dQw4w9WgXcQ', { counter: 5, at: 20000 }) }, 20000, 3);
    [after, fx] = step(after, { t: 'tick' }, 30000, 3);
    assert.deepEqual(fx, []);
    // A paused room ends nothing, nor a length of 0.
    [after] = step(s, { t: 'room', room: { ...from, counter: 6, playing: false, position_ms: 19500 } }, 30000, 3);
    assert.deepEqual(step(after, { t: 'tick' }, 40000, 3)[1].filter((e) => e.send), []);
    [after] = step(following(), { t: 'room', room: playing('dQw4w9WgXcQ', { position_ms: 50000 }) }, 0, 3);
    assert.deepEqual(step(after, { t: 'tick' }, 60000, 3)[1], []);
});

test("a shorter length a frame reports later doesn't bring the end earlier, and a frame made again keeps its own longest", () => {
    const id = 'dQw4w9WgXcQ';
    const ends = (fx) => fx.filter((e) => e.send?.t === 'watch.ended');
    let fx;
    let [s] = step(following(), { t: 'room', room: playing(id, { position_ms: 100000 }) }, 0, 3);
    [s] = step(s, { t: 'heard', report: { first: true, matched: true, state: 1, time: 100, length: 213 } }, 0, 3);
    [s] = step(s, { t: 'heard', report: { matched: true, length: 15 } }, 500, 3);
    [s, fx] = step(s, { t: 'tick' }, 1000, 3);
    assert.deepEqual(ends(fx), [], 'the room stands at 101 s');
    assert.equal(s.length, 213000);
    [s, fx] = step(s, { t: 'tick' }, 113000, 3);
    assert.deepEqual(ends(fx), [{ send: { t: 'watch.ended', body: { counter: 4 } } }], 'said once the room passes the longest');

    // Try again makes the frame again, which says its own.
    [s] = step(s, { t: 'retry' }, 114000, 3);
    [s] = step(s, { t: 'heard', report: { first: true, matched: true, state: 1, time: 214, length: 214 } }, 114000, 3);
    [s] = step(s, { t: 'heard', report: { matched: true, length: 213.061 } }, 114100, 3);
    assert.equal(s.length, 214000);
    [s] = step(s, { t: 'retry' }, 115000, 3);
    [s] = step(s, { t: 'heard', report: { first: true, matched: true, state: 1, time: 213, length: 213.061 } }, 115000, 3);
    assert.equal(s.length, 213061);

    // A live video's length is its edge, where its latest report says.
    [s] = step(following(), { t: 'room', room: playing(id) }, 0, 3);
    [s] = step(s, { t: 'heard', report: { first: true, matched: true, live: true, state: 1, time: 9892083, length: 9892083.771 } }, 0, 3);
    [s] = step(s, { t: 'heard', report: { matched: true, length: 9888488.664 } }, 500, 3);
    assert.equal(s.length, 9888488664);
});

test("YouTube's refusal is said once at the counter, again at the judge's pace and at a new counter; error 5 is the member's own", () => {
    const { s, log } = replay(refusedChromium, { ticks: 4000, tol: 3 });
    const refusal = refusedChromium.messages.find((m) => m.data.event === 'onError').ms;
    assert.deepEqual(log.filter((l) => l.fx.some((e) => e.send)).map((l) => [l.ms, sends([l])]), [[refusal, [{ t: 'watch.unplayable', body: { counter: 4 } }]]]);
    assert.equal(s.refused, true);
    let out;
    let [after, fx] = step(s, { t: 'tick' }, refusal + 5000, 3);
    assert.deepEqual(fx, [{ send: { t: 'watch.unplayable', body: { counter: 4 } } }]);
    [after, fx] = step(after, { t: 'room', room: playing(refusedChromium.video, { counter: 7, playing: false }) }, refusal + 6000, 3);
    [after, fx] = step(after, { t: 'tick' }, refusal + 6001, 3);
    assert.deepEqual(fx, [{ send: { t: 'watch.unplayable', body: { counter: 7 } } }]);
    // Try again makes the frame again, which hasn't refused it yet.
    [after, fx] = step(after, { t: 'retry' }, refusal + 7000, 3);
    assert.equal(after.refused, false);
    assert.equal(after.frame.key, s.frame.key + 1);
    assert.deepEqual(step(after, { t: 'tick' }, refusal + 20000, 3)[1], []);
    // Each of YouTube's refusals; any other error is the player's own.
    const answered = () => {
        const [r] = step(following(), { t: 'room', room: playing(refusedChromium.video) }, 0, 3);
        return step(r, { t: 'heard', report: { first: true, state: -1, time: 0, length: 0, matched: true } }, 1, 3)[0];
    };
    for (const error of [100, 101, 150]) {
        assert.deepEqual(step(answered(), { t: 'heard', report: { error } }, 2, 3)[1], [{ send: { t: 'watch.unplayable', body: { counter: 4 } } }], String(error));
    }
    for (const error of [2, 5, 15, 152]) {
        [after, out] = step(answered(), { t: 'heard', report: { error } }, 2, 3);
        assert.deepEqual(out, [], String(error));
        assert.equal(after.failed, true);
    }
    // A refusal is said only of the room's video, which the frame named.
    [after] = step(following(), { t: 'room', room: playing(refusedChromium.video) }, 0, 3);
    assert.deepEqual(step(after, { t: 'heard', report: { error: 150 } }, 1, 3)[1], []);

    const stopped = replay(stopAt42sChromium, { ticks: 60000, tol: 3 });
    assert.deepEqual(sends(stopped.log), []);
    assert.equal(stopped.s.failed, true);
    assert.equal(stopped.s.refused, false);
    assert.equal(stopped.s.own, false);
});

test("a live video is told by its frame, its position ignored, and its member's page sends no pause or seek", () => {
    const fx = liveChromium;
    const from = playing(fx.video, { position_ms: 30000 });
    const { s, log } = replay(fx, { from, ticks: 22000, tol: 2 });
    assert.equal(s.live, true);
    const live = fx.messages.find((m) => m.data.info?.videoData?.isLive).ms;
    assert.ok(!log.some((l) => l.ms < live && l.s.live), 'live once its frame said so, not before');
    // The page sought it to its edge once, the length it reported, and
    // never to the room's position; the judge left it alone.
    const length = Math.round(fx.messages.find((m) => m.data.info?.duration > 0).data.info.duration * 1000) / 1000;
    assert.deepEqual(posts(log).filter((p) => p.func === 'seekTo').map((p) => p.args), [[length, true]]);
    assert.deepEqual(sends(log), []);

    // The bar: no seek, a pause its member's alone, a second press back to
    // the edge; a play where the room is paused is the room's.
    assert.deepEqual(step(s, { t: 'seek', ms: 1000 }, 30000, 2)[1], []);
    let [after, out] = step(s, { t: 'play' }, 30000, 2);
    assert.deepEqual(out, [{ post: { func: 'pauseVideo', args: [] } }]);
    assert.equal(after.own, true);
    [after] = step(after, { t: 'heard', report: { state: 2 } }, 30010, 2);
    [after, out] = step(after, { t: 'play' }, 31000, 2);
    assert.deepEqual(out.map((e) => e.post.func), ['seekTo', 'playVideo']);
    assert.equal(after.own, false);
    [after] = step(after, { t: 'room', room: { ...from, counter: 5, playing: false } }, 32000, 2);
    assert.deepEqual(step(after, { t: 'play' }, 33000, 2)[1], [{ send: { t: 'watch.play', body: { counter: 5, playing: true } } }]);
    // It stays live, as its frame says otherwise, until another video.
    assert.equal(step(after, { t: 'heard', report: { live: false } }, 34000, 2)[0].live, true);
    // Its end is its frame's.
    [after] = step(s, { t: 'heard', report: { state: 0 } }, 40000, 2);
    assert.deepEqual(step(after, { t: 'tick' }, 40001, 2)[1], [{ send: { t: 'watch.ended', body: { counter: 4 } } }]);
});

test('a frame turned to another video is made again, and nothing it says counts; one that never played the room\'s has failed', () => {
    const fx = commandsChromium;
    const switched = markOf(fx, 'loadVideoById zoo');
    const { s, log } = replay(fx, { ticks: 50000, tol: 3 });
    const remade = log.find((l) => l.ms > switched && l.s.frame.key !== log[0].s.frame.key);
    assert.ok(remade && remade.ms - switched < 100, 'made again at its first report of the other video');
    assert.equal(remade.s.frame.id, fx.video);
    // The old frame's reports, the other video's end among them, are
    // unread by the new frame's window.
    const after = log.filter((l) => l.ms > remade.ms && (l.unread || l.ev?.t === 'heard'));
    assert.ok(after.length > 10 && after.every((l) => l.unread), 'heard after');
    assert.equal(s.answered, false);
    assert.deepEqual(sends(log), []);

    // A frame whose first word names another video is lost until Try again.
    let [x] = step(following(), { t: 'room', room: playing('dQw4w9WgXcQ') }, 0, 3);
    [x] = step(x, { t: 'heard', report: { first: true, time: 0, state: -1, other: true } }, 10, 3);
    assert.equal(x.failed, true);
    assert.equal(x.frame.key, 1);
    [x] = step(x, { t: 'heard', report: { state: 1, time: 1, matched: true } }, 20, 3);
    assert.deepEqual([x.state, x.time, x.matched], [null, null, false], 'nothing it says counts');
    [x] = step(x, { t: 'retry' }, 30, 3);
    assert.equal(x.failed, false);
    assert.equal(x.frame.key, 2);
});

test("a late handshake's backlog is dropped, and the player stands where its answer said", () => {
    const fx = lateHandshakeWebview;
    const told = [];
    const { s, log } = replay(fx, { own: told });
    const answer = fx.messages[0].data.info;
    // What it kept would have stopped and restarted the player, from 1 s.
    const kept = fx.messages.slice(2).map((m) => m.data.info);
    assert.ok(kept.some((i) => i.playerState === -1) && kept.some((i) => i.currentTime < 2) && kept.length > 250);
    for (const l of log.slice(2)) assert.deepEqual([l.s.state, l.s.time, l.fx], [1, answer.currentTime, []], String(l.ms));
    assert.equal(s.time, answer.currentTime);
    assert.deepEqual(told, []);

    // The page's own seek back, as the frame answers, isn't the backlog:
    // the room was sought back to 20 s while its frame loaded at 100 s.
    let [x] = step(following(), { t: 'room', room: playing('dQw4w9WgXcQ', { position_ms: 100000 }) }, 0, 3);
    [x] = step(x, { t: 'room', room: playing('dQw4w9WgXcQ', { counter: 5, position_ms: 20000, at: 400 }) }, 400, 3);
    let out;
    [x, out] = step(x, { t: 'heard', report: { first: true, matched: true, state: 3, time: 100, length: 213 } }, 500, 3);
    assert.deepEqual(out.map((e) => [e.post.func, ...e.post.args]), [['seekTo', 20.1, true]]);
    [x] = step(x, { t: 'heard', report: { state: 3, time: 20.1 } }, 510, 3);
    [x] = step(x, { t: 'heard', report: { state: 1, time: 20.2 } }, 800, 3);
    assert.deepEqual([x.state, x.time, x.started, x.own], [1, 20.2, true, false]);
});

// Player is a player as the rules drive it, for the judge's tests: it
// plays at the clock's rate from where it was put, stalls where a test
// says, lands 0.3 s after a seek, and reports every 250 ms, as YouTube's
// does while it plays.
class Player {
    constructor(room, tol) {
        this.tol = tol;
        this.s = step(following(), { t: 'room', room }, 0, tol)[0];
        this.p = 0;
        this.t = 0;
        this.seeks = [];
        this.sent = [];
        this.posted = [];
    }

    at(now) {
        return this.p + Math.max(0, now - this.t) / 1000;
    }

    stall(now, ms) {
        this.p = this.at(now);
        this.t = now + ms;
    }

    step(ev, now) {
        const [s, fx] = step(this.s, ev, now, this.tol);
        this.s = s;
        for (const e of fx) {
            if (e.send) this.sent.push({ now, ...e.send });
            if (!e.post) continue;
            this.posted.push({ now, ...e.post });
            if (e.post.func === 'seekTo') {
                this.seeks.push(now);
                this.p = e.post.args[0];
                this.t = now + 300;
            }
        }
        return fx;
    }

    // run reports and ticks from one time to another, stalling where
    // stalls say, each [at, ms].
    run(from, to, stalls = []) {
        for (let now = from; now <= to; now += 250) {
            for (const [at, ms] of stalls) if (at === now) this.stall(now, ms);
            this.step({ t: 'heard', report: { ...(now === 0 ? { first: true, matched: true, length: 600 } : {}), state: 1, time: this.at(now) } }, now);
            if (now % 1000 === 0) this.step({ t: 'tick' }, now);
        }
    }
}

test("the judge puts back a player further from the room than the tolerance, at most every 5 s and never within 5 s of a seek, twice, then leaves it behind until Catch up", () => {
    // Three stalls of 4.5 s, as the WebView's: the judge, at 0 s and every
    // 5 s on, puts back the first two, and the third, a correction past two,
    // leaves the player behind.
    const stalls = [[1000, 4500], [6000, 4500], [11000, 4500]];
    const p = new Player(playing('dQw4w9WgXcQ'), 3);
    p.run(0, 15000, stalls);
    assert.deepEqual(p.seeks, [5000, 10000]);
    assert.equal(p.s.corrections, 2);
    assert.equal(p.s.behind, true);
    p.run(15250, 24000);
    assert.deepEqual(p.seeks, [5000, 10000]);
    assert.ok(p.at(24000) < 20, 'left behind');
    assert.deepEqual(p.sent, [], "a correction is the page's alone");

    // Catch up seeks to the room and counts anew; the judge waits 5 s
    // after that seek, however far the player strays meanwhile.
    p.step({ t: 'catchUp' }, 24100);
    assert.deepEqual(p.seeks.slice(2), [24100]);
    assert.deepEqual([p.s.behind, p.s.corrections, p.s.own], [false, 0, false]);
    p.run(24250, 30000, [[24500, 5000]]);
    assert.deepEqual(p.seeks.slice(3), [30000]);

    // The room's next change counts anew too.
    const q = new Player(playing('dQw4w9WgXcQ'), 3);
    q.run(0, 24000, stalls);
    assert.equal(q.s.behind, true);
    q.step({ t: 'room', room: playing('dQw4w9WgXcQ', { counter: 5, position_ms: 24000, at: 24100 }) }, 24100);
    assert.deepEqual([q.s.behind, q.s.corrections], [false, 0]);
    assert.deepEqual(q.posted.slice(-1), [{ now: 24100, func: 'seekTo', args: [24, true] }]);
});

test("within the tolerance nothing is sought, at each of its steps; and a frame's first play is put where the room stands, uncounted", () => {
    for (const tol of TOLERANCES) {
        const p = new Player(playing('dQw4w9WgXcQ'), tol);
        // A stall that leaves the player just inside the tolerance.
        p.run(0, 30000, [[2000, tol * 1000 - 300]]);
        assert.deepEqual(p.seeks, [], String(tol));
        assert.equal(p.s.corrections, 0);
    }

    // The room played 6 s before the frame first played, from its address's
    // start of 0.
    const p = new Player(playing('dQw4w9WgXcQ'), 3);
    p.step({ t: 'heard', report: { first: true, matched: true, state: 3, time: 0, length: 600 } }, 5000);
    p.step({ t: 'heard', report: { state: 1, time: 0 } }, 6000);
    assert.deepEqual(p.posted, [{ now: 6000, func: 'seekTo', args: [6, true] }]);
    assert.equal(p.s.corrections, 0);
    // And the judge waits 5 s after it.
    p.step({ t: 'heard', report: { state: 1, time: 0 } }, 7000);
    p.step({ t: 'tick' }, 10999);
    assert.equal(p.posted.length, 1);
});

test("only the room's change commands the player: play, pause, and a seek past the tolerance; the same counter moves nothing, and a new first video turns the frame to it", () => {
    const tol = 3;
    const id = 'dQw4w9WgXcQ';
    const base = playing(id, { playing: false, position_ms: 30000 });
    let [s] = step(following(), { t: 'room', room: base }, 0, tol);
    // The frame starts where the room stands, playing where it plays.
    assert.deepEqual(s.frame, { key: 1, id, start: 30, play: false, counter: 4 });
    assert.equal(step(following(), { t: 'room', room: playing(id, { position_ms: 30000, at: 1000 }) }, 3500, tol)[0].frame.start, 32);
    [s] = step(s, { t: 'heard', report: { first: true, matched: true, state: 5, time: 0, length: 213 } }, 100, tol);
    const cmds = (fx) => fx.map((e) => e.post && [e.post.func, ...e.post.args]);

    // A play at a new counter plays it, where its address put it.
    let fx;
    [s, fx] = step(s, { t: 'room', room: { ...base, counter: 5, playing: true, at: 1000 } }, 1000, tol);
    assert.deepEqual(cmds(fx), [['playVideo']]);
    [s] = step(s, { t: 'heard', report: { state: 3, time: 30 } }, 1010, tol);
    [s] = step(s, { t: 'heard', report: { state: 1, time: 30 } }, 1300, tol);
    // The same counter: a viewer came; nothing moves, and its at is the base.
    [s, fx] = step(s, { t: 'room', room: { ...base, counter: 5, playing: true, at: 2000, viewers: ['1', '3'] } }, 2000, tol);
    assert.deepEqual(fx, []);
    // A pause pauses it, with no seek within the tolerance.
    [s, fx] = step(s, { t: 'room', room: { ...base, counter: 6, position_ms: 32000, at: 3000 } }, 3000, tol);
    assert.deepEqual(cmds(fx), [['pauseVideo']]);
    [s] = step(s, { t: 'heard', report: { state: 2, time: 31.8 } }, 3005, tol);
    assert.equal(s.own, false, 'its echo');
    // A seek past the tolerance seeks it, still paused.
    [s, fx] = step(s, { t: 'room', room: { ...base, counter: 7, position_ms: 90000, at: 4000 } }, 4000, tol);
    assert.deepEqual(cmds(fx), [['seekTo', 90, true]]);
    // One within it doesn't.
    [s, fx] = step(s, { t: 'room', room: { ...base, counter: 8, position_ms: 92000, at: 5000 } }, 5000, tol);
    assert.deepEqual(fx, []);
    // A play after a pause plays it; one past the tolerance seeks it first.
    [s, fx] = step(s, { t: 'room', room: { ...base, counter: 9, playing: true, position_ms: 120000, at: 6000 } }, 6000, tol);
    assert.deepEqual(cmds(fx), [['seekTo', 120, true], ['playVideo']]);

    // A new first video turns the frame to it, at its start: loaded where
    // the room plays, the frame kept, and what the player said forgotten.
    const next = { ...base, counter: 10, playing: true, position_ms: 0, at: 7000, queue: [{ id: '10', video: 'jNQXAC9IVRw', by: '1' }] };
    [s, fx] = step(s, { t: 'room', room: next }, 7000, tol);
    assert.deepEqual(cmds(fx), [['loadVideoById', { videoId: 'jNQXAC9IVRw', startSeconds: 0 }]]);
    assert.deepEqual(s.frame, { key: 1, id: 'jNQXAC9IVRw', start: 0, play: true, counter: 10 });
    assert.deepEqual([s.answered, s.length, s.state, s.turn], [true, 0, null, { at: 7000 }]);
    // An empty room has no frame.
    [s] = step(s, { t: 'room', room: { ...next, counter: 11, playing: false, queue: [] } }, 8000, tol);
    assert.equal(s.frame, null);
    assert.deepEqual(step(s, { t: 'tick' }, 9000, tol)[1], []);
    assert.deepEqual(step(s, { t: 'play' }, 9000, tol)[1], []);

    // A change while the frame loads waits for its answer.
    [s] = step(following(), { t: 'room', room: base }, 0, tol);
    [s, fx] = step(s, { t: 'room', room: { ...base, counter: 5, playing: true, at: 500 } }, 500, tol);
    assert.deepEqual(fx, []);
    [s, fx] = step(s, { t: 'heard', report: { first: true, matched: true, state: 5, time: 0, length: 213 } }, 900, tol);
    assert.deepEqual(cmds(fx), [['playVideo']]);
    // A seek in a paused room makes a player that hasn't started again
    // where it stands, since a seek would start it.
    [s] = step(following(), { t: 'room', room: base }, 0, tol);
    [s] = step(s, { t: 'heard', report: { first: true, matched: true, state: 5, time: 0, length: 213 } }, 100, tol);
    [s, fx] = step(s, { t: 'room', room: { ...base, counter: 5, position_ms: 100000 } }, 1000, tol);
    assert.deepEqual(fx, []);
    assert.deepEqual(s.frame, { key: 2, id, start: 100, play: false, counter: 5 });
});

test("Dens's bar and the stage's keys send the room's play, pause, seek and next with the counter, and no seek within a second of the room; a seek with no length yet is held within the den's bound", () => {
    const tol = 3;
    const id = 'dQw4w9WgXcQ';
    let [s] = step(following(), { t: 'room', room: playing(id, { position_ms: 60000, at: 0 }) }, 0, tol);
    [s] = step(s, { t: 'heard', report: { first: true, matched: true, state: 1, time: 60, length: 213.061 } }, 0, tol);
    const sent = (ev, now = 1000) => step(s, ev, now, tol)[1].map((e) => e.send);
    assert.deepEqual(sent({ t: 'play' }), [{ t: 'watch.play', body: { counter: 4, playing: false } }]);
    assert.deepEqual(sent({ t: 'next' }), [{ t: 'watch.next', body: { counter: 4 } }]);
    // The room stands at 61 s: a second either way isn't sent, whatever the
    // tolerance; past it is, in whole milliseconds, held within the length
    // the frame reported.
    assert.deepEqual(sent({ t: 'seek', ms: 62000 }), []);
    assert.deepEqual(sent({ t: 'seek', ms: 60000 }), []);
    assert.deepEqual(sent({ t: 'seek', ms: 64000 }), [{ t: 'watch.seek', body: { counter: 4, position_ms: 64000 } }]);
    assert.deepEqual(sent({ t: 'seek', ms: 64001.4 }), [{ t: 'watch.seek', body: { counter: 4, position_ms: 64001 } }]);
    assert.deepEqual(sent({ t: 'seek', ms: 10 }), [{ t: 'watch.seek', body: { counter: 4, position_ms: 10 } }]);
    assert.deepEqual(sent({ t: 'seek', ms: 1e9 }), [{ t: 'watch.seek', body: { counter: 4, position_ms: 213061 } }]);
    assert.deepEqual(sent({ t: 'seek', ms: -5000 }), [{ t: 'watch.seek', body: { counter: 4, position_ms: 0 } }]);
    for (const ms of [NaN, Infinity, undefined]) assert.deepEqual(sent({ t: 'seek', ms }), []);
    // Nothing the bar sends moves the player: the den's answer does.
    assert.deepEqual(step(s, { t: 'play' }, 1000, tol)[1].filter((e) => e.post), []);
    // With no length yet, as after a turn until the next video plays, the
    // seek goes, held within the den's bound.
    [s] = step(following(), { t: 'room', room: playing(id) }, 0, tol);
    assert.deepEqual(sent({ t: 'seek', ms: 64000 }), [{ t: 'watch.seek', body: { counter: 4, position_ms: 64000 } }]);
    assert.deepEqual(sent({ t: 'seek', ms: 1e12 }), [{ t: 'watch.seek', body: { counter: 4, position_ms: 1e10 } }]);
    assert.deepEqual(sent({ t: 'play' }), [{ t: 'watch.play', body: { counter: 4, playing: false } }]);
});

test('another player started under One at a time pauses the room\'s as its member\'s own', () => {
    let [s] = step(following(), { t: 'room', room: playing('dQw4w9WgXcQ') }, 0, 3);
    assert.deepEqual(step(s, { t: 'yield' }, 10, 3)[1], [], 'nothing playing, nothing paused');
    [s] = step(s, { t: 'heard', report: { first: true, matched: true, state: 1, time: 0, length: 213 } }, 0, 3);
    let fx;
    [s, fx] = step(s, { t: 'yield' }, 1000, 3);
    assert.deepEqual(fx, [{ post: { func: 'pauseVideo', args: [] } }]);
    assert.equal(s.own, true);
    // Its echo is its echo, and the judge leaves it be.
    [s] = step(s, { t: 'heard', report: { state: 2, time: 1 } }, 1005, 3);
    assert.deepEqual(step(s, { t: 'tick' }, 20000, 3)[1], []);
    [s, fx] = step(s, { t: 'catchUp' }, 21000, 3);
    assert.deepEqual(fx.map((e) => e.post.func), ['seekTo', 'playVideo']);
});

test("an autoplay refused is told, and Catch up, the click to watch, plays where the room stands", () => {
    const { s } = replay(windowNoClickChromium, { from: playing(windowNoClickChromium.video, { position_ms: 40000 }) });
    assert.equal(s.blocked, true);
    assert.equal(s.own, false);
    // Its address started it at 40 s, within the tolerance of the room
    // 2 s on; 10 s on, it's sought there first.
    let [after, fx] = step(s, { t: 'catchUp' }, 2000, 3);
    assert.equal(after.blocked, false);
    assert.deepEqual(fx.map((e) => [e.post.func, ...e.post.args]), [['playVideo']]);
    [after, fx] = step(s, { t: 'catchUp' }, 10000, 3);
    assert.deepEqual(fx.map((e) => [e.post.func, ...e.post.args]), [['seekTo', 50, true], ['playVideo']]);
});

test('nothing a frame reports is sent to the den but an end and a refusal, whatever the room', () => {
    for (const fx of FIXTURES) {
        for (const from of [playing(fx.video), playing(fx.video, { playing: false, position_ms: 7000 }), playing(fx.video, { position_ms: 1e9 })]) {
            for (const tol of TOLERANCES) {
                const { log } = replay(fx, { from, tol, ticks: 120000 });
                for (const { t } of sends(log)) assert.ok(t === 'watch.ended' || t === 'watch.unplayable', `${fx.scenario}-${fx.browser}: ${t}`);
            }
        }
    }
});

// replayHeld plays a fixture whose messages say whether the frame held the
// page's focus as each came, held as the page reads it, every 250 ms a
// tick, beside a den of the test's own: it takes each frame sent against
// its counter as the den does, and the fixture's own commands, which set
// each act's starting state, as the room's change the page followed. Its
// play and pause stand where the player stood, as an in-step room's do: the
// fixture's player, which the rules' commands don't move, started late.
function replayHeld(fx, { tol = 3, may = true } = {}) {
    const items = [];
    for (const x of fx.sent) items.push({ ms: x.ms, order: 1, sent: x.data });
    for (const m of fx.messages) items.push({ ms: m.ms, order: 2, m });
    const end = fx.messages.at(-1).ms + 3000;
    for (let t = 250; t <= end; t += 250) items.push({ ms: t, order: 3 });
    items.sort((a, b) => a.ms - b.ms || a.order - b.order);
    const source = {};
    let roomNow = { ...playing(fx.video), counter: 1, position_ms: 0, at: 0 };
    let [s] = step(following(), { t: 'room', room: roomNow }, 0, tol);
    const acts = [];
    const change = (now, more) => {
        roomNow = { ...roomNow, counter: roomNow.counter + 1, position_ms: Math.round(roomPosition(roomNow, now)), at: now, ...more };
        [s] = step(s, { t: 'room', room: roomNow }, now, tol);
    };
    const standing = (now) => Math.round(((s.time ?? 0) + (s.state === 1 ? (now - s.timeAt) / 1000 : 0)) * 1000);
    const take = (now, effects) => {
        for (const e of effects.filter((x) => x.send)) {
            const { t, body } = e.send;
            if (t === 'watch.ended' || t === 'watch.unplayable') continue;
            acts.push({ ms: now, t, body, act: !!e.act });
            if (body.counter !== roomNow.counter) continue;
            if (t === 'watch.play') change(now, { playing: body.playing, position_ms: standing(now) });
            else if (t === 'watch.seek') change(now, { position_ms: body.position_ms });
        }
    };
    for (const it of items) {
        let effects = [];
        if (it.sent) {
            // The fixture's command as the room's change, where the player
            // then stood, which the page followed.
            const at = s.time ?? 0;
            if (it.sent.func === 'pauseVideo') change(it.ms, { playing: false, position_ms: Math.round(at * 1000) });
            else if (it.sent.func === 'playVideo') change(it.ms, { playing: true, position_ms: Math.round(at * 1000) });
            [s, effects] = step(s, { t: 'sent', func: it.sent.func, args: it.sent.args }, it.ms, tol);
        } else if (it.m) {
            const report = readMessage(event(it.m.data, source), source, s.video);
            if (!report) continue;
            [s, effects] = step(s, { t: 'heard', report, held: it.m.inFrame && may }, it.ms, tol);
        } else {
            [s, effects] = step(s, { t: 'tick' }, it.ms, tol);
        }
        take(it.ms, effects);
    }
    return { s, acts, room: roomNow };
}

// between lists the acts sent from a mark to the next.
function between(fx, acts, label) {
    const i = fx.marks.findIndex((m) => m.label === label);
    assert.ok(i >= 0, label);
    const from = fx.marks[i].ms;
    const to = fx.marks[i + 1]?.ms ?? Infinity;
    return acts.filter((a) => a.ms >= from && a.ms < to).map((a) => (a.t === 'watch.seek' ? 'seek' : a.body.playing ? 'play' : 'pause'));
}

test("a member's click, tap or key in YouTube's player, the frame holding the focus, goes to the room as one act once the player settles", () => {
    const fx = controlsChromium;
    const { acts } = replayHeld(fx);
    assert.ok(acts.every((a) => a.act), 'every frame sent is an act of the frame');
    const expect = {
        'click the video (pause)': ['pause'],
        'click the video again (play)': ['play'],
        'click its play button (pause)': ['pause'],
        'click its play button again (play)': ['play'],
        'click its progress bar at 30%, playing': ['seek'],
        'key ArrowRight, playing': ['seek'],
        // A held key's run is one seek.
        'key ArrowRight held (8 repeats), playing': ['seek'],
        'key k (play)': ['play'],
        'key j (-10 s), paused': ['seek'],
        'click its progress bar at 60%, paused': ['seek'],
        'click the video, to put the focus there (pause)': ['pause'],
        'click the video (pause), before the page takes the focus back': ['pause'],
        'click the video again (play), after': ['play'],
        'click the video (pause), then key k (play)': ['pause', 'play'],
        // Its run goes on into the page's focus, and is still one seek.
        'a held ArrowRight, the focus taken back halfway': ['seek'],
        'click the video, to put the focus there': ['pause'],
    };
    for (const [label, want] of Object.entries(expect)) assert.deepEqual(between(fx, acts, label), want, label);
    // The focus in the page: the player by itself is its member's own.
    for (const label of ['hover over the video', 'click the page', 'click the page, before the player acts by itself',
        'the player pauses itself, focus in the page', 'the player plays itself, focus in the page',
        'the page takes the focus back', 'the page takes the focus back, again', 'key k, the focus in the page',
        'click its settings button', 'the page takes the focus back, the menu open']) {
        assert.deepEqual(between(fx, acts, label), [], label);
    }
    // The focus in the frame, the player by itself is the member's act: what
    // the page takes its focus back for.
    for (const [label, want] of [['the player plays itself, focus in the frame', ['play']], ['the player pauses itself, focus in the frame', ['pause']]]) {
        assert.deepEqual(between(fx, acts, label), want, label);
    }
});

test("a member who may not change the room has every act in the frame their own, the focus there or not", () => {
    const { acts, s } = replayHeld(controlsChromium, { may: false });
    assert.deepEqual(acts, []);
    assert.equal(s.own, true);
});

// held puts a player of a room playing from 60 s at the clock's 0, the
// frame's first report in, at now.
function held(more = {}, tol = 3) {
    const id = 'dQw4w9WgXcQ';
    let [s] = step(following(), { t: 'room', room: playing(id, { position_ms: 60000, at: 0, ...more }) }, 0, tol);
    [s] = step(s, { t: 'heard', report: { first: true, matched: true, state: more.playing === false ? 2 : 1, time: 60, length: 213.061 } }, 0, tol);
    return s;
}
const heardAt = (s, report, now, isHeld = true, tol = 3) => step(s, { t: 'heard', report, held: isHeld }, now, tol);

test("an act waits half a second with no new state or jump, then goes as one change; a tick before then sends nothing", () => {
    let s = held();
    let fx;
    [s, fx] = heardAt(s, { state: 2, time: 61 }, 1000);
    assert.deepEqual(fx, [{ wake: SETTLE }]);
    assert.equal(s.own, true, 'the judge leaves it be meanwhile');
    assert.deepEqual(step(s, { t: 'tick' }, 1000 + SETTLE - 1, 3)[1], []);
    [s, fx] = step(s, { t: 'tick' }, 1000 + SETTLE, 3);
    assert.deepEqual(fx, [{ send: { t: 'watch.play', body: { counter: 4, playing: false } }, act: true }]);
    // The den's answer is the room following it, with nothing to command.
    [s, fx] = step(s, { t: 'room', room: playing('dQw4w9WgXcQ', { counter: 5, playing: false, position_ms: 61000, at: 1500 }) }, 1600, 3);
    assert.deepEqual(fx, []);
    assert.equal(s.own, false);
});

test("a seek through a pause is one seek, and a pause and a seek both: the seek, then the pause once the den has taken it", () => {
    let s = held();
    let fx;
    // The arrow key's 2, 3, 2, 3, 1 over a second, the time jumped 5 s.
    for (const [ms, r] of [[1000, { state: 2, time: 61 }], [1010, { state: 3, time: 66 }], [1600, { state: 2, time: 66 }], [1700, { state: 3, time: 66 }], [2100, { state: 1, time: 66 }]]) {
        [s, fx] = heardAt(s, r, ms);
        assert.deepEqual(step(s, { t: 'tick' }, ms + SETTLE - 1, 3)[1], []);
    }
    [s, fx] = step(s, { t: 'tick' }, 2100 + SETTLE, 3);
    assert.deepEqual(fx, [{ send: { t: 'watch.seek', body: { counter: 4, position_ms: 66500 } }, act: true }]);

    // Paused, then sought back: the seek, then the pause on the den's answer.
    s = held();
    [s] = heardAt(s, { state: 2, time: 61 }, 1000);
    [s] = heardAt(s, { time: 30 }, 1200);
    [s, fx] = step(s, { t: 'tick' }, 1200 + SETTLE, 3);
    assert.deepEqual(fx, [{ send: { t: 'watch.seek', body: { counter: 4, position_ms: 30000 } }, act: true }]);
    [s, fx] = step(s, { t: 'room', room: playing('dQw4w9WgXcQ', { counter: 5, position_ms: 30000, at: 1800 }) }, 1800, 3);
    assert.deepEqual(fx, [{ send: { t: 'watch.play', body: { counter: 5, playing: false } }, act: true }]);
    assert.equal(s.own, true);
    [s, fx] = step(s, { t: 'room', room: playing('dQw4w9WgXcQ', { counter: 6, playing: false, position_ms: 30000, at: 1900 }) }, 1900, 3);
    assert.deepEqual(fx, []);
    assert.equal(s.own, false);
});

test("a change toward the room is never an act: a late echo, a seek within the tolerance, a play where the room plays", () => {
    // The room's pause commanded, its echo come past the 2 s window.
    let s = held();
    let fx;
    [s] = step(s, { t: 'room', room: playing('dQw4w9WgXcQ', { counter: 5, playing: false, position_ms: 61000, at: 1000 }) }, 1000, 3);
    [s, fx] = heardAt(s, { state: 2, time: 61 }, 3500);
    assert.deepEqual(fx, []);
    // A jump within the tolerance of the room, held.
    s = held();
    [s, fx] = heardAt(s, { state: 1, time: 63 }, 1000);
    assert.deepEqual(fx.filter((e) => e.wake || e.send), []);
    // A play from the member's own pause, where the room plays, the time
    // run on: their own, not the room's.
    s = held();
    [s] = heardAt(s, { state: 2, time: 61 }, 1000, false);
    [s, fx] = heardAt(s, { state: 1, time: 61 }, 5000);
    assert.deepEqual(fx.filter((e) => e.wake || e.send), []);
    assert.equal(s.own, true);
});

test("an act settling is dropped where the room changes first, and one that came back to the room sends nothing", () => {
    let s = held();
    let fx;
    [s] = heardAt(s, { state: 2, time: 61 }, 1000);
    [s, fx] = step(s, { t: 'room', room: playing('dQw4w9WgXcQ', { counter: 5, position_ms: 80000, at: 1200 }) }, 1200, 3);
    assert.equal(s.act, null);
    assert.deepEqual(step(s, { t: 'tick' }, 5000, 3)[1].filter((e) => e.send), []);
    // Paused and played again within half a second: back in step.
    s = held();
    [s] = heardAt(s, { state: 2, time: 61 }, 1000);
    [s] = heardAt(s, { state: 1, time: 61.2 }, 1200);
    [s, fx] = step(s, { t: 'tick' }, 1200 + SETTLE, 3);
    assert.deepEqual(fx, []);
    assert.equal(s.own, false);
});

test("a live video's act is a play alone: its pause and its seek stay its member's own", () => {
    let [s] = step(following(), { t: 'room', room: playing('jfKfPfyJRdk', { position_ms: 0 }) }, 0, 3);
    [s] = step(s, { t: 'heard', report: { first: true, matched: true, live: true, state: 1, time: 9.9e6, length: 9.9e6 } }, 0, 3);
    let fx;
    [s, fx] = heardAt(s, { state: 2, time: 9.9e6 + 1 }, 1000);
    assert.deepEqual(fx, []);
    assert.equal(s.own, true);
    // In a room paused, a play is the room's.
    [s] = step(following(), { t: 'room', room: playing('jfKfPfyJRdk', { playing: false }) }, 0, 3);
    [s] = step(s, { t: 'heard', report: { first: true, matched: true, live: true, state: 2, time: 9.9e6, length: 9.9e6 } }, 0, 3);
    [s] = heardAt(s, { state: 1, time: 9.9e6 + 2 }, 1000);
    [s, fx] = step(s, { t: 'tick' }, 1000 + SETTLE, 3);
    assert.deepEqual(fx, [{ send: { t: 'watch.play', body: { counter: 4, playing: true } }, act: true }]);
});

test("the pause a seek left goes only on the den's answer to that seek, not on a later change after the seek was refused, nor on another member's", () => {
    const id = 'dQw4w9WgXcQ';
    const paused = () => {
        let s = held();
        [s] = heardAt(s, { state: 2, time: 61 }, 1000);
        [s] = heardAt(s, { time: 30 }, 1200);
        const [after, fx] = step(s, { t: 'tick' }, 1200 + SETTLE, 3);
        assert.deepEqual(fx.map((e) => e.send.t), ['watch.seek']);
        return after;
    };
    const plays = (fx) => fx.filter((e) => e.send?.t === 'watch.play');
    // Another member's seek reached the den first.
    let [s, fx] = step(paused(), { t: 'room', room: playing(id, { counter: 5, position_ms: 90000, at: 1800 }) }, 1800, 3);
    assert.deepEqual(plays(fx), []);
    // The seek refused; two minutes on, someone else's change.
    [s, fx] = step(paused(), { t: 'room', room: playing(id, { counter: 5, position_ms: 140000, at: 120000 }) }, 120000, 3);
    assert.deepEqual(plays(fx), []);
});

test("an act sends only what departed in the frame: a seek of a player One at a time paused sends no pause", () => {
    let s = held();
    let fx;
    [s] = step(s, { t: 'yield' }, 1000, 3);
    [s] = heardAt(s, { state: 2, time: 61 }, 1005, false);
    assert.equal(s.own, true);
    // The member drags the paused player's bar, the frame holding the focus.
    [s] = heardAt(s, { time: 150 }, 9000);
    [s, fx] = step(s, { t: 'tick' }, 9000 + SETTLE, 3);
    assert.deepEqual(fx.map((e) => e.send.t), ['watch.seek']);
    [s, fx] = step(s, { t: 'room', room: playing('dQw4w9WgXcQ', { counter: 5, position_ms: 150000, at: 9600 }) }, 9600, 3);
    assert.deepEqual(fx.filter((e) => e.send), []);
});

test("a seek's echo come late, the old time crossing it first, is no act, at every tolerance", () => {
    for (const tol of TOLERANCES) {
        let s = held({}, tol);
        let fx;
        [s, fx] = step(s, { t: 'room', room: playing('dQw4w9WgXcQ', { counter: 5, position_ms: 120000, at: 1000 }) }, 1000, tol);
        assert.deepEqual(fx.map((e) => e.post?.func), ['seekTo']);
        [s] = heardAt(s, { state: 1, time: 61.1 }, 1100, true, tol);
        [s, fx] = heardAt(s, { state: 1, time: 120 }, 3600, true, tol);
        [s, fx] = step(s, { t: 'tick' }, 3600 + SETTLE, tol);
        assert.deepEqual(fx.filter((e) => e.send), [], `tolerance ${tol}`);
    }
});

test("a frame made again while an act settles drops the act", () => {
    let s = held();
    let fx;
    [s] = heardAt(s, { state: 1, time: 61 }, 900);
    [s] = heardAt(s, { state: 2, time: 61 }, 1000);
    [s] = step(s, { t: 'retry' }, 1100, 3);
    [s, fx] = step(s, { t: 'tick' }, 2000, 3);
    assert.deepEqual(fx.filter((e) => e.send), []);
});

test("an explicit seek goes whatever the tolerance: the room's keys, and a jump in the frame past 2 s", () => {
    let s = held({}, 10);
    // The room stands at 61 s at 1 s on.
    assert.deepEqual(step(s, { t: 'seek', ms: 66000 }, 1000, 10)[1].map((e) => e.send), [{ t: 'watch.seek', body: { counter: 4, position_ms: 66000 } }]);
    let fx;
    [s] = heardAt(s, { state: 1, time: 66 }, 1000, true, 10);
    [s, fx] = step(s, { t: 'tick' }, 1000 + SETTLE, 10);
    assert.deepEqual(fx.map((e) => e.send.t), ['watch.seek']);
});

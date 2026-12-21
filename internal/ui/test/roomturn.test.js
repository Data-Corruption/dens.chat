// The room's one frame turned from video to video, without a browser: the
// rules of room.js played through on the records of the room's fullscreen
// spike (testdata/player/turn-*.json, each saying what it holds), as
// room.test.js plays M28's, and by hand on the reports each part of the
// turn is for. Each record is one frame its driver turned from video to
// video by a command; here the den's room changes at each command's ms, and
// the rules are to post that command themselves, take the frame's reports
// as they came, and send the den nothing a video's own end or refusal
// doesn't call for.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SETTLE, YOUTUBE, following, readMessage, roomPosition, step } from '../src/voice/room.js';
import crossChromium from './testdata/player/turn-cross-chromium.json';
import crossFirefox from './testdata/player/turn-cross-firefox.json';
import crossWebview from './testdata/player/turn-cross-webview.json';
import cuenameChromium from './testdata/player/turn-cuename-chromium.json';
import cuenameFirefox from './testdata/player/turn-cuename-firefox.json';
import endedChromium from './testdata/player/turn-ended-chromium.json';
import endedFirefox from './testdata/player/turn-ended-firefox.json';
import endedWebview from './testdata/player/turn-ended-webview.json';
import errcrossChromium from './testdata/player/turn-errcross-chromium.json';
import errcrossFirefox from './testdata/player/turn-errcross-firefox.json';
import errcueChromium from './testdata/player/turn-errcue-chromium.json';
import errcueFirefox from './testdata/player/turn-errcue-firefox.json';
import fullChromium from './testdata/player/turn-fullscreen-chromium.json';
import fullFirefox from './testdata/player/turn-fullscreen-firefox.json';
import fullWebview from './testdata/player/turn-fullscreen-webview.json';
import liveChromium from './testdata/player/turn-live-chromium.json';
import liveFirefox from './testdata/player/turn-live-firefox.json';
import liveWebview from './testdata/player/turn-live-webview.json';
import midChromium from './testdata/player/turn-midplay-chromium.json';
import midFirefox from './testdata/player/turn-midplay-firefox.json';
import midWebview from './testdata/player/turn-midplay-webview.json';
import pausedChromium from './testdata/player/turn-paused-chromium.json';
import pausedFirefox from './testdata/player/turn-paused-firefox.json';
import pausedWebview from './testdata/player/turn-paused-webview.json';
import refusedChromium from './testdata/player/turn-refused-chromium.json';
import refusedFirefox from './testdata/player/turn-refused-firefox.json';
import refusedWebview from './testdata/player/turn-refused-webview.json';
import roomChromium from './testdata/player/turn-room-chromium.json';
import roomFirefox from './testdata/player/turn-room-firefox.json';
import sameChromium from './testdata/player/turn-same-chromium.json';
import sameFirefox from './testdata/player/turn-same-firefox.json';
import sameWebview from './testdata/player/turn-same-webview.json';
import stopAt42sChromium from './testdata/player/stop-at-42s-chromium.json';

const RICK = 'dQw4w9WgXcQ';
const ZOO = 'jNQXAC9IVRw';
const DEMO = 'M7lc1UVf-VE';
const REFUSED = 'MeJVWBSsPAY';
const MISSING = 'aaaaaaaaaaa';
const LIVE = 'jfKfPfyJRdk';
// Each video's length, in ms, as its player reports it once it plays;
// Firefox's zoo is 8 ms shorter.
const LENGTH = { [RICK]: 213061, [ZOO]: 19013, [DEMO]: 1343661 };
const LOADS = new Set(['loadVideoById', 'cueVideoById']);

const event = (data, source) => ({ origin: YOUTUBE, source, data: JSON.stringify(data) });

// turns plays a record through the rules. The den's room is made from the
// record: a room of the frame's video at each mark of a fresh frame, the
// queue emptied first where there was one; the next video at the next
// counter at each load or cue the driver posted, playing for a load and
// paused for a cue; and a play, a pause or a seek at each of those
// commands. The frame's messages come at their ms from the window of the
// frame they were recorded from, so a frame the rules make again by
// themselves hears no more of them. Past a refusal the rules make the frame
// again for the next video, where the driver loaded it into its one frame:
// from the first report naming that video, the record's frame speaks for
// the new one. A tick comes every second, and where the rules ask to be
// woken. held says whether each report came with the frame holding the
// focus: the record's own stamp unless given. A test may rewrite a message
// by map, and splice in a den's change of the same video, { ms, ...room }.
function turns(fx, { tol = 3, held = null, until = Infinity, map = (m) => m.data, splice = null } = {}) {
    const items = [];
    const sent = fx.sent.filter((x) => x.data.func);
    sent.forEach((x, i) => {
        // The ended player sought to 0 and played is one change of the
        // room's: the same video queued again, playing from its start.
        if (x.data.func === 'playVideo' && sent[i - 1]?.data.func === 'seekTo' && x.ms - sent[i - 1].ms < 10) return;
        items.push({ ms: x.ms, order: 1, cmd: x.data, again: x.data.func === 'seekTo' && sent[i + 1]?.data.func === 'playVideo' && sent[i + 1].ms - x.ms < 10 });
    });
    for (const m of fx.marks) {
        const made = m.label.match(/^fresh frame: .*\/embed\/([\w-]{11})\?(.*)$/);
        if (made) items.push({ ms: m.ms, order: 0, fresh: { video: made[1], playing: made[2].includes('autoplay=1'), start: Number(made[2].match(/start=(\d+)/)?.[1] || 0) } });
    }
    for (const m of fx.messages) items.push({ ms: m.ms, order: 2, m });
    if (splice) items.push({ ms: splice.ms, order: 1, splice });
    const last = Math.max(...items.map((i) => i.ms));
    for (let t = Math.ceil(items[0].ms / 1000) * 1000; t <= last + 1000; t += 1000) items.push({ ms: t, order: 3, tick: true });
    items.sort((a, b) => a.ms - b.ms || a.order - b.order);

    // The recorded frames, by the count the recorder gave each, in the
    // order the marks made them.
    const recorded = [...new Set(fx.messages.map((m) => m.frame))].sort((a, b) => a - b);
    const windows = [];
    const byKey = new Map();
    const windowOf = (s) => {
        if (!byKey.has(s.frame?.key)) byKey.set(s.frame?.key, {});
        return byKey.get(s.frame?.key);
    };
    let standIn = null;
    let s = following();
    let room = null;
    let counter = 3;
    const log = { sends: [], posts: [], turns: [], fresh: [], states: [] };
    const take = (ev, ms, more = {}) => {
        const [next, fx2] = step(s, ev, ms, tol);
        s = next;
        for (const e of fx2) {
            if (e.send) log.sends.push({ ms, ...e.send, act: !!e.act, video: room?.queue?.[0]?.video, position: roomPosition(room, ms) });
            else if (e.post) log.posts.push({ ms, ...e.post });
            else if (e.wake) {
                const at = ms + e.wake + 20;
                const i = items.findIndex((x) => x.ms > at);
                items.splice(i < 0 ? items.length : i, 0, { ms: at, order: 3, tick: true });
            }
        }
        log.states.push({ ms, s, ...more });
        return fx2;
    };
    const entry = (video) => [{ id: String(counter), video, by: '1' }];
    for (let i = 0; i < items.length; i++) {
        const it = items[i];
        if (it.ms > until) break;
        if (it.tick) take({ t: 'tick' }, it.ms);
        else if (it.splice) {
            const { ms, ...change } = it.splice;
            room = { ...room, counter: ++counter, position_ms: Math.round(roomPosition(room, ms)), at: ms, ...change };
            log.turns.push({ ms, func: 'splice', counter, video: room.queue[0].video, posted: take({ t: 'room', room }, ms).filter((e) => e.post).map((e) => e.post) });
        } else if (it.fresh) {
            if (room) {
                room = { ...room, counter: ++counter, queue: [], playing: false, position_ms: 0, at: it.ms };
                take({ t: 'room', room }, it.ms);
            }
            room = { channel_id: '2', counter: ++counter, playing: it.fresh.playing, position_ms: it.fresh.start * 1000, queue: entry(it.fresh.video), viewers: ['1'], at: it.ms };
            take({ t: 'room', room }, it.ms);
            windows.push(windowOf(s));
            standIn = null;
            log.fresh.push({ ms: it.ms, counter, video: it.fresh.video, key: s.frame?.key });
        } else if (it.cmd) {
            const { func, args } = it.cmd;
            const before = { key: s.frame?.key, video: s.video, refused: s.refused, failed: s.failed };
            if (LOADS.has(func)) room = { ...room, counter: ++counter, queue: entry(args[0].videoId), playing: func === 'loadVideoById', position_ms: (args[0].startSeconds || 0) * 1000, at: it.ms };
            else if (it.again) room = { ...room, counter: ++counter, queue: entry(room.queue[0].video), playing: true, position_ms: 0, at: it.ms };
            else if (func === 'pauseVideo') room = { ...room, counter: ++counter, playing: false, position_ms: Math.round(roomPosition(room, it.ms)), at: it.ms };
            else if (func === 'playVideo') room = { ...room, counter: ++counter, playing: true, position_ms: Math.round(roomPosition(room, it.ms)), at: it.ms };
            else if (func === 'seekTo') room = { ...room, counter: ++counter, position_ms: Math.round(args[0] * 1000), at: it.ms };
            else continue;
            const posted = take({ t: 'room', room }, it.ms).filter((e) => e.post).map((e) => e.post);
            log.turns.push({ ms: it.ms, func, args, counter, video: room.queue[0].video, posted, before, key: s.frame?.key });
            if (s.frame && s.frame.key !== before.key && (before.refused || before.failed)) standIn = { frame: recorded[windows.length - 1], window: windowOf(s) };
        } else {
            const data = map(it.m);
            if (standIn?.frame === it.m.frame && data.info?.videoData?.video_id === s.video) {
                windows[recorded.indexOf(it.m.frame)] = standIn.window;
                standIn = null;
            }
            const source = windows[recorded.indexOf(it.m.frame)];
            const report = readMessage(event(data, source), windowOf(s), s.video);
            if (!report) continue;
            take({ t: 'heard', report, held: held ?? !!it.m.inFrame }, it.ms, { report });
        }
    }
    return { s, log, at: (ms) => log.states.findLast((x) => x.ms <= ms)?.s };
}

// called says whether a send is one its room's video called for: an end
// once the room's own clock reached the video's length, or a refusal of a
// video YouTube refuses.
const called = (x) => (x.t === 'watch.ended' ? x.position >= LENGTH[x.video] - 100 : x.t === 'watch.unplayable' && (x.video === REFUSED || x.video === MISSING));

const ALL = {
    midplay: [midChromium, midFirefox, midWebview], paused: [pausedChromium, pausedFirefox, pausedWebview], ended: [endedChromium, endedFirefox, endedWebview],
    cross: [crossChromium, crossFirefox, crossWebview], refused: [refusedChromium, refusedFirefox, refusedWebview], live: [liveChromium, liveFirefox, liveWebview],
    fullscreen: [fullChromium, fullFirefox, fullWebview], errcross: [errcrossChromium, errcrossFirefox], errcue: [errcueChromium, errcueFirefox],
};
const name = (fx) => `${fx.scenario} in ${fx.browser}`;
// How far a record is the rules' own: the crossing's records end with
// loads of the zoo into its own player, which the rules never make.
const before = (fx) => {
    if (fx.scenario !== 'turn-cross') return {};
    const loads = fx.sent.filter((x) => LOADS.has(x.data.func));
    const same = loads.find((x, i) => i > 0 && x.data.args[0].videoId === loads[i - 1].data.args[0].videoId);
    return same ? { until: loads[loads.indexOf(same) - 1].ms - 1 } : {};
};
// turned lists the turns at which the rules posted a load or a cue.
const turned = (log) => log.turns.filter((t) => t.posted.some((p) => LOADS.has(p.func)));

test('the rules post the load or the cue each record was made with, to the frame they have, and each turn closes at a report naming the next video', () => {
    for (const fx of Object.values(ALL).flat()) {
        const { log, at } = turns(fx, before(fx));
        const loads = log.turns.filter((t) => LOADS.has(t.func));
        assert.ok(loads.length > 0, name(fx));
        for (const t of loads) {
            const what = `${name(fx)}, ${t.func} ${t.args[0].videoId} at ${t.ms}`;
            // A frame that showed its refusal's line is gone from the page,
            // so the next video's is made again; any other is kept.
            if (t.before.refused || t.before.failed) {
                assert.equal(t.key, t.before.key + 1, what);
                assert.deepEqual(t.posted, [], what);
                continue;
            }
            assert.deepEqual(t.posted, [{ func: t.func, args: [{ videoId: t.args[0].videoId, startSeconds: t.args[0].startSeconds || 0 }] }], what);
            assert.equal(t.key, t.before.key, what);
            assert.ok(at(t.ms).turn, what);
            // Within a second and a half, or before the next command, the
            // player has named the next video, which closes the turn; the
            // records' slowest took 243 ms.
            const next = log.turns.find((x) => x.ms > t.ms)?.ms ?? Infinity;
            const after = at(Math.min(t.ms + 1500, next - 1));
            assert.equal(after.turn, null, what);
            assert.equal(after.matched, true, what);
            assert.equal(after.lost, false, what);
            assert.equal(after.frame.key, t.key, what);
        }
    }
});

test("no report of one video ends, moves or refuses the next: with every report held, and with none, the den hears an end only once the room's clock reaches its video's length, and a refusal only of a refused video", () => {
    for (const fx of Object.values(ALL).flat()) {
        for (const held of [false, true]) {
            const { log } = turns(fx, { held, ...before(fx) });
            for (const x of log.sends) {
                // The fullscreen records hold clicks on the video, a
                // member's acts.
                if (ALL.fullscreen.includes(fx) && x.act) continue;
                assert.ok(called(x), `${name(fx)}, held ${held}: ${x.t} ${JSON.stringify(x.body)} at ${x.ms}, the room's ${x.video} at ${Math.round(x.position)} ms`);
            }
        }
    }
});

test("after a turn the player stands with the room: started, following, with the next video's length and live flag and none of the last's", () => {
    for (const fx of [...ALL.midplay, ...ALL.ended, ...ALL.cross, ...ALL.live, ...ALL.fullscreen]) {
        const { log, at } = turns(fx, { held: ALL.fullscreen.includes(fx) ? null : true, ...before(fx) });
        const loads = log.turns.filter((t) => t.func === 'loadVideoById');
        loads.forEach((t, i) => {
            // As it stood 2.4 s on, or just before the next command.
            const next = log.turns.find((x) => x.ms > t.ms);
            const s = at(Math.min(t.ms + 2400, (next?.ms ?? Infinity) - 1));
            const what = `${name(fx)}, ${t.args[0].videoId} at ${t.ms}`;
            const live = fx.scenario === 'turn-live' && t.video === fx.video;
            assert.equal(s.live, live, what);
            assert.equal(s.own, false, what);
            assert.equal(s.behind, false, what);
            assert.equal(s.failed, false, what);
            if (s.started && !live) assert.ok(Math.abs(s.length - LENGTH[t.video]) <= 10, `${what}: length ${s.length}`);
            // Firefox plays 1.9 s after a load.
            if (fx.browser !== 'firefox' && i > 0) assert.equal(s.started, true, what);
        });
    }
});

test("the end's reports that cross a load are dropped: Chromium's, 2 and 3 ms after the page posted it", () => {
    const { log, at } = turns(crossChromium, { held: true });
    // The loads of Rick whose record has the zoo's end after them.
    const crossed = log.turns.filter((t) => t.video === RICK && crossChromium.messages.some((m) => m.ms > t.ms && m.ms < t.ms + 60 && m.data.info?.playerState === 0));
    assert.equal(crossed.length, 2);
    for (const t of crossed) {
        const stale = crossChromium.messages.filter((m) => m.ms > t.ms && m.ms < t.ms + 60 && (m.data.info?.playerState === 0 || m.data.info === 0 || m.data.info?.currentTime > 19));
        // A time, the end with the zoo's name and length, and the bare end.
        assert.equal(stale.length, 3);
        const last = stale.at(-1).ms;
        assert.ok(last - t.ms <= 3, `${last - t.ms} ms`);
        const s = at(last);
        assert.ok(s.turn);
        assert.equal(s.state, null);
        assert.equal(s.length, 0);
        assert.equal(s.lost, false);
        // Rick then plays, with its own length, at its own counter.
        const on = at(t.ms + 2000);
        assert.equal(on.state, 1);
        assert.equal(on.length, LENGTH[RICK]);
        assert.deepEqual(log.sends.filter((x) => x.body.counter === t.counter), []);
    }
});

test("in every recorded load and cue the 2 the player passes through is the command's, held or not, and the player isn't on its own way after", () => {
    let twos = 0;
    for (const fx of Object.values(ALL).flat()) {
        for (const held of [false, true]) {
            const { log, at } = turns(fx, { held, ...before(fx) });
            for (const t of turned(log)) {
                const what = `${name(fx)}, held ${held}, ${t.func} ${t.video} at ${t.ms}`;
                const next = log.turns.find((x) => x.ms > t.ms)?.ms ?? Infinity;
                for (const x of log.states.filter((y) => y.ms > t.ms && y.ms < Math.min(next, t.ms + 2000) && y.report?.state === 2)) {
                    assert.equal(x.s.own, false, `${what}: the 2 at ${x.ms}`);
                    assert.equal(x.s.act, null, `${what}: the 2 at ${x.ms}`);
                    twos += 1;
                }
                // Read 600 ms on: a departure not the member's act stays
                // their own until the room's next change.
                assert.equal(at(Math.min(t.ms + 600, next - 1)).own, false, what);
            }
        }
    }
    assert.ok(twos > 50, `${twos} taken`);
});

test("a paused room's next video is cued, and plays on the room's play", () => {
    for (const fx of ALL.paused) {
        const { log, at } = turns(fx, { held: true });
        const cues = log.turns.filter((t) => t.func === 'cueVideoById');
        assert.equal(cues.length, 2, name(fx));
        for (const t of cues) {
            const what = `${name(fx)}, ${t.args[0].videoId} at ${t.ms}`;
            assert.deepEqual(t.posted.map((p) => p.func), ['cueVideoById'], what);
            const s = at(t.ms + 2000);
            assert.equal(s.state, 5, what);
            assert.equal(s.turn, null, what);
            assert.equal(s.own, false, what);
            assert.equal(s.frame.key, t.before.key, what);
            const play = log.turns.find((x) => x.ms > t.ms);
            assert.equal(play.func, 'playVideo', what);
            assert.ok(play.posted.some((p) => p.func === 'playVideo'), `${what}: ${JSON.stringify(play.posted)}`);
        }
        assert.deepEqual(log.sends, [], name(fx));
    }
    // What the last video still said after the cue, which the turn drops:
    // its state with its own name within 9 ms, and in Firefox a time 110 ms
    // after, 35 ms before the first report of the next.
    const cue = pausedFirefox.sent.filter((x) => x.data.func === 'cueVideoById')[1];
    const first = pausedFirefox.messages.find((m) => m.ms > cue.ms && m.data.info?.videoData?.video_id === ZOO);
    const stale = pausedFirefox.messages.filter((m) => m.ms > cue.ms && m.ms < first.ms && m.data.info && ('currentTime' in m.data.info));
    assert.deepEqual(stale.map((m) => [m.ms - cue.ms, m.data.info.videoData?.video_id]), [[4, DEMO], [110, undefined]]);
    assert.equal(first.ms - cue.ms, 145);
});

test('a refused or missing video loaded is refused at its own counter once its player has refused it and named it so, and the frame is made again for the video after', () => {
    for (const fx of ALL.refused) {
        const { log, at } = turns(fx, { held: true });
        const want = [];
        for (const t of log.turns.filter((x) => x.video === REFUSED || x.video === MISSING)) {
            assert.deepEqual(t.posted.map((p) => p.func), ['loadVideoById'], name(fx));
            // YouTube's error, and at once its name for the video in error,
            // come after the player named the video clean.
            const error = fx.messages.find((m) => m.ms > t.ms && m.data.event === 'onError');
            const named = fx.messages.find((m) => m.ms > t.ms && m.data.info?.videoData?.errorCode);
            assert.equal(error.data.info, 150, name(fx));
            assert.equal(named.data.info.videoData.video_id, t.video, name(fx));
            assert.ok(named.ms - error.ms <= 1, name(fx));
            assert.equal(at(error.ms - 1).turn, null, name(fx));
            assert.equal(at(error.ms - 1).matched, true, name(fx));
            assert.equal(at(error.ms - 1).refused, false, name(fx));
            want.push([named.ms, t.counter]);
            // The video after: a new frame, the refused one's place being
            // the page's line.
            const next = log.turns.find((x) => x.ms > t.ms);
            assert.deepEqual(next.posted, [], name(fx));
            assert.equal(next.key, t.key + 1, name(fx));
        }
        // A new frame of the refused video names it in error first.
        const fresh = log.fresh.find((f) => f.video === REFUSED);
        const error = fx.messages.find((m) => m.ms > fresh.ms && m.data.event === 'onError');
        want.push([error.ms, fresh.counter]);
        assert.equal(want.length, 3, name(fx));
        assert.deepEqual(log.sends.filter((x) => x.t === 'watch.unplayable').map((x) => [x.ms, x.body.counter]), want, name(fx));
        assert.deepEqual(log.sends.filter((x) => x.t !== 'watch.unplayable'), [], name(fx));
    }
});

test("a refused video's error that reaches the page after the next video's first name refuses nothing; one that came before the next load refuses its own video at its counter", () => {
    for (const fx of ALL.errcross) {
        for (const held of [false, true]) {
            const what = `${name(fx)}, held ${held}`;
            const { log, at } = turns(fx, { held });
            // The trial whose error crossed the load of the zoo: the zoo was
            // named, then the error came, then the zoo named clean.
            const crossed = log.turns.filter((t) => t.video === ZOO && t.before.video === REFUSED && fx.messages.some((m) => m.ms > t.ms && m.ms < t.ms + 60 && m.data.event === 'onError'));
            assert.equal(crossed.length, 1, what);
            const [t] = crossed;
            const error = fx.messages.find((m) => m.ms > t.ms && m.data.event === 'onError');
            const first = fx.messages.find((m) => m.ms > t.ms && m.data.info?.videoData?.video_id === ZOO);
            assert.ok(fx.messages.indexOf(first) < fx.messages.indexOf(error), what);
            assert.deepEqual(t.posted.map((p) => p.func), ['loadVideoById'], what);
            assert.equal(t.key, t.before.key, what);
            assert.deepEqual(log.sends.filter((x) => x.body.counter === t.counter), [], what);
            // The zoo plays in the same frame until the next load.
            const next = log.turns.find((x) => x.ms > t.ms);
            const s = at(next.ms - 1);
            assert.deepEqual([s.video, s.state, s.refused, s.failed, s.lost, s.frame.key], [ZOO, 1, false, false, false, t.key], what);
            // The trials whose error came before the next load.
            const early = log.turns.filter((x) => {
                const after = log.turns.find((y) => y.ms > x.ms)?.ms ?? Infinity;
                return (x.video === REFUSED || x.video === MISSING) && fx.messages.some((m) => m.data.event === 'onError' && m.ms > x.ms && m.ms < after);
            });
            assert.equal(early.length, 1, what);
            assert.deepEqual(log.sends.map((x) => [x.t, x.body.counter]), early.map((x) => ['watch.unplayable', x.counter]), what);
        }
    }
});

test('a refused or missing video cued into a paused room, or loaded, is refused at its own counter once, whichever of its error and its name came first, and no good video is', () => {
    for (const fx of ALL.errcue) {
        for (const held of [false, true]) {
            const what = `${name(fx)}, held ${held}`;
            const { log } = turns(fx, { held });
            const bad = log.turns.filter((t) => LOADS.has(t.func) && (t.video === REFUSED || t.video === MISSING));
            assert.equal(bad.length, 7, what);
            let inside = 0;
            for (const t of bad) {
                const where = `${what}, ${t.func} ${t.video} at ${t.ms}`;
                assert.deepEqual(t.posted.map((p) => p.func), [t.func], where);
                assert.equal(t.key, t.before.key, where);
                const error = fx.messages.find((m) => m.ms > t.ms && m.data.event === 'onError');
                const named = fx.messages.find((m) => m.ms > t.ms && m.data.info?.videoData?.video_id === t.video);
                // The error inside the open turn, before the player first
                // named the video.
                if (fx.messages.indexOf(error) < fx.messages.indexOf(named)) inside += 1;
                assert.equal(log.sends.filter((x) => x.t === 'watch.unplayable' && x.body.counter === t.counter).length, 1, where);
            }
            assert.equal(inside, 2, what);
            for (const x of log.sends) assert.ok(called(x), `${what}: ${x.t} ${JSON.stringify(x.body)} at ${x.ms}, the room's ${x.video}`);
        }
    }
});

test('the same video queued again is sought back and played, never loaded', () => {
    for (const fx of [sameChromium, sameFirefox, sameWebview]) {
        const { log, at } = turns(fx, { held: true });
        const again = log.turns.find((t) => t.func === 'seekTo');
        assert.deepEqual(again.posted.map((p) => p.func), ['seekTo', 'playVideo'], name(fx));
        assert.equal(again.posted[0].args[0], 0, name(fx));
        const s = at(again.ms + 3500);
        assert.equal(s.state, 1, name(fx));
        assert.equal(s.own, false, name(fx));
        // The loads of the record are of the video the room already has,
        // which the rules never make.
        for (const t of log.turns.filter((x) => x.func === 'loadVideoById')) assert.deepEqual(t.posted.filter((p) => LOADS.has(p.func)), [], name(fx));
    }
});

// The page's own record, the rooms it took, the reports it heard and the
// ticks it made, gives what the page sent and posted, send for send: the
// member's two clicks, the last video's end, and a load or a cue at each
// new first video.
test("the page's record of a room through four turns, replayed, sends what the page sent, in one frame", () => {
    for (const fx of [roomChromium, roomFirefox]) {
        const items = [];
        for (const r of fx.rooms) items.push({ ms: r.ms, order: 0, room: r.room });
        for (const m of fx.messages) items.push({ ms: m.ms, order: 1, m });
        for (const t of fx.ticks) items.push({ ms: t, order: 2, tick: true });
        // The page's own order within a millisecond isn't kept; a room
        // before the reports of its ms is the order a turn's own come in.
        items.sort((a, b) => a.ms - b.ms || a.order - b.order);
        const byKey = new Map();
        const windowOf = (key) => {
            if (!byKey.has(key)) byKey.set(key, {});
            return byKey.get(key);
        };
        let s = following();
        const sends = [];
        const posts = [];
        const keys = new Set();
        for (const it of items) {
            // A room's at is the page's clock, which each ms counts from t0 of.
            const now = fx.t0 + it.ms;
            let ev;
            if (it.tick) ev = { t: 'tick' };
            else if (it.room) ev = { t: 'room', room: it.room };
            else {
                const report = readMessage(event(it.m.data, windowOf(it.m.frame)), windowOf(s.frame?.key), s.video);
                if (!report) continue;
                ev = { t: 'heard', report, held: !!it.m.inFrame };
            }
            const [next, effects] = step(s, ev, now, 3);
            s = next;
            if (s.frame) keys.add(s.frame.key);
            for (const e of effects) {
                if (e.send) sends.push([e.send.t, e.send.body, !!e.act]);
                else if (e.post) posts.push(e.post.func);
            }
        }
        assert.deepEqual(sends, fx.sends.map((x) => [x.t, x.body, x.act]), name(fx));
        assert.deepEqual(posts, fx.sent.map((x) => x.data.func), name(fx));
        assert.deepEqual(posts.filter((f) => LOADS.has(f)), ['loadVideoById', 'loadVideoById', 'cueVideoById'], name(fx));
        // One frame from the first video to the last.
        assert.deepEqual([...keys], [1], name(fx));
    }
});

// By hand ---------------------------------------------------------------

const said = (ev, info) => ({ event: ev, info, channel: 'widget', id: 1 });
// named is a delivery naming video, in a state, with YouTube's code for
// its error where it has one, as every delivery with a state carries.
const named = (video, playerState, errorCode = null, more = {}) => said('infoDelivery', { playerState, currentTime: 0, duration: 0, videoData: { video_id: video, isLive: false, errorCode }, ...more });
// answer is a new frame's first report.
const answer = (video, playerState, errorCode = null, more = {}) => ({ ...named(video, playerState, errorCode, more), event: 'initialDelivery' });
const failure = (code) => said('onError', code);
const stateOnly = (state) => said('onStateChange', state);

// Rules has a page's player follow rooms by hand: the den's rooms, at
// counters from 4, and the frame's messages from the window of the frame
// the rules have, or one a test names, with what the rules post and send.
class Rules {
    constructor() {
        this.s = following();
        this.counter = 4;
        this.r = null;
        this.posts = [];
        this.sends = [];
        this.windows = new Map();
    }

    window() {
        const k = this.s.frame?.key;
        if (!this.windows.has(k)) this.windows.set(k, {});
        return this.windows.get(k);
    }

    take(ev, now) {
        const [s, fx] = step(this.s, ev, now, 3);
        this.s = s;
        for (const e of fx) {
            if (e.post) this.posts.push({ now, ...e.post });
            if (e.send) this.sends.push({ now, ...e.send, act: !!e.act });
        }
        return fx;
    }

    // room has the den's room's first video be video, at a new counter.
    room(video, now, more = {}) {
        const counter = this.counter++;
        this.r = { channel_id: '2', counter, playing: true, position_ms: 0, queue: video ? [{ id: String(counter), video, by: '1' }] : [], viewers: ['1'], at: now, ...more };
        return this.take({ t: 'room', room: this.r }, now);
    }

    // change is the room's play, pause or seek, the same first video.
    change(now, more) {
        this.r = { ...this.r, counter: this.counter++, at: now, ...more };
        return this.take({ t: 'room', room: this.r }, now);
    }

    hear(data, now, held = false, source = this.window()) {
        const report = readMessage(event(data, source), this.window(), this.s.video);
        return report ? this.take({ t: 'heard', report, held }, now) : [];
    }

    tick(now) {
        return this.take({ t: 'tick' }, now);
    }

    funcs() {
        return this.posts.map((p) => p.func);
    }
}

// playing has the rules follow a room playing video from the clock's 0,
// its frame's first report in at at, the video playing.
function playing(video, at = 500) {
    const p = new Rules();
    p.room(video, 0);
    p.hear(answer(video, 1, null, { currentTime: 0.5, duration: LENGTH[video] / 1000 || 210 }), at);
    return p;
}

const unplayable = (counter) => ({ t: 'watch.unplayable', body: { counter } });
const sent = (p) => p.sends.map(({ t, body }) => ({ t, body }));

// turnedTo has the rules follow a room playing Rick whose frame the den's
// next then turns to video, at counter 5, the turn closed by its clean name.
function turnedTo(video) {
    const p = playing(RICK);
    p.room(video, 1000);
    p.hear(named(video, 3), 1010);
    p.hear(named(video, -1), 1015);
    return p;
}

test("a frame never turned counts an error alone, as before the turn: 100, 101 and 150 refuse at once whatever its deliveries say, and any other stops the player at once", () => {
    for (const code of [100, 101, 150, 2, 5, 152]) {
        for (const errorCode of [null, undefined, 'auth']) {
            const what = `${code}, errorCode ${errorCode}`;
            const refusal = [100, 101, 150].includes(code);
            const p = new Rules();
            p.room(REFUSED, 0);
            const first = answer(REFUSED, -1, errorCode ?? null);
            if (errorCode === undefined) delete first.info.videoData.errorCode;
            p.hear(first, 300);
            p.hear(failure(code), 301);
            assert.deepEqual([p.s.refused, p.s.failed, sent(p)], [refusal, !refusal, refusal ? [unplayable(4)] : []], what);
        }
    }
    // A frame made again after a turn is one never turned.
    const p = turnedTo(ZOO);
    p.take({ t: 'retry' }, 2000);
    p.hear(answer(ZOO, 3), 2300);
    p.hear(failure(150), 2400);
    assert.deepEqual([p.s.refused, sent(p)], [true, [unplayable(5)]]);
});

test("in a frame the page turned, YouTube's refusal counts once the player has both refused the video and named it in error, in either order, and with either alone nothing is said", () => {
    for (const code of [100, 101, 150]) {
        for (const errorFirst of [true, false]) {
            const what = `${code}, the error ${errorFirst ? 'first' : 'second'}`;
            const p = turnedTo(REFUSED);
            p.hear(errorFirst ? failure(code) : named(REFUSED, -1, 'auth'), 1200);
            p.tick(2000);
            assert.deepEqual([p.s.refused, sent(p)], [false, []], what);
            p.hear(errorFirst ? named(REFUSED, -1, 'auth') : failure(code), 2001);
            assert.deepEqual([p.s.refused, p.s.failed, sent(p)], [true, false, [unplayable(5)]], what);
        }
    }
    // An error with no name refuses nothing, at the judge's pace or after.
    let p = turnedTo(REFUSED);
    p.hear(failure(150), 1200);
    for (let t = 2000; t <= 20000; t += 1000) p.tick(t);
    assert.deepEqual([p.s.refused, p.s.failed, sent(p)], [false, false, []]);
    // Nor a name with an error and no onError.
    p = turnedTo(REFUSED);
    p.hear(named(REFUSED, -1, 'auth'), 1200);
    for (let t = 2000; t <= 20000; t += 1000) p.tick(t);
    assert.deepEqual([p.s.refused, p.s.failed, sent(p)], [false, false, []]);
});

test("in a frame the page turned, any other error stops the player once it has both sent it and named the room's video in error, in either order, and with either alone nothing stops", () => {
    for (const code of [2, 5, 152]) {
        for (const errorFirst of [true, false]) {
            const what = `${code}, the error ${errorFirst ? 'first' : 'second'}`;
            const p = turnedTo(ZOO);
            p.hear(named(ZOO, 1, null, { currentTime: 0.02, duration: 19.021 }), 1300);
            p.hear(errorFirst ? failure(code) : named(ZOO, -1, 'ump.spsrejectfailure', { currentTime: 3, duration: 19.021 }), 4300);
            p.tick(5000);
            assert.deepEqual([p.s.failed, p.s.refused, sent(p)], [false, false, []], what);
            p.hear(errorFirst ? named(ZOO, -1, 'ump.spsrejectfailure', { currentTime: 3, duration: 19.021 }) : failure(code), 5001);
            assert.deepEqual([p.s.failed, p.s.refused, sent(p)], [true, false, []], what);
        }
    }
});

test("the last video's error 5 or 2, crossing the next video's first name as errcross's refusal did, stops nothing: the zoo plays on in the same frame", () => {
    for (const fx of ALL.errcross) {
        // The recorded crossing: the first error after the zoo was named.
        const cross = fx.messages.find((m, i) => m.data.event === 'onError' && fx.messages.slice(0, i).findLast((x) => x.data.info?.videoData?.video_id)?.data.info.videoData.video_id === ZOO);
        for (const code of [5, 2]) {
            for (const held of [false, true]) {
                const what = `${name(fx)}, error ${code}, held ${held}`;
                const { log, at } = turns(fx, { held, map: (m) => (m === cross ? { ...m.data, info: code } : m.data) });
                const t = log.turns.filter((x) => x.video === ZOO && x.ms < cross.ms).at(-1);
                assert.equal(t.before.video, REFUSED, what);
                const next = log.turns.find((x) => x.ms > t.ms);
                const s = at(next.ms - 1);
                assert.deepEqual([s.video, s.state, s.failed, s.refused, s.frame.key], [ZOO, 1, false, false, t.key], what);
                assert.deepEqual(log.sends.filter((x) => x.body.counter === t.counter), [], what);
            }
        }
    }
});

test('a turn forgets an error the player sent without naming the video, whatever the error', () => {
    for (const code of [150, 5]) {
        const p = turnedTo(ZOO);
        p.hear(failure(code), 1200);
        p.room(DEMO, 2000);
        p.hear(named(DEMO, -1, 'auth'), 2010);
        assert.deepEqual([p.s.turn, p.s.refused, p.s.failed, sent(p)], [null, false, false, []], String(code));
    }
});

test("a name of the room's video with no error between an error and the name in error keeps them apart, for a refusal and for any other error", () => {
    // A stray refusal, the zoo named clean, then the zoo's own error 5 and
    // its name for it: stopped, and nothing refused.
    let p = playing(RICK);
    p.room(ZOO, 1000);
    p.hear(named(ZOO, 3), 1010);
    p.hear(failure(150), 1010);
    p.hear(named(ZOO, -1), 1011);
    p.hear(named(ZOO, 3), 1016);
    p.hear(named(ZOO, 1, null, { currentTime: 0.02, duration: 19.021 }), 1300);
    p.hear(failure(5), 4300);
    p.hear(named(ZOO, -1, 'ump.spsrejectfailure', { currentTime: 3, duration: 19.021 }), 4301);
    for (let t = 5000; t <= 15000; t += 1000) p.tick(t);
    assert.deepEqual([p.s.refused, p.s.failed, sent(p)], [false, true, []]);
    // A stray error 5, the zoo named clean, then the zoo refused, named in
    // error ahead of its 150 as a cue names it: not stopped at the name, and
    // refused.
    p = playing(RICK);
    p.room(ZOO, 1000);
    p.hear(named(ZOO, 3), 1010);
    p.hear(failure(5), 1010);
    p.hear(named(ZOO, -1), 1011);
    p.hear(named(ZOO, 3), 1016);
    p.hear(named(ZOO, 1, null, { currentTime: 0.02, duration: 19.021 }), 1300);
    p.hear(named(ZOO, -1, 'auth', { currentTime: 3, duration: 19.021 }), 4300);
    assert.deepEqual([p.s.failed, p.s.refused], [false, false]);
    p.hear(failure(150), 4302);
    assert.deepEqual([p.s.refused, p.s.failed, sent(p)], [true, false, [unplayable(5)]]);
});

test("a refusal that comes as the frame turns is kept for the report that closes the turn: counted where it names the room's video in error, forgotten where it names it clean", () => {
    // Counted, as a cue's refusal can come ahead of its name.
    let p = playing(RICK);
    p.change(800, { playing: false, position_ms: 800 });
    p.room(MISSING, 1000, { playing: false });
    assert.deepEqual(p.funcs().slice(-1), ['cueVideoById']);
    p.hear(failure(150), 1064);
    assert.equal(!!p.s.turn, true, 'still turning');
    p.hear(named(MISSING, -1, 'auth'), 1065);
    assert.deepEqual([p.s.turn, p.s.refused, sent(p)], [null, true, [unplayable(6)]]);
    // Forgotten: the last video's, the closing report naming the next one
    // clean, or with no code at all, which a later name in error doesn't
    // bring back.
    for (const code of [null, undefined]) {
        p = playing(RICK);
        p.room(ZOO, 1000);
        p.hear(failure(150), 1005);
        const close = named(ZOO, 3);
        if (code === undefined) delete close.info.videoData.errorCode;
        p.hear(close, 1010);
        p.hear(named(ZOO, -1, 'auth'), 1200);
        for (let t = 2000; t <= 10000; t += 1000) p.tick(t);
        assert.deepEqual([p.s.refused, p.s.failed, sent(p)], [false, false, []], String(code));
    }
});

test("an error other than a refusal heard as the frame turns goes with the rest of what the turn drops, whatever the closing report says", () => {
    for (const code of ['ump.spsrejectfailure', null]) {
        const p = playing(RICK);
        p.room(ZOO, 1000);
        p.hear(failure(5), 1005);
        p.hear(named(ZOO, -1, code), 1006);
        for (let t = 2000; t <= 10000; t += 1000) p.tick(t);
        assert.deepEqual([p.s.turn, p.s.failed, p.s.refused, sent(p)], [null, false, false, []], String(code));
    }
});

test("a refused video cued as the last video's error 5 comes inside the turn, its first reports naming it in error ahead of its 150: refused, said once at its counter, never stopped", () => {
    const p = playing(RICK);
    p.change(800, { playing: false, position_ms: 800 });
    p.room(REFUSED, 1000, { playing: false });
    assert.deepEqual(p.funcs().slice(-1), ['cueVideoById']);
    p.hear(failure(5), 1050);
    p.hear(named(REFUSED, 2, 'auth'), 1073);
    p.hear(named(REFUSED, -1, 'auth'), 1077);
    assert.deepEqual([p.s.turn, p.s.failed, p.s.refused], [null, false, false]);
    p.hear(failure(150), 1079);
    for (let t = 2000; t <= 5000; t += 1000) p.tick(t);
    assert.deepEqual([p.s.refused, p.s.failed, sent(p)], [true, false, [unplayable(6)]]);
});

test('in a frame the page turned, a name whose error code is of another kind clears nothing: a refusal, the video named with errorCode 150, a number, then named "auth", is refused', () => {
    const p = turnedTo(REFUSED);
    p.hear(failure(150), 1200);
    p.hear(named(REFUSED, -1, 150), 1201);
    assert.deepEqual([p.s.refused, sent(p)], [false, []]);
    p.hear(named(REFUSED, -1, 'auth'), 1202);
    assert.deepEqual([p.s.refused, sent(p)], [true, [unplayable(5)]]);
});

test("stop-at-42s's recorded error 5 and the name after it stop a frame the page turned to its video once the name comes, not at the error alone; a frame never turned stops at the error", () => {
    const fx = stopAt42sChromium;
    const error = fx.messages.find((m) => m.data.event === 'onError');
    const after = fx.messages.find((m) => m.ms > error.ms && m.data.info?.videoData?.errorCode);
    assert.deepEqual([error.data.info, after.data.info.videoData.errorCode, after.ms - error.ms], [5, 'ump.spsrejectfailure', 3]);
    for (const turned of [true, false]) {
        const p = turned ? playing(RICK) : new Rules();
        p.room(fx.video, 5000);
        assert.equal(p.funcs().includes('loadVideoById'), turned);
        const failed = {};
        let tick = 6000;
        for (const m of fx.messages) {
            for (; tick <= m.ms; tick += 1000) p.tick(tick);
            p.hear(m.data, m.ms);
            if (m === error) failed.atTheError = p.s.failed;
            if (m === after) failed.atTheName = p.s.failed;
        }
        assert.deepEqual(failed, { atTheError: !turned, atTheName: true }, `turned ${turned}`);
        assert.deepEqual([p.s.refused, sent(p)], [false, []], `turned ${turned}`);
    }
});

test("a refused video's error that comes once the next video plays is forgotten: the next video's own error 5, named, stops its player and refuses nothing", () => {
    const p = playing(RICK);
    p.room(REFUSED, 1000);
    p.hear(named(REFUSED, 3), 1010);
    p.hear(named(REFUSED, -1), 1013);
    // Next again, before the refusal came.
    p.room(ZOO, 1100);
    p.hear(named(ZOO, 3), 1110);
    p.hear(named(ZOO, -1), 1114);
    p.hear(named(ZOO, 3), 1118);
    p.hear(named(ZOO, 1, null, { currentTime: 0.02, duration: 19.021 }), 1400);
    // Later than any recorded: after the zoo's last name with no error.
    p.hear(failure(150), 1420);
    for (let t = 2000; t <= 9000; t += 1000) {
        p.tick(t);
        p.hear(said('infoDelivery', { currentTime: (t - 1400) / 1000 }), t + 1);
    }
    p.hear(failure(5), 9300);
    p.hear(named(ZOO, -1, 'ump.spsrejectfailure', { currentTime: 7.9, duration: 19.021 }), 9301);
    assert.deepEqual([p.s.refused, p.s.failed, sent(p)], [false, true, []]);
});

test("two refused videos in a row, the first one's error crossing the second's load: the second is refused at its own counter, and the first not at the second's", () => {
    const p = playing(RICK);
    p.room(REFUSED, 1000);
    p.hear(named(REFUSED, 3), 1010);
    p.hear(named(REFUSED, 2), 1012);
    p.hear(named(REFUSED, -1), 1013);
    p.room(MISSING, 1130);
    p.hear(named(MISSING, 3), 1140);
    p.hear(failure(150), 1140);
    p.hear(named(MISSING, -1), 1140);
    p.hear(named(MISSING, 3), 1146);
    p.tick(2000);
    assert.deepEqual([p.s.refused, sent(p)], [false, []]);
    p.hear(failure(150), 2240);
    p.hear(named(MISSING, -1, 'auth'), 2240);
    assert.deepEqual([p.s.refused, sent(p)], [true, [unplayable(6)]]);
    assert.deepEqual(p.funcs(), ['loadVideoById', 'loadVideoById']);
});

test("the ID in a command is a video's ID by the page's own check, and the start a whole number of seconds from 0: any other makes the frame again, posting nothing", () => {
    for (const video of ['dQw4w9WgXc', 'dQw4w9WgXcQQ', 'dQw4w9WgXc/', '../../x?a=1', 'dQw4w9WgX"Q', 'javascript:', 7, ['dQw4w9WgXcQ']]) {
        const p = playing(RICK);
        p.room(video, 1000);
        assert.deepEqual([p.posts, p.s.turn, p.s.frame.key], [[], null, 2], JSON.stringify(video));
    }
    for (const position_ms of [NaN, undefined, 'soon', {}, Infinity, -4000, 1e300]) {
        for (const play of [true, false]) {
            const p = playing(RICK);
            p.room(ZOO, 1000, { position_ms, playing: play });
            assert.deepEqual([p.posts, p.s.turn, p.s.frame.key], [[], null, 2], `${String(position_ms)}, playing ${play}`);
        }
    }
    // A position in range is posted in whole seconds.
    const p = playing(RICK);
    p.room(ZOO, 1000, { position_ms: 4999, playing: false });
    assert.deepEqual(p.posts, [{ now: 1000, func: 'cueVideoById', args: [{ videoId: ZOO, startSeconds: 4 }] }]);
});

test('a turn no report closes in 5 s has the frame made again, and what the last video says meanwhile sends nothing; a second turn keeps the first one\'s 5 s', () => {
    let p = playing(RICK);
    p.room(ZOO, 2000);
    // The last video's end, its time, its name and an error, held.
    p.hear(named(RICK, 0, null, { currentTime: 213.061, duration: 213.061 }), 2002, true);
    p.hear(stateOnly(0), 2002, true);
    p.hear(said('infoDelivery', { currentTime: 213.061 }), 2003, true);
    p.hear(failure(150), 2004, true);
    p.hear(named(RICK, -1, 'auth'), 2004, true);
    p.hear(named(DEMO, 1, null, { currentTime: 3, duration: 1343.661 }), 2005, true);
    for (const t of [3000, 4000, 5000, 6000, 6999]) {
        p.tick(t);
        assert.deepEqual([p.s.frame.key, !!p.s.turn, p.s.lost], [1, true, false], String(t));
    }
    p.tick(7000);
    assert.deepEqual([p.s.frame.key, p.s.turn, p.s.answered], [2, null, false]);
    assert.deepEqual(p.funcs(), ['loadVideoById']);
    assert.deepEqual(p.sends, []);

    p = playing(RICK);
    p.room(ZOO, 2000);
    p.room(DEMO, 6000);
    assert.deepEqual([p.funcs(), p.s.frame.key], [['loadVideoById', 'loadVideoById'], 1]);
    p.tick(6999);
    assert.equal(p.s.frame.key, 1);
    p.tick(7000);
    assert.deepEqual([p.s.frame.key, p.s.turn], [2, null]);
    assert.deepEqual(p.sends, []);
});

test("two turns before the first is named are one frame: the second video's name closes the turn, and the first's reports are dropped", () => {
    const p = playing(RICK);
    p.room(REFUSED, 4240);
    p.room(ZOO, 4240);
    assert.deepEqual(p.posts.map((x) => [x.func, x.args[0].videoId]), [['loadVideoById', REFUSED], ['loadVideoById', ZOO]]);
    p.hear(named(REFUSED, 3), 4256, true);
    p.hear(named(REFUSED, 2), 4258, true);
    p.hear(stateOnly(2), 4258, true);
    p.hear(named(REFUSED, -1), 4259, true);
    assert.deepEqual([!!p.s.turn, p.s.state, p.s.lost], [true, null, false]);
    p.hear(named(ZOO, 3), 4261, true);
    assert.deepEqual([p.s.turn, p.s.state, p.s.matched, p.s.frame.key], [null, 3, true, 1]);
    // The first video's -1, dropped, didn't pass the loads: the zoo's 2 is
    // still theirs.
    p.hear(named(ZOO, 2), 4263, true);
    assert.deepEqual([p.s.own, p.s.act], [false, null]);
    p.hear(named(ZOO, -1), 4267, true);
    p.hear(named(ZOO, 3), 4272, true);
    p.hear(named(ZOO, 1, null, { currentTime: 0.02, duration: 19.021 }), 4610, true);
    for (let t = 5000; t <= 9000; t += 1000) p.tick(t);
    assert.deepEqual([p.s.state, p.s.length, p.s.own, p.s.frame.key], [1, 19021, false, 1]);
    assert.deepEqual(p.sends, []);
});

test("the room's play, pause or seek while the frame turns, and Catch up, wait for the next video's name, and the report that names it aligns the player to the room as it then stands", () => {
    const p = playing(RICK);
    p.room(ZOO, 1000);
    p.change(1050, { position_ms: 9000 });
    p.take({ t: 'catchUp' }, 1060);
    assert.deepEqual(p.funcs(), ['loadVideoById']);
    p.hear(named(ZOO, 3), 1080);
    assert.deepEqual(p.posts.slice(1), [{ now: 1080, func: 'seekTo', args: [9.03, true] }]);
    assert.deepEqual(p.sends, []);
});

test("a den that sends A, B and A again within one report's flight has the frame made again, and nothing sent", () => {
    const p = playing(RICK);
    p.hear(named(RICK, 1, null, { currentTime: 9.6, duration: 213.061 }), 10000, true);
    p.room(ZOO, 10000);
    p.room(RICK, 10002);
    // A report of Rick's from before either load, still in flight, closes
    // the second turn.
    p.hear(named(RICK, 1, null, { currentTime: 9.6, duration: 213.061 }), 10004, true);
    assert.equal(p.s.turn, null);
    // The zoo's: another video in the frame.
    p.hear(named(ZOO, 3), 10015, true);
    assert.deepEqual([p.s.frame.key, p.s.answered], [2, false]);
    for (let t = 11000; t <= 20000; t += 1000) p.tick(t);
    assert.deepEqual(p.sends, []);
    assert.deepEqual(p.funcs().filter((f) => LOADS.has(f)), ['loadVideoById', 'loadVideoById']);
});

test("a frame lost, stopped, refused or never answered isn't turned: it's made again", () => {
    const cases = {
        lost: () => {
            const p = new Rules();
            p.room(RICK, 0);
            p.hear(answer(DEMO, -1), 300);
            return p;
        },
        stopped: () => {
            const p = playing(RICK);
            p.hear(failure(5), 1000);
            return p;
        },
        refused: () => {
            const p = new Rules();
            p.room(REFUSED, 0);
            p.hear(answer(REFUSED, -1, 'auth'), 300);
            p.hear(failure(150), 300);
            return p;
        },
        'never answered': () => {
            const p = new Rules();
            p.room(RICK, 0);
            return p;
        },
    };
    for (const [what, made] of Object.entries(cases)) {
        const p = made();
        const key = p.s.frame.key;
        p.room(ZOO, 2000);
        assert.deepEqual([p.funcs().filter((f) => LOADS.has(f)), p.s.turn, p.s.frame.key, p.s.frame.id], [[], null, key + 1, ZOO], what);
    }
});

test("a 2 after a load's first -1 is the member's: held, an act from that report on, not half a second later", () => {
    const p = playing(RICK);
    p.room(ZOO, 1000);
    p.hear(named(ZOO, 3), 1010, true);
    const closed = p.s;
    p.hear(named(ZOO, 2), 1012, true);
    assert.deepEqual([p.s.own, p.s.act], [false, null]);
    p.hear(named(ZOO, -1), 1014, true);
    const fx = p.hear(named(ZOO, 2), 1020, true);
    assert.deepEqual(fx, [{ wake: SETTLE }]);
    assert.deepEqual([p.s.own, !!p.s.act], [true, true]);
    p.tick(1020 + SETTLE);
    assert.deepEqual(p.sends, [{ now: 1020 + SETTLE, t: 'watch.play', body: { counter: 5, playing: false }, act: true }]);
    // A state from before the -1 is as it was: its 2 is still the load's.
    const [kept] = step(closed, { t: 'heard', report: { state: 2 }, held: true }, 1020, 3);
    assert.deepEqual([kept.own, kept.act], [false, null]);
});

test("a load's 2 that comes a second late, the player's thread stalled, is still the load's echo before its -1, held or not; past 2 s it's the member's", () => {
    for (const held of [true, false]) {
        const p = playing(RICK);
        p.room(ZOO, 1000);
        p.hear(named(ZOO, 3), 1010, held);
        p.hear(named(ZOO, 2), 2000, held);
        assert.deepEqual([p.s.own, p.s.act], [false, null], `held ${held}`);
        p.hear(named(ZOO, -1), 2003, held);
        p.hear(named(ZOO, 3), 2008, held);
        p.hear(named(ZOO, 1, null, { currentTime: 0.02, duration: 19.021 }), 2300, held);
        for (let t = 3000; t <= 9000; t += 1000) p.tick(t);
        assert.deepEqual([p.s.own, p.s.act, p.sends], [false, null, []], `held ${held}`);
    }
    // Past the echo's 2 s, with no -1 yet, not held: the member's own.
    const p = playing(RICK);
    p.room(ZOO, 1000);
    p.hear(named(ZOO, 3), 1010);
    p.hear(named(ZOO, 2), 3001);
    assert.equal(p.s.own, true);
});

test("a load's 1 and 3 are its echo until it plays: the room paused 100 ms after a load, held, the load's -1, 3 and 1 still to come, sends nothing, and the judge pauses the player the load started", () => {
    const p = playing(RICK);
    p.room(ZOO, 1000);
    p.hear(named(ZOO, 3), 1011, true);
    p.hear(named(ZOO, 2), 1013, true);
    p.hear(named(ZOO, -1), 1015, true);
    p.hear(named(ZOO, 3), 1019, true);
    p.change(1100, { playing: false, position_ms: 100 });
    assert.deepEqual(p.funcs(), ['loadVideoById', 'pauseVideo']);
    p.hear(named(ZOO, -1, null, { currentTime: 0, duration: 19 }), 1150, true);
    p.hear(named(ZOO, 3, null, { currentTime: 0, duration: 19.021 }), 1330, true);
    p.hear(named(ZOO, 1, null, { currentTime: 0.02, duration: 19.021 }), 1375, true);
    for (let t = 2000; t <= 9000; t += 1000) p.tick(t);
    assert.deepEqual(p.sends, []);
    assert.ok(p.posts.some((x) => x.func === 'pauseVideo' && x.now > 1100 && x.now <= 6100), JSON.stringify(p.posts));
});

test("turn-fullscreen-webview's load from 13 s, whose 3 came 2,004 ms after it, the room paused as the player stood at the start's -1, or earlier at its 3: nothing posted to a player that isn't moving, the load's 3 and 1 its own, the judge pausing it within 5 s of its play, and nothing sent", () => {
    const load = fullWebview.sent.find((x) => x.data.func === 'loadVideoById' && x.data.args[0].startSeconds === 13);
    const three = fullWebview.messages.find((m) => m.ms > load.ms && m.data.info?.playerState === 3 && m.data.info.currentTime === 13);
    const play = fullWebview.messages.find((m) => m.ms > load.ms && m.data.info?.playerState === 1);
    assert.equal(three.ms - load.ms, 2004);
    for (const [after, posted] of [[500, 'pauseVideo'], [1950, undefined]]) {
        const what = `paused ${after} ms on`;
        const { log, at } = turns(fullWebview, { held: null, splice: { ms: load.ms + after, playing: false } });
        const pause = log.turns.find((x) => x.func === 'splice');
        assert.equal(pause.posted[0]?.func, posted, what);
        assert.ok(log.posts.some((x) => x.func === 'pauseVideo' && x.ms > play.ms && x.ms <= play.ms + 5000), what);
        assert.equal(at(play.ms + 5000).frame.key, at(load.ms).frame.key, what);
        assert.deepEqual(log.sends.filter((x) => x.ms > load.ms && x.ms < load.ms + 6000), [], what);
    }
});

// EDGE is a live stream's length, its edge, as turn-live-chromium's said.
const EDGE = 10551778.766;
const liveNamed = (playerState, isLive, more = {}) => named(LIVE, playerState, null, { videoData: { video_id: LIVE, isLive, errorCode: null }, ...more });

test("where the room pauses as a load stands at its 2 or -1, nothing is posted and the frame is kept: the load plays as its own, and the judge pauses it within 5 s of its play, a live video's too", () => {
    for (const [video, live] of [[ZOO, false], [LIVE, true]]) {
        for (const state of [2, -1]) {
            const what = `${video} at ${state}`;
            const as = (playerState, more) => (live ? liveNamed(playerState, true, more) : named(ZOO, playerState, null, more));
            const p = playing(RICK);
            p.room(video, 1000);
            p.hear(as(3), 1010);
            p.hear(as(2), 1012);
            if (state === -1) p.hear(as(-1), 1014);
            p.change(1100, { playing: false, position_ms: 100 });
            assert.deepEqual([p.funcs().slice(1), p.s.frame.key], [[], 1], what);
            p.hear(as(3, live ? { currentTime: EDGE, duration: EDGE } : {}), 1300);
            p.hear(as(1, live ? { currentTime: EDGE, duration: EDGE } : { currentTime: 0.02, duration: 19.021 }), 1350);
            for (let t = 2000; t <= 7000; t += 1000) p.tick(t);
            assert.ok(p.posts.some((x) => x.func === 'pauseVideo' && x.now > 1350 && x.now <= 6350), `${what}: ${JSON.stringify(p.posts)}`);
            assert.deepEqual([p.sends, p.s.frame.key, p.s.own], [[], 1, false], what);
        }
    }
});

test("the room paused mid-load: the load plays as its own, the judge pauses it within 5 s of its play, and the member's play after that is an act", () => {
    const p = playing(RICK);
    p.room(ZOO, 1000);
    p.hear(named(ZOO, 3), 1010, true);
    p.hear(named(ZOO, 2), 1012, true);
    p.hear(named(ZOO, -1), 1014, true);
    p.change(1100, { playing: false, position_ms: 100 });
    assert.deepEqual(p.funcs(), ['loadVideoById']);
    p.hear(named(ZOO, 3), 1300, true);
    p.hear(named(ZOO, 1, null, { currentTime: 0.02, duration: 19.021 }), 1350, true);
    assert.deepEqual([p.s.own, p.s.act], [false, null]);
    p.tick(2000);
    assert.deepEqual(p.funcs().slice(1), ['pauseVideo']);
    p.hear(named(ZOO, 2, null, { currentTime: 0.67, duration: 19.021 }), 2010, true);
    for (const t of [3000, 4000, 5000]) p.tick(t);
    // The member's play: an act.
    p.hear(named(ZOO, 3, null, { currentTime: 0.67, duration: 19.021 }), 6000, true);
    p.hear(named(ZOO, 1, null, { currentTime: 0.67, duration: 19.021 }), 6100, true);
    p.tick(6100 + SETTLE);
    assert.deepEqual(p.sends, [{ now: 6100 + SETTLE, t: 'watch.play', body: { counter: 6, playing: true }, act: true }]);
});

test("a live stream the room paused mid-load is paused by the judge once it plays, whether the member played it or the player dropped the page's pause, and the member's play after that is an act", () => {
    // The stream's load, as turn-live-chromium's came: named not yet live.
    const loaded = (held) => {
        const p = playing(RICK);
        p.room(LIVE, 1000);
        p.hear(liveNamed(3, false), 1012, held);
        p.hear(liveNamed(2, false), 1016, held);
        p.hear(liveNamed(-1, false), 1018, held);
        p.hear(liveNamed(3, false), 1024, held);
        p.change(1100, { playing: false, position_ms: 100 });
        assert.deepEqual(p.funcs(), ['loadVideoById', 'pauseVideo']);
        return p;
    };
    const edge = (more = {}) => ({ currentTime: EDGE, duration: EDGE, ...more });
    // The player paused; the member plays it in the frame, 3 s on.
    let p = loaded(true);
    p.hear(liveNamed(2, false), 1120, true);
    p.hear(liveNamed(-1, true), 1282, true);
    p.hear(liveNamed(3, true, edge()), 4000, true);
    p.hear(liveNamed(1, true, edge()), 4100, true);
    for (let t = 5000; t <= 9000; t += 1000) p.tick(t);
    assert.ok(p.posts.some((x) => x.func === 'pauseVideo' && x.now > 4100 && x.now <= 9100), JSON.stringify(p.posts));
    p.hear(liveNamed(2, true, edge({ currentTime: EDGE + 1 })), 9200, true);
    p.hear(liveNamed(3, true, edge({ currentTime: EDGE + 1 })), 12000, true);
    p.hear(liveNamed(1, true, edge({ currentTime: EDGE + 1 })), 12100, true);
    p.tick(12100 + SETTLE);
    assert.deepEqual(p.sends, [{ now: 12100 + SETTLE, t: 'watch.play', body: { counter: 6, playing: true }, act: true }]);
    // The player drops the page's pause and plays on.
    p = loaded(false);
    p.hear(liveNamed(-1, true), 1282);
    p.hear(liveNamed(3, true, edge()), 1386);
    p.hear(liveNamed(1, true, edge()), 1415);
    for (let t = 2000; t <= 7000; t += 1000) p.tick(t);
    assert.ok(p.posts.some((x) => x.func === 'pauseVideo' && x.now > 1415 && x.now <= 6415), JSON.stringify(p.posts));
    assert.deepEqual([p.sends, p.s.own], [[], false]);
});

test("an autoplay refused outlasts a turn: one heard before it is still told after, and one heard while the frame turns is kept, until the player plays", () => {
    // Before the turn.
    let p = new Rules();
    p.room(RICK, 0);
    p.hear(answer(RICK, 5, null, { duration: 214 }), 300);
    p.hear(said('onAutoplayBlocked', null), 301);
    assert.equal(p.s.blocked, true);
    p.room(ZOO, 2000);
    assert.deepEqual(p.funcs(), ['loadVideoById']);
    p.hear(named(ZOO, 3), 2017);
    p.hear(named(ZOO, -1), 2022);
    for (let t = 3000; t <= 10000; t += 1000) p.tick(t);
    assert.deepEqual([p.s.blocked, p.s.started], [true, false]);
    // While the frame turns.
    p = playing(RICK);
    p.room(ZOO, 2000);
    p.hear(said('onAutoplayBlocked', null), 2010);
    assert.deepEqual([!!p.s.turn, p.s.blocked], [true, true]);
    p.hear(named(ZOO, 3), 2017);
    p.hear(named(ZOO, -1), 2022);
    for (let t = 3000; t <= 10000; t += 1000) p.tick(t);
    assert.deepEqual([p.s.blocked, p.s.started], [true, false]);
    // Until it plays.
    p.hear(named(ZOO, 1, null, { currentTime: 0.02, duration: 19.021 }), 10500);
    assert.deepEqual([p.s.blocked, p.s.started], [false, true]);
});

test("a load the browser refuses to start won't play by itself, so the member's play there is theirs: in a room paused since, held, an act, a minute on", () => {
    let p = new Rules();
    p.room(RICK, 0);
    p.hear(answer(RICK, 5, null, { duration: 214 }), 300);
    p.hear(said('onAutoplayBlocked', null), 301);
    p.room(ZOO, 20000);
    assert.deepEqual(p.funcs(), ['loadVideoById']);
    p.hear(named(ZOO, 3), 20017);
    p.hear(named(ZOO, -1), 20022);
    // A load refused before the turn says nothing of this one, which a
    // click on the page since may let play.
    assert.equal(p.s.loading, true);
    p.hear(said('onAutoplayBlocked', null), 20030);
    assert.equal(p.s.loading, false);
    p.change(21500, { playing: false, position_ms: 1500 });
    for (let t = 22000; t <= 90000; t += 1000) p.tick(t);
    assert.deepEqual([p.funcs(), p.sends], [['loadVideoById'], []]);
    // The member's click on YouTube's play.
    p.hear(named(ZOO, 3, null, { currentTime: 0, duration: 19.021 }), 90100, true);
    p.hear(named(ZOO, 1, null, { currentTime: 0.02, duration: 19.021 }), 90300, true);
    p.tick(90300 + SETTLE);
    assert.deepEqual(p.sends, [{ now: 90300 + SETTLE, t: 'watch.play', body: { counter: 6, playing: true }, act: true }]);
    for (let t = 91000; t <= 97000; t += 1000) p.tick(t);
    assert.deepEqual(p.funcs(), ['loadVideoById'], 'the judge leaves their play');
    // A refusal heard while the frame turns: the same.
    p = playing(RICK);
    p.room(ZOO, 2000);
    p.hear(said('onAutoplayBlocked', null), 2010);
    p.hear(named(ZOO, 3), 2017);
    p.hear(named(ZOO, -1), 2022);
    assert.deepEqual([p.s.blocked, p.s.loading], [true, false]);
});

test("the room's play reaching a cue before its first name is posted at the report that closes the turn, where the record's driver posted it, and the player plays, following, with nothing sent", () => {
    for (const fx of [cuenameChromium, cuenameFirefox]) {
        for (const held of [false, true]) {
            const { log, at } = turns(fx, { held });
            const cues = log.turns.filter((t) => t.func === 'cueVideoById');
            assert.equal(cues.length, 4, name(fx));
            for (const t of cues) {
                const what = `${name(fx)}, held ${held}, the cue at ${t.ms}`;
                assert.deepEqual(t.posted.map((x) => x.func), ['cueVideoById'], what);
                // The room plays at the cue's first name, ahead of it.
                const first = fx.messages.find((m) => m.ms > t.ms && m.data.info?.videoData?.video_id === ZOO);
                const play = log.turns.find((x) => x.ms > t.ms);
                assert.deepEqual([play.func, play.ms, play.posted], ['playVideo', first.ms, []], what);
                assert.deepEqual(log.posts.filter((x) => x.ms > t.ms && x.ms <= first.ms).map((x) => x.func), ['playVideo'], what);
                const next = log.turns.find((x) => x.ms > play.ms);
                const s = at(next.ms - 1);
                assert.deepEqual([s.video, s.state, s.started, s.own, s.behind, s.frame.key], [ZOO, 1, true, false, false, t.key], what);
            }
            assert.deepEqual(log.sends, [], name(fx));
        }
    }
});

test("a paused room sought as its next video is cued, the cue's closing report a 2 it passes through, has the frame made again where the room stands, with no seek", () => {
    const p = playing(RICK);
    p.change(800, { playing: false, position_ms: 800 });
    p.room(ZOO, 1000, { playing: false, position_ms: 4000 });
    assert.deepEqual(p.funcs(), ['pauseVideo', 'cueVideoById']);
    p.change(1100, { position_ms: 12000 });
    p.hear(named(ZOO, 2, null, { currentTime: 4, duration: 19 }), 1145, true);
    assert.deepEqual([p.s.frame.key, p.s.frame.start, p.s.frame.play], [2, 12, false]);
    assert.deepEqual(p.funcs(), ['pauseVideo', 'cueVideoById']);
});

// A frame that started late into its video answers with that time, and a
// turn within a second of the answer brings reports at time 0: the late
// handshake's backlog rule mustn't take them for the frame's backlog.
test("a turn within a second of the frame's first answer isn't read as a late handshake's backlog", () => {
    const frame = {};
    const room = (video, counter, more) => ({ channel_id: '2', counter, playing: true, position_ms: 0, queue: [{ id: String(counter), video, by: '1' }], viewers: ['1'], at: 0, ...more });
    const info = (ev, playerState, currentTime, duration, video) => ({ event: ev, info: { playerState, currentTime, duration, videoData: { video_id: video, isLive: false } }, channel: 'widget', id: 1 });
    let [s] = step(following(), { t: 'room', room: room(ZOO, 4, { position_ms: 13000, at: 1000 }) }, 1000, 3);
    const hear = (data, now) => {
        const [next, fx] = step(s, { t: 'heard', report: readMessage(event(data, frame), frame, s.video), held: true }, now, 3);
        s = next;
        return fx;
    };
    hear(info('initialDelivery', 1, 13.2, 19.021, ZOO), 1500);
    assert.equal(s.answered, true);
    const [after, fx] = step(s, { t: 'room', room: room(RICK, 5, { at: 1800 }) }, 1800, 3);
    s = after;
    assert.deepEqual(fx, [{ post: { func: 'loadVideoById', args: [{ videoId: RICK, startSeconds: 0 }] } }]);
    hear(info('infoDelivery', 3, 0, 0, RICK), 1815);
    assert.equal(s.turn, null);
    assert.equal(s.matched, true);
    assert.equal(s.state, 3);
    assert.deepEqual(hear(info('infoDelivery', 2, 0, 0, RICK), 1818).filter((e) => e.send), []);
    assert.equal(s.own, false);
});

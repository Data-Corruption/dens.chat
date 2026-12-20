// The room's fullscreen spike: the rules of room.patch, played through on
// the spike's records (internal/ui/test/testdata/player/turn-*.json), as
// room.test.js plays M28's. Each record is one frame the driver turned
// from video to video by a command; here the den's room changes at each
// command's ms, and the rules are to post that command themselves, take
// the frame's reports as they came, and send the den nothing a video's own
// end or refusal doesn't call for. Run by test.sh, on a tree with
// room.patch applied. Spike code.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SPIKE, YOUTUBE, following, readMessage, roomPosition, step } from '../../internal/ui/src/voice/room.js';
import crossChromium from '../../internal/ui/test/testdata/player/turn-cross-chromium.json';
import crossFirefox from '../../internal/ui/test/testdata/player/turn-cross-firefox.json';
import crossWebview from '../../internal/ui/test/testdata/player/turn-cross-webview.json';
import endedChromium from '../../internal/ui/test/testdata/player/turn-ended-chromium.json';
import endedFirefox from '../../internal/ui/test/testdata/player/turn-ended-firefox.json';
import endedWebview from '../../internal/ui/test/testdata/player/turn-ended-webview.json';
import fullChromium from '../../internal/ui/test/testdata/player/turn-fullscreen-chromium.json';
import fullFirefox from '../../internal/ui/test/testdata/player/turn-fullscreen-firefox.json';
import fullWebview from '../../internal/ui/test/testdata/player/turn-fullscreen-webview.json';
import liveChromium from '../../internal/ui/test/testdata/player/turn-live-chromium.json';
import liveFirefox from '../../internal/ui/test/testdata/player/turn-live-firefox.json';
import liveWebview from '../../internal/ui/test/testdata/player/turn-live-webview.json';
import midChromium from '../../internal/ui/test/testdata/player/turn-midplay-chromium.json';
import midFirefox from '../../internal/ui/test/testdata/player/turn-midplay-firefox.json';
import midWebview from '../../internal/ui/test/testdata/player/turn-midplay-webview.json';
import pausedChromium from '../../internal/ui/test/testdata/player/turn-paused-chromium.json';
import pausedFirefox from '../../internal/ui/test/testdata/player/turn-paused-firefox.json';
import pausedWebview from '../../internal/ui/test/testdata/player/turn-paused-webview.json';
import refusedChromium from '../../internal/ui/test/testdata/player/turn-refused-chromium.json';
import refusedFirefox from '../../internal/ui/test/testdata/player/turn-refused-firefox.json';
import refusedWebview from '../../internal/ui/test/testdata/player/turn-refused-webview.json';
import roomChromium from '../../internal/ui/test/testdata/player/turn-room-chromium.json';
import roomFirefox from '../../internal/ui/test/testdata/player/turn-room-firefox.json';
import sameChromium from '../../internal/ui/test/testdata/player/turn-same-chromium.json';
import sameFirefox from '../../internal/ui/test/testdata/player/turn-same-firefox.json';
import sameWebview from '../../internal/ui/test/testdata/player/turn-same-webview.json';

const RICK = 'dQw4w9WgXcQ';
const ZOO = 'jNQXAC9IVRw';
const DEMO = 'M7lc1UVf-VE';
const REFUSED = 'MeJVWBSsPAY';
const MISSING = 'aaaaaaaaaaa';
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
// themselves hears no more of them; a tick comes every second, and where
// the rules ask to be woken. held says whether each report came with the
// frame holding the focus: the record's own stamp unless given.
function turns(fx, { tol = 3, held = null, until = Infinity } = {}) {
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
    let s = following();
    let room = null;
    let counter = 3;
    const log = { sends: [], posts: [], turns: [], states: [] };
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
        else if (it.fresh) {
            if (room) {
                room = { ...room, counter: ++counter, queue: [], playing: false, position_ms: 0, at: it.ms };
                take({ t: 'room', room }, it.ms);
            }
            room = { channel_id: '2', counter: ++counter, playing: it.fresh.playing, position_ms: it.fresh.start * 1000, queue: entry(it.fresh.video), viewers: ['1'], at: it.ms };
            take({ t: 'room', room }, it.ms);
            windows.push(windowOf(s));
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
        } else {
            const source = windows[recorded.indexOf(it.m.frame)];
            const report = readMessage(event(it.m.data, source), windowOf(s), s.video);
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
    fullscreen: [fullChromium, fullFirefox, fullWebview],
};
const name = (fx) => `${fx.scenario} in ${fx.browser}`;
// How far a record is the rules' own. The crossing's records end with
// loads of the zoo into its own player, which the rules never make. And
// past a refusal the rules make a new frame, the page having drawn its
// line in the refused one's place, where the record's driver kept its one
// frame: a refused record is the rules' as far as the load after its
// first refusal.
const before = (fx) => {
    const loads = fx.sent.filter((x) => LOADS.has(x.data.func));
    if (fx.scenario === 'turn-refused') return { until: loads[2].ms - 1 };
    const same = loads.find((x, i) => i > 0 && x.data.args[0].videoId === loads[i - 1].data.args[0].videoId);
    return same ? { until: loads[loads.indexOf(same) - 1].ms - 1 } : {};
};

test('the rules post the load or the cue the record was made with, to the frame they have, and each turn ends at a report naming the next video', () => {
    for (const fx of Object.values(ALL).flat()) {
        const { log, at } = turns(fx, before(fx));
        const loads = log.turns.filter((t) => LOADS.has(t.func));
        assert.ok(loads.length > 0, name(fx));
        for (const t of loads) {
            const what = `${name(fx)}, ${t.func} ${t.args[0].videoId} at ${t.ms}`;
            // A frame that showed its failure's line is gone from the
            // page, so the next video's is made again; any other is kept.
            if (t.before.refused || t.before.failed) {
                assert.equal(t.key, t.before.key + 1, what);
                continue;
            }
            assert.deepEqual(t.posted, [{ func: t.func, args: [{ videoId: t.args[0].videoId, startSeconds: t.args[0].startSeconds || 0 }] }], what);
            assert.equal(t.key, t.before.key, what);
            assert.ok(at(t.ms).turn, what);
            // Within a second and a half the player has named the next
            // video, which ends the turn; the spike's slowest took 157 ms.
            const after = at(t.ms + 1500);
            assert.equal(after.turn, null, what);
            assert.equal(after.matched, true, what);
            assert.equal(after.lost, false, what);
        }
    }
});

test("no report of one video ends, moves or refuses the next: with every report held, the den hears an end only once the room's clock reaches its video's length, and a refusal only of a refused video", () => {
    for (const fx of Object.values(ALL).flat()) {
        // The fullscreen records hold a click on the video, a member's act.
        for (const held of fx.scenario === 'fork' ? [null] : [false, true]) {
            const { log } = turns(fx, { held, ...before(fx) });
            for (const x of log.sends) {
                if (fx.scenario === 'fork' && x.act) continue;
                assert.ok(called(x), `${name(fx)}, held ${held}: ${x.t} ${JSON.stringify(x.body)} at ${x.ms}, the room's ${x.video} at ${Math.round(x.position)} ms`);
            }
        }
    }
});

test("after a turn the player stands with the room: started, following, with the next video's length and live flag and none of the last's", () => {
    for (const fx of [...ALL.midplay, ...ALL.ended, ...ALL.cross, ...ALL.live, ...ALL.fullscreen]) {
        const { log, at } = turns(fx, { held: fx.scenario === 'fork' ? null : true, ...before(fx) });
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

test('without the drop, the same crossing reads as another video in the frame, and the player as stopped', () => {
    SPIKE.drop = false;
    try {
        const { log, at } = turns(crossChromium, { held: true });
        const t = log.turns.find((x) => x.video === RICK && crossChromium.messages.some((m) => m.ms > x.ms && m.ms < x.ms + 60 && m.data.info?.playerState === 0));
        const s = at(t.ms + 2000);
        assert.equal(s.lost, true);
        assert.equal(s.failed, true);
    } finally {
        SPIKE.drop = true;
    }
});

test("without the load's echo, the pause a load passes through reads as the member's own, in each browser", () => {
    for (const fx of ALL.midplay) {
        for (const echo of [true, false]) {
            SPIKE.echo = echo;
            try {
                const { log, at } = turns(fx, { held: false });
                const t = log.turns[1];
                // Read 600 ms on: a departure not the member's act stays
                // their own until the room's next change.
                assert.equal(at(t.ms + 600).own, !echo, `${name(fx)}, echo ${echo}`);
            } finally {
                SPIKE.echo = true;
            }
        }
    }
});

test("a paused room's next video is cued, and plays on the room's play", () => {
    for (const fx of ALL.paused) {
        const { log, at } = turns(fx, { held: true });
        const cues = log.turns.filter((t) => t.func === 'cueVideoById');
        assert.equal(cues.length, 2, name(fx));
        for (const t of cues) {
            const what = `${name(fx)}, ${t.args[0].videoId} at ${t.ms}`;
            const s = at(t.ms + 2000);
            assert.equal(s.state, 5, what);
            assert.equal(s.turn, null, what);
            assert.equal(s.own, false, what);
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

test('a refused video loaded into the frame is refused at its own counter, after it is named, and the frame is made again for the video after', () => {
    for (const fx of ALL.refused) {
        const { log, at } = turns(fx, { held: true, ...before(fx) });
        const [refused, next] = log.turns;
        assert.equal(refused.video, REFUSED, name(fx));
        assert.deepEqual(refused.posted.map((p) => p.func), ['loadVideoById'], name(fx));
        // YouTube's error comes after the player names the video: 147 to
        // 276 ms after the load.
        const error = fx.messages.find((m) => m.ms > refused.ms && m.data.event === 'onError');
        assert.equal(error.data.info, 150, name(fx));
        assert.equal(at(error.ms - 1).turn, null, name(fx));
        assert.equal(at(error.ms - 1).matched, true, name(fx));
        const said = log.sends.filter((x) => x.t === 'watch.unplayable');
        assert.deepEqual(said.map((x) => [x.ms, x.body.counter]), [[error.ms, refused.counter]], name(fx));
        assert.deepEqual(log.sends.filter((x) => x.t !== 'watch.unplayable'), [], name(fx));
        // The video after: a new frame, the refused one's place being the
        // page's line.
        assert.deepEqual(next.posted, [], name(fx));
        assert.equal(next.key, refused.key + 1, name(fx));
    }
});

// The same video queued again is not a load: the room's first video is
// the same, so the rules seek its player back and play it, as they do
// today. With the turn keyed on the queue's entry instead, the load's
// first reports name the video the last ones did.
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

test('keyed on the entry, a load of the same video ends its turn on the last one\'s end, where they cross', () => {
    SPIKE.entry = true;
    try {
        const { log, at } = turns(crossChromium, { held: false });
        const t = log.turns.find((x) => x.video === ZOO && x.before.video === ZOO && crossChromium.messages.some((m) => m.ms > x.ms && m.ms < x.ms + 60 && m.data.info?.playerState === 0));
        assert.ok(t);
        assert.deepEqual(t.posted.map((p) => p.func), ['loadVideoById']);
        const stale = crossChromium.messages.find((m) => m.ms > t.ms && m.data.info?.playerState === 0);
        // The stale end names the room's video, so it ends the turn, and
        // the load's own reports then read as a play from an end.
        const s = at(stale.ms);
        assert.equal(s.turn, null);
        assert.equal(s.state, 0);
        assert.equal(at(t.ms + 600).own, true);
    } finally {
        SPIKE.entry = false;
    }
});

// The page's own record, the rooms it took, the reports it heard and the
// ticks it made, gives what the page sent and posted, send for send: the
// member's two clicks, the last video's end, and a load or a cue at each
// new first video.
test("the page's record of a room through four turns, replayed, sends what the page sent", () => {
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

// A frame that started late into its video answers with that time, and a
// turn within a second of the answer brings reports at time 0: the late
// handshake's backlog rule mustn't take them for the frame's queue.
test("a turn within a second of the frame's first answer isn't read as a late handshake's backlog", () => {
    const frame = {};
    const room = (video, counter, more) => ({ channel_id: '2', counter, playing: true, position_ms: 0, queue: [{ id: String(counter), video, by: '1' }], viewers: ['1'], at: 0, ...more });
    const info = (event, playerState, currentTime, duration, video) => ({ event, info: { playerState, currentTime, duration, videoData: { video_id: video, isLive: false } }, channel: 'widget', id: 1 });
    let [s] = step(following(), { t: 'room', room: room(ZOO, 4, { position_ms: 13000, at: 1000 }) }, 1000, 3);
    const hear = (data, now) => {
        const [next, fx] = step(s, { t: 'heard', report: readMessage(event(data, frame), frame, s.video), held: true }, now, 3);
        s = next;
        return fx;
    };
    hear(info('initialDelivery', 1, 13.2, 19.021, ZOO), 1500);
    assert.equal(s.answered, true);
    const [turned, fx] = step(s, { t: 'room', room: room(RICK, 5, { at: 1800 }) }, 1800, 3);
    s = turned;
    assert.deepEqual(fx, [{ post: { func: 'loadVideoById', args: [{ videoId: RICK, startSeconds: 0 }] } }]);
    hear(info('infoDelivery', 3, 0, 0, RICK), 1815);
    assert.equal(s.turn, null);
    assert.equal(s.matched, true);
    assert.equal(s.state, 3);
    assert.deepEqual(hear(info('infoDelivery', 2, 0, 0, RICK), 1818).filter((e) => e.send), []);
    assert.equal(s.own, false);
});

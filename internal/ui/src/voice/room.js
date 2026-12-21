// The room's rules: where the room stands, who may change it, and how this
// page's player follows it. Pure, so the page's tests play the spike's
// recorded reports through it: nothing here reads a clock or touches the
// page, and roomplayer.jsx carries out what they return.

import { videoID } from '../chat/videoid.js';

// TOLERANCES are the member's choices of how far their player may stray
// from the room before it's sought back, in seconds.
export const TOLERANCES = [2, 3, 10];

// roomPosition is where the room's first video stands at now, a
// performance.now() reading, in milliseconds.
export function roomPosition(room, now) {
    if (!room) return 0;
    return room.position_ms + (room.playing ? Math.max(0, now - room.at) : 0);
}

// mayChange says whether the member may change the room, by den, the
// call's den as voice.js keeps it: everyone in the call, or staff alone
// while staff have it; never a member staff muted, as they share nothing.
export function mayChange(room, den) {
    if (!room || !den?.me) return false;
    const call = (den.calls || []).find((c) => c.channel_id === room.channel_id);
    const me = call?.members?.find((m) => m.id === den.me);
    if (!me || me.staff_muted) return false;
    return !room.staff_controls || den.role === 'owner' || den.role === 'moderator';
}

// The browser keeps the member's tolerance as its number of seconds; a
// browser with none, as v1.20.0's, or with anything else, reads 3.
const TOLERANCE = 'DENS_WATCH_TOLERANCE';
const DEFAULT_TOLERANCE = 3;

export function tolerance() {
    let kept = '';
    try {
        kept = localStorage.getItem(TOLERANCE) || '';
    } catch {
        // Storage can be unavailable; the default stands in.
    }
    const n = Number(kept);
    return TOLERANCES.includes(n) && String(n) === kept ? n : DEFAULT_TOLERANCE;
}

// setTolerance keeps the member's choice, and says whether it was one.
export function setTolerance(seconds) {
    if (!TOLERANCES.includes(seconds)) return false;
    try {
        localStorage.setItem(TOLERANCE, String(seconds));
    } catch {
        return false;
    }
    return true;
}

// The frame's messages -------------------------------------------------

// YOUTUBE is the origin of the room's frame, the one whose messages the
// page reads, and where it posts its commands.
export const YOUTUBE = 'https://www.youtube-nocookie.com';

// MAX_MESSAGE bounds a message's data, in characters: the player's first
// report, the largest the page reads, came to 3 KB in the spike, and its
// captions' list, which the page reads nothing of, to 13 KB.
export const MAX_MESSAGE = 32 * 1024;

// A time or a length past ten billion seconds is no video's: the spike's
// live stream, which counts its age, stood at ten million.
const MAX_SECONDS = 1e10;
const STATES = new Set([-1, 0, 1, 2, 3, 5]);

// REFUSALS are YouTube's refusals of a video to a player: not found, and
// not to be played here. Any other error is the player's own.
const REFUSALS = [100, 101, 150];

const has = (o, k) => Object.hasOwn(o, k);
const plain = (x) => typeof x === 'object' && x !== null && !Array.isArray(x);
const seconds = (x) => typeof x === 'number' && Number.isFinite(x) && x >= 0 && x <= MAX_SECONDS;

// readMessage reads ev, a message the page's window heard, as one of the
// room's frame's, whose window is source and whose video should be video,
// the room's first: null where it isn't that frame's, or isn't as its
// player sends. Otherwise it says what the rules read and nothing else:
// first for the player's first report; time and length, in seconds; state;
// error; blocked, for an autoplay refused; live; matched or other, as the
// video the player names is the room's or another; and errored or clean,
// where it says the video it names has an error or has none.
export function readMessage(ev, source, video) {
    if (!ev || !source || ev.source !== source || ev.origin !== YOUTUBE) return null;
    if (typeof ev.data !== 'string' || ev.data.length > MAX_MESSAGE) return null;
    let data;
    try {
        data = JSON.parse(ev.data);
    } catch {
        return null;
    }
    if (!plain(data) || typeof data.event !== 'string') return null;
    const info = data.info;
    switch (data.event) {
        case 'initialDelivery':
        case 'infoDelivery':
            return plain(info) ? delivery(info, video, data.event === 'initialDelivery') : null;
        case 'onStateChange':
            return STATES.has(info) ? { state: info } : null;
        case 'onError':
            return Number.isSafeInteger(info) ? { error: info } : null;
        case 'onAutoplayBlocked':
            return { blocked: true };
        default:
            // The player's answer, or what the page reads nothing of.
            return {};
    }
}

function delivery(info, video, first) {
    const r = first ? { first } : {};
    if (has(info, 'currentTime')) {
        if (!seconds(info.currentTime)) return null;
        r.time = info.currentTime;
    }
    if (has(info, 'duration')) {
        if (!seconds(info.duration)) return null;
        r.length = info.duration;
    }
    if (has(info, 'playerState')) {
        if (!STATES.has(info.playerState)) return null;
        r.state = info.playerState;
    }
    if (has(info, 'videoData')) {
        const v = info.videoData;
        if (!plain(v)) return null;
        if (has(v, 'video_id')) {
            if (typeof v.video_id !== 'string') return null;
            // No ID names no video.
            if (v.video_id === video) r.matched = true;
            else if (v.video_id) r.other = true;
        }
        if (has(v, 'isLive')) {
            if (typeof v.isLive !== 'boolean') return null;
            r.live = v.isLive;
        }
        // The player sends null for a video with no error, and YouTube's
        // code, as "auth" for a refusal, for one with an error. Anything
        // else says neither, so a kind YouTube changed costs no report.
        if (typeof v.errorCode === 'string' && v.errorCode) r.errored = true;
        else if (v.errorCode === null || v.errorCode === '') r.clean = true;
    }
    return r;
}

// Following the room ---------------------------------------------------

// ECHO is how long after a command a report of what it asked for is taken
// as its echo: Firefox's player played on 1.86 s after a seek. A time at a
// seek's target, as the clock has run on from it, is its echo for SOUGHT,
// since the player's old time can cross it first.
const ECHO = 2000;
const SOUGHT = 5000;
// JUMP, in seconds: a time further than this behind the last report, or
// ahead of where the clock would have it, is a seek; within it, a report's
// own jitter, and slower than the clock is buffering.
const JUMP = 1;
// JUDGE is the judge's pace, the wait after the page's own seek, and how
// often an end or a refusal is said again while it holds.
const JUDGE = 5000;
// CORRECTIONS is how many the judge makes after the room's last change, or
// the member's catch up, before it leaves the player behind.
const CORRECTIONS = 2;
// BURST is how soon after its answer a player's backlog comes, from a late
// handshake: 2,000 reports came within 4 ms in the spike.
const BURST = 1000;
// MAX_POSITION is the den's bound on a position, in milliseconds.
const MAX_POSITION = 1e10;
// SETTLE is how long a member's act in the frame waits, with no new state
// or jump, before it goes: a seek can pass through a pause, and a held key
// jumps every 60 to 100 ms.
export const SETTLE = 500;
// SEEK, in seconds: a member's jump in the frame further than this from the
// room is a seek for the room, whatever their tolerance.
const SEEK = 2;
const TIMED = new Set([1, 2, 3]);
// LOADS are the commands that turn the frame to another video.
const LOADS = new Set(['loadVideoById', 'cueVideoById']);
// TURN is how long a frame the page turned to the room's next video has
// to name it before it's made again: recorded players named it 4 to 48 ms
// after a load and 65 to 243 ms after a cue.
const TURN = 5000;

// following is a player's state before the room comes.
export function following() {
    return {
        // The room as the den last said, and its first video, the frame's.
        room: null,
        video: '',
        // The frame to draw, { key, id, start, play, counter }: the video
        // and start it was made with or last turned to, and the room's
        // counter then. Made again whenever its key changes; null for an
        // empty room.
        frame: null,
        key: 0,
        // What the frames said of the video: that it's live, and its length
        // in milliseconds.
        live: false,
        length: 0,
        // The member's own way, the judge's giving up, and its count.
        own: false,
        behind: false,
        corrections: 0,
        judged: -Infinity,
        sought: -Infinity,
        // The last end and refusal said, { counter, at }.
        ended: null,
        unplayable: null,
        // A member's act in the frame, settling: { counter, last, state,
        // jumped }, as it departed; the play or pause it leaves for the den's
        // answer to its seek, { after, position, playing }; and when the last
        // went.
        act: null,
        then: null,
        actedAt: -Infinity,
        // The frame turning to the room's next video, until a report names
        // it: { at }, when the first of its turns was posted, and refusal,
        // where a refusal was heard since, kept for that report.
        turn: null,
        // Whether the frame has been turned since it was made, and whether
        // its player has played since.
        turned: false,
        played: false,
        ...framed(),
    };
}

// framed is what a frame's player has said, which a frame made again or
// turned hasn't.
function framed() {
    return {
        answered: false,
        answerAt: 0,
        answerTime: null,
        lost: false,
        state: null,
        time: null,
        timeAt: 0,
        started: false,
        matched: false,
        // In a frame turned, an error counts once the player has both sent
        // it (refusal, or failure for any other) and named the room's
        // video as having an error (inError), in either order. A report
        // naming that video as having none clears all three, and one of it
        // playing the refusal: an error names no video, and can be the last
        // one's.
        refusal: false,
        failure: false,
        inError: false,
        refused: false,
        failed: false,
        blocked: false,
        edged: false,
        // A load posted whose player hasn't played since, nor been refused
        // its start: its 1 and 3 are its echo, however late.
        loading: false,
        echoes: [],
        // The longest length the frame reported, in milliseconds.
        longest: 0,
    };
}

// step takes a player's state s on by one event, at now, a performance.now()
// reading, with the member's tolerance, tol, in seconds. It returns the
// state after and what the page then does, each a command posted to the
// frame, { post: { func, args } }; a frame sent to the den,
// { send: { t, body } }, marked act where it's the member's act in the
// frame; or a tick wanted in ms, { wake }. The den hears the bar's acts and
// the member's in the frame, an end and a refusal. The events:
//   { t: 'room', room }       the den's room as it stands
//   { t: 'heard', report, held }   one of readMessage's; held where the
//                             frame holds its document's focus, that
//                             document visible, and the member may change
//                             the room
//   { t: 'tick' }             about every second, and when woken
//   { t: 'sent', func, args } a command the page posted, as the rules post theirs
//   { t: 'play' }, { t: 'seek', ms }, { t: 'next' }   the bar
//   { t: 'catchUp' }          the member's catch up, or their click to watch
//   { t: 'retry' }            the frame made again, after it failed
//   { t: 'yield' }            another player started, under One at a time
export function step(s, ev, now, tol) {
    const n = { ...s };
    let fx = [];
    switch (ev.t) {
        case 'room':
            fx = follow(n, ev.room, now, tol);
            break;
        case 'heard':
            fx = heard(n, ev.report, now, tol, !!ev.held);
            break;
        case 'tick':
            fx = tick(n, now, tol);
            break;
        case 'sent':
            fx = [command(n, ev.func, ev.args, now)];
            break;
        case 'play':
        case 'seek':
        case 'next':
            fx = bar(n, ev, now, tol);
            break;
        case 'catchUp':
            fx = catchUp(n, now, tol);
            break;
        case 'retry':
            makeFrame(n, now);
            break;
        case 'yield':
            fx = yielded(n, now);
            break;
    }
    return [n, fx];
}

const send = (t, body) => ({ send: { t, body } });

// follow takes the den's room. Only a change commands the player: a new
// counter, or a new first video, to which the frame is turned. The same
// counter is the same room, a viewer come or gone or the queue's end
// changed, whose at is its position's new base alone.
function follow(n, room, now, tol) {
    const before = n.room;
    n.room = room;
    const video = room?.queue?.[0]?.video || '';
    if (video !== n.video) {
        n.video = video;
        n.live = false;
        n.length = 0;
        n.act = null;
        n.then = null;
        settle(n);
        return turnFrame(n, now);
    }
    if (!room || before?.counter === room.counter) return [];
    // A change settling is made against a room that's gone, which the den
    // would drop.
    n.act = null;
    const then = n.then;
    n.then = null;
    settle(n);
    // The play or pause a member's seek left, on the den's answer to that
    // seek alone, where the player still stands that way: a seek refused, or
    // another's change first, leaves it.
    if (then && room.counter === then.after + 1 && Math.abs(roomPosition(room, now) - then.position) <= SEEK * 1000 && n.answered && !n.lost) {
        const moving = n.state === 1 || n.state === 3;
        if (moving === then.playing && moving !== !!room.playing) {
            n.own = true;
            n.actedAt = now;
            return [{ ...send('watch.play', { counter: room.counter, playing: then.playing }), act: true }];
        }
    }
    return align(n, now, tol);
}

// settle has the page follow the room again, with the judge's count anew,
// the den's answer to any act come.
function settle(n) {
    n.own = false;
    n.behind = false;
    n.corrections = 0;
    n.actedAt = -Infinity;
}

// makeFrame has the frame made again where the room stands, a live video's
// with no start, since its player starts at its edge. Any turn goes with
// the frame it was of.
function makeFrame(n, now) {
    Object.assign(n, framed());
    n.act = null;
    n.then = null;
    n.turn = null;
    n.turned = false;
    n.played = false;
    n.key += 1;
    const r = n.room;
    n.frame = n.video && r
        ? { key: n.key, id: n.video, start: n.live ? 0 : Math.floor(roomPosition(r, now) / 1000), play: !!r.playing, counter: r.counter }
        : null;
}

// turnFrame turns the frame to the room's new first video, where the frame
// stands and its player has answered: the page loads the video there, or
// cues it for a paused room, and the frame stays, with YouTube's own
// fullscreen. What the player said of the last video is forgotten but that
// it answered and whether its autoplay was refused; its first answer goes
// too, since a late handshake's backlog is told by that answer's time. Any
// other frame is made again, as is one whose command would carry what the
// page wouldn't put in an address: an ID that isn't a video's, or a start
// that isn't whole seconds from 0.
function turnFrame(n, now) {
    const r = n.room;
    const start = Math.floor(roomPosition(r, now) / 1000);
    if (!r || !n.frame || !n.answered || n.lost || n.failed || n.refused || !videoID(n.video) || !Number.isSafeInteger(start) || start < 0) {
        makeFrame(n, now);
        return [];
    }
    // A second turn before the first is named counts from the first, so a
    // frame that names nothing is made again however often the video changes.
    const at = n.turn ? n.turn.at : now;
    Object.assign(n, framed(), { answered: true, blocked: n.blocked, loading: !!r.playing });
    n.frame = { ...n.frame, id: n.video, start, play: !!r.playing, counter: r.counter };
    n.turn = { at };
    n.turned = true;
    return [command(n, r.playing ? 'loadVideoById' : 'cueVideoById', [{ videoId: n.video, startSeconds: start }], now)];
}

// command records what the page asks of its player, so its reports read
// as their echo. A seek moves where the page has the player at once, since
// one made while paused is answered by nothing.
function command(n, func, args, now) {
    const echo = { func, at: now };
    if (func === 'seekTo') {
        echo.target = args[0];
        echo.from = playerAt(n, now);
        n.time = args[0];
        n.timeAt = now;
        n.sought = now;
    }
    n.echoes = [...n.echoes.filter((e) => now - e.at <= SOUGHT), echo];
    return { post: { func, args } };
}

// echoed says whether a state is what one of the page's commands asked for.
// A load or a cue can pass through a 2 before its player's first -1 after
// it: of 122 recorded, 69 did, each before that -1, 10 to 49 ms after a
// load and 73 to 145 after a cue, so a pause after that -1 is the member's.
// A load's 1 and 3 are its own until its first 1, however late, since a
// load from a start can play past 2 s after it; a cue doesn't play.
function echoed(n, state, now) {
    if ((state === 1 || state === 3) && n.loading) return true;
    return n.echoes.some((e) => {
        if (now - e.at > ECHO) return false;
        if (state === 2) return e.func === 'pauseVideo' || (LOADS.has(e.func) && !e.passed);
        return (state === 1 || state === 3) && (e.func === 'playVideo' || e.func === 'seekTo');
    });
}

// passed marks the loads and cues the player has passed, at a -1 it
// reports after them, each as a new entry, since the state before shares
// the old.
function passed(n) {
    if (n.echoes.some((e) => LOADS.has(e.func) && !e.passed)) n.echoes = n.echoes.map((e) => (LOADS.has(e.func) && !e.passed ? { ...e, passed: true } : e));
}

// sought says whether a time is a recent seek's: where it went, as the
// clock has run on from it, or where the player was as it was sent, its
// reports crossing it.
function sought(n, time, now) {
    return n.echoes.some((e) => {
        if (e.func !== 'seekTo') return false;
        const ran = (now - e.at) / 1000;
        return (now - e.at <= SOUGHT && time >= e.target - JUMP && time <= e.target + ran + JUMP)
            || (now - e.at <= ECHO && e.from !== null && Math.abs(time - e.from) <= JUMP + ran);
    });
}

// playerAt is where the player stands, in seconds: before it has played,
// where its address started it.
function playerAt(n, now) {
    if (!n.started && n.state !== 1 && n.state !== 3) return n.frame?.start ?? null;
    if (n.time === null) return null;
    return n.time + (n.state === 1 ? (now - n.timeAt) / 1000 : 0);
}

// align has the player follow the room: play or pause as it does, and a
// seek where it's further from it than the tolerance, which spares
// Firefox's player its 1.85 s stall at each play and pause. A live video
// plays at its edge. A seek plays a player that isn't paused, so where a
// paused room stands, one that isn't at 2, or hasn't started since its
// frame was made or turned, as at the 2 a cue passes through, is made
// again. One a load will play is left to the judge. A frame turning waits
// for its next video's name.
function align(n, now, tol) {
    const r = n.room;
    if (!r || !n.frame || !n.answered || n.lost || n.turn) return [];
    const moving = n.state === 1 || n.state === 3;
    if (n.live) {
        if (!r.playing) return moving ? [command(n, 'pauseVideo', [], now)] : [];
        const fx = [];
        if (n.length > 0) {
            n.edged = true;
            fx.push(command(n, 'seekTo', [n.length / 1000, true], now));
        }
        if (!moving) fx.push(command(n, 'playVideo', [], now));
        return fx;
    }
    const want = roomPosition(r, now) / 1000;
    const at = playerAt(n, now);
    const off = at === null || Math.abs(at - want) > tol;
    const fx = [];
    if (!r.playing) {
        if (moving) fx.push(command(n, 'pauseVideo', [], now));
        else if ((!n.started || n.state !== 2) && off) {
            makeFrame(n, now);
            return [];
        }
        if (off) fx.push(command(n, 'seekTo', [want, true], now));
        return fx;
    }
    if (off) fx.push(command(n, 'seekTo', [want, true], now));
    // An ended player near the room's end waits for it; a play would
    // start it again from the beginning.
    if (!moving && !(n.state === 0 && !off)) fx.push(command(n, 'playVideo', [], now));
    return fx;
}

// heard takes a report of the frame's.
function heard(n, r, now, tol, held) {
    if (!n.frame || n.lost) return [];
    // A frame turning says the last video's until a report names the
    // room's: none of it counts, an end, a time, a length or another
    // video's name among it, and the report that names it is the frame's
    // first again. A refusal, which names no video, is kept for that
    // report to tell whose it was: the room's video's where it names that
    // video as having an error, the last's where it names it with none, as
    // a refused cue's can come ahead of its name. Any other error goes with
    // the rest. An autoplay refused is the frame's, whichever video it was
    // for.
    const closing = !!n.turn;
    if (closing) {
        if (r.error !== undefined) {
            if (REFUSALS.includes(r.error)) n.turn = { ...n.turn, refusal: true };
            return [];
        }
        if (r.blocked) {
            refuseAutoplay(n);
            return [];
        }
        if (!r.matched) return [];
        if (r.errored && n.turn.refusal) n.refusal = true;
        n.turn = null;
    }
    const first = !n.answered || closing;
    n.answered = true;
    if (r.first && n.answerTime === null) {
        n.answerAt = now;
        n.answerTime = r.time ?? null;
    } else if (r.time !== undefined && n.answerTime !== null && now - n.answerAt <= BURST && r.time < n.answerTime - JUMP && !sought(n, r.time, now)) {
        // A late handshake's backlog: what the player kept since it
        // loaded, behind where its answer put it, and not where the page
        // since sought it.
        return [];
    }
    if (r.other) {
        // A frame turned to another video, a suggestion clicked in it, is
        // made again; one that never played the room's has failed. Nothing
        // either says counts.
        if (n.matched) makeFrame(n, now);
        else {
            n.lost = true;
            n.failed = true;
        }
        return [];
    }
    if (r.matched) {
        n.matched = true;
        if (r.errored) n.inError = true;
        else if (r.clean) n.refusal = n.failure = n.inError = false;
    }
    if (r.live) n.live = true;
    // A later, shorter report doesn't bring the end earlier for the whole
    // call; a live video's length is its edge, which its latest says.
    if (r.length > 0) {
        const ms = Math.round(r.length * 1000);
        n.longest = Math.max(n.longest, ms);
        n.length = n.live ? ms : n.longest;
    }
    // A frame made for its video hears only that video's errors, which
    // count alone; one turned can hear the last video's.
    if (r.error !== undefined) {
        const refusal = REFUSALS.includes(r.error);
        if (n.turned) {
            if (refusal) n.refusal = true;
            else n.failure = true;
        } else if (refusal) n.refused = true;
        else n.failed = true;
    }
    if (n.inError) {
        if (n.refusal) n.refused = true;
        if (n.failure) n.failed = true;
    }
    if (r.blocked) refuseAutoplay(n);
    const fx = r.state !== undefined || r.time !== undefined ? moved(n, r, now, tol, first, held) : [];
    // The room changed while the frame loaded, which its address didn't
    // know of; or a live video, once its length says where its edge is.
    if (first && n.frame.counter !== n.room.counter) fx.push(...align(n, now, tol));
    else if (n.live && !n.edged && n.length > 0 && n.room.playing && !n.own) fx.push(...align(n, now, tol));
    fx.push(...sayUnplayable(n, now));
    return fx;
}

// refuseAutoplay takes the browser's refusal to start the player: a load
// it refused won't play by itself, so a play after it is no load's echo.
// It goes by the refusal heard, not by one from before a turn, since a
// click on the page since may let the next load play.
function refuseAutoplay(n) {
    n.blocked = true;
    n.loading = false;
}

// moved takes a report of the player's state or time. No report names its
// cause, so the page tells its own commands' by what it sent, and any other
// change that takes the player from the room departs: a pause; a play from
// a pause or an end; a start while the room's paused; and a time that
// jumps, a seek. Held, the frame holding the focus a member's click or tap
// gave it, a departure that takes the player from the room is the member's
// act, which goes once the player settles; otherwise it's the member's own,
// or their player's (an ad, a suggestion, a phone's sound taken, a media
// key), which read the same. A departure toward the room, a late echo, is
// never an act. A frame's first report is where it stands, and acts on
// nothing.
function moved(n, r, now, tol, first, held) {
    const prev = n.state;
    const started = n.started;
    let departed = false;
    let played = false;
    let jumped = false;
    if (!first) {
        if (r.state !== undefined && r.state !== prev && !echoed(n, r.state, now)) {
            if (r.state === 2) departed = true;
            else if (r.state === 1 || r.state === 3) departed = prev === 2 || prev === 0 || (prev !== 1 && prev !== 3 && !n.room.playing);
        }
        played = departed;
        if (r.time !== undefined && started && n.time !== null && TIMED.has(r.state ?? prev) && !sought(n, r.time, now)) {
            const ran = prev === 1 ? (now - n.timeAt) / 1000 : 0;
            if (r.time < n.time - JUMP || r.time > n.time + ran + JUMP) departed = jumped = true;
        }
    }
    if (r.state !== undefined) {
        // A state that comes without its time stops the clock where it stood.
        if (r.time === undefined && prev === 1 && n.time !== null) {
            n.time += (now - n.timeAt) / 1000;
            n.timeAt = now;
        }
        n.state = r.state;
        if (r.state === -1) passed(n);
    }
    if (r.time !== undefined) {
        n.time = r.time;
        n.timeAt = now;
    }
    const fx = [];
    // An act settling waits on every change of its player's.
    if (n.act && (jumped || (r.state !== undefined && r.state !== prev))) {
        n.act = { ...n.act, last: now, state: n.act.state || played, jumped: n.act.jumped || jumped };
        fx.push({ wake: SETTLE });
    } else if (departed) {
        if (held && away(n, played, jumped, now)) {
            n.act = { counter: n.room.counter, last: now, state: played, jumped };
            fx.push({ wake: SETTLE });
        }
        n.own = true;
    }
    if (n.state !== 1) return fx;
    n.started = true;
    n.played = true;
    n.loading = false;
    n.blocked = false;
    // A video that plays isn't refused: a refusal still unplaced is the
    // last video's, come too late for a name with no error to clear.
    n.refusal = false;
    // A frame's first play is put where the room stands, uncounted: its
    // address's start is whole seconds, and its load takes a moment.
    if (started || !n.room.playing || n.live || n.own) return fx;
    const want = roomPosition(n.room, now) / 1000;
    if (Math.abs(n.time - want) > tol) fx.push(command(n, 'seekTo', [want, true], now));
    return fx;
}

// away says whether a departure, as the player now stands, takes it from
// the room: a play or a pause to where the room isn't, or a jump further
// from the room than SEEK. A live video's act is a play alone; its pause
// and its seek are its member's own.
function away(n, played, jumped, now) {
    const r = n.room;
    const moving = n.state === 1 || n.state === 3;
    if (n.live) return played && moving && !r.playing;
    return (played && moving !== !!r.playing) || (jumped && far(n, now));
}

// far says whether the player stands further from the room than SEEK.
function far(n, now) {
    const at = playerAt(n, now);
    return at !== null && Math.abs(at - roomPosition(n.room, now) / 1000) > SEEK;
}

// settleAct sends a member's act in the frame once its player has settled,
// as one change made against the room it left, of what departed in it: a
// seek where the player stands, a play or a pause, or a seek whose den's
// answer the play or pause then waits on. An act that came back to the room
// sends nothing.
function settleAct(n, now, tol) {
    const a = n.act;
    if (!a || now - a.last < SETTLE) return [];
    n.act = null;
    const r = n.room;
    if (!r || r.counter !== a.counter || !n.video || n.lost) return [];
    const moving = n.state === 1 || n.state === 3;
    const fx = [];
    if (n.live) {
        if (a.state && moving && !r.playing) fx.push(send('watch.play', { counter: r.counter, playing: true }));
    } else {
        const at = playerAt(n, now);
        const seek = a.jumped && n.length > 0 && far(n, now);
        const state = a.state && moving !== !!r.playing;
        const position = Math.round(Math.min(Math.max((at ?? 0) * 1000, 0), n.length, MAX_POSITION));
        if (seek) fx.push(send('watch.seek', { counter: r.counter, position_ms: position }));
        if (state && seek) n.then = { after: r.counter, position, playing: moving };
        else if (state) fx.push(send('watch.play', { counter: r.counter, playing: moving }));
    }
    if (!fx.length) {
        // Back where the room is, the member follows it again; still apart,
        // as a player One at a time paused, it stays their own.
        const back = moving === !!r.playing && (n.live || Math.abs((playerAt(n, now) ?? 0) - roomPosition(r, now) / 1000) <= tol);
        if (back) settle(n);
        return [];
    }
    n.actedAt = now;
    return fx.map((e) => ({ ...e, act: true }));
}

// tick says an end or a refusal again while it holds, and judges the
// player: at most every 5 s, never within 5 s of the page's seek, and not
// while its member has gone their own way. A player further from the room
// than the tolerance, or playing where it doesn't, is put back twice, then
// left behind. Buffering is a player catching up, and an end is the room's
// to say. A live video's position is nobody's to judge, but its player
// playing in a paused room is put back. A frame that hasn't named the video
// it was turned to in TURN is made again.
function tick(n, now, tol) {
    if (!n.frame || !n.room) return [];
    if (n.turn && now - n.turn.at >= TURN) {
        makeFrame(n, now);
        return [];
    }
    const fx = [...settleAct(n, now, tol), ...sayEnd(n, now), ...sayUnplayable(n, now)];
    if (now - n.judged < JUDGE || now - n.sought < JUDGE) return fx;
    if (n.own || n.behind || !n.started || n.lost || n.failed || n.refused || n.blocked) return fx;
    if (n.state === 3 || n.state === 0) return fx;
    if (n.live && (n.room.playing || n.state !== 1)) return fx;
    n.judged = now;
    const astray = n.live || Math.abs(playerAt(n, now) - roomPosition(n.room, now) / 1000) > tol || n.room.playing !== (n.state === 1);
    if (!astray) return fx;
    if (n.corrections >= CORRECTIONS) {
        n.behind = true;
        return fx;
    }
    n.corrections += 1;
    return [...fx, ...align(n, now, tol)];
}

// sayEnd says the room's video ended, once the room plays and its position
// reaches the length the frame reported; a live video's end is its frame's.
// It's said again at the judge's pace while it holds at that counter, since
// a frame can be lost, and the den drops one at a stale counter.
function sayEnd(n, now) {
    const r = n.room;
    if (!r.playing || n.lost) return [];
    if (n.live ? n.state !== 0 : !(n.length > 0 && roomPosition(r, now) >= n.length)) return [];
    if (n.ended?.counter === r.counter && now - n.ended.at < JUDGE) return [];
    n.ended = { counter: r.counter, at: now };
    return [send('watch.ended', { counter: r.counter })];
}

// sayUnplayable says YouTube refused the room's video to this player, as
// sayEnd says an end.
function sayUnplayable(n, now) {
    const r = n.room;
    if (!r || !n.refused || !n.matched || n.lost) return [];
    if (n.unplayable?.counter === r.counter && now - n.unplayable.at < JUDGE) return [];
    n.unplayable = { counter: r.counter, at: now };
    return [send('watch.unplayable', { counter: r.counter })];
}

// bar takes the member's act on Dens's bar or the stage's keys, which
// changes the room where they may. A seek within a second of the room isn't
// sent; any other is, whatever the tolerance, as the member asked for it,
// held within the length the frame reported, or before one, as after a
// turn until the next video plays, within the den's bound. A live video
// has no seek, and its pause is its member's own, a second press catching
// up.
function bar(n, ev, now, tol) {
    const r = n.room;
    if (!r || !n.video) return [];
    if (ev.t === 'next') return [send('watch.next', { counter: r.counter })];
    if (ev.t === 'play') {
        if (!n.live || !r.playing) return [send('watch.play', { counter: r.counter, playing: !r.playing })];
        if (n.own) return catchUp(n, now, tol);
        n.own = true;
        return n.state === 1 || n.state === 3 ? [command(n, 'pauseVideo', [], now)] : [];
    }
    if (n.live || !Number.isFinite(ev.ms)) return [];
    const to = Math.round(Math.min(Math.max(ev.ms, 0), n.length > 0 ? n.length : MAX_POSITION, MAX_POSITION));
    if (Math.abs(to - roomPosition(r, now)) <= JUMP * 1000) return [];
    return [send('watch.seek', { counter: r.counter, position_ms: to })];
}

// catchUp has the player follow the room again, from where it stands.
function catchUp(n, now, tol) {
    n.act = null;
    n.then = null;
    settle(n);
    n.blocked = false;
    return align(n, now, tol);
}

// yielded pauses the player as its member's own, another player having
// started under One at a time.
function yielded(n, now) {
    if (n.state !== 1 && n.state !== 3) return [];
    n.own = true;
    return [command(n, 'pauseVideo', [], now)];
}

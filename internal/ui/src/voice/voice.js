// The call this page holds: its microphone, its peer connection to
// the den, and the audio of everyone else in the call. The page signals
// over its event stream, and the service on this computer relays to the
// den, writing into each offer where the den's media goes. So the page
// names no STUN or TURN server, and a call reaches nothing but the den.
// The den makes every offer; the page only answers.
//
// A call rides out a dropped connection: when the den's connection
// drops, the den holds the call, and this page keeps its peer connection
// and takes the call back once the den is back. When the browser's own
// connection to the den's media ports breaks, the page asks for an ICE
// restart. The page also measures who is speaking, from the audio it plays,
// plays each member as loud as the member here chose, and runs the
// microphone through the voice processor: RNNoise, unless the member
// turned it off, and the gate that sends only what they mean to, by
// voice activity or while they push to talk.
//
// The page shares its member's screen in the call, with one app's sound
// the member picks where the helper reads one, and plays the shares they
// watch, which the player shows, asking for their sound in stereo. It
// follows what the den says of the call's den, to know its limits and who
// shares and watches, and watches again a share whose sharer starts
// another soon after one the page was watching ended.
//
// A member holding push to talk rings for everyone in the call,
// through the den, and the page notes what its connection does for the
// service's log.
//
// The page plays its call again as it thaws from a freeze. Where
// audio may start without a click, as in Android's app, it makes its call's
// audio contexts once the microphone is open, and plays the members' voices
// through one of them, which Android then plays as a call's: under the
// call's volume, and on the route the app's shell sets.
//
// A touch screen's call's button presses the actions the keys
// do, as its role says, which sets how the member sends there.
//
// The call sounds as it changes: as members join and leave it,
// the member too, as shares start and end, and as the member's microphone
// opens and closes, whatever moves it. Its sounds play as its voices do,
// through the call's context where that plays them.
//
// The den streams its soundboard's sounds into the call on a
// track of the call's own, which the page plays as it plays a member, at
// the member's soundboard volume, and silent while they're deafened. The
// member plays a sound for the call through the den, which says whose
// sound plays, and that player's ring lights as it does.
//
// A den that seals its calls takes a page only where it seals
// what it sends: each frame of the member's voice, screen and share's
// sound, in a worker of its own (sframe.worker.js), with WebRTC's Encoded
// Transform, under keys the member's Dens makes for the call and hands the
// page whole as they change. Every frame the page receives is opened there
// too, but the soundboard's, which is the den's own track; one that
// doesn't open is dropped. Where the browser has no Encoded Transform, or
// the device no seal to open the call's keys with, the page says why
// rather than join.
//
// The page seals every section it sends on in the task its offer
// was applied in, before anything else awaits, which is when Chromium
// takes a sender's transform, and puts tracks only on senders it sealed
// then. It holds what each sender sent against the frames its worker saw
// on that track, and stops one the browser sends around its seal, saying
// why.

import { api } from '../core/api.js';
import { isBlocked } from '../chat/blocked.js';
import { onConnection, onEvent, sendCall } from '../core/events.js';
import { nav } from '../core/nav.js';
import { NO_CALLS, NO_SHARING, autoplays, canCall, canSeal, canShare, here, inApp } from '../core/platform.js';
import {
    MAX_WATCHING, displayOptions, fitPixels, readShare, readShareLevels, readShareMutes, receivingSections, refusalText, screenOwner, shareBlocked,
    shareLevel, shareMuted, shareQuality, sharersIn, slidShare, startedAgain, stereoAnswer, toggledShare, watchersOf, withShareLevel, withShareMute,
} from './share.js';
import { UNPLAYABLE, appPlayer, closeApp, listApps, pickApp } from './appsound.js';
import { setCallContext } from './relay.js';
import { callSounds, playSound, setSoundRoute, warmSounds } from './sounds.js';
import { soundRefusal } from './soundboard.js';

const MIC = 'DENS_MIC';
const SPEAKER = 'DENS_SPEAKER';
const MUTED = 'DENS_MUTED';
const DEAFENED = 'DENS_DEAFENED';
const RNNOISE = 'DENS_RNNOISE';
const VOLUMES = 'DENS_VOLUMES';
const UNMUTED = 'DENS_UNMUTED_VOLUMES';
const SHARE_VOLUMES = 'DENS_SHARE_VOLUMES';
const SHARE_MUTES = 'DENS_SHARE_MUTES';
// LOUDEST is the loudest a member plays, twice what they send. It stands
// above the read of the kept volumes, which runs as the module loads.
export const LOUDEST = 2;
const CALL_VOLUME = 'DENS_CALL_VOLUME';
const VOICE = 'DENS_VOICE';
const SHARE = 'DENS_SHARE';
// How often a share checks its size, since a window it shows can change,
// and how long it waits for the den to take it.
const SHARE_CHECK = 2000;
const SHARE_WAIT = 15 * 1000;
// A call that drops joins again, as the den and this computer's service
// come back, this many times within this long, before it gives up.
const REJOINS = 5;
const REJOIN_WINDOW = 2 * 60 * 1000;
// A join the den doesn't offer anything for within this long has failed,
// and so has a resume it doesn't answer.
const OFFER_WAIT = 20 * 1000;
const RESUME_WAIT = 10 * 1000;
// A connection disconnected this long asks for an ICE restart, and one
// still not up this long after asking joins again.
const RESTART_AFTER = 2000;
// How long the microphone may take to open, as while the browser asks the
// member for it, before the call says what it's waiting for.
const MIC_WAIT = 1500;
const RESTART_WAIT = 15 * 1000;
// Chromium keeps the stream that played a call's members a few seconds
// after the call ends, and hands it to the next call's; on the S24 one
// opened before the call ended won't start again, which left every other
// quick rejoin silent. So a call that begins within STREAM_KEPT of the
// last one's end plays its members afresh REPLAY_AFTER after they start,
// once Chromium has let that stream go.
const STREAM_KEPT = 6000;
const REPLAY_AFTER = 2000;
// Speaking: a level above this, in dBFS, measured this often, and held
// this long after it drops.
export const SPEAKING_DB = -50;
const METER_MS = 100;
const SPEAKING_HOLD = 400;
// The page sums its call's statistics up for the service's log this often,
// and keeps this many notes while its stream to the service is down.
const STATS_EVERY = 10 * 1000;
const NOTES_KEPT = 64;

function stored(key) {
    try {
        return localStorage.getItem(key) || '';
    } catch {
        // Storage can be unavailable; defaults stand in.
        return '';
    }
}

function store(key, value) {
    try {
        if (value) localStorage.setItem(key, value);
        else localStorage.removeItem(key);
    } catch {
        // As above.
    }
}

const listeners = new Set();
// call is the page's call, or null. label names its den and channel for
// the page to show; ports are the den's media ports, from its offers.
let call = null;
// notice says why the last call ended, when that's worth saying.
let notice = null;
let pc = null;
// mic is the microphone's stream, and sent the track the call sends: what
// the voice processor (chain) makes of it, or the microphone's own where
// the processor can't run.
let mic = null;
let sent = null;
let chain = null;
// warmContext is the voice processor's context, made in the click that
// joins a call, until the processor takes it.
let warmContext = null;
// audios plays each other member's stream, by their member ID: the den
// labels the stream it sends their audio on with it.
const audios = new Map();
// callContext is the call's audio context, where meters measure each
// member's audio, and this page's own as sent ("self"). Where audio may
// start without a click, it plays the members too, each through their gain
// in voices, by member ID.
let callContext = null;
const meters = new Map();
const voices = new Map();
// louder holds what plays each member turned up past full, by member ID
// (see boost).
const louder = new Map();
let meterTimer = null;
// speaking is who rings in the call: those the meters hear, audible, those
// the den says hold push to talk, talkers, and "self" while this
// page's member speaks or holds it.
let speaking = new Set();
let audible = new Set();
let talkers = new Set();
const lastLoud = new Map();
// What the page last heard about each den's connection, and its own
// stream to the service.
let denStates = new Map();
let live = true;
let rejoinTimer = null;
let started = false;
// callEnded is when the page last ended a call, closing its elements.
let callEnded = -Infinity;
// volumes is how loud each member plays here, by den and member.
let volumes = readVolumes(stored(VOLUMES));
// unmuted is how loud each member the member here muted played before,
// which Unmute gives back.
let unmuted = readVolumes(stored(UNMUTED));
// wholeVolume is how loud the whole call plays here.
let wholeVolume = readCallVolume(stored(CALL_VOLUME));
// shareLevels is how loud each sharer's share plays here, by den and
// sharer.
let shareLevels = readShareLevels(stored(SHARE_VOLUMES));
// shareMutes is whose share the member muted here, by den and sharer.
let shareMutes = readShareMutes(stored(SHARE_MUTES));
// share is the page's screen share, or null: its status ("picking"
// while the browser asks, "starting" until the den says it's live, then
// "live"), its stream, tracks and quality, and the timer that checks its
// size; where an app's sound is on offer, its player (app) and the
// browser's own sound (own), which audio, the track it sends, is while no
// app is picked. shareNotice says why the last share or watch didn't go.
let share = null;
let shareNotice = null;
// watched holds the shares the page watches, by member: their label, the
// stream once it comes, and how loud its sound plays; again marks one the
// page watched by itself, until its stream comes. The call keeps those
// that ended while watched (its again), for their sharers' next.
const watched = new Map();
// denView is what the page knows of the call's den: this member's ID, the
// den's limits, its calls the member can see, and members' names; and
// the member's role, the den's sounds and its limits for them.
let denView = null;
// sounding is the member whose sound plays in the call, by the den's word,
// or ''; board is the member's soundboard: when their wait after
// their last sound passes, by this page's clock, and why the den refused
// the last sound they asked for.
let sounding = '';
let board = { waitUntil: 0, notice: '' };
// room is the call's room to watch YouTube in, as the den last said and
// the service checked it, with at, this page's clock as it came, which a
// position counts on from; roomSaid is the den's last answer to this
// member alone, a refusal or a channel's links counted. A held call keeps
// the room, which the den sends again as it takes the call back.
let room = null;
let roomSaid = null;

// SOUNDBOARD is the key the soundboard's stream plays under, among the
// members': the stream the den names it, which no member's ID can be, and
// the volume the browser keeps for it, by den.
export const SOUNDBOARD = 'soundboard';

// frames is the worker that seals and opens a sealed call's frames,
// made at the first sealed call and kept, since a sender's or a
// receiver's transform stays with the worker it was made with. receivers
// names each receiver to it by an ID of the page's.
let frames = null;
const receivers = new WeakMap();
let nextReceiver = 0;
const countWaiters = [];
// keysAsked is when the page last asked for its call's keys again.
let keysAsked = -Infinity;
const KEYS_EVERY = 500;

// The page's sounds play as the call's voices do: through the
// call's context where that plays them, and otherwise on the speaker the
// member chose.
setSoundRoute(() => ({ context: autoplays() && callContext?.state !== 'closed' ? callContext : null, speaker: stored(SPEAKER) }));

function start() {
    if (started) return;
    started = true;
    watchKeys();
    onEvent(handle);
    if (typeof document !== 'undefined') {
        document.addEventListener('visibilitychange', () => note({ what: 'hidden', hidden: document.hidden }));
        // Chromium freezes a hidden page a minute after its sound stops,
        // which pauses its media elements and never plays them again: the
        // page plays its call's again as it thaws.
        document.addEventListener('freeze', () => note({ what: 'frozen' }));
        document.addEventListener('resume', () => {
            note({ what: 'resumed' });
            playAgain([...audios.values(), ...[...louder.values()].map((b) => b.out)]);
        });
    }
    onConnection((up) => {
        live = up;
        if (up) sendNotes();
        // The helper's releases come over the stream too.
        if (!up) {
            for (const action of ['ptt', 'pushMute']) if (covered(action)) releaseAction(action);
        }
        // The service's stream dropped, and the den's connection with it:
        // the den holds the call, which this page takes back when both are
        // back.
        if (!up && call && call.status !== 'reconnecting') hold();
        tryResume();
        tryRejoin();
    });
}

function snapshot() {
    return {
        call: call && {
            den: call.den, channel: call.channel, label: call.label, status: call.status, muted: call.muted, deafened: call.deafened,
            away: !!call.away, pushed: pushMuted, waitingForMic: !!call.waitingForMic, sealed: call.sealed, since: call.since,
        },
        notice,
        speaking,
        volumes,
        share: share && {
            status: share.status, sound: !!share.audio, wanted: share.wanted, unsealed: !!share.unsealed, preview: !!share.preview,
            stream: share.stream || null, ownSound: !!share.own, app: share.app ? appShown(share.app) : null,
        },
        shareNotice,
        // A blocked sharer's plays silent, whatever its volume, which stays.
        watched: [...watched.values()].map((w) => ({ ...w, blocked: isBlocked(denView, w.member) })),
        den: denView,
        sounding,
        board,
        room,
        roomSaid,
    };
}

function notify() {
    const s = snapshot();
    listeners.forEach((fn) => fn(s));
}

// inCall says whether the page is in a call now.
export function inCall() {
    return !!call;
}

// inCallAt says whether the page's call is in a den's voice channel.
export function inCallAt(den, channel) {
    return !!call && call.den === den && call.channel === channel;
}

// openCall joins a voice channel's call, as a click on its row does, and
// opens its pane, as again for the call the member is in; watch names a
// share to watch once in. A join the member didn't ask for, a move or the
// page joining again, goes through joinCall and leaves the page where it
// is.
export function openCall(den, channel, label, watch) {
    if (watch) joinAndWatch(den, channel, label, watch.id, watch.name);
    else joinCall(den, channel, label);
    if (inCallAt(den, channel)) nav().call(den, channel);
}

// callLimits are the limits of the den the page's call is in, once known,
// or null outside a call, for the share settings to name a den's lower
// limits while they apply.
export function callLimits() {
    return call ? denView?.limits || null : null;
}

// onCall calls fn with the call, the last notice, who is speaking and how
// loud each member plays, now and on every change; it returns a function
// that stops.
export function onCall(fn) {
    start();
    listeners.add(fn);
    fn(snapshot());
    return () => listeners.delete(fn);
}

// joinCall joins a voice channel's call, leaving any other. label holds
// the den's and the channel's names, to show while the call lasts. A
// move keeps the member away, as carried says; a join of their own
// ends Away with the call it was set in.
export async function joinCall(den, channel, label, carried) {
    start();
    if (!canCall()) {
        notice = { text: NO_CALLS };
        notify();
        return;
    }
    if (call && call.den === den && call.channel === channel && call.status !== 'reconnecting') return;
    const away = !!carried?.away && !!call?.away;
    if (!away) dropAway(call);
    // The same call joined again, as by a click while it reconnects, is the
    // call coming back, which watches again what it watched.
    const back = !!call && call.den === den && call.channel === channel;
    if (back) for (const member of watched.keys()) remember(call, member);
    const again = back ? call.again : new Map();
    clearTimeout(rejoinTimer);
    rejoinTimer = null;
    if (call) clearTimers(call);
    closePeer();
    notice = null;
    endShare('');
    watched.clear();
    denView = null;
    stopMicTest();
    frames?.postMessage({ t: 'end' });
    call = {
        den, channel, label, status: 'joining', muted: stored(MUTED) === '1', deafened: stored(DEAFENED) === '1', away, attempts: 0,
        connected: false, since: Date.now(), again,
    };
    const c = call;
    audible = new Set();
    talkers = new Set();
    sounding = '';
    board = { ...board, notice: '' };
    room = null;
    roomSaid = null;
    unsent.length = 0;
    // The click that joins lets audio start, so the call's context starts
    // here, and the voice processor's: one made after the browser has asked
    // for the microphone may need another click to start. Where audio may
    // start without one, both wait for the microphone: Android's app plays
    // a context made while the microphone is open as a call's, and one made
    // before it as media, never on a headset during a call.
    if (!autoplays()) {
        startMeters();
        if (!mic && !processorFailed) warmContext ??= new AudioContext({ sampleRate: 48000 });
    }
    notify();
    // Whether the den seals its calls decides how the page joins.
    await loadDen(c);
    if (call !== c) return;
    const why = sealedJoin(denView);
    if (why) {
        finish(why);
        return;
    }
    c.sealed = !!denView?.sealed;
    notify();
    await connect();
}

// sealedJoin says why the page can't join a call in a den, as it knows
// it, or null where it can: a den that seals its calls takes a page
// only where it seals what it sends, which takes the browser's Encoded
// Transform, and opens the others' keys, which takes the member's DM
// recovery key on this device. A den the page couldn't load is taken for
// one that doesn't seal, which a den that does refuses to join.
export function sealedJoin(view, sealing = canSeal(), app = inApp()) {
    if (!view?.sealed) return null;
    if (!sealing) return app ? { text: NO_SEALING_APP, update: true } : { text: NO_SEALING };
    if (!view.seal) return { text: NO_SEAL, seal: true };
    return null;
}

export const NO_SEALING = "This den's calls are end-to-end encrypted, which this browser can't do. Join from Firefox 117 or later, or Chrome or Edge 141 or later.";
export const NO_SEALING_APP = "This den's calls are end-to-end encrypted, which needs Android System WebView 141 or later. Update it, then join again.";
export const NO_SEAL = "This den's calls are end-to-end encrypted, and this device doesn't have your DM recovery key for it, which opens their keys.";

// leaveCall hangs up.
export function leaveCall() {
    if (!call) return;
    sendCall('voice.leave', { den: call.den });
    finish(null);
}

// setMuted mutes the member, or unmutes them, which also lets them hear
// again if they were deafened, as there's no talking without hearing.
export function setMuted(muted) {
    if (!muted && isDeafened()) hear(true);
    mute(muted);
}

// setDeafened stops the member hearing the call, and mutes them while it
// lasts; hearing again puts their microphone back as it was.
export function setDeafened(deafened) {
    if (deafened === isDeafened()) return;
    if (deafened) mutedBeforeDeafened = isMuted();
    hear(!deafened);
    mute(deafened || mutedBeforeDeafened);
}

let mutedBeforeDeafened = false;

// setAway marks the member away in their call, which mutes them, or back,
// which puts their microphone back as it was before. Deafened, they
// stay muted until they hear again.
export function setAway(on) {
    if (!call || on === !!call.away) return;
    const deafened = call.deafened;
    if (on) {
        mutedBeforeAway = deafened ? mutedBeforeDeafened : call.muted;
        if (deafened) mutedBeforeDeafened = true;
    } else if (deafened) {
        mutedBeforeDeafened = mutedBeforeAway;
    }
    call.away = on;
    mute(on || deafened || mutedBeforeAway);
}

let mutedBeforeAway = false;

// dropAway ends Away with the call it was set in, so the next call starts
// muted only as the member was before it.
function dropAway(c) {
    if (!c?.away) return;
    c.away = false;
    if (c.deafened) mutedBeforeDeafened = mutedBeforeAway;
    else store(MUTED, mutedBeforeAway ? '1' : '');
}

// mute sets the member's microphone. An unmute ends Away, and the den
// hears it before what's sent changes, since it lights no ring for a
// press of push to talk from a member it holds muted.
function mute(muted) {
    store(MUTED, muted ? '1' : '');
    if (!call) return;
    call.muted = muted;
    if (!muted) call.away = false;
    sendMarks(call);
    applySending();
    notify();
}

// sendMarks tells the den the member's marks in their call.
function sendMarks(c) {
    sendCall('voice.mute', { den: c.den, muted: c.muted, deafened: c.deafened, away: !!c.away });
}

function hear(on) {
    store(DEAFENED, on ? '' : '1');
    if (call) call.deafened = !on;
    for (const member of audios.keys()) level(member);
    notify();
}

function isMuted() {
    return call ? call.muted : stored(MUTED) === '1';
}

function isDeafened() {
    return call ? call.deafened : stored(DEAFENED) === '1';
}

export function clearNotice() {
    notice = null;
    notify();
}

async function connect() {
    const c = call;
    const slow = setTimeout(() => {
        if (call !== c) return;
        c.waitingForMic = true;
        notify();
    }, MIC_WAIT);
    try {
        if (!mic) await openMic(c);
    } catch (e) {
        if (call === c) finish({ text: micProblem(e) });
        return;
    } finally {
        clearTimeout(slow);
    }
    if (call !== c) return;
    if (c.waitingForMic) {
        c.waitingForMic = false;
        notify();
    }
    // A den that came to seal its calls since the page joined, as by an
    // update, which ended the call as it restarted, takes it back only
    // sealed.
    if (denView?.den === c.den && denView.sealed && !c.sealed) {
        const why = sealedJoin(denView);
        if (why) {
            finish(why);
            return;
        }
        c.sealed = true;
        notify();
    }
    c.version = 0;
    c.answer = '';
    c.attached = false;
    c.held = false;
    c.resuming = false;
    c.screenMid = c.soundMid = null;
    pc = new RTCPeerConnection({ iceServers: [] });
    const own = pc;
    sentBefore = { bytes: 0, at: performance.now() };
    pc.ontrack = (e) => play(e);
    pc.onconnectionstatechange = () => {
        if (pc !== own || call !== c) return;
        note({ what: 'state', state: own.connectionState, ice: own.iceConnectionState });
        noteStats();
        stateChanged(c, own.connectionState);
    };
    clearInterval(statsTimer);
    statsTimer = setInterval(noteStats, STATS_EVERY);
    if (!sendCall('voice.join', { den: c.den, channel: c.channel, muted: c.muted, deafened: c.deafened, away: !!c.away, sealed: !!c.sealed })) {
        dropped('disconnected', 'stream');
        return;
    }
    // The den hears push to talk afresh in each call it joins.
    c.talkSent = false;
    tellTalking();
    // A call joined again, as after the den restarted, takes the page's
    // share and the shares it watched back, which the den checks again.
    if (share && share.status !== 'picking') {
        awaitShare(share);
        sendCall('voice.share', { den: c.den, on: true, sound: !!share.audio });
    }
    for (const member of watched.keys()) sendCall('voice.watch', { den: c.den, member_id: member, on: true });
    clearTimeout(c.offerBy);
    c.offerBy = setTimeout(() => {
        if (call !== c || pc !== own || c.version) return;
        sendCall('voice.leave', { den: c.den });
        dropped('failed', 'no_offer');
    }, OFFER_WAIT);
}

// stateChanged follows the browser's connection to the den's media ports.
// One that breaks after it was up asks for an ICE restart first.
function stateChanged(c, state) {
    switch (state) {
        case 'connected':
            c.status = c.held ? 'reconnecting' : 'connected';
            c.connected = true;
            c.attempts = 0;
            clearTimeout(c.restartAfter);
            clearTimeout(c.restartBy);
            c.restartAfter = c.restartBy = null;
            notify();
            break;
        case 'disconnected':
            clearTimeout(c.restartAfter);
            c.restartAfter = setTimeout(() => {
                if (call === c && pc?.connectionState !== 'connected') restart(c, 'disconnected');
            }, RESTART_AFTER);
            break;
        case 'failed':
            if (!c.connected) {
                sendCall('voice.leave', { den: c.den });
                dropped('failed', 'never_connected');
            } else {
                restart(c, 'failed');
            }
            break;
    }
}

// restart asks the den for an ICE restart, unless the den is away, when
// resuming asks for one; a connection still down after it joins again.
// why says what the connection did, for the log.
function restart(c, why) {
    if (c.held || c.restartBy) return;
    note({ what: 'restart', why });
    sendCall('voice.restart', { den: c.den });
    c.restartBy = setTimeout(() => {
        c.restartBy = null;
        if (call !== c || pc?.connectionState === 'connected') return;
        sendCall('voice.leave', { den: c.den });
        dropped('failed', 'restart_timeout');
    }, RESTART_WAIT);
}

// openMic opens the microphone for call c, and sends it, and reports
// whether it did: one that opens once c has ended, as when the member left
// while the browser asked for it, closes again, since nothing would.
async function openMic(c) {
    const v = await openVoice();
    if (call !== c) {
        v.stream.getTracks().forEach((t) => t.stop());
        v.chain?.ctx.close().catch(() => {});
        return false;
    }
    closeChain();
    mic = v.stream;
    chain = v.chain;
    sent = v.track;
    applySending();
    // Where audio may start without a click, the call's context starts now
    // that the microphone is open; otherwise it started as the call
    // did.
    startMeters();
    meter('self', new MediaStream([sent]));
    return true;
}

// openVoice opens the microphone as chosen and runs it through the voice
// processor: with RNNoise, unless it's off or couldn't start, and with the
// browser's own suppressor otherwise, since only one runs. Echo
// cancellation stays, since it needs the raw microphone. Where the
// processor can't run, the microphone goes as it is.
async function openVoice() {
    const module = processorFailed ? null : await rnnoiseOrNone();
    const audio = { echoCancellation: true, noiseSuppression: !module, autoGainControl: true };
    const want = stored(MIC);
    let stream;
    try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: want ? { ...audio, deviceId: { exact: want } } : audio });
    } catch (e) {
        // A microphone that's gone gives way to the default.
        if (!want || (e.name !== 'OverconstrainedError' && e.name !== 'NotFoundError')) throw e;
        store(MIC, '');
        stream = await navigator.mediaDevices.getUserMedia({ audio });
    }
    if (processorFailed) return { stream, chain: null, track: stream.getAudioTracks()[0] };
    try {
        const c = await processor(stream, module);
        return { stream, chain: c, track: c.track };
    } catch (e) {
        // The settings say so; the member's choices stand, for the next
        // call or another browser. The microphone opens again, with the
        // browser's own suppressor this time.
        stream.getTracks().forEach((t) => t.stop());
        if (e.rate) rnnoiseFailed = true;
        else processorFailed = true;
        return openVoice();
    }
}

// Voice processor ---------------------------------------------------------

let compiled = null;
let rnnoiseFailed = false;
let processorFailed = false;

// rnnoiseOrNone compiles RNNoise's module once, on the page, under its
// CSP's 'wasm-unsafe-eval', for the processor; or returns null when the
// member turned RNNoise off, or it can't be compiled here.
async function rnnoiseOrNone() {
    if (!rnnoiseChosen(stored(RNNOISE)) || rnnoiseFailed) return null;
    try {
        if (!compiled) {
            const res = await fetch(document.getElementById('app').dataset.rnnoiseModule);
            if (!res.ok) throw new Error(`RNNoise: ${res.status}`);
            compiled = await WebAssembly.compile(await res.arrayBuffer());
        }
        return compiled;
    } catch {
        rnnoiseFailed = true;
        return null;
    }
}

// processor runs a microphone through the voice processor in an
// AudioWorklet, and returns the track the call sends.
async function processor(stream, module) {
    const ctx = warmContext || new AudioContext({ sampleRate: 48000 });
    warmContext = null;
    // RNNoise works on 48 kHz audio alone, and a browser may run its audio
    // at another rate whatever the page asks, as some do to resist
    // fingerprinting: then the processor runs without it, in this context.
    if (module && ctx.sampleRate !== 48000) {
        warmContext = ctx;
        throw Object.assign(new Error(`audio runs at ${ctx.sampleRate} Hz`), { rate: true });
    }
    try {
        await ctx.audioWorklet.addModule(document.getElementById('app').dataset.voiceWorklet);
        const rnnoise = !!module;
        const node = new AudioWorkletNode(ctx, 'voice', {
            outputChannelCount: [1],
            processorOptions: { module, gate: gateFor(voice, rnnoise, pttHeld) },
        });
        node.port.onmessage = (e) => heard(e.data);
        // One voice, in one channel, all the way to the encoder.
        const dest = ctx.createMediaStreamDestination();
        dest.channelCount = 1;
        ctx.createMediaStreamSource(stream).connect(node).connect(dest);
        // A context that never runs would send silence, as where a browser
        // has no audio output, so the microphone goes as it is then.
        // Starting can take seconds, as a Bluetooth headset wakes, and the
        // join waits only that long, so the wait is generous.
        await Promise.race([ctx.resume(), new Promise((r) => setTimeout(r, 10 * 1000))]);
        if (ctx.state !== 'running') throw new Error("this browser kept the voice processor from running");
        return { ctx, node, rnnoise, track: dest.stream.getAudioTracks()[0] };
    } catch (e) {
        await ctx.close();
        throw e;
    }
}

function closeChain() {
    if (chain) {
        chain.ctx.close().catch(() => {});
        chain = null;
    }
}

// rnnoiseChosen reads the member's choice of suppressor: RNNoise, unless
// they turned it off here.
export function rnnoiseChosen(kept) {
    return kept !== '0';
}

// noiseSuppression is the suppressor this browser uses in calls: the
// browser's own or RNNoise, whether RNNoise couldn't start, and whether
// the voice processor couldn't run at all.
export function noiseSuppression() {
    return { rnnoise: rnnoiseChosen(stored(RNNOISE)), failed: rnnoiseFailed, processorFailed };
}

// setRNNoise turns RNNoise on or off, mid-call too, by replacing the track
// the call sends.
export async function setRNNoise(on) {
    store(RNNOISE, on ? '' : '0');
    rnnoiseFailed = false;
    processorFailed = false;
    await reopenMic();
    await restartMicTest();
}

// reopenMic opens the microphone again as chosen, and sends it. The one it
// replaces closes once the new one goes, or once the call has ended.
async function reopenMic() {
    const c = call;
    if (!c || !mic) return;
    const old = mic;
    const oldChain = chain;
    chain = null;
    mic = null;
    let opened;
    try {
        opened = await openMic(c);
    } catch (e) {
        if (call === c) {
            mic = old;
            chain = oldChain;
            throw e;
        }
        opened = false;
    }
    const sender = pc?.getTransceivers()[0]?.sender;
    if (opened && sender && call?.attached && carries(call, sender)) await sender.replaceTrack(sent);
    old.getTracks().forEach((t) => t.stop());
    if (oldChain) oldChain.ctx.close().catch(() => {});
}

// Sending -----------------------------------------------------------------

// A member sends by voice activity ("voice"), automatically or above a
// level in dBFS, or while they push to talk ("ptt"), which the browser
// keeps, with how long push to talk stays open after its key's release,
// in milliseconds. Their keys for push to talk, toggle mute, push to mute
// and toggle deafen live in the service, so its helper can read
// them in other programs.
//
// The call's button, on a touch screen, has a role, one of
// those three actions, which sets how the member sends there: push to talk
// sends while it's held, and toggle mute, the default, and push to mute by
// voice activity. The role and the mode never disagree: settings kept from
// before the button had a role follow their mode, so a member who sent by
// push to talk still does.
//
// The browser keeps beside them whether the rings light while the member
// is deafened (ringsDeafened), off unless they turn it on, and whether the
// mute buttons fill with their microphone's level (micLevel), on unless
// they turn it off.
export const VOICE_DEFAULTS = { mode: 'voice', auto: true, threshold: -50, button: 'toggleMute', releaseDelay: 0, ringsDeafened: false, micLevel: true };
const KEYS = ['ptt', 'toggleMute', 'pushMute', 'toggleDeafen'];

// KEY_NAMES are the actions' names, as the settings and the list of keys
// show them.
export const KEY_NAMES = { ptt: 'Push to talk', toggleMute: 'Toggle mute', pushMute: 'Push to mute', toggleDeafen: 'Toggle deafen' };
// ROLES are what the call's button may do.
const ROLES = ['ptt', 'toggleMute', 'pushMute'];
// RELEASE_MOST is the longest release delay, in milliseconds, which goes
// in steps of RELEASE_STEP.
export const RELEASE_MOST = 2000;
export const RELEASE_STEP = 50;

// readVoice reads the voice settings the browser kept, falling back to
// the defaults for anything that isn't one.
export function readVoice(text) {
    let kept;
    try {
        kept = JSON.parse(text || '{}');
    } catch {
        kept = {};
    }
    if (!kept || typeof kept !== 'object') kept = {};
    const mode = kept.mode === 'ptt' ? 'ptt' : 'voice';
    let button = ROLES.includes(kept.button) ? kept.button : VOICE_DEFAULTS.button;
    if (mode === 'ptt') button = 'ptt';
    else if (button === 'ptt') button = VOICE_DEFAULTS.button;
    return {
        mode,
        auto: typeof kept.auto === 'boolean' ? kept.auto : VOICE_DEFAULTS.auto,
        threshold: Number.isFinite(kept.threshold) ? Math.min(0, Math.max(-100, Math.round(kept.threshold))) : VOICE_DEFAULTS.threshold,
        button,
        releaseDelay: Number.isFinite(kept.releaseDelay)
            ? Math.min(RELEASE_MOST, Math.max(0, Math.round(kept.releaseDelay / RELEASE_STEP) * RELEASE_STEP))
            : VOICE_DEFAULTS.releaseDelay,
        ringsDeafened: typeof kept.ringsDeafened === 'boolean' ? kept.ringsDeafened : VOICE_DEFAULTS.ringsDeafened,
        micLevel: typeof kept.micLevel === 'boolean' ? kept.micLevel : VOICE_DEFAULTS.micLevel,
    };
}

// readKeys keeps the bindings among keys, by action.
export function readKeys(keys) {
    const out = {};
    for (const name of KEYS) {
        const k = keys?.[name];
        if (k && typeof k.code === 'string' && k.code && typeof k.label === 'string') {
            out[name] = { code: k.code, label: k.label, ctrl: !!k.ctrl, alt: !!k.alt, shift: !!k.shift, meta: !!k.meta };
        }
    }
    return out;
}

// readKeyStatus reads what the service says of the keys and its helper:
// the keys, whether a helper is connected, the actions it reads in other
// programs during a call, what the system keeps from it, and why it reads
// none, where it can't. Where the desktop owns the keys it also says
// so (confirms), whether the member can set them up with it (bindable),
// whether its dialog is up (binding), its names for the keys, whether it
// can show its settings for them (configurable), and whether the member
// uses them (desktop).
export function readKeyStatus(d) {
    const helper = !!d?.helper;
    const names = {};
    for (const name of KEYS) {
        if (helper && typeof d.names?.[name] === 'string' && d.names[name]) names[name] = d.names[name];
    }
    return {
        keys: readKeys(d?.keys),
        helper,
        covers: helper && Array.isArray(d.covers) ? KEYS.filter((a) => d.covers.includes(a)) : [],
        note: helper && typeof d.note === 'string' ? d.note : '',
        problem: helper && typeof d.problem === 'string' ? d.problem : '',
        confirms: helper && !!d.confirms,
        bindable: helper && !!d.bindable,
        binding: helper && !!d.binding,
        names,
        configurable: helper && !!d.configurable,
        desktop: !!d?.desktop,
        // The helper shows notifications as the desktop's own.
        notifies: helper && !!d.notifies,
        // The helper reads one app's sound, for a share to carry.
        appSound: helper && d.appSound === true,
    };
}

let voice = readVoice(stored(VOICE));
let keyStatus = readKeyStatus(null);
let pttHeld = false;
let pushMuted = false;
// letGo lets push to talk go once its release delay passes after the key's
// release; a press before then keeps it held.
let letGo = null;

// voiceSettings is how the member sends, with their keys.
export function voiceSettings() {
    watchKeys();
    return { ...voice, keys: keyStatus.keys };
}

// deafenedRings says whether the rings light while the member is
// deafened, for the call's rows to read as they draw, which watch nothing.
export function deafenedRings() {
    return voice.ringsDeafened;
}

// micLevelShown says whether the mute buttons fill with the member's
// microphone, read as they draw, likewise.
export function micLevelShown() {
    return voice.micLevel;
}

// keysElsewhere says what the helper does with the keys.
export function keysElsewhere() {
    watchKeys();
    return keyStatus;
}

// onKeys calls fn whenever the keys or the helper change; it returns a
// function that stops.
const keyListeners = new Set();

export function onKeys(fn) {
    watchKeys();
    keyListeners.add(fn);
    return () => keyListeners.delete(fn);
}

// setVoice changes how the member sends, whether the rings light while
// deafened, or whether their level shows, which takes hold at once, in a call and in the settings'
// microphone test. A role for the call's button sets the mode with it.
export function setVoice(changes) {
    const mode = 'button' in changes ? { mode: changes.button === 'ptt' ? 'ptt' : 'voice' } : {};
    voice = readVoice(JSON.stringify({ ...voice, ...changes, ...mode }));
    store(VOICE, JSON.stringify(voice));
    letGoNow();
    applySending();
    notify();
}

// setKeys gives the service the member's keys, which it sends every page
// and its helper.
export async function setKeys(keys) {
    const next = readKeys(keys);
    await api.post('/api/settings', { voiceKeys: next });
    keyStatus = { ...keyStatus, keys: next };
    letGoNow();
    applySending();
    keyListeners.forEach((fn) => fn());
    notify();
}

// gateFor is the gate the voice processor runs: push to talk opens it
// while the key is held, and voice activity opens it for speech, by
// RNNoise's judgment when the member keeps it automatic, or by level.
export function gateFor(v, rnnoise, held) {
    if (v.mode === 'ptt') return { mode: held ? 'open' : 'closed' };
    if (v.auto && rnnoise) return { mode: 'auto' };
    return { mode: 'level', threshold: v.threshold };
}

// applySending sends what the member chose: nothing while muted, and what
// the gate lets through otherwise. Without the processor, push to talk
// holds the track back itself, and voice activity sends everything. The
// call hears whether they hold push to talk, which rings for it.
function applySending() {
    for (const c of [chain, testing?.chain]) c?.node.port.postMessage({ gate: gateFor(voice, c.rnnoise, pttHeld) });
    if (sent) sent.enabled = !isMuted() && (chain || voice.mode !== 'ptt' || pttHeld);
    tellTalking();
    ring();
    sound();
}

// Push to talk's ring ---------------------------------------------------

// talking says whether a member rings for holding push to talk: while they
// send by it, hold its key and aren't muted.
export function talking(v, held, muted) {
    return v.mode === 'ptt' && held && !muted;
}

function talks() {
    return !!call && talking(voice, pttHeld, call.muted);
}

// tellTalking tells the den, as it changes, whether the page's member
// holds push to talk.
function tellTalking() {
    const c = call;
    if (!c) return;
    const on = talks();
    if (on !== !!c.talkSent && sendCall('voice.talk', { den: c.den, on })) c.talkSent = on;
}

// talked is the den's word on who holds push to talk in the call.
function talked(members) {
    talkers = new Set(members);
    ring();
}

// ringing says who rings in a call: whoever the meters hear, whoever the
// den says holds push to talk, and this page's member, "self", while they
// hold it here, at once, where the den's word comes a moment later.
export function ringing(heardNow, talkersNow, me, self) {
    const out = new Set(heardNow);
    for (const id of talkersNow) if (id !== me) out.add(id);
    if (self) out.add('self');
    return out;
}

// rings says whether a member of a call rings, from who rings in it, by
// their ID or "self" for this page's member, me: never while they're
// muted, by themselves or by staff, whatever the den or the meters say,
// but while their sound plays, by the den's word, soundingNow,
// since a member playing a sound is often muted. Nobody rings for a page
// whose member is deafened, deafened, who hears none of it, unless they
// chose to see the rings anyway, ringsDeafened.
export function rings(m, me, ringingNow, soundingNow = '', deafened = false, ringsDeafened = false) {
    if (deafened && !ringsDeafened) return false;
    if (soundingNow && m.id === soundingNow) return true;
    return !m.muted && !m.staff_muted && !!ringingNow?.has(m.id === me ? 'self' : m.id);
}

// ring brings who rings in the call up to date, and tells the page as it
// changes.
function ring() {
    const next = ringing(audible, talkers, denView?.me, talks());
    for (const id of denView?.blocked || []) next.delete(id);
    if (next.size !== speaking.size || [...next].some((k) => !speaking.has(k))) {
        speaking = next;
        notify();
    }
}

// The voice processor's reports: its level, RNNoise's estimate of speech,
// and whether the gate was open, every 50 ms, for the settings' meter and
// the call's mute buttons (miclevel.js).
const levelListeners = new Set();

export function onVoiceLevel(fn) {
    levelListeners.add(fn);
    return () => levelListeners.delete(fn);
}

function heard(report) {
    levelListeners.forEach((fn) => fn(report));
}

// The settings' microphone test runs the processor as a call would, for
// its meter, when no call does.
let testing = null;

export async function startMicTest() {
    if (call || testing) return;
    const t = { stopped: false };
    testing = t;
    let v;
    try {
        v = await openVoice();
    } catch (e) {
        if (testing === t) testing = null;
        throw e;
    }
    if (testing !== t || t.stopped) {
        v.stream.getTracks().forEach((x) => x.stop());
        v.chain?.ctx.close().catch(() => {});
        return;
    }
    t.stream = v.stream;
    t.chain = v.chain;
    applySending();
}

export function stopMicTest() {
    const t = testing;
    testing = null;
    if (!t) return;
    t.stopped = true;
    t.stream?.getTracks().forEach((x) => x.stop());
    t.chain?.ctx.close().catch(() => {});
}

async function restartMicTest() {
    if (!testing) return;
    stopMicTest();
    await startMicTest();
}

// Keys ----------------------------------------------------------------------

// keyMatches says whether a key event is a binding's key, with all its
// modifiers held. Others may be held too, as a player holds Shift to run
// in a game and still pushes to talk.
export function keyMatches(binding, e) {
    return !!binding && e.code === binding.code && (!binding.ctrl || !!e.ctrlKey) && (!binding.alt || !!e.altKey) &&
        (!binding.shift || !!e.shiftKey) && (!binding.meta || !!e.metaKey);
}

// actionFor is the action a key event fires: of the bindings it matches,
// the one with the most modifiers, so Ctrl+V fires its own action and not
// V's.
export function actionFor(keys, e) {
    let action = null;
    let most = -1;
    for (const name of KEYS) {
        const b = keys[name];
        if (!keyMatches(b, e)) continue;
        const mods = [b.ctrl, b.alt, b.shift, b.meta].filter(Boolean).length;
        if (mods > most) {
            action = name;
            most = mods;
        }
    }
    return action;
}

// typesInto says whether a key event would type into the field it's in:
// keys don't fire there, unless they're function keys or held with Ctrl,
// Alt or Meta.
export function typesInto(e) {
    return isField(e.target) && !e.ctrlKey && !e.altKey && !e.metaKey && !/^F\d+$/.test(e.code);
}

// bindingTypes says whether a binding's key types something into a field.
export function bindingTypes(b) {
    return !!b && !b.ctrl && !b.alt && !b.meta && !/^F\d+$/.test(b.code) && !/^Mouse\d$/.test(b.code);
}

function isField(t) {
    return !!t && !!(t.isContentEditable || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' ||
        (t.tagName === 'INPUT' && !UNTYPED.includes(t.type)));
}

// UNTYPED are the inputs keys type nothing into.
const UNTYPED = ['checkbox', 'radio', 'range', 'button', 'submit', 'reset', 'color', 'file', 'image'];

// MOUSE names a mouse's side buttons as keys, by MouseEvent.button: back is
// Mouse4, and forward Mouse5.
const MOUSE = { 3: 'Mouse4', 4: 'Mouse5' };

// keyLabel names a binding as the member pressed it.
export function keyLabel(b) {
    if (!b) return '';
    const mods = [b.ctrl && 'Ctrl', b.alt && 'Alt', b.shift && 'Shift', b.meta && 'Meta'].filter(Boolean);
    return [...mods, b.label].join('+');
}

// covered says whether the helper reads an action's key in other programs,
// which during a call it does in this page too.
function covered(action, status = keyStatus) {
    return status.helper && status.covers.includes(action);
}

// pressed is how the member sends after a press of an action, from how
// they sent before it: held, whether push to talk is held; pushed, whether
// push to mute muted them; and muted. Toggle mute toggles at each press,
// and push to mute does nothing to a member muted already.
export function pressed(action, s) {
    if (action === 'ptt') return { ...s, held: true };
    if (action === 'toggleMute') return { ...s, muted: !s.muted };
    if (action === 'pushMute' && !s.pushed && !s.muted) return { ...s, pushed: true, muted: true };
    return s;
}

// released is how the member sends once an action's press lets go.
export function released(action, s) {
    if (action === 'ptt') return { ...s, held: false };
    if (action === 'pushMute' && s.pushed) return { ...s, pushed: false, muted: false };
    return s;
}

// A press of push to talk within its release delay keeps it held, and one
// while the member is away ends Away: a member who talks is back.
function pressAction(action) {
    if (action === 'toggleDeafen') {
        setDeafened(!isDeafened());
        return;
    }
    if (action === 'ptt') {
        clearTimeout(letGo);
        letGo = null;
        if (call?.away) setAway(false);
    }
    sendAs(pressed(action, sending()));
}

// Push to talk stays held for its release delay, which a second release
// while it waits, as the page's blur after the key's, doesn't restart.
function releaseAction(action) {
    if (action === 'ptt' && pttHeld && voice.releaseDelay > 0) {
        letGo ??= setTimeout(() => {
            letGo = null;
            sendAs(released('ptt', sending()));
        }, voice.releaseDelay);
        return;
    }
    sendAs(released(action, sending()));
}

// letGoNow lets go of what's pushed without the delay, as the way of
// sending or the keys change.
function letGoNow() {
    clearTimeout(letGo);
    letGo = null;
    pttHeld = pushMuted = false;
}

function sending() {
    return { held: pttHeld, pushed: pushMuted, muted: isMuted() };
}

// sendAs puts a press's or a release's way of sending in place.
function sendAs(s) {
    const held = s.held !== pttHeld;
    pttHeld = s.held;
    pushMuted = s.pushed;
    if (s.muted !== isMuted()) setMuted(s.muted);
    else if (held) applySending();
}

// pressButton and releaseButton are the call's button's press and its
// letting go: one more source of presses for the actions the keys
// and the helper drive, its role's.
export function pressButton() {
    if (call) pressAction(voice.button);
}

export function releaseButton() {
    releaseAction(voice.button);
}

// listenIn has another window of the page's, the call's, take the voice
// keys while it has focus, as the page does, and returns a
// function that stops.
export function listenIn(win) {
    const on = keyHandlers(win);
    for (const [target, type, fn, capture] of on) target.addEventListener(type, fn, capture);
    return () => {
        for (const [target, type, fn, capture] of on) target.removeEventListener(type, fn, capture);
    };
}

// keyHandlers are what a window of the page listens to for the keys.
function keyHandlers(win) {
    const doc = win.document || document;
    return [
        [win, 'keydown', keydown, true], [win, 'keyup', keyup, true], [win, 'pointerdown', pointerdown, true], [win, 'mousedown', mousedown, true],
        [win, 'mouseup', mouseup, true], [win, 'auxclick', auxclick, true], [win, 'blur', release, false],
        [doc, 'visibilitychange', () => doc.hidden && release(), false],
    ];
}

// The page acts on its own keys, except those the helper reads during a
// call, since it sees them pressed here too and a toggle would fire twice,
// and those the desktop owns, whose keys may be others.
function ownKey(action) {
    return !(covered(action) && (call || keyStatus.confirms));
}

// captureKey resolves to the next key or side button pressed, as a binding,
// or null on Escape; nothing else hears it.
let capture = null;
// swallow is a side button just captured, whose release mustn't take the
// browser back or forward.
let swallow = null;

export function captureKey() {
    listenForKeys();
    cancelCapture();
    return new Promise((resolve) => {
        capture = resolve;
    });
}

export function cancelCapture() {
    const c = capture;
    capture = null;
    c?.(null);
}

const MODIFIERS = ['Shift', 'Control', 'Alt', 'Meta', 'AltGraph', 'OS'];

function keydown(e) {
    if (capture) {
        if (MODIFIERS.includes(e.key)) return;
        e.preventDefault();
        e.stopPropagation();
        const done = capture;
        capture = null;
        const plain = !e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey;
        if (e.key === 'Escape' && plain) {
            done(null);
            return;
        }
        const label = e.key === ' ' ? 'Space' : e.key.length === 1 ? e.key.toUpperCase() : e.key;
        done({ code: e.code, label, ctrl: e.ctrlKey, alt: e.altKey, shift: e.shiftKey, meta: e.metaKey });
        return;
    }
    if (typesInto(e)) return;
    const action = actionFor(keyStatus.keys, e);
    if (!action) return;
    e.preventDefault();
    // A held toggle toggles once.
    if (!ownKey(action) || (e.repeat && action !== 'ptt')) return;
    pressAction(action);
}

// keyup ends a push by its key alone, whatever modifiers were let go first.
function keyup(e) {
    for (const action of ['ptt', 'pushMute']) {
        if (keyStatus.keys[action]?.code === e.code && ownKey(action)) releaseAction(action);
    }
}

function mouseKey(e) {
    return { code: MOUSE[e.button], ctrlKey: e.ctrlKey, altKey: e.altKey, shiftKey: e.shiftKey, metaKey: e.metaKey };
}

// boundButton says whether a side button is any action's key, so its
// press and release are the page's, not the browser's back and forward.
function boundButton(code) {
    return KEYS.some((a) => keyStatus.keys[a]?.code === code);
}

// pointerdown ends the wait for a key on a press of any other button, as
// a click elsewhere in the page, as Escape does.
function pointerdown(e) {
    if (capture && !MOUSE[e.button]) cancelCapture();
}

function mousedown(e) {
    const code = MOUSE[e.button];
    if (!code) return;
    if (capture) {
        e.preventDefault();
        e.stopPropagation();
        const done = capture;
        capture = null;
        swallow = code;
        done({ code, label: code === 'Mouse4' ? 'Mouse 4' : 'Mouse 5', ctrl: e.ctrlKey, alt: e.altKey, shift: e.shiftKey, meta: e.metaKey });
        return;
    }
    if (!boundButton(code)) return;
    e.preventDefault();
    const action = actionFor(keyStatus.keys, mouseKey(e));
    if (action && ownKey(action)) pressAction(action);
}

function mouseup(e) {
    const code = MOUSE[e.button];
    if (!code) return;
    if (swallow === code || boundButton(code)) e.preventDefault();
    if (swallow === code) swallow = null;
    for (const action of ['ptt', 'pushMute']) {
        if (keyStatus.keys[action]?.code === code && ownKey(action)) releaseAction(action);
    }
}

function auxclick(e) {
    const code = MOUSE[e.button];
    if (code && (swallow === code || boundButton(code))) e.preventDefault();
}

// release lets go of whatever is pushed when the page loses focus, which
// keeps its key's release from reaching it, unless the helper reads it.
function release() {
    for (const action of ['ptt', 'pushMute']) if (ownKey(action)) releaseAction(action);
}

// helperPress acts on a press the helper read, in this page's call, or
// one another of the member's devices read, which this install's own
// helper needn't cover and no field here types.
function helperPress(p) {
    if (!call || !p || !KEYS.includes(p.action) || (!p.relayed && !covered(p.action))) return;
    if (!p.down) {
        releaseAction(p.action);
        return;
    }
    // A key that types doesn't fire while the member types in a field
    // here. One the desktop owns never reaches the field.
    if (!p.relayed && !keyStatus.confirms && document.hasFocus() && isField(document.activeElement) && bindingTypes(keyStatus.keys[p.action])) return;
    pressAction(p.action);
}

// desktopKeys asks a desktop that owns the keys to bind them ("bind"),
// which shows its dialog, to show its settings for them ("configure"), or
// stops using them ("stop").
export async function desktopKeys(what) {
    await api.post('/api/shortcuts/desktop', { do: what });
}

// handleKeys follows the keys and the helper from the service: what the
// helper read is let go once it stops reading it.
function handleKeys(msg) {
    if (msg.t === 'key') {
        helperPress(msg.d);
        return;
    }
    if (msg.t !== 'keys') return;
    const before = keyStatus;
    keyStatus = readKeyStatus(msg.d);
    for (const action of ['ptt', 'pushMute']) {
        if (covered(action, before) && !covered(action)) releaseAction(action);
    }
    keyListeners.forEach((fn) => fn());
    notify();
}

let listening = false;
let watchingKeys = false;

function listenForKeys() {
    if (listening || typeof window === 'undefined') return;
    listening = true;
    listenIn(window);
}

function watchKeys() {
    if (watchingKeys || typeof window === 'undefined') return;
    watchingKeys = true;
    listenForKeys();
    onEvent(handleKeys);
}

// Signaling ---------------------------------------------------------------

function handle(msg) {
    if (msg.t === 'den' && call && msg.d.den === call.den) {
        if (msg.d.reset) loadDen(call);
        else denEvents(msg.d.events || []);
        return;
    }
    if (msg.t === 'reconnected' && call) {
        loadDen(call);
        return;
    }
    if (msg.t === 'dens') {
        denStates = new Map(msg.d.dens.map((d) => [d.den_id, d.state]));
        // A den that shut this device out ends its call for good.
        const state = call && denStates.get(call.den);
        if (state === 'removed' || state === 'revoked') finish({ text: endedText('gone') });
        else {
            tryResume();
            tryRejoin();
        }
        return;
    }
    if (msg.t !== 'call' || !call) return;
    const e = msg.d;
    if (e.den !== call.den || e.channel !== call.channel) return;
    if (e.offer) answer(e.offer);
    else if (e.resumed) resumed();
    else if (e.refused) refused(e.refused);
    else if (e.talking) talked(e.talking);
    else if (typeof e.sounding === 'string') sounded(e.sounding);
    else if (e.room) roomed(e.room);
    else if (e.room_refused) roomAnswered({ refused: e.room_refused });
    else if (e.room_added) roomAnswered({ added: e.room_added });
    else if (e.keys) gotKeys(e.keys);
    else if (e.move_to) moved(e.move_to);
    else if (e.ended) ended(e.ended);
}

// moved joins the voice channel staff moved the member to, as if
// they'd picked it: sealed, as every join is, muted, deafened and away as
// they were, which ends this call. The channel's name is the den's, for the
// call's label.
async function moved(to) {
    const c = call;
    let name = '';
    try {
        const v = await api.get(`/api/dens/${c.den}/state`);
        name = v.channels.find((x) => x.id === to)?.name || '';
    } catch {
        // The label goes without it.
    }
    if (call !== c) return;
    joinCall(c.den, to, { ...c.label, channel: name || 'Voice channel' }, { away: c.away });
}

// answerFor decides what an offer gets: an answer to a new one, the same
// answer again to one the den sent again after a resume, as the den may
// not have heard it, or nothing for an older one.
export function answerFor(c, offer) {
    if (offer.version > c.version) return 'answer';
    if (offer.version === c.version && c.answer) return 'again';
    return 'ignore';
}

async function answer(offer) {
    const c = call;
    const own = pc;
    if (!own) return;
    switch (answerFor(c, offer)) {
        case 'ignore':
            return;
        case 'again':
            sendCall('voice.answer', { den: c.den, version: offer.version, sdp: c.answer });
            return;
    }
    c.version = offer.version;
    c.ports = [offer.udp_port, offer.tcp_port];
    try {
        await own.setRemoteDescription({ type: 'offer', sdp: offer.sdp });
        // The den's first section takes the microphone, and the den receives
        // the member's screen and its sound on sections it adds at their
        // first share in the call; each of the rest brings another member's
        // audio, or a share's. Those the page sends on are sealed
        // here, before anything else awaits, so nothing leaves in the clear:
        // Chromium sends a sender around a transform it gets any
        // later, for good. The task the offer was applied in ends
        // before any task the page sets now.
        const applying = { now: true };
        setTimeout(() => (applying.now = false), 0);
        const sections = receivingSections(offer.sdp);
        sealSections(c, own, sections, applying);
        c.screenMid = sections.screen;
        c.soundMid = sections.sound;
        if (!c.attached) {
            const mine = own.getTransceivers()[0].sender;
            if (carries(c, mine)) await mine.replaceTrack(sent);
            c.attached = true;
            watchSeal(c, own, mine, VOICE_TRACK);
        }
        await attachShare(own);
        // A share's sound plays in stereo only where the answer asks for it,
        // which Chromium's leaves out; a browser that refuses that takes its
        // own, and the share's sound plays in mono.
        const made = await own.createAnswer();
        const sdp = stereoAnswer(made.sdp, offer.sdp);
        try {
            await own.setLocalDescription({ type: 'answer', sdp });
        } catch (e) {
            if (sdp === made.sdp) throw e;
            await own.setLocalDescription(made);
        }
        if (call !== c || pc !== own) return;
        c.answer = own.localDescription.sdp;
        sendCall('voice.answer', { den: c.den, version: offer.version, sdp: c.answer });
        sendParams();
        if (c.status === 'joining') {
            c.status = 'connecting';
            notify();
        }
    } catch {
        if (call !== c || pc !== own) return;
        sendCall('voice.leave', { den: c.den });
        note({ what: 'ended', why: 'browser' });
        finish({ text: "This page couldn't set the call up." });
    }
}

function play(e) {
    const stream = e.streams[0];
    if (!stream) return;
    // Before anything plays, the receiver's frames go through the worker,
    // which opens its member's and passes the soundboard's.
    openReceiver(e.receiver, stream.id, e.track?.kind);
    // A share the page watches plays in the player; one it didn't ask for,
    // which only a misbehaving den would send, plays nowhere.
    const sharer = screenOwner(stream.id);
    if (sharer || stream.id.startsWith('screen-')) {
        const w = watched.get(sharer);
        if (w && w.stream !== stream) {
            w.stream = stream;
            w.again = false;
            notify();
        }
        return;
    }
    // The soundboard plays as a member does, under its own key, but rings
    // for nobody: the den says whose sound it is.
    const member = stream.id;
    let audio = audios.get(member);
    if (!audio) {
        audio = new Audio();
        audio.autoplay = true;
        const speaker = stored(SPEAKER);
        if (speaker && audio.setSinkId) audio.setSinkId(speaker).catch(() => {});
        audios.set(member, audio);
    }
    // Where audio may start without a click, the call's context plays the
    // member, as the call's sound. Chromium decodes a member's stream
    // only while a media element plays it, so theirs plays it too, muted.
    if (autoplays()) playVoice(member, stream);
    // level boosts from the element's stream, so the stream goes in
    // first; nothing plays before this task ends.
    audio.srcObject = stream;
    level(member);
    audio.play().catch(() => {});
    if (autoplays()) replaySoon();
    if (member !== SOUNDBOARD) meter(member, stream);
    // A member who leaves takes their track with them.
    stream.onremovetrack = () => {
        if (stream.getTracks().length === 0 && audio.srcObject === stream) {
            audio.srcObject = null;
            audios.delete(member);
            unmeter(member);
            dropVoice(member);
            unboost(member);
        }
    };
}

// replaySoon plays the call's members afresh a moment after they start,
// where the call began soon after the last one ended: Chromium may have
// handed them the stream it kept from the last, which some phones can't
// start again (STREAM_KEPT).
function replaySoon() {
    const c = call;
    if (!c || c.replay || performance.now() - callEnded > STREAM_KEPT) return;
    c.replay = setTimeout(() => {
        if (call !== c) return;
        const held = [...audios].map(([member, audio]) => [member, audio, audio.srcObject]);
        for (const [, audio] of held) audio.srcObject = null;
        // Every element lets its stream go before any plays again, so
        // Chromium opens a new one for them.
        setTimeout(() => {
            for (const [member, audio, stream] of held) {
                if (call !== c || audios.get(member) !== audio || audio.srcObject !== null) continue;
                if (!stream || stream.getTracks().length === 0) {
                    audios.delete(member);
                    unmeter(member);
                    dropVoice(member);
                    continue;
                }
                audio.srcObject = stream;
                audio.play().catch(() => {});
            }
        }, 200);
    }, REPLAY_AFTER);
}

// playVoice plays a member's stream through the call's context, at the
// level the member here chose for them.
function playVoice(member, stream) {
    if (!callContext) return;
    dropVoice(member);
    try {
        const source = callContext.createMediaStreamSource(stream);
        const gain = callContext.createGain();
        source.connect(gain).connect(callContext.destination);
        voices.set(member, { source, gain });
    } catch {
        // A stream without audio yet, as in meter.
    }
}

function dropVoice(member) {
    const v = voices.get(member);
    if (!v) return;
    v.source.disconnect();
    v.gain.disconnect();
    voices.delete(member);
}

// level plays a member as loud as the member here chose, under the call's
// volume, and not at all while they're deafened or blocked that member,
// which leaves the volume chosen as it was: through the call's
// context where it plays them, with their element muted, and through their
// element otherwise, or boosted where their own volume is past full,
// whatever the call's volume makes of it, so the call's never switches
// how they play.
function level(member) {
    const audio = audios.get(member);
    const v = voices.get(member);
    const own = volumeIn(volumes, call?.den, member);
    const volume = own * wholeVolume;
    const deaf = isDeafened() || silenced(member);
    const boosted = !v && own > 1 && boost(member, audio?.srcObject);
    if (!boosted) unboost(member);
    if (audio) {
        audio.volume = Math.min(1, volume);
        audio.muted = !!v || boosted || deaf;
    }
    if (v) v.gain.gain.value = deaf ? 0 : volume;
    const b = louder.get(member);
    if (b) {
        b.gain.gain.value = volume;
        b.out.muted = deaf;
    }
}

// silenced says the member here blocked whose sound a stream carries. The
// soundboard's names nobody, and a sound can come before the den's word on
// whose it is, or outlast it, so with someone blocked in the call it plays
// only while that word names another.
function silenced(member) {
    if (member !== SOUNDBOARD) return isBlocked(denView, member);
    return sounding ? isBlocked(denView, sounding) : !!myCall().found?.members.some((m) => isBlocked(denView, m.id));
}

// hush applies whom the member blocked to what plays, as that changes.
function hush() {
    for (const member of audios.keys()) level(member);
    ring();
}

// boost plays a member past full, which an element can't: through a gain
// in the call's context, into an element of its own, since Firefox's
// contexts can't choose a speaker. Their own element plays on, muted, since
// Chromium decodes a stream only while an element plays it. It returns
// whether it plays them.
function boost(member, stream) {
    if (!callContext || !stream) return false;
    if (louder.get(member)?.stream === stream) return true;
    unboost(member);
    try {
        const source = callContext.createMediaStreamSource(stream);
        const gain = callContext.createGain();
        const sink = callContext.createMediaStreamDestination();
        source.connect(gain).connect(sink);
        const out = new Audio();
        out.autoplay = true;
        const speaker = stored(SPEAKER);
        if (speaker && out.setSinkId) out.setSinkId(speaker).catch(() => {});
        out.srcObject = sink.stream;
        out.play().catch(() => {});
        louder.set(member, { stream, source, gain, out });
        return true;
    } catch {
        // A stream without audio yet, as in meter: their element plays them.
        return false;
    }
}

function unboost(member) {
    const b = louder.get(member);
    if (!b) return;
    b.source.disconnect();
    b.gain.disconnect();
    b.out.pause();
    b.out.srcObject = null;
    louder.delete(member);
}

// playAgain plays again each element that holds a stream but stopped, as
// a frozen page's do.
export function playAgain(elements) {
    for (const el of elements) if (el.srcObject && el.paused) el.play().catch(() => {});
}

function ended(reason) {
    // The service's connection to the den dropped: the den holds the call.
    if (reason === 'disconnected') {
        hold();
        return;
    }
    // A resume that found no call joins again; another failure, as before.
    if (reason === 'failed' && call.resuming) {
        call.resuming = false;
        dropped('failed', 'resume_failed');
        return;
    }
    if (reason === 'failed') dropped(reason, 'den_failed');
    else finish({ text: endedText(reason, call.ports) });
}

// hold keeps the call while the den is away: the peer connection stays,
// and its media flows if its path does.
function hold() {
    const c = call;
    if (!c || !pc) {
        if (c) dropped('disconnected', 'den_away');
        return;
    }
    c.held = true;
    c.resuming = false;
    clearTimeout(c.restartBy);
    c.restartBy = null;
    // The den's word on push to talk, and on whose sound plays, waits for
    // the resume.
    talkers = new Set();
    sounding = '';
    level(SOUNDBOARD);
    ring();
    if (c.status !== 'reconnecting') {
        c.status = 'reconnecting';
        clearTimeout(c.giveUp);
        c.giveUp = setTimeout(() => gaveUp(c), REJOIN_WINDOW);
    }
    notify();
    tryResume();
}

// gaveUp ends a call that couldn't be taken back or joined again in time.
function gaveUp(c) {
    if (call !== c || c.status !== 'reconnecting') return;
    note({ what: 'ended', why: 'lost' });
    finish({ text: endedText('lost') });
}

// tryResume asks the den for the held call once the den and the service
// are back.
function tryResume() {
    const c = call;
    if (!c || !c.held || c.resuming || !pc || !live || denStates.get(c.den) !== 'connected') return;
    c.resuming = true;
    if (!sendCall('voice.join', { den: c.den, channel: c.channel, muted: c.muted, deafened: c.deafened, resume: true, sealed: !!c.sealed })) {
        c.resuming = false;
        return;
    }
    clearTimeout(c.resumeBy);
    c.resumeBy = setTimeout(() => {
        if (call === c && c.resuming) ended('failed');
    }, RESUME_WAIT);
}

// resumed is the den taking the call back: if the media path broke too,
// as on another network, it needs an ICE restart.
function resumed() {
    const c = call;
    clearTimeout(c.resumeBy);
    clearTimeout(c.giveUp);
    c.held = false;
    c.resuming = false;
    c.attempts = 0;
    if (pc?.connectionState === 'connected') {
        c.status = 'connected';
    } else {
        c.status = 'connecting';
        restart(c, 'resumed');
    }
    // A mark changed while the den was away goes now, and push to talk the
    // den let go of as the socket closed.
    sendMarks(c);
    c.talkSent = false;
    tellTalking();
    // Nothing could be asked of the den while the call was held: a share
    // it said had started again meanwhile is watched now.
    const { found } = myCall();
    if (found) watchAgain(found);
    notify();
}

// dropped holds on to a call whose connection broke, to join it again
// once the den and this computer's service are back. A call that failed
// without ever coming up most likely can't reach the den's media ports,
// which trying again won't open. why says what broke, for the log.
function dropped(reason, why) {
    const c = call;
    closePeer();
    if (reason === 'failed' && !c.connected) {
        note({ what: 'ended', why: 'never_connected' });
        finish({ text: endedText('failed', c.ports) });
        return;
    }
    if (c.attempts >= REJOINS) {
        note({ what: 'ended', why: 'lost' });
        finish({ text: endedText('lost') });
        return;
    }
    note({ what: 'rejoin', why });
    c.attempts += 1;
    c.held = false;
    c.resuming = false;
    talkers = new Set();
    sounding = '';
    room = null;
    roomSaid = null;
    ring();
    if (c.status !== 'reconnecting') {
        c.status = 'reconnecting';
        clearTimeout(c.giveUp);
        c.giveUp = setTimeout(() => gaveUp(c), REJOIN_WINDOW);
    }
    notify();
    tryRejoin();
}

function tryRejoin() {
    const c = call;
    if (!c || c.status !== 'reconnecting' || c.held || pc || rejoinTimer || !live || denStates.get(c.den) !== 'connected') return;
    rejoinTimer = setTimeout(() => {
        rejoinTimer = null;
        if (call === c && c.status === 'reconnecting' && !c.held && !pc && live && denStates.get(c.den) === 'connected') connect();
    }, 500 * c.attempts);
}

function clearTimers(c) {
    for (const t of [c.giveUp, c.offerBy, c.resumeBy, c.restartAfter, c.restartBy, c.replay, c.openBy]) clearTimeout(t);
}

function closePeer() {
    clearInterval(statsTimer);
    statsTimer = null;
    sentBefore = null;
    seals.clear();
    stopSealChecks();
    if (pc) {
        pc.ontrack = null;
        pc.onconnectionstatechange = null;
        pc.close();
        pc = null;
    }
    for (const [member, audio] of audios) {
        audio.pause();
        audio.srcObject = null;
        unmeter(member);
        dropVoice(member);
        unboost(member);
    }
    audios.clear();
}

// finish ends the call for good, and says why when there's a reason to.
// The member leaving plays its sound, however the call ended, as when staff
// disconnect them, once the call's audio has gone, since its context goes
// with it.
function finish(why) {
    const left = !!call?.heard?.in && !call.deafened;
    dropAway(call);
    clearTimeout(rejoinTimer);
    rejoinTimer = null;
    if (call) clearTimers(call);
    endShare('');
    watched.clear();
    denView = null;
    closePeer();
    callEnded = performance.now();
    mic?.getTracks().forEach((t) => t.stop());
    mic = null;
    sent = null;
    closeChain();
    warmContext?.close().catch(() => {});
    warmContext = null;
    stopMeters();
    audible = new Set();
    talkers = new Set();
    sounding = '';
    board = { waitUntil: 0, notice: '' };
    room = null;
    roomSaid = null;
    notice = why && call ? { ...why, den: call.den, channel: call.channel, label: call.label } : null;
    call = null;
    // The browser holds a call's keys only while it lasts.
    frames?.postMessage({ t: 'end' });
    notify();
    if (left) playSound('left');
}

// Notes for the log -----------------------------------------------------

// The page notes what its call's connection does, which the service logs
// at debug by the notes' own fields alone: each change of its state, the
// restarts it asks for, each join again and giving up, with why, its tab
// hidden or shown, its page frozen and thawed, and at each change and
// every STATS_EVERY a summary of its statistics. Notes made while the
// stream to the service is down wait, the newest NOTES_KEPT, and go once
// it's back, saying how long before.
let statsTimer = null;
const unsent = [];
// sentBefore is how much the call had sent at its last summary, and when,
// which the next measures the rate it sends at from.
let sentBefore = null;

function note(fields) {
    const c = call;
    if (!c) return;
    const n = { den: c.den, channel: c.channel, note: fields };
    if (live && !unsent.length && sendCall('voice.note', n)) return;
    unsent.push({ ...n, at: Date.now() });
    if (unsent.length > NOTES_KEPT) unsent.shift();
}

function sendNotes() {
    while (unsent.length) {
        const { at, ...n } = unsent[0];
        if (!sendCall('voice.note', { ...n, note: { ...n.note, ago: Date.now() - at } })) return;
        unsent.shift();
    }
}

// noteStats notes a summary of the call's statistics, with the rate it has
// sent at since the last, and how far the voice processor runs behind,
// which tell a renderer short of CPU, as on a phone off screen, apart from
// Opus's rate falling with the network's.
async function noteStats() {
    const own = pc;
    if (!own) return;
    let report;
    try {
        report = await own.getStats();
    } catch {
        return;
    }
    if (pc !== own) return;
    const stats = summarize(report);
    const now = performance.now();
    stats.send_rate = sendRate(sentBefore, stats.bytes_sent, now);
    sentBefore = { bytes: stats.bytes_sent, at: now };
    const behind = processorBehind();
    if (behind !== null) stats.behind = behind;
    if (call?.sealed) {
        const counts = await frameCounts();
        if (pc !== own) return;
        if (counts) stats.frames = frameNotes(counts);
    }
    note({ what: 'stats', stats });
    // Each of the page's senders, its seal checked again.
    checkSeals(own, true);
}

// frameNotes is what the call's notes say of the worker's counts:
// each track's frames sealed and opened, those that came empty, and those
// dropped, by why, and those on a receiver the page hadn't named.
export function frameNotes(counts) {
    const out = { unnamed: Number(counts.unnamed) || 0 };
    for (const name of TRACK_NAMES) {
        const t = counts[name] || {};
        out[name] = { sealed: Number(t.sealed) || 0, opened: Number(t.opened) || 0, empty: Number(t.empty) || 0, dropped: { ...t.dropped } };
    }
    return out;
}

// sendRate is the rate in kbit/s a call sent at from before, what it had
// sent and when, to now, when it has sent bytes; 0 without before.
export function sendRate(before, bytes, now) {
    if (!before || now <= before.at) return 0;
    return Math.round((Math.max(0, bytes - before.bytes) * 8) / (now - before.at));
}

// processorBehind is how far the voice processor's audio has fallen behind
// the clock since the call first summed its statistics up, in milliseconds,
// or null where no processor runs. A processor that misses its turns, as
// in a renderer short of CPU, renders less than the time gone by, and what
// the call sends has gaps.
function processorBehind() {
    const t = chain?.ctx && contextClock(chain.ctx, here().browser, performance.now());
    if (!t) return null;
    chain.clock ??= t;
    return behindBy(chain.clock, t);
}

// contextClock is an audio context's clock beside the page's, or null
// until it runs: its output timestamp, and in Firefox its current time at
// now. For an output timestamp Firefox asks its audio process for the
// stream's latency while holding its audio graph's lock, which on
// PulseAudio, as the stream starts, can leave the tab waiting for good.
export function contextClock(ctx, browser, now) {
    if (browser === 'firefox') return ctx.currentTime > 0 ? { contextTime: ctx.currentTime, performanceTime: now } : null;
    const t = ctx.getOutputTimestamp?.();
    return t?.performanceTime ? t : null;
}

// behindBy is how far an audio context's clock fell behind the page's
// between two of its output timestamps, in milliseconds.
export function behindBy(start, now) {
    return Math.max(0, Math.round(now.performanceTime - start.performanceTime - (now.contextTime - start.contextTime) * 1000));
}

// summarize sums a getStats report up for the log: the path the call takes,
// its protocol and its candidates' types, packets and bytes sent and
// received, packets lost on the way in, and jitter and round-trip time, in
// milliseconds, with the rate in kbit/s its encoder aims at, which
// Firefox doesn't say. Chromium names the path in its transport's stats,
// and Firefox marks its candidate pair selected; Firefox times the round
// trip only in what the den reports back.
export function summarize(report) {
    const all = [...report.values()];
    const byID = new Map(all.map((x) => [x.id, x]));
    const transport = all.find((x) => x.type === 'transport' && x.selectedCandidatePairId);
    const pair = byID.get(transport?.selectedCandidatePairId) || all.find((x) => x.type === 'candidate-pair' && x.selected) ||
        all.find((x) => x.type === 'candidate-pair' && x.nominated && x.state === 'succeeded');
    const local = byID.get(pair?.localCandidateId);
    const remote = byID.get(pair?.remoteCandidateId);
    const sum = (type, field) => all.filter((x) => x.type === type).reduce((n, x) => n + (Number(x[field]) || 0), 0);
    const ms = (seconds) => Math.round((Number(seconds) || 0) * 1000);
    const rtt = pair?.currentRoundTripTime ?? all.find((x) => x.type === 'remote-inbound-rtp' && x.roundTripTime !== undefined)?.roundTripTime;
    const jitter = Math.max(0, ...all.filter((x) => x.type === 'inbound-rtp').map((x) => Number(x.jitter) || 0));
    // The voice goes on the den's first section, and a share's sound on one
    // of its own.
    const outAudio = all.filter((x) => x.type === 'outbound-rtp' && x.kind === 'audio');
    const voiceOut = outAudio.find((x) => x.mid === '0') || outAudio[0];
    return {
        protocol: local?.protocol || '', local: local?.candidateType || '', remote: remote?.candidateType || '',
        packets_sent: sum('outbound-rtp', 'packetsSent'), bytes_sent: sum('outbound-rtp', 'bytesSent'),
        packets_received: sum('inbound-rtp', 'packetsReceived'), bytes_received: sum('inbound-rtp', 'bytesReceived'),
        packets_lost: Math.max(0, sum('inbound-rtp', 'packetsLost')), jitter: ms(jitter), rtt: ms(rtt),
        target_rate: Math.round((Number(voiceOut?.targetBitrate) || 0) / 1000),
    };
}

// Sealing -------------------------------------------------------------

// The tracks of a member's, as the worker numbers and names them.
export const VOICE_TRACK = 0;
export const SCREEN_TRACK = 1;
export const SOUND_TRACK = 2;
export const TRACK_NAMES = ['voice', 'screen', 'sound'];

// framesWorker is the worker that seals and opens a sealed call's frames,
// made as the first one needs it.
function framesWorker() {
    if (frames) return frames;
    frames = new Worker(document.getElementById('app').dataset.sframeWorker, { type: 'module' });
    frames.onmessage = (e) => {
        const m = e.data || {};
        if (m.t === 'lack') askKeys();
        else if (m.t === 'counts') countWaiters.splice(0).forEach((resolve) => resolve(m));
    };
    return frames;
}

// sealSections readies the sections of the page's call that it sends on as
// an offer is applied, each sending, and in a sealed call sealed: called in
// the task the offer was applied in, while applying.now holds, before
// anything awaits, since Chromium sends a sender it made for an offer
// around a transform it gets any later, for good, taking it without an
// error. A sender sealed any later carries no track. A sender keeps
// its transform as its track changes, and the den keeps the sections, so a
// later share in the call finds its senders sealed.
function sealSections(c, own, sections, applying) {
    for (const [t, track] of sendingTransceivers(own.getTransceivers(), sections)) {
        if (t.direction !== 'sendonly') t.direction = 'sendonly';
        if (!c.sealed || t.sender.transform) continue;
        t.sender.transform = new RTCRtpScriptTransform(framesWorker(), { side: 'send', track });
        if (applying.now) sealedInTime.add(t.sender);
    }
}

// sendingTransceivers are the transceivers of the page's call that it sends
// on, each with the track it carries: the microphone's, the den's first,
// and the screen's and its sound's once the den has added them, at the
// member's first share in the call.
export function sendingTransceivers(transceivers, sections) {
    const out = transceivers.length ? [[transceivers[0], VOICE_TRACK]] : [];
    for (const [mid, track] of [[sections.screen, SCREEN_TRACK], [sections.sound, SOUND_TRACK]]) {
        const t = mid === null ? null : transceivers.find((x) => x.mid === mid);
        if (t) out.push([t, track]);
    }
    return out;
}

// carries says whether a sender of the page's call may carry a track: any
// in a call that isn't sealed, and in one that is, only a sender sealed as
// its offer was applied, and never one the browser sent around its seal.
// So a change that broke the order again would leave a sender silent
// rather than in the clear.
function carries(c, sender) {
    return !c.sealed || (sealedInTime.has(sender) && !unsealed.has(sender));
}

// openReceiver has the worker open what a receiver of the page's call
// receives, as its stream says whose it is, which can change as the den
// gives a section to another member.
function openReceiver(receiver, streamID, kind) {
    if (!call?.sealed || !receiver) return;
    let id = receivers.get(receiver);
    if (id === undefined) {
        id = ++nextReceiver;
        receivers.set(receiver, id);
    }
    framesWorker().postMessage({ t: 'target', id, ...targetOf(streamID, kind) });
    if (!receiver.transform) receiver.transform = new RTCRtpScriptTransform(framesWorker(), { side: 'receive', id });
}

// targetOf is whose track a stream carries, as the den names it: a
// member's voice by their ID, their share's screen and sound by
// ScreenStream's, and the soundboard, which plays in the clear, as no
// member's ('').
export function targetOf(streamID, kind) {
    if (streamID === SOUNDBOARD) return { member: '', track: VOICE_TRACK };
    const sharer = screenOwner(streamID);
    if (sharer) return { member: sharer, track: kind === 'video' ? SCREEN_TRACK : SOUND_TRACK };
    return { member: streamID, track: VOICE_TRACK };
}

// gotKeys hands the call's keys to the worker, whole, as the member's Dens
// sent them.
function gotKeys(keys) {
    if (!call?.sealed) return;
    const bytes = (k) => k && { n: k.n, key: fromBase64url(k.key) };
    const members = {};
    for (const [id, k] of Object.entries(keys.members || {})) members[id] = bytes(k);
    framesWorker().postMessage({ t: 'keys', own: bytes(keys.own), members });
}

// askKeys asks the member's Dens for the call's keys again, as when a
// frame names a key the page lacks: at most every KEYS_EVERY.
function askKeys() {
    const now = performance.now();
    if (!call?.sealed || now - keysAsked < KEYS_EVERY) return;
    keysAsked = now;
    sendCall('voice.keys', { den: call.den });
}

// frameCounts asks the worker what it did with the call's frames, for the
// notes and the senders' checks, or gives null if it doesn't say within a
// second.
function frameCounts() {
    if (!frames) return Promise.resolve(null);
    return new Promise((resolve) => {
        let timer = null;
        const done = (m) => {
            clearTimeout(timer);
            resolve(m);
        };
        timer = setTimeout(() => {
            const i = countWaiters.indexOf(done);
            if (i >= 0) countWaiters.splice(i, 1);
            resolve(null);
        }, 1000);
        countWaiters.push(done);
        frames.postMessage({ t: 'counts' });
    });
}

// Each sender's seal ---------------------------------------------------

// The page seals each of its senders in the task its offer was applied in,
// when Chromium takes a transform, but a browser could still send one
// around its seal, as Chromium does a sender whose transform came any
// later: taken without an error, and never run. So the page checks each of
// its senders as a track goes on it, every SEAL_EVERY until the worker has
// seen frames of its track, and at each summary of the call's statistics
// after. One that sent SEAL_LEAST packets, or a screen's frames, while the
// worker saw no frame of its track since the page last looked was sent
// around its seal, and stops, saying why: a voice leaves the call, a screen
// ends its share, and a share's sound goes, the share going on without it.
// A paused screen sends nothing, and a muted voice's frames of silence,
// even those DTX leaves empty, reach the worker as its words do, so neither
// stops anything. Up to about a second of what such a sender sends reaches
// the den in the clear.
const SEAL_EVERY = 1000;
export const SEAL_LEAST = 3;
// sealedInTime holds the senders the page sealed as their offer was
// applied, which alone carry tracks in a sealed call, and unsealed those the
// browser sent around their seal, which carry nothing more.
const sealedInTime = new WeakSet();
const unsealed = new WeakSet();
// seals is each sender of the page's call it checks, by sender: the track
// it carries, what it had sent and the worker seen of that track when the
// page last looked, and whether the worker has seen frames of it.
const seals = new Map();
let sealTimer = null;

export const UNSEALED_VOICE = 'This browser sent your voice unencrypted, so you left the call.';
export const UNSEALED_SCREEN = 'This browser sent your screen unencrypted, which ended your share.';
export const UNSEALED_SOUND = "This browser sent your share's sound unencrypted, so it was turned off.";
export const UNSEALED_AGAIN = "This browser can't share your screen encrypted in this call. Leave and join again to share it.";

// watchSeal starts checking a sender of the page's call as a track goes on
// it, from what it had sent by then.
function watchSeal(c, own, sender, track) {
    if (!c.sealed || pc !== own || !sender.track) return;
    seals.set(sender, { track, last: null, proven: false });
    sealTimer ??= setInterval(() => checkSeals(own), SEAL_EVERY);
    checkSeals(own);
}

function stopSealChecks() {
    clearInterval(sealTimer);
    sealTimer = null;
}

// checkSeals looks at each sender the page checks with a track on it whose
// frames the worker hasn't seen yet, or with all at every one, as at each
// summary of the call's statistics.
async function checkSeals(own, all = false) {
    const c = call;
    if (!c?.sealed || pc !== own) return;
    const due = [...seals].filter(([sender, e]) => sender.track && (all || !e.proven));
    if (!due.length) {
        if (!all) stopSealChecks();
        return;
    }
    // The senders' statistics first, so that the worker's counts are the
    // later, and hold every frame behind what was sent.
    const sent = await Promise.all(due.map(([sender, e]) => statsOf(sender).then((r) => r && senderSent(r, e.track))));
    const counts = await frameCounts();
    if (!counts || call !== c || pc !== own) return;
    for (const [i, [sender, e]] of due.entries()) {
        const seen = counts[TRACK_NAMES[e.track]]?.seen;
        if (typeof sent[i] !== 'number' || typeof seen !== 'number' || seals.get(sender) !== e || !sender.track) continue;
        const now = { sent: sent[i], seen };
        const before = e.last;
        if (before && now.seen === before.seen && now.sent >= before.sent) {
            // While the worker sees nothing of its track, what the sender
            // sends adds up, as a voice's packets of silence do.
            if (sentAround(before, now)) stopUnsealed(c, sender, e, now.sent - before.sent);
            continue;
        }
        if (before && now.seen > before.seen) e.proven = true;
        e.last = now;
    }
}

// statsOf is a sender's statistics, or null where it has none to give.
async function statsOf(sender) {
    try {
        return await sender.getStats();
    } catch {
        return null;
    }
}

// senderSent is what a sender's statistics say it has sent: a screen's
// frames, which many packets may carry each, and otherwise its packets,
// each of which carries one of a voice's or a sound's frames; 0 before it
// sent any.
export function senderSent(report, track) {
    for (const s of report.values()) {
        if (s.type !== 'outbound-rtp') continue;
        return Number(track === SCREEN_TRACK ? (s.framesEncoded ?? s.packetsSent) : s.packetsSent) || 0;
    }
    return 0;
}

// sentAround says whether a sender was sent around its seal between two
// looks at it: it sent SEAL_LEAST or more while the worker saw no frame of
// its track.
export function sentAround(before, now, least = SEAL_LEAST) {
    return now.seen === before.seen && now.sent - before.sent >= least;
}

// stopUnsealed stops a sender the browser sent around its seal, which
// carries nothing more in the call, and says why; the call's log notes it.
function stopUnsealed(c, sender, e, n) {
    unsealed.add(sender);
    seals.delete(sender);
    note({ what: 'unsealed', track: TRACK_NAMES[e.track], sent: n });
    sender.replaceTrack(null).catch(() => {});
    if (e.track === VOICE_TRACK) {
        sendCall('voice.leave', { den: c.den });
        finish({ text: UNSEALED_VOICE });
    } else if (e.track === SCREEN_TRACK) {
        if (!share) return;
        sendCall('voice.share', { den: c.den, on: false });
        endShare(UNSEALED_SCREEN);
    } else {
        dropShareSound(c, UNSEALED_SOUND);
    }
}

// dropShareSound takes the sound off the page's share, which goes on
// without it, an app's and its picker too, and has the den tell the call
// it has none.
function dropShareSound(c, why) {
    const s = share;
    if (!s?.audio) return;
    s.audio.stop();
    s.own?.stop();
    closeApp(s.app);
    s.audio = null;
    s.own = null;
    s.app = null;
    s.unsealed = true;
    sendCall('voice.share', { den: c.den, on: true, sound: false });
    shareNotice = { text: why };
    notify();
}

// unsealedOn says whether the sender on one of the page's call's sections
// was sent around its seal.
function unsealedOn(mid) {
    const t = mid && pc ? pc.getTransceivers().find((x) => x.mid === mid) : null;
    return !!t && unsealed.has(t.sender);
}

// fromBase64url reads bytes as a den writes them.
export function fromBase64url(s) {
    const b = atob(String(s || '').replaceAll('-', '+').replaceAll('_', '/'));
    return Uint8Array.from(b, (c) => c.charCodeAt(0));
}

// Screen share --------------------------------------------------------------

// loadDen fetches what the page needs to know of the call's den for
// sharing and watching, as the call starts and after the page's stream
// comes back; den events keep it current between.
async function loadDen(c) {
    try {
        const v = await api.get(`/api/dens/${c.den}/state`);
        if (call !== c) return;
        denView = {
            den: c.den,
            me: v.me.id,
            role: v.me.role,
            limits: v.call_limits,
            calls: v.calls || [],
            names: new Map((v.members || []).map((m) => [m.id, m.display_name])),
            sounds: v.sounds || [],
            soundLimits: readSoundLimits(v.sound_limits),
            // Whether the den keeps a room for each voice channel.
            watch: !!v.watch,
            // Whether the den seals its calls, whether this
            // device holds the member's seal, and the identities their Dens
            // kept, for the call's lock.
            sealed: !!v.sealed_calls,
            seal: !!v.seal,
            identities: v.identities || {},
            // Whom the member blocked in the den, whom the call plays silent.
            blocked: v.blocked || [],
            away: !!v.away,
        };
        hush();
        followDen();
    } catch {
        // It comes again with the stream; sharing waits for it.
    }
}

// denEvents applies a den's events to what the page knows of it.
function denEvents(events) {
    if (!denView) return;
    for (const e of events) {
        if (e.t === 'voice.state') {
            denView = { ...denView, calls: applyCalls(denView.calls, e.d) };
            level(SOUNDBOARD);
        }
        else if (e.t === 'identities') denView = { ...denView, identities: e.d || {} };
        else if (e.t === 'blocked') {
            denView = { ...denView, blocked: e.d || [] };
            hush();
        }
        else if (e.t === 'den.updated') {
            denView = {
                ...denView, limits: e.d.call_limits || denView.limits, soundLimits: readSoundLimits(e.d.sound_limits), sealed: !!e.d.sealed_calls,
                away: !!e.d.away, watch: !!e.d.watch,
            };
        } else if (e.t === 'member.joined' || e.t === 'member.updated') {
            denView = { ...denView, names: new Map(denView.names).set(e.d.id, e.d.display_name) };
            if (e.d.id === denView.me) denView.role = e.d.role;
        } else if (e.t.startsWith('sound.')) denView = { ...denView, sounds: applySounds(denView.sounds, e) };
    }
    followDen();
}

// readSoundLimits reads a den's limits for its soundboard, or null for a
// den older than it, which has none.
export function readSoundLimits(l) {
    return l && Number.isInteger(l.longest) && l.longest > 0 ? { sounds: l.sounds, longest: l.longest, wait: l.wait } : null;
}

// applySounds brings a den's sounds up to date with one of its events: one
// added or renamed, or deleted.
export function applySounds(sounds, e) {
    const rest = (sounds || []).filter((s) => s.id !== e.d.id);
    return e.t === 'sound.deleted' ? rest : [...rest, e.d];
}

// myCall is the den's word on the page's call, and me this member in it.
function myCall() {
    const c = call;
    const found = c && denView ? denView.calls.find((x) => x.channel_id === c.channel) : null;
    return { found, me: found?.members.find((m) => m.id === denView.me) };
}

// followDen keeps the page's share and watching in step with the den: a
// share the den took goes live, one it ended stops, a share nobody watches
// pauses, a share that ended leaves the player, and one that started again
// comes back to it.
function followDen() {
    const { found, me } = myCall();
    if (share && found) {
        if (me?.sharing && share.status === 'starting') {
            share.status = 'live';
            clearTimeout(share.startBy);
        } else if (!me?.sharing && share.status === 'live') {
            endShare(me?.staff_muted ? 'Staff muted you, which ended your share.' : 'Your share ended.');
        }
        sendParams();
    } else if (!share && me?.sharing && call && !call.held) {
        // A share this page stopped while the den was away still runs there.
        sendCall('voice.share', { den: call.den, on: false });
    }
    if (found) {
        for (const member of [...watched.keys()]) {
            if (found.members.some((m) => m.id === member && m.sharing)) continue;
            remember(call, member);
            watched.delete(member);
        }
        watchAgain(found);
    }
    sound();
    notify();
}

// remember keeps a share the page watched as it ended, for its sharer's
// next (see WATCH_AGAIN): never one the page watched by itself whose
// stream hadn't come, so a watch of its own that the den refused isn't
// made again.
function remember(c, member) {
    const w = watched.get(member);
    if (c && w && !w.again) c.again.set(member, { label: w.label, at: performance.now() });
}

// watchAgain watches the shares whose sharers started again in time, with
// the frame a click sends: once the page has sent its join, which the
// watch then follows to the den, and never while the den is away.
function watchAgain(found) {
    const c = call;
    if (!c?.again.size || !pc || c.held) return;
    for (const { member, label } of startedAgain(c.again, sharersIn(found), performance.now())) {
        if (watched.has(member)) continue;
        watchShare(member, label);
        const w = watched.get(member);
        if (w) w.again = true;
    }
}

// Sounds ------------------------------------------------------------

// micOpen says whether the member's microphone is open in their call:
// unless they or staff muted them, and by push to talk while they hold it.
function micOpen(me) {
    return !call.muted && !me.staff_muted && (voice.mode !== 'ptt' || pttHeld);
}

// sound plays what the call's last change sounds like, by what the page
// heard of it before (see callSounds): the den's word on who is in it and
// shares, and the member's microphone as it is here, whatever moved it,
// the keys, the helper, the call's button or its controls, deafening, or
// staff.
function sound() {
    const c = call;
    if (!c || denView?.den !== c.den) return;
    const { found, me } = myCall();
    const now = { in: !!me, members: new Map((found?.members || []).map((m) => [m.id, !!m.sharing])), mic: !!me && micOpen(me) };
    for (const name of callSounds(c.heard || null, now, isDeafened())) playSound(name);
    c.heard = now;
}

// shareSettings is how the member shares, as the browser kept it.
export function shareSettings() {
    return readShare(stored(SHARE));
}

export function setShareSettings(changes) {
    store(SHARE, JSON.stringify(readShare(JSON.stringify({ ...shareSettings(), ...changes }))));
    notify();
}

// startShare asks the browser for a screen, a window or a tab to share,
// with its sound if the member wants it and the browser can, and shares it
// in the call. A share the den doesn't allow now is never asked for.
export async function startShare() {
    const c = call;
    if (!c || share) return;
    if (!canShare()) {
        shareNotice = { text: NO_SHARING };
        notify();
        return;
    }
    if (!denView) await loadDen(c);
    if (call !== c || share || !denView) return;
    shareNotice = null;
    // A sender the browser sent around its seal carries nothing more in the
    // call: without the screen's there's no share, and without its
    // sound's the share goes without sound.
    const blocked = unsealedOn(c.screenMid) ? UNSEALED_AGAIN : shareBlocked(denView.limits, denView.calls);
    if (blocked) {
        shareNotice = { text: blocked };
        notify();
        return;
    }
    const prefs = shareSettings();
    const quality = shareQuality(denView.limits, prefs);
    const mine = { status: 'picking', quality, wanted: prefs.sound };
    share = mine;
    notify();
    // An app's sound plays in a context made in the click, before the
    // browser's picker, so that it may play.
    const player = appSoundOffered(c, prefs) ? newAppPlayer(mine) : null;
    let stream;
    try {
        stream = await navigator.mediaDevices.getDisplayMedia(displayOptions(quality, prefs.sound));
    } catch (e) {
        closeApp(player);
        if (share === mine) {
            share = null;
            // Closing the browser's picker is no failure.
            shareNotice = e?.name === 'NotAllowedError' || e?.name === 'AbortError' ? null : { text: "This browser couldn't share your screen." };
            notify();
        }
        return;
    }
    if (call !== c || share !== mine) {
        stream.getTracks().forEach((t) => t.stop());
        closeApp(player);
        return;
    }
    mine.stream = stream;
    mine.video = stream.getVideoTracks()[0];
    mine.audio = stream.getAudioTracks()[0] || null;
    if (unsealedOn(c.soundMid)) {
        closeApp(player);
        if (mine.audio) {
            mine.audio.stop();
            mine.audio = null;
            mine.unsealed = true;
        }
    } else if (player) {
        // The browser's own sound goes until an app is picked. Where it
        // shares none, the app's track goes from the start, silent until
        // then, so the share says it has sound as it starts.
        mine.app = player;
        mine.own = mine.audio;
        mine.audio ||= player.track;
    }
    // The member's own screen shows in the player, from the capture itself,
    // when the player holds nothing else; otherwise when they ask.
    mine.preview = watched.size === 0;
    mine.video.contentHint = prefs.hint === 'motion' ? 'motion' : 'detail';
    // The browser's own stop button, or the shared window closing, ends it.
    mine.video.onended = () => share === mine && stopShare();
    awaitShare(mine);
    mine.timer = setInterval(sendParams, SHARE_CHECK);
    if (pc) await attachShare(pc);
    sendCall('voice.share', { den: c.den, on: true, sound: !!mine.audio });
    sendParams();
    notify();
}

// awaitShare has a share wait for the den to take it, and gives it up if
// the den never says.
function awaitShare(s) {
    s.status = 'starting';
    clearTimeout(s.startBy);
    s.startBy = setTimeout(() => {
        if (share === s && s.status === 'starting') endShare("The den didn't start your share. Try again in a moment.");
    }, SHARE_WAIT);
}

// setPreview shows the member's own screen in the player, or hides it.
export function setPreview(on) {
    if (!share?.stream) return;
    share.preview = !!on;
    notify();
}

// stopShare ends the page's share, at the member's word.
export function stopShare() {
    if (!share) return;
    if (call) sendCall('voice.share', { den: call.den, on: false });
    endShare('');
}

// endShare stops capturing and sending the page's share, and says why when
// the den ended it. The sections it went on stay, for the next share.
function endShare(why) {
    const s = share;
    if (s) {
        share = null;
        clearInterval(s.timer);
        clearTimeout(s.startBy);
        s.stream?.getTracks().forEach((t) => t.stop());
        closeApp(s.app);
        for (const mid of [call?.screenMid, call?.soundMid]) {
            const t = mid && pc ? pc.getTransceivers().find((x) => x.mid === mid) : null;
            t?.sender.replaceTrack(null).catch(() => {});
        }
    }
    shareNotice = why ? { text: why } : null;
    notify();
}

// attachShare puts the page's screen and its sound on the den's sections
// for them, once the den has added them, on senders sealed as their offer
// was applied.
async function attachShare(own) {
    const c = call;
    const s = share;
    if (!c || !s?.video) return;
    for (const [mid, track, kind] of [[c.screenMid, s.video, SCREEN_TRACK], [c.soundMid, s.audio, SOUND_TRACK]]) {
        const t = mid && track ? own.getTransceivers().find((x) => x.mid === mid) : null;
        if (!t || t.sender.track === track || !carries(c, t.sender)) continue;
        await t.sender.replaceTrack(track);
        watchSeal(c, own, t.sender, kind);
    }
}

// An app's sound ----------------------------------------------------------

// appSoundOffered says whether a share starting now may carry one app's
// sound, which the member picks in its row: the helper reads one, the
// member shares sound, and the share's sound sender isn't one the browser
// sent around its seal.
function appSoundOffered(c, prefs) {
    return keyStatus.appSound && prefs.sound && !unsealedOn(c.soundMid);
}

// newAppPlayer makes a share's player of an app's sound, or null where the
// browser can't.
function newAppPlayer(mine) {
    try {
        return appPlayer(document.getElementById('app').dataset, (what) => appChanged(mine, what));
    } catch {
        return null;
    }
}

// appShown is what the share's row shows of its player: the pick, the
// apps playing, whether they came, and the one problem that stands.
function appShown(p) {
    return { picked: p.picked, apps: p.apps, listed: p.listed, problem: (p.broken && UNPLAYABLE) || p.ended || p.listProblem || p.problem };
}

// appChanged follows a share's player: what its picker shows, and a pick
// it dropped, as its socket ended, which it says why, or as it failed.
function appChanged(s, what) {
    if (share !== s || !s.app) return;
    if (what !== 'list') putSound(s);
    if (what === 'ended') shareNotice = { text: s.app.ended };
    notify();
}

// putSound puts the share's sound on its sender as the pick says: the
// app's track while an app is picked, or where the browser shares none,
// and otherwise the browser's own. Each waits for the one before, so the
// sender ends with the last pick's.
function putSound(s) {
    const want = s.app.picked || !s.own ? s.app.track : s.own;
    if (want === s.audio) return;
    s.audio = want;
    s.swapping = (s.swapping || Promise.resolve()).then(() => share === s && pc && attachShare(pc)).catch(() => {});
}

/** pickAppSound picks the app whose sound goes with the page's share, by
    its name as listed, or '' for none: called from the click that picks.
    The den hears nothing of it. */
export function pickAppSound(name) {
    const s = share;
    if (!s?.app || typeof name !== 'string') return;
    pickApp(s.app, name);
    putSound(s);
    notify();
}

/** listAppSounds asks for the apps playing sound while the share's picker
    is open, and for no more as it closes */
export function listAppSounds(on) {
    if (share?.app) listApps(share.app, on);
}

// sendParams holds the page's share to the den's bitrate and the size and
// frame rate it goes at, the size as the window shared is now, and pauses
// it while nobody watches. Chromium starts again with a keyframe; for
// Firefox, which doesn't, the den asks for one when packets come again.
async function sendParams() {
    const c = call;
    const s = share;
    const t = c?.screenMid && pc && s?.video ? pc.getTransceivers().find((x) => x.mid === c.screenMid) : null;
    if (!t || t.sender.track !== s.video) return;
    const p = t.sender.getParameters();
    const e = p.encodings?.[0];
    if (!e) return;
    const size = s.video.getSettings();
    const scale = fitPixels(size.width, size.height, s.quality.height).scale;
    const active = watchersOf(myCall().found, denView?.me).length > 0;
    if (e.maxBitrate === s.quality.bitrate && e.maxFramerate === s.quality.fps && Math.abs((e.scaleResolutionDownBy || 1) - scale) < 0.01 &&
        e.active === active) return;
    e.maxBitrate = s.quality.bitrate;
    e.maxFramerate = s.quality.fps;
    e.scaleResolutionDownBy = scale;
    e.active = active;
    await t.sender.setParameters(p).catch(() => {});
}

// watchShare watches a member's share in the page's call, which plays in
// the player once it comes, at the level the browser kept for its sharer,
// or muted where the member muted it. label names the member for the
// player.
export function watchShare(member, label) {
    const c = call;
    if (!c || watched.has(member) || watched.size >= MAX_WATCHING) return;
    const level = shareLevel(shareLevels, c.den, member);
    watched.set(member, { member, label, stream: null, volume: shareMuted(shareMutes, c.den, member) ? 0 : level, level });
    c.again.delete(member);
    shareNotice = null;
    sendCall('voice.watch', { den: c.den, member_id: member, on: true });
    notify();
}

// unwatchShare stops watching a member's share, and unwatchAll every one.
export function unwatchShare(member) {
    if (!watched.delete(member)) return;
    if (call) sendCall('voice.watch', { den: call.den, member_id: member, on: false });
    notify();
}

export function unwatchAll() {
    for (const member of [...watched.keys()]) unwatchShare(member);
}

// closePlayer stops watching every share and hides the member's own. The
// call forgets the shares it kept to watch again, those that ended while
// watched: the member stopped watching them too.
export function closePlayer() {
    if (share) share.preview = false;
    unwatchAll();
    call?.again.clear();
    notify();
}

// joinAndWatch joins a voice channel's call to watch a member's share in
// it, as clicking the share's mark outside the call does.
export async function joinAndWatch(den, channel, label, member, name) {
    // Joining sends the join before it returns, and the den takes frames in
    // order, so the watch finds the member in the call.
    if (!(call && call.den === den && call.channel === channel)) await joinCall(den, channel, label);
    if (call && call.den === den && call.channel === channel) watchShare(member, name);
}

// setShareVolume sets how loud a watched share's sound plays here, and
// keeps it for the sharer.
export function setShareVolume(member, volume) {
    const w = watched.get(member);
    if (!w || !call) return;
    const { volume: v, level } = slidShare(w, volume);
    w.volume = v;
    if (level !== w.level) {
        w.level = level;
        shareLevels = withShareLevel(shareLevels, call.den, member, level);
        store(SHARE_VOLUMES, Object.keys(shareLevels).length ? JSON.stringify(shareLevels) : '');
    }
    keepShareMute(call.den, member, v === 0);
    notify();
}

// toggleShareMute mutes a watched share, or plays it at its volume from
// before, and keeps which for the sharer.
export function toggleShareMute(member) {
    const w = watched.get(member);
    if (!w || !call) return;
    w.volume = toggledShare(w);
    keepShareMute(call.den, member, w.volume === 0);
    notify();
}

// keepShareMute keeps whether a den's sharer's share is muted here: one
// at 0, by its button or its slider, so a slide past 0 unmutes it.
function keepShareMute(den, member, on) {
    if (shareMuted(shareMutes, den, member) === on) return;
    shareMutes = withShareMute(shareMutes, den, member, on);
    store(SHARE_MUTES, Object.keys(shareMutes).length ? JSON.stringify(shareMutes) : '');
}

// speakerID is the speaker the member chose, which shares play on too.
export function speakerID() {
    return stored(SPEAKER);
}

// refused is the den refusing the page's share, its watch of one, or a
// sound it asked to play, whose wait the page takes as starting
// now where it didn't know of it.
function refused(r) {
    const limits = denView?.limits;
    if (r.what === 'sound') {
        board = { ...board, notice: soundRefusal(r.reason, denView?.soundLimits) };
        if (r.reason === 'wait' && board.waitUntil <= Date.now()) board.waitUntil = Date.now() + (denView?.soundLimits?.wait || 0) * 1000;
        notify();
        return;
    }
    if (r.what === 'share') {
        endShare(refusalText('share', r.reason, limits));
        return;
    }
    // A share that ended under a watch is one the page was watching as it
    // ended; any other refusal stands, and nothing asks again.
    if (r.reason === 'not_sharing') remember(call, r.member_id);
    watched.delete(r.member_id);
    shareNotice = { text: refusalText('watch', r.reason, limits) };
    notify();
}

export function clearShareNotice() {
    shareNotice = null;
    notify();
}

// The room -----------------------------------------------------------

// OPEN_AGAIN is the page's pace in saying its open again.
const OPEN_AGAIN = 5000;

// roomed takes the den's room as it stands, which replaces the last.
function roomed(r) {
    room = { ...r, at: performance.now() };
    openAgain(call);
    notify();
}

// roomAnswered takes the den's answer to this member alone. A count of a
// channel's links names the room's channel, as every room event does, so
// the page names the one it asked. A refused open or close leaves the
// den's viewers as they were, and is checked again a pace on.
function roomAnswered(said) {
    if (said.added) said = { ...said, from: call.roomAsked };
    if (said.refused?.what === 'watch.open') checkOpenLater(call);
    roomSaid = { ...said, at: Date.now() };
    notify();
}

// openAgain says the open the page last said again where the den's room
// says otherwise: one lost on its way, across a hold or before a rejoin's
// join, or refused. The open is the member's alone, so the page holds to
// it. It says it at most once a pace, and checks again as the pace ends;
// the den ignores an open that changes nothing.
function openAgain(c) {
    if (!c || call !== c || c.roomOpen === undefined || !room || !denView?.me) return;
    if ((room.viewers || []).includes(denView.me) === c.roomOpen) return;
    if (performance.now() - (c.openAgainAt ?? -Infinity) < OPEN_AGAIN) {
        if (!c.openBy) checkOpenLater(c);
        return;
    }
    c.openAgainAt = performance.now();
    sendRoom('watch.open', { open: c.roomOpen });
}

function checkOpenLater(c) {
    clearTimeout(c.openBy);
    c.openBy = setTimeout(() => {
        c.openBy = null;
        openAgain(c);
    }, OPEN_AGAIN);
}

// sendRoom sends one of the room's frames, watch.*, with its body as the
// wire has it, for the call's den; false where there's no call to send it
// for, or no stream. The call keeps the open it last said, which openAgain
// holds the den's room to, and the channel whose links it last asked for.
export function sendRoom(t, body = {}) {
    if (!call || typeof t !== 'string' || !t.startsWith('watch.')) return false;
    if (t === 'watch.open') call.roomOpen = !!body.open;
    if (t === 'watch.channel') call.roomAsked = body.channel_id;
    return sendCall(t, { den: call.den, room: body });
}

export function clearRoomSaid() {
    roomSaid = null;
    notify();
}

// Soundboard ---------------------------------------------------------

// sounded is the den's word on whose sound plays in the call: the member's
// own ending starts their wait.
function sounded(member) {
    if (sounding && sounding === denView?.me && member !== sounding) {
        board = { ...board, waitUntil: Date.now() + (denView?.soundLimits?.wait || 0) * 1000 };
    }
    sounding = member;
    level(SOUNDBOARD);
    notify();
}

// playBoardSound asks the den to play one of its sounds in the call.
export function playBoardSound(id) {
    if (!call) return;
    board = { ...board, notice: '' };
    sendCall('voice.sound', { den: call.den, sound_id: id });
    notify();
}

export function clearBoardNotice() {
    board = { ...board, notice: '' };
    notify();
}

// boardVolume is how loud the soundboard plays here in the call's den.
export function boardVolume() {
    return call ? volumeIn(volumes, call.den, SOUNDBOARD) : 1;
}

// setBoardVolume sets how loud the soundboard plays here, mid-call too, and
// keeps it, as a member's volume is kept; 0 mutes it.
export function setBoardVolume(volume) {
    if (call) setVolume(call.den, SOUNDBOARD, clampVolume(volume));
}

// Speaking ----------------------------------------------------------------

function startMeters() {
    if (callContext) return;
    try {
        callContext = new AudioContext();
        callContext.resume().catch(() => {});
    } catch {
        callContext = null;
        return;
    }
    meterTimer = setInterval(measure, METER_MS);
    // Where the call's context plays its sounds, they're decoded for it
    // now, so the first of each plays without waiting, and Relay's
    // sound moves into it, onto the call's route.
    if (autoplays()) {
        warmSounds(callContext);
        setCallContext(callContext);
    }
}

function stopMeters() {
    clearInterval(meterTimer);
    meterTimer = null;
    for (const key of [...meters.keys()]) unmeter(key);
    if (autoplays()) setCallContext(null);
    callContext?.close().catch(() => {});
    callContext = null;
    lastLoud.clear();
    speaking = new Set();
}

// meter measures a stream's level, by member, or "self" for this page's.
// Chromium measures a remote stream only while a media element plays it,
// as play() does.
function meter(key, stream) {
    if (!callContext) return;
    unmeter(key);
    try {
        const source = callContext.createMediaStreamSource(stream);
        const analyser = callContext.createAnalyser();
        analyser.fftSize = 512;
        source.connect(analyser);
        meters.set(key, { source, analyser, buffer: new Float32Array(analyser.fftSize) });
    } catch {
        // A stream without audio yet; its track's arrival meters it again.
    }
}

function unmeter(key) {
    const m = meters.get(key);
    if (!m) return;
    m.source.disconnect();
    meters.delete(key);
}

function measure() {
    const now = performance.now();
    const levels = new Map();
    for (const [key, m] of meters) {
        m.analyser.getFloatTimeDomainData(m.buffer);
        levels.set(key, rmsDb(m.buffer));
    }
    if (call?.muted) levels.delete('self');
    audible = speakingNow(levels, lastLoud, now);
    ring();
}

// rmsDb is a block's level in dBFS.
export function rmsDb(samples) {
    let s = 0;
    for (const x of samples) s += x * x;
    return 10 * Math.log10(Math.max(s / Math.max(1, samples.length), 1e-12));
}

// speakingNow says who is speaking: anyone whose level is above the
// threshold now, or was within the hold, which keeps the mark steady
// between words. last remembers when each was last loud.
export function speakingNow(levels, last, now) {
    for (const [key, db] of levels) if (db > SPEAKING_DB) last.set(key, now);
    const out = new Set();
    for (const [key, at] of last) {
        if (levels.has(key) && now - at <= SPEAKING_HOLD) out.add(key);
        else if (now - at > SPEAKING_HOLD) last.delete(key);
    }
    return out;
}

// Volumes -----------------------------------------------------------------

// A member's volume, from 0 to 2, is the member here's own choice: the
// browser keeps it by den and member, as it keeps the microphone and
// speaker, so someone turned down stays down in the next call. Up to 1
// it's the volume of the media element that plays them, which tops out
// there; past it, a gain in the call's context plays them (boost). A page
// that keeps only volumes under 1 reads one past it as full.
//
// The call's volume turns everyone down at once, under their own:
// a phone's loudspeaker plays a call loud even at its lowest call volume.
// The browser keeps it too.

const volumeKey = (den, member) => `${den}:${member}`;

// readVolumes reads the volumes the browser kept, skipping anything that
// isn't one.
export function readVolumes(text) {
    let kept;
    try {
        kept = JSON.parse(text || '{}');
    } catch {
        return {};
    }
    const out = {};
    if (!kept || typeof kept !== 'object' || Array.isArray(kept)) return out;
    for (const [key, v] of Object.entries(kept)) {
        if (typeof v === 'number' && v >= 0 && v <= LOUDEST && v !== 1) out[key] = v;
    }
    return out;
}

// clampVolume keeps a volume between 0 and most, full unless given, in
// steps of 5%.
export function clampVolume(v, most = 1) {
    const n = Number(v);
    if (!Number.isFinite(n)) return 1;
    return Math.min(most, Math.max(0, Math.round(n * 20) / 20));
}

// volumeIn is how loud a member of a den plays: full unless chosen.
export function volumeIn(volumes, den, member) {
    return volumes[volumeKey(den, member)] ?? 1;
}

// withVolume returns volumes with a member's set; full drops out, since
// it's what everyone plays at unless chosen.
export function withVolume(volumes, den, member, volume) {
    const next = { ...volumes };
    const v = clampVolume(volume, LOUDEST);
    if (v === 1) delete next[volumeKey(den, member)];
    else next[volumeKey(den, member)] = v;
    return next;
}

// readCallVolume reads the call's volume the browser kept: full unless
// it's a volume.
export function readCallVolume(text) {
    const n = Number(text);
    return text && Number.isFinite(n) ? clampVolume(n) : 1;
}

// callVolume is how loud the whole call plays here.
export function callVolume() {
    return wholeVolume;
}

// setCallVolume sets how loud the whole call plays here, mid-call too, and
// keeps it.
export function setCallVolume(volume) {
    wholeVolume = clampVolume(volume);
    store(CALL_VOLUME, wholeVolume === 1 ? '' : String(wholeVolume));
    for (const member of audios.keys()) level(member);
}

// setVolume sets how loud a member plays here, mid-call too, and keeps it.
// A volume past 0 unmutes them, so Unmute has nothing to give back.
export function setVolume(den, member, volume) {
    if (volume > 0 && volumeKey(den, member) in unmuted) keepUnmuted(withVolume(unmuted, den, member, 1));
    volumes = withVolume(volumes, den, member, volume);
    store(VOLUMES, Object.keys(volumes).length ? JSON.stringify(volumes) : '');
    if (call?.den === den) level(member);
    notify();
}

// muting returns the volumes and the volumes from before muting once a
// member is muted for the member here, on, or unmuted: muting takes them
// to 0 and keeps what they played at, and unmuting gives that back, full
// for one muted at 0 already or never muted here.
export function muting(volumes, unmuted, den, member, on) {
    const key = volumeKey(den, member);
    if (on) {
        const before = volumeIn(volumes, den, member);
        if (before === 0) return { volumes, unmuted };
        return { volumes: withVolume(volumes, den, member, 0), unmuted: withVolume(unmuted, den, member, before) };
    }
    const back = unmuted[key] ?? 1;
    return { volumes: withVolume(volumes, den, member, back), unmuted: withVolume(unmuted, den, member, 1) };
}

// memberMuted says whether a member plays at 0 here.
export function memberMuted(volumes, den, member) {
    return volumeIn(volumes, den, member) === 0;
}

// setMemberMuted mutes a member for the member here alone, or unmutes them
// to the volume they played at before, and keeps both.
export function setMemberMuted(den, member, on) {
    const next = muting(volumes, unmuted, den, member, on);
    keepUnmuted(next.unmuted);
    volumes = next.volumes;
    store(VOLUMES, Object.keys(volumes).length ? JSON.stringify(volumes) : '');
    if (call?.den === den) level(member);
    notify();
}

function keepUnmuted(next) {
    unmuted = next;
    store(UNMUTED, Object.keys(unmuted).length ? JSON.stringify(unmuted) : '');
}

// Devices -----------------------------------------------------------------

// devices lists the microphones and speakers, and which are chosen. A
// browser that can't choose a speaker gives none.
export async function devices() {
    const all = await navigator.mediaDevices.enumerateDevices();
    const named = (kind) => all.filter((d) => d.kind === kind && d.deviceId).map((d, i) => ({ id: d.deviceId, label: d.label || `${kind === 'audioinput' ? 'Microphone' : 'Speaker'} ${i + 1}` }));
    return {
        inputs: named('audioinput'),
        outputs: typeof HTMLMediaElement.prototype.setSinkId === 'function' ? named('audiooutput') : null,
        mic: stored(MIC),
        speaker: stored(SPEAKER),
    };
}

// chooseMic switches microphones, mid-call too; '' is the default.
export async function chooseMic(id) {
    store(MIC, id);
    await reopenMic();
    await restartMicTest();
}

// chooseSpeaker plays the call through a speaker; '' is the default.
export function chooseSpeaker(id) {
    store(SPEAKER, id);
    for (const audio of audios.values()) audio.setSinkId?.(id).catch(() => {});
    for (const b of louder.values()) b.out.setSinkId?.(id).catch(() => {});
}

// byName orders a call's members by display name for the page, as the
// member list orders a den's; the den lists them as they joined. members
// maps IDs to members, and ties go by ID, so the order holds still.
export function byName(list, members) {
    const name = (m) => members.get(m.id)?.display_name || '';
    return [...list].sort((a, b) => name(a).localeCompare(name(b)) || a.id.localeCompare(b.id, undefined, { numeric: true }));
}

// applyCalls updates who is in each call from a den's voice.state: a call
// with no one left goes, and a full one replaces them all.
export function applyCalls(calls, state) {
    const next = new Map(state.full ? [] : (calls || []).map((c) => [c.channel_id, c]));
    for (const c of state.calls || []) {
        if (c.members.length) next.set(c.channel_id, c);
        else next.delete(c.channel_id);
    }
    return [...next.values()];
}

// endedText says why a call ended, for the member.
export function endedText(reason, ports) {
    switch (reason) {
        case 'moved':
            return 'Your call moved to another tab or device.';
        case 'not_found':
            return "That voice channel isn't there.";
        case 'full':
            return 'That call is full.';
        case 'forbidden':
            return "You can't see that channel any more.";
        case 'deleted':
            return 'That channel was deleted.';
        case 'rate_limited':
            return "You're joining calls too fast. Wait a moment and try again.";
        case 'disconnected_by_staff':
            return 'You were disconnected from the call. You can join it again.';
        case 'lost':
            return 'Lost the call. Join again once the den is back.';
        case 'gone':
            return 'The call ended: this device is no longer in that den.';
        case 'update_needed':
            return "This den seals its calls end to end, and took this page for one that doesn't. Reload the page, then join again.";
    }
    if (ports?.[0] && ports?.[1]) {
        return `Couldn't connect to the den's voice ports. Its owner can check that UDP ${ports[0]} and TCP ${ports[1]} are open to the internet.`;
    }
    return "Couldn't connect the call.";
}

// micProblem says why the microphone didn't open, and where a refused one
// is allowed: a browser's site settings, or where the app holds the page's
// permissions, Android's.
export function micProblem(e, app = inApp()) {
    switch (e?.name) {
        case 'NotAllowedError':
            return app
                ? "Calls need your microphone. Allow it for Dens in Android's settings, under Apps, then join again."
                : "Calls need your microphone. Allow it for this page in your browser's site settings, then join again.";
        case 'NotFoundError':
            return 'No microphone was found.';
        case 'NotReadableError':
            return 'Your microphone is in use by another program, or it could not be opened.';
    }
    return "Your microphone couldn't be opened.";
}

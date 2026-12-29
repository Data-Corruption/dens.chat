// The member's own microphone in the call's controls: how loud the voice
// processor hears it, sent or held back, which the mute buttons fill with;
// and when to say they're muted as they talk. Both read the processor's
// reports, which go on while the member is muted, its track to the call
// off. Where the processor couldn't run there are none: the fill then goes
// by the member's own ring, and nothing says they're muted.

import { SPEAKING_DB, onCall, onVoiceLevel, voiceSettings } from './voice.js';

// The levels the fill runs between, in dBFS: a quiet room's empties it and
// a raised voice's fills it.
const QUIET = -70;
const LOUD = -15;
// SPEECH is RNNoise's estimate that the gate, too, takes for speech.
const SPEECH = 0.6;
// The reports of speech, 50 ms each, that show the hint, one of silence
// taking one back, so a cough doesn't and a sentence with gaps does.
const TALKED = 6;
/** HINT_SHOWN is how long the hint stands, and HINT_WAIT how long until it
    may show again, in milliseconds */
export const HINT_SHOWN = 4000;
export const HINT_WAIT = 30 * 1000;

/** staffMuted says whether staff muted this member in a call, by what the
    call knows of its den */
export function staffMuted(call, den) {
    return !!den?.calls.find((c) => c.channel_id === call?.channel)?.members.find((m) => m.id === den.me)?.staff_muted;
}

/** micFill is how much of the mute button fills, from 0 to 1, and whether
    what fills it is sent: a report of the processor's, or without one,
    ringing, whether the member's own ring is lit. Muted, nothing shows. */
export function micFill({ call, den }, report, ringing = false) {
    if (!call || call.muted) return { part: 0, sent: false };
    const heard = call.status === 'connected' && !staffMuted(call, den);
    if (!report) return { part: ringing ? 1 : 0, sent: ringing && heard };
    const part = Math.max(0, Math.min(1, (report.level - QUIET) / (LOUD - QUIET)));
    return { part: Number.isFinite(part) ? part : 0, sent: !!report.open && heard };
}

/** hintable says whether the member may be told they're muted: muted by
    their own toggle alone, since one who's deafened, Away or holding push
    to mute knows, one staff muted reads so in the block, and push to talk
    unmutes by its key */
export function hintable({ call, den }, mode) {
    return !!call && call.muted && !call.deafened && !call.away && !call.pushed && mode !== 'ptt' && !staffMuted(call, den);
}

/** createHint decides when the hint shows: hear takes each report, and
    whether the member may be told, and gives whether it shows at now */
export function createHint() {
    let talked = 0;
    let shown = -Infinity;
    let stands = false;
    return {
        hear(report, may, now) {
            if (!may) {
                talked = 0;
                // Unmuted, it has done its work; the wait runs on.
                stands = false;
                return false;
            }
            stands &&= now - shown < HINT_SHOWN;
            if (stands) return true;
            const speech = report.speech >= 0 ? report.speech >= SPEECH : report.level > SPEAKING_DB;
            // Held at TALKED, or talk through the wait would show it to a
            // member long quiet.
            talked = Math.min(TALKED, Math.max(0, talked + (speech ? 1 : -1)));
            if (talked < TALKED || now - shown < HINT_WAIT) return false;
            talked = 0;
            shown = now;
            stands = true;
            return true;
        },
    };
}

/** onMicFill calls fn with micFill's answer at each report, and as the
    call changes; it returns a function that stops */
export function onMicFill(fn) {
    let state = { call: null, den: null };
    let last = null;
    const tell = () => fn(micFill(state, last, !!state.speaking?.has('self')));
    const offCall = onCall((s) => {
        // A call's first report is its own.
        if (!s.call) last = null;
        state = s;
        tell();
    });
    const offLevel = onVoiceLevel((report) => {
        last = report;
        tell();
    });
    return () => {
        offCall();
        offLevel();
    };
}

// One hint serves every mute button the page draws, so they show it, and
// wait, together.
const hint = createHint();
const hinted = new Set();
let showing = false;
let stop = null;

function show(on) {
    if (on === showing) return;
    showing = on;
    hinted.forEach((fn) => fn(on));
}

function listen() {
    let state = { call: null, den: null };
    const offCall = onCall((s) => {
        state = s;
        if (!hintable(state, voiceSettings().mode)) show(false);
    });
    const offLevel = onVoiceLevel((report) => show(hint.hear(report, hintable(state, voiceSettings().mode), performance.now())));
    return () => {
        offCall();
        offLevel();
        showing = false;
    };
}

/** onMutedHint calls fn as the hint that they're muted shows and goes; it
    returns a function that stops */
export function onMutedHint(fn) {
    hinted.add(fn);
    stop ||= listen();
    fn(showing);
    return () => {
        hinted.delete(fn);
        if (hinted.size) return;
        stop?.();
        stop = null;
    };
}

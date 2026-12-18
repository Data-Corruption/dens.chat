// An app's sound in a share: the member who shares picks an app in the
// share's row, the shortcut helper reads that app alone, and the watchers
// hear it on the share's sound, sealed, with no word to the den. The apps
// are the prep's, each a tone of its own under a name of its own. The
// share's sound is measured twice, every tone on each side, and the
// microphone's, which a capture gone astray would carry: at its source,
// on the track the page hands the share's encoder, where what the helper
// read is all there is, and at each watcher, as it decodes it.
//
// A measure is a second's: the tone's level over ten windows of 100 ms,
// their powers averaged. Each app plays at -20 dBFS, so a leak of another
// that lasts the second reads -20, one of 15 ms about -40 at most, and one
// of 1.5 ms about -60: nothing but the picked app may read over -60 in any
// second, at the source or at a watcher. Two things that aren't leaks
// would: an encoder makes sums and differences of the tones it's given,
// twice 550 less 440 at 660 Hz among them, at -58 dBFS from Chromium's;
// and a tone cut short spreads across the spectrum, -56 dBFS a hundred
// hertz away: where the player runs dry under load, and where a tap in
// Chromium cuts it by itself, its context dropping a block of 128 frames
// of the stream it reads, or padding one with 10 ms of silence, at the
// source and at a watcher alike. The share as sent has neither: a Firefox
// watcher's tap hears none of them. So the prep's tones stand off each
// other's harmonics and their sums and differences, 300 Hz and more
// apart, and 660 Hz, which no app plays, is measured beside them and held
// to nothing. Each measure starts over a second after its pick, so what
// was on its way of the app picked before, three packets in the socket's
// message and the 40 ms the player holds, is in none of them.
//
//   appsound firefox    bob's Firefox shares the X screen, which has no
//       sound of its own: silence until a pick. alice's Chromium and
//       carol's Firefox watch, and bob's laptop goes on listening to his
//       computer's sound over Relay meanwhile
//   appsound chromium   alice's Chromium shares its fake screen, whose
//       own sound an app's takes the place of and gives back. bob's
//       Firefox and carol's Chromium watch
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { ALICE, BOB, CAROL, HOME, SETTINGS, backFromPane, checks, launch, openSettings, pair, waitFor } from './browsers.mjs';

const { DEN: den } = process.env;
// The browsers play into "speakers", and the apps into the default output:
// nothing a browser plays is among what the helper lists but its own name.
process.env.PULSE_SINK = 'speakers';
const mode = process.argv[2] === 'chromium' ? 'chromium' : 'firefox';
const c = checks();
const report = c.report;
const log = (...a) => console.log('     ', ...a);
const GAME = 'Zebra Game';
const MUSIC = 'Quokka Music';
const TRACKS = 'Tapir Tracks';
const MARKUP = '<img src=x onerror="window.__pwned=1">';
const LAPTOP = { name: 'laptop', instance: 'm2e', port: 18490 };

// The preload keeps each page's peer connections and workers, the
// transforms' options, the voice.share messages it sent, what Relay's
// player counted, and counts the descriptions the den sent and the
// negotiations the page needed.
const PRELOAD = `() => {
    const Orig = window.RTCPeerConnection;
    if (!Orig || window.__pcs) return;
    window.__pcs = [];
    window.__srd = 0;
    window.__nn = 0;
    window.RTCPeerConnection = class extends Orig {
        constructor(...a) { super(...a); window.__pcs.push(this); this.addEventListener('negotiationneeded', () => window.__nn++); }
        setRemoteDescription(...a) { window.__srd++; return super.setRemoteDescription(...a); }
    };
    const W = window.Worker;
    window.__workers = [];
    window.Worker = class extends W { constructor(...a) { super(...a); window.__workers.push(this); } };
    const ST = window.RTCRtpScriptTransform;
    if (ST) window.RTCRtpScriptTransform = class extends ST { constructor(w, o, ...r) { super(w, o, ...r); this.__options = o; } };
    const send = WebSocket.prototype.send;
    window.__shares = [];
    WebSocket.prototype.send = function (data) {
        try { const m = JSON.parse(data); if (m.t === 'voice.share') window.__shares.push({ ...m.d, at: performance.now() }); } catch {}
        return send.call(this, data);
    };
    const Node = window.AudioWorkletNode;
    window.__relay = [];
    if (Node) {
        window.AudioWorkletNode = class extends Node {
            constructor(ctx, name, o) {
                super(ctx, name, o);
                if (name !== 'relay') return;
                const mine = [];
                window.__relay.push(mine);
                this.port.addEventListener('message', (e) => mine.push(e.data));
                // A port the page gives no onmessage hands on nothing
                // until it's started, and the share's player's has none.
                this.port.start();
            }
        };
    }
}`;

// COUNTS is what the page's frames worker counted, as it says.
const COUNTS = `(async () => {
    const all = window.__workers || [];
    for (const w of all) {
        const r = await new Promise((resolve) => {
            const heard = (e) => { if (e.data?.t === 'counts') { w.removeEventListener('message', heard); resolve(e.data); } };
            w.addEventListener('message', heard);
            try { w.postMessage({ t: 'counts' }); } catch { resolve(null); }
            setTimeout(() => resolve(null), 800);
        });
        if (r) return JSON.stringify(r);
    }
    return 'null';
})()`;
const counts = async (s) => JSON.parse(await s.b.eval(COUNTS));
const droppedOf = (track) => Object.values(track?.dropped || {}).reduce((n, x) => n + x, 0);

// SENDER is the share's sound sender: its track, what it sent, and what
// the den's descriptions and the page's negotiations have come to.
const SENDER = `(async () => {
    const pc = window.__pcs.at(-1);
    const t = pc?.getTransceivers().find((x) => x.sender.transform?.__options?.track === 2);
    if (!t) return JSON.stringify({ found: false });
    const out = { found: true, mid: t.mid, track: t.sender.track?.kind || null, label: t.sender.track?.label || '', srd: window.__srd, nn: window.__nn };
    (await t.sender.getStats()).forEach((s) => {
        if (s.type === 'outbound-rtp') Object.assign(out, { bytes: s.bytesSent, packets: s.packetsSent });
    });
    return JSON.stringify(out);
})()`;
const sender = async (s) => JSON.parse(await s.b.eval(SENDER));

// RECEIVER is the watcher's answer for the share's sound section, and how
// many channels its track has.
const RECEIVER = `(() => {
    const v = document.querySelector('section[aria-label="Screen shares"] video:not([aria-label="Your screen"])');
    const track = v?.srcObject?.getAudioTracks()[0];
    const pc = window.__pcs.at(-1);
    const t = track && pc?.getTransceivers().find((x) => x.receiver.track === track);
    if (!t) return JSON.stringify({ found: false });
    const m = pc.localDescription?.sdp.split(/\\r?\\nm=/).find((x) => x.split(/\\r?\\n/).includes('a=mid:' + t.mid));
    return JSON.stringify({ found: true, mid: t.mid, fmtp: m?.split(/\\r?\\n/).filter((l) => l.startsWith('a=fmtp')).join(' | '), channels: track.getSettings().channelCount });
})()`;

// HEAR taps the watcher's share's sound as it decodes it: each second, the
// level of each tone on each side, by Goertzel's filter, in dBFS, a
// full-scale sine reading 0. Over blocks of 100 ms, Hann-windowed, their
// powers averaged: the player plays up to 0.5% fast or slow, which moves a
// tone past a second-long filter, and the window keeps a loud tone 110 Hz
// away out of a quiet one's.
// Each app's tones and the microphone's, then 660 Hz, which is nobody's.
const FREQS = [440, 550, 1045, 1595, 2475, 660];
const hear = (track, list, heardAloud) => `(() => {
    if (window.${list}) return 'already';
    const track = ${track};
    if (!track) return 'no track';
    const ctx = new AudioContext({ sampleRate: 48000 });
    const src = ctx.createMediaStreamSource(new MediaStream([track]));
    const sp = ctx.createScriptProcessor(4096, 2, 2);
    const freqs = ${JSON.stringify(FREQS)};
    const B = 4800;
    const hann = Float32Array.from({ length: B }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / B));
    const goertzel = (x, f) => {
        const k = 2 * Math.cos(2 * Math.PI * f / ctx.sampleRate);
        let sum = 0, blocks = 0;
        for (let at = 0; at + B <= x.length; at += B, blocks++) {
            let s1 = 0, s2 = 0;
            for (let i = 0; i < B; i++) { const s0 = x[at + i] * hann[i] + k * s1 - s2; s2 = s1; s1 = s0; }
            const p = s1 * s1 + s2 * s2 - k * s1 * s2;
            // The window's coherent gain is a half.
            sum += p > 0 ? (4 * Math.sqrt(p) / B) ** 2 : 0;
        }
        const amp = Math.sqrt(sum / blocks);
        return amp > 0 ? Math.round(200 * Math.log10(amp)) / 10 : -999;
    };
    const rms = (x) => { let s = 0; for (const v of x) s += v * v; return s > 0 ? Math.round(100 * Math.log10(s / x.length)) / 10 : -999; };
    let L = new Float32Array(48000), R = new Float32Array(48000), n = 0;
    window.${list} = [];
    sp.onaudioprocess = (e) => {
        const ib = e.inputBuffer;
        const l = ib.getChannelData(0), r = ib.numberOfChannels > 1 ? ib.getChannelData(1) : l;
        for (let i = 0; i < l.length; i++) {
            L[n] = l[i]; R[n] = r[i];
            if (++n === L.length) {
                window.${list}.push({ L: freqs.map((f) => goertzel(L, f)), R: freqs.map((f) => goertzel(R, f)), rmsL: rms(L), rmsR: rms(R) });
                n = 0;
            }
        }
    };
    src.connect(sp);
    // The processor runs only while it leads to the output; the source's
    // tap goes there through silence, so the sharer's browser plays none.
    const out = ctx.createGain();
    out.gain.value = ${heardAloud ? 1 : 0};
    sp.connect(out).connect(ctx.destination);
    ctx.resume();
    return 'listening at ' + ctx.sampleRate;
})()`;
// HEAR taps a watcher's share's sound, and HEAR_SOURCE the sharer's own
// sound sender's track, the app's once one is picked.
const HEAR = hear(`document.querySelector('section[aria-label="Screen shares"] video:not([aria-label="Your screen"])')?.srcObject?.getAudioTracks()[0]`, '__heard', true);
const HEAR_SOURCE = hear(`window.__pcs.at(-1)?.getTransceivers().find((x) => x.sender.transform?.__options?.track === 2)?.sender.track`, '__src', false);

// heard is each tone's level on each side at a watcher over its seconds
// since index from: the median, and the loudest second's.
async function heard(s, from, list = '__heard') {
    const rs = JSON.parse(await s.b.eval(`JSON.stringify(window.${list} || [])`)).slice(from);
    const med = (xs) => xs.sort((a, b) => a - b)[Math.floor(xs.length / 2)];
    const out = { seconds: rs.length, most: {} };
    for (const [i, f] of FREQS.entries()) {
        out[f] = rs.length ? [med(rs.map((r) => r.L[i])), med(rs.map((r) => r.R[i]))] : [-999, -999];
        out.most[f] = rs.length ? Math.max(...rs.map((r) => Math.max(r.L[i], r.R[i]))) : -999;
    }
    out.rms = rs.length ? Math.max(med(rs.map((r) => r.rmsL)), med(rs.map((r) => r.rmsR))) : -999;
    return out;
}
const heardCount = async (s, list = '__heard') => Number(await s.b.eval(`(window.${list} || []).length`));
const show = (h, fs2) => fs2.map((f) => `${f} Hz ${h[f][0]}/${h[f][1]}`).join(', ');
// The most another app's tone, or the microphone's, may read in any second
// (the header has why): at the source, and at a watcher.
const SOURCE = -60;
const OTHER = -60;
const MIC = -60;
const loudest = (h) => FREQS.map((f) => `${f} Hz ${h.most[f]}`).join(', ');

// measure watches the share's sound for secs: what each watcher heard, the
// sharer's worker sealing and each watcher's opening, what the sender
// sent, and whether the den sent a description or the page negotiated.
let watchers = [];
async function measure(S, label, secs = 4) {
    const h0 = await Promise.all(watchers.map((w) => heardCount(w)));
    const s0 = await heardCount(S, '__src');
    const [cs0, tx0] = [await counts(S), await sender(S)];
    const cw0 = await Promise.all(watchers.map(counts));
    await sleep(secs * 1000);
    const [cs1, tx1] = [await counts(S), await sender(S)];
    const cw1 = await Promise.all(watchers.map(counts));
    const out = {
        sealed: Math.round(((cs1?.sound?.sealed ?? 0) - (cs0?.sound?.sealed ?? 0)) / secs),
        kbps: Math.round(((tx1.bytes ?? 0) - (tx0.bytes ?? 0)) * 8 / secs / 1000),
        srd: tx1.srd - tx0.srd, nn: tx1.nn - tx0.nn, label: tx1.label, at: {},
    };
    log(`${label}: sealed ${out.sealed}/s, sent ${out.kbps} kbps; the den's descriptions ${tx0.srd}->${tx1.srd}, negotiations ${tx0.nn}->${tx1.nn}`);
    // The second under way as the measure began holds what came before it.
    out.src = await heard(S, s0 + 1, '__src');
    if (out.src.seconds) log(`  at its source ${show(out.src, FREQS)} (left/right dBFS); its loudest second, ${loudest(out.src)}`);
    for (const [i, w] of watchers.entries()) {
        const h = await heard(w, h0[i] + 1);
        const opened = Math.round(((cw1[i]?.sound?.opened ?? 0) - (cw0[i]?.sound?.opened ?? 0)) / secs);
        // A watcher drops the frames that come before their key does, as
        // its watch starts: what it dropped since the measure began counts.
        const dropped = droppedOf(cw1[i]?.sound) - droppedOf(cw0[i]?.sound);
        log(`  ${w.name}'s ${w.browser} heard ${show(h, FREQS)} (left/right dBFS), rms ${h.rms}; its loudest second, ${loudest(h)}; opened ${opened}/s, dropped ${dropped} (${droppedOf(cw1[i]?.sound)} since it began watching)`);
        out.at[w.name] = { h, opened, dropped };
    }
    return out;
}
const everyWatcher = (m, ok) => watchers.every((w) => ok(m.at[w.name].h, m.at[w.name]));

// recordings counts what Dens records on the sound server now: each app's
// stream it reads for a share, and the default output's monitor for Relay.
function recordings() {
    const out = spawnSync('pactl', ['list', 'source-outputs'], { encoding: 'utf8' }).stdout || '';
    return out.split(/\n(?=Source Output #)/).filter((b) => /application\.name = "Dens"/.test(b)).length;
}

// The picker in the share's row: its button, its menu and its choices.
const BUTTON = `document.querySelector('button[aria-haspopup="menu"][aria-label^="App sound"]')`;
const MENU = `document.querySelector('[role="menu"][aria-label="App sound"]')`;
const label = (s) => s.b.eval(`${BUTTON}?.getAttribute('aria-label') || ''`);
async function openPicker(s) {
    if (await s.b.eval(`!!${MENU}`)) return;
    await s.b.eval(`${BUTTON}.click(), true`, true);
    await waitFor(() => s.b.eval(`!!${MENU}`), `${s.name}'s picker`, 5000);
}
const choices = async (s) => JSON.parse(await s.b.eval(`JSON.stringify([...${MENU}.querySelectorAll('[role="menuitemradio"]')].map((r) => ({
    text: r.textContent.trim(), checked: r.getAttribute('aria-checked') === 'true', own: r.matches('[data-own-browser]') || !!r.querySelector('[data-own-browser]') })))`));
async function pick(s, name) {
    await openPicker(s);
    await waitFor(async () => (await choices(s)).some((r) => r.text.startsWith(name)), `${name} among ${s.name}'s choices`, 10000);
    const clicked = await s.b.eval(`(() => { const r = [...${MENU}.querySelectorAll('[role="menuitemradio"]')].find((x) => x.textContent.trim().startsWith(${JSON.stringify(name)})); if (!r) return false; r.click(); return true; })()`, true);
    if (!clicked) throw new Error(`no choice named ${name}`);
    // A pick closes the picker.
    await waitFor(async () => !(await s.b.eval(`!!${MENU}`)), `${s.name}'s picker closing`, 5000);
}

let real = null;
try {
    const A = ALICE, B = BOB, C = CAROL, L = LAPTOP;
    // The helper, the real one, serves every instance here: it lists the
    // apps and reads the picked one for whichever shares.
    real = spawn(`${HOME}/dens-dev`, ['shortcuts'], { cwd: HOME, stdio: ['ignore', 'ignore', fs.openSync(`${HOME}/helper.log`, 'w')] });
    A.b = await launch('chromium', 9433, { media: true, screen: true, preload: PRELOAD });
    B.b = await launch('firefox', 9434, { media: 'pulse', screen: true, preload: PRELOAD, size: [1400, 860] });
    const launched = Date.now();
    const carols = mode === 'firefox' ? 'firefox' : 'chromium';
    C.b = await launch(carols, 9435, { media: carols === 'firefox' ? 'pulse' : true, preload: PRELOAD });
    A.browser = 'chromium';
    B.browser = 'firefox';
    C.browser = carols;
    const S = mode === 'firefox' ? B : A;
    watchers = [A, B, C].filter((p) => p !== S);
    const name = (s) => (s.browser === 'firefox' ? 'Firefox' : 'Chromium');
    for (const s of [A, B, C]) {
        await pair(s.b, s);
        await s.b.go(`http://localhost:${s.port}/den/${den}`);
        await waitFor(() => s.b.eval(`!!document.querySelector('button[title^="Join the call"]')`), `${s.name}'s voice channel`);
        if (s === A) {
            await s.b.eval(`(async () => {
                const v = await (await fetch('/api/dens/${den}/state')).json();
                await fetch('/api/dens/${den}/settings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ call_limits: { ...v.call_limits, shares: 1, share_bitrate: 2000000 } }) });
                return true;
            })()`);
            await sleep(1000);
        }
        await s.b.eval(`document.querySelector('button[title^="Join the call"]').click(), true`, true);
    }
    for (const s of [A, B, C]) {
        await waitFor(async () => (await s.b.eval(`!!document.querySelector('button[aria-label="Share your screen"]')`))
            && (await s.b.eval(`[...document.querySelectorAll('[role=status]')].some((e) => e.textContent.includes('Connected'))`)), `${s.name} in the call`, 30000);
    }
    for (const s of [A, B, C]) await backFromPane(s.b, s.name);

    // Bob's laptop listens to his first install's sound over Relay, the
    // whole computer's, before the share and through it.
    const relayed = (b) => b.eval(`JSON.stringify((window.__relay.at(-1) || []).at(-1) || null)`).then(JSON.parse);
    let listening = null;
    if (mode === 'firefox') {
        L.b = await launch('chromium', 9547, { preload: PRELOAD });
        await pair(L.b, L);
        await L.b.go(`http://localhost:${L.port}/`);
        await openSettings(L.b, 'Relay');
        const listen = `${SETTINGS}.querySelector('[data-device] [data-listen]')`;
        await waitFor(() => L.b.eval(`${listen}?.textContent.trim() === 'Listen'`), "Listen beside bob's first install", 30000);
        await L.b.eval(`${listen}.click(), true`, true);
        listening = await waitFor(async () => {
            const r = await relayed(L.b);
            return r?.playing && r.packets > 50 ? r : null;
        }, "the laptop playing bob's computer's sound", 30000).catch(() => null);
        report(!!listening, `bob's laptop plays his computer's sound over Relay before he shares: ${JSON.stringify(listening)}`);
    }

    // The share starts with the browser's own sound, or none, nothing
    // picked and nothing of an app read.
    const before = recordings();
    const clicked = await S.b.eval(`(() => { const b = document.querySelector('button[aria-label="Share your screen"]'); if (!b || b.disabled) return 'no'; b.click(); return 'clicked'; })()`, true);
    report(clicked === 'clicked', `${S.name}'s ${name(S)} shares`);
    await waitFor(async () => (await S.b.eval(`!!document.querySelector('[aria-label="Nobody is watching yet"]')`)), `${S.name} live`, 15000);
    const said = JSON.parse(await S.b.eval(`JSON.stringify(window.__shares)`));
    report(said.length === 1 && said[0].on && said[0].sound === true, `the share says it has sound as it starts, with nothing picked: ${JSON.stringify(said.map((m) => ({ on: m.on, sound: m.sound })))}`);
    const offered = await waitFor(() => label(S), "the share's row offering an app's sound", 10000).catch(() => '');
    const quiet = await S.b.eval(`!!document.querySelector('[aria-label="no sound"]')`);
    report(offered === 'App sound: none' && !quiet, `the share's row offers an app's sound, none picked, and doesn't say the share has no sound: "${offered}"`);
    for (const w of watchers) {
        await waitFor(() => w.b.eval(`[...document.querySelectorAll('button')].some((x) => x.textContent.trim() === 'LIVE')`), `${w.name} sees LIVE`);
        await w.b.eval(`[...document.querySelectorAll('button')].find((x) => x.textContent.trim() === 'LIVE').click(), true`, true);
        await waitFor(() => w.b.eval(`(() => { const v = document.querySelector('section[aria-label="Screen shares"] video'); return v && v.videoWidth > 0; })()`), `${w.name} sees the share`, 20000);
    }
    await sleep(2000);
    for (const w of watchers) {
        const hearing = await w.b.eval(HEAR);
        const rx = JSON.parse(await w.b.eval(RECEIVER));
        report(hearing.startsWith('listening') && /stereo=1/.test(rx.fmtp || ''), `${w.name}'s ${name(w)} asks for the share's sound in stereo: ${JSON.stringify(rx)}`);
    }
    await sleep(2500);
    const own = (await sender(S)).label;
    const none = await measure(S, 'nothing picked');
    if (mode === 'firefox') {
        report(none.sealed >= 40 && everyWatcher(none, (h, w) => h.rms < -90 && w.opened >= 40),
            `nothing picked, the share's sound is silence, sealed ${none.sealed} frames a second and opened by each watcher`);
    } else {
        report(own !== '' && none.label === own, `nothing picked, the share carries the browser's own sound: "${own}"`);
    }
    report(recordings() === before, `Dens reads no app before one is picked: ${recordings()} recordings of its own, as before the share (${before})`);

    // The picker lists the apps playing, by name, with the browser Dens is
    // in marked; opening it reads nothing.
    await openPicker(S);
    const listed = await waitFor(async () => {
        const rs = await choices(S);
        return [GAME, MUSIC, MARKUP].every((n) => rs.some((r) => r.text.startsWith(n))) ? rs : null;
    }, 'the apps in the picker', 10000).catch(() => choices(S));
    const first = mode === 'firefox' ? 'None' : "Browser's own";
    report(listed[0]?.text === first && listed[0].checked && listed.filter((r) => r.checked).length === 1,
        `the picker's first choice is "${first}", the one picked: ${JSON.stringify(listed.map((r) => r.text))}`);
    const mine = listed.filter((r) => r.own);
    report(mine.length >= 1 && mine.every((r) => new RegExp(name(S), 'i').test(r.text) && r.text.includes('Includes this call')),
        `the browser Dens is in says picking it includes the call: ${JSON.stringify(mine.map((r) => r.text))}`);
    const drawn = await S.b.eval(`JSON.stringify({ img: !!${MENU}.querySelector('img'), pwned: window.__pwned === 1 })`);
    report(drawn === '{"img":false,"pwned":false}' && listed.some((r) => r.text === MARKUP), `an app whose name is markup shows as its text: ${drawn}`);
    report(recordings() === before, `listing the apps reads none: ${recordings()} recordings`);
    await S.b.shot(`${HOME}/shot-appsound-${mode}-picker.png`).catch(() => {});

    // One app alone, on its two sides, the others and the microphone unheard.
    // Firefox, half a minute after it starts, holds a worker's messages for
    // some 80 ms, once, at work of its own, which runs the player dry: a
    // member's has long been running, so its picks wait that out.
    if (mode === 'firefox') await sleep(Math.max(0, 45000 - (Date.now() - launched)));
    await pick(S, GAME);
    await waitFor(async () => (await label(S)) === `App sound: ${GAME}`, "the row naming the game", 5000).catch(() => {});
    // The sender carries the app's track from here on, which the source's
    // measure taps.
    await waitFor(async () => (await sender(S)).label.includes('MediaStreamAudioDestinationNode') || mode === 'firefox', "the app's track on the sender", 5000).catch(() => {});
    const tapped = await S.b.eval(HEAR_SOURCE);
    report(tapped.startsWith('listening'), `the share's sound is measured at its source too, on the track the page encodes: ${tapped}`);
    await sleep(2500);
    const game = await measure(S, `${GAME} (440 Hz left, 550 Hz right)`);
    report(game.src[440][0] > -26 && game.src[550][1] > -26 && [1045, 1595, 2475].every((f) => game.src.most[f] < SOURCE),
        `at its source ${GAME} is alone: ${show(game.src, [440, 550])}, everything else under ${SOURCE} dBFS in its loudest second (${loudest(game.src)})`);
    report(everyWatcher(game, (h, w) => h[440][0] > -26 && h[550][1] > -26 && h.most[1045] < OTHER && h.most[1595] < OTHER && h.most[2475] < MIC && w.dropped === 0 && w.opened >= 40)
        && game.sealed >= 40 && (await label(S)) === `App sound: ${GAME}`,
        `${GAME} alone reaches every watcher, sealed ${game.sealed} frames a second, the other apps and the microphone under ${OTHER} dBFS in their loudest second`);
    for (const w of watchers) {
        const h = game.at[w.name].h;
        report(h[440][0] - h[440][1] > 20 && h[550][1] - h[550][0] > 20, `in stereo at ${w.name}'s ${name(w)}: ${show(h, [440, 550])}`);
    }
    report(game.srd === 0 && game.nn === 0 && JSON.parse(await S.b.eval(`JSON.stringify(window.__shares)`)).length === 1,
        `the pick tells the den nothing: no description from it (${game.srd}), no negotiation (${game.nn}), no second voice.share`);
    const reading = recordings();
    report(reading === before + 1, `Dens reads the one app: ${reading} recordings of its own, from ${before}`);
    if (mode === 'chromium') report(game.label !== own, `the app's track took the browser's own's place on the sender: "${game.label}"`);

    // Another app: the sound follows, the same track and section. The
    // player starts at its buffer, not past it.
    await pick(S, MUSIC);
    await sleep(1500);
    const music = await measure(S, `${MUSIC} (1045 Hz)`);
    report(music.src[1045][0] > -26 && [440, 550, 1595, 2475].every((f) => music.src.most[f] < SOURCE),
        `at its source ${MUSIC} is alone: ${show(music.src, [1045])}, everything else under ${SOURCE} dBFS in its loudest second (${loudest(music.src)})`);
    report(everyWatcher(music, (h, w) => h[1045][0] > -26 && h.most[440] < OTHER && h.most[550] < OTHER && h.most[1595] < OTHER && h.most[2475] < MIC && w.dropped === 0)
        && music.srd === 0 && music.nn === 0 && (await label(S)) === `App sound: ${MUSIC}`,
        `another app picked, the sound follows with no word to the den: ${show(music.at[watchers[0].name].h, [1045, 440, 550])}`);
    const player = await S.b.eval(`JSON.stringify({ nodes: window.__relay.length, last: (window.__relay.at(-1) || []).at(-1) || null })`).then(JSON.parse);
    report(player.nodes === 1 && player.last?.playing && player.last.depth - player.last.target < 20,
        `one player through both picks, its buffer at ${player.last?.depth} ms of ${player.last?.target}: ${JSON.stringify(player.last)}`);

    // An app that opens a new stream for each track: each is read as it
    // comes, and between them nothing else is, the microphone least of all.
    await pick(S, TRACKS);
    await sleep(1500);
    const tracks = await measure(S, `${TRACKS} (1595 Hz, a second on, 300 ms off)`, 8);
    report(tracks.src.most[1595] > -26 && [440, 550, 1045, 2475].every((f) => tracks.src.most[f] < SOURCE),
        `at its source ${TRACKS} is alone through its tracks: 1595 Hz at most ${tracks.src.most[1595]}, everything else under ${SOURCE} dBFS in its loudest second (${loudest(tracks.src)})`);
    report(everyWatcher(tracks, (h) => h.most[1595] > -26 && h.most[2475] < MIC && h.most[440] < OTHER && h.most[1045] < OTHER),
        `an app's tracks, each a new stream, are heard, and the microphone never: 1595 Hz at most ${tracks.at[watchers[0].name].h.most[1595]}, 2475 Hz at most ${Math.max(...watchers.map((w) => tracks.at[w.name].h.most[2475]))}`);

    if (listening) {
        const now = await relayed(L.b);
        report(now?.playing && now.packets > listening.packets + 3000 && now.dry === listening.dry && now.level !== null,
            `bob's laptop went on playing his computer's sound through the share: ${now?.packets - listening.packets} packets more, never dry (${now?.dry - listening.dry}), at ${now?.level} dB`);
    }

    // None again: silence, or the browser's own back, and nothing read.
    await pick(S, first);
    await sleep(1500);
    const after = await measure(S, `${first} again`);
    if (mode === 'firefox') {
        report(everyWatcher(after, (h) => h.rms < -90) && after.sealed >= 40, `None picked again, the share's sound is silence, still sealed (${after.sealed}/s)`);
    } else {
        // Chromium's fake sound holds every tone a little, so it's told by its
        // track and its level; the next line holds that no app is read.
        report(after.label === own && everyWatcher(after, (h) => h.rms > -60), `the browser's own sound is back on the sender, and heard: "${after.label}"`);
    }
    report((await label(S)) === 'App sound: none' && recordings() === before, `with none picked Dens reads none: ${recordings()} recordings`);

    // The reading ends with the share, and the names went nowhere.
    await pick(S, GAME);
    await waitFor(() => recordings() === before + 1, 'the game read again', 5000).catch(() => {});
    await S.b.eval(`document.querySelector('button[aria-label="Stop sharing your screen"]').click(), true`);
    const ended = await waitFor(() => recordings() === before, 'the reading ended', 5000).then(() => true, () => false);
    const gone = !(await S.b.eval(`!!${BUTTON}`));
    report(ended && gone, `stopping the share ends the reading (${recordings()} recordings) and the picker goes (${gone})`);
    const logs = [await S.b.eval(`fetch('/api/logs').then((r) => r.text())`), fs.readFileSync(`${HOME}/${S.instance}.log`, 'utf8'), fs.readFileSync(`${HOME}/helper.log`, 'utf8')].join('\n');
    const named = ['Zebra', 'Quokka', 'Tapir', 'onerror'].filter((n) => logs.includes(n));
    report(logs.length > 1000 && named.length === 0, `no app's name is in the service's log or the helper's (${logs.length} bytes read): ${JSON.stringify(named)}`);

    // Outside a call the service gives no list and no sound.
    await S.b.eval(`document.querySelector('button[aria-label="Leave the call"]').click(), true`);
    await waitFor(async () => !(await S.b.eval(`!!document.querySelector('button[aria-label="Leave the call"]')`)), `${S.name} out of the call`, 10000);
    const refused = await S.b.eval(`new Promise((resolve) => {
        const ws = new WebSocket('ws://' + location.host + '/api/share/sound');
        const got = [];
        ws.onmessage = (e) => got.push(typeof e.data === 'string' ? e.data : 'binary');
        ws.onopen = () => ws.send(JSON.stringify({ t: 'list', on: true }));
        ws.onclose = () => resolve(JSON.stringify(got));
        setTimeout(() => resolve(JSON.stringify(['open after 3 s', ...got])), 3000);
    })`);
    report(refused === '["{\\"t\\":\\"ended\\",\\"why\\":\\"call\\"}"]', `outside a call the socket ends at once, with no list: ${refused}`);
} catch (e) {
    c.fail(e);
} finally {
    real?.kill();
    // The prep's apps: the track player, then every app's pacat.
    try {
        process.kill(Number(fs.readFileSync(`${HOME}/appsound-tracks.pid`, 'utf8')));
    } catch {
        // Gone already.
    }
    spawnSync('pkill', ['-u', String(process.getuid()), '-f', 'pacat --client-[n]ame=']);
}
c.finish();

// The spike's page leg: a share's sound from one app, through the patched
// page (page.patch). The sharer's page, with DENS_SPIKE_APPSOUND set, puts
// a track of its own on the share's sound sender as the share starts:
// Relay's worklet playing into a MediaStreamAudioDestinationNode, silent
// until window.__appSound.pick names an app, whose sound the service's
// spike socket sends. The watcher measures the share's sound as it
// decodes it, each tone in each channel, and its worker's counts.
//
//   check.sh appsound [firefox|chromium] [CAROL]   who shares: bob's Firefox
//       (the X screen) or alice's Chromium (its fake screen); the other
//       watches, and carol too in the browser CAROL names, if any; with
//       NOBOB=1 in the environment, bob's Firefox stays out
import { spawnSync } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { ALICE, BOB, CAROL, backFromPane, checks, launch, pair, waitFor } from './browsers.mjs';

const { DEN: den } = process.env;
process.env.PULSE_SINK = 'speakers';
const sharerBrowser = process.argv[2] || 'firefox';
const carolBrowser = process.argv[3] || '';
const c = checks();
const report = c.report;
const log = (...a) => console.log('     ', ...a);

// The preload keeps each page's peer connections and workers, the
// transforms' options, the voice.share messages it sent, and counts the
// descriptions the den sent and the negotiations the page needed.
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

// SENDER is the share's sound sender: its transform's track, what it
// sent, its codec and the fmtp both descriptions give its section.
const SENDER = `(async () => {
    const pc = window.__pcs.at(-1);
    const t = pc?.getTransceivers().find((x) => x.sender.transform?.__options?.track === 2);
    if (!t) return JSON.stringify({ found: false });
    const out = { found: true, mid: t.mid, track: t.sender.track?.kind || null, label: t.sender.track?.label, srd: window.__srd, nn: window.__nn };
    const stats = await t.sender.getStats();
    stats.forEach((s) => {
        if (s.type === 'outbound-rtp') Object.assign(out, { bytes: s.bytesSent, packets: s.packetsSent, codecId: s.codecId });
    });
    stats.forEach((s) => { if (s.type === 'codec' && (s.id === out.codecId || !out.codec)) out.codec = { mime: s.mimeType, channels: s.channels, fmtp: s.sdpFmtpLine }; });
    const fmtp = (sdp) => {
        const m = sdp?.split(/\\r?\\nm=/).find((x) => x.includes('a=mid:' + t.mid + '\\r') || x.includes('a=mid:' + t.mid + '\\n'));
        return m?.split(/\\r?\\n/).filter((l) => l.startsWith('a=fmtp') || l.startsWith('a=rtpmap')).join(' | ');
    };
    out.remote = fmtp(pc.remoteDescription?.sdp);
    out.local = fmtp(pc.localDescription?.sdp);
    return JSON.stringify(out);
})()`;
const sender = async (s) => JSON.parse(await s.b.eval(SENDER));
// RECEIVER is the watcher's receiver of the share's sound: its section's
// fmtp in both descriptions, and what it received.
const RECEIVER = `(async () => {
    const v = document.querySelector('section[aria-label="Screen shares"] video:not([aria-label="Your screen"])');
    const track = v?.srcObject?.getAudioTracks()[0];
    const pc = window.__pcs.at(-1);
    const t = track && pc?.getTransceivers().find((x) => x.receiver.track === track);
    if (!t) return JSON.stringify({ found: false });
    const fmtp = (sdp) => {
        const m = sdp?.split(/\\r?\\nm=/).find((x) => /a=mid:/.test(x) && x.split(/\\r?\\n/).includes('a=mid:' + t.mid));
        return m?.split(/\\r?\\n/).filter((l) => l.startsWith('a=fmtp') || l.startsWith('a=rtpmap')).join(' | ');
    };
    const out = { found: true, mid: t.mid, remote: fmtp(pc.remoteDescription?.sdp), local: fmtp(pc.localDescription?.sdp), settings: track.getSettings() };
    (await t.receiver.getStats()).forEach((s) => { if (s.type === 'codec') out.codec = { mime: s.mimeType, channels: s.channels, fmtp: s.sdpFmtpLine }; });
    return JSON.stringify(out);
})()`;

// HEAR taps the watcher's share's sound as it decodes it: each second, the
// level of each tone in each channel, by Goertzel's filter, in dBFS; and
// for the picture against the sound, the moments the picture's right edge
// turns white and the sound starts.
const HEAR = `(() => {
    if (window.__heard) return 'already';
    const v = document.querySelector('section[aria-label="Screen shares"] video:not([aria-label="Your screen"])');
    const track = v?.srcObject?.getAudioTracks()[0];
    if (!track) return 'no track';
    const ctx = new AudioContext({ sampleRate: 48000 });
    const src = ctx.createMediaStreamSource(new MediaStream([track]));
    const sp = ctx.createScriptProcessor(4096, 2, 2);
    const freqs = [440, 550, 660, 1000];
    // Over blocks of 100 ms, 10 Hz wide and Hann-windowed, their powers
    // averaged: the worklet plays up to 0.5% fast or slow, which moves a
    // tone by a few hertz, past a second-long filter's 1 Hz, and the
    // window keeps a loud tone 110 Hz away out of a quiet one's filter.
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
    window.__heard = [];
    window.__channels = 0;
    sp.onaudioprocess = (e) => {
        const ib = e.inputBuffer;
        window.__channels = ib.numberOfChannels;
        const l = ib.getChannelData(0), r = ib.numberOfChannels > 1 ? ib.getChannelData(1) : l;
        for (let i = 0; i < l.length; i++) {
            L[n] = l[i]; R[n] = r[i];
            if (++n === L.length) {
                window.__heard.push({ at: performance.now(), L: freqs.map((f) => goertzel(L, f)), R: freqs.map((f) => goertzel(R, f)), rmsL: rms(L), rmsR: rms(R) });
                n = 0;
            }
        }
    };
    src.connect(sp);
    sp.connect(ctx.destination);
    // The picture and the sound's starts.
    window.__av = { video: [], audio: [] };
    const an = ctx.createAnalyser();
    an.fftSize = 256;
    src.connect(an);
    const buf = new Float32Array(256);
    let loud = false;
    setInterval(() => {
        an.getFloatTimeDomainData(buf);
        let s = 0; for (const x of buf) s += x * x;
        const on = Math.sqrt(s / buf.length) > 0.05;
        if (on && !loud) window.__av.audio.push(performance.now());
        loud = on;
    }, 2);
    const cv = document.createElement('canvas');
    cv.width = 32; cv.height = 18;
    const g = cv.getContext('2d', { willReadFrequently: true });
    let white = false;
    const frame = (now, md) => {
        g.drawImage(v, 0, 0, 32, 18);
        const d = g.getImageData(31, 0, 1, 9).data;
        let sum = 0; for (let i = 0; i < d.length; i += 4) sum += d[i];
        const w = sum / 9 > 128;
        if (w && !white) window.__av.video.push({ now, expected: md.expectedDisplayTime, presented: md.presentationTime });
        white = w;
        v.requestVideoFrameCallback(frame);
    };
    if (v.requestVideoFrameCallback) v.requestVideoFrameCallback(frame);
    ctx.resume();
    window.__hearCtx = ctx;
    return 'listening at ' + ctx.sampleRate;
})()`;

const FREQS = [440, 550, 660, 1000];
// heard is the median of each tone's level in each channel over the
// watcher's seconds since index from.
async function heard(s, from) {
    const all = JSON.parse(await s.b.eval(`JSON.stringify({ heard: window.__heard, channels: window.__channels })`));
    const rs = all.heard.slice(from);
    const med = (xs) => xs.sort((a, b) => a - b)[Math.floor(xs.length / 2)];
    const out = { seconds: rs.length, channels: all.channels };
    for (const [i, f] of FREQS.entries()) {
        out[f] = rs.length ? `${med(rs.map((r) => r.L[i]))}/${med(rs.map((r) => r.R[i]))}` : null;
    }
    out.rms = rs.length ? `${med(rs.map((r) => r.rmsL))}/${med(rs.map((r) => r.rmsR))}` : null;
    return out;
}
const heardCount = async (s) => Number(await s.b.eval(`(window.__heard || []).length`));

// measure watches the share's sound for secs: what the watcher heard, the
// sharer's worker sealing and the watcher's opening, what the sender sent.
let watchers = [];
async function measure(S, W, label, secs = 4) {
    const h0 = await Promise.all(watchers.map(heardCount));
    const [cs0, tx0] = [await counts(S), await sender(S)];
    const cw0 = await Promise.all(watchers.map(counts));
    await sleep(secs * 1000);
    const [cs1, tx1] = [await counts(S), await sender(S)];
    const cw1 = await Promise.all(watchers.map(counts));
    const sealed = Math.round(((cs1?.sound?.sealed ?? 0) - (cs0?.sound?.sealed ?? 0)) / secs);
    const kbps = Math.round(((tx1.bytes ?? 0) - (tx0.bytes ?? 0)) * 8 / secs / 1000);
    const pps = Math.round(((tx1.packets ?? 0) - (tx0.packets ?? 0)) / secs);
    const state = await S.b.eval(`window.__appSound?.state() || 'none'`);
    log(`${label}: sealed ${sealed}/s; sent ${kbps} kbps ${pps} packets/s; offers ${tx0.srd}->${tx1.srd}, negotiationneeded ${tx0.nn}->${tx1.nn}; app ${state}`);
    const out = { sealed, kbps, pps, srd: tx1.srd - tx0.srd, nn: tx1.nn - tx0.nn, tx: tx1, at: {} };
    for (const [i, w] of watchers.entries()) {
        const h = await heard(w, h0[i] + 1);
        const opened = Math.round(((cw1[i]?.sound?.opened ?? 0) - (cw0[i]?.sound?.opened ?? 0)) / secs);
        log(`  ${w.name} (${w.browser}) heard ${JSON.stringify(h)}; opened ${opened}/s, dropped ${droppedOf(cw1[i]?.sound)}`);
        out.at[w.name] = { h, opened, dropped: droppedOf(cw1[i]?.sound) };
    }
    // The first watcher's, as the checks below read them.
    Object.assign(out, out.at[W.name]);
    return out;
}

const level = (h, f, side) => Number(h[f]?.split('/')[side === 'L' ? 0 : 1]);

try {
    const A = ALICE, B = BOB, C = CAROL;
    A.b = await launch('chromium', 9433, { media: true, screen: true, preload: PRELOAD });
    A.browser = 'chromium';
    // NOBOB leaves bob's Firefox out, for a run of Chromium alone.
    const people = [A];
    if (!process.env.NOBOB) {
        B.opts = { media: 'pulse', screen: true, preload: PRELOAD, size: [1400, 860] };
        B.bport = 9434;
        B.b = await launch('firefox', B.bport, B.opts);
        B.browser = 'firefox';
        people.push(B);
    }
    if (carolBrowser) {
        C.opts = { media: true, preload: PRELOAD };
        C.bport = 9435;
        C.b = await launch(carolBrowser, C.bport, C.opts);
        C.browser = carolBrowser;
        people.push(C);
    }
    const S = sharerBrowser === 'firefox' ? B : A;
    watchers = people.filter((p) => p !== S);
    const W = watchers[0];
    // Firefox can hang as it joins a call: a Firefox that isn't in the
    // call within 15 s is killed, by its port, and launched afresh on
    // another, up to ten times; the tries are counted.
    const inCall = (s) => waitFor(async () => (await s.b.eval(`!!document.querySelector('button[aria-label="Share your screen"]')`)) && (await s.b.eval(`[...document.querySelectorAll('[role=status]')].some((e) => e.textContent.includes('Connected'))`)), `${s.name} in the call`, 30000);
    const join = async (s) => {
        await pair(s.b, s);
        await s.b.go(`http://localhost:${s.port}/den/${den}`);
        await waitFor(() => s.b.eval(`!!document.querySelector('button[title^="Join the call"]')`), `${s.name} voice channel`);
        if (s === A) {
            await s.b.eval(`(async () => {
                const v = await (await fetch('/api/dens/${den}/state')).json();
                await fetch('/api/dens/${den}/settings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ call_limits: { ...v.call_limits, shares: 1, share_bitrate: 2000000 } }) });
                return true;
            })()`);
            await sleep(1000);
        }
        await s.b.eval(`document.querySelector('button[title^="Join the call"]').click(), true`, true);
    };
    for (const s of people) {
        if (s.browser !== 'firefox') {
            await join(s);
            await inCall(s);
            continue;
        }
        for (let tries = 1; ; tries++) {
            const joined = Promise.race([join(s).then(() => inCall(s)).then(() => 'in'), sleep(20000).then(() => 'hung')]).catch((e) => `failed: ${e.message}`);
            const r = await joined;
            if (r === 'in') {
                log(`${s.name}'s Firefox is in the call at try ${tries}`);
                break;
            }
            log(`${s.name}'s Firefox, try ${tries}, on port ${s.bport}: ${r}`);
            if (tries === 10) throw new Error(`${s.name}'s Firefox never joined in 10 tries`);
            spawnSync('pkill', ['-KILL', '-f', `firefox-esr.*--remote-debugging-port=${s.bport} `]);
            await sleep(1000);
            s.bport += 10;
            s.b = await launch('firefox', s.bport, s.opts);
        }
    }
    for (const s of people) await backFromPane(s.b, s.name);
    const apps = await S.b.eval(`fetch('/api/spike/apps').then((r) => r.text())`);
    log(`the apps playing, as the service lists them: ${apps}`);

    // The sharer's page makes its track of its own as the share starts.
    await S.b.eval(`localStorage.setItem('DENS_SPIKE_APPSOUND', ''), true`);
    const clicked = await S.b.eval(`(() => { const b = document.querySelector('button[aria-label="Share your screen"]'); if (!b || b.disabled) return 'no'; b.click(); return 'clicked'; })()`, true);
    report(clicked === 'clicked', `${S.name}'s ${sharerBrowser} shares`);
    await waitFor(async () => (await S.b.eval(`!!document.querySelector('[aria-label="Nobody is watching yet"]')`)), `${S.name} live`, 15000);
    const said = JSON.parse(await S.b.eval(`JSON.stringify(window.__shares)`));
    report(said.at(-1)?.on && said.at(-1)?.sound === true, `the share says sound as it starts, with nothing picked: ${JSON.stringify(said)}`);
    for (const w of watchers) {
        await waitFor(() => w.b.eval(`[...document.querySelectorAll('button')].some((x) => x.textContent.trim() === 'LIVE')`), `${w.name} sees LIVE`);
        await w.b.eval(`[...document.querySelectorAll('button')].find((x) => x.textContent.trim() === 'LIVE').click(), true`, true);
        const playing = await waitFor(() => w.b.eval(`(() => { const v = document.querySelector('section[aria-label="Screen shares"] video'); return v && v.videoWidth > 0 ? v.videoWidth + 'x' + v.videoHeight : ''; })()`), `${w.name} sees the share`, 20000).catch((e) => e.message);
        log(`${w.name} (${w.browser}) plays the share at ${playing}`);
    }
    await sleep(2000);
    for (const w of watchers) {
        log(`${w.name} listens: ${await w.b.eval(HEAR)}`);
        log(`${w.name}'s receiver of the share's sound: ${await w.b.eval(RECEIVER)}`);
    }
    const tx = await sender(S);
    log(`the sound sender: ${JSON.stringify(tx)}`);
    report(tx.found && tx.track === 'audio', `${S.name}'s sound sender is sealed (its transform's) and carries the page's track`);
    await sleep(2500);

    const silent = await measure(S, W, 'nothing picked');
    report(silent.sealed >= 40 && silent.opened >= 40 && silent.h.rms !== null && Number(silent.h.rms.split('/')[0]) < -90,
        `nothing picked: silence, sealed and opened at ${silent.sealed} and ${silent.opened} frames a second`);

    log('pick Game:', await S.b.eval(`window.__appSound.pick('Game')`));
    await sleep(1500);
    const game = await measure(S, W, 'Game (440 left, 550 right)');
    report(level(game.h, 440, 'L') > -30 && level(game.h, 550, 'R') > -30 && level(game.h, 660, 'L') < -60 && game.dropped === 0 && game.sealed >= 40,
        `Game alone reaches ${W.name}, sealed: 440 Hz ${game.h[440]}, 550 Hz ${game.h[550]}, Music's 660 Hz ${game.h[660]} (left/right, dBFS)`);
    for (const w of watchers) {
        const h = game.at[w.name].h;
        report(level(h, 440, 'L') - level(h, 440, 'R') > 20 && level(h, 550, 'R') - level(h, 550, 'L') > 20,
            `in stereo at ${w.name}'s ${w.browser}: 440 Hz left ${level(h, 440, 'L')} right ${level(h, 440, 'R')}, 550 Hz left ${level(h, 550, 'L')} right ${level(h, 550, 'R')}`);
    }

    log('pick Music:', await S.b.eval(`window.__appSound.pick('Music')`));
    await sleep(1500);
    const music = await measure(S, W, 'Music (660)');
    report(level(music.h, 660, 'L') > -30 && level(music.h, 440, 'L') < -60 && level(music.h, 550, 'R') < -60 && music.srd === 0 && music.nn === 0,
        `another app picked, the sound follows with no offer: 660 Hz ${music.h[660]}, Game's ${music.h[440]} and ${music.h[550]}; offers ${music.srd}, negotiations ${music.nn}`);

    const swapped = await S.b.eval(`window.__appSound.swap()`);
    log(`replaceTrack onto the sealed sender: ${swapped}`);
    await sleep(1500);
    const after = await measure(S, W, 'Music, on a new track by replaceTrack');
    report(level(after.h, 660, 'L') > -30 && after.sealed >= 40 && after.dropped === 0 && after.srd === 0 && after.nn === 0,
        `a new track by replaceTrack goes on sealed, with no offer: 660 Hz ${after.h[660]}, sealed ${after.sealed}/s, offers ${after.srd}, negotiations ${after.nn}`);

    log('pick Noise:', await S.b.eval(`window.__appSound.pick('Noise')`));
    await sleep(2500);
    const noise = await measure(S, W, 'Noise, for the bitrate', 5);
    log(`the sound sender now: ${JSON.stringify(noise.tx)}`);
    report(noise.kbps > 100, `white noise sends at ${noise.kbps} kbps, ${noise.pps} packets a second`);

    log('pick Clicker:', await S.b.eval(`window.__appSound.pick('Clicker')`));
    await sleep(1000);
    await W.b.eval(`(window.__av.video.length = 0, window.__av.audio.length = 0, true)`);
    await sleep(14000);
    const av = JSON.parse(await W.b.eval(`JSON.stringify(window.__av)`));
    const offsets = [];
    for (const v of av.video) {
        const a = av.audio.find((t) => Math.abs(t - v.now) < 900);
        if (a !== undefined) offsets.push({ now: Math.round(a - v.now), expected: Math.round(a - v.expected) });
    }
    log(`the picture turned white ${av.video.length} times and the sound started ${av.audio.length} times: ${JSON.stringify(av)}`);
    const med = (xs) => xs.sort((a, b) => a - b)[Math.floor(xs.length / 2)];
    report(offsets.length >= 4, `the sound against the picture at ${W.name}, positive when the sound comes later: ${JSON.stringify(offsets.map((o) => o.now))} ms by the frame's callback, median ${med(offsets.map((o) => o.now))}; by its expected display, median ${med(offsets.map((o) => o.expected))}`);

    log('pick none:', await S.b.eval(`window.__appSound.pick('')`));
    await sleep(1500);
    const none = await measure(S, W, 'none again');
    report(none.h.rms !== null && Number(none.h.rms.split('/')[0]) < -90 && none.sealed >= 40, `None picked: silence again, still sealed (${none.sealed}/s)`);

    await S.b.eval(`document.querySelector('button[aria-label="Stop sharing your screen"]')?.click(), true`);
    await sleep(1000);
    const left = await S.b.eval(`fetch('/api/spike/apps').then((r) => r.text())`);
    log(`the apps after the share: ${left}`);
} catch (e) {
    c.fail(e);
}
c.finish();

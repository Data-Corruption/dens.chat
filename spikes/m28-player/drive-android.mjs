// The player spike's WebView leg: the Android app's page, in the Android
// e2e's emulator, driven over DevTools through drive.mjs's webview, with
// no gesture in any evaluation. Runs in the Android container, beside adb,
// and writes its fixtures to /root/fixtures. Spike code.
//
//   ~/node /root/drive-android.mjs SERIAL [checks]
//   ~/node /root/drive-android.mjs SERIAL drift SECONDS   two shipped frames
//       in one page left alone, each one's time against the clock inside it,
//       then ten seeks on one
import fs from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { webview } from '/root/drive.mjs';

const serial = process.argv[2] || 'emulator-5554';
const mode = process.argv[3] || 'checks';
const secs = Number(process.argv[4] || 600);
const NOCOOKIE = 'https://www.youtube-nocookie.com';
const SANDBOX = 'allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox';
const ALLOW = 'autoplay; encrypted-media; picture-in-picture; fullscreen';
const RICK = 'dQw4w9WgXcQ';
const ZOO = 'jNQXAC9IVRw';
const SINTEL = 'eRsGyueVLvQ';
const embed = (id, extra = '', autoplay = true) => `${NOCOOKIE}/embed/${id}?${autoplay ? 'autoplay=1&' : ''}enablejsapi=1${extra}`;
const out = (what, v) => console.log(`${what}: ${typeof v === 'string' ? v : JSON.stringify(v)}`);
fs.mkdirSync('/root/fixtures', { recursive: true });

// The recorder, as drive-player.mjs's.
const REC = `(() => {
    if (window.__yt) return true;
    const yt = window.__yt = { t0: performance.now(), msgs: [], sent: [], marks: [], frame: null, info: {}, states: [] };
    yt.now = () => Math.round(performance.now() - yt.t0);
    yt.on = (where) => (e) => {
        let data = e.data;
        const raw = typeof e.data;
        if (raw === 'string') { try { data = JSON.parse(e.data); } catch {} }
        const m = { ms: yt.now(), wall: Date.now(), where, origin: e.origin, fromFrame: !!yt.frame && e.source === yt.frame.contentWindow, raw, data };
        yt.msgs.push(m);
        if (data && typeof data === 'object') {
            if ((data.event === 'infoDelivery' || data.event === 'initialDelivery') && data.info) Object.assign(yt.info, data.info);
            if (data.event === 'onStateChange') yt.states.push([m.ms, data.info]);
        }
    };
    window.addEventListener('message', yt.on('main'));
    yt.send = (obj) => { yt.sent.push({ ms: yt.now(), data: obj }); yt.frame.contentWindow.postMessage(JSON.stringify(obj), '${NOCOOKIE}'); return true; };
    yt.cmd = (func, args = []) => yt.send({ event: 'command', func, args, id: 1, channel: 'widget' });
    yt.listening = () => yt.send({ event: 'listening', id: 1, channel: 'widget' });
    yt.subscribe = () => ['onReady', 'onStateChange', 'onPlaybackQualityChange', 'onPlaybackRateChange', 'onError', 'onApiChange', 'onVideoProgress', 'onAutoplayBlocked']
        .forEach((e) => yt.cmd('addEventListener', [e]));
    yt.mark = (label) => { yt.marks.push({ ms: yt.now(), label }); return true; };
    yt.reset = () => { yt.t0 = performance.now(); yt.msgs = []; yt.sent = []; yt.marks = []; yt.info = {}; yt.states = []; return true; };
    return true;
})()`;

// FRAME puts the player's frame, 360 by 203 to fit a phone, at the page's
// top left, sandboxed as youtube.jsx's unless sandbox says otherwise.
const FRAME = (src, sandbox = SANDBOX) => `(() => {
    document.querySelectorAll('iframe').forEach((f) => f.remove());
    const f = document.createElement('iframe');
    f.style.cssText = 'position:fixed;left:0;top:0;width:360px;height:203px;border:0;z-index:99999';
    f.title = 'YouTube video';
    ${sandbox ? `f.setAttribute('sandbox', ${JSON.stringify(sandbox)});` : ''}
    f.setAttribute('allow', ${JSON.stringify(ALLOW)});
    f.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
    f.src = ${JSON.stringify(src)};
    __yt.frame = f;
    f.addEventListener('load', () => __yt.mark('frame load'));
    document.body.append(f);
    return true;
})()`;

const INSIDE = `(() => {
    const v = document.querySelector('video');
    return { time: v ? Math.round(v.currentTime * 100) / 100 : null, paused: v ? v.paused : null, muted: v ? v.muted : null,
        state: document.querySelector('.html5-video-player')?.className.match(/(playing|paused|buffering|unstarted|ended)-mode/)?.[1] ?? null,
        text: document.body ? document.body.innerText.replace(/\\s+/g, ' ').trim().slice(0, 100) : null };
})()`;

const b = await webview(serial);
const waitFor = async (fn, what, ms = 15000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
        const v = await fn().catch(() => null);
        if (v) return v;
        await sleep(250);
    }
    throw new Error(`timed out: ${what}`);
};

// The WebView keeps its frames in its one process: the frame's own
// execution context answers what's inside it.
await b.cdp('Runtime.enable');
const inside = async () => {
    const live = new Map();
    for (const e of b.events) {
        if (e.method === 'Runtime.executionContextCreated') live.set(e.params.context.id, e.params.context);
        if (e.method === 'Runtime.executionContextDestroyed') live.delete(e.params.executionContextId);
        if (e.method === 'Runtime.executionContextsCleared') live.clear();
    }
    const ctx = [...live.values()].filter((c) => c.origin === NOCOOKIE && c.auxData?.isDefault).at(-1);
    if (!ctx) return 'no frame context';
    const r = await b.cdp('Runtime.evaluate', { expression: INSIDE, contextId: ctx.id, returnByValue: true });
    return r.result?.value ?? r;
};

// insideEach reads every player's frame, by the start in its address.
const insideEach = async (expression) => {
    const live = new Map();
    for (const e of b.events) {
        if (e.method === 'Runtime.executionContextCreated') live.set(e.params.context.id, e.params.context);
        if (e.method === 'Runtime.executionContextDestroyed') live.delete(e.params.executionContextId);
        if (e.method === 'Runtime.executionContextsCleared') live.clear();
    }
    const outs = [];
    for (const ctx of [...live.values()].filter((c) => c.origin === NOCOOKIE && c.auxData?.isDefault)) {
        const r = await b.cdp('Runtime.evaluate', { expression, contextId: ctx.id, returnByValue: true }).catch(() => null);
        if (r?.result?.value) outs.push(r.result.value);
    }
    return outs;
};

async function fixture(scenario, video, extra = {}) {
    const yt = await b.eval(`({ msgs: __yt.msgs, sent: __yt.sent, marks: __yt.marks })`);
    const file = `/root/fixtures/${scenario}-webview.json`;
    fs.writeFileSync(file, JSON.stringify({ scenario, browser: 'webview', video, ...extra, sent: yt.sent, marks: yt.marks, messages: yt.msgs }, null, 1));
    out(`fixture ${scenario}-webview`, `${yt.msgs.length} messages, ${Math.round(fs.statSync(file).size / 1024)} KB`);
}

async function loadFrame(src, sandbox) {
    await b.eval('__yt.reset()');
    await b.eval(FRAME(src, sandbox));
    await waitFor(() => b.eval(`__yt.marks.some((m) => m.label === 'frame load')`), 'the frame loads');
    await b.eval('(__yt.listening(), __yt.subscribe(), true)');
}

async function outcome(label) {
    await sleep(8000);
    const r = {
        inside: await inside(),
        info: await b.eval(`({ state: __yt.info.playerState, muted: __yt.info.muted, time: __yt.info.currentTime, error: __yt.info.videoData?.errorCode ?? null })`),
        states: await b.eval('__yt.states.map(([, st]) => st)'),
        events: await b.eval(`[...new Set(__yt.msgs.map((m) => m.data?.event))]`),
        origins: await b.eval(`[...new Set(__yt.msgs.map((m) => m.origin + ' ' + m.fromFrame))]`),
    };
    out(label, r);
    return r;
}

async function starts(scenario, which) {
    for (const how of which) {
        await loadFrame(embed(RICK, '', how === 'autoplay'));
        if (how !== 'autoplay') {
            await waitFor(() => b.eval(`__yt.msgs.some((m) => m.data?.event === 'onReady')`), 'onReady').catch(() => {});
            if (how === 'mute+playVideo') await b.eval(`(__yt.mark('mute'), __yt.cmd('mute'))`);
            await b.eval(`(__yt.mark('playVideo'), __yt.cmd('playVideo'))`);
        }
        await outcome(`${scenario}, ${how}`);
        await fixture(`start-${scenario}-${how.replace('+', '-')}`, RICK);
    }
}


async function driftMode() {
    await b.eval(REC);
    // Two frames, side by side, started together; the page's tap first.
    await b.eval(`(() => { document.querySelectorAll('iframe').forEach((f) => f.remove());
        for (const [i, start] of [[0, 1], [1, 2]]) {
            const f = document.createElement('iframe');
            f.style.cssText = 'position:fixed;left:0;top:' + i * 210 + 'px;width:360px;height:203px;border:0;z-index:99999';
            f.setAttribute('sandbox', ${JSON.stringify(SANDBOX)}); f.setAttribute('allow', ${JSON.stringify(ALLOW)}); f.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
            f.src = ${JSON.stringify(NOCOOKIE)} + '/embed/${SINTEL}?autoplay=1&enablejsapi=1&start=' + start;
            document.body.append(f);
        }
        return true; })()`);
    const TRUTH = `(() => { const v = document.querySelector('video'); return { start: new URL(location.href).searchParams.get('start'), now: Date.now(), t: v ? v.currentTime : null, paused: v ? v.paused : null,
        state: document.querySelector('.html5-video-player')?.className.match(/(playing|paused|buffering|unstarted|ended)-mode/)?.[1] ?? null }; })()`;
    await waitFor(async () => (await insideEach(TRUTH)).filter((x) => x.t > 0.5 && !x.paused).length === 2, 'both playing', 30000);
    const T0 = Date.now();
    const samples = [];
    while (Date.now() - T0 < secs * 1000) {
        samples.push({ at: Date.now() - T0, players: await insideEach(TRUTH) });
        await sleep(5000);
    }
    const by = (start) => samples.map((r) => r.players.find((p) => p.start === start)).filter((p) => p && p.t !== null);
    const result = {};
    for (const start of ['1', '2']) {
        const pts = by(start);
        const a = pts[0], z = pts.at(-1);
        result[`player ${start}`] = { samples: pts.length, rate: (z.t - a.t) / ((z.now - a.now) / 1000), playedSeconds: Math.round(z.t - a.t), wallSeconds: Math.round((z.now - a.now) / 1000),
            states: [...new Set(pts.map((p) => p.state))] };
    }
    const diffs = samples.map((r) => {
        const [p, q] = ['1', '2'].map((s) => r.players.find((x) => x.start === s));
        return p && q && p.t !== null && q.t !== null ? Math.round(((p.t - q.t) - (p.now - q.now) / 1000) * 1000) : null;
    }).filter((x) => x !== null);
    result.differenceMs = { first: diffs[0], last: diffs.at(-1), min: Math.min(...diffs), max: Math.max(...diffs) };
    out('webview drift', result);
    fs.writeFileSync('/root/fixtures/drift-samples-webview.json', JSON.stringify({ video: SINTEL, seconds: secs, note: 'two shipped frames in the WebView\'s one page, started together; every 5 s each one\'s video time and the clock inside its frame', samples }, null, 1));
    // Ten seeks on one of them, by command, with the handshake made now.
    await b.eval(`(__yt.reset(), __yt.frame = document.querySelectorAll('iframe')[0], document.querySelectorAll('iframe')[1].remove(), true)`);
    await b.eval('(__yt.listening(), __yt.subscribe(), true)');
    await sleep(1500);
    const seeks = [];
    for (const target of [120, 300, 45, 600, 200, 480, 30, 700, 360, 90]) {
        const sent = await b.eval(`(__yt.mark('seekTo ${target}'), __yt.cmd('seekTo', [${target}, true]), { ms: __yt.now(), wall: Date.now() })`);
        const r = await waitFor(() => b.eval(`(() => {
            const after = __yt.msgs.filter((m) => m.ms >= ${sent.ms});
            const states = after.filter((m) => m.data?.event === 'onStateChange').map((m) => [m.ms - ${sent.ms}, m.data.info]);
            const resumed = after.find((m) => m.data?.event === 'infoDelivery' && m.data.info?.playerState === 1);
            return resumed ? { target: ${target}, playingAfterMs: resumed.ms - ${sent.ms}, atResumeMs: Math.round((resumed.data.info.currentTime - ${target}) * 1000), states } : false;
        })()`), `seek ${target}`, 10000).catch(async () => ({ target, timeout: true, states: await b.eval(`__yt.states.filter(([ms]) => ms >= ${sent.ms})`) }));
        const t = (await insideEach(TRUTH))[0];
        r.truthMs = t ? Math.round((t.t - target - (t.now - sent.wall) / 1000) * 1000) : null;
        seeks.push(r);
        await sleep(3000);
    }
    out('webview seeks', seeks);
    await fixture('seeks', SINTEL, { note: 'the WebView, the shipped frame after ten minutes of play: ten seekTo(t, true) three seconds apart' });
}

try {
  if (mode === 'drift') await driftMode();
  else {
    out('page', await b.eval(`({ url: location.href, ua: navigator.userAgent, width: innerWidth, activation: navigator.userActivation ? navigator.userActivation.hasBeenActive : null })`));
    out('iframe_api', await b.eval(`new Promise((resolve) => {
        const s = document.createElement('script');
        const seen = [];
        document.addEventListener('securitypolicyviolation', (e) => seen.push((e.effectiveDirective || e.violatedDirective) + ' ' + e.blockedURI), { once: true });
        s.onload = () => resolve({ loaded: true, seen });
        s.onerror = () => setTimeout(() => resolve({ loaded: false, seen }), 200);
        s.src = 'https://www.youtube.com/iframe_api';
        document.head.append(s);
    })`));
    await b.eval(REC);

    // No tap anywhere yet.
    await starts('webview-no-tap', ['autoplay', 'playVideo', 'mute+playVideo']);
    // One tap in the page, on a pad of the spike's own over nothing.
    await b.eval(`(() => { const d = document.createElement('div'); d.id = 'spike-pad';
        d.style.cssText = 'position:fixed;left:0;bottom:0;width:100%;height:96px;z-index:99998;background:rgba(0,0,0,0.05)'; document.body.append(d); return true; })()`);
    const h = await b.eval('innerHeight');
    await b.tap(180, h - 40);
    await sleep(500);
    out('after the tap', await b.eval('navigator.userActivation ? navigator.userActivation.hasBeenActive : null'));
    await starts('webview-after-tap', ['autoplay', 'playVideo']);

    // The commands, in one frame's first 25 s.
    await loadFrame(embed(RICK));
    await waitFor(() => b.eval('__yt.info.playerState === 1'), 'playing', 20000).catch(() => {});
    const step = async (label, cmd, args, wait) => {
        if (cmd) await b.eval(`(__yt.mark(${JSON.stringify(label)}), __yt.cmd(${JSON.stringify(cmd)}, ${JSON.stringify(args || [])}))`);
        await sleep(wait);
        return { info: await b.eval(`({ state: __yt.info.playerState, time: __yt.info.currentTime, muted: __yt.info.muted, video: __yt.info.videoData?.video_id })`), inside: await inside() };
    };
    const r = {};
    r.playing = await step('playing', null, null, 4000);
    r.pause = await step('pauseVideo', 'pauseVideo', [], 3000);
    r.play = await step('playVideo', 'playVideo', [], 3000);
    r.seek = await step('seekTo 120', 'seekTo', [120, true], 3000);
    r.mute = await step('mute', 'mute', [], 2000);
    r.unmute = await step('unMute', 'unMute', [], 2000);
    r.load = await step('loadVideoById zoo', 'loadVideoById', [{ videoId: ZOO, startSeconds: 2 }], 5000);
    out('commands', r);
    out('rate while playing', await b.eval(`(() => { const t = __yt.msgs.filter((m) => m.data?.event === 'infoDelivery' && m.data.info && 'currentTime' in m.data.info).map((m) => m.ms);
        const g = t.slice(1).map((x, i) => x - t[i]).sort((a, c) => a - c); return { n: t.length, median: g[Math.floor(g.length / 2)] }; })()`));
    await fixture('commands', RICK, { src: embed(RICK) });

    // A minute each: the shipped frame, and the same unsandboxed.
    for (const [name, sandbox] of [['shipped', SANDBOX], ['unsandboxed', null]]) {
        await loadFrame(embed(SINTEL, `&start=${name === 'shipped' ? 1 : 2}`), sandbox);
        const seen = [];
        for (let i = 0; i < 13; i++) {
            await sleep(5000);
            const x = await inside();
            seen.push(typeof x === 'object' ? `${Math.round(x.time)}${x.paused ? 'p' : ''}` : x);
        }
        out(`a minute, ${name}`, { seen, error: await b.eval('__yt.info.videoData?.errorCode ?? null'), errors: await b.eval(`__yt.msgs.filter((m) => m.data?.event === 'onError').map((m) => m.data.info)`) });
        if (name === 'shipped') await fixture('minute-shipped', SINTEL, { src: embed(SINTEL, '&start=1') });
    }
    await b.eval(`(document.querySelectorAll('iframe, #spike-pad').forEach((e) => e.remove()), true)`);
  }
} finally {
    b.close();
}

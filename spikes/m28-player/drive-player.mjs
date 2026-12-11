// The player spike (spikes/m28-player): whether the page can drive YouTube's
// player and read it, with enablejsapi=1 under the frame's sandbox and the
// page's CSP as shipped, by raw postMessage alone. Spike code. Each phase
// writes its fixtures, each scenario's messages, to ~/fixtures.
//
//   api BROWSER       the CSP and iframe_api; the handshake's variants; the
//                     reports and their rates; the commands; the window case
//   start BROWSER     a start with sound and no click in the frame: the
//                     page with none and after one, the call's window with
//                     none and after one
//   acts BROWSER      the page's commands ten times each, a member's clicks
//                     and keys in the frame, seeks while paused, an end
//   edge BROWSER      a video that refuses embedding, a missing one, a live
//                     stream
//   more BROWSER      listening before the load and twice; seeks on the
//                     shipped frame; a member's acts by script in the frame
//   buffer chromium   buffering with no seek: the frame's video requests held
//   drift SECONDS     two headed Chromiums, frames unsandboxed, left alone
//   probe BROWSER [member|checks], single BROWSER VARIANTS, matrix BROWSER SET
//                     why playback stops at about 42 s: one frame played on,
//                     sandbox variants one at a time, four frames at once
// Some videos (Sintel) stop at about 42 s in this container (error 5), so
// each part plays a fresh frame of one for under about 25 s.
import { setTimeout as sleep } from 'node:timers/promises';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { ALICE, BOB, HOME, launch, pair, waitFor } from './browsers.mjs';

const [, , phase, browser] = process.argv;
const out = (what, v) => console.log(`${what}: ${typeof v === 'string' ? v : JSON.stringify(v)}`);
const SANDBOX = 'allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox';
const ALLOW = 'autoplay; encrypted-media; picture-in-picture; fullscreen';
const RICK = 'dQw4w9WgXcQ';
const ZOO = 'jNQXAC9IVRw';
const SINTEL = 'eRsGyueVLvQ';
const REFUSED = 'MeJVWBSsPAY';
const MISSING = 'aaaaaaaaaaa';
const LIVE = 'rFZHOHl-L8A';
const NOCOOKIE = 'https://www.youtube-nocookie.com';

// embed is youtube.jsx's address with enablejsapi=1, and extra parameters.
const embed = (id, extra = '', autoplay = true) => `${NOCOOKIE}/embed/${id}?${autoplay ? 'autoplay=1&' : ''}enablejsapi=1${extra}`;

// A window: the main page, or one it opened, which evaluates, reads the
// frames in it, takes clicks and keys, and reloads.
function chromiumWindow(b, session, targetId) {
    const attached = new Map();
    const run = async (expression, s) => {
        const r = await b.cdp('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, s);
        if (r.exceptionDetails) throw new Error(r.exceptionDetails.text + ' ' + (r.exceptionDetails.exception?.description || ''));
        return r.result.value;
    };
    const mouse = (type, x, y, extra = {}) => b.cdp('Input.dispatchMouseEvent', { type, x, y, ...extra }, session);
    return {
        session,
        targetId,
        eval: (expression) => run(expression, session),
        async frameEval(match, expression) {
            const { targetInfos } = await b.cdp('Target.getTargets', {}, null);
            const t = targetInfos.filter((x) => x.type === 'iframe' && x.url.includes(match)).at(-1);
            if (!t) return null;
            if (!attached.has(t.targetId)) attached.set(t.targetId, (await b.cdp('Target.attachToTarget', { targetId: t.targetId, flatten: true }, null)).sessionId);
            return run(expression, attached.get(t.targetId));
        },
        async click(x, y) {
            await mouse('mouseMoved', x, y);
            await mouse('mousePressed', x, y, { button: 'left', clickCount: 1 });
            await mouse('mouseReleased', x, y, { button: 'left', clickCount: 1 });
        },
        move: (x, y) => mouse('mouseMoved', x, y),
        async key(code, key) {
            const escape = code === 'Escape';
            const down = escape ? { type: 'rawKeyDown', key: 'Escape', code, windowsVirtualKeyCode: 27 } : { type: 'keyDown', key, code, text: key, windowsVirtualKeyCode: key.toUpperCase().charCodeAt(0) };
            await b.cdp('Input.dispatchKeyEvent', down, session);
            await b.cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: down.key, code, windowsVirtualKeyCode: down.windowsVirtualKeyCode }, session);
        },
        reload: () => b.cdp('Page.reload', {}, session),
        async resize(width, height) {
            const { windowId } = await b.cdp('Browser.getWindowForTarget', { targetId }, null);
            await b.cdp('Browser.setWindowBounds', { windowId, bounds: { width, height } }, null);
        },
        shot: async (file) => {
            const r = await b.cdp('Page.captureScreenshot', { format: 'png' }, session);
            (await import('node:fs')).writeFileSync(file, Buffer.from(r.data, 'base64'));
        },
    };
}

function firefoxWindow(b, context) {
    const run = async (expression, c) => {
        const r = await b.bidi('script.evaluate', { expression: `(async () => JSON.stringify(await (${expression})))()`, target: { context: c }, awaitPromise: true });
        if (r.type === 'exception') throw new Error(JSON.stringify(r.exceptionDetails?.text || r));
        return r.result.value === undefined ? undefined : JSON.parse(r.result.value);
    };
    const pointer = (actions) => b.bidi('input.performActions', { context, actions: [{ type: 'pointer', id: 'mouse', actions }] });
    return {
        context,
        eval: (expression) => run(expression, context),
        async frameEval(match, expression) {
            const { contexts } = await b.bidi('browsingContext.getTree', { root: context });
            const found = [];
            const walk = (c) => {
                if (c.url.includes(match) && c.context !== context) found.push(c.context);
                (c.children || []).forEach(walk);
            };
            contexts.forEach(walk);
            return found.length ? run(expression, found.at(-1)) : null;
        },
        click: (x, y) => pointer([{ type: 'pointerMove', x: Math.round(x), y: Math.round(y) }, { type: 'pointerDown', button: 0 }, { type: 'pointerUp', button: 0 }]),
        move: (x, y) => pointer([{ type: 'pointerMove', x: Math.round(x), y: Math.round(y) }]),
        key: (code, key) => {
            const value = code === 'Escape' ? '\uE00C' : key;
            return b.bidi('input.performActions', { context, actions: [{ type: 'key', id: 'keyboard', actions: [{ type: 'keyDown', value }, { type: 'keyUp', value }] }] });
        },
        reload: () => b.bidi('browsingContext.reload', { context, wait: 'complete' }),
        resize: (width, height) => b.bidi('browsingContext.setViewport', { context, viewport: { width, height } }),
        shot: async (file) => {
            const r = await b.bidi('browsingContext.captureScreenshot', { context });
            (await import('node:fs')).writeFileSync(file, Buffer.from(r.data, 'base64'));
        },
    };
}

const mainWindow = (b) => (b.name === 'chromium' ? chromiumWindow(b, undefined, null) : firefoxWindow(b, b.context));

// openWindow runs open, an expression in the page that opens a window as
// from a click, and returns the window it opened.
async function openWindow(b, open) {
    if (b.name === 'chromium') {
        const pages = async () => (await b.cdp('Target.getTargets', {}, null)).targetInfos.filter((t) => t.type === 'page');
        const before = new Set((await pages()).map((t) => t.targetId));
        await b.eval(open, true);
        const t = await waitFor(async () => (await pages()).find((x) => !before.has(x.targetId)), 'the window');
        const { sessionId } = await b.cdp('Target.attachToTarget', { targetId: t.targetId, flatten: true }, null);
        await b.cdp('Network.enable', {}, sessionId);
        await b.cdp('Page.enable', {}, sessionId);
        return chromiumWindow(b, sessionId, t.targetId);
    }
    const tops = async () => (await b.bidi('browsingContext.getTree', { maxDepth: 0 })).contexts.map((c) => c.context);
    const before = new Set(await tops());
    await b.eval(open, true);
    const context = await waitFor(async () => (await tops()).find((c) => !before.has(c)), 'the window');
    return firefoxWindow(b, context);
}


// The recorder, in the main page's realm: every message the page's window
// and, once listenOn, the call's window hear, with the frame's commands and
// the driver's marks, and the player's info merged as it comes.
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
    yt.listenOn = (w) => { w.addEventListener('message', yt.on('window')); return true; };
    yt.send = (obj, target = '${NOCOOKIE}') => { yt.sent.push({ ms: yt.now(), data: obj }); yt.frame.contentWindow.postMessage(JSON.stringify(obj), target); return true; };
    yt.cmd = (func, args = []) => yt.send({ event: 'command', func, args, id: 1, channel: 'widget' });
    yt.listening = () => yt.send({ event: 'listening', id: 1, channel: 'widget' });
    // subscribe asks for the player's events, as YouTube's own API does
    // once its player is ready.
    yt.subscribe = () => ['onReady', 'onStateChange', 'onPlaybackQualityChange', 'onPlaybackRateChange', 'onError', 'onApiChange', 'onVideoProgress', 'onAutoplayBlocked']
        .forEach((e) => yt.cmd('addEventListener', [e]));
    yt.mark = (label) => { yt.marks.push({ ms: yt.now(), label }); return true; };
    yt.reset = () => { yt.t0 = performance.now(); yt.msgs = []; yt.sent = []; yt.marks = []; yt.info = {}; yt.states = []; return true; };
    return true;
})()`;

// FRAME puts the player's frame, as youtube.jsx builds it, in doc's body,
// fixed at its top left, in place of any before it, and marks its load.
const FRAME = (doc, src, sandbox = SANDBOX) => `(() => {
    const doc = ${doc};
    doc.querySelectorAll('iframe').forEach((f) => f.remove());
    const f = document.createElement('iframe');
    f.style.cssText = 'position:fixed;left:0;top:0;width:640px;height:360px;border:0;z-index:99999';
    f.title = 'YouTube video';
    ${sandbox ? `f.setAttribute('sandbox', ${JSON.stringify(sandbox)});` : ''}
    f.setAttribute('allow', ${JSON.stringify(ALLOW)});
    f.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
    f.src = ${JSON.stringify(src)};
    __yt.frame = f;
    f.addEventListener('load', () => __yt.mark('frame load'));
    doc.body.append(f);
    return true;
})()`;

// What the player shows inside its frame, the ground truth beside its
// reports.
const INSIDE = `(() => {
    const v = document.querySelector('video');
    return { time: v ? Math.round(v.currentTime * 100) / 100 : null, paused: v ? v.paused : null, muted: v ? v.muted : null, volume: v ? v.volume : null,
        ad: !!document.querySelector('.ad-showing'), state: document.querySelector('.html5-video-player')?.className.match(/(playing|paused|buffering|unstarted|ended)-mode/)?.[1] ?? null,
        text: document.body ? document.body.innerText.replace(/\\s+/g, ' ').trim().slice(0, 100) : null };
})()`;

// fixture writes a scenario's messages, as the page heard them.
async function fixture(b, scenario, video, extra = {}) {
    const yt = await b.eval(`({ msgs: __yt.msgs.filter((m) => m.ms >= ${extra.from ?? 0} && m.ms <= ${extra.to ?? 1e12}).map(({ ms, wall, where, origin, fromFrame, raw, data }) => ({ ms, wall, where, origin, fromFrame, raw, data })), sent: __yt.sent, marks: __yt.marks })`);
    const body = { scenario, browser: b.name, video, ...extra, sent: yt.sent, marks: yt.marks, messages: yt.msgs };
    const file = `${HOME}/fixtures/${scenario}-${b.name}.json`;
    fs.writeFileSync(file, JSON.stringify(body, null, 1));
    out(`fixture ${scenario}-${b.name}`, `${yt.msgs.length} messages, ${Math.round(fs.statSync(file).size / 1024)} KB`);
    return yt;
}

// summary says what events came, how many of each, from where.
const SUMMARY = `(() => {
    const by = {};
    for (const m of __yt.msgs) {
        const k = (m.data && m.data.event) || ('raw ' + m.raw);
        by[k] ||= { n: 0, origins: new Set(), fromFrame: new Set(), where: new Set() };
        by[k].n++; by[k].origins.add(m.origin); by[k].fromFrame.add(m.fromFrame); by[k].where.add(m.where);
    }
    return Object.fromEntries(Object.entries(by).map(([k, v]) => [k, { n: v.n, origins: [...v.origins], fromFrame: [...v.fromFrame], where: [...v.where] }]));
})()`;

// infoKeys lists every key the player's info carried, with a sample value.
const INFO_KEYS = `(() => {
    const keys = {};
    for (const m of __yt.msgs) {
        const d = m.data;
        if (!d || typeof d !== 'object') continue;
        const info = d.info;
        if (info && typeof info === 'object') for (const [k, v] of Object.entries(info)) {
            const s = JSON.stringify(v);
            keys[d.event + '.' + k] = s && s.length > 80 ? s.slice(0, 80) + '…' : s;
        } else keys[d.event] = JSON.stringify(info ?? null);
    }
    return keys;
})()`;

// rate says how often infoDelivery carried currentTime between two marks'
// times, as intervals' median and range.
const RATE = (from, to) => `(() => {
    const t = __yt.msgs.filter((m) => m.ms >= ${from} && m.ms < ${to} && m.data?.event === 'infoDelivery' && m.data.info && 'currentTime' in m.data.info).map((m) => m.ms);
    const gaps = t.slice(1).map((x, i) => x - t[i]).sort((a, b) => a - b);
    const all = __yt.msgs.filter((m) => m.ms >= ${from} && m.ms < ${to} && m.data?.event === 'infoDelivery').length;
    return { withTime: t.length, infoDeliveries: all, seconds: Math.round((${to} - ${from}) / 100) / 10, medianGap: gaps[Math.floor(gaps.length / 2)] ?? null, minGap: gaps[0] ?? null, maxGap: gaps.at(-1) ?? null };
})()`;

async function page(who, debug, opts = {}, name = browser) {
    const b = await launch(name, debug, { autoplay: 'gesture', hover: true, size: [1280, 900], ...opts });
    await pair(b, who);
    await b.go(`http://localhost:${who.port}/`);
    await waitFor(() => b.eval(`!!document.querySelector('nav[aria-label=Channels], [data-rail-den], main')`), 'the page');
    await b.eval(REC);
    return b;
}

const frameCenter = (b, doc = 'document') => b.eval(`(() => { const r = ${doc}.querySelector('iframe').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);

async function api() {
    const b = await page(BOB, 9571);
    const main = mainWindow(b);
    try {
        // iframe_api under script-src 'self'.
        out('iframe_api', await b.eval(`new Promise((resolve) => {
            const s = document.createElement('script');
            const seen = [];
            document.addEventListener('securitypolicyviolation', (e) => seen.push((e.effectiveDirective || e.violatedDirective) + ' ' + e.blockedURI), { once: true });
            s.onload = () => resolve({ loaded: true, seen, YT: typeof window.YT });
            s.onerror = () => setTimeout(() => resolve({ loaded: false, seen, YT: typeof window.YT }), 200);
            s.src = 'https://www.youtube.com/iframe_api';
            document.head.append(s);
        })`));

        // A click in the page, so its players may start.
        await main.click(1000, 700);
        // The handshake's variants: what the player sends unasked, after
        // one listening, with origin=, and with widget_referrer=.
        const origin = `http://localhost:${BOB.port}`;
        const variants = [
            ['handshake-none', embed(RICK), false],
            ['handshake-listening', embed(RICK), true],
            ['handshake-origin', embed(RICK, `&origin=${encodeURIComponent(origin)}`), true],
            ['handshake-origin-referrer', embed(RICK, `&origin=${encodeURIComponent(origin)}&widget_referrer=${encodeURIComponent(origin + '/')}`), true],
        ];
        for (const [name, src, listen] of variants) {
            await b.eval('__yt.reset()');
            await b.eval(FRAME('document', src));
            await waitFor(() => b.eval(`__yt.marks.some((m) => m.label === 'frame load')`), 'the frame loads', 15000);
            if (listen) await b.eval('__yt.listening()');
            await sleep(8000);
            const first = await b.eval(`__yt.msgs.slice(0, 4).map((m) => ({ ms: m.ms, event: m.data?.event, origin: m.origin, fromFrame: m.fromFrame }))`);
            out(name, { src, summary: await b.eval(SUMMARY), first, inside: await b.frameEval(RICK, INSIDE) });
            await fixture(b, name, RICK, { src });
        }

        // Reports and commands, on the plain handshake with the player's
        // events asked for: playing, paused, a seek, mute, unmute, another
        // video by loadVideoById.
        await b.eval('__yt.reset()');
        await b.eval(FRAME('document', embed(RICK)));
        await waitFor(() => b.eval(`__yt.marks.some((m) => m.label === 'frame load')`), 'the frame loads', 15000);
        await b.eval('__yt.listening()');
        await waitFor(() => b.eval(`__yt.msgs.some((m) => m.data?.event === 'onReady')`), 'onReady', 10000).catch(() => {});
        await b.eval('(__yt.mark("subscribe"), __yt.subscribe(), true)');
        await waitFor(() => b.eval(`__yt.info.playerState === 1`), 'playing', 15000).catch(() => {});
        const t = {};
        const step = async (label, cmd, args, wait) => {
            t[label] = await b.eval(`(__yt.mark(${JSON.stringify(label)}), __yt.now())`);
            if (cmd) await b.eval(`__yt.cmd(${JSON.stringify(cmd)}, ${JSON.stringify(args || [])})`);
            await sleep(wait);
            return { info: await b.eval(`({ state: __yt.info.playerState, time: __yt.info.currentTime, muted: __yt.info.muted, volume: __yt.info.volume, video: __yt.info.videoData?.video_id })`), inside: await b.frameEval('youtube-nocookie', INSIDE) };
        };
        const r = {};
        r.playing = await step('playing', null, null, 10000);
        r.pause = await step('pauseVideo', 'pauseVideo', [], 10000);
        r.play = await step('playVideo', 'playVideo', [], 6000);
        r.seek = await step('seekTo 120', 'seekTo', [120, true], 6000);
        r.mute = await step('mute', 'mute', [], 3000);
        r.unmute = await step('unMute', 'unMute', [], 3000);
        r.volume = await step('setVolume 30', 'setVolume', [30], 3000);
        r.load = await step('loadVideoById zoo', 'loadVideoById', [{ videoId: ZOO, startSeconds: 2 }], 8000);
        r.end = await step('end', null, null, 0);
        out('commands', r);
        const rates = { playing: await b.eval(RATE(t.playing, t.pauseVideo)), paused: await b.eval(RATE(t.pauseVideo + 1500, t.playVideo)) };
        out('rates', rates);
        out('states', await b.eval('__yt.states'));
        out('info keys', await b.eval(INFO_KEYS));
        await fixture(b, 'commands', RICK, { src: embed(RICK) });

        // The window case: the service's page, opened by a click in the
        // page, the listener on the window, and on the page to see what
        // reaches it. The main page's own frame goes first.
        await b.eval(`(document.querySelectorAll('iframe').forEach((f) => f.remove()), __yt.reset())`);
        const w = await openWindow(b, `(() => {
            window.__w = window.open('/call-window', '', 'popup,width=960,height=580');
            window.__loaded = new Promise((r) => __w.addEventListener('load', r, { once: true }));
            return true;
        })()`);
        await b.eval('__loaded.then(() => __yt.listenOn(__w))');
        await w.click(800, 500);
        await b.eval(FRAME('__w.document', embed(RICK)));
        await waitFor(() => b.eval(`__yt.marks.some((m) => m.label === 'frame load')`), 'the frame loads', 15000);
        await b.eval('(__yt.mark("listening from the page"), __yt.listening())');
        await sleep(6000);
        out('window case, listening sent by the page\'s code', await b.eval(SUMMARY));
        // The same, sent by the window's own realm, as a script there would.
        await b.eval(`(__yt.mark('listening from the window'), true)`);
        await w.eval(`(document.querySelector('iframe').contentWindow.postMessage(JSON.stringify({ event: 'listening', id: 2, channel: 'widget' }), '${NOCOOKIE}'), true)`);
        await sleep(3000);
        out('window case, after listening from the window\'s realm too', await b.eval(`(() => { const t = __yt.marks.find((m) => m.label === 'listening from the window').ms;
            const after = __yt.msgs.filter((m) => m.ms > t); return { main: after.filter((m) => m.where === 'main').length, window: after.filter((m) => m.where === 'window').length }; })()`));
        await b.eval(`(__yt.mark('pauseVideo'), __yt.cmd('pauseVideo'))`);
        await sleep(3000);
        await b.eval(`(__yt.mark('seekTo 60'), __yt.cmd('seekTo', [60, true]))`);
        await sleep(2000);
        await b.eval(`(__yt.mark('playVideo'), __yt.cmd('playVideo'))`);
        await sleep(4000);
        out('window case', { summary: await b.eval(SUMMARY), info: await b.eval(`({ state: __yt.info.playerState, time: __yt.info.currentTime })`), inside: await w.frameEval('youtube-nocookie', INSIDE) });
        await fixture(b, 'window', RICK, { src: embed(RICK), note: 'where says which window heard each message: window is the call window holding the frame, main the opener' });
        await b.eval('(__w.close(), true)');
        await sleep(1000);

        // A fresh window whose frame hears listening first from the
        // window's own realm: where the player answers then.
        await b.eval('__yt.reset()');
        const w2 = await openWindow(b, `(() => {
            window.__w = window.open('/call-window', '', 'popup,width=960,height=580');
            window.__loaded = new Promise((r) => __w.addEventListener('load', r, { once: true }));
            return true;
        })()`);
        await b.eval('__loaded.then(() => __yt.listenOn(__w))');
        await b.eval(FRAME('__w.document', embed(RICK)));
        await waitFor(() => b.eval(`__yt.marks.some((m) => m.label === 'frame load')`), 'the frame loads', 15000);
        await w2.eval(`(document.querySelector('iframe').contentWindow.postMessage(JSON.stringify({ event: 'listening', id: 2, channel: 'widget' }), '${NOCOOKIE}'), true)`);
        await sleep(4000);
        out('window case, listening first from the window\'s realm', await b.eval(SUMMARY));
        await b.eval('(__w.close(), true)');
    } finally {
        await b.close().catch(() => {});
    }
}

// The ground truth for drift: the video's time inside the frame, with the
// frame's own clock, which both browsers share with the container.
const TRUTH = `(() => { const v = document.querySelector('video'); return { now: Date.now(), t: v ? v.currentTime : null, paused: v ? v.paused : null, ad: !!document.querySelector('.ad-showing') }; })()`;

// start puts a player in each page at once, after a click in each, with the
// handshake and the events asked for at the frame's load.
async function startPlayer(b, id, extra = '', sandbox = SANDBOX) {
    await b.eval(FRAME('document', embed(id, extra), sandbox));
    await waitFor(() => b.eval(`__yt.marks.some((m) => m.label === 'frame load')`), 'the frame loads', 15000);
    await b.eval('(__yt.listening(), __yt.subscribe(), true)');
}

async function drift() {
    const secs = Number(process.argv[3] || 600);
    // Two headed Chromiums, their frames unsandboxed: sandboxed, the
    // streams stop at about 42 s here, and Firefox's stop either way.
    const sides = [{ who: ALICE, name: 'chromium', debug: 9581, at: [0, 0] }, { who: BOB, name: 'chromium2', debug: 9582, at: [800, 0] }];
    try {
        for (const s of sides) {
            s.b = await headedChromium(s.debug, s.at, [790, 880]);
            await pair(s.b, s.who);
            await s.b.go(`http://localhost:${s.who.port}/`);
            await s.b.eval(REC);
            await mainWindow(s.b).click(600, 600);
        }
        await Promise.all(sides.map((s) => startPlayer(s.b, SINTEL, '', null)));
        await Promise.all(sides.map((s) => waitFor(() => s.b.eval('__yt.info.playerState === 1'), `${s.name} playing`, 20000)));
        const samples = [];
        const T0 = Date.now();
        let ads = 0;
        while (Date.now() - T0 < secs * 1000) {
            const row = { at: Date.now() - T0 };
            for (const s of sides) {
                const truth = await s.b.frameEval(SINTEL, TRUTH);
                const rep = await s.b.eval(`(() => { const m = [...__yt.msgs].reverse().find((x) => x.data?.event === 'infoDelivery' && x.data.info && 'currentTime' in x.data.info);
                    return m ? { wall: m.wall, t: m.data.info.currentTime, updated: m.data.info.currentTimeLastUpdated_ ?? null } : null; })()`);
                row[s.name] = { truth, report: rep, state: await s.b.eval('__yt.info.playerState'), error: await s.b.eval('__yt.info.videoData?.errorCode ?? null') };
                if (truth?.ad && !s.adSaved) {
                    s.adSaved = true;
                    ads++;
                    const now = await s.b.eval('__yt.now()');
                    await fixture(s.b, 'ad', SINTEL, { from: now - 15000, to: now + 1 });
                }
            }
            samples.push(row);
            await sleep(5000);
        }
        // Each player's rate against the wall clock, and their difference,
        // from position less elapsed wall time.
        const result = {};
        for (const s of sides) {
            const pts = samples.map((r) => r[s.name].truth).filter((x) => x && x.t !== null);
            const a = pts[0], z = pts.at(-1);
            result[s.name] = { samples: pts.length, rate: (z.t - a.t) / ((z.now - a.now) / 1000), offsetStart: a.t - (a.now - T0) / 1000, offsetEnd: z.t - (z.now - T0) / 1000,
                reportLag: samples.map((r) => r[s.name].report && r[s.name].truth ? Math.round((r[s.name].truth.t - r[s.name].report.t) * 1000 - (r[s.name].truth.now - r[s.name].report.wall)) : null).filter((x) => x !== null).slice(0, 8) };
        }
        const diffs = samples.map((r) => {
            const [c, f] = [r.chromium.truth, r.chromium2.truth];
            if (!c || !f || c.t === null || f.t === null) return null;
            // Firefox's position brought to Chromium's sampling moment.
            return Math.round(((c.t - f.t) - (c.now - f.now) / 1000) * 1000);
        }).filter((x) => x !== null);
        result.differenceMs = { first: diffs[0], last: diffs.at(-1), min: Math.min(...diffs), max: Math.max(...diffs) };
        result.ads = ads;
        out('drift', result);
        fs.writeFileSync(`${HOME}/fixtures/drift-samples.json`, JSON.stringify({ video: SINTEL, seconds: secs, unsandboxed: true, note: 'two headed Chromiums, frames without the sandbox; every 5 s: each one\'s video time and clock inside its frame (truth), its latest infoDelivery (report: wall is the page\'s Date.now() as it arrived), and its playerState', samples }, null, 1));
        for (const s of sides) {
            await fixture(s.b, 'drift-first-minute', SINTEL, { to: 60000, unsandboxed: true, note: 'the drift run\'s first minute of messages, a headed Chromium, the frame unsandboxed; the rest is the same infoDelivery every ~270 ms' });
            fs.renameSync(`${HOME}/fixtures/drift-first-minute-chromium.json`, `${HOME}/fixtures/drift-first-minute-${s.name === 'chromium' ? 'chromium1' : s.name}.json`);
            out(`${s.name} errors`, await s.b.eval(`__yt.msgs.filter((m) => m.data?.event === 'onError').map((m) => [m.ms, m.data.info, __yt.info.videoData?.errorCode])`));
        }

        // Seeks and buffering are measured in the more phase, on fresh
        // frames: here, a seek past what's buffered stuck or failed (error 5),
        // sandboxed or not, and a frame playing minutes stopped reporting.
    } finally {
        for (const s of sides) await s.b?.close().catch(() => {});
    }
}

// outcome reads, a few seconds after a start, what the frame shows and
// what the player said.
async function outcome(b, w, match, label, ms = 8000) {
    await sleep(ms);
    const r = {
        inside: await w.frameEval(match, INSIDE).catch((e) => e.message),
        info: await b.eval(`({ state: __yt.info.playerState, muted: __yt.info.muted, volume: __yt.info.volume, time: __yt.info.currentTime })`),
        states: await b.eval('__yt.states.map(([ms, st]) => st)'),
        events: await b.eval(`[...new Set(__yt.msgs.map((m) => m.data?.event))]`),
        blocked: await b.eval(`__yt.msgs.filter((m) => m.data?.event === 'onAutoplayBlocked').map((m) => m.data)`),
    };
    out(label, r);
    return r;
}

// tryStarts tries, in doc, a frame that autoplays, one started by
// playVideo, and one muted then started, and saves each one's messages.
async function tryStarts(b, w, doc, scenario, which = ['autoplay', 'playVideo', 'mute+playVideo']) {
    const res = {};
    for (const how of which) {
        await b.eval('__yt.reset()');
        await b.eval(FRAME(doc, embed(RICK, '', how === 'autoplay')));
        await waitFor(() => b.eval(`__yt.marks.some((m) => m.label === 'frame load')`), 'the frame loads', 15000);
        await b.eval('(__yt.listening(), __yt.subscribe(), true)');
        if (how !== 'autoplay') {
            await waitFor(() => b.eval(`__yt.msgs.some((m) => m.data?.event === 'onReady')`), 'onReady', 10000).catch(() => {});
            if (how === 'mute+playVideo') await b.eval(`(__yt.mark('mute'), __yt.cmd('mute'))`);
            await b.eval(`(__yt.mark('playVideo'), __yt.cmd('playVideo'))`);
        }
        res[how] = await outcome(b, w, 'youtube-nocookie', `${scenario}, ${how}`);
        await fixture(b, `start-${scenario}-${how.replace('+', '-')}`, RICK, { src: embed(RICK, '', how === 'autoplay') });
        await b.eval(`(${doc}.querySelectorAll('iframe').forEach((f) => f.remove()), true)`);
        await sleep(500);
    }
    return res;
}

async function start() {
    const b = await page(BOB, 9571);
    const main = mainWindow(b);
    try {
        // The pane: first with no click in the page at all, then after one.
        await tryStarts(b, main, 'document', 'page-no-click');
        await main.click(1000, 700);
        await tryStarts(b, main, 'document', 'page-after-click', ['autoplay', 'playVideo']);
        // The call's window, opened by a real click in the page, with no
        // click in it; then after one click in it.
        await b.eval(`(() => {
            const btn = document.createElement('button');
            btn.id = 'spike-open';
            btn.textContent = 'open';
            btn.style.cssText = 'position:fixed;left:600px;top:400px;width:100px;height:40px;z-index:2147483647';
            btn.addEventListener('click', () => {
                window.__w = window.open('/call-window', '', 'popup,width=960,height=580');
                window.__loaded = new Promise((r) => __w.addEventListener('load', r, { once: true }));
            });
            document.body.append(btn);
            return true;
        })()`);
        const w = await openWindowBy(b, () => main.click(650, 420));
        await b.eval('__loaded.then(() => true)');
        await tryStarts(b, w, '__w.document', 'window-no-click');
        await w.click(800, 500);
        await tryStarts(b, w, '__w.document', 'window-after-click', ['autoplay', 'playVideo']);
        await b.eval('(__w.close(), true)');
    } finally {
        await b.close().catch(() => {});
    }
}

// openWindowBy opens a window by act, a real click, and returns it.
async function openWindowBy(b, act) {
    if (b.name === 'chromium') {
        const pages = async () => (await b.cdp('Target.getTargets', {}, null)).targetInfos.filter((t) => t.type === 'page');
        const before = new Set((await pages()).map((t) => t.targetId));
        await act();
        const t = await waitFor(async () => (await pages()).find((x) => !before.has(x.targetId)), 'the window');
        const { sessionId } = await b.cdp('Target.attachToTarget', { targetId: t.targetId, flatten: true }, null);
        await b.cdp('Page.enable', {}, sessionId);
        return chromiumWindow(b, sessionId, t.targetId);
    }
    const tops = async () => (await b.bidi('browsingContext.getTree', { maxDepth: 0 })).contexts.map((c) => c.context);
    const before = new Set(await tops());
    await act();
    const context = await waitFor(async () => (await tops()).find((c) => !before.has(c)), 'the window');
    return firefoxWindow(b, context);
}

// echo times, for each command sent, the first report that answers it.
const ECHO = (sent, kind, target) => `(() => {
    const after = __yt.msgs.filter((m) => m.ms >= ${sent} && m.fromFrame);
    const st = after.find((m) => m.data?.event === 'onStateChange' && ${kind === 'seek' ? 'false' : `m.data.info === ${kind === 'pause' ? 2 : 1}`});
    const info = after.find((m) => m.data?.event === 'infoDelivery' && m.data.info && (${kind === 'seek' ? `'currentTime' in m.data.info && Math.abs(m.data.info.currentTime - ${target}) < 3` : `m.data.info.playerState === ${kind === 'pause' ? 2 : 1}`}));
    return { state: st ? st.ms - ${sent} : null, info: info ? info.ms - ${sent} : null, firstAny: after[0] ? after[0].ms - ${sent} : null };
})()`;

async function acts() {
    const b = await page(BOB, 9571);
    const main = mainWindow(b);
    // Each frame gets about 25 s from its load: past ~42 s a sandboxed
    // frame's video requests are refused (error 5), so each part of this
    // phase starts a fresh one.
    let loaded = 0;
    const fresh = async (label) => {
        await b.eval(`__yt.mark(${JSON.stringify(`fresh frame: ${label}`)})`);
        await b.eval(FRAME('document', embed(SINTEL)));
        await waitFor(() => b.eval(`__yt.marks.at(-1).label === 'frame load'`), 'the frame loads', 15000);
        loaded = Date.now();
        await b.eval('(__yt.listening(), __yt.subscribe(), true)');
        await waitFor(() => b.eval(`__yt.states.some(([ms, st]) => ms > __yt.marks.at(-1).ms && st === 1)`), 'playing', 20000);
        await sleep(1000);
    };
    const budget = async (need, label) => { if (Date.now() - loaded + need > 25000) await fresh(label); };
    const dead = (from) => b.eval(`__yt.msgs.some((m) => m.ms >= ${from} && (m.data?.event === 'onError' || (m.data?.event === 'onStateChange' && m.data.info === -1)))`);
    try {
        await main.click(1000, 700);
        await b.eval('__yt.reset()');
        await fresh('command echoes');
        const mark = (label) => b.eval(`(__yt.mark(${JSON.stringify(label)}), __yt.now())`);
        const cmd = async (label, func, args = []) => {
            const at = await mark(label);
            await b.eval(`__yt.cmd(${JSON.stringify(func)}, ${JSON.stringify(args)})`);
            return at;
        };
        // The page's own commands, ten times each: from sending to the
        // first report that answers.
        const echo = { pause: [], play: [], seek: [], dead: false };
        for (let i = 0; i < 10; i++) {
            await budget(3500, 'command echoes');
            let at = await cmd(`command pauseVideo ${i}`, 'pauseVideo');
            await sleep(1200);
            echo.pause.push(await b.eval(ECHO(at, 'pause')));
            at = await cmd(`command playVideo ${i}`, 'playVideo');
            await sleep(1800);
            echo.play.push(await b.eval(ECHO(at, 'play')));
            echo.dead ||= await dead(at);
        }
        for (const t of [200, 260, 320, 380, 440, 500, 560, 620, 680, 740]) {
            await budget(3000, 'seek echoes');
            const at = await cmd(`command seekTo ${t}`, 'seekTo', [t, true]);
            await sleep(2500);
            echo.seek.push(await b.eval(ECHO(at, 'seek', t)));
            echo.dead ||= await dead(at);
        }
        out('command echoes (ms from send to the state report, the infoDelivery that shows it, and the first message)', echo);

        // A member's acts in the frame, by real input, with whether input
        // reached the frame at all.
        const member = {};
        const seq = async (label, act, wait = 3000) => {
            await budget(wait + 500, label);
            const at = await mark(label);
            await act();
            await sleep(wait);
            const r = await b.eval(`(() => { const after = __yt.msgs.filter((m) => m.ms >= ${at} && m.ms < ${at + wait} && m.fromFrame);
                return { states: after.filter((m) => m.data?.event === 'onStateChange').map((m) => [m.ms - ${at}, m.data.info]),
                    infos: after.filter((m) => m.data?.event === 'infoDelivery').length, times: after.filter((m) => m.data?.info?.currentTime !== undefined).slice(0, 3).map((m) => [m.ms - ${at}, Math.round(m.data.info.currentTime * 10) / 10]),
                    other: [...new Set(after.map((m) => m.data?.event).filter((e) => !['infoDelivery', 'onStateChange', 'onVideoProgress'].includes(e)))] }; })()`);
            r.inside = await b.frameEval(SINTEL, INSIDE);
            r.dead = await dead(at);
            member[label] = r;
            return r;
        };
        const counted = () => b.frameEval(SINTEL, `(window.__inputs ||= { pointer: 0, key: 0 }, window.__counting ||= (addEventListener('pointerdown', () => window.__inputs.pointer++, true), addEventListener('keydown', () => window.__inputs.key++, true), true), window.__inputs)`);
        await fresh('member clicks');
        await counted();
        const center = await frameCenter(b);
        await b.move(center.x, center.y);
        await seq('member click (pause)', () => main.click(center.x, center.y));
        await seq('member click (play)', () => main.click(center.x, center.y));
        await seq('member key k (pause)', () => keyIn(b, 'k'));
        await seq('member key k (play)', () => keyIn(b, 'k'));
        member.inputsSeenInFrame1 = await counted();
        await fresh('member seeks');
        await counted();
        await main.click(center.x, center.y);
        await sleep(300);
        await main.click(center.x, center.y);
        await seq('member key ArrowRight (+5 s)', () => keyIn(b, 'ArrowRight'));
        await seq('member key j (-10 s)', () => keyIn(b, 'j'));
        // The progress bar, at 70 %, shown by hovering the player's foot.
        await b.move(center.x, 330);
        await sleep(500);
        const bar = await b.frameEval(SINTEL, `(() => { const r = document.querySelector('.ytp-progress-bar')?.getBoundingClientRect(); return r && r.width ? { x: r.left + r.width * 0.7, y: r.top + r.height / 2 } : null; })()`);
        if (bar) await seq('member clicks the progress bar at 70 %', () => main.click(bar.x, bar.y), 5000);
        else member['member clicks the progress bar at 70 %'] = 'no progress bar found';
        member.inputsSeenInFrame2 = await counted();
        // Seeks while paused: the member's key, then the page's command.
        await fresh('seeks while paused');
        await counted();
        await main.click(center.x, center.y);
        await sleep(1500);
        member['member click to pause, before the paused seeks'] = await b.frameEval(SINTEL, INSIDE);
        await seq('member key ArrowRight while paused', () => keyIn(b, 'ArrowRight'), 3000);
        await seq('command seekTo 100 while paused', () => b.eval(`__yt.cmd('seekTo', [100, true])`), 3000);
        await seq('command playVideo after the paused seeks', () => b.eval(`__yt.cmd('playVideo')`), 3000);
        member.inputsSeenInFrame3 = await counted();
        out("a member's acts in the frame", member);
        out('ads', await b.eval(`__yt.msgs.filter((m) => /adState|"isAd|adPlaying/.test(JSON.stringify(m.data))).length`));
        await fixture(b, 'acts', SINTEL, { note: 'fresh frames for each part (marks "fresh frame: ..."): the page\'s commands ten times each, then a member\'s clicks and keys in the frame, then seeks while paused; marks say what happened when' });

        // An end: the 19 s video from 12 s, played out.
        await b.eval('__yt.reset()');
        await b.eval(FRAME('document', embed(ZOO, '&start=12')));
        await waitFor(() => b.eval(`__yt.marks.some((m) => m.label === 'frame load')`), 'the frame loads', 15000);
        await b.eval('(__yt.listening(), __yt.subscribe(), true)');
        const ended = await waitFor(() => b.eval(`__yt.states.find(([, st]) => st === 0) || false`), 'ended', 30000).catch(() => null);
        await sleep(3000);
        out('ended', { ended, states: await b.eval('__yt.states'), last: await b.eval(`({ state: __yt.info.playerState, time: __yt.info.currentTime, duration: __yt.info.duration })`), inside: await b.frameEval('youtube-nocookie', INSIDE) });
        await fixture(b, 'ended', ZOO, { src: embed(ZOO, '&start=12'), note: 'the 19 s video from 12 s, played out' });
    } finally {
        await b.close().catch(() => {});
    }
}

// keyIn presses a key in whatever has focus, the player's frame after a
// click on it.
async function keyIn(b, key) {
    if (b.name === 'chromium') {
        const codes = { k: ['KeyK', 75, 'k'], j: ['KeyJ', 74, 'j'], ArrowRight: ['ArrowRight', 39] };
        const [code, vk, text] = codes[key];
        await b.cdp('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', key, code, windowsVirtualKeyCode: vk, ...(text ? { text } : {}) });
        await b.cdp('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk });
        return;
    }
    const value = key === 'ArrowRight' ? '' : key;
    await b.bidi('input.performActions', { context: b.context, actions: [{ type: 'key', id: 'keyboard', actions: [{ type: 'keyDown', value }, { type: 'keyUp', value }] }] });
}

async function edge() {
    const b = await page(BOB, 9571);
    const main = mainWindow(b);
    try {
        await main.click(1000, 700);
        for (const [name, id, subscribe] of [['refused', REFUSED, false], ['refused-subscribed', REFUSED, true], ['missing-subscribed', MISSING, true]]) {
            await b.eval('__yt.reset()');
            await b.eval(FRAME('document', embed(id)));
            await waitFor(() => b.eval(`__yt.marks.some((m) => m.label === 'frame load')`), 'the frame loads', 15000);
            await b.eval(`(__yt.listening(), ${subscribe} && __yt.subscribe(), true)`);
            await sleep(8000);
            out(name, { summary: await b.eval(SUMMARY), errors: await b.eval(`__yt.msgs.filter((m) => m.data?.event === 'onError').map((m) => m.data.info)`),
                info: await b.eval(`({ state: __yt.info.playerState, duration: __yt.info.duration, time: __yt.info.currentTime, videoData: __yt.info.videoData })`), inside: await b.frameEval(id, INSIDE) });
            await fixture(b, name, id, { src: embed(id) });
        }
        // A live stream: what tells it, and what a pause and play do, in
        // 25 s of one frame; then seekTo(duration) in a fresh one.
        await b.eval('__yt.reset()');
        await startPlayer(b, LIVE);
        await waitFor(() => b.eval('__yt.info.playerState === 1'), 'the stream playing', 20000).catch(() => {});
        const look = async () => ({ info: await b.eval(`({ state: __yt.info.playerState, time: __yt.info.currentTime, duration: __yt.info.duration, isLive: __yt.info.videoData?.isLive, wall: Date.now(),
            mediaReferenceTime: __yt.info.mediaReferenceTime, progress: __yt.info.progressState ?? null, error: __yt.info.videoData?.errorCode ?? null })`), inside: await b.frameEval(LIVE, INSIDE) });
        const live = {};
        live.playing = await look();
        await sleep(6000);
        live.sixSecondsLater = await look();
        await b.eval(`(__yt.mark('pauseVideo'), __yt.cmd('pauseVideo'))`);
        await sleep(1500);
        live.paused = await look();
        await sleep(8000);
        live.paused8s = await look();
        await b.eval(`(__yt.mark('playVideo'), __yt.cmd('playVideo'))`);
        await sleep(5000);
        live.resumed = await look();
        await fixture(b, 'live', LIVE, { src: embed(LIVE), note: 'played, paused 8 s by command, played' });
        await b.eval('__yt.reset()');
        await startPlayer(b, LIVE);
        await waitFor(() => b.eval('__yt.info.playerState === 1'), 'the stream playing', 20000).catch(() => {});
        live.fresh = await look();
        await b.eval(`(__yt.mark('seekTo 0'), __yt.cmd('seekTo', [0, true]))`);
        await sleep(5000);
        live.seekTo0 = await look();
        await b.eval(`(__yt.mark('seekTo duration'), __yt.cmd('seekTo', [${live.seekTo0.info.duration || 0}, true]))`);
        await sleep(5000);
        live.seekToDuration = await look();
        out('live', live);
        await fixture(b, 'live-seeks', LIVE, { src: embed(LIVE), note: 'a fresh frame: seekTo(0), then seekTo(duration)' });
        out('live info keys', await b.eval(INFO_KEYS));
    } finally {
        await b.close().catch(() => {});
    }
}

// headedChromium is Chromium as a member runs it: headed, on Xvfb's :99,
// with none of the automation flags, so navigator.webdriver is false; the
// checks' launch is headless, which YouTube's streaming refuses after about
// 42 s of a video (error 5, ump.spsrejectfailure). It answers what this
// driver asks of a browser.
async function headedChromium(port, at = [0, 0], size = [1280, 900]) {
    const profile = `/tmp/player-chromium-${port}`;
    fs.rmSync(profile, { recursive: true, force: true });
    const args = [`--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, '--no-sandbox', '--no-first-run', '--no-default-browser-check',
        `--window-size=${size[0]},${size[1]}`, `--window-position=${at[0]},${at[1]}`, '--disable-backgrounding-occluded-windows',
        '--autoplay-policy=document-user-activation-required', '--disable-blink-features=AutomationControlled', 'about:blank'];
    const child = spawn('/usr/bin/chromium', args, { stdio: 'ignore', detached: true, env: { ...process.env, DISPLAY: ':99' } });
    child.unref();
    const target = await waitFor(async () => (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((t) => t.type === 'page'), 'chromium', 30000);
    const version = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
    const ws = new WebSocket(version.webSocketDebuggerUrl);
    await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
    let id = 0;
    const waiting = new Map();
    const events = [];
    ws.onmessage = (e) => {
        const m = JSON.parse(e.data);
        if (m.id === undefined) return void events.push(m);
        const w = waiting.get(m.id);
        if (!w) return;
        waiting.delete(m.id);
        if (m.error) w.reject(new Error(JSON.stringify(m.error))); else w.resolve(m.result);
    };
    const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
        waiting.set(++id, { resolve, reject });
        ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
    const { sessionId } = await send('Target.attachToTarget', { targetId: target.id, flatten: true });
    const cdp = (method, params = {}, session = sessionId) => send(method, params, session || undefined);
    await cdp('Page.enable');
    const attached = new Map();
    const run = async (expression, s, gesture = false) => {
        const r = await cdp('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true, userGesture: gesture }, s);
        if (r.exceptionDetails) throw new Error(r.exceptionDetails.text + ' ' + (r.exceptionDetails.exception?.description || ''));
        return r.result.value;
    };
    const mouse = (type, x, y, extra = {}) => cdp('Input.dispatchMouseEvent', { type, x, y, ...extra });
    return {
        name: 'chromium',
        headed: true,
        cdp,
        events,
        eval: (expression, gesture = false) => run(expression, sessionId, gesture),
        async frameEval(match, expression) {
            const { targetInfos } = await cdp('Target.getTargets', {}, null);
            const t = targetInfos.filter((x) => x.type === 'iframe' && x.url.includes(match)).at(-1);
            if (!t) return null;
            if (!attached.has(t.targetId)) attached.set(t.targetId, (await cdp('Target.attachToTarget', { targetId: t.targetId, flatten: true }, null)).sessionId);
            return run(expression, attached.get(t.targetId));
        },
        async go(url) {
            await cdp('Page.navigate', { url });
            await sleep(1500);
        },
        async click(x, y) {
            await mouse('mouseMoved', x, y);
            await mouse('mousePressed', x, y, { button: 'left', clickCount: 1 });
            await mouse('mouseReleased', x, y, { button: 'left', clickCount: 1 });
        },
        move: (x, y) => mouse('mouseMoved', x, y),
        async close() {
            await send('Browser.close').catch(() => {});
            await sleep(1000);
            fs.rmSync(profile, { recursive: true, force: true });
        },
    };
}

// memberBrowser launches the browser named as near as the spike gets to a
// member's: Chromium headed; Firefox headless, its dom.webdriver.enabled
// pref set false, which didn't clear navigator.webdriver.
async function memberBrowser(name, port) {
    if (name === 'chromium') return headedChromium(port);
    return launch('firefox', port, { prefs: { 'dom.webdriver.enabled': false }, size: [1280, 900], hover: true });
}

async function probe() {
    const kind = process.argv[4] || 'member';
    const b = kind === 'member' ? await memberBrowser(browser, 9591) : await launch(browser, 9591, { autoplay: 'gesture', hover: true, size: [1280, 900] });
    try {
        await pair(b, BOB);
        await b.go(`http://localhost:${BOB.port}/`);
        await b.eval(REC);
        out('webdriver', await b.eval('navigator.webdriver'));
        await mainWindow(b).click(1000, 700);
        await startPlayer(b, SINTEL);
        const rows = [];
        for (let i = 0; i < 16; i++) {
            await sleep(5000);
            rows.push([await b.eval('__yt.info.playerState'), Math.round((await b.frameEval(SINTEL, TRUTH))?.t ?? -1), await b.eval(`__yt.info.videoData?.errorCode ?? null`)]);
        }
        out(`probe ${kind}`, rows);
        out('frame webdriver', await b.frameEval(SINTEL, 'navigator.webdriver'));
    } finally {
        await b.close().catch(() => {});
    }
}

// matrix plays four frames at once in a plain page of no CSP, to tell why
// playback stops at about 42 s: the shipped frame, the same unsandboxed,
// and youtube.com's player with and without the sandbox; and, beside them
// in Dens's page, the frame exactly as youtube.jsx ships it.
async function matrix() {
    const kind = 'member';
    const set = process.argv[4] || 'base';
    fs.mkdirSync('/tmp/plainpage', { recursive: true });
    fs.writeFileSync('/tmp/plainpage/index.html', '<!DOCTYPE html><html><head><meta charset="utf-8"><title>plain</title></head><body></body></html>');
    const server = spawn('python3', ['-m', 'http.server', '8765', '--bind', '127.0.0.1', '--directory', '/tmp/plainpage'], { stdio: 'ignore' });
    const b = kind === 'member' ? await memberBrowser(browser, 9591) : await launch(browser, 9591, { autoplay: 'gesture', hover: true, size: [1280, 900] });
    try {
        if (set === 'dens') {
            await pair(b, BOB);
            await b.go(`http://localhost:${BOB.port}/`);
        } else await b.go('http://localhost:8765/');
        await sleep(1000);
        await mainWindow(b).click(1000, 700);
        const S = SANDBOX;
        const sets = {
            base: [['nocookie-sandboxed', 'n', S], ['nocookie-unsandboxed', 'n', null], ['youtube-sandboxed', 'y', S], ['youtube-unsandboxed', 'y', null]],
            dens: [['shipped, in Dens', 'n', S], ['unsandboxed, in Dens', 'n', null], ['shipped with enablejsapi, in Dens', 'nj', S], ['shipped again, in Dens', 'n', S]],
            flagsA: [['+forms', 'n', S + ' allow-forms'], ['+modals', 'n', S + ' allow-modals'], ['+presentation', 'n', S + ' allow-presentation'], ['+storage-access', 'n', S + ' allow-storage-access-by-user-activation']],
            flagsB: [['+top-navigation-by-user-activation', 'n', S + ' allow-top-navigation-by-user-activation'], ['+downloads', 'n', S + ' allow-downloads'],
                ['+pointer-lock +orientation-lock', 'n', S + ' allow-pointer-lock allow-orientation-lock'],
                ['+all of these', 'n', S + ' allow-forms allow-modals allow-presentation allow-storage-access-by-user-activation allow-top-navigation-by-user-activation allow-downloads allow-pointer-lock allow-orientation-lock']],
        };
        const frames = sets[set].map(([name, host, sandbox], i) => [name, `${host === 'y' ? 'https://www.youtube.com' : NOCOOKIE}/embed/${SINTEL}?autoplay=1${host === 'nj' ? '&enablejsapi=1' : ''}&start=${i + 1}`, sandbox]);
        await b.eval(`(() => { ${JSON.stringify(frames)}.forEach(([name, src, sandboxed], i) => {
            const f = document.createElement('iframe');
            f.style.cssText = 'position:fixed;left:' + (i % 2) * 640 + 'px;top:' + Math.floor(i / 2) * 360 + 'px;width:640px;height:360px;border:0';
            if (sandboxed) f.setAttribute('sandbox', sandboxed);
            f.setAttribute('allow', ${JSON.stringify(ALLOW)});
            f.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
            f.src = src;
            document.body.append(f);
        }); return true; })()`);
        const rows = [];
        for (let i = 0; i < 14; i++) {
            await sleep(5000);
            const row = {};
            for (const [name, src] of frames) {
                const st = await b.frameEval(src.split('&start=')[1] ? 'start=' + src.split('&start=')[1] : src, `(() => { const v = document.querySelector('video'); return v ? Math.round(v.currentTime) + (v.paused ? 'p' : '') : (document.body.innerText.replace(/\\s+/g, ' ').slice(0, 40) || 'none'); })()`).catch((e) => 'x');
                row[name] = st;
            }
            rows.push(row);
        }
        out(`matrix ${browser} ${set}`, rows);
    } finally {
        await b.close().catch(() => {});
        server.kill();
    }
}

// single plays one frame at a time in Dens's page, a minute each, to tell
// which of the sandbox's flags YouTube's streaming wants past ~42 s.
async function single() {
    const b = await memberBrowser(browser, 9591);
    const S = SANDBOX;
    const variants = (process.argv[4] || 'shipped,none,storage,topnav').split(',');
    const sandboxes = { shipped: S, none: null, storage: S + ' allow-storage-access-by-user-activation', topnav: S + ' allow-top-navigation-by-user-activation',
        both: S + ' allow-storage-access-by-user-activation allow-top-navigation-by-user-activation', forms: S + ' allow-forms',
        all: S + ' allow-forms allow-modals allow-presentation allow-storage-access-by-user-activation allow-top-navigation allow-top-navigation-by-user-activation allow-top-navigation-to-custom-protocols allow-downloads allow-pointer-lock allow-orientation-lock' };
    try {
        await pair(b, BOB);
        const res = {};
        for (const [i, spec] of variants.entries()) {
            const [v, id = SINTEL] = spec.split('@');
            await b.go(`http://localhost:${BOB.port}/`);
            await sleep(1000);
            await mainWindow(b).click(1000, 700);
            const src = `${NOCOOKIE}/embed/${id}?autoplay=1&start=${i + 1}`;
            await b.eval(`(() => { const f = document.createElement('iframe'); f.style.cssText = 'position:fixed;left:0;top:0;width:640px;height:360px;border:0;z-index:99999';
                ${sandboxes[v] ? `f.setAttribute('sandbox', ${JSON.stringify(sandboxes[v])});` : ''} f.setAttribute('allow', ${JSON.stringify(ALLOW)}); f.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
                f.src = ${JSON.stringify(src)}; document.body.append(f); return true; })()`);
            const seen = [];
            for (let k = 0; k < 13; k++) {
                await sleep(5000);
                seen.push(await b.frameEval(`start=${i + 1}`, `(() => { const v = document.querySelector('video'); return v ? Math.round(v.currentTime) + (v.paused ? 'p' : '') : 'none'; })()`).catch(() => 'x'));
            }
            res[spec] = seen;
            out(`single ${browser} ${spec}`, { seen, error: await b.frameEval(`start=${i + 1}`, `document.querySelector('.ytp-error')?.innerText.replace(/\\s+/g, ' ').slice(0, 80) ?? document.body.innerText.replace(/\\s+/g, ' ').slice(0, 60)`).catch(() => null) });
        }
    } finally {
        await b.close().catch(() => {});
    }
}

// more: the handshake sent before the frame's load, and twice; seeks on
// the shipped frame, five to a fresh frame, on a video whose seeks work
// here; and a member's pause and play by the player's own button, clicked
// by script inside the frame where real input doesn't reach it (Firefox).
async function more() {
    const b = await page(BOB, 9571);
    const main = mainWindow(b);
    try {
        await main.click(1000, 700);
        // listening before the frame's load.
        await b.eval('__yt.reset()');
        await b.eval(FRAME('document', embed(RICK)));
        await b.eval('(__yt.mark("listening before load"), __yt.listening(), __yt.subscribe(), true)');
        await sleep(6000);
        out('listening before load', await b.eval(SUMMARY));
        await fixture(b, 'handshake-before-load', RICK, { src: embed(RICK), note: 'listening and the subscription sent at once, before the frame loaded' });
        // listening twice after the load: do reports double?
        await b.eval('__yt.reset()');
        await b.eval(FRAME('document', embed(RICK)));
        await waitFor(() => b.eval(`__yt.marks.some((m) => m.label === 'frame load')`), 'the frame loads', 15000);
        await b.eval('(__yt.listening(), __yt.listening(), true)');
        await sleep(6000);
        out('listening twice', { summary: await b.eval(SUMMARY), rate: await b.eval(RATE(2000, 6000)) });
        await fixture(b, 'handshake-twice', RICK, { src: embed(RICK), note: 'listening sent twice after the load' });

        // Seeks on the shipped frame.
        const seeks = [];
        for (const targets of [[60, 150, 30, 120, 90], [170, 45, 100, 10, 200]]) {
            await b.eval('__yt.reset()');
            await startPlayer(b, RICK);
            await waitFor(() => b.eval('__yt.info.playerState === 1'), 'playing', 20000);
            for (const target of targets) {
                const sent = await b.eval(`(__yt.mark('seekTo ${target}'), __yt.cmd('seekTo', [${target}, true]), { ms: __yt.now(), wall: Date.now() })`);
                const r = await waitFor(() => b.eval(`(() => {
                    const after = __yt.msgs.filter((m) => m.ms >= ${sent.ms});
                    const states = after.filter((m) => m.data?.event === 'onStateChange').map((m) => [m.ms - ${sent.ms}, m.data.info]);
                    const resumed = after.find((m) => m.data?.event === 'infoDelivery' && m.data.info?.playerState === 1);
                    const first = after.find((m) => m.data?.event === 'infoDelivery' && m.data.info && 'currentTime' in m.data.info);
                    return resumed ? { target: ${target}, firstReport: [first.ms - ${sent.ms}, Math.round((first.data.info.currentTime - ${target}) * 1000)], playingAfterMs: resumed.ms - ${sent.ms},
                        atResumeMs: Math.round((resumed.data.info.currentTime - ${target}) * 1000), states } : false;
                })()`), `seek ${target}`, 8000).catch(async () => ({ target, timeout: true, states: await b.eval(`__yt.msgs.filter((m) => m.ms >= ${sent.ms} && m.data?.event === 'onStateChange').map((m) => [m.ms - ${sent.ms}, m.data.info])`) }));
                const truth = await b.frameEval(RICK, TRUTH);
                r.truthMs = truth ? Math.round((truth.t - target - (truth.now - sent.wall) / 1000) * 1000) : null;
                seeks.push(r);
                await sleep(2500);
            }
            await fixture(b, `seeks-shipped-${seeks.length}`, RICK, { note: 'the shipped frame: five seekTo(t, true) in its first 25 s' });
        }
        out('seeks on the shipped frame', seeks);

        // A member's pause and play by the player's own button.
        await b.eval('__yt.reset()');
        await startPlayer(b, RICK);
        await waitFor(() => b.eval('__yt.info.playerState === 1'), 'playing', 20000);
        await sleep(1500);
        const act = async (label, expr) => {
            const at = await b.eval(`(__yt.mark(${JSON.stringify(label)}), __yt.now())`);
            const did = await b.frameEval(RICK, expr);
            await sleep(2500);
            return { did, states: await b.eval(`__yt.states.filter(([ms]) => ms >= ${at}).map(([ms, st]) => [ms - ${at}, st])`), inside: await b.frameEval(RICK, INSIDE) };
        };
        const synth = {};
        synth.pause = await act('the play button, clicked in the frame by script', `(() => { const p = document.querySelector('.ytp-play-button'); if (!p) return 'no button'; p.click(); return 'clicked'; })()`);
        synth.play = await act('the play button again', `(() => { const p = document.querySelector('.ytp-play-button'); if (!p) return 'no button'; p.click(); return 'clicked'; })()`);
        synth.videoPause = await act('the video paused inside the frame', `(document.querySelector('video').pause(), 'paused')`);
        synth.videoSeek = await act('the video seeked inside the frame', `(document.querySelector('video').currentTime = 150, 'seeked')`);
        synth.videoPlay = await act('the video played inside the frame', `(document.querySelector('video').play(), 'played')`);
        out("a member's acts by script inside the frame", synth);
        await fixture(b, 'acts-in-frame', RICK, { note: 'a member\'s pause and play stood in for by the player\'s button clicked by script inside the frame, then the video element paused, seeked and played there' });
    } finally {
        await b.close().catch(() => {});
    }
}

// buffer: buffering with no seek, on the shipped frame in the checks'
// Chromium: the frame's video requests held from the moment it plays, until
// it buffers, then let go.
async function buffer() {
    const b = await page(BOB, 9571);
    try {
        await mainWindow(b).click(1000, 700);
        await b.eval('__yt.reset()');
        await b.eval(FRAME('document', embed(RICK)));
        const { targetInfos } = await waitFor(async () => {
            const r = await b.cdp('Target.getTargets', {}, null);
            return r.targetInfos.some((x) => x.type === 'iframe' && x.url.includes(RICK)) && r;
        }, 'the frame target', 15000);
        const t = targetInfos.filter((x) => x.type === 'iframe' && x.url.includes(RICK)).at(-1);
        const { sessionId } = await b.cdp('Target.attachToTarget', { targetId: t.targetId, flatten: true }, null);
        await waitFor(() => b.eval(`__yt.marks.some((m) => m.label === 'frame load')`), 'the frame loads', 15000);
        await b.eval('(__yt.listening(), __yt.subscribe(), true)');
        await waitFor(() => b.eval('__yt.info.playerState === 1'), 'playing', 20000);
        await b.cdp('Fetch.enable', { patterns: [{ urlPattern: '*googlevideo.com*', requestStage: 'Request' }] }, sessionId);
        const at = await b.eval(`(__yt.mark('video requests held'), __yt.now())`);
        const buffering = await waitFor(() => b.eval(`__yt.states.find(([ms, st]) => ms > ${at} && st === 3) || false`), 'buffering', 120000).catch(() => null);
        await sleep(4000);
        const held = b.events.filter((e) => e.method === 'Fetch.requestPaused' && e.sessionId === sessionId);
        const freed = await b.eval(`(__yt.mark('video requests let go'), __yt.now())`);
        for (const e of held) await b.cdp('Fetch.continueRequest', { requestId: e.params.requestId }, sessionId).catch(() => {});
        await b.cdp('Fetch.disable', {}, sessionId);
        const back = await waitFor(() => b.eval(`__yt.states.find(([ms, st]) => ms > ${freed} && st === 1) || false`), 'playing again', 60000).catch(() => null);
        await sleep(2000);
        const r = { held: held.length, bufferingAfterMs: buffering ? buffering[0] - at : 'none within 120 s', backAfterMs: back ? back[0] - freed : 'not within 60 s',
            states: await b.eval(`__yt.states.filter(([ms]) => ms >= ${at}).map(([ms, st]) => [ms - ${at}, st])`),
            reportsWhileBuffering: buffering ? await b.eval(`__yt.msgs.filter((m) => m.ms > ${buffering[0]} && m.ms < ${freed} && m.data?.event === 'infoDelivery').map((m) => [m.ms - ${buffering[0]}, Object.keys(m.data.info).join(',')])`) : null,
            errors: await b.eval(`__yt.msgs.filter((m) => m.data?.event === 'onError').map((m) => m.data.info)`), inside: await b.frameEval(RICK, INSIDE) };
        out('buffering with no seek', r);
        await fixture(b, 'buffering', RICK, { src: embed(RICK), note: 'the shipped frame in the checks\' Chromium: its video requests held by DevTools from the moment it played, until it buffered, then let go' });
    } finally {
        await b.close().catch(() => {});
    }
}

try {
    if (phase === 'api') await api();
    else if (phase === 'buffer') await buffer();
    else if (phase === 'more') await more();
    else if (phase === 'single') await single();
    else if (phase === 'matrix') await matrix();
    else if (phase === 'probe') await probe();
    else if (phase === 'start') await start();
    else if (phase === 'acts') await acts();
    else if (phase === 'edge') await edge();
    else if (phase === 'drift') await drift();
    else throw new Error(`no phase ${phase}`);
    console.log('ALL OK');
    process.exit(0);
} catch (e) {
    console.log(`BAD ${e.stack || e.message}`);
    process.exit(1);
}

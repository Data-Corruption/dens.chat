// The controls spike (spikes/m28-controls): can the page tell a member's own
// act in YouTube's player, a click on the video, its controls or its keys,
// from what the player does by itself, by where the page's focus is? Spike
// code. Each phase writes its fixture, the frame's messages beside the
// page's focus signals and the driver's marks, to ~/fixtures.
//
//   acts BROWSER [headed]   a member's acts in the frame by real input, the
//                           player's own pauses with focus in it and out,
//                           fullscreen, speed and captions
// The frame is youtube.jsx's, under the page's CSP as shipped, fixed at the
// page's top left; Rick Astley plays through in this container, as Sintel
// doesn't.
import { setTimeout as sleep } from 'node:timers/promises';
import fs from 'node:fs';
import { BOB, HOME, launch, pair, waitFor } from './browsers.mjs';

const [, , phase, browser, mode] = process.argv;
const out = (what, v) => console.log(`${what}: ${typeof v === 'string' ? v : JSON.stringify(v)}`);
const SANDBOX = 'allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox';
const ALLOW = 'autoplay; encrypted-media; picture-in-picture; fullscreen';
const RICK = 'dQw4w9WgXcQ';
const NOCOOKIE = 'https://www.youtube-nocookie.com';
const embed = (id) => `${NOCOOKIE}/embed/${id}?autoplay=1&enablejsapi=1`;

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

// The recorder, in the page's realm: every message the frame sends, the
// commands the page sends, the driver's marks, and the page's focus
// signals, each with what the page can read of its focus at that moment:
// whether its active element is the frame, whether the document has the
// focus, its visibility and what's fullscreen. A poll every 25 ms catches
// a change no event reports.
const REC = `(() => {
    if (window.__yt) return true;
    const yt = window.__yt = { t0: performance.now(), msgs: [], sent: [], marks: [], sig: [], frame: null, info: {}, states: [] };
    yt.now = () => Math.round(performance.now() - yt.t0);
    addEventListener('message', (e) => {
        if (!yt.frame || e.source !== yt.frame.contentWindow) return;
        let data = e.data;
        try { data = JSON.parse(e.data); } catch {}
        yt.msgs.push({ ms: yt.now(), data, inFrame: document.activeElement === yt.frame, has: document.hasFocus() });
        if (data && (data.event === 'infoDelivery' || data.event === 'initialDelivery') && data.info) Object.assign(yt.info, data.info);
        if (data && data.event === 'onStateChange') yt.states.push([yt.now(), data.info]);
    });
    const st = () => ({ active: document.activeElement === yt.frame ? 'frame' : (document.activeElement ? document.activeElement.tagName : null),
        has: document.hasFocus(), vis: document.visibilityState,
        fs: document.fullscreenElement ? (document.fullscreenElement === yt.frame ? 'frame' : document.fullscreenElement.tagName) : null });
    yt.st = st;
    const sig = (what) => yt.sig.push({ ms: yt.now(), what, ...st() });
    addEventListener('blur', () => sig('window blur'));
    addEventListener('focus', () => sig('window focus'));
    document.addEventListener('visibilitychange', () => sig('visibility'));
    document.addEventListener('fullscreenchange', () => sig('fullscreen'));
    let last = '';
    setInterval(() => { const s = JSON.stringify(st()); if (s !== last) { last = s; sig('poll'); } }, 25);
    yt.watchFrame = () => { for (const e of ['pointerenter', 'pointerleave', 'focus', 'blur']) yt.frame.addEventListener(e, () => sig('frame ' + e)); return true; };
    yt.send = (obj) => { yt.sent.push({ ms: yt.now(), data: obj }); yt.frame.contentWindow.postMessage(JSON.stringify(obj), '${NOCOOKIE}'); return true; };
    yt.cmd = (func, args = []) => yt.send({ event: 'command', func, args, id: 1, channel: 'widget' });
    yt.listening = () => yt.send({ event: 'listening', id: 1, channel: 'widget' });
    yt.subscribe = () => ['onReady', 'onStateChange', 'onPlaybackRateChange', 'onError', 'onVideoProgress', 'onAutoplayBlocked']
        .forEach((e) => yt.cmd('addEventListener', [e]));
    yt.home = () => {
        let h = document.querySelector('[data-spike-home]');
        if (!h) { h = document.createElement('div'); h.dataset.spikeHome = ''; h.tabIndex = -1; h.style.cssText = 'position:fixed;left:700px;top:0;width:1px;height:1px'; document.body.append(h); }
        h.focus({ preventScroll: true });
        return true;
    };
    yt.mark = (label) => { yt.marks.push({ ms: yt.now(), label, ...st() }); return yt.now(); };
    return true;
})()`;

const FRAME = (src) => `(() => {
    document.querySelectorAll('iframe[data-spike]').forEach((f) => f.remove());
    const f = document.createElement('iframe');
    f.dataset.spike = '';
    f.style.cssText = 'position:fixed;left:0;top:0;width:640px;height:360px;border:0;z-index:99999';
    f.title = 'YouTube video';
    f.setAttribute('sandbox', ${JSON.stringify(SANDBOX)});
    f.setAttribute('allow', ${JSON.stringify(ALLOW)});
    f.setAttribute('allowfullscreen', '');
    f.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
    f.src = ${JSON.stringify(src)};
    __yt.frame = f;
    f.addEventListener('load', () => __yt.mark('frame load'));
    document.body.append(f);
    __yt.watchFrame();
    return true;
})()`;

// Inside the frame: the video's own state, whether input reaches the frame,
// and where the player's controls are, in the frame's pixels, which are the
// page's, since the frame sits at its top left.
const INSIDE = `(() => {
    window.__inputs ||= { pointer: 0, key: 0 };
    window.__counting ||= (addEventListener('pointerdown', () => window.__inputs.pointer++, true), addEventListener('keydown', () => window.__inputs.key++, true), true);
    const v = document.querySelector('video');
    const rect = (sel) => { const e = document.querySelector(sel); if (!e) return null; const r = e.getBoundingClientRect(); return { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) }; };
    const p = document.querySelector('.html5-video-player');
    return { time: v ? Math.round(v.currentTime * 10) / 10 : null, paused: v ? v.paused : null, rate: v ? v.playbackRate : null,
        hasFocus: document.hasFocus(), inputs: window.__inputs,
        ad: !!document.querySelector('.ad-showing'), fs: !!document.fullscreenElement,
        menu: [...document.querySelectorAll('[role=menu], [role=dialog], .ytp-popup')].some((e) => e.getClientRects().length && getComputedStyle(e).display !== 'none' && getComputedStyle(e).visibility !== 'hidden' && !e.classList.contains('ytp-unmute')), captions: !!document.querySelector('.ytp-caption-segment'),
        mode: p ? (p.className.match(/(playing|paused|buffering|unstarted|ended)-mode/) || [])[1] || null : null,
        play: rect('.player-control-play-pause-icon'), settings: rect('.player-settings-icon'), progress: rect('.ytPlayerProgressBarDragContainer'), fullscreen: rect('.fullscreen-icon'), cc: rect('.ytmClosedCaptioningButtonButton'),
        classes: [...new Set([...document.querySelectorAll('button, [role=slider], [class*=progress]')].map((e) => (e.getAttribute('aria-label') || '') + '|' + String(e.className).slice(0, 60)))].slice(0, 40) };
})()`;
const inside = (b) => b.frameEval('youtube-nocookie', INSIDE);

// keyIn presses a key in whatever has focus, the frame after a click in it.
const VK = { ArrowRight: [39, 'ArrowRight'], ArrowLeft: [37, 'ArrowLeft'], Escape: [27, 'Escape'], '>': [190, 'Period'], '<': [188, 'Comma'] };
const BIDI = { ArrowRight: 0xE014, ArrowLeft: 0xE012, Escape: 0xE00C };
async function keyIn(b, key, { shift = false, hold = 0 } = {}) {
    if (b.name === 'chromium') {
        const [vk, code] = VK[key] || [key.toUpperCase().charCodeAt(0), `Key${key.toUpperCase()}`];
        const text = key.length === 1 ? key : undefined;
        const modifiers = shift ? 8 : 0;
        if (shift) await b.cdp('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Shift', code: 'ShiftLeft', windowsVirtualKeyCode: 16, modifiers });
        const down = { type: text ? 'keyDown' : 'rawKeyDown', key, code, windowsVirtualKeyCode: vk, modifiers, ...(text ? { text } : {}) };
        await b.cdp('Input.dispatchKeyEvent', down);
        // A held key repeats, as the browser's own auto-repeat does.
        for (let i = 0; i < hold; i++) {
            await sleep(60);
            await b.cdp('Input.dispatchKeyEvent', { ...down, autoRepeat: true });
        }
        await b.cdp('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk, modifiers });
        if (shift) await b.cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Shift', code: 'ShiftLeft', windowsVirtualKeyCode: 16 });
        return;
    }
    const value = BIDI[key] ? String.fromCharCode(BIDI[key]) : key;
    const actions = [];
    if (shift) actions.push({ type: 'keyDown', value: String.fromCharCode(0xE008) });
    actions.push({ type: 'keyDown', value });
    for (let i = 0; i < hold; i++) actions.push({ type: 'pause', duration: 60 }, { type: 'keyDown', value });
    actions.push({ type: 'keyUp', value });
    if (shift) actions.push({ type: 'keyUp', value: String.fromCharCode(0xE008) });
    await b.bidi('input.performActions', { context: b.context, actions: [{ type: 'key', id: 'keyboard', actions }] });
}

// span says what came between two of the page's times: the frame's state
// changes, its times as they jumped, its rate changes and other events,
// and the page's focus signals, each relative to from.
const SPAN = (from, to) => `(() => {
    const m = __yt.msgs.filter((x) => x.ms >= ${from} && x.ms < ${to});
    const rel = (x) => x.ms - ${from};
    let prev = null;
    const jumps = [];
    for (const x of m) {
        const t = x.data && x.data.info && typeof x.data.info === 'object' ? x.data.info.currentTime : undefined;
        if (typeof t !== 'number' || x.data.event !== 'infoDelivery') continue;
        if (prev && Math.abs(t - prev.t - (x.ms - prev.ms) / 1000) > 1) jumps.push([rel(x), Math.round(prev.t * 10) / 10, Math.round(t * 10) / 10]);
        prev = { t, ms: x.ms };
    }
    return {
        states: m.filter((x) => x.data && x.data.event === 'onStateChange').map((x) => [rel(x), x.data.info]),
        jumps,
        rates: m.filter((x) => x.data && (x.data.event === 'onPlaybackRateChange' || (x.data.event === 'infoDelivery' && x.data.info && typeof x.data.info === 'object' && 'playbackRate' in x.data.info))).map((x) => [rel(x), x.data.event === 'onPlaybackRateChange' ? x.data.info : x.data.info.playbackRate]).filter((r, i, a) => i === 0 || r[1] !== a[i - 1][1]),
        other: [...new Set(m.map((x) => x.data && x.data.event).filter((e) => !['infoDelivery', 'onStateChange', 'onVideoProgress'].includes(e)))],
        sig: __yt.sig.filter((x) => x.ms >= ${from} && x.ms < ${to}).map((x) => [rel(x), x.what, x.active, x.has, x.fs].filter((v) => v !== null)),
    };
})()`;

async function page(debug, opts = {}) {
    const b = await launch(browser, debug, { autoplay: 'gesture', hover: true, size: [1280, 900], ...opts });
    await pair(b, BOB);
    await b.go(`http://localhost:${BOB.port}/`);
    await waitFor(() => b.eval(`!!document.querySelector('nav[aria-label=Channels], [data-rail-den], main')`), 'the page');
    await b.eval(REC);
    return b;
}

async function acts() {
    // Headed Firefox, on the container's Xvfb, to see whether real input
    // reaches a cross-origin frame there, as BiDi's didn't headless.
    const b = await page(9581, mode === 'headed' ? { screen: true } : {});
    const main = mainWindow(b);
    const results = {};
    const mark = (label) => b.eval(`__yt.mark(${JSON.stringify(label)})`);
    const seq = async (label, act, wait = 3000) => {
        const at = await mark(label);
        await act();
        await sleep(wait);
        const r = await b.eval(SPAN(at, at + wait));
        r.inside = await inside(b);
        delete r.inside.classes;
        results[label] = r;
        out(label, r);
        return r;
    };
    const fresh = async () => {
        await b.eval(FRAME(embed(RICK)));
        await waitFor(() => b.eval(`__yt.marks.at(-1).label === 'frame load'`), 'the frame loads', 15000);
        await b.eval('(__yt.listening(), __yt.subscribe(), true)');
        await waitFor(() => b.eval(`__yt.info.playerState === 1`), 'playing', 20000);
        await sleep(1500);
        await inside(b);
    };
    const PAGE = [1000, 700];
    const CENTER = [320, 150];
    // need puts the player playing or paused by the page's own command,
    // with the focus where it is, before an act that needs it.
    const need = async (playing) => {
        const now = await inside(b);
        if (now.paused === !playing) return now;
        await b.eval(`__yt.cmd(${JSON.stringify(playing ? 'playVideo' : 'pauseVideo')})`);
        await sleep(1500);
        const after = await inside(b);
        if (after.paused === playing) throw new Error(`the player isn't ${playing ? 'playing' : 'paused'} before the next act`);
        return after;
    };
    const step = async (label, playing, act, wait) => {
        const before = playing === null ? await inside(b) : await need(playing);
        const r = await seq(label, act, wait);
        r.before = { paused: before.paused, time: before.time };
        return r;
    };
    const rect = (r, fx = 0.5) => [r.x + r.w * fx, r.y + r.h / 2];
    try {
        await main.click(...PAGE);
        await fresh();
        const at = await inside(b);
        out('controls', at);

        // Sticky: the focus stays in the frame from the first click.
        await step('hover over the video', true, () => main.move(...CENTER), 1500);
        await step('click the video (pause)', true, () => main.click(...CENTER));
        await step('click the video again (play)', false, () => main.click(...CENTER));
        await step('click the page', null, () => main.click(...PAGE), 1500);
        await main.move(...CENTER);
        await sleep(400);
        await step('click its play button (pause)', true, async () => { await main.move(...rect(at.play)); await main.click(...rect(at.play)); });
        await step('click its play button again (play)', false, () => main.click(...rect(at.play)));
        await step('click its progress bar at 30%, playing', true, async () => { await main.move(...rect(at.progress, 0.3)); await main.click(...rect(at.progress, 0.3)); });
        await step('key ArrowRight, playing', true, () => keyIn(b, 'ArrowRight'));
        await step('key ArrowRight held (8 repeats), playing', true, () => keyIn(b, 'ArrowRight', { hold: 8 }), 3500);
        await step('key k (pause)', true, () => keyIn(b, 'k'));
        await step('key k (play)', false, () => keyIn(b, 'k'));
        await step('key j (-10 s), paused', false, () => keyIn(b, 'j'));
        await step('click its progress bar at 60%, paused', false, async () => { await main.move(...rect(at.progress, 0.6)); await main.click(...rect(at.progress, 0.6)); });

        // The player by itself, with the focus in the page, then in the
        // frame.
        await step('click the page, before the player acts by itself', null, () => main.click(...PAGE), 1500);
        await step('the player pauses itself, focus in the page', true, () => b.frameEval('youtube-nocookie', `(document.querySelector('video').pause(), true)`));
        await step('the player plays itself, focus in the page', false, () => b.frameEval('youtube-nocookie', `(document.querySelector('video').play(), true)`));
        await step('click the video, to put the focus there (pause)', true, () => main.click(...CENTER));
        await step('the player plays itself, focus in the frame', false, () => b.frameEval('youtube-nocookie', `(document.querySelector('video').play(), true)`));
        await step('the player pauses itself, focus in the frame', true, () => b.frameEval('youtube-nocookie', `(document.querySelector('video').pause(), true)`));

        // Taking the focus back: the page focuses an element of its own
        // after an act, so the next click in the frame is its own signal.
        // What it costs: keys, a held key, the settings menu, fullscreen.
        await step('click the video (pause), before the page takes the focus back', true, () => main.click(...CENTER));
        await step('the page takes the focus back', null, () => b.eval('__yt.home()'), 1500);
        await step('click the video again (play), after', false, () => main.click(...CENTER));
        await step('the page takes the focus back, again', null, () => b.eval('__yt.home()'), 1500);
        await step('key k, the focus in the page', true, () => keyIn(b, 'k'));
        await step('click the video (pause), then key k (play)', true, async () => { await main.click(...CENTER); await sleep(1500); await keyIn(b, 'k'); }, 3500);
        await step('a held ArrowRight, the focus taken back halfway', true, async () => {
            const held = keyIn(b, 'ArrowRight', { hold: 8 });
            await sleep(250);
            await b.eval('__yt.home()');
            await held;
        }, 3500);
        await step('click the video, to put the focus there', true, () => main.click(...CENTER));
        await main.move(...CENTER);
        await sleep(400);
        const set = (await inside(b)).settings;
        await step('click its settings button', null, async () => { if (set) { await main.move(...rect(set)); await main.click(...rect(set)); } }, 1500);
        await step('the page takes the focus back, the menu open', null, () => b.eval('__yt.home()'), 1500);
        await step('click its fullscreen button', null, async () => { await main.move(...rect(at.fullscreen)); await main.click(...rect(at.fullscreen)); }, 2500);
        await step('the page takes the focus back, in fullscreen', null, () => b.eval('__yt.home()'), 2500);
        await step('key k, in fullscreen, the focus taken back', null, () => keyIn(b, 'k'));
        await b.frameEval('youtube-nocookie', '(document.fullscreenElement && document.exitFullscreen(), true)').catch(() => {});

        const all = await b.eval('({ msgs: __yt.msgs, sent: __yt.sent, marks: __yt.marks, sig: __yt.sig })');
        const file = `${HOME}/fixtures/controls-${b.name}${mode === 'headed' ? '-headed' : ''}.json`;
        fs.writeFileSync(file, JSON.stringify({ scenario: 'controls', browser: b.name, headed: mode === 'headed', video: RICK, results, ...all }, null, 1));
        out('fixture', `${file}, ${all.msgs.length} messages`);
    } finally {
        await b.close().catch(() => {});
    }
}

try {
    if (phase === 'acts') await acts();
    else throw new Error(`no phase ${phase}`);
    console.log('ALL OK');
    process.exit(0);
} catch (e) {
    console.log(`BAD ${e.stack || e.message}`);
    process.exit(1);
}

// The window spike (spikes/m28-window): whether YouTube's player, framed as
// chat/youtube.jsx frames it, plays in a window the page opens and draws
// into, and what of the call's pane works drawn there. Spike code.
//
//   referrer BROWSER       the player in the main page, in a blank window,
//                          in the service's blank page, and in a blank
//                          window after document.open(); when the page can
//                          be drawn into; what a reload loads
//   pane BROWSER KIND HOW  bob's call's pane in a window, KIND blank or
//                          page, HOW root (as a share's window) or portal:
//                          layout, tips, menus, the foot, a share, the
//                          voice keys
import { setTimeout as sleep } from 'node:timers/promises';
import { ALICE, BOB, HOME, launch, pair, waitFor } from './browsers.mjs';

const [, , phase, browser, kind = 'blank', how = 'root'] = process.argv;
const { DEN: den } = process.env;
const VIDEO = 'dQw4w9WgXcQ';
const SANDBOX = 'allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox';
const ALLOW = 'autoplay; encrypted-media; picture-in-picture; fullscreen';
const out = (what, v) => console.log(`${what}: ${typeof v === 'string' ? v : JSON.stringify(v)}`);

// What the player says inside its frame.
const STATE = `(() => {
    const v = document.querySelector('video');
    const err = document.querySelector('.ytp-error');
    return { referrer: document.referrer, ancestors: location.ancestorOrigins ? [...location.ancestorOrigins] : null,
        error: err ? err.innerText.replace(/\\s+/g, ' ').trim().slice(0, 160) : null, ad: !!document.querySelector('.ad-showing'),
        text: document.body ? document.body.innerText.replace(/\\s+/g, ' ').trim().slice(0, 160) : null,
        time: v ? Math.round(v.currentTime * 10) / 10 : null, paused: v ? v.paused : null, muted: v ? v.muted : null };
})()`;

// FRAME builds the player's frame as youtube.jsx does, from the page's
// document, and puts it in doc's body, fixed at its top left.
const FRAME = (doc, start, policy = 'strict-origin-when-cross-origin') => `(() => {
    const doc = ${doc};
    const f = document.createElement('iframe');
    f.style.cssText = 'position:fixed;left:0;top:0;width:640px;height:360px;border:0;z-index:99999';
    f.title = 'YouTube video';
    f.setAttribute('sandbox', ${JSON.stringify(SANDBOX)});
    f.setAttribute('allow', ${JSON.stringify(ALLOW)});
    f.setAttribute('referrerpolicy', ${JSON.stringify(policy)});
    f.src = 'https://www.youtube-nocookie.com/embed/${VIDEO}?autoplay=1&start=${start}';
    doc.body.append(f);
    return true;
})()`;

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

// referer is what Chromium's network events saw sent for the frame's
// address: its Referer and its referrer policy.
function referer(b, match) {
    if (b.name !== 'chromium') return 'not read in Firefox';
    const sent = b.events.filter((e) => e.method === 'Network.requestWillBeSent' && e.params.request.url.includes(match));
    const extra = b.events.filter((e) => e.method === 'Network.requestWillBeSentExtraInfo' && sent.some((s) => s.params.requestId === e.params.requestId));
    if (!sent.length) return 'no request seen';
    const h = (headers) => Object.entries(headers || {}).find(([k]) => k.toLowerCase() === 'referer')?.[1] ?? null;
    return { policy: sent[0].params.request.referrerPolicy, header: h(sent[0].params.request.headers), extra: extra.map((e) => h(e.params.headers)) };
}

// player watches a frame for its first word: playing, an ad, an error, or
// nothing within ms, which a click in its window's middle then tries.
async function player(b, w, start, label, shot) {
    const match = `start=${start}`;
    const read = async () => (await w.frameEval(match, STATE).catch((e) => ({ failed: e.message }))) || null;
    const first = await read();
    const settled = async (ms) => {
        let last = null;
        const end = Date.now() + ms;
        while (Date.now() < end) {
            last = await read();
            if (last && (last.error || last.ad || (last.time !== null && last.time > start + 1 && !last.paused))) return last;
            await sleep(1000);
        }
        return last;
    };
    let st = await settled(15000);
    const result = { label, first, autoplay: st, referer: referer(b, match) };
    if (!st || (!st.error && !st.ad && !(st.time > start + 1))) {
        // A click in the player, as a member would give it.
        const box = await w.eval(`(() => { const f = [...document.querySelectorAll('iframe')].find((x) => x.src.includes(${JSON.stringify(match)})); const r = f.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
        await w.click(box.x, box.y);
        st = await settled(15000);
        result.afterClick = st;
    }
    if (st && !st.error && st.time !== null) {
        const t1 = (await read())?.time;
        await sleep(3000);
        const t2 = (await read())?.time;
        result.advances = `${t1} -> ${t2} in 3 s`;
    }
    if (shot) await w.shot(`${HOME}/shot-spikewin-${b.name}-${shot}.png`).catch(() => {});
    out(label, result);
    return result;
}

async function referrer() {
    const b = await launch(browser, 9541, { autoplay: 'gesture', hover: true, size: [1280, 900] });
    try {
        await pair(b, BOB);
        await b.go(`http://localhost:${BOB.port}/den/${den}`);
        await waitFor(() => b.eval(`!!document.querySelector('nav[aria-label=Channels]')`), 'the den');
        if (b.name === 'chromium') await b.cdp('Network.enable');
        const main = mainWindow(b);
        out('page', await b.eval(`({ url: location.href, policy: document.referrer === '' ? 'page sends none' : document.referrer })`));

        // The main page, as the shipped player plays; then the control,
        // the same frame told to send no referrer.
        await b.eval(FRAME('document', 11));
        await player(b, main, 11, '0. main page', 'main');
        await b.eval(`document.querySelectorAll('iframe').forEach((f) => f.remove()), true`);
        await b.eval(FRAME('document', 12, 'no-referrer'));
        await player(b, main, 12, '0b. main page, no-referrer (control)', 'control');
        await b.eval(`document.querySelectorAll('iframe').forEach((f) => f.remove()), true`);
        // Whether it starts by itself after a click elsewhere in its page.
        await main.click(1000, 700);
        await b.eval(FRAME('document', 16));
        await player(b, main, 16, '0p. main page, after a click in the page');
        await b.eval(`document.querySelectorAll('iframe').forEach((f) => f.remove()), true`);

        // 1. The blank window a share's uses.
        let w = await openWindow(b, `(window.__w = window.open('', '', 'popup,width=960,height=580'), true)`);
        out('1. blank window', await b.eval(`({ url: __w.document.URL, origin: __w.origin, referrerOfDoc: __w.document.referrer })`));
        await b.eval(FRAME('__w.document', 13));
        await player(b, w, 13, '1. blank window', 'blank');
        await b.eval(`(__w.close(), true)`);
        await sleep(1000);

        // 2. The service's blank page: what drawing before its load does,
        // and when it loads.
        w = await openWindow(b, `(() => {
            const t0 = performance.now();
            const w = window.open('/call-window', '', 'popup,width=960,height=580');
            window.__w = w;
            const rec = window.__rec = { events: [] };
            const note = (what) => rec.events.push([what, Math.round(performance.now() - t0), w.document?.URL, w.document?.readyState]);
            note('opened');
            const d = w.document.createElement('div');
            d.id = 'early';
            w.document.body ? w.document.body.append(d) : note('no body');
            w.__early = true;
            for (const type of ['pagehide', 'unload', 'DOMContentLoaded', 'load']) w.addEventListener(type, () => note(type));
            window.__first = w.document;
            const look = setInterval(() => { const u = w.document?.URL; if (u !== rec.url) { rec.url = u; note('url'); } }, 1);
            setTimeout(() => clearInterval(look), 5000);
            return true;
        })()`);
        await sleep(3500);
        out('2. service page, drawn into before load', await b.eval(`({ rec: __rec.events, earlyNode: !!__w.document.getElementById('early'), windowExpando: __w.__early === true,
            sameDocument: __w.document === __first, url: __w.document.URL, body: __w.document.body?.outerHTML.slice(0, 120),
            csp: 'see headers', title: __w.document.title })`));
        await b.eval(`(__spike.dress(__w.document, 'Lounge'), true)`);
        await b.eval(FRAME('__w.document', 14));
        await player(b, w, 14, '2. service page', 'page');
        await b.eval(`__w.document.querySelectorAll('iframe').forEach((f) => f.remove()), true`);
        await w.click(800, 500);
        await b.eval(FRAME('__w.document', 18));
        await player(b, w, 18, '2p. service page, after a click in its window');
        // Its reload: what the opener hears, and what's left.
        await b.eval(`(__rec.events.length = 0, __w.__early = 'again', true)`);
        await w.reload();
        await sleep(2500);
        out('2. service page reloaded', await b.eval(`({ rec: __rec.events, url: __w.document.URL, closed: __w.closed, expando: __w.__early ?? null,
            frames: __w.document.querySelectorAll('iframe').length, body: __w.document.body?.outerHTML.slice(0, 160) })`));
        await b.eval(`(__w.close(), true)`);
        await sleep(1000);

        // 3. The blank window after document.open() from the page.
        w = await openWindow(b, `(() => {
            const w = window.open('', '', 'popup,width=960,height=580');
            window.__w = w;
            const before = w.document.URL;
            w.document.open();
            w.document.close();
            window.__opened = { before, after: w.document.URL, body: !!w.document.body, referrerOfDoc: w.document.referrer };
            return true;
        })()`);
        out('3. document.open', await b.eval(`__opened`));
        await b.eval(`(__spike.dress(__w.document, 'Lounge'), true)`);
        await b.eval(FRAME('__w.document', 15));
        await player(b, w, 15, '3. blank window after document.open()', 'docopen');
        // Its reload loads the address it took from the page.
        await w.reload();
        await sleep(6000);
        out('3. document.open reloaded, from the opener', await b.eval(`({ url: __w.document.URL, title: __w.document.title, closed: __w.closed,
            app: !!__w.document.querySelector('nav[aria-label=Channels]'), pane: !!__w.document.querySelector('[data-call-pane]') })`).catch((e) => e.message));
        out('3. document.open reloaded, inside', await w.eval(`({ url: location.href, title: document.title, scripts: [...document.scripts].map((s) => s.src.split('/').pop()),
            app: !!document.querySelector('nav[aria-label=Channels]'), text: document.body.innerText.slice(0, 200) })`).catch((e) => e.message));
        await w.shot(`${HOME}/shot-spikewin-${b.name}-docopen-reloaded.png`).catch(() => {});
        await b.eval(`(__w.close(), true)`);
    } finally {
        await b.close().catch(() => {});
    }
}

// The pane phase's preload keeps each page's peer connections, for what
// a watcher decodes.
const PRELOAD = `() => {
    const Orig = window.RTCPeerConnection;
    if (!Orig || window.__pcs) return;
    window.__pcs = [];
    window.RTCPeerConnection = class extends Orig { constructor(...a) { super(...a); window.__pcs.push(this); } };
}`;
const DECODED = `(async () => {
    let n = 0;
    for (const pc of window.__pcs || []) (await pc.getStats()).forEach((s) => { if (s.type === 'inbound-rtp' && s.kind === 'video') n += s.framesDecoded || 0; });
    return n;
})()`;
// What the pane shows in a document.
const PANE = (doc) => `(() => {
    const doc = ${doc};
    const pane = doc.querySelector('[data-call-pane]');
    if (!pane) return null;
    const room = pane.children[1];
    const r = (el) => { const b = el.getBoundingClientRect(); return [Math.round(b.left), Math.round(b.top), Math.round(b.width), Math.round(b.height)]; };
    const view = doc.defaultView;
    return { inner: [view.innerWidth, view.innerHeight], room: [room.clientWidth, room.clientHeight],
        tiles: [...pane.querySelectorAll('[data-call-tile]')].map((t) => ({ box: r(t), name: t.innerText.split('\\n')[0], img: t.querySelector('img')?.naturalWidth ?? null,
            avatar: t.querySelector('button span')?.innerHTML.length })),
        channels: getComputedStyle(pane.querySelector('header button') || pane).display,
        foot: [...pane.querySelectorAll('[data-call-foot] button')].map((b) => b.getAttribute('aria-label') + (b.getAttribute('aria-pressed') === 'true' ? '*' : '')),
        footStyled: getComputedStyle(pane.querySelector('[data-call-foot] button')).display };
})()`;

async function pane() {
    const A = { ...ALICE };
    const B = { ...BOB };
    const opened = [];
    try {
        A.b = await launch('chromium', 9551, { media: true, screen: true, preload: PRELOAD });
        opened.push(A.b);
        B.b = await launch(browser, 9552, { media: browser === 'firefox' ? 'pulse' : true, screen: true, autoplay: 'gesture', hover: true, preload: PRELOAD, size: [1280, 900] });
        opened.push(B.b);
        for (const s of [A, B]) {
            await pair(s.b, s);
            // Bob's toggle mute is M, for the window's keys.
            if (s === B) await s.b.eval(`fetch('/api/settings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ voiceKeys: { toggleMute: { code: 'KeyM', label: 'M' } } }) }).then((r) => r.status)`);
            await s.b.go(`http://localhost:${s.port}/den/${den}`);
            await waitFor(() => s.b.eval(`!!document.querySelector('button[title^="Join the call"]')`), `${s.name} voice channel`);
            s.me = await s.b.eval(`fetch('/api/dens/${den}/state').then((r) => r.json()).then((v) => v.me.id)`);
        }
        const bm = mainWindow(B.b);

        // a. getDisplayMedia with no click at all, which says whether the
        // browser as launched here asks for one.
        out('a. getDisplayMedia with no click', await B.b.eval(`navigator.mediaDevices.getDisplayMedia({ video: true }).then((s) => (s.getTracks().forEach((t) => t.stop()), 'granted'), (e) => e.name + ': ' + e.message)`));

        // d. From a click in the main page: at once; after a blank window
        // opens; after the service's page loads, the page's own and the
        // window's getDisplayMedia.
        const TRY = (body) => `(() => {
            document.getElementById('spike-try')?.remove();
            const b = document.createElement('button');
            b.id = 'spike-try';
            b.textContent = 'try';
            b.style.cssText = 'position:fixed;left:600px;top:400px;width:100px;height:40px;z-index:2147483647';
            window.__try = 'pending';
            b.addEventListener('click', async () => {
                const t0 = performance.now();
                const done = (r) => { window.__try = r + ' after ' + Math.round(performance.now() - t0) + ' ms'; };
                try { ${body} } catch (e) { done('threw ' + e.name + ': ' + e.message); }
            });
            document.body.append(b);
            return true;
        })()`;
        const GDM = (md) => `${md}.getDisplayMedia({ video: true }).then((s) => (s.getTracks().forEach((t) => t.stop()), done('granted')), (e) => done(e.name + ': ' + e.message));`;
        const tries = {
            'd0. click, then getDisplayMedia': GDM('navigator.mediaDevices'),
            'd1. click, a blank window opened, then the page\'s getDisplayMedia': `window.__tw = window.open('', '', 'popup,width=400,height=300'); ${GDM('navigator.mediaDevices')}`,
            'd2. click, the service\'s page opened and loaded, then the page\'s getDisplayMedia': `const w = window.__tw = window.open('/call-window', '', 'popup,width=400,height=300');
                await new Promise((r) => w.addEventListener('load', r, { once: true })); ${GDM('navigator.mediaDevices')}`,
            'd3. click, the service\'s page opened and loaded, then the window\'s getDisplayMedia': `const w = window.__tw = window.open('/call-window', '', 'popup,width=400,height=300');
                await new Promise((r) => w.addEventListener('load', r, { once: true })); ${GDM('w.navigator.mediaDevices')}`,
        };
        for (const [label, body] of Object.entries(tries)) {
            await B.b.eval(TRY(body));
            await bm.click(650, 420);
            out(label, await waitFor(async () => { const r = await B.b.eval('window.__try'); return r !== 'pending' && r; }, label, 15000).catch((e) => e.message));
            await B.b.eval(`(window.__tw?.close(), document.getElementById('spike-try')?.remove(), true)`);
            await sleep(800);
        }

        for (const s of [A, B]) await s.b.eval(`document.querySelector('button[title^="Join the call"]').click(), true`, true);
        for (const s of [A, B]) {
            await waitFor(async () => (await s.b.eval(`!!document.querySelector('button[aria-label="Share your screen"]')`)) &&
                (await s.b.eval(`[...document.querySelectorAll('[role=status]')].some((e) => e.textContent.includes('Connected'))`)), `${s.name} in the call`, 30000);
        }
        await waitFor(() => B.b.eval(`!!document.querySelector('[data-call-pane] [data-call-tile="${A.me}"]')`), "alice's tile in bob's pane");
        out('pane in the main page', await B.b.eval(PANE('document')));

        const w = await openCallWindow(B.b);
        // The keys: a key in the window before listenIn, and after.
        const muted = () => B.b.eval(`!!document.querySelector('button[aria-label="Unmute"]')`);
        const aliceSeesMuted = () => A.b.eval(`!!document.querySelector('[data-call-tile="${B.me}"] [aria-label="muted"]')`);
        const m0 = await muted();
        await w.key('KeyM', 'm');
        await sleep(1000);
        const m1 = await muted();
        await B.b.eval(`(window.__unlisten = __spike.listenIn(__w), true)`);
        await w.key('KeyM', 'm');
        const m2 = await waitFor(async () => (await muted()) && (await aliceSeesMuted()) && 'muted, alice sees it', 'M mutes', 5000).catch(async () => `${await muted()} / alice ${await aliceSeesMuted()}`);
        await w.key('KeyM', 'm');
        const m3 = await waitFor(async () => !(await muted()) && 'unmuted', 'M unmutes', 5000).catch(() => 'still muted');
        out('keys: M in the window', { before: m0, withoutListenIn: m1, withListenIn: m2, again: m3 });

        // The pane moves into the window, as a root of its own or a portal.
        await B.b.eval(`(__spike.opts.portal = ${how === 'portal'}, __spike.setWin(__w), true)`);
        await waitFor(() => B.b.eval(`!!__w.document.querySelector('[data-call-tile="${A.me}"]')`), 'the pane in the window', 10000);
        await sleep(500);
        out('pane in the window', { window: await B.b.eval(PANE('__w.document')), main: await B.b.eval(`({ away: !!document.querySelector('[data-spike-away]'), pane: !!document.querySelector('[data-call-pane]'), error: window.__spikeRenderError || null })`) });
        await w.shot(`${HOME}/shot-spikewin-${browser}-${kind}-${how}-pane.png`).catch((e) => out('shot', e.message));

        // Layout as the window resizes, and as the main page does.
        const where = () => B.b.eval(`({ window: [__w.innerWidth, __w.innerHeight], main: [innerWidth, innerHeight], wideHere: matchMedia('(min-width: 48rem)').matches,
            wideThere: __w.matchMedia('(min-width: 48rem)').matches })`);
        const layout = {};
        for (const [width, height] of [[600, 500], [1400, 900], [960, 580]]) {
            await w.resize(width, height);
            await sleep(800);
            layout[`window ${width}x${height}`] = { where: await where(), pane: await B.b.eval(PANE('__w.document')) };
        }
        out('layout as the window resizes', layout);
        // A ResizeObserver from the window's own realm, beside the page's.
        // A ResizeObserver from the page's realm and one from the window's,
        // on the pane, through a resize of the window.
        const RO = `(() => {
            const el = __w.document.querySelector('[data-call-pane]');
            const seen = window.__ro = { main: [], window: [] };
            const t0 = performance.now();
            const a = new ResizeObserver((e) => seen.main.push([Math.round(performance.now() - t0), Math.round(e[0].contentRect.width)]));
            const b = new __w.ResizeObserver((e) => seen.window.push([Math.round(performance.now() - t0), Math.round(e[0].contentRect.width)]));
            a.observe(el); b.observe(el);
            window.__roStop = () => { a.disconnect(); b.disconnect(); return seen; };
            return true;
        })()`;
        const tilesW = async () => (await B.b.eval(PANE('__w.document'))).tiles.map((t) => t.box[2]);
        await B.b.eval(RO);
        await sleep(1000);
        await w.resize(520, 480);
        await sleep(1500);
        const visibleTiles = await tilesW();
        out('ResizeObservers, the page visible, the window to 520 wide', { seen: await B.b.eval('__roStop()'), tiles: visibleTiles });
        await w.resize(960, 580);
        await sleep(800);

        // Tips: bob mutes from the window's foot; his tile's mark has a tip
        // on hover.
        const box = (sel) => B.b.eval(`(() => { const e = __w.document.querySelector(${JSON.stringify(sel)}); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
        const clickIn = async (sel) => {
            const at = await box(sel);
            if (!at) return `missing ${sel}`;
            await w.click(at.x, at.y);
            return 'clicked';
        };
        // lag clicks Mute in the window and times, from the click, the
        // foot's Unmute (the pane's own state), bob's mark on his tile (the
        // den's word, through chat.jsx's props) and the main page's button.
        const LAG = `(() => {
            const doc = __w.document;
            const r = window.__lag = {};
            const now = () => Math.round(performance.now() - r.at);
            const check = () => {
                if (r.at === undefined) return;
                if (r.foot === undefined && doc.querySelector('[data-call-foot] button[aria-label="Unmute"]')) r.foot = now();
                if (r.mark === undefined && doc.querySelector('[data-call-tile="${B.me}"] [aria-label="muted"]')) r.mark = now();
                if (r.main === undefined && document.querySelector('button[aria-label="Unmute"]')) r.main = now();
            };
            __w.addEventListener('click', () => { r.at = performance.now(); }, { capture: true, once: true });
            for (const d of [doc, document]) new MutationObserver(check).observe(d.body, { subtree: true, childList: true, attributes: true });
            return true;
        })()`;
        const lag = async () => {
            await B.b.eval(LAG);
            await clickIn('[data-call-foot] button[aria-label="Mute"]');
            const r = await waitFor(async () => { const x = await B.b.eval('window.__lag'); return x.foot !== undefined && x.mark !== undefined && x.main !== undefined && x; }, 'the lag', 10000)
                .catch(async () => B.b.eval('window.__lag'));
            return { footInWindow: r.foot ?? 'not within 10 s', markInWindow: r.mark ?? 'not within 10 s', mainButton: r.main ?? 'not within 10 s' };
        };
        const foot = {};
        foot.muteLag = await lag();
        foot.muted = await waitFor(async () => (await muted()) && (await aliceSeesMuted()) && 'muted, alice sees it', 'mute', 5000).catch(async () => `${await muted()} / alice ${await aliceSeesMuted()}`);
        await waitFor(() => B.b.eval(`!!__w.document.querySelector('[data-call-tile="${B.me}"] [aria-label="muted"]')`), 'the mark', 5000).catch(() => {});
        const tipAt = await box(`[data-call-tile="${B.me}"] [aria-label="muted"]`);
        if (tipAt) {
            await w.move(tipAt.x, tipAt.y);
            await sleep(600);
            out('tip on hover in the window', await B.b.eval(`(() => { const t = __w.document.querySelector('[data-call-tile="${B.me}"] [aria-label="muted"]').closest('.tooltip');
                const c = t.querySelector('.tooltip-content'); const r = c.getBoundingClientRect();
                return { open: t.classList.contains('tooltip-open'), hidden: c.hidden, text: c.textContent, box: [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)],
                    doc: c.ownerDocument === __w.document ? 'window' : 'main', windowWidth: __w.innerWidth }; })()`));
            await w.move(5, 5);
        } else out('tip on hover in the window', 'no muted mark on bob\'s tile');
        foot.unmute = await clickIn('[data-call-foot] button[aria-label="Unmute"]');
        foot.unmuted = await waitFor(async () => !(await muted()) && 'unmuted', 'unmute', 5000).catch(() => 'still muted');
        const deafened = () => B.b.eval(`!!document.querySelector('button[aria-label="Undeafen"]')`);
        foot.deafen = await clickIn('[data-call-foot] button[aria-label="Deafen"]');
        foot.deafened = await waitFor(async () => (await deafened()) && (await A.b.eval(`!!document.querySelector('[data-call-tile="${B.me}"] [aria-label="deafened"]')`)) && 'deafened, alice sees it', 'deafen', 5000).catch(() => 'not deafened');
        foot.undeafen = await clickIn('[data-call-foot] button[aria-label="Undeafen"]');
        foot.undeafened = await waitFor(async () => !(await deafened()) && 'undeafened', 'undeafen', 5000).catch(() => 'still deafened');
        foot.away = await clickIn('[data-call-foot] [data-away-button="pane"]');
        foot.awaySeen = await waitFor(async () => (await A.b.eval(`!!document.querySelector('[data-call-tile="${B.me}"] [data-away]')`)) && 'away, alice sees it', 'away', 5000).catch(() => 'not away');
        foot.back = await clickIn('[data-call-foot] [data-away-button="pane"]');
        foot.backSeen = await waitFor(async () => !(await A.b.eval(`!!document.querySelector('[data-call-tile="${B.me}"] [data-away]')`)) && 'back', 'back', 5000).catch(() => 'still away');
        out("the foot's buttons clicked in the window", foot);

        // Menus: alice's tile's ⋯, clicked in the window.
        const MENU = `'[role=menu][aria-label="Options for Alice in the call"]'`;
        const menuState = () => B.b.eval(`(() => { const inWin = __w.document.querySelector(${MENU}), inMain = document.querySelector(${MENU});
            const m = inWin || inMain; const r = m?.closest('[data-call-menu]')?.getBoundingClientRect();
            return { inWindow: !!inWin, inMain: !!inMain, box: r ? [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)] : null }; })()`);
        const menu = {};
        menu.click = await clickIn(`[data-call-tile="${A.me}"] button[data-call-menu]`);
        await sleep(500);
        menu.opened = await menuState();
        await w.click(20, 250);
        await sleep(500);
        menu.afterClickElsewhere = await menuState();
        await w.key('Escape', '');
        await sleep(500);
        menu.afterEscape = await menuState();
        menu.again = await clickIn(`[data-call-tile="${A.me}"] button[data-call-menu]`);
        await sleep(500);
        menu.afterSecondClick = await menuState();
        out("alice's tile's menu, from the window", menu);

        // The page hidden behind another tab of its window: does the pane
        // in the window still follow a resize, and a click?
        const hidden = await hideMain(B.b);
        if (hidden) {
            const vis = await B.b.eval(`({ main: document.visibilityState, window: __w.document.visibilityState })`);
            const before = await tilesW();
            await B.b.eval(RO);
            await sleep(500);
            const t0 = Date.now();
            await w.resize(520, 480);
            const relaid = await waitFor(async () => { const t = await tilesW(); return t[0] !== before[0] && t; }, 'relayout', 10000).catch(() => null);
            const ms = Date.now() - t0;
            const seen = await B.b.eval('__roStop()');
            const muteLag = await lag();
            await sleep(500);
            await clickIn('[data-call-foot] button[aria-label="Unmute"]');
            await waitFor(async () => !(await muted()), 'unmuted', 5000).catch(() => {});
            out('main page hidden behind another tab, the window to 520 wide', { vis, tilesBefore: before, tilesAfter: relaid ?? 'no relayout within 10 s', ms, ro: seen, muteLag });
            await hidden.restore();
            await w.resize(960, 580);
            await sleep(800);
        } else out('main page hidden', 'could not hide it');

        // What opens in the main page from the window: the voice settings,
        // and a member's profile from their name.
        const dialogs = () => B.b.eval(`({ main: [...document.querySelectorAll('[role=dialog]')].map((d) => d.getAttribute('aria-label')),
            window: [...__w.document.querySelectorAll('[role=dialog]')].map((d) => d.getAttribute('aria-label')) })`);
        const opens = {};
        opens.settings = await clickIn('[data-call-foot] button[aria-label="Voice settings"]');
        await sleep(800);
        opens.afterSettings = await dialogs();
        await B.b.eval(`(document.querySelector('[role=dialog][aria-label="Settings"] button[aria-label=Close]')?.click(), true)`);
        await sleep(500);
        opens.profile = await clickIn(`[data-call-tile="${A.me}"] > button`);
        await sleep(800);
        opens.afterProfile = await dialogs();
        await B.b.eval(`(document.querySelector('[role=dialog][aria-label="Profile"] button[aria-label="Close"]')?.click(), true)`);
        await sleep(500);
        out('what the window opens', opens);

        // The main page narrow, the window wide: the pane's JavaScript
        // reads the page's width, its classes the window's.
        await resizeMain(B.b, 600, 800);
        await sleep(1000);
        const narrowMain = { where: await where(), pane: await B.b.eval(PANE('__w.document')).catch((e) => e.message), main: await B.b.eval(`({ away: !!document.querySelector('[data-spike-away]'), pane: !!document.querySelector('[data-call-pane]') })`) };
        narrowMain.menuClick = await clickIn(`[data-call-tile="${A.me}"] button[data-call-menu]`);
        await sleep(600);
        narrowMain.menu = await B.b.eval(`({ callMenu: !!__w.document.querySelector(${MENU}), sheetInWindow: [...__w.document.querySelectorAll('[role=dialog]')].map((d) => d.getAttribute('aria-label')),
            sheetInMain: [...document.querySelectorAll('[role=dialog]')].map((d) => d.getAttribute('aria-label')) })`);
        await w.shot(`${HOME}/shot-spikewin-${browser}-${kind}-narrow-main.png`).catch(() => {});
        await w.key('Escape');
        await B.b.eval(`([...document.querySelectorAll('[role=dialog] button[aria-label=Close]')].forEach((b) => b.click()), [...__w.document.querySelectorAll('[role=dialog] button[aria-label=Close]')].forEach((b) => b.click()), true)`);
        out('the main page 600 wide, the window 960', narrowMain);
        await resizeMain(B.b, 1280, 900);
        await sleep(1000);
        await waitFor(() => B.b.eval(`!!__w.document.querySelector('[data-call-foot]')`), 'the pane back in the window', 5000).catch(() => {});

        // Alice's share watched on the stage in the window: from a click on
        // its tile there; its picture and sound; its full screen and its
        // own window, clicked there.
        const stage = {};
        await A.b.eval(`document.querySelector('button[aria-label="Share your screen"]').click(), true`, true);
        stage.tile = await waitFor(() => B.b.eval(`!!__w.document.querySelector('[data-share-tile="${A.me}"]')`), "alice's share tile in the window", 15000).then(() => true, () => false);
        if (stage.tile) {
            stage.click = await clickIn(`[data-share-tile="${A.me}"]`);
            const VIDEO_IN = `__w.document.querySelector('[data-call-stage] video')`;
            stage.video = await waitFor(() => B.b.eval(`(() => { const v = ${VIDEO_IN}; return v && v.videoWidth > 0 && !v.paused ? { size: v.videoWidth + 'x' + v.videoHeight, muted: v.muted, doc: v.ownerDocument === __w.document ? 'window' : 'main' } : false; })()`),
                'the share on the stage', 15000).catch(async () => B.b.eval(`(() => { const v = ${VIDEO_IN}; return v ? { w: v.videoWidth, paused: v.paused, text: v.parentElement.innerText.slice(0, 120) } : 'no video'; })()`));
            const controls = () => B.b.eval(`[...__w.document.querySelectorAll('[data-call-stage] button')].map((b) => b.getAttribute('aria-label'))`);
            stage.controls = await controls();
            // The controls show on hover.
            const v = await box('[data-call-stage] video');
            if (v) await w.move(v.x, v.y);
            await sleep(400);
            stage.full = await clickIn('[data-call-stage] button[aria-label="Full screen"]');
            await sleep(1200);
            stage.afterFull = await B.b.eval(`({ windowFull: !!__w.document.fullscreenElement, mainFull: !!document.fullscreenElement, label: [...__w.document.querySelectorAll('[data-call-stage] button')].map((b) => b.getAttribute('aria-label')).find((l) => /full screen/i.test(l)) })`);
            await B.b.eval(`(__w.document.fullscreenElement && __w.document.exitFullscreen(), true)`);
            await sleep(800);
            if (v) await w.move(v.x, v.y);
            await sleep(300);
            stage.ownWindow = await clickIn(`[data-call-stage] button[aria-label="Open Alice's screen in a window of its own"]`);
            await sleep(1500);
            stage.afterOwnWindow = await B.b.eval(`({ stage: __w.document.querySelector('[data-call-stage]')?.innerText.replace(/\\s+/g, ' ').slice(0, 160) })`);
            await w.shot(`${HOME}/shot-spikewin-${browser}-${kind}-${how}-stage.png`).catch(() => {});
        }
        out("alice's share on the window's stage", stage);
        await A.b.eval(`(document.querySelector('button[aria-label="Stop sharing your screen"]')?.click(), true)`);
        await waitFor(() => B.b.eval(`!__w.document.querySelector('[data-call-stage]')`), 'the stage gone', 10000).catch(() => {});
        await sleep(1500);

        // b. A share from a click on the window's Share, the page's
        // getDisplayMedia.
        const share = async (label) => {
            const r = {};
            r.click = await clickIn('[data-call-foot] button[aria-label="Share your screen"]');
            r.result = await waitFor(async () => { const x = await B.b.eval('window.__spikeShare || null'); return x && (x.ok || x.error) && x; }, 'the share', 15000).catch((e) => e.message);
            if (r.result?.ok) {
                r.live = await waitFor(() => A.b.eval(`!!document.querySelector('[data-share-tile="${B.me}"]')`), 'alice sees the share', 15000).then(() => true, () => false);
                if (r.live) {
                    await A.b.eval(`document.querySelector('[data-share-tile="${B.me}"]').click(), true`, true);
                    const d0 = await waitFor(async () => { const n = await A.b.eval(DECODED); return n > 0 && n; }, 'alice decodes', 15000).catch(() => 0);
                    await sleep(2000);
                    r.decoded = `${d0} -> ${await A.b.eval(DECODED)} frames in 2 s`;
                }
            }
            out(label, r);
            return r;
        };
        const stopShare = async () => {
            await clickIn('[data-call-foot] button[aria-label="Stop sharing your screen"]');
            await waitFor(() => B.b.eval(`!!document.querySelector('button[aria-label="Share your screen"]')`), 'share stopped', 8000).catch(() => {});
            await B.b.eval('(window.__spikeShare = null, true)');
            await sleep(1500);
        };
        const b1 = await share("b. Share clicked in the window, the page's getDisplayMedia");
        if (b1.result?.ok) await stopShare();
        else await B.b.eval('(window.__spikeShare = null, true)');

        // c. The window's own getDisplayMedia; then the window closes while
        // it shares.
        await B.b.eval('(window.__spikeRealm = __w, true)');
        const c1 = await share("c. Share clicked in the window, the window's getDisplayMedia");
        if (c1.result?.ok) {
            const d0 = await A.b.eval(DECODED);
            await B.b.eval('(__w.close(), true)');
            await sleep(3000);
            out('c. the window closed while it shared', { sharing: await B.b.eval(`!!document.querySelector('button[aria-label="Stop sharing your screen"]')`),
                decoded: `${d0} -> ${await A.b.eval(DECODED)} in 3 s`, aliceSeesShare: await A.b.eval(`!!document.querySelector('[data-share-tile="${B.me}"], section[aria-label="Screen shares"] video, [data-call-stage] video')`) });
            await B.b.eval(`(document.querySelector('button[aria-label="Stop sharing your screen"]')?.click(), true)`);
        } else await B.b.eval('(__w.close(), true)');
        await B.b.eval('(window.__spikeRealm = null, window.__spikeShare = null, __unlisten?.(), __spike.setWin(null), true)');
        await sleep(1500);

        // Leave, from a second window's foot.
        const w2 = await openCallWindow(B.b);
        await B.b.eval(`(__spike.setWin(__w), true)`);
        await waitFor(() => B.b.eval(`!!__w.document.querySelector('[data-call-foot]')`), 'the pane in the second window', 10000);
        const at = await B.b.eval(`(() => { const r = __w.document.querySelector('[data-call-foot] button[aria-label="Leave the call"]').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
        await w2.click(at.x, at.y);
        const left = await waitFor(async () => !(await A.b.eval(`!!document.querySelector('[data-call-tile="${B.me}"]')`)) && 'left, alice sees it', 'leave', 8000).catch(() => 'still in');
        out('Leave clicked in the window', { left, window: await B.b.eval(`({ closed: __w.closed, body: __w.document.body.children.length })`) });
    } finally {
        for (const b of opened) await b.close().catch(() => {});
    }
}

// openCallWindow opens the call's window as KIND says, dressed, and says
// how long the service's page took to load.
async function openCallWindow(b) {
    if (kind === 'blank') {
        const w = await openWindow(b, `(window.__w = window.open('', '', 'popup,width=960,height=580'), __spike.dress(__w.document, 'Lounge'), true)`);
        return w;
    }
    const w = await openWindow(b, `(() => {
        const t0 = performance.now();
        window.__w = window.open('/call-window', '', 'popup,width=960,height=580');
        window.__loaded = new Promise((r) => __w.addEventListener('load', () => r(Math.round(performance.now() - t0)), { once: true }));
        return true;
    })()`);
    out('the service page loaded in', `${await b.eval(`__loaded.then((ms) => (__spike.dress(__w.document, 'Lounge'), ms))`)} ms`);
    return w;
}

// resizeMain resizes the main page's window, or its viewport in Firefox.
async function resizeMain(b, width, height) {
    if (b.name === 'chromium') {
        const { targetInfos } = await b.cdp('Target.getTargets', {}, null);
        const main = targetInfos.find((t) => t.type === 'page' && t.url.includes('/den/'));
        const { windowId } = await b.cdp('Browser.getWindowForTarget', { targetId: main.targetId }, null);
        await b.cdp('Browser.setWindowBounds', { windowId, bounds: { width, height } }, null);
        return;
    }
    await b.bidi('browsingContext.setViewport', { context: b.context, viewport: { width, height } });
}

// hideMain hides the main page behind another tab of its window, and
// returns how to show it again.
async function hideMain(b) {
    if (b.name === 'chromium') {
        const { targetInfos } = await b.cdp('Target.getTargets', {}, null);
        const main = targetInfos.find((t) => t.type === 'page' && t.url.includes('/den/'));
        const { targetId } = await b.cdp('Target.createTarget', { url: 'about:blank', newWindow: false, background: false }, null);
        await b.cdp('Target.activateTarget', { targetId }, null);
        await sleep(1500);
        return { restore: async () => { await b.cdp('Target.closeTarget', { targetId }, null); await b.cdp('Target.activateTarget', { targetId: main.targetId }, null); await sleep(500); } };
    }
    const { context } = await b.bidi('browsingContext.create', { type: 'tab', referenceContext: b.context });
    await b.bidi('browsingContext.activate', { context });
    await sleep(1500);
    return { restore: async () => { await b.bidi('browsingContext.close', { context }); await b.bidi('browsingContext.activate', { context: b.context }); await sleep(500); } };
}

try {
    if (phase === 'referrer') await referrer();
    else if (phase === 'pane') await pane();
    else throw new Error(`no phase ${phase}`);
    console.log('ALL OK');
    process.exit(0);
} catch (e) {
    console.log(`BAD ${e.stack || e.message}`);
    process.exit(1);
}

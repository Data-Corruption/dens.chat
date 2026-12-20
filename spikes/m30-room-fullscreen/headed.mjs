// The room's fullscreen spike: Chromium and Firefox as a member runs them,
// headed on the container's Xvfb under a window manager, since a headless
// browser's fullscreen is no window's. Chromium takes real input through
// DevTools, which reaches a cross-origin frame; Firefox's BiDi input
// doesn't, so its clicks and keys come from the X server, by xdotool.
// Each answers what drive-turn.mjs asks of a window. Spike code.
import { execFileSync, spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import fs from 'node:fs';
import { HOME, launch, waitFor } from './browsers.mjs';

const DISPLAY = process.env.SPIKE_DISPLAY || ':99';
const x = (...args) => execFileSync('xdotool', args, { env: { ...process.env, DISPLAY }, encoding: 'utf8' }).trim();

// The X server's input, for either browser: a click, a double click and a
// key at the screen's pixels, to whatever window is there.
export const xinput = {
    click(sx, sy) {
        x('mousemove', String(Math.round(sx)), String(Math.round(sy)));
        x('click', '1');
    },
    dbl(sx, sy) {
        x('mousemove', String(Math.round(sx)), String(Math.round(sy)));
        x('click', '--repeat', '2', '--delay', '80', '1');
    },
    move(sx, sy) {
        x('mousemove', String(Math.round(sx)), String(Math.round(sy)));
    },
    key(name) {
        x('key', name);
    },
    // raise gives the browser's window the X server's focus, which a key
    // goes to.
    raise(cls) {
        const ids = x('search', '--onlyvisible', '--class', cls).split('\n').filter(Boolean);
        if (ids.length) x('windowactivate', '--sync', ids.at(-1));
        return ids.length;
    },
    shot(file) {
        // The whole display, as the X server has it: what a member's
        // monitor would show, the browser's own fullscreen included.
        try {
            execFileSync('scrot', ['-o', file], { env: { ...process.env, DISPLAY } });
            return true;
        } catch {
            return false;
        }
    },
};

const CDP_KEYS = { Escape: [27, 'Escape'], ArrowRight: [39, 'ArrowRight'], ArrowLeft: [37, 'ArrowLeft'], ArrowUp: [38, 'ArrowUp'], ArrowDown: [40, 'ArrowDown'], ' ': [32, 'Space'] };
const X_KEYS = { Escape: 'Escape', ArrowRight: 'Right', ArrowLeft: 'Left', ArrowUp: 'Up', ArrowDown: 'Down', ' ': 'space' };

// headedChromium is Chromium headed, with none of the automation flags, so
// navigator.webdriver is false, and sound only after a click, a browser's
// default; with media, a microphone that plays the container's speech, for
// a call.
export async function headedChromium(port, size = [1280, 860], { media = false } = {}) {
    const profile = `/tmp/spike-chromium-${port}`;
    fs.rmSync(profile, { recursive: true, force: true });
    const args = [`--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, '--no-sandbox', '--no-first-run', '--no-default-browser-check',
        `--window-size=${size[0]},${size[1]}`, '--window-position=0,0', '--disable-backgrounding-occluded-windows',
        '--autoplay-policy=document-user-activation-required', '--disable-blink-features=AutomationControlled'];
    if (media) args.push('--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', `--use-file-for-fake-audio-capture=${HOME}/speech.wav`);
    args.push('about:blank');
    spawn('/usr/bin/chromium', args, { stdio: 'ignore', detached: true, env: { ...process.env, DISPLAY } }).unref();
    const target = await waitFor(async () => (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((t) => t.type === 'page'), 'chromium', 30000);
    const version = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
    const ws = new WebSocket(version.webSocketDebuggerUrl);
    await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
    let id = 0;
    const waiting = new Map();
    ws.onmessage = (e) => {
        const m = JSON.parse(e.data);
        if (m.id === undefined) return;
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
    const mouse = (type, px, py, extra = {}) => cdp('Input.dispatchMouseEvent', { type, x: px, y: py, ...extra });
    return {
        name: 'chromium',
        version: version.Browser,
        input: 'DevTools Input.dispatch*',
        cdp,
        eval: (expression, gesture = false) => run(expression, sessionId, gesture),
        // frameEval runs an expression in the newest frame of YouTube's.
        async frameEval(expression) {
            const { targetInfos } = await cdp('Target.getTargets', {}, null);
            const t = targetInfos.filter((i) => i.type === 'iframe' && i.url.includes('youtube-nocookie')).at(-1);
            if (!t) return null;
            if (!attached.has(t.targetId)) attached.set(t.targetId, (await cdp('Target.attachToTarget', { targetId: t.targetId, flatten: true }, null)).sessionId);
            return run(expression, attached.get(t.targetId));
        },
        async go(url) {
            await cdp('Page.navigate', { url });
            await sleep(1500);
        },
        async click(px, py) {
            await mouse('mouseMoved', px, py);
            await mouse('mousePressed', px, py, { button: 'left', clickCount: 1 });
            await mouse('mouseReleased', px, py, { button: 'left', clickCount: 1 });
        },
        async dbl(px, py) {
            await mouse('mouseMoved', px, py);
            for (const clickCount of [1, 2]) {
                await mouse('mousePressed', px, py, { button: 'left', clickCount });
                await mouse('mouseReleased', px, py, { button: 'left', clickCount });
                await sleep(60);
            }
        },
        move: (px, py) => mouse('mouseMoved', px, py),
        async key(key) {
            const [vk, code] = CDP_KEYS[key] || [key.toUpperCase().charCodeAt(0), `Key${key.toUpperCase()}`];
            const text = key.length === 1 ? key : undefined;
            const down = { type: text ? 'keyDown' : 'rawKeyDown', key, code, windowsVirtualKeyCode: vk, ...(text ? { text } : {}) };
            await cdp('Input.dispatchKeyEvent', down);
            await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk });
        },
        xkey: (key) => (xinput.raise('chromium'), xinput.key(X_KEYS[key] || key)),
        async shot(file) {
            const r = await cdp('Page.captureScreenshot', { format: 'png' });
            fs.writeFileSync(file, Buffer.from(r.data, 'base64'));
        },
        async close() {
            await send('Browser.close').catch(() => {});
            await sleep(1000);
            fs.rmSync(profile, { recursive: true, force: true });
        },
    };
}

// headedFirefox is Firefox headed through browsers.mjs's launch, with the
// autoplay a member's has (sound only after a click), its evaluations by
// BiDi and its input the X server's: the screen's place of a point of the
// page comes from mozInnerScreenX and Y.
export async function headedFirefox(port, size = [1280, 860], { media = false } = {}) {
    const b = await launch('firefox', port, { screen: true, hover: true, size,
        prefs: { 'media.autoplay.default': 1, 'media.autoplay.blocking_policy': 0, 'media.navigator.streams.fake': media, 'dom.webdriver.enabled': false,
            'full-screen-api.warning.timeout': 500, 'full-screen-api.transition-duration.enter': '0 0', 'full-screen-api.transition-duration.leave': '0 0' } });
    const origin = async () => b.eval('[window.mozInnerScreenX, window.mozInnerScreenY]');
    const at = async (px, py) => {
        const [ox, oy] = await origin();
        return [ox + px, oy + py];
    };
    return {
        name: 'firefox',
        version: await b.eval('navigator.userAgent'),
        input: "the X server's, by xdotool",
        bidi: b.bidi,
        eval: b.eval,
        frameEval: (expression) => b.frameEval('youtube-nocookie', expression),
        go: b.go,
        async click(px, py) {
            xinput.raise('firefox');
            xinput.click(...(await at(px, py)));
        },
        async dbl(px, py) {
            xinput.raise('firefox');
            xinput.dbl(...(await at(px, py)));
        },
        async move(px, py) {
            xinput.move(...(await at(px, py)));
        },
        async key(key) {
            xinput.raise('firefox');
            xinput.key(X_KEYS[key] || key);
        },
        xkey: (key) => (xinput.raise('firefox'), xinput.key(X_KEYS[key] || key)),
        shot: b.shot,
        close: b.close,
    };
}

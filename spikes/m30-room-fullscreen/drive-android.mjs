// The room's fullscreen spike's WebView leg: the Android app's page in the
// Android e2e's emulator, driven over DevTools through drive.mjs's
// webview, with Android's own taps on the screen and its Back, which reach
// the frame and the shell as a member's do. Runs in the Android container,
// beside adb, with lib.mjs and phases.mjs pushed beside it, and writes its
// records to /root/m30-fixtures. Spike code.
//
//   /root/node /root/m30/drive-android.mjs SERIAL PHASE [ARGS]   (the phases are drive-turn.mjs's)
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { webview } from '/root/drive.mjs';
import { REC, out } from './lib.mjs';
import { trials } from './phases.mjs';

const [, , serial = 'emulator-5554', phase, ...rest] = process.argv;
const ADB = '/opt/android/sdk/platform-tools/adb';
const adb = (...args) => execFileSync(ADB, ['-s', serial, ...args], { encoding: 'utf8', maxBuffer: 64 << 20 }).trim();
const DIR = '/root/m30-fixtures';
fs.mkdirSync(DIR, { recursive: true });

// The WebView's place on the screen, in the device's pixels; in
// fullscreen the shell lays the page's view over the whole screen.
function bounds() {
    const dump = adb('exec-out', 'uiautomator', 'dump', '/dev/tty');
    const m = dump.match(/class="android\.webkit\.WebView"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/);
    if (!m) throw new Error('no WebView on the screen');
    return { left: Number(m[1]), top: Number(m[2]) };
}

const h = await webview(serial);
try {
    const dpr = await h.eval('devicePixelRatio');
    const wv = bounds();
    // A point of the page's, in its CSS pixels, on the screen.
    const screen = async (x, y) => ((await h.eval('!!document.fullscreenElement'))
        ? [Math.round(x * dpr), Math.round(y * dpr)]
        : [Math.round(wv.left + x * dpr), Math.round(wv.top + y * dpr)]);
    // The frame's document, read in a world of the spike's own in it: the
    // WebView keeps a cross-origin frame in the page's process.
    const worlds = new Map();
    const frameEval = async (expression) => {
        const { frameTree } = await h.cdp('Page.getFrameTree');
        const found = [];
        const walk = (t) => {
            if (t.frame.url.includes('youtube-nocookie') && t.frame.parentId) found.push(t.frame.id);
            (t.childFrames || []).forEach(walk);
        };
        walk(frameTree);
        const id = found.at(-1);
        if (!id) return null;
        // A frame whose document changed has lost the world made in the last.
        const run = async () => {
            if (!worlds.has(id)) worlds.set(id, (await h.cdp('Page.createIsolatedWorld', { frameId: id, worldName: 'spike' })).executionContextId);
            return h.cdp('Runtime.evaluate', { expression, contextId: worlds.get(id), returnByValue: true, awaitPromise: true });
        };
        const r = await run().catch(() => (worlds.delete(id), run()));
        if (r.exceptionDetails) throw new Error(r.exceptionDetails.text + ' ' + (r.exceptionDetails.exception?.description || ''));
        return r.result.value;
    };
    const w = {
        name: 'webview',
        version: (await h.eval('navigator.userAgent')).match(/Chrome\/[0-9.]+/)?.[0] + `, Android ${adb('shell', 'getprop', 'ro.build.version.release')}`,
        input: "Android's own taps and Back (adb shell input)",
        touch: true,
        eval: (expression, gesture) => h.eval(expression, gesture),
        frameEval,
        async click(x, y) {
            adb('shell', 'input', 'tap', ...(await screen(x, y)).map(String));
        },
        // Two taps from one shell, as near together as input starts.
        async dbl(x, y) {
            const [sx, sy] = await screen(x, y);
            adb('shell', `input tap ${sx} ${sy} & input tap ${sx} ${sy}; wait`);
        },
        async move() {},
        async key() {},
        leave: async () => void adb('shell', 'input', 'keyevent', 'KEYCODE_BACK'),
        // The screen as the device shows it.
        async shot(name) {
            fs.writeFileSync(`${name}.png`, execFileSync(ADB, ['-s', serial, 'exec-out', 'screencap', '-p'], { maxBuffer: 64 << 20 }));
        },
    };
    await h.eval(REC({ box: 'left:0;top:60px;width:100vw;height:calc(56.25vw + 32px)' }));
    out('browser', { name: w.name, version: w.version, input: w.input, dpr, webview: wv, page: await h.eval('location.pathname'), place: await h.eval('__yt.place()') });
    const all = trials(w, { dir: DIR });
    if (!all[phase]) throw new Error(`no phase ${phase}`);
    await all[phase](...rest);
    console.log('ALL OK');
} catch (e) {
    console.log(`BAD ${e.stack || e.message}`);
    process.exitCode = 1;
} finally {
    // The stage goes with the page's next load; out of fullscreen first.
    await h.eval('document.fullscreenElement ? document.exitFullscreen().then(() => true, () => false) : true').catch(() => {});
    h.close?.();
}
process.exit(process.exitCode || 0);

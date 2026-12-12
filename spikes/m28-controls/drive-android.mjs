// The controls spike's WebView leg: the Android app's page in the Android
// e2e's emulator, driven over DevTools through drive.mjs's webview, with
// Android's own input: taps on the screen and media keys, which reach the
// frame as a member's do. Runs in the Android container, beside adb, and
// writes its fixture to /root/fixtures. Spike code.
//
//   ~/node /root/drive-android.mjs SERIAL
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { webview } from '/root/drive.mjs';

const serial = process.argv[2] || 'emulator-5554';
const ADB = '/opt/android/sdk/platform-tools/adb';
const adb = (...args) => execFileSync(ADB, ['-s', serial, ...args], { encoding: 'utf8' }).trim();
const NOCOOKIE = 'https://www.youtube-nocookie.com';
const SANDBOX = 'allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox';
const ALLOW = 'autoplay; encrypted-media; picture-in-picture; fullscreen';
const RICK = 'dQw4w9WgXcQ';
const out = (what, v) => console.log(`${what}: ${typeof v === 'string' ? v : JSON.stringify(v)}`);
fs.mkdirSync('/root/fixtures', { recursive: true });

// The recorder, as drive-controls.mjs's.
const REC = `(() => {
    if (window.__yt) return true;
    const yt = window.__yt = { t0: performance.now(), msgs: [], sent: [], marks: [], sig: [], frame: null, info: {} };
    yt.now = () => Math.round(performance.now() - yt.t0);
    addEventListener('message', (e) => {
        if (!yt.frame || e.source !== yt.frame.contentWindow) return;
        let data = e.data;
        try { data = JSON.parse(e.data); } catch {}
        yt.msgs.push({ ms: yt.now(), data });
        if (data && (data.event === 'infoDelivery' || data.event === 'initialDelivery') && data.info) Object.assign(yt.info, data.info);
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
    yt.send = (obj) => { yt.sent.push({ ms: yt.now(), data: obj }); yt.frame.contentWindow.postMessage(JSON.stringify(obj), '${NOCOOKIE}'); return true; };
    yt.cmd = (func, args = []) => yt.send({ event: 'command', func, args, id: 1, channel: 'widget' });
    yt.mark = (label) => { yt.marks.push({ ms: yt.now(), label, ...st() }); return yt.now(); };
    yt.frameAt = () => { const r = yt.frame.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height, dpr: devicePixelRatio, vw: innerWidth, vh: innerHeight }; };
    return true;
})()`;

const FRAME = `(() => {
    document.querySelectorAll('iframe[data-spike]').forEach((f) => f.remove());
    const f = document.createElement('iframe');
    f.dataset.spike = '';
    f.style.cssText = 'position:fixed;left:0;top:80px;width:100vw;height:56.25vw;border:0;z-index:99999';
    f.title = 'YouTube video';
    f.setAttribute('sandbox', ${JSON.stringify(SANDBOX)});
    f.setAttribute('allow', ${JSON.stringify(ALLOW)});
    f.setAttribute('allowfullscreen', '');
    f.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
    f.src = '${NOCOOKIE}/embed/${RICK}?autoplay=1&enablejsapi=1';
    __yt.frame = f;
    f.addEventListener('load', () => __yt.mark('frame load'));
    document.body.append(f);
    return true;
})()`;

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
        sig: __yt.sig.filter((x) => x.ms >= ${from} && x.ms < ${to}).map((x) => [rel(x), x.what, x.active, x.has, x.fs].filter((v) => v !== null)),
        now: { state: __yt.info.playerState, time: Math.round((__yt.info.currentTime || 0) * 10) / 10 },
    };
})()`;

// The WebView's place on the screen, in the device's pixels.
function bounds() {
    const dump = adb('exec-out', 'uiautomator', 'dump', '/dev/tty');
    const m = dump.match(/class="android\.webkit\.WebView"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/);
    if (!m) throw new Error('no WebView on the screen');
    return { left: Number(m[1]), top: Number(m[2]) };
}

const h = await webview(serial);
try {
    await h.eval(REC);
    await h.eval(FRAME);
    for (let i = 0; i < 60 && !(await h.eval(`__yt.marks.some((m) => m.label === 'frame load')`)); i++) await sleep(250);
    await h.eval(`(__yt.send({ event: 'listening', id: 1, channel: 'widget' }), ['onReady', 'onStateChange', 'onError', 'onAutoplayBlocked'].forEach((e) => __yt.cmd('addEventListener', [e])), true)`);
    for (let i = 0; i < 80 && (await h.eval('__yt.info.playerState')) !== 1; i++) await sleep(250);
    out('playing', await h.eval('__yt.info.playerState === 1'));
    await sleep(1500);
    const at = await h.eval('__yt.frameAt()');
    const wv = bounds();
    const screen = (x, y) => [Math.round(wv.left + x * at.dpr), Math.round(wv.top + y * at.dpr)];
    out('layout', { frame: at, webview: wv });
    const results = {};
    const seq = async (label, act, wait = 3000) => {
        const from = await h.eval(`__yt.mark(${JSON.stringify(label)})`);
        act();
        await sleep(wait);
        const r = await h.eval(SPAN(from, from + wait));
        results[label] = r;
        out(label, r);
    };
    const tap = (x, y) => () => adb('shell', 'input', 'tap', ...screen(x, y).map(String));
    const key = (code) => () => adb('shell', 'input', 'keyevent', code);
    const center = [at.x + at.w / 2, at.y + at.h / 2];
    const below = [at.vw / 2, at.y + at.h + 120];
    await seq('tap the video (controls show)', tap(...center), 2000);
    await seq('tap the video again (its pause button)', tap(...center));
    await seq('tap the video again (its play button)', tap(...center), 2000);
    await seq('tap again (its play button)', tap(...center));
    await seq('tap the page', tap(...below), 1500);
    await seq('media key pause, focus in the page', key('KEYCODE_MEDIA_PAUSE'));
    await seq('media key play, focus in the page', key('KEYCODE_MEDIA_PLAY'));
    await seq('tap the video twice, to put the focus there', async () => { tap(...center)(); }, 1500);
    await seq('media key pause, focus in the frame', key('KEYCODE_MEDIA_PAUSE'));
    await seq('media key play, focus in the frame', key('KEYCODE_MEDIA_PLAY'));
    await seq('the page pauses it, focus in the frame', () => h.eval(`__yt.cmd('pauseVideo')`));
    await seq('the page plays it, focus in the frame', () => h.eval(`__yt.cmd('playVideo')`));
    const all = await h.eval('({ msgs: __yt.msgs, sent: __yt.sent, marks: __yt.marks, sig: __yt.sig })');
    fs.writeFileSync('/root/fixtures/controls-webview.json', JSON.stringify({ scenario: 'controls', browser: 'webview', video: RICK, results, ...all }, null, 1));
    out('fixture', `/root/fixtures/controls-webview.json, ${all.msgs.length} messages`);
    console.log('ALL OK');
} catch (e) {
    console.log(`BAD ${e.stack || e.message}`);
    process.exitCode = 1;
} finally {
    h.close?.();
}
process.exit(process.exitCode || 0);

// The room's fullscreen spike (spikes/m30-room-fullscreen): what its two
// drivers share, drive-turn.mjs for Chromium and Firefox and
// drive-android.mjs for the Android app's WebView. The page's side is
// source text a driver evaluates in the page: the recorder, the stage with
// the frame in it as youtube.jsx makes the room's, and what reads a
// stretch of the record. Spike code.
import { setTimeout as sleep } from 'node:timers/promises';

export const NOCOOKIE = 'https://www.youtube-nocookie.com';
// youtube.jsx's, as shipped.
export const SANDBOX = 'allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox';
export const ALLOW = 'autoplay; encrypted-media; picture-in-picture; fullscreen';

// The videos: Rick Astley, 3:33, which plays through in the containers; Me
// at the zoo, 19 s; the embedded player's own demo, 24 min; one whose owner
// refuses embedding; an ID no video has; and live streams, the first still
// live being the one used.
export const RICK = 'dQw4w9WgXcQ';
export const ZOO = 'jNQXAC9IVRw';
export const DEMO = 'M7lc1UVf-VE';
export const REFUSED = 'MeJVWBSsPAY';
export const MISSING = 'aaaaaaaaaaa';
export const LIVES = ['rFZHOHl-L8A', 'jfKfPfyJRdk', '4xDzrJKXOOY', '5qap5aO4i9A'];

// embed is the room's frame's address, as embedURL builds it, with any
// more of YouTube's parameters a trial adds.
export function embed(id, { play = true, start = 0, more = '' } = {}) {
    const query = [];
    if (play) query.push('autoplay=1');
    query.push('enablejsapi=1');
    if (start > 0) query.push(`start=${start}`);
    if (more) query.push(more);
    return `${NOCOOKIE}/embed/${id}?${query.join('&')}`;
}

// REC is the recorder, in the page's realm. It keeps every message a frame
// of the spike's sends, with which frame sent it (the count of frames made
// until then, or -1 for a window no frame has now), whether the frame held
// the page's focus as it came, and what was fullscreen; the commands the
// page sends; the driver's marks; and the page's focus and fullscreen
// signals, with a poll every 25 ms for a change no event reports.
//
// The stage is a box at the page's top left, with the frame filling it and
// a bar under it, as the room's player has: the bar's button asks
// fullscreen of the root (the stage and its bar), the fallback the plan
// names; the stage's f key asks it of the frame, as roomplayer.jsx does.
export const REC = ({ box = 'left:0;top:0;width:960px;height:572px' } = {}) => `(() => {
    if (window.__yt) return true;
    const yt = window.__yt = { t0: performance.now(), msgs: [], sent: [], marks: [], sig: [], keys: [], frames: [], frame: null, info: {}, answered: false };
    yt.now = () => Math.round(performance.now() - yt.t0);
    const fsOf = () => { const e = document.fullscreenElement; return !e ? null : e === yt.frame ? 'frame' : e === yt.root ? 'root' : e === yt.stage ? 'stage' : e.tagName; };
    const active = () => { const e = document.activeElement; return !e ? null : e === yt.frame ? 'frame' : e === yt.stage ? 'stage' : e.tagName; };
    addEventListener('message', (e) => {
        if (e.origin !== '${NOCOOKIE}') return;
        const from = yt.frames.findIndex((f) => f.contentWindow && f.contentWindow === e.source);
        let data = e.data;
        try { data = JSON.parse(e.data); } catch {}
        yt.msgs.push({ ms: yt.now(), frame: from, size: typeof e.data === 'string' ? e.data.length : -1, inFrame: document.activeElement === yt.frame, fs: fsOf(), data });
        if (!yt.frame || e.source !== yt.frame.contentWindow) return;
        yt.answered = true;
        if (data && (data.event === 'infoDelivery' || data.event === 'initialDelivery') && data.info && typeof data.info === 'object') Object.assign(yt.info, data.info);
    });
    const st = () => ({ active: active(), has: document.hasFocus(), vis: document.visibilityState, fs: fsOf() });
    yt.st = st;
    const sig = (what) => yt.sig.push({ ms: yt.now(), what, ...st() });
    addEventListener('blur', () => sig('window blur'));
    addEventListener('focus', () => sig('window focus'));
    document.addEventListener('visibilitychange', () => sig('visibility'));
    document.addEventListener('fullscreenchange', () => sig('fullscreenchange'));
    document.addEventListener('fullscreenerror', () => sig('fullscreenerror'));
    let last = '';
    setInterval(() => { const s = JSON.stringify(st()); if (s !== last) { last = s; sig('poll'); } }, 25);
    yt.send = (obj) => { yt.sent.push({ ms: yt.now(), data: obj }); yt.frame.contentWindow.postMessage(JSON.stringify(obj), '${NOCOOKIE}'); return yt.now(); };
    yt.cmd = (func, args = []) => yt.send({ event: 'command', func, args, id: 1, channel: 'widget' });
    yt.listening = () => yt.send({ event: 'listening', id: 1, channel: 'widget' });
    yt.handshake = () => { yt.listening(); for (const e of ['onStateChange', 'onError', 'onAutoplayBlocked']) yt.cmd('addEventListener', [e]); return true; };
    setInterval(() => { if (yt.frame && yt.loaded && !yt.answered) yt.handshake(); }, 1000);
    yt.mark = (label) => { yt.marks.push({ ms: yt.now(), label, ...st() }); return yt.now(); };

    const root = yt.root = document.createElement('div');
    root.dataset.spikeRoot = '';
    root.style.cssText = 'position:fixed;${box};z-index:99999;display:flex;flex-direction:column;background:#000;color:#fff';
    const stage = yt.stage = document.createElement('div');
    stage.dataset.spikeStage = '';
    stage.tabIndex = -1;
    stage.style.cssText = 'position:relative;flex:1 1 0;min-height:0;outline:none';
    const bar = document.createElement('div');
    bar.style.cssText = 'flex:0 0 32px;display:flex;align-items:center;gap:8px;padding:0 8px;font:12px sans-serif';
    const full = yt.full = document.createElement('button');
    full.type = 'button';
    full.dataset.spikeFull = '';
    full.textContent = 'Fullscreen';
    full.style.cssText = 'height:24px;padding:0 8px;background:#444;color:#fff;border:0';
    full.addEventListener('click', () => {
        yt.mark('bar: fullscreen button');
        if (document.fullscreenElement) document.exitFullscreen().catch((e) => yt.mark('exit refused: ' + e.message));
        else root.requestFullscreen().catch((e) => yt.mark('root refused: ' + e.message));
    });
    const frameFull = yt.frameFull = document.createElement('button');
    frameFull.type = 'button';
    frameFull.dataset.spikeFrameFull = '';
    frameFull.textContent = 'Frame';
    frameFull.style.cssText = full.style.cssText;
    frameFull.addEventListener('click', () => {
        yt.mark('bar: frame fullscreen button');
        yt.frame && yt.frame.requestFullscreen().catch((e) => yt.mark('frame refused: ' + e.message));
    });
    bar.append(full, frameFull);
    root.append(stage, bar);
    document.body.append(root);
    stage.addEventListener('keydown', (e) => {
        yt.keys.push({ ms: yt.now(), key: e.key, on: e.target === stage ? 'stage' : e.target.tagName, ...st() });
        if (e.target !== stage || e.key !== 'f' || e.repeat) return;
        e.preventDefault();
        if (yt.fKey === 'root') full.click();
        else yt.frame && yt.frame.requestFullscreen().catch((e) => yt.mark('frame refused: ' + e.message));
    });
    // home takes the focus back to the stage, as roomplayer.jsx's takeBack.
    yt.home = () => { stage.focus({ preventScroll: true }); return active(); };
    yt.place = () => { const r = stage.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height, dpr: devicePixelRatio, vw: innerWidth, vh: innerHeight,
        sx: window.mozInnerScreenX ?? window.screenX, sy: window.mozInnerScreenY ?? (window.screenY + (window.outerHeight - window.innerHeight)) }; };
    const mid = (e) => { const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; };
    yt.barAt = () => mid(full);
    yt.frameBarAt = () => mid(frameFull);
    yt.center = () => { const r = stage.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height * 0.45, w: r.width, h: r.height, left: r.left, top: r.top }; };
    // lastTime is the latest time a report gave, and when; raceEnd posts a
    // command as the video playing reaches its end, offset ms from it.
    addEventListener('message', (e) => {
        if (!yt.frame || e.source !== yt.frame.contentWindow) return;
        let d; try { d = JSON.parse(e.data); } catch { return; }
        if (d && d.event === 'infoDelivery' && d.info && typeof d.info.currentTime === 'number') yt.lastTime = { t: d.info.currentTime, at: performance.now() };
    });
    yt.raceEnd = (offset, objs, label) => {
        const left = (yt.info.duration - yt.lastTime.t) * 1000 - (performance.now() - yt.lastTime.at) + offset;
        setTimeout(() => { yt.mark(label); for (const o of objs) yt.send(o); }, Math.max(0, left));
        return Math.round(left);
    };
    return true;
})()`;

// FRAME makes the stage's frame again at src, as a new key does in
// roomplayer.jsx: the old one removed, a new one with youtube.jsx's
// attributes, the handshake at its load and each second until answered.
export const FRAME = (src) => `(() => {
    const yt = window.__yt;
    if (yt.frame) yt.frame.remove();
    const f = document.createElement('iframe');
    f.dataset.spikeFrame = '';
    f.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;border:0';
    f.title = 'YouTube video';
    f.setAttribute('sandbox', ${JSON.stringify(SANDBOX)});
    f.setAttribute('allow', ${JSON.stringify(ALLOW)});
    f.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
    f.src = ${JSON.stringify(src)};
    yt.frame = f;
    yt.frames.push(f);
    yt.info = {};
    yt.answered = false;
    yt.loaded = false;
    f.addEventListener('load', () => { yt.loaded = true; yt.mark('frame load'); yt.handshake(); });
    yt.mark('fresh frame: ' + ${JSON.stringify(src)});
    yt.stage.append(f);
    return yt.frames.length - 1;
})()`;

// INSIDE reads YouTube's player inside its frame: the video's own time and
// sound, what's fullscreen there, the frame's size, the volume the player
// keeps in its storage, and where its buttons are, by their labels, since
// YouTube serves more than one set of controls.
export const INSIDE = `(() => {
    window.__inputs ||= { pointer: 0, key: 0, dbl: 0 };
    window.__counting ||= (addEventListener('pointerdown', () => window.__inputs.pointer++, true), addEventListener('keydown', () => window.__inputs.key++, true),
        addEventListener('dblclick', () => window.__inputs.dbl++, true), true);
    const v = document.querySelector('video');
    const shown = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden' && getComputedStyle(e).display !== 'none'; };
    const at = (e) => { const r = e.getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2), w: Math.round(r.width), h: Math.round(r.height), shown: shown(e) }; };
    const named = [...document.querySelectorAll('button, [role=button], [role=slider]')].map((e) => ({ e, name: (e.getAttribute('aria-label') || e.getAttribute('title') || '').trim(), cls: String(e.className).slice(0, 50) }));
    // By its label first, and one that shows before one that doesn't.
    const find = (re) => { const b = named.find((x) => re.test(x.name) && shown(x.e)) || named.find((x) => re.test(x.name)) || named.find((x) => re.test(x.cls) && shown(x.e));
        return b ? { name: b.name, cls: b.cls, ...at(b.e) } : null; };
    let kept = null;
    try { kept = localStorage.getItem('yt-player-volume'); } catch (e) { kept = 'refused: ' + e.name; }
    let session = null;
    try { session = sessionStorage.getItem('yt-player-volume'); } catch (e) { session = 'refused: ' + e.name; }
    const text = (document.body?.innerText || '').replace(/\\s+/g, ' ').trim();
    return { time: v ? Math.round(v.currentTime * 100) / 100 : null, paused: v ? v.paused : null, muted: v ? v.muted : null, volume: v ? Math.round(v.volume * 100) / 100 : null,
        ended: v ? v.ended : null, fs: document.fullscreenElement ? (document.fullscreenElement.id || document.fullscreenElement.tagName) : null,
        w: innerWidth, h: innerHeight, focus: document.hasFocus(), inputs: window.__inputs, ad: !!document.querySelector('.ad-showing'),
        error: /\\bError \\d+|An error occurred|Video unavailable|This video is unavailable|Sign in to confirm/i.test(text) ? text.slice(0, 160) : null,
        kept, session,
        full: find(/^(enter|exit) full ?screen|^full ?screen/i), mute: find(/^(mute|unmute)\\b/i), play: find(/^(play|pause)\\b/i),
        buttons: named.filter((x) => x.name || x.cls).map((x) => x.name + '|' + x.cls + '|' + (shown(x.e) ? 'shown' : 'hidden')).slice(0, 60) };
})()`;

// SPAN says what came between two of the page's times, each relative to
// from: the frame's reports as [ms, frame, event, what it carries], the
// page's signals, the stage's keys and the commands sent.
export const SPAN = (from, to) => `(() => {
    const yt = window.__yt;
    const rel = (x) => x.ms - ${from};
    const within = (x) => x.ms >= ${from} && x.ms < ${to};
    const brief = (d) => {
        if (!d || typeof d !== 'object') return String(d).slice(0, 40);
        const i = d.info;
        if (d.event === 'infoDelivery' || d.event === 'initialDelivery') {
            if (!i || typeof i !== 'object') return i;
            const o = {};
            for (const k of ['playerState', 'currentTime', 'duration', 'muted', 'volume']) if (k in i) o[k] = typeof i[k] === 'number' ? Math.round(i[k] * 100) / 100 : i[k];
            if (i.videoData) { o.id = i.videoData.video_id; o.live = i.videoData.isLive; if (i.videoData.errorCode) o.err = i.videoData.errorCode; o.cpn = (i.videoData.cpn || '').slice(0, 4); }
            return o;
        }
        return i && typeof i === 'object' ? '{…}' : i;
    };
    return {
        msgs: yt.msgs.filter(within).filter((x) => !(x.data && x.data.event === 'infoDelivery' && x.data.info && Object.keys(brief(x.data)).length === 0))
            .map((x) => [rel(x), x.frame, x.data && x.data.event, brief(x.data), x.inFrame ? 'held' : '', x.fs || '']),
        sig: yt.sig.filter(within).map((x) => [rel(x), x.what, x.active, x.has, x.fs]),
        keys: yt.keys.filter(within).map((x) => [rel(x), x.key, x.on]),
        sent: yt.sent.filter(within).map((x) => [rel(x), x.data.func || x.data.event, JSON.stringify(x.data.args || '')]),
    };
})()`;

export const out = (what, v) => console.log(`${what}: ${typeof v === 'string' ? v : JSON.stringify(v)}`);

// until waits for an expression of the page's to hold, and says whether
// it did.
export async function until(evaluate, expression, ms = 20000, every = 100) {
    const end = Date.now() + ms;
    while (Date.now() < end) {
        if (await evaluate(expression).catch(() => false)) return true;
        await sleep(every);
    }
    return false;
}

// uncaptioned is a message without the captions' options its
// apiInfoDelivery lists, 9 KB a time, which nothing here reads: a record
// keeps everything else as it came.
export function uncaptioned(m) {
    const info = m.data?.event === 'apiInfoDelivery' && m.data.info;
    if (!info || typeof info !== 'object' || !('captions' in info)) return m;
    const { captions, ...rest } = info;
    return { ...m, data: { ...m.data, info: rest } };
}

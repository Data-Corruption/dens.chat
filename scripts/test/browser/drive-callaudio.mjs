// The callaudio check: alice in the first browser named and bob in the second,
// in a call, each page playing it as Android's app has it play: its call's
// audio contexts made once the microphone is open, and the voices through
// the call's context, as the page does where the service says audio may
// start without a click. Each hears the other there, at the level chosen
// for them, 200% too, under the call's volume from the settings,
// and not at all while deafened: each level read as what leaves the
// member's volume over what came into it, in the same samples, so the
// speech's own rises and falls cancel, and silence read of all the page
// plays while their voice comes in. A page Chromium froze plays
// its call again as it thaws, and so does a page that hears resume with
// its elements paused, in either browser; and the call's notes in the log
// say what each page sent a second, what its encoder aimed at, and how far
// its voice processor ran behind.
//
//   run.sh callaudio chromium|firefox chromium|firefox
import { setTimeout as sleep } from 'node:timers/promises';
import { ALICE, BOB, checks, launch, openSettings, pair, waitFor } from './browsers.mjs';

const [, , aName, bName] = process.argv;
const { DEN: den } = process.env;
// What each page asks of the browser, in order, and what each of its audio
// contexts plays, heard through an analyser as its speakers would hear it.
// A member's voice enters the call's context as their stream's source and
// leaves through one gain, their volume times the call's, nothing when
// deafened, into the destination: an analyser on each side of that gain
// holds the same samples before it and after.
const PRELOAD = `() => {
    if (window.__acs) return;
    window.__order = [];
    window.__acs = [];
    window.__voices = [];
    window.__resumed = 0;
    document.addEventListener('resume', () => window.__resumed++);
    const AC = window.AudioContext;
    window.AudioContext = class extends AC {
        constructor(...a) {
            super(...a);
            this.__out = this.createAnalyser();
            window.__acs.push(this);
            window.__order.push('context');
        }
    };
    const connect = AudioNode.prototype.connect;
    AudioNode.prototype.connect = function (to, ...rest) {
        const r = connect.call(this, to, ...rest);
        if (this instanceof MediaStreamAudioSourceNode && to instanceof GainNode) to.__from = this;
        if (to === this.context?.destination && this.context.__out) {
            connect.call(this, this.context.__out);
            if (this.__from) {
                const tap = (node) => { const a = this.context.createAnalyser(); a.fftSize = 16384; connect.call(node, a); return a; };
                window.__voices.push({ stream: this.__from.mediaStream.id, in: tap(this.__from), out: tap(this) });
            }
        }
        return r;
    };
    const md = navigator.mediaDevices;
    const gum = md.getUserMedia.bind(md);
    md.getUserMedia = (c) => gum(c).then((s) => (window.__order.push('microphone'), s));
    const Au = window.Audio;
    window.__audios = [];
    window.Audio = function (...a) { const el = new Au(...a); window.__audios.push(el); return el; };
}`;
// LOUDEST is the loudest the page's contexts played over two seconds, in
// dBFS.
const LOUDEST = `(async () => {
    let most = -120;
    for (let i = 0; i < 20; i++) {
        for (const c of window.__acs.filter((x) => x.state === 'running')) {
            const b = new Float32Array(c.__out.fftSize);
            c.__out.getFloatTimeDomainData(b);
            let s = 0;
            for (const x of b) s += x * x;
            most = Math.max(most, 10 * Math.log10(Math.max(s / b.length, 1e-12)));
        }
        await new Promise((r) => setTimeout(r, 100));
    }
    return Math.round(most);
})()`;
// HEARD reads the other member's voice on a page for two seconds, either
// side of their volume at once, each read a third of a second of samples:
// in and out, the loudest of each in dBFS; gain, what went out over what
// came in, in dB, by their energy summed over the reads; and spread, how
// far apart the gains of the reads that sounded were. The page plays them
// afresh as their stream changes, cutting the analysers off the old, so
// the newest are theirs; the soundboard's track plays the same way, and
// isn't them. all is the loudest the page's contexts played the while, as
// LOUDEST reads it: a voice left playing beside the newest sounds there.
const HEARD = `(async () => {
    const v = window.__voices.filter((x) => x.stream !== 'soundboard').at(-1);
    if (!v) return null;
    const a = new Float32Array(v.in.fftSize);
    const b = new Float32Array(v.out.fftSize);
    const energy = (buf) => { let s = 0; for (const x of buf) s += x * x; return s / buf.length; };
    const db = (x) => 10 * Math.log10(Math.max(x, 1e-12));
    const hundredth = (x) => Math.round(x * 100) / 100;
    let came = 0, went = 0, most = [0, 0, 0];
    const each = [];
    for (let i = 0; i < 20; i++) {
        v.in.getFloatTimeDomainData(a);
        v.out.getFloatTimeDomainData(b);
        const [x, y] = [energy(a), energy(b)];
        came += x;
        went += y;
        most = [Math.max(most[0], x), Math.max(most[1], y), most[2]];
        if (x > 1e-7 && y > 1e-11) each.push(db(y) - db(x));
        for (const c of window.__acs.filter((k) => k.state === 'running')) {
            const o = new Float32Array(c.__out.fftSize);
            c.__out.getFloatTimeDomainData(o);
            most[2] = Math.max(most[2], energy(o));
        }
        await new Promise((r) => setTimeout(r, 100));
    }
    return { in: Math.round(db(most[0])), out: Math.round(db(most[1])), all: Math.round(db(most[2])), gain: hundredth(db(went) - db(came)),
        spread: each.length ? hundredth(Math.max(...each) - Math.min(...each)) : null };
})()`;
// A gain is read only of a voice that sounds, and silence only under one:
// with nothing coming in, nothing going out says nothing of the volume.
// Silence is the whole page's, not their newest volume's alone.
const sounds = (h) => !!h && h.in > -50;
const silent = (h) => sounds(h) && h.out < -90 && h.all < -90;
// BAND is how far, in dB, a gain may stand from the one its volume makes:
// the volume only multiplies, so a read errs only where the browser
// renders between its two analysers' reads, by hundredths. TWICE is the
// gain of a volume doubled.
const BAND = 0.25;
const TWICE = 6.02;
const at = (h, db) => sounds(h) && Math.abs(h.gain - db) <= BAND;
// The members' elements: the call's soundboard track plays in one
// of its own, which isn't a member's.
const ELEMENTS = `JSON.stringify(window.__audios.filter((a) => a.srcObject && a.srcObject.id !== 'soundboard').map((a) => (a.paused ? 'paused' : a.muted ? 'muted' : 'playing')))`;
const button = (label) => `[...document.querySelectorAll('button')].find((x) => x.getAttribute('aria-label') === ${JSON.stringify(label)})`;
const sides = [
    { ...ALICE, browser: aName, debug: 9333, other: 'Bob' },
    { ...BOB, browser: bName, debug: 9334, other: 'Alice' },
];
const [A, B] = sides;
const c = checks();
const report = c.report;
const opened = [];
try {
    for (const s of sides) {
        s.b = await launch(s.browser, s.debug, { media: s.browser === 'firefox' ? 'pulse' : true, preload: PRELOAD });
        opened.push(s.b);
        await pair(s.b, s);
        await s.b.go(`http://localhost:${s.port}/den/${den}`);
        await waitFor(() => s.b.eval(`!!document.querySelector('button[title^="Join the call"]')`), `${s.name}'s voice channel`);
        // As the service says to the app's page.
        await s.b.eval(`(document.getElementById('app').dataset.autoplay = 'true', true)`);
        await s.b.eval(`document.querySelector('button[title^="Join the call"]').click(), true`, true);
    }
    for (const s of sides) await waitFor(() => s.b.eval(`document.body.innerText.includes('Connected')`), `${s.name} in the call`, 30000);
    await sleep(3000);

    for (const s of sides) {
        const order = await s.b.eval(`JSON.stringify(window.__order)`);
        const contexts = await s.b.eval(`JSON.stringify(window.__acs.map((x) => x.state + ' ' + x.sampleRate))`);
        const o = JSON.parse(order);
        report(o[0] === 'microphone' && o.filter((x) => x === 'context').length === 2 && JSON.parse(contexts).every((x) => x.startsWith('running')),
            `${s.name} in ${s.browser} made the call's contexts once the microphone was open: ${order}, ${contexts}`);
        const heard = await waitFor(async () => {
            const db = await s.b.eval(LOUDEST);
            return db > -50 ? db : null;
        }, `${s.name} to hear ${s.other} through the call's context`, 20000).catch((e) => e.message);
        const els = await s.b.eval(ELEMENTS);
        report(typeof heard === 'number' && els === '["muted"]', `${s.name} hears ${s.other} through the call's context at ${heard} dBFS, ${s.other}'s element muted and playing: ${els}`);
    }

    // Bob turns Alice down to nothing and back, and deafens: her voice in
    // his call's context follows.
    const slide = (pct) => B.b.eval(`(() => {
        if (!document.querySelector('input[aria-label="Volume for Alice"]')) document.querySelector('button[aria-label="Options for Alice in the call"]').click();
        return new Promise((resolve) => setTimeout(() => {
            const input = document.querySelector('input[aria-label="Volume for Alice"]');
            if (!input) return resolve(false);
            input.value = '${pct}';
            input.dispatchEvent(new Event('input', { bubbles: true }));
            resolve(true);
        }, 200));
    })()`);
    // Each read waits out the samples from before its change: half a
    // second, past the third of one a read holds.
    const heard = async () => {
        await sleep(500);
        return B.b.eval(HEARD);
    };
    const q = JSON.stringify;
    await slide(0);
    const down = await heard();
    await slide(200);
    const louder = await heard();
    await slide(100);
    await B.b.eval(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })), true`);
    const up = await heard();
    const over = louder && up ? Math.round((louder.gain - up.gain) * 100) / 100 : null;
    report(at(louder, TWICE) && at(up, 0), `${B.browser}'s Alice at 200% plays ${louder?.gain} dB over what came in, ${over} dB over 100% (${TWICE} wanted): ${q({ louder, up })}`);
    await B.b.eval(`${button('Deafen')}.click(), true`);
    const deaf = await heard();
    await B.b.eval(`${button('Undeafen')}.click(), true`);
    await B.b.eval(`${button('Unmute')}?.click(), true`);
    const hearing = await heard();
    report(silent(down) && at(up, 0) && silent(deaf) && at(hearing, 0),
        `${B.browser}'s Alice at 0% plays ${down?.all} dBFS of the ${down?.in} that came in, at 100% ${up?.gain} dB over it, deafened ${deaf?.all} dBFS of ${deaf?.in}, and hearing again ${hearing?.gain} dB over it: ${q({ down, deaf, hearing })}`);

    // The call's volume in the settings turns everyone down at once, and
    // the browser keeps it.
    await openSettings(B.b, 'Voice');
    const loudness = async (pct) => {
        await B.b.eval(`(() => {
            const r = document.querySelector('input[aria-label="Call volume"]');
            r.value = '${pct}';
            r.dispatchEvent(new Event('input', { bubbles: true }));
            return true;
        })()`);
        return heard();
    };
    const whole = await loudness(100);
    const half = await loudness(50);
    const kept = await B.b.eval(`localStorage.getItem('DENS_CALL_VOLUME')`);
    const none = await loudness(0);
    const again = await loudness(100);
    await B.b.eval(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })), true`);
    report(at(whole, 0) && at(half, -TWICE) && kept === '0.5' && silent(none) && at(again, 0),
        `${B.browser}'s call volume plays Alice ${whole?.gain} dB over what came in at 100%, ${half?.gain} at 50% (kept ${kept}, ${-TWICE} wanted), ${none?.all} dBFS of ${none?.in} at 0%, and ${again?.gain} at 100% again: ${q({ whole, half, none, again })}`);

    // A page whose elements a freeze paused plays them again as it hears
    // resume; Chromium freezes and thaws a page itself too.
    for (const s of sides) {
        await s.b.eval(`(window.__audios.forEach((a) => a.pause()), true)`);
        await s.b.eval(`(document.dispatchEvent(new Event('resume')), true)`);
        await sleep(500);
        const els = await s.b.eval(ELEMENTS);
        let thawed = 'not frozen: Firefox freezes no page';
        if (s.browser === 'chromium') {
            await s.b.cdp('Page.setWebLifecycleState', { state: 'frozen' });
            await sleep(3000);
            await s.b.cdp('Page.setWebLifecycleState', { state: 'active' });
            await sleep(1000);
            thawed = `frozen and thawed, it heard resume ${await s.b.eval('window.__resumed')} times, its elements ${await s.b.eval(ELEMENTS)}`;
        }
        const db = await s.b.eval(LOUDEST);
        report(els === '["muted"]' && db > -50 && (s.browser !== 'chromium' || thawed.includes('["muted"]')),
            `${s.name} in ${s.browser} played its call again on resume: ${els}, ${thawed}, hearing ${s.other} at ${db} dBFS`);
    }

    // The notes summing the call up every 10 s say what each page sent a
    // second, what its encoder aimed at, where its browser says, and how
    // far its voice processor ran behind: as far as Chromium froze it, which
    // rendered nothing the while, and hardly at all in Firefox.
    await sleep(11000);
    for (const s of sides) {
        const logs = await s.b.eval(`fetch('/api/logs').then((r) => r.text())`);
        const stats = logs.split('\n').filter((l) => l.includes('; sending ')).at(-1) || '';
        const rate = Number(stats.match(/sending (\d+) kbit\/s/)?.[1] ?? -1);
        const aim = stats.match(/of the (\d+) its encoder aims at/)?.[1];
        const behind = Number(stats.match(/its voice processor (\d+) ms behind/)?.[1] ?? -1);
        const froze = logs.includes('its browser froze it');
        const thawed = logs.includes('its browser thawed it, and it plays the call again');
        const chromium = s.browser === 'chromium';
        report(rate > 8 && (chromium ? behind > 2500 && behind < 3500 && aim === '96' && froze && thawed : behind >= 0 && behind < 250 && !aim && thawed),
            `${s.name}'s notes: sending ${rate} kbit/s, aiming at ${aim ?? 'nothing said'}, ${behind} ms behind, froze ${froze}, thawed ${thawed}`);
    }
} catch (e) {
    c.fail(e);
} finally {
    for (const b of opened) await b.close().catch(() => {});
}
c.finish();

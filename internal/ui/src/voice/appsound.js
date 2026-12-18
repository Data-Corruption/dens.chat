// A share's sound from one app: the frames of the socket the page that
// shares keeps with the service while its share lasts (the client
// router's sharesound.go has them whole). The page asks for the apps
// playing sound while its picker is open, and names the one to read; the
// service sends the list, by name, what keeps the sound from being read,
// and the sound itself, as binary, which the page's worker hands the
// player's worklet as it does Relay's. Below the frames, the share's
// player, which plays it into the track the share sends.
//
// An app's name is another program's word: text to draw, and to send back
// as it came. The page keeps none past its share.

/** SOUND_PATH is the socket's path on the page's own origin */
export const SOUND_PATH = '/api/share/sound';
// What a list holds at most, and a name.
export const MOST_APPS = 32;
const NAME_LENGTH = 64;

/** listFrame asks for the apps playing sound, as the picker opens, or
    for no more, as it closes */
export function listFrame(on) {
    return JSON.stringify({ t: 'list', on: !!on });
}

/** pickFrame names the app to read, as it was listed, or '' for none */
export function pickFrame(app) {
    return JSON.stringify({ t: 'pick', app: typeof app === 'string' ? app : '' });
}

// isName says whether the service could have listed s: text with no
// control characters, at most 64 characters long.
function isName(s) {
    // eslint-disable-next-line no-control-regex
    return typeof s === 'string' && s !== '' && !/[\u0000-\u001f\u007f-\u009f]/.test(s) && [...s].length <= NAME_LENGTH;
}

const text = (v) => (typeof v === 'string' ? v : '');

/** readSoundFrame reads a text frame the service sent: {t: 'apps', apps,
    problem}, the apps playing and why there's no list; {t: 'problem',
    why}, what keeps the picked app's sound from being read, '' once it's
    read; {t: 'ended', why}, why the socket ends; or null for anything
    else. What isn't a name is left out of a list. */
export function readSoundFrame(frame) {
    let m;
    try {
        m = JSON.parse(frame);
    } catch {
        return null;
    }
    if (!m || typeof m !== 'object' || Array.isArray(m)) return null;
    switch (m.t) {
        case 'apps': {
            const apps = [];
            for (const name of Array.isArray(m.apps) ? m.apps : []) {
                if (isName(name) && !apps.includes(name) && apps.length < MOST_APPS) apps.push(name);
            }
            return { t: 'apps', apps, problem: text(m.problem) };
        }
        case 'problem':
            return { t: 'problem', why: text(m.why) };
        case 'ended':
            return { t: 'ended', why: text(m.why) };
    }
    return null;
}

// The share's player: Relay's worker and worklet playing the app's sound
// into a destination in a context of the share's own, at the rate every
// capture comes at, so the worklet steps between like rates. The
// destination's one track goes on the share's sound sender, silent until
// an app is picked. Its socket opens the first time the picker opens, and
// one worklet node, made at the first pick, plays every pick of the
// share; a pick changes only what the service sends.

const RATE = 48000;
// BUFFER is the worklet's buffer, in milliseconds: Relay's Low.
const BUFFER = 40;

// ENDED says why an app's sound stopped, by the service's word for it.
const ENDED = {
    call: 'App sound stopped: the call dropped.',
    page: 'App sound stopped: another tab took it over.',
    closing: 'App sound stopped: Dens stopped.',
};

/** appEndedText says why a share's app sound stopped */
export function appEndedText(why) {
    // Only the table's own keys, since a word like constructor would find
    // what every object inherits, which the share's row can't draw.
    return (typeof why === 'string' && Object.hasOwn(ENDED, why) && ENDED[why]) || 'App sound stopped: lost touch with Dens on this device.';
}

/** UNPLAYABLE is what keeps a share's app sound from playing where the
    browser can't run its player */
export const UNPLAYABLE = "This browser couldn't play the app's sound.";

/** appPlayer makes a share's player, in the click that starts the share,
    so its context may play. changed hears 'list' as what the picker shows
    changes; 'ended' as the socket ends by itself while an app was picked,
    and 'unpicked' as the player fails while one was, the pick then none.
    app is the page's element's data, which names the worker and the
    worklet. */
export function appPlayer(app, changed) {
    const ctx = new AudioContext({ sampleRate: RATE });
    try {
        const dest = ctx.createMediaStreamDestination();
        const p = {
            app, ctx, dest, changed, track: dest.stream.getAudioTracks()[0],
            // The worklet's module loads as the share starts, ready for a pick.
            ready: ctx.audioWorklet.addModule(app.relayWorklet),
            worker: null, node: null, placing: null, port: null, closed: false,
            // What the picker shows: the pick, the apps playing, whether a
            // list came since the socket opened, why there's none, what keeps
            // the pick from being read, why the socket ended, and whether the
            // player failed for good.
            picked: '', apps: [], listed: false, listProblem: '', problem: '', ended: '', broken: false,
        };
        p.ready.catch(() => {});
        return p;
    } catch (e) {
        // Nothing else holds the context to close it, and an open one runs
        // until the page goes.
        ctx.close().catch(() => {});
        throw e;
    }
}

// connect opens the player's socket, in a worker of its own, unless one
// is open; the worklet node takes the worker's packets on a channel, which
// holds them until the node exists.
function connect(p) {
    if (p.worker) return;
    const worker = new Worker(p.app.relayWorker, { type: 'module' });
    const pipe = new MessageChannel();
    worker.onmessage = (e) => heard(p, worker, e.data);
    worker.postMessage({ port: pipe.port1 }, [pipe.port1]);
    const scheme = location.protocol === 'https:' ? 'wss:' : 'ws:';
    worker.postMessage({ url: `${scheme}//${location.host}${SOUND_PATH}` });
    p.worker = worker;
    if (p.node) p.node.port.postMessage({ port: pipe.port2 }, [pipe.port2]);
    else p.port = pipe.port2;
    if (p.ended) {
        p.ended = '';
        p.changed('list');
    }
}

// heard takes what the worker says: the service's words, or the socket's
// end.
function heard(p, worker, m) {
    if (p.closed || p.worker !== worker) return;
    if (m?.t === 'ended' || m?.t === 'closed') {
        ended(p, m.t === 'ended' ? m.why : 'closed');
        return;
    }
    const f = m?.t === 'text' ? readSoundFrame(m.text) : null;
    if (f?.t === 'apps') {
        p.apps = f.apps;
        p.listProblem = f.problem;
        p.listed = true;
    } else if (f?.t === 'problem') {
        p.problem = f.why;
    } else {
        return;
    }
    p.changed('list');
}

// ended drops the socket that ended, and the pick with it; the picker
// opens another. A why that isn't text says no more than the socket's own
// closing.
function ended(p, why) {
    const was = p.picked;
    p.worker.terminate();
    p.worker = null;
    Object.assign(p, { picked: '', apps: [], listed: false, listProblem: '', problem: '', ended: appEndedText(typeof why === 'string' ? why : 'closed') });
    p.changed(was ? 'ended' : 'list');
}

// place makes the worklet node, once, and hands it the socket's packets.
function place(p) {
    p.placing ??= p.ready.then(() => {
        if (p.closed) return;
        const node = new AudioWorkletNode(p.ctx, 'relay', { numberOfInputs: 0, outputChannelCount: [2], processorOptions: { buffer: BUFFER } });
        // The worklet reports every two seconds, which a port nobody
        // listens on would keep for the share's life.
        node.port.onmessage = () => {};
        node.connect(p.dest);
        p.node = node;
        if (p.port) node.port.postMessage({ port: p.port }, [p.port]);
        p.port = null;
    }).catch(() => {
        if (p.closed) return;
        // Nothing plays what the service would read, so it reads none.
        const was = p.picked;
        p.broken = true;
        p.picked = '';
        if (was) p.worker?.postMessage({ send: pickFrame('') });
        p.changed(was ? 'unpicked' : 'list');
    });
    return p.placing;
}

/** listApps asks the service for the apps playing sound, as the picker
    opens, opening the socket the first time, or for no more, as it
    closes */
export function listApps(p, on) {
    if (!p || p.closed || (!on && !p.worker)) return;
    connect(p);
    p.worker.postMessage({ send: listFrame(on) });
}

/** pickApp names the app whose sound plays, or '' for none: called from
    the click that picks, which lets the context play */
export function pickApp(p, name) {
    if (!p || p.closed || p.broken) return;
    p.ctx.resume().catch(() => {});
    connect(p);
    p.picked = name;
    p.problem = '';
    p.worker.postMessage({ send: pickFrame(name) });
    if (name) place(p);
}

/** closeApp ends a share's player for good: its socket, its node, its
    track and its context. */
export function closeApp(p) {
    if (!p || p.closed) return;
    p.closed = true;
    if (p.worker) {
        p.worker.postMessage({ stop: true });
        p.worker.terminate();
        p.worker = null;
    }
    p.node?.disconnect();
    p.track?.stop();
    p.ctx.close().catch(() => {});
}

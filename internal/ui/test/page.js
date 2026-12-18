// A browser's and the local service's stand-ins, for a test that mounts
// the page: a window whose history moves, storage, the stream's socket,
// through which the test sends the service's messages, and requests
// answered by path, at once or when the test says.

import './dom.js';

Object.assign(Object.getPrototypeOf(globalThis.document.createElement('div')), { scrollHeight: 0, scrollTop: 0, scrollLeft: 0, clientHeight: 0, clientWidth: 0, clientLeft: 0, scrollTo() {} });
globalThis.document.visibilityState = 'visible';
globalThis.document.addEventListener = () => {};
globalThis.document.removeEventListener = () => {};
// The app looks for the tab's icon, the dialogs open and its own element.
globalThis.document.querySelector = () => null;
globalThis.document.querySelectorAll = () => [];
globalThis.document.getElementById = () => null;
globalThis.requestAnimationFrame = (fn) => setTimeout(fn, 0);
globalThis.cancelAnimationFrame = (id) => clearTimeout(id);
// A menu or a picker that opens under its button measures the room the
// window gives it.
globalThis.innerHeight = 768;

// What the browser keeps, of one that opened Dens before, so the page asks
// nothing about link previews.
export const kept = new Map([['DENS_YOUTUBE', '1']]);
globalThis.localStorage = {
    getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, String(v)), removeItem: (k) => kept.delete(k),
    key: (i) => [...kept.keys()][i] ?? null,
    get length() {
        return kept.size;
    },
};

// layout.wide says whether the window is wider than the phone layout.
export const layout = { wide: true };
// The window's history holds entries and moves through them a task later,
// as a browser's does, telling the page with popstate. SLOW_HISTORY, in
// milliseconds, makes each move that much later, which finds a test that
// reads the address before a move has landed.
const heard = {};
const entries = [{ state: null, path: '/' }];
let entry = 0;
// How many moves have yet to land.
let moving = 0;
function show(i) {
    entry = i;
    globalThis.window.location.pathname = entries[i].path;
}
export const browser = {
    // open sets the address the page opens at, before its history starts.
    open(path) {
        entries.splice(0, Infinity, { state: null, path });
        show(0);
    },
    // back is the browser's Back, as a member presses it, and forward its
    // Forward, by as many entries as its history's menu takes at once.
    back: () => globalThis.window.history.go(-1),
    forward: (by = 1) => globalThis.window.history.go(by),
    // ahead puts entries, each { state, path }, after the one shown, in
    // place of any there: what Forward goes to.
    ahead(...ahead) {
        entries.splice(entry + 1, Infinity, ...ahead);
    },
    paths: () => entries.map((e) => e.path),
    at: () => entry,
    path: () => entries[entry].path,
    // resting says no move is on its way: an address read before then is
    // the one before the move.
    resting: () => moving === 0,
};
// capturing says whether a listener asked to hear an event on its way down.
const capturing = (how) => how === true || !!how?.capture;
globalThis.window = {
    document: globalThis.document,
    innerHeight: globalThis.innerHeight,
    get innerWidth() {
        return layout.wide ? 1280 : 390;
    },
    location: { protocol: 'http:', host: 'localhost:1', pathname: '/', search: '', hash: '', reload() {} },
    matchMedia: () => ({ matches: layout.wide, addEventListener() {}, removeEventListener() {} }),
    addEventListener: (type, fn, how) => {
        (heard[type] ||= []).push({ fn, capture: capturing(how) });
    },
    // A page that's gone hears nothing more, as one mounted again would
    // otherwise hear each key twice.
    removeEventListener: (type, fn, how) => {
        const at = (heard[type] || []).findIndex((l) => l.fn === fn && l.capture === capturing(how));
        if (at >= 0) heard[type].splice(at, 1);
    },
    history: {
        get state() {
            return entries[entry].state;
        },
        pushState(state, _, path) {
            entries.splice(entry + 1, Infinity, { state, path });
            show(entry + 1);
        },
        replaceState(state, _, path) {
            entries[entry] = { state, path };
            show(entry);
        },
        go(delta) {
            moving++;
            setTimeout(() => {
                moving--;
                const to = entry + delta;
                if (to < 0 || to >= entries.length) return;
                show(to);
                [...(heard.popstate || [])].forEach((l) => l.fn({ state: entries[to].state }));
            }, Number(process.env.SLOW_HISTORY || 0));
        },
    },
    requestAnimationFrame: globalThis.requestAnimationFrame,
    cancelAnimationFrame: globalThis.cancelAnimationFrame,
};

const sockets = [];
class Socket {
    static CONNECTING = 0;
    static OPEN = 1;
    readyState = Socket.OPEN;
    listeners = {};
    constructor() {
        sockets.push(this);
    }
    addEventListener(type, fn) {
        (this.listeners[type] ||= []).push(fn);
    }
    send() {}
    close() {}
}
globalThis.WebSocket = Socket;

// hear sends a message of the service's down the page's stream.
export function hear(msg) {
    for (const fn of sockets.at(-1).listeners.message || []) fn({ data: JSON.stringify(msg) });
}

export const streaming = () => sockets.length > 0;

// drop closes the page's stream, as the service going away does.
export function drop() {
    for (const fn of sockets.at(-1).listeners.close || []) fn();
}

// answers holds what the service answers by method and path: a body, or
// a function that returns one or a promise of one. asked is every request,
// and sent what each one that had a body sent, by method and path.
export const answers = {};
export const asked = [];
export const sent = {};
globalThis.fetch = async (path, opts = {}) => {
    const key = `${opts.method || 'GET'} ${path.split('?')[0]}`;
    asked.push(key);
    if (opts.body) sent[key] = JSON.parse(opts.body);
    let answer = answers[key];
    if (typeof answer === 'function') answer = await answer();
    const status = answer === undefined ? 404 : 200;
    return { ok: status < 400, status, headers: { get: () => null }, text: async () => JSON.stringify(answer ?? { error: 'no such thing' }) };
};

// later is an answer the test gives when it chooses, by calling give.
export function later() {
    const out = { give: null, asked: 0 };
    out.answer = () => new Promise((resolve) => {
        out.asked++;
        out.give = resolve;
    });
    return out;
}

export const settle = (ms = 5) => new Promise((resolve) => setTimeout(resolve, ms));

export async function until(cond, what) {
    for (let i = 0; i < 200; i++) {
        if (cond()) return;
        await settle();
    }
    throw new Error(`timed out waiting for ${what}`);
}

export const has = (name, value) => (n) => name in (n.attributes || {}) && (value === undefined || n.attributes[name] === value);
export const spinner = (n) => /\bloading-spinner\b/.test(n.attributes?.class || '');

export function findAll(node, match, found = []) {
    if (node.nodeType === 1 && match(node)) found.push(node);
    for (const child of node.childNodes || []) findAll(child, match, found);
    return found;
}

export function click(node) {
    node.dispatch('click', { target: node, preventDefault() {} });
}

// press is a key the member presses with the focus on the page itself and
// nothing open over it, since the document here finds no layer: the
// window's listeners hear it, the capturing ones first, as a browser tells
// them, and it says whether one took the key's default.
export function press(key, mods = {}) {
    const e = {
        type: 'keydown', key, code: key, target: null, repeat: false, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...mods,
        defaultPrevented: false,
        preventDefault() {
            this.defaultPrevented = true;
        },
        stopPropagation() {},
    };
    const all = [...(heard.keydown || [])];
    for (const l of [...all.filter((l) => l.capture), ...all.filter((l) => !l.capture)]) l.fn(e);
    return e.defaultPrevented;
}

export const button = (text) => (n) => n.localName === 'button' && n.textContent.trim() === text;
export const dialog = (n) => n.attributes?.role === 'dialog';

export function type(input, value) {
    input.value = value;
    input.dispatch('input', { target: input });
}

export function submit(form) {
    form.dispatch(form.listeners.submit ? 'submit' : 'Submit', { target: form, preventDefault() {} });
}

// What the service says of a den: its row in the list, and its state.
export const status = (id, more = {}) => ({ den_id: id, name: `Den ${id}`, state: 'connected', role: 'member', url: `https://${id}.example`, username: 'me', seal: true, ...more });
export const list = (version, ...dens) => ({ epoch: 'e', version, dens, sign_ins: [], hosting: { can_host: false, enabled: false } });
export const view = (id, more = {}) => ({
    ...status(id), me: { id: '1', username: 'me', display_name: 'Me' },
    members: [{ id: '1', username: 'me', display_name: 'Me' }, { id: '2', username: 'bo', display_name: `Bo of ${id}` }],
    groups: [], online: ['1'], calls: [], limits: {}, emoji: [], events: [], collections: [],
    channels: [
        { id: '10', kind: 'text', name: `general-${id}`, position: 0 }, { id: '11', kind: 'text', name: `random-${id}`, position: 1 },
        { id: '40', kind: 'dm', members: ['1', '2'] },
    ],
    read_states: [{ channel_id: '10', mention_count: 0 }, { channel_id: '11', mention_count: 0 }, { channel_id: '40', mention_count: 0, last_message_id: '5', message_id: '5' }],
    ...more,
});

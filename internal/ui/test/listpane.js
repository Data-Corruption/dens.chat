// A message pane alone, for the tests of its list: a channel's, or a
// conversation's of one den's thread or two, over dens that page as the
// service does (fakeden.js), with what was asked of them, a send the test
// holds or refuses, and a layout for the list, which the tests' DOM has
// none of. A test imports page.js first.

import { browser, findAll, has, settle, until } from './page.js';
import { h, render } from 'preact';
import { FakeDen } from './fakeden.js';

// A desktop's window: wide, with a mouse, so a message has its hover bar
// and Enter sends.
globalThis.window.matchMedia = (q) => ({ matches: q !== '(pointer: coarse)', addEventListener() {}, removeEventListener() {} });
Object.assign(Object.getPrototypeOf(document.createElement('textarea')), { value: '', setSelectionRange() {}, click() {} });
globalThis.ResizeObserver = class {
    observe() {}
    disconnect() {}
};
globalThis.location = globalThis.window.location;

// view is the pane's layout while on: height px from its top to its
// list's foot, and in that a list's box over rows row px tall, stacked
// from its content's top, with nothing between them. The bar over unread,
// while it shows, stands bar px tall in what holds it, just over the box,
// and the box is that much shorter. A list's rows are what carry data-uid,
// as the pane finds them, and its scrollTop holds within what it can
// scroll, as a browser's does.
export const view = { on: false, height: 200, row: 100, bar: 28 };
const proto = Object.getPrototypeOf(document.createElement('div'));
const lays = (n) => view.on && 'data-scroller' in (n.attributes || {});
const laid = (n) => findAll(n, has('data-uid'));
const barIn = (n) => !!n && (n.childNodes || []).some((c) => 'data-unread-bar' in (c.attributes || {}));
// over is how tall the bar stands over a list's box.
const over = (box) => {
    const beside = box.parentNode?.childNodes || [];
    return barIn(beside[beside.indexOf(box) - 1]) ? view.bar : 0;
};
const tall = (box) => view.height - over(box);
const most = (box) => Math.max(tall(box), laid(box).length * view.row) - tall(box);
const tops = new WeakMap();
const plain = { all: proto.querySelectorAll, rect: proto.getBoundingClientRect };
// A list whose scrollTop changed, by the member's hand or the page's, hears
// one scroll event for it a moment later, as a browser tells it at the
// next frame.
const telling = new Set();
function tell(box) {
    if (telling.has(box)) return;
    telling.add(box);
    setTimeout(() => {
        telling.delete(box);
        if (box.listeners.Scroll) box.dispatch('Scroll');
    }, 0);
}
Object.defineProperties(proto, {
    scrollHeight: { configurable: true, get() { return lays(this) ? most(this) + tall(this) : 0; }, set() {} },
    clientHeight: { configurable: true, get() { return lays(this) ? tall(this) : 0; }, set() {} },
    offsetHeight: { configurable: true, get() { return view.on && ('data-unread-bar' in this.attributes || barIn(this)) ? view.bar : 0; }, set() {} },
    scrollTop: {
        configurable: true,
        get() { return lays(this) ? Math.max(0, Math.min(tops.get(this) || 0, most(this))) : tops.get(this) || 0; },
        set(to) {
            const was = this.scrollTop;
            tops.set(this, lays(this) ? Math.max(0, Math.min(to, most(this))) : to);
            if (lays(this) && this.scrollTop !== was) tell(this);
        },
    },
});
proto.getBoundingClientRect = function rect() {
    return lays(this) ? { top: over(this), bottom: view.height, left: 0, right: 0, width: 0, height: tall(this) } : plain.rect.call(this);
};
proto.querySelectorAll = function all(selector) {
    if (!lays(this)) return plain.all.call(this, selector);
    const box = this;
    return laid(box).map((n, i) => ({
        dataset: { uid: n.attributes['data-uid'], uids: n.attributes['data-uids'], den: n.attributes['data-den'] },
        offsetHeight: view.row,
        getBoundingClientRect: () => ({ top: over(box) + i * view.row - box.scrollTop, bottom: over(box) + (i + 1) * view.row - box.scrollTop, height: view.row }),
    }));
};

// The service's stand-in: each den's thread is a FakeDen, its member there
// me, whatever channel is asked for. asked is every request, with what it
// sent. A message sent is added to its den's thread, as the den would,
// dated now; while posts.hold is a promise the den's answer waits on it,
// and while posts.refuse is a line the den refuses with it.
export const dens = {};
export const asked = [];
export const posts = { hold: null, refuse: '' };
globalThis.fetch = async (path, opts = {}) => {
    const method = opts.method || 'GET';
    const bare = path.split('?')[0];
    const body = opts.body ? JSON.parse(opts.body) : null;
    asked.push({ key: `${method} ${bare}`, path, body });
    const [status, out] = await serve(method, bare, path, body);
    return { ok: status < 400, status, headers: { get: () => null }, text: async () => JSON.stringify(out) };
};

async function serve(method, bare, path, body) {
    const thread = bare.match(/^\/api\/dens\/([^/]+)\/channels\/([^/]+)\/messages$/);
    if (thread && method === 'GET') {
        const q = Object.fromEntries(new URL(path, 'http://localhost').searchParams);
        try {
            return [200, await dens[thread[1]].get({ ...q, limit: Number(q.limit) })];
        } catch (e) {
            return [e.status || 500, { error: e.message }];
        }
    }
    if (thread && method === 'POST') {
        if (posts.hold) await posts.hold;
        if (posts.refuse) return [502, { error: posts.refuse }];
        const den = dens[thread[1]];
        const id = String(BigInt(den.rows.at(-1)?.id || '1000') + 1n);
        const row = { id, channel_id: thread[2], author_id: den.me, created_at: Date.now(), revision: 1, text: body.text, reply_to: body.reply_to || undefined };
        den.add(row);
        return [200, row];
    }
    // The den store, which a draft starts: a list that takes no draft.
    if (method === 'GET' && bare === '/api/dens') return [200, { dens: [] }];
    return [200, {}];
}

// gets are the pages asked of a den's thread, by their queries.
export const gets = (den) => asked.filter((a) => a.key.startsWith('GET ') && a.path.includes(`/dens/${den}/`) && a.key.endsWith('/messages')).map((a) => a.path.split('?')[1]);

browser.open('/den/a/10');
const { MessagePane, openAt } = await import('../src/chat/messages.jsx');
const { forgetAll } = await import('../src/chat/drafts.js');
const { forgetPlaces } = await import('../src/chat/messagelist.js');
export { openAt, forgetPlaces };

export const root = document.createElement('div');

// fresh starts a test as a page's first: no pane, no draft, no place
// kept, nothing asked, and the list without a layout.
export async function fresh() {
    render(null, root);
    await settle(10);
    forgetAll();
    forgetPlaces();
    asked.length = 0;
    Object.assign(posts, { hold: null, refuse: '' });
    Object.assign(view, { on: false, height: 200, row: 100, bar: 28 });
}

const me = { id: '1', username: 'me', display_name: 'Me' };
const bo = { id: '2', username: 'bo', display_name: 'Bo' };
const members = () => new Map([me, bo].map((m) => [m.id, m]));

// row is a den's message: Bo's, unless more says whose.
export const row = (id, at, more = {}) => ({ id: String(id), channel_id: '10', author_id: bo.id, created_at: at, revision: 1, text: `message ${id}`, ...more });

// serve gives a den its thread's messages.
export function serveDen(den, rows) {
    dens[den] = Object.assign(new FakeDen(den, [...rows]), { me: me.id });
    return dens[den];
}

// channel mounts den a's text channel 10, and conversation one of den a's
// DM 10, with den b's where b is given: props are a channel's, or change
// each thread's.
export function channel(props = {}) {
    render(h(MessagePane, {
        denID: 'a', denURL: 'https://a.example', channel: { id: '10', kind: 'text', name: 'general' }, me, members: members(), role: 'member', dm: null,
        typing: [], limits: {}, retention: 0, offline: false, onProfile() {}, onTyping() {}, ...props,
    }), root);
}

export function conversation(props = {}, b = null) {
    const thread = (den, more) => ({
        den, name: `Den ${den}`, host: `${den}.example`, url: `https://${den}.example`, state: 'connected', offline: false,
        channel: { id: '10', kind: 'dm', members: [me.id, bo.id] }, me, members: members(), role: 'member', dm: bo, gate: '', closed: '', limits: {},
        retention: 0, typing: [], verified: false, emoji: null, links: null, hasCollections: false, collections: [], channels: null,
        readPosition: '', lastMessage: '', lastAt: 0, ...more,
    });
    render(h(MessagePane, {
        kind: 'dm', threads: b ? [thread('a', props), thread('b', b)] : [thread('a', props)], at: 'a', onProfile() {}, onCompare() {}, onTyping() {}, onSide() {},
    }), root);
}

// close unmounts the pane, as leaving its channel does.
export async function close() {
    render(null, root);
    await settle(10);
}

export const scroller = () => root.find(has('data-scroller'));
export const box = () => root.find(has('data-message-box'));
export const shown = () => findAll(root, has('data-id')).map((n) => n.attributes['data-id']);
export const rowOf = (id) => root.find(has('data-id', String(id)));

// loaded waits for the pane's rows and its box, and a draw past them.
export async function loaded(count) {
    await until(() => !!box() && (count === undefined ? shown().length > 0 : shown().length === count), 'the list');
    await settle(20);
}

// scrollTo is the member scrolling the list to top px, and at the
// topmost row in view, with how far its top lies from the box's, in px.
// onScreen is how far a row's top lies from the pane's, the bar over
// unread standing between the two while it shows.
export async function scrollTo(top) {
    scroller().scrollTop = top;
    await settle(20);
}

export function at() {
    const s = scroller();
    const i = Math.floor(s.scrollTop / view.row);
    return { id: shown()[i], offset: i * view.row - s.scrollTop };
}

export function onScreen(id) {
    const s = scroller();
    return s.getBoundingClientRect().top + shown().indexOf(String(id)) * view.row - s.scrollTop;
}

// write puts text in the box, and send sends it.
export async function write(text) {
    const b = box();
    b.selectionStart = text.length;
    b.value = text;
    b.dispatch('input', { target: b });
    await settle();
}

export function send() {
    box().dispatch('keydown', { key: 'Enter', preventDefault() {} });
}

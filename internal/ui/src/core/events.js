// The local event stream, shared by every view: one WebSocket to the
// service, which pushes den statuses and den events. The page sends on it
// too: the channel it shows in each den, typing, whether it's
// on screen and may notify, and its background, which the
// Android app's shell paints its bars with. The service is on this computer, so a
// lost stream retries quickly; after a reconnect, views reload, since
// events may have been missed while it was down.
//
// While the stream is down, the page asks the service over plain HTTP
// whether it's back, and still knows this browser, before opening another
// socket. Firefox holds back a socket to an address whose last ones failed,
// longer after each failure, up to a minute, so sockets retried while the
// service restarts, or refused because the instance behind this address
// was replaced, would keep this page, and new ones, waiting long after.
// A socket that still hasn't opened after a few seconds counts as down, so
// the page says it's out of touch rather than looking fine while it hears
// nothing, and its views reload once it opens.

import { pageHeaders, reloadIfStale } from './api.js';

const MIN_DELAY = 250;
const MAX_DELAY = 3000;
const OPEN_WAIT = 3000;

const listeners = new Set();
const connectionListeners = new Set();
const unpairedListeners = new Set();
const statusListeners = new Set();
let socket = null;
let started = false;
let down = false;
let everConnected = false;
let delay = MIN_DELAY;
let retry = null;
// The service sends den statuses, the voice keys', the
// notifications' and Relay's, when the stream opens and
// when they change, so a view that starts listening later gets the latest
// from here.
let latestDens = null;
let latestKeys = null;
let latestNotifications = null;
let latestRelay = null;
// The channel shown in each den, and what the page says of itself, sent
// again after a reconnect, since the service forgets them when the stream
// closes.
const focus = new Map();
let pageState = null;
let bars = '';

function start() {
    if (started) return;
    started = true;
    connect();
    // A tab coming back into view, or the network returning, is worth a try
    // without waiting out the delay.
    document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && retryNow());
    window.addEventListener('online', retryNow);
}

function retryNow() {
    if (!retry) return;
    clearTimeout(retry);
    retry = null;
    reconnect();
}

// reconnect opens the socket again once the service answers, and tries
// again later if it doesn't. It stops for good once the service no longer
// knows this browser.
async function reconnect() {
    let res = null;
    try {
        res = await fetch('/api/status', { cache: 'no-store', headers: pageHeaders() });
    } catch {
        // Not back yet.
    }
    // A service another version, as an update restarted it into, serves
    // the page again.
    if (res && reloadIfStale(res)) return;
    if (res?.status === 401) unpairedListeners.forEach((fn) => fn());
    else if (res?.ok) {
        // What the service says of itself as it comes back, as one that
        // restarted locked does: the app hears it now, not when it next
        // asks.
        res.text().then((text) => {
            const status = JSON.parse(text);
            statusListeners.forEach((fn) => fn(status));
        }).catch(() => {});
        connect();
    } else schedule();
}

function schedule() {
    retry = setTimeout(() => {
        retry = null;
        reconnect();
    }, delay * (0.5 + Math.random() / 2));
    delay = Math.min(delay * 2, MAX_DELAY);
}

function connect() {
    const scheme = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const s = new WebSocket(`${scheme}//${window.location.host}/api/events`);
    socket = s;
    const slow = setTimeout(() => {
        if (socket === s && s.readyState === WebSocket.CONNECTING) goneDown();
    }, OPEN_WAIT);
    socket.addEventListener('open', () => {
        clearTimeout(slow);
        delay = MIN_DELAY;
        focus.forEach((channel, den) => send({ t: 'focus', d: { den, channel } }));
        if (pageState) send({ t: 'page', d: pageState });
        if (bars) send({ t: 'bars', d: { color: bars } });
        const missed = everConnected || down;
        if (down) {
            down = false;
            connectionListeners.forEach((fn) => fn(true));
        }
        if (missed) dispatch({ t: 'reconnected' });
        everConnected = true;
    });
    socket.addEventListener('message', (event) => {
        let message;
        try {
            message = JSON.parse(event.data);
        } catch {
            return;
        }
        if (message.t === 'dens') latestDens = message;
        if (message.t === 'keys') latestKeys = message;
        if (message.t === 'notifications') latestNotifications = message;
        if (message.t === 'relay') latestRelay = message;
        dispatch(message);
    });
    socket.addEventListener('close', () => {
        clearTimeout(slow);
        goneDown();
        schedule();
    });
}

function goneDown() {
    if (down) return;
    down = true;
    connectionListeners.forEach((fn) => fn(false));
}

function dispatch(message) {
    listeners.forEach((fn) => fn(message));
}

// send writes to the service if the stream is up; these messages are
// hints, so one lost while it's down doesn't matter.
function send(message) {
    if (socket && socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
}

// showChannel tells the service which channel of a den this page shows,
// '' for none, so typing there reaches this member.
export function showChannel(den, channel) {
    if ((focus.get(den) || '') === channel) return;
    if (channel) focus.set(den, channel);
    else focus.delete(den);
    send({ t: 'focus', d: { den, channel } });
}

// setPageState tells the service whether this page is on screen, and
// whether the browser lets it notify, so a notification shows
// once, in the right place.
export function setPageState(visible, allowed) {
    if (pageState?.visible === visible && pageState?.allowed === allowed) return;
    pageState = { visible, allowed };
    send({ t: 'page', d: pageState });
}

// setBars tells the service the page's background, as #rrggbb.
export function setBars(color) {
    if (bars === color) return;
    bars = color;
    send({ t: 'bars', d: { color } });
}

// sendTyping tells a den this member is typing in a channel.
export function sendTyping(den, channel) {
    send({ t: 'typing', d: { den, channel } });
}

// sendRelayKey sends a press of the call's button, or its letting go, for
// the call another of the member's devices holds.
export function sendRelayKey(action, down) {
    send({ t: 'relay.key', d: { action, down } });
}

// sendCall sends a message of this page's call, and reports whether the
// stream was up to take it. Unlike the hints above, a call needs to know:
// the service ends a page's call when its stream closes.
export function sendCall(t, d) {
    if (!socket || socket.readyState !== WebSocket.OPEN) return false;
    socket.send(JSON.stringify({ t, d }));
    return true;
}

// onEvent calls fn with every message from the service, starting with the
// latest den statuses and keys if they already came; it returns a function
// that stops.
export function onEvent(fn) {
    start();
    listeners.add(fn);
    for (const replay of [latestDens, latestKeys, latestNotifications, latestRelay]) {
        if (replay) queueMicrotask(() => listeners.has(fn) && fn(replay));
    }
    return () => listeners.delete(fn);
}

// onUnpaired calls fn once the service no longer knows this browser, as
// after its instance was replaced, and the stream has stopped.
export function onUnpaired(fn) {
    unpairedListeners.add(fn);
    return () => unpairedListeners.delete(fn);
}

// onStatus calls fn with the service's status each time the stream reads
// it, as it finds the service again after losing it; it returns a function
// that stops it.
export function onStatus(fn) {
    statusListeners.add(fn);
    return () => statusListeners.delete(fn);
}

// onConnection calls fn with whether the stream is up, now and on every
// change.
export function onConnection(fn) {
    start();
    connectionListeners.add(fn);
    fn(!down);
    return () => connectionListeners.delete(fn);
}

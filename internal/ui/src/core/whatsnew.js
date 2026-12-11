// What's new: every release's notes, as the service reads them from the
// changelog it carries, and whether this browser opens the card of what
// an update brought. The browser keeps the release whose card it last
// opened or passed over.

import { api } from './api.js';
import { newToDens } from '../chat/links.js';

// SEEN is the key that holds the release whose card this browser last
// opened or passed over, as the service names it: v0.0.0 while its first
// card waits to show, and nothing for a browser that was new to Dens and
// hasn't heard which release this is.
export const SEEN = 'DENS_SEEN_VERSION';

// knew is read as the page loads, before anything on it is kept: whether
// the browser holds something of Dens's. One that doesn't is new to Dens,
// and has no update to be told of.
let knew = false;
try {
    knew = !newToDens(localStorage);
} catch {
    // Storage can be unavailable; nothing would keep that the card opened.
}

let asked = null;

// loadWhatsNew is the service's answer, { current, releases }, asked once a
// page load; one that failed is asked again.
export function loadWhatsNew() {
    if (!asked) {
        asked = api.get('/api/whatsnew').catch((e) => {
            asked = null;
            throw e;
        });
    }
    return asked;
}

// NONE is what a browser that knew Dens keeps until its first card shows.
const NONE = 'v0.0.0';

// A release's version, as the service names one, and its three numbers.
const VERSION = /^v([0-9]+)\.([0-9]+)\.([0-9]+)$/;

// passed says the browser kept a release at or after current: the one it
// last saw, or a later one, as after going back a version.
function passed(seen, current) {
    const [a, b] = [VERSION.exec(seen || ''), VERSION.exec(current)];
    if (!a || !b) return false;
    for (let i = 1; i <= 3; i++) {
        if (Number(a[i]) !== Number(b[i])) return Number(a[i]) > Number(b[i]);
    }
    return true;
}

// takeNews says whether the card opens now: for a browser that knew Dens
// as the page loaded and last saw an older release's, or none. Where none
// opens it keeps the current release, unless the browser passed a later
// one; where one opens, sawNews keeps it as the card shows, so a card
// that waited and was never shown opens at a later load. It's called once
// Dens is open and the link previews' question answered, since a key kept
// before would have the browser read as not new to Dens. A browser new to
// Dens is marked so before the service is asked: by its next load it
// keeps the link previews' answer, and an ask that failed would leave it
// reading as one that knew Dens. With no current release, storage that
// throws or an answer that failed, it keeps no release and says no.
export async function takeNews(storage = localStorage) {
    try {
        if (!knew && storage.getItem(SEEN) === null) storage.setItem(SEEN, '');
    } catch {
        return false;
    }
    let news;
    try {
        news = await loadWhatsNew();
    } catch {
        return false;
    }
    const current = typeof news?.current === 'string' ? news.current : '';
    if (!current) return false;
    try {
        const seen = storage.getItem(SEEN);
        if (passed(seen, current)) return false;
        if (knew && seen !== '') {
            // Storage that reads but can't keep would show the card at
            // every load: what it holds is written back first, or for
            // nothing, a release older than any.
            storage.setItem(SEEN, seen === null ? NONE : seen);
            return true;
        }
        storage.setItem(SEEN, current);
        return false;
    } catch {
        return false;
    }
}

// sawNews keeps the current release, as its card shows.
export async function sawNews(storage = localStorage) {
    try {
        const news = await loadWhatsNew();
        if (typeof news?.current === 'string' && news.current) storage.setItem(SEEN, news.current);
    } catch {
        // The card says what failed; nothing is kept.
    }
}

// spans splits an item's text into its plain text, bold and code, each
// [kind, text], kind 'text', 'bold' or 'code': `code` runs to the next
// backtick and **bold** to the next pair of stars, and anything else is
// the text it is.
export function spans(text) {
    const out = [];
    let plain = '';
    const flush = () => {
        if (plain) out.push(['text', plain]);
        plain = '';
    };
    for (let i = 0; i < text.length;) {
        if (text[i] === '`') {
            const end = text.indexOf('`', i + 1);
            if (end > i + 1) {
                flush();
                out.push(['code', text.slice(i + 1, end)]);
                i = end + 1;
                continue;
            }
        } else if (text.startsWith('**', i)) {
            const end = text.indexOf('**', i + 2);
            if (end > i + 2) {
                flush();
                out.push(['bold', text.slice(i + 2, end)]);
                i = end + 2;
                continue;
            }
        }
        plain += text[i];
        i++;
    }
    flush();
    return out;
}

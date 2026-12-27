// The page's history: Back, a phone's or a browser's, closes what's
// on top, and otherwise goes up a level. Each entry the page makes holds its
// trail, the screens from the root to the one it shows: the root, which is
// the DMs place, at /; a den's list; one of its channels; the members
// beside it; and the dialogs and the viewer over them, its layers. A move
// goes from the trail shown to the one it asks for: back through the
// history to where the two part, then forward a step at a time, so the
// history holds the trail shown, and Back walks up it.
//
// The phone layout's panes, below 768 pixels, are each a level: a den's
// list, its channel, and the members beside it. A wider window shows them
// together, so a den is one level there, its channel's. A call's pane is a
// channel's level, which opens above the channel shown, so Back returns to
// it. What the DMs place holds of a den, a DM, the notes and its personal
// collections, sits above the root with no den's list between, so Back
// from one shows the DMs list.

import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { modal } from './focus.js';

// A screen is one of { k: 'home' }, { k: 'list', den }, { k: 'chan', den,
// ch }, { k: 'side', den, ch }, { k: 'layer', id }, or { k: 'raw', path },
// an entry the page didn't make, as a fragment's load makes one. A
// channel's ch is its ID, '' for the one the den picks, events,
// collections or a channel's collections; a call's pane is a chan with
// call set. The root's kind is home, since the entries a browser holds
// are rooted at that name.
export const HOME = { k: 'home' };

// Tailwind's md, where the page lays a den's panes side by side.
const WIDE = '(min-width: 48rem)';

// chatRoute reads /den/<den>[/<channel>] from a path, where the channel
// may be dms, events, collections, or channels/<id>/collections.
export function chatRoute(path) {
    const m = path.match(/^\/den\/([A-Za-z0-9_-]+)(?:\/([0-9]+|dms|events|collections|channels\/[0-9]+\/collections))?\/?$/);
    return m ? { denID: m[1], channelID: m[2] || '' } : null;
}

function channelCollectionsParent(ch) {
    const m = typeof ch === 'string' && ch.match(/^channels\/([0-9]+)\/collections$/);
    return m ? m[1] : '';
}

// pathOf is the address of a trail's screen: a layer keeps the one under
// it.
export function pathOf(trail) {
    for (let i = trail.length - 1; i >= 0; i--) {
        const s = trail[i];
        if (s.k === 'home') return '/';
        if (s.k === 'raw') return s.path;
        if (s.k === 'list') return `/den/${s.den}`;
        if (s.k === 'chan' || s.k === 'side') return `/den/${s.den}${s.ch ? `/${s.ch}` : ''}`;
    }
    return '/';
}

// paneOf is the den's pane a trail shows, under any layers: list, chan or
// side, or '' away from a den.
export function paneOf(trail) {
    for (let i = trail.length - 1; i >= 0; i--) {
        const k = trail[i].k;
        if (k === 'list' || k === 'chan' || k === 'side') return k;
        if (k === 'home') return '';
    }
    return '';
}

// denTrail is the trail to a den's pane, with the channel ch shown, or
// the call's pane where call says: on the phone layout the list, the
// channel above it and the members above that; in a wider window the den
// alone.
export function denTrail(den, ch, pane, narrow, call = false) {
    const shown = call ? { k: 'chan', den, ch, call: true } : { k: 'chan', den, ch };
    const parentCh = !call ? channelCollectionsParent(ch) : '';
    if (!narrow) return parentCh ? [HOME, { k: 'chan', den, ch: parentCh }, shown] : [HOME, shown];
    const trail = [HOME, { k: 'list', den }];
    if (pane === 'list') return trail;
    if (parentCh) trail.push({ k: 'chan', den, ch: parentCh });
    trail.push(shown);
    if (pane === 'side') trail.push({ k: 'side', den, ch });
    return trail;
}

// callTrail is the trail from cur to the pane of the call in den's voice
// channel ch: above the channel shown in that den, or in place of another
// call's pane, and from anywhere else as the den's channel; or null where
// it shows already.
export function callTrail(cur, den, ch, narrow) {
    let end = cur.length;
    while (end > 1 && (cur[end - 1].k === 'layer' || cur[end - 1].k === 'side')) end--;
    const top = cur[end - 1];
    if (top.k !== 'chan' || top.den !== den) return denTrail(den, ch, 'chan', narrow, true);
    if (top.ch === ch) return end === cur.length ? null : cur.slice(0, end);
    return [...cur.slice(0, top.call ? end - 1 : end), { k: 'chan', den, ch, call: true }];
}

// dmTrail is the trail to what the DMs place holds of a den, ch: a DM's
// pane, the notes' or the personal collections'. The DMs list is the root,
// so on the phone layout ch sits above it with no den's list between.
export function dmTrail(den, ch, pane, narrow) {
    if (narrow && pane === 'list') return [HOME];
    const trail = [HOME, { k: 'chan', den, ch }];
    if (narrow && pane === 'side') trail.push({ k: 'side', den, ch });
    return trail;
}

// The address a den's Direct messages tab had, which the DMs place took,
// and the address of its personal collections, which show there.
const TAB = 'dms';
const PERSONAL = 'collections';

// rooted is the trail t as the DMs place has it: without a den's Direct
// messages tab, which goes to the root, and without the den's list beneath
// its personal collections. An entry from before the DMs place may hold
// either, and so may a move that takes them for the den's. It's t itself
// where t holds neither.
export function rooted(t) {
    const out = t.filter((s, i) => {
        if ((s.k === 'chan' || s.k === 'side') && s.ch === TAB) return false;
        const over = t[i + 1];
        return !(s.k === 'list' && over?.k === 'chan' && over.den === s.den && (over.ch === TAB || over.ch === PERSONAL));
    });
    return out.length === t.length ? t : out;
}

// trailFor is the trail to the screen an address names, as a page opened
// there shows it: the root, and a channel with the root and its den's list
// beneath. An ID doesn't say whether it's a DM's, so a DM's address opens
// as a den's channel until its den's state says, and placed corrects it.
export function trailFor(path, narrow) {
    const at = chatRoute(path);
    return at ? rooted(denTrail(at.denID, at.channelID, at.channelID ? 'chan' : 'list', narrow)) : [HOME];
}

// placed is the trail cur with the DM ch of den in the DMs place: without
// its den's list beneath it, what's above it kept; or null where it's
// there already, as in a wider window, or isn't shown.
export function placed(cur, den, ch) {
    const at = cur.findIndex((s, i) => s.k === 'list' && s.den === den && cur[i + 1]?.k === 'chan' && cur[i + 1].den === den && cur[i + 1].ch === ch);
    return at < 0 ? null : [...cur.slice(0, at), ...cur.slice(at + 1)];
}

function same(a, b) {
    if (a.k !== b.k) return false;
    if (a.k === 'home') return true;
    if (a.k === 'list') return a.den === b.den;
    if (a.k === 'chan' || a.k === 'side') return a.den === b.den && a.ch === b.ch;
    if (a.k === 'layer') return a.id === b.id;
    return false;
}

// plan is how the history goes from the trail cur to target: back over the
// entries past where the two part, to keep of them; then, unless target
// ends there, replace the entry at keep with target's, and push the rest.
export function plan(cur, target) {
    let keep = 0;
    while (keep < cur.length && keep < target.length && same(cur[keep], target[keep])) keep++;
    if (keep === cur.length) return { back: 0, keep, replace: false };
    if (keep === target.length) return { back: cur.length - keep, keep, replace: false };
    return { back: cur.length - 1 - keep, keep, replace: true };
}

const KINDS = new Set(['home', 'list', 'chan', 'side', 'layer', 'raw']);
const isString = (v) => typeof v === 'string';

// readTrail is the trail an entry's state holds, or null for one the page
// didn't make.
export function readTrail(state) {
    const t = state?.trail;
    if (!Array.isArray(t) || t.length === 0 || t[0]?.k !== 'home') return null;
    for (const s of t) {
        if (!s || !KINDS.has(s.k)) return null;
        if ((s.k === 'list' || s.k === 'chan' || s.k === 'side') && !(isString(s.den) && (s.k === 'list' || isString(s.ch)))) return null;
        if (s.k === 'layer' && !Number.isInteger(s.id)) return null;
        if (s.k === 'raw' && !isString(s.path)) return null;
    }
    return t;
}

// A fragment the page reads, which a link from dens open or the Android
// app's shell carries (see app.jsx).
const READ = /^#(?:.*&)?(?:token|message|event|open|share)=/;

// createNav keeps the history of the window win.
export function createNav(win) {
    const h = win.history;
    // cur is the current entry's trail, and shown the one the page shows,
    // which a move's steps through the history leave until it's done.
    let cur = [HOME];
    let shown = cur;
    const watchers = new Set();
    const moves = [];
    let moving = false;
    // landed hears the popstate a move's step back causes.
    let landed = null;
    // The layers open, each with what closes it when the history drops it.
    const layers = new Map();
    let layerIDs = 0;
    // asked are the layers the member asked to close, by Escape or by
    // Back, which only they press. A layer's closing reads it (closeLayer),
    // so the focus's owner knows who closed it, where a den, another member
    // or a timer might have. A move drops a layer's entry too, but may land
    // long after the press that began it, as once a den answers: the focus's
    // owner goes by what the member last did in the layer.
    const asked = new Set();
    // went is the trail the member's last move showed, a click's, a link's
    // or Back's, and null until they make one: the page's own moves, as a
    // correction, leave it, so what follows the member reads it.
    let went = null;

    const narrow = () => !win.matchMedia?.(WIDE).matches;

    function write(push, trail) {
        h[push ? 'pushState' : 'replaceState']({ trail }, '', pathOf(trail));
    }

    // ask has a layer close for the member, by its back, and says whether
    // it does: one that answers false stays, and wasn't closed by them.
    function ask(id, back) {
        asked.add(id);
        if (back() !== false) return true;
        asked.delete(id);
        return false;
    }

    // show has the page show cur, closing the layers it no longer holds,
    // for the member where Back dropped them. A layer that won't close, as
    // Manage with changes unsaved, goes back on.
    function show(backed = false) {
        const before = shown;
        shown = cur;
        for (const s of before) {
            if (s.k !== 'layer' || cur.some((t) => same(t, s))) continue;
            // One the page closed itself is gone already.
            const back = layers.get(s.id);
            if (!back) continue;
            layers.delete(s.id);
            if ((backed ? ask(s.id, back) : back() !== false) === false) {
                layers.set(s.id, back);
                move((c) => [...c, s]);
            }
        }
        watchers.forEach((fn) => fn(shown));
    }

    function traverse(delta) {
        return new Promise((resolve) => {
            // A step that never lands, as past the history's start, ends
            // the wait all the same.
            const timer = setTimeout(() => {
                landed = null;
                resolve();
            }, 3000);
            landed = () => {
                clearTimeout(timer);
                resolve();
            };
            h.go(delta);
        });
    }

    async function drain() {
        if (moving) return;
        moving = true;
        try {
            while (moves.length) {
                const { fn, mine } = moves.shift();
                const made = fn(cur);
                if (!made) continue;
                const target = rooted(made);
                let p = plan(cur, target);
                if (p.back) {
                    await traverse(-p.back);
                    p = plan(cur, target);
                    // An entry the trail misnamed: this one becomes target.
                    if (p.back) p = { back: 0, keep: target.length - 1, replace: true };
                }
                if (p.replace) write(false, target.slice(0, p.keep + 1));
                for (let i = p.keep + (p.replace ? 2 : 1); i <= target.length; i++) write(true, target.slice(0, i));
                cur = target;
                if (mine) went = cur;
                show();
            }
        } finally {
            moving = false;
        }
    }

    // move goes to the trail fn makes of the trail then current, in turn
    // after the moves before it; fn returns null to stay. mine says the
    // member made it.
    function move(fn, mine = false) {
        moves.push({ fn, mine });
        drain();
    }

    // go is a move the member made.
    const go = (fn) => move(fn, true);

    // stale drops the layers on top whose dialogs are gone, as a reload or
    // Forward finds them.
    const stale = (c) => {
        let end = c.length;
        while (end > 1 && c[end - 1].k === 'layer' && !layers.has(c[end - 1].id)) end--;
        return end === c.length ? null : c.slice(0, end);
    };

    // unrooted is an entry's trail from before the DMs place, which goes
    // to where the DMs place has it.
    const unrooted = (c) => {
        const to = rooted(c);
        return to === c ? null : to;
    };

    win.addEventListener('popstate', (e) => {
        const t = readTrail(e.state);
        if (landed) {
            cur = t || cur;
            const done = landed;
            landed = null;
            done();
            return;
        }
        if (t) {
            cur = t;
        } else if (READ.test(win.location.hash)) {
            // A fragment's load sits on the entry before it, and the
            // hashchange after says where it goes.
            cur = [...cur, { k: 'raw', path: win.location.pathname }];
        } else {
            // An entry from before the page kept trails.
            cur = trailFor(win.location.pathname, narrow());
            write(false, cur);
        }
        // Back and Forward are the member's, and go where the page ends:
        // an entry it corrects, as a den's Direct messages tab, shows on
        // the way there.
        went = rooted(cur);
        show(true);
        move(stale);
        move(unrooted);
    });

    return {
        narrow,
        get trail() {
            return shown;
        },
        get went() {
            return went;
        },
        // start takes the trail of the entry the page opened at, from a
        // reload, or else makes the root and what's beneath its screen.
        start() {
            const t = readTrail(h.state);
            if (t && pathOf(t) === win.location.pathname) {
                cur = t;
                // A fragment the page read stays in a kept entry's address
                // until the entry is written again.
                if (win.location.hash) write(false, cur);
            } else {
                cur = trailFor(win.location.pathname, narrow());
                write(false, cur.slice(0, 1));
                for (let i = 2; i <= cur.length; i++) write(true, cur.slice(0, i));
            }
            shown = cur;
            move(stale);
            move(unrooted);
        },
        watch(fn) {
            watchers.add(fn);
            return () => watchers.delete(fn);
        },
        // open goes to the screen an address names, as a link to it does.
        open: (path) => go(() => trailFor(path, narrow())),
        // send goes there for the page's own reasons, as when the den
        // shown leaves the list, and keeps the dialogs open over it.
        send: (path) => move((c) => [...trailFor(path, narrow()), ...c.filter((s) => s.k === 'layer')]),
        // den goes to a den's pane, list, chan or side, showing ch, or the
        // call's pane where call says. The personal collections' list is
        // the DMs place's, whoever asks.
        den: (den, ch, pane, call) => go(() => (ch === PERSONAL ? dmTrail(den, ch, pane, narrow()) : denTrail(den, ch, pane, narrow(), call))),
        // dm goes to a pane of what the DMs place holds of a den: a DM,
        // the notes or the personal collections.
        dm: (den, ch, pane) => go(() => dmTrail(den, ch, pane, narrow())),
        // place puts the DM shown in the DMs place, once its den's state
        // says it is one.
        place: (den, ch) => move((c) => placed(c, den, ch)),
        // call opens the pane of the call in den's voice channel ch.
        call: (den, ch) => go((c) => callTrail(c, den, ch, narrow())),
        // home goes to the root, the DMs place.
        home: () => go(() => [HOME]),
        // read takes back the entry a fragment's load made on the page
        // that shows, once the page has read it and nothing it read says
        // where to go: Back then goes where it did before.
        read: () => move((c) => (c[c.length - 1].k === 'raw' ? c.slice(0, -1) : null)),
        // openLayer puts a dialog over what's shown, and returns its ID;
        // back closes it once the history drops it, and returns false to
        // stay open.
        openLayer(back) {
            const id = ++layerIDs;
            layers.set(id, back);
            move((c) => [...c, { k: 'layer', id }]);
            return id;
        },
        // closeLayer takes back the entry of a dialog the page closed,
        // leaving a dialog over it open, as a sign-in's request opening
        // as Add a device closes for it. It says, once, whether the member
        // asked the dialog to close, by Escape or Back.
        closeLayer(id) {
            layers.delete(id);
            move((c) => {
                const at = c.findIndex((s) => s.k === 'layer' && s.id === id);
                return at < 0 ? null : [...c.slice(0, at), ...c.slice(at + 1)];
            });
            return asked.delete(id);
        },
        // escape has the layer on top close as its ✕ does, and says whether
        // one was open: it may stay, as Back leaves it.
        escape() {
            const top = Math.max(0, ...layers.keys());
            if (!top) return false;
            ask(top, layers.get(top));
            return true;
        },
    };
}

let page = null;

// nav is the page's history, started once.
export function nav() {
    if (!page) {
        page = createNav(window);
        page.start();
    }
    return page;
}

// useTrail is the trail the page shows, kept current.
export function useTrail() {
    const [trail, setTrail] = useState(() => nav().trail);
    useEffect(() => {
        setTrail(nav().trail);
        return nav().watch(setTrail);
    }, []);
    return trail;
}

// useLayer gives a dialog an entry in the history while it's open, so
// Back closes it with onBack, as does Escape while it's the one on top
// (focus.js), and its closing by the page takes the entry back. onBack
// returns false to stay open. It returns a ref: the layer whose outermost
// element takes it has the focus while it's open, the page behind it
// inert, and gives the focus back to what had it as the member closes it
// (focus.js's modal), which is told where Escape or Back did.
export function useLayer(onBack) {
    const back = useRef(onBack);
    back.current = onBack;
    const el = useRef(null);
    // What had the focus is read as the layer is first drawn: an effect of
    // what it holds may move the focus before its own runs.
    const opener = useRef(undefined);
    if (opener.current === undefined) opener.current = globalThis.document?.activeElement ?? null;
    // In the draw that shows it, and out in the one that takes it away: a
    // layer entered after the paint would leave a press of Escape meanwhile
    // to whatever was on top before.
    useLayoutEffect(() => {
        const id = nav().openLayer(() => back.current());
        const close = el.current ? modal(el.current, opener.current) : null;
        return () => {
            const asked = nav().closeLayer(id);
            close?.(asked);
        };
    }, []);
    return el;
}

// The layout holds while something of the page's plays full screen, from
// the moment it asks: the window takes the screen's size, as a
// phone turned sideways does, and the layout changing under what plays
// would take it away, the share docked on the phone layout among them.
// The window may take its new size before the browser says what's full
// screen, so the page says as it asks, through holdLayout, and the hold
// ends as nothing is full screen.
let layoutHeld = false;
const layoutWatchers = new Set();

export function holdLayout(on) {
    layoutHeld = on;
    if (!on) layoutWatchers.forEach((fn) => fn());
}

globalThis.document?.addEventListener?.('fullscreenchange', () => {
    if (layoutHeld && !document.fullscreenElement) holdLayout(false);
});

// useNarrow says whether the window has the phone layout, kept current,
// but while the layout holds.
export function useNarrow() {
    const [narrow, setNarrow] = useState(() => typeof window !== 'undefined' && !window.matchMedia?.(WIDE).matches);
    useEffect(() => {
        const q = window.matchMedia?.(WIDE);
        if (!q) return undefined;
        const change = () => !layoutHeld && setNarrow(!q.matches);
        change();
        q.addEventListener('change', change);
        layoutWatchers.add(change);
        return () => {
            q.removeEventListener('change', change);
            layoutWatchers.delete(change);
        };
    }, []);
    return narrow;
}

// The loads of one conversation over several dens' threads: what
// MessagePane's loadNewest, loadOlder, loadNewer, jumpTo and handleEvent
// do for one channel, done for a merged run (see core/merged.js), with the
// threads changing under it. It holds the run and asks each den for its
// own pages, through get, so the page's tests drive it against dens of
// their own and count what it asks.

import { compareIds } from '../core/ids.js';
import { PAGE, WINDOW } from '../core/paging.js';
import {
    aimOf, beyond, changed, emptyRun, endOf, failed, fits, fromPages, joined, newerStep, olderStep, short, view, withCreated, withEvent,
    withNewer, withOlder, withPin, withThreads,
} from '../core/merged.js';

// WALK is how many pages back from an offline den's newest a jump looks
// for its time, in what this device kept.
const WALK = 10;

// REASK is how many times a den's first page that lands beside nothing
// shown, as the run moved while it was out, is asked for again around
// where the run is then, before it joins as it is.
const REASK = 2;

// MOST is the most messages the service gives a page.
const MOST = 100;

// PROBES is the most probes locate makes: halving 63 bits of IDs takes
// fewer, so a den that keeps a search going past it isn't answering.
const PROBES = 64;

// KEPT is the status of a page asked of an offline den past what this
// device kept, the one failure that leaves a den stuck that way at once.
const KEPT = 503;

// FAILS is how many pages running a reachable den may fail one way before
// the run goes on without it that way, so the other dens' rows aren't held
// behind it for good.
const FAILS = 3;

// REACH is how many pages back from its newest a den joining a run at the
// newest is asked, to reach the run's first row: the run holds no more
// than WINDOW rows, which an honest den covers in fewer.
const REACH = 5;

// noNewer is a page asked with no cursor: the newest, with nothing after
// it whatever it says, as neither the den nor the cache says otherwise.
const noNewer = (page) => ({ ...page, has_newer: false });

// locate finds the page of a den's thread around a time, by that den's
// clock: the den pages by its IDs alone, so the time is found by halving
// the IDs between the thread's start and its newest message, a page each
// probe. probe is how many messages a probe asks for; a probe that
// straddles the time ends the search, and is the page when it's a whole
// one. A den that's offline answers only from what this device kept, so
// there the search walks back from the newest. A den chooses what it
// answers, so the search ends at PROBES with the page around where it got
// to; a page that doesn't reach the time can't hide the message a jump
// went to, which the run's pin keeps shown.
export async function locate(get, thread, at, limit = PAGE, probe = limit) {
    const newest = noNewer(await get(thread, { limit }));
    const ms = newest.messages;
    if (!ms.length || ms[0].created_at <= at || !newest.has_older) return newest;
    const around = (rows) => get(thread, { around: (rows.find((m) => m.created_at > at) || rows[rows.length - 1]).id, limit });
    let lo = 0n;
    let hi = BigInt(ms[0].id);
    try {
        for (let i = 0, mid = (lo + hi) / 2n; mid > lo && i < PROBES; i++, mid = (lo + hi) / 2n) {
            const page = await get(thread, { around: mid.toString(), limit: probe });
            const rows = page.messages;
            if (!rows.length) return page;
            if (rows[rows.length - 1].created_at < at && page.has_newer) lo = BigInt(rows[rows.length - 1].id);
            else if (rows[0].created_at > at && page.has_older) hi = BigInt(rows[0].id);
            else return probe >= limit ? page : await around(rows);
        }
        return await get(thread, { around: hi.toString(), limit });
    } catch (e) {
        if (e.status !== 503) throw e;
    }
    // What this device kept of an offline den is asked a page at a time
    // back from the newest: around an ID it answers only with both halves
    // whole, which the start of what was kept can't give.
    let page = newest;
    for (let i = 0; i < WALK && page.has_older && page.messages[0].created_at > at; i++) {
        const older = await get(thread, { before: page.messages[0].id, limit });
        if (!older.messages.length) throw Object.assign(new Error('nothing kept around that time'), { status: 503 });
        page = { messages: [...older.messages, ...page.messages.slice(0, limit)], has_older: older.has_older, has_newer: page.has_newer || page.messages.length > limit };
    }
    if (page.has_older && page.messages[0].created_at > at) throw Object.assign(new Error('nothing kept around that time'), { status: 503 });
    return page;
}

// pageLimit is how many messages a den's first page asks for, so the
// dens' first pages together stay within WINDOW.
const pageLimit = (n) => Math.min(PAGE, Math.floor(WINDOW / Math.max(n, 1)));

const sameThreads = (a, b) => a.length === b.length && a.every((t, i) => t.den === b[i].den && t.channel === b[i].channel);

// settled turns a den's answer into { page }, or { error, status, cause }
// where it failed, so a page asked for in the background never rejects.
function settled(call) {
    const refused = (e) => ({ error: e?.message || 'unavailable', status: e?.status, cause: e });
    try {
        return Promise.resolve(call()).then((page) => ({ page }), refused);
    } catch (e) {
        return Promise.resolve(refused(e));
    }
}

// conversation holds the merged run of threads, each { den, channel } by
// ID, in the order rows of the same millisecond show in. get(thread,
// query) answers a page of one den's thread as the service does. Opening
// shows wait ms after the first den answered without the dens still out,
// and each of those joins the run as it lands, as does a den new to the
// threads, with onLate(run) called for each. onError(den, error) hears of
// a page that failed while paging, which leaves the run as it was.
export function conversation(initial, get, { wait = 1500, onLate, onError } = {}) {
    let threads = initial.slice();
    let dens = threads.map((t) => t.den);
    let limit = pageLimit(threads.length);
    let run = emptyRun(dens);
    // loads counts the loads that replace the run, so a page that lands
    // after the run it was for was replaced is dropped; stops ends the
    // wait of a load that a later one replaced.
    let loads = 0;
    const stops = new Set();
    // caught holds what watches the events that come while a page is out,
    // each of one den or of all, to apply again on what the page makes.
    const caught = new Set();
    const busy = { older: false, newer: false };
    // epochs names each den's time among the threads, so a page asked for
    // a den that left since, even one that came back, is dropped.
    let epoch = 0;
    const epochs = new Map(dens.map((d) => [d, ++epoch]));
    // pending holds, for each den whose first page is out after the run
    // showed, the events of its that came since it was asked.
    const pending = new Map();

    // fails counts, by den and way, the pages running that failed.
    const fails = new Map();

    const threadOf = (den) => threads.find((t) => t.den === den);
    const newestOf = (t) => Promise.resolve(get(t, { limit })).then(noNewer);

    function apply(den, e, opts) {
        if (e.t !== 'message.created') {
            run = withEvent(run, den, e);
            return { run };
        }
        const r = withCreated(run, den, e.d, opts);
        run = r.run;
        return r;
    }

    function watch(den = null) {
        const w = { den, events: [] };
        caught.add(w);
        return w;
    }

    // out runs a load with the events that come while it's out kept, and
    // applies them again on what it made.
    async function out(load) {
        const w = watch();
        try {
            const made = await load();
            if (made) w.events.forEach(({ den, e }) => apply(den, e));
            return made ? run : null;
        } finally {
            caught.delete(w);
        }
    }

    // drop ends a den's first page out, and tells what waited on it.
    function drop(den) {
        const entry = pending.get(den);
        if (!entry) return;
        caught.delete(entry.watch);
        pending.delete(den);
        entry.done?.(null);
    }

    // ask fetches a den's first page for the run as it is: the page around
    // the pinned row's time while a pin is held; else its newest where the
    // run holds the newest, paged back from there until it reaches the
    // run's first row, so it joins in one page and hides nothing shown;
    // and otherwise the page around the last row shown.
    function ask(den) {
        const t = threadOf(den);
        const at = aimOf(run);
        return settled(async () => {
            if (at !== null) return locate(get, t, at, limit);
            let page = await newestOf(t);
            for (let i = 0; i < REACH && short(run, den, page); i++) {
                const older = await get(t, { before: page.messages[0].id, limit });
                if (!older.messages.length) break;
                page = { messages: [...older.messages, ...page.messages], has_older: older.has_older, has_newer: false };
            }
            return page;
        });
    }

    // follow joins a den's first page to the run as it is when it lands,
    // asked again where the run moved away from where it was asked for,
    // and tells onLate. A den that left, or a load that replaced the run,
    // drops it.
    async function follow(den, entry, asked) {
        let got = await asked;
        for (let i = 0; i < REASK && pending.get(den) === entry && got.page && !fits(run, den, got.page); i++) got = await ask(den);
        if (pending.get(den) !== entry) return;
        pending.delete(den);
        caught.delete(entry.watch);
        fails.delete(`${den}:older`);
        fails.delete(`${den}:newer`);
        run = joined(run, den, got, entry.watch.events.map((x) => x.e));
        onLate?.(run);
        entry.done?.(run);
    }

    function late(den, asked, w = null, done = null) {
        drop(den);
        const entry = { watch: w || watch(den), done };
        pending.set(den, entry);
        follow(den, entry, asked);
    }

    // gather waits for the dens a load asked, each { p }: until every one
    // answered or failed, or wait ms after the first did. A later load ends
    // the wait. What came is in each one's got.
    function gather(asks) {
        return new Promise((resolve) => {
            const list = [...asks.values()];
            let left = list.length;
            let timer = null;
            const done = () => {
                clearTimeout(timer);
                stops.delete(done);
                resolve();
            };
            const first = () => {
                if (timer === null && Number.isFinite(wait)) timer = setTimeout(done, wait);
            };
            stops.add(done);
            if (!left) return done();
            for (const a of list) {
                a.p.then((got) => {
                    a.got = got;
                    if (--left === 0) done();
                    else first();
                });
            }
        });
    }

    // replacing starts a load that replaces the run, ending the wait of
    // the one it replaces.
    function replacing() {
        const gen = ++loads;
        for (const stop of [...stops]) stop();
        return gen;
    }

    // replace makes the run what a load gathered, for the threads as they
    // are now. asks holds, by den, each den's epoch when the load asked
    // it, what watches its events, and what it answered, if it has. A den
    // still out joins as it lands. A page out for the run replaced is
    // dropped, so a den the load didn't ask, as one that joined while it
    // was out, is asked again.
    function replace(asks) {
        fails.clear();
        const mine = (den) => asks.has(den) && asks.get(den).epoch === epochs.get(den);
        run = fromPages(dens, dens.map((den) => (mine(den) ? asks.get(den).got : undefined)));
        for (const [den, a] of asks) {
            if (mine(den) && !a.got) {
                late(den, a.p, a.watch);
                continue;
            }
            caught.delete(a.watch);
            if (mine(den)) drop(den);
        }
        for (const den of dens) if (!mine(den)) late(den, ask(den));
    }

    function release(asks) {
        for (const a of asks.values()) caught.delete(a.watch);
    }

    // step loads one way until n more rows show, or nothing is left, so the
    // list doesn't move in short steps beside a sparse den. An offline den
    // past what this device kept is marked and the others go on; any other
    // failure ends the load as it stands, for the next to ask again, and
    // onError hears of it, until FAILS running mark the den 'failed' that
    // way. A lone den past what was kept ends the load as it stands too,
    // keeping its way back to the newest, as one channel's pane does. A
    // page of a den that left while it was out is dropped.
    async function step(side, next, add, n, far) {
        if (busy[side]) return null;
        busy[side] = true;
        const gen = loads;
        const mark = endOf(run, side);
        const more = () => n - beyond(run, side, mark);
        try {
            let fetches = 0;
            for (let i = 0; i < n + 4 * dens.length + 4 && more() > 0; i++) {
                const want = next(run);
                if (!want) break;
                if (want.reveal) {
                    run = add(run, null, more(), far);
                    continue;
                }
                if (fetches++ >= 2 * dens.length + 2) break;
                const thread = threadOf(want.den);
                const ep = epochs.get(want.den);
                const size = Math.min(MOST, Math.max(1, n));
                const query = side === 'older' ? { before: want.before, limit: size } : { after: want.after, limit: size };
                let lost = null;
                const made = await out(async () => {
                    const got = await settled(() => get(thread, query));
                    if (gen !== loads) return false;
                    if (epochs.get(want.den) !== ep) return true;
                    if (!got.page && (got.status !== KEPT || dens.length === 1)) {
                        lost = got;
                        return false;
                    }
                    fails.delete(`${want.den}:${side}`);
                    run = got.page ? add(run, { den: want.den, page: got.page }, more(), far) : failed(run, want.den, side, got.error);
                    return true;
                });
                if (lost) {
                    // The count is kept beside the run, which stays the same
                    // object, so a failure alone doesn't draw the list and
                    // set off the next load at once.
                    const key = `${want.den}:${side}`;
                    const n = lost.status === KEPT ? 0 : (fails.get(key) || 0) + 1;
                    fails.set(key, n);
                    if (n >= FAILS) {
                        fails.delete(key);
                        run = failed(run, want.den, side, 'failed');
                    }
                    onError?.(want.den, lost.cause || new Error(lost.error));
                    break;
                }
                if (!made) return null;
            }
            return run;
        } finally {
            busy[side] = false;
        }
    }

    return {
        get limit() {
            return limit;
        },
        run: () => run,
        view: () => view(run),

        // loadNewest replaces the run with each den's newest page. A den
        // that gives none, as one offline with nothing kept, is left out,
        // marked; one still out after the wait joins as it lands.
        loadNewest() {
            const gen = replacing();
            const asks = new Map(threads.map((t) => [t.den, { epoch: epochs.get(t.den), watch: watch(t.den), p: settled(() => newestOf(t)) }]));
            let used = false;
            return out(async () => {
                try {
                    await gather(asks);
                    if (gen !== loads) return false;
                    replace(asks);
                    used = true;
                    return true;
                } finally {
                    if (!used) release(asks);
                }
            });
        },

        loadOlder: ({ n = limit, below = null } = {}) => step('older', olderStep, withOlder, n, below),
        loadNewer: ({ n = limit, above = null } = {}) => step('newer', newerStep, withNewer, n, above),

        // jumpTo replaces the run with the page around a message of one
        // den, and each other den's page around that message's time, as
        // opening does: wait ms after the message's own page came, a den
        // still out joins as it lands. The run is pinned to the message,
        // which shows for as long as the run holds it, whatever any den
        // answers. It throws where the message's own den gives no page.
        // accept, where given, sees that page first, and where it refuses
        // it the jump resolves false and leaves the run, and any load under
        // way, as they were: until then nothing is replaced, and a load
        // that started meanwhile wins.
        async jumpTo(den, id, accept) {
            const target = threadOf(den);
            if (!target) throw new Error("That message isn't part of this conversation.");
            let gen = accept ? loads : replacing();
            const watches = new Map(threads.map((t) => [t.den, watch(t.den)]));
            const asks = new Map();
            let used = false;
            let refused = false;
            try {
                const made = await out(async () => {
                    // A page out while its den was reloaded, as after a
                    // reset, is from before it: it's asked again.
                    let ep = epochs.get(den);
                    let page = await get(target, { around: id, limit });
                    for (let i = 0; i < 2 && threadOf(den) && epochs.get(den) !== ep; i++) {
                        ep = epochs.get(den);
                        page = await get(threadOf(den), { around: id, limit });
                    }
                    if (gen !== loads || !threadOf(den)) return false;
                    if (accept) {
                        if (!accept(page)) {
                            refused = true;
                            return false;
                        }
                        gen = replacing();
                    }
                    const ms = page.messages;
                    const hit = ms.find((m) => compareIds(m.id, id) >= 0) || ms[ms.length - 1];
                    for (const t of threads) {
                        const w = watches.get(t.den) || watch(t.den);
                        watches.delete(t.den);
                        // With nothing of the message's own thread to go
                        // by, the others show their newest.
                        const p = t.den === den ? Promise.resolve({ page })
                            : settled(() => (hit ? locate(get, t, hit.created_at, limit) : newestOf(t)));
                        asks.set(t.den, { epoch: t.den === den ? ep : epochs.get(t.den), watch: w, p, got: t.den === den ? { page } : undefined });
                    }
                    await gather(asks);
                    if (gen !== loads) return false;
                    replace(asks);
                    if (hit) run = withPin(run, den, hit.id);
                    used = true;
                    return true;
                });
                return refused ? false : made;
            } finally {
                // What watched a den that left while the message's page
                // was out, and all of it where nothing was made.
                for (const w of watches.values()) caught.delete(w);
                if (!used) release(asks);
            }
        },

        // event applies a den's event to the run, and returns where a new
        // message went (see withCreated).
        event(den, e, opts) {
            for (const w of caught) if (!w.den || w.den === den) w.events.push({ den, e });
            return apply(den, e, opts);
        },

        // unpin drops the pin, as once the member has read on from the row
        // a jump went to: the run's rules are then as with no jump.
        unpin() {
            run = { ...run, pin: null };
            return run;
        },

        // pin pins the run to a row it holds, in place of any pin, as a jump
        // to a row already shown does without a fetch. null where the run
        // doesn't hold the row, which leaves it as it was.
        pin(den, id) {
            const next = withPin(run, den, id);
            if (!next.pin) return null;
            run = next;
            return run;
        },

        // change applies one of paging.js's changes to a den's part alone,
        // for what the pane applies itself: the answer to the member's own
        // edit or reaction, and messages whose time to disappear came.
        change(den, fn) {
            run = changed(run, den, fn);
            return run;
        },

        // reload asks one den's part again, as after its reset or a key it
        // didn't have: its page around where the run is takes the place of
        // the den's rows as it lands, and until then they stay, so what's
        // open on one stays open. A reload while one is out asks again, and
        // drops the older answer. The other dens' parts and a load under
        // way stay as they are. It resolves with the run once the page
        // joined, or null where another reload, a den leaving or a load
        // replacing the run dropped it.
        reload(den) {
            if (!threadOf(den)) return Promise.resolve(null);
            drop(den);
            epochs.set(den, ++epoch);
            return new Promise((resolve) => late(den, ask(den), null, resolve));
        },

        // setThreads takes the conversation's threads as they are now. A
        // den that left goes at once with its rows and any page of its
        // still out; a den that joined, or whose thread is another
        // channel now, is asked for its first page, which joins as it
        // lands. It returns the dens added and removed.
        setThreads(next) {
            if (sameThreads(threads, next)) return { run, added: [], removed: [] };
            const was = new Map(threads.map((t) => [t.den, t.channel]));
            const now = new Map(next.map((t) => [t.den, t.channel]));
            const removed = threads.filter((t) => now.get(t.den) !== t.channel).map((t) => t.den);
            const added = next.filter((t) => was.get(t.den) !== t.channel).map((t) => t.den);
            threads = next.slice();
            dens = threads.map((t) => t.den);
            limit = pageLimit(threads.length);
            for (const den of removed) {
                drop(den);
                epochs.delete(den);
            }
            run = withThreads(run, dens, removed);
            for (const den of added) {
                epochs.set(den, ++epoch);
                late(den, ask(den));
            }
            return { run, added, removed };
        },
    };
}

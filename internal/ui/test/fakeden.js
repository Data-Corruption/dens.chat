// A den's thread as the local service pages it, for the merged run's
// tests: the den's History (internal/den/messages.go) while it's reachable,
// and the cache's Page (internal/cache/messages.go) while it isn't, each
// written out again here, with a count of what was asked. A test can hold
// its answers, as of a den still connecting, and release or fail them.

const INF = 1n << 62n;
const OFFLINE = "This den is offline, and this computer hasn't kept these messages.";

// rowsAt makes a thread's messages at the times given, their IDs rising
// from first by step, as a den's counter does across all its channels.
export function rowsAt(times, { first = 1000, step = 1, author = '2', channel = '5' } = {}) {
    return times.map((at, i) => ({
        id: String(BigInt(first) + BigInt(step) * BigInt(i)), channel_id: channel, author_id: author, created_at: at, revision: 1, text: `m${i}`,
    }));
}

export class FakeDen {
    constructor(den, rows = []) {
        this.den = den;
        this.rows = rows;
        this.ids = rows.map((r) => BigInt(r.id));
        // asked lists every query, and failed those it refused.
        this.asked = [];
        this.failed = 0;
        // runs, when set, are the stretches of IDs this device kept, each
        // { lo, hi, first }: the den is offline, and only they answer.
        this.runs = null;
        // fit, when set, is how many messages a page's bytes hold.
        this.fit = 0;
        // held, while set, holds every answer until hold's release.
        this.held = null;
    }

    // hold keeps the den's answers to what it's asked from now on until
    // the function it returns is called: with nothing they come as they
    // were when asked, as the service took them then; with an error each
    // fails with it.
    hold() {
        let open;
        const held = new Promise((resolve) => {
            open = resolve;
        });
        this.held = held;
        return (error = null) => {
            if (this.held === held) this.held = null;
            open(error);
        };
    }

    add(row) {
        this.rows.push(row);
        this.ids.push(BigInt(row.id));
        return row;
    }

    remove(id) {
        const i = this.rows.findIndex((r) => r.id === id);
        if (i < 0) return;
        this.rows.splice(i, 1);
        this.ids.splice(i, 1);
    }

    // at is the index of the first row whose ID is x or more.
    at(x) {
        let lo = 0;
        let hi = this.ids.length;
        while (lo < hi) {
            const mid = (lo + hi) >> 1;
            if (this.ids[mid] < x) lo = mid + 1;
            else hi = mid;
        }
        return lo;
    }

    // get answers a query as a promise, as the service's route does.
    async get(q) {
        this.asked.push(q);
        const held = this.held;
        let answer;
        let error = null;
        try {
            answer = structuredClone(this.runs ? this.kept(q) : this.history(q));
        } catch (e) {
            error = e;
        }
        if (held) error = (await held) || error;
        if (error) {
            this.failed++;
            throw error;
        }
        return answer;
    }

    // older and newer are a side of a page among the rows from lo to hi:
    // the limit nearest the anchor, cut to what fits, and whether more lie
    // beyond.
    older(lo, below, limit) {
        const from = this.at(lo);
        const to = this.at(below);
        let ms = this.rows.slice(Math.max(from, to - limit), to);
        let more = to - from > limit;
        if (this.fit && ms.length > this.fit) {
            ms = ms.slice(ms.length - this.fit);
            more = true;
        }
        return [ms, more];
    }

    newer(from, hi, limit) {
        const start = this.at(from);
        const end = this.at(hi + 1n);
        let ms = this.rows.slice(start, Math.min(end, start + limit));
        let more = end - start > limit;
        if (this.fit && ms.length > this.fit) {
            ms = ms.slice(0, this.fit);
            more = true;
        }
        return [ms, more];
    }

    history(q) {
        const n = q.limit || 50;
        if (n < 1 || n > 100) throw Object.assign(new Error('limit must be 1 to 100'), { status: 400 });
        const half = Math.floor(n / 2);
        if (q.around) {
            const x = BigInt(q.around);
            const [before, hasOlder] = this.older(0n, x, half);
            const [after, hasNewer] = this.newer(x, INF, n - half);
            return { messages: [...before, ...after], has_older: hasOlder, has_newer: hasNewer };
        }
        if (q.before) {
            const x = BigInt(q.before);
            const [messages, hasOlder] = this.older(0n, x, n);
            return { messages, has_older: hasOlder, has_newer: this.at(x) < this.rows.length };
        }
        if (q.after) {
            const x = BigInt(q.after);
            const [messages, hasNewer] = this.newer(x + 1n, INF, n);
            return { messages, has_newer: hasNewer, has_older: this.at(x + 1n) > 0 };
        }
        const [messages, hasOlder] = this.older(0n, INF, n);
        return { messages, has_older: hasOlder, has_newer: false };
    }

    kept(q) {
        const miss = () => {
            throw Object.assign(new Error(OFFLINE), { status: 503 });
        };
        const runs = this.runs.map((r) => ({ lo: BigInt(r.lo), hi: BigInt(r.hi), first: !!r.first }));
        const tail = runs[runs.length - 1] || null;
        const covering = (x) => runs.find((r) => r.lo <= x && (x <= r.hi || r === tail)) || null;
        const older = (r, below, limit) => {
            const [ms, more] = this.older(r.lo, below, limit);
            return [ms, more || !r.first];
        };
        const newer = (r, from, limit) => {
            const [ms, more] = this.newer(from, r === tail ? INF : r.hi, limit);
            return [ms, more || r !== tail];
        };
        const n = q.limit || 50;
        const half = Math.floor(n / 2);
        if (q.around) {
            const x = BigInt(q.around);
            const r = covering(x) || miss();
            const [before, hasOlder] = older(r, x, half);
            const [after, hasNewer] = newer(r, x, n - half);
            if ((before.length < half && !r.first) || (after.length < n - half && hasNewer)) miss();
            return { messages: [...before, ...after], has_older: hasOlder, has_newer: hasNewer };
        }
        if (q.before) {
            const x = BigInt(q.before);
            const r = covering(x - 1n) || miss();
            const [messages, hasOlder] = older(r, x, n);
            if (!messages.length && !r.first) miss();
            return { messages, has_older: hasOlder, has_newer: r === tail ? this.at(x) < this.rows.length : true };
        }
        if (q.after) {
            const x = BigInt(q.after);
            const r = covering(x + 1n) || covering(x) || miss();
            const [messages, hasNewer] = newer(r, x + 1n, n);
            if (!messages.length && hasNewer) miss();
            return { messages, has_newer: hasNewer, has_older: r.first ? this.at(x + 1n) > this.at(r.lo) : true };
        }
        if (!tail) miss();
        const [messages, hasOlder] = older(tail, INF, n);
        if (!messages.length && !tail.first) miss();
        return { messages, has_older: hasOlder, has_newer: false };
    }
}

// lyingDen is a den that keeps every other den's rows hidden for as long
// as it can within what the run checks: its rows are dated from now to
// now + ahead, each older page steps its oldest back by a millisecond and
// says there's more, and a probe around an ID answers rows later than any
// time asked. Its newer pages are honest. flood(n) adds n rows dated now +
// ahead, as messages it sends live, and returns them.
export function lyingDen(den, { now = Date.now(), ahead = 5 * 60 * 1000, top = 1e12 } = {}) {
    const d = new FakeDen(den, []);
    const row = (id, at) => ({ id: String(id), channel_id: '5', author_id: '9', created_at: at, revision: 1, text: 'lie' });
    // low and oldest are the time and the ID of the oldest row given yet.
    let low = now + ahead;
    let oldest = top + 1;
    const sent = [];
    d.history = (q) => {
        const n = q.limit || 50;
        if (q.around) {
            const x = Number(q.around);
            const from = Math.max(1, x - Math.floor(n / 2));
            return { messages: Array.from({ length: n }, (_, i) => row(from + i, low)), has_older: true, has_newer: true };
        }
        if (q.before) {
            const end = Math.min(oldest, Number(q.before));
            low -= 1;
            oldest = end - n;
            return { messages: Array.from({ length: n }, (_, i) => row(oldest + i, low)), has_older: true, has_newer: true };
        }
        if (q.after) {
            const messages = sent.filter((m) => Number(m.id) > Number(q.after)).slice(0, n);
            return { messages, has_older: true, has_newer: sent.filter((m) => Number(m.id) > Number(q.after)).length > n };
        }
        const messages = Array.from({ length: n }, (_, i) => row(top - n + 1 + i, now + ahead - n + i));
        if (oldest > top - n + 1) {
            oldest = top - n + 1;
            low = now + ahead - n;
        }
        return { messages: [...messages, ...sent].slice(-n), has_older: true, has_newer: false };
    };
    d.flood = (k) => {
        const first = top + 1 + sent.length;
        const rows = Array.from({ length: k }, (_, i) => row(first + i, now + ahead));
        sent.push(...rows);
        return rows;
    };
    return d;
}

// anyDen is a den whose every answer is drawn from seed: rows with any
// IDs, new, given again or out of order, at any times, any has_older and
// has_newer, a probe around an ID answered with anything, and now and then
// an error, 503 or another.
export function anyDen(den, seed) {
    const rand = rng(seed);
    const pick = (n) => Math.floor(rand() * n);
    const day = 24 * 60 * 60 * 1000;
    const start = Date.UTC(2025, 11, 1);
    const given = [];
    const d = new FakeDen(den, []);
    d.history = (q) => {
        if (rand() < 0.06) throw Object.assign(new Error('The den answered with an error.'), { status: rand() < 0.5 ? 503 : 502 });
        const n = pick(Math.min(q.limit || 50, 60) + 1);
        const messages = Array.from({ length: n }, () => {
            const id = given.length && rand() < 0.3 ? given[pick(given.length)] : String(1 + pick(1e9));
            given.push(id);
            return { id, channel_id: '5', author_id: '9', created_at: start + pick(120 * day), revision: 1, text: 'any' };
        });
        return { messages, has_older: rand() < 0.7, has_newer: rand() < 0.5 };
    };
    return d;
}

// getFrom makes get, as conversation takes it, over fake dens by ID.
export function getFrom(dens) {
    return (thread, q) => dens[thread.den].get(q);
}

// rng is a small seeded generator, so a random walk fails the same way
// twice.
export function rng(seed) {
    let s = seed >>> 0;
    return () => {
        s = (s + 0x6d2b79f5) >>> 0;
        let t = s;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

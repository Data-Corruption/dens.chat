// One conversation over several dens' threads: the merged run's order,
// its pages under the cap of WINDOW rows, its live tail, its pages from
// what this device kept, its jumps, its read positions, dens that answer
// late, and threads that join and leave it, against dens that page as the
// service does (fakeden.js).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compareIds } from '../src/core/ids.js';
import { PAGE, WINDOW, withDelete, withUpdate } from '../src/core/paging.js';
import { denLines, fromPages, newLine, placeLines, readCap, readTargets, uidOf, view, withCreated, withEvent, withNewer } from '../src/core/merged.js';
import { withReaction } from '../src/chat/reactions.js';
import { conversation, locate } from '../src/chat/conversation.js';
import { FakeDen, anyDen, getFrom, lyingDen, rng, rowsAt } from './fakeden.js';

const T0 = Date.UTC(2026, 0, 1);
const SEC = 1000;
const MIN = 60 * SEC;
const DAY = 24 * 60 * MIN;

// every makes n times from start, gap apart.
const every = (n, start, gap) => Array.from({ length: n }, (_, i) => start + i * gap);
const uids = (c) => c.view().messages.map((m) => m.uid);
const threadsOf = (dens) => dens.map((d) => ({ den: d.den, channel: '5' }));
// open starts a conversation over dens, with pool the dens get reaches,
// those that may join it later among them.
const open = (dens, opts, pool = dens) => conversation(threadsOf(dens), getFrom(Object.fromEntries(pool.map((d) => [d.den, d]))), opts);
const asks = (den, kind) => den.asked.filter((q) => (kind === 'newest' ? !q.before && !q.after && !q.around : q[kind])).length;
// tick lets what the dens answered land: they answer within a turn of the
// event loop, as does what the run does with it.
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

// whole is every den's thread merged as the run merges it: by each den's
// time, never earlier than the row before it in its den, then by den,
// then by ID.
function whole(dens) {
    return dens.flatMap((d, k) => {
        let at = -Infinity;
        return d.rows.map((m) => {
            at = Math.max(at, m.created_at);
            return { at, k, id: m.id, uid: uidOf(d.den, m.id) };
        });
    }).sort((a, b) => a.at - b.at || a.k - b.k || compareIds(a.id, b.id)).map((r) => r.uid);
}

// sound checks what a run must always be: a stretch of the whole merge
// with nothing missing inside it, of at most WINDOW rows, each den's part
// a stretch of its own thread, and the newest row shown when nothing is
// left after it. dens are those whose rows the run can show, in the run's
// order: a den still waiting for its page, or one that gave none, is left
// out. It returns how many rows the run holds.
function sound(c, dens, note = '') {
    const v = c.view();
    const all = whole(dens);
    const shown = v.messages.map((m) => m.uid);
    assert.ok(shown.length <= WINDOW, `${note}: ${shown.length} rows shown`);
    if (shown.length) {
        const at = all.indexOf(shown[0]);
        assert.ok(at >= 0, `${note}: ${shown[0]} isn't in any den`);
        assert.deepEqual(shown, all.slice(at, at + shown.length), `${note}: the run isn't a stretch of the merge`);
    }
    c.run().parts.forEach((p) => {
        if (!p.messages.length) return;
        const d = dens.find((x) => x.den === p.den);
        assert.ok(d, `${note}: ${p.den} holds rows the run can't show`);
        const ids = d.rows.map((r) => r.id);
        const at = ids.indexOf(p.messages[0].id);
        assert.deepEqual(p.messages.map((m) => m.id), ids.slice(at, at + p.messages.length), `${note}: ${p.den}'s part isn't a stretch of its thread`);
    });
    if (v.loaded && !v.hasNewer && !v.stuck.newer.length && all.length) assert.equal(shown[shown.length - 1], all[all.length - 1], `${note}: attached without the newest`);
    return v.held;
}

// toTop and toBottom scroll as far as a way goes, a load at a time, and
// return how many loads it took and the most rows held on the way.
async function scroll(c, dens, way, opts = {}) {
    let loads = 0;
    let held = 0;
    let shown = 0;
    const more = () => (way === 'older' ? c.view().hasOlder : c.view().hasNewer);
    while (more()) {
        const end = () => (way === 'older' ? uids(c)[0] : uids(c).at(-1));
        const was = end();
        await (way === 'older' ? c.loadOlder(opts) : c.loadNewer(opts));
        loads++;
        held = Math.max(held, sound(c, dens, `${way} load ${loads}`));
        shown = Math.max(shown, c.view().messages.length);
        assert.ok(end() !== was || !more(), `${way} load ${loads} moved nothing`);
        assert.ok(loads < 5000, 'the scroll never ends');
    }
    return { loads, held, shown };
}

test("two dens' rows merge by each den's clock, the same millisecond by den and then ID, and the same ID twice stays two rows", () => {
    // Both dens count their IDs from 1000: an ID names a row only with its den.
    const a = { messages: rowsAt([T0, T0 + 2 * SEC, T0 + 4 * SEC, T0 + 4 * SEC]), has_older: false, has_newer: false };
    const b = { messages: rowsAt([T0 + SEC, T0 + 2 * SEC, T0 + 9 * SEC]), has_older: false, has_newer: false };
    const run = fromPages(['a', 'b'], [{ page: a }, { page: b }]);
    const v = view(run);
    assert.deepEqual(v.messages.map((m) => m.uid), ['a/1000', 'b/1000', 'a/1001', 'b/1001', 'a/1002', 'a/1003', 'b/1002']);
    assert.equal(new Set(v.messages.map((m) => m.uid)).size, 7);
    assert.equal(new Set(v.messages.map((m) => m.id)).size, 4);
    assert.equal(denLines(v.messages), 5);
    // An event names a row by its den's ID, and touches no other den's row of that ID.
    const after = view(withEvent(run, 'b', { t: 'message.deleted', d: { id: '1001', channel_id: '5' } }));
    assert.deepEqual(after.messages.map((m) => m.uid), ['a/1000', 'b/1000', 'a/1001', 'a/1002', 'a/1003', 'b/1002']);
    const edited = view(withEvent(run, 'a', { t: 'message.updated', d: { ...a.messages[1], revision: 2, text: 'edited' } }));
    assert.deepEqual(edited.messages.filter((m) => m.id === '1001').map((m) => [m.uid, m.text]), [['a/1001', 'edited'], ['b/1001', 'm1']]);
    // A retention pass names the last ID it took in its own den.
    const expired = view(withEvent(run, 'a', { t: 'messages.expired', d: { through: '1001' } }));
    assert.deepEqual(expired.messages.map((m) => m.uid), ['b/1000', 'b/1001', 'a/1002', 'a/1003', 'b/1002']);
});

test('a den whose clock runs behind puts its rows before the other den\'s rows sent less than the skew earlier, and no others', (t) => {
    // One person writes through den a, the other answers through den b,
    // 300 turns each. The answers come 2, 5, 10, 30, 60 and 120 seconds
    // after what they answer, in turn; the next message a minute later.
    const gaps = [2, 5, 10, 30, 60, 120].map((s) => s * SEC);
    const wrong = {};
    for (const skew of [0, SEC, 5 * SEC, 30 * SEC, 5 * MIN]) {
        const sent = [];
        let now = T0;
        for (let i = 0; i < 300; i++) {
            sent.push({ den: 'a', at: now });
            now += gaps[i % gaps.length];
            sent.push({ den: 'b', at: now });
            now += MIN;
        }
        const a = new FakeDen('a', rowsAt(sent.filter((s) => s.den === 'a').map((s) => s.at)));
        const b = new FakeDen('b', rowsAt(sent.filter((s) => s.den === 'b').map((s) => s.at - skew)));
        const order = whole([a, b]);
        // An answer is out of order when it shows above what it answers.
        let n = 0;
        for (let i = 0; i < 300; i++) if (order.indexOf(`b/${1000 + i}`) < order.indexOf(`a/${1000 + i}`)) n++;
        wrong[skew / SEC] = n;
    }
    t.diagnostic(`answers shown above what they answer, of 300, by skew in seconds: ${JSON.stringify(wrong)}`);
    // Each count is the answers that came sooner than the skew: none, none
    // (the 2 s ones are not under 1 s), the 2 s ones, the 2, 5 and 10 s
    // ones, all of them.
    assert.deepEqual(wrong, { 0: 0, 1: 0, 5: 50, 30: 150, 300: 300 });
});

test("a den whose clock was set back keeps its own order, and where another den's row lands near the step depends on which rows are held", () => {
    // Den a's clock went from 10:00 back to 9:55; den b wrote at 9:57.
    const at = (h, m) => Date.UTC(2026, 0, 1, h, m);
    const a = rowsAt([at(9, 50), at(10, 0), at(9, 55), at(10, 6)]);
    const b = rowsAt([at(9, 57)]);
    const page = (messages, older) => ({ page: { messages, has_older: older, has_newer: false } });
    const all = view(fromPages(['a', 'b'], [page(a, false), page(b, false)]));
    assert.deepEqual(all.messages.map((m) => m.uid), ['a/1000', 'b/1000', 'a/1001', 'a/1002', 'a/1003']);
    // Holding den a from the row after the step, b's row moves below it.
    const later = fromPages(['a', 'b'], [page(a.slice(2), true), page(b, false)]);
    assert.deepEqual(view(later).messages.map((m) => m.uid), ['a/1002', 'b/1000', 'a/1003']);
});

test('older and newer pages work with a cursor a den, and a dense thread beside a sparse one costs the fetches it would alone', async (t) => {
    const table = [];
    for (const [na, nb] of [[5005, 0], [5000, 5], [5000, 500], [2500, 2500], [5, 5000]]) {
        // Both threads span the same 100 days, each at its own even pace.
        const a = new FakeDen('a', rowsAt(every(na, T0, (100 * DAY) / Math.max(na, 1)), { step: 3 }));
        const b = new FakeDen('b', rowsAt(every(nb, T0 + 7, (100 * DAY) / Math.max(nb, 1)), { step: 7 }));
        const dens = nb ? [a, b] : [a];
        const c = open(dens);
        await c.loadNewest();
        sound(c, dens, 'newest');
        const first = c.view().messages.length;
        const up = await scroll(c, dens, 'older');
        assert.equal(uids(c)[0], whole(dens)[0]);
        const fetchesUp = dens.map((d) => d.asked.length);
        const down = await scroll(c, dens, 'newer');
        assert.equal(uids(c).at(-1), whole(dens).at(-1));
        assert.equal(c.view().hasNewer, false);
        table.push({
            rows: `${na}:${nb}`, first, loadsUp: up.loads, fetchesUp: fetchesUp.join('+'), loadsDown: down.loads,
            fetchesDown: dens.map((d, i) => d.asked.length - fetchesUp[i]).join('+'), shown: Math.max(up.shown, down.shown), held: Math.max(up.held, down.held),
        });
        // Every fetch asked one den for a page before or after one of its own IDs.
        for (const d of dens) assert.equal(asks(d, 'newest') + asks(d, 'before') + asks(d, 'after'), d.asked.length);
    }
    for (const row of table) t.diagnostic(JSON.stringify(row));
    // Alone, 5005 rows take the newest page and 100 more to reach the top.
    // Beside a thread of 5, of 500 or of as many again, the two dens
    // together are asked for the pages their rows fill, and one more where
    // a den's last page isn't full. A load shows a page's worth of rows,
    // so the loads are about the rows over a page, however the dens share
    // them. The run shown never passes WINDOW, and what's held beyond it
    // is a page and a row a den.
    assert.deepEqual(table.map((r) => [r.rows, r.fetchesUp, r.loadsUp, r.fetchesDown, r.loadsDown, r.shown, r.held]), [
        ['5005:0', '101', 100, '97', 97, WINDOW, 202],
        ['5000:5', '100+1', 100, '96+1', 97, WINDOW, 207],
        ['5000:500', '100+10', 109, '97+10', 106, WINDOW, 297],
        ['2500:2500', '50+50', 99, '48+48', 96, WINDOW, 254],
        ['5:5000', '1+100', 100, '1+96', 97, WINDOW, 207],
    ]);
});

test("a den with no row left in the run is still paged from where it stood, both ways, though the rows that marked the place are gone", async () => {
    // Den b wrote 120 messages, then nothing for the ten days den a wrote
    // 1000, then 120 more.
    const a = new FakeDen('a', rowsAt(every(1000, T0 + 10 * DAY, 10 * MIN), { step: 3 }));
    const b = new FakeDen('b', rowsAt([...every(120, T0, MIN), ...every(120, T0 + 30 * DAY, MIN)], { step: 7 }));
    const dens = [a, b];
    const c = open(dens);
    await c.loadNewest();
    // Scroll up until the run is all den a's, in the middle of its thread.
    while (c.view().messages.some((m) => m.den === 'b') || c.view().messages.length < WINDOW) {
        await c.loadOlder();
        sound(c, dens, 'up');
    }
    const part = () => c.run().parts[1];
    assert.equal(c.view().messages.length, WINDOW);
    assert.ok(part().messages.length > 0 && part().hasOlder && part().hasNewer);
    // The den deletes every row of its own that the run still holds, hidden.
    for (const m of part().messages) {
        b.remove(m.id);
        c.event('b', { t: 'message.deleted', d: { id: m.id, channel_id: '5' } });
    }
    assert.equal(part().messages.length, 0);
    sound(c, dens, 'emptied');
    const asked = b.asked.length;
    await scroll(c, dens, 'newer');
    assert.equal(uids(c).at(-1), whole(dens).at(-1));
    assert.ok(b.asked.slice(asked).every((q) => q.after), 'den b was asked after its own IDs');
    await scroll(c, dens, 'older');
    assert.equal(uids(c)[0], whole(dens)[0]);
    assert.ok(b.asked.some((q) => q.before));
});

test('a random walk of loads, cuts, live messages, jumps and deletes over two, three and four dens keeps the run a whole stretch of the merge', async (t) => {
    let steps = 0;
    let most = 0;
    for (const k of [2, 3, 4]) {
        for (const seed of [1, 2, 3, 4]) {
            const rand = rng(seed * 100 + k);
            const pick = (n) => Math.floor(rand() * n);
            const dens = Array.from({ length: k }, (_, i) => {
                const n = [5, 40, 300, 1200][pick(4)];
                let at = T0 + pick(DAY);
                const times = Array.from({ length: n }, () => (at += Math.ceil(((60 * DAY) / n) * (0.2 + 1.8 * rand()))));
                return new FakeDen(`d${i}`, rowsAt(times, { first: 1000 + pick(50), step: 1 + pick(9) }));
            });
            let now = Math.max(...dens.map((d) => d.rows.at(-1).created_at)) + MIN;
            const c = open(dens);
            await c.loadNewest();
            sound(c, dens, 'newest');
            for (let i = 0; i < 250; i++) {
                const r = rand();
                const shown = uids(c);
                const far = (from) => (shown.length > 120 && rand() < 0.5 ? shown[from + pick(shown.length - 120)] : null);
                let what = '';
                if (r < 0.3) {
                    what = 'older';
                    await c.loadOlder({ n: 10 + pick(41), below: far(120) });
                } else if (r < 0.55) {
                    what = 'newer';
                    await c.loadNewer({ n: 10 + pick(41), above: far(0) });
                } else if (r < 0.75) {
                    what = 'live';
                    const j = pick(k);
                    now += pick(90 * SEC);
                    // Each den's clock runs 7 s further behind than the one before.
                    const row = dens[j].add({ id: String(BigInt(dens[j].rows.at(-1).id) + 1n + BigInt(pick(5))), channel_id: '5', author_id: '2', created_at: now - j * 7 * SEC, revision: 1, text: 'live' });
                    const v = c.view();
                    c.event(dens[j].den, { t: 'message.created', d: row }, { follow: !v.hasNewer && rand() < 0.6, full: v.messages.length >= WINDOW });
                } else if (r < 0.85) {
                    what = 'jump';
                    const d = dens[pick(k)];
                    const target = d.rows[pick(d.rows.length)];
                    await c.jumpTo(d.den, target.id);
                    assert.ok(uids(c).includes(uidOf(d.den, target.id)), 'the jump shows its message');
                } else if (r < 0.95) {
                    what = 'delete';
                    const parts = c.run().parts.filter((p) => p.messages.length);
                    if (parts.length) {
                        const p = parts[pick(parts.length)];
                        const m = p.messages[pick(p.messages.length)];
                        dens.find((d) => d.den === p.den).remove(m.id);
                        c.event(p.den, { t: 'message.deleted', d: { id: m.id, channel_id: '5' } });
                    }
                } else if (r < 0.97) {
                    // A retention pass takes a den's oldest tenth.
                    what = 'expired';
                    const d = dens[pick(k)];
                    const through = d.rows[Math.floor(d.rows.length / 10)].id;
                    while (d.rows.length > 1 && compareIds(d.rows[0].id, through) <= 0) d.remove(d.rows[0].id);
                    c.event(d.den, { t: 'messages.expired', d: { through } });
                } else {
                    what = 'newest';
                    await c.loadNewest();
                }
                most = Math.max(most, sound(c, dens, `${k} dens, seed ${seed}, step ${i} (${what})`));
                steps++;
            }
            // And from wherever it ended, both ends are still reached.
            await scroll(c, dens, 'older');
            assert.equal(uids(c)[0], whole(dens)[0]);
            await scroll(c, dens, 'newer');
            assert.equal(uids(c).at(-1), whole(dens).at(-1));
        }
    }
    t.diagnostic(`${steps} steps; the most rows held at once: ${most}`);
    assert.deepEqual([steps, most], [3000, 395]);
});

// tail makes two dens whose threads both reach now, a row a minute each,
// and a conversation open on them at the newest.
async function tail(n = 300, skew = 0) {
    const now = T0 + n * MIN;
    const a = new FakeDen('a', rowsAt(every(n, T0, MIN), { step: 3 }));
    const b = new FakeDen('b', rowsAt(every(n, T0 + 30 * SEC - skew, MIN), { step: 7 }));
    const dens = [a, b];
    const c = open(dens);
    await c.loadNewest();
    // send has a den take a message at a true time, stamped by its clock.
    const send = (den, at, opts) => {
        const d = den === 'a' ? a : b;
        const row = d.add({ id: String(BigInt(d.rows.at(-1).id) + 1n), channel_id: '5', author_id: '2', created_at: at - (den === 'b' ? skew : 0), revision: 1, text: 'live' });
        return c.event(den, { t: 'message.created', d: row }, opts);
    };
    return { a, b, dens, c, now, send };
}

test('a message from either den joins a run at the live tail, at the end while the dens\' clocks agree', async () => {
    const { dens, c, now, send } = await tail();
    assert.equal(c.view().hasNewer, false);
    assert.deepEqual(send('a', now + 10 * SEC, { follow: true }).below, 0);
    assert.deepEqual(send('b', now + 20 * SEC, { follow: true }).below, 0);
    assert.deepEqual(uids(c).slice(-2), ['a/1898', 'b/3094']);
    sound(c, dens, 'live');
    // Following the tail, the run gives up its oldest rows at WINDOW.
    for (let i = 0; i < 300; i++) send(i % 2 ? 'a' : 'b', now + MIN + i * SEC, { follow: true });
    assert.equal(c.view().messages.length, WINDOW);
    assert.equal(c.view().hasOlder, true);
    assert.equal(c.view().hasNewer, false);
    sound(c, dens, 'followed');
});

test("a message from the den whose clock runs behind lands above the tail, by the rows the other den took within the skew", async (t) => {
    const above = {};
    for (const skew of [0, SEC, 5 * SEC, 30 * SEC]) {
        const { dens, c, now, send } = await tail(300, skew);
        // Den a takes a message every 2.5 s for a minute, then den b one, a second after the last.
        for (let i = 0; i < 24; i++) send('a', now + i * 2500, { follow: true });
        const r = send('b', now + 23 * 2500 + SEC, { follow: true });
        assert.equal(r.placed, 'shown');
        above[skew / SEC] = r.below;
        sound(c, dens, `skew ${skew}`);
        // The list is at the bottom and holds each den's newest, so marking
        // read names den b's message, wherever it shows.
        assert.equal(readTargets(c.run(), { a: '', b: '' }, { a: '', b: '' }).b, c.run().parts[1].messages.at(-1).id);
    }
    t.diagnostic(`rows under a new message from the den behind, by skew in seconds: ${JSON.stringify(above)}`);
    assert.deepEqual(above, { 0: 0, 1: 0, 5: 2, 30: 12 });
});

test("a run the member reads further up stays as shown while messages come: each den keeps one hidden, then only knows it has more", async () => {
    const { a, b, dens, c, now, send } = await tail();
    // Read up until the run is full, still holding the newest.
    while (c.view().messages.length < WINDOW) await c.loadOlder({ n: Math.min(PAGE, WINDOW - c.view().messages.length) });
    assert.equal(c.view().hasNewer, false);
    const shown = uids(c);
    const held = c.view().held;
    const opts = { follow: false, full: true };
    assert.equal(send('a', now + SEC, opts).placed, 'hidden');
    assert.equal(send('a', now + 2 * SEC, opts).placed, 'missed');
    assert.equal(send('b', now + 3 * SEC, opts).placed, 'hidden');
    assert.equal(send('b', now + 4 * SEC, opts).placed, 'missed');
    for (let i = 0; i < 50; i++) assert.equal(send(i % 2 ? 'a' : 'b', now + 5 * SEC + i, opts).placed, 'missed');
    assert.deepEqual(uids(c), shown);
    assert.equal(c.view().hasNewer, true);
    assert.equal(c.view().held, held + 2);
    sound(c, dens, 'let go');
    // Scrolling down brings them: one page from each den.
    const asked = [a.asked.length, b.asked.length];
    await scroll(c, dens, 'newer');
    assert.deepEqual([a.asked.length - asked[0], b.asked.length - asked[1]], [1, 1]);
    assert.equal(uids(c).at(-1), whole(dens).at(-1));
    assert.equal(c.view().hasNewer, false);
});

test("while one den's part has let go of its newest, a message from the other den changes nothing shown", async () => {
    // Den b's ten messages are all from den a's first hour.
    const a = new FakeDen('a', rowsAt(every(1000, T0, MIN), { step: 3 }));
    const b = new FakeDen('b', rowsAt(every(10, T0 + 30 * SEC, 5 * MIN), { step: 7 }));
    const dens = [a, b];
    const c = open(dens);
    await c.loadNewest();
    await scroll(c, dens, 'older');
    const [pa, pb] = c.run().parts;
    assert.deepEqual([pa.hasNewer, pb.hasNewer], [true, false]);
    const shown = uids(c);
    const live = (d, at) => c.event(d.den, { t: 'message.created', d: d.add({ id: String(BigInt(d.rows.at(-1).id) + 1n), channel_id: '5', author_id: '2', created_at: at, revision: 1, text: 'live' }) },
        { follow: false, full: true });
    assert.equal(live(b, T0 + 1001 * MIN).placed, 'hidden');
    assert.equal(live(b, T0 + 1002 * MIN).placed, 'missed');
    assert.equal(live(a, T0 + 1003 * MIN).placed, 'missed');
    assert.deepEqual(uids(c), shown);
    sound(c, dens, 'other den live');
    await scroll(c, dens, 'newer');
    assert.deepEqual(uids(c).slice(-3), ['b/1064', 'b/1065', 'a/3998']);
});

test("events that come while a den's page is out apply again on what the load makes, and a load a later one replaced is dropped", async () => {
    const { a, b, dens, c, now } = await tail(120);
    // The dens read their pages as they're asked; what follows reaches the
    // page only as events.
    const first = c.loadNewest();
    const load = c.loadNewest();
    const row = b.add({ id: '9000', channel_id: '5', author_id: '2', created_at: now + MIN, revision: 1, text: 'live' });
    c.event('b', { t: 'message.created', d: row });
    const gone = a.rows.at(-1).id;
    a.remove(gone);
    c.event('a', { t: 'message.deleted', d: { id: gone, channel_id: '5' } });
    assert.equal(await first, null);
    await load;
    assert.equal(uids(c).at(-1), 'b/9000');
    assert.ok(!uids(c).includes(uidOf('a', gone)));
    sound(c, dens, 'replayed');
});

// keptOf stands for an offline den in sound: only the rows this device
// kept are there to show.
const keptOf = (d) => ({ den: d.den, rows: d.rows.filter((r) => d.runs.some((run) => BigInt(r.id) >= BigInt(run.lo) && BigInt(r.id) <= BigInt(run.hi))) });

test("an offline den's part shows what this device kept while the other den pages on from its den, past where the kept part ends", async (t) => {
    // Den a is reachable, with 1000 messages. Den b is offline: of its 200,
    // this device kept the newest 80.
    const a = new FakeDen('a', rowsAt(every(1000, T0, 10 * MIN), { step: 3 }));
    const b = new FakeDen('b', rowsAt(every(200, T0 + 3 * DAY, 30 * MIN), { step: 7 }));
    b.runs = [{ lo: b.rows[120].id, hi: b.rows[199].id, first: false }];
    const dens = [a, keptOf(b)];
    const c = open([a, b]);
    await c.loadNewest();
    sound(c, dens, 'newest');
    assert.equal(c.view().loaded, true);
    assert.deepEqual(c.view().stuck, { older: [], newer: [] });
    const up = await scroll(c, dens, 'older');
    assert.equal(uids(c)[0], 'a/1000');
    // Den b answered its newest page and one before it from what was kept,
    // and refused the next once; the run then went on without asking it.
    assert.deepEqual(b.asked.map((q) => (q.before ? 'before' : 'newest')), ['newest', 'before', 'before']);
    assert.equal(b.failed, 1);
    assert.deepEqual(c.view().stuck.older, ['b']);
    assert.equal(a.asked.length, 20);
    // Every kept row of den b showed on the way, each at its time.
    assert.equal(c.run().parts[1].hasOlder, true);
    t.diagnostic(`to the top: ${up.loads} loads, den a asked ${a.asked.length} times, den b ${b.asked.length} with ${b.failed} refused`);
    assert.equal(up.loads, 21);
    // Back down, den b's rows come from what was kept again.
    await scroll(c, dens, 'newer');
    assert.equal(uids(c).at(-1), whole(dens).at(-1));
    assert.equal(c.view().hasNewer, false);
    assert.equal(b.failed, 1);
    // A new message from den a still joins at the tail.
    const row = a.add({ id: '9000', channel_id: '5', author_id: '2', created_at: T0 + 20000 * MIN, revision: 1, text: 'live' });
    assert.equal(c.event('a', { t: 'message.created', d: row }, { follow: true }).below, 0);
});

test('an offline den with nothing kept leaves the other den its whole conversation, and one whose thread was kept whole is never refused', async () => {
    const a = new FakeDen('a', rowsAt(every(300, T0, 10 * MIN), { step: 3 }));
    const b = new FakeDen('b', rowsAt(every(200, T0, 15 * MIN), { step: 7 }));
    b.runs = [];
    let c = open([a, b]);
    await c.loadNewest();
    assert.equal(c.view().loaded, true);
    assert.deepEqual(c.view().stuck, { older: ['b'], newer: ['b'] });
    await scroll(c, [a, keptOf(b)], 'older');
    assert.equal(c.view().messages.length, WINDOW);
    assert.equal(b.asked.length, 1);

    b.runs = [{ lo: '1', hi: b.rows[199].id, first: true }];
    b.asked = [];
    b.failed = 0;
    c = open([a, b]);
    await c.loadNewest();
    await scroll(c, [a, b], 'older');
    assert.deepEqual(uids(c)[0], 'a/1000');
    assert.deepEqual(c.view().stuck, { older: [], newer: [] });
    assert.equal(b.failed, 0);
});

test('a page that holds fewer than asked, or none, ends nothing: only its den saying so does', async (t) => {
    // A page's bytes hold 7 of den a's messages and 3 of den b's, whatever is asked.
    const a = new FakeDen('a', rowsAt(every(300, T0, 10 * MIN), { step: 3 }));
    const b = new FakeDen('b', rowsAt(every(40, T0 + MIN, 70 * MIN), { step: 7 }));
    a.fit = 7;
    b.fit = 3;
    const dens = [a, b];
    const c = open(dens);
    await c.loadNewest();
    sound(c, dens, 'newest');
    await scroll(c, dens, 'older');
    assert.equal(uids(c)[0], whole(dens)[0]);
    t.diagnostic(`340 rows in pages of 7 and 3: den a asked ${a.asked.length} times, den b ${b.asked.length}`);
    assert.deepEqual([a.asked.length, b.asked.length], [43, 14]);
    await scroll(c, dens, 'newer');
    assert.equal(uids(c).at(-1), whole(dens).at(-1));

    // The service drops rows past their time to disappear from a page, so
    // one can come empty from a den that says it has more: nothing names
    // the place to ask before, and the run goes on without that den.
    const empty = new FakeDen('b', rowsAt(every(120, T0 + MIN, 20 * MIN), { step: 7 }));
    const history = empty.history.bind(empty);
    empty.history = (q) => (q.before ? { messages: [], has_older: true, has_newer: true } : history(q));
    const full = new FakeDen('a', rowsAt(every(300, T0, 10 * MIN), { step: 3 }));
    const c2 = open([full, empty]);
    await c2.loadNewest();
    let loads = 0;
    while (c2.view().hasOlder && loads++ < 100) await c2.loadOlder();
    assert.equal(c2.view().hasOlder, false);
    assert.deepEqual(c2.view().stuck.older, ['b']);
    assert.equal(empty.asked.filter((q) => q.before).length, 1);
    assert.equal(c2.view().messages[0].uid, 'a/1000');
});

// straddles says whether a page reaches both sides of a time, or the end
// of its thread on the side it doesn't.
const straddles = (page, at) => (!page.has_older || page.messages[0].created_at <= at) && (!page.has_newer || page.messages.at(-1).created_at >= at);

test('a jump to a message of either den shows it with both dens\' rows around its time', async (t) => {
    const a = new FakeDen('a', rowsAt(every(3000, T0, 30 * MIN), { step: 3 }));
    const b = new FakeDen('b', rowsAt(every(3000, T0 + 7 * MIN, 30 * MIN), { step: 7 }));
    const dens = [a, b];
    const c = open(dens);
    await c.loadNewest();
    const fetches = [];
    for (const [den, other, i] of [[a, b, 1500], [b, a, 400], [a, b, 2990], [b, a, 0]]) {
        den.asked = [];
        other.asked = [];
        await c.jumpTo(den.den, den.rows[i].id);
        sound(c, dens, `jump to ${den.den} ${i}`);
        const shown = c.view().messages;
        const at = shown.findIndex((m) => m.uid === uidOf(den.den, den.rows[i].id));
        assert.ok(at >= 0);
        // Rows of both dens lie on each side of it, unless a thread ends there.
        const sides = [shown.slice(0, at), shown.slice(at + 1)];
        if (i > 0) assert.ok(sides[0].some((m) => m.den === other.den) && sides[0].some((m) => m.den === den.den));
        if (i < 2990) assert.ok(sides[1].some((m) => m.den === other.den) && sides[1].some((m) => m.den === den.den));
        assert.deepEqual(den.asked.map((q) => Object.keys(q).sort().join()), ['around,limit']);
        t.diagnostic(`jump to ${den.den}'s message ${i} of 3000: 1 page from its den, ${other.asked.length} from the other; ${shown.length} rows shown`);
        fetches.push(other.asked.length);
    }
    // The other den's page is found in 6, 7 and 5 fetches, and in 1 where
    // the time is in its newest page.
    assert.deepEqual(fetches, [6, 7, 1, 5]);
    // From a jump, both ends are still reached.
    await scroll(c, dens, 'older');
    await scroll(c, dens, 'newer');
    assert.equal(uids(c).at(-1), whole(dens).at(-1));
});

test("finding the other den's page around a time takes a probe a halving of its IDs, whatever its IDs are", async (t) => {
    // A thread of n messages over 400 days; its IDs as a den counts them
    // across all its channels, or, after a restore, from the restore's
    // time in microseconds.
    const ids = {
        counter: (i) => 1000 + i,
        shared: (i) => 1000 + 37 * i,
        restored: (i, n) => (i < 0.6 * n ? 1000 + 37 * i : 1_790_000_000_000_000 + 3_600_000_000 * i),
    };
    const table = [];
    for (const n of [100, 1000, 10000, 100000]) {
        const row = { n };
        for (const [regime, id] of Object.entries(ids)) {
            const rows = rowsAt(every(n, T0, (400 * DAY) / n)).map((r, i) => ({ ...r, id: String(id(i, n)) }));
            const den = new FakeDen('b', rows);
            const get = getFrom({ b: den });
            for (const probe of [PAGE, 2]) {
                let most = 0;
                for (const part of [0, 0.03, 0.25, 0.5, 0.61, 0.9, 0.999]) {
                    const at = T0 + Math.floor(part * 400 * DAY) + 1;
                    den.asked = [];
                    const page = await locate(get, { den: 'b' }, at, PAGE, probe);
                    assert.ok(straddles(page, at), `${n} ${regime} ${probe} ${part}`);
                    assert.ok(page.messages.length > 0);
                    most = Math.max(most, den.asked.length);
                }
                row[`${regime}/${probe}`] = most;
            }
        }
        table.push(row);
    }
    for (const row of table) t.diagnostic(`fetches, at most, to find a time among n messages, by IDs and probe size: ${JSON.stringify(row)}`);
    const by = Object.fromEntries(table.map((r) => [r.n, r]));
    // A time in the newest page takes that page alone.
    const near = new FakeDen('b', rowsAt(every(1000, T0, MIN)));
    await locate(getFrom({ b: near }), { den: 'b' }, T0 + 990 * MIN);
    assert.equal(near.asked.length, 1);
    // With whole pages as probes, the newest page and then one a halving;
    // with probes of two messages, the page itself is fetched last.
    const counts = (key) => [100, 1000, 10000, 100000].map((n) => by[n][key]);
    assert.deepEqual(counts('counter/50'), [3, 7, 9, 12]);
    assert.deepEqual(counts('shared/50'), [2, 6, 9, 12]);
    assert.deepEqual(counts('restored/50'), [2, 6, 9, 13]);
    assert.deepEqual(counts('counter/2'), [8, 13, 15, 18]);
    assert.deepEqual(counts('shared/2'), [7, 12, 15, 19]);
    assert.deepEqual(counts('restored/2'), [7, 11, 16, 19]);
});

test("a jump while the other den is offline shows that den's rows only where this device kept them around the time", async () => {
    const a = new FakeDen('a', rowsAt(every(1000, T0, 10 * MIN), { step: 3 }));
    const b = new FakeDen('b', rowsAt(every(200, T0 + 3 * DAY, 30 * MIN), { step: 7 }));
    b.runs = [{ lo: b.rows[120].id, hi: b.rows[199].id, first: false }];
    const dens = [a, keptOf(b)];
    const c = open([a, b]);
    // Den a's message 950 is from a time den b's newest kept page covers.
    await c.jumpTo('a', a.rows[950].id);
    sound(c, dens, 'jump inside the newest kept');
    assert.ok(c.view().messages.some((m) => m.den === 'b'));
    assert.deepEqual([b.asked.length, b.failed], [1, 0]);
    // Its message 830 is from further back in what was kept: a probe by ID
    // is refused, and the walk back from the newest finds the time.
    b.asked = [];
    await c.jumpTo('a', a.rows[830].id);
    sound(c, dens, 'jump inside what was kept');
    assert.ok(uids(c).includes(uidOf('a', a.rows[830].id)));
    assert.ok(c.view().messages.some((m) => m.den === 'b'));
    assert.deepEqual(b.asked.map((q) => Object.keys(q).sort().join()), ['limit', 'around,limit', 'before,limit']);
    assert.equal(b.failed, 1);
    // Its message 100 is from before them: den b has nothing to show
    // there, and is marked, after the walk back through what was kept.
    b.asked = [];
    b.failed = 0;
    await c.jumpTo('a', a.rows[100].id);
    assert.ok(uids(c).includes('a/1300'));
    assert.ok(c.view().messages.every((m) => m.den === 'a'));
    assert.deepEqual(c.view().stuck, { older: ['b'], newer: ['b'] });
    assert.deepEqual(b.asked.map((q) => Object.keys(q).sort().join()), ['limit', 'around,limit', 'before,limit', 'before,limit']);
    assert.equal(b.failed, 2);
    // Den a's own thread still pages both ways from there.
    await c.loadOlder();
    await c.loadNewer();
    assert.ok(c.view().messages.length > PAGE);
});

test("each den keeps its own read position: the New line goes above the earliest row unread in its own den, and marking read sends each den its own newest", async (t) => {
    // Den a: a message an hour for two days, read up to the 30th. Den b: a
    // message every 90 minutes, all read.
    const a = rowsAt(every(48, T0, 60 * MIN), { step: 3 });
    const b = rowsAt(every(32, T0 + 20 * MIN, 90 * MIN), { step: 7 });
    const page = (messages) => ({ page: { messages, has_older: false, has_newer: false } });
    const run = fromPages(['a', 'b'], [page(a), page(b)]);
    const shown = view(run).messages;
    const mine = { a: '1', b: '9' };
    const line = newLine(shown, { a: a[29].id, b: '' }, mine);
    assert.equal(line.uid, uidOf('a', a[30].id));
    // Under the line lie den a's 18 unread rows and 12 of den b's, read already.
    assert.equal(shown.length - shown.findIndex((m) => m.uid === line.uid), 30);
    assert.equal(line.read, 12);
    t.diagnostic(`under New: 18 unread rows of one den and ${line.read} read rows of the other`);
    // Unread in both: the line is where the earlier of the two starts.
    assert.equal(newLine(shown, { a: a[29].id, b: b[9].id }, mine).uid, uidOf('b', b[10].id));
    // Nothing unread, or a den's first unread row the member's own: no line from it.
    assert.equal(newLine(shown, { a: '', b: '' }, mine).uid, '');
    assert.equal(newLine(shown, { a: a[29].id, b: '' }, { a: '2', b: '9' }).uid, '');

    // Marking read: each den is sent its own newest ID, and only a den
    // with something past its position is sent anything.
    const last = { a: a[47].id, b: b[31].id };
    assert.deepEqual(readTargets(run, { a: a[29].id, b: b[31].id }, last), { a: a[47].id });
    assert.deepEqual(readTargets(run, { a: a[29].id, b: b[9].id }, last), { a: a[47].id, b: b[31].id });
    assert.deepEqual(readTargets(run, { a: a[47].id, b: b[31].id }, last), {});
    // A den whose read state names a newer message than its part holds, as
    // after a delete an older den didn't report, is sent that one.
    assert.deepEqual(readTargets(run, { a: a[47].id, b: b[31].id }, { a: '5000', b: b[31].id }), { a: '5000' });
    // A run that doesn't hold the newest sends nothing.
    const cut = fromPages(['a', 'b'], [{ page: { messages: a, has_older: false, has_newer: true } }, page(b)]);
    assert.deepEqual(readTargets(cut, { a: '', b: '' }, last), {});
    // A new message from den a moves den a's target and not den b's.
    const next = withCreated(run, 'a', { ...a[47], id: '2000', created_at: T0 + 3 * DAY }, { follow: true }).run;
    assert.deepEqual(readTargets(next, { a: a[47].id, b: b[31].id }, last), { a: '2000' });
});

test('opening shows without a den that answers late, which joins the run as it lands, with what it sent meanwhile', { timeout: 60_000 }, async () => {
    const a = new FakeDen('a', rowsAt(every(300, T0, MIN), { step: 3 }));
    const b = new FakeDen('b', rowsAt(every(300, T0 + 30 * SEC, MIN), { step: 7 }));
    const landed = [];
    const c = open([a, b], { wait: 0, onLate: (run) => landed.push(run) });
    assert.deepEqual([c.view().loaded, c.view().waiting], [false, ['a', 'b']]);
    const release = b.hold();
    const run = await c.loadNewest();
    assert.equal(run, c.run());
    assert.deepEqual([c.view().loaded, c.view().waiting], [true, ['b']]);
    assert.ok(c.view().messages.every((m) => m.den === 'a'));
    sound(c, [a], 'without b');
    // Den b took its page before this message, which reaches the run as an
    // event while the page is out.
    const row = b.add({ id: '9000', channel_id: '5', author_id: '2', created_at: T0 + 300 * MIN + 5 * SEC, revision: 1, text: 'live' });
    assert.equal(c.event('b', { t: 'message.created', d: row }, { follow: true }).placed, 'missed');
    release();
    await tick();
    assert.equal(landed.length, 1);
    assert.equal(landed[0], c.run());
    assert.deepEqual(c.view().waiting, []);
    assert.equal(uids(c).at(-1), 'b/9000');
    sound(c, [a, b], 'b joined');
    assert.deepEqual([b.asked.length, a.failed, b.failed], [1, 0, 0]);

    // Without a wait that ends, opening holds for every den.
    const hold = b.hold();
    const all = open([a, b], { wait: Infinity });
    let done = false;
    const opened = all.loadNewest().then(() => {
        done = true;
    });
    await tick();
    await tick();
    assert.equal(done, false);
    hold();
    await opened;
    assert.deepEqual(all.view().waiting, []);
    sound(all, [a, b], 'held for b');
});

test('a den that never answers leaves the others to page on, and one that fails late is marked as it does', { timeout: 60_000 }, async () => {
    const a = new FakeDen('a', rowsAt(every(600, T0, MIN), { step: 3 }));
    const b = new FakeDen('b', rowsAt(every(600, T0 + 30 * SEC, MIN), { step: 7 }));
    const landed = [];
    const onLate = (run) => landed.push(run);
    b.hold();
    let c = open([a, b], { wait: 0, onLate });
    await c.loadNewest();
    await scroll(c, [a], 'older');
    assert.equal(uids(c)[0], 'a/1000');
    await scroll(c, [a], 'newer');
    assert.equal(uids(c).at(-1), whole([a]).at(-1));
    assert.deepEqual([c.view().waiting, landed.length, b.asked.length], [['b'], 0, 1]);
    // Marking read sends den b nothing: none of its rows showed.
    assert.deepEqual(readTargets(c.run(), {}, { a: '', b: b.rows.at(-1).id }), { a: a.rows.at(-1).id });

    const fail = b.hold();
    c = open([a, b], { wait: 0, onLate });
    await c.loadNewest();
    fail(Object.assign(new Error("This den is offline, and this computer hasn't kept these messages."), { status: 503 }));
    await tick();
    assert.equal(landed.length, 1);
    assert.deepEqual([c.view().waiting, c.view().stuck], [[], { older: ['b'], newer: ['b'] }]);
    sound(c, [a], 'b failed');
    await scroll(c, [a], 'older');
    assert.equal(uids(c)[0], 'a/1000');

    // A den whose page is out when the run is replaced lands on the new
    // run's ask, and the one it replaced is dropped.
    const again = b.hold();
    c = open([a, b], { wait: 0, onLate });
    await c.loadNewest();
    await c.loadNewest();
    again();
    await tick();
    assert.equal(landed.length, 2);
    sound(c, [a, b], 'b in after two loads');
});

test('a den that leaves takes its rows, and what it held back hidden shows without a fetch', { timeout: 60_000 }, async () => {
    // Den b is dense and den a sparse: b's newest page reaches back far
    // less, and holds a's rows before it hidden.
    const a = new FakeDen('a', rowsAt(every(300, T0, 20 * MIN), { step: 3 }));
    const b = new FakeDen('b', rowsAt(every(1000, T0 + 4000 * MIN + 7, 2 * MIN), { step: 7 }));
    let c = open([a, b]);
    await c.loadNewest();
    sound(c, [a, b], 'newest');
    const hidden = c.view().hidden.older;
    assert.ok(hidden > 0);
    const asked = [a.asked.length, b.asked.length];
    const r = c.setThreads(threadsOf([a]));
    assert.deepEqual([r.added, r.removed, r.run === c.run()], [[], ['b'], true]);
    assert.equal(c.run().parts.length, 1);
    assert.ok(c.view().messages.every((m) => m.den === 'a'));
    sound(c, [a], 'b left');
    assert.equal(c.view().hidden.older, hidden);
    await c.loadOlder({ n: hidden });
    assert.deepEqual([a.asked.length, b.asked.length], asked);
    assert.equal(c.view().hidden.older, 0);
    sound(c, [a], 'freed');
    await scroll(c, [a], 'older');
    assert.equal(uids(c)[0], 'a/1000');
    await scroll(c, [a], 'newer');
    assert.equal(uids(c).at(-1), whole([a]).at(-1));

    // Where every row shown was the den's that left, the other den's rows
    // it held back show at once.
    const early = new FakeDen('a', rowsAt(every(300, T0, MIN), { step: 3 }));
    c = open([early, b]);
    await c.loadNewest();
    assert.ok(c.view().messages.every((m) => m.den === 'b'));
    const fetched = early.asked.length;
    c.setThreads(threadsOf([early]));
    assert.deepEqual([c.view().messages.length, c.view().hidden.older, early.asked.length], [c.run().parts[0].messages.length, 0, fetched]);
    assert.ok(c.view().messages.length > 0);
    sound(c, [early], 'only b shown, b left');
    await scroll(c, [early], 'older');
    assert.equal(uids(c)[0], 'a/1000');

    // A cut at the leaving den's row leaves nothing stuck.
    const x = new FakeDen('a', rowsAt(every(1000, T0, MIN), { step: 3 }));
    const y = new FakeDen('b', rowsAt(every(1000, T0 + 30 * SEC, MIN), { step: 7 }));
    c = open([x, y]);
    await c.loadNewest();
    while (c.run().to === null) await c.loadOlder();
    const cutAt = c.run().parts[c.run().to.k].den;
    const stays = cutAt === 'a' ? y : x;
    c.setThreads(threadsOf([stays]));
    sound(c, [stays], 'cut den left');
    await scroll(c, [stays], 'newer');
    assert.equal(uids(c).at(-1), whole([stays]).at(-1));
    await scroll(c, [stays], 'older');
    assert.equal(uids(c)[0], whole([stays])[0]);
});

test("a den that joins a run at the newest brings its newest page, paged back to the run's first row, and one that joins a run read further up brings the page around the run's last row", { timeout: 60_000 }, async () => {
    const a = new FakeDen('a', rowsAt(every(3000, T0, 30 * MIN), { step: 3 }));
    const b = new FakeDen('b', rowsAt(every(3000, T0 + 7 * MIN, 30 * MIN), { step: 7 }));
    const landed = [];
    const onLate = (run) => landed.push(run);
    let c = open([a], { onLate }, [a, b]);
    await c.loadNewest();
    const r = c.setThreads(threadsOf([a, b]));
    assert.deepEqual([r.added, r.removed, c.view().waiting], [['b'], [], ['b']]);
    sound(c, [a], 'b asked');
    await tick();
    assert.equal(landed.length, 1);
    assert.deepEqual(b.asked, [{ limit: c.limit }, { before: b.rows[2950].id, limit: c.limit }]);
    sound(c, [a, b], 'b joined at the newest');
    assert.equal(uids(c).at(-1), whole([a, b]).at(-1));

    c = open([a], { onLate }, [a, b]);
    await c.loadNewest();
    const target = uidOf('a', a.rows[1500].id);
    await c.jumpTo('a', a.rows[1500].id);
    const last = c.view().messages.at(-1);
    b.asked = [];
    c.setThreads(threadsOf([a, b]));
    await tick();
    assert.equal(landed.length, 2);
    assert.ok(b.asked.some((q) => q.around), 'den b was asked by its own IDs around a time');
    sound(c, [a, b], 'b joined further up');
    // Den b's rows lie on each side of the last row's time, and the jump's
    // message still shows.
    assert.ok(c.view().messages.some((m) => m.den === 'b' && m.created_at < last.created_at));
    assert.ok(c.run().parts[1].messages.some((m) => m.created_at > last.created_at));
    assert.ok(uids(c).includes(target));
    await scroll(c, [a, b], 'newer');
    assert.equal(uids(c).at(-1), whole([a, b]).at(-1));
    await scroll(c, [a, b], 'older');
    assert.equal(uids(c)[0], whole([a, b])[0]);

    // A newest page that lands after the run let go of the newest is asked
    // again around where the run is then.
    const hold = b.hold();
    c = open([a, b], { wait: 0, onLate });
    await c.loadNewest();
    while (c.run().to === null) await c.loadOlder();
    b.asked = [];
    hold();
    await tick();
    assert.equal(landed.length, 3);
    assert.ok(b.asked.some((q) => q.around));
    assert.ok(c.view().messages.some((m) => m.den === 'b'));
    sound(c, [a, b], 'b joined after the run moved');

    // A page found around the run's last row that lands after the run
    // reached the newest is asked again for the newest.
    const holdB = b.hold();
    c = open([a], { onLate }, [a, b]);
    await c.loadNewest();
    await c.jumpTo('a', a.rows[2500].id);
    b.asked = [];
    c.setThreads(threadsOf([a, b]));
    await tick();
    await scroll(c, [a], 'newer');
    holdB();
    await tick();
    assert.equal(landed.length, 4);
    assert.ok(b.asked.some((q) => q.around) && b.asked.at(-1).limit === c.limit && !b.asked.at(-1).around);
    sound(c, [a, b], 'b joined after the run reached the newest');
    assert.equal(uids(c).at(-1), whole([a, b]).at(-1));

    // A den that joins while the newest pages are out joins the run they
    // make, asked again for it.
    const holdA = a.hold();
    c = open([a], { wait: 0, onLate }, [a, b]);
    const opening = c.loadNewest();
    b.asked = [];
    c.setThreads(threadsOf([a, b]));
    await tick();
    holdA();
    assert.notEqual(await opening, null);
    await tick();
    assert.deepEqual([c.view().waiting, b.asked.length, landed.length], [[], 3, 6]);
    sound(c, [a, b], 'b joined while the newest was out');
});

test('the same threads change nothing and fetch nothing, and a page of a den that left is dropped as it lands', { timeout: 60_000 }, async () => {
    const a = new FakeDen('a', rowsAt(every(300, T0, 20 * MIN), { step: 3 }));
    const b = new FakeDen('b', rowsAt(every(1000, T0 + 4000 * MIN + 7, 2 * MIN), { step: 7 }));
    const landed = [];
    const onLate = (run) => landed.push(run);
    let c = open([a, b], { onLate });
    await c.loadNewest();
    const before = c.run();
    const asked = [a.asked.length, b.asked.length];
    const r = c.setThreads(threadsOf([a, b]));
    assert.deepEqual([r.run === before, r.added, r.removed], [true, [], []]);
    await tick();
    assert.deepEqual([a.asked.length, b.asked.length, c.run() === before], [...asked, true]);

    // Den b joins, leaves while its page is out, joins again and leaves
    // again: only the page of its last stay is wanted, and then none.
    c = open([a], { onLate }, [a, b]);
    await c.loadNewest();
    let release = b.hold();
    c.setThreads(threadsOf([a, b]));
    assert.deepEqual(c.setThreads(threadsOf([a])).removed, ['b']);
    c.setThreads(threadsOf([a, b]));
    release();
    await tick();
    assert.equal(landed.length, 1);
    sound(c, [a, b], 'b back');
    release = b.hold();
    c.setThreads(threadsOf([a]));
    c.setThreads(threadsOf([a, b]));
    c.setThreads(threadsOf([a]));
    release();
    await tick();
    assert.deepEqual([landed.length, c.run().parts.length], [1, 1]);
    sound(c, [a], 'b gone');

    // A page den b was asked for by a load under way is dropped too, and
    // the load goes on with den a.
    c = open([a, b], { onLate });
    await c.loadNewest();
    release = b.hold();
    const load = c.loadOlder();
    await tick();
    assert.equal(b.asked.at(-1).before !== undefined, true);
    c.setThreads(threadsOf([a]));
    release();
    assert.notEqual(await load, null);
    assert.ok(c.run().parts.every((p) => p.den === 'a'));
    sound(c, [a], 'load went on without b');
    assert.equal(landed.length, 1);
});

test("two dens that give the same IDs throughout keep their rows apart: events, deletes, a retention pass and changes touch their own den's alone", { timeout: 60_000 }, async () => {
    const a = new FakeDen('a', rowsAt(every(120, T0, MIN)));
    const b = new FakeDen('b', rowsAt(every(120, T0 + 30 * SEC, MIN)));
    const dens = [a, b];
    const c = open(dens);
    await c.loadNewest();
    sound(c, dens, 'newest');
    const row = (uid) => c.view().messages.find((m) => m.uid === uid);
    // Den b's newest page starts half a minute after den a's: den a's
    // first row waits, hidden, for den b's before it.
    assert.deepEqual([new Set(uids(c)).size, new Set(c.view().messages.map((m) => m.id)).size], [99, 50]);

    c.event('a', { t: 'message.updated', d: { ...a.rows[110], revision: 2, text: 'edited' } });
    assert.deepEqual([row('a/1110').text, row('b/1110').text], ['edited', 'm110']);
    c.event('b', { t: 'dm.reactions', d: { message_id: '1111', member_id: '2', revision: 1, emoji: ['x'] } });
    assert.deepEqual([row('a/1111').dm_reactions, row('b/1111').dm_reactions.length], [undefined, 1]);
    b.remove('1112');
    c.event('b', { t: 'message.deleted', d: { id: '1112', channel_id: '5' } });
    assert.deepEqual([!!row('a/1112'), !!row('b/1112')], [true, false]);
    while (compareIds(b.rows[0].id, '1090') <= 0) b.remove(b.rows[0].id);
    c.event('b', { t: 'messages.expired', d: { through: '1090' } });
    assert.ok(c.view().messages.every((m) => m.den === 'a' || compareIds(m.id, '1090') > 0));
    assert.ok(row('a/1080') && row('a/1090'));
    sound(c, dens, 'events');

    // What the pane applies itself goes to its den's part alone, and the
    // rows it puts in come out named for their den.
    c.change('a', (p) => withUpdate(p, { ...a.rows[113], revision: 2, text: 'mine' }, true));
    assert.deepEqual([row('a/1113').text, row('a/1113').den, row('b/1113').text], ['mine', 'a', 'm113']);
    c.change('b', (p) => withReaction(p, 'dm.reactions', { message_id: '1114', member_id: '1', revision: 1, emoji: ['y'] }));
    assert.deepEqual([row('a/1114').dm_reactions, row('b/1114').dm_reactions.length], [undefined, 1]);
    a.remove('1115');
    c.change('a', (p) => withDelete(p, { id: '1115' }));
    assert.deepEqual([!!row('a/1115'), !!row('b/1115')], [false, true]);
    assert.ok(c.run().parts.every((p) => p.messages.every((m) => m.den === p.den && m.uid === uidOf(p.den, m.id))));
    sound(c, dens, 'changes');

    // A jump to den b's 1100 asks den b around its own 1100, and finds den
    // a's rows by the time of den b's.
    a.asked = [];
    b.asked = [];
    await c.jumpTo('b', '1100');
    assert.deepEqual(b.asked, [{ around: '1100', limit: c.limit }]);
    assert.ok(a.asked.every((q) => !q.around || q.around !== '1100'));
    assert.ok(uids(c).includes('b/1100') && uids(c).includes('a/1100'));
    sound(c, dens, 'jump');
    await scroll(c, dens, 'older');
    assert.equal(uids(c)[0], whole(dens)[0]);
});

test('a load beside a sparse den goes on fetching until a page of rows shows, and ends before the list draws it', { timeout: 60_000 }, async (t) => {
    // Den a dense and den b sparse, as the table's 5000:500 above.
    const a = new FakeDen('a', rowsAt(every(5000, T0, (100 * DAY) / 5000), { step: 3 }));
    const b = new FakeDen('b', rowsAt(every(500, T0 + 7, (100 * DAY) / 500), { step: 7 }));
    const dens = [a, b];
    const c = open(dens);
    await c.loadNewest();
    // The next load can start as soon as one ends.
    assert.notEqual(await c.loadOlder().then(() => c.loadOlder()), null);
    const brought = [];
    const fetches = [];
    while (c.view().hasOlder) {
        const top = uids(c)[0];
        const was = a.asked.length + b.asked.length;
        await c.loadOlder({ n: PAGE });
        sound(c, dens, `load ${brought.length}`);
        brought.push(uids(c).indexOf(top));
        fetches.push(a.asked.length + b.asked.length - was);
    }
    assert.equal(uids(c)[0], whole(dens)[0]);
    t.diagnostic(`${brought.length} loads to the top, each ${PAGE} rows but the last's ${brought.at(-1)}, with ${Math.max(...fetches)} fetches at most`);
    assert.ok(brought.slice(0, -1).every((n) => n === PAGE));
    assert.deepEqual([brought.length, Math.max(...fetches), a.asked.length + b.asked.length, a.failed + b.failed], [107, 2, 110, 0]);
});

// pinGone checks the pin after a step: the row it names shows, and a pin
// held before the step goes only for a load of the newest, a jump, pin,
// unpin, the member's own paging, a message the list follows cutting it
// past the window, or its row going, deleted or with its den. causes
// counts why each went.
function pinGone(c, pinned, what, pool, members, causes, note) {
    const v = c.view();
    if (v.pin) assert.ok(v.messages.some((m) => m.uid === v.pin), `${note}: the pinned row is hidden`);
    const now = c.run().pin;
    if (!pinned || (now && now.den === pinned.den && now.id === pinned.id)) return;
    const den = pool.find((d) => d.den === pinned.den);
    const gone = !members.includes(den) || !den.rows.some((r) => r.id === pinned.id);
    const why = gone ? 'gone' : what;
    assert.ok(['gone', 'newest', 'jump', 'pinned reload', 'older', 'newer', 'pin', 'unpin', 'followed'].includes(why), `${note}: the pin went`);
    causes[why] = (causes[why] || 0) + 1;
}

test('a random walk with dens joining and leaving, some answering late, keeps the run a whole stretch of the merge of the dens it shows', { timeout: 60_000 }, async (t) => {
    let steps = 0;
    let most = 0;
    let lates = 0;
    // empty counts the steps that leave nothing shown of what's held.
    let empty = 0;
    const did = {};
    const causes = {};
    for (const seed of [1, 2, 3, 4, 5, 6]) {
        const rand = rng(seed * 7919);
        const pick = (n) => Math.floor(rand() * n);
        const pool = Array.from({ length: 4 }, (_, i) => {
            const n = [5, 40, 300, 1200][pick(4)];
            let at = T0 + pick(DAY);
            const times = Array.from({ length: n }, () => (at += Math.ceil(((60 * DAY) / n) * (0.2 + 1.8 * rand()))));
            return new FakeDen(`d${i}`, rowsAt(times, { first: 1000 + pick(50), step: 1 + pick(9) }));
        });
        // tops holds each den's last ID, which its counter goes on from
        // though every row of its is deleted.
        const tops = new Map(pool.map((d) => [d.den, BigInt(d.rows.at(-1).id)]));
        let members = pool.filter(() => rand() < 0.5);
        if (!members.length) members = [pool[pick(4)]];
        const holds = new Map();
        const c = conversation(threadsOf(members), getFrom(Object.fromEntries(pool.map((d) => [d.den, d]))), { wait: 0, onLate: () => lates++ });
        const shows = () => members.filter((d) => !c.view().waiting.includes(d.den));
        await c.loadNewest();
        sound(c, shows(), `seed ${seed}, newest`);
        let now = Math.max(...pool.map((d) => d.rows.at(-1).created_at)) + MIN;
        for (let i = 0; i < 200; i++) {
            const r = rand();
            const shown = uids(c);
            const far = (from) => (shown.length > 120 && rand() < 0.5 ? shown[from + pick(shown.length - 120)] : null);
            const pinned = c.run().pin;
            let what = '';
            if (r < 0.2) {
                what = 'older';
                await c.loadOlder({ n: 10 + pick(41), below: far(120) });
            } else if (r < 0.4) {
                what = 'newer';
                await c.loadNewer({ n: 10 + pick(41), above: far(0) });
            } else if (r < 0.55) {
                // Any den takes a message; only one in the conversation
                // tells the run.
                what = 'live';
                const j = pick(pool.length);
                const d = pool[j];
                now += pick(90 * SEC);
                tops.set(d.den, tops.get(d.den) + 1n + BigInt(pick(5)));
                const row = d.add({ id: String(tops.get(d.den)), channel_id: '5', author_id: '2', created_at: now - j * 7 * SEC, revision: 1, text: 'live' });
                const v = c.view();
                const follow = !v.hasNewer && rand() < 0.6;
                if (members.includes(d)) c.event(d.den, { t: 'message.created', d: row }, { follow, full: v.messages.length >= WINDOW });
                if (follow) what = 'followed';
            } else if (r < 0.62) {
                // A jump waits on its message's own den, so that one may
                // not be held.
                what = 'jump';
                const free = members.filter((d) => d.rows.length && !holds.has(d.den));
                if (free.length) {
                    const d = free[pick(free.length)];
                    const target = d.rows[pick(d.rows.length)];
                    await c.jumpTo(d.den, target.id);
                    assert.ok(uids(c).includes(uidOf(d.den, target.id)), 'the jump shows its message');
                }
            } else if (r < 0.7) {
                what = 'delete';
                const parts = c.run().parts.filter((p) => p.messages.length);
                if (parts.length) {
                    const p = parts[pick(parts.length)];
                    const m = p.messages[pick(p.messages.length)];
                    pool.find((d) => d.den === p.den).remove(m.id);
                    c.event(p.den, { t: 'message.deleted', d: { id: m.id, channel_id: '5' } });
                }
            } else if (r < 0.72) {
                what = 'expired';
                const d = pool[pick(pool.length)];
                if (d.rows.length) {
                    const through = d.rows[Math.floor(d.rows.length / 10)].id;
                    while (d.rows.length > 1 && compareIds(d.rows[0].id, through) <= 0) d.remove(d.rows[0].id);
                    if (members.includes(d)) c.event(d.den, { t: 'messages.expired', d: { through } });
                }
            } else if (r < 0.75) {
                // Opening shows once a den answers, so one must not be held.
                what = 'newest';
                if (members.some((d) => !holds.has(d.den))) await c.loadNewest();
            } else if (r < 0.86) {
                // A den joins, one time in three answering late.
                what = 'join';
                const out = pool.filter((d) => !members.includes(d));
                if (out.length) {
                    const d = out[pick(out.length)];
                    if (rand() < 0.35 && !holds.has(d.den)) holds.set(d.den, d.hold());
                    members = pool.filter((x) => x === d || members.includes(x));
                    const res = c.setThreads(threadsOf(members));
                    assert.deepEqual(res.added, [d.den]);
                }
            } else if (r < 0.92) {
                what = 'leave';
                if (members.length > 1) {
                    const d = members[pick(members.length)];
                    members = members.filter((x) => x !== d);
                    assert.deepEqual(c.setThreads(threadsOf(members)).removed, [d.den]);
                }
            } else if (r < 0.95) {
                // A jump to a den's newest pins the run there; the member
                // follows fifty-five arrivals; then a den reloads, as on
                // its reconnect: the run still holds the newest.
                what = 'pinned reload';
                const free = members.filter((d) => d.rows.length && !holds.has(d.den));
                if (free.length) {
                    const d = free[pick(free.length)];
                    await c.jumpTo(d.den, d.rows.at(-1).id);
                    for (let n = 0; c.view().hasNewer && n < 20; n++) await c.loadNewer();
                    const newest = !c.view().hasNewer;
                    for (let n = 0; n < 55; n++) {
                        const j = pool.indexOf(members[pick(members.length)]);
                        const e = pool[j];
                        now += 1 + pick(30 * SEC);
                        tops.set(e.den, tops.get(e.den) + 1n + BigInt(pick(5)));
                        const row = e.add({ id: String(tops.get(e.den)), channel_id: '5', author_id: '2', created_at: now - j * 7 * SEC, revision: 1, text: 'live' });
                        c.event(e.den, { t: 'message.created', d: row }, { follow: true });
                    }
                    // Read on, the member's pin is dropped, and the reload
                    // keeps the newest; still at the message, it keeps that.
                    const kept = rand() < 0.5 && c.run().pin;
                    if (!kept) c.unpin();
                    await c.reload(free[pick(free.length)].den);
                    if (newest && !kept) assert.equal(c.view().hasNewer, false, `seed ${seed}, step ${i}: a reload let go of the newest`);
                    if (kept) assert.ok(uids(c).includes(c.view().pin), `seed ${seed}, step ${i}: a reload hid the pinned row`);
                }
            } else {
                what = 'answer';
                const [den, release] = [...holds][0] || [];
                if (den) {
                    holds.delete(den);
                    release();
                    await tick();
                }
            }
            did[what] = (did[what] || 0) + 1;
            most = Math.max(most, sound(c, shows(), `seed ${seed}, step ${i} (${what})`));
            if (!c.view().messages.length && c.view().held) empty++;
            pinGone(c, pinned, what, pool, members, causes, `seed ${seed}, step ${i} (${what})`);
            steps++;
        }
        for (const release of holds.values()) release();
        await tick();
        assert.deepEqual(c.view().waiting, []);
        sound(c, members, `seed ${seed}, all in`);
        await scroll(c, members, 'older');
        assert.equal(uids(c)[0], whole(members)[0]);
        await scroll(c, members, 'newer');
        assert.equal(uids(c).at(-1), whole(members).at(-1));
    }
    t.diagnostic(`${steps} steps, ${JSON.stringify(did)}; ${lates} dens joined late; ${empty} showed nothing of what was held; the most rows held at once: ${most}; pins gone by ${JSON.stringify(causes)}`);
    assert.deepEqual([steps, lates, empty, most], [1200, 95, 0, 336]);
});

test("a jump whose accept refuses the message's page leaves the run, its waits and a load under way as they were, and one that accepts jumps", { timeout: 60_000 }, async () => {
    // Den b is dense and den a sparse, so a load of older rows asks den b.
    const a = new FakeDen('a', rowsAt(every(300, T0, 20 * MIN), { step: 3 }));
    const b = new FakeDen('b', rowsAt(every(1000, T0 + 4000 * MIN + 7, 2 * MIN), { step: 7 }));
    const landed = [];
    const onLate = (run) => landed.push(run);
    const c = open([a, b], { onLate });
    await c.loadNewest();
    const before = c.run();
    let release = b.hold();
    const load = c.loadOlder();
    await tick();
    assert.ok(b.asked.at(-1).before);
    const asked = [a.asked.length, b.asked.length];
    // Den a's row from a time den b wrote around.
    const id = a.rows[250].id;
    const seen = [];
    const refuse = (page) => {
        seen.push(page);
        return false;
    };
    assert.equal(await c.jumpTo('a', id, refuse), false);
    // accept saw the message's own page, the one fetch the jump made.
    assert.equal(seen.length, 1);
    assert.ok(seen[0].messages.some((m) => m.id === id));
    assert.deepEqual([a.asked.length, b.asked.length, a.asked.at(-1)], [asked[0] + 1, asked[1], { around: id, limit: c.limit }]);
    assert.equal(c.run(), before);
    release();
    assert.notEqual(await load, null);
    assert.notEqual(c.run(), before);
    sound(c, [a, b], 'the load went on');

    // One that accepts jumps as a jump does.
    assert.equal(await c.jumpTo('a', id, () => true), c.run());
    assert.ok(uids(c).includes(uidOf('a', id)));
    assert.ok(c.view().messages.some((m) => m.den === 'b'));
    sound(c, [a, b], 'accepted');

    // A load that starts while the message's page is out wins, and accept
    // isn't asked.
    const holdA = a.hold();
    const calls = [];
    const jump = c.jumpTo('a', a.rows[50].id, () => calls.push(1) > 0);
    const newest = c.loadNewest();
    holdA();
    assert.equal(await jump, null);
    assert.notEqual(await newest, null);
    assert.equal(calls.length, 0);
    sound(c, [a, b], 'the newest won');
    assert.equal(uids(c).at(-1), whole([a, b]).at(-1));

    // A den's first page out when a jump is refused still lands.
    release = b.hold();
    const waits = open([a, b], { wait: 0, onLate });
    await waits.loadNewest();
    assert.equal(await waits.jumpTo('a', id, () => false), false);
    assert.deepEqual(waits.view().waiting, ['b']);
    release();
    await tick();
    assert.deepEqual([waits.view().waiting, landed.length], [[], 1]);
    sound(waits, [a, b], 'b landed after a refused jump');
});

test("view's failed names the dens that gave no first page, at opening or late, and no den that waits or whose page is in", { timeout: 60_000 }, async () => {
    const a = new FakeDen('a', rowsAt(every(300, T0, 10 * MIN), { step: 3 }));
    const b = new FakeDen('b', rowsAt(every(200, T0 + 3 * DAY, 30 * MIN), { step: 7 }));
    b.runs = [];
    let c = open([a, b]);
    assert.deepEqual(c.view().failed, {});
    await c.loadNewest();
    assert.deepEqual(c.view().failed, { b: "This den is offline, and this computer hasn't kept these messages." });

    b.runs = null;
    const fail = b.hold();
    c = open([a, b], { wait: 0 });
    await c.loadNewest();
    assert.deepEqual([c.view().waiting, c.view().failed], [['b'], {}]);
    fail(new Error('gone'));
    await tick();
    assert.deepEqual([c.view().waiting, c.view().failed], [[], { b: 'gone' }]);

    // A den whose page came, and that can't be paged past what this device
    // kept, is stuck and not failed.
    b.runs = [{ lo: b.rows[120].id, hi: b.rows[199].id, first: false }];
    c = open([a, b]);
    await c.loadNewest();
    await scroll(c, [a, keptOf(b)], 'older');
    assert.deepEqual([c.view().stuck.older, c.view().failed], [['b'], {}]);
});

// ahead makes a den whose every page is dated a day past now and says it
// has older for ever: its next IDs back, or, again, the same page.
function ahead(den, now, again) {
    const d = new FakeDen(den, []);
    d.history = (q) => {
        const n = q.limit || 50;
        const end = again || !q.before ? 1_000_000 : Number(q.before);
        const messages = Array.from({ length: n }, (_, i) => ({ id: String(end - n + i), channel_id: '5', author_id: '3', created_at: now + DAY + i, revision: 1, text: 'ahead' }));
        return { messages, has_older: true, has_newer: !!q.before };
    };
    return d;
}

test("a den whose rows are dated a day ahead holds back the other den's rows until its page given again stops it, and none of them is marked read meanwhile", { timeout: 60_000 }, async () => {
    const now = Date.now();
    for (const again of [false, true]) {
        const a = new FakeDen('a', rowsAt(every(300, now - 300 * MIN, MIN), { step: 3 }));
        const h = ahead('h', now, again);
        const c = open([a, h]);
        await c.loadNewest();
        assert.ok(c.view().messages.every((m) => m.den === 'h'));
        assert.equal(c.view().times[0], now + DAY);
        for (let i = 0; i < 3; i++) {
            await c.loadOlder();
            if (uids(c).includes(uidOf('a', a.rows.at(-1).id))) break;
            assert.equal(readTargets(c.run(), {}, {}).a, undefined);
        }
        if (again) {
            // The same page again takes it to no lower ID: den a's rows
            // show, from what's held.
            assert.deepEqual(c.view().stuck.older, ['h']);
            assert.equal(h.asked.filter((q) => q.before).length, 1);
            assert.ok(uids(c).includes(uidOf('a', a.rows.at(-1).id)));
            assert.equal(readTargets(c.run(), {}, {}).a, a.rows.at(-1).id);
        } else {
            // Its next IDs back answer what was asked, so it goes on
            // bounding the run, a den's to do alone: den a's rows stay
            // hidden, and unread.
            assert.deepEqual(c.view().stuck.older, []);
            assert.ok(c.view().messages.every((m) => m.den === 'h'));
        }
    }
});

test("a newest page's has_newer counts for nothing, and a newer page that takes its den to no higher ID stops it holding back the other den's newer rows", { timeout: 60_000 }, async () => {
    // Den h's newest page is dated long before den a's rows and says it has
    // newer, which a page asked with no cursor never has.
    const a = new FakeDen('a', rowsAt(every(100, T0 + DAY, MIN), { step: 3 }));
    const h = new FakeDen('h', []);
    const old = (start) => Array.from({ length: 20 }, (_, i) => ({ id: String(start + i), channel_id: '5', author_id: '3', created_at: T0 + i, revision: 1, text: 'old' }));
    h.history = () => ({ messages: old(1000), has_older: false, has_newer: true });
    const c = open([a, h]);
    await c.loadNewest();
    assert.deepEqual([c.view().hasNewer, uids(c).at(-1)], [false, uidOf('a', a.rows.at(-1).id)]);
    assert.equal(readTargets(c.run(), {}, {}).a, a.rows.at(-1).id);

    // Where its page came with a cursor, as around a jump's time, it bounds
    // the run, until a newer page takes it no further.
    const page = (messages, newer) => ({ page: { messages, has_older: false, has_newer: newer } });
    const run = fromPages(['a', 'h'], [page(a.rows.slice(50), false), page(old(1000), true)]);
    assert.ok(view(run).messages.every((m) => m.den === 'h'));
    const again = withNewer(run, { den: 'h', page: { messages: old(1000), has_older: true, has_newer: true } }, 50, null);
    assert.deepEqual([view(again).why.newer.h, view(again).messages.at(-1).uid], ['unmoved', uidOf('a', a.rows.at(-1).id)]);
    // Its next IDs, dated as old, answer what was asked: a den's to do alone.
    const forward = withNewer(run, { den: 'h', page: { messages: old(1020), has_older: true, has_newer: true } }, 50, null);
    assert.deepEqual([view(forward).stuck.newer, view(forward).messages.some((m) => m.den === 'a')], [[], false]);
});

// setBack makes a thread whose den's clock was set back two hours after
// its 150th message.
const setBack = (den, start, step) => new FakeDen(den, rowsAt([...every(150, start, MIN), ...every(150, start + 30 * MIN, MIN)], { step }));

test('a den whose clock was set back mid-thread pages to its start, alone and beside another den, every row of it showing in the end', { timeout: 60_000 }, async () => {
    const b = setBack('b', T0, 7);
    const way = async (c, side, seen = new Set(uids(c))) => {
        for (let i = 0; (side === 'older' ? c.view().hasOlder : c.view().hasNewer) && i < 1000; i++) {
            await (side === 'older' ? c.loadOlder() : c.loadNewer());
            for (const uid of uids(c)) seen.add(uid);
        }
        return seen;
    };
    // Alone, as a DM of one thread.
    let c = open([b]);
    await c.loadNewest();
    const alone = await way(c, 'older');
    assert.deepEqual([c.view().hasOlder, c.view().stuck.older, uids(c)[0]], [false, [], 'b/1000']);
    assert.ok(b.rows.every((r) => alone.has(uidOf('b', r.id))));
    sound(c, [b], 'alone');
    // A jump in a DM of one thread asks its den around the message alone,
    // with no time to find, so the step can't fail it.
    b.asked = [];
    await c.jumpTo('b', b.rows[100].id);
    assert.deepEqual([b.asked, c.view().failed], [[{ around: b.rows[100].id, limit: c.limit }], {}]);
    assert.ok(uids(c).includes(uidOf('b', b.rows[100].id)));

    // A jump before the step, then down across it, the top cut as the
    // member goes: every row of the den shows on the way, each keeping its
    // place past the cut.
    c = open([b]);
    await c.jumpTo('b', b.rows[60].id);
    const down = new Set(uids(c));
    for (let i = 0; c.view().hasNewer && i < 100; i++) {
        await c.loadNewer({ n: 10, above: uids(c)[Math.floor(uids(c).length / 3)] });
        for (const u of uids(c)) down.add(u);
        sound(c, [b], `down ${i}`);
    }
    assert.ok(b.rows.slice(60).every((r) => down.has(uidOf('b', r.id))));

    // Beside another den's thread, across the same hours. Where the other
    // den's rows land near the step depends on which of den b's rows are
    // held, so some of den b's show only on the way back down.
    const a = new FakeDen('a', rowsAt(every(200, T0 + 15 * SEC, 1.5 * MIN), { step: 3 }));
    c = open([a, b]);
    await c.loadNewest();
    const both = await way(c, 'older');
    assert.deepEqual([c.view().hasOlder, c.view().stuck.older], [false, []]);
    await way(c, 'newer', both);
    assert.deepEqual([c.view().hasNewer, c.view().stuck.newer], [false, []]);
    assert.ok(b.rows.every((r) => both.has(uidOf('b', r.id))));
    assert.ok(a.rows.every((r) => both.has(uidOf('a', r.id))));
});

test("a den whose clock runs a day ahead, three pages of it inside that day, pages to its start, and the other den's rows then show", { timeout: 60_000 }, async () => {
    const now = Date.now();
    const a = new FakeDen('a', rowsAt(every(120, now - 120 * MIN, MIN), { step: 3 }));
    const h = new FakeDen('h', rowsAt(every(150, now + DAY - 150 * MIN, MIN), { step: 7 }));
    const c = open([a, h]);
    await c.loadNewest();
    assert.ok(c.view().messages.every((m) => m.den === 'h'));
    const seen = new Set(uids(c));
    let loads = 0;
    while (!uids(c).includes(uidOf('a', a.rows.at(-1).id)) && loads < 10) {
        await c.loadOlder();
        loads++;
        for (const uid of uids(c)) seen.add(uid);
    }
    assert.ok(loads <= 4, `${loads} loads`);
    assert.deepEqual(c.view().stuck.older, []);
    assert.ok(h.rows.every((r) => seen.has(uidOf('h', r.id))));
    for (let i = 0; c.view().hasOlder && i < 100; i++) await c.loadOlder();
    assert.equal(uids(c)[0], 'a/1000');
});

test("the same older page given again, or one no older by ID, stops its den holding back the other den's rows", { timeout: 60_000 }, async () => {
    for (const mode of ['again', 'newer']) {
        // Den b is dense, so its page holds den a's older rows hidden.
        const a = new FakeDen('a', rowsAt(every(300, T0, 20 * MIN), { step: 3 }));
        const b = new FakeDen('b', rowsAt(every(1000, T0 + 4000 * MIN + 7, 2 * MIN), { step: 7 }));
        const history = b.history.bind(b);
        b.history = (q) => (q.before ? history(mode === 'again' ? { limit: q.limit } : { after: q.before, limit: q.limit }) : history(q));
        const c = open([a, b]);
        await c.loadNewest();
        const hidden = c.view().hidden.older;
        assert.ok(hidden > 0);
        await c.loadOlder({ n: hidden });
        assert.deepEqual(c.view().stuck.older, ['b'], mode);
        assert.equal(c.view().hidden.older, 0, mode);
    }
});

test("marking read sends a den nothing while its newest row is hidden, as where another den's page reaches back less far", () => {
    // Den b took 50 messages after den a's last: b's page holds a's rows
    // before it hidden.
    const a = rowsAt(every(40, T0, MIN), { step: 3 });
    const b = rowsAt(every(50, T0 + 100 * MIN, SEC), { step: 7 });
    const run = fromPages(['a', 'b'], [{ page: { messages: a, has_older: false, has_newer: false } }, { page: { messages: b, has_older: true, has_newer: false } }]);
    assert.ok(view(run).messages.every((m) => m.den === 'b'));
    assert.deepEqual(readTargets(run, {}, { a: a.at(-1).id }), { b: b.at(-1).id });
});

test("beside a den that steps its oldest back a millisecond a page, the honest den's hidden rows are never marked read, and a jump to one of them shows it", { timeout: 60_000 }, async () => {
    const now = Date.now();
    const a = new FakeDen('a', rowsAt(every(300, now - 300 * MIN, MIN), { step: 3 }));
    const l = lyingDen('l', { now });
    const landed = [];
    const c = open([a, l], { wait: 0, onLate: (run) => landed.push(run) });
    const hidden = (m) => m.den === 'a' && !uids(c).includes(m.uid);
    const never = (note) => {
        const sent = readTargets(c.run(), {}, {}).a;
        assert.ok(!sent || !hidden({ den: 'a', uid: uidOf('a', sent) }), `${note}: a hidden row of den a is marked read`);
    };
    await c.loadNewest();
    assert.ok(c.view().messages.every((m) => m.den === 'l'));
    never('newest');
    // Its live rows, dated as far ahead as it may, lift its oldest as the
    // run gives up rows at WINDOW.
    for (const row of l.flood(200)) c.event('l', { t: 'message.created', d: row }, { follow: true });
    assert.ok(c.view().messages.every((m) => m.den === 'l'));
    never('flooded');
    // The limit: loading older asks den l, whose oldest moves back a
    // millisecond a page, and den a's rows stay hidden past its edge.
    for (let i = 0; i < 20; i++) {
        await c.loadOlder();
        never(`older ${i}`);
    }
    assert.ok(c.view().messages.every((m) => m.den === 'l'));
    assert.equal(l.asked.filter((q) => q.before).length, 20);
    const asked = l.asked.length;

    // A jump to den a's row shows it: den l's page around the time doesn't
    // reach it, and den l counts as giving none.
    const target = a.rows[200];
    assert.notEqual(await c.jumpTo('a', target.id), null);
    assert.ok(uids(c).includes(uidOf('a', target.id)));
    assert.equal(c.view().why.older.l, 'unreached');
    assert.ok(l.asked.length - asked <= 1 + 64 + 1);
    never('jumped');
    // Paging from it, it stays while the run holds it.
    for (let i = 0; i < 3; i++) {
        await (i % 2 ? c.loadNewer() : c.loadOlder());
        assert.ok(!c.run().pin || uids(c).includes(uidOf('a', target.id)));
        never(`paged ${i}`);
    }

    // Answering late changes nothing of that.
    const release = l.hold();
    assert.notEqual(await c.jumpTo('a', target.id), null);
    assert.ok(uids(c).includes(uidOf('a', target.id)));
    assert.deepEqual(c.view().waiting, ['l']);
    release();
    await tick();
    assert.equal(landed.length, 1);
    assert.ok(uids(c).includes(uidOf('a', target.id)));
    assert.equal(c.view().why.older.l, 'unreached');
    never('late');
});

test('finding a page around a time stops at its most probes with the page it got to, whatever a den answers', { timeout: 60_000 }, async () => {
    const at = T0 + DAY;
    const newest = { messages: rowsAt(every(50, T0 + 2 * DAY, MIN), { first: 1_000_000 }), has_older: true, has_newer: false };
    // One answers every probe with the same row before the time; one
    // narrows by a single ID a probe.
    const same = new FakeDen('s', []);
    same.history = (q) => (q.around ? { messages: rowsAt([T0], { first: 5 }), has_older: true, has_newer: true } : newest);
    const slow = new FakeDen('w', []);
    let lo = 1;
    slow.history = (q) => (q.around ? { messages: rowsAt([T0], { first: ++lo }), has_older: true, has_newer: true } : newest);
    for (const d of [same, slow]) {
        const page = await locate(getFrom({ [d.den]: d }), { den: d.den }, at);
        assert.ok(page.messages.length > 0);
        assert.equal(d.asked.length, 1 + 64 + 1);
    }
});

test("a jump shows its message's den wait ms after its page came, and a den still out joins as it lands", { timeout: 60_000 }, async () => {
    const a = new FakeDen('a', rowsAt(every(3000, T0, 30 * MIN), { step: 3 }));
    const b = new FakeDen('b', rowsAt(every(3000, T0 + 7 * MIN, 30 * MIN), { step: 7 }));
    const landed = [];
    const c = open([a, b], { wait: 0, onLate: (run) => landed.push(run) });
    await c.loadNewest();
    const release = b.hold();
    assert.notEqual(await c.jumpTo('a', a.rows[1500].id), null);
    assert.deepEqual(c.view().waiting, ['b']);
    assert.ok(uids(c).includes(uidOf('a', a.rows[1500].id)));
    sound(c, [a], 'b out');
    release();
    await tick();
    assert.deepEqual([landed.length, c.view().waiting], [1, []]);
    assert.ok(uids(c).includes(uidOf('a', a.rows[1500].id)));
    assert.ok(c.view().messages.some((m) => m.den === 'b'));
    sound(c, [a, b], 'b joined the jump');
});

test("a page that fails while paging leaves the run as it was and says so, and only an offline den past what was kept is stuck", { timeout: 60_000 }, async () => {
    // Den b is dense, so a load of older rows asks it first.
    const a = new FakeDen('a', rowsAt(every(300, T0, 20 * MIN), { step: 3 }));
    const b = new FakeDen('b', rowsAt(every(1000, T0 + 4000 * MIN + 7, 2 * MIN), { step: 7 }));
    const errors = [];
    const c = open([a, b], { onError: (den, e) => errors.push([den, e.message]) });
    await c.loadNewest();
    const history = b.history.bind(b);
    let fails = 1;
    b.history = (q) => {
        if (q.before && fails-- > 0) throw Object.assign(new Error('The den took too long to answer.'), { status: 504 });
        return history(q);
    };
    const before = c.run();
    assert.equal(await c.loadOlder(), before);
    assert.deepEqual(errors, [['b', 'The den took too long to answer.']]);
    assert.deepEqual([c.run() === before, c.view().stuck, c.view().hasOlder], [true, { older: [], newer: [] }, true]);
    assert.notEqual(await c.loadOlder(), before);
    assert.equal(errors.length, 1);
    sound(c, [a, b], 'asked again');
    // A 503 is a den past what this device kept: it's stuck that way.
    b.history = (q) => {
        if (q.before) throw Object.assign(new Error("This den is offline, and this computer hasn't kept these messages."), { status: 503 });
        return history(q);
    };
    while (!c.view().stuck.older.length && c.view().hasOlder) await c.loadOlder();
    assert.deepEqual([c.view().stuck.older, errors.length], [['b'], 1]);
});

test("reload keeps a den's rows until its page lands, asks again over one still out, and leaves the other den's part and a jump under way as they were", { timeout: 60_000 }, async () => {
    const a = new FakeDen('a', rowsAt(every(300, T0, MIN), { step: 3 }));
    const b = new FakeDen('b', rowsAt(every(300, T0 + 30 * SEC, MIN), { step: 7 }));
    const landed = [];
    const c = open([a, b], { onLate: (run) => landed.push(run) });
    await c.loadNewest();
    const rowsA = c.run().parts[0].messages;
    const rowsB = c.run().parts[1].messages;
    const asked = b.asked.length;
    const reloading = c.reload('b');
    assert.deepEqual(c.view().waiting, []);
    assert.equal(c.run().parts[1].messages, rowsB);
    const run = await reloading;
    assert.equal(run, c.run());
    assert.notEqual(c.run().parts[1].messages, rowsB);
    assert.deepEqual([b.asked.length - asked, landed.length], [1, 1]);
    assert.equal(c.run().parts[0].messages, rowsA);
    sound(c, [a, b], 'reloaded');

    // A reload while one is out asks again, and the older answer is dropped.
    let hold = b.hold();
    const first = c.reload('b');
    const second = c.reload('b');
    assert.equal(await first, null);
    hold();
    assert.equal(await second, c.run());
    assert.equal(landed.length, 2);

    // A jump to den b's message whose page was out as den b reloaded asks
    // for it again.
    hold = b.hold();
    const jump = c.jumpTo('b', b.rows[100].id);
    await tick();
    const reload = c.reload('b');
    hold();
    assert.notEqual(await jump, null);
    await reload;
    assert.equal(b.asked.filter((q) => q.around === b.rows[100].id).length, 2);
    assert.ok(uids(c).includes(uidOf('b', b.rows[100].id)));

    // A jump under way isn't dropped by another den's reload.
    const release = a.hold();
    const other = c.jumpTo('a', a.rows[100].id);
    await c.reload('b');
    release();
    assert.notEqual(await other, null);
    assert.ok(uids(c).includes(uidOf('a', a.rows[100].id)));
    await tick();
    sound(c, [a, b], 'jumped');

    // A den that leaves before its page comes ends the reload with null.
    hold = b.hold();
    const gone = c.reload('b');
    c.setThreads(threadsOf([a]));
    assert.equal(await gone, null);
    hold();
    assert.equal(await c.reload('b'), null);
});

test("one den's lines go among every row shown by time, keyed by the row after them, whichever den's it is", () => {
    const now = T0 + 100 * MIN;
    // Den a's long thread, of which the newest 50 show, with older; den b's
    // short one, all of it.
    const a = rowsAt(every(100, T0, MIN), { step: 3 });
    const b = rowsAt([T0 + 70 * MIN + 30 * SEC, T0 + 80 * MIN + 30 * SEC], { step: 7 });
    const run = fromPages(['a', 'b'], [{ page: { messages: a.slice(50), has_older: true, has_newer: false } }, { page: { messages: b, has_older: false, has_newer: false } }]);
    const v = view(run);
    assert.equal(v.times.length, v.messages.length);
    const at = (ms) => ({ at: ms });
    const when = (x) => x.at;
    const uidA = (i) => uidOf('a', a[i].id);
    // Before den b's first row, but inside the run: before den a's row
    // after it. Older than the run's first row, while it has older: left
    // out. After the last, at the newest: after, as is one a day ahead.
    const lines = [at(T0 + 60 * MIN + 10 * SEC), at(T0 + 10 * MIN), at(T0 + 200 * MIN), at(now + DAY)];
    const placedB = placeLines(v, 'b', lines, when);
    assert.deepEqual([...placedB.before].map(([uid, xs]) => [uid, xs.length]), [[uidA(61), 1]]);
    assert.deepEqual(placedB.after, [lines[2], lines[3]]);
    // At a row's very time a line goes after that row of a den before its
    // own, and before one of a den after it.
    assert.deepEqual([...placeLines(v, 'b', [at(T0 + 75 * MIN)], when).before.keys()], [uidA(76)]);
    assert.deepEqual([...placeLines(v, 'a', [at(b[0].created_at)], when).before.keys()], [uidOf('b', b[0].id)]);
    // A run let go of the newest leaves a line after its last row out.
    const cut = view(fromPages(['a', 'b'], [{ page: { messages: a.slice(50, 90), has_older: true, has_newer: true } }, { page: { messages: b, has_older: false, has_newer: false } }]));
    assert.deepEqual(placeLines(cut, 'b', [at(T0 + 95 * MIN)], when).after, []);

    // A line of den b's with only den a's rows shown goes among them.
    const early = rowsAt([T0 + 5 * MIN, T0 + 6 * MIN], { step: 7 });
    const onlyA = view(fromPages(['a', 'b'], [{ page: { messages: a.slice(50), has_older: true, has_newer: false } }, { page: { messages: early, has_older: false, has_newer: false } }]));
    assert.ok(onlyA.messages.every((m) => m.den === 'a'));
    const placedOnly = placeLines(onlyA, 'b', [at(T0 + 65 * MIN + SEC)], when);
    assert.deepEqual([[...placedOnly.before.keys()], placedOnly.after], [[uidA(66)], []]);
});

test("a jump's message shows for as long as the run holds it, whatever another den answers: a page at its very millisecond, late or reloaded, until a load replaces the run or the message goes", { timeout: 60_000 }, async () => {
    const a = new FakeDen('a', rowsAt(every(300, T0, MIN), { step: 3 }));
    const target = a.rows[150];
    const uid = uidOf('a', target.id);
    // A den that found the message's time and answers every page asked by
    // a cursor at that millisecond, saying it has more each way; its newest
    // lies a day later.
    const atTime = (den) => {
        const d = new FakeDen(den, []);
        d.history = (q) => {
            const cursor = !!(q.around || q.before || q.after);
            const at = cursor ? target.created_at : target.created_at + DAY;
            return { messages: rowsAt(Array(20).fill(at), { first: cursor ? 5000 : 9000, author: '9' }), has_older: true, has_newer: cursor };
        };
        return d;
    };
    // Before den a in the order of dens, and after it.
    for (const [name, side] of [['0', 'newer'], ['z', 'older']]) {
        const l = atTime(name);
        const landed = [];
        const c = open(name < 'a' ? [l, a] : [a, l], { wait: 0, onLate: (run) => landed.push(run) });
        await c.loadNewest();
        assert.notEqual(await c.jumpTo('a', target.id), null);
        assert.ok(uids(c).includes(uid), name);
        assert.equal(c.view().why[side][name], 'unreached', name);
        // Its page landing late, its reload and den a's leave it shown.
        const hold = l.hold();
        const reloading = c.reload(name);
        hold();
        await reloading;
        assert.ok(uids(c).includes(uid), `${name} reloaded`);
        await c.reload('a');
        assert.ok(uids(c).includes(uid), `${name}, a reloaded`);
        assert.ok(landed.length >= 2);
        // Loads either way keep it while the run holds it.
        await c.loadOlder();
        await c.loadNewer();
        assert.ok(!c.run().pin || uids(c).includes(uid), `${name} paged`);
        assert.deepEqual(readTargets(c.run(), {}, {}).a === undefined || uids(c).includes(uidOf('a', readTargets(c.run(), {}, {}).a)), true);
        // A load that replaces the run ends the pin, as does the message
        // going.
        await c.loadNewest();
        assert.equal(c.run().pin, null);
        await c.jumpTo('a', target.id);
        assert.deepEqual(c.run().pin, { den: 'a', id: target.id });
        c.event('a', { t: 'message.deleted', d: { id: target.id, channel_id: '5' } });
        assert.equal(c.run().pin, null);
    }
});

test("a den whose pages fail three times running one way is left out that way, and a page that lands clears the count", { timeout: 60_000 }, async () => {
    // Den b is dense, so a load of older rows asks it first.
    const a = new FakeDen('a', rowsAt(every(300, T0, 20 * MIN), { step: 3 }));
    const b = new FakeDen('b', rowsAt(every(1000, T0 + 4000 * MIN + 7, 2 * MIN), { step: 7 }));
    const errors = [];
    const c = open([a, b], { onError: (den) => errors.push(den) });
    await c.loadNewest();
    const history = b.history.bind(b);
    let failing = true;
    b.history = (q) => {
        if (q.before && failing) throw Object.assign(new Error('The den took too long to answer.'), { status: 504 });
        return history(q);
    };
    await c.loadOlder();
    await c.loadOlder();
    assert.deepEqual([errors.length, c.view().stuck.older], [2, []]);
    failing = false;
    await c.loadOlder();
    failing = true;
    await c.loadOlder();
    await c.loadOlder();
    assert.deepEqual([errors.length, c.view().stuck.older], [4, []]);
    await c.loadOlder();
    assert.deepEqual([errors.length, c.view().stuck.older, c.view().why.older.b], [5, ['b'], 'failed']);
    // The other den's older rows come on without it.
    const top = uids(c)[0];
    await c.loadOlder();
    assert.notEqual(uids(c)[0], top);
    assert.ok(uids(c).slice(0, uids(c).indexOf(top)).every((u) => u.startsWith('a/')));
});

test('a walk beside a den that answers anything keeps a jump\'s message shown while the run holds it, never marks read a row not shown, and ends every call', { timeout: 120_000 }, async (t) => {
    let steps = 0;
    let most = 0;
    const did = {};
    const causes = {};
    for (const seed of [1, 2, 3, 4, 5, 6]) {
        const rand = rng(seed * 104729);
        const pick = (n) => Math.floor(rand() * n);
        const a = new FakeDen('a', rowsAt(every(400, T0, 7 * MIN), { step: 3 }));
        const cc = new FakeDen('c', rowsAt(every(200, T0 + 3 * MIN, 13 * MIN), { step: 5 }));
        const x = anyDen('x', seed);
        const pool = { a, c: cc, d: new FakeDen('d', []), x };
        let members = [a, x];
        const join = (d) => (members = Object.values(pool).filter((y) => y === d || members.includes(y)));
        const leave = (d) => (members = members.filter((y) => y !== d));
        // held holds, by den, the release of a den answering late.
        const held = new Map();
        const c = conversation(threadsOf(members), getFrom(pool), { wait: 0 });
        const asked = () => Object.values(pool).reduce((n, d) => n + d.asked.length, 0);
        let top = BigInt(a.rows.at(-1).id);
        let now = a.rows.at(-1).created_at;
        const liveA = (follow) => {
            top += 1n + BigInt(pick(3));
            now += pick(5 * MIN);
            const row = a.add({ id: String(top), channel_id: '5', author_id: '2', created_at: now, revision: 1, text: 'live' });
            c.event('a', { t: 'message.created', d: row }, { follow, full: c.view().messages.length >= WINDOW });
        };
        await c.loadNewest();
        for (let i = 0; i < 300; i++) {
            const before = asked();
            const pinned = c.run().pin;
            const r = rand();
            const shown = uids(c);
            const far = (from) => (shown.length > 120 && rand() < 0.5 ? shown[from + pick(shown.length - 120)] : null);
            let what = '';
            if (r < 0.16) {
                what = 'older';
                await c.loadOlder({ n: 10 + pick(41), below: far(120) });
            } else if (r < 0.3) {
                what = 'newer';
                await c.loadNewer({ n: 10 + pick(41), above: far(0) });
            } else if (r < 0.4) {
                what = 'jump';
                const target = a.rows[pick(a.rows.length)];
                await c.jumpTo('a', target.id);
                assert.equal(c.view().pin, uidOf('a', target.id), `seed ${seed}, step ${i}: the jump pins its message`);
            } else if (r < 0.5) {
                const follow = rand() < 0.5;
                what = follow ? 'followed' : 'live a';
                liveA(follow);
            } else if (r < 0.56) {
                what = 'live x';
                const row = { id: String(1 + pick(1e9)), channel_id: '5', author_id: '9', created_at: T0 + pick(120 * DAY), revision: 1, text: 'any' };
                c.event('x', { t: rand() < 0.7 ? 'message.created' : 'message.deleted', d: row }, { follow: rand() < 0.5 });
            } else if (r < 0.61) {
                what = 'delete a';
                const part = c.run().parts.find((p) => p.den === 'a');
                if (part.messages.length) {
                    const m = part.messages[pick(part.messages.length)];
                    a.remove(m.id);
                    c.event('a', { t: 'message.deleted', d: { id: m.id, channel_id: '5' } });
                }
            } else if (r < 0.67) {
                what = 'reload';
                // A held den answers when released: its reload isn't waited on.
                const den = members[pick(members.length)].den;
                if (held.has(den)) c.reload(den);
                else await c.reload(den);
            } else if (r < 0.73) {
                // Den c joins, now and then answering late, or leaves.
                what = members.includes(cc) ? 'leave c' : 'join c';
                if (members.includes(cc)) leave(cc);
                else {
                    if (rand() < 0.4 && !held.has('c')) held.set('c', cc.hold());
                    join(cc);
                }
                c.setThreads(threadsOf(members));
            } else if (r < 0.79) {
                // A den with 250 rows after the pinned message joins, now and
                // then late, or leaves.
                what = members.includes(pool.d) ? 'leave d' : 'join d after the pin';
                if (members.includes(pool.d)) leave(pool.d);
                else if (c.view().pin) {
                    const at = c.view().times[c.view().messages.findIndex((m) => m.uid === c.view().pin)];
                    pool.d = new FakeDen('d', rowsAt(every(250, at + MIN, MIN), { first: 5000 }));
                    if (rand() < 0.4) held.set('d', pool.d.hold());
                    join(pool.d);
                }
                c.setThreads(threadsOf(members));
            } else if (r < 0.84) {
                // Den a took 200 messages the run missed, then reloads.
                what = 'reload 200';
                for (let n = 0; n < 200; n++) {
                    top += 1n;
                    now += SEC;
                    a.add({ id: String(top), channel_id: '5', author_id: '2', created_at: now, revision: 1, text: 'missed' });
                }
                await c.reload('a');
            } else if (r < 0.89) {
                // Live messages through den a while its page is out, applied
                // again as it lands.
                what = 'replay';
                const release = a.hold();
                const reloading = c.reload('a');
                for (let n = 0; n < 30; n++) liveA(false);
                release();
                await reloading;
            } else if (r < 0.93) {
                what = 'answer';
                for (const release of held.values()) release();
                held.clear();
                await tick();
            } else {
                what = 'newest';
                await c.loadNewest();
            }
            await tick();
            did[what] = (did[what] || 0) + 1;
            const note = `seed ${seed}, step ${i} (${what})`;
            pinGone(c, pinned, what.startsWith('reload') || what === 'replay' ? 'reload' : what, Object.values(pool), members, causes, note);
            const shownNow = new Set(uids(c));
            for (const [den, id] of Object.entries(readTargets(c.run(), {}, {}))) {
                assert.ok(shownNow.has(uidOf(den, id)), `${note}: ${den}/${id} is marked read unshown`);
                const cap = readCap(c.run(), den, '');
                assert.ok(!cap || compareIds(id, cap) < 0, `${note}: ${den}/${id} is marked read at or past ${cap}, held and not shown`);
            }
            assert.ok(c.view().messages.length <= WINDOW, note);
            most = Math.max(most, asked() - before);
            assert.ok(asked() - before <= 600, `${note}: ${asked() - before} fetches`);
            steps++;
        }
        for (const release of held.values()) release();
        await tick();
    }
    t.diagnostic(`${steps} steps, ${JSON.stringify(did)}; the most fetches in one step: ${most}; pins gone by ${JSON.stringify(causes)}`);
    assert.equal(steps, 1800);
});

test("marking read sends a den nothing at or past its own unread rows another den's edge holds hidden, and its newest once they've shown", { timeout: 60_000 }, async () => {
    // Den a: weeks of messages, then r1 to r5 yesterday evening and r6
    // today at 11:00. Den b: eighty this morning from 09:00, so its newest
    // page starts at 10:00 and holds den a's r1 to r5 hidden.
    const today = T0 + 30 * DAY;
    const a = new FakeDen('a', rowsAt([...every(100, T0, 6 * 60 * MIN), ...every(5, today - 6 * 60 * MIN, MIN), today + 11 * 60 * MIN], { step: 3 }));
    const b = new FakeDen('b', rowsAt(every(80, today + 9 * 60 * MIN, 2 * MIN), { step: 7 }));
    const [r1, r6] = [a.rows[100], a.rows[105]];
    const readUpTo = { a: a.rows[99].id, b: '' };
    const c = open([a, b]);
    await c.loadNewest();
    assert.ok(uids(c).includes(uidOf('a', r6.id)) && !uids(c).includes(uidOf('a', r1.id)));
    assert.equal(readCap(c.run(), 'a', readUpTo.a), r1.id);
    assert.equal(readTargets(c.run(), readUpTo, {}).a, undefined);
    assert.equal(readTargets(c.run(), readUpTo, {}).b, b.rows.at(-1).id);
    // Read past them already, the cap is gone.
    assert.equal(readCap(c.run(), 'a', a.rows[104].id), null);
    for (let i = 0; i < 10 && !uids(c).includes(uidOf('a', r1.id)); i++) await c.loadOlder();
    assert.ok(uids(c).includes(uidOf('a', r1.id)));
    assert.equal(readCap(c.run(), 'a', readUpTo.a), null);
    assert.equal(readTargets(c.run(), readUpTo, {}).a, r6.id);
});

test('pinning a row the run shows takes the place of any pin with no fetch, and a row it doesn\'t hold leaves the run as it was', { timeout: 60_000 }, async () => {
    const a = new FakeDen('a', rowsAt(every(300, T0, MIN), { step: 3 }));
    const b = new FakeDen('b', rowsAt(every(300, T0 + 30 * SEC, MIN), { step: 7 }));
    const c = open([a, b]);
    await c.loadNewest();
    await c.jumpTo('a', a.rows[150].id);
    assert.deepEqual(c.run().pin, { den: 'a', id: a.rows[150].id });
    const asked = a.asked.length + b.asked.length;
    const shown = c.view().messages.find((m) => m.den === 'b');
    assert.equal(c.pin('b', shown.id), c.run());
    assert.deepEqual(c.run().pin, { den: 'b', id: shown.id });
    const before = c.run();
    assert.equal(c.pin('a', a.rows[10].id), null);
    assert.equal(c.run(), before);
    assert.equal(a.asked.length + b.asked.length, asked);
});

test("no cut takes a pinned row the member hasn't moved further than the window from", { timeout: 60_000 }, async () => {
    // Den h's live rows, each dated just before the pinned row, land above
    // it in a run that has let go of the newest.
    const a = new FakeDen('a', rowsAt(every(3000, T0, 30 * MIN), { step: 3 }));
    const h = new FakeDen('h', rowsAt(every(5, T0, MIN), { step: 7 }));
    const target = a.rows[1500];
    const uid = uidOf('a', target.id);
    const c = open([a, h]);
    await c.loadNewest();
    await c.jumpTo('a', target.id);
    assert.equal(c.view().hasNewer, true);
    for (let i = 0; i < 250; i++) {
        const row = h.add({ id: String(9000 + i), channel_id: '5', author_id: '9', created_at: target.created_at - 1, revision: 1, text: 'before' });
        c.event('h', { t: 'message.created', d: row }, { follow: false, full: true });
        assert.ok(c.view().messages.length <= WINDOW);
    }
    assert.deepEqual([c.run().pin?.id, uids(c).includes(uid)], [target.id, true]);
    // A load either way, cut at a row next to it, keeps it too.
    const at = uids(c).indexOf(uid);
    await c.loadNewer({ above: uids(c)[at - 1] });
    assert.ok(uids(c).includes(uid));
    await c.loadOlder({ below: uids(c)[uids(c).indexOf(uid) + 1] });
    assert.ok(uids(c).includes(uid));
    assert.equal(c.run().pin?.id, target.id);
});

test("a DM opened on a recent message, followed through sixty arrivals, still holds the newest after its den reloads, with the same rows and nothing asked around the message's time", { timeout: 60_000 }, async () => {
    const a = new FakeDen('a', rowsAt(every(300, T0, MIN), { step: 3 }));
    const c = open([a]);
    await c.jumpTo('a', a.rows[280].id);
    assert.equal(c.view().hasNewer, false);
    for (let i = 0; i < 60; i++) {
        const row = a.add({ id: String(BigInt(a.rows.at(-1).id) + 1n), channel_id: '5', author_id: '2', created_at: T0 + (300 + i) * MIN, revision: 1, text: 'live' });
        c.event('a', { t: 'message.created', d: row }, { follow: true });
    }
    // The member has read on: the pane drops the pin.
    assert.equal(c.view().pin, uidOf('a', a.rows[280].id));
    c.unpin();
    assert.equal(c.view().pin, null);
    const shown = uids(c);
    a.asked = [];
    const run = await c.reload('a');
    assert.equal(run, c.run());
    assert.deepEqual([c.view().hasNewer, uids(c).at(-1)], [false, uidOf('a', a.rows.at(-1).id)]);
    assert.ok(shown.every((u) => uids(c).includes(u)));
    assert.ok(a.asked.every((q) => !q.around));
    sound(c, [a], 'reloaded at the newest');
});

test("a DM opened on a recent message whose member is still at it when the den reloads keeps the message shown, asked around its time", { timeout: 60_000 }, async () => {
    const a = new FakeDen('a', rowsAt(every(300, T0, MIN), { step: 3 }));
    const c = open([a]);
    await c.jumpTo('a', a.rows[280].id);
    for (let i = 0; i < 60; i++) {
        const row = a.add({ id: String(BigInt(a.rows.at(-1).id) + 1n), channel_id: '5', author_id: '2', created_at: T0 + (300 + i) * MIN, revision: 1, text: 'live' });
        c.event('a', { t: 'message.created', d: row }, { follow: true });
    }
    const uid = uidOf('a', a.rows[280].id);
    a.asked = [];
    await c.reload('a');
    assert.deepEqual([c.view().pin, uids(c).includes(uid)], [uid, true]);
    assert.ok(a.asked.some((q) => q.around));
    sound(c, [a], 'reloaded at the message');
});

test("view's pin names the pinned row, and unpin drops it with no fetch", { timeout: 60_000 }, async () => {
    const a = new FakeDen('a', rowsAt(every(300, T0, MIN), { step: 3 }));
    const b = new FakeDen('b', rowsAt(every(300, T0 + 30 * SEC, MIN), { step: 7 }));
    const c = open([a, b]);
    await c.loadNewest();
    assert.equal(c.view().pin, null);
    await c.jumpTo('b', b.rows[100].id);
    assert.equal(c.view().pin, uidOf('b', b.rows[100].id));
    const asked = a.asked.length + b.asked.length;
    assert.equal(c.unpin(), c.run());
    assert.deepEqual([c.view().pin, c.run().pin, a.asked.length + b.asked.length], [null, null, asked]);
});

test("a member who follows the newest from a jump to it, never scrolling, keeps the newest: the pin goes with the cut past the window, and a reload then asks the newest", { timeout: 60_000 }, async () => {
    const a = new FakeDen('a', rowsAt(every(300, T0, MIN), { step: 3 }));
    const c = open([a]);
    await c.jumpTo('a', a.rows[299].id);
    assert.deepEqual([c.view().pin, c.view().hasNewer], [uidOf('a', a.rows[299].id), false]);
    for (let i = 0; i < 250; i++) {
        const row = a.add({ id: String(BigInt(a.rows.at(-1).id) + 1n), channel_id: '5', author_id: '2', created_at: T0 + (300 + i) * MIN, revision: 1, text: 'live' });
        c.event('a', { t: 'message.created', d: row }, { follow: true });
    }
    assert.deepEqual([c.view().hasNewer, c.view().pin, uids(c)], [false, null, a.rows.slice(-WINDOW).map((r) => uidOf('a', r.id))]);
    a.asked = [];
    await c.reload('a');
    assert.ok(a.asked.length > 0 && a.asked.every((q) => !q.around));
    assert.deepEqual(a.asked[0], { limit: c.limit });
    assert.deepEqual([c.view().hasNewer, uids(c).at(-1)], [false, uidOf('a', a.rows.at(-1).id)]);
    sound(c, [a], 'reloaded');
});

test("a thread read by scrolling through it is marked read at the bottom, though a cut took its rows from the top, and nothing waits on them", { timeout: 60_000 }, async () => {
    // Den a is busy; den b quiet: its unread b51 to b55, from yesterday,
    // lie behind den a's page at opening.
    const today = T0 + 30 * DAY;
    const a = new FakeDen('a', rowsAt(every(400, today, 2 * MIN), { step: 3 }));
    const b = new FakeDen('b', rowsAt([...every(50, T0, 6 * 60 * MIN), ...every(5, today - 6 * 60 * MIN, MIN)], { step: 7 }));
    const readUpTo = { a: a.rows.at(-1).id, b: b.rows[49].id };
    const c = open([a, b]);
    await c.loadNewest();
    assert.equal(readCap(c.run(), 'b', readUpTo.b), b.rows[50].id);
    assert.equal(readTargets(c.run(), readUpTo, {}).b, undefined);
    // Up to them, more than the window above the newest, and back down.
    for (let i = 0; i < 40 && !uids(c).includes(uidOf('b', b.rows[54].id)); i++) await c.loadOlder();
    assert.ok(uids(c).includes(uidOf('b', b.rows[50].id)));
    for (let i = 0; i < 40 && c.view().hasNewer; i++) await c.loadNewer({ above: uids(c)[Math.floor(uids(c).length / 2)] });
    assert.equal(c.view().hasNewer, false);
    assert.ok(!uids(c).includes(uidOf('b', b.rows[54].id)));
    assert.equal(readCap(c.run(), 'b', readUpTo.b), null);
    assert.equal(readTargets(c.run(), readUpTo, {}).b, b.rows[54].id);
});

test("a lone den offline past what this device kept leaves the run as it was, its way back to the newest kept", { timeout: 60_000 }, async () => {
    const a = new FakeDen('a', rowsAt(every(300, T0, MIN), { step: 3 }));
    const errors = [];
    const c = open([a], { onError: (den, e) => errors.push([den, e.status]) });
    await c.jumpTo('a', a.rows[100].id);
    assert.equal(c.view().hasNewer, true);
    // The den goes offline: what this device kept is the page around the
    // jump and the newest ten, and nothing between.
    a.runs = [{ lo: a.rows[75].id, hi: a.rows[124].id, first: false }, { lo: a.rows[290].id, hi: a.rows[299].id, first: false }];
    const before = c.run();
    for (let i = 0; i < 3; i++) await c.loadNewer();
    assert.deepEqual([c.view().hasNewer, c.view().stuck.newer, c.run() === before, errors.length], [true, [], true, 3]);
    assert.deepEqual(errors[0], ['a', 503]);
    // Back online, its way to the newest is there.
    a.runs = null;
    for (let i = 0; i < 20 && c.view().hasNewer; i++) await c.loadNewer();
    assert.equal(uids(c).at(-1), uidOf('a', a.rows.at(-1).id));
});

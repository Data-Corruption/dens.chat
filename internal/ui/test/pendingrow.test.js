// A message waiting to go, in a channel's pane and a conversation's: it's
// drawn as its row will be once sent, a run's later line or its first,
// Compact's line in Compact, a reply with its quote, so only its dimness
// changes as the den answers; one that failed keeps its text with Not
// sent, Retry and Discard.

import { button, click, findAll, has, settle, until } from './page.js';
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { channel, conversation, fresh, loaded, posts, root, row, rowOf, send, serveDen, shown, write } from './listpane.js';
import { DENSITY_COMPACT, DENSITY_DEFAULT, setDensity } from '../src/appearance/density.js';
import { asSent, continues } from '../src/chat/messagelist.js';

afterEach(async () => {
    setDensity(DENSITY_DEFAULT);
    await fresh();
});

const waiting = () => root.find(has('data-pending'));
const picture = (n) => !!n.find((x) => x.attributes['aria-label'] === "Me's profile");
const days = () => findAll(root, (n) => /\bdivider my-1\b/.test(n.attributes.class || '')).length;

// shape is what a row takes room by: its elements and their classes, in
// order, without their words. A sent row's bar hovers over it and takes
// none, the dimness is what a waiting row has over a sent one, and what
// only a screen reader hears has no box.
function shape(n, top = true) {
    if (n.nodeType !== 1) return null;
    const classes = (n.attributes.class || '').split(/\s+/).filter((c) => c && !(top && c === 'opacity-60')).join(' ');
    if (/\bsr-only\b/.test(classes) || (!top && n.find(has('data-message-bar')))) return null;
    return [n.localName, classes, n.childNodes.map((c) => shape(c, false)).filter(Boolean)];
}

// sendHeld sends text with the den's answer held, and gives the row that
// waits and what lets the answer go.
async function sendHeld(text) {
    let release;
    posts.hold = new Promise((resolve) => {
        release = resolve;
    });
    await write(text);
    send();
    await until(() => !!waiting(), 'the row waiting');
    return { row: waiting(), release };
}

const PANES = [['a channel', channel], ['a conversation', conversation]];
const mine = { author_id: '1', text: 'mine before' };

for (const [name, open] of PANES) {
    for (const density of [DENSITY_DEFAULT, DENSITY_COMPACT]) {
        for (const run of ['continuing', 'starting']) {
            test(`${name}, ${density}: a message ${run} the member's run waits in the shape it's sent in`, async () => {
                setDensity(density);
                serveDen('a', [row(1001, Date.now(), run === 'continuing' ? mine : {})]);
                open();
                await loaded(1);
                const held = await sendHeld('one more');
                const drawn = shape(held.row);
                assert.match(held.row.textContent, /one more/);
                assert.match(held.row.attributes.class, /\bopacity-60\b/, 'dimmed while it waits');
                assert.equal('data-id' in held.row.attributes || 'data-uid' in held.row.attributes, false, 'no row of the list yet');
                assert.equal('data-line' in held.row.attributes, density === DENSITY_COMPACT);
                // A line under the member's own run has no head; one that starts
                // a run has their picture, and Compact's line never.
                assert.equal(picture(held.row), density === DENSITY_DEFAULT && run === 'starting');
                held.release();
                await until(() => !!rowOf(1002), 'the row sent');
                await settle(20);
                assert.equal(waiting(), null);
                assert.equal(/\bopacity-60\b/.test(rowOf(1002).attributes.class), false);
                assert.deepEqual(shape(rowOf(1002)), drawn);
            });
        }
    }

    test(`${name}: a reply waits under its quote, and a place's first message under its day`, async () => {
        serveDen('a', [row(1001, Date.now(), { text: 'the original' })]);
        open();
        await loaded(1);
        click(rowOf(1001).find(has('data-reply-button')));
        await settle(20);
        const held = await sendHeld('an answer');
        const drawn = shape(held.row);
        assert.match(held.row.textContent, /the original/, 'the quote, over the answer');
        held.release();
        await until(() => !!rowOf(1002), 'the reply sent');
        await settle(20);
        assert.deepEqual(shape(rowOf(1002)), drawn);

        await fresh();
        serveDen('a', []);
        open();
        await until(() => root.textContent.includes('This is the start of'), 'the empty place');
        assert.equal(days(), 0);
        const first = await sendHeld('first words');
        assert.equal(days(), 1, "the day's line stands over the row that waits");
        first.release();
        await until(() => shown().length === 1, 'the first message sent');
        await settle(20);
        assert.equal(days(), 1);
    });

    test(`${name}: a message that didn't go keeps its text, says Not sent, and goes again or is discarded`, async () => {
        serveDen('a', [row(1001, Date.now(), mine)]);
        open();
        await loaded(1);
        posts.refuse = 'This den is offline.';
        await write('never mind');
        send();
        await until(() => /Not sent/.test(waiting()?.textContent || ''), 'the row that failed');
        const failed = waiting();
        assert.match(failed.textContent, /never mind/);
        assert.match(failed.textContent, /This den is offline\./);
        assert.ok(failed.find(button('Retry')) && failed.find(button('Discard')));
        // A message sent after it waits as the run's next line, not under
        // the one that failed, which is no row to come.
        posts.refuse = '';
        const held = await sendHeld('and then');
        const rows = findAll(root, has('data-pending'));
        assert.equal(rows.length, 2);
        assert.equal(picture(rows[1]), false, "it continues the member's run");
        held.release();
        await until(() => !!rowOf(1002), 'the second sent');
        click(waiting().find(button('Retry')));
        await until(() => !!rowOf(1003), 'the first sent again');
        assert.equal(waiting(), null);
        assert.match(rowOf(1003).textContent, /never mind/);

        posts.refuse = 'This den is offline.';
        await write('drop me');
        send();
        await until(() => /Not sent/.test(waiting()?.textContent || ''), 'another that failed');
        click(waiting().find(button('Discard')));
        await settle(20);
        assert.equal(waiting(), null);
        assert.equal(/drop me/.test(root.textContent), false);
    });
}

// titles are the times a row shows, as its elements' titles say them.
function titles(n, out = []) {
    if (n.attributes?.title) out.push(n.attributes.title);
    (n.childNodes || []).forEach((c) => titles(c, out));
    return out;
}
// said is a time as a row's title says it, to the second.
const said = (at) => new Date(at).toLocaleString();

test("in a conversation of two dens a message waiting to go takes no time from the other den's row over it, and is never before its own den's last", async () => {
    const MIN = 60 * 1000;
    // Compact's line carries each row's time.
    setDensity(DENSITY_COMPACT);
    // Den b's clock runs far ahead, so its row is the run's last.
    const far = Date.UTC(2099, 11, 31, 23, 59);
    serveDen('a', [row(1001, Date.now() - 2 * MIN)]);
    serveDen('b', [row(2001, far)]);
    conversation({}, {});
    await loaded(2);
    const from = Date.now();
    let held = await sendHeld('to den a');
    const sent = titles(held.row);
    assert.equal(sent.includes(said(far)), false, "den b's time is none of a message through den a");
    const now = [];
    for (let at = from; at <= Date.now() + 999; at += 1000) now.push(said(at));
    assert.ok(sent.some((t) => now.includes(t)), `it shows when it was sent from here: ${sent}`);
    held.release();
    await until(() => !waiting(), 'the den answered');
    await fresh();

    // Its own den's last row, dated after this computer's clock, still
    // holds it, as that den's clock won't put it before; den b's, later
    // still and the run's last, doesn't.
    setDensity(DENSITY_COMPACT);
    const ahead = Date.now() + 10 * MIN;
    serveDen('a', [row(1001, ahead)]);
    serveDen('b', [row(2001, ahead + 10 * MIN)]);
    conversation({}, {});
    await loaded(2);
    held = await sendHeld('to den a again');
    assert.deepEqual(titles(held.row).filter((t) => [said(ahead), said(ahead + 10 * MIN)].includes(t)), [said(ahead)]);
    held.release();
    await until(() => !waiting(), 'the den answered');
});

test("a waiting message is placed by the rule sent rows go by: the member's own, never before the row over it, disappearing as its DM's do", () => {
    const at = Date.UTC(2026, 11, 19, 12);
    const prev = { id: '5', author_id: '1', created_at: at };
    const p = { text: 'hi', reply_to: '', at: at + 1000 };
    assert.deepEqual(asSent(p, '1', 0, prev), { author_id: '1', created_at: at + 1000, text: 'hi', reply_to: '', expires_at: 0 });
    assert.equal(continues(prev, asSent(p, '1', 0, prev), false), true);
    assert.equal(continues(prev, asSent(p, '1', 0, prev), true), false, 'Compact shows each its own');
    assert.equal(continues({ ...prev, author_id: '2' }, asSent(p, '1', 0, prev), false), false);
    assert.equal(continues(prev, asSent({ ...p, reply_to: '3' }, '1', 0, prev), false), false, 'a reply starts a run');
    assert.equal(continues(prev, asSent(p, '1', 0, prev), false, true), false, 'a line stands between');
    // A den's clock ahead of this one's: the row isn't dated before the
    // one over it, which would put it on the day before at midnight.
    const midnight = new Date(2026, 11, 19, 0, 0, 5).getTime();
    const late = asSent({ ...p, at: midnight - 10_000 }, '1', 0, { ...prev, created_at: midnight });
    assert.equal(late.created_at, midnight);
    assert.equal(continues({ ...prev, created_at: midnight }, late, false), true);
    // In a DM whose messages disappear, the row before lasts as long as
    // this one will, and its head carries the mark.
    const timed = { ...prev, expires_at: at + 3600_000 };
    assert.equal(asSent(p, '1', 3600, timed).expires_at, at + 1000 + 3600_000);
    assert.equal(continues(timed, asSent(p, '1', 3600, timed), false), true);
    assert.equal(continues(timed, asSent(p, '1', 0, timed), false), false);
    assert.equal(asSent(p, '1', 0, null).created_at, at + 1000);
});

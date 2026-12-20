// Where a pane's list opens and what its bars offer, in a channel's pane
// and a conversation's: at the place the member left it, by the one rule
// both go by, which a link's jump comes before and a conversation of
// several dens' threads keeps no place by; the way back after a quote's
// jump; and the bar over unread that lie above the view, which takes room
// of its own and moves no row on screen as it comes and goes.
// The pane has a layout here (listpane.js): 200 px over rows of 100, the
// bar 28 of them while it shows.

import { click, has, hear, settle, until } from './page.js';
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import {
    asked, at, box, channel, close, conversation, dens, forgetPlaces, fresh, gets, loaded, onScreen, openAt, root, row, rowOf, scroller, scrollTo, serveDen, shown,
    view,
} from './listpane.js';
import { NEW_ROOM, NOT_SHOWN, keepPlace, opensAt, unreadOf } from '../src/chat/messagelist.js';
import { newWords } from '../src/chat/pane.jsx';

afterEach(fresh);

const T0 = Date.UTC(2026, 0, 1, 12);
const MIN = 60 * 1000;
// thread is a den's messages 1001 to 1000 + n, a minute apart; more
// changes one by its ID.
const thread = (n, more = {}) => Array.from({ length: n }, (_, i) => row(1001 + i, T0 + i * MIN, more[1001 + i]));
const PANES = [['a channel', channel], ['a conversation', conversation]];
const toPresent = () => root.find(has('data-to-present'));
const back = () => root.find(has('data-back-to-place'));
const bar = () => root.find(has('data-unread-bar'));
const marked = () => shown().filter((id) => /bg-warning\/20/.test(rowOf(id).attributes.class));
const atNewest = () => scroller().scrollTop === scroller().scrollHeight - scroller().clientHeight;
// holder is what stands just before the list's box in its pane, where
// the bar over unread takes its room.
const holder = () => scroller().parentNode.childNodes[scroller().parentNode.childNodes.indexOf(scroller()) - 1];
const classes = (n) => (n.attributes.class || '').split(/\s+/);
const problem = () => root.find(has('data-notice', 'error'));

test('where a pane opens is one rule: a message asked for, the newest where that was asked, the place kept, or the newest', async () => {
    const ours = (d, c) => d === 'a' && c === '10';
    const place = { uid: '5', offset: -20 };
    assert.deepEqual(opensAt(['a:10'], ours), {}, 'nothing asked and nothing kept: the newest');
    keepPlace(['a:10'], place);
    assert.deepEqual(opensAt(['a:10'], ours), { place });
    assert.deepEqual(opensAt(['c:1'], ours), {}, "another pane's place is none of this one's");
    openAt('a', '10', '77');
    assert.deepEqual(opensAt(['a:10'], ours), { jump: { denID: 'a', channelID: '10', messageID: '77' } }, "a link's message comes before the place");
    assert.deepEqual(opensAt(['a:10'], ours), { place }, 'and is asked once');
    openAt('a', '10', '');
    assert.deepEqual(opensAt(['a:10'], ours), {}, "the newest, asked for, comes before the place too");
    openAt('b', '9', '3');
    assert.deepEqual(opensAt(['a:10'], ours), { place }, "another pane's jump is none of this one's");
    keepPlace(['a:10'], null);
    assert.deepEqual(opensAt(['a:10'], ours), {}, 'a pane left at its newest opens there');
});

test('a pane of several threads keeps no place: it opens at its newest, a place one of them kept alone is forgotten as it is left, and a message asked for still comes first', async () => {
    const either = (d, c) => (d === 'a' || d === 'b') && c === '10';
    const place = { uid: 'a/5', offset: -20 };
    keepPlace(['a:10'], place);
    assert.deepEqual(opensAt(['a:10', 'b:10'], either), {}, 'the place its thread kept alone is none of its');
    assert.deepEqual(opensAt(['a:10'], either), { place }, 'and stays that thread\'s until this one is left');
    keepPlace(['a:10', 'b:10'], { uid: 'b/7', offset: 0 });
    assert.deepEqual(opensAt(['a:10', 'b:10'], either), {}, 'left away from its newest, it kept nothing');
    assert.deepEqual([opensAt(['a:10'], either), opensAt(['b:10'], either)], [{}, {}], 'under either thread, and what one held is gone');
    openAt('b', '10', '77');
    assert.deepEqual(opensAt(['a:10', 'b:10'], either), { jump: { denID: 'b', channelID: '10', messageID: '77' } });
});

test("a channel switched away from and back to opens where it was left, and the one between at its own newest", async () => {
    view.on = true;
    serveDen('a', thread(120));
    // The frame keys a pane by its den and channel, so a switch unmounts
    // one pane as it mounts the next.
    const general = { key: 'a:10' };
    const random = { key: 'a:11', channel: { id: '11', kind: 'text', name: 'random' } };
    channel(general);
    await loaded(50);
    await scrollTo(2030);
    channel(random);
    await until(() => root.textContent.includes('Message #random') || box()?.attributes.placeholder === 'Message #random', 'the other channel');
    await loaded(50);
    assert.ok(atNewest(), "another channel doesn't open at this one's place");
    assert.equal(toPresent(), null);
    asked.length = 0;
    channel(general);
    await until(() => box()?.attributes.placeholder === 'Message #general' && shown().includes('1091'), 'the channel again');
    await settle(20);
    assert.deepEqual(asked.filter((a) => a.key.startsWith('GET ')).map((a) => a.path), ['/api/dens/a/channels/10/messages?around=1091&limit=50']);
    assert.deepEqual(at(), { id: '1091', offset: -30 });
});

for (const [name, open] of PANES) {
    test(`${name} opens where the member left it, with the way to the present, and one left at its newest opens there`, async () => {
        view.on = true;
        serveDen('a', thread(120));
        open();
        await loaded(50);
        assert.ok(atNewest());
        assert.equal(toPresent(), null);
        await scrollTo(2030);
        assert.deepEqual(at(), { id: '1091', offset: -30 });
        await close();

        asked.length = 0;
        open();
        await until(() => shown().includes('1091'), 'the place');
        await settle(20);
        assert.deepEqual(gets('a'), ['around=1091&limit=50'], 'the page around the place, and no other');
        assert.deepEqual(at(), { id: '1091', offset: -30 }, 'its row sits where it sat');
        assert.deepEqual(marked(), [], 'and wears no mark: nothing jumped to it');
        assert.ok(toPresent(), 'Jump to present');
        assert.equal(back(), null);

        click(toPresent());
        await until(() => shown().at(-1) === '1120' && atNewest(), 'the newest');
        await settle(20);
        assert.equal(toPresent(), null);
        await close();
        asked.length = 0;
        open();
        await loaded(50);
        assert.deepEqual(gets('a'), ['limit=50']);
        assert.ok(atNewest());
        assert.equal(toPresent(), null);
    });

    test(`${name}: a link's message and a call for the newest come before the place kept, and a place whose row is gone opens at the newest`, async () => {
        view.on = true;
        serveDen('a', thread(120));
        // leave keeps a place at 1091, whatever the pane before left.
        const leave = async () => {
            forgetPlaces();
            open();
            await loaded(50);
            await scrollTo(2030);
            assert.equal(at().id, '1091');
            await close();
            asked.length = 0;
        };
        await leave();
        openAt('a', '10', '1050');
        open();
        await until(() => marked().includes('1050'), 'the message asked for');
        assert.deepEqual(gets('a'), ['around=1050&limit=50']);
        await close();

        await leave();
        openAt('a', '10', '');
        open();
        await loaded(50);
        assert.deepEqual(gets('a'), ['limit=50']);
        assert.ok(atNewest());
        await close();

        await leave();
        dens.a.remove('1091');
        open();
        await until(() => shown().at(-1) === '1120', 'the newest');
        await settle(20);
        assert.deepEqual(gets('a'), ['around=1091&limit=50', 'limit=50']);
        assert.ok(atNewest());
        assert.equal(problem(), null, 'and says nothing of it');
        assert.equal(toPresent(), null);
    });

    test(`${name}: a pane left before its list came keeps the place it was opening at`, async () => {
        view.on = true;
        serveDen('a', thread(120));
        open();
        await loaded(50);
        await scrollTo(2030);
        await close();
        const release = dens.a.hold();
        open();
        await settle(20);
        await close();
        release();
        open();
        await until(() => shown().includes('1091'), 'the place');
        await settle(20);
        assert.deepEqual(at(), { id: '1091', offset: -30 });
    });

    test(`${name}: a quote's jump offers the way back to where the member was, beside the way to the present`, async () => {
        view.on = true;
        const quote = { reply_to: '1005', reply: { author_id: '2', text: 'message 1005' } };
        const near = { reply_to: '1059', reply: { author_id: '2', text: 'message 1059' } };
        serveDen('a', thread(60, { 1058: quote, 1060: near }));
        open();
        await loaded(50);
        const quoteOf = (id, words) => rowOf(id).find((n) => n.localName === 'button' && n.textContent.includes(words));

        // A quote of the row just above, read at the newest: the view is
        // still there, and nothing is offered.
        click(quoteOf(1060, 'message 1059'));
        await until(() => marked().includes('1059'), 'the row above marked');
        await settle(20);
        assert.equal(toPresent(), null);
        assert.equal(back(), null);

        await scrollTo(3030);
        assert.deepEqual(at(), { id: '1041', offset: -30 });
        asked.length = 0;
        click(quoteOf(1058, 'message 1005'));
        await until(() => marked().includes('1005'), 'the original marked');
        await settle(20);
        assert.deepEqual(gets('a'), ['around=1005&limit=50']);
        assert.ok(back(), 'Back to where you were');
        assert.equal(back().textContent, 'Back to where you were');
        assert.ok(toPresent());

        asked.length = 0;
        click(back());
        await until(() => shown().includes('1041') && !back(), 'the place the jump left');
        await settle(20);
        assert.deepEqual(gets('a'), ['around=1041&limit=50']);
        assert.deepEqual(at(), { id: '1041', offset: -30 });
        assert.deepEqual(marked().filter((id) => id === '1041'), []);
        assert.ok(toPresent(), 'still away from the newest');

        // From the newest, the way back is to the newest; and reaching the
        // newest by any way ends the offer.
        click(toPresent());
        await until(() => shown().at(-1) === '1060' && atNewest(), 'the newest');
        await settle(20);
        click(quoteOf(1058, 'message 1005'));
        await until(() => marked().includes('1005') && !!back(), 'the original again');
        click(back());
        await until(() => shown().at(-1) === '1060' && atNewest(), 'back at the newest');
        await settle(20);
        assert.equal(back(), null);
        assert.equal(toPresent(), null);
        click(quoteOf(1058, 'message 1005'));
        await until(() => !!back(), 'the offer');
        click(toPresent());
        await until(() => shown().at(-1) === '1060' && atNewest(), 'the newest');
        await settle(20);
        assert.equal(back(), null);
    });

    test(`${name}: Back to where you were, where the row the member came from is gone, says so and leaves the list where it is`, async () => {
        view.on = true;
        serveDen('a', thread(60, { 1058: { reply_to: '1005', reply: { author_id: '2', text: 'message 1005' } } }));
        open();
        await loaded(50);
        await scrollTo(3030);
        assert.deepEqual(at(), { id: '1041', offset: -30 });
        click(rowOf(1058).find((n) => n.localName === 'button' && n.textContent.includes('message 1005')));
        await until(() => marked().includes('1005') && !!back(), 'the original, and the way back');
        await settle(20);
        const stood = at();
        // The row the member read from is deleted meanwhile.
        dens.a.remove('1041');
        hear({ t: 'den', d: { den: 'a', events: [{ t: 'message.deleted', d: { id: '1041', channel_id: '10' } }] } });
        await until(() => !shown().includes('1041'), 'the row gone');
        asked.length = 0;
        click(back());
        await until(() => !!problem(), 'why nothing moved');
        assert.ok(problem().textContent.includes(NOT_SHOWN), problem().textContent);
        assert.deepEqual(gets('a'), ['around=1041&limit=50'], 'its page was asked for, and held no such row');
        assert.equal(back(), null, 'the way back is used up');
        assert.deepEqual(at(), stood, 'and the list stays');
        assert.ok(toPresent());
    });

    test(`${name}: unread above the view get a bar in room of its own over the list, which a click takes to the New line and the line in view ends`, async () => {
        view.on = true;
        const rows = thread(60);
        serveDen('a', rows);
        const unread = { readPosition: '1030', lastMessage: '1060' };
        open(unread);
        await loaded(50);
        assert.ok(bar(), 'the bar');
        assert.equal(bar().textContent, newWords({ count: 30, more: false, since: rows[30].created_at }));
        assert.match(bar().textContent, /^30 new since /);
        assert.equal(root.find(has('data-new-line')).nextSibling, rowOf(1031), 'the New line, over the first unread');
        // The bar stands in what holds it, just before the list's box,
        // as tall as it is, and nothing of it lies over the list.
        assert.equal(bar().parentNode, holder());
        assert.equal(holder().offsetHeight, view.bar);
        assert.equal(scroller().clientHeight, view.height - view.bar, 'the box gives it the room');
        for (const c of ['absolute', 'fixed', 'sticky']) assert.equal(classes(bar()).includes(c) || classes(holder()).includes(c), false, `nothing ${c}`);
        assert.equal(classes(holder()).some((c) => /^(h|max-h)-/.test(c)), false, 'what holds it is as tall as the bar');
        // The list opened at its newest, and is there still under the bar.
        assert.ok(atNewest());
        assert.equal(onScreen(1060), view.height - view.row, 'the newest row ends at the foot');

        asked.length = 0;
        click(bar());
        await until(() => !bar(), 'the bar gone');
        await settle(20);
        assert.deepEqual(gets('a'), [], 'the line was in the run: nothing is asked');
        assert.equal(holder().offsetHeight, 0, 'and its room with it');
        assert.equal(scroller().clientHeight, view.height);
        assert.deepEqual(at(), { id: '1030', offset: NEW_ROOM - view.row }, 'the first unread row, with room for the line over it');
        assert.equal(onScreen(1031), NEW_ROOM, "under the list's top as it is with the bar gone");
        assert.ok(toPresent());
        // Once the line has been in view, the bar stays away.
        await scrollTo(scroller().scrollHeight);
        assert.ok(atNewest());
        assert.equal(bar(), null);
        await close();

        // Esc's call for the newest, which reads the channel, ends it too.
        open(unread);
        await loaded(50);
        assert.ok(bar());
        openAt('a', '10', '');
        await settle(20);
        assert.equal(bar(), null);
        assert.ok(atNewest());
        await close();

        // Unread that fit the view get none.
        open({ readPosition: '1059', lastMessage: '1060' });
        await loaded(50);
        assert.equal(bar(), null);
        assert.equal(holder().offsetHeight, 0);
    });

    test(`${name}: no row moves on screen as the bar over unread goes, and the scroll that holds them there is nobody's to look at`, async () => {
        view.on = true;
        serveDen('a', thread(120));
        // The run starts at 1071 with more before it, the New line over 1078.
        const unread = { readPosition: '1077', lastMessage: '1120' };
        open(unread);
        await loaded(50);
        assert.ok(bar());
        assert.ok(atNewest());

        // Scrolled up until the line is in view, short of where the next
        // older page loads: the bar goes, and each row is where it was.
        asked.length = 0;
        const list = scroller();
        list.scrollTop = 615;
        const seen = ['1076', '1078', '1079', '1080'];
        const before = seen.map((id) => onScreen(id));
        assert.deepEqual(before, [113 - 2 * view.row, 113, 113 + view.row, 113 + 2 * view.row]);
        await until(() => !bar(), 'the bar gone');
        assert.equal(holder().offsetHeight, 0);
        assert.equal(list.scrollTop, 615 - view.bar, "the list scrolled by the bar's height");
        assert.deepEqual(seen.map((id) => onScreen(id)), before);
        // That scroll's own event loads no page, though the list now
        // stands within reach of its top; the member's next does.
        await settle(20);
        assert.deepEqual(gets('a'), []);
        await scrollTo(list.scrollTop - 1);
        await until(() => gets('a').some((q) => q.startsWith('before=1071&')), 'the older page');
        await close();

        // The scroll that kept the end the end as the bar came isn't the
        // member leaving it: a message that comes then is followed.
        forgetPlaces();
        open(unread);
        await loaded(50);
        assert.ok(bar());
        assert.ok(atNewest());
        hear({ t: 'den', d: { den: 'a', events: [{ t: 'message.created', d: dens.a.add(row(1121, T0 + 120 * MIN)) }] } });
        await until(() => shown().at(-1) === '1121', 'the message that came');
        await settle(20);
        assert.ok(atNewest());
        assert.equal(toPresent(), null);
    });

    test(`${name}: a place kept with the bar over unread showing, or without it, puts its row back where it was on screen`, async () => {
        view.on = true;
        // Left with no bar; opened again with unread above the place.
        serveDen('a', thread(120));
        open();
        await loaded(50);
        await scrollTo(2030);
        assert.equal(onScreen(1091), -30);
        await close();
        open({ readPosition: '1080', lastMessage: '1120' });
        await until(() => shown().includes('1091') && !!bar(), 'the place, under the bar');
        await settle(20);
        assert.equal(onScreen(1091), -30);
        await fresh();

        // Left under the bar; opened again with everything read.
        view.on = true;
        serveDen('a', thread(60));
        open({ readPosition: '1030', lastMessage: '1060' });
        await loaded(50);
        assert.ok(bar());
        await scrollTo(2430);
        assert.ok(bar(), 'the line is still above');
        assert.equal(onScreen(1035), -2);
        await close();
        open({ readPosition: '1060', lastMessage: '1060' });
        await until(() => shown().includes('1035') && !!toPresent(), 'the place, with no bar');
        await settle(20);
        assert.equal(bar(), null);
        assert.equal(onScreen(1035), -2);
    });

    test(`${name}: a bar whose words wrap, taller than the room left over the New line, still goes at its click`, async () => {
        view.on = true;
        view.bar = NEW_ROOM + 4;
        for (const [rows, read, first] of [[60, '1030', 1031], [120, '1010', 1011]]) {
            serveDen('a', thread(rows));
            open({ readPosition: read, lastMessage: String(1000 + rows) });
            await loaded(50);
            assert.equal(holder().offsetHeight, view.bar);
            assert.ok(atNewest());
            click(bar());
            await until(() => !bar() && shown().includes(String(first)), 'the bar gone');
            await settle(20);
            assert.equal(onScreen(first), NEW_ROOM);
            await close();
            forgetPlaces();
        }
    });

    test(`${name}: with more than a page unread the bar counts what's loaded and claims no time, and its click loads the page around the read position`, async () => {
        view.on = true;
        serveDen('a', thread(120));
        open({ readPosition: '1010', lastMessage: '1120' });
        await loaded(50);
        assert.equal(bar().textContent, '50+ new messages');
        asked.length = 0;
        click(bar());
        await until(() => shown().includes('1011') && !bar(), 'the New line');
        await settle(20);
        assert.deepEqual(gets('a'), ['around=1010&limit=50']);
        assert.deepEqual(at(), { id: '1010', offset: NEW_ROOM - view.row });
        assert.ok(toPresent());
        assert.equal(back(), null);
        await close();

        // The read position's own row gone: the page around it still
        // holds the first unread, which the list goes to.
        dens.a.remove('1010');
        open({ readPosition: '1010', lastMessage: '1120' });
        await loaded(50);
        click(bar());
        await until(() => shown().includes('1011') && !bar(), 'the New line');
        await settle(20);
        assert.deepEqual(at(), { id: '1009', offset: NEW_ROOM - view.row });
    });
}

// A conversation of den a's thread and den b's, their rows a minute apart
// in turn, b's on the odd minutes.
const two = () => {
    serveDen('a', Array.from({ length: 60 }, (_, i) => row(1001 + i, T0 + 2 * i * MIN)));
    serveDen('b', Array.from({ length: 60 }, (_, i) => row(2001 + i, T0 + (2 * i + 1) * MIN)));
};
const uids = () => scroller().querySelectorAll('[data-uid]').map((n) => n.dataset.uid);
const topUid = () => uids()[Math.floor(scroller().scrollTop / view.row)];

test("a conversation of two dens' threads keeps no place: left with one den's row topmost it opens at its newest, asking each den, and the other den's thread shows while that den keeps its answer back", async () => {
    view.on = true;
    two();
    conversation({}, {});
    await loaded();
    await scrollTo(5030);
    if (!topUid().startsWith('b/')) await scrollTo(5130);
    assert.match(topUid(), /^b\//, "den b's row is topmost");
    await close();

    const release = dens.b.hold();
    asked.length = 0;
    conversation({}, {});
    // The run waits a second and a half on a den that's slow, and no more.
    await settle(1800);
    assert.ok(shown().length > 0, "den a's thread shows, without den b's answer");
    assert.deepEqual([gets('a'), gets('b')], [['limit=50'], ['limit=50']], "each den's newest page, and nothing around a row");
    assert.equal(shown().at(-1), '1060');
    assert.ok(atNewest());
    assert.equal(toPresent(), null);
    release();
    await until(() => shown().includes('2060'), "den b's thread, once it answers");
    await close();
});

test('a conversation keeps a place by what it is as it is left: one thread that gained another keeps none, and several that came down to one keep theirs', async () => {
    view.on = true;
    two();
    // Opened as den a's thread alone, read further up, and den b's joins.
    conversation();
    await loaded(50);
    await scrollTo(2030);
    assert.equal(topUid(), 'a/1031');
    conversation({}, {});
    await until(() => shown().some((id) => id.startsWith('20')), "den b's thread joined");
    await settle(20);
    await close();
    asked.length = 0;
    conversation();
    await loaded(50);
    assert.deepEqual(gets('a'), ['limit=50'], 'left as two threads, it kept nothing for one');
    assert.ok(atNewest());

    // The place den a's thread keeps alone isn't the two threads' to open
    // at, and goes as they're left.
    await scrollTo(2030);
    await close();
    asked.length = 0;
    conversation({}, {});
    await loaded();
    assert.deepEqual([gets('a'), gets('b')], [['limit=50'], ['limit=50']]);
    assert.ok(atNewest());
    await close();
    asked.length = 0;
    conversation();
    await loaded(50);
    assert.deepEqual(gets('a'), ['limit=50'], 'the place kept before the two were left is forgotten');
    await close();

    // Opened as two, den b's thread leaves, and the one left is read
    // further up: it is one thread as it's left, and keeps its place.
    conversation({}, {});
    await loaded();
    conversation();
    await until(() => shown().length > 0 && shown().every((id) => id.startsWith('10')), "den b's thread gone");
    await settle(20);
    await scrollTo(1030);
    const left = at();
    assert.ok(left.id.startsWith('10'));
    await close();
    asked.length = 0;
    conversation();
    await until(() => gets('a').length > 0 && shown().includes(left.id), 'the place');
    await settle(20);
    assert.deepEqual(gets('a'), [`around=${left.id}&limit=50`]);
    assert.deepEqual(at(), left);
});

test("a conversation: a message another den dates above the newest is gone to and marked, and the foot's bar then offers the way to the present", async () => {
    view.on = true;
    view.height = 1000;
    // Den b's thread ends 25 rows above den a's newest.
    serveDen('a', Array.from({ length: 30 }, (_, i) => row(1001 + i, T0 + i * MIN)));
    serveDen('b', Array.from({ length: 5 }, (_, i) => row(2001 + i, T0 + i * MIN + 30000)));
    conversation({}, {});
    await loaded(35);
    assert.ok(atNewest());
    const came = (id, at) => hear({ t: 'den', d: { den: 'b', events: [{ t: 'message.created', d: dens.b.add(row(id, at)) }] } });

    came(2006, T0 + 4 * MIN + 31000);
    await until(() => marked().includes('2006'), 'the message that came, marked');
    await settle(20);
    assert.equal(atNewest(), false, 'the list went to it');
    assert.ok(toPresent(), 'Jump to present');
    assert.equal(toPresent().parentNode.parentNode.textContent.startsWith("You're viewing older messages"), true);
    assert.equal(back(), null, 'no way back: the member came from nowhere');
    click(toPresent());
    await until(() => atNewest() && !toPresent(), 'the newest, and the bar gone');

    // One that lands within the newest screen leaves the view at the
    // newest, where nothing is offered.
    came(2007, T0 + 27 * MIN + 31000);
    await until(() => marked().includes('2007'), 'the next, marked');
    await settle(20);
    assert.ok(atNewest());
    assert.equal(toPresent(), null);
});

test("a channel's bar over unread goes by its run and the read position it opened at", () => {
    const run = (ids, more = {}) => ({ loaded: true, hasOlder: false, hasNewer: false, messages: ids.map((id) => ({ id: String(id), author_id: '2', created_at: id * 1000 })), ...more });
    const none = { lies: '', uid: '', count: 0, more: false, since: 0 };
    assert.deepEqual(unreadOf(run([8, 9, 10, 11, 12]), '10', '1'), { lies: 'drawn', uid: '11', count: 2, more: false, since: 11000 });
    assert.deepEqual(unreadOf(run([8, 9, 10]), '', '1'), none, 'nothing unread as it opened');
    assert.deepEqual(unreadOf(run([8, 9, 10]), '10', '1'), none, 'every row read');
    assert.deepEqual(unreadOf(run([8, 9, 10], { hasNewer: true }), '10', '1'), { ...none, lies: 'below' });
    assert.deepEqual(unreadOf({ ...run([11, 12]), loaded: false }, '10', '1'), none);
    assert.deepEqual(unreadOf(run([11, 12, 13], { hasOlder: true }), '10', '1'), { ...none, lies: 'above', count: 3, more: true }, 'the first unread may lie before the run');
    assert.deepEqual(unreadOf(run([11, 12, 13]), '10', '1'), { lies: 'drawn', uid: '11', count: 3, more: false, since: 11000 }, 'nothing lies before the run');
    assert.deepEqual(unreadOf(run([9, 10, 11, 12], { hasNewer: true }), '10', '1'), { lies: 'drawn', uid: '11', count: 2, more: true, since: 11000 });
    assert.deepEqual(unreadOf(run([9, 100]), '10', '1').uid, '100', 'IDs compare as numbers');
    const own = run([10, 11, 12]);
    own.messages[1].author_id = '1';
    assert.deepEqual(unreadOf(own, '10', '1'), none, "the member's own message has no New line over it");
    own.messages[1].author_id = '2';
    own.messages[2].author_id = '1';
    assert.equal(unreadOf(own, '10', '1').count, 1, "the member's own aren't counted");
});

test('the bar over unread says how many and since when, as text', () => {
    const now = new Date(2026, 11, 19, 20, 0).getTime();
    const at = new Date(2026, 11, 19, 18, 40).getTime();
    const time = new Date(at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
    assert.equal(newWords({ count: 30, more: false, since: at }, now), `30 new since ${time}`);
    assert.equal(newWords({ count: 1, more: false, since: at }, now), `1 new since ${time}`);
    assert.equal(newWords({ count: 120, more: true, since: at }, now), `120+ new since ${time}`);
    const before = new Date(2026, 11, 17, 18, 40).getTime();
    const day = new Date(before).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
    assert.equal(newWords({ count: 30, more: false, since: before }, now), `30 new since ${day}`, 'another day says which');
    assert.equal(newWords({ count: 50, more: true, since: 0 }, now), '50+ new messages');
    assert.equal(newWords({ count: 1, more: false, since: 0 }, now), '1 new message');
});

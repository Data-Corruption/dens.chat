// The room as the pane and the players show it, without a browser: its
// open state, the member's alone, kept while the page's call lasts; where
// its one player shows; a pasted link's video, on the cases the den
// rewrites; its tile, with players on and off; its drawer's
// controls, drawn only where the member may change the room, and Staff
// only for staff alone; an add YouTube refuses, with nothing sent; a
// channel's links; each notice; and the room in the call's window, in the
// floating player and in the docked one, and on the phone layout.

import { answers, asked, findAll, has, kept, layout, settle, submit, type, until } from './page.js';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { h, render as mount } from 'preact';
import { parse } from '../src/chat/markdown.jsx';
import { setYouTubePlayers, videoOf } from '../src/chat/links.js';
import { setPaneShown } from '../src/voice/pane.js';
import linkCases from '../../denproto/testdata/links.json';

globalThis.IntersectionObserver = class {
    constructor(cb) {
        this.cb = cb;
    }
    observe() {
        queueMicrotask(() => this.cb([{ isIntersecting: true }]));
    }
    disconnect() {}
};
globalThis.ResizeObserver = class {
    observe() {}
    disconnect() {}
};

const {
    MAX_QUEUE, RoomWire, addedWords, dismissPassed, linkVideo, openRoom, passedWords, refusedWords, roomOpen, roomPlace, watching,
} = await import('../src/voice/roomview.jsx');
const { Pane } = await import('../src/voice/callpane.jsx');
const { DockedPlayerOf, FloatingPlayer } = await import('../src/voice/player.jsx');

const ID = 'dQw4w9WgXcQ';
const OTHER = 'aaaaaaaaaaa';
const THIRD = 'bbbbbbbbbbb';
// What the service says of the queue's videos, kept by the page once asked.
answers[`GET /api/youtube/${ID}`] = { title: 'Never Gonna', channel: 'Rick', playable: true };
answers[`GET /api/youtube/${OTHER}`] = { title: 'Second', playable: true };
answers[`GET /api/youtube/${THIRD}`] = { title: 'Third', playable: true };

// wire stands in for the call's: what the room sends, in order, and the
// call's snapshots, now the latest, which say tells of.
function wire(now) {
    const w = { sent: [], fns: new Set(), cleared: 0, now };
    w.send = (t, body) => {
        w.sent.push([t, body]);
        return true;
    };
    w.onCall = (fn) => {
        w.fns.add(fn);
        fn(w.now);
        return () => w.fns.delete(fn);
    };
    w.say = (s) => {
        w.now = s;
        [...w.fns].forEach((fn) => fn(s));
    };
    w.clearSaid = () => (w.cleared += 1);
    return w;
}

const call = { den: 'd1', channel: '5', status: 'connected', muted: false, deafened: false, sealed: true, since: 1 };
const names = new Map([['1', 'Ana'], ['2', 'Bob'], ['3', 'Cat']]);
const callsOf = (more = {}) => [{ channel_id: '5', members: [{ id: '1', ...more }, { id: '2' }] }];
const denOf = (more = {}) => ({ den: 'd1', me: '1', role: 'member', watch: true, away: false, limits: {}, calls: callsOf(), names, soundLimits: null, sounds: [], ...more });
const entry = (id, video, by = '2') => ({ id, video, by });
const roomOf = (more = {}) => ({
    channel_id: '5', counter: 4, playing: true, position_ms: 0, queue: [entry('31', ID), entry('32', OTHER), entry('33', THIRD)], viewers: [], at: 0, ...more,
});

// The links' cases: the renderer's links of the text as the den writes it
// line up with the links the page finds in the text as it was sent.
function linksIn(text) {
    const out = [];
    const walk = (n) => {
        if (n == null || typeof n !== 'object') return;
        if (Array.isArray(n)) return n.forEach(walk);
        if (n.type === 'a') out.push(n.props.href);
        walk(n.props?.children);
    };
    walk(parse(text, {}));
    return out;
}

test("a pasted link's video is the one the den writes it as, and any other link is none", () => {
    let videos = 0;
    for (const c of linkCases.cases) {
        const written = linksIn(c.clean ?? c.text);
        // A link to a message or a channel draws as no link, so its case's
        // links don't line up; it has no YouTube link to line up.
        if (written.length !== c.links.length) {
            assert.ok(![...written, ...c.links].some((l) => /youtu/i.test(l)), JSON.stringify(c.text));
            for (const link of c.links) assert.equal(linkVideo(link), null, link);
            continue;
        }
        c.links.forEach((link, i) => {
            const want = videoOf(written[i])?.id ?? null;
            if (want) videos += 1;
            assert.equal(linkVideo(link), want, link);
        });
    }
    assert.ok(videos >= 20, `only ${videos} YouTube links in links.json`);
    for (const link of [`  https://youtu.be/${ID}\n`, `HTTPS://YouTu.be/${ID}`, `https://www.youtube.com/embed/${ID}?start=4`, `https://youtu.be/${ID}#t=3`]) {
        assert.equal(linkVideo(link), ID, link);
    }
    for (const link of [ID, `youtu.be/${ID}`, `https://youtu.be/${ID}/`, `https://youtu.be:443/${ID}`, `https://a@youtu.be/${ID}`, `ftp://youtu.be/${ID}`,
        `https://youtu.be/${ID} more`, `https://www.youtube.com/watch?v=dQw4w9WgX%51`, `https://www.youtube.com/watch/?v=${ID}`, '', null]) {
        assert.equal(linkVideo(link), null, String(link));
    }
});

test("the room opens and closes as the member says, and the call's end, another call or a move closes it", () => {
    const w = wire({ call, room: roomOf(), den: denOf() });
    openRoom(call, true, w);
    assert.equal(roomOpen(call), true);
    assert.equal(roomOpen({ ...call, since: 2 }), false, 'another call of the same channel');
    assert.deepEqual(w.sent, [['watch.open', { open: true }]], "the snapshot at the click, which can't list the member yet, sends no more");
    openRoom(call, true, w);
    assert.equal(w.sent.length, 1, 'once open, open');
    openRoom(call, false, w);
    assert.equal(roomOpen(call), false);
    assert.deepEqual(w.sent.at(-1), ['watch.open', { open: false }]);
    assert.equal(w.fns.size, 0, 'nothing followed once closed');

    for (const next of [null, { ...call, since: 2 }, { ...call, channel: '6', since: 3 }]) {
        const v = wire({ call, room: roomOf(), den: denOf() });
        openRoom(call, true, v);
        v.say({ call: next, room: null, den: denOf() });
        assert.equal(roomOpen(call), false, JSON.stringify(next));
        assert.equal(v.fns.size, 0);
        assert.deepEqual(v.sent, [['watch.open', { open: true }]], "the den forgets a viewer with their call; nothing's sent");
    }
});

test("the open is the member's: a state without them, a drop, a rejoin and the den's refusal leave it open, and the room's view sends nothing more", () => {
    const den = denOf();
    const w = wire({ call, room: null, den });
    openRoom(call, true, w);
    const room = roomOf({ viewers: ['2'] });
    w.say({ call, room, den });
    w.say({ call: { ...call, status: 'reconnecting' }, room: null, den });
    w.say({ call, room: roomOf({ viewers: ['2'], counter: 5 }), den });
    w.say({ call, room, den, roomSaid: { refused: { channel_id: '5', what: 'watch.open', reason: 'rate_limited' }, at: 1 } });
    assert.equal(roomOpen(call), true);
    assert.equal(w.fns.size, 1, 'still followed');
    assert.deepEqual(w.sent, [['watch.open', { open: true }]], "voice.js says it again where the den's room disagrees");
    openRoom(call, false, w);
});

test('a video passed over stays said until dismissed, but one passed before the member opened the room', async () => {
    const { useRoomView } = await import('../src/voice/roomview.jsx');
    const den = denOf();
    const w = wire({ call, room: roomOf({ passed: THIRD }), den });
    let view = null;
    const Show = () => {
        view = useRoomView(call);
        return null;
    };
    const root = document.createElement('div');
    mount(h(Show), root);
    openRoom(call, true, w);
    await settle(20);
    assert.equal(view.passed, '');
    w.say({ call, room: roomOf({ passed: OTHER, viewers: ['1'] }), den });
    w.say({ call, room: roomOf({ viewers: ['1'] }), den });
    await settle(20);
    assert.equal(view.passed, OTHER);
    dismissPassed();
    await settle(20);
    assert.equal(view.passed, '');
    openRoom(call, false, w);
    mount(null, root);
});

test("turning YouTube's players off closes the room", () => {
    setYouTubePlayers(true);
    const w = wire({ call, room: roomOf(), den: denOf() });
    openRoom(call, true, w);
    setYouTubePlayers(false);
    assert.equal(roomOpen(call), false);
    assert.deepEqual(w.sent, [['watch.open', { open: true }], ['watch.open', { open: false }]]);
    setYouTubePlayers(true);
});

test("the open room's player shows in one place: the call's window, the pane, or the docked or floating player", () => {
    for (const [given, want] of [
        [{ open: false, win: true, pane: true, narrow: true }, ''],
        [{ open: true, win: true, pane: true, narrow: true }, 'window'],
        [{ open: true, win: true, pane: false, narrow: false }, 'window'],
        [{ open: true, win: false, pane: true, narrow: true }, 'stage'],
        [{ open: true, win: false, pane: true, narrow: false }, 'stage'],
        [{ open: true, win: false, pane: false, narrow: true }, 'docked'],
        [{ open: true, win: false, pane: false, narrow: false }, 'float'],
    ]) {
        assert.equal(roomPlace(given), want, JSON.stringify(given));
    }
});

test("the room's words: who watches, each refusal by its reason alone, a channel's count, and a video passed over", () => {
    assert.equal(watching([], names), 'Nobody watching');
    assert.equal(watching(['1'], names), 'Ana watching');
    assert.equal(watching(['1', '9'], names), 'Ana and Someone watching');
    assert.equal(watching(['1', '2', '3'], names), 'Ana and 2 others watching');
    const reasons = ['staff_controls', 'staff_muted', 'queued', 'full', 'rate_limited', 'forbidden', 'not_found', 'failed'];
    const said = new Set(reasons.map((reason) => refusedWords({ what: 'watch.add', reason })));
    assert.equal(said.size, reasons.length, 'each reason its own words');
    assert.equal(refusedWords({ what: 'watch.add', reason: '<b>pwned</b>' }), "The den couldn't change the room.");
    assert.match(refusedWords({ what: 'watch.channel', reason: 'forbidden' }), /that channel/);
    assert.match(refusedWords({ what: 'watch.add', reason: 'full' }), new RegExp(`${MAX_QUEUE}`));
    // The den's count names the room's channel; the page names the one it
    // asked for.
    const channels = [{ id: '10', name: 'general' }];
    assert.equal(addedWords({ channel_id: '5', added: 3, left: 0 }, channels, '10'), 'Added 3 videos from #general.');
    assert.equal(addedWords({ channel_id: '5', added: 1, left: 4 }, channels, '10'), "Added 1 video from #general; 4 more didn't fit in the queue.");
    assert.equal(addedWords({ channel_id: '5', added: 0, left: 0 }, channels, '99'), 'No new YouTube links in that channel to add.');
    assert.equal(addedWords({ channel_id: '10', added: 2, left: 0 }, channels), 'Added 2 videos from that channel.', 'none asked');
    assert.equal(passedWords('Song'), 'YouTube won\'t play “Song” for anyone watching, so it was skipped.');
    assert.equal(passedWords(''), "YouTube won't play a video for anyone watching, so it was skipped.");
});

// The pane, as the page draws it, wide unless a test says.
const me = { id: '1', username: 'ana', display_name: 'Ana' };
const bob = { id: '2', username: 'bob', display_name: 'Bob' };
const viewOf = (den) => ({
    name: 'Den', me, members: [me, bob], calls: den.calls, groups: [],
    channels: [{ id: '10', kind: 'text', name: 'general', position: 0 }, { id: '11', kind: 'text', name: 'clips', position: 1 }, { id: '5', kind: 'voice', name: 'Lounge', position: 2 }, { id: '40', kind: 'dm', members: ['1', '2'] }],
});
const paneProps = (den = denOf(), more = {}) => ({
    denID: 'd1', view: viewOf(den), members: new Map([me, bob].map((m) => [m.id, m])), channel: { id: '5', name: 'Lounge' }, staffMuted: false,
    onProfile: () => {}, moving: null, call, notice: null, speaking: new Set(), sounding: '', volumes: {}, share: null, shareNotice: null, watched: [],
    den, board: { waitUntil: 0, notice: '' }, room: roomOf(), roomSaid: null, ...more,
});

const attr = (name, value) => has(name, value);
const one = (root, name, value) => root.find(attr(name, value));
const click = (node) => node.dispatch('click', { target: node, currentTarget: node, preventDefault() {}, stopPropagation() {} });
const choose = (select, value) => {
    select.value = value;
    select.dispatch('change', { target: select, currentTarget: select });
};
const wait = () => settle(130);

// draw mounts what makes, with w as the room's wire, and returns its root.
async function draw(w, what) {
    const root = document.createElement('div');
    mount(h(RoomWire.Provider, { value: w }, what), root);
    await wait();
    return root;
}

function closeAll(w, root) {
    openRoom(call, false, w);
    mount(null, root);
}

test("a den without rooms shows no room's tile, and one with them shows it, open or not", async () => {
    setPaneShown(true);
    const w = wire({ call, room: roomOf(), den: denOf() });
    let root = await draw(w, h(Pane, paneProps(denOf({ watch: false }))));
    assert.equal(one(root, 'data-room-tile'), null);
    mount(null, root);
    root = await draw(w, h(Pane, paneProps(denOf({ watch: undefined }), { room: undefined })));
    assert.equal(one(root, 'data-room-tile'), null, "a v1.20.0 den's view says nothing of it");
    mount(null, root);

    root = await draw(w, h(Pane, paneProps()));
    const tile = one(root, 'data-room-tile');
    assert.ok(tile);
    assert.equal(tile.attributes['data-room-open'], undefined);
    assert.equal(one(root, 'data-room-stage'), null, 'nothing plays until it opens');
    closeAll(w, root);
});

test('with players on, the tile shows the title of what plays and who watches, and a click opens the room and another closes it', async () => {
    setYouTubePlayers(true);
    setPaneShown(true);
    const w = wire({ call, room: roomOf({ viewers: ['2'] }), den: denOf() });
    const root = await draw(w, h(Pane, paneProps(denOf(), { room: roomOf({ viewers: ['2'] }) })));
    await until(() => /Never Gonna/.test(one(root, 'data-room-tile').textContent), 'the title');
    assert.match(one(root, 'data-room-tile').textContent, /Bob watching/);
    click(one(root, 'data-room-tile'));
    await wait();
    assert.deepEqual(w.sent, [['watch.open', { open: true }]]);
    assert.equal(one(root, 'data-room-tile').attributes['data-room-open'], 'true');
    assert.equal(one(root, 'data-room-stage').attributes['data-room-stage'], ID, "the room's player on the stage");
    assert.equal(one(root, 'data-room-cell').attributes['data-room-cell'], 'stage');
    assert.ok(one(root, 'data-room-drawer'), 'its drawer beside it');
    click(one(root, 'data-room-tile'));
    await wait();
    assert.deepEqual(w.sent.at(-1), ['watch.open', { open: false }]);
    assert.equal(one(root, 'data-room-stage'), null);
    closeAll(w, root);
});

test("with players off, the tile asks in the switch's words, asks YouTube nothing, and opens once the member turns them on", async () => {
    setYouTubePlayers(false);
    setPaneShown(true);
    const before = asked.length;
    const w = wire({ call, room: roomOf(), den: denOf() });
    const root = await draw(w, h(Pane, paneProps()));
    assert.match(one(root, 'data-room-tile').textContent, /3 videos queued/);
    click(one(root, 'data-room-tile'));
    await wait();
    const ask = one(root, 'data-room-players');
    assert.match(ask.textContent, /Play YouTube videos in Dens\?/);
    assert.match(ask.textContent, /YouTube will see your IP address/);
    assert.deepEqual(w.sent, [], 'nothing until they say yes');
    assert.equal(asked.slice(before).filter((a) => a.includes('/api/youtube/')).length, 0, 'YouTube asked nothing');

    click(ask.find((n) => n.localName === 'button' && n.textContent.trim() === 'Not now'));
    await wait();
    assert.equal(one(root, 'data-room-players'), null);
    click(one(root, 'data-room-tile'));
    await wait();
    click(one(root, 'data-room-players-on'));
    await wait();
    assert.equal(kept.get('DENS_YOUTUBE'), '1', 'players on');
    assert.deepEqual(w.sent, [['watch.open', { open: true }]]);
    assert.ok(one(root, 'data-room-stage'));
    closeAll(w, root);
});

// opened draws the pane with its room open.
async function opened(den = denOf(), more = {}) {
    setYouTubePlayers(true);
    setPaneShown(true);
    const w = wire({ call, room: more.room ?? roomOf(), den });
    openRoom(call, true, w);
    w.sent.length = 0;
    const root = await draw(w, h(Pane, paneProps(den, more)));
    return { w, root };
}

test("the drawer's changes show only where the member may change the room, and Staff only for staff alone", async () => {
    const changes = ['data-room-link', 'data-room-add', 'data-room-remove', 'data-room-up', 'data-room-down', 'data-room-clear', 'data-room-from'];
    for (const [den, room, may, staff] of [
        [denOf(), roomOf(), true, false],
        [denOf(), roomOf({ staff_controls: true }), false, false],
        [denOf({ role: 'moderator' }), roomOf({ staff_controls: true }), true, true],
        [denOf({ role: 'owner' }), roomOf(), true, true],
        [denOf({ calls: callsOf({ staff_muted: true }) }), roomOf(), false, false],
        [denOf({ role: 'owner', calls: callsOf({ staff_muted: true }) }), roomOf(), false, true],
    ]) {
        const what = JSON.stringify({ role: den.role, staff: room.staff_controls, muted: den.calls[0].members[0].staff_muted });
        const { w, root } = await opened(den, { room });
        const drawer = one(root, 'data-room-drawer');
        assert.ok(drawer, what);
        for (const name of changes) assert.equal(!!one(drawer, name), may, `${what}: ${name}`);
        assert.equal(!!one(drawer, 'data-room-staff'), staff, `${what}: Staff only`);
        assert.ok(one(drawer, 'data-room-tolerance'), `${what}: the tolerance, always`);
        assert.equal(findAll(drawer, attr('data-room-entry')).length, 3);
        closeAll(w, root);
    }
});

test("the queue's rows: each by entry and video, its title as it shows, the first never moving and nothing moving above it", async () => {
    const { w, root } = await opened();
    const rows = findAll(root, attr('data-room-entry'));
    assert.deepEqual(rows.map((r) => [r.attributes['data-room-entry'], r.attributes['data-room-video']]), [['31', ID], ['32', OTHER], ['33', THIRD]]);
    await until(() => /Second/.test(rows[1].textContent), "the second row's title");
    assert.match(rows[0].textContent, /Playing/);
    assert.equal(one(rows[0], 'data-room-up'), null);
    assert.equal(one(rows[0], 'data-room-down'), null);
    assert.equal(one(rows[1], 'data-room-up'), null, 'the second goes no higher');
    assert.equal(one(rows[2], 'data-room-down'), null, 'the last goes no lower');
    click(one(rows[1], 'data-room-down'));
    click(one(rows[2], 'data-room-up'));
    click(one(rows[0], 'data-room-remove'));
    click(one(root, 'data-room-clear'));
    assert.deepEqual(w.sent, [
        ['watch.move', { entry: '32', before: '' }],
        ['watch.move', { entry: '33', before: '32' }],
        ['watch.remove', { entry: '31' }],
        ['watch.clear', {}],
    ]);
    closeAll(w, root);
});

test('a link is added once the service says YouTube plays it outside YouTube; a missing one, one that plays only there, or one not checked sends nothing', async () => {
    const NEW = 'ccccccccccc';
    const GONE = 'ddddddddddd';
    const THERE = 'eeeeeeeeeee';
    const DOWN = 'fffffffffff';
    answers[`GET /api/youtube/${NEW}`] = { title: 'New', playable: true };
    answers[`GET /api/youtube/${THERE}`] = { title: 'Only there', playable: false };
    answers[`GET /api/youtube/${DOWN}`] = () => Promise.reject(new Error('the service is away'));
    const { w, root } = await opened();
    const link = one(root, 'data-room-link');
    const form = root.find((n) => n.localName === 'form');
    const tries = async (text) => {
        type(link, text);
        await wait();
        submit(form);
        await settle(30);
        await wait();
        return one(root, 'data-room-check')?.textContent || '';
    };
    const before = asked.length;
    assert.match(await tries('not a link'), /isn't a link to a YouTube video/);
    assert.match(await tries(`https://youtu.be/${OTHER}`), /in the queue already/);
    assert.equal(asked.slice(before).filter((a) => a.includes('/api/youtube/')).length, 0, 'nothing asked of YouTube for either');
    assert.match(await tries(`https://youtu.be/${GONE}`), /YouTube doesn't have this video/);
    assert.match(await tries(`https://www.youtube.com/watch?v=${THERE}&si=x`), /plays only on YouTube/);
    assert.match(await tries(`https://youtu.be/${DOWN}`), /Couldn't ask YouTube/);
    assert.deepEqual(w.sent, [], 'none sent');
    assert.equal(await tries(`https://m.youtube.com/shorts/${NEW}?feature=share`), '');
    assert.deepEqual(w.sent, [['watch.add', { video: NEW }]]);
    assert.equal(link.value, '');
    closeAll(w, root);
});

test("a full queue refuses an add before asking YouTube", async () => {
    const queue = Array.from({ length: MAX_QUEUE }, (_, i) => entry(String(100 + i), `v${String(i).padStart(10, '0')}`));
    const { w, root } = await opened(denOf(), { room: roomOf({ queue }) });
    type(one(root, 'data-room-link'), `https://youtu.be/${'g'.repeat(11)}`);
    await wait();
    submit(root.find((n) => n.localName === 'form'));
    await wait();
    assert.match(one(root, 'data-room-check').textContent, /The queue is full/);
    assert.deepEqual(w.sent, []);
    closeAll(w, root);
});

test("a channel's links: the den's text channels the member sees, the past day or week, sent as watch.channel", async () => {
    const { w, root } = await opened();
    const from = one(root, 'data-room-from');
    const options = findAll(one(from, 'data-room-from-channel'), (n) => n.localName === 'option');
    assert.deepEqual(options.map((o) => [o.attributes.value ?? o.value, o.textContent]), [['10', '#general'], ['11', '#clips']], 'text channels alone, no DM');
    click(one(from, 'data-room-from-add'));
    choose(one(from, 'data-room-from-channel'), '11');
    choose(one(from, 'data-room-days'), '1');
    await wait();
    click(one(root, 'data-room-from-add'));
    assert.deepEqual(w.sent, [['watch.channel', { channel_id: '10', days: 7 }], ['watch.channel', { channel_id: '11', days: 1 }]]);
    closeAll(w, root);
});

test('Staff only sends watch.staff, and the tolerance is kept in the browser', async () => {
    const { w, root } = await opened(denOf({ role: 'owner' }));
    const staff = one(root, 'data-room-staff');
    staff.checked = true;
    staff.dispatch('change', { target: staff, currentTarget: staff });
    assert.deepEqual(w.sent, [['watch.staff', { on: true }]]);
    const tolerance = one(root, 'data-room-tolerance');
    assert.equal(tolerance.value ?? tolerance.attributes.value, '3', "a browser that kept none reads 3, as v1.20.0's");
    choose(tolerance, '10');
    assert.equal(kept.get('DENS_WATCH_TOLERANCE'), '10');
    choose(tolerance, '3');
    closeAll(w, root);
});

test("the room's notices: the den's refusal, a channel's count and a video passed over, each in a line, dismissed by its ✕", async () => {
    for (const [roomSaid, kind, words] of [
        [{ refused: { channel_id: '5', what: 'watch.play', reason: 'staff_controls' }, at: 1 }, 'refused', /Staff only is on/],
        [{ added: { channel_id: '5', added: 4, left: 2 }, from: '10', at: 1 }, 'added', /Added 4 videos from #general; 2 more/],
    ]) {
        const { w, root } = await opened(denOf(), { roomSaid });
        const line = one(one(root, 'data-room-said'), 'data-room-notice', kind);
        assert.match(line.textContent, words);
        click(line.find((n) => n.localName === 'button'));
        assert.equal(w.cleared, 1);
        closeAll(w, root);
    }
    const { w, root } = await opened(denOf(), { room: roomOf({ viewers: ['1'] }) });
    assert.equal(one(root, 'data-room-said'), null, 'nothing to say');
    w.say({ call, room: roomOf({ viewers: ['1'], passed: THIRD }), den: denOf() });
    await until(() => /“Third”/.test(one(root, 'data-room-said')?.textContent || ''), 'the video passed over, by its title');
    click(one(root, 'data-room-notice', 'passed').find((n) => n.localName === 'button'));
    await wait();
    assert.equal(one(root, 'data-room-said'), null);
    closeAll(w, root);
});

test("in the call's window the room plays on the window's stage, its drawer beside it", async () => {
    setYouTubePlayers(true);
    // The page's own pane isn't shown while the call's is in its window.
    setPaneShown(false);
    const w = wire({ call, room: roomOf(), den: denOf() });
    openRoom(call, true, w);
    const win = { document: { addEventListener() {}, removeEventListener() {} }, matchMedia: () => ({ matches: true }) };
    const root = await draw(w, h(Pane, paneProps(denOf(), { win })));
    assert.equal(one(root, 'data-room-cell').attributes['data-room-cell'], 'window');
    assert.equal(one(root, 'data-room-stage').attributes['data-room-stage'], ID);
    assert.ok(one(root, 'data-room-drawer'));
    assert.equal(one(root, 'data-room-queue'), null, 'no sheet');
    closeAll(w, root);
});

test('as the member reads a text channel, the open room plays in the floating player, which its ✕ closes, and nowhere while the pane shows', async () => {
    setYouTubePlayers(true);
    setPaneShown(false);
    const w = wire({ call, room: roomOf(), den: denOf() });
    const state = { call, watched: [], share: null, room: roomOf(), den: denOf() };
    let root = await draw(w, h(FloatingPlayer, state));
    assert.equal(root.childNodes.length, 0, 'closed, nothing');
    mount(null, root);
    openRoom(call, true, w);
    root = await draw(w, h(FloatingPlayer, state));
    assert.equal(one(root, 'data-room-cell').attributes['data-room-cell'], 'float');
    assert.equal(one(root, 'data-room-stage').attributes['data-room-stage'], ID);
    mount(null, root);
    setPaneShown(true);
    root = await draw(w, h(FloatingPlayer, state));
    assert.equal(one(root, 'data-room-stage'), null, "the pane's stage has it");
    mount(null, root);
    setPaneShown(false);
    root = await draw(w, h(FloatingPlayer, { ...state, den: denOf({ watch: false }) }));
    assert.equal(one(root, 'data-room-stage'), null, 'nor for a den without rooms');
    mount(null, root);
    root = await draw(w, h(FloatingPlayer, state));
    click(root.find((n) => n.localName === 'button' && /close the room/.test(n.attributes['aria-label'] || '')));
    assert.equal(roomOpen(call), false);
    assert.deepEqual(w.sent.at(-1), ['watch.open', { open: false }]);
    closeAll(w, root);
});

test('on the phone layout the room docks over a text channel, kept out of sight while a share shows', async () => {
    setYouTubePlayers(true);
    setPaneShown(false);
    layout.wide = false;
    const w = wire({ call, room: roomOf(), den: denOf() });
    openRoom(call, true, w);
    const watched = [{ member: '2', label: 'Bob', stream: null, volume: 1 }];
    try {
        let root = await draw(w, h(DockedPlayerOf, { call, watched: [], share: null, room: roomOf(), den: denOf() }));
        assert.equal(one(root, 'data-room-cell').attributes['data-room-cell'], 'float');
        assert.ok(one(root, 'data-room-stage'));
        mount(null, root);
        root = await draw(w, h(DockedPlayerOf, { call, watched, share: null, room: roomOf(), den: denOf() }));
        const cell = one(root, 'data-room-cell');
        const next = () => root.find((n) => /^The next share/.test(n.attributes?.['aria-label'] || ''));
        assert.match(next().textContent, /2\/2/, 'the room is one of the two it shows, the newest');
        assert.equal(root.find((n) => n.localName === 'video'), null);
        click(next());
        await wait();
        assert.ok(root.find((n) => n.localName === 'video'), "Bob's share shows");
        assert.equal(one(root, 'data-room-cell'), cell, "the room's player stays, the same");
        assert.match(cell.parentNode.parentNode.attributes.class, /\bhidden\b/, 'out of sight');
        click(next());
        await wait();
        assert.doesNotMatch(cell.parentNode.parentNode.attributes.class, /\bhidden\b/, 'and back');
        mount(null, root);
        root = await draw(w, h(FloatingPlayer, { call, watched, share: null, room: roomOf(), den: denOf() }));
        assert.equal(root.childNodes.length, 0, 'the floating player shows nothing there');
        closeAll(w, root);
    } finally {
        layout.wide = true;
    }
});

test("on the phone layout the open room's tile opens its drawer as a sheet and its ✕ closes the room, and its notices stand under the stage while the sheet is closed", async () => {
    layout.wide = false;
    const roomSaid = { refused: { channel_id: '5', what: 'watch.add', reason: 'queued' }, at: 1 };
    const { w, root } = await opened(denOf(), { roomSaid });
    try {
        assert.ok(one(root, 'data-room-stage'), 'the player on the stage');
        assert.equal(one(root, 'data-room-drawer'), null, 'no drawer beside it');
        assert.match(one(root, 'data-call-foot').parentNode.textContent, /in the queue already/);
        assert.ok(one(root, 'data-room-queue'), "the open tile's button is the queue's");
        click(one(root, 'data-room-tile'));
        await wait();
        const sheet = one(root, 'data-room-sheet');
        assert.ok(one(sheet, 'data-room-drawer'));
        assert.ok(one(sheet, 'data-room-said'));
        assert.doesNotMatch(one(root, 'data-call-foot').parentNode.textContent, /in the queue already/, 'said once');
        assert.deepEqual(w.sent, [], 'the tile opened the sheet alone');
        click(sheet.find((n) => n.localName === 'button' && n.attributes['aria-label'] === 'Close'));
        await wait();
        assert.equal(one(root, 'data-room-sheet'), null);
        // Escape closes it too, the sheet holding the focus.
        click(one(root, 'data-room-tile'));
        await wait();
        const again = one(root, 'data-room-sheet');
        assert.equal(String(again.attributes.tabIndex ?? again.tabIndex), '-1');
        again.dispatch('keydown', { key: 'Escape', target: again, preventDefault() {}, stopPropagation() {} });
        await wait();
        assert.equal(one(root, 'data-room-sheet'), null);
        click(one(root, 'data-room-close'));
        await wait();
        assert.deepEqual(w.sent, [['watch.open', { open: false }]]);
        assert.equal(one(root, 'data-room-stage'), null);
    } finally {
        closeAll(w, root);
        layout.wide = true;
    }
});

// A conversation's place in the panes: one person's DMs in two of the
// member's dens mount as one pane, its threads built in each den's own
// terms; the header names each den with its host and shows a verified
// mark only where every den's check holds; the profile's place gives each
// den its own check, Compare codes and disappearing time; and the service
// hears of every thread shown, and Esc marks each read in its own den.
// What the page hands MessagePane is read from Preact's tree, since the
// pane is drawn elsewhere.

import { answers, asked, browser, button, click, dialog, findAll, has, hear, kept, list, press, sent, settle, status, type, until, view } from './page.js';
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { h, render as mount } from 'preact';
import { FakeDen, rowsAt } from './fakeden.js';

// The service hears which channel the page shows in each den on its
// stream; this keeps the last it said of each.
const focus = new Map();
globalThis.WebSocket = class extends globalThis.WebSocket {
    send(text) {
        const m = JSON.parse(text);
        if (m.t === 'focus') focus.set(m.d.den, m.d.channel);
    }
};
// Every key the page writes to the browser's storage, either kind.
const stored = [];
const setItem = globalThis.localStorage.setItem;
globalThis.localStorage.setItem = (k, v) => {
    stored.push(`local ${k}`);
    setItem(k, v);
};
const session = new Map();
globalThis.sessionStorage = {
    getItem: (k) => session.get(k) ?? null,
    setItem: (k, v) => {
        stored.push(`session ${k}`);
        session.set(k, String(v));
    },
    removeItem: (k) => session.delete(k),
};
// A den's thread served as the service pages it, where a test needs more
// than one page of it: by den, while set.
const paged = {};
const pageFetch = globalThis.fetch;
globalThis.fetch = async (path, opts = {}) => {
    const m = path.split('?')[0].match(/^\/api\/dens\/([^/]+)\/channels\/40\/messages$/);
    if (!m || !paged[m[1]] || (opts.method || 'GET') !== 'GET') return pageFetch(path, opts);
    const q = Object.fromEntries(new URL(path, 'http://localhost').searchParams);
    const page = await paged[m[1]].get({ ...q, limit: Number(q.limit) });
    return { ok: true, status: 200, headers: { get: () => null }, text: async () => JSON.stringify(page) };
};
// The box is a textarea, which the composer places the caret in.
Object.assign(Object.getPrototypeOf(document.createElement('textarea')), { value: '', setSelectionRange() {}, click() {} });
kept.set('DENS_VERIFIED_MARKS', 'always');
browser.open('/den/a/40');
const { Panes, got } = await import('./panes.js');
const { dens } = await import('../src/chat/denstore.js');
const { nav } = await import('../src/core/nav.js');
const { MessagePane } = await import('../src/chat/messages.jsx');
const { ProfileCard } = await import('../src/people.jsx');
const { candidates, dmsElsewhere, headerLabel, paneThread, threadsAt } = await import('../src/chat/conversation.jsx');

const root = document.createElement('div');
after(() => {
    mount(null, root);
    dens().stop();
});
const pane = (name) => root.find(has('data-pane', name));
const header = () => pane('chan').find((n) => n.localName === 'header');

// Bo is member 2 in den a and in den b, by the dens list's people, with a
// DM, 40, in each: a's has a message waiting, b's two. Cy, member 3 in a,
// is linked to nobody. Den a's owner turned disappearing messages off, b's
// on; the member verified Bo in both.
const BO = [{ den_id: 'a', member_id: '2' }, { den_id: 'b', member_id: '2' }];
const people = (version, linked = true, a = {}, b = {}) => ({ ...list(version, status('a', a), status('b', b)), people: linked ? [BO] : [] });
const den = (id, more = {}) => view(id, {
    keeps_identities: true, identities: { 2: { verified: true } },
    members: [{ id: '1', username: 'me', display_name: 'Me' }, { id: '2', username: 'bo', display_name: `Bo of ${id}`, identity: 'i' },
        { id: '3', username: 'cy', display_name: `Cy of ${id}`, identity: 'i' }],
    channels: [
        { id: '10', kind: 'text', name: `general-${id}`, position: 0 }, { id: '40', kind: 'dm', members: ['1', '2'] },
        { id: '41', kind: 'dm', members: ['1', '3'] }, { id: '50', kind: 'notes', members: ['1'] },
    ],
    read_states: [
        { channel_id: '10', mention_count: 0 },
        { channel_id: '40', mention_count: id === 'a' ? 1 : 2, last_message_id: '9', message_id: id === 'a' ? '8' : '7', last_message_at: id === 'a' ? 1000 : 2000 },
        { channel_id: '41', mention_count: 0, last_message_id: '5', message_id: '5' }, { channel_id: '50', mention_count: 0 },
    ],
    has_notes: true,
    ...more,
});
const stateA = den('a');
const stateB = den('b', { disappearing: true });
Object.assign(answers, {
    'GET /api/dens': people(1),
    'GET /api/dens/a/state': stateA,
    'GET /api/dens/b/state': stateB,
    'GET /api/dens/a/members/2': { bio: '' },
    'GET /api/dens/b/members/2': { bio: '' },
    'GET /api/dens/a/members/3': { bio: '' },
    'GET /api/dens/b/members/2/code': { mine: '1234 5678 9012 3456 7890' },
    'GET /api/dens/a/members/3/code': { mine: '1234 5678 9012 3456 7890' },
    'PUT /api/dens/a/channels/40/read': {},
    'PUT /api/dens/b/channels/40/read': {},
    'PUT /api/dens/b/dms/40/expiry': {},
    'POST /api/dens/a/notifications': {},
    'POST /api/dens/b/notifications': {},
});
for (const d of ['a', 'b']) {
    for (const c of ['10', '40', '41', '50']) answers[`GET /api/dens/${d}/channels/${c}/messages`] = { messages: [] };
}

// mounted is the component of type the page draws, MessagePane unless
// given, as its key, its props and its component, or null with none.
function mounted(type = MessagePane) {
    const walk = (v) => {
        if (!v || typeof v !== 'object') return null;
        if (v.type === type) return v;
        for (const c of v.__k || []) {
            const found = walk(c);
            if (found) return found;
        }
        return null;
    };
    const v = walk(root.__k);
    return v && { key: v.key, props: v.props, component: v.__c };
}
const threadKeys = () => mounted()?.props.threads?.map((t) => `${t.den}:${t.channel.id}`).join(' ') || '';
const threadDens = () => mounted()?.props.threads?.map((t) => t.den).join(' ') || '';
const headerDens = () => findAll(header(), has('data-header-den')).map((n) => `${n.attributes['data-header-den']}|${n.textContent}|${n.attributes.title}`);
const at = async (path, what) => {
    await until(() => browser.path() === path, what);
    await settle(20);
};

// The pure parts, which draw nothing.

const inStore = (v, typing = new Map()) => ({ view: v, error: '', loaded: true, online: new Set(), typing, newDevice: null });

test("a conversation's threads go by den ID whatever the address, each built in its own den's terms", () => {
    const states = new Map([['a', inStore(stateA)], ['b', inStore(stateB, new Map([['40', new Map([['2', 1]])]]))]]);
    const listed = people(1);
    for (const at of ['a', 'b']) {
        assert.deepEqual(threadsAt(listed, states, at, '40').map((t) => t.key), ['a:40', 'b:40'], `at ${at}`);
    }
    assert.deepEqual(threadsAt(listed, states, 'a', '41').map((t) => t.key), ['a:41'], 'Cy is linked to nobody');
    assert.deepEqual(threadsAt(listed, states, 'a', '10'), [], 'a text channel is no conversation');
    assert.deepEqual(threadsAt(people(1, false), states, 'b', '40').map((t) => t.key), ['b:40'], 'with nobody linked');
    // A den that let this device go is in no conversation, and its own DM
    // still opens, alone.
    const gone = new Map([['a', inStore(stateA)], ['b', inStore({ ...stateB, state: 'revoked' })]]);
    assert.deepEqual(threadsAt(people(1, true, {}, { state: 'revoked' }), gone, 'b', '40').map((t) => t.key), ['b:40']);

    const links = (d) => ({ denID: d });
    const built = threadsAt(listed, states, 'a', '40').map((t) => paneThread(t, states.get(t.denID), true, links(t.denID)));
    assert.deepEqual(built.map((t) => [t.den, t.name, t.host, t.url, t.channel.id, t.me.id, t.dm.display_name, t.members.get('2').display_name]),
        [['a', 'Den a', 'a.example', 'https://a.example', '40', '1', 'Bo of a', 'Bo of a'], ['b', 'Den b', 'b.example', 'https://b.example', '40', '1', 'Bo of b', 'Bo of b']]);
    assert.deepEqual(built.map((t) => [t.readPosition, t.lastMessage, t.lastAt, t.gate, t.closed, t.verified, t.offline]),
        [['8', '9', 1000, '', '', true, false], ['7', '9', 2000, '', '', true, false]]);
    assert.deepEqual(built.map((t) => t.typing.map((m) => m.display_name).join()), ['', 'Bo of b'], "who is typing, each den's own");
    assert.deepEqual(built.map((t) => [t.emoji.denID, t.links.denID]), [['a', 'a'], ['b', 'b']], "each den's emoji and links");
    const again = paneThread(threadsAt(listed, states, 'a', '40')[1], states.get('b'), true, links('b'));
    assert.equal(again.emoji === built[1].emoji, true, "a den's emoji are the same value while they stay the same, so a text's parse holds");
    assert.deepEqual(Object.keys(built[0]).sort(), ['changes', 'channel', 'channels', 'closed', 'collections', 'den', 'dm', 'emoji', 'gate', 'hasCollections', 'host', 'keys',
        'lastAt', 'lastMessage', 'limits', 'links', 'me', 'members', 'name', 'offline', 'readPosition', 'retention', 'role', 'spoilers', 'state', 'typing', 'url', 'verified']);

    const notes = threadsAt(listed, states, 'b', '50').map((t) => paneThread(t, states.get(t.denID), true, links(t.denID)));
    assert.deepEqual(notes.map((t) => [t.den, t.channel.kind, t.dm]), [['a', 'notes', null], ['b', 'notes', null]], "every den's notes are one conversation");
});

test('the dens that can bring a thread are the ones people names the person in, or for the notes every den', () => {
    const listed = { ...people(1), dens: [status('a'), status('b'), status('c')] };
    const dm = { id: '40', kind: 'dm', members: ['1', '2'] };
    assert.deepEqual(candidates(listed, 'a', dm, '1'), ['a', 'b']);
    assert.deepEqual(candidates(listed, 'a', { id: '41', kind: 'dm', members: ['1', '3'] }, '1'), ['a'], 'someone linked to nobody');
    assert.deepEqual(candidates(listed, 'b', { id: '50', kind: 'notes', members: ['1'] }, '1'), ['b', 'a', 'c']);
    assert.deepEqual(candidates(null, 'a', dm, '1'), ['a'], 'before the list is in');
});

test("the way back counts every DM but the conversation's threads, and a header's label names each den with its host", () => {
    const dms = [status('a', { dm_mentions: 3, dm_unread: 2 }), status('b', { dm_mentions: 2, dm_unread: 1 }), status('c', { state: 'revoked', dm_mentions: 9, dm_unread: 9 })];
    const thread = (d, r) => ({ view: { state: 'connected' }, channel: { kind: 'dm' }, read: { mention_count: 0, ...r }, denID: d });
    assert.deepEqual(dmsElsewhere(dms, [thread('a', { mention_count: 1, message_id: '1', last_message_id: '2' })]), { mentions: 4, unread: true });
    assert.deepEqual(dmsElsewhere(dms, [thread('a', { mention_count: 3, message_id: '1', last_message_id: '2' }),
        thread('b', { mention_count: 2, message_id: '1', last_message_id: '2' })]), { mentions: 0, unread: true }, "one of a's DMs still waits");
    assert.deepEqual(dmsElsewhere(dms, [thread('a', { mention_count: 3, closed: true, message_id: '1', last_message_id: '2' })]), { mentions: 5, unread: true },
        'a closed DM is in no count');
    assert.equal(headerLabel({ display_name: 'Bo', username: 'bo' }, [{ name: 'Den a', host: 'a.example' }, { name: 'Den b', host: 'b.example' }]),
        'Bo @bo, in Den a (a.example) and Den b (b.example)');
});

// The page.

test("a DM's address of either thread opens the one conversation, each den's thread handed to the pane by den ID", async () => {
    mount(h(Panes), root);
    await until(() => threadDens() === 'a b', 'both threads');
    const shown = mounted();
    assert.deepEqual(Object.keys(shown.props).sort(), ['at', 'kind', 'onCompare', 'onProfile', 'onSide', 'onTyping', 'threads']);
    assert.equal(shown.props.kind, 'dm');
    assert.equal(shown.props.at, 'a');
    assert.deepEqual(shown.props.threads.map((t) => t.dm.display_name), ['Bo of a', 'Bo of b']);

    nav().dm('b', '40', 'chan');
    await at('/den/b/40', "the other den's thread");
    await until(() => mounted()?.props.at === 'b', 'the pane told the other address');
    assert.equal(mounted().component === shown.component, true, 'the same pane, the address a thread of the conversation it shows');
    assert.equal(threadDens(), 'a b');
});

test('a DM linked to nobody, at the address v1.18 gave it, opens alone, its header naming its den since two are joined', async () => {
    nav().dm('a', '41', 'chan');
    await at('/den/a/41', "Cy's DM");
    await until(() => threadKeys() === 'a:41', "Cy's pane");
    assert.equal(threadDens(), 'a');
    assert.deepEqual(headerDens(), ['a|Den a|a.example']);
    assert.ok(header().find(has('data-expiry-badge')) === null && /Cy of a/.test(header().textContent));
});

test("people changing under the page turns two threads into one and back, and the pane stays the one it was", async () => {
    nav().dm('a', '40', 'chan');
    await at('/den/a/40', "Bo's DM");
    await until(() => threadDens() === 'a b', 'both threads');
    const first = mounted().component;
    hear({ t: 'dens', d: people(2, false) });
    await until(() => threadDens() === 'a', 'the link gone');
    assert.equal(mounted().component === first, true, 'the same pane');
    assert.equal(header().find(has('data-verified-mark')) !== null, true, "one thread's own check, as before");
    hear({ t: 'dens', d: people(3) });
    await until(() => threadDens() === 'a b', 'the link back');
    assert.equal(mounted().component === first, true, 'still the same pane');
});

test("the header names each den with its host, and its mark shows only where the member verified the account in each den", async () => {
    assert.deepEqual(headerDens(), ['a|Den a|a.example', 'b|Den b|b.example']);
    const who = header().find((n) => n.localName === 'button' && /Bo of a/.test(n.textContent));
    assert.equal(who.attributes['aria-label'], 'Bo of a @bo, in Den a (a.example) and Den b (b.example)');
    const mark = () => header().find(has('data-verified-mark'));
    assert.equal(mark()?.find((n) => n.localName === 'button')?.attributes['aria-label'], 'You verified Bo of a in each den');
    assert.equal(header().find(has('data-expiry-badge')) === null, true, "no disappearing badge: b's time is b's alone");

    hear({ t: 'den', d: { den: 'b', events: [{ t: 'identities', d: { 2: { verified: false } } }] } });
    await until(() => !mark(), 'the mark gone with one den unverified');
    assert.equal(threadDens(), 'a b');
    hear({ t: 'den', d: { den: 'b', events: [{ t: 'identities', d: { 2: { verified: true } } }] } });
    await until(() => mark(), 'the mark back');
});

test("the profile's place names each den's check for its den, and opens that den's codes for that den's member", async () => {
    await until(() => pane('side').find(has('data-thread-dens')), "each den's part");
    const row = (d) => pane('side').find(has('data-thread-den', d));
    assert.deepEqual(findAll(pane('side'), has('data-thread-den')).map((n) => n.attributes['data-thread-den']), ['a', 'b']);
    assert.deepEqual(['a', 'b'].map((d) => [row(d).find(has('data-thread-den-name')).textContent, row(d).find(has('data-thread-den-host')).textContent]),
        [['Den a', 'a.example'], ['Den b', 'b.example']]);
    assert.deepEqual(['a', 'b'].map((d) => row(d).find(has('data-verified-mark')).find((n) => n.localName === 'button').attributes['aria-label']),
        ['You verified Bo of a in Den a', 'You verified Bo of b in Den b']);
    const profile = pane('side').find(has('data-profile'));
    assert.equal(profile.find(has('data-verified-mark')) === null, true, "the profile's own mark, one den's, goes");
    assert.equal(findAll(profile, button('Compare codes again')).length, 0, 'and so does its Compare');

    click(row('b').find(button('Compare codes again')));
    await until(() => root.find(dialog), 'the codes');
    await until(() => asked.includes('GET /api/dens/b/members/2/code'), "den b's codes for its Bo");
    assert.equal(asked.includes('GET /api/dens/a/members/2/code'), false);
    click(root.find(dialog).find(has('aria-label', 'Close')));
    await until(() => !root.find(dialog), 'the codes closed');
});

test("the lock opens the profile's place, where each den's codes are, and never closes it; one thread's lock opens its codes", async () => {
    const codes = () => asked.filter((k) => /^GET \/api\/dens\/[ab]\/members\/\d+\/code$/.test(k)).length;
    const before = codes();
    const lock = () => header().find(has('aria-label', 'End-to-end encrypted: compare codes'));
    const listed = () => pane('side').find(has('data-thread-dens')) !== null;
    click(header().find((n) => n.localName === 'button' && n.attributes['aria-label'] === 'Profile'));
    await until(() => pane('side').childNodes.length === 0, 'the side closed');
    click(lock());
    await until(listed, "each den's part");
    assert.equal(root.find(dialog) === null, true, 'no one den\'s codes');
    assert.equal(codes(), before);
    click(lock());
    mounted().props.onSide();
    await settle(30);
    assert.equal(listed(), true, 'still open');

    nav().dm('a', '41', 'chan');
    await at('/den/a/41', "Cy's DM");
    await until(() => threadKeys() === 'a:41', "Cy's pane");
    click(lock());
    await until(() => asked.includes('GET /api/dens/a/members/3/code'), "Cy's codes");
    click(root.find(dialog).find(has('aria-label', 'Close')));
    await until(() => !root.find(dialog), 'the codes closed');
    nav().dm('a', '40', 'chan');
    await at('/den/a/40', "Bo's DM");
    await until(() => threadDens() === 'a b', 'both threads');
});

test("a den's disappearing time is set in its own row, and goes to its own den and DM", async () => {
    const row = (d) => pane('side').find(has('data-thread-den', d));
    assert.equal(row('a').find(has('data-expiry-setting')) === null, true, "den a's owner left disappearing messages off");
    const setting = row('b').find(has('data-expiry-setting'));
    assert.equal(setting.find((n) => n.localName === 'span').textContent.trim(), 'Disappearing messages in Den b');
    setting.find((n) => n.localName === 'select').dispatch('change', { currentTarget: { value: '86400' } });
    await until(() => root.find(dialog), 'the confirm');
    click(root.find(dialog).find(button('Turn on')));
    await until(() => sent['PUT /api/dens/b/dms/40/expiry'], 'the time sent');
    assert.deepEqual(sent['PUT /api/dens/b/dms/40/expiry'], { expires_after: 86400 });
    assert.equal(asked.includes('PUT /api/dens/a/dms/40/expiry'), false);
});

test("a den that's offline says so in its own row, and stays in the conversation", async () => {
    const offline = () => findAll(pane('side'), has('data-thread-den-offline')).map((n) => n.textContent);
    assert.deepEqual(offline(), []);
    hear({ t: 'dens', d: people(4, true, {}, { state: 'offline' }) });
    await until(() => offline().length === 1, 'the offline den');
    assert.equal(pane('side').find(has('data-thread-den', 'b')).find(has('data-thread-den-offline')).textContent, 'Offline');
    assert.equal(threadDens(), 'a b');
    assert.deepEqual(mounted().props.threads.map((t) => t.offline), [false, true]);
    hear({ t: 'dens', d: people(5) });
    await until(() => offline().length === 0, 'connected again');
});

test("a card or codes the pane opens for another den's member open in that den", async () => {
    await until(() => !root.find(dialog), 'nothing open');
    const bo = dens().den('b').view.members.find((m) => m.id === '2');
    mounted().props.onProfile('b', bo, null);
    await until(() => root.find(dialog) && /Bo of b/.test(root.find(dialog).textContent), "den b's card");
    assert.equal(asked.includes('GET /api/dens/b/members/2'), true, 'its profile asked of den b');
    // Every check a card shows in a conversation of several dens is named
    // for its den, the address's den's too.
    assert.deepEqual([mounted(ProfileCard).props.denID, mounted(ProfileCard).props.where], ['b', 'in Den b']);
    click(root.find(dialog).find(has('aria-label', 'Close')));
    await until(() => !root.find(dialog), 'the card closed');
    const who = () => header().find((n) => n.localName === 'button' && /^Bo of a @bo,/.test(n.attributes['aria-label'] || ''));
    click(who());
    await until(() => mounted(ProfileCard), "den a's card from the header");
    assert.deepEqual([mounted(ProfileCard).props.denID, mounted(ProfileCard).props.where], ['a', 'in Den a']);
    click(root.find(dialog).find(has('aria-label', 'Close')));
    await until(() => !root.find(dialog), 'the card closed');

    mounted().props.onCompare('b', bo);
    await until(() => root.find(dialog), 'the codes');
    assert.equal(asked.filter((k) => k === 'GET /api/dens/b/members/2/code').length, 2, "den b's codes again, for its Bo");
    click(root.find(dialog).find(has('aria-label', 'Close')));
    await until(() => !root.find(dialog), 'the codes closed');

    // A DM of one thread names nothing, as before.
    nav().dm('a', '41', 'chan');
    await at('/den/a/41', "Cy's DM");
    await until(() => threadKeys() === 'a:41', "Cy's pane");
    click(header().find((n) => n.localName === 'button' && /^Cy of a @cy,/.test(n.attributes['aria-label'] || '')));
    await until(() => mounted(ProfileCard), "Cy's card");
    assert.deepEqual([mounted(ProfileCard).props.denID, mounted(ProfileCard).props.where], ['a', undefined]);
    click(root.find(dialog).find(has('aria-label', 'Close')));
    await until(() => !root.find(dialog), 'the card closed');
    nav().dm('a', '40', 'chan');
    await at('/den/a/40', "Bo's DM");
    await until(() => threadDens() === 'a b', 'both threads');
});

test('the service hears of every thread shown, and of those let go as the page moves', async () => {
    await until(() => focus.get('a') === '40' && focus.get('b') === '40', 'both dens told');
    nav().den('a', '10', 'chan');
    await at('/den/a/10', "den a's channel");
    await until(() => focus.get('a') === '10' && focus.get('b') === '', 'b let go');
    nav().dm('b', '40', 'chan');
    await at('/den/b/40', "den b's thread");
    await until(() => focus.get('a') === '40' && focus.get('b') === '40', 'both told again');
    nav().dm('a', '40', 'chan');
    await at('/den/a/40', "den a's thread");
    await settle(30);
    assert.deepEqual([focus.get('a'), focus.get('b')], ['40', '40'], 'a move within the conversation keeps both');
    hear({ t: 'dens', d: people(6, false) });
    await until(() => focus.get('b') === '', "b let go as the link goes");
    assert.equal(focus.get('a'), '40');
    hear({ t: 'dens', d: people(7) });
    await until(() => focus.get('b') === '40', 'and told again as it comes back');
});

test('Esc marks every thread read, each in its own den', async () => {
    // The pane may mark what it shows read itself, so Esc's own are
    // counted.
    await settle(30);
    const count = (d) => asked.filter((k) => k === `PUT /api/dens/${d}/channels/40/read`).length;
    const before = [count('a'), count('b')];
    press('Escape');
    await until(() => count('a') > before[0] && count('b') > before[1], 'both read');
    assert.deepEqual([sent['PUT /api/dens/a/channels/40/read'], sent['PUT /api/dens/b/channels/40/read']], [{ message_id: '9' }, { message_id: '9' }]);
});

test("every den's notes open as one conversation, their header naming each den", async () => {
    nav().dm('b', '50', 'chan');
    await at('/den/b/50', "den b's notes");
    await until(() => mounted()?.props.kind === 'notes' && threadDens() === 'a b', 'the notes of both');
    assert.equal(mounted().props.at, 'b');
    const notes = pane('chan').find(has('data-notes-header'));
    assert.deepEqual(findAll(notes, has('data-header-den')).map((n) => `${n.attributes['data-header-den']}|${n.attributes.title}`), ['a|a.example', 'b|b.example']);
    assert.equal(pane('side').childNodes.length, 0, 'nothing beside them');
});

test("the header's Mute mutes every thread, and shows muted only where every thread is", async () => {
    nav().dm('a', '40', 'chan');
    await at('/den/a/40', "Bo's DM");
    const { startNotifications } = await import('../src/core/notify.js');
    startNotifications(() => {});
    const bell = () => header().find((n) => n.localName === 'button' && /^(Mute|Unmute) the DM/.test(n.attributes['aria-label'] || ''));
    await until(() => threadDens() === 'a b', 'both threads');
    const threads = mounted().props.threads;
    hear({ t: 'notifications', d: { dms: true, muted: {} } });
    await until(() => bell(), 'the bell');
    assert.equal(mounted().props.threads === threads, true, 'the pane is handed the same threads while nothing of theirs changed');
    assert.equal(bell().attributes['aria-pressed'], 'false');
    click(bell());
    await until(() => sent['POST /api/dens/a/notifications'] && sent['POST /api/dens/b/notifications'], 'both muted');
    assert.deepEqual([sent['POST /api/dens/a/notifications'], sent['POST /api/dens/b/notifications']], [{ channel: '40', muted: true }, { channel: '40', muted: true }]);
    hear({ t: 'notifications', d: { dms: true, muted: { b: { channels: ['40'] } } } });
    await settle(30);
    assert.equal(bell().attributes['aria-pressed'], 'false', 'one thread muted is not the conversation muted');
    hear({ t: 'notifications', d: { dms: true, muted: { a: { channels: ['40'] }, b: { channels: ['40'] } } } });
    await until(() => bell().attributes['aria-pressed'] === 'true', 'muted where both are');
});

test("a den whose name is markup, or copies the other's, reads as its own text with its own host", async () => {
    nav().dm('a', '40', 'chan');
    await at('/den/a/40', "Bo's DM");
    for (const [v, name] of [[8, '<b onclick="x">Den a</b>'], [9, 'Den a']]) {
        hear({ t: 'dens', d: people(v, true, {}, { name }) });
        await until(() => headerDens()[1] === `b|${name}|b.example`, `den b named ${name}`);
        assert.deepEqual(headerDens(), ['a|Den a|a.example', `b|${name}|b.example`]);
        assert.equal(findAll(pane('chan'), (n) => n.localName === 'b').length, 0, 'no element of its making');
        await until(() => pane('side').find(has('data-thread-den', 'b'))?.find(has('data-thread-den-name')).textContent === name, 'its row');
        assert.equal(pane('side').find(has('data-thread-den', 'b')).find(has('data-thread-den-host')).textContent, 'b.example');
        assert.equal(findAll(pane('side'), (n) => n.localName === 'b').length, 0);
    }
    // The name may be cut short, the host only wraps, whole: nothing from
    // its row down to it cuts.
    const li = pane('side').find(has('data-thread-den', 'b'));
    const chain = [];
    const down = (n) => {
        if (n.attributes?.['data-thread-den-host'] !== undefined) return true;
        for (const c of n.childNodes || []) {
            if (down(c)) {
                chain.push(n.attributes?.class || '');
                return true;
            }
        }
        return false;
    };
    down(li);
    const host = li.find(has('data-thread-den-host')).attributes.class;
    assert.deepEqual([/\bbreak-all\b/.test(host), [host, ...chain].some((c) => /\b(truncate|max-w-|overflow-)/.test(c))], [true, false]);
    assert.match(li.find(has('data-thread-den-name')).attributes.class, /\btruncate\b/);
});

// The box, as the pane draws it: its text, and the den it sends through.
const box = () => pane('chan').find(has('data-message-box'));
const via = () => pane('chan').find(has('data-via'))?.attributes['data-via'] ?? '';
const marked = () => findAll(pane('chan'), has('data-uid')).filter((n) => (n.attributes.class || '').includes('bg-warning/20')).map((n) => n.attributes['data-uid']);
async function write(text) {
    const b = box();
    b.selectionStart = text.length;
    type(b, text);
    await settle();
}

test("the address moving to the conversation's other thread keeps the pane, its box's text and its den; another conversation's mounts a new one", async () => {
    hear({ t: 'dens', d: people(10) });
    await until(() => headerDens()[1] === 'b|Den b|b.example' && box() && via(), 'the box, den b named as before');
    await write('held words');
    const first = mounted().component;
    const sending = via();
    nav().dm('b', '40', 'chan');
    await at('/den/b/40', "den b's thread");
    await until(() => mounted()?.props.at === 'b', 'the pane told the address');
    assert.equal(mounted().component === first, true, 'the same pane');
    assert.deepEqual([box().value, via()], ['held words', sending]);

    nav().dm('a', '41', 'chan');
    await at('/den/a/41', "Cy's DM");
    await until(() => mounted()?.props.threads.length === 1 && box(), "Cy's pane");
    assert.equal(mounted().component === first, false, 'a new pane for another conversation');
    assert.equal(box().value, '');
});

test("a link to a message of the other thread, opened at this thread's address, lands on it", async () => {
    const times = Array.from({ length: 150 }, (_, i) => Date.UTC(2026, 0, 1) + i * 60000);
    paged.b = new FakeDen('b', rowsAt(times, { first: 1000, channel: '40', author: '2' }).map((m) => ({ ...m, ref: `b-${m.id}`, shown: `b-${m.id}/1` })));
    nav().dm('a', '40', 'chan');
    await at('/den/a/40', "Bo's DM");
    await until(() => findAll(pane('chan'), has('data-den', 'b')).length > 0, "den b's messages");
    const first = mounted().component;
    got.links.open('b', '40', '1000');
    await at('/den/b/40', "den b's thread");
    await until(() => marked().includes('b/1000'), 'the message marked');
    assert.equal(mounted().component === first, true, 'the pane that took the jump');
    delete paged.b;
});

test('the conversation keeps nothing in the browser: not its text, the den picked, the thread moved to, nor its threads parting and merging', async () => {
    nav().dm('a', '40', 'chan');
    await at('/den/a/40', "Bo's DM");
    await until(() => box() && via(), 'the box and its den');
    stored.length = 0;
    await write('kept nowhere');
    const other = via() === 'a' ? 'b' : 'a';
    click(pane('chan').find(has('data-via')));
    await until(() => root.find(has('data-via-option', other)), "the box's menu");
    click(root.find(has('data-via-option', other)));
    await until(() => via() === other, 'the den picked');
    nav().dm('b', '40', 'chan');
    await at('/den/b/40', "den b's thread");
    hear({ t: 'dens', d: people(11, false) });
    await until(() => threadDens() === 'b', 'parted');
    hear({ t: 'dens', d: people(12) });
    await until(() => threadDens() === 'a b', 'merged again');
    await settle(30);
    assert.deepEqual(stored, [], 'no key written to either storage');
});

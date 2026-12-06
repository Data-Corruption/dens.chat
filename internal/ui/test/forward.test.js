// Forward, checked without a browser: the places it lists across two
// dens, and those it leaves out; a forward's mark, with no Edit or tick
// under it; and no Swap for its file among the member's own.

import './dom.js';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { h, render as mount } from 'preact';
import { forwardList } from '../src/core/switcher.js';
import { MessageRow, editable } from '../src/chat/messages.jsx';
import { swappable } from '../src/yourden.jsx';

globalThis.window = { matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) };

const HOME = 'home';
const OTHER = 'other';
const dens = [{ den_id: HOME, name: 'Home Den' }, { den_id: OTHER, name: 'Game Club' }];
const home = {
    state: 'connected', seal: true, forward: true, has_notes: true,
    me: { id: '1' },
    members: [{ id: '1', username: 'alice', display_name: 'Alice' }, { id: '2', username: 'bob', display_name: 'Bob Stone' },
        { id: '3', username: 'cy', display_name: 'Cy', left_at: 5 }],
    groups: [],
    channels: [
        { id: '10', kind: 'text', name: 'general', position: 0 },
        { id: '11', kind: 'voice', name: 'Lounge', position: 1 },
        { id: '90', kind: 'dm', members: ['1', '2'] },
        { id: '91', kind: 'dm', members: ['1', '3'] },
        { id: '95', kind: 'notes', members: ['1'] },
    ],
    read_states: [],
};
const other = {
    state: 'connected', seal: true, forward: true, has_notes: true,
    me: { id: '7' },
    members: [{ id: '7', username: 'alice', display_name: 'Alice' }, { id: '8', username: 'gabe', display_name: 'Gabe' }, { id: '9', username: 'zed', display_name: 'Zed' }],
    groups: [],
    channels: [{ id: '20', kind: 'text', name: 'general', position: 0 }, { id: '30', kind: 'dm', members: ['7', '8'] }],
    read_states: [],
};
const names = (list) => list.map((e) => `${e.den === HOME ? 'home' : 'other'}:${e.kind}:${e.name}:${e.id}`);

test("Forward lists every place a message can go, the open den's first, and no voice channel, den or DM with someone gone", () => {
    const views = new Map([[HOME, home], [OTHER, other]]);
    assert.deepEqual(names(forwardList(dens, views, OTHER, '')),
        ['other:text:general:20', 'other:dm:Gabe:30', 'home:text:general:10', 'home:dm:Bob Stone:90', 'home:notes:Notes:95'], 'the notes once, where they were made');
    assert.deepEqual(names(forwardList(dens, views, HOME, 'gen')), ['home:text:general:10', 'other:text:general:20']);
    assert.deepEqual(names(forwardList(dens, views, HOME, 'lou')), []);
    assert.deepEqual(names(forwardList(dens, views, HOME, 'cy')), []);
});

test("a den that keeps no forward's mark gets none in its channels, one offline none at all, and a device without the seal none sealed", () => {
    const older = new Map([[HOME, { ...home, forward: false }], [OTHER, { ...other, state: 'offline' }]]);
    assert.deepEqual(names(forwardList(dens, older, HOME, '')), ['home:dm:Bob Stone:90', 'home:notes:Notes:95']);
    const unsealed = new Map([[HOME, { ...home, seal: false }], [OTHER, null]]);
    assert.deepEqual(names(forwardList(dens, unsealed, HOME, '')), ['home:text:general:10']);
});

// Bob in home is Gabe in other, by the dens list's people.
const NOW = 100_000;
const LINK = [{ den_id: HOME, member_id: '2' }, { den_id: OTHER, member_id: '8' }];
const hosted = dens.map((d) => ({ ...d, url: `https://${d.den_id}.example` }));
const at = (v, id, when, more = {}) => ({ ...v, read_states: [...v.read_states, { channel_id: id, last_message_id: id, message_id: id, mention_count: 0, last_message_at: when }], ...more });
const linked = (h = {}, o = {}) => new Map([[HOME, at(home, '90', 1000, h)], [OTHER, at(other, '30', 2000, o)]]);

test('Forward lists a linked person once, through the newest thread whose den is connected and holds the seal, naming that den and its host', () => {
    assert.deepEqual(names(forwardList(hosted, linked(), HOME, '', [LINK], NOW)),
        ['home:text:general:10', 'home:notes:Notes:95', 'other:text:general:20', 'other:dm:Gabe:30'], "through other, the newer, as its account there");
    for (const o of [{ state: 'offline' }, { seal: false }]) {
        const list = forwardList(hosted, linked({}, o), OTHER, '', [LINK], NOW);
        assert.deepEqual(names(list).filter((n) => !n.includes(':text:')), ['home:dm:Bob Stone:90', 'home:notes:Notes:95'], `the newer den ${JSON.stringify(o)}: through home`);
        const bob = list.find((e) => e.kind === 'dm');
        assert.deepEqual([bob.den, bob.id, bob.key, bob.detail], [HOME, '90', 'home:dm:90', '@bob'], 'what the pick sends to');
        assert.deepEqual(bob.dens, [{ id: HOME, name: 'Home Den', host: 'home.example' }]);
    }
    assert.deepEqual(names(forwardList(hosted, linked(), HOME, 'gabe', [LINK], NOW)), ['other:dm:Gabe:30'], "matched by either account's names");
    assert.deepEqual(names(forwardList(hosted, linked(), HOME, 'stone', [LINK], NOW)), ['other:dm:Gabe:30']);
    // A den far ahead of this device's clock says nothing of which is newest.
    assert.deepEqual(names(forwardList(hosted, new Map([[HOME, at(home, '90', 1000)], [OTHER, at(other, '30', NOW + 3600_000)]]), HOME, 'stone', [LINK], NOW)),
        ['home:dm:Bob Stone:90']);
});

test('with one den joined, a DM and the notes still name the den they go through', () => {
    const list = forwardList([hosted[0]], new Map([[HOME, home]]), HOME, '', [], NOW);
    assert.deepEqual(list.map((e) => [e.key, e.dens.map((d) => `${d.name} ${d.host}`)]),
        [['home:text:10', []], ['home:dm:90', ['Home Den home.example']], ['home:notes:95', ['Home Den home.example']]]);
});

test("a person with no thread to go through isn't offered: every den offline, without the seal, or without them", () => {
    const bob = (views) => forwardList(hosted, views, HOME, '', [LINK], NOW).filter((e) => e.kind === 'dm');
    assert.deepEqual(bob(linked({ state: 'offline' }, { state: 'offline' })), []);
    assert.deepEqual(bob(linked({ seal: false }, { state: 'offline' })), []);
    assert.deepEqual(bob(linked({ seal: false }, { seal: false })), []);
    const gone = { members: home.members.map((m) => (m.id === '2' ? { ...m, left_at: 9 } : m)) };
    assert.deepEqual(bob(linked(gone, { state: 'offline' })), [], 'Bob left home, and other is offline');
    assert.deepEqual(bob(linked(gone)).map((e) => e.key), ['other:dm:30']);
});

test('Forward lists the notes once: the newest a connected den with the seal holds, or where none is made the first such den that keeps them', () => {
    const notesIn = (id, when) => ({ channels: [...other.channels, { id, kind: 'notes', members: ['7'] }],
        read_states: [{ channel_id: '30', mention_count: 0 }, { channel_id: id, last_message_id: id, message_id: id, mention_count: 0, last_message_at: when }] });
    const notes = (views) => forwardList(hosted, views, HOME, '', [], NOW).filter((e) => e.kind === 'notes').map((e) => e.key);
    const homeNotes = { read_states: [{ channel_id: '95', last_message_id: '95', message_id: '95', mention_count: 0, last_message_at: 1000 }] };
    assert.deepEqual(notes(new Map([[HOME, { ...home, ...homeNotes }], [OTHER, { ...other, ...notesIn('25', 2000) }]])), ['other:notes:25'], 'the newer');
    assert.deepEqual(notes(new Map([[HOME, { ...home, ...homeNotes }], [OTHER, { ...other, ...notesIn('25', 500) }]])), ['home:notes:95']);
    const unmade = { ...home, channels: home.channels.filter((c) => c.kind !== 'notes') };
    assert.deepEqual(notes(new Map([[HOME, unmade], [OTHER, other]])), ['home:notes:'], "none made: the first den that keeps them, by the list's order");
    assert.deepEqual(notes(new Map([[HOME, { ...home, state: 'offline' }], [OTHER, other]])), ['other:notes:'], "home's notes offline: made at other");
    assert.deepEqual(notes(new Map([[HOME, { ...home, seal: false }], [OTHER, { ...other, state: 'offline' }]])), [], 'nowhere to send them');
});

function find(node, match) {
    if (node.nodeType === 1 && match(node)) return node;
    for (const child of node.childNodes || []) {
        const found = find(child, match);
        if (found) return found;
    }
    return null;
}

test('a forward shows as forwarded, and its author may forward or delete it, not edit or tick it', () => {
    const root = document.createElement('div');
    const me = { id: '7', username: 'bob', display_name: 'Bob' };
    const m = { id: '10', channel_id: '2', author_id: '7', created_at: Date.UTC(2026, 10, 6, 12), revision: 1, text: '[ ] milk', forwarded: true };
    assert.equal(editable(m, me), false);
    assert.equal(editable({ ...m, forwarded: false }, me), true);
    const none = () => {};
    mount(h(MessageRow, {
        m, author: me, me, canReply: true, canEdit: editable(m, me), canForward: true, canDelete: true, link: '', editorNames: [], candidates: [], canReact: false,
        menuOpen: true, nameOf: () => '', onReact: none, onReactPick: none, onRemoveReactions: none, onUpdated: none, onPolled: none, onMenu: none,
        onReply: none, onEdit: none, onForward: none, onEditDone: none, onDelete: none, onJump: none, onView: none, onProfile: none, onToggle: none,
        denID: '1', channelID: '2',
    }), root);
    assert.equal(find(root, (n) => 'data-forwarded' in n.attributes)?.textContent.trim(), 'Forwarded');
    const items = [];
    (function walk(n) {
        if (n.nodeType === 1 && n.attributes.role === 'menuitem') items.push(n.textContent.trim());
        for (const c of n.childNodes || []) walk(c);
    })(root);
    assert.deepEqual(items, ['Reply', 'Forward', 'Copy text', 'Delete']);
    assert.ok('disabled' in find(root, (n) => n.localName === 'input').attributes, 'its task ticks for nobody');
    mount(null, root);
});

test("a forward's file comes off its message from Your files, and swaps for no other", () => {
    const f = { id: '5', message_id: '10', channel_id: '2', name: 'list.txt' };
    assert.equal(swappable(f), true);
    assert.equal(swappable({ ...f, forwarded: true }), false);
    assert.equal(swappable({ ...f, locked: 'key' }), false);
    assert.equal(swappable({ id: '6', name: 'waiting.txt' }), false);
});

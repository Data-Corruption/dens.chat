// A den's tile on the rail, without a browser: its letters, by what a
// den's name holds; its marks, by the list's counts; its icon's address,
// by the ID's shape; what it says of itself; its menu, by the den's state;
// and where the arrow keys go.

import './dom.js';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hostOf, railStep, shownCount, slotCount, tileCalls, tileIcon, tileLabel, tileLetters, tileMarks, tileMenu, tileState, whoThere } from '../src/core/tile.js';
import { denMoves } from '../src/core/drag.js';
import { denMenu } from '../src/chat/chat.jsx';

const den = (more = {}) => ({ den_id: 'abc_-9', name: 'Game Club', url: 'https://den.example:8443/', state: 'connected', username: 'ana', display_name: 'Ana', role: 'member', ...more });

test("a tile's letters are the first two letters or digits of the name, as written", () => {
    assert.equal(tileLetters('Game Club'), 'Ga');
    assert.equal(tileLetters('game club'), 'ga', 'no change of case');
    assert.equal(tileLetters('x y'), 'xy', 'a space is passed over');
    assert.equal(tileLetters('Q'), 'Q');
    assert.equal(tileLetters('42nd Street'), '42', 'digits');
    assert.equal(tileLetters('7 Dwarves'), '7D');
    assert.equal(tileLetters('٣٤ نادي'), '٣٤', "another script's digits");
});

test('marks, emoji and punctuation are passed over, and a name with no letter has none', () => {
    assert.equal(tileLetters('[TS] Team'), 'TS', 'leading punctuation');
    assert.equal(tileLetters('#general!'), 'ge');
    assert.equal(tileLetters('🔥 Fire'), 'Fi', 'an emoji first');
    assert.equal(tileLetters('🎮🎲'), '', 'emoji only');
    assert.equal(tileLetters('1️⃣ up'), 'up', "a keycap's digit is an emoji's");
    assert.equal(tileLetters('🇩🇪 Ⓐ ½'), '', 'flags, circled letters and fractions are neither');
    assert.equal(tileLetters('...'), '');
    assert.equal(tileLetters(''), '');
    assert.equal(tileLetters(undefined), '');
    assert.equal(tileLetters(42), '', 'not a name');
    // A stack of marks over each letter, which would run out of the tile.
    assert.equal(tileLetters('Z̷̢͝a҉̸'), 'Za', 'combining marks');
    assert.equal(tileLetters('́̂ok'), 'ok', 'marks with no letter under them');
    assert.equal(tileLetters('‮evil'), 'ev', 'what steers the direction of text');
    assert.equal(tileLetters('\ud83d x'), 'x', 'half a pair');
});

test('a letter is one letter however many code points or units write it, in any direction', () => {
    assert.equal(tileLetters('école'), 'éc', 'a base and its mark, two code points that are one letter');
    assert.equal(tileLetters('한글'), '한글', "a syllable's parts");
    assert.equal(tileLetters('𝔸𝔹C'), '𝔸𝔹', 'letters past the basic plane, two units each');
    assert.equal(tileLetters('שלום'), 'של', 'a right-to-left name, in the order written');
    assert.equal(tileLetters('مرحبا بكم'), 'مر');
    assert.equal(tileLetters('日本語'), '日本');
});

test("a tile's marks are the list's counts with the DMs' part taken off", () => {
    assert.deepEqual(tileMarks(den()), { mentions: 0, unread: false, calls: 0 }, 'a list that gives no counts');
    assert.deepEqual(tileMarks(den({ unread: 3, mentions: 5, dm_unread: 1, dm_mentions: 2, in_calls: 4 })), { mentions: 3, unread: true, calls: 4 });
    assert.deepEqual(tileMarks(den({ unread: 2, mentions: 2, dm_unread: 2, dm_mentions: 2 })), { mentions: 0, unread: false, calls: 0 }, 'only DMs wait: the slot counts them');
    assert.deepEqual(tileMarks(den({ unread: 1, mentions: 1, dm_unread: 4, dm_mentions: 9 })), { mentions: 0, unread: false, calls: 0 }, 'never below nothing');
    assert.deepEqual(tileMarks(den({ unread: '3', mentions: -2, in_calls: 1.5 })), { mentions: 0, unread: false, calls: 0 }, 'what is no count counts for nothing');
    assert.deepEqual(tileMarks(den({ state: 'offline', unread: 1, mentions: 2, in_calls: 3 })), { mentions: 2, unread: true, calls: 0 }, 'no call shows while the den is not connected');
    assert.deepEqual(tileMarks(den({ state: 'revoked', unread: 1, mentions: 2, in_calls: 3 })), { mentions: 0, unread: false, calls: 0 }, 'a den that let this device go has nothing to read');
    assert.equal(slotCount([den({ dm_mentions: 2 }), den(), den({ dm_mentions: 3, mentions: 9 }), den({ state: 'removed', dm_mentions: 5 })]), 5, "the slot's count is the DMs' across dens");
    assert.equal(shownCount(7), '7');
    assert.equal(shownCount(99), '99');
    assert.equal(shownCount(100), '99+', 'a count the tile has no room for');
});

test("an icon's address takes an ID of digits and nothing else", () => {
    assert.equal(tileIcon(den({ icon: '1234567890' })), '/api/dens/abc_-9/files/1234567890');
    assert.equal(tileIcon(den()), '', 'no icon');
    assert.equal(tileIcon(den({ icon: '' })), '');
    for (const icon of ['12/../../status', '12?x=1', '12#', ' 12', '１２', 'abc', '-1', '1e3', '9'.repeat(33), 12, null, ['12']]) {
        assert.equal(tileIcon(den({ icon })), '', `${JSON.stringify(icon)} is no ID`);
    }
    assert.equal(tileIcon(den({ icon: '12', den_id: '../x' })), '', "nor into the address of a den's ID out of shape");
});

test('a tile says the name and the host, what waits there and how it stands', () => {
    assert.equal(hostOf('https://den.example:8443/path'), 'den.example:8443');
    assert.equal(hostOf('https://dën.example'), 'xn--dn-hja.example', 'a name of look-alike letters in the form that shows them');
    assert.equal(hostOf('not an address'), 'not an address');
    assert.equal(hostOf(undefined), '');
    assert.equal(tileLabel(den()), 'Game Club, den.example:8443');
    assert.equal(tileLabel(den({ mentions: 1, unread: 1 })), 'Game Club, den.example:8443, 1 mention');
    assert.equal(tileLabel(den({ mentions: 4, unread: 1, in_calls: 2 })), 'Game Club, den.example:8443, 4 mentions, 2 in calls');
    assert.equal(tileLabel(den({ unread: 2, state: 'offline' })), 'Game Club, den.example:8443, unread, Offline');
    assert.equal(tileState(den()), null);
    assert.deepEqual(['connecting', 'offline', 'revoked', 'removed'].map((state) => tileState(den({ state })).words), ['Connecting', 'Offline', 'Signed out', 'Not a member']);
    assert.equal(tileState(den({ state: 'odd' })).words, 'odd');
    assert.equal(whoThere(den()), 'Signed in as Ana · Member');
    assert.equal(whoThere(den({ role: 'owner', own: true })), 'Signed in as Ana · Owner · Hosted here');
    assert.equal(whoThere(den({ state: 'revoked' })), '@ana', 'signed out, the account alone');
});

test("a tile's tip lists who is in each call by channel, in the list's order, while the den is connected", () => {
    const view = {
        state: 'connected', groups: [],
        members: [{ id: '1', display_name: 'Ana' }, { id: '2', display_name: 'Bo' }, { id: '3', display_name: 'Cy' }],
        channels: [{ id: '20', kind: 'voice', name: 'Lounge', position: 1 }, { id: '21', kind: 'voice', name: 'Games', position: 0 }, { id: '22', kind: 'voice', name: 'Empty', position: 2 }],
        calls: [{ channel_id: '20', members: [{ id: '1' }, { id: '9' }] }, { channel_id: '21', members: [{ id: '2' }, { id: '3' }] }, { channel_id: '22', members: [] }, { channel_id: '99', members: [{ id: '1' }] }],
    };
    assert.deepEqual(tileCalls(view), [{ id: '21', channel: 'Games', members: ['Bo', 'Cy'] }, { id: '20', channel: 'Lounge', members: ['Ana', 'Someone'] }]);
    assert.deepEqual(tileCalls({ ...view, state: 'offline' }), [], 'calls kept from before a drop are stale');
    assert.deepEqual(tileCalls({ ...view, calls: undefined }), []);
    assert.deepEqual(tileCalls(null), [], "before the den's state is in");
});

test("a tile's menu holds what the den's name menu does, under its words, and the way back in for a den that let this device go", () => {
    const keys = (items) => items.map((i) => i.key);
    assert.deepEqual(keys(tileMenu(den(), null)), ['manage', 'device', 'signout', 'leave'], "before the den's state is in");
    assert.deepEqual(keys(tileMenu(den(), { read_all: false })), ['manage', 'device', 'signout', 'leave'], 'a den that marks nothing read');
    const items = tileMenu(den({ unread: 2 }), { read_all: true });
    assert.deepEqual(keys(items), ['read', 'manage', 'device', 'signout', 'leave']);
    assert.equal(items[0].disabled, false);
    assert.equal(tileMenu(den(), { read_all: true })[0].disabled, true, 'nothing to mark read');
    const named = new Map(denMenu({ readAll: true, unread: true, device: true }).map((i) => [i.key, i.label]));
    assert.deepEqual(items.slice(0, 3).map((i) => i.label), ['read', 'manage', 'device'].map((k) => named.get(k)), "the den's name menu's words");
    assert.deepEqual(items.map((i) => i.label), ['Mark all as read', 'Manage', 'Add a device', 'Sign out', 'Leave den']);
    assert.deepEqual(tileMenu(den({ state: 'revoked' }), { read_all: true }).map((i) => i.label), ['Sign in again', 'Remove from this device']);
    assert.deepEqual(tileMenu(den({ state: 'removed' }), null).map((i) => i.label), ['Remove from this device'], 'no signing in again where the member is out');
});

test("a tile's menu ends with the ways out, as its den takes them, and moves the tile where there's another", () => {
    const menu = (more, moves) => tileMenu(den(more), null, moves).slice(2).map((i) => `${i.label}${i.disabled ? ' (disabled)' : ''}${i.danger ? '!' : ''}`);
    assert.deepEqual(menu({}), ['Sign out!', 'Leave den!']);
    for (const state of ['offline', 'connecting']) assert.deepEqual(menu({ state }), ['Sign out (disabled)!', 'Leave den!'], state);
    assert.deepEqual(menu({ own: true, role: 'owner' }), [], 'none for the den this computer hosts');
    assert.deepEqual(menu({ role: 'owner' }), ['Sign out!'], "no leaving a den that's theirs");
    assert.deepEqual(menu({ role: 'owner', state: 'offline' }), ['Sign out (disabled)!', 'Leave den!'], 'whose dialog takes a dead den off this device');
    const moves = denMoves(['x', 'y'], 'x');
    assert.deepEqual(menu({}, moves), ['Move up (disabled)', 'Move down', 'Sign out!', 'Leave den!']);
    assert.deepEqual(menu({ own: true }, denMoves(['x', 'y'], 'y')), ['Move up', 'Move down (disabled)']);
    assert.deepEqual(menu({}, denMoves(['x'], 'x')), ['Sign out!', 'Leave den!'], 'one den alone has nowhere to go');
    assert.deepEqual(tileMenu(den({ state: 'revoked' }), null, moves).map((i) => i.key), ['up', 'down', 'signin', 'forget']);
});

test('the arrow keys move along the rail, Home and End to its ends, and no other key moves', () => {
    const stops = ['dms', 'a', 'b', 'add'];
    assert.equal(railStep(stops, 'dms', 'ArrowDown'), 'a');
    assert.equal(railStep(stops, 'b', 'ArrowDown'), 'add');
    assert.equal(railStep(stops, 'add', 'ArrowDown'), 'add', 'the end holds');
    assert.equal(railStep(stops, 'a', 'ArrowUp'), 'dms');
    assert.equal(railStep(stops, 'dms', 'ArrowUp'), 'dms');
    assert.equal(railStep(stops, 'b', 'Home'), 'dms');
    assert.equal(railStep(stops, 'a', 'End'), 'add');
    assert.equal(railStep(stops, 'gone', 'ArrowDown'), 'dms', 'from a stop that left, the first');
    assert.equal(railStep(stops, 'a', 'Tab'), null);
    assert.equal(railStep(stops, 'a', 'Enter'), null);
    assert.equal(railStep([], 'a', 'ArrowDown'), null);
});

import './dom.js';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { h, render as mount } from 'preact';
import { avatarColor, avatarLetter } from '../src/ui/avatar.jsx';
import { MessageRow, typingLine } from '../src/chat/messages.jsx';
import {
    EditProfile, MARK, MemberList, ProfileCard, ProfilePanel, STATUS_ENDS, alsoIn, cardAt, cardMenu, memberMenu, rank, roleMark, shownBadges, statusEnd, statusEndText,
    statusShown,
} from '../src/people.jsx';
import { CallMembers } from '../src/voice/voice.jsx';
import { setStaffMarks, staffMarks } from '../src/ui/staffmarks.js';
import * as dialogs from '../src/ui/dialogs.js';

test("an avatar's color depends only on the member's ID", () => {
    assert.equal(avatarColor('1000123'), avatarColor('1000123'));
    const colors = new Set();
    for (let id = 1; id <= 50; id++) {
        const c = avatarColor(String(id));
        assert.match(c, /^bg-[a-z]+-\d00$/);
        colors.add(c);
    }
    assert.ok(colors.size >= 8, `only ${colors.size} colors across 50 members`);
});

test("an avatar's letter is the username's first letter or digit", () => {
    assert.equal(avatarLetter('bob'), 'B');
    assert.equal(avatarLetter('_x1'), 'X');
    assert.equal(avatarLetter('7up'), '7');
    assert.equal(avatarLetter('__'), '?');
    assert.equal(avatarLetter(undefined), '?');
});

test('the typing line names up to three people', () => {
    assert.equal(typingLine([]), '');
    assert.equal(typingLine(['Ann']), 'Ann is typing…');
    assert.equal(typingLine(['Ann', 'Bo']), 'Ann and Bo are typing…');
    assert.equal(typingLine(['Ann', 'Bo', 'Cy']), 'Ann, Bo and Cy are typing…');
    assert.equal(typingLine(['Ann', 'Bo', 'Cy', 'Di']), 'Several people are typing…');
});

test('roles rank as the den ranks them', () => {
    assert.ok(rank('owner') > rank('moderator'));
    assert.ok(rank('moderator') > rank('member'));
    assert.equal(rank(undefined), rank('member'));
});

// The profile card as a card: its role marks, its buttons and ⋯,
// and the badges its member shows, which Edit profile turns by their eyes.

// A window for the card's place in the history, as the nav tests' is.
globalThis.window = {
    location: { pathname: '/den/d', hash: '' },
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
    addEventListener() {},
    removeEventListener() {},
    history: {
        state: null,
        pushState(state) {
            this.state = state;
        },
        replaceState(state) {
            this.state = state;
        },
        go() {},
    },
};

const findAll = (node, match, out = []) => {
    if (match(node)) out.push(node);
    for (const child of node.childNodes || []) findAll(child, match, out);
    return out;
};
const byAttr = (name, value) => (n) => n.attributes?.[name] !== undefined && (value === undefined || n.attributes[name] === String(value));
const buttonNamed = (text) => (n) => n.localName === 'button' && (n.textContent.trim() === text || n.attributes?.['aria-label'] === text);
const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

const alice = { id: '1', display_name: 'Alice', username: 'alice', role: 'owner', joined_at: 1 };
const bob = { id: '2', display_name: 'Bob', username: 'bob', role: 'member', joined_at: 1, identity: 'x' };

function card(props) {
    return h(ProfileCard, { denID: 'd', me: alice, role: 'owner', online: true, kept: null,
        onClose() {}, onMessage() {}, onNotes: null, onCompare() {}, onEdit() {}, onRemove() {}, ...props });
}

test("a staff member's name has a crown or a shield with its tip, on the card and in the member list, and nobody has a pill", () => {
    assert.equal(roleMark('owner'), 'Owner');
    assert.equal(roleMark('moderator'), 'Moderator');
    assert.equal(roleMark('member'), '');
    const root = document.createElement('div');
    for (const [member, mark] of [[alice, 'owner'], [{ ...bob, role: 'moderator' }, 'moderator'], [bob, null]]) {
        mount(card({ member }), root);
        const marks = findAll(root, byAttr('data-role-mark'));
        if (!mark) {
            assert.equal(marks.length, 0, "a member's card has no mark");
            continue;
        }
        assert.equal(marks.length, 1);
        assert.equal(marks[0].attributes['data-role-mark'], mark);
        assert.ok(findAll(marks[0], buttonNamed(roleMark(mark))).length === 1, `the ${mark}'s mark opens its tip`);
    }
    mount(h(MemberList, { members: [alice, { ...bob, role: 'moderator' }, { ...bob, id: '3', display_name: 'Cy', username: 'cy' }], online: new Set(['1']), onProfile() {} }), root);
    const rows = findAll(root, (n) => n.localName === 'button');
    assert.equal(rows.length, 3, 'a row is one button, holding no other');
    // Online first, then by name; each mark's words read with its row.
    const said = (m) => findAll(m, (n) => n.attributes?.class === 'sr-only').map((n) => n.textContent).join();
    const words = rows.map((r) => findAll(r, byAttr('data-role-mark')).map((m) => `${m.attributes['data-role-mark']}:${said(m)}`).join());
    assert.deepEqual(words, ['owner:Owner', 'moderator:Moderator', '']);
    assert.equal(findAll(root, (n) => /\bbadge\b/.test(n.attributes?.class || '')).length, 0, 'no pill');
    mount(null, root);
});

// A message's row, as density.test.js renders one, as the pane gives it
// the marks' setting.
function messageRow(author, line) {
    const none = () => {};
    const m = { id: '10', channel_id: '2', author_id: author.id, created_at: Date.UTC(2026, 10, 6, 12, 34), revision: 1, text: 'hi' };
    return h(MessageRow, {
        m, author, me: { ...bob, id: '3' }, line, marks: staffMarks(), canReply: false, canEdit: false, canDelete: false, link: '', editorNames: [], candidates: [],
        canReact: false, nameOf: () => '', onReact: none, onReactPick: none, onRemoveReactions: none, onUpdated: none, onPolled: none, onMenu: none,
        onReply: none, onEdit: none, onEditDone: none, onDelete: none, onJump: none, onView: none, onProfile: none, onToggle: none, denID: 'd', channelID: '2',
    });
}

// A voice channel's call, as the channel list renders one, of alice and
// bob, seen by me.
function callRows(me, { volumes = {}, moving = null } = {}) {
    const members = new Map([alice, bob].map((m) => [m.id, m]));
    return h(CallMembers, { denID: 'd', call: { channel_id: '5', members: [{ id: alice.id }, { id: bob.id }] }, members, me, speaking: new Set(),
        sounding: '', deafened: false, volumes, onProfile() {}, inCall: false, label: { den: 'Den', channel: 'Lounge' }, moving });
}

test("a crown or a shield is one mark, centered on the name wherever it stands: the list, a call, a card and a message's name", () => {
    const root = document.createElement('div');
    const moderator = { ...bob, role: 'moderator' };
    setStaffMarks(true);
    const places = {
        list: h(MemberList, { members: [alice, moderator], online: new Set(['1']), onProfile() {} }),
        call: callRows({ ...moderator, id: '3' }),
        card: card({ member: alice }),
        message: messageRow(alice, false),
        compact: messageRow(alice, true),
    };
    for (const [place, tree] of Object.entries(places)) {
        mount(tree, root);
        const marks = findAll(root, byAttr('data-role-mark'));
        assert.ok(marks.length > 0, `${place} has its mark`);
        for (const mark of marks) {
            assert.equal(mark.attributes.class, 'inline-flex shrink-0', `${place}: the one mark`);
            const icon = findAll(mark, (n) => n.attributes?.class === `inline-flex ${MARK}`);
            assert.equal(icon.length, 1, `${place}: its icon, in the marks' color`);
            assert.equal(findAll(icon[0], (n) => n.localName === 'svg').length, 1);
            // Every box from the mark to its icon is a flex box, so no line
            // of text sets its height, and the row centers it on the name.
            for (let n = icon[0].parentNode; n !== mark; n = n.parentNode) assert.match(n.attributes.class, /\b(inline-)?flex\b/, `${place}: ${n.localName}`);
            assert.match(mark.parentNode.attributes.class, /\bflex\b.*\bitems-center\b|\bitems-center\b.*\bflex\b/, `${place}: centered on its row`);
        }
    }
    mount(null, root);
    setStaffMarks(false);
});

test("staff's marks show in messages and calls once the member turns them on, and always in the list and on the card", async () => {
    const root = document.createElement('div');
    const moderator = { ...bob, role: 'moderator' };
    const marked = (tree) => {
        mount(tree, root);
        return findAll(root, byAttr('data-role-mark')).length > 0;
    };
    assert.equal(staffMarks(), false, 'off until the member turns them on');
    assert.equal(marked(messageRow(alice, false)), false, 'none on a message');
    assert.equal(marked(callRows({ ...moderator, id: '3' })), false, "none in a call's rows");
    assert.ok(marked(h(MemberList, { members: [alice, moderator], online: new Set(['1']), onProfile() {} })), 'the list shows them');
    assert.ok(marked(card({ member: alice })), 'and the card');
    setStaffMarks(true);
    assert.equal(staffMarks(), true);
    assert.ok(marked(messageRow(alice, false)), 'on a message once turned on');
    mount(null, root);
    mount(callRows({ ...moderator, id: '3' }), root);
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.ok(findAll(root, byAttr('data-role-mark')).length > 0, "and in a call's rows");
    setStaffMarks(false);
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(findAll(root, byAttr('data-role-mark')).length, 0, 'gone from a call as the member turns them off');
    mount(null, root);
});

test("a right click on a member in the list offers their profile, what their card does, and its ⋯", () => {
    const keys = (args) => memberMenu(args).map((i) => i.label).join(' | ');
    const kept = { verified: false };
    assert.equal(keys({ self: false, role: 'owner', member: bob, kept, notes: true }), 'Profile | Message | Compare codes | Promote to moderator | Block… | Remove from den…');
    assert.equal(keys({ self: true, role: 'owner', member: alice, kept, notes: true }), 'Profile | Edit profile | Notes');
    assert.equal(keys({ self: true, role: 'owner', member: alice, kept, notes: false }), 'Profile | Edit profile');
    assert.equal(keys({ self: false, role: 'member', member: { ...bob, identity: undefined }, kept: null }), 'Profile | Message | Block…');
    assert.equal(keys({ self: false, role: 'owner', member: { ...bob, left_at: 9 }, kept }), 'Profile | Block… | Ban…');
});

test("a call's row drags for staff but while its menu is open, whose slider would drag it along, and shows no volume of its own", async () => {
    const root = document.createElement('div');
    mount(callRows(alice, { volumes: { 'd:2': 0.3 }, moving: { targets: () => [], lift() {}, letGo() {} } }), root);
    const row = () => findAll(root, byAttr('data-call-member', bob.id))[0];
    assert.equal(row().attributes.draggable, 'true', 'the owner drags a member');
    assert.equal(findAll(root, byAttr('data-call-member', alice.id))[0].attributes.draggable, undefined, 'and not herself');
    assert.doesNotMatch(row().textContent, /%/, 'its volume is in its menu alone');
    findAll(row(), buttonNamed('Options for Bob in the call'))[0].dispatch('click', {});
    await settle();
    assert.equal(findAll(root, (n) => n.localName === 'input' && n.attributes.type === 'range').length, 1, 'its menu, with the slider');
    assert.match(row().textContent, /30%/, "the slider's figure");
    assert.equal(row().attributes.draggable, undefined, 'a press in its menu drags nothing');
    findAll(row(), buttonNamed('Options for Bob in the call'))[0].dispatch('click', {});
    await settle();
    assert.equal(row().attributes.draggable, 'true', 'closed, it drags again');
    mount(null, root);
});

test("a call member's slider runs to twice as loud, full marked at its middle", async () => {
    const root = document.createElement('div');
    mount(callRows(alice, { volumes: { 'd:2': 1.5 } }), root);
    findAll(root, buttonNamed('Options for Bob in the call'))[0].dispatch('click', {});
    await settle();
    const slider = findAll(root, (n) => n.localName === 'input' && n.attributes.type === 'range')[0];
    assert.deepEqual([slider.attributes.min, slider.attributes.max, slider.attributes.step], ['0', '200', '5']);
    assert.equal(slider.attributes['aria-valuetext'], '150%');
    const full = findAll(slider.parentNode, byAttr('data-full'));
    assert.equal(full.length, 1, 'the mark at full');
    assert.match(full[0].attributes.class, /\bleft-1\/2\b/, "at the track's middle");
    findAll(root, buttonNamed('Options for Bob in the call'))[0].dispatch('click', {});
    await settle();
    mount(null, root);
});

test('a moderator moves another moderator, and mutes and disconnects only those they outrank, while nobody moves the owner', async () => {
    const root = document.createElement('div');
    const carol = { id: '3', display_name: 'Carol', username: 'carol', role: 'moderator', joined_at: 1 };
    const moving = { targets: () => [{ id: '9', name: 'Games' }], lift() {}, letGo() {} };
    // offered is the menu's rows under the volume, in order, and Move to's
    // channels once it opens.
    const offered = async (name) => {
        findAll(root, buttonNamed(`Options for ${name} in the call`))[0].dispatch('click', {});
        await settle();
        const out = findAll(root, byAttr('role', 'menuitem')).map((b) => b.textContent.trim());
        const move = findAll(root, buttonNamed('Move to'))[0];
        if (move) {
            move.dispatch('click', {});
            await settle();
            out.push(...findAll(root, byAttr('data-flyout', 'move'))
                .flatMap((f) => findAll(f, byAttr('role', 'menuitem')).map((b) => `Move to ${b.textContent.trim()}`)));
        }
        findAll(root, buttonNamed(`Options for ${name} in the call`))[0].dispatch('click', {});
        await settle();
        return out;
    };
    const row = (id) => findAll(root, byAttr('data-call-member', id))[0];
    // The member's own Mute leads, then staff's, and Disconnect goes last.
    for (const [role, mine, drags] of [
        ['moderator', ['Mute', 'Move to', 'Move to Games'], 'true'],
        ['member', ['Mute', 'Mute for everyone', 'Move to', 'Disconnect from the call', 'Move to Games'], 'true'],
    ]) {
        const members = new Map([alice, { ...bob, role }, carol].map((m) => [m.id, m]));
        mount(h(CallMembers, { denID: 'd', call: { channel_id: '5', members: [{ id: alice.id }, { id: bob.id }, { id: carol.id }] }, members, me: carol,
            speaking: new Set(), sounding: '', deafened: false, volumes: {}, onProfile() {}, inCall: false, label: { den: 'Den', channel: 'Lounge' }, moving }), root);
        assert.deepEqual(await offered('Bob'), mine, `carol, on bob as a ${role}`);
        assert.equal(row(bob.id).attributes.draggable, drags, `carol drags bob as a ${role}`);
        assert.deepEqual(await offered('Alice'), ['Mute'], "the owner muted for carol alone, and nothing of staff's");
        assert.equal(row(alice.id).attributes.draggable, undefined, "the owner's row doesn't drag");
        mount(null, root);
    }
});

test("a card's ⋯ holds what the viewer may do beyond the button that stands out, by role, and one's own card has none", () => {
    const keys = (args) => cardMenu(args).map((i) => i.label).join(' | ');
    const kept = { verified: false };
    // The owner, on a member, a moderator, and one who left.
    assert.equal(keys({ self: false, role: 'owner', member: bob, kept }), 'Compare codes | Promote to moderator | Block… | Remove from den…');
    assert.equal(keys({ self: false, role: 'owner', member: { ...bob, role: 'moderator' }, kept: { verified: true } }),
        'Compare codes again | Demote to member | Block… | Remove from den…');
    assert.equal(keys({ self: false, role: 'owner', member: { ...bob, left_at: 9 }, kept }), 'Block… | Ban…');
    // A moderator acts on members alone, and nobody on the owner.
    assert.equal(keys({ self: false, role: 'moderator', member: bob, kept: null }), 'Block… | Remove from den…');
    assert.equal(keys({ self: false, role: 'moderator', member: bob, kept: null, blocked: true }), 'Remove from den…', 'blocked, Unblock stands out on the card instead');
    assert.equal(keys({ self: false, role: 'moderator', member: { ...bob, role: 'moderator' }, kept: null }), 'Block…');
    assert.equal(keys({ self: false, role: 'moderator', member: alice, kept }), 'Block…');
    // A member compares codes where their Dens keeps identities, and with
    // a member who publishes one.
    assert.equal(keys({ self: false, role: 'member', member: bob, kept }), 'Compare codes | Block…');
    assert.equal(keys({ self: false, role: 'member', member: { ...bob, identity: undefined }, kept }), 'Block…');
    assert.equal(keys({ self: true, role: 'owner', member: alice, kept }), '');
    assert.deepEqual(cardMenu({ self: false, role: 'owner', member: bob, kept: null }).map((i) => !!i.danger), [false, false, true]);
});

test("a card shows Message, or one's own Edit profile and Notes, standing out, with the rest under ⋯ and no title", () => {
    const root = document.createElement('div');
    const primary = (text) => findAll(root, buttonNamed(text)).some((b) => /\bbtn-primary\b/.test(b.attributes.class));
    const more = () => findAll(root, buttonNamed('More actions')).length;
    mount(card({ member: alice, onNotes() {} }), root);
    assert.ok(primary('Edit profile') && findAll(root, buttonNamed('Notes')).length === 1, 'Edit profile stands out, Notes beside it');
    assert.equal(more(), 0, "one's own card has no ⋯");
    assert.equal(findAll(root, buttonNamed('Message')).length, 0);
    const dialog = findAll(root, byAttr('role', 'dialog'))[0];
    assert.equal(dialog.attributes['aria-label'], 'Profile', 'named for screen readers');
    assert.equal(findAll(root, (n) => n.localName === 'h2').length, 0, 'with no title shown');

    mount(card({ member: bob, kept: {} }), root);
    assert.ok(primary('Message'), 'Message stands out');
    assert.equal(more(), 1, 'the rest under ⋯');
    for (const hidden of ['Compare codes', 'Promote to moderator', 'Make moderator', 'Remove from den…']) {
        assert.equal(findAll(root, buttonNamed(hidden)).length, 0, `${hidden} waits under ⋯`);
    }
    // One who left gets no message; the owner can still ban them, and
    // anyone block them, whose messages stay.
    mount(card({ member: { ...bob, left_at: 9 } }), root);
    assert.ok(!findAll(root, buttonNamed('Message')).length && more() === 1);
    mount(card({ member: { ...bob, left_at: 9 }, role: 'member', me: { ...bob, id: '3' } }), root);
    assert.ok(!findAll(root, buttonNamed('Message')).length && more() === 1);
    mount(null, root);
});

test("a card shows the badges its member shows, and Edit profile turns each by its eye, at once", async () => {
    const badge = (id, title, hidden) => ({ event_id: id, title, image: { id: `9${id}`, width: 128, height: 128 }, event: 'Game night',
        starts_at: Date.UTC(2026, 10, 6, 20), earned_at: Date.UTC(2026, 10, 6, 20, 5), ...(hidden ? { hidden: true } : {}) });
    const asked = [];
    globalThis.fetch = async (path, opts = {}) => {
        asked.push({ method: opts.method || 'GET', path, body: opts.body ? JSON.parse(opts.body) : undefined });
        const body = path === '/api/dens/d/members/1'
            ? { ...alice, bio: 'Hi', badges: [badge('41', 'Was there'), badge('42', 'Stayed late', true)] }
            : path === '/api/dens/d/storage' ? { used: 0 } : null;
        return { ok: true, status: body ? 200 : 204, headers: { get: () => null }, text: async () => (body ? JSON.stringify(body) : '') };
    };
    const root = document.createElement('div');
    mount(card({ member: alice }), root);
    for (let i = 0; i < 50 && !findAll(root, byAttr('data-badge')).length; i++) await settle();
    assert.deepEqual(findAll(root, byAttr('data-badge')).map((b) => b.attributes['data-badge']), ['41'], 'her own card leaves the hidden one out too');
    assert.ok(findAll(root, (n) => n.localName === 'p' && n.textContent === 'Badges').length === 1, 'under Badges');
    assert.deepEqual(shownBadges([badge('1', 'a'), badge('2', 'b', true)]).map((b) => b.event_id), ['1']);

    mount(h(EditProfile, { denID: 'd', me: alice, limits: null, onClose() {} }), root);
    const toggle = (id) => findAll(root, byAttr('data-badge-toggle', id))[0];
    for (let i = 0; i < 50 && !toggle('42'); i++) await settle();
    const state = (id) => [toggle(id).attributes['aria-pressed'], findAll(toggle(id), byAttr('data-eye'))[0].attributes['data-eye']].join(' ');
    assert.equal(state('41'), 'true on', 'a shown badge, its eye open');
    assert.equal(state('42'), 'false off', 'a hidden one, its eye struck');
    assert.equal(findAll(toggle('42'), (n) => n.localName === 'path' && n.attributes.d === 'M2.5 2.5l11 11').length, 1);
    asked.length = 0;
    toggle('42').dispatch('click', {});
    for (let i = 0; i < 50 && state('42') !== 'true on'; i++) await settle();
    assert.deepEqual(asked, [{ method: 'PUT', path: '/api/dens/d/me/badges/42', body: { hidden: false } }]);
    assert.equal(state('42'), 'true on');
    toggle('41').dispatch('click', {});
    for (let i = 0; i < 50 && state('41') !== 'false off'; i++) await settle();
    assert.deepEqual(asked.at(-1), { method: 'PUT', path: '/api/dens/d/me/badges/41', body: { hidden: true } });
    mount(null, root);
});

test("a profile card opens beside what was clicked: to its right, or its left where only that side has room, within the window", () => {
    const size = { width: 352, height: 300 };
    const box = (left, top, width = 60, height = 20) => ({ left, top, right: left + width, bottom: top + height });
    // A message's name, at the window's middle: to its right, its top at the name's.
    assert.deepEqual(cardAt(box(330, 400), size, 1280, 800), { left: 398, top: 400 });
    // The member list at the right edge: to the row's left.
    assert.deepEqual(cardAt(box(1048, 96, 224), size, 1280, 800), { left: 688, top: 96 });
    // Near the foot, it moves up as far as it takes to end inside.
    assert.deepEqual(cardAt(box(330, 760), size, 1280, 800), { left: 398, top: 492 });
    // No room either side: against the window's right edge, never past its left.
    assert.deepEqual(cardAt(box(100, 50, 300), size, 500, 800), { left: 140, top: 50 });
    assert.deepEqual(cardAt(box(0, 50, 380), size, 360, 800), { left: 8, top: 50 });
});

test("a status shows until its end, which Clear after picks: some minutes on, midnight by this device's clock, or none", () => {
    const now = new Date(2026, 10, 25, 14, 30).getTime();
    assert.equal(statusShown({ status: 'at lunch', status_until: now + 1 }, now), 'at lunch');
    assert.equal(statusShown({ status: 'at lunch', status_until: now }, now), '', 'none at its end');
    assert.equal(statusShown({ status: 'away for good' }, now), 'away for good', 'none with no end');
    assert.equal(statusShown({}, now), '');
    assert.equal(statusShown(null, now), '');
    assert.deepEqual(STATUS_ENDS.map(([key]) => key), ['30m', '1h', '4h', 'today', 'never']);
    assert.equal(statusEnd('30m', new Date(now)), now + 30 * 60000);
    assert.equal(statusEnd('1h', new Date(now)), now + 60 * 60000);
    assert.equal(statusEnd('4h', new Date(now)), now + 4 * 60 * 60000);
    assert.equal(statusEnd('today', new Date(now)), new Date(2026, 10, 26).getTime());
    assert.equal(statusEnd('never', new Date(now)), 0);
});

test("a status shows under its member's name in the list and on their card, as text, and goes from both at its end", async () => {
    globalThis.fetch = async () => ({ ok: true, status: 200, headers: { get: () => null }, text: async () => JSON.stringify({ ...bob, id: '3' }) });
    const root = document.createElement('div');
    const statuses = () => findAll(root, byAttr('data-status')).map((n) => n.textContent);
    const soon = Date.now() + 60;
    const carol = { ...bob, id: '3', display_name: 'Carol', username: 'carol', status: 'back <b>soon</b>', status_until: soon };
    const dan = { ...bob, id: '4', display_name: 'Dan', username: 'dan', status: 'long gone', status_until: Date.now() - 1 };
    mount(h(MemberList, { members: [alice, { ...bob, status: '🎮 playing' }, carol, dan], online: new Set(['1']), onProfile() {} }), root);
    assert.deepEqual(statuses(), ['🎮 playing', 'back <b>soon</b>'], 'one past its end shows nowhere, and markup is text');
    assert.equal(findAll(root, (n) => n.localName === 'b').length, 0);
    for (let i = 0; i < 50 && statuses().length > 1; i++) await settle();
    assert.deepEqual(statuses(), ['🎮 playing'], 'gone from the list at its end');

    mount(card({ member: { ...carol, status_until: Date.now() + 60 } }), root);
    assert.deepEqual(statuses(), ['back <b>soon</b>']);
    for (let i = 0; i < 50 && statuses().length; i++) await settle();
    assert.deepEqual(statuses(), [], 'and from the card');
    mount(null, root);
});

test("the profile's editor sets a status with its end where the den keeps them, leaves one untouched as it is, and clears it", async () => {
    const asked = [];
    globalThis.fetch = async (path, opts = {}) => {
        asked.push({ method: opts.method || 'GET', path, body: opts.body ? JSON.parse(opts.body) : undefined });
        const body = path.startsWith('/api/dens/d/members/') || path.startsWith('/api/dens/d/me') ? { ...alice } : path === '/api/dens/d/storage' ? { used: 0 } : null;
        return { ok: true, status: body ? 200 : 204, headers: { get: () => null }, text: async () => (body ? JSON.stringify(body) : '') };
    };
    const root = document.createElement('div');
    const field = () => findAll(root, byAttr('data-status-text'))[0];
    const ends = () => findAll(root, byAttr('data-status-end'))[0];
    const options = () => findAll(ends(), (n) => n.localName === 'option').map((o) => o.textContent);
    const chosen = () => ends().value ?? ends().attributes.value;
    let closed = 0;
    const edit = (me, statuses = true) => {
        asked.length = 0;
        closed = 0;
        mount(null, root);
        mount(h(EditProfile, { denID: 'd', me, limits: null, statuses, onClose: () => closed++ }), root);
    };
    const save = async () => {
        findAll(root, (n) => n.localName === 'form' && n.listeners.Submit)[0].dispatch('Submit', { preventDefault() {} });
        for (let i = 0; i < 50 && !closed; i++) await settle();
        return asked.filter((a) => a.path === '/api/dens/d/me/status');
    };
    const type = async (text) => {
        field().value = text;
        field().dispatch('input');
        await settle();
    };
    const pick = async (end) => {
        ends().value = end;
        ends().dispatch('change');
        await settle();
    };

    edit(alice, false);
    assert.equal(field(), undefined, 'no status on a den that keeps none');
    mount(card({ member: alice }), root);
    assert.equal(findAll(root, buttonNamed('Set a status')).length, 0, 'and the card offers none');

    // A new one: no end to pick until there are words, then Today unless another is picked.
    edit(alice);
    assert.equal(ends(), undefined);
    await type('  out walking  ');
    assert.equal(chosen(), 'today');
    assert.deepEqual(options(), STATUS_ENDS.map(([, label]) => label));
    await pick('1h');
    const before = Date.now();
    let puts = await save();
    assert.equal(puts.length, 1);
    assert.equal(puts[0].body.status, 'out walking');
    assert.ok(puts[0].body.until >= before + 60 * 60000 && puts[0].body.until <= Date.now() + 60 * 60000, 'an hour on');

    // One with an end opens at that end, and saving the profile leaves it as it is.
    const until = Date.now() + 20 * 60000;
    const out = { ...alice, status: 'out walking', status_until: until };
    edit(out);
    assert.equal(chosen(), 'keep');
    assert.equal(options()[0], statusEndText(until));
    assert.deepEqual(await save(), [], 'untouched, nothing is sent');
    // Its words changed, it keeps its end; another end picked, it takes that.
    edit(out);
    await type('out running');
    assert.deepEqual((await save()).map((a) => a.body), [{ status: 'out running', until }]);
    edit(out);
    await pick('never');
    assert.deepEqual((await save()).map((a) => a.body), [{ status: 'out walking' }]);
    // One with no end opens at Never, with no end of its own to keep.
    edit({ ...alice, status: 'gone fishing' });
    assert.equal(chosen(), 'never');
    assert.deepEqual(options(), STATUS_ENDS.map(([, label]) => label));
    assert.deepEqual(await save(), []);
    // Emptied, it's cleared.
    edit(out);
    await type('');
    assert.equal(ends(), undefined);
    assert.deepEqual((await save()).map((a) => a.body), [{ status: '' }]);
    mount(null, root);
});

test('an end a status has reads as its time of day, with its date on another day', () => {
    const now = new Date(2026, 10, 25, 14, 0).getTime();
    assert.equal(statusEndText(new Date(2026, 10, 25, 15, 45).getTime(), now, 'en-US'), '3:45 PM');
    assert.equal(statusEndText(new Date(2026, 10, 26, 0, 0).getTime(), now, 'en-US'), 'Nov 26, 2026, 12:00 AM');
});

// The dens list as the service sends it, with people: each inner list one
// person's accounts in two or more of the member's dens, as the member put
// them together.
const denOf = (id, name = `Den ${id}`, more = {}) => ({ den_id: id, name, url: `https://${id}.example`, state: 'connected', ...more });
const linked = {
    dens: [denOf('d'), denOf('e'), denOf('f')],
    people: [
        [{ den_id: 'e', member_id: '7' }, { den_id: 'd', member_id: '2' }, { den_id: 'f', member_id: '8' }, { den_id: 'gone', member_id: '9' }],
        [{ den_id: 'd', member_id: '5' }, { den_id: 'f', member_id: '6' }],
    ],
};
const elsewhere = (d, member) => ({ den_id: d, name: `Den ${d}`, url: `https://${d}.example`, member_id: member, left: false });
// A den's state as the store holds it, with its members.
const stateOf = (...members) => ({ loaded: true, view: { members } });

test('a member is also in the other dens their group names, in its order, those the list holds alone', () => {
    assert.deepEqual(alsoIn(linked, 'd', '2'), [elsewhere('e', '7'), elsewhere('f', '8')]);
    assert.deepEqual(alsoIn(linked, 'f', '6'), [elsewhere('d', '5')]);
    assert.deepEqual(alsoIn(linked, 'd', '3'), [], 'no group, no dens');
    assert.deepEqual(alsoIn(linked, 'e', '2'), [], 'the same ID in another den is someone else');
    assert.deepEqual(alsoIn({ dens: linked.dens }, 'd', '2'), [], 'a list with no people');
    assert.deepEqual(alsoIn(null, 'd', '2'), [], 'no list yet');
    const twice = { dens: linked.dens, people: [[{ den_id: 'd', member_id: '2' }, { den_id: 'e', member_id: '7' }, { den_id: 'e', member_id: '7' }]] };
    assert.deepEqual(alsoIn(twice, 'd', '2'), [elsewhere('e', '7')], 'each den once');
});

test('Also in marks an account whose member left its den, where that den\'s state is in, and still lists it', () => {
    const gone = (den, member) => ({ ...elsewhere(den, member), left: true });
    const states = new Map([['e', stateOf({ id: '7', left_at: 9 })], ['f', stateOf({ id: '8' })]]);
    assert.deepEqual(alsoIn(linked, 'd', '2', states), [gone('e', '7'), elsewhere('f', '8')], 'e marked');
    assert.deepEqual(alsoIn(linked, 'd', '2', new Map([['f', stateOf({ id: '8' })]])), [elsewhere('e', '7'), elsewhere('f', '8')], "e unmarked while its state isn't in");
    assert.deepEqual(alsoIn(linked, 'd', '2', new Map([['e', { loaded: false, view: null }]])), [elsewhere('e', '7'), elsewhere('f', '8')], 'nor while it loads');
    assert.deepEqual(alsoIn(linked, 'd', '2', new Map([['e', stateOf({ id: '3' })]])), [gone('e', '7'), elsewhere('f', '8')], 'a member its state holds nothing of is marked too');
});

test("a profile, card and panel, says Also in and the member's other dens, but not on one's own nor where no group holds them", async () => {
    globalThis.fetch = async () => ({ ok: true, status: 200, headers: { get: () => null }, text: async () => '{}' });
    const root = document.createElement('div');
    const alsoInDens = () => findAll(root, byAttr('data-also-in-den')).map((n) => `${n.attributes['data-also-in-den']}:${n.textContent}`);
    try {
        mount(card({ member: bob, densList: linked }), root);
        const line = findAll(root, byAttr('data-also-in'))[0];
        assert.ok(line, 'on the card');
        assert.equal(line.textContent, 'Also inDen ee.exampleSeparateDen ff.exampleSeparate', "each den with its address's host and Separate");
        assert.deepEqual(alsoInDens(), ['e:Den e', 'f:Den f']);
        assert.deepEqual(findAll(root, byAttr('data-separate')).map((n) => n.attributes['data-separate']), ['e', 'f']);

        mount(h(ProfilePanel, { denID: 'd', member: bob, me: alice, online: true, kept: null, roles: null, densList: linked, onCompare() {} }), root);
        assert.deepEqual(alsoInDens(), ['e:Den e', 'f:Den f'], 'and on the panel beside a DM');
        assert.equal(findAll(root, byAttr('data-also-in'))[0].textContent, 'Also inDen ee.exampleSeparateDen ff.exampleSeparate', 'each with its host and Separate there too');
        assert.deepEqual(findAll(root, byAttr('data-separate')).map((n) => n.attributes['data-separate']), ['e', 'f']);
        assert.equal(findAll(root, byAttr('data-link-account')).length, 1, 'and Link with another account under them');

        // A den they left stays listed, marked, so it can be separated.
        const states = new Map([['e', stateOf({ id: '7', left_at: 9 })]]);
        mount(card({ member: bob, densList: linked, states }), root);
        assert.deepEqual(alsoInDens(), ['e:Den e', 'f:Den f'], 'a den they left, still listed');
        assert.equal(findAll(root, byAttr('data-also-in'))[0].textContent, 'Also inDen ee.example · left this denSeparateDen ff.exampleSeparate', 'and marked');
        assert.deepEqual(findAll(root, byAttr('data-separate')).map((n) => n.attributes['data-separate']), ['e', 'f'], 'with its Separate');
        mount(h(ProfilePanel, { denID: 'd', member: bob, me: alice, online: true, kept: null, roles: null, densList: linked, states, onCompare() {} }), root);
        assert.deepEqual(alsoInDens(), ['e:Den e', 'f:Den f'], 'beside a DM too');
        assert.match(findAll(root, byAttr('data-also-in'))[0].textContent, /e\.example · left this den/);

        const mine = { ...linked, people: [[{ den_id: 'd', member_id: alice.id }, { den_id: 'e', member_id: '7' }]] };
        mount(card({ member: alice, densList: mine }), root);
        assert.equal(findAll(root, byAttr('data-also-in')).length, 0, "nothing on one's own");

        mount(card({ member: { ...bob, id: '3' }, densList: linked }), root);
        assert.equal(findAll(root, byAttr('data-also-in')).length, 0, 'nothing where no group holds them');

        mount(card({ member: { ...bob, left_at: 9 }, densList: linked }), root);
        assert.equal(findAll(root, byAttr('data-also-in')).length, 0, 'nor for one who left');

        mount(card({ member: bob }), root);
        assert.equal(findAll(root, byAttr('data-also-in')).length, 0, 'nor with no list');
    } finally {
        mount(null, root);
    }
});

test("a den's name is text in Also in, whatever it holds", () => {
    const name = `<img src=x onerror=alert(1)>${'W'.repeat(300)}`;
    const hostile = { dens: [denOf('d'), denOf('e', name)], people: [[{ den_id: 'd', member_id: '2' }, { den_id: 'e', member_id: '7' }]] };
    const root = document.createElement('div');
    try {
        mount(card({ member: bob, densList: hostile }), root);
        const shown = findAll(root, byAttr('data-also-in-den', 'e'))[0];
        assert.equal(shown.textContent, name, 'as typed');
        assert.equal(findAll(root, (n) => n.localName === 'img' || n.localName === 'script').length, 0, 'and no element of it');
        assert.match(shown.attributes.class, /break-words/, 'wrapping, not overflowing');
        assert.ok(findAll(findAll(root, byAttr('data-also-in'))[0], (n) => n.localName === 'span' && n.textContent === 'e.example' && /break-all/.test(n.attributes.class)).length,
            "with its address's host whole beside it");
    } finally {
        mount(null, root);
    }
});

test("Separate beside a den of Also in takes that den's account out, in one click, on a card and beside a DM, and a refusal shows on the card", async () => {
    const posts = [];
    let refuse = '';
    globalThis.fetch = async (path, opts = {}) => {
        if (opts.method === 'POST') posts.push([path, JSON.parse(opts.body)]);
        if (refuse && path === '/api/people/unlink') return { ok: false, status: 400, headers: { get: () => null }, text: async () => JSON.stringify({ error: refuse }) };
        return { ok: true, status: path === '/api/people/unlink' ? 204 : 200, headers: { get: () => null }, text: async () => (path === '/api/people/unlink' ? '' : '{}') };
    };
    const root = document.createElement('div');
    try {
        mount(card({ member: bob, densList: linked }), root);
        findAll(root, byAttr('data-separate', 'f'))[0].dispatch('click');
        for (let i = 0; i < 50 && !posts.length; i++) await settle();
        assert.deepEqual(posts, [['/api/people/unlink', { den_id: 'f', member_id: '8' }]], "f's account, asking nothing first");

        refuse = 'That account is gone.';
        findAll(root, byAttr('data-separate', 'e'))[0].dispatch('click');
        for (let i = 0; i < 50 && !root.textContent.includes(refuse); i++) await settle();
        assert.deepEqual(posts.at(-1), ['/api/people/unlink', { den_id: 'e', member_id: '7' }]);
        assert.ok(root.textContent.includes(refuse), "the service's line on the card");

        refuse = '';
        mount(h(ProfilePanel, { denID: 'd', member: bob, me: alice, online: true, kept: null, roles: null, densList: linked, onCompare() {} }), root);
        findAll(root, byAttr('data-separate', 'e'))[0].dispatch('click');
        for (let i = 0; i < 50 && posts.length < 3; i++) await settle();
        assert.deepEqual(posts.at(-1), ['/api/people/unlink', { den_id: 'e', member_id: '7' }], 'and from the profile beside a DM');
    } finally {
        mount(null, root);
    }
});

test("Link with another account shows on another member's card with two or more dens on this device, and opens its picker in the card's place; beside a DM it opens it over the profile", () => {
    const { onOpenLinkPicker } = dialogs;
    globalThis.fetch = async () => ({ ok: true, status: 200, headers: { get: () => null }, text: async () => '{}' });
    const root = document.createElement('div');
    const link = () => findAll(root, byAttr('data-link-account'))[0];
    const opened = [];
    const stop = onOpenLinkPicker((a) => opened.push(a));
    let closed = 0;
    try {
        const alone = { dens: [denOf('d'), denOf('e')], people: [] };
        mount(card({ member: bob, densList: alone, onClose: () => closed++ }), root);
        assert.ok(link(), 'with no Also in');
        assert.equal(link().textContent, 'Link with another account');
        assert.match(link().attributes.class, /btn-ghost/, 'quiet');
        link().dispatch('click');
        assert.equal(closed, 1, 'the card closed');
        assert.deepEqual(opened, [{ den_id: 'd', member_id: '2' }], 'the picker opened for their account here');

        mount(card({ member: bob, densList: linked }), root);
        assert.ok(link(), 'and beside Also in');

        const one = { dens: [denOf('d'), denOf('e', 'Den e', { state: 'revoked' }), denOf('f', 'Den f', { state: 'removed' })], people: [] };
        mount(card({ member: bob, densList: one }), root);
        assert.equal(link(), undefined, 'not with one den this device is still in');
        mount(card({ member: alice, densList: alone }), root);
        assert.equal(link(), undefined, "nor on one's own card");
        mount(card({ member: { ...bob, left_at: 9 }, densList: alone }), root);
        assert.equal(link(), undefined, 'nor for one who left');
        mount(card({ member: bob }), root);
        assert.equal(link(), undefined, 'nor with no list');
        const out = { dens: [denOf('d', 'Den d', { state: 'revoked' }), denOf('e'), denOf('f')], people: [] };
        mount(card({ member: bob, densList: out }), root);
        assert.equal(link(), undefined, 'nor on a card in a den this device is out of, whatever the others');
        mount(card({ member: bob, densList: { dens: [denOf('e'), denOf('f')], people: [] } }), root);
        assert.equal(link(), undefined, "nor in a den the list doesn't hold");

        const panel = (member, densList) => h(ProfilePanel, { denID: 'd', member, me: alice, online: true, kept: null, roles: null, densList, onCompare() {} });
        mount(panel(bob, alone), root);
        assert.equal(link().textContent, 'Link with another account', 'on the profile beside a DM');
        link().dispatch('click');
        assert.deepEqual(opened, [{ den_id: 'd', member_id: '2' }, { den_id: 'd', member_id: '2' }], 'the picker opened for their account here');
        assert.equal(closed, 1, 'and nothing closed for it');
        assert.ok(link(), 'the profile still there');
        mount(panel(bob, one), root);
        assert.equal(link(), undefined, 'not with one den this device is still in');
        mount(panel({ ...bob, left_at: 9 }, alone), root);
        assert.equal(link(), undefined, 'nor for one who left');
        mount(panel(bob, out), root);
        assert.equal(link(), undefined, 'nor in a den this device is out of');
        mount(panel(bob, null), root);
        assert.equal(link(), undefined, 'nor with no list');
    } finally {
        stop();
        mount(null, root);
    }
});

test("a profile's verified check names its den where it's given one, as text, and reads as before where it isn't", () => {
    globalThis.fetch = async () => ({ ok: true, status: 200, headers: { get: () => null }, text: async () => '{}' });
    const root = document.createElement('div');
    // What the mark says: its button's label and its tip's words.
    const said = () => findAll(root, byAttr('data-verified-mark')).map((m) => [
        findAll(m, (n) => n.localName === 'button')[0]?.attributes['aria-label'],
        findAll(m, byAttr('role', 'tooltip'))[0]?.textContent,
    ]);
    const kept = { verified: true };
    try {
        mount(card({ member: bob, kept, where: 'in Den b' }), root);
        assert.deepEqual(said(), [['You verified Bob in Den b', 'Verified: you compared codes with Bob in Den b.']]);
        mount(card({ member: bob, kept }), root);
        assert.deepEqual(said(), [['You verified Bob', 'Verified: you compared codes with Bob.']]);

        const panel = (where) => h(ProfilePanel, { denID: 'd', member: bob, me: alice, online: true, kept, roles: null, densList: null, onCompare() {}, where });
        mount(panel('in Den b'), root);
        assert.deepEqual(said(), [['You verified Bob in Den b', 'Verified: you compared codes with Bob in Den b.']], 'and on the panel beside a DM');
        mount(panel(undefined), root);
        assert.deepEqual(said(), [['You verified Bob', 'Verified: you compared codes with Bob.']]);

        const name = '<b>Den</b>';
        mount(card({ member: bob, kept, where: `in ${name}` }), root);
        assert.deepEqual(said(), [[`You verified Bob in ${name}`, `Verified: you compared codes with Bob in ${name}.`]], "a den's name as typed");
        assert.equal(findAll(root, (n) => n.localName === 'b').length, 0, 'and no element of it');
    } finally {
        mount(null, root);
    }
});

// Link with another account: who its picker offers, a group a den, and
// whom it leaves out, in what order and how many; and the picker over the store, its
// box, a pick's link, a refusal's line, and every name in it as text.

import { answers, browser, findAll, has, hear, list, press, sent, settle, status, type, until, view } from './page.js';
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { h, render as mount } from 'preact';

browser.open('/');
const { MOST, linkCandidates, linksAccounts, personOf } = await import('../src/core/linkpicker.js');
const { LinkPicker } = await import('../src/linkpicker.jsx');
const { dens } = await import('../src/chat/denstore.js');

const root = document.createElement('div');
after(() => {
    mount(null, root);
    dens().stop();
});

// Each den's members: the member is 1 everywhere, Bo 2 in a, and the rest
// as each den gave them.
const me = { id: '1', username: 'me', display_name: 'Me' };
const member = (id, username, display_name, more = {}) => ({ id, username, display_name, ...more });
const membersOf = {
    a: [me, member('2', 'bo', 'Bo'), member('3', 'cy', 'Cy')],
    b: [me, member('4', 'zed', 'Zed'), member('5', 'bo', 'Robert'), member('6', 'amy', 'Amy'), member('7', 'old', 'Old', { left_at: 9 }), member('8', 'x', 'BO')],
    c: [me, member('9', 'ann', 'Ann')],
    d: [me, member('10', 'dee', 'Dee')],
};
const inStore = (id) => ({ loaded: true, view: view(id, { members: membersOf[id] }) });
const states = new Map(['a', 'b', 'c', 'd'].map((id) => [id, inStore(id)]));
const BO = { den_id: 'a', member_id: '2' };
const shown = (groups) => groups.map((g) => `${g.den.den_id} ${g.host}: ${g.members.map((m) => m.id).join(' ')}`);

test("the picker offers the other dens' members, a group a den in the list's order, by name, and none first for a name like the account's", () => {
    const listed = list(1, status('a'), status('b'), status('c'));
    assert.deepEqual(shown(linkCandidates(listed, states, BO)), ['b b.example: 6 8 5 4', 'c c.example: 9'],
        "BO and Robert, @bo, where their names fall: a name is anyone's to take; the member's own account and Old, who left, left out; and nobody of a, the account's own den");
});

test('the picker lists fifty members at most, and says there are more', () => {
    const crowd = (n) => [me, ...Array.from({ length: n }, (_, i) => member(String(100 + i), `m${i}`, `M ${String(i).padStart(3, '0')}`))];
    const big = new Map([['a', inStore('a')], ['b', { loaded: true, view: view('b', { members: crowd(45) }) }], ['c', { loaded: true, view: view('c', { members: crowd(30) }) }],
        ['d', inStore('d')]]);
    const listed = list(1, status('a'), status('b'), status('c'), status('d'));
    const all = linkCandidates(listed, big, BO);
    assert.equal(MOST, 50);
    assert.deepEqual(all.map((g) => [g.den.den_id, g.members.length]), [['b', 45], ['c', 5]], "c's cut, and d's left out");
    assert.equal(all.more, true);
    const found = linkCandidates(listed, big, BO, 'M 02');
    assert.deepEqual(found.map((g) => [g.den.den_id, g.members.length]), [['b', 10], ['c', 10]], 'the box finds the rest');
    assert.ok(!found.more);
    assert.ok(!linkCandidates(list(1, status('a'), status('b')), big, BO).more, 'forty-five are all there are');
});

test("a den the person has an account in already is left out, as are dens this device is out of and dens whose state isn't in", () => {
    const people = [[BO, { den_id: 'c', member_id: '9' }]];
    const listed = { ...list(1, status('a'), status('b'), status('c'), status('d', { state: 'revoked' })), people };
    assert.deepEqual(shown(linkCandidates(listed, states, BO)), ['b b.example: 6 8 5 4'], 'c taken, d signed out of');
    assert.deepEqual(shown(linkCandidates(listed, states, { den_id: 'c', member_id: '9' })), ['b b.example: 6 8 5 4'], "the same person from c's side");
    const removed = list(1, status('a'), status('b', { state: 'removed' }), status('c'));
    assert.deepEqual(shown(linkCandidates(removed, states, BO)), ['c c.example: 9']);
    const loading = new Map([...states, ['b', { loaded: false, view: null, error: '' }], ['c', { loaded: true, view: null, error: 'No answer.' }]]);
    assert.deepEqual(shown(linkCandidates(list(1, status('a'), status('b'), status('c')), loading, BO)), []);
    assert.deepEqual(linkCandidates(null, states, BO), [], 'no list yet');
});

test("a member whose own person has an account in a den the account's person has one in is left out, the two groups sharing no den", () => {
    // Robert in b and Ann in c are one person, and so are Zed in b and Dee in d.
    const people = [[{ den_id: 'b', member_id: '5' }, { den_id: 'c', member_id: '9' }], [{ den_id: 'b', member_id: '4' }, { den_id: 'd', member_id: '10' }]];
    const listed = { ...list(1, status('a'), status('b'), status('c'), status('d')), people };
    assert.deepEqual(shown(linkCandidates(listed, states, BO)), ['b b.example: 6 8 5 4', 'c c.example: 9', 'd d.example: 10'],
        "Bo is nobody's yet, so everyone's person can take a's account");
    // Dee's person has Zed in b, so Ann, whose person has Robert in b, is
    // left out, and c with her.
    assert.deepEqual(shown(linkCandidates(listed, states, { den_id: 'd', member_id: '10' })), ['a a.example: 2 3'], "from Dee's side");
});

test("a person's account in another den isn't offered to one whose person has an account in its den", () => {
    // The browser check's case: Alice in a and in b are one person, and
    // Carol's card is in b.
    const alice = [{ den_id: 'a', member_id: '2' }, { den_id: 'b', member_id: '5' }];
    const listed = { ...list(1, status('a'), status('b')), people: [alice] };
    const carol = { den_id: 'b', member_id: '6' };
    assert.deepEqual(shown(linkCandidates(listed, states, carol)), ['a a.example: 3'], "Alice's a account left out, her person having b's already");
    assert.deepEqual(shown(linkCandidates(listed, states, { den_id: 'a', member_id: '3' })), ['b b.example: 6 8 4'], "and from a's side, Alice's b account");
});

test('what the box holds keeps those whose names start with it, or a word of them', () => {
    const listed = list(1, status('a'), status('b'), status('c'));
    assert.deepEqual(shown(linkCandidates(listed, states, BO, ' AM ')), ['b b.example: 6']);
    assert.deepEqual(shown(linkCandidates(listed, states, BO, 'bo')), ['b b.example: 8 5'], 'by username or display name');
    assert.deepEqual(shown(linkCandidates(listed, states, BO, 'ann')), ['c c.example: 9']);
    assert.deepEqual(shown(linkCandidates(listed, states, BO, 'nobody')), []);
});

test("an account's person is the group people puts it in, and linking takes two dens this device is in", () => {
    const people = [null, 'x', [{ den_id: 'b', member_id: '5' }, BO]];
    assert.equal(personOf(people, BO), people[2]);
    assert.equal(personOf(people, { den_id: 'a', member_id: '3' }), null);
    assert.equal(personOf(undefined, BO), null);
    assert.equal(linksAccounts(list(1, status('a'), status('b'))), true);
    assert.equal(linksAccounts(list(1, status('a'), status('b', { state: 'offline' }))), true, 'offline is still in');
    assert.equal(linksAccounts(list(1, status('a'), status('b', { state: 'revoked' }), status('c', { state: 'removed' }))), false);
    assert.equal(linksAccounts(null), false);
});

// The picker over the store, for Bo in a.
const picker = () => root.find(has('data-link-picker'));
const picks = () => findAll(root, has('data-link-pick')).map((n) => n.attributes['data-link-pick']);
Object.assign(answers, {
    'GET /api/dens': list(1, status('a'), status('b'), status('c', { name: '<img src=x onerror=alert(1)>' })),
    'GET /api/dens/a/state': view('a', { members: membersOf.a }),
    'GET /api/dens/b/state': view('b', { members: membersOf.b }),
    'GET /api/dens/c/state': view('c', { members: membersOf.c, name: '<img src=x onerror=alert(1)>' }),
});
let closed = 0;
const draw = () => mount(h(LinkPicker, { account: BO, onClose: () => closed++ }), root);

test('the picker is a dialog titled for what it does, a line under it, a box, and each den under its name and host, a button a member', async () => {
    draw();
    await until(() => picks().length === 5, 'the candidates');
    assert.equal(picker().attributes.role, 'dialog');
    assert.equal(picker().attributes['aria-label'], 'Link with another account');
    assert.match(picker().textContent, /Shows them as one person on this device\. No den is told\./);
    assert.ok(picker().find(has('data-link-search')), 'a box');
    assert.deepEqual(picks(), ['b:6', 'b:8', 'b:5', 'b:4', 'c:9']);
    const group = (id) => root.find(has('data-link-group', id));
    assert.deepEqual(findAll(group('b'), (n) => n.localName === 'span' && /\bblock\b/.test(n.attributes.class || '')).map((n) => n.textContent), ['Den b', 'b.example']);
    const robert = root.find(has('data-link-pick', 'b:5'));
    assert.equal(robert.localName, 'button');
    assert.match(robert.textContent, /Robert.*@bo/);
    assert.ok(robert.find(has('data-avatar')), 'with their picture');
    assert.equal(robert.attributes['aria-label'], 'Robert, @bo, Den b, b.example');
});

test("a den's name and a member's are text, and the den's host tells it apart", async () => {
    const group = root.find(has('data-link-group', 'c'));
    assert.ok(group.textContent.includes('<img src=x onerror=alert(1)>'), 'as typed');
    assert.ok(group.textContent.includes('c.example'));
    assert.equal(findAll(root, (n) => n.localName === 'img' || n.localName === 'script').length, 0, 'and no element of it');
    answers['GET /api/dens/b/state'] = view('b', { members: [me, member('5', 'bo', '<b>Robert</b>')] });
    await dens().reload('b');
    await until(() => picks().length === 2, "b's new members");
    assert.ok(root.find(has('data-link-pick', 'b:5')).textContent.includes('<b>Robert</b>'));
    assert.equal(findAll(root, (n) => n.localName === 'b').length, 0);
    answers['GET /api/dens/b/state'] = view('b', { members: membersOf.b });
    await dens().reload('b');
    await until(() => picks().length === 5, "b's members back");
});

test('the box finds members by name, and says where nobody matches', async () => {
    const box = () => root.find(has('data-link-search'));
    type(box(), 'ann');
    await until(() => picks().length === 1, 'Ann alone');
    assert.deepEqual(picks(), ['c:9']);
    type(box(), 'nobody');
    await until(() => picks().length === 0, 'nobody');
    assert.equal(root.find(has('data-link-none')).textContent.trim(), 'Nobody matches.');
    type(box(), '');
    await until(() => picks().length === 5, 'everyone again');
});

test('a pick links the two accounts and closes; a refusal shows the service\'s line and keeps the picker', async () => {
    const inner = globalThis.fetch;
    const line = 'This person already has an account in that den. Separate it first.';
    globalThis.fetch = async (path, opts = {}) => {
        if (path === '/api/people/link' && JSON.parse(opts.body).b.member_id === '9') {
            sent['POST /api/people/link'] = JSON.parse(opts.body);
            return { ok: false, status: 400, headers: { get: () => null }, text: async () => JSON.stringify({ error: line }) };
        }
        return inner(path, opts);
    };
    try {
        root.find(has('data-link-pick', 'c:9')).dispatch('click');
        await until(() => picker()?.textContent.includes(line), "the service's line");
        assert.deepEqual(sent['POST /api/people/link'], { a: BO, b: { den_id: 'c', member_id: '9' } });
        assert.equal(closed, 0, 'the picker stays');
        assert.equal(root.find(has('data-link-pick', 'c:9')).attributes.disabled, undefined, 'and can be picked again');
    } finally {
        globalThis.fetch = inner;
    }
    answers['POST /api/people/link'] = {};
    root.find(has('data-link-pick', 'b:5')).dispatch('click');
    await until(() => closed === 1, 'closed');
    assert.deepEqual(sent['POST /api/people/link'], { a: BO, b: { den_id: 'b', member_id: '5' } });
});

test('Escape closes the picker', async () => {
    const was = closed;
    draw();
    await until(() => picks().length > 0, 'the picker');
    assert.equal(press('Escape'), true, 'the key taken');
    assert.equal(closed, was + 1);
});

test('with nobody to offer, the picker says so', async () => {
    hear({ t: 'dens', d: { ...list(2, status('a'), status('b'), status('c')), people: [[BO, { den_id: 'b', member_id: '5' }, { den_id: 'c', member_id: '9' }]] } });
    await until(() => picks().length === 0, 'nobody left');
    await settle(20);
    assert.equal(root.find(has('data-link-none')).textContent.trim(), 'Nobody in your other dens to link with.');
});

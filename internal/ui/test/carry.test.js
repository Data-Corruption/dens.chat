// Signing in once: on the device that approved a new one, the offer to
// sign it in to the member's other dens, after any request that waits,
// with its line in the notices strip while it's closed; and on the new
// device, what the other is signing it in to, whose Sign in opens the
// sign-in filled in and pinned to the den's ID.

import { answers, asked, browser, click, dialog, findAll, has, hear, list, sent, settle, status, submit, type, until, view } from './page.js';
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { h, render as mount } from 'preact';

browser.open('/den/a/11');
const { App } = await import('../src/app.jsx');
const { dens } = await import('../src/chat/denstore.js');
const { openAddDen } = await import('../src/ui/dialogs.js');

const root = document.createElement('div');
after(() => {
    mount(null, root);
    dens().stop();
});
const strip = () => root.find(has('data-strip'));
const open = () => findAll(root, dialog);
const offerShown = (id) => open().find(has('data-carry-offer', id));
// The store and the requests hidden outlive each test, so every list is
// newer than the last, and every entry's ID new.
let version = 1;
const said = (more = {}, a = {}) => hear({ t: 'dens', d: { ...list(++version, status('a', a), status('b')), ...more } });
const button = (text) => (n) => n.localName === 'button' && n.textContent.trim() === text;
const words = (node) => node.textContent.replace(/\s+/g, ' ');

Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'test' }, configurable: true });

Object.assign(answers, {
    'GET /api/status': { passwordSet: true, locked: false, version: 'v1.18.0' },
    'GET /api/dens': list(1, status('a'), status('b')),
    'GET /api/dens/a/state': view('a'),
    'GET /api/dens/b/state': view('b'),
    'GET /api/dens/a/channels/11/messages': { messages: [] },
});

const offer = (id, more = {}) => ({
    id, den_id: 'a', label: 'Pixel 9 (Android)', expires_at: Date.now() + 600000, state: 'offer',
    dens: [
        { den_id: 'b', name: 'Den b', url: 'https://b.example', bring: true },
        { den_id: 'y1', name: '<b>Raid</b> Night', url: 'https://raid.example', bring: true },
        { den_id: 'n1', name: 'Book Club', url: 'https://books.example', bring: false, why: 'offline' },
        { den_id: 'n2', name: 'Chess', url: 'https://chess.example', bring: false, why: 'signed_out' },
        { den_id: 'n3', name: 'Garden', url: 'https://garden.example', bring: false, why: 'no_key' },
        { den_id: 'n4', name: 'Hike', url: 'https://hike.example', bring: false, why: 'waiting' },
        { den_id: 'n5', name: 'Old', url: 'https://old.example', bring: false, why: 'old' },
        { den_id: 'n6', name: 'Odd', url: 'https://odd.example', bring: false, why: 'something_newer' },
    ],
    ...more,
});

const row = (node, id) => node.find(has('data-carry-den', id));
const note = (node) => node.find(has('data-den-note'))?.textContent || '';

test("an offer opens as a dialog naming the new device by its label, with the dens it signs in to and, apart, those it can't, each with why", async () => {
    mount(h(App, { instance: 'test', version: 'v0' }), root);
    await until(() => strip(), 'the frame');
    said({ carries: [offer('c1')] });
    await until(() => offerShown('c1'), "the offer's dialog");
    const d = offerShown('c1');
    assert.equal(d.attributes['aria-label'], 'Sign in to your other dens');
    assert.equal(d.find(has('data-carry-label')).textContent, 'Pixel 9 (Android)');
    assert.match(words(d), /Your new device can sign in to your other dens too: Pixel 9 \(Android\)\./);

    for (const id of ['b', 'y1']) assert.equal(row(d, id).attributes['data-carry-bring'], 'true', id);
    for (const id of ['n1', 'n2', 'n3', 'n4', 'n5', 'n6']) assert.equal(row(d, id).attributes['data-carry-bring'], 'false', id);
    assert.equal(row(d, 'b').parentNode, row(d, 'y1').parentNode, 'those it brings in one list');
    assert.equal(row(d, 'n1').parentNode, row(d, 'n6').parentNode, "and those it can't in another");
    assert.notEqual(row(d, 'b').parentNode, row(d, 'n1').parentNode);
    assert.match(words(d), /Signs in to.*Can't sign in to/);
    assert.equal(note(row(d, 'b')), '', 'a den it brings needs no words');
    assert.equal(note(row(d, 'n1')), 'Offline');
    assert.equal(note(row(d, 'n2')), 'Signed out on this device');
    assert.equal(note(row(d, 'n3')), 'No DM recovery key on this device');
    assert.equal(note(row(d, 'n4')), "Starting over isn't finished");
    assert.equal(note(row(d, 'n5')), 'Runs an older Dens');
    assert.equal(note(row(d, 'n6')), '', 'a reason it has no words for says none');
    assert.doesNotMatch(words(d), /something_newer/);

    // A den's name is text, its address's host under it.
    assert.equal(row(d, 'y1').find(has('data-den-name')).textContent, '<b>Raid</b> Night');
    assert.equal(row(d, 'y1').find(has('data-den-host')).textContent, 'raid.example');
    assert.equal(findAll(d, (n) => n.localName === 'b').length, 0, 'no element of its making');

    assert.match(words(d), /Go on only once the new device shows it's signed in\./);
    const password = d.find(has('data-carry-password'));
    assert.equal(password.localName, 'input');
    assert.equal(password.attributes.type, 'password');
    assert.equal(d.find(has('data-carry-start')).textContent.trim(), 'Sign it in');
    assert.equal(d.find(has('data-carry-decline')).textContent.trim(), 'Decline');
    assert.equal(!!d.find(has('data-carry-started')), false);
    assert.equal(!!strip().find(has('data-strip-carry')), false, 'no line while its dialog is open');
});

test('an offer closed waits in a line of the notices strip, whose Show opens it again, and declines nothing', async () => {
    click(offerShown('c1').find(has('aria-label', 'Close')));
    await until(() => !offerShown('c1') && strip().find(has('data-strip-carry', 'c1')), 'the line');
    const line = strip().find(has('data-strip-carry', 'c1'));
    assert.equal(words(line).trim(), 'Your new device can sign in to your other dens too: Pixel 9 (Android).Show');
    assert.equal(asked.includes('DELETE /api/carries/c1'), false, 'closing declines nothing');
    click(line.find(button('Show')));
    await until(() => offerShown('c1') && !strip().find(has('data-strip-carry')), 'the dialog again');
});

test('a wrong local password says so in the dialog, which stays, its field emptied', async () => {
    const inner = globalThis.fetch;
    globalThis.fetch = async (path, opts = {}) => {
        if (path === '/api/carries/c1' && opts.method === 'POST') {
            sent['POST /api/carries/c1'] = JSON.parse(opts.body);
            return { ok: false, status: 403, headers: { get: () => null }, text: async () => 'wrong password\n' };
        }
        return inner(path, opts);
    };
    try {
        const d = offerShown('c1');
        type(d.find(has('data-carry-password')), 'not it');
        await settle(20);
        submit(d.find((n) => n.localName === 'form'));
        await until(() => /wrong password/.test(offerShown('c1')?.textContent || ''), "the service's words");
        assert.deepEqual(sent['POST /api/carries/c1'], { password: 'not it' });
        assert.equal(open().length, 1, 'the dialog stays');
        assert.equal(offerShown('c1').find(has('data-carry-password')).value, '', 'the password kept nowhere');
        assert.equal(!!offerShown('c1').find(has('data-carry-started')), false);
    } finally {
        globalThis.fetch = inner;
    }
});

test("starting posts the local password and says it's started at once, then each den as it stands, until Done", async () => {
    answers['POST /api/carries/c1'] = '';
    answers['DELETE /api/carries/c1'] = '';
    const d = offerShown('c1');
    type(d.find(has('data-carry-password')), 'local password');
    await settle(20);
    submit(d.find((n) => n.localName === 'form'));
    await until(() => offerShown('c1')?.find(has('data-carry-started')), 'started');
    assert.deepEqual(sent['POST /api/carries/c1'], { password: 'local password' });
    const started = offerShown('c1');
    assert.match(words(started.find(has('data-carry-started'))), /Started: the new device is signing in by itself\./);
    assert.equal(!!started.find(has('data-carry-password')), false, 'no password once started');
    assert.equal(!!started.find(has('data-carry-start')), false);
    assert.equal(!!started.find(has('data-carry-decline')), false);

    const dens = offer('c1').dens.map((x) => ({ ...x, state: x.bring ? '' : 'left' }));
    dens[0].state = 'vouched';
    said({ carries: [offer('c1', { state: 'started', dens })] });
    await until(() => note(row(offerShown('c1'), 'b')) === 'Let in', "a den its key's let in at");
    assert.equal(row(offerShown('c1'), 'b').attributes['data-carry-state'], 'vouched');
    assert.equal(note(row(offerShown('c1'), 'y1')), 'Waiting');
    assert.equal(note(row(offerShown('c1'), 'n1')), 'Offline', "one it couldn't bring keeps its why");

    click(offerShown('c1').find(has('data-carry-done')));
    await until(() => asked.includes('DELETE /api/carries/c1'), 'stopped listing');
    said({ carries: [] });
    await until(() => !offerShown('c1'), 'the dialog gone');
    assert.equal(!!strip().find(has('data-strip-carry')), false, 'with no line');
});

test('a started entry shows nothing but its started state, and closing it stops listing it', async () => {
    answers['DELETE /api/carries/c2'] = '';
    const dens = offer('c2').dens.map((x) => ({ ...x, state: x.bring ? 'vouched' : 'left' }));
    said({ carries: [offer('c2', { state: 'started', dens })] });
    await until(() => offerShown('c2'), 'its dialog');
    const d = offerShown('c2');
    assert.ok(d.find(has('data-carry-started')));
    assert.ok(d.find(has('data-carry-done')));
    for (const gone of ['data-carry-password', 'data-carry-start', 'data-carry-decline']) assert.equal(!!d.find(has(gone)), false, gone);
    assert.equal(note(row(d, 'y1')), 'Let in');
    click(d.find(has('aria-label', 'Close')));
    await until(() => asked.includes('DELETE /api/carries/c2'), 'stopped listing');
    said({ carries: [] });
    await until(() => !offerShown('c2'), 'the dialog gone');
});

test('a request that waits shows before an offer, which declines', async () => {
    answers['DELETE /api/carries/c3'] = '';
    const r = { id: 'r1', label: 'Laptop (Linux)', requested_at: 1, expires_at: Date.now() + 600000 };
    said({ carries: [offer('c3', { dens: [offer('c3').dens[2]] })] }, { requests: [r] });
    await until(() => open()[0]?.find(has('data-approval')), "the request's dialog");
    assert.equal(open().length, 1, 'one at a time');
    assert.equal(!!offerShown('c3'), false);
    assert.equal(!!strip().find(has('data-strip-carry')), false, 'the offer waiting, not closed');

    said({ carries: [offer('c3', { dens: [offer('c3').dens[2]] })] });
    await until(() => offerShown('c3'), 'the offer once the request is gone');
    const d = offerShown('c3');
    assert.equal(d.find(has('data-carry-start')).textContent.trim(), 'Continue', 'with no den to bring');
    click(d.find(has('data-carry-decline')));
    await until(() => asked.includes('DELETE /api/carries/c3'), 'declined');
    assert.equal(asked.includes('POST /api/carries/c3'), false);
    said({ carries: [] });
    await until(() => !offerShown('c3'), 'the dialog gone');
});

const carried = (id, more = {}) => ({
    id, den_id: 'a', expires_at: Date.now() + 600000, active: true,
    dens: [
        { den_id: 'y1', name: 'Raid Night', url: 'https://raid.example', username: 'sam', state: 'bringing' },
        { den_id: 'y2', name: 'Den b', url: 'https://b.example', username: 'me', state: 'done' },
        { den_id: 'y3', name: '<b>Book</b> Club', url: 'https://books.example', username: 'sam', state: 'left', why: 'offline' },
        { den_id: 'y4', name: 'Chess', url: 'https://chess.example', username: 'sam', state: 'left', why: 'failed' },
    ],
    ...more,
});
const carriedShown = (id) => open().find(has('data-carried', id));
const carriedRow = (node, id) => node.find(has('data-carried-den', id));

test('what another device is bringing is a line of the notices strip, whose Show lists each den as it stands', async () => {
    said({ carried: [carried('k1')] });
    await until(() => strip().find(has('data-strip-carried', 'k1')), 'the line');
    const line = strip().find(has('data-strip-carried', 'k1'));
    assert.equal(words(line).trim(), 'Your other device is signing this one in to Raid Night.Show');
    assert.equal(open().length, 0, 'no dialog until Show');

    click(line.find(button('Show')));
    await until(() => carriedShown('k1'), 'its dialog');
    const d = carriedShown('k1');
    assert.equal(d.attributes['aria-label'], 'Your other dens');
    assert.deepEqual(['y1', 'y2', 'y3', 'y4'].map((id) => carriedRow(d, id).attributes['data-carried-state']), ['bringing', 'done', 'left', 'left']);
    assert.match(words(carriedRow(d, 'y1')), /Signing in/);
    assert.match(words(carriedRow(d, 'y2')), /Signed in/);
    assert.equal(note(carriedRow(d, 'y3')), "Offline on your other device. Once it's back, use Add a device in its menu there.");
    assert.equal(note(carriedRow(d, 'y4')), "Couldn't sign in. Use Add a device in its menu on your other device.");
    assert.deepEqual(findAll(d, has('data-carried-signin')).map((n) => n.attributes['data-carried-signin']), ['y3', 'y4'], 'Sign in for a den left alone');
    assert.equal(carriedRow(d, 'y3').find(has('data-den-name')).textContent, '<b>Book</b> Club');
    assert.equal(carriedRow(d, 'y3').find(has('data-den-host')).textContent, 'books.example');
    assert.equal(findAll(d, (n) => n.localName === 'b').length, 0, 'no element of its making');
    assert.ok(strip().find(has('data-strip-carried', 'k1')), 'the line stays while its entry is listed');

    // Once nothing is being brought, the line says what's left.
    const left = carried('k1').dens.map((x) => (x.state === 'bringing' ? { ...x, state: 'done' } : x));
    said({ carried: [carried('k1', { active: false, dens: left })] });
    await until(() => /2 dens wait for you to sign in\./.test(strip().textContent), 'the dens left');
    said({ carried: [carried('k1', { dens: left.filter((x) => x.den_id !== 'y4') })] });
    await until(() => /<b>Book<\/b> Club waits for you to sign in\./.test(strip().textContent), 'the den left');
    assert.equal(findAll(strip(), (n) => n.localName === 'b').length, 0);
});

test("Sign in opens the sign-in with the den's address and username filled in, and posts its ID", async () => {
    answers['POST /api/dens/signin'] = { den: { den_id: 'y3', name: 'Book Club', url: 'https://books.example', seal: 'S' }, recovery_codes_left: 5, signed_out: 0 };
    delete sent['POST /api/dens/signin'];
    click(carriedShown('k1').find(has('data-carried-signin', 'y3')));
    await until(() => !carriedShown('k1') && open()[0]?.find(has('data-den-address')), 'the sign-in, in its place');
    const d = open()[0];
    assert.equal(open().length, 1);
    assert.equal(d.attributes['aria-label'], '<b>Book</b> Club');
    assert.equal(d.find(has('data-den-address')).textContent, 'https://books.example');
    const [username, password] = findAll(d, (n) => n.localName === 'input');
    assert.equal(username.attributes.value, 'sam');
    type(password, 'den password');
    await settle(20);
    submit(d.find((n) => n.localName === 'form'));
    await until(() => sent['POST /api/dens/signin'], 'the sign-in');
    assert.deepEqual(sent['POST /api/dens/signin'], { den: 'https://books.example', username: 'sam', password: 'den password', recovery_code: '', den_id: 'y3' });
    await until(() => /Signed in, with 5 recovery codes left/.test(open()[0]?.textContent || ''), 'signed in');
    click(open()[0].find(has('aria-label', 'Close')));
    await until(() => open().length === 0, 'closed');
});

test('a sign-in opened any other way posts no den ID', async () => {
    answers['POST /api/dens/signin'] = { den: { den_id: 'a', name: 'Den a', url: 'https://a.example', seal: 'S' }, recovery_codes_left: 5, signed_out: 0 };
    // Sign in again, at a den that signed this device out.
    delete sent['POST /api/dens/signin'];
    openAddDen({ den: 'https://a.example', username: 'me', name: 'Den a' });
    await until(() => open()[0]?.find(has('data-den-address')), 'the sign-in');
    type(findAll(open()[0], (n) => n.localName === 'input')[1], 'den password');
    await settle(20);
    submit(open()[0].find((n) => n.localName === 'form'));
    await until(() => sent['POST /api/dens/signin'], 'the sign-in');
    assert.equal('den_id' in sent['POST /api/dens/signin'], false);
    click(open()[0].find(has('aria-label', 'Close')));
    await until(() => open().length === 0, 'closed');

    // A den's address, typed.
    delete sent['POST /api/dens/signin'];
    openAddDen({ way: 'address' });
    await until(() => open()[0]?.find(has('data-way', 'address')), 'Add a den');
    const way = open()[0].find(has('data-way', 'address'));
    type(way.find((n) => n.localName === 'input'), 'books.example');
    await settle(20);
    submit(way);
    await until(() => open()[0]?.find(has('data-den-address')), 'the sign-in');
    const [username, password] = findAll(open()[0], (n) => n.localName === 'input');
    type(username, 'sam');
    type(password, 'den password');
    await settle(20);
    submit(open()[0].find((n) => n.localName === 'form'));
    await until(() => sent['POST /api/dens/signin'], 'the sign-in');
    assert.equal('den_id' in sent['POST /api/dens/signin'], false);
    click(open()[0].find(has('aria-label', 'Close')));
    await until(() => open().length === 0, 'closed');
});

test('Dismiss stops listing what was carried, and an entry that leaves the list closes its dialog', async () => {
    answers['DELETE /api/carried/k1'] = '';
    click(strip().find(has('data-strip-carried', 'k1')).find(button('Show')));
    await until(() => carriedShown('k1'), 'its dialog');
    click(carriedShown('k1').find(has('data-carried-dismiss')));
    await until(() => asked.includes('DELETE /api/carried/k1') && !carriedShown('k1'), 'dismissed');
    said({ carried: [] });
    await until(() => !strip().find(has('data-strip-carried')), 'the line gone');

    said({ carried: [carried('k2')] });
    await until(() => strip().find(has('data-strip-carried', 'k2')), "another's line");
    click(strip().find(has('data-strip-carried', 'k2')).find(button('Show')));
    await until(() => carriedShown('k2'), 'its dialog');
    said({ carried: [] });
    await until(() => !carriedShown('k2') && !strip().find(has('data-strip-carried')), 'gone with its entry');
    assert.equal(asked.includes('DELETE /api/carried/k2'), false);
});

test('with no entry, nothing shows', async () => {
    said({ carries: [], carried: [] });
    await until(() => dens().list()?.version === version, 'the list');
    await settle(20);
    assert.equal(!!strip().find(has('data-strip-carry')), false);
    assert.equal(!!strip().find(has('data-strip-carried')), false);
    assert.equal(open().length, 0);
    // An entry in a state the page doesn't know asks for nothing.
    said({ carries: [offer('c9', { state: 'newer' })] });
    await until(() => dens().list()?.version === version, 'the list');
    await settle(20);
    assert.equal(open().length, 0, 'no dialog');
    assert.equal(!!strip().find(has('data-strip-carry')), false, 'and no line');
    // A list from a service without them likewise.
    said();
    await until(() => dens().list()?.version === version, 'the list');
    await settle(20);
    assert.equal(strip().childNodes.length, 0);
    assert.equal(open().length, 0);
});

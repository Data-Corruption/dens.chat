// The settings' Linking: a row a joined den, its switch and how its link
// stands, unlinking asked in place, Reset link and what it reached, and
// Start over everywhere, a box a connected den, with its key shown once.

import { answers, findAll, has, hear, list, press, sent, settle, status, submit, type, until } from './page.js';
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { h, render as mount } from 'preact';

const { SettingsDialog } = await import('../src/settings.jsx');
const { onOpenSettings } = await import('../src/ui/dialogs.js');

let copied = '';
Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'test', clipboard: { async writeText(t) { copied = t; } } }, configurable: true });

const root = document.createElement('div');
after(() => mount(null, root));

const rows = () => findAll(root, has('data-link-den'));
const row = (id) => root.find(has('data-link-den', id));
const toggleOf = (id) => row(id).find((n) => n.localName === 'input' && n.attributes.type === 'checkbox');
const on = (input) => 'checked' in input.attributes;
const off = (input) => 'disabled' in input.attributes;
const stateOf = (id) => row(id).find(has('data-link-state'))?.textContent.trim() ?? null;
const button = (node, text) => node.find((n) => n.localName === 'button' && n.textContent.trim() === text);
const dialogs = () => findAll(root, (n) => n.attributes?.role === 'dialog' && n.attributes['aria-label'] !== 'Settings');

let version = 1;
const dens = [
    status('a', { link: 'on' }),
    status('b', { link: 'off' }),
    status('c', { link: 'key', seal: false }),
    status('d', { link: 'taken' }),
    status('e', { link: 'old' }),
    status('f', { link: 'on', state: 'offline' }),
    status('g'),
];
answers['GET /api/dens'] = list(version, ...dens);

// The settings hear Escape on the document, which page.js leaves deaf:
// what they listen with is kept here, for a test to press it to.
const documentKeys = [];
document.addEventListener = (type, fn) => type === 'keydown' && documentKeys.push(fn);
document.removeEventListener = (type, fn) => type === 'keydown' && documentKeys.includes(fn) && documentKeys.splice(documentKeys.indexOf(fn), 1);
// escape presses Escape as a browser tells the window's listeners, the
// capturing ones first, and then the document's.
function escape() {
    const defaultPrevented = press('Escape');
    for (const fn of [...documentKeys]) fn({ key: 'Escape', defaultPrevented, target: null });
}

let closed = 0;
const settings = (linking) => h(SettingsDialog, {
    section: 'linking', denID: '', onSection() {}, onClose: () => closed++, navigate() {}, instance: 'test', version: 'v0', pair: '', status: { linking },
});
mount(settings(true), root);

test("each joined den has a row, its name and its address's host, a switch, and how its link stands", async () => {
    await until(() => rows().length === 7, 'the rows');
    assert.match(row('a').textContent, /Den a.*a\.example/);
    const states = Object.fromEntries('abcdefg'.split('').map((id) => [id, stateOf(id)]));
    assert.deepEqual(states, {
        a: 'Linked', b: 'Kept apart', c: "Needs this den's DM recovery key. Enter it", d: 'Another of your accounts in this den holds the link',
        e: "This den can't link accounts yet", f: 'Linked', g: null,
    });
    const switches = Object.fromEntries('abcdefg'.split('').map((id) => [id, `${on(toggleOf(id)) ? 'on' : 'off'}${off(toggleOf(id)) ? ', disabled' : ''}`]));
    assert.deepEqual(switches, {
        a: 'on', b: 'off', c: 'on', d: 'on', e: 'off, disabled', f: 'on, disabled', g: 'on',
    }, "wanted on where the den holds or wants it, and the install's answer where nothing is known; waiting offline and old");
});

test("a den this device knows nothing of yet shows its switch at the install's answer", async () => {
    mount(settings(false), root);
    await until(() => !on(toggleOf('g')), 'off with the answer off');
    assert.equal(stateOf('g'), null, 'and says nothing');
    assert.ok(on(toggleOf('a')), "a den's own state still leads");
    mount(settings(true), root);
    await until(() => on(toggleOf('g')), 'on with the answer on');
});

test("a den that needs its DM recovery key leads to that den's Password and recovery", async () => {
    const opened = [];
    const stop = onOpenSettings((o) => opened.push(o));
    try {
        button(row('c'), 'Enter it').dispatch('click');
        assert.deepEqual(opened, [{ section: 'password', denID: 'c' }]);
    } finally {
        stop();
    }
});

test('turning a den off asks in place, and Cancel leaves it on', async () => {
    toggleOf('a').dispatch('change', { currentTarget: { checked: false } });
    await until(() => row('a').find(has('data-unlink')), 'the question');
    const asking = row('a').find(has('data-unlink'));
    assert.match(asking.textContent, /Unlink this den\?.*Anyone who already saw the link may remember it\./);
    assert.equal(on(toggleOf('a')), false, 'the switch shows off while it asks');
    button(asking, 'Cancel').dispatch('click');
    await until(() => !row('a').find(has('data-unlink')), 'the question gone');
    assert.ok(on(toggleOf('a')), 'on again');
    assert.equal(sent['PUT /api/dens/a/link'], undefined, 'and nothing written');

    toggleOf('a').dispatch('change', { currentTarget: { checked: false } });
    await until(() => row('a').find(has('data-unlink')), 'the question again');
    toggleOf('a').dispatch('change', { currentTarget: { checked: true } });
    await until(() => !row('a').find(has('data-unlink')), 'the switch back on cancels it');
    assert.ok(on(toggleOf('a')));
    await settle(20);
    assert.equal(sent['PUT /api/dens/a/link'], undefined, 'writing nothing');
});

test('Unlink writes the den off, and the row says so at once', async () => {
    answers['PUT /api/dens/a/link'] = { link: 'off' };
    toggleOf('a').dispatch('change', { currentTarget: { checked: false } });
    await until(() => row('a').find(has('data-unlink')), 'the question');
    button(row('a').find(has('data-unlink')), 'Unlink').dispatch('click');
    await until(() => stateOf('a') === 'Kept apart', 'kept apart');
    assert.deepEqual(sent['PUT /api/dens/a/link'], { on: false });
    assert.equal(on(toggleOf('a')), false);
    assert.equal(!!row('a').find(has('data-unlink')), false);
});

test('turning a den on asks nothing', async () => {
    answers['PUT /api/dens/b/link'] = { link: 'on' };
    toggleOf('b').dispatch('change', { currentTarget: { checked: true } });
    await until(() => stateOf('b') === 'Linked', 'linked');
    assert.deepEqual(sent['PUT /api/dens/b/link'], { on: true });
    assert.equal(!!row('b').find(has('data-unlink')), false);
});

test('a den that holds the link on another account can still be kept apart, through Unlink this den?', async () => {
    assert.equal(off(toggleOf('d')), false, 'its switch turns');
    answers['PUT /api/dens/d/link'] = { link: 'off' };
    toggleOf('d').dispatch('change', { currentTarget: { checked: false } });
    await until(() => row('d').find(has('data-unlink')), 'the question');
    button(row('d').find(has('data-unlink')), 'Unlink').dispatch('click');
    await until(() => stateOf('d') === 'Kept apart', 'kept apart');
    assert.deepEqual(sent['PUT /api/dens/d/link'], { on: false });
});

test("a refused switch says why under its row, and goes back to where it was", async () => {
    toggleOf('g').dispatch('change', { currentTarget: { checked: false } });
    await until(() => row('g').find(has('data-unlink')), 'the question');
    button(row('g').find(has('data-unlink')), 'Unlink').dispatch('click');
    await until(() => /no such thing/.test(row('g').textContent), 'the refusal');
    assert.equal(on(toggleOf('g')), false, 'still asking, so off');
    button(row('g').find(has('data-unlink')), 'Cancel').dispatch('click');
    await until(() => on(toggleOf('g')), 'back on');
});

test('the list that comes after a switch leads again', async () => {
    hear({ t: 'dens', d: list(++version, ...dens.map((d) => (d.den_id === 'a' ? { ...d, link: 'taken' } : d))) });
    await until(() => stateOf('a') === 'Another of your accounts in this den holds the link', "the list's state");
    assert.equal(off(toggleOf('a')), false, 'and its switch still turns');
});

test('a den where Start over everywhere waits says to finish it first, its switch waiting', async () => {
    const finishing = dens.map((d) => {
        if (d.den_id === 'a') return { ...status('a'), start_over: true };
        if (d.den_id === 'b') return { ...d, link: 'on', start_over: true };
        return d;
    });
    hear({ t: 'dens', d: list(++version, ...finishing) });
    await until(() => stateOf('a') === 'Finish starting over here first', 'the line');
    assert.equal(stateOf('b'), 'Finish starting over here first', 'whatever link the list still gives it');
    for (const id of ['a', 'b']) {
        assert.equal(on(toggleOf(id)), false, `${id} off`);
        assert.ok(off(toggleOf(id)), `${id} disabled`);
    }
    hear({ t: 'dens', d: list(++version, ...dens) });
    await until(() => stateOf('a') === 'Linked', 'the den finished');
});

test("Reset link sits at the foot of Your dens, and Lost a device? holds Start over everywhere alone", async () => {
    const cards = findAll(root, (n) => n.localName === 'section' && /\bcard\b/.test(n.attributes.class || ''));
    const titled = (title) => cards.find((c) => c.find((n) => n.localName === 'h2')?.textContent.trim().startsWith(title));
    const yours = titled('Your dens');
    const lost = titled('Lost a device?');
    assert.ok(yours.find(has('data-reset-link')), 'Reset link under the rows');
    assert.equal(!!lost.find(has('data-reset-link')), false, 'not under Lost a device?');
    assert.ok(lost.find(has('data-start-over-everywhere')), 'which holds Start over everywhere');
    const body = yours.find((n) => /\bcard-body\b/.test(n.attributes.class || '')).childNodes;
    const list = body.findIndex((n) => n.localName === 'ul');
    const reset = body.findIndex((n) => !!n.find(has('data-reset-link')));
    assert.equal(reset, body.length - 1, 'at the foot');
    assert.ok(list >= 0 && list < reset, 'after the rows');
});

test('Reset link asks first, then names the dens it reached, cleared and missed', async () => {
    const open = root.find(has('data-reset-link'));
    assert.match(open.attributes.class, /text-error/, 'a danger button');
    open.dispatch('click');
    await until(() => root.find(has('data-reset-link-ask')), 'the question');
    const asking = root.find(has('data-reset-link-ask'));
    const said = findAll(asking, (n) => n.localName === 'p').map((p) => p.textContent.trim());
    assert.deepEqual(said, ['Makes a new link for your accounts.', 'A den you unlinked can no longer match it to your others.']);
    assert.doesNotMatch(asking.textContent, /lost/, 'saying nothing of a lost device');
    assert.ok(button(asking, 'Cancel'));
    answers['POST /api/linking/reset'] = { reached: ['a', 'b'], cleared: ['c'], missed: ['f', 'gone'] };
    button(asking, 'Reset link').dispatch('click');
    await until(() => root.find(has('data-reset-link-result')), 'the result');
    const result = root.find(has('data-reset-link-result'));
    assert.deepEqual(findAll(result, has('data-reset-reached')).map((n) => `${n.attributes['data-reset-reached']}:${n.textContent}`), ['a:Den a', 'b:Den b']);
    assert.deepEqual(findAll(result, has('data-reset-cleared')).map((n) => n.attributes['data-reset-cleared']), ['c']);
    assert.deepEqual(findAll(result, has('data-reset-missed')).map((n) => n.attributes['data-reset-missed']), ['f'], 'a den no longer listed left out');
    assert.match(result.textContent, /Reached Den a, Den b\./);
    assert.match(result.textContent, /Unlinked until this device has its DM recovery key: Den c\./);
    assert.match(result.textContent, /Not reached yet, and reset once connected: Den f\./);
    assert.match(result.textContent, /On a device that's in none of these dens, press Reset link there too\./);
    assert.equal(!!root.find(has('data-reset-link-ask')), false);

    answers['POST /api/linking/reset'] = { reached: [], cleared: [], missed: [] };
    root.find(has('data-reset-link')).dispatch('click');
    await until(() => root.find(has('data-reset-link-ask')), 'the question again');
    assert.equal(!!root.find(has('data-reset-link-result')), false, 'the last result gone');
    button(root.find(has('data-reset-link-ask')), 'Reset link').dispatch('click');
    await until(() => root.find(has('data-reset-link-result')), 'the result');
    assert.equal(root.find(has('data-reset-link-result')).textContent.trim(), 'None of your dens was linked.');
});

test('Start over everywhere takes a box a connected den, says which wait offline, and leaves a blank box out', async () => {
    root.find(has('data-start-over-everywhere')).dispatch('click');
    await until(() => dialogs().length === 1, 'its dialog');
    const dialog = dialogs()[0];
    assert.equal(dialog.attributes['aria-label'], 'Start over everywhere');
    assert.match(dialog.textContent, /DMs from before\s+become unreadable to you/);
    assert.match(dialog.textContent, /Your other devices are signed out/);
    const boxes = findAll(dialog, has('data-start-over-password'));
    assert.deepEqual(boxes.map((b) => b.attributes['data-start-over-password']), ['a', 'b', 'c', 'd', 'e', 'g'], 'a box a connected den');
    assert.equal(findAll(dialog, has('data-same-for-all')).length, 1, 'Same for all, once');
    assert.deepEqual(findAll(dialog, has('data-start-over-offline')).map((n) => n.textContent.trim()), ["Den f is offline: it finishes once it's connected."]);

    type(boxes[0], 'pa');
    type(boxes[2], 'pc');
    await settle(20);
    answers['POST /api/seal/start-over'] = {
        seal: 'NEW1-KEY2', dens: [{ den_id: 'a', done: true }, { den_id: 'c', done: true }, { den_id: 'b', done: false, error: 'No password was given for it.' }],
        reset: { reached: ['a', 'c'], cleared: [], missed: ['b'] },
    };
    submit(dialog.find((n) => n.localName === 'form'));
    await until(() => root.find(has('data-new-seal')), 'the new key');
    assert.deepEqual(sent['POST /api/seal/start-over'], { passwords: { a: 'pa', c: 'pc' } });
    assert.equal(dialogs().length, 0, 'the dialog closed');
    assert.equal(root.find(has('data-new-seal')).textContent, 'NEW1-KEY2');
    const lines = findAll(root, has('data-started-over-den')).map((n) => `${n.attributes['data-done']}:${n.textContent.trim()}`);
    assert.deepEqual(lines, ['true:Den a: started over.', 'true:Den c: started over.', 'false:Den b: No password was given for it.']);
    assert.match(root.find(has('data-started-over')).textContent, /Reached Den a, Den c\./, "and what the link's reset reached");
    assert.equal(rows().length, 0, 'in place of the rows');

    const done = button(root, 'Done');
    assert.equal(done.attributes.disabled, 'true', 'Done waits for the key to be copied');
    button(root, 'Copy').dispatch('click');
    await until(() => button(root, 'Done').attributes.disabled === undefined, 'Done let through');
    assert.equal(copied, 'NEW1-KEY2');
    button(root, 'Done').dispatch('click');
    await until(() => rows().length === 7, 'the rows again');
    assert.equal(!!root.find(has('data-new-seal')), false, 'and the key shown only the once');
});

test('Same for all hides the other boxes and sends the first to each connected den', async () => {
    root.find(has('data-start-over-everywhere')).dispatch('click');
    await until(() => dialogs().length === 1, 'its dialog');
    const dialog = () => dialogs()[0];
    dialog().find(has('data-same-for-all')).dispatch('change', { currentTarget: { checked: true } });
    await until(() => findAll(dialog(), has('data-start-over-password')).length === 1, 'one box');
    type(dialog().find(has('data-start-over-password')), 'same one');
    await settle(20);
    answers['POST /api/seal/start-over'] = { seal: 'K', dens: [], reset: { reached: [], cleared: [], missed: [] } };
    submit(dialog().find((n) => n.localName === 'form'));
    await until(() => root.find(has('data-new-seal')), 'the new key');
    assert.deepEqual(sent['POST /api/seal/start-over'], { passwords: { a: 'same one', b: 'same one', c: 'same one', d: 'same one', e: 'same one', g: 'same one' } });
    button(root, 'Copy').dispatch('click');
    await until(() => button(root, 'Done').attributes.disabled === undefined, 'Done let through');
    button(root, 'Done').dispatch('click');
    await until(() => rows().length === 7, 'the rows again');
});

test('Start over everywhere refused keeps its dialog and says why, and Escape closes the dialog', async () => {
    root.find(has('data-start-over-everywhere')).dispatch('click');
    await until(() => dialogs().length === 1, 'its dialog');
    delete answers['POST /api/seal/start-over'];
    type(dialogs()[0].find(has('data-start-over-password')), 'wrong');
    await settle(20);
    submit(dialogs()[0].find((n) => n.localName === 'form'));
    await until(() => /no such thing/.test(dialogs()[0]?.textContent || ''), 'the refusal');
    assert.equal(!!root.find(has('data-new-seal')), false);
    assert.ok(documentKeys.length > 0, "the settings' own Escape heard");
    escape();
    await until(() => dialogs().length === 0, 'the dialog closed');
    assert.equal(closed, 0, 'the settings still open');
    assert.equal(rows().length, 7);
    escape();
    assert.equal(closed, 1, 'and the next Escape closes them');
});

test('Start over everywhere passes over a den that signed this device out, saying so, and one it was removed from, saying nothing', async () => {
    hear({ t: 'dens', d: list(++version, ...dens, status('r', { state: 'revoked' }), status('m', { state: 'removed' })) });
    await until(() => rows().length === 9, 'the rows');
    root.find(has('data-start-over-everywhere')).dispatch('click');
    await until(() => dialogs().length === 1, 'its dialog');
    const dialog = dialogs()[0];
    assert.deepEqual(findAll(dialog, has('data-start-over-offline')).map((n) => n.attributes['data-start-over-offline']), ['f'], 'offline, the offline den alone');
    assert.deepEqual(findAll(dialog, has('data-start-over-signed-out')).map((n) => n.textContent.trim()), ["You're signed out of Den r: it isn't started over."]);
    assert.doesNotMatch(dialog.textContent, /Den m/, 'and nothing of the den it was removed from');
    assert.equal(findAll(dialog, has('data-start-over-password')).some((b) => ['r', 'm'].includes(b.attributes['data-start-over-password'])), false, 'no box for either');
    button(dialog, 'Cancel').dispatch('click');
    await until(() => dialogs().length === 0, 'the dialog closed');
    hear({ t: 'dens', d: list(++version, ...dens) });
    await until(() => rows().length === 7, 'the rows again');
});

test('a den this device was signed out of or removed from shows its switch off and disabled, and says nothing, whatever the list gives it', async () => {
    const out = (more) => [status('r', { state: 'revoked', ...more }), status('m', { state: 'removed', ...more })];
    for (const [more, what] of [[{}, "with the install's answer on"], [{ start_over: true }, 'flagged to start over'], [{ link: 'on' }, 'still said linked']]) {
        hear({ t: 'dens', d: list(++version, ...dens, ...out(more)) });
        await until(() => rows().length === 9 && row('r') && row('m'), `the rows ${what}`);
        await settle(20);
        for (const id of ['r', 'm']) {
            assert.equal(on(toggleOf(id)), false, `${id} off, ${what}`);
            assert.ok(off(toggleOf(id)), `${id} disabled, ${what}`);
            assert.equal(stateOf(id), null, `${id} with no state line, ${what}`);
        }
    }
    hear({ t: 'dens', d: list(++version, ...dens) });
    await until(() => rows().length === 7, 'the rows again');
});

test("a reset that failed after Start over everywhere says the service's line in place of what it reached", async () => {
    root.find(has('data-start-over-everywhere')).dispatch('click');
    await until(() => dialogs().length === 1, 'its dialog');
    type(dialogs()[0].find(has('data-start-over-password')), 'pa');
    await settle(20);
    answers['POST /api/seal/start-over'] = {
        seal: 'K2', dens: [{ den_id: 'a', done: true }], reset: { reached: [], cleared: [], missed: [] }, reset_error: "Your link couldn't be reset. Press Reset link again.",
    };
    submit(dialogs()[0].find((n) => n.localName === 'form'));
    await until(() => root.find(has('data-new-seal')), 'the new key');
    const shown = root.find(has('data-started-over'));
    assert.equal(shown.find(has('data-reset-error')).textContent.trim(), "Your link couldn't be reset. Press Reset link again.");
    assert.equal(!!shown.find(has('data-reset-link-result')), false, "in place of the reset's lists");
    assert.doesNotMatch(shown.textContent, /None of your dens was linked/);
    button(root, 'Copy').dispatch('click');
    await until(() => button(root, 'Done').attributes.disabled === undefined, 'Done let through');
    button(root, 'Done').dispatch('click');
    await until(() => rows().length === 7, 'the rows again');
});

test("Start over everywhere's result says, under the dens' lines, to press Reset link once the other devices are signed in again, where the reset touched a den", async () => {
    const LINE = 'Once your other devices are signed in again, press Reset link.';
    // startOver runs Start over everywhere to the service's answer, and
    // gives the result's parts, then closes it.
    const startOver = async (answer) => {
        root.find(has('data-start-over-everywhere')).dispatch('click');
        await until(() => dialogs().length === 1, 'its dialog');
        type(dialogs()[0].find(has('data-start-over-password')), 'pa');
        await settle(20);
        answers['POST /api/seal/start-over'] = { seal: 'K3', dens: [{ den_id: 'a', done: true }], ...answer };
        submit(dialogs()[0].find((n) => n.localName === 'form'));
        await until(() => root.find(has('data-new-seal')), 'the new key');
        const body = root.find(has('data-started-over')).find((n) => /\bcard-body\b/.test(n.attributes.class || '')).childNodes;
        const parts = {
            said: body.findIndex((n) => n.localName === 'p' && n.textContent.trim() === LINE),
            lines: body.findIndex((n) => n.localName === 'ul'),
            reset: body.findIndex((n) => 'data-reset-link-result' in (n.attributes || {})),
        };
        button(root, 'Copy').dispatch('click');
        await until(() => button(root, 'Done').attributes.disabled === undefined, 'Done let through');
        button(root, 'Done').dispatch('click');
        await until(() => rows().length === 7, 'the rows again');
        return parts;
    };
    const none = await startOver({ reset: { reached: [], cleared: [], needs_key: [], missed: [] } });
    assert.equal(none.said, -1, 'not where the reset named no den');
    const missing = await startOver({});
    assert.equal(missing.said, -1, 'nor where the answer holds no reset');
    const reached = await startOver({ reset: { reached: ['a'], cleared: [], missed: [] } });
    assert.ok(reached.said >= 0, 'the line, where the reset reached a den');
    assert.ok(reached.lines < reached.said && reached.said < reached.reset, "under the dens' lines, above what the reset reached");
});

test('Reset link names a den it left alone, wanting its DM recovery key, one and several', async () => {
    const reset = async (answer) => {
        answers['POST /api/linking/reset'] = answer;
        root.find(has('data-reset-link')).dispatch('click');
        await until(() => root.find(has('data-reset-link-ask')), 'the question');
        button(root.find(has('data-reset-link-ask')), 'Reset link').dispatch('click');
        await until(() => root.find(has('data-reset-link-result')), 'the result');
        return root.find(has('data-reset-link-result'));
    };
    let result = await reset({ reached: [], cleared: [], missed: [], needs_key: ['c'] });
    assert.deepEqual(findAll(result, has('data-reset-needs-key')).map((n) => `${n.attributes['data-reset-needs-key']}:${n.textContent}`), ['c:Den c']);
    assert.match(result.textContent, /Not reset until this device has its DM recovery key: Den c\./);
    assert.match(result.textContent, /On a device that's in none of these dens, press Reset link there too\./, 'counting as a den named');
    assert.doesNotMatch(result.textContent, /None of your dens was linked/);

    result = await reset({ reached: ['a'], cleared: [], missed: [], needs_key: ['c', 'g'] });
    assert.deepEqual(findAll(result, has('data-reset-needs-key')).map((n) => n.attributes['data-reset-needs-key']), ['c', 'g']);
    assert.match(result.textContent, /Not reset until this device has their DM recovery keys: Den c, Den g\./);
    assert.match(result.textContent, /Reached Den a\./);
});

test("a den's name is text in its row, whatever it holds", async () => {
    const name = `<img src=x onerror=alert(1)>${'W'.repeat(300)}`;
    hear({ t: 'dens', d: list(++version, status('h', { name, link: 'on' })) });
    await until(() => rows().length === 1, 'the one row');
    assert.ok(row('h').textContent.includes(name), 'as typed');
    assert.equal(findAll(root, (n) => n.localName === 'img' || n.localName === 'script').length, 0, 'and no element of it');
    const label = row('h').find((n) => n.localName === 'label');
    assert.match(label.find((n) => n.localName === 'span').attributes.class, /break-words/, 'wrapping, not overflowing');
});

test('Same for all stands beside the first box with one den connected too', async () => {
    root.find(has('data-start-over-everywhere')).dispatch('click');
    await until(() => dialogs().length === 1, 'its dialog');
    assert.equal(findAll(dialogs()[0], has('data-start-over-password')).length, 1);
    assert.equal(findAll(dialogs()[0], has('data-same-for-all')).length, 1);
    button(dialogs()[0], 'Cancel').dispatch('click');
    await until(() => dialogs().length === 0, 'the dialog closed');
});

test('with no den, the section says so and offers nothing to reset', async () => {
    hear({ t: 'dens', d: list(++version) });
    await until(() => /You're not in a den yet\./.test(root.textContent), 'the line');
    assert.equal(!!root.find(has('data-reset-link')), false);
    assert.equal(!!root.find(has('data-start-over-everywhere')), false);
});

// The frame on the phone layout, opened at a DM's address, as a
// notification's click opens it: the DM is a den's channel until its den's
// state says what it is, then the frame puts it in the DMs place, and Back
// shows the DMs list.

import { answers, browser, click, findAll, has, later, layout, list, settle, status, until, view } from './page.js';
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { h, render as mount } from 'preact';

layout.wide = false;
browser.open('/den/a/40');
const { App } = await import('../src/app.jsx');
const { dens } = await import('../src/chat/denstore.js');
const { nav, paneOf } = await import('../src/core/nav.js');

const root = document.createElement('div');
after(() => {
    mount(null, root);
    dens().stop();
});
const pane = (name) => root.find(has('data-pane', name));
const waits = (name) => !!pane(name)?.find(has('data-pane-waiting'));
// On the phone layout the pane on screen is the one that isn't inert.
const onScreen = () => ['list', 'chan', 'side'].filter((p) => pane(p) && pane(p).attributes.inert !== 'true' && pane(p).inert !== true);
const rows = () => findAll(root, has('data-dms-row')).map((n) => n.attributes['data-dms-row']);
// The row of panes, which the member swipes along where it scrolls.
const scrolls = () => pane('list').parentNode.attributes.class;

const stateA = later();
Object.assign(answers, {
    'GET /api/status': { passwordSet: true, locked: false, linking: true },
    'GET /api/dens': list(1, status('a'), status('b')),
    'GET /api/dens/a/state': stateA.answer,
    'GET /api/dens/b/state': view('b'),
    'GET /api/dens/a/channels/40/messages': { messages: [] },
    'GET /api/dens/a/channels/11/messages': { messages: [] },
});

test("a DM's address shows the frame with its panes waiting, a den's channel as far as the history knows", async () => {
    mount(h(App, { instance: 'test', version: 'v0' }), root);
    await until(() => root.find(has('data-frame')) && stateA.give, 'the frame');
    assert.deepEqual(browser.paths(), ['/', '/den/a', '/den/a/40']);
    assert.ok(root.find(has('data-rail')), 'the rail');
    assert.ok(waits('list') && waits('chan'), 'neither list can show yet: the address does not say whose it is');
    assert.deepEqual(onScreen(), ['chan']);
});

test("once its den's state is in, the frame puts the DM in the DMs place, and Back shows the DMs list", async () => {
    const before = [root.find(has('data-rail')), pane('list'), pane('chan')];
    stateA.give(view('a'));
    await until(() => browser.at() === 1 && nav().trail.length === 2, 'the trail corrected');
    assert.deepEqual(browser.paths(), ['/', '/den/a/40', '/den/a/40'], 'one step back and a replace; the entry left ahead stays');
    assert.equal(browser.path(), '/den/a/40');
    assert.equal(paneOf(nav().trail), 'chan');
    await until(() => /Bo of a/.test(pane('chan').textContent), 'the DM');
    assert.deepEqual(onScreen(), ['chan']);
    assert.deepEqual(rows(), ['a:40', 'b:40'], "the DMs list behind it, not the den's channels");
    assert.doesNotMatch(pane('list').textContent, /general-a/);
    [root.find(has('data-rail')), pane('list'), pane('chan')].forEach((n, i) => assert.ok(n === before[i], `element ${i} is the one drawn before`));

    assert.match(scrolls(), /\boverflow-x-auto\b/, 'a swipe goes between the DM and the list');

    browser.back();
    await until(() => browser.path() === '/', 'Back');
    await settle(150);
    assert.deepEqual(onScreen(), ['list'], 'the DMs list');
    assert.deepEqual(rows(), ['a:40', 'b:40']);
    assert.equal(browser.at(), 0, 'the root: Back again leaves the page');
    assert.ok(pane('chan').find(has('data-no-dm')), 'nothing is open behind the list');
    assert.equal(!!pane('side'), false);
    assert.match(scrolls(), /\boverflow-x-hidden\b/, 'so no swipe leaves the list for it');
});

test("from the DMs list a DM opens above the root, and a den's channel keeps its den's list beneath it", async () => {
    click(root.find(has('data-dms-row', 'a:40')));
    await until(() => browser.path() === '/den/a/40', 'the DM');
    assert.deepEqual(browser.paths(), ['/', '/den/a/40'], 'the push drops the entry that was left ahead');
    await settle(150);
    assert.deepEqual(onScreen(), ['chan']);

    click(root.find(has('data-rail-den', 'a')));
    await until(() => browser.path() === '/den/a', "the den's list");
    await settle(150);
    assert.deepEqual(browser.paths(), ['/', '/den/a']);
    assert.deepEqual(onScreen(), ['list']);
    assert.ok(pane('list').find(has('data-den-menu')), "the den's own list");
    assert.match(pane('list').textContent, /general-a/, 'its channels, whatever was open in it last');
    assert.equal(rows().length, 0, 'and no DMs');
    nav().den('a', '11', 'chan');
    await until(() => browser.path() === '/den/a/11', 'a channel');
    await settle(150);
    assert.deepEqual(browser.paths(), ['/', '/den/a', '/den/a/11'], 'channel, den, DMs list, out');
    assert.deepEqual(nav().trail.map((s) => s.k), ['home', 'list', 'chan'], "a den's channel is left where it is");
});

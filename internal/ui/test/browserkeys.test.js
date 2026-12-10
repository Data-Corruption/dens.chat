// What a v1.19.0 browser kept, every key that release wrote: the page
// opens where it did, at / with no conversation open where the DMs place
// was the last, since no last conversation was kept; Direct messages goes
// to the list as it did; and once the dens list is in, only what was kept
// of a den the member left goes, every other key as it was.

import { answers, asked, browser, click, has, kept, list, settle, status, until, view } from './page.js';
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { h, render as mount } from 'preact';

// From `git grep -n "DENS_" v1.19.0 -- internal/ui/src`, each with a value
// that release wrote; den a is joined, and the member left den gone.
const V119 = new Map([
    ['DENS_ANIMATIONS', 'hover'], ['DENS_DENSITY', 'compact'], ['DENS_FILE_NAMES', 'off'], ['DENS_NAME_STYLES', 'colors'],
    ['DENS_MEDIA_SIZE', 'large'], ['DENS_PLAYER_SIZE', 'medium'], ['DENS_STEAM_SIZE', 'largest'],
    ['DENS_THEME', 'dracula'], ['DENS_THEMES', '[{"id":"k3j4h5g6","name":"Mine","base":"dark","colors":{"primary":"#ff8800"}}]'],
    ['DENS_MEMBERS_OPEN', '1'], ['DENS_LAST_TEXT:a', '11'], ['DENS_FOLDED:a', '["g1"]'],
    ['DENS_LAST_TEXT:gone', '10'], ['DENS_FOLDED:gone', '[]'],
    ['DENS_SKIN_TONE', '3'], ['DENS_EMOJI_USES', '{"u:👍":{"score":3,"at":1765000000000},"d:gone:7":{"score":1,"at":1765000000000}}'],
    ['DENS_VIDEO_VOLUME', '0.4'], ['DENS_OLD_REDDIT', '1'], ['DENS_YOUTUBE', '1'], ['DENS_STEAM', '0'],
    ['DENS_LAST_PLACE', '/'], ['DENS_VERIFIED_MARKS', 'hover'], ['DENS_SEND_SMALLER', '0'], ['DENS_STAFF_MARKS', 'on'],
    ['DENS_UPDATE_DISMISSED', 'v1.19.0|Dens v1.19.1 is out.'], ['DENS_CALL_TIMER', 'off'],
    ['DENS_PLAYER', '{"x":800,"y":300,"w":420,"h":268}'], ['DENS_RELAY_BUFFER', 'high'],
    ['DENS_MIC', 'mic-1'], ['DENS_SPEAKER', 'speaker-1'], ['DENS_MUTED', '1'], ['DENS_DEAFENED', '1'], ['DENS_RNNOISE', '0'],
    ['DENS_VOLUMES', '{"a:2":0.5}'], ['DENS_UNMUTED_VOLUMES', '{"a:2":1.5}'], ['DENS_SHARE_VOLUMES', '{"a:2":0.25}'], ['DENS_CALL_VOLUME', '1.5'],
    ['DENS_VOICE', '{"mode":"ptt","auto":false,"threshold":-40,"button":"ptt","releaseDelay":200}'],
    ['DENS_SHARE', '{"height":1440,"fps":60,"hint":"motion","sound":false}'],
]);
const LEFT = ['DENS_LAST_TEXT:gone', 'DENS_FOLDED:gone'];
kept.clear();
V119.forEach((value, key) => kept.set(key, value));
browser.open('/');
const { App } = await import('../src/app.jsx');
const { dens } = await import('../src/chat/denstore.js');
const { nav } = await import('../src/core/nav.js');

const root = document.createElement('div');
after(() => {
    mount(null, root);
    dens().stop();
});
const pane = (name) => root.find(has('data-pane', name));

Object.assign(answers, {
    'GET /api/status': { passwordSet: true, locked: false },
    'GET /api/dens': list(1, status('a')),
    'GET /api/dens/a/state': view('a'),
    'GET /api/dens/a/channels/40/messages': { messages: [] },
    'GET /api/dens/a/channels/11/messages': { messages: [] },
});

test('a v1.19.0 browser whose last place was the DMs place opens at / with no conversation open', async () => {
    mount(h(App, { instance: 'test', version: 'v0' }), root);
    await until(() => root.find(has('data-frame')) && root.find(has('data-dms-row', 'a:40')), 'the DMs list');
    await settle(150);
    assert.equal(browser.path(), '/');
    assert.deepEqual(browser.paths(), ['/']);
    assert.ok(root.find(has('data-no-dm')), 'Pick a conversation from the list.');
    assert.equal(nav().went, null);
});

test("only what was kept of a den the member left goes; every other key, the dens list's den's among them, is as that release wrote it", async () => {
    await until(() => !kept.has('DENS_LAST_TEXT:gone'), 'the sweep');
    assert.ok(asked.includes('GET /api/dens'));
    for (const [key, value] of V119) {
        if (LEFT.includes(key)) assert.equal(kept.has(key), false, `${key} goes`);
        else assert.equal(kept.get(key), value, `${key} stays as it was`);
    }
    assert.equal(kept.has('DENS_LAST_CONVERSATION'), false, 'and no last conversation is kept by loading');
});

test('Direct messages goes to the list, with no last conversation kept', async () => {
    click(root.find(has('data-rail-den', 'a')));
    await until(() => browser.path() === '/den/a' && /random-a/.test(pane('chan').textContent), "the den's last text channel, as kept");
    click(root.find(has('data-rail-dms')));
    await until(() => browser.path() === '/' && root.find(has('data-no-dm')), 'the DMs place');
    assert.equal(kept.has('DENS_LAST_CONVERSATION'), false);
});

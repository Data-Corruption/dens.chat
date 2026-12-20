// What's new in a browser v1.19.0 used: the card opens once, and never
// where the answer failed or storage throws; the card and the history
// draw the notes, bold and code as elements and the rest as text; and a
// banner plays as Animations says.

import { answers, asked, click, findAll, has, kept, press, settle, until } from './page.js';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { h, render as mount } from 'preact';
import cases from '../../whatsnew/testdata/inline.json';

// Every key v1.19.0 wrote, as browserkeys.test.js has them.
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
kept.clear();
V119.forEach((value, key) => kept.set(key, value));
const { SEEN, loadWhatsNew, sawNews, spans, takeNews } = await import('../src/core/whatsnew.js');
const { WhatsNew } = await import('../src/whatsnew.jsx');
const { listenForFocus } = await import('../src/core/focus.js');
const { nav } = await import('../src/core/nav.js');
// Escape closes the layer on top, as the app has the window hear it.
listenForFocus(window, () => nav().escape());
const { day } = await import('../src/ui/components.jsx');

const BANNER = '/assets/whatsnew/v1.20.0.0123456789abcdef.gif';
const NEWS = {
    current: 'v1.20.0',
    releases: [
        {
            version: 'v1.20.0', date: '2026-12-11', name: 'The Kitchen Sink Update',
            highlights: ['A draft for **every** channel.', 'Run `dens update` once.'],
            banner: BANNER,
            sections: [
                { title: 'Added', items: ['Share to Dens.', 'An item with <script>alert(1)</script> in it.'] },
                { title: 'Fixed', items: ['**Bold** and `code`, <b>never bold</b>.'] },
            ],
        },
        { version: 'v1.19.0', date: '2026-12-08', sections: [{ title: 'Added', items: ['Link a friend.'] }] },
        { version: 'v1.0.0', date: '2026-10-13', sections: [{ title: 'Added', items: ['Initial release.'] }] },
    ],
};
const ROUTE = 'GET /api/whatsnew';
// The banner as the page fetches it to draw its first frame, and what the
// browser's canvas gives of it.
const STILL = 'data:image/png;base64,Zmlyc3Q=';
const drawn = [];
answers[`GET ${BANNER}`] = {};
const fetched = globalThis.fetch;
globalThis.fetch = async (path, opts) => {
    if (path !== BANNER) return fetched(path, opts);
    return { ok: true, status: 200, blob: async () => ({ banner: path }) };
};
globalThis.createImageBitmap = async (blob) => ({ width: 720, height: 240, blob, close() {} });
const make = document.createElement.bind(document);
document.createElement = (tag) => (tag !== 'canvas' ? make(tag) : {
    getContext: () => ({ drawImage: (bitmap) => drawn.push(bitmap.blob.banner) }),
    toDataURL: (type) => (type === 'image/png' ? STILL : ''),
});
const routeAsked = () => asked.filter((k) => k === ROUTE).length;

test('with the answer failed, no card opens and nothing is kept', async () => {
    assert.equal(await takeNews(), false);
    assert.equal(kept.has(SEEN), false);
    assert.equal(routeAsked(), 1);
});

test('with storage that throws, no card opens', async () => {
    answers[ROUTE] = NEWS;
    const throwing = {
        getItem() {
            throw new Error('denied');
        },
        setItem() {
            throw new Error('denied');
        },
    };
    assert.equal(await takeNews(throwing), false);
    // Storage that reads but can't keep would show the card on every load.
    const unkept = { getItem: () => null, setItem: throwing.setItem };
    assert.equal(await takeNews(unkept), false);
    assert.equal(kept.has(SEEN), false);
    const kind = { getItem: () => 'v1.19.0', setItem: throwing.setItem };
    assert.equal(await takeNews(kind), false, 'whatever it last saw');
});

test('a v1.19.0 browser is shown the card once, and keeps the release as its card shows', async () => {
    assert.equal(await takeNews(), true);
    assert.equal(kept.get(SEEN), 'v0.0.0', 'no release kept until the card shows');
    assert.equal(await takeNews(), true, 'a card that waited, as behind a share, still opens');
    await sawNews();
    assert.equal(kept.get(SEEN), 'v1.20.0');
    assert.equal(await takeNews(), false);
    assert.equal(kept.get(SEEN), 'v1.20.0');
    for (const [key, value] of V119) assert.equal(kept.get(key), value, `${key} stays as it was`);
});

test('a release the browser already passed, as after going back a version, opens no card and is not kept', async () => {
    for (const seen of ['v1.20.1', 'v1.21.0', 'v2.0.0', 'v1.100.0']) {
        kept.set(SEEN, seen);
        assert.equal(await takeNews(), false, seen);
        assert.equal(kept.get(SEEN), seen);
    }
    for (const seen of ['v1.19.0', 'v1.9.9', 'v0.99.0', 'v0.0.0', 'nonsense', 'v1.20', '1.21.0']) {
        kept.set(SEEN, seen);
        assert.equal(await takeNews(), true, seen);
    }
    kept.set(SEEN, 'v1.20.0');
});

test("an item's text reads as the service reads it: plain text, bold and code", () => {
    for (const c of cases.drawn) assert.deepEqual(spans(c.text), c.spans, c.text);
});

const dialog = (root) => root.find((n) => n.attributes?.role === 'dialog');
const release = (root, version) => root.find(has('data-release', version));
const elements = (node, name) => findAll(node, (n) => n.localName === name);

function open(props) {
    const root = document.createElement('div');
    const closed = { count: 0 };
    mount(h(WhatsNew, { ...props, onClose: () => closed.count++ }), root);
    return { root, closed };
}

test("the card is the build's release: its banner over its name, its highlights and its sections, drawn as text", async () => {
    kept.set('DENS_ANIMATIONS', 'always');
    const { root } = open({});
    await until(() => release(root, 'v1.20.0'), 'the release');
    assert.equal(dialog(root).attributes['data-whatsnew'], 'card');
    assert.equal(findAll(root, has('data-release')).length, 1, 'the one release');
    const r = release(root, 'v1.20.0');
    const [banner, name] = [r.find(has('data-release-banner')), r.find(has('data-release-name'))];
    assert.equal(banner.localName, 'img');
    assert.equal(banner.attributes.src, BANNER, 'played, under Always');
    assert.equal(name.textContent, 'The Kitchen Sink Update');
    assert.ok(r.textContent.indexOf('The Kitchen Sink Update') < r.textContent.indexOf('A draft'), 'the name over the highlights');
    assert.ok(r.textContent.includes(`v1.20.0 · ${day(new Date(2026, 11, 11).getTime())}`), 'its version and date, that day here');
    const highlights = elements(r.find(has('data-release-highlights')), 'li');
    assert.deepEqual(highlights.map((li) => li.textContent), ['A draft for every channel.', 'Run dens update once.']);
    assert.deepEqual(elements(highlights[0], 'strong').map((n) => n.textContent), ['every']);
    assert.deepEqual(elements(highlights[1], 'code').map((n) => n.textContent), ['dens update']);
    const added = r.find(has('data-release-section', 'Added'));
    const fixed = r.find(has('data-release-section', 'Fixed'));
    assert.deepEqual(elements(added, 'li').map((li) => li.textContent), ['Share to Dens.', 'An item with <script>alert(1)</script> in it.']);
    assert.deepEqual(elements(fixed, 'strong').map((n) => n.textContent), ['Bold']);
    assert.deepEqual(elements(fixed, 'code').map((n) => n.textContent), ['code']);
    assert.equal(elements(fixed, 'li')[0].textContent, 'Bold and code, <b>never bold</b>.');
    for (const tag of ['script', 'b']) assert.equal(elements(root, tag).length, 0, `no <${tag}>`);

    click(root.find((n) => n.localName === 'button' && n.attributes['data-whatsnew-all'] !== undefined));
    await until(() => dialog(root).attributes['data-whatsnew'] === 'all', 'every release');
    assert.deepEqual(findAll(root, has('data-release')).map((n) => n.attributes['data-release']), ['v1.20.0', 'v1.19.0', 'v1.0.0']);
    assert.equal(root.find((n) => n.attributes?.['data-whatsnew-all'] !== undefined), null, 'with no way to every release from there');
    mount(null, root);
});

test('the history is every release, newest first, each under its version and date; one with no name or banner shows its version and no banner', async () => {
    const { root, closed } = open({ all: true });
    await until(() => release(root, 'v1.0.0'), 'the releases');
    assert.equal(dialog(root).attributes['data-whatsnew'], 'all');
    assert.deepEqual(findAll(root, has('data-release')).map((n) => n.attributes['data-release']), ['v1.20.0', 'v1.19.0', 'v1.0.0']);
    const old = release(root, 'v1.19.0');
    assert.equal(old.find(has('data-release-name')), null, 'it has no name');
    assert.equal(old.find((n) => n.localName === 'h3').textContent, 'v1.19.0', 'its version is its title');
    assert.ok(old.textContent.includes(day(new Date(2026, 11, 8).getTime())));
    assert.equal(old.find(has('data-release-banner')), null);
    assert.equal(old.find(has('data-release-highlights')), null);
    assert.deepEqual(elements(old.find(has('data-release-section', 'Added')), 'li').map((li) => li.textContent), ['Link a friend.']);

    click(root.find((n) => n.localName === 'button' && n.attributes['data-whatsnew-close'] !== undefined));
    assert.equal(closed.count, 1, 'its ✕ closes it');
    press('Escape');
    assert.equal(closed.count, 2, 'and Escape');
    mount(null, root);
});

test('under On hover, a banner plays while the pointer is over its release, and holds still otherwise', async () => {
    kept.set('DENS_ANIMATIONS', 'hover');
    const { root } = open({});
    await until(() => release(root, 'v1.20.0'), 'the release');
    const r = release(root, 'v1.20.0');
    const banner = () => r.find(has('data-release-banner'));
    await until(() => banner().attributes.src === STILL, 'its first frame, drawn by the page');
    assert.deepEqual(drawn, [BANNER], 'from the GIF itself');
    r.dispatch('pointerenter', { pointerType: 'mouse' });
    await until(() => banner().attributes.src === BANNER, 'the banner playing');
    r.dispatch('pointerleave', {});
    await until(() => banner().attributes.src === STILL, 'the banner still again');
    // A finger's touch isn't a hover.
    r.dispatch('pointerenter', { pointerType: 'touch' });
    await settle(20);
    assert.equal(banner().attributes.src, STILL);
    mount(null, root);
});

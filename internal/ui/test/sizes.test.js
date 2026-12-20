// Appearance's sizes, checked without a browser: the browser's choices,
// photos and videos at Medium and players at Small until the member makes
// one; the box a photo fits at each, and a player's; a photo larger than
// the den's preview shown itself; and the phone layout keeping Small.

import './dom.js';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { h, render as mount } from 'preact';
import { Attachments, fitBox } from '../src/chat/files.jsx';
import {
    ABOVE, BESIDE, BESIDE_FROM, MEDIA, PLAYERS, STEAM, STOPS, WIDE, WIDE_FROM, mediaBox, playerBox, readLayout, readWidth, setSteamLayout, setWidth, steamBeside, steamForm,
    steamLayout, stopLabel, stopName, width,
} from '../src/appearance/sizes.js';
import { setYouTubePlayers } from '../src/chat/links.js';
import { Videos, pictureURL } from '../src/chat/youtube.jsx';

// A wide window, or with wide false the phone layout.
const windowOf = (wide) => ({ matchMedia: () => ({ matches: wide, addEventListener() {}, removeEventListener() {} }), addEventListener() {}, removeEventListener() {} });
globalThis.window = windowOf(true);

function all(node, match, found = []) {
    if (node.nodeType === 1 && match(node)) found.push(node);
    for (const child of node.childNodes || []) all(child, match, found);
    return found;
}

// First, before a test here makes a choice, which the page remembers.
test("a v1.22 browser's sizes show as they did, and a new choice leaves what v1.22 kept", () => {
    const kept = new Map([['DENS_MEDIA_SIZE', 'large'], ['DENS_PLAYER_SIZE', 'medium'], ['DENS_STEAM_SIZE', 'medium']]);
    const before = globalThis.localStorage;
    globalThis.localStorage = { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, String(v)) };
    try {
        assert.deepEqual([width(MEDIA), width(PLAYERS), width(STEAM)], [960, 640, 640]);
        assert.equal(steamLayout(), BESIDE, 'a kept Medium was the one size beside');
        assert.equal(steamBeside(width(STEAM), steamLayout()), true);
        // A new size is a width in a key of its own. A card's first keeps
        // the layout it has with it, so the name a v1.22 page may yet write
        // moves neither.
        setWidth(STEAM, 800);
        assert.equal(kept.get('DENS_STEAM_WIDTH'), '800');
        assert.equal(kept.get('DENS_STEAM_LAYOUT'), 'beside');
        assert.equal(kept.get('DENS_STEAM_SIZE'), 'medium', "v1.22's key is never written");
        assert.equal(steamLayout(), BESIDE);
        kept.set('DENS_STEAM_SIZE', 'small');
        assert.deepEqual([width(STEAM), steamLayout()], [800, BESIDE], 'a name kept since changes nothing chosen here');
        kept.set('DENS_STEAM_SIZE', 'medium');
        setSteamLayout(ABOVE);
        assert.equal(kept.get('DENS_STEAM_LAYOUT'), 'above');
        assert.equal(steamLayout(), ABOVE);
        setSteamLayout('sideways');
        assert.equal(steamLayout(), ABOVE, 'only a layout is kept');
        assert.equal(kept.size, 5);
        // Chosen above, it stays above whatever name a v1.22 page keeps.
        setWidth(STEAM, 960);
        kept.set('DENS_STEAM_SIZE', 'medium');
        assert.deepEqual([width(STEAM), steamLayout()], [960, ABOVE]);
    } finally {
        globalThis.localStorage = before;
        // What the page remembers where storage is unavailable, as here.
        setWidth(STEAM, 400);
    }
});

test('photos and videos show at Medium and players and Steam cards at Small until the member chooses, each kept apart', () => {
    assert.deepEqual(STOPS, [320, 400, 480, 560, 640, 800, 960, 1120, 1280]);
    assert.deepEqual(STOPS.map(stopName), ['', 'Small', '', '', 'Medium', '', 'Large', '', 'Largest'], "today's four keep their names");
    assert.equal(width(MEDIA), 640);
    assert.equal(width(PLAYERS), 400);
    assert.equal(width(STEAM), 400);
    setWidth(MEDIA, 1280);
    assert.equal(width(MEDIA), 1280);
    assert.equal(width(PLAYERS), 400, "the players' choice is its own");
    assert.equal(width(STEAM), 400, "Steam cards' choice is its own");
    setWidth(PLAYERS, 480);
    assert.equal(width(PLAYERS), 480, 'a stop between two of the named');
    assert.equal(width(STEAM), 400);
    setWidth(STEAM, 560);
    assert.equal(width(STEAM), 560);
    assert.equal(width(PLAYERS), 480);
    for (const not of [500, 0, 1281, '640', 'medium', null, undefined, NaN]) setWidth(MEDIA, not);
    assert.equal(width(MEDIA), 1280, 'only a stop is kept');
    setWidth(MEDIA, 640);
    setWidth(PLAYERS, 400);
    setWidth(STEAM, 400);
});

test("a size reads as the width kept, where it's a stop, else as the name v1.22 kept, else as it starts", () => {
    // What v1.22 wrote: one of four names, under a key the page no longer writes.
    for (const [name, px] of [['small', 400], ['medium', 640], ['large', 960], ['largest', 1280]]) {
        for (const setting of [MEDIA, PLAYERS, STEAM]) assert.equal(readWidth(setting, null, name), px, `${setting.named}=${name}`);
    }
    assert.equal(readWidth(MEDIA, null, null), 640);
    assert.equal(readWidth(PLAYERS, null, null), 400);
    assert.equal(readWidth(STEAM, null, null), 400);
    assert.equal(readWidth(PLAYERS, '480', 'largest'), 480, 'a width kept is the choice, whatever name is under it');
    // Anything but a stop is nothing: the name, or the start.
    for (const not of ['', '500', '0480', '480px', ' 480', '4.8e2', '-480', '99999', 'large', '{}', 'null', '__proto__', 'constructor']) {
        assert.equal(readWidth(PLAYERS, not, 'large'), 960, JSON.stringify(not));
        assert.equal(readWidth(PLAYERS, not, null), 400, JSON.stringify(not));
    }
    for (const not of ['', 'Medium', 'enormous', '640', '__proto__', 'constructor', 'toString']) assert.equal(readWidth(MEDIA, null, not), 640, JSON.stringify(not));
    assert.deepEqual([MEDIA.named, PLAYERS.named, STEAM.named], ['DENS_MEDIA_SIZE', 'DENS_PLAYER_SIZE', 'DENS_STEAM_SIZE'], "v1.22's keys");
});

test("a Steam card's layout is a choice of its own: above until chosen, but beside for a kept Medium, and beside only from the width its facts fit", () => {
    assert.equal(readLayout(null, null), ABOVE);
    for (const named of ['small', 'large', 'largest', '', 'enormous']) assert.equal(readLayout(null, named), ABOVE, named);
    assert.equal(readLayout(null, 'medium'), BESIDE, 'no card changes with the update');
    assert.equal(readLayout('above', 'medium'), ABOVE, 'a choice made since is the choice');
    assert.equal(readLayout('beside', 'small'), BESIDE);
    for (const not of ['', 'Beside', 'row', '1', '__proto__']) assert.equal(readLayout(not, 'large'), ABOVE, JSON.stringify(not));
    assert.ok(BESIDE_FROM <= 640, 'a kept Medium stays beside');
    assert.deepEqual(STOPS.map((w) => steamBeside(w, BESIDE)), STOPS.map((w) => w >= BESIDE_FROM), 'a narrower card stacks');
    assert.deepEqual(STOPS.map((w) => steamBeside(w, ABOVE)), STOPS.map(() => false));
});

test("a size's slider says each stop's width, after its name where it has one", () => {
    assert.deepEqual(STOPS.map(stopLabel), ['320 px', 'Small, 400 px', '480 px', '560 px', 'Medium, 640 px', '800 px', 'Large, 960 px', '1120 px', 'Largest, 1280 px']);
});

// v1.22 drew Small stacked, Medium beside, and Large and Largest stacked
// with their facts in one bar: each must come out as it was.
test("a Steam card's form is by its width and its layout: v1.22's four as they were, beside from 640, and under its picture one bar from 800", () => {
    assert.equal(steamForm(400, readLayout(null, 'small')), ABOVE, "v1.22's Small");
    assert.equal(steamForm(640, readLayout(null, 'medium')), BESIDE, "v1.22's Medium");
    assert.equal(steamForm(960, readLayout(null, 'large')), WIDE, "v1.22's Large");
    assert.equal(steamForm(1280, readLayout(null, 'largest')), WIDE, "v1.22's Largest");

    assert.deepEqual(STOPS.map((w) => steamForm(w, ABOVE)), [ABOVE, ABOVE, ABOVE, ABOVE, ABOVE, WIDE, WIDE, WIDE, WIDE]);
    assert.deepEqual(STOPS.map((w) => steamForm(w, BESIDE)), [ABOVE, ABOVE, ABOVE, ABOVE, BESIDE, BESIDE, BESIDE, BESIDE, BESIDE], 'a card too narrow for beside stacks, its facts in rows');
    assert.equal(WIDE_FROM, 800);
    assert.ok(WIDE_FROM > BESIDE_FROM && WIDE_FROM <= 960, "between Medium, whose rows v1.22 kept, and Large, whose bar it drew");
    // The rows beside a picture stand 202 pixels high: the picture, 16:9
    // and 56.25% of the card inside its border, is as high from 640.
    const picture = (w) => ((w - 2) * 0.5625 * 9) / 16;
    assert.ok(picture(BESIDE_FROM) > 201 && picture(560) < 180);
});

test('a photo fits a box four wide to three high, several a smaller one each, and never grows past its own pixels', () => {
    assert.deepEqual([400, 640, 960, 1280].map((w) => mediaBox(w, false)), [{ w: 400, h: 300 }, { w: 640, h: 480 }, { w: 960, h: 720 }, { w: 1280, h: 960 }]);
    assert.deepEqual([400, 640, 960, 1280].map((w) => mediaBox(w, true)), [{ w: 240, h: 180 }, { w: 384, h: 288 }, { w: 576, h: 432 }, { w: 768, h: 576 }]);
    assert.deepEqual([320, 480, 560, 800, 1120].map((w) => mediaBox(w, false).w), [320, 480, 560, 800, 1120], 'and at each stop between');
    assert.deepEqual(mediaBox('anything else', false), { w: 400, h: 300 });
    const large = mediaBox(960, false);
    assert.deepEqual(fitBox(4000, 3000, large.w, large.h), { width: 960, height: 720 });
    assert.deepEqual(fitBox(3000, 4000, large.w, large.h), { width: 540, height: 720 }, 'a portrait one by its height');
    assert.deepEqual(fitBox(800, 600, large.w, large.h), { width: 800, height: 600 }, 'a small one as it is');
});

test("a player's box is 16:9 at each width, a Short's 9:16 and no taller than a window, and a larger player asks for a larger picture", () => {
    assert.deepEqual(STOPS.map((w) => playerBox(w, false)), STOPS.map((w) => ({ width: w, ratio: 'aspect-video' })));
    assert.deepEqual(STOPS.map((w) => playerBox(w, true).width), [180, 225, 270, 315, 360, 405, 405, 405, 405], "as v1.22's four were: 225, 360, 405 and 405");
    assert.equal(playerBox(400, true).ratio, 'aspect-[9/16]');
    assert.deepEqual(playerBox(undefined, false), { width: 400, ratio: 'aspect-video' });
    const video = { id: 'dQw4w9WgXcQ', start: 0 };
    assert.equal(pictureURL(video), '/api/youtube/dQw4w9WgXcQ/thumb');
    assert.equal(pictureURL(video, 320), '/api/youtube/dQw4w9WgXcQ/thumb');
    assert.equal(pictureURL(video, 400), '/api/youtube/dQw4w9WgXcQ/thumb');
    assert.equal(pictureURL(video, 480), '/api/youtube/dQw4w9WgXcQ/large');
    assert.equal(pictureURL(video, 640), '/api/youtube/dQw4w9WgXcQ/large');
    assert.equal(pictureURL({ ...video, short: true }, 1280), '/api/youtube/dQw4w9WgXcQ/portrait');
});

test('a YouTube player takes its width as it is first drawn, before anything of it loads, a Short as tall as another is wide, and neither past the pane', async () => {
    const before = globalThis.IntersectionObserver;
    // Nothing comes on screen here, so nothing is asked of YouTube.
    globalThis.IntersectionObserver = class {
        observe() {}
        disconnect() {}
    };
    const page = document.createElement('div');
    const boxes = () => all(page, (n) => 'data-video' in n.attributes)
        .map((n) => [n.style.width, ...n.attributes.class.split(' ').filter((c) => c.startsWith('aspect-') || c === 'max-w-full')]);
    setYouTubePlayers(true);
    setWidth(PLAYERS, 480);
    try {
        mount(h(Videos, { text: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ https://www.youtube.com/shorts/abcdefghijk' }), page);
        assert.deepEqual(boxes(), [['480px', 'aspect-video', 'max-w-full'], ['270px', 'aspect-[9/16]', 'max-w-full']]);
        setWidth(PLAYERS, 1120);
        for (let i = 0; i < 60; i++) await new Promise((r) => setTimeout(r, 0));
        assert.deepEqual(boxes().map((b) => b[0]), ['1120px', '405px'], 'the choice takes at once');
    } finally {
        mount(null, page);
        setYouTubePlayers(false);
        setWidth(PLAYERS, 400);
        globalThis.IntersectionObserver = before;
    }
});

test('a message shows its photo at the size chosen, the photo itself over its preview once larger than that, and the phone layout keeps Small', async () => {
    const photo = { id: '5', name: 'photo.jpg', type: 'image/jpeg', size: 900000, width: 4000, height: 3000, thumb: true };
    const page = document.createElement('div');
    const tile = () => all(page, (n) => n.localName === 'button')[0];
    const sharp = () => all(page, (n) => 'data-sharp' in n.attributes).map((n) => n.attributes.src);
    const settle = async () => { for (let i = 0; i < 60; i++) await new Promise((r) => setTimeout(r, 0)); };
    const show = async (files) => {
        mount(null, page);
        mount(h(Attachments, { denID: 'd', files, onOpen() {} }), page);
        await settle();
    };

    await show([photo]);
    assert.equal(tile().style.width, '640px', 'Medium until the member chooses');
    assert.deepEqual(sharp(), [], "the den's preview covers Medium");
    setWidth(MEDIA, 960);
    await settle();
    assert.equal(tile().style.width, '960px', 'the choice takes at once');
    assert.deepEqual(sharp(), ['/api/dens/d/files/5']);
    // A picture that moves, or one a browser may not draw, keeps its preview.
    await show([{ ...photo, type: 'image/gif', animated: true }]);
    assert.deepEqual(sharp(), []);
    await show([{ ...photo, type: 'image/heic' }]);
    assert.deepEqual(sharp(), []);
    // A small photo is no larger for a larger box.
    await show([{ ...photo, width: 500, height: 400 }]);
    assert.equal(tile().style.width, '500px');
    assert.deepEqual(sharp(), []);
    // Several get a smaller box each.
    await show([photo, { ...photo, id: '6' }]);
    assert.equal(tile().style.width, '576px');
    assert.deepEqual(sharp(), []);

    globalThis.window = windowOf(false);
    await show([photo]);
    assert.equal(tile().style.width, '400px', 'the phone layout keeps Small');
    assert.deepEqual(sharp(), []);
    globalThis.window = windowOf(true);
    setWidth(MEDIA, 640);
    mount(null, page);
});

// One at a time, a switch in Chat, checked without a browser: on, an
// uploaded video or sound that starts pauses the others and closes a
// YouTube player or a Steam trailer, and either of those pauses it; off,
// as a browser that never set it has it, uploads play beside them and
// each other. Flipping it pauses nothing by itself.

import { answers, kept, settle } from './page.js';
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { h, render as mount } from 'preact';

// Steam's cards on too, beside the YouTube players page.js's browser has.
kept.set('DENS_STEAM', '1');
globalThis.IntersectionObserver = class {
    constructor(cb) {
        this.cb = cb;
    }
    observe() {
        queueMicrotask(() => this.cb([{ isIntersecting: true }]));
    }
    disconnect() {}
};
globalThis.ResizeObserver = class {
    observe() {}
    disconnect() {}
};
globalThis.MediaSource = class {
    static isTypeSupported() {
        return true;
    }
};
globalThis.window.devicePixelRatio = 1;
answers['GET /api/youtube/dQw4w9WgXcQ'] = { title: 'Song', channel: 'Ch', playable: true };
answers['GET /api/steam/1771300'] = { name: 'KCD2', trailer: true, shots: 0, platforms: { windows: true } };
// The trailer's manifest never comes, so it plays until something stops it.
for (const enc of ['h264', 'av1']) answers[`GET /api/steam/1771300/trailer/${enc}`] = () => new Promise(() => {});

const { onOneAtATime, oneAtATime, oneAtATimeKept, setOneAtATime } = await import('../src/chat/playback.js');
const { Attachments, placeOf } = await import('../src/chat/files.jsx');
const { Videos } = await import('../src/chat/youtube.jsx');
const { Games } = await import('../src/chat/steam.jsx');
const { Compare } = await import('../src/private/compare.jsx');

const files = [
    { id: 'v1', name: 'clip.mp4', type: 'video/mp4', size: 9000, width: 320, height: 240, thumb: { width: 320, height: 240 } },
    { id: 'v2', name: 'other.mp4', type: 'video/mp4', size: 9000, width: 320, height: 240, thumb: { width: 320, height: 240 } },
    { id: 's1', name: 'song.ogg', type: 'audio/ogg', size: 9000 },
];
const root = document.createElement('div');
mount(h('div', null,
    h(Attachments, { denID: 'D', at: placeOf({ id: '42', channel_id: '9' }), files, onOpen() {} }),
    h(Videos, { text: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' }),
    h(Games, { text: 'https://store.steampowered.com/app/1771300/' }),
), root);
after(() => mount(null, root));

const wait = () => settle(130);
// An upload's element plays and pauses as a browser's does, telling the
// page by its events, and keeps its place paused.
const media = (label) => {
    const el = root.find((n) => (n.localName === 'video' || n.localName === 'audio') && n.attributes['aria-label'] === label);
    if (!('paused' in el)) {
        el.paused = true;
        el.currentTime = 0;
        el.pause = () => {
            if (el.paused) return;
            el.paused = true;
            el.dispatch('Pause');
        };
    }
    return el;
};
const start = async (label) => {
    const el = media(label);
    el.paused = false;
    el.currentTime = 5;
    el.dispatch('Play');
    await wait();
};
const playing = () => ['clip.mp4', 'other.mp4', 'song.ogg'].filter((l) => !media(l).paused);
const youTube = () => !!root.find((n) => n.localName === 'iframe');
const trailer = () => !!root.find((n) => 'data-steam-video' in n.attributes);
const playYouTube = async () => {
    root.find((n) => n.localName === 'button' && n.attributes['aria-label'] === 'Play Song').dispatch('click');
    await wait();
};
const playTrailer = async () => {
    root.find((n) => 'data-steam-play' in n.attributes).dispatch('click');
    await wait();
};

test('the browser keeps One at a time as 1 for on, and anything else is off', () => {
    assert.equal(oneAtATimeKept('1'), true);
    for (const v of [null, '', '0', 'true', 'on']) assert.equal(oneAtATimeKept(v), false, String(v));
});

test("a browser that never set One at a time plays uploads beside YouTube's players, Steam's trailers and each other, as before", async () => {
    await wait();
    assert.equal(kept.has('DENS_ONE_AT_A_TIME'), false);
    assert.equal(oneAtATime(), false);
    await playYouTube();
    await start('clip.mp4');
    assert.ok(youTube(), 'a video starting leaves the YouTube player open');
    await playTrailer();
    assert.ok(!youTube(), 'a trailer still closes a YouTube player');
    assert.deepEqual(playing(), ['clip.mp4'], 'and leaves the video playing');
    await start('song.ogg');
    assert.ok(trailer(), 'a sound starting leaves the trailer playing');
    await playYouTube();
    assert.ok(!trailer(), 'a YouTube player still closes a trailer');
    assert.deepEqual(playing(), ['clip.mp4', 'song.ogg'], 'and leaves the uploads playing');
});

test('turned on, it pauses nothing until the next start, then whatever starts plays alone', async () => {
    const heard = [];
    const stop = onOneAtATime((on) => heard.push(on));
    setOneAtATime(true);
    stop();
    setOneAtATime(true);
    assert.deepEqual(heard, [true], 'whoever listens hears it, until they stop');
    assert.equal(kept.get('DENS_ONE_AT_A_TIME'), '1');
    await wait();
    assert.deepEqual(playing(), ['clip.mp4', 'song.ogg'], 'flipping it pauses nothing');
    assert.ok(youTube(), 'nor closes the YouTube player');

    const clip = media('clip.mp4');
    await start('other.mp4');
    assert.deepEqual(playing(), ['other.mp4'], 'a video starting pauses the other uploads');
    assert.ok(!youTube(), 'and closes the YouTube player');
    assert.equal(media('clip.mp4'), clip, 'a paused video stays where it was');
    assert.equal(clip.currentTime, 5, 'at its place');

    await playTrailer();
    assert.deepEqual(playing(), [], 'a trailer starting pauses the video');
    await start('song.ogg');
    assert.ok(!trailer(), 'a sound starting closes the trailer');
    assert.deepEqual(playing(), ['song.ogg']);
    await playYouTube();
    assert.deepEqual(playing(), [], 'a YouTube player starting pauses the sound');
    await start('clip.mp4');
    assert.ok(!youTube(), 'and a video starting closes it');
    await start('song.ogg');
    assert.deepEqual(playing(), ['song.ogg'], 'a sound starting pauses a video');
});

test("an upload's comparison before it's sent takes one turn for its two versions", async () => {
    const versions = {
        sent: 'smaller',
        full: { type: 'video/mp4', size: 30_000_000, width: 1080, height: 1920, fps: 60, fits: true },
        smaller: { type: 'video/mp4', size: 3_000_000, width: 720, height: 1280, fps: 30, fits: true },
    };
    const box = document.createElement('div');
    mount(h(Compare, { denID: 'D', files: [{ key: 1, result: { id: 'u1', name: 'clip.mov', versions } }], index: 0, limits: {}, onIndex() {}, onSwitch() {}, onClose() {} }), box);
    try {
        await wait();
        const both = [];
        const find = (n) => n.localName === 'video' && !both.includes(n);
        for (let v = box.find(find); v; v = box.find(find)) {
            v.paused = true;
            v.play = () => {
                v.paused = false;
                return Promise.resolve();
            };
            v.pause = () => {
                v.paused = true;
            };
            both.push(v);
        }
        assert.equal(both.length, 2, 'its two versions');
        const control = () => box.find((n) => n.localName === 'button' && ['Play', 'Pause'].includes(n.attributes['aria-label']));
        const play = async () => {
            control().dispatch('click');
            await wait();
        };
        await start('clip.mp4');
        await play();
        assert.equal(control().attributes['aria-label'], 'Pause');
        assert.deepEqual(playing(), [], 'its start pauses an upload in the list');
        await playYouTube();
        assert.equal(control().attributes['aria-label'], 'Play', 'a YouTube player starting stops it');
        assert.ok(both.every((v) => v.paused), 'both versions');
        await play();
        assert.ok(!youTube(), 'and its start closes the player');
        await start('song.ogg');
        assert.equal(control().attributes['aria-label'], 'Play', 'as a sound starting stops it');
        assert.ok(both.every((v) => v.paused), 'both versions');
    } finally {
        mount(null, box);
    }
});

test('turned off again, uploads play beside the players and each other', async () => {
    setOneAtATime(false);
    assert.equal(kept.has('DENS_ONE_AT_A_TIME'), false, 'off leaves no key');
    await start('clip.mp4');
    assert.deepEqual(playing(), ['clip.mp4', 'song.ogg'], 'a video starting pauses no sound');
    await playYouTube();
    assert.deepEqual(playing(), ['clip.mp4', 'song.ogg'], 'nor does a YouTube player');
    await start('other.mp4');
    assert.ok(youTube(), 'and a video starting closes no YouTube player');
    await playTrailer();
    assert.deepEqual(playing(), ['clip.mp4', 'other.mp4', 'song.ogg'], 'nor does a trailer pause one');
});

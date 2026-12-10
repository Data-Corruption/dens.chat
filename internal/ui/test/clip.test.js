// The clip editor's list of what's left: Keep, Cut, Mute and a volume as
// spans of the source, Undo back to the start, the mapping between a time
// in what's left and the source, what's left rendered with its gains, the
// view's zoom, and the waveform's least and most for a zoom against every
// sample read.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    cut, edit, everything, extent, keep, lengthOf, loudest, makeClip, opened, peaks, ranged, render, scrollTo, setGain, slice, snap, sourceAt, timeAt, whole, zoomTo,
} from '../src/voice/clip.js';

const span = (from, to, gain = 1) => ({ from, to, gain });

test('Keep, Cut and a gain each make a new list of spans of the source, its length in samples', () => {
    const all = whole(100);
    assert.deepEqual(all, [span(0, 100)]);
    assert.deepEqual(whole(0), []);
    assert.deepEqual(keep(all, 20, 50), [span(20, 50)]);
    assert.deepEqual(cut(all, 20, 50), [span(0, 20), span(50, 100)]);
    assert.equal(lengthOf(cut(all, 20, 50)), 70);
    assert.deepEqual(setGain(all, 20, 50, 0), [span(0, 20), span(20, 50, 0), span(50, 100)]);
    // A part given back the gain around it joins it again.
    assert.deepEqual(setGain(setGain(all, 20, 50, 0), 20, 50, 1), [span(0, 100)]);
    // An empty selection leaves all of it, or keeps nothing.
    assert.deepEqual(cut(all, 30, 30), all);
    assert.deepEqual(setGain(all, 30, 30, 2), all);
    assert.deepEqual(keep(all, 30, 30), []);
    assert.deepEqual(all, [span(0, 100)], 'the list edited is left as it was');
});

test("a selection that crosses spans takes a part of each, and a time in what's left maps to the source", () => {
    // What's left: the source's 0 to 20, its 50 to 80 muted, its 90 to 100 doubled.
    const spans = [span(0, 20), span(50, 80, 0), span(90, 100, 2)];
    assert.equal(lengthOf(spans), 60);
    assert.deepEqual(slice(spans, 10, 55), [span(10, 20), span(50, 80, 0), span(90, 95, 2)]);
    assert.deepEqual(keep(spans, 10, 55), [span(10, 20), span(50, 80, 0), span(90, 95, 2)]);
    assert.deepEqual(cut(spans, 15, 52), [span(0, 15), span(92, 100, 2)]);
    assert.deepEqual(setGain(spans, 15, 52, 0.5), [span(0, 15), span(15, 20, 0.5), span(50, 80, 0.5), span(90, 92, 0.5), span(92, 100, 2)]);
    assert.deepEqual(slice(spans, 50, 1e9), [span(90, 100, 2)]);
    assert.deepEqual(sourceAt(spans, 0), { at: 0, gain: 1 });
    assert.deepEqual(sourceAt(spans, 19), { at: 19, gain: 1 });
    assert.deepEqual(sourceAt(spans, 20), { at: 50, gain: 0 });
    assert.deepEqual(sourceAt(spans, 49), { at: 79, gain: 0 });
    assert.deepEqual(sourceAt(spans, 50), { at: 90, gain: 2 });
    assert.deepEqual(sourceAt(spans, 59), { at: 99, gain: 2 });
    assert.equal(sourceAt(spans, 60), null);
    assert.equal(sourceAt(spans, -1), null);
});

test("what's left renders as new channels, each span's samples at its gain, from anywhere in it", () => {
    const up = Float32Array.from({ length: 100 }, (_, i) => i / 100);
    const down = Float32Array.from({ length: 100 }, (_, i) => -i / 100);
    const kept = Float32Array.from(up);
    const spans = [span(0, 20), span(50, 80, 0), span(90, 100, 2)];
    const [l, r] = render([up, down], spans, 0, 60);
    assert.equal(l.length, 60);
    assert.equal(r.length, 60);
    assert.deepEqual([l[0], l[5], l[19]], [up[0], up[5], up[19]]);
    assert.deepEqual([...l.subarray(20, 50)], new Array(30).fill(0), 'muted');
    assert.deepEqual([l[50], r[59]], [Math.fround(up[90] * 2), Math.fround(down[99] * 2)], 'doubled');
    // A part of it, as Play renders a little at a time.
    const [part] = render([up], spans, 15, 25);
    assert.deepEqual([...part], [up[15], up[16], up[17], up[18], up[19], 0, 0, 0, 0, 0]);
    assert.equal(render([up], spans, 50, 999)[0].length, 10, 'nothing past the end');
    assert.equal(render([up], spans, 60, 80)[0].length, 0);
    assert.deepEqual(up, kept, 'the source is left as it was');
    assert.equal(render([up], [], 0, 10)[0].length, 0);
});

test("the editor's edits go back with Undo one at a time, each with the selection it had, to the start", () => {
    const start = opened(1000);
    assert.deepEqual(start, { spans: [span(0, 1000)], selection: null, past: [], last: '' });
    for (const type of ['keep', 'cut', 'mute', 'undo']) assert.equal(edit(start, { type }), start, `${type} with nothing selected`);
    assert.equal(edit(start, { type: 'volume', gain: 2 }), start);

    const s = edit(start, { type: 'select', start: 600, end: 200 });
    assert.deepEqual(s.selection, { start: 200, end: 600 }, 'its ends in either order');
    assert.deepEqual(edit(s, { type: 'select', start: -5, end: 5000 }).selection, { start: 0, end: 1000 }, 'within what is left');
    assert.equal(edit(s, { type: 'select', start: null, end: 3 }).selection, null);
    const point = edit(s, { type: 'select', start: 300, end: 300 });
    assert.ok(!ranged(point.selection));
    for (const type of ['keep', 'cut', 'mute']) assert.equal(edit(point, { type }), point, `${type} of a point`);
    const all = edit(s, { type: 'select', start: 0, end: 1000 });
    assert.ok(everything(all.spans, all.selection));
    assert.equal(edit(all, { type: 'keep' }), all, 'keeping it all changes nothing');
    assert.equal(edit(all, { type: 'cut' }), all, 'and cutting it all would leave nothing');

    const muted = edit(s, { type: 'mute' });
    assert.deepEqual(muted.spans, [span(0, 200), span(200, 600, 0), span(600, 1000)]);
    assert.deepEqual(muted.selection, { start: 200, end: 600 }, 'the selection stays');
    assert.equal(lengthOf(muted.spans), 1000);

    const cutOut = edit(edit(muted, { type: 'select', start: 100, end: 300 }), { type: 'cut' });
    assert.deepEqual(cutOut.spans, [span(0, 100), span(300, 600, 0), span(600, 1000)]);
    assert.deepEqual(cutOut.selection, { start: 100, end: 100 }, 'a point where it was');
    assert.equal(lengthOf(cutOut.spans), 800);

    // What's left: the source's 0-100, 300-600 muted, 600-1000; 50 to 450 of
    // it is the source's 50-100, 300-600 and 600-650.
    const louder = edit(edit(cutOut, { type: 'select', start: 50, end: 450 }), { type: 'volume', gain: 1.5 });
    assert.deepEqual(louder.spans, [span(0, 50), span(50, 100, 1.5), span(300, 650, 1.5), span(650, 1000)]);
    assert.equal(louder.past.length, 3);
    const dragged = edit(louder, { type: 'volume', gain: 0.5 });
    assert.equal(dragged.past.length, 3, "a volume on the same selection takes the last one's place");
    assert.deepEqual(dragged.spans, [span(0, 50), span(50, 100, 0.5), span(300, 650, 0.5), span(650, 1000)]);
    const chosenAgain = edit(edit(louder, { type: 'select', start: 50, end: 450 }), { type: 'volume', gain: 0.5 });
    assert.equal(chosenAgain.past.length, 4, 'one after the selection is chosen again is a step of its own');

    const kept = edit(dragged, { type: 'keep' });
    assert.deepEqual(kept.spans, [span(50, 100, 0.5), span(300, 650, 0.5)]);
    assert.equal(kept.selection, null);
    assert.equal(lengthOf(kept.spans), 400);

    let u = edit(kept, { type: 'undo' });
    assert.deepEqual([u.spans, u.selection], [dragged.spans, { start: 50, end: 450 }]);
    u = edit(u, { type: 'undo' });
    assert.deepEqual([u.spans, u.selection], [cutOut.spans, { start: 50, end: 450 }]);
    u = edit(u, { type: 'undo' });
    assert.deepEqual([u.spans, u.selection], [muted.spans, { start: 100, end: 300 }]);
    u = edit(u, { type: 'undo' });
    assert.deepEqual([u.spans, u.selection, u.past], [[span(0, 1000)], { start: 200, end: 600 }, []]);
    assert.equal(edit(u, { type: 'undo' }), u, 'nothing before the start');
    // Undo leaves the volume's merging: one after it is a step of its own.
    assert.equal(edit(edit(louder, { type: 'undo' }), { type: 'volume', gain: 2 }).past.length, 3);
});

test('a time snaps to the millisecond within what is left, and the view zooms about a point within its limits', () => {
    assert.equal(snap(70, 48, 1000), 48);
    assert.equal(snap(73, 48, 1000), 96);
    assert.equal(snap(990, 48, 1000), 1000, 'the end is a place of its own');
    assert.equal(snap(-5, 48, 1000), 0);
    assert.equal(snap(NaN, 48, 1000), 0);
    assert.equal(timeAt({ start: 100, span: 200 }, 75, 300), 150);
    assert.equal(timeAt({ start: 100, span: 200 }, 75, 0), 100, 'a waveform with no width yet');
    assert.deepEqual(zoomTo(100, 200, 0.25, 1000, 10), { start: 175, span: 100 }, 'the anchor stays a quarter of the way across');
    assert.deepEqual(zoomTo(2, 500, 0.5, 1000, 10), { start: 495, span: 10 }, 'no closer than the least');
    assert.deepEqual(zoomTo(5000, 500, 0.5, 1000, 10), { start: 0, span: 1000 }, 'no further than all of it');
    assert.deepEqual(zoomTo(100, 990, 0.1, 1000, 10), { start: 900, span: 100 }, 'within it');
    assert.deepEqual(zoomTo(2, 3, 0.5, 6, 10), { start: 0, span: 6 }, 'one shorter than the least shows whole');
    assert.deepEqual(scrollTo(-50, 100, 1000), { start: 0, span: 100 });
    assert.deepEqual(scrollTo(950, 100, 1000), { start: 900, span: 100 });
});

// noise is a source of n samples, the same each run.
function noise(n, seed) {
    let x = seed;
    return Float32Array.from({ length: n }, () => {
        x = (x * 1103515245 + 12345) % 2147483648;
        return x / 1073741824 - 1;
    });
}

// brute is each column's least and most of what's left, every sample read,
// as peaks says it splits them.
function brute(channels, spans, from, to, columns) {
    const len = lengthOf(spans);
    const per = (to - from) / columns;
    const out = [];
    for (let c = 0; c < columns; c++) {
        let a = Math.floor(from + c * per);
        let b = Math.floor(from + (c + 1) * per);
        if (b <= a) b = a + 1;
        a = Math.max(0, a);
        b = Math.min(len, b);
        if (a >= b) {
            out.push(0, 0);
            continue;
        }
        let lo = Infinity;
        let hi = -Infinity;
        for (let t = a; t < b; t++) {
            const { at, gain } = sourceAt(spans, t);
            for (const ch of channels) {
                lo = Math.min(lo, ch[at] * gain);
                hi = Math.max(hi, ch[at] * gain);
            }
        }
        out.push(lo, hi);
    }
    // As a Float32Array keeps them, and -0 as 0.
    return out.map((v) => Math.fround(v) + 0);
}

test("the waveform's least and most for a zoom are every sample's, from the pyramid, each span's gain taken in", () => {
    const channels = [noise(300, 7), noise(300, 11)];
    // Blocks of 4 in levels of two make seven levels of 300 samples.
    const clip = makeClip(channels, { block: 4, fan: 2 });
    assert.deepEqual(clip.levels.map((l) => [l.size, l.min.length]), [[4, 75], [8, 37], [16, 18], [32, 9], [64, 4], [128, 2], [256, 1]]);
    for (let from = 0; from <= 300; from += 7) {
        for (let to = from; to <= 300; to += 11) {
            let lo = Infinity;
            let hi = -Infinity;
            for (const ch of channels) for (let i = from; i < to; i++) [lo, hi] = [Math.min(lo, ch[i]), Math.max(hi, ch[i])];
            assert.deepEqual(extent(clip, from, to), { lo, hi }, `${from} to ${to}`);
        }
    }
    const spans = [span(3, 97), span(120, 180, 0), span(181, 290, 0.5), span(40, 61, 2)];
    const len = lengthOf(spans);
    assert.equal(len, 284);
    const views = [[0, len, 7], [0, len, 50], [0, len, 284], [0, len, 1000], [37, 113, 13], [90, 160, 33], [250, 284, 5]];
    for (const [from, to, columns] of views) {
        const got = Array.from(peaks(clip, spans, from, to, columns), (v) => v + 0);
        assert.deepEqual(got, brute(channels, spans, from, to, columns), `${from} to ${to} in ${columns}`);
    }
    // The muted span is flat: what's left's 94 to 154.
    const flat = peaks(clip, spans, 94, 154, 6);
    assert.ok(flat.every((v) => v === 0), String(flat));
    // The first level's blocks as a real clip makes them, from a short source.
    const plain = makeClip(channels);
    assert.deepEqual(plain.levels.map((l) => l.size), [256]);
    assert.deepEqual(Array.from(peaks(plain, spans, 0, len, 9), (v) => v + 0), brute(channels, spans, 0, len, 9));
    assert.equal(peaks(plain, spans, 0, len, 0).length, 0);
    // The loudest of what's left, either way, gains taken in.
    let most = 0;
    for (let t = 0; t < len; t++) {
        const { at, gain } = sourceAt(spans, t);
        for (const ch of channels) most = Math.max(most, Math.abs(ch[at] * gain));
    }
    assert.equal(loudest(clip, spans), most);
    assert.equal(loudest(clip, [span(120, 180, 0)]), 0);
});

test('a clip of one channel, or none, makes its pyramid and peaks too', () => {
    const one = makeClip([Float32Array.from([0, 0.5, -0.25, 1, 0, 0, -1, 0.75, 0.1])], { block: 2, fan: 2 });
    assert.deepEqual(one.levels.map((l) => [l.size, Array.from(l.min), Array.from(l.max)]), [[2, [0, -0.25, 0, -1], [0.5, 1, 0, 0.75]], [4, [-0.25, -1], [1, 0.75]], [8, [-1], [1]]]);
    assert.deepEqual(Array.from(peaks(one, whole(9), 0, 9, 3)), [-0.25, 0.5, 0, 1, -1, 0.75]);
    const none = makeClip([]);
    assert.deepEqual([none.length, none.levels], [0, []]);
    assert.equal(loudest(none, whole(0)), 0);
});

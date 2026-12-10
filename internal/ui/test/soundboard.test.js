// The den's soundboard: the Ogg file the page writes a sound in,
// whose file for a fixed set of packets the Go tests read too, loudness
// evened, a file decoded once for the clip editor and what's left of it
// prepared, with each refusal, and the soundboard's search, waits and
// refusals.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import cases from '../../media/testdata/ogg.json';
import { whole } from '../src/voice/clip.js';
import {
    CANT_PLAY, CEILING, LEFT_SILENT, NO_ENCODER, OUT_OF_MEMORY, RATE, Refusal, SILENT, TARGET, boardWhy, decodeSound, even, evenGain, fileLength, fileTooLong, fold, lengthMs, loudness,
    matching, nameOf, oggOpus, openFailure, opusSamples, peakOf, preSkipOf, prepareSound, seconds, soundRefusal, tooLong,
} from '../src/voice/soundboard.js';

const bytes = (b64) => new Uint8Array(Buffer.from(b64, 'base64'));

test("the page writes a sound's packets in Ogg as the Go tests read them", () => {
    const packets = cases.packets.map(bytes);
    const got = oggOpus({ channels: cases.channels, preSkip: cases.pre_skip, samples: cases.samples, packets });
    assert.deepEqual(Buffer.from(got).toString('base64'), cases.ogg);
});

test("a packet's samples come from its table of contents", () => {
    assert.equal(opusSamples(new Uint8Array([0xfc, 1])), 960, 'CELT, 20 ms');
    assert.equal(opusSamples(new Uint8Array([0xf4])), 480, 'CELT, 10 ms');
    assert.equal(opusSamples(new Uint8Array([0xff, 0x03])), 2880, 'three frames of 20 ms');
    assert.equal(opusSamples(new Uint8Array([0x18])), 2880, 'SILK, 60 ms');
    assert.equal(opusSamples(new Uint8Array([0x1b, 0x03])), 0, 'more than 120 ms');
    assert.equal(opusSamples(new Uint8Array([0xff])), 0, 'a count that is not there');
    assert.equal(opusSamples(new Uint8Array([])), 0);
});

// sine is a sine of hz at a peak of amplitude, seconds long, at RATE.
function sine(hz, amplitude, secs = 2) {
    const c = new Float32Array(Math.round(RATE * secs));
    for (let i = 0; i < c.length; i++) c[i] = amplitude * Math.sin((2 * Math.PI * hz * i) / RATE);
    return c;
}

test('loudness is measured as BS.1770 measures it', () => {
    // A 997 Hz sine at full scale in one channel reads -3.01 LKFS.
    assert.ok(Math.abs(loudness([sine(997, 1)]) - -3.01) < 0.1, String(loudness([sine(997, 1)])));
    // Two channels of it read 3 dB louder, and 20 dB down reads 20 less.
    assert.ok(Math.abs(loudness([sine(997, 1), sine(997, 1)]) - 0.0) < 0.1);
    assert.ok(Math.abs(loudness([sine(997, 0.1)]) - -23.01) < 0.1);
    assert.equal(loudness([new Float32Array(RATE)]), -Infinity, 'silence');
    // A sound shorter than a block is measured whole.
    assert.ok(Number.isFinite(loudness([sine(997, 0.5, 0.2)])));
});

test('a quiet sound and a loud one are evened to one loudness', () => {
    for (const amplitude of [0.01, 0.05, 0.4]) {
        const channels = [sine(440, amplitude), sine(440, amplitude)];
        assert.ok(even(channels) > 0);
        assert.ok(Math.abs(loudness(channels) - TARGET) < 0.2, `${amplitude}: ${loudness(channels)}`);
    }
});

test("a sound evened keeps its peaks under full scale, and silence can't be", () => {
    // Quiet, but for a click at full scale.
    const c = sine(440, 0.001);
    c[RATE] = 1;
    const gain = even([c]);
    assert.ok(gain > 0 && gain <= 10 ** (CEILING / 20) + 1e-9, String(gain));
    assert.ok(peakOf([c]) <= 10 ** (CEILING / 20) + 1e-6);
    assert.ok(loudness([c]) < TARGET - 6, 'the click holds it under the loudness');
    assert.equal(even([new Float32Array(RATE)]), 0);
    assert.equal(evenGain(-Infinity, 0), 1);
});

test("a sound's channels fold into the call's one or two, a film's centre into both", () => {
    // Each channel a constant, by its place, so each side's sum names its sources.
    const of = (...values) => values.map((v) => new Float32Array(4).fill(v));
    const sides = (channels) => fold(channels).map((c) => Number(c[0].toFixed(4)));
    const h = Math.SQRT1_2;
    assert.deepEqual(sides(of(0.5)), [0.5], 'mono stays mono');
    assert.deepEqual(sides(of(0.5, -0.25)), [0.5, -0.25], 'stereo stays');
    // 5.1: L, R, C, LFE, SL, SR.
    assert.deepEqual(sides(of(1, 2, 4, 8, 16, 32)), [1 + h * (4 + 16), 2 + h * (4 + 32)].map((v) => Number(v.toFixed(4))));
    // 7.1's back pair joins its sides too.
    assert.deepEqual(sides(of(1, 2, 4, 8, 16, 32, 64, 128)), [1 + h * (4 + 16 + 64), 2 + h * (4 + 32 + 128)].map((v) => Number(v.toFixed(4))));
    // Any other count, whose layout a file doesn't name, puts its extra channels into both.
    assert.deepEqual(sides(of(1, 2, 4)), [1 + h * 4, 2 + h * 4].map((v) => Number(v.toFixed(4))));
    assert.deepEqual(sides(of(1, 2, 4, 8)), [1 + h * 12, 2 + h * 12].map((v) => Number(v.toFixed(4))));
    // Evening changes what fold gives, so the decoder's own channels are left as they were.
    for (const decoded of [of(1), of(1, 2), of(1, 2, 4, 8, 16, 32)]) {
        fold(decoded)[0][0] = 99;
        assert.equal(decoded[0][0], 1);
    }
});

test('a length reads in tenths of a second under a minute, and in minutes past it', () => {
    assert.equal(seconds(2400), '2.4 s');
    assert.equal(seconds(10000), '10 s');
    assert.equal(seconds(10020), '10.1 s');
    assert.equal(seconds(125000), '2:05');
    assert.equal(tooLong(10000, 10), '');
    assert.match(tooLong(12300, 10), /12\.3 s.*10 s/);
    assert.match(tooLong(130000, 120), /2:10.*2:00/);
});

test("a sound's name is suggested from its file's", () => {
    assert.equal(nameOf('air_horn.mp3'), 'air horn');
    assert.equal(nameOf('  Big   bell.final.wav '), 'Big bell.final');
    assert.equal(nameOf('x'.repeat(40) + '.ogg'), 'x'.repeat(32));
    assert.equal(nameOf(''), '');
});

test("the soundboard's search finds names in any case, in order", () => {
    const sounds = [{ id: '3', name: 'bell' }, { id: '1', name: 'Air horn' }, { id: '2', name: 'Big Horn' }];
    assert.deepEqual(matching(sounds, '').map((s) => s.id), ['1', '3', '2']);
    assert.deepEqual(matching(sounds, ' HORN ').map((s) => s.id), ['1', '2']);
    assert.deepEqual(matching(sounds, 'drum'), []);
    assert.deepEqual(matching(undefined, ''), []);
});

test("the soundboard's tiles wait while the member is deafened, a sound plays, or their wait lasts", () => {
    assert.equal(boardWhy({ sounding: '', waitUntil: 0 }, 1000), '');
    assert.equal(boardWhy({ sounding: '', waitUntil: 0, deafened: true }, 1000), 'Undeafen to play sounds.');
    assert.equal(boardWhy({ sounding: '7', waitUntil: 4200, deafened: true }, 1000), 'Undeafen to play sounds.');
    assert.equal(boardWhy({ sounding: '7', waitUntil: 0 }, 1000), 'A sound is playing.');
    assert.equal(boardWhy({ sounding: '', waitUntil: 4200 }, 1000), 'Wait 4 s before your next sound.');
    assert.equal(boardWhy({ sounding: '', waitUntil: 1000 }, 1000), '');
});

test("each of the den's refusals of a sound says why", () => {
    for (const reason of ['playing', 'wait', 'off', 'staff_muted', 'not_found', 'rate_limited']) {
        assert.notEqual(soundRefusal(reason, { wait: 5 }), "The den couldn't play that sound.", reason);
    }
    assert.match(soundRefusal('wait', { wait: 5 }), /5 s/);
    assert.equal(soundRefusal('something new'), "The den couldn't play that sound.");
});

test("an encoder's Opus head gives its pre-skip, and without one it's libopus's", () => {
    const head = new Uint8Array(19);
    head.set(new TextEncoder().encode('OpusHead'), 0);
    head[10] = 0x38;
    head[11] = 0x01;
    assert.equal(preSkipOf(head), 312);
    head[10] = 0x78;
    head[11] = 0x00;
    assert.equal(preSkipOf(head.buffer), 120);
    assert.equal(preSkipOf(new DataView(head.buffer, 0, 19)), 120);
    assert.equal(preSkipOf(null), 312);
    assert.equal(preSkipOf(new Uint8Array(4)), 312);
});

// The browser's parts a sound goes through, which Node lacks: an encoder
// that makes a packet of 20 ms for each 20 ms it's given, or part of them,
// and one more as it's flushed, for its pre-skip, which its first output's
// head says, keeping what it was fed; the data it takes; and a decoder,
// whose buffer a test gives.
const fed = [];
const encoders = { constant: true, opus: true };
class FakeEncoder {
    static async isConfigSupported(config) {
        return { supported: encoders.opus && (encoders.constant || config.bitrateMode !== 'constant') };
    }

    constructor({ output }) {
        this.output = output;
    }

    configure(config) {
        this.config = config;
    }

    encode(data) {
        fed.push(data);
        const head = new Uint8Array(19);
        head.set(new TextEncoder().encode('OpusHead'), 0);
        head[10] = 120;
        for (let i = 0; i < Math.ceil(data.numberOfFrames / 960); i++) {
            this.output({ byteLength: 3, copyTo: (p) => p.set([0xfc, 0xff, 0xfe]) }, fed.length === 1 && i === 0 ? { decoderConfig: { description: head } } : undefined);
        }
    }

    async flush() {
        this.output({ byteLength: 3, copyTo: (p) => p.set([0xfc, 0xff, 0xfe]) });
    }

    close() {}
}
class FakeData {
    constructor(init) {
        Object.assign(this, init);
    }

    close() {}
}
let decoded = null;
class FakeOffline {
    async decodeAudioData() {
        if (decoded instanceof Error) throw decoded;
        return decoded;
    }
}
const browser = (on) => {
    for (const [name, fake] of Object.entries({ AudioEncoder: FakeEncoder, AudioData: FakeData, OfflineAudioContext: FakeOffline })) {
        if (on) globalThis[name] = fake;
        else delete globalThis[name];
    }
};
// buffer is a decoded file of channels, as decodeAudioData gives it.
const buffer = (channels) => ({ length: channels[0].length, numberOfChannels: channels.length, getChannelData: (c) => channels[c] });

// pages reads each Ogg page's granule position, and the channels its head
// names.
function pages(ogg) {
    const v = new DataView(ogg.buffer, ogg.byteOffset, ogg.byteLength);
    const out = { granules: [], channels: ogg[28 + 9] };
    for (let at = 0; at < ogg.length;) {
        out.granules.push(v.getUint32(at + 6, true) + v.getUint32(at + 10, true) * 2 ** 32);
        const segments = ogg[at + 26];
        let size = 27 + segments;
        for (let i = 0; i < segments; i++) size += ogg[at + 27 + i];
        at += size;
    }
    return out;
}

test("what's left of a sound is prepared as a sound was: its spans' samples at their gains, evened, encoded and in Ogg", async () => {
    const left = (channels, spans, name = 'air horn.final.wav') => ({ channels, spans, name });
    browser(false);
    await assert.rejects(prepareSound(left([sine(440, 0.1, 0.1)], whole(4800)), 10), { message: NO_ENCODER });
    browser(true);
    try {
        // Too long, before a sample of it is rendered: the spans run past a source of one sample.
        await assert.rejects(prepareSound(left([new Float32Array(1)], [{ from: 0, to: RATE * 11, gain: 1 }]), 10), { message: "This sound lasts 11 s, and this den's sounds are at most 10 s." });
        // A part of a millisecond over is the millisecond it rounds to, as the editor shows it.
        assert.equal(lengthMs(RATE * 10 + 23), 10000);
        assert.equal(lengthMs(RATE * 10 + 24), 10001);
        await assert.rejects(prepareSound(left([new Float32Array(RATE * 10 + 30)], [{ from: 0, to: RATE * 10 + 30, gain: 1 }]), 10), { message: /10\.1 s/ });
        await assert.rejects(prepareSound(left([sine(440, 0.5, 0.5)], [{ from: 0, to: RATE / 2, gain: 0 }]), 10), { message: LEFT_SILENT }, 'muted throughout');
        await assert.rejects(prepareSound(left([new Float32Array(RATE)], whole(RATE)), 10), { message: LEFT_SILENT });
        await assert.rejects(prepareSound(left([new Float32Array(0)], []), 10), { message: LEFT_SILENT }, 'nothing left');

        // Half a second of stereo, its second half at half the gain.
        const l = sine(440, 0.1, 0.5);
        const r = sine(660, 0.1, 0.5);
        const kept = [Float32Array.from(l), Float32Array.from(r)];
        const half = RATE / 4;
        fed.length = 0;
        const out = await prepareSound(left([l, r], [{ from: 0, to: half, gain: 1 }, { from: half, to: RATE / 2, gain: 0.5 }]), 10);
        assert.equal(out.ms, 500);
        assert.equal(out.file.name, 'air horn.final.ogg');
        assert.equal(out.file.type, 'audio/ogg');
        assert.deepEqual([l, r], kept, 'the decoded channels are left as they were');
        assert.equal(fed.reduce((n, d) => n + d.numberOfFrames, 0), RATE / 2);
        assert.ok(fed.every((d) => d.numberOfChannels === 2 && d.sampleRate === RATE && d.format === 'f32-planar'));
        // What the encoder was given, put back together, channel by channel.
        const given = [new Float32Array(RATE / 2), new Float32Array(RATE / 2)];
        let at = 0;
        for (const d of fed) {
            for (let c = 0; c < 2; c++) given[c].set(d.data.subarray(c * d.numberOfFrames, (c + 1) * d.numberOfFrames), at);
            at += d.numberOfFrames;
        }
        assert.ok(Math.abs(loudness(given) - TARGET) < 0.3, String(loudness(given)));
        const ratio = peakOf([given[0].subarray(half)]) / peakOf([given[0].subarray(0, half)]);
        assert.ok(Math.abs(ratio - 0.5) < 0.01, `the second half against the first: ${ratio}`);
        const ogg = pages(new Uint8Array(await out.file.arrayBuffer()));
        assert.equal(ogg.channels, 2);
        assert.equal(ogg.granules.at(-1), 120 + RATE / 2, "the last page ends at the pre-skip and what's left");

        // A mono source stays mono, and a constant bitrate the browser lacks is its own.
        encoders.constant = false;
        fed.length = 0;
        const mono = await prepareSound(left([sine(440, 0.1, 0.2)], whole(RATE / 5), ''), 10);
        assert.equal(mono.file.name, 'sound.ogg');
        assert.equal(pages(new Uint8Array(await mono.file.arrayBuffer())).channels, 1);
        encoders.opus = false;
        await assert.rejects(prepareSound(left([sine(440, 0.1, 0.2)], whole(RATE / 5)), 10), { message: NO_ENCODER });
    } finally {
        Object.assign(encoders, { constant: true, opus: true });
        browser(false);
    }
});

test('a file is decoded once for the editor, its one or two channels its own, more folded, and each refusal says why', async () => {
    const file = new File(['sound'], 'a.wav');
    browser(false);
    await assert.rejects(decodeSound(file), { message: NO_ENCODER });
    browser(true);
    try {
        const one = sine(440, 0.1, 0.1);
        decoded = buffer([one]);
        const [got] = await decodeSound(file);
        assert.equal(got, one, "one channel is the decoder's own, not a copy");
        const two = [sine(440, 0.1, 0.1), sine(660, 0.1, 0.1)];
        decoded = buffer(two);
        assert.deepEqual(await decodeSound(file), two);
        assert.equal((await decodeSound(file))[1], two[1]);
        const six = Array.from({ length: 6 }, (_, c) => new Float32Array(10).fill(c + 1));
        decoded = buffer(six);
        const folded = await decodeSound(file);
        assert.equal(folded.length, 2);
        assert.deepEqual(folded.map((c) => Number(c[0].toFixed(4))), fold(six).map((c) => Number(c[0].toFixed(4))));
        assert.equal(six[0][0], 1, "folding leaves the decoder's channels");

        decoded = new DOMException('Unable to decode audio data', 'EncodingError');
        await assert.rejects(decodeSound(file), { message: CANT_PLAY });
        decoded = new RangeError('Array buffer allocation failed');
        await assert.rejects(decodeSound(file), { message: OUT_OF_MEMORY });
        await assert.rejects(decodeSound({ arrayBuffer: async () => { throw new RangeError('Array buffer allocation failed'); } }), { message: OUT_OF_MEMORY });
        // Over ten minutes, refused before its samples are read.
        decoded = { length: RATE * 601, numberOfChannels: 2, getChannelData: () => assert.fail('read the samples of a file too long') };
        await assert.rejects(decodeSound(file), { message: fileTooLong(601000) });
        assert.equal(fileTooLong(601000), 'This file lasts 10:01, and the editor opens files of at most 10 minutes.');
        decoded = { length: RATE * 600, numberOfChannels: 1, getChannelData: () => new Float32Array(0) };
        assert.equal((await decodeSound(file)).length, 1, 'ten minutes exactly opens');
        decoded = buffer([new Float32Array(0)]);
        await assert.rejects(decodeSound(file), { message: SILENT }, 'a file of no samples');
        encoders.opus = false;
        decoded = buffer([one]);
        await assert.rejects(decodeSound(file), { message: NO_ENCODER }, 'one the browser has no Opus encoder for');
        // Each refusal is the member's words; anything else the browser
        // throws says it can't play the file, or ran out of memory.
        await assert.rejects(decodeSound(file), Refusal);
        assert.equal(openFailure(new Refusal(SILENT)), SILENT);
        assert.equal(openFailure(new TypeError("Cannot read properties of undefined (reading 'length')")), CANT_PLAY);
        assert.equal(openFailure(new RangeError('Invalid typed array length: 28800000')), OUT_OF_MEMORY);
        assert.equal(openFailure(undefined), CANT_PLAY);
    } finally {
        encoders.opus = true;
        decoded = null;
        browser(false);
    }
});

test("a file's length is read from its metadata where an <audio> element can, and is unknown where it can't", async () => {
    const file = new File(['sound'], 'a.mp3');
    assert.ok(Number.isNaN(await fileLength(file)), 'no element to read it');
    const revoked = [];
    const revoke = URL.revokeObjectURL;
    URL.revokeObjectURL = (url) => {
        revoked.push(url);
        revoke(url);
    };
    const said = { duration: 601, fails: false, silent: false };
    globalThis.Audio = class {
        removeAttribute(name) {
            if (name === 'src') this.removed = true;
        }

        load() {}

        set src(url) {
            this.url = url;
            if (said.silent) return;
            setTimeout(() => {
                this.duration = said.duration;
                if (said.fails) this.onerror?.();
                else this.onloadedmetadata?.();
            }, 0);
        }
    };
    try {
        assert.equal(await fileLength(file), 601);
        said.duration = Infinity;
        assert.ok(Number.isNaN(await fileLength(file)), 'a recording that names no length');
        said.fails = true;
        assert.ok(Number.isNaN(await fileLength(file)), 'a file the element cannot read');
        said.silent = true;
        assert.ok(Number.isNaN(await fileLength(file, 20)), 'an element that never says');
        assert.equal(revoked.length, 4, 'every address it made is let go');
        assert.ok(revoked.every((u) => u.startsWith('blob:')));
    } finally {
        delete globalThis.Audio;
        URL.revokeObjectURL = revoke;
    }
});

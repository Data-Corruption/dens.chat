// The soundboard's clip editor: it opens on a file, saying how long
// what's left is and how long the den's sounds may be; it selects by its
// fields and by a drag on its waveform, and zooms by its buttons, Ctrl and
// the wheel, and two fingers; Keep, Cut, Mute, the volume and Undo change
// what's left as they say; Add stays off while what's left is too long and
// sends it once it's cut to fit; Play plays it through Web Audio, stopping
// as it's pressed again, as it ends and as the editor closes; Cancel
// forgets the file; and a file too long, one the browser can't decode or
// runs out of memory decoding, a silent one and a browser with no encoder
// each say so. Manage's card keeps the picker alone, and the editor sends
// what's left from there.

import { answers, asked, findAll, has, sent, settle, submit, type, until } from './page.js';
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { h, render as mount } from 'preact';

const { ClipEditor } = await import('../src/voice/clipeditor.jsx');
const { ManageSoundboard } = await import('../src/voice/soundboard.jsx');
const { CANT_PLAY, NO_ENCODER, OUT_OF_MEMORY, SILENT, fileTooLong } = await import('../src/voice/soundboard.js');

const RATE = 48000;
// tone is the fake decoder's sample i of channel c.
const tone = (c, i) => Math.fround(0.5 * Math.sin((2 * Math.PI * (440 + 220 * c) * i) / RATE));

// The browser's parts the editor goes through, which Node lacks. The
// decoder reads a file's words: its seconds and channels of tone, or
// silence, or how it fails; one over ten minutes has samples no test may
// read. An <audio> element says the length metadata.duration holds, or
// fails to read it while that's null.
const decodes = [];
globalThis.OfflineAudioContext = class {
    async decodeAudioData(data) {
        const spec = JSON.parse(new TextDecoder().decode(data));
        decodes.push(spec);
        if (spec.fails === 'decode') throw new DOMException('Unable to decode audio data', 'EncodingError');
        if (spec.fails === 'memory') throw new RangeError('Array buffer allocation failed');
        const length = Math.round(spec.seconds * RATE);
        if (spec.seconds > 600) return { length, numberOfChannels: 2, getChannelData: () => assert.fail('read the samples of a file too long') };
        const channels = Array.from({ length: spec.channels || 1 }, (_, c) => Float32Array.from({ length }, (_, i) => (spec.silent ? 0 : tone(c, i))));
        return { length, numberOfChannels: channels.length, getChannelData: (c) => channels[c] };
    }
};
const metadata = { duration: null };
globalThis.Audio = class {
    removeAttribute() {}

    load() {}

    set src(url) {
        setTimeout(() => {
            if (metadata.duration === null) this.onerror?.();
            else {
                this.duration = metadata.duration;
                this.onloadedmetadata?.();
            }
        }, 0);
    }
};
// An encoder that makes a packet of 20 ms for each 20 ms it's given, and
// one more as it's flushed.
const packet = { byteLength: 3, copyTo: (p) => p.set([0xfc, 0xff, 0xfe]) };
class Encoder {
    static async isConfigSupported() {
        return { supported: true };
    }

    constructor({ output }) {
        this.output = output;
    }

    configure() {}

    encode(data) {
        for (let i = 0; i < Math.ceil(data.numberOfFrames / 960); i++) this.output(packet);
    }

    async flush() {
        this.output(packet);
    }

    close() {}
}
globalThis.AudioEncoder = Encoder;
globalThis.AudioData = class {
    constructor(init) {
        Object.assign(this, init);
    }

    close() {}
};
// A context whose clock is the wall's, keeping what it was asked to play.
const contexts = [];
globalThis.AudioContext = class {
    constructor(options) {
        Object.assign(this, { options, closed: false, played: [], born: Date.now(), destination: {} });
        contexts.push(this);
    }

    get currentTime() {
        return (Date.now() - this.born) / 1000;
    }

    resume() {
        return Promise.resolve();
    }

    createBuffer(count, length, sampleRate) {
        const data = Array.from({ length: count }, () => new Float32Array(length));
        return { length, sampleRate, data, copyToChannel: (c, i) => data[i].set(c) };
    }

    createBufferSource() {
        const ctx = this;
        return {
            connect() {},
            start(when) {
                ctx.played.push({ when, buffer: this.buffer });
            },
            stop() {},
        };
    }

    close() {
        this.closed = true;
        return Promise.resolve();
    }
};
// The request an upload goes in.
globalThis.XMLHttpRequest = class {
    upload = {};
    open(method, url) {
        Object.assign(this, { method, url });
    }

    setRequestHeader() {}

    send() {
        asked.push(`${this.method} ${this.url}`);
        const finish = () => {
            this.status = 200;
            this.responseText = JSON.stringify({ id: '900' });
            this.onload();
            this.onloadend();
        };
        if (uploads.held) uploads.held.push(finish);
        else setTimeout(finish, 0);
    }

    abort() {}
};
// An upload finishes at once, or waits in held for its test to finish it.
const uploads = { held: null };
// The document's key listeners, with whether each hears a key first.
const keys = [];
document.addEventListener = (type, fn, first) => type === 'keydown' && keys.push({ fn, first: first === true });
document.removeEventListener = (type, fn) => {
    const i = keys.findIndex((k) => k.fn === fn);
    if (i >= 0) keys.splice(i, 1);
};

const root = document.createElement('div');
after(() => mount(null, root));

// What the editor shows, as text and yes or no: an element never goes to
// an assertion, which would print the whole page on failing.
const editor = () => root.find(has('data-clip-editor'));
const shows = () => {
    const e = editor();
    return e && { length: e.attributes['data-length-ms'], max: e.attributes['data-max-ms'], selection: e.attributes['data-selection'] };
};
const control = (name) => editor()?.find(has('data-clip-action', name));
const on = (node) => !!node && node.attributes.disabled === undefined;
const field = (which) => editor().find(has(`data-clip-${which}`));
const value = (input) => String(input.value ?? input.attributes.value);
const add = () => editor().find((n) => n.localName === 'button' && n.attributes.type === 'submit');
const errors = () => findAll(root, has('data-notice', 'error')).map((n) => n.textContent).join(' | ');
const statuses = () => findAll(editor(), (n) => n.attributes?.role === 'status').map((n) => n.textContent);
const press = (node) => node.dispatch('click', { target: node, preventDefault() {} });
const sound = (spec, name = 'air_horn.wav') => new File([JSON.stringify(spec)], name, { type: 'audio/wav' });

// open shows the editor on a file of spec, and waits for it to have
// decoded it, or to have said why not.
async function open(spec, { longest = 1, onAdd = async () => {}, onClose = () => {} } = {}) {
    mount(null, root);
    await settle(20);
    mount(h(ClipEditor, { file: sound(spec), longest, onAdd, onClose }), root);
    await until(() => shows()?.length !== undefined || errors(), 'the editor, open on its file');
}

// The waveform 300 pixels wide from 10 pixels in, and a pointer on it.
function waveform() {
    const wave = editor().find((n) => n.localName === 'canvas' && 'data-clip-wave' in n.attributes);
    wave.getBoundingClientRect = () => ({ left: 10, top: 0, right: 310, bottom: 100, width: 300, height: 100 });
    const at = (x, id = 1, pointerType = 'mouse') => ({ pointerId: id, pointerType, button: 0, clientX: x, clientY: 50, preventDefault() {} });
    return {
        drag(from, to) {
            wave.dispatch('pointerdown', at(from));
            if (to !== from) wave.dispatch('PointerMove', at(to));
            wave.dispatch('pointerup', at(to));
        },
        wave,
        at,
    };
}

test("a file longer than the den's longest opens with Add off, and the fields select to the millisecond", async () => {
    metadata.duration = 3;
    await open({ seconds: 3, channels: 2 });
    assert.deepEqual(shows(), { length: '3000', max: '1000', selection: '' });
    assert.ok(findAll(root, (n) => n.attributes?.role === 'dialog').some((d) => d.find(has('data-clip-editor'))), 'in a dialog');
    assert.ok(!on(add()), "Add is off while what's left is too long");
    assert.equal(editor().find(has('data-clip-long')).textContent, "This sound lasts 3 s, and this den's sounds are at most 1 s.");
    assert.equal(value(editor().find((n) => n.attributes['aria-label'] === "The sound's name")), 'air horn', "the name is suggested from the file's");
    for (const a of ['keep', 'cut', 'mute', 'undo']) assert.ok(!on(control(a)), `${a} is off with nothing selected`);
    assert.ok(on(control('play')) && on(control('cancel')) && on(control('zoom-in')) && !on(control('zoom-out')));
    assert.ok(!on(editor().find(has('data-clip-volume'))));
    assert.deepEqual(statuses(), []);

    type(field('start'), '0.5');
    await until(() => shows().selection === '500-3000', 'a start typed, to the end');
    type(field('end'), '1.5');
    await until(() => shows().selection === '500-1500', 'an end typed');
    assert.equal(value(field('start')), '0.5');
    // A start typed past the end takes it along, and a time past what's
    // left stops at its end.
    type(field('start'), '2');
    await until(() => shows().selection === '2000-2000', 'a start past the end');
    type(field('end'), '9');
    await until(() => shows().selection === '2000-3000', 'an end past the end');
    // What's typed stays as typed until it's done, and what isn't a time selects nothing.
    type(field('start'), '1.2344');
    await until(() => shows().selection === '1234-3000', 'a time to the millisecond');
    assert.equal(value(field('start')), '1.2344');
    type(field('start'), '');
    await settle(10);
    assert.equal(shows().selection, '1234-3000');
    field('start').dispatch('change', { target: field('start') });
    await until(() => value(field('start')) === '1.234', 'the start, as taken');
    for (const a of ['keep', 'cut', 'mute']) assert.ok(on(control(a)), `${a} with a selection`);

    type(field('start'), '0.5');
    type(field('end'), '1.5');
    await until(() => shows().selection === '500-1500', 'a second selected');
    press(control('keep'));
    await until(() => shows().length === '1000', 'the second kept');
    assert.equal(shows().selection, '', 'Keep selects nothing');
    assert.ok(on(add()), 'Add is on once it fits');
    assert.ok(!editor().find(has('data-clip-long')));
    assert.match(editor().find(has('data-clip-length')).textContent, /1 s.*1 s/);
    press(control('undo'));
    await until(() => shows().length === '3000', 'the Keep undone');
    assert.equal(shows().selection, '500-1500', 'Undo brings the selection back');
    assert.ok(!on(add()) && !on(control('undo')));
    metadata.duration = null;
});

test("the waveform is drawn to the file's loudest as it opened, so a part turned up or down leaves the rest as tall as it was", async () => {
    // The editor measures its canvas as it's resized, and draws in the
    // canvas's own color.
    let measure = null;
    const [observer, styles] = [globalThis.ResizeObserver, globalThis.getComputedStyle];
    globalThis.ResizeObserver = class {
        constructor(fn) {
            measure = fn;
        }

        observe() {}

        disconnect() {}
    };
    globalThis.getComputedStyle = () => ({ color: '#000' });
    try {
        metadata.duration = 2;
        await open({ seconds: 2 }, { longest: 5 });
        const w = waveform();
        let columns = [];
        Object.assign(w.wave, { clientWidth: 300, clientHeight: 100 });
        w.wave.getContext = () => ({
            fillStyle: '',
            globalAlpha: 1,
            clearRect() {
                columns = [];
            },
            fillRect(x, y, width, height) {
                if (width === 1) columns[x] = { top: y, height };
            },
        });
        await until(() => measure, 'the editor watching its canvas');
        measure();
        await until(() => columns.length === 300, 'the waveform drawn');
        const [turned, left] = [columns[40], columns[250]];
        assert.ok(left.height > 90 && turned.height > 90, `the file fills the height as it opens: ${JSON.stringify([turned, left])}`);

        w.drag(10, 160);
        await until(() => shows().selection === '0-1000', 'the first second selected');
        const volume = () => editor().find(has('data-clip-volume'));
        type(volume(), '200');
        await until(() => columns[40]?.height > turned.height, 'the part turned up drawn taller');
        assert.deepEqual(columns[250], left, 'the rest is as tall as it was');
        type(volume(), '25');
        await until(() => columns[40]?.height < turned.height, 'the part turned down drawn shorter');
        assert.deepEqual(columns[250], left, 'and still is with the part turned down');
    } finally {
        globalThis.ResizeObserver = observer;
        globalThis.getComputedStyle = styles;
    }
});

test('a drag on the waveform selects, a press puts a point, and Cut, Mute, the volume and Undo do as they say', async () => {
    const added = [];
    let sending = null;
    await open({ seconds: 3 }, {
        onAdd: (prepared, name) => {
            added.push({ name, file: prepared.file.name, type: prepared.file.type, ms: prepared.ms });
            return new Promise((resolve, reject) => {
                sending = { resolve, reject };
            });
        },
    });
    const { drag } = waveform();
    // 300 pixels show the three seconds, so each pixel is 10 ms.
    drag(110, 210);
    await until(() => shows().selection === '1000-2000', 'a drag across the waveform');
    drag(160, 160);
    await until(() => shows().selection === '1500-1500', 'a point where it was pressed');
    assert.ok(!on(control('cut')), 'a point is nothing to cut');
    drag(260, 61);
    await until(() => shows().selection === '510-2500', 'a drag back the other way');
    drag(10, 309);
    await until(() => shows().selection === '0-2990', 'one to near the end');
    drag(410, -100);
    await until(() => shows().selection === '0-3000', 'one past both ends, held within');
    assert.ok(!on(control('keep')) && !on(control('cut')), 'with all of it selected, Keep and Cut have nothing to do');
    assert.ok(on(control('mute')));

    drag(110, 210);
    await until(() => shows().selection === '1000-2000', 'a second selected again');
    press(control('cut'));
    await until(() => shows().length === '2000', 'the second cut out');
    assert.equal(shows().selection, '1000-1000', 'a point where it was');

    // The waveform shows the two seconds left now, each pixel 6⅔ ms.
    drag(10, 85);
    await until(() => shows().selection === '0-500', 'the first half second');
    const volume = () => editor().find(has('data-clip-volume'));
    assert.equal(value(volume()), '100');
    press(control('mute'));
    await until(() => value(volume()) === '0', 'the half second muted');
    assert.equal(shows().length, '2000', 'Mute leaves the length');
    assert.equal(volume().attributes['aria-valuetext'], 'muted');
    type(volume(), '200');
    await until(() => value(volume()) === '200', 'turned up');
    type(volume(), '50');
    await until(() => value(volume()) === '50', 'and down');
    assert.equal(shows().length, '2000', 'a volume leaves the length');
    press(control('undo'));
    await until(() => value(volume()) === '0', 'one drag of the volume undone at once, back to muted');
    press(control('undo'));
    await until(() => value(volume()) === '100', 'the Mute undone');
    press(control('undo'));
    await until(() => shows().length === '3000', 'the Cut undone');
    assert.equal(shows().selection, '1000-2000');
    assert.ok(!on(control('undo')), 'back at the start');

    // Cut to fit, and Add.
    type(field('start'), '0');
    type(field('end'), '0.75');
    await until(() => shows().selection === '0-750', 'three quarters of a second');
    press(control('keep'));
    await until(() => on(add()), 'Add, on');
    const name = editor().find((n) => n.attributes['aria-label'] === "The sound's name");
    type(name, '  Big horn ');
    // A render comes between, as between a keypress and a click.
    await settle();
    submit(editor().find((n) => n.localName === 'form'));
    await until(() => statuses().includes('Sending it…'), 'the sound sent');
    assert.deepEqual(added, [{ name: 'Big horn', file: 'air_horn.ogg', type: 'audio/ogg', ms: 750 }]);
    assert.ok(!on(add()), 'Add waits while it sends');
    sending.reject(new Error('That name is taken.'));
    await until(() => errors() === 'That name is taken.', 'the den refusing it, in the editor');
    assert.deepEqual(statuses(), []);
    assert.ok(on(add()), 'and Add again');
});

test('the waveform zooms by its buttons, Ctrl and the wheel, and two fingers, and scrolls', async () => {
    await open({ seconds: 3 });
    const scroll = () => editor().find(has('data-clip-scroll'));
    assert.ok(!scroll(), 'all of it shows, with nothing to scroll');
    press(control('zoom-in'));
    await until(() => scroll(), 'zoomed in');
    assert.ok(on(control('zoom-out')));
    assert.equal(value(scroll()), '500', 'about the middle');
    press(control('zoom-out'));
    await until(() => !scroll(), 'all of it again');

    const { wave, at } = waveform();
    // Ctrl and the wheel, as a trackpad's pinch arrives, about the pointer at the start.
    let prevented = false;
    wave.dispatch('Wheel', { ctrlKey: true, deltaY: -400, deltaMode: 0, clientX: 10, preventDefault: () => (prevented = true) });
    await until(() => scroll(), 'zoomed by the wheel');
    assert.ok(prevented, 'the page itself is not zoomed');
    assert.equal(value(scroll()), '0', 'about the pointer, at the start');
    // A sideways scroll moves it, and the wheel alone leaves it to the dialog.
    wave.dispatch('Wheel', { deltaX: 150, deltaY: 0, deltaMode: 0, clientX: 160, preventDefault() {} });
    await until(() => value(scroll()) !== '0', 'scrolled sideways');
    const scrolled = value(scroll());
    prevented = false;
    wave.dispatch('Wheel', { deltaY: 100, deltaMode: 0, clientX: 160, preventDefault: () => (prevented = true) });
    await settle(10);
    assert.ok(!prevented && value(scroll()) === scrolled);
    type(scroll(), '1000');
    await until(() => value(scroll()) === '1000', 'scrolled to the end by the slider');
    for (let i = 0; i < 12 && on(control('zoom-out')); i++) {
        press(control('zoom-out'));
        await settle(5);
    }
    await until(() => !scroll(), 'all of it again');

    // Two fingers: one at 60 and one at 160 spread to 260, so the view
    // halves, the time under their middle at its start, a second in,
    // staying under their middle.
    const before = shows().selection;
    wave.dispatch('pointerdown', at(60, 1, 'touch'));
    wave.dispatch('pointerdown', at(160, 2, 'touch'));
    wave.dispatch('PointerMove', at(260, 2, 'touch'));
    wave.dispatch('pointerup', at(60, 1, 'touch'));
    wave.dispatch('pointerup', at(260, 2, 'touch'));
    await until(() => scroll(), 'zoomed by two fingers');
    assert.equal(value(scroll()), '167');
    assert.equal(shows().selection, before, 'a pinch selects nothing');
    // As many presses as it takes reach the closest zoom, 20 ms.
    for (let i = 0; i < 20 && on(control('zoom-in')); i++) {
        press(control('zoom-in'));
        await settle(5);
    }
    assert.ok(!on(control('zoom-in')), 'Zoom in stops at its closest');
});

test('Play plays what is left of the selection, stops as it is pressed again or ends, and closes as the editor does', async () => {
    await open({ seconds: 3 });
    type(field('start'), '0.5');
    type(field('end'), '1.5');
    await until(() => shows().selection === '500-1500', 'a second selected');
    press(control('play'));
    await until(() => control('play').attributes['aria-pressed'] === 'true', 'playing');
    assert.equal(control('play').textContent, 'Stop');
    const ctx = contexts.at(-1);
    assert.equal(ctx.options.sampleRate, RATE);
    assert.deepEqual(ctx.played.map((p) => p.buffer.length), [RATE / 2, RATE / 2], 'a half second at a time');
    assert.deepEqual([ctx.played[0].buffer.data[0][0], ctx.played[1].buffer.data[0][10]], [tone(0, RATE / 2), tone(0, RATE + 10)], 'from where the selection starts');
    assert.ok(ctx.played[1].when > ctx.played[0].when, 'one after the other');
    press(control('play'));
    await until(() => control('play').attributes['aria-pressed'] === 'false', 'stopped');
    assert.ok(ctx.closed, 'its context closed');

    // A muted selection plays silence; a point plays on from it.
    press(control('mute'));
    await until(() => on(control('undo')), 'muted');
    press(control('play'));
    await until(() => contexts.at(-1).played.length, 'playing the muted second');
    assert.ok(contexts.at(-1).played.every((p) => p.buffer.data[0].every((v) => v === 0)));
    // An edit stops what plays.
    press(control('undo'));
    await until(() => contexts.at(-1).closed, 'stopped by the edit');
    type(field('start'), '2.9');
    type(field('end'), '2.9');
    await until(() => shows().selection === '2900-2900', 'a point near the end');
    press(control('play'));
    await until(() => control('play').attributes['aria-pressed'] === 'true', 'playing on from the point');
    assert.equal(contexts.at(-1).played.reduce((n, p) => n + p.buffer.length, 0), RATE / 10, 'the tenth of a second left');
    await until(() => control('play').attributes['aria-pressed'] === 'false', 'ended by itself');
    assert.ok(contexts.at(-1).closed);

    press(control('play'));
    await until(() => control('play').attributes['aria-pressed'] === 'true', 'playing again');
    mount(null, root);
    await settle(10);
    assert.ok(contexts.at(-1).closed, 'closed as the editor closed');
});

test('the view turns a page as what plays runs past its edge, and leaves a member who scrolled away where they are', async () => {
    await open({ seconds: 3 });
    const scroll = () => editor().find(has('data-clip-scroll'));
    type(field('start'), '0');
    type(field('end'), '0');
    await until(() => shows().selection === '0-0', 'a point at the start');
    // Zoomed in about the point to the closest, 20 ms from the start.
    for (let i = 0; i < 20 && on(control('zoom-in')); i++) {
        press(control('zoom-in'));
        await settle(5);
    }
    assert.equal(value(scroll()), '0');
    press(control('play'));
    await until(() => value(scroll()) !== '0', 'the view following the mark');
    type(scroll(), '0');
    await until(() => value(scroll()) === '0', 'scrolled back to the start');
    await settle(100);
    assert.equal(value(scroll()), '0', 'the view stays where the member put it');
    press(control('play'));
    await until(() => control('play').attributes['aria-pressed'] === 'false', 'stopped');
});

test('Cancel closes the editor', async () => {
    let closed = 0;
    await open({ seconds: 1 }, { onClose: () => closed++ });
    press(control('cancel'));
    assert.equal(closed, 1);
});

test("a file over ten minutes, one the browser can't decode or runs out of memory for, a silent one, and no encoder each say so", async () => {
    const refused = async (spec, said) => {
        await open(spec);
        assert.equal(errors(), said, JSON.stringify(spec));
        assert.equal(shows().length, undefined, 'nothing decoded to show');
        assert.ok(!on(add()) && on(control('cancel')));
        assert.ok(!control('play'), 'no controls for nothing');
    };
    // The length the file's metadata gives refuses it before it's decoded.
    metadata.duration = 601;
    const seen = decodes.length;
    await refused({ seconds: 601 }, fileTooLong(601000));
    assert.equal(decodes.length, seen, 'never decoded');
    // A file whose metadata says nothing is decoded and then refused, its samples unread.
    metadata.duration = null;
    await refused({ seconds: 601 }, fileTooLong(601000));
    assert.equal(decodes.length, seen + 1);
    await refused({ seconds: 2, fails: 'decode' }, CANT_PLAY);
    await refused({ seconds: 2, fails: 'memory' }, OUT_OF_MEMORY);
    await refused({ seconds: 2, silent: true }, SILENT);
    delete globalThis.AudioEncoder;
    try {
        await refused({ seconds: 2 }, NO_ENCODER);
    } finally {
        globalThis.AudioEncoder = Encoder;
    }
    // Ten minutes exactly by its metadata opens: only its decoding says more.
    metadata.duration = 600;
    await open({ seconds: 0.5 });
    assert.equal(shows().length, '500');
    metadata.duration = null;
});

test("Manage's card keeps the picker alone, and the editor that opens on its file sends what's left", async () => {
    let loads = 0;
    Object.assign(answers, {
        'GET /api/dens/a/state': () => {
            loads++;
            return { members: [], sounds: [], sound_limits: { sounds: 5, longest: 10, wait: 5 } };
        },
        'POST /api/dens/a/soundboard': { id: '7' },
    });
    mount(null, root);
    await settle(20);
    mount(h(ManageSoundboard, { denID: 'a' }), root);
    const card = () => root.find(has('data-add-sound'));
    await until(card, "the card for a sound's file");
    const input = card().find((n) => n.localName === 'input');
    assert.deepEqual([input.attributes.type, input.attributes['aria-label']], ['file', "The sound's file"]);
    assert.equal(findAll(card(), (n) => n.localName === 'input').length, 1, 'no name in the card');
    assert.ok(!card().find((n) => n.attributes.type === 'submit'), 'and no Add');
    assert.ok(!editor());

    input.files = [sound({ seconds: 2 }, 'Big_Bell.mp3')];
    input.dispatch('change', { target: input });
    await until(() => shows()?.length === '2000', 'the editor, open on the file');
    assert.ok(!card().find(has('data-clip-editor')), 'the editor stands apart from the card');
    assert.equal(value(editor().find((n) => n.attributes['aria-label'] === "The sound's name")), 'Big Bell');
    submit(editor().find((n) => n.localName === 'form'));
    await until(() => !editor(), 'the editor closed once the sound is added');
    assert.ok(asked.some((k) => k.startsWith('POST /api/dens/a/uploads')), 'the prepared file uploaded');
    assert.deepEqual(sent['POST /api/dens/a/soundboard'], { name: 'Big Bell', upload: '900' });
    await until(() => loads >= 2, "the den's sounds read again");

    // Cancel forgets the file.
    input.files = [sound({ seconds: 2 }, 'other.wav')];
    input.dispatch('change', { target: input });
    await until(() => shows()?.length === '2000', 'the editor, open again');
    press(control('cancel'));
    await until(() => !editor(), 'the editor closed');
    assert.ok(!card().find(has('data-picked')), 'the file forgotten');
});

test('a sound whose editor closed while it was prepared or went up is not added, and its upload is freed', async () => {
    Object.assign(answers, {
        'GET /api/dens/a/state': { members: [], sounds: [], sound_limits: { sounds: 5, longest: 10, wait: 5 } },
        'POST /api/dens/a/soundboard': { id: '7' },
        'DELETE /api/dens/a/uploads/900': {},
    });
    mount(null, root);
    await settle(20);
    mount(h(ManageSoundboard, { denID: 'a' }), root);
    const card = () => root.find(has('data-add-sound'));
    await until(card, "the card for a sound's file");
    const input = card().find((n) => n.localName === 'input');
    const pick = async (name) => {
        input.files = [sound({ seconds: 2 }, name)];
        input.dispatch('change', { target: input });
        await until(() => shows()?.length === '2000', 'the editor, open on the file');
    };
    const posted = () => asked.filter((k) => k === 'POST /api/dens/a/soundboard').length;
    const went = () => asked.filter((k) => k.startsWith('POST /api/dens/a/uploads')).length;
    const before = { posted: posted(), went: went() };

    // Cancel while the sound is prepared: nothing goes up.
    await pick('first.wav');
    submit(editor().find((n) => n.localName === 'form'));
    press(control('cancel'));
    await until(() => !editor(), 'the editor closed');
    await settle(50);
    assert.deepEqual([went() - before.went, posted() - before.posted], [0, 0], 'nothing uploaded or added');

    // Closed while it goes up: the upload is freed, nothing is added, and
    // the editor opened since, on another file, stays open.
    uploads.held = [];
    try {
        await pick('second.wav');
        submit(editor().find((n) => n.localName === 'form'));
        await until(() => uploads.held.length === 1, 'the upload, under way');
        assert.deepEqual(statuses(), ['Sending it…']);
        press(control('cancel'));
        await until(() => !editor(), 'the editor closed');
        await pick('third.wav');
        uploads.held[0]();
        await until(() => asked.includes('DELETE /api/dens/a/uploads/900'), 'the upload freed');
        await settle(50);
        assert.equal(posted() - before.posted, 0, 'nothing added');
        assert.equal(shows()?.length, '2000', 'the editor opened since is still open');
        press(control('cancel'));
    } finally {
        uploads.held = null;
    }
});

test('Escape closes the editor alone, heard before the page hears it', async () => {
    let closed = 0;
    await open({ seconds: 1 }, { onClose: () => closed++ });
    const first = keys.filter((k) => k.first);
    assert.equal(first.length, 1, 'one listener that hears a key first');
    const key = (name) => {
        const e = { key: name, stopped: false, stopPropagation() { this.stopped = true; } };
        first[0].fn(e);
        return e.stopped;
    };
    assert.deepEqual([key('a'), closed], [false, 0], 'another key is left alone');
    assert.deepEqual([key('Escape'), closed], [true, 1]);
    mount(null, root);
    await settle(20);
    assert.equal(keys.filter((k) => k.first).length, 0, 'and it stops listening as it closes');
});


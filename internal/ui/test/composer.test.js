// The message box's height: its text's, wrapped lines too, from a
// line's up to half of its pane's room, past which it scrolls; how far
// PageUp moves the list; and the two lines a photo's or a video's chip
// carries, whatever its upload is doing.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { boxHeight } from '../src/chat/messages.jsx';
import { chipLines, pageOf } from '../src/chat/composer.jsx';

test("the message box takes its text's height, from a line's to half of its pane's room", () => {
    assert.equal(boxHeight(45, 800), 48, 'a line, or none, keeps the bar at 73 pixels');
    assert.equal(boxHeight(66, 800), 66, 'a second line, wrapped or broken');
    assert.equal(boxHeight(108.4, 800), 109, 'a line laid out at a fraction is never cut');
    assert.equal(boxHeight(900, 800), 400, 'half the pane, past which it scrolls');
    assert.equal(boxHeight(900, 801), 400);
    assert.equal(boxHeight(300, 360), 180, "less room where a phone's keyboard covers the pane");
    assert.equal(boxHeight(300, 60), 48, 'a line even in a pane too short for one');
});

test('PageUp and PageDown move the list most of its height, never nothing', () => {
    assert.equal(pageOf(690), 604, 'as a browser scrolls for the keys with the focus on the list');
    assert.equal(pageOf(0), 1);
});

// A photo on a draft, as drafts.js keeps one, and its versions once up.
const photo = (more = {}) => ({ key: 1, den: 'a', channel: '10', file: { name: 'a.jpg', type: 'image/jpeg' }, name: 'a.jpg', size: 3_000_000, send: 'smaller', progress: 0.5, ...more });
const versions = (sent, fits = true) => ({ sent, full: { fits }, smaller: { fits: true } });
const up = (sent, more = {}) => photo({ result: { id: 'u1', versions: versions(sent, more.fits ?? true) }, ...more });

test("a photo's chip offers its full size and Compare from the moment it's added, Compare off until there's a copy", () => {
    assert.deepEqual(chipLines(photo(), {}), { full: { to: 'full', disabled: false }, compare: { disabled: true } });
    assert.deepEqual(chipLines(photo({ progress: 1, following: { stage: 'copying', done: 0.4 } }), { file_size: 25_000_000 }),
        { full: { to: 'full', disabled: false }, compare: { disabled: true } }, "while a video's copy is made");
    assert.deepEqual(chipLines(up('smaller'), {}), { full: { to: 'full', disabled: false }, compare: { disabled: false } }, 'and once its copy is up');
});

test('the first line turns to Send smaller once full size is what goes, and is off while a press could do nothing', () => {
    assert.deepEqual(chipLines(up('full'), {}).full, { to: 'smaller', disabled: false });
    assert.deepEqual(chipLines(photo({ wantsFull: true }), {}).full, { to: 'smaller', disabled: false }, 'a wish the service has not heard can be taken back');
    assert.deepEqual(chipLines(photo({ wantsFull: true, askedFull: true }), {}).full, { to: 'smaller', disabled: true }, 'one it heard cannot');
    assert.deepEqual(chipLines(photo({ send: 'full' }), {}).full, { to: 'smaller', disabled: true }, 'full size by the setting, on its way up');
    assert.deepEqual(chipLines(up('smaller', { switching: true, switchTo: 'full' }), {}), { full: { to: 'smaller', disabled: true }, compare: { disabled: false } },
        'a switch under way reads as where it goes');
    assert.deepEqual(chipLines(up('full', { switching: true, switchTo: 'smaller' }), {}).full, { to: 'full', disabled: true });
    assert.deepEqual(chipLines(photo({ result: { id: 'u1' } }), {}), { full: { to: 'smaller', disabled: true }, compare: { disabled: true } },
        'up with no copy, both stay, off');
});

test("a file whose full size the den won't take has Compare alone, and a file that gets no copy has neither line", () => {
    assert.deepEqual(chipLines(photo({ size: 30_000_000 }), { file_size: 25_000_000 }), { full: null, compare: { disabled: true } }, 'by its size, until the service says');
    assert.deepEqual(chipLines(up('smaller', { fits: false }), { file_size: 25_000_000 }), { full: null, compare: { disabled: false } });
    assert.deepEqual(chipLines(up('smaller', { size: 30_000_000 }), { file_size: 25_000_000 }).full, { to: 'full', disabled: false }, "the service's word over the file's size");
    assert.equal(chipLines(photo({ file: { name: 'notes.pdf', type: 'application/pdf' } }), {}), null);
    assert.equal(chipLines(photo({ file: { name: 'party.gif', type: 'image/gif' } }), {}), null, 'a GIF goes as it is');
    assert.equal(chipLines(photo({ error: 'This file is larger than this den allows (25 MB).' }), {}), null);
    assert.deepEqual(chipLines(photo({ file: { name: 'IMG_0001.HEIC', type: '' } }), {}).full, { to: 'full', disabled: false }, "a photo the browser gave no type, by its name");
});

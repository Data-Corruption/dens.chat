import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DRAWER, GAP, ROW, ROW_ROOM, paneLayout, readMembersShown, shownCall } from '../src/voice/pane.js';

// fits says a layout's tiles fit width by height without scrolling.
function fits({ tiles }, count, width, height) {
    const rows = Math.ceil(count / tiles.cols);
    return tiles.cols * tiles.w + (tiles.cols - 1) * GAP <= width && rows * tiles.h + (rows - 1) * GAP <= height;
}

// The pane's room in a window of 1280 by 800: the channel list's 256
// pixels, the pane's padding, its header and its foot, and a notice
// above it; and at a phone's 390 by 844.
const DESKTOP = { w: 1280 - 256 - 16, h: 800 - 49 - 72 - 16 - 64 };
const PHONE = { w: 390 - 16, h: 844 - 49 - 72 - 16 };

test("a call of 15 fits a desktop's window without scrolling, and a phone's too", () => {
    for (const room of [DESKTOP, PHONE]) {
        const l = paneLayout(15, 0, room.w, room.h);
        assert.equal(l.stage, null);
        assert.ok(fits(l, 15, room.w, room.h), JSON.stringify({ room, l }));
        assert.ok(l.tiles.w >= 96, 'tiles a finger and a name fit');
    }
});

test("one member's tile and two members' grow no wider than a tile's most, side by side", () => {
    const one = paneLayout(1, 0, DESKTOP.w, DESKTOP.h);
    assert.deepEqual(one.tiles, { row: false, cols: 1, w: 320, h: 240 });
    const two = paneLayout(2, 0, DESKTOP.w, DESKTOP.h);
    assert.equal(two.tiles.cols, 2);
    assert.equal(two.tiles.w, 320);
    // On a phone, two stand one above the other.
    const phone = paneLayout(2, 0, PHONE.w, PHONE.h);
    assert.ok(fits(phone, 2, PHONE.w, PHONE.h));
});

test('a watched share takes the stage, the tiles a row under it, and two shares stand side by side', () => {
    const one = paneLayout(3, 1, DESKTOP.w, DESKTOP.h);
    assert.deepEqual({ cols: one.stage.cols, rows: one.stage.rows }, { cols: 1, rows: 1 });
    assert.equal(one.stage.height, DESKTOP.h - ROW_ROOM - GAP);
    assert.equal(one.tiles.row, true);
    assert.equal(one.tiles.h, ROW);
    const two = paneLayout(15, 2, DESKTOP.w, DESKTOP.h);
    assert.deepEqual({ cols: two.stage.cols, rows: two.stage.rows }, { cols: 2, rows: 1 });
    // A phone's pane is tall, so its two stand one above the other.
    const phone = paneLayout(3, 2, PHONE.w, PHONE.h);
    assert.deepEqual({ cols: phone.stage.cols, rows: phone.stage.rows }, { cols: 1, rows: 2 });
    // The members' row hidden, the stage takes its height too.
    const hidden = paneLayout(3, 1, DESKTOP.w, DESKTOP.h, false, false);
    assert.equal(hidden.stage.height, DESKTOP.h);
    assert.equal(hidden.tiles.hidden, true);
    assert.equal(one.tiles.hidden, false);
});

test("the room's player takes the stage as a share does, its queue's panel on the right, which leaves a narrow pane most of its width", () => {
    const alone = paneLayout(4, 1, DESKTOP.w, DESKTOP.h, true);
    assert.deepEqual({ cols: alone.stage.cols, rows: alone.stage.rows, drawer: alone.stage.drawer }, { cols: 1, rows: 1, drawer: DRAWER });
    assert.equal(alone.stage.height, DESKTOP.h - ROW_ROOM - GAP);
    // Beside a share, the two stand side by side in what the panel leaves.
    const shared = paneLayout(4, 2, DESKTOP.w, DESKTOP.h, true);
    assert.deepEqual({ cols: shared.stage.cols, rows: shared.stage.rows }, { cols: 2, rows: 1 });
    const narrow = paneLayout(4, 1, 500, 400, true);
    assert.equal(narrow.stage.drawer, 200);
    // On the phone layout the panel is a sheet, and takes nothing.
    assert.equal(paneLayout(4, 1, PHONE.w, PHONE.h, false).stage.drawer, 0);
    assert.equal(paneLayout(4, 0, DESKTOP.w, DESKTOP.h, true).stage, null, 'no stage, no drawer');
});

test('a pane too small for its tiles fits as many across as it can, and scrolls', () => {
    const l = paneLayout(15, 0, 300, 200);
    assert.equal(l.tiles.cols, 2);
    assert.ok(l.tiles.w >= 96);
    assert.deepEqual(paneLayout(0, 0, 300, 200).tiles, { row: false, cols: 1, w: 0, h: 0 });
});

test("the call's window draws the den and channel it last had while the store has none for that call, and the store's once it's back or the call moves", () => {
    const lounge = { id: '5', kind: 'voice', name: 'Lounge' };
    const games = { id: '6', kind: 'voice', name: 'Games' };
    const view = { channels: [{ id: '4', kind: 'text', name: 'general' }, lounge, games] };
    const call = { den: 'd1', channel: '5' };
    assert.equal(shownCall(null, null, call), null, 'nothing yet to draw');
    const first = shownCall(null, view, call);
    assert.deepEqual(first, { view, channel: lounge, den: 'd1' });
    assert.equal(shownCall(first, null, call), first, "the den gone from the store, as one forgotten while the call's held");
    assert.equal(shownCall(first, { channels: [] }, call), first, 'the channel gone from it');
    const back = { channels: [lounge] };
    assert.deepEqual(shownCall(first, back, call), { view: back, channel: lounge, den: 'd1' }, 'back in the store');
    assert.deepEqual(shownCall(first, view, { den: 'd1', channel: '6' }), { view, channel: games, den: 'd1' }, 'a move');
    assert.equal(shownCall(first, view, { den: 'd1', channel: '7' }), null, "a move to a channel the store doesn't have yet draws nothing of the last");
    assert.equal(shownCall(first, null, { den: 'd2', channel: '5' }), null, "another den's call the store doesn't have draws nothing of this one's");
    assert.equal(shownCall(null, view, { den: 'd1', channel: '4' }), null, "a text channel is no call's");
    assert.equal(shownCall(first, view, null), null, 'no call, which closes the window');
});

test("the members' row shows until the member hides it, which alone is kept", () => {
    assert.equal(readMembersShown(null), true);
    assert.equal(readMembersShown('0'), false);
    for (const other of ['', '1', 'false', 'off', 'null', ' 0']) assert.equal(readMembersShown(other), true, JSON.stringify(other));
});

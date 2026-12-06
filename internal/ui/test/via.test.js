// The den a conversation's next message goes through: where the box
// starts, what moves it, and what never does.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AHEAD } from '../src/chat/threads.js';
import { mayReply, viaArrived, viaEmptied, viaJoined, viaPicked, viaReplied, viaSends, viaStart, viaThreads } from '../src/chat/via.js';

const NOW = 1_000_000;
const A = { den: 'a', channel: { id: '1' }, lastAt: 1000 };
const B = { den: 'b', channel: { id: '2' }, lastAt: 2000 };
const C = { den: 'c', channel: { id: '3' }, lastAt: 0 };
const both = [A, B];
const at = (t, picked = false, stranded = false) => ({ den: t.den, channel: t.channel.id, picked, stranded });

test('the box starts at the den the newest message came through', () => {
    assert.deepEqual(viaStart(both, 'a', NOW), at(B));
    assert.equal(viaStart([{ ...A, lastAt: 3000 }, B], 'b', NOW).den, 'a');
    assert.equal(viaStart([{ ...A, lastAt: 2000 }, B], 'b', NOW).den, 'a', "a tie goes to the first, by the dens' order");
    assert.equal(viaStart([{ den: 'a' }, C], 'c', NOW).den, 'c', "with no time to go by, the address's den");
    assert.equal(viaStart([{ den: 'a' }, C], 'x', NOW).den, 'a');
    assert.deepEqual(viaStart([], 'a', NOW), { den: '', channel: '', picked: false, stranded: false }, 'no thread, no den');
    assert.equal(viaStart([A], 'a', NOW).den, 'a');
    assert.equal(viaSends(viaStart(both, 'a', NOW)), true);
});

test("a den whose clock runs far ahead doesn't take the start", () => {
    assert.equal(viaStart([A, { den: 'b', lastAt: NOW + AHEAD + 1 }], 'a', NOW).den, 'a');
    assert.equal(viaStart([A, { den: 'b', lastAt: NOW + AHEAD }], 'a', NOW).den, 'b', 'a few minutes ahead still counts');
    assert.equal(viaStart([{ den: 'a', lastAt: NOW * 9 }, { den: 'b', lastAt: NOW * 8 }], 'b', NOW).den, 'b', 'with none sane, the address');
});

test('an empty box follows the den of each message that arrives, until the member picks', () => {
    let via = viaStart(both, 'a', NOW);
    via = viaArrived(via, 'a', both, false);
    assert.deepEqual(via, at(A));
    assert.equal(viaArrived(via, 'a', both, false), via, 'its own den changes nothing');
    assert.equal(viaArrived(via, 'x', both, false), via, 'nor a den that is no part of the conversation');
    via = viaPicked(via, 'b', both, false);
    assert.deepEqual(via, at(B, true));
    assert.equal(viaArrived(via, 'a', both, false), via, 'a pick holds against what arrives');
});

test('nothing that arrives moves the box under what it holds', () => {
    const via = viaStart(both, 'a', NOW);
    assert.equal(viaArrived(via, 'a', both, true), via);
    assert.equal(via.den, 'b');
});

test("a pick moves the box, but not off a reply or files, which are their den's", () => {
    const via = viaStart(both, 'a', NOW);
    assert.equal(viaPicked(via, 'a', both, true), via, 'bound to its den');
    assert.deepEqual(viaPicked(via, 'b', both, true), at(B, true), 'its own den, picked');
    assert.equal(viaPicked(via, 'x', both, false), via, 'no den of the conversation');
    assert.deepEqual(viaPicked(via, 'a', both, false), at(A, true));
});

test("Reply goes to its message's den, and not while files hold the box to another", () => {
    const via = viaStart(both, 'a', NOW);
    assert.equal(mayReply(via, 'b', true), true, 'the box\'s own den, files or not');
    assert.equal(mayReply(via, 'a', false), true);
    assert.equal(mayReply(via, 'a', true), false);
    assert.equal(viaReplied(via, 'a', both, true), via);
    assert.equal(viaReplied(via, 'b', both, true), via, 'already there: no pick made');
    assert.deepEqual(viaReplied(via, 'a', both, false), at(A, true));
    assert.equal(viaReplied(via, 'x', both, false), via);
});

test('a den that goes offline, stops taking messages or changes its state moves nothing', () => {
    // The threads stay the conversation's whatever their dens' states: no
    // rule here hears of a state, so only people and a click move the box.
    const via = viaStart(both, 'a', NOW);
    assert.equal(viaThreads(via, [A, { ...B, lastAt: 0 }], 'a', false, NOW), via);
    assert.equal(viaThreads(via, [{ ...A, lastAt: 9000 }, B], 'a', false, NOW), via, 'nor a newer time alone: only a message that arrives');
});

test('a den that joins starts an empty box the member never aimed again, and no other', () => {
    const via = viaStart([A], 'a', NOW);
    assert.equal(viaThreads(via, both, 'a', false, NOW), via, 'the threads changing alone moves nothing');
    assert.deepEqual(viaJoined(via, both, 'a', false, NOW), at(B), 'the newest message came through the den that joined');
    assert.equal(viaJoined(via, [A, { den: 'b', lastAt: 500 }], 'a', false, NOW), via, 'an older thread joins: the same box');
    assert.equal(viaJoined(via, both, 'a', true, NOW), via, 'not under what it holds');
    const picked = viaPicked(via, 'a', [A], false);
    assert.equal(viaJoined(picked, both, 'a', false, NOW), picked, 'nor off a pick');
    const stranded = viaThreads(viaStart(both, 'a', NOW), [A], 'a', true, NOW);
    assert.equal(viaJoined(stranded, [A, C], 'a', true, NOW), stranded, 'nor a stranded box');
    assert.equal(viaJoined(via, [A, { den: 'b', lastAt: NOW * 9 }], 'a', false, NOW), via, 'nor for a den whose clock runs far ahead');
});

test("a box whose den leaves starts again while it's empty, and is stranded, never moved, while it holds something", () => {
    const via = viaStart(both, 'a', NOW);
    assert.equal(via.den, 'b');
    assert.deepEqual(viaThreads(via, [A], 'a', false, NOW), at(A));
    assert.deepEqual(viaThreads(viaPicked(via, 'b', both, false), [A], 'a', false, NOW), at(A),
        'the pick went with its den');
    const stranded = viaThreads(via, [A], 'a', true, NOW);
    assert.deepEqual(stranded, at(B, false, true));
    assert.equal(viaSends(stranded), false, 'nothing sends');
    assert.equal(viaThreads(stranded, [A], 'a', true, NOW), stranded);
    assert.equal(viaArrived(stranded, 'a', [A], false), stranded, 'a message that arrives moves nothing');
    assert.equal(mayReply(stranded, 'a', false), false, 'the member picks a den first');
    assert.equal(viaReplied(stranded, 'a', [A], false), stranded);
});

test("a stranded box moves by the member's pick alone, or once it's empty, and a den that comes back ends it", () => {
    const stranded = viaThreads(viaStart(both, 'a', NOW), [A, C], 'a', true, NOW);
    assert.equal(stranded.stranded, true);
    assert.deepEqual(viaPicked(stranded, 'c', [A, C], true), at(C, true), 'bound or not: what it held is dropped by the pane');
    assert.equal(viaPicked(stranded, 'b', [A, C], false), stranded, 'not the den that left');
    assert.deepEqual(viaEmptied(stranded, [A, C], 'c', NOW), at(A));
    assert.deepEqual(viaThreads(stranded, both, 'a', true, NOW), at(B));
    const via = viaStart(both, 'a', NOW);
    assert.equal(viaEmptied(via, both, 'a', NOW), via, 'an empty box that was never stranded stays');
});

test("a den that comes back on another channel is a thread that left: the box isn't kept there, nor a stranded one freed", () => {
    const B2 = { ...B, channel: { id: '9' } };
    const via = viaStart(both, 'a', NOW);
    assert.deepEqual(via, at(B));
    assert.deepEqual(viaThreads(via, [A, B2], 'a', false, NOW), at(B2), 'empty, it starts again, here at the same den\'s new thread');
    const stranded = viaThreads(via, [A, B2], 'a', true, NOW);
    assert.deepEqual(stranded, at(B, false, true), 'holding something for the channel that went, it is stranded');
    assert.equal(viaSends(stranded), false);
    assert.equal(viaThreads(stranded, [A, B2], 'a', true, NOW), stranded, 'and stays so while its den is there on the other channel');
    assert.deepEqual(viaPicked(stranded, 'b', [A, B2], true), at(B2, true), 'until the member picks, that den among the rest');
    assert.deepEqual(viaThreads(stranded, both, 'a', true, NOW), at(B), 'or its own thread comes back');
    assert.deepEqual(viaArrived(via, 'b', [A, B2], false), at(B2), "an empty box follows a message to its den's thread as it is now");
    assert.equal(viaArrived(via, 'b', [A, B2], true), via);
});

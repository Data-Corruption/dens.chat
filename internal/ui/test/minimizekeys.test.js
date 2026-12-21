// What the browser keeps of two choices, each read as nothing but what
// the page writes: the call timer's Effects, and the line on minimizing
// the player with the room in it, once it's dismissed for good.

import { kept } from './page.js';
import assert from 'node:assert/strict';
import { test } from 'node:test';

const { callEffects, callTimer, setCallEffects } = await import('../src/voice/calltimer.js');
const { minimizeNote, setMinimizeNote } = await import('../src/voice/minimize.js');

test("the call timer's Effects are on until turned off, kept apart from the timer, under the key they first had, and read anything else as on", () => {
    kept.clear();
    assert.equal(callEffects(), true, 'on in a browser that kept nothing');
    setCallEffects(false);
    assert.deepEqual([callEffects(), kept.get('DENS_CALL_FIREWORKS'), callTimer()], [false, 'off', true], 'the timer stays on');
    setCallEffects(true);
    assert.deepEqual([callEffects(), kept.has('DENS_CALL_FIREWORKS')], [true, false], 'on keeps nothing');
    for (const other of ['', 'on', 'OFF', 'false', '0', 'null', '{"off":true}']) {
        kept.set('DENS_CALL_FIREWORKS', other);
        assert.equal(callEffects(), true, `${JSON.stringify(other)} is not off`);
    }
    kept.clear();
});

test("the line on minimizing shows until it's dismissed for good, and reads anything else as shown", () => {
    kept.clear();
    assert.equal(minimizeNote(), true);
    setMinimizeNote(false);
    assert.deepEqual([minimizeNote(), kept.get('DENS_MINIMIZE_NOTE')], [false, 'off']);
    setMinimizeNote(true);
    assert.deepEqual([minimizeNote(), kept.has('DENS_MINIMIZE_NOTE')], [true, false]);
    for (const other of ['', 'on', 'OFF', 'false', '0', 'null']) {
        kept.set('DENS_MINIMIZE_NOTE', other);
        assert.equal(minimizeNote(), true, `${JSON.stringify(other)} is not dismissed`);
    }
    kept.clear();
});

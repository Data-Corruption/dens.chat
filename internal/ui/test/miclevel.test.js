// The member's own microphone in the call's controls: the mute button's
// fill, by what the processor reports and whether the call hears it; and
// when the page says they're muted as they talk.

import './page.js';
import assert from 'node:assert/strict';
import { test } from 'node:test';

const { HINT_SHOWN, HINT_WAIT, createHint, hintable, micFill } = await import('../src/voice/miclevel.js');

const call = { den: 'd1', channel: '5', status: 'connected', muted: false, deafened: false, away: false, pushed: false };
const denWith = (mine = {}) => ({ me: '1', calls: [{ channel_id: '5', members: [{ id: '1', ...mine }] }] });
const den = denWith();
const loud = { level: -20, speech: 0.9, open: true };

test('the fill is as high as the microphone is loud, sent while the gate is open and held back while it is shut', () => {
    const at = (level, open) => micFill({ call, den }, { level, speech: 0, open });
    assert.deepEqual(at(-15, true), { part: 1, sent: true });
    assert.deepEqual(at(0, true), { part: 1, sent: true });
    assert.deepEqual(at(-42.5, false), { part: 0.5, sent: false }, 'heard, and held back');
    assert.deepEqual(at(-100, false), { part: 0, sent: false });
    assert.deepEqual(at(-Infinity, false), { part: 0, sent: false }, 'silence');
    assert.deepEqual(at(NaN, false), { part: 0, sent: false });
});

test("what the call doesn't hear never shows as sent, and a muted member's shows nothing", () => {
    assert.deepEqual(micFill({ call: { ...call, muted: true }, den }, loud), { part: 0, sent: false });
    assert.equal(micFill({ call, den: denWith({ staff_muted: true }) }, loud).sent, false, 'muted by staff');
    for (const status of ['joining', 'connecting', 'reconnecting']) assert.equal(micFill({ call: { ...call, status }, den }, loud).sent, false, status);
    assert.deepEqual(micFill({ call: null, den: null }, loud), { part: 0, sent: false });
});

test("without the processor's reports the fill goes by the member's own ring", () => {
    assert.deepEqual(micFill({ call, den }, null, true), { part: 1, sent: true });
    assert.deepEqual(micFill({ call, den }, null, false), { part: 0, sent: false });
});

test('a member is told only while muted by their own toggle', () => {
    const muted = { ...call, muted: true };
    assert.equal(hintable({ call: muted, den }, 'voice'), true);
    assert.equal(hintable({ call, den }, 'voice'), false, 'not muted');
    assert.equal(hintable({ call: muted, den }, 'ptt'), false, 'push to talk');
    for (const state of ['deafened', 'away', 'pushed']) assert.equal(hintable({ call: { ...muted, [state]: true }, den }, 'voice'), false, state);
    assert.equal(hintable({ call: muted, den: denWith({ staff_muted: true }) }, 'voice'), false, 'by staff');
    assert.equal(hintable({ call: null, den: null }, 'voice'), false, 'no call');
});

test('the hint shows after a third of a second of speech, stands, then waits', () => {
    const hint = createHint();
    const speech = { level: -30, speech: 0.9 };
    const typing = { level: -20, speech: 0.1 };
    let now = 0;
    const hear = (report, n, may = true) => {
        let shows;
        for (let i = 0; i < n; i++) shows = hint.hear(report, may, now += 50);
        return shows;
    };
    assert.equal(hear(typing, 100), false, "typing isn't speech, however loud");
    assert.equal(hear(speech, 5), false);
    assert.equal(hear(typing, 5), false, 'a cough');
    assert.equal(hear(speech, 5), false);
    assert.equal(hear(speech, 1), true);
    assert.equal(hear(typing, HINT_SHOWN / 50 - 1), true, 'it stands, quiet or not');
    assert.equal(hear(speech, 1), false, 'and goes');
    assert.equal(hear(speech, (HINT_WAIT - HINT_SHOWN) / 50 - 2), false, 'talking on, it waits');
    assert.equal(hear(speech, 2), true, 'and shows again');
    assert.equal(hear(speech, 1, false), false, 'unmuted, it goes at once');
});

test('without noise suppression the hint goes by the level that rings', () => {
    const hint = createHint();
    for (let i = 1; i <= 20; i++) assert.equal(hint.hear({ level: -51, speech: -1 }, true, i * 50), false);
    let shows;
    for (let i = 21; i <= 26; i++) shows = hint.hear({ level: -40, speech: -1 }, true, i * 50);
    assert.equal(shows, true);
});

test('talk during the wait leaves nothing to show once the member is quiet', () => {
    const hint = createHint();
    const speech = { level: -30, speech: 0.9 };
    const quiet = { level: -70, speech: 0 };
    let now = 0;
    const hear = (report, n) => {
        let shown = 0;
        for (let i = 0; i < n; i++) shown += hint.hear(report, true, now += 50);
        return shown;
    };
    hear(speech, 6);
    hear(speech, (HINT_WAIT - 1000) / 50);
    assert.equal(hear(quiet, 10000 / 50), 0, 'quiet since a second before the wait ends');
});

test('muted again while the hint would still stand, it stays gone until the wait is over', () => {
    const hint = createHint();
    const speech = { level: -30, speech: 0.9 };
    let now = 0;
    let shows;
    for (let i = 0; i < 6; i++) shows = hint.hear(speech, true, now += 50);
    assert.equal(shows, true);
    assert.equal(hint.hear(speech, false, now += 50), false, 'unmuted');
    assert.equal(hint.hear({ level: -70, speech: 0 }, true, now += 50), false, 'muted again, and quiet');
});

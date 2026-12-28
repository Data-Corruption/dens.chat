// Rings while deafened, a switch in Voice: what a v1.19.0 browser kept of
// the voice settings reads as it did, with the switch off, and a write
// keeps it; and in an open call a deafened member's page lights the rings
// once the switch is on, at once, without joining again.

import { kept, settle } from './page.js';
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { h, render as mount } from 'preact';

// What a v1.19.0 browser kept: push to talk, with a release delay, and the
// sensitivity it had before.
const V1_19 = { mode: 'ptt', auto: false, threshold: -42, button: 'ptt', releaseDelay: 250 };
kept.set('DENS_VOICE', JSON.stringify(V1_19));

const { deafenedRings, readVoice, setVoice, voiceSettings } = await import('../src/voice/voice.js');
const { CallMembers, useCall } = await import('../src/voice/voice.jsx');

const settings = () => {
    const { keys, ...rest } = voiceSettings();
    return rest;
};

test("a v1.19.0 browser's voice settings read as they did, the rings off while deafened and the microphone's level shown, and a write keeps them", () => {
    assert.deepEqual(settings(), { ...V1_19, ringsDeafened: false, micLevel: true });
    const byVoice = { mode: 'voice', auto: true, threshold: -50, button: 'pushMute', releaseDelay: 0 };
    assert.deepEqual(readVoice(JSON.stringify(byVoice)), { ...byVoice, ringsDeafened: false, micLevel: true });

    setVoice({ ringsDeafened: true });
    assert.deepEqual(JSON.parse(kept.get('DENS_VOICE')), { ...V1_19, ringsDeafened: true, micLevel: true });
    assert.deepEqual(settings(), { ...V1_19, ringsDeafened: true, micLevel: true });
    assert.equal(deafenedRings(), true);
    setVoice({ ringsDeafened: false });
    assert.deepEqual(JSON.parse(kept.get('DENS_VOICE')), { ...V1_19, ringsDeafened: false, micLevel: true });
    assert.equal(deafenedRings(), false);
});

// The list's rows of a call the page is in, deafened, drawn again as the
// call tells its listeners, as the channel list draws them.
function Rows() {
    useCall();
    return h(CallMembers, {
        denID: 'd1', call: { channel_id: '5', members: [{ id: 'm1' }, { id: 'm2' }, { id: 'm3', muted: true }] },
        members: new Map([['m1', { id: 'm1', display_name: 'Ann' }], ['m2', { id: 'm2', display_name: 'Bob' }], ['m3', { id: 'm3', display_name: 'Cy' }]]),
        me: { id: 'm1' }, speaking: new Set(['m2', 'm3', 'self']), sounding: '', deafened: true, volumes: {}, inCall: true,
    });
}

test("in an open call, a deafened member's page lights the rings once they turn the switch on, and never a muted member's", async () => {
    const root = document.createElement('div');
    after(() => mount(null, root));
    mount(h(Rows), root);
    await settle(20);
    const lit = () => ['m1', 'm2', 'm3'].filter((id) => root.find((n) => n.attributes['data-call-member'] === id)
        .find((n) => /\bring-success\b/.test(n.attributes.class || '')));
    assert.deepEqual(lit(), [], 'deafened, no ring');
    setVoice({ ringsDeafened: true });
    await settle(20);
    assert.deepEqual(lit(), ['m1', 'm2'], "the member's own and who talks, but not the muted");
    setVoice({ ringsDeafened: false });
    await settle(20);
    assert.deepEqual(lit(), [], 'and off again, none');
});

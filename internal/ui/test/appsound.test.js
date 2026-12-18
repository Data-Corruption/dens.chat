// The frames of a share's sound socket, against the cases the service's
// tests read too (internal/platform/http/client/testdata/sharesound.json).
import assert from 'node:assert/strict';
import test from 'node:test';

import cases from '../../platform/http/client/testdata/sharesound.json';
import { MOST_APPS, SOUND_PATH, listFrame, pickFrame, readSoundFrame } from '../src/voice/appsound.js';

test("the page reads the service's frames", () => {
    for (const c of cases.service) assert.deepEqual(readSoundFrame(c.text), c.want, c.name);
});

test('the page writes its frames as the service reads them', () => {
    let built = 0;
    for (const c of cases.page) {
        if (!c.built) continue;
        built++;
        const frame = c.want.t === 'list' ? listFrame(c.want.on) : pickFrame(c.want.app);
        assert.deepEqual(JSON.parse(frame), JSON.parse(c.text), c.name);
    }
    assert.ok(built >= 5);
    assert.equal(pickFrame(undefined), '{"t":"pick","app":""}');
    assert.equal(pickFrame(5), '{"t":"pick","app":""}');
    assert.equal(listFrame(1), '{"t":"list","on":true}');
    assert.equal(SOUND_PATH, '/api/share/sound');
});

test('a list names no more apps than the service lists', () => {
    const apps = Array.from({ length: MOST_APPS + 8 }, (_, i) => `app ${i}`);
    assert.equal(readSoundFrame(JSON.stringify({ t: 'apps', apps })).apps.length, MOST_APPS);
});

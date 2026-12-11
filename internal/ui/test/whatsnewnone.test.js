// What's new for a build whose release the changelog lacks: the service
// names no current release, so no card opens and nothing is kept.

import { answers, kept } from './page.js';
import assert from 'node:assert/strict';
import { test } from 'node:test';

const { SEEN, takeNews } = await import('../src/core/whatsnew.js');

test('with no current release, a browser that knew Dens is shown no card, and nothing is kept', async () => {
    assert.ok(kept.size > 0, 'a browser that knew Dens');
    answers['GET /api/whatsnew'] = { current: '', releases: [{ version: 'v1.19.0', date: '2026-12-08', sections: [] }] };
    assert.equal(await takeNews(), false);
    assert.equal(kept.has(SEEN), false);
});

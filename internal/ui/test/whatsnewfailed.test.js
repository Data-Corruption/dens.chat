// What's new in a browser that was new to Dens when its first ask of the
// service failed: by its next load it keeps the link previews' answer, as
// a browser that knew Dens does, and the mark that it was new, so no card
// opens, and it keeps the release.

import { answers, kept } from './page.js';
import assert from 'node:assert/strict';
import { test } from 'node:test';

kept.clear();
kept.set('DENS_YOUTUBE', '1');
kept.set('DENS_STEAM', '1');
kept.set('DENS_SEEN_VERSION', '');
const { SEEN, takeNews } = await import('../src/core/whatsnew.js');

test('a browser marked new at its last load is shown no card, and keeps the release', async () => {
    answers['GET /api/whatsnew'] = { current: 'v1.20.0', releases: [{ version: 'v1.20.0', date: '2026-12-11', sections: [] }] };
    assert.equal(await takeNews(), false);
    assert.equal(kept.get(SEEN), 'v1.20.0');
    assert.equal(await takeNews(), false);
});

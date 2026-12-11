// What's new in a browser new to Dens: it has no update to be told of, so
// no card opens, and it keeps the release it passed over.

import { answers, kept } from './page.js';
import assert from 'node:assert/strict';
import { test } from 'node:test';

kept.clear();
const { SEEN, takeNews } = await import('../src/core/whatsnew.js');

test('a browser new to Dens whose ask fails keeps that it was new', async () => {
    assert.equal(await takeNews(), false);
    assert.equal(kept.get(SEEN), '', 'which its next load reads, the link previews\' keys being kept by then');
});

test('a browser new to Dens is shown no card, and keeps the release', async () => {
    answers['GET /api/whatsnew'] = { current: 'v1.20.0', releases: [{ version: 'v1.20.0', date: '2026-12-11', sections: [] }] };
    assert.equal(await takeNews(), false);
    assert.equal(kept.get(SEEN), 'v1.20.0');
    assert.equal(await takeNews(), false);
});

// The keys v1.23 has the browser keep: each read as nothing but what the
// page writes there, and anything else as what it starts as. The sizes',
// whose names v1.22 kept, are sizes.test.js's.

import './dom.js';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    DENS_COLORS, SIGN_D, SIGN_MESSAGE, SLOT_DENS, SLOT_FROM, SLOT_OWN, SLOT_THEME, SLOT_TO, readSlot, readTileCalls, setSlot, setTileCalls, slot, tileCalls,
} from '../src/appearance/rail.js';
import { underlinesLinks } from '../src/appearance/theme.js';
import { readShareMutes, shareMuted, withShareMute } from '../src/voice/share.js';

// What isn't JSON, or isn't the shape a key holds.
const JUNK = ['', 'null', 'true', '1', '"x"', '[]', '[1]', '{', '{"a":', 'undefined', 'NaN', '<script>'];

test("a share's mute is kept by den and sharer, as true alone, and one unmuted drops out", () => {
    let mutes = {};
    assert.equal(shareMuted(mutes, 'D', '7'), false);
    mutes = withShareMute(mutes, 'D', '7', true);
    mutes = withShareMute(mutes, 'E', '7', true);
    assert.deepEqual(mutes, { 'D:7': true, 'E:7': true });
    assert.equal(shareMuted(mutes, 'D', '7'), true);
    assert.equal(shareMuted(mutes, 'D', '8'), false, 'another sharer');
    assert.deepEqual(readShareMutes(JSON.stringify(mutes)), mutes, 'as kept');
    mutes = withShareMute(mutes, 'D', '7', false);
    assert.deepEqual(mutes, { 'E:7': true });
    assert.equal(shareMuted(mutes, 'D', '7'), false);
    assert.deepEqual(withShareMute(mutes, 'D', '9', false), mutes, 'unmuting one never muted changes nothing');

    for (const junk of JUNK) assert.deepEqual(readShareMutes(junk), {}, JSON.stringify(junk));
    assert.deepEqual(readShareMutes('{"D:1":true,"D:2":false,"D:3":1,"D:4":"true","D:5":null,"D:6":{"a":true},"D:7":[true]}'), { 'D:1': true }, 'true alone');
    // A name every object has is no mute, kept or not.
    assert.equal(shareMuted({}, 'constructor', ''), false);
    assert.equal(shareMuted(readShareMutes('{"__proto__":true,"constructor":true}'), 'toString', ''), false);
});

test("a den tile's calls show until the member turns them off, which alone is kept", () => {
    assert.equal(readTileCalls(null), true);
    assert.equal(readTileCalls('off'), false);
    for (const other of ['', 'on', 'Off', '0', 'false', 'null']) assert.equal(readTileCalls(other), true, JSON.stringify(other));
    const kept = new Map();
    const before = globalThis.localStorage;
    globalThis.localStorage = { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, String(v)), removeItem: (k) => kept.delete(k) };
    try {
        assert.equal(tileCalls(), true);
        setTileCalls(false);
        assert.deepEqual([...kept], [['DENS_TILE_CALLS', 'off']]);
        assert.equal(tileCalls(), false);
        setTileCalls(true);
        assert.equal(kept.size, 0, 'on is nothing kept');
        assert.equal(tileCalls(), true);
    } finally {
        globalThis.localStorage = before;
    }
});

test("the DMs slot's look starts as the theme's colours and the mark's D, and each part reads only as one of its own", () => {
    const first = { colors: SLOT_THEME, from: SLOT_FROM, to: SLOT_TO, sign: SIGN_D };
    assert.deepEqual(readSlot(null), first);
    for (const junk of JUNK) assert.deepEqual(readSlot(junk), first, JSON.stringify(junk));
    assert.deepEqual([SLOT_FROM, SLOT_TO], [DENS_COLORS[0], DENS_COLORS[2]], "the member's two start as the mark's ends");
    assert.deepEqual(readSlot('{"colors":"dens","sign":"message"}'), { ...first, colors: SLOT_DENS, sign: SIGN_MESSAGE });
    assert.deepEqual(readSlot('{"colors":"own","from":"#112233","to":"#aabbcc"}'), { colors: SLOT_OWN, from: '#112233', to: '#aabbcc', sign: SIGN_D });
    // A colour is #rrggbb in lower case, as the page writes it, and nothing
    // else reaches a style.
    for (const not of ['#ABCDEF', '#abc', 'red', 'rgb(1,2,3)', '#11223344', '#11223g', 'url(x)', '#112233;color:red', 7, null, {}, ['#112233']]) {
        assert.deepEqual(readSlot(JSON.stringify({ colors: 'own', from: not, to: not })), { ...first, colors: SLOT_OWN }, JSON.stringify(not));
    }
    for (const not of ['Theme', 'custom', '', 1, null, ['dens']]) assert.equal(readSlot(JSON.stringify({ colors: not })).colors, SLOT_THEME, JSON.stringify(not));
    for (const not of ['D', 'icon', '', 1, null]) assert.equal(readSlot(JSON.stringify({ sign: not })).sign, SIGN_D, JSON.stringify(not));
    assert.deepEqual(Object.keys(readSlot('{"colors":"dens","more":"x","__proto__":{"sign":"message"}}')), ['colors', 'from', 'to', 'sign'], 'and nothing more');

    const kept = new Map();
    const before = globalThis.localStorage;
    globalThis.localStorage = { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, String(v)), removeItem: (k) => kept.delete(k) };
    try {
        assert.deepEqual(slot(), first);
        setSlot({ colors: SLOT_OWN, to: '#00ff00' });
        assert.deepEqual(JSON.parse(kept.get('DENS_DMS_SLOT')), { colors: 'own', from: SLOT_FROM, to: '#00ff00', sign: 'd' });
        setSlot({ sign: SIGN_MESSAGE, from: 'red' });
        assert.deepEqual(slot(), { colors: SLOT_OWN, from: SLOT_FROM, to: '#00ff00', sign: SIGN_MESSAGE }, 'a part that is not one is left as it starts');
        assert.deepEqual([...kept.keys()], ['DENS_DMS_SLOT']);
    } finally {
        globalThis.localStorage = before;
    }
});

test("links are underlined where a theme's primary reads under 3 to 1 on its background", () => {
    assert.equal(underlinesLinks('#605dff', '#1d232a'), false, "Dark's, which reads");
    assert.equal(underlinesLinks('#422ad5', '#ffffff'), false, "Light's");
    assert.equal(underlinesLinks('#44ebd3', '#faf7f5'), true, "Cupcake's, about 1.4 to 1");
    assert.equal(underlinesLinks('#b8b8b8', '#ffffff'), true, "Wireframe's");
    assert.equal(underlinesLinks('#ffffff', '#ffffff'), true);
    assert.equal(underlinesLinks('', '#ffffff'), false, "a theme the page can't read is left as it was");
    assert.equal(underlinesLinks('#605dff', ''), false);
});

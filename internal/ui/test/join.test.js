// What someone pastes to add a den.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import addresses from '../../denproto/testdata/addresses.json';
import { readPasted } from '../src/core/join.js';

test('an invite is an invite, whatever space is around it', () => {
    assert.deepEqual(readPasted('  dens1:AbC-_123\n'), { kind: 'invite', value: 'dens1:AbC-_123' });
});

test("a den's address is an address, and a bare host one served over https", () => {
    assert.deepEqual(readPasted('https://den.example.com'), { kind: 'address', value: 'https://den.example.com' });
    assert.deepEqual(readPasted('https://den.example.com/'), { kind: 'address', value: 'https://den.example.com/' });
    assert.deepEqual(readPasted('http://127.0.0.1:18585'), { kind: 'address', value: 'http://127.0.0.1:18585' });
    assert.deepEqual(readPasted('den.example.com'), { kind: 'address', value: 'https://den.example.com' });
    assert.deepEqual(readPasted('den.example.com:8443'), { kind: 'address', value: 'https://den.example.com:8443' });
});

// The service reads an address typed for a den against the same cases, and
// writes what it reads one way, as a URL's origin does here.
test('an address reads as the service reads it', () => {
    for (const { typed, url } of addresses.read) {
        const got = readPasted(typed);
        assert.equal(got.kind, 'address', typed);
        assert.equal(new URL(got.value).origin, url, typed);
    }
    for (const typed of addresses.not) assert.equal(readPasted(typed).kind, '', JSON.stringify(typed));
});

test('anything else is neither', () => {
    for (const text of ['', 'hello', 'dens2:abc', 'https://den.example.com/path', 'not a host.', 'ftp://den.example.com']) {
        assert.equal(readPasted(text).kind, '', text);
    }
});

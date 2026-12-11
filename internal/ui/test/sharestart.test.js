// A share's fragment, as the Android app's shell tells the page what
// another app shared: how many files it holds, and the text. Only the
// app's page reads one, since any site can send a desktop's browser to an
// address of the page's.

import { browser } from './page.js';
import assert from 'node:assert/strict';
import { test } from 'node:test';

browser.open('/');
const { readStart } = await import('../src/app.jsx');

const share = (hash, app = true) => readStart({ pathname: '/', hash }, app).share;
const ID = '0123456789abcdef0123456789abcdef';

test("the app's page reads a share's files, the ID its picker asks them by, and its text", () => {
    assert.deepEqual(share(`#share=2&id=${ID}&text=hello%20there`), { files: 2, text: 'hello there', id: ID });
    assert.deepEqual(share('#share=0&text=a%26b%23c%2B%3F%3D%F0%9F%A6%8A'), { files: 0, text: 'a&b#c+?=🦊', id: '' });
    assert.deepEqual(share(`#share=1&id=${ID}`), { files: 1, text: '', id: ID });
    assert.deepEqual(share(`#token=abc&share=3&id=${ID}&text=x`), { files: 3, text: 'x', id: ID }, 'after a pairing link\'s token');
    assert.deepEqual(share(`#share=99&id=${ID}`), { files: 99, text: '', id: ID });
    assert.deepEqual(share(`#share=0&id=${ID}&text=x`), { files: 0, text: 'x', id: '' }, 'no files, no ID');
});

test("files with no ID of the shell's, as an address the shell didn't write has them, are none", () => {
    assert.deepEqual(share('#share=2&text=hello'), { files: 0, text: 'hello', id: '' });
    assert.equal(share('#share=1'), null);
    for (const id of ['', 'abc', ID.toUpperCase(), `${ID}0`, ID.slice(1), ID.replace('0', 'g'), ` ${ID}`]) {
        assert.equal(share(`#share=1&id=${encodeURIComponent(id)}`), null, JSON.stringify(id));
    }
});

test('a fragment that names no share reads as none', () => {
    for (const hash of ['', '#', '#text=alone', '#share=', '#share=0', `#share=-1&id=${ID}`, `#share=1.5&id=${ID}`, `#share=100&id=${ID}`, `#share=two&id=${ID}`,
        `#share=1e1&id=${ID}`, `#share= 1&id=${ID}`, '#open=/den/a/11', `#shared=2&id=${ID}&text=x`]) {
        assert.equal(share(hash), null, JSON.stringify(hash));
    }
});

test('text longer than the shell passes is read as none, and its files still come', () => {
    const long = 'a'.repeat(20001);
    assert.deepEqual(share(`#share=2&id=${ID}&text=${long}`), { files: 2, text: '', id: ID });
    assert.equal(share(`#share=0&text=${long}`), null);
    assert.equal(share(`#share=0&text=${'a'.repeat(20000)}`).text.length, 20000);
});

test("a browser's page reads none, whatever the address says", () => {
    assert.equal(share(`#share=2&id=${ID}&text=hello`, false), null);
    assert.equal(readStart({ pathname: '/', hash: `#share=2&id=${ID}&text=hello` }).share, null, 'the page the tests load is no app');
    const start = readStart({ pathname: '/', hash: '#token=abc&share=2&open=/den/a/11&message=5' }, false);
    assert.deepEqual({ token: start.token, open: start.open, message: start.message }, { token: 'abc', open: '/den/a/11', message: '5' }, 'the rest reads as before');
});

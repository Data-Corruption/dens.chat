// The den's icon in Manage's General: who is offered it, the one still the
// page draws and sends for whatever was picked, taking it off, the den's
// refusal, and an icon's ID that isn't one.

import { answers, asked, browser, button, click, dialog, findAll, has, hear, list, sent, settle, status, until, view } from './page.js';
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { h, render as mount } from 'preact';

browser.open('/den/a');
const { ManageDialog } = await import('../src/manageden.jsx');
const { animatedImage } = await import('../src/ui/crop.jsx');

// The browser's parts a picture goes through, which the page here lacks:
// the bitmap it reads, a canvas, whose file says the size it was drawn at,
// a file input asked to open, and the request an upload goes in.
const drawn = [];
const opened = [];
Object.assign(Object.getPrototypeOf(document.createElement('div')), {
    getContext() {
        return { setTransform() {}, clearRect() {}, beginPath() {}, rect() {}, arc() {}, fill() {}, drawImage: (...args) => drawn.push(args) };
    },
    toBlob(done, type) {
        done(new Blob([`still ${this.width}x${this.height}`], { type }));
    },
    click() {
        opened.push(`${this.localName} ${this.attributes.type}`);
    },
});
globalThis.createImageBitmap = async () => ({ width: 400, height: 300, close() {} });
const uploads = [];
const uploaded = { status: 200, body: { id: '900' } };
globalThis.XMLHttpRequest = class {
    upload = {};
    headers = {};
    open(method, url) {
        Object.assign(this, { method, url });
    }
    setRequestHeader(name, value) {
        this.headers[name] = value;
    }
    // The whole address is kept, so a query on it would show.
    send(body) {
        asked.push(`${this.method} ${this.url}`);
        uploads.push({ headers: this.headers, body });
        setTimeout(() => {
            this.status = uploaded.status;
            this.responseText = JSON.stringify(uploaded.body);
            this.onload();
            this.onloadend();
        }, 0);
    }
    abort() {}
};
// What the service refuses, by method and path, in the den's words.
const refused = {};
const serve = globalThis.fetch;
globalThis.fetch = async (path, opts = {}) => {
    const key = `${opts.method || 'GET'} ${path}`;
    if (!(key in refused)) return serve(path, opts);
    asked.push(key);
    return { ok: false, status: 400, headers: { get: () => null }, text: async () => JSON.stringify({ error: refused[key] }) };
};

const root = document.createElement('div');
after(() => mount(null, root));
// manage opens a den's Manage in place of the one open, once the history
// has dropped that one's entry.
async function manage(den) {
    mount(null, root);
    await settle(20);
    mount(h(ManageDialog, { denID: den, section: 'general', onSection() {}, onClose() {} }), root);
}
// What the page shows, as text and yes or no: an element never goes to an
// assertion, which would print the whole page on failing.
const control = () => root.find(has('data-den-icon'));
const face = () => {
    const image = control()?.find(has('data-den-icon-image'));
    return image ? `image ${image.attributes.src}` : `letters ${control()?.find(has('data-den-icon-letters'))?.textContent}`;
};
const buttons = () => findAll(control(), (n) => n.localName === 'button').map((b) => b.textContent.trim());
const images = () => findAll(root, (n) => n.localName === 'img').length;
const crop = () => findAll(root, dialog).find((d) => d.attributes['aria-label'] === "The den's icon");
const canSave = () => {
    const save = crop()?.find(button('Save'));
    return !!save && save.attributes.disabled === undefined;
};
const errors = (node) => findAll(node, has('data-notice', 'error')).map((n) => n.textContent).join(' | ');
const requests = (key) => asked.filter((k) => k === key).length;

// An animated GIF of two frames, as the crop reads one.
const frame = [0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0, 2, 1, 0, 0];
const moving = new Uint8Array([...'GIF89a'].map((c) => c.charCodeAt(0)).concat([1, 0, 1, 0, 0, 0, 0], frame, frame, [0x3b]));

// pick gives the control a picture, as the browser's own picker would,
// and waits for the crop to be ready to save.
async function pick(bytes, name, type) {
    const input = control().find(has('data-den-icon-file'));
    input.files = [new File([bytes], name, { type })];
    input.dispatch('change', { target: input });
    await until(canSave, 'the crop, ready to save');
    return input.files[0];
}

const owned = { limits: { file_size: 8 << 20, member_storage: 2 ** 30, den_storage: 2 ** 30 }, call_limits: { members: 8, callers: 8, shares: 2, share_viewers: 8, share_bitrate: 4e6, share_height: 1080, share_fps: 30 } };
// Den a is the member's, and keeps icons; b is theirs and older than
// icons; c keeps them and isn't theirs.
const rows = (a = {}) => [status('a', { name: '~ Burrow 9 ~', role: 'owner', ...a }), status('b', { role: 'owner' }), status('c', { role: 'moderator' })];
Object.assign(answers, {
    'GET /api/dens': list(1, ...rows()),
    'GET /api/dens/a/state': view('a', { role: 'owner', icons: true, ...owned }),
    'GET /api/dens/b/state': view('b', { role: 'owner', ...owned }),
    'GET /api/dens/c/state': view('c', { role: 'moderator', icons: true }),
    'PUT /api/dens/a/icon': { ok: true },
    'DELETE /api/dens/a/icon': { ok: true },
});
const told = (version, a) => hear({ t: 'dens', d: list(version, ...rows(a)) });

test('the icon is offered to the owner of a den that keeps icons, while the den is connected, and to no one else', async () => {
    // The owner's fields come with the den's state, and staff's sections
    // settle with it: each says the state is in.
    await manage('b');
    await until(() => /Den name/.test(root.textContent), "the older den's state");
    assert.equal(!!control(), false, 'a den older than icons has no route to set one by');

    await manage('c');
    await until(() => !!root.find(has('data-section', 'members')) && !root.find(has('data-section', 'audit')), "the other den's state");
    assert.equal(!!control(), false, "a den's staff don't set its icon");

    await manage('a');
    await until(() => !!control(), "the owner's control");
    assert.equal(face(), 'letters Bu', "the tile's letters, with no icon");
    assert.deepEqual(buttons(), ['Add an icon']);
    assert.equal(images(), 0);

    told(2, { state: 'offline' });
    await until(() => !control(), 'the control gone with the den');
    told(3);
    await until(() => !!control(), 'and back with it');
});

test('a picture, though it moves, goes to the den as the one still the canvas drew, cut square, and is then set as the icon', async () => {
    click(control().find(button('Add an icon')));
    assert.deepEqual(opened, ['input file'], "the browser's picker, asked for a picture");
    assert.equal(animatedImage(moving), true, 'a picture that moves');
    const file = await pick(moving, 'spin.gif', 'image/gif');
    assert.equal(!!crop().find(has('data-crop-still')), true, 'the crop says only a frame is kept');

    click(crop().find(button('Save')));
    await until(() => !crop(), 'the icon set, and the crop closed');
    assert.equal(uploads.length, 1);
    assert.equal(requests('POST /api/dens/a/uploads'), 1, 'the upload, as any file goes, with nothing asked of the service about it');
    const { headers, body } = uploads[0];
    assert.deepEqual(headers, { 'Content-Type': 'application/octet-stream', 'Dens-Filename': 'icon.png' });
    assert.equal(body === file, false, 'not the file picked');
    assert.equal(body.type, 'image/png');
    assert.equal(await body.text(), 'still 256x256', "what the canvas drew, at the icon's size");
    // The canvas took the middle square of a picture of 400 by 300.
    assert.deepEqual(drawn.at(-1).slice(1).map((n) => Math.round(n) || 0), [50, 0, 300, 300, 0, 0, 256, 256]);
    assert.deepEqual(sent['PUT /api/dens/a/icon'], { upload: '900' });
    assert.equal(asked.indexOf('POST /api/dens/a/uploads') < asked.indexOf('PUT /api/dens/a/icon'), true, 'the upload first, then the icon made of it');
    assert.equal(errors(root), '');

    // The icon shows as the list brings it, once this device has checked it.
    told(4, { icon: '900' });
    await until(() => images() === 1, 'the icon');
    assert.equal(face(), 'image /api/dens/a/files/900');
    assert.deepEqual(buttons(), ['Change', 'Remove']);
});

test('Remove takes the icon off', async () => {
    click(control().find(button('Remove')));
    await until(() => requests('DELETE /api/dens/a/icon') === 1, 'the removal asked for');
    assert.equal(requests('PUT /api/dens/a/icon'), 1, 'and nothing else');
    told(5);
    await until(() => images() === 0, 'the icon gone');
    assert.equal(face(), 'letters Bu');
    assert.deepEqual(buttons(), ['Add an icon']);
});

test("the den's refusal shows in the form, which stays for another try", async () => {
    refused['PUT /api/dens/a/icon'] = "file_id: a den's icon is square, 64 to 512 pixels";
    await pick(new Uint8Array([0x89, 0x50, 0x4e, 0x47]), 'wide.png', 'image/png');
    assert.equal(!!crop().find(has('data-crop-still')), false);
    click(crop().find(button('Save')));
    await until(() => !!crop() && errors(crop()) !== '', "the den's word on the picture");
    assert.equal(errors(crop()), "file_id: a den's icon is square, 64 to 512 pixels");
    assert.equal(errors(control()), '', 'said once, in the form');
    assert.equal(uploads.length, 2);

    // An upload the den won't take is refused in its words too, and no
    // icon is made of it.
    Object.assign(uploaded, { status: 413, body: { error: 'This file is larger than the den takes.' } });
    const puts = requests('PUT /api/dens/a/icon');
    click(crop().find(button('Save')));
    await until(() => errors(crop()) === 'This file is larger than the den takes.', "the upload's refusal");
    assert.equal(requests('PUT /api/dens/a/icon'), puts);

    click(crop().find(button('Cancel')));
    await until(() => !crop(), 'the crop closed');
    assert.equal(errors(root), '', 'and its refusal with it');

    // A removal the den refuses says so beside the control.
    told(6, { icon: '901' });
    await until(() => buttons().includes('Remove'), 'an icon to remove');
    refused['DELETE /api/dens/a/icon'] = 'Only the owner changes the icon.';
    click(control().find(button('Remove')));
    await until(() => errors(control()) !== '', "the removal's refusal");
    assert.equal(errors(control()), 'Only the owner changes the icon.');
});

test("an icon's ID that isn't all digits goes into no address, and the letters show", async () => {
    let version = 6;
    for (const icon of ['../../a/state', '900/../../state', '900?x=1', ' 900', '9a', '9'.repeat(33), 900]) {
        told(++version, { icon });
        await until(() => face() === 'letters Bu' && !buttons().includes('Remove'), `no icon of ${icon}`);
        assert.equal(images(), 0);
        told(++version, { icon: '902' });
        await until(() => face() === 'image /api/dens/a/files/902', 'an icon again');
    }
    // One that doesn't load gives way to the letters, and can still go.
    control().find(has('data-den-icon-image')).dispatch('Error');
    await until(() => face() === 'letters Bu', 'the letters, under an icon that failed');
    assert.deepEqual(buttons(), ['Change', 'Remove']);
});

// An emoji fitted to its den: a size written as the local service writes
// one in a refusal, from the cases its tests read too; the owner's limit for
// an animated emoji in Manage, where the den takes one, and what saving it
// sends; the Add form taking a phone's videos; and a video's path through
// prepareEmoji, sent whole to the local service.

import { answers, browser, button, click, has, list, sent, settle, status, type, until, view } from './page.js';
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { h, render as mount } from 'preact';
import sizes from '../../denclient/testdata/sizes.json';

browser.open('/den/a');
const { ManageDialog } = await import('../src/manageden.jsx');
const { prepareEmoji } = await import('../src/chat/emoji.jsx');
const { formatSize } = await import('../src/chat/files.jsx');

test("a size reads as the local service writes it in a refusal's numbers", () => {
    for (const [n, want] of sizes.cases) assert.equal(formatSize(n), want, `${n} bytes`);
});

const owned = {
    limits: { file_size: 8 << 20, member_storage: 2 ** 30, den_storage: 2 ** 30 },
    call_limits: { members: 8, callers: 8, shares: 2, share_viewers: 8, share_bitrate: 4e6, share_height: 1080, share_fps: 30 },
};
// Den a sends an animated emoji's size, as v1.20.0 does; den b, older,
// sends the count alone.
Object.assign(answers, {
    'GET /api/dens': list(1, status('a', { role: 'owner' }), status('b', { role: 'owner' })),
    'GET /api/dens/a/state': view('a', { role: 'owner', ...owned, emoji_limits: { emojis: 50, animated_size: 512 << 10 } }),
    'GET /api/dens/b/state': view('b', { role: 'owner', ...owned, emoji_limits: { emojis: 50 } }),
    'POST /api/dens/a/settings': { ok: true },
});

const root = document.createElement('div');
after(() => mount(null, root));
async function manage(den) {
    mount(null, root);
    await settle(20);
    mount(h(ManageDialog, { denID: den, section: 'emoji', onSection() {}, onClose() {} }), root);
    await until(() => !!root.find(has('data-limits-emoji')) && !!root.find(has('data-add-emoji')), `den ${den}'s emoji limits`);
}
const card = () => root.find(has('data-limits-emoji'));
const field = (name) => card().find(has(name));

test("the owner sets an animated emoji's size where the den takes one, and the card says every device keeps every emoji", async () => {
    await manage('a');
    assert.equal(field('data-limit-emojis')?.attributes.type, 'number');
    assert.equal(field('data-limit-emojis').attributes.value, '50');
    const size = field('data-limit-animated');
    assert.deepEqual([size?.attributes.value, size?.attributes.min, size?.attributes.max], ['512', '128', '2048']);
    assert.match(field('data-limit-kept')?.textContent || '', /^Every member's device keeps every emoji\.$/);
    const file = root.find(has('data-add-emoji')).find((n) => n.localName === 'input' && n.attributes.type === 'file');
    assert.deepEqual(String(file?.attributes.accept).split(','), ['image/*', 'video/mp4', 'video/quicktime', 'video/x-matroska']);

    type(size, '1024');
    await until(() => !!root.find(button('Save changes')), 'the bar');
    click(root.find(button('Save changes')));
    await until(() => 'POST /api/dens/a/settings' in sent, 'the save');
    assert.deepEqual(sent['POST /api/dens/a/settings'], { emoji_limits: { emojis: 50, animated_size: 1 << 20 } });
});

test("an older den, which takes no size, shows none", async () => {
    await manage('b');
    assert.ok(field('data-limit-emojis'));
    assert.equal(field('data-limit-animated'), null);
    assert.ok(field('data-limit-kept'));
});

test('a video goes to the local service whole, framed nowhere, and an animated GIF with the part framed', async () => {
    const uploads = [];
    const serve = globalThis.fetch;
    globalThis.fetch = async (path, opts = {}) => {
        if (!path.includes('/uploads')) return serve(path, opts);
        uploads.push({ path, body: opts.body });
        return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ id: String(uploads.length) }) };
    };
    let drawn = 0;
    globalThis.createImageBitmap = async () => {
        drawn++;
        return { width: 40, height: 30, close() {} };
    };
    try {
        const mp4 = new Uint8Array([0, 0, 0, 24, ...'ftypmp42'].map((c) => (typeof c === 'string' ? c.charCodeAt(0) : c)));
        const mkv = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81]);
        for (const file of [
            new File([mp4], 'clip.mp4', { type: 'video/mp4' }),
            new File([mp4], 'clip.mov', { type: 'video/quicktime' }),
            // Some browsers give an MKV no type.
            new File([mkv], 'clip.mkv', { type: '' }),
            new File([mp4], 'clip', { type: '' }),
        ]) {
            const up = await prepareEmoji('a', file);
            const at = new URL(uploads.at(-1).path, 'http://localhost');
            assert.equal(up.id, String(uploads.length));
            assert.deepEqual([at.pathname, at.searchParams.get('picture'), at.searchParams.has('crop')], ['/api/dens/a/uploads', 'emoji', false], file.name);
            assert.equal(uploads.at(-1).body, file, `${file.name} goes as it is`);
        }
        assert.equal(drawn, 0, 'no browser draws a video for it');

        // An animated GIF of two frames, as the crop reads one.
        const frame = [0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0, 2, 1, 0, 0];
        const gif = new Uint8Array([...'GIF89a'].map((c) => c.charCodeAt(0)).concat([1, 0, 1, 0, 0, 0, 0], frame, frame, [0x3b]));
        await prepareEmoji('a', new File([gif], 'dance.gif', { type: 'image/gif' }));
        const at = new URL(uploads.at(-1).path, 'http://localhost');
        assert.deepEqual([at.searchParams.get('picture'), at.searchParams.get('crop'), drawn], ['emoji', '0,0,40,30', 1]);
    } finally {
        globalThis.fetch = serve;
        delete globalThis.createImageBitmap;
    }
});

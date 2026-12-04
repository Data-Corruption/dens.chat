// The files check: Bob, in Chromium, manages his files in the settings: the list,
// a swap, a delete and Open, and drops an upload from the composer. Alice,
// in Firefox, moves through a message's images in the viewer. Then
// spoilers: bob sends a photo as one in #general, which alice's page shows
// covered until she clicks it, and alice one in their DM, which bob's does,
// each page clicking the other's. Then bob's photo in the DM, swapped and
// deleted from Your files as alice's page shows, each with its message's
// token, which a channel's file goes without. And a message's GIF, far up
// #gifs: neither page fetches its file until it nears the screen, where
// under Always it plays, and under Hover it plays while the pointer is
// over its message.
//
//   run.sh files
import { setTimeout as sleep } from 'node:timers/promises';
import { ALICE, BOB, HOME, SETTINGS, checks, closeSettings, launch, lib, openAppearance, openYours, pair, waitFor } from './browsers.mjs';

const { DEN: den, GENERAL: general, THREE: three, CLIP: clip, DM: dm, GIF: gif, GIFS: gifs } = process.env;
const c = checks();
const ok = (what) => c.report(true, what);
const api = (who, path) => JSON.parse(lib('api', who, 'GET', path));
const files = (who, message) => {
    const page = api(who, `/api/dens/${den}/channels/${general}/messages?around=${message}&limit=1`);
    const m = page.messages.find((x) => x.id === message);
    return m ? (m.attachments || []).map((f) => f.name) : null;
};
const used = () => api('bob', `/api/dens/${den}/storage`).used;

// WATCH keeps, of each write a page asks of its service as JSON, the
// method, the path, the answer's status, the service's words where it
// refused, and how long the token its body carried is once decoded: never
// the token, nor an answer's body, which carries one. read is set a task
// after the page took the answer, by when it has acted on it.
const WATCH = `(() => {
    window.__asked = [];
    const real = window.fetch;
    window.fetch = (...args) => {
        const init = args[1] || {}, p = real(...args);
        if (!init.method || init.method === 'GET' || typeof init.body !== 'string') return p;
        let body = {}, shown = 0;
        try { body = JSON.parse(init.body); } catch {}
        try { shown = typeof body.shown === 'string' ? atob(body.shown.replace(/-/g, '+').replace(/_/g, '/')).length : 0; } catch { shown = -1; }
        const entry = { method: init.method, path: new URL(String(args[0]), location.href).pathname, shown };
        window.__asked.push(entry);
        return p.then((r) => {
            entry.status = r.status;
            if (!r.ok) r.clone().json().then((d) => { entry.error = typeof d?.error === 'string' ? d.error : ''; }, () => {});
            const text = r.text.bind(r);
            r.text = () => text().then((t) => { setTimeout(() => { entry.read = true; }, 0); return t; });
            return r;
        });
    };
    return true;
})()`;
// written lists the swaps and removes a watched page asked for, and brief
// what a line says of each.
const written = async (b) => JSON.parse(await b.eval(`JSON.stringify(window.__asked || [])`))
    .map((a) => ({ what: a.path.endsWith('/swap') ? 'swap' : a.path.endsWith('/remove') ? 'remove' : '', ...a })).filter((a) => a.what);
const brief = (list) => list.map((a) => ({ what: a.what, status: a.status, shown: a.shown, ...(a.error === undefined ? {} : { error: a.error }) }));
// took waits for the page to have an answer, which for a swap follows its upload.
const took = (b, what) => waitFor(async () => (await written(b)).some((a) => a.what === what && a.read), `the ${what}'s answer`, 60000);
// went says whether a page asked for one of these once, with a token of
// so many bytes, and the service took it.
const went = (list, what, bytes) => {
    const of = list.filter((a) => a.what === what);
    return of.length === 1 && of[0].status >= 200 && of[0].status < 300 && of[0].shown === bytes;
};

// Bob's Chromium hands this driver its file choosers, and takes each step
// as from a click, which a file chooser needs.
const chromium = await launch('chromium', 9311, { size: [1280, 900], hover: true });
await chromium.cdp('Page.setInterceptFileChooserDialog', { enabled: true });
const bob = {
    ...chromium,
    eval: (expression) => chromium.eval(expression, true),
    // choose answers the next file chooser the page opens with path.
    async choose(path) {
        const seen = chromium.events.length;
        const opened = await waitFor(() => chromium.events.slice(seen).find((e) => e.method === 'Page.fileChooserOpened'), 'a file chooser');
        await chromium.cdp('DOM.setFileInputFiles', { files: [path], backendNodeId: opened.params.backendNodeId });
    },
};
const alice = await launch('firefox', 9312, { size: [1280, 900], hover: true });
try {
    await pair(bob, BOB);
    await pair(alice, ALICE);
    // The list, largest first, says what uses each file, in the settings'
    // sections of bob's own on the den's page.
    const section = SETTINGS;
    const rows = `[...${section}.querySelectorAll('[data-panel] li')].map((li) => li.innerText.replace(/\\s+/g, ' ').trim())`;
    await openYours(bob, BOB.port, den, 'Your files');
    const listed = await waitFor(async () => {
        const r = await bob.eval(rows);
        return r.length === 4 ? r : null;
    }, 'the list');
    if (!listed[0].startsWith('clip.mp4') || !listed[0].includes('In #general') || !listed[0].includes('a clip')) throw new Error(`first row: ${listed[0]}`);
    if (!(await bob.eval(`/of [\\d.]+ [KMG]?B used/.test(${section}.innerText)`))) throw new Error('no space line');
    ok(`bob's list starts with: ${listed[0]}`);
    await bob.eval(`${section}.scrollIntoView(), true`);
    await bob.shot(`${HOME}/shot-files-files-list.png`);
    await bob.eval(WATCH);

    // A swap puts the new file in the old one's place, for everyone.
    const button = (row, label) => `[...${section}.querySelectorAll('li')].find((li) => li.innerText.includes(${JSON.stringify(row)}))`
        + `.querySelectorAll('button').values().find((b) => b.textContent.trim() === ${JSON.stringify(label)})`;
    const choosing = bob.choose(`${HOME}/photo.jpg`);
    await bob.eval(`${button('clip.mp4', 'Swap')}.click(), true`);
    await choosing;
    await waitFor(async () => !(await bob.eval(rows)).some((r) => r.startsWith('clip.mp4')), 'the clip leaving the list');
    await waitFor(() => JSON.stringify(files('alice', clip)) === JSON.stringify(['photo.jpg']), "alice's copy of the swapped message");
    ok("the swap reached alice's den: the clip's message now holds photo.jpg");

    // A delete takes a file off its message, which keeps its text.
    await bob.eval(`${button('two.jpg', 'Delete')}.click(), true`);
    await waitFor(() => bob.eval(`${section}.innerText.includes('Delete it for good?')`), 'the confirmation');
    await bob.shot(`${HOME}/shot-files-files-confirm.png`);
    await bob.eval(`${button('two.jpg', 'Delete')}.click(), true`);
    await waitFor(async () => !(await bob.eval(rows)).some((r) => r.startsWith('two.jpg')), 'two.jpg leaving the list');
    await waitFor(() => JSON.stringify(files('alice', three)) === JSON.stringify(['one.jpg', 'three.jpg']), "alice's copy of the three photos");
    ok('the delete took two.jpg off its message for alice');
    // A channel's file is held to no message shown: its swap and its
    // delete go with no token.
    const plain = await written(bob);
    c.report(went(plain, 'swap', 0) && went(plain, 'remove', 0), `in #general, the swap and the delete each went with no token, and the service took each: ${JSON.stringify(brief(plain))}`);

    // Open shows a file's message in its channel.
    await bob.eval(`${button('one.jpg', 'Open')}.click(), true`);
    await waitFor(() => bob.eval(`location.pathname === '/den/${den}/${general}' && document.body.innerText.includes('three photos')`), 'the message opened');
    ok('Open showed the message in #general');

    // The composer's ✕ drops an upload that's up, and frees its space.
    const before = used();
    await bob.attach('input[type=file][multiple]', [`${HOME}/clip.mp4`]);
    await waitFor(() => bob.eval(`!!document.querySelector('button[aria-label="Remove clip.mp4"]') && !document.querySelector('form progress, li progress')`), 'the upload done');
    await waitFor(() => used() > before, 'the upload counted');
    await bob.eval(`document.querySelector('button[aria-label="Remove clip.mp4"]').click(), true`);
    await waitFor(() => used() === before, 'the space freed');
    ok('the composer dropped the upload taken off it, and its space came back');

    // Alice moves through the message's images in the viewer.
    await alice.go(`http://localhost:18484/den/${den}/${general}`);
    await waitFor(() => alice.eval(`!!document.querySelector('button[aria-label="Open one.jpg"]')`), "alice's tiles");
    await alice.eval(`document.querySelector('button[aria-label="Open one.jpg"]').click(), true`);
    const viewer = `document.querySelector('[role=dialog]')?.innerText.match(/\\d+ of \\d+/)?.[0]`;
    await waitFor(async () => (await alice.eval(viewer)) === '1 of 2', 'the viewer at 1 of 2');
    if (await alice.eval(`!!document.querySelector('[aria-label="Previous image"]')`)) throw new Error('a previous button at the start');
    await alice.eval(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' })), true`);
    await waitFor(async () => (await alice.eval(viewer)) === '2 of 2', '→ to 2 of 2');
    if (await alice.eval(`!!document.querySelector('[aria-label="Next image"]')`)) throw new Error('a next button at the end');
    await alice.shot(`${HOME}/shot-files-viewer.png`);
    await alice.eval(`document.querySelector('[aria-label="Previous image"]').click(), true`);
    await waitFor(async () => (await alice.eval(viewer)) === '1 of 2', '‹ back to 1 of 2');
    await alice.eval(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })), true`);
    await waitFor(() => alice.eval(`!document.querySelector('[role=dialog]')`), 'the viewer closed');
    ok('alice moved through the images with → and ‹, which stop at the ends');

    // Spoilers: each sends a photo as one, which the other's page
    // shows covered, naming nothing of it, until it's clicked.
    const spoil = async (from, to, channel, name) => {
        await from.attach('input[type=file][multiple]', [`${HOME}/photo.jpg`]);
        const toggle = `document.querySelector('[data-spoiler-toggle]')`;
        await waitFor(() => from.eval(`!!${toggle} && !document.querySelector('form progress, li progress')`), `${from.name}'s upload done`);
        await from.eval(`${toggle}.click(), true`);
        await waitFor(() => from.eval(`${toggle}.getAttribute('aria-pressed') === 'true'`), `${from.name}'s Spoiler on`);
        await from.shot(`${HOME}/shot-files-spoiler-${from.name}-chip.png`);
        await from.eval(`(() => { const t = document.querySelector('textarea'); t.focus(); return true; })()`);
        await from.key('Enter');
        const sent = await waitFor(() => {
            const page = api(name, `/api/dens/${den}/channels/${channel}/messages?limit=5`);
            return page.messages.find((x) => (x.attachments || []).some((f) => f.spoiler));
        }, `${name}'s copy of the spoiler`);
        const message = `document.querySelector('[data-id="${sent.id}"]')`;
        await waitFor(() => to.eval(`!!${message}?.querySelector('[data-spoiler]')`), `the spoiler covered on ${to.name}'s page`);
        const cover = await to.eval(`(() => { const c = ${message}.querySelector('[data-spoiler]'); return JSON.stringify({ text: c.textContent.trim(), named: c.outerHTML.includes('photo.jpg'), open: !!${message}.querySelector('button[aria-label^="Open"]') }); })()`);
        const shown = JSON.parse(cover);
        if (shown.text !== 'Spoiler' || shown.named || shown.open) throw new Error(`the cover: ${cover}`);
        await to.shot(`${HOME}/shot-files-spoiler-${to.name}-covered.png`);
        await to.eval(`${message}.querySelector('[data-spoiler]').click(), true`);
        await waitFor(() => to.eval(`!${message}.querySelector('[data-spoiler]') && !!${message}.querySelector('button[aria-label="Open photo.jpg"]')`), `the spoiler shown on ${to.name}'s page`);
        await to.shot(`${HOME}/shot-files-spoiler-${to.name}-shown.png`);
        return sent;
    };
    await bob.go(`http://localhost:18486/den/${den}/${general}`);
    await waitFor(() => bob.eval(`!!document.querySelector('textarea')`), "bob's composer");
    await spoil(bob, alice, general, 'alice');
    ok("bob's photo, sent as a spoiler in #general, showed covered on alice's page until she clicked it");
    for (const [b, port] of [[alice, 18484], [bob, 18486]]) {
        await b.go(`http://localhost:${port}/den/${den}/${dm}`);
        await waitFor(() => b.eval(`!!document.querySelector('textarea')`), `${b.name}'s DM`);
    }
    await spoil(alice, bob, dm, 'bob');
    ok("alice's photo, sent as a spoiler in their DM, showed covered on bob's page until he clicked it");

    // A DM's file is swapped and deleted from Your files with its
    // message's token, which the service wants with each: bob's photo, as
    // alice's page shows it.
    {
        const WORDS = 'The boat at the pier';
        const COMPOSER = `document.querySelector('textarea[placeholder^="Message "]')`;
        // The one file of bob's in a DM: the names of his others repeat.
        const MINE = `[...(${SETTINGS}?.querySelectorAll('[data-panel] li') || [])].find((li) => li.innerText.includes('In your DM with '))`;
        const act = (label) => `[...${MINE}.querySelectorAll('button')].find((x) => x.textContent.trim() === ${JSON.stringify(label)})`;
        let doing = 'the photo sent in the DM', broke = '', row = '';
        // hers says what alice's page shows of the message: whether its
        // words, and each file's tile, once its picture is drawn.
        const hers = () => alice.eval(`(() => { const r = ${row}; if (!r) return 'null';
            return JSON.stringify({ words: r.innerText.includes(${JSON.stringify(WORDS)}), files: [...r.querySelectorAll('button[aria-label^="Open "]')].map((t) => { const i = t.querySelector('img');
                return t.getAttribute('aria-label').slice(5) + (i && i.complete && i.naturalWidth > 0 ? '' : ', not drawn'); }) }); })()`).then(JSON.parse);
        const seen = [];
        const shows = async (names, what) => {
            await waitFor(async () => {
                const h = await hers();
                return !!h && h.words && JSON.stringify(h.files) === JSON.stringify(names);
            }, `${what} on alice's page`, 30000);
            seen.push(await hers());
        };
        try {
            await bob.eval(WATCH);
            await bob.attach('input[type=file][multiple]', [`${HOME}/photo.jpg`]);
            await waitFor(() => bob.eval(`!!document.querySelector('button[aria-label="Remove photo.jpg"]') && !document.querySelector('form progress, li progress')`), "bob's upload done");
            await bob.eval(`${COMPOSER}.focus(), true`);
            await bob.type(WORDS);
            await waitFor(() => bob.eval(`${COMPOSER}.value === ${JSON.stringify(WORDS)}`), 'the words typed', 5000);
            await bob.key('Enter');
            const sent = await waitFor(() => api('alice', `/api/dens/${den}/channels/${dm}/messages?limit=5`).messages.find((x) => x.text === WORDS), "alice's copy of bob's photo");
            row = `document.querySelector('[data-id="${sent.id}"]')`;
            await shows(['photo.jpg'], 'the photo');

            // The list is read as it opens, so after the message is there.
            doing = 'Your files listing it';
            await openYours(bob, BOB.port, den, 'Your files');
            await waitFor(() => bob.eval(`!!${MINE}?.innerText.includes('photo.jpg') && !!${act('Swap')}`), "the DM's photo in bob's list");

            // The row shows the upload's progress in its buttons' place,
            // and the list is read again after the swap: the buttons are
            // back once it holds the new file.
            doing = 'the swap';
            const choosing = bob.choose(`${HOME}/photos/iphone-5.jpg`);
            // A click that fails leaves the chooser's wait with nobody to
            // hear it fail, which would end the driver from in here.
            choosing.catch(() => {});
            await bob.eval(`${act('Swap')}.click(), true`);
            await choosing;
            await took(bob, 'swap');
            await waitFor(() => bob.eval(`!!${MINE}?.innerText.includes('iphone-5.jpg') && !!${act('Delete')}`), "the new file in bob's list");
            await shows(['iphone-5.jpg'], 'the swap');

            doing = 'the delete';
            await bob.eval(`${act('Delete')}.click(), true`);
            await waitFor(() => bob.eval(`!!${MINE}?.innerText.includes('Delete it for good?')`), 'the confirmation');
            await bob.eval(`${act('Delete')}.click(), true`);
            await took(bob, 'remove');
            await waitFor(() => bob.eval(`!!${SETTINGS} && !${MINE}`), "the DM's file leaving bob's list");
            await shows([], 'the message without its file');
        } catch (e) {
            broke = `${doing}: ${e.message}`;
            await bob.shot(`${HOME}/shot-files-dm-failed-bob.png`).catch(() => {});
            await alice.shot(`${HOME}/shot-files-dm-failed-alice.png`).catch(() => {});
        }
        const record = brief(await written(bob).catch(() => []));
        let said = '';
        if (broke) {
            const list = await bob.eval(`JSON.stringify({ alerts: [...(${SETTINGS}?.querySelectorAll('[role=alert]') || [])].map((x) => x.textContent.trim()), row: ${MINE}?.innerText.replace(/\\s+/g, ' ').trim() || '' })`).catch((e) => e.message);
            const last = row ? await hers().catch((e) => e.message) : null;
            said = `stopped at ${broke}; bob's Your files shows ${list}, and alice's page ${JSON.stringify(last)}`;
        }
        c.report(!broke, `bob's photo in the DM, sent with words, was swapped from Your files for iphone-5.jpg and then deleted there, alice's page showing the message with each file in turn and then with its words alone: ${said || JSON.stringify(seen)}`);
        c.report(went(record, 'swap', 72) && went(record, 'remove', 72), `the DM's swap and delete each carried the message's token, 72 bytes of it, and the service took each: ${JSON.stringify(record)}`);
    }

    // A message's GIF plays as Animations says.
    const page = api('bob', `/api/dens/${den}/channels/${gifs}/messages?around=${gif}&limit=1`);
    const file = page.messages.find((x) => x.id === gif).attachments[0];
    if (!file?.animated) throw new Error(`the GIF isn't animated: ${JSON.stringify(file)}`);
    const row = `document.querySelector('[data-id="${gif}"]')`;
    const tile = `${row}?.querySelector('button[aria-label="Open moving.gif"]')`;
    // tileShows says what the GIF's tile shows: its preview, or the GIF
    // over it, loaded, with the preview hidden.
    const tileShows = (b) => b.eval(`(() => { const imgs = [...(${tile})?.querySelectorAll('img') || []];
        const gif = imgs.find((i) => !new URL(i.src).pathname.endsWith('/thumb'));
        if (!gif) return imgs.length === 1 ? 'still' : 'none';
        return gif.complete && gif.naturalWidth > 0 && getComputedStyle(imgs[0]).opacity === '0' ? 'playing' : 'loading'; })()`);
    const animations = async (b, value) => {
        await openAppearance(b, 'Messages');
        await b.eval(`document.querySelector('input[name=animations][value=${value}]').click(), true`);
        await closeSettings(b);
    };
    for (const [b, port] of [[alice, 18484], [bob, 18486]]) {
        await b.go(`http://localhost:${port}/den/${den}/${gifs}`);
        await waitFor(() => b.eval(`document.body.innerText.includes('after the gif, 45')`), `the foot of #gifs on ${b.name}'s page`);
        await sleep(2000);
        const fetched = () => b.eval(`performance.getEntriesByType('resource').some((e) => new URL(e.name).pathname === '/api/dens/${den}/files/${file.id}')`);
        const far = JSON.parse(await b.eval(`JSON.stringify((() => { const t = ${tile}; if (!t) return null;
            return Math.round(document.querySelector('[data-scroller]').getBoundingClientRect().top - t.getBoundingClientRect().bottom); })())`));
        c.report(far > 2000 && !(await fetched()), `${b.name}'s page, Always: the GIF, in the list ${far} pixels above the screen, isn't fetched`);
        await b.eval(`(async () => {
            const list = document.querySelector('[data-scroller]');
            for (let i = 0; i < 40 && !${tile}; i++) {
                list.scrollTop = 0;
                await new Promise((r) => setTimeout(r, 300));
            }
            ${tile}.scrollIntoView({ block: 'center' });
            return true;
        })()`);
        await b.move(5, 5);
        const playing = await waitFor(async () => ((await tileShows(b)) === 'playing' ? 'playing' : null), 'the GIF playing', 10000).catch(() => tileShows(b));
        c.report(playing === 'playing' && (await fetched()), `${b.name}'s page, Always: it plays as it comes on screen, fetched then: ${playing}`);
        await b.shot(`${HOME}/shot-files-gif-${b.name}.png`);
        await animations(b, 'hover');
        const still = await waitFor(async () => ((await tileShows(b)) === 'still' ? 'still' : null), 'the GIF still', 5000).catch(() => tileShows(b));
        const at = JSON.parse(await b.eval(`(() => { const r = ${row}.getBoundingClientRect(); return JSON.stringify({ x: r.left + r.width - 40, y: r.top + 12 }); })()`));
        await b.move(at.x, at.y);
        const over = await waitFor(async () => ((await tileShows(b)) === 'playing' ? 'playing' : null), 'the GIF playing under the pointer', 10000).catch(() => tileShows(b));
        await b.move(5, 5);
        const after = await waitFor(async () => ((await tileShows(b)) === 'still' ? 'still' : null), 'the GIF still again', 5000).catch(() => tileShows(b));
        c.report(still === 'still' && over === 'playing' && after === 'still',
            `${b.name}'s page, Hover: still, playing while the pointer is over its message, still again: ${[still, over, after].join(', ')}`);
        await animations(b, 'always');
    }
} catch (e) {
    c.fail(e);
} finally {
    await bob.close();
    await alice.close();
    c.finish();
}

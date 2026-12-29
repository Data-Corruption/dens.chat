// The Android e2e's steps in the app's page, a command each, which
// the harness runs in the Android container, beside adb: what a member
// does, done as they do it, through the page.
//
//   node check.mjs SERIAL paired          the page shows, paired: its API answers it
//   node check.mjs SERIAL general         opens the den's general channel
//   node check.mjs SERIAL say TEXT        says TEXT there, typed into the composer and sent by its button
//   node check.mjs SERIAL heard TEXT      waits for a message saying TEXT there
//   node check.mjs SERIAL photo FILE      sends the photo at FILE, a path the app reads, as its smaller copy
//   node check.mjs SERIAL download        saves the newest photo there, from the viewer's Download
//   node check.mjs SERIAL at DEN/CHANNEL/MESSAGE   waits for the page open at a message, as a
//                                         notification's tap opens it
//   node check.mjs SERIAL picker FILES TEXT        waits for a share's picker saying FILES files and TEXT
//   node check.mjs SERIAL share PLACE FILES TEXT   the same, then taps PLACE, and waits for its box
//                                         to hold TEXT and FILES files
//   node check.mjs SERIAL refused PLACE   taps PLACE in a share's picker, and waits for it to say
//                                         the files couldn't be read
//   node check.mjs SERIAL unpicked        waits for no share's picker
//   node check.mjs SERIAL box TEXT FILES  waits for the box to hold TEXT and FILES files
//   node check.mjs SERIAL sent TEXT NAME...   sends what the box holds by its button, and waits for
//                                         the message: TEXT, and each NAME, a photo's tile or a file's
//
// Each prints what it found, or fails saying what it waited for.
import { setTimeout as sleep } from 'node:timers/promises';
import { webview } from './drive.mjs';

const [, , serial, command, arg, ...rest] = process.argv;
const b = await webview(serial);

async function waitFor(fn, what, ms = 30000) {
    const end = Date.now() + ms;
    for (;;) {
        const v = await fn().catch(() => null);
        if (v) return v;
        if (Date.now() > end) throw new Error(`waited ${ms / 1000} s for ${what}`);
        await sleep(250);
    }
}

// The messages there, as their text, and the newest's ID. The page shows
// only a long channel's newest stretch, and the e2e's den keeps its channel
// from run to run, so a message sent may push an old one out of the page.
const messages = `[...document.querySelectorAll('[data-id]')].map((m) => m.innerText.replace(/\\s+/g, ' ').trim())`;
const newest = `[...document.querySelectorAll('[data-id]')].at(-1)?.dataset.id ?? ''`;
const chips = `[...document.querySelectorAll('ul[aria-label="Files to send"] li')].map((li) => li.innerText.replace(/\\s+/g, ' ').trim())`;
const composer = `document.querySelector('textarea[placeholder^="Message #"]')`;
// The box of the place shown, a channel's or a DM's.
const box = `document.querySelector('textarea[data-message-box]')`;
const picker = `document.querySelector('[role=dialog][data-share-picker]')`;

// sharePicker waits for a share's picker saying it has files files and
// text, with an input for the files where there are any, and gives what it
// says.
async function sharePicker(files, text) {
    const what = await waitFor(() => b.eval(`${picker}?.querySelector('[data-share-what]')?.innerText.replace(/\\s+/g, ' ').trim()`), "the share's picker");
    const count = files === 0 ? '' : files === 1 ? '1 file' : `${files} files`;
    if (!what.startsWith(count) || !what.includes(text.replace(/\s+/g, ' ').slice(0, 40))) throw new Error(`the picker says "${what}"`);
    if ((await b.eval(`!!document.querySelector('input[type=file][data-share-files]')`)) !== files > 0) throw new Error(`its input, for ${files} files`);
    return what;
}

// holds waits for the box to hold text and files files, each uploaded.
const holds = (text, files) => waitFor(() => b.eval(`(() => {
    const chips = [...document.querySelectorAll('ul[aria-label="Files to send"] li')];
    return !${picker} && ${box}?.value === ${JSON.stringify(text)} && chips.length === ${files} && !chips.some((c) => c.querySelector('progress'));
})()`), `the box to hold "${text}" and ${files} files`, 60000);

// send sends what the composer holds with its button, as a finger does:
// a touch screen's ↵ starts a line.
async function send() {
    const where = () => b.eval(`(() => {
        const button = document.querySelector('button[aria-label="Send"]');
        if (!button || button.disabled) return null;
        const r = button.getBoundingClientRect();
        return [r.left + r.width / 2, r.top + r.height / 2];
    })()`);
    let at = await waitFor(where, 'the send button');
    // The keyboard moves the button as it comes and goes, and comes up to
    // 0.6 s after the box takes the focus: the tap is where the button has
    // rested for longer than that.
    for (let i = 0, rested = 0; i < 40 && rested < 6; i++) {
        await new Promise((r) => setTimeout(r, 150));
        const now = await where();
        rested = now && now[0] === at[0] && now[1] === at[1] ? rested + 1 : 0;
        if (now) at = now;
    }
    await b.tap(at[0], at[1]);
}

try {
    switch (command) {
        case 'paired': {
            const status = await waitFor(() => b.eval(`fetch('/api/status').then((r) => r.status)`).then((s) => s === 200 && s), 'the page to be paired');
            console.log(`paired: the page at ${new URL(b.url).origin} answers ${status}`);
            break;
        }
        case 'general': {
            const path = await b.eval(`(async () => {
                const den = (await (await fetch('/api/dens')).json()).dens[0].den_id;
                const state = await (await fetch('/api/dens/' + den + '/state')).json();
                return '/den/' + den + '/' + state.channels.find((c) => c.name === 'general').id;
            })()`);
            await b.eval(`history.pushState(null, '', ${JSON.stringify(path)}), dispatchEvent(new PopStateEvent('popstate')), true`);
            await waitFor(() => b.eval(`!!${composer}`), "general's composer");
            console.log('general: open');
            break;
        }
        case 'say': {
            await b.eval(`${composer}.focus(), true`);
            await b.type(arg);
            await send();
            await waitFor(async () => (await b.eval(messages)).some((m) => m.includes(arg)), `"${arg}" in the channel`);
            console.log(`say: "${arg}" went`);
            break;
        }
        case 'heard': {
            await waitFor(async () => (await b.eval(messages)).some((m) => m.includes(arg)), `"${arg}" to arrive`);
            console.log(`heard: "${arg}"`);
            break;
        }
        case 'photo': {
            const before = await b.eval(newest);
            await b.attach('input[type=file][multiple]', [arg]);
            // The page strips the photo, and makes its smaller copy, before
            // the chip says what goes.
            const chip = await waitFor(async () => {
                const c = await b.eval(chips);
                return c.length === 1 && c[0].includes('· smaller') ? c[0] : null;
            }, 'the photo to settle on its smaller copy', 60000);
            await b.eval(`${composer}.focus(), true`);
            await send();
            await waitFor(async () => (await b.eval(chips)).length === 0 && (await b.eval(newest)) !== before, 'the photo to go');
            const shown = await waitFor(() => b.eval(`[...document.querySelectorAll('[data-id]')].at(-1)?.querySelector('img')?.complete`), 'the photo in the channel');
            console.log(`photo: went as "${chip}", shown ${shown}`);
            break;
        }
        case 'download': {
            await b.eval(`[...document.querySelectorAll('[data-id]')].at(-1).querySelector('img').click(), true`);
            const link = await waitFor(() => b.eval(`(() => {
                const a = [...document.querySelectorAll('[role=dialog] a[download]')].find((a) => a.textContent.trim() === 'Download');
                return a && a.getAttribute('download');
            })()`), "the viewer's Download");
            await b.eval(`[...document.querySelectorAll('[role=dialog] a[download]')].find((a) => a.textContent.trim() === 'Download').click(), true`);
            await sleep(500);
            await b.eval(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })), true`);
            console.log(`download: asked for ${link}`);
            break;
        }
        case 'at': {
            const [den, channel, message] = arg.split('/');
            await waitFor(() => b.eval(`location.pathname === '/den/${den}/${channel}' && location.hash === '' &&
                !!document.querySelector('[data-id="${message}"]')`), `the page at message ${message}`);
            console.log(`at: the page shows the DM at message ${message}`);
            break;
        }
        case 'picker': {
            const says = await sharePicker(Number(arg), rest[0] ?? '');
            // The e2e's Back comes next, sooner than any member's. The
            // picker takes the focus from the message box, and while
            // Android puts that box's keyboard away, for 0.2 s that ended
            // 0.6 s after the share came, Back is the keyboard's: a run
            // whose Back fell inside it left the picker open. Back then
            // closes the picker by its entry in the page's history.
            await waitFor(() => b.eval(`history.state?.trail?.at(-1)?.k === 'layer'`), "the picker's entry in the page's history", 5000).catch(() => {});
            await sleep(1000);
            console.log(`picker: says "${says}"`);
            break;
        }
        case 'share': {
            const [files, text] = [Number(rest[0]), rest[1] ?? ''];
            await sharePicker(files, text);
            // The member's tap on the place, which opens the chooser the
            // shell answers with the share's files. A share that started
            // the app lists a den's places once the den connects.
            const at = await waitFor(() => b.eval(`(() => {
                const row = [...${picker}.querySelectorAll('[data-switch]')].find((r) => [...r.querySelectorAll('span')].some((s) => s.textContent === ${JSON.stringify(arg)}));
                if (!row) return null;
                row.scrollIntoView({ block: 'nearest' });
                const r = row.getBoundingClientRect();
                return [r.left + r.width / 2, r.top + r.height / 2];
            })()`), `a place named ${arg} in the picker`);
            await b.tap(at[0], at[1]);
            await holds(text, files);
            console.log(`share: ${arg}'s box holds "${text}" and ${files} files`);
            break;
        }
        case 'refused': {
            // A tap on a place whose files the shell won't give: the
            // picker stays, saying so, and nothing lands in a box.
            const at = await waitFor(() => b.eval(`(() => {
                const row = [...${picker}.querySelectorAll('[data-switch]')].find((r) => [...r.querySelectorAll('span')].some((s) => s.textContent === ${JSON.stringify(arg)}));
                if (!row) return null;
                row.scrollIntoView({ block: 'nearest' });
                const r = row.getBoundingClientRect();
                return [r.left + r.width / 2, r.top + r.height / 2];
            })()`), `a place named ${arg} in the picker`);
            await b.tap(at[0], at[1]);
            await waitFor(() => b.eval(`/The shared files couldn't be read\\./.test(${picker}?.innerText || '')`), 'the picker saying the files couldn\'t be read', 20000);
            console.log(`refused: ${arg} got no file`);
            break;
        }
        case 'unpicked': {
            await waitFor(async () => !(await b.eval(`!!${picker}`)), 'no share picker');
            console.log('unpicked: no share picker');
            break;
        }
        case 'box': {
            await holds(arg, Number(rest[0]));
            console.log(`box: holds "${arg}" and ${rest[0]} files`);
            break;
        }
        case 'sent': {
            const before = await b.eval(newest);
            await b.eval(`${box}.focus(), true`);
            await send();
            const names = JSON.stringify(rest);
            await waitFor(() => b.eval(`(() => {
                const m = [...document.querySelectorAll('[data-id]')].at(-1);
                if (!m || m.dataset.id === ${JSON.stringify(before)} || ${box}?.value !== '') return false;
                const text = m.innerText.replace(/\\s+/g, ' ');
                const shown = (n) => (n.endsWith('.jpg') ? [...m.querySelectorAll('button[aria-label]')].some((t) => t.getAttribute('aria-label') === 'Open ' + n) : text.includes(n));
                return text.includes(${JSON.stringify(arg)}) && ${names}.every(shown);
            })()`), `the message "${arg}" with ${rest.length} files`, 60000);
            console.log(`sent: "${arg}" with ${rest.length} files`);
            break;
        }
        default:
            console.error(`no command ${command}`);
            process.exitCode = 2;
    }
} catch (e) {
    console.error(`${command}: ${e.message}`);
    // What the page showed, for the logs.
    // With where the focus is, what's open, and whether the message box
    // and Send can be reached: on screen, and in nothing inert.
    const shown = await b.eval(`JSON.stringify({ path: location.pathname, box: ${box}?.value ?? null,
        alerts: [...document.querySelectorAll('[role=alert]')].map((a) => a.innerText.trim()),
        focus: document.activeElement?.tagName + (document.activeElement?.getAttribute('aria-label') ? ' ' + document.activeElement.getAttribute('aria-label') : ''),
        dialogs: [...document.querySelectorAll('[role=dialog]')].map((d) => d.getAttribute('aria-label')),
        inert: [...document.querySelectorAll('[inert]')].map((e) => e.tagName + (e.dataset.pane ? ' pane ' + e.dataset.pane : '') + ' ' + (e.className || '').slice(0, 40)).slice(0, 8),
        reach: (() => { const send = document.querySelector('button[aria-label="Send"]'); const r = send?.getBoundingClientRect();
            const hit = r ? document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) : null;
            return { send: r ? [Math.round(r.left), Math.round(r.top), Math.round(r.width)] : null, disabled: send?.disabled ?? null,
                hit: hit ? hit.tagName + ' ' + (hit.getAttribute('aria-label') || '') : null, boxInert: !!${box}?.closest('[inert]'), wide: innerWidth, tall: innerHeight }; })(),
        text: document.body.innerText.replace(/\\s+/g, ' ').slice(-400) })`).catch(() => '');
    if (shown) console.error(`${command}: the page showed ${shown}`);
    process.exitCode = 1;
} finally {
    b.close();
}

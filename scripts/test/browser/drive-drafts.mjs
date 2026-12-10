// The drafts check, as bob in the browser named. He writes half a message
// in general and goes to random: its box is empty, general's row gains a
// pencil, and nothing of what he wrote is in the browser's storage. In
// random he starts a reply with a photo, and each box holds its own as he
// goes between them, the open one's row unmarked. A video attached in
// general goes on uploading after he leaves, is there when he comes back,
// and goes with the message he sends, which empties the draft and takes
// its pencil. A poll half written comes back too. In Direct messages a
// DM's draft and the notes' each mark their row and come back. At 390
// pixels the list shows a draft's pencil within the screen. A reload
// empties every draft.
//
//   run.sh drafts chromium|firefox
import { setTimeout as sleep } from 'node:timers/promises';
import { BOB, HOME, checks, launch, lib, openDMs, pair, waitFor } from './browsers.mjs';

const [, , which] = process.argv;
const { DEN: den, GENERAL: general, RANDOM_CHANNEL: random, DM: dm } = process.env;
const c = checks();
const report = c.report;
const step = (what) => console.error(`.. ${what}`);
const q = (s) => JSON.stringify(s);

const b = await launch(which, which === 'chromium' ? 9591 : 9592, { hover: true });
const BOX = `document.querySelector('textarea[data-message-box]')`;
const ROW = (id) => `document.querySelector('[data-channel-row="${id}"]')`;
const DM_ROW = `document.querySelector('[data-dms-item]')`;
const NOTES = `document.querySelector('[data-notes-row]')`;
const CHIPS = `document.querySelector('ul[aria-label="Files to send"]')`;
const POLL = `document.querySelector('[data-poll-editor]')`;
const box = () => b.eval(`${BOX}?.value ?? null`);
const click = (expr) => b.eval(`(() => { const el = ${expr}; if (!el) return 'missing'; el.click(); return 'clicked'; })()`, true);
// marked says whether a row shows a draft: its attribute, its pencil, and
// the word in its button's label.
const marked = (row) => b.eval(`(() => { const r = ${row}; if (!r) return null;
    return JSON.stringify({ draft: r.hasAttribute('data-draft'), pencil: !!r.querySelector('[data-draft-mark]'),
        label: /draft/i.test(r.querySelector('button')?.getAttribute('aria-label') || '') }); })()`).then((v) => (v ? JSON.parse(v) : null));
const isMarked = (m) => !!m && m.draft && m.pencil && m.label;
const unmarked = (m) => !!m && !m.draft && !m.pencil;
// opens a channel by its row, and waits for its box.
async function opens(id, text) {
    await click(`${ROW(id)}.querySelector('button')`);
    return waitFor(async () => (await b.eval(`location.pathname.endsWith('/${id}')`)) && (await box()) === text, `the channel's box holding ${q(text)}`, 8000).catch(() => false);
}
const writes = async (text) => {
    await b.eval(`${BOX}.focus(), true`);
    await b.type(text);
};
// chips are the files waiting to go, by name, and whether each is done:
// it shows a size and no bar.
const chips = () => b.eval(`JSON.stringify([...(${CHIPS}?.querySelectorAll('li') || [])].map((li) => ({
    name: li.textContent, done: !li.querySelector('progress') && /[0-9] (B|KB|MB)/.test(li.textContent) })))`).then(JSON.parse);
// stored is everything the browser keeps for the page, as one string.
const stored = () => b.eval(`JSON.stringify([Object.entries(localStorage), Object.entries(sessionStorage), document.cookie, history.state, location.href])`);
const newest = (channel) => JSON.parse(lib('api', 'bob', 'GET', `/api/dens/${den}/channels/${channel}/messages?limit=1`)).messages.at(-1);
const state = () => JSON.parse(lib('api', 'bob', 'GET', `/api/dens/${den}/state`));

try {
    await pair(b, BOB);
    await b.go(`http://localhost:${BOB.port}/den/${den}/${general}`);
    await waitFor(() => b.eval(`!!${BOX} && document.querySelectorAll('[data-id]').length > 0`), "general's messages");

    step("half a message in general stays there: random's box is empty, general's row gains a pencil, and the browser keeps none of it");
    await writes('half a thought');
    const open = await marked(ROW(general));
    const moved = await opens(random, '');
    const left = await waitFor(async () => { const m = await marked(ROW(general)); return isMarked(m) ? m : null; }, "general's pencil", 5000).catch(() => marked(ROW(general)));
    const kept = await stored();
    report(unmarked(open) && moved === true && isMarked(left) && unmarked(await marked(ROW(random))) && !kept.includes('half a thought'),
        `the open row has no pencil (${q(open)}); random opens empty (${moved}); general's row is marked (${q(left)}); and storage holds nothing of it (${!kept.includes('half a thought')})`);
    await b.shot(`${HOME}/shot-drafts-${which}-pencil.png`);

    step('a reply with a photo in random, and each box holds its own as bob goes between them');
    await click(`[...document.querySelectorAll('[data-id]')].find((r) => r.textContent.includes('Alice in random'))?.querySelector('button[aria-label="Message actions"]')`);
    await waitFor(() => b.eval(`!!document.querySelector('[role=menu][aria-label="Message actions"]')`), 'the menu');
    await click(`[...document.querySelectorAll('[role=menu][aria-label="Message actions"] [role=menuitem]')].find((x) => x.textContent.trim() === 'Reply')`);
    await waitFor(() => b.eval(`!!document.querySelector('button[aria-label="Cancel reply"]')`), 'the reply');
    await writes('and an answer');
    await b.attach('input[type=file][multiple]', [`${HOME}/photo.jpg`]);
    await waitFor(async () => (await chips()).length === 1 && (await chips())[0].done, "the photo's upload", 30000);
    const back = await opens(general, 'half a thought');
    const randomLeft = await marked(ROW(random));
    const again = await opens(random, 'and an answer');
    const held = { reply: await b.eval(`!!document.querySelector('button[aria-label="Cancel reply"]')`), chips: await chips() };
    report(back === true && isMarked(randomLeft) && again === true && held.reply && held.chips.length === 1 && held.chips[0].done,
        `general has its words back (${back}) with random marked (${q(randomLeft)}); random has its words (${again}), its reply and its photo, uploaded: ${q(held)}`);

    step("a video attached in general goes on uploading after bob leaves, and goes with the message he sends, which takes the pencil");
    await opens(general, 'half a thought');
    await b.attach('input[type=file][multiple]', [`${HOME}/videos/iphone-x-h264.mov`]);
    await waitFor(async () => (await chips()).length === 1, "the video's chip", 10000);
    const before = await chips();
    await opens(random, 'and an answer');
    await sleep(1500);
    await opens(general, 'half a thought');
    const after = await waitFor(async () => { const l = await chips(); return l.length === 1 && l[0].done ? l : null; }, "the video's upload, done after leaving", 120000).catch(() => chips());
    const was = newest(general)?.id;
    await b.eval(`${BOX}.focus(), true`);
    await b.key('Enter');
    const sent = await waitFor(() => { const m = newest(general); return m && m.id !== was ? m : null; }, "bob's message at the den", 20000).catch(() => null);
    await opens(random, 'and an answer');
    const cleared = await waitFor(async () => { const m = await marked(ROW(general)); return unmarked(m) ? m : null; }, "general's pencil gone", 5000).catch(() => marked(ROW(general)));
    const emptied = await opens(general, '');
    report(before.length === 1 && after.length === 1 && after[0].done && sent?.text === 'half a thought' && sent.attachments?.length === 1 && unmarked(cleared) && emptied === true &&
        (await chips()).length === 0,
        `the chip was there as he left (${q(before)}) and done when he came back (${q(after)}); the den has ${q(sent?.text)} with ${sent?.attachments?.length} file; general's pencil is gone (${q(cleared)}) and its box empty (${emptied})`);

    step('a poll half written comes back');
    await click(`document.querySelector('button[aria-label="Add to this message"]')`);
    await click(`[...document.querySelectorAll('[role=menuitem]')].find((x) => x.textContent.trim() === 'Poll')`);
    await waitFor(() => b.eval(`!!${POLL}`), 'the poll editor');
    const setValue = (field, value) => b.eval(`(() => { const el = ${field}; Object.getOwnPropertyDescriptor(el.constructor.prototype, 'value').set.call(el, ${q(value)});
        el.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
    await setValue(`${POLL}.querySelector('[data-choice-input="0"]')`, 'Tacos');
    await setValue(`${POLL}.querySelector('[data-choice-input="1"]')`, 'Pho');
    await writes('Lunch?');
    await opens(random, 'and an answer');
    const pollMark = await marked(ROW(general));
    await opens(general, 'Lunch?');
    const poll = await b.eval(`JSON.stringify([...(${POLL}?.querySelectorAll('[data-choice-input]') || [])].map((i) => i.value))`).then(JSON.parse);
    report(isMarked(pollMark) && poll[0] === 'Tacos' && poll[1] === 'Pho', `the poll marks its row (${q(pollMark)}) and comes back with its question and choices: ${q(poll)}`);

    step("a DM's draft and the notes' each mark their row in Direct messages, and come back");
    // By the rail's slot: an address typed opens the place last kept.
    await openDMs(b, den);
    await waitFor(() => b.eval(`!!${DM_ROW} && !!${NOTES}`), 'the DMs list');
    await click(`${DM_ROW}.querySelector('button[data-dms-row]')`);
    await waitFor(() => b.eval(`!!${BOX} && document.querySelectorAll('[data-id]').length > 0`), "the DM's messages");
    await writes('just between us');
    await click(`${NOTES}.querySelector('button')`);
    await waitFor(async () => (await b.eval(`!!${BOX}`)) && (await box()) === '', "the notes' empty box", 15000);
    const dmMark = await waitFor(async () => { const m = await marked(DM_ROW); return isMarked(m) ? m : null; }, "the DM's pencil", 5000).catch(() => marked(DM_ROW));
    await writes('note to self');
    await click(`${DM_ROW}.querySelector('button[data-dms-row]')`);
    const dmBack = await waitFor(async () => (await box()) === 'just between us', "the DM's words back", 8000).catch(() => false);
    const notesMark = await waitFor(async () => { const m = await marked(NOTES); return m?.draft && m.pencil ? m : null; }, "the notes' pencil", 5000).catch(() => marked(NOTES));
    report(isMarked(dmMark) && dmBack === true && notesMark?.draft && notesMark.pencil,
        `the DM's row is marked while the notes are open (${q(dmMark)}), its words come back (${dmBack}), and the notes' row is marked then (${q(notesMark)})`);
    const sealed = await stored();
    report(!sealed.includes('just between us') && !sealed.includes('note to self') && !sealed.includes('Lunch?'), "and the browser's storage holds none of the drafts");

    step('at 390 pixels the list shows the pencil within the screen');
    if (which === 'chromium') await b.cdp('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    else await b.bidi('browsingContext.setViewport', { context: b.context, viewport: { width: 390, height: 844 } });
    // The list first, so Back from the channel is the page's own.
    await b.go(`http://localhost:${BOB.port}/den/${den}`);
    await waitFor(() => b.eval(`!!${ROW(random)}`), "the den's list at 390 pixels");
    await click(`${ROW(random)}.querySelector('button')`);
    await waitFor(async () => (await b.eval(`location.pathname.endsWith('/${random}')`)) && (await box()) === '', "random's box at 390 pixels");
    await writes('from a phone');
    await b.eval('(setTimeout(() => history.back()), true)');
    const narrow = await waitFor(async () => {
        const v = await b.eval(`(() => { const m = ${ROW(random)}?.querySelector('[data-draft-mark]'); if (!m) return null; const r = m.getBoundingClientRect();
            return JSON.stringify({ left: Math.round(r.left), right: Math.round(r.right), width: Math.round(r.width), wide: window.innerWidth }); })()`);
        return v ? JSON.parse(v) : null;
    }, "random's pencil in the phone's list", 8000).catch(() => null);
    await b.shot(`${HOME}/shot-drafts-${which}-phone.png`);
    report(narrow && narrow.width > 0 && narrow.left >= 0 && narrow.right <= narrow.wide, `the phone's list marks random within its ${narrow?.wide} pixels: ${q(narrow)}`);

    step('a reload empties every draft');
    await b.go(`http://localhost:${BOB.port}/den/${den}`);
    await waitFor(() => b.eval(`!!${ROW(random)}`), 'the list after the reload');
    const none = await b.eval(`document.querySelectorAll('[data-draft], [data-draft-mark]').length`);
    await click(`${ROW(random)}.querySelector('button')`);
    await waitFor(() => b.eval(`location.pathname.endsWith('/${random}') && !!${BOX}`), "random's box after the reload");
    const reloaded = await box();
    report(reloaded === '' && none === 0 && state().channels.some((ch) => ch.id === dm), `after a reload random's box holds ${q(reloaded)} and ${none} rows are marked`);
} catch (e) {
    c.fail(e);
}
await sleep(100);
await b.close().catch(() => {});
c.finish();

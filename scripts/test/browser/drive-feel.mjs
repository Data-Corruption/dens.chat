// The feel check, of what makes the page feel right on the paths used
// most, as bob in the browser named, alice in Chromium beside him in the
// call, against a den 25 ms away each way (feel-prep.sh):
//
//   - the list still: the row being read stays where it is while others
//     write, react and edit above it, and while older pages load;
//   - a send: bob's own message takes its place once, its pending row the
//     shape its message has, so the list grows by that row and never back;
//   - the focus: a letter typed after a click on a message, after the
//     viewer's Escape and after an edit lands in the message box;
//   - the dialogs: each takes the focus, keeps Tab inside it, closes on
//     Escape, one layer a press, and gives the focus back;
//   - the keys: PageUp and PageDown from the message box move the list,
//     and End in an empty box goes to the newest;
//   - links: underlined on a theme whose primary barely reads;
//   - unread: a channel opened with unread messages has a bar that leads
//     to where they start; a channel left partway up reopens there; and a
//     quote's jump offers the way back;
//   - a call: Members at the foot's left edge, a share's mute kept and its
//     restart watched again, a member muted here marked and still muted
//     once they rejoin, and who is talking named outside the call's den.
//
// It judges places in pixels and what the page draws, never how long
// something took.
//
//   run.sh feel chromium|firefox
import { setTimeout as sleep } from 'node:timers/promises';
import { ALICE, BOB, HOME, checks, launch, lib, pair, waitFor } from './browsers.mjs';

const [, , which] = process.argv;
const { DEN: den, GENERAL: general, RANDOM_ID: random, LOUNGE: lounge, DM: dm, DELAY: delay } = process.env;
const c = checks();
const step = (what) => console.error(`.. ${what}`);
const may = (p) => p.catch(() => false);

const b = await launch(which, which === 'chromium' ? 9571 : 9572, { size: [1280, 800], hover: true, media: true, screen: true });
let a = null;
const shot = (name, on = b) => on.shot(`${HOME}/shot-feel-${which}-${name}.png`).catch(() => {});
const origin = `http://localhost:${BOB.port}`;
const ev = (x, on = b) => on.eval(x, true);

const LIST = `document.querySelector('[data-scroller]')`;
const BOX = `document.querySelector('textarea[data-message-box]')`;
const ROWS = `[...${LIST}.querySelectorAll('[data-id]')]`;
const DIALOGS = `[...document.querySelectorAll('[role=dialog]')].filter((d) => d.getClientRects().length > 0)`;
// Where the focus is, in words: the body, the message box, or what has it
// and whether that's in a dialog.
const FOCUS = `(() => { const a = document.activeElement; if (!a || a === document.body) return 'body';
    return (a.matches('[data-message-box]') ? 'the message box' : a.tagName.toLowerCase() + (a.getAttribute('aria-label') ? ' "' + a.getAttribute('aria-label') + '"' : ''))
        + (a.closest('[role=dialog]') ? ' in a dialog' : ''); })()`;
const IN_LIST = (name) => `[...document.querySelectorAll('nav[aria-label=Channels] button')].find((x) => x.textContent.trim() === ${JSON.stringify(name)})`;
const fromEnd = () => ev(`Math.round(${LIST}.scrollHeight - ${LIST}.scrollTop - ${LIST}.clientHeight)`);

const centerOf = (x, on = b) => ev(`(() => { const e = ${x}; if (!e) return null; e.scrollIntoView({ block: 'nearest' }); const r = e.getBoundingClientRect();
    return [r.left + Math.min(r.width / 2, 40), r.top + r.height / 2]; })()`, on);
async function clickOn(x, on = b) {
    const at = await centerOf(x, on);
    if (!at) throw new Error(`nothing to click: ${x}`);
    await on.click(at[0], at[1]);
    await sleep(300);
}
async function open(channel, name) {
    await b.go(`${origin}/den/${den}/${channel}`);
    await waitFor(() => ev(`!!${LIST} && ${ROWS}.length > 0 && (${BOX}?.placeholder || '').includes(${JSON.stringify(name)})`), `#${name}'s rows`);
    await sleep(600);
}
// toChannel goes to a channel by its row in the list, as a member does.
async function toChannel(name) {
    await clickOn(IN_LIST(name));
    await waitFor(() => ev(`(${BOX}?.placeholder || '').includes(${JSON.stringify(name)}) && ${ROWS}.length > 0`), `#${name} from the list`);
    await sleep(500);
}
const say = (who, channel, text) => lib('send', who, channel, text);
const typed = () => ev(`${BOX}.value`);
// clear empties the message box, as the member's own keys would.
const clear = () => ev(`(() => { const t = ${BOX}; Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(t, '');
    t.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
// part runs a part of the check, and a part that throws is one BAD line:
// the parts after it still run.
async function part(name, fn) {
    step(name);
    try {
        await fn();
    } catch (e) {
        c.report(false, `${name}: ${e.message}`);
        await shot(`${name}-failed`);
    }
}

try {
    await pair(b, BOB);
    const state = JSON.parse(await ev(`fetch('/api/dens/${den}/state').then((r) => r.text())`));
    const aliceID = state.members.find((m) => m.username === 'alice').id;

    // The row a reader's eye is on: the first whose top is under the
    // list's top edge, and how far under.
    const TOP = `(() => { const box = ${LIST}; const top = box.getBoundingClientRect().top;
        for (const el of box.querySelectorAll('[data-id]')) { const r = el.getBoundingClientRect(); if (r.top > top + 8) return { id: el.dataset.id, offset: r.top - top, height: box.scrollHeight }; }
        return null; })()`;
    const rowAt = (id) => ev(`(() => { const box = ${LIST}; const el = box.querySelector('[data-id="${id}"]');
        return el ? { offset: el.getBoundingClientRect().top - box.getBoundingClientRect().top, height: box.scrollHeight } : null; })()`);
    const up = (px) => ev(`(() => { const b = ${LIST}; b.scrollTop = b.scrollHeight - b.clientHeight - ${px}; return Math.round(b.scrollTop); })()`);
    // held reports how far the row being read moved over an act, and how
    // much the list grew, which shows the act drew.
    async function held(what, act, wait = 1500) {
        const before = await ev(TOP);
        await act();
        await sleep(wait);
        const after = await rowAt(before.id);
        const shift = after ? Math.round((after.offset - before.offset) * 10) / 10 : NaN;
        c.report(shift === 0, `${what}: the row being read moved ${shift} px, the list ${after ? after.height - before.height : '?'} px taller`);
    }

    await part('the list still while others write', async () => {
        await open(random, 'random');
        await up(900);
        await sleep(400);
        await held('reading up while alice posts five', async () => {
            for (let i = 1; i <= 5; i++) say('alice', random, `feel: post ${i}`);
        });
        // A message above the view, of alice's, reacted to and then grown by an edit.
        await up(700);
        await sleep(400);
        const above = await ev(`(() => { const box = ${LIST}; const top = box.getBoundingClientRect().top;
            return [...box.querySelectorAll('[data-id]')].filter((el) => el.getBoundingClientRect().bottom < top - 4).map((el) => el.dataset.id); })()`);
        const page = JSON.parse(await ev(`fetch('/api/dens/${den}/channels/${random}/messages?around=${above.at(-3)}&limit=50').then((r) => r.text())`)).messages || [];
        const target = page.filter((m) => above.includes(m.id) && m.author_id === aliceID && (m.text || '').length > 0 && !(m.attachments || []).length).at(-1);
        if (!target) throw new Error(`none of alice's messages above the view, of ${above.length} rows there`);
        await held('a reaction on a message above', async () => {
            lib('api', 'alice', 'POST', `/api/dens/${den}/messages/${target.id}/reactions?channel=${random}`, JSON.stringify({ emoji: '👍', on: true }));
        });
        await held('an edit that makes a message above six lines taller', async () => {
            lib('api', 'alice', 'PATCH', `/api/dens/${den}/messages/${target.id}?channel=${random}`,
                JSON.stringify({ revision: target.revision, text: `${target.text}\nline two\nline three\nline four\nline five\nline six\nline seven` }));
        });
        const drawn = await ev(`${LIST}.querySelector('[data-id="${target.id}"]')?.textContent.includes('line seven')`);
        c.report(drawn, 'and the edit drew, above the view');
    });

    await part('the list still while older pages load', async () => {
        await open(random, 'random');
        // A wheel's worth at a time toward the top, one row watched against
        // the view over the frames after each step.
        const trace = JSON.parse(await ev(`(async () => { const box = ${LIST}; let worst = 0; const rows0 = box.querySelectorAll('[data-id]').length; let most = rows0; let first = box.querySelector('[data-id]')?.dataset.id;
            let pages = 0;
            for (let step = 0; step < 80; step++) {
                box.scrollTop = Math.max(0, box.scrollTop - 240);
                const top = box.getBoundingClientRect().top;
                let mark = null;
                for (const el of box.querySelectorAll('[data-id]')) { const r = el.getBoundingClientRect(); if (r.top > top + 8) { mark = { el, y: r.top }; break; } }
                for (let f = 0; f < 6; f++) {
                    await new Promise((r) => requestAnimationFrame(r));
                    if (mark && mark.el.isConnected) { const y = mark.el.getBoundingClientRect().top; worst = Math.max(worst, Math.abs(y - mark.y)); mark.y = y; }
                }
                const now = box.querySelector('[data-id]')?.dataset.id;
                if (now !== first) { pages++; first = now; }
                most = Math.max(most, box.querySelectorAll('[data-id]').length);
                if (pages >= 2 && step > 20) break;
            }
            return JSON.stringify({ worst: Math.round(worst * 10) / 10, pages, rows0, most }); })()`));
        c.report(trace.pages >= 2 && trace.worst <= 1, `scrolling up through ${trace.pages} older pages, the row being read moved ${trace.worst} px at most between frames`);
    });

    // sent sends text from the box by its own keys, and watches the list a
    // frame at a time as it goes: what the pending row measured, what the
    // sent row does, and each height the list took.
    async function sent(text) {
        await ev(`${BOX}.focus(), true`);
        await b.type(text);
        await ev(`(() => { const box = ${LIST}; const before = new Set([...box.querySelectorAll('[data-id]')].map((r) => r.dataset.id));
            const mark = [...box.querySelectorAll('[data-id]')].at(-1); const y0 = mark.getBoundingClientRect().top; const h0 = box.scrollHeight;
            const t = { frames: [], done: false };
            window.__feel = t;
            const t0 = performance.now();
            const tick = () => {
                const pending = box.querySelector('[data-pending]');
                const row = [...box.querySelectorAll('[data-id]')].find((r) => !before.has(r.dataset.id));
                t.frames.push({ grew: Math.round((box.scrollHeight - h0) * 10) / 10, mark: Math.round((mark.getBoundingClientRect().top - y0) * 10) / 10,
                    pending: pending ? Math.round(pending.getBoundingClientRect().height * 10) / 10 : null, row: row ? Math.round(row.getBoundingClientRect().height * 10) / 10 : null });
                if (performance.now() - t0 > 1500) { t.done = true; return; }
                requestAnimationFrame(tick); };
            requestAnimationFrame(tick); return true; })()`);
        await b.key('Enter');
        await waitFor(() => ev('window.__feel.done'), 'the frames after a send', 10000);
        const frames = JSON.parse(await ev('JSON.stringify(window.__feel.frames)'));
        const uniq = (xs) => [...new Set(xs)];
        const out = {
            grew: uniq(frames.map((f) => f.grew)), mark: uniq(frames.map((f) => f.mark)),
            pending: uniq(frames.map((f) => f.pending).filter((p) => p !== null)), row: uniq(frames.map((f) => f.row).filter((r) => r !== null)),
            pendingFrames: frames.filter((f) => f.pending !== null).length,
        };
        // The list grows once, to the height it keeps, and the row before
        // the message moves once, by as much, or not at all: each takes one
        // value besides where it started.
        const once = (xs) => xs.filter((x) => x !== 0).length <= 1;
        out.still = once(out.grew) && once(out.mark) && (out.mark.at(-1) === 0 || Math.abs(out.grew.at(-1) + out.mark.at(-1)) <= 1);
        out.shaped = out.pending.length === 1 && out.row.length === 1 && Math.abs(out.pending[0] - out.row[0]) <= 0.5;
        return out;
    }

    await part(`a send, the den ${delay} ms away each way`, async () => {
        await open(general, 'general');
        // Alice writes, so bob's next message starts a run of his own.
        say('alice', general, 'feel: a line of alice, before bob writes');
        await waitFor(() => ev(`${ROWS}.at(-1).textContent.includes('a line of alice')`), "alice's line");
        await sleep(400);
        const head = await sent('feel: mine, the first of a run');
        c.report(head.pendingFrames > 0, `the den's answer took ${head.pendingFrames} frames to come: the delay is in effect`);
        c.report(head.shaped && head.still, `a message that starts a run: its pending row ${head.pending} px tall, its row ${head.row}; the list's height went ${head.grew}, the row before it ${head.mark}`);
        await sleep(400);
        const line = await sent('feel: mine, continuing the run');
        c.report(line.shaped && line.still, `a message that continues the run: its pending row ${line.pending} px tall, its row ${line.row}; the list's height went ${line.grew}, the row before it ${line.mark}`);
        c.report(line.row[0] < head.row[0], `and it's a line, ${line.row} px against the head's ${head.row}`);
        await shot('sent');
    });

    await part('the focus', async () => {
        await open(general, 'general');
        c.report((await ev(FOCUS)) === 'the message box', `a channel opened on a desktop has the focus in ${await ev(FOCUS)}`);
        // A click on a message's words, then a letter, by its key.
        await clickOn(`${ROWS}.filter((r) => r.querySelector('p')).at(-1).querySelector('p')`);
        const after = await ev(FOCUS);
        await b.key('h');
        await sleep(300);
        c.report((await typed()) === 'h' && (await ev(FOCUS)) === 'the message box', `after a click on a message the focus is on ${after}, and a letter typed lands in the box: ${JSON.stringify(await typed())}`);
        await clear();
        // The viewer, opened on a photo, closed by Escape.
        await clickOn(`${ROWS}.map((r) => [...r.querySelectorAll('img')].find((i) => i.getBoundingClientRect().width > 100)).filter(Boolean).at(-1)`);
        await waitFor(() => ev(`${DIALOGS}.length === 1`), 'the viewer');
        const inViewer = await ev(FOCUS);
        await b.key('Escape');
        await waitFor(() => ev(`${DIALOGS}.length === 0`), 'the viewer closed by Escape', 5000);
        const afterViewer = await ev(FOCUS);
        await b.key('h');
        await sleep(300);
        c.report(/in a dialog$/.test(inViewer) && (await typed()) === 'h', `the viewer holds the focus (${inViewer}); after its Escape the focus is on ${afterViewer}, and a letter typed lands in the box: ${JSON.stringify(await typed())}`);
        await clear();
        // An edit, by Up in the empty box, cancelled and then saved.
        await ev(`${BOX}.focus(), true`);
        await b.key('ArrowUp');
        await waitFor(() => ev(`document.activeElement?.tagName === 'TEXTAREA' && !document.activeElement.matches('[data-message-box]')`), "the edit's box", 5000);
        await b.key('Escape');
        await sleep(400);
        const cancelled = await ev(FOCUS);
        await b.key('ArrowUp');
        await may(waitFor(() => ev(`document.activeElement?.tagName === 'TEXTAREA' && !document.activeElement.matches('[data-message-box]')`), "the edit's box again", 5000));
        await b.key('Enter');
        await sleep(600);
        const saved = await ev(FOCUS);
        c.report(cancelled === 'the message box' && saved === 'the message box', `an edit cancelled leaves the focus on ${cancelled}, and one saved on ${saved}`);
        await b.key('h');
        await sleep(300);
        c.report((await typed()) === 'h', `and a letter typed after it lands in the box: ${JSON.stringify(await typed())}`);
        await clear();
    });

    // dialog opens a dialog by act, and checks that it took the focus, that
    // tabs presses of Tab never leave it, that Escape closes it alone, and
    // where the focus is then.
    async function dialog(name, act, { tabs = 12, back = '' } = {}) {
        const before = await ev(FOCUS);
        await act();
        const opened = await may(waitFor(() => ev(`${DIALOGS}.length === 1`), name, 5000));
        if (!opened) {
            c.report(false, `${name} didn't open`);
            return;
        }
        await sleep(300);
        const inside = await ev(`${DIALOGS}[0].contains(document.activeElement)`);
        let left = 0;
        // Past the dialog's last control Tab goes to the browser's own, the
        // body here, and comes back: never to the page behind.
        for (let i = 0; i < tabs; i++) {
            await b.key('Tab');
            if (await ev(`(() => { const a = document.activeElement; return !!a && a !== document.body && !a.closest('[role=dialog]'); })()`)) left++;
        }
        await b.key('Escape');
        const closed = await may(waitFor(() => ev(`${DIALOGS}.length === 0`), `${name} closed`, 3000));
        await sleep(300);
        const after = await ev(FOCUS);
        if (!closed) await ev(`(document.querySelector('[role=dialog] button[aria-label="Close"]')?.click(), true)`);
        c.report(inside && left === 0 && closed && after === (back || before),
            `${name}: the focus ${inside ? 'goes into it' : 'stays outside it'}, ${tabs} presses of Tab reach the page behind it ${left} times, Escape ${closed ? 'closes it' : 'leaves it open'}, and the focus goes from ${before} back to ${after}`);
        await sleep(300);
    }

    await part('the dialogs', async () => {
        await open(general, 'general');
        await dialog('Add a den', () => clickOn(`document.querySelector('[data-rail-add]')`), { back: 'button "Add a den"' });
        await ev(`${BOX}.focus(), true`);
        await dialog('Keyboard shortcuts', () => b.chord(['Control'], '/'));
        await dialog('Settings', () => clickOn(`document.querySelector('[data-pane=list] [aria-label="Settings"]')`), { tabs: 40, back: 'button "Settings"' });
        await ev(`${BOX}.focus(), true`);
        await dialog('Formatting help', async () => {
            await clickOn(`document.querySelector('button[data-compose-menu]')`);
            await clickOn(`document.querySelector('[data-menu-item="help"]')`);
        }, { back: 'the message box' });
        // A message's Delete, from its menu, which the keyboard opens.
        const mine = `${ROWS}.filter((r) => r.querySelector('button[aria-label="Message actions"]') && r.textContent.includes('feel: mine')).at(-1)`;
        const rows = await ev(`${ROWS}.length`);
        await dialog('Delete this message?', async () => {
            const at = await centerOf(`${mine}.querySelector('p')`);
            await b.move(at[0] + 20, at[1]);
            await sleep(300);
            await clickOn(`${mine}.querySelector('button[aria-label="Message actions"]')`);
            await clickOn(`[...document.querySelectorAll('[role=menu] [role^=menuitem]')].find((x) => x.textContent.trim() === 'Delete')`);
        }, { back: 'button "Message actions"' });
        c.report((await ev(`${ROWS}.length`)) === rows, 'and Escape deleted nothing');

        // One layer a press: What's new over the settings, then the settings.
        await clickOn(`document.querySelector('[data-pane=list] [aria-label="Settings"]')`);
        await waitFor(() => ev(`${DIALOGS}.length === 1`), 'the settings');
        await clickOn(`[...document.querySelectorAll('[role=dialog][aria-label="Settings"] nav button')].find((t) => t.textContent.trim() === 'System')`);
        const news = `[...document.querySelectorAll('[role=dialog][aria-label="Settings"] button')].find((x) => /what.s new/i.test(x.textContent))`;
        if (await ev(`!!${news}`)) {
            await clickOn(news);
            const over = await may(waitFor(() => ev(`!!document.querySelector('[role=dialog][data-whatsnew]')`), "What's new over the settings", 5000));
            await b.key('Escape');
            await sleep(500);
            const one = await ev(`JSON.stringify({ news: !!document.querySelector('[role=dialog][data-whatsnew]'), settings: !!document.querySelector('[role=dialog][aria-label="Settings"]') })`);
            await b.key('Escape');
            await sleep(500);
            const none = await ev(`${DIALOGS}.length`);
            c.report(over && one === '{"news":false,"settings":true}' && none === 0, `Escape closes What's new alone over the settings (${one}), and a second press the settings (${none} left open)`);
        } else {
            c.report(false, "the settings' System has no What's new to open over them");
            await b.key('Escape');
        }
        await shot('dialogs');
    });

    await part('the keys that travel the list, from the message box', async () => {
        await open(random, 'random');
        await ev(`${BOX}.focus(), true`);
        const view = await ev(`${LIST}.clientHeight`);
        const at = [await fromEnd()];
        for (const key of ['PageUp', 'PageUp', 'PageDown']) {
            await b.key(key);
            await sleep(400);
            at.push(await fromEnd());
        }
        const stillBox = (await ev(FOCUS)) === 'the message box';
        c.report(at[1] > view / 2 && at[2] > at[1] + view / 2 && at[3] < at[2] && stillBox,
            `PageUp twice and PageDown from the box leave the list ${at.slice(1)} px from its end, in a view of ${view}, the focus still in ${await ev(FOCUS)}`);
        await b.key('End');
        await sleep(600);
        c.report((await fromEnd()) < 2, `End in the empty box goes to the newest: ${await fromEnd()} px from the end`);
        // With text in the box, End is the text's.
        await up(600);
        await b.type('some words');
        await b.key('End');
        await sleep(400);
        c.report((await fromEnd()) > 300, `End with words in the box moves the caret, not the list: ${await fromEnd()} px from the end`);
        await clear();
    });

    await part('unread above the view', async () => {
        await open(general, 'general');
        await ev(`(${LIST}.scrollTop = ${LIST}.scrollHeight, true)`);
        await sleep(2500);
        await toChannel('random');
        await sleep(2500);
        for (let i = 1; i <= 30; i++) say('alice', general, `feel: while you were away ${i}`);
        await sleep(1000);
        await toChannel('general');
        await sleep(800);
        const BAR = `document.querySelector('[data-unread-bar]')`;
        const NEW = `document.querySelector('[data-new-line]')`;
        const seen = JSON.parse(await ev(`JSON.stringify((() => { const box = ${LIST}; const top = box.getBoundingClientRect().top; const d = ${NEW}; const bar = ${BAR};
            return { fromEnd: Math.round(box.scrollHeight - box.scrollTop - box.clientHeight), line: d ? Math.round(d.getBoundingClientRect().top - top) : null, bar: bar ? bar.textContent.trim() : null,
                over: bar ? Math.round(bar.getBoundingClientRect().bottom - top) : null, tall: bar ? Math.round(bar.getBoundingClientRect().height) : 0 }; })())`));
        await shot('unread');
        c.report(seen.fromEnd < 2 && seen.line !== null && seen.line < 0, `a channel with 30 unread opens at its newest (${seen.fromEnd} px from the end), the New line ${seen.line} px from the view's top`);
        // The bar stands over the list's top edge, in room of its own:
        // nothing of it lies over the list, where a player could scroll.
        c.report(/^30 new since \d/.test(seen.bar || '') && seen.tall > 0 && seen.over !== null && seen.over <= 1 && seen.over > -8,
            `a bar over the list's top says so, in room of its own: ${JSON.stringify(seen.bar)}, ${seen.tall} px tall, its foot ${seen.over} px from the list's top`);
        if (seen.bar) {
            // Reading up to the New line by hand, the rows stay where they are
            // on screen as the bar goes, though its room goes to the list.
            const before = await ev(TOP);
            await clickOn(BAR);
            await sleep(800);
            const line = await ev(`(() => { const d = ${NEW}; const box = ${LIST}; return d ? Math.round(d.getBoundingClientRect().top - box.getBoundingClientRect().top) : null; })()`);
            const view = await ev(`${LIST}.clientHeight`);
            c.report(line !== null && line >= 0 && line < view && !(await ev(`!!${BAR}`)), `its click goes to the New line, ${line} px down a view of ${view}, and the bar goes (the list was at row ${before?.id})`);
        }
    });

    await part('a place kept, and the way back', async () => {
        await open(random, 'random');
        await up(1200);
        await sleep(600);
        const left = await ev(TOP);
        await toChannel('general');
        await toChannel('random');
        await sleep(600);
        const back = await rowAt(left.id);
        const TO_PRESENT = `document.querySelector('[data-to-present]')`;
        c.report(back && Math.abs(back.offset - left.offset) <= 2 && (await ev(`!!${TO_PRESENT}`)),
            `a channel left ${left.offset} px under row ${left.id} reopens with it ${back ? Math.round(back.offset * 10) / 10 : 'gone'} px under, with Jump to present ${(await ev(`!!${TO_PRESENT}`)) ? 'offered' : 'missing'}`);
        if (await ev(`!!${TO_PRESENT}`)) await clickOn(TO_PRESENT);
        await sleep(600);
        c.report((await fromEnd()) < 2, `Jump to present goes to the newest: ${await fromEnd()} px from the end`);
        await toChannel('general');
        await toChannel('random');
        c.report((await fromEnd()) < 2, `and a channel left at its newest opens at its newest: ${await fromEnd()} px from the end`);

        // A reply to a message far up: its quote jumps there, and the bar
        // offers the way back.
        const page = JSON.parse(await ev(`fetch('/api/dens/${den}/channels/${random}/messages?limit=50').then((r) => r.text())`)).messages || [];
        const far = page[0];
        lib('api', 'bob', 'POST', `/api/dens/${den}/channels/${random}/messages`, JSON.stringify({ nonce: `feel${Date.now()}`.padEnd(22, 'x').slice(0, 22), text: 'feel: a reply to one far up', reply_to: far.id }));
        const REPLY = `${ROWS}.find((r) => r.textContent.includes('feel: a reply to one far up'))`;
        await waitFor(() => ev(`!!${REPLY}`), "bob's reply", 8000);
        await sleep(500);
        const from = await ev(`(() => { const r = ${REPLY}; const box = ${LIST}; return { id: r.dataset.id, offset: r.getBoundingClientRect().top - box.getBoundingClientRect().top }; })()`);
        await clickOn(`${REPLY}.querySelector('button[data-quote], [data-quote]') || [...${REPLY}.querySelectorAll('button')].find((x) => x.textContent.includes(${JSON.stringify((far.text || '').slice(0, 12))}))`);
        await sleep(1000);
        const jumped = await rowAt(far.id);
        const BACK = `document.querySelector('[data-back-to-place]')`;
        const offered = await ev(`!!${BACK}`);
        c.report(!!jumped && offered, `a quote's click shows the quoted message (${jumped ? `${Math.round(jumped.offset)} px down` : 'not drawn'}), and the bar offers the way back: ${offered}`);
        if (offered) {
            await clickOn(BACK);
            await sleep(800);
            const again = await rowAt(from.id);
            c.report(again && Math.abs(again.offset - from.offset) <= 2, `Back to where you were puts the reply back ${again ? Math.round(again.offset) : '?'} px down, from ${Math.round(from.offset)}`);
        }
    });

    await part('links, on a theme whose primary barely reads', async () => {
        // A message's link is its theme's primary: underlined always where
        // that reads under 3 to 1 on the page, as on Cupcake, and elsewhere
        // only under the pointer or the focus.
        const LINK = `document.querySelector('[data-scroller] [data-id] a.link')`;
        const wears = async (theme) => {
            await ev(`(localStorage.setItem('DENS_THEME', ${JSON.stringify(theme)}), true)`);
            await open(general, 'general');
            await b.move(5, 5);
            return JSON.parse(await ev(`JSON.stringify({ theme: document.documentElement.dataset.theme, marked: document.documentElement.hasAttribute('data-links-underlined'),
                line: getComputedStyle(${LINK}).textDecorationLine })`));
        };
        const cupcake = await wears('cupcake');
        const dark = await wears('dark');
        await ev(`(localStorage.removeItem('DENS_THEME'), true)`);
        c.report(cupcake.theme === 'cupcake' && cupcake.marked && cupcake.line === 'underline' && dark.theme === 'dark' && !dark.marked && dark.line === 'none',
            `a link is underlined on Cupcake, where its colour barely reads (${JSON.stringify(cupcake)}), and not on Dark (${JSON.stringify(dark)})`);
    });

    await part('a call', async () => {
        a = await launch('chromium', 9573, { media: true, screen: true });
        await pair(a, ALICE);
        const join = async (on, who) => {
            await on.go(`http://localhost:${who.port}/den/${den}/${lounge}`);
            await waitFor(() => on.eval(`!!document.querySelector('button[title^="Join the call"]')`), `${who.name}'s voice channel`);
            await on.eval(`document.querySelector('button[title^="Join the call"]').click(), true`, true);
            await waitFor(() => on.eval(`[...document.querySelectorAll('[role=status]')].some((e) => e.textContent.includes('Connected'))`), `${who.name} in the call`, 30000);
        };
        const press = (on, label) => on.eval(`(() => { const x = document.querySelector('[data-call-foot] button[aria-label=${JSON.stringify(label)}]'); if (!x) return false; x.click(); return true; })()`, true);
        await join(b, BOB);
        await join(a, ALICE);
        await waitFor(() => ev(`document.querySelectorAll('[data-call-pane] [data-call-tile]').length >= 2`), 'both tiles on bob\'s page', 20000);
        const FOOT = `document.querySelector('[data-call-foot]')`;
        const buttons = () => ev(`JSON.stringify([...${FOOT}.querySelectorAll('button')].map((x) => Math.round(x.getBoundingClientRect().left)))`);
        const without = await buttons();

        // Alice shares; bob watches, mutes the share, and she starts it again.
        await press(a, 'Share your screen');
        await waitFor(() => ev(`!!document.querySelector('[data-share-tile]')`), "alice's share on bob's page", 30000);
        await clickOn(`document.querySelector('[data-share-tile]')`);
        const STAGE = `document.querySelector('[data-call-stage] video')`;
        await waitFor(() => ev(`!!${STAGE}`), "alice's share on bob's stage", 20000);
        await sleep(1500);
        const MEMBERS = `document.querySelector('[data-call-members]')`;
        const members = JSON.parse(await ev(`JSON.stringify((() => { const m = ${MEMBERS}; const f = ${FOOT}; if (!m || !f) return null; const r = m.getBoundingClientRect(); const fr = f.getBoundingClientRect();
            const pane = document.querySelector('[data-call-pane]').getBoundingClientRect();
            return { text: m.textContent.trim(), left: Math.round(r.left - pane.left), under: r.top >= fr.top - 1, inRow: f.contains(m) }; })())`));
        const withStage = await buttons();
        c.report(members && /Members/.test(members.text) && members.left < 40 && members.under && !members.inRow,
            `Members stands at the foot's left edge, ${members?.left} px in, outside the centred row: ${JSON.stringify(members)}`);
        c.report(withStage === without, `and the foot's buttons stand where they did before the stage came: ${withStage} against ${without}`);
        await ev(`(() => { const btn = [...document.querySelectorAll('[data-call-stage] button')].find((x) => /^Mute/.test(x.getAttribute('aria-label') || x.title || '')); btn?.click(); return !!btn; })()`);
        await sleep(500);
        const muted = await ev(`JSON.stringify({ kept: localStorage.getItem('DENS_SHARE_MUTES'), video: { muted: ${STAGE}.muted, volume: ${STAGE}.volume } })`);
        await press(a, 'Stop sharing your screen');
        await waitFor(async () => !(await ev(`!!${STAGE}`)), "alice's share gone from bob's stage", 15000);
        await sleep(1000);
        await press(a, 'Share your screen');
        const again = await may(waitFor(() => ev(`!!${STAGE}`), "alice's share watched again", 30000));
        await sleep(1500);
        const now = again ? await ev(`JSON.stringify({ muted: ${STAGE}.muted, volume: ${STAGE}.volume })`) : 'not watched';
        c.report(again, `a share its sharer starts again within five minutes is watched again by itself: ${again}`);
        c.report(JSON.parse(muted).kept === JSON.stringify({ [`${den}:${aliceID}`]: true }) && again && (JSON.parse(now).muted || JSON.parse(now).volume === 0),
            `a share muted (${muted}) is still muted as it starts again: ${now}`);
        await shot('share-again');
        await press(a, 'Stop sharing your screen');
        await may(waitFor(async () => !(await ev(`!!${STAGE}`)), 'the share gone', 15000));

        // Alice muted for bob alone, from her tile's menu, and still once
        // she has left and come back.
        await ev(`[...document.querySelectorAll('[data-call-pane] [data-call-tile]')].find((t) => t.textContent.includes('Alice')).querySelector('button[data-call-menu]').click(), true`);
        await waitFor(() => ev(`!!document.querySelector('[data-call-pane] input[aria-label="Volume for Alice"]')`), "alice's tile's menu", 5000);
        await ev(`(() => { const i = document.querySelector('[data-call-pane] input[aria-label="Volume for Alice"]');
            Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, '0'); i.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
        await sleep(400);
        await b.key('Escape');
        await sleep(400);
        const MARK = `[...document.querySelectorAll('[data-call-pane] [data-call-tile]')].find((t) => t.textContent.includes('Alice'))?.querySelector('[data-muted-here]')`;
        const marked = await ev(`!!${MARK}`);
        await press(a, 'Leave the call');
        await waitFor(() => ev(`document.querySelectorAll('[data-call-pane] [data-call-tile]').length === 1`), 'alice gone from the call', 20000);
        await join(a, ALICE);
        await waitFor(() => ev(`document.querySelectorAll('[data-call-pane] [data-call-tile]').length >= 2`), 'alice back in the call', 20000);
        await sleep(1500);
        const kept = await ev(`JSON.stringify({ kept: localStorage.getItem('DENS_VOLUMES'), mark: !!${MARK} })`);
        c.report(marked && JSON.parse(kept).mark && JSON.parse(kept).kept === JSON.stringify({ [`${den}:${aliceID}`]: 0 }),
            `alice at 0 for bob shows a struck speaker on her tile (${marked}), and she's still muted for him, and marked, once she rejoins: ${kept}`);
        await shot('muted-here');
        // Back to full, so she's heard, and seen to talk.
        await ev(`[...document.querySelectorAll('[data-call-pane] [data-call-tile]')].find((t) => t.textContent.includes('Alice')).querySelector('button[data-call-menu]').click(), true`);
        await waitFor(() => ev(`!!document.querySelector('[data-call-pane] input[aria-label="Volume for Alice"]')`), "alice's tile's menu again", 5000);
        await ev(`(() => { const i = document.querySelector('[data-call-pane] input[aria-label="Volume for Alice"]');
            Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, '100'); i.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
        await b.key('Escape');
        await sleep(300);
        c.report(!(await ev(`!!${MARK}`)), 'and no mark at any other volume');

        // Outside the call's den, the block names who is talking: the DMs
        // place, by the rail's slot, since a load would leave the call.
        await clickOn(`document.querySelector('[data-rail-dms]')`);
        await waitFor(() => ev(`location.pathname === '/' || !location.pathname.startsWith('/den/${den}/${lounge}')`), 'the DMs place');
        const said = await may(waitFor(() => ev(`document.querySelector('[data-call-speaking]')?.textContent.trim() || ''`), "who is talking, in the DMs place's block", 20000));
        c.report(/Alice/.test(said || ''), `in the DMs place the call's block names who is talking: ${JSON.stringify(said || '')}`);
        await shot('talking');
    });
} catch (e) {
    c.fail(e);
} finally {
    await may(Promise.resolve(a?.close()));
    await may(b.close());
}
void dm;
c.finish();

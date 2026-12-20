// The room's fullscreen spike, in the page itself with room.patch applied:
// alice, in a headed browser, and bob, in the checks' headless Chromium,
// in a call's room whose queue runs through four turns while alice's
// player is fullscreen: an end, a next mid-play, a next while paused, and
// the last video's end. It says whether alice's frame is the same frame,
// still fullscreen, both players in step, and whether anything either page
// sent the den after a turn was more than the turn's own, and writes each
// page's record (what its frame said, what it posted and sent, the rooms
// it took) to ~/fixtures. Spike code.
//
//   run.sh room chromium|firefox   (alice's browser)
import { setTimeout as sleep } from 'node:timers/promises';
import fs from 'node:fs';
import { ALICE, BOB, HOME, checks, launch, pair, waitFor } from './browsers.mjs';
import { headedChromium, headedFirefox, xinput } from './headed.mjs';
import { DEMO, INSIDE, RICK, ZOO, uncaptioned } from './lib.mjs';

const [, , aName] = process.argv;
const { DEN: den, GENERAL: general } = process.env;
const c = checks();
const report = c.report;
const A = { ...ALICE };
const B = { ...BOB };
const TOLERANCE = 3;

const q = (sel) => `document.querySelector(${JSON.stringify(sel)})`;
// Firefox's BiDi takes the page's activation away after an evaluation it
// made as a gesture, the real click's with it, so alice's there are made
// as none.
const press = (s, sel, gesture = s.gesture ?? true) => s.b.eval(`(() => { const b = ${q(sel)}; if (!b) return 'missing'; if (b.disabled) return 'disabled'; b.click(); return 'clicked'; })()`, gesture);
const set = (s, sel, value) => s.b.eval(`(() => { const e = ${q(sel)}; if (!e) return 'missing'; if (e.disabled) return 'disabled';
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(e, ${JSON.stringify(String(value))});
    e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); return 'set'; })()`);
const key = (s, k) => s.b.eval(`(() => { const st = ${q('[data-room-stage]')}; if (!st) return 'missing'; st.focus();
    st.dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(k)}, bubbles: true, cancelable: true })); return 'pressed'; })()`, s.gesture ?? true);
const inside = (s) => s.frame(INSIDE);
const state = (s) => s.b.eval('window.__room.state()');
const mark = (label) => Promise.all([A, B].map((s) => s.b.eval(`window.__room.mark(${JSON.stringify(label)})`)));
// A paused room says nothing of playing.
const queue = (s) => s.b.eval(`(() => { const r = window.__room.rooms.at(-1)?.room; return r ? { counter: r.counter, playing: !!r.playing, videos: (r.queue || []).map((e) => e.video) } : null; })()`);
const shot = (name) => A.shot(`${HOME}/shot-m30-room-${aName}-${name}`).catch(() => {});

async function panel(s) {
    if (await s.b.eval(`!!${q('[data-room-panel]')}`)) return true;
    await press(s, '[data-room-queue]');
    return waitFor(() => s.b.eval(`!!${q('[data-room-panel]')}`), `${s.name}'s panel`, 5000).catch(() => false);
}

async function add(s, id) {
    await panel(s);
    await set(s, '[data-room-link]', `https://youtu.be/${id}`);
    await press(s, '[data-room-add]');
    await waitFor(async () => (await queue(s))?.videos.includes(id), `${id} in ${s.name}'s queue`, 10000);
}

async function openRoom(s) {
    await press(s, '[data-room-tile]');
    if (await waitFor(() => s.b.eval(`!!${q('[data-room-players]')}`), 'the ask', 3000).catch(() => false)) await press(s, '[data-room-players-on]');
    await waitFor(() => s.b.eval(`!!${q('[data-room-cell]')} && !${q('[data-room-tile]')}`), `${s.name}'s room open`, 10000);
}

async function joinCall(s) {
    await waitFor(() => s.b.eval(`!!document.querySelector('button[title^="Join the call"]')`), `${s.name}'s voice channel`);
    await s.b.eval(`document.querySelector('button[title^="Join the call"]').click(), true`, s.gesture ?? true);
    await waitFor(() => s.b.eval(`[...document.querySelectorAll('[role=status]')].some((e) => e.textContent.includes('Connected'))`), `${s.name} in the call`, 30000);
    await waitFor(() => s.b.eval(`!!document.querySelector('[data-call-pane]') && !!${q('[data-room-tile]')}`), `${s.name}'s pane with the room's tile`, 15000);
}

// plays waits for a member's player to play the room's first video, id,
// as the rules have it: the frame turned or made, its video named and
// started.
async function plays(s, id, ms = 30000) {
    return waitFor(async () => {
        const st = await state(s);
        return st.video === id && !st.turn && st.matched && st.started && st.state === 1 ? st : false;
    }, `${s.name} plays ${id}`, ms).catch(async (e) => ({ timeout: e.message, state: await state(s).catch(() => null) }));
}

// after is what a turn left, some seconds on: alice's frame still the one
// made first and still fullscreen, the room where the turn put it, both
// players playing it within the tolerance, and what each page sent the
// den since the turn.
async function after(what, { id, since, counter, fullscreen = true, playing = true, wait = 12000 }) {
    await sleep(wait);
    const [sa, sb] = [await state(A), await state(B)];
    const [ia, ib] = [await inside(A), await inside(B)];
    const [qa, qb] = [await queue(A), await queue(B)];
    const kept = await A.frame('window.__kept === 1');
    report(kept === true && sa.key === A.key, `${what}: alice's frame is the frame made first (key ${sa.key}, its mark ${kept})`);
    report(sa.fullscreen === fullscreen && (!fullscreen || !A.byButton || ia.fs !== null), `${what}: alice's frame is ${fullscreen ? 'still ' : 'not '}fullscreen (the page: ${sa.fullscreen}; in the frame: ${ia.fs}, ${ia.w} by ${ia.h})`);
    report(qa.videos[0] === id && qb.videos[0] === id && qa.counter === counter && qb.counter === counter && qa.playing === playing,
        `${what}: the room stands where the turn put it, at counter ${counter}: alice ${JSON.stringify(qa)}, bob ${JSON.stringify(qb)}`);
    const apart = Math.round(Math.abs(ia.time - ib.time) * 10) / 10;
    report(apart <= TOLERANCE && ia.paused === !playing && ib.paused === !playing && !ia.error && !ib.error,
        `${what}: the players are ${apart} s apart, ${playing ? 'playing' : 'paused'}: alice ${ia.time}, bob ${ib.time}`);
    report(!sa.own && !sa.behind && !sb.own && !sb.behind && !sa.lost && !sa.failed, `${what}: neither is out of step or behind (alice own ${sa.own}, behind ${sa.behind}; bob own ${sb.own}, behind ${sb.behind})`);
    for (const s of [A, B]) {
        const sent = await s.b.eval(`window.__room.sends.filter((x) => x.ms >= ${s === A ? since[0] : since[1]})`);
        const stray = sent.filter((x) => x.body.counter >= counter);
        report(stray.length === 0, `${what}: ${s.name} sent the den nothing at the new counter: ${JSON.stringify(sent.map((x) => [x.t, x.body.counter, x.act]))}`);
    }
    return { sa, sb };
}

async function save(s) {
    const all = await s.b.eval('(() => { const r = window.__room; return { t0: r.t0, messages: r.messages, sent: r.sent, sends: r.sends, rooms: r.rooms, ticks: r.ticks, marks: r.marks }; })()');
    const file = `${HOME}/fixtures/room-${s === A ? `alice-${s.browser}` : `bob-beside-${A.browser}`}.json`;
    const head = { scenario: 'room', browser: s.browser, version: s.version, headed: s === A, who: s.name,
        note: "the room's page with room.patch: its queue through an end, a next mid-play, a next while paused and a last end; alice's player fullscreen from the first video on",
        // Each ms counts from t0, a performance.now() reading, which a room's at is too.
        t0: all.t0, sent: all.sent, sends: all.sends, rooms: all.rooms, ticks: all.ticks, marks: all.marks };
    fs.writeFileSync(file, `${JSON.stringify(head, null, 1).slice(0, -2)},\n "messages": [\n${all.messages.map((m) => `  ${JSON.stringify(uncaptioned(m))}`).join(',\n')}\n ]\n}\n`);
    console.log(`fixture: ${file}, ${all.messages.length} messages`);
}

try {
    fs.mkdirSync(`${HOME}/fixtures`, { recursive: true });
    // Alice headed, with a microphone the browser makes up; bob as the
    // watch check launches him.
    const w = aName === 'firefox' ? await headedFirefox(9582, [1280, 860], { media: true }) : await headedChromium(9581, [1280, 860], { media: true });
    Object.assign(A, { b: w, browser: w.name, version: w.version, gesture: w.name !== 'firefox', frame: (e) => w.frameEval(e),
        shot: async (name) => { await w.shot(`${name}.png`); xinput.shot(`${name}-display.png`); } });
    B.b = await launch('chromium', 9452, { media: true, autoplay: 'gesture', size: [1400, 900], hover: true });
    Object.assign(B, { browser: 'chromium', version: 'headless', frame: (e) => B.b.frameEval('youtube-nocookie', e) });
    for (const s of [A, B]) {
        await pair(s.b, s);
        await s.b.go(`http://localhost:${s.port}/den/${den}/${general}`);
        await joinCall(s);
        // A real click in alice's page, among the channel's messages, as a
        // member has made by the time they open a room: without one
        // Firefox refuses the player its sound, and so its start.
        if (s === A) await w.click(700, 300);
    }
    await waitFor(async () => (await B.b.eval(`document.querySelectorAll('ul[aria-label="In the call"] li').length`)) === 2, 'both in the call');
    await openRoom(A);
    await add(A, ZOO);
    await openRoom(B);
    await add(A, RICK);
    await add(A, DEMO);
    // The panel hidden again, so the player has the stage.
    if (await A.b.eval(`!!${q('[data-room-panel]')}`)) await press(A, '[data-room-queue]');
    let st = await plays(A, ZOO);
    report(!st.timeout, `alice plays the zoo: ${JSON.stringify(st.timeout || { state: st.state, key: st.key })}`);
    A.key = st.key;
    B.key = (await state(B)).key;
    await A.frame('(window.__kept = 1, true)');

    // Fullscreen by YouTube's own button, by real input.
    const place = await A.b.eval(`(() => { const r = ${q('[data-room-frame]')}.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; })()`);
    await w.move(place.x + place.w / 2 + 30, place.y + place.h / 2 + 20);
    await sleep(150);
    await w.move(place.x + place.w / 2, place.y + place.h / 2);
    await sleep(600);
    const controls = await inside(A);
    if (controls.full?.shown) {
        await w.click(place.x + controls.full.x, place.y + controls.full.y);
        await sleep(2000);
        A.byButton = true;
    }
    st = await state(A);
    report(st.fullscreen, `alice's player is fullscreen by YouTube's button (${JSON.stringify(controls.full)}): the page says ${st.fullscreen}, the frame ${(await inside(A)).fs}`);
    await shot('zoo');

    // The zoo's end: Rick is next.
    let since = await mark('before the zoo ends');
    let room = await queue(A);
    st = await plays(A, RICK, 40000);
    report(!st.timeout, `the zoo's end turns alice's frame to Rick: ${JSON.stringify(st.timeout || { key: st.key, length: st.length, live: st.live })}`);
    await plays(B, RICK);
    await shot('rick');
    await after("the zoo's end", { id: RICK, since, counter: room.counter + 1 });

    // Next, mid-play, from bob: the demo.
    since = await mark('before next');
    room = await queue(A);
    report(await press(B, '[data-room-next]') === 'clicked', 'bob skips to the next video');
    st = await plays(A, DEMO);
    report(!st.timeout, `next turns alice's frame to the demo: ${JSON.stringify(st.timeout || { key: st.key, length: st.length })}`);
    await plays(B, DEMO);
    await after('next, mid-play', { id: DEMO, since, counter: room.counter + 1 });

    // A member's act in the fullscreen player, after two turns: alice's
    // click on the video pauses the room, and her second plays it.
    since = await mark('before the click');
    room = await queue(A);
    const mid = await A.b.eval('[innerWidth / 2, innerHeight * 0.4]');
    await w.click(...mid);
    const paused = await waitFor(async () => (await inside(B))?.paused === true, "bob's player paused", 8000).catch(() => false);
    report(paused === true, "alice's click on her fullscreen player pauses bob's");
    await sleep(1500);
    await w.click(...mid);
    const played = await waitFor(async () => (await inside(B))?.paused === false, "bob's player playing", 8000).catch(() => false);
    report(played === true, "alice's second click plays bob's again");
    await sleep(3000);
    report((await state(A)).fullscreen, 'alice is still fullscreen after her clicks');

    // Next while the room is paused: the zoo, added again, is cued.
    await add(B, ZOO);
    report(await key(B, 'k') === 'pressed', 'bob pauses the room');
    await waitFor(async () => (await queue(A)).playing === false, 'the room paused', 8000);
    await sleep(1500);
    since = await mark('before next, paused');
    room = await queue(A);
    report(await press(B, '[data-room-next]') === 'clicked', 'bob skips to the next video, the room paused');
    await waitFor(async () => { const s = await state(A); return s.video === ZOO && !s.turn && s.matched; }, "alice's frame turned to the zoo, cued", 15000).catch((e) => report(false, e.message));
    await after('next, paused', { id: ZOO, since, counter: room.counter + 1, playing: false, wait: 6000 });
    since = await mark('before the play');
    room = await queue(A);
    report(await key(B, 'k') === 'pressed', 'bob plays the room');
    st = await plays(A, ZOO);
    report(!st.timeout, `the cued zoo plays in alice's frame: ${JSON.stringify(st.timeout || { key: st.key })}`);
    await plays(B, ZOO);
    await sleep(5000);
    const [ia, ib] = [await inside(A), await inside(B)];
    report(Math.abs(ia.time - ib.time) <= TOLERANCE && !ia.paused && !ib.paused && (await state(A)).fullscreen, `after the play, in step and fullscreen: alice ${ia.time}, bob ${ib.time}`);

    // The last video's end empties the queue: the player goes, and
    // fullscreen with it.
    const empty = await waitFor(async () => (await queue(A)).videos.length === 0 && (await queue(B)).videos.length === 0, 'the queue empty', 30000).catch(() => false);
    await sleep(1500);
    report(empty === true && !(await A.b.eval('!!document.fullscreenElement')), `the zoo's end empties the queue, and alice's page leaves fullscreen with the player (${await A.b.eval('!!document.fullscreenElement')})`);
    for (const s of [A, B]) await save(s);
} catch (e) {
    c.fail(e);
    for (const s of [A, B]) {
        try {
            console.log(`${s.name}: ${JSON.stringify(await state(s))}`);
            await save(s);
        } catch {}
    }
    await shot('fail');
} finally {
    for (const s of [A, B]) await s.b?.close().catch(() => {});
    c.finish();
}

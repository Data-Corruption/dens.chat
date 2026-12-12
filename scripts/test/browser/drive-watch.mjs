// The watch check: alice and bob in a call open its room, each asked
// first to turn YouTube's players on, with nothing fetched until they say
// yes. Alice adds a video from its link, and both players, read inside
// their frames as the youtube check reads one, stay within the room's
// tolerance after a play, a seek, a pause and a late join; alice adds the
// links of a text channel's day, none from code or a spoiler, skips to
// the next, and its end empties the queue. Bob's room in the call's
// window asks for a click there and plays after it. With Staff only on,
// bob watches and changes nothing. Every frame is read for YouTube's
// errors in its text, Error 153 among them, which .ytp-error misses.
// YouTube is on the internet, so this check needs it, and plays videos
// YouTube plays in the container's browsers.
//
//   run.sh watch chromium|firefox chromium|firefox   (alice's, then bob's)
import { setTimeout as sleep } from 'node:timers/promises';
import { ALICE, BOB, checks, launch, pair, waitFor } from './browsers.mjs';

const [, , aName, bName] = process.argv;
const { DEN: den, GENERAL: general } = process.env;
const c = checks();
const report = c.report;
const A = { ...ALICE, browser: aName, debug: 9451 };
const B = { ...BOB, browser: bName, debug: 9452 };
const RICK = 'dQw4w9WgXcQ';
const ZOO = 'jNQXAC9IVRw';
// The room's tolerance, 3 s, which no member here changes.
const TOLERANCE = 3;

// Counts the page's requests about videos, which a room makes only once
// players are on.
const PRELOAD = `() => {
    if (!location.origin.startsWith('http://localhost')) return;
    window.__yt = 0;
    new PerformanceObserver((list) => {
        for (const e of list.getEntries()) if (e.name.includes('/api/youtube/')) window.__yt++;
    }).observe({ type: 'resource', buffered: true });
}`;

// What YouTube's player says inside its frame: its video's time, whether
// it's paused or muted, and any error its text shows.
const STATE = `JSON.stringify((() => {
    const v = document.querySelector('video');
    const text = (document.body?.innerText || '').replace(/\\s+/g, ' ').trim();
    const shown = document.querySelector('.ytp-error')?.innerText || (/\\bError \\d+|An error occurred|Video unavailable|This video is unavailable/i.test(text) ? text : '');
    return { error: shown ? shown.replace(/\\s+/g, ' ').trim().slice(0, 120) : null, ad: !!document.querySelector('.ad-showing'),
        time: v ? Math.round(v.currentTime * 10) / 10 : null, paused: v ? v.paused : null, muted: v ? v.muted : null };
})())`;
const EMBED = (id) => `youtube-nocookie.com/embed/${id}`;
const frameState = async (s, id) => JSON.parse((await s.b.frameEval(EMBED(id), STATE)) || 'null');

const q = (sel) => `document.querySelector(${JSON.stringify(sel)})`;
const press = (s, sel, gesture = true) => s.b.eval(`(() => { const b = ${q(sel)}; if (!b) return 'missing'; if (b.disabled) return 'disabled'; b.click(); return 'clicked'; })()`, gesture);
// set gives an input or a select a value as a member's typing or pick
// does, through the setter Preact's own handlers read.
const set = (s, sel, value) => s.b.eval(`(() => { const e = ${q(sel)}; if (!e) return 'missing'; if (e.disabled) return 'disabled';
    const proto = e instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(e, ${JSON.stringify(String(value))});
    e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); return 'set'; })()`);
const queue = (s) => s.b.eval(`JSON.stringify([...document.querySelectorAll('[data-room-entry]')].map((e) => e.getAttribute('data-room-video')))`).then(JSON.parse);

// playing waits for a member's player of id to play past from, with its
// sound, and reports what it found.
async function playing(s, id, from, what) {
    const st = await waitFor(async () => {
        const v = await frameState(s, id);
        return v && (v.error || (v.time !== null && v.time > from && v.paused === false)) ? v : false;
    }, `${s.name} plays ${id}`, 30000).catch((e) => ({ timeout: e.message }));
    const good = !st.timeout && !st.error && st.paused === false && st.muted === false;
    report(good, `${what}: ${s.name}'s player plays ${id} with its sound: ${JSON.stringify(st)}`);
    return good;
}

// together reads both players, one after the other, and reports whether
// they're within the room's tolerance of each other, playing as asked.
async function together(id, what, paused = false) {
    const a = await frameState(A, id);
    const b = await frameState(B, id);
    const apart = a && b && a.time !== null && b.time !== null ? Math.round(Math.abs(a.time - b.time) * 10) / 10 : null;
    const good = apart !== null && apart <= TOLERANCE && !a.error && !b.error && a.paused === paused && b.paused === paused;
    report(good, `${what}: the players are ${apart} s apart, ${paused ? 'paused' : 'playing'}: alice ${JSON.stringify(a)}, bob ${JSON.stringify(b)}`);
    return a;
}

// openRoom opens the room from its tile, saying yes to players where the
// tile asks, and waits for the drawer.
async function openRoom(s, ask) {
    report(await press(s, '[data-room-tile]') === 'clicked', `${s.name} opens the room from its tile`);
    if (ask) {
        const asked = await waitFor(() => s.b.eval(`!!${q('[data-room-players]')}`), `${s.name} asked about players`, 5000).catch(() => false);
        await sleep(1000);
        const before = await s.b.eval(`JSON.stringify({ frames: document.querySelectorAll('[data-room-frame]').length, asked: window.__yt })`);
        report(asked === true && before === '{"frames":0,"asked":0}', `${s.name}'s tile asks about YouTube's players, and nothing loads first: ${before}`);
        report(await press(s, '[data-room-players-on]') === 'clicked', `${s.name} turns players on from the tile`);
    }
    const open = await waitFor(() => s.b.eval(`!!${q('[data-room-tile][data-room-open]')} && !!${q('[data-room-drawer]')}`), `${s.name}'s room open`, 10000).catch(() => false);
    report(open === true, `${s.name}'s room is open, its drawer showing`);
}

async function joinCall(s) {
    await waitFor(() => s.b.eval(`!!document.querySelector('button[title^="Join the call"]')`), `${s.name}'s voice channel`);
    await s.b.eval(`document.querySelector('button[title^="Join the call"]').click(), true`, true);
    await waitFor(() => s.b.eval(`[...document.querySelectorAll('[role=status]')].some((e) => e.textContent.includes('Connected'))`), `${s.name} in the call`, 30000);
    await waitFor(() => s.b.eval(`!!document.querySelector('[data-call-pane]') && !!${q('[data-room-tile]')}`), `${s.name}'s pane with the room's tile`, 15000);
}

try {
    for (const s of [A, B]) {
        s.b = await launch(s.browser, s.debug, { media: s.browser === 'firefox' ? 'pulse' : true, autoplay: 'gesture', preload: PRELOAD, size: [1400, 900], hover: true });
        await pair(s.b, s);
        await s.b.go(`http://localhost:${s.port}/den/${den}/${general}`);
        await joinCall(s);
    }
    await waitFor(async () => (await B.b.eval(`document.querySelectorAll('ul[aria-label="In the call"] li').length`)) === 2, 'both in the call');

    // Alice opens the room and adds a video by its link, which plays.
    await openRoom(A, true);
    await set(A, '[data-room-link]', `https://youtu.be/${RICK}?si=abc`);
    report(await press(A, '[data-room-add]') === 'clicked', "alice adds a video from a youtu.be link");
    const added = await waitFor(async () => JSON.stringify(await queue(A)) === JSON.stringify([RICK]), "alice's queue", 10000).catch(() => false);
    report(added === true, `alice's queue holds the video: ${JSON.stringify(await queue(A))}`);
    await playing(A, RICK, 1, 'the video added to an empty room');

    // Bob opens it late, and starts where the room stands.
    await openRoom(B, true);
    await playing(B, RICK, 2, "bob's room opened as it plays");
    await sleep(6000);
    await together(RICK, 'after a play');

    // A seek on alice's bar reaches bob.
    report(await set(A, '[data-room-seek]', 60000) === 'set', 'alice seeks to a minute on the room\'s bar');
    await playing(A, RICK, 59, 'after the seek');
    await playing(B, RICK, 59, 'after the seek');
    await sleep(6000);
    await together(RICK, 'after a seek');

    // A pause, and a play.
    report(await press(A, '[data-room-play]') === 'clicked', 'alice pauses the room');
    const paused = await waitFor(async () => (await frameState(B, RICK))?.paused === true, "bob's player paused", 8000).catch(() => false);
    report(paused === true, "bob's player pauses with the room");
    await together(RICK, 'paused', true);
    report(await press(A, '[data-room-play]') === 'clicked', 'alice plays the room again');
    await sleep(6000);
    await together(RICK, 'after playing again');

    // Bob leaves the call and joins again: a late joiner starts where the
    // room stands.
    report(await press(B, 'button[aria-label="Leave the call"]') === 'clicked', 'bob leaves the call');
    await waitFor(() => B.b.eval(`!document.querySelector('[data-room-frame]')`), "bob's player gone with his call", 10000);
    await joinCall(B);
    await openRoom(B, false);
    const at = (await frameState(A, RICK))?.time || 0;
    await playing(B, RICK, at - TOLERANCE, 'bob joined again late');
    await sleep(5000);
    await together(RICK, 'after a late join');

    // A channel's day of links: the one not queued yet is added, and none
    // from code or a spoiler.
    report(await set(A, '[data-room-from-channel]', general) === 'set' && await set(A, '[data-room-days]', 1) === 'set', "alice picks general's past day");
    report(await press(A, '[data-room-from-add]') === 'clicked', "alice adds the channel's links");
    const said = await waitFor(() => A.b.eval(`${q('[data-room-said]')}?.innerText.replace(/\\s+/g, ' ') || ''`), 'the count', 10000).catch(() => '');
    const both = await waitFor(async () => {
        const [a, b] = [await queue(A), await queue(B)];
        return JSON.stringify(a) === JSON.stringify([RICK, ZOO]) && JSON.stringify(b) === JSON.stringify(a) ? a : false;
    }, 'the zoo in both queues', 10000).catch(async () => ({ alice: await queue(A), bob: await queue(B) }));
    report(Array.isArray(both) && /1/.test(said), `the channel's links add the zoo alone, in both queues: ${JSON.stringify(both)}, saying "${said}"`);

    // Next plays the zoo for both, and its end empties the queue.
    report(await press(A, '[data-room-next]') === 'clicked', 'alice skips to the next video');
    await playing(A, ZOO, 1, 'the next video');
    await playing(B, ZOO, 1, 'the next video');
    await together(ZOO, 'the next video');
    const ended = await waitFor(async () => (await queue(A)).length === 0 && (await queue(B)).length === 0, 'the queue empty after the zoo ends', 45000).catch(() => false);
    report(ended === true, `the zoo's end empties both queues: alice ${JSON.stringify(await queue(A))}, bob ${JSON.stringify(await queue(B))}`);

    // Bob's room in the call's window asks for a click there, and plays
    // after it.
    await set(A, '[data-room-link]', `https://www.youtube.com/watch?v=${RICK}`);
    await press(A, '[data-room-add]');
    await playing(A, RICK, 1, 'the video added again');
    report(await press(B, 'button[data-call-window]') === 'clicked', 'bob opens the call in its window');
    const ask = await waitFor(async () => (await B.b.windows()) === 1 && await B.b.windowEval(`!!${q('[data-room-click]')}`), "the window's click to watch", 15000).catch(() => false);
    const inPage = await B.b.eval(`document.querySelectorAll('[data-room-frame]').length`);
    report(ask === true && inPage === 0, `the call's window asks bob for a click before the room plays there (${ask}), and the page has no player (${inPage})`);
    report(await B.b.windowEval(`(() => { const b = ${q('[data-room-click]')}; if (!b) return 'missing'; b.click(); return 'clicked'; })()`, true) === 'clicked', 'bob clicks to watch in the window');
    await playing(B, RICK, 1, "the window's player after the click");
    await together(RICK, 'with bob in the window');
    await B.b.closeWindow();
    await waitFor(async () => (await B.b.windows()) === 0, 'the window closed');
    // Back in the page, which had clicks, the player plays by itself.
    const back = await waitFor(async () => {
        const v = await frameState(B, RICK);
        return v && v.paused === false && v.time > 1 ? v : false;
    }, "bob's player back in the page", 20000).catch(async () => ({ frame: await frameState(B, RICK),
        page: await B.b.eval(`JSON.stringify(['[data-room-click]', '[data-room-failed]', '[data-room-behind]', '[data-room-stage]'].map((s) => [s, document.querySelector(s)?.innerText?.slice(0, 80) ?? null]))`) }));
    report(back.paused === false, `closing the window, bob's player plays on in the page by itself: ${JSON.stringify(back)}`);

    // With Staff only on, bob watches and changes nothing.
    report(await press(A, '[data-room-staff]') === 'clicked', 'alice, the owner, turns Staff only on');
    const held = await waitFor(() => B.b.eval(`(() => {
        const live = (sel) => [...document.querySelectorAll(sel)].some((e) => !e.disabled);
        return !live('[data-room-play]') && !live('[data-room-seek]') && !live('[data-room-next]') && !live('[data-room-add]') && !live('[data-room-remove]') && !live('[data-room-clear]') && !document.querySelector('[data-room-staff]');
    })()`), "bob's controls gone", 8000).catch(() => false);
    const watching = await frameState(B, RICK);
    report(held === true && watching && watching.paused === false, `with Staff only on, bob has no control of the room and still watches: ${JSON.stringify(watching)}`);
    report(await press(A, '[data-room-play]') === 'clicked', 'alice still pauses the room');
    const staffPaused = await waitFor(async () => (await frameState(B, RICK))?.paused === true, "bob's player paused by staff", 8000).catch(() => false);
    report(staffPaused === true, "staff's pause reaches bob");
} catch (e) {
    c.fail(e);
    for (const s of [A, B]) {
        try {
            await s.b?.shot(`${process.env.HOME}/shot-watch-${s.browser}-${s.name}-fail.png`);
        } catch {}
    }
} finally {
    for (const s of [A, B]) await s.b?.close().catch(() => {});
    c.finish();
}

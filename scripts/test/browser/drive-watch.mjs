// The watch check: alice and bob in a call open its room, each asked
// first to turn YouTube's players on, with nothing fetched until they say
// yes. Alice adds a video from its link, and both players, read inside
// their frames as the youtube check reads one, stay within the room's
// tolerance after a play, a seek by the room's keys, a pause in alice's
// own player, which gives the room the focus back, and a late join; alice
// adds the links of a text channel's day, none from code or a spoiler, and
// with her player full screen skips to the next, which plays in the same
// frame, still full screen; its end empties the queue. Bob's room in the
// call's window waits for a click there and plays after Watch. With Staff
// only on, bob watches, his pause is his own, and Catch up brings him
// back; alice's next on the paused room cues the next video in the frame
// each has, and her play plays it for both. Every frame is read for
// YouTube's errors in its text, Error 153
// among them, which .ytp-error misses.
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

// What YouTube's player says inside its frame: the video it plays, by the
// player's own word, its time, whether it's paused or muted, and any error
// its text shows.
const STATE = `JSON.stringify((() => {
    const v = document.querySelector('video');
    const text = (document.body?.innerText || '').replace(/\\s+/g, ' ').trim();
    const shown = document.querySelector('.ytp-error')?.innerText || (/\\bError \\d+|An error occurred|Video unavailable|This video is unavailable/i.test(text) ? text : '');
    let id = null;
    try {
        id = document.getElementById('movie_player')?.getVideoData?.()?.video_id || null;
    } catch {}
    return { id, error: shown ? shown.replace(/\\s+/g, ' ').trim().slice(0, 120) : null, ad: !!document.querySelector('.ad-showing'),
        time: v ? Math.round(v.currentTime * 10) / 10 : null, paused: v ? v.paused : null, muted: v ? v.muted : null };
})())`;
// The room's frame, by where it's from: its address names the video it
// was made for, which the page then turns to the next by a command.
const EMBED = 'youtube-nocookie.com/embed/';
const frameState = async (s) => JSON.parse((await s.b.frameEval(EMBED, STATE)) || 'null');
// frameKey is the count the page gave the room's frame as it made it,
// which a frame made again doesn't share.
const frameKey = (s) => s.b.eval(`document.querySelector('[data-room-frame]')?.getAttribute('data-room-frame') ?? null`);
const fullscreen = (s) => s.b.eval(`!!document.fullscreenElement && document.fullscreenElement === document.querySelector('[data-room-frame]')`);

const q = (sel) => `document.querySelector(${JSON.stringify(sel)})`;
const press = (s, sel, gesture = true) => s.b.eval(`(() => { const b = ${q(sel)}; if (!b) return 'missing'; if (b.disabled) return 'disabled'; b.click(); return 'clicked'; })()`, gesture);
// set gives an input or a select a value as a member's typing or pick
// does, through the setter Preact's own handlers read.
const set = (s, sel, value) => s.b.eval(`(() => { const e = ${q(sel)}; if (!e) return 'missing'; if (e.disabled) return 'disabled';
    const proto = e instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(e, ${JSON.stringify(String(value))});
    e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); return 'set'; })()`);
// key presses a key on the room's stage, which answers YouTube's keys
// while it holds the focus.
const key = (s, k) => s.b.eval(`(() => { const st = ${q('[data-room-stage]')}; if (!st) return 'missing'; st.focus();
    st.dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(k)}, bubbles: true, cancelable: true })); return 'pressed'; })()`, true);
// pauseInPlayer pauses a member's player as their click on the video does,
// which gives the frame the page's focus; where the browser's input doesn't
// reach inside the frame, as Firefox's BiDi doesn't, the video is paused
// there as the click would have.
async function pauseInPlayer(s) {
    const at = JSON.parse(await s.b.eval(`(() => { const r = ${q('[data-room-frame]')}.getBoundingClientRect(); return JSON.stringify({ x: r.left + r.width / 2, y: r.top + r.height / 2 }); })()`));
    await s.b.click(at.x, at.y);
    await sleep(400);
    if ((await frameState(s))?.paused !== true) await s.b.frameEval(EMBED, `(document.querySelector('video').pause(), true)`);
}
const stageHasFocus = (s) => s.b.eval(`!!document.activeElement?.hasAttribute('data-room-stage')`);
// queue is the room's queue as a member's page shows it: the video on the
// stage, then the rows up next, in the panel, which it shows.
async function queue(s) {
    if (await s.b.eval(`!!${q('[data-room-cell]')}`)) await panel(s);
    return JSON.parse(await s.b.eval(`JSON.stringify([document.querySelector('[data-room-stage]')?.getAttribute('data-room-stage'),
        ...[...document.querySelectorAll('[data-room-entry]')].map((e) => e.getAttribute('data-room-video'))].filter(Boolean))`));
}
// panel shows the room's queue's panel, from the bar's Queue where it's hidden.
async function panel(s) {
    if (await s.b.eval(`!!${q('[data-room-panel]')}`)) return true;
    await press(s, '[data-room-queue]');
    return waitFor(() => s.b.eval(`!!${q('[data-room-panel]')}`), `${s.name}'s panel`, 5000).catch(() => false);
}
const shot = (s, name) => s.b.shot(`${process.env.HOME}/shot-watch-${s.browser}-${s.name}-${name}.png`).catch(() => {});

// playing waits for a member's player of id to play past from, with its
// sound, and reports what it found.
async function playing(s, id, from, what) {
    const st = await waitFor(async () => {
        const v = await frameState(s);
        return v && (v.error || (v.id === id && v.time !== null && v.time > from && v.paused === false)) ? v : false;
    }, `${s.name} plays ${id}`, 30000).catch(async (e) => ({ timeout: e.message, last: await frameState(s).catch(() => null) }));
    const good = !st.timeout && !st.error && st.id === id && st.paused === false && st.muted === false;
    report(good, `${what}: ${s.name}'s player plays ${id} with its sound: ${JSON.stringify(st)}`);
    return good;
}

// together reads both players, one after the other, and reports whether
// they're within the room's tolerance of each other, playing as asked.
async function together(id, what, paused = false) {
    const a = await frameState(A);
    const b = await frameState(B);
    const apart = a && b && a.time !== null && b.time !== null ? Math.round(Math.abs(a.time - b.time) * 10) / 10 : null;
    const good = apart !== null && apart <= TOLERANCE && a.id === id && b.id === id && !a.error && !b.error && a.paused === paused && b.paused === paused;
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
    const open = await waitFor(() => s.b.eval(`!!${q('[data-room-cell]')} && !${q('[data-room-tile]')}`), `${s.name}'s room open`, 10000).catch(() => false);
    report(open === true, `${s.name}'s room is open on the stage, its tile gone from the row`);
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

    // Alice opens the room, empty, on its panel, and adds a video by its
    // link, which plays.
    await openRoom(A, true);
    report(await A.b.eval(`!!${q('[data-room-panel]')}`), "alice's empty room opens on its panel");
    await shot(A, 'empty');
    await set(A, '[data-room-link]', `https://youtu.be/${RICK}?si=abc`);
    report(await press(A, '[data-room-add]') === 'clicked', "alice adds a video from a youtu.be link");
    const added = await waitFor(async () => JSON.stringify(await queue(A)) === JSON.stringify([RICK]), "alice's queue", 10000).catch(() => false);
    report(added === true, `alice's queue holds the video: ${JSON.stringify(await queue(A))}`);
    await playing(A, RICK, 1, 'the video added to an empty room');

    // Bob opens it late, on the video, and starts where the room stands.
    await openRoom(B, true);
    report(!(await B.b.eval(`!!${q('[data-room-panel]')}`)), "bob's room, playing, opens on the video, its panel hidden");
    await playing(B, RICK, 2, "bob's room opened as it plays");
    await shot(B, 'playing');
    await sleep(6000);
    await together(RICK, 'after a play');

    // A seek by the room's key reaches bob.
    const before = (await frameState(A))?.time || 0;
    report(await key(A, 'l') === 'pressed', "alice seeks 10 s on with the room's key");
    await playing(A, RICK, before + 8, 'after the seek');
    await playing(B, RICK, before + 8, 'after the seek');
    await sleep(6000);
    await together(RICK, 'after a seek');

    // A pause in alice's own player is the room's, and the room takes the
    // focus back; its key plays it again.
    await pauseInPlayer(A);
    const paused = await waitFor(async () => (await frameState(B))?.paused === true, "bob's player paused", 8000).catch(() => false);
    report(paused === true, "alice's pause in YouTube's player pauses bob's");
    await together(RICK, 'paused', true);
    report(await stageHasFocus(A), 'the room takes the focus back from alice\'s player once her pause has gone');
    report(await key(A, 'k') === 'pressed', "alice plays the room again with its key");
    await sleep(6000);
    await together(RICK, 'after playing again');

    // The queue's panel and the members' row come and go around the same
    // frame: a mark left in it stays, which a frame loaded again wouldn't.
    await A.b.frameEval(EMBED, '(window.__kept = 1, true)');
    for (const sel of ['[data-room-queue]', '[data-call-members]', '[data-call-members]', '[data-room-queue]']) {
        await press(A, sel);
        await sleep(500);
    }
    const kept = await A.b.frameEval(EMBED, 'window.__kept === 1');
    report(kept === true && (await frameState(A))?.paused === false, `alice's player is the same frame, playing, after the queue and the members' row came and went (${kept})`);

    // Bob leaves the call and joins again: a late joiner starts where the
    // room stands.
    report(await press(B, 'button[aria-label="Leave the call"]') === 'clicked', 'bob leaves the call');
    await waitFor(() => B.b.eval(`!document.querySelector('[data-room-frame]')`), "bob's player gone with his call", 10000);
    await joinCall(B);
    await openRoom(B, false);
    const at = (await frameState(A))?.time || 0;
    await playing(B, RICK, at - TOLERANCE, 'bob joined again late');
    await sleep(5000);
    await together(RICK, 'after a late join');

    // A channel's day of links: the one not queued yet is added, and none
    // from code or a spoiler.
    report(await panel(A), "alice's panel shows");
    report(await press(A, '[data-room-from]') === 'clicked', "alice turns the add row to a channel's links");
    report(await set(A, '[data-room-from-channel]', general) === 'set' && await press(A, '[data-room-day="1"]') === 'clicked', "alice picks general's past day");
    report(await press(A, '[data-room-add]') === 'clicked', "alice adds the channel's links");
    const said = await waitFor(() => A.b.eval(`${q('[data-room-said]')}?.innerText.replace(/\\s+/g, ' ') || ''`), 'the count', 10000).catch(() => '');
    const both = await waitFor(async () => {
        const [a, b] = [await queue(A), await queue(B)];
        return JSON.stringify(a) === JSON.stringify([RICK, ZOO]) && JSON.stringify(b) === JSON.stringify(a) ? a : false;
    }, 'the zoo in both queues', 10000).catch(async () => ({ alice: await queue(A), bob: await queue(B) }));
    report(Array.isArray(both) && /1/.test(said), `the channel's links add the zoo alone, in both queues: ${JSON.stringify(both)}, saying "${said}"`);
    await press(A, '[data-room-more]');
    await shot(A, 'panel');

    // Alice's player goes full screen by the room's key, and Next plays
    // the zoo for both: hers in the frame she has, still full screen, a
    // mark left in it kept, where a frame made again would have neither.
    // The zoo's end empties the queue, and her player goes with it.
    report(await key(A, 'f') === 'pressed', "alice asks full screen of her player with the room's key");
    const full = await waitFor(() => fullscreen(A), "alice's player full screen", 5000).catch(() => false);
    const [aKey, bKey] = [await frameKey(A), await frameKey(B)];
    await A.b.frameEval(EMBED, '(window.__turned = 1, true)');
    report(full === true && aKey !== null, `alice's player is full screen, in frame ${aKey}`);
    report(await press(A, '[data-room-next]') === 'clicked', 'alice skips to the next video');
    await playing(A, ZOO, 1, 'the next video');
    await playing(B, ZOO, 1, 'the next video');
    await together(ZOO, 'the next video');
    const turned = { key: await frameKey(A), mark: await A.b.frameEval(EMBED, 'window.__turned === 1'), full: await fullscreen(A), bob: await frameKey(B) };
    report(turned.key === aKey && turned.mark === true && turned.full === true && turned.bob === bKey,
        `the next video plays in the frame each had, alice's still full screen: ${JSON.stringify(turned)}, from ${aKey} and ${bKey}`);
    await shot(A, 'turned');
    const ended = await waitFor(async () => (await queue(A)).length === 0 && (await queue(B)).length === 0, 'the queue empty after the zoo ends', 45000).catch(() => false);
    report(ended === true, `the zoo's end empties both queues: alice ${JSON.stringify(await queue(A))}, bob ${JSON.stringify(await queue(B))}`);
    const left = await waitFor(() => A.b.eval(`!document.fullscreenElement && !document.querySelector('[data-room-frame]')`), "alice's player gone", 5000).catch(() => false);
    report(left === true, "alice's player goes with the queue's last video, and full screen with it");

    // Bob's room in the call's window waits for a click there, and plays
    // after Watch, under the player.
    await panel(A);
    if (await A.b.eval(`!!${q('[data-room-from][aria-pressed="true"]')}`)) await press(A, '[data-room-from]');
    await set(A, '[data-room-link]', `https://www.youtube.com/watch?v=${RICK}`);
    await press(A, '[data-room-add]');
    await playing(A, RICK, 1, 'the video added again');
    report(await press(B, 'button[data-call-window]') === 'clicked', 'bob opens the call in its window');
    const ask = await waitFor(async () => (await B.b.windows()) === 1 && await B.b.windowEval(`!!${q('[data-room-watch]')}`), "the window's Watch", 15000).catch(() => false);
    const inPage = await B.b.eval(`document.querySelectorAll('[data-room-frame]').length`);
    report(ask === true && inPage === 0, `the call's window has bob press Watch before the room plays there (${ask}), and the page has no player (${inPage})`);
    report(await B.b.windowEval(`(() => { const b = ${q('[data-room-watch]')}; if (!b) return 'missing'; b.click(); return 'clicked'; })()`, true) === 'clicked', 'bob presses Watch in the window');
    await playing(B, RICK, 1, "the window's player after Watch");
    await together(RICK, 'with bob in the window');
    await B.b.closeWindow();
    await waitFor(async () => (await B.b.windows()) === 0, 'the window closed');
    // Back in the page, which had clicks, the player plays by itself.
    const back = await waitFor(async () => {
        const v = await frameState(B);
        return v && v.paused === false && v.time > 1 ? v : false;
    }, "bob's player back in the page", 20000).catch(async () => ({ frame: await frameState(B),
        page: await B.b.eval(`JSON.stringify(['[data-room-watch]', '[data-room-failed]', '[data-room-step]', '[data-room-stage]'].map((s) => [s, document.querySelector(s)?.innerText?.slice(0, 80) ?? null]))`) }));
    report(back.paused === false, `closing the window, bob's player plays on in the page by itself: ${JSON.stringify(back)}`);

    // With Staff only on, bob watches, and his pause in his player is his
    // own, which Catch up ends. A second video queued gives the rows
    // buttons to look for.
    await panel(A);
    if (await A.b.eval(`!!${q('[data-room-from][aria-pressed="true"]')}`)) await press(A, '[data-room-from]');
    await set(A, '[data-room-link]', `https://www.youtube.com/watch?v=${ZOO}`);
    await press(A, '[data-room-add]');
    await waitFor(async () => (await queue(B)).length === 2, 'two in the queue', 10000).catch(() => {});
    if (!(await A.b.eval(`!!${q('[data-room-staff]')}`))) await press(A, '[data-room-more]');
    report(await press(A, '[data-room-staff]') === 'clicked', 'alice, the owner, turns Staff only on from More');
    await panel(B);
    if (!(await B.b.eval(`!!${q('[data-room-tolerance]')}`))) await press(B, '[data-room-more]');
    const held = await waitFor(() => B.b.eval(`(() => {
        const live = (sel) => [...document.querySelectorAll(sel)].some((e) => !e.disabled);
        return !!document.querySelector('[data-room-staff-only]') && !!document.querySelector('[data-room-tolerance]') && document.querySelectorAll('[data-room-entry]').length === 1
            && !['[data-room-next]', '[data-room-add]', '[data-room-link]', '[data-room-from]', '[data-room-remove]', '[data-room-up]', '[data-room-down]', '[data-room-clear]', '[data-room-staff]'].some(live);
    })()`), "bob's controls gone", 8000).catch(() => false);
    const watching = await frameState(B);
    report(held === true && watching && watching.paused === false, `with Staff only on, bob has no control of the room and still watches: ${JSON.stringify(watching)}`);
    await pauseInPlayer(B);
    const own = await waitFor(() => B.b.eval(`${q('[data-room-step]')}?.getAttribute('data-room-step') === 'behind'`), "bob's own way", 8000).catch(() => false);
    const aliceOn = await frameState(A);
    report(own === true && aliceOn?.paused === false, `bob's pause is his own, alice's plays on: ${JSON.stringify(aliceOn)}`);
    report(await press(B, '[data-room-catch-up]') === 'clicked', 'bob catches up');
    await playing(B, RICK, (aliceOn?.time || 0), 'bob caught up');
    report(await key(A, 'k') === 'pressed', 'alice still pauses the room');
    const staffPaused = await waitFor(async () => (await frameState(B))?.paused === true, "bob's player paused by staff", 8000).catch(() => false);
    report(staffPaused === true, "staff's pause reaches bob");

    // A paused room's next video is cued in the frame each has, a mark
    // left in it kept, and plays on the room's play.
    const [aCue, bCue] = [await frameKey(A), await frameKey(B)];
    for (const s of [A, B]) await s.b.frameEval(EMBED, '(window.__cued = 1, true)');
    report(await press(A, '[data-room-next]') === 'clicked', 'alice skips to the next video, the room paused');
    const cued = await waitFor(async () => {
        const [a, b] = [await frameState(A), await frameState(B)];
        return a?.id === ZOO && b?.id === ZOO && !a.error && !b.error && a.paused !== false && b.paused !== false ? { a, b } : false;
    }, 'the zoo cued in both players', 15000).catch(async () => ({ timeout: true, a: await frameState(A), b: await frameState(B) }));
    const cuedIn = { alice: await frameKey(A), bob: await frameKey(B), marks: [await A.b.frameEval(EMBED, 'window.__cued === 1'), await B.b.frameEval(EMBED, 'window.__cued === 1')] };
    report(!cued.timeout && cuedIn.alice === aCue && cuedIn.bob === bCue && cuedIn.marks.every((m) => m === true),
        `a paused room's next video is cued in the frame each had, paused: ${JSON.stringify({ cued, cuedIn })}, from ${aCue} and ${bCue}`);
    report(await key(A, 'k') === 'pressed', 'alice plays the room');
    await playing(A, ZOO, 0.5, 'the cued video');
    await playing(B, ZOO, 0.5, 'the cued video');
    await together(ZOO, 'the cued video');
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

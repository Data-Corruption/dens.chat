// The window check: bob in the browser named, alice in Chromium, in a call.
// Bob moves the call's pane to a window of its own: the window holds the
// tiles, fitted to it as it's resized, its title and the name fonts the
// page's, and the foot without share, menus, the soundboard or the
// settings, while the page shows a line in the pane's place and he reads a
// text channel; alice's share, watched there, plays on the window's stage
// and nowhere in the page; a mute pressed there mutes him, and its tip
// pinned there closes on Escape there; closing the window brings the pane
// back, the player taking the share while he reads a channel, whose bar
// opens the window and the pane too, and so do
// Bring it back and a reload of the window; his deafen key pressed there
// deafens him; and leaving from it, or reloading the page, closes it.
//
//   run.sh window chromium|firefox
import { setTimeout as sleep } from 'node:timers/promises';
import { ALICE, BOB, HOME, checks, launch, pair, waitFor } from './browsers.mjs';

const [, , which] = process.argv;
const { DEN: den, GENERAL: general } = process.env;
const c = checks();
const report = c.report;
const A = ALICE;
const B = BOB;
const PANE = `document.querySelector('section[data-call-pane]')`;
const PLAYER = `document.querySelector('section[aria-label="Screen shares"]')`;
const WINDOWED = `document.querySelector('[data-call-windowed]')`;
const OPEN = `document.querySelector('button[data-call-window]')`;
const button = (label, within = 'document') => `[...${within}.querySelectorAll('button')].find((x) => x.textContent.trim() === ${JSON.stringify(label)} || x.getAttribute('aria-label') === ${JSON.stringify(label)})`;
const click = (s, label, gesture = false) => s.b.eval(`(() => { const b = ${button(label)}; if (!b) return 'missing'; if (b.disabled) return 'disabled: ' + b.title; b.click(); return 'clicked'; })()`, gesture);
// FOOT is the call's foot, whose Mute isn't a watched share's.
const FOOT = `document.querySelector('[data-call-foot]')`;
const clickIn = (label, gesture = false) => B.b.windowEval(`(() => { const b = ${button(label, FOOT)}; if (!b) return 'missing'; if (b.disabled) return 'disabled: ' + b.title; b.click(); return 'clicked'; })()`, gesture);
// A video plays at its size, as a page or a window shows it.
const PLAYS = (video) => `(() => { const v = ${video}; return v && v.videoWidth > 0 && !v.paused ? v.videoWidth + 'x' + v.videoHeight : ''; })()`;
const sized = (x) => /^\d+x\d+$/.test(x);
const windows = (n, ms = 10000) => waitFor(async () => (await B.b.windows()) === n, `${n} windows`, ms).then(() => true, () => false);
// What the window shows of the call.
const WINDOW = `JSON.stringify((() => {
    const pane = ${PANE};
    const tiles = [...document.querySelectorAll('[data-call-tile]')].map((t) => t.getBoundingClientRect());
    return {
        pane: !!pane, tiles: tiles.length, width: Math.round(tiles[0]?.width || 0),
        within: tiles.every((r) => r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight),
        menus: document.querySelectorAll('[data-call-menu]').length,
        names: document.querySelectorAll('[data-call-tile] > button:not([data-call-menu])').length,
        foot: [...document.querySelectorAll('[data-call-foot] button')].map((b) => b.getAttribute('aria-label')),
        styled: getComputedStyle(document.body).backgroundColor !== 'rgba(0, 0, 0, 0)', title: document.title,
        // Chromium quotes a family's name.
        fonts: [...document.fonts].filter((f) => f.family.replace(/"/g, '').startsWith('Dens name')).length,
    };
})())`;
// openWindow presses the pane's button, as a click, and waits for the
// window to show the call.
async function openWindow(what) {
    const pressed = await B.b.eval(`(() => { const b = ${OPEN}; if (!b) return 'missing'; b.click(); return 'clicked'; })()`, true);
    const opened = await windows(1);
    const drawn = opened && await waitFor(() => B.b.windowEval(`!!${PANE} && document.querySelectorAll('[data-call-tile]').length === 2`), `the call in its window, ${what}`, 10000).catch(() => false);
    return pressed === 'clicked' && opened && drawn === true;
}
// toText goes back to the channel shown before.
async function toText() {
    await B.b.eval('(setTimeout(() => history.back()), true)');
    await waitFor(() => B.b.eval(`!${PANE} && !${WINDOWED} && !!document.querySelector('textarea')`), 'bob back in a text channel');
}

try {
    A.b = await launch('chromium', 9541, { media: true, screen: true });
    B.b = await launch(which, 9542, { media: which === 'firefox' ? 'pulse' : true, screen: true, hover: true });
    for (const s of [A, B]) {
        await pair(s.b, s);
        // Bob deafens on D, from the call's window too.
        if (s === B) {
            const keys = await s.b.eval(`fetch('/api/settings', { method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ voiceKeys: { toggleDeafen: { code: 'KeyD', label: 'D' } } }) }).then((r) => r.status)`);
            if (keys !== 200) throw new Error(`bob's keys: ${keys}`);
        }
        await s.b.go(`http://localhost:${s.port}/den/${den}/${general}`);
        await waitFor(() => s.b.eval(`!!document.querySelector('button[title^="Join the call"]')`), `${s.name} voice channel`);
        await s.b.eval(`document.querySelector('button[title^="Join the call"]').click(), true`, true);
    }
    for (const s of [A, B]) {
        await waitFor(() => s.b.eval(`[...document.querySelectorAll('[role=status]')].some((e) => e.textContent.includes('Connected'))`), `${s.name} in the call`, 30000);
    }
    await waitFor(async () => (await B.b.eval(`document.querySelectorAll('ul[aria-label="In the call"] li').length`)) === 2, 'both in the call');
    await waitFor(() => B.b.eval(`!!${PANE}`), "bob's pane");

    // The pane moves to its window, with no menus, and the page shows a
    // line in its place.
    report(await openWindow('opened'), 'bob opens the call in a window of its own from the pane');
    const look = JSON.parse(await B.b.windowEval(WINDOW));
    const page = JSON.parse(await B.b.eval(`JSON.stringify({ pane: !!${PANE}, line: ${WINDOWED}?.innerText.replace(/\\s+/g, ' '), back: !!${button('Bring it back', WINDOWED)} })`));
    const foot = ['Mute', 'Deafen', 'Leave the call'];
    report(look.pane && look.tiles === 2 && look.within && look.styled && look.title === 'Dens call' && look.fonts > 0 && look.menus === 0 && look.names === 0 &&
        foot.every((f) => look.foot.includes(f)) && !look.foot.some((f) => /share|soundboard|settings/i.test(f || '')) && !page.pane && page.line && page.back,
        `the window holds the call without menus: ${JSON.stringify(look)}; the page: ${JSON.stringify(page)}`);
    await B.b.windowShot(`${HOME}/shot-window-${which}-window.png`).catch(() => {});
    await B.b.shot(`${HOME}/shot-window-${which}-line.png`);

    // Its tiles follow the window as it's resized.
    const wide = look.width;
    await B.b.windowSize(560, 480);
    const narrow = await waitFor(async () => {
        const w = JSON.parse(await B.b.windowEval(WINDOW));
        return w.width > 0 && w.width < wide && w.within ? w : null;
    }, 'the tiles fitted to a smaller window', 5000).catch((e) => e.message);
    await B.b.windowSize(960, 640);
    report(typeof narrow === 'object', `the tiles follow the window: ${wide} px wide, then ${JSON.stringify(narrow)}`);

    // Bob reads a text channel; the window stays.
    await toText();
    await sleep(1000);
    report(await B.b.windows() === 1 && await B.b.windowEval(`!!${PANE}`), 'bob reads a text channel, and the window keeps the call');

    // Alice shares, and bob watches in the window: it plays on its stage,
    // and nowhere in the page.
    report(await click(A, 'Share your screen', true) === 'clicked', 'alice shares her screen');
    const live = await waitFor(() => B.b.windowEval(`!!document.querySelector('[data-share-tile]')`), "alice's share in bob's window", 20000).catch(() => false);
    const watching = await B.b.windowEval(`(() => { const b = document.querySelector('[data-share-tile]'); if (!b) return 'missing'; b.click(); return 'clicked'; })()`);
    report(live === true && watching === 'clicked', "bob watches alice's share from its tile in the window");
    const staged = await waitFor(() => B.b.windowEval(PLAYS(`document.querySelector('[data-call-stage] video')`)), "alice's screen on the window's stage", 20000).catch((e) => e.message);
    await sleep(1500);
    const inPage = await B.b.eval(`!!${PLAYER}?.querySelector('video')`);
    report(sized(staged) && !inPage, `the window's stage plays alice's screen at ${staged}, and the page plays nothing (${inPage})`);
    await B.b.windowShot(`${HOME}/shot-window-${which}-stage.png`).catch(() => {});

    // A mute pressed in the window mutes bob, as alice sees.
    report(await clickIn('Mute') === 'clicked', 'bob presses Mute in the window');
    const muted = await waitFor(() => B.b.eval(`!!${button('Unmute')}`), "bob's page muted", 5000).catch(() => false);
    const seen = await waitFor(() => A.b.eval(`[...document.querySelectorAll('ul[aria-label="In the call"] li')].some((li) => li.textContent.includes('Bob') && !!li.querySelector('[aria-label=muted]'))`), "alice's page showing bob muted", 5000).catch(() => false);
    const inWindow = await B.b.windowEval(`!!${button('Unmute', FOOT)}`);
    report(muted === true && seen === true && inWindow, `bob is muted on his page (${muted}), in the window (${inWindow}) and on alice's (${seen})`);
    // His muted mark's tip, pinned by a click there, closes on Escape there.
    const TIP = `document.querySelector('[data-call-tile] button[aria-label=muted]')`;
    const SHOWN = `!document.getElementById(${TIP}.getAttribute('aria-describedby')).hidden`;
    await B.b.windowEval(`(() => { const t = ${TIP}; if (t) t.click(); return !!t; })()`);
    const pinned = await waitFor(() => B.b.windowEval(SHOWN), 'the tip pinned', 3000).catch(() => false);
    // Its listeners come with the page's next frame.
    await sleep(500);
    await B.b.windowEval(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })), true`);
    const unpinned = await waitFor(() => B.b.windowEval(`document.getElementById(${TIP}.getAttribute('aria-describedby')).hidden`), 'the tip closed', 3000).catch(() => false);
    report(pinned === true && unpinned === true, `bob's muted tip opens on a click in the window (${pinned}) and closes on Escape there (${unpinned})`);
    await clickIn('Unmute');
    // His deafen key, pressed in the window, deafens him, and again hears.
    const KEY = (type) => `(document.body.dispatchEvent(new KeyboardEvent('${type}', { code: 'KeyD', key: 'd', bubbles: true })), true)`;
    await B.b.windowEval(KEY('keydown'));
    await B.b.windowEval(KEY('keyup'));
    const deaf = await waitFor(() => B.b.eval(`!!${button('Undeafen')}`), "bob deafened from the window's key", 5000).catch(() => false);
    await B.b.windowEval(KEY('keydown'));
    await B.b.windowEval(KEY('keyup'));
    const hears = await waitFor(() => B.b.eval(`!!${button('Deafen')}`), 'bob hearing again', 5000).catch(() => false);
    report(deaf === true && hears === true, `bob's deafen key in the call's window deafens him (${deaf}) and hears again (${hears})`);

    // Closing the window: the player takes the share while bob reads a
    // channel, and the pane is back at the call's channel, its stage
    // playing it.
    const sizeOf = async () => JSON.parse(await B.b.windowEval('JSON.stringify([innerWidth, innerHeight])'));
    const had = await sizeOf();
    await B.b.closeWindow();
    const inPlayer = await waitFor(() => B.b.eval(PLAYS(`${PLAYER}?.querySelector('video')`)), 'the share back in the player', 10000).catch((e) => e.message);
    report(await windows(0) && sized(inPlayer), `closing the window, the player plays alice's screen beside the channel: ${inPlayer}`);
    // The player's bar opens the window again, which takes the share, and
    // then the call's pane in the page.
    const bar = JSON.parse(await B.b.eval(`JSON.stringify([...${PLAYER}.querySelectorAll('[data-player-window], [data-player-minimize], [data-player-maximize]')].map((b) => b.title))`));
    await B.b.shot(`${HOME}/shot-window-${which}-player.png`);
    await B.b.eval(`${PLAYER}.querySelector('[data-player-window]').click(), true`, true);
    const popped = await windows(1) && await waitFor(() => B.b.windowEval(PLAYS(`document.querySelector('[data-call-stage] video')`)), 'the share in the window again', 10000).catch((e) => e.message);
    const gone = await B.b.eval(`!${PLAYER}?.querySelector('video')`);
    report(bar.join('|') === 'Open the call in a window of its own|Minimize|Open the call' && sized(popped) && gone,
        `the player's bar, ${bar.join(', ')}, opens the call's window, which plays the share (${popped}), the player gone (${gone})`);
    await B.b.closeWindow();
    await windows(0);
    await waitFor(() => B.b.eval(PLAYS(`${PLAYER}?.querySelector('video')`)), 'the share in the player again', 10000);
    await B.b.eval(`${PLAYER}.querySelector('[data-player-maximize]').click(), true`);
    report(await waitFor(() => B.b.eval(`!!${PANE}`), "the call's pane", 5000).catch(() => false) === true, "the player's Open the call opens the call's channel");
    const back = await waitFor(() => B.b.eval(`!!${PANE} && !${WINDOWED} && ${PLAYS(`${PANE}.querySelector('[data-call-stage] video')`)}`), 'the pane back, playing the share', 10000).catch((e) => e.message);
    report(sized(back), `the pane is back, its stage playing alice's screen: ${back}`);

    // Bring it back closes the window and brings the pane back. The window
    // opens at the size the last one had, which the browser kept as it went.
    report(await openWindow('again'), 'bob opens the window again');
    await waitFor(() => B.b.eval(`!!${WINDOWED}`), 'the line in the pane\'s place', 5000);
    const place = JSON.parse(await B.b.eval(`localStorage.getItem('DENS_CALL_WINDOW') || 'null'`));
    const has = await sizeOf();
    // Headless Chromium opens every window at one size, whatever it's asked
    // for, so there the place kept is what's checked.
    const sizedAs = which === 'chromium' || (Math.abs(has[0] - had[0]) <= 2 && Math.abs(has[1] - had[1]) <= 2);
    report(!!place && place.w === had[0] && place.h === had[1] && had[1] !== 580 && sizedAs,
        `the window opens at the size the last one had: ${JSON.stringify(had)} kept as ${JSON.stringify(place)}, and now ${JSON.stringify(has)}`);
    await B.b.eval(`${button('Bring it back', WINDOWED)}.click(), true`);
    const brought = await windows(0) && await waitFor(() => B.b.eval(`!!${PANE}`), 'the pane back', 5000).catch(() => false);
    report(brought === true, `Bring it back closes the window, and the pane is back: ${brought}`);

    // A reload of the window closes it, and the pane is back.
    report(await openWindow('to reload'), 'bob opens the window to reload it');
    await B.b.windowReload().catch(() => {});
    const reloaded = await windows(0) && await waitFor(() => B.b.eval(`!!${PANE}`), 'the pane back after the reload', 5000).catch(() => false);
    report(reloaded === true, `a reload of the window closes it, and the pane is back: ${reloaded}`);

    report(await click(A, 'Stop sharing your screen') === 'clicked', 'alice stops sharing');

    // Leaving from the window closes it; so does reloading the page.
    report(await openWindow('to leave'), 'bob opens the window to leave');
    report(await clickIn('Leave the call') === 'clicked', 'bob leaves from the window');
    const left = await windows(0) && await waitFor(() => B.b.eval(`!${PANE} && !${WINDOWED} && !${button('Leave the call')}`), 'bob out of the call', 10000).catch(() => false);
    report(left === true, `leaving from the window closes it, and bob is out of the call: ${left}`);
    await B.b.go(`http://localhost:${B.port}/den/${den}`);
    await waitFor(() => B.b.eval(`!!document.querySelector('button[title^="Join the call"]')`), 'bob voice channel again');
    await B.b.eval(`document.querySelector('button[title^="Join the call"]').click(), true`, true);
    await waitFor(() => B.b.eval(`!!${PANE}`), "bob's pane again", 30000);
    report(await openWindow('to reload the page'), 'bob joins again and opens the window');
    await B.b.go(`http://localhost:${B.port}/den/${den}`);
    report(await windows(0), 'reloading the page closes the window');
} catch (e) {
    c.fail(e);
    for (const s of [A, B]) {
        try {
            await s.b?.shot(`${HOME}/shot-window-${which}-${s.name}-fail.png`);
        } catch {}
    }
} finally {
    for (const s of [A, B]) await s.b?.close().catch(() => {});
    c.finish();
}

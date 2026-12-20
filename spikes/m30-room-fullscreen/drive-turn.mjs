// The room's fullscreen spike (spikes/m30-room-fullscreen), in Chromium
// and Firefox, headed: the room's frame, as youtube.jsx makes it, in a
// stage in bob's page under the page's CSP as shipped, turned from one
// video to the next two ways: a new frame, as the room does today, and
// loadVideoById posted to the frame it has. Each phase writes what it
// recorded to ~/fixtures: the frame's messages, the page's commands, its
// focus and fullscreen signals, and the driver's marks. Spike code.
//
//   fork BROWSER     fullscreen by YouTube's button, its double click and
//                    the stage's f, then the next video by a new frame, by
//                    loadVideoById and by cueVideoById, and past an end
//   turn BROWSER     what the frame reports around a turn: mid-play,
//                    paused, ended, raced against the end, the same video
//                    twice, long to short and back, a start time, a cue,
//                    a refused video, a missing one and a live one
//   stage BROWSER    the stage in fullscreen from the bar's button: a new
//                    frame in it, fs=0, and the focus after a click there
//   volume BROWSER   the player's volume and mute, set by the member and
//                    by command, into the next video both ways
import { setTimeout as sleep } from 'node:timers/promises';
import fs from 'node:fs';
import { BOB, HOME, pair, waitFor } from './browsers.mjs';
import { headedChromium, headedFirefox, xinput } from './headed.mjs';
import { REC, out } from './lib.mjs';
import { trials } from './phases.mjs';

const [, , phase, browser, ...rest] = process.argv;
// Where a click lands in the page, outside the stage.
const PAGE = [1100, 700];

let w;
try {
    fs.mkdirSync(`${HOME}/fixtures`, { recursive: true });
    w = browser === 'firefox' ? await headedFirefox(9582) : await headedChromium(9581);
    await pair(w, BOB);
    await w.go(`http://localhost:${BOB.port}/`);
    await waitFor(() => w.eval(`!!document.querySelector('nav[aria-label=Channels], [data-rail-den], main')`), 'the page');
    await w.eval(REC());
    // A click in the page, which a member has made by the time a room
    // opens: the player may then start with its sound.
    await w.click(...PAGE);
    await sleep(300);
    out('browser', { name: w.name, version: w.version, input: w.input, activation: await w.eval('navigator.userActivation.hasBeenActive') });
    // A member leaves fullscreen by Escape, the X server's here: the
    // browser's own fullscreen takes it before any page does.
    w.leave = () => w.xkey('Escape');
    const page = w.shot;
    w.shot = async (name) => {
        await page(`${name}.png`);
        xinput.shot(`${name}-display.png`);
    };
    const all = trials(w, { dir: `${HOME}/fixtures`, shots: HOME });
    if (!all[phase]) throw new Error(`no phase ${phase}`);
    await all[phase](...rest);
    console.log('ALL OK');
} catch (e) {
    console.log(`BAD ${e.stack || e.message}`);
    process.exitCode = 1;
} finally {
    await w?.close().catch(() => {});
    process.exit(process.exitCode || 0);
}

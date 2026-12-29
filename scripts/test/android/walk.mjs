// The Android e2e's phone walk: the page in the app's WebView at 390
// CSS pixels, through drive.mjs, as the phone check walks the browsers
// (scripts/test/browser/screens.mjs), with what only a phone has: Android's
// own taps, swipes and long presses (adb shell input), Back by
// KEYCODE_BACK, Back at the DMs list leaving the app, and the keyboard,
// which the e2e has show beside the emulator's own
// (show_ime_with_hard_keyboard).
// Runs in the Android container, beside adb, with screens.mjs beside it.
//
//   node walk.mjs SERIAL OUT CTX [PART...]
//
// CTX is a JSON file of the den's IDs: den, general and random, a text
// channel besides; for first, an invite, the code another install of the
// member's shows, and the phone's name and model; and for lock, the
// member's DM recovery key, as seal. PART is
// first, the page's first screens: no local password asked, a line saying
// Link previews are on, the form an invite opens, and the phone signed in
// by the code, typed by Android's taps and keyboard, to the den's
// list, whose settings list the phone among the member's devices by its
// name, with its model under it; lock, the phone's screen lock asked for
// in a local password's place; around, getting around from the rail to
// a channel, the list and the members, and Back up to the DMs list and out
// of the app; touch:
// a long press, a sheet's swipe down and Back, three lines sent by the send
// button with the keyboard up, and a tip's tap;
// pages: the settings and Manage as lists of pages that Back
// walks out of, the phone's settings without keyboard shortcuts or screen
// share, the viewer swiped through a message's photos, zoomed by a double
// tap and closed by Back, a dialog swiped down, and the system bars
// taking the page's background as its theme changes; call: in
// a call with desk, whose desk.mjs answers at CTX's desk, its length on
// Lounge's row as desk's page shows it, from a text channel and
// without going to the list, the call's bar and button, desk's
// share docked above the channel, full screen and back, a tap on the
// button muting and unmuting, then, with its role push to talk, held
// through Android's own touch while desk sees the member ring, with no
// long press's buzz, and let go as the notification shade comes down
// mid-press, desk leaving and joining again, whose sounds the page plays
// through the call's context, and the call left from its bar; room:
// the call's room, which needs YouTube, on the internet: opened from its
// tile, two videos queued by their links, the player full screen through
// the shell, and the next video playing in the frame the room has, still
// full screen, until Back;
// reactions: desk's reaction on the member's message, whose
// phone_msg CTX names, shown as a chip, and the member's on desk's,
// desk_msg, from the long press's quick row, which stays for desk to see,
// with the chip's tip by a long press; polls: desk's poll, whose
// desk_poll CTX names, voted on by Android's own touch, its totals and
// voters showing; relay: Keybind relay turned on in the settings,
// which has Android ask to let Dens reach its network, allowed on its
// dialog, and the member's install beside desk's listed as sharing its
// sound, whose Listen plays it across the link, as media, the page held as
// shown and Wi-Fi kept awake, moving into a call's sound as the phone joins
// one, CTX's den's Lounge, and back to media as it leaves, until Stop lets
// them go; or screens, every
// member's screen with its picture and its audit, which fails as the phone
// check's does on a touch screen. around unless given.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { webview } from './drive.mjs';
import {
    CALL, LIST_END, audits, barPlaced, buttonPlaced, dockedPlaced, gettingAround, helpers, listEnds, memberScreens, openDMs, openDen, pages, quickReacting,
    touching, waitFor,
} from './screens.mjs';

const ADB = '/opt/android/sdk/platform-tools/adb';
const APP = process.env.ANDROID_APP || 'chat.dens.Dens.dev';
const [, , serial, out, ctxFile, ...parts] = process.argv;
// PREFIX names the walk's pictures, as a second walk at another font scale
// keeps its own.
const PREFIX = process.env.WALK_PREFIX || 'phone-';
const ctx = JSON.parse(fs.readFileSync(ctxFile, 'utf8'));
const want = (p) => (parts.length ? parts : ['around']).includes(p);
const adb = (...args) => execFileSync(ADB, ['-s', serial, ...args], { encoding: 'utf8' }).trim();
fs.mkdirSync(out, { recursive: true });

let ok = true;
const report = (good, what) => {
    ok &&= !!good;
    console.log(`${good ? 'OK  ' : 'BAD '} ${what}`);
};

// The rail is the list pane's left edge, on screen with a den's list and
// with the DMs list: a page opened at / starts in the place the member
// last went to, so a step waits for the rail and taps to where it starts.
// The DMs list alone holds the settings' cog as a link.
const RAIL = `document.querySelector('[data-rail]')`;
const DMS_COG = `document.querySelector('[data-pane=list] :is(a, button)[aria-label="Settings"]')`;

// front is whether the app's activity is on top.
const front = () => new RegExp(`topResumedActivity=[^\\n]*${APP.replaceAll('.', '\\.')}/`).test(adb('shell', 'dumpsys', 'activity', 'activities'));

// The WebView's place on the screen, in the device's pixels, and the
// page's pixels to the device's: what turns a spot on the page into one
// Android's input taps.
function webViewBounds() {
    const dump = adb('exec-out', 'uiautomator', 'dump', '/dev/tty');
    const m = dump.match(/class="android\.webkit\.WebView"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/);
    if (!m) throw new Error('no WebView on the screen');
    return { left: Number(m[1]), top: Number(m[2]), right: Number(m[3]), bottom: Number(m[4]) };
}

// What first and lock share: the page's buttons, and a step that keeps a
// picture of what it failed at.
const button = (text, within = 'document') => `[...${within}.querySelectorAll('button')].find((e) => e.textContent.trim() === ${JSON.stringify(text)})`;
const DIALOG = `document.querySelector('[role=dialog]')`;
const stepper = (h) => async (name, fn) => {
    try {
        await fn();
    } catch (e) {
        report(false, `${name}: ${e.message}`);
        await h.snap(`${name}-failed`).catch(() => {});
        throw e;
    }
};

// first opens a new phone's page and signs it in by the code the member's
// other install shows, as a member does: each field tapped, and typed into
// by Android's keyboard, and each button tapped, with a picture and an
// audit of each screen. The harness presses Allow on the other install.
async function first(h, d, c) {
    const fill = async (x, text) => {
        await d.tap(x);
        await d.type(text);
    };
    const reached = (x, what, ms = 15000) => h.wait(x, what, ms).then(() => true, () => false);
    const step = stepper(h);
    const IN = `document.querySelector('[data-no-dens]')`;
    await step('open', async () => {
        if (!(await reached(button('I already use Dens', IN), 'the page with no den', 30000))) throw new Error('no way in');
        report(await h.ev(`!document.querySelector('input[type=password]') && !document.getElementById('link-previews')`),
            'a new phone opens at the ways in, with no local password to set and no question about link previews');
        report(await h.ev(`!!document.querySelector('[data-previews-on] button') && localStorage.getItem('DENS_YOUTUBE') === '1' && localStorage.getItem('DENS_STEAM') === '1'`),
            'link previews are on, and a line says so, with Change');
        await h.snap('no-dens');
    });
    await step('invite', async () => {
        // The form a new member joins by, walked to and left: the
        // release's app joins a den through it.
        await d.tap(button('I have an invite', IN));
        await h.wait(`document.querySelector('[role=dialog] [data-way=invite] input')`, 'Add a den');
        await h.snap('add-den');
        await fill(`document.querySelector('[role=dialog] [data-way=invite] input')`, c.invite);
        await d.tap(button('Continue', `document.querySelector('[role=dialog] [data-way=invite]')`));
        if (!(await reached(button('Join as someone new'), 'the den the invite names'))) throw new Error("the invite didn't show its den");
        await h.ev('document.activeElement?.blur(), true');
        await h.snap('add-den-choose');
        await d.tap(button('Join as someone new'));
        await h.wait(`document.querySelector('[role=dialog] input[autocomplete=username]')`, 'the form to join');
        await h.ev('document.activeElement?.blur(), true');
        await h.snap('add-den-join', { scroll: DIALOG, max: 3 });
        await d.back();
        await h.wait(`!${DIALOG}`, 'the form left');
    });
    await step('sign-in', async () => {
        await d.tap(button('I already use Dens', IN));
        // The emulator has no camera, so the code is typed there.
        report(await reached(`document.querySelector('[role=dialog] [data-type-secret]')`, "the code's boxes")
            && !(await h.ev(`!!document.querySelector('[role=dialog] [data-scanner]')`)), 'with no camera, I already use Dens takes the code typed');
        await h.snap('type-code');
        await fill(`document.querySelector('[role=dialog] [data-type-url]')`, c.code.url);
        await fill(`document.querySelector('[role=dialog] [data-type-secret]')`, c.code.secret);
        await d.tap(button('Continue', DIALOG));
        // The other install allows it as soon as it hears, so the wait for
        // Allow may be gone before it's seen.
        const joined = await reached(`document.querySelector('[data-rail-den][aria-current=page]') && document.querySelector('[data-den-menu]')
            && !document.querySelector('[data-pane=list]').inert`, "the den's list", 40000);
        report(joined, 'the den opens at its list, its tile on the rail, once the other install allows the phone, with no den password asked');
        await h.snap('den-joined');
    });
    await step('devices', async () => {
        // A member's own sections of a den are under the cog of its list.
        const cog = `document.querySelector('[data-pane=list] button[aria-label="Settings"]')`;
        await h.wait(cog, "the den's cog");
        await d.tap(cog);
        await d.tap(`document.querySelector('[role=dialog] [data-section=devices]')`);
        const device = await waitFor(() => h.ev(`(() => {
            const li = [...document.querySelectorAll('[role=dialog] [data-panel] li')].find((l) => l.textContent.includes('This device'));
            if (!li) return null;
            const under = [...li.querySelectorAll('span.block')].map((e) => e.textContent.trim()).filter((t) => !t.startsWith('Added'));
            return { name: li.querySelector('.font-medium')?.textContent.trim(), under };
        })()`), 'this device in Devices', 10000).catch(() => null);
        report(device?.name === c.device && device.under.length === 1 && device.under[0] === c.model,
            `the den lists this phone by its name, with its model under it: ${JSON.stringify(device)}`);
        await h.snap('devices');
        // Back to the settings' list, out of them, and from the den's list
        // to the DMs list.
        await d.back();
        await d.back();
        await d.back();
        await h.wait(`location.pathname === '/' && document.querySelector('[data-dms-list]')`, 'the DMs list');
    });
}

// The emulator's PIN is set only around what asks for it, since a phone
// with one locks as its screen goes off, which other steps do.
const PIN = '1234';
const setPIN = () => adb('shell', 'locksettings', 'set-pin', PIN);
const clearPIN = () => {
    try {
        adb('shell', 'locksettings', 'clear', '--old', PIN);
    } catch { /* none was set */ }
};
const enterPIN = () => {
    adb('shell', 'input', 'text', PIN);
    adb('shell', 'input', 'keyevent', 'KEYCODE_ENTER');
};
// sheet waits for Android's prompt with title, or for it to go. Android
// keeps it out of pictures, not out of its accessibility tree, where the
// page's own words may be the same.
const sheet = (title, up = true) => waitFor(() => (adb('exec-out', 'uiautomator', 'dump', '/dev/tty').match(/<node [^>]*>/g) || [])
    .some((n) => n.includes(`text="${title}"`) && !n.includes(`package="${APP}"`)) === up,
    up ? `Android's prompt, saying ${title}` : "Android's prompt gone", 20000);

// lock is the phone's screen lock in place of a local password: the DM
// recovery key kept back from a phone with no screen lock, then behind
// Android's own prompt, cancelled and answered by its PIN, and a code for
// another device behind it too. The page keeps running under the prompt.
async function lock(h, d, c) {
    const step = stepper(h);
    const said = (text) => h.wait(`${DIALOG}?.textContent.includes(${JSON.stringify(text)})`, text, 15000);
    const SHOWN = `document.querySelector('[role=dialog] [data-panel] p.select-all')?.textContent.trim()`;
    try {
        await step('no-screen-lock', async () => {
            await h.ev(`window.walkedHere = true`);
            await d.tap(`document.querySelector('[data-rail-den]')`);
            const cog = `document.querySelector('[data-pane=list] button[aria-label="Settings"]')`;
            await h.wait(cog, "the den's cog");
            await d.tap(cog);
            await d.tap(`document.querySelector('[role=dialog] [data-section=password]')`);
            await d.tap(button('Show key', DIALOG));
            await h.wait(`document.querySelector('[role=dialog] form [data-screen-lock]')`, 'the line saying the phone asks');
            report(await h.ev(`!document.querySelector('[role=dialog] form:has([data-screen-lock]) input')`), 'showing the DM recovery key asks for no password on the page');
            await h.snap('show-key');
            await d.tap(button('Show key', DIALOG));
            await said('Set a screen lock');
            report(!(await h.ev(SHOWN)), 'with no screen lock on the phone, no key shows, and Dens says to set one');
        });
        await step('cancelled', async () => {
            setPIN();
            await d.tap(button('Show key', DIALOG));
            await sheet('Show your DM recovery key');
            adb('shell', 'input', 'keyevent', 'KEYCODE_BACK');
            await sheet('Show your DM recovery key', false);
            await said("didn't confirm");
            report(!(await h.ev(SHOWN)), "Android's prompt says what it's for, and cancelled, shows no key");
        });
        await step('answered', async () => {
            await d.tap(button('Show key', DIALOG));
            await sheet('Show your DM recovery key');
            enterPIN();
            const key = await h.wait(SHOWN, 'the key', 15000).then(() => h.ev(SHOWN));
            report(key === c.seal, "the PIN typed into Android's prompt shows the DM recovery key, the one the member's other install has");
            await d.tap(button('Hide', DIALOG));
            await d.back();
            await d.back();
        });
        await step('add-device', async () => {
            await h.wait(`!${DIALOG}`, 'the settings left');
            await d.tap(`document.querySelector('[data-den-menu]')`);
            await d.tap(`[...document.querySelectorAll('[role=menu] button, [role=menuitem], [role=dialog] button')].find((e) => e.textContent.trim() === 'Add a device')`);
            await h.wait(`document.querySelector('[data-link-start]')`, 'Add a device');
            await h.snap('add-device');
            await d.tap(button('Show code', DIALOG));
            await sheet('Add a device');
            enterPIN();
            await h.wait(`document.querySelector('[data-link-code] [data-code-secret]')`, 'the code', 15000);
            report(true, 'Add a device shows its code once the PIN is typed');
            await d.tap(button('Cancel', DIALOG));
            await h.wait(`!${DIALOG}`, 'Add a device closed');
            report(await h.ev(`window.walkedHere === true`), 'the page stayed the same one behind each prompt');
        });
        await d.back();
        await h.wait(`location.pathname === '/' && document.querySelector('[data-dms-list]')`, 'the DMs list');
    } finally {
        clearPIN();
    }
}

// OWN_THEME is a theme of a member's own as its code: Plum, dark, on
// #2b1d3a.
const OWN_THEME = 'dens-theme:1.d.r.2b1d3aeae0f5c084fc7dd3fcfbbf2409090b00bafe00d390fcb700ff627d.506c756d';

// hex writes red, green and blue bytes as #rrggbb.
const hex = (rgb) => `#${[...rgb].map((v) => v.toString(16).padStart(2, '0')).join('')}`;

// bars checks the status and navigation bars take the page's background,
// with the theme the system's, then Dark, then Light, each chosen on the
// settings' Appearance page and worn by Use, its editor a tab along the
// page's foot, then a theme of the member's own, pasted as its
// code, then the system's again. The settings open from the DMs list.
async function bars(h, d, c) {
    const background = () => h.ev(`(() => { const c = document.createElement('canvas').getContext('2d');
        c.fillStyle = getComputedStyle(document.body).backgroundColor; c.fillRect(0, 0, 1, 1);
        return [...c.getImageData(0, 0, 1, 1).data.slice(0, 3)]; })()`);
    const near = (a, b) => [1, 3, 5].every((i) => Math.abs(parseInt(a.slice(i, i + 2), 16) - parseInt(b.slice(i, i + 2), 16)) <= 3);
    const painted = async (theme) => {
        const want = hex(await background());
        const got = await waitFor(() => {
            const b = d.bars();
            return near(b.top, want) && near(b.bottom, want) && b;
        }, `the bars in ${want}`, 6000).catch(() => d.bars());
        report(near(got.top, want) && near(got.bottom, want), `with the ${theme} theme, the bars take the page's background, ${want}: ${JSON.stringify(got)}`);
    };
    // use wears the theme the editor shows, but one already worn, which
    // says In use in Use's place.
    const USE = `[...document.querySelectorAll('[data-theme-editor] button')].find((b) => b.textContent.trim() === 'Use')`;
    const use = async () => {
        await d.tap(`document.querySelector('[data-foot-tab=editor]')`);
        await waitFor(() => h.has(`${USE} || document.querySelector('[data-worn-mark]')`), 'Use or In use');
        if (await h.has(USE)) await d.tap(USE);
        await sleep(800);
    };
    const pick = async (theme) => {
        await d.tap(`document.querySelector('[data-foot-tab=themes]')`);
        await d.tap(`document.querySelector('[data-theme-row=${theme}]')`);
        await use();
    };
    await h.go('/');
    await h.wait(RAIL, 'the rail');
    await painted("system's");
    await openDMs(h.b, c.den, (x) => d.tap(x));
    await h.wait(DMS_COG, "the DMs list's cog");
    await d.tap(DMS_COG);
    await d.tap(`document.querySelector('[role=dialog] [data-section=appearance]')`);
    for (const theme of ['dark', 'light']) {
        await pick(theme);
        await painted(theme);
    }
    // A theme of the member's own, pasted as its code: the WebView
    // wears it, and the bars its background.
    await d.tap(`document.querySelector('[data-foot-tab=themes]')`);
    await h.click(h.byText('[data-themes] button', 'Paste a code'));
    await h.ev(`(() => { const el = document.querySelector('[data-themes] form textarea');
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(el, ${JSON.stringify(OWN_THEME)});
        el.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
    await h.click(h.byText('[data-themes] button', 'Add'));
    await waitFor(() => h.has(`document.querySelector('[data-theme-editor] input[data-theme-name]')`), 'the pasted theme shown');
    await use();
    const wears = hex(await background());
    report(wears === '#2b1d3a', `the page wears a theme pasted as its code, its background ${wears}`);
    await painted("member's own");
    await h.click(h.byText('[data-theme-editor] button', 'Remove'));
    await pick('system');
    await d.back();
    await d.back();
}

// styledName checks the WebView draws a name in the font its member
// picked: desk's, in general, in Pacifico, once the WebView has
// fetched the face.
async function styledName(h, c) {
    await h.go(`/den/${c.den}/${c.general}`);
    const NAME = `[...document.querySelectorAll('[data-scroller] [data-name]')].find((n) => n.textContent === 'Desk')`;
    await h.wait(NAME, "desk's name in general");
    const drawn = () => h.ev(`(() => { const n = ${NAME}; const f = [...document.fonts].find((x) => x.family.includes('Dens name pacifico'));
        return JSON.stringify({ font: getComputedStyle(n).fontFamily.split(',')[0].replace(/"/g, ''), color: getComputedStyle(n).color, face: f ? f.status : 'none' }); })()`).then(JSON.parse);
    const got = await waitFor(async () => { const g = await drawn(); return g.font === 'Dens name pacifico' && g.face === 'loaded' && g; }, "desk's name in its font", 15000)
        .catch(() => drawn());
    report(got.font === 'Dens name pacifico' && got.face === 'loaded' && got.color !== 'rgba(0, 0, 0, 0)', `the WebView draws desk's name in the font it picked, the face fetched: ${JSON.stringify(got)}`);
    await h.snap('styled-name');
}

// callWalk walks a call with desk, the den's owner,
// whose desk.mjs answers at c.desk with what its page shows of the call,
// and c.name the member's name there: the member joins Lounge from the
// den's list, opened by its tile on the rail, as desk shares, which opens
// the call's pane, and Back returns to the list; taps desk's LIVE there
// and goes to general, and
// from there on, never back to the list, finds the call's bar under its
// header, desk's share docked under the bar and the call's button above
// the composer; plays the share full screen with a tap, which the shell
// shows, and Back docks it again; mutes and unmutes with a tap on the
// button, which desk sees; sets its role to push to talk in the settings;
// holds it through Android's own touch, past a long press, while desk
// sees the member ring, and not before or after; holds it again as the
// notification shade comes down, which lets it go; hears desk leave and
// join again through the call's context, as Android plays the call's
// voices, which a hook in the page counts; hears desk, muted, play
// a sound of the den's soundboard, which the page plays from the call's
// track through the call's context, desk's ring lit while it plays, and
// plays one from the bar's soundboard, its sheet, which desk receives;
// and leaves from the bar.
async function callWalk(h, d, c) {
    const desk = async (path, method = 'GET') => (await fetch(c.desk + path, { method })).json();
    const onDesk = async () => (await desk('/call')).members.find((m) => m.name === c.name);
    const BUTTON = `document.querySelector('[data-call-button]')`;
    const inList = (name) => `[...document.querySelectorAll('nav[aria-label=Channels] button')].find((b) => b.textContent.trim() === ${JSON.stringify(name)})`;
    const LIVE = `[...document.querySelectorAll('ul[aria-label="In the call"] button')].find((b) => b.textContent.trim() === 'LIVE')`;
    const call = () => h.ev(CALL);
    const step = async (name, fn) => {
        try {
            await fn();
        } catch (e) {
            report(false, `${name}: ${e.message}`);
            await h.snap(`${name}-failed`).catch(() => {});
        }
    };
    const said = (line) => d.shellLog().split('\n').filter((l) => l.includes(line)).length;
    await step('call-join', async () => {
        report((await desk('/share', 'POST')).share === 'clicked', 'desk shares its screen in Lounge');
        await h.go('/');
        await h.wait(RAIL, 'the rail');
        await openDen(h.b, c.den, (x) => d.tap(x));
        await h.wait(inList('Lounge'), "the den's list");
        await d.tap(inList('Lounge'));
        await h.wait(`[...document.querySelectorAll('[role=status]')].some((e) => e.textContent.includes('Connected'))`, 'the call', 30000);
        await waitFor(onDesk, 'desk to see the member in the call', 15000);
        const pane = await h.has(`document.querySelector('[data-call-pane]')`);
        await h.snap('call-pane');
        await d.back();
        const listed = await waitFor(async () => !(await h.has(`document.querySelector('[data-call-pane]')`)) && (await h.has(inList('Lounge'))), 'the list again', 8000).catch(() => false);
        report(pane && listed, `joining from the list opens the call's pane (${pane}), and Back returns to the list (${listed})`);
        report(!(await h.has(`document.querySelector('button[aria-label="Share your screen"]')`)), "the WebView's call has no share button");
        // The call's length on Lounge's row, as desk's page shows it,
        // read a moment apart.
        const seconds = (text) => (text || '').split(':').reduce((n, x) => n * 60 + Number(x), 0);
        const length = await h.ev(`document.querySelector('[data-call-length]')?.textContent.trim() || ''`);
        const onDeskPage = (await desk('/call')).length;
        report(/^\d+:\d\d$/.test(length) && /^\d+:\d\d$/.test(onDeskPage) && Math.abs(seconds(length) - seconds(onDeskPage)) <= 2,
            `the WebView shows the call's length on Lounge's row, ${length}, as desk's page does, ${onDeskPage}`);
        await h.snap('call-list');
    });
    await step('call-docked', async () => {
        await h.wait(LIVE, "desk's share", 30000);
        await d.tap(LIVE);
        await d.tap(inList('general'));
        const at = await waitFor(async () => {
            const x = await call();
            return x.video?.w > 0 && x.video.playing && x;
        }, "desk's share docked and playing", 20000).catch(call);
        await h.snap('call-docked');
        report(barPlaced(at) && at.bar_text === 'Connected to Lounge', `from general, the call's bar shows under its header: ${JSON.stringify({ bar: at.bar, header: at.header?.bottom, text: at.bar_text })}`);
        report(buttonPlaced(at) && at.button.role === 'toggleMute' && at.button.label === 'Mute',
            `the call's button, 64 pixels at the screen's foot on the right, above the composer, toggles mute, unmuted: ${JSON.stringify({ button: at.button, composer: at.composer?.top })}`);
        report(dockedPlaced(at), `desk's share docks above the channel, under the bar, at the screen's width and the share's shape: ${JSON.stringify({ docked: at.docked, video: at.video })}`);
        const end = await h.ev(LIST_END);
        report(listEnds(end, at), `the list ends at its newest message, ${end} pixels above its foot, and nothing else scrolls: ${JSON.stringify({ row: at.rowScrolls, page: at.pageScrolls })}`);
    });
    await step('call-full', async () => {
        const [shown, hidden] = [said('page: full screen'), said('page: out of full screen')];
        await d.tap(`document.querySelector('section[data-docked] video')`);
        const full = await waitFor(async () => (await call()).full && said('page: full screen') > shown, 'full screen through the shell', 8000).catch(() => false);
        await h.snap('call-full');
        await d.back();
        const back = await waitFor(async () => {
            const x = await call();
            return !x.full && dockedPlaced(x) && said('page: out of full screen') > hidden && x;
        }, 'docked again', 8000).catch(() => false);
        report(full && back, `a tap plays the share full screen, which the shell shows (${!!full}), and Back docks it again (${!!back})`);
    });
    await step('call-mute', async () => {
        await d.tap(BUTTON);
        const muted = await waitFor(async () => (await onDesk())?.muted, 'desk to see the member muted', 8000).catch(() => false);
        const at = await call();
        await h.snap('call-muted');
        report(muted && at.button.label === 'Unmute' && at.button.struck, `a tap on the call's button mutes, struck through, and desk sees it: ${JSON.stringify(at.button)}`);
        await d.tap(BUTTON);
        const unmuted = await waitFor(async () => (await onDesk())?.muted === false, 'desk to see the member unmuted', 8000).catch(() => false);
        report(unmuted && (await call()).button.label === 'Mute', 'another unmutes, which desk sees');
    });
    await step('call-role', async () => {
        // The settings open by script, from the list that stays off screen.
        await h.click(`document.querySelector('[data-pane=list] button[aria-label="Settings"]')`, 'the settings');
        await d.tap(`document.querySelector('[role=dialog] [data-section=voice]')`);
        const group = `document.querySelector('[role=radiogroup][aria-label="The call\\'s button"]')`;
        const roles = await h.ev(`[...(${group}?.querySelectorAll('input') || [])].map((i) => i.getAttribute('aria-label') + (i.checked ? ' (chosen)' : ''))`);
        const sending = await h.has(`document.querySelector('[role=radiogroup][aria-label="Sending your voice"]')`);
        report(roles.join(', ') === 'Toggle mute (chosen), Push to mute, Push to talk' && !sending, `the button's role takes Sending your voice's place: ${roles.join(', ')}`);
        await d.tap(`${group}.querySelector('input[aria-label="Push to talk"]')`);
        await h.snap('call-role');
        await d.back();
        await d.back();
        const ptt = await waitFor(async () => (await call()).button?.role === 'ptt' && !(await h.has(`document.querySelector('[role=dialog]')`)), 'push to talk', 8000).catch(() => false);
        report(ptt, 'the call\'s button now pushes to talk, and Back left the settings for general');
    });
    await step('call-hold', async () => {
        const before = await waitFor(async () => (await onDesk())?.rings === false && (await onDesk()), 'the member quiet on desk', 8000).catch(() => null);
        const buzzed = d.buzzes();
        await d.down(BUTTON);
        const rang = await waitFor(async () => (await onDesk())?.rings, 'desk to see the member ring', 8000).catch(() => false);
        await sleep(2000);
        const still = (await onDesk())?.rings;
        const at = await call();
        await h.snap('call-held');
        await d.up();
        const quiet = await waitFor(async () => (await onDesk())?.rings === false, 'desk to see the member let go', 8000).catch(() => false);
        report(!!before && rang && still && quiet && at.button.pressed === 'true' && at.button.talking,
            `held through Android's own touch, past a long press, the call's button talks, in the ring's color, and desk sees the member ring only while it's held: ${JSON.stringify({ before: before?.rings, rang, still, quiet, button: at.button })}`);
        const buzzes = d.buzzes() - buzzed;
        report(buzzes === 0, `and the phone buzzes for no long press as it's held, the browser making no gesture of it: ${buzzes} buzzes`);
    });
    await step('call-shade', async () => {
        await d.down(BUTTON);
        const rang = await waitFor(async () => (await onDesk())?.rings, 'desk to see the member ring', 8000).catch(() => false);
        d.shade(true);
        const quiet = await waitFor(async () => (await onDesk())?.rings === false, 'desk to see the member let go', 8000).catch(() => false);
        const at = await call();
        await h.snap('call-shade');
        d.shade(false);
        await sleep(800);
        await d.up();
        report(rang && quiet && at.button.pressed === 'false', `held as the notification shade comes down, the call's button lets go, which desk sees: ${JSON.stringify({ rang, quiet, button: at.button })}`);
    });
    await step('call-sound', async () => {
        // What the page plays, by what each sound lasts: the call's context
        // plays a decoded sound, and an element a file. Each lasts what this
        // WebView decodes it to at the call's rate, the device's, 44.1 or 48
        // kHz, a few milliseconds past what desktop Chromium does: as 0.338 s
        // for Left and 0.295 for Joined.
        const lasts = await h.ev(`(async () => {
            const sounds = JSON.parse(document.getElementById('app').dataset.sounds);
            const out = { left: [], joined: [] };
            for (const name of Object.keys(out)) {
                const data = await (await fetch(sounds[name])).arrayBuffer();
                for (const rate of [44100, 48000]) {
                    out[name].push(Math.round((await new OfflineAudioContext(1, 1, rate).decodeAudioData(data.slice(0))).duration * 1000));
                }
            }
            return out;
        })()`);
        await h.ev(`(() => {
            if (window.__played) return true;
            window.__played = { context: [], element: [] };
            const start = AudioBufferSourceNode.prototype.start;
            AudioBufferSourceNode.prototype.start = function (...a) {
                window.__played.context.push(Math.round((this.buffer?.duration || 0) * 1000));
                return start.apply(this, a);
            };
            const play = HTMLMediaElement.prototype.play;
            HTMLMediaElement.prototype.play = function () {
                if (this.src.includes('/sounds/')) window.__played.element.push(new URL(this.src).pathname);
                return play.call(this);
            };
            return true;
        })()`);
        const before = await h.ev('window.__played.context.length');
        const rejoined = (await desk('/rejoin', 'POST')).rejoined;
        const near = (ms, want) => want.some((w) => Math.abs(ms - w) <= 1);
        const played = await waitFor(async () => {
            const p = await h.ev('window.__played');
            return p.context.length >= before + 2 && p;
        }, "desk's sounds", 15000).catch(() => h.ev('window.__played'));
        const [left, joined] = played.context.slice(before);
        report(rejoined && near(left, lasts.left) && near(joined, lasts.joined) && played.element.length === 0,
            `desk leaving and joining again play Left and Joined through the call's context, and no element plays them: ${JSON.stringify({ played, lasts })}`);
    });
    await step('call-soundboard', async () => {
        report((await desk('/mute', 'POST')).muted, 'desk mutes, so its ring lights for its sound alone');
        const deskRings = `[...document.querySelectorAll('ul[aria-label="In the call"] li')].some((li) => li.textContent.includes('Desk') && li.textContent.includes('speaking'))`;
        await waitFor(async () => !(await h.ev(deskRings)), "desk's ring out", 10000);
        let before = await board(h.b);
        report((await desk('/sound?name=Ping', 'POST')).played === 'Ping', "desk plays Ping from its soundboard");
        const lit = await waitFor(() => h.ev(deskRings), "desk's ring for its sound", 8000).catch(() => false);
        const got = await waitFor(async () => {
            const now = await board(h.b);
            return now.packets >= before.packets + 25 && now;
        }, 'the soundboard on the phone', 10000).catch(() => board(h.b));
        report(lit && got.packets >= before.packets + 25 && got.context, `the phone's page plays desk's sound from the call's track, through the call's context, and lights desk's ring: ${JSON.stringify({ before, got, lit })}`);
        await waitFor(async () => !(await h.ev(deskRings)), "desk's ring out after its sound", 10000);
        await d.tap(`document.querySelector('[data-call-bar] [data-soundboard-button=bar]')`);
        const tile = `[...document.querySelectorAll('[data-sheet] [data-sound-tile]')].find((t) => t.querySelector('span').textContent === 'Ping')`;
        await h.wait(tile, "the bar's soundboard sheet");
        await h.snap('call-soundboard');
        before = await desk('/board');
        await d.tap(tile);
        const heard = await waitFor(async () => {
            const now = await desk('/board');
            return now.packets >= before.packets + 25 && now;
        }, 'desk receiving the phone\'s sound', 10000).catch(() => desk('/board'));
        report(heard.packets >= before.packets + 25, `the phone plays Ping from the bar's soundboard, and desk receives it: ${JSON.stringify({ before, heard })}`);
        if (await h.has(`document.querySelector('[data-sheet]')`)) await d.back();
    });
    await step('call-leave', async () => {
        await d.tap(`document.querySelector('[data-call-bar] button[aria-label="Leave the call"]')`);
        const ended = await waitFor(async () => !(await h.has(`document.querySelector('[data-call-bar]')`)) && !(await h.has(BUTTON)), 'the call to end', 10000)
            .catch(() => false);
        const gone = await waitFor(async () => !(await onDesk()), "desk to see the member go", 10000).catch(() => false);
        await h.snap('call-left');
        report(ended && gone, 'the bar\'s leave ends the call, its bar and button go, and desk sees the member leave');
    });
}

// board is what the page's call receives on the soundboard, found
// in its heap, as call.mjs finds its peer: the packets, and whether the
// call's context plays it, its element muted and playing.
async function board(b) {
    const group = 'board';
    const over = async (proto, fn) => {
        const { result } = await b.cdp('Runtime.evaluate', { expression: `${proto}.prototype`, objectGroup: group });
        const { objects } = await b.cdp('Runtime.queryObjects', { prototypeObjectId: result.objectId, objectGroup: group });
        const r = await b.cdp('Runtime.callFunctionOn', { objectId: objects.objectId, functionDeclaration: fn, awaitPromise: true, returnByValue: true });
        if (r.exceptionDetails) throw new Error(`${proto}: ${r.exceptionDetails.exception?.description || r.exceptionDetails.text}`);
        return r.result.value;
    };
    try {
        const packets = await over('RTCPeerConnection', `async function () {
            const pc = this.find((p) => p.connectionState !== 'closed' && p.remoteDescription);
            if (!pc) return 0;
            const mid = pc.remoteDescription.sdp.split('\\r\\nm=').slice(1).map((s) => [/a=mid:(\\S+)/.exec(s)?.[1], s.includes('a=msid:soundboard ')]).find(([, on]) => on)?.[0];
            const t = pc.getTransceivers().find((x) => x.mid === mid);
            if (!t) return 0;
            return [...(await pc.getStats(t.receiver.track)).values()].find((x) => x.type === 'inbound-rtp')?.packetsReceived || 0;
        }`);
        const context = await over('HTMLMediaElement', `function () {
            return this.filter((e) => { try { return e.srcObject?.id === 'soundboard'; } catch { return false; } }).some((e) => e.muted && !e.paused);
        }`);
        return { packets, context };
    } finally {
        await b.cdp('Runtime.releaseObjectGroup', { objectGroup: group }).catch(() => {});
    }
}

const b = await webview(serial);
// reactionsWalk checks desk's reaction on the member's message shows on the
// phone's page as a chip, not the member's, and has the member react to
// desk's from the long press's quick row, by Android's own touch, leaving
// it for desk's page.
async function reactionsWalk(h, d, c) {
    await h.go(`/den/${c.den}/${c.general}`);
    const chip = `document.querySelector('[data-scroller] [data-id="${c.phone_msg}"] [data-reaction="u:🎉"]')`;
    const shown = await waitFor(() => h.ev(`(() => { const ch = ${chip}; return ch ? { count: Number(ch.dataset.count), mine: ch.getAttribute('aria-pressed') === 'true' } : null; })()`),
        "desk's 🎉 on the member's message", 15000).catch(() => null);
    report(shown?.count === 1 && !shown.mine, `the WebView, by Android's input: desk's 🎉 shows on the member's message, not marked theirs: ${JSON.stringify(shown)}`);
    await h.snap('reactions-desk');
    const made = await quickReacting(h, c, d, report, { at: c.desk_msg, keep: true });
    if (made) fs.writeFileSync(`${out}/reacted.json`, JSON.stringify(made));
}

// pollsWalk has the member vote on desk's poll by Android's own touch: a
// tap on a choice's row and one on Vote, after which the totals show, with
// their vote marked and desk's beside it, and a tap on its count says who.
async function pollsWalk(h, d, c) {
    await h.go(`/den/${c.den}/${c.general}`);
    const poll = `document.querySelector('[data-scroller] [data-poll="${c.desk_poll}"]')`;
    const shown = await waitFor(() => h.has(`${poll}?.querySelector('[data-choice="1"] label')`), "desk's poll", 15000).then(() => true, () => false);
    report(shown, "the WebView, by Android's input: desk's poll shows, open to the member's vote");
    await h.snap('poll-desk');
    if (!shown) return;
    await d.tap(`${poll}.querySelector('[data-choice="1"] label')`);
    await d.tap(`[...${poll}.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Vote')`);
    const voted = await waitFor(() => h.ev(`(() => { const p = ${poll}; const c = p.querySelector('[data-choice="1"]');
        return c.hasAttribute('data-mine') && c.dataset.count === '1' && p.querySelector('[data-choice="0"]').dataset.count === '1'; })()`),
    'the vote', 15000).then(() => true, () => false);
    report(voted, "the WebView, by Android's input: a tap on a choice and one on Vote vote, and the totals show, the member's marked, desk's beside it");
    await h.snap('poll-voted');
    const count = `${poll}.querySelector('[data-choice="1"] [data-voters]')`;
    if (voted) {
        await d.tap(count);
        const tip = await waitFor(() => h.ev(`(() => { const t = ${count}?.parentElement.querySelector('[role=tooltip]'); return t && !t.hidden ? t.textContent : ''; })()`),
            "the count's tip", 5000).catch(() => '');
        report(tip === 'You', `the WebView, by Android's input: a tap on the count says who voted for it: ${JSON.stringify(tip)}`);
        await h.snap('poll-tip');
    }
}

// roomWalk walks the call's room, which plays YouTube's videos, on the
// internet: the member joins Lounge alone and opens the room from its
// tile, saying yes to YouTube's players where it asks; queues two videos
// by their links, the first playing; has the player go full screen by the
// page's own request, as the room's key does on a desktop, which the shell
// shows; and skips to the next, which plays in the frame the room has,
// still full screen, a mark left in the frame's document kept: a frame
// made again, or loaded again, would have left full screen and lost it.
// Back leaves full screen, the queue is cleared for the next run, since
// the den keeps it, and the call is left.
async function roomWalk(h, d, c) {
    const RICK = 'dQw4w9WgXcQ';
    const ZOO = 'jNQXAC9IVRw';
    const FRAME = `document.querySelector('[data-room-frame]')`;
    const inList = (name) => `[...document.querySelectorAll('nav[aria-label=Channels] button')].find((b) => b.textContent.trim() === ${JSON.stringify(name)})`;
    const said = (line) => d.shellLog().split('\n').filter((l) => l.includes(line)).length;
    const step = async (name, fn) => {
        try {
            await fn();
        } catch (e) {
            report(false, `${name}: ${e.message}`);
            await h.snap(`${name}-failed`).catch(() => {});
        }
    };
    const press = (sel) => h.ev(`(() => { const b = document.querySelector(${JSON.stringify(sel)}); if (!b) return 'missing'; if (b.disabled) return 'disabled'; b.click(); return 'clicked'; })()`);
    // The room's first video, as the page has it, and the videos up next.
    const queue = () => h.ev(`[document.querySelector('[data-room-stage]')?.getAttribute('data-room-stage'),
        ...[...document.querySelectorAll('[data-room-entry]')].map((e) => e.getAttribute('data-room-video'))].filter(Boolean)`);
    const panel = async () => {
        if (!(await h.has(`document.querySelector('[data-room-panel]')`))) await press('[data-room-queue]');
        await h.wait(`document.querySelector('[data-room-panel]')`, "the queue's panel", 5000);
    };
    const add = async (id) => {
        await panel();
        await h.ev(`(() => { const e = document.querySelector('[data-room-link]');
            Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(e, ${JSON.stringify(`https://youtu.be/${id}`)});
            e.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
        await press('[data-room-add]');
        await waitFor(async () => (await queue()).includes(id), `${id} in the queue`, 10000);
    };
    // inFrame reads the player's document, in a world of the walk's own
    // there: the WebView keeps the frame in the page's process. A document
    // loaded again has lost the world, and what was left in it.
    let world = null;
    const inFrame = async (expression) => {
        const { frameTree } = await h.b.cdp('Page.getFrameTree');
        const found = [];
        const each = (t) => {
            if (t.frame.parentId && t.frame.url.includes('youtube-nocookie.com/embed/')) found.push(t.frame.id);
            (t.childFrames || []).forEach(each);
        };
        each(frameTree);
        const frame = found.at(-1);
        if (!frame) return null;
        const run = async () => {
            if (world?.frame !== frame) world = { frame, context: (await h.b.cdp('Page.createIsolatedWorld', { frameId: frame, worldName: 'walk' })).executionContextId };
            const r = await h.b.cdp('Runtime.evaluate', { expression, contextId: world.context, returnByValue: true });
            if (r.exceptionDetails) throw new Error(r.exceptionDetails.text);
            return r.result.value;
        };
        return run().catch(() => {
            world = null;
            return run().catch(() => null);
        });
    };
    const VIDEO = `(() => { const v = document.querySelector('video');
        return v ? { time: Math.round(v.currentTime * 10) / 10, length: Math.round(v.duration || 0), paused: v.paused, muted: v.muted } : null; })()`;
    // plays waits for the room's player to play id, by the stage's word
    // for the room's first video and the length of the video in the frame.
    const plays = (id, length, what) => waitFor(async () => {
        const first = (await queue())[0];
        const v = await inFrame(VIDEO);
        return first === id && v && v.length === length && v.time > 1 && v.paused === false ? v : false;
    }, what, 45000).catch(async () => ({ timeout: true, first: (await queue())[0], video: await inFrame(VIDEO) }));
    const key = () => h.ev(`${FRAME}?.getAttribute('data-room-frame') ?? null`);
    const full = () => h.ev(`!!document.fullscreenElement && document.fullscreenElement === ${FRAME}`);

    await step('room-open', async () => {
        await h.go('/');
        await h.wait(RAIL, 'the rail');
        await openDen(h.b, c.den, (x) => d.tap(x));
        await h.wait(inList('Lounge'), "the den's list");
        await d.tap(inList('Lounge'));
        await h.wait(`[...document.querySelectorAll('[role=status]')].some((e) => e.textContent.includes('Connected'))`, 'the call', 30000);
        await h.wait(`document.querySelector('[data-call-pane] [data-room-tile]')`, "the room's tile in the call's pane", 15000);
        await d.tap(`document.querySelector('[data-room-tile]')`);
        if (await waitFor(() => h.has(`document.querySelector('[data-room-players-on]')`), 'the ask', 3000).catch(() => false)) await d.tap(`document.querySelector('[data-room-players-on]')`);
        const open = await waitFor(() => h.has(`document.querySelector('[data-room-cell]')`), 'the room open', 10000).catch(() => false);
        report(open, "the room opens from its tile in the call's pane");
        // A queue the den kept from another run.
        if ((await queue()).length) {
            await panel();
            if (!(await h.has(`document.querySelector('[data-room-clear]')`))) await press('[data-room-more]');
            await press('[data-room-clear]');
            await waitFor(async () => (await queue()).length === 0, 'the queue cleared', 10000);
        }
    });
    await step('room-queue', async () => {
        await add(RICK);
        await add(ZOO);
        const queued = await queue();
        if (await h.has(`document.querySelector('[data-room-sheet]')`)) await d.back();
        await waitFor(async () => !(await h.has(`document.querySelector('[data-room-sheet]')`)), "the queue's sheet closed", 5000).catch(() => {});
        const playing = await plays(RICK, 213, 'the first video playing');
        await h.snap('room-playing');
        report(JSON.stringify(queued) === JSON.stringify([RICK, ZOO]) && playing.paused === false,
            `two videos queued by their links, ${JSON.stringify(queued)}, and the first plays in the WebView: ${JSON.stringify(playing)}`);
    });
    await step('room-turn', async () => {
        const [shown, hidden] = [said('page: full screen'), said('page: out of full screen')];
        const asked = await h.ev(`${FRAME}.requestFullscreen().then(() => true, (e) => e.message)`);
        const entered = await waitFor(async () => (await full()) && said('page: full screen') > shown, 'full screen through the shell', 8000).catch(() => false);
        const before = await key();
        await inFrame('(window.__kept = 1, true)');
        await sleep(1500);
        await h.snap('room-full');
        report(asked === true && entered, `the room's player goes full screen through the shell, in frame ${before}: ${JSON.stringify({ asked, entered })}`);
        report(await press('[data-room-next]') === 'clicked', 'the member skips to the next video');
        const playing = await plays(ZOO, 19, 'the next video playing');
        const after = { key: await key(), mark: await inFrame('window.__kept === 1'), full: await full(), left: said('page: out of full screen') - hidden };
        await h.snap('room-turned');
        report(playing.paused === false && after.key === before && after.mark === true && after.full === true && after.left === 0,
            `the next video plays in the frame the room had, still full screen: ${JSON.stringify({ playing, after })}`);
        await d.back();
        const out = await waitFor(async () => !(await h.ev('!!document.fullscreenElement')) && said('page: out of full screen') > hidden, 'out of full screen', 8000).catch(() => false);
        report(out && (await key()) === before, 'Back leaves full screen, the frame as it was');
    });
    await step('room-leave', async () => {
        await panel();
        if (!(await h.has(`document.querySelector('[data-room-clear]')`))) await press('[data-room-more]');
        const pressed = await press('[data-room-clear]');
        const cleared = await waitFor(async () => (await queue()).length === 0, 'the queue cleared', 10000).catch(() => false);
        if (await h.has(`document.querySelector('[data-room-sheet]')`)) await d.back();
        await waitFor(async () => !(await h.has(`document.querySelector('[data-room-sheet]')`)), "the queue's sheet closed", 5000).catch(() => {});
        report(cleared, `the queue cleared (${pressed}), for the next run: ${JSON.stringify(await queue())}`);
        await d.tap(`document.querySelector('[data-call-pane] button[aria-label="Leave the call"]')`);
        const ended = await waitFor(async () => !(await h.has(FRAME)) && !(await h.has(`document.querySelector('[data-call-pane]')`)), 'the call to end', 10000).catch(() => false);
        await h.snap('room-left');
        report(ended, `the call is left from its pane's foot, and the room's player goes with it: ${JSON.stringify(await h.ev(`({ frame: !!${FRAME}, pane: !!document.querySelector('[data-call-pane]'), path: location.pathname })`))}`);
    });
}

// relayWalk is Relay on the phone, from the DMs list by Android's own
// taps, and the call it joins from the den's list.
async function relayWalk(h, d, c) {
    const SECTION = `[...document.querySelectorAll('[role=dialog][aria-label="Settings"] [data-section]')].find((b) => b.textContent.trim() === 'Relay')`;
    const KEYS = `document.getElementById('relay-keys')`;
    // The member's one other device, the install beside desk's.
    const ROW = `document.querySelector('[data-device]')`;
    const LISTEN = `document.querySelector('[data-device] [data-listen]')`;
    const lines = (line) => d.shellLog().split('\n').filter((l) => l.includes(line)).length;
    const said = (line) => lines(line) > 0;
    const uid = adb('shell', 'pm', 'list', 'packages', '-U', APP).match(/uid:(\d+)/)?.[1];
    const types = () => adb('shell', 'dumpsys', 'activity', 'services', APP).match(/types=(0x[0-9a-f]+)/)?.[1];
    // The app's players as Android has them: their use and state.
    const players = () => adb('shell', 'dumpsys', 'audio').split('\n').filter((l) => l.includes(`u/pid:${uid}/`) && l.includes('usage='))
        .map((l) => `${l.match(/usage=(\w+)/)?.[1]} ${l.match(/state:(\w+)/)?.[1]}`);
    // Wi-Fi's locks held now, which its dump lists apart from its log.
    const wifiLock = () => {
        const dump = adb('shell', 'dumpsys', 'wifi');
        const from = dump.indexOf('Locks held:', dump.indexOf('Dump of WifiLockManager'));
        return from >= 0 && dump.slice(from).split(/\r?\n\s*\r?\n/)[0].includes('dens:relay');
    };
    await h.go('/');
    await h.wait(RAIL, 'the rail');
    await openDMs(h.b, c.den, (x) => d.tap(x));
    await h.wait(DMS_COG, "the DMs list's cog");
    await d.tap(DMS_COG);
    await h.wait(SECTION, "the settings' Relay");
    await d.tap(SECTION);
    await h.wait(KEYS, 'Keybind relay');
    report(!(await h.ev(`${KEYS}.checked`)) && (await h.ev(`[...document.querySelectorAll('[data-panel]')].some((p) => p.textContent.includes("Relay the call's button"))`)),
        "the WebView, by Android's input: the phone's Relay has Keybind relay off, the call's button its keys");
    await h.snap('relay');
    await d.tap(KEYS);
    // Android asks to let Dens reach the network, on a dialog of its own.
    const allow = await waitFor(() => adb('exec-out', 'uiautomator', 'dump', '/dev/tty')
        .match(/resource-id="com\.android\.permissioncontroller:id\/permission_allow_(?:foreground_only_)?button"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/),
    "Android's dialog", 15000).catch(() => null);
    if (allow) {
        const [x1, y1, x2, y2] = allow.slice(1).map(Number);
        adb('shell', 'input', 'tap', String((x1 + x2) >> 1), String((y1 + y2) >> 1));
    }
    const allowed = await waitFor(() => said('page: Android lets the app reach its network'), 'the shell allowed the network', 10000).catch(() => false);
    report(said('page: asking Android for ACCESS_LOCAL_NETWORK') && !!allow && allowed,
        `the WebView, by Android's input: Keybind relay on has Android ask to let Dens reach the network, which the member allows (${!!allow}, ${allowed})`);
    report(await h.ev(`${KEYS}.checked && !document.querySelector('[data-relay-refused]')`), 'Keybind relay stays on, with nothing refused');

    const row = await waitFor(async () => {
        const t = await h.ev(`${ROW}?.textContent || ''`);
        return t.includes('Sharing its sound') && t;
    }, "the member's install beside desk's", 30000).catch(() => '');
    report(!!row && (await h.has(LISTEN)), `the member's install beside desk's shows among their devices, sharing its sound, with Listen: ${JSON.stringify(row)}`);
    // Each of the player's nodes, by its context: the latency it was opened
    // for, the call's context none of its own, and whether it's closed. The
    // page makes both from the globals, so they're counted from here on.
    await h.ev(`(() => {
        if (window.__relayContexts) return true;
        window.__relayContexts = [];
        const Context = window.AudioContext;
        window.AudioContext = class extends Context {
            constructor(o) {
                super(o);
                this.__hint = o?.latencyHint || 'none';
            }
        };
        const Node = window.AudioWorkletNode;
        window.AudioWorkletNode = class extends Node {
            constructor(ctx, name, o) {
                super(ctx, name, o);
                if (name === 'relay') window.__relayContexts.push(ctx);
            }
        };
        return true;
    })()`);
    const contexts = () => h.ev(`window.__relayContexts.map((c) => c.__hint + ' ' + c.state)`);
    await d.tap(LISTEN);
    const playing = await waitFor(() => h.ev(`!!document.querySelector('[data-relay-bar] [data-relay="playing"]')`), 'the sound playing', 45000).catch(() => false);
    // The list asks again every few seconds.
    const linked = await waitFor(async () => {
        const t = await h.ev(`${ROW}?.textContent || ''`);
        return t.includes('Linked') && t;
    }, 'the install linked', 10000).catch(() => h.ev(`${ROW}?.textContent || ''`));
    const held = said('page: held as shown, for the sound it plays');
    const asMedia = said("service: the page plays another device's sound, as media, Wi-Fi kept awake");
    const type = types();
    const media = await waitFor(() => players().some((p) => p === 'USAGE_MEDIA started'), 'the player as media', 10000).catch(() => false);
    const lock = wifiLock();
    await h.snap('relay-listening');
    report(playing === true && linked.includes('Linked'), `Listen plays its sound across the link from the emulator: ${JSON.stringify({ playing, row: linked })}`);
    report(asMedia && held && type === '0x40000002' && media === true && lock,
        `as media: the service takes media playback's type (${type}), Android plays the page's player as media (${players().join(', ')}), the page held as shown (${held}), Wi-Fi kept awake (${lock})`);

    // A call joined on the phone takes the player into the call's context,
    // which Android plays as a call's on a phone with an echo canceller, as
    // the emulator isn't; and its end gives it a context of its own again,
    // opened for playback, played as media.
    const inList = (name) => `[...document.querySelectorAll('nav[aria-label=Channels] button')].find((b) => b.textContent.trim() === ${JSON.stringify(name)})`;
    const PLAYING = `!!document.querySelector('[data-relay-bar] [data-relay="playing"]')`;
    const started = (use) => players().includes(`${use} started`);
    await d.back();
    await d.back();
    await h.wait(`!document.querySelector('[role=dialog][aria-label="Settings"]') && ${DMS_COG}`, 'the DMs list again');
    await openDen(h.b, c.den, (x) => d.tap(x));
    await h.wait(inList('Lounge'), "the den's list");
    await d.tap(inList('Lounge'));
    await h.wait(`[...document.querySelectorAll('[role=status]')].some((e) => e.textContent.includes('Connected'))`, 'the call', 30000);
    const moved = (x) => x.join() === 'playback closed,none running';
    const inCall = await waitFor(async () => moved(await contexts()) && (await h.ev(PLAYING)), "the player in the call's context", 20000).catch(() => false);
    report(inCall === true, `in a call on the phone, the player plays in the call's context, its own closed: ${JSON.stringify(await contexts())}; Android has ${players().join(', ')}`);
    await h.snap('relay-call');
    // The join opened the call's pane; Back returns to the list, whose
    // block leaves and whose bar stops the sound.
    await d.back();
    await waitFor(async () => !(await h.has(`document.querySelector('[data-call-pane]')`)) && (await h.has(inList('Lounge'))), 'the list again', 8000);
    await d.tap(`document.querySelector('button[aria-label="Leave the call"]')`);
    const backed = (x) => x.join() === 'playback closed,none closed,playback running';
    const back = await waitFor(async () => backed(await contexts()) && (await h.ev(PLAYING)) && started('USAGE_MEDIA'), 'the player back in its own', 20000)
        .catch(() => false);
    report(back === true, `the call over, it plays in a context of its own again, as media: ${JSON.stringify(await contexts())}; Android has ${players().join(', ')}`);

    const unheld = lines('page: no longer held');
    await d.tap(`document.querySelector('[data-relay-bar] [data-relay="playing"] button')`);
    const stopped = await waitFor(async () => !(await h.has(`document.querySelector('[data-relay-bar] [data-relay="playing"]')`))
        && said("service: the page stopped playing another device's sound"), 'the sound stopped', 15000).catch(() => false);
    // The microphone's type, and the hold, outlast the call by ten seconds.
    const free = await waitFor(() => (parseInt(types(), 16) & 0x2) === 0 && !wifiLock() && lines('page: no longer held') > unheld, 'all of it let go', 15000)
        .catch(() => false);
    report(stopped === true && free === true, `the bar's Stop lets them go: the service's types ${types()}, without media playback's, Wi-Fi's lock ${wifiLock() ? 'held' : 'let go'}`);
}

// The page's own screenshots go through the DevTools protocol; Android's,
// of the whole screen, show what the member sees.
b.shot = async (file) => fs.writeFileSync(file, execFileSync(ADB, ['-s', serial, 'exec-out', 'screencap', '-p'], { maxBuffer: 64 << 20 }));
try {
    const origin = new URL(b.url).origin;
    const h = helpers(b, origin, out, PREFIX);
    const view = webViewBounds();
    const dpr = await b.eval('devicePixelRatio');
    const width = await b.eval('document.documentElement.clientWidth');
    report(width === 390, `the page is ${width} CSS pixels wide, at ${dpr} device pixels each`);
    const toScreen = (x, y) => [Math.round(view.left + x * dpr), Math.round(view.top + y * dpr)];
    // A swipe starts a little in from the screen's edges, which Android's
    // gesture navigation takes for Back, across the panes' headers.
    let finger = [0, 0];
    const d = {
        name: 'the WebView, by Android\'s input',
        fromHome: true,
        async swipe(dir) {
            const [x1, x2] = dir === 'right' ? [70, 330] : [330, 70];
            const [ax, ay] = toScreen(x1, 24);
            const [bx] = toScreen(x2, 24);
            adb('shell', 'input', 'swipe', String(ax), String(ay), String(bx), String(ay), '250');
            await sleep(900);
        },
        // A finger's swipe, let go in motion.
        lifts: true,
        // A drag past halfway to the next pane, the finger left down and
        // at rest, and its lift.
        async half(dir) {
            const [x1, x2] = dir === 'right' ? [70, 270] : [330, 130];
            const [ax, ay] = toScreen(x1, 24);
            const moves = [1, 2, 3, 4].map((i) => `input motionevent MOVE ${toScreen(x1 + ((x2 - x1) * i) / 4, 24)[0]} ${ay}`);
            adb('shell', `input motionevent DOWN ${ax} ${ay}; ${moves.join('; ')}`);
            finger = toScreen(x2, 24);
            await sleep(300);
        },
        async lift() {
            adb('shell', `input motionevent UP ${finger[0]} ${finger[1]}`);
            await sleep(900);
        },
        async tap(x) {
            // Only what's off screen scrolls into view: scrolling what's
            // shown can move the row of panes.
            const [tx, ty] = toScreen(...(await spot(x)));
            adb('shell', 'input', 'tap', String(tx), String(ty));
            await sleep(900);
        },
        async back() {
            adb('shell', 'input', 'keyevent', 'KEYCODE_BACK');
            await sleep(900);
        },
        // Back at the DMs list, the history's root, leaves the app.
        async out() {
            adb('shell', 'input', 'keyevent', 'KEYCODE_BACK');
            const gone = await waitFor(() => !front(), 'the app to leave', 5000).catch(() => false);
            report(gone, 'the WebView, by Android\'s input: Back at the DMs list leaves the app');
        },
        touch: true,
        // A long press is a swipe that stays where it starts.
        async press(x) {
            const [tx, ty] = toScreen(...(await spot(x)));
            adb('shell', 'input', 'swipe', String(tx), String(ty), String(tx), String(ty), '800');
            await sleep(900);
        },
        async drag(from, to) {
            const [ax, ay] = toScreen(...from);
            const [bx, by] = toScreen(...to);
            adb('shell', 'input', 'swipe', String(ax), String(ay), String(bx), String(by), '300');
            await sleep(900);
        },
        async type(text) {
            adb('shell', 'input', 'text', text.replaceAll(' ', '%s'));
            await sleep(300);
        },
        async enter() {
            adb('shell', 'input', 'keyevent', 'KEYCODE_ENTER');
            await sleep(300);
        },
        // A double tap is two taps from one of adb's shells, some 30 ms
        // apart, where two shells' round trips could leave more between
        // them than a double tap allows.
        async double(x) {
            const [tx, ty] = toScreen(...(await spot(x)));
            adb('shell', `cmd input tap ${tx} ${ty}; cmd input tap ${tx} ${ty}`);
            await sleep(900);
        },
        // A finger put down and held through Android's own touch, at the
        // middle of what x names, then lifted where it went down.
        async down(x) {
            finger = toScreen(...(await spot(x)));
            adb('shell', 'input', 'motionevent', 'DOWN', String(finger[0]), String(finger[1]));
            await sleep(300);
        },
        async up() {
            adb('shell', 'input', 'motionevent', 'UP', String(finger[0]), String(finger[1]));
            await sleep(300);
        },
        // Android's notification shade, pulled down or put back.
        shade(on) {
            adb('shell', 'cmd', 'statusbar', on ? 'expand-notifications' : 'collapse');
        },
        // The shell's log, which says what the app's shell did.
        shellLog: () => adb('shell', 'run-as', APP, 'cat', 'files/shell/shell.log'),
        // buzzes counts the long presses Android has buzzed for the app, as
        // its vibrator's recent vibrations list them.
        buzzes: () => adb('shell', 'dumpsys', 'vibrator_manager').split('\n')
            .filter((l) => l.includes(APP) && l.includes('performHapticFeedback(constant=0)')).length,
        phone: true,
        // bars is the color Android draws the status bar and the navigation
        // bar in, a pixel of each from its own picture of the screen: the
        // status bar's middle, between the clock and the icons, and the
        // navigation bar's corner, beside the gesture handle.
        bars() {
            const raw = execFileSync(ADB, ['-s', serial, 'exec-out', 'screencap'], { maxBuffer: 64 << 20 });
            const w = raw.readUInt32LE(0);
            const ht = raw.readUInt32LE(4);
            const head = raw.length - w * ht * 4;
            const px = (x, y) => hex(raw.subarray(head + (y * w + x) * 4, head + (y * w + x) * 4 + 3));
            return { top: px(Math.round(w / 2), 4), bottom: px(4, ht - 4) };
        },
        // The keyboard is up once the shell has made the WebView shorter,
        // to the room the keyboard leaves; then the composer shows whole
        // above it, and the newest message, holding text if given, above
        // that.
        async keyboard(text) {
            const up = await waitFor(async () => (await b.eval('innerHeight')) < tall - 100, 'the keyboard', 10000).then(() => true, () => false);
            await sleep(800);
            const at = await b.eval(`(() => {
                const c = document.querySelector('textarea[placeholder^="Message "]').getBoundingClientRect();
                const list = document.querySelector('[data-scroller]').getBoundingClientRect();
                const row = [...document.querySelectorAll('[data-scroller] [data-id]')].at(-1);
                const m = row.getBoundingClientRect();
                return { height: innerHeight, composer: [Math.round(c.top), Math.round(c.bottom)], newest: [Math.round(m.top), Math.round(m.bottom)],
                    list: [Math.round(list.top), Math.round(list.bottom)], text: row.innerText };
            })()`);
            const sight = at.composer[0] >= 0 && at.composer[1] <= at.height && at.newest[1] <= at.list[1] + 1 && at.newest[1] > at.list[0];
            const holds = !text || at.text.includes(text);
            return { ok: up && sight && holds, said: `the page ${at.height} of ${tall} pixels tall, the composer at ${at.composer}, the newest message at ${at.newest} in the list at ${at.list}${text ? `, holding ${JSON.stringify(text)} (${holds})` : ''}` };
        },
    };
    // spot is where on the page the expression x names, at its middle, as
    // tap finds it.
    const spot = async (x) => {
        if (Array.isArray(x)) return x;
        const r = await h.ev(`(() => { const e = ${x}; if (!e) return null; let r = e.getBoundingClientRect();
            if (r.top < 0 || r.bottom > innerHeight) { e.scrollIntoView({ block: 'nearest', inline: 'nearest' }); r = e.getBoundingClientRect(); }
            return [r.left + r.width / 2, r.top + r.height / 2]; })()`);
        if (!r) throw new Error(`nothing there: ${x}`);
        return r;
    };
    const tall = await b.eval('innerHeight');
    if (want('around')) {
        await h.wait(RAIL, 'the rail');
        await gettingAround(h, ctx, d, report).catch((e) => report(false, e.message));
    }
    if (want('touch')) {
        await h.wait(RAIL, 'the rail');
        await touching(h, ctx, d, report).catch((e) => report(false, e.message));
    }
    if (want('first')) {
        await first(h, d, ctx);
    }
    if (want('lock')) {
        await lock(h, d, ctx);
    }
    if (want('pages')) {
        await pages(h, ctx, d, report).catch((e) => report(false, e.message));
        await bars(h, d, ctx).catch((e) => report(false, e.message));
        await styledName(h, ctx).catch((e) => report(false, e.message));
    }
    if (want('reactions')) {
        await reactionsWalk(h, d, ctx).catch((e) => report(false, e.message));
    }
    if (want('polls')) {
        await pollsWalk(h, d, ctx).catch((e) => report(false, e.message));
    }
    if (want('relay')) {
        await relayWalk(h, d, ctx).catch((e) => report(false, e.message));
    }
    if (want('call')) {
        try {
            await callWalk(h, d, ctx);
        } finally {
            await fetch(`${ctx.desk}/quit`, { method: 'POST' }).catch(() => {});
        }
    }
    if (want('room')) {
        await roomWalk(h, d, ctx).catch((e) => report(false, e.message));
    }
    if (want('screens')) {
        // The member's own message, newest, whose menu holds everything.
        const sent = await b.api('POST', `/api/dens/${ctx.den}/channels/${ctx.general}/messages`,
            JSON.stringify({ nonce: Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString('base64url'), text: 'the walk was here', attachments: [] }));
        report(sent.status === 200, `the member says something to walk from: ${sent.status}`);
        h.prove = async (title, press) => {
            setPIN();
            try {
                await press();
                await sheet(title);
                enterPIN();
                await sheet(title, false);
            } finally {
                clearPIN();
            }
        };
        await memberScreens(h, ctx);
    }
    audits('the WebView', h.log, report, true);
    fs.writeFileSync(`${out}/audits-${parts.join('-') || 'around'}.json`, JSON.stringify(h.log, null, 1));
} finally {
    b.close();
}
process.exit(ok ? 0 : 1);

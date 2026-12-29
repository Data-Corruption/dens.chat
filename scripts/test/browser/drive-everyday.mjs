// The everyday check, in the browser named, on bob's page, who is a member
// of two dens: his tiles dragged into another order, which the service
// keeps, and put back from a tile's menu by the keyboard; the DMs place's
// foot, his profile in the den last shown and then in the den of the DM
// open, which a click edits there; in a call, the mute button's fill as he
// talks, in the block and at the pane's foot, none with Show my mic level
// off, and "You're muted" once he talks muted, inside the window, for a few
// seconds, and both again in the phone's bar at 390 pixels; the page's main
// screens at a portrait monitor's widths, 1080, 864 and 720 pixels,
// with nothing scrolling sideways; and the ways out from a tile's menu: a
// sign-out, and Leave den, which waits for its tick.
//
//   run.sh everyday chromium|firefox
import { setTimeout as sleep } from 'node:timers/promises';
import { BOB, HOME, MANAGE, SETTINGS, TILE, checks, closeSettings, dragOnto, launch, lib, manageFromName, menuRow, openDMs, openSettings, pair, waitFor } from './browsers.mjs';

const which = process.argv[2] || 'chromium';
const { DEN: den, SECOND_DEN: second, LOUNGE: lounge, GENERAL: general, DM: dm, SECOND_DM: secondDM } = process.env;
const c = checks();
const b = await launch(which, 9340, { media: which === 'firefox' ? 'pulse' : true });
const may = (p) => p.catch(() => null);
const read = async (x) => JSON.parse(await b.eval(`JSON.stringify(${x})`));
const shot = (name) => b.shot(`${HOME}/shot-everyday-${which}-${name}.png`).catch((e) => console.log('shot', e.message));
const press = async (x, what) => {
    await waitFor(() => b.eval(`!!${x}`), what);
    await b.eval(`${x}.click(), true`);
};
const middle = (x) => read(`(() => { const r = ${x}.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`);
const inDialog = (dialog, text) => `[...(${dialog}?.querySelectorAll('button') || [])].find((x) => x.textContent.trim() === ${JSON.stringify(text)})`;

const order = () => read(`[...document.querySelectorAll('[data-rail-den]')].map((t) => t.dataset.railDen)`);
const kept = () => JSON.parse(lib('api', 'bob', 'GET', '/api/dens')).dens.map((d) => d.den_id);
const ordered = (...want) => may(waitFor(async () => (await order()).join() === want.join() && kept().join() === want.join(), 'the order', 5000));
async function openTileMenu(id) {
    const [x, y] = await middle(TILE(id));
    await b.click(x, y, 'right');
    await waitFor(() => b.eval(`!!${menuRow('manage')}`), "the tile's menu", 5000);
}

// resize gives the page a window's width and height, or its own again.
async function resize(size) {
    if (which === 'chromium') {
        await b.cdp(size ? 'Emulation.setDeviceMetricsOverride' : 'Emulation.clearDeviceMetricsOverride', size ? { width: size[0], height: size[1], deviceScaleFactor: 1, mobile: false } : {});
    } else {
        await b.bidi('browsingContext.setViewport', { context: b.context, viewport: size ? { width: size[0], height: size[1] } : null });
    }
    await sleep(400);
}

try {
    await pair(b, BOB);
    await b.go(`http://localhost:${BOB.port}/den/${den}`);
    await waitFor(() => b.eval(`!!${TILE(second)} && !!document.querySelector('[data-channel-row="${general}"]')`), "bob's page");

    // The tiles.
    const joined = await order();
    await dragOnto(b, `${TILE(den)}.closest('li')`, `${TILE(second)}.closest('li')`, 'foot');
    const dragged = await ordered(second, den);
    c.report(joined.join() === `${den},${second}` && dragged, `a tile dragged under the other goes there, and the service keeps it (${dragged})`);
    if (which === 'firefox') {
        // Its drag under WebDriver starts and never ends, so the one above
        // was the page's own events: this one is the mouse's.
        await b.eval(`(window.__lifted = 0, document.addEventListener('dragstart', (e) => { if (e.target.closest?.('[data-rail]')) window.__lifted++; }, true), true)`);
        const [x, y] = await middle(TILE(den));
        await b.drag(x, y, x, y - 30);
        c.report(!!(await may(waitFor(() => b.eval('window.__lifted > 0'), 'a drag', 5000))), "firefox: a mouse dragging a tile starts its drag");
        await b.go(`http://localhost:${BOB.port}/den/${den}`);
        await waitFor(() => b.eval(`!!${TILE(second)}`), "bob's page");
    }
    await openTileMenu(den);
    const items = await read(`[...document.querySelectorAll('[data-menu-item]')].map((i) => i.textContent.trim() + (i.disabled ? ' (off)' : ''))`);
    await shot('tile-menu');
    for (let i = 0; i < 8 && (await b.eval('document.activeElement?.dataset.menuItem')) !== 'up'; i++) await b.key('ArrowDown');
    await b.key('Enter');
    const moved = await ordered(den, second);
    c.report(items.slice(-5).join('|') === 'Add a device|Move up|Move down (off)|Sign out|Leave den' && moved,
        `the tile's menu, ${items.join(', ')}, moves it back up by the keyboard (${moved})`);

    // The DMs place's foot.
    const FOOT = `document.querySelector('[data-pane-foot] [data-user-panel]')`;
    const panel = () => b.eval(`${FOOT}?.innerText.replace(/\\s+/g, ' ').trim() || ''`);
    await openDMs(b, den);
    const last = await may(waitFor(async () => /Voice Den$/.test(await panel()) && panel(), "the panel's den", 5000));
    await press(`document.querySelector('[data-dms-row="${second}:${secondDM}"] button, button[data-dms-row="${second}:${secondDM}"]')`, "carol's DM");
    const open = await may(waitFor(async () => /Second Den$/.test(await panel()) && panel(), "the DM's den", 5000));
    await shot('dms');
    await press(FOOT, 'the panel');
    const EDIT = `document.querySelector('[role=dialog][aria-label="Your profile in this den"]')`;
    const edits = await may(waitFor(() => b.eval(`!!${EDIT}`), 'Edit profile', 5000));
    await shot('edit-profile');
    await b.key('Escape');
    await waitFor(async () => !(await b.eval(`!!${EDIT}`)), 'Edit profile closed', 5000);
    c.report(last && open && edits, `the DMs place shows his profile in the den last shown (${last}), then in the DM's den (${open}), and a click edits it (${edits})`);

    // The microphone's level.
    await b.go(`http://localhost:${BOB.port}/den/${den}`);
    await press(`document.querySelector('[data-channel-row="${lounge}"] button')`, 'Lounge');
    await waitFor(() => b.eval(`!!document.querySelector('[data-call-foot] button[aria-label=Mute]') && !!document.querySelector('[data-call-state="connected"]')`), 'the call', 30000);
    // Each fill's state and its height as drawn, over a few seconds.
    const fills = async (ms) => JSON.parse(await b.eval(`(async () => {
        const out = {};
        const end = performance.now() + ${ms};
        while (performance.now() < end) {
            for (const [where, box] of [['block', '[data-pane-foot]'], ['pane', '[data-call-foot]']]) {
                const el = document.querySelector(box + ' [data-mic-level]');
                const seen = (out[where] ||= { none: 0, sent: 0, held: 0, tallest: 0, missing: 0 });
                if (!el) { seen.missing++; continue; }
                seen[el.dataset.micLevel]++;
                seen.tallest = Math.max(seen.tallest, Math.round(el.getBoundingClientRect().height));
            }
            await new Promise((r) => setTimeout(r, 50));
        }
        return JSON.stringify(out);
    })()`));
    await waitFor(() => b.eval(`document.querySelector('[data-pane-foot] [data-mic-level]')?.dataset.micLevel === 'sent'`), 'the first word sent', 30000);
    await shot('level');
    const talking = await fills(6000);
    c.report(['block', 'pane'].every((w) => talking[w].sent > 20 && talking[w].tallest >= 8 && !talking[w].missing), `the mute buttons fill as he talks: ${JSON.stringify(talking)}`);
    const say = (change) => b.eval(`(() => { const e = document.querySelector('[role=dialog][aria-label="Settings"] ${change}'); e.click(); return e.checked; })()`);
    await openSettings(b, 'Voice');
    const off = await say('#mic-level');
    await waitFor(async () => !(await b.eval(`!!document.querySelector('[data-mic-level]')`)), 'the fills gone', 5000);
    await say('#mic-level');
    await waitFor(() => b.eval(`document.querySelectorAll('[data-mic-level]').length >= 2`), 'the fills back', 5000);
    await shot('voice-settings');
    await closeSettings(b);
    c.report(off === false, 'Show my mic level turns the fill off, and on again');

    // Muted, and talking on.
    await press(`document.querySelector('[data-call-foot] button[aria-label=Mute]')`, 'Mute');
    const hint = await may(waitFor(() => b.eval(`(() => {
        const all = [...document.querySelectorAll('[data-muted-hint]')];
        if (all.length < 2) return '';
        return JSON.stringify(all.map((e) => { const r = e.getBoundingClientRect(); 
            return { text: e.textContent.trim(), in: r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight, box: [r.left, r.top, r.right, r.bottom].map(Math.round)}; }));
    })()`), "You're muted", 15000));
    const since = Date.now();
    await shot('muted-hint');
    const gone = await may(waitFor(async () => !(await b.eval(`!!document.querySelector('[data-muted-hint]')`)), 'the hint gone', 8000));
    const stood = Date.now() - since;
    const muted = await fills(1500);
    c.report(!!hint && JSON.parse(hint).every((h) => h.text === "You're muted" && h.in) && gone && stood < 5500 && muted.block.sent + muted.block.held === 0,
        `talking muted says so by each button, inside the window, for ${stood} ms, and no button fills: ${hint} ${JSON.stringify(muted)}`);
    await press(`document.querySelector('[data-call-foot] button[aria-label=Unmute]')`, 'Unmute');

    // A portrait monitor at 100%, 125% and 150%.
    const wide = () => read(`[...document.querySelectorAll('body *')].filter((e) => {
        const r = e.getBoundingClientRect(), s = getComputedStyle(e);
        return r.width > 0 && r.right > innerWidth + 1 && s.position !== 'fixed' && !e.closest('[data-pane], [inert], .sr-only') && s.visibility !== 'hidden';
    }).slice(0, 4).map((e) => e.localName + '.' + String(e.className).slice(0, 40)).concat(document.documentElement.scrollWidth > innerWidth ? ['the page scrolls'] : [])`);
    for (const size of [[1080, 1920], [864, 1536], [720, 1280]]) {
        await resize(size);
        const over = {};
        const look = async (name) => {
            await sleep(500);
            const w = await wide();
            if (w.length) over[name] = w;
            await shot(`portrait-${size[0]}-${name}`);
        };
        await look('call');
        await b.go(`http://localhost:${BOB.port}/den/${den}/${general}`);
        await waitFor(() => b.eval(`!!document.querySelector('[data-message-pane] textarea')`), 'general');
        await look('channel');
        await b.go(`http://localhost:${BOB.port}/den/${den}/${dm}`);
        await waitFor(() => b.eval(`!!document.querySelector('[data-message-pane] textarea')`), 'the DM');
        await look('dm');
        // The name is whole, whatever beside it gives way.
        const name = await read(`(() => { const e = document.querySelector('[data-pane=chan] header [data-name]'); return [e.scrollWidth, e.clientWidth]; })()`);
        if (name[0] > name[1]) over.name = name;
        await b.go(`http://localhost:${BOB.port}/`);
        await waitFor(() => b.eval(`!!document.querySelector('[data-rail]')`), 'the start');
        await openDMs(b, den);
        await look('dms');
        // On the phone layout a section opens over the list of them, with
        // nothing marked in it.
        await may(Promise.race([openSettings(b, 'Voice'), sleep(3000)]));
        await look('settings');
        await b.go(`http://localhost:${BOB.port}/den/${den}`);
        await waitFor(() => b.eval(`!!document.querySelector('[data-den-menu]')`), "the den's list");
        await may(Promise.race([openSettings(b, 'Appearance'), sleep(3000)]));
        await look('appearance');
        await b.go(`http://localhost:${BOB.port}/den/${den}`);
        await waitFor(() => b.eval(`!!document.querySelector('[data-den-menu]')`), "the den's list");
        await look('den');
        await manageFromName(b);
        await waitFor(() => b.eval(`!!${MANAGE}`), 'Manage');
        await look('manage');
        c.report(Object.keys(over).length === 0, `at ${size.join(' by ')} nothing runs past the window: ${JSON.stringify(over)}`);
        if (size[0] !== 720) {
            await b.go(`http://localhost:${BOB.port}/den/${den}`);
            await press(`document.querySelector('[data-channel-row="${lounge}"] button')`, 'Lounge');
            await waitFor(() => b.eval(`!!document.querySelector('[data-call-foot]')`), 'the call again', 30000);
        }
    }

    // The phone's bar holds the call over a channel, reached by its row,
    // since a page loaded afresh drops the call.
    await resize([390, 844]);
    await b.go(`http://localhost:${BOB.port}/den/${den}`);
    await press(`document.querySelector('[data-channel-row="${lounge}"] button')`, 'Lounge');
    await waitFor(() => b.eval(`!!document.querySelector('[data-call-foot]')`), "the phone's call", 30000);
    await press(`document.querySelector('[data-channel-row="${general}"] :is(a, button)')`, 'general');
    const BAR = `document.querySelector('[data-call-bar]')`;
    const filled = await may(waitFor(() => b.eval(`${BAR}?.querySelector('[data-mic-level]')?.dataset.micLevel === 'sent' && ${BAR}.querySelector('[data-mic-level]').getBoundingClientRect().height >= 8`), 'the bar fills', 30000));
    await sleep(500);
    await shot('phone-level');
    await press(`${BAR}.querySelector('button[aria-label=Mute]')`, "the bar's Mute");
    const tip = await may(waitFor(() => b.eval(`(() => {
        const e = ${BAR}?.querySelector('[data-muted-hint]');
        if (!e) return '';
        const r = e.getBoundingClientRect();
        // On top where it stands, no pane's edge or layer cutting it.
        const top = [[r.left + 3, r.top + r.height / 2], [r.right - 3, r.top + r.height / 2], [r.left + r.width / 2, r.bottom - 3]]
            .every(([x, y]) => { const at = (e.style.pointerEvents = 'auto', document.elementFromPoint(x, y)); return !!at && (e === at || e.contains(at)); });
        return JSON.stringify({ in: r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight, top, box: [r.left, r.top, r.right, r.bottom].map(Math.round) });
    })()`), 'the tip', 15000));
    await shot('phone-hint');
    const at = tip ? JSON.parse(tip) : {};
    c.report(!!filled && at.in && at.top, `the phone's bar fills as he talks (${filled}), and says he's muted inside the window: ${tip}`);
    await resize(null);

    // The ways out.
    await b.go(`http://localhost:${BOB.port}/den/${den}`);
    await waitFor(() => b.eval(`!!${TILE(second)}`), "bob's page");
    await openTileMenu(den);
    await b.eval(`${menuRow('signout')}.click(), true`);
    const EXIT = (way) => `document.querySelector('[data-exit=${way}]')`;
    await waitFor(() => b.eval(`/your only device here/.test(${EXIT('signout')}?.innerText || '')`), 'the warning');
    await shot('sign-out');
    await b.eval(`${inDialog(EXIT('signout'), 'Sign out')}.click(), true`);
    const out = await may(waitFor(() => b.eval(`${TILE(den)}?.dataset.state === 'revoked' && !${EXIT('signout')}`), 'signed out', 10000));
    c.report(out, "Sign out, from the tile's menu, warns that it's his only device, and signs it out");
    await openTileMenu(second);
    await b.eval(`${menuRow('leave')}.click(), true`);
    await waitFor(() => b.eval(`!!${EXIT('leave')}`), 'Leave den');
    const before = await b.eval(`${inDialog(EXIT('leave'), 'Leave den')}.disabled`);
    await b.eval(`${EXIT('leave')}.querySelector('[data-exit-sure]').click(), true`);
    await waitFor(() => b.eval(`!${inDialog(EXIT('leave'), 'Leave den')}.disabled`), 'the button', 3000);
    await shot('leave');
    await b.eval(`${inDialog(EXIT('leave'), 'Leave den')}.click(), true`);
    const left = await may(waitFor(() => b.eval(`!${TILE(second)} && !${EXIT('leave')}`), 'the den gone', 10000));
    c.report(before === true && left && kept().join() === den, 'Leave den waits for its tick, then takes the den off the rail');
} catch (e) {
    c.fail(e);
    await shot('failed');
} finally {
    await b.close();
    await sleep(200);
    c.finish();
}

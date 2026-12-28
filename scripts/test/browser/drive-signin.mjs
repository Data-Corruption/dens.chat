// The check of a sign-in on a new device, by each of its ways. First the
// older way: bob opens Add a device on his first device, at a phone's
// width, then Sign in another way, and his laptop reads its code, in Chromium by scanning it, its camera shown the picture of it on
// his first device's screen, and in Firefox, which has no camera, by
// typing what it shows; then his den password. The laptop says at once
// that it waits for his other device, whose request opens as a dialog in
// that code's place, naming the laptop by the name it was given. It's mine; his first device types the laptop's
// digits and approves; the laptop scans his first device's digits from
// their code, or types them; and once it connects, his first device's
// request closes by itself, and his Devices mark the laptop as new.
// Then his first device offers by itself to sign the laptop in to his
// other dens, naming it by its own label: Second Den, and apart, Third
// Den, offline there. A wrong local password is refused, and the right
// one starts it, the offer fitting the phone's width. The laptop's strip
// line opens what was brought: Second Den signed in, which its dens list
// then holds, connected with his DM recovery key; and Third Den left to
// sign in to, whose Sign in opens the sign-in filled in. His first device
// shows Second Den let in, Done closes the offer, and his Devices at
// Second Den list the laptop.
//
// Then by one code: from the settings' Add a device, a wrong password is
// refused and the right one shows a code, which his tablet scans, or types
// in Firefox. His first device names the tablet; Not me turns it away; the
// code, used, is refused after; and a new one, with Allow, signs the
// tablet in to Voice Den and, by itself, to Second Den, with his DM
// recovery key in both, both devices saying Third Den was left out and why.
//
//   run.sh signin chromium|firefox
import fs from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { BOB, HOME, addDen, addDevice, checks, launch, lib, oldWay, pair, picture, waitFor } from './browsers.mjs';
import { AUDIT } from './screens.mjs';

const [, , which] = process.argv;
const { DEN: den, DEN_URL: denURL, SECOND_DEN: secondDen, THIRD_DEN: thirdDen } = process.env;
const c = checks();
const report = c.report;
const step = (what) => console.error(`.. ${what}`);
const q = (s) => JSON.stringify(s);
const B = BOB;
const L = { name: 'laptop', instance: 'm2e', port: 18490 };
const T = { name: 'tablet', instance: 'm2f', port: 18491 };
const scans = which === 'chromium';
const CAMERA = `${HOME}/signin-camera.y4m`;
const DIALOG = `document.querySelector('[role=dialog]')`;
const APPROVAL = `document.querySelector('[role=dialog] [data-approval]')`;
const OFFER = `document.querySelector('[role=dialog][data-carry-offer]')`;
const button = (scope, text) => `[...${scope}.querySelectorAll('button')].find((x) => x.textContent.trim() === ${q(text)})`;
// setValue sets a field's value as typing would, for Preact to hear.
const setValue = (field, value) => `(() => { const el = ${field}; const set = Object.getOwnPropertyDescriptor(el.constructor.prototype, 'value').set;
    set.call(el, ${q(value)}); el.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`;
const field = (scope, label) => `[...${scope}.querySelectorAll('fieldset')].find((f) => f.querySelector('legend')?.textContent.includes(${q(label)}))?.querySelector('input')`;
const DIGITS = /^\d{4}( \d{4}){3}$/;

// feed shows the laptop's camera what bob's first device shows at
// selector: a screenshot of it, at its size on his screen, on a dim desk
// a little off the frame's middle, which Chromium plays as its camera
// from a file, frame after frame, as a phone held to a screen sees it.
async function feed(selector) {
    const box = await B.b.eval(`(() => { const r = document.querySelector(${q(selector)}).getBoundingClientRect();
        return [r.left, r.top, r.width, r.height].map((v) => Math.round(v * devicePixelRatio)); })()`);
    const shot = `${HOME}/shot-signin-camera.png`;
    await B.b.shot(shot);
    const pic = picture(shot);
    const W = 640;
    const H = 480;
    const y = Buffer.alloc(W * H, 70);
    // The code at twice its size on bob's screen, as a camera near it.
    const scale = Math.min(2, 400 / box[3]);
    const left = Math.round(W / 2 - (box[2] * scale) / 2 + 30);
    const top = Math.round(H / 2 - (box[3] * scale) / 2 - 10);
    for (let py = 0; py < Math.round(box[3] * scale); py++) {
        for (let px = 0; px < Math.round(box[2] * scale); px++) {
            const [r, g, b] = pic.at(Math.min(pic.w - 1, box[0] + Math.floor(px / scale)), Math.min(pic.h - 1, box[1] + Math.floor(py / scale)));
            const fy = top + py;
            const fx = left + px;
            if (fx >= 0 && fy >= 0 && fx < W && fy < H) y[fy * W + fx] = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
        }
    }
    const chroma = Buffer.alloc((W / 2) * (H / 2) * 2, 128);
    const frame = Buffer.concat([Buffer.from('FRAME\n'), y, chroma]);
    fs.writeFileSync(CAMERA, Buffer.concat([Buffer.from(`YUV4MPEG2 W${W} H${H} F10:1 Ip A1:1 C420jpeg\n`), frame, frame]));
}

try {
    // Chromium reads its camera's file as it starts, so it starts with
    // one: a gray frame, until bob shows a code.
    fs.writeFileSync(CAMERA, Buffer.concat([Buffer.from('YUV4MPEG2 W640 H480 F10:1 Ip A1:1 C420jpeg\nFRAME\n'), Buffer.alloc(640 * 480, 70), Buffer.alloc(640 * 240, 128)]));
    B.b = await launch(which, which === 'chromium' ? 9611 : 9612, { size: [390, 844] });
    // Both browsers keep their windows 500 pixels wide at least, so the
    // phone's width is the page's viewport.
    if (which === 'chromium') await B.b.cdp('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: false });
    else await B.b.bidi('browsingContext.setViewport', { context: B.b.context, viewport: { width: 390, height: 844 } });
    L.b = await launch(which, which === 'chromium' ? 9613 : 9614, { hover: true, camera: scans ? CAMERA : undefined });
    await pair(B.b, B);
    await pair(L.b, L);

    step('bob opens Add a device on his first device, then the other way');
    await B.b.go(`http://localhost:${B.port}/`);
    await addDevice(B.b, den);
    await oldWay(B.b);
    await waitFor(() => B.b.eval(`!!document.querySelector('[role=dialog] [data-qr] path')`), "the older way's code");
    const shown = await B.b.eval(`[document.querySelector('[data-code-url]').textContent, document.querySelector('[data-code-username]').textContent]`);
    report(shown[0] === denURL && shown[1] === 'bob', `it shows a code, with what it holds beside it: ${shown.join(' as ')}`);
    await B.b.shot(`${HOME}/shot-signin-add-device-${which}.png`);

    step(scans ? 'the laptop scans it' : 'the laptop, with no camera, types what it shows');
    if (scans) {
        await feed('[role=dialog] [data-qr]');
        await addDen(L.b, undefined, 'code');
        const read = await waitFor(() => L.b.eval(`!!${field(DIALOG, 'Den password')}`), 'the code read', 20000).catch(() => false);
        const form = read && await L.b.eval(`[${field(DIALOG, 'Username')}.value, document.querySelector('[data-den-address]')?.textContent]`);
        report(read && form[0] === 'bob' && form[1] === denURL, `the laptop's camera reads the code, which signs in at ${form?.[1]} as ${form?.[0]}`);
    } else {
        await addDen(L.b, undefined, 'address');
        await waitFor(() => L.b.eval(`!!${DIALOG}?.querySelector('[data-way=address] input')`), 'the dialog');
        await L.b.eval(setValue(`${DIALOG}.querySelector('[data-way=address] input')`, shown[0]));
        await L.b.eval(`${DIALOG}.querySelector('[data-way=address]').requestSubmit(), true`);
        await waitFor(() => L.b.eval(`!!${field(DIALOG, 'Den password')}`), 'the sign-in form');
        await L.b.eval(setValue(field(DIALOG, 'Username'), shown[1]));
    }
    report(await L.b.eval(`${DIALOG}.querySelector('h2').textContent.trim() === ${q(new URL(denURL).host)}`), "the sign-in titled with the den's host, its address under it");
    await L.b.shot(`${HOME}/shot-signin-form-${which}.png`);
    await L.b.eval(setValue(field(DIALOG, 'Den password'), 'bob password'));
    const asked = Date.now();
    await L.b.eval(`${DIALOG}.querySelector('form').requestSubmit(), true`);
    const waiting = await waitFor(() => L.b.eval(`${DIALOG}?.innerText.includes('Waiting for your other device') && !!${DIALOG}.querySelector('.loading-spinner')`),
        'the waiting step', 5000).catch(() => false);
    report(waiting, `the laptop reads that it waits for his other device, with a spinner, ${Date.now() - asked} ms after asking`);
    await L.b.shot(`${HOME}/shot-signin-waiting-${which}.png`);

    step("bob's first device: the request as a dialog in the code's place");
    const opened = await waitFor(() => B.b.eval(`!!${APPROVAL} && document.querySelectorAll('[role=dialog]').length === 1`), 'the request').catch(() => false);
    const sheet = opened && await B.b.eval(`(() => { const r = ${DIALOG}.getBoundingClientRect(); return Math.abs(r.bottom - innerHeight) < 2 && r.width === innerWidth; })()`);
    const dialogs = await B.b.eval(`[...document.querySelectorAll('[role=dialog]')].map((d) => d.getAttribute('aria-label')).join(', ') || 'none'`);
    report(opened && sheet, `the request opens as a sheet at the foot of the screen, the code closed: dialogs ${dialogs}`);
    if (!opened) {
        await B.b.shot(`${HOME}/shot-signin-request-${which}.png`);
        throw new Error(`no request to approve; the page reads: ${await B.b.eval(`document.body.innerText.slice(0, 300)`)}`);
    }
    report(await B.b.eval(`${APPROVAL}.innerText.includes('Voice Den') && !!${button(APPROVAL, "It's mine")} && !!${button(APPROVAL, 'Refuse')}`),
        "it names the den, with It's mine and Refuse");
    const asking = await B.b.eval(`${APPROVAL}.querySelector('[data-request-label]')?.textContent || ''`);
    report(/^Bob's laptop \(.+\)$/.test(asking), `it names the laptop by the name it was given on itself: ${asking}`);
    await B.b.shot(`${HOME}/shot-signin-request-${which}.png`);

    step('each shows digits');
    await B.b.eval(`${button(APPROVAL, "It's mine")}.click(), true`);
    const theirs = await waitFor(() => L.b.eval(`${DIALOG}?.querySelector('[data-signin-steps] .font-mono')?.textContent || ''`), "the laptop's digits");
    const mine = await waitFor(() => B.b.eval(`${APPROVAL}?.querySelector('[data-digits-shown] .font-mono')?.textContent || ''`), "the first device's digits");
    report(DIGITS.test(theirs) && DIGITS.test(mine) && theirs !== mine, `each device shows digits of its own: ${theirs} and ${mine}`);
    const coded = await waitFor(() => B.b.eval(`!!${APPROVAL}?.querySelector('[data-digits-shown] [data-qr] path')`), "the digits' code").catch(() => false);
    report(coded, "bob's first device shows its digits under their code");
    report(await L.b.eval(`!!${button(DIALOG, 'Scan its code')}`) === scans, scans ? 'the laptop offers to scan them' : 'the laptop offers no scan');
    await B.b.shot(`${HOME}/shot-signin-digits-${which}.png`);

    step("bob approves with the laptop's digits");
    await B.b.eval(setValue(field(APPROVAL, 'Then type the digits the new device shows'), theirs));
    await B.b.eval(`${button(APPROVAL, 'Approve')}.click(), true`);
    const approved = await waitFor(() => B.b.eval(`${APPROVAL}?.innerText.includes('Approved.') && !!${APPROVAL}.querySelector('[data-qr] path')`), 'approved').catch(() => false);
    report(approved, 'his first device says Approved, its digits and their code still shown for the laptop');

    step(scans ? "the laptop scans his first device's digits" : 'the laptop types them');
    if (scans) {
        await feed('[role=dialog] [data-digits-shown] [data-qr]');
        await L.b.eval(`${button(DIALOG, 'Scan its code')}.click(), true`);
    } else {
        await L.b.eval(setValue(field(DIALOG, 'digits your other device shows'), mine));
        await L.b.eval(`${button(DIALOG, 'Check')}.click(), true`);
    }
    const done = await waitFor(() => L.b.eval(`${DIALOG}?.innerText.includes("You're signed in")`), 'signed in', 20000).catch(() => false);
    report(done && await L.b.eval(`${DIALOG}.querySelector('h2').textContent.trim() === 'Voice Den'`), "the laptop is signed in, its DMs readable there, under the den's name");
    await L.b.shot(`${HOME}/shot-signin-done-${which}.png`);

    step("bob's first device's request closes as the laptop connects, and the offer opens by itself");
    const closed = await waitFor(() => B.b.eval(`!${APPROVAL}`), 'the request closed', 10000).catch(() => false);
    report(closed, 'the request closes by itself');
    const offered = await waitFor(() => B.b.eval(`!!${OFFER}`), 'the offer').catch(() => false);
    report(offered, 'the offer to sign the laptop in to his other dens opens by itself');
    if (!offered) throw new Error(`no offer; the page reads: ${await B.b.eval(`document.body.innerText.slice(0, 300)`)}`);

    step('the offer names the laptop, and lists the dens it signs in to and, apart, the one it can\'t');
    const offer = JSON.parse(await B.b.eval(`JSON.stringify({
        label: ${OFFER}.querySelector('[data-carry-label]')?.textContent.trim(),
        lists: [...${OFFER}.querySelectorAll('ul')].map((u) => ({ heading: u.previousElementSibling?.textContent.trim(),
            dens: [...u.querySelectorAll('[data-carry-den]')].map((r) => ({ den: r.dataset.carryDen, bring: r.dataset.carryBring,
                name: r.querySelector('[data-den-name]')?.textContent, host: r.querySelector('[data-den-host]')?.textContent,
                note: r.querySelector('[data-den-note]')?.textContent || '' })) })),
        start: ${OFFER}.querySelector('[data-carry-start]')?.textContent.trim(), decline: !!${OFFER}.querySelector('[data-carry-decline]') })`));
    report(offer.label === asking, `it names the laptop by the label the laptop gave itself: ${offer.label}`);
    const signsIn = offer.lists.find((l) => l.heading === 'Signs in to')?.dens || [];
    const cant = offer.lists.find((l) => l.heading === "Can't sign in to")?.dens || [];
    report(signsIn.length === 1 && signsIn[0].den === secondDen && signsIn[0].bring === 'true' && signsIn[0].name === 'Second Den' && signsIn[0].host === '127.0.0.1:18488' && !signsIn[0].note,
        `it signs in to Second Den, named over its host: ${JSON.stringify(signsIn)}`);
    report(cant.length === 1 && cant[0].den === thirdDen && cant[0].bring === 'false' && cant[0].name === 'Third Den' && cant[0].note === 'Offline',
        `apart, it can't sign in to Third Den, Offline: ${JSON.stringify(cant)}`);
    report(!offer.lists.some((l) => l.dens.some((d) => d.den === den)) && offer.start === 'Sign it in' && offer.decline,
        `Voice Den, where the laptop is signed in, isn't listed, and it has ${offer.start} and Decline`);
    const fits = await B.b.eval(AUDIT);
    report(!fits.sideways && !fits.over.length, `at ${fits.vw} pixels wide nothing of it runs past the right edge${fits.over.length ? `: ${fits.over.join('; ')}` : ''}`);
    await B.b.shot(`${HOME}/shot-signin-offer-${which}.png`);

    step('a wrong local password, then the right one');
    await B.b.eval(setValue(`${OFFER}.querySelector('[data-carry-password]')`, 'not the local password'));
    await B.b.eval(`${OFFER}.querySelector('[data-carry-start]').click(), true`);
    const refused = await waitFor(() => B.b.eval(`/wrong password/i.test(${OFFER}?.innerText || '') && !${OFFER}.querySelector('[data-carry-started]')`), 'the refusal', 10000).catch(() => false);
    const still = JSON.parse(lib('api', 'bob', 'GET', '/api/dens')).carries?.find((x) => x.den_id === den);
    report(refused && still?.state === 'offer' && (await B.b.eval(`!!${OFFER}.querySelector('[data-carry-password]') && !!${OFFER}.querySelector('[data-carry-start]')`)),
        `a wrong one says so, and the offer stays, unstarted: ${still?.state}`);
    await B.b.eval(setValue(`${OFFER}.querySelector('[data-carry-password]')`, 'local password'));
    await B.b.eval(`${OFFER}.querySelector('[data-carry-start]').click(), true`);
    const started = await waitFor(() => B.b.eval(`${OFFER}?.querySelector('[data-carry-started]')?.innerText.trim() || ''`), 'the carry started', 10000).catch(() => '');
    report(started.startsWith('Started: the new device is signing in by itself.') && (await B.b.eval(`!!${OFFER}.querySelector('[data-carry-done]')`)),
        `the right one starts it: ${q(started.split('\n')[0])}`);

    await L.b.eval(`${button(DIALOG, 'OK')}.click(), true`);
    const LAPTOP_TILE = `document.querySelector('[data-rail-den="${den}"]')`;
    const listed = await waitFor(() => L.b.eval(`!${DIALOG} && ${LAPTOP_TILE}?.dataset.state === 'connected' && ${LAPTOP_TILE}.getAttribute('aria-label')`), "the den on the laptop's rail").catch(() => false);
    report(listed && listed.startsWith('Voice Den, '), `the den's tile is on the laptop's rail, connected: ${listed}`);

    step("the laptop: its strip line and dialog, Second Den signed in, Third Den left to sign in to");
    const STRIP = `document.querySelector('[data-strip-carried]')`;
    const CARRIED = `document.querySelector('[role=dialog][data-carried]')`;
    const carriedRow = (id) => `${CARRIED}?.querySelector('[data-carried-den="${id}"]')`;
    const said = [await waitFor(() => L.b.eval(`${STRIP}?.innerText.replace(/\\s+/g, ' ').trim() || ''`), "the laptop's strip line").catch(() => '')];
    await L.b.eval(`${STRIP}.querySelector('button').click(), true`);
    await waitFor(() => L.b.eval(`!!${CARRIED}`), 'what was carried, its dialog');
    const states = [];
    const brought = await waitFor(async () => {
        const s = await L.b.eval(`${carriedRow(secondDen)}?.dataset.carriedState || ''`);
        if (s && states.at(-1) !== s) states.push(s);
        return s === 'done';
    }, 'Second Den signed in', 60000).catch(() => false);
    const LEFT = 'Third Den waits for you to sign in.';
    said.push(await waitFor(async () => {
        const t = await L.b.eval(`${STRIP}?.innerText.replace(/\\s+/g, ' ').trim() || ''`);
        return t.startsWith(LEFT) ? t : null;
    }, 'the strip line following', 10000).catch(() => L.b.eval(`${STRIP}?.innerText.replace(/\\s+/g, ' ').trim() || ''`)));
    const rows = JSON.parse(await L.b.eval(`JSON.stringify([...${CARRIED}.querySelectorAll('[data-carried-den]')].map((r) => ({ den: r.dataset.carriedDen,
        state: r.dataset.carriedState, name: r.querySelector('[data-den-name]')?.textContent, note: r.querySelector('[data-den-note]')?.textContent || '',
        words: r.innerText.replace(/\\s+/g, ' ').trim(), signIn: !!r.querySelector('[data-carried-signin]') })))`));
    const second = rows.find((r) => r.den === secondDen);
    const third = rows.find((r) => r.den === thirdDen);
    report(brought && second?.name === 'Second Den' && second.words.includes('Signed in') && !second.signIn,
        `its dialog shows Second Den going to done: ${states.join(' → ')}, ${q(second?.words)}`);
    report(third?.state === 'left' && third.note.startsWith('Offline on your other device.') && third.signIn,
        `and Third Den left to sign in to, with why and Sign in: ${q(third?.words)}`);
    report(rows.length === 2 && said.at(-1).startsWith(LEFT), `its strip line follows: ${said.map(q).join(' then ')}`);
    await L.b.shot(`${HOME}/shot-signin-carried-${which}.png`);

    step("the laptop's dens list gains Second Den, connected, with his DM recovery key");
    const laptopDens = JSON.parse(lib('api', 'laptop', 'GET', '/api/dens')).dens;
    const there = laptopDens.find((d) => d.den_id === secondDen);
    const tile = await L.b.eval(`document.querySelector('[data-rail-den="${secondDen}"]')?.dataset.state || ''`);
    report(there?.state === 'connected' && there.seal === true && tile === 'connected' && !laptopDens.some((d) => d.den_id === thirdDen),
        `Second Den is in the laptop's dens list, ${there?.state}, seal ${there?.seal}, its tile ${tile}; Third Den isn't`);

    step("Third Den's Sign in opens the sign-in, filled in");
    await L.b.eval(`${carriedRow(thirdDen)}.querySelector('[data-carried-signin]').click(), true`);
    const form = await waitFor(() => L.b.eval(`!${CARRIED} && ${field(DIALOG, 'Den password')} ? [${field(DIALOG, 'Username')}.value, document.querySelector('[data-den-address]')?.textContent, ${field(DIALOG, 'Den password')}.value] : null`),
        'the sign-in form').catch(() => null);
    report(form && form[0] === 'bob' && form[1] === 'http://127.0.0.1:18492' && form[2] === '',
        `it signs in at ${form?.[1]} as ${form?.[0]}, the den password left to type`);
    await L.b.shot(`${HOME}/shot-signin-left-${which}.png`);
    await L.b.eval(`${DIALOG}.querySelector('button[aria-label="Close"]').click(), true`);

    step("bob's first device: Second Den let in, and Done closes the offer");
    const offerRows = () => B.b.eval(`JSON.stringify([...${OFFER}.querySelectorAll('[data-carry-den]')].map((r) => ({ den: r.dataset.carryDen,
        state: r.dataset.carryState, note: r.querySelector('[data-den-note]')?.textContent || '' })))`).then(JSON.parse);
    const letIn = (rows) => rows.some((r) => r.den === secondDen && r.state === 'vouched' && r.note === 'Let in') && rows.some((r) => r.den === thirdDen && r.note === 'Offline');
    // The laptop can be signed in a moment before this device hears the
    // den let it in.
    const after = await waitFor(async () => {
        const rows = await offerRows();
        return letIn(rows) && rows;
    }, 'Second Den let in', 10000).catch(() => offerRows());
    report(letIn(after),
        `it shows Second Den let in, Third Den still Offline: ${JSON.stringify(after.map((r) => [r.state, r.note]))}`);
    await B.b.eval(`${OFFER}.querySelector('[data-carry-done]').click(), true`);
    const gone = await waitFor(() => B.b.eval(`!${OFFER} && !document.querySelector('[data-strip-carry]')`), 'the offer closed', 10000).catch(() => false);
    report(gone && !(JSON.parse(lib('api', 'bob', 'GET', '/api/dens')).carries || []).length, 'Done closes it, and nothing of it is listed after');

    step("bob's Devices at each den");
    // At a phone's width the cog is the list pane's, and the settings a
    // list of pages.
    const cog = `document.querySelector('[data-pane=list] button[aria-label="Settings"]')`;
    const devices = `document.querySelector('[role=dialog][aria-label="Settings"] [data-section=devices]')`;
    const openDevices = async (at) => {
        await B.b.go(`http://localhost:${B.port}/den/${at}`);
        await waitFor(() => B.b.eval(`!!${cog}`), "the den's cog");
        await B.b.eval(`${cog}.click(), true`);
        await waitFor(() => B.b.eval(`!!${devices}`), "the den's sections");
        await B.b.eval(`(${devices}.closest('button') || ${devices}.querySelector('button') || ${devices}).click(), true`);
    };
    await openDevices(den);
    const marked = await waitFor(() => B.b.eval(`[...document.querySelectorAll('li')].some((li) => li.textContent.includes("Bob's laptop") && !!li.querySelector('[data-new-device]'))`),
        'the laptop marked').catch(() => false);
    report(marked, 'his Devices mark the laptop as new');
    await B.b.shot(`${HOME}/shot-signin-devices-${which}.png`);
    await openDevices(secondDen);
    const atSecond = await waitFor(() => B.b.eval(`[...document.querySelectorAll('[role=dialog][aria-label="Settings"] li')].some((li) => li.textContent.includes("Bob's laptop"))`),
        'the laptop at Second Den').catch(() => false);
    report(atSecond, 'his Devices at Second Den list the laptop');

    await L.b.close();
    L.b = null;
    T.b = await launch(which, which === 'chromium' ? 9615 : 9616, { hover: true, camera: scans ? CAMERA : undefined });
    await pair(T.b, T);
    const words = (b) => b.eval(`${DIALOG}?.innerText.replace(/\\s+/g, ' ').trim() || ''`);
    const says = (b, text, what, ms) => waitFor(async () => (await words(b)).includes(text), what, ms).catch(() => false);
    const showCode = async (password) => {
        await waitFor(() => B.b.eval(`!!${DIALOG}?.querySelector('[data-link-start]')`), 'the password');
        await B.b.eval(setValue(`${DIALOG}.querySelector('[data-link-start] input')`, password));
        await B.b.eval(`${DIALOG}.querySelector('[data-link-start]').requestSubmit(), true`);
    };
    const codeShown = () => waitFor(() => B.b.eval(`${DIALOG}?.querySelector('[data-link-code] [data-qr] path') ?
        [document.querySelector('[data-code-url]').textContent, document.querySelector('[data-code-secret]').textContent] : null`), 'the code', 10000);
    const typeCode = async ([url, secret]) => {
        await waitFor(() => T.b.eval(`!!${DIALOG}?.querySelector('[data-type-secret]')`), "the code's boxes");
        await T.b.eval(setValue(`${DIALOG}.querySelector('[data-type-url]')`, url));
        await T.b.eval(setValue(`${DIALOG}.querySelector('[data-type-secret]')`, secret));
        await T.b.eval(`${DIALOG}.querySelector('form').requestSubmit(), true`);
    };

    step("one code: Add a device in the settings, a wrong local password, then the right one");
    await B.b.go(`http://localhost:${B.port}/den/${den}`);
    await waitFor(() => B.b.eval(`!!${cog}`), "the den's cog");
    await B.b.eval(`${cog}.click(), true`);
    await waitFor(() => B.b.eval(`!!document.querySelector('[data-settings-add-device]')`), "the settings' Add a device");
    await B.b.shot(`${HOME}/shot-signin-settings-${which}.png`);
    await B.b.eval(`document.querySelector('[data-settings-add-device]').click(), true`);
    await showCode('not the local password');
    report(await waitFor(async () => /wrong password/i.test(await words(B.b)), 'the refusal').catch(() => false)
        && !(await B.b.eval(`!!${DIALOG}.querySelector('[data-link-code]')`)), 'a wrong local password shows no code');
    await showCode('local password');
    const first = await codeShown();
    const codeFits = await B.b.eval(AUDIT);
    report(first[0] === denURL && /^[A-Z2-7]{4}(-[A-Z2-7]{4}){3}$/.test(first[1]) && !codeFits.sideways && !codeFits.over.length,
        `the right one shows the code for ${first[0]}, within ${codeFits.vw} pixels`);
    await B.b.shot(`${HOME}/shot-signin-link-code-${which}.png`);

    step(scans ? 'the tablet scans it, and is named' : 'the tablet types it, and is named');
    if (scans) await feed('[role=dialog] [data-qr]');
    await T.b.shot(`${HOME}/shot-signin-no-dens-${which}.png`);
    await addDen(T.b, undefined, 'code');
    if (!scans) await typeCode(first);
    const names = await says(B.b, "wants to sign in as you.", 'who asks', 20000);
    const label = await B.b.eval(`${DIALOG}?.querySelector('[data-link-label]')?.textContent || ''`);
    report(names && /^Bob's tablet \(.+\)$/.test(label), `his first device names the tablet: ${label}`);
    const waits = await says(T.b, 'Signing in to Voice Den as @bob. Press Allow on your other device.', 'the wait');
    report(waits, `the tablet waits for Allow: ${q(await words(T.b))}`);
    await B.b.shot(`${HOME}/shot-signin-link-asks-${which}.png`);
    await T.b.shot(`${HOME}/shot-signin-link-waits-${which}.png`);

    step('Not me turns it away, and the code is spent');
    await B.b.eval(`${button(DIALOG, 'Not me')}.click(), true`);
    report(await says(T.b, 'Your other device turned this one away.', 'turned away', 10000), 'the tablet is turned away, and says so');
    report(await waitFor(() => B.b.eval(`!${DIALOG}`), 'the dialog closed').catch(() => false), 'and his first device closes it');
    await T.b.eval(`${button(DIALOG, 'Use a new code')}.click(), true`);
    if (scans) {
        report(await says(T.b, 'That code ran out or was used.', 'the spent code', 20000), 'the same code, scanned again, is refused');
        await T.b.eval(`${button(DIALOG, 'Type a code instead')}.click(), true`);
    } else {
        await typeCode(first);
        report(await says(T.b, 'That code ran out or was used.', 'the spent code', 20000), 'the same code, typed again, is refused');
    }

    step('a new code, and Allow');
    await addDevice(B.b, den);
    await showCode('local password');
    const next = await codeShown();
    if (scans) {
        await feed('[role=dialog] [data-qr]');
        await T.b.eval(`${button(DIALOG, 'Back')}.click(), true`);
    } else {
        await typeCode(next);
    }
    await says(B.b, "wants to sign in as you.", 'who asks', 20000);
    const allowed = Date.now();
    await B.b.eval(`${button(DIALOG, 'Allow')}.click(), true`);
    const inFirst = await waitFor(() => T.b.eval(`!${DIALOG} && location.pathname === ${q(`/den/${den}`)}`), 'the den open on the tablet', 20000).catch(() => false);
    report(inFirst, `the tablet opens Voice Den by itself, ${Date.now() - allowed} ms after Allow`);
    const ready = await waitFor(async () => {
        const w = await words(B.b);
        return w.includes('is ready.') && w.includes('Second Den') && !w.includes('Waiting') && w;
    }, 'ready', 60000).catch(() => words(B.b));
    report(ready.includes(`${label} is ready.`) && /Third Den.*Offline/.test(ready), `his first device lists the dens, Third Den left out: ${q(ready)}`);
    await B.b.shot(`${HOME}/shot-signin-link-ready-${which}.png`);
    // Let in a moment before it's signed in and connected.
    let held;
    const at = (id) => held.dens.find((d) => d.den_id === id);
    const both = await waitFor(() => {
        held = JSON.parse(lib('api', 'alicelaptop', 'GET', '/api/dens'));
        return [den, secondDen].every((id) => at(id)?.state === 'connected' && at(id).seal === true);
    }, 'both dens on the tablet', 30000).catch(() => false);
    report(both && !at(thirdDen),
        `the tablet is in Voice Den and Second Den with his DM recovery key: ${JSON.stringify(held.dens.map((d) => [d.name, d.state, d.seal]))}`);
    await T.b.shot(`${HOME}/shot-signin-link-in-${which}.png`);
    await B.b.eval(`${button(DIALOG, 'Done')}.click(), true`);
    const quiet = await waitFor(async () => !(await B.b.eval(`!!${DIALOG}`)) && !JSON.parse(lib('api', 'bob', 'GET', '/api/dens')).link, 'the link gone', 10000).catch(() => false);
    report(quiet, 'Done closes it, and the code is gone from his first device');
} catch (e) {
    c.fail(e);
} finally {
    for (const s of [B, L, T]) await s.b?.close().catch(() => {});
    await sleep(100);
}
c.finish();

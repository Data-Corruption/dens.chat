// The hosting check: alice's instance hosts nothing until she turns hosting
// on in the settings, with her local password, and then the screen with no
// den offers to create hers, and the setting says where Caddy and the
// router send it. Turned off, once she confirms, her den's list says so
// under its name and leads back to the switch, its tile dimmed and its
// label saying the den is offline. A port another program holds fails
// turning it on, naming the port and the flag that moves it.
//
//   run.sh hosting chromium|firefox
import net from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import { ALICE, HOME, SETTINGS, TILE, checks, launch, lib, openDen, openSettings, pair, tileTip, waitFor } from './browsers.mjs';

const [, , which] = process.argv;
const c = checks();
const ok = (what) => c.report(true, what);
const step = (what) => console.error(`.. ${what}`);
const hosting = () => JSON.parse(lib('api', 'alice', 'GET', '/api/hosting'));
const DEN_PORT = 8485;

step(`launching ${which}`);
const b = await launch(which, 9331);
const shot = (name) => b.shot(`${HOME}/shot-hosting-${which}-${name}.png`);
const card = `[...${SETTINGS}.querySelectorAll('section')].find((s) => s.querySelector('#hosting'))`;
const toggle = `document.getElementById('hosting')`;
const button = (scope, text) => `[...${scope}.querySelectorAll('button')].find((x) => x.textContent.trim() === ${JSON.stringify(text)})`;
const text = (scope) => b.eval(`${scope}.innerText.replace(/\\s+/g, ' ')`);
const closeSettings = () => b.eval(`${SETTINGS}.querySelector('button[aria-label=Close]').click(), true`);
const NO_DENS = `document.querySelector('[data-no-dens]')`;
const ADD = `document.querySelector('[role=dialog][aria-label="Add a den"]')`;
const NOTE = `document.querySelector('[data-hosting-note]')`;

// A den's state as its tile gives it to a member: while the den isn't
// connected the label ends in the state's words and the face is drawn at
// half strength, and connected neither. tileIs waits for the tile to be
// given as test wants it.
const NOT_CONNECTED = /, (Offline|Connecting)$/;
const away = (t) => NOT_CONNECTED.test(t.label) && t.face === '0.5';
const whole = (t) => !NOT_CONNECTED.test(t.label) && t.face === '1';
const tileIs = (den, test, what, ms) => waitFor(async () => {
    const t = JSON.parse(await b.eval(`(() => { const t = ${TILE(den)}; return JSON.stringify({ label: t?.getAttribute('aria-label') || '', face: t ? getComputedStyle(t.firstElementChild).opacity : '' }); })()`));
    if (!test(t)) throw new Error(`the tile is given as ${JSON.stringify(t)}`);
    return t;
}, what, ms);

// submit types the password into the card's form and turns hosting on.
async function submit(password) {
    await b.eval(`(() => {
        const input = ${card}.querySelector('input[type=password]');
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ${JSON.stringify(password)});
        input.dispatchEvent(new Event('input', { bubbles: true }));
        return true;
    })()`);
    await b.eval(`${button(card, 'Turn hosting on')}.click(), true`);
}

async function askToTurnOn() {
    await b.eval(`${toggle}.click(), true`);
    await waitFor(() => b.eval(`!!${card}.querySelector('input[type=password]')`), 'the password field');
}

try {
    step('pairing');
    await pair(b, ALICE);
    await waitFor(() => b.eval(`!!${NO_DENS} && !!${button(NO_DENS, 'I have an invite')}`), 'the screen with no den');
    if (await b.eval(`!!document.querySelector('[data-host-den]')`)) throw new Error('the screen offers to create a den with hosting off');
    if (!(await b.eval(`!!${button(NO_DENS, 'Host one on this computer')}`))) throw new Error('the screen with no den has no link to hosting');
    await b.eval(`${button(NO_DENS, 'I have an invite')}.click(), true`);
    await waitFor(() => b.eval(`!!${ADD} && !!${button(ADD, 'Back')}`), "the invite's box");
    await b.eval(`${button(ADD, 'Back')}.click(), true`);
    await waitFor(() => b.eval(`!!${ADD} && !!${button(ADD, 'Host one on this computer')}`), "Add a den's link to hosting");
    await b.eval(`${button(ADD, 'Host one on this computer')}.click(), true`);
    await waitFor(() => b.eval(`!!${card} && !${ADD}`), 'the hosting card, in Add a den\'s place');
    if (await b.eval(`${toggle}.checked`)) throw new Error('the switch shows on');
    ok("with hosting off, the screen with no den offers none to create, and its link to hosting and Add a den's open the switch, off");
    await shot('off');

    step('turning hosting on');
    await askToTurnOn();
    await shot('password');
    await submit('wrong wrong wrong');
    await waitFor(async () => /wrong password/i.test(await text(card)), 'the wrong password refused');
    if (hosting().enabled) throw new Error('hosting turned on with the wrong password');
    ok('the wrong password leaves hosting off, and says so');
    await submit('local password');
    await waitFor(async () => (await text(card)).includes(`127.0.0.1:${DEN_PORT}`), "the card's line on where Caddy sends the den");
    const on = hosting();
    if (!on.enabled || !on.serving || !(await b.eval(`${toggle}.checked`))) throw new Error(`hosting after turning it on: ${JSON.stringify(on)}`);
    ok(`hosting turned on with the password, and the card says: ${(await text(card)).match(/Caddy forwards.*?calls\./)[0]}`);
    await shot('on');
    await closeSettings();
    await waitFor(async () => (await b.eval(`!!document.querySelector('[data-host-den]')`)) && (await text('document.body')).includes('Create your den'), 'the screen offering to create the den');
    ok('the screen with no den offers to create hers');

    step('creating the den');
    lib('api', 'alice', 'POST', '/api/den', JSON.stringify({
        name: 'Hosting Den', url: `http://127.0.0.1:${DEN_PORT}`, username: 'alice', display_name: 'Alice', password: 'den password',
    }));
    const den = await waitFor(() => JSON.parse(lib('api', 'alice', 'GET', '/api/dens')).dens.find((d) => d.name === 'Hosting Den')?.den_id, 'the den in her list');
    await waitFor(() => b.eval(`${TILE(den)}?.dataset.state === 'connected'`), "the den's tile on the rail, connected");
    const hosted = await tileTip(b, den);
    if (!/^Hosting Den 127\.0\.0\.1:8485 Signed in as Alice · Owner · Hosted here$/.test(hosted)) throw new Error(`the tile's tip says: ${hosted}`);
    const lit = await tileIs(den, whole, "the connected den's tile whole, its label saying nothing of its state");
    await openDen(b, den);
    await waitFor(() => b.eval(`${TILE(den)}?.getAttribute('aria-current') === 'page' && !!document.querySelector('[data-den-menu]')`), "the den's list");
    if (await b.eval(`!!${NOTE}`)) throw new Error("the den's list has a note on hosting while it's on");
    ok(`the den is on the rail, connected, its tile labelled "${lit.label}" and its face whole (${lit.face}), its tip saying: ${hosted}`);

    step('turning hosting off');
    await openSettings(b, 'System');
    await waitFor(() => b.eval(`!!${card}`), 'the hosting card');
    await b.eval(`${toggle}.click(), true`);
    await waitFor(async () => (await text(card)).includes("Members can't reach your den until hosting is back on"), 'the confirmation');
    if (hosting().enabled === false) throw new Error('hosting went off before she confirmed');
    await shot('confirm-off');
    await b.eval(`${button(card, 'Turn hosting off')}.click(), true`);
    // The switch shows off from her click on it; the confirmation goes
    // once the service has answered.
    await waitFor(async () => !(await b.eval(`${toggle}.checked || !!${button(card, 'Turn hosting off')}`)) && !(await text(card)).includes('Caddy forwards'), 'the switch off, its confirmation gone');
    const off = hosting();
    if (off.enabled || off.serving) throw new Error(`hosting after turning it off: ${JSON.stringify(off)}`);
    ok('hosting turned off once she confirmed');
    await closeSettings();
    await waitFor(() => b.eval(`!!${NOTE} && ${NOTE}.innerText.includes("Members can't reach it until hosting is back on.")`), "the den's list saying hosting is off");
    const dimmed = await tileIs(den, away, "the den's tile dimmed, its label ending in Offline or Connecting");
    const tip = await tileTip(b, den);
    if (!tip.startsWith(`${hosted} `)) throw new Error(`with hosting off the tile's tip says: ${tip}`);
    ok(`the den's list says under its name: ${await text(NOTE)}; and its tile is labelled "${dimmed.label}", its face dimmed (${dimmed.face}), its tip saying why under what it said: ${tip}`);
    await shot('den-off');
    await b.eval(`${button(NOTE, 'Turn hosting on')}.click(), true`);
    await waitFor(() => b.eval(`!!${card}`), 'the hosting card, from the note');
    ok("the note's link opens the switch");

    step('a port another program holds');
    // Her own client tries the den's port again while it's held, so the
    // stand-in closes what it takes, or closing it would wait on that.
    const held = net.createServer((socket) => socket.destroy());
    await new Promise((resolve, reject) => held.once('error', reject).listen(DEN_PORT, '127.0.0.1', resolve));
    await askToTurnOn();
    await submit('local password');
    await waitFor(async () => (await text(card)).includes(`port ${DEN_PORT}`), 'the port named');
    const said = await text(card);
    if (!said.includes('--den-port') || !said.includes('-DenPort') || hosting().enabled) throw new Error(`with the port held, the card says: ${said}`);
    ok(`with the port held, hosting stays off, and the card says: ${said.match(/Hosting can't listen[^]*?Windows\./)?.[0]}`);
    await shot('port-held');
    await new Promise((resolve) => held.close(resolve));
    // The service checks the local password three times at once, then
    // once every 2 seconds, and this is the fourth check.
    await sleep(2500);
    await submit('local password');
    await waitFor(async () => hosting().serving, 'hosting on once the port is free');
    await closeSettings();
    await waitFor(() => b.eval(`${TILE(den)}?.dataset.state === 'connected' && !${NOTE}`), 'the den connected again');
    const again = await tileIs(den, whole, "the den's tile whole again, its label saying nothing of its state");
    ok(`once the port is free hosting turns on, and the den is connected again, its tile labelled "${again.label}" and its face whole (${again.face})`);
} catch (e) {
    c.fail(e);
    await shot('failed').catch(() => {});
} finally {
    await b.close();
}
c.finish();

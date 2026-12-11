// Whether Chromium asks for a click before getDisplayMedia, launched
// without --use-fake-ui-for-media-stream, which the checks' launch passes
// and which grants it with no click at all. Run in the container, with an
// instance's page up on 18486 (any spikewin run leaves bob's):
//   ~/node browser/gdm-control.mjs
// HEADED=1 runs it headed on Xvfb's :99; NOSELECT=1 leaves out
// --auto-select-desktop-capture-source, NOFAKE=1 the fake devices.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';

const port = 9561;
const profile = `/tmp/gdm-control-${port}`;
fs.rmSync(profile, { recursive: true, force: true });
const args = ['--no-sandbox', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, '--no-first-run'];
if (!process.env.NOFAKE) args.push('--use-fake-device-for-media-stream');
if (!process.env.HEADED) args.unshift('--headless=new');
if (!process.env.NOSELECT) args.push('--auto-select-desktop-capture-source=Entire screen');
console.log('flags', args.filter((a) => !a.includes('port') && !a.includes('data-dir')).join(' '));
const child = spawn('/usr/bin/chromium', [...args, 'about:blank'], { stdio: 'ignore', detached: true, env: { ...process.env, DISPLAY: ':99' } });
let target;
for (let i = 0; i < 80 && !target; i++) {
    await sleep(250);
    target = await fetch(`http://127.0.0.1:${port}/json/list`).then((r) => r.json()).then((l) => l.find((t) => t.type === 'page'), () => null);
}
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((r) => (ws.onopen = r));
let id = 0;
const waiting = new Map();
ws.onmessage = (e) => { const m = JSON.parse(e.data); if (waiting.has(m.id)) { waiting.get(m.id)(m); waiting.delete(m.id); } };
const send = (method, params = {}) => new Promise((r) => { waiting.set(++id, r); ws.send(JSON.stringify({ id, method, params })); });
console.log('version', (await fetch(`http://127.0.0.1:${port}/json/version`).then((r) => r.json())).Browser);
await send('Page.navigate', { url: 'http://localhost:18486/licenses' });
await sleep(1500);
const GDM = `navigator.mediaDevices.getDisplayMedia({ video: true }).then((s) => (s.getTracks().forEach((t) => t.stop()), 'granted'), (e) => e.name + ': ' + e.message)`;
for (const gesture of [false, true]) {
    const r = await Promise.race([send('Runtime.evaluate', { expression: GDM, awaitPromise: true, userGesture: gesture }), sleep(6000).then(() => ({ result: { result: { value: 'no answer in 6 s (a picker?)' } } }))]);
    console.log(gesture ? 'with a gesture:' : 'without a gesture:', r.result?.result?.value ?? JSON.stringify(r));
}
process.kill(-child.pid);
process.exit(0);

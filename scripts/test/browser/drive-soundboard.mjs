// The soundboard check: alice, who owns the den, in
// Chromium, and bob in the browser named. With no sounds, bob has no
// soundboard and alice's opens on adding them, in Manage, which the den's
// name opens too. Alice adds sounds from an MP3 and a WAV, each through the
// editor that opens on its file and prepared by her page. A recording
// longer than the den's longest opens there with Add off: she selects by a
// drag on its waveform and by the fields, mutes, cuts and undoes, keeps its
// three seconds of sound, turns part of them down, plays them, and adds
// them, three seconds long and sounding; the same file kept to a silent
// part is refused, and one over ten minutes never opens. She raises the
// longest, and makes bob a moderator, whose page prepares a video's sound
// and one of two minutes. In the call, bob plays sounds from the call's block, behind its
// arrow, up and to the right of it, in the den's list and in the DMs
// list, and at 390 pixels from the phone's bar, as a sheet, beside its
// mute; each time alice's page
// receives the soundboard's track playing, by its stats and its level, and
// lights his ring, while his tiles wait as it plays and for his wait after.
// The popup is framed, and staff's cog beside its search opens the sounds
// in Manage; deafened, bob's tiles wait, and alice's sound lights no ring
// on his page, as it does on hers. Two sounds asked for at once play one,
// and the den refuses the other.
// Bob joins partway through alice's long sound and receives the rest,
// which ends as she leaves; and his soundboard's slider at 0 mutes it.
//
//   run.sh soundboard chromium|firefox
import fs from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import {
    ALICE, BOB, DEN_NAME, HOME, MANAGE, backFromPane, checks, closeSettings, launch, lib, manageFromName, openDMs, openSettings, pair, waitFor,
} from './browsers.mjs';

const [, , which] = process.argv;
const { DEN: den, BOB_ID: bobID } = process.env;
const c = checks();
const report = c.report;
const step = (what) => console.error(`.. ${what}`);
const A = ALICE;
const B = BOB;

// Each peer connection's tracks, by the stream they come in, and the
// elements the page plays members in.
const RECORD = `() => {
    window.__tracks = [];
    const Orig = window.RTCPeerConnection;
    window.RTCPeerConnection = class extends Orig {
        constructor(...args) {
            super(...args);
            this.addEventListener('track', (e) => window.__tracks.push({ pc: this, stream: e.streams[0]?.id, track: e.track }));
        }
    };
    const Au = window.Audio;
    window.__audios = [];
    window.Audio = function (...args) { const el = new Au(...args); window.__audios.push(el); return el; };
}`;

// BOARD is what a page receives on the call's soundboard: the packets, the
// energy its level adds up to, and how loud its element plays it.
const BOARD = `(async () => {
    const t = window.__tracks.filter((x) => x.stream === 'soundboard' && x.pc.connectionState !== 'closed').at(-1);
    if (!t) return JSON.stringify({ track: false });
    const stats = [...(await t.pc.getStats(t.track)).values()].find((x) => x.type === 'inbound-rtp') || {};
    const el = window.__audios.findLast((a) => a.srcObject?.id === 'soundboard');
    return JSON.stringify({ track: true, packets: stats.packetsReceived || 0, energy: stats.totalAudioEnergy || 0, level: stats.audioLevel ?? null,
        volume: el ? (el.muted ? 0 : el.volume) : null, played: el ? !el.paused : false });
})()`;
const board = async (s) => JSON.parse(await s.b.eval(BOARD));

// wav writes a WAV file of tones summed, seconds long, at 8 kHz: in one
// channel, or in channel into of 5.1's six (FL, FR, FC, LFE, BL, BR, as
// FFmpeg writes them), the rest silent; and with sounding, [from, to] in
// seconds, silent outside it.
function wav(file, seconds, tones = [440], into = -1, sounding = null) {
    const rate = 8000;
    const channels = into < 0 ? 1 : 6;
    const n = Math.round(rate * seconds);
    const fmt = channels === 1 ? 16 : 40;
    const head = 28 + fmt;
    const b = Buffer.alloc(head + n * 2 * channels);
    b.write('RIFF', 0);
    b.writeUInt32LE(b.length - 8, 4);
    b.write('WAVEfmt ', 8);
    b.writeUInt32LE(fmt, 16);
    b.writeUInt16LE(channels === 1 ? 1 : 0xfffe, 20);
    b.writeUInt16LE(channels, 22);
    b.writeUInt32LE(rate, 24);
    b.writeUInt32LE(rate * 2 * channels, 28);
    b.writeUInt16LE(2 * channels, 32);
    b.writeUInt16LE(16, 34);
    if (channels > 1) {
        // WAVE_FORMAT_EXTENSIBLE: 16 bits, 5.1's speakers, as PCM.
        b.writeUInt16LE(22, 36);
        b.writeUInt16LE(16, 38);
        b.writeUInt32LE(0x3f, 40);
        Buffer.from('0100000000001000800000aa00389b71', 'hex').copy(b, 44);
    }
    b.write('data', 20 + fmt);
    b.writeUInt32LE(n * 2 * channels, 24 + fmt);
    for (let i = 0; i < n; i++) {
        if (sounding && (i < sounding[0] * rate || i >= sounding[1] * rate)) continue;
        const v = tones.reduce((sum, hz) => sum + Math.sin((2 * Math.PI * hz * i) / rate), 0) / tones.length;
        b.writeInt16LE(Math.round(v * 8000), head + (i * channels + Math.max(into, 0)) * 2);
    }
    fs.writeFileSync(file, b);
    return file;
}

const q = (s) => JSON.stringify(s);
const button = (label) => `[...document.querySelectorAll('button')].find((x) => x.textContent.trim() === ${q(label)} || x.getAttribute('aria-label') === ${q(label)})`;
const click = (s, expr) => s.b.eval(`(() => { const b = ${expr}; if (!b) return 'missing'; if (b.disabled) return 'disabled'; b.click(); return 'clicked'; })()`, true);

// The block's soundboard is a button of the call's row, in the list
// pane's foot, which opens it and closes it again. The block is the
// frame's, so a soundboard left open stays open as the page changes place.
const BOARD_KEY = `document.querySelector('[data-pane-foot] [data-soundboard-button=block]')`;
const boardOpen = (s) => s.b.eval(`!!document.querySelector('[data-soundboard=block]')`);
const openBoard = async (s) => ((await boardOpen(s)) ? 'clicked' : click(s, BOARD_KEY));
const closeBoard = async (s) => ((await boardOpen(s)) ? click(s, BOARD_KEY) : 'clicked');
const hasBoard = (s) => s.b.eval(`!!${BOARD_KEY}`);
const connected = (s) => waitFor(() => s.b.eval(`[...document.querySelectorAll('[role=status]')].some((e) => e.textContent.includes('Connected'))`), `${s.name} in the call`, 30000);
const joinLounge = async (s) => {
    await waitFor(() => s.b.eval(`!!document.querySelector('button[title^="Join the call"]')`), `${s.name}'s voice channel`);
    await s.b.eval(`document.querySelector('button[title^="Join the call"]').click(), true`, true);
    await connected(s);
};
const leave = async (s) => {
    await click(s, button('Leave the call'));
    await waitFor(async () => !(await s.b.eval(`!!${button('Leave the call')}`)), `${s.name} out of the call`);
};
// setValue sets a field as typing it does.
const setValue = (s, sel, value) => s.b.eval(`(() => {
    const el = document.querySelector(${q(sel)});
    const proto = el.tagName === 'INPUT' ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${q(String(value))});
    el.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
})()`);
const state = async (s) => JSON.parse(await s.b.eval(`(async () => JSON.stringify(await (await fetch('/api/dens/${den}/state')).json()))()`));
const soundNamed = async (s, name) => (await state(s)).sounds.find((x) => x.name === name);
// ring says whether a page lights the ring of the member named in its call.
const ring = (s, name) => s.b.eval(`[...document.querySelectorAll('[aria-label="In the call"] li')].some((li) => li.textContent.includes(${q(name)}) && !!li.querySelector('.ring-success'))`);
const rect = (s, sel) => s.b.eval(`(() => { const r = document.querySelector(${q(sel)})?.getBoundingClientRect(); return r ? JSON.stringify({ left: Math.round(r.left), right: Math.round(r.right), top: Math.round(r.top), bottom: Math.round(r.bottom) }) : 'null'; })()`).then(JSON.parse);

// openSoundboardSection opens Manage's Soundboard, Manage open.
async function soundboardSection(s) {
    const item = `[...document.querySelectorAll('[role=dialog] nav button')].find((x) => x.textContent.trim() === 'Soundboard')`;
    await waitFor(() => s.b.eval(`!!${item}`), `${s.name}'s Manage's Soundboard`);
    await s.b.eval(`${item}.click(), true`);
    await waitFor(() => s.b.eval(`!!document.querySelector('[data-add-sound], [data-board-count]')`), `${s.name}'s Soundboard section`);
}

// The clip editor, which opens as staff choose a sound's file: how long
// what's left is, the den's longest, the selection, and whether Add is on.
const EDITOR = `document.querySelector('[role=dialog] [data-clip-editor]')`;
const editor = (s) => s.b.eval(`(() => {
    const e = ${EDITOR};
    if (!e) return 'null';
    const [from, to] = (e.dataset.selection || '').split('-').map(Number);
    return JSON.stringify({ length: Number(e.dataset.lengthMs), max: Number(e.dataset.maxMs), selection: e.dataset.selection ? [from, to] : null,
        add: !e.querySelector('button[type=submit]')?.disabled });
})()`).then(JSON.parse);
// said is what the page says went wrong, in the editor or under the picker.
const said = (s) => s.b.eval(`(document.querySelector('[data-clip-editor] [role=alert]') || document.querySelector('[data-add-sound] [role=alert]'))?.textContent || ''`);
const act = (s, action) => click(s, `document.querySelector('[data-clip-editor] button[data-clip-action="${action}"]')`);
// until waits for the editor to be as ok says, and returns it as it is then
// or, on running out of time, as it is.
const until = (s, what, ok) => waitFor(async () => {
    const e = await editor(s);
    return e && ok(e) ? e : null;
}, what, 5000).catch(() => editor(s));
// selects sets the selection's ends by its fields, in seconds.
async function selects(s, from, to) {
    await setValue(s, '[data-clip-editor] input[data-clip-start]', from);
    await setValue(s, '[data-clip-editor] input[data-clip-end]', to);
    return until(s, `${s.name}'s selection of ${from} to ${to} s`, (e) => e.selection?.[0] === from * 1000 && e.selection?.[1] === to * 1000);
}

// chooses picks a sound's file in Manage's Soundboard and waits for the
// editor to open on it, decoded; it returns the editor, or what the page
// said in refusing the file.
async function chooses(s, file) {
    await s.b.attach('[data-add-sound] input[type=file]', [file]);
    return waitFor(async () => {
        const e = await editor(s);
        if (e?.length > 0) return e;
        const refused = await said(s);
        return refused ? { refused } : null;
    }, `${s.name}'s editor on ${file}`, 60000);
}

// adds presses the editor's Add, and returns 'added' once the den's sounds
// gain a row, or what the page said in refusing it.
async function adds(s, count) {
    const pressed = await click(s, `document.querySelector('[data-clip-editor] button[type=submit]')`);
    if (pressed !== 'clicked') return `Add is ${pressed}`;
    return waitFor(async () => {
        if ((await s.b.eval(`document.querySelectorAll('[data-manage-sound]').length`)) > count) return 'added';
        const busy = await s.b.eval(`!!document.querySelector('[data-clip-editor] .loading')`);
        const error = await said(s);
        return !busy && error ? `refused: ${error}` : '';
    }, `${s.name} adding the sound`, 90000).catch((e) => `timed out: ${e.message}`);
}

// addSound adds a sound from a file in Manage's Soundboard, as staff do,
// through the editor with nothing edited, named name, or as the page
// suggests from the file when name is empty, and returns what the page
// said, if it refused it.
async function addSound(s, file, name) {
    const count = await s.b.eval(`document.querySelectorAll('[data-manage-sound]').length`);
    const opened = await chooses(s, file);
    if (opened.refused) return `refused: ${opened.refused}`;
    await waitFor(() => s.b.eval(`!!document.querySelector('[data-clip-editor] input[aria-label="The sound\\'s name"]').value`), `${s.name}'s name for ${file}`, 5000);
    if (name) await setValue(s, `[data-clip-editor] input[aria-label="The sound's name"]`, name);
    const done = await adds(s, count);
    if (done === 'added') await waitFor(async () => !(await s.b.eval(`!!${EDITOR}`)), `${s.name}'s editor closed`, 5000);
    return done;
}

// played waits for a page to receive a sound on the soundboard, from the
// count of packets before, and returns what it received.
async function received(s, before, packets = 25) {
    return waitFor(async () => {
        const now = await board(s);
        return now.packets >= before.packets + packets ? now : null;
    }, `${s.name} receiving the soundboard`, 10000).catch(() => null);
}

// tile plays a sound from an open soundboard.
const tile = (s, id) => click(s, `document.querySelector('[data-sound-tile="${id}"]')`);

try {
    A.b = await launch('chromium', 9561, { media: true, preload: RECORD, hover: true });
    B.b = await launch(which, which === 'chromium' ? 9562 : 9563, { media: which === 'firefox' ? 'pulse' : true, preload: RECORD, hover: true });
    for (const s of [A, B]) {
        await pair(s.b, s);
        await s.b.go(`http://localhost:${s.port}/den/${den}`);
    }
    const tone = '/home/tester/sounds/tone.mp3';
    const chord = wav(`${HOME}/sounds/chord.wav`, 1, [440, 554, 659]);
    // Twelve seconds, silent but for the three from 5 to 8; and eleven
    // minutes.
    const twelve = wav(`${HOME}/sounds/twelve.wav`, 12, [330], -1, [5, 8]);
    const eleven = wav(`${HOME}/sounds/eleven-minutes.wav`, 660, [330]);
    const long = wav(`${HOME}/sounds/two-minutes.wav`, 120, [262, 392]);
    const middle = wav(`${HOME}/sounds/middle.wav`, 1, [440], 2);
    const video = '/home/tester/videos/late-sound.mp4';

    step('both join the call, muted, so their rings light for their sounds alone; with no sounds, bob has no soundboard, and alice\'s opens on adding them');
    await joinLounge(A);
    await joinLounge(B);
    for (const s of [A, B]) {
        await click(s, `document.querySelector('[data-pane=list] button[aria-label=Mute]') || ${button('Mute')}`);
        await waitFor(() => s.b.eval(`!!${button('Unmute')}`), `${s.name} muted`, 5000);
    }
    report(!(await hasBoard(B)), 'a member has no soundboard in a den with no sounds');
    const empty = await openBoard(A);
    const opened = await waitFor(() => A.b.eval(`!!${MANAGE} && !!document.querySelector('[data-add-sound]')`), 'Manage at the soundboard', 5000).catch(() => false);
    report(empty === 'clicked' && opened === true, `alice's soundboard with no sounds opens Manage on adding them: ${empty}, ${opened}`);
    await click(A, `${MANAGE}.querySelector('button[aria-label=Close]')`);
    await waitFor(async () => !(await A.b.eval(`!!${MANAGE}`)), "Manage closed");

    step("Manage, from the den's name: alice adds an MP3 and a WAV, each through the editor");
    const name = await A.b.eval(`${DEN_NAME}?.textContent.trim() || ''`);
    await manageFromName(A.b);
    const general = await waitFor(() => A.b.eval(`${MANAGE}?.querySelector('nav [aria-current=page]')?.textContent.trim() || false`), "Manage from the den's name", 5000).catch(() => false);
    report(name === 'Voice Den' && general === 'General', `the den's name, ${name}, opens its Manage, at ${general}`);
    await soundboardSection(A);
    report(await addSound(A, tone, 'Tone') === 'added', 'alice adds an MP3, which her page prepares');
    report(await addSound(A, chord, 'Chord') === 'added', 'and a WAV');
    const toneSound = await soundNamed(A, 'Tone');
    const chordSound = await soundNamed(A, 'Chord');
    report(Math.abs(toneSound?.duration_ms - 1500) <= 60 && Math.abs(chordSound?.duration_ms - 1000) <= 60,
        `the sounds last what their files did: ${toneSound?.duration_ms} ms and ${chordSound?.duration_ms} ms`);

    // The editor's steps keep their names to themselves.
    {
        step("a recording longer than the den's longest opens in the editor, Add off: a drag and the fields select, and Mute, Cut and Undo do as they say");
        const near = (a, b, by = 60) => Math.abs(a - b) <= by;
        const rows = await A.b.eval(`document.querySelectorAll('[data-manage-sound]').length`);
        const whole = await chooses(A, twelve);
        report(near(whole.length, 12000) && whole.max === 10000 && !whole.add && !whole.selection,
            `twelve seconds open with Add off and nothing selected, the den's longest 10 s: ${q(whole)}`);
        await A.b.shot(`${HOME}/shot-soundboard-${which}-editor.png`);
        const wave = await rect(A, '[data-clip-editor] canvas[data-clip-wave]');
        const y = (wave.top + wave.bottom) / 2;
        const across = wave.right - wave.left;
        await A.b.drag(wave.left + across * 0.25, y, wave.left + across * 0.75, y);
        const dragged = await until(A, 'a selection by a drag', (e) => !!e.selection);
        // The waveform starts with the whole recording across it.
        report(dragged.selection && near(dragged.selection[0], 3000, 600) && near(dragged.selection[1], 9000, 600),
            `a drag across the waveform's middle half selects its middle six seconds or so: ${q(dragged.selection)}`);
        const typed = await selects(A, 5, 8);
        report(typed.selection?.[0] === 5000 && typed.selection?.[1] === 8000, `the fields set the selection to the second: ${q(typed.selection)}`);
        await act(A, 'mute');
        const muted = await editor(A);
        await act(A, 'undo');
        await selects(A, 0, 2);
        await act(A, 'cut');
        const cut = await until(A, 'two seconds cut', (e) => near(e.length, 10000));
        await act(A, 'undo');
        const uncut = await until(A, 'the cut undone', (e) => near(e.length, 12000));
        report(near(muted.length, 12000) && near(cut.length, 10000) && cut.add && near(uncut.length, 12000) && !uncut.add,
            `Mute leaves the length (${muted.length} ms); Cut takes two seconds off, which fits the den and turns Add on (${cut.length} ms, ${cut.add}); Undo puts them back, Add off again (${uncut.length} ms, ${uncut.add})`);

        step('she keeps its three seconds of sound, turns the first of them down, plays them, and adds them');
        await selects(A, 5, 8);
        await act(A, 'keep');
        const keptClip = await until(A, 'the three seconds kept', (e) => near(e.length, 3000));
        await selects(A, 0, 1);
        await setValue(A, '[data-clip-editor] input[data-clip-volume]', await A.b.eval(`document.querySelector('[data-clip-editor] input[data-clip-volume]').min`));
        await A.b.eval(`document.querySelector('[data-clip-editor] input[data-clip-volume]').dispatchEvent(new Event('change', { bubbles: true })), true`);
        const quieter = await editor(A);
        const played = await act(A, 'play');
        await sleep(500);
        const playing = await said(A);
        await act(A, 'play');
        report(near(keptClip.length, 3000) && keptClip.add && near(quieter.length, 3000) && played === 'clicked' && !playing,
            `Keep leaves the three seconds (${keptClip.length} ms), a volume changes no length (${quieter.length} ms), and Play plays them: ${played}${playing ? `, ${playing}` : ''}`);
        await setValue(A, `[data-clip-editor] input[aria-label="The sound's name"]`, 'Clip');
        const clipped = await adds(A, rows);
        const clip = await soundNamed(A, 'Clip');
        // Its first second was turned all the way down, and the rest sounds.
        const levels = clip ? JSON.parse(await A.b.eval(`(async () => {
            const data = await (await fetch('/api/dens/${den}/files/${clip.file_id}')).arrayBuffer();
            const d = await new OfflineAudioContext(1, 1, 48000).decodeAudioData(data);
            const x = d.getChannelData(0);
            const rms = (from, to) => Math.sqrt(x.subarray(from * 48000, to * 48000).reduce((s, v) => s + v * v, 0) / ((to - from) * 48000));
            return JSON.stringify({ first: rms(0.1, 0.9), rest: rms(1.1, 2.9) });
        })()`)) : null;
        report(clipped === 'added' && near(clip?.duration_ms, 3000) && levels?.rest > 0.01 && levels.first < levels.rest / 2,
            `the den has Clip, three seconds long, its first second quieter than the rest: ${clipped}, ${clip?.duration_ms} ms, ${q(levels)}`);

        step('the same recording kept to a silent part is refused, and one over ten minutes never opens');
        await chooses(A, twelve);
        await selects(A, 0, 3);
        await act(A, 'keep');
        await until(A, 'three silent seconds kept', (e) => near(e.length, 3000));
        const silent = await adds(A, rows + 1);
        report(/silent/i.test(silent), `three seconds of its silence are refused: ${silent}`);
        await act(A, 'cancel');
        const canceled = await waitFor(async () => !(await A.b.eval(`!!${EDITOR}`)), 'the editor closed by Cancel', 5000).catch(() => false);
        // Manage hears Escape too, and closes: the editor hears it first.
        await chooses(A, twelve);
        await A.b.key('Escape');
        const escaped = await waitFor(async () => !(await A.b.eval(`!!${EDITOR}`)), 'the editor closed by Escape', 5000).catch(() => false);
        const stays = await A.b.eval(`!!document.querySelector('[data-add-sound]')`);
        report(escaped === true && stays, `Escape closes the editor (${escaped}) and leaves Manage open (${stays})`);
        const tooLong = await chooses(A, eleven);
        report(canceled === true && /10 minutes/.test(tooLong.refused || ''), `Cancel closes the editor (${canceled}), and eleven minutes are refused: ${q(tooLong)}`);
        if (await A.b.eval(`!!${EDITOR}`)) await act(A, 'cancel');
        lib('api', 'alice', 'DELETE', `/api/dens/${den}/soundboard/${clip?.id}`);
        await waitFor(async () => !(await soundNamed(A, 'Clip')), 'Clip deleted', 10000).catch(() => {});

        step('at 390 pixels the editor is a sheet with every control within the screen');
        // Manage lists its sections as pages at this width, so the section
        // is opened again, there and back, where it's the list that shows:
        // a section open as the width changes stays, drawn a moment later.
        const section = async () => {
            const there = `!!document.querySelector('[data-add-sound]')`;
            const listed = `[...document.querySelectorAll('[role=dialog] nav button')].some((x) => x.textContent.trim() === 'Soundboard')`;
            await waitFor(() => A.b.eval(`${there} || ${listed}`), "alice's Soundboard section, or Manage's list");
            if (!(await A.b.eval(there))) await soundboardSection(A);
        };
        await A.b.cdp('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
        await waitFor(() => A.b.eval(`window.innerWidth <= 400`), "a phone's width");
        await section();
        const sheet = await chooses(A, twelve);
        await sleep(500);
        const phone = JSON.parse(await A.b.eval(`(() => {
            const past = [...${EDITOR}.querySelectorAll('button, input, canvas')].filter((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && (r.left < -1 || r.right > window.innerWidth + 1); });
            return JSON.stringify({ wide: window.innerWidth, scroll: document.documentElement.scrollWidth, past: past.map((el) => el.getAttribute('data-clip-action') || el.getAttribute('aria-label') || el.tagName) });
        })()`));
        await A.b.shot(`${HOME}/shot-soundboard-${which}-editor-phone.png`);
        await act(A, 'cancel');
        await A.b.cdp('Emulation.clearDeviceMetricsOverride');
        await waitFor(() => A.b.eval(`window.innerWidth > 400`), "the desktop's width again");
        await section();
        report(near(sheet.length, 12000) && phone.past.length === 0 && phone.scroll <= phone.wide + 1, `the editor opens there and keeps every control within the screen: ${q(sheet)}, ${q(phone)}`);
    }

    step('alice raises the longest to 130 seconds, and makes bob a moderator, who adds a video\'s sound and two minutes');
    // The soundboard's limits are in its own section, open here.
    await waitFor(() => A.b.eval(`!!document.querySelector('[data-limits-soundboard]')`), "the soundboard's limits");
    await setValue(A, '[data-limits-soundboard] input[type=number][max="300"]', 130);
    await click(A, button('Save changes'));
    const saved = await waitFor(async () => (await state(A)).sound_limits?.longest === 130, 'the longest raised', 10000).catch(() => false);
    report(saved === true, "the owner raises the longest sound in the soundboard's limits");
    await click(A, `${MANAGE}.querySelector('button[aria-label=Close]')`);
    lib('api', 'alice', 'PUT', `/api/dens/${den}/members/${bobID}/role`, '{"role":"moderator"}');
    await waitFor(() => hasBoard(B), "bob's soundboard", 15000);
    await manageFromName(B.b);
    await soundboardSection(B);
    report(await addSound(B, video, '') === 'added', `bob adds a video's sound, which his ${which} prepares`);
    report(await addSound(B, long, 'Long') === 'added', 'and one of two minutes');
    const videoSound = await soundNamed(B, 'late-sound');
    const longSound = await soundNamed(B, 'Long');
    report(videoSound && Math.abs(longSound?.duration_ms - 120000) <= 100, `the video's sound is ${videoSound?.duration_ms} ms, and the long one ${longSound?.duration_ms} ms`);
    // A film's 5.1 keeps its dialogue in the middle: a tone in the centre
    // alone comes out in both sides alike.
    report(await addSound(B, middle, 'Middle') === 'added', `and a 5.1 WAV, which his ${which} folds into two`);
    const middleSound = await soundNamed(B, 'Middle');
    const sides = JSON.parse(await B.b.eval(`(async () => {
        const data = await (await fetch('/api/dens/${den}/files/${middleSound?.file_id}')).arrayBuffer();
        const d = await new OfflineAudioContext(1, 1, 48000).decodeAudioData(data);
        const rms = (c) => Math.sqrt(d.getChannelData(c).reduce((s, x) => s + x * x, 0) / d.length);
        return JSON.stringify({ channels: d.numberOfChannels, left: rms(0), right: d.numberOfChannels > 1 ? rms(1) : 0 });
    })()`));
    report(sides.channels === 2 && sides.left > 0.01 && Math.abs(sides.left - sides.right) <= sides.left * 0.05,
        `its centre comes out in both sides alike: ${JSON.stringify(sides)}`);
    lib('api', 'bob', 'DELETE', `/api/dens/${den}/soundboard/${middleSound?.id}`);
    await click(B, `${MANAGE}.querySelector('button[aria-label=Close]')`);
    await waitFor(async () => !(await B.b.eval(`!!${MANAGE}`)), "bob's Manage closed");

    step("bob plays a sound from the call's block; alice receives it and lights his ring");
    await openBoard(B);
    await waitFor(() => B.b.eval(`!!document.querySelector('[data-soundboard=block] [data-sound-tile]')`), "bob's soundboard");
    const at = await rect(B, '[data-pane-foot] [data-soundboard-button=block]');
    const popup = await rect(B, '[data-soundboard=block]');
    report(popup.bottom <= at.top && Math.abs(popup.left - at.left) <= 8 && popup.left >= 0, `it opens up and to the right of its button in the block's row: ${JSON.stringify({ at, popup })}`);
    const tiles = await B.b.eval(`[...document.querySelectorAll('[data-soundboard=block] [data-sound-tile]')].map((t) => t.querySelector('span').textContent).join('|')`);
    report(tiles === 'Chord|late-sound|Long|Tone', `its tiles are the den's sounds by name: ${tiles}`);
    await setValue(B, '[data-soundboard=block] input[type=search]', 'TO');
    const found = await B.b.eval(`[...document.querySelectorAll('[data-soundboard=block] [data-sound-tile]')].map((t) => t.querySelector('span').textContent).join('|')`);
    report(found === 'Tone', `a search finds names in any case: ${found}`);
    let before = await board(A);
    await tile(B, toneSound.id);
    const lit = await waitFor(() => ring(A, 'Bob'), "bob's ring at alice's", 5000).catch(() => false);
    const waiting = await waitFor(() => B.b.eval(`document.querySelector('[data-board-why]')?.textContent || false`), "bob's tiles waiting", 3000).catch(() => '');
    const got = await received(A, before);
    report(lit === true && got && got.energy > before.energy, `alice receives the soundboard playing, by its stats and level, and lights bob's ring: ${JSON.stringify({ before, got })}`);
    report(waiting === 'A sound is playing.' && await B.b.eval(`document.querySelector('[data-sound-tile]').disabled`), `bob's tiles wait while it plays: ${waiting}`);
    const out = await waitFor(async () => !(await ring(A, 'Bob')), 'the ring out', 5000).catch(() => false);
    const wait = await waitFor(async () => /^Wait \d s/.test(await B.b.eval(`document.querySelector('[data-board-why]')?.textContent || ''`)), "bob's wait", 3000).catch(() => false);
    report(out === true && wait === true, `the ring goes out as it ends, and bob waits after his sound: ${out}, ${wait}`);
    const free = await waitFor(async () => !(await B.b.eval(`!!document.querySelector('[data-board-why]')`)), "bob's wait over", 8000).catch(() => false);
    report(free === true, "bob's wait passes");

    step("the popup is framed, and staff's cog opens the sounds in Manage; deafened, bob's tiles wait, and alice's sound lights no ring for him");
    const frame = await B.b.eval(`getComputedStyle(document.querySelector('[data-soundboard=block]')).borderTopWidth`);
    await click(B, `document.querySelector('[data-soundboard=block] button[aria-label="Manage sounds"]')`);
    const managed = await waitFor(() => B.b.eval(`!!${MANAGE}?.querySelector('[data-add-sound]')`), "Manage's Soundboard from the cog", 5000).catch(() => false);
    report(frame !== '0px' && managed === true, `the popup is framed (${frame}), and bob's cog beside its search opens Manage's Soundboard`);
    await click(B, `${MANAGE}.querySelector('button[aria-label=Close]')`);
    await waitFor(async () => !(await B.b.eval(`!!${MANAGE}`)), "bob's Manage closed");
    await openBoard(B);
    await waitFor(() => B.b.eval(`!!document.querySelector('[data-soundboard=block] [data-sound-tile]')`), "bob's soundboard again");
    await click(B, `document.querySelector('button[aria-label=Deafen]')`);
    const deaf = await waitFor(() => B.b.eval(`document.querySelector('[data-board-why]')?.textContent || false`), "bob's tiles while deafened", 3000).catch(() => '');
    report(deaf === 'Undeafen to play sounds.' && await B.b.eval(`document.querySelector('[data-sound-tile]').disabled`), `deafened, bob's tiles wait: ${deaf}`);
    await openBoard(A);
    await waitFor(() => A.b.eval(`!!document.querySelector('[data-soundboard=block] [data-sound-tile]')`), "alice's soundboard");
    before = await board(B);
    await tile(A, toneSound.id);
    const heard = await received(B, before);
    const herOwn = await ring(A, 'Alice');
    let rang = false;
    for (let i = 0; i < 4 && !rang; i++) {
        rang = await ring(B, 'Alice');
        await sleep(200);
    }
    report(heard && herOwn && !rang, `bob's page, deafened, receives alice's sound but lights no ring, as hers does: ${JSON.stringify({ heard: !!heard, herOwn, rang })}`);
    // Voice's switch has his page light the rings while he's deafened, at
    // once, in the call he's in; off again, none.
    const SWITCH = `document.getElementById('rings-deafened')`;
    const flip = async () => {
        await openSettings(B.b, 'Voice');
        await waitFor(() => B.b.eval(`!!${SWITCH}`), "bob's Voice settings");
        await B.b.eval(`${SWITCH}.click(), true`);
        const on = await B.b.eval(`JSON.parse(localStorage.getItem('DENS_VOICE')).ringsDeafened`);
        await closeSettings(B.b);
        return on;
    };
    const sounds = async () => {
        // Alice's wait between sounds passes first.
        await sleep(6000);
        await tile(A, toneSound.id);
        for (let i = 0; i < 15; i++) {
            if (await ring(B, 'Alice')) return true;
            await sleep(200);
        }
        return false;
    };
    const turnedOn = await flip();
    const ringsOn = await sounds();
    const turnedOff = await flip();
    const ringsOff = await sounds();
    report(turnedOn === true && ringsOn && turnedOff === false && !ringsOff,
        `with Show who's talking while deafened on, bob's page, deafened, lights alice's ring as her sound plays, and off again lights none: ${JSON.stringify({ turnedOn, ringsOn, turnedOff, ringsOff })}`);
    await closeBoard(A);
    // The settings' Escape closed bob's soundboard with them.
    await openBoard(B);
    await waitFor(() => B.b.eval(`!!document.querySelector('[data-soundboard=block] [data-sound-tile]')`), "bob's soundboard once more");
    await click(B, `document.querySelector('button[aria-label=Undeafen]')`);
    // Alice's wait passes before the two ask at once.
    await sleep(6000);

    step('alice and bob ask for sounds at once: one plays, and the den refuses the other');
    await setValue(B, '[data-soundboard=block] input[type=search]', '');
    await openBoard(A);
    await waitFor(() => A.b.eval(`!!document.querySelector('[data-soundboard=block] [data-sound-tile]')`), "alice's soundboard");
    // Each page refuses a tap itself once it hears another's sound play,
    // so the two may need a few goes to reach the den together.
    let race = null;
    for (let go = 0; go < 3 && !race?.refused; go++) {
        if (go) await sleep(7000);
        const clicks = await Promise.all([tile(A, chordSound.id), tile(B, chordSound.id)]);
        const notices = await waitFor(async () => {
            const a = await A.b.eval(`document.querySelector('[data-board-notice]')?.textContent || ''`);
            const b = await B.b.eval(`document.querySelector('[data-board-notice]')?.textContent || ''`);
            return a || b ? [a, b] : null;
        }, 'a refusal', 4000).catch(() => null);
        race = { go, clicks, notices, refused: notices?.filter((x) => x === 'A sound is playing already.').length === 1 };
    }
    report(race.refused, `one of them hears the den refuse: ${JSON.stringify(race)}`);
    await closeBoard(A);
    await sleep(6000);

    step("in the DMs place, bob plays one from the foot's block, up and to the right of its button");
    await openDMs(B.b, den);
    await waitFor(() => B.b.eval(`!!document.querySelector('[data-dms-list]') && !!${BOARD_KEY}`), "the DMs place's block");
    await closeBoard(B);
    await waitFor(async () => !(await boardOpen(B)), 'the soundboard closed', 5000);
    await openBoard(B);
    await waitFor(() => B.b.eval(`!!document.querySelector('[data-soundboard=block] [data-sound-tile]')`), "the DMs list's soundboard");
    const dmsAt = await rect(B, '[data-pane-foot] [data-soundboard-button=block]');
    const dmsPopup = await rect(B, '[data-pane-foot] [data-soundboard=block]');
    const dmsPath = await B.b.eval(`location.pathname`);
    report(dmsPath === '/' && !!dmsAt && !!dmsPopup && dmsPopup.bottom <= dmsAt.top && Math.abs(dmsPopup.left - dmsAt.left) <= 8,
        `at ${dmsPath} it opens up and to the right of its button in the block's row: ${JSON.stringify({ dmsAt, dmsPopup })}`);
    before = await board(A);
    await tile(B, chordSound.id);
    report(await received(A, before), "alice receives the sound bob plays from the DMs place's block");
    await B.b.close();

    step("at 390 pixels, bob plays one from the phone's bar, as a sheet, beside its mute");
    B.b = await launch(which, which === 'chromium' ? 9562 : 9563, { media: which === 'firefox' ? 'pulse' : true, preload: RECORD, hover: true, size: [390, 844] });
    // A narrow window with a mouse, as the phone check's: Firefox keeps a
    // window at least 500 wide, so its viewport goes to 390 through BiDi.
    if (which === 'chromium') await B.b.cdp('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: false });
    else await B.b.bidi('browsingContext.setViewport', { context: B.b.context, viewport: { width: 390, height: 844 } });
    await pair(B.b, B);
    await B.b.go(`http://localhost:${B.port}/den/${den}`);
    await joinLounge(B);
    // The join opened the call's pane; the bar shows over a text channel.
    await backFromPane(B.b, 'bob');
    await B.b.eval(`document.querySelector('[data-pane=chan]')?.scrollIntoView(), true`);
    await waitFor(() => B.b.eval(`!!document.querySelector('[data-call-bar]')`), "the call's bar");
    const bar = await B.b.eval(`[...document.querySelector('[data-call-bar]').querySelectorAll('button')].map((b) => b.getAttribute('aria-label') || '').join('|')`);
    report(bar === 'Soundboard|Mute|Deafen|Leave the call' || bar.endsWith('Soundboard|Mute|Deafen|Leave the call'), `the bar holds the soundboard, mute, deafen and leave: ${bar}`);
    await click(B, `document.querySelector('[data-call-bar] button[aria-label=Mute]')`);
    const muted = await waitFor(() => B.b.eval(`document.querySelector('[data-call-bar] button[aria-label=Unmute]')?.getAttribute('aria-pressed') === 'true'`), "bob muted from the bar", 3000).catch(() => false);
    await click(B, `document.querySelector('[data-call-bar] button[aria-label=Unmute]')`);
    report(muted === true, 'the bar mutes, and unmutes');
    await sleep(6000);
    await click(B, `document.querySelector('[data-call-bar] [data-soundboard-button=bar]')`);
    const sheet = await waitFor(() => B.b.eval(`!!document.querySelector('[data-sheet] [data-sound-tile]')`), 'the soundboard\'s sheet', 5000).catch(() => false);
    before = await board(A);
    await tile(B, toneSound.id);
    report(sheet === true && await received(A, before), "the bar's soundboard is a sheet, and alice receives what bob plays from it");
    await B.b.eval(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })), true`);

    step("bob joins partway through alice's long sound, receives the rest, which ends as she leaves");
    await sleep(6000);
    await leave(B);
    await openBoard(A);
    await waitFor(() => A.b.eval(`!!document.querySelector('[data-soundboard=block] [data-sound-tile]')`), "alice's soundboard");
    await tile(A, longSound.id);
    await sleep(3000);
    await joinLounge(B);
    before = await board(B);
    const rest = await received(B, before, 100);
    const hers = await waitFor(() => ring(B, 'Alice'), "alice's ring at bob's", 5000).catch(() => false);
    report(rest && hers === true, `bob, joining partway, receives the rest and lights alice's ring: ${JSON.stringify(rest)}`);

    step("bob's slider at 0 mutes it");
    await backFromPane(B.b, 'bob');
    await B.b.eval(`document.querySelector('[data-pane=chan]')?.scrollIntoView(), true`);
    await waitFor(() => B.b.eval(`!!document.querySelector('[data-call-bar] [data-soundboard-button=bar]')`), "bob's bar", 5000);
    await click(B, `document.querySelector('[data-call-bar] [data-soundboard-button=bar]')`);
    await waitFor(() => B.b.eval(`!!document.querySelector('[data-sheet] [data-board-volume]')`), "bob's sheet");
    await setValue(B, '[data-sheet] [data-board-volume]', 0);
    const silent = await waitFor(async () => (await board(B)).volume === 0, "the soundboard muted", 3000).catch(() => false);
    report(silent === true, `bob's soundboard at 0 plays nothing: ${JSON.stringify(await board(B))}`);
    await setValue(B, '[data-sheet] [data-board-volume]', 100);
    report((await board(B)).volume === 1, 'and back at 100 plays it whole');
    await B.b.eval(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })), true`);
    before = await board(B);
    await leave(A);
    const ended = await waitFor(async () => !(await ring(B, 'Alice')), "alice's ring out", 5000).catch(() => false);
    await sleep(1000);
    const after = await board(B);
    await sleep(1000);
    const later = await board(B);
    report(ended === true && later.packets - after.packets <= 2, `the long sound ends as alice leaves: ${JSON.stringify({ before, after, later })}`);
} catch (e) {
    c.fail(e);
}
for (const s of [A, B]) await s.b?.close().catch(() => {});
c.finish();

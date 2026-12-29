// The blocking check, in the browser named, on bob's page, who blocks carol,
// a member of both his dens and one person to him: Block… on her card, whose
// dialog says it goes for every den; then the member list, the @ list, who's
// typing, her channel messages a line a run, a reply's quote, her DMs out of
// the lists and the switcher, and its address offering Unblock; her
// notification showing taken back, and nothing of hers since notifying or
// counting; Show, until he leaves the channel, and a quote's jump opening her
// run; the Blocked section at each den; a call, where his browser's sound,
// recorded as it plays, holds nothing of her voice or her soundboard sound,
// and holds her again, at the volume he had, once her menu there unblocks
// her, and then her sound alone, with her muted; and Unblock from the
// section, with what she sent meanwhile.
//
//   run.sh blocking chromium|firefox
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { BOB, CAROL, HOME, checks, closeSettings, launch, lib, menuRow, openDMs, openYours, pair, waitFor } from './browsers.mjs';

const which = process.argv[2] || 'chromium';
const { DEN: den, SECOND_DEN: second, LOUNGE: lounge, GENERAL: general, RANDOM_ID: random, DM: dm, SECOND_DM: secondDM, THEIRS: theirs, CAROL_ID: carol, CAROL_SECOND: carolSecond } = process.env;
const c = checks();
const may = (p) => p.catch(() => null);

// Each notification the page shows, and whether it was closed.
const RECORD = `() => {
    const Real = window.Notification;
    if (typeof Real !== 'function') return;
    window.notes = [];
    window.Notification = class extends Real {
        constructor(title, opts) { super(title, opts); this.shut = false; window.notes.push(this); }
        close() { this.shut = true; super.close(); }
    };
}`;
// A browser's sound goes to the sink PULSE_SINK names as it starts.
process.env.PULSE_SINK = 'ears';
const b = await launch(which, 9350, { media: which === 'firefox' ? 'pulse' : true, preload: RECORD, prefs: { 'permissions.default.desktop-notification': 1 } });
process.env.PULSE_SINK = 'elsewhere';
const hers = await launch('chromium', 9351, { media: true });

const read = async (x) => JSON.parse(await b.eval(`JSON.stringify(${x})`));
const shot = (name) => b.shot(`${HOME}/shot-blocking-${which}-${name}.png`).catch((e) => console.log('shot', e.message));
const press = async (x, what, on = b) => {
    await waitFor(() => on.eval(`!!${x}`), what);
    await on.eval(`${x}.click(), true`, true);
};
const go = async (path, what = path) => {
    await b.go(`http://localhost:${BOB.port}${path}`);
    await waitFor(() => b.eval(`!!document.querySelector('[data-rail]')`), what);
};
const openChannel = async (id) => {
    await go(`/den/${den}/${id}`);
    await waitFor(() => b.eval(`!!document.querySelector('[data-message-pane] textarea')`), 'the channel');
};
const button = (root, text) => `[...(${root}?.querySelectorAll('button') || [])].find((x) => x.textContent.trim() === ${JSON.stringify(text)})`;
const SCROLLER = `document.querySelector('[data-message-pane] [data-scroller]')`;
const CARD = `document.querySelector('[role=dialog][aria-label="Profile"]')`;
const BLOCK = `document.querySelector('[data-block-dialog]') || document.querySelector('[role=dialog][aria-label="Block @carol?"]')`;
const blockedAt = (d) => (JSON.parse(lib('api', 'bob', 'GET', `/api/dens/${d}/state`)).blocked || []).join();
const runs = () => read(`[...document.querySelectorAll('[data-hidden-run] > span')].map((e) => e.textContent)`);
const shows = (text) => b.eval(`!!${SCROLLER}?.innerText.includes(${JSON.stringify(text)})`);
const notes = () => read(`(window.notes || []).map((n) => ({ text: n.title + ' ' + n.body, shut: n.shut }))`);
const MEMBERS = `document.querySelector('nav[aria-label=Members]')`;
const members = async () => {
    if (!(await b.eval(`!!${MEMBERS}`))) await press(`document.querySelector('header button[aria-label=Members]')`, 'Members');
    await waitFor(() => b.eval(`/Alice/.test(${MEMBERS}?.innerText || '')`), 'the member list');
    return b.eval(`${MEMBERS}.innerText.replace(/\\s+/g, ' ')`);
};
const CALL = `[...document.querySelectorAll('ul[aria-label="In the call"] li')].find((li) => li.textContent.includes('Carol'))`;

// hears records what bob's browser plays for some seconds, and gives the
// loudest tenth of a second of it, in dB of full scale.
const hears = (ms = 7000) => new Promise((resolve, reject) => {
    const rec = spawn('parec', ['-d', 'ears.monitor', '--raw', '--format=s16le', '--rate=8000', '--channels=1']);
    const got = [];
    rec.stdout.on('data', (d) => got.push(d));
    rec.on('error', reject);
    rec.on('exit', () => {
        const all = Buffer.concat(got);
        let loudest = 0;
        for (let at = 0; at + 1600 <= all.length; at += 1600) {
            let sum = 0;
            for (let i = 0; i < 1600; i += 2) sum += (all.readInt16LE(at + i) / 32768) ** 2;
            loudest = Math.max(loudest, Math.sqrt(sum / 800));
        }
        resolve({ db: Math.round(20 * Math.log10(Math.max(loudest, 1e-5))), seconds: Math.round(all.length / 16000) });
    });
    setTimeout(() => rec.kill('SIGTERM'), ms);
});

// ringing listens as hears does, and says too whether her row or her tile
// was ever lit meanwhile.
const ringing = async () => {
    await b.eval(`(window.lit = false, clearInterval(window.litting), window.litting = setInterval(() => {
        window.lit ||= !!${CALL}?.querySelector('.ring-success') || !!document.querySelector('[data-call-tile="${carol}"][data-talking]');
    }, 50), true)`);
    const heard = await hears();
    return { ...heard, lit: await b.eval('window.lit') };
};

try {
    await pair(b, BOB);
    if (which === 'chromium') await b.cdp('Browser.grantPermissions', { permissions: ['notifications'], origin: `http://localhost:${BOB.port}` }, null);
    lib('api', 'bob', 'POST', '/api/settings', JSON.stringify({ notifications: { mentions: true, dms: true } }));

    // Before: a mention of hers shows while he's elsewhere.
    await openChannel(general);
    c.report((await runs()).length === 0 && (await shows('carol says two')) && /Carol/.test(await members()), 'before, her messages show and the member list has her');
    await openChannel(random);
    const howMany = (await notes()).length;
    lib('send', 'carol', general, '@bob carol calls');
    const showing = await may(waitFor(async () => (await notes()).slice(howMany).find((n) => /carol calls/.test(n.text) && !n.shut), 'her mention notifying', 10000));

    // Block…, from her card.
    await members();
    await press(`[...${MEMBERS}.querySelectorAll('button')].find((x) => x.textContent.includes('Carol'))`, 'carol in the list');
    await press(`${CARD}?.querySelector('[data-profile-more]')`, "the card's ⋯");
    await waitFor(() => b.eval(`!!${menuRow('block')}`), 'Block…');
    await shot('card-menu');
    await press(menuRow('block'), 'Block…');
    await waitFor(() => b.eval(`!!(${BLOCK})`), 'the dialog');
    const said = await b.eval(`(${BLOCK}).innerText.replace(/\\s+/g, ' ')`);
    await shot('dialog');
    await press(button(`(${BLOCK})`, 'Block'), 'Block');
    const both = await may(waitFor(async () => !(await b.eval(`!!(${BLOCK})`)) && blockedAt(den) === carol && blockedAt(second) === carolSecond, 'both dens', 10000));
    c.report(both && /Block @carol\?/.test(said) && /every den you linked them in/.test(said) && /aren't told/.test(said), `Block… on her card asks first, and blocks her in both dens (${both}): ${said}`);
    const back = await may(waitFor(async () => (await notes()).slice(howMany).every((n) => n.shut), 'the notification taken back', 5000));
    c.report(!!showing && back, `her mention, showing before (${showing?.text}), is taken back (${back})`);

    // What's left of her in the den.
    const list = await members();
    c.report(/Alice/.test(list) && !/Carol/.test(list), `the member list leaves her out: ${list}`);
    await openChannel(general);
    await waitFor(async () => (await runs()).length > 0, 'her runs');
    const lines = await runs();
    const quote = await b.eval(`document.querySelector('[data-quote-hidden]')?.innerText.trim() || ''`);
    c.report(lines.join('|') === '2 hidden messages|1 hidden message|1 hidden message' && !(await shows('carol says')) && quote === 'Hidden message',
        `her messages are a line a run (${lines.join(', ')}), and a reply to one quotes "${quote}"`);
    await shot('channel');
    await b.eval(`document.querySelector('[data-message-pane] textarea').focus(), true`);
    await b.type('@');
    await waitFor(() => b.eval(`!!document.querySelector('[data-completions]')`), 'the @ list', 5000);
    const offered = await b.eval(`document.querySelector('[data-completions]').innerText.replace(/\\s+/g, ' ')`);
    await b.eval(`(() => { const t = document.querySelector('[data-message-pane] textarea'); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(t, ''); t.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
    c.report(/alice/i.test(offered) && !/carol/i.test(offered), `the @ list leaves her out: ${offered}`);

    // Show, and a jump.
    await press(button(`document.querySelector('[data-hidden-run]')`, 'Show'), 'Show');
    const shown = await may(waitFor(async () => (await shows('carol says one')) && (await shows('carol says two')) && (await runs()).length === 2, 'the run shown', 5000));
    await shot('shown');
    await press(`document.querySelector('[data-channel-row="${random}"] :is(a, button)')`, 'random');
    await waitFor(() => b.eval(`location.pathname.endsWith('/${random}')`), 'random open');
    await press(`document.querySelector('[data-channel-row="${general}"] :is(a, button)')`, 'general');
    const again = await may(waitFor(async () => (await runs()).length === 3 && !(await shows('carol says')), 'hidden again', 5000));
    c.report(shown && again, `Show brings a run back (${shown}), until the channel is left (${again})`);
    await press(`document.querySelector('[data-quote-hidden]')`, 'the quote');
    const jumped = await may(waitFor(() => b.eval(`(() => { const e = document.querySelector('[data-id="${theirs}"]'); if (!e) return false; const r = e.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight && e.innerText.includes('carol says two'); })()`), 'the message', 5000));
    c.report(jumped, `a quote's jump opens her run at the message (${jumped})`);

    // Her DMs, and what she sends since.
    await openChannel(random);
    const before = (await notes()).length;
    lib('send', 'carol', dm, 'carol sent this meanwhile');
    const late = lib('send', 'carol', general, '@bob carol calls again').trim();
    await waitFor(async () => JSON.stringify(JSON.parse(lib('api', 'bob', 'GET', `/api/dens/${den}/channels/${general}/messages`))).includes(late), "her message on bob's install");
    await sleep(3000);
    const marks = await read(`({ dms: document.querySelector('[data-rail-dms]').getAttribute('aria-label'), tiles: [...document.querySelectorAll('[data-rail] .badge-error')].map((e) => e.textContent), title: document.title })`);
    const since = (await notes()).slice(before);
    c.report(since.length === 0 && marks.dms === 'Direct messages' && marks.tiles.length === 0, `her DM and her mention since notify nothing (${since.length}) and count nowhere: ${JSON.stringify(marks)}`);
    await openDMs(b, den);
    await sleep(800);
    const rows = await read(`[...document.querySelectorAll('[data-dms-row]')].map((r) => r.dataset.dmsThreads || r.dataset.dmsRow)`);
    await b.eval('document.body.focus(), true');
    await b.chord(['Control'], 'k');
    await waitFor(() => b.eval(`!!document.querySelector('[role=dialog][data-switcher] input')`), 'the switcher');
    await b.type('carol');
    await sleep(600);
    const found = await b.eval(`document.querySelector('[role=dialog][data-switcher]').innerText.replace(/\\s+/g, ' ')`);
    await shot('switcher');
    await b.key('Escape');
    c.report(rows.length === 0 && !/@carol|Carol/.test(found), `her DMs are in neither the list (${rows.join()}) nor the switcher (${found})`);
    const stands = [];
    for (const [d, at] of [[den, dm], [second, secondDM]]) {
        await go(`/den/${d}/${at}`);
        stands.push(await may(waitFor(() => b.eval(`/You blocked @carol/.test(document.querySelector('[data-dm-blocked]')?.innerText || '') && !!document.querySelector('[data-dm-blocked] [data-unblock]')`), 'the DM', 8000)));
    }
    await shot('dm');
    c.report(stands.every(Boolean), `her DM's address at each den says she's blocked, with Unblock (${stands})`);

    // The sections.
    const listed = [];
    for (const [d, id] of [[den, carol], [second, carolSecond]]) {
        await go(`/den/${d}`);
        await openYours(b, BOB.port, d, 'Blocked');
        listed.push(await may(waitFor(() => b.eval(`!!document.querySelector('[data-blocked-list] [data-unblock="${id}"]') && document.querySelector('[data-blocked-list]').innerText.replace(/\\s+/g, ' ')`), 'the list', 8000)));
        await shot(`section-${listed.length}`);
        await closeSettings(b);
    }
    c.report(listed.every((x) => /@carol/.test(x || '')), `Blocked lists her at each den: ${listed.join(' | ')}`);

    // The call: unblocked for the measure of her at half her volume.
    lib('api', 'bob', 'PUT', `/api/dens/${den}/members/${carol}/blocked`, '{"on":false}');
    await pair(hers, CAROL);
    await hers.go(`http://localhost:${CAROL.port}/den/${den}`);
    // Who's typing, first: there, gone as he blocks her, and there again as
    // he unblocks her, so what she typed blocked did reach his Dens.
    const setBlocked = (on) => lib('api', 'bob', 'PUT', `/api/dens/${den}/members/${carol}/blocked`, JSON.stringify({ on }));
    const typing = () => b.eval(`[...document.querySelectorAll('[aria-live=polite]')].some((e) => /Carol.*typing/.test(e.textContent))`);
    const types = async (text) => {
        await hers.eval(`document.querySelector('[data-message-pane] textarea').focus(), true`);
        await hers.type(text);
    };
    await openChannel(general);
    await hers.go(`http://localhost:${CAROL.port}/den/${den}/${general}`);
    await waitFor(() => hers.eval(`!!document.querySelector('[data-message-pane] textarea')`), "carol's general");
    await types('a');
    const typed = await may(waitFor(typing, 'carol typing', 8000));
    setBlocked(true);
    const stopped = await may(waitFor(async () => !(await typing()), 'the line gone', 1500));
    let slipped = false;
    for (let i = 0; i < 12; i++) {
        await types('b');
        await sleep(400);
        slipped ||= await typing();
    }
    setBlocked(false);
    const resumed = await may(waitFor(typing, 'carol typing again', 2500));
    c.report(typed && stopped && !slipped && resumed, `who's typing names her before (${typed}), not while she's blocked (gone ${stopped}, back meanwhile ${slipped}), and again after (${resumed})`);
    await go(`/den/${den}`);
    for (const [on, who] of [[hers, 'carol'], [b, 'bob']]) {
        await press(`document.querySelector('[data-channel-row="${lounge}"] button')`, `${who}'s Lounge`, on);
        await waitFor(() => on.eval(`!!document.querySelector('[data-call-state="connected"]')`), `${who} in the call`, 40000);
    }
    await waitFor(() => b.eval(`!!${CALL}`), 'carol in his call');
    const options = `document.querySelector('button[aria-label="Options for Carol in the call"]')`;
    const SLIDER = `document.querySelector('input[aria-label="Volume for Carol"]')`;
    const kept = () => b.eval(`localStorage.getItem('DENS_VOLUMES')`);
    await press(options, "carol's menu");
    await waitFor(() => b.eval(`!!${SLIDER}`), 'her volume');
    await b.eval(`(${SLIDER}.value = '50', ${SLIDER}.dispatchEvent(new Event('input', { bubbles: true })), true)`);
    await b.key('Escape');
    await sleep(2500);
    const heard = await ringing();
    const volumes = await kept();
    await press(options, "carol's menu");
    await press(menuRow('block'), "the call menu's Block…");
    await press(button(`(${BLOCK})`, 'Block'), 'Block');
    const marked = await may(waitFor(() => b.eval(`!!${CALL}?.querySelector('[data-blocked]')`), 'her mark', 8000));
    await sleep(1500);
    // Her sound on the soundboard plays into the same silence.
    await press(`document.querySelector('[data-soundboard-button=block]')`, "carol's soundboard", hers);
    const plays = async () => {
        await press(`document.querySelector('[data-soundboard=block] [data-sound-tile]:not([disabled])')`, 'Ping', hers);
        return !!(await may(waitFor(() => hers.eval(`document.querySelector('[data-board-why]')?.textContent === 'A sound is playing.'`), 'Ping playing', 3000)));
    };
    const listening = ringing();
    await sleep(500);
    const played = await plays();
    const quiet = await listening;
    await shot('call');
    c.report(marked && heard.db > -45 && quiet.db < -70 && quiet.seconds >= 5 && heard.lit && !quiet.lit && played, `in the call she's listed, marked (${marked}), unlit (${!quiet.lit}, lit before: ${heard.lit}), and silent as she talks and plays a sound (${played}): ${heard.db} dB before, ${quiet.db} dB blocked, over ${quiet.seconds} s`);
    await press(options, "carol's menu");
    await waitFor(() => b.eval(`!!${menuRow('unblock')}`), 'Unblock');
    const slider = await b.eval(`!!${SLIDER}`);
    await shot('call-menu');
    await press(menuRow('unblock'), 'Unblock');
    await waitFor(async () => blockedAt(den) === '' && blockedAt(second) === '' && !(await b.eval(`!!${CALL}?.querySelector('[data-blocked]')`)), 'unblocked in both');
    await sleep(1500);
    const after = await hears();
    c.report(!slider && Math.abs(after.db - heard.db) <= 4 && (await kept()) === volumes, `Unblock, in the volume's place, gives her back at the volume he had: ${after.db} dB, kept ${await kept()}`);

    // The same sound with her muted, so it alone is what he hears now.
    await press(`document.querySelector('[data-pane-foot] button[aria-label=Mute]')`, "carol's Mute", hers);
    await sleep(1500);
    const still = await hears(2000);
    const pinging = hears(4000);
    await sleep(500);
    const replayed = await plays();
    const ping = await pinging;
    c.report(replayed && still.db < -70 && ping.db > -45, `and with her muted (${still.db} dB), her sound plays to him again: ${ping.db} dB`);

    // Unblocked from the section, with what she sent meanwhile.
    lib('api', 'bob', 'PUT', `/api/dens/${den}/members/${carol}/blocked`, '{"on":true}');
    await go(`/den/${den}`);
    await openYours(b, BOB.port, den, 'Blocked');
    await press(`document.querySelector('[data-blocked-list] [data-unblock="${carol}"]')`, "the section's Unblock");
    const none = await may(waitFor(() => b.eval(`!!document.querySelector('[data-blocked-none]')`), 'nobody blocked', 8000));
    await closeSettings(b);
    await go(`/den/${den}/${dm}`);
    const came = await may(waitFor(() => shows('carol sent this meanwhile'), 'her DM', 8000));
    await openChannel(general);
    const whole = await may(waitFor(async () => (await runs()).length === 0 && (await shows('carol calls again')), 'her messages', 8000));
    c.report(none && blockedAt(second) === '' && came && whole && /Carol/.test(await members()), `Unblock from the section, in both dens, brings back her DM (${came}), her messages (${whole}) and her place in the list`);
} catch (e) {
    c.fail(e);
    await shot('failed');
} finally {
    await hers.close();
    await b.close();
    await sleep(200);
    c.finish();
}

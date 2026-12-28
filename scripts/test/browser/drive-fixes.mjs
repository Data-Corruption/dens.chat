// The fixes check, of the small fixes, as alice in the browser named: a
// dialog that stays open when a selection ends outside it; a key's capture
// that a click elsewhere cancels; the den's tile leaving a DM for the den's
// last text channel, the rail's DMs slot opening the DMs place with no DM
// open, a row there opening its DM with its member's profile beside it, a
// right click on the row its menu, the ✕ on the DM open leaving none, and
// /den/<den>/dms going to the DMs place; the New divider only for what
// was unread when a channel opened; the message box's focus; Enter in
// a code block; the composer's + bordered as its box is; folding a channel
// group; a video whose sound starts late playing it in time; a thin video
// keeping its full screen button as the rest give way; an unread
// channel told from a read one at a glance, and a video's
// seek bar drawn thin; the crown and the shield at one
// height beside their names in the member list, a card and a message, the
// last with Staff marks on, a
// long name scrolling to its end under the pointer and back, and a right
// click opening a message's menu, a member's and a den's tile's at the
// pointer, and a link's the browser's own; in Chromium the keyboard's menu
// key opening the tile's menu; the tile's tip beside the rail, drawn
// whole; the den's name with no arrow
// beside it, under a pointing hand; the composer's + inside
// its box, and a profile card opening beside the name clicked, with
// nothing dimmed; and the message box as an island, its edge
// taking the focus, the box growing with wrapped lines to half its pane,
// a reaction's chip in the theme's corners, square on a square theme, and
// a photo's and a video's name on hover, on and off; and the rail and its
// list at 360 and 320 pixels, nothing past the list pane's edges.
//
//   run.sh fixes chromium|firefox
import { setTimeout as sleep } from 'node:timers/promises';
import {
    ALICE, CLOSE_CARD, DEN_NAME, HOME, SETTINGS, TILE, checks, closeSettings, fromMenu, launch, lib, openAppearance, openSettings, pair, picture, rowMenu, waitFor,
} from './browsers.mjs';

const [, , which] = process.argv;
const { DEN: den, GENERAL: general, CLIPS: clips, DM: dm } = process.env;
const c = checks();
const step = (what) => console.error(`.. ${what}`);

// media lets Firefox play sound without asking, for the clip's step.
const b = await launch(which, which === 'chromium' ? 9531 : 9532, { media: true });
const shot = (name) => b.shot(`${HOME}/shot-fixes-${which}-${name}.png`);
const at = (sel) => b.eval(`(() => { const el = ${sel}; if (!el) return ''; el.scrollIntoView({ block: 'center' }); const r = el.getBoundingClientRect(); return JSON.stringify([r.x + r.width / 2, r.y + r.height / 2]); })()`).then((r) => r && JSON.parse(r));
// A click lands where its target has come to rest: a section that's still
// laying itself out moves it from under the pointer.
const clickOn = async (sel, what) => {
    let p = await waitFor(() => at(sel), what);
    for (let i = 0; i < 20; i++) {
        await sleep(150);
        const now = await at(sel);
        if (now && now[0] === p[0] && now[1] === p[1]) break;
        p = now || p;
    }
    await b.click(p[0], p[1]);
};
const button = (text) => `[...document.querySelectorAll('button')].find((x) => x.textContent.trim() === ${JSON.stringify(text)} || x.getAttribute('aria-label') === ${JSON.stringify(text)})`;
const has = (text) => b.eval(`document.body.innerText.includes(${JSON.stringify(text)})`);
const open = (channel) => b.go(`http://localhost:${ALICE.port}/den/${den}/${channel}`);
const rows = () => b.eval(`document.querySelectorAll('[data-id]').length`);
const send = (channel, text) => lib('send', 'bob', channel, text);
const BOX = `document.querySelector('textarea[placeholder="Message #general"]')`;
const row = (title) => `[...document.querySelectorAll('div')].find((d) => d.firstElementChild?.tagName === 'SPAN' && d.firstElementChild.textContent === ${JSON.stringify(title)})`;
const GROUP = `[...document.querySelectorAll('nav[aria-label=Channels] button[aria-expanded]')].find((x) => x.textContent.includes('Games'))`;
const listed = (name) => b.eval(`[...document.querySelectorAll('nav[aria-label=Channels] li')].some((li) => li.textContent.includes(${JSON.stringify(name)}))`);
const may = (p) => p.catch(() => false);

try {
    await pair(b, ALICE);

    step('a dialog stays open when a selection ends outside it');
    await open(general);
    await waitFor(async () => (await rows()) >= 3, "general's messages");
    // The ⋯ shows on hover, which a pointer's arrival doesn't give it in
    // time for the press, so it's clicked as a script would.
    await fromMenu(b, rowMenu('general'), 'edit');
    const DIALOG = `document.querySelector('[role=dialog][aria-label="#general"]')`;
    await waitFor(() => b.eval(`!!${DIALOG}`), "general's settings dialog");
    const name = await at(`${DIALOG}.querySelector('input')`);
    await b.drag(name[0], name[1], 8, 8);
    await sleep(300);
    const stayed = await b.eval(`!!${DIALOG}`);
    await b.click(8, 8);
    const closed = await may(waitFor(async () => !(await b.eval(`!!${DIALOG}`)), 'the dialog closing on a click outside', 3000));
    c.report(stayed && closed, `a selection let go outside the channel's dialog left it open (${stayed}), and a click outside closed it (${closed})`);

    step("a click elsewhere ends a key's capture");
    await openSettings(b, 'Voice');
    await clickOn(`${row('Push to talk')}?.querySelector('button')`, "push to talk's field");
    await waitFor(() => has("Press a key, or a mouse's side button"), 'the capture prompt');
    const TITLE = `[...document.querySelectorAll('h2')].find((h) => h.textContent === 'Keyboard shortcuts')`;
    await clickOn(TITLE, "the shortcuts card's title");
    const ended = await may(waitFor(async () => !(await has("Press a key, or a mouse's side button")), 'the prompt going', 3000));
    const free = await b.eval(`!${row('Toggle mute')}?.querySelector('button').disabled`);
    await b.key('v');
    await sleep(500);
    const unbound = await b.eval(`!${row('Push to talk')}?.querySelector('kbd')`);
    c.report(ended && free && unbound, `the click ended the capture (${ended}), freed the other keys (${free}), and the next key bound nothing (${unbound})`);
    const title = await at(TITLE);
    await b.drag(title[0], title[1], 8, 8);
    await sleep(300);
    c.report(await b.eval(`!!${SETTINGS}`), 'a selection let go outside the settings left them open');
    await b.key('Escape');
    await waitFor(async () => !(await b.eval(`!!${SETTINGS}`)), 'the settings closing');

    step("the den's tile leaves a DM for the den");
    const SLOT = `document.querySelector('[data-rail-dms]')`;
    const DM_ROW = `document.querySelector('[data-dms-row="${den}:${dm}"]')`;
    const here = (x) => `(${x}?.getAttribute('aria-current') === 'page')`;
    await open(dm);
    await waitFor(() => b.eval(`${here(SLOT)} && !${here(TILE(den))} && !!${DM_ROW} && !!document.querySelector('textarea')`), 'the DM open, in the DMs place');
    // The tile goes to the den's own address, which shows its last text
    // channel.
    const IN_GENERAL = `location.pathname === '/den/${den}' && !!${BOX} && ${here(TILE(den))} && !${here(SLOT)}`;
    await clickOn(TILE(den), "the den's tile");
    const back = await may(waitFor(() => b.eval(IN_GENERAL), 'general open again', 5000));
    c.report(back, `the den's tile opened general, the den's last text channel, from the DM, at the den's own address, and the rail marks the den (${await b.eval('location.pathname')})`);

    step("the rail's DMs slot opens the DMs place with no DM open, and a row opens its DM");
    const SIDE = `[...document.querySelectorAll('aside')].find((a) => ['Profile', 'Members'].includes(a.querySelector('span.font-semibold')?.textContent))`;
    const NONE = `location.pathname === '/' && !!document.querySelector('[data-no-dm]') && !document.querySelector('textarea') && !${SIDE}`;
    await clickOn(SLOT, "the rail's DMs slot");
    const noneOpen = await may(waitFor(() => b.eval(`${NONE} && ${here(SLOT)}`), 'the DMs place, none open', 5000));
    // A right click on the row opens its menu at the pointer's height,
    // held within the list, which is narrower than the two side by side.
    const rowAt = await at(DM_ROW);
    await b.click(rowAt[0], rowAt[1], 'right');
    const ROW_MENU = `document.querySelector('ul[role=menu][aria-label="Options for Bartholomew Fitzwilliam-Jones"]')`;
    const rowMenuAt = await may(waitFor(() => b.eval(`(() => { const m = ${ROW_MENU}; if (!m || !m.contains(document.activeElement)) return false; const r = m.getBoundingClientRect();
        const l = document.querySelector('[data-pane=list] [data-list-scroll]').getBoundingClientRect();
        return JSON.stringify({ x: Math.round(r.left), right: Math.round(r.right), y: Math.round(r.top), list: [Math.round(l.left), Math.round(l.right)],
            items: [...m.querySelectorAll('[role=menuitem]')].map((i) => i.textContent.trim()) }); })()`), "the row's menu", 3000));
    const onRow = rowMenuAt && JSON.parse(rowMenuAt);
    await b.key('Escape');
    await waitFor(async () => !(await b.eval(`!!${ROW_MENU}`)), "the row's menu closing");
    const stayedNone = await b.eval(NONE);
    await clickOn(DM_ROW, "the DM's row");
    const last = await may(waitFor(() => b.eval(`location.pathname === '/den/${den}/${dm}' && ${here(SLOT)}`), 'the DM', 5000));
    const profile = await may(waitFor(() => b.eval(`(() => { const s = ${SIDE}; return !!s && s.querySelector('span.font-semibold').textContent === 'Profile' && s.innerText.includes('@bob'); })()`), "bob's profile beside the DM", 5000));
    const toggle = await b.eval(`!!document.querySelector('header button[aria-label="Profile"]')`);
    await shot('dm');
    // Direct messages reopens the DM last open there: from the den, the
    // slot goes straight to it, Back from it shows the list with none
    // open, as from any DM, and stays there, still keeping it; the slot
    // stays put on it; and a page opened at / shows the list, the DM kept.
    const KEPT = `localStorage.getItem('DENS_LAST_CONVERSATION')`;
    const DM_OPEN = `location.pathname === '/den/${den}/${dm}' && ${here(SLOT)} && !!document.querySelector('textarea') && !document.querySelector('[data-no-dm]')`;
    await clickOn(TILE(den), "the den's tile, the DM left open");
    await may(waitFor(() => b.eval(IN_GENERAL), 'general, the DM left open', 5000));
    const keptDM = await b.eval(KEPT);
    await clickOn(SLOT, "the rail's DMs slot, a DM last open");
    const reopened = await may(waitFor(() => b.eval(DM_OPEN), 'the DM reopened', 5000));
    // From a task of its own: Chromium's evaluate doesn't return around it.
    await b.eval('(setTimeout(() => history.back()), true)');
    const backToList = await may(waitFor(() => b.eval(NONE), 'Back to the DMs list', 5000));
    await sleep(600);
    const noBounce = (await b.eval(NONE)) && (await b.eval(KEPT)) === keptDM;
    await clickOn(SLOT, "the rail's DMs slot once more");
    await may(waitFor(() => b.eval(DM_OPEN), 'the DM reopened again', 5000));
    // On the DM it would open, the slot stays put.
    const entries = await b.eval('history.length');
    await clickOn(SLOT, "the rail's DMs slot, on the DM");
    await sleep(500);
    const staysPut = (await b.eval(DM_OPEN)) && (await b.eval('history.length')) === entries;
    await b.go(`http://localhost:${ALICE.port}/`);
    const startsAtList = await may(waitFor(() => b.eval(`${NONE} && ${here(SLOT)}`), 'a page opened at /, the list with none open', 8000));
    await sleep(800);
    const startKept = (await b.eval(NONE)) && (await b.eval(KEPT)) === keptDM;
    c.report(keptDM === `/den/${den}/${dm}` && reopened && backToList && noBounce && staysPut && startsAtList && startKept,
        `with the DM left open for the den, the browser keeps it (${keptDM}); the DMs slot goes straight to it (${reopened}), Back from it shows the list with none open (${backToList}) and stays, the DM still kept (${noBounce}); on the DM, the slot stays put (${staysPut}); and a page opened at / shows the list with none open (${startsAtList}), the DM still kept (${startKept})`);
    // Closed elsewhere, as on another device, by the service and not this
    // page's ✕: the slot opens none, and the browser forgets it.
    await clickOn(TILE(den), "the den's tile, the DM about to close elsewhere");
    await may(waitFor(() => b.eval(IN_GENERAL), 'general, before the close elsewhere', 5000));
    const closedThere = await b.eval(`fetch('/api/dens/${den}/dms/${dm}/close', { method: 'POST' }).then((r) => r.status)`);
    await may(waitFor(() => b.eval(`fetch('/api/dens/${den}/state').then((r) => r.json()).then((s) => !!s.read_states.find((r) => r.channel_id === '${dm}')?.closed)`), 'the close in the state', 5000));
    await sleep(500);
    const stillKept = await b.eval(KEPT);
    await clickOn(SLOT, "the rail's DMs slot, the DM closed elsewhere");
    const notReopened = await may(waitFor(() => b.eval(`${NONE} && ${here(SLOT)}`), 'the DMs place, the closed DM not reopened', 5000));
    const forgotThere = (await b.eval(KEPT)) === null;
    c.report(closedThere < 300 && stillKept === `/den/${den}/${dm}` && notReopened && forgotThere,
        `closed elsewhere (${closedThere}) while the browser still kept it (${stillKept}), the DM isn't reopened by the DMs slot (${notReopened}), and the browser forgets it (${forgotThere})`);
    // Opened again at its address, its row shows while it's open.
    await open(dm);
    await waitFor(() => b.eval(`!!document.querySelector('button[aria-label^="Close the DM with"]')`), "the DM's ✕");
    await b.eval(`document.querySelector('button[aria-label^="Close the DM with"]').click(), true`);
    const noDM = await may(waitFor(() => b.eval(NONE), 'no DM open', 5000));
    const forgotten = (await b.eval(KEPT)) === null;
    const gone = noDM && await b.eval(`!${DM_ROW} && !!document.querySelector('[data-dms-none]')`);
    // /den/<den>/dms, which links kept from before may hold, goes to the
    // DMs place.
    await open('dms');
    const stays = await may(waitFor(() => b.eval(`${NONE} && ${here(SLOT)}`), 'the DMs place, from /den/<den>/dms', 5000));
    await clickOn(TILE(den), "the den's tile");
    const den2 = await may(waitFor(() => b.eval(IN_GENERAL), 'general from no DM', 5000));
    await clickOn(SLOT, "the rail's DMs slot again");
    const closed2 = await may(waitFor(() => b.eval(`${NONE} && !${DM_ROW}`), 'none, with the DM closed', 5000));
    await clickOn(TILE(den), "the den's tile again");
    await waitFor(() => b.eval(IN_GENERAL), 'general again');
    c.report(noneOpen && onRow && onRow.x >= onRow.list[0] && onRow.right <= onRow.list[1] && Math.abs(onRow.y - rowAt[1]) <= 2 && onRow.items.join('|') === 'Mark as read|Copy link' && stayedNone,
        `the DMs slot opened the DMs place at / with no DM open (${noneOpen}), and a right click on bob's row at ${rowAt.map(Math.round)} opened its menu at the pointer's height, within the list, opening nothing (${stayedNone}): ${JSON.stringify(onRow)}`);
    c.report(last && profile && toggle && noDM && forgotten && gone && stays && den2 && closed2,
        `the row opened its DM (${last}) with bob's profile in the members' place (${profile}, toggled as Profile: ${toggle}); its ✕ left none open, at / (${noDM}), the browser keeping none (${forgotten}), its row off the list (${gone}); /den/<den>/dms went there too (${stays}); the den's tile opened general again (${den2}), and the slot then opened none (${closed2})`);

    step('the New divider marks only what was unread when a channel opened');
    await waitFor(async () => (await rows()) >= 3, "general's messages");
    // The read position moves once the newest message has been on screen,
    // at most every two seconds.
    await sleep(3000);
    await open(general);
    await waitFor(async () => (await rows()) >= 3, "general's messages again");
    let before = await rows();
    await send(general, "Bob's message 4");
    await waitFor(async () => (await rows()) > before, "bob's fourth message", 10000);
    await sleep(500);
    const NEW = `document.querySelector('.divider-error')`;
    const none = !(await b.eval(`!!${NEW}`));
    await sleep(2500);
    await open(clips);
    await waitFor(() => b.eval(`!!document.querySelector('textarea[placeholder="Message #clips"]')`), 'clips');
    await send(general, "Bob's message 5");
    await send(general, "Bob's message 6");
    await sleep(1000);
    // A channel waiting to be read stands out at a glance: its name
    // bold, at full strength, and a pill at its row's left; one read is a
    // little fainter, but the one open, which is as the rest of the text.
    const marks = JSON.parse(await b.eval(`(() => {
        const row = (name) => [...document.querySelectorAll('nav[aria-label=Channels] li')].find((li) => li.querySelector('button span.truncate')?.textContent === name);
        const of = (name) => { const r = row(name); const s = getComputedStyle(r.querySelector('button span.truncate'));
            return { weight: Number(s.fontWeight), color: s.color, pill: !!r.querySelector('[data-unread]') }; };
        return JSON.stringify({ general: of('general'), clips: of('clips'), arcade: of('Arcade'), body: getComputedStyle(document.body).color });
    })()`));
    c.report(marks.general.weight >= 700 && marks.general.pill && !marks.clips.pill && marks.clips.weight < 700 && marks.clips.color === marks.body &&
        marks.arcade.color !== marks.general.color && !marks.arcade.pill,
    `an unread channel is bold with a pill, the open one plain, a read one fainter: ${JSON.stringify(marks)}`);
    await shot('unread');
    await open(general);
    await waitFor(async () => (await rows()) >= 6, "general's six messages");
    const message = (n) => `[...document.querySelectorAll('[data-id]')].find((r) => r.textContent.includes("Bob's message ${n}"))`;
    const placed = await may(waitFor(() => b.eval(`(() => {
        const d = ${NEW}, four = ${message(4)}, five = ${message(5)};
        return !!(d && four && five && four.compareDocumentPosition(d) & 4 && d.compareDocumentPosition(five) & 4);
    })()`), 'the New divider between messages 4 and 5', 5000));
    c.report(none && placed, `a message arriving in the open channel got no divider (${none}), and opening it with two unread put one before them (${placed})`);

    step("the composer's + sits inside its box, an island at the pane's foot");
    await b.eval(`document.activeElement?.blur(), true`);
    const ISLAND = `${BOX}.closest('.message-island')`;
    const plus = JSON.parse(await b.eval(`(() => {
        const p = document.querySelector('button[aria-label="Add to this message"]'), r = p.getBoundingClientRect(), t = ${BOX}.getBoundingClientRect();
        const island = ${ISLAND}.getBoundingClientRect(), foot = ${BOX}.closest('[data-composer]'), list = document.querySelector('[data-scroller]').getBoundingClientRect();
        const panel = document.querySelector('button[aria-label="Edit your profile"]').parentElement.getBoundingClientRect();
        return JSON.stringify({ inside: r.left > t.left && r.right < t.left + t.width / 2 && r.top >= t.top && r.bottom <= t.bottom, border: getComputedStyle(p).borderTopWidth,
            height: Math.round(island.height), under: Math.round(list.bottom - island.top), sides: [Math.round(island.left - list.left), Math.round(innerHeight - island.bottom)],
            level: Math.abs((island.top + island.bottom) / 2 - (panel.top + panel.bottom) / 2), bare: getComputedStyle(foot).backgroundColor });
    })()`));
    // The messages end at the island's top edge, on the page's own
    // background, and the island stands level with the member's panel.
    c.report(plus.inside && plus.border === '0px' && plus.height === 48 && plus.under === 0 && plus.sides[0] === 16 && plus.sides[1] === 12 && plus.level <= 1
        && plus.bare === 'rgba(0, 0, 0, 0)',
    `the + sits inside the box at its left, unbordered; a line's island is 48 pixels, the list ending at its top edge, level with the member's panel: ${JSON.stringify(plus)}`);

    step('Enter in a code block');
    const edge = () => b.eval(`getComputedStyle(${ISLAND}).boxShadow`);
    const idle = await edge();
    await b.eval(`${BOX}.focus(), true`);
    const ring = await b.eval(`getComputedStyle(${BOX}).outlineStyle`);
    const focused = await edge();
    await shot('focus');
    c.report(ring === 'none' && idle !== 'none' && focused !== idle,
        `the focused box has no ring around it (${ring}), and its island's edge darkens (${idle} to ${focused})`);
    before = await rows();
    await b.type('```');
    await b.key('Enter');
    await b.type('x = 1');
    await b.key('Enter');
    await sleep(300);
    const held = await b.eval(`${BOX}.value`);
    const unsent = (await rows()) === before;
    await b.type('```');
    await b.key('Enter');
    await waitFor(async () => (await rows()) > before && !(await b.eval(`${BOX}.value`)), 'the code block sent');
    const block = await b.eval(`[...document.querySelectorAll('[data-id] pre')].some((p) => p.textContent === 'x = 1')`);
    before = await rows();
    await b.type('```');
    await b.key('Enter');
    await b.type('y');
    await b.chord(['Control'], 'Enter');
    const anywhere = await may(waitFor(async () => (await rows()) > before && !(await b.eval(`${BOX}.value`)), 'Ctrl+Enter sending from inside a block', 5000));
    c.report(unsent && held === '```\nx = 1\n' && block && anywhere,
        `Enter in a block started new lines (${JSON.stringify(held)}, nothing sent: ${unsent}), sent after the closing fence (${block}), and Ctrl+Enter sent from inside one (${anywhere})`);

    step('the box grows with its text, wrapped lines too, to half its pane, then scrolls');
    // The text goes in as a paste would, which the box hears as input.
    const fill = (text) => b.eval(`(() => { const t = ${BOX}; Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(t, ${JSON.stringify(text)});
        t.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
    const sized = async () => {
        await sleep(300);
        // spill is how far anything around the box came to scroll, the
        // page among it, which the box's text mustn't make.
        return JSON.parse(await b.eval(`(() => { const t = ${BOX};
            let spill = document.scrollingElement.scrollHeight - innerHeight;
            for (let e = t.parentElement; e; e = e.parentElement) if (!e.matches('[data-scroller]')) spill = Math.max(spill, e.scrollHeight - e.clientHeight);
            return JSON.stringify({ height: t.clientHeight, content: t.scrollHeight, half: Math.floor(document.querySelector('[data-message-pane]').clientHeight / 2), spill }); })()`));
    };
    const words = 'the box takes its height from its text, wrapped lines and all, '.repeat(12);
    await fill(words);
    const wrapped = await sized();
    await fill('a line\n'.repeat(80));
    const tall = await sized();
    await fill('');
    const empty = await sized();
    c.report(wrapped.height > 48 && wrapped.content <= wrapped.height && tall.height === tall.half && tall.content > tall.height && tall.spill <= Math.max(0, empty.spill) && empty.height === 48,
        `wrapped lines grew the box to show them all (${JSON.stringify(wrapped)}), eighty stopped it at half its pane, scrolling, nothing around it (${JSON.stringify(tall)}), and none brought it back (${JSON.stringify(empty)})`);

    step('folding a group');
    await clickOn(GROUP, 'the Games group');
    const hidden = await may(waitFor(async () => !(await listed('clips')) && !(await listed('Arcade')), "Games' channels hidden"));
    await send(clips, 'a clip for @alice');
    const badge = await may(waitFor(() => b.eval(`${GROUP}?.querySelector('.badge')?.textContent === '1'`), "the mention on Games' row", 10000));
    await shot('folded');
    await open(general);
    const kept = await may(waitFor(() => b.eval(`${GROUP}?.getAttribute('aria-expanded') === 'false'`), 'Games still folded after a reload'));
    await open(clips);
    const shown = await may(waitFor(() => listed('clips'), 'the open channel in its folded group'));
    await clickOn(GROUP, 'the Games group again');
    const unfolded = await may(waitFor(async () => (await listed('clips')) && (await listed('Arcade')), "Games' channels back"));
    c.report(hidden && badge && kept && shown && unfolded,
        `folding Games hid its channels (${hidden}), its row showed a mention in them (${badge}), it stayed folded after a reload (${kept}), kept the open channel in sight (${shown}), and unfolded (${unfolded})`);

    step('a video whose sound starts late plays it in time');
    // A second's clip whose sound starts 27 ms in: Firefox played the
    // sound of such a video, as Dens wrote it before, seconds late.
    const upload = lib('upload', 'bob', `${HOME}/videos/late-sound.mp4`, 'late-sound.mp4');
    lib('send', 'bob', general, 'late sound', upload);
    await open(general);
    const clip = `[...document.querySelectorAll('[data-id]')].find((r) => r.textContent.includes('late sound'))?.querySelector('video')`;
    // The list's videos load once played (preload none).
    await waitFor(() => b.eval(`!!(${clip})`), 'the clip', 20000);
    const timing = JSON.parse(await b.eval(`(async () => {
        const v = ${clip};
        v.muted = false;
        const ctx = new AudioContext();
        await ctx.resume();
        const an = ctx.createAnalyser();
        ctx.createMediaElementSource(v).connect(an);
        an.connect(ctx.destination);
        const buf = new Float32Array(an.fftSize);
        await v.play();
        let onset = null;
        for (const start = performance.now(); !v.ended && performance.now() - start < 8000;) {
            an.getFloatTimeDomainData(buf);
            if (onset === null && buf.some((x) => Math.abs(x) > 0.01)) onset = v.currentTime;
            await new Promise((r) => setTimeout(r, 20));
        }
        return JSON.stringify({ duration: v.duration, onset });
    })()`, true));
    c.report(timing.duration < 1.2 && timing.onset !== null && timing.onset < 0.3,
        `the clip lasts ${timing.duration.toFixed(2)} s and its sound starts ${timing.onset?.toFixed(2)} s in`);

    step('a thin video keeps its full screen button, the rest of its controls giving way');
    // The player's controls go by its own width, so narrowing it shows
    // what a thin video, as two portrait clips in a message are, keeps.
    const controls = async (width) => JSON.parse(await b.eval(`(async () => {
        const frame = (${clip}).parentElement;
        frame.style.width = '${width}px';
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        const f = frame.getBoundingClientRect();
        const shows = (sel) => [...frame.querySelectorAll(sel)].some((el) => {
            const r = el.getBoundingClientRect();
            return r.width > 0 && r.left >= f.left - 1 && r.right <= f.right + 1;
        });
        return JSON.stringify({
            play: shows('button[aria-label=Play], button[aria-label=Pause]'),
            seek: shows('input[aria-label=Seek]'),
            mute: shows('button[aria-label=Mute], button[aria-label=Unmute]'),
            full: shows('button[aria-label="Full screen"]'),
        });
    })()`));
    const widths = {};
    for (const w of [300, 120, 80, 56]) widths[w] = await controls(w);
    const want = {
        300: { play: true, seek: true, mute: true, full: true },
        120: { play: true, seek: true, mute: false, full: true },
        80: { play: true, seek: false, mute: false, full: true },
        56: { play: false, seek: false, mute: false, full: true },
    };
    c.report(JSON.stringify(widths) === JSON.stringify(want), `the full screen button stays at every width, the rest giving way: ${JSON.stringify(widths)}`);

    step("the seek bar's track and its played part are thin, and its thumb small");
    // Measured in the bar's box, 24 pixels tall for a finger, at a width
    // with room for it.
    await controls(300);
    const bar = JSON.parse(await b.eval(`(() => {
        const seek = (${clip}).parentElement.querySelector('input[aria-label=Seek]');
        const r = seek.getBoundingClientRect();
        return JSON.stringify({ height: Math.round(r.height), seek: seek.style.getPropertyValue('--seek'), utility: seek.classList.contains('seek') });
    })()`));
    c.report(bar.height === 24 && bar.utility && /%$/.test(bar.seek), `the seek bar is 24 pixels tall for a finger, drawn thin, with its played part set: ${JSON.stringify(bar)}`);
    await shot('seek');

    step("the den's name is a button with its arrow, under a pointing hand");
    const denName = JSON.parse(await b.eval(`JSON.stringify((() => { const t = ${DEN_NAME};
        return { text: t.textContent.trim(), arrows: t.querySelectorAll('svg').length, cursor: getComputedStyle(t).cursor, menu: t.getAttribute('aria-haspopup') }; })())`));
    c.report(denName.text === 'Voice Den' && denName.arrows === 1 && denName.cursor === 'pointer' && denName.menu === 'menu',
        `the den's name opens its menu, with an arrow beside it and a pointer over it: ${JSON.stringify(denName)}`);

    step('the crown and the shield stand at one height beside their names, in the list, a card and a message');
    // Each mark's middle, less its name's text's, in pixels.
    const MARKS = (root) => `(() => {
        const out = [];
        for (const mark of ${root}.querySelectorAll('[data-role-mark]')) {
            const name = [...mark.parentElement.children].find((e) => e !== mark && e.textContent.trim());
            const range = document.createRange();
            range.selectNodeContents(name);
            const text = range.getBoundingClientRect(), icon = mark.querySelector('svg').getBoundingClientRect();
            out.push(Math.round((icon.top + icon.height / 2 - text.top - text.height / 2) * 10) / 10);
        }
        return JSON.stringify(out);
    })()`;
    const LIST = `document.querySelector('nav[aria-label=Members]')`;
    const MEMBER = (name) => `[...${LIST}.querySelectorAll('button')].find((x) => x.textContent.includes(${JSON.stringify(name)}))`;
    // Messages show them once the member turns on Staff marks, which the
    // browser keeps.
    await b.eval(`localStorage.setItem('DENS_STAFF_MARKS', 'on'), true`);
    await open(general);
    await waitFor(() => b.eval(`${LIST}?.querySelectorAll('[data-role-mark]').length === 2 && !!document.querySelector('[data-id] [data-role-mark]')`), 'the marks');
    const inList = JSON.parse(await b.eval(MARKS(LIST)));
    const inMessages = JSON.parse(await b.eval(MARKS(`document.querySelector('[data-scroller]')`)));
    await clickOn(MEMBER('Alice'), "alice's row");
    const CARD = `document.querySelector('[role=dialog][aria-label=Profile]')`;
    await waitFor(() => b.eval(`!!${CARD}?.querySelector('[data-role-mark]')`), "alice's card");
    const onCard = JSON.parse(await b.eval(MARKS(CARD)));
    await shot('marks');
    await b.eval(CLOSE_CARD);
    await waitFor(async () => !(await b.eval(`!!${CARD}`)), 'the card closing');
    const heights = [...inList, ...onCard, ...inMessages];
    c.report(inList.length === 2 && onCard.length === 1 && inMessages.length >= 3 && heights.every((d) => Math.abs(d) <= 1) && Math.max(...heights) - Math.min(...heights) <= 1,
        `each mark's middle is its name's, within a pixel: the list ${JSON.stringify(inList)}, a card ${JSON.stringify(onCard)}, messages ${JSON.stringify(inMessages)}`);

    step('a profile card opens beside the name clicked, with nothing dimmed, and a click outside closes it');
    // Where the card stands against what was clicked, and whether anything
    // dims the page behind it.
    const beside = (sel) => b.eval(`(() => {
        const card = ${CARD}, from = ${sel};
        if (!card || !from) return 'null';
        const c = card.getBoundingClientRect(), f = from.getBoundingClientRect();
        const dims = [...document.querySelectorAll('.fixed')].some((e) => e !== card && !card.contains(e)
            && getComputedStyle(e).backgroundColor.startsWith('rgba(0, 0, 0, 0.') && e.getBoundingClientRect().width >= innerWidth - 1);
        return JSON.stringify({ right: Math.round(c.left - f.right), left: Math.round(f.left - c.right), top: Math.round(c.top - f.top), focused: card.contains(document.activeElement),
            inside: c.left >= 0 && c.right <= innerWidth && c.top >= 0 && c.bottom <= innerHeight, dims });
    })()`).then(JSON.parse);
    const NAME = `document.querySelector('[data-scroller] [data-id] button [data-name]')?.closest('button')`;
    await waitFor(() => b.eval(`!!${NAME}`), "a message's name");
    await clickOn(NAME, "a message's name");
    await waitFor(() => b.eval(`!!${CARD}?.querySelector('[data-member-since]')`), 'the card from a message');
    const fromName = await beside(NAME);
    await shot('card-beside');
    // A click outside the card, in the message box, closes it.
    const elsewhere = await at(BOX);
    await b.click(elsewhere[0], elsewhere[1]);
    const outside = await may(waitFor(async () => !(await b.eval(`!!${CARD}`)), 'the card closing on a click outside', 3000));
    // The member list sits at the window's right edge: the card opens to its left.
    await clickOn(MEMBER('Alice'), "alice's row");
    await waitFor(() => b.eval(`!!${CARD}?.querySelector('[data-member-since]')`), 'the card from the list');
    const fromList = await beside(MEMBER('Alice'));
    // A second click on the row closes it, as Escape does.
    await clickOn(MEMBER('Alice'), "alice's row again");
    const toggled = await may(waitFor(async () => !(await b.eval(`!!${CARD}`)), 'the card closing on a second click', 3000));
    c.report(fromName && fromName.right >= 4 && fromName.right <= 12 && Math.abs(fromName.top) <= 1 && fromName.inside && !fromName.dims && fromName.focused && outside
        && fromList && fromList.left >= 4 && fromList.left <= 12 && fromList.inside && !fromList.dims && toggled,
    `a message's name opens its card to its right, its top at the name's, nothing dimmed (${JSON.stringify(fromName)}), and a click outside closed it (${outside}); the list's row opens it to its left (${JSON.stringify(fromList)}), and a second click closed it (${toggled})`);

    step('a long name scrolls to its end under the pointer, and back as it leaves');
    const LONG = `[...${LIST}.querySelectorAll('.name-scroll')].find((x) => x.textContent.startsWith('Bartholomew'))`;
    // Where the name's last letter is against its box, and how far it's
    // moved.
    const END = `(() => {
        const name = ${LONG}, text = name.firstChild, range = document.createRange();
        range.setStart(text, text.length - 1);
        range.setEnd(text, text.length);
        const box = name.getBoundingClientRect(), last = range.getBoundingClientRect();
        return JSON.stringify({ cut: name.scrollWidth - name.clientWidth, indent: parseFloat(getComputedStyle(name).textIndent), shown: last.right <= box.right + 1 });
    })()`;
    const rest = JSON.parse(await b.eval(END));
    const p = await at(LONG);
    await b.move(p[0], p[1]);
    // It waits 400 ms, then moves 40 pixels a second.
    const end = await may(waitFor(async () => {
        const now = JSON.parse(await b.eval(END));
        return now.shown && now.indent < 0 ? now : false;
    }, 'the name at its end', 3000 + (rest.cut / 40) * 1000));
    await shot('long-name');
    await b.move(5, 5);
    const away = await may(waitFor(async () => JSON.parse(await b.eval(END)).indent === 0, 'the name back', 3000));
    c.report(rest.cut > 20 && rest.indent === 0 && !rest.shown && end && Math.abs(end.indent + rest.cut) <= 1 && away,
        `a name ${rest.cut} pixels too long, cut at rest, scrolled to its end under the pointer (${JSON.stringify(end)}) and back as it left (${away})`);

    step("a right click on a message opens its menu at the pointer, on a link the browser's, and on a member theirs");
    send(general, 'a link to https://example.com/page');
    const LINKED = `[...document.querySelectorAll('[data-id]')].find((r) => r.textContent.includes('a link to'))`;
    await waitFor(() => b.eval(`!!${LINKED}?.querySelector('a[href]')`), 'the message with a link', 10000);
    // Whether the page took each right click from the browser.
    await b.eval(`(window.__took = [], document.addEventListener('contextmenu', (e) => window.__took.push(e.defaultPrevented)), true)`);
    const MENU = (label) => `document.querySelector('ul[role=menu][aria-label^=${JSON.stringify(label)}]')`;
    // Where a menu is, once it holds the focus, which it takes as it shows.
    const where = async (sel, what) => {
        let last = null;
        await may(waitFor(async () => {
            last = JSON.parse(await b.eval(`(() => { const m = ${sel}; if (!m) return 'null'; const r = m.getBoundingClientRect();
                return JSON.stringify({ x: Math.round(r.left), y: Math.round(r.top), focused: m.contains(document.activeElement),
                    items: [...m.querySelectorAll('[role=menuitem]')].map((i) => i.textContent.trim()) }); })()`));
            return last?.focused;
        }, what, 3000));
        return last;
    };
    const text = await at(`${message(5)}.querySelector('p')`);
    await b.click(text[0], text[1], 'right');
    const onMessage = await where(MENU('Message actions'), "the message's menu");
    await shot('right-click');
    await b.key('Escape');
    await waitFor(async () => !(await b.eval(`!!${MENU('Message actions')}`)), "the message's menu closing");
    const link = await at(`${LINKED}.querySelector('a[href]')`);
    await b.click(link[0], link[1], 'right');
    await sleep(500);
    const onLink = await b.eval(`!!document.querySelector('ul[role=menu]')`);
    await b.key('Escape');
    const memberAt = await at(MEMBER('Bartholomew'));
    await b.click(memberAt[0], memberAt[1], 'right');
    const onMember = await where(MENU('Options for Bartholomew'), "the member's menu");
    await clickOn(`[...${MENU('Options for Bartholomew')}.querySelectorAll('[role=menuitem]')].find((i) => i.textContent.trim() === 'Profile')`, 'Profile');
    const card = await may(waitFor(() => b.eval(`${CARD}?.innerText.includes('@bob') || false`), "bob's card", 3000));
    await b.eval(CLOSE_CARD);
    // A den's tile's menu holds what its name's does, under the same words,
    // and the click switches nowhere.
    const tileAt = await at(TILE(den));
    const pathBefore = await b.eval('location.pathname');
    await b.click(tileAt[0], tileAt[1], 'right');
    const onTile = await where(MENU('Options for Voice Den'), "the tile's menu");
    const pathAfter = await b.eval('location.pathname');
    await b.key('Escape');
    await waitFor(async () => !(await b.eval(`!!${MENU('Options for Voice Den')}`)), "the tile's menu closing");
    const took = await b.eval(`JSON.stringify(window.__took)`);
    const near = (m, q) => m && Math.abs(m.x - q[0]) <= 2 && Math.abs(m.y - q[1]) <= 2;
    // The member list is at the window's edge, so their menu opens left of
    // the pointer, held within the list.
    c.report(near(onMessage, text) && onMessage.focused && onMessage.items.includes('Copy text') && !onLink && onMember && Math.abs(onMember.y - memberAt[1]) <= 2 &&
        onMember.focused && onMember.items[0] === 'Profile' && onMember.items.includes('Demote to member') && card && took === '[true,false,true,true]',
    `a right click at ${text.map(Math.round)} opened a message's menu there (${JSON.stringify(onMessage)}), left a link's to the browser (page's menu ${onLink}), and one at ${memberAt.map(Math.round)} opened a member's (${JSON.stringify(onMember)}), whose Profile opened their card (${card}); the page took them as ${took}`);
    c.report(near(onTile, tileAt) && onTile.focused && onTile.items.join('|') === 'Mark all as read|Manage|Add a device' && pathAfter === pathBefore,
        `a right click on the den's tile at ${tileAt.map(Math.round)} opened its menu there, the page staying at ${pathAfter}: ${JSON.stringify(onTile)}`);

    const box = (sel) => b.eval(`JSON.stringify((() => { const r = ${sel}.getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom].map(Math.round); })())`).then(JSON.parse);
    // Firefox's driver has no menu key, and its Shift+F10 reaches the page
    // as keys alone, with no menu's event after them.
    if (which === 'chromium') {
        step("the keyboard's menu key on a den's tile opens its menu, its only way there by keyboard");
        await b.eval(`(window.__keyed = [], document.addEventListener('contextmenu', (e) => window.__keyed.push(e.defaultPrevented)), ${TILE(den)}.focus(), true)`);
        await b.key('ContextMenu');
        const onKey = await where(MENU('Options for Voice Den'), "the tile's menu, by the keyboard");
        const keyed = await b.eval(`JSON.stringify(window.__keyed)`);
        const tileBox = await box(TILE(den));
        await b.key('Escape');
        const keyClosed = await may(waitFor(async () => !(await b.eval(`!!${MENU('Options for Voice Den')}`)), "the tile's menu closing", 3000));
        const focusBack = await b.eval(`document.activeElement === ${TILE(den)}`);
        // The menu opens at the tile: at its middle, or under it.
        const atTile = !!onKey && onKey.x >= tileBox[0] - 2 && onKey.x <= tileBox[2] + 12 && onKey.y >= tileBox[1] - 2 && onKey.y <= tileBox[3] + 6;
        c.report(keyed === '[true]' && atTile && onKey.focused && onKey.items.join('|') === 'Mark all as read|Manage|Add a device' && keyClosed && focusBack,
            `the menu key on the den's tile, focused, reached the page as a menu's event it took (${keyed}), which opened its menu at the tile (${JSON.stringify(tileBox)}): ${
                JSON.stringify(onKey)}; Escape closed it (${keyClosed}) and gave the tile the focus back (${focusBack})`);
    }

    step("a den's tile's tip stands beside the rail, whole, over the list");
    const TIP = `document.querySelector('[data-rail-tip="${den}"]')`;
    const tipShots = [`${HOME}/shot-fixes-${which}-tip-before.png`, `${HOME}/shot-fixes-${which}-tip.png`];
    // The tile kept the focus the menu gave back, which shows its tip too.
    await b.eval(`document.activeElement?.blur(), true`);
    await b.move(900, 500);
    await waitFor(async () => !(await b.eval(`!!${TIP}`)), 'no tip');
    await b.shot(tipShots[0]);
    const tipTile = await at(TILE(den));
    await b.move(tipTile[0], tipTile[1]);
    const tip = await may(waitFor(() => b.eval(`(() => { const t = ${TIP}; if (!t) return false; const r = t.getBoundingClientRect();
        return JSON.stringify({ box: [r.left, r.top, r.right, r.bottom].map(Math.round), rail: Math.round(document.querySelector('[data-rail]').getBoundingClientRect().right),
            win: [innerWidth, innerHeight], described: ${TILE(den)}.getAttribute('aria-describedby') === t.id, said: t.innerText.replace(/\\s+/g, ' ').trim() }); })()`), "the tile's tip", 5000)
        .then(JSON.parse));
    await sleep(300);
    await b.shot(tipShots[1]);
    await b.move(900, 500);
    const tipBox = tip ? tip.box : [0, 0, 0, 0];
    const tileNow = await box(TILE(den));
    // Its padding, at its left and right ends, is one color the list
    // under it didn't have: drawn whole, with nothing clipping it.
    const [was, is] = tipShots.map(picture);
    const ends = [[tipBox[0] + 4, Math.round((tipBox[1] + tipBox[3]) / 2)], [tipBox[2] - 4, Math.round((tipBox[1] + tipBox[3]) / 2)]];
    const drawn = !!tip && ends.every(([x, y]) => JSON.stringify(is.at(x, y)) !== JSON.stringify(was.at(x, y))) && JSON.stringify(is.at(...ends[0])) === JSON.stringify(is.at(...ends[1]));
    c.report(!!tip && tip.described && tip.said.startsWith('Voice Den ') && tipBox[0] >= tip.rail && tipBox[0] >= tileNow[2] && Math.abs(tipBox[1] - tileNow[1]) <= 1 &&
        tipBox[2] <= tip.win[0] && tipBox[3] <= tip.win[1] && drawn,
    `the pointer over the den's tile (${JSON.stringify(tileNow)}) shows its tip, which the tile is described by, right of the rail (${tip?.rail}), level with the tile, inside the window, drawn whole (${drawn}): ${JSON.stringify(tip)}`);

    step("a reaction's chip takes the theme's corners for selectors, square on a square theme");
    await open(general);
    const CHIP = `document.querySelector('[data-reaction]')`;
    await waitFor(() => b.eval(`!!${CHIP}`), "the reaction's chip");
    const corners = () => b.eval(`(() => { const probe = document.createElement('div'); probe.style.borderRadius = 'var(--radius-selector)'; document.body.append(probe);
        const want = getComputedStyle(probe).borderTopLeftRadius; probe.remove();
        return JSON.stringify({ chip: getComputedStyle(${CHIP}).borderTopLeftRadius, selector: want }); })()`).then(JSON.parse);
    const rounded = await corners();
    const theme = await b.eval(`document.documentElement.dataset.theme || ''`);
    await b.eval(`document.documentElement.dataset.theme = 'wireframe', true`);
    const square = await corners();
    await shot('square-chip');
    if (theme) await b.eval(`document.documentElement.dataset.theme = ${JSON.stringify(theme)}, true`);
    else await b.eval(`delete document.documentElement.dataset.theme, true`);
    c.report(rounded.chip === rounded.selector && rounded.chip !== '0px' && square.chip === '0px' && square.selector === '0px',
        `the chip's corners are the theme's for selectors (${JSON.stringify(rounded)}), and square on Wireframe (${JSON.stringify(square)})`);

    step("a photo's and a video's name show on hover, until File names on hover is off");
    await open(clips);
    // An empty title, as Preact leaves one taken away, shows no tooltip.
    const names = () => b.eval(`JSON.stringify([document.querySelector('button[aria-label="Open photo.jpg"]')?.getAttribute('title') || null,
        document.querySelector('video[aria-label="clip.mp4"]')?.getAttribute('title') || null])`).then(JSON.parse);
    await waitFor(() => b.eval(`!!document.querySelector('button[aria-label="Open photo.jpg"]') && !!document.querySelector('video[aria-label="clip.mp4"]')`), "clips' photo and clip", 15000);
    const named = await names();
    await openAppearance(b, 'Messages');
    const TOGGLE = `document.getElementById('file-names')`;
    await waitFor(() => b.eval(`${TOGGLE}?.checked === true`), 'File names on hover, on');
    await b.eval(`${TOGGLE}.click(), true`);
    await closeSettings(b);
    const unnamed = await names();
    const keptOff = await b.eval(`localStorage.getItem('DENS_FILE_NAMES')`);
    await openAppearance(b, 'Messages');
    await b.eval(`${TOGGLE}.click(), true`);
    await closeSettings(b);
    const renamed = await names();
    c.report(JSON.stringify(named) === '["photo.jpg","clip.mp4"]' && JSON.stringify(unnamed) === '[null,null]' && keptOff === 'off' && JSON.stringify(renamed) === JSON.stringify(named),
        `the names showed on hover (${JSON.stringify(named)}), none once turned off (${JSON.stringify(unnamed)}, kept as ${keptOff}), and again once on (${JSON.stringify(renamed)})`);
    await shot('done');

    step('the rail and its list at 360 and 320 pixels, in the list pane of the phone layout');
    const windowAt = async (size) => {
        if (which === 'chromium') await b.cdp(size ? 'Emulation.setDeviceMetricsOverride' : 'Emulation.clearDeviceMetricsOverride', size ? { width: size[0], height: size[1], deviceScaleFactor: 1, mobile: false } : {});
        else await b.bidi('browsingContext.setViewport', { context: b.context, viewport: size ? { width: size[0], height: size[1] } : null });
        await sleep(600);
    };
    // What the list pane shows: the rail and the list side by side, each
    // control's and title's box against the pane's, and the pointer's tip.
    const FITS = `JSON.stringify((() => {
        const pane = document.querySelector('[data-pane=list]'), p = pane.getBoundingClientRect();
        const rail = pane.querySelector('[data-rail]').getBoundingClientRect(), body = pane.querySelector('[data-pane-body]').getBoundingClientRect();
        const row = pane.parentElement, round = (r) => [r.left, r.right].map(Math.round);
        const out = [], small = [];
        for (const e of pane.querySelectorAll('button, a[href], h2')) {
            const s = getComputedStyle(e), r = e.getBoundingClientRect();
            if (!e.getClientRects().length || s.visibility === 'hidden') continue;
            const name = e.localName + ' ' + JSON.stringify((e.getAttribute('aria-label') || e.textContent).trim().slice(0, 30));
            if (r.left < p.left - 1 || r.right > p.right + 1) out.push(name + ' ' + round(r).join('..'));
            if (e.localName !== 'h2' && (r.width < 24 || r.height < 24)) small.push(name + ' ' + Math.round(r.width) + 'x' + Math.round(r.height));
        }
        const title = pane.querySelector('[data-pane-body] h2, [data-den-menu]');
        const tip = document.querySelector('[data-rail-tip]')?.getBoundingClientRect();
        return { vw: document.documentElement.clientWidth, narrow: !pane.inert && document.querySelector('[data-pane=chan]').inert, pane: round(p), rail: round(rail), body: round(body), out, small,
            stops: [...pane.querySelectorAll('[data-rail] button')].map((x) => Math.round(x.getBoundingClientRect().width)).join(),
            sideways: pane.scrollWidth > pane.clientWidth + 1 || row.scrollLeft !== 0, title: title && [title.textContent.trim().slice(0, 20), title.clientWidth, title.scrollWidth],
            tip: tip ? round(tip) : null };
    })())`;
    try {
        for (const width of [360, 320]) {
            await windowAt([width, 700]);
            for (const place of ['den', 'dms']) {
                await open('');
                await waitFor(() => b.eval(`!!${TILE(den)} && !!document.querySelector('nav[aria-label=Channels]') && !document.querySelector('[data-pane=list]').inert`), "the den's list");
                if (place === 'dms') {
                    await clickOn(SLOT, "the rail's DMs slot");
                    await waitFor(() => b.eval(`location.pathname === '/' && !!document.querySelector('[data-dms-list]')`), 'the DMs list');
                }
                const over = await at(TILE(den));
                await b.move(over[0], over[1]);
                await may(waitFor(() => b.eval(`!!document.querySelector('[data-rail-tip]')`), "the tile's tip", 3000));
                const f = JSON.parse(await b.eval(FITS));
                await shot(`rail-${width}-${place}`);
                await b.move(over[0] + 200, over[1] + 300);
                const paneWidth = Math.round(width * 0.85);
                c.report(f.vw === width && f.narrow && f.pane[0] === 0 && Math.abs(f.pane[1] - paneWidth) <= 1 && f.rail.join() === '0,56' && f.body[0] === 56 && f.body[1] === f.pane[1] &&
                    f.out.length === 0 && f.small.length === 0 && /^(40,)+40$/.test(f.stops) && !f.sideways && !!f.tip && f.tip[0] >= 56 && f.tip[1] <= width,
                `at ${width} pixels, ${place === 'den' ? "a den's list" : 'the DMs list'}: the rail takes 56 pixels of the list pane's ${paneWidth}, the list the rest, every stop 40 wide, nothing past the pane's edges or under 24 pixels, nothing scrolling sideways, and a tile's tip inside the window; its title has ${f.title?.[1]} pixels for its ${f.title?.[2]}: ${
                    JSON.stringify(f)}`);
            }
        }
    } finally {
        await windowAt(null);
    }

    step("the rail's line, level with the list's head's");
    // The line under the DMs slot runs on from the line under the list's
    // head, in a den's list and in the DMs', whatever a theme's sizes make
    // of the head's buttons: the generator's largest and smallest too.
    const LEVEL = `JSON.stringify((() => {
        const pane = document.querySelector('[data-pane=list]');
        const bottom = (e) => (e ? Math.round(e.getBoundingClientRect().bottom * 2) / 2 : null);
        return [bottom(pane.querySelector('[data-rail-head]')), bottom(pane.querySelector('[data-list-head]'))];
    })())`;
    const levels = [];
    try {
        for (const place of ['den', 'dms']) {
            await open('');
            await waitFor(() => b.eval(`!!${TILE(den)} && !!document.querySelector('nav[aria-label=Channels]')`), "the den's list");
            if (place === 'dms') {
                await clickOn(SLOT, "the rail's DMs slot");
                await waitFor(() => b.eval(`location.pathname === '/' && !!document.querySelector('[data-dms-list]')`), 'the DMs list');
            }
            for (const size of ['', '0.3125rem', '0.1875rem']) {
                await b.eval(`(document.documentElement.style.${size ? `setProperty('--size-field', '${size}')` : `removeProperty('--size-field')`}, true)`);
                await sleep(200);
                const [rail, list] = JSON.parse(await b.eval(LEVEL));
                levels.push({ place, size: size || 'default', rail, list });
                if (!size) await shot(`level-${place}`);
            }
        }
    } finally {
        await b.eval(`(document.documentElement.style.removeProperty('--size-field'), true)`);
    }
    // In the DMs place the slot is ringed, and under the keyboard's focus
    // outlined too: the ring inside its face, the outline 2 pixels off it,
    // within the 4 the head leaves over it.
    await b.eval(`(${SLOT}.focus(), true)`);
    await b.key('ArrowDown');
    await b.key('ArrowUp');
    await sleep(200);
    const focus = JSON.parse(await b.eval(`JSON.stringify((() => {
        const s = ${SLOT}, cs = getComputedStyle(s), face = getComputedStyle(s.firstElementChild);
        return { focused: document.activeElement === s && s.matches(':focus-visible'), current: s.getAttribute('aria-current'),
            outline: [cs.outlineStyle, cs.outlineWidth, cs.outlineOffset].join(' '), inside: face.boxShadow.includes('inset'), over: Math.round(s.getBoundingClientRect().top) };
    })())`));
    await shot('level-focus');
    c.report(focus.focused && focus.current === 'page' && focus.outline === 'solid 2px 2px' && focus.inside && focus.over >= 4,
        `the DMs slot, shown and under the keyboard's focus, has its ring inside its face and its outline 2 pixels off it, in the room over it: ${JSON.stringify(focus)}`);
    c.report(levels.length === 6 && levels.every((l) => l.rail !== null && l.rail === l.list),
        `the line under the DMs slot ends where the line under the list's head does, in a den's list and the DMs', at a theme's default, largest and smallest sizes: ${JSON.stringify(levels)}`);
} catch (e) {
    c.fail(e);
    await shot('failed').catch(() => {});
} finally {
    await Promise.race([b.close(), sleep(5000)]);
    c.finish();
}

// The link check: two people who share two dens. Alice and bob are each in
// alice's den and in Second Den, which carol's install hosts, their
// installs connected to both, and neither install counts anyone as one
// person: bob's DMs list holds alice's DM at each den as a row of its own,
// and her card in Second Den names no other den. Bob links her accounts by
// hand: her card's Link with another account opens a picker offering her
// account in Voice Den alone, none of Second Den's and none of his own,
// which its search box finds; picked, his install counts her as one person
// while hers counts nobody, her card says she's also in Voice Den, with
// Separate beside it, and his DMs list holds one row for her. Linked, the
// picker offers nothing of a den she has an account in, on her card nor on
// carol's. Separate on her card takes them apart, two rows again, and her
// row's menu links them again, its picker offering her account and
// carol's in Second Den. So her DMs with bob at the two dens are one
// conversation on his page: he writes to her at each den, through the den
// the box over his message box names, picked where it names the other,
// which her install reads there and not at the other, and reads her
// answer; his DMs list holds one row for her, found by either DM, naming
// both dens with their hosts. Opened at Second Den's address with her
// newest through Voice Den, the box starts at Voice Den, and the row's
// click goes to Voice Den's address, the box keeping its words. In the
// conversation her messages through each den show in order, a line naming
// the den and its host where the den changes, the box following each while
// it's empty, and his goes through it; words typed hold it as hers arrive;
// a pick moves it, and holds as hers arrive; Reply on a message of the
// other den moves it there, the reply landing there quoting it. Filler at
// the den behind gives his next message through each den one ID, and an
// edit, a reaction and a delete on each leave the other den's of that ID
// as it was. Beside it each den is listed with its host, Compare codes and
// time, the header names both, and a time set at one den shows in the box
// there alone. Second Den taking Voice Den's name, the lines, the box and
// the row tell them apart by their hosts. Separate in her row's menu, the
// conversation comes apart into two rows, the pane he had open keeping his
// words: aimed at the den that left, the box says so and sends nothing
// until he picks, and aimed at the den that stayed it's as it was; linked
// again, they're one row. His notes, made at both dens, are one row at the
// den of his newest note and one conversation, a note kept there alone.
// The switcher lists alice once, with both dens, and Forward, on a message
// of Second Den's, lists her once through Voice Den, where her newest came,
// and the forward lands there alone. Then, carol's install stopped, bob's
// conversation with alice shows what his install kept of Second Den under
// a line saying it's offline, the box staying on it, where Enter sends
// nothing through Voice Den, until he picks Voice Den, through which his
// message goes; and Start over everywhere, in the settings' System, asks
// Voice Den's password and says Second Den is offline, starts over at
// Voice Den, which gives him a new identity, shows the new DM recovery key
// once, which Copy lets Done past, says nothing of a link, and leaves
// Second Den to finish; once it connects, the notices strip's Finish takes
// its password and shows a key of that den's own in the page's place, which
// Copy lets Done past; the line goes, and Second Den gives him a new
// identity too.
//
// What the installs hold is read through their APIs, in lines of its own,
// so a line about the page says only what it showed.
//
//   run.sh link chromium|firefox
import { setTimeout as sleep } from 'node:timers/promises';
import { BOB, CLOSE_CARD, HOME, checks, closeSettings, launch, lib, openDMs, openSettings, pair, paired, waitFor } from './browsers.mjs';
import { VIA_ROW, dmsRowOf, fromRowMenu, openNotes, pickVia, rowOf, runOf, viaOf, viaOptions } from './screens.mjs';

const [, , which] = process.argv;
const { DEN: den, SECOND_DEN: second, LOBBY: lobby, DM: dm, SECOND_DM: secondDM } = process.env;
const c = checks();
const q = (s) => JSON.stringify(s);
const api = (who, path) => JSON.parse(lib('api', who, 'GET', path));
const BOB_PAGE = `http://localhost:${BOB.port}`;
const COMPOSER = `document.querySelector('textarea[placeholder^="Message "]')`;
const NOTE_BOX = `document.querySelector('textarea[placeholder="Write a note"]')`;
// The dens, by the names their preps give them, each with the DM alice and
// bob have there, the instance that hosts it, and its address's host, as
// bob's dens list gives it, by which the page tells dens of one name apart.
const DENS = [{ id: den, name: 'Voice Den', dm, host: 'm2a', at: '' }, { id: second, name: 'Second Den', dm: secondDM, host: 'm2c', at: '' }];
const [VOICE, SECOND] = DENS;
const nameOf = (id) => DENS.find((d) => d.id === id)?.name || id;
const atOf = (id) => DENS.find((d) => d.id === id)?.at || '';
const otherOf = (d) => DENS.find((x) => x !== d);
// Each den's DM, as the DMs list keys a thread.
const KEYS = DENS.map((d) => `${d.id}:${d.dm}`);
const until = (fn, what, ms = 20000) => waitFor(fn, what, ms).then(() => true, () => false);
const button = (scope, text) => `[...(${scope}).querySelectorAll('button')].find((x) => x.textContent.trim() === ${q(text)})`;
const words = (x) => `(${x}).innerText.replace(/\\s+/g, ' ').trim()`;
// setValue sets a field's value as typing would, for Preact to hear.
const setValue = (field, value) => `(() => { const el = ${field}; const set = Object.getOwnPropertyDescriptor(el.constructor.prototype, 'value').set;
    set.call(el, ${q(value)}); el.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`;
// The clipboard copies to a list the page holds, rather than to the
// browser's, which a headless one may refuse.
const COPY_HERE = `(() => { window.copied = []; navigator.clipboard.writeText = async (t) => { window.copied.push(t); }; return true; })()`;

// An install's dens list: each den's state and whether Start over
// everywhere waits to finish there, and the people it counts as one.
const listed = (who) => api(who, '/api/dens');
const denIn = (who, id) => listed(who).dens.find((d) => d.den_id === id);
// standing says how each of an install's dens stands, for a report.
const standing = (who) => listed(who).dens.map((d) => `${nameOf(d.den_id)} ${d.state}${d.start_over ? ', start_over' : ''}`).join('; ');
// One person's accounts, as the people list names them, by den and member,
// and whose they are, for a report.
const names = new Map();
const accountKey = (a) => `${a.den_id}:${a.member_id}`;
const groupKey = (g) => g.map(accountKey).sort().join(',');
const people = (who) => listed(who).people || [];
const asOne = (who, accounts) => people(who).some((g) => groupKey(g) === groupKey(accounts));
const groups = (who) => people(who).map((g) => g.map((a) => `${names.get(accountKey(a)) || a.member_id} in ${nameOf(a.den_id)}`).join(' + ')).join('; ') || 'none';
// ids holds alice's, bob's and carol's accounts, each { den_id, member_id };
// account is one of them at a den, and keyOf its key.
const ids = {};
const account = (who, d) => ids[who]?.find((a) => a.den_id === d.id) || {};
const keyOf = (who, d) => accountKey(account(who, d));
// code is bob's identity at a den as the den gives it to his install,
// compared and never printed.
const code = (id) => api('bob', `/api/dens/${id}/state`).me?.identity || '';

let b;
const shot = (name) => b.shot(`${HOME}/shot-link-${which}-${name}.png`);
// press clicks what x names once it's there, or says what it waited for.
async function press(x, what, ms = 10000) {
    await waitFor(() => b.eval(`!!(${x})`), what, ms);
    await b.eval(`(${x}).click(), true`);
}
// stage runs a step of the check: one that throws is reported by its name,
// and the next goes on from a page of its own.
async function stage(name, fn) {
    console.error(`.. ${name}`);
    try {
        await fn();
    } catch (e) {
        c.report(false, `${name}: ${e.message}`);
    }
}
// alsoIn reads a profile card on bob's page: whose it is, by the @name it
// shows, the dens its Also in names, the dens a Separate stands beside,
// and whether it offers Link with another account.
const alsoIn = (scope) => b.eval(`JSON.stringify((() => { const p = ${scope}; if (!p) return null;
    return { who: [...p.querySelectorAll('p')].map((e) => e.textContent.trim()).find((t) => t.startsWith('@')) || '', also: !!p.querySelector('[data-also-in]'),
        dens: [...p.querySelectorAll('[data-also-in-den]')].map((e) => e.dataset.alsoInDen), separate: [...p.querySelectorAll('[data-separate]')].map((e) => e.dataset.separate),
        link: !!p.querySelector('[data-link-account]') }; })())`).then(JSON.parse);
const alsoSaid = (p) => q(p && { ...p, dens: p.dens.map(nameOf), separate: p.separate.map(nameOf) });

// A member's card, from Second Den's members beside its lobby, and the
// picker of an account to link that the card opens, or a row of the DMs
// list does: offered lists the accounts it offers, each as den:member.
const CARD = `document.querySelector('[role=dialog][aria-label="Profile"]')`;
const LINK_ACCOUNT = `${CARD}?.querySelector('[data-link-account]')`;
const PICKER = `document.querySelector('[data-link-picker]')`;
const SEARCH = `(() => { const e = document.querySelector('[data-link-picker] [data-link-search]'); return e?.matches('input') ? e : e?.querySelector('input'); })()`;
const pickOf = (key) => `document.querySelector(${q(`[data-link-picker] [data-link-pick="${key}"]`)})`;
const offered = () => b.eval(`JSON.stringify([...((${PICKER})?.querySelectorAll('[data-link-pick]') || [])].map((e) => e.dataset.linkPick))`).then(JSON.parse);
const accountSaid = (key) => `${names.get(key) || key} in ${nameOf(key.split(':')[0])}`;
const offeredSaid = (keys) => (typeof keys === 'string' ? keys : q(keys.map(accountSaid)));
const sameSet = (xs, ys) => xs.length === ys.length && xs.every((x) => ys.includes(x));

// openCard opens a member's card from Second Den's members, beside its
// lobby, and gives what alsoIn reads of it, once ready says it holds what
// the caller looks for or a few seconds have gone; closeCard closes it,
// and the picker over it.
const MEMBER = (name) => `[...document.querySelectorAll('nav[aria-label=Members] button')].find((x) => x.textContent.includes(${q(name)}))`;
const MEMBERS_SHOWN = `(() => { const n = document.querySelector('nav[aria-label=Members]'); return !!n && !n.closest('[inert]') && n.getClientRects().length > 0; })()`;
async function openCard(name, username, ready = () => true) {
    if ((await b.eval('location.pathname')) !== `/den/${second}/${lobby}`) {
        await b.go(`${BOB_PAGE}/den/${second}/${lobby}`);
        await waitFor(() => b.eval(`!!${COMPOSER}`), "Second Den's lobby");
    }
    if (!(await until(() => b.eval(MEMBERS_SHOWN), "Second Den's members", 2500))) {
        await press(`document.querySelector('button[aria-label="Members"]')`, "the lobby's Members button");
    }
    await press(MEMBER(name), `${name} in Second Den's members`);
    await waitFor(async () => (await alsoIn(CARD))?.who === `@${username}` && b.eval(`!!${CARD}.querySelector('[data-member-since]')`), `${name}'s card`);
    // Also in and Link come from the dens list the card holds as it opens.
    await sleep(500);
    await until(async () => ready(await alsoIn(CARD)), `${name}'s card ready`, 3000);
    return alsoIn(CARD);
}
async function closeCard() {
    for (let i = 0; i < 3 && (await b.eval(`!!${PICKER} || !!${CARD}`)); i++) {
        await b.eval(CLOSE_CARD);
        await sleep(300);
    }
    await waitFor(async () => !(await b.eval(`!!${PICKER} || !!${CARD}`)), 'the card and the picker closed', 5000);
}

// listedIn waits for the picker and for its list to settle, and gives the
// accounts it offers with nothing searched.
async function listedIn() {
    await waitFor(() => b.eval(`!!${PICKER}`), 'the account picker');
    await until(async () => (await offered()).length > 0, "the picker's accounts", 3000);
    await sleep(500);
    return offered();
}
// The question a pick asks before anything is linked: the two accounts it
// names, each as den:member with its words, and its Link.
const ASK = `document.querySelector('[data-link-picker] [data-link-ask]')`;
const LINK = `document.querySelector('[data-link-picker] [data-link-confirm]')`;
const askedOf = () => b.eval(`JSON.stringify([...((${ASK})?.querySelectorAll('[data-link-side]') || [])].map((e) => ({ key: e.dataset.linkSide, text: e.textContent })))`).then(JSON.parse);
// namesBoth says whether the question names from, then key, each with its
// member's @name, its den's name and the den's host.
const namesBoth = (sides, from, key) => sides.length === 2 && [from, key].every((k, i) => {
    const id = k.split(':')[0];
    return sides[i].key === k && [`@${names.get(k)}`, denIn('bob', id).name, atOf(id)].every((t) => t && sides[i].text.includes(t));
});
// linkTo searches the picker, opened for the account from, for words that
// should leave key alone, picks it, and answers the question the pick asks
// with Link. It gives what the search left; what the question named, and
// whether that was both accounts with their dens and hosts; whether it
// held, nothing linked, through a click on Link a moment after the pick,
// where a double click's second lands; and whether Link closed the picker.
async function linkTo(from, key, search, picture = '') {
    await b.eval(setValue(SEARCH, search));
    let left = [];
    await until(async () => sameSet((left = await offered()), [key]), `the search leaving ${accountSaid(key)}`, 5000);
    await waitFor(() => b.eval(`!!${pickOf(key)}`), `${accountSaid(key)} in the picker`);
    const before = groups('bob');
    // The second click comes from a task of the page's own, so it lands
    // within the question's hold whatever this driver's pace.
    await b.eval(`((${pickOf(key)}).click(), setTimeout(() => ${LINK}?.click(), 150), true)`);
    let sides = [];
    await waitFor(async () => (sides = await askedOf()).length === 2, 'the question before the link', 5000);
    await sleep(800);
    const held = (await askedOf()).length === 2 && groups('bob') === before;
    if (picture) await shot(picture);
    await press(LINK, "the question's Link");
    return { left, sides: sides.map((x) => x.text), named: namesBoth(sides, from, key), held, closed: await until(async () => !(await b.eval(`!!${PICKER}`)), 'the picker closed', 10000) };
}
// SIDE is the profile beside a DM, in the members' place, where it shows.
const SIDE = `[...document.querySelectorAll('[data-profile]')].find((p) => !p.closest('[role=dialog]') && !p.closest('[inert]') && p.getClientRects().length > 0)`;
// UNDER is that profile as it shows under a dialog, which holds the page
// behind it inert.
const UNDER = `[...document.querySelectorAll('[data-profile]')].find((p) => !p.closest('[role=dialog]') && p.getClientRects().length > 0)`;

// fromDMsRow opens the ⋯ menu of a row of bob's DMs list, row being its
// button as dmsRowOf gives it, picks an item by its words, and gives the
// words of every item the menu held.
const ROW_ITEMS = `[...document.querySelectorAll('[role=menu][aria-label^="Options for"] [role=menuitem]')]`;
async function fromDMsRow(row, item) {
    await press(`(${row})?.closest('[data-dms-item]')?.querySelector('button[aria-label^="Options for"]')`, "the row's ⋯");
    await waitFor(() => b.eval(`${ROW_ITEMS}.length > 0`), "the row's menu", 5000);
    const items = await b.eval(`JSON.stringify(${ROW_ITEMS}.map((x) => x.textContent.trim()))`).then(JSON.parse);
    await press(`${ROW_ITEMS}.find((x) => x.textContent.trim() === ${q(item)})`, `${item} in the row's menu`);
    return items;
}

// A den's DM between alice and bob as alice's install reads it, opened:
// held lists it, heldOf names it for comparing before and after, each
// message's ID, revision, edit, words, the message it replies to and its
// sets of reactions, and find finds a message by its words. say writes in
// it as alice, and gives the message's den and ID.
const held = (d) => api('alice', `/api/dens/${d.id}/channels/${d.dm}/messages?limit=50`).messages;
const heldOf = (d) => q(held(d).map((m) => [m.id, m.revision, m.edited_at || 0, m.text, m.reply_to || '', m.dm_reactions || []]));
const find = (d, text) => held(d).find((m) => m.text === text);
const say = (d, text) => ({ den: d.id, text, id: JSON.parse(lib('api', 'alice', 'POST', `/api/dens/${d.id}/channels/${d.dm}/messages`, q({ nonce: lib('nonce'), text }))).id });

// The dens a part of the page names, each { den, name } with its host
// under key: asNamed says it names each den once, by its name, as name
// gives it, and its own host; saidDens says them for a report.
const asNamed = (list, key, name = (d) => d.name) => list.length === DENS.length && DENS.every((d) => list.some((x) => x.den === d.id && x.name === name(d) && x[key] === d.at));
const saidDens = (list) => q(list.map((x) => ({ ...x, den: nameOf(x.den) })));
const order = (list) => list.map((x) => x.den).join();
// rowDens reads the dens a DMs list's row names, headerDens those the
// header does, and dmsRows the DMs list's rows, each by its threads' keys.
const rowDens = (row) => b.eval(`JSON.stringify([...((${row})?.querySelectorAll('[data-dms-den]') || [])].map((e) => ({ den: e.dataset.dmsDen, name: e.textContent.trim(), title: e.title })))`).then(JSON.parse);
const headerDens = () => b.eval(`JSON.stringify([...document.querySelectorAll('header [data-header-den]')].map((e) => ({ den: e.dataset.headerDen, name: e.textContent.trim(), title: e.title })))`).then(JSON.parse);
const dmsRows = () => b.eval(`JSON.stringify([...document.querySelectorAll('[data-dms-list] [data-dms-row]')].map((r) => r.dataset.dmsThreads))`).then(JSON.parse);
const oneRow = (rs) => rs.length === 1 && rs[0].split(' ').sort().join(' ') === [...KEYS].sort().join(' ');
const twoRows = (rs) => rs.length === 2 && KEYS.every((k) => rs.includes(k));
// denRows counts the rows of a den a conversation's pane shows.
const denRows = (id) => b.eval(`document.querySelectorAll(${q(`[data-scroller] [data-den="${id}"]`)}).length`);

// write types words into a box, focused first, since a pick in the box's
// menu leaves the focus on its button; send sends what it holds, with
// words typed first where given; boxText is what it holds.
async function write(text, box = COMPOSER) {
    await b.eval(`${box}.focus(), true`);
    await b.type(text);
    await waitFor(() => b.eval(`${box}.value.endsWith(${q(text)})`), `${q(text)} in the box`, 5000);
}
async function send(text = '', box = COMPOSER) {
    if (text) await write(text, box);
    else await b.eval(`${box}.focus(), true`);
    await b.key('Enter');
}
const boxText = (box = COMPOSER) => b.eval(`${box}?.value ?? null`);
// SETTLE is how long a den is watched for what shouldn't reach it: a
// stray copy sent beside the right one may land a moment after it. none
// says what fn looks for never happened in that time, nor at its end.
const SETTLE = 1500;
async function none(fn, ms = SETTLE) {
    const end = Date.now() + ms;
    do {
        if (await fn()) return false;
        await sleep(250);
    } while (Date.now() < end);
    return !(await fn());
}
// lands waits for words of bob's in a den's DM on alice's install, and
// says whether they came there, and whether, then or in the settle after,
// to the other den's too.
async function lands(d, text) {
    const there = await until(() => !!find(d, text), `${q(text)} in ${d.name}'s DM`, 15000);
    return { there, stray: !(await none(() => !!find(otherOf(d), text))) };
}
// aim picks a den in the box's menu unless the box names it already.
async function aim(d) {
    if ((await viaOf(b))?.den !== d.id) await pickVia(b, d.id);
    return viaAt(d.id);
}
// shows waits for a message of alice's on bob's page, by its den and ID.
const shows = (m) => until(() => b.eval(`!!${rowOf(m.den, m.id)}`), `${q(m.text)} on bob's page`, 15000);
// viaAt waits for the box to name a den, and gives what it shows then;
// viaNames says the box names a den by its name and host.
async function viaAt(id, ms = 5000) {
    await until(async () => (await viaOf(b))?.den === id, `the box at ${nameOf(id)}`, ms);
    return viaOf(b);
}
const viaNames = (v, d) => !!v && v.den === d.id && v.name === d.name && v.host === d.at;
const viaSaid = (v) => q(v && { ...v, den: nameOf(v.den), stranded: v.stranded && nameOf(v.stranded) });
const optionsSaid = (os) => q(os.map((o) => ({ ...o, den: nameOf(o.den) })));

// linesWrong says what's wrong with a conversation's lines naming its
// dens, read by runOf: one above the first row and one where the den
// changes, none between two rows of a den, each naming its den, as names
// calls it, and its own host. A den's own line stands under its den's, so
// the row after one of another den's needs its den named again.
function linesWrong(run, names = nameOf) {
    const bad = [];
    let den = null;
    let line = null;
    for (const e of run) {
        if (e.line !== undefined) {
            if (e.name !== names(e.line) || e.host !== atOf(e.line)) bad.push(`a line of ${nameOf(e.line)} reads ${q(e.name)} at ${q(e.host)}`);
            line = e;
            continue;
        }
        if (e.own) {
            if (line) den = line.line;
            line = null;
            continue;
        }
        if (e.den !== den && line?.line !== e.den) bad.push(`no line of ${nameOf(e.den)} over ${e.uid}`);
        if (e.den === den && line) bad.push(`a line between two rows of ${nameOf(e.den)}, over ${e.uid}`);
        den = e.den;
        line = null;
    }
    if (!run.some((e) => e.uid)) bad.push('no rows');
    return bad;
}

// What a step leaves for a later one: whether carol's install is stopped,
// and bob's identity at each den before Start over everywhere.
let stopped = false;
let voiceCode = null;
let secondCode = null;
// The key Start over everywhere showed, which a den finished later doesn't
// get.
let pressKey = '';

try {
    for (const who of ['alice', 'bob']) {
        const mine = api(who, '/api/dens').dens;
        const states = DENS.map((d) => `${d.name} ${mine.find((x) => x.den_id === d.id)?.state || 'missing'}`);
        c.report(states.every((s) => s.endsWith(' connected')), `${who}'s install is in both dens: ${states.join(', ')}`);
    }
    for (const d of DENS) {
        const members = api('bob', `/api/dens/${d.id}/state`).members.map((m) => m.username);
        c.report(members.includes('alice') && members.includes('bob'), `${d.name} holds them both: ${members.join(', ')}`);
    }
    for (const who of ['alice', 'bob']) {
        ids[who] = DENS.map((d) => ({ den_id: d.id, member_id: api(who, `/api/dens/${d.id}/state`).me.id }));
        for (const a of ids[who]) names.set(accountKey(a), who);
    }
    // Carol is in Second Den alone, which her install hosts.
    ids.carol = [{ den_id: second, member_id: api('bob', `/api/dens/${second}/state`).members.find((m) => m.username === 'carol')?.id }];
    names.set(accountKey(ids.carol[0]), 'carol');
    for (const d of DENS) d.at = new URL(denIn('bob', d.id).url).host;
    c.report(!people('alice').length && !people('bob').length,
        `before bob links anyone, neither install counts anyone as one person: alice's ${groups('alice')}, bob's ${groups('bob')}`);
    b = await launch(which, which === 'chromium' ? 9631 : 9632);
    await pair(b, BOB);

    await stage('nothing linked: two rows, and her card names no other den', async () => {
        const tag = Date.now().toString(36);
        // Alice writes in each DM, which gives each a row on bob's page.
        for (const d of DENS) {
            const m = say(d, `before the link, through ${d.name} ${tag}`);
            await waitFor(() => api('bob', `/api/dens/${d.id}/channels/${d.dm}/messages?limit=5`).messages.some((x) => x.id === m.id), `her message in ${d.name} on bob's install`);
        }
        await b.go(`${BOB_PAGE}/`);
        await openDMs(b);
        let shown = [];
        const two = await until(async () => twoRows((shown = await dmsRows())), "a row for each of alice's DMs in bob's DMs list");
        const named = [];
        for (const d of DENS) named.push(await rowDens(dmsRowOf(d.id, d.dm)));
        await shot('apart');
        c.report(two && DENS.every((d, i) => named[i].length === 1 && named[i][0].den === d.id),
            `bob's DMs list holds alice's DM at each den as a row of its own (${shown.length} rows), each naming its den: ${named.map(saidDens).join(', ')}`);
        const hers = await openCard('Alice', 'alice', (p) => p.link);
        c.report(!hers.also && !hers.dens.length && !hers.separate.length && hers.link,
            `alice's card in Second Den names no other den, and offers Link with another account: ${alsoSaid(hers)}`);
        await closeCard();
        const own = await openCard('Bob', 'bob');
        c.report(!own.also && !own.dens.length && !own.link, `bob's own card names none of his other dens, and offers no link: ${alsoSaid(own)}`);
        await closeCard();
    });

    await stage("bob links alice's accounts from her card", async () => {
        await openCard('Alice', 'alice', (p) => p.link);
        await press(LINK_ACCOUNT, "her card's Link with another account");
        const all = await listedIn();
        await shot('picker');
        c.report(sameSet(all, [keyOf('alice', VOICE)]),
            `the picker from her card in Second Den offers her account in Voice Den alone, none of Second Den's and none of bob's own: ${offeredSaid(all)}`);
        const { left, sides, named, held, closed } = await linkTo(keyOf('alice', SECOND), keyOf('alice', VOICE), 'ali', 'question');
        c.report(named && held,
            `a pick asks before it links, naming her account in Second Den and the one in Voice Den, each with its den and the den's host (${q(sides)}), and a click on Link a moment after the pick links nothing (${held})`);
        c.report(sameSet(left, [keyOf('alice', VOICE)]) && closed, `its search box finds her account in Voice Den (${offeredSaid(left)}), and Link closes the picker (${closed})`);
        const one = await until(() => asOne('bob', ids.alice), "bob's install counting alice as one person", 10000);
        c.report(one && people('bob').length === 1, `bob's install counts her two accounts as one person: ${groups('bob')}`);
        // A link is the install's that made it: no den hears of it.
        c.report(!people('alice').length, `alice's install counts nobody as one person: ${groups('alice')}`);
        await closeCard();
        const hers = await openCard('Alice', 'alice', (p) => p.dens.length > 0);
        c.report(hers.dens.join() === den && hers.separate.join() === den, `her card, opened again, says she's also in Voice Den, with Separate beside it: ${alsoSaid(hers)}`);
        await shot('also-in-card');
        await closeCard();
        await b.go(`${BOB_PAGE}/`);
        await openDMs(b);
        const joined = await until(async () => oneRow(await dmsRows()), "one row for alice in bob's DMs list", 15000);
        c.report(joined, `bob's DMs list holds one row for her: ${(await dmsRows()).length} rows`);
    });

    await stage('linked, the picker offers nothing of a den she has an account in', async () => {
        // With two dens both cards' pickers are left empty: hers, since she
        // has an account in each, and carol's, since alice's in Voice Den
        // has one in Second Den beside it. A card may leave Link out then.
        const left = {};
        for (const [name, username] of [['Alice', 'alice'], ['Carol', 'carol']]) {
            const card = await openCard(name, username, (p) => p.link);
            if (card.link) {
                await press(LINK_ACCOUNT, `${name}'s Link with another account`);
                left[username] = await listedIn();
            } else {
                left[username] = 'no Link with another account';
            }
            await closeCard();
        }
        const nothing = (x) => typeof x === 'string' || x.length === 0;
        c.report(nothing(left.alice), `linked, her card offers no account to link, having one in each den: ${offeredSaid(left.alice)}`);
        c.report(nothing(left.carol),
            `nor does carol's, where her account in Voice Den would make one person of two accounts in Second Den, hers and carol's: ${offeredSaid(left.carol)}`);
    });

    await stage('Separate on her card', async () => {
        await openCard('Alice', 'alice', (p) => p.separate.includes(den));
        await press(`${CARD}?.querySelector('[data-separate=${q(den)}]')`, 'Separate beside Voice Den on her card');
        const apart = await until(() => !people('bob').length, "bob's install counting alice apart", 10000);
        c.report(apart, `Separate beside Voice Den on her card leaves bob's install counting nobody as one person: ${groups('bob')}`);
        await closeCard();
        const hers = await openCard('Alice', 'alice');
        c.report(!hers.also && !hers.dens.length && !hers.separate.length, `her card, opened again, names no other den: ${alsoSaid(hers)}`);
        await closeCard();
        await b.go(`${BOB_PAGE}/`);
        await openDMs(b);
        const two = await until(async () => twoRows(await dmsRows()), "a row for each of alice's DMs again", 15000);
        c.report(two, `bob's DMs list holds a row for each of her DMs again: ${(await dmsRows()).length} rows`);
    });

    await stage('Link with another account beside her DM', async () => {
        // Her profile beside the DM, open or behind its header's button.
        await b.go(`${BOB_PAGE}/den/${den}/${dm}`);
        await waitFor(() => b.eval(`!!${COMPOSER}`), "bob's DM with alice at Voice Den");
        if (!(await until(() => b.eval(`!!${SIDE}`), 'her profile beside the DM', 2500))) {
            await press(`document.querySelector('button[aria-label="Profile"]')`, "the DM's Profile button");
        }
        await waitFor(async () => (await alsoIn(SIDE))?.who === '@alice', 'her profile beside the DM');
        await until(async () => (await alsoIn(SIDE)).link, 'its Link with another account', 3000);
        const beside = await alsoIn(SIDE);
        await press(`${SIDE}?.querySelector('[data-link-account]')`, 'Link with another account beside her DM');
        const all = await listedIn();
        await shot('picker-beside-dm');
        const stays = (await alsoIn(UNDER))?.who === '@alice';
        c.report(beside.link && sameSet(all, [keyOf('alice', SECOND), keyOf('carol', SECOND)]) && stays,
            `her profile beside her DM at Voice Den offers Link with another account (${beside.link}), its picker offers her account and carol's in Second Den (${offeredSaid(all)}), and the profile stays under it (${stays})`);
        await b.eval(`(document.querySelector('[data-link-picker] button[aria-label="Close"]')?.click(), true)`);
        await waitFor(async () => !(await b.eval(`!!${PICKER}`)), 'the picker closed', 5000);
        c.report(!people('bob').length, `closed with nobody picked, the picker links nobody: ${groups('bob')}`);
    });

    await stage("bob links them again from her row's menu", async () => {
        // From her row at Voice Den, the picker offers Second Den's accounts
        // but bob's own.
        await b.go(`${BOB_PAGE}/`);
        await openDMs(b);
        const items = await fromDMsRow(dmsRowOf(den, dm), 'Link with another account');
        const all = await listedIn();
        c.report(!items.some((x) => x.startsWith('Separate')) && sameSet(all, [keyOf('alice', SECOND), keyOf('carol', SECOND)]),
            `her row's menu at Voice Den holds Link with another account and no Separate (${q(items)}), and its picker offers her account and carol's in Second Den, none of Voice Den's and not bob's own: ${offeredSaid(all)}`);
        const { left, sides, named, held, closed } = await linkTo(keyOf('alice', VOICE), keyOf('alice', SECOND), 'ali');
        c.report(sameSet(left, [keyOf('alice', SECOND)]) && named && held && closed,
            `its search box narrows it to her account in Second Den (${offeredSaid(left)}), the pick asks first, naming both (${q(sides)}), and Link closes the picker (${closed})`);
        const one = await until(() => asOne('bob', ids.alice), "bob's install counting alice as one again", 10000);
        const row = await until(async () => oneRow(await dmsRows()), 'one row for alice', 15000);
        c.report(one && row, `bob's install counts her as one person again (${groups('bob')}), and his DMs list holds one row for her (${row})`);
    });

    await stage('a DM at each den, through the den the box names', async () => {
        const tag = Date.now().toString(36);
        for (const d of DENS) {
            await b.go(`${BOB_PAGE}/den/${d.id}/${d.dm}`);
            await waitFor(() => b.eval(`!!${COMPOSER} && !!${VIA_ROW}`), `bob's DM with alice in ${d.name}, one conversation`);
            // The box starts at the den the newest message came through,
            // which the next stage reads; here it's aimed at the den written
            // to.
            const v = await aim(d);
            const line = `to alice in ${d.name} ${tag}`;
            await send(line);
            const went = await lands(d, line);
            const answer = say(d, `to bob in ${d.name} ${tag}`);
            const shown = await shows(answer);
            c.report(viaNames(v, d) && shown,
                `in ${d.name}, bob writes through the box naming it with its host (${viaSaid(v)}), and his page shows her answer as ${d.name}'s (${shown})`);
            c.report(went.there && !went.stray, `alice's install reads what bob wrote in their DM in ${d.name} (${went.there}), and not in ${otherOf(d).name}'s (${!went.stray})`);
        }
        // A DM shows in the DMs place, whose list holds every den's: alice's
        // two are one row, found by either, which opens the one her answer
        // came through last and names it first, each den with its host,
        // beside a tile for each den on the rail.
        const ROW = dmsRowOf(den, dm);
        const place = JSON.parse(await b.eval(`JSON.stringify({
            rows: document.querySelectorAll('[data-dms-list] [data-dms-row]').length, same: !!${ROW} && ${ROW} === ${dmsRowOf(second, secondDM)},
            opens: (${ROW})?.dataset.dmsRow || '',
            tiles: ${q(DENS.map((d) => d.id))}.map((id) => { const t = document.querySelector('[data-rail-den="' + id + '"]'); return t ? t.getAttribute('aria-current') || 'there' : 'missing'; }),
            slot: document.querySelector('[data-rail-dms]')?.getAttribute('aria-current') || '' })`));
        const named = await rowDens(ROW);
        c.report(place.rows === 1 && place.same && place.opens === KEYS[1] && asNamed(named, 'title') && order(named) === `${second},${den}`
            && place.tiles.join('|') === 'there|there' && place.slot === 'page',
        `bob's DMs list holds one row for alice, found by either den's DM, opening Second Den's, where her answer came last, and naming both dens with their hosts, Second Den first (${saidDens(named)}), the DMs slot ringed on the rail and a tile for each den beside it: ${q({ ...place, opens: nameOf(place.opens.split(':')[0]) })}`);
        await b.shot(`${HOME}/shot-link-${which}.png`);
    });

    await stage('the box starts at the den the newest message came through', async () => {
        const tag = Date.now().toString(36);
        // The newest message comes through Voice Den, and the conversation
        // opens at Second Den's address: the box is read once, as its rows
        // are drawn, with nothing waited for of it and nothing picked.
        const newest = say(VOICE, `newest through Voice Den ${tag}`);
        await waitFor(() => api('bob', `/api/dens/${den}/channels/${dm}/messages?limit=5`).messages.some((x) => x.id === newest.id), "her message on bob's install");
        await b.go(`${BOB_PAGE}/den/${second}/${secondDM}`);
        await waitFor(() => b.eval(`!!${COMPOSER} && !!${VIA_ROW} && !!${rowOf(den, newest.id)}`), "the conversation at Second Den's DM, her message through Voice Den drawn");
        const started = await viaOf(b);
        c.report(viaNames(started, VOICE), `opened at Second Den's DM with the newest message through Voice Den, the box starts at Voice Den: ${viaSaid(started)}`);
        // One click on the DMs list's row goes to the newest thread's
        // address, and the pane stays through the move, with what its box
        // holds.
        const words = `kept through a click on the row ${tag}`;
        await write(words);
        await press(dmsRowOf(den, dm), "alice's row in bob's DMs list");
        const moved = await until(async () => (await b.eval('location.pathname')) !== `/den/${second}/${secondDM}`, 'the address moved', 10000);
        const after = { path: await b.eval('location.pathname'), text: await boxText(), via: await viaOf(b) };
        c.report(moved && after.path === `/den/${den}/${dm}`, `a click on alice's row in the DMs list goes to the newest thread's address, Voice Den's DM: ${q(after.path)}`);
        c.report(after.text === words && viaNames(after.via, VOICE), `the pane stays through the move, the box keeping its words (${q(after.text)}) and its den (${viaSaid(after.via)})`);
        await b.eval(setValue(COMPOSER, ''));
    });

    await stage('one conversation', async () => {
        const tag = Date.now().toString(36);
        await b.go(`${BOB_PAGE}/`);
        await openDMs(b);
        await press(dmsRowOf(den, dm), "alice's row in bob's DMs list");
        await waitFor(() => b.eval(`!!${COMPOSER} && !!${VIA_ROW}`), 'the conversation open');
        const at = await b.eval('location.pathname');
        const head = await headerDens();
        c.report(at === `/den/${den}/${dm}` && asNamed(head, 'title'),
            `the row opens one conversation at Voice Den's DM, the newest thread's (${q(at)}), the header naming both dens with their hosts: ${saidDens(head)}`);

        // Alice writes through each den in turn, the box starting at Voice
        // Den, where her newest came: empty and not aimed by bob, it follows
        // each to its den.
        const hers = [];
        for (const [i, d] of [SECOND, VOICE, SECOND, VOICE].entries()) {
            const m = say(d, `alice through ${d.name} ${i + 1} ${tag}`);
            const shown = await shows(m);
            hers.push({ ...m, shown, v: await viaAt(d.id) });
        }
        c.report(hers.every((m) => m.shown && viaNames(m.v, DENS.find((d) => d.id === m.den))),
            `alice's messages through Second Den, Voice Den, Second Den and Voice Den show on bob's page as each comes, the empty box following each to its den, named with its host: ${hers.map((m) => `${nameOf(m.den)} shown ${m.shown}, box ${viaSaid(m.v)}`).join('; ')}`);
        const run = await runOf(b);
        const spots = hers.map((m) => run.findIndex((e) => e.uid === `${m.den}/${m.id}`));
        const ordered = spots.every((x, i) => x > 0 && (i === 0 || x > spots[i - 1]));
        const headed = spots.every((x, i) => run[x - 1]?.line === hers[i].den);
        const wrong = linesWrong(run);
        await shot('conversation');
        c.report(ordered && headed && !wrong.length,
            `the four show in the order sent, each under a line naming its den with its host (${ordered}, ${headed}), one above the first row and one wherever the den changes${wrong.length ? `; wrong: ${wrong.slice(0, 4).join('; ')}` : ''}`);

        // Bob writes through the den the box followed to.
        const own = `bob through Voice Den ${tag}`;
        await send(own);
        const ownWent = await lands(VOICE, own);
        c.report(ownWent.there && !ownWent.stray, `bob's message goes through the box's den: alice's install reads it in Voice Den's DM (${ownWent.there}) and not in Second Den's (${!ownWent.stray})`);

        // Words typed and not sent hold the box as hers comes through the
        // other den.
        const typed = `bob picks Second Den ${tag}`;
        await write(typed);
        const fourth = say(SECOND, `alice through Second Den 4 ${tag}`);
        const arrived = await shows(fourth);
        const stayed = await viaOf(b);
        const kept = await boxText();
        c.report(arrived && viaNames(stayed, VOICE) && kept === typed,
            `with words typed, alice's message through Second Den comes (${arrived}) and the box stays at Voice Den (${viaSaid(stayed)}), the words still in it (${q(kept)})`);

        // A pick moves it, and the words go there.
        const options = await viaOptions(b);
        await pickVia(b, second);
        const picked = await viaAt(second);
        const still = await boxText();
        await send();
        const typedWent = await lands(SECOND, typed);
        c.report(options.length === 2 && options.every((o) => o.role === 'menuitemradio' && o.on === (o.den === den) && o.words === `${nameOf(o.den)} ${atOf(o.den)}`)
            && viaNames(picked, SECOND) && still === typed,
        `the box's menu lists both dens with their hosts, Voice Den checked (${optionsSaid(options)}); a pick of Second Den moves it (${viaSaid(picked)}), the words kept (${q(still)})`);
        c.report(typedWent.there && !typedWent.stray, `the words sent after the pick are in Second Den's DM on alice's install (${typedWent.there}), and not in Voice Den's (${!typedWent.stray})`);

        // After the pick, hers through Voice Den leaves it where it is.
        const fifth = say(VOICE, `alice through Voice Den 5 ${tag}`);
        const came = await shows(fifth);
        const holding = await viaOf(b);
        c.report(came && viaNames(holding, SECOND), `after the pick, alice's message through Voice Den comes (${came}) and the box stays at Second Den (${viaSaid(holding)})`);

        // Reply on hers through Voice Den moves the box there, and the reply
        // goes there, quoting it.
        await fromRowMenu(b, rowOf(den, fifth.id), 'Reply');
        const replying = await viaAt(den);
        const answer = `bob answers through Voice Den ${tag}`;
        await send(answer);
        const answerWent = await lands(VOICE, answer);
        const reply = find(VOICE, answer);
        const quoted = !!reply && (await until(() => b.eval(`!!(${rowOf(den, reply.id)})?.querySelector(':scope > button')?.textContent.includes(${q(fifth.text)})`), 'the quote on bob\'s page', 10000));
        c.report(viaNames(replying, VOICE) && replying.disabled && quoted,
            `Reply on alice's message through Voice Den moves the box there, its menu off while it holds the reply (${viaSaid(replying)}), and bob's page shows the reply quoting it (${quoted})`);
        c.report(answerWent.there && !answerWent.stray && reply?.reply_to === fifth.id,
            `the reply is in Voice Den's DM on alice's install (${answerWent.there}), naming her message (${reply?.reply_to === fifth.id}), and not in Second Den's (${!answerWent.stray})`);

        // One ID at both dens, made so: a den numbers its messages from 1
        // across its channels, so lines in a text channel at the den behind
        // bring its count up to the other's, and bob's next message through
        // each den takes the same ID. A request sent to the wrong den then
        // meets his message of that ID there, rather than nothing.
        lib('api', 'alice', 'POST', `/api/dens/${den}/channels`, q({ name: 'filler', kind: 'text' }));
        const filler = { [den]: await waitFor(() => api('alice', `/api/dens/${den}/state`).channels.find((x) => x.name === 'filler')?.id, "Voice Den's filler channel"), [second]: lobby };
        // fill writes a line in a den's filler channel as alice, and gives its
        // ID; a refusal is the den's limit on messages, which lifts within
        // seconds.
        const fill = async (d) => {
            for (let i = 0; ; i++) {
                try {
                    return BigInt(JSON.parse(lib('api', 'alice', 'POST', `/api/dens/${d.id}/channels/${filler[d.id]}/messages`, q({ nonce: lib('nonce'), text: 'filler' }))).id);
                } catch (e) {
                    if (i >= 10) throw e;
                    await sleep(1000);
                }
            }
        };
        const last = { [den]: await fill(VOICE), [second]: await fill(SECOND) };
        const counted = { [den]: String(last[den]), [second]: String(last[second]) };
        let filled = 0;
        for (; filled < 60 && last[den] !== last[second]; filled++) {
            const behind = last[den] < last[second] ? VOICE : SECOND;
            last[behind.id] = await fill(behind);
        }
        await aim(VOICE);
        const twinV = `twin through Voice Den ${tag}`;
        await send(twinV);
        await aim(SECOND);
        const twinS = `twin through Second Den ${tag}`;
        await send(twinS);
        await until(() => !!find(VOICE, twinV) && !!find(SECOND, twinS), "bob's two messages on alice's install", 15000);
        const mine = { [den]: find(VOICE, twinV), [second]: find(SECOND, twinS) };
        c.report(!!mine[den] && mine[den].id === mine[second]?.id,
            `bob's next message through each den takes one ID at both, Voice Den's ${mine[den]?.id} and Second Den's ${mine[second]?.id}, the dens' counts at ${counted[den]} and ${counted[second]} lined up by ${filled} more lines at the one behind`);

        // An edit, a reaction and a delete on the message of that ID at each
        // den: it reaches that den's, and the other den's DM, his message of
        // the same ID among it, stays as it was through a settle.
        const me = (d) => ids.bob.find((a) => a.den_id === d.id)?.member_id;
        const PICKER = `document.querySelector('[data-emoji-picker][aria-label="Add a reaction"]')`;
        const DELETE = `document.querySelector('[role=dialog][aria-label="Delete this message?"]')`;
        // Each does its action on bob's page, and gives what says it reached
        // the den.
        const acts = {
            edit: async (d) => {
                const m = mine[d.id];
                await fromRowMenu(b, rowOf(d.id, m.id), 'Edit');
                await waitFor(() => b.eval(`document.activeElement?.tagName === 'TEXTAREA' && document.activeElement.value === ${q(m.text)}`), 'the edit box', 5000);
                await b.type(' edited');
                await b.key('Enter');
                return () => held(d).find((x) => x.id === m.id)?.text === `${m.text} edited`;
            },
            reaction: async (d) => {
                const m = mine[d.id];
                await fromRowMenu(b, rowOf(d.id, m.id), 'Add reaction');
                await waitFor(() => b.eval(`!!${PICKER}?.querySelector('[data-emoji-tile]')`), 'the picker');
                await b.eval(setValue(`${PICKER}.querySelector('input[type=search]')`, 'thumbs up'));
                await press(`${PICKER}?.querySelector('[data-emoji-tile="👍"]')`, '👍 in the picker');
                return () => (held(d).find((x) => x.id === m.id)?.dm_reactions || []).some((s) => s.member_id === me(d) && s.emoji.includes('👍'));
            },
            delete: async (d) => {
                const m = mine[d.id];
                await fromRowMenu(b, rowOf(d.id, m.id), 'Delete');
                await press(button(DELETE, 'Delete'), "the dialog's Delete");
                return () => !held(d).some((x) => x.id === m.id);
            },
        };
        for (const [what, act] of Object.entries(acts)) {
            const seen = [];
            let good = true;
            for (const d of DENS) {
                const other = otherOf(d);
                const before = heldOf(other);
                try {
                    const reached = await until(await act(d), `the ${what} in ${d.name}'s DM`, 15000);
                    const alone = await none(() => heldOf(other) !== before);
                    good &&= reached && alone;
                    seen.push(`at ${d.name}, reached ${reached}, ${other.name}'s as it was ${alone}`);
                } catch (e) {
                    good = false;
                    seen.push(`at ${d.name}: ${e.message}`);
                }
            }
            c.report(good, `bob's ${what} on his message of ID ${mine[den]?.id} at each den reaches that den's DM, and leaves the other's, his message of that ID among it, as it was, as alice's install reads both: ${seen.join('; ')}`);
        }

        // Beside it, each den's own part: its name and host, its Compare
        // codes and its disappearing time.
        const SIDE = `document.querySelector('[data-thread-dens]')`;
        if (!(await until(() => b.eval(`!!${SIDE}`), 'each den beside the conversation', 2500))) {
            await press(`document.querySelector('header button[aria-label="Profile"]')`, "the conversation's Profile button");
        }
        const side = await waitFor(() => b.eval(`(() => { const s = ${SIDE}; return s && JSON.stringify([...s.querySelectorAll('[data-thread-den]')].map((r) => ({ den: r.dataset.threadDen,
            name: r.querySelector('[data-thread-den-name]')?.textContent.trim() || '', host: r.querySelector('[data-thread-den-host]')?.textContent.trim() || '',
            offline: !!r.querySelector('[data-thread-den-offline]'), compare: [...r.querySelectorAll('button')].some((x) => x.textContent.trim().startsWith('Compare codes')),
            expiry: !!r.querySelector('[data-expiry-setting]') }))); })()`), "each den's part beside the conversation").then(JSON.parse);
        await shot('beside');
        c.report(asNamed(side, 'host') && side.every((r) => !r.offline && r.compare && r.expiry),
            `beside the conversation each den has its part, naming it with its host, with its own Compare codes and disappearing time: ${saidDens(side)}`);

        // A time set at one den: the box says it at that den alone.
        const expiry = (after) => lib('api', 'bob', 'PUT', `/api/dens/${den}/dms/${dm}/expiry`, q({ expires_after: after }));
        try {
            expiry(86400);
            await aim(VOICE);
            const there = await until(async () => (await viaOf(b))?.expiry === 'Disappears after 1 day', "the box's time at Voice Den", 15000);
            const atVoice = await viaOf(b);
            const atSecond = await aim(SECOND);
            c.report(there && viaNames(atVoice, VOICE) && atSecond?.den === second && !atSecond.expiry,
                `with a day set at Voice Den, the box says so there (${viaSaid(atVoice)}) and nothing of it at Second Den (${viaSaid(atSecond)})`);
        } finally {
            expiry(0);
            await until(() => !api('bob', `/api/dens/${den}/state`).channels.find((x) => x.id === dm)?.expires_after, "Voice Den's DM's time off on bob's install", 15000);
        }
    });

    await stage("Second Den takes Voice Den's name", async () => {
        const rename = (name) => lib('api', 'carol', 'POST', `/api/dens/${second}/settings`, q({ name }));
        const ROW = dmsRowOf(den, dm);
        const lined = async () => new Set((await runOf(b)).filter((e) => e.line).map((e) => e.line)).size === 2;
        await b.go(`${BOB_PAGE}/den/${den}/${dm}`);
        await waitFor(async () => (await b.eval(`!!${COMPOSER} && !!${VIA_ROW} && !!${ROW}`)) && (await lined()), 'the conversation, with a line of each den');
        try {
            rename(VOICE.name);
            const took = await until(async () => {
                const lines = (await runOf(b)).filter((e) => e.line);
                const listed = await rowDens(ROW);
                return lines.length > 0 && lines.every((l) => l.name === VOICE.name) && listed.length === 2 && listed.every((x) => x.name === VOICE.name);
            }, "both dens named Voice Den on bob's page", 20000);
            const run = await runOf(b);
            const wrong = linesWrong(run, () => VOICE.name);
            const options = await viaOptions(b);
            await shot('one-name');
            // The box at Second Den, under the name it took.
            await pickVia(b, second);
            await viaAt(second);
            const v = await viaOf(b);
            const named = await rowDens(ROW);
            c.report(took && !wrong.length && new Set(run.filter((e) => e.line).map((e) => e.host)).size === 2 && v?.den === second && v.name === VOICE.name && v.host === SECOND.at
                && options.length === 2 && options.every((o) => o.words === `${VOICE.name} ${atOf(o.den)}`) && asNamed(named, 'title', () => VOICE.name),
            `with Second Den named Voice Den, bob's page tells the two apart by their hosts: the lines (${wrong.length ? wrong.slice(0, 3).join('; ') : 'each with its den\'s host'}), the box's menu (${optionsSaid(options)}), the box at Second Den (${viaSaid(v)}) and the DMs list's row (${saidDens(named)})`);
        } finally {
            rename(SECOND.name);
            const installed = await until(() => denIn('bob', second)?.name === SECOND.name, "Second Den's own name back on bob's install", 20000);
            c.report(installed, `Second Den takes its own name back on bob's install: ${denIn('bob', second)?.name}`);
        }
        const back = await until(async () => {
            const lines = (await runOf(b)).filter((e) => e.line === second);
            return lines.length > 0 && lines.every((l) => l.name === SECOND.name) && (await rowDens(ROW)).some((x) => x.den === second && x.name === SECOND.name);
        }, "Second Den's own name back on bob's page", 20000);
        c.report(back, `and on bob's page, its lines and the DMs list's row (${back})`);
    });

    await stage('the conversation comes apart, and back', async () => {
        const tag = Date.now().toString(36);
        // Separate in her row's menu takes her accounts apart on bob's
        // install the first time; unlink does it through his install's API
        // the second, and relink puts them together again.
        const unlink = () => lib('api', 'bob', 'POST', '/api/people/unlink', q(account('alice', VOICE)));
        // relink also says whether bob's install counts her as one again,
        // and whether his page then holds one row for her.
        const relink = async () => {
            if (!asOne('bob', ids.alice)) lib('api', 'bob', 'POST', '/api/people/link', q({ a: account('alice', VOICE), b: account('alice', SECOND) }));
            const counted = await until(() => asOne('bob', ids.alice), "bob's install counting alice as one again", 30000);
            return { counted, one: await until(async () => oneRow(await dmsRows()), 'one row for alice again', 15000) };
        };
        // copies counts a den's messages holding words, on alice's install.
        const copies = (d, text) => held(d).filter((m) => m.text === text).length;
        await b.go(`${BOB_PAGE}/den/${second}/${secondDM}`);
        await waitFor(async () => (await b.eval(`!!${COMPOSER} && !!${VIA_ROW}`)) && oneRow(await dmsRows()), "the conversation at Second Den's DM, one row in the DMs list");
        const path = await b.eval('location.pathname');
        try {
            // Aimed at Voice Den, the den that leaves a pane at Second Den's
            // address, with words in the box.
            await pickVia(b, den);
            await viaAt(den);
            const leaving = `kept as Voice Den leaves ${tag}`;
            await write(leaving);
            const items = await fromDMsRow(dmsRowOf(den, dm), 'Separate');
            const apart = await until(() => !asOne('bob', ids.alice), "bob's install counting alice apart", 30000);
            c.report(apart, `Separate in her row's menu (${q(items)}) leaves bob's install counting her two accounts apart: ${groups('bob')}`);
            const split = await until(async () => twoRows(await dmsRows()), "two rows in bob's DMs list", 15000);
            const stranded = await until(async () => (await viaOf(b))?.stranded === den, 'the box stranded at Voice Den', 10000);
            const v = await viaOf(b);
            const left = { path: await b.eval('location.pathname'), text: await boxText(), rows: await denRows(den) };
            await shot('stranded');
            c.report(split && stranded && left.path === path && left.text === leaving && left.rows === 0
                && v?.said === `${VOICE.name} is no longer part of this conversation. Pick a den to send through.`,
            `bob's DMs list holds two rows again (${split}); the pane he had open stays at Second Den's DM (${left.path === path}) with his words (${q(left.text)}), Voice Den's rows gone from it (${left.rows} left), and the box, aimed at Voice Den, says so: ${viaSaid(v)}`);

            // Nothing sends until he picks a den: the box keeps its words on
            // Enter, as it does when it refuses them, and no den gets them.
            await send();
            const nowhere = await none(() => DENS.some((d) => copies(d, leaving) > 0));
            const unsent = await boxText();
            c.report(nowhere, `after Enter in the stranded box, neither den's DM on alice's install gets the words through a settle: ${DENS.map((d) => `${d.name} ${copies(d, leaving)}`).join(', ')}`);
            await pickVia(b, second);
            const unstranded = await until(async () => !(await viaOf(b))?.stranded, 'the stranded line gone with the pick', 5000);
            const after = await boxText();
            await send();
            c.report(unsent === leaving && unstranded && after === leaving,
                `Enter keeps the words in the stranded box (${q(unsent)}); a pick of Second Den ends it (${unstranded}), the words kept (${q(after)})`);
            const there = await until(() => copies(SECOND, leaving) > 0, `${q(leaving)} in Second Den's DM`, 15000);
            const once = await none(() => copies(SECOND, leaving) !== 1 || copies(VOICE, leaving) !== 0);
            const sent = DENS.map((d) => copies(d, leaving));
            c.report(there && once && sent[0] === 0 && sent[1] === 1,
                `sent after the pick, the words are in Second Den's DM on alice's install once, and not in Voice Den's, through a settle: ${DENS.map((d, i) => `${d.name} ${sent[i]}`).join(', ')}`);

            // Linked again, one row, and the pane one conversation again, the
            // box where he picked it.
            const again = await relink();
            const joined = await until(async () => (await viaOf(b))?.den === second && (await denRows(den)) > 0, 'Voice Den back in the pane', 15000);
            const rejoined = await viaOf(b);
            c.report(again.counted, `linked again, bob's install counts her as one again: ${groups('bob')}`);
            c.report(again.one && joined && viaNames(rejoined, SECOND) && (await b.eval('location.pathname')) === path,
                `bob's DMs list holds one row again (${again.one}), and the pane is one conversation again, Voice Den's rows back, the box at Second Den as he picked it (${viaSaid(rejoined)})`);

            // Aimed at Second Den, which stays, with words in the box: as it
            // was, with nothing to say.
            const staying = `kept beside Second Den ${tag}`;
            await write(staying);
            unlink();
            const split2 = await until(async () => twoRows(await dmsRows()), "two rows in bob's DMs list again", 30000);
            const gone = await until(async () => (await denRows(den)) === 0, "Voice Den's rows gone from the pane", 10000);
            const now = { path: await b.eval('location.pathname'), text: await boxText(), via: await viaOf(b) };
            await send();
            c.report(split2 && gone && now.path === path && now.text === staying && !now.via,
                `apart again, the box aimed at Second Den, which stayed, is as it was: nothing stranded (${viaSaid(now.via)}), the words kept (${q(now.text)})`);
            const stayWent = await lands(SECOND, staying);
            c.report(stayWent.there && !stayWent.stray, `Enter sends them to Second Den's DM on alice's install (${stayWent.there}), not Voice Den's (${!stayWent.stray})`);
        } finally {
            const back = await relink();
            c.report(back.counted, `linked again, bob's install counts her as one: ${groups('bob')}`);
            c.report(back.one, `and his DMs list holds one row for her again (${back.one})`);
        }
    });

    await stage("bob's notes at both dens, one row and one conversation", async () => {
        const tag = Date.now().toString(36);
        await waitFor(() => DENS.every((d) => api('bob', `/api/dens/${d.id}/state`).has_notes), 'notes kept at both dens');
        const notes = Object.fromEntries(DENS.map((d) => [d.id, JSON.parse(lib('api', 'bob', 'POST', `/api/dens/${d.id}/notes`)).id]));
        const kept = (id) => api('bob', `/api/dens/${id}/channels/${notes[id]}/messages?limit=10`).messages;
        // His newest note is Second Den's, so the row opens Second Den's
        // notes, and the box starts there.
        const earlier = `a note kept at Second Den first ${tag}`;
        lib('api', 'bob', 'POST', `/api/dens/${second}/channels/${notes[second]}/messages`, q({ nonce: lib('nonce'), text: earlier }));
        await waitFor(() => kept(second).some((m) => m.text === earlier), "bob's first note at Second Den");
        await b.go(`${BOB_PAGE}/`);
        await openDMs(b);
        const NOTES = `document.querySelector('[data-dms-list] [data-notes-row]')`;
        const row = await waitFor(() => b.eval(`(() => { const r = ${NOTES}; const named = r ? [...r.querySelectorAll('[data-notes-den]')] : [];
            return named.length === 2 && JSON.stringify({ rows: document.querySelectorAll('[data-dms-list] [data-notes-row]').length, at: r.dataset.notesRow,
                dens: named.map((e) => ({ den: e.dataset.notesDen, name: e.textContent.trim(), title: e.title })) }); })()`), "the notes' row naming both dens").then(JSON.parse);
        await openNotes(b);
        await waitFor(() => b.eval(`!!${NOTE_BOX} && !!${VIA_ROW}`), 'the notes, one conversation');
        const v = await viaOf(b);
        const head = await headerDens();
        const at = await b.eval('location.pathname');
        c.report(row.rows === 1 && row.at === second && asNamed(row.dens, 'title') && order(row.dens) === `${second},${den}`,
            `bob's notes, made at both dens, are one row, at Second Den, where his newest note is (${nameOf(row.at)}), naming both with their hosts, Second Den first: ${saidDens(row.dens)}`);
        c.report(at === `/den/${second}/${notes[second]}` && asNamed(head, 'title') && viaNames(v, SECOND),
            `the row opens one conversation at Second Den's notes (${q(at)}), its header naming both dens (${saidDens(head)}), its box at Second Den (${viaSaid(v)})`);
        const note = `a note through the box ${tag}`;
        await send(note, NOTE_BOX);
        const there = await until(() => kept(second).some((m) => m.text === note), "the note at Second Den's notes", 15000);
        const stray = !(await none(() => kept(den).some((m) => m.text === note)));
        c.report(there && !stray, `the note written goes to Second Den's notes (${there}), and not to Voice Den's (${!stray})`);
    });

    await stage('the switcher and Forward list alice once', async () => {
        const tag = Date.now().toString(36);
        // dmsIn reads a picker's rows of DMs: each one's key, and the dens it
        // names, each with its host beside it.
        const dmsIn = (scope) => b.eval(`JSON.stringify([...((${scope})?.querySelectorAll('[data-switch]') || [])].filter((e) => e.dataset.switch.includes(':dm:')).map((e) => ({
            key: e.dataset.switch, dens: [...e.querySelectorAll('[data-switch-den]')].map((x) => ({ den: x.dataset.switchDen, name: x.textContent.trim(),
                host: [...e.querySelectorAll('[data-switch-host]')].find((h) => h.dataset.switchHost === x.dataset.switchDen)?.textContent.trim() || '' })) })))`).then(JSON.parse);
        const dmsSaid = (list) => q(list.map((e) => saidDens(e.dens)));
        await b.go(`${BOB_PAGE}/`);
        await openDMs(b);
        const SWITCHER = `document.querySelector('[role=dialog][data-switcher]')`;
        await press(`document.querySelector('[data-switcher-button]')`, "the switcher's button");
        await waitFor(() => b.eval(`!!${SWITCHER}?.querySelector('input')`), 'the switcher');
        await b.eval(setValue(`${SWITCHER}.querySelector('input')`, 'ali'));
        // Each den's state comes as the switcher opens, and with both in,
        // alice's DMs are one row.
        let found = [];
        await until(async () => (found = await dmsIn(SWITCHER)).some((e) => e.dens.length === 2), 'alice in the switcher, with both dens', 10000);
        await shot('switcher');
        c.report(found.length === 1 && asNamed(found[0].dens, 'host'), `the switcher lists alice once, naming both dens, each with its host: ${dmsSaid(found)}`);
        await b.eval(`${SWITCHER}.querySelector('input').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })), true`);
        await waitFor(async () => !(await b.eval(`!!${SWITCHER}`)), 'the switcher closed', 5000);

        // Forward has no box, so its row names the den it goes through, the
        // newest of hers whose den is connected. The message forwarded is
        // Second Den's and the box is at Second Den, while her newest came
        // through Voice Den: neither the message's den nor the box's is the
        // one it goes through.
        await press(dmsRowOf(den, dm), "alice's row in bob's DMs list");
        await waitFor(() => b.eval(`!!${COMPOSER} && !!${VIA_ROW}`), 'the conversation open');
        const m = say(SECOND, `forward this from Second Den ${tag}`);
        await waitFor(() => b.eval(`!!${rowOf(second, m.id)}`), 'the message to forward');
        const newest = say(VOICE, `newest through Voice Den before the forward ${tag}`);
        await waitFor(() => b.eval(`!!${rowOf(den, newest.id)}`), 'her newest, through Voice Den');
        await aim(SECOND);
        const FORWARD = `document.querySelector('[role=dialog][data-forward]')`;
        await fromRowMenu(b, rowOf(second, m.id), 'Forward');
        await waitFor(() => b.eval(`!!${FORWARD}?.querySelector('input')`), 'Forward');
        await b.eval(setValue(`${FORWARD}.querySelector('input')`, 'alice'));
        let offered = [];
        const named = await until(async () => (offered = await dmsIn(FORWARD)).length === 1 && offered[0].dens.length === 1 && offered[0].dens[0].den === den,
            'alice in Forward, through Voice Den', 10000);
        const through = DENS.find((d) => d.id === offered[0]?.dens[0]?.den);
        await shot('forward');
        c.report(named && offered[0].dens[0].name === VOICE.name && offered[0].dens[0].host === VOICE.at,
            `Forward, opened on a message of Second Den's with the box at Second Den, lists alice once, naming the den it goes through with its host, Voice Den's, where her newest came: ${dmsSaid(offered)}`);
        if (!through) throw new Error(`Forward names no den of alice's: ${dmsSaid(offered)}`);
        const before = Object.fromEntries(DENS.map((d) => [d.id, new Set(held(d).map((x) => x.id))]));
        await press(`${FORWARD}?.querySelector('[data-switch*=":dm:"]')`, "alice's row in Forward");
        await waitFor(async () => !(await b.eval(`!!${FORWARD}`)), 'Forward closed', 30000);
        const fresh = (d) => held(d).filter((x) => !before[d.id].has(x.id) && x.text === m.text).length;
        const landed = await until(() => fresh(VOICE) === 1, "the forward in Voice Den's DM", 15000);
        const alone = await none(() => fresh(SECOND) > 0 || fresh(VOICE) !== 1);
        c.report(landed && alone, `the forward is in Voice Den's DM on alice's install once (${landed}), and none in Second Den's, through a settle (${alone}): ${DENS.map((d) => `${d.name} ${fresh(d)}`).join(', ')}`);
    });

    await stage('Second Den offline, in the conversation', async () => {
        const tag = Date.now().toString(36);
        await b.go(`${BOB_PAGE}/`);
        await paired(b, "bob's page again");
        // Her last message comes through Second Den, where the box starts.
        const last = say(SECOND, `last through Second Den before it stops ${tag}`);
        await waitFor(() => api('bob', `/api/dens/${second}/channels/${secondDM}/messages?limit=5`).messages.some((x) => x.id === last.id), "her message on bob's install");
        await b.go(`${BOB_PAGE}/den/${second}/${secondDM}`);
        await waitFor(() => b.eval(`!!${COMPOSER} && !!${VIA_ROW} && !!${rowOf(second, last.id)}`), 'the conversation, her message through Second Den in it');
        const was = await viaOf(b);
        secondCode = code(second);
        lib('stop', 'm2c');
        stopped = true;
        const down = await until(() => denIn('bob', second)?.state !== 'connected', 'Second Den offline for bob');
        c.report(down, `with carol's install stopped, Second Den is offline for bob's install: ${standing('bob')}`);
        const OFF = `document.querySelector(${q(`[data-den-offline="${second}"]`)})`;
        const lined = await until(() => b.eval(`!!${OFF}`), "Second Den's offline line", 15000);
        const said = lined ? await b.eval(words(OFF)) : '';
        const kept = { rows: await denRows(second), last: await b.eval(`!!${rowOf(second, last.id)}`), via: await viaOf(b) };
        const options = await viaOptions(b);
        const offline = (id) => /Offline/.test(options.find((o) => o.den === id)?.words || '');
        await shot('offline');
        c.report(viaNames(was, SECOND) && said === `${SECOND.name} is offline. You're reading what this device kept of it.` && kept.rows > 0 && kept.last
            && viaNames(kept.via, SECOND) && offline(second) && !offline(den),
        `bob's conversation says ${q(said)} over what his install kept of Second Den (${kept.rows} rows, her last among them: ${kept.last}); the box, at Second Den as it opened (${viaSaid(was)}), stays there with no click (${viaSaid(kept.via)}), its menu marking it Offline: ${optionsSaid(options)}`);
        await press(`document.querySelector('[data-via-row] [data-via]')`, "the box's den, closing its menu");

        // Enter at the stopped den: the words stay in the box, or their row
        // says they weren't sent, as a DM's alone does, and nothing goes
        // through Voice Den.
        const away = `typed at Second Den while away ${tag}`;
        await send(away);
        const seenAway = () => b.eval(`JSON.stringify((() => { const content = document.querySelector('[data-scroller]')?.firstElementChild;
            const row = content ? [...content.children].find((e) => !e.hasAttribute('data-uid') && e.textContent.includes(${q(away)})) : null;
            return { box: ${COMPOSER}?.value || '', row: row ? row.textContent.replace(/\\s+/g, ' ').trim() : '' }; })())`).then(JSON.parse);
        let shownAway = { box: '', row: '' };
        const told = await until(async () => { shownAway = await seenAway(); return shownAway.box.includes(away) || /Not sent/.test(shownAway.row); },
            "the words kept, or their row saying they weren't sent", 20000);
        c.report(told, `Enter with the box at Second Den, offline: ${shownAway.box.includes(away) ? 'the words stay in the box' : /Not sent/.test(shownAway.row) ? 'their row says they weren\'t sent' : 'neither shows'} (${q(shownAway)})`);
        const nowhere = await none(() => !!find(VOICE, away), 2 * SETTLE);
        c.report(nowhere, `nothing of them reaches Voice Den's DM on alice's install through a settle (${nowhere})`);
        if (shownAway.box) await b.eval(setValue(COMPOSER, ''));
        await pickVia(b, den);
        const picked = await viaAt(den);
        const line = `through Voice Den while Second Den is away ${tag}`;
        await send(line);
        c.report(viaNames(picked, VOICE), `a pick of Voice Den moves the box there: ${viaSaid(picked)}`);
        const went = await until(() => !!find(VOICE, line), "bob's line in Voice Den's DM", 15000);
        c.report(went, `bob's message, sent then, is in Voice Den's DM on alice's install (${went})`);
    });

    await stage('Start over everywhere, Second Den offline', async () => {
        await b.go(`${BOB_PAGE}/`);
        await paired(b, "bob's page again");
        if (!stopped) {
            secondCode ??= code(second);
            lib('stop', 'm2c');
        }
        stopped = true;
        voiceCode = code(den);
        const down = await until(() => denIn('bob', second)?.state !== 'connected', 'Second Den offline for bob');
        await openSettings(b, 'System');
        await press(`document.querySelector('[data-start-over-everywhere]')`, "System's Start over everywhere");
        const OVER = `[...document.querySelectorAll('[role=dialog]')].find((d) => d.querySelector('[data-start-over-password], [data-start-over-offline]'))`;
        await waitFor(() => b.eval(`!!${OVER}`), "Start over everywhere's dialog");
        const asks = await b.eval(`JSON.stringify({ boxes: [...${OVER}.querySelectorAll('[data-start-over-password]')].map((e) => e.dataset.startOverPassword),
            offline: [...${OVER}.querySelectorAll('[data-start-over-offline]')].map((e) => e.dataset.startOverOffline) })`).then(JSON.parse);
        c.report(down && asks.boxes.join() === den && asks.offline.join() === second,
            `with carol's install stopped, Start over everywhere asks Voice Den's password alone and says Second Den is offline: ${q({ boxes: asks.boxes.map(nameOf), offline: asks.offline.map(nameOf) })}; bob's install: ${standing('bob')}`);
        await shot('start-over');
        const BOX = `${OVER}.querySelector('[data-start-over-password=${q(den)}]')`;
        await b.eval(setValue(BOX, 'bob password'));
        // The opener and the submit share their words, so the form submits.
        await b.eval(`${BOX}.form.requestSubmit(), true`);
        const STARTED = `document.querySelector('[data-started-over]')`;
        await waitFor(() => b.eval(`!!${STARTED} || !!${OVER}?.querySelector('[role=alert]')`), 'what Start over everywhere did', 60000);
        if (!(await b.eval(`!!${STARTED}`))) throw new Error(`Start over everywhere refused: ${await b.eval(`${words(OVER)}.slice(-300)`)}`);
        const started = await b.eval(`JSON.stringify((() => { const s = ${STARTED};
            const done = [...s.querySelectorAll('button')].find((x) => x.textContent.trim() === 'Done');
            return { seal: (s.querySelector('[data-new-seal]')?.textContent.trim() || '').length,
                dens: Object.fromEntries([...s.querySelectorAll('[data-started-over-den]')].map((e) => [e.dataset.startedOverDen, e.dataset.done])),
                resets: s.querySelectorAll('[data-reset-link-result], [data-reset-reached], [data-reset-cleared], [data-reset-needs-key], [data-reset-missed]').length,
                resetSaid: s.innerText.includes('Reset link'), waits: !!done?.disabled, dialog: !!${OVER} }; })())`).then(JSON.parse);
        await shot('started-over');
        pressKey = await b.eval(`document.querySelector('[data-new-seal]')?.textContent.trim() || ''`);
        c.report(started.seal > 0 && started.dens[den] === 'true' && started.dens[second] === 'false' && !started.dialog,
            `Start over everywhere shows the new key once (${started.seal} characters), Voice Den done and Second Den not: ${q(Object.fromEntries(Object.entries(started.dens).map(([k, v]) => [nameOf(k), v])))}`);
        c.report(!started.resets && !started.resetSaid, `its result says nothing of a link: ${started.resets} lines of a reset, Reset link ${started.resetSaid ? 'named' : 'not named'}`);
        await b.eval(COPY_HERE);
        await press(button(STARTED, 'Copy'), "the key's Copy");
        const copied = await until(() => b.eval(`window.copied?.[0] === document.querySelector('[data-new-seal]').textContent.trim() && ${button(STARTED, 'Done')}?.disabled === false`),
            'the key copied, Done let through', 5000);
        c.report(started.waits && copied, `Done waits for Copy (${started.waits}), which copies the key shown and lets it through (${copied})`);
        await press(button(STARTED, 'Done'), 'Done');
        await waitFor(() => b.eval(`!${STARTED} && !!document.querySelector('[data-start-over-everywhere]')`), "System's Start over everywhere again");
        const flagged = listed('bob').dens;
        c.report(flagged.find((d) => d.den_id === second)?.start_over === true && !flagged.find((d) => d.den_id === den)?.start_over,
            `bob's install waits to finish starting over at Second Den alone: ${standing('bob')}`);
        const renewed = await until(() => { const now = code(den); return !!now && now !== voiceCode; }, "bob's new identity at Voice Den");
        c.report(!!voiceCode && renewed, `Voice Den gives bob's install a new identity of his (${renewed})`);
        await closeSettings(b);
    });

    await stage("carol's install back, and Second Den finished from the notices strip", async () => {
        if (stopped) lib('start', 'm2c', '--port', '18487', '--den-port', '18488', '--media-udp-port', '17883', '--media-tcp-port', '17884');
        stopped = false;
        await b.go(`${BOB_PAGE}/`);
        // The connection's wait between tries grew while the den was down.
        const up = await until(() => denIn('bob', second)?.state === 'connected', 'Second Den connected again for bob', 90000);
        const LINE = `document.querySelector('[data-strip-start-over=${q(second)}]')`;
        const lined = await until(() => b.eval(`!!${LINE}`), "the strip's line");
        const lineSaid = lined ? await b.eval(words(LINE)) : '';
        c.report(up && lined && lineSaid.includes("Starting over isn't finished at Second Den."), `once Second Den connects again, the notices strip says ${q(lineSaid)}; bob's install: ${standing('bob')}`);
        await shot('strip');
        await press(button(LINE, 'Finish'), "the line's Finish");
        const FINISH = `document.querySelector('[role=dialog] [data-finish-den]')?.closest('[role=dialog]')`;
        await waitFor(() => b.eval(`!!${FINISH}`), "Finish's dialog");
        const finishDen = await b.eval(words(`${FINISH}.querySelector('[data-finish-den]')`));
        await b.eval(setValue(`${FINISH}.querySelector('input[type=password]')`, 'bob password'));
        await b.eval(`${FINISH}.querySelector('input[type=password]').form.requestSubmit(), true`);
        // The den's own key shows in the page's place, where only Done
        // closes it, and Done waits for it to be kept.
        const KEY = `document.querySelector('[data-seal]')`;
        const DONE = button('document', 'Done');
        await until(() => b.eval(`!!${KEY} || !!(${FINISH})?.querySelector('[role=alert]')`), "the den's new key, or a refusal", 30000);
        const key = await b.eval(`${KEY}?.textContent.trim() || ''`);
        const left = key ? '' : await b.eval(`(${FINISH})?.innerText.replace(/\\s+/g, ' ').slice(-200) || ''`);
        const waits = !!key && await b.eval(`!${FINISH} && ${DONE}?.disabled === true && !document.querySelector('[data-frame]')`);
        await shot('finished-key');
        c.report(!!key && !!pressKey && key !== pressKey && waits,
            `Finish, for ${q(finishDen)}, takes Second Den's password and shows a key of that den's own in the page's place (${key.length} characters, ${key === pressKey ? 'the same as' : 'not'} Start over everywhere's), Done waiting for it kept (${waits})${left ? `; the dialog says ${q(left)}` : ''}`);
        let kept = false;
        if (key) {
            await b.eval(COPY_HERE);
            await press(button('document', 'Copy'), "the key's Copy");
            kept = await until(() => b.eval(`window.copied?.[0]?.includes(${q(key)}) && ${DONE}?.disabled === false`), 'the key copied, Done let through', 5000);
            await press(DONE, 'Done');
        }
        const finished = await until(() => b.eval(`!${KEY} && !${FINISH} && !${LINE} && !!document.querySelector('[data-frame]')`), 'the page back and the line gone', 30000);
        const settled = await until(() => DENS.every((d) => { const x = denIn('bob', d.id); return x?.state === 'connected' && !x.start_over; }), "bob's install finished at both dens", 30000);
        c.report(kept && finished && settled,
            `Copy lets Done through (${kept}), which brings the page back with the line gone (${finished}); bob's install: ${standing('bob')}`);
        await shot('finished');
        const renewed = await until(() => { const now = code(second); return !!now && now !== secondCode; }, "bob's new identity at Second Den");
        c.report(!!secondCode && renewed, `Second Den gives bob's install a new identity of his too (${renewed})`);
    });
} catch (e) {
    c.fail(e);
} finally {
    await Promise.race([b?.close(), sleep(5000)]);
    c.finish();
}

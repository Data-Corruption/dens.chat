// The link check: two people who share two dens. Alice and bob are each in
// alice's den and in Second Den, which carol's install hosts, their
// installs connected to both. Bob's install hasn't said whether to link
// his accounts, so his browser, new to Dens, meets one card asking that
// with link previews, its switch on; Continue, and both dens hold his row
// on with one key, as his install says. Each install counts the other's
// two accounts as one person: alice's profile beside their DM and her card
// in Second Den say she's also in the other den, and bob's own card says
// nothing. So her DMs with bob at the two dens are one conversation on his
// page: he writes to her at each den, through the den the box over his
// message box names, picked where it names the other, which her install
// reads there and not at the other, and reads her answer; his DMs list
// holds one row for her, found by either DM, naming both dens with their
// hosts. Opened at Second Den's address with her newest through Voice
// Den, the box starts at Voice Den, and the row's click goes to Voice
// Den's address, the box keeping its words. In the conversation her
// messages through each den show in order, a line naming the den and its
// host where the den changes, the box following each while it's empty,
// and his goes through it; words typed hold it as hers arrive; a pick
// moves it, and holds as hers arrive; Reply on a message of the other den
// moves it there, the reply landing there quoting it. Filler at the den
// behind gives his next message through each den one ID, and an edit, a
// reaction and a delete on each leave the other den's of that ID as it
// was. Beside it each den is listed with its host, Compare codes and
// time, the header names both, and a time set at one den shows in the box
// there alone. Second Den taking Voice Den's name, the lines, the box and
// the row tell them apart by their hosts. Alice's link at Second Den
// turned off, the conversation comes apart into two rows, the pane he had
// open keeping his words: aimed at the den that left, the box says so and
// sends nothing until he picks, and aimed at the den that stayed it's as
// it was; on again, they're one row. His notes, made at both dens, are
// one row at the den of his newest note and one conversation, a note
// kept there alone. The switcher lists alice once, with both dens, and
// Forward, on a message of Second Den's, lists her once through Voice
// Den, where her newest came, and the forward lands there alone. His
// settings' Linking lists both dens Linked, each hint a line; Second Den
// turned off asks first, then reads Kept apart, alice's install no longer
// counting him as one while his still counts her, and on again asks
// nothing, the key back at both. Reset link reaches both dens, a new key
// at both, one count up, by which alice's install still counts him as
// one. Carol, in the same browser, finds no box to link on a sign-in's
// form, and joins alice's den with the join's box unticked, which leaves
// her row there off and her own den's on. Then, carol's install stopped,
// bob's conversation with alice shows what his install kept of Second Den
// under a line saying it's offline, the box staying on it, where Enter
// sends nothing through Voice Den, until he picks Voice Den, through which
// his message goes; and Start over everywhere asks Voice Den's password
// and says Second Den is offline, starts over at Voice Den, shows the new
// DM recovery key once, which Copy lets Done past, and leaves Second Den
// to finish; once it connects, the notices strip's Finish takes its
// password, and both dens hold one key, newer still, the link reset again
// as the last den finishes.
//
// What the dens hold is read from their databases or through their
// installs' APIs, in lines of its own, so a line about the page or the
// service says only what they showed.
//
//   run.sh link chromium|firefox
import { execFileSync } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { BOB, CAROL, CLOSE_CARD, HOME, LINKING, addDen, checks, closeSettings, launch, lib, openDMs, openSettings, pair, paired, token, waitFor } from './browsers.mjs';
import { VIA_ROW, WRAPPED, dmsRowOf, fromRowMenu, openNotes, pickVia, rowOf, runOf, viaOf, viaOptions } from './screens.mjs';

const [, , which] = process.argv;
const { DEN: den, DEN_URL: denURL, SECOND_DEN: second, LOBBY: lobby, DM: dm, SECOND_DM: secondDM } = process.env;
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

// An install's dens list: each den's state, its link and whether Start
// over everywhere waits to finish there, and the people it counts as one.
const listed = (who) => api(who, '/api/dens');
const denIn = (who, id) => listed(who).dens.find((d) => d.den_id === id);
const status = (who) => JSON.parse(lib('api', who, 'GET', '/api/status'));
// links says how each of an install's dens stands, for a report.
const links = (who) => listed(who).dens.map((d) => `${nameOf(d.den_id)} ${d.state}, link ${d.link ?? 'none'}${d.start_over ? ', start_over' : ''}`).join('; ');
// One person's accounts, as the people list names them, by den and member,
// and whose they are, for a report.
const names = new Map();
const accountKey = (a) => `${a.den_id}:${a.member_id}`;
const groupKey = (g) => g.map(accountKey).sort().join(',');
const people = (who) => listed(who).people || [];
const asOne = (who, accounts) => people(who).some((g) => groupKey(g) === groupKey(accounts));
const anyOf = (who, accounts) => people(who).some((g) => g.some((a) => accounts.some((b) => accountKey(a) === accountKey(b))));
const groups = (who) => people(who).map((g) => g.map((a) => `${names.get(accountKey(a)) || a.member_id} in ${nameOf(a.den_id)}`).join(' + ')).join('; ') || 'none';

// row reads a member's link row from the database of the install that
// hosts a den, or why it couldn't. Its key is compared, never printed.
function row(host, username) {
    try {
        return JSON.parse(execFileSync('python3', ['-c', `import json, sqlite3, sys
db = sqlite3.connect(sys.argv[1])
r = db.execute('SELECT l.linked, l.key_count, hex(l.link_key), l.revision FROM den_links l JOIN den_members m ON m.id = l.member_id WHERE m.username = ?', (sys.argv[2],)).fetchone()
print(json.dumps(r and {'linked': r[0], 'count': r[1], 'key': r[2], 'revision': r[3]}))`,
        `${HOME}/.local/share/dens-dev/${host}/data/db/app.db`, username], { stdio: 'pipe' }).toString());
    } catch (e) {
        return { error: e.stderr?.toString().trim().split('\n').at(-1) || e.message.split('\n')[0] };
    }
}
const rows = () => DENS.map((d) => row(d.host, 'bob'));
const rowSaid = (r) => (!r ? 'no row' : r.error ? `unread (${r.error})`
    : `${r.linked ? 'on' : 'off'} at count ${r.count} ${r.key ? 'with a key' : 'with no key'}, revision ${r.revision}`);
const rowsSaid = (rs) => rs.map((r, i) => `${DENS[i].name} ${rowSaid(r)}`).join('; ');
const sameKey = ([v, s]) => !!v?.linked && !!s?.linked && !!v.key && v.key === s.key;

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
// The settings' Linking: each den's row, its switch, whether the switch
// waits, and the words for how its link stands.
const ROW = (id) => `document.querySelector('[data-link-den=${q(id)}]')`;
const SWITCH = (id) => `document.getElementById(${q(`linking-${id}`)})`;
const linkRows = () => b.eval(`JSON.stringify([...document.querySelectorAll('[data-link-den]')].map((r) => { const s = r.querySelector('input[type=checkbox]');
    return { den: r.dataset.linkDen, on: !!s?.checked, waits: !!s?.disabled, state: r.querySelector('[data-link-state]')?.textContent.trim() || '' }; }))`).then(JSON.parse);
const linkRowsSaid = (rs) => q(rs.map((r) => ({ ...r, den: nameOf(r.den) })));
// alsoIn reads a profile on bob's page: whose it is, by the @name it
// shows, and what Also in says, with its dens.
const alsoIn = (scope) => b.eval(`JSON.stringify((() => { const p = ${scope}; if (!p) return null; const also = p.querySelector('[data-also-in]');
    return { who: [...p.querySelectorAll('p')].map((e) => e.textContent.trim()).find((t) => t.startsWith('@')) || '', said: also ? also.textContent.replace(/\\s+/g, ' ').trim() : '',
        dens: also ? [...also.querySelectorAll('[data-also-in-den]')].map((e) => e.dataset.alsoInDen) : [] }; })())`).then(JSON.parse);
const alsoSaid = (p) => q(p && { ...p, dens: p.dens.map(nameOf) });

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

// What a step leaves for the next to compare with: bob's accounts, and his
// rows as the dens held them after the ask, after Second Den was linked
// again, after Reset link and, at Voice Den, after Start over everywhere.
const ids = {};
let first = [];
let relinked = [];
let reset = [];
let overThere = null;
let stopped = false;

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
    for (const d of DENS) d.at = new URL(denIn('bob', d.id).url).host;
    const unasked = status('bob');
    const unlinked = DENS.every((d) => denIn('bob', d.id)?.link === undefined);
    c.report(!('linking' in unasked) && unlinked && !anyOf('alice', ids.bob),
        `before bob's page answers, his install holds no answer on linking (${'linking' in unasked ? unasked.linking : 'none'}) and no link at either den (${links('bob')}), and alice's install counts him as one person nowhere (${groups('alice')})`);
    b = await launch(which, which === 'chromium' ? 9631 : 9632);

    await stage("the ask, in bob's browser new to Dens", async () => {
        await b.go(`${BOB_PAGE}/#token=${token(BOB.instance)}`);
        await waitFor(() => b.eval(`!!${LINKING}`), 'the ask about linking');
        const card = await b.eval(`JSON.stringify((() => { const ask = ${LINKING}; const card = ask.closest('[data-linking-card]'); const sw = document.getElementById('linking');
            return { cards: document.querySelectorAll('[data-linking-card]').length, previews: !!card?.querySelector('[data-link-previews]'), inAsk: !!sw && ask.contains(sw),
                on: !!sw?.checked, label: ask.querySelector('label[for=linking]')?.textContent.trim() || '' }; })())`).then(JSON.parse);
        await shot('ask');
        c.report(card.cards === 1 && card.previews && card.inAsk && card.on,
            `bob's browser, new to Dens, meets one card asking about link previews and linking, the switch on: ${q(card)}`);
        // paired leaves the switch on and turns link previews off, as the
        // other checks have them, then Continue.
        await paired(b, 'bob paired and answered');
        const answered = await until(() => status('bob').linking === true && DENS.every((d) => denIn('bob', d.id)?.link === 'on'), "bob's dens linked", 30000);
        c.report(answered, `Continue answers yes: bob's install says linking ${status('bob').linking}, and his dens come to on: ${links('bob')}`);
        const one = await until(() => sameKey(rows()), "bob's one key at both dens");
        first = rows();
        c.report(one, `each den holds bob's row on, with one key at both: ${rowsSaid(first)}`);
    });

    await stage('one person in both dens', async () => {
        const both = await until(() => asOne('alice', ids.bob) && asOne('bob', ids.alice), 'each install counting the other as one person', 30000);
        c.report(both && !anyOf('bob', ids.bob),
            `alice's install counts bob's two accounts as one person (${groups('alice')}), and bob's counts alice's, leaving his own out (${groups('bob')})`);
        // Beside a DM at a desktop's width the profile shows by itself,
        // where its header's button would close it.
        await b.go(`${BOB_PAGE}/den/${den}/${dm}`);
        await waitFor(() => b.eval(`!!${COMPOSER}`), "bob's DM with alice in Voice Den");
        if (!(await until(() => b.eval(`!!document.querySelector('[data-profile]')`), 'the profile beside the DM', 2500))) {
            await press(`document.querySelector('button[aria-label="Profile"]')`, "the DM's Profile button");
        }
        const PANEL = `document.querySelector('[data-profile]')`;
        let seen = null;
        await until(async () => (seen = await alsoIn(PANEL))?.who === '@alice' && seen.dens.length > 0, "Also in on alice's profile beside the DM");
        c.report(seen?.who === '@alice' && seen.dens.join() === second && seen.said === 'Also in Second Den',
            `alice's profile beside their DM in Voice Den says she's also in Second Den: ${alsoSaid(seen)}`);
        await shot('also-in-panel');

        await b.go(`${BOB_PAGE}/den/${second}/${lobby}`);
        await waitFor(() => b.eval(`!!${COMPOSER}`), "Second Den's lobby");
        const membersShown = `(() => { const n = document.querySelector('nav[aria-label=Members]'); return !!n && !n.closest('[inert]') && n.getClientRects().length > 0; })()`;
        if (!(await until(() => b.eval(membersShown), "Second Den's members", 2500))) {
            await press(`document.querySelector('button[aria-label="Members"]')`, "the lobby's Members button");
        }
        const MEMBER = (name) => `[...document.querySelectorAll('nav[aria-label=Members] button')].find((x) => x.textContent.includes(${q(name)}))`;
        const CARD = `document.querySelector('[role=dialog][aria-label="Profile"]')`;
        const openCard = async (name, username) => {
            await press(MEMBER(name), `${name} in Second Den's members`);
            await waitFor(async () => (await alsoIn(CARD))?.who === `@${username}` && b.eval(`!!${CARD}.querySelector('[data-member-since]')`), `${name}'s card`);
            // Also in comes from the dens list the card holds as it opens.
            await sleep(500);
            return alsoIn(CARD);
        };
        const closeCard = async () => {
            await b.eval(CLOSE_CARD);
            await waitFor(async () => !(await b.eval(`!!${CARD}`)), 'the card closed', 5000);
        };
        const hers = await openCard('Alice', 'alice');
        c.report(hers.dens.join() === den && hers.said === 'Also in Voice Den', `alice's card in Second Den says she's also in Voice Den: ${alsoSaid(hers)}`);
        await shot('also-in-card');
        await closeCard();
        const own = await openCard('Bob', 'bob');
        c.report(!own.said && own.dens.length === 0, `bob's own card says nothing of his other den: ${alsoSaid(own)}`);
        await closeCard();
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
        // Alice's link at Second Den: off, bob's install counts her two
        // accounts apart; on, as one again.
        const link = (on) => lib('api', 'alice', 'PUT', `/api/dens/${second}/link`, q({ on }));
        // relink turns it on again, and says whether bob's install counts
        // her as one again, and whether his page then holds one row for her.
        const relink = async () => {
            link(true);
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
            link(false);
            const apart = await until(() => !asOne('bob', ids.alice), "bob's install counting alice apart", 30000);
            c.report(apart, `alice's link at Second Den off, bob's install counts her two accounts apart: ${groups('bob')}`);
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

            // Back on, one row, and the pane one conversation again, the box
            // where he picked it.
            const again = await relink();
            const joined = await until(async () => (await viaOf(b))?.den === second && (await denRows(den)) > 0, 'Voice Den back in the pane', 15000);
            const rejoined = await viaOf(b);
            c.report(again.counted, `alice's link back on, bob's install counts her as one again: ${groups('bob')}`);
            c.report(again.one && joined && viaNames(rejoined, SECOND) && (await b.eval('location.pathname')) === path,
                `bob's DMs list holds one row again (${again.one}), and the pane is one conversation again, Voice Den's rows back, the box at Second Den as he picked it (${viaSaid(rejoined)})`);

            // Aimed at Second Den, which stays, with words in the box: as it
            // was, with nothing to say.
            const staying = `kept beside Second Den ${tag}`;
            await write(staying);
            link(false);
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
            c.report(back.counted, `alice's link back on, bob's install counts her as one again: ${groups('bob')}`);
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

    await stage("Linking in bob's settings", async () => {
        await b.go(`${BOB_PAGE}/`);
        await openSettings(b, 'Linking');
        let shown = [];
        const allLinked = await until(async () => (shown = await linkRows()).length === 2 && DENS.every((d) => shown.some((r) => r.den === d.id && r.on && !r.waits && r.state === 'Linked')),
            'both dens Linked');
        c.report(allLinked, `Linking lists both dens, each Linked, its switch on: ${linkRowsSaid(shown)}`);
        const wrapped = await b.eval(WRAPPED);
        c.report(wrapped.length === 0, `Linking: every hint reads in a line${wrapped.length ? `; wrapped: ${wrapped.join('; ')}` : ''}`);
        await shot('settings');

        // Off asks first, since a den that saw the link can't be made to
        // forget it; nothing is written until Unlink.
        await press(SWITCH(second), "Second Den's switch");
        const ASK = `${ROW(second)}?.querySelector('[data-unlink]')`;
        await waitFor(() => b.eval(`!!${ASK}`), 'Unlink this den?', 5000);
        const askSaid = await b.eval(words(ASK));
        const askWrapped = await b.eval(WRAPPED);
        const stillOn = denIn('bob', second)?.link;
        c.report(askSaid.startsWith('Unlink this den?') && stillOn === 'on' && askWrapped.length === 0,
            `turning Second Den off asks first, writing nothing yet (link ${stillOn}), its words unwrapped${askWrapped.length ? ` (wrapped: ${askWrapped.join('; ')})` : ''}: ${q(askSaid)}`);
        await shot('unlink');
        await press(button(ASK, 'Unlink'), 'Unlink');
        const apartShown = await until(async () => (shown = await linkRows()).some((r) => r.den === second && !r.on && r.state === 'Kept apart'), 'Second Den Kept apart');
        const offThere = await until(() => denIn('bob', second)?.link === 'off' && denIn('bob', den)?.link === 'on', "bob's install: Second Den off, Voice Den on");
        c.report(apartShown && offThere && !(await b.eval(`!!${ASK}`)), `Unlink leaves Second Den Kept apart, its switch off: ${linkRowsSaid(shown)}; bob's install: ${links('bob')}`);
        const apart = await until(() => !anyOf('alice', ids.bob), "alice's install no longer counting bob as one", 30000);
        c.report(apart && asOne('bob', ids.alice), `alice's install no longer counts bob as one person (${groups('alice')}), while bob's still counts alice (${groups('bob')})`);
        const offRows = rows();
        c.report(offRows[1]?.linked === 0 && !offRows[1].key && !!offRows[0]?.key && offRows[0].key === first[0]?.key,
            `Second Den holds bob's row off with no key, and Voice Den his key as before: ${rowsSaid(offRows)}`);

        await press(SWITCH(second), "Second Den's switch, to turn it on");
        await sleep(500);
        const noAsk = !(await b.eval(`!!${ASK}`));
        const linkedAgain = await until(async () => (shown = await linkRows()).some((r) => r.den === second && r.on && r.state === 'Linked'), 'Second Den Linked again');
        const together = await until(() => denIn('bob', second)?.link === 'on' && asOne('alice', ids.bob), 'Second Den linked again on both installs', 30000);
        c.report(noAsk && linkedAgain && together,
            `on again asks nothing (${noAsk}) and reads Linked (${linkRowsSaid(shown)}); bob's install: ${links('bob')}; alice's counts him as one again (${groups('alice')})`);
        await until(() => sameKey(rows()), "bob's one key at both dens again");
        relinked = rows();
        c.report(sameKey(relinked) && relinked[0].key === first[0]?.key, `both dens hold bob's one key again, the one from before: ${rowsSaid(relinked)}`);
    });

    await stage('Reset link', async () => {
        await b.go(`${BOB_PAGE}/`);
        await openSettings(b, 'Linking');
        await press(`document.querySelector('[data-reset-link]')`, 'Reset link');
        await waitFor(() => b.eval(`!!document.querySelector('[data-reset-link-ask]')`), "Reset link's confirmation");
        const resetAsk = await b.eval(words(`document.querySelector('[data-reset-link-ask]')`));
        const askWrapped = await b.eval(WRAPPED);
        await press(button(`document.querySelector('[data-reset-link-ask]')`, 'Reset link'), "the confirmation's Reset link");
        const RESULT = `document.querySelector('[data-reset-link-result]')`;
        const result = await waitFor(() => b.eval(`(() => { const r = ${RESULT}; return r && JSON.stringify({
            reached: [...r.querySelectorAll('[data-reset-reached]')].map((e) => e.dataset.resetReached), cleared: [...r.querySelectorAll('[data-reset-cleared]')].map((e) => e.dataset.resetCleared),
            missed: [...r.querySelectorAll('[data-reset-missed]')].map((e) => e.dataset.resetMissed), said: r.innerText.replace(/\\s+/g, ' ').trim() }); })()`), "Reset link's result", 30000).then(JSON.parse);
        const resultWrapped = await b.eval(WRAPPED);
        c.report(resetAsk.startsWith('Makes a new link for your accounts.') && result.reached.slice().sort().join() === [den, second].sort().join() && !result.cleared.length && !result.missed.length
            && result.said.includes("On a device that's in none of these dens, press Reset link there too."),
        `Reset link asks first (${q(resetAsk)}), then names both dens reached: ${q({ ...result, reached: result.reached.map(nameOf), cleared: result.cleared.map(nameOf), missed: result.missed.map(nameOf) })}`);
        const allWrapped = [...askWrapped, ...resultWrapped];
        c.report(!allWrapped.length, `Reset link's confirmation and its result each read in a line${allWrapped.length ? `; wrapped: ${allWrapped.join('; ')}` : ''}`);
        await shot('reset');
        const held = await until(() => asOne('alice', ids.bob) && DENS.every((d) => denIn('bob', d.id)?.link === 'on'), "alice's install counting bob as one after the reset", 30000);
        c.report(held, `after the reset, alice's install still counts bob as one (${groups('alice')}); bob's install: ${links('bob')}`);
        const renewed = await until(() => { const r = rows(); return sameKey(r) && r[0].key !== relinked[0]?.key; }, 'the new key at both dens', 30000);
        reset = rows();
        c.report(renewed && reset[0]?.count === relinked[0]?.count + 1, `the reset puts a new key at both dens, one count up from ${relinked[0]?.count}: ${rowsSaid(reset)}`);
        await closeSettings(b);
    });

    await stage("carol: a sign-in's form, then alice's den joined with its box unticked", async () => {
        const carolOwn = await until(() => denIn('carol', second)?.link === 'on', "carol's link at her own den", 30000);
        await pair(b, CAROL);
        const DIALOG = `document.querySelector('[role=dialog]')`;
        await addDen(b);
        await waitFor(() => b.eval(`!!${DIALOG}?.querySelector('[data-way=address] input')`), 'Add a den');
        await b.eval(setValue(`${DIALOG}.querySelector('[data-way=address] input')`, denURL));
        await b.eval(`${DIALOG}.querySelector('[data-way=address]').requestSubmit(), true`);
        await waitFor(() => b.eval(`!!${DIALOG}?.querySelector('input[type=password][autocomplete=current-password]')`), 'the sign-in form');
        const signInBox = await b.eval(`!!document.getElementById('link-den')`);
        c.report(!signInBox, `the sign-in's form, Add a den by address at its password, has no box to link (${signInBox ? 'it has one' : 'none'})`);
        await shot('signin');
        await press(button(DIALOG, 'Back'), "the sign-in's Back");
        await waitFor(() => b.eval(`!!${DIALOG}?.querySelector('[data-way=invite] input')`), "Add a den's ways in again");
        await b.eval(setValue(`${DIALOG}.querySelector('[data-way=invite] input')`, lib('invite')));
        await b.eval(`${DIALOG}.querySelector('[data-way=invite]').requestSubmit(), true`);
        await press(button(DIALOG, 'Join as someone new'), 'Join as someone new, past the den the invite names', 15000);
        await waitFor(() => b.eval(`!!document.getElementById('link-den')`), "the join's box to link");
        const box = await b.eval(`JSON.stringify({ ticked: document.getElementById('link-den').checked, said: document.getElementById('link-den').closest('label')?.textContent.trim() || '' })`).then(JSON.parse);
        await shot('join');
        await b.eval(`document.getElementById('link-den').click(), true`);
        const unticked = await until(() => b.eval(`document.getElementById('link-den').checked === false`), 'the box unticked', 3000);
        c.report(box.ticked && unticked, `joining as someone new, from an install in a den already, offers the box to link, ticked (${q(box)}), which unticks (${unticked})`);
        await b.eval(`(() => { const s = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
            const set = (i, v) => { s.call(i, v); i.dispatchEvent(new Event('input', { bubbles: true })); };
            const [user, name] = [...${DIALOG}.querySelectorAll('input:not([type=password]):not([type=checkbox])')];
            set(user, 'carol'); set(name, 'Carol');
            for (const i of ${DIALOG}.querySelectorAll('input[type=password]')) set(i, 'carol password');
            return true; })()`);
        await press(`[...${DIALOG}.querySelectorAll('button[type=submit]')].find((x) => x.textContent.trim() === 'Join')`, 'Join');
        const SAVE = `document.querySelector('[data-recovery-save]')`;
        await waitFor(() => b.eval(`!!${SAVE}`), "carol's recovery codes", 30000);
        await b.eval(COPY_HERE);
        await press(button(SAVE, 'Copy'), "the recovery codes' Copy");
        const DONE = `[...document.querySelectorAll('button')].find((x) => x.textContent.trim() === 'Done' && !x.disabled)`;
        await press(DONE, 'Done let through', 5000);
        await waitFor(() => b.eval(`!!document.querySelector('[data-rail-den=${q(den)}]')`), "alice's den on carol's rail", 15000);
        const carolLinks = await until(() => denIn('carol', den)?.link === 'off' && denIn('carol', second)?.link === 'on', "carol's links", 30000);
        c.report(carolOwn && carolLinks, `carol's install keeps alice's den apart and her own linked: ${links('carol')}`);
        await until(() => row('m2a', 'carol')?.linked === 0, "carol's row off at alice's den");
        const [there, home] = [row('m2a', 'carol'), row('m2c', 'carol')];
        c.report(there?.linked === 0 && !there.key && home?.linked === 1 && !!home.key, `alice's den holds carol's row ${rowSaid(there)}; her own den ${rowSaid(home)}`);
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
        lib('stop', 'm2c');
        stopped = true;
        const down = await until(() => denIn('bob', second)?.state !== 'connected', 'Second Den offline for bob');
        c.report(down, `with carol's install stopped, Second Den is offline for bob's install: ${links('bob')}`);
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
        if (!stopped) lib('stop', 'm2c');
        stopped = true;
        const down = await until(() => denIn('bob', second)?.state !== 'connected', 'Second Den offline for bob');
        await openSettings(b, 'Linking');
        let shown = [];
        const waits = await until(async () => (shown = await linkRows()).some((r) => r.den === second && r.waits), "Second Den's switch waiting", 15000);
        c.report(down && waits, `with carol's install stopped, Second Den is offline for bob and its switch waits: ${linkRowsSaid(shown)}; bob's install: ${links('bob')}`);
        await press(`document.querySelector('[data-start-over-everywhere]')`, 'Start over everywhere');
        const OVER = `[...document.querySelectorAll('[role=dialog]')].find((d) => d.querySelector('[data-start-over-password], [data-start-over-offline]'))`;
        await waitFor(() => b.eval(`!!${OVER}`), "Start over everywhere's dialog");
        const asks = await b.eval(`JSON.stringify({ boxes: [...${OVER}.querySelectorAll('[data-start-over-password]')].map((e) => e.dataset.startOverPassword),
            offline: [...${OVER}.querySelectorAll('[data-start-over-offline]')].map((e) => e.dataset.startOverOffline) })`).then(JSON.parse);
        c.report(asks.boxes.join() === den && asks.offline.join() === second,
            `Start over everywhere asks Voice Den's password and says Second Den is offline: ${q({ boxes: asks.boxes.map(nameOf), offline: asks.offline.map(nameOf) })}`);
        await shot('start-over');
        const BOX = `${OVER}.querySelector('[data-start-over-password=${q(den)}]')`;
        await b.eval(setValue(BOX, 'bob password'));
        // The opener and the submit share their words, so the form submits.
        await b.eval(`${BOX}.form.requestSubmit(), true`);
        const STARTED = `document.querySelector('[data-started-over]')`;
        await waitFor(() => b.eval(`!!${STARTED} || !!${OVER}?.querySelector('[role=alert]')`), 'what Start over everywhere did', 60000);
        if (!(await b.eval(`!!${STARTED}`))) throw new Error(`Start over everywhere refused: ${await b.eval(`${words(OVER)}.slice(-300)`)}`);
        const started = await b.eval(`JSON.stringify((() => { const s = ${STARTED}; const reset = s.querySelector('[data-reset-link-result]');
            const done = [...s.querySelectorAll('button')].find((x) => x.textContent.trim() === 'Done');
            return { seal: (s.querySelector('[data-new-seal]')?.textContent.trim() || '').length,
                dens: Object.fromEntries([...s.querySelectorAll('[data-started-over-den]')].map((e) => [e.dataset.startedOverDen, e.dataset.done])),
                reached: reset ? [...reset.querySelectorAll('[data-reset-reached]')].map((e) => e.dataset.resetReached) : [],
                missed: reset ? [...reset.querySelectorAll('[data-reset-missed]')].map((e) => e.dataset.resetMissed) : [], waits: !!done?.disabled, dialog: !!${OVER},
                next: s.innerText.includes('Once your other devices are signed in again, press Reset link.') }; })())`).then(JSON.parse);
        await shot('started-over');
        c.report(started.next, `Start over everywhere's result says what comes next, Reset link once the other devices are signed in again (${started.next})`);
        c.report(started.seal > 0 && started.dens[den] === 'true' && started.dens[second] === 'false' && started.reached.join() === den && started.missed.join() === second && !started.dialog,
            `Start over everywhere shows the new key once (${started.seal} characters), Voice Den done and Second Den not, its link reached at Voice Den and missed at Second Den: ${q({
                ...started, dens: Object.fromEntries(Object.entries(started.dens).map(([k, v]) => [nameOf(k), v])), reached: started.reached.map(nameOf), missed: started.missed.map(nameOf) })}`);
        await b.eval(COPY_HERE);
        await press(button(STARTED, 'Copy'), "the key's Copy");
        const copied = await until(() => b.eval(`window.copied?.[0] === document.querySelector('[data-new-seal]').textContent.trim() && ${button(STARTED, 'Done')}?.disabled === false`),
            'the key copied, Done let through', 5000);
        c.report(started.waits && copied, `Done waits for Copy (${started.waits}), which copies the key shown and lets it through (${copied})`);
        await press(button(STARTED, 'Done'), 'Done');
        await waitFor(() => b.eval(`!${STARTED} && !!document.querySelector('[data-link-den]')`), "Linking's rows again");
        const flagged = listed('bob').dens;
        c.report(flagged.find((d) => d.den_id === second)?.start_over === true && !flagged.find((d) => d.den_id === den)?.start_over,
            `bob's install waits to finish starting over at Second Den alone: ${links('bob')}`);
        const voiceNew = await until(() => { const v = row('m2a', 'bob'); return !!v?.linked && !!v.key && v.key !== reset[0]?.key; }, "Voice Den's new key");
        overThere = row('m2a', 'bob');
        c.report(voiceNew && overThere?.count === reset[0]?.count + 1, `Voice Den holds bob's row with a new key, one count up from ${reset[0]?.count}: ${rowSaid(overThere)}`);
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
        c.report(up && lined && lineSaid.includes("Starting over isn't finished at Second Den."), `once Second Den connects again, the notices strip says ${q(lineSaid)}; bob's install: ${links('bob')}`);
        await shot('strip');
        await press(button(LINE, 'Finish'), "the line's Finish");
        const FINISH = `document.querySelector('[role=dialog] [data-finish-den]')?.closest('[role=dialog]')`;
        await waitFor(() => b.eval(`!!${FINISH}`), "Finish's dialog");
        const finishDen = await b.eval(words(`${FINISH}.querySelector('[data-finish-den]')`));
        await b.eval(setValue(`${FINISH}.querySelector('input[type=password]')`, 'bob password'));
        await b.eval(`${FINISH}.querySelector('input[type=password]').form.requestSubmit(), true`);
        const finished = await until(() => b.eval(`!${FINISH} && !${LINE}`), 'the dialog and the line gone', 30000);
        const left = finished ? '' : await b.eval(`(${FINISH})?.innerText.replace(/\\s+/g, ' ').slice(-200) || ''`);
        const settled = await until(() => DENS.every((d) => { const x = denIn('bob', d.id); return x?.link === 'on' && !x.start_over; }), "bob's dens linked and finished", 30000);
        c.report(finished && settled,
            `Finish, for ${q(finishDen)}, takes Second Den's password and the line goes (${finished}${left ? `; the dialog says ${q(left)}` : ''}); bob's install: ${links('bob')}`);
        await shot('finished');
        // Finishing the last den resets the link again: until then a device
        // on Second Den's old key could read the new one from its row.
        const ended = await until(() => { const r = rows(); return sameKey(r) && r[0].key !== overThere?.key && r[0].count === overThere?.count + 1; }, 'a newer key at both dens', 30000);
        c.report(ended, `both dens hold one key, newer than the one Start over everywhere left, one count up from ${overThere?.count}: ${rowsSaid(rows())}`);
    });
} catch (e) {
    c.fail(e);
} finally {
    await Promise.race([b?.close(), sleep(5000)]);
    c.finish();
}

// The link check: two people who share two dens. Alice and bob are each in
// alice's den and in Second Den, which carol's install hosts, their
// installs connected to both. Bob's install hasn't said whether to link
// his accounts, so his browser, new to Dens, meets one card asking that
// with link previews, its switch on; Continue, and both dens hold his row
// on with one key, as his install says. Bob writes to alice in their DM
// at each den, which her install reads, and reads her answer there, his
// DMs list holding both DMs, each under its den's name. Each install
// counts the other's two accounts as one person: alice's profile beside
// their DM and her card in Second Den say she's also in the other den, and
// bob's own card says nothing. His settings' Linking lists both dens
// Linked, each hint a line; Second Den turned off asks first, then reads
// Kept apart, alice's install no longer counting him as one while his
// still counts her, and on again asks nothing, the key back at both. Reset
// link reaches both dens, a new key at both, one count up, by which
// alice's install still counts him as one. Carol, in the same browser,
// finds no box to link on a sign-in's form, and joins alice's den with the
// join's box unticked, which leaves her row there off and her own den's
// on. Then, carol's install stopped, Start over everywhere asks Voice
// Den's password and says Second Den is offline, starts over at Voice Den,
// shows the new DM recovery key once, which Copy lets Done past, and
// leaves Second Den to finish; once it connects, the notices strip's
// Finish takes its password, and both dens hold one key, newer still, the
// link reset again as the last den finishes.
//
// What the dens hold is read from their databases, in lines of its own,
// so a line about the page or the service says only what they showed.
//
//   run.sh link chromium|firefox
import { execFileSync } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { BOB, CAROL, CLOSE_CARD, HOME, LINKING, addDen, checks, closeSettings, launch, lib, openSettings, pair, paired, token, waitFor } from './browsers.mjs';
import { WRAPPED } from './screens.mjs';

const [, , which] = process.argv;
const { DEN: den, DEN_URL: denURL, SECOND_DEN: second, LOBBY: lobby, DM: dm, SECOND_DM: secondDM } = process.env;
const c = checks();
const q = (s) => JSON.stringify(s);
const api = (who, path) => JSON.parse(lib('api', who, 'GET', path));
const BOB_PAGE = `http://localhost:${BOB.port}`;
const COMPOSER = `document.querySelector('textarea[placeholder^="Message "]')`;
// The dens, by the names their preps give them, each with the DM alice and
// bob have there and the instance that hosts it.
const DENS = [{ id: den, name: 'Voice Den', dm, host: 'm2a' }, { id: second, name: 'Second Den', dm: secondDM, host: 'm2c' }];
const nameOf = (id) => DENS.find((d) => d.id === id)?.name || id;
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

    await stage('a DM at each den', async () => {
        const tag = Date.now().toString(36);
        for (const d of DENS) {
            await b.go(`${BOB_PAGE}/den/${d.id}/${d.dm}`);
            await waitFor(() => b.eval(`!!${COMPOSER}`), `bob's DM with alice in ${d.name}`);
            const line = `to alice in ${d.name} ${tag}`;
            await b.eval(`${COMPOSER}.focus(), true`);
            await b.type(line);
            await b.key('Enter');
            const read = await until(() => api('alice', `/api/dens/${d.id}/channels/${d.dm}/messages?limit=5`).messages.some((m) => m.text === line),
                "bob's line on alice's install", 15000);
            const answer = `to bob in ${d.name} ${tag}`;
            lib('api', 'alice', 'POST', `/api/dens/${d.id}/channels/${d.dm}/messages`, q({ nonce: lib('nonce'), text: answer }));
            const shown = await until(() => b.eval(`document.body.innerText.includes(${q(answer)})`), "alice's answer on bob's page", 15000);
            c.report(read && shown, `in ${d.name}, alice's install reads what bob wrote in their DM (${read}), and his page shows her answer (${shown})`);
        }
        // A DM shows in the DMs place, whose list holds every den's: each of
        // the two rows names its den, beside a tile for each on the rail.
        const place = JSON.parse(await b.eval(`JSON.stringify({
            rows: ${q(DENS)}.map((d) => document.querySelector('[data-dms-list] [data-dms-row="' + d.id + ':' + d.dm + '"] [data-dms-den]')?.textContent || ''),
            tiles: ${q(DENS)}.map((d) => { const t = document.querySelector('[data-rail-den="' + d.id + '"]'); return t ? t.getAttribute('aria-current') || 'there' : 'missing'; }),
            slot: document.querySelector('[data-rail-dms]')?.getAttribute('aria-current') || '' })`));
        c.report(place.rows.join('|') === DENS.map((d) => d.name).join('|') && place.tiles.join('|') === 'there|there' && place.slot === 'page',
            `bob's DMs list holds the DM of each den under its den's name, the DMs slot ringed on the rail and a tile for each den beside it: ${q(place)}`);
        await b.shot(`${HOME}/shot-link-${which}.png`);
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

    await stage('Start over everywhere, Second Den offline', async () => {
        await b.go(`${BOB_PAGE}/`);
        await paired(b, "bob's page again");
        lib('stop', 'm2c');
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

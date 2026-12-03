// The link check: two people who share two dens. Alice and bob are each in
// alice's den and in Second Den, which carol's install hosts, their
// installs connected to both; and bob, in a browser, writes to alice in
// their DM at each, which her install reads, and reads her answer there,
// his DMs list holding both DMs, each under its den's name.
//
//   run.sh link chromium|firefox
import { setTimeout as sleep } from 'node:timers/promises';
import { BOB, HOME, checks, launch, lib, pair, waitFor } from './browsers.mjs';

const [, , which] = process.argv;
const { DEN: den, SECOND_DEN: second, DM: dm, SECOND_DM: secondDM } = process.env;
const c = checks();
const q = (s) => JSON.stringify(s);
const api = (who, path) => JSON.parse(lib('api', who, 'GET', path));
const COMPOSER = `document.querySelector('textarea[placeholder^="Message "]')`;
// The dens, by the names their preps give them, each with the DM alice and
// bob have there.
const DENS = [{ id: den, name: 'Voice Den', dm }, { id: second, name: 'Second Den', dm: secondDM }];

let b;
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

    b = await launch(which, which === 'chromium' ? 9631 : 9632);
    await pair(b, BOB);
    const tag = Date.now().toString(36);
    for (const d of DENS) {
        await b.go(`http://localhost:${BOB.port}/den/${d.id}/${d.dm}`);
        await waitFor(() => b.eval(`!!${COMPOSER}`), `bob's DM with alice in ${d.name}`);
        const line = `to alice in ${d.name} ${tag}`;
        await b.eval(`${COMPOSER}.focus(), true`);
        await b.type(line);
        await b.key('Enter');
        const read = await waitFor(() => api('alice', `/api/dens/${d.id}/channels/${d.dm}/messages?limit=5`).messages.some((m) => m.text === line),
            "bob's line on alice's install", 15000).then(() => true, () => false);
        const answer = `to bob in ${d.name} ${tag}`;
        lib('api', 'alice', 'POST', `/api/dens/${d.id}/channels/${d.dm}/messages`, q({ nonce: lib('nonce'), text: answer }));
        const shown = await waitFor(() => b.eval(`document.body.innerText.includes(${q(answer)})`), "alice's answer on bob's page", 15000).then(() => true, () => false);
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
} catch (e) {
    c.fail(e);
} finally {
    await Promise.race([b?.close(), sleep(5000)]);
    c.finish();
}

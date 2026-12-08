// The collections check, as alice in Chromium and bob in the browser named:
// - alice creates shared channel collections in #general (staff-only Guides
//   and everyone-writable Tips), adds a message via the bookmark picker,
//   edits/deletes a shared collection, removes bob's added item, and checks
//   all 4 collection audit kinds in Manage → Audit log;
// - bob verifies Guides (staff-only) is absent from his Save picker while Tips
//   (everyone) appears, adds his message to Tips, and checks ← #general back;
// - bob uses lazy "Saved" one-click bookmarking + filter/create ("Recipes"),
//   saves channel, role-gated #raids, DM-with-photo, and Notes messages into
//   Saved, and opens them (including decoded DM photo) in personal Collections,
//   from the DMs list's row, in the DMs place under the den's name, the den's
//   own list holding no row of them;
// - alice revokes Raiders from bob: bob's Saved count drops and the #raids
//   message disappears; alice re-grants Raiders and both return;
// - bob opens personal ("Recipes") and shared ("Tips") collections from Ctrl+K;
// - bob, in Second Den too, which v1.17.0 hosts: on its message his Save
//   picker offers Voice Den's personal collections apart, under its name,
//   unticked, asking Voice Den nothing while nothing is pressed; a press
//   saves a link there and ticks it, a press on a ticked row takes it out,
//   and reopened, a saved row starts unticked and a press comes back
//   ticked; Second Den's own Saved takes the message as an item; on Voice
//   Den's, it never offers Second Den, nor will the service save a link
//   there; Voice Den's Saved shows the link as a card, newest first, under
//   Second Den's name, counted, Jump going to it; with Second Den's
//   instance stopped, a link to a message his install never kept is the
//   grey placeholder, with no Remove, and nothing goes, and started again
//   it's the message; Remove takes a link out; and a link whose fetch
//   fails, the den connected, says it couldn't load the message;
// - bob checks 390×844 phone layout: bottom-sheet Save picker, channel
//   collections Back trail, and zero horizontal overflow; and in both
//   browsers, the picker with another den's section and the links' cards
//   at 390 pixels, nothing past the right edge.
//
//   run.sh collections chromium|firefox
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { ALICE, BOB, HOME, MANAGE, checks, launch, lib, manageFromName, openDMs, openDen, openManage, pair, waitFor } from './browsers.mjs';
import { AUDIT } from './screens.mjs';

const [, , which = 'chromium'] = process.argv;
const {
    DEN: den, GENERAL: general, RAIDS: raids, RAIDS_ROLE: raidsRole, BOB_ID: bobID,
    DM: dm, NOTES: notes, GEN_MSG_ALICE: genMsgAlice, GEN_MSG_BOB: genMsgBob,
    RAID_MSG: raidMsg, DM_MSG: dmMsg, NOTE_MSG: noteMsg,
    SECOND_DEN: secondDen, LOBBY: lobby, ARCHIVE: archive, OLD_MSG: oldMsg, OLD_UNKEPT: oldUnkept,
} = process.env;
const c = checks();
const step = (what) => console.error(`.. ${what}`);

const alice = await launch('chromium', 9571);
// The page's errors, for what a failure keeps.
await alice.cdp('Runtime.enable');
let bob = null;

const setInput = async (on, selector, value) => {
    await on.eval(`(() => {
        const el = ${selector};
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, ${JSON.stringify(value)});
        el.dispatchEvent(new Event('input', { bubbles: true }));
        return true;
    })()`);
};

// Two dens give the same IDs to collections and messages, so another
// den's row in the picker is found by its den too, a collection's tab and
// count by the den whose tabs hold it, and a link's card by its den and
// message.
const otherRow = (d, id) => `document.querySelector('[data-save-picker] [data-save-den="${d}"][data-save-option="${id}"]')`;
const ownRows = `[...document.querySelectorAll('[data-save-picker] [data-save-option]:not([data-save-den])')]`;
const tabOf = (d, id) => `document.querySelector('[data-collections-den="${d}"] [data-collection-tab="${id}"]')`;
const countOf = (d, id) => `document.querySelector('[data-collections-den="${d}"] [data-collection-count="${id}"]')?.textContent.trim()`;
const card = (d, m) => `document.querySelector('[data-collection-link="${d}:${m}"]')`;
// bobAPI calls bob's local API as his paired browser does, through
// lib.sh's api; a refusal comes back as { refused: what it said }, curl's
// own line about it kept out of the check's output.
const bobAPI = (method, path, body) => {
    try {
        const out = execFileSync('bash', ['-c', 'source "$0" && "$@"', new URL('./lib.sh', import.meta.url).pathname, 'api', 'bob', method, path,
            ...(body ? [JSON.stringify(body)] : [])], { stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim();
        return out ? JSON.parse(out) : {};
    } catch (e) {
        return { refused: e.stdout?.toString().trim() || e.message };
    }
};
const linksRaw = (col) => bobAPI('GET', `/api/dens/${den}/collections/${col}/links`).links || [];
const linksOf = (col) => linksRaw(col).map((l) => `${l.den_id}:${l.channel_id}:${l.message_id}`);
// VOICE_ASKS is what the page asked of Voice Den's collections since the
// browser's record of its requests was last emptied.
const VOICE_ASKS = `performance.getEntriesByType('resource').map((e) => e.name).filter((u) => u.includes(${JSON.stringify(`/api/dens/${den}/collection`)}))`;
// press presses another den's row in the picker, once it's ready, and
// says whether it then stands as ticked says.
const press = async (on, d, id, ticked) => {
    const row = otherRow(d, id);
    await waitFor(() => on.eval(`!!${row} && !${row}.disabled`), 'the row ready');
    await on.eval(`${row}.click(), true`);
    return waitFor(() => on.eval(`${row}?.getAttribute('aria-checked') === '${ticked}' && !${row}.disabled`), `the row ${ticked ? 'ticked' : 'unticked'}`).catch(() => false);
};
const secondState = () => (bobAPI('GET', '/api/dens').dens || []).find((d) => d.den_id === secondDen)?.state || '';
// openSaved shows one of a den's personal collections in its pane.
const openSaved = async (on, d, id) => {
    await on.go(`http://localhost:${BOB.port}/den/${d}/collections`);
    await waitFor(() => on.eval(`!!${tabOf(d, id)}`), `the collection's tab at ${d}`);
    await on.eval(`${tabOf(d, id)}.getAttribute('aria-selected') === 'true' || ${tabOf(d, id)}.click(), true`);
    await waitFor(() => on.eval(`${tabOf(d, id)}.getAttribute('aria-selected') === 'true' && !document.querySelector('[data-collections-body] .loading-spinner')`), 'the collection shown');
};

// keepNoDialog keeps what's left to read where + Collection opened no
// dialog: alice's page's picture, its address, the button, whether it's the
// one pressed, the dialogs, the page's errors, and the end of her
// instance's output and log, copied where the next prep won't remove them.
// The instance logs no message's words, and nothing of the page's text is
// kept but the picture.
async function keepNoDialog(name) {
    const kept = `${HOME}/kept-collections-${Date.now()}`;
    await alice.shot(`${kept}.png`).catch(() => {});
    const page = await alice.eval(`JSON.stringify({ at: location.pathname, button: (() => { const b = document.querySelector('[data-new-collection]');
        return b && { disabled: b.disabled, pressed: b.pressed === true, shown: b.getClientRects().length > 0 }; })(),
        dialogs: [...document.querySelectorAll('[role=dialog]')].map((d) => d.getAttribute('aria-label') || 'unnamed') })`).catch((e) => e.message);
    const errors = alice.events.filter((e) => e.method === 'Runtime.exceptionThrown' || (e.method === 'Runtime.consoleAPICalled' && e.params.type === 'error'))
        .map((e) => (e.params.exceptionDetails?.exception?.description || e.params.exceptionDetails?.text || e.params.args?.map((a) => a.value ?? a.description).join(' ') || '').slice(0, 200));
    const tail = (file) => {
        try {
            return execFileSync('tail', ['-n', '40', file]).toString();
        } catch (e) {
            return `${file}: ${e.message}\n`;
        }
    };
    fs.writeFileSync(`${kept}.log`, `${page}\n${errors.join('\n')}\n== m2a.log\n${tail(`${HOME}/m2a.log`)}== latest.log\n${tail(`${HOME}/.local/share/dens-dev/m2a/data/logs/latest.log`)}`);
    c.report(false, `+ Collection opened no dialog for ${name}: ${page}; ${errors.length} page errors${errors.length ? `, the last: ${errors.at(-1)}` : ''}; kept in ${kept}.png and .log`);
}

const openSavePicker = async (on, messageID) => {
    const sel = `[data-id=${JSON.stringify(messageID)}] [data-save-button]`;
    await waitFor(() => on.eval(`!!document.querySelector(${JSON.stringify(sel)})`), `save button for ${messageID}`);
    await on.eval(`document.querySelector(${JSON.stringify(sel)}).click(), true`);
    await waitFor(() => on.eval(`!!document.querySelector('[data-save-picker]')`), 'save picker open');
};

try {
    await pair(alice, ALICE);
    await alice.go(`http://localhost:${ALICE.port}/den/${den}/${general}`);
    await waitFor(() => alice.eval(`!!document.querySelector('[data-channel-collections]')`), 'alice channel collections button');

    step('alice creates shared collections in #general (Guides staff-only, Tips everyone, Temp to delete)');
    await alice.eval(`document.querySelector('[data-channel-collections]').click(), true`);
    await waitFor(() => alice.eval(`location.pathname.endsWith('/channels/${general}/collections') && !!document.querySelector('[data-new-collection]')`), 'alice #general collections pane');

    const createShared = async (name, whoAdds = 'staff') => {
        // The button pressed is marked, so a dialog that never opens says
        // whether the pane was made again after the press.
        await alice.eval(`(() => { const b = document.querySelector('[data-new-collection]'); b.pressed = true; b.click(); return true; })()`);
        await waitFor(() => alice.eval(`!!document.querySelector('[data-collection-name]')`), 'collection dialog').catch(async (e) => {
            await keepNoDialog(name);
            throw e;
        });
        await setInput(alice, `document.querySelector('[data-collection-name]')`, name);
        if (whoAdds === 'everyone') {
            await alice.eval(`document.querySelector('input[name="who_adds"][value="everyone"]').click(), true`);
        }
        await alice.eval(`document.querySelector('[data-collection-submit]').click(), true`);
        await waitFor(() => alice.eval(`[...document.querySelectorAll('[data-collection-tab]')].some((t) => t.textContent.includes(${JSON.stringify(name)}))`), `tab ${name}`);
        // The tab shows from the den's event a few milliseconds before the
        // dialog closes on its answer, and a press of + Collection under it
        // then opens nothing.
        await waitFor(() => alice.eval(`!document.querySelector('[role=dialog]')`), `the dialog for ${name} closed`);
    };
    await createShared('Guides', 'staff');
    await createShared('Tips', 'everyone');
    await createShared('Temp', 'staff');
    c.report(true, 'alice created Guides (staff), Tips (everyone), and Temp shared collections');

    // Delete Temp so collection.deleted is audited too.
    await alice.eval(`document.querySelector('[data-delete-collection]').click(), true`);
    await waitFor(() => alice.eval(`!!document.querySelector('[data-confirm-delete-collection]')`), 'delete confirm dialog');
    await alice.eval(`document.querySelector('[data-confirm-delete-collection]').click(), true`);
    await waitFor(() => alice.eval(`![...document.querySelectorAll('[data-collection-tab]')].some((t) => t.textContent.includes('Temp'))`), 'Temp deleted');

    // Return to #general via ← #general.
    await alice.eval(`document.querySelector('[data-collections-back]').click(), true`);
    await waitFor(() => alice.eval(`location.pathname.endsWith('/${general}')`), 'alice back in #general');
    c.report(true, '← #general returns to #general');

    // Alice saves her message into Guides.
    await openSavePicker(alice, genMsgAlice);
    const guidesID = await waitFor(() => alice.eval(`[...document.querySelectorAll('[data-save-option]')].find((b) => b.textContent.includes('Guides'))?.dataset.saveOption || ''`), 'Guides option');
    const tipsID = await alice.eval(`[...document.querySelectorAll('[data-save-option]')].find((b) => b.textContent.includes('Tips'))?.dataset.saveOption || ''`);
    await alice.eval(`document.querySelector('[data-save-option=${JSON.stringify(guidesID)}]').click(), true`);
    await waitFor(() => alice.eval(`document.querySelector('[data-save-option=${JSON.stringify(guidesID)}]')?.getAttribute('aria-checked') === 'true'`), 'Guides checked');
    await alice.key('Escape');
    await waitFor(() => alice.eval(`!document.querySelector('[data-save-picker]')`), 'picker closed');

    step('bob checks who_adds enforcement, adds to Tips, and uses lazy Saved + filter/create');
    bob = await launch(which, which === 'chromium' ? 9572 : 9573);
    await pair(bob, BOB);
    await bob.go(`http://localhost:${BOB.port}/den/${den}/${general}`);
    await waitFor(() => bob.eval(`!!document.querySelector('[data-id=${JSON.stringify(genMsgBob)}]')`), 'bob sees messages in #general');

    await openSavePicker(bob, genMsgBob);
    const bobSeesTipsOnly = await waitFor(() => bob.eval(`(() => {
        const opts = [...document.querySelectorAll('[data-save-option]')].map((b) => b.dataset.saveOption);
        return opts.includes(${JSON.stringify(tipsID)}) && !opts.includes(${JSON.stringify(guidesID)}) && !!document.querySelector('[data-lazy-saved]');
    })()`), 'bob sees Tips, not Guides, and sees lazy Saved');
    c.report(bobSeesTipsOnly, 'bob sees Tips (everyone), not Guides (staff), and sees virtual Saved row');

    // Bob adds his message to Tips AND clicks lazy Saved in one go.
    await bob.eval(`document.querySelector('[data-save-option=${JSON.stringify(tipsID)}]').click(), true`);
    await waitFor(() => bob.eval(`document.querySelector('[data-save-option=${JSON.stringify(tipsID)}]')?.getAttribute('aria-checked') === 'true'`), 'Tips checked by bob');
    await bob.eval(`document.querySelector('[data-lazy-saved]').click(), true`);
    const savedID = await waitFor(() => bob.eval(`[...document.querySelectorAll('[data-save-option]')].find((b) => b.textContent.includes('Saved') && b.getAttribute('aria-checked') === 'true')?.dataset.saveOption || ''`), 'lazy Saved created and checked');
    c.report(!!savedID, 'lazy Saved created and checked in one click');

    // Filter/create inline: "Recipes".
    await setInput(bob, `document.querySelector('[data-save-filter]')`, 'Recipes');
    await waitFor(() => bob.eval(`!!document.querySelector('[data-save-create]')`), '+ Create "Recipes"');
    await bob.eval(`document.querySelector('[data-save-create]').click(), true`);
    const recipesID = await waitFor(() => bob.eval(`[...document.querySelectorAll('[data-save-option]')].find((b) => b.textContent.includes('Recipes') && b.getAttribute('aria-checked') === 'true')?.dataset.saveOption || ''`), 'Recipes created and checked');
    c.report(!!recipesID, 'filter/create created Recipes and added message');
    await bob.key('Escape');
    await waitFor(() => bob.eval(`!document.querySelector('[data-save-picker]')`), 'bob picker closed');

    step('bob saves messages from #raids, DM with photo, and Notes into Saved');
    for (const [chID, msgID] of [[raids, raidMsg], [dm, dmMsg], [notes, noteMsg]]) {
        await bob.go(`http://localhost:${BOB.port}/den/${den}/${chID}`);
        await waitFor(() => bob.eval(`!!document.querySelector('[data-id=${JSON.stringify(msgID)}]')`), `message ${msgID} in ${chID}`);
        await openSavePicker(bob, msgID);
        await waitFor(() => bob.eval(`!!document.querySelector('[data-save-option=${JSON.stringify(savedID)}]')`), 'Saved option');
        await bob.eval(`document.querySelector('[data-save-option=${JSON.stringify(savedID)}]').click(), true`);
        await waitFor(() => bob.eval(`document.querySelector('[data-save-option=${JSON.stringify(savedID)}]')?.getAttribute('aria-checked') === 'true'`), `saved ${msgID}`);
        await bob.key('Escape');
        await waitFor(() => bob.eval(`!document.querySelector('[data-save-picker]')`), 'picker closed');
    }

    // His collections' row is the DMs list's alone. Bob has collections by
    // here, so a den's list that drew the row would show it: the one
    // question is put to the den's list, with its channels in it, and then
    // to the DMs list, where the row is.
    const ROW = `!!document.querySelector('[data-pane=list] [data-collections-row]')`;
    const CHANNELS = `[...document.querySelectorAll('[data-pane=list] nav[aria-label=Channels] button')].map((x) => x.textContent.trim()).filter((name) => name && name !== '⋯')`;
    await openDen(bob, den);
    await waitFor(() => bob.eval(`document.querySelector('[data-rail-den="${den}"]')?.getAttribute('aria-current') === 'page' && ${CHANNELS}.some((name) => name.startsWith('general'))`), "the den's list, with general in it");
    const inDen = JSON.parse(await bob.eval(`JSON.stringify({ channels: ${CHANNELS}, row: ${ROW} })`));

    // Bob opens personal Collections via the DMs list's row, and checks all 4 items + decoded DM photo.
    await openDMs(bob, den);
    await waitFor(() => bob.eval(`!!document.querySelector('[data-dms-list] [data-collections-row] button')`), 'Collections row in the DMs list');
    const inDMs = await bob.eval(ROW);
    await bob.eval(`document.querySelector('[data-dms-list] [data-collections-row] button').click(), true`);
    await waitFor(() => bob.eval(`location.pathname === '/den/${den}/collections' && document.querySelectorAll('[data-collection-item]').length === 4`), '4 items in Saved');
    // The pane is the DMs place's, its tabs grouped under the den's name.
    const placed = JSON.parse(await bob.eval(`JSON.stringify({
        slot: document.querySelector('[data-rail-dms]')?.getAttribute('aria-current'), tile: document.querySelector('[data-rail-den="${den}"]')?.getAttribute('aria-current'),
        group: document.querySelector('[data-collections-den="${den}"] [data-collections-den-name]')?.textContent.trim(),
        saved: !!document.querySelector('[data-collections-den="${den}"] [data-collection-tab=${JSON.stringify(savedID)}]') })`));
    c.report(placed.slot === 'page' && !placed.tile && !!placed.group && placed.saved && inDMs && inDen.channels.length > 0 && !inDen.row,
        `personal Collections show in the DMs place, Saved under its den's name, their row in the DMs list (${inDMs}) and none in the den's list, which holds ${inDen.channels.join(', ')} (${inDen.row}): ${JSON.stringify(placed)}`);
    const dmPhotoLoaded = await waitFor(() => bob.eval(`(() => {
        const item = document.querySelector('[data-collection-item=${JSON.stringify(dmMsg)}]');
        const img = item?.querySelector('img');
        return !!item && item.textContent.includes('DM beach photo') && !!img && img.complete && img.naturalWidth > 0;
    })()`), 'DM photo decoded and rendered in Saved');
    const noteDecoded = await bob.eval(`document.querySelector('[data-collection-item=${JSON.stringify(noteMsg)}]')?.textContent.includes('Bob private note')`);
    c.report(dmPhotoLoaded && noteDecoded, 'personal Saved renders channel, #raids, decoded DM photo, and Notes messages');
    await bob.shot(`${HOME}/shot-collections-personal.png`);

    step('role revocation hides #raids item and drops count; re-granting restores both');
    await alice.eval(`fetch('/api/dens/${den}/members/${bobID}/roles', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ role_ids: [] }) }).then((r) => r.ok)`);
    const hiddenOnRevoke = await waitFor(() => bob.eval(`(() => {
        const count = document.querySelector('[data-collection-count=${JSON.stringify(savedID)}]')?.textContent.trim();
        return count === '3' && !document.querySelector('[data-collection-item=${JSON.stringify(raidMsg)}]') && document.querySelectorAll('[data-collection-item]').length === 3;
    })()`), 'Saved dropped to 3 on role loss');
    c.report(hiddenOnRevoke, 'revoking Raiders hides #raids item and drops count to 3');

    await alice.eval(`fetch('/api/dens/${den}/members/${bobID}/roles', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ role_ids: [${JSON.stringify(raidsRole)}] }) }).then((r) => r.ok)`);
    const restoredOnGrant = await waitFor(() => bob.eval(`(() => {
        const count = document.querySelector('[data-collection-count=${JSON.stringify(savedID)}]')?.textContent.trim();
        return count === '4' && !!document.querySelector('[data-collection-item=${JSON.stringify(raidMsg)}]') && document.querySelectorAll('[data-collection-item]').length === 4;
    })()`), 'Saved restored to 4 on role regain');
    c.report(restoredOnGrant, 're-granting Raiders restores #raids item and count to 4');

    step('alice renames Guides, removes bob item from Tips, and verifies audit log');
    await alice.eval(`document.querySelector('[data-channel-collections]').click(), true`);
    await waitFor(() => alice.eval(`!!document.querySelector('[data-collection-tab=${JSON.stringify(guidesID)}]')`), 'Guides tab');
    await alice.eval(`document.querySelector('[data-collection-tab=${JSON.stringify(guidesID)}]').click(), true`);
    await alice.eval(`document.querySelector('[data-edit-collection]').click(), true`);
    await waitFor(() => alice.eval(`!!document.querySelector('[data-collection-name]')`), 'edit dialog');
    await setInput(alice, `document.querySelector('[data-collection-name]')`, 'Raid Guides');
    await alice.eval(`document.querySelector('input[name="who_adds"][value="everyone"]').click(), true`);
    await alice.eval(`document.querySelector('[data-collection-submit]').click(), true`);
    await waitFor(() => alice.eval(`document.querySelector('[data-collection-tab=${JSON.stringify(guidesID)}]')?.textContent.includes('Raid Guides')`), 'Guides renamed');

    await alice.eval(`document.querySelector('[data-collection-tab=${JSON.stringify(tipsID)}]').click(), true`);
    await waitFor(() => alice.eval(`!!document.querySelector('[data-remove-item=${JSON.stringify(genMsgBob)}]')`), 'bob item in Tips');
    await alice.eval(`document.querySelector('[data-remove-item=${JSON.stringify(genMsgBob)}]').click(), true`);
    await waitFor(() => alice.eval(`!document.querySelector('[data-collection-item=${JSON.stringify(genMsgBob)}]')`), 'bob item removed by alice');
    await alice.shot(`${HOME}/shot-collections-shared.png`);

    await manageFromName(alice);
    await waitFor(() => alice.eval(`!!${MANAGE}`), 'Manage dialog');
    await openManage(alice, den, 'Audit log');
    const auditOK = await waitFor(() => alice.eval(`(() => {
        const t = ${MANAGE}?.querySelector('[data-audit]')?.textContent || '';
        return t.includes('made the collection Guides in #general')
            && t.includes('changed the collection Raid Guides in #general')
            && t.includes('deleted the collection Temp in #general')
            && t.includes('removed a message added by @bob from Tips in #general');
    })()`), '4 collection audit lines');
    c.report(auditOK, 'Audit log records collection.created, updated, deleted, and item_removed');

    step('bob uses Ctrl+K switcher to jump to personal Recipes and shared Tips');
    await bob.eval(`document.querySelector('[data-switcher-button]').click(), true`);
    await waitFor(() => bob.eval(`!!document.querySelector('[data-switcher] input')`), 'switcher open');
    await setInput(bob, `document.querySelector('[data-switcher] input')`, 'Recipes');
    await waitFor(() => bob.eval(`!!document.querySelector('[data-switcher] [role=option]')`), 'Recipes option');
    await bob.eval(`document.querySelector('[data-switcher] [role=option]').click(), true`);
    const switchedPersonal = await waitFor(() => bob.eval(`location.pathname.endsWith('/collections') && document.querySelector('[data-collection-tab=${JSON.stringify(recipesID)}]')?.getAttribute('aria-selected') === 'true'`), 'switcher opened Recipes');
    c.report(switchedPersonal, 'Ctrl+K switcher opens personal collection tab');

    await bob.eval(`document.querySelector('[data-switcher-button]').click(), true`);
    await waitFor(() => bob.eval(`!!document.querySelector('[data-switcher] input')`), 'switcher open again');
    await setInput(bob, `document.querySelector('[data-switcher] input')`, 'Tips');
    await waitFor(() => bob.eval(`!!document.querySelector('[data-switcher] [role=option]')`), 'Tips option');
    await bob.eval(`document.querySelector('[data-switcher] [role=option]').click(), true`);
    const switchedShared = await waitFor(() => bob.eval(`location.pathname.endsWith('/channels/${general}/collections') && document.querySelector('[data-collection-tab=${JSON.stringify(tipsID)}]')?.getAttribute('aria-selected') === 'true'`), 'switcher opened Tips');
    c.report(switchedShared, 'Ctrl+K switcher opens shared channel collection tab');

    step("a message of Second Den, on v1.17.0: bob's picker offers Voice Den's personal collections apart, asking Voice Den nothing until a press");
    await bob.go(`http://localhost:${BOB.port}/den/${secondDen}/${lobby}`);
    await waitFor(() => bob.eval(`!!document.querySelector('[data-id=${JSON.stringify(oldMsg)}]')`), "Second Den's message in its lobby");
    await bob.eval('performance.clearResourceTimings(), true');
    await openSavePicker(bob, oldMsg);
    const offered = await waitFor(() => bob.eval(`(() => {
        const group = document.querySelector('[data-save-picker] [data-save-den-group="${den}"]');
        const rows = group ? [...group.querySelectorAll('[data-save-option]')] : [];
        if (!rows.length) return null;
        const all = [...document.querySelectorAll('[data-save-picker] [data-save-option], [data-save-picker] [data-lazy-saved]')];
        return JSON.stringify({ name: group.querySelector('[data-save-den-name]')?.textContent.trim(),
            rows: rows.map((r) => [r.dataset.saveOption, r.dataset.saveDen, r.getAttribute('aria-checked'), r.disabled]),
            groups: [...document.querySelectorAll('[data-save-picker] [data-save-den-group]')].map((g) => g.dataset.saveDenGroup),
            ownFirst: !all[0]?.dataset.saveDen && !!document.querySelector('[data-save-picker] [data-lazy-saved]') });
    })()`), "Voice Den's collections in the picker").then(JSON.parse);
    const ids = offered.rows.map((r) => r[0]);
    c.report(offered.name === 'Voice Den' && offered.groups.join() === den && ids.includes(savedID) && ids.includes(recipesID)
        && offered.rows.every((r) => r[1] === den && r[2] === 'false' && !r[3]) && offered.ownFirst,
        `the picker lists Second Den's own first, its virtual Saved, then Voice Den's personal collections under its name, unticked and ready: ${JSON.stringify(offered)}`);
    await bob.key('Escape');
    await waitFor(() => bob.eval(`!document.querySelector('[data-save-picker]')`), 'picker closed');
    const asked = await bob.eval(VOICE_ASKS);
    const none = linksOf(savedID).length + linksOf(recipesID).length;
    c.report(asked.length === 0 && none === 0,
        `opened and closed with nothing pressed, the page asked Voice Den nothing of its collections, and they hold no link: ${asked.length} requests, ${none} links`);

    step('a press saves the link there and ticks it, a press on the ticked row takes it out, and reopened, the row starts unticked and a press comes back ticked');
    await openSavePicker(bob, oldMsg);
    const ticked = await press(bob, den, savedID, true);
    const saved1 = linksRaw(savedID);
    const seen = await bob.eval(VOICE_ASKS);
    c.report(ticked && saved1.length === 1 && `${saved1[0].den_id}:${saved1[0].channel_id}:${saved1[0].message_id}` === `${secondDen}:${lobby}:${oldMsg}`
        && seen.some((u) => u.includes(`/collections/${savedID}/links`)),
        `a press on Voice Den's Saved saves the link there and ticks it, the page asking Voice Den then: ${saved1.length} link, ${seen.length} requests`);
    const unticked = await press(bob, den, savedID, false);
    c.report(unticked && linksRaw(savedID).length === 0, 'a press on the ticked row takes the link out');
    await press(bob, den, savedID, true);
    const first = linksRaw(savedID)[0];
    await bob.key('Escape');
    await waitFor(() => bob.eval(`!document.querySelector('[data-save-picker]')`), 'picker closed');
    await openSavePicker(bob, oldMsg);
    const reopened = await waitFor(() => bob.eval(`${otherRow(den, savedID)}?.getAttribute('aria-checked') || ''`), "Voice Den's Saved in the picker again");
    const again = await press(bob, den, savedID, true);
    const after = linksRaw(savedID);
    c.report(reopened === 'false' && again && after.length === 1 && !!first && after[0].added_at === first.added_at,
        `reopened, the saved row starts unticked, and a press comes back ticked, the den keeping the one link it had: ${reopened}, ${after.length} link`);
    // Second Den's own collections take its message as an item.
    await bob.eval(`document.querySelector('[data-save-picker] [data-lazy-saved]').click(), true`);
    const olderSavedID = await waitFor(() => bob.eval(`${ownRows}.find((b) => b.textContent.includes('Saved') && b.getAttribute('aria-checked') === 'true')?.dataset.saveOption || ''`),
        "Second Den's own Saved made and ticked");
    await bob.key('Escape');
    await waitFor(() => bob.eval(`!document.querySelector('[data-save-picker]')`), 'picker closed');

    step("a message of Voice Den: the picker never offers Second Den, which keeps no links, nor does the service save one there");
    const older = bobAPI('GET', `/api/dens/${secondDen}/state`);
    const olderCols = (older.collections || []).filter((x) => !x.channel_id).length;
    await bob.go(`http://localhost:${BOB.port}/den/${den}/${general}`);
    await waitFor(() => bob.eval(`!!document.querySelector('[data-id=${JSON.stringify(genMsgAlice)}]')`), "alice's message in #general");
    await openSavePicker(bob, genMsgAlice);
    await waitFor(() => bob.eval(`!!document.querySelector('[data-save-picker] [data-save-option=${JSON.stringify(savedID)}]')`), "the picker's own rows");
    // Each den's state reaches the picker as the page loads it, so a few
    // seconds pass without one.
    const others = await waitFor(() => bob.eval(`document.querySelectorAll('[data-save-picker] [data-save-den-group], [data-save-picker] [data-save-den]').length`),
        'another den in the picker', 4000).catch(() => 0);
    c.report(others === 0 && older.has_collections && !older.collection_links && olderCols === 1,
        `no other den in the picker, though bob has ${olderCols} personal collection at Second Den, which says collections ${older.has_collections} and links ${older.collection_links}`);
    await bob.key('Escape');
    await waitFor(() => bob.eval(`!document.querySelector('[data-save-picker]')`), 'picker closed');
    const refused = bobAPI('POST', `/api/dens/${secondDen}/collections/${olderSavedID}/links`, { den_id: den, channel_id: general, message_id: genMsgAlice });
    c.report(refused.refused?.includes("This den doesn't keep messages from other dens yet."), `the service refuses a link at Second Den before asking it: ${JSON.stringify(refused)}`);

    step("Second Den's own Saved holds its message as an item");
    await openSaved(bob, secondDen, olderSavedID);
    const item = await waitFor(() => bob.eval(`document.querySelector('[data-collection-item=${JSON.stringify(oldMsg)}]')?.innerText.includes('Older den raid plan')`),
        "Second Den's message in its Saved").catch(() => false);
    c.report(item && (await bob.eval(`${countOf(secondDen, olderSavedID)} === '1' && !document.querySelector('[data-collection-link]')`)), "Second Den's Saved shows its message as an item, counted 1");

    step("Voice Den's Saved: the link as a card under Second Den's name, counted, and Jump going to it");
    await openSaved(bob, den, savedID);
    const shown = await waitFor(() => bob.eval(`(() => { const e = ${card(secondDen, oldMsg)}; if (e?.dataset.linkState !== 'message') return null;
        return JSON.stringify({ den: e.querySelector('[data-link-den]')?.textContent.trim(), words: e.innerText, jump: !!e.querySelector('[data-jump-message]'),
            remove: !!e.querySelector('[data-remove-link="${secondDen}:${oldMsg}"]'), first: document.querySelector('[data-collections-body] article') === e,
            items: document.querySelectorAll('[data-collection-item]').length }); })()`), "the link's card, its message in").then(JSON.parse).catch((e) => ({ failed: e.message }));
    c.report(shown.den === 'Second Den' && shown.words?.includes('Older den raid plan') && shown.words.includes('Carol') && shown.jump && shown.remove && shown.first && shown.items === 4,
        `the card draws carol's message as an item, under Second Den's name, newest saved first, with Jump and Remove: ${JSON.stringify({ ...shown, words: undefined })}`);
    c.report(await bob.eval(`${countOf(den, savedID)} === '5'`), `Saved counts its 4 items and the link: ${await bob.eval(countOf(den, savedID))}`);
    await bob.shot(`${HOME}/shot-collections-link-${which}.png`);
    await bob.eval(`${card(secondDen, oldMsg)}.querySelector('[data-jump-message]').click(), true`);
    const jumped = await waitFor(() => bob.eval(`location.pathname === ${JSON.stringify(`/den/${secondDen}/${lobby}`)} && !!document.querySelector('[data-scroller] [data-id=${JSON.stringify(oldMsg)}]')`),
        'Jump in Second Den').catch(() => false);
    c.report(jumped, `Jump goes to the message in Second Den's lobby: ${await bob.eval('location.pathname')}`);

    step("Second Den's instance stopped: a link to a message bob's install never kept is the grey placeholder, and nothing goes");
    lib('stop', 'm2c');
    await waitFor(() => secondState() !== 'connected', "Second Den offline on bob's install");
    // The page saves nothing from a den that's offline, so the link to
    // carol's message in archive, which his install never fetched, is
    // saved through his API.
    const saved2 = bobAPI('POST', `/api/dens/${den}/collections/${savedID}/links`, { den_id: secondDen, channel_id: archive, message_id: oldUnkept });
    c.report(!saved2.refused && saved2.message_id === oldUnkept, `a link to a message of Second Den is saved while it's offline: ${JSON.stringify(saved2.refused || saved2.message_id)}`);
    await openSaved(bob, den, savedID);
    const placeholder = await waitFor(() => bob.eval(`(() => { const e = ${card(secondDen, oldUnkept)}; if (e?.dataset.linkState !== 'offline') return null;
        const item = document.querySelector('[data-collection-item]');
        return JSON.stringify({ den: e.querySelector('[data-link-den]')?.textContent.trim(), words: e.querySelector('p:last-child')?.textContent.trim(), all: e.innerText.replace(/\\s+/g, ' ').trim(),
            remove: !!e.querySelector('[data-remove-link]'), grey: getComputedStyle(e).backgroundColor !== getComputedStyle(item).backgroundColor }); })()`),
        'the placeholder').then(JSON.parse).catch((e) => ({ failed: e.message }));
    c.report(placeholder.den === 'Second Den' && placeholder.words === 'Second Den is offline' && !placeholder.remove && placeholder.grey,
        `the card is grey, under Second Den's name, saying it's offline, with no Remove: ${JSON.stringify(placeholder)}`);
    const kept = await waitFor(() => bob.eval(`${card(secondDen, oldMsg)}?.dataset.linkState === 'message'`), 'the kept message in its card', 10000)
        .catch(() => bob.eval(`${card(secondDen, oldMsg)}?.dataset.linkState || 'no card'`));
    c.report(kept === true, `the link to the message his install kept as he read it still shows it: ${kept === true ? 'message' : kept}`);
    const both = linksOf(savedID);
    c.report(both.length === 2 && (await bob.eval(`${countOf(den, savedID)} === '6'`)), `nothing was removed: ${both.length} links, counted ${await bob.eval(countOf(den, savedID))}`);
    await bob.shot(`${HOME}/shot-collections-offline-${which}.png`);

    step('Second Den started again: the card is the message');
    lib('start_second');
    await waitFor(() => secondState() === 'connected', "Second Den connected again on bob's install", 90000);
    const back = await waitFor(() => bob.eval(`${card(secondDen, oldUnkept)}?.dataset.linkState === 'message' && ${card(secondDen, oldUnkept)}.innerText.includes('Older den archive note')`),
        'the card resolved again', 60000).catch(() => false);
    const still = bobAPI('GET', `/api/dens/${secondDen}/state`);
    c.report(back && still.has_collections && !still.collection_links, `the card shows carol's message once Second Den is back, still on v1.17.0's build: links ${still.collection_links}`);

    step('Remove takes a link out, and the count follows');
    await bob.eval(`document.querySelector('[data-remove-link="${secondDen}:${oldUnkept}"]').click(), true`);
    const removed = await waitFor(() => bob.eval(`!${card(secondDen, oldUnkept)} && ${countOf(den, savedID)} === '5'`), 'the link removed').catch(() => false);
    const left = linksOf(savedID);
    c.report(removed && left.join() === `${secondDen}:${lobby}:${oldMsg}`, `Remove takes the card out, Saved counts 5, and the den keeps the other link alone: ${left.length}`);

    step("a link whose den is connected but whose message couldn't be fetched: grey, saying so, with no Remove");
    // The browser answers the page's fetch of the message with the
    // service's failure, a stand-in for one it couldn't make with the den
    // connected; Firefox's stand-in goes by the path alone.
    const at = `/api/dens/${secondDen}/channels/${archive}/messages`;
    await bob.answer(which === 'chromium' ? `${at}?around=${oldUnkept}&limit=1` : at, 503, JSON.stringify({ error: 'stand-in' }));
    bobAPI('POST', `/api/dens/${den}/collections/${savedID}/links`, { den_id: secondDen, channel_id: archive, message_id: oldUnkept });
    await openSaved(bob, den, savedID);
    const failed = await waitFor(() => bob.eval(`(() => { const e = ${card(secondDen, oldUnkept)}; if (e?.dataset.linkState !== 'offline') return null;
        return JSON.stringify({ den: e.querySelector('[data-link-den]')?.textContent.trim(), words: e.querySelector('p:last-child')?.textContent.trim(),
            remove: !!e.querySelector('[data-remove-link]') }); })()`), 'the card that failed').then(JSON.parse).catch((e) => ({ failed: e.message }));
    const connected = secondState();
    c.report(failed.words === "Couldn't load this message" && failed.den === 'Second Den' && !failed.remove && connected === 'connected' && bob.intercepted.length > 0,
        `the card says it couldn't load the message, Second Den ${connected}, with no Remove: ${JSON.stringify(failed)}`);
    bobAPI('DELETE', `/api/dens/${den}/collections/${savedID}/links/${secondDen}/${oldUnkept}`);

    step('390×844 phone layout: bottom-sheet Save picker, Back trails, zero horizontal overflow');
    if (which === 'chromium') {
        await bob.cdp('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
        await waitFor(() => bob.eval(`window.innerWidth <= 400`), 'phone viewport');
        await bob.go(`http://localhost:${BOB.port}/den/${den}/${general}`);
        await waitFor(() => bob.eval(`!!document.querySelector('[data-channel-collections]')`), 'phone channel collections button');
        await bob.eval(`document.querySelector('[data-channel-collections]').click(), true`);
        await waitFor(() => bob.eval(`location.pathname.endsWith('/channels/${general}/collections')`), 'phone channel collections open');
        // Back from channel collections returns to #general.
        await bob.eval('(setTimeout(() => history.back()), true)');
        const backToChannel = await waitFor(() => bob.eval(`location.pathname.endsWith('/${general}')`), 'phone Back to #general');
        c.report(backToChannel, 'phone Back from channel collections returns to #general');

        // Open Save picker via message actions -> bottom sheet.
        await waitFor(() => bob.eval(`!!document.querySelector('[data-id=${JSON.stringify(genMsgAlice)}] button[aria-label="Message actions"]')`), 'phone message row');
        await bob.eval(`document.querySelector('[data-id=${JSON.stringify(genMsgAlice)}] button[aria-label="Message actions"]').click(), true`);
        await waitFor(() => bob.eval(`!!document.querySelector('[data-sheet] [data-menu-item="save"]')`), 'Save to collection in phone sheet');
        await bob.eval(`document.querySelector('[data-sheet] [data-menu-item="save"]').click(), true`);
        const sheetOpen = await waitFor(() => bob.eval(`!!document.querySelector('[data-sheet] [data-save-picker]')`), 'phone bottom-sheet Save picker');
        const noOverflow = await bob.eval(`document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1`);
        c.report(sheetOpen && noOverflow, 'phone Save picker opens as bottom sheet with zero horizontal overflow');
        await bob.shot(`${HOME}/shot-collections-phone.png`);
    }

    step('at 390 pixels, the picker with Voice Den\'s section and the links\' cards, nothing past the right edge');
    // Firefox keeps its window 500 pixels wide at least.
    if (which !== 'chromium') await bob.bidi('browsingContext.setViewport', { context: bob.context, viewport: { width: 390, height: 844 } });
    await waitFor(() => bob.eval(`window.innerWidth <= 400`), 'phone viewport');
    await bob.go(`http://localhost:${BOB.port}/den/${secondDen}/${lobby}`);
    await waitFor(() => bob.eval(`!!document.querySelector('[data-id=${JSON.stringify(oldMsg)}] button[aria-label="Message actions"]')`), "Second Den's message on the phone");
    await bob.eval(`document.querySelector('[data-id=${JSON.stringify(oldMsg)}] button[aria-label="Message actions"]').click(), true`);
    await waitFor(() => bob.eval(`!!document.querySelector('[data-sheet] [data-menu-item="save"]')`), 'Save to collection in the sheet');
    await bob.eval(`document.querySelector('[data-sheet] [data-menu-item="save"]').click(), true`);
    await waitFor(() => bob.eval(`!!document.querySelector('[data-sheet] [data-save-den-group="${den}"]') && !${otherRow(den, savedID)}.disabled`), "the sheet's picker with Voice Den's section");
    const sheet = await bob.eval(AUDIT);
    c.report(!sheet.sideways && !sheet.over.length, `the picker's sheet, Voice Den's section in it, fits ${sheet.vw} pixels${sheet.over.length ? `: ${sheet.over.join('; ')}` : ''}`);
    await bob.shot(`${HOME}/shot-collections-phone-picker-${which}.png`);
    await openSaved(bob, den, savedID);
    await waitFor(() => bob.eval(`${card(secondDen, oldMsg)}?.dataset.linkState === 'message'`), "the link's card on the phone");
    const cards = await bob.eval(AUDIT);
    c.report(!cards.sideways && !cards.over.length, `the collection with the link's card fits ${cards.vw} pixels${cards.over.length ? `: ${cards.over.join('; ')}` : ''}`);
    await bob.shot(`${HOME}/shot-collections-phone-link-${which}.png`);
} catch (e) {
    c.fail(e);
} finally {
    await bob?.close();
    await alice?.close();
}

c.finish();

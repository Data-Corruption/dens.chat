// The messages check, of each message's ⋯ menu and links to messages, as bob
// in the browser named: the ⋯ showing on hover and focus, and its menu by
// keyboard, Reply, Copy text and Copy message link, Edit, and Delete through its
// dialog; Forward, a photo to a DM and to another den, where alice and
// carol open it; a DM's list of tasks, on bob's page and alice's beside
// it, ticked, edited, replied to under its quote and forwarded to a
// channel, the page naming to its service the message it shows with each;
// the hover bar's Reply and Edit, an edit's one row,
// and who else edits from the ⋯; the menu by touch, through a long press, a touch screen having
// no ⋯; a message's link in its color, underlined only on hover
// and keyboard focus; the chips of links to messages, opening one
// in its channel, in another channel, from another den and at an address
// its den left, and saying why one can't open: out of sight, gone, or in
// a den bob hasn't joined, even at his den's address; a covered spoiler
// hiding its links and chips, which ask for nothing until it's shown; the
// den's address as a browser sees it; alice, the owner, seeing whose
// message she's deleting; and a link into a den gone offline opening from
// the cache.
//
//   run.sh messages chromium|firefox
import { setTimeout as sleep } from 'node:timers/promises';
import { ALICE, BOB, CAROL, HOME, checks, launch, lib, openDMs, openDen, pair, waitFor } from './browsers.mjs';

const [, , which] = process.argv;
const { DEN: den, SECOND_DEN: den2, GENERAL: general, RANDOM_CHANNEL: random, LOBBY: lobby, BOB_FIRST: bob1, BOB_SECOND: bob2, DM: dm } = process.env;
const DEN_URL = 'http://127.0.0.1:18485';
const c = checks();
const step = (what) => console.error(`.. ${what}`);

const b = await launch(which, which === 'chromium' ? 9533 : 9534, { hover: true });
const shot = (name, on = b) => on.shot(`${HOME}/shot-messages-${which}-${name}.png`);
const at = (on, sel) => on.eval(`(() => { const el = ${sel}; if (!el) return ''; el.scrollIntoView({ block: 'center' }); const r = el.getBoundingClientRect(); return JSON.stringify([r.x + r.width / 2, r.y + r.height / 2]); })()`).then((r) => r && JSON.parse(r));
const may = (p) => p.catch(() => false);
// spot is where an element's middle is, scrolling nothing, as for a button
// that shows only while the pointer rests where it is.
const spotOf = (on, sel) => on.eval(`(() => { const r = ${sel}.getBoundingClientRect(); return JSON.stringify([r.x + r.width / 2, r.y + r.height / 2]); })()`).then(JSON.parse);
const ROW = (text) => `[...document.querySelectorAll('[data-id]')].find((r) => r.textContent.includes(${JSON.stringify(text)}))`;
const DOTS = (text) => `${ROW(text)}?.querySelector('button[aria-label="Message actions"]')`;
const MENU = `document.querySelector('[role=menu][aria-label="Message actions"]')`;
const DIALOG = `document.querySelector('[role=dialog][aria-label="Delete this message?"]')`;
const CHIP = (href) => `document.querySelector('[data-id] a[href="${href}"]')`;
const link = (channel, message) => `${DEN_URL}/#m/${den}/${channel}/${message}`;
const BAR = (text) => `${ROW(text)}?.querySelector('[data-message-bar]')`;
const shown = (on, text) => on.eval(`getComputedStyle(${BAR(text)}.parentElement).opacity`);
const items = (on = b) => on.eval(`[...(${MENU}?.querySelectorAll('[role=menuitem]') || [])].map((x) => x.textContent.trim())`);
const focused = (on = b) => on.eval(`(() => { const el = document.activeElement; return el?.getAttribute('aria-label') || el?.textContent.trim() || el?.tagName; })()`);
const has = (text, on = b) => on.eval(`document.body.innerText.includes(${JSON.stringify(text)})`);
const lit = (on, text) => on.eval(`!!${ROW(text)}?.className.includes('bg-warning/20')`);
// The clipboard copies to a list the check reads, rather than to the
// container's own, which headless browsers may refuse.
const tap = (on) => on.eval(`(() => { window.copied = []; navigator.clipboard.writeText = async (t) => { window.copied.push(t); }; return true; })()`);
const copied = (on = b) => on.eval('window.copied');
const open = async (on, who, d, channel) => {
    await on.go(`http://localhost:${who.port}/den/${d}/${channel}`);
    await waitFor(() => on.eval(`document.querySelectorAll('[data-id]').length > 0`), `${d}/${channel}'s messages`);
    await tap(on);
};
// press presses keys in turn, as a member would.
const press = async (...keys) => {
    for (const k of keys) {
        await b.key(k);
        await sleep(150);
    }
};
const menuWith = (focus) => waitFor(async () => (await items()).length > 0 && (await focused()) === focus, `the menu, at ${focus}`, 5000);

try {
    await pair(b, BOB);
    await open(b, BOB, den, general);

    step('the ⋯ shows on hover and on focus');
    const away = await shown(b, "Bob's first");
    const row = await at(b, ROW("Bob's first"));
    await b.move(row[0], row[1]);
    const hovered = await may(waitFor(async () => (await shown(b, "Bob's first")) === '1', 'the ⋯ on hover', 3000));
    await b.move(5, 5);
    await waitFor(async () => (await shown(b, "Bob's first")) === '0', 'the ⋯ hidden again', 3000);
    await b.eval(`${DOTS("Bob's first")}.focus(), true`);
    const onFocus = (await shown(b, "Bob's first")) === '1';
    c.report(away === '0' && hovered && onFocus, `the ⋯ is hidden (${away}), and shows on hover (${hovered}) and on focus (${onFocus})`);

    step('its menu by keyboard');
    await press('Enter');
    const opened = await may(menuWith('Reply'));
    const all = await items();
    await shot('menu');
    await press('ArrowDown');
    const down = await focused();
    await press('ArrowUp', 'ArrowUp');
    const wrapped = await focused();
    await press('Home');
    const home = await focused();
    await press('End');
    const end = await focused();
    await press('Escape');
    const closed = !(await b.eval(`!!${MENU}`)) && (await focused()) === 'Message actions';
    c.report(opened && JSON.stringify(all) === JSON.stringify(['Reply', 'Forward', 'Save to collection', 'Add reaction', 'Edit', 'Let others edit', 'Copy text', 'Copy message link', 'Delete']) &&
        down === 'Forward' && wrapped === 'Delete' && home === 'Reply' && end === 'Delete' && closed,
        `Enter opened ${JSON.stringify(all)} at Reply (${opened}); the arrows moved to ${down} and round to ${wrapped}, Home to ${home}, End to ${end}, and Escape closed it back to the ⋯ (${closed})`);

    step('Reply, Copy text and Copy message link');
    await press('ArrowDown');
    await menuWith('Reply');
    await press('Enter');
    const replying = await may(waitFor(async () => (await has('Replying to Bob')) && (await b.eval(`document.activeElement?.tagName === 'TEXTAREA'`)), 'the reply in the composer', 5000));
    await press('Escape');
    await b.eval(`${DOTS("Bob's first")}.focus(), true`);
    await press('Enter');
    await menuWith('Reply');
    await press('ArrowDown', 'ArrowDown', 'ArrowDown', 'ArrowDown', 'ArrowDown', 'ArrowDown', 'Enter');
    const text = await may(waitFor(async () => (await copied())?.includes("Bob's first") && (await has('Text copied')), 'the text copied', 5000));
    await press('Enter');
    await menuWith('Reply');
    await press('End', 'ArrowUp', 'Enter');
    const linked = await may(waitFor(async () => (await copied())?.includes(link(general, bob1)) && (await has('Link copied')), 'the link copied', 5000));
    c.report(replying && text && linked, `Reply started a reply in the composer (${replying}), Copy text copied the text (${text}), and Copy message link ${link(general, bob1)} (${linked}): ${JSON.stringify(await copied())}`);

    step('Edit');
    await b.eval(`${DOTS("Bob's first")}.focus(), true`);
    await press('Enter');
    await menuWith('Reply');
    await press('ArrowDown', 'ArrowDown', 'ArrowDown', 'ArrowDown', 'Enter');
    const editing = await may(waitFor(() => b.eval(`(() => { const el = document.activeElement; return el?.tagName === 'TEXTAREA' && el.value === "Bob's first" && el.selectionStart === el.value.length; })()`), 'the edit box, caret at its end', 5000));
    await b.type(' (fixed)');
    await press('Enter');
    const edited = await may(waitFor(() => b.eval(`!!${ROW("Bob's first (fixed)")}?.textContent.includes('(edited)')`), 'the edit saved', 5000));
    c.report(editing && edited, `Edit opened the box with the caret at the end (${editing}), and Enter saved it (${edited})`);

    step('the hover bar: react, Reply and Edit on his own, then ⋯');
    const bar = (text) => b.eval(`[...(${BAR(text)}?.querySelectorAll('button') || [])].map((x) => x.getAttribute('aria-label'))`);
    const mine = await bar("Bob's second");
    const alices = await bar("Alice's first");
    const spotBar = await at(b, ROW("Bob's second"));
    await b.move(spotBar[0], spotBar[1]);
    await may(waitFor(async () => (await shown(b, "Bob's second")) === '1', 'the bar on hover', 3000));
    await shot('bar');
    const reply = await spotOf(b, `${BAR("Bob's second")}.querySelector('[data-reply-button]')`);
    await b.click(reply[0], reply[1]);
    const barReply = await may(waitFor(async () => (await has('Replying to Bob')) && (await b.eval(`document.activeElement?.tagName === 'TEXTAREA'`)), 'a reply from the bar', 5000));
    await press('Escape');
    const again = await at(b, ROW("Bob's second"));
    await b.move(again[0], again[1]);
    await may(waitFor(async () => (await shown(b, "Bob's second")) === '1', 'the bar on hover again', 3000));
    const edit = await spotOf(b, `${BAR("Bob's second")}.querySelector('[data-edit-button]')`);
    await b.click(edit[0], edit[1]);
    const barEdit = await may(waitFor(() => b.eval(`document.activeElement?.tagName === 'TEXTAREA' && document.activeElement.value === "Bob's second"`), 'an edit from the bar', 5000));
    // Under the box, one row: Save, Cancel and the keys, nothing of who else edits.
    const under = JSON.parse(await b.eval(`(() => {
        const box = document.activeElement, below = [...box.parentElement.children].filter((e) => e !== box);
        const row = below[0], tops = row ? [...row.children].map((e) => Math.round(e.getBoundingClientRect().top + e.getBoundingClientRect().height / 2)) : [];
        return JSON.stringify({ below: below.length, items: row ? [...row.children].map((e) => e.textContent.trim()) : [], level: tops.length > 0 && Math.max(...tops) - Math.min(...tops) <= 2,
            sharing: box.closest('[data-id]').innerText.includes('can edit this') });
    })()`));
    await shot('edit');
    await b.type(' (from the bar)');
    await press('Enter');
    const barSaved = await may(waitFor(() => b.eval(`!!${ROW("Bob's second (from the bar)")}?.textContent.includes('(edited)')`), 'the edit from the bar saved', 5000));
    c.report(JSON.stringify(mine) === JSON.stringify(['Add a reaction', 'Reply', 'Save to collection', 'Edit', 'Message actions'])
        && JSON.stringify(alices) === JSON.stringify(['Add a reaction', 'Reply', 'Save to collection', 'Message actions']) && barReply && barEdit && barSaved
        && under.below === 1 && JSON.stringify(under.items) === JSON.stringify(['Save', 'Cancel', 'Enter to save, Escape to cancel']) && under.level && !under.sharing,
    `the bar holds ${JSON.stringify(mine)} on his own and ${JSON.stringify(alices)} on alice's; its Reply started a reply (${barReply}), its Edit opened the box (${barEdit}) under which is one row ${JSON.stringify(under)}, and saved (${barSaved})`);

    step('who else edits, from the ⋯');
    const EDITORS = `document.querySelector('[role=dialog][aria-label="Who else can edit this"]')`;
    await b.eval(`${DOTS("Bob's second")}.focus(), true`);
    await press('Enter');
    await menuWith('Reply');
    await b.eval(`[...${MENU}.querySelectorAll('[role=menuitem]')].find((x) => x.textContent.trim() === 'Let others edit').click(), true`);
    const asks = await may(waitFor(() => b.eval(`!!${EDITORS}?.querySelector('label input[type=checkbox]')`), 'the editors dialog', 5000));
    await b.eval(`[...${EDITORS}.querySelectorAll('label')].find((l) => l.textContent.includes('Alice')).querySelector('input').click(), true`);
    await b.eval(`[...${EDITORS}.querySelectorAll('button')].find((x) => x.textContent.trim() === 'Save').click(), true`);
    const sharedNow = await may(waitFor(() => b.eval(`!${EDITORS} && !!${ROW("Bob's second")}?.textContent.includes('(shared)')`), 'the message shared', 5000));
    // Taken back, as the dialog opens on who edits it now, for alice's
    // menu of it later.
    await b.eval(`${DOTS("Bob's second")}.focus(), true`);
    await press('Enter');
    await menuWith('Reply');
    await b.eval(`[...${MENU}.querySelectorAll('[role=menuitem]')].find((x) => x.textContent.trim() === 'Let others edit').click(), true`);
    await waitFor(() => b.eval(`!!${EDITORS}?.querySelector('label input[type=checkbox]')`), 'the editors dialog again', 5000);
    const ticked = await b.eval(`[...${EDITORS}.querySelectorAll('label')].find((l) => l.textContent.includes('Alice')).querySelector('input').checked`);
    await b.eval(`[...${EDITORS}.querySelectorAll('label')].find((l) => l.textContent.includes('Alice')).querySelector('input').click(), true`);
    await b.eval(`[...${EDITORS}.querySelectorAll('button')].find((x) => x.textContent.trim() === 'Save').click(), true`);
    const unshared = await may(waitFor(() => b.eval(`!${EDITORS} && !${ROW("Bob's second")}?.textContent.includes('(shared)')`), 'the message unshared', 5000));
    c.report(asks && sharedNow && ticked && unshared,
        `Let others edit, in the ⋯, asked who (${asks}), Save shared the message with alice (${sharedNow}), and the dialog opened on her ticked (${ticked}) to take it back (${unshared})`);

    step('Delete asks first');
    await b.eval(`${DOTS("Bob's third")}.focus(), true`);
    await press('Enter');
    await menuWith('Reply');
    await press('End', 'Enter');
    const asked = await may(waitFor(async () => (await b.eval(`!!${DIALOG}`)) && (await focused()) === 'Delete', 'the dialog, at Delete', 5000));
    const says = await b.eval(`${DIALOG}?.innerText || ''`);
    await shot('dialog');
    await press('Escape');
    const kept = await may(waitFor(async () => !(await b.eval(`!!${DIALOG}`)) && (await focused()) === 'Message actions' && (await b.eval(`!!${ROW("Bob's third")}`)), 'the dialog gone, the message kept', 5000));
    await press('Enter');
    await menuWith('Reply');
    await press('End', 'Enter');
    await waitFor(async () => (await focused()) === 'Delete', 'the dialog again', 5000);
    await press('Enter');
    const deleted = await may(waitFor(async () => !(await b.eval(`!!${ROW("Bob's third")}`)) && !(await b.eval(`!!${DIALOG}`)), 'the message deleted', 5000));
    c.report(asked && says.includes("It goes for everyone, and can't be brought back.") && !says.includes('This is') && kept && deleted,
        `Delete opened its dialog at its button (${asked}), saying ${JSON.stringify(says)}; Escape kept the message (${kept}), and Delete deleted it (${deleted})`);

    step("another member's message, and the menu's side");
    await b.eval(`${DOTS("Alice's first")}.focus(), true`);
    await press('Enter');
    await menuWith('Reply');
    const theirs = await items();
    await press('Escape');
    // The last message's menu opens upward, inside the list.
    const last = `[...document.querySelectorAll('[data-id]')].at(-1)`;
    await b.eval(`${last}.querySelector('button[aria-label="Message actions"]').focus(), true`);
    await press('Enter');
    await menuWith('Reply');
    const inside = await b.eval(`${MENU}.getBoundingClientRect().bottom <= document.querySelector('[data-scroller]').getBoundingClientRect().bottom + 1`);
    await press('Escape');
    c.report(JSON.stringify(theirs) === JSON.stringify(['Reply', 'Forward', 'Save to collection', 'Add reaction', 'Copy text', 'Copy message link']) && inside,
        `alice's message offers bob ${JSON.stringify(theirs)}, and the last message's menu stays inside the list (${inside})`);

    step("a message's link, underlined only on hover and keyboard focus");
    const LINK = `${ROW("Alice's link")}?.querySelector('a[href="https://example.com/a/page"]')`;
    const decoration = () => b.eval(`getComputedStyle(${LINK}).textDecorationLine`);
    const rest = await decoration();
    const colored = await b.eval(`getComputedStyle(${LINK}).color !== getComputedStyle(${LINK}.parentElement).color`);
    const spot = await at(b, LINK);
    await b.move(spot[0], spot[1]);
    await sleep(200);
    const onHover = await decoration();
    await b.move(5, 5);
    await sleep(200);
    const left = await decoration();
    // The keyboard reaches it from the ⋯ of the message before it.
    await b.eval(`${DOTS("Alice's first")}.focus(), true`);
    for (let i = 0; i < 6 && !(await b.eval(`document.activeElement === ${LINK}`)); i++) await press('Tab');
    const reached = await b.eval(`document.activeElement === ${LINK}`);
    const focusLine = await decoration();
    await shot('link');
    await b.eval(`document.activeElement?.blur(), true`);
    c.report(rest === 'none' && colored && onHover === 'underline' && left === 'none' && reached && focusLine === 'underline',
        `a message's link is set apart by its color (${colored}) and not underlined (${rest}), but on hover (${onHover}, then ${left} once the pointer left) and with the keyboard's focus (${focusLine}, reached: ${reached})`);

    step('links to messages');
    // Bob's message of links: here, there, staff, gone, away, moved and
    // taken, in order.
    const CHIPS = `[...${ROW(' away ')}.querySelectorAll('a')]`;
    const chip = (i) => `${CHIPS}[${i}]`;
    const chips = await b.eval(`${CHIPS}.map((a) => a.textContent.trim())`);
    const titled = await b.eval(`${chip(0)}.title === ${JSON.stringify(link(general, bob1))}`);
    c.report(JSON.stringify(chips) === JSON.stringify(['#general', '#random', '#unknown', '#general', '127.0.0.1:18499', '#general', '127.0.0.1:18485']) && titled,
        `the chips read ${JSON.stringify(chips)}, with the address on hover (${titled})`);
    // The list settles first: the foot's bar goes as the view reaches the
    // newest, which moves the rows over it.
    const click = async (sel) => {
        await waitFor(() => at(b, sel), sel);
        await sleep(400);
        const p = await at(b, sel);
        await b.click(p[0], p[1]);
    };
    const why = (i) => b.eval(`${chip(i)}.nextElementSibling?.getAttribute('role') === 'status' ? ${chip(i)}.nextElementSibling.textContent : ''`);
    const refusals = [];
    for (const i of [2, 3, 4, 6]) {
        await click(chip(i));
        refusals.push(await may(waitFor(() => why(i), `why chip ${i} won't open`, 5000)));
    }
    await shot('chips');
    c.report(JSON.stringify(refusals) === JSON.stringify(["That channel is gone, or you can't see it.", 'That message is gone: it was deleted, or the den no longer keeps it.',
        "You haven't joined the den at 127.0.0.1:18499.", "You haven't joined the den at 127.0.0.1:18485."]), `the others say why they won't open: ${JSON.stringify(refusals)}`);
    await click(chip(0));
    const here = await may(waitFor(() => lit(b, "Bob's first"), 'the message lit in place', 5000));
    // Wait out the light, so the next one is the moved link's.
    await waitFor(async () => !(await lit(b, "Bob's first")), 'the light gone', 5000);
    await click(chip(5));
    const moved = await may(waitFor(() => lit(b, "Bob's first"), 'the message lit from its old address', 5000));
    await click(chip(1));
    const inRandom = await may(waitFor(async () => (await b.eval(`location.pathname`)) === `/den/${den}/${random}`, 'random open', 10000));
    const there = inRandom && (await may(waitFor(() => lit(b, 'In random'), 'the message lit in random', 3000)));
    c.report(here && moved && there, `a link opened its message in the same channel (${here}), from an address the den left (${moved}), and in another channel (${there})`);

    step('a covered spoiler covers its links and chips, which ask for nothing until shown');
    const SPOILER = `${ROW('Covered')}?.querySelector('[role=button]')`;
    await waitFor(() => b.eval(`!!${SPOILER}?.querySelector('[data-event-link], a')`), 'the covered spoiler', 5000);
    const fetched = () => b.eval(`performance.getEntriesByType('resource').some((e) => e.name.includes('/events/999'))`);
    // Whatever in it shows: a color or a background that isn't
    // transparent, on anything not hidden.
    const showing = () => b.eval(`JSON.stringify([...${SPOILER}.querySelectorAll('*')].filter((el) => {
        const s = getComputedStyle(el), clear = (v) => v === 'rgba(0, 0, 0, 0)' || v === 'transparent';
        return s.visibility !== 'hidden' && (!clear(s.color) || !clear(s.backgroundColor));
    }).map((el) => el.tagName.toLowerCase()))`).then(JSON.parse);
    const focusable = () => b.eval(`(() => { const a = ${SPOILER}.querySelector('a'); a.focus(); const got = document.activeElement === a; a.blur(); return got; })()`);
    await sleep(1000);
    const covered = { showing: await showing(), asked: await fetched(), focus: await focusable() };
    await shot('spoiler');
    await b.eval(`${SPOILER}.click(), true`);
    const askedOnce = await may(waitFor(fetched, 'the event asked for once shown', 5000));
    const uncovered = await showing();
    c.report(covered.showing.length === 0 && !covered.asked && !covered.focus && askedOnce && uncovered.length > 0,
        `a covered spoiler shows nothing of its link, mention and chips (${JSON.stringify(covered.showing)}), asks nothing of its event (asked: ${covered.asked}) and lets nothing in it take the focus (${covered.focus}); shown, it asks (${askedOnce}) and they show (${JSON.stringify(uncovered)})`);

    step('a link from another den');
    await open(b, BOB, den2, lobby);
    const label = await waitFor(() => b.eval(`(${CHIP(link(general, bob2))})?.textContent.trim()`), 'the chip into Voice Den', 5000).catch(() => '');
    await click(CHIP(link(general, bob2)));
    const across = await may(waitFor(async () => (await b.eval(`location.pathname`)) === `/den/${den}/${general}` && (await lit(b, "Bob's second")), "bob's second lit in Voice Den", 10000));
    c.report(label === 'Voice Den › #general' && across, `the chip in Second Den reads ${JSON.stringify(label)}, and opened the message in Voice Den (${across})`);

    step("the den's address in a browser");
    await b.go(`${link(general, bob1)}`);
    const line = await b.eval(`document.body.innerText.trim()`);
    c.report(line.startsWith('This is a den: a community on Dens'), `the den's address answers ${JSON.stringify(line)}`);

    step('Forward, a photo to a DM and to another den, where alice and carol open it');
    await open(b, BOB, den, general);
    const FORWARD = `document.querySelector('[role=dialog][data-forward]')`;
    const forwardTo = async (query, said) => {
        await b.eval(`${DOTS("Alice's photo")}.focus(), true`);
        await press('Enter');
        await menuWith('Reply');
        await press('ArrowDown', 'Enter');
        await waitFor(() => b.eval(`!!${FORWARD} && document.activeElement === ${FORWARD}.querySelector('input')`), 'Forward, typing', 5000);
        await b.type(query);
        await sleep(300);
        const marked = await b.eval(`${FORWARD}.querySelector('[aria-selected="true"]')?.textContent.trim() || ''`);
        await shot(`forward-${query}`);
        await press('Enter');
        const went = await may(waitFor(async () => !(await b.eval(`!!${FORWARD}`)) && (await has(said)), said, 30000));
        return { marked, went };
    };
    const toDM = await forwardTo('alice', 'Forwarded to Alice');
    const toLobby = await forwardTo('lobby', 'Forwarded to #lobby');
    // The newest row is the forward, marked, its photo loaded.
    const arrived = (on) => on.eval(`(() => { const r = [...document.querySelectorAll('[data-id]')].at(-1), img = r?.querySelector('img');
        return !!r?.querySelector('[data-forwarded]') && !!img && img.complete && img.naturalWidth > 0; })()`);
    const fwdHeader = (on) => on.eval(`(() => { const r = [...document.querySelectorAll('[data-id]')].at(-1), h = r?.querySelector('[data-forwarded]');
        return JSON.stringify({ text: h?.textContent.trim() || '', chip: h?.querySelector('[data-forward-link]')?.textContent.trim() || '' }); })()`).then(JSON.parse);
    await pair(b, ALICE);
    await open(b, ALICE, den, dm);
    const inDM = await may(waitFor(() => arrived(b), 'the forward in the DM', 10000));
    const dmHdr = await fwdHeader(b);
    await shot('forwarded-dm');
    await click(`[...document.querySelectorAll('[data-id]')].at(-1)?.querySelector('[data-forward-link]')`);
    const dmJumped = await may(waitFor(async () => (await b.eval(`location.pathname`)) === `/den/${den}/${general}` && (await lit(b, "Alice's photo")), 'DM forward link jumped to general', 10000));
    await pair(b, CAROL);
    await open(b, CAROL, den2, lobby);
    const inLobby = await may(waitFor(() => arrived(b), 'the forward in lobby', 10000));
    const carolHdr = await fwdHeader(b);
    await shot('forwarded-lobby');
    await pair(b, BOB);
    await open(b, BOB, den2, lobby);
    await may(waitFor(async () => (await fwdHeader(b)).chip === 'Voice Den · #general', 'cross-den forward chip for bob', 10000));
    const bobHdr = await fwdHeader(b);
    await click(`[...document.querySelectorAll('[data-id]')].at(-1)?.querySelector('[data-forward-link]')`);
    const crossJumped = await may(waitFor(async () => (await b.eval(`location.pathname`)) === `/den/${den}/${general}` && (await lit(b, "Alice's photo")), 'cross-den forward link jumped to Voice Den', 10000));
    c.report(toDM.marked.startsWith('Alice') && toDM.went && toLobby.marked.startsWith('lobby') && toLobby.went && inDM && inLobby
        && dmHdr.text === 'Forwarded from #general' && dmHdr.chip === '#general' && dmJumped
        && carolHdr.text === 'Forwarded from another den' && carolHdr.chip === ''
        && bobHdr.text === 'Forwarded from Voice Den · #general' && bobHdr.chip === 'Voice Den · #general' && crossJumped,
    `Forward found ${JSON.stringify(toDM.marked)} and sent it (${toDM.went}), and ${JSON.stringify(toLobby.marked)} (${toLobby.went}); alice opens it in the DM (${inDM}, ${JSON.stringify(dmHdr)}, jumped: ${dmJumped}), carol in Second Den (${inLobby}, ${JSON.stringify(carolHdr)}), and bob follows ${JSON.stringify(bobHdr)} (${crossJumped})`);

    step("a DM's list of tasks, ticked, edited, replied to and forwarded, on bob's page and alice's beside it");
    const o = await launch(which, which === 'chromium' ? 9536 : 9537, { hover: true });
    try {
        const FIRST = 'Pack the tent', SECOND = 'Fill the stove', MORE = ' and bring matches', REPLY = 'I have the matches';
        const COMPOSER = `document.querySelector('textarea[placeholder^="Message "]')`;
        const DM_ROW = `document.querySelector('[data-dms-list] [data-dms-row="${den}:${dm}"]')`;
        const RANDOM_ROW = `document.querySelector('[data-channel-row="${random}"] button')`;
        const NEWEST = `[...document.querySelectorAll('[data-id]')].at(-1)`;
        const QUOTE = `${ROW(REPLY)}?.querySelector(':scope > button')`;
        const pages = [[b, 'bob'], [o, 'alice']];
        // WATCH keeps, of each write a page asks of its service, the method,
        // the path, the answer's status, the service's words where it
        // refused, and whether the body carried a token: never the token,
        // nor an answer's body, which carries one. read is set a task after
        // the page took the answer, by when it has acted on it.
        const WATCH = `(() => {
            window.__asked = [];
            const real = window.fetch;
            window.fetch = (...args) => {
                const init = args[1] || {}, p = real(...args);
                if (!init.method || init.method === 'GET' || typeof init.body !== 'string') return p;
                let body = {};
                try { body = JSON.parse(init.body); } catch {}
                const held = (v) => typeof v === 'string' && v.length > 0;
                const entry = { method: init.method, path: new URL(String(args[0]), location.href).pathname, shown: held(body.shown), reply_shown: held(body.reply_shown), reply_to: held(body.reply_to) };
                window.__asked.push(entry);
                return p.then((r) => {
                    entry.status = r.status;
                    if (!r.ok) r.clone().json().then((d) => { entry.error = typeof d?.error === 'string' ? d.error : ''; }, () => {});
                    const text = r.text.bind(r);
                    r.text = () => text().then((t) => { setTimeout(() => { entry.read = true; }, 0); return t; });
                    return r;
                });
            };
            return true;
        })()`;
        const what = (a) => (a.method === 'PATCH' && /\/messages\/[^/]+$/.test(a.path) ? 'edit' : /\/tasks\/[0-9]+$/.test(a.path) ? 'tick' : a.path.endsWith('/forward') ? 'forward'
            : a.path.endsWith(`/channels/${dm}/messages`) ? (a.reply_to ? 'reply' : 'send') : '');
        const written = async (on) => JSON.parse(await on.eval(`JSON.stringify(window.__asked || [])`)).map((a) => ({ what: what(a), ...a })).filter((a) => a.what);
        const took = (on, w) => waitFor(async () => (await written(on)).some((a) => a.what === w && a.read), `the ${w}'s answer`, 15000);
        // tasks reads a row's boxes: each task's words, and whether it's ticked.
        const tasks = (on, sel) => on.eval(`JSON.stringify([...(${sel}?.querySelectorAll('input[type=checkbox]') || [])].map((x) => [x.getAttribute('aria-label'), x.checked]))`);
        const boxes = (ticked, second) => JSON.stringify([[FIRST, ticked], [second, false]]);
        // What a page shows of an action refused or gone wrong, in the list
        // or a dialog.
        const SAID = ["That isn't the message shown here anymore.", 'Reload the page, then try that again.', 'This message changed while you were editing', 'Not sent', 'The original message was deleted.'];
        const troubles = (on) => on.eval(`JSON.stringify([...document.querySelectorAll('[data-scroller] [role=alert], [role=dialog] [role=alert]')].map((x) => x.textContent.trim())
            .concat(${JSON.stringify(SAID)}.filter((s) => document.body.innerText.includes(s))))`).then(JSON.parse);
        const clickOn = async (on, sel, name) => {
            const p = await waitFor(() => at(on, sel), name, 5000);
            await on.click(p[0], p[1]);
        };
        const hover = async (on, text) => {
            const p = await waitFor(() => at(on, ROW(text)), `the row of ${JSON.stringify(text)}`, 5000);
            await on.move(p[0], p[1]);
            await waitFor(async () => (await shown(on, text)) === '1', `the bar over ${JSON.stringify(text)}`, 5000);
        };
        const done = [], errors = [];
        const quotes = [];
        let doing = 'the DM opened on both pages', broke = '', mark = '';
        // after ends a stage: what either page shows gone wrong is kept
        // with the stage it followed.
        const after = async (next) => {
            for (const [on, who] of pages) errors.push(...(await troubles(on)).map((t) => `${who}'s page, after ${doing}: ${t}`));
            done.push(doing);
            doing = next;
        };
        try {
            await pair(o, ALICE);
            for (const [on, who] of pages) {
                await openDMs(on, den);
                await waitFor(() => on.eval(`!!${DM_ROW}`), `the DM's row on ${who}'s page`);
                await on.eval(`${DM_ROW}.click(), true`);
                await waitFor(() => on.eval(`location.pathname === '/den/${den}/${dm}' && !!${COMPOSER}`), `the DM on ${who}'s page`);
                await on.eval(WATCH);
            }
            await after('the list sent');

            // Chromium's chord types nothing, so its line break is typed.
            await b.eval(`${COMPOSER}.focus(), true`);
            await b.type(`[ ] ${FIRST}`);
            await (which === 'chromium' ? b.type('\n') : b.chord(['Shift'], 'Enter'));
            await b.type(`[ ] ${SECOND}`);
            await waitFor(() => b.eval(`${COMPOSER}.value === ${JSON.stringify(`[ ] ${FIRST}\n[ ] ${SECOND}`)}`), 'both lines in the composer', 5000);
            await b.key('Enter');
            for (const [on, who] of pages) await waitFor(async () => (await tasks(on, ROW(FIRST))) === boxes(false, SECOND), `the list on ${who}'s page`, 15000);
            await after('its first task ticked');

            // The box shows a tick before the service takes it: alice's
            // page shows it once it did.
            await clickOn(b, `${ROW(FIRST)}?.querySelector('input[type=checkbox]')`, "the first task's box");
            await took(b, 'tick');
            for (const [on, who] of pages) await waitFor(async () => (await tasks(on, ROW(FIRST))) === boxes(true, SECOND), `the tick on ${who}'s page`, 15000);
            await after('the list edited');

            // The edit starts from the message as the page holds it, which
            // the tick's answer changed: the box opens on its tick.
            await hover(b, FIRST);
            const editAt = await spotOf(b, `${BAR(FIRST)}.querySelector('[data-edit-button]')`);
            await b.click(editAt[0], editAt[1]);
            const held = `[x] ${FIRST}\n[ ] ${SECOND}`;
            await waitFor(() => b.eval(`document.activeElement?.tagName === 'TEXTAREA' && document.activeElement.value === ${JSON.stringify(held)}`), 'the edit box, on the list as ticked', 5000);
            await b.type(MORE);
            await waitFor(() => b.eval(`document.activeElement.value === ${JSON.stringify(held + MORE)}`), 'the new words in the edit box', 5000);
            const save = await spotOf(b, `[...document.activeElement.closest('[data-id]').querySelectorAll('button')].find((x) => x.textContent.trim() === 'Save')`);
            await b.click(save[0], save[1]);
            await took(b, 'edit');
            for (const [on, who] of pages) {
                await waitFor(async () => (await tasks(on, ROW(FIRST))) === boxes(true, SECOND + MORE) && (await on.eval(`${ROW(FIRST)}.textContent.includes('(edited)')`)), `the edit on ${who}'s page`, 15000);
            }
            await after("alice's reply under its quote");

            await hover(o, FIRST);
            const replyAt = await spotOf(o, `${BAR(FIRST)}.querySelector('[data-reply-button]')`);
            await o.click(replyAt[0], replyAt[1]);
            await waitFor(async () => (await has('Replying to Bob', o)) && (await o.eval(`document.activeElement === ${COMPOSER}`)), 'the reply in the composer', 5000);
            await o.type(REPLY);
            await waitFor(() => o.eval(`${COMPOSER}.value === ${JSON.stringify(REPLY)}`), 'the reply typed', 5000);
            await o.key('Enter');
            await took(o, 'reply');
            for (const [on, who] of pages) {
                await waitFor(() => on.eval(`!!${QUOTE}?.textContent.includes(${JSON.stringify(FIRST)})`), `the reply under its quote on ${who}'s page`, 15000);
                quotes.push(await on.eval(`${QUOTE}.textContent.trim()`));
            }
            await after('the quote lighting the list');

            for (const [on, who] of pages) {
                await clickOn(on, QUOTE, `the quote on ${who}'s page`);
                await waitFor(() => lit(on, FIRST), `the list lit on ${who}'s page`, 5000);
            }
            await after('the list forwarded to #random');

            // Forward sends the message as its picker opened on it: bob's
            // page holds the edit by now, having shown it.
            await b.eval(`${DOTS(FIRST)}.focus(), true`);
            await press('Enter');
            await menuWith('Reply');
            await b.eval(`[...${MENU}.querySelectorAll('[role=menuitem]')].find((x) => x.textContent.trim() === 'Forward').click(), true`);
            await waitFor(() => b.eval(`!!${FORWARD} && document.activeElement === ${FORWARD}.querySelector('input')`), 'Forward, typing', 5000);
            await b.type('random');
            await waitFor(() => b.eval(`(${FORWARD}.querySelector('[aria-selected="true"]')?.textContent.trim() || '').startsWith('random')`), '#random marked in Forward', 5000);
            await press('Enter');
            await took(b, 'forward');
            await waitFor(() => b.eval(`!${FORWARD}`), 'Forward closed, the list sent on', 30000);
            await after('the forward in #random');

            for (const [on, who] of pages) {
                await openDen(on, den);
                await waitFor(() => on.eval(`!!${RANDOM_ROW}`), `#random's row on ${who}'s page`);
                await on.eval(`${RANDOM_ROW}.click(), true`);
                await waitFor(async () => (await on.eval(`location.pathname`)) === `/den/${den}/${random}` && (await on.eval(`!!${NEWEST}?.querySelector('[data-forwarded]')`))
                    && (await tasks(on, NEWEST)) === boxes(true, SECOND + MORE), `the forward in #random on ${who}'s page`, 15000);
            }
            mark = await b.eval(`${NEWEST}.querySelector('[data-forwarded]').textContent.trim()`);
            await after('');
        } catch (e) {
            broke = `${doing}: ${e.message}`;
            await shot('dm-list-failed').catch(() => {});
            await shot('dm-list-failed-alice', o).catch(() => {});
            for (const [on, who] of pages) errors.push(...(await troubles(on).catch(() => [])).map((t) => `${who}'s page, at ${doing}: ${t}`));
            const dialog = await b.eval(`${FORWARD}?.innerText || ''`).catch(() => '');
            if (dialog) errors.push(`bob's Forward still open: ${dialog}`);
        }
        const writes = [];
        for (const [on, who] of pages) {
            writes.push(...(await written(on).catch(() => [])).map((a) => ({ by: who, what: a.what, status: a.status, shown: a.shown, reply_shown: a.reply_shown, ...(a.error === undefined ? {} : { error: a.error }) })));
        }
        c.report(!broke && done.length === 8 && errors.length === 0,
            `in the DM, with bob's page and alice's both open, bob sent a list of two tasks, ticked its first and edited its second from the bar, each showing on both; alice replied under its quote on each (${JSON.stringify(quotes)}), which lit the list there; and bob forwarded it to #random, where both show it marked ${JSON.stringify(mark)} with the same tasks: ${done.length} of 8 stages done${broke ? `, stopped at ${broke}` : ''}, and of anything refused or gone wrong the pages showed ${JSON.stringify(errors)}`);
        const one = (by, w) => writes.filter((x) => x.by === by && x.what === w);
        const went = (by, w, field) => one(by, w).length === 1 && one(by, w)[0].status >= 200 && one(by, w)[0].status < 300 && (!field || one(by, w)[0][field]);
        const bare = one('bob', 'send').every((x) => !x.shown && !x.reply_shown);
        c.report(went('bob', 'tick', 'shown') && went('bob', 'edit', 'shown') && went('bob', 'forward', 'shown') && went('alice', 'reply', 'reply_shown') && went('bob', 'send') && bare,
            `the page named the message it showed with each, and the service took each: shown with bob's tick (${went('bob', 'tick', 'shown')}), his edit (${went('bob', 'edit', 'shown')}) and his forward (${went('bob', 'forward', 'shown')}), reply_shown with alice's reply (${went('alice', 'reply', 'reply_shown')}), and neither with the list's own send (${bare}): ${JSON.stringify(writes)}`);
    } finally {
        await Promise.race([o.close(), sleep(5000)]);
    }

    step("the owner sees whose message she's deleting");
    await pair(b, ALICE);
    await open(b, ALICE, den, general);
    await b.eval(`${DOTS("Bob's second")}.focus(), true`);
    await press('Enter');
    await menuWith('Reply');
    const hers = await items();
    await press('End', 'Enter');
    await waitFor(() => b.eval(`!!${DIALOG}`), 'the dialog', 5000);
    const whose = await b.eval(`${DIALOG}.innerText`);
    await press('Escape');
    c.report(JSON.stringify(hers) === JSON.stringify(['Reply', 'Forward', 'Save to collection', 'Add reaction', 'Copy text', 'Copy message link', 'Delete']) && whose.includes("This is @bob's message. It goes for everyone"),
        `bob's message offers alice ${JSON.stringify(hers)}, and its dialog says ${JSON.stringify(whose)}`);

    step('the menu by a long press');
    let t = b;
    if (which === 'chromium') await b.touch(true);
    else t = await launch('firefox', 9535, { prefs: { 'ui.primaryPointerCapabilities': 1, 'ui.allPointerCapabilities': 1 } });
    try {
        if (t !== b) await pair(t, BOB);
        await open(t, t === b ? ALICE : BOB, den, general);
        const coarse = await t.eval(`matchMedia('(pointer: coarse)').matches && matchMedia('(hover: none)').matches`);
        await t.eval(`document.activeElement?.blur(), true`);
        // A touch screen's messages have no ⋯: a long press opens the menu,
        // which a wide window keeps beside the message.
        const none = await t.eval(`getComputedStyle(${BAR("Alice's first")}).display === 'none'`);
        const p = await waitFor(() => at(t, `${ROW("Alice's first")}.querySelector('.wrap-break-word')`), "alice's first");
        await t.tap(p[0], p[1]);
        await sleep(800);
        const tapped = !(await t.eval(`!!${MENU}`));
        await t.press(p[0], p[1]);
        const menu = await may(waitFor(async () => (await items(t)).includes('Copy text'), 'the menu, by a long press', 5000));
        await shot('touch', t);
        const item = await at(t, `[...${MENU}.querySelectorAll('[role=menuitem]')].find((x) => x.textContent.trim() === 'Copy text')`);
        await t.tap(item[0], item[1]);
        const took = await may(waitFor(async () => (await copied(t))?.includes("Alice's first"), 'the text copied by touch', 5000));
        c.report(coarse && none && tapped && menu && took,
            `on a touch screen (${coarse}) no message shows its bar (${none}), a tap opens nothing (${tapped}), a long press opens the menu (${menu}), and a tap on Copy text copies (${took})`);
    } finally {
        if (t === b) await b.touch(false);
        else await Promise.race([t.close(), sleep(5000)]);
    }

    step("a link into a den that's offline opens from the cache");
    await pair(b, BOB);
    await open(b, BOB, den, general);
    lib('stop', `${HOME}/m2a`);
    await open(b, BOB, den2, lobby);
    await click(CHIP(link(general, bob2)));
    const cached = await may(waitFor(async () => (await b.eval(`location.pathname`)) === `/den/${den}/${general}` && (await lit(b, "Bob's second")), "bob's second lit from the cache", 15000));
    await shot('done');
    c.report(cached, `with Voice Den offline, the link opened bob's second from the cache (${cached})`);
} catch (e) {
    c.fail(e);
    await shot('failed').catch(() => {});
} finally {
    await Promise.race([b.close(), sleep(5000)]);
    c.finish();
}

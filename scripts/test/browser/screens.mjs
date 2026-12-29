// The phone check's screens, which the browsers' driver
// (drive-phone.mjs) and the Android e2e's walk (scripts/test/android/
// walk.mjs) share: each step brings the page to a screen, and snap takes
// its picture with an audit of its layout beside it. Steps reach screens by
// script, as the browser checks do, so a screen shows whatever covers its
// buttons; what a finger can do is getting around's and touching's, below,
// through the driver's own swipes, presses, keys and Back.
//
// The screens, by the check that reaches each, phone where no other does,
// so the walk keeps to every screen the browser checks cover; a check that
// adds a screen adds it here:
//   calls, talk, callaudio   a call: its block on the list, a member's menu, the call
//                            from a channel and from the DMs place, a share in the player
//   fixes, messages          a channel, its description, a message's menu, deleting,
//                            editing, replying, the composer's +, letting others edit,
//                            the writing guide
//   photos, videos, files    a photo in the composer, comparing its copies, the viewer,
//                            a video in the list
//   keys, desktop, notify    the settings, each section, Relay's among them
//   relay
//   hosting, move, cache     the System section, as an owner
//   retention, files         Manage, each section, as a member and as an owner
//   settings                 the member's own sections of the den, from the cog under its list
//   history, hostile, codes  the den's list, a DM, comparing codes
//   disappearing             a DM's time, from its header to its setting beside it
//   phone                    the DMs place, adding a den, Add a device, a member's
//                            profile, editing one's own, removing a member, a channel's
//                            and a group's settings
//   phone                    a profile card's ⋯ as a sheet
//   phone                    unpaired, setting the local password, joining a den,
//                            the recovery codes
//   phone                    a message's sheet, three lines sent, a tip opened by a tap
//   phone                    the settings' and Manage's lists of sections, the viewer
//                            swiped and zoomed, a dialog as a sheet swiped down
//   link                     one conversation of two dens' DMs: the line naming each
//                            den, the box's den and its menu, each den beside it; a
//                            profile card's Also in with Separate, the picker of an
//                            account to link; Start over everywhere and its result
//   phone                    the call's bar, the call's button muted, its role, held,
//                            a member's sheet, a share docked and full screen
//   emoji, reactions         the emoji picker's sheet, completion; a message's sheet
//                            with its quick reactions, its chips and a chip's tip, the
//                            picker's sheet to react
//   files            Compact's messages a line each, and a spoiler covered,
//                            then shown
//   signin                   the offer to sign a new device in to the member's other
//                            dens, and on the new device what was carried
//   collections              a collection holding a link to another den's message, its card
//   review           reviewScreens and callReview: what the walk above lacks,
//                            at any width, by script, for drive-review.mjs
import { setTimeout as sleep } from 'node:timers/promises';
import fs from 'node:fs';

export async function waitFor(fn, what, ms = 15000) {
    const end = Date.now() + ms;
    let last;
    while (Date.now() < end) {
        try {
            last = await fn();
            if (last) return last;
        } catch (e) {
            last = e.message;
        }
        await sleep(250);
    }
    throw new Error(`timed out waiting for ${what}: ${typeof last === 'string' ? last : JSON.stringify(last)}`);
}

// AUDIT measures the screen as a phone would meet it: whether the page
// scrolls sideways, what sticks out past the right edge outside a scroller
// of its own, and of the controls a finger can reach, those under 24
// pixels each way, WCAG 2.2's minimum (small), a list's rows under 44
// pixels tall (rows), those whose room for a finger reaches less than 44
// each way (tight), and those hidden until a hover (hoverOnly); and the
// controls whose middle another control's room for a finger covers
// (covered); whether a channel's message list scrolls sideways
// (listSideways); and the buttons of no one kind (kinds) and the dialogs
// with more than one primary (leads). Panes off screen are inert, and left
// out, as are controls under a dialog, a control whose middle its list
// scrolled out of view, a link within a line of text, which WCAG leaves
// to the text's size, and a disabled control's hiding. A list's row is a menu's item, or
// a control across most of its list item or its list.
export const AUDIT = `(() => {
    const vw = document.documentElement.clientWidth, vh = innerHeight;
    const shown = (e) => { const s = getComputedStyle(e); return s.display !== 'none' && s.visibility !== 'hidden' && e.getClientRects().length > 0; };
    const desc = (e) => {
        const t = (e.getAttribute('aria-label') || e.textContent || e.getAttribute('placeholder') || '').trim().replace(/\\s+/g, ' ').slice(0, 40);
        return e.tagName.toLowerCase() + (t ? ' "' + t + '"' : '');
    };
    const held = (e) => {
        for (let p = e.parentElement; p && p !== document.body; p = p.parentElement) {
            const s = getComputedStyle(p);
            if (['hidden', 'auto', 'scroll', 'clip'].includes(s.overflowX) && p.getBoundingClientRect().right <= vw + 1) return true;
        }
        return false;
    };
    const over = [];
    for (const e of document.querySelectorAll('body *')) {
        if (!shown(e) || e.closest('[inert]')) continue;
        const r = e.getBoundingClientRect();
        if (r.width === 0 || r.right <= vw + 1 || r.left >= vw) continue;
        if (!held(e) && !over.some((o) => o.el.contains(e))) over.push({ el: e, what: desc(e) + ' → ' + Math.round(r.right) });
    }
    // A channel's message list holds whatever scrolls sideways in a scroller
    // of its own, as code does, so it never scrolls sideways itself.
    const listSideways = [...document.querySelectorAll('[data-scroller]')].some((l) => shown(l) && !l.closest('[inert]') && l.scrollWidth > l.clientWidth + 1);
    const faded = (e) => { for (let p = e; p; p = p.parentElement) if (getComputedStyle(p).opacity === '0') return true; return false; };
    const disabled = (e) => e.disabled || e.getAttribute('aria-disabled') === 'true' || !!e.closest('fieldset:disabled');
    const hits = (e, x, y) => { const at = document.elementFromPoint(x, y); return !!at && (at === e || e.contains(at)); };
    // A point outside a box that clips e, as a list scrolled past it does,
    // shows something else there, whatever is at it.
    const clipped = (e, x, y) => {
        for (let p = e.parentElement; p && p !== document.body; p = p.parentElement) {
            const s = getComputedStyle(p);
            if (s.overflowX === 'visible' && s.overflowY === 'visible') continue;
            const b = p.getBoundingClientRect();
            if (x < b.left || x > b.right || y < b.top || y > b.bottom) return true;
        }
        return false;
    };
    // Words that are a link or a button, as a line of text has them, or
    // a box of them in a line of other words.
    const inline = (e) => {
        const display = getComputedStyle(e).display;
        if (!(e.textContent || '').trim() || !display.startsWith('inline')) return false;
        if (display === 'inline') return true;
        let block = e.parentElement;
        while (block && getComputedStyle(block).display.startsWith('inline')) block = block.parentElement;
        return !!block && block.textContent.trim().length > e.textContent.trim().length;
    };
    // A sheet or a dialog opened from a list's item isn't its row.
    const across = (e, r) => {
        if (/^(menuitem|option)/.test(e.getAttribute('role') || '')) return true;
        const layer = e.closest('[role=dialog]');
        for (const sel of ['li', 'nav']) {
            const box = e.parentElement?.closest(sel);
            if (box && !(layer && box.contains(layer)) && r.width >= 0.8 * box.getBoundingClientRect().width) return true;
        }
        return false;
    };
    const small = [], rows = [], tight = [], hoverOnly = [], covered = [];
    const TARGETS = 'button, a[href], input:not([type=hidden]), select, textarea, [role=tab], [role=menuitem], [role=button], summary, label:has(input)';
    const targets = document.querySelectorAll(TARGETS);
    for (const e of targets) {
        if (!shown(e) || e.closest('[aria-hidden=true], [inert]')) continue;
        const r = e.getBoundingClientRect();
        if (r.bottom < 0 || r.top > vh || r.right < 0 || r.left > vw) continue;
        const s = getComputedStyle(e);
        if (faded(e) || s.pointerEvents === 'none') {
            if (!disabled(e)) hoverOnly.push(desc(e));
            continue;
        }
        if (e.tagName === 'INPUT' && ['checkbox', 'radio'].includes(e.type) && e.closest('label')) continue;
        const cx = Math.min(Math.max(r.left + r.width / 2, 0), vw - 1), cy = Math.min(Math.max(r.top + r.height / 2, 0), vh - 1);
        if (!hits(e, cx, cy)) {
            // What covers its middle is a dialog over it, or what it
            // scrolled under, unless it's another control's room for a
            // finger, reaching past that control's own box; a control
            // that's a dialog's, over this one, covers it as the dialog.
            const top = document.elementFromPoint(cx, cy);
            const layer = top?.closest('[role=dialog]');
            if ((layer && !layer.contains(e)) || clipped(e, cx, cy)) continue;
            const over = top?.closest(TARGETS);
            const o = over?.getBoundingClientRect();
            // A point within a pixel of its box is in it, as hit testing
            // rounds a point onto the box's edge.
            if (over && !over.contains(e) && !e.contains(over) && !(cx >= o.left - 1 && cx <= o.right + 1 && cy >= o.top - 1 && cy <= o.bottom + 1)) {
                covered.push(desc(e) + ' under ' + desc(over) + "'s room");
            }
            continue;
        }
        if (inline(e)) continue;
        const size = Math.round(r.width) + '×' + Math.round(r.height);
        if (Math.min(r.width, r.height) < 23.5) small.push(desc(e) + ' ' + size);
        else if (across(e, r) && r.height < 43.5) rows.push(desc(e) + ' ' + size);
        else if (![[cx - 21, cy], [cx + 21, cy], [cx, cy - 21], [cx, cy + 21]].every(([x, y]) => hits(e, x, y))) tight.push(desc(e));
    }
    for (const e of document.querySelectorAll('button')) {
        if (e.getClientRects().length && getComputedStyle(e).visibility === 'hidden' && !disabled(e) && !e.closest('[aria-hidden=true], [inert]')) hoverOnly.push(desc(e));
    }
    // Each button is one of the page's four kinds by its classes:
    // primary, secondary, quiet (danger's red words among them) or danger
    // filled, never outlined; filled red only where it confirms, in a dialog
    // or a step's actions; and one primary to a dialog, or to a frame's
    // section.
    const KINDS = ['btn-primary', 'btn-soft', 'btn-ghost', 'btn-error'];
    const LOOKS = ['btn-outline', 'btn-dash', 'btn-link', 'btn-neutral', 'btn-secondary', 'btn-accent', 'btn-info', 'btn-success', 'btn-warning'];
    const kinds = [], leads = [], counted = new Map();
    for (const e of document.querySelectorAll('.btn')) {
        if (!shown(e) || e.closest('[aria-hidden=true], [inert]')) continue;
        // A choice of a few is a radio drawn as a joined button, secondary
        // until it's the one chosen (Choices).
        if (e.matches('[role=radiogroup] > input[type=radio].join-item') && e.classList.contains('not-checked:btn-soft')) continue;
        const kind = KINDS.filter((k) => e.classList.contains(k));
        const other = LOOKS.filter((k) => e.classList.contains(k));
        if (kind.length !== 1 || other.length) kinds.push(desc(e) + ' ' + ([...kind, ...other].join(' ') || 'with no kind'));
        else if (kind[0] === 'btn-error' && !e.closest('[role=dialog], [data-actions]')) kinds.push(desc(e) + ' filled red, confirming nothing');
        const box = kind[0] === 'btn-primary' && e.closest('[data-panel], [role=dialog]');
        if (box) counted.set(box, [...(counted.get(box) || []), desc(e)]);
    }
    for (const [box, list] of counted) if (list.length > 1) leads.push(desc(box).slice(0, 30) + ': ' + list.join(', '));
    return {
        vw, vh, sideways: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) > vw + 1, listSideways,
        over: over.map((o) => o.what), small, rows, tight: tight.length, hoverOnly, covered, kinds, leads,
    };
})()`;

// audits reports the audits' findings, screen by screen, for the browser
// or phone mode names, a touch screen's where touch says. On every screen
// nothing is under 24 pixels, nor under another control, nor past
// the right edge outside a scroller of its own, a channel's
// message list never scrolls sideways, and each button is one of
// the page's kinds, a dialog leading with one primary; on a touch screen
// no list's row is under 44, and nothing shows only on hover; and nothing
// makes the page itself scroll sideways on a den's panes. The rest
// is noted.
export function audits(mode, log, report, touch) {
    for (const shot of log) {
        if (shot.failed) {
            report(false, `${mode}: ${shot.name} wasn't reached: ${shot.failed}`);
            continue;
        }
        const a = shot.audit;
        if (!a || a.error) continue;
        const bad = [];
        if (a.small.length) bad.push(`under 24: ${a.small.join('; ')}`);
        if (a.covered?.length) bad.push(`covered: ${a.covered.join('; ')}`);
        if (a.over.length) bad.push(`past the edge: ${a.over.slice(0, 3).join('; ')}`);
        if (a.listSideways) bad.push('the message list scrolls sideways');
        if (a.kinds?.length) bad.push(`buttons of no one kind: ${a.kinds.join('; ')}`);
        if (a.leads?.length) bad.push(`more than one primary: ${a.leads.join('; ')}`);
        if (touch && a.rows.length) bad.push(`rows under 44: ${a.rows.join('; ')}`);
        if (touch && a.hoverOnly.length) bad.push(`on hover only: ${a.hoverOnly.join('; ')}`);
        const panes = /^(\d+-)?(den-list|channel|members|dm|description|video|around|touch)/.test(shot.name);
        if (panes && a.sideways) bad.push('the page scrolls sideways');
        const notes = [];
        if (!panes && a.sideways) notes.push('the page scrolls sideways');
        if (!touch && a.rows.length) notes.push(`${a.rows.length} rows under 44`);
        if (a.tight) notes.push(`${a.tight} reaching under 44`);
        report(!bad.length, `${mode}: ${shot.name}: ${bad.length ? bad.join('; ') : 'fits a finger'}${notes.length ? `; noted: ${notes.join(', ')}` : ''}`);
    }
}

// helpers works a page through the driver b, which has eval, go and shot,
// as browsers.mjs's browsers and drive.mjs's WebView do.
export function helpers(b, origin, out, prefix = '') {
    let n = 0;
    const log = [];
    const ev = (x) => b.eval(x, true);
    const has = (x) => ev(`!!(${x})`);
    const h = {
        b, origin, out, log, ev, has,
        byText: (sel, text) => `[...document.querySelectorAll(${JSON.stringify(sel)})].find((e) => e.textContent.trim() === ${JSON.stringify(text)})`,
        withText: (sel, text) => `[...document.querySelectorAll(${JSON.stringify(sel)})].find((e) => e.textContent.includes(${JSON.stringify(text)}))`,
        label: (l) => `document.querySelector(${JSON.stringify(`[aria-label="${l}"]`)})`,
        wait: (x, what, ms) => waitFor(() => has(x), what || x, ms),
        async click(x, what) {
            await waitFor(() => has(x), what || x);
            await ev(`(${x}).click(), true`);
            await sleep(450);
        },
        async escape() {
            await ev(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })), true`);
            await sleep(300);
        },
        async go(path) {
            await b.go(origin + path);
            await sleep(800);
        },
        // snap takes the screen's picture and its audit; with scroll, the
        // element it names is scrolled a screen at a time for more, down,
        // or up with up.
        async snap(name, { scroll, up, max = 4 } = {}) {
            const take = async (suffix) => {
                const file = `${out}/${prefix}${String(++n).padStart(2, '0')}-${name}${suffix}`;
                await sleep(350);
                await b.shot(`${file}.png`);
                let audit;
                try {
                    audit = await ev(AUDIT);
                } catch (e) {
                    audit = { error: e.message };
                }
                fs.writeFileSync(`${file}.json`, JSON.stringify(audit, null, 1));
                log.push({ name: name + suffix, audit });
            };
            await take('');
            if (!scroll) return;
            for (let i = 1; i < max; i++) {
                const moved = await ev(`(() => { const e = ${scroll}; if (!e) return false; const before = e.scrollTop;
                    e.scrollTop += ${up ? -1 : 1} * Math.round(e.clientHeight * 0.85); return e.scrollTop !== before; })()`);
                if (!moved) break;
                await take(`-${i + 1}`);
            }
        },
        // step runs a screen's steps; one that fails is kept as such, and
        // the walk goes on.
        async step(name, fn) {
            try {
                await fn();
            } catch (e) {
                log.push({ name, failed: e.message });
                await h.snap(`${name}-failed`).catch(() => {});
            }
        },
    };
    return h;
}

// openMembers shows the member list beside a channel, which a wide
// window may have open already, where the header's button would close it.
const MEMBERS_SHOWN = `(() => { const n = document.querySelector('nav[aria-label=Members]'); return !!n && !n.closest('[inert]') && n.getClientRects().length > 0; })()`;
async function openMembers(h) {
    if (await h.ev(MEMBERS_SHOWN)) return;
    await h.click(h.label('Members'));
}

const SETTINGS = `document.querySelector('[role=dialog][aria-label="Settings"]')`;
const PANEL = `document.querySelector('[role=dialog][aria-label="Settings"] [data-panel]')`;
const MANAGE = `document.querySelector('[role=dialog][aria-label^="Manage "]')`;
const MANAGE_PANEL = `document.querySelector('[role=dialog][aria-label^="Manage "] [data-panel]')`;
// A section of the settings or Manage by its name: its tab in a wide
// window, or its button in the column or the list of them.
const section = (frame, name) => `[...document.querySelectorAll(${JSON.stringify(`${frame} [role=tab], ${frame} nav button`)})].find((t) => t.textContent.trim() === ${JSON.stringify(name)})`;
const SETTINGS_FRAME = '[role=dialog][aria-label="Settings"]';
const APPEARANCE = `document.querySelector('[role=dialog][aria-label="Settings"] [data-appearance]')`;
const MANAGE_FRAME = '[role=dialog][aria-label^="Manage "]';
const SCROLLER = `document.querySelector('[data-scroller]')`;
const COMPOSER = `document.querySelector('textarea[placeholder^="Message "]')`;
const DMS_LIST = `document.querySelector('[data-dms-list]')`;

// The ways into the page's places that the checks share, by a member's
// clicks. b is a browser, browsers.mjs's or drive.mjs's WebView, and by
// presses what an expression names: a click from the script unless given,
// or a walk's h.click or its d's tap. Each waits for what it presses, and
// for nothing after it: what a check does next waits for its own. The
// rail's stops are in the list pane, so on the phone layout a tap reaches
// them only while a list shows.
const TILE = (den) => `document.querySelector(${JSON.stringify(`[data-rail-den="${den}"]`)})`;
const DEN_SHOWN = (den) => `document.querySelector(${JSON.stringify(`[data-rail-den="${den}"][aria-current=page]`)})`;
const DMS_SLOT = `document.querySelector('[data-rail-dms]')`;
const DEN_MENU = `document.querySelector('[data-den-menu]')`;
const MENU_ITEM = (key) => `document.querySelector('[data-menu-item=${key}]')`;
const BUTTON_OF = (scope, text) => `[...(${scope})?.querySelectorAll('button') || []].find((x) => x.textContent.trim() === ${JSON.stringify(text)})`;
const NOTES_ROW = (den) => `document.querySelector(${JSON.stringify(`[data-notes-row="${den}"] button`)})`;
const COG = `document.querySelector('a[aria-label="Settings"], button[aria-label="Settings"]')`;
const DMS_COG = `(${DMS_LIST} && document.querySelector('[data-pane=list] :is(a, button)[aria-label="Settings"]'))`;
async function press(b, by, x, what) {
    await waitFor(() => b.eval(`!!(${x})`), what, 20000);
    await (by ? by(x) : b.eval(`(${x}).click(), true`));
}

// fromDenMenu picks a row of a den's menu, which its name atop its list
// opens: by the den's tile first, unless the den's own place shows.
async function fromDenMenu(b, den, key, what, by) {
    if (!(await b.eval(`!!${DEN_SHOWN(den)}`))) await press(b, by, TILE(den), "the den's tile");
    await press(b, by, `${DEN_SHOWN(den)} && ${DEN_MENU}`, "the den's menu");
    await press(b, by, MENU_ITEM(key), what);
}

// openManage opens a den's Manage from its menu, unless Manage is open
// already, and then the section named, if one is. It leaves the page in
// the den's own place.
export async function openManage(b, den, section, by) {
    if (!(await b.eval(`!!${MANAGE}`))) await fromDenMenu(b, den, 'manage', "Manage in the den's menu", by);
    if (!section) return;
    await press(b, by, `[...document.querySelectorAll('[role=dialog] nav button')].find((x) => x.textContent.trim() === ${JSON.stringify(section)})`, `Manage's ${section}`);
}

// openDen shows a den's own place, by its tile on the rail, pressed even
// while it shows: a wide window opens the den's last text channel, and
// the phone layout its list.
export async function openDen(b, den, by) {
    await press(b, by, TILE(den), "the den's tile");
}

// openDMs shows the DMs place, by the rail's DMs slot: its list holds
// every den's DMs. A wide window opens the conversation last open there,
// and none where none was.
export async function openDMs(b, den, by) {
    await press(b, by, DMS_SLOT, "the rail's DMs slot");
}

// openNotes opens the member's notes, by their one row atop the DMs list,
// which it shows first unless the row is there. The row is every den's
// notes as one, and opens the newest, or makes them at the first connected
// den that keeps them, which with one den joined is den.
const NOTES_ONE = `document.querySelector('[data-notes-row] button')`;
export async function openNotes(b, den, by) {
    if (!(await b.eval(`!!${NOTES_ONE}`))) await openDMs(b, den, by);
    await press(b, by, NOTES_ONE, "the notes' row");
}

// addDevice opens Add a device for a den, from its menu, leaving the page in
// the den's own place. oldWay goes on to the older way's code.
export async function addDevice(b, den, by) {
    await fromDenMenu(b, den, 'device', "Add a device in the den's menu", by);
}
export async function oldWay(b, by) {
    await press(b, by, `[...document.querySelectorAll('[role=dialog] button')].find((x) => x.textContent.trim() === 'Sign in another way')`, 'Sign in another way');
}

// addDen opens Add a den at one of its ways in, code, invite or address:
// from the rail's last stop, or with no den joined from the screen that
// shows then. With no way named it stops at the choice of them.
export async function addDen(b, by, way) {
    const none = await b.eval(`!!document.querySelector('[data-no-dens]')`);
    if (!none) await press(b, by, `document.querySelector('[data-rail-add]')`, 'Add a den');
    if (way) await press(b, by, `document.querySelector('${none ? '[data-no-dens]' : '[role=dialog]'} [data-add=${way}]')`, `Add a den's ${way}`);
}

// One conversation: one person's DMs in several dens, or every den's
// notes, in one pane. Two dens can give one ID, so a row is found by its
// den and ID together, and the DMs list's row by any of its threads, each
// a den's ID and its channel's. IDs go into selectors as the dens list and
// the dens give them, never a name.
export const dmsRowOf = (den, channel) => `document.querySelector(${JSON.stringify(`[data-dms-list] [data-dms-threads~="${den}:${channel}"]`)})`;
export const rowOf = (den, id) => `document.querySelector(${JSON.stringify(`[data-scroller] [data-uid="${den}/${id}"]`)})`;
// VIA_ROW is the box's row over the composer, naming the den the next
// message goes through, with two or more threads or while stranded.
export const VIA_ROW = `document.querySelector('[data-via-row]')`;

// viaOf reads the box's row, or null without one: its den, the name and
// host it shows, whether its menu is disabled, the den it's stranded at
// and what that line says, and its line where messages disappear.
export const viaOf = (b) => b.eval(`JSON.stringify((() => { const r = ${VIA_ROW}; if (!r) return null;
    const v = r.querySelector('[data-via]'), s = r.querySelector('[data-via-stranded]');
    return { den: v?.dataset.via || '', name: v?.querySelector('[data-via-name]')?.textContent.trim() || '', host: v?.querySelector('[data-via-host]')?.textContent.trim() || '',
        disabled: !!v?.disabled, stranded: s?.dataset.viaStranded || '', said: s?.textContent.replace(/\\s+/g, ' ').trim() || '',
        expiry: r.querySelector('[data-via-expiry]')?.textContent.trim() || '' }; })())`).then(JSON.parse);

// viaOptions opens the box's menu, unless it's open, and reads its dens:
// each one's ID, its role, whether it's the one in use, and its words,
// the den's name, its host, and Offline or Verified where they hold.
const VIA_OPTIONS = `document.querySelectorAll('[data-via-option]')`;
export async function viaOptions(b, by) {
    if (!(await b.eval(`${VIA_OPTIONS}.length > 0`))) await press(b, by, `document.querySelector('[data-via-row] [data-via]')`, "the box's den");
    await waitFor(() => b.eval(`${VIA_OPTIONS}.length > 0`), "the box's menu", 5000);
    return b.eval(`JSON.stringify([...${VIA_OPTIONS}].map((o) => ({ den: o.dataset.viaOption, role: o.getAttribute('role'), on: o.getAttribute('aria-checked') === 'true',
        words: o.textContent.replace(/\\s+/g, ' ').trim() })))`).then(JSON.parse);
}

// pickVia picks a den in the box's menu, opening it first unless it's
// open. The pick gives the focus back to the menu's button, so whoever
// types next focuses the composer.
export async function pickVia(b, den, by) {
    const option = `document.querySelector(${JSON.stringify(`[data-via-option="${den}"]`)})`;
    if (!(await b.eval(`!!${option}`))) await press(b, by, `document.querySelector('[data-via-row] [data-via]')`, "the box's den");
    await press(b, by, option, "the den in the box's menu");
}

// runOf reads a conversation's pane in order: each line naming a den, its
// den, name and host; each row, its uid and den; and each of a den's own
// lines, where keys changed or its disappearing time was set, which stand
// under their den's line.
export const runOf = (b) => b.eval(`JSON.stringify([...document.querySelectorAll(
    '[data-scroller] [data-den-line], [data-scroller] [data-uid], [data-scroller] [data-keys-changed], [data-scroller] [data-expiry-line]')]
    .map((e) => (e.hasAttribute('data-den-line') ? { line: e.dataset.denLine, name: e.querySelector('[data-den-name]')?.textContent.trim() || '',
        host: e.querySelector('[data-den-host]')?.textContent.trim() || '' } : e.hasAttribute('data-uid') ? { uid: e.dataset.uid, den: e.dataset.den || '' }
        : { own: e.hasAttribute('data-keys-changed') ? 'keys' : 'expiry' })))`).then(JSON.parse);

// fromRowMenu picks an item of a message's ⋯ menu, by its words; row is
// the message's row, as an expression.
export async function fromRowMenu(b, row, item, by) {
    await press(b, by, `(${row})?.querySelector('button[aria-label="Message actions"]')`, "the message's ⋯");
    await press(b, by, `[...document.querySelectorAll('[role=menu][aria-label="Message actions"] [role=menuitem]')].find((x) => x.textContent.trim() === ${JSON.stringify(item)})`,
        `${item} in the message's menu`);
}

async function openSettings(h) {
    if (await h.has(SETTINGS)) return;
    await h.click(COG, 'the settings cog');
    await h.wait(SETTINGS, 'the settings');
}

// settingsTab opens a section of the settings by its name: its tab, or on
// the phone layout its page, from the list.
async function settingsTab(h, name) {
    await openSettings(h);
    await openSection(h, SETTINGS_FRAME, name);
}

// openSection opens a section of the settings or Manage, framed by frame,
// by its name, going back to the list first from another section's page.
async function openSection(h, frame, name) {
    const back = `document.querySelector(${JSON.stringify(`${frame} [data-back]`)})`;
    if (!(await h.has(section(frame, name))) && (await h.has(back))) await h.click(back, 'back to the list');
    await h.click(section(frame, name), `the ${name} section`);
}

// sections names the sections a frame lists, or tabs, or a column holds.
const sections = (h, frame) => h.ev(`[...document.querySelectorAll(${JSON.stringify(`${frame} [role=tab], ${frame} nav button`)})].map((b) => b.textContent.trim())`);

// memberScreens are the screens every member reaches, in a den with
// general (text, with a description and every kind of message) and a DM
// (dm), whose codes they compare; and where eventCard says general holds
// an event's link, its card.
export async function memberScreens(h, ctx) {
    const { den, general, dm } = ctx;
    // The DMs place: a page opened at / starts in the place the member
    // last went to, so the rail's slot goes there.
    await h.step('dms', async () => {
        await h.go('/');
        await openDMs(h.b, den, h.click);
        await h.wait(DMS_LIST, 'the DMs list');
        await h.snap('dms', { scroll: `document.querySelector('[data-pane=list] [data-list-scroll]')` });
        // A phone's width leaves the list's title whole, between the rail
        // and the switcher's button.
        await h.wait(`(() => {
            const title = [...document.querySelectorAll('[data-pane=list] h2')].find((t) => t.textContent === 'Direct messages');
            return !!title && title.scrollWidth <= title.clientWidth;
        })()`, "the DMs list's title, whole", 3000);
    });
    await h.step('add-den', async () => {
        await addDen(h.b, h.click);
        await h.wait(`document.querySelector('[role=dialog][aria-label="Add a den"]')`, 'Add a den');
        await h.snap('add-den');
    });
    // Add a device, from the den's menu: the password, or in the app with
    // none set Android's own prompt, which h.prove answers, the code, and
    // the older way's.
    await h.step('add-device', async () => {
        await h.go('/');
        await addDevice(h.b, den, h.click);
        const start = `document.querySelector('[role=dialog] [data-link-start]')`;
        const password = `${start}?.querySelector('input[type=password]')`;
        await h.wait(`${password} || ${start}?.querySelector('[data-screen-lock]')`, 'Add a device');
        await h.snap('add-device');
        if (h.prove) {
            await h.prove('Add a device', () => h.ev(`${start}.requestSubmit(), true`));
        } else {
            await h.ev(`(() => { const el = ${password}; Object.getOwnPropertyDescriptor(el.constructor.prototype, 'value').set.call(el, 'local password');
                el.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
            await h.ev(`${start}.requestSubmit(), true`);
        }
        await h.wait(`document.querySelector('[role=dialog] [data-link-code] [data-qr] path')`, "the device's code");
        await h.snap('add-device-code', { scroll: `document.querySelector('[role=dialog]')`, max: 2 });
        await h.click(BUTTON_OF("document.querySelector('[role=dialog]')", 'Cancel'));
        await addDevice(h.b, den, h.click);
        await oldWay(h.b, h.click);
        await h.wait(`document.querySelector('[role=dialog] [data-old-way] [data-qr] path')`, "the older way's code");
        await h.snap('add-device-old', { scroll: `document.querySelector('[role=dialog]')`, max: 2 });
    });
    // The app's settings alone, from the DMs list's cog: a den's lists its
    // own sections above them.
    await h.step('settings', async () => {
        await h.go('/');
        await openDMs(h.b, den, h.click);
        await h.wait(DMS_COG, "the DMs list's cog");
        await openSettings(h);
        if (await h.has(`document.querySelector('${SETTINGS_FRAME} [data-section]')`)) await h.snap('settings-list');
        // Screen share is listed only where the browser can share, which
        // Android's app can't.
        const shares = await h.has(section(SETTINGS_FRAME, 'Screen share'));
        for (const [tab, name] of [['Chat', 'chat'], ['Notifications', 'notifications'], ['Voice', 'voice'], ['Screen share', 'share'], ['Relay', 'relay'], ['System', 'system']]) {
            if (name === 'share' && !shares) continue;
            await settingsTab(h, tab);
            await sleep(600);
            await h.snap(`settings-${name}`, { scroll: PANEL, max: 6 });
        }
        // What's new, from System's About: every release's notes, over
        // the settings.
        const NEWS = `document.querySelector('[role=dialog][data-whatsnew]')`;
        await h.click(`document.querySelector('${SETTINGS_FRAME} button[data-whatsnew-open]')`, "System's What's new");
        await h.wait(`${NEWS}?.querySelector('[data-release]')`, "every release's notes");
        await h.snap('whatsnew');
        await h.click(`${NEWS}.querySelector('button[data-whatsnew-close]')`, "closing What's new");
        await h.wait(`!${NEWS}`, "What's new closed");
    });
    // Appearance, a page of its own, each of its columns, or on a
    // phone each tab along its foot: the themes; a built-in one chosen, and
    // Customize's copy in the editor, a color chosen; Messages, with the
    // chat's background, a picture the page draws and sends as its card
    // would, for its Dim and Hover, then removed; Calls; and the preview.
    await h.step('appearance', async () => {
        await h.go('/');
        await settingsTab(h, 'Appearance');
        await h.wait(APPEARANCE, 'Appearance');
        const foot = (tab) => h.ev(`(document.querySelector('[data-foot-tab=${tab}]')?.click(), true)`).then(() => sleep(450));
        const pane = (p) => h.click(`document.querySelector('[data-pane-tab=${p}]')`);
        const TABPANEL = `document.querySelector('${SETTINGS_FRAME} [role=tabpanel]')`;
        await h.snap('appearance-themes', { scroll: `document.querySelector('[data-themes]')`, max: 2 });
        await h.click(`document.querySelector('[data-theme-row=dracula] input')`);
        await foot('editor');
        await h.snap('appearance-built-in');
        await h.click(h.byText('[data-theme-editor] button', 'Customize'));
        await h.wait(`document.querySelector('[data-theme-editor]:not([data-built-in])')`, "Customize's copy");
        await h.snap('appearance-editor', { scroll: TABPANEL, max: 3 });
        await h.ev(`${TABPANEL}.scrollTop = 0, true`);
        await h.click(`document.querySelector('[data-color-tile=primary]')`);
        await h.snap('appearance-color');
        await pane('messages');
        await h.snap('appearance-messages', { scroll: TABPANEL, max: 3 });
        await h.ev(`new Promise((done) => { const c = document.createElement('canvas'); c.width = c.height = 64; const x = c.getContext('2d');
            x.fillStyle = '#335566'; x.fillRect(0, 0, 64, 64);
            c.toBlob((blob) => fetch('/api/background', { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: blob }).then((r) => done(r.ok)), 'image/png'); })`);
        await h.wait(`document.querySelector('[data-background-preview] img')?.naturalWidth`, "the background's card with its picture");
        await h.ev(`document.querySelector('[data-background-hover]').scrollIntoView({ block: 'center' }), true`);
        await h.snap('appearance-background');
        await pane('calls');
        await h.snap('appearance-calls');
        await foot('preview');
        await h.snap('appearance-preview', { scroll: `document.querySelector('[data-preview-column]')`, max: 3 });
        await h.ev(`fetch('/api/background', { method: 'DELETE' }).then((r) => r.ok)`);
        await foot('editor');
        await pane('theme');
        await h.click(h.byText('[data-theme-editor] button', 'Remove'));
        await h.wait(`!document.querySelector('[data-themes] [role=radiogroup][aria-label="My themes"]')`, 'the copy removed');
    });
    await h.step('manage', async () => {
        await h.go('/');
        await openManage(h.b, den, '', h.click);
        await h.wait(MANAGE, 'Manage');
        if (await h.has(`document.querySelector('${MANAGE_FRAME} [data-section]')`)) await h.snap('manage-list');
        for (const s of await sections(h, MANAGE_FRAME)) {
            await openSection(h, MANAGE_FRAME, s);
            await sleep(500);
            await h.snap(`manage-${s.toLowerCase().replace(/[^a-z]+/g, '-')}`, { scroll: MANAGE_PANEL, max: 3 });
        }
    });
    // A member's own sections of the den are the settings', from the cog
    // under its list, as its group above the app's.
    await h.step('settings-den', async () => {
        await h.go(`/den/${den}`);
        await h.wait(`document.querySelector('button[aria-label="Settings"]')`, "the den's cog");
        await h.click(`document.querySelector('button[aria-label="Settings"]')`, "the den's cog");
        await h.wait(`document.querySelector('${SETTINGS_FRAME} [data-section=devices]')`, "the den's sections");
        if (await h.has(`document.querySelector('${SETTINGS_FRAME} nav li')`)) await h.snap('settings-den-list');
        for (const s of ['Devices', 'Password and recovery', 'Your code', 'Your files', 'Blocked', 'Leave den']) {
            await openSection(h, SETTINGS_FRAME, s);
            await sleep(500);
            await h.snap(`settings-den-${s.toLowerCase().replace(/[^a-z]+/g, '-')}`, { scroll: PANEL, max: 3 });
        }
        await h.escape();
        await h.escape();
    });
    await h.step('den-list', async () => {
        await h.go(`/den/${den}`);
        await h.wait(`document.querySelector('nav[aria-label=Channels]')`, 'the channel list');
        await h.snap('den-list');
    });
    await h.step('channel', async () => {
        await h.go(`/den/${den}/${general}`);
        await h.wait(COMPOSER, 'the composer');
        await sleep(1500);
        await h.snap('channel', { scroll: SCROLLER, up: true, max: 7 });
    });
    await h.step('description', async () => {
        await h.go(`/den/${den}/${general}`);
        await h.wait(COMPOSER, 'the composer');
        await h.click(`document.querySelector('header button[aria-expanded]')`, 'the description');
        await h.snap('description');
    });
    // An event's link in #general, a chip, and its card under the message,
    // with its badge.
    if (ctx.eventCard) {
        await h.step('event-card', async () => {
            await h.go(`/den/${den}/${general}`);
            await h.wait(COMPOSER, 'the composer');
            await h.wait(`document.querySelector('[data-event-card] [data-interested]')`, "the event's card");
            await h.ev(`document.querySelector('[data-event-card]').scrollIntoView({ block: 'center' }), true`);
            await sleep(800);
            await h.snap('event-card');
        });
    }
    await h.step('message-menu', async () => {
        await h.go(`/den/${den}/${general}`);
        await h.wait(COMPOSER, 'the composer');
        await sleep(1200);
        await h.click(`[...document.querySelectorAll('button[aria-label="Message actions"]')].at(-1)`, 'a ⋯');
        await h.snap('message-menu');
        await h.click(`[...document.querySelectorAll('[role=menuitem]')].find((b) => b.textContent.trim() === 'Delete')`, 'Delete');
        await h.snap('delete-dialog');
        await h.click(h.byText('[role=dialog] button', 'Cancel'));
    });
    await h.step('edit', async () => {
        // The newest message but a poll, which can't be edited, as
        // a mode before may have left newest.
        await h.click(`[...document.querySelectorAll('[data-scroller] [data-id]')].filter((r) => !r.querySelector('[data-poll]')).at(-1)
            .querySelector('button[aria-label="Message actions"]')`);
        await h.click(`[...document.querySelectorAll('[role=menuitem]')].find((b) => b.textContent.trim() === 'Edit')`, 'Edit');
        await h.snap('edit');
        await h.escape();
    });
    await h.step('reply', async () => {
        await h.click(`[...document.querySelectorAll('button[aria-label="Message actions"]')].at(-2)`);
        await h.click(`[...document.querySelectorAll('[role=menuitem]')].find((b) => b.textContent.trim() === 'Reply')`, 'Reply');
        await h.snap('reply');
        await h.click(h.label('Cancel reply'));
    });
    await h.step('plus', async () => {
        await h.click(h.label('Add to this message'));
        await h.snap('plus-menu');
        await h.click(`[...document.querySelectorAll('[role=menuitem]')].find((b) => b.textContent.trim() === 'Let others edit')`);
        await h.snap('let-others-edit');
    });
    await h.step('guide', async () => {
        await h.go(`/den/${den}/${general}`);
        await h.click(h.label('Add to this message'));
        await h.click(`document.querySelector('[data-menu-item="help"]')`, 'Formatting help');
        await h.snap('guide', { scroll: `document.querySelector('[role=dialog]')`, max: 4 });
        await h.escape();
    });
    if (ctx.photo) {
        await h.step('attach', async () => {
            await h.go(`/den/${den}/${general}`);
            await h.wait(COMPOSER, 'the composer');
            await h.b.attach('input[type=file][multiple]', [ctx.photo]);
            await waitFor(() => h.ev(`[...document.querySelectorAll('ul[aria-label="Files to send"] li')].some((li) => /· (smaller|full size)/.test(li.textContent))`), 'the photo to settle', 60000);
            await h.ev(`document.querySelector('textarea[placeholder^="Message "]').blur(), true`);
            await h.snap('files-chip');
            await h.click(`document.querySelector('ul[aria-label="Files to send"] li [data-chip-compare]')`, 'compare');
            await sleep(1500);
            await h.snap('compare');
            await h.escape();
        });
    }
    await h.step('viewer', async () => {
        await h.go(`/den/${den}/${general}`);
        await h.wait(COMPOSER, 'the composer');
        await sleep(1200);
        await h.click(`[...document.querySelectorAll('button[aria-label^="Open "]')].at(-1)`, 'a photo');
        await sleep(1200);
        await h.snap('viewer');
        await h.escape();
    });
    await h.step('video', async () => {
        await h.ev(`[...document.querySelectorAll('[data-id] video')].at(-1)?.scrollIntoView({ block: 'center' }), true`);
        await sleep(800);
        await h.snap('video-in-list');
    });
    await h.step('members', async () => {
        await h.go(`/den/${den}/${general}`);
        await openMembers(h);
        await h.snap('members');
        await h.click(`document.querySelector('nav[aria-label=Members] button')`, 'a member');
        await h.snap('profile-card');
        await h.escape();
    });
    await h.step('edit-profile', async () => {
        await h.go(`/den/${den}`);
        await h.click(h.label('Edit your profile'));
        // A font and a gradient picked, so its two colors show.
        await h.click(`document.querySelector('[data-name-fonts] input[value=pacifico]').closest('label')`, 'the Pacifico tile');
        await h.click(`document.querySelector('[data-name-color] input[value=gradient]')`, 'Gradient');
        await h.wait(`document.querySelector('[data-name-style] [data-color="To"]')`, "the gradient's two colors");
        await h.snap('edit-profile', { scroll: `document.querySelector('[role=dialog]')`, max: 4 });
        await h.escape();
    });
    if (dm) {
        await h.step('dm', async () => {
            await h.go(`/den/${den}/${dm}`);
            await h.wait(COMPOSER, 'the DM');
            await sleep(1200);
            await h.snap('dm');
            await h.click(h.label('Profile'));
            await h.snap('dm-profile');
        });
        // The time in the DM's header opens what's beside it, where it's
        // set.
        await h.step('dm-disappearing', async () => {
            await h.go(`/den/${den}/${dm}`);
            await h.wait(`document.querySelector('[data-expiry-line]')`, "the line where the DM's time was set");
            await h.click(`document.querySelector('[data-expiry-badge]')`, "the DM's time in its header");
            await sleep(600);
            // With the profile open beside the DM, as the address reloaded
            // can leave it, the time's click closes it: another opens it
            // again. On the phone layout it's open once the channel's pane
            // stands inert beside it.
            const beside = `(innerWidth < 768 ? !!document.querySelector('[data-pane=chan]')?.inert : !!document.querySelector('[data-expiry-setting]'))`;
            if (!(await h.has(beside))) await h.click(`document.querySelector('[data-expiry-badge]')`, "the DM's time again");
            await h.wait(`${beside} && document.querySelector('[data-expiry-setting]')`, "the DM's time beside it");
            await h.ev(`document.querySelector('[data-expiry-setting]').scrollIntoView({ block: 'center' }), true`);
            await sleep(400);
            await h.snap('dm-disappearing');
        });
        // The lock in the DM's header opens comparing codes.
        await h.step('dm-codes', async () => {
            await h.go(`/den/${den}/${dm}`);
            await h.wait(COMPOSER, 'the DM');
            await h.click(h.label('End-to-end encrypted: compare codes'));
            await h.wait(`document.querySelector('[data-codes]')`, 'comparing codes');
            await h.snap('dm-codes', { scroll: `document.querySelector('[role=dialog]')`, max: 3 });
            await h.escape();
        });
    }
}

// MENU_ROW is a row of the menu open, by its key.
const MENU_ROW = (key) => `document.querySelector('[data-menu-item=${JSON.stringify(key)}]')`;

// ownerScreens are those only the den's owner reaches: a channel's menu
// and settings, a group's, the den's name's menu and the + beside it, a
// new channel, the list with its ⋯, Manage's every section, the System
// tab with hosting, and removing a member.
export async function ownerScreens(h, ctx) {
    const { den, general } = ctx;
    await h.step('channel-dialog', async () => {
        await h.go(`/den/${den}`);
        await h.click(h.label('Options for general'));
        await h.snap('channel-menu');
        await h.click(MENU_ROW('edit'), 'Edit channel');
        await h.snap('channel-dialog', { scroll: `document.querySelector('[role=dialog]')`, max: 3 });
        await h.escape();
    });
    await h.step('group-dialog', async () => {
        await h.click(h.label('Options for the group Projects'));
        await h.snap('group-menu');
        await h.click(MENU_ROW('edit'), 'Edit group');
        await h.snap('group-dialog');
        await h.escape();
    });
    await h.step('new-channel', async () => {
        await h.click(`document.querySelector('[data-tab-add=den]')`, "the list's +");
        await h.snap('den-add-menu');
        await h.click(MENU_ROW('channel'), 'New channel');
        await h.snap('new-channel');
        await h.escape();
    });
    await h.step('owner-list', async () => {
        await h.snap('owner-list', { scroll: `document.querySelector('aside')`, max: 2 });
    });
    // The den's name opens its menu, and Manage from it, on the phone
    // layout at the list of its sections.
    await h.step('owner-den-manage', async () => {
        await h.go(`/den/${den}`);
        await h.click(`document.querySelector('[data-den-menu]')`, "the den's name");
        await h.snap('den-menu');
        await h.click(MENU_ROW('manage'), 'Manage');
        await h.wait(`document.querySelector('${MANAGE_FRAME} [data-section], ${MANAGE_FRAME} nav button')`, "Manage's sections, from the den's name", 5000);
        await h.snap('manage-from-den');
        await h.escape();
        await waitFor(async () => !(await h.has(MANAGE)), 'Manage to close', 5000);
    });
    await h.step('owner-manage', async () => {
        await h.go('/');
        await openManage(h.b, den, '', h.click);
        await h.wait(MANAGE, 'Manage');
        if (await h.has(`document.querySelector('${MANAGE_FRAME} [data-section]')`)) await h.snap('manage-list');
        // Members and the Audit log are shot with their rows and lines in.
        const filled = { Members: '[data-members] [data-member]', 'Audit log': '[data-audit] [data-audit-line]' };
        for (const s of await sections(h, MANAGE_FRAME)) {
            if (s === 'Leave den') continue;
            await openSection(h, MANAGE_FRAME, s);
            if (filled[s]) await h.wait(`document.querySelector('${MANAGE_FRAME} ${filled[s]}')`, `what ${s} lists`);
            await sleep(500);
            await h.snap(`manage-${s.toLowerCase().replace(/[^a-z]+/g, '-')}`, { scroll: MANAGE_PANEL, max: 4 });
        }
        await h.escape();
    });
    await h.step('owner-system', async () => {
        await h.go('/');
        await settingsTab(h, 'System');
        await sleep(800);
        await h.snap('settings-system', { scroll: PANEL, max: 8 });
    });
    // A member's card as staff see it: Message, and the rest under
    // ⋯, a sheet on a phone, from which Remove from den… asks first.
    await h.step('profile-staff', async () => {
        await h.go(`/den/${den}/${general}`);
        await openMembers(h);
        await h.click(`[...document.querySelectorAll('nav[aria-label=Members] button')].find((b) => b.textContent.includes('Bob'))`);
        await h.wait(`document.querySelector('[role=dialog] [data-member-since]')`, "bob's card");
        await h.snap('profile-card-staff');
        await h.click(`document.querySelector('[role=dialog] [data-profile-more]')`, "the card's ⋯");
        await h.wait(`document.querySelector('[role=menuitem]')`, "the ⋯'s sheet, or its menu in a wide window");
        await h.snap('profile-more');
        await h.click(`[...document.querySelectorAll('[role=menuitem]')].find((b) => /Remove/.test(b.textContent))`, 'Remove from den…');
        await h.snap('remove-member', { scroll: `document.querySelector('[role=dialog]')`, max: 2 });
    });
    // Blocking him from the same sheet, his line in the settings' Blocked,
    // and what stands in a channel for his messages, until Unblock there.
    await h.step('block', async () => {
        await h.go(`/den/${den}/${general}`);
        await openMembers(h);
        await h.click(`[...document.querySelectorAll('nav[aria-label=Members] button')].find((b) => b.textContent.includes('Bob'))`);
        await h.click(`document.querySelector('[role=dialog] [data-profile-more]')`, "the card's ⋯");
        await h.click(`document.querySelector('[data-menu-item=block]')`, 'Block…');
        await h.wait(`document.querySelector('[role=dialog][aria-label^="Block @"]')`, 'the dialog');
        await h.snap('block-member');
        await h.click(`[...document.querySelectorAll('[role=dialog][aria-label^="Block @"] button')].find((b) => b.textContent.trim() === 'Block')`, 'Block');
        await h.go(`/den/${den}/${general}`);
        await h.wait(`document.querySelector('[data-hidden-run]')`, "bob's hidden messages");
        // The page opens the members' pane again, over the channel.
        if (await h.ev(MEMBERS_SHOWN)) await h.click(h.label('Close the member list'));
        await sleep(600);
        await h.snap('hidden-messages');
        await h.go(`/den/${den}`);
        await h.click(`document.querySelector('button[aria-label="Settings"]')`, "the den's cog");
        await openSection(h, SETTINGS_FRAME, 'Blocked');
        await h.wait(`document.querySelector('[data-blocked-list]')`, 'the list');
        await h.snap('settings-den-blocked-one');
        await h.click(`document.querySelector('[data-blocked-list] [data-unblock]')`, 'Unblock');
        await h.wait(`document.querySelector('[data-blocked-none]')`, 'nobody blocked');
        await h.escape();
        await h.escape();
    });
    // The den's events, with + Event, the form as a sheet, and a card's
    // Edit, Cancel and End now.
    await h.step('owner-events', async () => {
        await h.go(`/den/${den}/events`);
        await h.wait(`document.querySelector('[data-event]') && document.querySelector('[data-new-event]')`, 'the events, with + Event');
        await h.snap('owner-events', { scroll: `document.querySelector('[data-pane=chan] .overflow-y-auto')`, max: 2 });
        await h.click(`document.querySelector('[data-new-event]')`, '+ Event');
        await h.wait(`document.querySelector('[data-event-form]')`, 'the event form');
        await h.snap('event-form', { scroll: `document.querySelector('[role=dialog]')`, max: 3 });
        await h.escape();
        await h.click(`[...document.querySelectorAll('[data-event] button')].find((b) => b.textContent.trim() === 'Cancel…')`, 'Cancel…');
        await h.snap('event-cancel');
        await h.escape();
    });
}

// eventing walks the den's events on the phone layout: the Events
// row atop the den's list, opening them by a tap; a card's Interested
// marked by a tap and taken back by another; and the header's Channels
// back to the list. Then the card under an event's link in
// #general, its Interested the same; and a badge on a profile card, whose
// tip a tap shows, within the screen.
export async function eventing(h, ctx, d, report) {
    const { den, general } = ctx;
    const did = (good, what) => report(good, `${d.name}: ${what}`);
    const ROW = `document.querySelector('[data-pane=list] [data-events-row] button')`;
    const MARK = `document.querySelector('[data-pane=chan] [data-event] [data-interested]')`;
    await h.go(`/den/${den}`);
    await h.wait(ROW, 'the Events row');
    did(await h.has(`document.querySelector('[data-pane=list] nav[aria-label="Channels"] li')?.hasAttribute('data-events-row')`),
        "Events is the first row of the den's list");
    await d.tap(ROW);
    const opened = await waitFor(() => h.has(`location.pathname === '/den/${den}/events' && document.querySelector('[data-pane=chan] [data-events-header]') && ${MARK}`),
        'the events', 10000).then(() => true, () => false);
    did(opened, "a tap on the Events row opens the den's events");
    if (!opened) return;
    await h.snap('events', { scroll: `document.querySelector('[data-pane=chan] .overflow-y-auto')`, max: 2 });
    const pressed = () => h.ev(`${MARK}.getAttribute('aria-pressed')`);
    const before = await pressed();
    await d.tap(MARK);
    const marked = await waitFor(async () => (await pressed()) !== before, 'the mark', 10000).then(() => true, () => false);
    did(marked, 'a tap marks Interested');
    await d.tap(MARK);
    const back = await waitFor(async () => (await pressed()) === before, 'the mark taken back', 10000).then(() => true, () => false);
    did(back, 'another takes it back');
    await d.tap(`document.querySelector('[data-pane=chan] header button[aria-label="Channels"]')`);
    const listed = await waitFor(() => h.has(`!document.querySelector('[data-pane=list]').inert`), 'the list', 10000).then(() => true, () => false);
    did(listed, "the events' Channels goes back to the list");

    const CARD = `document.querySelector('[data-pane=chan] [data-event-card] [data-interested]')`;
    await h.go(`/den/${den}/${general}`);
    await h.wait(CARD, "the event's card in #general");
    await h.ev(`${CARD}.scrollIntoView({ block: 'center' }), true`);
    await sleep(800);
    const cardPressed = () => h.ev(`${CARD}.getAttribute('aria-pressed')`);
    const was = await cardPressed();
    await d.tap(CARD);
    did(await waitFor(async () => (await cardPressed()) !== was, "the card's mark", 10000).then(() => true, () => false),
        "a tap on the Interested of an event's card in #general marks it");
    await d.tap(CARD);
    did(await waitFor(async () => (await cardPressed()) === was, "the card's mark taken back", 10000).then(() => true, () => false),
        'another takes it back');

    await h.click(h.label('Members'));
    await h.click(`[...document.querySelectorAll('nav[aria-label=Members] button')].find((b) => b.textContent.includes('Bob'))`, 'bob');
    const BADGE = `document.querySelector('[role=dialog] [data-badge] button')`;
    const hasBadges = await waitFor(() => h.has(BADGE), "bob's badges", 10000).then(() => true, () => false);
    did(hasBadges, "bob's profile card shows his badges");
    if (!hasBadges) return;
    await d.tap(BADGE);
    const TIP = `document.querySelector('[role=dialog] [data-badge] [role=tooltip]')`;
    const tip = await waitFor(() => h.has(`(() => { const t = ${TIP}; if (!t || t.hidden) return false;
        const r = t.getBoundingClientRect(); return r.width > 0 && r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight; })()`),
    "the badge's tip", 5000).then(() => true, () => false);
    did(tip, "a tap on a badge shows its tip, within the screen");
    await h.snap('badge-tip');
    await h.escape();
}

// CALL is what a page shows of its call on the phone layout: the
// call's bar, under the channel's header; the call's button, its role, how
// it's pressed and what it says, its size and place, above the pane's foot
// with the composer; and the player docked under the bar, with the share's
// size, and whether it plays full screen.
export const CALL = `(() => {
    const box = (e) => { if (!e) return null; const r = e.getBoundingClientRect();
        return { top: Math.round(r.top), bottom: Math.round(r.bottom), left: Math.round(r.left), right: Math.round(r.right), w: Math.round(r.width), h: Math.round(r.height) }; };
    const pane = document.querySelector('[data-pane=chan]');
    const row = pane?.parentElement;
    const button = document.querySelector('[data-call-button]');
    const video = document.querySelector('section[data-docked] video');
    return {
        vw: document.documentElement.clientWidth, vh: innerHeight,
        rowScrolls: !!row && row.scrollHeight > row.clientHeight + 1, pageScrolls: document.scrollingElement.scrollHeight > innerHeight + 1,
        header: box(pane?.querySelector('header')), bar: box(document.querySelector('[data-call-bar]')),
        bar_text: document.querySelector('[data-call-bar] [role=status]')?.textContent || '',
        button: button && { ...box(button), role: button.dataset.callButton, label: button.getAttribute('aria-label'), pressed: button.getAttribute('aria-pressed'),
            talking: button.className.includes('bg-success'), struck: !!button.querySelector('path[d="M2 2l12 12"]') },
        composer: box(document.querySelector('textarea[placeholder^="Message "]')?.closest('[data-composer]')),
        docked: box(document.querySelector('section[data-docked]')),
        video: video && { w: video.videoWidth, h: video.videoHeight, playing: !video.paused },
        full: !!document.fullscreenElement,
    };
})()`;

// PANE_LOOK is what the call's pane shows on the phone layout: its tiles
// and its foot's buttons, where they stand, the call's button, and whether
// the bar or the docked player show, or anything runs past the screen; lone
// says it's the one pane on screen.
const PANE_LOOK = `(() => {
    const box = (e) => { const r = e.getBoundingClientRect();
        return { top: Math.round(r.top), bottom: Math.round(r.bottom), left: Math.round(r.left), right: Math.round(r.right) }; };
    const within = (r) => r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight;
    const pane = document.querySelector('[data-call-pane]');
    const tiles = [...pane.querySelectorAll('[data-call-tile]')].map(box);
    const foot = pane.querySelector('[data-call-foot]');
    const keys = [...foot.querySelectorAll('button')];
    const button = document.querySelector('[data-call-button]');
    const chan = document.querySelector('[data-pane=chan]').getBoundingClientRect();
    return JSON.stringify({
        tiles: tiles.length, tilesIn: tiles.every(within), foot: box(foot), keys: keys.length, keysIn: keys.map(box).every(within),
        smallest: Math.min(...keys.map((k) => Math.min(k.offsetWidth, k.offsetHeight))), button: button ? box(button) : null,
        bar: !!document.querySelector('[data-call-bar]'), docked: !!document.querySelector('section[data-docked]'),
        sideways: document.scrollingElement.scrollWidth > innerWidth + 1, lone: Math.round(chan.left) === 0 && Math.round(chan.width) === innerWidth,
    });
})()`;

// LIST_END scrolls the channel's message list to its end, and says how far
// above the list's foot its newest message ends: its own room at its end,
// 24 pixels, as the call's button floats over the list rather than making
// it longer.
export const LIST_END = `(async () => {
    const s = document.querySelector('[data-pane=chan] [data-scroller]');
    if (!s) return null;
    s.scrollTop = s.scrollHeight;
    await new Promise((r) => setTimeout(r, 300));
    const last = [...s.querySelectorAll('[data-id]')].at(-1);
    return last ? Math.round(s.getBoundingClientRect().bottom - last.getBoundingClientRect().bottom) : null;
})()`;

// listEnds says whether the list ends at its newest message, from LIST_END,
// and in a call nothing else on the page scrolls, from CALL.
export const listEnds = (end, c) => end !== null && end <= 30 && !c.rowScrolls && !c.pageScrolls;

// barPlaced and buttonPlaced say whether CALL found the call's bar across
// the channel's pane under its header, 40 pixels tall, and the call's
// button 64 pixels round, 16 from the right and at least 16 above the
// composer.
export const barPlaced = (c) => !!c.bar && !!c.header && Math.abs(c.bar.top - c.header.bottom) <= 1 && c.bar.h === 40 && c.bar.w === c.vw;
export const buttonPlaced = (c) => !!c.button && c.button.w === 64 && c.button.h === 64 && c.vw - c.button.right === 16 && !!c.composer &&
    c.button.bottom <= c.composer.top - 16;

// dockedPlaced says whether CALL found the share docked under the call's
// bar at the screen's width and the share's shape, or half the screen's
// height where the share's taller, and playing.
export const dockedPlaced = (c) => !!c.docked && !!c.bar && !!c.video?.w && c.video.playing && c.docked.top === c.bar.bottom && c.docked.w === c.vw &&
    Math.abs(c.docked.h - Math.min(c.vw * c.video.h / c.video.w, c.vh / 2)) <= 1.5;

// selfRings says whether a page's own member rings in its call's list.
const selfRings = (den) => `fetch('/api/dens/${den}/state').then((r) => r.json()).then((v) => [...document.querySelectorAll('ul[aria-label="In the call"] li')]
    .some((li) => li.textContent.includes(v.me.display_name) && li.textContent.includes('speaking')))`;
const IN_LIST = (name) => `[...document.querySelectorAll('nav[aria-label=Channels] button')].find((b) => b.textContent.trim() === ${JSON.stringify(name)})`;
const BUTTON = `document.querySelector('[data-call-button]')`;
const AWAY_CALL = `document.querySelector('[data-pane=list] [data-pane-foot] button[data-call-status]')`;

// callScreens joins the den's voice channel from its list, which opens the
// call's pane, and looks at the call on the list, a member's sheet, in a
// channel, in its pane from the bar's tap, and in the DMs place, and at
// a share, each screen with its picture and its audit. On the phone
// layout, through the driver's d, as gettingAround and touching have it,
// the call's bar shows across the top of the channel's pane; where the
// page has the call's button, a touch screen's, d.down(x) and d.up() hold
// it, as Settings' Voice sets its role, toggling mute with a tap,
// as the default, then talking while it's held, and letting go of a press
// the browser cancels, by d.cancel(), or the page's losing focus; with a
// mouse, there's none, and Sending your voice keeps its place; a member's
// volume is a slider in a sheet, which a finger drags; the share docks
// above the channel, plays full screen by a tap on it and back, and where
// own says the browser shares its fake screen, that share docks at its
// shape, and a tap goes on to the other; the call ends from the bar; and
// a join the microphone refuses says why on screen.
export async function callScreens(h, ctx, d, report, { share, own } = {}) {
    const { den } = ctx;
    const did = (good, what) => report(good, `${d.name}: ${what}`);
    const call = () => h.ev(CALL);
    await h.step('call', async () => {
        await h.go(`/den/${den}`);
        await h.click(IN_LIST('Lounge'), 'Lounge');
        await waitFor(() => h.ev(`[...document.querySelectorAll('[role=status]')].some((e) => e.textContent.includes('Connected'))`), 'connected', 30000);
        // The click that joined opened the call's pane, above the list,
        // which Back returns to.
        const opened = await h.has(`document.querySelector('[data-call-pane]')`);
        await d.back();
        await waitFor(async () => !(await h.has(`document.querySelector('[data-call-pane]')`)), 'back to the list', 5000);
        did(opened, "the click that joins opens the call's pane, and Back returns to the list");
        await sleep(1500);
        await h.snap('call-list');
        const share = await h.has(`[...document.querySelectorAll('button')].some((b) => b.getAttribute('aria-label') === 'Share your screen')`);
        const can = await h.ev(`typeof navigator.mediaDevices?.getDisplayMedia === 'function'`);
        did(share === can, `the call's block shows a share button only where the browser can share: ${share}`);
        // The call's length at its row's right, and no lock there: the
        // block's row holds it.
        const row = JSON.parse(await h.ev(`(() => {
            const row = [...document.querySelectorAll('[data-channel-row]')].find((r) => r.textContent.includes('Lounge'));
            const length = row?.querySelector('[data-call-length]');
            const box = length?.closest('button')?.getBoundingClientRect();
            const r = row?.getBoundingClientRect();
            return JSON.stringify({ text: length?.textContent.trim(), right: box && r ? Math.round(r.right - box.right) : null,
                lock: !!row?.querySelector('[data-call-lock]') });
        })()`));
        did(/^\d+:\d\d$/.test(row.text || '') && row.right !== null && row.right <= 40 && !row.lock,
            `the call's row shows its length at its right and no lock: ${JSON.stringify(row)}`);
        // The block's row holds the lock among the call's buttons, in
        // the list pane's foot, each a finger's size and none past the
        // pane's edge or under the call's button in the corner.
        const block = JSON.parse(await h.ev(`(() => {
            const foot = document.querySelector('[data-pane=list] [data-pane-foot]');
            const keys = [...foot.querySelector('[data-call-lock]').parentElement.querySelectorAll('button')];
            const pane = foot.getBoundingClientRect(), held = document.querySelector('[data-call-button]')?.getBoundingClientRect();
            const boxes = keys.map((k) => k.getBoundingClientRect());
            return JSON.stringify({ keys: keys.length, lock: !!foot.querySelector('[data-call-lock]'), arrow: !!document.querySelector('[data-call-more-button]'),
                smallest: Math.min(...boxes.map((r) => Math.round(Math.min(r.width, r.height)))),
                within: boxes.every((r) => r.left >= pane.left && r.right <= pane.right && (!held || r.right <= held.left || r.bottom <= held.top || r.top >= held.bottom)),
                lines: new Set(boxes.map((r) => Math.round(r.top))).size });
        })()`));
        did(block.lock && !block.arrow && block.keys >= 4 && block.smallest >= 32 && block.within && block.lines === 1, `the block's row holds the lock among the call's buttons, with no arrow: ${JSON.stringify(block)}`);
    });
    await h.step('call-menu', async () => {
        await h.click(`document.querySelector('button[data-call-menu]')`, "a member's ⋯ in the call");
        const slider = `document.querySelector('[role=dialog][data-sheet] input[type=range]')`;
        await h.wait(slider, "the member's sheet");
        await h.snap('call-member-menu');
        const tall = await h.ev(`Math.round(${slider}.getBoundingClientRect().height)`);
        did(tall >= 32, `a member's volume is a slider ${tall} pixels tall in a sheet`);
        if (d.touch) {
            const [x1, x2, y] = await h.ev(`(() => { const r = ${slider}.getBoundingClientRect(); return [r.right - 8, r.left + r.width * 0.4, r.top + r.height / 2]; })()`);
            await d.drag([x1, y], [x2, y]);
            const value = Number(await h.ev(`${slider}.value`));
            did(value < 100, `a finger drags it, from 100% to ${value}%, and the sheet stays: ${await h.has(slider)}`);
        }
        await d.back();
        await waitFor(async () => !(await h.has(slider)), 'the sheet to close', 5000);
    });
    // The page moves within itself, by its own buttons, which keeps the call.
    await h.step('call-channel', async () => {
        await h.click(IN_LIST('general'), 'general');
        await h.wait(COMPOSER, 'the composer');
        await sleep(600);
        await h.snap('call-in-channel');
        const c = await call();
        did(barPlaced(c) && c.bar_text.includes('Lounge'), `the call's bar shows across the channel's pane, under its header: ${JSON.stringify({ bar: c.bar, header: c.header?.bottom, text: c.bar_text })}`);
        if (d.touch) did(buttonPlaced(c) && c.button.role === 'toggleMute', `the call's button, 64 pixels at the screen's foot on the right, above the composer: ${JSON.stringify({ button: c.button, composer: c.composer?.top })}`);
        else did(!c.button, "with a mouse there's no call's button");
        const end = await h.ev(LIST_END);
        did(listEnds(end, c), `the list ends at its newest message, ${end} pixels above its foot, and nothing else scrolls: ${JSON.stringify({ row: c.rowScrolls, page: c.pageScrolls })}`);
    });
    // A tap on the bar opens the call's pane, the channel's pane here: the
    // members' tiles and the call's controls along its foot, within the
    // screen, with no bar or docked player over it, and the call's button
    // above the foot; Back returns to the channel, the bar over it.
    await h.step('call-pane', async () => {
        await d.tap(`document.querySelector('[data-call-bar] button')`);
        await h.wait(`document.querySelector('[data-call-pane]')`, "the call's pane", 5000);
        await sleep(600);
        await h.snap('call-pane');
        const p = JSON.parse(await h.ev(PANE_LOOK));
        did(p.tiles >= 2 && p.tilesIn && p.keys >= 5 && p.keysIn && p.smallest >= 44 && !p.bar && !p.docked && !p.sideways && p.lone,
            `the bar's tap opens the call's pane, its tiles and its foot within the screen: ${JSON.stringify(p)}`);
        if (d.touch) did(!!p.button && p.button.bottom <= p.foot.top - 23, `the call's button floats above the pane's foot: ${JSON.stringify({ button: p.button, foot: p.foot })}`);
        await d.back();
        await h.wait(COMPOSER, 'the channel again', 5000);
        await sleep(600);
        did(barPlaced(await call()), 'Back returns to the channel, the bar over it');
    });
    // The bar holds the soundboard and mute, which a narrow window
    // with a mouse has no call's button for; the soundboard opens as a sheet
    // from the screen's foot.
    await h.step('call-soundboard', async () => {
        const labels = await h.ev(`[...document.querySelectorAll('[data-call-bar] button')].map((b) => b.getAttribute('aria-label')).filter(Boolean).join('|')`);
        did(labels === 'The call is end-to-end encrypted: compare codes|Soundboard|Mute|Deafen|Leave the call',
            `the call's bar holds its lock, the soundboard, mute, deafen and leave: ${labels}`);
        await d.tap(`document.querySelector('[data-call-bar] button[aria-label="Mute"]')`);
        const muted = await waitFor(() => h.has(`document.querySelector('[data-call-bar] button[aria-label="Unmute"][aria-pressed="true"]')`), 'muted from the bar', 5000).catch(() => false);
        await d.tap(`document.querySelector('[data-call-bar] button[aria-label="Unmute"]')`);
        const unmuted = await waitFor(() => h.has(`document.querySelector('[data-call-bar] button[aria-label="Mute"][aria-pressed="false"]')`), 'unmuted from the bar', 5000).catch(() => false);
        did(muted && unmuted, `the bar's mute mutes (${muted}) and unmutes (${unmuted})`);
        await d.tap(`document.querySelector('[data-call-bar] [data-soundboard-button=bar]')`);
        const sheet = `document.querySelector('[role=dialog][data-sheet] [data-board]')`;
        await h.wait(sheet, "the soundboard's sheet", 5000);
        await h.snap('call-soundboard');
        const tiles = await h.ev(`[...document.querySelectorAll('[data-sheet] [data-sound-tile]')].map((t) => t.querySelector('span').textContent).join('|')`);
        did(tiles === 'Ping', `the soundboard opens as a sheet from the screen's foot, with the den's sounds: ${tiles}`);
        await d.back();
        await waitFor(async () => !(await h.has(sheet)), 'the sheet to close', 5000);
    });
    // The call's lock, beside how it stands in the bar, opens the member's
    // code and each other member's Compare, which compares in place.
    await h.step('call-lock', async () => {
        await d.tap(`document.querySelector('[data-call-bar] [data-call-lock]')`);
        const dialog = `document.querySelector('[data-call-lock-dialog]')`;
        await h.wait(`/[0-9]{4} [0-9]{4} [0-9]{4} [0-9]{4} [0-9]{4}/.test(${dialog}?.textContent || '')`, "the call's lock", 10000);
        await h.snap('call-lock', { scroll: `document.querySelector('[role=dialog]')`, max: 2 });
        const lock = await h.ev(`JSON.stringify({ sealed: ${dialog}.dataset.callLockDialog, others: [...${dialog}.querySelectorAll('li')].map((li) => li.textContent.trim()) })`);
        const x = JSON.parse(lock);
        did(x.sealed === 'sealed' && x.others.some((o) => o.includes('Carol') && o.includes('Compare')), `the call's lock opens the member's code and Carol's Compare: ${lock}`);
        await d.tap(`[...${dialog}.querySelectorAll('li button')].find((b) => b.textContent.trim() === 'Compare')`);
        await h.wait(`document.querySelector('[data-codes]')`, 'comparing with Carol', 5000);
        await h.snap('call-lock-compare', { scroll: `document.querySelector('[role=dialog]')`, max: 3 });
        await d.back();
        await waitFor(async () => !(await h.has(`document.querySelector('[role=dialog]')`)), 'the dialog to close', 5000);
    });
    if (d.touch) {
        await h.step('call-button', async () => {
            // Toggle mute, the default: a tap mutes, and another unmutes.
            await d.tap(BUTTON);
            let c = await call();
            const blockMuted = await h.has(`document.querySelector('[data-pane=list] button[aria-label="Unmute"]')`);
            did(c.button.pressed === 'true' && c.button.label === 'Unmute' && c.button.struck && blockMuted, `a tap on the call's button mutes, struck through: ${JSON.stringify(c.button)}`);
            await h.snap('call-button-muted');
            await d.tap(BUTTON);
            c = await call();
            did(c.button.pressed === 'false' && c.button.label === 'Mute' && !c.button.struck, `another unmutes: ${JSON.stringify(c.button)}`);
            // Push to talk, from the settings, where the button's role takes
            // Sending your voice's place.
            await h.click(`document.querySelector('[data-pane=list] button[aria-label="Settings"]')`, 'the settings');
            await settingsTab(h, 'Voice');
            const group = `document.querySelector('[role=radiogroup][aria-label="The call\\'s button"]')`;
            const roles = await h.ev(`[...(${group}?.querySelectorAll('input') || [])].map((i) => [i.getAttribute('aria-label'), i.checked])`);
            const sending = await h.has(`document.querySelector('[role=radiogroup][aria-label="Sending your voice"]')`);
            did(JSON.stringify(roles) === JSON.stringify([['Toggle mute', true], ['Push to mute', false], ['Push to talk', false]]) && !sending,
                `the button's role takes Sending your voice's place, Toggle mute by default: ${JSON.stringify(roles)}`);
            await d.tap(`${group}.querySelector('input[aria-label="Push to talk"]')`);
            await h.snap('call-button-role');
            await d.back();
            await d.back();
            await waitFor(async () => !(await h.has(SETTINGS)), 'the settings to close', 5000);
            await waitFor(async () => (await call()).button?.role === 'ptt', 'the button to push to talk', 5000);
            await waitFor(async () => !(await h.ev(selfRings(den))), 'quiet until held', 5000);
            const [x, y] = await h.ev(`(() => { const r = ${BUTTON}.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`);
            await d.down([x, y]);
            const rang = await waitFor(() => h.ev(selfRings(den)), 'the member to ring while held', 5000).catch(() => false);
            await sleep(1200);
            c = await call();
            const still = await h.ev(selfRings(den));
            await h.snap('call-button-held');
            did(rang && still && c.button.pressed === 'true' && c.button.talking, `held, past a long press, the call's button talks, in the ring's color, and the member rings: ${JSON.stringify(c.button)}`);
            await d.up();
            const quiet = await waitFor(async () => !(await h.ev(selfRings(den))) && (await call()).button.pressed === 'false', 'quiet once let go', 5000).catch(() => false);
            did(quiet, 'let go, the member stops ringing');
            // A press the browser takes over lets go, as one the page loses
            // focus during does.
            await d.down([x, y]);
            await waitFor(async () => (await call()).button.pressed === 'true', 'held again', 5000);
            if (d.cancel) await d.cancel();
            else await h.ev(`window.dispatchEvent(new Event('blur')), true`);
            const gone = await waitFor(async () => (await call()).button.pressed === 'false' && !(await h.ev(selfRings(den))), 'let go', 5000).catch(() => false);
            did(gone, `a press ${d.cancel ? 'the browser cancels' : 'held as the page loses focus'} lets go, and the member stops ringing`);
            if (!d.cancel) await d.up();
        });
    }
    // Away from its den the call's block is in the list pane's foot, and
    // names its channel and its den.
    await h.step('call-dms', async () => {
        await h.click(`document.querySelector('button[aria-label^="Channels"]')`, 'the channels button');
        await openDMs(h.b, den, h.click);
        await h.wait(AWAY_CALL, "the call's block under the DMs list");
        await sleep(800);
        await h.snap('call-dms');
        await openDen(h.b, den, h.click);
    });
    if (share) {
        await h.step('share', async () => {
            await openDen(h.b, den, h.click);
            await waitFor(() => h.has(`[...document.querySelectorAll('ul[aria-label="In the call"] button')].find((b) => b.textContent.trim() === 'LIVE')`), 'a LIVE mark', 60000);
            await h.click(`[...document.querySelectorAll('ul[aria-label="In the call"] button')].find((b) => b.textContent.trim() === 'LIVE')`, 'LIVE');
            await h.click(IN_LIST('general'), 'general');
            // The probe's share is Pion's packets, which show no picture, so
            // the player keeps 16:9 until a share it shows says its size.
            let c = await waitFor(async () => (await call()).docked && call(), 'the share docked', 20000).catch(call);
            did(!!c.docked && c.docked.top === c.bar?.bottom && c.docked.w === c.vw && Math.abs(c.docked.h - (c.vw * 9) / 16) <= 1.5,
                `carol's share docks above the channel, under the call's bar, at the screen's width, 16:9 until it shows a picture: ${JSON.stringify({ docked: c.docked, bar: c.bar?.bottom })}`);
            if (own) {
                // The member shares their own fake screen too, and shows it,
                // which the docked player shows at its shape, as the share
                // just begun, the second of two.
                await h.click(`document.querySelector('[data-pane=list] button[aria-label="Share your screen"]')`, 'share');
                await h.click(`document.querySelector('[data-pane=list] button[aria-label="Show your screen in the player"]')`, 'the preview');
                c = await waitFor(async () => {
                    const x = await call();
                    return x.video?.w > 0 && x;
                }, 'their own screen docked', 20000).catch(call);
                const place = await h.ev(`document.querySelector('section[data-docked] button[aria-label^="The next share"]')?.textContent.trim() || ''`);
                await h.snap('share-docked');
                did(dockedPlaced(c) && place.startsWith('2/2'), `the share just begun docks at the screen's width and its shape, the second of two: ${JSON.stringify({ docked: c.docked, video: c.video, place })}`);
                await d.tap(`document.querySelector('section[data-docked] button[aria-label^="The next share"]')`);
                const next = await h.ev(`document.querySelector('section[data-docked] button[aria-label^="The next share"]')?.textContent.trim() || ''`);
                did(next.startsWith('1/2'), `a tap goes on to the next: ${next}`);
                await d.tap(`document.querySelector('section[data-docked] button[aria-label^="The next share"]')`);
            } else {
                await h.snap('share-docked');
            }
            await d.tap(`document.querySelector('section[data-docked] video')`);
            const full = await waitFor(async () => (await call()).full, 'full screen', 5000).catch(() => false);
            await h.snap('share-full');
            await d.tap(`document.querySelector('section[data-docked] video')`);
            const back = await waitFor(async () => !(await call()).full && (await call()).docked, 'docked again', 5000).catch(() => false);
            did(full && back, `a tap on it plays it full screen (${full}), and another docks it again (${!!back})`);
            if (own) await h.click(`[...document.querySelectorAll('[data-pane=list] button')].find((b) => b.textContent.trim() === 'Stop')`, 'stop sharing');
        });
    }
    await h.step('leave', async () => {
        if (!(await h.has(`document.querySelector('[data-call-bar]')`))) {
            await h.click(IN_LIST('general'), 'general');
        }
        await d.tap(`document.querySelector('[data-call-bar] button[aria-label="Leave the call"]')`);
        const left = await waitFor(async () => !(await h.has(`document.querySelector('[data-call-bar]')`)) && !(await h.has(BUTTON)), 'the call to end', 10000)
            .catch(() => false);
        did(left, 'the call ends from its bar, and its bar and button go');
    });
    // A join the microphone refuses says why on screen, over the channel
    // its click left the list for.
    await h.step('call-refused', async () => {
        await h.go(`/den/${den}`);
        await h.ev(`(window.__gumKept = navigator.mediaDevices.getUserMedia, navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('no', 'NotAllowedError')), true)`);
        await h.click(IN_LIST('Lounge'), 'Lounge');
        const said = await waitFor(() => h.ev(`(() => {
            const n = document.querySelector('[data-call-notice-bar] [data-call-notice]');
            if (!n) return false;
            const r = n.getBoundingClientRect();
            return r.width > 0 && r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight && /microphone/i.test(n.textContent) ? n.textContent.trim() : false;
        })()`), 'the refusal on screen', 10000).catch(() => false);
        await h.snap('call-refused');
        did(!!said, `a join the microphone refuses says why on screen: ${said}`);
        await h.ev(`(navigator.mediaDevices.getUserMedia = window.__gumKept, document.querySelector('[data-call-notice-bar] button[aria-label=Dismiss]')?.click(), true)`);
    });
}

// staffPress walks staff's long press on a touch screen: a
// channel's row opens its menu, whose Edit channel opens its settings,
// and a group's the group's, where a touch screen shows no ⋯ for them, and
// a tap on a row still opens its channel. Then staff make a channel and a
// group from each menu a finger reaches: the den's name, the + beside
// it, and a group's, whose channel goes in it.
export async function staffPress(h, ctx, d, report) {
    const { den, random } = ctx;
    const did = (good, what) => report(good, `${d.name}: ${what}`);
    const dialog = () => h.ev(`document.querySelector('[role=dialog]:not([data-sheet])')?.getAttribute('aria-label') || ''`);
    const sheet = () => h.has(`document.querySelector('[data-sheet]')`);
    await h.go(`/den/${den}`);
    await h.wait(IN_LIST('general'), 'the channel list');
    const dots = await h.ev(`[...document.querySelectorAll('nav[aria-label=Channels] button[aria-label^="Options for"]')].filter((b) => getComputedStyle(b).display !== 'none').length`);
    did(dots === 0, `staff's channels and groups show no ⋯ on a touch screen (${dots} show)`);
    await d.press(IN_LIST('general'));
    const rows = await waitFor(async () => (await sheet()) && h.ev(`[...document.querySelectorAll('[data-sheet] [data-menu-item]')].map((r) => r.textContent.trim()).join(' | ')`),
        "general's menu", 5000).catch(() => '');
    await h.snap('staff-press-channel');
    did(rows === 'Mark as read | Notifications | Copy link | Edit channel | Move up | Move down', `a long press on a channel's row opens its menu: ${rows || 'nothing'}`);
    await d.tap(MENU_ROW('edit'));
    const channel = await waitFor(dialog, "general's settings", 5000).catch(() => '');
    did(channel === '#general', `whose Edit channel opens its settings: ${channel || 'nothing'}`);
    await d.back();
    await waitFor(async () => !(await dialog()), 'the settings to close', 5000);
    await d.press(`[...document.querySelectorAll('nav[aria-label=Channels] button[aria-expanded]')].find((b) => b.textContent.trim().toLowerCase() === 'projects')`);
    await waitFor(sheet, "Projects' menu", 5000).catch(() => false);
    await d.tap(MENU_ROW('edit'));
    const group = await waitFor(dialog, "Projects' settings", 5000).catch(() => '');
    did(group === 'Projects', `and a long press on a group's row opens the group's menu, then its settings: ${group || 'nothing'}`);
    await d.back();
    await waitFor(async () => !(await dialog()), 'the settings to close', 5000);
    await d.tap(IN_LIST('random'));
    const opened = await waitFor(async () => (await h.ev('location.pathname')) === `/den/${den}/${random}` && !(await dialog()), 'random', 5000).catch(() => false);
    did(opened, 'a tap on a row still opens its channel');
    await makeFromMenus(h, ctx, d, did);
}

// switching opens the quick switcher from the magnifier atop the den's
// list, a touch screen having no Ctrl, and a channel in it by a few
// letters and a tap; and with a finger, as a member, a channel's menu by a
// long press on its row, whose Notifications opens its levels in the
// sheet, where a tap sets one.
export async function switching(h, ctx, d, report) {
    const { den, random } = ctx;
    const did = (good, what) => report(good, `${d.name}: ${what}`);
    const switcher = `document.querySelector('[role=dialog][data-switcher]')`;
    await h.go(`/den/${den}`);
    await h.wait(IN_LIST('general'), 'the channel list');
    await d.tap(`document.querySelector('[data-pane=list] [data-switcher-button]')`);
    const opened = await waitFor(() => h.has(switcher), 'the switcher', 5000).catch(() => false);
    await h.ev(typeIn(`${switcher}.querySelector('input')`, 'rand'));
    const entry = `document.querySelector('[data-switch$=":text:${random}"]')`;
    await h.wait(entry, 'random in the switcher', 5000);
    await h.snap('switcher');
    await d.tap(entry);
    const there = await waitFor(async () => (await h.ev('location.pathname')) === `/den/${den}/${random}` && !(await h.has(switcher)), 'random', 5000).catch(() => false);
    did(opened && there, `the magnifier atop the list opens the switcher (${opened}), and a tap on what "rand" found opens random (${there})`);
    if (!d.touch) return;
    await h.go(`/den/${den}`);
    await h.wait(IN_LIST('general'), 'the channel list');
    await d.press(IN_LIST('general'));
    const rows = await waitFor(async () => (await h.has(`document.querySelector('[data-sheet]')`)) &&
        h.ev(`[...document.querySelectorAll('[data-sheet] [data-menu-item]')].map((r) => r.textContent.trim()).join(' | ')`), "general's menu", 5000).catch(() => '');
    await h.snap('member-press-channel');
    did(rows === 'Mark as read | Notifications | Copy link', `a member's long press on a channel's row opens its menu: ${rows || 'nothing'}`);
    await d.tap(MENU_ROW('notifications'));
    const levels = await waitFor(() => h.ev(`[...document.querySelectorAll('[data-sheet] [data-flyout=notifications] [role=menuitemradio]')]
        .map((r) => r.textContent.trim() + (r.getAttribute('aria-checked') === 'true' ? '*' : '')).join(' | ')`), "general's levels", 5000).catch(() => '');
    await h.snap('member-press-levels');
    await d.tap(MENU_ROW('all'));
    const level = () => h.ev(`fetch('/api/settings').then((r) => r.json()).then((s) => (s.notifications.muted?.[${JSON.stringify(den)}]?.all || []).length)`);
    const all = await waitFor(async () => (await level()) === 1, 'general at All messages', 5000).catch(() => false);
    did(levels === 'All messages | Mentions* | Nothing' && all, `its Notifications opens its levels in the sheet (${levels || 'nothing'}), and a tap sets All messages (${all})`);
    // The next mode finds general at Mentions.
    await h.ev(`fetch('/api/dens/${den}/notifications', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ channel: ${JSON.stringify(ctx.general)}, level: 'mentions' }) }).then((r) => r.ok)`);
    await waitFor(async () => !(await h.has(`document.querySelector('[data-sheet]')`)), 'the menu closed', 5000).catch(() => false);
}

// quieting turns Do not disturb on from the moon in the member's panel,
// whose ends open in a sheet on the phone layout, Until I turn it off,
// which lights it; then the moon under the DMs list, lit too, turns it
// off.
export async function quieting(h, ctx, d, report) {
    const { den } = ctx;
    const did = (good, what) => report(good, `${d.name}: ${what}`);
    const quiet = () => h.ev(`fetch('/api/settings').then((r) => r.json()).then((s) => ({ on: !!s.notifications.dnd, end: s.notifications.dndUntil || '' }))`);
    const MOON = `document.querySelector('[data-pane=list] [data-quiet]')`;
    await h.go(`/den/${den}`);
    await h.wait(`${IN_LIST('general')} && ${MOON}`, "the moon in the member's panel");
    await d.tap(MOON);
    await h.wait(MENU_ROW('manual'), "the moon's ends", 5000);
    const ends = await h.ev(`[...document.querySelectorAll('[data-sheet] [data-menu-item]')].map((r) => r.textContent.trim()).join(' | ')`);
    await h.snap('moon-ends');
    await d.tap(MENU_ROW('manual'));
    const on = await waitFor(async () => {
        const q = await quiet();
        return q.on && !q.end;
    }, 'Do not disturb on', 5000).catch(() => false);
    const lit = await waitFor(() => h.ev(`${MOON}?.dataset.quiet === 'on'`), 'the moon lit', 5000).catch(() => false);
    did(ends === 'For an hour | Until tomorrow | Until I turn it off' && on && lit,
        `the moon in the member's panel opens its ends in a sheet (${ends}), whose Until I turn it off turns Do not disturb on (${on}) and lights it (${lit})`);
    await openDMs(h.b, den, (x) => d.tap(x));
    const DMS_MOON = `(${DMS_LIST} && ${MOON})`;
    await h.wait(DMS_MOON, 'the moon under the DMs list');
    const dmsLit = await h.ev(`${DMS_MOON}.dataset.quiet === 'on'`);
    await d.tap(DMS_MOON);
    await h.wait(MENU_ROW('none'), 'Turn off', 5000);
    await h.snap('moon-dms');
    await d.tap(MENU_ROW('none'));
    const off = await waitFor(async () => !(await quiet()).on, 'Do not disturb off', 5000).catch(() => false);
    const out = await waitFor(() => h.ev(`${DMS_MOON}?.dataset.quiet === 'off'`), 'the moon out', 5000).catch(() => false);
    did(dmsLit && off && out, `the moon under the DMs list is lit too (${dmsLit}), and its Turn off turns Do not disturb off (${off}) and puts it out (${out})`);
}

// typeIn sets a field's value as typing does, for the page's onInput.
const typeIn = (x, text) => `(() => { const e = ${x}; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(e, ${JSON.stringify(text)});
    e.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`;

// makeFromMenus has staff make channels and groups by a finger's taps
// from each menu that makes one: the den's name, the + beside it, and a
// group's, by its long press, whose channel lands in it; then takes them
// away through the page's API.
async function makeFromMenus(h, ctx, d, did) {
    const { den } = ctx;
    const tag = Date.now().toString(36).slice(-4);
    const state = () => h.ev(`fetch('/api/dens/${den}/state').then((r) => r.json())`);
    // make opens a menu with open, taps pick in it, names what its dialog
    // makes, and says whether its dialog closed, made.
    async function make(open, pick, name, title) {
        await open();
        await h.wait(MENU_ROW(pick), `the menu's ${pick}`, 5000);
        await d.tap(MENU_ROW(pick));
        const box = `document.querySelector('[role=dialog][aria-label=${JSON.stringify(title)}]')`;
        await h.wait(box, `the ${title} dialog`, 5000);
        await h.ev(typeIn(`${box}.querySelector('input')`, name));
        await d.tap(`${box}.querySelector('button[type=submit]')`);
        return waitFor(async () => !(await h.has(box)), `${name} made`, 8000).then(() => true, () => false);
    }
    const name = `document.querySelector('[data-den-menu]')`;
    await h.go(`/den/${den}`);
    await h.wait(IN_LIST('general'), 'the channel list');
    await make(() => d.tap(name), 'channel', `from-name-${tag}`, 'New channel');
    await make(() => d.tap(name), 'group', `Name ${tag}`, 'New group');
    await make(() => d.tap(`document.querySelector('[data-tab-add=den]')`), 'channel', `from-plus-${tag}`, 'New channel');
    await make(() => d.tap(`document.querySelector('[data-tab-add=den]')`), 'group', `Plus ${tag}`, 'New group');
    await make(() => d.press(`[...document.querySelectorAll('nav[aria-label=Channels] button[aria-expanded]')].find((b) => b.textContent.trim().toLowerCase() === 'projects')`),
        'channel', `in-group-${tag}`, 'New channel');
    const v = await waitFor(async () => {
        const s = await state();
        return s.channels.some((c) => c.name === `in-group-${tag}`) && s.groups.filter((g) => g.name.endsWith(tag)).length === 2 && s;
    }, 'what was made', 8000).catch(() => null);
    const projects = v?.groups.find((g) => g.name === 'Projects');
    const made = (n) => v?.channels.find((c) => c.name === n);
    did(!!made(`from-name-${tag}`) && !!made(`from-plus-${tag}`), "a channel made from the den's name, and one from the + beside it");
    did(v?.groups.filter((g) => g.name.endsWith(tag)).length === 2, "a group made from each");
    did(!!projects && made(`in-group-${tag}`)?.group_id === projects.id, "and a channel made from a group's menu lands in the group");
    await h.snap('made-from-menus', { scroll: `document.querySelector('aside')`, max: 2 });
    for (const c of v?.channels.filter((x) => x.name.endsWith(tag)) || []) await h.ev(`fetch('/api/dens/${den}/channels/${c.id}', { method: 'DELETE' }).then((r) => r.ok)`);
    for (const g of v?.groups.filter((x) => x.name.endsWith(tag)) || []) await h.ev(`fetch('/api/dens/${den}/groups/${g.id}', { method: 'DELETE' }).then((r) => r.ok)`);
}

// PANE is what the page shows of its panes: the one on screen, by the
// panes not inert and where each sits, whether its list is the DMs
// place's, and whether the settings are open.
const PANE = `(() => {
    const row = document.querySelector('[data-pane=chan]')?.parentElement;
    const settings = !!document.querySelector('[role=dialog][aria-label="Settings"]');
    if (!row) return { path: location.pathname, settings };
    const vw = document.documentElement.clientWidth;
    const on = [...row.children].filter((e) => e.dataset.pane && !e.inert).map((e) => {
        const r = e.getBoundingClientRect();
        return { pane: e.dataset.pane, whole: r.left >= -1 && r.right <= vw + 1 };
    });
    return { path: location.pathname, pane: on.length === 1 && on[0].whole ? on[0].pane : on.map((p) => p.pane).join('+'), dms: !!(${DMS_LIST}), settings };
})()`;

// gettingAround walks around the phone layout, by what the
// driver's d does as a member would: d.swipe('right') moves to the pane on
// the left, d.tap(x) taps what the expression x names, or the point x
// as [x, y] in the page's pixels, d.back() is the
// browser's or the phone's Back, and, where d.out says, Back at the DMs
// list, the history's root, leaves the page. From general, opened by the
// den's tile on the rail and its row where d.fromHome says the page
// starts at a list, and at its address otherwise, it swipes to the list
// and back, to the members and back; opens random from the list; closes
// the settings with Back; taps the channel at the list's edge; and from
// the members goes back to the channel, the den's list and the DMs list.
// Where d.lifts says the driver's swipe is a finger's, let go in motion,
// the first one's slide after the lift is the browser's own: the row never
// goes against the swipe, and stays on its pane once there; and where
// the driver holds a finger down, d.half(dir) drags the row past halfway
// to the next pane and d.lift() lets go: the channel's dim goes by the
// pane the row is nearest before the history has it.
export async function gettingAround(h, ctx, d, report) {
    const { den, general, random } = ctx;
    const at = () => h.ev(PANE);
    const settles = async (want, what) => {
        try {
            const got = await waitFor(async () => {
                const s = await at();
                return Object.entries(want).every(([k, v]) => s[k] === v) && s;
            }, what, 10000);
            report(true, `${d.name}: ${what} (${got.path})`);
        } catch (e) {
            report(false, `${d.name}: ${what}: ${JSON.stringify(await at())}`);
            throw e;
        }
    };
    const inList = (name) => `[...document.querySelectorAll('nav[aria-label=Channels] button')].find((b) => b.textContent.trim() === ${JSON.stringify(name)})`;
    if (d.fromHome) {
        await openDen(h.b, den, (x) => d.tap(x));
        await settles({ pane: 'list', path: `/den/${den}`, dms: false }, "the den's tile on the rail shows the den's list");
        await h.wait(inList('general'), 'general in the list');
        await d.tap(inList('general'));
    } else {
        await h.go(`/den/${den}/${general}`);
    }
    await h.wait(COMPOSER, 'the composer');
    await settles({ pane: 'chan', path: `/den/${den}/${general}` }, d.fromHome ? 'a channel tapped in the list opens' : 'a page opened at a channel shows it');
    // What the row does once a finger lifts, by the events' own times.
    await h.ev(`(() => { const row = document.querySelector('[data-pane=chan]').parentElement; const log = (window.__swipe = []);
        for (const k of ['touchend', 'scroll']) row.addEventListener(k, (e) => log.push([k, e.timeStamp, row.scrollLeft]), { passive: true, capture: true });
        return true; })()`);
    await d.swipe('right');
    await settles({ pane: 'list', path: `/den/${den}` }, 'a swipe right goes to the list, a level up');
    if (d.lifts) {
        // What the row did from the lift to well past its rest: each
        // scroll that took it against the swipe by over half a pixel, and
        // how far it went from its pane again once within a pixel of it.
        await sleep(700);
        const rest = await h.ev(`(() => { const log = window.__swipe; const lift = log.findLast((e) => e[0] === 'touchend'); if (!lift) return null;
            const end = document.querySelector('[data-pane=chan]').parentElement.scrollLeft;
            const after = log.filter((e) => e[0] === 'scroll' && e[1] > lift[1]);
            let back = 0;
            let prev = lift[2];
            for (const e of after) { if ((e[2] - prev) * (end - lift[2]) < -0.5) back++; prev = e[2]; }
            const there = after.findIndex((e) => Math.abs(e[2] - end) <= 1);
            const away = there < 0 ? null : after.slice(there).reduce((m, e) => Math.max(m, Math.abs(e[2] - end)), 0);
            return { from: Math.round(Math.abs(lift[2] - end)), scrolls: after.length, back, away: away === null ? null : Math.round(away * 10) / 10,
                ms: after.length ? Math.round(after[after.length - 1][1] - lift[1]) : 0 }; })()`);
        report(!!rest && rest.from > 20 && rest.scrolls > 3 && rest.back === 0 && rest.away !== null && rest.away <= 1,
            `${d.name}: a finger's swipe, let go in motion ${rest?.from} pixels from the list, slides there by the browser alone, never against the swipe and on the list to stay: ${JSON.stringify(rest)}`);
    }
    await h.snap('around-list');
    await d.swipe('left');
    await settles({ pane: 'chan', path: `/den/${den}/${general}` }, 'a swipe left goes back to the channel');
    if (d.half) {
        // The channel's dim goes by the pane the row is nearest, the
        // finger still down; each pane takes taps as the history has it.
        const AHEAD = `(() => { const p = (n) => document.querySelector('[data-pane=' + n + ']'); return { list: !p('list').inert, chan: !p('chan').inert, dim: !!document.querySelector('[data-pane-dim]'), path: location.pathname }; })()`;
        await d.half('right');
        const out = await waitFor(async () => { const s = await h.ev(AHEAD); return s.dim && s; }, 'the channel dimmed', 3000).catch(() => h.ev(AHEAD));
        report(out.dim && out.chan && !out.list && out.path === `/den/${den}/${general}`,
            `${d.name}: dragged past halfway to the list, the finger still down, the channel dims, the history and the taps still the channel's: ${JSON.stringify(out)}`);
        await d.lift();
        await settles({ pane: 'list', path: `/den/${den}` }, 'and let go there, the row rests on the list');
        await d.half('left');
        const back = await waitFor(async () => { const s = await h.ev(AHEAD); return !s.dim && s; }, 'the channel undimmed', 3000).catch(() => h.ev(AHEAD));
        report(!back.dim && back.list && !back.chan && back.path === `/den/${den}`,
            `${d.name}: dragged past halfway to the channel, it undims before the row rests, the history and the taps still the list's: ${JSON.stringify(back)}`);
        await d.lift();
        await settles({ pane: 'chan', path: `/den/${den}/${general}` }, 'and let go there, the row rests on the channel');
    }
    await d.swipe('left');
    await settles({ pane: 'side', path: `/den/${den}/${general}` }, 'another goes to the members');
    await h.snap('around-members');
    await d.swipe('right');
    await settles({ pane: 'chan' }, 'and a swipe right comes back');
    await d.swipe('right');
    await settles({ pane: 'list' }, 'to the list again');
    await d.tap(inList('random'));
    await settles({ pane: 'chan', path: `/den/${den}/${random}` }, 'a channel tapped in the list opens');
    await d.swipe('right');
    await settles({ pane: 'list' }, 'the list once more');
    await d.tap(`document.querySelector('[data-pane=list] button[aria-label="Settings"]')`);
    await settles({ settings: true, pane: 'list' }, 'the settings open over the list');
    await h.snap('around-settings');
    await d.back();
    await settles({ settings: false, pane: 'list', path: `/den/${den}` }, 'Back closes the settings, and the list stays');
    await d.tap([372, 420]);
    await settles({ pane: 'chan', path: `/den/${den}/${random}` }, "a tap on the channel, dimmed at the list's edge, shows the channel the list had open");
    await d.tap(`document.querySelector('[data-pane=chan] header button[aria-label="Members"]')`);
    await settles({ pane: 'side' }, "the header's people button goes to the members");
    await d.back();
    await settles({ pane: 'chan', path: `/den/${den}/${random}` }, 'Back goes from the members to the channel');
    await d.back();
    await settles({ pane: 'list', path: `/den/${den}` }, 'Back goes from the channel to the list');
    await d.back();
    await settles({ pane: 'list', path: '/', dms: true }, "Back goes from the den's list to the DMs list");
    if (d.out) await d.out();
}

const SHEET = `document.querySelector('[role=dialog][data-sheet]')`;
const NEWEST = `[...document.querySelectorAll('[data-scroller] [data-id]')].at(-1)`;
const SEND = `document.querySelector('button[aria-label="Send"]')`;

// touching walks what a finger does, by what the driver's d does as a
// member would, on the phone layout of ctx's den at general. With a
// finger, d.touch, d.press(x) holds a finger on what the expression x
// names, a long press; d.drag(from, to) drags between two of the page's
// points, a finger or the mouse; d.type(text) types, d.enter() presses
// the keyboard's ↵, and with a mouse d.hover(x) hovers and d.shiftEnter()
// presses Shift and Enter. d.tap and d.back are gettingAround's.
// d.keyboard(text), where given, waits for a phone's keyboard to come up,
// and says whether the composer and the newest message, holding text if
// given, show above it. It opens a message's actions by a long press, or
// the ⋯ with a mouse, and closes their sheet by a swipe down, and by Back;
// opens Forward from it, as a sheet of its own, and forwards to random by
// a tap; writes three lines and sends them; and opens a tip with a tap,
// which the next closes.
export async function touching(h, ctx, d, report) {
    const { den, general, random } = ctx;
    const did = (good, what) => report(good, `${d.name}: ${what}`);
    const sheet = () => h.ev(`(() => { const s = ${SHEET}; if (!s) return null;
        return { label: s.getAttribute('aria-label'), rows: [...s.querySelectorAll('[role=menuitem]')].map((r) => r.textContent.trim()),
            title: s.querySelector('[data-sheet-top]')?.innerText.trim() || '', layers: document.querySelectorAll('[role=dialog]').length }; })()`);
    // A mouse finds the ⋯ by hovering its message first.
    const open = async (row = NEWEST) => {
        if (d.touch) {
            await d.press(row);
        } else {
            await d.hover(row);
            await d.tap(`${row}.querySelector('button[aria-label="Message actions"]')`);
        }
        return waitFor(sheet, 'the sheet', 5000).catch(() => null);
    };
    const closed = () => waitFor(async () => !(await sheet()), 'the sheet gone', 5000).then(() => true, () => false);
    await h.go(`/den/${den}/${general}`);
    await h.wait(COMPOSER, 'the composer');
    await sleep(1500);
    // On a touch screen a channel opens with its message box unfocused, so
    // no keyboard stands over the messages until a tap on the box.
    const focused = await h.ev(`document.activeElement === ${COMPOSER}`);
    did(d.touch ? !focused : focused, d.touch ? `a channel opens with its message box unfocused (${!focused})` : `a channel opens with the focus in its message box (${focused})`);
    // A finger has no ⋯ on a message, its hover bar left out, and a mouse
    // has one on each.
    const dots = await h.ev(`[...document.querySelectorAll('[data-scroller] button[aria-label="Message actions"]')].filter((b) => b.getClientRects().length > 0).length`);
    did(d.touch ? dots === 0 : dots > 0, d.touch ? 'no message shows a ⋯' : 'each message has its ⋯');
    let s = await open();
    did(s?.label === 'Message actions' && s.rows.includes('Reply') && s.rows.includes('Copy message link') && s.title && s.layers === 1,
        `${d.touch ? 'a long press' : 'the ⋯'} opens the message's actions as a sheet, headed by its author and time: ${JSON.stringify(s)}`);
    await h.snap('touch-sheet');
    if (s) {
        const top = await h.ev(`(() => { const r = ${SHEET}.getBoundingClientRect(); return [r.left + r.width / 2, r.top + 12]; })()`);
        await d.drag(top, [top[0], top[1] + 260]);
        did(await closed(), 'a swipe down closes it');
    }
    s = await open();
    if (s) {
        await d.back();
        const gone = await closed();
        const path = await h.ev('location.pathname');
        did(gone && path === `/den/${den}/${general}`, `Back closes it, and the channel stays (${path})`);
    } else {
        did(false, "the sheet didn't open again");
    }
    // The newest may be a poll, which doesn't forward, as an earlier
    // mode's polls leave one; the Android e2e's den has no Bob, and no poll.
    const lastWord = `[...document.querySelectorAll('[data-scroller] [data-id]')].find((r) => r.textContent.includes("Bob's last word"))`;
    s = await open((await h.has(lastWord)) ? lastWord : NEWEST);
    if (s?.rows.includes('Forward')) {
        const FORWARD = `document.querySelector('[role=dialog][data-forward]')`;
        await d.tap(`[...${SHEET}.querySelectorAll('[role=menuitem]')].find((r) => r.textContent.trim() === 'Forward')`);
        const box = await waitFor(() => h.ev(`(() => { const f = ${FORWARD}; if (!f) return null; const r = f.getBoundingClientRect();
            return { foot: Math.abs(r.bottom - innerHeight) <= 2, handle: !!f.querySelector('[data-sheet-top]'), layers: document.querySelectorAll('[role=dialog]').length }; })()`),
        'Forward', 5000).catch(() => null);
        await h.snap('touch-forward');
        const forwarded = () => h.ev(`fetch('/api/dens/${den}/channels/${random}/messages?limit=1').then((r) => r.json()).then((p) => !!p.messages.at(-1)?.forwarded)`);
        let sent = false;
        if (box) {
            await h.ev(typeIn(`${FORWARD}.querySelector('input')`, 'rand'));
            const entry = `${FORWARD}.querySelector('[data-switch$=":text:${random}"]')`;
            await h.wait(entry, 'random in Forward', 5000);
            await d.tap(entry);
            sent = await waitFor(async () => !(await h.has(FORWARD)) && (await forwarded()), 'the forward in random', 15000).then(() => true, () => false);
        }
        did(box?.foot && box.handle && box.layers === 1 && sent,
            `the sheet's Forward opens as a sheet of its own, at the foot, alone: ${JSON.stringify(box)}; a tap on random sends it there (${sent})`);
    } else {
        did(false, `the sheet holds no Forward: ${JSON.stringify(s)}`);
        if (s) await h.escape();
    }

    // Each line starts with a digit, which a phone's keyboard doesn't
    // capitalize at a line's start, as it does a word.
    const stamp = Date.now().toString(36);
    const lines = [`1 ${stamp}`, '2 two', '3 three'];
    const newest = () => h.ev(`fetch('/api/dens/${den}/channels/${general}/messages?limit=1').then((r) => r.json()).then((p) => p.messages.at(-1)?.text || '')`);
    const before = await newest();
    await d.tap(COMPOSER);
    if (d.keyboard) {
        const k = await d.keyboard();
        did(k.ok, `the keyboard comes up, and leaves the composer and the newest message in sight: ${k.said}`);
    }
    if (d.touch) {
        await d.type(lines[0]);
        await d.enter();
        await d.type(lines[1]);
        await d.enter();
        await d.type(lines[2]);
        await sleep(500);
        const box = await h.ev(`${COMPOSER}.value`);
        const kept = (await newest()) === before;
        const button = await h.has(SEND);
        did(box === lines.join('\n') && kept && button, `↵ starts a line: the box holds ${JSON.stringify(box)}, nothing sent (${kept}), and the send button shows (${button})`);
        await d.tap(SEND);
    } else {
        await d.type(lines[0]);
        await d.shiftEnter();
        await d.type(lines[1]);
        await d.shiftEnter();
        await d.type(lines[2]);
        const button = await h.has(SEND);
        did(!button, `a mouse has no send button (${!button}), and Shift+Enter starts a line`);
        await d.enter();
    }
    const sent = await waitFor(async () => (await newest()) === lines.join('\n'), 'the three lines sent', 10000).then(() => true, () => false);
    const after = await h.ev(`({ box: ${COMPOSER}.value, focused: document.activeElement === ${COMPOSER} })`);
    did(sent && after.box === '' && (!d.touch || after.focused),
        `${d.touch ? 'the send button' : 'Enter'} sends the three lines (${sent}), leaving the box empty${d.touch ? `, with the keyboard's focus (${after.focused})` : ''}`);
    if (d.keyboard) {
        const k = await d.keyboard(lines[2]);
        did(k.ok, `with the keyboard up, the message sent shows above the composer: ${k.said}`);
    }
    await h.snap('touch-sent');
    // The keyboard goes, since Back would take it before the page.
    await h.ev('document.activeElement?.blur(), true');
    await sleep(800);

    // A tip opens on a tap within the screen, and the next tap closes it.
    await openSettings(h);
    await settingsTab(h, 'Chat');
    const TIP = `document.querySelector('[role=dialog][aria-label="Settings"] button[aria-label="More about this"]')`;
    const shows = () => h.ev(`(() => { const t = document.getElementById(${TIP}.getAttribute('aria-describedby'));
        if (!t || t.hidden) return null; const r = t.getBoundingClientRect(); return { left: Math.round(r.left), right: Math.round(r.right), vw: document.documentElement.clientWidth }; })()`);
    await d.tap(TIP);
    const tip = await waitFor(shows, 'the tip', 3000).catch(() => null);
    await h.snap('touch-tip');
    await d.tap(`[...document.querySelectorAll('[role=dialog][aria-label="Settings"] h2')].at(-1)`);
    const shut = await waitFor(async () => !(await shows()), 'the tip closed', 3000).then(() => true, () => false);
    did(tip && tip.left >= 0 && tip.right <= tip.vw && shut, `a tap on an i opens its tip within the screen (${JSON.stringify(tip)}), and the next tap closes it (${shut})`);
    await d.back();
}

// VIEWER is the viewer, as the walk reads it: which picture of how many it
// shows, the stage's width and the shown picture's, whether it's zoomed
// past that, and the address under it.
const VIEWER = `(() => {
    const v = [...document.querySelectorAll('[role=dialog]')].find((d) => d.querySelector('[data-stage]'));
    if (!v) return null;
    const stage = v.querySelector('[data-stage]').getBoundingClientRect();
    const shown = v.querySelector('[data-shown]').getBoundingClientRect();
    const count = [...v.querySelectorAll('span')].map((e) => e.textContent.trim()).find((t) => /^\\d+ of \\d+$/.test(t)) || '';
    return { count, stage: [Math.round(stage.left), Math.round(stage.top), Math.round(stage.width), Math.round(stage.height)],
        shown: [Math.round(shown.left), Math.round(shown.top), Math.round(shown.width), Math.round(shown.height)], path: location.pathname };
})()`;

// pages walks the phone layout's pages, by what the driver's
// d does as a member would; d.tap, d.back and d.drag are gettingAround's
// and touching's, d.double(x) taps twice quickly, or clicks, on what x
// names, d.pinch(at, from, to), where given, spreads two fingers about the
// point at from a gap of from to to, and d.wheel(at, dy), where given,
// turns the wheel there. The settings open as a list of their sections,
// each a page, which Back leaves for the list, and Back leaves the list,
// closing them; Notifications holds the notifications and the
// sounds; where d.phone says, Voice holds no keyboard
// shortcuts and the list no Screen share, which a browser's hold. Manage
// goes the same way. The viewer, on a message's two photos, moves to the second by a
// swipe, zooms by a double tap, and by two fingers or the wheel, and Back
// closes it; and a dialog, as a sheet, closes by a swipe down its top.
export async function pages(h, ctx, d, report) {
    const { den, general } = ctx;
    const did = (good, what) => report(good, `${d.name}: ${what}`);
    const frame = (f) => `document.querySelector(${JSON.stringify(f)})`;
    const state = (f) => h.ev(`(() => { const s = ${frame(f)}; if (!s) return { open: false, path: location.pathname };
        return { open: true, path: location.pathname, title: s.querySelector('h2')?.textContent.trim(), rows: [...s.querySelectorAll('[data-section]')].map((b) => b.textContent.trim()),
            page: !!s.querySelector('[data-panel]'),
            cards: [...s.querySelectorAll('[data-panel] .card-title')].map((t) => [...t.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join('').trim()) }; })()`);
    const until = (f, test, what) => waitFor(async () => { const s = await state(f); return test(s) && s; }, what, 6000).catch(() => null);
    // walk opens each section of a list from it, or those only names, and
    // Back from each, then from the list to path.
    const walk = async (f, name, title, check, { only, path = '/' } = {}) => {
        const list = await until(f, (s) => s.open && s.rows.length, `${name}'s list`);
        did(!!list && !list.page, `${name}, opened, list their sections: ${JSON.stringify(list?.rows)}`);
        for (const row of (list?.rows || []).filter((r) => !only || only.includes(r))) {
            await d.tap(`[...document.querySelectorAll('${f} [data-section]')].find((b) => b.textContent.trim() === ${JSON.stringify(row)})`);
            const page = await until(f, (s) => s.page, `${row}'s page`);
            did(!!page && (title === null || page.title === (title || row)), `${row} opens as a page with ← back (${page?.title})`);
            if (page) await check?.(row, page);
            await d.back();
            const back = await until(f, (s) => s.open && !s.page && s.rows.length, 'the list again');
            did(!!back, `Back goes from ${row} to the list`);
        }
        await d.back();
        const closed = await until(f, (s) => !s.open, `${name} closed`);
        did(!!closed && closed.path.startsWith(path), `Back from the list closes ${name} (${closed?.path})`);
    };

    await h.go('/');
    await openDMs(h.b, den, (x) => d.tap(x));
    await h.wait(DMS_COG, "the DMs list's cog");
    await d.tap(DMS_COG);
    const listed = await until(SETTINGS_FRAME, (s) => s.open && s.rows.length, "the settings' list");
    did(!!listed && listed.rows.includes('Screen share') === !d.phone && (d.phone || listed.rows.indexOf('Screen share') === listed.rows.indexOf('Voice') + 1), d.phone
        ? `the phone's settings list no Screen share (${listed?.rows.join(', ')})`
        : `a browser's settings list Screen share after Voice (${listed?.rows.join(', ')})`);
    await walk(SETTINGS_FRAME, 'the settings', '', async (row, page) => {
        if (row === 'Notifications') {
            const shown = await until(SETTINGS_FRAME, (s) => s.cards.includes('Sounds'), 'the sounds card');
            did(shown?.cards.join() === 'Notifications,Sounds', `Notifications holds the notifications and the sounds (${shown?.cards.join(', ')})`);
            return;
        }
        if (row === 'Screen share') {
            did(page.cards.join() === 'Screen share', `Screen share holds its card alone (${page.cards.join(', ')})`);
            return;
        }
        if (row !== 'Voice') return;
        const keys = page.cards.includes('Keyboard shortcuts');
        const share = page.cards.includes('Screen share');
        did(!share && (d.phone ? !keys : keys), d.phone
            ? `the phone's Voice holds no keyboard shortcuts or screen share (${page.cards.join(', ')})`
            : `a browser's Voice holds the keyboard shortcuts and no screen share (${page.cards.join(', ')})`);
    });
    await openManage(h.b, den, '', (x) => d.tap(x));
    // Each section's page is headed by its name, in Manage as in the
    // settings.
    await walk(MANAGE_FRAME, 'Manage', '');
    // On a den's page, the settings list the member's own sections of it
    // first, each a page of its own.
    const yours = ['Devices', 'Password and recovery', 'Your code', 'Your files', 'Blocked', 'Leave den'];
    await h.go(`/den/${den}`);
    await h.wait(`document.querySelector('[data-pane=list] button[aria-label="Settings"]')`, "the den's cog");
    await d.tap(`document.querySelector('[data-pane=list] button[aria-label="Settings"]')`);
    const den$ = await until(SETTINGS_FRAME, (s) => s.open && s.rows.includes('Devices'), "the den's settings");
    did(JSON.stringify(den$?.rows.slice(0, 5)) === JSON.stringify(yours.slice(0, 5)) && den$?.rows.at(-1) === 'Leave den',
        `on the den's page the settings list its sections first, and Leave den last: ${JSON.stringify(den$?.rows)}`);
    await walk(SETTINGS_FRAME, "the den's settings", '', null, { only: yours, path: `/den/${den}` });

    await h.go(`/den/${den}/${general}`);
    await h.wait(COMPOSER, 'the composer');
    await sleep(1200);
    const photos = `[...document.querySelectorAll('[data-scroller] [data-id]')].reverse().find((m) => m.querySelectorAll('button[aria-label^="Open "]').length >= 2)`;
    await d.tap(`${photos}.querySelector('button[aria-label^="Open "]')`);
    let v = await waitFor(() => h.ev(VIEWER), 'the viewer', 6000).catch(() => null);
    did(v?.count === '1 of 2' && v.shown[2] <= v.stage[2] + 1 && v.stage[2] >= 389, `the viewer opens full screen on the message's first photo, its width the screen's: ${JSON.stringify(v)}`);
    await h.snap('pages-viewer');
    if (v) {
        const y = v.stage[1] + v.stage[3] / 2;
        await d.drag([330, y], [60, y]);
        v = await waitFor(async () => { const n = await h.ev(VIEWER); return n?.count === '2 of 2' && n; }, 'the second photo', 4000).catch(async () => h.ev(VIEWER));
        did(v?.count === '2 of 2', `a swipe to the left moves to the second photo (${v?.count})`);
        const fit = v.shown[2];
        const middle = `[${v.shown[0] + v.shown[2] / 2}, ${v.shown[1] + v.shown[3] / 2}]`;
        const zoomed = async (what) => {
            const z = await waitFor(async () => { const n = await h.ev(VIEWER); return n && n.shown[2] > fit * 1.5 && n; }, what, 3000).catch(async () => h.ev(VIEWER));
            return { ok: !!z && z.shown[2] > fit * 1.5, z };
        };
        await d.double(JSON.parse(middle));
        let z = await zoomed('a double tap\'s zoom');
        did(z.ok, `${d.touch ? 'a double tap' : 'a double click'} zooms it: ${fit} pixels wide to ${z.z?.shown[2]}`);
        await h.snap('pages-zoomed');
        await d.double(JSON.parse(middle));
        const out = await waitFor(async () => { const n = await h.ev(VIEWER); return n && Math.abs(n.shown[2] - fit) < 2 && n; }, 'fitted again', 3000).catch(() => null);
        did(!!out, `and another fits it again (${out?.shown[2]})`);
        if (d.pinch) {
            await d.pinch(JSON.parse(middle), 60, 240);
            z = await zoomed('a pinch\'s zoom');
            did(z.ok, `two fingers spread zoom it: ${fit} pixels wide to ${z.z?.shown[2]}`);
        } else if (d.wheel) {
            // A turn zooms at most half again, however far it goes.
            await d.wheel(JSON.parse(middle), -400);
            await d.wheel(JSON.parse(middle), -400);
            z = await zoomed('the wheel\'s zoom');
            did(z.ok, `the wheel zooms it: ${fit} pixels wide to ${z.z?.shown[2]}`);
        }
        await d.back();
        const gone = await waitFor(async () => !(await h.ev(VIEWER)), 'the viewer closed', 4000).then(() => true, () => false);
        const path = await h.ev('location.pathname');
        did(gone && path === `/den/${den}/${general}`, `Back closes the viewer, and the channel stays (${path})`);
    }

    // The writing guide, a dialog from the + sheet's last row, is a sheet,
    // which a swipe down its top closes.
    await d.tap(`document.querySelector('button[aria-label="Add to this message"]')`);
    await waitFor(() => h.ev(`!!document.querySelector('[data-menu-item="help"]')`), 'the + sheet', 4000);
    await sleep(400);
    await d.tap(`document.querySelector('[data-menu-item="help"]')`);
    const sheet = await waitFor(() => h.ev(`(() => { const s = document.querySelector('[role=dialog][aria-label="Formatting help"]'); if (!s) return null;
        const r = s.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.bottom), innerHeight]; })()`), 'the guide', 4000).catch(() => null);
    did(!!sheet && sheet[0] === 0 && sheet[2] >= 389 && sheet[3] >= sheet[4] - 1, `the writing guide opens as a sheet from the screen's foot: ${JSON.stringify(sheet)}`);
    if (sheet) {
        await d.drag([sheet[2] / 2, sheet[1] + 14], [sheet[2] / 2, sheet[1] + 14 + 0.6 * (sheet[3] - sheet[1])]);
        const shut = await waitFor(async () => !(await h.has(`document.querySelector('[role=dialog][aria-label="Formatting help"]')`)), 'the guide closed', 4000).then(() => true, () => false);
        did(shut, 'a swipe down its top closes it');
    }
}

// EMOJI_SHEET is the emoji picker as a sheet.
const EMOJI_SHEET = `document.querySelector('[data-sheet][aria-label="Emoji"]')`;

// emojiPicking walks the emoji picker on the phone layout, by what the driver's d
// does as a member would: the composer's smiley opens the emoji picker as
// a sheet from the screen's foot, whose search and buttons stay at its top
// as the emoji scroll, a group's button going to its emoji, and a tap on
// one puts it in at the caret and closes the sheet; and typing :par and
// @al lists what completes them above the box, which a tap puts in.
export async function emojiPicking(h, ctx, d, report) {
    const { den, general } = ctx;
    const did = (good, what) => report(good, `${d.name}: ${what}`);
    await h.go(`/den/${den}/${general}`);
    await h.wait(COMPOSER, 'the composer');
    await sleep(1000);
    await d.tap(`document.querySelector('button[data-emoji-button]')`);
    const sheet = await waitFor(() => h.ev(`(() => { const s = ${EMOJI_SHEET}; if (!s || s.querySelectorAll('[data-emoji-tile]').length < 1000) return null;
        const r = s.getBoundingClientRect();
        return { bottom: Math.round(r.bottom), vh: innerHeight, tiles: s.querySelectorAll('[data-emoji-tile]').length,
            search: !!s.querySelector('input[type=search]'), first: s.querySelector('[data-section]')?.getAttribute('aria-label') }; })()`),
    'the emoji sheet', 8000).catch(() => null);
    did(sheet && Math.abs(sheet.bottom - sheet.vh) <= 1 && sheet.search, `the smiley opens the picker as a sheet from the screen's foot: ${JSON.stringify(sheet)}`);
    await h.snap('emoji-sheet');
    // Scrolled, its search stays at its top.
    const kept = await h.ev(`(() => { const s = ${EMOJI_SHEET}; s.scrollTop += 1500;
        return { scrolled: s.scrollTop > 0, top: Math.round(s.querySelector('[data-sheet-top]').getBoundingClientRect().top - s.getBoundingClientRect().top) }; })()`);
    await h.snap('emoji-sheet-scrolled');
    did(kept.scrolled && Math.abs(kept.top) <= 1, `scrolled, its search stays at its top: ${JSON.stringify(kept)}`);
    // A group's button goes to its emoji, under the sheet's top.
    await d.tap(`${EMOJI_SHEET}.querySelector('button[aria-label="Flags"]')`);
    const flags = await h.ev(`(() => { const s = ${EMOJI_SHEET};
        return Math.round(s.querySelector('[data-section=g8]').getBoundingClientRect().top - s.querySelector('[data-sheet-top]').getBoundingClientRect().bottom); })()`);
    did(Math.abs(flags) <= 2, `Flags' button goes to the flags, just under the sheet's top: ${flags}`);
    // A tap on an emoji puts it in and closes the sheet.
    await h.ev(`${EMOJI_SHEET}.scrollTop = 0, true`);
    await sleep(300);
    await d.tap(`${EMOJI_SHEET}.querySelector('[data-emoji-tile=":party:"]')`);
    const put = await waitFor(async () => ((await h.has(EMOJI_SHEET)) ? null : h.ev(`({ box: ${COMPOSER}.value, focused: document.activeElement === ${COMPOSER} })`)),
        'the sheet closed', 5000).catch(() => null);
    did(put?.box === ':party:' && put.focused, `a tap on :party: puts it in and closes the sheet, the box keeping the focus: ${JSON.stringify(put)}`);
    // Typing a name, and a mention, lists what completes it above the box.
    await h.ev(`${COMPOSER}.focus(), true`);
    await d.type(' hi :par');
    const list = await waitFor(() => h.ev(`(() => { const l = document.querySelector('[data-completions]'); if (!l) return null;
        const r = l.getBoundingClientRect(), b = ${COMPOSER}.getBoundingClientRect();
        return { items: [...l.querySelectorAll('[data-completion]')].map((x) => x.dataset.completion), above: r.bottom <= b.top + 1,
            left: Math.round(r.left), right: Math.round(r.right), vw: document.documentElement.clientWidth,
            rowH: Math.round(l.querySelector('[data-completion]').getBoundingClientRect().height) }; })()`), 'the completions', 5000).catch(() => null);
    await h.snap('emoji-completion');
    did(list?.items[0] === ':party:' && list.above && list.left >= 0 && list.right <= list.vw && (!d.touch || list.rowH >= 44),
        `:par lists :party: above the box, within the screen${d.touch ? ', in rows a finger fits' : ''}: ${JSON.stringify(list)}`);
    await d.tap(`document.querySelector('[data-completion=":party:"]')`);
    await d.type('@al');
    const member = await waitFor(() => h.has(`document.querySelector('[data-completion="@alice"]')`), "alice's completion", 5000).catch(() => false);
    await d.tap(`document.querySelector('[data-completion="@alice"]')`);
    const box = await h.ev(`${COMPOSER}.value`);
    did(member && box === ':party: hi :party: @alice ', `a tap puts in each, :party: and @alice, with a space: ${JSON.stringify(box)}`);
    // The box empties again, and its keyboard goes.
    await h.ev(`(() => { const el = ${COMPOSER}; Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(el, '');
        el.dispatchEvent(new Event('input', { bubbles: true })); el.blur(); return true; })()`);
    await sleep(500);
}

// QUICK_ROW is the quick reactions atop a message's sheet, and
// REACT_SHEET the picker's sheet to react.
const QUICK_ROW = `document.querySelector('[data-sheet] [data-quick-reactions]')`;
const REACT_SHEET = `document.querySelector('[data-sheet][aria-label="Add a reaction"]')`;

// quickReacting has the member react from a message's sheet at 390 pixels:
// its quick reactions at its top, ahead of its actions, a tap on
// one reacting, the sheet closing, and the message's chip marked as theirs;
// a long press on the chip keeping its card open as a sheet, or with a
// mouse the pointer showing it beside the chip, which says who; a tap
// on it taking it back; and the sheet's + opening the picker as a sheet,
// whose tap reacts too. With a mouse the ⋯ opens the sheet. at names the
// message, the newest unless given; with keep, the quick reaction stays,
// for another's page to see, and the rest is left out. It returns the
// chip the quick reaction made.
export async function quickReacting(h, ctx, d, report, { at, keep } = {}) {
    const { den, general } = ctx;
    const did = (good, what) => report(good, `${d.name}: ${what}`);
    const target = at ? `document.querySelector('[data-scroller] [data-id="${at}"]')` : NEWEST;
    const chips = `[...(${target})?.querySelectorAll('[data-reaction]') || []].map((c) => ({ key: c.dataset.reaction,
        count: Number(c.dataset.count), mine: c.getAttribute('aria-pressed') === 'true' }))`;
    await h.go(`/den/${den}/${general}`);
    await h.wait(COMPOSER, 'the composer');
    await h.wait(target, 'the message to react to');
    await sleep(1000);
    const open = async () => {
        if (d.touch) {
            await d.press(target);
        } else {
            await d.hover(target);
            await d.tap(`${target}.querySelector('button[aria-label="Message actions"]')`);
        }
        return waitFor(() => h.has(QUICK_ROW), 'the quick reactions', 5000).then(() => true, () => false);
    };
    did(await open(), `${d.touch ? 'a long press' : 'the ⋯'} opens the message's sheet with its quick reactions`);
    const row = await h.ev(`(() => { const q = ${QUICK_ROW}; const s = q.closest('[data-sheet]');
        const rows = [...s.querySelectorAll('[role=menuitem]')].filter((i) => !q.contains(i));
        return { quick: [...q.querySelectorAll('[data-quick-reaction]')].map((b) => b.dataset.quickReaction), more: !!q.querySelector('[data-more-reactions]'),
            above: rows.length > 0 && q.getBoundingClientRect().bottom <= rows[0].getBoundingClientRect().top + 1,
            sizes: [...q.querySelectorAll('button')].map((b) => { const r = b.getBoundingClientRect(); return Math.round(Math.min(r.width, r.height)); }) }; })()`);
    did(row.quick.length === 6 && row.more && row.above && row.sizes.every((n) => n >= 44),
        `six quick reactions and a + at the sheet's top, ahead of its actions, each 44 pixels or more: ${JSON.stringify(row)}`);
    await h.snap('reactions-sheet');
    // One the member hasn't reacted with here, as a run before may have.
    const before = await h.ev(chips);
    const quick = `${QUICK_ROW}.querySelector('[data-quick-reaction][aria-pressed="false"]')`;
    const emoji = await h.ev(`${quick}.dataset.quickReaction`);
    await d.tap(quick);
    const made = await waitFor(async () => {
        const now = await h.ev(chips);
        const fresh = now.find((x) => x.mine && !before.some((b) => b.key === x.key && b.mine));
        return fresh && !(await h.has(SHEET)) ? fresh : null;
    }, 'the quick reaction on the message', 8000).catch(() => null);
    did(!!made, `a tap on ${emoji} reacts, the sheet closing, and the message's chip is theirs: ${JSON.stringify(made)}`);
    await h.snap('reactions-chip');
    if (!made) return null;
    const chip = `${target}.querySelector('[data-reaction="${made.key}"]')`;
    if (d.touch) await d.press(chip);
    else await d.hover(chip);
    // The chip's card: its emoji large, its name, and who reacted, You
    // first; kept open by the long press, as a sheet, and under a mouse's
    // pointer beside the chip.
    const CARD = `document.querySelector('[data-reaction-card="${made.key}"]')`;
    // A sheet slides up: the card is read once it's whole on the screen,
    // or as it is when the wait ends. A phone's screen may be a fraction
    // of a pixel wider than the page's whole pixels.
    const read = () => h.ev(`(() => { const k = ${CARD}; if (!k?.querySelector('[data-card-name]')) return null; const r = k.getBoundingClientRect();
        return { who: [...k.querySelectorAll('[data-card-who] li:not([data-card-more])')].map((li) => li.textContent.trim()), name: k.querySelector('[data-card-name]').textContent.trim(),
            emoji: k.querySelector('[data-card-emoji]').textContent.trim() || k.querySelector('[data-card-emoji] img')?.alt || '', kept: k.hasAttribute('data-kept'), sheet: !!k.closest('[data-sheet]'),
            within: r.left >= -1 && r.top >= -1 && r.right <= document.documentElement.clientWidth + 1 && r.bottom <= innerHeight + 1 }; })()`);
    const card = await waitFor(async () => { const c = await read(); return c?.within ? c : null; }, "the chip's card", 5000).catch(read).catch(() => null);
    const held = (await h.ev(chips)).some((x) => x.key === made.key && x.mine);
    did(!!card && card.who[0] === 'You' && !!card.name && !!card.emoji && card.within && card.kept === !!d.touch && card.sheet === !!d.touch && held,
        `${d.touch ? 'a long press on the chip keeps its card open, a sheet' : "the pointer on the chip shows its card beside it"}, the emoji large over its name and who reacted, and leaves the reaction: ${JSON.stringify(card)}`);
    await h.snap('reactions-tip');
    if (d.touch) {
        // The sheet covers the chip: Back closes it.
        await d.back();
        const closed = await waitFor(async () => !(await h.has(CARD)) && !(await h.has(SHEET)), "the card's sheet closed", 5000).then(() => true, () => false);
        did(closed, "Back closes the card's sheet");
    }
    if (keep) return made;
    await d.tap(chip);
    const gone = await waitFor(async () => !(await h.ev(chips)).some((x) => x.key === made.key && x.mine), 'the reaction taken back', 8000)
        .then(() => true, () => false);
    did(gone, 'a tap on the chip takes it back');
    // The sheet's + opens the picker as a sheet, whose tap reacts.
    if (!(await open())) return made;
    await d.tap(`${QUICK_ROW}.querySelector('[data-more-reactions]')`);
    const tile = `${REACT_SHEET}?.querySelector('[data-section=g0] [data-emoji-tile]')`;
    const sheet = await waitFor(() => h.has(tile), 'the picker as a sheet', 8000).then(() => true, () => false);
    await h.snap('reactions-picker');
    const picked = sheet ? await h.ev(`${tile}.dataset.emojiTile`) : '';
    if (sheet) await d.tap(tile);
    const added = await waitFor(async () => !(await h.has(REACT_SHEET)) && (await h.ev(chips)).find((x) => x.key === `u:${picked}` && x.mine), 'the pick', 8000)
        .catch(() => null);
    did(sheet && !!added, `the sheet's + opens the picker as a sheet, and a tap on ${picked} reacts: ${JSON.stringify(added)}`);
    if (added) {
        await d.tap(`${target}.querySelector('[data-reaction="u:${picked}"]')`);
        await waitFor(async () => !(await h.ev(chips)).some((x) => x.key === `u:${picked}` && x.mine), 'the pick taken back', 8000).catch(() => {});
    }
    return made;
}

// polling is a poll on the phone layout: the composer's + as a
// sheet, whose Poll opens the poll's editor above the box, two choices
// written and who voted for what always shown, and the question sent;
// then a tap on a choice's row and on Vote votes, and a tap on its count
// says who voted for it.
const POLL_BOX = `document.querySelector('textarea[placeholder="Ask your question"]')`;
const POLL_EDITOR = `document.querySelector('[data-poll-editor]')`;
export async function polling(h, ctx, d, report) {
    const { den, general } = ctx;
    const did = (good, what) => report(good, `${d.name}: ${what}`);
    await h.go(`/den/${den}/${general}`);
    await h.wait(COMPOSER, 'the composer');
    await d.tap(`document.querySelector('button[aria-label="Add to this message"]')`);
    const item = `[...document.querySelectorAll('[data-sheet] [role=menuitem]')].find((x) => x.textContent.trim() === 'Poll')`;
    const sheet = await waitFor(() => h.has(item), "the +'s sheet with Poll", 5000).then(() => true, () => false);
    await h.snap('poll-add');
    did(sheet, "the composer's + opens as a sheet, with Poll");
    if (!sheet) return;
    await d.tap(item);
    const editor = await waitFor(async () => (await h.has(POLL_EDITOR)) && !(await h.has(SHEET)), 'the poll editor', 5000).then(() => true, () => false);
    did(editor, "its Poll opens the poll's editor above the box, the sheet closing");
    if (!editor) return;
    await d.tap(`${POLL_EDITOR}.querySelector('[data-choice-input="0"]')`);
    await d.type('Yes');
    await d.tap(`${POLL_EDITOR}.querySelector('[data-choice-input="1"]')`);
    await d.type('No');
    await h.ev(`(() => { const el = [...${POLL_EDITOR}.querySelectorAll('label')].find((l) => l.firstElementChild?.textContent === 'Anonymous voting')
        .querySelector('select'); el.value = 'always'; el.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
    await h.snap('poll-editor', { scroll: `${POLL_EDITOR}.parentElement` });
    const question = `A poll from ${d.name}?`;
    await d.tap(POLL_BOX);
    await d.type(question);
    if (d.touch) await d.tap(SEND);
    else await d.enter();
    const target = `[...document.querySelectorAll('[data-scroller] [data-id]')].filter((r) => r.querySelector('[data-poll]')).at(-1)`;
    const posted = await waitFor(async () => (await h.has(target)) && (await h.ev(`${target}.textContent.includes(${JSON.stringify(question)})`)) &&
        !(await h.has(POLL_EDITOR)), 'the poll sent', 10000).then(() => true, () => false);
    did(posted, `the poll goes with its question, which shows above it, and the editor goes`);
    if (!posted) return;
    await h.snap('poll');
    await d.tap(`${target}.querySelector('[data-choice="0"] label')`);
    await d.tap(`[...${target}.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Vote')`);
    const voted = await waitFor(() => h.has(`${target}.querySelector('[data-choice="0"][data-mine][data-count="1"]')`), 'the vote', 10000)
        .then(() => true, () => false);
    did(voted, 'a tap on a choice and one on Vote vote, and the totals show, the vote marked');
    await h.snap('poll-voted');
    if (!voted) return;
    const count = `${target}.querySelector('[data-choice="0"] [data-voters]')`;
    await d.tap(count);
    const tip = await waitFor(() => h.ev(`(() => { const t = ${count}?.parentElement.querySelector('[role=tooltip]'); return t && !t.hidden ? t.textContent : ''; })()`),
        "the count's tip", 5000).catch(() => '');
    did(tip === 'You', `a tap on the count says who voted for it: ${JSON.stringify(tip)}`);
    await h.snap('poll-tip');
    await h.escape();
}

// compact walks Appearance's Density and spoilers: Compact
// picked by a tap, in Appearance's Messages, a channel's messages a line each, every one named and
// none with a picture, a long press opening a message's sheet there too;
// then a photo bob sent as a spoiler in random, covered, and shown by a tap;
// and Default picked again, for whatever comes after.
export async function compact(h, ctx, d, report) {
    const { den, general, random } = ctx;
    const did = (good, what) => report(good, `${d.name}: ${what}`);
    const pick = async (choice) => {
        await h.go('/');
        await settingsTab(h, 'Appearance');
        await h.ev(`(document.querySelector('[data-foot-tab=editor]')?.click(), true)`);
        await d.tap(`document.querySelector('[data-pane-tab=messages]')`);
        await d.tap(`document.querySelector('[data-density] input[aria-label=${JSON.stringify(choice)}]')`);
        return h.ev(`localStorage.getItem('DENS_DENSITY')`);
    };
    const picked = await pick('Compact');
    await h.snap('settings-compact');
    did(picked === 'compact', `a tap on Compact picks it, which the browser keeps: ${picked}`);
    await h.go(`/den/${den}/${general}`);
    await h.wait(COMPOSER, 'the composer');
    const ROWS = `[...document.querySelectorAll('[data-scroller] [data-id]')]`;
    const lines = await h.ev(`JSON.stringify({ rows: ${ROWS}.length, lines: ${ROWS}.filter((r) => 'line' in r.dataset).length,
        named: ${ROWS}.filter((r) => r.querySelector('.float-left button')).length,
        pictures: ${ROWS}.filter((r) => r.querySelector('[aria-label$="s profile"]')).length })`);
    const c = JSON.parse(lines);
    did(c.rows > 5 && c.lines === c.rows && c.named === c.rows && c.pictures === 0, `Compact shows each message as a named line, with no picture: ${lines}`);
    await h.snap('compact-channel', { scroll: SCROLLER, up: true, max: 3 });
    if (d.touch) {
        const last = `${ROWS}.at(-1)`;
        await d.press(last);
        const sheet = await waitFor(() => h.has(SHEET), "the message's sheet", 5000).then(() => true, () => false);
        await h.snap('compact-sheet');
        did(sheet, "a long press on a line opens the message's sheet");
        await h.escape();
    }
    await h.go(`/den/${den}/${random}`);
    const COVER = `document.querySelector('[data-scroller] [data-spoiler]')`;
    const covered = await waitFor(() => h.has(COVER), 'the spoiler covered', 10000).then(() => true, () => false);
    await h.snap('spoiler-covered');
    did(covered, 'a photo sent as a spoiler shows covered');
    if (covered) {
        await d.tap(COVER);
        const shown = await waitFor(async () => !(await h.has(COVER)) && (await h.has(`document.querySelector('[data-scroller] button[aria-label="Open plot-twist.jpg"]')`)),
            'the spoiler shown', 5000).then(() => true, () => false);
        await h.snap('spoiler-shown');
        did(shown, 'a tap on its cover shows it');
    }
    const back = await pick('Default');
    await h.escape();
    did(back === 'default', `a tap on Default picks it again: ${back}`);
}

// noting is the member's notes at 390 pixels: their row at the top
// of the DMs list, opened by a tap, their header with nothing
// beside it, and a note written and sent, by the send button with a finger
// and Enter with a mouse, which nothing marks unread; and the notes opened
// again from the member's own profile card, which a tap on their name in
// a channel's members opens.
export async function noting(h, ctx, d, report) {
    const { den, general } = ctx;
    const did = (good, what) => report(good, `${d.name}: ${what}`);
    const NOTES = `document.querySelector('textarea[placeholder="Write a note"]')`;
    const ROW = `document.querySelector('[data-pane=list] [data-notes-row="${den}"] button')`;
    // What marks something unread from here: the row, the rail's DMs slot
    // and the den's tile.
    const marks = () => h.ev(`JSON.stringify([!!document.querySelector('[data-notes-row] [data-unread]'), document.querySelector('[data-rail-dms] [data-rail-count]')?.textContent || '',
        !!${TILE(den)}?.querySelector('[data-rail-unread], [data-rail-mentions]')])`);
    // The den's list, at its own address on the phone layout, and from its
    // rail the DMs list.
    await h.go(`/den/${den}`);
    await openDMs(h.b, den, (x) => d.tap(x));
    await h.wait(ROW, "the notes' row");
    await h.snap('notes-list');
    did(await h.has(`document.querySelector('[data-pane=list] nav[aria-label="Direct messages"] li')?.hasAttribute('data-notes-row')`),
        "the notes are the first row of the DMs list");
    const before = await marks();
    await openNotes(h.b, den, (x) => d.tap(x));
    const opened = await waitFor(() => h.has(`${NOTES} && document.querySelector('[data-notes-header]')`), 'the notes', 10000).then(() => true, () => false);
    did(opened, "a tap on the notes' row opens them");
    if (!opened) return;
    const side = await h.has(`document.querySelector('[data-pane=chan] header button[aria-label="Members"], [data-pane=chan] header button[aria-label="Profile"]')`);
    did(!side, 'the notes have no members beside them to open');
    const line = `9 ${Date.now().toString(36)}`;
    const notes = await h.ev(`fetch('/api/dens/${den}/state').then((r) => r.json()).then((v) => v.channels.find((c) => c.kind === 'notes')?.id || '')`);
    const newest = () => h.ev(`fetch('/api/dens/${den}/channels/${notes}/messages?limit=1').then((r) => r.json()).then((p) => p.messages.at(-1)?.text || '')`);
    await d.tap(NOTES);
    await d.type(line);
    if (d.touch) await d.tap(SEND);
    else await d.enter();
    const sent = await waitFor(async () => (await newest()) === line, 'the note sent', 10000).then(() => true, () => false);
    did(sent, `${d.touch ? 'the send button' : 'Enter'} sends a note`);
    await h.ev(`${NOTES}.blur(), true`);
    await h.snap('notes', { scroll: SCROLLER, up: true, max: 2 });
    const after = await marks();
    did(after === before && !JSON.parse(after)[0], `nothing marks the note unread: the row, the DMs slot's count and the den's tile were ${before}, and are ${after}`);
    await h.go(`/den/${den}/${general}`);
    await h.wait(COMPOSER, 'the composer');
    await d.tap(`document.querySelector('[data-pane=chan] header button[aria-label="Members"]')`);
    const me = await h.ev(`fetch('/api/dens/${den}/state').then((r) => r.json()).then((v) => v.me.display_name)`);
    const mine = h.withText('[data-pane=side] nav[aria-label="Members"] button', me);
    await h.wait(mine, 'the member list');
    await sleep(600);
    await d.tap(mine);
    const card = await waitFor(() => h.has(`document.querySelector('[data-own-notes]')`), "Notes on the member's own profile card", 10000).then(() => true, () => false);
    await h.snap('notes-card');
    did(card, "the member's own profile card offers Notes");
    if (!card) return;
    await d.tap(`document.querySelector('[data-own-notes]')`);
    const again = await waitFor(() => h.has(`${NOTES} && !document.querySelector('[role=dialog]')`), 'the notes again', 10000).then(() => true, () => false);
    did(again, "a tap on Notes on the profile card opens the notes");
}


// setValue sets a field's value as typing would, for Preact to hear.
const setValue = (field, value) => `(() => { const el = ${field}; const set = Object.getOwnPropertyDescriptor(el.constructor.prototype, 'value').set;
    set.call(el, ${JSON.stringify(value)}); el.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`;

// reviewScreens are the screens memberScreens lacks, for a review of the
// page, reached by script at any width: the emoji picker and
// completion, a reaction made and the picker to react, the composer's poll
// and a poll sent and voted on, the notes, the events, a message's and a
// member's right-click menus where ctx.right clicks so, the member's own
// card, a channel in Compact, and a spoiler.
export async function reviewScreens(h, ctx) {
    const { den, general, random } = ctx;
    const channel = async () => {
        await h.go(`/den/${den}/${general}`);
        await h.wait(COMPOSER, 'the composer');
        await sleep(1200);
    };
    await h.step('emoji-picker', async () => {
        await channel();
        await h.click(`document.querySelector('button[data-emoji-button]')`, "the composer's smiley");
        await h.wait(`document.querySelectorAll('[data-emoji-tile]').length > 1000`, 'the emoji');
        await h.snap('emoji-picker');
        await h.escape();
    });
    await h.step('complete', async () => {
        await channel();
        await h.ev(`${COMPOSER}.focus(), true`);
        await h.ev(setValue(COMPOSER, ':par'));
        await sleep(600);
        await h.snap('complete-emoji');
        await h.ev(setValue(COMPOSER, '@al'));
        await sleep(600);
        await h.snap('complete-member');
        await h.ev(setValue(COMPOSER, ''));
    });
    await h.step('react', async () => {
        await channel();
        const row = `[...document.querySelectorAll('[data-scroller] [data-id]')].find((r) => r.textContent.includes('hi all'))`;
        await h.ev(`${row}.scrollIntoView({ block: 'center' }), true`);
        await h.click(`${row}.querySelector('button[aria-label="Message actions"]')`, 'a ⋯');
        const had = await h.has(`${row}.querySelector('[data-reaction]')`);
        if (await h.has(QUICK_ROW)) {
            await h.snap('reactions-sheet');
            if (had) await h.escape();
            else await h.click(`${QUICK_ROW}.querySelector('[data-quick-reaction]')`, 'a quick reaction');
        } else {
            await h.click(`[...document.querySelectorAll('[role=menuitem]')].find((b) => b.textContent.trim() === 'Add reaction')`, 'Add reaction');
            await h.wait(`document.querySelectorAll('[data-emoji-tile]').length > 1000`, 'the picker');
            await h.snap('reaction-picker');
            if (had) await h.escape();
            else await h.click(`document.querySelector('[data-emoji-tile]')`, 'an emoji');
        }
        await h.wait(`${row}.querySelector('[data-reaction]')`, 'the chip');
        await h.ev(`${row}.scrollIntoView({ block: 'center' }), true`);
        await h.snap('reaction-chips');
    });
    await h.step('poll', async () => {
        await channel();
        await h.click(h.label('Add to this message'));
        await h.click(`[...document.querySelectorAll('[role=menuitem]')].find((x) => x.textContent.trim() === 'Poll')`, 'Poll');
        await h.wait(POLL_EDITOR, "the poll's editor");
        await h.snap('poll-editor-empty');
        await h.ev(setValue(`${POLL_EDITOR}.querySelector('[data-choice-input="0"]')`, 'Friday'));
        await h.ev(setValue(`${POLL_EDITOR}.querySelector('[data-choice-input="1"]')`, 'Saturday, after lunch'));
        await h.ev(setValue(POLL_BOX, 'Which day for the lake?'));
        await h.snap('poll-editor', { scroll: `${POLL_EDITOR}.parentElement`, max: 2 });
        if (await h.has(SEND)) {
            await h.click(SEND, 'Send');
        } else {
            await h.ev(`${POLL_BOX}.focus(), true`);
            await h.b.key('Enter');
        }
        const target = `[...document.querySelectorAll('[data-scroller] [data-id]')].filter((r) => r.querySelector('[data-poll]')).at(-1)`;
        await h.wait(target, 'the poll', 10000);
        await sleep(600);
        await h.snap('poll');
        await h.click(`${target}.querySelector('[data-choice="0"] label')`, 'a choice');
        await h.click(`[...${target}.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Vote')`, 'Vote');
        await h.wait(`${target}.querySelector('[data-choice="0"][data-mine]')`, 'the vote', 10000);
        await h.snap('poll-voted');
    });
    await h.step('notes', async () => {
        await h.go('/');
        await openDMs(h.b, den, h.click);
        await h.wait(NOTES_ROW(den), "the notes' row");
        await h.snap('dms-list');
        await openNotes(h.b, den, h.click);
        await h.wait(`document.querySelector('textarea[placeholder="Write a note"]')`, 'the notes');
        await h.snap('notes-empty');
    });
    await h.step('events', async () => {
        await h.go(`/den/${den}/events`);
        await h.wait(`document.querySelector('[data-event]')`, 'the events');
        await h.snap('events', { scroll: `document.querySelector('[data-pane=chan] .overflow-y-auto')`, max: 2 });
    });
    await h.step('own-card', async () => {
        await channel();
        await openMembers(h);
        const me = await h.ev(`fetch('/api/dens/${den}/state').then((r) => r.json()).then((v) => v.me.display_name)`);
        await h.click(h.withText('nav[aria-label="Members"] button', me), 'the member');
        await h.wait(`document.querySelector('[data-own-notes]')`, 'their own card');
        await h.snap('own-card');
        await h.escape();
    });
    if (ctx.right) {
        await h.step('right-click', async () => {
            await channel();
            await ctx.right(`[...document.querySelectorAll('[data-scroller] [data-id]')].find((r) => r.textContent.includes("Bob's last word")).querySelector('p')`);
            await h.snap('right-click-message');
            await h.escape();
            await openMembers(h);
            await ctx.right(`[...document.querySelectorAll('nav[aria-label=Members] button')].find((b) => b.textContent.includes('Carol'))`);
            await h.snap('right-click-member');
            await h.escape();
            await ctx.right(IN_LIST('random'));
            await h.snap('right-click-channel');
            await h.escape();
        });
    }
    if (ctx.hover) {
        await h.step('hover', async () => {
            await channel();
            await ctx.hover(`[...document.querySelectorAll('[data-scroller] [data-id]')].find((r) => r.textContent.includes("party time"))`);
            await h.snap('message-hover');
        });
    }
    await h.step('spoiler', async () => {
        await h.go(`/den/${den}/${random}`);
        await h.wait(COMPOSER, 'the composer');
        await sleep(1500);
        await h.snap('spoiler');
    });
    await h.step('compact', async () => {
        await h.ev(`localStorage.setItem('DENS_DENSITY', 'compact'), true`);
        await channel();
        await h.snap('compact', { scroll: SCROLLER, up: true, max: 3 });
        await h.ev(`localStorage.removeItem('DENS_DENSITY'), true`);
    });
}

// callReview joins the den's voice channel and shoots the call at any
// width, by script: its block on the list, the rest of its
// controls, a member's menu, the soundboard, the lock, the call from a
// channel and from the DMs place, and a share, where ctx.share says one
// comes.
export async function callReview(h, ctx) {
    const { den } = ctx;
    const one = async (name, open, opts) => {
        await h.step(name, async () => {
            await open();
            await sleep(500);
            await h.snap(name, opts);
            await h.escape();
            await sleep(300);
        });
    };
    await h.step('call', async () => {
        await h.go(`/den/${den}`);
        await h.click(IN_LIST('Lounge'), 'Lounge');
        await waitFor(() => h.ev(`[...document.querySelectorAll('[role=status]')].some((e) => e.textContent.includes('Connected'))`), 'connected', 30000);
        await sleep(2500);
        await h.snap('call-list');
    });
    await h.step('call-lock', async () => {
        await h.click(`document.querySelector('[data-pane=list] [data-pane-foot] [data-call-lock]')`, "the call's lock");
        await h.wait(`document.querySelector('[data-call-lock-dialog]')`, "the lock's dialog");
        await sleep(800);
        await h.snap('call-lock');
        await h.escape();
    });
    await one('call-member-menu', () => h.click(`document.querySelector('button[data-call-menu]')`, "a member's ⋯ in the call"));
    await one('call-soundboard', async () => {
        await h.click(`document.querySelector('[data-soundboard-button]')`, 'the soundboard');
        await h.wait(`document.querySelector('[data-board]')`, "the soundboard's sounds");
    });
    await h.step('call-channel', async () => {
        await h.click(IN_LIST('general'), 'general');
        await h.wait(COMPOSER, 'the composer');
        await sleep(600);
        await h.snap('call-in-channel');
    });
    await h.step('call-voice-channel', async () => {
        if (await h.has(`document.querySelector('button[aria-label^="Channels"]')`)) await h.click(`document.querySelector('button[aria-label^="Channels"]')`);
        await h.click(IN_LIST('Lounge'), 'Lounge again');
        await sleep(800);
        await h.snap('call-voice-channel');
    });
    await h.step('call-dms', async () => {
        if (await h.has(`document.querySelector('button[aria-label^="Channels"]')`)) await h.click(`document.querySelector('button[aria-label^="Channels"]')`);
        await openDMs(h.b, den, h.click);
        await h.wait(AWAY_CALL, "the call's block under the DMs list");
        await sleep(800);
        await h.snap('call-dms');
        await openDen(h.b, den, h.click);
    });
    if (ctx.share) {
        await h.step('share', async () => {
            const live = `[...document.querySelectorAll('ul[aria-label="In the call"] button')].find((b) => b.textContent.trim() === 'LIVE')`;
            await h.wait(live, 'a LIVE mark', 60000);
            await h.snap('share-live');
            await h.click(live, 'LIVE');
            await sleep(1500);
            await h.snap('share-watching');
            if (ctx.own) {
                await h.click(`document.querySelector('button[aria-label="Share your screen"]')`, 'share');
                await sleep(1500);
                await h.snap('share-own');
                await h.click(`document.querySelector('button[aria-label="Show your screen in the player"]')`, 'the preview');
                await sleep(2500);
                await h.snap('share-own-shown');
            }
            await h.click(IN_LIST('general'), 'general');
            await sleep(1500);
            await h.snap('share-in-channel');
        });
    }
    await h.step('leave', async () => {
        await h.click(`document.querySelector('button[aria-label="Leave the call"]')`, 'leave');
        await sleep(800);
        await h.snap('call-left');
    });
}

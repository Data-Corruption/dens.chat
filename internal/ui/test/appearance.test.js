// Appearance as a page, checked without a browser on a wide
// window: a theme chosen in the list shows in the editor and the preview
// and isn't worn until Use, which the list then marks; Customize copies a
// built-in theme into the member's own; a theme's edits wait for Save, and
// leaving with them unsaved asks first; Messages' sizes, each a slider of
// nine widths, a Steam card's layout and the DMs slot's look, and Calls'
// switches, each kept as it's chosen and shown beside it; the words of
// each switch and tip; and on a phone, each column is a tab along the
// foot.

import './dom.js';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { h, render as mount } from 'preact';
import { AppearancePage } from '../src/appearance/appearance.jsx';
import { removeBackground, setBackground } from '../src/appearance/background.js';
import { SIGN_D, SLOT_FROM, SLOT_THEME, SLOT_TO, setSlot, setTileCalls, slot, tileCalls } from '../src/appearance/rail.js';
import { ABOVE, MEDIA, PLAYERS, STEAM, setSteamLayout, setWidth, steamLayout, width } from '../src/appearance/sizes.js';
import { builtInTheme, forgetTheme, keepTheme, ownChoice, ownThemes, setTheme, themeChoice } from '../src/appearance/theme.js';
import { FIELDS, cleanTheme, variables } from '../src/appearance/themes.js';
import { callEffects, callTimer, setCallEffects, setCallTimer } from '../src/voice/calltimer.js';

// What DaisyUI's stylesheet gives a box wearing each theme, as its
// computed style reads: Light, Dark and Dracula.
const NUMBERS = { '--radius-selector': '.5rem', '--radius-field': '.25rem', '--radius-box': '.5rem', '--size-selector': '.25rem', '--size-field': '.25rem', '--border': '1px', '--depth': '1', '--noise': '0' };
const colors = (list) => Object.fromEntries(Object.values(FIELDS).filter((v) => v.startsWith('--color-')).map((v, i) => [v, list[i % list.length]]));
const STYLES = {
    light: { scheme: 'light', vars: { ...colors(['oklch(100% 0 0)', 'oklch(98% 0 0)', 'oklch(95% 0 0)', 'oklch(21% .006 285.885)', 'oklch(45% .24 277.023)']), ...NUMBERS } },
    dark: { scheme: 'dark', vars: { ...colors(['oklch(25.33% .016 252.42)', 'oklch(23.26% .014 253.1)', 'oklch(21.15% .012 254.09)', 'oklch(97.807% .029 256.847)', 'oklch(58% .233 277.117)']), ...NUMBERS } },
    dracula: {
        scheme: 'dark',
        vars: {
            ...colors(['oklch(28.822% .022 277.508)', 'oklch(26.805% .02 277.508)', 'oklch(24.787% .019 277.508)', 'oklch(97.747% .007 106.545)', 'oklch(75.461% .183 346.812)']),
            ...NUMBERS, '--radius-selector': '1rem', '--radius-field': '.5rem', '--radius-box': '1rem', '--depth': '0',
        },
    },
};

// The window is wide and has a mouse, as the page's three columns want,
// unless phone says it's a phone's, or touch that its pointer is a finger.
let phone = false;
let touch = false;
globalThis.window = {
    matchMedia: (q) => ({ matches: q.includes('coarse') ? touch : !phone && q.includes('min-width'), addEventListener() {}, removeEventListener() {} }),
    addEventListener() {}, removeEventListener() {},
    history: { state: null, pushState() {}, replaceState() {}, go() {} }, location: { protocol: 'http:', host: 'localhost', pathname: '/', href: 'http://localhost/' },
};
document.documentElement = document.createElement('html');
document.body = document.createElement('body');
document.addEventListener ||= () => {};
document.removeEventListener ||= () => {};
globalThis.getComputedStyle = (el) => {
    const s = STYLES[el.getAttribute?.('data-theme')] || STYLES.light;
    return { colorScheme: s.scheme, getPropertyValue: (v) => el.style?.[v] ?? s.vars[v] ?? '' };
};

function all(node, match, found = []) {
    if (node.nodeType === 1 && match(node)) found.push(node);
    for (const child of node.childNodes || []) all(child, match, found);
    return found;
}
const one = (node, match) => all(node, match)[0];
const has = (name) => (n) => name in n.attributes;
const named = (tag, text) => (n) => n.localName === tag && n.textContent.trim() === text;
// Without requestAnimationFrame, Preact runs effects up to 100 ms on.
const settle = () => new Promise((r) => setTimeout(r, 120));

// open mounts the page, with the guard the settings hold, and reads what
// it shows: the rows of the list, the one checked and the one worn, the
// editor's name and its buttons, and the theme the preview wears.
function open() {
    const root = document.createElement('div');
    const guard = { current: null };
    mount(h(AppearancePage, { guard }), root);
    const read = () => {
        const rows = all(root, has('data-theme-row'));
        const editor = one(root, has('data-theme-editor'));
        const nameField = editor && one(editor, (n) => n.localName === 'input' && 'data-theme-name' in n.attributes);
        return {
            rows: rows.map((r) => r.attributes['data-theme-row']),
            picked: rows.filter((r) => 'checked' in one(r, (n) => n.localName === 'input').attributes || one(r, (n) => n.localName === 'input').checked)
                .map((r) => r.attributes['data-theme-row']),
            worn: rows.filter((r) => 'data-worn' in r.attributes).map((r) => r.attributes['data-theme-row']),
            name: nameField ? nameField.value ?? nameField.attributes.value : one(root, has('data-theme-name'))?.textContent.trim(),
            builtIn: !!editor && 'data-built-in' in editor.attributes,
            use: !!one(root, named('button', 'Use')),
            inUse: !!one(root, has('data-worn-mark')),
            preview: one(root, has('data-theme-preview'))?.attributes['data-theme'],
            previewStyle: { ...one(root, has('data-theme-preview'))?.style },
            bar: one(root, has('data-theme-bar'))?.textContent.trim() || '',
        };
    };
    const press = async (text) => {
        const b = one(root, named('button', text));
        assert.ok(b, `a ${text} button`);
        b.dispatch('click');
        await settle();
    };
    const choose = async (value) => {
        const row = one(root, (n) => n.attributes['data-theme-row'] === value);
        one(row, (n) => n.localName === 'input').dispatch('change');
        await settle();
    };
    return { root, guard, read, press, choose, close: () => mount(null, root) };
}

const wears = () => ({ theme: document.documentElement.attributes['data-theme'], vars: { ...document.documentElement.style } });

test('a theme chosen in the list shows in the editor and the preview alone, and Use wears it, the list marking it', async () => {
    setTheme('system');
    const page = open();
    try {
        let seen = page.read();
        assert.deepEqual(seen.rows.slice(0, 4), ['system', 'light', 'dark', 'abyss'], 'System, Light and Dark first, then the rest');
        assert.equal(seen.rows.length, 36);
        assert.deepEqual([seen.picked, seen.worn, seen.inUse], [['system'], ['system'], true], 'it opens at the theme worn');
        await page.choose('dracula');
        seen = page.read();
        assert.deepEqual([seen.picked, seen.worn], [['dracula'], ['system']], 'Dracula chosen, System still worn');
        assert.deepEqual([seen.name, seen.builtIn, seen.use, seen.inUse], ['Dracula', true, true, false], 'the editor shows Dracula, with Use');
        assert.equal(seen.preview, 'dracula', 'the preview wears Dracula by its name');
        assert.deepEqual(seen.previewStyle, {}, 'and sets no variables for it');
        assert.equal(wears().theme, 'light', 'the page keeps its own');
        assert.equal(themeChoice(), 'system');
        await page.press('Use');
        seen = page.read();
        assert.deepEqual([wears().theme, themeChoice()], ['dracula', 'dracula'], 'Use wears it');
        assert.deepEqual([seen.worn, seen.use, seen.inUse], [['dracula'], false, true], 'and the list marks it');
    } finally {
        page.close();
        setTheme('system');
    }
});

test("Customize copies a built-in theme into the member's own, shown and not worn", async () => {
    setTheme('system');
    const page = open();
    try {
        await page.choose('dracula');
        await page.press('Customize');
        const own = ownThemes();
        assert.equal(own.length, 1);
        const { id, ...copy } = own[0];
        assert.deepEqual(copy, builtInTheme('dracula'), "the copy holds Dracula's every variable, by its name");
        assert.equal(copy.name, 'Dracula');
        assert.equal(copy.radiusBox, 1);
        const seen = page.read();
        assert.deepEqual([seen.picked, seen.worn, seen.name, seen.builtIn], [[ownChoice(id)], ['system'], 'Dracula', false], 'shown in the editor, as the member\'s own');
        assert.equal(seen.rows[0], ownChoice(id), 'first in the list, under My themes');
        assert.equal(seen.preview, 'dark', "the preview wears its variables over Dark");
        assert.deepEqual(seen.previewStyle, variables(cleanTheme(copy)));
        assert.equal(wears().theme, 'light', 'the page keeps its own');
        forgetTheme(id);
    } finally {
        page.close();
        setTheme('system');
    }
});

test("a theme's edits wait for Save, and leaving with them unsaved asks first", async () => {
    const id = keepTheme({ ...builtInTheme('dracula'), name: 'Mine' });
    setTheme(ownChoice(id));
    const page = open();
    try {
        await settle();
        assert.equal(page.read().name, 'Mine');
        assert.equal(page.guard.current(() => {}), false, 'with nothing unsaved, leaving asks nothing');
        const tile = one(page.root, (n) => n.attributes['data-color-tile'] === 'primary');
        tile.dispatch('click');
        await settle();
        const field = one(page.root, (n) => n.localName === 'input' && n.attributes['aria-label'] === 'Primary, as text');
        field.value = '#c2410c';
        field.dispatch('input');
        await settle();
        let seen = page.read();
        assert.equal(seen.previewStyle['--color-primary'], '#c2410c', 'the preview shows the edit');
        assert.notEqual(wears().vars['--color-primary'], '#c2410c', 'the page, wearing the theme, waits for Save');
        assert.match(seen.bar, /unsaved changes/);
        assert.equal(seen.use, false);
        let left = false;
        assert.equal(page.guard.current(() => {
            left = true;
        }), true, 'leaving asks');
        await settle();
        assert.match(page.read().bar, /^Discard your unsaved changes\?/);
        await page.press('Keep editing');
        assert.equal(left, false);
        await page.press('Save');
        seen = page.read();
        assert.equal(wears().vars['--color-primary'], '#c2410c', 'saved, the page wears the edit');
        assert.equal(ownThemes()[0].primary, '#c2410c');
        assert.equal(seen.bar, '');
        field.value = '#7c3aed';
        field.dispatch('input');
        await settle();
        page.guard.current(() => {
            left = true;
        });
        await settle();
        await page.press('Discard');
        assert.equal(left, true, 'Discard leaves');
        assert.equal(ownThemes()[0].primary, '#c2410c', 'keeping nothing');
    } finally {
        page.close();
        forgetTheme(id);
        setTheme('system');
    }
});

// A pane of the middle column, opened by its tab.
async function pane(page, name) {
    one(page.root, (n) => n.attributes['data-pane-tab'] === name).dispatch('click');
    await settle();
}
const slider = (page, data) => one(page.root, (n) => n.localName === 'input' && data in n.attributes);
async function slide(page, data, stop) {
    slider(page, data).value = String(stop);
    slider(page, data).dispatch('input');
    await settle();
}
const radios = (page, data) => all(one(page.root, (n) => n.attributes.role === 'radiogroup' && data in n.attributes) || page.root, (n) => n.localName === 'input' && n.attributes.type === 'radio')
    .map((n) => n.attributes.value + ('checked' in n.attributes ? '*' : ''));
async function choose(page, name, value) {
    one(page.root, (n) => n.localName === 'input' && n.attributes.name === name && n.attributes.value === value).dispatch('change');
    await settle();
}
const classes = (n) => n.attributes.class.split(' ');

test("Messages offers each size on a slider of nine widths, which says the one chosen, and a Steam card's layout, the preview showing each at a sixth", async () => {
    setTheme('system');
    const page = open();
    try {
        await pane(page, 'messages');
        // Preact sets a value the test has set as a property, as a browser's is.
        const read = (data) => ['min', 'max', 'step', 'value', data, 'aria-valuetext'].map((a) => String(slider(page, data)[a] ?? slider(page, data).attributes[a])).join(' ');
        assert.equal(read('data-media-size'), '0 8 1 4 640 Medium, 640 px', 'photos and videos, Medium until chosen');
        assert.equal(read('data-player-size'), '0 8 1 1 400 Small, 400 px');
        assert.equal(read('data-steam-size'), '0 8 1 1 400 Small, 400 px');
        assert.deepEqual(radios(page, 'data-steam-layout'), ['above*', 'beside'], "a card's picture above its facts until chosen");
        const shown = () => {
            const card = one(page.root, has('data-preview-steam'));
            const [picture, facts] = card.childNodes;
            return {
                photo: [one(page.root, has('data-preview-photo')).style.width, one(page.root, has('data-preview-photo')).style.height],
                player: one(page.root, has('data-preview-player')).style.width,
                card: [card.style.width, card.attributes['data-preview-steam'], classes(card).includes('flex-row')],
                picture: ['w-full', 'w-[56.25%]'].filter((c) => classes(picture).includes(c)).join(),
                facts: facts.style.height || facts.style.minHeight,
            };
        };
        const px = (n) => `${n}px`;
        assert.deepEqual(shown(), { photo: [px(640 / 6), px(480 / 6)], player: px(400 / 6), card: [px(400 / 6), 'above', false], picture: 'w-full', facts: px(202 / 6) });

        // A stop between two of the named, which says its width alone.
        await slide(page, 'data-media-size', 2);
        await slide(page, 'data-player-size', 3);
        assert.deepEqual([width(MEDIA), width(PLAYERS)], [480, 560]);
        assert.equal(read('data-media-size'), '0 8 1 2 480 480 px');
        assert.deepEqual([shown().photo, shown().player], [[px(80), px(60)], px(560 / 6)]);

        // A Steam card's form in the preview is the card's own.
        await slide(page, 'data-steam-size', 5);
        assert.equal(width(STEAM), 800);
        assert.deepEqual([shown().card, shown().picture, shown().facts], [[px(800 / 6), 'wide', false], 'w-full', px(16)], 'stacked over one bar of facts');
        await choose(page, 'steam-layout', 'beside');
        assert.equal(steamLayout(), 'beside');
        assert.deepEqual(radios(page, 'data-steam-layout'), ['above', 'beside*']);
        assert.deepEqual([shown().card, shown().picture, shown().facts], [[px(800 / 6), 'beside', true], 'w-[56.25%]', px(202 / 6)]);
        await slide(page, 'data-steam-size', 3);
        assert.deepEqual([shown().card, shown().picture], [[px(560 / 6), 'above', false], 'w-full'], 'a card too narrow for beside stacks');
        assert.equal(steamLayout(), 'beside', 'its layout still the choice');
    } finally {
        page.close();
        setWidth(MEDIA, 640);
        setWidth(PLAYERS, 400);
        setWidth(STEAM, 400);
        setSteamLayout(ABOVE);
    }
});

// A switch, by its id: its label's words, and its tip's, or '' for none.
const toggle = (page, id) => one(page.root, (n) => n.localName === 'input' && n.attributes.id === id);
const labelOf = (page, id) => one(page.root, (n) => n.localName === 'label' && n.attributes.for === id)?.textContent;
const tipOf = (page, id) => one(page.root, (n) => n.attributes.role === 'tooltip' && n.attributes.id === id)?.textContent.trim() ?? '';
// The middle column's pane open, and the switches it shows, each by its
// id, starred where it's on.
const tabpanel = (page) => one(page.root, (n) => n.attributes.role === 'tabpanel');
const switches = (page) => all(tabpanel(page), (n) => n.localName === 'input' && n.attributes.type === 'checkbox')
    .map((n) => n.attributes.id + ('checked' in n.attributes ? '*' : ''));
async function flip(page, id, on) {
    toggle(page, id).dispatch('change', { currentTarget: { checked: on } });
    await settle();
}

test('Calls holds Call timer, its Effects set in under it while the timer is on, with the one tip, and Call count on den icons, each on until turned off', async () => {
    let page = open();
    try {
        await pane(page, 'calls');
        assert.deepEqual(switches(page), ['call-timer*', 'call-effects*', 'tile-calls*'], 'the three, on, Call count on den icons last');
        assert.deepEqual(['call-timer', 'call-effects', 'tile-calls'].map((id) => labelOf(page, id)), ['Call timer', 'Effects', 'Call count on den icons']);
        const tips = all(tabpanel(page), (n) => n.attributes.role === 'tooltip');
        assert.deepEqual(tips.map((n) => [n.attributes.id, n.textContent.trim()]), [['call-effects-tip', "Fireworks when a call passes its channel's longest, then a rainbow."]],
            'one tip in the pane, which says what the effects are');
        const part = one(tabpanel(page), (n) => n.attributes['data-part-of'] === 'call-timer');
        assert.ok(part && one(part, (n) => n.attributes.id === 'call-effects'), "set in under Call timer's label, as part of it");
        assert.equal(one(part, (n) => n.attributes.id === 'tile-calls'), undefined, 'and nothing else is');

        await flip(page, 'call-effects', false);
        assert.deepEqual([callEffects(), callTimer()], [false, true], 'the effects off, the timer still on');
        assert.deepEqual(switches(page), ['call-timer*', 'call-effects', 'tile-calls*']);
        await flip(page, 'call-timer', false);
        assert.deepEqual(switches(page), ['call-timer', 'tile-calls*'], 'with the timer off, its effects have no switch');
        assert.equal(callEffects(), false, 'and keep their choice');
        await flip(page, 'call-timer', true);
        assert.deepEqual(switches(page), ['call-timer*', 'call-effects', 'tile-calls*'], 'the timer on again shows the choice kept');
        page.close();
        page = open();
        await pane(page, 'calls');
        assert.deepEqual(switches(page), ['call-timer*', 'call-effects', 'tile-calls*'], 'as the pane opens again');
        await flip(page, 'call-effects', true);
        assert.equal(callEffects(), true);

        await flip(page, 'tile-calls', false);
        assert.equal(tileCalls(), false);
        assert.deepEqual(switches(page), ['call-timer*', 'call-effects*', 'tile-calls']);
        await flip(page, 'tile-calls', true);
        assert.equal(tileCalls(), true);
    } finally {
        page.close();
        setCallTimer(true);
        setCallEffects(true);
        setTileCalls(true);
    }
});

test("a theme's options say what each changes, with no tip", async () => {
    const id = keepTheme({ ...builtInTheme('dracula'), name: 'Mine' });
    setTheme(ownChoice(id));
    const page = open();
    try {
        await settle();
        const ids = ['theme-depth', 'theme-noise', 'theme-dark'];
        assert.deepEqual(ids.map((i) => [labelOf(page, i), !!toggle(page, i)]), [['Raised buttons', true], ['Grain on buttons', true], ['Dark scroll bars', true]]);
        const options = one(page.root, (n) => n.attributes.role === 'group' && n.attributes['aria-label'] === 'Options');
        assert.deepEqual(all(options, (n) => n.attributes.role === 'tooltip'), [], 'none has a tip');
        // Each still changes what it did.
        await flip(page, 'theme-noise', true);
        assert.equal(page.read().previewStyle['--noise'], '1');
    } finally {
        page.close();
        forgetTheme(id);
        setTheme('system');
    }
});

test("Messages' tips are a line each, in a member's words, and File names on hover has none", async () => {
    // A background, as the service would name it, so Hover shows.
    const fetched = globalThis.fetch;
    let background = { version: 3, dim: 70, hover: 100 };
    globalThis.fetch = async () => ({
        ok: true, status: 200, headers: { get: () => null }, json: async () => ({ background }), text: async () => JSON.stringify({ background }),
    });
    await setBackground({ type: 'image/png', size: 1 });
    let page = open();
    try {
        await pane(page, 'messages');
        const tips = () => Object.fromEntries(['steam-layout', 'name-styles', 'animations', 'verified-marks', 'staff-marks', 'chat-background', 'background-hover']
            .map((name) => [name, tipOf(page, `${name}-tip`)]));
        assert.deepEqual(tips(), {
            'steam-layout': 'Beside needs a card size of Medium or larger.',
            'name-styles': 'The colors and fonts members give their names.',
            animations: 'Animated pictures and emoji. Hover plays them under your pointer and in profiles you open.',
            'verified-marks': "A check mark beside people you've compared codes with.",
            'staff-marks': 'A crown for the owner and a shield for staff.',
            'chat-background': 'Only you see it.',
            'background-hover': 'How much a hovered message hides the picture.',
        });
        assert.deepEqual([labelOf(page, 'file-names'), tipOf(page, 'file-names-tip')], ['File names on hover', ''], 'File names on hover, with no tip');
        assert.deepEqual(all(toggle(page, 'file-names').parentNode, (n) => n.attributes.role === 'tooltip'), []);

        page.close();
        touch = true;
        page = open();
        await pane(page, 'messages');
        assert.equal(tipOf(page, 'animations-tip'), 'Animated pictures and emoji. Hover plays them only in profiles you open.', 'on a touch screen, which has no pointer to hover');
        assert.equal(toggle(page, 'file-names'), undefined);
    } finally {
        page.close();
        touch = false;
        background = null;
        await removeBackground();
        globalThis.fetch = fetched;
    }
});

test("Messages chooses the DMs slot's colours, the member's two where they're their own, and its sign, drawn beside them as the rail draws it", async () => {
    const page = open();
    try {
        await pane(page, 'messages');
        const group = () => one(page.root, has('data-slot-look'));
        const face = () => one(group(), has('data-slot-sample')).childNodes[0].childNodes[0];
        const fields = () => all(group(), has('data-color')).map((n) => n.attributes['data-color']);
        assert.match(group().textContent, /^Direct messages button/);
        assert.deepEqual(radios(page, 'data-slot-colors'), ['theme*', 'dens', 'own']);
        assert.deepEqual(radios(page, 'data-slot-sign'), ['d*', 'message']);
        assert.deepEqual(fields(), [], 'no colours to pick while they are the theme\'s');
        assert.deepEqual({ ...face().style }, {}, "the theme's colours, by its classes alone");

        await choose(page, 'slot-colors', 'dens');
        assert.equal(slot().colors, 'dens');
        assert.deepEqual({ ...face().style }, { backgroundImage: 'linear-gradient(135deg, #ff4f9a, #8b5cf6 55%, #3b6cf6)', color: '#ffffff' }, "the mark's colours and its white D");
        assert.deepEqual(fields(), []);

        await choose(page, 'slot-colors', 'own');
        assert.deepEqual(fields(), ['Top left', 'Bottom right']);
        const typed = one(group(), (n) => n.localName === 'input' && n.attributes['aria-label'] === 'Top left, as hex');
        assert.equal(typed.attributes.value, SLOT_FROM, "the member's two start as the mark's ends");
        typed.value = '00FF00';
        typed.dispatch('input');
        await settle();
        assert.deepEqual([slot().colors, slot().from, slot().to], ['own', '#00ff00', SLOT_TO], 'a colour typed is kept as #rrggbb');
        assert.equal(face().style.backgroundImage, `linear-gradient(135deg, #00ff00, ${SLOT_TO})`);
        // What isn't a colour is never kept, so it reaches no style.
        typed.value = 'red;background:url(//x)';
        typed.dispatch('input');
        await settle();
        assert.equal(slot().from, '#00ff00');
        assert.equal(face().style.backgroundImage, `linear-gradient(135deg, #00ff00, ${SLOT_TO})`);

        await choose(page, 'slot-sign', 'message');
        assert.equal(slot().sign, 'message');
        assert.deepEqual(radios(page, 'data-slot-sign'), ['d', 'message*']);
        await choose(page, 'slot-colors', 'theme');
        assert.deepEqual({ ...face().style }, { backgroundImage: '', color: '' }, 'the theme\'s again, the colours taken off');
        assert.equal(slot().from, '#00ff00', 'the two kept for the next time');
    } finally {
        page.close();
        setSlot({ colors: SLOT_THEME, from: SLOT_FROM, to: SLOT_TO, sign: SIGN_D });
    }
});

test('on a phone each column is a tab along the foot, the themes first', async () => {
    phone = true;
    setTheme('system');
    const page = open();
    try {
        const tabs = () => all(page.root, has('data-foot-tab')).map((t) => t.attributes['data-foot-tab'] + (t.attributes['aria-selected'] === 'true' ? '*' : ''));
        assert.deepEqual(tabs(), ['themes*', 'editor', 'preview']);
        assert.ok(page.read().rows.length > 0 && !page.read().preview && page.read().name === undefined, 'the list alone');
        one(page.root, (n) => n.attributes['data-foot-tab'] === 'editor').dispatch('click');
        await settle();
        assert.deepEqual(tabs(), ['themes', 'editor*', 'preview']);
        assert.deepEqual(all(page.root, has('data-pane-tab')).map((t) => t.textContent.trim()), ['Theme', 'Messages', 'Calls']);
        assert.equal(page.read().name, 'System');
        // The phone layout keeps Small, so Messages offers no size and no
        // layout there; the rail's choices are the phone's too.
        await pane(page, 'messages');
        assert.equal(all(page.root, (n) => n.attributes.type === 'range').length, 0);
        assert.equal(one(page.root, (n) => n.attributes.name === 'steam-layout'), undefined);
        assert.ok(one(page.root, has('data-slot-look')));
        await pane(page, 'calls');
        assert.ok(one(page.root, (n) => n.attributes.id === 'tile-calls'));
        one(page.root, (n) => n.attributes['data-foot-tab'] === 'preview').dispatch('click');
        await settle();
        assert.ok(page.read().preview && !page.read().rows.length, 'the preview alone');
    } finally {
        page.close();
        phone = false;
    }
});

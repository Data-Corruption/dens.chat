// Escape in the settings, by their two entries in the history: from
// Appearance it goes to the section before, as Back does, asking first
// with a theme's edits unsaved; from any other section on a wide window it
// closes them.

import { button, click, press, settle, until } from './page.js';
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { h, render as mount } from 'preact';

// What DaisyUI's stylesheet gives a box wearing a theme, as its computed
// style reads, which Appearance makes its themes of.
const { FIELDS } = await import('../src/appearance/themes.js');
const LIGHT = ['oklch(100% 0 0)', 'oklch(98% 0 0)', 'oklch(95% 0 0)', 'oklch(21% .006 285.885)', 'oklch(45% .24 277.023)'];
const vars = {
    ...Object.fromEntries(Object.values(FIELDS).filter((v) => v.startsWith('--color-')).map((v, i) => [v, LIGHT[i % LIGHT.length]])),
    '--radius-selector': '.5rem', '--radius-field': '.25rem', '--radius-box': '.5rem', '--size-selector': '.25rem', '--size-field': '.25rem', '--border': '1px', '--depth': '1', '--noise': '0',
};
document.documentElement = document.createElement('html');
document.body = document.createElement('body');
globalThis.getComputedStyle = (el) => ({ colorScheme: 'light', getPropertyValue: (v) => el.style?.[v] ?? vars[v] ?? '' });

const { SettingsDialog } = await import('../src/settings.jsx');
const { builtInTheme, forgetTheme, keepTheme, ownChoice, setTheme } = await import('../src/appearance/theme.js');
const { listenForFocus } = await import('../src/core/focus.js');
const { nav } = await import('../src/core/nav.js');

// Escape closes the layer on top, as the app has the window hear it.
listenForFocus(window, () => nav().escape());

const root = document.createElement('div');
after(() => mount(null, root));
// What the settings were asked: the sections gone to, and how often to
// close.
const went = [];
let closed = 0;
async function settings(section) {
    mount(null, root);
    await settle(20);
    went.length = 0;
    closed = 0;
    mount(h(SettingsDialog, {
        section, denID: '', onSection: (s) => went.push(s), onClose: () => closed++, navigate() {}, instance: 'test', version: 'v0', pair: '', status: {},
    }), root);
    await settle(130);
}
const bar = () => root.find((n) => 'data-theme-bar' in n.attributes)?.textContent.trim() || '';

test('Escape closes the settings from a section, and from Appearance goes to the section before, as Back does', async () => {
    await settings('chat');
    assert.equal(press('Escape'), true);
    assert.deepEqual([went, closed], [[], 1]);

    await settings('appearance');
    assert.ok(root.find((n) => 'data-theme-editor' in n.attributes), 'Appearance, taking the window');
    assert.equal(press('Escape'), true);
    assert.deepEqual([went, closed], [[''], 0], 'to the section it was opened from, none here');
    window.history.go(-1);
    await until(() => went.length === 2, 'Back');
    assert.deepEqual([went, closed], [['', ''], 0], 'as Back does');
});

test("with a theme's edits unsaved, Escape from Appearance asks first, and leaves only on Discard", async () => {
    const id = keepTheme({ ...builtInTheme('light'), name: 'Mine' });
    setTheme(ownChoice(id));
    try {
        await settings('appearance');
        root.find((n) => n.attributes['data-color-tile'] === 'primary').dispatch('click');
        await settle(130);
        const field = root.find((n) => n.localName === 'input' && n.attributes['aria-label'] === 'Primary, as text');
        field.value = '#c2410c';
        field.dispatch('input');
        await until(() => /unsaved changes/.test(bar()), 'the edit, unsaved');

        assert.equal(press('Escape'), true, 'the press taken, though the page stays');
        await until(() => /^Discard your unsaved changes\?/.test(bar()), 'the question');
        assert.deepEqual([went, closed], [[], 0]);
        click(root.find(button('Keep editing')));
        await until(() => /unsaved changes/.test(bar()) && !/^Discard your/.test(bar()), 'the edit kept');
        press('Escape');
        await until(() => /^Discard your unsaved changes\?/.test(bar()), 'asked again');
        click(root.find(button('Discard')));
        await until(() => went.length === 1, 'left');
        assert.deepEqual([went, closed], [[''], 0], 'to the section before, the settings still open');
    } finally {
        mount(null, root);
        setTheme('system');
        forgetTheme(id);
    }
});

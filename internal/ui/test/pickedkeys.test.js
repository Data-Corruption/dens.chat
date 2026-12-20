// A picker that is no dialog, closed by the member's own pick from the
// keyboard: the reaction picker, searched and picked with Enter. What
// they typed in its search holds nothing back, so the next letter is the
// message box's.

import { click, has, keyOn, press, rooted, settle, until } from './page.js';
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { asked, box, fresh, loaded, root, row, rowOf, serveDen } from './listpane.js';
import { h, render } from 'preact';
import { EmojiContext, denEmoji } from '../src/chat/denemoji.jsx';
import list from '../assets/emoji.json';
import { setEmojiList } from '../src/chat/emoji.js';

setEmojiList(list);
const body = rooted();
body.appendChild(root);
const proto = Object.getPrototypeOf(document.createElement('div'));
proto.getClientRects = () => [{}];
document.querySelectorAll = (selector) => (selector === '[data-message-box]' ? [box()].filter(Boolean) : []);
// The focus's owner tells a field by its tag, which dom.js leaves out.
Object.defineProperty(proto, 'tagName', { configurable: true, get() { return this.localName.toUpperCase(); } });
globalThis.window.matchMedia = (q) => ({ matches: q !== '(pointer: coarse)', addEventListener() {}, removeEventListener() {} });

const { MessagePane } = await import('../src/chat/messages.jsx');
const { listenForFocus } = await import('../src/core/focus.js');
const { nav } = await import('../src/core/nav.js');
listenForFocus(window, () => nav().escape());

const me = { id: '1', username: 'me', display_name: 'Me' };
const bo = { id: '2', username: 'bo', display_name: 'Bo' };
// Den a's channel 10, in a den that has reactions.
const channel = () => render(h(EmojiContext.Provider, { value: denEmoji('a', [], { emojis: 10 }) }, h(MessagePane, {
    denID: 'a', denURL: 'https://a.example', channel: { id: '10', kind: 'text', name: 'general' }, me, members: new Map([me, bo].map((m) => [m.id, m])), role: 'owner', dm: null,
    typing: [], limits: {}, retention: 0, offline: false, onProfile() {}, onTyping() {},
})), root);

afterEach(fresh);

for (const how of ['in its search', 'on a tile, after typing in its search']) {
    test(`a reaction picked with Enter ${how}: the picker closes, and the next letter is the message box's`, async () => {
        serveDen('a', [row(1001, Date.now() - 60000), row(1002, Date.now() - 30000)]);
        channel();
        await loaded(2);
        click(rowOf(1002).find(has('data-react-button')));
        const picker = () => root.find(has('data-emoji-picker'));
        await until(() => !!picker(), 'the picker');
        await settle(50);
        const search = document.activeElement;
        assert.equal(search?.localName, 'input', 'the picker opens in its search');
        for (const c of 'thumbs') keyOn(search, c);
        search.value = 'thumbs';
        search.dispatch('input', { target: search, currentTarget: search });
        await settle(30);
        if (how.startsWith('in its')) {
            keyOn(search, 'Enter');
        } else {
            const tile = picker().find(has('data-emoji-tile'));
            tile.focus();
            keyOn(tile, 'Enter');
            // A button's Enter is its click, with no press of the pointer.
            click(tile);
        }
        await until(() => !picker(), 'the picker closed by the pick');
        await settle(50);
        // A browser takes the focus off what leaves the page.
        if (!document.activeElement?.isConnected) document.activeElement = body;
        assert.equal(asked.filter((a) => /reactions/.test(a.key)).length, 1, 'the reaction went');
        press('o');
        assert.ok(document.activeElement === box(), "a letter typed from the page is the message box's");
    });
}

// Finish starting over, open on its den password over another den's
// channel, closed under the member's hands as its den signs this device
// out: the focus goes to nothing, and the rest of the password, typed on,
// reaches no message box, nor does a password not yet begun.

import { answers, button, click, dialog, has, hear, keyOn, press, rooted, settle, streaming, submit, until } from './page.js';
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { h, render as mount } from 'preact';

const body = rooted();
const root = body.appendChild(document.createElement('div'));
after(() => mount(null, root));
const proto = Object.getPrototypeOf(document.createElement('div'));
proto.getClientRects = () => [{}];
// The focus's owner tells a field by its tag, which dom.js leaves out.
Object.defineProperty(proto, 'tagName', { configurable: true, get() { return this.localName.toUpperCase(); } });
const box = () => root.find(has('data-message-box'));
document.querySelectorAll = (selector) => (selector === '[data-message-box]' ? [box()].filter(Boolean) : []);
globalThis.window.matchMedia = (q) => ({ matches: q !== '(pointer: coarse)', addEventListener() {}, removeEventListener() {} });

const { listenForFocus } = await import('../src/core/focus.js');
const { nav } = await import('../src/core/nav.js');
const { FinishStartOver, StartOverLines } = await import('../src/private/private.jsx');
listenForFocus(window, () => nav().escape());

const den = (more = {}) => ({ den_id: 'a', name: 'Den A', url: 'https://a.example', state: 'connected', start_over: true, ...more });
let version = 1;
const said = (dens) => ({ epoch: 1, version: version++, dens });
answers['GET /api/dens'] = said([den()]);

// The app's order: the frame, with its strip and a channel's message box,
// another den's or a DM's, then the dialog the strip's Finish opens.
function Page({ dens }) {
    return h('div', null,
        h('div', { 'data-frame': '' }, h('div', { 'data-strip': '' }, h(StartOverLines, { dens })), h('textarea', { 'data-message-box': '' })),
        h(FinishStartOver));
}

for (const typed of ['hunt', '']) {
    test(`Finish starting over closed as its den signs the device out, ${typed ? 'its password half typed' : 'before a letter of its password'}: the next letter goes to no message box`, async () => {
        // The den as it is before it signs the device out, for a page whose
        // stream runs already.
        answers['GET /api/dens'] = said([den()]);
        if (streaming()) hear({ t: 'dens', d: answers['GET /api/dens'] });
        mount(h(Page, { dens: [den()] }), root);
        await until(() => !!root.find(button('Finish')), "the strip's Finish");
        await settle(150);
        const finish = root.find(button('Finish'));
        finish.focus();
        click(finish);
        await until(() => !!root.find(dialog), 'the dialog');
        await settle(150);
        const field = root.find(dialog).find((n) => n.localName === 'input' && n.attributes.type === 'password');
        assert.ok(field, 'its den password');
        // The member is in its field, typing.
        field.focus();
        for (const letter of typed) keyOn(field, letter);

        // The den signs this device out, which the service's list says to
        // the dialog and to the frame's strip alike.
        const out = [den({ state: 'revoked', start_over: false })];
        hear({ t: 'dens', d: said(out) });
        mount(h(Page, { dens: out }), root);
        await until(() => !root.find(dialog), 'the dialog gone');
        await settle(150);
        // A browser takes the focus off an element that left the page.
        if (!document.activeElement?.isConnected) document.activeElement = body;
        assert.ok(document.activeElement !== box(), "the focus isn't handed to the message box");
        assert.equal(press('x'), false, 'the next letter keeps its default');
        assert.ok(document.activeElement !== box(), 'and goes to no message box');
        press('Enter');
        assert.ok(document.activeElement !== box());

        // Escape is the member taking the page up again.
        press('Escape');
        press('x');
        assert.ok(document.activeElement === box(), "then a letter is the message box's");
        mount(null, root);
        document.activeElement = body;
        await settle(30);
    });
}

// A password its den refused stays in its field, the dialog open: the
// Enter that sent it is no close of the dialog's. However the member
// clears it to type it again, or before they do, the den signing the
// device out a moment after hands the message box nothing.
for (const [clear, keys] of [['by Backspace', (f) => { for (let i = 0; i < 4; i++) keyOn(f, 'Backspace'); }], ['by Ctrl+A', (f) => keyOn(f, 'a', { ctrlKey: true })], ['not yet', () => {}]]) {
    test(`Finish starting over closed as its den signs the device out, a moment after the den refused the password, cleared ${clear}: the password typed again goes to no message box`, async () => {
        answers['GET /api/dens'] = said([den()]);
        if (streaming()) hear({ t: 'dens', d: answers['GET /api/dens'] });
        mount(h(Page, { dens: [den()] }), root);
        await until(() => !!root.find(button('Finish')), "the strip's Finish");
        await settle(150);
        const finish = root.find(button('Finish'));
        finish.focus();
        click(finish);
        await until(() => !!root.find(dialog), 'the dialog');
        await settle(150);
        const field = root.find(dialog).find((n) => n.localName === 'input' && n.attributes.type === 'password');
        field.focus();
        for (const letter of 'hunter2') keyOn(field, letter);
        // Enter sends it, and the service, with no answer here, says no.
        keyOn(field, 'Enter');
        submit(root.find(dialog).find((n) => n.localName === 'form'));
        await until(() => !!root.find(has('data-notice', 'error')), 'the refusal');
        await settle(100);
        assert.ok(root.find(dialog) && document.activeElement === field, 'the dialog stays, its field with the focus');
        keys(field);

        const out = [den({ state: 'revoked', start_over: false })];
        hear({ t: 'dens', d: said(out) });
        mount(h(Page, { dens: out }), root);
        await until(() => !root.find(dialog), 'the dialog gone');
        await settle(150);
        if (!document.activeElement?.isConnected) document.activeElement = body;
        assert.ok(document.activeElement !== box(), "the focus isn't handed to the message box");
        assert.equal(press('h'), false);
        assert.ok(document.activeElement !== box(), "and the password's first letter goes to no message box");
        press('Escape');
        mount(null, root);
        document.activeElement = body;
        await settle(30);
    });
}

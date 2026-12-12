import './dom.js';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { h, render as mount } from 'preact';
import { HoverRow } from '../src/appearance/animations.js';
import { LongName, Tip, clipOf, nameScroll, useBackdrop } from '../src/ui/components.jsx';

function Backdrop({ onClose }) {
    return h('div', { ...useBackdrop(onClose), id: 'backdrop' }, h('div', { role: 'dialog' }, 'text'));
}

test("a dialog closes on a click outside it, but not on one whose press started inside", () => {
    const root = document.createElement('div');
    let closed = 0;
    mount(h(Backdrop, { onClose: () => closed++ }), root);
    const backdrop = root.find((n) => n.attributes.id === 'backdrop');
    const dialog = root.find((n) => n.attributes.role === 'dialog');
    const press = (target) => backdrop.dispatch('pointerdown', { target, currentTarget: backdrop });
    const click = (target) => backdrop.dispatch('click', { target, currentTarget: backdrop });

    press(backdrop);
    click(backdrop);
    assert.equal(closed, 1, 'pressed and let go outside');

    // Selecting text from inside the dialog and letting go outside it
    // clicks the backdrop too.
    press(dialog);
    click(backdrop);
    assert.equal(closed, 1, 'pressed inside');

    press(dialog);
    click(dialog);
    assert.equal(closed, 1, 'a click inside');

    // A click with no press first, as a script's, counts as outside, and
    // a press inside doesn't stick to the next click.
    click(backdrop);
    assert.equal(closed, 2);
});

test("a name wider than its row scrolls by what's cut off, at one pace, while a mouse rests on the row", async () => {
    assert.equal(nameScroll(100, 100), null, 'a name that fits');
    assert.equal(nameScroll(100.6, 100), null, 'a pixel cut off');
    assert.deepEqual(nameScroll(160, 100), { by: 60, ms: 1500 });
    assert.deepEqual(nameScroll(320.2, 100), { by: 221, ms: 5525 });
    // The row measures the name as the pointer comes, and the stylesheet
    // moves it, as far as the row said. Effects run after a frame, which
    // the tests have none of.
    const root = document.createElement('div');
    mount(h(HoverRow, { id: 'row' }, h(LongName, { name: 'A name too long for its row' })), root);
    const row = root.find((n) => n.attributes.id === 'row');
    const name = root.find((n) => n.localName === 'span');
    Object.assign(name, { scrollWidth: 240, clientWidth: 120 });
    const scrolling = async (want) => {
        for (let i = 0; i < 60 && ('data-scrolling' in name.attributes) !== want; i++) await new Promise((resolve) => setTimeout(resolve, 5));
        return 'data-scrolling' in name.attributes;
    };
    assert.equal(await scrolling(false), false);
    row.dispatch('pointerenter', { pointerType: 'mouse' });
    assert.equal(await scrolling(true), true);
    assert.equal(name.style['--name-by'], '120px');
    assert.equal(name.style['--name-ms'], '3000ms');
    row.dispatch('pointerleave', { pointerType: 'mouse' });
    assert.equal(await scrolling(false), false, 'back as it leaves');
    // A finger's touch isn't a hover.
    row.dispatch('pointerenter', { pointerType: 'touch' });
    assert.equal(await scrolling(true), false, 'not under a finger');
    mount(null, root);
});

// A tip a tap pinned closes on Escape, or on a press anywhere else, in the
// document its i is in, as a tip in the call's window is in that window's,
// and in the page's.
test("a pinned tip closes on Escape and on a press away, in the document it's in and in the page's", async () => {
    const Node = document.createElement('div').constructor;
    const listening = (doc) => Object.assign(doc, {
        heard: {},
        addEventListener(type, fn) {
            (this.heard[type] ||= new Set()).add(fn);
        },
        removeEventListener(type, fn) {
            this.heard[type]?.delete(fn);
        },
    });
    const fire = (doc, type, e) => [...(doc.heard[type] || [])].forEach((fn) => fn(e));
    const heard = (doc) => Object.values(doc.heard).reduce((n, fns) => n + fns.size, 0);
    // The window it's drawn in bounds a tip, the page's or the call's.
    const other = listening({ documentElement: { clientWidth: 1000 }, defaultView: globalThis });
    listening(document);
    let shownIn = document;
    const owner = Object.getOwnPropertyDescriptor(Node.prototype, 'ownerDocument');
    Object.defineProperty(Node.prototype, 'ownerDocument', { configurable: true, get: () => shownIn });
    Node.prototype.contains = function contains(node) {
        for (let n = node; n; n = n.parentNode) if (n === this) return true;
        return false;
    };
    // What a tip measures to place itself.
    Object.assign(Node.prototype, { offsetWidth: 100, offsetHeight: 40 });
    document.documentElement.clientWidth = 1000;
    globalThis.innerHeight = 800;
    const wait = () => new Promise((resolve) => setTimeout(resolve, 60));
    const root = document.createElement('div');
    const away = document.createElement('div');
    try {
        for (const doc of [document, other]) {
            shownIn = doc;
            mount(h(Tip, { id: 'muted', label: 'muted' }, 'Muted'), root);
            const trigger = root.find((n) => n.localName === 'button');
            const open = () => /\btooltip-open\b/.test(root.childNodes[0].attributes.class);
            const pin = async () => {
                trigger.dispatch('click', { target: trigger });
                await wait();
                assert.equal(open(), true, 'a tap pins it');
            };
            const where = doc === document ? "the page's tip" : "another document's tip";
            for (const [on, e] of [[doc, ['keydown', { key: 'Escape' }]], [doc, ['pointerdown', { target: away }]], [document, ['keydown', { key: 'Escape' }]]]) {
                await pin();
                fire(on, ...e);
                await wait();
                assert.equal(open(), false, `${where}, at ${on === document ? "the page's" : 'its own'} ${e[0]}`);
            }
            await pin();
            fire(doc, 'pointerdown', { target: trigger });
            await wait();
            assert.equal(open(), true, `${where} stays open at a press on it`);
            trigger.dispatch('click', { target: trigger });
            await wait();
            assert.equal(open(), false);
            assert.equal(heard(document) + heard(other), 0, `${where} listens no more`);
            mount(null, root);
        }
    } finally {
        mount(null, root);
        Object.defineProperty(Node.prototype, 'ownerDocument', owner);
        delete Node.prototype.contains;
        delete Node.prototype.offsetWidth;
        delete Node.prototype.offsetHeight;
        delete document.addEventListener;
        delete document.removeEventListener;
        delete document.heard;
        delete document.documentElement.clientWidth;
        delete globalThis.innerHeight;
    }
});

test("a tip's bounds are those of the window it's in, as the call's window, not the page's", () => {
    const view = { innerHeight: 900, getComputedStyle: (p) => p.style };
    const doc = { documentElement: { clientWidth: 1600 }, defaultView: view };
    const list = { style: { overflowX: 'visible', overflowY: 'auto' }, getBoundingClientRect: () => ({ left: 10, top: 100, right: 1500, bottom: 700 }) };
    list.parentElement = { style: { overflowX: 'visible', overflowY: 'visible' }, parentElement: null };
    assert.deepEqual(clipOf({ ownerDocument: doc, parentElement: list }), { left: 0, top: 100, right: 1600, bottom: 700 });
    assert.deepEqual(clipOf({ ownerDocument: doc, parentElement: null }), { left: 0, top: 0, right: 1600, bottom: 900 });
});

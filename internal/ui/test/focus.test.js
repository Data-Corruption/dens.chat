// The focus's owner: which keys go to the message box, Escape to the
// layer on top, and a dialog holding the focus, the page behind it inert,
// until it gives it back.

import './dom.js';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { boxFor, focusBox, layerOpen, listenForFocus, messageBox, modal, soft, types } from '../src/core/focus.js';

// The page's clock, which a test moves on.
const realNow = performance.now.bind(performance);
let skew = 0;
performance.now = () => realNow() + skew;
const later = (seconds) => {
    skew += seconds * 1000;
};

// A document whose elements the test places, answering the selectors the
// focus asks by.
const el = (tag, attrs = {}, shown = true) => {
    const n = document.createElement(tag.toLowerCase());
    n.tagName = tag;
    for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
    n.getClientRects = () => (shown ? [{}] : []);
    n.closest = (sel) => {
        const attr = sel.match(/^\[([a-z-]+)\]$/)[1];
        for (let at = n; at; at = at.parentNode) if (at.hasAttribute?.(attr) || (attr === 'inert' && at.inert)) return at;
        return null;
    };
    return n;
};
function page(...boxes) {
    const body = el('BODY');
    const layers = [];
    const doc = {
        body,
        activeElement: body,
        layers,
        querySelectorAll: (sel) => (sel === '[data-message-box]' ? boxes : layers),
        getElementById: () => null,
    };
    // The window's listeners, told as a browser tells them: those that
    // capture first.
    const listeners = [];
    const win = {
        document: doc,
        matchMedia: () => ({ matches: false }),
        addEventListener: (type, fn, capture = false) => listeners.push({ type, fn, capture }),
        removeEventListener: (type, fn, capture = false) => listeners.splice(listeners.findIndex((l) => l.type === type && l.fn === fn && l.capture === capture), 1),
    };
    const tell = (e) => [...listeners.filter((l) => l.capture), ...listeners.filter((l) => !l.capture)].forEach((l) => l.type === e.type && l.fn(e));
    doc.defaultView = win;
    for (const b of boxes) {
        b.focus = () => {
            doc.activeElement = b;
        };
    }
    return { doc, win, body, press: tell, point: (target) => tell({ type: 'pointerdown', target }) };
}
const key = (k, more = {}) => ({
    type: 'keydown', key: k, target: null, repeat: false, isComposing: false, ctrlKey: false, altKey: false, metaKey: false, shiftKey: false,
    defaultPrevented: false,
    preventDefault() {
        this.defaultPrevented = true;
    },
    ...more,
});

test('a key types where it is one character, with no modifier but Shift or AltGr, outside a composition', () => {
    assert.equal(types(key('a')), true);
    assert.equal(types(key('A', { shiftKey: true })), true);
    assert.equal(types(key('é')), true);
    assert.equal(types(key('😀')), true, 'one character, though two code units');
    assert.equal(types(key('@', { ctrlKey: true, altKey: true, getModifierState: (m) => m === 'AltGraph' })), true, 'AltGr, as Windows reports it');
    assert.equal(types(key(' ')), false, 'a space starts no message');
    for (const k of ['Enter', 'Tab', 'ArrowUp', 'PageUp', 'Escape', 'Backspace', 'Dead', 'F5', 'Shift']) assert.equal(types(key(k)), false, k);
    assert.equal(types(key('k', { ctrlKey: true })), false);
    assert.equal(types(key('k', { metaKey: true })), false);
    assert.equal(types(key('k', { altKey: true })), false);
    assert.equal(types(key('a', { isComposing: true })), false);
    assert.equal(types(key('a', { repeat: true })), false, 'a key held from before types nothing new');
    assert.equal(types(key('v', { defaultPrevented: true })), false, 'a voice key bound to the letter took it first');
});

test('a key that types goes to the message box in view, from the body or a button, and to nothing that takes keys', () => {
    const box = el('TEXTAREA', { 'data-message-box': '' });
    const { doc, body } = page(box);
    assert.equal(boxFor(key('h', { target: body }), doc), box);
    assert.equal(boxFor(key('h', { target: null }), doc), box);
    assert.equal(boxFor(key('h', { target: el('BUTTON') }), doc), box, 'a button takes Enter and Space alone');
    assert.equal(boxFor(key('h', { target: Object.assign(el('INPUT'), { type: 'checkbox' }) }), doc), box, "a task's box");
    assert.equal(boxFor(key('h', { target: Object.assign(el('INPUT'), { type: 'text' }) }), doc), null);
    assert.equal(boxFor(key('h', { target: Object.assign(el('INPUT'), { type: 'search' }) }), doc), null);
    assert.equal(boxFor(key('h', { target: el('TEXTAREA') }), doc), null, "an edit's box");
    assert.equal(boxFor(key('h', { target: el('SELECT') }), doc), null);
    assert.equal(boxFor(key('h', { target: el('VIDEO') }), doc), null);
    assert.equal(boxFor(key('h', { target: Object.assign(el('DIV'), { isContentEditable: true }) }), doc), null);
    const stage = el('DIV', { 'data-room-stage': 'v' });
    assert.equal(boxFor(key('h', { target: stage }), doc), null, "the room's stage keeps its keys");
    const inStage = el('BUTTON');
    stage.appendChild(inStage);
    assert.equal(boxFor(key('h', { target: inStage }), doc), null, 'and a button in it');
    assert.equal(boxFor(key('Enter', { target: body }), doc), null);
    // Under a player that's full screen the box is out of sight.
    doc.fullscreenElement = el('DIV');
    assert.equal(boxFor(key('f', { target: body }), doc), null);
    assert.equal(boxFor(key('f', { target: el('BUTTON') }), doc), null);
    doc.fullscreenElement = null;
    assert.equal(boxFor(key('f', { target: body }), doc), box);
});

test('no key goes to the box under a layer, nor to a box out of view', () => {
    const hidden = el('TEXTAREA', { 'data-message-box': '' }, false);
    const off = el('TEXTAREA', { 'data-message-box': '' });
    const pane = el('SECTION');
    pane.inert = true;
    pane.appendChild(off);
    const box = el('TEXTAREA', { 'data-message-box': '' });
    const { doc, body } = page(hidden, off, box);
    assert.equal(messageBox(doc), box, 'the box that shows, in a pane on screen');
    doc.layers.push(el('DIV', { role: 'dialog' }));
    assert.equal(layerOpen(doc), true);
    assert.equal(boxFor(key('h', { target: body }), doc), null, 'a dialog, a menu or a list is open');
    doc.layers.splice(0, 1, el('DIV', { role: 'menu' }, false));
    assert.equal(layerOpen(doc), false, 'a layer hidden has no box');
    assert.equal(boxFor(key('h', { target: body }), doc), box);
    assert.equal(messageBox(page(hidden).doc), null);
});

test('the window hears a key last: the letter gives the box the focus and keeps its default, and Escape goes to the layer on top', () => {
    const box = el('TEXTAREA', { 'data-message-box': '' });
    const { doc, win, body, press } = page(box);
    let open = 0;
    const stop = listenForFocus(win, () => open-- > 0);
    const h = key('h', { target: body });
    press(h);
    assert.equal(doc.activeElement, box);
    assert.equal(h.defaultPrevented, false, "the key's own default types it into the box");
    doc.activeElement = body;
    press(key('v', { target: body, defaultPrevented: true }));
    assert.equal(doc.activeElement, body, 'a key something took before stays its');

    open = 1;
    const esc = key('Escape', { target: body });
    press(esc);
    assert.equal(open, 0, 'the layer on top heard it');
    assert.equal(esc.defaultPrevented, true);
    const again = key('Escape', { target: body });
    press(again);
    assert.equal(again.defaultPrevented, false, "with nothing open, Escape is the page's");
    open = 1;
    press(key('Escape', { target: body, repeat: true }));
    assert.equal(open, 1, 'a key held closes no second layer');
    press(key('Escape', { target: body, defaultPrevented: true }));
    assert.equal(open, 1, 'a menu or a picker inside a dialog that took the press keeps the dialog open');
    press(key('Escape', { target: body, shiftKey: true }));
    assert.equal(open, 1);
    stop();
    press(key('h', { target: body }));
    assert.equal(doc.activeElement, body);
});

test('the box takes the focus by itself only where that raises no keyboard on the screen', () => {
    const box = el('TEXTAREA', { 'data-message-box': '' });
    const desk = page(box);
    assert.equal(soft(desk.win), false);
    assert.equal(focusBox(desk.win), true);
    assert.equal(desk.doc.activeElement, box);

    // Under a menu or a picker the focus stays theirs.
    desk.doc.activeElement = desk.body;
    desk.doc.layers.push(el('UL', { role: 'menu' }));
    assert.equal(focusBox(desk.win), false);
    assert.equal(desk.doc.activeElement, desk.body);

    const phone = page(box);
    phone.win.matchMedia = (q) => ({ matches: q === '(pointer: coarse)' });
    assert.equal(soft(phone.win), true, 'a touch screen');
    assert.equal(focusBox(phone.win), false);
    assert.equal(phone.doc.activeElement, phone.body);

    const app = page(box);
    app.doc.getElementById = () => ({ dataset: { keys: 'false' } });
    assert.equal(soft(app.win), true, "Android's app, with a mouse too");
    assert.equal(focusBox(app.win), false);
    assert.equal(focusBox(undefined), false);
});

// A page of the tests' DOM: the body, a pane with what opens a dialog,
// and beside it a rail; a dialog is drawn inside the pane, as the page
// draws one.
function tree() {
    const doc = globalThis.document;
    // The tests' DOM leaves out what the page's own code would go another
    // way with: an element's parent and children as elements, and whether
    // it's still in the page.
    const make = (tag) => Object.defineProperties(doc.createElement(tag), {
        parentElement: { get() { return this.parentNode; } },
        children: { get() { return this.childNodes; } },
        isConnected: { get() { return doc.body.contains(this); } },
    });
    const body = make('body');
    doc.body = body;
    doc.activeElement = body;
    const app = body.appendChild(make('div'));
    const rail = app.appendChild(make('nav'));
    const pane = app.appendChild(make('section'));
    const list = pane.appendChild(make('div'));
    const opener = list.appendChild(make('button'));
    const dialog = (parent = pane) => {
        const layer = parent.appendChild(make('div'));
        const card = layer.appendChild(make('div'));
        card.tagName = 'DIV';
        card.setAttribute('role', 'dialog');
        card.querySelector = () => null;
        layer.querySelector = (sel) => (sel === '[role="dialog"]' ? card : null);
        const field = card.appendChild(make('input'));
        return { layer, card, field };
    };
    // The member's acts, as the window hears them: a press of the pointer on
    // something, and a key with the focus on something.
    const heard = [];
    const stop = listenForFocus({ document: doc, addEventListener: (type, fn, capture = false) => heard.push({ type, fn, capture }), removeEventListener() {} }, () => false);
    const tell = (e) => [...heard.filter((l) => l.capture), ...heard.filter((l) => !l.capture)].forEach((l) => l.type === e.type && l.fn(e));
    const point = (target) => tell({ type: 'pointerdown', target });
    const type = (k, target, more = {}) => tell(key(k, { target, ...more }));
    const click = (target, more = {}) => tell({ type: 'click', target, ...more });
    return { doc, make, body, app, rail, pane, list, opener, dialog, point, type, click, stop };
}

test('a dialog takes the focus as it opens, the page behind it inert, and gives the focus back to what opened it', () => {
    const { doc, rail, pane, list, opener, dialog, point } = tree();
    opener.focus();
    const d = dialog();
    const close = modal(d.layer, opener);
    assert.equal(doc.activeElement, d.card, 'the dialog itself, which Tab leaves for its first control');
    assert.equal(d.card.getAttribute('tabindex'), '-1');
    assert.equal(rail.inert, true, 'beside the pane that holds it');
    assert.equal(list.inert, true, 'and beside it in that pane');
    assert.ok(!pane.inert && !d.layer.inert, 'never what holds it');
    d.field.focus();
    // The member closes it, by a press on its ✕.
    point(d.card);
    close();
    assert.equal(doc.activeElement, opener);
    assert.ok(!rail.inert && !list.inert);
    close();
    assert.equal(doc.activeElement, opener, 'closing twice changes nothing');
});

test("a dialog whose control took the focus as it opened keeps it there, and what was inert before stays inert after", () => {
    const { doc, rail, opener, dialog } = tree();
    rail.inert = true;
    opener.focus();
    const d = dialog();
    d.field.focus();
    const close = modal(d.layer, opener);
    assert.equal(doc.activeElement, d.field);
    close();
    assert.equal(rail.inert, true, 'a pane the phone layout holds off screen');
});

test("one of the frame's panes is inert by what it holds, so the frame's own word on the pane stands as it changes under a dialog", () => {
    const { app, make, rail, pane, opener, dialog } = tree();
    // The phone layout's row: the pane on screen holds the dialog, and the
    // one beside it is off screen, inert by the frame.
    const side = app.appendChild(make('aside'));
    side.setAttribute('data-pane', 'side');
    side.inert = true;
    const members = side.appendChild(make('ul'));
    const close = modal(dialog().layer, opener);
    assert.equal(members.inert, true, 'what the pane holds');
    assert.equal(rail.inert, true);
    // The frame brings the pane on screen under the dialog, and takes it
    // off again: neither is undone or overridden.
    side.inert = false;
    assert.equal(members.inert, true, 'still behind the dialog');
    side.inert = true;
    close();
    assert.equal(side.inert, true, "the frame's word stands");
    assert.ok(!members.inert && !rail.inert && !pane.inert);
});

test('of two dialogs the one on top holds the focus, whichever closes first', () => {
    const { doc, app, rail, pane, opener, dialog, point } = tree();
    opener.focus();
    const under = dialog();
    const closeUnder = modal(under.layer, opener);
    // One opened from inside the first, drawn inside it.
    under.field.focus();
    const inner = dialog(under.card);
    const closeInner = modal(inner.layer, under.field);
    assert.equal(doc.activeElement, inner.card);
    assert.equal(under.field.inert, true, "the first dialog's own controls are behind the second");
    assert.ok(!under.layer.inert && !under.card.inert);
    point(inner.card);
    closeInner();
    assert.equal(doc.activeElement, under.field, 'back to what opened it, in the first');
    assert.ok(!under.field.inert);
    assert.equal(rail.inert, true, 'the page still behind the first');

    // One the page opens over everything, drawn outside the first, which
    // then closes under it.
    const over = dialog(app);
    const closeOver = modal(over.layer, under.field);
    assert.equal(under.layer.inert, undefined, 'the pane that holds the first is inert, whole');
    assert.equal(pane.inert, true);
    closeUnder();
    assert.equal(doc.activeElement, over.card, 'a dialog closing under another moves no focus');
    assert.equal(pane.inert, true);
    under.layer.remove();
    point(over.card);
    closeOver();
    assert.ok(!pane.inert && !rail.inert);
    assert.equal(doc.activeElement, over.card, 'its opener gone and no box in view, the focus is left');
});

test('a dialog whose opener is gone gives the focus to the message box, and one closed after the focus went elsewhere leaves it', () => {
    const { doc, make, pane, opener, dialog, point } = tree();
    const box = pane.appendChild(make('textarea'));
    box.setAttribute('data-message-box', '');
    box.getClientRects = () => [{}];
    doc.querySelectorAll = (sel) => (sel === '[data-message-box]' ? [box] : []);
    doc.getElementById = () => null;
    globalThis.matchMedia = () => ({ matches: false });
    opener.focus();
    const d = dialog();
    const close = modal(d.layer, opener);
    opener.remove();
    point(d.card);
    close();
    assert.equal(doc.activeElement, box);

    // A layer opened from a menu's row, gone by then, finds the focus on
    // the body, which is no opener: the box takes it.
    doc.activeElement = doc.body;
    const fromMenu = dialog();
    const closeFromMenu = modal(fromMenu.layer, doc.body);
    point(fromMenu.card);
    closeFromMenu();
    assert.equal(doc.activeElement, box);

    const other = pane.appendChild(make('button'));
    const d2 = dialog();
    const close2 = modal(d2.layer, box);
    point(d2.card);
    other.focus();
    close2();
    assert.equal(doc.activeElement, other);
    delete globalThis.matchMedia;
});

test("a dialog that closes under the member's hands gives the focus to nothing, and the keys they go on typing never reach the message box", () => {
    const { doc, make, body, pane, opener, dialog, point, type } = tree();
    const box = pane.appendChild(make('textarea'));
    box.setAttribute('data-message-box', '');
    box.tagName = 'TEXTAREA';
    box.getClientRects = () => [{}];
    box.closest = () => null;
    doc.querySelectorAll = (sel) => (sel === '[data-message-box]' ? [box] : []);
    doc.getElementById = () => null;
    globalThis.matchMedia = () => ({ matches: false });
    // A browser takes the focus off what leaves the page.
    const gone = (d) => {
        d.layer.remove();
        if (!doc.activeElement?.isConnected) doc.activeElement = body;
    };

    // Its Delete button has the focus, as it opened: the member did nothing
    // in it, and its message's author deleted the message.
    opener.focus();
    const asks = dialog();
    const closeAsks = modal(asks.layer, opener);
    closeAsks();
    gone(asks);
    assert.equal(doc.activeElement, asks.card.isConnected ? asks.card : body, 'not the opener, where the Enter meant for Delete would act');
    assert.notEqual(doc.activeElement, box);

    // A password's field, the member typing in it as a den signs the
    // device out: opened by a press, then letters.
    const finish = dialog();
    Object.assign(finish.field, { tagName: 'INPUT', type: 'password' });
    const closeFinish = modal(finish.layer, box);
    point(finish.field);
    finish.field.focus();
    type('h', finish.field);
    type('u', finish.field);
    closeFinish();
    gone(finish);
    assert.equal(doc.activeElement, body, 'the box it opened from gets no focus back');
    const next = key('n', { target: body });
    assert.equal(boxFor(next, doc), null, "the password's next letter is not the message box's");
    type('n', body);
    assert.equal(doc.activeElement, body);
    // Until the member takes the page up again, by the pointer.
    point(body);
    assert.equal(boxFor(key('n', { target: body }), doc), box);

    // The same for a field in no dialog, as an edit whose message went.
    const edit = pane.appendChild(make('textarea'));
    edit.tagName = 'TEXTAREA';
    type('a', edit);
    edit.remove();
    assert.equal(boxFor(key('b', { target: body }), doc), null);
    type('Escape', body);
    assert.equal(boxFor(key('b', { target: body }), doc), box, 'Escape is the member taking the page up again too');

    // A press of Enter in the dialog, as on its button, is the member's
    // close: the focus goes back.
    const d = dialog();
    const close = modal(d.layer, opener);
    type('Enter', d.card);
    close();
    assert.equal(doc.activeElement, opener);
    delete globalThis.matchMedia;
});

test('a field that had the focus as its layer closed under the member counts as typed in, though no key came yet: their next keys reach no message box until they take the page up again', () => {
    const { doc, make, body, pane, opener, dialog, point, type } = tree();
    const box = pane.appendChild(make('textarea'));
    box.setAttribute('data-message-box', '');
    box.tagName = 'TEXTAREA';
    box.getClientRects = () => [{}];
    box.closest = () => null;
    doc.querySelectorAll = (sel) => (sel === '[data-message-box]' ? [box] : []);
    doc.getElementById = () => null;
    globalThis.matchMedia = () => ({ matches: false });
    // A browser takes the focus off what leaves the page.
    const gone = (d) => {
        d.layer.remove();
        if (!doc.activeElement?.isConnected) doc.activeElement = body;
    };
    const letter = () => boxFor(key('n', { target: body }), doc);
    const field = (d) => Object.assign(d.field, { tagName: 'INPUT', type: 'text' });

    // A picker just opened, the focus in its field, and nothing typed yet
    // as its message is deleted: the name the member then types was its.
    opener.focus();
    const picker = dialog();
    const closePicker = modal(picker.layer, opener);
    field(picker).focus();
    closePicker();
    gone(picker);
    assert.equal(doc.activeElement, body);
    assert.equal(letter(), null, "the first letter is not the message box's");
    type('Enter', body);
    assert.equal(letter(), null, "nor one after an Enter, which was the layer's too");
    point(body);
    assert.equal(letter(), box, 'a press of the pointer takes the page up again');
    const again = dialog();
    const closeAgain = modal(again.layer, opener);
    field(again).focus();
    closeAgain();
    gone(again);
    assert.equal(letter(), null);
    type('Escape', body);
    assert.equal(letter(), box, 'as does Escape');

    // One with the focus on a button, or on the dialog itself, had no
    // text coming: a letter is the box's, as with nothing open.
    const asks = dialog();
    const closeAsks = modal(asks.layer, opener);
    assert.equal(doc.activeElement, asks.card);
    closeAsks();
    gone(asks);
    assert.equal(letter(), box);

    // One the member closed holds nothing back: the focus went where it
    // gives it, and a letter from there is the box's.
    const mine = dialog();
    const closeMine = modal(mine.layer, opener);
    field(mine).focus();
    point(mine.card);
    closeMine();
    gone(mine);
    assert.equal(doc.activeElement, opener);
    assert.equal(boxFor(key('n', { target: opener }), doc), box);

    // Nor one that closed under another, which still holds the focus.
    const under = dialog();
    const closeUnder = modal(under.layer, opener);
    field(under).focus();
    const over = dialog(under.card);
    const closeOver = modal(over.layer, under.field);
    closeUnder();
    point(over.card);
    closeOver();
    gone(under);
    assert.equal(letter(), box);
    delete globalThis.matchMedia;
});

// boxed is tree's page with a message box in view, on a desktop: gone
// takes a dialog off the page, as a browser does, the focus with it, and
// letter is the box a letter typed from at goes to.
function boxed() {
    const t = tree();
    const box = t.pane.appendChild(t.make('textarea'));
    box.setAttribute('data-message-box', '');
    box.tagName = 'TEXTAREA';
    box.getClientRects = () => [{}];
    box.closest = () => null;
    t.opener.tagName = 'BUTTON';
    t.doc.querySelectorAll = (sel) => (sel === '[data-message-box]' ? [box] : []);
    t.doc.getElementById = () => null;
    globalThis.matchMedia = () => ({ matches: false });
    const gone = (d) => {
        d.layer.remove();
        if (!t.doc.activeElement?.isConnected) t.doc.activeElement = t.body;
    };
    const letter = (at = t.body) => boxFor(key('n', { target: at }), t.doc);
    // dialog's, with its field a text field and a button beside it.
    const dialog = (parent) => {
        const d = t.dialog(parent);
        Object.assign(d.field, { tagName: 'INPUT', type: 'text' });
        d.button = d.card.appendChild(t.make('button'));
        d.button.tagName = 'BUTTON';
        return d;
    };
    return { ...t, box, gone, letter, dialog };
}

test('a dialog the member closes by Enter in a field they typed in gives the focus back, and a letter typed from there is the message box\'s', () => {
    const { doc, opener, dialog, type, gone, letter, box } = boxed();
    opener.focus();
    const d = dialog();
    const close = modal(d.layer, opener);
    d.field.focus();
    type('a', d.field);
    type('b', d.field);
    type('Enter', d.field);
    close();
    gone(d);
    assert.equal(doc.activeElement, opener, 'the focus back on what opened it');
    assert.equal(letter(opener), box, 'what they typed in is gone with their own close, and holds nothing back');
    delete globalThis.matchMedia;
});

// closes opens a dialog from the page's opener, has the member act in it,
// closes it wait seconds later by nothing of theirs, and says whether the
// focus went back to the opener and where a letter typed next goes.
function closes(page, act, wait = 0) {
    const { doc, body, opener, dialog, point, gone, letter, box } = page;
    opener.focus();
    const d = dialog();
    const close = modal(d.layer, opener);
    d.field.focus();
    act(d);
    later(wait);
    close();
    gone(d);
    const back = doc.activeElement === opener;
    const to = letter(back ? opener : body);
    // The member takes the page up again, for the next.
    point(body);
    return [back, to === box ? 'box' : 'nothing'];
}

test('a press on a button in a layer is the member\'s close of it for five seconds: one closed six seconds later, by nothing of theirs, gives no focus back', () => {
    const page = boxed();
    const { point } = page;
    assert.deepEqual(closes(page, (d) => point(d.button)), [true, 'box'], 'a press on a button, as Save');
    assert.deepEqual(closes(page, (d) => point(d.button), 4), [true, 'box'], 'whose den answered four seconds on');
    assert.deepEqual(closes(page, (d) => point(d.button), 6), [false, 'nothing'], 'six seconds on, something else closed it');
    assert.deepEqual(closes(page, (d) => point(d.card)), [true, 'box'], 'a press beside the dialog, on its backdrop');
    delete globalThis.matchMedia;
});

test('a press into a field of a layer is the start of typing, not a close: closed under the member with nothing typed, it gives no focus back and the next letter is no box\'s', () => {
    const page = boxed();
    const { point } = page;
    assert.deepEqual(closes(page, (d) => point(d.field)), [false, 'nothing']);
    assert.deepEqual(closes(page, (d) => {
        point(d.button);
        point(d.field);
    }), [false, 'nothing'], 'the last act counts');
    delete globalThis.matchMedia;
});

test('Enter and Space are the member\'s close of a layer, but a Space typed in a field, one five seconds old, or one with a character typed since', () => {
    const page = boxed();
    const { type } = page;
    assert.deepEqual(closes(page, (d) => type('Enter', d.button)), [true, 'box'], 'Enter');
    assert.deepEqual(closes(page, (d) => type(' ', d.button)), [true, 'box'], 'Space on a button');
    assert.deepEqual(closes(page, (d) => type(' ', d.field)), [false, 'nothing'], 'Space in a field types');
    assert.deepEqual(closes(page, (d) => type('Enter', d.field), 6), [false, 'nothing'], 'Enter, six seconds before');
    assert.deepEqual(closes(page, (d) => {
        type('Enter', d.field);
        type('x', d.field);
    }), [false, 'nothing'], 'a character typed since');
    assert.deepEqual(closes(page, (d) => type('Enter', d.button, { repeat: true })), [false, 'nothing'], 'a key held from before is no new act');
    delete globalThis.matchMedia;
});

test('a key with Ctrl or Meta held is the member\'s close of the layer on top, whatever has the focus, as Ctrl+K closes the switcher from its box', () => {
    const page = boxed();
    const { body, type } = page;
    const chord = (k, more) => (d) => type(k, d.field, more);
    assert.deepEqual(closes(page, chord('k', { ctrlKey: true })), [true, 'box'], "Ctrl+K, the focus in the layer's field");
    assert.deepEqual(closes(page, chord('/', { metaKey: true })), [true, 'box'], 'with Meta');
    assert.deepEqual(closes(page, () => type('k', body, { ctrlKey: true })), [true, 'box'], 'with the focus on the page');
    assert.deepEqual(closes(page, (d) => {
        type('a', d.field);
        type('k', d.field, { ctrlKey: true });
    }), [true, 'box'], "typed in, then closed by its key: the letters after are the box's");
    assert.deepEqual(closes(page, chord('k', { ctrlKey: true }), 6), [false, 'nothing'], 'six seconds before');
    assert.deepEqual(closes(page, chord('Control', { ctrlKey: true })), [false, 'nothing'], "Ctrl's own press is no key with it");
    assert.deepEqual(closes(page, chord('@', { ctrlKey: true, altKey: true, getModifierState: (m) => m === 'AltGraph' })), [false, 'nothing'], 'AltGr types a character');
    assert.deepEqual(closes(page, chord('k', { altKey: true })), [false, 'nothing'], 'Alt alone is no such key');
    assert.deepEqual(closes(page, chord('k', { ctrlKey: true, repeat: true })), [false, 'nothing'], 'nor is one held from before a new act');
    delete globalThis.matchMedia;
});

test('a layer the history says the member closed, by Escape or Back, gives the focus back whatever they did in it, and what they typed in it holds nothing back', () => {
    const { doc, body, opener, dialog, type, gone, letter, box } = boxed();
    opener.focus();
    const d = dialog();
    const close = modal(d.layer, opener);
    d.field.focus();
    type('a', d.field);
    close(true);
    gone(d);
    assert.equal(doc.activeElement, opener);
    assert.equal(letter(opener), box);

    // Said false, it goes by what the member did in it.
    opener.focus();
    const under = dialog();
    const closeUnder = modal(under.layer, opener);
    under.field.focus();
    type('a', under.field);
    closeUnder(false);
    gone(under);
    assert.equal(doc.activeElement, body);
    assert.equal(letter(), null);
    delete globalThis.matchMedia;
});

test('what erases is typing in a field, as is each key of a composition and the Enter that confirms a conversion, in every shape a browser gives it: none is a close, and each ends an Enter\'s turn as one', () => {
    const page = boxed();
    const { type } = page;
    const after = (k, more) => (d) => {
        type('Enter', d.field);
        type(k, d.field, more);
    };
    assert.deepEqual(closes(page, after('Backspace')), [false, 'nothing'], 'Backspace, as on what a den refused');
    assert.deepEqual(closes(page, after('Delete')), [false, 'nothing'], 'Delete');
    assert.deepEqual(closes(page, after('Backspace', { ctrlKey: true })), [false, 'nothing'], 'a word erased, with Ctrl held');
    assert.deepEqual(closes(page, (d) => type('Process', d.field, { isComposing: true, keyCode: 229 })), [false, 'nothing'], "a composition's key");
    assert.deepEqual(closes(page, (d) => type('Enter', d.field, { isComposing: true, keyCode: 229 })), [false, 'nothing'], 'the Enter that confirms a conversion, composing');
    assert.deepEqual(closes(page, (d) => type('Process', d.field, { keyCode: 229 })), [false, 'nothing'], "told as Process, as a composition's first key is");
    assert.deepEqual(closes(page, (d) => type('Enter', d.field, { keyCode: 229 })), [false, 'nothing'], 'and after the composition ended, as Safari tells it');
    assert.deepEqual(closes(page, after('Enter', { isComposing: true })), [false, 'nothing'], "a conversion confirmed since ends an Enter's turn too");
    delete globalThis.matchMedia;
});

test("a dialog closed with the focus in a password's field is the member's close only where the history says so: an Enter its den refused hands the password typed again to nothing", () => {
    const page = boxed();
    const { doc, body, opener, dialog, type, point, gone, letter, box } = page;
    const secret = (act) => (d) => {
        d.field.setAttribute('type', 'password');
        act(d);
    };
    assert.deepEqual(closes(page, secret((d) => type('Enter', d.field))), [false, 'nothing'], 'Enter in it, the den closing its dialog a moment later');
    assert.deepEqual(closes(page, secret((d) => {
        type('Enter', d.field);
        type('a', d.field, { ctrlKey: true });
    })), [false, 'nothing'], 'all of it selected since, to type it again');
    assert.deepEqual(closes(page, secret((d) => point(d.button))), [false, 'nothing'], 'a press on its button that left the focus in the field, as some browsers do');
    assert.deepEqual(closes(page, secret((d) => {
        point(d.button);
        d.button.focus();
    })), [true, 'box'], 'with the focus on its button, the press is their close');

    // Escape and Back are theirs wherever the focus is.
    opener.focus();
    const d = dialog();
    d.field.setAttribute('type', 'password');
    const close = modal(d.layer, opener);
    d.field.focus();
    type('h', d.field);
    close(true);
    gone(d);
    assert.equal(doc.activeElement, opener);
    assert.equal(letter(opener), box);
    point(body);
    delete globalThis.matchMedia;
});

test("Enter on what is still in the page ends what the member was typing in, as a pick that closes its picker: on the page itself, the field gone from under them, it ends nothing", () => {
    const { make, body, pane, type, point, letter, box } = boxed();
    const search = () => Object.assign(pane.appendChild(make('input')), { tagName: 'INPUT', type: 'search' });

    // A picker that is no dialog: its search typed in, and Enter picks.
    const first = search();
    type('t', first);
    type('Enter', first);
    first.remove();
    assert.equal(letter(), box, "the pick was theirs: the next letter is the message box's");

    // The same by Enter on one of its tiles.
    const second = search();
    const tile = pane.appendChild(make('button'));
    tile.tagName = 'BUTTON';
    type('t', second);
    type('Enter', tile);
    second.remove();
    tile.remove();
    assert.equal(letter(), box);

    // One that picks and stays, with Shift, a key held, and a conversion
    // confirmed end nothing.
    for (const more of [{ shiftKey: true }, { repeat: true }, { isComposing: true }]) {
        const field = search();
        type('t', field);
        type('Enter', field, more);
        field.remove();
        assert.equal(letter(), null, JSON.stringify(more));
        point(body);
    }

    // The field gone from under them, Enter lands on the page.
    const gone = search();
    type('t', gone);
    gone.remove();
    type('Enter', body);
    assert.equal(letter(), null, 'the letters after are still its');
    point(body);
    delete globalThis.matchMedia;
});

test("a click alone in the layer on top, as assistive technology presses a button for the member, is their close of it: not a script's, nor one into a field", () => {
    const page = boxed();
    const { click } = page;
    assert.deepEqual(closes(page, (d) => click(d.button)), [true, 'box'], 'a click with no press of the pointer or key before it');
    assert.deepEqual(closes(page, (d) => click(d.button), 6), [false, 'nothing'], 'six seconds before');
    assert.deepEqual(closes(page, (d) => click(d.button, { isTrusted: false })), [false, 'nothing'], "a script's click");
    assert.deepEqual(closes(page, (d) => click(d.field)), [false, 'nothing'], 'a click into a field');
    delete globalThis.matchMedia;
});

test('the dialog opened last stands over those open before it, wherever the page draws it', () => {
    const { app, pane, opener, dialog } = tree();
    // The second is drawn earlier in the page than the first.
    const first = dialog(pane);
    const second = dialog();
    app.insertBefore(second.layer, app.firstChild);
    const closeFirst = modal(first.layer, opener);
    const closeSecond = modal(second.layer, opener);
    assert.ok(Number(second.layer.style.zIndex) > Number(first.layer.style.zIndex), 'so the one that takes the keys is the one in sight');
    assert.ok(Number(first.layer.style.zIndex) > 50, "over the stylesheet's own");
    assert.ok(!second.layer.inert);
    closeSecond();
    const third = dialog();
    const closeThird = modal(third.layer, opener);
    assert.ok(Number(third.layer.style.zIndex) > Number(first.layer.style.zIndex));
    closeThird();
    closeFirst();
});

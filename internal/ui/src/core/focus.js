// The focus: where the keyboard's keys go. One place decides it, so a
// voice key, a dialog and the room's stage each keep their turn:
//
//   - A dialog over the page takes the focus as it opens, the page behind
//     it inert, and gives it back to what had it as the member closes it
//     (modal, which nav.js's useLayer calls for the layer whose element
//     takes its ref); one closed under them, as by a den's event, gives
//     it to nothing.
//   - Escape closes what's on top, one layer a press: the window hears it
//     last, after whatever is open inside a layer took it for itself.
//   - A key that types, with nothing open and the focus on nothing that
//     takes keys, goes to the message box in view. A voice key bound to it
//     took its default first, and the room's stage keeps what it holds.
//   - The message box takes the focus by itself only where that raises no
//     keyboard on the screen (soft), and not while a password's field the
//     member was in is gone from under them (passwordGone).

import { hasKeys } from './platform.js';
import { coarse } from './touch.js';

// LAYERS are what shows over the page that Esc closes: dialogs, a
// profile card and the emoji picker among them, menus, a sheet and a
// completion's list.
const LAYERS = '[role="dialog"], [role="menu"], [role="listbox"], [data-sheet]';

// layerOpen says whether a layer shows, of those the page keeps: one
// hidden has no box.
export function layerOpen(doc) {
    return [...doc.querySelectorAll(LAYERS)].some((el) => el.getClientRects().length > 0);
}

// soft says whether a field given the focus raises a keyboard on the
// screen, as on a touch screen and in Android's app: there the message
// box waits for a tap.
export function soft(win = globalThis) {
    return coarse(win) || !hasKeys(win.document);
}

// messageBox is the message box in view: one that shows, in no pane the
// phone layout holds off screen.
export function messageBox(doc) {
    for (const el of doc?.querySelectorAll?.('[data-message-box]') || []) {
        if (!el.disabled && el.getClientRects().length > 0 && !el.closest('[inert]')) return el;
    }
    return null;
}

// toBox gives the message box in view the focus, where that raises no
// keyboard and no dialog is over it, and says whether it did.
function toBox(win) {
    const doc = win?.document;
    if (!doc || soft(win) || modals.length > 0) return false;
    const box = messageBox(doc);
    box?.focus({ preventScroll: true });
    return !!box;
}

// focusBox gives the message box in view the focus, as after an edit or a
// jump whose button goes, and says whether it did: not where that would
// raise a keyboard, nor under anything open, a menu or a picker among it.
export function focusBox(win = globalThis.window) {
    return !!win?.document && !layerOpen(win.document) && toBox(win);
}

// UNTYPED are the inputs a letter does nothing in.
const UNTYPED = ['checkbox', 'radio', 'range', 'button', 'submit', 'reset', 'color', 'file', 'image'];
// KEEPS is what holds keys of its own with the focus: the room's stage,
// which answers YouTube's.
const KEEPS = '[data-room-stage]';

// takesKeys says whether el, with the focus, takes a letter itself: a
// field, a video or a sound's own controls, or what keeps its keys.
function takesKeys(el) {
    if (!el?.tagName) return false;
    if (el.isContentEditable || ['TEXTAREA', 'SELECT', 'VIDEO', 'AUDIO'].includes(el.tagName)) return true;
    if (el.tagName === 'INPUT') return !UNTYPED.includes(el.type);
    return !!el.closest?.(KEEPS);
}

// types says whether a keydown types a character: one key, with no
// modifier but Shift or AltGr, outside a composition. A space types
// nothing a message starts with, and scrolls a page.
export function types(e) {
    return !e.defaultPrevented && !e.isComposing && !e.repeat && character(e);
}

// character says whether a key's press is of one character, a space
// aside, with no modifier but Shift or AltGr.
function character(e) {
    if (typeof e.key !== 'string' || [...e.key].length !== 1 || e.key === ' ') return false;
    const altGr = !!e.getModifierState?.('AltGraph');
    return !e.metaKey && (altGr || (!e.ctrlKey && !e.altKey));
}

// typedIn is the field the member last typed into, or had the focus in
// as its layer closed under their hands, until their next press of the
// pointer or Escape, their Enter on what's still in the page, or their
// own close of a layer. While it stands and is gone from the page, as a
// dialog's field a den's event closed under their hands, or an edit whose
// message was deleted, the keys they go on typing were meant for it: none
// goes to the message box, where Enter would send them.
let typedIn = null;

// underHands counts the field that has the focus as typed in, though no
// key came yet: the page is about to take it away by no act of the
// member's, as the Unlock screen goes once the keyring opens Dens.
export function underHands(doc = globalThis.document) {
    const at = doc?.activeElement;
    if (takesKeys(at)) typedIn = at;
}

// passwordGone says whether the field the member was typing in was a
// password's and is gone from the page. A message box then leaves the
// focus where it is as its pane is made, where it otherwise takes it,
// since what they go on typing is the rest of a password. Any other
// field's keys are held back by boxFor alone, so a move of the member's
// own, as Alt+↓ from an edit, still ends with the focus in the box.
export function passwordGone() {
    return !!typedIn && !typedIn.isConnected && typedIn.getAttribute?.('type') === 'password';
}

// composing says whether a keydown is an input method's: each key of a
// composition, and the Enter that confirms a conversion, which one
// browser tells as composing, another as Process, and a third after the
// composition ended, with the key code they all give it.
function composing(e) {
    return !!e.isComposing || e.key === 'Process' || e.keyCode === 229;
}

// ERASES are the keys that take text out of a field.
const ERASES = ['Backspace', 'Delete'];

// chord says whether a keydown is of a key with Ctrl or Meta held, which
// types no character: not AltGr's, which Windows reports as Ctrl and Alt,
// nor the press of Ctrl or Meta itself.
function chord(e) {
    return (e.ctrlKey || e.metaKey) && !e.getModifierState?.('AltGraph') && !['Control', 'Meta', 'OS', 'Alt', 'Shift', 'AltGraph'].includes(e.key);
}

// boxFor is the message box a keydown goes to, or null: a key that
// types, the focus on nothing that takes keys, nothing open, and no field
// the member was typing in gone from under them.
export function boxFor(e, doc) {
    if (!types(e) || takesKeys(e.target) || layerOpen(doc)) return null;
    // A player full screen covers the box: a key pressed over it, as a
    // player's f or m by habit, is not a message's.
    if (doc.fullscreenElement) return null;
    if (typedIn && !typedIn.isConnected) return null;
    return messageBox(doc);
}

// listenForFocus listens on win, the page's own window, for a key that
// types, which goes to the message box, and for Escape, which escape
// takes to the layer on top, saying whether one was open. It hears a key
// last, so what took the key's default before it keeps it. It returns a
// function that stops.
export function listenForFocus(win, escape) {
    // What the member does is noted first, as each press goes down: which
    // field they type in, and when their last act in the dialog on top
    // was one that may close it (see closedBy), 0 once it's another.
    const top = () => modals[modals.length - 1];
    const down = (e) => {
        typedIn = null;
        const m = top();
        // A press into a field is the start of typing, not a close.
        if (m && m.el.contains(e.target)) m.acted = takesKeys(e.target) ? 0 : performance.now();
    };
    const noted = (e) => {
        const m = top();
        const at = e.target;
        const within = !!m && !!at?.tagName && m.el.contains(at);
        if (takesKeys(at) && (composing(e) || character(e) || e.key === ' ' || ERASES.includes(e.key))) {
            // What erases is typing as much as a character is, and so is
            // an input method's every key: none of them closes a layer.
            typedIn = at;
            if (within) m.acted = 0;
        } else if (e.key === 'Escape') {
            typedIn = null;
        } else if (!e.repeat) {
            // Enter on what's still in the page ends what they typed in,
            // as a pick that closes its picker. With the field gone from
            // under them it lands on the page itself, and ends nothing.
            if (e.key === 'Enter' && !e.shiftKey && at?.tagName && at !== win.document.body) typedIn = null;
            // A key of the page's own closes a layer whatever has the
            // focus, as Ctrl+K does the switcher from its box. One held
            // is no new act.
            if (m && (chord(e) || ((e.key === 'Enter' || e.key === ' ') && within))) m.acted = performance.now();
        }
    };
    // A press that assistive technology makes for the member comes as a
    // click alone, which a script's is not.
    const clicked = (e) => {
        const m = top();
        if (m && e.isTrusted !== false && e.target?.tagName && m.el.contains(e.target) && !takesKeys(e.target)) m.acted = performance.now();
    };
    const keydown = (e) => {
        if (e.defaultPrevented) return;
        if (e.key === 'Escape' && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && !e.isComposing) {
            // A key held closes one layer, not each in turn.
            if (!e.repeat && escape()) e.preventDefault();
            return;
        }
        // The key's own default then types into the box.
        boxFor(e, win.document)?.focus({ preventScroll: true });
    };
    win.addEventListener('pointerdown', down, true);
    win.addEventListener('click', clicked, true);
    win.addEventListener('keydown', noted, true);
    win.addEventListener('keydown', keydown);
    return () => {
        win.removeEventListener('pointerdown', down, true);
        win.removeEventListener('click', clicked, true);
        win.removeEventListener('keydown', noted, true);
        win.removeEventListener('keydown', keydown);
    };
}

// The dialogs open over the page, the one on top last, each with when
// the member's last act in it was one that may close it; and what of the
// page is inert behind the one on top, which is all this made so.
const modals = [];
const behind = new Set();
// Z is where a layer stands by its stylesheet, z-50.
const Z = 50;

// inside says whether a document's focus is in el.
const inside = (el, doc) => !!doc.activeElement && doc.activeElement !== doc.body && el.contains(doc.activeElement);

// dialogOf is what of a layer takes the focus: its dialog, which may be
// the layer itself or stand in its backdrop.
function dialogOf(el) {
    if (el.getAttribute('role') === 'dialog') return el;
    return el.querySelector('[role="dialog"]') || el;
}

// screen makes inert all of the page but the dialog on top: beside it and
// beside each of its ancestors, since a dialog is drawn where it was
// opened, inside the pane that holds it. Each change starts again from
// nothing, so dialogs may close in any order. One of the frame's panes is
// inert or not as the phone layout has it on screen, which is the frame's
// to say and may change under a dialog: what the pane holds is made inert
// in its place.
function screen() {
    for (const el of behind) el.inert = false;
    behind.clear();
    const top = modals[modals.length - 1];
    if (!top) return;
    const hide = (el) => {
        if (el.inert) return;
        el.inert = true;
        behind.add(el);
    };
    for (let at = top.el; at.parentElement && at !== at.ownerDocument.body; at = at.parentElement) {
        for (const beside of at.parentElement.children) {
            if (beside === at) continue;
            if (beside.hasAttribute('data-pane')) [...beside.children].forEach(hide);
            else hide(beside);
        }
    }
}

// SOON is how long after the member's last act in a layer its closing
// still counts as theirs, in ms: a Save whose den is slow to answer closes
// its dialog that much later.
const SOON = 5000;

// closedBy says whether the member closed the layer m. They did where the
// history says so, asked, since Escape and Back are theirs alone; and for
// the closes it can't see, a ✕, a backdrop, Cancel, Save, a row's pick
// and the page's keys that close a layer, where their last act in it, at
// most SOON before, was a press of the pointer off its fields, a click,
// Enter, Space or a key with Ctrl or Meta, with nothing typed since. Any
// other close is a den's event's, another member's or a timer's. With
// the focus in a password's field only the history says: the Enter a den
// refused looks like the one it took, and the password typed again must
// go to nothing.
function closedBy(m, asked) {
    if (asked) return true;
    const at = m.el.ownerDocument.activeElement;
    if (at?.tagName === 'INPUT' && at.getAttribute('type') === 'password' && m.el.contains(at)) return false;
    return m.acted > 0 && performance.now() - m.acted <= SOON;
}

// handBack gives the focus a layer the member closed held back to opener,
// where it's still there to take it, or to the dialog now on top, or the
// message box. A focus that has since gone elsewhere stays.
function handBack(el, opener) {
    const doc = el.ownerDocument;
    if (doc.activeElement && doc.activeElement !== doc.body && !el.contains(doc.activeElement)) return;
    const top = modals[modals.length - 1];
    // The body had it where what opened the layer went as it opened, as a
    // menu's row does: that's nothing to give it back to.
    if (opener?.isConnected && opener !== doc.body && !el.contains(opener) && (!top || top.el.contains(opener))) {
        opener.focus({ preventScroll: true });
        if (doc.activeElement === opener) return;
    }
    // The layer closing is still drawn, so this doesn't ask what's open.
    if (top) enter(top.el);
    else toBox(doc.defaultView);
}

// enter gives a layer the focus, unless something in it has it: its
// dialog itself, which a key then leaves for its first control.
function enter(el) {
    if (inside(el, el.ownerDocument)) return;
    const dialog = dialogOf(el);
    if (!dialog.hasAttribute('tabindex')) dialog.setAttribute('tabindex', '-1');
    dialog.focus({ preventScroll: true });
}

// modal has el, a layer open over the page, hold the focus until the
// function it returns is called, with whether the history says the
// member asked it to close: the page behind it is inert, the focus goes
// into it, and comes back to opener as the member closes it. One closed
// under their hands, as by a den's event, another member or a timer,
// leaves the focus on the page, since the keys they press next, an Enter
// among them, were meant for it; and a field of its that had the focus
// counts as typed in, though no key came yet (see typedIn).
export function modal(el, opener) {
    // The one opened last is the one on top, in what it draws over too:
    // each stands a step over those open before it, wherever the page
    // draws it, so the dialog the member sees is the one that takes their
    // keys.
    const m = { el, acted: 0, z: Math.max(Z, ...modals.map((x) => x.z)) + 1 };
    el.style.zIndex = String(m.z);
    modals.push(m);
    screen();
    enter(el);
    return (asked = false) => {
        const at = modals.indexOf(m);
        if (at < 0) return;
        modals.splice(at, 1);
        screen();
        const top = at === modals.length;
        const doc = el.ownerDocument;
        if (closedBy(m, asked)) {
            // Their own close ends what they were typing in: the letters
            // after it are the page's.
            typedIn = null;
            if (top) handBack(el, opener);
        } else if (top && inside(el, doc)) {
            underHands(doc);
        }
    };
}

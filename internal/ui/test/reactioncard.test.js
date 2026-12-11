// A reaction's card, drawn without a browser: shown on hover with a
// mouse and on keyboard focus, with the emoji large, its name and fifteen
// who reacted, then how many more; kept open by a long press or a long
// click, whose click doesn't react, and then listing everyone; closed by
// Escape or a press outside; a sheet on the phone layout; names as text; a
// DM's emoji and one the den hasn't, by name.

import { browser, findAll, has, layout, settle, until } from './page.js';
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { h, render as mount } from 'preact';
import { Reactions } from '../src/chat/reactions.jsx';
import { EmojiContext, denEmoji } from '../src/chat/denemoji.jsx';
import { setEmojiList } from '../src/chat/emoji.js';
import list from '../assets/emoji.json';

browser.open('/');

// The document's listeners, which page.js leaves out. fire calls them as a
// browser does, the capturing ones first, and stops where one stops the
// event; phase 'capture' calls those alone, as on an event's way down.
const heard = [];
const capturing = (how) => how === true || !!how?.capture;
document.addEventListener = (type, fn, how) => heard.push({ type, fn, capture: capturing(how) });
document.removeEventListener = (type, fn, how) => {
    const at = heard.findIndex((l) => l.type === type && l.fn === fn && l.capture === capturing(how));
    if (at >= 0) heard.splice(at, 1);
};
function fire(type, init = {}, phase = 'all') {
    const e = {
        type, defaultPrevented: false, stopped: false, ...init,
        preventDefault() {
            this.defaultPrevented = true;
        },
        stopPropagation() {
            this.stopped = true;
        },
    };
    const of = heard.filter((l) => l.type === type);
    for (const l of [...of.filter((x) => x.capture), ...(phase === 'capture' ? [] : of.filter((x) => !x.capture))]) {
        if (e.stopped) break;
        l.fn(e);
    }
    return e;
}

// The card's listeners on the document come with its effects, after it
// draws, so a test waits for them before it presses as a member would.
const listens = (type) => until(() => heard.some((l) => l.type === type), `the document's ${type} listener`);

// A press outside the card asks whether the card holds where it landed,
// which an element here answers through its parents.
Object.getPrototypeOf(document.createElement('div')).contains = function contains(n) {
    for (let at = n; at; at = at.parentNode) if (at === this) return true;
    return false;
};

// A pointer's press, release and click on node, as a browser sends them:
// the document hears each on its way down first.
const pointer = (node, pointerType) => ({ target: node, button: 0, isPrimary: true, pointerId: 1, pointerType, clientX: 5, clientY: 5 });
function down(node, pointerType) {
    fire('pointerdown', pointer(node, pointerType), 'capture');
    node.dispatch('pointerdown', { ...pointer(node, pointerType), stopPropagation() {} });
}
function up(node, pointerType) {
    fire('pointerup', pointer(node, pointerType), 'capture');
    node.dispatch('pointerup', pointer(node, pointerType));
}
function clickAt(node) {
    if (fire('click', { target: node }, 'capture').stopped) return;
    node.dispatch('click', { target: node, preventDefault() {} });
}

const root = document.createElement('div');
after(() => mount(null, root));

const WAVE = { id: '2', name: 'wave', image: { id: '92', width: 64, height: 64 } };
const names = {};
const toggled = [];
function draw(m, emoji = denEmoji('d1', [WAVE], { emojis: 10 })) {
    mount(h(EmojiContext.Provider, { value: emoji }, h(Reactions, {
        m, me: { id: '1' }, nameOf: (id) => names[id] ?? `M${id}`, canReact: true,
        onToggle: (c, on) => toggled.push(`${c.key}${on ? '+' : '-'}`), onAdd() {},
    })), root);
}

const chip = (key) => root.find(has('data-reaction', key));
const card = () => root.find(has('data-reaction-card'));
const kept = () => !!card() && 'data-kept' in card().attributes;
const part = (name) => card().find(has(name));
const who = () => findAll(part('data-card-who'), (n) => n.localName === 'li' && !('data-card-more' in n.attributes)).map((n) => n.textContent);
const more = () => part('data-card-who').find(has('data-card-more'))?.textContent ?? null;
const rows = () => findAll(part('data-card-who'), (n) => n.localName === 'li').length;
const hover = (node) => node.dispatch('pointerenter', { pointerType: 'mouse' });
const leave = (node) => node.dispatch('pointerleave', { pointerType: 'mouse' });

// Twenty reacted with 👍, the member eighth, which a chip's label and a
// shown card name fifteen of, and a kept card all of.
const many = Array.from({ length: 20 }, (_, i) => String(i + 2)).map((id) => (id === '9' ? '1' : id));
const everyone = ['You', ...many.filter((id) => id !== '1').map((id) => `M${id}`)];
const message = { id: '5', channel_id: '2', author_id: '3', revision: 1, text: 'hi', reactions: [{ emoji: '👍', members: many }, { emoji_id: '2', members: ['3'] }] };

test('a hover shows the card: the emoji large, fifteen who reacted, You first, then how many more, and its name once the list of emoji is in', async () => {
    draw(message);
    assert.ok(!card());
    chip('u:👍').dispatch('pointerenter', { pointerType: 'touch' });
    await settle();
    assert.ok(!card(), 'a finger has no hover');

    hover(chip('u:👍'));
    await until(() => card(), 'the card on hover');
    assert.equal(card().attributes['data-reaction-card'], 'u:👍');
    assert.equal(kept(), false);
    assert.match(card().attributes.class, /\bfixed\b/, 'fixed to the window, where no pane clips it');
    assert.match(card().attributes.class, /\bpointer-events-none\b/, 'shown, it takes no pointer');
    assert.equal(part('data-card-emoji').textContent, '👍');
    assert.ok(!part('data-card-name'), 'no name before the list of emoji loads');
    assert.deepEqual(who(), everyone.slice(0, 15), 'fifteen, You first');
    assert.equal(more(), 'and 5 more');
    assert.equal(rows(), 16, 'and nothing past them');
    assert.match(part('data-card-who').attributes.class, /\boverflow-hidden\b/, 'a list that takes no pointer has no scroll bar');
    assert.doesNotMatch(part('data-card-who').attributes.class, /overflow-y-auto|max-h-/);
    assert.match(chip('u:👍').attributes['aria-label'], /^👍, 20: You, M2, .* and 5 more reacted with 👍$/, "the chip's label says who, as it did");
    leave(chip('u:👍'));
    await until(() => !card(), 'gone as the mouse leaves');

    setEmojiList(list);
    hover(chip('u:👍'));
    await until(() => card(), 'the card again');
    assert.equal(part('data-card-name').textContent, 'thumbs up');
    leave(chip('u:👍'));
    await until(() => !card(), 'gone again');
});

test("keyboard focus shows the card, a click's focus doesn't, and a den's emoji shows its image", async () => {
    draw(message);
    const b = chip('d:2');
    b.dispatch('Focus', { currentTarget: b });
    await settle();
    assert.ok(!card(), "a click's focus shows nothing");
    b.matches = (what) => what === ':focus-visible';
    b.dispatch('Focus', { currentTarget: b });
    await until(() => card(), 'the card on keyboard focus');
    assert.equal(card().attributes['data-reaction-card'], 'd:2');
    assert.ok(part('data-card-emoji').find(has('data-emoji', 'wave')), "the den's emoji as its image");
    assert.equal(part('data-card-name').textContent, ':wave:');
    // The card names the emoji, so neither picture brings a tooltip of
    // its own, which a hover would show beside the card.
    assert.equal(b.find(has('data-emoji', 'wave')).attributes.title, undefined, "the chip's emoji has no tooltip");
    assert.equal(part('data-card-emoji').find(has('data-emoji', 'wave')).attributes.title, undefined, "nor has the card's");
    assert.deepEqual(who(), ['M3']);
    await listens('keydown');
    const e = fire('keydown', { key: 'Escape' });
    await until(() => !card(), 'Escape hides it');
    assert.equal(e.defaultPrevented, false, "a card that's only shown leaves Escape to the page");
    b.dispatch('Focus', { currentTarget: b });
    await until(() => card(), 'the card on focus again');
    b.dispatch('Blur', {});
    await until(() => !card(), 'gone as the focus leaves');
    delete b.matches;
});

test("a finger's long press keeps the card, its click doesn't react, a press outside closes it, and a tap reacts and shows nothing", async () => {
    draw(message);
    toggled.length = 0;
    const c = chip('u:👍');
    down(c, 'touch');
    await until(() => kept(), 'kept by a long press');
    assert.doesNotMatch(card().attributes.class, /pointer-events-none/, 'kept, it takes the pointer');
    assert.deepEqual(who(), everyone, 'and lists everyone');
    assert.equal(more(), null);
    assert.match(part('data-card-who').attributes.class, /\boverflow-y-auto\b/, 'in a list that scrolls');
    await listens('click');
    up(c, 'touch');
    clickAt(c);
    assert.deepEqual(toggled, [], "the long press's click doesn't react");
    fire('pointerdown', { target: part('data-card-who') }, 'capture');
    await settle();
    assert.ok(kept(), 'a press inside keeps it');
    fire('pointerdown', { target: document.createElement('div') }, 'capture');
    await until(() => !card(), 'a press outside closes it');

    down(c, 'touch');
    up(c, 'touch');
    clickAt(c);
    assert.deepEqual(toggled, ['u:👍-'], 'a tap reacts');
    await settle(20);
    assert.ok(!card(), 'and shows nothing');
});

test("a long click keeps the card, its click doesn't react, Escape closes it, and a short click reacts", async () => {
    draw(message);
    toggled.length = 0;
    const c = chip('u:👍');
    hover(c);
    await until(() => card(), 'the card on hover');
    assert.equal(more(), 'and 5 more', 'shown, fifteen and how many more');
    down(c, 'mouse');
    await until(() => kept(), 'kept by a long click');
    assert.deepEqual(who(), everyone, 'kept, everyone');
    assert.equal(more(), null);
    await listens('click');
    up(c, 'mouse');
    clickAt(c);
    assert.deepEqual(toggled, [], "the long click's click doesn't react");
    leave(c);
    await settle();
    assert.ok(kept(), 'kept, it stays as the mouse goes to it');
    const e = fire('keydown', { key: 'Escape' });
    await until(() => !card(), 'Escape closes it');
    assert.equal(e.defaultPrevented, true, "a kept card takes Escape from the page's own");

    hover(c);
    down(c, 'mouse');
    up(c, 'mouse');
    clickAt(c);
    assert.deepEqual(toggled, ['u:👍-'], 'a short click reacts');
    leave(c);
    await until(() => !card(), 'gone as the mouse leaves');

    down(c, 'mouse');
    leave(c);
    await settle(600);
    assert.ok(!card(), "a hold that leaves the chip isn't a long click");
});

test("the phone layout's kept card is a sheet: the long press's click doesn't close it, and Back does", async () => {
    layout.wide = false;
    draw(message);
    const c = chip('u:👍');
    down(c, 'touch');
    await until(() => kept(), 'kept by a long press');
    const sheet = root.find(has('data-sheet'));
    assert.ok(sheet, 'as a sheet');
    assert.ok(sheet.contains(card()), 'the card in it');
    assert.equal(sheet.attributes.role, 'dialog');
    assert.equal(sheet.attributes['aria-label'], 'Who reacted with 👍');
    assert.equal(part('data-card-name').textContent, 'thumbs up');
    assert.deepEqual(who(), everyone, 'everyone');
    assert.equal(more(), null);
    await listens('click');
    up(c, 'touch');
    clickAt(sheet.parentNode);
    await settle();
    assert.ok(kept(), "the long press's click, let go over the sheet's backdrop, leaves it open");
    browser.back();
    await until(() => !card(), 'Back closes it');

    down(c, 'touch');
    await until(() => kept(), 'kept again');
    await listens('click');
    up(c, 'touch');
    clickAt(c);
    fire('keydown', { key: 'Escape' });
    await until(() => !card(), 'Escape closes it');
    layout.wide = true;
});

test('a shown card names fifteen alone, and the sixteenth as one more', async () => {
    const ids = (n) => Array.from({ length: n }, (_, i) => String(i + 2));
    draw({ ...message, reactions: [{ emoji: '🔥', members: ids(15) }, { emoji: '🎉', members: ids(16) }] });
    hover(chip('u:🔥'));
    await until(() => card(), "fifteen's card");
    assert.deepEqual(who(), ids(15).map((id) => `M${id}`));
    assert.equal(more(), null, 'no more to say');
    leave(chip('u:🔥'));
    await until(() => !card(), 'gone');
    hover(chip('u:🎉'));
    await until(() => card(), "sixteen's card");
    assert.deepEqual(who(), ids(15).map((id) => `M${id}`));
    assert.equal(more(), 'and 1 more');
    leave(chip('u:🎉'));
    await until(() => !card(), 'gone');
});

test("names are text, never markup, and a long one wraps inside the card", async () => {
    names['7'] = '<img src=x onerror=alert(1)>';
    names['8'] = 'W'.repeat(300);
    draw({ ...message, reactions: [{ emoji: '🎉', members: ['7', '8'] }] });
    hover(chip('u:🎉'));
    await until(() => card(), 'the card');
    assert.deepEqual(who(), [names['7'], names['8']]);
    assert.equal(card().find((n) => n.localName === 'img'), null, 'no element of a name');
    for (const li of findAll(part('data-card-who'), (n) => n.localName === 'li')) {
        assert.deepEqual(li.childNodes.map((n) => n.nodeType), [3], 'one text node');
        assert.match(li.attributes.class, /\bbreak-words\b/);
    }
    leave(chip('u:🎉'));
    await until(() => !card(), 'gone');
});

test("a DM's reactions show the den's emoji by the name its set holds, and one the den hasn't, or with emoji off, as that name", async () => {
    const dm = { id: '8', channel_id: '40', revision: 1, text: 'hi', dm_reactions: [{ member_id: '9', revision: 1, emoji: ['party', 'wave'] }, { member_id: '1', revision: 1, emoji: ['wave'] }] };
    draw(dm);
    hover(chip('n:party'));
    await until(() => card(), "the gone emoji's card");
    assert.equal(part('data-card-emoji').textContent, ':party:');
    assert.equal(part('data-card-emoji').find((n) => n.localName === 'img'), null);
    assert.equal(part('data-card-name').textContent, ':party:');
    assert.deepEqual(who(), ['M9']);
    leave(chip('n:party'));
    await until(() => !card(), 'gone');

    hover(chip('n:wave'));
    await until(() => card(), "the den's emoji's card");
    assert.ok(part('data-card-emoji').find(has('data-emoji', 'wave')));
    assert.equal(part('data-card-name').textContent, ':wave:');
    assert.deepEqual(who(), ['You', 'M9']);
    leave(chip('n:wave'));
    await until(() => !card(), 'gone');

    draw(dm, denEmoji('d1', [WAVE], { emojis: 0 }));
    hover(chip('n:wave'));
    await until(() => card(), 'the card with emoji off');
    assert.equal(part('data-card-emoji').textContent, ':wave:');
    assert.equal(part('data-card-emoji').find((n) => n.localName === 'img'), null);
    leave(chip('n:wave'));
    await until(() => !card(), 'gone');
});

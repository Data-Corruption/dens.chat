// The list's smaller manners, in a channel's pane and a conversation's: a
// short list sits at the pane's foot, the first load's spinner waits
// before it shows, the faint words of a row read at 60%, and an edit's
// end hands the focus to the message box.

import { button, click, findAll, has, settle, spinner, until } from './page.js';
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { asked, box, channel, conversation, dens, fresh, loaded, root, row, rowOf, scroller, serveDen } from './listpane.js';
import { DENSITY_COMPACT, DENSITY_DEFAULT, setDensity } from '../src/appearance/density.js';

// The focus's owner finds the message box by its selector and its box,
// which the tests' DOM has neither of.
globalThis.document.querySelectorAll = (selector) => (selector === '[data-message-box]' ? findAll(root, has('data-message-box')) : []);
Object.getPrototypeOf(document.createElement('div')).getClientRects = () => [{}];
const desktop = globalThis.window.matchMedia;

afterEach(async () => {
    setDensity(DENSITY_DEFAULT);
    globalThis.window.matchMedia = desktop;
    await fresh();
});

const T0 = Date.UTC(2026, 0, 1, 12);
const PANES = [['a channel', channel], ['a conversation', conversation]];
const classes = (n) => (n.attributes.class || '').split(/\s+/);

for (const [name, open] of PANES) {
    test(`${name}: a list shorter than its pane sits at the pane's foot, over the room for who's typing`, async () => {
        serveDen('a', [row(1001, T0), row(1002, T0 + 1000)]);
        open();
        await loaded(2);
        const list = scroller();
        for (const c of ['flex', 'flex-col', 'overflow-y-auto']) assert.ok(classes(list).includes(c), `the list is a ${c}`);
        // What the list holds is one element, its first, which takes the
        // room over it: the start's line, the rows and the room under them.
        const content = list.childNodes[0];
        assert.equal(list.childNodes.length, 1);
        assert.ok(classes(content).includes('mt-auto'), 'pushed to the foot while shorter than the pane');
        assert.ok(classes(content).includes('pb-6'), "the room where who's typing shows");
        assert.match(content.textContent, /This is the start of/);
        assert.ok(content.contains(rowOf(1001)) && content.contains(rowOf(1002)));
        // The foot, with the box, still follows the list.
        const pane = root.find(has('data-message-pane'));
        const after = pane.childNodes.slice(pane.childNodes.indexOf(list) + 1);
        assert.ok(after[0].localName === 'div' && after[0].contains(box()));
    });

    test(`${name}: the first load's spinner waits before it shows, and goes as the list comes`, async () => {
        serveDen('a', [row(1001, T0)]);
        const release = dens.a.hold();
        open();
        await settle(20);
        const spinners = findAll(scroller(), spinner);
        assert.equal(spinners.length, 1);
        assert.ok(classes(spinners[0].parentNode).includes('appear-late'), 'in what shows only after a wait');
        release();
        await loaded(1);
        assert.equal(findAll(scroller(), spinner).length, 0);
    });

    test(`${name}: a row's faint words read at 60%, its time, what marks an edit and the day among them`, async () => {
        const me = '1';
        serveDen('a', [
            row(1001, T0),
            row(1002, T0 + 1000),
            row(1003, T0 + 2000, { author_id: me, edited_at: T0 + 3000, editors: ['2'] }),
            row(1004, T0 + 4000, { reply_to: '900' }),
            row(1005, T0 + 5000, { expires_at: T0 + 3600_000 * 24 * 365 * 10 }),
        ]);
        for (const density of [DENSITY_DEFAULT, DENSITY_COMPACT]) {
            setDensity(density);
            open();
            await loaded(5);
            const words = scroller().textContent;
            assert.match(words, /\(edited\)/);
            assert.match(words, /\(shared\)/);
            assert.match(words, /The original message was deleted\./);
            const faint = (n) => classes(n).some((c) => /^text-base-content\/\d+$/.test(c) && Number(c.split('/')[1]) < 60);
            // The one thing fainter is a mark with no words: the timer on
            // a message that disappears.
            const fainter = findAll(scroller(), faint);
            assert.ok(fainter.length > 0, 'the timer shows');
            for (const n of fainter) assert.ok('data-disappears' in n.attributes && n.textContent === '', `${n.localName}.${n.attributes.class}: ${n.textContent}`);
            const sixty = findAll(scroller(), (n) => classes(n).includes('text-base-content/60')).map((n) => n.textContent.trim());
            assert.ok(sixty.includes('(edited)') && sixty.includes('(shared)') && sixty.includes('The original message was deleted.'));
            assert.ok(sixty.includes(new Date(T0).toLocaleDateString(undefined, { dateStyle: 'medium' })), "the day's line");
            const time = new Date(T0).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
            assert.ok(sixty.includes(time), "a row's time");
            await fresh();
            serveDen('a', dens.a.rows);
        }
    });

    test(`${name}: an edit's end, saved or cancelled, hands the focus to the message box, and Escape is the edit's alone`, async () => {
        serveDen('a', [row(1001, T0, { author_id: '1', text: 'my words' })]);
        open();
        await loaded(1);
        const editor = () => rowOf(1001).find((n) => n.localName === 'textarea');
        const edit = async () => {
            click(rowOf(1001).find(has('data-edit-button')));
            await until(() => !!editor() && document.activeElement === editor(), 'the edit, with the focus');
        };

        await edit();
        const hint = rowOf(1001).find((n) => n.textContent === 'Enter to save, Escape to cancel');
        assert.ok(classes(hint).includes('text-base-content/60'));
        let taken = false;
        editor().dispatch('keydown', { key: 'Escape', preventDefault: () => (taken = true) });
        await until(() => !editor(), 'the edit cancelled');
        assert.equal(document.activeElement, box());
        assert.equal(taken, true, "the press closes nothing else, and isn't the page's Escape");

        await edit();
        click(rowOf(1001).find(button('Cancel')));
        await until(() => !editor(), 'the edit cancelled by its button');
        assert.equal(document.activeElement, box());

        await edit();
        asked.length = 0;
        editor().value = 'my better words';
        editor().dispatch('input', { currentTarget: editor() });
        await settle();
        editor().dispatch('keydown', { key: 'Enter', preventDefault() {} });
        await until(() => !editor(), 'the edit saved');
        assert.deepEqual(asked.filter((a) => a.key.startsWith('PATCH ')).map((a) => a.body.text), ['my better words']);
        assert.equal(document.activeElement, box());

        // An edit that saves nothing new ends the same way.
        await edit();
        editor().dispatch('keydown', { key: 'Enter', preventDefault() {} });
        await until(() => !editor(), 'the edit ended');
        assert.equal(document.activeElement, box());
    });

    test(`${name}: on a touch screen an edit's end leaves the box alone, so no keyboard rises`, async () => {
        globalThis.window.matchMedia = (q) => ({ matches: q === '(pointer: coarse)', addEventListener() {}, removeEventListener() {} });
        serveDen('a', [row(1001, T0, { author_id: '1', text: 'my words' })]);
        open();
        await loaded(1);
        document.activeElement = null;
        click(rowOf(1001).find(has('data-edit-button')));
        await until(() => !!rowOf(1001).find((n) => n.localName === 'textarea'), 'the edit');
        click(rowOf(1001).find(button('Cancel')));
        await until(() => !rowOf(1001).find((n) => n.localName === 'textarea'), 'the edit cancelled');
        assert.notEqual(document.activeElement, box());
    });
}

test("a conversation's lines that name a den show its host at 60%", async () => {
    serveDen('a', [row(1001, T0)]);
    serveDen('b', [row(1001, T0 + 1000)]);
    conversation({}, {});
    await until(() => findAll(root, has('data-den-line')).length === 2, "each den's line");
    for (const host of findAll(root, has('data-den-host'))) assert.ok(classes(host).includes('text-base-content/60'), host.attributes.class);
});

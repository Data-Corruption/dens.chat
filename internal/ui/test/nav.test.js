import './dom.js';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { h, render as mount } from 'preact';
import { HOME, createNav, denTrail, dmTrail, holdLayout, paneOf, pathOf, placed, plan, readTrail, rooted, trailFor, useNarrow } from '../src/core/nav.js';

const list = (den) => ({ k: 'list', den });
const chan = (den, ch) => ({ k: 'chan', den, ch });
const side = (den, ch) => ({ k: 'side', den, ch });

test('an address opens the root, or a channel with the root and its den beneath it on the phone layout', () => {
    assert.deepEqual(trailFor('/', true), [HOME]);
    assert.deepEqual(trailFor('/settings', true), [HOME]);
    assert.deepEqual(trailFor('/den/abc', true), [HOME, list('abc')]);
    assert.deepEqual(trailFor('/den/abc/12', true), [HOME, list('abc'), chan('abc', '12')]);
    assert.deepEqual(trailFor('/den/abc/dms', true), [HOME], "a den's Direct messages tab is the DMs place now");
    assert.deepEqual(trailFor('/den/abc/collections', true), [HOME, chan('abc', 'collections')], "a den's personal collections are the DMs place's");
    assert.deepEqual(trailFor('/den/abc/channels/12/collections', true), [HOME, list('abc'), chan('abc', '12'), chan('abc', 'channels/12/collections')]);
    assert.deepEqual(trailFor('/den/abc', false), [HOME, chan('abc', '')], 'a wider window shows a den as one level');
    assert.deepEqual(trailFor('/den/abc/12', false), [HOME, chan('abc', '12')]);
    assert.deepEqual(trailFor('/den/abc/collections', false), [HOME, chan('abc', 'collections')]);
    assert.deepEqual(trailFor('/den/abc/channels/12/collections', false), [HOME, chan('abc', '12'), chan('abc', 'channels/12/collections')]);
    assert.equal(pathOf(trailFor('/den/abc/channels/12/collections', true)), '/den/abc/channels/12/collections');
    assert.deepEqual(denTrail('abc', '12', 'side', true), [HOME, list('abc'), chan('abc', '12'), side('abc', '12')]);
    assert.deepEqual(denTrail('abc', '12', 'side', false), [HOME, chan('abc', '12')]);
});

test("a trail's address is its screen's, under any layers, and its pane the den's", () => {
    assert.equal(pathOf([HOME]), '/');
    assert.equal(pathOf([HOME, list('abc')]), '/den/abc', "the list keeps the den's own address");
    assert.equal(pathOf([HOME, list('abc'), chan('abc', '12')]), '/den/abc/12');
    assert.equal(pathOf([HOME, chan('abc', '')]), '/den/abc');
    assert.equal(pathOf([HOME, list('abc'), chan('abc', '12'), side('abc', '12'), { k: 'layer', id: 3 }]), '/den/abc/12');
    assert.equal(pathOf([HOME, { k: 'layer', id: 1 }]), '/');
    assert.equal(paneOf([HOME, list('abc'), chan('abc', '12'), side('abc', '12'), { k: 'layer', id: 3 }]), 'side');
    assert.equal(paneOf([HOME, list('abc')]), 'list');
    assert.equal(paneOf([HOME, { k: 'layer', id: 1 }]), '');
});

test('a move goes back to where two trails part, then replaces and pushes', () => {
    const at = [HOME, list('a'), chan('a', '1')];
    assert.deepEqual(plan(at, [...at, side('a', '1')]), { back: 0, keep: 3, replace: false }, 'deeper: push');
    assert.deepEqual(plan(at, [HOME, list('a')]), { back: 1, keep: 2, replace: false }, 'up: back');
    assert.deepEqual(plan(at, [HOME, list('a'), chan('a', '2')]), { back: 0, keep: 2, replace: true }, 'beside: replace');
    assert.deepEqual(plan([...at, side('a', '1')], [HOME, list('a'), chan('a', '2')]), { back: 1, keep: 2, replace: true });
    assert.deepEqual(plan(at, [HOME, list('b'), chan('b', '5')]), { back: 1, keep: 1, replace: true }, 'another den');
    assert.deepEqual(plan(at, [HOME]), { back: 2, keep: 1, replace: false }, 'the root');
    assert.deepEqual(plan(at, at), { back: 0, keep: 3, replace: false }, 'there already');
    assert.deepEqual(plan([...at, { k: 'layer', id: 4 }], [HOME, list('a'), chan('a', '2')]), { back: 1, keep: 2, replace: true },
        'a move drops the layers over it');
});

test("an entry's state reads as a trail only as the page writes it", () => {
    assert.deepEqual(readTrail({ trail: [HOME, list('a')] }), [HOME, list('a')]);
    assert.equal(readTrail(null), null);
    assert.equal(readTrail({}), null);
    assert.equal(readTrail({ trail: [] }), null);
    assert.equal(readTrail({ trail: [list('a')] }), null, 'a trail starts at the root');
    assert.equal(readTrail({ trail: [HOME, { k: 'chan', den: 'a' }] }), null);
    assert.equal(readTrail({ trail: [HOME, { k: 'layer', id: 'x' }] }), null);
    assert.equal(readTrail({ trail: [HOME, { k: 'other' }] }), null);
});

// fakeWindow stands in for a browser's window: its history holds entries
// and moves through them a task later, as a browser's does, telling the
// page with popstate.
function fakeWindow(path, { wide = false, state = null } = {}) {
    const listeners = {};
    const win = {
        location: { pathname: path, hash: '' },
        matchMedia: () => ({ matches: wide }),
        addEventListener: (type, fn) => {
            (listeners[type] ||= []).push(fn);
        },
        entries: [{ state, path }],
        at: 0,
    };
    const set = (i) => {
        win.at = i;
        const [p, hash] = win.entries[i].path.split('#');
        win.location.pathname = p;
        win.location.hash = hash ? `#${hash}` : '';
    };
    win.history = {
        get state() {
            return win.entries[win.at].state;
        },
        pushState(s, _, p) {
            win.entries.splice(win.at + 1, Infinity, { state: s, path: p });
            set(win.at + 1);
        },
        replaceState(s, _, p) {
            win.entries[win.at] = { state: s, path: p };
            set(win.at);
        },
        go(delta) {
            setTimeout(() => {
                const to = win.at + delta;
                if (to < 0 || to >= win.entries.length) return;
                set(to);
                (listeners.popstate || []).forEach((fn) => fn({ state: win.entries[to].state }));
            }, 0);
        },
    };
    // back is the browser's Back, as a member presses it.
    win.back = () => win.history.go(-1);
    // load is a fragment's load on the page, as the Android app's shell
    // makes one: a new entry, then popstate.
    win.load = (fragment) => {
        win.entries.splice(win.at + 1, Infinity, { state: null, path: `${win.location.pathname}#${fragment}` });
        set(win.at + 1);
        (listeners.popstate || []).forEach((fn) => fn({ state: null }));
    };
    win.paths = () => win.entries.map((e) => e.path);
    return win;
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

test('a page opened at a channel on the phone layout puts the root and the list beneath it, and Back walks up them', async () => {
    const win = fakeWindow('/den/a/1');
    const nav = createNav(win);
    nav.start();
    assert.deepEqual(win.paths(), ['/', '/den/a', '/den/a/1']);
    assert.equal(win.at, 2);
    assert.equal(paneOf(nav.trail), 'chan');
    nav.den('a', '1', 'side');
    await settle();
    assert.deepEqual(win.paths(), ['/', '/den/a', '/den/a/1', '/den/a/1']);
    assert.equal(paneOf(nav.trail), 'side');
    const seen = [];
    nav.watch((t) => seen.push(`${paneOf(t) || 'root'} ${pathOf(t)}`));
    for (let i = 0; i < 3; i++) {
        win.back();
        await settle();
    }
    assert.deepEqual(seen, ['chan /den/a/1', 'list /den/a', 'root /']);
    assert.equal(win.at, 0, 'the root, which Back leaves the page from');
});

test('a channel opened from the list goes above it, another opened from a channel takes its place, and the DMs place is back at the root', async () => {
    const win = fakeWindow('/');
    const nav = createNav(win);
    nav.start();
    nav.open('/den/a');
    await settle();
    assert.deepEqual(win.paths(), ['/', '/den/a']);
    nav.den('a', '1', 'chan');
    await settle();
    nav.den('a', '2', 'chan');
    await settle();
    assert.deepEqual(win.paths(), ['/', '/den/a', '/den/a/2']);
    nav.den('a', '2', 'side');
    await settle();
    nav.den('a', '3', 'chan');
    await settle();
    assert.deepEqual(win.paths().slice(0, win.at + 1), ['/', '/den/a', '/den/a/3'], 'from the members, back to the channel, then beside it');
    nav.home();
    await settle();
    assert.equal(win.at, 0);
    assert.deepEqual(nav.trail, [HOME]);
});

test('a link into another den goes back to its list and opens the channel above it', async () => {
    const win = fakeWindow('/den/a/1');
    const nav = createNav(win);
    nav.start();
    nav.open('/den/b/7');
    await settle();
    assert.deepEqual(win.paths(), ['/', '/den/b', '/den/b/7']);
    assert.deepEqual(nav.trail, [HOME, list('b'), chan('b', '7')]);
});

test('in a wider window a den is one level, and its channels take turns in it', async () => {
    const win = fakeWindow('/', { wide: true });
    const nav = createNav(win);
    nav.start();
    nav.open('/den/a');
    await settle();
    nav.den('a', '1', 'chan');
    await settle();
    nav.den('a', '2', 'chan');
    await settle();
    assert.deepEqual(win.paths(), ['/', '/den/a/2']);
    win.back();
    await settle();
    assert.deepEqual(nav.trail, [HOME]);
});

test("a call's pane opens above the channel shown, so Back returns to it, and takes another call's pane's place", async () => {
    for (const wide of [false, true]) {
        const layout = wide ? 'a wider window' : 'the phone layout';
        const win = fakeWindow('/den/a/1', { wide });
        const nav = createNav(win);
        nav.start();
        nav.call('a', '9');
        await settle();
        assert.equal(pathOf(nav.trail), '/den/a/9', layout);
        assert.equal(paneOf(nav.trail), 'chan', layout);
        const at = win.at;
        nav.call('a', '9');
        await settle();
        assert.equal(win.at, at, `${layout}: its own call's pane again stays`);
        nav.call('a', '8');
        await settle();
        assert.equal(win.at, at, `${layout}: another call's pane takes its place`);
        assert.equal(pathOf(nav.trail), '/den/a/8', layout);
        win.back();
        await settle();
        assert.equal(pathOf(nav.trail), '/den/a/1', `${layout}: Back returns to the channel`);
    }
    // From the phone layout's list it goes above the list, as a channel
    // does, and from another den above that den's list.
    const win = fakeWindow('/den/a');
    const nav = createNav(win);
    nav.start();
    nav.call('a', '9');
    await settle();
    assert.deepEqual(win.paths(), ['/', '/den/a', '/den/a/9']);
    nav.call('b', '5');
    await settle();
    assert.deepEqual(win.paths(), ['/', '/den/b', '/den/b/5']);
    // The phone's panes keep it the call's pane, which the next call's
    // takes the place of.
    nav.den('b', '5', 'list', true);
    await settle();
    nav.den('b', '5', 'chan', true);
    await settle();
    nav.call('b', '6');
    await settle();
    assert.deepEqual(win.paths(), ['/', '/den/b', '/den/b/6']);
});

test('a swipe up a level goes back where the entry beneath is that level, and replaces where it is not', async () => {
    const win = fakeWindow('/den/a/1', { wide: true });
    const nav = createNav(win);
    nav.start();
    assert.deepEqual(win.paths(), ['/', '/den/a/1']);
    // The window narrows: the den's one level shows its channel, and the
    // list goes in its place, as nothing beneath it is a list.
    win.matchMedia = () => ({ matches: false });
    nav.den('a', '1', 'list');
    await settle();
    assert.deepEqual(win.paths(), ['/', '/den/a']);
    nav.den('a', '1', 'chan');
    await settle();
    nav.den('a', '1', 'list');
    await settle();
    assert.equal(win.at, 1, 'back to the list beneath');
    assert.deepEqual(win.paths(), ['/', '/den/a', '/den/a/1'], 'Forward returns to the channel');
});

test("Back closes a dialog, and the dialog's own closing takes its entry back", async () => {
    const win = fakeWindow('/den/a/1');
    const nav = createNav(win);
    nav.start();
    let closed = 0;
    nav.openLayer(() => closed++);
    await settle();
    assert.equal(win.entries.length, 4);
    assert.equal(win.location.pathname, '/den/a/1', 'a dialog keeps the address under it');
    win.back();
    await settle();
    assert.equal(closed, 1);
    assert.equal(paneOf(nav.trail), 'chan');
    assert.equal(win.at, 2);

    const id = nav.openLayer(() => closed++);
    await settle();
    assert.equal(win.at, 3);
    nav.closeLayer(id);
    await settle();
    assert.equal(win.at, 2, 'its entry taken back');
    assert.equal(closed, 1, 'not closed twice');
});

test('a dialog that refuses Back, as Manage with changes unsaved, stays with its entry', async () => {
    const win = fakeWindow('/');
    const nav = createNav(win);
    nav.start();
    let asked = 0;
    nav.openLayer(() => {
        asked++;
        return false;
    });
    await settle();
    win.back();
    await settle();
    assert.equal(asked, 1);
    assert.equal(win.at, 1, 'its entry back on');
    assert.equal(nav.trail.at(-1).k, 'layer');
});

test('Escape closes the layer on top alone, as its ✕ does, and one that refuses stays', async () => {
    const win = fakeWindow('/den/a/1');
    const nav = createNav(win);
    nav.start();
    assert.equal(nav.escape(), false, 'with nothing open, Escape is the page\'s');
    const closed = [];
    const under = nav.openLayer(() => closed.push('under'));
    // A dialog's own closing takes its entry back, as its component does.
    const over = nav.openLayer(() => {
        closed.push('over');
        nav.closeLayer(over);
    });
    await settle();
    assert.equal(win.at, 4);
    assert.equal(nav.escape(), true);
    await settle();
    assert.deepEqual(closed, ['over'], 'a press closes one layer');
    assert.equal(win.at, 3, 'its entry taken back');
    nav.closeLayer(under);
    await settle();
    let asked = 0;
    nav.openLayer(() => {
        asked++;
        return false;
    });
    await settle();
    assert.equal(nav.escape(), true, 'a layer that stays still took the press');
    await settle();
    assert.equal(asked, 1);
    assert.equal(nav.trail.at(-1).k, 'layer', 'and stays, with its entry');
});

test("a layer's closing says whether the member asked for it: Escape and Back did, the page's own closing and a move didn't, and one that answered false wasn't closed by them", async () => {
    const win = fakeWindow('/den/a/1');
    const nav = createNav(win);
    nav.start();
    // The page closes one itself, as a den's event does.
    const own = nav.openLayer(() => {});
    await settle();
    assert.equal(nav.closeLayer(own), false, "the page's own closing");
    await settle();

    // Escape, then the dialog's closing, as its component's cleanup asks.
    const escaped = nav.openLayer(() => {});
    await settle();
    assert.equal(nav.escape(), true);
    assert.equal(nav.closeLayer(escaped), true, 'Escape was the member\'s');
    assert.equal(nav.closeLayer(escaped), false, 'said once');
    await settle();

    // Back drops the layer's entry, which closes it.
    const backed = nav.openLayer(() => {});
    await settle();
    win.back();
    await settle();
    assert.equal(nav.closeLayer(backed), true, 'Back was the member\'s');
    await settle();

    // A move drops the layer's entry too, and may land long after the
    // press that began it, as once a den answers: it says nothing of who.
    let moved = 0;
    const dropped = nav.openLayer(() => {
        moved++;
    });
    await settle();
    nav.open('/den/a/1');
    await settle();
    assert.equal(moved, 1, 'the move closed it');
    assert.equal(nav.closeLayer(dropped), false, 'a move is no word of the member\'s');
    await settle();

    // One that stays, asked by Escape and by Back, and is closed later by
    // the page: neither ask closed it.
    let stays = true;
    const kept = nav.openLayer(() => (stays ? false : undefined));
    await settle();
    nav.escape();
    win.back();
    await settle();
    assert.equal(nav.trail.at(-1).k, 'layer', 'still open');
    assert.equal(nav.closeLayer(kept), false, 'an ask it refused is none');
    await settle();

    // Under another, only the one on top is asked.
    const under = nav.openLayer(() => {});
    const over = nav.openLayer(() => {});
    await settle();
    nav.escape();
    assert.equal(nav.closeLayer(under), false);
    assert.equal(nav.closeLayer(over), true);
    stays = false;
});

test('a move from under a dialog closes it first, and one dialog in place of another takes its place', async () => {
    const win = fakeWindow('/den/a/1');
    const nav = createNav(win);
    nav.start();
    let closed = 0;
    const profile = nav.openLayer(() => closed++);
    await settle();
    // The profile's Message: the dialog closes as the DM opens.
    nav.closeLayer(profile);
    nav.den('a', '9', 'chan');
    await settle();
    assert.deepEqual(win.paths().slice(0, win.at + 1), ['/', '/den/a', '/den/a/9']);
    assert.equal(closed, 0, 'closed by the page, not by Back');

    const first = nav.openLayer(() => {});
    await settle();
    nav.closeLayer(first);
    nav.openLayer(() => {});
    await settle();
    assert.equal(win.at, 3);
    assert.equal(nav.trail.length, 4);
    assert.equal(nav.trail.at(-1).k, 'layer');
});

test('a dialog the page closes under another leaves that one open, its entry kept', async () => {
    const win = fakeWindow('/');
    const nav = createNav(win);
    nav.start();
    let closed = 0;
    const under = nav.openLayer(() => closed++);
    const over = nav.openLayer(() => closed++);
    await settle();
    assert.equal(win.at, 2);
    nav.closeLayer(under);
    await settle();
    assert.equal(closed, 0, 'neither closed by Back');
    assert.deepEqual(nav.trail.map((s) => s.id ?? s.k), ['home', over]);
    assert.equal(win.at, 1);
    win.back();
    await settle();
    assert.equal(closed, 1, 'Back closes the one left');
    assert.deepEqual(nav.trail, [HOME]);
});

test('a reload keeps the trail, and drops the dialogs whose entries it finds', async () => {
    const trail = [HOME, list('a'), chan('a', '1'), side('a', '1'), { k: 'layer', id: 3 }];
    const win = fakeWindow('/den/a/1', { state: { trail } });
    // The entries beneath, as the page wrote them before the reload.
    win.entries = [1, 2, 3, 4, 5].map((n) => ({ state: { trail: trail.slice(0, n) }, path: pathOf(trail.slice(0, n)) }));
    win.at = 4;
    const nav = createNav(win);
    nav.start();
    await settle();
    assert.equal(win.at, 3);
    assert.deepEqual(nav.trail, trail.slice(0, 4));
});

test('Forward into a closed dialog steps back out of it', async () => {
    const win = fakeWindow('/');
    const nav = createNav(win);
    nav.start();
    nav.openLayer(() => {});
    await settle();
    win.back();
    await settle();
    win.history.go(1);
    await settle();
    await settle();
    assert.equal(win.at, 0);
    assert.deepEqual(nav.trail, [HOME]);
});

test("a fragment's load on the page, as the Android app's shell opens a notification, goes where it says", async () => {
    const win = fakeWindow('/den/a/1');
    const nav = createNav(win);
    nav.start();
    win.load('open=/den/b/7&message=8');
    assert.equal(paneOf(nav.trail), 'chan', 'the page stays until the hashchange says where');
    nav.open('/den/b/7');
    await settle();
    assert.deepEqual(win.paths().slice(0, win.at + 1), ['/', '/den/b', '/den/b/7']);
    assert.equal(win.location.hash, '');
});

test("a share's fragment makes an entry the page takes back once it's read, and a dialog opened after sits where it would have", async () => {
    const win = fakeWindow('/den/a/1');
    const nav = createNav(win);
    nav.start();
    const before = win.paths().slice(0, win.at + 1);
    const trail = nav.trail;
    win.load('share=2&text=hello');
    assert.equal(win.location.hash, '#share=2&text=hello', 'the page reads it at the hashchange');
    // As app.jsx does: the text leaves the address at once, then the entry.
    win.history.replaceState(win.history.state, '', win.location.pathname);
    nav.read();
    nav.openLayer(() => {});
    await settle();
    assert.deepEqual(win.paths().slice(0, win.at), before, "the history under the dialog is as it was before the share");
    assert.ok(win.paths().every((p) => !p.includes('#')), 'no entry keeps the fragment');
    assert.deepEqual(nav.trail.slice(0, -1), trail);
    assert.equal(nav.trail[nav.trail.length - 1].k, 'layer');
    nav.read();
    await settle();
    assert.equal(nav.trail[nav.trail.length - 1].k, 'layer', 'read leaves a trail with no such entry alone');
});

test("a reload at an entry that kept its trail takes the fragment out of its address", async () => {
    // As the page leaves a share it's told of with a pairing link: kept in
    // the address across the reload that pairing takes.
    const win = fakeWindow('/', { state: { trail: [HOME] } });
    win.entries[0].path = '/#share=1&text=hello';
    win.location.hash = '#share=1&text=hello';
    const nav = createNav(win);
    nav.start();
    await settle();
    assert.deepEqual(win.paths(), ['/'], 'no entry keeps the fragment');
    assert.equal(win.location.hash, '');
    assert.deepEqual(nav.trail, [HOME]);
});

test('an entry from before the page kept trails shows its address', async () => {
    const win = fakeWindow('/');
    const nav = createNav(win);
    nav.start();
    win.entries.unshift({ state: null, path: '/den/a/1' });
    win.at = 1;
    win.back();
    await settle();
    assert.deepEqual(nav.trail, [HOME, list('a'), chan('a', '1')]);
    assert.deepEqual(readTrail(win.entries[0].state), nav.trail, 'and keeps its trail from then on');
});

// The DMs place is the root, at /. A DM keeps its den's address, which
// doesn't say it's a DM, so its trail is corrected once its den's state
// says so.
test("a DM's trail has no den's list beneath it, and one that has is corrected in place, with what's above it kept", () => {
    assert.deepEqual(dmTrail('a', '40', 'chan', true), [HOME, chan('a', '40')]);
    assert.deepEqual(dmTrail('a', '40', 'side', true), [HOME, chan('a', '40'), side('a', '40')]);
    assert.deepEqual(dmTrail('a', '40', 'list', true), [HOME], 'the DMs list is the root');
    assert.deepEqual(dmTrail('a', '40', 'side', false), [HOME, chan('a', '40')], 'a wider window shows it as one level, as a den');
    assert.equal(pathOf(dmTrail('a', '40', 'chan', true)), '/den/a/40', "its address is its den's still");

    const opened = trailFor('/den/a/40', true);
    assert.deepEqual(placed(opened, 'a', '40'), [HOME, chan('a', '40')]);
    assert.deepEqual(placed([...opened, side('a', '40'), { k: 'layer', id: 2 }], 'a', '40'), [HOME, chan('a', '40'), side('a', '40'), { k: 'layer', id: 2 }]);
    assert.equal(placed([HOME, chan('a', '40')], 'a', '40'), null, 'there already');
    assert.equal(placed(trailFor('/den/a/40', false), 'a', '40'), null, 'a wider window has no list to drop');
    assert.equal(placed(opened, 'a', '41'), null, 'another channel is shown');
    assert.equal(placed(opened, 'b', '40'), null, "another den's");
    assert.equal(placed([HOME, list('a')], 'a', '40'), null);

    // What v1.17 wrote for a den's Direct messages tab, and for its
    // personal collections.
    assert.deepEqual(rooted([HOME, list('a'), chan('a', 'dms')]), [HOME]);
    assert.deepEqual(rooted([HOME, chan('a', 'dms'), { k: 'layer', id: 1 }]), [HOME, { k: 'layer', id: 1 }]);
    assert.deepEqual(rooted([HOME, list('a'), chan('a', 'collections'), { k: 'layer', id: 1 }]), [HOME, chan('a', 'collections'), { k: 'layer', id: 1 }]);
    const dm = [HOME, list('a'), chan('a', '40')];
    assert.equal(rooted(dm), dm, "a DM's ID doesn't say it is one");
    const shared = trailFor('/den/a/channels/12/collections', true);
    assert.equal(rooted(shared), shared, "a channel's collections are its den's");
    const other = [HOME, list('b'), chan('a', 'collections')];
    assert.equal(rooted(other), other, "another den's list stays");
    assert.equal(rooted([HOME]).length, 1);
});

// history is what a page that opened at trail holds: an entry a level.
function historyOf(win, trail) {
    win.entries = trail.map((_, i) => ({ state: { trail: trail.slice(0, i + 1) }, path: pathOf(trail.slice(0, i + 1)) }));
    win.at = trail.length - 1;
}

test("a DM opened by its address on the phone layout is put in the DMs place once its den's state is in, and Back shows the DMs list", async () => {
    const win = fakeWindow('/den/a/40');
    const nav = createNav(win);
    nav.start();
    assert.deepEqual(win.paths(), ['/', '/den/a', '/den/a/40'], "until then it's a den's channel");
    const shown = [];
    nav.watch((t) => shown.push(t));
    nav.place('a', '40');
    await settle();
    assert.deepEqual(nav.trail, [HOME, chan('a', '40')]);
    assert.equal(win.location.pathname, '/den/a/40', 'at the same address');
    assert.equal(paneOf(nav.trail), 'chan');
    assert.equal(win.at, 1, "one step back, onto the entry that was its den's list");
    assert.deepEqual(shown, [[HOME, chan('a', '40')]], "the page never showed the den's list on the way");
    assert.equal(win.entries.length, 3, 'the entry it left stays ahead: only a push drops what is ahead');

    nav.place('a', '40');
    await settle();
    assert.equal(win.at, 1, 'a second correction does nothing');
    assert.equal(shown.length, 1);

    // Forward into the entry left ahead shows its old trail, which the
    // frame corrects again as it shows it.
    win.history.go(1);
    await settle();
    assert.deepEqual(nav.trail, [HOME, list('a'), chan('a', '40')]);
    nav.place('a', '40');
    await settle();
    assert.equal(win.at, 1);
    assert.deepEqual(nav.trail, [HOME, chan('a', '40')]);

    win.back();
    await settle();
    assert.deepEqual(nav.trail, [HOME]);
    assert.equal(win.location.pathname, '/', 'the DMs list');
    assert.equal(win.at, 0, 'and Back again leaves the page');
});

test('a trail v1.17 wrote still reads: a DM under its den is corrected, with the dialog over it left open', async () => {
    const trail = [HOME, list('a'), chan('a', '40'), side('a', '40')];
    assert.deepEqual(readTrail({ trail }), trail, 'rooted at home, as the DMs place is');
    const win = fakeWindow('/den/a/40', { state: { trail } });
    historyOf(win, trail);
    const nav = createNav(win);
    nav.start();
    await settle();
    assert.deepEqual(nav.trail, trail);
    let closed = 0;
    const id = nav.openLayer(() => closed++);
    await settle();
    nav.place('a', '40');
    await settle();
    assert.deepEqual(nav.trail, [HOME, chan('a', '40'), side('a', '40'), { k: 'layer', id }]);
    assert.equal(closed, 0, 'the dialog stays open');
    assert.deepEqual(win.paths(), ['/', '/den/a/40', '/den/a/40', '/den/a/40']);
    assert.equal(win.at, 3);
    win.back();
    await settle();
    assert.equal(closed, 1, 'Back closes it');
    win.back();
    win.back();
    await settle();
    await settle();
    assert.deepEqual(nav.trail, [HOME], "then the profile, the DM, and the DMs list, never the den's");
});

test("a den's Direct messages tab, at its address or in a trail v1.17 wrote, goes to /", async () => {
    const fresh = fakeWindow('/den/a/dms');
    const opened = createNav(fresh);
    opened.start();
    assert.deepEqual(fresh.paths(), ['/']);
    assert.deepEqual(opened.trail, [HOME]);

    const trail = [HOME, list('a'), chan('a', 'dms')];
    const win = fakeWindow('/den/a/dms', { state: { trail } });
    historyOf(win, trail);
    const nav = createNav(win);
    nav.start();
    await settle();
    assert.deepEqual(nav.trail, [HOME]);
    assert.equal(win.location.pathname, '/');
    assert.equal(win.at, 0);

    const wide = fakeWindow('/den/a/dms', { wide: true, state: { trail: [HOME, chan('a', 'dms')] } });
    historyOf(wide, [HOME, chan('a', 'dms')]);
    const across = createNav(wide);
    across.start();
    await settle();
    assert.deepEqual(across.trail, [HOME]);
    assert.equal(wide.at, 0);

    // A move that names the tab still, as closing the DM open did, and
    // Back into an entry v1.17 left behind the one the page opened at.
    for (const narrow of [true, false]) {
        const moved = fakeWindow('/den/a/40', { wide: !narrow });
        const to = createNav(moved);
        to.start();
        to.den('a', 'dms', 'chan');
        await settle();
        assert.deepEqual(to.trail, [HOME]);
        assert.equal(moved.location.pathname, '/');
        assert.equal(moved.at, 0);
    }
    const kept = fakeWindow('/den/b/7', { state: { trail: [HOME, list('b'), chan('b', '7')] } });
    historyOf(kept, [HOME, list('a'), chan('a', 'dms')]);
    kept.entries.push({ state: { trail: [HOME, list('b'), chan('b', '7')] }, path: '/den/b/7' });
    kept.at = 3;
    kept.location.pathname = '/den/b/7';
    const back = createNav(kept);
    back.start();
    kept.back();
    await settle();
    await settle();
    assert.deepEqual(back.trail, [HOME]);
    assert.equal(kept.location.pathname, '/');
    assert.equal(kept.at, 0);
    assert.equal(pathOf(back.went), '/', 'and the move went where the page ended, not to the tab');

    // Forward, onto the entry a reload at the tab's address left ahead.
    const ahead = fakeWindow('/', { wide: true, state: { trail: [HOME] } });
    ahead.entries.push({ state: { trail: [HOME, chan('a', 'dms')] }, path: '/den/a/dms' });
    const forward = createNav(ahead);
    forward.start();
    const shown = [];
    forward.watch((t) => shown.push(`${pathOf(t)} went ${pathOf(forward.went)}`));
    ahead.history.go(1);
    await settle();
    await settle();
    assert.deepEqual(shown, ['/den/a/dms went /', '/ went /'], 'while the entry shows, before the page corrects it, too');
    assert.equal(ahead.at, 0);
});

test("a den's personal collections show in the DMs place: at their address, in a trail v1.17 wrote, and by the den's own way to them", async () => {
    const fresh = fakeWindow('/den/a/collections');
    const opened = createNav(fresh);
    opened.start();
    assert.deepEqual(fresh.paths(), ['/', '/den/a/collections'], "no den's list beneath them");
    fresh.back();
    await settle();
    assert.deepEqual(opened.trail, [HOME], 'Back shows the DMs list');

    const trail = [HOME, list('a'), chan('a', 'collections')];
    const win = fakeWindow('/den/a/collections', { state: { trail } });
    historyOf(win, trail);
    const nav = createNav(win);
    nav.start();
    await settle();
    assert.deepEqual(nav.trail, [HOME, chan('a', 'collections')], 'corrected as the page starts: the address says what they are');
    assert.equal(win.location.pathname, '/den/a/collections');
    assert.equal(win.at, 1);

    nav.den('a', 'collections', 'list');
    await settle();
    assert.deepEqual(nav.trail, [HOME], "their list is the DMs place's, not the den's");
    nav.den('a', 'collections', 'chan');
    await settle();
    assert.deepEqual(win.paths().slice(0, win.at + 1), ['/', '/den/a/collections']);
    nav.dm('a', 'collections', 'chan');
    await settle();
    assert.equal(win.at, 1);
    nav.den('a', 'channels/12/collections', 'chan');
    await settle();
    assert.deepEqual(nav.trail, [HOME, list('a'), chan('a', '12'), chan('a', 'channels/12/collections')], "a channel's collections stay its den's");

    const wide = fakeWindow('/den/a/collections', { wide: true });
    const across = createNav(wide);
    across.start();
    assert.deepEqual(wide.paths(), ['/', '/den/a/collections']);
});

test("a notification's click opens a DM as its den's channel, wherever the page was, and the correction leaves the DMs list beneath it", async () => {
    const win = fakeWindow('/den/b/7');
    const nav = createNav(win);
    nav.start();
    nav.open('/den/a/40');
    await settle();
    assert.deepEqual(win.paths(), ['/', '/den/a', '/den/a/40']);
    nav.place('a', '40');
    await settle();
    assert.deepEqual(nav.trail, [HOME, chan('a', '40')]);
    assert.equal(win.location.pathname, '/den/a/40');
    assert.equal(win.at, 1);
    win.back();
    await settle();
    assert.deepEqual(nav.trail, [HOME]);
    assert.equal(win.at, 0);

    const wide = fakeWindow('/den/b/7', { wide: true });
    const across = createNav(wide);
    across.start();
    across.open('/den/a/40');
    await settle();
    const before = across.trail;
    across.place('a', '40');
    await settle();
    assert.equal(across.trail, before, 'a wider window has nothing to correct');
    assert.deepEqual(wide.paths(), ['/', '/den/a/40']);
});

// What follows the member, as the last place the page keeps, reads which
// trail their last move showed.
test("the member's moves are told from the page's own", async () => {
    const win = fakeWindow('/den/a/40');
    const nav = createNav(win);
    nav.start();
    assert.equal(nav.went, null, 'opening the page is no move');
    nav.place('a', '40');
    await settle();
    assert.deepEqual(nav.trail, [HOME, chan('a', '40')]);
    assert.equal(nav.went, null, 'nor is a correction');
    const id = nav.openLayer(() => {});
    await settle();
    nav.send('/den/b');
    await settle();
    nav.closeLayer(id);
    await settle();
    assert.deepEqual(nav.trail, [HOME, list('b')]);
    assert.equal(nav.went, null, "nor the page's own way to an address, nor a dialog");

    nav.open('/den/b/7');
    await settle();
    const opened = nav.trail;
    assert.equal(nav.went, opened, 'a link');
    nav.place('b', '7');
    await settle();
    assert.notEqual(nav.trail, opened);
    assert.equal(nav.went, opened, "the correction after it leaves the member's move standing");
    assert.equal(pathOf(nav.went), pathOf(nav.trail));
    for (const go of [() => nav.den('b', '8', 'chan'), () => nav.dm('a', '40', 'chan'), () => nav.call('b', '9'), () => nav.home()]) {
        go();
        await settle();
        assert.equal(nav.went, nav.trail);
    }
    win.history.go(1);
    await settle();
    assert.equal(nav.went, nav.trail, 'Forward, and Back');
    assert.equal(pathOf(nav.trail), '/den/b');
});

test("the page's own way to an address keeps the dialogs open over it", async () => {
    for (const wide of [false, true]) {
        const win = fakeWindow('/', { wide });
        const nav = createNav(win);
        nav.start();
        let closed = 0;
        const id = nav.openLayer(() => closed++);
        await settle();
        nav.send('/den/a');
        await settle();
        assert.equal(closed, 0);
        assert.deepEqual(nav.trail, [HOME, wide ? chan('a', '') : list('a'), { k: 'layer', id }]);
        assert.deepEqual(win.paths(), ['/', '/den/a', '/den/a']);
        win.back();
        await settle();
        assert.equal(closed, 1, 'Back closes it');
        assert.equal(pathOf(nav.trail), '/den/a');

        // From a den that left the list, to the root.
        const over = nav.openLayer(() => closed++);
        await settle();
        nav.send('/');
        await settle();
        assert.deepEqual(nav.trail, [HOME, { k: 'layer', id: over }]);
        assert.equal(win.location.pathname, '/');
        assert.equal(closed, 1);
        win.back();
        await settle();
        assert.equal(closed, 2);
        assert.deepEqual(nav.trail, [HOME]);
        assert.equal(win.at, 0);
    }
});

test("in a wider window a DM's trail is right as it opens, and from the DMs list a DM goes above the root", async () => {
    const wide = fakeWindow('/den/a/40', { wide: true });
    const across = createNav(wide);
    across.start();
    across.place('a', '40');
    await settle();
    assert.deepEqual(wide.paths(), ['/', '/den/a/40']);
    assert.equal(wide.at, 1);

    const win = fakeWindow('/');
    const nav = createNav(win);
    nav.start();
    nav.dm('a', '40', 'chan');
    await settle();
    assert.deepEqual(win.paths(), ['/', '/den/a/40'], "no den's list is written on the way");
    nav.dm('a', '40', 'side');
    await settle();
    assert.equal(paneOf(nav.trail), 'side');
    nav.dm('a', '40', 'list');
    await settle();
    assert.deepEqual(nav.trail, [HOME]);
    assert.equal(win.at, 0);
    // The den's own way to its list, from a DM, would show the den's.
    nav.dm('a', '40', 'chan');
    nav.den('a', '40', 'list');
    await settle();
    assert.deepEqual(nav.trail, [HOME, list('a')]);
});

// Something the page plays full screen takes the screen's size, as a phone
// turned sideways does, and the layout holds under it, so the
// share docked on the phone layout isn't taken away as it goes full
// screen.
test('the layout follows the window, but holds while the page plays something full screen', async () => {
    let wide = false;
    const changes = new Set();
    globalThis.window = { matchMedia: () => ({ get matches() { return wide; }, addEventListener: (_, fn) => changes.add(fn), removeEventListener: (_, fn) => changes.delete(fn) }) };
    const settle = () => new Promise((resolve) => setTimeout(resolve, 150));
    const resize = async (to) => {
        wide = to;
        changes.forEach((fn) => fn());
        await settle();
    };
    let narrow = null;
    function Layout() {
        narrow = useNarrow();
        return null;
    }
    mount(h(Layout), document.createElement('div'));
    await settle();
    assert.equal(narrow, true);
    await resize(true);
    assert.equal(narrow, false, 'a wider window');
    await resize(false);
    assert.equal(narrow, true);
    holdLayout(true);
    await resize(true);
    assert.equal(narrow, true, 'held, as full screen widens the window');
    holdLayout(false);
    await settle();
    assert.equal(narrow, false, 'back from full screen, the layout fits the window it finds');
    await resize(false);
    assert.equal(narrow, true);
    delete globalThis.window;
});

// A stand-in for the frame, for tests of what a den gives it: the hook's
// panes in three elements, at the address the page's history shows, with
// what the hook returned and the links its panes open by. A test imports
// page.js first, and this once the address it opens at is set.

import { h } from 'preact';
import { useContext } from 'preact/hooks';
import { useDenPanes } from '../src/chat/chat.jsx';
import { LinkContext } from '../src/chat/msglinks.jsx';
import { listenForPageKeys } from '../src/core/keys.js';
import { chatRoute, nav, paneOf, pathOf, useTrail } from '../src/core/nav.js';

export const got = { panes: null, links: null };

function Links() {
    got.links = useContext(LinkContext);
    return null;
}

export function Panes() {
    const trail = useTrail();
    const route = chatRoute(pathOf(trail));
    const p = useDenPanes({ denID: route?.denID || '', channelID: route?.channelID || '', pane: paneOf(trail), navigate: (to) => nav().open(to) });
    got.panes = p;
    return p.wrap(h('div', null,
        h(Links),
        h('div', { 'data-pane': 'list' }, p.ready && p.list),
        h('div', { 'data-pane': 'chan' }, p.ready && p.chan),
        h('div', { 'data-pane': 'side' }, p.ready && p.side),
        p.ready && p.over));
}

// The app listens for the page's keys, which page.js's press sends; here
// there is no app.
listenForPageKeys(globalThis.window);

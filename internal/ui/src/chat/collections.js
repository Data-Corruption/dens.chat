// Collections logic without DOM: routes, live state updates, permission checks,
// links to other dens' messages, Save picker filtering, and every den's
// personal collections as one list.

import { compareIds } from '../core/ids.js';
import { isGone } from '../core/tile.js';

export const COLLECTIONS = 'collections';
export const MAX_COLLECTIONS = 20;
export const MAX_COLLECTION_ITEMS = 200;
export const MAX_COLLECTION_NAME = 50;

export function channelCollectionsPath(channelID) {
    return `channels/${channelID}/collections`;
}

export function channelCollectionsOf(channelID) {
    const m = typeof channelID === 'string' && channelID.match(/^channels\/([0-9]+)\/collections$/);
    return m ? m[1] : '';
}

function sortCollections(list) {
    return [...list].sort((a, b) => (a.created_at - b.created_at) || compareIds(a.id, b.id));
}

// withCollection applies one collection (or channel.deleted) event to
// view.collections, keeping creation order.
export function withCollection(list, type, d) {
    const cur = list || [];
    if (!d) return cur;
    if (type === 'collection.created' || type === 'collection.updated') {
        const rest = cur.filter((c) => c.id !== d.id);
        return sortCollections([...rest, d]);
    }
    if (type === 'collection.deleted') {
        return cur.filter((c) => c.id !== d.id);
    }
    if (type === 'collection.item_added' || type === 'collection.item_removed') {
        return cur.map((c) => (c.id === d.collection_id ? { ...c, count: d.count } : c));
    }
    if (type === 'collection.link_added' || type === 'collection.link_removed') {
        return cur.map((c) => (c.id === d.collection_id ? { ...c, links: d.links } : c));
    }
    if (type === 'channel.deleted') {
        return cur.filter((c) => c.channel_id !== d.id);
    }
    return cur;
}

export function personalCollections(list) {
    return (list || []).filter((c) => !c.channel_id);
}

export function channelCollections(list, channelID) {
    return (list || []).filter((c) => c.channel_id === channelID);
}

// personalByDen is each joined den's personal collections, { den, cols },
// in the dens list's order: dens its rows, states what the store holds of
// each by ID. A den whose state isn't in, or that keeps no collections,
// gives nothing; nor does one that let this device go, by its row or by
// its state, since the state still held of it is from before and its
// collections no longer open here. One that is away gives what its state
// holds.
export function personalByDen(dens, states) {
    const out = [];
    for (const den of dens || []) {
        const view = states.get(den.den_id)?.view;
        if (isGone(den) || !view?.has_collections || isGone(view)) continue;
        out.push({ den, cols: personalCollections(view.collections) });
    }
    return out;
}

// collectionDens is the dens a new personal collection can be kept in,
// { den_id, name }, in the dens list's order: den, whose collections show,
// however it stands, and each other that is connected, keeps collections
// and has room for one more.
export function collectionDens(den, dens, states) {
    const out = [];
    let listed = false;
    for (const g of personalByDen(dens, states)) {
        if (g.den.den_id === den.den_id) {
            listed = true;
            out.push(den);
        } else if (g.den.state === 'connected' && g.cols.length < MAX_COLLECTIONS) {
            out.push({ den_id: g.den.den_id, name: g.den.name });
        }
    }
    if (!listed) out.unshift(den);
    return out;
}

// linkDens is the dens other than denID whose personal collections take a
// link to a message of denID's, { den, cols }, in the dens list's order:
// each that is connected, says it keeps links, and has a collection.
export function linkDens(denID, dens, states) {
    return personalByDen(dens, states).filter((g) => g.den.den_id !== denID && g.den.state === 'connected'
        && !!states.get(g.den.den_id)?.view?.collection_links && g.cols.length > 0);
}

// savedCount is the messages a collection holds as its den last counted
// them: its own den's, and links to other dens'.
export const savedCount = (col) => col.count + (col.links || 0);

// tabCount is the count a collection's tab shows: the messages the pane
// holds of it, where it holds them, which follows what the page drew of
// other dens' messages too; else the den's count.
export function tabCount(col, items, links = null) {
    return (items ? items.length : col.count) + (links ? links.length : col.links || 0);
}

// A link's IDs go into the local service's paths, so one of another shape
// is never shown: a den's ID is 32 bytes in base64url, and a channel's or
// a message's 1 to 19 digits.
const DEN_ID = /^[A-Za-z0-9_-]{43}$/;
const ID = /^[1-9][0-9]{0,18}$/;

export const linkKey = (link) => `${link.den_id}:${link.message_id}`;

const shaped = (re, s) => typeof s === 'string' && re.test(s);

export function linkShaped(link) {
    return !!link && shaped(DEN_ID, link.den_id) && shaped(ID, link.channel_id) && shaped(ID, link.message_id);
}

// cleanLinks is a collection's links as the pane holds them: those of the
// right shape, none twice, at most as many as a collection holds.
export function cleanLinks(links) {
    const seen = new Set();
    const out = [];
    for (const l of Array.isArray(links) ? links : []) {
        if (!linkShaped(l) || seen.has(linkKey(l))) continue;
        seen.add(linkKey(l));
        out.push({ den_id: l.den_id, channel_id: l.channel_id, message_id: l.message_id, added_at: Number(l.added_at) || 0 });
        if (out.length === MAX_COLLECTION_ITEMS) break;
    }
    return out;
}

// linkState is what a link's card shows, from the dens list, whether it's
// in (listed); the den the link names in it; that den's state, and whether
// its load came back (loaded); the channel in that state; and got, what
// fetching the message gave, { message }, { gone }, { failed } or, past
// the pane's fetches, { spent }. It's 'away' for a den this device isn't
// in, or that let it go; 'gone' for a channel not in the state of a den
// connected, or a message the den doesn't give; 'offline' where the den's
// state or the message couldn't be had, and for a channel missing from
// what this device kept of a den that isn't connected; and 'loading' until
// either is in.
export function linkState({ listed, den, view, loaded, channel, got }) {
    if (!listed) return 'loading';
    if (!den || isGone(den) || (view && isGone(view))) return 'away';
    if (!view) return loaded ? 'offline' : 'loading';
    if (!channel) return den.state === 'connected' ? 'gone' : 'offline';
    if (!got) return 'loading';
    return got.message ? 'message' : got.gone ? 'gone' : 'offline';
}

// savedInOrder is a collection's items and links as one list, newest saved
// first, each { key, at, item } or { key, at, link }; on a tie, each list
// keeps the den's order, items first.
export function savedInOrder(items, links) {
    const all = [
        ...(items || []).map((item) => ({ key: `item:${item.message.id}`, at: item.added_at, item })),
        ...(links || []).map((link) => ({ key: `link:${linkKey(link)}`, at: link.added_at, link })),
    ];
    return all.sort((a, b) => b.at - a.at);
}

// writableChannelCollections returns shared collections in channelID the member
// may add messages to: all of them for staff, or those with who_adds === 'everyone'.
export function writableChannelCollections(list, channelID, staff) {
    if (!channelID) return [];
    return channelCollections(list, channelID).filter((c) => staff || c.who_adds === 'everyone');
}

// canRemoveCollectionItem reports whether the member may remove an item from a
// collection: always on personal collections, and on shared collections for
// staff or whoever added the item.
export function canRemoveCollectionItem(col, item, meID, staff) {
    if (!col) return false;
    if (!col.channel_id) return true;
    return !!staff || item?.added_by === meID;
}

// pickerSections splits collections into the Save picker's sections for a
// message in channelID (empty for DMs/Notes) given the current filter text.
// When the member has no personal collections yet, lazySaved offers a virtual
// "Saved" row that creates "Saved" on click; typing an unused name offers
// quick-creating it as a personal collection. others are the other dens'
// personal collections that take the message as a link, as linkDens gives
// them, each den's kept where any of its own match.
export function pickerSections({ collections = [], channelID = '', staff = false, query = '', others = [] }) {
    const trimmed = query.trim();
    const q = trimmed.toLowerCase();
    const matches = (c) => !q || c.name.toLowerCase().includes(q);
    const allPersonal = personalCollections(collections);
    const allShared = writableChannelCollections(collections, channelID, staff);
    const personal = allPersonal.filter(matches);
    const shared = allShared.filter(matches);
    const elsewhere = others.map((g) => ({ den: g.den, cols: g.cols.filter(matches) })).filter((g) => g.cols.length > 0);
    const lazySaved = allPersonal.length === 0 && (!q || 'saved'.includes(q));
    const nameRunes = [...trimmed].length;
    const dupPersonal = allPersonal.some((c) => c.name.toLowerCase() === q);
    const matchesLazy = allPersonal.length === 0 && q === 'saved';
    const createName = nameRunes > 0 && nameRunes <= MAX_COLLECTION_NAME && allPersonal.length < MAX_COLLECTIONS && !dupPersonal && !matchesLazy
        ? trimmed
        : '';
    return { personal, shared, lazySaved, createName, others: elsewhere };
}

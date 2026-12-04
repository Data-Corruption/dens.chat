// Collections logic without DOM: routes, live state updates, permission checks,
// Save picker filtering, and every den's personal collections as one list.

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

// tabCount is the count a collection's tab shows: the messages the pane
// holds of it, where it holds them, since the den counts again only as a
// message is saved or taken out, not as one saved is deleted or expires.
export function tabCount(col, items) {
    return items ? items.length : col.count;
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
// quick-creating it as a personal collection.
export function pickerSections({ collections = [], channelID = '', staff = false, query = '' }) {
    const trimmed = query.trim();
    const q = trimmed.toLowerCase();
    const allPersonal = personalCollections(collections);
    const allShared = writableChannelCollections(collections, channelID, staff);
    const personal = allPersonal.filter((c) => !q || c.name.toLowerCase().includes(q));
    const shared = allShared.filter((c) => !q || c.name.toLowerCase().includes(q));
    const lazySaved = allPersonal.length === 0 && (!q || 'saved'.includes(q));
    const nameRunes = [...trimmed].length;
    const dupPersonal = allPersonal.some((c) => c.name.toLowerCase() === q);
    const matchesLazy = allPersonal.length === 0 && q === 'saved';
    const createName = nameRunes > 0 && nameRunes <= MAX_COLLECTION_NAME && allPersonal.length < MAX_COLLECTIONS && !dupPersonal && !matchesLazy
        ? trimmed
        : '';
    return { personal, shared, lazySaved, createName };
}

// The quick switcher's list: the channels and DMs of every den this
// install is in, and the dens, matched as completion matches a
// member, by the start of a name or of a word in it. What has something
// unread comes first, the open den's before the others', and before
// anything is typed the list is the unread alone. The open den's come from
// its page's view, which showDen keeps here, and another den's from its
// state on this computer, so only what the member sees is listed; a den
// that let this device go is listed alone, since the state the service
// still holds of it is from before. A person whose DMs in several dens are
// one conversation (threads.js) is listed once. Forward lists the places
// a message can go from the same states. Every entry that names a den
// gives its address's host beside its name, since a den's name is its own
// choosing and can be another's.

import { unread } from './ids.js';
import { hostOf, isGone } from './tile.js';
import { nameRank } from '../chat/emoji.js';
import { inOrder } from '../chat/lists.js';
import { conversationsOf, newestThread, saneAt, threadKey } from '../chat/threads.js';

// MOST is how many entries the list shows.
const MOST = 50;

let shown = { den: '', view: null };

// showDen keeps the view of the den the page shows, or forgets it with
// none.
export function showDen(den, view) {
    shown = { den, view };
}

// shownDen is the den the page shows and its view.
export function shownDen() {
    return shown;
}

// denOf is a den as an entry names it.
const denOf = (d) => ({ id: d.den_id, name: d.name, host: hostOf(d.url) });

// statesOf is the views by den ID as threads.js takes the store's, a view
// that couldn't be fetched being in with nothing.
const statesOf = (views) => new Map([...views].map(([id, view]) => [id, { loaded: true, view: view || null }]));

// byTime is threads, thread first and the rest newest first.
function byTime(threads, thread, now) {
    const when = (t) => saneAt(t.read?.last_message_at, now);
    return [thread, ...threads.filter((t) => t !== thread).sort((a, b) => when(b) - when(a) || a.order - b.order)];
}

// personOf is what a conversation's entry says of its person: the name and
// username of thread's account, and the words that match it, every
// account's names.
function personOf(threads, thread) {
    const other = thread.partner;
    const name = other?.display_name || 'Unknown member';
    const words = threads.flatMap((t) => (t.partner ? [t.partner.display_name, t.partner.username] : [])).filter((w) => typeof w === 'string' && w);
    return { kind: 'dm', id: thread.channel.id, name, detail: other ? `@${other.username}` : '', words: words.length ? words : [name] };
}

// entriesOf lists what a den offers: itself, then its text and voice
// channels in the list's order, its DMs and its collections. Each holds
// where it opens, its name and the words that match it, what waits in it,
// and dens, the dens it names beside its name: its own where it isn't the
// one shown. A den's own entry has its host. dmOf gives a DM's entry, or
// null for one listed elsewhere.
function entriesOf(den, view, here, dmOf) {
    const base = { den: den.den_id, denName: den.name };
    const dens = den.den_id === here ? [] : [denOf(den)];
    const out = [{ ...base, kind: 'den', id: '', name: den.name, words: [den.name], unread: den.unread > 0, mentions: den.mentions || 0, dens: [], host: hostOf(den.url) }];
    if (!view || isGone(den)) return out;
    const reads = new Map(view.read_states.map((r) => [r.channel_id, r]));
    const waits = (c) => ({ unread: unread(reads.get(c.id)), mentions: reads.get(c.id)?.mention_count || 0 });
    for (const c of inOrder(view)) {
        if (c.kind === 'voice') out.push({ ...base, kind: 'voice', id: c.id, name: c.name, words: [c.name], unread: false, mentions: 0, dens });
        else if (c.kind === 'text') out.push({ ...base, kind: 'text', id: c.id, name: c.name, words: [c.name], ...waits(c), dens });
    }
    for (const c of view.channels) {
        const e = c.kind === 'dm' && dmOf(den, c);
        if (e) out.push({ ...base, ...e });
    }
    if (view.collections?.length) {
        const text = new Map(view.channels.filter((c) => c.kind === 'text').map((c) => [c.id, c]));
        for (const col of view.collections) {
            if (!col.channel_id) {
                out.push({ ...base, kind: 'collection', id: col.id, name: col.name, detail: 'Personal', words: [col.name], unread: false, mentions: 0, dens });
            } else if (text.has(col.channel_id)) {
                const ch = text.get(col.channel_id);
                out.push({
                    ...base, kind: 'channel_collection', id: col.id, channelId: col.channel_id, name: col.name,
                    detail: `#${ch.name}`, words: [col.name, ch.name], unread: false, mentions: 0, dens,
                });
            }
        }
    }
    return out;
}

// inDMs says an entry opens in the DMs place, which holds a den's DMs, its
// notes and the member's own collections.
export const inDMs = (e) => e.kind === 'dm' || e.kind === 'notes' || e.kind === 'collection';

// listed is what a list holds for query: dens as /api/dens lists them, of
// a den's entries by its view, views their states by den ID, null for one
// that couldn't be fetched, and here the den the page shows. shown says
// which show before anything is typed, and first which go first. Each
// entry has a key unique in the list.
function listed(dens, of, views, here, query, shown, first) {
    const q = query.trim().toLowerCase();
    const all = [];
    dens.forEach((d, at) => of(d, views.get(d.den_id)).forEach((e, order) => all.push({ ...e, key: `${e.den}:${e.kind}:${e.id}`, at, order })));
    const matched = all
        .filter((e) => q || shown(e))
        .map((e) => ({ e, rank: q ? Math.min(...e.words.map((w) => nameRank(w, q)).map((r) => (r < 0 ? Infinity : r))) : 0 }))
        .filter((x) => x.rank !== Infinity);
    const before = (b) => (b ? 0 : 1);
    matched.sort((a, b) => before(first(a.e)) - before(first(b.e)) || before(a.e.den === here) - before(b.e.den === here) ||
        a.rank - b.rank || a.e.at - b.e.at || a.e.order - b.e.order);
    return matched.slice(0, MOST).map((x) => x.e);
}

// switcherList is what the switcher lists for query: what has something
// unread first, and before anything is typed nothing else. people is the
// dens list's, and a person's conversation is one entry at its newest
// thread's den, which it opens, unread where any thread is, its mentions
// the sum, matched by any of their accounts' names, and naming its dens,
// the newest first, where it has more than one or its den isn't the one
// shown.
export function switcherList(dens, views, here, query, people = [], now = Date.now()) {
    const found = conversationsOf(dens, people, statesOf(views));
    const person = new Map();
    for (const conv of found.dms) {
        const thread = newestThread(conv.threads, now);
        const e = {
            ...personOf(conv.threads, thread),
            unread: conv.threads.some((t) => unread(t.read)),
            mentions: conv.threads.reduce((n, t) => n + (t.read?.mention_count || 0), 0),
            dens: conv.threads.length > 1 || thread.denID !== here ? byTime(conv.threads, thread, now).map((t) => denOf(t.den)) : [],
        };
        person.set(thread.key, e);
    }
    const dmOf = (den, c) => person.get(threadKey(den.den_id, c.id)) || null;
    return listed(dens, (d, view) => entriesOf(d, view, here, dmOf), views, here, query, (e) => e.kind !== 'den' && e.unread, (e) => e.unread);
}

// forwardList is where Forward offers to send a message for query: every
// place of the dens connected now, the open den's first. Text channels go
// where the den keeps a forward's mark. Each person goes once, through the
// newest thread of their conversation whose den is connected, where this
// device holds the member's seal and the other member is still in the den;
// and the member's notes once, through the newest notes such a den holds,
// or where none is made, the first such den that keeps them, which makes
// them as they're picked, their ID empty until then. Forward has no box to
// say which den a DM or the notes go through, so their entries name it.
export function forwardList(dens, views, here, query, people = [], now = Date.now()) {
    const found = conversationsOf(dens, people, statesOf(views));
    const sealed = (view) => view?.state === 'connected' && !!view.seal;
    const through = new Map();
    const add = (denID, e) => through.set(denID, [...(through.get(denID) || []), e]);
    for (const conv of found.dms) {
        const open = conv.threads.filter((t) => sealed(t.view) && t.partner && !t.partner.left_at);
        if (!open.length) continue;
        const thread = newestThread(open, now);
        add(thread.denID, personOf(conv.threads, thread));
    }
    const notes = (found.notes?.threads || []).filter((t) => sealed(t.view) && t.view.has_notes);
    const at = notes.length ? newestThread(notes, now) : null;
    const make = !at && found.notesAt.find((d) => sealed(views.get(d.den_id)));
    if (at) add(at.denID, { kind: 'notes', id: at.channel.id, name: 'Notes', words: ['Notes'] });
    else if (make) add(make.den_id, { kind: 'notes', id: '', name: 'Notes', words: ['Notes'] });
    const placesOf = (den, view) => {
        if (view?.state !== 'connected') return [];
        const text = entriesOf(den, view, here, () => null).filter((e) => e.kind === 'text' && !!view.forward);
        const dms = (through.get(den.den_id) || []).map((e) => ({ den: den.den_id, denName: den.name, ...e, dens: [denOf(den)] }));
        return [...text, ...dms];
    };
    return listed(dens, placesOf, views, here, query, () => true, () => false);
}

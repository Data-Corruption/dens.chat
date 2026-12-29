// A conversation's place in the panes: the threads of one person's DMs in
// several of the member's dens, or of every den's notes, built as the pane
// takes them from the dens list and the store; the dens its header names;
// and beside a DM each den's own part, its check, Compare codes and
// disappearing time. The frame follows the den shown alone, so what draws a
// conversation listens to the dens of its threads itself.
//
// The member put the accounts of a conversation together, and each den
// vouches only for its own: nothing here carries one den's check to
// another, each is named for its den, and a den is named with its
// address's host wherever it matters.

import { Fragment } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { DenContext } from '../ui/avatar.jsx';
import { Button } from '../ui/components.jsx';
import { unread } from '../core/ids.js';
import { showsOffline } from '../core/offline.js';
import { hostOf, isGone, slotCount } from '../core/tile.js';
import { ProfilePanel } from '../people.jsx';
import { dmGate, isNotes, isPrivate, notesGate, partnerOf } from '../private/private.js';
import { VerifiedMark } from '../private/private.jsx';
import { isBlocked } from './blocked.js';
import { EmojiContext, denEmoji } from './denemoji.jsx';
import { dens as denStore, useDen, useDensList } from './denstore.js';
import { ExpirySetting } from './disappearing.jsx';
import { inOrder } from './lists.js';
import { LinkContext } from './msglinks.jsx';
import { conversationAt, conversationsOf, threadKey } from './threads.js';

// candidates are the dens whose state can bring a thread into the
// conversation at a den's channel: for the notes every den, and for a DM
// its own den and those people names the other member's person in, the only
// dens a thread of theirs can join from.
export function candidates(list, denID, channel, me) {
    const out = new Set([denID]);
    if (isNotes(channel)) {
        for (const d of list?.dens || []) out.add(d.den_id);
        return [...out];
    }
    const other = partnerOf(channel, me);
    const people = Array.isArray(list?.people) ? list.people : [];
    const group = other && people.find((g) => Array.isArray(g) && g.some((a) => a?.den_id === denID && a.member_id === other));
    for (const a of group || []) if (typeof a?.den_id === 'string') out.add(a.den_id);
    return [...out];
}

// threadsAt is the threads of the conversation a den's channel is part of,
// from the dens list and the dens' states by ID, by den ID. A DM or notes
// the conversations leave out, as a den's that let this device go, is a
// conversation of its one thread, and anything else is none.
export function threadsAt(list, states, denID, channelID) {
    const found = conversationAt(conversationsOf(list?.dens || [], list?.people, states), denID, channelID);
    if (found) return found.threads;
    const view = states.get(denID)?.view;
    const channel = view?.channels.find((c) => c.id === channelID);
    if (!isPrivate(channel)) return [];
    const order = (list?.dens || []).findIndex((d) => d.den_id === denID);
    const other = isNotes(channel) ? '' : partnerOf(channel, view.me?.id);
    return [{
        key: threadKey(denID, channelID), denID, den: list?.dens[order] || null, view, channel,
        read: (view.read_states || []).find((r) => r.channel_id === channelID) || null,
        partner: (other && (view.members || []).find((m) => m.id === other)) || null,
        order,
    }];
}

// conversationNow is threadsAt as the store holds it now, for what acts as
// a key goes down, or as any den changes, which draws nothing of the frame.
export function conversationNow(store, denID, channelID) {
    const list = store.list();
    const states = new Map((list?.dens || []).map((d) => [d.den_id, store.den(d.den_id)]));
    if (!states.has(denID)) states.set(denID, store.den(denID));
    return threadsAt(list, states, denID, channelID);
}

// useDensOf is what the store holds of each of the dens ids names, by ID,
// drawn again for their changes alone.
function useDensOf(ids) {
    const store = denStore();
    const [, bump] = useState(0);
    const seen = useRef(null);
    seen.current = ids.map((id) => store.den(id));
    const key = ids.join(' ');
    useEffect(() => {
        const wanted = new Set(ids);
        const stop = store.watch((id) => wanted.has(id) && bump((n) => n + 1));
        // What changed between the render and this.
        if (ids.some((id, i) => store.den(id) !== seen.current[i])) bump((n) => n + 1);
        return stop;
    }, [key]);
    return new Map(ids.map((id, i) => [id, seen.current[i]]));
}

/** useConversation is the conversation a den's DM or notes is part of:
    the dens list, the states of the dens that can bring a thread, and its
    threads, as threadsAt gives them, kept current */
export function useConversation(denID, channelID) {
    const list = useDensList();
    const own = denStore().den(denID).view;
    const states = useDensOf(candidates(list, denID, own?.channels.find((c) => c.id === channelID), own?.me?.id));
    return { list, states, threads: threadsAt(list, states, denID, channelID) };
}

/** paneThread is a thread as MessagePane takes it: its den's ID, name,
    host, address and state, and the thread in that den's own terms, its
    members, the member there, its gate and its emoji and links; entry is
    the store's for its den, live whether the page's stream is up, and
    links that den's LinkContext value */
export function paneThread(t, entry, live, links) {
    const v = t.view;
    const c = t.channel;
    const members = new Map((v.members || []).map((m) => [m.id, m]));
    // A DM whose other member's record is missing still draws as a DM,
    // which a null would not.
    const dm = c.kind === 'dm' ? t.partner || undefined : null;
    let closed = '';
    if (isGone(v)) closed = v.error || 'This den no longer accepts this device.';
    else if (dm?.left_at) closed = `${dm.display_name} is no longer in this den.`;
    const typers = [...(entry?.typing?.get(c.id)?.keys() || [])].filter((id) => id !== v.me.id).map((id) => members.get(id)).filter(Boolean);
    return {
        den: t.denID, name: v.name, host: hostOf(v.url), url: v.url,
        state: v.state, offline: showsOffline(live, v.state),
        channel: c, me: v.me, members, role: v.role, dm,
        keys: (v.dm_keys || []).filter((k) => k.channel_id === c.id),
        gate: c.kind === 'dm' ? dmGate(v, c) : notesGate(v),
        changes: c.kind === 'dm' ? v.identities?.[partnerOf(c, v.me.id)]?.changes : undefined,
        closed, limits: v.limits, retention: v.retention, spoilers: !!v.spoilers,
        hasCollections: !!v.has_collections, collections: v.collections || [], channels: inOrder(v).filter((x) => x.kind === 'text'),
        readPosition: t.read?.message_id, lastMessage: t.read?.last_message_id, lastAt: t.read?.last_message_at,
        typing: typers,
        verified: !!(dm && v.identities?.[dm.id]?.verified),
        emoji: denEmoji(t.denID, v.emoji, v.emoji_limits), links,
    };
}

/** usePaneThreads is the threads as the pane takes them: each the same
    object while its den's state, its typing, the stream and its links stay
    the same, and the list the same array while every thread is, so the
    pane can tell what changed under it */
export function usePaneThreads(threads, states, live, linksOf) {
    const held = useRef({ list: [], made: new Map() });
    const made = new Map();
    const list = threads.map((t) => {
        const entry = states.get(t.denID);
        const links = linksOf(t.denID, t.view);
        const was = held.current.made.get(t.key);
        const same = was && was.view === t.view && was.typing === entry?.typing && was.live === live && was.links === links;
        const value = same ? was.value : paneThread(t, entry, live, links);
        made.set(t.key, { view: t.view, typing: entry?.typing, live, links, value });
        return value;
    });
    const before = held.current.list;
    const kept = list.length === before.length && list.every((t, i) => t === before[i]) ? before : list;
    held.current = { list: kept, made };
    return kept;
}

/** dmsElsewhere is what waits in the DMs list but in the conversation
    shown, as the rail's DMs slot counts it: its mentions, and whether a DM
    is unread. A den that let this device go lists none and counts for
    none, and a DM closed since or a blocked member's is in no count */
export function dmsElsewhere(dens, threads) {
    let mentions = slotCount(dens);
    let waiting = dens.reduce((n, d) => n + (isGone(d) ? 0 : d.dm_unread || 0), 0);
    for (const t of threads) {
        const r = t.read;
        if (t.channel.kind !== 'dm' || isGone(t.view) || !r || r.closed || isBlocked(t.view, partnerOf(t.channel, t.view.me?.id))) continue;
        mentions = Math.max(0, mentions - (r.mention_count || 0));
        if (unread(r)) waiting--;
    }
    return { mentions, unread: waiting > 0 };
}

/** headerLabel names a DM's other member and the dens of its conversation,
    each with its address's host, for the header's button */
export function headerLabel(dm, dens) {
    const each = dens.map((d) => `${d.name} (${d.host})`);
    const all = each.length < 3 ? each.join(' and ') : `${each.slice(0, -1).join(', ')} and ${each.at(-1)}`;
    return `${dm.display_name} @${dm.username}, in ${all}`;
}

/** HeaderDens names a conversation's dens in its header, each with its
    address's host for a title: dens are { id, name, host } */
export function HeaderDens({ dens }) {
    return (
        <span class="min-w-0 shrink-[10000] truncate text-xs font-normal text-base-content/60" data-header-dens>
            {dens.map((d, i) => (
                <Fragment key={d.id}>
                    {i > 0 && ' · '}
                    <span data-header-den={d.id} title={d.host}>{d.name}</span>
                </Fragment>
            ))}
        </span>
    );
}

// threadRow is what the profile's place says of one den's thread.
function threadRow(t, live) {
    const v = t.view;
    const dm = t.partner;
    return {
        den: t.denID, name: v.name, host: hostOf(v.url), offline: showsOffline(live, v.state), dm,
        verified: !!(dm && v.identities?.[dm.id]?.verified),
        compare: !!(dm && v.keeps_identities && dm.identity && !dm.left_at),
        expiry: dm && v.disappearing && !dm.left_at && !isGone(v) ? t.channel : null,
    };
}

// ThreadDens is the profile's place's list of a conversation's dens, one
// row a den: its name and its host, the check for that den's account and
// Compare codes, which opens that den's codes, the den's disappearing
// time, and Offline where it is.
function ThreadDens({ rows, onCompare }) {
    return (
        <ul class="flex flex-col gap-4 border-t border-base-300 p-3" data-thread-dens>
            {rows.map((r) => (
                <li key={r.den} class="flex flex-col items-start gap-2" data-thread-den={r.den}>
                    {/* The name may be cut, the host never: a name can copy
                        anything, so the host is what tells two dens apart. */}
                    <span class="flex min-w-0 flex-col self-stretch leading-tight">
                        <span class="truncate font-medium" data-thread-den-name>{r.name}</span>
                        <span class="break-all text-xs text-base-content/60" data-thread-den-host>{r.host}</span>
                    </span>
                    {r.offline && <span class="text-xs text-warning" data-thread-den-offline>Offline</span>}
                    {(r.verified || r.compare) && (
                        <span class="flex items-center gap-1">
                            {r.verified && <VerifiedMark always id={`thread-verified-${r.den}`} name={r.dm.display_name} where={`in ${r.name}`} />}
                            {r.compare && <Button onClick={() => onCompare(r.den, r.dm)}>{r.verified ? 'Compare codes again' : 'Compare codes'}</Button>}
                        </span>
                    )}
                    {r.expiry && <div class="self-stretch"><ExpirySetting denID={r.den} channel={r.expiry} den={r.name} /></div>}
                </li>
            ))}
        </ul>
    );
}

/** ConversationSide is the profile's place beside a DM: the other member's
    profile at the address's den, and with two or more threads each den's
    own part, in place of one den's check, Compare and disappearing time.
    onCompare(den, member) opens that den's codes for that den's member */
export function ConversationSide({ denID, channelID, live, onCompare }) {
    const { list, states, threads } = useConversation(denID, channelID);
    const own = threads.find((t) => t.denID === denID);
    const dm = own?.partner;
    if (!dm) return null;
    const v = own.view;
    const merged = threads.length > 1;
    // The profile stays one element as threads join and leave, so its bio
    // isn't asked for again.
    return (
        <>
            <ProfilePanel key={`${denID}:${dm.id}`} denID={denID} member={dm} me={v.me} online={!!states.get(denID)?.online?.has(dm.id)}
                kept={!merged && v.keeps_identities ? v.identities?.[dm.id] || {} : null} roles={v.roles} densList={list} states={states}
                onCompare={() => onCompare(denID, dm)}
                expiry={!merged && v.disappearing && !dm.left_at && !isGone(v) ? own.channel : null} />
            {merged && <ThreadDens rows={threads.map((t) => threadRow(t, live))} onCompare={onCompare} />}
        </>
    );
}

/** DenScope draws what opens over the panes for another den than the
    address's, as a card or codes from a conversation's thread there, in
    that den's terms: its pictures, emoji and links, kept current with it.
    children(view, online) draws it; links(den, view) is a den's
    LinkContext value */
export function DenScope({ den, links, children }) {
    const { view, online } = useDen(den);
    if (!view) return null;
    return (
        <DenContext.Provider value={den}>
            <EmojiContext.Provider value={denEmoji(den, view.emoji, view.emoji_limits)}>
                <LinkContext.Provider value={links(den, view)}>{children(view, online)}</LinkContext.Provider>
            </EmojiContext.Provider>
        </DenContext.Provider>
    );
}

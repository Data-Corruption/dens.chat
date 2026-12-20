// Collections: channel-scoped shared collections and personal collections,
// which each den keeps for its member, a personal one holding links to
// other dens' messages too. CollectionsRow is the DMs list's way to the
// personal ones; CollectionsPane shows either a text channel's shared
// collections or the member's personal collections of every joined den, as
// tabs; SavePicker lets the member bookmark any message into writable
// shared or personal collections, other dens' personal ones among them
// (creating "Saved" lazily on first bookmark or creating a named collection
// inline).

import { useContext, useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { api } from '../core/api.js';
import { HoverRow } from '../appearance/animations.js';
import { onEvent } from '../core/events.js';
import { compareIds } from '../core/ids.js';
import { nav } from '../core/nav.js';
import { isGone } from '../core/tile.js';
import { Avatar } from '../ui/avatar.jsx';
import { Actions, Button, Choices, ErrorText, Field, Notice, SubmitButton, TextInput, buttonClass, dayTime, useAction } from '../ui/components.jsx';
import { BackIcon, BookmarkIcon, HashIcon, LockIcon, MenuIcon } from '../ui/icons.jsx';
import { Name } from '../appearance/names.jsx';
import { Dialog } from '../manage.jsx';
import { isStaff } from '../people.jsx';
import { LOCKED, partnerOf } from '../private/private.js';
import { Sheet } from '../ui/sheet.jsx';
import { DenScope } from './conversation.jsx';
import { useDen, useDenStates, useDensList } from './denstore.js';
import { Attachments, Viewer, attachmentKind, placeOf } from './files.jsx';
import { Markdown } from './markdown.jsx';
import { ForwardedLabel, LinkContext, answerAt, place } from './msglinks.jsx';
import { Videos } from './youtube.jsx';
import { Games } from './steam.jsx';
import { EventCards } from './denevents.jsx';
import {
    COLLECTIONS, MAX_COLLECTIONS, MAX_COLLECTION_ITEMS, MAX_COLLECTION_NAME, canRemoveCollectionItem, channelCollections, cleanLinks,
    collectionDens, linkDens, linkKey, linkShaped, linkState, personalByDen, personalCollections, pickerSections,
    savedCount, savedInOrder, tabCount,
} from './collections.js';

// wanted is the collection asked for from outside its pane, by the quick
// switcher or by a pick in another den's pane, so the pane opens straight
// to that tab.
let wanted = null;
let asked = 0;
const watchers = new Set();

export function showCollection(denID, collectionID) {
    wanted = { denID, collectionID, n: ++asked };
    watchers.forEach((fn) => fn());
}

// wantedIn is the collection asked for in a den, until a pane takes it.
const wantedIn = (denID) => (wanted?.denID === denID ? wanted.collectionID : '');

function useWanted(denID) {
    const [focus, setFocus] = useState(null);
    useEffect(() => {
        const take = () => {
            if (wanted?.denID !== denID) return;
            setFocus(wanted);
            wanted = null;
        };
        watchers.add(take);
        take();
        return () => watchers.delete(take);
    }, [denID]);
    return focus;
}

// CollectionsRow is the DMs list's row for the member's personal
// collections, every den's in one pane; open marks it while they show.
export function CollectionsRow({ open, onOpen }) {
    return (
        <HoverRow as="li" class={`relative flex min-h-8 select-none items-center gap-1 rounded pr-1 pointer-coarse:min-h-11 ${open ? 'bg-base-300' : 'hover:bg-base-300/60'}`}
            data-collections-row>
            <button type="button" class="flex min-w-0 flex-1 items-center gap-2 self-stretch rounded px-2 text-left after:absolute after:inset-0 after:rounded"
                aria-label="Collections" onClick={onOpen}>
                <span class="text-base-content/50"><BookmarkIcon /></span>
                <span class={`truncate ${open ? '' : 'text-base-content/85'}`}>Collections</span>
            </button>
        </HoverRow>
    );
}

// CollectionTab is a collection's tab: its name and how many messages it
// holds.
function CollectionTab({ col, selected, count, onPick }) {
    return (
        <button type="button" role="tab" aria-selected={selected} data-collection-tab={col.id}
            class={`tab shrink-0 gap-1.5 whitespace-nowrap ${selected ? 'tab-active' : ''}`} onClick={onPick}>
            <span>{col.name}</span>
            <span class="badge badge-ghost badge-xs tabular-nums" data-collection-count={col.id}>{count}</span>
        </button>
    );
}

// DenTabs are the personal collections' tabs: every joined den's, each
// den's under its name, so one den's never sit among another's. den is the
// den whose collections show, cols its own, and the rest come from the
// store, which this alone follows: the pane under it is drawn again for
// its own den's changes only.
function DenTabs({ den, cols, active, count, onPick }) {
    const all = useDensList();
    const states = useDenStates();
    const groups = personalByDen(all?.dens || [], states).map((g) => (g.den.den_id === den.den_id ? { den: g.den, cols } : g));
    if (!groups.some((g) => g.den.den_id === den.den_id)) groups.unshift({ den, cols });
    const held = groups.filter((g) => g.cols.length > 0);
    if (!held.length) return null;
    return (
        <div class="flex min-w-0 shrink-0 items-center gap-4 overflow-x-auto border-b border-base-300 px-3" data-collections-tabs>
            {held.map((g) => {
                const here = g.den.den_id === den.den_id;
                return (
                    <div key={g.den.den_id} class="flex shrink-0 items-center gap-1" data-collections-den={g.den.den_id}>
                        <span class="max-w-40 cursor-default select-none truncate text-xs text-base-content/60" data-collections-den-name>{g.den.name}</span>
                        <div role="tablist" aria-label={`Collections in ${g.den.name}`} class="tabs tabs-border flex-nowrap">
                            {g.cols.map((c) => {
                                const selected = here && active?.id === c.id;
                                return <CollectionTab key={c.id} col={c} selected={selected} count={selected ? count : savedCount(c)} onPick={() => onPick(g.den.den_id, c.id)} />;
                            })}
                        </div>
                    </div>
                );
            })}
        </div>
    );
}

// What the pane holds of no collection.
const NOTHING = { key: '', items: null, links: null, error: '' };

// CollectionsPane renders either a text channel's shared collections (when
// channel is set) or the member's personal collections: every joined den's
// listed, and the messages of one of this den's, the den the address
// names, where a new one is made too. Another den's opens at that den's
// address, in a pane of its own.
export function CollectionsPane({ denID, view, channel = null, members, onList, onBack, onProfile, onJump }) {
    const shared = !!channel;
    const staff = isStaff(view.role);
    const gone = isGone(view);
    const canManage = !gone && (shared ? staff : true);
    // A den that let this device go has no personal collections to list:
    // none of them opens here any more.
    const cols = shared ? channelCollections(view.collections, channel.id) : gone ? [] : personalCollections(view.collections);
    const focus = useWanted(denID);
    // A pick made in another den's pane is here as this one starts, so it
    // opens at that collection, and fetches no other first.
    const [selectedID, setSelectedID] = useState(() => (cols.some((c) => c.id === wantedIn(denID)) ? wantedIn(denID) : cols[0]?.id || ''));
    const [dialog, setDialog] = useState(null);
    const [load, setLoad] = useState(NOTHING);
    const [reloadTick, setReloadTick] = useState(0);
    const [viewing, setViewing] = useState(null);
    const removeAct = useAction();

    // A pick from outside opens its collection once, as soon as the den's
    // state holds it: the collections changing later, as one is made,
    // must not take the pane back to it.
    const applied = useRef(0);
    useEffect(() => {
        if (!focus?.collectionID || applied.current === focus.n) return;
        if (cols.some((c) => c.id === focus.collectionID)) {
            applied.current = focus.n;
            setSelectedID(focus.collectionID);
        }
    }, [focus, cols.map((c) => c.id).join(',')]);

    const active = cols.find((c) => c.id === selectedID) || cols[0] || null;
    const activeID = active?.id || '';
    const activeCount = active?.count ?? -1;
    // A personal collection holds links where its den says so; a den older
    // than links is never asked for them.
    const linked = !shared && !!view.collection_links;
    // What the pane holds is one collection's, so another's messages never
    // show under the tab just picked, nor its failure.
    const key = activeID ? `${denID}:${activeID}` : '';
    const { items, links, error: loadError } = load.key === key ? load : NOTHING;
    // asking says a fetch of the collection is out, whose links may be from
    // before a link's event.
    const asking = useRef(false);

    useEffect(() => {
        if (!activeID) return undefined;
        let live = true;
        asking.current = true;
        // Asked again after a failure, the pane waits as it did at first.
        setLoad((cur) => (cur.key === key && !cur.error ? cur : { ...NOTHING, key }));
        Promise.all([
            api.get(`/api/dens/${denID}/collections/${activeID}/items`),
            linked ? api.get(`/api/dens/${denID}/collections/${activeID}/links`) : null,
        ]).then(
            ([res, got]) => live && setLoad({ key, items: res.items || [], links: cleanLinks(got?.links), error: '' }),
            // Nothing held says nothing of what the collection holds, so
            // the failure shows alone.
            (e) => live && setLoad({ ...NOTHING, key, error: e.message }),
        ).finally(() => {
            if (live) asking.current = false;
        });
        return () => {
            live = false;
        };
    }, [denID, activeID, activeCount, linked, reloadTick]);

    // change applies fn to the messages held of the collection shown, and
    // leaves another's alone, as when the tab changed while a request was
    // out.
    const change = (fn) => setLoad((cur) => {
        if (cur.key !== key || !cur.items) return cur;
        const next = fn(cur.items);
        return next === cur.items ? cur : { ...cur, items: next };
    });
    const keep = (ok) => change((list) => (list.every(ok) ? list : list.filter(ok)));
    const changeLinks = (fn) => setLoad((cur) => {
        if (cur.key !== key || !cur.links) return cur;
        const next = fn(cur.links);
        return next === cur.links ? cur : { ...cur, links: next };
    });
    const dropLink = (l) => changeLinks((list) => (list.some((x) => linkKey(x) === linkKey(l)) ? list.filter((x) => linkKey(x) !== linkKey(l)) : list));

    // Keep open collection items in sync with live message/collection events.
    useEffect(() => {
        if (!activeID) return undefined;
        return onEvent((msg) => {
            if (msg.t !== 'den' || msg.d.den !== denID) return;
            if (msg.d.reset) {
                setReloadTick((n) => n + 1);
                return;
            }
            for (const e of msg.d.events || []) {
                if ((e.t === 'collection.item_added' || e.t === 'collection.item_removed') && e.d?.collection_id === activeID) {
                    setReloadTick((n) => n + 1);
                } else if ((e.t === 'collection.link_added' || e.t === 'collection.link_removed') && e.d?.collection_id === activeID) {
                    const [l] = cleanLinks([e.d]);
                    if (!l) continue;
                    if (asking.current) setReloadTick((n) => n + 1);
                    else if (e.t === 'collection.link_removed') dropLink(l);
                    // A collection holds no more than its den keeps, whatever
                    // the den tells.
                    else changeLinks((list) => (list.length >= MAX_COLLECTION_ITEMS || list.some((x) => linkKey(x) === linkKey(l)) ? list : [l, ...list]));
                } else if (e.t === 'message.deleted' && e.d?.id) {
                    keep((it) => it.message.id !== e.d.id);
                } else if (e.t === 'message.updated' && e.d?.id) {
                    const newer = (it) => it.message.id === e.d.id && !(it.message.revision > e.d.revision);
                    change((list) => (list.some(newer) ? list.map((it) => (newer(it) ? { ...it, message: e.d } : it)) : list));
                } else if (e.t === 'messages.expired' && e.d?.through) {
                    keep((it) => compareIds(it.message.id, e.d.through) > 0);
                }
            }
        });
    }, [denID, activeID]);

    const channelsById = new Map((view.channels || []).map((c) => [c.id, c]));

    function removeItem(messageID) {
        if (!active) return;
        removeAct.run(async () => {
            await api.del(`/api/dens/${denID}/collections/${active.id}/items/${messageID}`);
            keep((it) => it.message.id !== messageID);
        });
    }

    // removeLink is the one way a link leaves a collection: Dens removes
    // none by itself, whatever its card shows.
    function removeLink(l) {
        if (!active || !linkShaped(l)) return;
        removeAct.run(async () => {
            await api.del(`/api/dens/${denID}/collections/${active.id}/links/${l.den_id}/${l.message_id}`);
            dropLink(l);
        });
    }

    // openViewer shows a message's pictures, from den, the den it's in.
    function openViewer(den, m, file, covered = new Set()) {
        const files = (m.attachments || []).filter((f) => attachmentKind(f) === 'image' && !covered.has(f.id));
        const index = files.findIndex((f) => f.id === file.id);
        if (index >= 0) setViewing({ den, at: placeOf(m), files, index });
    }

    // pick opens a collection: this den's here, and another den's at that
    // den's address, where its pane takes the pick as it starts.
    function pick(den, id) {
        if (den === denID) {
            setSelectedID(id);
            return;
        }
        showCollection(den, id);
        nav().dm(den, COLLECTIONS, 'chan');
    }

    const count = active ? tabCount(active, items, links) : 0;
    const saved = items ? savedInOrder(items, links) : null;
    return (
        <>
            <header class="flex min-h-12 items-center gap-2 border-b border-base-300 px-3 py-2">
                {shared ? (
                    <button type="button" class="btn btn-ghost btn-sm gap-1 px-2" data-collections-back onClick={onBack}>
                        <BackIcon size="h-4 w-4" />
                        <span class="truncate">#{channel.name}</span>
                    </button>
                ) : (
                    <button type="button" class="btn btn-ghost btn-sm btn-square md:hidden" aria-label="Direct messages" onClick={onList}>
                        <svg viewBox="0 0 16 16" class="h-5 w-5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true">
                            <path d="M2.5 4h11M2.5 8h11M2.5 12h11" />
                        </svg>
                    </button>
                )}
                <span class="text-base-content/50"><BookmarkIcon size="h-5 w-5" /></span>
                <h2 class="min-w-0 flex-1 truncate font-semibold" data-collections-header>
                    Collections
                </h2>
                {canManage && cols.length < MAX_COLLECTIONS && (
                    <Button kind="primary" data-new-collection onClick={() => setDialog({ kind: 'create' })}>+ Collection</Button>
                )}
            </header>

            {!shared ? (
                <DenTabs den={{ den_id: denID, name: view.name }} cols={cols} active={active} count={count} onPick={pick} />
            ) : cols.length > 0 && (
                <div class="flex items-center gap-2 border-b border-base-300 px-3">
                    <div role="tablist" aria-label="Collections" class="tabs tabs-border min-w-0 flex-1 flex-nowrap overflow-x-auto" data-collections-tabs>
                        {cols.map((c) => (
                            <CollectionTab key={c.id} col={c} selected={active?.id === c.id} count={active?.id === c.id ? count : savedCount(c)}
                                onPick={() => setSelectedID(c.id)} />
                        ))}
                    </div>
                </div>
            )}

            {active && (shared || canManage) && (
                <div class="flex flex-wrap items-center gap-2 border-b border-base-300/60 bg-base-200/40 px-4 py-1.5 text-xs text-base-content/70">
                    {shared ? (
                        <span data-collection-who-badge>{active.who_adds === 'everyone' ? 'Everyone can add messages' : 'Staff only can add messages'}</span>
                    ) : (
                        <span>Personal collection</span>
                    )}
                    {canManage && (
                        <span class="ml-auto flex items-center gap-1">
                            <Button kind="quiet" size="xs" data-edit-collection onClick={() => setDialog({ kind: 'edit', col: active })}>
                                {shared ? 'Edit' : 'Rename'}
                            </Button>
                            <Button kind="danger" size="xs" data-delete-collection onClick={() => setDialog({ kind: 'delete', col: active })}>
                                Delete
                            </Button>
                        </span>
                    )}
                </div>
            )}

            <div class="min-h-0 flex-1 overflow-y-auto" data-collections-body>
                <div class="flex max-w-[1400px] flex-col gap-3 p-4">
                    <ErrorText message={removeAct.error} />
                    {!active ? (
                        // A den that let this device go says so above the
                        // pane, and has nothing to save into.
                        !(gone && !shared) && (
                            <p class="p-3 text-sm text-base-content/70" data-collections-empty>
                                {shared
                                    ? (staff ? `No collections in #${channel.name} yet. Create one to gather important messages here.` : `No collections in #${channel.name} yet.`)
                                    : `No personal collections in ${view.name} yet. Bookmark any message there to save it, or create a collection.`}
                            </p>
                        )
                    ) : loadError ? (
                        <Notice kind="error" data-collection-failed>
                            <span>{loadError}</span>
                            <Actions>
                                <Button onClick={() => setReloadTick((n) => n + 1)}>Retry</Button>
                            </Actions>
                        </Notice>
                    ) : saved === null ? (
                        <div class="p-4"><span class="loading loading-spinner loading-sm"></span></div>
                    ) : saved.length === 0 ? (
                        <p class="p-3 text-sm text-base-content/70" data-collection-items-empty>No messages in this collection yet.</p>
                    ) : (
                        saved.map(({ key: k, item: it, link: l }) => (it ? (
                            <SavedItem key={k} denID={denID} item={it} col={active} view={view} members={members}
                                channelsById={channelsById} canRemove={!gone && canRemoveCollectionItem(active, it, view.me.id, staff)}
                                removing={removeAct.busy} onRemove={() => removeItem(it.message.id)}
                                onProfile={onProfile} onJump={onJump} onView={(m, f, covered) => openViewer(denID, m, f, covered)} />
                        ) : (
                            <SavedLink key={k} link={l} col={active} keeper={denID} canRemove={!gone} removing={removeAct.busy} onRemove={() => removeLink(l)}
                                onProfile={onProfile} onView={openViewer} />
                        )))
                    )}
                </div>
            </div>

            {viewing && (
                <Viewer denID={viewing.den} at={viewing.at} files={viewing.files} index={viewing.index} onClose={() => setViewing(null)}
                    onIndex={(index) => setViewing((v) => v && { ...v, index })} />
            )}
            {dialog?.kind === 'create' && (
                <NewCollectionDialog denID={denID} denName={view.name} channel={channel} onClose={(created, kept) => {
                    setDialog(null);
                    if (created?.id) pick(kept || denID, created.id);
                }} />
            )}
            {dialog?.kind === 'edit' && (
                <CollectionDialog denID={denID} channel={channel} col={dialog.col} onClose={() => setDialog(null)} />
            )}
            {dialog?.kind === 'delete' && (
                <DeleteCollectionDialog denID={denID} col={dialog.col} onClose={(deleted) => {
                    setDialog(null);
                    if (deleted && dialog.col.id === active?.id) {
                        const next = cols.find((c) => c.id !== dialog.col.id);
                        setSelectedID(next?.id || '');
                    }
                }} />
            )}
        </>
    );
}

function sourceLabel(ch, view, members) {
    if (!ch) return null;
    if (ch.kind === 'text') return { kind: 'text', label: `#${ch.name}` };
    if (ch.kind === 'notes') return { kind: 'notes', label: 'Notes' };
    if (ch.kind === 'dm') {
        const other = members.get(partnerOf(ch, view.me.id));
        return { kind: 'dm', label: other ? `DM with ${other.display_name}` : 'Direct message' };
    }
    return null;
}

const CARD = 'rounded-box border p-3 shadow-xs';

// SavedItem is a message of the collection's own den.
function SavedItem(props) {
    const id = props.item.message.id;
    return (
        <article class={`${CARD} border-base-300 bg-base-100`} data-collection-item={id}>
            <SavedMessage {...props} removeMark={{ 'data-remove-item': id }} />
        </article>
    );
}

// What a link's card says where it can't show its message.
export const LINK_GONE = "This message is gone, or you can't see it";
export const LINK_AWAY = "Saved from a den this device isn't in";
export const LINK_FAILED = "Couldn't load this message";

// A den that keeps collections can swap their links without end, and have
// their pane made again whenever it likes, each new card in view a fetch
// from another den. So the fetches for a den's links come from a bucket of
// that den's, for the page's life: LINK_FETCHES, twice what a collection
// holds, to start, and one more each LINK_REFILL up to as many, counted by
// the clock as a fetch asks.
export const LINK_FETCHES = 2 * MAX_COLLECTION_ITEMS;
const LINK_REFILL = 2000;
const linkFetches = new Map();

// takeLinkFetch takes one of the fetches left for the links of the den
// keeper's collections, and says whether there was one.
function takeLinkFetch(keeper) {
    const now = Date.now();
    const b = linkFetches.get(keeper) || { left: LINK_FETCHES, at: now };
    linkFetches.set(keeper, b);
    const gained = Math.floor((now - b.at) / LINK_REFILL);
    if (gained > 0) {
        b.left = Math.min(LINK_FETCHES, b.left + gained);
        b.at += gained * LINK_REFILL;
    }
    // A full bucket gains nothing while it waits.
    if (b.left >= LINK_FETCHES) b.at = now;
    if (b.left <= 0) return false;
    b.left -= 1;
    return true;
}

// SavedLink is a link's card: another den's message, fetched only as the
// card comes into view, through a den this device is in and a channel in
// that den's state, and drawn as an item is under its den's name; or why
// it can't be. The fetch names the den and the channel by the dens list's
// and the state's own IDs, and the message by one cleanLinks checked; it
// takes one of the fetches left to keeper, the den that keeps the
// collection, and where there's none the card makes none.
function SavedLink({ link, col, keeper, canRemove, removing, onRemove, onProfile, onView }) {
    const list = useDensList();
    const { view, loaded } = useDen(link.den_id);
    const links = useContext(LinkContext);
    const box = useRef(null);
    const [seen, setSeen] = useState(false);
    const [got, setGot] = useState(null);
    const [asks, setAsks] = useState(0);
    const at = list ? place({ den: link.den_id, channel: link.channel_id }, { denID: '', view: null, dens: list.dens }, () => view) : null;
    const den = at?.den || null;
    const channelID = at?.channel?.id || '';
    const online = den?.state === 'connected';
    const state = linkState({ listed: !!list, den, view, loaded, channel: at?.channel, got });
    const away = state === 'away';

    useEffect(() => {
        const observer = new IntersectionObserver((entries) => {
            if (entries.some((e) => e.isIntersecting)) {
                setSeen(true);
                observer.disconnect();
            }
        });
        observer.observe(box.current);
        return () => observer.disconnect();
    }, []);

    // A message fetched stays; one that couldn't be, or for which no fetch
    // was left, is asked for again as its den comes back. Only the den's
    // own answer says a message is gone: one newer than what this device
    // kept of a den that isn't connected is missing from the page the
    // service reads from what was kept, as at the channel's end, and the
    // page can hear the den is offline only after that.
    useEffect(() => {
        if (!seen || !channelID || away || (got && !((got.failed || got.spent) && online))) return undefined;
        if (!takeLinkFetch(keeper)) {
            setGot({ spent: true });
            return undefined;
        }
        let live = true;
        answerAt(den.den_id, channelID, link.message_id).then(
            ({ message, keptOffline }) => live && setGot(message ? { message } : keptOffline ? { failed: true } : { gone: true }),
            () => live && setGot({ failed: true }),
        );
        return () => {
            live = false;
        };
    }, [seen, den?.den_id, channelID, link.message_id, away, online, asks]);

    // The message shown follows its den's events, and goes as it does; a
    // DM's that was sealed to a key this device lacked is fetched again as
    // the key comes.
    const shownID = got?.message ? link.message_id : '';
    useEffect(() => {
        if (!shownID) return undefined;
        return onEvent((msg) => {
            if (msg.t !== 'den' || msg.d.den !== link.den_id) return;
            for (const e of msg.d.events || []) {
                if ((e.t === 'message.deleted' && e.d?.id === shownID) || (e.t === 'messages.expired' && e.d?.through && compareIds(shownID, e.d.through) <= 0)) {
                    setGot({ gone: true });
                } else if (e.t === 'message.updated' && e.d?.id === shownID) {
                    setGot((cur) => (cur?.message && !(cur.message.revision > e.d.revision) ? { message: e.d } : cur));
                } else if (e.t === 'dm.key' && e.d?.channel_id === channelID) {
                    setGot((cur) => (cur?.message?.locked ? null : cur));
                    setAsks((n) => n + 1);
                }
            }
        });
    }, [shownID, link.den_id, channelID]);

    const key = linkKey(link);
    const offline = state === 'offline';
    return (
        <article ref={box} class={`${CARD} ${offline ? 'border-transparent bg-base-200' : 'border-base-300 bg-base-100'}`}
            data-collection-link={key} data-link-state={state}>
            {den && (
                <p class="mb-2 flex min-w-0 cursor-default select-none text-xs text-base-content/60">
                    <span class="truncate" data-link-den>{den.name}</span>
                </p>
            )}
            {state === 'message' ? (
                <DenScope den={link.den_id} links={(id, v) => links && { ...links, denID: id, view: v }}>
                    {(v) => (
                        <LinkedMessage denID={link.den_id} item={{ message: got.message, added_at: link.added_at }} col={col} view={v}
                            canRemove={canRemove} removing={removing} removeMark={{ 'data-remove-link': key }} onRemove={onRemove}
                            onProfile={(m, from) => onProfile(m, from, link.den_id)}
                            onJump={() => links?.open(link.den_id, channelID, link.message_id)}
                            onView={(m, f, covered) => onView(link.den_id, m, f, covered)} />
                    )}
                </DenScope>
            ) : state === 'loading' ? (
                <span class="loading loading-dots loading-sm text-base-content/40"></span>
            ) : offline ? (
                <p class="text-sm wrap-break-word text-base-content/60">{got?.spent || online ? LINK_FAILED : `${den.name} is offline`}</p>
            ) : (
                <div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-base-content/70">
                    <span class="min-w-0 flex-1 basis-48">{state === 'gone' ? LINK_GONE : LINK_AWAY}</span>
                    <span class="flex items-center gap-2 text-xs text-base-content/60">
                        <span>{`Saved ${dayTime(link.added_at)}`}</span>
                        {canRemove && (
                            <Button kind="danger" size="xs" disabled={removing} data-remove-link={key} onClick={onRemove}>Remove</Button>
                        )}
                    </span>
                </div>
            )}
        </article>
    );
}

// LinkedMessage is another den's message in a link's card, in that den's
// terms: its members, its channels and its member here.
function LinkedMessage({ view, ...rest }) {
    const members = useMemo(() => new Map((view.members || []).map((m) => [m.id, m])), [view.members]);
    const channelsById = useMemo(() => new Map((view.channels || []).map((c) => [c.id, c])), [view.channels]);
    return <SavedMessage view={view} members={members} channelsById={channelsById} {...rest} />;
}

// SavedMessage is a saved message as its card draws it, removeMark naming
// its Remove for what's checked.
function SavedMessage({ denID, item, col, view, members, channelsById, canRemove, removing, removeMark, onRemove, onProfile, onJump, onView }) {
    const m = item.message;
    const author = members.get(m.author_id);
    const adder = members.get(item.added_by);
    const src = !col.channel_id ? sourceLabel(channelsById.get(m.channel_id), view, members) : null;
    return (
        <>
            <div class="flex items-start gap-3">
                <button type="button" class="mt-0.5 shrink-0 rounded-full" onClick={(e) => author && onProfile(author, e.currentTarget)}
                    aria-label={`${author ? author.display_name : 'Unknown member'}'s profile`}>
                    <Avatar member={author} size="md" />
                </button>
                <div class="min-w-0 flex-1">
                    <div class="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                        <button type="button" class="font-semibold hover:underline" onClick={(e) => author && onProfile(author, e.currentTarget)}>
                            <Name member={author} />
                        </button>
                        <span class="text-xs text-base-content/60">{dayTime(m.created_at)}</span>
                        {src && (
                            <span class="inline-flex items-center gap-1 rounded bg-base-200 px-1.5 py-0.5 text-xs text-base-content/70" data-item-source>
                                {src.kind === 'text' ? <HashIcon size="h-3 w-3" /> : <LockIcon size="h-3 w-3" />}
                                <span class="truncate">{src.kind === 'text' ? src.label.slice(1) : src.label}</span>
                            </span>
                        )}
                    </div>
                    {m.forwarded && !m.locked && (
                        <p class="mt-0.5 flex flex-wrap cursor-default select-none items-center gap-1 text-xs italic text-base-content/60" data-forwarded>
                            <MenuIcon name="forward" size="h-3 w-3" />
                            <ForwardedLabel source={m.forward_source} />
                        </p>
                    )}
                    {m.locked ? (
                        <p class="mt-1 text-sm italic text-base-content/60">{LOCKED[m.locked] || LOCKED.broken}</p>
                    ) : (
                        <>
                            {m.text?.trim() && (
                                <div class="mt-1 wrap-break-word">
                                    <Markdown text={m.text} me={view.me} everyone={m.everyone} />
                                    {m.edited_at ? <span class="text-xs text-base-content/60"> (edited)</span> : null}
                                </div>
                            )}
                            {m.attachments?.length > 0 && (
                                <Attachments denID={denID} at={placeOf(m)} files={m.attachments} onOpen={(f, covered) => onView(m, f, covered)} />
                            )}
                            {m.text && <Videos text={m.text} />}
                            {m.text && <Games text={m.text} />}
                            {m.text && <EventCards text={m.text} />}
                        </>
                    )}
                    <div class="mt-2 flex flex-wrap items-center gap-2 border-t border-base-300/60 pt-2 text-xs text-base-content/60">
                        <span>
                            {col.channel_id
                                ? `Added by ${adder ? adder.display_name : 'Unknown member'} · ${dayTime(item.added_at)}`
                                : `Saved ${dayTime(item.added_at)}`}
                        </span>
                        <span class="flex items-center gap-1">
                            <Button kind="quiet" size="xs" data-jump-message={m.id} onClick={() => onJump(m.channel_id, m.id)}>
                                Jump to message
                            </Button>
                            {canRemove && (
                                <Button kind="danger" size="xs" disabled={removing} {...removeMark} onClick={onRemove}>
                                    Remove
                                </Button>
                            )}
                        </span>
                    </div>
                </div>
            </div>
        </>
    );
}

// NewCollectionDialog is the form for a new collection. A personal one's
// follows the store for the dens that can keep it, which the pane under it
// doesn't.
function NewCollectionDialog({ denID, denName, channel, onClose }) {
    if (channel) return <CollectionDialog denID={denID} channel={channel} onClose={onClose} />;
    return <NewPersonalDialog denID={denID} denName={denName} onClose={onClose} />;
}

function NewPersonalDialog({ denID, denName, onClose }) {
    const all = useDensList();
    const states = useDenStates();
    return <CollectionDialog denID={denID} denName={denName} dens={collectionDens({ den_id: denID, name: denName }, all?.dens, states)} onClose={onClose} />;
}

// CollectionDialog creates or edits a shared or personal collection. A new
// personal one is kept at the den the member picks of dens, where they're
// in several that can keep one, and else at the den whose collections
// show, denName, which the form names. onClose gets what was made, and
// the den it was made in.
function CollectionDialog({ denID, denName = '', channel, col = null, dens = [], onClose }) {
    const shared = !!channel || !!col?.channel_id;
    const [name, setName] = useState(col?.name || '');
    const [whoAdds, setWhoAdds] = useState(col?.who_adds || 'staff');
    const [picked, setPicked] = useState(denID);
    // A den picked may stop being one to pick while the form is open.
    const kept = dens.some((d) => d.den_id === picked) ? picked : denID;
    const picks = !shared && !col && dens.length > 1;
    const act = useAction();

    function submit(e) {
        e.preventDefault();
        const trimmed = name.trim();
        if (!trimmed) return;
        act.run(async () => {
            if (col) {
                const body = { name: trimmed };
                if (shared) body.who_adds = whoAdds;
                const updated = await api.patch(`/api/dens/${denID}/collections/${col.id}`, body);
                onClose(updated);
            } else if (shared) {
                const created = await api.post(`/api/dens/${denID}/channels/${channel.id}/collections`, { name: trimmed, who_adds: whoAdds });
                onClose(created);
            } else {
                const created = await api.post(`/api/dens/${kept}/collections`, { name: trimmed });
                onClose(created, kept);
            }
        });
    }

    const title = col ? (shared ? 'Edit collection' : 'Rename collection') : (shared ? `New collection in #${channel.name}` : 'New personal collection');
    return (
        <Dialog title={title} onClose={() => onClose(null)}>
            <form class="flex flex-col gap-3" onSubmit={submit}>
                <Field label="Name" id="collection-name" hint={!shared && !col && !picks && denName ? `Kept in ${denName}.` : undefined}>
                    <TextInput id="collection-name" value={name} onInput={setName} maxLength={MAX_COLLECTION_NAME}
                        placeholder={shared ? 'Guides' : 'Saved'} required autoFocus data-collection-name />
                </Field>
                {picks && (
                    <Field label="Kept in" hint="This den keeps the list of what you save.">
                        <select class="select w-full" aria-label="Kept in" value={kept} data-collection-den onChange={(e) => setPicked(e.currentTarget.value)}>
                            {dens.map((d) => <option key={d.den_id} value={d.den_id}>{d.name}</option>)}
                        </select>
                    </Field>
                )}
                {shared && (
                    <Choices label="Who can add messages" name="who_adds" choice={whoAdds} onPick={setWhoAdds}
                        choices={[['staff', 'Staff only'], ['everyone', 'Everyone']]}
                        tip="Staff only lets moderators and the owner add or remove messages. Everyone lets anyone who sees this channel add messages and remove their own." />
                )}
                <ErrorText message={act.error} />
                <Actions>
                    <SubmitButton busy={act.busy} disabled={!name.trim()} data-collection-submit>{col ? 'Save' : 'Create'}</SubmitButton>
                    <Button kind="quiet" onClick={() => onClose(null)}>Cancel</Button>
                </Actions>
            </form>
        </Dialog>
    );
}

function DeleteCollectionDialog({ denID, col, onClose }) {
    const act = useAction();
    function confirm() {
        act.run(async () => {
            await api.del(`/api/dens/${denID}/collections/${col.id}`);
            onClose(true);
        });
    }
    return (
        <Dialog title={`Delete "${col.name}"?`} onClose={() => onClose(false)}>
            <p class="text-sm">This removes the collection. The messages saved in it stay where they were sent.</p>
            <ErrorText message={act.error} />
            <Actions>
                <Button kind="danger" busy={act.busy} data-confirm-delete-collection onClick={confirm}>Delete</Button>
                <Button kind="quiet" onClick={() => onClose(false)}>Cancel</Button>
            </Actions>
        </Dialog>
    );
}

const SAVE_POPOVER = { width: 288, height: 340 };

// SavePicker opens beside a message's bookmark button on desktop or as a bottom
// sheet on the phone layout. Toggling any checkbox adds or removes the message
// immediately; clicking the virtual "Saved" row or "+ Create" creates the
// personal collection and adds the message in one step. channelID is the
// message's text channel, whose shared collections it lists, and
// messageChannelID its channel, whatever kind: every other den connected
// that keeps links lists its personal collections too, each under its
// name, which take the message as a link. No other den is asked what it
// holds, which would tell it what the member reads elsewhere: its rows
// start unticked, a press saves there, and the den answers a link it
// already holds as saved.
export function SavePicker({ denID, channelID, messageChannelID = '', messageID, collections, staff, anchor, narrow, onClose }) {
    const [query, setQuery] = useState('');
    const [checked, setChecked] = useState(null);
    const [created, setCreated] = useState([]);
    const [busy, setBusy] = useState('');
    const [error, setError] = useState('');
    const input = useRef(null);
    const all = useDensList();
    const states = useDenStates();
    const groups = messageChannelID ? linkDens(denID, all?.dens, states) : [];
    // The links saved from here, as `<den>:<collection>`, of the message
    // key names.
    const msgKey = `${denID}/${messageID}`;
    const [linked, setLinked] = useState(() => ({ key: msgKey, on: new Set() }));
    const linkedOn = linked.key === msgKey ? linked.on : new Set();

    const [place] = useState(() => {
        if (narrow || !anchor) return null;
        const r = anchor.getBoundingClientRect();
        const vw = document.documentElement.clientWidth;
        const w = Math.min(SAVE_POPOVER.width, vw - 16);
        const h = Math.min(SAVE_POPOVER.height, innerHeight * 0.6);
        const right = Math.max(8, Math.min(vw - r.right, vw - w - 8));
        return r.top - 8 >= h ? { bottom: innerHeight - r.top + 8, right } : { top: Math.max(8, Math.min(r.bottom + 8, innerHeight - h - 8)), right };
    });

    useEffect(() => {
        let live = true;
        api.get(`/api/dens/${denID}/messages/${messageID}/collections`).then(
            (res) => live && setChecked(new Set(res.collection_ids || [])),
            (e) => live && setError(e.message),
        );
        return () => {
            live = false;
        };
    }, [denID, messageID]);

    useEffect(() => {
        if (narrow) return undefined;
        input.current?.focus();
        const away = (e) => {
            if (!e.target.closest?.('[data-save-picker]') && !anchor?.contains(e.target)) onClose();
        };
        const escape = (e) => {
            if (e.key !== 'Escape' || e.defaultPrevented) return;
            e.preventDefault();
            onClose();
            if (anchor?.isConnected) anchor.focus();
        };
        document.addEventListener('pointerdown', away);
        document.addEventListener('keydown', escape);
        return () => {
            document.removeEventListener('pointerdown', away);
            document.removeEventListener('keydown', escape);
        };
    }, [narrow]);

    // Merge collections from view with any freshly created locally before WS catches up.
    const merged = [...(collections || [])];
    for (const c of created) {
        if (!merged.some((x) => x.id === c.id)) merged.push(c);
    }
    const { personal, shared, lazySaved, createName, others } = pickerSections({ collections: merged, channelID, staff, query, others: groups });

    async function toggleLink(den, col) {
        if (busy) return;
        const k = `${den}:${col.id}`;
        const on = !linkedOn.has(k);
        setBusy(k);
        setError('');
        try {
            if (on) await api.post(`/api/dens/${den}/collections/${col.id}/links`, { den_id: denID, channel_id: messageChannelID, message_id: messageID });
            else await api.del(`/api/dens/${den}/collections/${col.id}/links/${denID}/${messageID}`);
            setLinked((cur) => {
                const next = new Set(cur.key === msgKey ? cur.on : []);
                if (on) next.add(k);
                else next.delete(k);
                return { key: msgKey, on: next };
            });
        } catch (e) {
            setError(e.message);
        } finally {
            setBusy('');
        }
    }

    async function toggle(col) {
        if (busy || !checked) return;
        const on = !checked.has(col.id);
        setBusy(col.id);
        setError('');
        try {
            if (on) {
                await api.post(`/api/dens/${denID}/collections/${col.id}/items`, { message_id: messageID });
                setChecked((cur) => new Set(cur).add(col.id));
            } else {
                await api.del(`/api/dens/${denID}/collections/${col.id}/items/${messageID}`);
                setChecked((cur) => {
                    const next = new Set(cur);
                    next.delete(col.id);
                    return next;
                });
            }
        } catch (e) {
            setError(e.message);
        } finally {
            setBusy('');
        }
    }

    async function createAndAdd(name, key) {
        if (busy) return;
        setBusy(key);
        setError('');
        try {
            const col = await api.post(`/api/dens/${denID}/collections`, { name });
            await api.post(`/api/dens/${denID}/collections/${col.id}/items`, { message_id: messageID });
            setCreated((cur) => [...cur, { ...col, count: 1 }]);
            setChecked((cur) => new Set(cur || []).add(col.id));
            setQuery('');
        } catch (e) {
            setError(e.message);
        } finally {
            setBusy('');
        }
    }

    const rowClass = 'flex min-h-9 w-full items-center gap-2 rounded px-2 py-1 text-left text-sm hover:bg-base-200 disabled:opacity-50 pointer-coarse:min-h-11';

    const content = (
        <div class="flex flex-col gap-2" data-save-picker>
            <div class={narrow ? 'px-3 pt-1' : ''}>
                <input ref={input} type="search" class="input input-sm w-full" placeholder="Filter or create collection…"
                    aria-label="Filter or create collection" value={query} maxLength={MAX_COLLECTION_NAME}
                    data-save-filter autocomplete="off"
                    onKeyDown={(e) => {
                        if (e.key === 'Enter' && createName && !busy) {
                            e.preventDefault();
                            createAndAdd(createName, 'create');
                            return;
                        }
                        if (narrow && e.key !== 'Escape') e.stopPropagation();
                    }}
                    onInput={(e) => setQuery(e.currentTarget.value)} />
            </div>
            <div class={`flex flex-col gap-2 overflow-y-auto ${narrow ? 'max-h-72 px-3 pb-2' : 'max-h-60'}`}>
                {checked === null && !error ? (
                    <div class="p-2 text-center"><span class="loading loading-dots loading-sm"></span></div>
                ) : (
                    <>
                        {shared.length > 0 && (
                            <div class="flex flex-col gap-0.5">
                                <div class="px-2 text-xs font-semibold uppercase text-base-content/60">This channel</div>
                                {shared.map((c) => (
                                    <button key={c.id} type="button" role="menuitemcheckbox" aria-checked={!!checked?.has(c.id)}
                                        class={rowClass} disabled={!!busy} data-save-option={c.id} onClick={() => toggle(c)}>
                                        <input type="checkbox" class="checkbox checkbox-xs pointer-events-none" checked={!!checked?.has(c.id)} tabIndex={-1} readOnly />
                                        <span class="min-w-0 flex-1 truncate">{c.name}</span>
                                        <span class="text-xs tabular-nums text-base-content/60">{savedCount(c)}</span>
                                    </button>
                                ))}
                            </div>
                        )}
                        <div class="flex flex-col gap-0.5">
                            <div class="px-2 text-xs font-semibold uppercase text-base-content/60">Personal</div>
                            {lazySaved && (
                                <button type="button" role="menuitemcheckbox" aria-checked="false"
                                    class={rowClass} disabled={!!busy} data-lazy-saved onClick={() => createAndAdd('Saved', 'lazy')}>
                                    <input type="checkbox" class="checkbox checkbox-xs pointer-events-none" checked={false} tabIndex={-1} readOnly />
                                    <span class="min-w-0 flex-1 truncate">Saved</span>
                                </button>
                            )}
                            {personal.map((c) => (
                                <button key={c.id} type="button" role="menuitemcheckbox" aria-checked={!!checked?.has(c.id)}
                                    class={rowClass} disabled={!!busy} data-save-option={c.id} onClick={() => toggle(c)}>
                                    <input type="checkbox" class="checkbox checkbox-xs pointer-events-none" checked={!!checked?.has(c.id)} tabIndex={-1} readOnly />
                                    <span class="min-w-0 flex-1 truncate">{c.name}</span>
                                    <span class="text-xs tabular-nums text-base-content/60">{savedCount(c)}</span>
                                </button>
                            ))}
                            {!lazySaved && personal.length === 0 && !createName && (
                                <p class="px-2 py-1 text-xs text-base-content/60">No matching personal collections.</p>
                            )}
                        </div>
                        {createName && (
                            <button type="button" class={`${buttonClass('quiet', 'sm')} justify-start`} disabled={!!busy}
                                data-save-create onClick={() => createAndAdd(createName, 'create')}>
                                + Create "{createName}"
                            </button>
                        )}
                        {others.map((g) => (
                            <div key={g.den.den_id} class="flex min-w-0 flex-col gap-0.5" data-save-den-group={g.den.den_id}>
                                <div class="truncate px-2 text-xs font-semibold text-base-content/60" data-save-den-name>{g.den.name}</div>
                                {g.cols.map((c) => {
                                    const on = linkedOn.has(`${g.den.den_id}:${c.id}`);
                                    return (
                                        <button key={c.id} type="button" role="menuitemcheckbox" aria-checked={on}
                                            class={rowClass} disabled={!!busy} data-save-option={c.id} data-save-den={g.den.den_id}
                                            onClick={() => toggleLink(g.den.den_id, c)}>
                                            <input type="checkbox" class="checkbox checkbox-xs pointer-events-none" checked={on} tabIndex={-1} readOnly />
                                            <span class="min-w-0 flex-1 truncate">{c.name}</span>
                                            <span class="text-xs tabular-nums text-base-content/60">{savedCount(c)}</span>
                                        </button>
                                    );
                                })}
                            </div>
                        ))}
                    </>
                )}
                {error && <ErrorText message={error} />}
            </div>
        </div>
    );

    if (narrow) {
        return <Sheet label="Save to collection" title={<span class="font-semibold">Save to collection</span>} onClose={onClose}>{content}</Sheet>;
    }
    return (
        <div role="dialog" aria-label="Save to collection"
            class="fixed z-40 w-72 rounded-box border border-base-content/10 bg-base-100 p-2 shadow-xl"
            style={place || { right: 16, bottom: 16 }}>
            {content}
        </div>
    );
}

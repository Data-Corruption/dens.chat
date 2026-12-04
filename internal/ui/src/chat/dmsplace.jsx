// The DMs place's list, drawn from dmsplace.js's rows: under its header, a
// row of notes a den, one row for every den's personal collections, and
// every den's DMs in one list, each row in its own den's context and
// naming its den where more than one is joined, with its address's host in
// the row's label, on the name and heading its menu, since a den's name is
// its own choosing and can be another's; then a line for each den
// whose DMs the list may lack, and one for each den whose DM recovery key
// this device lacks. Its foot holds Do not disturb and the settings' cog,
// under the page's call where the frame gives one.

import { useEffect, useState } from 'preact/hooks';
import { HoverRow } from '../appearance/animations.js';
import { Name } from '../appearance/names.jsx';
import { api } from '../core/api.js';
import { copyText } from '../core/clipboard.js';
import { unread } from '../core/ids.js';
import { chatRoute, nav, pathOf, useNarrow } from '../core/nav.js';
import { mutedIn, notifying } from '../core/notify.js';
import { hostOf, shownCount, tileState } from '../core/tile.js';
import { VerifiedMark } from '../private/private.jsx';
import { Avatar, DenContext } from '../ui/avatar.jsx';
import { StatusText, Tip, useNotifications } from '../ui/components.jsx';
import { openSettings } from '../ui/dialogs.js';
import { BellIcon, CogIcon } from '../ui/icons.jsx';
import { MenuHead, RowMenu } from '../ui/menus.jsx';
import { QuietButton } from '../ui/quiet.jsx';
import { SwitcherButton } from '../ui/switcher.jsx';
import { useCallButton } from '../voice/voice.jsx';
import { MUTED, ROW_BUTTON, UnreadPill, dmMenu, markRead, readStyle, rowLabel, rowShade, useRowMenu } from './chat.jsx';
import { COLLECTIONS } from './collections.js';
import { CollectionsRow } from './collections.jsx';
import { dens as denStore, useDenStates } from './denstore.js';
import { collectionsDen, dmRows } from './dmsplace.js';
import { channelLinkTo } from './links.js';
import { NotesRow } from './notes.jsx';

// The den whose personal collections showed last, which the Collections
// row opens again.
let collectionsShown = '';

// A line under the rows, of a den.
const LINE = 'px-2 py-1 text-sm text-base-content/70';

// DenLine says why the list may lack a den's DMs: its state still on its
// way, not fetched, with a way to ask again, or the den not connected with
// nothing kept of it; or that the den let this device go.
function DenLine({ line }) {
    const { den, why } = line;
    if (why === 'loading') {
        return <p class={`flex items-center gap-2 ${LINE}`} data-dms-line={den.den_id}><span class="loading loading-spinner loading-xs"></span><span class="truncate">{den.name}</span></p>;
    }
    if (why === 'failed') {
        return (
            <p class={LINE} data-dms-line={den.den_id}>
                {den.name}: {line.error}{' '}
                <button type="button" class="link link-primary" onClick={() => denStore().retry(den.den_id)}>Try again</button>
            </p>
        );
    }
    return (
        <p class={LINE} data-dms-line={den.den_id}>
            {why === 'gone' ? `${den.name}: ${den.error || tileState(den)?.words}` : `${den.name} isn't connected, and its DMs show once it is.`}
        </p>
    );
}

// DMsList takes the dens list's dens, open, { den, id } for what the
// channel pane shows of a den, or null, and call, the page's call as the
// frame draws it for a list's foot. A closed DM stays out until it has a
// new message, unless it's open. A DM's row has a menu, as a text
// channel's does, and a ✕ that closes it.
export function DMsList({ dens, open, call }) {
    const states = useDenStates();
    const { rows, notes, collections, keys, lines } = dmRows(dens, states, open);
    const { menu, setMenu, presses, dots } = useRowMenu();
    const [error, setError] = useState('');
    const narrow = useNarrow();
    // The call's button floats in the screen's corner, where the phone
    // layout's list keeps clear of it.
    const button = useCallButton() && narrow;
    // What the member muted, which the rows mark while anything notifies.
    const notifications = useNotifications();
    const bells = notifying(notifications);
    // A row names its den where there is more than one to tell apart.
    const named = dens.length > 1;
    const here = (den, id) => open?.den === den.den_id && open.id === id;
    const collectionsOpen = open?.id === COLLECTIONS;
    useEffect(() => {
        if (collectionsOpen) collectionsShown = open.den;
    }, [collectionsOpen, open?.den]);
    const failed = (err) => setError(err.message);

    // openNotes opens a den's notes, which the den makes the first time,
    // and then only where the page still is once the den answered: the
    // member may have gone elsewhere meanwhile.
    async function openNotes(n) {
        const id = n.den.den_id;
        setError('');
        try {
            let mine = n.channel;
            if (!mine) {
                const from = pathOf(nav().trail);
                mine = await api.post(`/api/dens/${id}/notes`);
                await denStore().reload(id);
                if (pathOf(nav().trail) !== from) return;
            }
            nav().dm(id, mine.id, 'chan');
        } catch (err) {
            failed(err);
        }
    }

    // close closes a DM; closing the one open opens no other in its place.
    // Where the page is once the den answered says whether it's still
    // open: the member may have gone elsewhere meanwhile.
    async function close(r) {
        setError('');
        try {
            await api.post(`/api/dens/${r.den.den_id}/dms/${r.channel.id}/close`);
            const at = chatRoute(pathOf(nav().trail));
            if (at?.denID === r.den.den_id && at.channelID === r.channel.id) nav().home();
        } catch (err) {
            failed(err);
        }
    }

    const menuOf = menu && rows.find((r) => r.key === menu.key);
    const nameOf = (r) => r.partner?.display_name || 'Unknown member';
    const shown = menuOf && {
        label: `Options for ${menuOf.partner?.display_name || 'this DM'}`,
        title: nameOf(menuOf),
        heading: named ? <MenuHead name={`${nameOf(menuOf)} · ${menuOf.den.name}`} host={hostOf(menuOf.den.url)} /> : undefined,
        items: dmMenu({ unread: unread(menuOf.read) }).map((i) => ({ ...i, run: {
            read: () => markRead(menuOf.den.den_id, menuOf.channel, menuOf.read).catch(failed),
            link: () => copyText(channelLinkTo(menuOf.den.url, menuOf.den.den_id, menuOf.channel.id)).catch(failed),
        }[i.key] })),
    };
    // Lines for a den that let this device go say something else than
    // that its DMs may be missing.
    const empty = rows.length === 0 && lines.every((l) => l.why === 'gone');
    return (
        <div class="flex min-h-0 flex-1 flex-col">
            <div class="shrink-0 border-b border-base-300 p-3">
                <div class="flex items-center gap-2">
                    <h2 class="min-w-0 flex-1 truncate px-1 font-semibold leading-6">Direct messages</h2>
                    <SwitcherButton class="-my-1" />
                </div>
            </div>
            <div class="flex min-h-0 flex-1 flex-col overflow-y-auto" data-list-scroll>
                <nav aria-label="Direct messages" class="flex flex-col p-2" data-dms-list>
                    {(notes.length > 0 || collections.length > 0 || rows.length > 0) && (
                        <ul class="flex flex-col">
                            {notes.map((n) => (
                                <NotesRow key={`notes:${n.den.den_id}`} den={n.den.den_id} name={named ? n.den.name : ''} host={named ? hostOf(n.den.url) : ''}
                                    open={!!n.channel && here(n.den, n.channel.id)} onOpen={() => openNotes(n)} />
                            ))}
                            {collections.length > 0 && (
                                <CollectionsRow open={collectionsOpen} onOpen={() => nav().dm(collectionsDen(collections, collectionsShown), COLLECTIONS, 'chan')} />
                            )}
                            {rows.map((r) => {
                                const { den, channel: c, partner: other, read } = r;
                                const s = states.get(den.den_id);
                                const isOpen = here(den, c.id);
                                const isUnread = unread(read) && !isOpen;
                                const isMuted = bells && mutedIn(notifications, den.den_id).channels.has(c.id);
                                const verified = !!(other && s.view.identities?.[other.id]?.verified);
                                const mentions = isOpen ? 0 : read?.mention_count || 0;
                                const who = nameOf(r);
                                const host = named && hostOf(den.url);
                                const id = `${den.den_id}-${c.id}`;
                                return (
                                    <DenContext.Provider key={r.key} value={den.den_id}>
                                        <HoverRow as="li" class={`group relative flex min-h-8 items-center gap-0.5 rounded pr-14 pointer-coarse:min-h-11 pointer-coarse:pr-8 ${rowShade(isOpen)}`}
                                            data-dms-item={r.key} {...presses(r.key)}>
                                            <button type="button" class={`${ROW_BUTTON} ${named ? 'py-1' : ''} ${other?.left_at || r.away ? 'opacity-60' : ''}`} data-dms-row={r.key}
                                                onClick={() => nav().dm(den.den_id, c.id, 'chan')}
                                                aria-label={rowLabel(who, named && den.name, host, verified && 'verified', isMuted && 'muted', mentions && `${mentions} mentions`,
                                                    r.away && 'its den is not connected')}>
                                                <Avatar member={other} size="sm" online={other && !other.left_at && !r.away ? s.online.has(other.id) : undefined} />
                                                <span class={`flex min-w-0 flex-col ${named ? 'leading-tight' : ''}`}>
                                                    <span class="flex min-w-0" data-dms-name><Name member={other} class={`min-w-0 truncate ${readStyle(isUnread, isOpen)}`} /></span>
                                                    {/* Over the button's cover of the row, so the
                                                        pointer finds its title. */}
                                                    {named && <span class="relative z-[1] truncate text-xs text-base-content/60" title={host || undefined} data-dms-den>{den.name}</span>}
                                                </span>
                                            </button>
                                            {isUnread && <UnreadPill />}
                                            {isMuted && <Tip id={`muted-${id}`} label="Muted" trigger={<BellIcon off size="h-3.5 w-3.5" />}>{MUTED}</Tip>}
                                            {verified && <VerifiedMark id={`verified-${id}`} name={who} />}
                                            {mentions > 0 && <span class="badge badge-error badge-xs ml-1" data-dms-mentions>{shownCount(mentions)}</span>}
                                            {dots(r.key, `Options for ${who}`, 'DM options', 'absolute right-7 top-1/2 -translate-y-1/2')}
                                            {/* Touch screens have no hover, so there the ✕ always shows. */}
                                            <button type="button"
                                                class="btn btn-ghost btn-xs btn-square absolute right-1 top-1/2 -translate-y-1/2 touch-room md:pointer-fine:invisible md:pointer-fine:group-hover:visible md:pointer-fine:focus:visible"
                                                aria-label={`Close the DM with ${other ? other.display_name : 'this member'}`} title="Close" onClick={() => close(r)}>
                                                ✕
                                            </button>
                                        </HoverRow>
                                    </DenContext.Provider>
                                );
                            })}
                        </ul>
                    )}
                    {empty && (
                        <p class="cursor-default select-none p-2 text-sm text-base-content/60" data-dms-none>
                            No direct messages yet. Open someone's profile to message them; it's end-to-end encrypted.
                        </p>
                    )}
                    {lines.map((l) => <DenLine key={l.den.den_id} line={l} />)}
                    {keys.map((d) => (
                        <StatusText key={d.den_id} kind="warning" class="px-2 py-1" data-key-needed={d.den_id}>
                            No DM recovery key for <span title={named ? hostOf(d.url) : undefined}>{d.name}</span> on this device.{' '}
                            <button type="button" class="link link-primary" onClick={() => openSettings('password', d.den_id)}>Enter it</button>
                        </StatusText>
                    ))}
                    {error && <StatusText kind="error" role="alert" class="px-2">{error}</StatusText>}
                    {shown && (
                        <RowMenu at={menu.at} label={shown.label} title={shown.title} heading={shown.heading} items={shown.items} back={menu.back}
                            onClose={() => setMenu(null)} />
                    )}
                </nav>
                {/* Room for the call's button over the list's end, so the
                    last row clears it. */}
                {button && <div class="h-11 shrink-0" aria-hidden="true"></div>}
            </div>
            <div class="shrink-0">
                {call}
                {/* As tall as a den's list's foot, so the message box beside
                    either sits at one height. */}
                <div class="flex h-[73px] items-center justify-end gap-1 border-t border-base-300 px-2">
                    <QuietButton />
                    <a href="/settings" class="btn btn-ghost btn-sm btn-square" aria-label="Settings" title="Settings"
                        onClick={(e) => {
                            e.preventDefault();
                            openSettings();
                        }}>
                        <CogIcon />
                    </a>
                </div>
            </div>
        </div>
    );
}

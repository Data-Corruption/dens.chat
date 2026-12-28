// The DMs place's list, drawn from dmsplace.js's rows: under its header,
// one row for every den's notes, one for every den's personal collections,
// and every den's DMs in one list, a row a conversation, each drawn in its
// newest thread's den's context and naming its dens where more than one
// is joined, with each address's host in the row's label, on each name and
// heading its menu, since a den's name is its own choosing and can be
// another's, and a pencil on a row whose draft, any of its threads', holds
// something, but the one open; then a line for each den whose DMs the list
// may lack, and one for each den whose DM recovery key this device lacks.
// A row's menu links its member with another account, and takes a row of
// several threads' accounts apart. DMsFoot is its row of the pane's foot:
// the member's profile in one of their dens, Do not disturb and the
// settings' cog.

import { Fragment } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { HoverRow } from '../appearance/animations.js';
import { Name } from '../appearance/names.jsx';
import { api } from '../core/api.js';
import { copyText } from '../core/clipboard.js';
import { conversationPlace, forgetConversation, profileDen } from '../core/lastplace.js';
import { chatRoute, nav, pathOf, useNarrow } from '../core/nav.js';
import { mutedIn, notifying } from '../core/notify.js';
import { hostOf, isGone, shownCount, tileState } from '../core/tile.js';
import { linksAccounts } from '../core/linkpicker.js';
import { EditProfile } from '../people.jsx';
import { VerifiedMark } from '../private/private.jsx';
import { Avatar, DenContext } from '../ui/avatar.jsx';
import { StatusText, Tip, useNotifications } from '../ui/components.jsx';
import { openLinkPicker, openSettings } from '../ui/dialogs.js';
import { BellIcon, CogIcon } from '../ui/icons.jsx';
import { MenuHead, RowMenu } from '../ui/menus.jsx';
import { QuietButton } from '../ui/quiet.jsx';
import { SwitcherButton } from '../ui/switcher.jsx';
import { useCallButton } from '../voice/voice.jsx';
import { DraftMark, MUTED, ROW_BUTTON, UnreadPill, UserPanel, dmMenu, markRead, readStyle, rowLabel, rowShade, useRowMenu } from './chat.jsx';
import { COLLECTIONS } from './collections.js';
import { CollectionsRow } from './collections.jsx';
import { dens as denStore, useDen, useDenStates, useDensList } from './denstore.js';
import { dropDraft, useDraftMarks } from './drafts.js';
import { accountOf, collectionsDen, dmRows, mutedRow, separable } from './dmsplace.js';
import { channelLinkTo } from './links.js';
import { NotesIcon } from './notes.jsx';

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

// What the notes' row says on a click where no den has made them and none
// that keeps them is connected to make them.
const NOTES_OFFLINE = 'No den that keeps notes is connected.';

// DenNames names a row's dens under its name, a span a den, joined by ·,
// each with its address's host as its title. It sits over the button's
// cover of the row, so the pointer finds the titles. data names each
// den's span for the checks.
function DenNames({ dens, data }) {
    return (
        <span class="relative z-[1] truncate text-xs text-base-content/60">
            {dens.map((d, i) => (
                <Fragment key={d.den_id}>
                    {i > 0 && ' · '}
                    <span title={hostOf(d.url) || undefined} {...{ [data]: d.den_id }}>{d.name}</span>
                </Fragment>
            ))}
        </span>
    );
}

// denWords are what a row's label says of its dens: each den's name and
// its address's host.
const denWords = (dens) => dens.flatMap((d) => [d.name, hostOf(d.url)]);

// NotesRow is the one row of every den's notes at the top of the list,
// naming the dens that keep them where more than one den is joined, and
// marked where draft says a den's notes hold a draft.
function NotesRow({ notes, named, draft, onOpen }) {
    const { open } = notes;
    return (
        <HoverRow as="li" class={`relative flex min-h-8 items-center rounded pointer-coarse:min-h-11 ${open ? 'bg-base-300' : 'hover:bg-base-300/60'} ${draft ? 'pr-2' : ''}`}
            data-notes-row={notes.den.den_id} data-draft={draft ? '' : undefined}>
            <button type="button" class={`flex min-w-0 flex-1 items-center gap-2 self-stretch rounded px-2 text-left after:absolute after:inset-0 after:rounded ${named ? 'py-1' : ''}`}
                aria-label={rowLabel('Notes', ...(named ? denWords(notes.dens) : []), draft && 'draft')} onClick={onOpen}>
                <NotesIcon />
                <span class={`flex min-w-0 flex-col ${named ? 'leading-tight' : ''}`}>
                    <span class={`truncate ${open ? '' : 'text-base-content/85'}`}>Notes</span>
                    {named && <DenNames dens={notes.dens} data="data-notes-den" />}
                </span>
            </button>
            {draft && <DraftMark />}
        </HoverRow>
    );
}

// DMsList takes the dens list's dens, and open, { den, id } of the
// address, or null. A row is open where the address names any of its
// threads. A conversation whose every thread is closed stays out until it
// has a new message, unless it's open. A DM's row has a menu, as a text
// channel's does, which with two or more dens on this device links its
// newest thread's member, still in that den, with another account, and
// separates a row of two threads; and a ✕ that closes every thread of it.
export function DMsList({ dens, open }) {
    const states = useDenStates();
    const listed = useDensList();
    const people = listed?.people;
    const { rows, notes, collections, keys, lines } = dmRows(dens, states, open, people, Date.now());
    const { menu, setMenu, presses, dots } = useRowMenu();
    // A row whose draft holds something, of any of its threads, has a
    // pencil, but the row open, whose pane shows it.
    const drafted = useDraftMarks();
    const hasDraft = (r) => !r.open && r.threads.some((t) => drafted.has(t.key));
    const [error, setError] = useState('');
    const narrow = useNarrow();
    // The call's button floats in the screen's corner, where the phone
    // layout's list keeps clear of it.
    const button = useCallButton() && narrow;
    // What the member muted, which the rows mark while anything notifies.
    const notifications = useNotifications();
    const bells = notifying(notifications);
    // A row names its dens where there is more than one to tell apart.
    const named = dens.length > 1;
    const collectionsOpen = open?.id === COLLECTIONS;
    useEffect(() => {
        if (collectionsOpen) collectionsShown = open.den;
    }, [collectionsOpen, open?.den]);
    const failed = (err) => setError(err.message);

    // openNotes opens the newest notes, or where no den made any, has the
    // first connected den that keeps them make them, and opens them only
    // where the page still is once the den answered: the member may have
    // gone elsewhere meanwhile.
    async function openNotes(n) {
        setError('');
        if (n.thread) return nav().dm(n.thread.denID, n.channel.id, 'chan');
        if (n.offline) return setError(NOTES_OFFLINE);
        const id = n.den.den_id;
        try {
            const from = pathOf(nav().trail);
            const mine = await api.post(`/api/dens/${id}/notes`);
            await denStore().reload(id);
            if (pathOf(nav().trail) === from) nav().dm(id, mine.id, 'chan');
        } catch (err) {
            failed(err);
        }
        return undefined;
    }

    // close closes every thread of a row, and drops the draft of each that
    // closed, whatever another den answered; closing the one open opens no
    // other in its place, and Direct messages reopens none of them. Where
    // the page is once the dens answered says whether it's still open: the
    // member may have gone elsewhere meanwhile.
    async function close(r) {
        setError('');
        const done = await Promise.allSettled(r.threads.map((t) => api.post(`/api/dens/${t.denID}/dms/${t.channel.id}/close`)));
        r.threads.forEach((t, i) => done[i].status === 'fulfilled' && dropDraft(t.denID, t.channel.id));
        const refused = done.find((d) => d.status === 'rejected');
        if (refused) return failed(refused.reason);
        forgetConversation(...r.threads.map((t) => conversationPlace(t.denID, t.channel.id)));
        const at = chatRoute(pathOf(nav().trail));
        if (at && r.threads.some((t) => t.denID === at.denID && t.channel.id === at.channelID)) nav().home();
        return undefined;
    }

    // separate takes a thread's account out of the person it's in; the
    // list changes by itself once the service has.
    async function separate(t) {
        setError('');
        try {
            await api.post('/api/people/unlink', accountOf(t));
        } catch (err) {
            failed(err);
        }
    }

    const menuOf = menu && rows.find((r) => r.key === menu.key);
    const nameOf = (r) => r.partner?.display_name || 'Unknown member';
    const apart = menuOf ? separable(menuOf) : null;
    const person = !!menuOf?.partner && !menuOf.partner.left_at && linksAccounts(listed);
    // The menu's head names the newest thread's den beside whose DM it
    // is, as with one thread, then the rest, each with its host.
    const shown = menuOf && {
        label: `Options for ${menuOf.partner?.display_name || 'this DM'}`,
        title: nameOf(menuOf),
        heading: named ? (
            <>
                <MenuHead name={`${nameOf(menuOf)} · ${menuOf.den.name}`} host={hostOf(menuOf.den.url)} />
                {menuOf.dens.slice(1).map((d) => <MenuHead key={d.den_id} name={d.name} host={hostOf(d.url)} />)}
            </>
        ) : undefined,
        items: dmMenu({ unread: menuOf.unread, person, separate: apart?.denID || '' })
            .map((i) => ({ ...i, run: i.den ? () => separate(apart) : {
                read: () => Promise.all(menuOf.threads.map((t) => markRead(t.denID, t.channel, t.read))).catch(failed),
                link: () => copyText(channelLinkTo(menuOf.den.url, menuOf.den.den_id, menuOf.channel.id)).catch(failed),
                person: () => openLinkPicker(accountOf(menuOf.thread)),
            }[i.key] })),
    };
    // Lines for a den that let this device go say something else than
    // that its DMs may be missing.
    const empty = rows.length === 0 && lines.every((l) => l.why === 'gone');
    return (
        <div class="flex min-h-0 flex-1 flex-col">
            <div class="shrink-0 border-b border-base-300 p-3" data-list-head>
                <div class="flex items-center gap-2">
                    <h2 class="min-w-0 flex-1 truncate px-1 font-semibold leading-6">Direct messages</h2>
                    <SwitcherButton class="-my-1" />
                </div>
            </div>
            <div class="flex min-h-0 flex-1 flex-col overflow-y-auto" data-list-scroll>
                <nav aria-label="Direct messages" class="flex flex-col p-2" data-dms-list>
                    {(notes || collections.length > 0 || rows.length > 0) && (
                        <ul class="flex flex-col">
                            {notes && <NotesRow notes={notes} named={named} draft={hasDraft(notes)} onOpen={() => openNotes(notes)} />}
                            {collections.length > 0 && (
                                <CollectionsRow open={collectionsOpen} onOpen={() => nav().dm(collectionsDen(collections, collectionsShown), COLLECTIONS, 'chan')} />
                            )}
                            {rows.map((r) => {
                                const { den, channel: c, partner: other, thread } = r;
                                const s = states.get(den.den_id);
                                const several = r.threads.length > 1;
                                const isOpen = r.open;
                                const isUnread = r.unread && !isOpen;
                                const isMuted = bells && mutedRow(r, (d, id) => mutedIn(notifications, d).channels.has(id));
                                const mentions = isOpen ? 0 : r.mentions;
                                const draft = hasDraft(r);
                                const who = nameOf(r);
                                const id = `${den.den_id}-${c.id}`;
                                // The dot is the newest thread's den's word, which
                                // it can't give while it isn't connected.
                                const live = thread.view.state === 'connected';
                                return (
                                    <DenContext.Provider key={r.key} value={den.den_id}>
                                        <HoverRow as="li" class={`group relative flex min-h-8 items-center gap-0.5 rounded pr-14 pointer-coarse:min-h-11 pointer-coarse:pr-8 ${rowShade(isOpen)}`}
                                            data-dms-item={thread.key} data-draft={draft ? '' : undefined} {...presses(r.key)}>
                                            <button type="button" class={`${ROW_BUTTON} ${named ? 'py-1' : ''} ${other?.left_at || r.away ? 'opacity-60' : ''}`}
                                                data-dms-row={thread.key} data-dms-threads={r.threads.map((t) => t.key).join(' ')}
                                                onClick={() => nav().dm(den.den_id, c.id, 'chan')}
                                                aria-label={rowLabel(who, ...(named ? denWords(r.dens) : []), draft && 'draft', r.verified && 'verified', isMuted && 'muted', mentions && `${mentions} mentions`,
                                                    r.away && (several ? 'its dens are not connected' : 'its den is not connected'))}>
                                                <Avatar member={other} size="sm" online={other && !other.left_at && live ? s.online.has(other.id) : undefined} />
                                                <span class={`flex min-w-0 flex-col ${named ? 'leading-tight' : ''}`}>
                                                    <span class="flex min-w-0" data-dms-name><Name member={other} class={`min-w-0 truncate ${readStyle(isUnread, isOpen)}`} /></span>
                                                    {named && <DenNames dens={r.dens} data="data-dms-den" />}
                                                </span>
                                            </button>
                                            {draft && <DraftMark />}
                                            {isUnread && <UnreadPill />}
                                            {isMuted && <Tip id={`muted-${id}`} label="Muted" trigger={<BellIcon off size="h-3.5 w-3.5" />}>{MUTED}</Tip>}
                                            {r.verified && <VerifiedMark id={`verified-${id}`} name={who} where={several ? 'in each den' : undefined} />}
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
        </div>
    );
}

// DMsFoot is the member's panel as a den's list has it, for their profile
// in the den profileDen picks, open being the open conversation's: it names
// that den where they're in more than one, and a click edits the profile
// there. Until that den's state is in it's as tall, so the message box
// beside either sits at one height.
export function DMsFoot({ dens, open = '' }) {
    const id = profileDen(dens, open);
    const { view } = useDen(id);
    const [editing, setEditing] = useState('');
    const me = view?.me && (view.members.find((m) => m.id === view.me.id) || view.me);
    if (me) {
        const several = dens.filter((d) => !isGone(d)).length > 1;
        return (
            <DenContext.Provider value={id}>
                <UserPanel me={me} online={view.state === 'connected'} den={several ? dens.find((d) => d.den_id === id) : null} onEdit={() => setEditing(id)} />
                {editing === id && (
                    <EditProfile denID={id} me={me} limits={view.limits} nameStyles={!!view.name_styles} statuses={!!view.statuses} onClose={() => setEditing('')} />
                )}
            </DenContext.Provider>
        );
    }
    return (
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
    );
}

// The quick switcher: a box, and under it what switcherList lists, over
// the page, or as a sheet on the phone layout. ↑ and ↓ move through it,
// Enter opens what's marked, a voice channel's joining its call as a
// click on its row does, and a click or a tap opens a row. Ctrl+K opens
// it, and so does the magnifier atop a den's list and the DMs list, since
// a touch screen has no Ctrl. Every name in it is a den's, shown as text,
// and a den named beside a place has its address's host beside its name,
// each in an element of its own. Forward picks its place in the same box.

import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { api } from '../core/api.js';
import { onEvent } from '../core/events.js';
import { nav, useLayer, useNarrow } from '../core/nav.js';
import { useCoarse } from '../core/touch.js';
import { inDMs, shownDen, switcherList } from '../core/switcher.js';
import { openCall } from '../voice/voice.js';
import { ErrorText, useBackdrop } from './components.jsx';
import { openSwitcher } from './dialogs.js';
import { BookmarkIcon, HashIcon, MenuIcon, SearchIcon, SpeakerIcon } from './icons.jsx';
import { COLLECTIONS, channelCollectionsPath } from '../chat/collections.js';
import { showCollection } from '../chat/collections.jsx';
import { Handle, useDragDown } from './sheet.jsx';

const LABEL = 'Find a channel, DM, collection or den';

// SwitcherButton is the magnifier that opens the switcher.
export function SwitcherButton({ class: extra = '' }) {
    const touch = useCoarse();
    return (
        <button type="button" class={`btn btn-ghost btn-sm btn-square relative touch-room ${extra}`} aria-label={LABEL} title={touch ? LABEL : `${LABEL} (Ctrl+K)`}
            data-switcher-button onClick={openSwitcher}>
            <SearchIcon />
        </button>
    );
}

// go opens what an entry names: a DM, the notes and a personal collection
// in the DMs place, by their kind, and anything else in its den.
function go(e) {
    if (e.kind === 'den') nav().open(`/den/${e.den}`);
    else if (e.kind === 'voice') openCall(e.den, e.id, { den: e.denName, channel: e.name });
    else if (e.kind === 'collection') {
        showCollection(e.den, e.id);
        nav().dm(e.den, COLLECTIONS, 'chan');
    } else if (e.kind === 'channel_collection') {
        showCollection(e.den, e.id);
        nav().den(e.den, channelCollectionsPath(e.channelId), 'chan');
    } else if (inDMs(e)) nav().dm(e.den, e.id, 'chan');
    else nav().den(e.den, e.id, 'chan');
}

function EntryIcon({ e }) {
    if (e.kind === 'text') return <HashIcon />;
    if (e.kind === 'voice') return <SpeakerIcon size="h-4 w-4" />;
    if (e.kind === 'dm') return <MenuIcon name="profile" />;
    if (e.kind === 'notes') return <MenuIcon name="notes" />;
    if (e.kind === 'collection' || e.kind === 'channel_collection') return <BookmarkIcon />;
    return <span class="flex h-4 w-4 items-center justify-center rounded bg-base-300 text-[10px] font-semibold uppercase">{[...e.name][0] || '?'}</span>;
}

export function Switcher({ onClose }) {
    return (
        <PlacePicker label={LABEL} placeholder="Where to?" list={switcherList} data="switcher" onClose={onClose}
            empty={(q) => (q ? 'Nothing matches.' : 'Nothing unread. Type to find a channel, DM or den.')}
            onPick={(e) => {
                onClose();
                go(e);
            }} />
    );
}

// DenName is a den an entry names: its name, and its address's host under
// it, in an element of its own, so no name can write a host beside itself.
// Only the name truncates: the host wraps whole, since its end is what
// tells a copied name from the den it copies.
function DenName({ den }) {
    return (
        <span class="flex min-w-0 flex-col text-xs leading-tight text-base-content/50">
            <span class="max-w-32 truncate" data-switch-den={den.id}>{den.name}</span>
            <span class="break-all text-[10px]" data-switch-host={den.id}>{den.host}</span>
        </span>
    );
}

// PlacePicker is the switcher's box over what list lists for what's typed,
// as switcherList does, from the dens list's dens and people; empty says
// why it lists nothing, and onPick takes the row picked. busy is the key
// of the row being sent, which holds the box, and error why the last pick
// failed. data names the dialog for the checks, and children shows above
// the box.
export function PlacePicker({ label, placeholder, list: listed, empty, onPick, onClose, data, busy = '', error = '', children }) {
    useLayer(onClose);
    const backdrop = useBackdrop(onClose);
    const narrow = useNarrow();
    const drag = useDragDown(onClose, (e) => narrow && !!e.target.closest('[data-sheet-top]'));
    const [query, setQuery] = useState('');
    const [dens, setDens] = useState(null);
    const [people, setPeople] = useState([]);
    const [views, setViews] = useState(() => new Map());
    const [marked, setMarked] = useState(null);
    const box = useRef(null);
    const list = useRef(null);
    const here = shownDen();
    // The list is the stream's as it changes, and a den's state is asked
    // for again as its status moves: a den's places come and go with its
    // connection, as at the app's start, where a share opens this before
    // any den has connected. A list older than the one held is left. A
    // den's state is asked for one request at a time, and again as an
    // answer lands only where the den's status moved while it was out, so
    // a den whose connection flaps has the page ask no faster than the
    // service answers.
    useEffect(() => {
        const opener = document.activeElement;
        box.current?.focus();
        let live = true;
        let held = null;
        const asked = new Map();
        const keep = (id, view) => setViews((m) => new Map(m).set(id, view));
        function ask(id) {
            const a = asked.get(id);
            a.asking = true;
            const at = a.state;
            const landed = (view) => {
                if (!live) return;
                a.asking = false;
                keep(id, view);
                if (a.state !== at) ask(id);
            };
            api.get(`/api/dens/${id}/state`).then(landed, () => landed(null));
        }
        function take(v) {
            if (!live || (held && v.epoch === held.epoch && v.version < held.version)) return;
            held = v;
            setDens(v.dens);
            setPeople(v.people || []);
            for (const d of v.dens) {
                const a = asked.get(d.den_id);
                if (a && a.state === d.state) continue;
                if (a) a.state = d.state;
                else asked.set(d.den_id, { state: d.state, asking: false });
                if (asked.get(d.den_id).asking) continue;
                const shown = shownDen();
                if (d.den_id === shown.den && shown.view?.state === d.state) keep(d.den_id, shown.view);
                else ask(d.den_id);
            }
        }
        api.get('/api/dens').then(take, () => {});
        const stop = onEvent((m) => m.t === 'dens' && take(m.d));
        return () => {
            live = false;
            stop();
            if (opener?.isConnected) opener.focus({ preventScroll: true });
        };
    }, []);
    // Something may yet come: the list unread, a den's state unread, or a
    // den still connecting.
    const waiting = !dens || dens.some((d) => d.state === 'connecting' || !views.has(d.den_id));
    const entries = listed(dens || [], views, here.den, query, people, Date.now());
    // The row marked is held by its place: the list changes under the
    // member as dens connect, and a mark held by its number would move to
    // another place, which Enter takes. Until one is marked the first is,
    // and stays so as rows come in above it; a marked place that's gone
    // leaves none, and Enter picks nothing.
    const first = entries[0]?.key ?? null;
    useLayoutEffect(() => {
        if (marked === null && first !== null) setMarked(first);
    }, [marked, first]);
    const mark = marked ?? first;
    const at = mark === null ? -1 : entries.findIndex((e) => e.key === mark);
    useLayoutEffect(() => {
        list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: 'nearest' });
    }, [at, query]);
    function open(e) {
        if (!busy) onPick(e);
    }
    function keys(e) {
        const n = entries.length;
        if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && n) {
            e.preventDefault();
            const down = e.key === 'ArrowDown';
            // With nothing marked, down is the first and up the last.
            const from = at < 0 ? (down ? -1 : 0) : at;
            setMarked(entries[(from + (down ? 1 : -1) + n) % n].key);
        } else if (e.key === 'Enter' && !e.isComposing) {
            e.preventDefault();
            if (entries[at]) open(entries[at]);
        } else if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            onClose();
        }
    }
    return (
        <div class="fixed inset-0 z-50 flex items-end justify-center bg-black/40 md:items-start md:p-4 md:pt-[12vh]" {...backdrop}>
            <div ref={drag.ref} role="dialog" aria-modal="true" aria-label={label} {...{ [`data-${data}`]: '' }} style={drag.style} {...drag.handlers}
                class="card flex max-h-[calc(100%-1.5rem)] w-full flex-col overflow-hidden bg-base-100 shadow-xl max-md:rounded-b-none md:max-h-[70vh] md:max-w-lg">
                {narrow && <div data-sheet-top class="touch-none"><Handle /></div>}
                <div class="p-3 max-md:pt-1">
                    {children}
                    <label class="input w-full">
                        <SearchIcon />
                        <input ref={box} type="search" role="combobox" aria-expanded="true" aria-controls="switcher-entries" aria-autocomplete="list"
                            aria-activedescendant={entries[at] ? `switch-${at}` : undefined} aria-label={label} placeholder={placeholder} value={query}
                            enterkeyhint="go" autocomplete="off" spellcheck={false} readOnly={!!busy}
                            onInput={(e) => {
                                setQuery(e.currentTarget.value);
                                setMarked(null);
                            }}
                            onKeyDown={keys} />
                    </label>
                </div>
                <ul ref={list} id="switcher-entries" role="listbox" aria-label="Places" class="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pb-2 empty:hidden">
                    {entries.map((e, i) => (
                        <li key={e.key} id={`switch-${i}`} role="option" aria-selected={i === at} data-switch={e.key}
                            class={`flex min-h-9 cursor-pointer items-center gap-2 rounded px-2 pointer-coarse:min-h-11 ${i === at ? 'bg-base-300' : ''}`}
                            onMouseMove={() => i !== at && setMarked(e.key)}
                            onPointerDown={(ev) => ev.preventDefault()} onMouseDown={(ev) => ev.preventDefault()}
                            onClick={() => open(e)}>
                            <span class="text-base-content/50"><EntryIcon e={e} /></span>
                            <span class={`truncate ${e.unread ? 'font-semibold' : ''}`} data-switch-den={e.kind === 'den' ? e.den : undefined}>{e.name}</span>
                            {e.host && <span class="break-all text-xs text-base-content/50" data-switch-host={e.den}>{e.host}</span>}
                            {e.detail && <span class="truncate text-sm text-base-content/50">{e.detail}</span>}
                            {e.dens?.length > 0 && (
                                <span class="ml-auto flex min-w-0 shrink items-center gap-2">
                                    {e.dens.map((d) => <DenName key={d.id} den={d} />)}
                                </span>
                            )}
                            <span class={`flex shrink-0 items-center gap-2 ${e.dens?.length > 0 ? '' : 'ml-auto'}`}>
                                {busy === e.key && <span class="loading loading-spinner loading-xs" aria-label="Sending"></span>}
                                {e.mentions > 0 ? <span class="badge badge-error badge-xs">{e.mentions}</span>
                                    : e.unread && <span class="h-2 w-2 rounded-full bg-base-content" aria-label="unread"></span>}
                            </span>
                        </li>
                    ))}
                </ul>
                {dens && entries.length === 0 && (
                    <p class="cursor-default select-none px-4 pb-4 text-sm text-base-content/60">{empty(query.trim(), waiting)}</p>
                )}
                {error && <div class="px-3 pb-3"><ErrorText message={error} /></div>}
            </div>
        </div>
    );
}

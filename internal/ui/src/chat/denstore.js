// Every joined den's live state, in one place: the dens list as the
// service gives it, and for each den in it the state the service keeps,
// brought up to date by that den's events from the page's one stream, with
// who is online, who is typing and a device that just signed in. A den's
// state loads as the den joins the list and goes as it leaves it, so the
// frame draws from the list alone and each pane waits on its own den.

import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { api } from '../core/api.js';
import { onEvent } from '../core/events.js';
import { applyCalls } from '../voice/voice.js';
import { withEvent } from './denevents.js';
import { withCollection } from './collections.js';

// A typing notice shows this long unless another arrives; senders repeat
// theirs while they type.
const TYPING_SHOWN = 6000;
// The notice of a device just signed in to this member's account shows a
// minute from when it came, whichever den showed then; Devices marks it
// longer.
const NEW_DEVICE_SHOWN = 60000;
// Changes to these reload the den's state rather than being applied here,
// the den's emoji among them.
const STRUCTURAL = new Set([
    'den.updated', 'member.joined', 'member.updated', 'member.left', 'member.roles',
    'channel.created', 'channel.updated', 'channel.deleted',
    'channels.reordered', 'group.created', 'group.updated', 'group.deleted', 'groups.reordered',
    'emoji.created', 'emoji.updated', 'emoji.deleted',
    'role.created', 'role.updated', 'role.deleted',
]);
// Events a reload on its way may have missed, which go again on top of it.
const replayed = (t) => t === 'voice.state' || t === 'presence' || t === 'dm.key' || t === 'identities' || t === 'blocked' || t.startsWith('event.') || t.startsWith('collection.');

// What a den's row in the list says that its state holds too.
const STATUS = ['state', 'error', 'name', 'role', 'url', 'icon'];

// withStatus takes in the den's status on this computer, and gives back
// the same view where it says nothing new: the list comes again for any
// den's change.
function withStatus(view, status) {
    if (STATUS.every((k) => view[k] === status[k])) return view;
    return { ...view, ...Object.fromEntries(STATUS.map((k) => [k, status[k]])) };
}

function applyPresence(online, p) {
    const next = new Set(p.full ? [] : online);
    (p.online || []).forEach((id) => next.add(id));
    (p.offline || []).forEach((id) => next.delete(id));
    return next;
}

// withTyper records that a member is typing in a channel until a time, or,
// with until 0, that they stopped.
function withTyper(typing, channel, member, until) {
    const next = new Map(typing);
    const typers = new Map(next.get(channel) || []);
    if (until) typers.set(member, until);
    else typers.delete(member);
    if (typers.size) next.set(channel, typers);
    else next.delete(channel);
    return next;
}

function expireTypers(typing, now) {
    let changed = false;
    const next = new Map();
    for (const [channel, typers] of typing) {
        const kept = new Map([...typers].filter(([, until]) => until > now));
        changed ||= kept.size !== typers.size;
        if (kept.size) next.set(channel, kept);
    }
    return changed ? next : typing;
}

// withKey puts a DM key's change into the view.
function withKey(view, key) {
    const keys = (view.dm_keys || []).filter((k) => k.id !== key.id);
    return { ...view, dm_keys: [...keys, key] };
}

export function applyReads(view, reads) {
    const changed = new Map(reads.map((r) => [r.channel_id, r]));
    return { ...view, read_states: view.read_states.map((r) => changed.get(r.channel_id) || r) };
}

// What the store says of a den it doesn't hold, or holds nothing of yet.
// loaded says the den's first load came back, with its state or an error.
const NONE = Object.freeze({ view: null, error: '', online: new Set(), typing: new Map(), newDevice: null, loaded: false });

// createDens keeps the dens of a service reached through get, which
// fetches a path, and onEvent, the page's stream. delay is how long a
// reload waits for the changes that come with the one that asked for it,
// and deviceShown how long a new device's notice shows.
export function createDens({ get, onEvent: listen, now = Date.now, delay = 150, deviceShown = NEW_DEVICE_SHOWN }) {
    // list is the dens list, null until the service gave one.
    let list = null;
    // Each den's entry holds what it shows, shown, replaced whole at each
    // change; loads counts its reloads, so one that lands after a newer
    // one is dropped; and caught holds, for each reload out, the events
    // that came while it was: the service may have taken the reload's
    // snapshot before them, so they go again on top of it. timer is the
    // reload it waits to make, and deviceTimer ends its new device's
    // notice.
    const dens = new Map();
    const watchers = new Set();
    let stopEvents = null;
    let typingTimer = null;
    let listing = false;

    const tell = (id) => watchers.forEach((fn) => fn(id));

    function set(id, e, change) {
        e.shown = { ...e.shown, ...change };
        tell(id);
    }

    function quiet(e) {
        clearTimeout(e.timer);
        clearTimeout(e.deviceTimer);
    }

    function takeList(v) {
        if (list && v.epoch === list.epoch && v.version < list.version) return;
        list = v;
        const ids = new Set(v.dens.map((d) => d.den_id));
        const changed = [''];
        for (const [id, e] of dens) {
            if (ids.has(id)) continue;
            // A reload out for a den that left lands on nothing.
            quiet(e);
            dens.delete(id);
            changed.push(id);
        }
        for (const d of v.dens) {
            let e = dens.get(d.den_id);
            if (!e) {
                e = { shown: NONE, loads: 0, caught: new Set(), timer: null, deviceTimer: null };
                dens.set(d.den_id, e);
                load(d.den_id);
            }
            e.caught.forEach((since) => since.push({ t: 'dens', d }));
            const view = e.shown.view && withStatus(e.shown.view, d);
            if (view === e.shown.view) continue;
            e.shown = { ...e.shown, view };
            changed.push(d.den_id);
        }
        changed.forEach(tell);
    }

    function refreshList() {
        if (listing) return;
        listing = true;
        get('/api/dens').then(takeList, () => {}).finally(() => {
            listing = false;
        });
    }

    async function load(id) {
        const e = dens.get(id);
        if (!e) return;
        // This load's snapshot holds whatever a reload was waiting to
        // fetch.
        clearTimeout(e.timer);
        const n = ++e.loads;
        const since = [];
        e.caught.add(since);
        const current = () => dens.get(id) === e && n === e.loads;
        try {
            const next = await get(`/api/dens/${id}/state`);
            if (current()) {
                let view = next;
                let present = new Set(next.online);
                for (const ev of since) {
                    if (ev.t === 'voice.state') view = { ...view, calls: applyCalls(view.calls, ev.d) };
                    else if (ev.t === 'presence') present = applyPresence(present, ev.d);
                    else if (ev.t === 'dm.key') view = withKey(view, ev.d);
                    else if (ev.t === 'identities') view = { ...view, identities: ev.d };
                    else if (ev.t === 'blocked') view = { ...view, blocked: ev.d };
                    else if (ev.t === 'dens') view = withStatus(view, ev.d);
                    else if (ev.t === 'reads') view = applyReads(view, ev.d);
                    else if (ev.t.startsWith('event.')) view = { ...view, events: withEvent(view.events, ev.t, ev.d) };
                    else if (ev.t.startsWith('collection.')) view = { ...view, collections: withCollection(view.collections, ev.t, ev.d) };
                }
                set(id, e, { view, online: present, error: '', loaded: true });
            }
        } catch (err) {
            if (current()) set(id, e, { error: err.message, loaded: true });
        } finally {
            e.caught.delete(since);
        }
    }

    function reloadSoon(id) {
        const e = dens.get(id);
        if (!e) return;
        clearTimeout(e.timer);
        e.timer = setTimeout(() => load(id), delay);
    }

    function expire() {
        let any = false;
        for (const [id, e] of dens) {
            const typing = expireTypers(e.shown.typing, now());
            if (typing !== e.shown.typing) set(id, e, { typing });
            any ||= typing.size > 0;
        }
        if (!any) {
            clearInterval(typingTimer);
            typingTimer = null;
        }
    }

    function hear(msg) {
        if (msg.t === 'reconnected') return dens.forEach((_, id) => reloadSoon(id));
        if (msg.t === 'dens') return takeList(msg.d);
        if (msg.t !== 'den') return undefined;
        const id = msg.d.den;
        const e = dens.get(id);
        if (!e) return undefined;
        if (msg.d.reset) return reloadSoon(id);
        const view = (fn) => e.shown.view && set(id, e, { view: fn(e.shown.view) });
        for (const ev of msg.d.events || []) {
            if (replayed(ev.t)) e.caught.forEach((since) => since.push(ev));
            if (STRUCTURAL.has(ev.t)) reloadSoon(id);
            else if (ev.t === 'presence') set(id, e, { online: applyPresence(e.shown.online, ev.d) });
            else if (ev.t === 'voice.state') view((v) => ({ ...v, calls: applyCalls(v.calls, ev.d) }));
            else if (ev.t === 'typing') {
                set(id, e, { typing: withTyper(e.shown.typing, ev.d.channel_id, ev.d.member_id, now() + TYPING_SHOWN) });
                typingTimer ||= setInterval(expire, 1000);
            } else if (ev.t === 'message.created') {
                if (e.shown.typing.size) set(id, e, { typing: withTyper(e.shown.typing, ev.d.channel_id, ev.d.author_id, 0) });
            } else if (ev.t === 'device.added') {
                set(id, e, { newDevice: { ...ev.d, at: now() } });
                clearTimeout(e.deviceTimer);
                e.deviceTimer = setTimeout(() => dens.get(id) === e && set(id, e, { newDevice: null }), deviceShown);
            } else if (ev.t === 'dm.key') view((v) => withKey(v, ev.d));
            // What this member's Dens kept of identities here.
            else if (ev.t === 'identities') view((v) => ({ ...v, identities: ev.d }));
            // Whom this member blocked here.
            else if (ev.t === 'blocked') view((v) => ({ ...v, blocked: ev.d }));
            // The den's events.
            else if (ev.t.startsWith('event.')) view((v) => ({ ...v, events: withEvent(v.events, ev.t, ev.d) }));
            // The den's collections.
            else if (ev.t.startsWith('collection.')) view((v) => ({ ...v, collections: withCollection(v.collections, ev.t, ev.d) }));
        }
        // The local service counts unread messages and mentions, and says
        // when each channel's newest message came, which the DMs list
        // sorts by: a reload on its way may have missed these too.
        if (msg.d.reads) {
            e.caught.forEach((since) => since.push({ t: 'reads', d: msg.d.reads }));
            view((v) => applyReads(v, msg.d.reads));
        }
        return undefined;
    }

    return {
        // start hears the stream, and asks for the list over plain HTTP
        // too: the stream's socket can open late, since Firefox holds back
        // sockets to an address that recently refused them.
        start() {
            if (stopEvents) return;
            stopEvents = listen(hear);
            refreshList();
        },
        stop() {
            stopEvents?.();
            stopEvents = null;
            clearInterval(typingTimer);
            typingTimer = null;
            dens.forEach(quiet);
        },
        // list is the dens list, null until it's in; den is what the store
        // holds of a den, the same object until it changes.
        list: () => list,
        den: (id) => dens.get(id)?.shown || NONE,
        // watch calls fn with the ID of a den that changed, or '' for the
        // list.
        watch(fn) {
            watchers.add(fn);
            return () => watchers.delete(fn);
        },
        // reload loads a den's state again now, as after this page changed
        // it, and the list with it.
        reload: (id) => load(id).then(refreshList),
        // retry asks again for a den whose last load failed, unless one is
        // out: the store asks as a den joins the list, on a reconnect and
        // on a reset, so what shows a den calls this as it does.
        retry(id) {
            const e = dens.get(id);
            if (e?.shown.error && !e.caught.size) load(id);
        },
        refresh: refreshList,
        dismissDevice(id) {
            const e = dens.get(id);
            if (!e?.shown.newDevice) return;
            clearTimeout(e.deviceTimer);
            set(id, e, { newDevice: null });
        },
    };
}

let page = null;

// dens is the page's store, started on its first use, which is under the
// app's open screens: its stream needs a paired browser.
export function dens() {
    if (!page) {
        page = createDens({ get: api.get, onEvent });
        page.start();
    }
    return page;
}

function useStore(read, mine) {
    const store = dens();
    const [, bump] = useState(0);
    const seen = useRef(null);
    seen.current = read(store);
    useEffect(() => {
        const check = (id) => mine(id) && read(store) !== seen.current && bump((n) => n + 1);
        const stop = store.watch(check);
        // What changed between the render and this.
        if (read(store) !== seen.current) bump((n) => n + 1);
        return stop;
    }, [read, mine]);
    return seen.current;
}

// useDen is what the store holds of a den, kept current, and drawn again
// for that den's changes alone.
export function useDen(id) {
    const fns = useMemo(() => ({ read: (s) => s.den(id), mine: (changed) => changed === id }), [id]);
    return useStore(fns.read, fns.mine);
}

const readList = (s) => s.list();
const isList = (id) => id === '';

// useDensList is the dens list, kept current, or null until it's in.
export function useDensList() {
    return useStore(readList, isList);
}

// useDenStates is every den's state by its ID, kept current, for what
// shows more than one den's; the same Map until a den's state changes, or
// the dens do.
export function useDenStates() {
    const store = dens();
    const [, bump] = useState(0);
    const seen = useRef(null);
    const ids = () => (store.list()?.dens || []).map((d) => d.den_id);
    // The Map keeps the list's order, so the dens in another order are
    // another Map.
    const stale = () => {
        const held = seen.current;
        const now = ids();
        const was = held ? [...held.keys()] : null;
        return !held || was.length !== now.length || now.some((id, i) => was[i] !== id || held.get(id) !== store.den(id));
    };
    if (stale()) seen.current = new Map(ids().map((id) => [id, store.den(id)]));
    useEffect(() => {
        const check = () => stale() && bump((n) => n + 1);
        const stop = store.watch(check);
        // What changed between the render and this.
        check();
        return stop;
    }, []);
    return seen.current;
}

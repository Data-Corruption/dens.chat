// The app: pairing, the first local password, unlocking the Flatpak,
// link previews in a browser new to Dens, and then Dens itself, chosen
// from what /api/status says about this browser: the frame, with its rail
// of dens, or with no den joined the screen that adds one. Over them it
// holds what anything on the page opens: Add a den, Add a device,
// hosting's setup, the settings, a den's Manage dialog, the quick switcher,
// the list of keys, the picker that links a member's accounts, what an
// update brought, and where a share from another of the phone's apps goes;
// and the codes a join gives, a screen of their own.
// Which den shows, and which of its panes, is the page's history's.

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { watchTab } from './core/tabmark.js';
import { api } from './core/api.js';
import { startBackground } from './appearance/background.js';
import { onConnection, onStatus, onUnpaired } from './core/events.js';
import { Card, DocsTip, ErrorText, Field, Lead, Notice, PasswordFields, SubmitButton, TextInput, Waiting, checkPasswords, useAction } from './ui/components.jsx';
import { onOpenAddDen, onOpenAddDevice, onOpenExit, onOpenLinkPicker, onOpenManage, onOpenShortcuts, onOpenSwitcher, onOpenWhatsNew, onShowNewKey } from './ui/dialogs.js';
import { listenForPageKeys, onPageKey } from './core/keys.js';
import { listenForFocus, underHands } from './core/focus.js';
import { ShortcutsDialog } from './ui/shortcuts.jsx';
import { Switcher } from './ui/switcher.jsx';
import { AddDen, HostDen, NoDens } from './addden.jsx';
import { ScreenLock } from './private/confirm.jsx';
import { AddDevice } from './private/link.jsx';
import { asksLinkPreviews, setLinkPreviews } from './chat/links.js';
import { ALL_PREVIEWS, LinkPreviews, previewsKept } from './chat/linkpreviews.jsx';
import { ManageDialog } from './manageden.jsx';
import { ExitDialog } from './yourden.jsx';
import { LinkPicker } from './linkpicker.jsx';
import { Approvals, FinishStartOver, PendingSignIns, RecoveryCodes } from './private/private.jsx';
import { RelayBar } from './voice/relay.jsx';
import { SettingsDialog, onOpenSettings } from './settings.jsx';
import { Frame } from './frame.jsx';
import { UpdateNotice } from './update.jsx';
import { WhatsNew } from './whatsnew.jsx';
import { dens, useDensList } from './chat/denstore.js';
import { forgetAll, forgetDen } from './chat/drafts.js';
import { SharePicker } from './chat/sharepicker.jsx';
import { placeOf } from './chat/dmsplace.js';
import { openAt } from './chat/messages.jsx';
import { EVENTS } from './chat/denevents.js';
import { showEvent } from './chat/denevents.jsx';
import { setupNeeded } from './core/hosting.js';
import { keptPlace, startAt } from './core/lastplace.js';
import { inApp } from './core/platform.js';
import { takeNews } from './core/whatsnew.js';
import { chatRoute, nav, pathOf, useNarrow, useTrail } from './core/nav.js';
import { sweepStoredKeys } from './core/storedkeys.js';
import { startNotifications } from './core/notify.js';
import { DockedPlayer, SharePlayer } from './voice/player.jsx';
import { CallBox, CallButton } from './voice/voice.jsx';

// The most of a share's text the page puts in a message box: a longer one
// is read as none, since the shell passes no more.
const SHARED_TEXT = 20000;

// readShare is what another of the phone's apps shared, as the Android
// app's shell says it: how many files the shell holds for the page's
// share picker to ask for, the ID the picker asks them by, and the text.
// Only the app's page reads one: any site can send a desktop's browser to
// an address of the page's. Files with no ID are none: the shell gives a
// share's files only to the ID it made for it, which an address the shell
// didn't write can't name.
function readShare(params, app) {
    if (!app || !/^[0-9]{1,2}$/.test(params.get('share') || '')) return null;
    const id = /^[0-9a-f]{32}$/.test(params.get('id') || '') ? params.get('id') : '';
    const files = id ? Number(params.get('share')) : 0;
    const text = params.get('text') || '';
    const share = { files, text: text.length > SHARED_TEXT ? '' : text, id: files > 0 ? id : '' };
    return share.files > 0 || share.text ? share : null;
}

// shareFragment writes a share back as the shell wrote it, for a reload to
// read.
function shareFragment({ files, text, id }) {
    return `#share=${files}${id ? `&id=${id}` : ''}${text ? `&text=${encodeURIComponent(text)}` : ''}`;
}

// dens open opens the page with a one-time token in the URL fragment,
// which never reaches the server in the request line, and a notification's
// click with the message to open there too, or the event,
// and the Android app's shell, on a page that shows, where to open it, or
// what another app shared. The page reads them before its history starts,
// which takes them out of the address.
function readFragment(loc = window.location, app = inApp()) {
    if (!loc.hash.startsWith('#')) return { token: '', message: '', event: '', open: '', share: null };
    const params = new URLSearchParams(loc.hash.slice(1));
    const id = (key) => (/^[0-9]+$/.test(params.get(key) || '') ? params.get(key) : '');
    const open = chatRoute(params.get('open') || '') ? params.get('open') : '';
    return { token: params.get('token') || '', message: id('message'), event: id('event'), open, share: readShare(params, app) };
}

// readStart reads what the page opens with: its fragment, and the last
// place the browser kept, which is for a page opened at / with nowhere
// else to go.
export function readStart(loc = window.location, app = inApp()) {
    const fragment = readFragment(loc, app);
    return { ...fragment, place: loc.pathname === '/' && !fragment.open ? keptPlace() : '' };
}

// openThere opens a fragment's message: in the channel it names, or the
// channel the address names, which it opens, by go; or its event, in the
// den's events.
function openThere({ message, event, open }, go) {
    const to = open || window.location.pathname;
    if (open) go(open);
    const at = chatRoute(to);
    if (event && at?.channelID === EVENTS) showEvent(at.denID, event);
    else if (message && at?.channelID && /^[0-9]+$/.test(at.channelID)) openAt(at.denID, at.channelID, message);
}

// takeSettingsPath opens the settings over the root for /settings, where
// they were a page of their own: a section of '' is the settings open at
// their first, or on the phone layout their list, and null is closed.
function takeSettingsPath() {
    if (window.location.pathname !== '/settings') return null;
    history.replaceState(null, '', '/');
    return { section: '', denID: '' };
}

// Screen is a page of one column in the middle of the window: the first
// run's screens, unlocking, and Dens with no den. Once Dens is open it
// holds Relay's bar and the call above them, in one block, as a list's
// foot does in the frame, and on the phone layout the shares the member
// watches, docked under it.
function Screen({ open, children }) {
    const narrow = useNarrow();
    return (
        <main class="min-h-0 flex-1 overflow-y-auto">
            <div class="mx-auto flex min-h-full max-w-2xl flex-col gap-4 p-6">
                {open && (
                    <div class="flex flex-col divide-y divide-base-300 rounded-box bg-base-200 empty:hidden" data-home-call>
                        <RelayBar look="box" />
                        <CallBox />
                    </div>
                )}
                {open && narrow && <div class="overflow-hidden rounded-box empty:hidden"><DockedPlayer /></div>}
                {children}
            </div>
        </main>
    );
}

// Opened is Dens once it's open: the frame, as soon as the dens list holds
// a den, and with none the screen that adds one, whatever the address.
// Over either it holds Add a den, Add a device and hosting's setup,
// and in their place the codes a join gives, a screen only Done closes,
// since the den gives them once: a dialog would lose them to a tap
// outside it, Escape or Back. The store behind the list starts here, since
// its stream needs a paired browser. start holds the last place the
// browser kept, for the first list to use, once.
export function Opened({ status, trail, navigate, start }) {
    const list = useDensList();
    // adding is what Add a den starts from while it's open, and the
    // sign-in it follows once one waits for approval; device says Add
    // a device is open, for the den whose ID it is, or '' for whichever
    // den can; setup says hosting's setup is.
    const [adding, setAdding] = useState(null);
    const [device, setDevice] = useState(null);
    const [setup, setSetup] = useState(false);
    const [codes, setCodes] = useState(null);
    // landing is the den a join or a sign-in ended in, which the page
    // opens once the list holds it.
    const [landing, setLanding] = useState('');
    useEffect(() => onOpenAddDen((from) => setAdding(from)), []);
    useEffect(() => onOpenAddDevice(setDevice), []);
    // A den's new key, as a finished start over gives it, shows where a
    // join's codes do, and leaves the member where they were.
    useEffect(() => onShowNewKey(({ den, seal }) => setCodes({ den, codes: [], seal, stay: true })), []);

    // Before the first frame is painted, so the DMs place doesn't show on
    // the way to a den; and only while the member has gone nowhere. A
    // list with no den may be the service's as it starts, before its dens
    // are loaded, so the place kept waits for a list that holds one.
    const listed = !!list?.dens?.length;
    useLayoutEffect(() => {
        if (!listed || start.current === null) return;
        const to = startAt(start.current, list.dens);
        start.current = null;
        if (to && !nav().went && pathOf(nav().trail) === '/') nav().send(to);
    }, [listed]);
    // What the browser keeps that nothing reads goes, once the service's
    // list says which dens this device is in.
    useEffect(() => {
        if (list) sweepStoredKeys(list);
    }, [list]);

    const joined = list?.dens || [];
    useEffect(() => {
        if (!landing || !joined.some((d) => d.den_id === landing)) return;
        setLanding('');
        nav().open(`/den/${landing}`);
    }, [landing, list]);
    useEffect(() => {
        if (list && device !== null && (device ? !joined.some((d) => d.den_id === device) : !joined.length)) setDevice(null);
    }, [device, list]);
    // A new device that asks to be allowed is answered on any page, one
    // loaded since the code was shown among them.
    // shut is the one the member closed, which the list may still hold.
    const [shut, setShut] = useState('');
    const link = list?.link?.id === shut ? undefined : list?.link;
    const asks = link?.stage === 'asking' || link?.stage === 'ready';

    const onJoined = (result) => {
        setAdding(null);
        setSetup(false);
        setCodes({ den: result.den, codes: result.recovery_codes, seal: result.seal, joined: true });
        dens().refresh();
    };
    const hosting = list?.hosting;
    const offerHosting = !!hosting?.can_host && !hosting.enabled;
    let page;
    if (codes) {
        page = (
            <Screen open>
                <Lead>
                    <section class="card bg-base-200">
                        <div class="card-body">
                            <RecoveryCodes den={codes.den} codes={codes.codes} seal={codes.seal} joined={codes.joined} onDone={() => {
                                // What was asked for behind the codes
                                // doesn't open as they go.
                                setAdding(null);
                                setDevice(null);
                                setSetup(false);
                                setCodes(null);
                                if (!codes.stay) setLanding(codes.den.den_id);
                            }} />
                        </div>
                    </section>
                </Lead>
            </Screen>
        );
    } else if (!list) {
        page = (
            <Screen open>
                <UpdateNotice status={status} />
                <Waiting label="Waiting for Dens on this device…" />
            </Screen>
        );
    } else if (!joined.length) {
        // The sign-ins waiting here show as cards, but the one Add a den
        // shows; one given up for a recovery code goes on in Add a den.
        page = (
            <Screen open>
                <UpdateNotice status={status} />
                <PendingSignIns list={(list.sign_ins || []).filter((p) => p.id !== adding?.pending?.id)}
                    onRecover={(p) => setAdding({ den: p.url, username: p.username, recover: true })} />
                {setupNeeded(hosting) && <HostDen hosting={hosting} onJoined={onJoined} />}
                <NoDens offerHosting={offerHosting} onAdd={setAdding} />
            </Screen>
        );
    } else {
        page = (
            <div class="min-h-0 flex-1">
                <Frame list={list} trail={trail} navigate={navigate} status={status} onSetUp={() => setSetup(true)} />
            </div>
        );
    }
    const over = !!list && !codes;
    return (
        <>
            {page}
            {over && adding && (
                <AddDen start={adding} signIns={list.sign_ins || []} dens={joined} offerHosting={offerHosting} onJoined={onJoined}
                    onSignedIn={(denID) => {
                        setAdding(null);
                        setLanding(denID || '');
                    }}
                    onClose={() => setAdding(null)} onPending={(pending) => setAdding((a) => ({ ...a, pending }))} />
            )}
            {over && joined.length > 0 && (device !== null || asks) && (
                <AddDevice key={device || ''} dens={joined} denID={device || ''} link={link} carries={list.carries} onClose={() => {
                    setShut(link?.id || '');
                    setDevice(null);
                }} />
            )}
            {over && setup && joined.length > 0 && setupNeeded(hosting) && <HostDen hosting={hosting} onJoined={onJoined} onClose={() => setSetup(false)} />}
        </>
    );
}

export function App({ instance, version, pair, pairLink }) {
    const [state, setState] = useState({ phase: 'loading' });
    // Read before the history starts, which useTrail does, and before
    // /settings gives way to the root, which isn't opening there.
    const [first] = useState(readStart);
    const startPlace = useRef(first.place);
    const [settings, setSettings] = useState(takeSettingsPath);
    const trail = useTrail();
    const [live, setLive] = useState(true);
    const [manage, setManage] = useState(null);
    const [switching, setSwitching] = useState(false);
    const [shortcuts, setShortcuts] = useState(false);
    // linking is the account Link with another account's picker is open
    // for, as { den_id, member_id }, or null.
    const [linking, setLinking] = useState(null);
    // asked says a browser new to Dens answered about link previews on the
    // screen that asks, which then goes.
    const [asked, setAsked] = useState(false);
    // share is what another of the phone's apps shared, until the member
    // picks where it goes or dismisses it; news is what an update brought,
    // 'card', or every release's notes, 'all', while either shows.
    const [share, setShare] = useState(first.share);
    const [news, setNews] = useState(null);
    useEffect(() => onOpenWhatsNew(() => setNews('all')), []);
    const closeShare = useCallback(() => setShare(null), []);
    const closeNews = useCallback(() => setNews(null), []);
    useEffect(() => onOpenSettings(setSettings), []);
    useEffect(() => onOpenManage(setManage), []);
    useEffect(() => onOpenSwitcher(() => setSwitching(true)), []);
    useEffect(() => onOpenShortcuts(() => setShortcuts(true)), []);
    useEffect(() => onOpenLinkPicker(setLinking), []);
    const closeSettings = useCallback(() => setSettings(null), []);
    const closeSwitcher = useCallback(() => setSwitching(false), []);
    const closeShortcuts = useCallback(() => setShortcuts(false), []);
    // stored says the dens' store is up, which navigate asks once it is.
    const stored = useRef(false);

    // navigate goes to the screen an address names, as a link to it does.
    // A DM's address goes straight into the DMs place where its den's
    // state is in to say it's one, so the history needs no correction.
    const navigate = (to) => {
        const at = chatRoute(to);
        if (at && stored.current && placeOf(dens().den(at.denID).view, at.channelID) === 'dms') nav().dm(at.denID, at.channelID, 'chan');
        else nav().open(to);
    };

    async function load() {
        try {
            const status = await api.get('/api/status');
            // A new phone is asked nothing on its way in: link previews start
            // on, which its first screen says.
            if (status.screenLock && asksLinkPreviews()) setLinkPreviews(previewsKept(ALL_PREVIEWS));
            setState({ phase: 'ready', status });
        } catch (e) {
            if (e.status === 401) setState({ phase: 'unpaired' });
            else setState({ phase: 'failed', error: e.message });
        }
    }

    useEffect(() => {
        const { token } = first;
        openThere(first, navigate);
        (async () => {
            if (token) {
                try {
                    await api.post('/api/pair', { token });
                } catch (e) {
                    setState({ phase: 'unpaired', error: e.message });
                    return;
                }
            }
            await load();
        })();
        // A pairing link pasted into a tab already on this page changes only
        // the fragment, which doesn't load the page again, as does the
        // Android app's shell opening a notification's message on the page
        // it shows.
        const onHash = async () => {
            const fragment = readFragment();
            const next = fragment.token;
            if (fragment.open || fragment.message || fragment.event) openThere(fragment, navigate);
            if (fragment.share && !next) {
                // A share's text is in the address, and goes from it at
                // once, as a token does; the entry its fragment made goes
                // too, unless the fragment also says where to open.
                history.replaceState(history.state, '', window.location.pathname);
                if (!fragment.open) nav().read();
                setShare(fragment.share);
            }
            if (!next) return;
            // A token works once: the reload mustn't find it again, but a
            // share that came with it must.
            const kept = fragment.share ? shareFragment(fragment.share) : '';
            history.replaceState(history.state, '', window.location.pathname + kept);
            try {
                await api.post('/api/pair', { token: next });
                window.location.reload();
            } catch (e) {
                setState({ phase: 'unpaired', error: e.message });
            }
        };
        window.addEventListener('hashchange', onHash);
        const stopUnpaired = onUnpaired(() => setState({ phase: 'unpaired' }));
        return () => {
            window.removeEventListener('hashchange', onHash);
            stopUnpaired();
        };
    }, []);

    const ready = state.phase === 'ready';
    const locked = ready && state.status.locked;
    // open is Dens ready to use and unlocked, which everything but this page's
    // first screens needs.
    const passwordSet = ready && state.status.passwordSet;
    // Where the phone's screen lock stands in for a password, none is asked
    // for first.
    const screenLock = ready && !!state.status.screenLock;
    const open = (passwordSet || screenLock) && !locked;
    const lock = useMemo(() => ({ on: screenLock, refresh: load }), [screenLock]);
    // A browser new to Dens answers about link previews before any page,
    // a den's too, as a notification's link may open one.
    const asking = open && !asked && asksLinkPreviews();
    const chat = open && !asking ? chatRoute(pathOf(trail)) : null;
    stored.current = open && !asking;
    // The event stream needs a paired browser, so it starts only then, and
    // with it the chat's background and the notifications this page shows,
    // whose click opens their message.
    useEffect(() => (open ? onConnection(setLive) : undefined), [open]);
    // A service that comes back after the stream lost it may be another
    // start of it, locked as the Flatpak's is: the page shows what it says
    // of itself at once.
    useEffect(() => (open ? onStatus((status) => setState({ phase: 'ready', status })) : undefined), [open]);
    // Escape closes the layer on top, and a key that types goes to the
    // message box (focus.js), on every screen.
    useEffect(() => listenForFocus(window, () => nav().escape()), []);
    // Ctrl+K and Ctrl+/ open the switcher and the list of keys, unless
    // something else is open, and close them again.
    useEffect(() => {
        if (!open) return undefined;
        const stops = [
            listenForPageKeys(window),
            onPageKey('switcher', ({ layer }) => setSwitching((on) => (on ? false : !layer))),
            onPageKey('keys', ({ layer }) => setShortcuts((on) => (on ? false : !layer))),
        ];
        return () => stops.forEach((stop) => stop());
    }, [open]);
    useEffect(() => (open ? watchTab() : undefined), [open]);
    // What an update brought opens once, on the first page of the new
    // version that's open with the link previews' question answered: what
    // remembers it is one of Dens's keys, and one kept before that answer
    // would have the browser read as not new to Dens. It waits for a
    // share's picker, which the member came for, and is asked for only
    // once it can show.
    const settled = open && !asking;
    const sharing = !!share;
    useEffect(() => {
        if (!settled || sharing) return undefined;
        let live = true;
        takeNews().then((yes) => live && yes && setNews((n) => n || 'card'), () => {});
        return () => {
            live = false;
        };
    }, [settled, sharing]);
    useEffect(() => {
        if (!open) return;
        startBackground();
        startNotifications((n) => {
            if (n.event) {
                showEvent(n.den, n.event);
                navigate(`/den/${n.den}/${EVENTS}`);
                return;
            }
            openAt(n.den, n.channel, n.message);
            navigate(`/den/${n.den}/${n.channel}`);
        });
    }, [open]);
    // An update installed meanwhile, as in the software center, shows once
    // the member is back on the page, and within a minute while they stay:
    // the service asks the newest build installed as the page asks
    // for its status.
    useEffect(() => {
        if (!open) return undefined;
        let last = Date.now();
        const refresh = () => {
            if (document.visibilityState !== 'visible' || Date.now() - last < 10000) return;
            last = Date.now();
            api.get('/api/status').then((status) => setState({ phase: 'ready', status }), () => {});
        };
        document.addEventListener('visibilitychange', refresh);
        const timer = setInterval(refresh, 60000);
        return () => {
            document.removeEventListener('visibilitychange', refresh);
            clearInterval(timer);
        };
    }, [open]);
    // A page that outlives its Dens being locked, or its pairing, keeps
    // none of what its member was writing.
    useEffect(() => {
        if (locked || state.phase === 'unpaired') forgetAll();
    }, [locked, state.phase]);
    let page;
    // The first run's screens, and unlocking, are one thing to do each,
    // in the middle of the window under the mark.
    if (state.phase === 'loading') {
        page = <span class="loading loading-spinner"></span>;
    } else if (state.phase === 'failed') {
        page = <ErrorText message={state.error} />;
    } else if (state.phase === 'unpaired') {
        page = <Lead><Unpaired pair={pair} pairLink={pairLink} error={state.error} /></Lead>;
    } else if (!passwordSet && !screenLock) {
        page = <Lead><SetPassword canRemember={'remember' in state.status} onDone={load} /></Lead>;
    } else if (locked) {
        page = <Lead><Unlock remembered={!!state.status.remember?.on} onDone={load} onOpened={(status) => setState({ phase: 'ready', status })} /></Lead>;
    } else {
        page = <Lead><Paired browser={!!(pair || pairLink)} onDone={() => setAsked(true)} /></Lead>;
    }

    // Nothing inside scrolls the window: each screen scrolls within
    // itself, and what runs past the window's edge for a moment, as a
    // tip before it's moved in, would give the window scroll bars, which
    // where they take room make room for themselves to stay.
    return (
        <ScreenLock.Provider value={lock}>
            <div class="flex h-screen flex-col overflow-clip">
                {open && !live && (
                    <Notice kind="warning" class="shrink-0 rounded-none">Lost touch with the Dens service on this device; reconnecting…</Notice>
                )}
                {open && !asking
                    ? <Opened status={state.status} trail={trail} navigate={navigate} start={startPlace} />
                    : <Screen open={open}>{page}</Screen>}
                {/* The shares this member watches play over every page, and
                    the call's button floats over them on a touch screen. */}
                {open && <SharePlayer />}
                {open && <CallButton />}
                {/* Opened for a den, or over a den's page, they hold that
                    den's sections of the member's own. */}
                {open && settings !== null && (
                    <SettingsDialog section={settings.section} denID={settings.denID || chat?.denID || ''} navigate={navigate}
                        onSection={(section) => setSettings((v) => ({ ...v, section }))} onClose={closeSettings} instance={instance} version={version}
                        pair={pair} status={state.status} />
                )}
                {open && switching && <Switcher onClose={closeSwitcher} />}
                {open && shortcuts && <ShortcutsDialog onClose={closeShortcuts} />}
                {open && linking && <LinkPicker key={`${linking.den_id}:${linking.member_id}`} account={linking} onClose={() => setLinking(null)} />}
                {open && manage && (
                    <ManageDialog key={manage.denID} denID={manage.denID} section={manage.section}
                        onSection={(section) => setManage((m) => ({ ...m, section }))} onClose={() => setManage(null)} />
                )}
                {/* Over the settings, whose Leave den opens it. */}
                {open && <Exits onLeft={closeSettings} />}
                {/* What an update brought and a share's picker open by
                    themselves, over whatever is open, Manage too; the first
                    waits for the second, which the member came for. */}
                {settled && news && !share && <WhatsNew key={news} all={news === 'all'} onClose={closeNews} />}
                {settled && share && <SharePicker share={share} onClose={closeShare} />}
                {/* A sign-in waiting for this member's approval opens over all
                    of it, as do the offer to sign a device it approved in to
                    the member's other dens, what another device brought this
                    one, and finishing Start over everywhere at a den. */}
                {open && <Approvals />}
                {open && <FinishStartOver />}
            </div>
        </ScreenLock.Provider>
    );
}

// Exits shows the way out of a den asked for, while the den is in the list.
// A den left, or taken off this device, takes its drafts, with nothing left
// to free at it; the frame leaves its page as it leaves the list, which
// comes over plain HTTP too, since a browser can hold the stream back.
function Exits({ onLeft }) {
    const [exit, setExit] = useState(null);
    const list = useDensList();
    useEffect(() => onOpenExit(setExit), []);
    const den = exit && list?.dens.find((d) => d.den_id === exit.denID);
    if (!den) return null;
    return (
        <ExitDialog key={`${den.den_id}:${exit.way}`} den={den} way={exit.way} onClose={() => setExit(null)} onLeft={() => {
            forgetDen(den.den_id, false);
            setExit(null);
            onLeft();
            dens().refresh();
        }} />
    );
}

// Unpaired says how to pair this browser: with dens open, or, in the
// Flatpak, which has no command for it, by opening Dens from the apps
// menu, either of which opens the default browser; and in another, with the
// link dens open --print prints. The Android app, with neither, pairs its
// own page as it opens it.
function Unpaired({ pair, pairLink, error }) {
    return (
        <Card title={pair || pairLink ? 'Pair this browser' : 'Pair this page'}>
            {pair ? (
                <>
                    <p>This page only works in a browser paired with Dens on this computer. Run this in a terminal:</p>
                    <pre class="rounded bg-base-300 p-3"><code>{pair}</code></pre>
                    <p class="text-sm text-base-content/70">It opens this page again in your default browser, with a one-time link.</p>
                </>
            ) : pairLink ? (
                <>
                    <p>This page only works in a browser paired with Dens on this computer. Open Dens from your apps menu.</p>
                    <p class="text-sm text-base-content/70">It opens this page again in your default browser, with a one-time link.</p>
                </>
            ) : (
                <p>This page isn't paired with Dens anymore. Close Dens, then open it again from your apps, which pairs it.</p>
            )}
            {pairLink && (
                <>
                    <p>In another browser, open the link this prints:</p>
                    <pre class="rounded bg-base-300 p-3"><code>{pairLink}</code></pre>
                </>
            )}
            <ErrorText message={error} />
        </Card>
    );
}

// Remember is the choice the Flatpak offers with the local password:
// to keep a copy of its key that opens Dens without the password,
// so it starts unlocked, and at sign-in.
function Remember({ checked, onChange }) {
    return (
        <label class="label cursor-pointer justify-start gap-2 whitespace-normal">
            <input type="checkbox" class="checkbox checkbox-sm" checked={checked} onChange={(e) => onChange(e.currentTarget.checked)} />
            <span class="text-sm text-base-content">
                Remember on this computer
                <span class="block text-xs text-base-content/70">
                    Dens opens without your local password, and when you sign in. Programs you run could open it too.
                </span>
            </span>
        </label>
    );
}

// Unlock opens the Flatpak, which starts locked unless it remembers its
// key, with the local password. The keyring may open it meanwhile, which
// onOpened hears.
function Unlock({ remembered, onDone, onOpened }) {
    const [password, setPassword] = useState('');
    const [remember, setRemember] = useState(remembered);
    const { busy, error, run } = useAction();
    // The page then opens under the member's hands, so the password's
    // field counts as typed in (focus.js) and what they type on reaches no
    // message box. Their own Unlock, on its way, opens the page itself.
    const sending = useRef(false);
    sending.current = busy;
    useEffect(() => {
        let live = true;
        const timer = setInterval(async () => {
            try {
                const status = await api.get('/api/status');
                if (!live || status.locked || sending.current) return;
                underHands(document);
                onOpened(status);
            } catch {
                // The next try says.
            }
        }, 2000);
        return () => {
            live = false;
            clearInterval(timer);
        };
    }, []);

    function submit(e) {
        e.preventDefault();
        run(async () => {
            await api.post('/api/unlock', { password, remember });
            await onDone();
        });
    }

    return (
        <Card title="Unlock Dens">
            <p>Dens is locked on this computer. Your local password opens it, and your dens connect once it's open.</p>
            <form class="flex flex-col gap-2" onSubmit={submit}>
                <Field label="Local password" hint="The one that protects Dens on this computer, not a den password.">
                    <TextInput type="password" value={password} onInput={setPassword} autocomplete="current-password" required autofocus />
                </Field>
                <Remember checked={remember} onChange={setRemember} />
                <ErrorText message={error} />
                <SubmitButton busy={busy} size="md">Unlock</SubmitButton>
            </form>
        </Card>
    );
}

// Paired asks a browser new to Dens about link previews, once it's paired
// with a Dens whose local password is set.
function Paired({ browser, onDone }) {
    const [choice, setChoice] = useState(ALL_PREVIEWS);

    function submit(e) {
        e.preventDefault();
        setLinkPreviews(previewsKept(choice));
        onDone();
    }

    return (
        <Card title={browser ? 'This browser is paired' : 'This page is paired'}>
            <form class="flex flex-col gap-4" onSubmit={submit}>
                <LinkPreviews choice={choice} onChange={setChoice} />
                <SubmitButton size="md">Continue</SubmitButton>
            </form>
        </Card>
    );
}

// SetPassword sets the first local password, and in a browser new to Dens
// asks about link previews with it.
function SetPassword({ canRemember, onDone }) {
    // Read once, as the screen opens: keeping the answer ends the asking
    // while the screen still shows.
    const [asks] = useState(asksLinkPreviews);
    const [password, setPassword] = useState('');
    const [confirm, setConfirm] = useState('');
    const [remember, setRemember] = useState(false);
    const [previews, setPreviews] = useState(ALL_PREVIEWS);
    const { busy, error, setError, run } = useAction();

    function submit(e) {
        e.preventDefault();
        const problem = checkPasswords(password, confirm);
        if (problem) return setError(problem);
        run(async () => {
            await api.post('/api/password', { password, remember });
            if (asks) setLinkPreviews(previewsKept(previews));
            await onDone();
        });
    }

    return (
        <Card title={<>Set a local password <DocsTip id="docs-local-password" page="usage/#your-passwords-and-keys">
            What it protects, how it differs from your den passwords, and what's lost without it.</DocsTip></>}>
            <p>Protects Dens on this device. Nobody can recover it for you.</p>
            <form class="flex flex-col gap-2" onSubmit={submit}>
                <PasswordFields password={password} setPassword={setPassword} confirm={confirm} setConfirm={setConfirm} />
                {canRemember && <Remember checked={remember} onChange={setRemember} />}
                {asks && <div class="py-2"><LinkPreviews choice={previews} onChange={setPreviews} /></div>}
                <ErrorText message={error} />
                <SubmitButton busy={busy} size="md">Set password</SubmitButton>
            </form>
        </Card>
    );
}

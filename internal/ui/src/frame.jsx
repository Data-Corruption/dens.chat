// The frame: the rail of dens, the notices strip and the row of panes,
// drawn from the dens list alone, so they're up before any den's state is
// and stay as the den shown changes. What a pane holds is a den's, and
// waits on that den with a spinner of its own: the list is the den's, or
// in the DMs place every den's DMs; the channel and what's beside it are
// the den's whose channel the address names. The rail is the list pane's
// left edge, so a wide window always shows it and the phone layout shows
// it with the list, and the pane's foot runs under both, to the window's
// edge: Relay's bar, the page's call, and the list's own row, the member's
// panel in a den. Below 768 pixels the panes are three in a row, one on
// screen at a time, which the browser's own scrolling swipes between,
// snapping to each, and the page's history walks.

import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { Button, ErrorText } from './ui/components.jsx';
import { StripLine } from './ui/strip.jsx';
import { chatRoute, nav, paneOf, pathOf, useNarrow } from './core/nav.js';
import { DMS_PLACE, denPlace, forgetLeft, keepConversation, keepPlace } from './core/lastplace.js';
import { setupNeeded } from './core/hosting.js';
import { HiddenCarries, HiddenRequests, StartOverLines, WaitingSignIns } from './private/private.jsx';
import { CarriedLines } from './private/carry.jsx';
import { UpdateNotice } from './update.jsx';
import { useDenPanes } from './chat/chat.jsx';
import { placeOf } from './chat/dmsplace.js';
import { DMsFoot, DMsList } from './chat/dmsplace.jsx';
import { Rail } from './rail.jsx';
import { useDen } from './chat/denstore.js';
import { DockedPlayer } from './voice/player.jsx';
import { RelayBar } from './voice/relay.jsx';
import { CallBlock, useCallButton } from './voice/voice.jsx';

// PaneWaiting is a pane's own spinner, or why its den's state didn't come.
function PaneWaiting({ error }) {
    if (error) return <div class="p-4"><ErrorText message={error} /></div>;
    return <div class="flex flex-1 items-center justify-center p-6" data-pane-waiting><span class="loading loading-spinner"></span></div>;
}

// useKeptPlace keeps place, the place the page shows in the form the
// browser keeps it, or '' while it isn't known, as the last place, once
// for each move the member makes: when the page shows where that move
// went and knows which place it is. So a tab that only hears events or
// draws again keeps nothing, and a tab opened later starts where the
// member last went, not where an idle tab sits. A conversation the DMs
// place shows is kept as the last conversation by the same rule; a move
// to / leaves it.
function useKeptPlace(trail, place) {
    const kept = useRef(nav().went);
    useEffect(() => {
        const to = nav().went;
        if (!place || !to || to === kept.current || pathOf(to) !== pathOf(trail)) return;
        kept.current = to;
        keepPlace(place);
        if (place === DMS_PLACE && pathOf(trail) !== DMS_PLACE) keepConversation(pathOf(trail));
    });
}

// Frame takes the dens list, with at least one den, the trail the page's
// history shows, the local service's status, which names an update, and
// onSetUp, which opens hosting's setup.
export function Frame({ list, trail, navigate, status, onSetUp }) {
    const { dens } = list;
    const narrow = useNarrow();
    const button = useCallButton() && narrow;
    const route = chatRoute(pathOf(trail));
    const denID = route?.denID || '';
    const channelID = route?.channelID || '';
    const den = useDenPanes({ denID, channelID, pane: paneOf(trail), navigate });
    // A den that left the list, as one removed in another tab, has nothing
    // to show: the page goes to the DMs place, with the dialogs over it
    // left open.
    const joined = !denID || dens.some((d) => d.den_id === denID);
    useEffect(() => {
        if (!joined) nav().send('/');
    }, [joined]);
    // The last conversation goes as its den leaves the list, signs this
    // device out or removes the member.
    useEffect(() => forgetLeft(dens), [dens]);
    // The DMs place is the root, and wherever a DM, the notes or a den's
    // personal collections show; a channel's ID says which only once its
    // den's state is in, and is '' until then. The frame follows the den
    // shown alone, and leaves every den's state to the rail and the DMs
    // list, so another den's events draw nothing of this one's panes again.
    const shownDen = useDen(denID);
    const place = !denID ? 'dms' : joined ? placeOf(shownDen.view, channelID) : '';
    const at = narrow ? den.at : '';
    // A DM's address opens as a channel of its den's, with the den's list
    // beneath it on the phone layout, and goes to the DMs place here.
    useEffect(() => {
        if (denID && place === 'dms') nav().place(denID, channelID);
    }, [denID, channelID, place, trail]);
    useKeptPlace(trail, place === 'dms' ? DMS_PLACE : place === 'den' ? denPlace(denID) : '');

    const waiting = <PaneWaiting error={den.error} />;
    let listed = waiting;
    // The foot's last row is the list's own: in a den the member's panel
    // there, and in the DMs place, which is no den's, their panel in one of
    // their dens.
    let own = null;
    if (place === 'dms') {
        listed = <DMsList dens={dens} open={denID ? { den: denID, id: channelID } : null} />;
        own = <DMsFoot dens={dens} open={denID} />;
    } else if (den.ready) {
        listed = den.list;
        own = den.foot;
    }
    let chan = waiting;
    if (!denID) chan = <p class="m-auto p-6 text-center text-base-content/60" data-no-dm>Pick a conversation from the list.</p>;
    else if (den.ready) chan = den.chan;
    const side = denID && den.side !== false && (den.ready ? den.side : !den.error && waiting);
    const hosting = list.hosting && setupNeeded(list.hosting) ? list.hosting : null;
    return den.wrap(
        <div class="flex h-full min-h-0 flex-col" data-frame>
            {/* What waits on this device, a line each, from the dens list
                and the service's status. */}
            <div class="flex shrink-0 flex-col empty:hidden" data-strip>
                <UpdateNotice status={status} dismissible />
                {dens.filter((d) => d.state === 'connected').map((d) => <HiddenRequests key={d.den_id} den={d} />)}
                <HiddenCarries carries={list.carries} />
                <WaitingSignIns list={list.sign_ins} dens={dens} />
                <CarriedLines list={list.carried} />
                <StartOverLines dens={dens} />
                {hosting && (
                    <StripLine data-strip-hosting actions={<Button onClick={onSetUp}>Set up</Button>}>
                        {hosting.created ? `Hosting is on, and ${hosting.name} has no owner account yet.` : 'Hosting is on, and your den is ready to set up.'}
                    </StripLine>
                )}
            </div>
            {/* On the phone layout a den's channel docks the shares the
                member watches across its top; where no den's channel shows,
                they dock here, so they go on playing. */}
            {narrow && !den.ready && <DockedPlayer />}
            <Panes at={at} scrolls={!!denID} toPane={den.toPane} chan={chan} side={side || null}
                list={(
                    <>
                        <div class="flex min-h-0 flex-1">
                            <Rail dens={dens} shown={place === 'den' ? denID : ''} dms={place === 'dms'} />
                            <div class="flex min-h-0 min-w-0 flex-1 flex-col" data-pane-body>
                                {listed}
                            </div>
                        </div>
                        {/* The call names its den wherever that den's list
                            isn't the one above it. */}
                        <div class="shrink-0" data-pane-foot>
                            <RelayBar />
                            <CallBlock denID={place === 'den' ? denID : ''} roomy={button} />
                            {own}
                        </div>
                    </>
                )} />
            {den.ready && den.over}
        </div>,
    );
}

// Panes is the row of panes: the list, with the rail at its left and the
// call at its foot, the channel, and what's beside it, where there is
// something. On the phone layout it scrolls sideways, snapping to each
// pane; the side panes take 85% of it, so the channel shows at their edge,
// dimmed, and a tap there goes back to it. Panes off screen are inert,
// which is what sends that tap to the row. With nothing open in the DMs
// place the list is all there is, and the row doesn't scroll (scrolls): a
// swipe onto the empty channel would have nowhere to go in the history.
//
// A swipe that settles on another pane goes there in the history too
// (toPane). Past halfway to it the channel's dim goes by that pane, so
// the channel undims, or dims, before the row rests; the pane takes taps
// once the history has it. Which pane that is is kept here, so a swipe's
// halfway draws the row again and nothing a pane holds.
function Panes({ at, scrolls, toPane, list, chan, side }) {
    const [row, ahead] = usePaneRow(at, (near) => near !== at && toPane(near));
    return (
        <div ref={row}
            class={`relative flex min-h-0 flex-1 snap-x snap-mandatory overscroll-x-contain [scrollbar-width:none] md:snap-none md:overflow-x-visible [&::-webkit-scrollbar]:hidden ${scrolls ? 'overflow-x-auto' : 'overflow-x-hidden'}`}
            onClick={(e) => at && at !== 'chan' && e.target === e.currentTarget && toPane('chan')}>
            <aside data-pane="list" inert={!!at && at !== 'list'} class="flex min-h-0 w-[85%] shrink-0 snap-start flex-col bg-base-200 md:w-[19.5rem]">
                {list}
            </aside>
            <section data-pane="chan" inert={!!at && at !== 'chan'}
                class="relative flex w-full min-w-0 shrink-0 snap-start snap-always flex-col md:w-auto md:flex-1 md:shrink">
                {chan}
                {at && (ahead || at) !== 'chan' && <div class="pointer-events-none absolute inset-0 z-30 bg-black/40" data-pane-dim></div>}
            </section>
            {side && (
                <aside data-pane="side" inert={!!at && at !== 'side'} class="flex w-[85%] shrink-0 snap-end flex-col overflow-y-auto bg-base-200 md:w-60">
                    {side}
                </aside>
            )}
        </div>
    );
}

// PANES are the row's panes, in its order.
const PANES = ['list', 'chan', 'side'];

// snapLeft is where the phone layout's row scrolls to show a pane: a side
// pane at its edge, the channel whole. It's the pane's place to the
// fraction of a pixel, as a side pane's 85% often falls: a slide that ends
// off its snap point leaves Firefox the next swipe to spend on snapping.
function snapLeft(row, pane) {
    const el = row.querySelector(`:scope > [data-pane="${pane}"]`);
    if (!el) return 0;
    const box = el.getBoundingClientRect();
    const left = box.left - row.getBoundingClientRect().left - row.clientLeft + row.scrollLeft;
    return pane === 'side' ? left + box.width - row.clientWidth : left;
}

// snaps are the panes the row holds, each with where the row shows it.
function snaps(row) {
    return PANES.filter((pane) => row.querySelector(`:scope > [data-pane="${pane}"]`)).map((pane) => [pane, snapLeft(row, pane)]);
}

// nearest is the pane the row's scroll is nearest to: the one a row let
// go there, at rest, snaps to, and past halfway to it, the one the
// channel's dim goes by.
function nearest(row) {
    let near = '';
    let least = Infinity;
    for (const [pane, left] of snaps(row)) {
        const away = Math.abs(row.scrollLeft - left);
        if (away < least) [near, least] = [pane, away];
    }
    return near;
}

/** slideBy is how the row of panes moves to a pane: a slide once the row
    is placed, but at once where the system asks for less motion. A
    swipe's motion is the browser's own, and isn't this. */
export function slideBy(placed, win = window) {
    return placed && !win.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'smooth' : 'instant';
}

/** usePaneRow keeps the phone layout's row of panes at the pane at, which
    the history shows, sliding there once it's placed; and hears where a
    swipe settles, as the browser snaps it to a pane, through onSwipe. The
    slide after a finger lifts is the browser's own, slow as it is after a
    lift in motion: the snap a browser starts at the lift can't be ended
    by the page, and one the page outran took the row back as the page let
    it go. It gives the row's ref and the pane ahead of the history, or
    '': the one a swipe of the member's has the row nearest to, while that
    isn't at. */
export function usePaneRow(at, onSwipe) {
    const row = useRef(null);
    const placed = useRef(false);
    // live is that pane with the at it was found under, so a history that
    // moves, by the swipe's own settle or anything else, ends it with no
    // draw between.
    const [live, setLive] = useState(null);
    const shown = useRef(at);
    shown.current = at;
    // heading is the pane the page is scrolling the row to: until it gets
    // there, or the member takes over, the row settling elsewhere is the
    // page's own doing, as a snap after it settles late, not a swipe.
    const heading = useRef('');
    const swiped = useRef(onSwipe);
    swiped.current = onSwipe;
    useLayoutEffect(() => {
        // What was ahead of the last pane isn't ahead of this one, should
        // the history come back to that one.
        setLive(null);
        const r = row.current;
        if (!r || !at) {
            placed.current = false;
            return;
        }
        const left = snapLeft(r, at);
        if (Math.abs(r.scrollLeft - left) >= 2) {
            heading.current = at;
            r.scrollTo({ left, behavior: slideBy(placed.current) });
        }
        placed.current = true;
    }, [at]);
    useEffect(() => {
        const r = row.current;
        if (!r || !at) return undefined;
        // Midway, as when a swipe lets go between panes, isn't settled.
        let snapping = false;
        const settle = () => {
            const near = PANES.find((p) => r.querySelector(`:scope > [data-pane="${p}"]`) && Math.abs(r.scrollLeft - snapLeft(r, p)) < 2);
            if (heading.current) {
                if (near !== heading.current) return;
                // Firefox ends a slide on a whole pixel, short of a snap
                // point between two, and then spends the member's next
                // swipe on snapping; an instant scroll snaps it at once.
                const left = snapLeft(r, near);
                if (!snapping && Math.abs(r.scrollLeft - left) > 0.1) {
                    snapping = true;
                    r.scrollTo({ left, behavior: 'instant' });
                    return;
                }
                snapping = false;
                heading.current = '';
            } else if (near) {
                swiped.current(near);
            }
        };
        const takeOver = () => {
            heading.current = '';
        };
        // The row the page moves is live where it's going from the start,
        // as the history says.
        const track = () => {
            if (heading.current) return;
            const pane = nearest(r);
            const from = shown.current;
            setLive((cur) => {
                if (!pane || pane === from) return null;
                return cur && cur.pane === pane && cur.from === from ? cur : { pane, from };
            });
        };
        // WebViews before 114 have no scrollend: a pause in scrolling stands
        // in for it.
        const ends = 'onscrollend' in r;
        let timer = 0;
        const scrolled = () => {
            track();
            if (ends) return;
            clearTimeout(timer);
            timer = setTimeout(settle, 150);
        };
        r.addEventListener('scroll', scrolled, { passive: true });
        if (ends) r.addEventListener('scrollend', settle);
        for (const input of ['pointerdown', 'touchstart', 'wheel']) r.addEventListener(input, takeOver, { passive: true });
        return () => {
            clearTimeout(timer);
            r.removeEventListener('scroll', scrolled);
            r.removeEventListener('scrollend', settle);
            for (const input of ['pointerdown', 'touchstart', 'wheel']) r.removeEventListener(input, takeOver);
        };
    }, [!!at]);
    return [row, live && live.from === at && live.pane !== at ? live.pane : ''];
}

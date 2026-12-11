// What's new: the card of what an update brought, which opens once, on
// the first page of the new version, and the history, every release's
// notes, opened from the settings' System. A dialog over the page, and on
// the phone layout a sheet from the screen's foot. The notes are the
// changelog's, drawn as text, with bold and code as elements.

import { useEffect, useRef, useState } from 'preact/hooks';
import { HoverRow, usePicture } from './appearance/animations.js';
import { Actions, Button, ErrorText, InSheet, Waiting, day, useBackdrop } from './ui/components.jsx';
import { Handle, useDragDown } from './ui/sheet.jsx';
import { useLayer, useNarrow } from './core/nav.js';
import { loadWhatsNew, sawNews, spans } from './core/whatsnew.js';

// Notes are an item's or a highlight's text, its bold and code drawn as
// such.
function Notes({ text }) {
    return spans(text).map(([kind, t], i) => {
        if (kind === 'bold') return <strong key={i}>{t}</strong>;
        if (kind === 'code') return <code key={i} class="rounded bg-base-300 px-1 text-[0.9em]">{t}</code>;
        return t;
    });
}

// released is a release's date, YYYY-MM-DD, as the page shows a date: that
// day here, not midnight at Greenwich, which is the day before west of it.
function released(date) {
    const m = /^([0-9]{4})-([0-9]{2})-([0-9]{2})$/.exec(date || '');
    return m ? day(new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime()) : date;
}

// firstFrame is a GIF's first frame as an image's address the page's policy
// allows, for a banner that holds still.
async function firstFrame(src) {
    const res = await fetch(src, { credentials: 'same-origin' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const bitmap = await createImageBitmap(await res.blob());
    try {
        const canvas = document.createElement('canvas');
        canvas.width = bitmap.width;
        canvas.height = bitmap.height;
        canvas.getContext('2d').drawImage(bitmap, 0, 0);
        return canvas.toDataURL('image/png');
    } finally {
        bitmap.close();
    }
}

// Banner is a release's banner, which plays as Animations says: always, or
// while the pointer is over its release, holding its first frame till
// then. It keeps its shape, three wide to one high, before it loads.
function Banner({ src }) {
    const how = usePicture(true);
    const [still, setStill] = useState('');
    const needed = how !== 'file';
    useEffect(() => {
        if (!needed || still) return undefined;
        let live = true;
        firstFrame(src).then((url) => live && setStill(url), () => {});
        return () => {
            live = false;
        };
    }, [src, needed]);
    const shown = needed && how !== 'hover' ? still : src;
    return (
        <div class="aspect-[3/1] w-full overflow-hidden rounded-box bg-base-300">
            <img data-release-banner src={shown || undefined} alt="" draggable={false} class="h-full w-full object-cover" />
        </div>
    );
}

// Release is a release's notes: its banner over its name, or its version
// where it has none, its version and date, its highlights and its sections.
function Release({ release }) {
    const date = released(release.date);
    const highlights = release.highlights || [];
    return (
        <HoverRow as="article" data-release={release.version} class="flex min-w-0 flex-col gap-3">
            {release.banner && <Banner src={release.banner} />}
            <div>
                <h3 data-release-name={release.name ? '' : undefined} class="text-lg font-semibold">{release.name || release.version}</h3>
                <p class="text-sm text-base-content/60">{release.name ? `${release.version} · ${date}` : date}</p>
            </div>
            {highlights.length > 0 && (
                <ul data-release-highlights class="flex list-disc flex-col gap-1 break-words pl-5">
                    {highlights.map((h, i) => <li key={i}><Notes text={h} /></li>)}
                </ul>
            )}
            {(release.sections || []).map((s) => (
                <section key={s.title} data-release-section={s.title} class="flex flex-col gap-1">
                    <h4 class="text-sm font-semibold">{s.title}</h4>
                    <ul class="flex list-disc flex-col gap-1 break-words pl-5 text-sm">
                        {s.items.map((item, i) => <li key={i}><Notes text={item} /></li>)}
                    </ul>
                </section>
            ))}
        </HoverRow>
    );
}

/** WhatsNew is the card of the release this build is, or with all every
    release's notes, newest first; the card's Every release shows those in
    its place. */
export function WhatsNew({ all = false, onClose }) {
    useLayer(onClose);
    const backdrop = useBackdrop(onClose);
    const narrow = useNarrow();
    const drag = useDragDown(onClose, (e) => narrow && !!e.target.closest('[data-sheet-top]') && !e.target.closest('button'));
    const [every, setEvery] = useState(all);
    const [news, setNews] = useState(null);
    const [error, setError] = useState('');
    const body = useRef(null);
    useEffect(() => {
        let live = true;
        loadWhatsNew().then((n) => live && setNews(n), (e) => live && setError(e.message));
        // The card that opens by itself is seen once it shows.
        if (!all) sawNews();
        return () => {
            live = false;
        };
    }, []);
    // Escape closes this alone, before anything under it hears it.
    useEffect(() => {
        const escape = (e) => {
            if (e.key !== 'Escape') return;
            e.preventDefault();
            onClose();
        };
        window.addEventListener('keydown', escape, true);
        return () => window.removeEventListener('keydown', escape, true);
    }, [onClose]);
    const releases = news?.releases || [];
    const current = releases.find((r) => r.version === news?.current);
    // A card with no release of its own to show shows them all.
    const card = !every && (!news || !!current);
    const shown = card ? (current ? [current] : []) : releases;
    function showAll() {
        setEvery(true);
        body.current?.scrollTo?.({ top: 0 });
    }
    return (
        <InSheet.Provider value={narrow}>
            <div class="fixed inset-0 z-50 flex items-end justify-center bg-black/40 md:items-center md:p-4" {...backdrop}>
                <div ref={drag.ref} role="dialog" aria-modal="true" aria-label="What's new" data-whatsnew={card ? 'card' : 'all'}
                    style={drag.style} {...drag.handlers}
                    class="card flex max-h-[calc(100%-1.5rem)] w-full flex-col overflow-hidden bg-base-100 shadow-xl max-md:rounded-b-none md:max-h-full md:max-w-lg">
                    <div data-sheet-top class="shrink-0 px-6 pt-5 max-md:touch-none max-md:px-4 max-md:pt-0">
                        <div class="md:hidden"><Handle /></div>
                        <div class="flex items-center justify-between gap-2">
                            <h2 class="card-title min-w-0">What's new</h2>
                            <button type="button" class="btn btn-ghost btn-sm btn-square shrink-0" data-whatsnew-close aria-label="Close" onClick={onClose}>✕</button>
                        </div>
                    </div>
                    <div ref={body} class="flex min-h-0 flex-1 flex-col gap-8 overflow-y-auto overscroll-contain px-6 pb-6 pt-4 max-md:px-4 max-md:pb-[max(1rem,env(safe-area-inset-bottom))]">
                        {!news && !error && <Waiting label="Reading the notes…" />}
                        <ErrorText message={error} />
                        {shown.map((r) => <Release key={r.version} release={r} />)}
                        {card && news && (
                            <Actions>
                                <Button data-whatsnew-all onClick={showAll}>Every release</Button>
                            </Actions>
                        )}
                    </div>
                </div>
            </div>
        </InSheet.Provider>
    );
}

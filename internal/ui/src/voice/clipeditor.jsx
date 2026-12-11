// The soundboard's clip editor, which opens as staff choose a sound's
// file: the file decoded once; its waveform, scrolled and zoomed; a part
// selected by a drag, or by its ends typed; then kept, cut, muted or turned
// up or down, heard, and undone; and what's left, named, prepared here and
// handed to onAdd to send. It holds the file's samples once, and what's
// left as clip.js's list of spans.

import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { onTheme } from '../appearance/theme.js';
import { Dialog } from '../manage.jsx';
import { Actions, Button, ErrorText, Field, Slider, StatusText, SubmitButton, TextInput, useAction } from '../ui/components.jsx';
import { PlayIcon } from '../ui/icons.jsx';
import { edit, everything, lengthOf, loudest, makeClip, opened, peaks, ranged, render, scrollTo, snap, sourceAt, timeAt, whole, zoomTo } from './clip.js';
import { LONGEST_FILE, RATE, Refusal, SILENT, decodeSound, fileLength, fileTooLong, lengthMs, nameOf, openFailure, prepareSound, seconds, tooLong } from './soundboard.js';
import { speakerID } from './voice.js';

// MS is a millisecond in samples, the step a selection's ends take, so the
// fields, the checks' attributes and a Keep of exactly the den's longest
// agree.
const MS = RATE / 1000;
// LEAST is the least the waveform shows zoomed in, 20 ms.
const LEAST = RATE / 50;
// LOUDEST is the most the selection's volume goes to, in percent: four
// times as loud, 12 dB.
const LOUDEST = 400;
// CHUNK is what Play renders at once, and AHEAD how far ahead of what's
// heard it keeps, in seconds, which outlasts the second a background tab
// slows its timers to.
const CHUNK = RATE / 2;
const AHEAD = 2;
// SCROLL is the scroll slider's steps across what the waveform can scroll.
const SCROLL = 1000;

// secs writes a time in samples as seconds, to the millisecond.
const secs = (t) => String(Math.round(t / MS) / 1000);

// play plays what's left of a clip from one time to another, rendered a
// half second at a time just ahead of what's heard, so ten minutes never
// sits in memory twice; through the speaker the member chose where an
// element can choose, since Firefox's contexts can't. It calls onEnd as it
// ends by itself.
function play(clip, spans, from, to, onEnd) {
    const ctx = new AudioContext({ sampleRate: RATE });
    ctx.resume?.().catch(() => {});
    let out = ctx.destination;
    let element = null;
    const speaker = speakerID();
    if (speaker && typeof HTMLMediaElement === 'function' && HTMLMediaElement.prototype.setSinkId && ctx.createMediaStreamDestination) {
        const sink = ctx.createMediaStreamDestination();
        element = new Audio();
        element.setSinkId(speaker).catch(() => {});
        element.srcObject = sink.stream;
        element.play().catch(() => {});
        out = sink;
    }
    const begin = ctx.currentTime + 0.05;
    const sources = new Set();
    let at = from;
    let when = begin;
    let timer = 0;
    let stopped = false;
    function stop() {
        if (stopped) return;
        stopped = true;
        clearTimeout(timer);
        for (const s of sources) {
            try {
                s.stop();
            } catch {
                // One that never started has nothing to stop.
            }
        }
        sources.clear();
        if (element) {
            element.pause();
            element.srcObject = null;
        }
        ctx.close().catch(() => {});
    }
    function feed() {
        while (!stopped && at < to && when < ctx.currentTime + AHEAD) {
            const n = Math.min(CHUNK, to - at);
            const channels = render(clip.channels, spans, at, at + n);
            const buffer = ctx.createBuffer(channels.length, n, RATE);
            channels.forEach((c, i) => buffer.copyToChannel(c, i));
            const source = ctx.createBufferSource();
            source.buffer = buffer;
            source.connect(out);
            source.onended = () => sources.delete(source);
            source.start(when);
            sources.add(source);
            at += n;
            when += n / RATE;
        }
        if (stopped) return;
        if (at < to) timer = setTimeout(feed, 250);
        else {
            timer = setTimeout(() => {
                stop();
                onEnd();
            }, Math.max(0, (when - ctx.currentTime) * 1000) + 50);
        }
    }
    feed();
    return { stop, position: () => Math.min(to, from + Math.max(0, ctx.currentTime - begin) * RATE) };
}

// drawWave draws each column's least and most in the canvas's own color,
// the theme's, at the screen's pixels, with scale at the canvas's edge: a
// span turned up past it is cut off there, and a muted one is the line
// through the middle.
function drawWave(canvas, values, scale, size, dpr) {
    const ctx = canvas?.getContext?.('2d');
    if (!ctx || !size.w || !size.h) return;
    const width = Math.round(size.w * dpr);
    const height = Math.round(size.h * dpr);
    canvas.width = width;
    canvas.height = height;
    ctx.clearRect(0, 0, width, height);
    // A color the canvas can't read leaves the gray before it.
    ctx.fillStyle = '#808080';
    ctx.fillStyle = getComputedStyle(canvas).color;
    const mid = height / 2;
    const line = Math.max(1, Math.round(dpr));
    ctx.globalAlpha = 0.35;
    ctx.fillRect(0, Math.round(mid - line / 2), width, line);
    ctx.globalAlpha = 1;
    const k = scale > 0 ? (mid - line) / scale : 0;
    for (let x = 0; x < values.length / 2; x++) {
        const top = Math.floor(mid - values[2 * x + 1] * k);
        const bottom = Math.ceil(mid - values[2 * x] * k);
        ctx.fillRect(x, top, 1, Math.max(line, bottom - top));
    }
}

// ZoomIcon is a magnifier with a plus, or with a minus to zoom out.
function ZoomIcon({ out }) {
    return (
        <svg viewBox="0 0 16 16" class="h-4 w-4 shrink-0" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true">
            <circle cx="7" cy="7" r="4.5" />
            <path d={out ? 'M5 7h4M10.5 10.5 14 14' : 'M5 7h4M7 5v4M10.5 10.5 14 14'} />
        </svg>
    );
}

// StopIcon is Play's while it plays.
function StopIcon() {
    return (
        <svg viewBox="0 0 16 16" class="h-3.5 w-3.5 shrink-0" fill="currentColor" aria-hidden="true">
            <rect x="3.5" y="3.5" width="9" height="9" rx="1" />
        </svg>
    );
}

/** ClipEditor edits a sound's file before it's added to a den whose
    longest sound is longest seconds, in a dialog, and hands what's left,
    prepared, and its name to onAdd, which sends it and closes the editor.
    Cancel, or closing it, forgets the file, while it's added too: onAdd is
    handed open, which says whether the editor still is, to ask before it
    adds what it sent. */
export function ClipEditor({ file, longest, onAdd, onClose }) {
    const [clip, setClip] = useState(null);
    const [state, setState] = useState(null);
    const [view, setView] = useState(null);
    const [failed, setFailed] = useState('');
    const [name, setName] = useState(() => nameOf(file.name));
    const [stage, setStage] = useState('');
    const [playing, setPlaying] = useState(false);
    // What the member types in a field of the selection's ends, kept as
    // typed while they type it, so "1." isn't written back as "1".
    const [typing, setTyping] = useState(null);
    const [size, setSize] = useState({ w: 0, h: 0 });
    const [theme, setTheme] = useState(0);
    const add = useAction();
    const alive = useRef(true);
    const wave = useRef(null);
    const mark = useRef(null);
    const player = useRef(null);
    const drag = useRef(null);
    const pointers = useRef(new Map());
    const pinch = useRef(null);
    // The state as the last action left it, ahead of the render that shows
    // it, so actions in one moment, as two fields set at once, each build
    // on the last.
    const current = useRef(null);

    // The file's length is read from its metadata first where the browser
    // can, so a file of an hour is refused before it's decoded whole.
    useEffect(() => {
        let live = true;
        (async () => {
            const known = await fileLength(file);
            if (!live) return;
            if (known > LONGEST_FILE) throw new Refusal(fileTooLong(known * 1000));
            const channels = await decodeSound(file);
            if (!live) return;
            const c = makeClip(channels);
            if (loudest(c, whole(c.length)) === 0) throw new Refusal(SILENT);
            current.current = opened(c.length);
            setClip(c);
            setState(current.current);
            setView({ start: 0, span: c.length });
        })().catch((e) => live && setFailed(openFailure(e)));
        return () => {
            live = false;
        };
    }, [file]);

    function stopPlaying() {
        player.current?.stop();
        player.current = null;
        if (alive.current) setPlaying(false);
    }

    // What it opened closes as the editor does.
    useEffect(() => () => {
        alive.current = false;
        player.current?.stop();
        player.current = null;
    }, []);

    useEffect(() => onTheme(() => setTheme((n) => n + 1)), []);

    useEffect(() => {
        const c = wave.current;
        if (!c) return undefined;
        const measure = () => setSize({ w: c.clientWidth || 0, h: c.clientHeight || 0 });
        measure();
        if (typeof ResizeObserver === 'undefined') return undefined;
        const watch = new ResizeObserver(measure);
        watch.observe(c);
        return () => watch.disconnect();
    }, [clip]);

    const dpr = (typeof window !== 'undefined' && window.devicePixelRatio) || 1;
    const columns = Math.round(size.w * dpr);
    // Peaks are read for the view alone, again only as what's left, the
    // view or the canvas changes, never for a selection or a playing mark.
    const shown = useMemo(() => (clip && state && view && columns > 0 ? peaks(clip, state.spans, view.start, view.start + view.span, columns) : null), [clip, state?.spans, view, columns]);
    // The height is the file's loudest as it opened, whatever is done to
    // it: drawn to the loudest of what's left, a part turned up or cut
    // would make the rest look quieter or louder than it is.
    const scale = useMemo(() => (clip ? loudest(clip, whole(clip.length)) : 0), [clip]);
    useEffect(() => {
        if (shown) drawWave(wave.current, shown, scale, size, dpr);
    }, [shown, scale, size, theme]);

    const len = state ? lengthOf(state.spans) : 0;
    const ms = lengthMs(len);
    const long = state ? tooLong(ms, longest) : '';
    const sel = state?.selection || null;
    const canEdit = !!state && ranged(sel) && !add.busy;
    const at = (t) => (view && view.span > 0 ? `${((t - view.start) / view.span) * 100}%` : '0%');

    // The mark follows what plays, and the view turns a page as the mark
    // runs past its right edge from inside it, so a member who scrolls
    // away while it plays stays where they scrolled.
    useEffect(() => {
        if (!playing || !view) return undefined;
        let frame = 0;
        let inside = false;
        const tick = () => {
            const p = player.current;
            if (!p) return;
            const t = p.position();
            if (mark.current) mark.current.style.left = at(t);
            const end = view.start + view.span;
            if (inside && t > end) {
                setView(scrollTo(t, view.span, len));
                return;
            }
            inside = t >= view.start && t <= end;
            frame = requestAnimationFrame(tick);
        };
        tick();
        return () => cancelAnimationFrame(frame);
    }, [playing, view]);

    // act applies an action. An edit stops what plays, since what's left
    // changed under it, and keeps the view on what's left: all of it after
    // a Keep, or where it showed all before; otherwise as zoomed, held
    // within it.
    function act(action) {
        const before = current.current;
        if (!before) return;
        const next = edit(before, action);
        if (next === before) return;
        current.current = next;
        setState(next);
        if (next.spans === before.spans) return;
        stopPlaying();
        const was = lengthOf(before.spans);
        const n = lengthOf(next.spans);
        setView((v) => (!v || next.last === 'keep' || v.span >= was ? { start: 0, span: n } : scrollTo(v.start, Math.max(Math.min(LEAST, n), Math.min(v.span, n)), n)));
    }

    const choose = (start, end) => act({ type: 'select', start, end });

    function togglePlay() {
        if (player.current) {
            stopPlaying();
            return;
        }
        if (!clip || !len || typeof AudioContext !== 'function') return;
        // A point plays on from it, and a point at the end from the start.
        const from = sel && sel.start < len ? sel.start : 0;
        const to = ranged(sel) ? sel.end : len;
        try {
            player.current = play(clip, state.spans, from, to, () => {
                player.current = null;
                if (alive.current) setPlaying(false);
            });
            setPlaying(true);
        } catch {
            player.current = null;
            return;
        }
        // What plays starts in view.
        if (view && (from < view.start || from > view.start + view.span)) setView(scrollTo(from, view.span, len));
    }

    function zoomBy(factor) {
        if (!view) return;
        const inView = sel && sel.end >= view.start && sel.start <= view.start + view.span;
        const anchor = inView ? (Math.max(sel.start, view.start) + Math.min(sel.end, view.start + view.span)) / 2 : view.start + view.span / 2;
        setView(zoomTo(view.span * factor, anchor, (anchor - view.start) / view.span, len, LEAST));
    }

    const box = () => wave.current?.getBoundingClientRect?.() || { left: 0, width: 0 };
    const pair = () => {
        const [a, b] = [...pointers.current.values()];
        return { mid: (a.x + b.x) / 2, gap: Math.hypot(a.x - b.x, a.y - b.y) };
    };

    function pointerDown(e) {
        if (!state || !view || (e.pointerType === 'mouse' && e.button !== 0)) return;
        try {
            // Keeps the drag going when the pointer leaves the waveform.
            e.currentTarget.setPointerCapture?.(e.pointerId);
        } catch {
            // A pointer already gone can't be captured; the drag still works inside.
        }
        pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
        const r = box();
        if (!(r.width > 0)) return;
        if (pointers.current.size === 1) {
            drag.current = { anchor: snap(timeAt(view, e.clientX - r.left, r.width), MS, len), x: e.clientX, moved: false, before: sel };
        } else if (pointers.current.size === 2) {
            // A second finger makes the drag a pinch, and puts back the
            // selection the first had begun to change.
            if (drag.current?.moved) choose(drag.current.before?.start, drag.current.before?.end);
            drag.current = null;
            const { mid, gap } = pair();
            pinch.current = { view, anchor: timeAt(view, mid - r.left, r.width), gap };
        }
    }

    function pointerMove(e) {
        if (!pointers.current.has(e.pointerId)) return;
        pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
        const r = box();
        if (!(r.width > 0)) return;
        const p = pinch.current;
        if (p && pointers.current.size >= 2) {
            const { mid, gap } = pair();
            setView(zoomTo(p.view.span * (p.gap / Math.max(1, gap)), p.anchor, (mid - r.left) / r.width, len, LEAST));
            return;
        }
        const d = drag.current;
        if (!d || (!d.moved && Math.abs(e.clientX - d.x) < 3)) return;
        d.moved = true;
        const t = snap(timeAt(view, e.clientX - r.left, r.width), MS, len);
        choose(Math.min(d.anchor, t), Math.max(d.anchor, t));
    }

    function pointerUp(e) {
        pointers.current.delete(e.pointerId);
        const d = drag.current;
        // A press that didn't move puts a point where Play starts.
        if (d && !d.moved) choose(d.anchor, d.anchor);
        drag.current = null;
        if (pointers.current.size < 2) pinch.current = null;
    }

    function pointerCancel(e) {
        pointers.current.delete(e.pointerId);
        drag.current = null;
        pinch.current = null;
    }

    // Ctrl and the wheel zoom about the pointer, as a trackpad's pinch
    // arrives; a sideways scroll, or Shift and the wheel, scrolls; the
    // wheel alone scrolls the dialog.
    function wheel(e) {
        if (!view) return;
        const r = box();
        if (!(r.width > 0)) return;
        const lines = e.deltaMode === 1 ? 16 : 1;
        const x = e.clientX - r.left;
        if (e.ctrlKey || e.metaKey) {
            e.preventDefault();
            setView(zoomTo(view.span * Math.exp(e.deltaY * lines * 0.002), timeAt(view, x, r.width), x / r.width, len, LEAST));
            return;
        }
        const dx = (e.deltaX || (e.shiftKey ? e.deltaY : 0)) * lines;
        if (!dx) return;
        e.preventDefault();
        setView(scrollTo(view.start + (dx / r.width) * view.span, view.span, len));
    }

    // field is a field for one end of the selection, in seconds. A time
    // typed past the other end takes it along.
    function field(which) {
        const value = typing?.which === which ? typing.text : sel ? secs(which === 'start' ? sel.start : sel.end) : '';
        return {
            type: 'number', inputmode: 'decimal', min: '0', max: secs(len), step: '0.001', value, disabled: !state || add.busy,
            class: 'input input-sm w-24 pointer-coarse:input-md',
            onInput: (e) => {
                const text = e.currentTarget.value;
                setTyping({ which, text });
                const t = Number(text);
                if (!state || text.trim() === '' || !Number.isFinite(t)) return;
                const to = snap(t * RATE, MS, len);
                const other = current.current.selection;
                if (which === 'start') choose(to, Math.max(to, other ? other.end : len));
                else choose(Math.min(other ? other.start : 0, to), to);
            },
            onChange: () => setTyping(null),
            onBlur: () => setTyping(null),
        };
    }

    function submit(e) {
        e.preventDefault();
        if (!clip || !len || long) return;
        const spans = state.spans;
        add.run(async () => {
            stopPlaying();
            try {
                setStage('Preparing the sound…');
                const prepared = await prepareSound({ channels: clip.channels, spans, name: file.name }, longest);
                if (!alive.current) return;
                setStage('Sending it…');
                await onAdd(prepared, name.trim() || nameOf(file.name), () => alive.current);
            } finally {
                if (alive.current) setStage('');
            }
        });
    }

    function close() {
        stopPlaying();
        onClose();
    }
    // Escape closes the editor alone: heard first, it never reaches
    // Manage's own.
    const closing = useRef(close);
    closing.current = close;
    useEffect(() => {
        const escape = (e) => {
            if (e.key !== 'Escape') return;
            e.stopPropagation();
            closing.current();
        };
        document.addEventListener('keydown', escape, true);
        return () => document.removeEventListener('keydown', escape, true);
    }, []);

    const gain = ranged(sel) ? (sourceAt(state.spans, sel.start)?.gain ?? 1) : 1;
    const volume = Math.round(gain * 100);
    const scrolls = !!view && view.span < len;
    const finger = 'pointer-coarse:btn-md';
    return (
        <Dialog title="Add a sound" wide onClose={close}>
            <div class="flex min-w-0 flex-col gap-3" data-clip-editor data-max-ms={longest * 1000}
                data-length-ms={state ? ms : undefined}
                data-selection={state ? (sel ? `${Math.round(sel.start / MS)}-${Math.round(sel.end / MS)}` : '') : undefined}>
                {failed ? (
                    <ErrorText message={failed} />
                ) : !state ? (
                    <div class="flex h-28 items-center justify-center gap-2 rounded-box bg-base-200 text-sm text-base-content/70 md:h-36">
                        <span class="loading loading-spinner loading-sm"></span>
                        <span role="status">Reading the file…</span>
                    </div>
                ) : (
                    <>
                        <div class="relative h-28 w-full overflow-hidden rounded-box bg-base-200 md:h-36">
                            <canvas ref={wave} data-clip-wave role="img" aria-label="The sound's waveform: drag across it to select"
                                class="absolute inset-0 h-full w-full cursor-text touch-none select-none text-primary"
                                onPointerDown={pointerDown} onPointerMove={pointerMove} onPointerUp={pointerUp} onPointerCancel={pointerCancel} onWheel={wheel}></canvas>
                            {sel && (
                                <div aria-hidden="true" data-clip-selected
                                    class={`pointer-events-none absolute inset-y-0 ${ranged(sel) ? 'border-x-2 border-primary bg-primary/20' : 'w-0.5 bg-primary'}`}
                                    style={{ left: at(sel.start), width: ranged(sel) ? `${((sel.end - sel.start) / view.span) * 100}%` : undefined }}></div>
                            )}
                            {playing && <div ref={mark} aria-hidden="true" class="pointer-events-none absolute inset-y-0 w-0.5 bg-base-content"></div>}
                        </div>
                        <div class="flex flex-wrap items-center gap-2">
                            <Button kind="quiet" class={`btn-square ${finger}`} data-clip-action="zoom-out" aria-label="Zoom out" title="Zoom out"
                                disabled={!view || view.span >= len} onClick={() => zoomBy(2)}><ZoomIcon out /></Button>
                            <Button kind="quiet" class={`btn-square ${finger}`} data-clip-action="zoom-in" aria-label="Zoom in" title="Zoom in"
                                disabled={!view || view.span <= Math.min(LEAST, len)} onClick={() => zoomBy(0.5)}><ZoomIcon /></Button>
                            {scrolls && (
                                <Slider class="min-w-24 flex-1" min="0" max={SCROLL} step="1" value={Math.round((view.start / (len - view.span)) * SCROLL)}
                                    aria-label="Scroll the waveform" data-clip-scroll
                                    onInput={(e) => setView(scrollTo((Number(e.currentTarget.value) / SCROLL) * (len - view.span), view.span, len))} />
                            )}
                            {long ? (
                                <StatusText kind="warning" class="basis-full" data-clip-long>{long}</StatusText>
                            ) : (
                                <span class={`text-sm text-base-content/70 ${scrolls ? 'basis-full' : 'ml-auto'}`} data-clip-length>
                                    Lasts {seconds(ms)}, of at most {seconds(longest * 1000)}.
                                </span>
                            )}
                        </div>
                        <p class="text-sm text-base-content/70">Drag across the waveform to select a part, or type where it starts and ends.</p>
                        <div class="flex flex-wrap items-center gap-x-4 gap-y-2">
                            <label class="flex items-center gap-1.5 text-sm">
                                <span>Start</span>
                                <input {...field('start')} data-clip-start aria-label="Where the selection starts, in seconds" />
                                <span class="text-base-content/70">s</span>
                            </label>
                            <label class="flex items-center gap-1.5 text-sm">
                                <span>End</span>
                                <input {...field('end')} data-clip-end aria-label="Where the selection ends, in seconds" />
                                <span class="text-base-content/70">s</span>
                            </label>
                        </div>
                        <div class="flex flex-wrap items-center gap-2">
                            <Button class={finger} data-clip-action="keep" title="Keep the selection and cut the rest"
                                disabled={!canEdit || everything(state.spans, sel)} onClick={() => act({ type: 'keep' })}>Keep</Button>
                            <Button class={finger} data-clip-action="cut" title="Cut the selection out"
                                disabled={!canEdit || everything(state.spans, sel)} onClick={() => act({ type: 'cut' })}>Cut</Button>
                            <Button class={finger} data-clip-action="mute" title="Silence the selection"
                                disabled={!canEdit} onClick={() => act({ type: 'mute' })}>Mute</Button>
                            <Button class={finger} data-clip-action="play" aria-pressed={playing} title={playing ? 'Stop' : ranged(sel) ? 'Play the selection' : 'Play from the start or the point chosen'}
                                disabled={!len || add.busy || typeof AudioContext !== 'function'} onClick={togglePlay}>
                                {playing ? <StopIcon /> : <PlayIcon />}
                                {playing ? 'Stop' : 'Play'}
                            </Button>
                            <Button kind="quiet" class={finger} data-clip-action="undo" disabled={!state.past.length || add.busy}
                                onClick={() => act({ type: 'undo' })}>Undo</Button>
                        </div>
                        <div class="flex flex-col gap-1">
                            <label class="flex items-center gap-2 text-sm">
                                <span>Volume</span>
                                <Slider class="min-w-0 flex-1" min="0" max={LOUDEST} step="5" value={volume} disabled={!canEdit}
                                    aria-label="The selection's volume" aria-valuetext={volume === 0 ? 'muted' : `${volume}%`} data-clip-volume
                                    onInput={(e) => act({ type: 'volume', gain: Number(e.currentTarget.value) / 100 })} />
                                <span class="w-12 text-right tabular-nums">{volume === 0 ? 'Muted' : `${volume}%`}</span>
                            </label>
                            <p class="text-sm text-base-content/70">Every sound is evened to one loudness, so this sets the selection's against the rest.</p>
                        </div>
                    </>
                )}
                <form class="flex flex-col gap-2" onSubmit={submit}>
                    <Field label="Name">
                        <TextInput value={name} onInput={setName} maxlength="32" required placeholder="Air horn" aria-label="The sound's name" />
                    </Field>
                    <Actions>
                        <SubmitButton busy={add.busy} disabled={!state || !len || !!long}>Add</SubmitButton>
                        <Button kind="quiet" data-clip-action="cancel" onClick={close}>Cancel</Button>
                        {stage && <span role="status" class="text-sm text-base-content/70">{stage}</span>}
                    </Actions>
                    <ErrorText message={add.error} />
                </form>
            </div>
        </Dialog>
    );
}

// A sound in the soundboard's clip editor: the file's samples, decoded
// once and kept once, and what's left of them as an ordered list of spans
// of the source, each with a gain, so Keep, Cut, Mute and a volume each
// make a new small list and Undo goes back to the one before. Times are in
// samples of what's left unless they say source. Samples are rendered only
// for what's heard and what's encoded.
//
// The waveform's least and most per column come from a pyramid of each
// block's, built once, so a view of ten minutes reads a few thousand of
// them rather than every sample. Nothing here touches the page.

// BLOCK is the samples each least and most of the pyramid's first level
// covers, and FAN how many of a level's make one of the next.
const BLOCK = 256;
const FAN = 16;

/** whole is what's left of a source of length samples before any edit. */
export function whole(length) {
    return length > 0 ? [{ from: 0, to: length, gain: 1 }] : [];
}

/** lengthOf is how many samples what's left holds. */
export function lengthOf(spans) {
    let n = 0;
    for (const s of spans) n += s.to - s.from;
    return n;
}

// tidy drops empty spans and joins neighbours that run on in the source at
// one gain, so a list stays as short as its edits make it.
function tidy(spans) {
    const out = [];
    for (const s of spans) {
        if (s.to <= s.from) continue;
        const last = out.at(-1);
        if (last && last.to === s.from && last.gain === s.gain) out[out.length - 1] = { ...last, to: s.to };
        else out.push(s);
    }
    return out;
}

/** slice is the part of what's left from one time to another, as spans of
    the source. */
export function slice(spans, from, to) {
    const out = [];
    let at = 0;
    for (const s of spans) {
        if (at >= to) break;
        const n = s.to - s.from;
        const a = Math.max(from, at);
        const b = Math.min(to, at + n);
        if (a < b) out.push({ from: s.from + a - at, to: s.from + b - at, gain: s.gain });
        at += n;
    }
    return out;
}

/** keep leaves the part from one time to another alone. */
export function keep(spans, from, to) {
    return tidy(slice(spans, from, to));
}

/** cut takes the part from one time to another out. */
export function cut(spans, from, to) {
    return tidy([...slice(spans, 0, from), ...slice(spans, to, Infinity)]);
}

/** setGain gives the part from one time to another one gain, 0 muting it,
    whatever each of its spans had. */
export function setGain(spans, from, to, gain) {
    return tidy([...slice(spans, 0, from), ...slice(spans, from, to).map((s) => ({ ...s, gain })), ...slice(spans, to, Infinity)]);
}

/** sourceAt is where in the source a time in what's left falls, and its
    gain there, or null past the end. */
export function sourceAt(spans, t) {
    let at = 0;
    for (const s of spans) {
        const n = s.to - s.from;
        if (t < at + n) return t < at ? null : { at: s.from + t - at, gain: s.gain };
        at += n;
    }
    return null;
}

/** render is what's left from one time to another as new channels, each
    span's samples at its gain: what's played, a little at a time, and what's
    encoded, which is no longer than a den's longest. */
export function render(channels, spans, from, to) {
    const n = Math.max(0, Math.min(to, lengthOf(spans)) - Math.max(0, from));
    const out = channels.map(() => new Float32Array(n));
    let at = 0;
    for (const s of slice(spans, from, to)) {
        const len = s.to - s.from;
        if (s.gain !== 0) {
            channels.forEach((source, c) => {
                const into = out[c];
                if (s.gain === 1) into.set(source.subarray(s.from, s.to), at);
                else for (let i = 0; i < len; i++) into[at + i] = source[s.from + i] * s.gain;
            });
        }
        at += len;
    }
    return out;
}

// An editor's state: what's left, the selection in it, { start, end } with
// start ≤ end, a point where they meet, or null; what Undo goes back to,
// each with the selection it had; and the last edit, which a volume
// following one on the same selection takes the place of.

/** opened is an editor's state for a source of length samples. */
export function opened(length) {
    return { spans: whole(length), selection: null, past: [], last: '' };
}

/** select is a selection within what's left, its ends in either order,
    or null. */
export function select(spans, start, end) {
    if (start == null || end == null || !Number.isFinite(start) || !Number.isFinite(end)) return null;
    const len = lengthOf(spans);
    const a = Math.min(len, Math.max(0, Math.min(start, end)));
    const b = Math.min(len, Math.max(0, Math.max(start, end)));
    return { start: a, end: b };
}

/** ranged says whether a selection holds any of what's left. */
export const ranged = (sel) => !!sel && sel.end > sel.start;

/** everything says whether a selection holds all of what's left, which
    Keep would leave as it is and Cut would empty. */
export const everything = (spans, sel) => ranged(sel) && sel.start === 0 && sel.end === lengthOf(spans);

/** edit is an editor's state after an action: select, with start and end;
    keep, which leaves the selection and selects nothing; cut, which takes
    it out and leaves a point where it was; mute; volume, with a gain, which
    goes on replacing itself while the selection stays, so a slider's drag
    is one step back; and undo. An action with nothing to act on changes
    nothing. */
export function edit(state, action) {
    const { spans, selection: sel, past } = state;
    const before = { spans, selection: sel };
    switch (action.type) {
        case 'select':
            return { ...state, selection: select(spans, action.start, action.end), last: '' };
        case 'keep':
            if (!ranged(sel) || everything(spans, sel)) return state;
            return { spans: keep(spans, sel.start, sel.end), selection: null, past: [...past, before], last: 'keep' };
        case 'cut':
            if (!ranged(sel) || everything(spans, sel)) return state;
            return { spans: cut(spans, sel.start, sel.end), selection: { start: sel.start, end: sel.start }, past: [...past, before], last: 'cut' };
        case 'mute':
            if (!ranged(sel)) return state;
            return { spans: setGain(spans, sel.start, sel.end, 0), selection: sel, past: [...past, before], last: 'mute' };
        case 'volume': {
            if (!ranged(sel) || !(action.gain >= 0)) return state;
            if (state.last === 'volume' && past.length) {
                return { ...state, spans: setGain(past.at(-1).spans, sel.start, sel.end, action.gain) };
            }
            return { spans: setGain(spans, sel.start, sel.end, action.gain), selection: sel, past: [...past, before], last: 'volume' };
        }
        case 'undo': {
            if (!past.length) return state;
            const back = past.at(-1);
            return { spans: back.spans, selection: back.selection, past: past.slice(0, -1), last: '' };
        }
    }
    return state;
}

/** snap puts a time on a whole step, as a millisecond, within what's left
    of len, whose end is a place of its own. */
export function snap(t, step, len) {
    if (!Number.isFinite(t)) return 0;
    return Math.min(len, Math.max(0, Math.round(t / step) * step));
}

// A view is the part of what's left the waveform shows: { start, span },
// in samples.

/** zoomTo is the view of span samples that keeps the time anchor at frac
    of its width, as a zoom about the pointer or between two fingers
    does, held to between least samples and all of what's left. */
export function zoomTo(span, anchor, frac, len, least) {
    const s = Math.min(len, Math.max(Math.min(least, len), Math.round(span)));
    return scrollTo(anchor - frac * s, s, len);
}

/** scrollTo is the view of span samples from start, held within what's
    left. */
export function scrollTo(start, span, len) {
    return { start: Math.round(Math.min(Math.max(0, len - span), Math.max(0, start))), span };
}

/** timeAt is the time at x of a view drawn width wide. */
export function timeAt(view, x, width) {
    return width > 0 ? view.start + (x / width) * view.span : view.start;
}

/** makeClip keeps a source's channels, one or two of the same length, with
    its pyramid of least and most; block and fan are for the tests, whose
    sources are short. */
export function makeClip(channels, { block = BLOCK, fan = FAN } = {}) {
    const length = channels[0]?.length || 0;
    const levels = [];
    let count = Math.floor(length / block);
    if (count > 0) {
        const min = new Float32Array(count).fill(Infinity);
        const max = new Float32Array(count).fill(-Infinity);
        for (const c of channels) {
            for (let k = 0, i = 0; k < count; k++) {
                let lo = min[k];
                let hi = max[k];
                for (const end = i + block; i < end; i++) {
                    const v = c[i];
                    if (v < lo) lo = v;
                    if (v > hi) hi = v;
                }
                min[k] = lo;
                max[k] = hi;
            }
        }
        levels.push({ size: block, min, max });
    }
    while (count >= fan) {
        const below = levels.at(-1);
        count = Math.floor(count / fan);
        const min = new Float32Array(count);
        const max = new Float32Array(count);
        for (let k = 0; k < count; k++) {
            let lo = Infinity;
            let hi = -Infinity;
            for (let j = k * fan; j < (k + 1) * fan; j++) {
                if (below.min[j] < lo) lo = below.min[j];
                if (below.max[j] > hi) hi = below.max[j];
            }
            min[k] = lo;
            max[k] = hi;
        }
        levels.push({ size: below.size * fan, min, max });
    }
    return { channels, length, levels };
}

// scan widens acc to the least and most of the source from one sample to
// another, across its channels: the whole blocks of the coarsest level with
// any inside, and the ends from the levels under it, down to the samples.
function scan(clip, from, to, level, acc) {
    if (from >= to) return;
    if (level === 0) {
        for (const c of clip.channels) {
            for (let i = from; i < to; i++) {
                const v = c[i];
                if (v < acc.lo) acc.lo = v;
                if (v > acc.hi) acc.hi = v;
            }
        }
        return;
    }
    const { size, min, max } = clip.levels[level - 1];
    const first = Math.ceil(from / size);
    const last = Math.min(Math.floor(to / size), min.length);
    if (first >= last) {
        scan(clip, from, to, level - 1, acc);
        return;
    }
    for (let k = first; k < last; k++) {
        if (min[k] < acc.lo) acc.lo = min[k];
        if (max[k] > acc.hi) acc.hi = max[k];
    }
    scan(clip, from, first * size, level - 1, acc);
    scan(clip, last * size, to, level - 1, acc);
}

/** extent is the least and most of the source from one sample to another,
    across its channels. */
export function extent(clip, from, to) {
    const acc = { lo: Infinity, hi: -Infinity };
    scan(clip, Math.max(0, from), Math.min(clip.length, to), clip.levels.length, acc);
    return acc;
}

/** peaks is the least and most of what's left in each of columns, which
    split the time from one place to another evenly, each span's gain taken
    in, so a muted span is flat: [least, most] for each column in turn. A
    column narrower than a sample shows the sample it starts in. */
export function peaks(clip, spans, from, to, columns) {
    const n = Math.max(0, Math.floor(columns));
    const out = new Float32Array(n * 2);
    const len = lengthOf(spans);
    const per = (to - from) / n;
    const acc = { lo: 0, hi: 0 };
    let si = 0;
    let base = 0;
    for (let c = 0; c < n; c++) {
        let a = Math.floor(from + c * per);
        let b = Math.floor(from + (c + 1) * per);
        if (b <= a) b = a + 1;
        a = Math.max(0, a);
        b = Math.min(len, b);
        if (a >= b) continue;
        // Columns go forward, so the span the last one started in is
        // where this one looks from.
        while (si < spans.length && base + spans[si].to - spans[si].from <= a) {
            base += spans[si].to - spans[si].from;
            si++;
        }
        let lo = Infinity;
        let hi = -Infinity;
        for (let j = si, at = base; j < spans.length && at < b; j++) {
            const s = spans[j];
            const end = at + s.to - s.from;
            const pa = Math.max(a, at);
            const pb = Math.min(b, end);
            if (pa < pb) {
                acc.lo = Infinity;
                acc.hi = -Infinity;
                scan(clip, s.from + pa - at, s.from + pb - at, clip.levels.length, acc);
                lo = Math.min(lo, acc.lo * s.gain);
                hi = Math.max(hi, acc.hi * s.gain);
            }
            at = end;
        }
        out[2 * c] = lo;
        out[2 * c + 1] = hi;
    }
    return out;
}

/** loudest is the furthest from silence a sample of what's left reaches,
    each span's gain taken in; the whole file's is the waveform's height. */
export function loudest(clip, spans) {
    let most = 0;
    for (const s of spans) {
        if (s.gain === 0) continue;
        const { lo, hi } = extent(clip, s.from, s.to);
        most = Math.max(most, Math.abs(lo) * s.gain, Math.abs(hi) * s.gain);
    }
    return most;
}

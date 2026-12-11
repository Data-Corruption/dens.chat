// Where a share from another of the phone's apps goes: Forward's box over
// the places it can go (shareList), under a line of what's shared, its
// files counted and its text's start. A pick puts the share in that
// place's draft, after what the draft holds, opens the place and closes;
// nothing is sent. Its files come through a file input of the picker's
// own, which the pick's tap clicks and the Android app's shell answers
// with the share's files, showing no picker (see android.md); the shell
// gives them once, so the picker asks once and keeps what came. A place
// whose draft can't take them says why, and the picker stays open. A pick
// whose picker closed before its place was ready lands nowhere.

import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { api } from '../core/api.js';
import { nav } from '../core/nav.js';
import { shareList } from '../core/switcher.js';
import { PlacePicker } from '../ui/switcher.jsx';
import { addDraftFiles, draftOf, hasDraft, setDraftText } from './drafts.js';
import { MAX_ATTACHMENTS } from './files.jsx';

// The type the input asks for, which no file has, ending in the ID the
// shell gave the share: the shell answers a chooser that asks for it
// alone, with that share's files, so an address the shell didn't write,
// which can't name the ID, brings none.
const ACCEPT = 'application/x-dens-share-';
// How long the shell may take to answer. It answers at once, but a WebView
// older than 113 tells the page nothing of an answer with no files, so
// none in time is an answer with none.
const WAIT = 10000;

// listed is shareList with the drafts of the place it goes through.
const listed = (...args) => shareList(...args, hasDraft);

// filesIn says how many files, as a label.
const filesIn = (n) => (n === 1 ? '1 file' : `${n} files`);

/** added is the draft's text with a share's after it, on a line of its
    own unless the draft's ends in a space */
export function added(text, shared) {
    if (!shared) return text;
    if (!text) return shared;
    return /\s$/.test(text) ? text + shared : `${text}\n${shared}`;
}

/** refusal says why a place's draft can't take a share's files, or '' */
export function refusal(draft, files) {
    if (!files) return '';
    if (draft.poll) return 'The message there is a poll, which takes no files.';
    if (draft.files.length + files > MAX_ATTACHMENTS) {
        return draft.files.length
            ? `A message holds at most ${MAX_ATTACHMENTS} files, and the one there has ${draft.files.length}.`
            : `A message holds at most ${MAX_ATTACHMENTS} files.`;
    }
    return '';
}

// SharePicker picks where share, { files, text, id }, goes. A newer share
// replaces the one it shows. wait is how long the shell has to answer.
export function SharePicker({ share, onClose, wait = WAIT }) {
    const n = useRef(0);
    const key = useMemo(() => ++n.current, [share]);
    return <Picker key={key} share={share} onClose={onClose} wait={wait} />;
}

function Picker({ share, onClose, wait }) {
    const [busy, setBusy] = useState('');
    const [error, setError] = useState('');
    // got is the files the chooser gave, once it has answered.
    const [got, setGot] = useState(null);
    const gotRef = useRef(null);
    const input = useRef(null);
    const waiting = useRef(null);
    const files = got ? got.length : share.files;
    // A pick waits for the shell's files and, for notes not made, on
    // their den, which may hold its answer: gone stops what it waits on
    // as the picker closes, or gives way to a newer share's.
    const gone = useMemo(() => new AbortController(), []);
    useEffect(() => () => gone.abort(), []);
    // The picker opens as the share comes, with no tap: its box gives up
    // the focus it takes as it opens, so no keyboard covers the places,
    // nor takes the first Back.
    useEffect(() => {
        const later = setTimeout(() => {
            const at = globalThis.document?.activeElement;
            if (at?.closest?.('[data-share-picker]')) at.blur();
        }, 0);
        return () => clearTimeout(later);
    }, []);

    // answer takes the chooser's answer, the files or none.
    function answer(list) {
        const w = waiting.current;
        waiting.current = null;
        if (gone.signal.aborted) return;
        gotRef.current = list;
        setGot(list);
        w?.(list);
    }

    // ask clicks the input, which opens the chooser only in a tap's
    // handler, and gives what it answers: none, where nothing came in
    // time, since the shell answers once and asking again brings nothing.
    function ask() {
        const done = new Promise((resolve) => {
            waiting.current = resolve;
        });
        const timer = setTimeout(() => waiting.current && answer([]), wait);
        input.current.value = '';
        input.current.click();
        return done.finally(() => clearTimeout(timer));
    }

    function pick(e) {
        const why = refusal(draftOf(e.den, e.id), files);
        if (why) {
            setError(why);
            return;
        }
        if (files > 0 && !gotRef.current && globalThis.navigator?.userActivation?.isActive === false) {
            setError('Tap the place to add the shared files.');
            return;
        }
        setError('');
        setBusy(e.key);
        place(e, files > 0 && !gotRef.current ? ask() : null).catch((err) => {
            if (gone.signal.aborted) return;
            setError(err.message);
            setBusy('');
        });
    }

    async function place(e, asking) {
        if (asking) {
            const came = await asking;
            if (came.length < share.files) {
                throw new Error(came.length ? `${share.files - came.length} of the shared files couldn't be read.` : "The shared files couldn't be read.");
            }
        }
        const sent = gotRef.current || [];
        const channel = e.id || (await api.post(`/api/dens/${e.den}/notes`, {}, gone.signal)).id;
        if (gone.signal.aborted) return;
        const draft = draftOf(e.den, channel);
        const why = refusal(draft, sent.length);
        if (why) throw new Error(why);
        if (share.text) setDraftText(e.den, channel, added(draft.text, share.text));
        if (sent.length) addDraftFiles(e.den, channel, sent, e.limits || undefined);
        onClose();
        if (e.kind === 'text') nav().den(e.den, channel, 'chan');
        else nav().dm(e.den, channel, 'chan');
    }

    const start = [...share.text.replace(/\s+/g, ' ').trim()];
    return (
        <>
            <PlacePicker label="Share to" placeholder="Where to?" list={listed} data="share-picker" busy={busy} error={error} onPick={pick} onClose={onClose}
                empty={(q, waiting) => (q ? 'Nothing matches.' : waiting ? 'Waiting for your dens to connect…' : 'Nowhere to share this.')}>
                <p class="mb-2 flex min-w-0 gap-1 text-sm text-base-content/70" data-share-what>
                    {share.files > 0 && <span class="shrink-0">{filesIn(files)}{start.length > 0 && ','}</span>}
                    {start.length > 0 && <bdi class="truncate">{start.slice(0, 120).join('')}</bdi>}
                </p>
            </PlacePicker>
            {share.files > 0 && (
                <input ref={input} type="file" multiple accept={ACCEPT + share.id} class="hidden" data-share-files
                    onChange={(ev) => answer([...ev.currentTarget.files])} onCancel={() => answer([])} />
            )}
        </>
    );
}

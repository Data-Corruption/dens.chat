// What blocking a member hides here, worked out without drawing it. The
// service keeps who is blocked, with the member's own devices, and gives it
// as each den's state's blocked, member IDs with the latest first; no den
// hears of it.

import { compareIds } from '../core/ids.js';

/** isBlocked says whether the member here blocked one of a den's, by the
    den's state or the call's view of it */
export const isBlocked = (view, id) => !!id && !!view?.blocked?.includes(id);

/** hiddenRuns is what a channel's list draws in place of what blocked
    members sent: a map from the first message of each run of theirs to the
    run's messages. A run ends at another member's message, at a new day and
    at the New line, which lies past divider, so both still show. One that
    holds a message of shown, those the member asked to see, isn't hidden,
    so a run they opened stays open as it grows */
export function hiddenRuns(messages, blocked, shown = new Set(), divider = '') {
    const out = new Map();
    if (!blocked?.length) return out;
    const by = new Set(blocked);
    let run = null;
    let last = null;
    const end = () => {
        if (run && !run.some((m) => shown.has(m.id))) out.set(run[0].id, run);
        run = null;
    };
    for (const m of messages) {
        const newDay = last && new Date(last.created_at).toDateString() !== new Date(m.created_at).toDateString();
        const fresh = !!divider && !!last && compareIds(last.id, divider) <= 0 && compareIds(m.id, divider) > 0;
        if (!by.has(m.author_id) || newDay || fresh) end();
        if (by.has(m.author_id)) (run ||= []).push(m);
        last = m;
    }
    end();
    return out;
}

/** hiddenWords is a hidden run's line */
export const hiddenWords = (n) => `${n} hidden message${n === 1 ? '' : 's'}`;

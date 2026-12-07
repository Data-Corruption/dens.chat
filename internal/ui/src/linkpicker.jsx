// Link with another account: the picker, opened from a profile or a DM's
// menu, that puts an account together with a member of another den this
// device is in, as one person on this device alone. Every name in it is a
// den's, shown as text, and each den shows its address's host under its
// name, since a den chooses its name and can copy another's.

import { useEffect, useRef, useState } from 'preact/hooks';
import { api } from './core/api.js';
import { accountShown, linkCandidates } from './core/linkpicker.js';
import { Name } from './appearance/names.jsx';
import { Avatar, DenContext } from './ui/avatar.jsx';
import { Actions, Button, ErrorText } from './ui/components.jsx';
import { SearchIcon } from './ui/icons.jsx';
import { Dialog } from './manage.jsx';
import { useDenStates, useDensList } from './chat/denstore.js';

/** HOLD is how long the picker's question takes no Link, in milliseconds.
    It takes the list's place under the pointer, where the second click of
    two would answer it unread. */
export const HOLD = 500;

/** LinkPicker offers who account, { den_id, member_id }, can be linked
    with, as linkCandidates lists them, a box to find them by name over
    them. A pick asks once, naming both accounts, each with its den and
    the den's host: two people linked by mistake read as one conversation.
    Link then links the two and closes it, and a refusal shows the
    service's line; Back returns to the list. The dens list changes by
    itself once the service has linked them. */
export function LinkPicker({ account, onClose }) {
    const list = useDensList();
    const states = useDenStates();
    const [query, setQuery] = useState('');
    const [picked, setPicked] = useState(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const asked = useRef(0);
    const question = useRef(null);
    // Escape closes the picker alone, before anything under it hears it.
    useEffect(() => {
        const escape = (e) => {
            if (e.key !== 'Escape') return;
            e.preventDefault();
            onClose();
        };
        window.addEventListener('keydown', escape, true);
        return () => window.removeEventListener('keydown', escape, true);
    }, []);
    // The question takes the focus the picked button held, and neither of
    // its buttons does: a key held on the list presses nothing here.
    useEffect(() => {
        if (picked) question.current?.focus?.();
    }, [picked]);

    function ask(den, m) {
        asked.current = Date.now();
        setError('');
        setPicked({ den_id: den.den_id, member_id: m.id });
    }

    async function link() {
        if (busy || Date.now() - asked.current < HOLD) return;
        setBusy(true);
        setError('');
        try {
            await api.post('/api/people/link', { a: { den_id: account.den_id, member_id: account.member_id }, b: picked });
            onClose();
        } catch (err) {
            setError(err.message);
            setBusy(false);
        }
    }

    if (picked) {
        // An account that can't be named, its den or its member gone since
        // the pick, isn't linked.
        const sides = [accountShown(list, states, account), accountShown(list, states, picked)];
        const named = sides.every(Boolean);
        return (
            <Dialog title="Link with another account" onClose={onClose} data-link-picker="">
                <div ref={question} tabIndex={-1} class="flex flex-col gap-3 outline-none" data-link-ask>
                    {named ? (
                        <>
                            <p class="-mt-2 text-sm">Show these two accounts as one person?</p>
                            <ul class="flex flex-col gap-3">
                                {sides.map((side) => <Side key={side.den.den_id} {...side} />)}
                            </ul>
                            <p class="text-sm text-base-content/70">Their DMs become one conversation, and a reply can go to either account.</p>
                        </>
                    ) : (
                        <p class="-mt-2 text-sm" data-link-gone>One of these accounts isn't in its den any more.</p>
                    )}
                </div>
                <ErrorText message={error} />
                <Actions>
                    {named && <Button kind="primary" busy={busy} data-link-confirm onClick={link}>Link</Button>}
                    <Button disabled={busy} data-link-back onClick={() => {
                        setError('');
                        setPicked(null);
                    }}>Back</Button>
                </Actions>
            </Dialog>
        );
    }

    const groups = linkCandidates(list, states, account, query);
    return (
        <Dialog title="Link with another account" onClose={onClose} data-link-picker="">
            <p class="-mt-2 text-sm text-base-content/70">Shows them as one person on this device. No den is told.</p>
            <label class="input w-full">
                <SearchIcon />
                <input type="search" aria-label="Find someone" placeholder="Find someone" value={query} autocomplete="off" spellcheck={false} autofocus
                    data-link-search onInput={(e) => setQuery(e.currentTarget.value)} />
            </label>
            {groups.map(({ den, host, members }) => (
                <div key={den.den_id} class="flex flex-col gap-1" data-link-group={den.den_id}>
                    <p class="px-1 text-xs text-base-content/60">
                        <span class="block truncate font-semibold">{den.name}</span>
                        <span class="block break-all">{host}</span>
                    </p>
                    <DenContext.Provider value={den.den_id}>
                        <ul class="flex flex-col">
                            {members.map((m) => (
                                <li key={m.id}>
                                    <button type="button" data-link-pick={`${den.den_id}:${m.id}`} onClick={() => ask(den, m)}
                                        aria-label={[m.display_name, `@${m.username}`, den.name, host].filter(Boolean).join(', ')}
                                        class="flex min-h-9 w-full items-center gap-2 rounded px-2 text-left hover:bg-base-300 pointer-coarse:min-h-11">
                                        <Avatar member={m} size="sm" />
                                        <span class="flex min-w-0 flex-1 items-baseline gap-2">
                                            <Name member={m} class="min-w-0 truncate" />
                                            <span class="min-w-0 truncate text-sm text-base-content/60">@{m.username}</span>
                                        </span>
                                    </button>
                                </li>
                            ))}
                        </ul>
                    </DenContext.Provider>
                </div>
            ))}
            {groups.more && <p class="cursor-default select-none text-sm text-base-content/60" data-link-more>Find the rest by name.</p>}
            {list && groups.length === 0 && (
                <p class="cursor-default select-none text-sm text-base-content/60" data-link-none>
                    {query.trim() ? 'Nobody matches.' : 'Nobody in your other dens to link with.'}
                </p>
            )}
        </Dialog>
    );
}

// Side is one of the two accounts the question names: the member as their
// den shows them, over the den's name and its address's host.
function Side({ den, host, member }) {
    return (
        <li class="flex items-center gap-3" data-link-side={`${den.den_id}:${member.id}`}>
            <DenContext.Provider value={den.den_id}>
                <Avatar member={member} />
                <span class="flex min-w-0 flex-1 flex-col">
                    <span class="flex min-w-0 items-baseline gap-2">
                        <Name member={member} class="min-w-0 truncate" />
                        <span class="min-w-0 truncate text-sm text-base-content/60">@{member.username}</span>
                    </span>
                    <span class="text-xs text-base-content/60">
                        <span class="block truncate font-semibold">{den.name}</span>
                        <span class="block break-all">{host}</span>
                    </span>
                </span>
            </DenContext.Provider>
        </li>
    );
}

// Link with another account: the picker, opened from a profile card or a
// DM's menu, that puts an account together with a member of another den
// this device is in, as one person on this device alone. Every name in it
// is a den's, shown as text, and each den shows its address's host under
// its name, since a den chooses its name and can copy another's.

import { useEffect, useState } from 'preact/hooks';
import { api } from './core/api.js';
import { linkCandidates } from './core/linkpicker.js';
import { Name } from './appearance/names.jsx';
import { Avatar, DenContext } from './ui/avatar.jsx';
import { ErrorText } from './ui/components.jsx';
import { SearchIcon } from './ui/icons.jsx';
import { Dialog } from './manage.jsx';
import { useDenStates, useDensList } from './chat/denstore.js';

/** LinkPicker offers who account, { den_id, member_id }, can be linked
    with, as linkCandidates lists them, a box to find them by name over
    them. A pick links the two and closes it; a refusal shows the service's
    line. The dens list changes by itself once the service has linked them. */
export function LinkPicker({ account, onClose }) {
    const list = useDensList();
    const states = useDenStates();
    const [query, setQuery] = useState('');
    const [busy, setBusy] = useState('');
    const [error, setError] = useState('');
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
    const groups = linkCandidates(list, states, account, query);

    async function pick(den, m) {
        if (busy) return;
        setBusy(`${den.den_id}:${m.id}`);
        setError('');
        try {
            await api.post('/api/people/link', {
                a: { den_id: account.den_id, member_id: account.member_id },
                b: { den_id: den.den_id, member_id: m.id },
            });
            onClose();
        } catch (err) {
            setError(err.message);
            setBusy('');
        }
    }

    return (
        <Dialog title="Link with another account" onClose={onClose} data-link-picker="">
            <p class="-mt-2 text-sm text-base-content/70">Shows them as one person on this device. No den is told.</p>
            <label class="input w-full">
                <SearchIcon />
                <input type="search" aria-label="Find someone" placeholder="Find someone" value={query} autocomplete="off" spellcheck={false} autofocus
                    data-link-search onInput={(e) => setQuery(e.currentTarget.value)} />
            </label>
            <ErrorText message={error} />
            {groups.map(({ den, host, members }) => (
                <div key={den.den_id} class="flex flex-col gap-1" data-link-group={den.den_id}>
                    <p class="px-1 text-xs text-base-content/60">
                        <span class="block truncate font-semibold">{den.name}</span>
                        <span class="block break-all">{host}</span>
                    </p>
                    <DenContext.Provider value={den.den_id}>
                        <ul class="flex flex-col">
                            {members.map((m) => {
                                const key = `${den.den_id}:${m.id}`;
                                return (
                                    <li key={m.id}>
                                        <button type="button" data-link-pick={key} disabled={!!busy} onClick={() => pick(den, m)}
                                            aria-label={[m.display_name, `@${m.username}`, den.name, host].filter(Boolean).join(', ')}
                                            class="flex min-h-9 w-full items-center gap-2 rounded px-2 text-left hover:bg-base-300 disabled:opacity-60 pointer-coarse:min-h-11">
                                            <Avatar member={m} size="sm" />
                                            <span class="flex min-w-0 flex-1 items-baseline gap-2">
                                                <Name member={m} class="min-w-0 truncate" />
                                                <span class="min-w-0 truncate text-sm text-base-content/60">@{m.username}</span>
                                            </span>
                                            {busy === key && <span class="loading loading-spinner loading-xs" aria-label="Linking"></span>}
                                        </button>
                                    </li>
                                );
                            })}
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

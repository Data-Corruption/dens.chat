// The small parts a message's row, the composer and the panes share: a
// member's name, names in a sentence, a quoted message's first line, the
// list that picks who else may edit a message, and a problem in a line.

import { useState } from 'preact/hooks';
import { PLAIN } from '../ui/components.jsx';
import { Preview } from './markdown.jsx';
import { StatusIcon } from '../ui/icons.jsx';

// MAX_EDITORS is how many others may edit a message with its author.
const MAX_EDITORS = 20;

// joinNames lists names in a sentence.
export function joinNames(names) {
    return names.length < 3 ? names.join(' and ') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

export function name(member) {
    return member ? member.display_name : 'Unknown member';
}

// Quoted shows the first line of a message a reply quotes, that it has
// only files, or that it can't be opened.
export function Quoted({ text, locked, me }) {
    if (locked) return <span class="italic">A message this device can't open</span>;
    return text.trim() ? <Preview text={text} me={me} /> : <span class="italic">Attachment</span>;
}

// EditorList picks, among the members who could, who else may edit a
// message.
export function EditorList({ candidates, selected, onChange }) {
    const [filter, setFilter] = useState('');
    const wanted = filter.trim().toLowerCase();
    const shown = candidates.filter((c) => !wanted || `${c.display_name} ${c.username}`.toLowerCase().includes(wanted));
    const full = selected.length >= MAX_EDITORS;
    if (candidates.length === 0) return <p class="text-xs text-base-content/60">Nobody else here can see this channel.</p>;
    return (
        <div class="flex flex-col gap-1">
            {candidates.length > 8 && (
                <input class="input input-sm w-full" placeholder="Find someone" value={filter} onInput={(e) => setFilter(e.currentTarget.value)} {...PLAIN} />
            )}
            <ul class="flex max-h-32 flex-wrap gap-x-4 gap-y-1 overflow-y-auto" aria-label="Members who can edit">
                {shown.map((c) => {
                    const on = selected.includes(c.id);
                    return (
                        <li key={c.id}>
                            <label class="flex min-h-6 cursor-pointer items-center gap-1.5 text-sm pointer-coarse:min-h-11 pointer-coarse:gap-2">
                                <input type="checkbox" class="checkbox checkbox-xs pointer-coarse:checkbox-sm" checked={on} disabled={!on && full}
                                    onChange={() => onChange(on ? selected.filter((id) => id !== c.id) : [...selected, c.id])} />
                                {c.display_name}
                            </label>
                        </li>
                    );
                })}
            </ul>
            {full && <p class="text-xs text-base-content/60">At most {MAX_EDITORS} others can edit a message.</p>}
        </div>
    );
}

// SmallProblem is what failed, in a line as small as what it sits in, as a
// file's chip: its words in the text's color, an icon in the error's.
export function SmallProblem({ children }) {
    return (
        <p role="alert" class="flex items-start gap-1 text-base-content">
            <span class="mt-0.5 text-error"><StatusIcon kind="error" size="h-3 w-3" /></span>
            <span class="min-w-0">{children}</span>
        </p>
    );
}

// A line of the notices strip, which the frame keeps above its panes:
// something that waits on this device, in a line, with what to do about
// it at its end.

import { StatusIcon } from './icons.jsx';

/** StripLine is one notice of the strip: its words, which wrap on a
    narrow window rather than hide what they say, and its buttons, actions,
    after them. */
export function StripLine({ actions, children, ...rest }) {
    return (
        <div role="status" class="flex items-center gap-2 border-b border-base-300 bg-bar px-3 py-1 text-sm" {...rest}>
            <span class="text-info"><StatusIcon kind="info" /></span>
            <p class="min-w-0 flex-1 break-words py-1">{children}</p>
            {actions && <div class="flex shrink-0 flex-wrap items-center justify-end gap-1">{actions}</div>}
        </div>
    );
}

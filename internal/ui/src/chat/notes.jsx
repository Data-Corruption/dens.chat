// Notes to self: the member's own conversation in each den, which only
// their devices read, and which the page shows as one conversation of
// every den's. This holds their icon, which marks them in the DMs list's
// row and in their header; what they are lives in private.js beside the
// DMs'.

// NotesIcon marks the member's notes: a page with lines on it, round as a
// DM's picture is, so the rows line up.
export function NotesIcon({ size = 'h-6 w-6' }) {
    return (
        <span class={`flex shrink-0 items-center justify-center rounded-full bg-base-300 text-base-content/70 ${size}`} aria-hidden="true">
            <svg viewBox="0 0 16 16" class="h-4 w-4" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
                <path d="M3.5 2h6l3 3v9h-9z" />
                <path d="M9.5 2v3h3M6 8.5h4M6 11h4" />
            </svg>
        </span>
    );
}

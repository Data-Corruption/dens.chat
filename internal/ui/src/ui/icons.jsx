// The page's drawn icons that more than one place shows, in the one style
// they all share: 16 units square and stroked at 1.5, so a channel's kind,
// a lock and the call's controls look alike wherever they sit.

export const ICON = { viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.5', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' };

// HashIcon marks a text channel.
export function HashIcon({ size = 'h-4 w-4' }) {
    return (
        <svg class={`${size} shrink-0`} {...ICON}>
            <path d="M6.5 2.5 5 13.5M11 2.5 9.5 13.5M2.75 5.75h11M2.25 10.25h11" />
        </svg>
    );
}

// CogIcon is an eight-toothed cog, for settings: the app's, the call's
// voice settings, and the soundboard's sounds in Manage.
export function CogIcon({ size = 'h-[18px] w-[18px]' }) {
    return (
        <svg class={size} {...ICON} stroke-width="1.3">
            <path d="M13.06 6.43 L14.90 6.82 L14.90 9.18 L13.06 9.57 L12.69 10.47 L13.72 12.04 L12.04 13.72 L10.47 12.69 L9.57 13.06 L9.18 14.90 L6.82 14.90 L6.43 13.06 L5.53 12.69 L3.96 13.72 L2.28 12.04 L3.31 10.47 L2.94 9.57 L1.10 9.18 L1.10 6.82 L2.94 6.43 L3.31 5.53 L2.28 3.96 L3.96 2.28 L5.53 3.31 L6.43 2.94 L6.82 1.10 L9.18 1.10 L9.57 2.94 L10.47 3.31 L12.04 2.28 L13.72 3.96 L12.69 5.53Z" />
            <circle cx="8" cy="8" r="2.2" />
        </svg>
    );
}

// SpeakerIcon marks a voice channel, and the call's connection in its
// controls.
export function SpeakerIcon({ size = 'h-[18px] w-[18px]' }) {
    return (
        <svg class={`${size} shrink-0`} {...ICON}>
            <path d="M2.5 6v4h2.5l3.5 3V3L5 6z" />
            <path d="M11 5.75a3.25 3.25 0 0 1 0 4.5M12.75 3.75a6 6 0 0 1 0 8.5" />
        </svg>
    );
}

// AwayIcon is a member away from their call: z's, as of someone asleep.
export function AwayIcon({ size = 'h-[18px] w-[18px]' }) {
    return (
        <svg class={`${size} shrink-0`} {...ICON}>
            <path d="M2.5 3.5h5l-5 6h5M9.5 8.5h4l-4 4.5h4" />
        </svg>
    );
}

// LockIcon marks end-to-end encryption: a DM's and a call's; open, a call
// that isn't.
export function LockIcon({ size = 'h-3.5 w-3.5', open = false }) {
    return (
        <svg class={`${size} shrink-0`} {...ICON}>
            <rect x="3" y="7" width="10" height="7" rx="1.5" />
            <path d={open ? 'M5.5 7V5a2.5 2.5 0 0 1 4.9-.7' : 'M5.5 7V5a2.5 2.5 0 0 1 5 0v2'} />
        </svg>
    );
}

// InfoIcon is an i in a circle, for a tip that says more than its label.
export function InfoIcon({ size = 'h-3.5 w-3.5' }) {
    return (
        <svg class={`${size} shrink-0`} {...ICON}>
            <circle cx="8" cy="8" r="6.5" />
            <path d="M8 7.25v4" />
            <circle cx="8" cy="4.75" r="0.4" fill="currentColor" />
        </svg>
    );
}

// BellIcon is notifications: a den's, a channel's or a DM's bell,
// struck through where the member muted them.
export function BellIcon({ off, ring, size = 'h-4 w-4' }) {
    return (
        <svg class={`${size} shrink-0`} {...ICON}>
            <path d="M4 11.5V7a4 4 0 0 1 8 0v4.5l1 1H3z" />
            <path d="M6.75 14a1.5 1.5 0 0 0 2.5 0" />
            {off && <path d="M2.5 2.5l11 11" />}
            {ring && <path d={RING} />}
        </svg>
    );
}

// BELL and RING draw a bell and the strokes either side that ring it, for
// a channel at All messages.
const BELL = 'M4 11.5V7a4 4 0 0 1 8 0v4.5l1 1H3zM6.75 14a1.5 1.5 0 0 0 2.5 0';
const RING = 'M1.75 6.25a6.5 6.5 0 0 1 1.5-3.5M14.25 6.25a6.5 6.5 0 0 0-1.5-3.5';

// MoonIcon is a crescent, for Do not disturb, filled while it's on.
export function MoonIcon({ on, size = 'h-[18px] w-[18px]' }) {
    return (
        <svg class={`${size} shrink-0`} {...ICON}>
            <path d={MOON} fill={on ? 'currentColor' : 'none'} />
        </svg>
    );
}

const MOON = 'M13.5 9.75A5.75 5.75 0 1 1 6.25 2.5a4.5 4.5 0 0 0 7.25 7.25z';

// BackIcon is ←, a page's way back to the one it opened from.
export function BackIcon({ size = 'h-5 w-5' }) {
    return (
        <svg class={`${size} shrink-0`} {...ICON}>
            <path d="M13 8H3M7.5 3.5 3 8l4.5 4.5" />
        </svg>
    );
}

// OnwardIcon is ›, where a row opens a page of its own.
export function OnwardIcon({ size = 'h-4 w-4' }) {
    return (
        <svg class={`${size} shrink-0`} {...ICON}>
            <path d="M6 3.5 10.5 8 6 12.5" />
        </svg>
    );
}

// PlayIcon is ▶, filled as a player's is: a video's, and a sound's in the
// settings.
export function PlayIcon({ size = 'h-3.5 w-3.5' }) {
    return (
        <svg viewBox="0 0 16 16" class={`${size} shrink-0`} fill="currentColor" aria-hidden="true">
            <path d="M4.5 2.8v10.4L13 8z" />
        </svg>
    );
}

// ChevronIcon points up, at what its button opens over it, and down once
// that's open.
export function ChevronIcon({ down, size = 'h-[18px] w-[18px]' }) {
    return (
        <svg class={`${size} shrink-0`} {...ICON}>
            <path d={down ? 'M4 6.25 8 10.25l4-4' : 'M4 9.75 8 5.75l4 4'} />
        </svg>
    );
}

// SoundboardIcon is the soundboard: a sampler's pads, one lit.
export function SoundboardIcon({ size = 'h-[18px] w-[18px]' }) {
    return (
        <svg class={`${size} shrink-0`} {...ICON}>
            <rect x="2" y="2" width="5" height="5" rx="1.25" />
            <rect x="9" y="2" width="5" height="5" rx="1.25" />
            <rect x="2" y="9" width="5" height="5" rx="1.25" />
            <rect x="9" y="9" width="5" height="5" rx="1.25" fill="currentColor" />
        </svg>
    );
}

// SmileyIcon is a face, smiling, for emoji: the composer's picker.
export function SmileyIcon({ size = 'h-5 w-5' }) {
    return (
        <svg class={`${size} shrink-0`} {...ICON}>
            <circle cx="8" cy="8" r="6.5" />
            <path d="M5.25 9.6a3.25 3.25 0 0 0 5.5 0" />
            <circle cx="5.9" cy="6.3" r="0.5" fill="currentColor" stroke="none" />
            <circle cx="10.1" cy="6.3" r="0.5" fill="currentColor" stroke="none" />
        </svg>
    );
}

// TimerIcon marks messages that disappear: a DM's time, its line, and each
// message sent under one.
export function TimerIcon({ size = 'h-3.5 w-3.5' }) {
    return (
        <svg class={`${size} shrink-0`} {...ICON}>
            <circle cx="8" cy="9" r="5.5" />
            <path d="M8 6v3l2 1.5M6.5 1.75h3" />
        </svg>
    );
}

// ShieldIcon marks a staff-only channel, which only moderators and the
// owner see: the lock is end-to-end encryption's.
export function ShieldIcon({ size = 'h-3.5 w-3.5' }) {
    return (
        <svg class={`${size} shrink-0`} {...ICON}>
            <path d="M8 1.75 13 3.5v4c0 3.1-2.1 5.45-5 6.75C5.1 12.95 3 10.6 3 7.5v-4z" />
        </svg>
    );
}

// TagIcon marks a role-restricted channel, which staff and members holding
// any listed role see: the lock is end-to-end encryption's.
export function TagIcon({ size = 'h-3.5 w-3.5' }) {
    return (
        <svg class={`${size} shrink-0`} {...ICON}>
            <path d="M2.5 8.25V3.5a1 1 0 0 1 1-1h4.75l5.5 5.5a1 1 0 0 1 0 1.4l-4.35 4.35a1 1 0 0 1-1.4 0z" />
            <circle cx="5.75" cy="5.75" r="0.75" fill="currentColor" stroke="none" />
        </svg>
    );
}

// CrownIcon marks the den's owner, beside their name in their
// profile and the member list, where a shield marks a moderator.
export function CrownIcon({ size = 'h-3.5 w-3.5' }) {
    return (
        <svg class={`${size} shrink-0`} {...ICON}>
            <path d="M2.5 5.25 5.25 8.5 8 3.25l2.75 5.25 2.75-3.25-1 7.5h-9z" />
        </svg>
    );
}

// EyeIcon is whether something shows: open while it does, struck through
// while it's hidden, as a badge in the member's own Edit profile.
export function EyeIcon({ off, size = 'h-3.5 w-3.5' }) {
    return (
        <svg class={`${size} shrink-0`} {...ICON}>
            <path d="M1.75 8S4 3.75 8 3.75 14.25 8 14.25 8 12 12.25 8 12.25 1.75 8 1.75 8z" />
            <circle cx="8" cy="8" r="2" />
            {off && <path d="M2.5 2.5l11 11" />}
        </svg>
    );
}

// CalendarIcon is a day: how long a member has been in the den, on their
// profile.
export function CalendarIcon({ size = 'h-3.5 w-3.5' }) {
    return (
        <svg class={`${size} shrink-0`} {...ICON}>
            <rect x="2.5" y="3.5" width="11" height="10" rx="1.5" />
            <path d="M2.5 6.75h11M5.5 2v3M10.5 2v3" />
        </svg>
    );
}

// BookmarkIcon marks collections: the sidebar row, a channel's collections
// header button, and saving a message to a collection.
export function BookmarkIcon({ filled = false, size = 'h-4 w-4' }) {
    return (
        <svg class={`${size} shrink-0`} {...ICON}>
            <path d="M4 2.5h8a.5.5 0 0 1 .5.5v10.5L8 10.5 3.5 13.5V3a.5.5 0 0 1 .5-.5z" fill={filled ? 'currentColor' : 'none'} />
        </svg>
    );
}

// MENU_ICONS are what a menu's items show beside their labels, and a few
// other small marks, by name, so a menu's items stay data that the page's
// tests read. Each is paths in ICON's style.
export const MENU_ICONS = {
    reply: 'M6.25 4 2.75 7.5 6.25 11M2.75 7.5h6.5a4.25 4.25 0 0 1 4.25 4.25v1',
    forward: 'M9.75 4l3.5 3.5-3.5 3.5M13.25 7.5h-6.5a4.25 4.25 0 0 0-4.25 4.25v1',
    bookmark: 'M4 2.5h8a.5.5 0 0 1 .5.5v10.5L8 10.5 3.5 13.5V3a.5.5 0 0 1 .5-.5z',
    react: 'M14.5 8A6.5 6.5 0 1 1 8 1.5M5.25 9.6a3.25 3.25 0 0 0 5.5 0M12.5 1.5v4M10.5 3.5h4',
    unreact: 'M14.5 8A6.5 6.5 0 1 1 8 1.5M5.25 9.6a3.25 3.25 0 0 0 5.5 0M10.5 3.5h4',
    edit: 'M10.75 2.25l3 3-8.25 8.25H2.5v-3zM9.25 3.75l3 3',
    copy: 'M5.5 5.5h7a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1h-7a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1zM10.5 5.5V3a1 1 0 0 0-1-1h-6a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h1',
    link: 'M6.75 9.25a3 3 0 0 0 4.25 0l2.25-2.25A3 3 0 0 0 9 2.75l-.75.75M9.25 6.75a3 3 0 0 0-4.25 0L2.75 9A3 3 0 0 0 7 13.25l.75-.75',
    device: 'M5.5 1.75h5a1 1 0 0 1 1 1v10.5a1 1 0 0 1-1 1h-5a1 1 0 0 1-1-1V2.75a1 1 0 0 1 1-1zM7.25 11.75h1.5',
    delete: 'M2.5 4.25h11M6 4.25v-1.5a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1v1.5M4 4.25l.7 9a1 1 0 0 0 1 .95h4.6a1 1 0 0 0 1-.95l.7-9M6.75 7v4.5M9.25 7v4.5',
    profile: 'M10.75 5.25a2.75 2.75 0 1 1-5.5 0 2.75 2.75 0 0 1 5.5 0zM2.75 14c0-2.9 2.35-5 5.25-5s5.25 2.1 5.25 5',
    message: 'M2.5 3.25h11v7.5H7.25l-3.25 2.5v-2.5H2.5z',
    notes: 'M3.5 2h6l3 3v9h-9zM9.5 2v3h3M6 8.5h4M6 11h4',
    compare: 'M8 1.75 13 3.5v4c0 3.1-2.1 5.45-5 6.75C5.1 12.95 3 10.6 3 7.5v-4zM5.75 8l1.5 1.5 3-3',
    roles: 'M2.5 8.25V3.5a1 1 0 0 1 1-1h4.75l5.5 5.5a1 1 0 0 1 0 1.4l-4.35 4.35a1 1 0 0 1-1.4 0zM5.75 5.75h.01',
    up: 'M8 13.25V2.75M3.75 7 8 2.75 12.25 7',
    down: 'M8 2.75v10.5M3.75 9 8 13.25 12.25 9',
    ban: 'M14.5 8a6.5 6.5 0 1 1-13 0 6.5 6.5 0 0 1 13 0zM3.4 3.4l9.2 9.2',
    block: 'M1.5 8S4 3.75 8 3.75 14.5 8 14.5 8 12 12.25 8 12.25 1.5 8 1.5 8zM3 13 13 3',
    unblock: 'M1.5 8S4 3.75 8 3.75 14.5 8 14.5 8 12 12.25 8 12.25 1.5 8 1.5 8zM9.75 8a1.75 1.75 0 1 1-3.5 0 1.75 1.75 0 0 1 3.5 0z',
    mute: 'M2.5 6v4H5l3.5 3V3L5 6zM11 6l3.5 4M14.5 6 11 10',
    unmute: 'M2.5 6v4H5l3.5 3V3L5 6zM11 5.25a3.5 3.5 0 0 1 0 5.5M12.75 3.5a6 6 0 0 1 0 9',
    micoff: 'M5.75 3.75a2.25 2.25 0 0 1 4.5 0v3.5a2.25 2.25 0 0 1-4.5 0zM3.5 7.5a4.5 4.5 0 0 0 9 0M8 12v2.5M2 2l12 12',
    move: 'M2 8h9.5M8 4.5 11.5 8 8 11.5M14 2.75v10.5',
    leave: 'M6.25 2.5h-3.5v11h3.5M9.5 4.75 12.75 8 9.5 11.25M12.75 8H5.5',
    settings: 'M13.06 6.43 14.9 6.82v2.36l-1.84.39-.37.9 1.03 1.57-1.68 1.68-1.57-1.03-.9.37-.39 1.84H6.82l-.39-1.84-.9-.37-1.57 1.03-1.68-1.68 1.03-1.57-.37-.9-1.84-.39V6.82l1.84-.39.37-.9-1.03-1.57 1.68-1.68 1.57 1.03.9-.37.39-1.84h2.36l.39 1.84.9.37 1.57-1.03 1.68 1.68-1.03 1.57zM10.2 8a2.2 2.2 0 1 1-4.4 0 2.2 2.2 0 0 1 4.4 0z',
    channel: 'M6.5 2.5 5 13.5M11 2.5 9.5 13.5M2.75 5.75h11M2.25 10.25h11',
    group: 'M1.75 4.5a1 1 0 0 1 1-1h3.5l1.5 1.5h5.5a1 1 0 0 1 1 1v6.5a1 1 0 0 1-1 1H2.75a1 1 0 0 1-1-1z',
    people: 'M8.5 5a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0zM1.5 14c0-2.5 2-4.5 4.5-4.5s4.5 2 4.5 4.5M13.5 5.5a2 2 0 1 1-4 0M11 9.6c2 .2 3.5 1.9 3.5 4',
    separate: 'M6.25 8h-3.75M4.5 6 2.5 8l2 2M9.75 8h3.75M11.5 6l2 2-2 2M8 3v10',
    voice: 'M2.5 6v4H5l3.5 3V3L5 6zM11 5.25a3.5 3.5 0 0 1 0 5.5',
    read: 'M2.5 8.5 6 12l7.5-8',
    info: 'M14.5 8a6.5 6.5 0 1 1-13 0 6.5 6.5 0 0 1 13 0zM8 7.25v4M8 4.75v.01',
    thumb: 'M5 7v6.5H2.5V7zM5 7l2.5-5c1 0 1.75.75 1.75 1.75V6h3.6a1.25 1.25 0 0 1 1.23 1.47l-.95 5a1.25 1.25 0 0 1-1.23 1.03H5',
    thumbdown: 'M5 9V2.5H2.5V9zM5 9l2.5 5c1 0 1.75-.75 1.75-1.75V10h3.6a1.25 1.25 0 0 0 1.23-1.47l-.95-5A1.25 1.25 0 0 0 11.9 2.5H5',
    replace: 'M3.5 1.75H9l3 3v9.5H3.5zM9 1.75v3h3M7.75 12.5V7.75M5.75 9.5l2-2 2 2',
    reset: 'M2.75 8a5.25 5.25 0 1 0 1.6-3.8M2.75 2.5v2.75H5.5',
    attach: 'M13.5 7.5l-5.8 5.8a3.5 3.5 0 01-5-5l6-6a2.3 2.3 0 013.3 3.3l-6 6a1.2 1.2 0 01-1.7-1.7l5.5-5.5',
    poll: 'M2.5 4h7M2.5 8h11M2.5 12h4.5',
    back: 'M10 3.5 5.5 8l4.5 4.5',
    themes: 'M2.5 2.5h4.25v4.25H2.5zM9.25 2.5h4.25v4.25H9.25zM2.5 9.25h4.25v4.25H2.5zM9.25 9.25h4.25v4.25H9.25z',
    brush: 'M13.75 2.25 8 8M8 8l-1.5 1.5M6.5 9.5c-1.5 0-2.75 1-2.75 2.5 0 .9-.5 1.5-1.5 1.75 1 .5 2.25.75 3.25.75 2 0 3.25-1.25 3.25-3a2 2 0 0 0-2.25-2z',
    onward: 'M6 3.5 10.5 8 6 12.5',
    bell: BELL,
    bellring: BELL + RING,
    belloff: BELL + 'M2.5 2.5l11 11',
    at: 'M10.5 8a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0zM10.5 8v1.25a1.75 1.75 0 0 0 3.5 0V8a6 6 0 1 0-2.5 4.9',
    moon: MOON,
    clock: 'M14.5 8a6.5 6.5 0 1 1-13 0 6.5 6.5 0 0 1 13 0zM8 4.5V8l2.5 1.5',
    sunrise: 'M1.5 12.5h13M4.25 12.5a3.75 3.75 0 0 1 7.5 0M8 2.5v3.25M3 6.5l1.5 1.25M13 6.5l-1.5 1.25',
};

// MenuIcon is a menu item's icon by name, or nothing for a name it lacks.
export function MenuIcon({ name, size = 'h-4 w-4' }) {
    const d = MENU_ICONS[name];
    if (!d) return null;
    return (
        <svg class={`${size} shrink-0`} {...ICON}>
            <path d={d} />
        </svg>
    );
}

// STATUS_PATHS draw a status's state: an i for news, a tick for
// done, a triangle for a warning and a circled ! for what failed.
const STATUS_PATHS = {
    info: 'M14.5 8a6.5 6.5 0 1 1-13 0 6.5 6.5 0 0 1 13 0zM8 7.25v4M8 4.75v.01',
    success: 'M14.5 8a6.5 6.5 0 1 1-13 0 6.5 6.5 0 0 1 13 0zM5.25 8.25l1.9 1.9 3.6-4',
    warning: 'M8 1.75 14.75 13.5H1.25zM8 6.25v3.25M8 11.5v.01',
    error: 'M14.5 8a6.5 6.5 0 1 1-13 0 6.5 6.5 0 0 1 13 0zM8 4.5v4.25M8 11.25v.01',
};

// StatusIcon is a status's state, drawn in its color by what holds it.
export function StatusIcon({ kind, size = 'h-4 w-4' }) {
    return (
        <svg class={`${size} shrink-0`} {...ICON} data-status-icon={kind}>
            <path d={STATUS_PATHS[kind] || STATUS_PATHS.info} />
        </svg>
    );
}

// SearchIcon is a magnifier, for the quick switcher.
export function SearchIcon({ size = 'h-4 w-4' }) {
    return (
        <svg class={`${size} shrink-0`} {...ICON}>
            <circle cx="7" cy="7" r="4.25" />
            <path d="M10.25 10.25 13.5 13.5" />
        </svg>
    );
}

// PlusIcon is a plus, for what makes something new: a tab's +.
export function PlusIcon({ size = 'h-4 w-4' }) {
    return (
        <svg class={`${size} shrink-0`} {...ICON}>
            <path d="M8 3v10M3 8h10" />
        </svg>
    );
}

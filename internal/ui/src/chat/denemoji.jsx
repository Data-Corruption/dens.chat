// A den's emoji in text: a name the den has, written :name:, shows
// its image in a square box of the line's height, which the image fills as
// it loads, so the list never moves; large in a message of emoji alone. An
// animated one plays as Appearance's Animations says: always, or
// while the pointer is over its row.

import { createContext } from 'preact';
import { useContext } from 'preact/hooks';
import { Picture, usePicture } from '../appearance/animations.js';

// EmojiContext holds the den's emoji for the text a view shows: the den's
// ID, which their files come from, and the emoji by name, while emoji are
// on; all, every emoji the den has, on or off, whose scores stay. A den
// older than emoji, or one with them off, shows none, and :name: stays the
// text it is.
export const EmojiContext = createContext(null);

// Each den's value, by its ID, with what it was made from: one pane can
// show several dens' texts, as many as its conversation has threads, so
// the value is kept here rather than in a hook's fixed order.
const made = new Map();

/** denEmoji makes the context's value for a den's view, the same object
    while its emoji and their limit stay the same, so a text's parse, which
    depends on them, holds through the view's other changes */
export function denEmoji(denID, emoji, limits) {
    const on = !!limits && limits.emojis > 0;
    const all = emoji || [];
    const key = `${on ? 1 : 0}${limits ? 1 : 0}|${all.map((e) => `${e.id}:${e.name}:${e.image.id}:${e.image.animated ? 1 : 0}`).join(',')}`;
    const held = made.get(denID);
    if (held?.key === key) return held.value;
    const list = on ? all : [];
    const value = { denID, list, all, byName: new Map(list.map((e) => [e.name, e])), on, known: !!limits };
    made.set(denID, { key, value });
    return value;
}

/** useDenEmoji is denEmoji, for the den a view shows */
export function useDenEmoji(denID, emoji, limits) {
    return denEmoji(denID, emoji, limits);
}

/** emojiFile is where the page gets an emoji's image, or its preview */
export function emojiFile(denID, emoji, still) {
    return `/api/dens/${denID}/files/${emoji.image.id}${still ? '/thumb' : ''}`;
}

/** DenEmoji shows one of the den's emoji: inline, in the line's box, or
    large, 48 pixels, or at size, a class of the caller's. Its name is its
    tooltip, but where named says what's beside it already names it. */
export function DenEmoji({ emoji, big, size, named }) {
    const ctx = useContext(EmojiContext);
    const how = usePicture(!!emoji.image.animated);
    if (!ctx) return `:${emoji.name}:`;
    const box = size || (big ? 'h-12 w-12' : 'h-[1lh] w-[1lh]');
    const fit = 'h-full w-full select-none object-contain';
    // The image's words are its name, so copying text with it in copies
    // :name:, and a picture that doesn't load reads as it was written.
    return (
        <span class={`relative inline-block shrink-0 align-top ${box}`} title={named ? undefined : `:${emoji.name}:`} data-emoji={emoji.name}>
            <Picture how={how} file={emojiFile(ctx.denID, emoji, false)} preview={emojiFile(ctx.denID, emoji, true)} cls={fit} alt={`:${emoji.name}:`} />
        </span>
    );
}

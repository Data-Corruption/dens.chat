// Reactions on the page: under a message, after its files and
// covers, a row of chips, each emoji with how many reacted with it, marked
// where the member did, which a click adds the member's to or takes it
// back from, and whose card says who: the emoji large, its name and who
// reacted, shown on hover or keyboard focus, and kept open by a long press
// or a long click to list everyone, as a sheet on the phone layout; and a + at
// the row's end for the picker. The picker opens beside what opened it,
// the row's +, a message's smiley or its menu's Add reaction, and as a
// sheet on the phone layout. On a touch screen the long press's sheet
// opens with the quick reactions at its top; and staff take an emoji's
// reactions off a channel's message from its menu.

import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { api } from '../core/api.js';
import { Button, ErrorText, useAction } from '../ui/components.jsx';
import { DenEmoji, EmojiContext } from './denemoji.jsx';
import { emojiList, inTone, loadEmoji, quickRow, skinTone } from './emoji.js';
import { EmojiPicker } from './emoji.jsx';
import { SmileyIcon } from '../ui/icons.jsx';
import { Dialog } from '../manage.jsx';
import { Sheet } from '../ui/sheet.jsx';
import { NAMES, chipsOf, emojiName, placeCard, reactedNames, reactionKey, reactionOf, whoReacted } from './reactions.js';
import { createPress } from '../core/touch.js';
import { useNarrow } from '../core/nav.js';

/** useChips lists a message's chips, the den's emoji by ID going with the
    den's own, for the views that show them */
export function useChips(m, me) {
    const ctx = useContext(EmojiContext);
    const all = useMemo(() => (ctx ? new Map(ctx.all.map((e) => [e.id, e])) : null), [ctx]);
    return { chips: chipsOf(m, me, all), all, ctx };
}

// shownEmoji is what a chip, a quick reaction or a card shows: one of
// Unicode's, one of the den's as its image at size while emoji are on, or
// its name as text, at text, as a message shows a name the den hasn't.
// named says its card names it, so the image brings no tooltip beside it.
function shownEmoji(item, ctx, all, size, text = 'text-xs', named = false) {
    if (item.emoji) return <span class="font-emoji leading-none">{item.emoji}</span>;
    const den = item.emoji_id ? all?.get(item.emoji_id) : ctx?.on ? ctx.byName.get(item.name) : null;
    if (den && ctx?.on) return <DenEmoji emoji={den} size={size} named={named} />;
    return <span class={text}>:{den?.name || item.name}:</span>;
}

// nameOfChip is how a chip's label names its emoji.
function nameOfChip(chip, all) {
    if (chip.emoji) return chip.emoji;
    return `:${chip.emoji_id ? all?.get(chip.emoji_id)?.name : chip.name}:`;
}

/** Reactions is a message's row of chips, none until its first reaction.
    nameOf names a member; canReact says whether the member may react, and
    onToggle(chip, on) and onAdd(button) react, the latter opening the
    picker beside the row's + */
export function Reactions({ m, me, nameOf, canReact, onToggle, onAdd }) {
    const { chips, all, ctx } = useChips(m, me.id);
    if (!chips.length) return null;
    return (
        <div role="group" aria-label="Reactions" class="mt-1 flex flex-wrap items-center gap-1" data-reactions>
            {chips.map((c) => (
                <Chip key={c.key} chip={c} label={nameOfChip(c, all)} who={whoReacted(c.members, me.id, nameOf)} canReact={canReact}
                    onToggle={onToggle} card={{ ctx, all, me: me.id, nameOf }}>
                    {shownEmoji(c, ctx, all, 'h-[1.125rem] w-[1.125rem]', undefined, true)}
                </Chip>
            ))}
            {canReact && (
                <button type="button" class="inline-flex h-7 min-w-7 items-center justify-center rounded-selector border border-base-300 px-1.5 text-base-content/60 hover:border-base-content/40 hover:text-base-content"
                    aria-label="Add a reaction" title="Add a reaction" data-add-reaction onClick={(e) => onAdd(e.currentTarget)}>
                    <SmileyIcon size="h-4 w-4" />
                    <span class="-ml-px text-xs leading-none" aria-hidden="true">+</span>
                </button>
            )}
        </div>
    );
}

// Chip is one emoji's reactions: a click adds the member's or takes it
// back. Its card says who: shown on hover with a mouse or on keyboard
// focus, and kept open by a long press or a long click, whose click
// doesn't react; a finger's tap reacts and shows nothing. card holds what
// the card draws from: the den's emoji, the member's ID and nameOf.
function Chip({ chip, label, who, canReact, onToggle, card, children }) {
    const wrap = useRef(null);
    const button = useRef(null);
    const [hover, setHover] = useState(false);
    const [focus, setFocus] = useState(false);
    const [kept, setKept] = useState(false);
    const press = useRef(null);
    press.current ||= createPress({ onLong: () => setKept(true) });
    // A finger's press, whose long press takes the browser's own menu's
    // place, as on a message.
    const finger = useRef(false);
    useEffect(() => () => press.current.cancel(), []);
    const open = hover || focus || kept;
    const close = () => {
        setHover(false);
        setFocus(false);
        setKept(false);
    };
    // Escape hides the card; a kept one takes the key, so the page's own
    // Escape waits for the next.
    useEffect(() => {
        if (!open) return undefined;
        const escape = (e) => {
            if (e.key !== 'Escape' || e.defaultPrevented) return;
            if (kept) e.preventDefault();
            close();
        };
        document.addEventListener('keydown', escape);
        return () => document.removeEventListener('keydown', escape);
    }, [open, kept]);
    // Kept, a press outside the chip and its card closes it, heard on its
    // way down, as the chip and a sheet keep their presses to themselves.
    // The click that ends the long press goes nowhere, wherever it's let
    // go: not to the chip, nor to a sheet opened under the finger, whose
    // backdrop would take it for a tap outside.
    useEffect(() => {
        if (!kept) return undefined;
        const away = (e) => !wrap.current?.contains(e.target) && setKept(false);
        const up = () => press.current.up();
        const swallow = (e) => {
            if (!press.current.click()) return;
            e.preventDefault();
            e.stopPropagation();
        };
        document.addEventListener('pointerdown', away, true);
        document.addEventListener('pointerup', up, true);
        document.addEventListener('click', swallow, true);
        return () => {
            document.removeEventListener('pointerdown', away, true);
            document.removeEventListener('pointerup', up, true);
            document.removeEventListener('click', swallow, true);
        };
    }, [kept]);
    const said = `${who} reacted with ${label}`;
    return (
        <span ref={wrap} class="inline-flex">
            <button ref={button} type="button" aria-pressed={chip.mine} aria-label={`${label}, ${chip.members.length}: ${said}`} aria-disabled={!canReact || undefined}
                data-reaction={chip.key} data-count={chip.members.length}
                class={`inline-flex h-7 min-w-7 select-none items-center gap-1 rounded-selector border px-2 text-sm ${chip.mine ? 'border-primary bg-primary/15' : 'border-base-300 bg-base-200/60'} ${canReact ? 'hover:border-base-content/40' : 'cursor-default'}`}
                onPointerEnter={(e) => e.pointerType === 'mouse' && setHover(true)}
                onPointerLeave={(e) => {
                    if (e.pointerType !== 'mouse') return;
                    setHover(false);
                    // A hold that leaves the chip isn't a long click.
                    if (!kept) press.current.cancel();
                }}
                onFocus={(e) => setFocus(e.currentTarget.matches?.(':focus-visible') ?? false)}
                onBlur={() => setFocus(false)}
                onPointerDown={(e) => {
                    // The chip's long press is its own, not its message's,
                    // which would open the message's sheet over the card.
                    e.stopPropagation();
                    finger.current = e.pointerType !== 'mouse';
                    press.current.down(e);
                }}
                onPointerMove={(e) => press.current.move(e)}
                onPointerUp={() => press.current.up()}
                onPointerCancel={() => press.current.cancel()}
                onContextMenu={(e) => finger.current && e.preventDefault()}
                onClick={() => {
                    if (press.current.click() || !canReact) return;
                    onToggle(chip, !chip.mine);
                }}>
                {children}
                <span class="text-xs tabular-nums">{chip.members.length}</span>
            </button>
            {open && <ReactionCard chip={chip} anchor={button} kept={kept} label={label} onClose={close} {...card} />}
        </span>
    );
}

// ReactionCard is a chip's card: its emoji large, its name, and who
// reacted with it, You first. It's drawn over the page, fixed to the
// window beside anchor, the chip, where no pane clips it, and takes the
// pointer only once kept, when its list scrolls; kept on the phone layout,
// it's a sheet.
function ReactionCard({ chip, anchor, kept, label, ctx, all, me, nameOf, onClose }) {
    const narrow = useNarrow();
    const box = useRef(null);
    const [list, setList] = useState(emojiList);
    useEffect(() => {
        if (!list && chip.emoji) loadEmoji().then(setList, () => {});
    }, []);
    const sheet = kept && narrow;
    // It's placed on its own style as it's laid out, every render, as its
    // name loads or its list grows, and again as anything around it
    // scrolls or the window resizes, so it stays by its chip.
    function place() {
        const el = box.current;
        const at = anchor.current?.getBoundingClientRect();
        if (!el || !at) return;
        el.style.maxHeight = '';
        const p = placeCard(at, { width: el.offsetWidth || 0, height: el.offsetHeight || 0 }, { width: document.documentElement.clientWidth, height: innerHeight });
        el.style.left = `${p.left}px`;
        el.style.top = `${p.top}px`;
        el.style.maxHeight = p.maxHeight === null ? '' : `${p.maxHeight}px`;
    }
    useLayoutEffect(() => {
        if (!sheet) place();
    });
    useEffect(() => {
        if (sheet) return undefined;
        const again = (e) => !box.current?.contains(e.target) && place();
        document.addEventListener('scroll', again, true);
        window.addEventListener('resize', again);
        return () => {
            document.removeEventListener('scroll', again, true);
            window.removeEventListener('resize', again);
        };
    }, [sheet]);
    const name = emojiName(chip, all, list);
    // Shown, it takes no pointer and can't scroll, so it names as many as a
    // chip's label does, then how many more; kept, it names everyone, its
    // list scrolling past fifteen.
    const names = reactedNames(chip.members, me, nameOf);
    const listed = kept ? names : names.slice(0, NAMES);
    const more = names.length - listed.length;
    // Every name is a member's or an emoji's, from the den: text, wrapped
    // where it runs past the card's width.
    const row = sheet ? 'px-4 py-2' : 'px-3 py-0.5';
    const body = (
        <>
            <div class={`flex items-center gap-3 border-b border-base-content/10 ${sheet ? 'px-4 pb-3' : 'p-3'}`}>
                <span class="flex min-h-12 min-w-12 max-w-[50%] shrink-0 items-center justify-center text-5xl" data-card-emoji>
                    {shownEmoji(chip, ctx, all, 'h-12 w-12', 'break-all text-sm', true)}
                </span>
                {name && <span class="min-w-0 flex-1 break-words text-sm font-semibold" data-card-name>{name}</span>}
            </div>
            <ul class={`py-1 text-sm ${sheet ? '' : kept ? 'max-h-96 min-h-0 overflow-y-auto overscroll-contain' : 'min-h-0 overflow-hidden'}`} data-card-who>
                {listed.map((n, i) => <li key={i} class={`break-words ${row}`}>{n}</li>)}
                {more > 0 && <li class={`${row} text-base-content/60`} data-card-more>and {more} more</li>}
            </ul>
        </>
    );
    if (sheet) {
        return (
            <Sheet label={`Who reacted with ${label}`} onClose={onClose}>
                <div data-reaction-card={chip.key} data-kept="">{body}</div>
            </Sheet>
        );
    }
    // Its presses are its own, not its message's, whose long press or right
    // click would open the message's menu.
    return (
        <div ref={box} role="tooltip" data-reaction-card={chip.key} data-kept={kept ? '' : undefined}
            class={`fixed left-0 top-0 z-40 flex w-64 max-w-[calc(100vw-1rem)] flex-col overflow-hidden rounded-box border border-base-content/10 bg-base-200 text-left text-base-content shadow-lg ${kept ? '' : 'pointer-events-none'}`}
            onPointerDown={(e) => e.stopPropagation()} onContextMenu={(e) => e.stopPropagation()}>
            {body}
        </div>
    );
}

// PICKER is the picker's size beside what opened it, as emoji.jsx draws it.
const PICKER = { width: 352, height: 384 };

/** ReactionPicker opens the emoji picker to react to a message: beside
    what opened it, above where there's room and below otherwise, within
    the window; and on the phone layout as a sheet. A press elsewhere or
    Escape closes it, Escape giving the focus back to what opened it. */
export function ReactionPicker({ anchor, sheet, onPick, onClose }) {
    const emoji = useContext(EmojiContext);
    const [place] = useState(() => {
        if (sheet || !anchor) return null;
        const r = anchor.getBoundingClientRect();
        const vw = document.documentElement.clientWidth;
        const w = Math.min(PICKER.width, vw - 32);
        const h = Math.min(PICKER.height, innerHeight * 0.6);
        const right = Math.max(8, Math.min(vw - r.right, vw - w - 8));
        return r.top - 8 >= h ? { bottom: innerHeight - r.top + 8, right } : { top: Math.max(8, Math.min(r.bottom + 8, innerHeight - h - 8)), right };
    });
    useEffect(() => {
        if (sheet) return undefined;
        const away = (e) => {
            if (!e.target.closest?.('[data-emoji-picker]') && !anchor?.contains(e.target)) onClose();
        };
        const escape = (e) => {
            if (e.key !== 'Escape' || e.defaultPrevented) return;
            e.preventDefault();
            onClose();
            if (anchor?.isConnected) anchor.focus();
        };
        document.addEventListener('pointerdown', away);
        document.addEventListener('keydown', escape);
        return () => {
            document.removeEventListener('pointerdown', away);
            document.removeEventListener('keydown', escape);
        };
    }, [sheet]);
    return <EmojiPicker emoji={emoji} sheet={sheet} place={place} label="Add a reaction" onPick={(item, what) => onPick(item.den ? { emoji_id: item.den.id } : { emoji: what })} onClose={onClose} />;
}

/** QuickReactions is the row atop a message's sheet on a touch screen:
    the member's six most used, filled out with 👍 ❤️ 😂 😮 😢 🎉 while
    they've used fewer, each marked where they reacted with it, and a + for
    the picker */
export function QuickReactions({ denID, chips, onReact, onMore }) {
    const ctx = useContext(EmojiContext);
    const [list, setList] = useState(emojiList);
    useEffect(() => {
        if (!list) loadEmoji().then(setList, () => {});
    }, []);
    const all = useMemo(() => (ctx ? new Map(ctx.all.map((e) => [e.id, e])) : null), [ctx]);
    const tone = skinTone();
    const row = quickRow(denID, ctx?.all || [], Date.now(), list, !!ctx?.on);
    const cell = 'btn btn-ghost h-12 min-h-12 w-12 shrink-0 p-0 text-[1.75rem]';
    return (
        <div role="group" aria-label="Quick reactions" class="flex items-center justify-between gap-1 px-3 pb-2" data-quick-reactions>
            {row.map((x) => {
                const item = x.den ? { emoji_id: x.den.id } : { emoji: inTone(x.unicode, tone) };
                const mine = chips.some((c) => c.mine && (c.key === reactionKey(item) || (x.den && c.name === x.den.name)));
                return (
                    <button key={x.den ? `d${x.den.id}` : x.unicode.emoji} type="button" role="menuitem" class={`${cell} font-emoji ${mine ? 'btn-active' : ''}`}
                        aria-label={x.den ? `:${x.den.name}:` : x.unicode.name} aria-pressed={mine} data-quick-reaction={item.emoji || `:${x.den.name}:`}
                        onClick={() => onReact(item, !mine)}>
                        {shownEmoji(item, ctx, all, 'h-8 w-8')}
                    </button>
                );
            })}
            <button type="button" role="menuitem" class={`${cell} text-base-content/70`} aria-label="More reactions" data-more-reactions onClick={onMore}>
                <SmileyIcon size="h-6 w-6" />
                <span class="-ml-1 text-base leading-none" aria-hidden="true">+</span>
            </button>
        </div>
    );
}

/** RemoveReactions takes an emoji's reactions off a channel's message, at
    staff's word: those of the members they outrank, as their other powers
    reach, which each emoji's button counts. rankOf ranks a member by ID. */
export function RemoveReactions({ denID, m, me, myRank, rankOf, nameOf, onClose }) {
    const { chips, all, ctx } = useChips(m, me.id);
    const act = useAction();
    return (
        <Dialog title="Remove reactions" onClose={onClose}>
            <p class="text-sm">Take an emoji's reactions off this message, for everyone: those of the members you outrank.</p>
            {chips.length === 0 && <p class="text-sm text-base-content/70">No reactions are left on it.</p>}
            <ul class="flex flex-col gap-2">
                {chips.map((c) => {
                    const lower = c.members.filter((id) => rankOf(id) < myRank).length;
                    return (
                        <li key={c.key} class="flex items-center gap-2" data-remove-reaction={c.key}>
                            <span class="inline-flex h-7 min-w-7 shrink-0 items-center justify-center rounded-selector border border-base-300 px-2 text-base">
                                {shownEmoji(c, ctx, all, 'h-5 w-5')}
                            </span>
                            <span class="min-w-0 flex-1 text-sm text-base-content/80">{whoReacted(c.members, me.id, nameOf)}</span>
                            <Button kind="danger" class="shrink-0" disabled={!lower || act.busy}
                                onClick={() => act.run(() => api.post(`/api/dens/${denID}/messages/${m.id}/reactions/clear`, reactionOf(c)))}>
                                {lower ? `Remove ${lower}` : 'None to remove'}
                            </Button>
                        </li>
                    );
                })}
            </ul>
            <ErrorText message={act.error} />
        </Dialog>
    );
}

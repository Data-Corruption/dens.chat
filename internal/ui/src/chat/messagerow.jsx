// A message in the list: its row, with its menu, its hover bar and its
// sheet, the fold over a tall text, the edit in its place, a message still
// being sent, the lines between rows, a day's and New, and the dialogs a
// row opens: Delete, and who else may edit.

import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { api } from '../core/api.js';
import { HoverRow } from '../appearance/animations.js';
import { Avatar } from '../ui/avatar.jsx';
import { copyText } from '../core/clipboard.js';
import { Actions, Button, ErrorText, StatusText, SubmitButton, buttonClass, dayTime, useAction } from '../ui/components.jsx';
import { Attachments, formatSize, placeOf } from './files.jsx';
import { hiddenWords } from './blocked.js';
import { reactionOf } from './reactions.js';
import { QuickReactions, ReactionPicker, Reactions, useChips } from './reactions.jsx';
import { Markdown, sends } from './markdown.jsx';
import { Dialog } from '../manage.jsx';
import { MENU, MenuItems, SheetItems, menuKeys, ownsMenu, rightClick, usePlaced } from '../ui/menus.jsx';
import { Name } from '../appearance/names.jsx';
import { RoleMark } from '../people.jsx';
import { Poll } from './polls.jsx';
import { LOCKED } from '../private/private.js';
import { Sheet } from '../ui/sheet.jsx';
import { createPress } from '../core/touch.js';
import { focusBox } from '../core/focus.js';
import { BookmarkIcon, MenuIcon, SmileyIcon, TimerIcon } from '../ui/icons.jsx';
import { Videos } from './youtube.jsx';
import { ForwardedLabel } from './msglinks.jsx';
import { Games } from './steam.jsx';
import { EventCards } from './denevents.jsx';
import { EditorList, Quoted, SmallProblem, joinNames, name } from './messageparts.jsx';

// FOLD is how tall a message's text shows before it folds, in px: about 16
// lines. Taller text, such as a pasted log or a wall of blank lines, shows
// its top under a fade, and opens on request. The den keeps no limit on
// lines: it can't read a DM, and a hostile sender wouldn't keep one.
const FOLD = 400;

export function DayDivider({ time }) {
    return <div class="divider my-1 cursor-default select-none text-xs text-base-content/60">{new Date(time).toLocaleDateString(undefined, { dateStyle: 'medium' })}</div>;
}

// NewDivider is the New line, over the first message unread as its pane
// opened.
export function NewDivider() {
    return <div class="divider divider-error my-0 cursor-default select-none text-xs text-error" data-new-line>New</div>;
}

// HiddenRun is the line a run of blocked members' messages shows as, with
// Show, which brings them back until the channel is left.
export function HiddenRun({ run, onShow }) {
    return (
        <div class="mt-1 flex cursor-default select-none items-center gap-2 px-2 text-xs text-base-content/60" data-hidden-run
            data-uid={run[0].id} data-uids={run.map((m) => m.id).join(' ')}>
            <span>{hiddenWords(run.length)}</span>
            <button type="button" class="link link-primary relative inline-flex min-h-6 items-center touch-room" aria-label={`Show ${hiddenWords(run.length)}`} onClick={onShow}>Show</button>
        </div>
    );
}

export function clock(ms) {
    // A 12-hour clock without its leading zero, as 6:09 PM; a 24-hour
    // locale keeps its two digits by itself.
    return new Date(ms).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}

// MessageRow is a message in the list, with its ⋯ menu of what the member
// may do with it: link is the link to it, for Copy message link, and note
// a word on what was just done with it, as Forward's; repliedHidden says a
// blocked member sent the message it replies to. A finger's long press
// opens the menu in the ⋯'s place, which a touch screen has none of, and on the phone layout, narrow, it's a sheet;
// a mouse's right click opens it at the pointer, menuAt. compact
// is a run's later message, under its first's name; line is Compact's row,
// each a line of its own. children go under its files, as
// Appearance's preview puts its photo. In a pane, uid names the row among
// every den's, and in a conversation den is its den. pending is a message
// still on its way, drawn as it will be but dimmed, with nothing to do to
// it and no cover of a link's, which its den hasn't taken yet.
export function MessageRow({ uid, den, m, pending = false, compact, line, marks = false, author, replied, repliedAuthor, repliedHidden = false, me, highlighted, editing, canReply, canEdit, canShare = false, canForward = false, canSave = false, canDelete, link, note = '', menuOpen, menuAt, narrow, touch, editorNames, canReact, canRemoveReactions, nameOf, onReact, onReactPick, onRemoveReactions, onUpdated, onPolled, onMenu, onReply, onEdit, onEditors, onForward, onSave, onEditDone, onDelete, onJump, onView, onProfile, onToggle, denID, channelID, children }) {
    const [error, setError] = useState('');
    // copied says for a moment what the member just copied.
    const [copied, setCopied] = useState('');
    const copiedTimer = useRef(null);
    const opening = useRef(onMenu);
    opening.current = onMenu;
    const press = useRef(null);
    press.current ||= createPress({ onLong: () => opening.current(true) });
    useEffect(() => () => {
        clearTimeout(copiedTimer.current);
        press.current.cancel();
    }, []);
    async function copy(what, done) {
        setError('');
        try {
            await copyText(what);
        } catch (e) {
            setError(e.message);
            return;
        }
        setCopied(done);
        clearTimeout(copiedTimer.current);
        copiedTimer.current = setTimeout(() => setCopied(''), 1500);
    }
    // Add reaction opens the picker beside the ⋯ it was picked from, or as
    // a sheet.
    const actions = pending ? [] : [
        canReply && { key: 'reply', label: 'Reply', icon: 'reply', run: onReply },
        canForward && { key: 'forward', label: 'Forward', icon: 'forward', run: onForward },
        canSave && { key: 'save', label: 'Save to collection', icon: 'bookmark', run: (from) => onSave(from) },
        canReact && { key: 'react', label: 'Add reaction', icon: 'react', run: (from) => onReactPick(from) },
        canEdit && { key: 'edit', label: 'Edit', icon: 'edit', run: onEdit },
        canShare && { key: 'editors', label: 'Let others edit', icon: 'people', run: onEditors },
        !m.locked && m.text.trim() && { key: 'copy', label: 'Copy text', icon: 'copy', run: () => copy(m.text, 'Text copied') },
        link && { key: 'link', label: 'Copy message link', icon: 'link', run: () => copy(link, 'Link copied') },
        canRemoveReactions && { key: 'unreact', label: 'Remove reactions', icon: 'unreact', run: onRemoveReactions },
        canDelete && { key: 'delete', label: 'Delete', icon: 'delete', run: onDelete, danger: true },
    ].filter(Boolean);
    const { chips } = useChips(m, me.id);
    async function tick(n, checked, text) {
        setError('');
        try {
            onUpdated(await api.post(`/api/dens/${denID}/messages/${m.id}/tasks/${n}?channel=${channelID}`, { checked, text, shown: m.shown }));
        } catch (e) {
            // A list that changed meanwhile shows as it is now.
            if (e.status === 409 && e.data?.message) onUpdated(e.data.message);
            else setError(e.message);
            throw e;
        }
    }
    // The long press takes the place of the browser's own selection and
    // menu on a message, and a click it's followed by goes nowhere.
    const pressing = touch && !editing && actions.length > 0;
    const presses = pressing ? {
        onPointerDown: (e) => press.current.down(e),
        onPointerMove: (e) => press.current.move(e),
        onPointerUp: () => press.current.up(),
        onPointerCancel: () => press.current.cancel(),
        onContextMenu: (e) => e.preventDefault(),
    } : !touch && !editing && actions.length > 0 ? {
        onContextMenu: (e) => {
            if (!ownsMenu(e.target, getSelection(), e.currentTarget)) return;
            e.preventDefault();
            onMenu(true, narrow ? null : rightClick(e, e.currentTarget));
        },
    } : {};
    // Staff's mark, where the member shows them, centers on the name,
    // whose box keeps the line's baseline.
    const authorName = (
        <span class="flex items-center gap-1">
            <button type="button" class="font-semibold hover:underline" onClick={(e) => author && onProfile(author, e.currentTarget)}><Name member={author} /></button>
            {marks && <RoleMark role={author?.role} />}
        </span>
    );
    // In Compact, each message is a line of its time, its author's name and
    // its text: the name floats at the text's start, so the text
    // wraps under it, and the rest goes below, from the name's start.
    const lead = line ? (
        <span class="float-left mr-2 flex items-baseline gap-1">
            {authorName}
            {m.expires_at ? <Disappears at={m.expires_at} /> : null}
        </span>
    ) : null;
    let body = lead;
    if (m.locked) {
        body = <div>{lead}<p class="cursor-default select-none text-sm italic text-base-content/60">{LOCKED[m.locked] || LOCKED.broken}</p></div>;
    } else if (editing) {
        body = (
            <>
                {lead}
                <div class={line ? 'clear-both' : ''}>
                    <EditBox m={m} denID={denID} channelID={channelID} touch={touch} onDone={onEditDone} />
                </div>
            </>
        );
    } else if (m.text.trim() || m.edited_at) {
        body = (
            <Fold onToggle={onToggle}>
                {/* A quote beside the name starts past it, its bar too. */}
                <div class={`wrap-break-word ${line ? '[&_blockquote]:flow-root' : ''}`}>
                    {lead}
                    {m.text.trim() && <Markdown text={m.text} me={me} everyone={m.everyone} onTask={canEdit ? tick : undefined} big />}
                    {m.edited_at ? <span class="cursor-default select-none text-xs text-base-content/60" title={new Date(m.edited_at).toLocaleString()}> (edited)</span> : null}
                    {editorNames.length > 0 && (
                        <span class="cursor-default select-none text-xs text-base-content/60" title={`${joinNames(editorNames)} can edit this too`}> (shared)</span>
                    )}
                </div>
            </Fold>
        );
    }
    const below = (
        <>
            {m.poll && !m.locked && !editing && <Poll m={m} me={me} denID={denID} nameOf={nameOf} onPolled={onPolled} />}
            {m.attachments?.length > 0 && <Attachments denID={denID} at={placeOf(m)} files={m.attachments} onOpen={onView} />}
            {children}
            {!m.locked && !editing && !pending && m.text && <Videos text={m.text} />}
            {!m.locked && !editing && !pending && m.text && <Games text={m.text} />}
            {!m.locked && !editing && !pending && m.text && <EventCards text={m.text} />}
            <Reactions m={m} me={me} nameOf={nameOf} canReact={canReact} onToggle={(c, on) => onReact(reactionOf(c), on)} onAdd={onReactPick} />
            {error && <StatusText kind="error" role="alert">{error}</StatusText>}
        </>
    );
    // Its pictures, and that of the message it replies to, play under the
    // pointer.
    return (
        <HoverRow
            data-id={m.id}
            data-uid={uid || undefined}
            data-den={den || undefined}
            data-line={line ? '' : undefined}
            data-pending={pending ? '' : undefined}
            class={`group relative rounded px-2 ${line ? 'py-0.5' : compact ? 'py-0' : 'mt-2 py-0.5'} ${highlighted ? 'bg-warning/20' : menuOpen ? 'bg-row' : 'hover:bg-row'} ${pressing ? 'select-none' : ''} ${pending ? 'opacity-60' : ''}`}
            {...presses}
            onClickCapture={(e) => {
                if (!press.current.click()) return;
                e.preventDefault();
                e.stopPropagation();
            }}
        >
            {/* In Compact the quote sits over the name, past the time. */}
            {m.reply_to && replied && repliedHidden && (
                <button type="button" class={`flex w-fit items-center gap-1 text-left text-xs italic text-base-content/60 hover:text-base-content ${line ? 'pl-14' : 'pl-2'}`}
                    data-quote data-quote-hidden onClick={() => onJump(m.reply_to)}>
                    <Spine />
                    Hidden message
                </button>
            )}
            {m.reply_to && replied && !repliedHidden && (
                <button type="button" class={`flex w-fit min-w-0 max-w-full items-center gap-1 text-left text-xs text-base-content/60 hover:text-base-content ${line ? 'pl-14' : 'pl-2'}`}
                    data-quote onClick={() => onJump(m.reply_to)}>
                    <Spine />
                    {!line && <Avatar member={repliedAuthor} size="sm" />}
                    <Name member={repliedAuthor} class="shrink-0 font-medium" />
                    <span class="truncate"><Quoted text={replied.text} locked={replied.locked} me={me} /></span>
                </button>
            )}
            {(m.reply_to || m.reply_ref) && !replied && (
                <div class={`flex items-center gap-1 text-xs italic text-base-content/60 ${line ? 'pl-14' : 'pl-2'}`}>
                    <Spine />
                    The original message was deleted.
                </div>
            )}
            <div class={`flex ${line ? 'gap-2' : 'gap-3'}`}>
                {line ? (
                    <span class="w-14 shrink-0 cursor-default select-none whitespace-nowrap text-xs leading-6 tabular-nums text-base-content/60"
                        title={new Date(m.created_at).toLocaleString()}>
                        {clock(m.created_at)}
                    </span>
                ) : (
                    <div class="relative w-9 shrink-0">
                        {compact ? (
                            // Out of the flow, so the time never makes a row taller.
                            // A touch screen has it in the long press's sheet.
                            <span class="invisible absolute -inset-x-1 top-1 cursor-default select-none whitespace-nowrap text-center text-[10px] text-base-content/60 group-hover:visible pointer-coarse:hidden">
                                {clock(m.created_at)}
                            </span>
                        ) : (
                            <button type="button" class="mt-0.5 rounded-full" onClick={(e) => author && onProfile(author, e.currentTarget)} aria-label={`${name(author)}'s profile`}>
                                <Avatar member={author} />
                            </button>
                        )}
                    </div>
                )}
                <div class="min-w-0 flex-1">
                    {!line && !compact && (
                        <div class="flex items-baseline gap-2">
                            {authorName}
                            <span class="text-xs text-base-content/60" title={new Date(m.created_at).toLocaleString()}>{clock(m.created_at)}</span>
                            {m.expires_at ? <Disappears at={m.expires_at} /> : null}
                        </div>
                    )}
                    {m.forwarded && !m.locked && (
                        <p class={`flex flex-wrap cursor-default select-none items-center gap-1 text-xs italic text-base-content/60 ${line ? 'clear-both' : ''}`} data-forwarded>
                            <MenuIcon name="forward" size="h-3 w-3 shrink-0" />
                            <ForwardedLabel source={m.forward_source} />
                        </p>
                    )}
                    {body}
                    {line ? <div class="clear-both">{below}</div> : below}
                </div>
            </div>
            {!editing && actions.length > 0 && (
                <MessageMenu open={menuOpen} at={menuAt} narrow={narrow} onOpen={onMenu} actions={actions} copied={copied || note} onReact={canReact ? onReactPick : null}
                    onReply={canReply ? onReply : null} onSave={canSave ? onSave : null} onEdit={canEdit && m.author_id === me.id ? onEdit : null} />
            )}
            {!editing && menuOpen && narrow && actions.length > 0 && (
                <Sheet label="Message actions" title={<MessageHeading m={m} author={author} editorNames={editorNames} />} onClose={() => onMenu(false)}>
                    {canReact && (
                        <QuickReactions denID={denID} chips={chips}
                            onReact={(item, on) => {
                                onMenu(false);
                                onReact(item, on);
                            }}
                            onMore={() => {
                                onMenu(false);
                                onReactPick(null);
                            }} />
                    )}
                    <SheetItems items={actions.filter((a) => a.key !== 'react')} picked={() => onMenu(false)} />
                </Sheet>
            )}
        </HoverRow>
    );
}

// ReactingPicker opens the picker to react to a message, and hands what's
// picked on with the message's chips, which say whether it has room for
// another emoji.
export function ReactingPicker({ m, me, anchor, sheet, onPick, onClose }) {
    const { chips } = useChips(m, me.id);
    return <ReactionPicker anchor={anchor} sheet={sheet} onPick={(item) => onPick(item, chips)} onClose={onClose} />;
}

// MessageHeading heads a message's sheet with what a hover shows of it
// elsewhere: its author and time in full, when it was edited, and who
// else can edit it.
function MessageHeading({ m, author, editorNames }) {
    return (
        <>
            <p class="truncate"><span class="font-semibold">{name(author)}</span> <span class="text-base-content/60">{dayTime(m.created_at)}</span></p>
            {m.edited_at ? <p class="text-xs text-base-content/60">Edited {dayTime(m.edited_at)}</p> : null}
            {m.expires_at ? <p class="text-xs text-base-content/60">Disappears {dayTime(m.expires_at)}</p> : null}
            {editorNames.length > 0 && <p class="text-xs text-base-content/60">{joinNames(editorNames)} can edit this too</p>}
        </>
    );
}

// Disappears marks a message that disappears, and says when.
function Disappears({ at }) {
    const when = `Disappears ${new Date(at).toLocaleString()}`;
    return (
        <span class="self-center text-base-content/50" role="img" title={when} aria-label={when} data-disappears>
            <TimerIcon size="h-3 w-3" />
        </span>
    );
}

// MessageMenu is a message's hover bar, which shows on hover or focus, for
// a mouse and the keyboard: react, Reply, Edit on the member's own,
// then ⋯, the menu of what the member may do with the message, which
// a touch screen's long press opens without it, and a right click
// at the pointer, at. Under the ⋯, the menu opens toward whichever side of
// the list has room for it. Arrow keys move through it, and Escape, Tab or
// a press elsewhere closes it. On the phone layout, narrow, the ⋯ opens the
// message's sheet instead. copied says what the member just copied.
function MessageMenu({ open, at, narrow, onOpen, actions, copied, onReact, onReply, onSave, onEdit }) {
    const box = useRef(null);
    const button = useRef(null);
    const list = useRef(null);
    const [up, setUp] = useState(false);
    const dropdown = open && !narrow;
    usePlaced(dropdown ? at : null, list);
    useLayoutEffect(() => {
        if (!dropdown || !list.current) return;
        const view = box.current.closest('[data-scroller]')?.getBoundingClientRect();
        const at = box.current.getBoundingClientRect();
        const below = view ? view.bottom - at.bottom : Infinity;
        setUp(below < list.current.offsetHeight + 8 && at.top - view.top > below);
    }, [dropdown]);
    useEffect(() => {
        if (!dropdown) return undefined;
        list.current?.querySelector('[role="menuitem"]')?.focus();
        const away = (e) => !box.current?.contains(e.target) && onOpen(false);
        document.addEventListener('pointerdown', away);
        return () => document.removeEventListener('pointerdown', away);
    }, [dropdown]);
    function toggle() {
        onOpen(!open);
    }
    // close gives the focus back to the ⋯, unless what was picked takes
    // it, and hands what was picked the ⋯, beside which Add reaction opens
    // its picker.
    function close() {
        onOpen(false);
        button.current?.focus();
        return button.current;
    }
    const hidden = 'pointer-events-none opacity-0 group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:opacity-100';
    const tool = 'btn btn-ghost btn-xs btn-square h-7 w-7';
    // An open menu stands over the rows below it, and their bar. A touch
    // screen has none of the bar: its long press opens the sheet.
    return (
        <div ref={box} class={`absolute -top-4 right-2 flex items-center gap-1 ${dropdown ? 'z-20' : 'z-10'} ${dropdown || copied ? '' : hidden}`}>
            {copied && <span role="status" class="cursor-default select-none rounded bg-base-100 px-1.5 py-0.5 text-xs shadow">{copied}</span>}
            <div class="flex items-center rounded-box border border-base-content/10 bg-base-100 p-0.5 shadow pointer-coarse:hidden" data-message-bar>
                {onReact && (
                    <button type="button" class={tool} aria-label="Add a reaction" title="Add a reaction" data-react-button onClick={(e) => onReact(e.currentTarget)}>
                        <SmileyIcon size="h-4 w-4" />
                    </button>
                )}
                {onReply && (
                    <button type="button" class={tool} aria-label="Reply" title="Reply" data-reply-button onClick={onReply}>
                        <MenuIcon name="reply" />
                    </button>
                )}
                {onSave && (
                    <button type="button" class={tool} aria-label="Save to collection" title="Save to collection" data-save-button onClick={(e) => onSave(e.currentTarget)}>
                        <BookmarkIcon />
                    </button>
                )}
                {onEdit && (
                    <button type="button" class={tool} aria-label="Edit" title="Edit" data-edit-button onClick={onEdit}>
                        <MenuIcon name="edit" />
                    </button>
                )}
                <button ref={button} type="button" class={tool}
                    aria-label="Message actions" title="More" aria-haspopup="menu" aria-expanded={open} onClick={toggle}
                    onKeyDown={(e) => {
                        if (e.key !== 'ArrowDown' || open) return;
                        e.preventDefault();
                        toggle();
                    }}>
                    ⋯
                </button>
            </div>
            {dropdown && (
                <ul ref={list} role="menu" aria-label="Message actions" onKeyDown={(e) => menuKeys(e, list.current, close, () => onOpen(false))}
                    class={`${MENU} absolute z-20 w-48 ${at ? 'left-0 top-0' : up ? 'right-0 bottom-full mb-1' : 'right-0 top-full mt-1'}`}>
                    <MenuItems items={actions} picked={close} />
                </ul>
            )}
        </div>
    );
}

// DeleteDialog asks before a message is deleted, which is for everyone and
// for good, with its files. Staff deleting another member's message
// see whose it is. Delete has the focus as it opens.
export function DeleteDialog({ denID, m, author, me, onClose }) {
    const act = useAction();
    const confirm = useRef(null);
    useEffect(() => confirm.current?.focus(), []);
    const files = m.attachments?.length ? ', with its files' : '';
    const whose = m.author_id === me.id ? '' : author ? `This is @${author.username}'s message. ` : "This is another member's message. ";
    function remove() {
        act.run(async () => {
            await api.del(`/api/dens/${denID}/messages/${m.id}`);
            onClose();
        });
    }
    return (
        <Dialog title="Delete this message?" onClose={onClose}>
            <HoverRow class="flex min-w-0 cursor-default select-none items-center gap-2 rounded-box border border-base-300 p-2 text-sm">
                <Avatar member={author} size="sm" />
                <span class="shrink-0 font-medium">{name(author)}</span>
                <span class="min-w-0 truncate text-base-content/70"><Quoted text={m.text} locked={m.locked} me={me} /></span>
            </HoverRow>
            <p class="text-sm">{whose}It goes for everyone{files}, and can't be brought back.</p>
            <ErrorText message={act.error} />
            <Actions>
                <button ref={confirm} type="button" class={buttonClass('danger', 'sm', true)} disabled={act.busy} onClick={remove}>
                    {act.busy && <span class="loading loading-spinner loading-sm"></span>}
                    Delete
                </button>
                <Button kind="quiet" onClick={onClose}>Cancel</Button>
            </Actions>
        </Dialog>
    );
}

// Fold holds a message's text to FOLD px when it's taller, under a fade
// with Show more. The text is held from the first paint, so folding never
// moves the list; only the button comes after the text is measured, over
// the fade. onToggle hears that the member opened it or folded it back.
function Fold({ onToggle, children }) {
    const box = useRef(null);
    const content = useRef(null);
    const folding = useRef(false);
    const [over, setOver] = useState(false);
    const [open, setOpen] = useState(false);
    // Folding back from the end of a long message would leave the view far
    // below it, so the message comes back into view before the next frame,
    // its list scrolling alone, as a jump to a message does.
    useLayoutEffect(() => {
        if (!folding.current) return;
        folding.current = false;
        const el = box.current;
        const list = el?.closest('[data-scroller]');
        if (!list) return;
        const r = el.getBoundingClientRect();
        const view = list.getBoundingClientRect();
        if (r.top < view.top) list.scrollTop += r.top - view.top;
        else if (r.bottom > view.bottom) list.scrollTop += Math.min(r.bottom - view.bottom, r.top - view.top);
    }, [open]);
    useLayoutEffect(() => {
        const el = content.current;
        const measure = () => setOver(el.offsetHeight > FOLD);
        measure();
        if (typeof ResizeObserver === 'undefined') return undefined;
        // An edit or a narrower window can take the text over the line, or
        // back under it.
        const observer = new ResizeObserver(measure);
        observer.observe(el);
        return () => observer.disconnect();
    }, []);
    const folded = over && !open;
    return (
        <div ref={box} class="relative">
            <div class={`${open ? '' : 'max-h-100 overflow-hidden'} ${folded ? '[mask-image:linear-gradient(to_bottom,black_70%,transparent)]' : ''}`}>
                <div ref={content}>{children}</div>
            </div>
            {folded && (
                <button
                    type="button"
                    class={`${buttonClass('secondary', 'xs')} absolute bottom-1 left-0 shadow-sm`}
                    aria-expanded="false"
                    onClick={() => {
                        onToggle?.();
                        setOpen(true);
                    }}
                >
                    Show more
                </button>
            )}
            {over && open && (
                <button
                    type="button"
                    class={`${buttonClass('secondary', 'xs')} mt-1`}
                    aria-expanded="true"
                    onClick={() => {
                        onToggle?.();
                        folding.current = true;
                        setOpen(false);
                    }}
                >
                    Show less
                </button>
            )}
        </div>
    );
}

// Spine is the corner that joins a reply to the message it quotes.
function Spine() {
    return <span aria-hidden="true" class="ml-2 mt-1.5 h-2 w-5 shrink-0 self-start rounded-tl border-l-2 border-t-2 border-base-content/30"></span>;
}

// PendingRow is a message waiting to go, m as it will show once sent (see
// asSent), drawn as its row will be, a run's later line or its first,
// Compact's line in Compact, but dimmed: as the den answers, only the
// dimness changes. Its files and a poll's choices show as their names,
// which the sent row draws in full. One that failed keeps its text, and
// says so with Retry, where it can still go, and Discard.
export function PendingRow({ p, m, me, author, compact, line, marks, repliedAuthor, editorNames = [], onToggle, onRetry, onDiscard, onJump, onProfile, denID }) {
    const none = () => {};
    return (
        <MessageRow m={m} pending me={me} author={author} compact={compact} line={line} marks={marks} replied={p.reply} repliedAuthor={repliedAuthor}
            editorNames={editorNames} nameOf={() => ''} onReact={none} onReactPick={none} onMenu={none} onJump={onJump} onProfile={onProfile} onToggle={onToggle}
            denID={denID}>
            {p.attachments?.length > 0 && (
                <ul class="text-xs text-base-content/70">
                    {p.attachments.map((f) => <li key={f.id} class="truncate">{f.name} · {formatSize(f.size)}</li>)}
                </ul>
            )}
            {p.poll && (
                <ul class="text-xs text-base-content/70" aria-label="Choices">
                    {p.poll.choices.map((c, i) => <li key={i} class="truncate">○ {c}</li>)}
                </ul>
            )}
            {p.failed ? (
                <div class="flex flex-wrap items-center gap-2 text-xs">
                    <span class="cursor-default select-none">Not sent</span>
                    <SmallProblem>{p.error}</SmallProblem>
                    {onRetry && <Button kind="quiet" size="xs" onClick={onRetry}>Retry</Button>}
                    <Button kind="danger" size="xs" onClick={onDiscard}>Discard</Button>
                </div>
            ) : <span class="sr-only">Sending…</span>}
        </MessageRow>
    );
}

// EditBox edits a message against the revision it started from. If the
// message changed meanwhile, it shows the newer text and keeps the draft.
// Under it, one row: Save, Cancel and the keys; who else may edit
// it is its ⋯'s. With a finger, touch, ↵ starts a line, and Save saves.
function EditBox({ m, denID, channelID, touch, onDone }) {
    const [text, setText] = useState(m.text);
    const [base, setBase] = useState(m);
    const [conflict, setConflict] = useState(null);
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);
    // The box takes the focus with the caret at the end, however the edit
    // started: ↑ in the composer, or Edit in the message's menu.
    const box = useRef(null);
    useEffect(() => {
        const el = box.current;
        el?.focus();
        el?.setSelectionRange(el.value.length, el.value.length);
    }, []);
    // done ends the edit, saved or cancelled, and hands the focus it held
    // to the message box, where that raises no keyboard: one the member
    // put elsewhere while a save was out stays there.
    const self = useRef(null);
    function done() {
        const at = document.activeElement;
        const held = !at || at === document.body || !!self.current?.contains(at);
        onDone();
        if (held) focusBox();
    }
    async function save() {
        if (text === base.text) return done();
        setBusy(true);
        setError('');
        try {
            await api.patch(`/api/dens/${denID}/messages/${m.id}?channel=${channelID}`, { revision: base.revision, text, shown: base.shown });
            done();
        } catch (e) {
            if (e.status === 409 && e.data?.message) {
                setConflict(e.data.message);
                setBase(e.data.message);
            } else {
                setError(e.message);
            }
        } finally {
            setBusy(false);
        }
    }
    return (
        <div ref={self} class="flex flex-col gap-1 py-1">
            {conflict && (
                <div class="rounded bg-warning/20 p-2 text-sm">
                    <p class="font-medium">This message changed while you were editing. It now reads:</p>
                    <Markdown text={conflict.text} />
                    <p class="text-xs">Your draft is below; saving replaces the newer text.</p>
                </div>
            )}
            <textarea
                ref={box}
                class="textarea focus-border w-full"
                rows={Math.min(8, text.split('\n').length + 1)}
                enterkeyhint={touch ? 'enter' : 'done'}
                value={text}
                onInput={(e) => setText(e.currentTarget.value)}
                onKeyDown={(e) => {
                    // The edit takes the key, so the press ends nothing else.
                    if (e.key === 'Escape') {
                        e.preventDefault();
                        done();
                    }
                    if (sends(e, touch)) {
                        e.preventDefault();
                        save();
                    }
                }}
            ></textarea>
            {error && <StatusText kind="error" role="alert">{error}</StatusText>}
            <Actions class="text-xs">
                <Button kind="primary" size="xs" class="pointer-coarse:btn-sm" onClick={save} disabled={busy}>Save</Button>
                <Button kind="quiet" size="xs" class="pointer-coarse:btn-sm" onClick={done}>Cancel</Button>
                {!touch && <span class="ml-auto cursor-default select-none text-base-content/60">Enter to save, Escape to cancel</span>}
            </Actions>
        </div>
    );
}

// EditorsDialog picks who else may edit the member's own message and tick
// its boxes, from its ⋯: the message as it stands, its text
// unchanged, against the revision it opened at.
export function EditorsDialog({ denID, channelID, m, candidates, onClose }) {
    const [editors, setEditors] = useState(m.editors || []);
    const [base] = useState(m);
    const act = useAction();
    const was = base.editors || [];
    const changed = editors.length !== was.length || editors.some((id) => !was.includes(id));
    return (
        <Dialog title="Who else can edit this" onClose={onClose}>
            <form class="flex flex-col gap-3" onSubmit={(e) => {
                e.preventDefault();
                if (!changed) return onClose();
                act.run(async () => {
                    await api.patch(`/api/dens/${denID}/messages/${m.id}?channel=${channelID}`, { revision: base.revision, text: base.text, editors, shown: base.shown });
                    onClose();
                });
            }}>
                <p class="text-sm">They can edit it and tick its boxes, but not delete it.</p>
                <EditorList candidates={candidates} selected={editors} onChange={setEditors} />
                <ErrorText message={act.error} />
                <Actions>
                    <SubmitButton busy={act.busy}>Save</SubmitButton>
                    <Button kind="quiet" onClick={onClose}>Cancel</Button>
                </Actions>
            </form>
        </Dialog>
    );
}

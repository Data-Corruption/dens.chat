// The message box: its text, which grows with it, its files as chips, a
// reply, a poll, who else may edit, the emoji picker and what completes at
// the caret, and the guide to writing.

import { useContext, useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { passwordGone, soft } from '../core/focus.js';
import { runPageKey } from '../core/keys.js';
import { Button, DocsLink, Tip } from '../ui/components.jsx';
import { mayHaveCopy, other, progressLabel, sentLabel } from '../private/compare.jsx';
import { EmojiContext } from './denemoji.jsx';
import { changeDraft, draftKey, sendAs, useDraft } from './drafts.js';
import {
    completeChannel, completeEmoji, completeMention, completionAt, denKey, emojiList, inTone, loadEmoji, noteSent, noteUses, skinTone, unicodeKey,
} from './emoji.js';
import { Completions, EmojiPicker } from './emoji.jsx';
import { MAX_ATTACHMENTS, Thumb, formatSize, isImageFile, thumbURL } from './files.jsx';
import { Markdown, sends } from './markdown.jsx';
import { Dialog } from '../manage.jsx';
import { COMPOSER_KEYS, KeyTable } from '../ui/shortcuts.jsx';
import { openShortcuts } from '../ui/dialogs.js';
import { MENU, menuKeys } from '../ui/menus.jsx';
import { draftProblem, newDraft, pollRequest } from './polls.js';
import { PollEditor } from './polls.jsx';
import { Sheet, SheetRow } from '../ui/sheet.jsx';
import { MenuIcon, PlusIcon, SmileyIcon, StatusIcon } from '../ui/icons.jsx';
import { EditorList, Quoted, SmallProblem, joinNames, name } from './messageparts.jsx';

const MAX_TEXT = 4000;

// typingLine says who is typing, by display name.
export function typingLine(names) {
    if (names.length === 0) return '';
    if (names.length === 1) return `${names[0]} is typing…`;
    if (names.length === 2) return `${names[0]} and ${names[1]} are typing…`;
    if (names.length === 3) return `${names[0]}, ${names[1]} and ${names[2]} are typing…`;
    return 'Several people are typing…';
}

// Typing notices go out at most this often while someone types; the den
// shows them for a little longer than that.
const TYPING_EVERY = 3000;

// The message box is a line tall at least, 48 pixels, which with the room
// under its island stands level with the member's panel beside it, at the
// foot of the channel list.
const BOX_LEAST = 48;
// The box's padding, leaving room for the + and the emoji button, and its
// text, which the copy it's measured by shares.
const BOX_TEXT = 'py-3 pl-11 pr-10 text-sm/[1.5]';

/** pageOf is how far PageUp and PageDown move a list of height, in
    pixels: most of it, so the lines at its edge stay in view, as a
    browser scrolls for the keys with the focus on the list */
export function pageOf(height) {
    return Math.max(1, Math.round(height * 0.875));
}

/** boxHeight is the message box's height: its text's, from a line's up to
    half of the room its pane has, past which it scrolls */
export function boxHeight(text, room, least = BOX_LEAST) {
    return Math.max(least, Math.min(Math.ceil(text), Math.floor(room / 2)));
}

// Composer writes a message: its text, its files, a reply and who else may
// edit it. A smiley in the box's corner opens the emoji picker,
// and typing a colon and two characters, or in a channel an @, where a
// name or a mention may start, lists what completes it: mentionable are
// the members a mention may name, none in a DM, and with everyone, staff's
// @everyone first. With polls, the + makes the message a poll,
// whose question is its text. With onText, the text is held outside
// (text), as with onPoll the poll being written (poll) and with onSharing
// whether other editors are being picked (sharing), and onSend returning
// false keeps what the box holds. place names the draft the box shows,
// where it shows one, which may change under a box that stays.
export function Composer({ denID, limits, placeholder, replyTo, replyAuthor, typing, files, candidates, mentionable, everyone, channels = null, channelLink, polls, shares = true, editors, onEditors, onAddFiles, onRemoveFile, canSpoil, onSpoiler, onCompare, onCancelReply, onSend, onEditLast, onTyping, narrow, touch, place, text: heldText = '', onText, poll: heldPoll = null, onPoll, sharing: heldSharing = false, onSharing }) {
    const [ownText, setOwnText] = useState('');
    const text = onText ? heldText : ownText;
    const setText = onText || setOwnText;
    // poll is the poll being written, which goes without files or other
    // editors, and problem what kept it from going.
    const [ownPoll, setOwnPoll] = useState(null);
    const poll = onPoll ? heldPoll : ownPoll;
    const setPoll = onPoll || setOwnPoll;
    const [problem, setProblem] = useState('');
    const emoji = useContext(EmojiContext);
    const den = emoji?.on ? emoji.list : [];
    // picking says the emoji picker is open; completing is what the caret
    // completes, with what it offers and the one marked, and dismissed the
    // text Escape closed it on, which stays closed until the text changes.
    const [picking, setPicking] = useState(false);
    const [completing, setCompleting] = useState(null);
    const dismissed = useRef(null);
    // picked counts the emoji put in by the picker and completion since the
    // last message went, which count as they go in, not again as it goes.
    const picked = useRef(new Map());
    // caret is where the caret goes once the text that put it there shows,
    // a draft's text coming back among it, after which the member goes on
    // writing; and refocus has the box take the focus back once the
    // picker's sheet, which gives it back to its opener, has closed.
    const caret = useRef(text ? text.length : null);
    const refocus = useRef(false);
    const [ownSharing, setOwnSharing] = useState(false);
    const sharing = onSharing ? heldSharing : ownSharing;
    const setSharing = onSharing || setOwnSharing;
    // The + menu, and the guide to writing a message.
    const [adding, setAdding] = useState(false);
    const [guide, setGuide] = useState(false);
    useEffect(() => {
        if (!picking || narrow) return undefined;
        const away = (e) => {
            if (!e.target.closest?.('[data-emoji-picker]') && !e.target.closest?.('[data-emoji-button]')) setPicking(false);
        };
        const escape = (e) => {
            if (e.key !== 'Escape' || e.defaultPrevented) return;
            e.preventDefault();
            setPicking(false);
            box.current?.focus();
        };
        document.addEventListener('pointerdown', away);
        document.addEventListener('keydown', escape);
        return () => {
            document.removeEventListener('pointerdown', away);
            document.removeEventListener('keydown', escape);
        };
    }, [picking, narrow]);
    useEffect(() => {
        if (!adding || narrow) return undefined;
        const away = (e) => {
            if (!e.target.closest?.('[data-compose-menu]')) setAdding(false);
        };
        const escape = (e) => {
            if (e.key !== 'Escape' || e.defaultPrevented) return;
            e.preventDefault();
            setAdding(false);
        };
        document.addEventListener('pointerdown', away);
        document.addEventListener('keydown', escape);
        return () => {
            document.removeEventListener('pointerdown', away);
            document.removeEventListener('keydown', escape);
        };
    }, [adding, narrow]);
    const box = useRef(null);
    const bar = useRef(null);
    const mirror = useRef(null);
    const picker = useRef(null);
    const plus = useRef(null);
    const addList = useRef(null);
    useEffect(() => {
        if (adding && !narrow) addList.current?.querySelector('[role="menuitem"]:not(:disabled)')?.focus();
    }, [adding, narrow]);
    const lastTyping = useRef(0);
    // The box takes the focus without scrolling to it: on the phone layout
    // the row of panes is sliding to the channel as it opens, which Firefox
    // stops short at a focus that scrolls. A dialog opened meanwhile, as
    // the switcher, keeps it. Where the focus would raise a keyboard on
    // the screen, the box waits for a tap, but for a reply chosen now: not
    // one its draft kept, as the box is made or shows another place's. A
    // password's field gone from under the member, as the page opened or
    // moved while they typed in it, leaves the focus on nothing: the rest
    // of the password is no message's.
    const shown = useRef(null);
    useEffect(() => {
        const chosen = !!replyTo && shown.current === place;
        if (soft(window) && !chosen) return;
        if (passwordGone()) return;
        if (!document.activeElement?.closest?.('[role="dialog"]')) box.current?.focus({ preventScroll: true });
    }, [replyTo]);
    useEffect(() => {
        shown.current = place;
    });
    // The box grows with its text up to half of its pane's room: the pane's
    // height, or less of it where a phone's keyboard covers the rest.
    useLayoutEffect(() => {
        const el = box.current;
        const copy = mirror.current;
        if (!el || !copy) return undefined;
        const pane = el.closest('[data-message-pane]') || bar.current?.parentElement;
        const viewport = window.visualViewport;
        const fit = () => {
            const room = Math.min(pane?.clientHeight || Infinity, viewport?.height || window.innerHeight);
            el.style.height = `${boxHeight(copy.offsetHeight, room)}px`;
        };
        fit();
        if (typeof ResizeObserver === 'undefined') return undefined;
        // The copy's height changes with the text and with the width it
        // wraps in.
        const watch = new ResizeObserver(fit);
        watch.observe(copy);
        if (pane) watch.observe(pane);
        viewport?.addEventListener('resize', fit);
        return () => {
            watch.disconnect();
            viewport?.removeEventListener('resize', fit);
        };
    }, []);
    // Files added however they came, dropped, pasted or picked, leave the
    // box ready for Enter, but where the focus would raise a keyboard on
    // the screen: a share landing in the place shown, the phone's Attach
    // files and a draft that kept some are no tap on the box.
    const fileCount = useRef(files.length);
    useEffect(() => {
        if (files.length > fileCount.current && !soft(window)) box.current?.focus();
        fileCount.current = files.length;
    }, [files.length]);
    const length = [...text].length;
    const uploading = files.some((f) => (!f.result && !f.error) || f.switching);
    const failed = files.some((f) => f.error);
    const something = !!text.trim() || files.length > 0;
    // unsent says the box holds something beside its text, which Esc and
    // End leave alone.
    const unsent = files.length > 0 || !!poll || !!replyTo;
    function submit() {
        if (!something || length > MAX_TEXT || uploading || failed) return;
        const held = poll && draftProblem(poll, text);
        if (held) {
            setProblem(held);
            return;
        }
        if (onSend(text, poll ? pollRequest(poll) : undefined) === false) return;
        setPoll(null);
        setProblem('');
        // The emoji it holds count toward the member's most used, once the
        // list knows Unicode's.
        const sent = text;
        const counted = picked.current;
        picked.current = new Map();
        const byName = emoji?.on ? emoji.byName : null;
        loadEmoji().then((l) => noteSent(sent, denID, byName, counted, Date.now(), l), () => {});
        setText('');
        setCompleting(null);
        setSharing(false);
        lastTyping.current = 0;
    }
    function input(value, at) {
        setText(value);
        complete(value, at);
        const now = Date.now();
        if (value.trim() && now - lastTyping.current > TYPING_EVERY) {
            lastTyping.current = now;
            onTyping();
        }
    }
    // complete finds what the caret at at completes in value, and what that
    // offers, which needs the list of Unicode's emoji for a name.
    function complete(value, at) {
        const found = at == null ? null : completionAt(value, at, mentionable, channels);
        if (!found || dismissed.current === value) {
            setCompleting(null);
            return;
        }
        dismissed.current = null;
        let items;
        if (found.kind === 'member') {
            items = completeMention(found.query, mentionable, everyone);
        } else if (found.kind === 'channel') {
            items = completeChannel(found.query, channels);
        } else {
            const l = emojiList();
            if (!l) loadEmoji().then(() => box.current && complete(box.current.value, box.current.selectionStart), () => {});
            items = completeEmoji(found.query, den, l);
        }
        setCompleting(items.length ? { ...found, items, index: 0 } : null);
    }
    // putIn puts an emoji or a mention in place of from to to in the text,
    // and the caret after it, keeping the box's focus.
    function putIn(from, to, what) {
        const value = text.slice(0, from) + what + text.slice(to);
        caret.current = from + what.length;
        setText(value);
        setCompleting(null);
        box.current?.focus();
    }
    // used counts a use of an emoji the picker or completion put in.
    function used(item) {
        const key = item.den ? denKey(denID, item.den.id) : unicodeKey(item.unicode.emoji);
        noteUses([key]);
        picked.current.set(key, (picked.current.get(key) || 0) + 1);
    }
    // completeWith puts in what a completion offers: a mention, a channel's
    // link or an emoji, and a space after it.
    function completeWith(item) {
        const c = completing;
        if (!c) return;
        const end = c.start + 1 + c.query.length;
        if (item.everyone) return putIn(c.start, end, '@everyone ');
        if (item.member) return putIn(c.start, end, `@${item.member.username} `);
        if (item.channel) return putIn(c.start, end, `${channelLink(item.channel.id)} `);
        used(item);
        putIn(c.start, end, `${item.den ? `:${item.den.name}:` : inTone(item.unicode, skinTone())} `);
    }
    // pickEmoji puts an emoji picked in the picker in at the caret.
    function pickEmoji(item, what) {
        used(item);
        const el = box.current;
        refocus.current = true;
        putIn(el ? el.selectionStart : text.length, el ? el.selectionEnd : text.length, what);
    }
    useLayoutEffect(() => {
        if (caret.current == null || !box.current) return;
        box.current.setSelectionRange(caret.current, caret.current);
        caret.current = null;
    }, [text]);
    useEffect(() => {
        if (picking || !refocus.current) return;
        refocus.current = false;
        box.current?.focus();
    }, [picking]);
    function attach() {
        setAdding(false);
        picker.current?.click();
    }
    function share() {
        setAdding(false);
        setSharing(true);
    }
    function startPoll() {
        setAdding(false);
        setPoll(newDraft());
        setProblem('');
        box.current?.focus();
    }
    function help() {
        setAdding(false);
        setGuide(true);
    }
    // The + menu's items: attaching, sharing the editing, a poll, and the
    // guide to writing, last.
    const adds = [
        { key: 'attach', label: 'Attach files', icon: 'attach', disabled: files.length >= MAX_ATTACHMENTS || !!poll, run: attach },
        shares && { key: 'share', label: 'Let others edit', icon: 'people', disabled: !!poll, on: editors.length > 0, run: share },
        polls && { key: 'poll', label: 'Poll', icon: 'poll', disabled: files.length > 0 || editors.length > 0 || !!poll, on: !!poll, run: startPoll },
        { key: 'help', label: 'Formatting help', icon: 'info', run: help },
    ].filter(Boolean);
    const typers = typingLine(typing.map((m) => m.display_name));
    return (
        // The box is an island at the pane's foot, on the page's own
        // background, so the messages end at its top edge.
        <div ref={bar} class="relative px-4 pb-3" data-composer>
            {/* Who's typing, how the files are doing and the length float just
                above the composer, so it never jumps as they come and go. The
                line is always here, empty or not, for screen readers. */}
            <div class="pointer-events-none absolute inset-x-4 bottom-full flex cursor-default select-none items-end justify-between gap-2 pb-0.5 text-xs text-base-content/60">
                {typers ? (
                    <span class="truncate rounded bg-base-100 px-1 font-medium text-base-content/70" aria-live="polite">{typers}</span>
                ) : uploading ? (
                    <span class="rounded bg-base-100 px-1" aria-live="polite">Uploading… the message sends once the files are up.</span>
                ) : failed ? (
                    <span class="inline-flex items-center gap-1 rounded bg-base-100 px-1 text-base-content" aria-live="polite">
                        <span class="text-error"><StatusIcon kind="error" size="h-3 w-3" /></span>
                        Remove the files that couldn't be sent to send the rest.
                    </span>
                ) : (
                    <span aria-live="polite"></span>
                )}
                {length > MAX_TEXT - 500 && <span class={`rounded bg-base-100 px-1 ${length > MAX_TEXT ? 'text-error' : ''}`}>{length} / {MAX_TEXT}</span>}
            </div>
            <div class="flex items-end gap-2">
                <input ref={picker} type="file" multiple class="hidden" onChange={(e) => {
                    onAddFiles(e.currentTarget.files);
                    e.currentTarget.value = '';
                }} />
                <div class="message-island relative min-w-0 flex-1 rounded-field bg-bar">
                    {/* What stands above the text, in the island with it, scrolls
                        within a cap on a touch screen, so its keyboard leaves the
                        list room. */}
                    <div class="pointer-coarse:max-h-[30vh] pointer-coarse:overflow-y-auto [&:not(:empty)]:px-3 [&:not(:empty)]:pt-2">
                        {replyTo && (
                            <div class="mb-1 flex cursor-default select-none items-center gap-2 text-xs text-base-content/70">
                                <span class="min-w-0 truncate">
                                    Replying to <span class="font-medium">{name(replyAuthor)}</span>: <Quoted text={replyTo.text} locked={replyTo.locked} />
                                </span>
                                <button type="button" class="btn btn-ghost btn-xs relative touch-room" onClick={onCancelReply} aria-label="Cancel reply">✕</button>
                            </div>
                        )}
                        {files.length > 0 && (
                            <ul class="mb-2 flex flex-wrap gap-2" aria-label="Files to send">
                                {files.map((f) => (
                                    <FileChip key={f.key} denID={denID} f={f} limits={limits} canSpoil={canSpoil} onSpoiler={(on) => onSpoiler(f.key, on)}
                                        onRemove={() => onRemoveFile(f.key)} onCompare={() => onCompare(f.key)} />
                                ))}
                            </ul>
                        )}
                        {poll && (
                            <PollEditor draft={poll} problem={problem} onRemove={() => setPoll(null)} onChange={(d) => {
                                setPoll(d);
                                setProblem('');
                            }} />
                        )}
                        {sharing ? (
                            <div class="mb-2 flex flex-col gap-1 rounded border border-base-300 p-2">
                                <div class="flex items-center justify-between gap-2 text-xs text-base-content/70">
                                    <span>Who else can edit this message? They can also tick its boxes: lines that start with [ ].</span>
                                    <button type="button" class="btn btn-ghost btn-xs relative touch-room" onClick={() => setSharing(false)}>Done</button>
                                </div>
                                <EditorList candidates={candidates} selected={editors} onChange={onEditors} />
                            </div>
                        ) : editors.length > 0 && (
                            <div class="mb-1 flex cursor-default select-none items-center gap-2 text-xs text-base-content/70">
                                <span class="min-w-0 truncate">{joinNames(editors.map((id) => name(candidates.find((c) => c.id === id))))} can edit this too</span>
                                <button type="button" class="btn btn-ghost btn-xs relative touch-room" onClick={() => setSharing(true)}>Change</button>
                            </div>
                        )}
                    </div>
                    {adding && !narrow && (
                        <ul ref={addList} role="menu" aria-label="Add to this message" class={`${MENU} absolute bottom-full left-0 z-20 mb-1 w-56`} data-compose-menu
                            onKeyDown={(e) => menuKeys(e, e.currentTarget, () => {
                                setAdding(false);
                                plus.current?.focus();
                            }, () => setAdding(false))}>
                            {adds.map((a) => (
                                <li key={a.key} role="none">
                                    <button type="button" role="menuitem" class={`pointer-coarse:min-h-11 ${a.on ? 'text-primary' : ''}`} disabled={a.disabled}
                                        data-menu-item={a.key} onClick={a.run}>
                                        <MenuIcon name={a.icon} />
                                        {a.label}
                                    </button>
                                </li>
                            ))}
                        </ul>
                    )}
                    {adding && narrow && (
                        <Sheet label="Add to this message" onClose={() => setAdding(false)}>
                            {adds.map((a) => (
                                <SheetRow key={a.key} item={a.key} disabled={a.disabled} onClick={a.run}>
                                    <MenuIcon name={a.icon} />
                                    <span class={a.on ? 'text-primary' : ''}>{a.label}</span>
                                </SheetRow>
                            ))}
                        </Sheet>
                    )}
                    {completing && (
                        <Completions items={completing.items} index={completing.index} tone={skinTone()} onPick={completeWith}
                            onIndex={(index) => setCompleting((c) => c && { ...c, index })} />
                    )}
                    {picking && (
                        <EmojiPicker emoji={emoji} sheet={narrow} onPick={pickEmoji} onClose={() => setPicking(false)} />
                    )}
                    {/* The text laid out as the box lays it out, wrapped lines
                        and all, out of sight, which the box takes its height
                        from without being measured itself; clipped, so a
                        long text scrolls nothing around it. */}
                    <div aria-hidden="true" class="pointer-events-none invisible absolute inset-x-0 top-0 h-0 overflow-hidden">
                        <div ref={mirror} class={`whitespace-pre-wrap break-words ${BOX_TEXT}`}>{text}{'\u200b'}</div>
                    </div>
                    <textarea
                        ref={box}
                        class={`block min-h-12 w-full resize-none bg-transparent outline-none ${BOX_TEXT}`}
                        rows={1}
                        data-message-box
                        data-unsent={unsent ? '' : undefined}
                        placeholder={poll ? 'Ask your question' : placeholder}
                        enterkeyhint={touch ? 'enter' : 'send'}
                        value={text}
                        onBlur={() => setCompleting(null)}
                        onClick={(e) => complete(e.currentTarget.value, e.currentTarget.selectionStart)}
                        onKeyUp={(e) => {
                            if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) complete(e.currentTarget.value, e.currentTarget.selectionStart);
                        }}
                        onPaste={(e) => {
                            if (e.clipboardData?.files?.length) {
                                e.preventDefault();
                                onAddFiles(e.clipboardData.files);
                            }
                        }}
                        onInput={(e) => input(e.currentTarget.value, e.currentTarget.selectionStart)}
                        onKeyDown={(e) => {
                            // An open completion takes the arrows, Enter and Tab,
                            // and Escape closes it until the text changes.
                            if (completing && !e.isComposing) {
                                const n = completing.items.length;
                                if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                                    e.preventDefault();
                                    const step = e.key === 'ArrowDown' ? 1 : -1;
                                    setCompleting((c) => c && { ...c, index: (c.index + step + n) % n });
                                    return;
                                }
                                if ((e.key === 'Enter' && !e.shiftKey) || e.key === 'Tab') {
                                    e.preventDefault();
                                    completeWith(completing.items[completing.index]);
                                    return;
                                }
                                if (e.key === 'Escape' && !e.defaultPrevented) {
                                    e.preventDefault();
                                    e.stopPropagation();
                                    dismissed.current = text;
                                    setCompleting(null);
                                    return;
                                }
                            }
                            const plain = !e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && !e.defaultPrevented && !e.isComposing;
                            if (sends(e, touch)) {
                                e.preventDefault();
                                submit();
                            } else if (e.key === 'Escape' && replyTo && !picking && !adding && !e.defaultPrevented) {
                                // The picker or the + menu, open, closes first.
                                e.preventDefault();
                                onCancelReply();
                            } else if (e.key === 'ArrowUp' && !text && !e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
                                e.preventDefault();
                                onEditLast();
                            } else if ((e.key === 'PageUp' || e.key === 'PageDown') && plain) {
                                // The list takes the key, as with the focus
                                // on it, and the caret stays where it is.
                                const list = e.currentTarget.closest('[data-message-pane]')?.querySelector('[data-scroller]');
                                if (!list) return;
                                e.preventDefault();
                                list.scrollBy({ top: (e.key === 'PageUp' ? -1 : 1) * pageOf(list.clientHeight), behavior: 'instant' });
                            } else if (e.key === 'End' && plain && !text && !unsent && !picking && !adding && runPageKey('escape')) {
                                // As Esc: with the box empty and nothing open.
                                e.preventDefault();
                            }
                        }}
                    ></textarea>
                    {/* The + and the emoji picker sit inside the box, by its last
                        line, at either end. */}
                    <button ref={plus} type="button" data-compose-menu
                        class={`absolute bottom-3 left-3 flex h-6 w-6 items-center justify-center rounded-full hover:text-base-content touch-room ${adding ? 'text-base-content' : 'text-base-content/50'}`}
                        aria-label="Add to this message" title="Add to this message" aria-haspopup="menu" aria-expanded={adding}
                        onClick={() => setAdding(!adding)}
                        onKeyDown={(e) => {
                            if (e.key !== 'ArrowDown' || adding) return;
                            e.preventDefault();
                            setAdding(true);
                        }}>
                        <PlusIcon size="h-5 w-5" />
                    </button>
                    <button type="button" data-emoji-button
                        class={`absolute bottom-3 right-3 flex h-6 w-6 items-center justify-center rounded-full hover:text-base-content touch-room ${picking ? 'text-base-content' : 'text-base-content/50'}`}
                        aria-label="Emoji" title="Emoji" aria-haspopup="dialog" aria-expanded={picking}
                        onClick={() => {
                            setCompleting(null);
                            setPicking(!picking);
                        }}>
                        <SmileyIcon size="h-5 w-5" />
                    </button>
                </div>
                {/* A touch screen's keyboard has no Shift, so ↵ starts a line
                    and this sends; pressing it leaves the keyboard up. */}
                {touch && something && (
                    <button type="button" class="btn btn-primary btn-square h-12 w-12" aria-label="Send"
                        disabled={length > MAX_TEXT || uploading || failed}
                        onPointerDown={(e) => e.preventDefault()} onMouseDown={(e) => e.preventDefault()} onClick={submit}>
                        <SendIcon />
                    </button>
                )}
            </div>
            {guide && <WritingGuide touch={touch} onClose={() => setGuide(false)} />}
        </div>
    );
}

// written is what of a draft the box draws itself.
const written = (d) => ({ text: d.text, poll: d.poll });

// DraftComposer is the box over a place's draft (drafts.js), by den and
// channel: its text and its poll are the draft's, drawn again here alone
// as they change, so a key pressed draws the box again and not the list
// above it. The rest of what it takes is Composer's.
export function DraftComposer({ den, channel, ...props }) {
    const { text, poll } = useDraft(den, channel, written);
    return <Composer {...props} place={draftKey(den, channel)} text={text} onText={(t) => changeDraft(den, channel, { text: t })} poll={poll} onPoll={(p) => changeDraft(den, channel, { poll: p })} />;
}

// SendIcon is a paper plane, flying right.
function SendIcon() {
    return (
        <svg viewBox="0 0 16 16" class="h-5 w-5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" aria-hidden="true">
            <path d="M2 2.5l12 5.5-12 5.5 2-5.5z" />
            <path d="M4 8h5" stroke-linecap="round" />
        </svg>
    );
}

// WritingGuide is what a member looks up while writing: the
// markdown subset, each example rendered as the list shows it, and the
// message box's keys, linking the rest of the page's, or on a touch screen
// how sending goes. The rest of writing a message is the guide's, linked
// at its foot.
function WritingGuide({ touch, onClose }) {
    return (
        <Dialog title="Formatting help" onClose={onClose}>
            <div class="flex flex-col gap-4 text-sm">
                <table class="table table-sm" aria-label="Formatting">
                    <tbody>
                        {GUIDE_FORMATS.map(([source, note]) => (
                            <tr key={source}>
                                <td class="whitespace-pre-wrap font-mono text-xs">{source}</td>
                                <td><Markdown text={source} />{note && <p class="text-xs text-base-content/60">{note}</p>}</td>
                            </tr>
                        ))}
                    </tbody>
                </table>
                {touch ? (
                    <p>The button beside the box sends, and ↵ starts a new line.</p>
                ) : (
                    <>
                        <KeyTable label="Keys" rows={COMPOSER_KEYS} />
                        <div>
                            <Button kind="secondary" data-all-shortcuts onClick={() => {
                                onClose();
                                openShortcuts();
                            }}>All keyboard shortcuts</Button>
                        </div>
                    </>
                )}
                <p><DocsLink page="usage/#writing-messages" label="More on writing messages" /></p>
            </div>
        </Dialog>
    );
}

const GUIDE_FORMATS = [
    ['**bold**', ''],
    ['*italic* or _italic_', ''],
    ['~~struck through~~', ''],
    ['||spoiler||', 'Hidden until the reader clicks it.'],
    ['`code`', ''],
    ['```\ncode on\nseveral lines\n```', ''],
    ['> a quote', 'A line that starts with >.'],
];

// MetadataRemoved marks a file whose metadata came out before it left this
// computer, and says what that can be on hover, focus or a tap.
function MetadataRemoved({ id }) {
    return (
        <Tip id={id} label="Metadata removed" trigger={
            <svg viewBox="0 0 16 16" class="h-3.5 w-3.5 text-success" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"
                stroke-linejoin="round" aria-hidden="true">
                <circle cx="8" cy="8" r="6.5" />
                <path d="M5.2 8.3l1.9 1.9 3.8-4.1" />
            </svg>
        }>
            Metadata was removed from this file. That can include where and when it was made, and the phone or camera that made it.
        </Tip>
    );
}

// spoilable is a file waiting to go that may go as a spoiler: a photo or a
// video.
export function spoilable(f) {
    const type = f.result?.type || f.file?.type || '';
    return type.startsWith('image/') || type.startsWith('video/');
}

/** chipLines is what a photo's or a video's chip offers from the moment
    it's added, so that neither comes and goes with a copy made in a
    moment: full, the version a press sends it as in place of the one it
    goes as, where the den takes its full size, and compare. Each is off
    while a press could do nothing: a switch under way, a file up with no
    copy, or no copy to compare yet. It's null for any other file. */
export function chipLines(f, limits) {
    const versions = f.result?.versions;
    if (f.error || !(versions || mayHaveCopy(f.file))) return null;
    const done = !!f.result;
    // Whether the den takes the full size is the local service's to say,
    // once it has the file; until then its size says.
    const fits = versions ? versions.full.fits : done || !limits?.file_size || f.size <= limits.file_size;
    // What it goes as: up, the version sent, or the one a switch is
    // sending; on its way up, the one asked for.
    let goes;
    if (!done) goes = f.wantsFull || f.send === 'full' ? 'full' : 'smaller';
    else if (f.switching && f.switchTo) goes = f.switchTo;
    else goes = versions ? versions.sent : 'full';
    const to = other(goes);
    // A press switches a file that's up, asks for the full size of one on
    // its way up, and takes that back while the service wasn't asked.
    const can = done ? !!versions && !f.switching : to === 'full' || (!!f.wantsFull && !f.askedFull);
    return { full: fits ? { to, disabled: !can } : null, compare: { disabled: !versions } };
}

// LINE is one of a chip's two lines: a link as tall as a pointer needs,
// dimmed while it's off.
const LINE = 'link flex min-h-6 cursor-pointer items-center whitespace-nowrap text-base-content/60 disabled:cursor-default disabled:no-underline disabled:opacity-50';

// FileChip is a file waiting to go with the message: its preview or icon,
// how far its upload is, the size it will send, whether its metadata came
// out, and whether a photo browsers can't show was turned into one they
// can, which then shows the preview the upload has. A photo or video says
// which version it goes as, and carries two lines that stay (chipLines):
// Send full size, or Send smaller once full is what goes, and Compare,
// which opens the comparison. While a video's copy is made, by the local
// service or this browser, it says how far that is, as the upload's
// socket tells it (following). A photo or video has Spoiler, where the
// message may carry one, canSpoil, which blurs its preview here as it'll
// show covered.
function FileChip({ denID, f, limits, canSpoil, onSpoiler, onRemove, onCompare }) {
    const done = !!f.result;
    const name = f.result?.name || f.name;
    const versions = f.result?.versions;
    // Once the file is with the local service, it may still be making a
    // smaller copy, or uploading, or switching versions.
    const busy = !done ? f.progress >= 1 : f.switching;
    const following = !done && !f.error ? f.following : null;
    const counting = progressLabel(following);
    const lines = chipLines(f, limits);
    const noCopy = done && !versions ? 'No smaller copy was made' : undefined;
    return (
        <li class={`flex w-60 max-w-full items-center gap-2 rounded border bg-base-200 p-1.5 ${f.error ? 'border-error' : 'border-base-300'}`}>
            <span class={`shrink-0 overflow-hidden rounded ${f.spoiler ? '[&>*]:blur-sm' : ''}`}>
                {isImageFile(f.file) ? (
                    <Thumb file={f.file} size={40} />
                ) : f.result?.thumb ? (
                    <img src={thumbURL(denID, f.result.id)} alt="" class="h-10 w-10 shrink-0 rounded bg-base-300 object-cover" draggable={false} />
                ) : (
                    <span class="flex h-10 w-10 shrink-0 items-center justify-center rounded bg-base-300 text-xs">FILE</span>
                )}
            </span>
            <div class="min-w-0 flex-1 text-xs">
                <p class="truncate font-medium" title={name}>{name}</p>
                {f.error ? (
                    <SmallProblem>{f.error}</SmallProblem>
                ) : done ? (
                    <>
                        <p class="flex items-center gap-1 whitespace-nowrap text-base-content/60">
                            {versions ? `${formatSize(f.result.size)} · ${sentLabel(versions)}` : formatSize(f.result.size)}
                            {f.result.stripped && <MetadataRemoved id={`metadata-${f.key}`} />}
                        </p>
                        {versions?.sent === 'smaller' && !versions.full.fits && (
                            <p class="text-base-content/60">Its full size is over this den's limit</p>
                        )}
                        {f.result.converted && (
                            <p class="text-base-content/60">Sent as {f.result.type === 'image/png' ? 'PNG' : 'JPEG'}, which every browser shows</p>
                        )}
                        {f.switchError && <SmallProblem>{f.switchError}</SmallProblem>}
                        {busy && <progress class="progress progress-primary h-1.5 w-full"></progress>}
                    </>
                ) : busy && counting ? (
                    <>
                        <p class="truncate text-base-content/60">{counting}</p>
                        <progress class="progress progress-primary h-1.5 w-full" value={Math.round(following.done * 100)} max="100"></progress>
                    </>
                ) : busy ? (
                    <progress class="progress progress-primary h-1.5 w-full"></progress>
                ) : (
                    <progress class="progress progress-primary h-1.5 w-full" value={Math.round(f.progress * 100)} max="100"></progress>
                )}
                {lines?.full && (
                    <button type="button" class={LINE} data-chip-full={lines.full.to} disabled={lines.full.disabled} title={noCopy}
                        onClick={() => sendAs(f.den, f.channel, f.key, lines.full.to)}>
                        {lines.full.to === 'full' ? 'Send full size' : 'Send smaller'}
                    </button>
                )}
                {lines && (
                    <button type="button" class={LINE} data-chip-compare disabled={lines.compare.disabled} onClick={onCompare}
                        title={versions ? `Compare it with the ${versions.sent === 'smaller' ? 'full size' : 'smaller copy'}` : noCopy}>
                        Compare
                    </button>
                )}
                {canSpoil && !f.error && spoilable(f) && (
                    <button type="button" class={`btn btn-ghost btn-xs mt-0.5 ${f.spoiler ? 'btn-active' : ''}`} aria-pressed={!!f.spoiler}
                        title="Covered until it's clicked" onClick={() => onSpoiler(!f.spoiler)} data-spoiler-toggle>
                        Spoiler
                    </button>
                )}
            </div>
            <button type="button" class="btn btn-ghost btn-xs btn-square relative touch-room" onClick={onRemove} aria-label={`Remove ${f.name}`}>✕</button>
        </li>
    );
}

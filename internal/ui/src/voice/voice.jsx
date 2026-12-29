// A call's controls, which follow the call from den to den: in a block at
// the foot of a den's channel list, and boxed on the other pages; and who
// is in each voice channel's call, with who is speaking, who is away, how
// loud each plays here, whom the member here muted for themselves, and
// staff's controls, which the call's pane's tiles share. Where the call's
// rows are out of sight, in another den, the DMs place or on the phone
// layout, the call's line names who is talking. The call's block has a
// row for sharing the member's screen, which picks an app whose sound
// goes with it where the helper reads one, and the list marks who shares,
// which a click watches; a tab out of the block brings back the floating
// player the member minimized. The phone layout shows the call in a
// bar across the top of the channel's pane, and a touch screen holds the
// microphone on the call's button, by the thumb. The block, the bar and
// the box open the den's soundboard, and the channel's row in the list
// shows how the call stands. The call's lock stands beside how it stands, and the list marks
// each member verified, and one whose keys changed. The call's
// button presses for a call another of the member's devices holds.

import { useContext, useEffect, useRef, useState } from 'preact/hooks';
import { api } from '../core/api.js';
import { HoverRow } from '../appearance/animations.js';
import { Avatar } from '../ui/avatar.jsx';
import { CallLock, CallLockDialog, KeysChangedMark, LockKey, keysChanged } from './calllock.jsx';
import { Button, LongName, Slider, StatusText, Tip } from '../ui/components.jsx';
import { sendRelayKey } from '../core/events.js';
import { AwayIcon, CogIcon, ICON, MenuIcon, SpeakerIcon, StatusIcon } from '../ui/icons.jsx';
import { MenuItems, SheetItems, menuKeys, ownsMenu, rightClick, usePlaced } from '../ui/menus.jsx';
import { nav, useNarrow } from '../core/nav.js';
import { isBlocked } from '../chat/blocked.js';
import { RoleMark, isStaff, rank, setBlocked } from '../people.jsx';
import { canShare } from '../core/platform.js';
import { VerifiedMark } from '../private/private.jsx';
import { onMicFill, onMutedHint } from './miclevel.js';
import { onRelay } from './relay.js';
import { minimizedIn, minimizedPlayer, restorePlayer, useCallBlock, useMinimizedPlayer } from './minimize.js';
import { usePaneShown } from './pane.js';
import { useCallWindow } from './popout.js';
import { RoomWire, callKey, openRoom } from './roomview.jsx';
import { openSettings } from '../ui/dialogs.js';
import { usePopup } from '../ui/popup.js';
import { ownBrowser, shareBlocked, watchersOf } from './share.js';
import { Sheet } from '../ui/sheet.jsx';
import { SoundboardButton } from './soundboard.jsx';
import { useStaffMarks } from '../ui/staffmarks.js';
import { createHold, useCoarse, useHoldsButton } from '../core/touch.js';
import {
    LOUDEST, byName, clearNotice, clearShareNotice, deafenedRings, keysElsewhere, leaveCall, listAppSounds, micLevelShown, onCall, openCall, pickAppSound, pressButton,
    releaseButton, rings, setAway, setDeafened, setMemberMuted, setMuted, setPreview, setVolume, startShare, stopShare, unwatchShare, voiceSettings, volumeIn,
    watchShare,
} from './voice.js';

// useCall is the page's call, why the last one ended, who is speaking in
// it, how loud each member plays here, its share, the shares it
// watches, and what it knows of the call's den; and whose
// sound plays in it, and the member's soundboard.
export function useCall() {
    const [state, setState] = useState({
        call: null, notice: null, speaking: new Set(), volumes: {}, share: null, shareNotice: null, watched: [], den: null, sounding: '',
        board: { waitUntil: 0, notice: '' },
    });
    useEffect(() => onCall(setState), []);
    return state;
}

// useCallButton says whether the call's button shows: in a call,
// where the page has the button, or while another of the member's devices
// holds their call and takes this one's presses. It changes only as those
// do, so what leaves room for the button doesn't render as the call's
// rings change.
export function useCallButton() {
    const holds = useHoldsButton();
    const [inCall, setInCall] = useState(false);
    const [elsewhere, setElsewhere] = useState(false);
    useEffect(() => onCall((s) => setInCall(!!s.call)), []);
    useEffect(() => onRelay((s) => setElsewhere(!!s.call), true), []);
    return holds && (inCall || elsewhere);
}

// useHeldElsewhere is the device holding the member's call that takes
// this install's presses, with whether they're muted there, or null.
function useHeldElsewhere() {
    const [held, setHeld] = useState(null);
    useEffect(() => onRelay((s) => setHeld(s.call), true), []);
    return held;
}

// foot is the height of what stands at the foot of the channel's pane,
// the composer among it, which the call's button floats above: the
// channel's pane says it as it changes, and 0 once it's gone.
let foot = 0;
const footListeners = new Set();

export function setFoot(height) {
    if (height === foot) return;
    foot = height;
    footListeners.forEach((fn) => fn(height));
}

function useFoot() {
    const [height, setHeight] = useState(foot);
    useEffect(() => {
        setHeight(foot);
        footListeners.add(setHeight);
        return () => footListeners.delete(setHeight);
    }, []);
    return height;
}

// STATUS says how the call stands, and where.
export const STATUS = {
    joining: (where) => `Joining ${where}…`,
    connecting: (where) => `Connecting to ${where}…`,
    connected: (where) => `Connected to ${where}`,
    reconnecting: (where) => `Reconnecting to ${where}…`,
};

// callState is how a call stands in a word, for the channel's row, which
// shows it on its speaker.
export function callState(status) {
    return { joining: 'joining', connecting: 'connecting', connected: 'connected', reconnecting: 'reconnecting' }[status] || '';
}

// WEBVIEW is Android System WebView's page in the store, which a call's
// notice links where the app's WebView can't seal calls.
const WEBVIEW = 'https://play.google.com/store/apps/details?id=com.google.android.webview';

// notices are what the member should know of their call: why the last one
// ended, or didn't start, with what to do about it where there's something;
// that it waits for the microphone, that staff muted them in this
// den's, or that push to talk has no key yet, where the call's button
// isn't there to hold.
export function notices(call, notice, denID, staffMuted, shareNotice, holds) {
    const ptt = voiceSettings();
    const lines = [];
    // The block's lines are small, so each draws its state's icon itself,
    // as StatusText does, its words in the text's color, in a box as wide
    // as the speaker of the call's line under them, so every line's words
    // start at one indent.
    const warn = () => <span class="mt-px flex w-4 shrink-0 justify-center text-warning"><StatusIcon kind="warning" size="h-3.5 w-3.5" /></span>;
    if (!call && notice) {
        lines.push(
            <div key="notice" role="status" class="flex items-start gap-2" data-call-notice>
                {warn()}
                <span class="min-w-0 flex-1">
                    {notice.text}
                    {notice.seal && (
                        <>
                            {' '}
                            <button type="button" class="link link-primary" onClick={() => openSettings('password', notice.den)}>Enter it</button>
                        </>
                    )}
                    {notice.update && (
                        <>
                            {' '}
                            <a class="link link-primary" href={WEBVIEW} target="_blank" rel="noopener noreferrer">Update it</a>
                        </>
                    )}
                </span>
                <Button kind="quiet" size="xs" aria-label="Dismiss" onClick={clearNotice}>✕</Button>
            </div>,
        );
    }
    if (call && shareNotice) {
        lines.push(
            <div key="share" role="status" class="flex items-start gap-2">
                {warn()}
                <span class="min-w-0 flex-1">{shareNotice.text}</span>
                <Button kind="quiet" size="xs" aria-label="Dismiss" onClick={clearShareNotice}>✕</Button>
            </div>,
        );
    }
    if (call?.waitingForMic) lines.push(<p key="mic">Waiting for the microphone. If your browser asks for it, allow it.</p>);
    if (call && staffMuted && call.den === denID) lines.push(<p key="staff" class="flex items-start gap-2">{warn()}Muted by staff: nobody hears you</p>);
    // A key the desktop runs counts as much as one the page knows.
    if (call && ptt.mode === 'ptt' && !holds && !ptt.keys.ptt && !keysElsewhere().covers.includes('ptt')) {
        lines.push(
            <p key="ptt" class="flex items-start gap-2">
                {warn()}
                <button type="button" class="link link-primary text-left" onClick={() => openSettings('voice')}>Push to talk has no key: set one</button>
            </p>,
        );
    }
    return lines;
}

// CallBlock holds the page's call in the list pane's foot, above the
// member's panel and in the message box's shade: its notices, then, while
// the member shares their screen, the share's row, then its controls in a
// row, with the tab that brings back a minimized player. On the phone
// layout it keeps clear of the call's button in the screen's corner, as
// roomy says.
export function CallBlock({ denID, roomy }) {
    return <CallBlockOf denID={denID} roomy={roomy} {...useCall()} />;
}

// CallBlockOf is CallBlock, for the call's snapshot.
export function CallBlockOf({ denID, roomy, call, notice, share, shareNotice, den, sounding, board, speaking }) {
    useCallBlock();
    const holds = useHoldsButton();
    // A staff mute is the call's den's to say, which the block does
    // wherever it shows: under another den's list or the DMs list, the
    // member talks unheard all the same.
    const mine = call && den?.calls.find((c) => c.channel_id === call.channel)?.members.find((m) => m.id === den.me);
    const lines = notices(call, notice, call?.den, !!mine?.staff_muted, shareNotice, holds);
    if (!call && !lines.length) return null;
    return (
        <div class={`relative flex flex-col gap-1 border-t border-base-300 bg-bar py-1.5 pl-2 ${roomy && call ? 'pr-10' : 'pr-2'}`}>
            {lines.length > 0 && <div class="flex flex-col gap-1 px-1.5 py-0.5 text-xs">{lines}</div>}
            {call && <StatusLine denID={denID} call={call} den={den} speaking={speaking} />}
            {call && share && <ShareRow call={call} share={share} den={den} />}
            {call && <CallControls denID={denID} call={call} share={share} den={den} sounding={sounding} board={board} />}
            {call && <PlayerTab call={call} />}
        </div>
    );
}

// showPlayer brings back the floating player the member minimized in the
// page's call, as the tab does and any click that asks to see something in
// it: a share to watch, or their own screen. The room it was minimized
// with opens again where the room then stands.
export function showPlayer(call, wire) {
    const min = minimizedPlayer();
    if (!minimizedIn(min, callKey(call))) return;
    if (min.room) openRoom(call, true, wire, { panel: false });
    restorePlayer();
}

// PlayerTab brings back the floating player the member minimized: a small
// tab out of the block's right edge, level with its row of buttons, in the
// gap beside the list, over the channel's pane and under the player. It
// shows while the player would otherwise float.
export function PlayerTab({ call }) {
    const narrow = useNarrow();
    const pane = usePaneShown();
    const callWindow = useCallWindow();
    const wire = useContext(RoomWire);
    const min = useMinimizedPlayer();
    if (narrow || pane || callWindow || !minimizedIn(min, callKey(call))) return null;
    return (
        <button type="button" class="absolute bottom-1 left-full z-20 flex h-9 w-6 items-center justify-center rounded-r-lg border-y border-r border-base-300 bg-bar text-base-content/70 hover:text-base-content"
            title="Show player" aria-label="Show player" data-player-tab onClick={() => showPlayer(call, wire)}>
            <ScreenIcon size="h-3.5 w-3.5" />
        </button>
    );
}

// StatusLine says how the call stands, in the list's block, only while it
// isn't connected, or while it's in another den, which it names, a tap on
// it going there; the channel's row shows the rest. In another den, where
// the call's rows aren't, it names who is talking while someone is.
export function StatusLine({ denID, call, den, speaking }) {
    const elsewhere = call.den !== denID;
    if (call.status === 'connected' && !elsewhere) return null;
    const said = STATUS[call.status](elsewhere ? `${call.label.channel} in ${call.label.den}` : call.label.channel);
    const color = call.status === 'connected' ? 'text-success' : 'text-warning';
    const line = 'flex min-h-6 items-center gap-2 px-1.5 text-left text-xs';
    if (!elsewhere) {
        return <p role="status" class={`${line} ${color}`} data-call-status><SpeakerIcon size="h-4 w-4" /><span class="truncate text-base-content/80">{said}</span></p>;
    }
    const names = talkersIn(call, den, speaking);
    return (
        <button type="button" class={`${line} min-w-0 rounded hover:bg-base-300/60 ${color}`} data-call-status onClick={() => nav().call(call.den, call.channel)}>
            <SpeakerIcon size="h-4 w-4" />
            {names.length > 0 && <Talking names={names} look="truncate text-base-content/80" />}
            <span role="status" class={names.length ? 'sr-only' : 'truncate text-base-content/80'}>{said}</span>
            <span class="sr-only">Show the call</span>
        </button>
    );
}

// talkersIn names who talks in the page's call, by the rings' own rules,
// in the list's order: never this member, who knows, nor a sound's player,
// who isn't talking.
export function talkersIn(call, den, speaking) {
    const mine = call.status === 'connected' && den?.calls.find((c) => c.channel_id === call.channel);
    if (!mine) return [];
    const named = new Map(mine.members.map((m) => [m.id, { display_name: den.names.get(m.id) }]));
    return byName(mine.members, named)
        .filter((m) => m.id !== den.me && rings(m, den.me, speaking, '', !!call.deafened, deafenedRings()))
        .map((m) => den.names.get(m.id) || 'Someone');
}

// Talking says who talks, in a line's own room: one by name, two by both,
// and more by the first and how many others. The status stays beside it
// for a screen reader, unchanged, so it isn't read out at every word. A
// name is its member's, drawn as text and kept from turning the words
// around it.
function Talking({ names, look }) {
    return (
        <span class={look} data-call-speaking>
            <bdi>{names[0]}</bdi>
            {names.length === 2 && <> and <bdi>{names[1]}</bdi></>}
            {names.length > 2 && ` and ${names.length - 1} others`}
            {' talking'}
        </span>
    );
}

// CallBox is the call, and its notices, on a screen outside the frame, as
// Dens with no den, in the box it shares with Relay's bar, as a den's channel list holds
// them at its foot.
export function CallBox() {
    const { call, notice, share, shareNotice, den, sounding, board } = useCall();
    const holds = useHoldsButton();
    const lines = notices(call, notice, undefined, false, shareNotice, holds);
    if (!call && !lines.length) return null;
    return (
        <div class="flex flex-col gap-2 p-2">
            {lines.length > 0 && <div class="flex flex-col gap-1 px-1.5 text-xs">{lines}</div>}
            {call && share && <ShareRow call={call} share={share} den={den} down />}
            {call && <CallControls call={call} share={share} den={den} sounding={sounding} board={board} labeled />}
        </div>
    );
}

// CallNotice says why the page's last call ended, or didn't start, atop
// the channel's pane on the phone layout, where the block, which says it
// elsewhere, is off screen.
export function CallNotice({ denID }) {
    const { call, notice } = useCall();
    if (call || !notice) return null;
    return (
        <div class="flex shrink-0 flex-col gap-1 border-b border-base-300 bg-bar px-4 py-2 text-xs" data-call-notice-bar>
            {notices(call, notice, denID, false, null, false)}
        </div>
    );
}

// CallBar is the call across the top of the channel's pane on the phone
// layout, under its header, for 40 pixels while in a call, as a
// wider window shows its block beside the channel: where it is and how it
// stands, the soundboard, mute, since a narrow window with a mouse has no
// call's button, deafen and leave. A tap on the rest opens the call's
// pane, where its members and its other controls are. The list's rows are
// off screen there, so it names who is talking while someone is.
export function CallBar({ denID }) {
    return <CallBarOf denID={denID} {...useCall()} />;
}

// CallBarOf is CallBar, for the call's snapshot.
export function CallBarOf({ denID, call, den, sounding, board, speaking }) {
    if (!call) return null;
    const names = talkersIn(call, den, speaking);
    const where = call.den === denID ? call.label.channel : `${call.label.channel} in ${call.label.den}`;
    const said = STATUS[call.status](where);
    const color = call.status === 'connected' ? 'text-success' : 'text-warning';
    return (
        <div class="flex h-10 shrink-0 items-center gap-1 border-b border-base-300 bg-bar pr-2" data-call-bar>
            <button type="button" class="flex h-full min-w-0 flex-1 items-center gap-2 pl-4 pr-1 text-left" onClick={() => nav().call(call.den, call.channel)}>
                <span class={`shrink-0 ${color}`}><SpeakerIcon /></span>
                {names.length > 0 && <Talking names={names} look="truncate text-sm" />}
                <span role="status" class={names.length ? 'sr-only' : 'truncate text-sm'}>{said}</span>
                <span class="sr-only">Show the call</span>
            </button>
            <CallLock call={call} den={den} />
            <SoundboardButton call={call} den={den} board={board} sounding={sounding} where="bar" />
            <MuteButton call={call} />
            <IconButton label={call.deafened ? 'Undeafen' : 'Deafen'} pressed={call.deafened} danger={call.deafened}
                onClick={() => setDeafened(!call.deafened)}>
                <HeadphonesIcon off={call.deafened} size="h-[18px] w-[18px]" />
            </IconButton>
            <IconButton label="Leave the call" danger onClick={leaveCall}>
                <LeaveIcon />
            </IconButton>
        </div>
    );
}

// CallButton is the call's button: where the page has it, in a
// call, a round button of 64 pixels at the screen's foot on the right,
// over every pane and above the composer, where a thumb rests. It holds
// the microphone as the member's role for it says: a tap toggles mute, or
// a press mutes while held, or talks while held, ringing for the call as
// push to talk's key does. It shows the microphone's state: talking in the
// ring's color, muted struck through.
export function CallButton() {
    const { call, speaking, den } = useCall();
    const shows = useCallButton();
    const elsewhere = useHeldElsewhere();
    const above = useFoot();
    if (!shows) return null;
    const bottom = above ? above + 24 : 16;
    const role = voiceSettings().button;
    // A call another device holds: its presses go there.
    if (!call) {
        if (!elsewhere) return null;
        return <HeldButton key="elsewhere" role={role} muted={elsewhere.muted} bottom={bottom} name={elsewhere.name}
            onPress={() => sendRelayKey(voiceSettings().button, true)} onRelease={() => sendRelayKey(voiceSettings().button, false)} />;
    }
    const mine = den?.calls.find((c) => c.channel_id === call.channel)?.members.find((m) => m.id === den.me);
    const muted = call.muted || !!mine?.staff_muted;
    return <HeldButton key="call" role={role} muted={muted} talking={!muted && speaking.has('self')} bottom={bottom}
        onPress={pressButton} onRelease={releaseButton} />;
}

// HeldButton is the call's button while it shows. A press lets go however
// it ends, so the microphone never stays open: lifted, taken by the system,
// as Android's back gesture or its notification shade takes it, its
// pointer's capture lost, the page hidden or out of focus, or the button
// gone, as when the call ends. Its pointer's events are all it takes, so
// its touch is the page's alone: the browser makes no gesture of it, as
// the long press a phone answers with a buzz, as if to select something.
// For a call another device holds, that device's name stands over it,
// and push to talk lights while it's held, since the page hears no
// microphone to light it by.
function HeldButton({ role, muted, talking, bottom, name, onPress, onRelease }) {
    const [held, setHeld] = useState(false);
    const [hold] = useState(() => createHold({
        onPress: () => {
            setHeld(true);
            onPress();
        },
        onRelease: () => {
            setHeld(false);
            onRelease();
        },
    }));
    useEffect(() => {
        const away = () => hold.away();
        const hidden = () => document.hidden && hold.away();
        window.addEventListener('blur', away);
        document.addEventListener('visibilitychange', hidden);
        return () => {
            window.removeEventListener('blur', away);
            document.removeEventListener('visibilitychange', hidden);
            hold.away();
        };
    }, []);
    const said = role === 'toggleMute' ? (muted ? 'Unmute' : 'Mute') : `${role === 'ptt' ? 'Hold to talk' : 'Hold to mute'}${muted ? ', muted' : ''}`;
    const label = name ? `${said}, on ${name}` : said;
    const lit = talking ?? (role === 'ptt' && held && !muted);
    const look = lit ? 'bg-success text-success-content' : muted ? 'bg-neutral text-error' : 'bg-neutral text-neutral-content';
    const place = 'fixed right-4 z-40';
    const button = (
        <button type="button" data-call-button={role} data-relayed={name ? '' : undefined} aria-label={label}
            aria-pressed={role === 'toggleMute' ? muted : held}
            class={`${name ? '' : place} flex h-16 w-16 touch-none select-none items-center justify-center rounded-full shadow-lg transition-colors [-webkit-touch-callout:none] ${look}`}
            style={name ? undefined : { bottom: `${bottom}px` }}
            onPointerDown={hold.down} onPointerUp={hold.up} onPointerCancel={hold.up} onLostPointerCapture={hold.up}
            onTouchStart={(e) => e.preventDefault()} onMouseDown={(e) => e.preventDefault()} onKeyDown={hold.keydown} onKeyUp={hold.keyup}
            onClick={hold.click} onContextMenu={(e) => e.preventDefault()}>
            <MicIcon off={muted} size="h-7 w-7" />
        </button>
    );
    if (!name) return button;
    return (
        <div class={`${place} flex flex-col items-end gap-1`} style={{ bottom: `${bottom}px` }}>
            <span class="max-w-40 truncate rounded-full bg-base-300 px-2 text-xs shadow" data-relayed-to aria-hidden="true">{name}</span>
            {button}
        </div>
    );
}

// ShareRow is the member's share's row, while they share: while it
// starts, what it waits for; and while it's live, who watches, whether it
// has sound, the app whose sound goes with it where the helper reads one,
// a button that shows their own screen in the player or hides it, and a
// button to stop. down opens the app's menu down, from a screen's box.
export function ShareRow({ call, share, den, down = false }) {
    const wire = useContext(RoomWire);
    if (share.status !== 'live') {
        return (
            <div class="flex h-8 items-center gap-2 px-3 text-sm text-base-content/70" role="status">
                <span class="loading loading-spinner loading-xs"></span>
                {share.status === 'picking' ? 'Choosing what to share' : 'Starting your share'}
            </div>
        );
    }
    const mine = den?.calls.find((c) => c.channel_id === call.channel);
    const viewers = watchersOf(mine, den?.me).map((id) => den.names.get(id) || 'Someone');
    const soundless = share.unsealed
        ? 'This share has no sound: this browser sent it unencrypted, so it was turned off.'
        : share.wanted
          ? "This share has no sound: this browser didn't share any. Chromium-based browsers share a tab's sound, and on Windows the whole system's."
          : 'This share has no sound: sharing sound is off in the Screen share settings.';
    // The sidebar is narrow, so who watches is a count, with their names in
    // its tip.
    const watching = viewers.length ? `Watching: ${viewers.join(', ')}` : 'Nobody is watching yet';
    return (
        <div class="flex h-8 items-center gap-2 pl-2 pr-1 text-sm">
            <span class="badge badge-error badge-sm shrink-0 font-semibold">LIVE</span>
            <span role="status" class="sr-only">{watching}</span>
            <Tip id="share-watching" label={watching} trigger={
                <span class="flex items-center gap-1 text-base-content/70">
                    <EyeIcon />
                    <span class="tabular-nums">{viewers.length}</span>
                </span>
            }>
                {watching}
            </Tip>
            <span class="flex-1"></span>
            {!share.sound && <Tip id="share-sound" label="no sound" trigger={<SoundOffIcon />}>{soundless}</Tip>}
            {share.app && <AppSound share={share} down={down} />}
            <button type="button" class={`btn btn-ghost btn-xs btn-square shrink-0 ${share.preview ? 'text-success' : ''}`} aria-pressed={share.preview}
                title={share.preview ? 'Hide your screen from the player' : 'Show your screen in the player'}
                aria-label={share.preview ? 'Hide your screen from the player' : 'Show your screen in the player'}
                onClick={() => {
                    if (!share.preview) showPlayer(call, wire);
                    setPreview(!share.preview);
                }}>
                <PreviewIcon />
            </button>
            <Button kind="danger" size="xs" class="shrink-0" onClick={stopShare}>Stop</Button>
        </div>
    );
}

// APP_WIDTH is the app's menu's width, in pixels.
const APP_WIDTH = 240;

// AppSound picks the app whose sound goes with the member's share: a
// button with the picked app's name, opening a menu of the apps playing
// sound, live while it's open, under a first choice of none, which is the
// browser's own sound where it shares some. It opens up from the block's
// row, down from a screen's box, and as a sheet on the phone layout. The
// browser Dens is in plays the call, which its row says. An app's name is
// another program's word, drawn as text alone.
function AppSound({ share, down }) {
    const narrow = useNarrow();
    const [open, setOpen] = useState(false);
    const anchor = useRef(null);
    const opener = useRef(null);
    const list = useRef(null);
    const app = share.app;
    const place = usePopup(open && !narrow, anchor, { down, width: APP_WIDTH, onClose: () => setOpen(false) });
    useEffect(() => {
        if (!open) return undefined;
        listAppSounds(true);
        return () => listAppSounds(false);
    }, [open]);
    const placed = !!place;
    useEffect(() => {
        if (!placed || !list.current) return;
        const items = [...list.current.querySelectorAll('[role="menuitemradio"]')];
        (items.find((el) => el.getAttribute('aria-checked') === 'true') || items[0])?.focus();
    }, [placed]);
    function back() {
        setOpen(false);
        opener.current?.focus();
    }
    function pick(name) {
        pickAppSound(name);
        back();
    }
    // The pick stays listed while it plays nothing.
    const names = app.picked && !app.apps.includes(app.picked) ? [app.picked, ...app.apps] : app.apps;
    const line = app.problem || (app.listed && !names.length ? 'Nothing is playing sound.' : '');
    const said = line && (
        <p role="status" class={`flex items-start gap-1.5 py-1.5 text-xs font-normal text-base-content/80 ${narrow ? '' : 'px-3'}`}
            data-app-sound-line={app.problem ? 'problem' : 'empty'}>
            {app.problem && <span class="mt-px shrink-0 text-warning"><StatusIcon kind="warning" size="h-3 w-3" /></span>}
            <span class="min-w-0 flex-1">{line[0].toUpperCase() + line.slice(1)}</span>
        </p>
    );
    const choices = [
        <AppChoice key="none" label={share.ownSound ? "Browser's own" : 'None'} checked={!app.picked} sheet={narrow} first onPick={() => pick('')} />,
        ...names.map((name) => (
            <AppChoice key={`app:${name}`} label={name} checked={app.picked === name} own={ownBrowser(name, navigator.userAgent)} sheet={narrow}
                onPick={() => pick(name)} />
        )),
    ];
    return (
        <span ref={anchor} class="relative flex min-w-0 shrink">
            <button ref={opener} type="button" class="btn btn-ghost btn-xs min-w-0 shrink flex-nowrap gap-1 px-1 font-normal"
                aria-haspopup="menu" aria-expanded={open} aria-label={`App sound: ${app.picked || 'none'}`} title="Share an app's sound"
                data-app-sound-button onClick={() => setOpen(!open)}
                onKeyDown={(e) => {
                    if (e.key !== 'ArrowDown' || open) return;
                    e.preventDefault();
                    setOpen(true);
                }}>
                <span class={`shrink-0 ${app.picked ? 'text-success' : ''}`}><SpeakerIcon size="h-4 w-4" /></span>
                {app.picked && <span class="max-w-24 truncate"><bdi>{app.picked}</bdi></span>}
            </button>
            {place && (
                <div class="fixed z-40 flex flex-col rounded-box border border-base-content/10 bg-base-200 p-1 shadow-lg" style={{ ...place, width: `${APP_WIDTH}px` }}
                    data-app-sound-picker>
                    {said}
                    <ul ref={list} role="menu" aria-label="App sound" class="menu max-h-72 w-full flex-nowrap overflow-y-auto p-0"
                        onKeyDown={(e) => menuKeys(e, list.current, back, () => setOpen(false))}>
                        {choices}
                    </ul>
                </div>
            )}
            {open && narrow && (
                <Sheet label="App sound" title={<><span class="font-semibold">App sound</span>{said}</>} onClose={() => setOpen(false)}>
                    {choices}
                </Sheet>
            )}
        </span>
    );
}

// AppChoice is one of the app's menu's choices: an app by its name, or
// none, the first; own marks the browser Dens is in. sheet makes it a
// sheet's row.
function AppChoice({ label, checked, own, first, sheet, onPick }) {
    const look = sheet
        ? 'flex min-h-12 w-full shrink-0 items-center gap-3 px-4 py-1 text-left hover:bg-base-200 focus-visible:bg-base-200 focus-visible:outline-none active:bg-base-300'
        : 'pointer-coarse:min-h-11';
    const button = (
        <button type="button" role="menuitemradio" aria-checked={checked} tabIndex={sheet ? undefined : -1} class={look}
            data-app-sound-choice={first ? 'none' : 'app'} data-own-browser={own ? '' : undefined} onClick={onPick}>
            <span class="flex min-w-0 flex-1 flex-col text-left">
                <span class="truncate">{first ? label : <bdi>{label}</bdi>}</span>
                {own && <span class="text-xs text-base-content/70">Includes this call</span>}
            </span>
            <span class={`h-3.5 w-3.5 shrink-0 ${checked ? '' : 'invisible'}`}><MenuIcon name="read" size="h-3.5 w-3.5" /></span>
        </button>
    );
    return sheet ? button : <li role="none">{button}</li>;
}

// shareWhy says why the member can't start a share now, or '' when they
// can: the den allows none, as many share as it allows, or staff muted
// them. The den checks again all the same.
export function shareWhy(call, den) {
    if (!den) return 'Waiting for the den';
    const mine = den.calls.find((c) => c.channel_id === call.channel);
    if (mine?.members.some((m) => m.id === den.me && m.staff_muted)) return "Staff muted you, so you can't share your screen.";
    return shareBlocked(den.limits, den.calls);
}

// ShareButton starts a share, beside the call's mute button, or stops the
// one going on, when it shows pressed.
function ShareButton({ call, share, den }) {
    if (share) {
        return (
            <IconButton label="Stop sharing your screen" pressed onClick={stopShare}>
                <ScreenIcon on />
            </IconButton>
        );
    }
    const why = call.status === 'joining' ? 'Joining the call' : shareWhy(call, den);
    return (
        <IconButton label="Share your screen" disabled={!!why}
            title={why || 'Share your screen, a window or a tab with the call'}
            onClick={startShare}>
            <ScreenIcon />
        </IconButton>
    );
}

// CallControls are the call, in this den or another, in a row, spread
// evenly: the soundboard, where the den has one, Away, where it keeps it,
// the buttons to share, mute and deafen, the lock, and leave, with how the
// call stands for a screen reader, which the block's line and the
// channel's row show; the voice settings open from the call's pane. Leave
// acts at once, so the lock, which only opens a dialog, stands between it
// and deafen, where a slip lands.
// labeled spells out where and how it stands, with the lock, before the
// buttons, for pages with room for it, a screen's box, which holds the
// voice settings in the row too, between deafen and leave. They show only
// what the browser can do: a share where it can share. sample is the row
// in Appearance's preview, whose call is nobody's.
export function CallControls({ denID, call, share, den, sounding, board, labeled, sample = false }) {
    const where = call.den === denID ? call.label.channel : `${call.label.channel} in ${call.label.den}`;
    const said = STATUS[call.status](where);
    const color = call.status === 'connected' ? 'text-success' : 'text-warning';
    const sharing = canShare() && <ShareButton call={call} share={share} den={den} />;
    const hearing = (
        <>
            <MuteButton call={call} still={sample} />
            <IconButton label={call.deafened ? 'Undeafen' : 'Deafen'} pressed={call.deafened} danger={call.deafened}
                onClick={() => setDeafened(!call.deafened)}>
                <HeadphonesIcon off={call.deafened} size="h-[18px] w-[18px]" />
            </IconButton>
        </>
    );
    const leave = (
        <IconButton label="Leave the call" danger onClick={leaveCall}>
            <LeaveIcon />
        </IconButton>
    );
    if (labeled) {
        return (
            <div class="flex items-center justify-between gap-1">
                <span class={`flex min-w-0 items-center gap-2 px-1.5 ${color}`}>
                    <SpeakerIcon size="h-4 w-4" />
                    <span role="status" class="truncate text-sm text-base-content">{said}</span>
                    <CallLock call={call} den={den} />
                </span>
                <span class="flex shrink-0 items-center gap-1">
                    {sharing}
                    <SoundboardButton call={call} den={den} board={board} sounding={sounding} where="box" />
                    {hearing}
                    <IconButton label="Voice settings" onClick={() => openSettings('voice')}>
                        <CogIcon />
                    </IconButton>
                    {leave}
                </span>
            </div>
        );
    }
    return (
        <div class="flex items-center justify-between">
            <span role="status" class="sr-only">{said}</span>
            <SoundboardButton call={call} den={den} board={board} sounding={sounding} where="block" />
            {den?.away && <AwayKey call={call} />}
            {sharing}
            {hearing}
            <RowLock call={call} den={den} />
            {leave}
        </div>
    );
}

// RowLock is the call's lock as one of the row's buttons. Until the page
// knows whether the den seals its calls there's no lock to show, and its
// room stands empty, so Leave is apart from Deafen from the start and
// nothing moves as the lock comes.
function RowLock({ call, den }) {
    const [open, setOpen] = useState(false);
    if (call.sealed === undefined) return <span class="btn btn-ghost btn-sm btn-square invisible" aria-hidden="true"></span>;
    return (
        <>
            <LockKey call={call} many onClick={() => setOpen(true)} />
            {open && <CallLockDialog call={call} den={den} onClose={() => setOpen(false)} />}
        </>
    );
}

// AwayKey marks the member away in their call, which mutes them, or back,
// lit while they're away.
function AwayKey({ call }) {
    return (
        <button type="button" class={`btn btn-ghost btn-sm btn-square ${call.away ? 'text-success' : ''}`} aria-label="Away"
            title={call.away ? "You're away. Click when you're back." : 'Away: mutes you, and shows you away to the call'} aria-pressed={!!call.away}
            data-away-button="block" onClick={() => setAway(!call.away)}>
            <AwayIcon />
        </button>
    );
}

// LiveMark marks a member who shares their screen, with who watches it in
// its title, or in its tip where it does nothing else. In the page's own
// call it watches the share, or stops watching it; elsewhere it joins the
// call and watches. The member's own mark shows their screen in the
// player, or hides it, while this page shares it; previewing says whether
// it shows. Asked to show something in the player, it brings back a
// player the member minimized; since is when the page's call began.
function LiveMark({ denID, call, member, name, mine, inCall, label, watching, members, previewing, since }) {
    const wire = useContext(RoomWire);
    const shown = () => showPlayer({ den: denID, channel: call.channel_id, since }, wire);
    const viewers = watchersOf(call, member.id).map((id) => members.get(id)?.display_name || 'Someone');
    const seen = viewers.length ? ` Watching: ${viewers.join(', ')}.` : '';
    const style = `badge badge-xs shrink-0 font-semibold ${watching || (mine && previewing) ? 'badge-error' : 'badge-error badge-outline'}`;
    // The mark is small, and its button reaches 24 pixels round it.
    const mark = 'relative inline-flex min-h-6 shrink-0 cursor-pointer items-center touch-room';
    if (mine && !inCall) {
        return (
            <Tip id={`live-${member.id}`} label="You're sharing your screen" trigger={<span class={style}>LIVE</span>}>
                You're sharing your screen.{seen}
            </Tip>
        );
    }
    if (mine) {
        const what = previewing ? 'Hide your screen from the player' : 'Show your screen in the player';
        return (
            <button type="button" class={mark} title={`You're sharing your screen. ${what}.${seen}`} aria-label={what}
                aria-pressed={previewing} onClick={() => {
                    if (!previewing) shown();
                    setPreview(!previewing);
                }}>
                <span class={style}>LIVE</span>
            </button>
        );
    }
    const what = !inCall ? `Join the call and watch ${name}'s screen` : watching ? `Stop watching ${name}'s screen` : `Watch ${name}'s screen`;
    function act() {
        if (!inCall) openCall(denID, call.channel_id, label, { id: member.id, name });
        else if (watching) unwatchShare(member.id);
        else {
            shown();
            watchShare(member.id, name);
        }
    }
    return (
        <button type="button" class={mark} title={`${what}.${seen}`} aria-label={what} aria-pressed={inCall ? watching : undefined}
            onClick={act}>
            <span class={style}>LIVE</span>
        </button>
    );
}

// CallMenu is the menu of a member in the call on a wider layout: under
// its ⋯, or opened by a right click at the pointer, at: their volume, and
// under it items, as MenuItems takes them. The arrow keys move through
// the items, and Escape closes it. It doesn't scroll, so Move to's
// channels can open beside it.
function CallMenu({ at, label, items, onClose, children }) {
    const box = useRef(null);
    const list = useRef(null);
    usePlaced(at, box);
    return (
        <div ref={box} data-call-menu
            class={`absolute z-10 flex w-60 flex-col rounded-box border border-base-content/10 bg-base-200 p-1 shadow-lg ${at ? 'left-0 top-0' : 'right-0 top-full'}`}>
            {children}
            <ul ref={list} role="menu" aria-label={label} class="menu w-full flex-nowrap p-0"
                onKeyDown={(e) => menuKeys(e, list.current, onClose, onClose)}>
                <MenuItems items={items} picked={() => null} tabbable />
            </ul>
        </div>
    );
}

// MicLevel fills the mute button it's in with the member's microphone, from
// its foot: green while it's sent, grey while it's heard and held back,
// unless they turned that off. It moves at each of the processor's reports,
// twenty a second, by itself, with nothing drawn again.
export function MicLevel() {
    const bar = useRef(null);
    const on = micLevelShown();
    useEffect(() => {
        if (!on) return undefined;
        return onMicFill(({ part, sent }) => {
            const el = bar.current;
            if (!el) return;
            el.style.height = `${Math.round(part * 100)}%`;
            el.setAttribute('data-mic-level', part > 0 ? (sent ? 'sent' : 'held') : 'none');
        });
    }, [on]);
    if (!on) return null;
    return (
        <span class="pointer-events-none absolute inset-0 overflow-hidden rounded-[inherit]" aria-hidden="true">
            <span ref={bar} class="absolute inset-x-0 bottom-0 bg-base-content/25 transition-[height] duration-75 data-[mic-level=sent]:bg-success/50 motion-reduce:transition-none"
                data-mic-level="none"></span>
        </span>
    );
}

// MutedHint says the member is muted as they talk, for a moment, under the
// mute button beside it, or over it where up says the window ends there.
export function MutedHint({ up = false }) {
    const [shows, setShows] = useState(false);
    useEffect(() => onMutedHint(setShows), []);
    if (!shows) return null;
    return (
        <span role="status" class={`pointer-events-none absolute left-1/2 z-40 -translate-x-1/2 whitespace-nowrap rounded-lg bg-neutral px-3 py-1.5 text-xs text-neutral-content shadow-lg ${up ? 'bottom-full mb-1' : 'top-full mt-1'}`}
            data-muted-hint>
            You're muted
        </span>
    );
}

// MuteButton is mute in the call's block, box and bar; still, as in
// Appearance's preview, it follows no microphone.
function MuteButton({ call, still = false }) {
    return (
        <span class="relative inline-flex shrink-0">
            <IconButton label={call.muted ? 'Unmute' : 'Mute'} pressed={call.muted} danger={call.muted} onClick={() => setMuted(!call.muted)}>
                {!still && <MicLevel />}
                <span class="relative"><MicIcon off={call.muted} size="h-[18px] w-[18px]" /></span>
            </IconButton>
            {!still && <MutedHint />}
        </span>
    );
}

// IconButton is one of the call's buttons. A disabled one says why on
// hover, through title.
function IconButton({ label, pressed, danger, disabled, title, onClick, children }) {
    return (
        <button type="button" class={`btn btn-ghost btn-sm btn-square relative ${danger ? 'text-error' : ''} ${pressed && !danger ? 'text-success' : ''}`}
            aria-label={label} title={title || label} aria-pressed={pressed} disabled={disabled} onClick={onClick}>
            {children}
        </button>
    );
}

export function MicIcon({ off, size = 'h-4 w-4' }) {
    return (
        <svg class={size} {...ICON}>
            <rect x="5.75" y="1.5" width="4.5" height="8" rx="2.25" />
            <path d="M3.5 7.5a4.5 4.5 0 0 0 9 0M8 12v2.5" />
            {off && <path d="M2 2l12 12" />}
        </svg>
    );
}

export function HeadphonesIcon({ off, size = 'h-4 w-4' }) {
    return (
        <svg class={size} {...ICON}>
            <path d="M2.5 11.5V8a5.5 5.5 0 0 1 11 0v3.5" />
            <rect x="2" y="9.5" width="3" height="5" rx="1" />
            <rect x="11" y="9.5" width="3" height="5" rx="1" />
            {off && <path d="M2 2l12 12" />}
        </svg>
    );
}

// ScreenIcon is a monitor, with an arrow going out of it while on: the
// member is sharing.
export function ScreenIcon({ on, size = 'h-[18px] w-[18px]' }) {
    return (
        <svg class={`${size} shrink-0`} {...ICON}>
            <rect x="1.5" y="2.5" width="13" height="8.5" rx="1" />
            <path d="M5.5 14h5M8 11v3" />
            {on && <path d="M8 8.5V5M6.25 6.5L8 4.75l1.75 1.75" />}
        </svg>
    );
}

// PreviewIcon is a picture with a smaller one in its corner, for the
// member's own screen in the player.
function PreviewIcon() {
    return (
        <svg class="h-4 w-4" {...ICON}>
            <rect x="1.5" y="3" width="13" height="10" rx="1" />
            <rect x="8" y="8" width="5" height="3.5" rx="0.5" fill="currentColor" stroke="none" />
        </svg>
    );
}

function EyeIcon() {
    return (
        <svg class="h-4 w-4" {...ICON}>
            <path d="M1.5 8s2.5-4.5 6.5-4.5S14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8z" />
            <circle cx="8" cy="8" r="2" />
        </svg>
    );
}

function SoundOffIcon() {
    return (
        <svg class="h-4 w-4" {...ICON}>
            <path d="M2.5 6v4h2.5l3.5 3V3L5 6z" />
            <path d="M11 6l3.5 4M14.5 6L11 10" />
        </svg>
    );
}

export function LeaveIcon() {
    return (
        <svg class="h-[18px] w-[18px]" viewBox="0 0 16 16" aria-hidden="true">
            <path fill="currentColor" d="M1.5 9.4c3.6-3.4 9.4-3.4 13 0l-1.3 1.9-2.6-.8V8.9a8.4 8.4 0 0 0-5.2 0v1.6l-2.6.8z" />
        </svg>
    );
}

// MemberMarks are the marks of a member of a call, each with a tip
// saying what it means: verified, and keys changed since, for anyone but
// the member here; muted, deafened, which mutes too, so it shows both;
// muted by staff; away; and, mutedHere, muted for the member here alone,
// a struck speaker where their own mute is a struck microphone: a mute
// that outlasts its call with nothing to show reads as their microphone
// broken; or in its place, blocked, that the member here blocked them. where
// tells the tips of the list's rows from the pane's tiles'.
export function MemberMarks({ m, name, other, identities, since, where = '', mutedHere = false, blocked = false }) {
    return (
        <>
            {other && identities?.[m.id]?.verified && <VerifiedMark id={`${where}call-verified-${m.id}`} name={name} />}
            {other && keysChanged(identities?.[m.id], since) && (
                <KeysChangedMark id={`${where}call-changed-${m.id}`} name={name} kept={identities[m.id]} />
            )}
            {(m.muted || m.deafened) && (
                <Tip id={`${where}muted-${m.id}`} label="muted" trigger={<MicIcon off size="h-3.5 w-3.5" />}>Muted</Tip>
            )}
            {m.deafened && (
                <Tip id={`${where}deafened-${m.id}`} label="deafened" trigger={<HeadphonesIcon off size="h-3.5 w-3.5" />}>
                    Deafened: hears nothing of the call
                </Tip>
            )}
            {m.staff_muted && (
                <Tip id={`${where}staff-muted-${m.id}`} label="muted by staff" trigger={
                    <span class="flex items-center gap-0.5 text-xs text-warning"><MicIcon off size="h-3.5 w-3.5" />staff</span>
                }>
                    Muted by staff: nobody hears them
                </Tip>
            )}
            {m.away && (
                <Tip id={`${where}away-${m.id}`} label="away" trigger={<span data-away><AwayIcon size="h-3.5 w-3.5" /></span>}>Away</Tip>
            )}
            {other && blocked && (
                <Tip id={`${where}blocked-${m.id}`} label="blocked" trigger={<span data-blocked><MenuIcon name="block" size="h-3.5 w-3.5" /></span>}>
                    Blocked: you don't hear them
                </Tip>
            )}
            {other && mutedHere && !blocked && (
                <Tip id={`${where}muted-here-${m.id}`} label="muted for you" trigger={<span data-muted-here><MutedHereIcon /></span>}>
                    Muted for you alone
                </Tip>
            )}
        </>
    );
}

// MutedHereIcon is a speaker struck through.
function MutedHereIcon() {
    return (
        <svg class="h-3.5 w-3.5 shrink-0" {...ICON}>
            <path d="M2.5 6v4h2.5l3.5 3V3L5 6z" />
            <path d="M11 5.75a3.25 3.25 0 0 1 0 4.5" />
            <path d="M2 2l12 12" />
        </svg>
    );
}

// useMemberMenu is the menu of a member of a call other than this one,
// from a list's row or the pane's tile: which is open, and where a right
// click opened it, if one did; why staff's action failed; and the menu
// itself, for the member m. It closes on a click anywhere else, or on
// Escape; on the phone layout it's a sheet, which closes itself.
export function useMemberMenu({ denID, members, me, volumes, moving, blocked, onBlock }) {
    const [menu, setMenu] = useState(null);
    const [error, setError] = useState('');
    const narrow = useNarrow();
    useEffect(() => {
        if (!menu || narrow) return undefined;
        const away = (e) => {
            if (!e.target.closest?.('[data-call-menu]')) setMenu(null);
        };
        // The press is the menu's alone, so what's open under it stays,
        // unless a voice key took it.
        const escape = (e) => {
            if (e.key !== 'Escape' || e.defaultPrevented) return;
            e.preventDefault();
            setMenu(null);
        };
        document.addEventListener('pointerdown', away);
        document.addEventListener('keydown', escape);
        return () => {
            document.removeEventListener('pointerdown', away);
            document.removeEventListener('keydown', escape);
        };
    }, [menu, narrow]);
    async function act(id, what, body) {
        setError('');
        setMenu(null);
        try {
            await api.post(`/api/dens/${denID}/members/${id}/${what}`, body);
        } catch (e) {
            setError(e.message);
        }
    }
    // items are what the menu holds under the member's volume, in order:
    // muting them for the member here alone, and blocking them, or for one
    // blocked, who has no volume, unblocking; for staff who outrank them,
    // muting them for everyone; for staff, moving anyone but the owner to
    // another call, its channels opening beside it; and for staff who
    // outrank them, disconnecting them.
    function items(m, moderate, movable, muted) {
        const targets = movable && moving ? moving.targets(members.get(m.id)) : [];
        const off = isBlocked({ blocked }, m.id);
        return [
            !off && { key: 'mute', label: muted ? 'Unmute' : 'Mute', icon: muted ? 'unmute' : 'mute', run: () => {
                setMenu(null);
                setMemberMuted(denID, m.id, !muted);
            } },
            off && { key: 'unblock', label: 'Unblock', icon: 'unblock', run: () => {
                setError('');
                setMenu(null);
                setBlocked(denID, m.id, false).catch((e) => setError(e.message));
            } },
            !off && onBlock && members.has(m.id) && { key: 'block', label: 'Block…', icon: 'block', run: () => {
                setMenu(null);
                onBlock(members.get(m.id));
            } },
            moderate && { key: 'staff-mute', label: m.staff_muted ? 'Unmute for everyone' : 'Mute for everyone', icon: 'micoff',
                run: () => act(m.id, 'voice-mute', { muted: !m.staff_muted }) },
            targets.length > 0 && { key: 'move', label: 'Move to', icon: 'move',
                items: targets.map((t) => ({ key: t.id, label: t.name, icon: 'voice', run: () => act(m.id, 'move', { channel_id: t.id }) })) },
            moderate && { key: 'disconnect', label: 'Disconnect from the call', icon: 'leave', danger: true, run: () => act(m.id, 'disconnect') },
        ].filter(Boolean);
    }
    // volume is how loud a member plays here, on the phone layout's sheet a
    // slider a finger can hold.
    function volume(m, name, pct) {
        return (
            <label class={`flex items-center ${narrow ? 'h-14 gap-3 px-4 text-sm' : 'min-h-8 gap-2 px-3 text-xs'}`} title="How loud they play for you">
                <span>Volume</span>
                {/* Full, at the track's middle, is marked under it. */}
                <span class="relative isolate flex min-w-0 flex-1 items-center">
                    <span class="absolute inset-y-0 left-1/2 -z-10 w-0.5 -translate-x-1/2 rounded-full bg-base-content/30" aria-hidden="true" data-full></span>
                    <Slider class="w-full" min="0" max={LOUDEST * 100} step="5" value={pct}
                        aria-label={`Volume for ${name}`} aria-valuetext={`${pct}%`}
                        onInput={(e) => setVolume(denID, m.id, Number(e.currentTarget.value) / 100)} />
                </span>
                <span class="w-9 text-right tabular-nums">{pct}%</span>
            </label>
        );
    }
    // render is the menu of m, a member of the call, while it's open:
    // under its ⋯, or at the right click, on a wider layout, and a sheet
    // on the phone layout.
    function render(m) {
        if (menu?.id !== m.id) return null;
        const member = members.get(m.id);
        const name = member?.display_name || 'Unknown member';
        const moderate = me && member && rank(me.role) > rank(member.role);
        const movable = member && isStaff(me?.role) && member.role !== 'owner';
        const pct = Math.round(volumeIn(volumes || {}, denID, m.id) * 100);
        const label = `Options for ${name} in the call`;
        const loud = !isBlocked({ blocked }, m.id) && volume(m, name, pct);
        if (narrow) {
            return (
                <Sheet label={label} title={<span class="font-semibold">{name}</span>} onClose={() => setMenu(null)}>
                    {loud}
                    <SheetItems items={items(m, moderate, movable, pct === 0)} picked={() => setMenu(null)} />
                </Sheet>
            );
        }
        return (
            <CallMenu at={menu.at} label={label} items={items(m, moderate, movable, pct === 0)} onClose={() => setMenu(null)}>
                {loud}
            </CallMenu>
        );
    }
    return { menu, setMenu, error, render };
}

// CallMembers lists who is in a voice channel's call, under the channel.
// In the page's own call, a ring marks whoever is speaking or holds push to
// talk: speaking holds member IDs, and "self" for this page's member,
// me; and whoever's sound plays, sounding. A member's name opens
// their profile through onProfile. Everyone else's row has a menu that sets
// how loud they play here, from volumes, up to twice as loud as they send,
// with a mark on the row of one who plays at 0, or whom the member
// blocked, and gives staff a way to mute or disconnect those they rank
// above. A member who shares their screen has a LIVE mark, which watches or
// stops watching in the page's own call, inCall, and elsewhere joins the
// call as label names it and watches; watched holds the members whose
// shares the page watches. The identities this member's Dens
// kept mark those they verified, and those whose keys changed since, or
// since the page's call began, since. Where the den moves members, moving
// gives staff Move to in the menu of anyone but the owner, with the voice
// channels it lists, and with a mouse lets them drag their row onto
// another, but for a row whose menu is open, whose slider would
// drag the row along. With a mouse, a right click on a row opens its menu
// at the pointer.
export function CallMembers({ denID, call, members, me, speaking, sounding, deafened, volumes, blocked, onProfile, onBlock, inCall, label, watched, previewing, identities, since, moving }) {
    const { menu, setMenu, error, render } = useMemberMenu({ denID, members, me, volumes, moving, blocked, onBlock });
    const narrow = useNarrow();
    const touch = useCoarse();
    const marks = useStaffMarks();
    if (!call?.members?.length) return null;
    // A change to the voice settings tells the call's listeners, which
    // draw this again, so the rings follow it at once.
    const ringsDeafened = deafenedRings();
    return (
        <>
            {/* Rings stand 3px out from each avatar, so rows keep 8px apart. */}
            <ul class="mb-2 ml-8 mt-1 flex flex-col gap-2 pointer-coarse:gap-0" aria-label="In the call">
                {byName(call.members, members).map((m) => {
                    const member = members.get(m.id);
                    const name = member?.display_name || 'Unknown member';
                    const off = isBlocked({ blocked }, m.id);
                    const talking = !off && rings(m, me?.id, speaking, sounding, deafened, ringsDeafened);
                    // Everyone else's row has a menu, for their volume here,
                    // and for staff's actions: muting and disconnecting when
                    // the member here outranks them, and moving anyone but
                    // the owner.
                    const other = me && m.id !== me.id;
                    const movable = other && member && isStaff(me.role) && member.role !== 'owner';
                    const open = menu?.id === m.id;
                    // Staff drag those they may move onto another voice channel.
                    const drags = movable && moving?.lift && !open ? {
                        draggable: true, onDragStart: (e) => moving.lift(e, m), onDragEnd: moving.letGo,
                    } : {};
                    const rightClicks = other && !touch ? {
                        onContextMenu: (e) => {
                            if (!ownsMenu(e.target, getSelection(), e.currentTarget)) return;
                            e.preventDefault();
                            setMenu({ id: m.id, at: narrow ? null : rightClick(e, e.currentTarget) });
                        },
                    } : {};
                    return (
                        <HoverRow as="li" key={m.id} class="group relative flex min-w-0 items-center gap-1 text-sm text-base-content/80 pointer-coarse:min-h-11"
                            data-call-member={m.id} {...drags} {...rightClicks}>
                            <button type="button" class="flex min-w-0 flex-1 items-center gap-1.5 self-stretch rounded pr-1 text-left hover:text-base-content disabled:cursor-default"
                                disabled={!member} onClick={(e) => onProfile?.(member, e.currentTarget)}>
                                {/* A block of the avatar's own size, so the ring is round. */}
                                <span class={`inline-flex shrink-0 rounded-full ring-2 ring-offset-1 ring-offset-base-200 ${talking ? 'ring-success' : 'ring-transparent'}`}>
                                    <Avatar member={member || { id: m.id }} size="sm" />
                                </span>
                                <LongName name={name} member={member} />
                                {marks && <RoleMark role={member?.role} />}
                            </button>
                            {talking && <span class="sr-only">speaking</span>}
                            <MemberMarks m={m} name={name} other={other} identities={identities} since={inCall ? since : Infinity}
                                mutedHere={volumeIn(volumes || {}, denID, m.id) === 0} blocked={off} />
                            {m.sharing && (
                                <LiveMark denID={denID} call={call} member={m} name={name} mine={m.id === me?.id} inCall={inCall} label={label}
                                    watching={!!watched?.has(m.id)} members={members} previewing={previewing} since={since} />
                            )}
                            {/* The member's own row keeps the ⋯'s room, so its marks
                                line up with the others'. */}
                            {!other && <span class="btn btn-ghost btn-xs invisible" aria-hidden="true">⋯</span>}
                            {other && (
                                <button type="button" class="btn btn-ghost btn-xs relative opacity-0 touch-room focus:opacity-100 group-hover:opacity-100 pointer-coarse:opacity-100" data-call-menu
                                    aria-label={`Options for ${name} in the call`} aria-haspopup="menu" aria-expanded={open}
                                    onClick={() => setMenu(open ? null : { id: m.id, at: null })}>⋯</button>
                            )}
                            {other && render(m)}
                        </HoverRow>
                    );
                })}
            </ul>
            {error && <StatusText kind="error" role="alert" class="ml-8">{error}</StatusText>}
        </>
    );
}

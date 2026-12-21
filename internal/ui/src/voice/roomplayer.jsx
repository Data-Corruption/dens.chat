// The room's player: YouTube's frame, driven by the page's commands, whose
// own controls change the room as the member uses them, and Dens's bar
// under it: what plays, or the member's step, then next and the room's
// buttons where it shows. room.js decides; this carries
// it out. Nothing is drawn over the frame, as YouTube's rules ask.
//
// The frame's rule (readMessage, room.js): the page hears, on its own
// window, the room's frame alone, where a message's origin is
// https://www.youtube-nocookie.com, its source that frame's window, and its
// data a JSON string of at most 32 KB. From one it reads a time and a
// length, finite, 0 to 10¹⁰ s; a state, one of the player's six; an error's
// code; an autoplay refused; whether the video is live; the video's ID,
// compared with the room's first alone; and whether the player says the
// video it names has an error, by a code that's a string, or has none, by
// null or an empty one, anything else saying neither. It keeps nothing of
// them but the length, which an end is judged by, and sends the den, of
// what reports say, an end, a refusal, and the member's act: a play, a
// pause or a time, only while the frame holds the focus the member's click
// or tap gave it. A frame made for its video counts an error alone; one the
// page has turned counts an error once the player has also named the
// room's video as having one, with no name of it as having none between,
// nor, for a refusal, a report of it playing, since the error can be the
// last video's. While it turns, a refusal is kept for the report that
// names the next video, and any other error goes.
//
// What the page tells the frame: its address once, as it's made, kept by
// its key; the handshake, listening and the events it asks for, until the
// player answers; then by command a play, a pause or a seek, and the
// room's next video to load, or to cue where the room is paused, by an ID
// and a start in whole seconds checked as an address's are. So one frame
// plays the queue, and YouTube's own fullscreen stays from video to video.
//
// The focus: the page takes it back to the stage once an act has gone, and
// HOLD after a click that made none, so each click is its own sign, and
// what the player does by itself later is the member's own. A frame in
// fullscreen keeps it. While the stage holds it, the stage answers
// YouTube's main keys itself.

import { useEffect, useReducer, useRef } from 'preact/hooks';
import { YouTubeFrame, embedURL } from '../chat/youtube.jsx';
import { FullIcon } from '../chat/files.jsx';
import { claimPlay, onPlayChange, oneAtATime, releasePlay } from '../chat/playback.js';
import { YOUTUBE, following, mayChange, readMessage, roomPosition, step, tolerance } from './room.js';
import { sendRoom } from './voice.js';

// The player sends its reports once it hears listening, and these events
// once asked for each.
const LISTENING = JSON.stringify({ event: 'listening', id: 1, channel: 'widget' });
const EVENTS = ['onStateChange', 'onError', 'onAutoplayBlocked'];
const said = (func, args) => JSON.stringify({ event: 'command', func, args, id: 1, channel: 'widget' });
// TICK is how often the page judges its player, moves the bar, and says
// listening again until the player answers, since one said before the
// frame loaded is lost.
const TICK = 1000;
// HOLD is how long the frame keeps the focus a click gave it, with no act.
const HOLD = 5000;
// GRACE is how long an act's player may stand out of step before Dens's bar
// says so: the den's answer brings it back.
const GRACE = 3000;
// KEYS are YouTube's main keys, which the stage answers while it has the
// focus: a play or a pause, and a seek by so many seconds.
const KEYS = { ' ': 0, k: 0, K: 0, ArrowLeft: -5, ArrowRight: 5, j: -10, l: 10 };

// RoomPlayer draws the room's player where it shows: 'stage', 'float' or
// 'window', the last waiting on YouTube's own play button, since the
// page's click doesn't reach that window.
export function RoomPlayer({ room, den, where, now, controls }) {
    if (!room || !den || !where) return null;
    return <Player room={room} den={den} where={where} now={now} controls={controls} />;
}

function Player({ room, den, where, now, controls = {} }) {
    const self = useRef(null);
    if (!self.current) {
        const [s] = step(following(), { t: 'room', room }, performance.now(), tolerance());
        self.current = { s, frame: null, token: {} };
    }
    const me = self.current;
    me.room = room;
    me.den = den;
    const [, redraw] = useReducer((n) => n + 1, 0);

    // holds says whether the frame has its document's focus, a member's
    // click or tap there, that document showing.
    const holds = () => {
        const f = me.frame;
        const doc = f?.ownerDocument;
        return !!doc && doc.activeElement === f && doc.visibilityState === 'visible';
    };
    // takeBack has the stage take the focus from the frame, but from a
    // frame in fullscreen, or where the member has since gone elsewhere.
    const takeBack = () => {
        const f = me.frame;
        if (!f || f.ownerDocument.activeElement !== f || f.ownerDocument.fullscreenElement === f) return;
        me.stage?.focus({ preventScroll: true });
    };

    // run takes the player on by ev, and carries out what the rules say.
    const run = (ev) => {
        const before = me.s;
        const [s, fx] = step(before, ev, performance.now(), tolerance());
        me.s = s;
        let acted = false;
        for (const e of fx) {
            if (e.post) me.frame?.contentWindow?.postMessage(said(e.post.func, e.post.args), YOUTUBE);
            else if (e.send) {
                sendRoom(e.send.t, e.send.body);
                acted ||= !!e.act;
            } else if (e.wake) setTimeout(() => me.live && run({ t: 'tick' }), e.wake + 20);
        }
        if (acted) takeBack();
        // The room's player is a video for One at a time, as it plays.
        if (s.state !== before.state) {
            if (s.state === 1) oneAtATime() && claimPlay(me.token);
            else if (s.state !== 3) releasePlay(me.token);
        }
        redraw();
    };

    const handshake = () => {
        const win = me.frame?.contentWindow;
        if (!win || me.s.answered) return;
        win.postMessage(LISTENING, YOUTUBE);
        for (const e of EVENTS) win.postMessage(said('addEventListener', [e]), YOUTUBE);
    };
    const frameRef = useRef((el) => {
        me.frame = el;
        // The focus leaves the frame's window as a click or tap goes into
        // the frame, which has it a moment after.
        const win = el?.ownerDocument?.defaultView;
        if (!win?.addEventListener || me.blurOn === win) return;
        me.unblur?.();
        const blur = () => setTimeout(() => holds() && (me.heldAt = performance.now()), 50);
        win.addEventListener('blur', blur);
        me.blurOn = win;
        me.unblur = () => win.removeEventListener('blur', blur);
    }).current;
    const stageRef = useRef((el) => {
        me.stage = el;
    }).current;

    // keys answers YouTube's main keys while the stage itself has the focus,
    // the frame's having been taken back, as Dens's bar would, once a press:
    // a voice key the member set, heard first, is theirs, and a key on a
    // button in the stage is the button's. From the member's own way, the
    // play key catches up.
    const keys = (e) => {
        if (e.target !== e.currentTarget || e.defaultPrevented || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return;
        if (e.key !== 'f' && !(e.key in KEYS)) return;
        e.preventDefault();
        if (e.repeat) return;
        if (e.key === 'f') {
            me.frame?.requestFullscreen?.()?.catch?.(() => {});
            return;
        }
        if (!mayChange(me.room, me.den)) return;
        const by = KEYS[e.key];
        if (by) run({ t: 'seek', ms: roomPosition(me.room, performance.now()) + by * 1000 });
        else run(me.s.own || me.s.behind ? { t: 'catchUp' } : { t: 'play' });
    };

    useEffect(() => run({ t: 'room', room }), [room]);

    useEffect(() => {
        // The player answers the window whose code said listening, this
        // page's, wherever the frame is drawn.
        me.live = true;
        const heard = (ev) => {
            const report = readMessage(ev, me.frame?.contentWindow, me.s.video);
            if (report) run({ t: 'heard', report, held: holds() && mayChange(me.room, me.den) });
        };
        window.addEventListener('message', heard);
        const timer = setInterval(() => {
            handshake();
            run({ t: 'tick' });
            if (!me.s.act && holds() && performance.now() - (me.heldAt || 0) > HOLD) takeBack();
        }, TICK);
        const off = onPlayChange((now) => now !== null && now !== me.token && oneAtATime() && run({ t: 'yield' }));
        return () => {
            me.live = false;
            me.unblur?.();
            window.removeEventListener('message', heard);
            clearInterval(timer);
            off();
            releasePlay(me.token);
        };
    }, []);

    const s = me.s;
    // The address is the frame's making's: a turned frame's would load it
    // again, out of fullscreen.
    if (s.frame && me.made?.key !== s.frame.key) me.made = { key: s.frame.key, src: embedURL({ id: s.frame.id, start: s.frame.start }, { api: true, play: s.frame.play }) };
    const src = s.frame && me.made.src;
    const fails = s.refused || s.failed;
    return (
        <div class="absolute inset-0 flex flex-col bg-black text-white">
            <div ref={stageRef} tabIndex={-1} class="relative min-h-0 flex-1 outline-none" data-room-stage={s.video} onKeyDown={keys}>
                {!src ? <Line>Nothing in the queue</Line> : fails ? (
                    <Line data-room-failed>
                        {s.refused ? "YouTube won't play this video here." : "YouTube's player stopped."}
                        <button type="button" class="btn btn-sm" data-room-retry onClick={() => run({ t: 'retry' })}>Try again</button>
                    </Line>
                ) : <YouTubeFrame key={s.frame.key} src={src} frameRef={frameRef} onLoad={handshake} data-room-frame={s.frame.key} />}
            </div>
            {(src || controls.queue) && <Bar room={room} s={s} where={where} may={mayChange(room, den)} run={run} now={src ? now : null} controls={controls} />}
        </div>
    );
}

// Bar is Dens's bar under the player, never on it: what plays and who
// added it, or the member's step, with Catch up or Watch; next, where the
// member may change the room; and controls, as the place has them: the
// queue's panel, with how many wait; filling the stage, while shares share
// it; and closing the room. Its buttons take a title, not a tip, which
// would open over the frame.
function Bar({ room, s, where, may, run, now, controls }) {
    const word = standing(s, room, where);
    const button = 'btn btn-ghost btn-xs shrink-0 text-white';
    const waiting = Math.max(0, (room.queue?.length || 0) - 1);
    const { queue, fill, close } = controls;
    const queueWords = queue?.open ? 'Hide the queue' : 'Show the queue';
    const fillWords = fill?.on ? 'Show the shares' : 'Fill the stage with the room';
    return (
        <div class="flex min-h-8 shrink-0 items-center gap-1 px-2 py-1 text-xs" data-room-bar>
            <span class="flex min-w-0 flex-1 items-center gap-1">
                <span class="truncate" data-room-step={word.mark}>{word.text}</span>
                {!word.text && now && (
                    <span class="min-w-0 truncate" data-room-now>
                        {now.title}
                        <span class="text-white/60"> · added by {now.by}</span>
                    </span>
                )}
            </span>
            {word.mark === 'behind' && (
                <button type="button" class="btn btn-xs" data-room-catch-up onClick={() => run({ t: 'catchUp' })}>Catch up</button>
            )}
            {word.mark === 'press' && (
                <button type="button" class="btn btn-xs" data-room-watch onClick={() => run({ t: 'catchUp' })}>Watch</button>
            )}
            {may && room.queue?.length > 0 && (
                <button type="button" class={`${button} btn-square`} data-room-next aria-label="Next" title="Next" onClick={() => run({ t: 'next' })}>
                    <NextIcon />
                </button>
            )}
            {queue && (
                <button type="button" class={`${button} gap-1 px-1.5 ${queue.open ? 'bg-white/20' : ''}`} data-room-queue aria-pressed={!!queue.open}
                    aria-label={waiting ? `Queue: ${waiting} up next` : 'Queue'} title={queueWords} onClick={queue.toggle}>
                    <QueueIcon />
                    {waiting > 0 && <span class="tabular-nums">{waiting}</span>}
                </button>
            )}
            {fill && (
                <button type="button" class={`${button} btn-square`} data-room-fill aria-pressed={!!fill.on} aria-label="Fill the stage" title={fillWords}
                    onClick={fill.toggle}>
                    <FullIcon full={fill.on} />
                </button>
            )}
            {close && (
                <button type="button" class={`${button} btn-square`} data-room-close aria-label="Close the room" title="Close the room" onClick={close}>
                    ✕
                </button>
            )}
        </div>
    );
}

// standing says the member's step, for Dens's bar: behind or out of step,
// with Catch up, but while an act of theirs settles or its den's answer is
// on its way; a play to press, where the page can't start the player, on
// the video or Watch, whose click lets the page start it: an autoplay
// refused, or the call's window until the frame has played there, its
// loads then playing by themselves; a live video; or nothing.
function standing(s, room, where) {
    if (s.behind) return { mark: 'behind', text: 'Behind the room' };
    if (s.own && !s.act && performance.now() - s.actedAt > GRACE) return { mark: 'behind', text: 'Out of step with the room' };
    if (room.playing && ((s.blocked && !s.started) || (where === 'window' && !s.played))) return { mark: 'press', text: 'Press play on the video, or Watch' };
    if (s.live) return { mark: 'live', text: 'Live' };
    return { mark: '', text: '' };
}

function Line({ children, class: extra = '', ...rest }) {
    return <div class={`absolute inset-0 flex flex-col items-center justify-center gap-2 p-4 text-center text-sm text-white/90 ${extra}`} {...rest}>{children}</div>;
}

function QueueIcon() {
    return (
        <svg viewBox="0 0 16 16" class="h-3.5 w-3.5 shrink-0" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" aria-hidden="true">
            <path d="M2.5 4h11M2.5 8h11M2.5 12h7" />
        </svg>
    );
}

function NextIcon() {
    return (
        <svg viewBox="0 0 16 16" class="h-3.5 w-3.5 shrink-0" fill="currentColor" aria-hidden="true">
            <path d="M3 2.8v10.4L10.5 8zM11.5 3h2v10h-2z" />
        </svg>
    );
}

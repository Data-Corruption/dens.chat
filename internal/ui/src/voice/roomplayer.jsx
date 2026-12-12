// The room's player: YouTube's frame, driven by the page's commands, Dens's
// bar under it, which changes the room, and the player's notices. room.js
// decides; this carries it out.
//
// The frame's rule (readMessage, room.js): the page hears, on its own
// window, the room's frame alone, where a message's origin is
// https://www.youtube-nocookie.com, its source that frame's window, and its
// data a JSON string of at most 32 KB. From one it reads a time and a
// length, finite, 0 to 10¹⁰ s; a state, one of the player's six; an error's
// code; an autoplay refused; whether the video is live; and the video's ID,
// compared with the room's first alone. It keeps nothing of them but the
// length, which the seek bar draws, and sends the den nothing a report says
// but an end and a refusal.

import { useEffect, useReducer, useRef, useState } from 'preact/hooks';
import { YouTubeFrame, embedURL } from '../chat/youtube.jsx';
import { claimPlay, onPlayChange, oneAtATime, releasePlay } from '../chat/playback.js';
import { PlayIcon } from '../ui/icons.jsx';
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

// RoomPlayer draws the room's player where it shows: 'stage', 'float' or
// 'window', the last asking for a click there before it plays, since the
// page's click doesn't reach that window.
export function RoomPlayer({ room, den, where }) {
    if (!room || !den || !where) return null;
    return <Player room={room} den={den} where={where} />;
}

function Player({ room, den, where }) {
    const self = useRef(null);
    if (!self.current) {
        const [s] = step(following(), { t: 'room', room }, performance.now(), tolerance());
        self.current = { s, frame: null, token: {} };
    }
    const me = self.current;
    const [, redraw] = useReducer((n) => n + 1, 0);
    const [clicked, setClicked] = useState(where !== 'window');
    // drag is where the member holds the seek bar, which the room's
    // position doesn't move until they let go.
    const [drag, setDrag] = useState(null);

    // run takes the player on by ev, and carries out what the rules say.
    const run = (ev) => {
        const before = me.s;
        const [s, fx] = step(before, ev, performance.now(), tolerance());
        me.s = s;
        for (const e of fx) {
            if (e.post) me.frame?.contentWindow?.postMessage(said(e.post.func, e.post.args), YOUTUBE);
            else if (e.send) sendRoom(e.send.t, e.send.body);
        }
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
    }).current;

    useEffect(() => run({ t: 'room', room }), [room]);

    useEffect(() => {
        // The player answers the window whose code said listening, this
        // page's, wherever the frame is drawn.
        const heard = (ev) => {
            const report = readMessage(ev, me.frame?.contentWindow, me.s.video);
            if (report) run({ t: 'heard', report });
        };
        window.addEventListener('message', heard);
        const timer = setInterval(() => {
            handshake();
            run({ t: 'tick' });
        }, TICK);
        const off = onPlayChange((now) => now !== null && now !== me.token && oneAtATime() && run({ t: 'yield' }));
        return () => {
            window.removeEventListener('message', heard);
            clearInterval(timer);
            off();
            releasePlay(me.token);
        };
    }, []);

    const s = me.s;
    const src = s.frame && embedURL({ id: s.frame.id, start: s.frame.start }, { api: true, play: s.frame.play });
    const fails = s.refused || s.failed;
    const watch = () => {
        setClicked(true);
        run({ t: 'catchUp' });
    };
    return (
        <div class="absolute inset-0 flex flex-col bg-black text-white">
            <div class="relative min-h-0 flex-1" data-room-stage={s.video}>
                {src ? <YouTubeFrame key={s.frame.key} src={src} frameRef={frameRef} onLoad={handshake} data-room-frame="" /> : <Line>Nothing in the queue</Line>}
                {src && fails && (
                    <Line class="bg-black/80" data-room-failed>
                        {s.refused ? "YouTube won't play this video here." : "YouTube's player stopped."}
                        <button type="button" class="btn btn-sm" data-room-retry onClick={() => run({ t: 'retry' })}>Try again</button>
                    </Line>
                )}
                {src && !fails && ((!clicked && !s.started) || s.blocked) && (
                    <button type="button" class="absolute inset-0 flex size-full cursor-pointer flex-col items-center justify-center gap-2 bg-black/60 text-sm font-medium"
                        data-room-click onClick={watch}>
                        <PlayIcon size="h-8 w-8" />
                        Click to watch
                    </button>
                )}
                {src && !fails && (s.own || s.behind) && (
                    <div class="absolute left-2 top-2 flex items-center gap-2 rounded bg-black/70 py-1 pl-2 pr-1 text-xs" data-room-behind>
                        {s.behind ? 'Behind the room' : 'Out of step with the room'}
                        <button type="button" class="btn btn-xs" data-room-catch-up onClick={() => run({ t: 'catchUp' })}>Catch up</button>
                    </div>
                )}
            </div>
            {src && <Bar room={room} s={s} may={mayChange(room, den)} drag={drag} setDrag={setDrag} run={run} />}
        </div>
    );
}

// Bar is Dens's own bar, which changes the room where the member may and
// shows where it stands otherwise. Its seek bar spans the length the frame
// reported; a live video has none.
function Bar({ room, s, may, drag, setDrag, run }) {
    const at = Math.min(roomPosition(room, performance.now()), s.length || Infinity);
    const live = s.live && room.playing;
    const play = live ? (s.own ? 'Back to the live edge' : 'Pause, for you alone') : room.playing ? 'Pause' : 'Play';
    const button = 'btn btn-ghost btn-xs btn-square shrink-0 text-white';
    return (
        <div class="flex shrink-0 items-center gap-2 px-2 py-1" data-room-bar>
            <button type="button" class={button} data-room-play aria-pressed={!!room.playing} aria-label={play} title={play} disabled={!may}
                onClick={() => run({ t: 'play' })}>
                {room.playing ? <PauseIcon /> : <PlayIcon />}
            </button>
            {s.live ? <span class="min-w-0 flex-1 text-xs font-semibold uppercase">Live</span> : (
                <input type="range" class="range range-xs min-w-0 flex-1" data-room-seek min="0" max={s.length} step="1000" value={drag ?? at}
                    aria-label="Seek" disabled={!may || !(s.length > 0)}
                    onInput={(e) => setDrag(Number(e.currentTarget.value))}
                    onChange={(e) => {
                        setDrag(null);
                        run({ t: 'seek', ms: Number(e.currentTarget.value) });
                    }} />
            )}
            {!s.live && <span class="shrink-0 text-xs tabular-nums">{clock(drag ?? at)}{s.length > 0 && ` / ${clock(s.length)}`}</span>}
            <button type="button" class={button} data-room-next aria-label="Next" title="Next" disabled={!may} onClick={() => run({ t: 'next' })}>
                <NextIcon />
            </button>
        </div>
    );
}

// clock reads ms as a video's time: 4:05, or 1:02:03.
function clock(ms) {
    const all = Math.floor(Math.max(0, ms) / 1000);
    const h = Math.floor(all / 3600);
    const m = Math.floor(all / 60) % 60;
    const sec = String(all % 60).padStart(2, '0');
    return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
}

function Line({ children, class: extra = '', ...rest }) {
    return <div class={`absolute inset-0 flex flex-col items-center justify-center gap-2 p-4 text-center text-sm text-white/90 ${extra}`} {...rest}>{children}</div>;
}

function PauseIcon() {
    return (
        <svg viewBox="0 0 16 16" class="h-3.5 w-3.5 shrink-0" fill="currentColor" aria-hidden="true">
            <path d="M4 2.5h3v11H4zM9 2.5h3v11H9z" />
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

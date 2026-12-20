// YouTube's players. With them on, a message's YouTube links get
// covers under it: each video's picture, title and channel, which the local
// service fetched, the title and channel linking to them on YouTube,
// and a play button that swaps in YouTube's own player, in the
// same box, of the size the member chose in Appearance. One plays at a
// time. A Short's box is portrait, and its picture is the Short's own.
//
// The player is a frame from youtube-nocookie.com, sandboxed: it can't
// navigate the page, and its popups can't reach it. Its address is built
// here, from a video ID and a start time checked here. A message's player
// is told nothing, and the page listens to nothing it says; a room's
// (voice/roomplayer.jsx) is driven and read, under the rule its own header
// states.

import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { api } from '../core/api.js';
import { onYouTubePlayers, youTubePlayers } from './links.js';
import { videosIn } from './markdown.jsx';
import { claimPlay, isPlaying, onPlayChange, releasePlay } from './playback.js';
import { PLAYERS, playerBox, useShownWidth } from '../appearance/sizes.js';

export const SANDBOX = 'allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox';
export const ALLOW = 'autoplay; encrypted-media; picture-in-picture; fullscreen';

const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;

// videoID says whether s is a YouTube video's ID, as the den checks one.
export function videoID(s) {
    return typeof s === 'string' && VIDEO_ID.test(s);
}

// embedURL is the address of YouTube's player for a video, or null for an
// ID that isn't one. A message's plays at once, since the member clicked to
// play it; a room's (api) takes the page's commands and reports to it, and
// plays at once only where the room plays. start is whole seconds.
export function embedURL({ id, start }, { api = false, play = true } = {}) {
    if (!videoID(id)) return null;
    const query = [];
    if (play) query.push('autoplay=1');
    if (api) query.push('enablejsapi=1');
    if (Number.isSafeInteger(start) && start > 0) query.push(`start=${start}`);
    return `https://www.youtube-nocookie.com/embed/${id}${query.length ? `?${query.join('&')}` : ''}`;
}

// YouTubeFrame is YouTube's player at src, a message's or a room's,
// filling its box, with any data- marks the checks find it by. Its
// referrer is the page's origin, which the player needs; the page itself
// sends none.
export function YouTubeFrame({ src, title, frameRef, onLoad, ...rest }) {
    const marks = Object.fromEntries(Object.entries(rest).filter(([k]) => k.startsWith('data-')));
    return (
        <iframe
            {...marks}
            ref={frameRef}
            class="absolute inset-0 size-full"
            title={title || 'YouTube video'}
            sandbox={SANDBOX}
            allow={ALLOW}
            referrerpolicy="strict-origin-when-cross-origin"
            src={src}
            onLoad={onLoad}
        />
    );
}

export function watchURL({ id, start, short }) {
    if (short) return `https://www.youtube.com/shorts/${id}`;
    return `https://www.youtube.com/watch?v=${id}${start > 0 ? `&t=${start}` : ''}`;
}

// pictureURL is where a cover's picture comes from: the local service,
// which fetched it from YouTube, a larger one for a player past Small.
export function pictureURL({ id, short }, size = 400) {
    return `/api/youtube/${id}/${short ? 'portrait' : size <= 400 ? 'thumb' : 'large'}`;
}

// Videos shows the covers of a message's YouTube links, after its files,
// while this browser has players on.
export function Videos({ text }) {
    const [on, setOn] = useState(youTubePlayers);
    useEffect(() => onYouTubePlayers(setOn), []);
    const videos = useMemo(() => (on ? videosIn(text) : []), [on, text]);
    if (!videos.length) return null;
    return (
        <div class="mt-1 flex flex-col gap-1">
            {videos.map((v) => <Player key={v.id} video={v} />)}
        </div>
    );
}

// Player is a video's cover, which becomes YouTube's player when clicked.
// Both take one box, sized before anything in it loads, so the message
// list never moves. The cover asks about its video once it comes on screen,
// since YouTube hears of each video asked about.
function Player({ video }) {
    const size = useShownWidth(PLAYERS);
    const sized = playerBox(size, video.short);
    const self = useRef(null);
    if (!self.current) self.current = {};
    const box = useRef(null);
    const [, rerender] = useState(0);
    const [seen, setSeen] = useState(false);
    const [about, setAbout] = useState(null);

    useEffect(() => {
        const stop = onPlayChange(() => rerender((n) => n + 1));
        return () => {
            stop();
            // A video stops with its message, when that leaves the list or
            // its channel closes, and doesn't start again when it's back.
            releasePlay(self.current);
        };
    }, []);

    useEffect(() => {
        const observer = new IntersectionObserver((entries) => {
            if (entries.some((e) => e.isIntersecting)) {
                setSeen(true);
                observer.disconnect();
            }
        });
        observer.observe(box.current);
        return () => observer.disconnect();
    }, []);

    useEffect(() => {
        if (!seen) return undefined;
        let live = true;
        api.get(`/api/youtube/${video.id}`)
            .then((v) => live && setAbout({ ...v, found: true }))
            .catch((e) => live && setAbout(e.status === 404 ? { missing: true } : { failed: true }));
        return () => {
            live = false;
        };
    }, [seen, video.id]);

    let inside;
    if (isPlaying(self.current)) {
        inside = <YouTubeFrame title={about?.title} src={embedURL(video)} />;
    } else if (about?.missing) {
        inside = <Notice>YouTube doesn't have this video.</Notice>;
    } else if (about?.found && !about.playable) {
        inside = (
            <>
                <Picture video={video} size={size} dim />
                <Notice>
                    This video plays only on YouTube.
                    <a href={watchURL(video)} target="_blank" rel="noopener noreferrer nofollow" class="link font-medium text-white">
                        Watch it there
                    </a>
                </Notice>
            </>
        );
    } else {
        inside = <Cover video={video} about={about} size={size} onPlay={() => claimPlay(self.current)} />;
    }
    return (
        <div ref={box} data-video={video.id} style={{ width: `${sized.width}px` }} class={`relative ${sized.ratio} max-w-full overflow-hidden rounded bg-black`}>
            {inside}
        </div>
    );
}

// channelURL is the address a cover links its channel's name to, which
// the service keeps only on YouTube's own site; the page takes no other
// either.
export function channelURL(about) {
    const url = about?.channel_url;
    return typeof url === 'string' && url.startsWith('https://www.youtube.com/') ? url : null;
}

// Cover is what a video shows until it plays: its picture under a play
// button that fills the box, and its title and channel laid over that, as
// links to the video and the channel on YouTube, each opening a new tab as
// a message's links do. A link can't sit in a button, so the words
// lie over it, taking the pointer only where they are, and a click
// anywhere else on the cover plays the video. Each takes 24 pixels of
// height, a finger's least. The button's group is named, since the
// message's row is a group too, whose hover would light the play button
// under the words.
export function Cover({ video, about, size, onPlay }) {
    const channel = channelURL(about);
    return (
        <>
            <button type="button" class="group/play absolute inset-0 size-full cursor-pointer" onClick={onPlay} aria-label={`Play ${about?.title || 'the YouTube video'}`}>
                {about?.found && <Picture video={video} size={size} />}
                <span class="absolute left-1/2 top-1/2 flex h-12 w-17 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-2xl bg-black/70 transition-colors group-hover/play:bg-[#f00] group-focus-visible/play:bg-[#f00]">
                    <svg viewBox="0 0 24 24" class="size-7 fill-white" aria-hidden="true">
                        <path d="M8 5.5v13l11-6.5z" />
                    </svg>
                </span>
            </button>
            {about?.title && (
                <div class="pointer-events-none absolute inset-x-0 top-0 flex flex-col items-start bg-linear-to-b from-black/80 via-black/50 to-transparent px-3 pb-6 pt-2 text-white">
                    <a href={watchURL(video)} target="_blank" rel="noopener noreferrer nofollow" class="link pointer-events-auto max-w-full truncate text-sm font-semibold leading-6 text-white">
                        {about.title}
                    </a>
                    {about.channel && (channel ? (
                        <a href={channel} target="_blank" rel="noopener noreferrer nofollow" class="link pointer-events-auto max-w-full truncate text-xs leading-6 text-white/80">
                            {about.channel}
                        </a>
                    ) : (
                        <span class="max-w-full truncate text-xs leading-6 text-white/80">{about.channel}</span>
                    ))}
                </div>
            )}
        </>
    );
}

function Picture({ video, size, dim }) {
    return (
        <img
            src={pictureURL(video, size)}
            alt=""
            class={`absolute inset-0 size-full object-cover ${dim ? 'opacity-40' : ''}`}
            draggable={false}
            onError={(e) => {
                e.currentTarget.hidden = true;
            }}
        />
    );
}

function Notice({ children }) {
    return <div class="absolute inset-0 flex flex-col items-center justify-center gap-1 p-4 text-center text-sm text-white/90">{children}</div>;
}

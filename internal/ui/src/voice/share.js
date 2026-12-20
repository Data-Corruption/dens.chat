// Screen share's rules, apart from the page's call so the tests can
// check them: what the page asks the browser to capture and send, within
// the den's limits and the member's choices; which sections of the den's
// offers carry the page's screen and its sound; who shares and watches in
// a call; what a refusal says; which app's sound is the page's own
// browser's; and a watcher's answer, which asks for a share's sound in
// stereo.

// A member's choices, which the browser keeps: the share's size, as the
// height of a 16:9 picture, its frame rate, whether it suits text or
// motion, and whether it carries sound where the browser can share it.
export const SHARE_DEFAULTS = { height: 1080, fps: 30, hint: 'detail', sound: true };
export const HEIGHTS = [720, 1080, 1440, 2160];
export const RATES = [15, 30, 60];
const HINTS = ['detail', 'motion'];

// MAX_WATCHING is how many shares a member watches at once.
export const MAX_WATCHING = 4;

// A watched share plays at its level, which the browser keeps by den and
// sharer, so a loud sharer starts turned down every time; muting it plays
// 0, and unmuting goes back to the level. A level is above 0 and at most
// full, in steps of 5%, and full unless kept.

const levelKey = (den, member) => `${den}:${member}`;
const step = (v) => Math.min(1, Math.max(0, Math.round(Number(v) * 20) / 20)) || 0;

/** readShareLevels reads the levels the browser kept, skipping anything
    that isn't one */
export function readShareLevels(text) {
    let kept;
    try {
        kept = JSON.parse(text || '{}');
    } catch {
        return {};
    }
    const out = {};
    if (!kept || typeof kept !== 'object' || Array.isArray(kept)) return out;
    for (const [key, v] of Object.entries(kept)) {
        if (typeof v === 'number' && v > 0 && v < 1) out[key] = step(v) || 0.05;
    }
    return out;
}

/** shareLevel is how loud a den's sharer plays as a watch of them starts */
export function shareLevel(levels, den, member) {
    return levels[levelKey(den, member)] ?? 1;
}

/** withShareLevel returns the levels with a sharer's set; full drops out */
export function withShareLevel(levels, den, member, level) {
    const next = { ...levels };
    if (level >= 1) delete next[levelKey(den, member)];
    else next[levelKey(den, member)] = level;
    return next;
}

// A share the member muted starts muted the next time it's watched, which
// the browser keeps by den and sharer beside its level, as the keys of an
// object each holding true; one unmuted drops out.

/** readShareMutes reads the mutes the browser kept, skipping anything
    that isn't one */
export function readShareMutes(text) {
    let kept;
    try {
        kept = JSON.parse(text || '{}');
    } catch {
        return {};
    }
    const out = {};
    if (!kept || typeof kept !== 'object' || Array.isArray(kept)) return out;
    for (const [key, v] of Object.entries(kept)) {
        if (v === true) out[key] = true;
    }
    return out;
}

/** shareMuted says whether a den's sharer starts muted as a watch of them
    starts */
export function shareMuted(mutes, den, member) {
    return Object.hasOwn(mutes, levelKey(den, member));
}

/** withShareMute returns the mutes with a sharer's set, or dropped */
export function withShareMute(mutes, den, member, on) {
    const next = { ...mutes };
    if (on) next[levelKey(den, member)] = true;
    else delete next[levelKey(den, member)];
    return next;
}

// A share the page was watching as it ended is watched again by itself
// where its sharer starts another within WATCH_AGAIN, in the same call:
// the member chose it once, and a sharer who restarts shouldn't cost each
// watcher a click. The call keeps those shares by sharer, each with its
// label and when it ended, by a clock that only runs forward.
export const WATCH_AGAIN = 5 * 60 * 1000;

/** startedAgain takes out of ended those whose time ran out at now, and
    those whose sharer is among sharing, which it returns to watch again:
    each is tried once */
export function startedAgain(ended, sharing, now) {
    const out = [];
    for (const [member, e] of [...ended]) {
        if (now - e.at > WATCH_AGAIN) {
            ended.delete(member);
        } else if (sharing.includes(member)) {
            ended.delete(member);
            out.push({ member, label: e.label });
        }
    }
    return out;
}

/** slidShare is a watched share's volume and level as its slider sets
    the volume: a volume above 0 is its level from then on */
export function slidShare(w, volume) {
    const v = step(volume);
    return { volume: v, level: v > 0 ? v : w.level };
}

/** toggledShare is a watched share's volume once muted, or unmuted to its
    level */
export function toggledShare(w) {
    return w.volume === 0 ? w.level : 0;
}

// readShare reads the choices the browser kept, falling back to the
// defaults for anything that isn't one.
export function readShare(text) {
    let kept;
    try {
        kept = JSON.parse(text || '{}');
    } catch {
        kept = {};
    }
    if (!kept || typeof kept !== 'object' || Array.isArray(kept)) kept = {};
    return {
        height: HEIGHTS.includes(kept.height) ? kept.height : SHARE_DEFAULTS.height,
        fps: RATES.includes(kept.fps) ? kept.fps : SHARE_DEFAULTS.fps,
        hint: HINTS.includes(kept.hint) ? kept.hint : SHARE_DEFAULTS.hint,
        sound: typeof kept.sound === 'boolean' ? kept.sound : SHARE_DEFAULTS.sound,
    };
}

// shareQuality is what a share goes at: the member's choices, each held to
// the den's limits, and the den's bitrate.
export function shareQuality(limits, prefs) {
    return {
        height: Math.min(prefs.height, limits.share_height),
        fps: Math.min(prefs.fps, limits.share_fps),
        bitrate: limits.share_bitrate,
    };
}

// fitPixels scales a surface of width × height down, keeping its shape,
// until it has no more pixels than a 16:9 picture of height cap: 1080
// allows as many as 1920 × 1080, whether the surface is ultrawide or
// standing on end. It never scales up. scale is how much smaller each side
// gets, which a sender's scaleResolutionDownBy takes.
export function fitPixels(width, height, cap) {
    const most = Math.round((cap * 16) / 9) * cap;
    if (!(width > 0 && height > 0) || width * height <= most) return { width, height, scale: 1 };
    const scale = Math.sqrt((width * height) / most);
    // Encoders take even sizes.
    const even = (n) => Math.max(2, Math.floor(n / 2) * 2);
    return { width: even(width / scale), height: even(height / scale), scale };
}

// displayOptions is what getDisplayMedia is asked for: the frame rate, and
// sound if the member wants it, without the call's own voices, which
// restrictOwnAudio keeps out of a system's sound, and without processing
// meant for a microphone. The Dens tab stays out of the picker, since
// sharing it would show the page inside itself.
export function displayOptions(quality, sound) {
    return {
        video: { frameRate: { ideal: quality.fps, max: quality.fps } },
        audio: sound ? { echoCancellation: false, noiseSuppression: false, autoGainControl: false, restrictOwnAudio: true } : false,
        selfBrowserSurface: 'exclude',
        surfaceSwitching: 'include',
        systemAudio: sound ? 'include' : 'exclude',
        windowAudio: sound ? 'window' : 'exclude',
        monitorTypeSurfaces: 'include',
    };
}

// receivingSections finds the sections of an offer the den receives on
// besides the microphone's, which is always the first: the video section
// for the member's screen, and the second audio section for its sound.
// Either is null until the den adds it, at the member's first share.
export function receivingSections(sdp) {
    const found = { screen: null, sound: null };
    let audio = 0;
    for (const section of String(sdp).split(/\r?\nm=/).slice(1)) {
        const kind = section.slice(0, section.indexOf(' '));
        const mid = /\r?\na=mid:([^\r\n]+)/.exec(section)?.[1];
        if (!mid || !/\r?\na=recvonly(\r|\n|$)/.test(section)) continue;
        if (kind === 'video' && found.screen === null) found.screen = mid;
        if (kind === 'audio' && ++audio === 2) found.sound = mid;
    }
    return found;
}

// screenOwner says whose share a stream is: the den names a share's stream
// for its member, as "screen-<member ID>". It's '' for any other stream.
export function screenOwner(streamID) {
    const m = /^screen-([1-9][0-9]{0,18})$/.exec(String(streamID));
    return m ? m[1] : '';
}

// sharersIn lists who shares in a call, and watchersOf who watches a
// member's share.
export function sharersIn(call) {
    return (call?.members || []).filter((m) => m.sharing).map((m) => m.id);
}

export function watchersOf(call, member) {
    return (call?.members || []).filter((m) => (m.watching || []).includes(member)).map((m) => m.id);
}

// sharingAcross counts who shares in a den's calls the page can see.
export function sharingAcross(calls) {
    return (calls || []).reduce((n, c) => n + sharersIn(c).length, 0);
}

// shareBlocked says why the member can't start a share now, before they
// pick anything, or '' when they can: the den allows none, or as many
// share as it allows. The den checks again all the same.
export function shareBlocked(limits, calls) {
    if (!limits) return '';
    if (limits.shares === 0) return "This den doesn't allow screen sharing.";
    const n = sharingAcross(calls);
    if (n >= limits.shares) return limits.shares === 1 ? 'Someone is sharing already, and the den allows one share at a time.' : `${n} people are sharing, as many as the den allows at once.`;
    return '';
}

// refusalText says why the den refused a share or a watch.
export function refusalText(what, reason, limits) {
    if (what === 'share') {
        switch (reason) {
            case 'off':
                return "This den doesn't allow screen sharing.";
            case 'full':
                return limits?.shares === 1 ? 'Someone else started sharing first; the den allows one share at a time.' : 'As many people are sharing as the den allows.';
            case 'staff_muted':
                return "Staff muted you, so you can't share your screen until they lift it.";
            case 'rate_limited':
                return "You're doing that too fast. Wait a moment and try again.";
        }
        return "The den couldn't start your share.";
    }
    switch (reason) {
        case 'full':
            return `That share has as many viewers as the den allows${limits ? ` (${limits.share_viewers})` : ''}, or you're watching ${MAX_WATCHING} already.`;
        case 'not_sharing':
            return 'That share has ended.';
        case 'rate_limited':
            return "You're doing that too fast. Wait a moment and try again.";
    }
    return "The den couldn't show you that share.";
}

// SOUND_BITRATE is the bitrate of a den's soundboard's sounds.
export const SOUND_BITRATE = 64000;

// SEALING is what sealing a voice costs it: SFrame's header and
// tag, about 22 bytes on each frame, 50 a second.
export const SEALING = 9000;

// shareCost is what a den's limits cost its upload at most, in bits a
// second: video, every share at its bitrate to every viewer it may have;
// voice, a full call at bitrate while two members talk, each sealed; and
// with a soundboard, a sound to everyone in that call; with about
// a fifth more for the packets' headers.
export function shareCost(limits, voiceBitrate, soundboard = false) {
    const video = limits.shares * limits.share_viewers * limits.share_bitrate * 1.05;
    const voice = 2 * Math.max(0, limits.members - 1) * (voiceBitrate * 1.2 + SEALING);
    const sounds = soundboard ? limits.members * SOUND_BITRATE * 1.2 : 0;
    return { video, voice, sounds };
}

// mbps writes bits a second as megabits, to one place under 10.
export function mbps(bits) {
    const n = bits / 1e6;
    return n < 10 ? `${Math.round(n * 10) / 10} Mbps` : `${Math.round(n)} Mbps`;
}

// uploadNeeded is the upload a den's calls take at full load, video and
// voice together, and the soundboard's sounds, which the
// owner's settings show as the limits change.
export function uploadNeeded(limits, voiceBitrate, soundboard = false) {
    const cost = shareCost(limits, voiceBitrate, soundboard);
    return cost.video + cost.voice + cost.sounds;
}

// CALL_PRESETS are the call limits an owner chooses from before setting
// each one: a new den's, for a small group, and room for a large
// one, which takes a fast upload.
export const CALL_PRESETS = {
    small: { members: 15, callers: 30, shares: 1, share_viewers: 8, share_bitrate: 2_000_000, share_height: 1080, share_fps: 30 },
    large: { members: 30, callers: 60, shares: 2, share_viewers: 15, share_bitrate: 2_000_000, share_height: 1080, share_fps: 30 },
};

// presetOf names the preset a den's call limits match, or custom.
export function presetOf(limits) {
    for (const [name, preset] of Object.entries(CALL_PRESETS)) {
        if (Object.keys(preset).every((key) => limits[key] === preset[key])) return name;
    }
    return 'custom';
}

// shareAudio says what Share audio does in a browser on a system:
// a Chromium-based browser shares a tab's sound, and on Windows the whole
// computer's, without the call's voices; Firefox shares none. Where the
// shortcut helper reads one app's sound (app), any browser shares that
// too, picked in the share's row.
export function shareAudio(browser, system, app = false) {
    if (browser === 'firefox') {
        return app ? { supported: true, text: "An app's audio, picked while you share." } : { supported: false, text: "Firefox can't share audio." };
    }
    if (system === 'windows') {
        return {
            supported: true,
            text: app ? "A tab's audio, this computer's without the call, or an app's." : "A tab's audio, or this computer's without the call.",
        };
    }
    return { supported: true, text: app ? "A tab's audio, or an app's, picked while you share." : "A tab's audio." };
}

// Each browser family's names, which an app's whole name must be, in lower
// case without .exe and its release channel's and package's endings, as
// "Brave Browser Beta" has two, so a game named with a browser's word
// stays a game: the browser Dens is in
// plays the call's voices, so an app of its family sends the call back out
// to itself. Firefox's forks describe themselves as Firefox.
const OWN_NAMES = {
    firefox: ['firefox', 'mozilla firefox', 'librewolf', 'waterfox', 'floorp', 'zen', 'icecat'],
    chromium: ['chrome', 'google chrome', 'google-chrome', 'chromium', 'msedge', 'microsoft edge', 'microsoft-edge', 'edge', 'brave', 'vivaldi', 'opera', 'thorium', 'arc'],
};
const CHANNEL = /( browser|-browser|-bin|-stable| stable|-beta| beta| dev|-dev|-unstable| unstable| nightly|-nightly| canary|-snapshot| snapshot| developer edition|-esr| esr)$/;

/** ownBrowser says whether an app's name is one of the family of the
    browser whose user agent this is: its own sound, the call's voices
    among it. */
export function ownBrowser(name, userAgent) {
    // A headless Chromium names itself HeadlessChrome.
    const family = /\bFirefox\//.test(userAgent) ? 'firefox' : /(Chrome|Chromium)\//.test(userAgent) ? 'chromium' : '';
    if (!family) return false;
    let bare = String(name).toLowerCase().replace(/\.exe$/, '');
    for (let was = ''; was !== bare; ) {
        was = bare;
        bare = bare.replace(CHANNEL, '');
    }
    return OWN_NAMES[family].includes(bare);
}

// stereoAnswer is an answer to a den's offer that asks for each share's
// sound in stereo, which Chromium's own leaves out of the section it
// receives one on, so it decodes it in mono: each Opus payload of an audio
// section the den sends on, a=sendonly, whose offer names a share's stream
// gains stereo=1. Every other byte stays, its line ends too, and an answer
// that asks for it already comes back as it was.
export function stereoAnswer(answer, offer) {
    const shares = new Set();
    for (const lines of sectionsOf(String(offer).split(/\r?\n/))) {
        const mid = valueOf(lines, 'a=mid:');
        const stream = valueOf(lines, 'a=msid:').split(' ')[0];
        if (lines[0].startsWith('m=audio ') && mid && screenOwner(stream) && lines.includes('a=sendonly')) shares.add(mid);
    }
    if (!shares.size) return answer;
    const eol = answer.includes('\r\n') ? '\r\n' : '\n';
    const out = [];
    for (const lines of sectionsOf(answer.split(eol))) {
        if (!lines[0].startsWith('m=audio ') || !shares.has(valueOf(lines, 'a=mid:'))) {
            out.push(...lines);
            continue;
        }
        // Firefox writes a payload's fmtp before its rtpmap, so the
        // section's Opus payloads come first.
        const opus = lines.map((l) => /^a=rtpmap:(\d+) opus\/48000\/2$/i.exec(l)?.[1]).filter(Boolean);
        const fmtp = (l, pt) => l === `a=fmtp:${pt}` || l.startsWith(`a=fmtp:${pt} `);
        for (const line of lines) {
            out.push(opus.some((pt) => fmtp(line, pt)) ? withStereo(line) : line);
            // A payload with no parameters of its own gains a line for it.
            const listed = /^a=rtpmap:(\d+) /.exec(line)?.[1];
            if (opus.includes(listed) && !lines.some((l) => fmtp(l, listed))) out.push(`a=fmtp:${listed} stereo=1`);
        }
    }
    return out.join(eol);
}

// sectionsOf cuts a description's lines at each m= line, the session's
// own lines first.
function sectionsOf(lines) {
    const out = [[]];
    for (const line of lines) {
        if (line.startsWith('m=')) out.push([]);
        out.at(-1).push(line);
    }
    return out.filter((s) => s.length);
}

// valueOf is what a section's first line that starts with key says, or ''.
function valueOf(lines, key) {
    const line = lines.find((l) => l.startsWith(key));
    return line ? line.slice(key.length).trim() : '';
}

// withStereo is an fmtp line saying stereo=1, as a parameter of its own,
// so sprop-stereo, which says what the sender sends, counts for nothing.
function withStereo(line) {
    const at = line.indexOf(' ');
    if (at < 0) return `${line} stereo=1`;
    const params = line.slice(at + 1).split(';');
    const i = params.findIndex((p) => p.trim().toLowerCase().startsWith('stereo='));
    if (i >= 0 && params[i].trim() === 'stereo=1') return line;
    if (i >= 0) params[i] = 'stereo=1';
    else params.push('stereo=1');
    return `${line.slice(0, at + 1)}${params.filter((p) => p.trim() !== '').join(';')}`;
}

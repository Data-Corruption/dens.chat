// The room's fullscreen spike: writes the page's tests' copies of its
// records, under internal/ui/test/testdata/player, as M28's are kept: the
// deliveries with the fields the room reads alone, the events it
// subscribes to, the commands that aren't the handshake's, and the
// driver's marks; a message a line. Spike code.
//
//   node spikes/m30-room-fullscreen/trim.mjs
import fs from 'node:fs';
import path from 'node:path';

const here = path.dirname(new URL(import.meta.url).pathname);
const from = (name) => JSON.parse(fs.readFileSync(path.join(here, 'fixtures', `${name}.json`), 'utf8'));
const dest = path.join(here, '../../internal/ui/test/testdata/player');

const EVENTS = new Set(['initialDelivery', 'infoDelivery', 'onStateChange', 'onError', 'onAutoplayBlocked', 'onReady', 'alreadyInitialized']);
const COMMANDS = new Set(['loadVideoById', 'cueVideoById', 'pauseVideo', 'playVideo', 'seekTo', 'setVolume', 'mute', 'unMute']);

// message keeps of a message what the room reads, or nothing.
function message(m, { sound }) {
    const d = m.data;
    if (!d || typeof d !== 'object' || !EVENTS.has(d.event)) return null;
    let data = d;
    if (d.event === 'infoDelivery' || d.event === 'initialDelivery') {
        if (!d.info || typeof d.info !== 'object') return null;
        const info = {};
        for (const k of ['playerState', 'currentTime', 'duration']) if (k in d.info) info[k] = d.info[k];
        if (sound) for (const k of ['muted', 'volume']) if (k in d.info) info[k] = d.info[k];
        if (d.info.videoData && typeof d.info.videoData === 'object') {
            info.videoData = {};
            for (const k of ['video_id', 'isLive', 'errorCode']) if (k in d.info.videoData) info.videoData[k] = d.info.videoData[k];
        }
        if (!Object.keys(info).length) return null;
        data = { event: d.event, info, channel: d.channel, id: d.id };
    }
    const kept = { ms: m.ms };
    if (m.frame !== undefined) kept.frame = m.frame;
    if (m.key !== undefined) kept.frame = m.key;
    if (m.inFrame || m.held) kept.inFrame = true;
    if (m.fs === 'frame' || m.fs === true) kept.fullscreen = true;
    kept.data = data;
    return kept;
}

// write keeps of a record what lies in the stretches named by their
// marks' labels, [from, to), or all of it; its times stay the record's.
function write(source, name, { note, video, spans, sound = false, more = {} }) {
    const fx = from(source);
    const at = (label) => {
        const m = fx.marks.find((x) => x.label === label || x.label.startsWith(label));
        if (!m) throw new Error(`${source} has no mark ${label}`);
        return m.ms;
    };
    const edge = (x, none) => (x === null ? none : typeof x === 'number' ? x : at(x));
    const ranges = spans ? spans.map(([a, b]) => [edge(a, -Infinity), edge(b, Infinity)]) : [[-Infinity, Infinity]];
    const within = (x) => ranges.some(([a, b]) => x.ms >= a && x.ms < b);
    const sent = fx.sent.filter(within).filter((s) => s.data.event === 'listening' || COMMANDS.has(s.data.func));
    const marks = fx.marks.filter(within).map((m) => ({ ms: m.ms, label: m.label }));
    // A record starts at its first frame's making: what the frame of the
    // record before still said as that one was saved isn't this one's.
    const first = fx.marks.find((m) => m.label.startsWith('fresh frame'))?.ms ?? -Infinity;
    const messages = fx.messages.filter(within).filter((m) => m.ms >= first && m.frame !== -1).map((m) => message(m, { sound })).filter(Boolean);
    const head = {
        scenario: fx.scenario, browser: fx.browser, version: fx.version, video: video ?? fx.video, note: note ?? fx.note,
        copied: `from spikes/m30-room-fullscreen/fixtures/${source}.json, without the events the room doesn't subscribe to, the handshake's addEventListener commands and apiInfoDelivery, and the fields the room doesn't read${spans ? '; of its trials, those the note names' : ''}`,
        ...more,
    };
    const line = (list) => `[${list.map((x) => JSON.stringify(x)).join(', ')}]`;
    const lines = Object.entries(head).map(([k, v]) => `  ${JSON.stringify(k)}: ${JSON.stringify(v)},`);
    if (fx.t0 !== undefined) lines.push(`  "t0": ${JSON.stringify(fx.t0)},`);
    for (const k of ['sends', 'rooms']) if (fx[k]) lines.push(`  ${JSON.stringify(k)}: ${line(fx[k].filter(within))},`);
    if (fx.ticks) lines.push(`  "ticks": ${JSON.stringify(fx.ticks)},`);
    const text = `{\n${lines.join('\n')}\n  "sent": ${line(sent)},\n  "marks": ${line(marks)},\n  "messages": [\n${messages.map((m) => `    ${JSON.stringify(m)}`).join(',\n')}\n  ]\n}\n`;
    fs.writeFileSync(path.join(dest, `${name}.json`), text);
    console.log(`${name}.json: ${messages.length} messages, ${Math.round(text.length / 1024)} KB`);
}

const have = (name) => fs.existsSync(path.join(here, 'fixtures', `${name}.json`));
// each writes a copy for each browser whose record, kind-BROWSER, there is.
const each = (browsers, kind, make) => browsers.filter((b) => have(`${kind}-${b}`)).forEach((b) => { const x = make(b); write(x.source, x.name, x); });

each(['chromium', 'firefox', 'webview'], 'turn-midplay', (b) => ({ source: `turn-midplay-${b}`, name: `turn-midplay-${b}`, video: 'dQw4w9WgXcQ',
    note: 'one frame, the next video loaded into it by loadVideoById as the last plays: Rick to the zoo with no listening after, the zoo to Rick, and Rick to the zoo from 5 s, each of those with listening after, which the player answers with alreadyInitialized' }));
each(['chromium', 'firefox', 'webview'], 'turn-paused', (b) => ({ source: `turn-paused-${b}`, name: `turn-paused-${b}`, video: 'dQw4w9WgXcQ',
    note: "one frame: Rick paused by the page's command, then the zoo loaded; the zoo paused, the demo cued by cueVideoById, then played; the zoo cued from 4 s as the demo plays, then played" }));
each(['chromium', 'firefox', 'webview'], 'turn-ended', (b) => ({ source: `turn-ended-${b}`, name: `turn-ended-${b}`, video: 'jNQXAC9IVRw',
    note: 'one frame: the zoo from 13 s to its end, then Rick loaded 2 s after it' }));
each(['chromium', 'firefox', 'webview'], 'turn-same', (b) => ({ source: `turn-same-${b}`, name: `turn-same-${b}`, video: 'jNQXAC9IVRw',
    note: 'one frame, the zoo loaded into its own player: mid-play, 1.5 s after its end, and as it ends; then its ended player sought to 0 and played, as the room does for the same video queued again' }));
each(['chromium', 'firefox', 'webview'], 'turn-refused', (b) => ({ source: `turn-refused-${b}`, name: `turn-refused-${b}`, video: 'dQw4w9WgXcQ',
    note: "one frame: a video its owner refuses loaded as Rick plays, then the zoo, then an ID no video has, then Rick; then a new frame of the refused video, and the zoo loaded into it" }));
each(['chromium', 'firefox', 'webview'], 'turn-live', (b) => ({ source: `turn-live-${b}`, name: `turn-live-${b}`, video: from(`turn-live-${b}`).results.live,
    note: 'one frame: a live stream, the zoo loaded into it, the stream loaded again, then Rick' }));
// The crossing: the trials where the end's reports reached the page after
// it posted the load, with one each side of them.
each(['chromium', 'firefox', 'webview'], 'turn-cross', (b) => {
    const fx = from(`turn-cross-${b}`);
    // A trial is the zoo loaded from 15 s, then the next video loaded as
    // it ends.
    const zoos = fx.sent.filter((s) => s.data.func === 'loadVideoById' && s.data.args[0].startSeconds === 15);
    const nexts = fx.sent.filter((s) => s.data.func === 'loadVideoById' && s.data.args[0].startSeconds === 0);
    const crossed = nexts.map((l, i) => (fx.messages.some((m) => m.ms > l.ms && m.ms < l.ms + 60 && m.data?.info?.playerState === 0) ? i : -1)).filter((i) => i >= 0);
    const keep = [...new Set([0, 9, ...crossed])].sort((x, y) => x - y);
    const label = (i) => fx.marks.findLast((m) => m.ms <= nexts[i].ms + 2 && m.label.includes('from the end')).label.replace(', crossing', '');
    return { source: `turn-cross-${b}`, name: `turn-cross-${b}`, video: 'jNQXAC9IVRw',
        spans: [[null, zoos[0].ms - 1], ...keep.map((i) => [zoos[i].ms - 1, zoos[i + 1] ? zoos[i + 1].ms - 1 : null])],
        note: `one frame, the zoo loaded from 15 s and the next video loaded within milliseconds of its end, Rick ten times and the zoo itself four: of the fourteen trials, the first, the tenth${crossed.length
            ? `, and those where the end's reports reached the page after it posted the load (${crossed.map(label).join('; ')})` : "; in none did the end's reports reach the page after it posted the load"}` };
});
// The error's crossing: the first trial, the trials where the refused
// video's error reached the page after the next video's first name, and
// the last, where it came before the load.
each(['chromium', 'firefox', 'webview'], 'turn-errcross', (b) => {
    const fx = from(`turn-errcross-${b}`);
    const trials = fx.marks.filter((m) => m.label.includes('then the zoo'));
    const loads = fx.sent.filter((s) => s.data.func === 'loadVideoById');
    const crossed = trials.map((t, i) => {
        const next = loads.find((l) => l.ms > t.ms && l.data.args[0].videoId === 'jNQXAC9IVRw');
        const end = trials[i + 1]?.ms ?? Infinity;
        const after = fx.messages.filter((m) => m.frame !== -1 && m.ms >= next.ms && m.ms < end);
        const named = after.findIndex((m) => m.data?.info?.videoData?.video_id === 'jNQXAC9IVRw');
        return named >= 0 && after.slice(named).some((m) => m.data?.event === 'onError') ? i : -1;
    }).filter((i) => i >= 0);
    const keep = [...new Set([0, ...crossed, trials.length - 1])].sort((x, y) => x - y);
    return { source: `turn-errcross-${b}`, name: `turn-errcross-${b}`, video: 'dQw4w9WgXcQ',
        spans: [[null, trials[0].ms], ...keep.map((i) => [trials[i].ms, trials[i + 1] ? trials[i + 1].ms : null])],
        note: `one frame, Rick playing: a video its owner refuses loaded, and the zoo loaded 0 to 300 ms after it, twelve times, then an ID no video has, four times, Rick loaded again between: of the sixteen trials, the first, the last${crossed.length
            ? `, and those where the refused video's error reached the page after the zoo's first name (${crossed.map((i) => trials[i].label).join('; ')})` : "; in none did the refused video's error reach the page after the zoo's first name"}` };
});
each(['chromium', 'firefox', 'webview'], 'turn-errcue', (b) => ({ source: `turn-errcue-${b}`, name: `turn-errcue-${b}`, video: 'dQw4w9WgXcQ',
    note: "one frame: a video its owner refuses cued by cueVideoById as Rick plays, then played; Rick loaded and paused, and the refused video cued again; the zoo cued, then an ID no video has; Rick loaded and paused, and the refused video loaded; the zoo loaded from 15 s to its end, and the refused video loaded; a new frame of the zoo that never plays, and the refused video loaded into it; a new frame of Rick that never plays, the refused video cued into it, then the zoo" }));
each(['chromium', 'firefox', 'webview'], 'turn-cuename', (b) => ({ source: `turn-cuename-${b}`, name: `turn-cuename-${b}`, video: 'dQw4w9WgXcQ',
    spans: [[null, 'the zoo cued into a playing player, played at its first name (2)'],
        ['the zoo cued into a paused player, played at its first name (0)', 'the zoo cued into a paused player, played at its first name (2)']],
    note: "one frame: the zoo cued by cueVideoById as Rick plays, and as Rick stands paused, with playVideo posted as the first report naming the zoo came, the cue's 5 still to come, Rick loaded again between: of six trials each, the first two" }));
each(['chromium', 'firefox', 'webview'], 'fork', (b) => ({ source: `fork-${b}`, name: `turn-fullscreen-${b}`, video: 'dQw4w9WgXcQ',
    note: "one frame in fullscreen, each message with whether the frame held the page's focus (inFrame) and was fullscreen as it came: fullscreen by YouTube's button, then the zoo loaded, the demo cued and played, the zoo loaded from 13 s to its end, Rick loaded after it, and a new frame, which leaves fullscreen; then fullscreen by the page's own request, with loads and a click on the video" }));
each(['chromium', 'firefox'], 'room-alice', (b) => ({ source: `room-alice-${b}`, name: `turn-room-${b}`, video: 'jNQXAC9IVRw',
    note: "the page itself with the spike's room.patch, alice's, her player fullscreen by YouTube's button: the zoo to its end, Rick, next to the demo mid-play, her clicks on the video pausing and playing the room, next to the zoo while paused, a play, and the last end; rooms are the den's rooms as the page took them, sends what it sent the den and ticks when its rules ticked, each by its ms, which counts from t0, a performance.now() reading as a room's at is" }));

// The room's fullscreen spike: reads the records under fixtures/ and
// says, for each load or cue the page posted, what the frame reported
// around it: how long reports of the last video kept coming, which report
// first named the next video, where the player's answer to listening
// fell, the states the load passed through, and whether anything of the
// last video came after the first report of the next. Spike code.
//
//   node spikes/m30-room-fullscreen/analyze.mjs [FILE...]   (every turn-*, fork-* and volume-* record unless named)
import fs from 'node:fs';
import path from 'node:path';

const dir = path.join(path.dirname(new URL(import.meta.url).pathname), 'fixtures');
const files = process.argv.length > 2 ? process.argv.slice(2) : fs.readdirSync(dir).filter((f) => /^(turn|fork|volume|room)-.*\.json$/.test(f)).sort().map((f) => path.join(dir, f));

const idOf = (m) => m.data?.info?.videoData?.video_id;
const info = (m) => (m.data && (m.data.event === 'infoDelivery' || m.data.event === 'initialDelivery') && m.data.info && typeof m.data.info === 'object' ? m.data.info : null);
const round = (x) => Math.round(x * 100) / 100;

const rows = [];
for (const file of files) {
    const fx = JSON.parse(fs.readFileSync(file, 'utf8'));
    const loads = fx.sent.filter((s) => s.data.func === 'loadVideoById' || s.data.func === 'cueVideoById');
    loads.forEach((load, n) => {
        const next = fx.sent.find((s) => s.ms > load.ms && (s.data.func === 'loadVideoById' || s.data.func === 'cueVideoById'));
        const fresh = fx.marks.find((m) => m.ms > load.ms && m.label.startsWith('fresh frame'));
        const until = Math.min(next?.ms ?? Infinity, fresh?.ms ?? Infinity, load.ms + 8000);
        const { videoId, startSeconds = 0 } = load.data.args[0];
        const before = fx.messages.filter((m) => m.ms <= load.ms);
        const was = before.findLast((m) => idOf(m))?.data.info.videoData.video_id;
        const wasState = before.findLast((m) => info(m) && 'playerState' in info(m))?.data.info.playerState;
        const wasTime = before.findLast((m) => info(m) && 'currentTime' in info(m))?.data.info.currentTime;
        const wasLength = before.findLast((m) => info(m) && info(m).duration > 0)?.data.info.duration;
        const after = fx.messages.filter((m) => m.ms > load.ms && m.ms < until);
        const label = fx.marks.findLast((m) => m.ms <= load.ms + 5)?.label;
        // The first report of the next video: one naming it, after the
        // load, the last video's own name aside where they're one video.
        const same = was === videoId;
        const firstNew = after.findIndex((m) => idOf(m) === videoId && (!same || (info(m).currentTime ?? 0) <= startSeconds + 0.5 && [3, -1, 5, 2].includes(info(m).playerState)));
        const stale = firstNew < 0 ? after : after.slice(0, firstNew);
        const fresher = firstNew < 0 ? [] : after.slice(firstNew);
        const again = after.find((m) => m.data?.event === 'alreadyInitialized');
        const states = fresher.filter((m) => m.data?.event === 'onStateChange').map((m) => `${m.data.info}@${m.ms - load.ms}`);
        const errors = after.filter((m) => m.data?.event === 'onError').map((m) => `${m.data.info}@${m.ms - load.ms}`);
        const firstLength = fresher.find((m) => info(m) && info(m).duration > 0);
        const playing = fresher.find((m) => info(m)?.playerState === 1);
        // Anything of the last video after the first report of the next:
        // its name, a time further on than the next video could be, its
        // length while the next's is known and differs, or an end.
        const late = [];
        let live = false;
        for (const m of fresher) {
            const i = info(m);
            live ||= !!i?.videoData?.isLive;
            if (live) continue;
            const dt = (m.ms - load.ms) / 1000;
            if (idOf(m) && idOf(m) !== videoId) late.push(`names ${idOf(m)}@${m.ms - load.ms}`);
            if (i && typeof i.currentTime === 'number' && i.currentTime > startSeconds + dt + 1.5 && !(i.videoData?.isLive)) late.push(`time ${round(i.currentTime)}@${m.ms - load.ms}`);
            if (!same && i && i.duration > 0 && wasLength && Math.abs(i.duration - wasLength) < 1 && firstLength && Math.abs(firstLength.data.info.duration - wasLength) > 1) late.push(`length ${i.duration}@${m.ms - load.ms}`);
            if ((i?.playerState === 0 || (m.data?.event === 'onStateChange' && m.data.info === 0)) && dt < 3) late.push(`end@${m.ms - load.ms}`);
        }
        rows.push({
            file: path.basename(file), n, label, func: load.data.func, to: videoId, start: startSeconds, was, wasState, wasTime: wasTime === undefined ? undefined : round(wasTime),
            stale: stale.filter((m) => m.data?.event !== 'alreadyInitialized').map((m) => {
                const i = info(m);
                const what = i ? Object.keys(i).filter((k) => ['playerState', 'currentTime', 'duration', 'videoData'].includes(k)).map((k) => (k === 'videoData' ? `id=${i.videoData.video_id}` : `${k === 'playerState' ? 'state' : k === 'currentTime' ? 'time' : 'length'}=${round(i[k])}`)).join(' ') : `${m.data?.event} ${JSON.stringify(m.data?.info)}`;
                return what ? `${what}@${m.ms - load.ms}` : null;
            }).filter(Boolean),
            lastStale: stale.filter((m) => m.data?.event !== 'alreadyInitialized' && (info(m) ? ['playerState', 'currentTime', 'duration', 'videoData'].some((k) => k in info(m)) : m.data?.event !== 'apiInfoDelivery')).at(-1)?.ms - load.ms || null,
            firstNew: firstNew < 0 ? null : { at: after[firstNew].ms - load.ms, state: info(after[firstNew]).playerState, time: info(after[firstNew]).currentTime, length: info(after[firstNew]).duration, live: info(after[firstNew]).videoData.isLive },
            again: again ? again.ms - load.ms : null,
            states: states.join(' '),
            errors: errors.join(' '),
            firstLength: firstLength ? `${firstLength.data.info.duration}@${firstLength.ms - load.ms}` : null,
            playing: playing ? playing.ms - load.ms : null,
            late,
            fs: [...new Set(after.map((m) => m.fs || 'none'))].join(','),
        });
    });
}

if (process.env.JSON_OUT) {
    console.log(JSON.stringify(rows, null, 1));
} else {
    for (const r of rows) {
        console.log(`${r.file} #${r.n} ${r.func} ${r.to}${r.start ? ` from ${r.start}` : ''}  [${r.label}]`);
        console.log(`   last video ${r.was} state ${r.wasState} time ${r.wasTime}; fullscreen ${r.fs}`);
        console.log(`   before the next's first report: ${r.stale.length ? r.stale.join(', ') : 'nothing'}`);
        console.log(`   first of the next: ${r.firstNew ? `${r.firstNew.at} ms, state ${r.firstNew.state}, time ${r.firstNew.time}, length ${r.firstNew.length}, live ${r.firstNew.live}` : 'none'}; alreadyInitialized ${r.again ?? 'none'}`);
        console.log(`   states ${r.states || 'none'}; errors ${r.errors || 'none'}; length ${r.firstLength}; playing at ${r.playing}`);
        console.log(`   of the last video after the next's first report: ${r.late.length ? r.late.join(', ') : 'nothing'}`);
    }
}

// The room's fullscreen spike: the trials, run on a window a driver gives,
// Chromium's, Firefox's or the Android app's WebView. A window answers
// eval and frameEval, takes real input in the page's own pixels (click,
// dbl, move, key, and leave for a member's way out of fullscreen), and
// takes pictures; touch says it's a phone's, with no keys and no pointer
// to hover. Each phase keeps one record a scenario under dir. Spike code.
import { setTimeout as sleep } from 'node:timers/promises';
import fs from 'node:fs';
import { DEMO, FRAME, INSIDE, LIVES, MISSING, REFUSED, RICK, SPAN, ZOO, embed, out, uncaptioned, until } from './lib.mjs';

export function trials(w, { dir, shots = dir }) {
    let results = {};
    let from = 0;
    const ev = (expression, gesture) => w.eval(expression, gesture);
    const mark = (label) => ev(`__yt.mark(${JSON.stringify(label)})`);
    const cmd = (func, args = []) => ev(`__yt.cmd(${JSON.stringify(func)}, ${JSON.stringify(args)})`);
    const inside = () => w.frameEval(INSIDE);
    const waitState = (s, ms = 20000) => until(ev, `__yt.info.playerState === ${s}`, ms);
    const plays = (id, ms = 20000) => until(ev, `__yt.info.playerState === 1 && __yt.info.videoData && __yt.info.videoData.video_id === ${JSON.stringify(id)}`, ms);
    const center = async () => { const c = await ev('__yt.center()'); return [c.x, c.y]; };

    // fresh makes the stage's frame again and waits for its player's
    // answer, then for it to play where it should.
    async function fresh(id, opts = {}) {
        const n = await ev(FRAME(embed(id, opts)));
        if (!(await until(ev, '__yt.answered', 25000))) throw new Error(`the frame of ${id} never answered`);
        if (opts.play !== false && opts.wait !== false && !(await plays(id, 25000))) out('not playing', { id, state: await ev('__yt.info.playerState'), inside: await inside().catch(() => null) });
        // The frame's document counts the input that reaches it from here.
        await inside().catch(() => null);
        return n;
    }

    // full says what's fullscreen, as the page and the frame's document
    // each have it, and the sizes that show it.
    async function full() {
        const top = await ev(`(() => { const yt = __yt, r = yt.frame.getBoundingClientRect(); return { fs: yt.st().fs, active: yt.st().active, has: document.hasFocus(), frame: [Math.round(r.width), Math.round(r.height)], inner: [innerWidth, innerHeight], screen: [screen.width, screen.height] }; })()`);
        const i = await inside().catch(() => null);
        return { ...top, inside: i && { fs: i.fs, size: [i.w, i.h], time: i.time, paused: i.paused, muted: i.muted, volume: i.volume, error: i.error, inputs: i.inputs } };
    }

    // act marks a step, makes it, waits, and keeps what the page recorded
    // of it with what's fullscreen after.
    async function act(label, make, wait = 3000, more = {}) {
        const at = await mark(label);
        await make();
        await sleep(wait);
        const r = await ev(SPAN(at, at + wait + 60000));
        r.after = await full();
        Object.assign(r, more);
        results[label] = r;
        out(label, { after: r.after, sig: r.sig, keys: r.keys, msgs: r.msgs.filter((m) => m[2] !== 'apiInfoDelivery').slice(0, 12) });
        return r;
    }

    // turn posts a load of the next video to the frame, with listening
    // after it unless plain: the player answers a second listening with
    // alreadyInitialized, in its messages' order.
    const turnTo = (id, { start = 0, plain = false, func = 'loadVideoById' } = {}) => async () => {
        await cmd(func, [{ videoId: id, startSeconds: start }]);
        if (!plain) await ev('__yt.listening()');
    };

    // save writes what the page recorded since the last save, with the
    // steps' results, as one scenario's record.
    async function save(name, more = {}) {
        const all = await ev(`(() => { const yt = __yt, since = (x) => x.ms >= ${from}; return { now: yt.now(), msgs: yt.msgs.filter(since), sent: yt.sent.filter(since), marks: yt.marks.filter(since), sig: yt.sig.filter(since), keys: yt.keys.filter(since) }; })()`);
        const file = `${dir}/${name}-${w.name}.json`;
        const head = { scenario: name, browser: w.name, version: w.version, headed: w.headed !== false, input: w.input, ...more, results, sent: all.sent, marks: all.marks, sig: all.sig, keys: all.keys };
        // A message a line, so a record reads and diffs by its lines.
        fs.writeFileSync(file, `${JSON.stringify(head, null, 1).slice(0, -2)},\n "messages": [\n${all.msgs.map((m) => `  ${JSON.stringify(uncaptioned(m))}`).join(',\n')}\n ]\n}\n`);
        out('fixture', `${file}, ${all.msgs.length} messages`);
        from = all.now;
        results = {};
    }

    const shot = (name) => w.shot(`${shots}/shot-m30-${w.name}-${name}`).catch((e) => out('no shot', e.message));

    // showControls brings YouTube's controls up, the pointer over the
    // video or a tap on it, and says where its buttons are, in the page's
    // pixels.
    async function showControls() {
        const [x, y] = await center();
        if (w.touch) await w.click(x, y);
        else {
            await w.move(x + 40, y + 30);
            await sleep(150);
            await w.move(x, y);
        }
        await sleep(600);
        const i = await inside();
        const place = await ev(`(() => { const r = __yt.frame.getBoundingClientRect(); return [r.left, r.top]; })()`);
        for (const k of ['full', 'mute', 'play']) if (i[k]) Object.assign(i[k], { x: i[k].x + place[0], y: i[k].y + place[1] });
        return i;
    }

    // leave leaves fullscreen as a member does, and by the page's own exit
    // if that didn't; it says which worked.
    async function leave() {
        if (!(await ev('!!document.fullscreenElement'))) return 'not fullscreen';
        await w.leave();
        await sleep(1000);
        if (!(await ev('!!document.fullscreenElement'))) return w.touch ? 'Back' : 'Escape';
        await ev('document.exitFullscreen().then(() => true, () => false)');
        await sleep(600);
        return (await ev('!!document.fullscreenElement')) ? 'still fullscreen' : "the page's exitFullscreen";
    }

    // enterByButton asks fullscreen by YouTube's own button, by real input.
    async function enterByButton(label = "fullscreen by YouTube's button") {
        const controls = await showControls();
        if (!controls.full?.shown) {
            results[label] = { missing: true, buttons: controls.buttons };
            out(label, { missing: true, buttons: controls.buttons });
            return false;
        }
        const r = await act(label, () => w.click(controls.full.x, controls.full.y), 2500, { button: controls.full });
        return !!r.after.fs;
    }

    // The fork: is a video in fullscreen still in fullscreen as the next
    // starts, by a new frame, as today, and by a load into the frame.
    async function fork() {
        await fresh(RICK);
        await sleep(2500);
        out('controls', await showControls());

        if (await enterByButton()) {
            await shot('fork-button');
            await act('loadVideoById in fullscreen', turnTo(ZOO, { plain: true }), 6000);
            await shot('fork-button-loaded');
            await act('cueVideoById in fullscreen', turnTo(DEMO, { plain: true, func: 'cueVideoById' }), 4000);
            await act('playVideo after the cue', () => cmd('playVideo'), 4000);
            // Past an end, as a queue runs: the zoo from 13 s, to its end,
            // then the next video.
            await act('loadVideoById of a video about to end', turnTo(ZOO, { start: 13, plain: true }), 3000);
            await waitState(0, 15000);
            await sleep(1500);
            results['at the end'] = { after: await full() };
            out('at the end', results['at the end']);
            await shot('fork-ended');
            await act('loadVideoById after the end', turnTo(RICK, { plain: true }), 6000);
            // Today's turn, the control: the frame made again.
            await act('a new frame, as today', () => ev(FRAME(embed(ZOO))), 6000);
        }
        results.left = await leave();
        out('left by', results.left);

        if (!w.touch) {
            // Its double click.
            await fresh(RICK);
            await sleep(1500);
            await act('fullscreen by a double click on the video', async () => w.dbl(...(await center())), 2500);
            if ((await full()).fs) await act('loadVideoById in fullscreen, entered by the double click', turnTo(ZOO, { plain: true }), 5000);
            out('left by', await leave());
        }

        // The page asking fullscreen of the frame, as roomplayer.jsx does
        // on the stage's f: the focus on the stage, then the key; on a
        // phone, a button of the page's that asks the same.
        await fresh(RICK);
        await sleep(1500);
        const way = w.touch ? "the page's button" : "the stage's f";
        if (w.touch) {
            const at = await ev('__yt.frameBarAt()');
            await act(`fullscreen of the frame by ${way}`, () => w.click(at.x, at.y), 2500);
        } else {
            await ev('__yt.home()');
            await act(`fullscreen of the frame by ${way}`, () => w.key('f'), 2500);
        }
        await shot('fork-page');
        await act(`loadVideoById in fullscreen, entered by ${way}`, turnTo(ZOO, { plain: true }), 6000);
        await act('a click on the video in fullscreen', async () => w.click(...(await center())), 2500);
        await act('a second loadVideoById in fullscreen', turnTo(RICK, { plain: true }), 6000);
        await act(`a new frame, as today, entered by ${way}`, () => ev(FRAME(embed(ZOO))), 6000);
        out('left by', await leave());
        await save('fork', { video: RICK, note: "fullscreen by YouTube's button, its double click and the page's own request; the next video by loadVideoById, cueVideoById and a new frame" });
    }

    // The turn: what the frame reports around a load, for the rule that
    // tells the last video's reports from the next's.
    // shift moves the crossing's loads, in ms, and spread widens the steps
    // between them: Firefox's reports foretell its end some 180 ms early,
    // give or take more than Chromium's.
    async function turn(only, shift = 0, spread = 1) {
        const run = async (name, note, body) => {
            if (only && only !== name) return;
            try {
                await body();
            } catch (e) {
                results.failed = e.message;
                out(`${name} failed`, e.stack || e.message);
            }
            await save(`turn-${name}`, { note });
        };

        await run('midplay', 'Rick playing; the zoo loaded with no listening after, then Rick, then the zoo from 5 s, each with listening after', async () => {
            await fresh(RICK);
            await sleep(5000);
            await act('long to short, mid-play, plain', turnTo(ZOO, { plain: true }), 5000);
            await act('short to long, mid-play', turnTo(RICK), 5000);
            await act('a load with a start time', turnTo(ZOO, { start: 5 }), 4000);
        });

        await run('paused', "Rick paused by the page's command, then the zoo loaded; paused again, the demo cued, then played", async () => {
            await fresh(RICK);
            await sleep(3000);
            await act('pauseVideo', () => cmd('pauseVideo'), 1500);
            await act('a load into a paused player', turnTo(ZOO), 5000);
            await act('pauseVideo again', () => cmd('pauseVideo'), 1500);
            await act('a cue into a paused player', turnTo(DEMO, { func: 'cueVideoById' }), 3000);
            await act('playVideo after the cue', () => cmd('playVideo'), 4000);
            await act('a cue into a playing player, with a start time', turnTo(ZOO, { func: 'cueVideoById', start: 4 }), 3000);
            await act('playVideo after the second cue', () => cmd('playVideo'), 4000);
        });

        await run('ended', 'the zoo from 13 s to its end, then Rick loaded 2 s after', async () => {
            await fresh(ZOO, { start: 13 });
            await waitState(0, 15000);
            await sleep(2000);
            await act('a load after the end', turnTo(RICK), 5000);
        });

        await run('race', "the zoo loaded from 14 s, and Rick loaded as it ends, the load posted from 400 ms before the end the reports foretell to 250 ms after; each load with listening after", async () => {
            await fresh(RICK);
            await sleep(2000);
            for (const offset of [-400, -200, -80, 0, 80, 250]) {
                await act(`the zoo, about to end (${offset})`, turnTo(ZOO, { start: 14, plain: true }), 500);
                await plays(ZOO, 10000);
                await until(ev, '__yt.info.currentTime >= 17 && __yt.info.duration > 18', 10000);
                const label = `a load ${offset} ms from the end`;
                const at = await mark(`${label}, foretold`);
                const wait = await ev(`__yt.raceEnd(${offset}, [{ event: 'command', func: 'loadVideoById', args: [{ videoId: ${JSON.stringify(RICK)}, startSeconds: 0 }], id: 1, channel: 'widget' }, { event: 'listening', id: 1, channel: 'widget' }], ${JSON.stringify(label)})`);
                await sleep(wait + 4500);
                const r = await ev(SPAN(at, at + wait + 60000));
                results[label] = r;
                const sentAt = r.sent.find((x) => x[1] === 'loadVideoById')?.[0];
                out(label, { sentAt, msgs: r.msgs.filter((m) => m[0] >= sentAt - 600 && m[2] !== 'apiInfoDelivery').slice(0, 14) });
            }
        });

        // The end and the load crossing: the load posted within a few
        // milliseconds of the end, so the end's reports, made before the
        // frame takes the load, reach the page after it posted.
        await run('cross', 'the zoo loaded from 15 s, and the next video loaded within 8 ms of its end, a millisecond apart: Rick ten times, then the zoo itself four times', async () => {
            await fresh(RICK);
            await sleep(2000);
            const trials = [...[-8, -6, -5, -4, -3, -2, -1, 0, 1, 2].map((o) => [o * Number(spread) + Number(shift), RICK]), ...[-5, -3, -2, -1].map((o) => [o * Number(spread) + Number(shift), ZOO])];
            for (const [offset, id] of trials) {
                await cmd('loadVideoById', [{ videoId: ZOO, startSeconds: 15 }]);
                await sleep(400);
                await plays(ZOO, 10000);
                await until(ev, '__yt.info.currentTime >= 17.5 && __yt.info.currentTime < 19 && __yt.info.duration > 18', 10000, 30);
                const label = `${id === ZOO ? 'the same video' : 'a load'} ${offset} ms from the end, crossing`;
                const at = await mark(`${label}, foretold`);
                const wait = await ev(`__yt.raceEnd(${offset}, [{ event: 'command', func: 'loadVideoById', args: [{ videoId: ${JSON.stringify(id)}, startSeconds: 0 }], id: 1, channel: 'widget' }, { event: 'listening', id: 1, channel: 'widget' }], ${JSON.stringify(label)})`);
                await sleep(wait + 2500);
                const r = await ev(SPAN(at, at + wait + 60000));
                results[label] = r;
                const sentAt = r.sent.find((x) => x[1] === 'loadVideoById')?.[0];
                out(label, { sentAt, msgs: r.msgs.filter((m) => m[0] >= sentAt - 300 && m[0] <= sentAt + 60 && m[2] !== 'apiInfoDelivery') });
            }
        });

        await run('same', 'the zoo, and the zoo loaded again: mid-play, 1.5 s after its end, as it ends, and its ended player sought to 0 and played', async () => {
            await fresh(ZOO);
            await sleep(5000);
            await act('the same video, mid-play', turnTo(ZOO), 3000);
            await act('the same video from 13 s', turnTo(ZOO, { start: 13 }), 500);
            await waitState(0, 15000);
            await sleep(1500);
            await act('the same video, after its end', turnTo(ZOO), 4000);
            await act('the same video from 14 s', turnTo(ZOO, { start: 14 }), 500);
            await plays(ZOO, 10000);
            await until(ev, '__yt.info.currentTime >= 17 && __yt.info.duration > 18', 10000);
            const label = 'the same video, loaded as it ends';
            const at = await mark(`${label}, foretold`);
            const wait = await ev(`__yt.raceEnd(-60, [{ event: 'command', func: 'loadVideoById', args: [{ videoId: ${JSON.stringify(ZOO)}, startSeconds: 0 }], id: 1, channel: 'widget' }, { event: 'listening', id: 1, channel: 'widget' }], ${JSON.stringify(label)})`);
            await sleep(wait + 4000);
            results[label] = await ev(SPAN(at, at + wait + 60000));
            out(label, results[label].msgs.filter((m) => m[2] !== 'apiInfoDelivery').slice(-22));
            await act('the same video from 15 s', turnTo(ZOO, { start: 15 }), 500);
            await waitState(0, 15000);
            await sleep(1000);
            await act('seekTo 0 and playVideo on the ended player', async () => { await cmd('seekTo', [0, true]); await cmd('playVideo'); }, 4000);
        });

        await run('refused', "Rick playing; a video its owner refuses loaded, then the zoo, then an ID no video has, then Rick; then a new frame of the refused video, and the zoo loaded into it", async () => {
            await fresh(RICK);
            await sleep(3000);
            await act('a refused video loaded', turnTo(REFUSED), 4000);
            await act('a good video after the refused', turnTo(ZOO), 5000);
            await act('a missing video loaded', turnTo(MISSING), 4000);
            await act('a good video after the missing', turnTo(RICK), 5000);
            await act('a new frame of the refused video', () => fresh(REFUSED, { wait: false }), 3000);
            await act('a good video into the frame that started refused', turnTo(ZOO), 5000);
        });

        // The error and the load crossing: a turn away from a refused video
        // before YouTube has said it refuses it, 85 to 276 ms after its own
        // load. Does that error still come once the next video is named?
        await run('errcross', "one frame, Rick playing; a video its owner refuses loaded, and the zoo loaded so many ms after it, from 0 to 300, before or as YouTube's error for the refused one comes; then an ID no video has, the same way", async () => {
            await fresh(RICK);
            await sleep(3000);
            const steps = [...[0, 10, 25, 40, 60, 80, 100, 130, 160, 200, 250, 300].map((o) => [REFUSED, o]), ...[40, 100, 160, 250].map((o) => [MISSING, o])];
            for (const [id, offset] of steps) {
                const label = `${id === MISSING ? 'a missing video' : 'a refused video'}, then the zoo ${offset} ms after`;
                const at = await mark(label);
                await ev(`(() => { const yt = __yt; yt.cmd('loadVideoById', [{ videoId: ${JSON.stringify(id)}, startSeconds: 0 }]);
                    setTimeout(() => yt.cmd('loadVideoById', [{ videoId: ${JSON.stringify(ZOO)}, startSeconds: 0 }]), ${offset}); return true; })()`);
                await sleep(offset + 5000);
                const r = await ev(SPAN(at, at + 60000));
                results[label] = r;
                out(label, r.msgs.filter((m) => m[2] !== 'apiInfoDelivery' && m[2] !== 'alreadyInitialized').slice(0, 16));
                await cmd('loadVideoById', [{ videoId: RICK, startSeconds: 0 }]);
                await plays(RICK, 10000);
                await sleep(1000);
            }
        });

        // A refused video that isn't loaded into a playing player: cued,
        // as a paused room's next video is, or loaded into a player that's
        // paused, ended or never started. Where does its error come against
        // its first name?
        await run('errcue', "one frame: a video its owner refuses cued into a playing player, played, and cued into a paused one; an ID no video has cued; a refused video loaded into a paused player, an ended one and one that never started, and cued into that one", async () => {
            await fresh(RICK);
            await sleep(3000);
            await act('a refused video cued into a playing player', turnTo(REFUSED, { func: 'cueVideoById' }), 4000);
            await act('playVideo after the refused cue', () => cmd('playVideo'), 3000);
            await act('a good video loaded after the refused cue', turnTo(RICK), 4000);
            await act('pauseVideo', () => cmd('pauseVideo'), 1500);
            await act('a refused video cued into a paused player', turnTo(REFUSED, { func: 'cueVideoById' }), 4000);
            await act('a good video cued after', turnTo(ZOO, { func: 'cueVideoById' }), 3000);
            await act('a missing video cued into a cued player', turnTo(MISSING, { func: 'cueVideoById' }), 4000);
            await act('a good video loaded after the missing cue', turnTo(RICK), 4000);
            await act('pauseVideo again', () => cmd('pauseVideo'), 1500);
            await act('a refused video loaded into a paused player', turnTo(REFUSED), 4000);
            await act('the zoo loaded from 15 s', turnTo(ZOO, { start: 15 }), 500);
            await waitState(0, 15000);
            await sleep(1000);
            await act('a refused video loaded into an ended player', turnTo(REFUSED), 4000);
            await act('a new frame of the zoo, not played', () => fresh(ZOO, { play: false, wait: false }), 3000);
            await act('a refused video loaded into a player that never started', turnTo(REFUSED), 4000);
            await act('a new frame of Rick, not played', () => fresh(RICK, { play: false, wait: false }), 3000);
            await act('a refused video cued into a player that never started', turnTo(REFUSED, { func: 'cueVideoById' }), 4000);
            await act('a good video cued after it', turnTo(ZOO, { func: 'cueVideoById' }), 3000);
        });

        // A play posted while a cue is still landing, as a paused room's
        // next video played at once: does the player play, or keep the cue?
        await run('cueplay', "one frame: the zoo cued as Rick plays, and as Rick stands paused, with playVideo posted 0 to 200 ms after the cue, before or as the cue lands; Rick loaded again between", async () => {
            await fresh(RICK);
            await sleep(3000);
            for (const paused of [false, true]) {
                for (const offset of [0, 20, 40, 60, 80, 100, 130, 160, 200]) {
                    if (paused) {
                        await cmd('pauseVideo');
                        await sleep(800);
                    }
                    const label = `the zoo cued into a ${paused ? 'paused' : 'playing'} player, then played ${offset} ms after`;
                    const at = await mark(label);
                    await ev(`(() => { const yt = __yt; yt.cmd('cueVideoById', [{ videoId: ${JSON.stringify(ZOO)}, startSeconds: 0 }]);
                        setTimeout(() => yt.cmd('playVideo'), ${offset}); return true; })()`);
                    await sleep(offset + 4000);
                    const r = await ev(SPAN(at, at + 60000));
                    results[label] = r;
                    out(label, r.msgs.filter((m) => m[2] === 'infoDelivery' && m[3] && typeof m[3] === 'object' && 'playerState' in m[3]).map((m) => `${m[0]}:${m[3].playerState}`).join(' '));
                    await cmd('loadVideoById', [{ videoId: RICK, startSeconds: 0 }]);
                    await plays(RICK, 10000);
                    await sleep(800);
                }
            }
        });

        // The play the page itself would post: at the first report that
        // names the cued video, which is the cue's 2 or -1, its 5 still to
        // come.
        await run('cuename', "one frame: the zoo cued as Rick plays, and as Rick stands paused, with playVideo posted as the first report naming the zoo comes, six times each; Rick loaded again between", async () => {
            await fresh(RICK);
            await sleep(3000);
            for (const paused of [false, true]) {
                for (let i = 0; i < 6; i++) {
                    if (paused) {
                        await cmd('pauseVideo');
                        await sleep(800);
                    }
                    const label = `the zoo cued into a ${paused ? 'paused' : 'playing'} player, played at its first name (${i})`;
                    const at = await mark(label);
                    await ev(`(() => { const yt = __yt; const on = (e) => {
                            if (e.source !== yt.frame.contentWindow) return;
                            let d; try { d = JSON.parse(e.data); } catch { return; }
                            if (d && d.info && d.info.videoData && d.info.videoData.video_id === ${JSON.stringify(ZOO)}) { removeEventListener('message', on); yt.cmd('playVideo'); }
                        };
                        addEventListener('message', on);
                        yt.cmd('cueVideoById', [{ videoId: ${JSON.stringify(ZOO)}, startSeconds: 0 }]); return true; })()`);
                    await sleep(4500);
                    const r = await ev(SPAN(at, at + 60000));
                    results[label] = r;
                    const posted = r.sent.find((x) => x[1] === 'playVideo')?.[0];
                    out(label, `play at ${posted}: ` + r.msgs.filter((m) => m[2] === 'infoDelivery' && m[3] && typeof m[3] === 'object' && 'playerState' in m[3]).map((m) => `${m[0]}:${m[3].playerState}`).join(' '));
                    await cmd('loadVideoById', [{ videoId: RICK, startSeconds: 0 }]);
                    await plays(RICK, 10000);
                    await sleep(800);
                }
            }
        });

        await run('live', 'a live stream in a new frame; the zoo loaded into it, then the stream again, then Rick', async () => {
            let live = null;
            for (const id of LIVES) {
                await fresh(id, { wait: false });
                await sleep(4000);
                const v = await ev('({ live: __yt.info.videoData && __yt.info.videoData.isLive, state: __yt.info.playerState, err: __yt.info.videoData && __yt.info.videoData.errorCode })');
                out(`live candidate ${id}`, v);
                if (v.live && v.state === 1) {
                    live = id;
                    break;
                }
            }
            if (!live) {
                results.missing = 'no candidate was live and playing';
                return;
            }
            results.live = live;
            await sleep(3000);
            await act('live to a video', turnTo(ZOO), 5000);
            await act('a video to live', turnTo(live), 7000);
            await act('live to a longer video', turnTo(RICK), 5000);
        });
    }

    // The stage: fullscreen of the stage and its bar from the bar's
    // button, the fallback: a new frame in it, YouTube's own fullscreen
    // taken away by fs=0, and where the focus goes.
    async function stage() {
        // What fs=0 takes away, against a frame without it.
        for (const more of ['', 'fs=0']) {
            const kind = more || 'default';
            await fresh(RICK, { more });
            await sleep(2000);
            const controls = await showControls();
            results[`${kind}: YouTube's fullscreen button`] = controls.full ? { name: controls.full.name, shown: controls.full.shown } : null;
            out(`${kind}: YouTube's fullscreen button`, controls.full);
            results[`${kind}: buttons`] = controls.buttons;
            if (!w.touch) {
                await act(`${kind}: a double click on the video`, async () => w.dbl(...(await center())), 2500);
                out('left by', await leave());
                // The focus is in the frame after the clicks, so the key is
                // the player's.
                await act(`${kind}: f in the player`, () => w.key('f'), 2500);
                out('left by', await leave());
            } else {
                await act(`${kind}: a double tap on the video`, async () => w.dbl(...(await center())), 2500);
                out('left by', await leave());
            }
        }
        await save('stage-fs0', { video: RICK, note: "YouTube's fullscreen button, its double click and its f, in a frame as shipped and in one with fs=0" });

        // The stage in fullscreen, and frames made again in it.
        await fresh(RICK, { more: 'fs=0' });
        await sleep(2000);
        const bar = await ev('__yt.barAt()');
        await act("fullscreen of the stage by the bar's button", () => w.click(bar.x, bar.y), 2500);
        await shot('stage-root');
        await act('a new frame in the fullscreen stage', () => fresh(ZOO, { more: 'fs=0' }), 5000);
        await shot('stage-root-next');
        await act('a second new frame in the fullscreen stage', () => fresh(RICK, { more: 'fs=0' }), 5000);
        // The focus: a click on the video, the page taking it back, a key,
        // and a click again.
        await act('a click on the video in the fullscreen stage', async () => w.click(...(await center())), 2500);
        await act('the page takes the focus back to the stage', () => ev('__yt.home()'), 1500);
        if (!w.touch) await act('k, the focus on the stage', () => w.key('k'), 2000);
        await act('a second click on the video in the fullscreen stage', async () => w.click(...(await center())), 2500);
        if (!w.touch) await act('f in the player, the stage fullscreen, fs=0', () => w.key('f'), 2500);
        await act('a third new frame, the focus in the old one', () => fresh(ZOO, { more: 'fs=0' }), 5000);
        results.left = await leave();
        out('left by', results.left);
        results['after leaving'] = { after: await full() };

        if (!w.touch) {
            // The stage's f as the way in and out.
            await ev('(__yt.fKey = "root", __yt.home())');
            await act("fullscreen of the stage by the stage's f", () => w.key('f'), 2500);
            await act("the stage's f again", () => w.key('f'), 2500);
        }
        await save('stage', { video: RICK, note: "the stage and its bar in fullscreen from the bar's button, with frames of fs=0 made again in it, and the focus after a click on the video there" });
    }

    // The volume: what the player keeps of its sound into the next video.
    async function volume() {
        const sound = async () => {
            const i = await inside();
            return { reported: await ev('({ muted: __yt.info.muted, volume: __yt.info.volume })'), video: { muted: i.muted, volume: i.volume }, kept: i.kept, session: i.session };
        };
        const note = async (label) => {
            results[label] = { sound: await sound() };
            out(label, results[label]);
        };
        await fresh(RICK);
        await sleep(2500);
        await note('a new frame, nothing set');

        // The member's own change, in the player.
        const controls = await showControls();
        out('controls', { mute: controls.mute, buttons: controls.buttons });
        if (controls.mute?.shown) {
            await act("a click on the player's mute button", () => w.click(controls.mute.x, controls.mute.y), 2000);
            await note("after the member's mute");
            await act("loadVideoById, the member's mute on", turnTo(ZOO, { plain: true }), 5000);
            await note("one frame, the next video, after the member's mute");
            await fresh(RICK);
            await sleep(2500);
            await note("a new frame, after the member's mute");
            const again = await showControls();
            if ((await inside()).muted && again.mute?.shown) await act("a click on the player's mute button, to unmute", () => w.click(again.mute.x, again.mute.y), 2000);
        } else {
            results["the player's mute button"] = { missing: true, buttons: controls.buttons };
        }
        if (!w.touch) {
            // The player's volume keys, the focus in the frame: a click on
            // the video, which pauses it, then the arrows, then k.
            await w.click(...(await center()));
            await sleep(500);
            await act('ArrowDown four times in the player', async () => { for (let i = 0; i < 4; i++) { await w.key('ArrowDown'); await sleep(150); } }, 1500);
            await w.key('k');
            await sleep(1500);
            await note("after the member's volume keys");
            await act("loadVideoById, the member's volume set", turnTo(ZOO, { plain: true }), 5000);
            await note("one frame, the next video, after the member's volume keys");
            await fresh(RICK);
            await sleep(2500);
            await note("a new frame, after the member's volume keys");
        }
        await save('volume-member', { video: RICK, sound: true, note: "the member's mute and volume, set in the player by real input, into the next video in one frame and in a new one" });

        // The page's commands.
        await fresh(RICK);
        await sleep(2500);
        await note('a new frame, before the commands');
        await act('setVolume 30 and mute, by command', async () => { await cmd('setVolume', [30]); await cmd('mute'); }, 2000);
        await note('after the commands');
        await act('loadVideoById, after the commands', turnTo(ZOO, { plain: true }), 5000);
        await note('one frame, the next video, after the commands');
        await fresh(RICK);
        await sleep(2500);
        await note('a new frame, after the commands');
        await save('volume-command', { video: RICK, sound: true, note: 'setVolume and mute by command, into the next video in one frame and in a new one' });
    }

    // The frame's address changed, the third way to the next video: the
    // frame stays and its document goes.
    async function nav() {
        await fresh(RICK);
        await sleep(2000);
        if (await enterByButton()) await act("the frame's address changed, fullscreen by YouTube's button", () => ev(`(__yt.answered = false, __yt.loaded = false, __yt.frame.src = ${JSON.stringify(embed(ZOO))}, true)`), 6000);
        out('left by', await leave());
        await fresh(RICK);
        await sleep(2000);
        const at = await ev('__yt.frameBarAt()');
        await act("fullscreen of the frame by the page's button", () => w.click(at.x, at.y), 2500);
        await act("the frame's address changed, fullscreen by the page's request", () => ev(`(__yt.answered = false, __yt.loaded = false, __yt.frame.src = ${JSON.stringify(embed(ZOO))}, true)`), 6000);
        await act("the frame's address changed again", () => ev(`(__yt.answered = false, __yt.loaded = false, __yt.frame.src = ${JSON.stringify(embed(RICK))}, true)`), 6000);
        out('left by', await leave());
        await save('nav', { video: RICK, note: "the frame kept and its address changed, in fullscreen by YouTube's button and by the page's request" });
    }

    // A page that has run a phase before keeps its record: this one's
    // starts now.
    const started = (phase) => async (...args) => {
        from = await ev('__yt.now()');
        return phase(...args);
    };
    return { fork: started(fork), turn: started(turn), stage: started(stage), volume: started(volume), nav: started(nav) };
}

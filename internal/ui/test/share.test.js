import assert from 'node:assert/strict';
import { test } from 'node:test';
import answers from '../../denproto/testdata/answers.json';
import {
    CALL_PRESETS, MAX_WATCHING, SHARE_DEFAULTS, displayOptions, fitPixels, mbps, ownBrowser, presetOf, readShare, readShareLevels, receivingSections,
    refusalText, screenOwner, SEALING, shareAudio, shareBlocked, shareCost, shareLevel, shareQuality, sharersIn, sharingAcross, slidShare, startedAgain,
    stereoAnswer, toggledShare, uploadNeeded, WATCH_AGAIN, watchersOf, withShareLevel,
} from '../src/voice/share.js';

const limits = { members: 15, callers: 30, shares: 1, share_viewers: 8, share_bitrate: 2_000_000, share_height: 1080, share_fps: 30 };

test("the browser's kept choices are read, with defaults for anything else", () => {
    assert.deepEqual(readShare(''), SHARE_DEFAULTS);
    assert.deepEqual(readShare('not json'), SHARE_DEFAULTS);
    assert.deepEqual(readShare('[1]'), SHARE_DEFAULTS);
    assert.deepEqual(readShare(JSON.stringify({ height: 1440, fps: 60, hint: 'motion', sound: false })),
        { height: 1440, fps: 60, hint: 'motion', sound: false });
    assert.deepEqual(readShare(JSON.stringify({ height: 1000, fps: 24, hint: 'text', sound: 'yes' })), SHARE_DEFAULTS);
});

test("a share goes at the member's choices, held to the den's limits", () => {
    assert.deepEqual(shareQuality(limits, { height: 1440, fps: 60 }), { height: 1080, fps: 30, bitrate: 2_000_000 });
    assert.deepEqual(shareQuality({ ...limits, share_height: 2160, share_fps: 60 }, { height: 720, fps: 15 }), { height: 720, fps: 15, bitrate: 2_000_000 });
});

test("a share keeps its shape and no more pixels than the den's size allows", () => {
    assert.deepEqual(fitPixels(1920, 1080, 1080), { width: 1920, height: 1080, scale: 1 });
    assert.deepEqual(fitPixels(1280, 720, 1080), { width: 1280, height: 720, scale: 1 });
    // A 4K screen comes down to 1080p.
    const uhd = fitPixels(3840, 2160, 1080);
    assert.equal(uhd.scale, 2);
    assert.deepEqual([uhd.width, uhd.height], [1920, 1080]);
    // An ultrawide one keeps its shape, with as many pixels as 1080p.
    const wide = fitPixels(3440, 1440, 1080);
    assert.ok(wide.width * wide.height <= 1920 * 1080, `${wide.width}×${wide.height}`);
    assert.ok(Math.abs(wide.width / wide.height - 3440 / 1440) < 0.01);
    assert.ok(wide.width > 1920, 'an ultrawide share comes out wider than 1920');
    // So does a window standing on end.
    const tall = fitPixels(1440, 2560, 720);
    assert.ok(tall.width * tall.height <= 1280 * 720);
    assert.ok(tall.height > 720);
    assert.equal(tall.width % 2, 0);
    assert.equal(tall.height % 2, 0);
    // A size the browser hasn't told yet is left alone.
    assert.equal(fitPixels(undefined, undefined, 1080).scale, 1);
});

test('the browser is asked for the frame rate, and for sound only when wanted, without the call', () => {
    const withSound = displayOptions({ height: 1080, fps: 30 }, true);
    assert.deepEqual(withSound.video, { frameRate: { ideal: 30, max: 30 } });
    assert.equal(withSound.audio.restrictOwnAudio, true);
    assert.equal(withSound.audio.echoCancellation, false);
    assert.equal(withSound.selfBrowserSurface, 'exclude');
    const silent = displayOptions({ height: 720, fps: 15 }, false);
    assert.equal(silent.audio, false);
    assert.equal(silent.systemAudio, 'exclude');
});

// An offer the way the den writes one: the microphone's section first,
// then others' voices, the member's screen and its sound, and a share
// they watch.
const sdp = [
    'v=0', 'o=- 1 2 IN IP4 0.0.0.0', 's=-', 't=0 0',
    'm=audio 9 UDP/TLS/RTP/SAVPF 111', 'a=mid:0', 'a=rtpmap:111 opus/48000/2', 'a=recvonly',
    'm=audio 9 UDP/TLS/RTP/SAVPF 111', 'a=mid:1', 'a=msid:7 audio', 'a=sendonly',
    'm=video 9 UDP/TLS/RTP/SAVPF 98', 'a=mid:2', 'a=rtpmap:98 VP9/90000', 'a=recvonly',
    'm=audio 9 UDP/TLS/RTP/SAVPF 111', 'a=mid:3', 'a=recvonly',
    'm=video 9 UDP/TLS/RTP/SAVPF 98', 'a=mid:4', 'a=msid:screen-7 screen', 'a=sendonly',
    '',
].join('\r\n');

test('the screen and its sound go on the sections the den receives them on, past the microphone', () => {
    assert.deepEqual(receivingSections(sdp), { screen: '2', sound: '3' });
    const first = sdp.split('m=video')[0];
    assert.deepEqual(receivingSections(first), { screen: null, sound: null });
    const noSound = sdp.replace('a=mid:3\r\na=recvonly', 'a=mid:3\r\na=inactive');
    assert.deepEqual(receivingSections(noSound), { screen: '2', sound: null });
});

test("a share's stream names its member, and nothing else does", () => {
    assert.equal(screenOwner('screen-7'), '7');
    assert.equal(screenOwner('screen-1234567890'), '1234567890');
    for (const id of ['7', 'screen-', 'screen-07', 'screen-7 ', 'xscreen-7', 'screen-a']) assert.equal(screenOwner(id), '', id);
});

test('who shares, and who watches whom', () => {
    const call = { channel_id: '41', members: [{ id: '7', sharing: true, sound: true }, { id: '8', watching: ['7'] }, { id: '9', watching: ['7'] }] };
    assert.deepEqual(sharersIn(call), ['7']);
    assert.deepEqual(watchersOf(call, '7'), ['8', '9']);
    assert.deepEqual(watchersOf(call, '8'), []);
    assert.deepEqual(watchersOf(undefined, '7'), []);
    assert.equal(sharingAcross([call, { channel_id: '42', members: [{ id: '3', sharing: true }] }]), 2);
});

test("a share the den wouldn't take is refused before the member picks one", () => {
    const calls = [{ channel_id: '41', members: [{ id: '7', sharing: true }] }];
    assert.match(shareBlocked(limits, calls), /one share at a time/);
    assert.equal(shareBlocked({ ...limits, shares: 2 }, calls), '');
    assert.match(shareBlocked({ ...limits, shares: 0 }, []), /doesn't allow/);
    assert.equal(shareBlocked(null, calls), '');
});

test('each refusal says why', () => {
    for (const reason of ['off', 'full', 'staff_muted', 'rate_limited']) {
        assert.notEqual(refusalText('share', reason, limits), "The den couldn't start your share.", reason);
    }
    assert.match(refusalText('watch', 'full', limits), /\(8\)/);
    assert.match(refusalText('watch', 'full', limits), new RegExp(String(MAX_WATCHING)));
    assert.equal(refusalText('watch', 'not_sharing'), 'That share has ended.');
    assert.equal(refusalText('watch', 'something new'), "The den couldn't show you that share.");
});

test("the limits' cost at most", () => {
    const cost = shareCost(limits, 96000);
    assert.equal(Math.round(cost.video), 16_800_000);
    // Two talking to the call's 14 others, each sealed.
    assert.equal(Math.round(cost.voice), Math.round(2 * 14 * (96000 * 1.2 + SEALING)));
    assert.equal(mbps(cost.video), '17 Mbps');
    assert.equal(mbps(cost.voice), '3.5 Mbps');
});

test('a small group is a new den\'s limits, and both presets are within what a den takes', () => {
    assert.deepEqual(CALL_PRESETS.small, limits);
    for (const p of Object.values(CALL_PRESETS)) {
        assert.ok(p.members >= 2 && p.members <= 30 && p.callers >= 2 && p.callers <= 100, JSON.stringify(p));
        assert.ok(p.shares >= 0 && p.shares <= 10 && p.share_viewers >= 1 && p.share_viewers <= 29, JSON.stringify(p));
    }
});

test('limits match the preset they equal, and are custom otherwise', () => {
    assert.equal(presetOf(limits), 'small');
    assert.equal(presetOf({ ...CALL_PRESETS.large }), 'large');
    assert.equal(presetOf({ ...limits, share_fps: 60 }), 'custom');
    assert.equal(presetOf({ ...limits, shares: 0 }), 'custom');
});

test('the upload calls need at full load is their video and voice together', () => {
    assert.equal(mbps(uploadNeeded(CALL_PRESETS.small, 96000)), '20 Mbps');
    assert.equal(mbps(uploadNeeded(CALL_PRESETS.large, 96000)), '70 Mbps');
    assert.equal(uploadNeeded({ ...limits, shares: 0 }, 96000), shareCost(limits, 96000).voice);
});

// The soundboard streams a sound to everyone in a call at 64 kbps.
test("with a soundboard, the upload counts a sound to everyone in a full call", () => {
    assert.equal(shareCost(limits, 96000).sounds, 0);
    assert.equal(Math.round(shareCost(limits, 96000, true).sounds), Math.round(15 * 64000 * 1.2));
    assert.equal(Math.round(uploadNeeded(limits, 96000, true) - uploadNeeded(limits, 96000)), Math.round(15 * 64000 * 1.2));
});

test('share audio is described for the browser and system the page is in', () => {
    assert.deepEqual(shareAudio('firefox', 'windows'), { supported: false, text: "Firefox can't share audio." });
    assert.deepEqual(shareAudio('firefox', 'linux'), { supported: false, text: "Firefox can't share audio." });
    assert.deepEqual(shareAudio('chromium', 'windows'), { supported: true, text: "A tab's audio, or this computer's without the call." });
    assert.deepEqual(shareAudio('chromium', 'linux'), { supported: true, text: "A tab's audio." });
});

test("where the helper reads an app's sound, every browser shares it, picked while sharing", () => {
    assert.deepEqual(shareAudio('firefox', 'linux', true), { supported: true, text: "An app's audio, picked while you share." });
    assert.deepEqual(shareAudio('firefox', 'windows', true), { supported: true, text: "An app's audio, picked while you share." });
    assert.deepEqual(shareAudio('chromium', 'windows', true),
        { supported: true, text: "A tab's audio, this computer's without the call, or an app's." });
    assert.deepEqual(shareAudio('chromium', 'linux', true), { supported: true, text: "A tab's audio, or an app's, picked while you share." });
    assert.deepEqual(shareAudio('chromium', 'linux', false), shareAudio('chromium', 'linux'));
});

test('a share turned down, muted and unmuted plays where it was', () => {
    let w = { volume: 1, level: 1 };
    w = { ...w, ...slidShare(w, 0.4) };
    assert.deepEqual(w, { volume: 0.4, level: 0.4 });
    w = { ...w, volume: toggledShare(w) };
    assert.equal(w.volume, 0);
    w = { ...w, volume: toggledShare(w) };
    assert.equal(w.volume, 0.4);
    // The slider taken to 0 mutes it too, keeping the level to go back to.
    w = { ...w, ...slidShare(w, 0) };
    assert.deepEqual(w, { volume: 0, level: 0.4 });
    assert.equal(toggledShare(w), 0.4);
    assert.deepEqual(slidShare(w, 0.333), { volume: 0.35, level: 0.35 });
});

test("a share's level is kept by den and sharer, and read as the next watch starts", () => {
    let levels = withShareLevel({}, 'D', '7', 0.3);
    levels = withShareLevel(levels, 'E', '7', 0.6);
    const kept = readShareLevels(JSON.stringify(levels));
    assert.equal(shareLevel(kept, 'D', '7'), 0.3);
    assert.equal(shareLevel(kept, 'E', '7'), 0.6);
    assert.equal(shareLevel(kept, 'D', '8'), 1, 'another sharer plays at full');
    assert.deepEqual(withShareLevel(kept, 'D', '7', 1), { 'E:7': 0.6 }, 'full drops out');
    // Anything that isn't a level is skipped.
    assert.deepEqual(readShareLevels(JSON.stringify({ 'D:1': 0, 'D:2': 1.5, 'D:3': 'loud', 'D:4': 0.5 })), { 'D:4': 0.5 });
    assert.deepEqual(readShareLevels('nope'), {});
    assert.deepEqual(readShareLevels('[0.5]'), {});
});

test('a share watched as it ended is watched again while its sharer starts another within five minutes, once', () => {
    assert.equal(WATCH_AGAIN, 5 * 60 * 1000);
    const ended = new Map([['7', { label: 'Bo', at: 1000 }], ['8', { label: 'Cy', at: 2000 }], ['9', { label: 'Di', at: 3000 }]]);
    assert.deepEqual(startedAgain(ended, [], 1000 + WATCH_AGAIN), [], 'nobody shares');
    assert.deepEqual([...ended.keys()], ['7', '8', '9'], 'all still within their time, the first at its last moment');
    // Bo's time ran out a moment ago; Cy shares in time; Di shares nothing.
    assert.deepEqual(startedAgain(ended, ['7', '8', '5'], 1001 + WATCH_AGAIN), [{ member: '8', label: 'Cy' }]);
    assert.deepEqual([...ended.keys()], ['9'], 'the one watched again and the one too late are both forgotten');
    assert.deepEqual(startedAgain(ended, ['7', '8'], 1002 + WATCH_AGAIN), [], 'each once');
    assert.deepEqual(startedAgain(ended, ['9'], 3001 + WATCH_AGAIN), []);
    assert.equal(ended.size, 0);
    assert.deepEqual(startedAgain(new Map(), ['7'], 0), [], 'a share never watched stays a click');
});

const FIREFOX = 'Mozilla/5.0 (X11; Linux x86_64; rv:153.0) Gecko/20100101 Firefox/153.0';
const CHROME = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Safari/537.36';
const EDGE = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Safari/537.36 Edg/156.0.0.0';

test("an app whose whole name is a browser of the page's own family is its own, with or without .exe or a channel's ending", () => {
    for (const name of ['Firefox', 'firefox', 'firefox-esr', 'FIREFOX.EXE', 'Firefox Developer Edition', 'LibreWolf', 'Zen', 'zen.exe', 'IceCat']) {
        assert.equal(ownBrowser(name, FIREFOX), true, name);
        assert.equal(ownBrowser(name, CHROME), false, `${name} in Chromium`);
    }
    for (const name of ['Chromium', 'chromium-browser', 'Google Chrome', 'chrome.exe', 'Microsoft Edge', 'msedge.exe', 'Brave', 'vivaldi-bin', 'Opera', 'opera.exe',
        'Thorium', 'Arc.exe']) {
        assert.equal(ownBrowser(name, CHROME), true, name);
        assert.equal(ownBrowser(name, EDGE), true, `${name} in Edge`);
        assert.equal(ownBrowser(name, FIREFOX), false, `${name} in Firefox`);
    }
    // A game whose name holds a browser's word is a game.
    for (const name of ['Game', 'Spotify', 'Hedgewars', 'Operation Flashpoint', 'steam.exe', '<img src=x onerror=alert(1)>', "Mirror's Edge", 'Edge of Eternity',
        'Brave Frontier', 'Phantom of the Opera', 'Vivaldi Concerto', 'Chromecast', 'constructor', '__proto__']) {
        assert.equal(ownBrowser(name, CHROME) || ownBrowser(name, FIREFOX), false, name);
    }
    assert.equal(ownBrowser('Firefox', ''), false, 'a browser that names neither family');
    assert.equal(ownBrowser('Chromium', 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/156.0.0.0 Safari/537.36'), true, 'a headless Chromium');
    // A name with a package's ending and a channel's loses both.
    for (const name of ['Brave Browser Beta', 'Brave Browser Nightly', 'brave-browser-beta', 'google-chrome-unstable', 'vivaldi-snapshot', 'Google Chrome Canary']) {
        assert.equal(ownBrowser(name, CHROME), true, name);
        assert.equal(ownBrowser(name, FIREFOX), false, `${name} in Firefox`);
    }
    assert.equal(ownBrowser('Firefox Nightly', FIREFOX), true);
    assert.equal(ownBrowser('Beta', CHROME), false, 'an ending alone names no browser');
    assert.equal(ownBrowser('Browser', CHROME), false);
});

// A watcher's offer as the den writes one, Pion's way: the member's
// microphone, which the den receives; another member's voice; the
// soundboard, which asks for stereo too; and the share the member watches,
// its screen and its sound.
const VOICE = 'minptime=10;useinbandfec=1;usedtx=1;maxaveragebitrate=64000';
const STEREO = 'minptime=10;useinbandfec=1;stereo=1;sprop-stereo=1;maxaveragebitrate=128000';
const offerSection = (kind, mid, msid, fmtp) => [
    `m=${kind} 9 UDP/TLS/RTP/SAVPF ${kind === 'audio' ? 111 : 98}`, 'c=IN IP4 0.0.0.0', `a=mid:${mid}`,
    ...(kind === 'audio' ? ['a=rtpmap:111 opus/48000/2', `a=fmtp:111 ${fmtp}`] : ['a=rtpmap:98 VP9/90000', 'a=fmtp:98 profile-id=0']),
    ...(msid ? [`a=ssrc:${100 + Number(mid)} msid:${msid}`, `a=msid:${msid}`, 'a=sendonly'] : ['a=recvonly']),
];
const watcherOffer = (sections) => ['v=0', 'o=- 1 2 IN IP4 0.0.0.0', 's=-', 't=0 0', ...sections.flat(), ''].join('\r\n');
const fullOffer = watcherOffer([
    offerSection('audio', 0, '', VOICE),
    offerSection('audio', 1, '1002 7f3a', VOICE),
    offerSection('audio', 2, 'soundboard soundboard', STEREO),
    offerSection('video', 3, 'screen-1001 screen', ''),
    offerSection('audio', 4, 'screen-1001 sound', STEREO),
]);

// chromiumAnswer answers fullOffer as Chromium does: the real answer's
// sending section for the microphone, and its receiving one for each of
// the rest, with its mid, and for the screen its kind.
function chromiumAnswer() {
    const [head, sending, receiving] = answers.chromium.replace(/\r\n$/, '').split('\r\nm=');
    const audio = (mid) => `m=${receiving}`.replace('a=mid:1', `a=mid:${mid}`);
    const video = (mid) => audio(mid).replace('m=audio 9 UDP/TLS/RTP/SAVPF 111', 'm=video 9 UDP/TLS/RTP/SAVPF 98').replace(
        'a=rtpmap:111 opus/48000/2\r\na=rtcp-fb:111 transport-cc\r\na=fmtp:111 minptime=10;useinbandfec=1',
        'a=rtpmap:98 VP9/90000\r\na=rtcp-fb:98 transport-cc\r\na=fmtp:98 profile-id=0',
    );
    return `${[head.replace('BUNDLE 0 1', 'BUNDLE 0 1 2 3 4'), `m=${sending}`, audio(1), audio(2), video(3), audio(4)].join('\r\n')}\r\n`;
}

test("a watcher's answer asks for a share's sound in stereo, and for nothing else", () => {
    const answer = chromiumAnswer();
    assert.equal((answer.match(/a=fmtp:111 minptime=10;useinbandfec=1\r\n/g) || []).length, 4, "Chromium's answer leaves stereo out of every section");
    const got = stereoAnswer(answer, fullOffer);
    const sections = got.split('\r\nm=');
    assert.equal(sections.length, 6);
    assert.match(sections[5], /a=mid:4\r\n[\s\S]*a=fmtp:111 minptime=10;useinbandfec=1;stereo=1\r\n/, "the share's sound");
    for (const i of [1, 2, 3]) assert.match(sections[i], /a=fmtp:111 minptime=10;useinbandfec=1(\r\n|$)/, `section ${i - 1}, the soundboard's among them, as it was`);
    assert.match(sections[4], /a=fmtp:98 profile-id=0$/, 'the screen as it was');
    // Nothing else moved, byte for byte.
    assert.equal(got, answer.replace(/(a=mid:4\r\n[\s\S]*a=fmtp:111 minptime=10;useinbandfec=1)/, '$1;stereo=1'));
});

test("the real answers: Chromium's gains stereo for a share's sound, and Firefox's, which asks for it already, comes back as it was", () => {
    // Each answers an offer whose second section is a share's sound.
    const offer = watcherOffer([offerSection('audio', 0, '', VOICE), offerSection('audio', 1, 'screen-1001 sound', STEREO)]);
    const chromium = stereoAnswer(answers.chromium, offer);
    assert.notEqual(chromium, answers.chromium);
    const at = answers.chromium.lastIndexOf('a=fmtp:111 minptime=10;useinbandfec=1') + 'a=fmtp:111 minptime=10;useinbandfec=1'.length;
    assert.equal(chromium, `${answers.chromium.slice(0, at)};stereo=1${answers.chromium.slice(at)}`);
    assert.equal(stereoAnswer(answers.firefox, offer), answers.firefox);
});

test('an answer to an offer with no share\'s sound comes back as it was', () => {
    const answer = chromiumAnswer();
    const none = watcherOffer([
        offerSection('audio', 0, '', VOICE), offerSection('audio', 1, '1002 7f3a', VOICE), offerSection('audio', 2, 'soundboard soundboard', STEREO),
        offerSection('video', 3, 'screen-1001 screen', ''), offerSection('audio', 4, '1003 9c1d', VOICE),
    ]);
    assert.equal(stereoAnswer(answer, none), answer);
    // A stream that only looks like a share's, or a share's named only in an ssrc line, is none.
    for (const msid of ['screen-01 sound', 'xscreen-1001 sound', 'screen- sound']) {
        assert.equal(stereoAnswer(answer, fullOffer.replace('a=msid:screen-1001 sound', `a=msid:${msid}`)), answer, msid);
    }
    assert.equal(stereoAnswer(answer, fullOffer.replace('a=msid:screen-1001 sound', 'a=x-msid:screen-1001 sound')), answer, 'an ssrc line alone');
    assert.equal(stereoAnswer(answer, ''), answer);
});

test("only a section the den sends a share's sound on asks for stereo: not one it receives on, nor one going both ways or neither", () => {
    const answer = chromiumAnswer();
    const audio = (mid, msid, dir) => offerSection('audio', mid, msid, STEREO).map((l) => (l === 'a=sendonly' ? `a=${dir}` : l));
    const offer = (mic, sound) => watcherOffer([
        audio(0, ...mic), offerSection('audio', 1, '1002 7f3a', VOICE), offerSection('audio', 2, 'soundboard soundboard', STEREO),
        offerSection('video', 3, 'screen-1001 screen', ''), audio(4, ...sound),
    ]);
    const voice = ['1003 9c1d', 'sendonly'];
    assert.equal(stereoAnswer(answer, offer(['screen-5 x', 'recvonly'], voice)), answer, "the microphone's, named for a share");
    for (const dir of ['sendrecv', 'inactive', 'recvonly']) {
        assert.equal(stereoAnswer(answer, offer(['', 'recvonly'], ['screen-5 sound', dir])), answer, `a share's sound, ${dir}`);
    }
    assert.equal(stereoAnswer(answer, offer(['screen-5 x', 'recvonly'], ['screen-5 sound', 'sendonly'])),
        answer.replace(/(a=mid:4\r\n[\s\S]*a=fmtp:111 minptime=10;useinbandfec=1)/, '$1;stereo=1'), "the share's sound, sendonly");
});

test('a description with bare line ends keeps them', () => {
    const answer = chromiumAnswer().replaceAll('\r\n', '\n');
    const got = stereoAnswer(answer, fullOffer.replaceAll('\r\n', '\n'));
    assert.ok(!got.includes('\r'));
    assert.equal(got, stereoAnswer(chromiumAnswer(), fullOffer).replaceAll('\r\n', '\n'));
    assert.equal(stereoAnswer(answer, fullOffer), got, 'whatever ends the offer\'s lines');
});

test("stereo is a parameter of its own: sprop-stereo isn't it, stereo=0 becomes it, and a payload with none gains a line", () => {
    const offer = watcherOffer([offerSection('audio', 0, 'screen-7 sound', STEREO)]);
    const answer = (lines) => ['v=0', 's=-', 'm=audio 9 UDP/TLS/RTP/SAVPF 111 63', 'a=mid:0', ...lines, ''].join('\r\n');
    assert.equal(stereoAnswer(answer(['a=rtpmap:111 opus/48000/2', 'a=fmtp:111 sprop-stereo=1']), offer),
        answer(['a=rtpmap:111 opus/48000/2', 'a=fmtp:111 sprop-stereo=1;stereo=1']));
    assert.equal(stereoAnswer(answer(['a=rtpmap:111 opus/48000/2', 'a=fmtp:111 stereo=0;useinbandfec=1']), offer),
        answer(['a=rtpmap:111 opus/48000/2', 'a=fmtp:111 stereo=1;useinbandfec=1']));
    assert.equal(stereoAnswer(answer(['a=rtpmap:111 opus/48000/2', 'a=rtpmap:63 red/48000/2', 'a=fmtp:63 111/111']), offer),
        answer(['a=rtpmap:111 opus/48000/2', 'a=fmtp:111 stereo=1', 'a=rtpmap:63 red/48000/2', 'a=fmtp:63 111/111']), "RED's isn't Opus's");
    // Firefox writes a payload's parameters before its rtpmap.
    assert.equal(stereoAnswer(answer(['a=fmtp:111 useinbandfec=1', 'a=rtpmap:111 OPUS/48000/2']), offer),
        answer(['a=fmtp:111 useinbandfec=1;stereo=1', 'a=rtpmap:111 OPUS/48000/2']));
});

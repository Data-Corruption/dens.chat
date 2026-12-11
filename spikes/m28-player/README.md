# spikes/m28-player

M28.0's player spike, for M28.1's sync module; thrown away when M28.1 lands. The question is the plan's *The player*: can the page drive YouTube's player and read it, by raw `postMessage`, with `enablejsapi=1` under the frame's sandbox and the page's CSP as shipped, in Chromium, Firefox and the Android app's WebView? And what do the reports say about time, length, state, errors, a member's own act, ads, buffering, refused videos, live streams, drift and seeks?

Measured 2026-12-11: Chromium 156.0.8078.114 and Firefox ESR 153.8.0 in `dens-browsers-2` (launched as `drive-youtube.mjs` does: Chromium headless with `autoplay: 'gesture'`, Firefox headless without `media`), and the development APK's WebView (Chrome 145) in `dens-android`'s Android 17 emulator. The frame is youtube.jsx's (same `sandbox`, `allow`, `referrerpolicy`), its address `…/embed/ID?autoplay=1&enablejsapi=1`, made by the page's document; the page posts to it with `postMessage(JSON.stringify(…), 'https://www.youtube-nocookie.com')`.

**Answer: it holds by the plan's test. Commands and reports work in Chromium, Firefox and the WebView.** Apart from that: in this container's browsers some videos stop at about 42 s (*Some videos stop at about 42 s*), which may reach the shipped chat player too, and is the author's to check.

## Some videos stop at about 42 s (the author's check)

In the browser checks' container, Blender's Sintel (`eRsGyueVLvQ`) and Tears of Steel (`R6MlUcmOul8`) stop at about 42 s of play: `onError` **5**, `videoData.errorCode: "ump.spsrejectfailure"`, `playerState` −1, the video back at 0 (fixtures `stop-at-42s-*`). Both browsers stopped at the same media time (42.68 s and 42.67 s). On Sintel, a seek past what's buffered stuck in buffering or failed the same way. **Rick Astley (`dQw4w9WgXcQ`) in the same shipped frame plays on** past 63 s in Chromium and Firefox, and its seeks past the buffer resumed 20 of 20. So it's some videos, not every one.

| Sintel or Tears of Steel, one frame at a time, a minute each | Shipped sandbox | No sandbox |
|---|---|---|
| Chromium, headless (the checks' launch) | stops at ~42 s (2 of 2) | not tried |
| Chromium, headed on Xvfb, `navigator.webdriver` false | stops (3 of 4: one played on) | plays on alone (2 of 2), and beside three sandboxed frames (2 of 2); two at once both stopped at ~45 s |
| Chromium, headed, sandbox with `allow-storage-access-by-user-activation`, with `allow-top-navigation-by-user-activation`, or with every token | stops (3 of 3) | |
| Firefox, headless, `navigator.webdriver` true | stops (2 of 2) | stops at ~46 s (1 of 1) |
| **Android WebView (Google's, Chrome 145)** | **plays on: a minute alone, and two at once ten minutes** | plays on (1 of 1) |
| *Rick Astley, for comparison* | *plays on: headed Chromium and headless Firefox (1 of 1 each)* | |

In four Sintel frames at once, all sandboxed, one of the four played on each time, whichever it was. So for these videos the sandbox weighs on it but doesn't decide it, and Google's own WebView, the nearest thing here to a member's Chrome, played them through. It reads like YouTube's streaming protection refusing what it takes for automation, for some videos, more readily in a sandboxed frame; it can't be settled here. **The author's check:** in shipped Dens, in their own Chrome and Firefox, play `https://www.youtube.com/watch?v=eRsGyueVLvQ` and `https://www.youtube.com/watch?v=dQw4w9WgXcQ` in chat past two minutes each, then seek them. If Sintel stops near 42 s, some videos are broken in the chat player now, M28.1 needs the frame's sandbox looked at, and the room's "a failed video is passed over as an end is" would skip a video for everyone the moment one member's player fails.

Because of it, the measurements below play each sandboxed Sintel frame for under about 25 s, a fresh frame for each part, and use Rick Astley where a part needs longer or seeks; the ten-minute drift was tried on two headed Chromiums with Sintel unsandboxed, which stopped too, and ran in the WebView. Fixtures from unsandboxed frames say `unsandboxed: true`.

## Running it

```sh
spikes/m28-player/run.sh api|start|acts|edge|more chromium|firefox   # each 2 to 5 min
spikes/m28-player/run.sh buffer chromium                             # buffering with no seek, 2 min
spikes/m28-player/run.sh drift 600                                   # two headed Chromiums, unsandboxed; here they stopped at ~45 s
spikes/m28-player/run.sh single chromium shipped,none,all            # one frame at a time, a minute each
spikes/m28-player/run.sh matrix chromium base|dens|flagsA|flagsB     # four frames at once, a minute
# The WebView: boot the emulator, install the development APK, start it, then
incus file push spikes/m28-player/drive-android.mjs dens-android/root/
incus exec dens-android -- /root/node /root/drive-android.mjs emulator-5554            # 1, 2 and the minute, 4 min
incus exec dens-android -- /root/node /root/drive-android.mjs emulator-5554 drift 600  # ten minutes, then ten seeks
```

`run.sh` uses the container's `dens-dev` as it is (the window spike's, which serves `/call-window`; the `start` and `api` phases' window cases need it), runs `player-prep.sh` (alice's and bob's instances, paired), and pulls what the driver wrote into `fixtures/`. The WebView leg: `incus exec dens-android -- /root/box.sh boot a17 5554`, `scripts/test/android/phone.sh emulator-5554 install amd64` (after `./scripts/build.sh --android`), `phone.sh emulator-5554 start`; `box.sh halt 5554` after.

## 1. Driving and reading

- **`iframe_api` can't load:** `script-src-elem https://www.youtube.com/iframe_api` is refused by the page's CSP, in all three. Not worked around.
- **The handshake:** after the frame's `load`, the page posts `{"event":"listening","id":1,"channel":"widget"}` once. Without it the player sends nothing at all. Neither `origin=` nor `widget_referrer=` is needed: with or without them the same messages come (fixtures `handshake-*`). Its events (`onStateChange`, `onError`, `onAutoplayBlocked`, `onVideoProgress`, …) come only once asked for, each by `{"event":"command","func":"addEventListener","args":["onStateChange"],"id":1,"channel":"widget"}`; sent right after `listening`, before `onReady`, they take. Sent before the frame's `load`, `listening` is lost: no messages at all, so a page that can miss the load must send it again until the player answers; sent twice, the second gets `alreadyInitialized` and the reports don't double (fixtures `handshake-before-load-*`, `handshake-twice-*`).
- **Every message** came as a JSON string with `event.origin` `https://www.youtube-nocookie.com` and `event.source === frame.contentWindow`, in all three.
- **Where they go: to the window whose code sent the first `listening`.** With the frame in the call's window (`/call-window`) and the page's code posting, every message went to the **opener**, the main page, and none to the call's window. A `listening` posted from the call's own realm first (by DevTools) had them go to the call's window instead (Firefox; not rerun in Chromium); a later one doesn't move them (both). So the page's listener goes on its own `window`, checking origin and `source`, wherever the frame is.
- **What comes, and how often** (fixtures `commands-*`):
  - At the handshake: `initialDelivery` (everything: `apiInterface`, `duration`, `videoData`, `playerState`, `muted`, `volume`, `availableQualityLevels`, `debugText`, `videoUrl`, `videoEmbedCode`, …), `onReady`, `apiInfoDelivery`.
  - **Playing:** one `infoDelivery` every 266 ms (Chromium, 257–274), 283 ms (Firefox, 252–292), 263 ms (WebView), carrying `currentTime`, `currentTimeLastUpdated_` (the player's clock, seconds), `mediaReferenceTime`, `playbackRate`, `progressState`, `videoBytesLoaded`, `videoLoadedFraction`; and, subscribed, an `onVideoProgress` with the same `currentTime` beside each.
  - **Paused:** nothing at all; none in 8.5 s.
  - **On a change:** an `infoDelivery` with `playerState`, `currentTime`, `duration`, `videoData` and more, and an `onStateChange` with the state (−1 unstarted, 0 ended, 1 playing, 2 paused, 3 buffering, 5 cued), within a few ms of each other; `muted`/`volume` changes come as their own `infoDelivery`; quality and rate changes as `onPlaybackQualityChange`/`onPlaybackRateChange`.
  - **Buffering:** state 3, one `infoDelivery` soon after, then none until it ends.
- **Commands** work in all three, each answered within 10 ms: `pauseVideo` → state 2 (4–12 ms); `playVideo` → state 3 then 1 (1 at 260–280 ms in Chromium and the WebView; in Firefox 8–17 ms after a 1.2 s pause, 1.83 s after a 10 s one); `seekTo(t, true)` → state 3 with `currentTime: t` at once, then 1 (~300 ms; 500 ms in the WebView); `mute`/`unMute` → `muted`; `setVolume`; `loadVideoById({videoId, startSeconds})` → states 2, −1, 3, −1, 1 and a new `videoData`.

## 2. Starting with sound, no click in the frame

| Where | `autoplay=1` | `playVideo` | `mute` then `playVideo` |
|---|---|---|---|
| The page, no click in it (Chromium, Firefox) | doesn't start: state −1, time 0 | doesn't start: states −1, 3, −1 and `onAutoplayBlocked` | **plays muted** |
| The page after one click in it | plays with sound | plays with sound | |
| The call's window, opened by a click in the page, no click in it | doesn't start; Chromium sent `onAutoplayBlocked` | doesn't start: −1, 3, −1, `onAutoplayBlocked` | **plays muted** |
| The call's window after one click in it | plays with sound | plays with sound | |
| The WebView, no tap at all | **plays with sound** | **plays with sound** | plays muted |

The window's activation is its own: the page's click doesn't carry into it. The WebView starts anything because the shell sets `mediaPlaybackRequiresUserGesture = false` (`PageActivity.kt`). Judged inside the frame (`video.paused`, `video.muted`), which agreed with the reports each time. So a room opened in a window nobody clicked starts muted at best, and `onAutoplayBlocked` (subscribed) says so.

## 3. Telling acts apart

No report names its cause. Each act gives the same messages whoever made it (fixtures `acts-commands-*`, `acts-member-*`, `acts-in-frame-*`, `seeks-shipped-*`):

| Act | What the page hears |
|---|---|
| The page's `pauseVideo` | state 2 within 4 to 12 ms of sending (20 of 20) |
| A member's click on the video, or `k`, pausing (Chromium, real input) | state 2, 8 to 30 ms after the input |
| The video paused inside the frame by script (both) | state 2 within 9 ms |
| The page's `playVideo` | state 3 within 15 ms, then 1: after 260 to 280 ms in Chromium (10 of 10); in Firefox after 8 to 17 ms following a 1.2 s pause (9 of 10, once 292), 1.83 s following a 10 s pause |
| A member's click or `k`, playing (Chromium) | 3, then 1 after ~270 ms |
| The page's `seekTo(t, true)`, playing | state 3 at once with `currentTime: t` exactly, then 1: after 100 to 360 ms in Chromium, 1.83 to 1.86 s in Firefox (10 of 10 each), 0.5 s in the WebView |
| A member's arrow key (+5 s) or `j` (−10 s), playing (Chromium) | 3 with the time jumped, then 1 after ~280 ms; `j` also passed through 2 |
| The page's `seekTo` while paused | **nothing**, until the next play (Chromium) |
| A member's arrow key while paused (Chromium), or the time set inside the frame while paused (both) | one `infoDelivery` (and `onVideoProgress`) with the new `currentTime`, no state change |
| Buffering with no seek (Chromium; the frame's video requests held from its start, fixture `buffering-chromium`) | after the buffer ran out, 19.6 s in, state 3 with the time unbroken; one `infoDelivery` 259 ms later, then none; state 1 within 256 ms of the requests going through |
| An ad | none appeared |

**The rule that tells them apart is the page's own record:** a report is the page's echo when it is the state its command asked for (and, for a seek, `currentTime` equal to the target) within a short window of sending it, 2 s covering every echo measured (pause and seek's 3 within 15 ms; play's and seek's 1 within 0.4 s in Chromium and the WebView, 1.9 s in Firefox). Outside such a window: a 2 is a member's pause; a 3 then 1 with the time running on from where it was is buffering; a 3 then 1, or a lone `infoDelivery` while paused, with `currentTime` off from where it should be by more than a second is a member's seek. Ads can't be placed in this rule: none showed, and nothing in the reports names one. In Firefox, real input from BiDi never reached the cross-origin frame (a listener inside it counted no pointer and no key), so its member acts were stood in for by script inside the frame, and gave the same reports as Chromium's.

## 4. Edge videos

- **Refused embedding** (`MeJVWBSsPAY`, "Playback on other websites has been disabled by the video owner"): `initialDelivery`, `onReady`, then `onError` **150** at once, and nothing more; `initialDelivery` already says `playerState` −1, `duration` 0, `videoData.isPlayable: false`, `videoData.errorCode: "auth"`. The `onError` came without the subscription too.
- **A missing video** (`aaaaaaaaaaa`): the same, `onError` **150** and `errorCode: "auth"`, not 100; only the frame's text differs ("This video is unavailable"). The reports can't tell missing from refused.
- **A live stream** (Lofi Girl, `rFZHOHl-L8A`; the brief's `jfKfPfyJRdk` now says "This live stream recording is not available", `errorCode: "auth"`): `videoData.isLive: true` (and `isManifestless`, `allowLiveDvr: true`); `currentTime` and `duration` both about 9.89 million s, the stream's own clock, `duration` growing with the wall clock and `currentTime` a few seconds under it; `progressState` carries `isAtLiveHead`, `seekableStart`/`seekableEnd` (a 12-hour window) and `ingestionTime`. A pause (state 2) holds its time; a play after 8 s resumes **where it paused**, behind the head (`isAtLiveHead: false`), not at the edge. `seekTo(0)` goes to the window's start, 12 hours back; `seekTo(duration)` returns to the head. Of the plan's four numbers, only `duration ≈ currentTime` hints at a live stream; telling it surely takes `videoData.isLive`, a boolean outside them.
- **The end** (fixture `ended-*`): `infoDelivery` with `playerState: 0` and `currentTime` equal to `duration`, then `onStateChange` 0.
- **Ads:** none showed in any run, `.ad-showing` never set and no ad field in any report. Not measured.

## 5. Drift and seeks

**Ten minutes left alone** ran only in the WebView: in this container's browsers the Sintel players stopped at about 42 to 46 s (error 5), the two headed unsandboxed Chromiums of the ten-minute run included (fixtures `drift-first-minute-chromium1/2`). There's no ten-minute figure for Chromium or Firefox. So:

| Players, started together | How long | Their difference | Each one's rate against the clock |
|---|---|---|---|
| Two shipped frames in the WebView's one page, one process, one clock (`drift-samples-webview.json`) | 595 s | −1,273 ms at the start, −1,360 ms at the end: 87 ms apart in ten minutes | each **6.1 s behind the clock**, lost in steps in the first 4.5 minutes (−1.0 s by 1 min, −1.9 s by 2, −5.3 s by 2.5, −6.1 s by 4.5), both together, then none in the last 5.5 minutes |
| Two headed Chromiums, unsandboxed (`drift-samples.json`) | 40 s, then both stopped | −11 to −12 ms, flat | 1.00015, 1.00013 |
| Chromium and Firefox, shipped frames (`drift-samples-sandboxed-150s.json`) | 40 s, then both stopped | 110 to 137 ms, no trend: Firefox's time moves in steps | 1.00011, 1.00055 (the steps) |

The WebView's losses are stalls, likely the emulator's, both players at once, which is why they stayed 87 ms apart; a room counts its position by the clock, so a player that stalls like that leaves a 3 s tolerance within about two and a half minutes and must be corrected. A report is as good as the video's own time: `currentTime` from the latest `infoDelivery`, counted on from its arrival, was within 1 to 4 ms of the video's time read inside the frame in Chromium, and 13 to 40 ms ahead in Firefox. `currentTimeLastUpdated_` is the player's clock at that `currentTime`, in seconds. One container, one network and one clock understate what real members' connections add.

**Seeks** (`seekTo(t, true)`, ten each; fixtures `seeks-shipped-*`, `seeks-webview`):

| | Lands at | Plays again after | Behind the room once playing (from the frame's own time) |
|---|---|---|---|
| Chromium, shipped frame, Rick Astley | exactly `t` (the first report says `t`) | 100 to 362 ms, most near 320 | 100 to 176 ms |
| Firefox, shipped frame, Rick Astley | exactly `t` | **1,826 to 1,856 ms**, every time | 1,819 to 1,855 ms |
| WebView, shipped frame, Sintel after ten minutes | exactly `t` | 268 to 536 ms | 249 to 549 ms |

A seek is a stall: the player waits at `t` while it buffers, so it plays on behind the room by about the stall. In Firefox that was about 1.85 s each time, constant to 30 ms, and the same on a play after a 10 s pause; it was measured only in a Firefox whose streams YouTube refuses for some videos, so it's a candidate, not a finding. If it holds, a page that seeks to where the room stands lands nearly 2 s behind, past the plan's 1 s tolerance, unless it seeks ahead by its expected stall. On Sintel in this container's browsers a seek past the buffered range stuck in buffering or failed (error 5), so these use Rick Astley in fresh frames.

**A late handshake:** the WebView's player, sent `listening` after ten minutes of play, delivered within 4 ms every report it had queued since its load, 2,254 `infoDelivery` with times from 1 s to 589 s (fixture `late-handshake-webview`). A page that makes the handshake late must drop that backlog, by its arrival burst or by `currentTime` running backwards against what it already knows.

## 6. Echo through a microphone

Not measured: the container has no acoustic path. It's the author's to try, on speakers, with echo cancellation on.

## 7. The WebView

Commands and reports work as in Chromium (fixtures `*-webview`): the same handshake, origin and `source`; `infoDelivery` every 263 ms; pause, play, seek, mute and `loadVideoById` answered. `iframe_api` refused by the CSP. It starts with sound with no tap (2). The shipped frame played Sintel a full minute, and the unsandboxed one too, and two shipped frames played it ten minutes. The app ran over the e2e's installed data, so the frames went into its joined den's page; the emulator was stopped after.

## What this means for M28.1's picks

- **The frame's sandbox and error 5:** the author's check above decides whether some videos stop at about 42 s in the shipped player, and so in the room's. Meanwhile, a viewer's error 5 shouldn't count as the video failing for the room: it's that player's, and passing the video over would skip it for everyone.
- **The player's own controls as the room's:** they can be, by the page's record of its own commands (3). A member's pause, play and seek look exactly like the page's, and are told apart only by timing and the expected time. Ads couldn't be checked, so the bar of Dens's own stays the fallback if one turns up.
- **Tolerance 1, 3 or 10 s, judged every 5 s:** reports come every ~270 ms while playing, accurate to a few ms in Chromium and 40 ms in Firefox, so judging every 5 s has data enough. Drift was measured in the WebView alone, ten minutes: players fell behind the clock by stalls, 6 s in the first 4.5 minutes, then not at all, so corrections will be needed, and 3 s was crossed within minutes there. Firefox's seeks landed about 1.85 s behind each time, which **may reopen the 1 s step**: time a seek in the author's Firefox. The page's `seekTo` while paused reports nothing in Chromium, so a correction made while paused gets no echo to wait for.
- **Live streams in:** they play and report. Telling one apart takes `videoData.isLive` (or `duration` running along with `currentTime`), not the four numbers alone. Its times are around ten million seconds, so the page's bounds on a position must allow that or skip positions for a live stream. A pause resumes behind the head, and `seekTo(duration)` returns to it.
- **The rule for the frame's messages:** it holds as written. Origin `https://www.youtube-nocookie.com`, `source` the frame's window, and every message reaching the page's own `window` even with the frame in the call's window, because the page's code makes the handshake.
- **The room in the call's window, and the player made again wherever it shows:** a window nobody clicked in starts the player muted at best (`onAutoplayBlocked`), and the main page's click doesn't carry over. A player remade in the window when the pane moves there needs a click there, or starts muted with a way to unmute.
- **Refused and missing videos:** both report 150, so the page tells them apart only by the lookup's `playable` at add time.

## Not measured

- **Whether members' players stop at ~42 s on Sintel and the like:** the author's check, above.
- **`unMute` after a muted start with no click:** whether it brings the sound, or the browser refuses it until a click.
- **The handshake from the call's window's own realm first, in Chromium:** run in Firefox only.
- **Ads:** none appeared.
- **A member's act in Firefox by real input:** BiDi's pointer and keys never reached the cross-origin frame (counted inside it: none), as in the window spike; Firefox's member acts were stood in for by script inside the frame (3).
- **Buffering without a seek in Firefox:** measured in Chromium alone, which holds the frame's requests through DevTools.
- **Ten minutes in Chromium and Firefox:** their Sintel players stopped at 42 to 46 s; the WebView's ten minutes stand in.
- **Drift across real connections:** both players share one container, one network and one clock; real members' connections differ by their delays.
- **Echo:** above.

## Fixtures

One JSON file per scenario and browser in `fixtures/`: `scenario`, `browser`, `video`, the address (`src`) where it matters, `sent` (what the page posted, with `ms`), `marks` (what the driver did, with `ms`), and `messages`, each `{ ms, wall, where, origin, fromFrame, raw, data }` with `data` parsed and nothing stripped. `ms` counts from the recorder's start or reset, `wall` is the page's `Date.now()`, `where` says which window heard it (`main`, or `window` for the call's). Nothing in them names the machine: `debugText` holds the video, a date and the origin; `videoData` holds YouTube's own opaque `cpn`, `eventId` and `itct`.

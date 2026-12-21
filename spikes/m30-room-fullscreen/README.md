# The room's fullscreen spike

M30's spike for M30.1, *the room's fullscreen through its queue*. Today each new first video of a room's queue makes a new frame (`room.js`'s `follow` calls `makeFrame`), so a member watching in fullscreen leaves it at every video. The plan asks four things:

- *One frame.* Does `loadVideoById`, posted to the room's frame, keep YouTube's fullscreen, and report the next video's ID, length, live flag and errors as a new frame does?
- *A late report.* What does the frame still say of the last video after the load, an end among it, and how does the page tell it from the next one's, the same video queued twice being the case no ID settles?
- *The stage.* Does a new frame load and play inside a stage in fullscreen; does `fs=0` take away YouTube's own button, its double click and its `f`; and what holds the focus after a click on the video there?
- *The volume.* Does YouTube's player keep its volume and mute from one queued video to the next, in a new frame as today, and in one frame?

**Answer: one frame holds, in Chromium, Firefox and the Android app's WebView.** A video in fullscreen is still in fullscreen as the next starts, the room stays in step, and with the rule below no report of one video ends, moves or refuses the next. The stage's fullscreen with `fs=0` works too, and isn't needed.

Measured 2026-12-19, in a browsers container of the spike's own (`dens-m30-spike`, a copy of the checks') and in `dens-android`:

| | Version | How it ran | Its input |
|---|---|---|---|
| Chromium | 156.0.8078.79 | headed on Xvfb, 1600 by 900, under openbox, none of the automation flags, sound only after a click | DevTools' `Input.dispatchMouseEvent` and `dispatchKeyEvent`, which reach the cross-origin frame; Escape from the X server |
| Firefox | ESR 153.6.0 | headed on the same display, autoplay blocked until a click, as a member's | the X server's, by `xdotool`, which reaches inside the frame (a listener in the frame's document counted each click and key), as BiDi's doesn't |
| WebView | Chrome 145.0.0.0, Android 17 | the development APK in the Android e2e's emulator | Android's own taps and Back (`adb shell input`) |

The frame is youtube.jsx's (its `sandbox`, `allow` and `referrerpolicy`), at `…/embed/ID?autoplay=1&enablejsapi=1`, in a page of the service's under its CSP as shipped; the handshake is roomplayer.jsx's (`listening`, then `onStateChange`, `onError` and `onAutoplayBlocked`). The videos: Rick Astley (`dQw4w9WgXcQ`, 213 s), Me at the zoo (`jNQXAC9IVRw`, 19 s), the embedded player's demo (`M7lc1UVf-VE`, 1,344 s), one its owner refuses to other sites (`MeJVWBSsPAY`), an ID no video has (`aaaaaaaaaaa`), and a live stream (`rFZHOHl-L8A`). YouTube served the controls M28's controls spike met (`.fullscreen-icon`, `.player-control-play-pause-icon`); no ad showed and no sign-in check.

Fullscreen was entered three ways, each by real input: **YouTube's own button**, clicked or tapped, in all three; **the page's `frame.requestFullscreen()`**, as the stage's `f` does today, by the key on the stage in Chromium and Firefox and by a tap on a button of the page's in the WebView, which has no keys; and, for the fallback, **the stage and its bar** from a button on the bar. What's fullscreen was read both ways each time: the page's `document.fullscreenElement` with its `fullscreenchange` events, and inside the frame, its document's `fullscreenElement` and its size. The drivers also take the page's picture and the display's, which stay in the browsers' container (`/home/tester/shot-m30-*`), and the phone's screen, which `android.sh` pulls into `out/m30-shots/`.

## Running it

```sh
incus copy dens-browsers dens-m30-spike && incus start dens-m30-spike   # once; then the dev binary pushed in as /home/tester/dens-dev
spikes/m30-room-fullscreen/run.sh turn fork chromium|firefox     # fullscreen through a turn, three ways in, 2 min
spikes/m30-room-fullscreen/run.sh turn turn chromium|firefox     # what the frame reports around a turn, 7 min; one scenario: turn turn chromium cross
spikes/m30-room-fullscreen/run.sh turn stage chromium|firefox    # the stage's fullscreen and fs=0, 2 min
spikes/m30-room-fullscreen/run.sh turn volume chromium|firefox   # volume and mute, 1 min
spikes/m30-room-fullscreen/run.sh turn nav chromium|firefox      # the frame's address changed in fullscreen, 1 min
git apply spikes/m30-room-fullscreen/room.patch && ./scripts/build.sh   # then push out/linux-amd64 to the container again
spikes/m30-room-fullscreen/run.sh room chromium|firefox          # the patched page: two members, four turns, 2 min
spikes/m30-room-fullscreen/test.sh                               # the records replayed through the patched rules
./scripts/build.sh --android
spikes/m30-room-fullscreen/android.sh boot                       # the e2e's emulator: one user at a time
spikes/m30-room-fullscreen/android.sh run fork|turn|stage|volume|nav
spikes/m30-room-fullscreen/android.sh halt
node spikes/m30-room-fullscreen/analyze.mjs                      # each load's timings, from the records
```

`drive-turn.mjs` and `drive-android.mjs` run `phases.mjs`'s trials on a stage of the spike's own in the page (`lib.mjs`), in the browsers `headed.mjs` launches; `drive-room.mjs` drives the room itself, alice in the headed browser and bob in the checks' headless Chromium; `turn.test.js` is what `test.sh` runs. `git apply -R spikes/m30-room-fullscreen/room.patch` takes the patch off.

## One frame

| | Chromium | Firefox | WebView |
|---|---|---|---|
| Fullscreen by YouTube's button | the frame, 1600 by 844 under Chromium's notice of its `--no-sandbox` flag; in the frame, its body | the frame, the display's 1600 by 900; its body | the frame, the screen's 411 by 914; its body |
| …then `loadVideoById` of the next video, as the last plays | still fullscreen, no `fullscreenchange`; plays | the same | the same |
| …then `cueVideoById`, then `playVideo` | still fullscreen; cued (5), then plays | the same | the same |
| …then a video played to its end, and `loadVideoById` 1.5 s after | still fullscreen at the end and after the load | the same | the same |
| Fullscreen by the page's `frame.requestFullscreen()`, then `loadVideoById`, twice | still fullscreen | the same | the same |
| A new frame, as today, either way in | fullscreen left (`fullscreenchange`, 3 ms after) | left (4 ms) | left (24 ms) |
| The frame kept and its address changed | left, entered by YouTube's button; kept, entered by the page | the same | the page still had the frame fullscreen both ways; its document wasn't read |

The load is taken at once, and the next video is named in the first report after it:

- **Its ID.** The first `infoDelivery` after a load carries `videoData.video_id` of the next video, with `playerState` 3, `currentTime` 0 and `duration` 0: 6 to 21 ms after the page posted it in Chromium (67 loads), 8 to 25 ms in Firefox (67), 14 to 48 ms in the WebView (66). Every `infoDelivery` with a state after it carries the ID too; `onStateChange`, `onError` and the bare times never carry one.
- **Its states.** After a load into a playing player: 3, **2**, −1, 3, then 1; the 2 comes 10 to 51 ms after the post, with the next video's name. Into an ended, paused or unstarted player: 3, −1, 3, 1, with no 2. With a start time, a second −1 comes first with the time at the start. It plays (1) 270 to 430 ms after the post in Chromium and 0.2 to 2.1 s in the WebView. In Firefox it plays 1.8 to 1.9 s after, in 55 of 65 loads, as a new frame's does there (1.87 s); in 0.3 s where the player was muted, and twice after an end; and 2.2 to 3.3 s after, to and from the live stream.
- **Its length.** 0 in the first reports; whole seconds in the −1 that a start time brings; exact with state 1 (213.061, 19.021, Firefox's zoo 19.013).
- **Its live flag.** `isLive` is false in the first reports of a live stream and true from a −1 some 160 to 300 ms after the load. A new frame of the stream does the same: its `initialDelivery` says false, the next report true. A video loaded after a stream says false throughout, with its own length.
- **Its errors.** A refused video and a missing one, loaded into a playing frame: named as any other, then `onError` 150 at 85 to 276 ms after the post, and a −1. A good video loaded into that frame afterwards plays (3, then 1), and so does one loaded into a frame that started on the refused video.
- **A cue.** `cueVideoById` is slower to turn: the first report naming the next video comes 82 to 157 ms after the post, as 2 then −1 then 5 from a playing player, −1 then 5 from a paused one, with the length in whole seconds at once. `playVideo` then gives −1, 3, 1.
- **A refused start.** In a page Firefox gave no activation, the player never started, and each load into it ended at −1 with `onAutoplayBlocked` again (`fixtures/room-blocked-firefox.json`).

## A late report

**After a load, the frame said something of the last video only where the video's end crossed it.** With the load posted within a few milliseconds of the zoo's end, 3 of Chromium's 14 trials had the end's reports reach the page after it had posted: a time (19.021), the `infoDelivery` with `playerState` 0, the zoo's ID and its length, and `onStateChange` 0, 1 to 3 ms after the post, all before the first report of the next video (`fixtures/turn-cross-chromium.json`, the trials at −4 and −3 ms, and −3 ms of the same video). In the other 197 loads, nothing of the last video came after the post's own millisecond (one time of the WebView's came within it), and **in none of the 200 did anything of the last video come after the first report naming the next**: no name, no time ahead of where the next could be, no length of the last, no end.

**After a cue it says more, for longer.** Within 4 to 9 ms of the post the player sends the last video's whole state again, with its ID, and goes on playing it until the cue lands: Firefox's sent a time of the last video 110 ms after the post, 35 ms before the first report of the next (`fixtures/turn-paused-firefox.json`).

**`alreadyInitialized` marks nothing a rule can use.** The player answers a second `listening` with it, in its messages' order. Posted right after a load, the answer came with the first report of the next video or up to 21 ms after it, past the 2 at times. Posted after a cue it came at 4 to 9 ms, before the last video had finished reporting.

**The same video loaded into its own player looks like any load**, but that the name tells nothing: 3 with time 0 and length 0, 2, −1, 3, 1, mid-play; 3, −1, 3, 1 after its end. Where its end crosses the load, the stale end carries the very ID the page waits for (`fixtures/turn-cross-chromium.json`, the same video at −3 ms). Only the order of states sets them apart, and for a cue not even that: a cue's first report of the next video is a 2 or a −1 at the start time, as a paused or unstarted last video's is.

**A refused video's error can come after the next video is named** (measured for M30.1's gate, 2026-12-20). A refused video loaded into a playing frame, and a good one 0 to 300 ms after, 16 trials in each of Chromium and Firefox (`run.sh turn turn BROWSER errcross`, `fixtures/turn-errcross-*.json`): where the second load was posted as the error was due, 131 ms after the first in Chromium and 301 ms in Firefox, the player named the next video and then sent `onError` 150, within a millisecond; the delivery after it named the next video, unstarted, with no `errorCode`, and the video played. With the loads closer no error came, and further apart it came before the second load. One trial of 16 in each. So rule 2 below doesn't cover an error, which carries no name: a real refusal is followed at once by a delivery with the refused video's ID and `errorCode: "auth"`, in all three (`fixtures/turn-refused-*.json`), and in a new frame of a refused video that delivery is the first, ahead of the `onError`. Not run in the WebView.

**A cued video's error can come before its name** (the same day, `run.sh turn turn BROWSER errcue`, `fixtures/turn-errcue-*.json`). A refused video cued into a playing or a paused player is named first, as in error, 73 to 113 ms after the post, with the `onError` 2 to 8 ms after; cued into a player that holds a cued video or never started, and an ID no video has cued there, the `onError` came first, 64 to 152 ms after the post, and the name a millisecond after it. Loaded into a paused, an ended and an unstarted player it went as into a playing one: named, clean, within 18 ms, the error 143 to 276 ms after, then its name as in error. Chromium and Firefox alike. So a turn can't drop an error: it keeps it for the report that closes it.

**A play posted before a cue lands is dropped; one posted at the cue's first name is kept** (the same day, `errcue`'s phases `cueplay` and `cuename`). `playVideo` posted 0 to 60 ms after `cueVideoById`, the cue landing at 80 to 110 ms, left the player cued, at 5, in every trial, Chromium and Firefox, a playing player and a paused one; posted from 80 or 100 ms on, it played. Posted as the first report naming the cued video came, which is the cue's 2 or its −1 with the 5 still 4 to 13 ms off, it played in 24 of 24 (`fixtures/turn-cuename-*.json`).

The den never queues one video twice at once (`internal/den/watch.go` refuses it; read, not run), so the page meets the same first video at a new counter only where it missed the empty room between, since the client keeps the latest room alone. The rules already handle that without a new frame: `align` seeks the player back and plays it. On the ended player that gave 1, 3, 1 in all three and played from 0 (`fixtures/turn-same-*.json`).

## The stage

| | Chromium | Firefox | WebView |
|---|---|---|---|
| `fs=0`: YouTube's fullscreen button | gone | gone | gone |
| `fs=0`: `f` in the player | nothing (the key reached the frame) | nothing | no keys |
| Without `fs=0`: `f` in the player | fullscreen, of the player inside the frame | the same | no keys |
| A double click on the video, with or without `fs=0` | no fullscreen: a pause and a play (the frame counted the double click) | the same | two taps weren't a double tap to the frame; unmeasured |
| The stage and its bar fullscreen from the bar's button | fullscreen; the frame 1600 by 812 over the bar | 1600 by 868 | 411 by 882 |
| A new frame made in the fullscreen stage, three times | loads and plays with its sound, still fullscreen | the same | the same |
| A click or tap on the video there | `blur` on the page's window, the frame its active element, the stage still fullscreen; then the player's report | the same | the same (a first tap shows its controls) |
| The page focusing the stage, the stage fullscreen | the stage is the active element; `k` then goes to the stage, and the player hears nothing | the same | the stage is the active element |
| A second click after that | a fresh `blur`, the frame active | the same | the same |
| The frame made again while it holds the focus | the body is active and `document.hasFocus()` is false | the body is active, `hasFocus()` true | as Chromium |
| The way out | Escape | Escape | Back |
| The stage's `f` asking fullscreen of the stage, and again to leave | in, and out | in, and out | no keys |

So the fallback holds as the plan has it: with `fs=0` the only fullscreen is the page's, a new frame plays inside it, and the focus tells a member's act from the player's own exactly as it does out of fullscreen, since the page can take it back from a frame that isn't itself the fullscreen element.

## The volume

| | Chromium | Firefox | WebView |
|---|---|---|---|
| The member's mute, by the player's own button: the next video in one frame | muted | muted | muted |
| …and in a new frame | **muted** | **muted** | **muted** |
| `setVolume(30)` and `mute` by the page's command: the next video in one frame | muted, 30 | muted, 30 | muted, 30 |
| …and in a new frame | unmuted, 100 | unmuted, 100 | unmuted, 100 |
| The arrow keys in the player | no change of volume (four reached the frame) | the same | no keys |

The player keeps the member's own setting itself: a click on its mute button wrote `yt-player-volume` (`{"volume":100,"muted":true}`, expiring in 30 days) to the frame's `localStorage` and `sessionStorage`, and a new frame's `initialDelivery` then said `muted: true`. What the page sets by command isn't kept there. Read both ways each time: the reports' `muted` and `volume`, and the video element's inside the frame. The volume slider wasn't moved: it shows only over the mute button.

## The room, patched

`room.patch` is the rule below in `room.js` with the frame's address held in `roomplayer.jsx`, a record of what the page hears, posts and sends for the driver, and three switches (`SPIKE`) that turn parts of the rule off for the tests. With it, alice in the headed browser (Chromium, then Firefox) and bob in headless Chromium sat in a call's room, alice's player fullscreen by YouTube's button from the first video:

| Turn | Alice's frame | Fullscreen | The players | What the pages sent the den |
|---|---|---|---|---|
| The zoo's end, to Rick | the one made first | still, the page's and the frame's | 0 s apart 12 s on | bob's `watch.ended` at the zoo's counter; nothing at Rick's |
| Next from bob, mid-play, to the demo | the same | still | 0 s apart | bob's `watch.next`; nothing at the demo's |
| Alice's click on her fullscreen player, twice | the same | still | bob's paused, then played | her `watch.play` each time, as an act |
| Next from bob, the room paused, to the zoo (a cue) | the same | still | both cued at 0, paused | bob's pause and `watch.next`; nothing at the zoo's |
| Bob's play | the same | still | 0 s apart 5 s on | bob's `watch.play` |
| The zoo's end, the queue empty | gone with the player | left | | one `watch.ended`, at the zoo's counter |

All 35 checks held in each (`fixtures/room-alice-*.json`). `test.sh` replays the records through the patched rules, `room.test.js`'s way, a den's room changing at each load the driver posted:

- In every record of every browser the rules post the load or cue the record was made with, to the frame they have, and the turn ends within 1.5 s at a report naming the next video.
- With every report taken as held, the worst case a fullscreen frame makes real, the den hears an end only once the room's own clock reaches its video's length, and a refusal only of the refused video, at its own counter, after YouTube's error.
- After each turn the player has started and follows, with the next video's length and live flag.
- The crossed end is dropped: the turn is still open after it, with no state and no length taken. Without the drop the same record reads as another video in the frame, and the player as stopped.
- Without the load's echo, the 2 a load passes through leaves the member on their own way in each browser.
- A turn within a second of the first answer of a frame that started 13 s into its video takes the next video's first report.
- Alice's page's own records, their rooms, reports and ticks replayed, give send for send and command for command what the page sent and posted, in one frame throughout.

M28's page tests pass on the patched rules but the one that expects a new frame at a new first video.

## Not measured

- **The end crossing a load in Firefox and the WebView.** Chromium's reports foretell its end to 2 ms; Firefox's run some 180 ms ahead of its video and vary more, and 42 loads over three sweeps all reached its player before the end (the last sweep's record is kept). The WebView's 14 didn't cross either. The crossing is the frame's messages and the page's command passing each other, which no browser prevents.
- **The patched room in the WebView.** The WebView ran the trials on the spike's stage, and its records replay through the patched rules; the room itself, in a call, ran in Chromium and Firefox alone.
- **A double tap, the volume slider, a desktop media key, a real phone.**
- **A suggestion clicked in the frame after a turn**, which the rules read as another video and make the frame again for, leaving fullscreen as today; and **ads**: none showed.
- **The room in the call's window or the floating player**, where a place's change makes the frame again as today.
- **`cueVideoById` of the same video into its own unstarted player**, which would keep fullscreen where `align` makes the frame again for a paused room.
- **Keys after the stage's `f`.** Once the frame is fullscreen by the page's request the document's active element is the body, in all three. By the code the stage then hears no key, its `keys` taking only those whose target it is, and `holds()` is false until a click in the player; read, not run.

One of the room's runs in Firefox ended a video with `onError` 5, a second after it played on from a 10 s pause (`fixtures/room-blocked-firefox.json`): the stream refusal M28 met in these containers, the player's own. Nothing else looked like YouTube checking for automation.

## What it means for M30.1

**One frame, by `loadVideoById`.** The rule for telling the last video's reports from the next's:

1. **A turn is a new first video by its ID**, as `follow` tells one today, where the frame answers and still stands (not lost, failed or refused, whose place is the page's line). The page forgets what the frame said (`framed()`, but that it answered), posts `loadVideoById({ videoId, startSeconds })` where the room plays and `cueVideoById` where it's paused, and keeps the frame's key. Any other frame is made as today.
2. **While the turn is open, every report is dropped until one names the room's video** (`matched`): the last video's end, time, length, error and name among them. That report is the frame's first again, so it acts on nothing and aligns the player where the room changed meanwhile. Measured, the turn is open 6 to 48 ms for a load and 82 to 157 ms for a cue.
3. **The same video is never loaded into its own player.** A new counter with the same first video is `align`'s, as today. This is what makes rule 2 sound: the ID is the only thing in the reports that tells the videos apart. It would fail only for a frame turned from a video and back to it within one report's flight, which a queue can't do: a video leaves it as it ends, and comes back by a member's add.
4. **A 2 within 500 ms of a load is its echo**: the load passes through it 10 to 51 ms after the post, held in a fullscreen frame. The echo's usual 2 s would also take a member's own pause in the first two seconds of every video.
5. **A turn no report ends within 5 s makes the frame again**, which is today's behaviour, fullscreen lost.

What changes in `room.js`, by where it is today (`room.patch` has each):

- `follow` (291): `turnFrame` in `makeFrame`'s place for a new first video.
- `makeFrame` (337): closes any turn.
- `echoed` (365): the 2 of a load.
- `align` (394): nothing while a turn is open. Its frame made again for a paused room's unstarted player (415) stays: a cue there would be of the same video, which rule 3 rules out, so a paused room sought before its player has started still leaves fullscreen.
- `heard` (429): the drop, ahead of the `other` check at 442, which would read the last video's name as a frame turned to another video, and call a frame that hasn't yet named the next one lost and failed. After the turn that check is as today.
- `tick` (597): the turn's 5 s.
- The end (`sayEnd`, 618) needs nothing: the turn empties the length and the state it judges by, and `longest` with them, so a stale length can't end a video early for the call nor keep a short one from ending.
- The handshake needs nothing: the frame stays answered, and its subscriptions hold through loads. But the turn must forget the frame's first answer (`answerTime`): `heard` tells a late handshake's backlog by it (436), and a turn within a second of the answer of a frame that started late into its video would have its first reports, at time 0, dropped as that backlog. Run on made-up reports, not recorded ones (`turn.test.js`'s last test).

And in `roomplayer.jsx`: **the frame's `src` must be its making's.** Line 175 builds it from `s.frame.id` at every draw, so a turned frame would get a new address, load again, and leave YouTube's own fullscreen (*The frame kept and its address changed*).

**Volume and mute.** One frame keeps the player's mute, and a volume the page commanded, from video to video. A new frame keeps the member's own mute, which the player stores, and loses what the page commanded. The member's own volume level was never set: the arrows did nothing and the slider wasn't moved. So the plan's condition is met, one frame keeps it, and the pick is the plan's to make.

For the checks: `drive-watch.mjs` finds a member's frame by its video's ID in the frame's address, which stays the first video's in one frame. Headed Firefox takes real input from the X server, `headed.mjs` has it. Firefox's BiDi takes a page's activation away after an evaluation made as a gesture, so a check there that needs the player to start must click for real.

## Records

`fixtures/` holds a record per scenario and browser: `sent` (what the page posted, by `ms`), `marks` (what the driver did), `sig` (the page's focus and fullscreen signals), `results` (each step's summary, with what was fullscreen after), and `messages`, a line each, with the `frame` that sent it, whether the frame held the page's focus (`inFrame`), what was fullscreen (`fs`), and `data` as it came, but the captions' lists cut from `apiInfoDelivery`. `room-*.json` are the patched page's own: `rooms`, `sends`, `ticks` and `t0` beside them, each message with its frame's `key` and whether it was `held`. Each is as its last run left it.

`trim.mjs` writes the page's tests' copies, in M28's form, to `internal/ui/test/testdata/player/`: `turn-midplay`, `turn-paused`, `turn-ended`, `turn-same`, `turn-refused`, `turn-live`, `turn-cross` and `turn-fullscreen` for each browser, and `turn-errcross`, `turn-errcue`, `turn-cuename` and `turn-room` for Chromium and Firefox, 8 to 49 KB each. Their notes say what each holds.

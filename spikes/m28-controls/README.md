# The controls spike

M28.1's spike for YouTube's own controls as the room's. The question: can the page tell a member's own act in YouTube's player, a click on the video, its controls or its keys, from what the player does by itself (an ad, a media key, a phone's sound taken), so that the member's act moves the room and the player's own doesn't? The player spike found no report names its cause; this one asks whether the page's focus does.

Measured 2026-12-12: Chromium 156.0.8078.114, headless, and Firefox ESR 153.8.0, headed on Xvfb, in `dens-browsers-2`; the development APK's WebView in `dens-android`'s Android 17 emulator. The frame is youtube.jsx's (its `sandbox`, `allow` and `referrerpolicy`, `allowfullscreen`), at `…/embed/dQw4w9WgXcQ?autoplay=1&enablejsapi=1`, in the page under its CSP as shipped. Each act's record is in `fixtures/`: the frame's messages, the page's focus signals and the driver's marks.

## Running it

```sh
spikes/m28-controls/run.sh acts chromium          # 3 min
spikes/m28-controls/run.sh acts firefox headed    # 3 min
```

`run.sh` uses the container's `dens-dev` as `setup.sh` left it, runs `controls-prep.sh` (alice's and bob's instances, paired), and pulls what the driver wrote into `fixtures/`. The WebView leg: `incus exec dens-android -- /root/box.sh boot a17 5554`, `scripts/test/android/phone.sh emulator-5554 install amd64` and `start`, then push `drive-android.mjs` to `/root/drive-controls-android.mjs` beside `drive.mjs` and run it with `/root/node`; `box.sh halt 5554` after.

## What the page sees

Each act starts from the state it needs, set by the page's own command beforehand, and each message is stamped with whether the frame held the page's focus as it came.

| Act | Chromium (real input) | WebView (Android's taps) | Firefox |
|---|---|---|---|
| The first click or tap on the video, or on its play button, with the focus in the page | `blur` on the page's window 3 to 14 ms after the input, the frame its active element; then the player's report, 10 to 31 ms after | `blur` at 43 ms, the frame active; the report at 52 ms | `blur` at 3 to 5 ms, the body still active and `hasFocus()` false in the handler; the frame active by 10 ms. BiDi's input never reaches inside a cross-origin frame, headed too, so whether a report follows is unmeasured |
| A later click, tap or key, the focus still in the frame | the report alone, nothing on the page | the report alone | unmeasured |
| A click or tap in the page | `focus` on the page's window, the body active | the same | the same |
| The player pausing or playing by itself (script in the frame) | the same reports as a member's act, focus in the page or in the frame | | the same reports as a member's |
| A media key (`KEYCODE_MEDIA_PAUSE`, `PLAY`) | | nothing reaches the player, focus in the page or the frame | |
| The page focusing an element of its own after an act | `focus` on the page's window; the next click in the frame is a fresh `blur` | | |
| A key, after the page took the focus back | goes to the page; the player hears nothing | | |
| A held key, the focus taken back 250 ms in | three jumps, then the rest go to the page | | |
| Its settings menu open, the focus taken back | the menu stays open | | |
| The page's `frame.focus()` | `blur`, the frame active, and keys then go to the player | | `blur`, the frame active |

So the focus says one thing: the member clicked or tapped in the player and hasn't clicked the page since. It doesn't say who made a report: what the player does by itself reads as the member's act while the focus is in the frame, and the focus stays there from the first click on. Taken back by the page after each act, it marks each click alone.

**Unmeasured here:** Firefox's reports after a real click; the 2026 controls' fullscreen in and out (headless Chromium didn't go fullscreen by its button, and Escape doesn't leave a fullscreen the browser's own UI holds); a desktop media key; the S24 losing its sound with the focus in the frame; a frame in the call's window, whose messages go to the opener while its focus is the window's; speed, which the settings menu holds.

## The player's controls, as this container was served them

The embed served here had new controls: a play button in the middle (`.player-control-play-pause-icon`), a progress bar of 44 px at the foot (`.ytPlayerProgressBarDragContainer`, `aria-label` "Seek slider"), fullscreen at the bottom right, captions at the top right; the `.ytp-*` classes are gone. YouTube may serve other variants, so nothing in Dens is to rely on them.

- **A click on the video** pauses or plays it, in Chromium and the WebView alike; a tap in the WebView did the same.
- **A seek** by the progress bar reports 3, then 1 within 350 ms, the time jumped; while paused, the time moves and nothing else.
- **The arrow keys** move 5 s, reported as 3 and 1, or as 2, 3, 2, 3, 1 over 1.1 s: a seek can pass through a pause. A held arrow gave eight jumps 60 to 100 ms apart, then one 1, 0.77 to 1.4 s after the first.
- **`k` right after a seek** was ignored, twice; the next worked.
- **`c`** toggles captions, which change no report.

## What it means for the room

- **A report can count as the member's act** where it takes the player away from the room (a pause while the room plays, a play while it's paused, a time more than 2 seconds from the room's), the member may change the room, the video isn't live, and the frame holds the focus of its document, that document visible. A report that brings the player toward the room, such as a late echo, never counts, so two members' players can't move the room back and forth.
- **An act waits for the player to settle**, about half a second with no new state or jump, then goes as one change, so a seek through a pause, or a held key's run, is one seek.
- **Sticky focus**, left in the frame from the first click: YouTube's own keys work all along, and whatever the player does by itself afterwards moves the room too: an ad, a phone's sound taken by a call. On a phone the focus is nearly always in the frame after one tap.
- **Focus taken back** after each act, and a few seconds after a click that made none: each click and tap is its own signal, and what the player does by itself later is the member's own, as now. Keys then reach the page, not the player, so the page would answer YouTube's main keys itself. Fullscreen, unmeasured, would keep the focus.
- **YouTube's rules forbid anything in front of an embedded player** (the Required Minimum Functionality's *Overlays and frames*): the room's Click to watch, its out-of-step line and its failure line all are.

# spikes/m28-window

M28.0's window spike, thrown away when M28.0 lands. The questions:

1. Does YouTube's player play in a frame that the page draws into a window of its own? The frame is built as `chat/youtube.jsx` builds it. The candidate windows are the blank one a share uses (`window.open('', '', 'popup,…')`), a blank page the service serves (`/call-window`), and the blank one after `document.open()`.
2. When can the service's page be drawn into?
3. What of the call's pane works when it is drawn into the window as it is?

**Answer: the player plays in the service's page in both browsers, and never in the blank window.** In the blank window it shows "Video player configuration error, Error 153" and sends no referrer.

Measured on 2026-12-11 with Chromium 156.0.8078.114 and Firefox ESR 153.8.0, in the browser checks' container. The video was `dQw4w9WgXcQ`. The frame had youtube.jsx's `sandbox`, `allow` and `referrerpolicy="strict-origin-when-cross-origin"`, and its `src` was `…/embed/ID?autoplay=1&start=N`. As Preact does, the page's `document` made the frame, which then went into the target document's body.

## Running it

```sh
git apply spikes/m28-window/route.patch spikes/m28-window/page.patch   # the route, and the page's hooks
./scripts/build.sh                                                     # the development binary
CONTAINER=dens-browsers-2 scripts/test/browser/setup.sh               # for a fresh container; it builds, so apply the patches first
spikes/m28-window/run.sh referrer chromium|firefox                     # part 1, 2 and 3: 2 to 3 min
spikes/m28-window/run.sh pane chromium|firefox blank|page root|portal  # the pane: 4 min
# The getDisplayMedia control, with bob's instance up from a run; HEADED=1, NOSELECT=1 and NOFAKE=1 vary the launch:
incus file push spikes/m28-window/gdm-control.mjs dens-browsers-2/home/tester/browser/
incus exec dens-browsers-2 --user 1000 --cwd /home/tester --env HOME=/home/tester -- ./node browser/gdm-control.mjs
```

Each run leaves its screenshots in the tester's home, as `shot-spikewin-*.png`. `run.sh` pushes `out/linux-amd64` over the container's `dens-dev`, unless `NO_BINARY` is set.

- `route.patch` adds `GET /call-window` to the client router. It serves an empty HTML document under the page's headers, with no script.
- `page.patch` adds `voice/spikewin.jsx`, which exposes `window.__spike` (`setWin`, popout.js's `dress`, `listenIn` and `opts.portal`). It wraps the `CallPane` in `chat/chat.jsx`, and draws it into the window either as a root of its own, as `PoppedOut` does, or as a portal. `startShare` asks `window.__spikeRealm`'s `getDisplayMedia` when that is set.
- Clicks and keys are real input events, sent to the window itself: CDP `Input` on its target in Chromium, BiDi `input` on its context in Firefox. None of them is `el.click()`.
- The container `dens-browsers-2` was left running the patched binary, with the route and the hooks.
- `logs/` holds each run's output. The two `pane-*-blank.txt` logs come from an earlier driver, before the measurements of the hidden page, the dialogs and the delay were added, and the portal logs from before the stage was.
- The tree is back on main: apply both patches to run the spike again.

## 1. Does the player play?

The referrer and the Referer header were read inside the frame and from Chromium's network events. Error 153's text was read from the frame's body: `.ytp-error`, the selector `drive-youtube.mjs` reads, doesn't hold it, so that check would miss this error.

| Where the frame is | Chromium: `document.referrer` / `Referer` | Chromium plays | Firefox: `document.referrer` | Firefox plays |
|---|---|---|---|---|
| The main page, as it ships | `http://localhost:18486/` / the same | yes | `http://localhost:18486/` | yes |
| Control: the main page with `referrerpolicy="no-referrer"` | `""` / none | no, Error 153 | `""` | no, Error 153 |
| 1. The blank window | `""` / none, with policy `strict-origin-when-cross-origin` | **no**, Error 153, even after a click | `""` | **no**, Error 153 |
| 2. The service's page, drawn into after `load` | `http://localhost:18486/` / the same | **yes** | `http://localhost:18486/` | **yes** |
| 3. The blank window after `document.open(); document.close()` | `http://localhost:18486/` / the same | yes | `""` | no, Error 153 |

- **The blank window.** Its document's URL is `about:blank`, so the frame has no referrer to send. This is the Fetch standard's stripping of a local scheme, and both browsers follow it. The frame's `location.ancestorOrigins` still names the page's origin, yet the player refuses: it goes by the referrer.
- **Autoplay.** Chromium was launched with `autoplay: 'gesture'`, Firefox with its defaults. A frame put in a window whose page had no click stopped at its start time with "Watch on", and no error.
  - After a real click anywhere in that window's page, a frame put in afterwards played by itself, with its sound (not muted). This held in both browsers, in the main page and in the service's page (rows 0p and 2p of the output).
  - A click on the player itself played it in Chromium. In Firefox a click at the frame's middle didn't start it; that wasn't pursued.

## 2. When the service's page can be drawn into

| | Chromium | Firefox |
|---|---|---|
| `load` on the window, after `window.open('/call-window')` | 21 to 36 ms | 98 to 129 ms |
| A node put in `win.document` before then | gone: the document is replaced | gone |
| A property set on `win` before then | kept: the Window is reused | kept |
| Listeners added on `win` right after `window.open` | kept: `DOMContentLoaded` and `load` reach them | kept |
| `pagehide` and `unload` on `win` | fire when the page arrives, as `about:blank` unloads, 20 to 33 ms after the open | fire, 95 ms after the open |

So the window is opened, `load` is awaited with a listener added at once, and then it is dressed and drawn into. popout.js treats a `pagehide` on the window as the window closing, so that listener must be added after `load`, or the window counts as closed as soon as it opens.

**F5 in the service's page** loads `/call-window` again, an empty page. `pagehide` and `unload` fire on the window, `win.closed` stays false, and what was drawn, the frames, properties and listeners go with the old Window. The page must take that `pagehide` as the window going, or wait for the new `load` and draw again.

## 3. The blank window after `document.open()`

- **Chromium:** the window's `document.URL` becomes the page's (`http://localhost:18486/den/<den>`), its frame sends `http://localhost:18486/`, and the player plays.
- **Firefox:** the URL stays `about:blank`, the referrer is `""`, and the player shows Error 153.
- **F5, in both:** the window loads `about:blank`, empty, not the address `document.open()` gave it.

## 4. The call's pane drawn into the window

Bob runs the browser named, Alice runs Chromium, and both are in Lounge. Bob's pane moved into the window, dressed with popout.js's `dress`. The blank window and the service's page gave the same results, and so did a root of its own and a portal, except where noted. The watched share was measured with the service's page and a root of its own alone.

| Part | Chromium | Firefox | Why |
|---|---|---|---|
| Drawing and style | works | works | The window takes the page's stylesheet: the foot's buttons are styled, and names and letters show. A root of its own loses chat.jsx's `DenContext`, `EmojiContext` and `LinkContext`. By reading `Avatar`, a member's picture falls back to their letter there; no member had a picture, so this wasn't seen. A portal keeps the contexts. |
| Tiles as the window resizes, the page visible | follow the window | follow the window | Two tiles are 320 wide at 960, 288 at 600 and 248 at 520. Chromium's first observation came 621 and 627 ms late in its two runs with the service's page, and Firefox's resize once came 515 ms late. |
| Tiles as the window resizes, the page hidden behind another tab | **broken**: they hadn't moved 10 s later | late: they moved 2 s later | The pane's `ResizeObserver` is the main page's, and it delivers with the main page's rendering. One made from the window's realm (`new win.ResizeObserver`) on the same element delivered within 10 ms in every case, in both browsers. |
| Phone layout or not (`useNarrow`) | follows the main page | follows the main page | It reads the main window's `matchMedia`. With the window 600 wide and the main page 1280, the scripts take the window for wide, while its own CSS (`md:hidden` on the header's Channels button) takes it for narrow and shows the button. With the main page 600 wide, a tile's ⋯ opens the phone layout's sheet, in the window. |
| Tips | work: they draw and open in the window | work | A tip lives inside its trigger, so it draws in the window's document and opens on hover there; the Muted tip was seen. By reading, its placement (`clipOf`) measures the main page's `clientWidth` and `innerHeight`, so near the window's edge it isn't kept inside the window when the two sizes differ. That wasn't measured. |
| A tile's menu (⋯) | opens in the window, but **doesn't close** on a click elsewhere in the window or on Escape | the same | The pane draws the menu, so it opens in the window. `useMemberMenu` listens for the click away and for Escape on the main page's `document`. The ⋯ again does close it. |
| Voice settings, and a member's name | open in the main page | open in the main page | The Settings dialog and the Profile card draw in the main page's document; nothing shows in the window. |
| Mute, Deafen, Away and back, Leave | work, and Alice's page shows each | work | Leave unmounts the pane; the window stays open, empty. |
| A change shown in the window, the page visible or hidden | 2 to 6 ms, 11 to 36 ms hidden | 2 to 13 ms, 19 to 44 ms hidden | The foot's own state, Unmute, takes 2 to 3 ms. Bob's muted mark on his tile, the den's word through chat.jsx's props, takes the rest. |
| The voice keys | work with `listenIn(win)` | work with it | Without `listenIn`, M in the window does nothing. With it, M (toggle mute) mutes and unmutes, and Alice sees it. |
| Alice's share, watched from its tile clicked in the window | plays on the window's stage, with its sound | the same | The video is in the window's document, 800×450, and not muted. |
| Its Full screen button | the window goes full screen, but the button still says Full screen | **nothing happens**: refused, cause not found | `Tile`'s `doc` defaults to the main page's document, so it listens for `fullscreenchange` there and never hears the window's. |
| Its own-window button | **blocked**: "This browser didn't open the window" | opens it | `popOut`'s `window.open` is the main page's. Chromium wants the main page's own activation, which a click in the window doesn't give; Firefox lets it through. |

### A share started from a click in the window

| | Chromium | Firefox |
|---|---|---|
| Control: `getDisplayMedia` with no click | granted. Chromium refused no call for want of a click in any of seven launches (`gdm-control.mjs`): headless and headed, with and without the fake devices and the auto-selected screen. With the screen auto-selected it was granted, though it waited once; without, it waited, as on a picker. So every Chromium "granted" below says nothing about a click. | **refused**: `InvalidStateError: getDisplayMedia requires transient activation from a user gesture.` |
| A click in the main page, then the page's `getDisplayMedia` | granted | granted |
| A click, `window.open('')`, then the page's `getDisplayMedia` at once | granted | **refused**: opening the window spends the click |
| A click, the service's page opened and loaded, then the page's `getDisplayMedia` | granted | **refused** |
| The same, then the window's `getDisplayMedia` | granted | **refused** |
| Share clicked in the window, the page's `getDisplayMedia` (`navigator.mediaDevices`, as `startShare` asks) | granted: the share goes live and Alice decodes it | **refused**: the click activates the window, not the page |
| Share clicked in the window, the window's `getDisplayMedia` (`win.navigator.mediaDevices`) | granted: the stream goes out on the page's `RTCPeerConnection`, and Alice decodes it | granted, and Alice decodes it |
| The window closes while its capture shares | **the share hangs**: the track dies without `ended`, Bob's page still shows Stop sharing, and Alice gets no more frames | the track ends, the page stops the share, and Alice's player goes |

So a share starts from a click in the window only through the window's own `getDisplayMedia`, the one path shown to work in both browsers. Its tracks belong to the window's realm and die with the window: closed, reloaded, or the pane brought back and the window closed. Chromium doesn't tell the page, so the page must stop the share itself as the window goes.

## Not measured

- **Pictures.** Avatars with pictures in a root of its own; the den had none. By reading, they show letters.
- **Edges.** A tip or a menu near the window's edge when the two windows differ in size; by reading, they're placed by the main page's size.
- **A minimised main window.** Only a main page hidden behind another tab was measured.
- **Whether Chromium wants a click for `getDisplayMedia`.** It refused no call for want of one here, but the picker was faked or unseen. Google's Chrome has an enterprise policy that allows screen capture without a gesture, which suggests it may want one. The window's own `getDisplayMedia`, from the window's click, is right either way.
- **A long-hidden page.** The hidden-page results are headless, or headed on Xvfb, and seconds long. A background tab's longer throttling, past minutes, wasn't reached.
- **Firefox's `Referer` header.** browsers.mjs gives no BiDi network events, so `document.referrer` inside the frame stands for it; Chromium shows the two the same.

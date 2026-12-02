# m26-lift: a den's live state out of `Chat`

A page spike for M26.1, kept as `lift.patch` against `b92bcbc` (main, whose
page code is `m26-checks`'s). It isn't the build: no styling, no rail
beyond tiles, and the den's page keeps its two tabs.

```sh
git apply spikes/m26-lift/lift.patch
./scripts/test.sh -js    # 613 tests: main's 589 and the spike's 24
```

A worktree has no `tools/`, and runs the same with `TOOLS_DIR` set to the
main tree's, as an absolute path.

The spike's tests are `denstore`, `dmsplace`, `frame`, `framephone` and five
in `nav`. *Run* below is one of them passing; *read* is from the code.
Nothing here ran in a browser.

## What the patch holds

| File | Lines | Holds |
| --- | --- | --- |
| `chat/denstore.js` | +306 | The store: the dens list, a state a den, the event loop, its hooks |
| `frame.jsx` | +256 | The frame, a rail of tiles, the DMs list, and `usePaneRow`, moved whole |
| `chat/dmsplace.js` | +54 | The DMs list's rows and a channel's place, without drawing |
| `chat/chat.jsx` | +94 −325 | `Chat` becomes `useDenPanes`, which gives the frame a den's panes |
| `core/nav.js` | +39 −2 | `dmTrail`, `placed`, `untabbed`, `nav().dm`, `nav().place` |
| `app.jsx` | +25 −12 | The frame once the list holds a den, else today's screen |
| `test/page.js` | +168 | A window whose history moves, the socket and the service, for tests that mount `App` |
| `test/nav.test.js` | +155 −2 | Five tests; one assertion changed |
| Four new tests | +489 | `denstore` 196, `dmsplace` 71, `frame` 133, `framephone` 89 |

## 1. The frame draws from the dens list alone: yes

*Run*, `frame.test.js`. It mounts the whole `App` with `/api/status` and the
dens list answered and both dens' `/state` held back. The rail (the DMs slot
and a tile a den, with the list's own marks), the strip and the three panes
are up, each pane with its own spinner. The same elements, checked by
identity, are there after a state lands, as events come, as another den
shows, in the DMs place and with a DM open. A shown den that leaves the list
sends the page to `/`, and an empty list leaves no frame.

It works because `Chat` stops being a component keyed by den. It becomes a
hook the frame calls, `useDenPanes`, which returns `{ ready, error, at,
toPane, wrap, list, chan, side, over }`, and the frame owns the row and the
three panes.

Not answered without a browser: the 56 pixels of rail inside the phone
layout's list pane, and the row's snapping with it there.

## 2. One store holds every den's state and events: yes

*Run*, `denstore.test.js` (7 tests) and `frame.test.js`. The store loads a
den's `/state` as the den joins the list and drops it as it leaves. A den's
events change its entry alone, and the other den's entry stays the same
object. `Chat`'s races are a den's each: an event that comes while a reload
is out goes again on top of it, a reload that lands after a newer one is
dropped, a reset or a structural change reloads that den alone, and a
reconnect reloads every den. In the mounted app another den's page draws
from what the store held, with what its events said meanwhile and no
request of its own.

*Read*: every page's stream carries every den's events whatever the page
shows (`handleEvents` feeds from `Dens.Stream()`, unfiltered), and a den
that becomes ready sends `reset`. Typing is the exception, sent only for
the channel the page says it shows.

Main's 589 tests pass unchanged over the lift: none of `chat.test.js`,
`notes.test.js` or `unread.test.js` changes a line.

Not measured: the cost of reloading a den's whole state for a structural
change in a den that isn't shown, which only the shown den paid before.

## 3. What the DMs list shows before each den's state is in

*Run*, `dmsplace.test.js` and `frame.test.js`. It shows the DMs of the dens
whose state is in, newest first, each row naming its den, and a line with a
spinner for each den still out. With the list alone it's a line a den and
no rows. A den's rows land among the others as its state lands, so rows
under them move.

Once a den's state is in:

- A den that isn't connected lists what the service kept of it, marked.
- A den that isn't connected and has nothing to list gets a line. The page
  can't tell no DMs from none kept, since the service answers a den it holds
  no state of with an empty one.
- A den whose state didn't load gets a line with why.

*Read*: `/state` is the service's memory, and a den's kept state is restored
as its connection is made, before the dens list holds the den
(`cached.go`). So the wait is one loopback request a den at the page's
start, never a den's network. How long that is wasn't timed.

The order across dens needs `last_message_at`, which only the tests'
fixtures have. A den that sends none lists after those that do. Filling it
for an older den is the service's, and isn't answered here.

## 4. A phone's trail corrects itself for a DM's address: yes, in a fake history

*Run*, `nav.test.js` against its fake window, and `framephone.test.js` with
the frame driving it in the mounted app.

- A DM's address opens as `[home, list, chan]`. Once its den's state says
  it's a DM, `placed` drops the den's list from under it: one step back and
  a replace, at the same address. The page never shows the den's list on
  the way, and Back then shows the DMs list at `/`.
- What's above the DM stays: the profile beside it, and a dialog, which
  isn't closed.
- A trail v1.17 wrote reads as it is, since the root stays `home`, and is
  corrected the same way.
- `/den/<den>/dms`, as an address or in a v1.17 trail, goes to `/`.
- A wider window needs no correction: its trail is `[home, chan]` already.
- A second correction does nothing.

The correction is for addresses only: a notification, a link, the shell's
fragment, a reload. Where the page knows the kind, as a row of the DMs list
does, `nav().dm` writes `[home, chan]` at once.

Traps:

- The entry stepped off stays ahead in the history when the DM is the top
  of the trail, since only a push drops what's ahead. Forward into it shows
  the old trail and is corrected again.
- `nav().den(den, dm, 'list')` still shows the den's list. `useDenPanes`
  picks `nav().dm` or `nav().den` by the channel's kind for `toPane` and
  `openChannel`.
- At `/` on the phone layout the row has a channel pane with nothing in it,
  and a swipe onto it has nowhere to go in the history.
- A den's tile, after a DM, opens the den on its Direct messages tab, since
  `pick` reads `DENS_LAST_CHANNEL`. `framephone.test.js` shows it. The plan's
  "a den opens its last text channel" is the cure, and isn't in the patch.

*Read*: the correction is an ordinary move, and its steps are ones main's
page already makes. `plan` gives back one and replace for a link from a
channel into another den's, the "another den" case in `nav.test.js`.

Not answered without a browser: whether the step back and replace shows in
Chromium, Firefox or the WebView, and Back out of the app from the root.

## 5. The lines that move

From `git diff --numstat` of the patch:

- Out of `chat.jsx`: 325 of its 1,730 lines, with 94 added. The live state
  is 163 of them (`load`, `catchUp`, the event loop, typing's timer and
  their helpers), into the store, for 18 added. The rest is the row of
  panes (`usePaneRow` and `snapLeft`, 85 lines moved whole), the three pane
  shells, the notices and `Chat`'s early returns, into `frame.jsx`.
- The page's source: +774 −339 over six files, all in the `frame` worker's
  row.
- Tests: +812 −2. One existing assertion changes, `trailFor('/den/abc/dms')`,
  and one import line. No other existing test changes.

The hook needs ten small changes that a keyed component got for nothing:
two states that start again with the den (`useKeyed`), and the den in the
key of eight children that hold state.

**Projection for M26.1's page, not measured.** By counted ranges, about 310
more lines of `chat.jsx` are the tabs, the DM parts and the Home button: 114
inside the hook (the tab's state and effect, `pickTab`, `showInList`,
`noDM`, `message`, `openNotes`, `closeDM`, the Home link) and 198 outside
(`DMList` 80, `ListTabs` 33, `UserPanel` 24, `pick`, `recentDMs`, `lastDM`,
`closedDMs`, `dmMenu`, `HomeIcon`). So about 635 lines leave or change, and
`chat.jsx` ends near 1,100. `home.jsx` loses about 112 (`DenList`, `DenRow`,
`DenMarks`, their words), and `AddDen`, `AddDevice` and `HostDen`, about
320, move to where the app opens them. The rail proper, the DMs place's rows,
notes and collections, the strip's lines and the last place are new,
perhaps 600 to 900. That is 2,000 to 2,400 lines touched in the page's
source, above the design round's 1,200 to 1,800. `nav.test.js`'s uses of
the root stand.

Eleven other places fetch `/state` and five the dens list
(`switcher.jsx`, `msglinks.jsx`, `voice.js`, `emoji.jsx`, `soundboard.jsx`,
`manageden.jsx`, `yourden.jsx`, `private.jsx`, `home.jsx`). None has to
change for the lift. The switcher and `msglinks.jsx`'s cache of other dens
could read the store later.

## The picks

**The rail and the DMs place land together, as one step: holds.** The lift
is the small part: 163 lines into a store, with no existing test changed.
With the frame, the DMs list and the trail it is 1,113 lines of source,
inside one worker's files, and green. What's left is wide rather than deep.
What stays unknown needs a browser. The rail alone would meet the pane row
with the rail in it too. It wouldn't meet the trail's correction, which is
the one risk the fallback avoids, and that is a move the page's history
makes today.

One thing in the plan's split works against it: the `frame` worker owns
every file the lift, the frame, the rail, the DMs place and Home's parts
live in, about 2,000 lines no other worker may touch. The spike's seam
splits it in two once the coordinator has written what they share: the
store's API and `useDenPanes`' return.

**`/` is the DMs place in v1.18.0: holds.** The root stays `home`, a v1.17
trail reads and is corrected, and one existing assertion changes.

## For M26.1

- **The store.** A plain module with `get` and `onEvent` passed in, as
  `createNav` takes its window, and a singleton started on first use.
  `den(id)` is `{ view, error, online, typing, newDevice, loaded }`, replaced
  whole at each change, and `watch` names the den that changed, so a hook
  draws again for its own den alone. `loads`, `caught` and the reload's
  timer are a den's each.
- **Start it late.** It starts under `open` in `app.jsx`, since its stream
  needs a paired browser, and never at import: tests import `chat.jsx` with
  no socket.
- **Keep the tree's shape.** The three providers wrap the panes whether the
  den is ready or not. Wrapping only once it's ready makes Preact place the
  panes again as the state lands.
- **Subscribe narrowly.** The frame follows the shown den, and the rail and
  the DMs list every den. A frame that follows every den runs the den's
  whole hook on any den's event.
- **A failed load.** On main a den's page asks for its state each time it
  mounts. The store asks once as the den joins the list, so it asks again
  as a den whose load failed is shown, on a reconnect and on a reset.
- **What outlives a visit.** A new device's notice and typing are the
  store's now, so the notice is stamped and shown for a minute from when it
  came.
- **Read states are replaced whole.** `applyReads` swaps a channel's read
  state for the one an event carries, so every one the service sends, in
  `/state` and in an event's `reads`, has to carry `last_message_at`, or a
  row loses its place at the next message.
- **A tile isn't marked** for a channel's ID until its den's state says
  which place it is. The other addresses of a den are the den's at once.
- **A name.** `chat.jsx`'s `store(key, value)` is the browser's storage, so
  the dens' store goes by another name there.
- **The mounted tests.** `test/page.js` lets a test mount `App` and drive
  the history, which no test did. The released-format test from v1.17's
  keys can stand on it.

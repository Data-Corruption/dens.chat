# Spike: a share's files through the file chooser

For M27.2's *A share goes to one place*. Run in M27.0, on the emulator's Android 17 and 12. Android 12's emulator has WebView 91, under the app's floor of 111, where the app's own page fails (`Invalid flags supplied to RegExp constructor 'vy'`): its answers on the page's side are WebView 91's, and an Android 12 phone with a current WebView wasn't tried. What it tests fully is the shell's side: delivery and grants.

## The question

Can the shell answer the page's file chooser with the Uris a share brought, no picker shown, so a share reuses the upload path whole and adds no route? Five parts: does a share reach `PageActivity`, fresh and running; can the page open its chooser with no tap, or only in a tap's handler; does the page's `<input type=file>` get `File`s it reads whole, with content access off; how long the share's read grant lasts; and how text would reach the page.

## The answer

Yes. A share reaches the activity fresh (`onCreate`) and running (`onNewIntent`); `onShowFileChooser`, answered at once with the share's Uris, gives the page `File`s whose name, size, type and bytes are the file's, one or several, a photo or a video up to 144 MB, with `allowContentAccess` off, on both Androids. The chooser opens only with a user activation: a script with no tap is refused, while a tap's handler reaches it, after an `await` too, until the tap's activation runs out about 5 seconds on. The grant belongs to the activity: it holds across rotation, the activity made again, the process killed with its task kept, and ten minutes behind other apps, and goes as the activity finishes (Back at the root) or the app is force-stopped. Text needs no chooser: it rides the fragment, as a notification's tap does.

Three things M27.2 must handle, found here:

- **A Uri the app can't read crashes the app** when it answers the chooser. Answered with a Downloads Uri whose grant went with the last activity, the WebView's own background query of its name (`ContentUriUtils`) throws `SecurityException`, uncaught, and Android kills the process, on both Androids. A MediaStore Uri never granted gives the page a `File` named `115`, of size 0, whose read rejects with `NotFoundError` (Android 17). So the shell reads each Uri through the `ContentResolver` before answering, and drops one it can't.
- **The share comes back after the process dies.** An activity a share started is made again with `getIntent()` still the share, so it takes the share a second time and tells the page again. A share taken goes in the saved state, and is skipped once taken.
- **`nav.js` drops an unknown fragment.** Its `popstate` replaces an entry whose fragment its `READ` doesn't know before the `hashchange` fires, so `location.hash` is empty by then. The share's fragment goes in `READ`, as `open=` and `message=` are, or the page reads `hashchange`'s `newURL`.

## What was built

- `shell.patch`: the shell takes `ACTION_SEND` (`text/plain`, `image/*`, `video/*`) and `ACTION_SEND_MULTIPLE` (`image/*`, `video/*`); keeps a share's Uris (from `EXTRA_STREAM`, or its ClipData) and its text; reads each Uri whole and logs it; tells the page with a fragment, `#share=<n>&n=<count>&text=<encoded>`, in place on a page that shows, or with the page's next load; answers `onShowFileChooser` at once with the kept Uris while it holds any, logging the chooser's mode and accept types; saves the Uris in the saved state and in a preference; and answers spike actions (`spike.PROBE`, `PROBEKEPT`, `RESTORE`, `REVOKE`, `CLEAR`, `FINISH`). It logs to Android's log under `DensShare`, with the page's console lines that start `SHARETEST`. The build is `chat.dens.Dens.spike`, page port 18486 (`internal/instance`), so it never touches the e2e's `chat.dens.Dens.dev` on the emulators, and the WebView floor is 90, so Android 12's WebView 91 loads the page.
- `page.patch`: `sharetest.js`, imported first by `main.jsx`, in plain old JavaScript so it runs on WebView 91 before the app's bundle fails there: two file inputs (multiple, like the composer's; `accept="image/*"`, like the emoji picker's) and buttons that click the first at once, after an `await` of a resolved promise, a `fetch`, 1 s, 4 s and 6 s. On a share's fragment it clicks with no tap, at once and from a timer. Each input's files are read whole (`arrayBuffer`, SHA-256), and logged.
- `share.sh` works the app through `dens-android`'s adb; `page.mjs` reads the hook over DevTools, through the e2e's `drive.mjs`; `fixtures.sh` makes the files.

To run it: apply both patches to main at `fa5d245` (`git apply`), `TOOLS_DIR=… ./scripts/build.sh --android`, `FIXTURES=… share.sh SERIAL push`, boot an emulator as the e2e does (`incus exec dens-android -- /root/box.sh boot a17 5554`), then `share.sh SERIAL media`, `install`, `start`, and the shares and checks below. `share.sh SERIAL unmedia` and `adb uninstall chat.dens.Dens.spike` put the emulator back.

## How the shares were sent

- **One file, by `am start`**, from adb's shell (UID 2000, `com.android.shell`), of a file adb pushed to `/sdcard/Download`, which MediaStore lists as the shell's: `am start -a android.intent.action.SEND -t image/jpeg -d content://media/external/images/media/115 --eu android.intent.extra.STREAM content://media/external/images/media/115 --grant-read-uri-permission -p chat.dens.Dens.spike`. The provider is MediaStore (`com.google.android.providers.media.module`). `-p`, not `-n`, so the intent filter must match.
- **`am` grants only the intent's data.** The same command without `-d`, the Uri in `EXTRA_STREAM` alone, gives no grant on either Android: `am` doesn't copy `EXTRA_STREAM` into ClipData, as an app's `startActivity` does. Without `--grant-read-uri-permission`, the read is refused (`has no access`), the negative control.
- **`am` can't send several Uris**: it has no Uri-list extra (`--eu` takes one). So `ACTION_SEND_MULTIPLE` came from the Files app (`com.google.android.documentsui`) by taps: Downloads, a long press on the photo, a tap on the clip, Share, then *Dens (development)* in Android's share sheet. That share is `SEND_MULTIPLE` of type `*/*`, which the filter's `image/*` and `video/*` take, its Uris in `EXTRA_STREAM` and ClipData, from the Downloads provider (`content://com.android.providers.downloads.documents/document/raw%3A…` or `msf%3A115`), with `FLAG_GRANT_READ_URI_PERMISSION`. `dumpsys activity permissions` names the grant's owner: the `PageActivity` record.
- The activity is `singleTask`, so a share from Files opens Dens's own task rather than putting the page inside Files'.

## What was measured

The machine: an AMD Ryzen 7 9800X3D (8 cores, 16 threads), WSL2 (Linux 6.6), the emulators in `dens-android` under KVM. Android 17 (API 37, `x86_64-37.0_r08`, WebView 145.0.7632.218) and Android 12 (API 31, `x86_64-31_r14`, WebView 91.0.4472.114). Dens's development build from `fa5d245` with both patches. Files: `st-photo.jpg` (68,608 bytes), `st-clip.mp4` (216,715), `st-big.mp4` (143,880,470), each checked by SHA-256 against the host's.

**Delivery** (both Androids):

| Share | Fresh (app force-stopped) | Running |
| --- | --- | --- |
| `am start`, Uri as data, granted | `onCreate`, read, page loads with the fragment | `onNewIntent`, read, fragment in place |
| `am start`, Uri in `EXTRA_STREAM` alone, `--grant-read-uri-permission` | – | delivered, no grant: `SecurityException` |
| `am start`, no grant | – | delivered, `SecurityException` |
| Files app, two files | – | `onNewIntent`, both read |
| `am start`, text | – | `onNewIntent`, text in the fragment |

**The chooser** (both Androids alike; the same on WebView 91 and 145):

| What clicks the input | `onShowFileChooser` |
| --- | --- |
| A script on the share's `hashchange`, no tap | not called: "File chooser dialog can only be shown with a user activation." |
| The same from a 500 ms timer | not called, the same warning |
| A tap's handler, at once | called |
| A tap's handler after `await` of a resolved promise, a `fetch`, 1 s or 4 s | called |
| A tap's handler after 6 s | not called: `navigator.userActivation.isActive` is false by then |
| A script within 5 s of a tap (seen once on Android 12, a share arriving just after a tap) | called |

The composer-like input asks with mode 1 (`MODE_OPEN_MULTIPLE`) and no accept types, the emoji-like one with mode 0 and `image/*`: the shell can tell which input asks.

**What the page got**, answered at once, inside `onShowFileChooser`, no picker shown:

| Files | Android 17 | Android 12 |
| --- | --- | --- |
| The photo (MediaStore) | `st-photo.jpg`, 68,608, `image/jpeg`, bytes match, 15 ms | the same, 19 ms |
| The photo and the clip (Files app) | both, names, sizes, types and bytes match, 45 and 55 ms | the same, 49 and 41 ms |
| The 144 MB video (MediaStore) | `st-big.mp4`, 143,880,470, `video/mp4`, bytes match, 647 ms | the same, 530 ms |

MediaStore's own `SIZE` column said 0 for the freshly pushed files; the page's `File.size` was right regardless.

**How long the grant lasts** (the shell's read through the `ContentResolver`, and the page re-reading the `File`s it held):

| After | Android 17 | Android 12 |
| --- | --- | --- |
| Rotation (the manifest's `configChanges` keeps the activity) | grant holds; the page's `File`s read | the same, though the screen's turn wasn't read back while turned |
| The activity made again (`font_scale`, which `configChanges` doesn't list) | grant holds; the page loads anew, its `File`s gone; the saved state gives the shell its Uris back, which read | the same |
| Ten minutes behind other apps, then the launcher | grant holds; the page's `File`s read (10 min 15 s) | the same (10 min 11 s, the 144 MB video) |
| The process killed behind other apps (`kill -9`), its task kept, then the launcher | grant holds; the activity is made again from the saved state; `getIntent()` is the intent that started it, the share again where a share did | the same (killed by adb as root: `run-as` can't signal the app there) |
| Back at the root (`finish()`) | revoked: `Permission Denial`, and the grant gone from `dumpsys` | revoked: `Permission Denial` |
| Force-stop | revoked, and no saved state | revoked (`has no access`), and no saved state |
| The app's own `revokeUriPermission` | no effect: the activity's grant stays, reads go on | not run |
| The source file deleted, the page holding its `File` | the read rejects: `NotFoundError` | not run |
| The chooser answered with a Downloads Uri whose grant went with the last activity | the app crashes | the same |
| The chooser answered with a MediaStore Uri never granted | a `File` named `115`, size 0; its read rejects: `NotFoundError` | not run |

The rows down to Back are for shares delivered to the running activity (`onNewIntent`, the Files app's on Android 17, the 144 MB video's on Android 12), whose grants `dumpsys` lists under the same activity record as a share that started it; the process-killed row was run on a share that started the activity too.

A `File` whose grant is gone while the page holds it doesn't arise: the shell destroys the WebView with the activity, before Android revokes the activity's grant. The nearest are above: a chooser answered with a Uri whose grant is gone, and a held `File` whose source is gone.

**Text**: 28 characters with `é`, `&`, `#`, `%`, `+`, `?`, `=` and an emoji arrive whole (`Uri.encode` in the shell, `URLSearchParams` in the page); 30,000 characters arrive, a fragment of 30,017. 100,000 couldn't be sent: `adb shell` closed on the command line.

## What was read, not run

From Android's and Chromium's documented limits and behaviour, not tried here:

- Chromium caps a URL at 2 MiB (`url::kMaxURLChars`), and an intent travels in a Binder transaction of 1 MB at most, so Binder's limit, some hundreds of thousands of characters, comes before the fragment's.
- Swiping the app from recents removes its task, which destroys the activity, so its grant goes as at Back.

## What M27.2 builds

- The manifest takes `SEND` and `SEND_MULTIPLE` for the kinds the page uploads, with `text/plain` for `SEND`.
- The shell takes a share in `onCreate` (unless the saved state says it's taken) and `onNewIntent`: Uris from `EXTRA_STREAM` or ClipData, text from `EXTRA_TEXT`. It reads each Uri as it arrives and drops one it can't, keeps the Uris in the saved state with the share's mark, and tells the page by the fragment, as a notification's tap does: in place, or on the next load or pairing link. It answers the next `onShowFileChooser` in `MODE_OPEN_MULTIPLE` with the Uris at once, reading each again first, then lets them go. No route, no bridge.
- The page reads `share=` from the fragment (`READ`), opens Forward's picker, and the member's tap on a place is the activation: the place opens, and the composer's input is clicked in that tap's handler, within 5 seconds of it, an `await` between being fine. The upload path takes the `File`s as it takes the picker's. A read can still fail (the source gone): the upload says so.
- The text goes into the place's draft from the fragment.
- The e2e: `am start` sends one file only with the Uri as the intent's data and `--grant-read-uri-permission`; several take the Files app by taps, or a sender app of the e2e's own.

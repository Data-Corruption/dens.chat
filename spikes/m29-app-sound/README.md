# The app's sound spike

M29's spike for one app's sound in a screen share. The question: can the shortcut helper read one app's sound alone, so a member sharing their screen sends that app's sound with the share, from Firefox and from Chromium on Linux, under PulseAudio and PipeWire, a second app playing unheard?

Measured 2026-12-13. Linux: Debian 13 in Incus containers, PulseAudio 17.0 in `dens-m29-spike` (a copy of the browsers' container) and PipeWire 1.4.2 with `pipewire-pulse` and WirePlumber 0.5.8 in `dens-m29-spike-pw` (the same copy, PulseAudio masked), each with null sinks, `main` the default; Chromium 156.0.8078.79 and Firefox ESR 153.6.0 as the checks run them. Windows 11 24H2 (build 26100), on the author's desktop, every tone at -70 dBFS. Test apps play sines, each a client of its own: Game 440 Hz, Music 660 Hz, Other 880 Hz, FlatGame 550 Hz in a sandbox; at -20 dBFS on Linux. A level is Goertzel's at the tone's frequency in dBFS, a full-scale sine reading 0; `-inf` is below what 16 bits carry.

## Verdicts

It holds in all four cells: one app's sound alone reaches a watcher sealed, from Firefox and from Chromium, under PulseAudio and PipeWire, a second app playing unheard. Windows holds too, and so does the Flatpak's sandbox.

| Leg | Verdict | The number |
| --- | --- | --- |
| Linux, PulseAudio | holds | Game -20.0, Music and Other `-inf` in Game's capture |
| Linux, PipeWire | holds, if each recording is opened with `NoMove` and asks for no fallback | the same; without them, the default source (a microphone, in a member's session) at -20 in the capture once the app's stream ended, or when it ended before the recording opened |
| The page, from Firefox and Chromium, PulseAudio | holds | at a Firefox watcher Game's tones -20.0, Music's 660 Hz -92, sealed 50 frames a second, none dropped |
| The page, PipeWire | holds, from Firefox and Chromium | at a Firefox watcher Game's tones -20.0, Music's 660 Hz -95.5 at a Chromium one, sealed 50 frames a second, none dropped |
| The Flatpak's sandbox, both servers | holds | FlatGame -20.0 recorded from inside a sandbox, Game and Music `-inf` |
| Windows | holds | tone A -70.1, tone B -130.9 (the floor at that level) |

Found on the way, beside the feature: a Chromium watcher decodes every share's sound in mono, whatever sends it, since its answer leaves out `stereo=1`; Chromium sends no packets on the sound sender while its track has no input; PipeWire hands a recording whose stream is gone to the default source, a member's microphone; and in the PipeWire container Firefox hung joining a call in 12 of 15 launches, headed and headless, against 1 of 11 on PulseAudio.

## What's here

- `cmd/appsound`: the Linux probe, on `jfreymuth/pulse`'s protocol layer as `internal/platform/host/sound_linux.go` uses it. `list` the playback streams and their clients' properties; `watch` the subscription's events; `rec -app NAME` records every stream of one app at once, each on a recording of its own on that stream (`DirectOnInputIndex`), mixes them in Go each 5 ms and measures; `-beside` reads the default output's monitor at once, as Relay does; `-lean` only reads, for CPU. `tone` plays test tones as an app: one stream per frequency (`440L` left only), `noise`, tracks with gaps, each track a new stream, and `-flash` for the picture against the sound.
- `linux-leg.sh`, `names.sh`, `flatpak-leg.sh`: the Linux legs, run as the session's user beside `appsound`.
- `cmd/winloop`: the Windows probe; `winloop leg` runs its leg with tones of its own and stops them.
- `page.patch`: the spike's page and a route of the client router's that captures in the service (a development instance runs in the member's session); `appsound-prep.sh` and `drive-appsound.mjs`: its check, for the browsers' container's `browser/` beside the checks'.
- `measure`: the one measure every probe takes. `results/`: each run's output as printed.

```sh
cd spikes/m29-app-sound
CGO_ENABLED=0 go build -o appsound ./cmd/appsound
incus file push --mode 0755 appsound linux-leg.sh names.sh dens-m29-spike/home/tester/
incus exec dens-m29-spike --user 1000 --group 1000 --cwd /home/tester --env HOME=/home/tester -- ./linux-leg.sh   # 4 min
GOOS=windows go build -o winloop.exe ./cmd/winloop   # then, on Windows: winloop.exe leg   # 3 min
# The page: git apply page.patch, ./scripts/build.sh, push out/linux-amd64 as ~/dens-dev and the two
# check files into ~/browser, then in the container: bash browser/check.sh appsound firefox firefox   # 2.5 min
```

## Linux

**One app alone.** A recording on a playback stream (`CreateRecordStream` with `DirectOnInputIndex` the sink input, no source named) gets that stream alone, at 48 kHz as asked: Game at -20.0, Music on the same output and Other on another at `-inf`, on both servers (`results/pulseaudio.txt`, `results/pipewire.txt`, *isolate*). PulseAudio's sinks ran at 44.1 kHz, so its path was 48 → 44.1 → 48 kHz, and the tone still read -20.0. Name no source: PulseAudio refuses `@DEFAULT_MONITOR@` (`invalid argument`) for a stream on another output, and with none it takes the stream's output's monitor itself.

**Several streams of one app** mix in Go: Game on two streams at 440 and 550 Hz read both at -20.0 and Music at `-inf`, on both servers (*streams*).

**Between tracks**, each track a new stream 300 ms after the last: the recording is open 1 ms (PulseAudio) or 11 to 14 ms (PipeWire) after the subscription's `new`, its first piece 5 to 20 ms after that, and nothing of a track is lost: 96,000 frames of each 2 s track. The gap in the mix is the player's 300 ms and 20 to 35 ms more, 20 of them the probe's mixer waiting for a piece's worth (*tracks*, *idle*). Firefox, between two `<audio>` tracks 300 ms apart, opened a stream per track on PipeWire, the second 440 ms after the first went; on PulseAudio one stream lived 4.05 s and another opened 440 ms after it, which the null sink's slow start leaves unclear (`results/names-*.txt`).

**As a stream ends** the servers differ, and this is the rule that matters. Measured with a test source as the default, Mic's 1000 Hz on another output's monitor, where a member's session has their microphone (`results/fallback-*.txt`):

| | PulseAudio | PipeWire |
| --- | --- | --- |
| The app's stream ends | the recording is killed (`RecordStreamKilled`), before the `remove` event | the recording stays and is moved to the default source: Mic at -20.0 in the capture |
| The same, opened with `NoMove` | killed | stays, linked to nothing, silent |
| A recording opened on a stream already gone, as one that ends between its `new` event and the recording | refused, `no such entity` | opened on the default source, Mic at -20.0, with `NoMove` too |
| The same, the recording's properties carrying `node.dont-fallback=true` | refused | refused, `no such entity` |
| The stream moved to another output | the recording is killed and the stream stays; opened again, 2 ms, a 25 ms gap | the recording follows it (Game's stream on sink 60, then 52, its tone -20.0 throughout), with `NoMove` or without |

So each recording is opened with `NoMove` and `node.dont-fallback=true`, deleted at its stream's `remove`, and opened again when killed while its stream remains (*tracks*, *move*, `results/fallback-*.txt`). Without them, a share on PipeWire would carry the member's microphone once a track ended, or for a stream that ended as it was picked. The capture can't see the fallback afterwards: on PipeWire `GetSourceOutputInfo` names the default source for a recording that is on its stream too (the results' `on "speakers.monitor"` and `on "mic.monitor"` for clean captures), so `monitors()`' way of asking where a recording sits tells nothing here. What it can do, beside the property, is ask for its stream (`GetSinkInputInfo`) once the recording is open, and delete the recording, handing on none of it, if the stream is gone. Tracks of 50 ms, 300 ms apart, were each recorded whole (2,160 to 2,640 frames of 2,400) on both servers, Music and Other at the bursts' own splatter (-71 to -94), not -20 (*blip*; its gone-stream case on PulseAudio caught the stream still alive).

**Paused** (`cork`), a recording stays and gets nothing, and goes on as the stream does. **The stream's own volume and mute** reach the capture (50% read -38.1, muted nothing); **the output's don't**: Game read -20.0 with the output at 30% and muted, on both, while Relay's monitor beside it fell to -42 and nothing (*volume*). helper.md says PipeWire's monitor is taken before the output's volume; on this null sink under PipeWire 1.4.2 it was taken after, as PulseAudio's. **A null sink's first stream** began about a second late on PulseAudio (977 to 992 ms), on the app's recording and Relay's monitor alike, nothing lost; not seen on PipeWire, unmeasured on a real device.

**An app's name.** Every stream carries its client's `application.name`, `application.process.binary` and `application.process.id`, as libpulse sets them: `Chromium`/`chromium`, `Firefox`/`firefox-esr`, `pacat`/`pacat`. Chromium opens a client per stream, two at once for one page, both of one PID; Firefox one client for its streams. A client that sets no process properties, as the spike's tones and Dens's own capture don't, has none on PulseAudio, and `pipewire-pulse`'s own binary and PID on PipeWire. A stream from a Flatpak carries `pipewire.client.access="flatpak"` on PipeWire, nothing on PulseAudio. So an app is its `application.name`, its streams grouped under it. Untried: Electron apps and games under Wine or Proton, which may share a name (`Chromium`, `wine64-preloader`); the binary beside the name tells more of them apart.

**Cost**, 30 s reading only (`-lean`), the probe's process, two runs each: Relay's monitor alone 1.23% of a core on PulseAudio and 1.27% on PipeWire; one app alone 1.23% and 1.17 to 1.23%; both at once 2.87 to 2.90% and 2.50 to 2.80%.

## The Flatpak's sandbox

`flatpak-leg.sh` in `dens-m29-spike-fp`, from the `dens-e2e/flatpak` image: the probe runs in a sandbox of `org.freedesktop.Platform//26.08` with `--socket=pulseaudio` alone, while Game and Music play outside and FlatGame in a sandbox of its own. On PulseAudio and on PipeWire, the sandboxed probe lists all three, with their names, and records Game alone (-20.0, the rest `-inf`) and FlatGame alone (-20.0, the rest `-inf`), Relay's monitor beside it carrying all three; Game's tracks are followed as outside (`results/flatpak-*.txt`). Untried: a Flatpak app that plays through the portal's own PipeWire stream rather than PulseAudio's socket, and Dens's own Flatpak rather than the runtime's sandbox.

## The page

`page.patch` puts a track of the page's own on the share's sound sender as a share starts: Relay's worklet (`relay.worklet.js`, fed by `relay.worker.js` from a socket of the spike's beside `/api/relay/listen`) playing into a `MediaStreamAudioDestinationNode` in a 48 kHz context made in the share's click. The share says `sound: true` at its start, nothing picked; `window.__appSound.pick(name)` names an app, or none. `drive-appsound.mjs` shares from bob's Firefox (the X screen) or alice's Chromium (its fake screen) and measures at each watcher what it decodes: each tone in each channel over 100 ms Hann windows (the worklet plays up to 0.5% fast or slow, which moves a tone past a one-second filter), and its frames worker's counts (`results/page-*.txt`).

| | Firefox sends, PulseAudio | Chromium sends, PulseAudio | Chromium sends, PipeWire |
| --- | --- | --- | --- |
| Nothing picked | 50 packets a second of silence, 10 kbps, sealed and opened 50 a second | no packets at all | no packets |
| Game picked (440 Hz left, 550 Hz right) | Firefox watcher: 440 Hz -20.0 left / -78.6 right, 550 Hz -81.0 / -20.1; Chromium watcher: both -26.1 in both channels | Firefox watchers: 440 Hz -20.1 / -77.1, 550 Hz -81.2 / -20.1 | Chromium watcher: both -26.0 in both |
| Music's 660 Hz meanwhile | -92.1 / -87.4 at Firefox, -93.2 at Chromium | -93.3 / -86.3 | -92.7 |
| Another app picked | within 1.5 s 660 Hz -20.6, Game's -104.7 and -92.3; no description from the den, no `negotiationneeded` | 660 Hz -20.0, Game's -103.3 and -90.3; the same | 660 Hz -20.1, Game's -101.7 and -93.3; the same |
| A new track by `replaceTrack` | on the sealed sender, its transform kept, no offer: 660 Hz -20.0, sealed 50 a second | the same, -20.0 | the same, -20.0 |
| White noise | 138 kbps sent | 138 kbps | 137 kbps |
| Sealed | 50 frames a second sealed and opened, none dropped at alice; 13 dropped by carol's Firefox before the first measure, in both runs, none after | 50 and 50, none dropped | 50 and 50, none dropped |

Firefox sending under PipeWire, to a Chromium and a Firefox watcher, read as its PulseAudio column does: 50 packets of silence before a pick, Game's 440 Hz -20.0 left / -77.8 right and 550 Hz -82.9 / -20.0 at Firefox, -26.0 in both at Chromium, Music's 660 Hz -95.5; Music picked at -20.1 with Game's at -108.1 and -95.8; `replaceTrack` -20.0; noise 137 kbps; none dropped (`results/page-pipewire-firefox.txt`).

The levels are from the second runs, on 100 ms Hann windows (`results/page-*.txt`). Their `BAD` lines are findings, not failures: a Chromium watcher's mono, Chromium sending nothing while nothing is picked, and no flashes to time on Chromium's fake screen.

- **Stereo** reaches a Firefox watcher from either browser, the channels 57 to 61 dB apart. A Chromium watcher decodes mono: its answer for the share's sound section says `minptime=10;useinbandfec=1`, without the offer's `stereo=1`, so Chromium opens a mono decoder. Read from the answer, not measured on an unpatched share: by it, every share's sound reaches a Chromium watcher in mono today, a tab's included.
- **128 kbps**: noise sent at 137 and 138 kbps (`bytesSent`), the section's 128 and the seal's bytes on each frame.
- **No offer**: neither another app nor `replaceTrack` made the den send a description or the page negotiate, in either browser. A pick needs no `replaceTrack`: the same track goes on, fed from another socket. The `replaceTrack` measured was from one WebAudio track to another; from the browser's own display sound to the app's, untried.
- **Silence until picked**: Chromium sends nothing while the destination has no input, as it did again after None; Firefox sends silence. Either leaves the sender sealed, and nothing goes in the clear.
- **The worklet after a pick**, in Firefox under PulseAudio: a fresh node and socket put its buffer at 64 ms against its 40 (88 and 97 in earlier runs), steered down at its most, 0.5%, for about ten seconds. Under PipeWire it stood at 31, and Chromium's at 31 to 44.
- **The sound against the picture**, at a Chromium watcher of Firefox's share, X's root window turned white as 100 ms of 1 kHz is written into Clicker's 20 ms stream: the sound came 70 ms after the picture by the median of seven flashes, in each of three runs under PulseAudio (35 to 132 ms across them), and 102 under PipeWire (71 to 106), by the frame's callback; within 17 ms of those by its expected display. About 20 of those are Clicker's own stream. Unmeasured from Chromium, whose fake screen can't flash.
- **Firefox under PipeWire** hung joining the call in 12 of 15 launches in `dens-m29-spike-pw`, headed with PulseAudio's microphone and headless with a fake one: five with the driver's `script.evaluate` unanswered for 120 s, its tab's process idle in `poll`, and seven not in the call within the retry's 20 s; on PulseAudio, 1 of 11. The driver kills a Firefox not in the call within 20 s and launches another: bob's joined at its second launch and carol's at its seventh, and the leg then ran clean. Nothing of the spike runs before the join. The hang was the page's to avoid, a read of the audio context's output timestamp as its output starts, which M29.0 took out for Firefox (`voice.js`'s `contextClock`).

## Windows

`winloop leg` (`results/windows.txt`). The process loopback activates by `ActivateAudioInterfaceAsync` on `VAD\Process_Loopback`, its completion handler a Go object on a vtable of `syscall.NewCallback`s answering `IUnknown`, `IActivateAudioInterfaceCompletionHandler` and `IAgileObject`; then `Initialize` with `LOOPBACK | AUTOCONVERTPCM | SRC_DEFAULT_QUALITY`, polled every 5 ms as the default loopback is. Its client has no mix format (`GetMixFormat` answers `E_NOTIMPL`): the format asked for is the one given.

- **One process alone**: tone A at -70.1, tone B, another process, at -130.9 (16 bits at -70 dBFS leave about 60 dB above the floor). First piece after 15 to 20 ms.
- **A process tree**: a parent's tree carries its child's tone, -70.1. A headless Edge of a throwaway profile played 1 kHz from its audio process, a child: the session names that child's PID, and the first process's tree carries the tone, -70.0. Edge closed through its DevTools protocol, nothing left running.
- **The apps playing**: the default output's sessions (`IAudioSessionManager2`) give each its PID, state and peak; the display name was empty for every one of the spike's. So an app is named by its process's executable, and a browser's session belongs to its audio process, whose top process is the app.
- **As the process ends** the capture goes on, no error, its pieces silence: what ends a pick is the helper watching the process. **Opened before the process plays**, the capture gets its sound from its first piece.
- **Rates**: asked for 44.1 and 96 kHz, both the process loopback and the default output's loopback deliver them from a 48 kHz output (43,953 and 95,680 frames a second; 44,084 and 95,520), the tone still -70.1.
- **Cost**, 30 s, two runs: the default loopback alone 0.94 and 1.04% of a core, one process alone 1.04 and 1.20%, both 1.25 and 1.72%.

## 48 kHz or a low-pass

Every capture at 48 kHz is less. Linux's comes at 48 kHz already, the server converting from the output's rate (44.1 kHz here). Windows converts its loopbacks to the rate asked, in both directions measured, so Relay's capture asks for 48,000 where it asks for the mix rate now, one constant. The share's worklet plays in a context of its own made at 48 kHz, as the patch makes it, so it steps between 48 kHz and 48 kHz at most 0.5% apart, where linear interpolation needs no low-pass. Relay's listening on a phone plays in the call's context there, made at the device's rate (`new AudioContext()` in `voice.js`'s `startMeters`): on a 44.1 kHz device the worklet still steps 48 to 44.1 kHz with no low-pass, folding what lies above 22 kHz back below it; untried whether that's heard. Untried: asking 48 kHz of an output that runs at 44.1 kHz, which the author's desktop doesn't; the other direction worked.

## Untried

- The page's runs used the patch before its recordings carried `node.dont-fallback`, which `page.patch` now does; the fallback is measured on the probe.
- A real device's sink on PulseAudio (the null sink's late first second), Bluetooth, and a game that opens its stream through PipeWire's own API, as some do under Wine, rather than PulseAudio's.
- Dens's own Flatpak; the spike's sandbox is the runtime's, with the same socket.
- Windows: an output at 44.1 kHz, an app run as another user or elevated, and a UWP app's sessions.
- Other PipeWire and WirePlumber versions than 1.4.2 and 0.5.8, whose rules `NoMove` and `node.dont-fallback` are, and the fallback cases inside the sandbox. On the Fedora KDE VM, `./linux-leg.sh isolate tracks fallback` settles it: Mic's 1000 Hz under -80 in every capture with `NoMove`, and `no such entity` for the gone stream with the property.

## Picks for M29.1

- **Build Windows**: its leg holds, at about 1% of a core per capture.
- **An app is its `application.name` on Linux, its executable on Windows**, its streams grouped under it; a browser's streams come from its audio service process, named as the browser.
- **The list comes from the sink inputs, kept by the subscription**, which also opens each new stream of the picked app within 15 ms; between a player's tracks nothing is lost.
- **Every recording opened with `NoMove` and the property `node.dont-fallback=true`, its stream asked for once it's open, deleted if that's gone and at its stream's `remove`, and opened again when killed while its stream stays.** Without them, PipeWire hands a share the default source, the member's microphone, once a track ends or when the stream went before the recording opened; the check after opening holds where a version ignores the property.
- **Name no source** in the recording.
- **Windows' pick ends with its process**, which the helper watches; the capture itself never says.
- **Every capture at 48 kHz**, no low-pass in the worklet.
- **A pick feeds the same track from another socket**; `replaceTrack` is needed only to swap with the browser's own sound, and works on the sealed sender with no offer.
- **The share's `sound` said at its start holds**: Firefox sends sealed silence, Chromium nothing, until a pick.
- **Ask the share's Chromium watchers for stereo** (`stereo=1` in their answer's fmtp for the sound section), or say the share's sound is mono there: a fix for every share, outside this feature.
- **Start the worklet's buffer at its target after a pick**, or keep one node across picks, so a pick's first ten seconds don't stand 50 ms later.

# Running the harnesses

How to run Dens's harnesses: what each needs, how long it takes, what it leaves behind, how to clean up after it, and where its logs land. What each one checks is its form's doc's: the lifecycle and den harnesses in [lifecycle.md](lifecycle.md), the Flatpak's in [flatpak.md](flatpak.md#testing-the-flatpak), the Android app's in [android.md](android.md#testing-the-app), and what containers change about the service in [installed.md](installed.md#testing-the-linux-service-in-containers). AGENTS.md's Build and test lists every command with its duration.

## What every harness needs

- **Linux.** Everything here runs on Linux but `-windows` and the PowerShell harnesses. Hugo, rclone and Android's tools are pinned for x86_64 alone, so `-docs`, `-release`, `-flatpak-e2e`, `-android`, `-android-e2e` and the browser checks need it; `-e2e` and `-den-e2e` run on arm64 too.
- **`tools/`.** Each tool's first use fetches its pin into `tools/` through `scripts/vendor.sh`: about 10 GB for every harness, Android's SDK pieces 3 GB of it and its emulator 3.8 GB.
- **`out/`.** The harnesses' logs and builds land in `out/`, which `./scripts/build.sh` empties in every mode but `--android`, the media module's build cache with it. The browser checks' `setup.sh` runs it, and so does the Android e2e, through `setup.sh`, unless given `--no-build`. Copy what you need out of `out/` first, and don't build while a harness runs.
- **Nothing beside a suite.** The heavy suites share Incus, the CPU and fixed ports, and a check that times something fails beside another's load. `-all` runs side by side the suites that share nothing, and `all.sh --lanes` a pass's checks, each in a container of its own; nothing else heavy runs while either does.
- **WSL's mirrored networking.** Under it the machine binds about 100 sockets a second in all, its containers included and a Unix socket too: a `bind` alone takes 1 ms, and back to back they take 10 ms each, one at a time. The Go suite makes about 15,000, nearly all in the four packages whose tests hold calls, and a test that times a call fails once other packages' binds queue ahead of its own. That, not the CPU, sets the race suite's time there and the order `test.sh` runs it in.
- **Incus.** `-e2e`, `-den-e2e` and `-flatpak-e2e` reach it through `scripts/test/incus.sh`: as root, as a member of `incus-admin`, or through passwordless `sudo -n incus`, since some distros run privileged. The browser checks, the Android e2e, `phone.sh`, `bg.sh` and `flatpak-vm.sh` run `incus` as you, which `incus-admin` allows. Incus 6.0 LTS runs on WSL's kernels. On a host that runs Docker, Docker's forwarding policy can drop the Incus bridge's traffic: CI adds `ACCEPT` rules for `incusbr0` to the `DOCKER-USER` chain (`.github/actions/setup-incus`), as such a host needs too.
- **Images.** Containers start from the `images:` remote, or from a local alias `dens-e2e/<distro>`, which takes precedence and keeps its image until it's made again. CI takes the remote's newest, so make a rolling distro's alias again before trusting a local pass:

  ```sh
  incus image alias delete dens-e2e/arch
  incus image copy images:archlinux/current local: --alias dens-e2e/arch
  ```

  `flatpak-vm.sh` starts from the alias alone: `incus image copy images:debian/trixie local: --alias dens-e2e/debian-13`.
- **Network.** A harness that stages fixture releases downloads Dens's first release, v1.0.0, from `releases.dens.chat` once, into `tools/dens-v1.0.0`, whatever `RELEASE_URL` names; containers install packages from their distros' mirrors.
- **Processes.** Stop a harness's processes by PID or by name. `pkill -f` or `pgrep -f` with a pattern that's also in the caller's own command line, as an `sh -c` or an `incus exec … sh -c` has it, matches the caller, unless a letter of it is bracketed (`[l]ogcat`). Don't edit a script while it runs: bash reads it as it goes.

## What a suite prints

`./scripts/test.sh` writes a suite's output to `out/test-logs/<suite>.log` as it runs, named for the mode, `go` for the race suite, and prints one line for a pass, with what the suite counted and its seconds:

```text
🟢 go passed (48 packages, 256 s)
```

A failure prints what failed, then the log's path: Go's output without the packages that passed, the page's from its list of failing tests, a harness's last 60 lines, which name its own logs, and all of any other suite's. A pass prints before its line a warning of the suite's own, a line that starts 🟡, as `-lint`'s for PowerShell it couldn't parse. A run that's killed leaves what its suite had printed, and `tail -f` on the log watches a long harness. The Android e2e's log goes with `out/` as it builds and is back when it ends.

`-v` before the mode, as in `./scripts/test.sh -v -android-e2e`, prints a suite's output as it comes and writes no log. GitHub Actions gets that unasked, since a job's log is where its failure is read.

## The race suite

`./scripts/test.sh` needs Go and gcc, as the race detector needs cgo. It runs the client's package, its tests side by side, eight at a time; then the den router's; then `go test -race` over the rest at once, a package's tests one at a time; then the media module's tests again without the race detector, which slows its workers fifty times over: 4 to 5 minutes, seconds for what's cached. The first two run apart because their calls bind sockets by the thousand, as the SFU's and Relay's do among the rest ([WSL's mirrored networking](#what-every-harness-needs)). Given package patterns, as `./scripts/test.sh ./internal/den/...`, it runs those packages alone, the same way, and any of them under `internal/media` again without the race detector.

The client's tests run side by side where `DENS_TEST_PARALLEL` is set, which their `parallel` helper reads and `test.sh` sets: all but those that judge a quiet window or a tight bound, dial a freed port or count a den's requests, each of which says so where the call would be. CI's jobs and `-windows` leave it unset, so a package's tests run one at a time there; CI runs every package at once, and longer, so a package gets twenty minutes where `go test` gives ten. A test's install opens a copy of a database migrated once for its package, in the client's package, the den's and the den router's, and a test's media worker skips the second the race detector sleeps as it exits (`ffmpeg.TestRunner`). Each wait a test shortens is its own instance's, and the package's `TestShippedWaits` holds the shipped ones to their values.

A test that fails now and then in CI, and not here, usually loses a race CI's slower runners lose: run it under `-race` with `GOMAXPROCS` at 1 and 2, or `-test.cpu 2`, beside load. For a call's test, also see which path each caller took (`sfutest.Caller.Path`), since a caller's hang-up can be lost over TCP, and give the SFU's `pionLogs` a sink at every level for the run.

## Lint, the page's tests and the site

- `-lint` fetches the pinned shellcheck; the first vet for each OS adds 13 to 50 seconds. It lints the scripts and PowerShell Git tracks, so a new one counts once it's added, or after `git add -N`. It parses the PowerShell with Windows PowerShell 5.1 where WSL reaches `powershell.exe`, as CI's Windows job does, and otherwise with a `pwsh` on `PATH`, which takes syntax 5.1 refuses; with neither, it says so, and CI's parse is the first.
- `-js` runs on the pinned Node, which `xz` unpacks, with the pinned esbuild and Preact, bundling into `out/js-tests`.
- `-docs` builds with the pinned Hugo into `docs/out`, after `go mod download` in `docs/`, which needs the network.

## The release tests

`-release` needs rclone on `PATH`: `./scripts/vendor.sh rclone` fetches the pinned one, which CI puts there, and `test.sh` doesn't. It also needs gpg and git, renders the installers into `out/release`, and uses no network. 50 seconds.

## The lifecycle and den harnesses

- **`-e2e`** runs each distro in a fresh container, `dens-e2e-<distro>-<pid>`, deleted once it's done, but for a failed one under `KEEP_FAILED=true`. It runs Debian 12 and 13, Ubuntu 24.04 and 26.04, Fedora 43 and 44, and Arch; `--distros` picks some by `scripts/test/incus.sh`'s names, `--backup FILE` has the first restore FILE, and `--release-dir DIR` with `--installer-only` tests a staged release. Logs land in `out/lifecycle-e2e-logs/<run>/`: one per distro, the backup each made, and `summary.txt`; a failing step prints the unit's status, its journal and Dens's own log. 6 to 8 minutes in CI.
- **`-den-e2e`** runs three containers at once, `dens-den-e2e-{den,client,server}-<pid>`, with the pinned Caddy and a voice probe it builds with `go test -c`. `--den` and `--client` pick their distros, and `KEEP_FAILED=true` keeps them after a failure. Some steps are timed, a sign-out and a ban within 5 seconds and a call's length to the second. Logs land in `out/den-e2e-logs/<run>/`. 9 to 12 minutes in CI.
- A run's log directory is named for its start, in UTC, and its PID. A kept container opens with `incus exec NAME -- bash`. After a run that was killed, `incus list dens-` shows what's left, and `incus delete --force NAME` removes each.

### On Windows

The PowerShell harnesses run in an elevated Windows PowerShell 5.1, on a machine without Dens, since they install real services. Their fixture releases come from bash, into a directory that doesn't exist yet, and `scripts/test-den-e2e.ps1` also takes the pinned Caddy's zip:

```sh
bash scripts/test/fixture-releases.sh out/windows-e2e windows-amd64
bash scripts/vendor.sh caddy-windows   # prints caddy-windows=<the zip's path>
```

```powershell
powershell -ExecutionPolicy Bypass -File scripts\test-lifecycle-e2e.ps1 -ReleaseDir out\windows-e2e
powershell -ExecutionPolicy Bypass -File scripts\test-den-e2e.ps1 -ReleaseDir out\windows-e2e -CaddyZip <the zip's path>
```

From WSL, build the fixtures into a Windows path such as `%TEMP%`, and copy the lifecycle harness beside them, since an elevated process may not reach `\\wsl$` paths. The den harness runs from a whole checkout on a Windows path, with Go on `PATH`: it builds the voice probe and reads test media from the tree. Under WSL's mirrored networking, a port a WSL process listened on can stay reserved on the Windows side after it exits, until WSL restarts: `-ClientPort` and `-SecondClientPort` move the harnesses off such ports, and the den harness's `-FreshClientPort`, `-HttpsPort` and `-HttpPort` its others. The den harness trusts Caddy's authority in the machine's certificate store, points `den.test` at loopback in the hosts file, and runs Caddy as the service `dens-e2e-caddy`, undoing all three at the end.

Both print the services' logs on a failure and uninstall. `-KeepOnFailure` leaves the installation for inspection: remove it with `dens uninstall --yes`, with `--instance` for each other instance, from an elevated terminal, and for the den harness `sc.exe delete dens-e2e-caddy`, its line in the hosts file and its certificate.

They run under `Set-StrictMode`, which throws as they run on what parsing passes, and CI is often their first run: try a new helper under strict mode first, taken out of the script with PowerShell's parser, dot-sourced, and fed JSON with its optional fields left out.

## The Flatpak harness

`-flatpak-e2e` refuses to start while `kernel.apparmor_restrict_unprivileged_userns` is 1. It needs Incus as above, Go and python3, and the network for Flathub's runtime, Debian's packages, and vendor.sh's Caddy and rclone. Its first run makes the image `dens-e2e/flatpak`, which stays, and `FRESH_IMAGE=true` makes it again; an image build that fails leaves its container, `dens-flatpak-e2e-image-<pid>`. `KEEP_FAILED=true` keeps the containers after a failure. Logs land in `out/flatpak-e2e-logs/<run>/`: the publisher's log, each launch's output, the Flatpak's service log and the member's session's journal, without each sandbox's scope starting. 9 to 15 minutes in CI.

`STAGE=DIR scripts/dev/flatpak-vm.sh VERSION` publishes from a container, `dens-flatpak-vm`, that stays, and keeps its signing key in `out/flatpak-vm/keys` too, since a VM trusts only the key it installed with. It needs rsync. A build it staged and the real release's `.flatpakref` both name their remote `dens`: on a VM that had a test build, `flatpak remote-delete dens` before installing the release.

## The Android app

- **`-android`** needs x86_64, Go, python3 and unzip, and fetches about 4 GB into `tools/` on its first run. It writes `out/android-{arm64,amd64}.apk` and `out/android-build`, and keeps the development signing key in `~/.config/dens-dev/android.p12`.
- **`-android-e2e`** also needs `/dev/kvm`, python3 and perl on the host, for the pinned exiftool, Incus as you, and the internet from the emulator, for YouTube's videos in the call's room. It runs in two containers that stay: `dens-browsers`, which the browser checks' `setup.sh` makes, and `dens-android`, which `scripts/test/android/setup.sh` makes, with two emulator devices of 8 GB data partitions; each emulator gets 5 minutes to boot. It builds first unless given `--no-build`, and builds and stops there given `--build-only`. The den, its Caddy and the twin's instance stay running in `dens-browsers`, and the emulators stop at the end. A browser check started in `dens-browsers` meanwhile ends the browser its call's other side runs in, so it holds that container's lock, `/tmp/dens-browser-pass-dens-browsers.lock`, as a browser pass does, and waits for a pass that holds it. After a killed run, `incus exec dens-android -- /root/box.sh halt 5554` (and `5556`) stops an emulator, `scripts/test/android/den.sh down` the den, and the next boot clears an emulator's lock; `incus delete -f dens-android` starts over. Logs land in `out/android-e2e-logs/<run>/`: each step's log, the checks', the walk's pictures and audits, the logcats, and, for a wait that timed out, the screen as `screen-SERIAL.xml` and `.png`. 18 minutes. Its check that the page paired once can fail after an emulator's cold boot, for a cause not confirmed: run it again with `--no-build`.
- **`phone.sh` and `bg.sh`** work through `dens-android`, so even a real phone needs `/dev/kvm` and the emulator's download, and a development build, for `run-as` and DevTools; `bg.sh` needs a call the phone already joined. They keep what they pull in `out/android/SERIAL`. The app logs at its configured level, warn by default, the development APK's too: raise it in the settings' System, Logging, before reproducing something whose debug lines you need. A measurement of sleep or the battery likely needs wireless debugging and other apps' sound off, which keep a phone waking in short bursts; `dumpsys batterystats --history` gives the charge in mAh over time.

## The browser checks

CI doesn't run the browser checks: they're run by hand, before a manual test. `scripts/test/browser/setup.sh` makes or updates the container `dens-browsers`, which stays (`CONTAINER` renames it, for `run.sh` too). It needs x86_64, Incus as you, the `images:` remote or the alias `dens-e2e/debian-13`, and the network for Debian's packages and vendor.sh's Node, test media and Hugo; it builds the page and the site, running `./scripts/build.sh` unless given `--no-build`, and v1.17.0's development binary from a scratch worktree of its tag, which hosts the older den of the `collections` check. Run it again after changing the page or the site: both are in the container.

`scripts/test/browser/run.sh CHECK [ARGS...]` runs a check, its arguments listed in `run.sh`'s header, printing OK or BAD for each thing it checks and exiting nonzero on any BAD; its development instances keep running after it, until the next check's prep starts them afresh, and the browsers and drivers of one cut short are stopped as the next starts. Screenshots stay in the container, `/home/tester/shot-<check>-*.png` and review's under `/home/tester/shot-review/`, as do the instances' logs, `/home/tester/m2a.log` to `m2f.log`: fetch one with `incus file pull dens-browsers/home/tester/FILE .`. Most checks take under a minute, `feel` under two, `calls` and `settings` two, a pass of `review` five, and a mode of `phone` seven to eight. `incus delete -f dens-browsers` starts over.

`scripts/test/browser/all.sh` is the full pass: every check in Chromium and in Firefox through `run.sh`, as 103 entries, each a check with one set of its arguments, which `--list` prints. It builds nothing, so `setup.sh` comes first after a change to the page. An entry ends OK, BAD, FAIL, where its prep or its driver broke, or TIMEOUT, at 20 minutes unless `--limit` says otherwise; the pass goes on past each, and exits nonzero unless every entry ended OK. `--only ID...` runs entries again alone, `--from ID` starts again from one, and `--continue DIR` adds to an earlier run's summary. A run leaves `out/browser-pass/<run>/`: `summary.txt`, a line an entry with its result and seconds, and each entry's output as a log beside it. One at a time, the pass is 1 hour 50 of work.

`--lanes N` runs it in N containers at once, an entry at a time in each, longest first, into the one summary: `dens-browsers` and its copies `dens-browsers-2` to `-N`, which `all.sh` makes with `incus copy`, keeps between passes, and makes again once `setup.sh` has run since, by a stamp `setup.sh` leaves. A copy takes about 10 seconds and 3.5 GB, on Incus's `dir` storage, and is held to 4 GiB of memory, a lane's most being 2.4. `incus delete -f dens-browsers-N` drops one.

```sh
scripts/test/browser/all.sh --lanes 10
```

Ten lanes end the pass in 14 minutes on 16 cores and 30 GB, with 13 GB in use at most. The checks that judge timing, `relay`, `callaudio`, `watch`, `soundboard`, `desktop` and `appsound`, run last, once fewer than three entries are running and three at a time, since the other lanes' load fails them: `relay`'s buffer runs dry behind another tab, and `desktop`'s wait for the capture prompt runs out. More lanes are faster and fail more: at twelve a touch step of `phone`'s in Firefox did, and from 14 the `phone` entries' 8 minutes are the floor. `youtube`, `watch` and `steam` keep to `dens-browsers`, since every lane reaches YouTube from one address. An entry's pictures and its instances' logs stay in the lane that ran it, which its log's last line names. A lane where two entries in a row end FAIL takes no more. The time table at `all.sh`'s top orders the queue, and only its long entries need be near.

An entry that fails in lanes and passes alone lost a race to the load: run one again with `--only` before reading its failure as the page's, and nothing heavy beside a pass.

## The Go tests on Windows

`-windows` needs WSL with Windows interop. It runs the compiled tests from `%TEMP%\dens-go-tests`, at the same paths each run, gives each package 20 minutes, prints a failed package's last log lines, and removes the directory at the end; one killed leaves it. Windows Firewall can ask once about a test that listens beyond loopback, as the hosting tests do. It leaves out the tests that read the source tree, which CI's Windows runner runs. 5 minutes.

## Everything

`-all` runs every suite, so it needs all of the above. First, one after another, what the rest stand on or can't share the machine with: the Android e2e's builds, which empty `out/`, `-android`, and the race suite. Then `-e2e`, `-den-e2e`, `-flatpak-e2e` and `-android-e2e` at once, each in containers of its own, with `-lint`, `-js`, `-docs` and `-release` one after another beside them. Each suite prints its line as it ends and keeps its own log, and `-all` ends once all have, failing if any did. 25 minutes: the builds' 2, the race suite's 4 to 5, then the Android e2e's 18 to 19, the longest of the four. `-v -all` runs them one after another, as it prints.

## The generators

`scripts/ffmpeg.sh` needs `make`, `pkg-config`, `xz` and `cmp` on the host, gcc for `--asan` and `--fuzz`, and about 1.5 GB of vendor.sh's wasi-sdk, binaryen, wasm2go, CMake and sources. It builds in `out/ffmpeg`, which an inputs stamp keeps for the next run until `build.sh` empties `out/`, and keeps `configure.log` and `make.log` there, printing a failure's last lines. `--check` takes 50 seconds with its libraries built, and minutes cold.

## CI's logs

A failed job's own lines come from `gh run view RUN --log-failed`: setup-go's problem matcher misses `go test`'s failure lines, so a job's annotations can say nothing. Each e2e job uploads its logs as an artifact kept 14 days, `lifecycle-e2e-logs`, `den-e2e-logs` and `flatpak-e2e-logs`, and `media-fuzz` its failing inputs as `media-fuzz-failures`: `gh run download RUN -n den-e2e-logs`. Each job's time limit, from a minute for the gate to an hour for the release, is its `timeout-minutes` in `release.yml`. The repository variable `VERBOSE` prints each build step's output in the release jobs.

#!/usr/bin/env bash

# Public test entrypoint.
#
# Usage:
#   ./scripts/test.sh                              # race-enabled Go tests
#   ./scripts/test.sh ./internal/den/...           # the same, for the packages named
#   ./scripts/test.sh -lint                        # gofmt, go vet for each OS, shellcheck, the PowerShell's bytes and parse, and the docs' links
#   ./scripts/test.sh -js                          # the page's tests on the pinned Node
#   ./scripts/test.sh -docs                        # the site built as the Docs workflow builds it, and its icon checked
#   ./scripts/test.sh -release                     # release state machine
#   ./scripts/test.sh -e2e [lifecycle options]     # Linux lifecycle E2E
#   ./scripts/test.sh -den-e2e [options]           # Linux den E2E: join through Caddy
#   ./scripts/test.sh -flatpak-e2e                 # the Flatpak's publisher, then the Flatpak, made from this tree, in containers
#   ./scripts/test.sh -android                     # the Android app built: vetted for Android, its APKs, its host tests
#   ./scripts/test.sh -android-e2e [--no-build|--build-only]  # the Android app, made from this tree, in Android's emulator
#   ./scripts/test.sh -windows                     # Go tests on the Windows host (WSL only)
#   ./scripts/test.sh -all                         # every available suite, the harnesses side by side
#   ./scripts/test.sh -v [mode] [options]          # a mode's suite with all its output, as it comes
#
# Lifecycle options are forwarded to test-lifecycle-e2e.sh, for example:
#   ./scripts/test.sh -e2e --distros "debian arch"
#
# A suite that passes prints one line, with what it counted and its seconds.
# One that fails prints the part of its output that says what failed. Either
# way all it prints goes to out/test-logs/<suite>.log as it runs, named for
# the mode, go for the default. With -v first, or under GitHub Actions, a
# suite prints as it goes instead and keeps nothing.

set -euo pipefail

ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
cd "$ROOT"
# shellcheck source=build/go.sh
source scripts/build/go.sh

usage() {
  cat <<'EOF'
Usage: ./scripts/test.sh [mode]

With no argument, run the race-enabled Go test suite; with package patterns,
as ./internal/den/..., run it for those packages alone.
  -lint     Check every Go file is gofmt's, vet for Linux, Windows and Android, run the pinned shellcheck over every script, check the PowerShell is ASCII with CRLF and parses, and check the docs' links
  -js       Run the page's tests on the pinned Node
  -docs     Build the site as the Docs workflow does, failing on any warning, and check its icon is the app's mark
EOF
  cat <<'EOF'
  -release  Test the release publication state machine
  -e2e      Test the Linux lifecycle; remaining arguments go to test-lifecycle-e2e.sh
  -den-e2e  Test joining a den through Caddy; remaining arguments go to test-den-e2e.sh
  -flatpak-e2e  Test the Flatpak's publisher, then the Flatpak, made from this tree's binary and published by it, in containers
  -android  Build the Android app: Go vetted for Android, the development APKs, and the host package's tests for the emulator
  -android-e2e  Test the Android app, made from this tree, in Android's emulator, joining a den in a container; --no-build uses out/'s builds, and --build-only stops once they're made
  -windows  From WSL, run the Go tests natively on the Windows host
  -all      Run every available suite, the harnesses side by side

A suite prints a line when it passes and what failed when it doesn't, and
keeps all it printed in out/test-logs/. -v before the mode prints it all as
it comes.
EOF
}

require_no_args() {
  local mode=$1
  shift
  if [[ $# -ne 0 ]]; then
    printf "error: %s does not accept additional arguments\n" "$mode" >&2
    usage >&2
    exit 2
  fi
}


# The packages that run before the rest on a development machine, each
# alone, and the one of them whose tests run side by side, eight at a time.
APART='internal/denclient internal/platform/http/den'
SIDE_BY_SIDE=internal/denclient
WIDTH=8

run_go_tests() {
  command -v go >/dev/null 2>&1 || {
    printf "error: 'go' is required but not installed or not in \$PATH\n" >&2
    exit 1
  }
  command -v gcc >/dev/null 2>&1 || {
    printf "error: 'gcc' is required for 'go test -race' but not installed or not in \$PATH\n" >&2
    exit 1
  }

  local -a all=() apart=() rest=() media=()
  local module pkg status=0
  module=$(go list -m)
  mapfile -t all < <(go list "${@:-./...}")
  [[ ${#all[@]} -gt 0 ]] || {
    printf "error: no packages to test\n" >&2
    return 1
  }
  for pkg in "${all[@]}"; do
    if [[ " $APART " == *" ${pkg#"$module"/} "* ]]; then apart+=("$pkg"); else rest+=("$pkg"); fi
    [[ ! "$pkg" =~ /internal/media(/|$) ]] || media+=("$pkg")
  done

  # GitHub Actions' job runs every package at once and each one's tests one
  # at a time, as it always has: its runners are slower, and have passed
  # the ten minutes go test gives a package, so one gets twenty. Here
  # APART's packages run first, one after another: their tests' calls bind
  # sockets by the thousand, as the SFU's and Relay's do, and under WSL's
  # mirrored networking, which takes a hundred binds a second from the
  # whole machine, those packages' timed tests fail beside one another.
  # SIDE_BY_SIDE's tests run side by side (DENS_TEST_PARALLEL, which its
  # parallel helper reads).
  if [[ "${GITHUB_ACTIONS:-}" == true ]]; then
    rest=("${all[@]}")
    apart=()
  fi
  for pkg in "${apart[@]}"; do
    if [[ "$pkg" == "$module/$SIDE_BY_SIDE" ]]; then
      DENS_TEST_PARALLEL=1 go test -race -timeout 20m -parallel "$WIDTH" "$pkg" || status=$?
    else
      go test -race -timeout 20m "$pkg" || status=$?
    fi
  done
  [[ ${#rest[@]} -eq 0 ]] || go test -race -timeout 20m "${rest[@]}" || status=$?
  [[ "$status" -eq 0 ]] || return "$status"
  # The race detector slows the media module's workers fifty times over and
  # finds nothing in them, so its long cases run again without it.
  [[ ${#media[@]} -eq 0 ]] || go test "${media[@]}"
}

# run_windows_tests cross-compiles every package's tests and runs them on
# the Windows host through WSL interop, as the desktop user, each in a copy
# of its package's directory holding the repository's testdata, which tests
# read by relative paths. The cmd package checks the source tree and
# scripts, which only exist on the Linux side, so it stays with the Linux
# suite. The copies keep the Linux checkout's LF, so a test reading a text
# file line by line meets CRLF only in CI's Windows checkout. They're in the
# same place each run: Windows Firewall can ask about each program path
# that listens beyond loopback, as the hosting tests' media ports do.
run_windows_tests() {
  command -v powershell.exe >/dev/null 2>&1 || {
    printf "error: -windows needs WSL with Windows interop\n" >&2
    exit 1
  }
  local win_temp work pkg name rel dir failed=0
  win_temp=$(powershell.exe -NoProfile -NonInteractive -Command '[IO.Path]::GetTempPath()' | tr -d '\r')
  work=$(wslpath -u "${win_temp}dens-go-tests")
  rm -rf "$work"
  mkdir -p "$work"
  while IFS= read -r dir; do
    mkdir -p "$work/$(dirname "$dir")"
    cp -r "$dir" "$work/$dir"
  done < <(find internal pkg -type d -name testdata -not -path '*/testdata/*')
  for pkg in $(go list ./... | grep -v '/cmd$'); do
    rel=${pkg#"$(go list -m)"/}
    name=$(printf '%s' "$rel" | tr '/' '_')
    mkdir -p "$work/$rel"
    GOOS=windows go test -c -o "$work/$rel/$name.test.exe" "$pkg"
  done
  while IFS= read -r test_exe; do
    # The command registry's test, the notices', the Windows resource
    # objects', the protocol's error codes', the mark's copies', the emoji
    # lists', the page's scripts' and the release script's rule's read the
    # module's source, which the Windows side doesn't have.
    if (cd "$(dirname "$test_exe")" && timeout 1200 "$test_exe" -test.count=1 \
      -test.skip 'TestAllCommandConstructorsAreListed|TestNoticesNameEveryModule|TestCommittedObjects|TestKnownCodes|TestMarkCopiesAreTheMark|TestEmojiListsAgree|TestScriptsNeverBuildHTMLFromStrings|TestTheScriptsRule' </dev/null >"$test_exe.log" 2>&1); then
      printf 'ok    %s\n' "$(basename "$test_exe" .test.exe)"
    else
      printf 'FAIL  %s\n' "$(basename "$test_exe" .test.exe)"
      tail -n 20 "$test_exe.log"
      failed=1
    fi
  done < <(find "$work" -name '*.test.exe' | sort)
  rm -rf "$work"
  return "$failed"
}

# run_lint checks every Go file is formatted as go.mod's gofmt formats it,
# vets the module for each OS Dens builds for, whose files only that OS
# compiles, runs shellcheck over every tracked script, checks the
# PowerShell's bytes and parses it, and checks the docs' links
# (scripts/test/links). The build's and CI's libraries aren't linted alone:
# --external-sources follows them through `source` from the scripts that
# define their variables.
run_lint() {
  local files=() unformatted
  # Untracked files too, so a step's new Go is format-checked before its
  # first commit; and none that the tree has deleted.
  local file
  while IFS= read -r -d '' file; do
    [[ -e $file ]] && files+=("$file")
  done < <(git ls-files -z --cached --others --exclude-standard '*.go')
  unformatted=$(go_fmt -l "${files[@]}")
  if [[ -n "$unformatted" ]]; then
    printf "error: gofmt would change:\n%s\n" "$unformatted" >&2
    exit 1
  fi
  printf '🟢 gofmt passed (%d files)\n' "${#files[@]}"
  go vet ./...
  GOOS=windows go vet ./...
  GOOS=android GOARCH=arm64 go vet ./...
  printf '🟢 go vet passed for Linux, Windows and Android\n'

  local shellcheck_bin scripts
  shellcheck_bin=$(./scripts/vendor.sh shellcheck | sed -n 's/^shellcheck=//p')
  if [[ -z "$shellcheck_bin" || ! -x "$shellcheck_bin" ]]; then
    printf "error: vendor.sh returned no executable shellcheck path\n" >&2
    exit 1
  fi
  mapfile -d '' scripts < <(git ls-files -z '*.sh' ':!scripts/build/*.sh' ':!scripts/ci/*.sh' ':!scripts/test/incus.sh')
  "$shellcheck_bin" --external-sources --source-path=scripts --source-path=scripts/build "${scripts[@]}"
  printf '🟢 shellcheck passed (%d scripts)\n' "${#scripts[@]}"
  # Windows PowerShell 5.1 reads a script with no byte order mark in the
  # ANSI code page, so the PowerShell stays ASCII, and CRLF, as it's kept.
  local ps1 file
  mapfile -d '' ps1 < <(git ls-files -z '*.ps1')
  for file in "${ps1[@]}"; do
    if LC_ALL=C grep -qP '[^\x00-\x7F]' "$file" || grep -qv $'\r$' "$file"; then
      printf "error: %s isn't ASCII with CRLF line endings\n" "$file" >&2
      exit 1
    fi
  done
  printf '🟢 PowerShell is ASCII with CRLF (%d files)\n' "${#ps1[@]}"
  parse_powershell "${ps1[@]}"
  go run ./scripts/test/links
}

# parse_powershell parses each script as CI's Windows job does, with
# Windows PowerShell 5.1 where WSL reaches it, which is what members run
# install.ps1 with. A pwsh on PATH stands in elsewhere, though PowerShell 7
# takes syntax 5.1 refuses; with neither, CI's parse is the first.
parse_powershell() {
  local shell file path quoted script
  if command -v powershell.exe >/dev/null 2>&1 && command -v wslpath >/dev/null 2>&1; then
    shell=powershell.exe
  elif command -v pwsh >/dev/null 2>&1; then
    shell=pwsh
  else
    printf "🟡 PowerShell not parsed: no powershell.exe or pwsh here, so CI's windows-e2e parses it first\n"
    return 0
  fi
  for file in "$@"; do
    path=$PWD/$file
    [[ "$shell" != powershell.exe ]] || path=$(wslpath -w "$path")
    # The path goes in as a PowerShell string, its quotes doubled.
    quoted=${path//"'"/"''"}
    script="\$tokens = \$null; \$errors = \$null
      [System.Management.Automation.Language.Parser]::ParseFile('$quoted', [ref]\$tokens, [ref]\$errors) | Out-Null
      \$errors | ForEach-Object { Write-Output \$_.ToString() }
      exit [int](\$errors.Count -ne 0)"
    if ! "$shell" -NoProfile -NonInteractive -Command "$script" </dev/null | tr -d '\r'; then
      printf "error: %s doesn't parse\n" "$file" >&2
      exit 1
    fi
  done
  if [[ "$shell" == pwsh ]]; then
    printf '🟢 PowerShell parses (%d files, by PowerShell 7, which takes more than 5.1 does)\n' "$#"
  else
    printf '🟢 PowerShell parses (%d files, by Windows PowerShell 5.1)\n' "$#"
  fi
}

# The page's tests under internal/ui/test. esbuild bundles each with the
# page's own Preact, as the build does, and Node's built-in runner runs the
# bundles, so no npm packages are involved.
run_js_tests() {
  local paths esbuild preact node
  paths=$(./scripts/vendor.sh esbuild preact node)
  esbuild=$(sed -n 's/^esbuild=//p' <<<"$paths")
  preact=$(sed -n 's/^preact=//p' <<<"$paths")
  node=$(sed -n 's/^node=//p' <<<"$paths")
  rm -rf out/js-tests
  mkdir -p out/js-tests
  local test bundle bundles=()
  for test in internal/ui/test/*.test.js; do
    bundle="out/js-tests/$(basename "${test%.js}").mjs"
    NODE_PATH="$preact" "$esbuild" "$test" --bundle --platform=node --format=esm \
      --jsx=automatic --jsx-import-source=preact --target=es2022 --log-level=warning --outfile="$bundle"
    bundles+=("$bundle")
  done
  "$node" --test --test-reporter=spec "${bundles[@]}"
}

run_release_tests() {
  bash scripts/test-release.sh
}

# run_docs_tests builds the site into docs/out as the Docs workflow does
# before it deploys, with the pinned Hugo, failing on any warning or on code
# its highlighter marks as an error, as an unquoted URL in PowerShell is; then
# runs the one Go test that reads the site: its icon is the app's mark. The
# build clears docs/out first, so a page since removed is neither checked
# nor deployed.
run_docs_tests() {
  local hugo_bin
  hugo_bin=$(./scripts/vendor.sh hugo | sed -n 's/^hugo=//p')
  if [[ -z "$hugo_bin" || ! -x "$hugo_bin" ]]; then
    printf "error: vendor.sh returned no executable Hugo path\n" >&2
    exit 1
  fi
  (
    cd docs
    go mod download
    go mod verify
    HUGO_ENV=production HUGO_ENVIRONMENT=production "$hugo_bin" --gc --minify --panicOnWarning --cleanDestinationDir
  )
  local marked
  marked=$(grep -rlE 'class="?err[" >]' docs/out --include='*.html' || true)
  if [[ -n "$marked" ]]; then
    printf "error: the highlighter marked code as an error in:\n%s\n" "$marked" >&2
    exit 1
  fi
  go test -count=1 -run '^TestMarkCopiesAreTheMark$' ./internal/build
  printf '🟢 Built the site, and its icon is the mark\n'
}

# run_android_build builds the Android app as CI's android-build job does,
# with no emulator: Go vetted for Android, whose _android.go seams nothing
# else compiles; the development APKs, which compile the shell and check its
# calls against the oldest Android it runs on; and the host package's tests
# built for the emulator, as the Android e2e runs them.
run_android_build() {
  GOOS=android GOARCH=arm64 go vet ./...
  ./scripts/build.sh --android
  local tools
  tools=$(./scripts/vendor.sh android | sed -n 's/^android=//p')
  GOOS=android GOARCH=amd64 CGO_ENABLED=1 CC="$tools/ndk/toolchains/llvm/prebuilt/linux-x86_64/bin/x86_64-linux-android31-clang" \
    go test -c -ldflags=-checklinkname=0 -o /dev/null ./internal/platform/host
  printf '🟢 Built the Android app, and its host tests for the emulator\n'
}

run_lifecycle_e2e() {
  bash scripts/test-lifecycle-e2e.sh "$@"
}

# run_suite runs a mode's suite, printing as it goes.
run_suite() {
  local mode=$1
  shift
  case "$mode" in
    "") run_go_tests "$@" ;;
    -lint) run_lint ;;
    -js) run_js_tests ;;
    -docs) run_docs_tests ;;
    -release) run_release_tests ;;
    -e2e) run_lifecycle_e2e "$@" ;;
    -den-e2e) bash scripts/test-den-e2e.sh "$@" ;;
    -flatpak-e2e) bash scripts/test-flatpak-e2e.sh ;;
    -android) run_android_build ;;
    -android-e2e) bash scripts/test-android-e2e.sh "$@" ;;
    -windows) run_windows_tests ;;
  esac
}

# some prints a count with its noun, plural but for one.
some() {
  local noun=$2
  [[ "$1" -eq 1 ]] || noun+=s
  printf '%d %s' "$1" "$noun"
}

# counted prints what a passing suite's output counts, for the suites whose
# output counts anything.
counted() {
  local name=$1 log=$2 distros
  case "$name" in
    go | windows) some "$(sed -n 's/^ok[[:space:]]\{1,\}\([^[:space:]]\{1,\}\).*/\1/p' "$log" | sort -u | wc -l)" package ;;
    lint)
      sed -n -e 's/^🟢 gofmt passed (\([0-9]\{1,\}\) files)$/\1 Go files/p' \
        -e 's/^🟢 shellcheck passed (\([0-9]\{1,\}\) scripts)$/\1 scripts/p' \
        -e 's/^🟢 links passed (\([0-9]\{1,\}\) links, .*/\1 links/p' "$log" | paste -sd, - | sed 's/,/, /g'
      ;;
    js) sed -n 's/^ℹ tests \([0-9]\{1,\}\)$/\1 tests/p' "$log" ;;
    docs) sed -n 's/^ Pages *│ *\([0-9]\{1,\}\) *$/\1 pages/p' "$log" ;;
    e2e)
      distros=$(sed -n 's/^\([0-9]\{1,\}\) passed, 0 failed$/\1/p' "$log")
      [[ -z "$distros" ]] || some "$distros" distro
      ;;
  esac
}

# failure prints the part of a failed suite's output that says what failed:
# Go's without the packages that passed, the page's from its list of failing
# tests, and a harness's last lines, which name its own logs. The other
# suites print little but a failure, and a part that comes out empty, as the
# page's does when its tests never ran, gives way to everything.
failure() {
  local name=$1 log=$2 part=""
  case "$name" in
    go | windows) part=$(grep -Ev '^(ok|\?) ' "$log" || :) ;;
    js) part=$(sed -n '/^✖ failing tests:/,$p' "$log") ;;
    e2e | den-e2e | flatpak-e2e | android-e2e) part=$(tail -n 60 "$log") ;;
  esac
  if [[ -n "$part" ]]; then
    printf '%s\n' "$part"
  else
    cat "$log"
  fi
}

# suite runs a mode's suite, the Go suite's mode the empty one, with the
# packages after it: under -v as it prints, and otherwise in a child of this
# script with its output kept, printing a line for a pass, with any warning
# before it, and for a failure what failed. A child, because set -e
# stops a suite at its first failing command only where nothing reads the
# suite's status, as this would have to.
suite() {
  if $verbose; then
    run_suite "$@"
    return
  fi
  local name=${SUITE_NAME:-${1#-}} status=0 started=$SECONDS seconds log count held
  if [[ -z "$1" ]]; then
    [[ -n "$name" ]] || name=go
    shift
  fi
  # Written as the suite runs, so one that's killed leaves what it printed.
  log=out/test-logs/$name.log
  mkdir -p out/test-logs
  : >"$log"
  exec {held}<"$log"
  bash scripts/test.sh -v "$@" >>"$log" 2>&1 || status=$?
  seconds=$((SECONDS - started))
  # The Android e2e's build empties out/, and the log with it: what the
  # suite went on to write comes back through the descriptor held open.
  if [[ ! "$log" -ef "/dev/fd/$held" ]]; then
    mkdir -p out/test-logs
    cat <&"$held" >"$log"
  fi
  exec {held}<&-
  if [[ "$status" -ne 0 ]]; then
    failure "$name" "$log"
    printf '🔴 %s failed (%d s); all it printed: %s\n' "$name" "$seconds" "$log"
    exit "$status"
  fi
  # The release tests' warnings are the publisher's, which they ask for.
  [[ "$name" == release ]] || grep '^🟡' "$log" || :
  count=$(counted "$name" "$log")
  printf '🟢 %s passed (%s%d s)\n' "$name" "${count:+$count, }" "$seconds"
}

# all_at_once runs every suite, side by side where they share nothing, each
# to its own log and its own line, and fails once all have ended if any did.
# First and alone, what the rest stand on: the Android e2e's builds, since
# ./scripts/build.sh empties out/, the other suites' logs with it, and
# rewrites the page every fixture embeds; then -android, whose APKs the e2e
# installs; then the Go suite, whose timed tests want the machine. Then the
# four harnesses at once, each in containers of its own, and beside them,
# one after another, the short suites that load every core.
all_at_once() {
  local each pid failed=0 started=$SECONDS
  local -a pids=()
  SUITE_NAME=builds suite -android-e2e --build-only
  suite -android
  suite ""
  for each in -e2e -den-e2e -flatpak-e2e; do
    suite "$each" &
    pids+=($!)
  done
  suite -android-e2e --no-build &
  pids+=($!)
  (
    status=0
    for each in -lint -js -docs -release; do
      (suite "$each") || status=1
    done
    exit "$status"
  ) &
  pids+=($!)
  for pid in "${pids[@]}"; do
    wait "$pid" || failed=1
  done
  if [[ "$failed" -ne 0 ]]; then
    printf '🔴 -all failed (%d s)\n' "$((SECONDS - started))"
    exit 1
  fi
  printf '🟢 -all passed (%d s)\n' "$((SECONDS - started))"
}

# GitHub Actions gets -v unasked: a job's log is where its failure is read,
# and a job that meets its time limit has printed how far it got.
verbose=false
if [[ "${1:-}" == -v ]]; then
  verbose=true
  shift
fi
[[ "${GITHUB_ACTIONS:-}" != true ]] || verbose=true

# Arguments that open with no mode are the Go suite's packages.
mode=${1:-}
if [[ "$mode" == -* ]]; then
  shift
else
  mode=""
fi

case "$mode" in
  "")
    for each in "$@"; do
      if [[ "$each" == -* ]]; then
        printf "error: the Go suite takes package patterns, not '%s'\n" "$each" >&2
        usage >&2
        exit 2
      fi
    done
    suite "" "$@"
    ;;
  -lint | -js | -docs | -release | -flatpak-e2e | -android | -windows)
    require_no_args "$mode" "$@"
    suite "$mode"
    ;;
  -e2e | -den-e2e | -android-e2e)
    suite "$mode" "$@"
    ;;
  -all)
    require_no_args "-all" "$@"
    if $verbose; then
      for each in "" -lint -js -docs -release -android -e2e -den-e2e -flatpak-e2e -android-e2e; do
        suite "$each"
      done
    else
      all_at_once
    fi
    ;;
  -h|--help)
    require_no_args "$mode" "$@"
    usage
    ;;
  *)
    printf "error: unknown test mode '%s'\n" "$mode" >&2
    usage >&2
    exit 2
    ;;
esac

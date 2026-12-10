#!/usr/bin/env bash
# Works the share spike's app on an emulator in the Android e2e's container,
# dens-android, through its adb. The app is chat.dens.Dens.spike, built from
# this tree with shell.patch and page.patch applied.
#
# Usage: spikes/m27-share/share.sh SERIAL COMMAND [ARGS]
#   push                 the APK and the fixtures (fixtures.sh's, in $FIXTURES) to /root/spike-share
#   media                the fixtures into Downloads, and their MediaStore rows
#   unmedia              the fixtures out of Downloads and MediaStore
#   install              the APK installed fresh
#   start | launch       opened as am start -n does, or as the launcher does
#   log [N]              the spike's log lines (tag DensShare)
#   send TYPE URI [grant]      ACTION_SEND, the Uri in EXTRA_STREAM alone, by -p
#   senddata TYPE URI [grant]  the same with the Uri as the intent's data too
#   text short|long N    ACTION_SEND of text
#   files                the photo and the clip shared from the Files app, by taps
#   act ACTION           a spike action: spike.PROBE, spike.PROBEKEPT, spike.RESTORE,
#                        spike.REVOKE, spike.CLEAR, spike.FINISH
#   tap REGEX            tap what accessibility names REGEX (the hook's buttons: 'ST sync' ...)
#   taps                 each of the hook's openers tapped in turn
#   check LABEL          the shell's probes and the page's reread, logged
#   kill                 the app's process killed behind the others, its task kept;
#                        Android 12's run-as can't signal the app: kill it as root there
#   perms                dumpsys's URI grants to the app
set -euo pipefail
cd "$(dirname "$0")/../.."
S=${1:?usage: share.sh SERIAL COMMAND}
cmd=${2:?usage: share.sh SERIAL COMMAND}
shift 2
APP=chat.dens.Dens.spike
ACT=$APP/chat.dens.shell.PageActivity
a() { incus exec dens-android -- /opt/android/sdk/platform-tools/adb -s "$S" "$@"; }
log() { a logcat -d -v time -s DensShare:I | tail -n "${1:-60}"; }
page() {
  incus file push -q spikes/m27-share/page.mjs scripts/test/android/drive.mjs dens-android/root/spike-share/
  incus exec dens-android --env ANDROID_APP=$APP -- /root/node /root/spike-share/page.mjs "$S" "$@"
}
where() {
  local b
  for _ in 1 2 3 4 5; do
    b=$(a exec-out uiautomator dump /dev/tty 2>/dev/null | grep -oE "(text|content-desc)=\"($1)\"[^>]*bounds=\"\[[0-9]+,[0-9]+\]\[[0-9]+,[0-9]+\]\"" |
      head -n 1 | grep -oE '\[[0-9]+,[0-9]+\]\[[0-9]+,[0-9]+\]' | tr -c '0-9\n' ' ' || :)
    [[ -n "$b" ]] && { echo "$b"; return 0; }
    sleep 1
  done
  return 1
}
tap() {
  local x1 y1 x2 y2
  read -r x1 y1 x2 y2 <<<"$(where "$1")" || { echo "nothing named $1 on screen" >&2; return 1; }
  if [[ ${2:-} == long ]]; then
    a shell input swipe $(((x1 + x2) / 2)) $(((y1 + y2) / 2)) $(((x1 + x2) / 2)) $(((y1 + y2) / 2)) 900
  else
    a shell input tap $(((x1 + x2) / 2)) $(((y1 + y2) / 2))
  fi
}
case $cmd in
  push)
    incus exec dens-android -- mkdir -p /root/spike-share
    incus file push -q out/android-amd64.apk dens-android/root/spike-share/spike-amd64.apk
    incus file push -q "${FIXTURES:?}"/st-photo.jpg "$FIXTURES"/st-clip.mp4 "$FIXTURES"/st-big.mp4 dens-android/root/spike-share/
    ;;
  media)
    for f in st-photo.jpg st-clip.mp4 st-big.mp4; do a push "/root/spike-share/$f" "/sdcard/Download/$f" >/dev/null; done
    sleep 2
    a shell content query --uri content://media/external/file --projection _id:_display_name:mime_type --where "\"_display_name LIKE 'st-%'\""
    ;;
  unmedia)
    a shell rm -f /sdcard/Download/st-photo.jpg /sdcard/Download/st-clip.mp4 /sdcard/Download/st-big.mp4
    a shell content delete --uri content://media/external/file --where "\"_display_name LIKE 'st-%'\""
    ;;
  install)
    a uninstall "$APP" >/dev/null 2>&1 || :
    a install --no-incremental /root/spike-share/spike-amd64.apk
    ;;
  start) a shell am start -n "$ACT" ;;
  launch) a shell am start -a android.intent.action.MAIN -c android.intent.category.LAUNCHER -f 0x10200000 -n "$ACT" ;;
  log) log "${1:-60}" ;;
  send|senddata)
    args=(-a android.intent.action.SEND -t "$1")
    [[ $cmd == senddata ]] && args+=(-d "$2")
    args+=(--eu android.intent.extra.STREAM "$2")
    [[ ${3:-} == grant ]] && args+=(--grant-read-uri-permission)
    a shell am start "${args[@]}" -p "$APP"
    ;;
  text)
    case $1 in
      short) t='héllo & #tag 100% 🎉 a=b+c?d' ;;
      long) t=$(head -c "$2" /dev/zero | tr '\0' 'x') ;;
    esac
    # The device's shell reads the line again: single quotes keep it whole.
    a shell "am start -a android.intent.action.SEND -t text/plain --es android.intent.extra.TEXT '$t' -p $APP"
    ;;
  files)
    a shell am start -a android.intent.action.VIEW -d content://com.android.providers.downloads.documents/root/downloads -t vnd.android.document/root >/dev/null
    sleep 3
    tap 'st-photo.jpg' long
    sleep 1
    tap 'st-clip.mp4'
    sleep 1
    tap 'Share'
    sleep 3
    tap 'Dens[^"]*'
    ;;
  act) a shell am start -n "$ACT" -a "$1" ;;
  tap) tap "$1" ;;
  taps)
    for b in 'ST sync' 'ST await0' 'ST fetch' 'ST await1s' 'ST await4s' 'ST await6s' 'ST emoji'; do
      a logcat -c
      tap "$b" || continue
      case $b in *6s) sleep 9 ;; *4s) sleep 7 ;; *) sleep 4 ;; esac
      echo "== $b"
      log
    done
    ;;
  check)
    a logcat -c
    a shell am start -n "$ACT" -a spike.PROBE >/dev/null 2>&1
    a shell am start -n "$ACT" -a spike.PROBEKEPT >/dev/null 2>&1
    page js '(function(){var b=[].slice.call(document.querySelectorAll("#st-box button")).filter(function(x){return x.textContent==="ST reread"})[0]; if(!b) return "no hook"; b.click(); return window.__st.files.length;})()'
    sleep 3
    echo "== $1"
    log
    ;;
  kill)
    a shell input keyevent KEYCODE_HOME
    sleep 2
    p=$(a shell pidof "$APP" | tr -d '\r')
    a shell run-as "$APP" kill -9 "$p"
    ;;
  perms) a shell dumpsys activity permissions | grep -B2 -A6 "$APP" ;;
  *) sed -n '5,24p' "$0" >&2; exit 2 ;;
esac

#!/usr/bin/env bash
# What names a real app's streams: Chromium and Firefox, headless, each
# playing a page's WebAudio tone, then two <audio> tracks 300 ms apart,
# and pacat; appsound lists every stream with all its properties and its
# client's, and watches the streams come and go. Run as the session's
# user where ./appsound is.
set -uo pipefail
cd "$HOME" || exit
export XDG_RUNTIME_DIR=/run/user/$UID
dir=$(mktemp -d)
trap 'kill "${pids[@]}" 2>/dev/null; wait 2>/dev/null; rm -rf "$dir"' EXIT
pids=()
cat >"$dir/page.html" <<'EOF'
<!doctype html><title>names</title><script>
// A tone by WebAudio for 3 s, then two tracks by <audio>, 300 ms apart.
function wav(freq, secs) {
    const rate = 48000, n = rate * secs, b = new DataView(new ArrayBuffer(44 + 4 * n));
    const s = (o, t) => [...t].forEach((c, i) => b.setUint8(o + i, c.charCodeAt(0)));
    s(0, 'RIFF'); b.setUint32(4, 36 + 4 * n, true); s(8, 'WAVEfmt '); b.setUint32(16, 16, true);
    b.setUint16(20, 1, true); b.setUint16(22, 2, true); b.setUint32(24, rate, true); b.setUint32(28, rate * 4, true);
    b.setUint16(32, 4, true); b.setUint16(34, 16, true); s(36, 'data'); b.setUint32(40, 4 * n, true);
    for (let i = 0; i < n; i++) { const v = Math.round(3277 * Math.sin(2 * Math.PI * freq * i / rate)); b.setInt16(44 + 4 * i, v, true); b.setInt16(46 + 4 * i, v, true); }
    return URL.createObjectURL(new Blob([b.buffer], { type: 'audio/wav' }));
}
const ctx = new AudioContext(); const o = ctx.createOscillator(); const g = ctx.createGain();
g.gain.value = 0.1; o.connect(g).connect(ctx.destination); o.start();
setTimeout(() => { o.stop(); ctx.close(); }, 3000);
const one = new Audio(wav(440, 2)), two = new Audio(wav(550, 2));
setTimeout(() => one.play(), 4000);
one.onended = () => setTimeout(() => two.play(), 300);
</script>
EOF
mkdir -p "$dir/ff"
printf 'user_pref("media.autoplay.default", 0);\nuser_pref("media.autoplay.blocking_policy", 0);\n' >"$dir/ff/user.js"
for browser in chromium firefox; do
    echo "### $browser"
    ./appsound watch -secs 10 &
    watcher=$!
    if [[ $browser == chromium ]]; then
        chromium --headless=new --no-sandbox --autoplay-policy=no-user-gesture-required --user-data-dir="$dir/chromium" "file://$dir/page.html" >/dev/null 2>&1 &
    else
        firefox --headless --profile "$dir/ff" "file://$dir/page.html" >/dev/null 2>&1 &
    fi
    pids+=($!)
    timeout 1.5 tail -f /dev/null
    ./appsound list -props
    wait "$watcher"
    kill "${pids[-1]}" 2>/dev/null
    wait "${pids[-1]}" 2>/dev/null
done
echo "### pacat"
python3 -c 'import sys; sys.stdout.buffer.write(bytes(48000 * 4 * 3))' | pacat --format=s16le --rate=48000 --channels=2 &
pids+=($!)
timeout 0.5 tail -f /dev/null
./appsound list -props

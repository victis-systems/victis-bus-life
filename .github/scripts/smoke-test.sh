#!/usr/bin/env bash
# Installs the debug APK on the emulator (silent), opens it, and checks that
# the web app loads with no internet, then that Back sends the app to the
# background without closing it. Saves a screenshot, the screen's text
# and the log for anyone who wants to look.
set -u
APK="$1"
PKG=$(node -p "require('./android-app/capacitor.config.json').appId")
echo "App ID: $PKG"
OUT=smoke
mkdir -p "$OUT"
fail() { echo "::error::$1"; adb logcat -d > "$OUT/logcat.txt" 2>/dev/null || true; exit 1; }

# A slow emulator sometimes shows "Pixel Launcher isn't responding" over
# everything. Hide those dialogs, and tap Wait if one still shows.
adb shell settings put global hide_error_dialogs 1 || true
dismiss_anr() {
  grep -qE "isn('|&apos;)t responding" "$OUT/ui.xml" 2>/dev/null || return 1
  local b
  b=$(grep -o 'text="Wait"[^>]*bounds="\[[0-9]*,[0-9]*\]\[[0-9]*,[0-9]*\]"' "$OUT/ui.xml" | grep -o '\[[0-9]*,[0-9]*\]\[[0-9]*,[0-9]*\]' | head -1)
  if [ -n "$b" ]; then
    set -- $(echo "$b" | tr '[],' '   ')
    adb shell input tap $(( ($1 + $3) / 2 )) $(( ($2 + $4) / 2 ))
  else
    adb shell input keyevent KEYCODE_BACK
  fi
  echo "Dismissed a system 'isn't responding' dialog."
  sleep 2
  adb shell am start -n "$PKG/.MainActivity" >/dev/null 2>&1 || true
  return 0
}

adb install -r "$APK" || fail "install failed"
adb logcat -c
adb shell am start -W -n "$PKG/.MainActivity" || fail "could not start the app"

# Give the page time to start (the emulator is slow), then read the screen.
ok=0
for i in $(seq 1 18); do
  sleep 5
  adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1 || continue
  adb pull /sdcard/ui.xml "$OUT/ui.xml" >/dev/null 2>&1 || continue
  dismiss_anr && continue
  texts=$(grep -o 'text="[^"]\+"' "$OUT/ui.xml" | wc -l)
  if ! grep -q 'Opening Bus Life' "$OUT/ui.xml" && [ "$texts" -ge 5 ]; then ok=1; break; fi
done
adb exec-out screencap -p > "$OUT/screen.png" || true
adb logcat -d > "$OUT/logcat.txt"

echo "Text on screen:"
grep -o 'text="[^"]\+"' "$OUT/ui.xml" | head -40 || true

grep -qi 'Webpage not available\|net::ERR_' "$OUT/ui.xml" && fail "the WebView showed an error page"
grep -q 'App start failed' "$OUT/logcat.txt" && fail "the page logged 'App start failed'"
[ "$ok" = 1 ] || fail "the app did not finish loading (still on the loading screen or blank)"

# Back at the top level should background the app, not kill it.
adb shell input keyevent KEYCODE_BACK
sleep 3
adb shell pidof "$PKG" >/dev/null || fail "Back closed the app instead of sending it to the background"
echo "Smoke test passed."

#!/usr/bin/env bash
# Tries to break Bus Life on the emulator, silent, after smoke-test.sh.
# It drives the app the way a person would, by tapping words on the screen:
#   1. downloads a small real timetable (Charm City Circulator, Baltimore)
#   2. closes the app, turns the network off and checks the stops still show
#   3. turns the screen sideways and back a few times
#   4. downloads a big timetable (MTA Maryland local bus, about 6 MB)
#   5. taps "Update the list now" and checks the agency list updates
#   6. throws 3,000 random taps, swipes and key presses at it (monkey)
# After every step it checks the app is still running and logged no crash.
# Screenshots and the screen's text for each step go in smoke/ for review.
set -u
PKG=$(node -p "require('./android-app/capacitor.config.json').appId")
OUT=smoke
mkdir -p "$OUT"
STEP=0

fail() {
  echo "::error::$1"
  echo "Screen at the failure (class | text | hint | id | bounds):"
  dump && grep -o '<node [^>]*>' "$OUT/ui.xml" | sed -E 's/.*text="([^"]*)".*resource-id="([^"]*)".*class="([^"]*)".*bounds="([^"]*)".*/\3 | \1 | \2 | \4/' | grep -v '^android.view.View |  | ' | head -60
  adb exec-out screencap -p > "$OUT/fail.png" 2>/dev/null || true
  adb logcat -d > "$OUT/logcat-break.txt" 2>/dev/null || true
  exit 1
}

dump() {
  adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1 || return 1
  adb pull /sdcard/ui.xml "$OUT/ui.xml" >/dev/null 2>&1 || return 1
}

shot() {
  STEP=$((STEP + 1))
  adb exec-out screencap -p > "$OUT/break-$STEP-$1.png" 2>/dev/null || true
  dump && cp "$OUT/ui.xml" "$OUT/break-$STEP-$1.xml"
  echo "--- screen after: $1"
  grep -o 'text="[^"]\+"' "$OUT/ui.xml" | head -25 || true
}

# The app must still be running, and nothing may have crashed or hung.
alive() {
  adb shell pidof "$PKG" >/dev/null || fail "Bus Life is no longer running after: $1"
  if adb logcat -d -b crash 2>/dev/null | grep -q "$PKG"; then
    adb logcat -d -b crash > "$OUT/crash.txt"
    fail "Bus Life crashed during: $1 (see crash.txt)"
  fi
  adb logcat -d | grep -q "ANR in $PKG" && fail "Bus Life stopped responding during: $1"
  adb logcat -d | grep -q 'App start failed' && fail "the page logged 'App start failed' during: $1"
  echo "OK: $1"
}

# A node is tappable only if it has a real size on screen (the WebView
# reports things scrolled out of view as [0,0][0,0] or upside down).
# The bottom tab bar covers the lower part of the screen, so other things must sit above it.
# The limit was 505 px on a 640 px tall screen; it scales with the real screen, so a tall phone works too.
LOW_OK=0
SCREEN_H=$(adb shell wm size 2>/dev/null | tr -d '\r' | sed -n 's/.*x\([0-9]*\)$/\1/p' | tail -1)
LOW_LIMIT=$(( ${SCREEN_H:-640} * 505 / 640 ))
on_screen() {
  [ "$3" -gt "$1" ] && [ "$4" -gt "$2" ] && [ "$2" -ge 24 ] || return 1
  [ "$LOW_OK" = 1 ] || [ $(( ($2 + $4) / 2 )) -lt "$LOW_LIMIT" ]
}
scroll_down() { adb shell input swipe 160 450 160 150 400; sleep 2; }

# Taps the first thing on screen whose text or description contains $1.
tap_text() {
  local want="$1" b
  for i in $(seq 1 "${2:-12}"); do
    if dump; then
      b=$(grep -o "<node [^>]*\(text\|content-desc\|hint\)=\"[^\"]*$want[^\"]*\"[^>]*>" "$OUT/ui.xml" \
          | grep -o 'bounds="\[[0-9]*,[0-9]*\]\[[0-9]*,[0-9]*\]"' | head -1 | grep -o '[0-9]\+' | tr '\n' ' ')
      if [ -n "$b" ] && ! on_screen $b; then scroll_down; b=""; fi
      if [ -n "$b" ]; then
        set -- $b
        adb shell input tap $(( ($1 + $3) / 2 )) $(( ($2 + $4) / 2 ))
        sleep 2
        return 0
      fi
    fi
    sleep 5
  done
  return 1
}

# Taps the first text box on screen (a WebView search field).
tap_field() {
  local b
  for i in $(seq 1 6); do
    if dump; then
      b=$(grep -o '<node [^>]*class="android.widget.EditText"[^>]*>' "$OUT/ui.xml" \
          | grep -o 'bounds="\[[0-9]*,[0-9]*\]\[[0-9]*,[0-9]*\]"' | head -1 | grep -o '[0-9]\+' | tr '\n' ' ')
      if [ -n "$b" ]; then
        set -- $b
        adb shell input tap $(( ($1 + $3) / 2 )) $(( ($2 + $4) / 2 ))
        sleep 2
        return 0
      fi
    fi
    sleep 5
  done
  return 1
}

# Taps the first thing whose text is exactly $1. Used for buttons on sheets,
# which slide up over the tab bar, so low taps are fine here.
tap_exact() {
  local want="$1" b old=$LOW_OK
  LOW_OK=1; _tap_exact "$@"; local r=$?; LOW_OK=$old; return $r
}
_tap_exact() {
  local want="$1" b
  for i in $(seq 1 "${2:-12}"); do
    if dump; then
      b=$(grep -o "<node [^>]*text=\"$want\"[^>]*>" "$OUT/ui.xml" \
          | grep -o 'bounds="\[[0-9]*,[0-9]*\]\[[0-9]*,[0-9]*\]"' | tail -1 | grep -o '[0-9]\+' | tr '\n' ' ')
      if [ -n "$b" ] && ! on_screen $b; then scroll_down; b=""; fi
      if [ -n "$b" ]; then
        set -- $b
        adb shell input tap $(( ($1 + $3) / 2 )) $(( ($2 + $4) / 2 ))
        sleep 2
        return 0
      fi
    fi
    sleep 5
  done
  return 1
}

tab_more() { tap_exact "More" 2 || tap_exact "☰More" 2 || { LOW_OK=1; tap_text "More" 4; local r=$?; LOW_OK=0; return $r; }; }

list_line() { grep -o 'text="[0-9,]* agencies[^"]*"' "$OUT/ui.xml" | head -1; }

# Waits until text containing $1 shows on screen.
wait_text() {
  for i in $(seq 1 "${2:-24}"); do
    sleep 5
    dump && grep -q "$1" "$OUT/ui.xml" && return 0
  done
  return 1
}

net() {
  adb shell svc wifi "$1" >/dev/null 2>&1 || true
  adb shell svc data "$1" >/dev/null 2>&1 || true
  sleep 3
}

restart() {
  adb shell am force-stop "$PKG"
  sleep 1
  adb shell am start -W -n "$PKG/.MainActivity" >/dev/null || fail "could not start the app again"
  sleep 8
}

# Search the agency list and download the timetable of the first match.
get_feed() {
  local query="$1" pick="$2" done_text="$3"
  tap_text "Find my bus system" 3 || tap_text "Add another city" 3 || {
    tab_more; tap_text "Add another city" || fail "couldn't find the button to add a timetable"; }
  # Focus the search box (its hint text shows when it is empty).
  tap_field || tap_text "For example" 2 || fail "couldn't find the agency search box"
  adb shell input text "$query"
  sleep 3
  # Close the keyboard so the results aren't hidden behind it.
  # (Tapping the page title takes focus off the search box.)
  tap_exact "Get a timetable" 2 || true
  shot "search-${query//%s/-}"
  tap_text "$pick" || fail "the search for '$query' didn't show '$pick'"
  shot "confirm-${query//%s/-}"
  tap_exact "Download" || fail "no Download button for $pick"
  # While it works, a sheet titled "Getting your timetable" shows.
  local gone=0
  for i in $(seq 1 72); do
    sleep 5
    dump || continue
    if grep -q "download the file itself" "$OUT/ui.xml"; then
      shot "browser-fallback-${query//%s/-}"; fail "Bus Life couldn't download $pick itself and fell back to the browser"
    fi
    grep -q "That didn&apos;t work\|That didn't work" "$OUT/ui.xml" && { shot "import-failed-${query//%s/-}"; fail "loading the $pick timetable failed (see the screen above)"; }
    grep -q "Getting your timetable" "$OUT/ui.xml" || { gone=1; break; }
  done
  [ "$gone" = 1 ] || { shot "stuck-${query//%s/-}"; fail "the $pick timetable didn't finish loading in 6 minutes"; }
  wait_text "$done_text" 6 || { shot "stuck-${query//%s/-}"; fail "the $pick timetable didn't load (see the screen above)"; }
  shot "loaded-${query//%s/-}"
}

adb logcat -c
adb logcat -b crash -c 2>/dev/null || true
net enable
restart
alive "opening the app"

echo "== 1. Download a small real timetable"
get_feed "Charm" "Charm City Circulator" "My stops\|Stops\|Search stops"
alive "downloading the Charm City Circulator timetable"

echo "== 2. Offline: close the app, turn the network off, open it again"
net disable
restart
wait_text "My stops" 12 || fail "with no network the saved timetable didn't show after a restart"
shot "offline-restart"
alive "opening offline with the saved timetable"

echo "== 3. Turn the screen sideways and back"
adb shell settings put system accelerometer_rotation 0
for r in 1 0 3 0 1 0; do adb shell settings put system user_rotation $r; sleep 2; done
shot "after-rotation"
alive "turning the screen"

echo "== 4. Download a big timetable"
net enable
tab_more || fail "couldn't open More"
get_feed "Maryland%sTransit%sLocal%sBus" "Maryland Transit Administration" "My stops\|Stops\|Search stops"
alive "downloading the 6 MB MTA local bus timetable"

echo "== 5. Update the agency list on the phone"
tab_more || fail "couldn't open More"
tap_text "Update the list now" || fail "no 'Update the list now' button on More"
dump; BEFORE=$(list_line); echo "Before: $BEFORE"
shot "update-list-sheet"
tap_exact "Update the list" || fail "no button to start the list update"
for i in $(seq 1 60); do
  sleep 5; dump || continue
  grep -qi "kept the list it has\|Couldn" "$OUT/ui.xml" && { shot "update-list-failed"; fail "the agency list update failed (see the screenshot)"; }
  grep -q "Downloading\|Reading\|Building\|Update the list?" "$OUT/ui.xml" || break
done
shot "update-list-done"
AFTER=$(list_line); echo "After: $AFTER"
[ -n "$AFTER" ] || fail "the More screen didn't show the agency list after the update"
N=$(echo "$AFTER" | grep -o '^text="[0-9,]*' | tr -dc 0-9)
[ "${N:-0}" -ge 500 ] || fail "the updated list has too few agencies ($AFTER)"
[ "$AFTER" != "$BEFORE" ] || echo "Note: the list line didn't change (the built-in list may already be today's)."
alive "updating the agency list"

echo "== 6. Random taps, swipes and keys (monkey)"
net disable
adb shell monkey -p "$PKG" --throttle 60 --pct-syskeys 5 --pct-appswitch 2 -s 7 -v 3000 > "$OUT/monkey.txt" 2>&1 || true
tail -5 "$OUT/monkey.txt"
grep -q "// CRASH: $PKG" "$OUT/monkey.txt" && fail "Bus Life crashed under random taps (see monkey.txt)"
grep -q "// NOT RESPONDING: $PKG" "$OUT/monkey.txt" && fail "Bus Life stopped responding under random taps"
adb shell am start -W -n "$PKG/.MainActivity" >/dev/null
sleep 5
shot "after-monkey"
alive "3,000 random taps"

net enable
adb logcat -d > "$OUT/logcat-break.txt"
echo "Break test passed: no crash, works offline, big timetable and list update OK."

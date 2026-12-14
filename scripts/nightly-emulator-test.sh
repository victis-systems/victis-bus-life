#!/usr/bin/env bash
# Bus Life on the PC's nightly emulator run (Z:\Workshop\VictisApps\_nightly-emulator, 10 PM, silent).
# Runs the same two checks as the GitHub workflow, in order, against the APK given:
#   .github/scripts/smoke-test.sh  (opens with no internet, Back keeps it running)
#   .github/scripts/break-test.sh  (two real timetables, offline restart, rotation, Update the list now, 3,000 monkey taps)
# The nightly runner reads lines starting with PASS or FAIL. Every screenshot, screen dump and log from smoke/
# is copied to the folder given second, pass or fail.
#
#   bash scripts/nightly-emulator-test.sh <apk> <folder for screenshots and logs> [expected versionName]
# Also checks the installed versionName (default: the one in android-app/android/app/build.gradle).
set -u
APK="$1"
SHOTS="${2:-}"
WANT="${3:-}"
cd "$(dirname "$0")/.." || { echo "FAIL could not find the Bus Life folder"; exit 1; }
# With no third argument, expect the versionName in this folder's build.gradle.
[ -n "$WANT" ] || WANT=$(grep -m1 -o 'versionName "[^"]*"' android-app/android/app/build.gradle | cut -d'"' -f2)

# Keep any earlier smoke/ output instead of mixing it with tonight's (archived/ is ignored by git).
if [ -d smoke ]; then
  mkdir -p archived
  mv smoke "archived/smoke-before-$(date +%Y%m%d-%H%M%S)"
fi

copy_out() {
  if [ -n "$SHOTS" ] && [ -d smoke ]; then mkdir -p "$SHOTS" && cp -r smoke/. "$SHOTS/"; fi
}

[ -f "$APK" ] || { echo "FAIL the APK is missing: $APK"; exit 1; }

echo "== smoke-test.sh"
if bash .github/scripts/smoke-test.sh "$APK"; then
  echo "PASS smoke test: opens with no internet, Back sends it to the background"
else
  echo "FAIL smoke test (see the lines above)"; copy_out; exit 1
fi

PKG=$(node -p "require('./android-app/capacitor.config.json').appId")
GOT=$(adb shell dumpsys package "$PKG" | tr -d '\r' | grep -m1 -o 'versionName=[^ ]*' | cut -d= -f2)
if [ -n "$WANT" ]; then
  if [ "$GOT" = "$WANT" ]; then echo "PASS installed version is $GOT"; else echo "FAIL installed version is '$GOT', expected $WANT"; copy_out; exit 1; fi
fi

echo "== break-test.sh"
if bash .github/scripts/break-test.sh; then
  echo "PASS break test: every step ran, the app kept running, no crash and no freeze"
else
  echo "FAIL break test (see the lines above)"; copy_out; exit 1
fi
copy_out

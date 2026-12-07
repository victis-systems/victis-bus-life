# Building Bus Life

The Android app lives in `android-app/`. It wraps the web app (`index.html`, `js/`, `vendor/`, `catalog.json`) with
[Capacitor](https://capacitorjs.com) 8. Each build copies the web app into the Android project unchanged, plus a small
glue script (`android-app/web-extra/victis-android.js`) for the Back button.

| | |
| --- | --- |
| App ID (package name) | `systems.victis.buslife` (permanent once published) |
| Target and compile SDK | Android 16 (API 36) |
| Minimum Android version | 7.0 (API 24) |
| Permissions | Internet, used only when the person taps Download, "Update the list now" or Send on Report a bug (no background use; a report written offline goes when the phone is back online); location for the optional "Stops near me". Plain http is not allowed. |

## What you need

- Node.js 22 or newer
- JDK 21
- Android Studio, or the Android SDK command-line tools with API 36 installed

## Build a debug APK

```
cd android-app
npm install
npm run sync
cd android
./gradlew assembleDebug
```

On Windows, type `gradlew.bat` instead of `./gradlew`. The APK is at
`android-app/android/app/build/outputs/apk/debug/app-debug.apk`. Run `npm run sync` again whenever the web files change.
Commit `android-app/package-lock.json` after the first `npm install`.

## Test it

```
npm install
npm test
```

On an emulator, silent: start it with `-noaudio`, install the APK, then load a timetable file (copy a GTFS .zip to the
emulator's Downloads with `adb push some-gtfs.zip /sdcard/Download/`) with "Choose a timetable file". Check: the stop
search, the next buses, Full day, a trip, My stops, the Routes tab, and that Back closes pop-ups, goes back a screen,
returns to Stops, then sends the app to the background.

## Computer version

Open `index.html` from any web server (`npx serve .` or the hosted site); it needs no build. `node scripts/build-site.mjs`
gathers exactly the files `sw.js` caches into `dist/` for hosting (`wrangler.toml`, not deployed until it's public).

## Icons

`node scripts/make-icons.mjs` draws the bus icon (web icons, F-Droid icon and feature graphic, Android launcher PNGs)
with no image libraries. The adaptive icon's vector is in
`android-app/android/app/src/main/res/drawable/ic_launcher_foreground.xml`; keep the two the same.

## Agency list

`node scripts/make-catalog.mjs /path/to/mobility-database-catalogs` rebuilds `catalog.json` from a clone of
https://github.com/MobilityData/mobility-database-catalogs (Apache-2.0). It keeps only active feeds with a direct
agency download address and no sign-up, and drops Google-hosted mirrors.

Every Sunday, before the weekly push, run `npm run update-catalog`. It clones that repo into a temporary folder,
rebuilds `catalog.json` and removes the folder (needs git). It leaves `catalog.json` alone if the new list has fewer
than 500 agencies. People can also tap "Update the list now" in More to build the newest list on their phone; the
rules for both are in `js/catalog.js`.

## F-Droid listing

F-Droid reads the listing from `fastlane/metadata/android/en-US/`. Each release needs a `changelogs/<versionCode>.txt`
and a git tag such as `v1.0.0`. The app only downloads open timetable files from transit agencies and the agency list
from GitHub, when the person taps. The one Victis server it talks to is the bug intake (`bugs.victis.systems`, private code), only for a report the person sends, so the listing has a NON-FREE NETWORK SERVICES section and the F-Droid metadata needs `AntiFeatures: NonFreeNet`. Nothing in `fastlane/` ships in the app.

## Don't change these later

- The app ID.
- `server.hostname` (`localhost`) and `server.androidScheme` (`https`) in `android-app/capacitor.config.json`. Saved
  timetables and stops belong to that address.

## Release signing

Signing is yours to do. Never commit a keystore or its passwords (`*.jks`, `*.keystore`, `keystore.properties` are
ignored). Raise `versionCode` and `versionName` in `android-app/android/app/build.gradle` before each release.

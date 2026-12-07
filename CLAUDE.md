# Bus Life

Bus Life is a free Victis Life app: load a city's GTFS timetable once, then see the next bus and the full day's times
at any stop with no signal. It runs on Android (Capacitor) and in a computer's browser from the same files.

## How it's built

- `index.html`: the page and all CSS. `js/app.js`: the screens. No build step, readable ES modules.
- `js/zip.js` + `vendor/fflate.js` (fflate 0.8.3, MIT): open the .zip. `js/csv.js`: streaming CSV.
- `js/gtfs.js`: turns a GTFS zip into a compact feed of typed arrays (per-stop departure boards sorted by time, per-trip
  stop lists, service calendars). Handles times past 24:00, calendar_dates, stations with platforms, untimed stops
  (spaced evenly), frequencies.txt (written out in full), no-pickup and last stops (left off boards).
- `js/schedule.js`: questions about a feed (next departures, day timetable, search, near me) in the agency's time zone.
- `js/store.js`: feeds in IndexedDB (`busLife`), settings in localStorage (`busLife.v1`).
- `js/import-worker.js`: imports in a Web Worker; falls back to the page if workers fail.
- `catalog.json`: the offline "find your city" list, made by `scripts/make-catalog.mjs` (or `npm run update-catalog`)
  from MobilityData's mobility-database-catalogs (Apache-2.0). Only agency download addresses; never Google-hosted
  mirrors. `js/catalog.js` holds the rules, shared with the in-app "Update the list now".
- `android-app/android/.../DownloadPlugin.java`: the downloader the page calls only after a tap (https only).

## Rules

- **Offline by default, online only on a tap** (Derek, 12-06). Everything is on the device and nothing runs in the
  background. The app goes online only when the person taps Download on a timetable (agency's own site, via the
  VictisDownload plugin on Android or fetch() in a browser; "Use my browser instead" and a fallback browser-download
  sheet are always there) or "Update the list now" in More (builds the agency list on the phone from MobilityData's
  GitHub zip, rules in `js/catalog.js`). The second thing it connects for is Report a bug in More (also on the first screen while no timetable is loaded)
  (`js/victis-report-bug.js`, an unchanged copy of `_kits/report-bug/web/`): Report a bug sends the person's words, the app version and the Android version to the Victis bug intake (`bugs.victis.systems`), only when they tap Send. A report written with no connection waits on the phone and goes when it's back online. Plain http is not allowed in the
  Android app.
- **The agency list is refreshed every Sunday.** Run `npm run update-catalog` before the Sunday push; it rebuilds
  `catalog.json` from MobilityData and refuses a list with fewer than 500 agencies. The app tells people this and
  links to github.com/MobilityData/mobility-database-catalogs.
- **Offline first.** After a timetable is loaded, everything works with no connection.
- **No Google at all**, no analytics, ad SDKs or trackers, no outside fonts, no maps. The only exception is plain
  YouTube links (Help videos in More).
- **No trip planning, maps or live tracking.** Keep it to stops, next buses and timetables. Big buttons, plain words.
- **Apache-2.0, permissive dependencies only.** No GPL, LGPL or AGPL code or libraries.
- **Secrets never go in the repo.** Check staged files before every commit.
- **Built for F-Droid.** Follow `.github/fdroid/F-DROID.md` (master in the victis-systems repo).
- **Never name the developer's past employer** anywhere a user can see it.
- **Repo stays private until after February.**

## Tests

`npm install`, then `npm test`: core tests (fixture feed with every tricky case), crash tests (damaged and cut-off
zips must give a plain message, never an exception), screen tests in jsdom with fake-indexeddb, and the Report a bug browser test (headless Edge with Playwright from
`LegacyLife/node_modules`; skipped where those aren't there). Tests fake the bug intake; never send a test report to the
real one. Set
`BUS_LIFE_FEEDS=/folder/of/zips` to also load real timetables.

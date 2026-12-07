# Bus Life

Bus timetables that work with no signal. Load your city's GTFS timetable once, then see the next bus at your stop and
the full day's times, all offline. Free, no account, no tracking, no Google. A Victis Life app.

- Android app: `android-app/` (Capacitor 8). Offline by default; it goes online only when you tap to download or send a bug report. See [BUILD.md](BUILD.md).
- Agency list: refreshed every Sunday with `npm run update-catalog` (from MobilityData's mobility-database-catalogs).
- Computer version: the same files in a browser (`index.html`), hosted as a web app once it's public.
- Tests: `npm install && npm test`.
- Privacy: [PRIVACY.md](PRIVACY.md).

Licensed under the Apache License 2.0. See [LICENSE](LICENSE) and [NOTICE](NOTICE).

Note: website only.

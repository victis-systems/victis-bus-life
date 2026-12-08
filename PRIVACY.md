# Bus Life Privacy Policy

Last updated: December 8, 2026

Bus Life is a free app from Victis. The short version: nothing about you leaves your device, and the app only goes online
when you tap to download something or to send a bug report.

## What the app keeps

- The timetables you load (published by transit agencies)
- Your saved stops, the stops you looked at recently, and your settings

All of this is stored only on your device, inside the app's own storage. It isn't sent to Victis or anyone else.
Removing a timetable in More, or uninstalling the app, deletes it.

Delete protection: an optional PIN before anything is deleted, and Recently deleted keeps what you delete for 30 days, on this device only. Both are under More. The PIN is kept only as a scrambled check value (PBKDF2), never as the PIN itself, and after 5 wrong tries in a row there's a short wait before the next try. If you forget it, "Forgot the PIN?" turns it off by itself after 24 hours. Recently deleted never goes in a backup file, everything in it is deleted after 30 days, and "Empty now" deletes it right away. A removed timetable stays set aside on your device while it's in Recently deleted, then it's deleted for good.

## Internet

Bus Life works offline and never goes online by itself: no background syncing, no checking in. It connects only when
you tap one of these:

- **Send** on Report a bug in More: Report a bug sends your words, the app version and the Android version to the
  Victis bug intake (`bugs.victis.systems`), only when you tap Send. A report written with no connection waits on
  the phone and goes when it's back online. The screen shows exactly what is sent first. No name, email, location,
  stops or anything else goes with it. The intake removes email addresses, links and long numbers from the words,
  doesn't keep who sent it, and passes the report on to the people who fix the app.
- **Download** on a timetable: Bus Life gets the file straight from that transit agency's website. You can also choose
  "Use my browser instead", and your browser downloads it.
- **Update the list now** in More: Bus Life downloads the newest list of transit agencies from MobilityData's
  Mobility Database page on GitHub (github.com/MobilityData/mobility-database-catalogs) and builds it on your device.
  The same list is refreshed every Sunday and comes with Bus Life's updates, so you never have to tap this.

Those websites see an ordinary download, as with any website you visit. Nothing about you is added to the request,
and no Victis server is involved. The only Victis server Bus Life ever talks to is the bug intake, and only for a
report you sent.

## Location

"Stops near me" is optional. Only when you tap it, Bus Life asks for your location once to sort stops by distance. The
location is used on your device and never sent or kept. You can choose approximate location.

## What we don't do

- No account or sign-in.
- No ads.
- No analytics, tracking or crash-reporting tools.
- No Google services.
- No selling or sharing of your information.

## Contact

Questions about this policy? Email victis.systems@gmail.com.

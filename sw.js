// Keeps Bus Life's own files on the device so the web version opens with no
// connection. Timetables live in IndexedDB, not here. Only this site's files
// are cached; downloads from transit agencies are never cached or touched.
const CACHE = "victis-bus-life-20261214_1";
const SHELL = ["./", "index.html", "manifest.json", "icon-192.png", "icon-512.png", "icon-maskable-512.png",
  "js/app.js", "js/victis-report-bug.js", "js/victis-delete-guard.js", "js/catalog.js", "js/schedule.js", "js/store.js", "js/gtfs.js", "js/csv.js", "js/zip.js", "js/import-worker.js",
  "vendor/fflate.js", "catalog.json", "fonts/Inter-Regular.woff2", "fonts/Inter-SemiBold.woff2", "fonts/Inter-Bold.woff2"];
const PATHS = SHELL.filter((f) => f !== "./" && f !== "index.html");

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) =>
      Promise.all(SHELL.map((url) => cache.add(new Request(url, { cache: "reload" })).catch(() => {})))
    ).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k.startsWith("victis-bus-life-") && k !== CACHE).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

const base = new URL("./", self.location).pathname;

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  const isPage = req.mode === "navigate" || url.pathname === base || url.pathname.endsWith("/index.html");
  if (isPage) {
    event.respondWith(
      fetch(req).then((res) => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((cache) => cache.put("index.html", copy));
        }
        return res;
      }).catch(() => caches.match("index.html").then((hit) => hit || caches.match("./")))
    );
    return;
  }

  const path = url.pathname.startsWith(base) ? url.pathname.slice(base.length) : "";
  if (!PATHS.includes(path)) return;
  // Network first, so an update shows up; the kept copy when offline.
  event.respondWith(
    fetch(req).then((res) => {
      if (res && res.ok) {
        const copy = res.clone();
        caches.open(CACHE).then((cache) => cache.put(path, copy));
      }
      return res;
    }).catch(() => caches.match(path))
  );
});

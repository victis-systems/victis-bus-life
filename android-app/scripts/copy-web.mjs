// Copies the web app into www/ for the Android build.
//
// The repo's index.html is the source of truth and is never edited here. The
// copy in www/ gets one extra <script> tag (victis-android.js) right after the
// viewport tag. sw.js is left out on purpose: inside the app the page is
// already local, and a service worker cache could keep serving an old version
// after an update.
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const appDir = resolve(here, "..");
const repoDir = resolve(appDir, "..");
const www = join(appDir, "www");

// Everything the page loads. Folders are copied whole.
const files = ["index.html", "manifest.json", "icon-192.png", "icon-512.png", "icon-maskable-512.png", "catalog.json", "js", "vendor", "fonts"]; // fonts/: the bundled Inter (no Google fonts, Derek 2026-12-07)

function fail(msg) {
  console.error("copy-web: " + msg);
  process.exit(1);
}

rmSync(www, { recursive: true, force: true });
mkdirSync(www, { recursive: true });
for (const f of files) {
  const src = join(repoDir, f);
  if (!existsSync(src)) fail(`missing ${f} in the repo`);
  cpSync(src, join(www, f), { recursive: true });
}

const indexPath = join(www, "index.html");
let html = readFileSync(indexPath, "utf8");
if (/<(script|link)[^>]+(src|href)=["']https?:/i.test(html)) fail("index.html loads something from the internet; the app must work offline");
const vp = html.match(/<meta\s+name=["']viewport["'][^>]*>/i);
if (!vp) fail("no <meta name=\"viewport\"> tag found in index.html");
const at = vp.index + vp[0].length;
html = html.slice(0, at) + '\n  <script src="/victis-android.js"></script>' + html.slice(at);
writeFileSync(indexPath, html);
cpSync(join(appDir, "web-extra", "victis-android.js"), join(www, "victis-android.js"));

console.log("copy-web: copied the web app into www/");

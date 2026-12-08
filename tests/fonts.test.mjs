// Inter is the app's font, shipped inside the app (fonts/), so the phone's own font (Google's Roboto on Android) isn't
// used and no font is fetched from outside. Derek, 2026-12-07: "Bundle a non-Google font", then "Inter in all apps".
// Checked in a real browser: headless Edge, muted, at phone width, driven by Playwright (borrowed from
// LegacyLife/node_modules; skipped where it isn't there). Every request off this computer is blocked and fails the test.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const EDGE = "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe";
const PW = "Z:/Workshop/VictisApps/LegacyLife/node_modules/playwright";
let chromium = null;
try { if (fs.existsSync(EDGE)) ({ chromium } = createRequire(import.meta.url)(PW)); } catch (e) { /* skipped below */ }

const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".json": "application/json", ".png": "image/png", ".woff2": "font/woff2" };
function serve() {
  const server = http.createServer((req, res) => {
    let p = decodeURIComponent(new URL(req.url, "http://localhost").pathname);
    if (p === "/") p = "/index.html";
    const file = path.normalize(path.join(ROOT, p));
    if (!file.startsWith(ROOT) || file.includes(path.sep + "node_modules" + path.sep) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { "content-type": TYPES[path.extname(file)] || "application/octet-stream", "cache-control": "no-store" });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise((r) => server.listen(0, "127.0.0.1", () => r(server)));
}

const startsWithInter = /^"?Inter"?\s*,/;

test("text is drawn in Inter, loaded from the app's own fonts/ folder, and nothing leaves the phone", { skip: !chromium && "needs Edge and LegacyLife/node_modules/playwright", timeout: 90000 }, async () => {
  const server = await serve();
  const origin = "http://127.0.0.1:" + server.address().port;
  const browser = await chromium.launch({ executablePath: EDGE, headless: true, args: ["--mute-audio"] });
  try {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });
    const blocked = [], errors = [], requests = [];
    await ctx.route("**/*", (route) => {
      const url = route.request().url();
      if (url.startsWith(origin) || url.startsWith("data:") || url.startsWith("blob:")) return route.continue();
      blocked.push(url);
      return route.abort("blockedbyclient");
    });
    const page = await ctx.newPage();
    page.on("request", (r) => requests.push(r.url()));
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
    page.on("dialog", (d) => d.accept());
    await page.goto(origin + "/index.html");
    await page.waitForLoadState("load");
    await page.evaluate(() => document.fonts.ready);

    assert.equal(await page.evaluate(() => document.fonts.check("400 16px Inter")), true, "Inter 400 is ready");
    const loaded = await page.evaluate(() => [...document.fonts].filter((f) => f.family.replace(/"/g, "") === "Inter" && f.status === "loaded").map((f) => f.weight));
    assert.ok(loaded.includes("400"), "Inter 400 loaded, got " + JSON.stringify(loaded));
    assert.match(await page.evaluate(() => getComputedStyle(document.body).fontFamily), startsWithInter);

    // The Report a bug sheet (the shared kit) is in Inter too. It can open once the app has started.
    await page.waitForFunction(() => window.__busLife && !/Opening Bus Life/.test(document.body.textContent));
    await page.evaluate(() => window.VictisReportBug.open());
    await page.locator(".vrb").waitFor();
    assert.match(await page.locator(".vrb").evaluate((el) => getComputedStyle(el).fontFamily), startsWithInter);
    await page.keyboard.press("Escape");
    assert.equal(await page.locator(".vrb").count(), 0, "Escape closes it");

    const fonts = requests.filter((u) => /\.(woff2?|ttf|otf)(\?|$)/i.test(u));
    assert.ok(fonts.length > 0, "the font files are asked for");
    for (const u of fonts) assert.match(u, new RegExp("^" + origin.replace(/[.]/g, "\\.") + "/fonts/Inter-[A-Za-z]+\\.woff2$"));
    assert.deepStrictEqual(requests.filter((u) => !u.startsWith(origin + "/") && !/^(data|blob):/.test(u)), [], "nothing off this computer");
    assert.deepStrictEqual(blocked, [], "no requests blocked");
    assert.deepStrictEqual(errors, [], "no page errors");
  } finally {
    await browser.close();
    server.close();
  }
});

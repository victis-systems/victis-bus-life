// Report a bug in a real browser: headless Edge, muted, at phone width, driven by
// Playwright (borrowed from LegacyLife/node_modules; skipped where it isn't there).
// The Victis bug intake is faked: nothing in this test reaches bugs.victis.systems,
// and every other request off this computer is blocked and fails the test.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { dirname, extname, join, normalize, sep } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PW = 'Z:/Workshop/VictisApps/LegacyLife/node_modules/playwright';
let chromium = null;
try { if (existsSync(EDGE)) ({ chromium } = createRequire(import.meta.url)(PW)); } catch { /* skipped below */ }

const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png' };
function serve() {
  const server = createServer((req, res) => {
    let p = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    if (p === '/') p = '/index.html';
    const file = normalize(join(root, p));
    if (!file.startsWith(root) || file.includes(`${sep}node_modules${sep}`) || !existsSync(file) || statSync(file).isDirectory()) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'content-type': types[extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' });
    createReadStream(file).pipe(res);
  });
  return new Promise((r) => server.listen(0, '127.0.0.1', () => r(server)));
}

test('Report a bug: sends only on Send, waits when offline, goes when back online', { skip: !chromium && 'needs Edge and LegacyLife/node_modules/playwright', timeout: 90000 }, async () => {
  const server = await serve();
  const origin = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch({ executablePath: EDGE, headless: true, args: ['--mute-audio'] });
  try {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block', userAgent: 'Mozilla/5.0 (Linux; Android 16; Pixel) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140 Mobile Safari/537.36' });
    const blocked = [], posts = [], errors = [];
    let intakeUp = true;
    await ctx.route('**/*', (route) => {
      const url = route.request().url();
      if (url.startsWith(origin) || url.startsWith('data:') || url.startsWith('blob:')) return route.continue();
      blocked.push(url);
      return route.abort('blockedbyclient');
    });
    await ctx.route('https://bugs.victis.systems/**', (route) => {
      if (!intakeUp) return route.abort('internetdisconnected');
      if (route.request().method() === 'POST') posts.push({ url: route.request().url(), body: JSON.parse(route.request().postData()) });
      return route.fulfill({ status: 202, contentType: 'application/json', body: '{"ok":true}', headers: { 'Access-Control-Allow-Origin': '*' } });
    });
    const page = await ctx.newPage();
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    await page.goto(origin + '/index.html');
    await page.waitForFunction(() => window.__busLife && !/Opening Bus Life/.test(document.body.textContent));
    const pending = () => page.evaluate(() => window.VictisReportBug.pendingCount());

    // Online
    // With no timetable yet the tabs are hidden (More can't be reached), so the first screen has the button too.
    assert.ok(await page.locator('main [data-act=reportbug]').isVisible(), 'Report a bug on the first screen');
    // The tabs show once a timetable is loaded; with none, More is opened the way the screen tests do.
    await page.evaluate(() => window.__busLife.setTab('more'));
    await page.click('[data-act=reportbug]');
    const box = page.getByRole('dialog', { name: 'Report a bug' });
    await box.waitFor();
    assert.ok(await box.locator('.vrb-send').isDisabled(), 'Send is off until there are real words');
    await box.locator('#vrb-text').fill('Tapped a stop and the next buses list stayed empty.');
    const what = await box.locator('.vrb-what').textContent();
    assert.match(what, /Bus Life/);
    assert.match(what, /1\.0\.0/);
    assert.match(what, /Android 16/);
    assert.equal(posts.length, 0, 'nothing goes before Send');
    await box.locator('.vrb-send').click();
    await page.waitForFunction(() => /it is sent/.test(document.querySelector('.vrb [role=status]').textContent));
    assert.equal(posts.length, 1);
    assert.equal(posts[0].url, 'https://bugs.victis.systems/report');
    assert.deepEqual(Object.keys(posts[0].body).sort(), ['android', 'app', 'description', 'version']);
    assert.deepEqual(posts[0].body, { app: 'victis-bus-life', version: '1.0.0', android: '16', description: 'Tapped a stop and the next buses list stayed empty.' });
    assert.equal(await pending(), 0);
    await page.keyboard.press('Escape');
    assert.equal(await box.count(), 0, 'Escape closes it');

    // Offline: it waits on the phone.
    intakeUp = false;
    await ctx.setOffline(true);
    await page.click('[data-act=reportbug]');
    await box.locator('#vrb-text').fill('The full day timetable skips the last bus.');
    await box.locator('.vrb-send').click();
    await page.waitForFunction(() => /offline/.test(document.querySelector('.vrb [role=status]').textContent));
    assert.equal(await pending(), 1);
    assert.equal(posts.length, 1);
    // Android's Back closes the report screen first, and More stays open.
    assert.equal(await page.evaluate(() => window.__busLifeBack()), true);
    assert.equal(await box.count(), 0);
    assert.ok(await page.locator('[data-act=reportbug]').isVisible());

    // Back online: it sends by itself.
    intakeUp = true;
    await ctx.setOffline(false);
    await page.waitForFunction(() => window.VictisReportBug.pendingCount() === 0, null, { timeout: 15000 });
    assert.equal(posts.length, 2);
    assert.equal(posts[1].body.description, 'The full day timetable skips the last bus.');
    assert.deepEqual(blocked, [], 'no other requests off this computer');
    assert.deepEqual(errors, [], 'no page errors');
  } finally {
    await browser.close();
    server.close();
  }
});

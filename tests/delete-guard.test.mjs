// Delete protection in a real browser (js/victis-delete-guard.js, the shared _kits/delete-guard kit): the optional
// delete PIN asked before anything is deleted, and Recently deleted, which keeps what's deleted for 30 days on this
// device. Derek, 2026-12-08: "Add it to all apps". Headless Edge, muted, at phone width, driven by Playwright
// (borrowed from LegacyLife/node_modules; skipped where it isn't there). Every request off this computer is blocked
// and fails the test. The timetable is the made-up test feed (tests/fixture.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { dirname, extname, join, normalize, sep } from 'node:path';
import { makeZip } from './fixture.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PW = 'Z:/Workshop/VictisApps/LegacyLife/node_modules/playwright';
let chromium = null;
try { if (existsSync(EDGE)) ({ chromium } = createRequire(import.meta.url)(PW)); } catch { /* skipped below */ }
const skip = !chromium && 'needs Edge and LegacyLife/node_modules/playwright';

const TRASH = 'victis-delete-guard.victis-bus-life.trash';
const PIN_KEY = 'victis-delete-guard.victis-bus-life.pin';
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.woff2': 'font/woff2' };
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

// One browser and page for a test; checks no page errors and nothing went online.
async function withPage(fn) {
  const server = await serve();
  const origin = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch({ executablePath: EDGE, headless: true, args: ['--mute-audio'] });
  try {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
    const blocked = [], errors = [];
    await ctx.route('**/*', (route) => {
      const url = route.request().url();
      if (url.startsWith(origin) || url.startsWith('data:') || url.startsWith('blob:')) return route.continue();
      blocked.push(url);
      return route.abort('blockedbyclient');
    });
    const page = await ctx.newPage();
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('dialog', (d) => d.accept());
    page.open = async () => {
      await page.goto(origin + '/index.html');
      await page.waitForFunction(() => window.__busLife && !/Opening Bus Life/.test(document.body.textContent));
    };
    await page.open();
    await fn(page);
    assert.deepEqual(blocked, [], 'nothing goes online');
    assert.deepEqual(errors, [], 'no page errors');
  } finally {
    await browser.close();
    server.close();
  }
}

const ZIP = Array.from(makeZip());
async function loadTimetable(page, id = 'test') {
  await page.evaluate(async ({ bytes, id }) => {
    const u = new Uint8Array(bytes);
    await window.__busLife.runImport({ file: { arrayBuffer: async () => u.buffer }, id, name: 'Testville' });
  }, { bytes: ZIP, id });
  await page.waitForFunction((id) => window.__busLife.state.feeds.has(id), id);
}
async function openStop(page) {
  await page.evaluate(() => window.__busLife.setTab('home'));
  await page.fill('#q', 'main 1st');
  await page.locator('#results [data-act=stop]').first().click();
  await page.locator('[data-act=fav]').waitFor();
}
async function setPin(page, pin) {
  await page.evaluate(() => window.__busLife.setTab('more'));
  await page.locator('[data-act="guard-settings"]').click();
  const s = page.locator('.vdg-back[data-vdg="settings"]');
  await s.getByRole('button', { name: 'Set a PIN' }).click();
  const set = page.locator('.vdg-back[data-vdg="set-pin"]');
  await set.locator('input').nth(0).fill(pin);
  await set.locator('input').nth(1).fill(pin);
  await set.getByRole('button', { name: 'Save the PIN' }).click();
  await set.waitFor({ state: 'detached' });
  await s.getByRole('button', { name: 'Close' }).click();
}
const pinSheet = (page) => page.locator('.vdg-back[data-vdg="pin"]');
async function typePin(page, pin, button = 'Delete') {
  await pinSheet(page).locator('input').fill(pin);
  await pinSheet(page).getByRole('button', { name: button }).click();
}
async function openTrash(page) {
  await page.evaluate(() => window.__busLife.setTab('more'));
  await page.locator('[data-act="guard-trash"]').click();
  return page.locator('.vdg-back[data-vdg="trash"]');
}
const favs = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('busLife.v1') || '{}').favorites || []);
const trashLen = (page) => page.evaluate((k) => JSON.parse(localStorage.getItem(k) || '[]').length, TRASH);
// The timetable's record in IndexedDB, read straight from storage.
const metaOf = (page, id) => page.evaluate((id) => new Promise((resolve, reject) => {
  const r = indexedDB.open('busLife');
  r.onsuccess = () => { const db = r.result; const g = db.transaction(['meta'], 'readonly').objectStore('meta').get(id); g.onsuccess = () => { db.close(); resolve(g.result || null); }; g.onerror = () => reject(g.error); };
  r.onerror = () => reject(r.error);
}), id);

test('More has Delete protection; a wrong PIN removes no stop, the right one does, and Recently deleted brings it back', { skip, timeout: 90000 }, async () => {
  await withPage(async (page) => {
    await loadTimetable(page);
    await openStop(page);
    await page.click('[data-act=fav]');
    assert.equal((await favs(page)).length, 1);

    await page.evaluate(() => window.__busLife.setTab('more'));
    const card = page.locator('#guard-card');
    assert.match(await card.textContent(), /An optional PIN before anything is deleted, and Recently deleted keeps what you delete for 30 days, on this device only\./);
    assert.match(await card.textContent(), /Delete PIN is off\./);
    assert.match(await page.locator('main').textContent(), /Delete protection: an optional PIN before anything is deleted, and Recently deleted keeps what you delete for 30 days, on this device only\./, 'the Privacy card says it too');
    await setPin(page, '2580');
    assert.match(await page.locator('#guard-card').textContent(), /Delete PIN is on\./);
    assert.ok(!(await page.evaluate((k) => localStorage.getItem(k), PIN_KEY)).includes('2580'), 'the PIN is never kept as it is');

    await openStop(page);
    await page.click('[data-act=fav]');
    assert.match(await pinSheet(page).textContent(), /To delete this stop from My stops, enter the delete PIN\./);
    await typePin(page, '0000');
    await page.waitForFunction(() => /That PIN isn't right/.test(document.querySelector('.vdg-back[data-vdg="pin"]').textContent));
    await pinSheet(page).getByRole('button', { name: 'Cancel' }).click();
    assert.equal((await favs(page)).length, 1, 'wrong PIN, then Cancel: still in My stops');
    assert.equal(await trashLen(page), 0, 'and nothing kept');

    await page.click('[data-act=fav]');
    await typePin(page, '2580');
    await page.waitForFunction(() => JSON.parse(localStorage.getItem('busLife.v1')).favorites.length === 0);
    const trash = await openTrash(page);
    assert.match(await trash.textContent(), /My stop: Main & 1st/);
    await trash.getByRole('button', { name: /^Bring back My stop: Main & 1st/ }).click();
    await page.waitForFunction(() => /Brought back: My stop: Main & 1st/.test(document.querySelector('.vdg-back[data-vdg="trash"]').textContent));
    await trash.getByRole('button', { name: 'Close' }).click();
    assert.deepEqual((await favs(page)).map((f) => f.name), ['Main & 1st']);
    assert.equal(await trashLen(page), 0);
  });
});

test('Undo on a removed stop still works, and leaves no stray copy in Recently deleted', { skip, timeout: 90000 }, async () => {
  await withPage(async (page) => {
    await loadTimetable(page);
    await openStop(page);
    await page.click('[data-act=fav]');
    await page.click('[data-act=fav]');
    await page.locator('.toast button', { hasText: 'Undo' }).waitFor();
    assert.equal(await trashLen(page), 1, 'kept while Undo is offered');
    await page.click('.toast button');
    await page.waitForFunction(() => JSON.parse(localStorage.getItem('busLife.v1')).favorites.length === 1);
    assert.equal(await trashLen(page), 0, 'Undo drops the Recently deleted copy');
  });
});

test('a stop no longer in the timetable is removed only with the PIN, and comes back', { skip, timeout: 90000 }, async () => {
  await withPage(async (page) => {
    await loadTimetable(page);
    await page.evaluate(() => {
      const s = JSON.parse(localStorage.getItem('busLife.v1') || '{}');
      s.favorites = [{ feed: 'test', stop: 'GONE-1', name: 'Old Depot' }];
      localStorage.setItem('busLife.v1', JSON.stringify(s));
    });
    await page.open();
    await setPin(page, '1357');
    await page.evaluate(() => window.__busLife.setTab('home'));
    await page.click('[data-act=unfav]');
    await typePin(page, '1357');
    await page.waitForFunction(() => JSON.parse(localStorage.getItem('busLife.v1')).favorites.length === 0);
    const trash = await openTrash(page);
    await trash.getByRole('button', { name: /^Bring back My stop: Old Depot/ }).click();
    await page.waitForFunction(() => /Brought back/.test(document.querySelector('.vdg-back[data-vdg="trash"]').textContent));
    assert.deepEqual((await favs(page)).map((f) => f.stop), ['GONE-1']);
  });
});

test('removing a timetable asks the PIN, keeps it on the device for Recently deleted, brings it back, and Empty now deletes it for good', { skip, timeout: 90000 }, async () => {
  await withPage(async (page) => {
    await loadTimetable(page);
    await setPin(page, '8642');
    const remove = async () => {
      await page.evaluate(() => window.__busLife.setTab('more'));
      await page.click('[data-act=feedinfo]');
      await page.click('.sheet [data-act=remove]');
    };
    await remove();
    assert.match(await pinSheet(page).textContent(), /To delete the Testville timetable, enter the delete PIN\./);
    await typePin(page, '1111', 'Remove');
    await page.waitForFunction(() => /That PIN isn't right/.test(document.querySelector('.vdg-back[data-vdg="pin"]').textContent));
    await pinSheet(page).getByRole('button', { name: 'Cancel' }).click();
    assert.equal(await page.evaluate(() => window.__busLife.state.feeds.has('test')), true, 'still there');
    assert.equal((await metaOf(page, 'test')).deletedAt, undefined);
    assert.equal(await page.locator('.sheet [data-act=remove]').isEnabled(), true, 'Remove can be tapped again');

    await page.click('.sheet [data-act=remove]');
    await typePin(page, '8642', 'Remove');
    await page.waitForFunction(() => !window.__busLife.state.feeds.has('test'));
    const meta = await metaOf(page, 'test');
    assert.ok(meta && meta.deletedAt, 'kept on the device, marked as removed');

    // With no timetable left the tabs are hidden: the first screen offers Recently deleted.
    await page.reload();
    await page.waitForFunction(() => window.__busLife && !/Opening Bus Life/.test(document.body.textContent));
    assert.equal(await page.evaluate(() => window.__busLife.state.feeds.size), 0, 'a removed timetable stays out after a restart');
    await page.locator('main [data-act="guard-trash"]').click();
    const trash = page.locator('.vdg-back[data-vdg="trash"]');
    await trash.getByRole('button', { name: /^Bring back Timetable: Testville/ }).click();
    await page.waitForFunction(() => /Brought back: Timetable: Testville/.test(document.querySelector('.vdg-back[data-vdg="trash"]').textContent));
    await trash.getByRole('button', { name: 'Close' }).click();
    assert.equal(await page.evaluate(() => window.__busLife.state.feeds.has('test')), true, 'back in the app');
    assert.equal((await metaOf(page, 'test')).deletedAt, undefined, 'and no longer marked');
    assert.ok(await page.locator('#q').isVisible(), 'the stop search is back');

    // Removed again, then Empty now (PIN, then its own question): gone for good.
    await remove();
    await typePin(page, '8642', 'Remove');
    await page.waitForFunction(() => !window.__busLife.state.feeds.has('test'));
    await page.locator('main [data-act="guard-trash"]').click();
    await trash.getByRole('button', { name: 'Empty now' }).click();
    await typePin(page, '8642', 'Continue');
    await page.locator('.vdg-back[data-vdg="confirm"]').getByRole('button', { name: 'Empty now' }).click();
    await page.waitForFunction(() => /Recently deleted is empty/.test(document.querySelector('.vdg-back[data-vdg="trash"]').textContent));
    await trash.getByRole('button', { name: 'Close' }).click();
    await page.waitForFunction(() => new Promise((resolve) => {
      const r = indexedDB.open('busLife');
      r.onsuccess = () => { const db = r.result; const g = db.transaction(['meta'], 'readonly').objectStore('meta').get('test'); g.onsuccess = () => { db.close(); resolve(!g.result); }; };
    }));
  });
});

test('after 30 days a removed timetable is deleted for good; one loaded again is left alone', { skip, timeout: 90000 }, async () => {
  await withPage(async (page) => {
    await loadTimetable(page, 'old');
    await loadTimetable(page, 'again');
    for (const id of ['old', 'again']) {
      await page.evaluate(() => window.__busLife.setTab('more'));
      await page.click(`[data-act=feedinfo][data-feed="${id}"]`);
      await page.click('.sheet [data-act=remove]');
      await page.waitForFunction((id) => !window.__busLife.state.feeds.has(id), id);
    }
    // "again" is loaded once more while its removed copy is still in Recently deleted.
    await loadTimetable(page, 'again');
    // Make every Recently deleted entry 31 days old, then open the app again.
    await page.evaluate((k) => {
      const t = JSON.parse(localStorage.getItem(k));
      t.forEach((it) => { it.at = Date.now() - 31 * 864e5; });
      localStorage.setItem(k, JSON.stringify(t));
    }, TRASH);
    await page.open();
    await page.waitForFunction(() => new Promise((resolve) => {
      const r = indexedDB.open('busLife');
      r.onsuccess = () => { const db = r.result; const g = db.transaction(['meta'], 'readonly').objectStore('meta').get('old'); g.onsuccess = () => { db.close(); resolve(!g.result); }; };
    }));
    assert.equal(await trashLen(page), 0);
    assert.ok(await metaOf(page, 'again'), 'the one loaded again is still there');
    assert.equal(await page.evaluate(() => window.__busLife.state.feeds.has('again')), true);
  });
});

test('when Recently deleted can\'t keep a copy (storage full), nothing is removed', { skip, timeout: 90000 }, async () => {
  await withPage(async (page) => {
    await loadTimetable(page);
    await openStop(page);
    await page.click('[data-act=fav]');
    await page.evaluate(() => {
      let i = 0, size = 1 << 20;
      while (size >= 1) { try { localStorage.setItem('junk' + i++, 'x'.repeat(size)); } catch { size >>= 1; } }
    });
    await page.click('[data-act=fav]');
    await page.waitForFunction(() => /nothing was deleted/.test((document.querySelector('.toast') || {}).textContent || ''));
    await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('junk')).forEach((k) => localStorage.removeItem(k)));
    assert.equal((await favs(page)).length, 1);
    await page.evaluate(() => window.__busLife.setTab('more'));
    await page.click('[data-act=feedinfo]');
    await page.evaluate(() => {
      let i = 0, size = 1 << 20;
      while (size >= 1) { try { localStorage.setItem('junk' + i++, 'x'.repeat(size)); } catch { size >>= 1; } }
    });
    await page.click('.sheet [data-act=remove]');
    await page.waitForFunction(() => /nothing was deleted/.test((document.querySelector('.toast') || {}).textContent || ''));
    await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('junk')).forEach((k) => localStorage.removeItem(k)));
    assert.equal(await page.evaluate(() => window.__busLife.state.feeds.has('test')), true);
    assert.equal((await metaOf(page, 'test')).deletedAt, undefined);
  });
});

test('Back closes the PIN sheet first, then the timetable sheet', { skip, timeout: 90000 }, async () => {
  await withPage(async (page) => {
    await loadTimetable(page);
    await setPin(page, '2468');
    await page.evaluate(() => window.__busLife.setTab('more'));
    await page.click('[data-act=feedinfo]');
    await page.click('.sheet [data-act=remove]');
    await pinSheet(page).waitFor();
    assert.equal(await page.evaluate(() => window.__busLifeBack()), true);
    assert.equal(await pinSheet(page).count(), 0);
    assert.equal(await page.locator('.sheet').count(), 1, 'the timetable sheet is still open');
    assert.equal(await page.evaluate(() => window.__busLifeBack()), true);
    assert.equal(await page.locator('.sheet').count(), 0);
    assert.equal(await page.evaluate(() => window.__busLife.state.feeds.has('test')), true, 'nothing removed');
  });
});

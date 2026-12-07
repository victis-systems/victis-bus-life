// Bus Life screens in a fake browser (jsdom + fake-indexeddb): load a
// timetable, find a stop, see the next buses, save it, reload, remove it.
// Needs the dev packages: npm install (jsdom, fake-indexeddb).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { makeZip, entry } from './fixture.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
let JSDOM, fakeIdb;
try {
  ({ JSDOM } = await import('jsdom'));
  fakeIdb = await import('fake-indexeddb');
} catch { /* skipped below */ }

let keptSettings = null;
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
async function until(fn, what, ms = 8000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { const v = fn(); if (v) return v; await tick(20); }
  throw new Error('Timed out waiting for ' + what + '. Screen: ' + text().slice(0, 400));
}

function setup() {
  const html = readFileSync(join(root, 'index.html'), 'utf8').replace(/<script[\s\S]*?<\/script>/g, '');
  const dom = new JSDOM(html, { url: 'http://localhost/', pretendToBeVisual: true });
  const w = dom.window;
  const set = (k, v) => Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
  for (const k of ['window', 'document', 'history', 'location', 'localStorage', 'HTMLElement', 'Event', 'MouseEvent', 'Node', 'CustomEvent']) set(k, w[k]);
  set('navigator', { language: 'en-US', onLine: true, storage: { persist: async () => true, estimate: async () => ({ usage: 1, quota: 1e9 }) } });
  set('indexedDB', fakeIdb.indexedDB);
  set('IDBKeyRange', fakeIdb.IDBKeyRange);
  w.scrollTo = () => {};
  w.matchMedia = () => ({ matches: false, addEventListener() {} });
  set('fetch', async (u) => {
    if (String(u).endsWith('catalog.json')) return new Response(readFileSync(join(root, 'catalog.json')));
    throw new TypeError('offline');
  });
  return dom;
}

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => Array.from(document.querySelectorAll(sel));
const text = () => (globalThis.document ? document.body.textContent.replace(/\s+/g, ' ') : '');
const click = (el) => { assert.ok(el, 'element to click'); el.click(); };

test('the whole flow', { skip: !JSDOM && 'npm install first (jsdom, fake-indexeddb)' }, async () => {
  setup();
  const errors = [];
  const origErr = console.error;
  console.error = (...a) => { errors.push(a.map(String).join(' ')); };
  try {
    await import('../js/app.js');
    const app = window.__busLife;
    await until(() => !/Opening Bus Life/.test(text()), 'first screen');

    // With nothing loaded, the first screen offers a way to get a timetable.
    assert.match(text(), /timetable/i);

    // Find a city in the built-in list (the list works offline).
    app.go({ view: 'get' });
    const cq = await until(() => $('#cq'), 'catalog search');
    cq.value = 'Baltimore';
    cq.dispatchEvent(new window.Event('input'));
    await until(() => $$('#cresults [data-act=pickcat]').length, 'catalog results');
    assert.match(document.getElementById('cresults').textContent, /Maryland|Baltimore/i);

    // The agency's site refuses a web page download (no CORS): the browser
    // download steps show instead of an error.
    click($('#cresults [data-act=pickcat]'));
    click(await until(() => $('.sheet [data-act=go]'), 'download confirm'));
    const dl = await until(() => $$('.sheet a.btn').find((a) => /Download the file/.test(a.textContent)), 'browser download steps');
    assert.match(dl.href, /^https?:\/\//);
    assert.ok($$('.sheet [data-act=pick]').length, 'open the downloaded file button');
    click($('.sheet [data-act=close]'));
    await until(() => !$('.sheet'), 'sheet closed');

    // Load the test timetable from a "file".
    const bytes = makeZip();
    await app.runImport({ file: { arrayBuffer: async () => bytes.buffer.slice(0) }, id: 'test', name: 'Testville' });
    await until(() => app.state.feeds.has('test'), 'timetable loaded');

    // Search a stop.
    app.setTab('home');
    const q = await until(() => $('#q'), 'stop search');
    q.value = 'main 1st';
    q.dispatchEvent(new window.Event('input'));
    click(await until(() => $('#results [data-act=stop]'), 'search result'));
    await until(() => /Main & 1st/.test(text()), 'stop page');

    // Full day timetable for a fixed weekday, then a trip.
    click(await until(() => $('[data-act=mode][data-m=day]'), 'full day button'));
    const pd = await until(() => $('#pickdate'), 'date picker');
    pd.value = '2026-12-07';
    pd.dispatchEvent(new window.Event('change'));
    await until(() => /8:20 AM/.test(text()), 'T1 at Main & 1st at 8:20');
    click($('#app [data-act=trip]'));
    await until(() => /Untimed Stop/.test(text()), 'trip page');
    history.back();
    await until(() => $('#pickdate'), 'back on the stop');

    // Save it to My stops.
    click($('[data-act=fav]'));
    assert.equal(app.state.settings.favorites.length, 1);
    assert.equal(JSON.parse(localStorage.getItem('busLife.v1')).favorites.length, 1, 'kept');
    app.setTab('home');
    await until(() => /My stops/.test(text()), 'My stops on home');

    // Routes tab.
    app.setTab('routes');
    await until(() => /Crosstown|Express Shuttle/.test(text()), 'routes list');
    click($('#app [data-act=route]'));
    await until(() => /Central Station/.test(text()), 'route page');

    // More tab: help videos are plain YouTube links, nothing else from Google.
    app.setTab('more');
    await until(() => /Privacy/.test(text()), 'more page');
    const links = $$('a[href]').map((a) => a.href);
    assert.ok(links.some((h) => h.startsWith('https://www.youtube.com/')), 'YouTube help links');
    for (const h of links) assert.ok(!/google\.|gstatic|googleapis/.test(h), 'no Google links: ' + h);

    // Settings: 24-hour clock.
    const s24 = $('#set24');
    if (s24) { s24.value = 'true'; s24.dispatchEvent(new window.Event('change')); assert.equal(app.state.settings.use24, true); }

    // Android back button goes back, then home, then lets the app close.
    app.setTab('routes');
    assert.equal(window.__busLifeBack(), true, 'routes -> home');
    assert.equal(app.state.tab, 'home');
    assert.equal(window.__busLifeBack(), false, 'home: let Android close the app');

    // A bad file shows a plain message and loads nothing.
    await app.runImport({ file: { arrayBuffer: async () => new TextEncoder().encode('nope').buffer }, id: 'bad', name: 'Bad' });
    assert.match(text(), /isn.t a timetable/);
    assert.equal(app.state.feeds.has('bad'), false);
    keptSettings = localStorage.getItem('busLife.v1');
  } finally {
    console.error = origErr;
  }
  assert.deepEqual(errors, [], 'no console errors');
});

test('Android without its downloader: the phone browser downloads instead', { skip: !JSDOM && 'npm install first' }, async () => {
  setup();
  let fetched = [];
  const plainFetch = globalThis.fetch;
  globalThis.fetch = async (u) => { fetched.push(String(u)); return plainFetch(u); };
  window.Capacitor = { isNativePlatform: () => true, Plugins: {} };
  await import('../js/app.js?android');
  const app = window.__busLife;
  await until(() => !/Opening Bus Life/.test(text()), 'first screen');
  app.go({ view: 'get' });
  const cq = await until(() => $('#cq'), 'catalog search');
  cq.value = 'Hornell';
  cq.dispatchEvent(new window.Event('input'));
  click(await until(() => $('#cresults [data-act=pickcat]'), 'catalog result'));
  await until(() => $$('.sheet a.btn').find((a) => /Download the file/.test(a.textContent)), 'browser download steps, no confirm first');
  assert.deepEqual(fetched.filter((u) => !u.endsWith('catalog.json')), [], 'nothing downloaded by the app');
  delete window.Capacitor;
});

test('Android: nothing goes online until a tap, then the list updates on the phone', { skip: !JSDOM && 'npm install first' }, async () => {
  setup();
  const fetched = [];
  const asked = [];
  // A fake MobilityData zip: 600 agencies (one named Newtown), plus files Bus Life must skip.
  const files = {};
  for (let i = 1; i <= 600; i++) files[`catalogs/sources/gtfs/schedule/us-x-${i}.json`] = JSON.stringify(entry(100000 + i, i === 42 ? { provider: 'Newtown Transit' } : {}));
  files['catalogs/sources/gtfs/realtime/rt.json'] = '{}';
  files['catalogs/sources/gtfs/schedule/broken.json'] = '{not json';
  const zip = makeZip(files, 'mobility-database-catalogs-main/');
  const plainFetch = globalThis.fetch;
  globalThis.fetch = async (u) => {
    fetched.push(String(u));
    if (String(u) === 'cap-file://catalog.zip') return new Response(zip);
    return plainFetch(u);
  };
  window.Capacitor = {
    isNativePlatform: () => true,
    convertFileSrc: () => 'cap-file://catalog.zip',
    Plugins: { VictisDownload: {
      addListener: async () => ({ remove() {} }),
      download: async ({ url }) => { asked.push(url); return { path: '/cache/timetable-1.zip', size: zip.length }; },
      remove: async () => {},
    } },
  };
  await import('../js/app.js?android2');
  const app = window.__busLife;
  await until(() => !/Opening Bus Life/.test(text()), 'first screen');

  // Picking an agency asks first, and offers the browser as well.
  app.go({ view: 'get' });
  const cq = await until(() => $('#cq'), 'catalog search');
  cq.value = 'Hornell';
  cq.dispatchEvent(new window.Event('input'));
  click(await until(() => $('#cresults [data-act=pickcat]'), 'catalog result'));
  click(await until(() => $('.sheet [data-act=browser]'), 'use my browser instead'));
  await until(() => $$('.sheet a.btn').find((a) => /Download the file/.test(a.textContent)), 'browser download steps');
  click($('.sheet [data-act=close]'));
  await until(() => !$('.sheet'), 'sheet closed');
  assert.deepEqual(asked, [], 'nothing downloaded without a tap on Download');

  // More shows where the list comes from and the button to update it.
  app.setTab('more');
  await until(() => /agencies, from/.test(text()), 'list size and date');
  assert.match(text(), /every Sunday/);
  assert.ok($$('a').some((a) => a.href === 'https://github.com/MobilityData/mobility-database-catalogs'), 'link to the list');
  assert.deepEqual(asked, [], 'opening More goes nowhere');
  click($('[data-act=updatelist]'));
  click(await until(() => $('.sheet [data-act=go]'), 'update confirm'));
  await until(() => /600 agencies/.test(text()), 'list updated toast');
  assert.deepEqual(asked, ['https://codeload.github.com/MobilityData/mobility-database-catalogs/zip/refs/heads/main']);
  assert.equal(app.state.catalog.length, 600);
  assert.ok(app.state.catalog.some((f) => f.p === 'Newtown Transit'));
  assert.ok(JSON.parse(localStorage.getItem('busLife.catalog.v1')).feeds.length === 600, 'kept for next time');
  assert.ok(fetched.every((u) => u.endsWith('catalog.json') || u.startsWith('cap-file://')), 'only the tapped download');

  // A broken download keeps the list it has.
  window.Capacitor.convertFileSrc = () => 'cap-file://nothing';
  click($('[data-act=updatelist]'));
  click(await until(() => $('.sheet [data-act=go]'), 'update confirm again'));
  await until(() => /kept the list it has/.test(text()), 'kept message');
  assert.equal(app.state.catalog.length, 600);
  click($('.sheet [data-act=close]'));
  localStorage.removeItem('busLife.catalog.v1');
  delete window.Capacitor;
});

test('opens again offline with the saved timetable and stops', { skip: !JSDOM && 'npm install first' }, async () => {
  setup();
  localStorage.setItem('busLife.v1', keptSettings);
  await import('../js/app.js?again');
  const app = window.__busLife;
  await until(() => !/Opening Bus Life/.test(text()), 'first screen');
  assert.ok(app.state.feeds.has('test'), 'timetable read back from storage');
  assert.match(text(), /My stops/);
  assert.match(text(), /Main & 1st/);
  // Remove the timetable from the More tab.
  app.setTab('more');
  click(await until(() => $('[data-act=feedinfo]'), 'timetable row'));
  const removeBtn = await until(() => $$('button').find((b) => /^Remove/.test(b.textContent.trim())), 'remove button');
  click(removeBtn);
  const sure = await until(() => $$('button').find((b) => /^Remove/.test(b.textContent.trim()) && b !== removeBtn), 'confirm', 1500).catch(() => null);
  if (sure) click(sure);
  await until(() => !app.state.feeds.has('test'), 'timetable removed');
});

// "Created by Victis Systems": a plain link at the bottom of the first screen (the welcome, then Stops). The phone's
// browser opens it; the app doesn't move and nothing goes online.
test('the first screen ends with a plain Created by Victis Systems link, and only the first screen', { skip: !JSDOM && 'npm install first' }, async () => {
  setup();
  const asked = [];
  const offline = globalThis.fetch;
  globalThis.fetch = async (u) => { asked.push(String(u)); return offline(u); };
  await import('../js/app.js?madeby');
  const app = window.__busLife;
  await until(() => !/Opening Bus Life/.test(text()), 'first screen');
  const link = () => $('#app .made-by a');
  const check = () => {
    const a = link();
    assert.ok(a, 'the link is there');
    assert.equal(a.textContent, 'Created by Victis Systems');
    assert.equal(a.getAttribute('href'), 'https://victis.systems');
    assert.equal(a.getAttribute('target'), '_blank');
    assert.deepEqual(a.getAttribute('rel').split(/\s+/).sort(), ['noopener', 'noreferrer']);
    assert.equal($('#app').lastElementChild, a.parentElement, 'it is the last thing on the screen');
  };
  assert.equal(app.state.feeds.size, 0, 'starts on the welcome (the test above removed its timetable)');
  check(); // the welcome
  const bytes = makeZip();
  await app.runImport({ file: { arrayBuffer: async () => bytes.buffer.slice(0) }, id: 'madeby', name: 'Testville' });
  await until(() => app.state.feeds.has('madeby'), 'timetable loaded');
  app.setTab('home');
  await until(() => $('#q'), 'stop search');
  check(); // Stops
  const before = text();
  const ev = new window.MouseEvent('click', { bubbles: true, cancelable: true });
  link().dispatchEvent(ev);
  await tick();
  assert.equal(ev.defaultPrevented, false, 'the tap is left to the browser');
  assert.equal(text(), before);
  assert.equal(location.href, 'http://localhost/');
  assert.deepEqual(asked.filter((u) => !u.endsWith('catalog.json')), []);
  for (const t of ['routes', 'more']) { app.setTab(t); await tick(); assert.equal(link(), null, t); }
  app.go({ view: 'get' });
  await tick();
  assert.equal(link(), null, 'not on Get a timetable');
  globalThis.fetch = offline;
});

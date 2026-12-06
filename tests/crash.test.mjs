// Tries hard to crash the importer with damaged and strange files. Every
// outcome must be a timetable or a plain GtfsError, never anything else.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeZip, makeStoredZip, FILES } from './fixture.mjs';
import { importGtfs, GtfsError } from '../js/gtfs.js';
import * as S from '../js/schedule.js';

function rng(seed) {
  let x = seed >>> 0 || 1;
  return () => { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; return x / 4294967296; };
}

function tryImport(bytes) {
  try {
    const f = importGtfs(bytes);
    // A feed that loads must also answer questions without throwing.
    const now = { date: 20261207, secs: 8 * 3600, dow: 1 };
    for (let s = 0; s < f.stops.id.length; s++) {
      S.nextDepartures(f, S.stopGroup(f, s), now, { limit: 5 });
      S.dayTimetable(f, [s], 20261207);
    }
    for (const r of S.routeList(f)) S.routePatterns(f, r);
    S.searchStops(f, 'a');
    return 'ok';
  } catch (e) {
    assert.ok(e instanceof GtfsError, 'unexpected ' + (e && e.stack));
    return e.code;
  }
}

test('flipped bytes in a compressed zip', () => {
  const good = makeZip();
  const r = rng(42);
  const seen = new Set();
  for (let i = 0; i < 400; i++) {
    const b = good.slice();
    const n = 1 + Math.floor(r() * 8);
    for (let j = 0; j < n; j++) b[Math.floor(r() * b.length)] = Math.floor(r() * 256);
    seen.add(tryImport(b));
  }
  assert.ok(seen.size >= 1);
});

test('flipped bytes in a stored zip (CSV damage)', () => {
  const good = makeStoredZip();
  const r = rng(7);
  for (let i = 0; i < 400; i++) {
    const b = good.slice();
    const n = 1 + Math.floor(r() * 20);
    for (let j = 0; j < n; j++) b[Math.floor(r() * b.length)] = Math.floor(r() * 256);
    tryImport(b);
  }
});

test('cut off at every length', () => {
  const good = makeZip();
  for (let n = 0; n < good.length; n += 7) tryImport(good.slice(0, n));
});

test('strange but valid content', () => {
  const f = { ...FILES };
  // Huge times, negative-looking times, duplicate ids, trips with one stop,
  // a stop with no name, an unknown parent, a parent loop.
  f['stops.txt'] += 'Z1,,,40,-75,0,Z2\nZ2,,Loop,40,-75,1,Z1\nZ3,,Orphan child,40,-75,0,NOPE\nP1,999,Duplicate,0,0,0,\n';
  f['stop_times.txt'] += 'T3,240:00:00,240:00:00,Z1,3,0\nORPHAN,-1:00:00,-1:00:00,P1,1,0\nS1,7:25:00,7:25:00,Z3,9,0\n';
  f['frequencies.txt'] += 'S1,00:00:00,240:00:00,1\n';
  const out = tryImport(makeZip(f));
  assert.equal(out, 'ok');
});

test('a file that is all newlines and commas', () => {
  const f = { ...FILES, 'stop_times.txt': '\n'.repeat(1000) + ','.repeat(1000) };
  assert.equal(tryImport(makeZip(f)), 'no-times');
});

test('wrong text encoding does not crash', () => {
  const f = { ...FILES };
  const latin = new Uint8Array([...new TextEncoder().encode('stop_id,stop_name,stop_lat,stop_lon\nP1,Caf'), 0xe9, ...new TextEncoder().encode(',40,-75\n')]);
  f['stops.txt'] = latin;
  assert.ok(['ok', 'no-times'].includes(tryImport(makeZip(f))));
});

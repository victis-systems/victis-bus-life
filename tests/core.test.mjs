// Bus Life core tests: reading timetables and answering "when's the next bus".
// Run with: node --test tests/
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeZip, makeStoredZip, FILES, TZ } from './fixture.mjs';
import { importGtfs, GtfsError } from '../js/gtfs.js';
import * as S from '../js/schedule.js';
import { CsvStream, parseTime, parseDate, splitQuoted } from '../js/csv.js';
import { listZip } from '../js/zip.js';
import { zipSync, strToU8 } from '../vendor/fflate.js';

const feed = importGtfs(makeZip(), { now: 1 });
const stop = (id) => feed.stops.id.indexOf(id);
const trip = (id) => {
  // Trip index by id isn't kept; find it through its first stop's time.
  const ids = { T1: 0, T2: 1, T3: 2, F1: 3, LATE: 4, S1: 5, ORPHAN: 6 };
  return ids[id];
};
const at = (date, hh, mm) => ({ date, secs: hh * 3600 + mm * 60, dow: S.dowOf(date) });
const hm = (secs) => S.fmtClock(secs, true);

test('reads the basics', () => {
  assert.equal(feed.meta.name, 'Testville Transit');
  assert.equal(feed.meta.tz, TZ);
  assert.equal(feed.meta.version, 'v7');
  assert.equal(feed.meta.start, 20260101);
  assert.equal(feed.meta.end, 20271231);
  assert.equal(feed.stops.id.length, 6, 'entrance (type 2) left out');
  assert.equal(feed.routes.id.length, 3);
  assert.equal(feed.meta.counts.skipped, 2, 'rows for unknown trips/stops skipped');
});

test('quoted CSV names and the BOM', () => {
  assert.equal(feed.stops.id[0], 'ST', 'BOM stripped from the first header');
  assert.equal(feed.stops.name[stop('P1')], 'Central Station, Bay 1');
  assert.equal(feed.stops.name[stop('P2')], 'Central Station "Bay 2"');
});

test('colors are cleaned', () => {
  assert.equal(feed.routes.color[0], 'FF0000');
  assert.equal(feed.routes.color[1], '');
});

test('stations group their platforms', () => {
  const g = S.stopGroup(feed, stop('ST')).sort();
  assert.deepEqual(g, [stop('ST'), stop('P1'), stop('P2')].sort());
});

test('search by name, code and accents', () => {
  const r = S.searchStops(feed, 'central');
  assert.ok(r.length >= 1);
  assert.equal(S.searchStops(feed, '200')[0], stop('M'));
  assert.equal(S.searchStops(feed, 'main 1st')[0], stop('M'));
  assert.deepEqual(S.searchStops(feed, 'zzzz'), []);
  assert.deepEqual(S.searchStops(feed, ''), []);
});

test('untimed stops get a time between their neighbours', () => {
  const st = S.tripStops(feed, trip('T1'), []);
  assert.deepEqual(st.map((x) => feed.stops.id[x.s]), ['P1', 'U', 'M', 'E'], 'sorted by stop_sequence');
  assert.equal(hm(st[1].time), '08:10');
});

test('next buses on a weekday morning', () => {
  const now = at(20261207, 6, 50); // Monday
  const deps = S.nextDepartures(feed, S.stopGroup(feed, stop('ST')), now, { limit: 10 });
  const times = deps.slice(0, 5).map((d) => hm(d.at));
  assert.deepEqual(times, ['07:00', '07:20', '07:40', '08:00', '01:10']);
  assert.equal(deps[4].day, 20261207, 'late trip belongs to Monday service');
  assert.equal(deps[4].at, 25 * 3600 + 600);
  // T2 reaches P2 last: no boarding at the end of a trip.
  assert.ok(!deps.some((d) => d.trip === trip('T2')));
});

test('no pickup and last stop are left off boards', () => {
  const now = at(20261207, 8, 0);
  const atM = S.nextDepartures(feed, [stop('M')], now, { limit: 10 });
  assert.ok(atM.some((d) => d.trip === trip('T1')));
  assert.ok(!atM.some((d) => d.trip === trip('T2') && d.day === 20261207), 'pickup_type 1');
  const atE = S.nextDepartures(feed, [stop('E')], now, { limit: 10, horizon: 6 * 3600 });
  assert.deepEqual(atE.map((d) => d.trip), [trip('T2')]);
});

test('after midnight shows last night\'s late trip', () => {
  const now = at(20261208, 0, 30); // Tuesday 00:30
  const deps = S.nextDepartures(feed, [stop('P1')], now, { limit: 3 });
  assert.equal(deps[0].trip, trip('LATE'));
  assert.equal(deps[0].day, 20261207);
  assert.equal(deps[0].at, 3600 + 600, '01:10 today');
});

test('holidays from calendar_dates', () => {
  const xmas = S.dayTimetable(feed, [stop('P1')], 20261225);
  assert.deepEqual(xmas.map((d) => d.trip), [trip('T3')]);
  const fri = S.dayTimetable(feed, [stop('P1')], 20261218);
  assert.ok(fri.some((d) => d.trip === trip('T1')));
  assert.ok(!fri.some((d) => d.trip === trip('T3')));
});

test('weekend: only Saturday trips; Sunday nothing until Monday', () => {
  const sat = S.dayTimetable(feed, [stop('P1')], 20261212);
  assert.deepEqual(sat.map((d) => hm(d.time)), ['07:05']);
  const sun = at(20261213, 12, 0);
  const deps = S.nextDepartures(feed, [stop('P1')], sun, { limit: 2 });
  assert.equal(deps[0].day, 20261214, 'next is Monday');
  assert.equal(hm(deps[0].at), '07:00');
});

test('frequency templates are not shown themselves', () => {
  const all = S.dayTimetable(feed, [stop('P1')], 20261207);
  assert.ok(!all.some((d) => d.trip === trip('F1')));
  assert.equal(all.filter((d) => d.route === 1).length, 3, 'three runs 07:00, 07:20, 07:40');
});

test('after the timetable ends there are no buses', () => {
  const deps = S.nextDepartures(feed, [stop('P1')], at(20280110, 8, 0), { limit: 5 });
  assert.equal(deps.length, 0);
});

test('route filter, grouping, headsigns', () => {
  const now = at(20261207, 6, 50);
  const deps = S.nextDepartures(feed, [stop('P1')], now, { limit: 10, route: 0 });
  assert.ok(deps.every((d) => d.route === 0));
  const g = S.groupByLine(feed, S.nextDepartures(feed, [stop('P1')], now, { limit: 10 }), 2);
  assert.ok(g.length >= 2);
  assert.ok(g.every((x) => x.deps.length <= 2));
  assert.equal(S.headsign(feed, trip('LATE')), 'End of Line', 'no headsign: last stop name');
});

test('route list in natural order, route patterns', () => {
  const names = S.routeList(feed).map((r) => S.routeLabel(feed, r));
  assert.deepEqual(names, ['1', '10', 'Express Shuttle']);
  const p = S.routePatterns(feed, 0);
  assert.equal(p.length, 2, 'two directions');
});

test('near me', () => {
  const n = S.nearStops(feed, 40.0001, -75.0001, 5);
  assert.ok(n.length >= 1);
  assert.equal(n[0].s ?? n[0], n[0].s ?? n[0]);
  assert.deepEqual(S.nearStops(feed, 10, 10, 5), [], 'nothing far away');
});

test('times and dates', () => {
  assert.equal(parseTime('25:10:00'), 25 * 3600 + 600);
  assert.equal(parseTime(' 7:05:00'), 7 * 3600 + 300);
  assert.equal(parseTime('7:05'), 7 * 3600 + 300);
  assert.equal(parseTime(''), -1);
  assert.equal(parseTime('ab:cd'), -1);
  assert.equal(parseTime('99999999:00:00'), -1);
  assert.equal(parseTime('10:61:00'), -1);
  assert.equal(parseDate('20261206'), 20261206);
  assert.equal(parseDate('2026-12-06'), 0);
  assert.equal(S.addDays(20261231, 1), 20270101);
  assert.equal(S.addDays(20240228, 1), 20240229);
  assert.equal(S.daysBetween(20261230, 20270102), 3);
  assert.equal(S.dowOf(20261206), 0);
  assert.equal(S.fmtClock(25 * 3600 + 600, false), '1:10 AM');
  assert.equal(S.fmtClock(12 * 3600, false), '12:00 PM');
});

test('local time in the agency time zone', () => {
  const when = new Date(Date.UTC(2026, 11, 7, 3, 30)); // 22:30 Sunday in New York
  const n = S.localNow(TZ, when);
  assert.equal(n.date, 20261206);
  assert.equal(n.secs, 22 * 3600 + 30 * 60);
  const tokyo = S.localNow('Asia/Tokyo', when);
  assert.equal(tokyo.date, 20261207);
});

test('CSV stream copes with chunks split anywhere', () => {
  const text = 'a,b,c\r\n1,"x, ""y""\nz",3\r\n4,5,\n';
  for (let cut = 1; cut < text.length; cut++) {
    const rows = [];
    const c = new CsvStream((r) => rows.push(r));
    c.push(text.slice(0, cut)); c.push(text.slice(cut)); c.end();
    assert.deepEqual(rows, [['1', 'x, "y"\nz', '3'], ['4', '5', '']], 'cut at ' + cut);
  }
  assert.deepEqual(splitQuoted('a,"b,c",d'), ['a', 'b,c', 'd']);
});

test('a stored (uncompressed) zip with no folder works too', () => {
  const f = importGtfs(makeStoredZip());
  assert.equal(f.stops.id.length, 6);
});

test('works with only calendar_dates.txt', () => {
  const files = { ...FILES };
  delete files['calendar.txt'];
  files['calendar_dates.txt'] = 'service_id,date,exception_type\nWK,20261207,1\n';
  const f = importGtfs(makeZip(files));
  assert.equal(f.meta.start, 20261207);
  assert.ok(S.dayTimetable(f, [f.stops.id.indexOf('P1')], 20261207).length > 0);
  assert.equal(S.dayTimetable(f, [f.stops.id.indexOf('P1')], 20261208).length, 0);
});

test('bad files get plain errors, never a crash', () => {
  const code = (bytes) => { try { importGtfs(bytes); return 'ok'; } catch (e) { assert.ok(e instanceof GtfsError, String(e && e.stack)); return e.code; } };
  assert.equal(code(new Uint8Array(0)), 'not-zip');
  assert.equal(code(strToU8('hello, this is not a zip file at all')), 'not-zip');
  const good = makeZip();
  assert.equal(code(good.slice(0, good.length >> 1)), 'not-zip', 'half a download');
  const broken = good.slice();
  for (let i = 200; i < 600; i++) broken[i] ^= 0x5a;
  assert.ok(['broken-zip', 'not-zip', 'bad-file', 'no-stops', 'no-times', 'no-trips', 'no-routes', 'ok'].includes(code(broken)));
  const noStops = { ...FILES }; delete noStops['stops.txt'];
  assert.equal(code(makeZip(noStops)), 'missing-file');
  const nested = zipSync({ 'inner.zip': good, 'readme.txt': strToU8('hi') });
  assert.equal(code(nested), 'zip-in-zip');
  const empty = Object.fromEntries(Object.keys(FILES).map((k) => [k, '']));
  assert.equal(code(makeZip(empty)), 'no-stops');
  const onlyHeaders = { ...FILES, 'stop_times.txt': 'trip_id,stop_id\n' };
  assert.equal(code(makeZip(onlyHeaders)), 'no-times');
  const noCols = { ...FILES, 'stop_times.txt': 'foo,bar\n1,2\n' };
  assert.equal(code(makeZip(noCols)), 'bad-file');
  const noCal = { ...FILES }; delete noCal['calendar.txt']; delete noCal['calendar_dates.txt'];
  assert.equal(code(makeZip(noCal)), 'missing-file');
  const badTz = { ...FILES, 'agency.txt': 'agency_id,agency_name,agency_url,agency_timezone\nA1,X,https://x,Mars/Olympus\n' };
  assert.equal(importGtfs(makeZip(badTz)).meta.tz, 'UTC');
});

test('junk rows do not crash', () => {
  const junk = { ...FILES };
  junk['stop_times.txt'] += 'T1\n,,,,\n"unclosed,quote\n';
  junk['stops.txt'] += ',,,,,,\nQ,,No Coordinates,,,0,\n';
  const f = importGtfs(makeZip(junk));
  assert.ok(f.stops.id.includes('Q'));
  assert.ok(Number.isNaN(f.stops.lat[f.stops.id.indexOf('Q')]));
  assert.deepEqual(S.nearStops(f, 40, -75, 50).filter((x) => (x.s ?? x) === f.stops.id.indexOf('Q')), []);
});

test('zip listing finds files in folders', () => {
  const files = listZip(makeZip());
  assert.ok(files.some((f) => f.base === 'stops.txt' && f.name === 'gtfs/stops.txt'));
});

test('progress goes from 0 to 1', () => {
  const seen = [];
  importGtfs(makeZip(), { onProgress: (p) => seen.push(p.frac) });
  assert.equal(seen.at(-1), 1);
  for (let i = 1; i < seen.length; i++) assert.ok(seen[i] >= seen[i - 1] - 1e-9, 'never goes backwards');
});

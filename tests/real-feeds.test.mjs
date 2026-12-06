// Optional: loads real timetables from a folder of GTFS zips and checks that
// every stop can answer. Set BUS_LIFE_FEEDS=/path/to/zips to run it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { importGtfs } from '../js/gtfs.js';
import * as S from '../js/schedule.js';

const dir = process.env.BUS_LIFE_FEEDS;
const zips = dir ? readdirSync(dir).filter((f) => f.endsWith('.zip')) : [];

test('real timetables', { skip: !zips.length && 'set BUS_LIFE_FEEDS to a folder of GTFS zips' }, () => {
  for (const z of zips) {
    const t0 = Date.now();
    const feed = importGtfs(readFileSync(join(dir, z)));
    const ms = Date.now() - t0;
    assert.ok(feed.stops.id.length > 0, z);
    // Pick a weekday inside the timetable's dates.
    let day = Math.max(feed.meta.start || 0, 20261207);
    if (feed.meta.end && day > feed.meta.end) day = feed.meta.end;
    for (let i = 0; i < 7 && !S.runsOn(feed, day); i++) day = S.addDays(day, 1);
    const now = { date: day, secs: 8 * 3600, dow: S.dowOf(day) };
    let withBuses = 0;
    const t1 = Date.now();
    for (let s = 0; s < feed.stops.id.length; s++) {
      if (S.nextDepartures(feed, S.stopGroup(feed, s), now, { limit: 10 }).length) withBuses++;
    }
    const perStop = (Date.now() - t1) / feed.stops.id.length;
    console.log(`${z}: ${feed.meta.name}, ${feed.meta.counts.rows} rows, import ${ms} ms, ${withBuses}/${feed.stops.id.length} stops with buses, ${perStop.toFixed(2)} ms per board`);
    assert.ok(withBuses > 0, z + ' has no stop with buses');
  }
});

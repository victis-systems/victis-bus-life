// Bus Life: answers questions from a loaded timetable. No network, ever.

// ---- Dates and the timetable's own time zone ----
// GTFS times count from the start of the "service day" in the agency's time
// zone, and can run past 24:00 for late-night trips. A rider in another time
// zone still sees the times the bus stop shows.

const fmtCache = new Map();
function partsFmt(tz) {
  let f = fmtCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
    fmtCache.set(tz, f);
  }
  return f;
}

// { date: 20261206, secs: seconds since local midnight, dow: 0=Sunday }
export function localNow(tz, when = new Date()) {
  const p = {};
  for (const x of partsFmt(tz).formatToParts(when)) p[x.type] = x.value;
  const date = +(p.year + p.month + p.day);
  const h = (+p.hour) % 24;
  return { date, secs: h * 3600 + (+p.minute) * 60 + (+p.second), dow: dowOf(date) };
}

export function dowOf(d) {
  return new Date(Date.UTC(Math.floor(d / 10000), Math.floor(d / 100) % 100 - 1, d % 100)).getUTCDay();
}

export function addDays(d, n) {
  const t = new Date(Date.UTC(Math.floor(d / 10000), Math.floor(d / 100) % 100 - 1, d % 100 + n));
  return t.getUTCFullYear() * 10000 + (t.getUTCMonth() + 1) * 100 + t.getUTCDate();
}

export function daysBetween(a, b) {
  const ta = Date.UTC(Math.floor(a / 10000), Math.floor(a / 100) % 100 - 1, a % 100);
  const tb = Date.UTC(Math.floor(b / 10000), Math.floor(b / 100) % 100 - 1, b % 100);
  return Math.round((tb - ta) / 86400000);
}

// ---- Which services run on a date ----
export function servicesOn(feed, date) {
  const cacheKey = '_svc' + date;
  if (feed._cache && feed._cache[cacheKey]) return feed._cache[cacheKey];
  const s = feed.svc;
  const n = s.id.length;
  const on = new Uint8Array(n);
  const dow = dowOf(date);
  for (let i = 0; i < n; i++) {
    let run = s.start[i] && s.end[i] && date >= s.start[i] && date <= s.end[i] && (s.days[i] & (1 << dow)) !== 0;
    if (s.rem[i].length && s.rem[i].includes(date)) run = false;
    if (s.add[i].length && s.add[i].includes(date)) run = true;
    on[i] = run ? 1 : 0;
  }
  feed._cache = feed._cache || {};
  feed._cache[cacheKey] = on;
  return on;
}

// Does the timetable have anything at all on this date?
export function runsOn(feed, date) {
  const on = servicesOn(feed, date);
  for (let i = 0; i < on.length; i++) if (on[i]) return true;
  return false;
}

// ---- Stops ----
// A station (location_type 1) groups its platforms; asking for the station
// means asking for all of them.
export function stopGroup(feed, s) {
  if (!feed._children) {
    const ch = new Map();
    const p = feed.stops.parent;
    for (let i = 0; i < p.length; i++) if (p[i] >= 0) { if (!ch.has(p[i])) ch.set(p[i], []); ch.get(p[i]).push(i); }
    feed._children = ch;
  }
  const kids = feed._children.get(s);
  return kids ? [s, ...kids] : [s];
}

function lowerNames(feed) {
  if (!feed._lower) feed._lower = feed.stops.name.map((n) => fold(n));
  return feed._lower;
}

export function fold(s) {
  return String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
}

// Search stops by name or stop code (the number on the bus stop sign).
// Platforms of a station are folded into the station.
export function searchStops(feed, query, limit = 40) {
  const q = fold(query);
  if (!q) return [];
  const words = q.split(' ');
  const names = lowerNames(feed);
  const out = [];
  const st = feed.stops;
  const raw = String(query).trim().toLowerCase();
  for (let i = 0; i < names.length; i++) {
    if (st.parent[i] >= 0) continue;
    if (!hasDepartures(feed, i)) continue;
    let score = 0;
    const code = (st.code[i] || '').toLowerCase();
    if (code && code === raw) score = 100;
    else if (st.id[i].toLowerCase() === raw) score = 90;
    else {
      const n = names[i];
      let all = true;
      for (const w of words) if (n.indexOf(w) < 0) { all = false; break; }
      if (!all) continue;
      score = n.startsWith(q) ? 60 : (' ' + n).indexOf(' ' + words[0]) >= 0 ? 40 : 20;
    }
    out.push({ s: i, score });
  }
  out.sort((a, b) => b.score - a.score || st.name[a.s].localeCompare(st.name[b.s]));
  return out.slice(0, limit).map((x) => x.s);
}

export function hasDepartures(feed, s) {
  const g = stopGroup(feed, s);
  const off = feed.byStop.off;
  for (const x of g) if (off[x + 1] > off[x]) return true;
  return false;
}

export function distanceM(lat1, lon1, lat2, lon2) {
  const R = 6371000, r = Math.PI / 180;
  const dLat = (lat2 - lat1) * r, dLon = (lon2 - lon1) * r;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}

export function nearStops(feed, lat, lon, limit = 12, maxM = 2000) {
  const st = feed.stops;
  const out = [];
  for (let i = 0; i < st.id.length; i++) {
    if (st.parent[i] >= 0) continue;
    if (!Number.isFinite(st.lat[i])) continue;
    // Cheap box check first.
    if (Math.abs(st.lat[i] - lat) > 0.03) continue;
    const d = distanceM(lat, lon, st.lat[i], st.lon[i]);
    if (d > maxM || !hasDepartures(feed, i)) continue;
    out.push({ s: i, d });
  }
  out.sort((a, b) => a.d - b.d);
  return out.slice(0, limit);
}

// ---- Departures ----
function lowerBound(arr, a, b, v) {
  while (a < b) { const m = (a + b) >> 1; if (arr[m] < v) a = m + 1; else b = m; }
  return a;
}

// Next departures from a stop (and its platforms), starting from `now`
// ({date, secs} in the timetable's time zone). Looks back into yesterday's
// late-night trips and forward into the next days until it has enough.
// Returns [{ trip, route, at: seconds from today's midnight (may be > 86400
// for tomorrow, or a later day), day: the service date, time: GTFS time }].
export function nextDepartures(feed, stops, now, opts = {}) {
  const limit = opts.limit || 30;
  const horizon = opts.horizon || 26 * 3600;
  const routeFilter = opts.route == null ? -1 : opts.route;
  const from = now.secs - (opts.backSecs || 0);
  const bs = feed.byStop, tr = feed.trips;
  const out = [];
  // Service days to look at: yesterday (times past 24:00), today, then up to
  // 7 days ahead for quiet stops.
  for (let dayOff = -1; dayOff <= 7; dayOff++) {
    const day = addDays(now.date, dayOff);
    const on = servicesOn(feed, day);
    const base = dayOff * 86400; // service day start, relative to today's midnight
    const minT = from - base;
    const maxT = from + horizon - base;
    if (maxT < 0) break;
    for (const s of stops) {
      const a = bs.off[s], b = bs.off[s + 1];
      let k = lowerBound(bs.time, a, b, minT);
      for (; k < b; k++) {
        const t = bs.time[k];
        if (t > maxT) break;
        const trip = bs.trip[k];
        if (!on[tr.svc[trip]]) continue;
        const route = tr.route[trip];
        if (routeFilter >= 0 && route !== routeFilter) continue;
        out.push({ trip, route, at: base + t, day, time: t, pos: bs.pos[k] });
      }
    }
    if (out.length >= limit && dayOff >= 0) break;
  }
  out.sort((x, y) => x.at - y.at || x.route - y.route);
  // The same trip can appear twice at a station with two platforms; keep one.
  const seen = new Set();
  const res = [];
  for (const d of out) {
    const key = d.trip + ':' + d.day;
    if (seen.has(key)) continue;
    seen.add(key);
    res.push(d);
    if (res.length >= limit) break;
  }
  return res;
}

// Every departure from a stop on one service date, in order.
export function dayTimetable(feed, stops, date, routeFilter = -1) {
  const on = servicesOn(feed, date);
  const bs = feed.byStop, tr = feed.trips;
  const out = [];
  for (const s of stops) {
    for (let k = bs.off[s]; k < bs.off[s + 1]; k++) {
      const trip = bs.trip[k];
      if (!on[tr.svc[trip]]) continue;
      const route = tr.route[trip];
      if (routeFilter >= 0 && route !== routeFilter) continue;
      out.push({ trip, route, time: bs.time[k], day: date, pos: bs.pos[k] });
    }
  }
  out.sort((x, y) => x.time - y.time || x.route - y.route);
  const seen = new Set();
  return out.filter((d) => (seen.has(d.trip) ? false : (seen.add(d.trip), true)));
}

// Groups departures into "Route 10 to Downtown: 2 min, 14 min, 26 min".
export function groupByLine(feed, deps, perLine = 3) {
  const groups = new Map();
  for (const d of deps) {
    const key = d.route + '|' + headsign(feed, d.trip, d.pos);
    let g = groups.get(key);
    if (!g) { g = { route: d.route, head: headsign(feed, d.trip, d.pos), deps: [] }; groups.set(key, g); }
    if (g.deps.length < perLine) g.deps.push(d);
  }
  return Array.from(groups.values()).sort((a, b) => a.deps[0].at - b.deps[0].at);
}

// Where a trip is going: its headsign, or failing that the last stop's name.
export function headsign(feed, trip, pos) {
  const h = feed.heads[feed.trips.head[trip]];
  if (h) return h;
  const bt = feed.byTrip;
  const last = bt.off[trip + 1] - 1;
  if (last >= bt.off[trip]) return feed.stops.name[bt.stop[last]];
  return '';
}

// The stops of one trip with their times: [{ s, time, here }].
export function tripStops(feed, trip, hereStops) {
  const bt = feed.byTrip;
  const here = new Set(hereStops || []);
  const out = [];
  for (let k = bt.off[trip]; k < bt.off[trip + 1]; k++) {
    const t = bt.time[k];
    out.push({ s: bt.stop[k], time: t, arr: bt.arr[k], here: here.has(bt.stop[k]) });
  }
  return out;
}

// Routes in name order.
export function routeList(feed) {
  const r = feed.routes;
  const idx = r.id.map((_, i) => i);
  idx.sort((a, b) => {
    const x = r.short[a] || r.long[a] || '', y = r.short[b] || r.long[b] || '';
    return x.localeCompare(y, undefined, { numeric: true, sensitivity: 'base' });
  });
  return idx;
}

// The stops a route serves, one list per direction, taken from the trip with
// the most stops in that direction (the full run).
export function routePatterns(feed, route) {
  const tr = feed.trips, bt = feed.byTrip;
  const best = new Map(); // key: direction|headsign -> trip
  for (let t = 0; t < tr.route.length; t++) {
    if (tr.route[t] !== route || !tr.use[t]) continue;
    const len = bt.off[t + 1] - bt.off[t];
    const key = tr.dir[t] >= 0 ? 'd' + tr.dir[t] : 'h' + tr.head[t];
    const cur = best.get(key);
    if (cur === undefined || len > bt.off[cur + 1] - bt.off[cur]) best.set(key, t);
  }
  const out = [];
  for (const t of best.values()) {
    const stops = [];
    for (let k = bt.off[t]; k < bt.off[t + 1]; k++) stops.push(bt.stop[k]);
    out.push({ trip: t, head: headsign(feed, t), stops });
  }
  out.sort((a, b) => a.head.localeCompare(b.head));
  return out;
}

// ---- Words ----
export function fmtClock(secs, use24) {
  let s = ((secs % 86400) + 86400) % 86400;
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
  if (use24) return String(h).padStart(2, '0') + ':' + String(m).padStart(2, '0');
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return h12 + ':' + String(m).padStart(2, '0') + (h < 12 ? ' AM' : ' PM');
}

// "Now", "in 1 min", "in 14 min", "in 1 h 20 min"
export function fmtUntil(secs) {
  if (secs < 30) return 'Now';
  const m = Math.round(secs / 60);
  if (m < 60) return 'in ' + m + ' min';
  const h = Math.floor(m / 60), r = m % 60;
  return 'in ' + h + ' h' + (r ? ' ' + r + ' min' : '');
}

export function fmtDate(d, opts = { weekday: 'short', month: 'short', day: 'numeric' }) {
  const t = new Date(Date.UTC(Math.floor(d / 10000), Math.floor(d / 100) % 100 - 1, d % 100, 12));
  return t.toLocaleDateString(undefined, { ...opts, timeZone: 'UTC' });
}

export function routeLabel(feed, r) {
  return feed.routes.short[r] || feed.routes.long[r] || feed.routes.id[r];
}

const MODES = { 0: 'Tram', 1: 'Subway', 2: 'Train', 3: 'Bus', 4: 'Ferry', 5: 'Cable car', 6: 'Gondola', 7: 'Funicular', 11: 'Trolleybus', 12: 'Monorail' };
export function routeMode(feed, r) {
  const t = feed.routes.type[r];
  if (MODES[t]) return MODES[t];
  if (t >= 100 && t < 200) return 'Train';
  if (t >= 200 && t < 300) return 'Coach';
  if (t >= 400 && t < 500) return 'Subway';
  if (t >= 700 && t < 800) return 'Bus';
  if (t >= 900 && t < 1000) return 'Tram';
  if (t >= 1000 && t < 1100) return 'Ferry';
  return 'Bus';
}

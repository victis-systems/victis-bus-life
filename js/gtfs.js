// Bus Life: turns a GTFS zip into a compact timetable that answers "when is the
// next bus?" with no connection.
//
// importGtfs(zipBytes, { onProgress, name, source }) returns a feed object made
// of plain arrays and typed arrays, ready to keep in IndexedDB as it is.
import { listZip, readZipText, ZipError } from './zip.js';
import { CsvStream, parseTime, parseDate } from './csv.js';

export const FORMAT = 1;
// Rows past this are refused with a plain message instead of running the phone
// out of memory. Most city bus timetables have well under 5 million.
export const MAX_ROWS = 12000000;
// Timetables that repeat "every 10 minutes" are written out in full, up to this
// many extra rows.
const MAX_FREQ_ROWS = 3000000;

export class GtfsError extends Error {
  constructor(code, detail) { super(code); this.code = code; this.detail = detail || ''; }
}

class Grow {
  constructor(Type, n = 1024) { this.Type = Type; this.a = new Type(n); this.n = 0; }
  push(v) {
    if (this.n === this.a.length) {
      const b = new this.Type(this.a.length * 2);
      b.set(this.a);
      this.a = b;
    }
    this.a[this.n++] = v;
  }
  done() { return this.a.slice(0, this.n); }
}

function readTable(bytes, files, base, onRow, onProgress) {
  const f = files.find((x) => x.base === base);
  if (!f) return null;
  let csv;
  csv = new CsvStream((fields) => onRow(fields, csv));
  readZipText(bytes, f, (t) => csv.push(t), onProgress);
  csv.end();
  return csv;
}

// Column lookup helper: c('stop_id') gives the field index or -1.
function colsOf(csv) { return (name) => csv.col(name); }
function get(fields, i) { return i >= 0 && i < fields.length ? fields[i].trim() : ''; }

export function importGtfs(input, opts = {}) {
  try {
    return importInner(input, opts);
  } catch (e) {
    if (e instanceof GtfsError) throw e;
    if (e instanceof ZipError) throw new GtfsError(e.message || 'broken-zip');
    // Allocation failures: the phone hasn't the memory for this file.
    if (e instanceof RangeError) throw new GtfsError('too-big-phone', String(e.message || ''));
    throw new GtfsError('bad-file', String((e && e.message) || e));
  }
}

function importInner(input, opts) {
  const onProgress = opts.onProgress || (() => {});
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  let files;
  try {
    files = listZip(bytes);
  } catch (e) {
    throw new GtfsError(e instanceof ZipError ? e.message : 'not-zip');
  }
  const has = (b) => files.some((f) => f.base === b);
  for (const need of ['stops.txt', 'routes.txt', 'trips.txt', 'stop_times.txt']) {
    if (!has(need)) {
      if (files.some((f) => f.base.endsWith('.zip'))) throw new GtfsError('zip-in-zip');
      throw new GtfsError('missing-file', need);
    }
  }
  if (!has('calendar.txt') && !has('calendar_dates.txt')) throw new GtfsError('missing-file', 'calendar.txt');
  const stF = files.find((f) => f.base === 'stop_times.txt');
  if (stF.encrypted) throw new GtfsError('encrypted');

  // Progress: the small files count for 10%, stop_times for 80%, the rest 10%.
  const step = (stage, frac) => onProgress({ stage, frac: Math.max(0, Math.min(1, frac)) });

  // ---- agency.txt ----
  const agencies = [];
  const agencyIx = new Map();
  readTable(bytes, files, 'agency.txt', (r, csv) => {
    const c = colsOf(csv);
    const id = get(r, c('agency_id'));
    agencyIx.set(id, agencies.length);
    agencies.push({ id, name: get(r, c('agency_name')), url: get(r, c('agency_url')), tz: get(r, c('agency_timezone')), phone: get(r, c('agency_phone')) });
  });
  step('agency', 0.01);

  // ---- feed_info.txt ----
  let feedInfo = null;
  readTable(bytes, files, 'feed_info.txt', (r, csv) => {
    if (feedInfo) return;
    const c = colsOf(csv);
    feedInfo = {
      publisher: get(r, c('feed_publisher_name')),
      start: parseDate(get(r, c('feed_start_date'))),
      end: parseDate(get(r, c('feed_end_date'))),
      version: get(r, c('feed_version')),
    };
  });

  // ---- stops.txt ----
  const stopIx = new Map();
  const sId = [], sName = [], sCode = [], sParentId = [];
  const sLat = new Grow(Float64Array), sLon = new Grow(Float64Array), sType = new Grow(Uint8Array);
  readTable(bytes, files, 'stops.txt', (r, csv) => {
    const c = colsOf(csv);
    const id = get(r, c('stop_id'));
    if (!id || stopIx.has(id)) return;
    const type = parseInt(get(r, c('location_type')), 10) || 0;
    // Entrances, generic nodes and boarding areas are not places a bus leaves from.
    if (type >= 2) return;
    stopIx.set(id, sId.length);
    sId.push(id);
    sName.push(get(r, c('stop_name')) || get(r, c('tts_stop_name')) || id);
    sCode.push(get(r, c('stop_code')));
    const lat = parseFloat(get(r, c('stop_lat')));
    const lon = parseFloat(get(r, c('stop_lon')));
    sLat.push(Number.isFinite(lat) ? lat : NaN);
    sLon.push(Number.isFinite(lon) ? lon : NaN);
    sType.push(type);
    sParentId.push(get(r, c('parent_station')));
  });
  const nStops = sId.length;
  if (!nStops) throw new GtfsError('no-stops');
  const sParent = new Int32Array(nStops).fill(-1);
  for (let i = 0; i < nStops; i++) {
    const p = sParentId[i];
    if (p && stopIx.has(p)) sParent[i] = stopIx.get(p);
  }
  step('stops', 0.04);

  // ---- routes.txt ----
  const routeIx = new Map();
  const routes = { id: [], short: [], long: [], color: [], text: [], type: [], agency: [], desc: [] };
  readTable(bytes, files, 'routes.txt', (r, csv) => {
    const c = colsOf(csv);
    const id = get(r, c('route_id'));
    if (!id || routeIx.has(id)) return;
    routeIx.set(id, routes.id.length);
    routes.id.push(id);
    routes.short.push(get(r, c('route_short_name')));
    routes.long.push(get(r, c('route_long_name')));
    routes.desc.push(get(r, c('route_desc')).slice(0, 200));
    routes.color.push(cleanColor(get(r, c('route_color'))));
    routes.text.push(cleanColor(get(r, c('route_text_color'))));
    routes.type.push(parseInt(get(r, c('route_type')), 10) || 3);
    const a = get(r, c('agency_id'));
    routes.agency.push(agencyIx.has(a) ? agencyIx.get(a) : 0);
  });
  if (!routes.id.length) throw new GtfsError('no-routes');
  step('routes', 0.05);

  // ---- calendar.txt / calendar_dates.txt ----
  const svcIx = new Map();
  const svc = { id: [], days: [], start: [], end: [], add: [], rem: [] };
  const svcOf = (id) => {
    let i = svcIx.get(id);
    if (i === undefined) {
      i = svc.id.length;
      svcIx.set(id, i);
      svc.id.push(id); svc.days.push(0); svc.start.push(0); svc.end.push(0); svc.add.push([]); svc.rem.push([]);
    }
    return i;
  };
  const dayCols = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
  readTable(bytes, files, 'calendar.txt', (r, csv) => {
    const c = colsOf(csv);
    const id = get(r, c('service_id'));
    if (!id) return;
    const i = svcOf(id);
    let mask = 0;
    // Bit 0 = Sunday ... bit 6 = Saturday, like Date.getDay().
    dayCols.forEach((d, k) => { if (get(r, c(d)) === '1') mask |= 1 << ((k + 1) % 7); });
    svc.days[i] = mask;
    svc.start[i] = parseDate(get(r, c('start_date')));
    svc.end[i] = parseDate(get(r, c('end_date')));
  });
  readTable(bytes, files, 'calendar_dates.txt', (r, csv) => {
    const c = colsOf(csv);
    const id = get(r, c('service_id'));
    const d = parseDate(get(r, c('date')));
    if (!id || !d) return;
    const i = svcOf(id);
    const t = get(r, c('exception_type'));
    if (t === '1') svc.add[i].push(d);
    else if (t === '2') svc.rem[i].push(d);
  });
  step('calendar', 0.07);

  // ---- trips.txt ----
  const tripIx = new Map();
  const tRoute = new Grow(Int32Array), tSvc = new Grow(Int32Array), tHead = new Grow(Int32Array), tDir = new Grow(Int8Array);
  const tShort = [];
  const heads = [''];
  const headIx = new Map([['', 0]]);
  readTable(bytes, files, 'trips.txt', (r, csv) => {
    const c = colsOf(csv);
    const id = get(r, c('trip_id'));
    const rt = routeIx.get(get(r, c('route_id')));
    if (!id || rt === undefined || tripIx.has(id)) return;
    tripIx.set(id, tRoute.n);
    tRoute.push(rt);
    tSvc.push(svcOf(get(r, c('service_id'))));
    const h = get(r, c('trip_headsign'));
    let hi = headIx.get(h);
    if (hi === undefined) { hi = heads.length; heads.push(h); headIx.set(h, hi); }
    tHead.push(hi);
    const d = get(r, c('direction_id'));
    tDir.push(d === '0' ? 0 : d === '1' ? 1 : -1);
    tShort.push(get(r, c('trip_short_name')));
  });
  if (!tRoute.n) throw new GtfsError('no-trips');
  step('trips', 0.1);

  // ---- stop_times.txt (the big one) ----
  const rTrip = new Grow(Int32Array, 1 << 16), rStop = new Grow(Int32Array, 1 << 16);
  const rTime = new Grow(Int32Array, 1 << 16), rArr = new Grow(Int32Array, 1 << 16);
  const rSeq = new Grow(Int32Array, 1 << 16), rFlag = new Grow(Uint8Array, 1 << 16);
  let cTrip, cStop, cArr, cDep, cSeq, cPick, cDrop, ready = false;
  let skipped = 0;
  readTable(bytes, files, 'stop_times.txt', (r, csv) => {
    if (!ready) {
      cTrip = csv.col('trip_id'); cStop = csv.col('stop_id'); cArr = csv.col('arrival_time'); cDep = csv.col('departure_time');
      cSeq = csv.col('stop_sequence'); cPick = csv.col('pickup_type'); cDrop = csv.col('drop_off_type');
      if (cTrip < 0 || cStop < 0) throw new GtfsError('bad-file', 'stop_times.txt');
      ready = true;
    }
    const t = tripIx.get(r[cTrip] && r[cTrip].trim());
    const s = stopIx.get(r[cStop] && r[cStop].trim());
    if (t === undefined || s === undefined) { skipped++; return; }
    if (rTrip.n >= MAX_ROWS) throw new GtfsError('too-big');
    const arr = cArr >= 0 ? parseTime(r[cArr]) : -1;
    const dep = cDep >= 0 ? parseTime(r[cDep]) : -1;
    rTrip.push(t);
    rStop.push(s);
    rTime.push(dep >= 0 ? dep : arr);
    rArr.push(arr >= 0 ? arr : dep);
    rSeq.push(cSeq >= 0 ? parseInt(r[cSeq], 10) || 0 : rSeq.n);
    let fl = 0;
    if (cPick >= 0 && (r[cPick] || '').trim() === '1') fl |= 1; // no pickup here
    if (cDrop >= 0 && (r[cDrop] || '').trim() === '1') fl |= 2; // no drop off here
    rFlag.push(fl);
  }, (done, total) => step('times', 0.1 + 0.75 * (done / total)));
  let nRows = rTrip.n;
  if (!nRows) throw new GtfsError('no-times');

  const nTrips0 = tRoute.n;
  // Sort rows by trip, then by stop_sequence (bucket by trip first).
  let tripOff = new Int32Array(nTrips0 + 1);
  for (let i = 0; i < nRows; i++) tripOff[rTrip.a[i] + 1]++;
  for (let i = 0; i < nTrips0; i++) tripOff[i + 1] += tripOff[i];
  let order = new Int32Array(nRows);
  {
    const fill = tripOff.slice(0, nTrips0);
    for (let i = 0; i < nRows; i++) order[fill[rTrip.a[i]]++] = i;
  }
  for (let t = 0; t < nTrips0; t++) {
    const a = tripOff[t], b = tripOff[t + 1];
    if (b - a < 2) continue;
    let sorted = true;
    for (let k = a + 1; k < b; k++) if (rSeq.a[order[k]] < rSeq.a[order[k - 1]]) { sorted = false; break; }
    if (!sorted) {
      const part = Array.from(order.subarray(a, b)).sort((x, y) => rSeq.a[x] - rSeq.a[y]);
      order.set(part, a);
    }
  }
  step('sort', 0.88);

  // Trip-ordered copies of the rows.
  let byTripStop = new Int32Array(nRows), byTripTime = new Int32Array(nRows), byTripArr = new Int32Array(nRows), byTripFlag = new Uint8Array(nRows);
  for (let k = 0; k < nRows; k++) {
    const i = order[k];
    byTripStop[k] = rStop.a[i];
    byTripTime[k] = rTime.a[i];
    byTripArr[k] = rArr.a[i];
    byTripFlag[k] = rFlag.a[i];
  }
  order = null;

  // Fill in stops with no time (GTFS only requires times at timepoints) by
  // spacing them evenly between the known times. Trips with fewer than two
  // known times can't be placed and are dropped from the boards.
  const tripOk = new Uint8Array(nTrips0);
  for (let t = 0; t < nTrips0; t++) {
    const a = tripOff[t], b = tripOff[t + 1];
    let known = 0;
    for (let k = a; k < b; k++) if (byTripTime[k] >= 0) known++;
    if (known < 1 || (known < 2 && b - a > 1)) continue;
    let prev = -1;
    for (let k = a; k < b; k++) {
      if (byTripTime[k] >= 0) {
        if (prev >= 0 && k - prev > 1) {
          const t0 = byTripTime[prev], t1 = byTripArr[k] >= 0 ? byTripArr[k] : byTripTime[k];
          for (let j = prev + 1; j < k; j++) {
            const v = Math.round(t0 + ((t1 - t0) * (j - prev)) / (k - prev));
            byTripTime[j] = v; byTripArr[j] = v;
          }
        }
        prev = k;
      }
    }
    // Leading or trailing stops with no time can't be placed.
    let first = a; while (first < b && byTripTime[first] < 0) first++;
    let last = b - 1; while (last >= a && byTripTime[last] < 0) last--;
    if (first !== a || last !== b - 1) {
      for (let k = a; k < b; k++) if (byTripTime[k] < 0) byTripFlag[k] |= 4; // unplaced
    }
    tripOk[t] = 1;
  }

  // ---- frequencies.txt: "every 12 minutes from 6:00 to 9:00" ----
  const freq = [];
  readTable(bytes, files, 'frequencies.txt', (r, csv) => {
    const c = colsOf(csv);
    const t = tripIx.get(get(r, c('trip_id')));
    const a = parseTime(get(r, c('start_time')));
    const b = parseTime(get(r, c('end_time')));
    const h = parseInt(get(r, c('headway_secs')), 10);
    if (t === undefined || a < 0 || b <= a || !(h > 0)) return;
    freq.push([t, a, b, h]);
  });
  const template = new Uint8Array(nTrips0);
  let extraTrips = 0;
  const extraTripFrom = [];
  const extraTripShift = [];
  if (freq.length) {
    let extraRows = 0;
    for (const [t, a, b, h] of freq) {
      if (!tripOk[t]) continue;
      template[t] = 1;
      const len = tripOff[t + 1] - tripOff[t];
      const base = byTripTime[tripOff[t]];
      for (let st = a; st < b; st += h) {
        if (extraRows + len > MAX_FREQ_ROWS) break;
        extraTripFrom.push(t);
        extraTripShift.push(st - base);
        extraRows += len;
        extraTrips++;
      }
    }
    if (extraTrips) {
      const nT = nTrips0 + extraTrips;
      const newOff = new Int32Array(nT + 1);
      newOff.set(tripOff);
      for (let e = 0; e < extraTrips; e++) {
        const t = extraTripFrom[e];
        newOff[nTrips0 + e + 1] = newOff[nTrips0 + e] + (tripOff[t + 1] - tripOff[t]);
      }
      const total = newOff[nT];
      const grow = (old, Type) => { const x = new Type(total); x.set(old); return x; };
      byTripStop = grow(byTripStop, Int32Array);
      byTripTime = grow(byTripTime, Int32Array);
      byTripArr = grow(byTripArr, Int32Array);
      byTripFlag = grow(byTripFlag, Uint8Array);
      for (let e = 0; e < extraTrips; e++) {
        const t = extraTripFrom[e], sh = extraTripShift[e];
        const a = tripOff[t], b = tripOff[t + 1], o = newOff[nTrips0 + e];
        for (let k = a; k < b; k++) {
          byTripStop[o + k - a] = byTripStop[k];
          byTripTime[o + k - a] = byTripTime[k] + sh;
          byTripArr[o + k - a] = byTripArr[k] + sh;
          byTripFlag[o + k - a] = byTripFlag[k];
        }
        tRoute.push(tRoute.a[t]); tSvc.push(tSvc.a[t]); tHead.push(tHead.a[t]); tDir.push(tDir.a[t]); tShort.push(tShort[t]);
      }
      tripOff = newOff;
      nRows = total;
    }
  }
  const nTrips = tRoute.n;
  const tripUse = new Uint8Array(nTrips);
  for (let t = 0; t < nTrips; t++) tripUse[t] = t < nTrips0 ? (tripOk[t] && !template[t] ? 1 : 0) : 1;
  step('frequencies', 0.9);

  // Trips that are only a single stop are not useful on a board.
  // Build the per-stop departure list: every row where you can get on, except
  // the last stop of each trip (the bus ends there).
  const stopCount = new Int32Array(nStops + 1);
  const boardable = (t, k) => {
    if (!tripUse[t]) return false;
    if (k === tripOff[t + 1] - 1) return false; // last stop
    const f = byTripFlag[k];
    return (f & 1) === 0 && (f & 4) === 0;
  };
  for (let t = 0; t < nTrips; t++) {
    for (let k = tripOff[t]; k < tripOff[t + 1]; k++) if (boardable(t, k)) stopCount[byTripStop[k] + 1]++;
  }
  for (let i = 0; i < nStops; i++) stopCount[i + 1] += stopCount[i];
  const nDep = stopCount[nStops];
  const depTime = new Int32Array(nDep), depTrip = new Int32Array(nDep), depPos = new Int32Array(nDep);
  {
    const fill = stopCount.slice(0, nStops);
    for (let t = 0; t < nTrips; t++) {
      for (let k = tripOff[t]; k < tripOff[t + 1]; k++) {
        if (!boardable(t, k)) continue;
        const j = fill[byTripStop[k]]++;
        depTime[j] = byTripTime[k];
        depTrip[j] = t;
        depPos[j] = k - tripOff[t];
      }
    }
  }
  // Sort each stop's departures by time.
  for (let s = 0; s < nStops; s++) {
    const a = stopCount[s], b = stopCount[s + 1];
    if (b - a < 2) continue;
    const idx = new Array(b - a);
    for (let k = 0; k < b - a; k++) idx[k] = a + k;
    idx.sort((x, y) => depTime[x] - depTime[y] || depTrip[x] - depTrip[y]);
    const tt = idx.map((x) => depTime[x]), tr = idx.map((x) => depTrip[x]), ps = idx.map((x) => depPos[x]);
    depTime.set(tt, a); depTrip.set(tr, a); depPos.set(ps, a);
  }
  step('boards', 0.97);

  // Which routes stop at each stop (for search results and the stop page).
  const stopRoutesSet = Array.from({ length: nStops }, () => new Set());
  for (let s = 0; s < nStops; s++) {
    for (let k = stopCount[s]; k < stopCount[s + 1]; k++) stopRoutesSet[s].add(tRoute.a[depTrip[k]]);
  }
  const stopRoutes = stopRoutesSet.map((set) => Array.from(set).sort((x, y) => routeSort(routes, x, y)));

  // Dates covered.
  let minD = 99999999, maxD = 0;
  for (let i = 0; i < svc.id.length; i++) {
    if (svc.start[i]) minD = Math.min(minD, svc.start[i]);
    if (svc.end[i]) maxD = Math.max(maxD, svc.end[i]);
    for (const d of svc.add[i]) { minD = Math.min(minD, d); maxD = Math.max(maxD, d); }
  }
  if (feedInfo && feedInfo.end) maxD = maxD ? Math.min(maxD, feedInfo.end) || maxD : feedInfo.end;
  if (minD === 99999999) minD = 0;

  const tz = (agencies.find((a) => a.tz) || {}).tz || opts.fallbackTz || 'UTC';
  const name = opts.name || (agencies.length ? agencies.map((a) => a.name).filter(Boolean).slice(0, 3).join(', ') : '') || (feedInfo && feedInfo.publisher) || 'Timetable';
  step('done', 1);
  return {
    format: FORMAT,
    meta: {
      name,
      tz: validTz(tz) ? tz : 'UTC',
      agencies,
      start: minD,
      end: maxD,
      version: feedInfo ? feedInfo.version : '',
      source: opts.source || '',
      loadedAt: opts.now || Date.now(),
      counts: { stops: nStops, routes: routes.id.length, trips: nTrips, rows: nRows, departures: nDep, skipped },
    },
    stops: { id: sId, name: sName, code: sCode, lat: sLat.done(), lon: sLon.done(), parent: sParent, type: sType.done(), routes: stopRoutes },
    routes,
    heads,
    trips: { route: tRoute.done(), svc: tSvc.done(), head: tHead.done(), dir: tDir.done(), short: tShort, use: tripUse },
    svc: { id: svc.id, days: svc.days, start: svc.start, end: svc.end, add: svc.add, rem: svc.rem },
    byStop: { off: stopCount, time: depTime, trip: depTrip, pos: depPos },
    byTrip: { off: tripOff, stop: byTripStop, time: byTripTime, arr: byTripArr },
  };
}

function cleanColor(s) {
  const t = (s || '').replace(/^#/, '').trim();
  return /^[0-9a-fA-F]{6}$/.test(t) ? t.toUpperCase() : '';
}

function validTz(tz) {
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return true; } catch { return false; }
}

// Natural order for route names: 2, 10, 10A, 22, Blue.
export function routeSort(routes, a, b) {
  const x = routes.short[a] || routes.long[a] || '', y = routes.short[b] || routes.long[b] || '';
  return x.localeCompare(y, undefined, { numeric: true, sensitivity: 'base' });
}

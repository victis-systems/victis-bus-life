// Bus Life: the "find my city" list of transit agencies.
//
// It comes from MobilityData's Mobility Database catalog (Apache-2.0), a free
// public list kept on GitHub. A fresh copy is built every Sunday
// (npm run update-catalog) and ships inside Bus Life as catalog.json, so the
// list works with no internet. Someone who wants a newer copy sooner can tap
// "Update the list now" in More, and the phone builds it from the same source.
//
// Only each agency's own download address is kept. The catalog's "latest"
// mirror is hosted on Google Cloud Storage, so it is never used (Victis rule:
// no Google).

export const CATALOG_SOURCE = 'MobilityData mobility-database-catalogs (Apache-2.0)';
export const CATALOG_PAGE = 'https://github.com/MobilityData/mobility-database-catalogs';
export const CATALOG_ZIP = 'https://codeload.github.com/MobilityData/mobility-database-catalogs/zip/refs/heads/main';
// A downloaded list with fewer agencies than this is treated as broken, so a
// bad download can never wipe out the list people search.
export const MIN_FEEDS = 500;

const BAD_HOST = /(^|\.)(google|googleapis|googleusercontent|gstatic|goo\.gl|firebase|firebaseapp|appspot)\./i;

// True for the catalog's GTFS schedule entries, with or without the folder
// that GitHub's zip puts in front.
export function isScheduleEntry(name) {
  return /(^|\/)catalogs\/sources\/gtfs\/schedule\/[^/]+\.json$/i.test(String(name));
}

// One catalog entry (parsed JSON) -> a list row, or null to leave it out.
export function catalogRow(j) {
  if (!j || typeof j !== 'object') return null;
  const st = String(j.status || 'active').trim();
  if (st === 'deprecated' || st === 'inactive' || st === 'development') return null;
  const u = j.urls || {};
  const url = String(u.direct_download || '').trim();
  if (!/^https?:\/\//i.test(url)) return null;
  if (u.authentication_type && String(u.authentication_type) !== '0') return null;
  let host = '';
  try { host = new URL(url).hostname; } catch { return null; }
  if (!host || BAD_HOST.test(host + '.') || /drive\.google|docs\.google/i.test(url)) return null;
  const id = Number(j.mdb_source_id);
  if (!Number.isFinite(id)) return null;
  const loc = j.location || {};
  const bb = loc.bounding_box || {};
  const row = {
    id,
    p: String(j.provider || '').trim(),
    n: String(j.name || '').trim(),
    c: String(loc.country_code || '').trim(),
    s: String(loc.subdivision_name || '').trim(),
    m: String(loc.municipality || '').trim(),
    u: url,
  };
  if (!row.p) return null;
  const box = [bb.minimum_latitude, bb.minimum_longitude, bb.maximum_latitude, bb.maximum_longitude];
  if (box.every((x) => Number.isFinite(x))) row.b = box.map((x) => Math.round(x * 1000) / 1000);
  return row;
}

// Rows -> the catalog document that catalog.json holds.
export function finishCatalog(rows, made) {
  const feeds = rows.filter(Boolean).slice();
  feeds.sort((a, b) => (a.c + a.s + a.m + a.p).localeCompare(b.c + b.s + b.m + b.p));
  return { source: CATALOG_SOURCE, made: made || new Date().toISOString().slice(0, 10), feeds };
}

// Checks a catalog document before Bus Life uses or keeps it.
export function validCatalog(doc, min = 1) {
  return !!(doc && Array.isArray(doc.feeds) && doc.feeds.length >= min && typeof doc.made === 'string'
    && doc.feeds.every((f) => f && typeof f.p === 'string' && typeof f.u === 'string' && /^https?:\/\//i.test(f.u)));
}

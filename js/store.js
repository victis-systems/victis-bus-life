// Bus Life: keeps timetables on this device (IndexedDB) and small settings in
// localStorage. Nothing is ever sent anywhere.

const DB = 'busLife';
const VER = 1;
const SETTINGS = 'busLife.v1';

function open() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, VER);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('feeds')) db.createObjectStore('feeds');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error('blocked'));
  });
}

function tx(db, stores, mode, fn) {
  return new Promise((resolve, reject) => {
    const t = db.transaction(stores, mode);
    let out;
    t.oncomplete = () => resolve(out);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error || new Error('aborted'));
    out = fn(t);
  });
}

function req2p(r) {
  return new Promise((resolve, reject) => { r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
}

// Strips the in-memory caches before saving.
function plain(feed) {
  const out = {};
  for (const k of Object.keys(feed)) if (k[0] !== '_') out[k] = feed[k];
  return out;
}

export async function saveFeed(id, feed) {
  const db = await open();
  try {
    await tx(db, ['meta', 'feeds'], 'readwrite', (t) => {
      t.objectStore('feeds').put(plain(feed), id);
      t.objectStore('meta').put({ id, ...feed.meta });
    });
  } finally { db.close(); }
}

export async function listFeeds() {
  return (await allMetas()).filter((m) => !m.deletedAt);
}

async function allMetas() {
  const db = await open();
  try {
    const t = db.transaction(['meta'], 'readonly');
    return await req2p(t.objectStore('meta').getAll());
  } finally { db.close(); }
}

// Delete protection (Derek, 2026-12-08: "Add it to all apps"). A removed
// timetable is too big for Recently deleted's own storage, so it stays here,
// marked with the time it was removed (meta.deletedAt), for as long as
// Recently deleted holds it (30 days, or until "Empty now"). listFeeds()
// leaves marked ones out. Importing the same timetable again replaces the
// mark (saveFeed writes a fresh meta).
export async function listRemovedFeeds() {
  return (await allMetas()).filter((m) => m.deletedAt);
}

// Runs fn(metaRecord, metaStore, feedsStore) inside one readwrite transaction.
async function withMeta(id, fn) {
  const db = await open();
  try {
    return await new Promise((resolve, reject) => {
      const t = db.transaction(['meta', 'feeds'], 'readwrite');
      let out;
      t.oncomplete = () => resolve(out);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error || new Error('aborted'));
      const meta = t.objectStore('meta');
      const r = meta.get(id);
      r.onsuccess = () => { out = fn(r.result || null, meta, t.objectStore('feeds')); };
    });
  } finally { db.close(); }
}

export async function markFeedRemoved(id, at) {
  const ok = await withMeta(id, (m, meta) => {
    if (!m) return false;
    meta.put({ ...m, deletedAt: at });
    return true;
  });
  if (!ok) throw new Error('gone');
}

// 'back' once it's back, 'live' if it's already here (imported again), 'gone' if it isn't on this device any more.
export function unmarkFeedRemoved(id, at) {
  return withMeta(id, (m, meta) => {
    if (!m) return 'gone';
    if (!m.deletedAt) return 'live';
    if (m.deletedAt !== at) return 'gone';
    const copy = { ...m };
    delete copy.deletedAt;
    meta.put(copy);
    return 'back';
  });
}

// Deletes a removed timetable for good, only if it still carries that same mark.
export function purgeRemovedFeed(id, at) {
  return withMeta(id, (m, meta, feeds) => {
    if (!m || !m.deletedAt || m.deletedAt !== at) return false;
    meta.delete(id);
    feeds.delete(id);
    return true;
  });
}

export async function loadFeed(id) {
  const db = await open();
  try {
    const t = db.transaction(['feeds'], 'readonly');
    const f = await req2p(t.objectStore('feeds').get(id));
    if (f) f.id = id;
    return f || null;
  } finally { db.close(); }
}

export async function deleteFeed(id) {
  const db = await open();
  try {
    await tx(db, ['meta', 'feeds'], 'readwrite', (t) => {
      t.objectStore('feeds').delete(id);
      t.objectStore('meta').delete(id);
    });
  } finally { db.close(); }
}

// Ask the browser not to clear the timetables when space runs low.
export async function askToKeep() {
  try { if (navigator.storage && navigator.storage.persist) return await navigator.storage.persist(); } catch { /* ignore */ }
  return false;
}

export async function spaceInfo() {
  try { if (navigator.storage && navigator.storage.estimate) return await navigator.storage.estimate(); } catch { /* ignore */ }
  return null;
}

const DEFAULTS = {
  favorites: [], // [{ feed, stop (stop_id), name }]
  recent: [],
  use24: null, // null = follow the phone
  text: 'normal', // normal | large | xl
  theme: 'auto', // auto | dark | light
  seenWelcome: false,
};

export function loadSettings() {
  try {
    const s = JSON.parse(localStorage.getItem(SETTINGS) || '{}');
    return { ...DEFAULTS, ...s, favorites: Array.isArray(s.favorites) ? s.favorites : [], recent: Array.isArray(s.recent) ? s.recent : [] };
  } catch {
    return { ...DEFAULTS };
  }
}

export function saveSettings(s) {
  try { localStorage.setItem(SETTINGS, JSON.stringify(s)); return true; } catch { return false; }
}

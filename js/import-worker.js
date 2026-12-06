// Bus Life: reads a timetable file in the background so the screen stays
// responsive. Gets { bytes, name, source, id }, saves the result to IndexedDB
// itself, and sends back only the summary.
import { importGtfs, GtfsError } from './gtfs.js';
import { saveFeed } from './store.js';

self.onmessage = async (ev) => {
  const { bytes, name, source, id } = ev.data || {};
  try {
    let last = 0;
    const feed = importGtfs(bytes, {
      name, source,
      onProgress: (p) => {
        const now = Date.now();
        if (now - last > 150 || p.frac === 1) { last = now; self.postMessage({ type: 'progress', ...p }); }
      },
    });
    self.postMessage({ type: 'progress', stage: 'saving', frac: 1 });
    await saveFeed(id, feed);
    self.postMessage({ type: 'done', id, meta: feed.meta });
  } catch (e) {
    const code = e instanceof GtfsError ? e.code : (e && /quota/i.test(String(e.name || e.message)) ? 'no-space' : 'failed');
    self.postMessage({ type: 'error', code, detail: (e && e.detail) || String((e && e.message) || e) });
  }
};

// Tells the page this worker loaded, so the file is only handed over once it
// can be read here (if loading fails, the page reads it itself).
self.postMessage({ type: 'ready' });

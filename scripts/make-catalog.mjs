// Builds catalog.json (the offline "find my city" list) from a local copy of the
// MobilityData mobility-database-catalogs repo (Apache-2.0).
// Usage: node scripts/make-catalog.mjs <path-to-mobility-database-catalogs>
// The rules for which agencies are kept live in js/catalog.js, which the app
// also uses when someone taps "Update the list now".
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { catalogRow, finishCatalog, validCatalog, MIN_FEEDS } from '../js/catalog.js';

const root = process.argv[2];
if (!root) { console.error('usage: node scripts/make-catalog.mjs <catalog repo>'); process.exit(1); }
const dir = path.join(root, 'catalogs/sources/gtfs/schedule');
const rows = [];
for (const f of fs.readdirSync(dir).sort()) {
  if (!f.endsWith('.json')) continue;
  try { rows.push(catalogRow(JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')))); } catch { /* skip a broken entry */ }
}
const doc = finishCatalog(rows);
if (!validCatalog(doc, MIN_FEEDS)) {
  console.error(`Only ${doc.feeds.length} agencies found, so catalog.json was left as it was.`);
  process.exit(1);
}
const out = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'catalog.json');
fs.writeFileSync(out, JSON.stringify(doc));
console.log(`catalog.json: ${doc.feeds.length} feeds, made ${doc.made}`);

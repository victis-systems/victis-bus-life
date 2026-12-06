// The Sunday refresh of the built-in agency list: downloads MobilityData's
// catalog (Apache-2.0) into a temporary folder, rebuilds catalog.json, then
// removes the temporary folder. Run it before each Sunday push:
//   npm run update-catalog
// Needs git. Changes nothing if the new list looks broken. core.longpaths: some catalog file names are too long
// for Windows' default path limit.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CATALOG_PAGE } from '../js/catalog.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bus-life-catalog-'));
try {
  const repo = path.join(tmp, 'catalogs');
  execFileSync('git', ['-c', 'core.longpaths=true', 'clone', '--depth', '1', '--quiet', CATALOG_PAGE + '.git', repo], { stdio: 'inherit' });
  execFileSync(process.execPath, [path.join(here, 'make-catalog.mjs'), repo], { stdio: 'inherit' });
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

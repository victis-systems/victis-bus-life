// The agency list rules (js/catalog.js), shared by the Sunday refresh script
// and the "Update the list now" button.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { catalogRow, finishCatalog, validCatalog, isScheduleEntry, MIN_FEEDS, CATALOG_ZIP, CATALOG_PAGE } from '../js/catalog.js';

import { entry } from './fixture.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');


test('keeps an ordinary agency and only its own download address', () => {
  const r = catalogRow(entry(7));
  assert.equal(r.id, 7);
  assert.equal(r.p, 'Agency 7');
  assert.equal(r.u, 'https://agency7.example.org/gtfs.zip');
  assert.deepEqual(r.b, [39.123, -76.555, 39.4, -76.2]);
  assert.ok(!JSON.stringify(r).includes('googleapis'), 'the Google mirror is never kept');
});

test('leaves out what Bus Life can\'t use', () => {
  assert.equal(catalogRow(entry(1, { status: 'deprecated' })), null);
  assert.equal(catalogRow(entry(2, { status: 'inactive' })), null);
  assert.equal(catalogRow(entry(3, { urls: { direct_download: '' } })), null);
  assert.equal(catalogRow(entry(4, { urls: { direct_download: 'ftp://x.org/a.zip' } })), null);
  assert.equal(catalogRow(entry(5, { urls: { direct_download: 'https://a.org/g.zip', authentication_type: 1 } })), null);
  assert.equal(catalogRow(entry(6, { urls: { direct_download: 'https://storage.googleapis.com/a/g.zip' } })), null);
  assert.equal(catalogRow(entry(8, { urls: { direct_download: 'https://drive.google.com/uc?id=1' } })), null);
  assert.equal(catalogRow(entry(9, { provider: '' })), null);
  assert.equal(catalogRow(entry('x')), null);
  assert.equal(catalogRow(null), null);
  assert.equal(catalogRow('text'), null);
  const noBox = catalogRow(entry(10, { location: { country_code: 'CA' } }));
  assert.equal(noBox.b, undefined);
});

test('sorts by place and refuses a list that is too short', () => {
  const doc = finishCatalog([catalogRow(entry(2, { location: { country_code: 'US', subdivision_name: 'Ohio' } })), null, catalogRow(entry(1))], '2026-12-06');
  assert.equal(doc.made, '2026-12-06');
  assert.deepEqual(doc.feeds.map((f) => f.id), [1, 2]);
  assert.ok(validCatalog(doc));
  assert.ok(!validCatalog(doc, MIN_FEEDS));
  assert.ok(!validCatalog(null));
  assert.ok(!validCatalog({ made: '2026-12-06', feeds: [{ p: 'A', u: 'javascript:alert(1)' }] }));
});

test('finds the schedule entries in GitHub\'s zip', () => {
  assert.ok(isScheduleEntry('mobility-database-catalogs-main/catalogs/sources/gtfs/schedule/us-maryland-mta-gtfs-1.json'));
  assert.ok(isScheduleEntry('catalogs/sources/gtfs/schedule/a.json'));
  assert.ok(!isScheduleEntry('mobility-database-catalogs-main/catalogs/sources/gtfs/realtime/a.json'));
  assert.ok(!isScheduleEntry('mobility-database-catalogs-main/catalogs/sources/gtfs/schedule/'));
  assert.ok(!isScheduleEntry('mobility-database-catalogs-main/schemas/gtfs_schedule_source_schema.json'));
});

test('addresses are GitHub, never Google', () => {
  for (const u of [CATALOG_ZIP, CATALOG_PAGE]) {
    assert.match(new URL(u).hostname, /(^|\.)github\.com$/);
  }
});

test('the built-in list passes the same checks', () => {
  const doc = JSON.parse(readFileSync(join(root, 'catalog.json'), 'utf8'));
  assert.ok(validCatalog(doc, MIN_FEEDS), 'catalog.json is valid');
  assert.ok(doc.feeds.every((f) => !/google|gstatic|firebase|appspot/i.test(new URL(f.u).hostname)), 'no Google hosts');
});

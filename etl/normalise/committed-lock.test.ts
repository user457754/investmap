// Offline check of the committed data/stats.lock.json: it must be well formed and name exactly the
// catalogued series. The build downloads the release it names and runs the data tests on it.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

import { CATALOGUE } from './catalogue.ts';
import { lockCatalogueProblems, parseLock } from './lock.ts';

const LOCK = join(import.meta.dirname, '..', '..', 'data', 'stats.lock.json');
const committed = () => parseLock(JSON.parse(readFileSync(LOCK, 'utf8')), 'data/stats.lock.json');

test('the committed statistics lock file matches the catalogue', () => {
  assert.deepEqual(lockCatalogueProblems(committed(), CATALOGUE), []);
});

test('a lock file without a catalogued series fails the check and names the series', () => {
  const lock = committed();
  // Only the postal code series: a lock file with municipality series has a Kunta-level one too.
  const copy = {
    ...lock,
    series: lock.series.filter((s) => s.id !== 'income_median' || s.level === 'kunta'),
  };
  assert.deepEqual(lockCatalogueProblems(copy, CATALOGUE), [
    'income_median: missing from the lock file',
  ]);
});

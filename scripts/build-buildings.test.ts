import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

import { buildingSeries } from '../etl/buildings/series.ts';
import { encodeBundle, type Bundle } from '../etl/normalise/bundle.ts';
import { checkBuildings } from './build-data.ts';
import {
  BUILDING_AREAS as AREAS,
  buildingBundleOf as bundleOf,
  buildingRelease,
  twoAreas,
} from './test-buildings.ts';

const base = mkdtempSync(join(tmpdir(), 'investmap-build-buildings-'));
after(() => rmSync(base, { recursive: true, force: true }));
let n = 0;

function release(bundle: Bundle, options: Parameters<typeof buildingRelease>[2] = {}) {
  const root = join(base, `p${n++}`);
  return { root, ...buildingRelease(root, bundle, options) };
}

const STATISTICS = ['population', 'price_m2-flat2'];

test('without a lock file there is no building release, and nothing is fetched', async () => {
  const root = join(base, `p${n++}`);
  mkdirSync(join(root, 'data'), { recursive: true });
  const doFetch: typeof fetch = () => Promise.reject(new Error('fetched'));
  assert.equal(await checkBuildings(root, 2026, AREAS, STATISTICS, doFetch, twoAreas), null);
});

test('a verified release gives its bundle, which is cached for the next build', async () => {
  const { root, lock, doFetch, calls } = release(bundleOf());
  const checked = await checkBuildings(root, 2026, AREAS, STATISTICS, doFetch, twoAreas);
  assert.equal(checked?.lock.tag, lock.tag);
  assert.deepEqual(
    checked?.bundle.series.map((s) => s.id),
    buildingSeries(2026).map((s) => s.id),
  );
  assert.deepEqual(checked?.bundle.areas, AREAS);
  assert.equal(calls.length, 1);
  await checkBuildings(root, 2026, AREAS, STATISTICS, doFetch, twoAreas);
  assert.equal(calls.length, 1);
});

test('a tampered bundle fails and states both checksums', async () => {
  const { root, lock, doFetch } = release(bundleOf(), {
    served: encodeBundle(bundleOf({ value: 2000 })).gz,
  });
  const expected = lock.assets[0]?.sha256 ?? '';
  await assert.rejects(
    checkBuildings(root, 2026, AREAS, STATISTICS, doFetch, twoAreas),
    new RegExp(
      `building bundle does not match the lock file: expected sha256 ${expected}, got [0-9a-f]{64}`,
    ),
  );
});

test('a release of an old geometry vintage fails and says to rerun the building update', async () => {
  const { root, doFetch, calls } = release(bundleOf({ vintage: 2026 }));
  await assert.rejects(
    checkBuildings(root, 2027, AREAS, STATISTICS, doFetch, twoAreas),
    /building release buildings-2026-12-23-[0-9a-f]{8} has the postal code areas of 2026, the geometry is of 2027: rerun the building update \(npm run etl:buildings\)/,
  );
  assert.equal(calls.length, 0);
});

test('a building series with the id of a statistics series fails naming it', async () => {
  const { root, doFetch } = release(bundleOf());
  await assert.rejects(
    checkBuildings(root, 2026, AREAS, [...STATISTICS, 'supply_share'], doFetch, twoAreas),
    /building bundle buildings-2026-12-23-[0-9a-f]{8} fails 1 data tests:\n- supply_share: also a statistics series/,
  );
});

test('the building data tests run on the bundle: bounds, coverage and unknown series', async () => {
  const outOfBounds = release(bundleOf({ value: 1700 }));
  await assert.rejects(
    checkBuildings(outOfBounds.root, 2026, AREAS, STATISTICS, outOfBounds.doFetch, twoAreas),
    /- building_year_median 00100 2026: value 1700 outside 1800–2026/,
  );
  const real = release(bundleOf());
  await assert.rejects(
    checkBuildings(real.root, 2026, AREAS, STATISTICS, real.doFetch),
    /- building_year_median: 2 areas with a value in 2026, expected 2900–3018/,
  );
  const renamed = release(bundleOf({ rename: 'year_median' }));
  await assert.rejects(
    checkBuildings(renamed.root, 2026, AREAS, STATISTICS, renamed.doFetch, twoAreas),
    /- series are year_median, .*; expected building_year_median, [\s\S]*- year_median: not a building series[\s\S]*- building_year_median: series missing from the bundle/,
  );
});

test('the areas must be those of data/areas.csv in their order', async () => {
  const { root, doFetch } = release(bundleOf());
  await assert.rejects(
    checkBuildings(root, 2026, ['40100', '00100'], STATISTICS, doFetch, twoAreas),
  );
});

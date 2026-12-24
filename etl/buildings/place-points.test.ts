import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Readable } from 'node:stream';
import { test } from 'node:test';
import { gzipSync } from 'node:zlib';

import { readCsvColumns } from '../csv.ts';
import { type AreaFeature, buildAreaIndex, locateTm35 } from './place.ts';

const fixture = (name: string): Buffer =>
  readFileSync(new URL(`fixtures/${name}`, import.meta.url));

// Four real postal code areas of central Jyväskylä from the locked geometry, and nine real rows of
// the building package: eight blocks of flats there and one in Helsinki.
const AREAS = JSON.parse(fixture('areas-jyvaskyla.geojson').toString('utf8')) as {
  features: AreaFeature[];
};

async function placeFixture(): Promise<Map<string, string | null>> {
  const index = buildAreaIndex(AREAS.features);
  const placed = new Map<string, string | null>();
  const rows = readCsvColumns(Readable.from([gzipSync(fixture('buildings.csv'))]), [
    'building_key',
    'X',
    'Y',
  ]);
  for await (const [key, x, y] of rows)
    placed.set(key ?? '', locateTm35(index, Number(x), Number(y)));
  return placed;
}

test('a known block of flats in Jyväskylä centre lands in 40100', async () => {
  const placed = await placeFixture();
  assert.equal(placed.get('dd8dc875-c6f9-4981-bac2-4cf4e195a7ca'), '40100');
});

test('the building fixture is placed the same way on every run', async () => {
  const first = await placeFixture();
  assert.deepEqual(Object.fromEntries(first), {
    'dd8dc875-c6f9-4981-bac2-4cf4e195a7ca': '40100',
    'bef4245d-08dd-49a7-9bee-b2c20f08162e': '40720',
    '0685f60f-27c9-478a-b960-9a099afb566c': '40100',
    'c41db2f5-5dc2-41f9-bdd0-b158e579877f': '40700',
    '3609c088-a69b-4e13-bd9c-b892c8c947b1': '40100',
    '9485aabc-da73-4ad1-a1f5-233d03731cc1': '40520',
    '2b8ad0e7-bfa3-4915-b34b-42a8287d25ce': '40700',
    'e9d7790d-c86d-4cf6-8b08-fb429977372c': '40100',
    '090f2e04-04c8-4c6d-ba63-30796dbc6d1b': null,
  });
  assert.deepEqual(await placeFixture(), first);
});

test('a WGS84 permit point is placed directly', () => {
  const index = buildAreaIndex(AREAS.features);
  // 25.748672 E, 62.244684 N is the last block of flats above, converted once by hand.
  assert.equal(index.locate(25.748672, 62.244684), '40100');
});

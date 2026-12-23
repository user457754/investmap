import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { gzipSync } from 'node:zlib';

import { fakeFetch } from '../test-fetch.ts';
import {
  type AreaFeature,
  insideRings,
  loadMunicipalityLookup,
  municipalityLookup,
} from './municipality-lookup.ts';

const square = (x0: number, y0: number, size: number): number[][] => [
  [x0, y0],
  [x0 + size, y0],
  [x0 + size, y0 + size],
  [x0, y0 + size],
  [x0, y0],
];

const area = (code: string, geometry: AreaFeature['geometry']): AreaFeature => ({
  properties: { posti_alue: code },
  geometry,
});

// 40100 is a square with a hole that 40120 fills; 40200 has two parts.
const AREAS: AreaFeature[] = [
  area('40100', { type: 'Polygon', coordinates: [square(25, 62, 1), square(25.4, 62.4, 0.2)] }),
  area('40120', { type: 'Polygon', coordinates: [square(25.4, 62.4, 0.2)] }),
  area('40200', {
    type: 'MultiPolygon',
    coordinates: [[square(26, 62, 0.5)], [square(27, 62, 0.5)]],
  }),
];
const MUNICIPALITIES = new Map([
  ['40100', '179'],
  ['40120', '179'],
  ['40200', '992'],
]);

test('even-odd: a point in a hole is outside its ring set', () => {
  const rings = [square(0, 0, 10), square(4, 4, 2)];
  assert.equal(insideRings(rings, 1, 1), true);
  assert.equal(insideRings(rings, 5, 5), false);
  assert.equal(insideRings(rings, 11, 5), false);
});

test('a point gets the municipality of the area that contains it, or none', () => {
  const lookup = municipalityLookup(AREAS, MUNICIPALITIES);
  assert.equal(lookup(25.1, 62.1), '179');
  // In 40100's hole, which 40120 fills.
  assert.equal(lookup(25.5, 62.5), '179');
  // Both parts of the multipolygon.
  assert.equal(lookup(26.2, 62.2), '992');
  assert.equal(lookup(27.2, 62.2), '992');
  // Between the parts, and at sea.
  assert.equal(lookup(26.7, 62.2), null);
  assert.equal(lookup(20, 60), null);
});

test('an area missing from the area list, or without a code, fails', () => {
  assert.throws(
    () => municipalityLookup(AREAS, new Map([['40100', '179']])),
    /postal code area 40120 is not in data\/areas\.csv/,
  );
  assert.throws(
    () => municipalityLookup([{ properties: {}, geometry: null }], MUNICIPALITIES),
    /postal code area without a code/,
  );
  assert.throws(
    () => municipalityLookup([area('40100', { type: 'Point' })], MUNICIPALITIES),
    /postal code area 40100: geometry is Point/,
  );
});

test('the lookup reads the locked geometry and data/areas.csv', async () => {
  const root = mkdtempSync(join(tmpdir(), 'municipality-lookup-'));
  try {
    const gz = gzipSync(JSON.stringify({ type: 'FeatureCollection', features: AREAS }));
    const url = 'https://github.com/o/r/releases/download/geometry-2026/pno_2026.test.geojson.gz';
    mkdirSync(join(root, 'data'));
    writeFileSync(
      join(root, 'data', 'geometry.lock.json'),
      JSON.stringify({
        vintage: 2026,
        layer: 'postialue:pno_2026',
        url,
        sha256: createHash('sha256').update(gz).digest('hex'),
        bytes: gz.byteLength,
      }),
    );
    writeFileSync(
      join(root, 'data', 'areas.csv'),
      [
        'postal_code,name_fi,name_sv,municipality_code,municipality_fi',
        '40100,Keskus,Centrum,179,Jyväskylä',
        '40120,Reikä,Hål,179,Jyväskylä',
        '40200,Kaksi,Två,992,Äänekoski',
        '',
      ].join('\n'),
    );
    const { fetch, calls } = fakeFetch(() => new Response(gz));
    const lookup = await loadMunicipalityLookup(root, fetch);
    assert.deepEqual(
      calls.map((c) => c.url),
      [url],
    );
    assert.equal(lookup(27.2, 62.2), '992');
    // The verified copy in the cache is used the next time.
    await loadMunicipalityLookup(root, fetch);
    assert.equal(calls.length, 1);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

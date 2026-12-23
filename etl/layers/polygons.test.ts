import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { gunzipSync } from 'node:zlib';

import { writeZones, zoneKm } from './polygons.ts';

test('band codes become km labels: 0.5, 1–20 and 21', () => {
  assert.equal(zoneKm(1), 0.5);
  assert.equal(zoneKm(2), 1);
  assert.equal(zoneKm(20), 10);
  assert.equal(zoneKm(40), 20);
  assert.equal(zoneKm(42), 21);
});

test('codes of no band are rejected, 1.5 km among them', () => {
  for (const code of [0, 3, 41, 44, 2.5, '2', null, undefined]) {
    assert.equal(zoneKm(code), undefined, String(code));
  }
});

test('the zones are written with km labels, sorted by band', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'zones-'));
  try {
    const square = (x: number) => ({
      type: 'Polygon',
      coordinates: [
        [
          [x, 60],
          [x + 0.1, 60],
          [x + 0.1, 60.1],
          [x, 60],
        ],
      ],
    });
    const feature = (code: number, x: number) =>
      JSON.stringify({ type: 'Feature', properties: { km: code }, geometry: square(x) });
    const input = join(dir, 'zones.geojsonl');
    writeFileSync(input, [feature(42, 21), feature(2, 22), feature(1, 23)].join('\n'));
    const asset = await writeZones(dir, 'shops.zones.geojson.gz', input);
    const json = JSON.parse(gunzipSync(readFileSync(asset.path)).toString('utf8')) as {
      features: { properties: { km: number } }[];
    };
    assert.deepEqual(
      json.features.map((f) => f.properties.km),
      [0.5, 1, 21],
    );

    writeFileSync(input, feature(3, 22));
    await assert.rejects(writeZones(dir, 'shops.zones.geojson.gz', input), /without a band code/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

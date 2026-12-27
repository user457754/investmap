import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { gunzipSync } from 'node:zlib';

import { dataSteps } from '../../src/core/distance-layers.ts';
import { writeZones, zoneKm } from './polygons.ts';

const STEPS = dataSteps('shops');

test('band codes become km labels: the distances of the layer and 21', () => {
  const km = [1, 2, 4, 8, 12, 16, 20, 40, 84].map((code) => zoneKm(code, STEPS));
  assert.deepEqual(km, [0.25, 0.5, 1, 2, 3, 4, 5, 10, 21]);
});

test("codes of no band of the layer's are rejected, 1.5 km among them", () => {
  for (const code of [0, 6, 24, 80, 82, 88, 2.5, '4', null, undefined]) {
    assert.equal(zoneKm(code, STEPS), undefined, String(code));
  }
  // Railway stations start at 1 km.
  assert.equal(zoneKm(2, dataSteps('rail')), undefined);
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
    writeFileSync(input, [feature(84, 21), feature(4, 22), feature(2, 23)].join('\n'));
    const asset = await writeZones(dir, 'shops.zones.geojson.gz', input, STEPS);
    const json = JSON.parse(gunzipSync(readFileSync(asset.path)).toString('utf8')) as {
      features: { properties: { km: number } }[];
    };
    assert.deepEqual(
      json.features.map((f) => f.properties.km),
      [0.5, 1, 21],
    );

    writeFileSync(input, feature(6, 22));
    await assert.rejects(
      writeZones(dir, 'shops.zones.geojson.gz', input, STEPS),
      /without a band code/,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

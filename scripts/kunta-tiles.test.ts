import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, test } from 'node:test';

import { runProcess } from './build-data.ts';
import {
  checkMunicipalityShapes,
  geometryArea,
  MERGE_SQL,
  mergeMunicipalities,
  type Layer,
} from './kunta-tiles.ts';
import { SPLIT_SQL } from './layer-tiles.ts';

/** A square of `size` degrees with its south-west corner at (lon, lat). */
const square = (lon: number, lat: number, size = 0.01) => [
  [lon, lat],
  [lon + size, lat],
  [lon + size, lat + size],
  [lon, lat + size],
  [lon, lat],
];

const area = (kunta: string, lon: number) => ({
  properties: { kunta },
  geometry: { type: 'Polygon', coordinates: [square(lon, 62)] },
});

// Two postal code areas side by side in Jyväskylä, one in Helsinki.
const AREAS: Layer = { features: [area('179', 25), area('179', 25.01), area('091', 24.9)] };
const MERGED: Layer = {
  features: [
    {
      properties: { kunta: '091' },
      geometry: { type: 'Polygon', coordinates: [square(24.9, 62)] },
    },
    {
      properties: { kunta: '179' },
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [25, 62],
            [25.02, 62],
            [25.02, 62.01],
            [25, 62.01],
            [25, 62],
          ],
        ],
      },
    },
  ],
};

describe('geometryArea', () => {
  test('a square of 0.01° at 62° N is about 0.58 km²', () => {
    const m2 = geometryArea({ type: 'Polygon', coordinates: [square(25, 62)] });
    // 1 113 m north-south × 523 m east-west.
    assert.ok(Math.abs(m2 / 582_000 - 1) < 0.01, String(m2));
  });

  test('holes are taken off and the parts of a multipolygon added', () => {
    const outer = square(25, 62, 0.02);
    const hole = square(25.005, 62.005, 0.01);
    const one = geometryArea({ type: 'Polygon', coordinates: [square(25, 62)] });
    const withHole = geometryArea({ type: 'Polygon', coordinates: [outer, hole] });
    const full = geometryArea({ type: 'Polygon', coordinates: [outer] });
    assert.ok(Math.abs(full - withHole - one) / one < 0.01);
    const two = geometryArea({
      type: 'MultiPolygon',
      coordinates: [[square(25, 62)], [square(26, 62)]],
    });
    assert.ok(Math.abs(two / (2 * one) - 1) < 0.01);
    assert.equal(geometryArea({ type: 'Point', coordinates: [25, 62] }), 0);
  });
});

describe('checkMunicipalityShapes', () => {
  test('Jyväskylä as one shape: one shape per municipality with the area of its postal code areas', () => {
    assert.deepEqual(checkMunicipalityShapes(AREAS, MERGED, ['091', '179']), []);
  });

  test('a sliver along an inner border makes the shape too small and fails', () => {
    const gap: Layer = {
      features: [
        MERGED.features[0]!,
        {
          properties: { kunta: '179' },
          geometry: {
            type: 'MultiPolygon',
            coordinates: [[square(25, 62)], [square(25.0101, 62, 0.0099)]],
          },
        },
      ],
    };
    assert.deepEqual(
      checkMunicipalityShapes(AREAS, gap, ['091', '179']).map((p) => p.replace(/[\d.]+ km²/g, 'N')),
      ['municipality 179 is N, its postal code areas N'],
    );
  });

  test('a missing, extra, doubled or non-polygon shape fails, naming the code', () => {
    const [helsinki, jyvaskyla] = MERGED.features;
    assert.deepEqual(checkMunicipalityShapes(AREAS, { features: [jyvaskyla!] }, ['091', '179']), [
      'no shape for municipalities 091',
    ]);
    assert.deepEqual(checkMunicipalityShapes(AREAS, MERGED, ['179']), [
      'municipality 091 is not in the municipality index',
    ]);
    assert.deepEqual(
      checkMunicipalityShapes(AREAS, { features: [helsinki!, jyvaskyla!, jyvaskyla!] }, [
        '091',
        '179',
      ]),
      ['municipality 179 has more than one shape'],
    );
    const line = {
      properties: { kunta: '091' },
      geometry: { type: 'LineString', coordinates: [] },
    };
    assert.deepEqual(
      checkMunicipalityShapes(AREAS, { features: [line, jyvaskyla!] }, ['091', '179']),
      ['municipality 091 is a LineString, not a polygon'],
    );
  });
});

test('the merge groups by municipality code; the shop zone pieces carry it as a number', () => {
  assert.match(MERGE_SQL, /ST_Union\(GEOMETRY\).* GROUP BY kunta/);
  assert.match(SPLIT_SQL, /CAST\(a\.kunta AS INTEGER\) AS kunta/);
});

const HAS_OGR2OGR = spawnSync('ogr2ogr', ['--version']).status === 0;

test(
  'ogr2ogr merges postal code areas that share a border into one shape without a gap',
  { skip: HAS_OGR2OGR ? false : 'needs ogr2ogr (gdal-bin)' },
  async () => {
    const work = mkdtempSync(join(tmpdir(), 'kunta-'));
    try {
      const areas: Layer = {
        features: [
          area('179', 25),
          area('179', 25.01),
          // An island of Helsinki apart from its mainland area.
          area('091', 24.9),
          area('091', 24.95),
        ],
      };
      const areasPath = join(work, 'areas.geojson');
      writeFileSync(
        areasPath,
        JSON.stringify({
          type: 'FeatureCollection',
          features: areas.features.map((f) => ({ type: 'Feature', ...f })),
        }),
      );
      const out = join(work, 'kunta.geojson');
      await mergeMunicipalities(runProcess, areasPath, out, work);
      const merged = JSON.parse(readFileSync(out, 'utf8')) as Layer;
      assert.deepEqual(checkMunicipalityShapes(areas, merged, ['091', '179']), []);
      const parts = merged.features.map((f) => [
        f.properties?.['kunta'],
        (f.geometry?.coordinates as unknown[]).length,
      ]);
      // Jyväskylä is one polygon without a hole; Helsinki two.
      assert.deepEqual(parts, [
        ['091', 2],
        ['179', 1],
      ]);
      const jyvaskyla = merged.features[1]?.geometry?.coordinates as unknown[][];
      assert.equal(jyvaskyla[0]?.length, 1);
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  },
);

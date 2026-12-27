import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { gunzipSync } from 'node:zlib';

import { writeDaycares } from '../etl/layers/daycare-layer.ts';
import { writeSchools } from '../etl/layers/schools.ts';
import { DISTANCE_STEPS, dataSteps } from '../src/core/distance-layers.ts';
import { runProcess } from './build-data.ts';
import {
  LAYER_TILE_ARGS,
  checkLayerAssets,
  layerRange,
  readLayerRelease,
  splitZones,
  withMinZoom,
} from './layer-tiles.ts';

const HAS_OGR2OGR = spawnSync('ogr2ogr', ['--version']).status === 0;

const LOCK = { id: 'shops', count: 2 } as const;

const shop = (id: number, lon: number, lat: number) => ({
  type: 'Feature',
  properties: { type: 'node', id, kind: 'supermarket', name: `Kauppa ${id}`, chain: 'Sale' },
  geometry: { type: 'Point', coordinates: [lon, lat] },
});
const shopsText = (features: unknown[]) => JSON.stringify({ type: 'FeatureCollection', features });
const zonesText = (kms: number[]) =>
  JSON.stringify({
    type: 'FeatureCollection',
    features: kms.map((km) => ({ type: 'Feature', properties: { km }, geometry: null })),
  });
const ALL_KM = Array.from({ length: 20 }, (_, i) => i + 1);

describe('layer tiles', () => {
  test('a release matching its lock file passes', () => {
    const shops = shopsText([shop(1, 25.7, 62.2), shop(2, 24.9, 60.2)]);
    assert.deepEqual(checkLayerAssets(LOCK, shops, zonesText(ALL_KM)), []);
  });

  test('a wrong count, a shop outside Finland and a missing band are all named', () => {
    const shops = shopsText([shop(1, 25.7, 62.2), shop(2, 18.1, 59.3), shop(3, 25, 62)]);
    assert.deepEqual(checkLayerAssets(LOCK, shops, zonesText(ALL_KM.filter((km) => km !== 3))), [
      'shops: 3 places, the lock file says 2',
      'shops: 1 places are not points in Finland with an id',
      'shops: no zone for 3 km',
    ]);
  });

  test('the school and daycare points pass as the release writes them, and fail without their id', () => {
    const dir = mkdtempSync(join(tmpdir(), 'points-'));
    try {
      const text = (name: string) => gunzipSync(readFileSync(join(dir, name))).toString('utf8');
      const at = { lon: 25.7, lat: 62.2 };
      const school = { code: '08888', name: 'Koulu', kind: 'x', year: 2025, source: 'x', ...at };
      const daycare = { name: 'Päiväkoti', source: 'ptv', sourceId: 'a-1', ...at };
      writeSchools(dir, 's', [school] as unknown as Parameters<typeof writeSchools>[2]);
      writeDaycares(dir, 'd', [daycare] as unknown as Parameters<typeof writeDaycares>[2]);
      const zones = zonesText(ALL_KM);
      assert.deepEqual(checkLayerAssets({ id: 'school', count: 1 }, text('s'), zones), []);
      assert.deepEqual(checkLayerAssets({ id: 'upper', count: 1 }, text('s'), zones), []);
      assert.deepEqual(checkLayerAssets({ id: 'daycare', count: 1 }, text('d'), zones), []);
      assert.deepEqual(checkLayerAssets({ id: 'daycare', count: 1 }, text('s'), zones), [
        'daycare: 1 places are not points in Finland with an id',
      ]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('bands 0.5 and 21 are accepted; any other band is rejected', () => {
    const shops = shopsText([shop(1, 25.7, 62.2), shop(2, 24.9, 60.2)]);
    assert.deepEqual(checkLayerAssets(LOCK, shops, zonesText([...ALL_KM, 21])), []);
    assert.deepEqual(checkLayerAssets(LOCK, shops, zonesText([0.5, ...ALL_KM, 21])), []);
    assert.deepEqual(checkLayerAssets(LOCK, shops, zonesText([...ALL_KM, 22, 1.5])), [
      'shops: zones of unexpected distances: 22, 1.5 km',
    ]);
  });

  test('the shortest and longest distance of the list that the zones have bands for', () => {
    const range = (kms: number[]) => layerRange(zonesText(kms));
    assert.deepEqual(range([0.5, ...ALL_KM, 21]), { minKm: 0.5, maxKm: 10 });
    assert.deepEqual(range([...ALL_KM, 21]), { minKm: 1, maxKm: 10 });
    assert.deepEqual(range([0.25, 0.5, 1, 2, 3, 4, 5, 21]), { minKm: 0.25, maxKm: 5 });
    assert.deepEqual(range([...DISTANCE_STEPS, 21]), { minKm: 0.25, maxKm: 10 });
    assert.deepEqual(range([1, 2, 3, 4, 5, 10, 21]), { minKm: 1, maxKm: 10 });
  });

  test('the shared distances are accepted, and those of older releases', () => {
    const points = shopsText([shop(1, 25.7, 62.2), shop(2, 24.9, 60.2)]);
    const check = (id: 'shops' | 'rail' | 'bus', kms: number[]) =>
      checkLayerAssets({ id, count: 2 }, points, zonesText(kms));
    for (const id of ['shops', 'rail', 'bus'] as const) {
      assert.deepEqual(check(id, [...dataSteps(id), 21]), [], id);
    }
    // Before the shared list: shops to 20 km, and public transport to 5 km or, earlier, 20 km.
    assert.deepEqual(check('shops', [0.5, ...ALL_KM, 21]), []);
    assert.deepEqual(check('shops', [0.25, 0.5, 1, 2, 3, 4, 5, 21]), ['shops: no zone for 10 km']);
    assert.deepEqual(check('bus', [0.25, 0.5, 1, 2, 3, 4, 5, 21]), []);
    assert.deepEqual(check('rail', [0.5, ...ALL_KM, 21]), []);
    assert.deepEqual(check('bus', [0.25, 0.5, 1, 2, 4, 5, 21]), ['bus: no zone for 3 km']);
  });

  test('places are in the tiles from zoom 8, bus stops from zoom 10', () => {
    const zoom = (id: 'shops' | 'tram' | 'bus') => {
      const json = JSON.parse(withMinZoom(id, shopsText([shop(1, 25.7, 62.2)]))) as {
        features: { tippecanoe: unknown }[];
      };
      return json.features[0]?.tippecanoe;
    };
    assert.deepEqual(
      ['shops', 'tram', 'bus'].map((id) => zoom(id as 'shops')),
      [{ minzoom: 8 }, { minzoom: 8 }, { minzoom: 10 }],
    );
  });

  test('tiles over the size limit lose detail, never features', () => {
    assert.ok(LAYER_TILE_ARGS.includes('--maximum-tile-bytes=190000'));
    assert.ok(LAYER_TILE_ARGS.includes('--no-tile-compression'));
    for (const arg of LAYER_TILE_ARGS) assert.doesNotMatch(arg, /drop|coalesce-densest/);
  });
});

describe('the locked layer release', () => {
  const asset = (name: string) => ({
    name,
    url: `https://example.com/${name}`,
    sha256: '1'.repeat(64),
    bytes: 1,
  });
  const common = { osm: '2026-12-18T21:21:19Z', contentSha256: '0'.repeat(64) };
  const LAYERS = {
    ...common,
    tag: 'layers-2027-01-03-00000000',
    layers: { daycare: 4, shops: 3 },
    ptvRead: '2027-01-03',
    assets: [
      ...['daycare.points', 'daycare.zones', 'shops.points', 'shops.zones'].map((n) =>
        asset(`${n}.geojson.gz`),
      ),
      asset('summary.json'),
    ],
  };
  const read = (locks: Record<string, unknown>) => {
    const root = mkdtempSync(join(tmpdir(), 'lock-'));
    try {
      mkdirSync(join(root, 'data'));
      for (const [name, lock] of Object.entries(locks)) {
        writeFileSync(join(root, 'data', name), JSON.stringify(lock));
      }
      const release = readLayerRelease(root);
      return (
        release && {
          tag: release.tag,
          layers: release.layers.map((l) => [l.id, l.count, l.points.name, l.zones.name]),
        }
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  };

  test('is the layer lock, with its layers in the order of the switches', () => {
    assert.deepEqual(read({ 'layers.lock.json': LAYERS }), {
      tag: LAYERS.tag,
      layers: [
        ['shops', 3, 'shops.points.geojson.gz', 'shops.zones.geojson.gz'],
        ['daycare', 4, 'daycare.points.geojson.gz', 'daycare.zones.geojson.gz'],
      ],
    });
  });

  test('is null without a lock file', () => {
    assert.equal(read({}), null);
  });

  test('a broken layer lock fails', () => {
    assert.throws(
      () => read({ 'layers.lock.json': { ...LAYERS, tag: 'x' } }),
      /data\/layers\.lock\.json: bad tag/,
    );
  });
});

const square = (x0: number, y0: number, x1: number, y1: number) => ({
  type: 'Polygon',
  coordinates: [
    [
      [x0, y0],
      [x1, y0],
      [x1, y1],
      [x0, y1],
      [x0, y0],
    ],
  ],
});
const collection = (features: { properties: object; geometry: object }[]) =>
  JSON.stringify({
    type: 'FeatureCollection',
    features: features.map((f) => ({ type: 'Feature', ...f })),
  });

describe('cutting the zones along the postal code areas', () => {
  test(
    'each distance gets one piece per area it meets, with the codes as numbers, and the land beyond all distances one per municipality; sea is dropped',
    { skip: HAS_OGR2OGR ? false : 'needs ogr2ogr (gdal-bin)' },
    async () => {
      const work = mkdtempSync(join(tmpdir(), 'split-'));
      try {
        // Two areas side by side, 00100 west and 00200 east; the 1 km band reaches over both and
        // out to sea in the south, the 2 km band lies in the east area only. In the north the 7 km
        // and 8 km bands meet, and the 15 km and 21 km bands.
        const areas = join(work, 'areas.geojson');
        writeFileSync(
          areas,
          collection([
            {
              properties: { posti_alue: '00100', kunta: '091' },
              geometry: square(25, 62, 25.1, 62.1),
            },
            {
              properties: { posti_alue: '00200', kunta: '049' },
              geometry: square(25.1, 62, 25.2, 62.1),
            },
          ]),
        );
        const zones = join(work, 'zones.geojson');
        writeFileSync(
          zones,
          collection([
            { properties: { km: 1 }, geometry: square(25.05, 61.95, 25.15, 62.05) },
            { properties: { km: 2 }, geometry: square(25.16, 62.06, 25.19, 62.09) },
            { properties: { km: 7 }, geometry: square(25.01, 62.06, 25.02, 62.07) },
            { properties: { km: 8 }, geometry: square(25.02, 62.06, 25.03, 62.07) },
            { properties: { km: 15 }, geometry: square(25.04, 62.06, 25.05, 62.07) },
            { properties: { km: 21 }, geometry: square(25.05, 62.06, 25.06, 62.07) },
          ]),
        );
        const out = join(work, 'out.geojson');
        await splitZones(runProcess, zones, areas, out, work);
        const pieces = (
          JSON.parse(readFileSync(out, 'utf8')) as {
            features: {
              properties: { km: number; pno: number | null; kunta: number };
              geometry: { type: string };
            }[];
          }
        ).features;
        assert.deepEqual(
          pieces
            .map((f) => [f.properties.km, f.properties.pno, f.properties.kunta, f.geometry.type])
            .sort(),
          [
            [1, 100, 91, 'MultiPolygon'],
            [1, 200, 49, 'MultiPolygon'],
            [10, 100, 91, 'MultiPolygon'],
            [2, 200, 49, 'MultiPolygon'],
            [21, null, 91, 'MultiPolygon'],
          ],
        );
      } finally {
        rmSync(work, { recursive: true, force: true });
      }
    },
  );
});

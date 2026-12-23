import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, test } from 'node:test';

import type { ShopsLock } from '../etl/layers/lock.ts';
import { runProcess } from './build-data.ts';
import {
  SHOP_TILE_ARGS,
  checkShopAssets,
  shopMinKm,
  shopsWithMinZoom,
  splitZones,
} from './shop-tiles.ts';

const HAS_OGR2OGR = spawnSync('ogr2ogr', ['--version']).status === 0;

const LOCK: ShopsLock = {
  tag: 'shops-2026-12-19-00000000',
  osm: '2026-12-18T21:21:19Z',
  shops: 2,
  contentSha256: '0'.repeat(64),
  assets: [],
};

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

describe('shop tiles', () => {
  test('a release matching its lock file passes', () => {
    const shops = shopsText([shop(1, 25.7, 62.2), shop(2, 24.9, 60.2)]);
    assert.deepEqual(checkShopAssets(LOCK, shops, zonesText(ALL_KM)), []);
  });

  test('a wrong count, a shop outside Finland and a missing band are all named', () => {
    const shops = shopsText([shop(1, 25.7, 62.2), shop(2, 18.1, 59.3), shop(3, 25, 62)]);
    assert.deepEqual(checkShopAssets(LOCK, shops, zonesText(ALL_KM.filter((km) => km !== 7))), [
      'shops.geojson has 3 shops, the lock file says 2',
      '1 shops are not points in Finland with an id',
      'no zone for 7 km',
    ]);
  });

  test('bands 0.5 and 21 are accepted; any other band is rejected', () => {
    const shops = shopsText([shop(1, 25.7, 62.2), shop(2, 24.9, 60.2)]);
    assert.deepEqual(checkShopAssets(LOCK, shops, zonesText([...ALL_KM, 21])), []);
    assert.deepEqual(checkShopAssets(LOCK, shops, zonesText([0.5, ...ALL_KM, 21])), []);
    assert.deepEqual(checkShopAssets(LOCK, shops, zonesText([...ALL_KM, 22, 1.5])), [
      'zones of unexpected distances: 22, 1.5 km',
    ]);
  });

  test('the shortest distance is 0.5 km with band 0.5, and 1 km for releases without it', () => {
    assert.equal(shopMinKm(zonesText([0.5, ...ALL_KM, 21])), 0.5);
    assert.equal(shopMinKm(zonesText([...ALL_KM, 21])), 1);
  });

  test('shops are in the tiles from zoom 8', () => {
    const out = JSON.parse(shopsWithMinZoom(shopsText([shop(1, 25.7, 62.2)]))) as {
      features: { tippecanoe: unknown }[];
    };
    assert.deepEqual(out.features[0]?.tippecanoe, { minzoom: 8 });
  });

  test('tiles over the size limit lose detail, never features', () => {
    assert.ok(SHOP_TILE_ARGS.includes('--maximum-tile-bytes=190000'));
    assert.ok(SHOP_TILE_ARGS.includes('--no-tile-compression'));
    for (const arg of SHOP_TILE_ARGS) assert.doesNotMatch(arg, /drop|coalesce-densest/);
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
    'each band gets one piece per area it meets, with the area and municipality codes as numbers; sea is dropped',
    { skip: HAS_OGR2OGR ? false : 'needs ogr2ogr (gdal-bin)' },
    async () => {
      const work = mkdtempSync(join(tmpdir(), 'split-'));
      try {
        // Two areas side by side, 00100 west and 00200 east; the 1 km band reaches over both and
        // out to sea in the south, the 2 km band lies in the east area only.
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
          ]),
        );
        const out = join(work, 'out.geojson');
        await splitZones(runProcess, zones, areas, out, work);
        const pieces = (
          JSON.parse(readFileSync(out, 'utf8')) as {
            features: {
              properties: { km: number; pno: number; kunta: number };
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
            [2, 200, 49, 'MultiPolygon'],
          ],
        );
      } finally {
        rmSync(work, { recursive: true, force: true });
      }
    },
  );
});

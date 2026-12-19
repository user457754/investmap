import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import type { ShopsLock } from '../etl/shops/lock.ts';
import { SHOP_TILE_ARGS, checkShopAssets, shopsWithMinZoom } from './shop-tiles.ts';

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

  test('band 21, beyond 20 km, is accepted; any other band is rejected', () => {
    const shops = shopsText([shop(1, 25.7, 62.2), shop(2, 24.9, 60.2)]);
    assert.deepEqual(checkShopAssets(LOCK, shops, zonesText([...ALL_KM, 21])), []);
    assert.deepEqual(checkShopAssets(LOCK, shops, zonesText([...ALL_KM, 22])), [
      'zones of unexpected distances: 22 km',
    ]);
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

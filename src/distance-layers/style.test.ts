import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { shopsLayer } from './shops.ts';
import { beforeId, dimFilter, dimLayer, dotLayer, layerSource, outlineLayer } from './style.ts';

describe('distance layer style', () => {
  test('the dimming covers every band beyond the distance, the band beyond 20 km included', () => {
    assert.deepEqual(dimFilter(7), ['>', ['get', 'km'], 7]);
    const dim = dimLayer(shopsLayer, 7);
    assert.equal(dim.id, 'shops-dim');
    assert.equal(dim['source-layer'], 'zones');
    assert.deepEqual(dim.filter, ['>', ['get', 'km'], 7]);
  });

  test('the all-met outline: zone pieces within the distance, in the areas of the level that meet everything', () => {
    const within = ['<=', ['get', 'km'], 5];
    assert.deepEqual(outlineLayer(shopsLayer, 5, [100, 200]).filter, [
      'all',
      within,
      ['in', ['get', 'pno'], ['literal', [100, 200]]],
    ]);
    assert.deepEqual(outlineLayer(shopsLayer, 5, [91, 179], 'kunta').filter, [
      'all',
      within,
      ['in', ['get', 'kunta'], ['literal', [91, 179]]],
    ]);
  });

  test('the source carries the OpenStreetMap attribution and the zoom range of the tiles', () => {
    const source = layerSource(shopsLayer, 'https://example.test/k/0123abcd/{z}/{x}/{y}.pbf');
    assert.match(
      String(source.attribution),
      /openstreetmap\.org\/copyright.*OpenStreetMap contributors/,
    );
    assert.deepEqual([source.minzoom, source.maxzoom], [4, 10]);
  });

  test('Dimming below labels and every dot; dots below labels; both on top without labels', () => {
    const fill = { id: 'pno-fill', type: 'fill' } as const;
    const label = { id: 'place-label', type: 'symbol' } as const;
    const shopDots = dotLayer(shopsLayer);
    // A second layer's dimming goes below the shop dots already on the map.
    assert.equal(beforeId([fill, shopDots, label], 'dim'), 'shops-dot');
    assert.equal(beforeId([fill, shopDots, label], 'dot'), 'place-label');
    assert.equal(beforeId([fill], 'dim'), undefined);
    assert.equal(beforeId([fill, shopDots], 'dot'), undefined);
  });
});

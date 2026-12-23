import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { daycareLayer } from './daycares.ts';
import { schoolLayer, upperLayer } from './schools.ts';
import { shopsLayer } from './shops.ts';
import {
  beforeId,
  dimFilter,
  dimLayer,
  dotLayer,
  layerSource,
  outlineLayer,
  shapeCorners,
} from './style.ts';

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
    // Dots drawn as symbols count as dots, not as labels.
    const schoolDots = dotLayer(schoolLayer);
    assert.equal(schoolDots.type, 'symbol');
    assert.equal(beforeId([fill, schoolDots, label], 'dim'), 'school-dot');
    assert.equal(beforeId([fill, schoolDots, label], 'dot'), 'place-label');
    assert.equal(beforeId([fill, schoolDots], 'dot'), undefined);
  });

  test("every layer's dots have a shape and a colour of their own", () => {
    const layers = [shopsLayer, schoolLayer, upperLayer, daycareLayer];
    assert.equal(new Set(layers.map((l) => l.dotShape)).size, layers.length);
    assert.equal(new Set(layers.map((l) => l.dotColour)).size, layers.length);
    for (const shape of ['square', 'diamond', 'triangle'] as const) {
      for (const [x, y] of shapeCorners(shape, 32)) {
        assert.ok(x > 0 && x < 32 && y > 0 && y < 32, shape);
      }
    }
  });
});

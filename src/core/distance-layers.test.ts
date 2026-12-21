import assert from 'node:assert/strict';
import { test } from 'node:test';

import { distanceLayer, isLayerKm, layerSteps } from './distance-layers.ts';

const shops = distanceLayer('shops')!;

test('the shop layer offers 500 m and every whole km from 1 to 20, starting at 5 km', () => {
  assert.deepEqual(shops.steps, [0.5, ...Array.from({ length: 20 }, (_, i) => i + 1)]);
  assert.equal(shops.steps.length, 21);
  assert.equal(shops.defaultKm, 5);
});

test('only the steps are distances of the layer', () => {
  for (const km of [0.5, 1, 7, 20]) assert.equal(isLayerKm(shops, km), true, String(km));
  for (const km of [0, 1.5, 21, -1, '5', null])
    assert.equal(isLayerKm(shops, km), false, String(km));
});

test('without a 500 m band the steps start at 1 km', () => {
  assert.deepEqual(layerSteps(shops, 0.5), shops.steps);
  assert.deepEqual(layerSteps(shops, 1), shops.steps.slice(1));
  assert.equal(layerSteps(shops, 1)[0], 1);
});

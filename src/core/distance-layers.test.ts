import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  DISTANCE_LAYERS,
  DISTANCE_STEPS,
  TRANSIT_IDS,
  dataSteps,
  distanceLayer,
  layerSteps,
  layersAt,
  linkKm,
  offeredKm,
  type LayerId,
} from './distance-layers.ts';

const steps = (id: LayerId, minKm: number, maxKm: number) =>
  layerSteps(distanceLayer(id)!, { minKm, maxKm });

test('data from before the shared list: shops from 500 m, bus stops to 5 km, stations from 1 km', () => {
  assert.deepEqual(steps('shops', 0.5, 10), [0.5, 1, 2, 3, 4, 5, 10]);
  assert.deepEqual(steps('bus', 0.25, 5), [0.25, 0.5, 1, 2, 3, 4, 5]);
  assert.deepEqual(steps('rail', 0.25, 5), [1, 2, 3, 4, 5]);
  assert.deepEqual(steps('shops', 1, 10), [1, 2, 3, 4, 5, 10]);
});

test('data with every distance: one list for all layers, stations from 1 km', () => {
  for (const { id } of DISTANCE_LAYERS) {
    const from = id === 'rail' ? 2 : 0;
    assert.deepEqual(steps(id, 0.25, 10), DISTANCE_STEPS.slice(from), id);
  }
});

test('every layer starts at a distance it offers', () => {
  for (const { id, defaultKm } of DISTANCE_LAYERS) {
    const transit = TRANSIT_IDS.some((t) => t === id);
    assert.ok(steps(id, transit ? 0.25 : 0.5, transit ? 5 : 10).includes(defaultKm), id);
  }
});

test('the bands of the data are the distances offered: eight, and six for railway stations', () => {
  for (const { id } of DISTANCE_LAYERS) {
    assert.deepEqual(dataSteps(id), id === 'rail' ? [1, 2, 3, 4, 5, 10] : DISTANCE_STEPS, id);
    assert.deepEqual(steps(id, dataSteps(id)[0]!, 10), dataSteps(id), id);
  }
});

test('a distance of a link: one of the list, or 10 km for a longer whole one', () => {
  for (const km of DISTANCE_STEPS) assert.equal(linkKm(km), km);
  for (const km of [6, 7, 15, 20]) assert.equal(linkKm(km), 10, String(km));
  for (const km of [0, 0.3, 1.5, 21, -1, NaN]) assert.equal(linkKm(km), undefined, String(km));
});

test('a distance the layer lacks becomes its shortest or longest', () => {
  assert.equal(offeredKm(steps('rail', 0.25, 5), 0.5), 1);
  assert.equal(offeredKm(steps('rail', 0.25, 5), 10), 5);
  assert.equal(offeredKm(steps('bus', 0.25, 5), 0.25), 0.25);
});

test('municipalities have only the railway stations', () => {
  const layers = { shops: 1, rail: 5, bus: 0.5 };
  assert.deepEqual(layersAt(layers, 'kunta'), { rail: 5 });
  assert.deepEqual(layersAt(layers, 'pno'), layers);
});

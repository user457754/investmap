import assert from 'node:assert/strict';
import { test } from 'node:test';

import { dataSteps } from '../../src/core/distance-layers.ts';
import {
  checkPlaces,
  checkReferences,
  checkZones,
  checkShopData,
  referenceLayer,
  withinTolerance,
  type CheckInput,
} from './check.ts';

// The shops' bands, and 21, the band beyond them.
const ALL_BANDS = [0.25, 0.5, 1, 2, 3, 4, 5, 10, 21];
const good: CheckInput = {
  shopCount: 2850,
  previousCount: 2800,
  shopBounds: [19.9, 59.8, 31.5, 70.0],
  zoneBounds: [19.8, 59.7, 31.6, 70.1],
  bands: ALL_BANDS,
  ferries: 93,
  references: [
    {
      point: { name: 'Tampere', lon: 23.76, lat: 61.5, km: 0.4, shop: 'Alepa' },
      km: 0.5,
      shop: 'Alepa',
    },
  ],
};

test('good data passes every check', () => {
  assert.deepEqual(checkShopData(good), []);
});

test('a broken extract fails on the shop count, naming it and the range', () => {
  assert.deepEqual(checkShopData({ ...good, shopCount: 800, previousCount: undefined }), [
    '800 grocery shops; expected between 2300 and 5000',
  ]);
});

test('a drop of more than 10 % from the locked release fails', () => {
  const problems = checkShopData({ ...good, shopCount: 2400, previousCount: 2800 });
  assert.deepEqual(problems, [
    '2400 grocery shops is 14.3 % fewer than the 2800 of the locked release; at most 10 % is allowed',
  ]);
  assert.deepEqual(checkShopData({ ...good, shopCount: 2550, previousCount: 2800 }), []);
});

test('points or zones outside Finland fail with their bounds', () => {
  assert.match(
    checkShopData({ ...good, shopBounds: [18.0, 59.8, 31.5, 70] })[0]!,
    /^shops reach outside Finland: bounds 18\.000/,
  );
  assert.match(
    checkShopData({ ...good, zoneBounds: [19.8, 59.7, 31.6, 71.2] })[0]!,
    /^zones reach outside Finland/,
  );
});

test('missing bands and too few ferries fail, naming them', () => {
  assert.deepEqual(
    checkShopData({ ...good, bands: ALL_BANDS.filter((b) => b !== 4 && b !== 10) }),
    ['no zone for 4 km, 10 km'],
  );
  assert.deepEqual(checkShopData({ ...good, ferries: 3 }), ['3 car ferries; expected at least 20']);
});

test('a release without the 500 m band fails, naming it', () => {
  assert.deepEqual(checkShopData({ ...good, bands: ALL_BANDS.filter((b) => b !== 0.5) }), [
    'no zone for 0.5 km',
  ]);
});

test('a release without the band beyond 10 km fails', () => {
  assert.deepEqual(checkShopData({ ...good, bands: ALL_BANDS.filter((b) => b !== 21) }), [
    'no zone beyond 10 km (band 21)',
  ]);
});

test('a drifting reference point fails, naming both distances and the shops', () => {
  const problems = checkShopData({
    ...good,
    references: [
      {
        point: { name: 'Kylä', lon: 25, lat: 62, km: 3.1, shop: 'Kyläkauppa' },
        km: 4.8,
        shop: 'K-Market',
      },
    ],
  });
  assert.deepEqual(problems, [
    'reference point Kylä: road distance 4.8 km, recorded 3.1 km (nearest shop now K-Market, when recorded Kyläkauppa)',
  ]);
});

test('a point with no recorded distance must have none, and one with a distance must have one', () => {
  const island = { name: 'Saari', lon: 22, lat: 60.2, km: null };
  assert.deepEqual(
    checkShopData({ ...good, references: [{ point: island, km: null, shop: undefined }] }),
    [],
  );
  assert.equal(
    checkShopData({ ...good, references: [{ point: island, km: 2.0, shop: 'X' }] }).length,
    1,
  );
  assert.equal(
    checkShopData({
      ...good,
      references: [{ point: { ...island, km: 2 }, km: null, shop: undefined }],
    })[0],
    'reference point Saari: road distance none, recorded 2.0 km (nearest shop now none, when recorded none)',
  );
});

test('the tolerance is 15 % or 1 km, whichever is wider', () => {
  assert.ok(withinTolerance(3, 3.99));
  assert.ok(!withinTolerance(3, 4.01));
  assert.ok(withinTolerance(10, 11.5));
  assert.ok(!withinTolerance(10, 11.6));
});

test('a bus stop that drifts from 0.3 to 0.8 km fails; 200 m is allowed', () => {
  assert.ok(withinTolerance(0.6, 0.8, 'bus'));
  assert.ok(!withinTolerance(0.6, 0.9, 'bus'));
  assert.ok(withinTolerance(4, 4.6, 'bus'));
  const point = { layer: 'bus', name: 'Kuokkala', lon: 25.7, lat: 62.2, km: 0.3, shop: 'Tori' };
  assert.deepEqual(checkReferences([{ point, km: 0.8, shop: 'Asema' }], 5), [
    'reference point Kuokkala: road distance 0.8 km, recorded 0.3 km (nearest place now Asema, when recorded Tori)',
  ]);
  assert.deepEqual(
    checkReferences([{ point: { ...point, layer: 'tram' }, km: 0.8, shop: 'Asema' }], 5),
    [],
  );
});

test("a distance beyond the layer's longest is none; one between 5 and 10 km is a distance", () => {
  const point = { layer: 'rail', name: 'Laihia', lon: 22, lat: 63, km: 11.4 };
  const check = (expected: number | null, km: number | null) =>
    checkReferences([{ point: { ...point, km: expected }, km, shop: undefined }], 10).length;
  assert.deepEqual([check(11.4, null), check(14, 10.2), check(null, 10.2)], [0, 0, 0]);
  assert.equal(check(9.8, 10.2), 0);
  assert.deepEqual([check(14, 7), check(null, 7), check(7, null)], [1, 1, 1]);
});

test('a layer needs a band for each of its own distances', () => {
  const zoneBounds = undefined;
  const [rail, bus] = [dataSteps('rail'), dataSteps('bus')];
  const bands = [1, 2, 3, 4, 5, 10, 21];
  assert.deepEqual(checkZones({ zoneBounds, bands }, rail), []);
  assert.deepEqual(checkZones({ zoneBounds, bands }, bus), ['no zone for 0.25 km, 0.5 km']);
  assert.deepEqual(checkZones({ zoneBounds, bands: rail }, rail), [
    'no zone beyond 10 km (band 21)',
  ]);
});

test('a reference point belongs to its layer, the shop layer when it names none', () => {
  const point = { name: 'Kuokkala', lon: 25.7, lat: 62.2, km: 1.1, shop: 'Kuokkalan koulu' };
  assert.equal(referenceLayer(point), 'shops');
  assert.equal(referenceLayer({ ...point, layer: 'school' }), 'school');
  assert.deepEqual(
    checkReferences([{ point: { ...point, layer: 'school' }, km: 4, shop: 'Muu koulu' }], 20),
    [
      'reference point Kuokkala: road distance 4.0 km, recorded 1.1 km (nearest place now Muu koulu, when recorded Kuokkalan koulu)',
    ],
  );
});

test('places outside Finland are counted, with where the first one is', () => {
  const helsinki = { lon: 24.94, lat: 60.17 };
  assert.deepEqual(checkPlaces([helsinki]), []);
  assert.deepEqual(checkPlaces([helsinki, { lon: 22.718, lat: 54.496 }]), [
    '1 places outside Finland, the first at 22.718, 54.496',
  ]);
});

import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  checkPlaces,
  checkReferences,
  checkShopData,
  referenceLayer,
  withinTolerance,
  type CheckInput,
} from './check.ts';
import { parseShopsLock, type ShopsLock } from './lock.ts';

// Bands 0.5 and 1–20 km, and 21, the band beyond them.
const ALL_BANDS = [0.5, ...Array.from({ length: 21 }, (_, i) => i + 1)];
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
    checkShopData({ ...good, bands: ALL_BANDS.filter((b) => b !== 7 && b !== 20) }),
    ['no zone for 7 km, 20 km'],
  );
  assert.deepEqual(checkShopData({ ...good, ferries: 3 }), ['3 car ferries; expected at least 20']);
});

test('a release without the 500 m band fails, naming it', () => {
  assert.deepEqual(checkShopData({ ...good, bands: ALL_BANDS.filter((b) => b !== 0.5) }), [
    'no zone for 0.5 km',
  ]);
});

test('a release without the band beyond 20 km fails', () => {
  assert.deepEqual(checkShopData({ ...good, bands: ALL_BANDS.filter((b) => b !== 21) }), [
    'no zone beyond 20 km (band 21)',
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

const lock: ShopsLock = {
  tag: 'shops-2026-12-19-0123abcd',
  osm: '2026-12-18T21:21:19Z',
  shops: 2850,
  contentSha256: 'a'.repeat(64),
  assets: [
    {
      name: 'shops.geojson.gz',
      url: 'https://github.com/o/r/releases/download/shops-2026-12-19-0123abcd/shops.geojson.gz',
      sha256: 'b'.repeat(64),
      bytes: 100,
    },
  ],
};

test('the shop lock file is read and rejects bad content, naming it', () => {
  assert.deepEqual(parseShopsLock(JSON.parse(JSON.stringify(lock)), 'x'), lock);
  assert.throws(
    () => parseShopsLock({ ...lock, tag: 'stats-2026-12-19-0123abcd' }, 'data/shops.lock.json'),
    /data\/shops\.lock\.json: bad tag/,
  );
  assert.throws(() => parseShopsLock({ ...lock, assets: [] }, 'x'), /no assets/);
  assert.throws(
    () => parseShopsLock({ ...lock, assets: [{ ...lock.assets[0], sha256: 'zz' }] }, 'x'),
    /asset 0: bad sha256/,
  );
});

test('a reference point belongs to its layer, the shop layer when it names none', () => {
  const point = { name: 'Kuokkala', lon: 25.7, lat: 62.2, km: 1.1, shop: 'Kuokkalan koulu' };
  assert.equal(referenceLayer(point), 'shops');
  assert.equal(referenceLayer({ ...point, layer: 'school' }), 'school');
  assert.deepEqual(
    checkReferences([{ point: { ...point, layer: 'school' }, km: 4, shop: 'Muu koulu' }]),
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

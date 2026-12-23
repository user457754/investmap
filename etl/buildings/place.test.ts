import assert from 'node:assert/strict';
import { test } from 'node:test';

import { type AreaFeature, buildAreaIndex } from './place.ts';

const square = (x0: number, y0: number, x1: number, y1: number): number[][] => [
  [x0, y0],
  [x1, y0],
  [x1, y1],
  [x0, y1],
  [x0, y0],
];

// 00100: a square 25.0–25.1 × 60.0–60.1 with a hole 25.04–25.06 × 60.04–60.06.
// 00200: the square east of it, sharing the edge at 25.1.
// 00300: a multipolygon, two islands, one inside 00100's hole.
const FEATURES: AreaFeature[] = [
  {
    properties: { posti_alue: '00100' },
    geometry: {
      type: 'Polygon',
      coordinates: [square(25.0, 60.0, 25.1, 60.1), square(25.04, 60.04, 25.06, 60.06)],
    },
  },
  {
    properties: { posti_alue: '00200' },
    geometry: { type: 'Polygon', coordinates: [square(25.1, 60.0, 25.2, 60.1)] },
  },
  {
    properties: { posti_alue: '00300' },
    geometry: {
      type: 'MultiPolygon',
      coordinates: [[square(25.045, 60.045, 25.055, 60.055)], [square(25.5, 60.5, 25.6, 60.6)]],
    },
  },
];

test('a point inside a polygon is placed in it', () => {
  const index = buildAreaIndex(FEATURES);
  assert.equal(index.locate(25.01, 60.01), '00100');
  assert.equal(index.locate(25.15, 60.05), '00200');
});

test('a point in a hole is not in the polygon with the hole', () => {
  const index = buildAreaIndex(FEATURES);
  assert.equal(index.locate(25.042, 60.05), null);
});

test('both parts of a multipolygon place points, including an island inside a hole', () => {
  const index = buildAreaIndex(FEATURES);
  assert.equal(index.locate(25.05, 60.05), '00300');
  assert.equal(index.locate(25.55, 60.55), '00300');
});

test('a point on the shared edge lands in exactly one area, the same every time', () => {
  const index = buildAreaIndex(FEATURES);
  const placed = index.locate(25.1, 60.05);
  assert.ok(placed === '00100' || placed === '00200');
  assert.equal(buildAreaIndex([...FEATURES].reverse()).locate(25.1, 60.05), placed);
  assert.equal(index.locate(25.1, 60.05), placed);
});

test('a point outside every area, also outside the grid, is null', () => {
  const index = buildAreaIndex(FEATURES);
  assert.equal(index.locate(25.3, 60.3), null);
  assert.equal(index.locate(20.0, 59.0), null);
  assert.equal(index.locate(30.0, 70.0), null);
});

test('a small cell size gives the same answers', () => {
  const coarse = buildAreaIndex(FEATURES, 'posti_alue', 1);
  const fine = buildAreaIndex(FEATURES, 'posti_alue', 0.003);
  for (let x = 24.99; x <= 25.61; x += 0.007) {
    for (let y = 59.99; y <= 60.61; y += 0.007) {
      assert.equal(fine.locate(x, y), coarse.locate(x, y), `${x}, ${y}`);
    }
  }
});

test('a missing or repeated code, or a point geometry, fails', () => {
  const polygon = FEATURES[1]?.geometry ?? null;
  assert.throws(() => buildAreaIndex([{ properties: {}, geometry: polygon }]), /no posti_alue/);
  assert.throws(
    () =>
      buildAreaIndex([
        { properties: { posti_alue: '00200' }, geometry: polygon },
        { properties: { posti_alue: '00200' }, geometry: polygon },
      ]),
    /00200 appears twice/,
  );
  assert.throws(
    () =>
      buildAreaIndex([
        { properties: { posti_alue: '00400' }, geometry: { type: 'Point', coordinates: [25, 60] } },
      ]),
    /00400: geometry is Point/,
  );
});

test('answers from whole cells match the full test at every point', () => {
  // Cells of 0.01° make most cells whole: inside 00100, 00200 or nothing.
  const cached = buildAreaIndex(FEATURES, 'posti_alue', 0.01);
  const exact = buildAreaIndex(FEATURES, 'posti_alue', 10);
  for (let x = 24.995; x <= 25.605; x += 0.0037) {
    for (let y = 59.995; y <= 60.605; y += 0.0037) {
      assert.equal(cached.locate(x, y), exact.locate(x, y), `${x}, ${y}`);
    }
  }
});

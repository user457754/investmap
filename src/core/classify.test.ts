import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import {
  DIVERGING_PALETTE,
  NO_DATA_COLOUR,
  OUTSIDE,
  OUTSIDE_COLOUR,
  PALETTES,
  classify,
  classifyChange,
  classifyFor,
  classifyZones,
  intervalIndex,
  quantileBreaks,
  roundBoundaries,
} from './classify.ts';

const range = (n: number, from = 1) => Array.from({ length: n }, (_, i) => from + i);

describe('quantile classes', () => {
  test('Five classes: 455 distinct values split into 5 classes of about 91, each its own colour', () => {
    const values = range(455, 1000);
    const c = classify(
      values,
      values.map(() => 0),
    );
    assert.equal(c.ranges.length, 5);
    // The quantile boundaries 1 091, 1 182, 1 273 and 1 364 round to whole hundreds, so the
    // classes are about, not exactly, equal.
    assert.deepEqual(
      c.ranges.map((r) => [r.from, r.to]),
      [
        [undefined, 1100],
        [1100, 1200],
        [1200, 1300],
        [1300, 1400],
        [1400, undefined],
      ],
    );
    assert.deepEqual(
      c.ranges.map((r) => r.count),
      [100, 100, 100, 100, 55],
    );
    assert.equal(new Set(c.ranges.map((r) => r.colour)).size, 5);
    assert.deepEqual(
      c.ranges.map((r) => r.colour),
      PALETTES[5],
    );
    assert.equal(c.ranges[0]?.low, 1000);
    assert.equal(c.ranges[4]?.high, 1454);
    assert.equal(c.noData, 0);
  });

  test('Few distinct values: 3 distinct values give at most 3 classes', () => {
    const values = [1, 1, 1, 2, 2, 2, 3, 3, 3, 3];
    const c = classify(
      values,
      values.map(() => 0),
    );
    assert.equal(c.ranges.length, 3);
    assert.deepEqual(
      c.ranges.map((r) => [r.from, r.to, r.count]),
      [
        [undefined, 2, 3],
        [2, 3, 3],
        [3, undefined, 4],
      ],
    );
    assert.deepEqual(
      c.ranges.map((r) => r.colour),
      PALETTES[c.ranges.length],
    );
  });

  test('equal values always fall in the same class', () => {
    const values = [5, 5, 5, 5, 5, 5, 7, 8, 9, 10];
    const c = classify(
      values,
      values.map(() => 0),
    );
    const classes = new Set([0, 1, 2, 3, 4, 5].map((i) => c.classOf[i]));
    assert.equal(classes.size, 1);
    const sorted = [...values].sort((a, b) => a - b);
    assert.deepEqual(quantileBreaks(sorted), [5, 8, 10]);
  });

  test('a single value gives one class', () => {
    const c = classify([42], [0]);
    assert.equal(c.ranges.length, 1);
    assert.deepEqual(c.ranges[0], { low: 42, high: 42, colour: PALETTES[1]?.[0], count: 1 });
  });

  test('no values give no classes and every area is no data', () => {
    const c = classify([null, null], [3, 2]);
    assert.deepEqual(c.ranges, []);
    assert.equal(c.noData, 2);
    assert.deepEqual([...c.classOf], [-1, -1]);
  });

  test('missing and suppressed areas are no data, whatever their value', () => {
    const c = classify([10, null, 30, 0], [0, 3, 0, 2]);
    assert.equal(c.noData, 2);
    assert.deepEqual(
      [...c.classOf].map((x) => x >= 0),
      [true, false, true, false],
    );
  });

  test('the no-data colour is not a palette colour', () => {
    for (const colours of Object.values(PALETTES)) assert.ok(!colours.includes(NO_DATA_COLOUR));
  });
});

describe('rounded boundaries', () => {
  test('Rounded boundaries: two significant figures', () => {
    assert.deepEqual(roundBoundaries([1294, 1812, 2273, 3182]), [1300, 1800, 2300, 3200]);
    assert.deepEqual(roundBoundaries([22.2, 26606]), [22, 27000]);
  });

  test('a value exactly on a boundary is in the class above it', () => {
    const boundaries = [1300, 1800, 2300, 3200];
    assert.equal(intervalIndex(1800, boundaries), 2);
    assert.equal(intervalIndex(1799.9, boundaries), 1);
    assert.equal(intervalIndex(100, boundaries), 0);
    assert.equal(intervalIndex(3200, boundaries), 4);
    // In a classification too: 1 800 €/m² is in the third class, 1 300–1 800 is below it.
    const values = [
      ...Array.from({ length: 10 }, (_, i) => 1000 + i * 10),
      ...Array.from({ length: 10 }, (_, i) => 1300 + i * 50),
      ...Array.from({ length: 10 }, (_, i) => 1800 + i * 50),
      ...Array.from({ length: 10 }, (_, i) => 2300 + i * 90),
      ...Array.from({ length: 10 }, (_, i) => 3200 + i * 500),
    ];
    const c = classify(
      values,
      values.map(() => 0),
    );
    assert.deepEqual(
      c.ranges.map((r) => r.to),
      [1300, 1800, 2300, 3200, undefined],
    );
    assert.equal(c.classOf[values.indexOf(1800)], 2);
    assert.equal(c.classOf[values.indexOf(1750)], 1);
  });

  test('Close boundaries: 2 140 and 2 149 make every boundary use three figures', () => {
    assert.deepEqual(roundBoundaries([1500, 2140, 2149, 3000]), [1500, 2140, 2150, 3000]);
    assert.deepEqual(roundBoundaries([1234, 2140, 2149]), [1230, 2140, 2150]);
  });

  test('a class left empty by rounding is dropped, and the classes still touch', () => {
    // 1 000 and 1 040 round to the same 1 000 as the lowest value: nothing is below it.
    const values = [1000, 1000, 1040, 1040, 1100, 1100, 1300, 1300, 1600, 1600];
    const c = classify(
      values,
      values.map(() => 0),
    );
    assert.ok(c.ranges.every((r) => r.count > 0));
    assert.equal(c.ranges[0]?.from, undefined);
    assert.equal(c.ranges.at(-1)?.to, undefined);
    for (let k = 1; k < c.ranges.length; k++) {
      assert.equal(c.ranges[k]?.from, c.ranges[k - 1]?.to);
    }
    assert.deepEqual(
      c.ranges.map((r) => r.colour),
      PALETTES[c.ranges.length],
    );
  });
});

describe('change classes', () => {
  test('Change metric: a middle reaching ±1,47 % runs from −1,5 % to 1,5 % and contains 0', () => {
    // 10 small changes up to ±1,47, then falls and rises beyond.
    const small = [-1.47, -1.2, -0.8, -0.3, 0, 0.2, 0.6, 1.1, 1.3, 1.47];
    const values = [...range(20).map((i) => -i - 2), ...small, ...range(20).map((i) => i + 2)];
    const c = classifyChange(
      values,
      values.map(() => 0),
    );
    const middle = c.ranges[2];
    assert.equal(middle?.colour, DIVERGING_PALETTE[2]);
    assert.deepEqual([middle?.from, middle?.to], [-1.5, 1.5]);
    assert.equal(c.classOf[values.indexOf(0)], 2);
    assert.equal(c.classOf[values.indexOf(1.47)], 2);
    assert.equal(c.classOf[values.indexOf(-1.47)], 2);
    // The classes touch, with open outer ends.
    assert.equal(c.ranges[1]?.to, -1.5);
    assert.equal(c.ranges[3]?.from, 1.5);
    assert.equal(c.ranges[0]?.from, undefined);
    assert.equal(c.ranges[4]?.to, undefined);
  });

  test('only falls: no rise class, and the middle keeps ±M around 0', () => {
    const values = range(30).map((i) => -i / 2);
    const c = classifyChange(
      values,
      values.map(() => 0),
    );
    assert.ok(c.ranges.every((r) => !DIVERGING_PALETTE.slice(3).includes(r.colour)));
    const middle = c.ranges.find((r) => r.colour === DIVERGING_PALETTE[2]);
    assert.ok(middle && (middle.from ?? 0) < 0 && (middle.to ?? 0) > 0);
    assert.equal(middle?.from, -(middle?.to ?? 0));
    assert.equal(
      c.ranges.reduce((n, r) => n + r.count, 0),
      30,
    );
  });

  test('mostly no change: with M = 0 the middle class is 0 alone', () => {
    const values = [0, 0, 0, 0, 0, -3, -5, 2, 4, 6];
    const c = classifyChange(
      values,
      values.map(() => 0),
    );
    const middle = c.ranges.find((r) => r.colour === DIVERGING_PALETTE[2]);
    assert.deepEqual([middle?.low, middle?.high, middle?.count], [0, 0, 5]);
    assert.equal(c.ranges.at(-1)?.colour, DIVERGING_PALETTE[4]);
  });

  test('Falls and rises are distinguished: falls, the middle and rises have different hues', () => {
    // 20 falls, 20 rises and 10 small changes around 0.
    const values = [
      ...range(20).map((i) => -i - 5),
      ...range(10).map((i) => (i - 5) / 10),
      ...range(20).map((i) => i + 5),
    ];
    const c = classifyChange(
      values,
      values.map(() => 0),
    );
    assert.deepEqual(
      c.ranges.map((r) => r.colour),
      DIVERGING_PALETTE,
    );
    const middle = c.ranges[2];
    assert.ok(middle && middle.low <= 0 && middle.high >= 0, 'the middle class contains 0');
    const hue = (v: number) => c.ranges[c.classOf[values.indexOf(v)] ?? -1]?.colour;
    assert.notEqual(hue(-10), hue(10));
    assert.ok(DIVERGING_PALETTE.slice(0, 2).includes(hue(-24) ?? ''));
    assert.ok(DIVERGING_PALETTE.slice(3).includes(hue(24) ?? ''));
    assert.equal(hue(0), DIVERGING_PALETTE[2]);
  });

  test('only rises: no fall class is shown, and rises keep their own hues', () => {
    const values = range(30).map((i) => i / 2);
    const c = classifyChange(
      values,
      values.map(() => 0),
    );
    assert.ok(c.ranges.every((r) => !DIVERGING_PALETTE.slice(0, 2).includes(r.colour)));
    assert.equal(
      c.ranges.reduce((n, r) => n + r.count, 0),
      30,
    );
  });

  test('areas without a value are counted as no data', () => {
    const c = classifyChange([-3, null, 4], [0, 3, 0]);
    assert.equal(c.noData, 1);
    assert.equal(c.classOf[1], -1);
  });

  test('classifyFor uses quantile classes for levels and shares', () => {
    const values = range(10);
    const states = values.map(() => 0);
    assert.deepEqual(classifyFor('share', values, states), classify(values, states));
    assert.deepEqual(classifyFor('change', values, states), classifyChange(values, states));
  });
});

describe('classes over price areas', () => {
  test('Large city does not dominate: a price area of 60 postal code areas counts once', () => {
    // Price area 0 (value 9000) covers 60 postal code areas, areas 1–4 two each.
    const z = [...Array<number>(60).fill(0), 1, 1, 2, 2, 3, 3, 4, 4];
    const zoneValues = [9000, 1000, 2000, 3000, 4000];
    const values = z.map((k) => zoneValues[k] ?? null);
    const c = classifyZones(
      'level',
      values,
      values.map(() => 1),
      z,
    );
    // Five areas, five classes: the city's value is one of five, not 60 of 68.
    assert.equal(c.ranges.length, 5);
    assert.deepEqual(
      c.ranges.map((r) => [r.low, r.high]),
      [
        [1000, 1000],
        [2000, 2000],
        [3000, 3000],
        [4000, 4000],
        [9000, 9000],
      ],
    );
    // Counts are postal code areas, every one of an area in the same class.
    assert.deepEqual(
      c.ranges.map((r) => r.count),
      [2, 2, 2, 2, 60],
    );
    assert.ok(z.every((k, i) => c.classOf[i] === (k === 0 ? 4 : k - 1)));
  });

  test('areas outside every price area and suppressed areas are counted apart', () => {
    const c = classifyZones(
      'level',
      [5000, 5000, null, null, null],
      [1, 1, 2, 2, 3],
      [0, 0, 1, 1, -1],
    );
    assert.equal(c.outside, 1);
    assert.equal(c.noData, 2);
    assert.deepEqual([...c.classOf], [0, 0, -1, -1, OUTSIDE]);
    assert.equal(c.ranges[0]?.count, 2);
  });

  test('a quarterly change uses the diverging classes centred on 0', () => {
    const z = [0, 0, 1, 2, 3, 4];
    const zoneValues = [-6, -2, 0.5, 3, 8];
    const values = z.map((k) => zoneValues[k] ?? null);
    const c = classifyZones(
      'change',
      values,
      values.map(() => 1),
      z,
    );
    assert.ok(c.ranges.every((r) => DIVERGING_PALETTE.includes(r.colour)));
    const zoneOnly = classifyChange(
      zoneValues,
      zoneValues.map(() => 0),
    );
    assert.deepEqual(
      c.ranges.map((r) => [r.low, r.high, r.colour]),
      zoneOnly.ranges.map((r) => [r.low, r.high, r.colour]),
    );
    assert.equal(c.classOf[0], c.classOf[1]);
  });

  test('the outside colour is neither a palette colour nor the no-data colour', () => {
    const all = [...Object.values(PALETTES).flat(), ...DIVERGING_PALETTE, NO_DATA_COLOUR];
    assert.ok(!all.includes(OUTSIDE_COLOUR));
  });
});

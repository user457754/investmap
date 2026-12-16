import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { NO_DATA_COLOUR, PALETTES, classify, quantileBreaks } from './classify.ts';

const range = (n: number, from = 1) => Array.from({ length: n }, (_, i) => from + i);

describe('quantile classes', () => {
  test('Five classes: 455 distinct values split into 5 classes of about 91, each its own colour', () => {
    const values = range(455, 1000);
    const c = classify(
      values,
      values.map(() => 0),
    );
    assert.equal(c.ranges.length, 5);
    assert.deepEqual(
      c.ranges.map((r) => r.count),
      [91, 91, 91, 91, 91],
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
    assert.ok(c.ranges.length <= 3);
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

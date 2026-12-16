import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { median, percentileRanks } from './stats.ts';

describe('median', () => {
  test('Municipal median: the middle of five values', () => {
    assert.equal(median([3000, 1800, 2400, 1900, 2000]), 2000);
  });

  test('an even count gives the mean of the two middle values', () => {
    assert.equal(median([4, 1, 3, 2]), 2.5);
  });

  test('no values give null', () => {
    assert.equal(median([]), null);
  });
});

describe('percentileRanks', () => {
  test('Highest value: an area above all others gets 100, the lowest 0', () => {
    assert.deepEqual(percentileRanks([10, 30, 20], [0, 0, 0]), [0, 100, 50]);
  });

  test('Area without a value: no percentile, and the others are ranked without it', () => {
    assert.deepEqual(percentileRanks([10, 999, 30, null], [0, 2, 0, 3]), [0, null, 100, null]);
  });

  test('ties count as half', () => {
    // 5 is above one area and equal to one other: (1 + 0.5) / 3 = 50 %.
    assert.deepEqual(percentileRanks([1, 5, 5, 9], [0, 0, 0, 0]), [0, 50, 50, 100]);
  });

  test('fewer than two areas with a value: nobody gets a percentile', () => {
    assert.deepEqual(percentileRanks([7, null], [0, 3]), [null, null]);
    assert.deepEqual(percentileRanks([], []), []);
  });
});

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { STATE_COARSE, STATE_OK, STATE_SUPPRESSED } from '../core/classify.ts';
import { countWithin, extent, niceStep, parseFinnish, valueAt, within } from './values.ts';

const YEARLY = {
  values: {
    v: [1000, 2500, null, 4000, 3000],
    s: [STATE_OK, STATE_OK, STATE_OK, STATE_SUPPRESSED, STATE_COARSE],
  },
  zones: null,
};
const QUARTERLY = {
  values: { v: [1000, 2000, 3000], s: [STATE_OK, STATE_COARSE, STATE_OK] },
  zones: { areas: [{ id: 'a', name: 'A' }], z: [0, 0, -1] },
};

describe('statistic values', () => {
  test('a yearly value counts only when published', () => {
    assert.deepEqual(
      YEARLY.values.v.map((_, i) => valueAt(YEARLY, i)),
      [1000, 2500, null, null, null],
    );
  });

  test('a quarterly value counts also when coarse, but not outside every price area', () => {
    assert.deepEqual(
      [0, 1, 2].map((i) => valueAt(QUARTERLY, i)),
      [1000, 2000, null],
    );
  });

  test('both range ends are included and an open end does not limit', () => {
    assert.equal(within(2500, undefined, 2500), true);
    assert.equal(within(1000, 1000, 2500), true);
    assert.equal(within(2501, undefined, 2500), false);
    assert.equal(within(-5), true);
  });

  test('the extent and the count are over the areas with a value', () => {
    assert.deepEqual(extent(YEARLY), { lo: 1000, hi: 2500, total: 2 });
    assert.deepEqual(extent({ values: { v: [null], s: [STATE_OK] }, zones: null }), {
      lo: 0,
      hi: 0,
      total: 0,
    });
    assert.equal(countWithin(YEARLY, undefined, 2500), 2);
    assert.equal(countWithin(YEARLY, 2000), 1);
    assert.equal(countWithin(QUARTERLY, 1500), 1);
  });

  test('steps are about a hundredth of the span, in 1, 2 or 5 times a power of ten', () => {
    assert.equal(niceStep(1000, 8000), 100);
    assert.equal(niceStep(0, 31), 0.5);
    assert.equal(niceStep(14000, 40000), 500);
    assert.equal(niceStep(0, 1.5), 0.02);
    assert.equal(niceStep(5, 5), 1);
  });

  test('typed limits are read in Finnish or plain format', () => {
    assert.equal(parseFinnish('2 500'), 2500);
    assert.equal(parseFinnish('2\u00a0500,5'), 2500.5);
    assert.equal(parseFinnish('26606'), 26606);
    assert.equal(parseFinnish('22.2'), 22.2);
    assert.equal(parseFinnish('\u22123,5'), -3.5);
    assert.ok(Number.isNaN(parseFinnish('abc')));
    assert.ok(Number.isNaN(parseFinnish('')));
  });
});

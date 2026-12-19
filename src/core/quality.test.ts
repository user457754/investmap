import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { FEW_SALES, fewSalesOfChange, isFewSales } from './quality.ts';

describe('few sales', () => {
  test('the threshold is 10 sales', () => {
    assert.equal(FEW_SALES, 10);
  });

  test('6 and 9 sales are few, 10 is not, and an unknown count is not', () => {
    assert.equal(isFewSales(6), true);
    assert.equal(isFewSales(9), true);
    assert.equal(isFewSales(10), false);
    assert.equal(isFewSales(null), false);
    assert.equal(isFewSales(undefined), false);
    assert.equal(isFewSales(Number.NaN), false);
  });

  test('a price change warns with the smaller count when either year has few sales', () => {
    assert.equal(fewSalesOfChange(7, 30), 7);
    assert.equal(fewSalesOfChange(30, 8), 8);
    assert.equal(fewSalesOfChange(9, 6), 6);
    assert.equal(fewSalesOfChange(10, 12), null);
    assert.equal(fewSalesOfChange(null, 12), null);
  });
});

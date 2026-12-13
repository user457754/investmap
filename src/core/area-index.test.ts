import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { createAreaLookup, type AreaIndex } from './area-index.ts';

const INDEX: AreaIndex = {
  vintage: 2026,
  codes: ['00100', '40100'],
  names: ['Helsinki keskusta - Etu-Töölö', 'Jyväskylä Keskus'],
  municipalities: ['Helsinki', 'Jyväskylä'],
};

describe('area index lookup', () => {
  const lookup = createAreaLookup(INDEX);

  test('finds an area by postal code', () => {
    assert.deepEqual(lookup('40100'), {
      code: '40100',
      name: 'Jyväskylä Keskus',
      municipality: 'Jyväskylä',
    });
    assert.equal(lookup('00100')?.municipality, 'Helsinki');
  });

  test('an unknown code gives undefined', () => {
    assert.equal(lookup('99999'), undefined);
  });

  for (const bad of ['100', 100, null, undefined, '0010A', ' 00100']) {
    test(`an invalid code ${JSON.stringify(bad)} gives undefined`, () => {
      assert.equal(lookup(bad), undefined);
    });
  }

  test('arrays of different length are rejected', () => {
    assert.throws(() => createAreaLookup({ ...INDEX, names: ['x'] }), /differ in length/);
  });
});

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { parseAreaSeriesFile } from './area-series.ts';

const VALID = {
  areas: ['40100', '40200'],
  municipalities: ['179'],
  m: [0, 0],
  years: {
    population: {
      periods: ['2023', '2024'],
      v: [
        [1, 2],
        [null, 3],
      ],
      s: [
        [0, 0],
        [3, 0],
      ],
    },
  },
  latest: { population: { period: '2024', v: [2, 3], s: [0, 0], p: [0, 100] } },
  medians: { population: [null] },
  quarterly: {
    'price_m2_q-flat2': {
      period: '2026Q3',
      preliminary: true,
      v: [2363, 2363],
      s: [1, 1],
      zone: [0, 0],
      zones: [{ id: 'jkl', name: 'Jyväskylä' }],
    },
  },
  region: {
    'price_m2_q-flat2': { regions: [{ id: 'MK13', name: 'Keski-Suomi' }], r: [0, 0], v: [1450] },
  },
  breaks: { transactions: 2019 },
};

const clone = () => JSON.parse(JSON.stringify(VALID)) as typeof VALID;

describe('area series file', () => {
  test('accepts a valid file', () => {
    assert.deepEqual(parseAreaSeriesFile(clone(), '40'), VALID);
  });

  test('rejects an area of another prefix', () => {
    assert.throws(() => parseAreaSeriesFile(clone(), '33'), /area series file 33 is not valid/);
  });

  test('rejects rows of the wrong length, bad states and bad indexes', () => {
    const broken: ((f: ReturnType<typeof clone>) => void)[] = [
      (f) => (f.years.population.v = [[1, 2]]),
      (f) => (f.years.population.s[0] = [0, 7]),
      (f) => (f.latest.population.p = [0]),
      (f) => (f.m = [0, 1]),
      (f) => (f.quarterly['price_m2_q-flat2'].zone = [0, 1]),
      (f) => (f.region['price_m2_q-flat2'].v = []),
      (f) => (f.medians.population = []),
      (f) => (f.breaks.transactions = 2019.5),
      (f) => (f.areas = []),
    ];
    for (const change of broken) {
      const f = clone();
      change(f);
      assert.throws(() => parseAreaSeriesFile(f, '40'), /not valid/);
    }
  });
});

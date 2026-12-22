import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { parseKuntaSeriesFile } from './kunta-series.ts';

const FILE = {
  areas: ['179', '186'],
  years: {
    crime_rate: {
      periods: ['2024', '2025'],
      v: [
        [61.2, 63.4],
        [null, 40.1],
      ],
      s: [
        [0, 0],
        [3, 0],
      ],
    },
  },
  quarterly: {
    'price_m2_q-flats': { period: '2026Q3', preliminary: true, v: [2650, null], s: [0, 3] },
  },
};
const copy = () => JSON.parse(JSON.stringify(FILE)) as typeof FILE;

describe('municipality series file', () => {
  test('a valid file is returned as it is', () => {
    assert.deepEqual(parseKuntaSeriesFile(copy(), '1'), FILE);
  });

  test('wrong codes, lengths, periods or states are not valid', () => {
    const bad = (edit: (f: ReturnType<typeof copy>) => void, digit = '1') => {
      const f = copy();
      edit(f);
      assert.throws(
        () => parseKuntaSeriesFile(f, digit),
        /municipality series file . is not valid/,
      );
    };
    bad(() => undefined, '2');
    bad((f) => (f.areas = ['00179', '186']));
    bad((f) => (f.areas = []));
    bad((f) => f.years.crime_rate.v.pop());
    bad((f) => (f.years.crime_rate.periods = ['2024', '2025Q1']));
    bad((f) => (f.years.crime_rate.s[0] = [0, 4]));
    bad((f) => (f.quarterly['price_m2_q-flats'].period = '2026'));
    bad((f) => ((f.quarterly['price_m2_q-flats'] as Record<string, unknown>).preliminary = 'no'));
    bad((f) => (f.quarterly['price_m2_q-flats'].v = [2650]));
  });
});

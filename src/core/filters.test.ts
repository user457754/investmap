import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import type { DataManifest, SeriesFiles } from './data-manifest.ts';
import { changeChoice, firstChoice } from './filter-edits.ts';
import {
  choiceText,
  hasLimit,
  isConditions,
  parseChoices,
  sortChoices,
  type StatChoice,
} from './filters.ts';
import { isPreliminary } from './selection.ts';

function files(id: string, periods: (number | string)[], preliminary?: string[]): SeriesFiles {
  const list = periods.map(String);
  return {
    periods: list,
    files: Object.fromEntries(list.map((p) => [p, `data/m/${id}-${p}.00000000.json`])),
    ...(preliminary ? { preliminary } : {}),
  };
}

const QUARTERS = ['2026Q1', '2026Q2', '2026Q3'];
const MANIFEST: DataManifest = {
  version: 3,
  generated: '2026-12-16',
  areaVintage: 2026,
  areas: 'data/areas.00000000.json',
  tiles: 't/00000000/{z}/{x}/{y}.pbf',
  metrics: {
    price_m2: {
      unit: 'EUR/m2',
      kind: 'level',
      sources: { year: '13mu', quarter: '15is' },
      dwellingTypes: ['studio', 'flat2', 'flat3', 'row'],
      series: {
        'price_m2-flat2': files('price_m2-flat2', [2024, 2025]),
        'price_m2-row': files('price_m2-row', [2024, 2025]),
        'price_m2_q-flat2': files('price_m2_q-flat2', QUARTERS, ['2026Q3']),
        'price_m2_q-row': files('price_m2_q-row', QUARTERS, ['2026Q3']),
      },
    },
    transactions: {
      unit: 'count',
      kind: 'level',
      sources: { year: '13mu' },
      dwellingTypes: ['studio', 'flat2', 'flat3', 'row'],
      series: { 'transactions-row': files('transactions-row', [2024, 2025]) },
    },
    income_mean: {
      unit: 'EUR/year',
      kind: 'level',
      sources: { year: '12f1' },
      series: { income_mean: files('income_mean', [2023, 2024]) },
    },
    income_median: {
      unit: 'EUR/year',
      kind: 'level',
      sources: { year: '12f1' },
      series: { income_median: files('income_median', [2023, 2024]) },
    },
  },
  default: { metric: 'price_m2', dwellingType: 'flat2', period: '2025' },
};

const PRICE: StatChoice = {
  selection: { metric: 'price_m2', dwellingType: 'flat2', period: '2025' },
};
const INCOME: StatChoice = {
  selection: { metric: 'income_median', dwellingType: 'flat2', period: '2024' },
};

describe('statistic choices', () => {
  describe('mode', () => {
    test('one statistic without a range, alone, is value mode', () => {
      assert.equal(isConditions([PRICE], 0), false);
    });

    test('a range turns conditions mode on', () => {
      assert.equal(isConditions([{ ...PRICE, max: 2500 }], 0), true);
      assert.equal(hasLimit({ ...PRICE, min: 0 }), true);
      assert.equal(hasLimit(PRICE), false);
    });

    test('a second statistic, or a distance layer with a statistic, is conditions mode', () => {
      assert.equal(isConditions([PRICE, INCOME], 0), true);
      assert.equal(isConditions([PRICE], 1), true);
    });

    test('nothing ticked is value mode, with or without distance layers', () => {
      assert.equal(isConditions([], 0), false);
      assert.equal(isConditions([], 2), false);
    });
  });

  describe('latest period', () => {
    test('a ticked group starts with its first statistic in its latest year, no range', () => {
      assert.deepEqual(firstChoice(MANIFEST, 'prices'), PRICE);
      assert.deepEqual(firstChoice(MANIFEST, 'income'), {
        selection: { metric: 'income_mean', dwellingType: 'flat2', period: '2024' },
      });
      assert.equal(firstChoice(MANIFEST, 'rents'), null);
    });

    test('quarterly data uses the latest quarter, marked preliminary', () => {
      const q = changeChoice(MANIFEST, PRICE, { frequency: 'quarter' });
      assert.deepEqual(q?.selection, {
        metric: 'price_m2',
        dwellingType: 'flat2',
        period: '2026Q3',
      });
      assert.equal(q && isPreliminary(MANIFEST, q.selection), true);
      const back = q && changeChoice(MANIFEST, q, { frequency: 'year' });
      assert.equal(back?.selection.period, '2025');
    });
  });

  describe('range reset', () => {
    test('a dwelling type, statistic or frequency change resets the range', () => {
      const limited: StatChoice = { ...PRICE, min: 1000, max: 2500 };
      assert.deepEqual(changeChoice(MANIFEST, limited, { dwellingType: 'row' }), {
        selection: {
          metric: 'price_m2',
          dwellingType: 'row',
          period: '2025',
          preferredDwellingType: 'row',
        },
      });
      const q = changeChoice(MANIFEST, limited, { frequency: 'quarter' });
      assert.equal(q && hasLimit(q), false);
      const m = changeChoice(MANIFEST, { ...INCOME, min: 1 }, { metric: 'income_mean' });
      assert.deepEqual(m, {
        selection: { metric: 'income_mean', dwellingType: 'flat2', period: '2024' },
      });
    });
  });

  describe('link items', () => {
    test('an item reads back to its choice', () => {
      for (const choice of [
        PRICE,
        { ...PRICE, min: 1200, max: 2500 },
        { ...INCOME, min: 26606 },
        { selection: { metric: 'price_m2', dwellingType: 'row', period: '2026Q3' }, max: 3000.5 },
      ] satisfies StatChoice[]) {
        assert.deepEqual(parseChoices(choiceText(choice), MANIFEST), [choice], choiceText(choice));
      }
    });

    test('choices sort by group', () => {
      assert.deepEqual(sortChoices([INCOME, PRICE]), [PRICE, INCOME]);
    });
  });
});

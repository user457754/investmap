import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import type { DataManifest, SeriesFiles } from './data-manifest.ts';
import { changeChoice, newCondition } from './filter-edits.ts';
import {
  choiceText,
  effective,
  hasLimit,
  parseChoices,
  statKey,
  type StatChoice,
} from './filters.ts';
import type { MetricId } from './map-metrics.ts';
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
  describe('conditions', () => {
    test('only a condition with a limit has an effect', () => {
      assert.equal(hasLimit({ ...PRICE, min: 0 }), true);
      assert.equal(hasLimit(PRICE), false);
      const limited = { ...INCOME, min: 30000 };
      assert.deepEqual(effective([PRICE, limited]), [limited]);
    });

    test('a condition is identified by statistic, dwelling type and frequency', () => {
      assert.equal(statKey({ ...PRICE.selection, period: '2026Q3' }), 'price_m2.flat2.q');
      assert.equal(statKey(INCOME.selection), 'income_median');
    });

    test('two of one group, and one statistic with two dwelling types; a repeated one once', () => {
      const text =
        'income_mean:1-,price_m2.row:-2000,income_median:2-,price_m2.flat2,income_mean:9-';
      assert.deepEqual(parseChoices(text, MANIFEST).map(choiceText), text.split(',').slice(0, 4));
    });
  });

  describe('adding', () => {
    const add = (metric: MetricId, conditions: StatChoice[] = [], colour = PRICE.selection) =>
      newCondition(MANIFEST, metric, colour, conditions);

    test('the statistic on the map gives its own dwelling type and frequency', () => {
      const row = { ...PRICE.selection, dwellingType: 'row', period: '2026Q3' } as const;
      assert.deepEqual(add('price_m2', [], row), { selection: row });
    });

    test('another statistic starts at its default type, latest year and no range', () => {
      assert.deepEqual(add('income_median'), INCOME);
      assert.deepEqual(add('price_m2', [], INCOME.selection), PRICE);
      assert.equal(add('rent_m2'), null);
    });

    test('a statistic that is there gets its next dwelling type, until all are there', () => {
      const conditions: StatChoice[] = [];
      for (let c = add('price_m2'); c; c = add('price_m2', conditions)) conditions.push(c);
      assert.deepEqual(conditions.map(choiceText), [
        'price_m2.flat2',
        'price_m2.row',
        'price_m2.flat2.q',
        'price_m2.row.q',
      ]);
      assert.equal(add('income_median', [{ ...INCOME, min: 1 }]), null);
    });
  });

  describe('latest period', () => {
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
  });
});

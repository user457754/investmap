import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import type { DataManifest, SeriesFiles } from './data-manifest.ts';
import {
  availableDwellingTypes,
  availableFrequencies,
  availableMetrics,
  availablePeriods,
  changeSelection,
  isPreliminary,
  type Selection,
} from './selection.ts';

function files(id: string, periods: (number | string)[], table?: string): SeriesFiles {
  const list = periods.map(String);
  return {
    periods: list,
    files: Object.fromEntries(list.map((p) => [p, `data/m/${id}-${p}.00000000.json`])),
    ...(table ? { zones: `data/z/${table}.00000000.json` } : {}),
  };
}

const QUARTERS = ['2025Q3', '2025Q4', '2026Q1', '2026Q2', '2026Q3'];
const PRELIMINARY = ['2026Q1', '2026Q2', '2026Q3'];
const quarterly = (id: string): SeriesFiles => ({
  ...files(id, QUARTERS, '15is'),
  preliminary: PRELIMINARY,
});

const PRICE_YEARS = [2009, 2019, 2020, 2025];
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
        'price_m2-flat2': files('price_m2-flat2', PRICE_YEARS),
        'price_m2-row': files('price_m2-row', PRICE_YEARS),
        'price_m2_q-studio': quarterly('price_m2_q-studio'),
        'price_m2_q-flat2': quarterly('price_m2_q-flat2'),
        'price_m2_q-row': quarterly('price_m2_q-row'),
      },
    },
    price_change: {
      unit: '%',
      kind: 'change',
      derived: true,
      sources: { year: '13mu' },
      dwellingTypes: ['studio', 'flat2', 'flat3', 'row'],
      series: {
        'price_change-flat2': files('price_change-flat2', [2019, 2020, 2025]),
        'price_change-row': files('price_change-row', [2019, 2020, 2025]),
      },
    },
    transactions: {
      unit: 'count',
      kind: 'level',
      sources: { year: '13mu' },
      dwellingTypes: ['studio', 'flat2', 'flat3', 'row'],
      series: {
        'transactions-flat2': files('transactions-flat2', PRICE_YEARS),
        'transactions-row': files('transactions-row', PRICE_YEARS),
      },
    },
    rent_m2: {
      unit: 'EUR/m2',
      kind: 'level',
      sources: { quarter: '15fa' },
      dwellingTypes: ['all', 'studio', 'flat2', 'flat3'],
      series: {
        'rent_m2-all': files('rent_m2-all', QUARTERS, '15fa'),
        'rent_m2-flat2': files('rent_m2-flat2', QUARTERS, '15fa'),
      },
    },
    population: {
      unit: 'persons',
      kind: 'level',
      sources: { year: '12ey' },
      series: { population: files('population', [2010, 2020, 2024]) },
    },
  },
  default: { metric: 'price_m2', dwellingType: 'flat2', period: '2025' },
};

const DEFAULT: Selection = { metric: 'price_m2', dwellingType: 'flat2', period: '2025' };
const step = (s: Selection | null, change: Parameters<typeof changeSelection>[2]): Selection => {
  const next = changeSelection(MANIFEST, s ?? DEFAULT, change);
  assert.ok(next);
  return next;
};

describe('selection', () => {
  test('periods are listed latest first', () => {
    assert.deepEqual(availablePeriods(MANIFEST, 'population', 'flat2', 'year'), [
      '2024',
      '2020',
      '2010',
    ]);
    assert.deepEqual(availablePeriods(MANIFEST, 'price_m2', 'flat2', 'quarter'), [
      '2026Q3',
      '2026Q2',
      '2026Q1',
      '2025Q4',
      '2025Q3',
    ]);
  });

  test('metrics, frequencies and dwelling types are those with values', () => {
    assert.deepEqual(availableMetrics(MANIFEST), [
      'price_m2',
      'price_change',
      'transactions',
      'rent_m2',
      'population',
    ]);
    assert.deepEqual(availableDwellingTypes(MANIFEST, 'price_m2', 'year'), ['flat2', 'row']);
    assert.deepEqual(availableDwellingTypes(MANIFEST, 'price_m2', 'quarter'), [
      'studio',
      'flat2',
      'row',
    ]);
    assert.deepEqual(availableDwellingTypes(MANIFEST, 'population', 'year'), []);
    assert.deepEqual(availableFrequencies(MANIFEST, 'price_m2'), ['year', 'quarter']);
    assert.deepEqual(availableFrequencies(MANIFEST, 'rent_m2'), ['quarter']);
  });

  test('Metric without quarterly data: population offers only yearly values', () => {
    assert.deepEqual(availableFrequencies(MANIFEST, 'population'), ['year']);
  });

  test('Switching price per m² to quarterly: the latest quarter is shown', () => {
    assert.deepEqual(step(DEFAULT, { frequency: 'quarter' }), {
      metric: 'price_m2',
      dwellingType: 'flat2',
      period: '2026Q3',
    });
  });

  test('Back to yearly: the latest year is shown', () => {
    const q = step(DEFAULT, { frequency: 'quarter' });
    const older = step(q, { period: '2025Q4' });
    assert.deepEqual(step(older, { frequency: 'year' }), DEFAULT);
  });

  test('Quarter kept across dwelling types: 2026Q2 stays when switching to studios', () => {
    const q2 = step(step(DEFAULT, { frequency: 'quarter' }), { period: '2026Q2' });
    const studio = step(q2, { dwellingType: 'studio' });
    assert.equal(studio.period, '2026Q2');
    assert.equal(studio.dwellingType, 'studio');
  });

  test('a quarter becomes the latest year for a metric with only yearly values', () => {
    const q = step(DEFAULT, { frequency: 'quarter' });
    assert.deepEqual(step(q, { metric: 'population' }), {
      metric: 'population',
      dwellingType: 'flat2',
      period: '2024',
    });
  });

  test('Choosing rent per m² from row houses: all dwellings are shown, quarterly', () => {
    const rows = step(DEFAULT, { dwellingType: 'row' });
    const rent = step(rows, { metric: 'rent_m2' });
    assert.equal(rent.dwellingType, 'all');
    assert.equal(rent.period, '2026Q3');
  });

  test('Back to prices: row houses are restored', () => {
    const rows = step(DEFAULT, { dwellingType: 'row' });
    const rent = step(rows, { metric: 'rent_m2' });
    const back = step(rent, { metric: 'price_m2' });
    assert.equal(back.dwellingType, 'row');
    assert.equal(back.period, '2026Q3');
  });

  test('Dwelling type kept: row houses stay when switching to the number of transactions', () => {
    const rows = step(DEFAULT, { dwellingType: 'row' });
    assert.deepEqual(step(rows, { metric: 'transactions' }), {
      metric: 'transactions',
      dwellingType: 'row',
      period: '2025',
      preferredDwellingType: 'row',
    });
  });

  test('Year kept: 2020 stays when switching to population', () => {
    const in2020 = step(DEFAULT, { period: '2020' });
    assert.deepEqual(step(in2020, { metric: 'population' }), {
      metric: 'population',
      dwellingType: 'flat2',
      period: '2020',
    });
  });

  test('Year not available: 2025 becomes 2024 for population', () => {
    assert.deepEqual(step(DEFAULT, { metric: 'population' }), {
      metric: 'population',
      dwellingType: 'flat2',
      period: '2024',
    });
  });

  test('the dwelling type is remembered through a metric without one', () => {
    const rows = step(DEFAULT, { dwellingType: 'row' });
    const pop = step(rows, { metric: 'population' });
    assert.equal(step(pop, { metric: 'price_m2' }).dwellingType, 'row');
  });

  test('Selecting price change: two-room flats stay selected, in the same year', () => {
    assert.deepEqual(step(DEFAULT, { metric: 'price_change' }), {
      metric: 'price_change',
      dwellingType: 'flat2',
      period: '2025',
    });
  });

  test('preliminary quarters are recognised', () => {
    const q = step(DEFAULT, { frequency: 'quarter' });
    assert.equal(isPreliminary(MANIFEST, q), true);
    assert.equal(isPreliminary(MANIFEST, step(q, { period: '2025Q4' })), false);
    assert.equal(isPreliminary(MANIFEST, DEFAULT), false);
  });

  test('a choice without values gives null', () => {
    assert.equal(changeSelection(MANIFEST, DEFAULT, { dwellingType: 'studio' }), null);
  });
});

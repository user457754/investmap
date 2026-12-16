import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import type { DataManifest, SeriesFiles } from './data-manifest.ts';
import {
  availableDwellingTypes,
  availableMetrics,
  availableYears,
  changeSelection,
  type Selection,
} from './selection.ts';

function files(id: string, years: number[]): SeriesFiles {
  return {
    years,
    files: Object.fromEntries(years.map((y) => [String(y), `data/m/${id}-${y}.00000000.json`])),
  };
}

const PRICE_YEARS = [2009, 2019, 2020, 2025];
const MANIFEST: DataManifest = {
  version: 2,
  generated: '2026-12-16',
  areaVintage: 2026,
  areas: 'data/areas.00000000.json',
  tiles: 't/00000000/{z}/{x}/{y}.pbf',
  metrics: {
    price_m2: {
      unit: 'EUR/m2',
      kind: 'level',
      source: '13mu',
      dwellingTypes: ['studio', 'flat2', 'flat3', 'row'],
      series: {
        'price_m2-flat2': files('price_m2-flat2', PRICE_YEARS),
        'price_m2-row': files('price_m2-row', PRICE_YEARS),
      },
    },
    price_change: {
      unit: '%',
      kind: 'change',
      derived: true,
      source: '13mu',
      dwellingTypes: ['studio', 'flat2', 'flat3', 'row'],
      series: {
        'price_change-flat2': files('price_change-flat2', [2019, 2020, 2025]),
        'price_change-row': files('price_change-row', [2019, 2020, 2025]),
      },
    },
    transactions: {
      unit: 'count',
      kind: 'level',
      source: '13mu',
      dwellingTypes: ['studio', 'flat2', 'flat3', 'row'],
      series: {
        'transactions-flat2': files('transactions-flat2', PRICE_YEARS),
        'transactions-row': files('transactions-row', PRICE_YEARS),
      },
    },
    population: {
      unit: 'persons',
      kind: 'level',
      source: '12ey',
      series: { population: files('population', [2010, 2020, 2024]) },
    },
  },
  default: { metric: 'price_m2', dwellingType: 'flat2', year: 2025 },
};

const DEFAULT: Selection = { metric: 'price_m2', dwellingType: 'flat2', year: 2025 };

describe('selection', () => {
  test('years are listed latest first', () => {
    assert.deepEqual(availableYears(MANIFEST, 'population', 'flat2'), [2024, 2020, 2010]);
  });

  test('metrics and dwelling types are those with values', () => {
    assert.deepEqual(availableMetrics(MANIFEST), [
      'price_m2',
      'price_change',
      'transactions',
      'population',
    ]);
    assert.deepEqual(availableDwellingTypes(MANIFEST, 'price_m2'), ['flat2', 'row']);
    assert.deepEqual(availableDwellingTypes(MANIFEST, 'population'), []);
  });

  test('Dwelling type kept: row houses stay when switching to the number of transactions', () => {
    const rows = changeSelection(MANIFEST, DEFAULT, { dwellingType: 'row' });
    assert.deepEqual(changeSelection(MANIFEST, rows ?? DEFAULT, { metric: 'transactions' }), {
      metric: 'transactions',
      dwellingType: 'row',
      year: 2025,
    });
  });

  test('Year kept: 2020 stays when switching to population', () => {
    const in2020 = changeSelection(MANIFEST, DEFAULT, { year: 2020 });
    assert.deepEqual(changeSelection(MANIFEST, in2020 ?? DEFAULT, { metric: 'population' }), {
      metric: 'population',
      dwellingType: 'flat2',
      year: 2020,
    });
  });

  test('Year not available: 2025 becomes 2024 for population', () => {
    assert.deepEqual(changeSelection(MANIFEST, DEFAULT, { metric: 'population' }), {
      metric: 'population',
      dwellingType: 'flat2',
      year: 2024,
    });
  });

  test('the dwelling type is remembered through a metric without one', () => {
    const rows = changeSelection(MANIFEST, DEFAULT, { dwellingType: 'row' }) ?? DEFAULT;
    const pop = changeSelection(MANIFEST, rows, { metric: 'population' }) ?? DEFAULT;
    assert.equal(changeSelection(MANIFEST, pop, { metric: 'price_m2' })?.dwellingType, 'row');
  });

  test('Selecting price change: two-room flats stay selected, in the same year', () => {
    assert.deepEqual(changeSelection(MANIFEST, DEFAULT, { metric: 'price_change' }), {
      metric: 'price_change',
      dwellingType: 'flat2',
      year: 2025,
    });
  });

  test('a choice without values gives null', () => {
    assert.equal(changeSelection(MANIFEST, DEFAULT, { dwellingType: 'studio' }), null);
  });
});

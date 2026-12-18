import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import {
  parseAreaIndex,
  parseManifest,
  parseSearchData,
  parseValueFile,
  valueFilePath,
} from './data-manifest.ts';

const PRICE_FILE = 'data/m/price_m2-flat2-2025.0123abcd.json';
const MANIFEST = {
  version: 2,
  generated: '2026-12-16',
  areaVintage: 2026,
  areas: 'data/areas.e1278019.json',
  tiles: 't/c3a03fbb/{z}/{x}/{y}.pbf',
  metrics: {
    price_m2: {
      unit: 'EUR/m2',
      kind: 'level',
      source: '13mu',
      dwellingTypes: ['studio', 'flat2', 'flat3', 'row'],
      series: {
        'price_m2-flat2': {
          years: [2024, 2025],
          files: { '2024': 'data/m/price_m2-flat2-2024.89abcdef.json', '2025': PRICE_FILE },
          reference: 'data/r/price_m2-flat2.11112222.json',
          percentiles: {
            '2024': 'data/p/price_m2-flat2-2024.33334444.json',
            '2025': 'data/p/price_m2-flat2-2025.55556666.json',
          },
        },
      },
    },
    price_change: {
      unit: '%',
      kind: 'change',
      derived: true,
      source: '13mu',
      dwellingTypes: ['studio', 'flat2', 'flat3', 'row'],
      series: {
        'price_change-flat2': {
          years: [2025],
          files: { '2025': 'data/m/price_change-flat2-2025.77778888.json' },
        },
      },
    },
    population: {
      unit: 'persons',
      kind: 'level',
      source: '12ey',
      series: {
        population: { years: [2024], files: { '2024': 'data/m/population-2024.00ff00ff.json' } },
      },
    },
  },
  default: { metric: 'price_m2', dwellingType: 'flat2', year: 2025 },
};

type Manifest = typeof MANIFEST;
const clone = (): Manifest => structuredClone(MANIFEST);

describe('data manifest', () => {
  test('accepts a valid manifest', () => {
    assert.deepEqual(parseManifest(MANIFEST), MANIFEST);
  });

  test('names the value file of a metric, dwelling type and year', () => {
    const m = parseManifest(MANIFEST);
    assert.equal(valueFilePath(m, 'price_m2', 'flat2', 2025), PRICE_FILE);
    assert.equal(
      valueFilePath(m, 'population', 'row', 2024),
      'data/m/population-2024.00ff00ff.json',
    );
    assert.equal(valueFilePath(m, 'price_m2', 'row', 2025), undefined);
  });

  test('ignores a metric this app does not know', () => {
    const m = clone() as unknown as { metrics: Record<string, unknown> };
    m.metrics['rent_m2'] = { unit: 'EUR/m2', source: '15fa', series: {} };
    assert.deepEqual(Object.keys(parseManifest(m).metrics), [
      'price_m2',
      'price_change',
      'population',
    ]);
  });

  test('Tampered manifest: a value file on another host is rejected', () => {
    const m = clone();
    m.metrics.price_m2.series['price_m2-flat2'].files['2025'] = 'https://example.com/x.json';
    assert.throws(() => parseManifest(m), /data manifest is not valid/);
  });

  const bad: [string, (m: Manifest) => unknown][] = [
    ['another version', (m) => ({ ...m, version: 1 })],
    ['an absolute areas URL', (m) => ({ ...m, areas: 'https://example.com/areas.json' })],
    ['a path outside data/', (m) => ({ ...m, areas: '../areas.e1278019.json' })],
    ['a tiles template on another host', (m) => ({ ...m, tiles: '//example.com/{z}/{x}/{y}.pbf' })],
    ['a fractional vintage', (m) => ({ ...m, areaVintage: 2026.5 })],
    [
      'a value file outside data/m/',
      (m) => {
        m.metrics.population.series.population.files['2024'] = 'data/population-2024.00ff00ff.json';
        return m;
      },
    ],
    [
      'a value file of another series',
      (m) => {
        m.metrics.population.series.population.files['2024'] =
          'data/m/income_mean-2024.00ff00ff.json';
        return m;
      },
    ],
    [
      'an unknown unit',
      (m) => ({ ...m, metrics: { population: { ...m.metrics.population, unit: 'x' } } }),
    ],
    [
      'years without a file',
      (m) => {
        m.metrics.population.series.population.years = [2023, 2024];
        return m;
      },
    ],
    [
      'years out of order',
      (m) => {
        m.metrics.price_m2.series['price_m2-flat2'].years = [2025, 2024];
        return m;
      },
    ],
    [
      'a metric of another kind',
      (m) => {
        (m.metrics.price_change as { kind: string }).kind = 'share';
        return m;
      },
    ],
    [
      'a metric without a kind',
      (m) => {
        delete (m.metrics.population as { kind?: string }).kind;
        return m;
      },
    ],
    [
      'a published metric marked as derived',
      (m) => {
        (m.metrics.population as { derived?: boolean }).derived = true;
        return m;
      },
    ],
    [
      'a derived metric not marked as derived',
      (m) => {
        delete (m.metrics.price_change as { derived?: boolean }).derived;
        return m;
      },
    ],
    [
      'a reference file outside data/r/',
      (m) => {
        m.metrics.price_m2.series['price_m2-flat2'].reference =
          'data/m/price_m2-flat2.11112222.json';
        return m;
      },
    ],
    [
      'a percentile file of another series',
      (m) => {
        m.metrics.price_m2.series['price_m2-flat2'].percentiles['2025'] =
          'data/p/price_m2-row-2025.55556666.json';
        return m;
      },
    ],
    [
      'percentiles for fewer years than the values',
      (m) => {
        delete (m.metrics.price_m2.series['price_m2-flat2'].percentiles as Record<string, string>)[
          '2024'
        ];
        return m;
      },
    ],
    ['a default year without a file', (m) => ({ ...m, default: { ...m.default, year: 2026 } })],
    ['an unknown default metric', (m) => ({ ...m, default: { ...m.default, metric: 'x' } })],
    ['no metrics', (m) => ({ ...m, metrics: undefined })],
    ['null', () => null],
  ];
  for (const [what, make] of bad) {
    test(`rejects ${what}`, () => {
      assert.throws(() => parseManifest(make(clone())), /data manifest is not valid/);
    });
  }
});

describe('value file', () => {
  test('accepts values where the state is 0 and null elsewhere', () => {
    assert.deepEqual(parseValueFile({ v: [2140, null, null], s: [0, 3, 2] }, 3), {
      v: [2140, null, null],
      s: [0, 3, 2],
    });
  });

  test('rejects a wrong length, a value with another state, or a missing value', () => {
    assert.throws(() => parseValueFile({ v: [1], s: [0] }, 2), /not valid/);
    assert.throws(() => parseValueFile({ v: [1, 2], s: [0, 3] }, 2), /not valid/);
    assert.throws(() => parseValueFile({ v: [null, 2], s: [0, 0] }, 2), /not valid/);
    assert.throws(() => parseValueFile({ v: [1, 2], s: [0, 7] }, 2), /not valid/);
  });
});

describe('area index', () => {
  const INDEX = {
    vintage: 2026,
    codes: ['00100'],
    names: ['Helsinki keskusta'],
    municipalities: ['Helsinki'],
  };

  test('accepts a valid index', () => {
    assert.deepEqual(parseAreaIndex(INDEX), INDEX);
  });

  test('rejects arrays of different length or wrong types', () => {
    assert.throws(() => parseAreaIndex({ ...INDEX, names: [] }), /not valid/);
    assert.throws(() => parseAreaIndex({ ...INDEX, codes: [100] }), /not valid/);
  });
});

describe('search file', () => {
  const SEARCH = 'data/search.0123abcd.json';

  test('the manifest may name the search file', () => {
    assert.equal(parseManifest({ ...MANIFEST, search: SEARCH }).search, SEARCH);
    assert.equal(parseManifest(MANIFEST).search, undefined);
  });

  test('a search file path outside data/search.<hash>.json is rejected', () => {
    for (const search of ['https://example.com/search.0123abcd.json', 'data/search.json', 7]) {
      assert.throws(() => parseManifest({ ...MANIFEST, search }), /data manifest is not valid/);
    }
  });

  test('accepts Swedish names and bounding boxes for every area', () => {
    const data = {
      sv: ['Helsingfors centrum', ''],
      bbox: [
        [24.9, 60.1, 25, 60.2],
        [25, 62, 26, 63],
      ],
    };
    assert.deepEqual(parseSearchData(data, 2), data);
  });

  test('rejects a wrong length, a non-string name or a bad box', () => {
    const ok = {
      sv: ['', ''],
      bbox: [
        [24.9, 60.1, 25, 60.2],
        [25, 62, 26, 63],
      ],
    };
    const bad: unknown[] = [
      { ...ok, sv: [''] },
      { ...ok, sv: ['', 3] },
      {
        ...ok,
        bbox: [
          [24.9, 60.1, 25],
          [25, 62, 26, 63],
        ],
      },
      {
        ...ok,
        bbox: [
          [25, 60.1, 24.9, 60.2],
          [25, 62, 26, 63],
        ],
      },
      {
        ...ok,
        bbox: [
          [24.9, 60.1, 25, null],
          [25, 62, 26, 63],
        ],
      },
      null,
    ];
    for (const json of bad)
      assert.throws(() => parseSearchData(json, 2), /search file is not valid/);
  });
});

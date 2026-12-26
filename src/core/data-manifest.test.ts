import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import {
  areaSeriesPath,
  parseAreaIndex,
  parseManifest,
  parseSearchData,
  parseValueFile,
  parseZoneFile,
  valueFilePath,
} from './data-manifest.ts';
import { parseKuntaIndex, parseKuntaManifest } from './kunta-manifest.ts';

const PRICE_FILE = 'data/m/price_m2-flat2-2025.0123abcd.json';
const QUARTER_FILE = 'data/m/price_m2_q-flat2-2026Q3.0123abcd.json';
const ZONES_15IS = 'data/z/15is.a1b2c3d4.json';
const MANIFEST = {
  version: 3,
  generated: '2026-12-16',
  areaVintage: 2026,
  areas: 'data/areas.e1278019.json',
  tiles: 't/c3a03fbb/{z}/{x}/{y}.pbf',
  metrics: {
    price_m2: {
      unit: 'EUR/m2',
      kind: 'level',
      sources: { year: '13mu', quarter: '15is' },
      dwellingTypes: ['studio', 'flat2', 'flat3', 'row'],
      series: {
        'price_m2-flat2': {
          periods: ['2024', '2025'],
          files: { '2024': 'data/m/price_m2-flat2-2024.89abcdef.json', '2025': PRICE_FILE },
          reference: 'data/r/price_m2-flat2.11112222.json',
          percentiles: {
            '2024': 'data/p/price_m2-flat2-2024.33334444.json',
            '2025': 'data/p/price_m2-flat2-2025.55556666.json',
          },
        },
        'price_m2_q-flat2': {
          periods: ['2026Q2', '2026Q3'],
          files: {
            '2026Q2': 'data/m/price_m2_q-flat2-2026Q2.89abcdef.json',
            '2026Q3': QUARTER_FILE,
          },
          preliminary: ['2026Q2', '2026Q3'],
          zones: ZONES_15IS,
        },
      },
    },
    price_change: {
      unit: '%',
      kind: 'change',
      derived: true,
      sources: { year: '13mu' },
      dwellingTypes: ['studio', 'flat2', 'flat3', 'row'],
      series: {
        'price_change-flat2': {
          periods: ['2025'],
          files: { '2025': 'data/m/price_change-flat2-2025.77778888.json' },
        },
      },
    },
    population: {
      unit: 'persons',
      kind: 'level',
      sources: { year: '12ey' },
      series: {
        population: {
          periods: ['2024'],
          files: { '2024': 'data/m/population-2024.00ff00ff.json' },
        },
      },
    },
  },
  default: { metric: 'price_m2', dwellingType: 'flat2', period: '2025' },
};

type Manifest = typeof MANIFEST;
const clone = (): Manifest => structuredClone(MANIFEST);

describe('data manifest', () => {
  test('accepts a valid manifest', () => {
    assert.deepEqual(parseManifest(MANIFEST), MANIFEST);
  });

  test('names the value file of a metric, dwelling type and period', () => {
    const m = parseManifest(MANIFEST);
    const at = (metric: 'price_m2' | 'population', dwellingType: 'flat2' | 'row', period: string) =>
      valueFilePath(m, { metric, dwellingType, period });
    assert.equal(at('price_m2', 'flat2', '2025'), PRICE_FILE);
    assert.equal(at('price_m2', 'flat2', '2026Q3'), QUARTER_FILE);
    assert.equal(at('population', 'row', '2024'), 'data/m/population-2024.00ff00ff.json');
    assert.equal(at('population', 'row', '2024Q1'), undefined);
    assert.equal(at('price_m2', 'row', '2025'), undefined);
  });

  test('ignores a metric this app does not know', () => {
    const m = clone() as unknown as { metrics: Record<string, unknown> };
    m.metrics['rent_obs'] = { unit: 'count', sources: { quarter: '15fa' }, series: {} };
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
        m.metrics.population.series.population.periods = ['2023', '2024'];
        return m;
      },
    ],
    [
      'years out of order',
      (m) => {
        m.metrics.price_m2.series['price_m2-flat2'].periods = ['2025', '2024'];
        return m;
      },
    ],
    [
      'a quarter in a yearly series',
      (m) => {
        (m.metrics.population.series as Record<string, unknown>)['population'] = {
          periods: ['2024Q1'],
          files: { '2024Q1': 'data/m/population-2024Q1.00ff00ff.json' },
        };
        return m;
      },
    ],
    [
      'a year in a quarterly series',
      (m) => {
        const q = m.metrics.price_m2.series['price_m2_q-flat2'];
        q.periods = ['2026'];
        (q as { files: Record<string, string> }).files = {
          '2026': 'data/m/price_m2_q-flat2-2026.89abcdef.json',
        };
        q.preliminary = [];
        return m;
      },
    ],
    [
      'a quarterly series without an assignment file',
      (m) => {
        delete (m.metrics.price_m2.series['price_m2_q-flat2'] as { zones?: string }).zones;
        return m;
      },
    ],
    [
      'an assignment file of another table',
      (m) => {
        m.metrics.price_m2.series['price_m2_q-flat2'].zones = 'data/z/15fa.a1b2c3d4.json';
        return m;
      },
    ],
    [
      'an assignment file outside data/z/',
      (m) => {
        m.metrics.price_m2.series['price_m2_q-flat2'].zones = 'https://example.com/15is.json';
        return m;
      },
    ],
    [
      'a preliminary period without values',
      (m) => {
        m.metrics.price_m2.series['price_m2_q-flat2'].preliminary = ['2026Q4'];
        return m;
      },
    ],
    [
      'a quarterly series without its source table',
      (m) => {
        m.metrics.price_m2.sources = { year: '13mu' } as typeof m.metrics.price_m2.sources;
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
    ['a default year without a file', (m) => ({ ...m, default: { ...m.default, period: '2026' } })],
    [
      'a default period that is not a year or quarter',
      (m) => ({ ...m, default: { ...m.default, period: '2025-1' } }),
    ],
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
  test('accepts values where the state is 0 or 1 and null elsewhere', () => {
    assert.deepEqual(parseValueFile({ v: [2140, 5000, null, null], s: [0, 1, 3, 2] }, 4), {
      v: [2140, 5000, null, null],
      s: [0, 1, 3, 2],
    });
  });

  test('rejects a wrong length, a value with another state, or a missing value', () => {
    assert.throws(() => parseValueFile({ v: [1], s: [0] }, 2), /not valid/);
    assert.throws(() => parseValueFile({ v: [1, 2], s: [0, 3] }, 2), /not valid/);
    assert.throws(() => parseValueFile({ v: [null, 2], s: [0, 0] }, 2), /not valid/);
    assert.throws(() => parseValueFile({ v: [1, 2], s: [0, 7] }, 2), /not valid/);
    assert.throws(() => parseValueFile({ v: [1, null], s: [0, 1] }, 2), /not valid/);
  });
});

describe('area assignment file', () => {
  const ZONES = { areas: [{ id: 'hki1', name: 'Helsinki 1' }], z: [0, -1, 0] };

  test('accepts a valid file', () => {
    assert.deepEqual(parseZoneFile(ZONES, 3), ZONES);
  });

  test('rejects a wrong length or an index outside the areas', () => {
    assert.throws(() => parseZoneFile(ZONES, 2), /not valid/);
    assert.throws(() => parseZoneFile({ ...ZONES, z: [0, 1, 0] }, 3), /not valid/);
    assert.throws(() => parseZoneFile({ ...ZONES, z: [0, -2, 0] }, 3), /not valid/);
    assert.throws(() => parseZoneFile({ ...ZONES, areas: [{ id: 1 }] }, 3), /not valid/);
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

describe('sources file', () => {
  const SOURCES = 'data/sources.0123abcd.json';

  test('the manifest may name the sources file', () => {
    assert.equal(parseManifest({ ...MANIFEST, sources: SOURCES }).sources, SOURCES);
    assert.equal(parseManifest(MANIFEST).sources, undefined);
  });

  test('a sources path outside data/sources.<hash>.json is rejected', () => {
    for (const sources of [
      'https://example.com/sources.json',
      'data/sources.json',
      '/data/sources.0123abcd.json',
      7,
    ]) {
      assert.throws(() => parseManifest({ ...MANIFEST, sources }), /data manifest is not valid/);
    }
  });
});

describe('shop overlay', () => {
  const SHOPS = { tiles: 'k/0123abcd/{z}/{x}/{y}.pbf', minKm: 0.5, maxKm: 10 };

  test('the manifest may name the shop tiles', () => {
    assert.deepEqual(parseManifest({ ...MANIFEST, shops: SHOPS }).shops, SHOPS);
    // Anything else in the entry is left out.
    assert.deepEqual(parseManifest({ ...MANIFEST, shops: { ...SHOPS, tag: 'x' } }).shops, SHOPS);
    assert.equal(parseManifest(MANIFEST).shops, undefined);
  });

  test('the shortest distance is 0.25, 0.5 or 1 km, and 1 km for manifests before it', () => {
    assert.equal(parseManifest({ ...MANIFEST, shops: { ...SHOPS, minKm: 1 } }).shops?.minKm, 1);
    assert.equal(parseManifest({ ...MANIFEST, shops: { tiles: SHOPS.tiles } }).shops?.minKm, 1);
    // Without the longest distance, only what every release has.
    assert.equal(parseManifest({ ...MANIFEST, shops: { tiles: SHOPS.tiles } }).shops?.maxKm, 5);
    for (const maxKm of [0, 4, 20, '10', null]) {
      assert.throws(() => parseManifest({ ...MANIFEST, shops: { ...SHOPS, maxKm } }));
    }
    assert.equal(parseManifest({ ...MANIFEST, bus: { ...SHOPS, minKm: 0.25 } }).bus?.minKm, 0.25);
    for (const minKm of [0, 2, '0.5', null]) {
      assert.throws(
        () => parseManifest({ ...MANIFEST, shops: { ...SHOPS, minKm } }),
        /data manifest is not valid/,
        String(minKm),
      );
    }
  });

  test('the manifest may name the tiles of every layer; an unknown layer is left out', () => {
    const school = { tiles: 'k/89abcdef/{z}/{x}/{y}.pbf', minKm: 0.5, maxKm: 5 };
    const manifest = parseManifest({ ...MANIFEST, shops: SHOPS, school, other: school });
    assert.deepEqual(manifest.shops, SHOPS);
    assert.deepEqual(manifest.school, school);
    assert.equal(manifest.upper, undefined);
    assert.ok(!('other' in manifest));
    assert.throws(
      () => parseManifest({ ...MANIFEST, daycare: { tiles: 't/x' } }),
      /data manifest is not valid/,
    );
  });

  test('layers that share their tiles name their own zones', () => {
    const [rail, metro] = ['rail', 'metro'].map((id) => ({ ...SHOPS, zones: `${id}-zones` }));
    const manifest = parseManifest({ ...MANIFEST, rail, metro });
    assert.deepEqual([manifest.rail, manifest.metro], [rail, metro]);
    for (const zones of ['rail-zones', 'zones', '', 7]) {
      assert.throws(
        () => parseManifest({ ...MANIFEST, metro: { ...SHOPS, zones } }),
        /data manifest is not valid/,
      );
    }
  });

  test('shop tiles outside k/<hash>/ are rejected', () => {
    for (const bad of [
      { tiles: 'https://example.com/{z}/{x}/{y}.pbf' },
      { tiles: 't/0123abcd/{z}/{x}/{y}.pbf' },
      { tiles: 7 },
    ]) {
      assert.throws(
        () => parseManifest({ ...MANIFEST, shops: { ...SHOPS, ...bad } }),
        /data manifest is not valid/,
      );
    }
    assert.throws(() => parseManifest({ ...MANIFEST, shops: 'k' }), /data manifest is not valid/);
  });
});

describe('area series files', () => {
  const SERIES = { '00': 'data/s/00.0123abcd.json', '40': 'data/s/40.89abcdef.json' };

  test('a valid map names the file of each prefix', () => {
    const manifest = parseManifest({ ...MANIFEST, series: SERIES });
    assert.deepEqual(manifest.series, SERIES);
    assert.equal(areaSeriesPath(manifest, '40100'), 'data/s/40.89abcdef.json');
    assert.equal(parseManifest(MANIFEST).series, undefined);
  });

  test('a code whose prefix has no file has no path', () => {
    const manifest = parseManifest({ ...MANIFEST, series: SERIES });
    assert.equal(areaSeriesPath(manifest, '99999'), undefined);
    assert.equal(areaSeriesPath(parseManifest(MANIFEST), '40100'), undefined);
    assert.equal(areaSeriesPath(manifest, 'x'), undefined);
  });

  test('a bad path or prefix is rejected', () => {
    for (const series of [
      { '40': 'https://example.com/data/s/40.0123abcd.json' },
      { '40': 'data/s/41.0123abcd.json' },
      { '40': 'data/s/40.json' },
      { '4': 'data/s/4.0123abcd.json' },
      { '40': 7 },
      ['data/s/40.0123abcd.json'],
    ]) {
      assert.throws(() => parseManifest({ ...MANIFEST, series }), /data manifest is not valid/);
    }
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

describe('Kunta level', () => {
  const KUNTA = {
    areas: 'data/kunta.0a1b2c3d.json',
    tiles: 'data/t-kunta-0a1b2c3d/{z}/{x}/{y}.pbf',
    series: { '1': 'data/ks/1.0a1b2c3d.json', '9': 'data/ks/9.0a1b2c3d.json' },
    metrics: {
      price_m2: {
        unit: 'EUR/m2',
        kind: 'level',
        sources: { year: '13mx', quarter: '15is' },
        dwellingTypes: ['flats', 'row', 'all'],
        series: {
          'price_m2-flats': {
            periods: ['2025'],
            files: { '2025': 'data/km/price_m2-flats-2025.01234567.json' },
          },
          'price_m2_q-flats': {
            periods: ['2026Q3'],
            files: { '2026Q3': 'data/km/price_m2_q-flats-2026Q3.01234567.json' },
            preliminary: ['2026Q3'],
          },
        },
      },
      pop_change: {
        unit: '%',
        kind: 'change',
        sources: { year: '142h' },
        series: {
          pop_change: {
            periods: ['2024', '2025'],
            files: {
              '2024': 'data/km/pop_change-2024.01234567.json',
              '2025': 'data/km/pop_change-2025.89abcdef.json',
            },
          },
        },
      },
      crime_rate: {
        unit: 'per_1000',
        kind: 'level',
        derived: true,
        sources: { year: '13ex' },
        series: {
          crime_rate: {
            periods: ['2025'],
            files: { '2025': 'data/km/crime_rate-2025.01234567.json' },
          },
        },
      },
    },
  };
  // Start-up passes the section on; the Kunta level's code checks it when the level is chosen.
  const withKunta = (kunta: unknown) => {
    const manifest = parseManifest({ ...MANIFEST, kunta });
    return { ...manifest, kunta: parseKuntaManifest(manifest.kunta) };
  };
  const copy = () => JSON.parse(JSON.stringify(KUNTA)) as typeof KUNTA & Record<string, unknown>;

  test('the municipality index, tiles and the series of each statistic with a municipality source', () => {
    const { kunta } = withKunta(KUNTA);
    assert.equal(kunta?.areas, 'data/kunta.0a1b2c3d.json');
    assert.equal(kunta?.tiles, 'data/t-kunta-0a1b2c3d/{z}/{x}/{y}.pbf');
    assert.deepEqual(Object.keys(kunta?.metrics ?? {}), ['price_m2', 'pop_change', 'crime_rate']);
    assert.deepEqual(kunta?.metrics.pop_change?.series['pop_change']?.periods, ['2024', '2025']);
    assert.deepEqual(kunta?.metrics.price_m2?.dwellingTypes, ['flats', 'row', 'all']);
    assert.deepEqual(kunta?.series, {
      '1': 'data/ks/1.0a1b2c3d.json',
      '9': 'data/ks/9.0a1b2c3d.json',
    });
  });

  test('Metric only by postal code area: no periods at the Kunta level', () => {
    const { kunta, metrics } = withKunta(KUNTA);
    assert.ok(metrics.price_m2);
    assert.equal(kunta?.metrics.households_single_share, undefined);
    // Without a Kunta section the manifest has no municipality level at all.
    assert.equal(parseManifest(MANIFEST).kunta, undefined);
  });

  test('start-up does not check the Kunta section, so a bad one only breaks the Kunta level', () => {
    const broken = { ...KUNTA, tiles: 't/0a1b2c3d/{z}/{x}/{y}.pbf' };
    const manifest = parseManifest({ ...MANIFEST, kunta: broken });
    assert.deepEqual(manifest.kunta, broken);
    assert.ok(manifest.metrics.price_m2);
    assert.throws(() => parseKuntaManifest(manifest.kunta), /data manifest is not valid/);
    // A section that is not an object counts as none.
    assert.equal(parseManifest({ ...MANIFEST, kunta: 'x' }).kunta, undefined);
  });

  test('an unknown statistic of a newer build is dropped; malformed entries are not valid', () => {
    const newer = copy();
    (newer.metrics as Record<string, unknown>).future_rate = { unit: 'x' };
    assert.deepEqual(Object.keys(withKunta(newer).kunta?.metrics ?? {}).length, 3);

    const bad = (edit: (k: ReturnType<typeof copy>) => void) => {
      const k = copy();
      edit(k);
      assert.throws(() => withKunta(k), /data manifest is not valid/);
    };
    bad((k) => (k.areas = 'data/areas.0a1b2c3d.json'));
    bad((k) => (k.tiles = 't/0a1b2c3d/{z}/{x}/{y}.pbf'));
    bad((k) => delete (k as Partial<typeof k>).tiles);
    bad((k) => delete (k as Partial<typeof k>).series);
    bad((k) => (k.series = {} as never));
    bad((k) => (k.series['1'] = 'data/s/1.0a1b2c3d.json'));
    bad((k) => (k.series['1'] = 'data/ks/9.0a1b2c3d.json'));
    bad((k) => ((k.series as Record<string, string>)['10'] = 'data/ks/10.0a1b2c3d.json'));
    // Postal code value files and room counts do not belong to the Kunta level.
    bad((k) => {
      k.metrics.pop_change.series.pop_change.files['2025'] = 'data/m/pop_change-2025.89abcdef.json';
    });
    bad((k) => (k.metrics.price_m2.dwellingTypes = ['flat2']));
    bad((k) => {
      (k.metrics.price_m2.series['price_m2_q-flats'] as Record<string, unknown>).zones =
        'data/z/15is.a1b2c3d4.json';
    });
    bad((k) => (k.metrics.crime_rate.unit = '%'));
    bad((k) => (k.metrics.pop_change.series = {} as never));
  });

  test('the municipality index: three-digit codes in order, one Finnish name each', () => {
    const index = { vintage: 2026, codes: ['091', '179'], names: ['Helsinki', 'Jyväskylä'] };
    assert.deepEqual(parseKuntaIndex(index), index);
    for (const broken of [
      { ...index, codes: ['179', '091'] },
      { ...index, codes: ['KU091', '179'] },
      { ...index, names: ['Helsinki'] },
      { ...index, names: ['Helsinki', ''] },
      { ...index, vintage: '2026' },
    ]) {
      assert.throws(() => parseKuntaIndex(broken), /municipality index is not valid/);
    }
  });
});

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import type { Bundle } from '../etl/normalise/bundle.ts';
import { CATALOGUE } from '../etl/normalise/catalogue.ts';
import type { SeriesData } from '../etl/normalise/select.ts';
import { MAP_METRICS, allSeries } from '../src/core/map-metrics.ts';
import {
  AGE_GROUPS,
  DERIVED,
  PER_1000,
  RATES,
  checkDerived,
  checkRates,
  deriveForMap,
  deriveRates,
  deriveSeries,
  rateOf,
  inputsOf,
  panelFigures,
  round1,
  type DerivedDefinition,
  type PanelFigures,
} from './derive.ts';

const NaN_ = Number.NaN;

/** A series over `periods` for the areas; `rows[p]` holds [value, state] per area. */
function series(id: string, periods: string[], rows: [number, number][][]): SeriesData {
  return {
    id,
    unit: 'x',
    table: 't',
    periods,
    values: Float64Array.from(rows.flat().map(([v]) => v)),
    states: Uint8Array.from(rows.flat().map(([, s]) => s)),
  };
}

const bundle = (areas: string[], list: SeriesData[]): Bundle => ({
  vintage: 2026,
  areas,
  series: list,
});

/** [value, state] of area `a` in period `p` of a series. */
function at(s: SeriesData | undefined, p: number, a: number, areas: number): [number, number] {
  return [s?.values[p * areas + a] ?? NaN_, s?.states[p * areas + a] ?? -1];
}

const byId = (list: SeriesData[], id: string) => list.find((s) => s.id === id);

describe('derived definitions', () => {
  test('every input is a catalogued series, and ids are unique across published and derived', () => {
    const catalogued = new Set(CATALOGUE.series.map((s) => s.id));
    for (const def of DERIVED) {
      for (const id of inputsOf(def)) assert.ok(catalogued.has(id), `${def.id}: ${id}`);
      assert.ok(!catalogued.has(def.id), `${def.id} is also a published series`);
    }
    const ids = DERIVED.map((d) => d.id);
    assert.equal(new Set(ids).size, ids.length);
  });

  test('the derived series are exactly the yearly series of the derived map metrics', () => {
    const mapped = MAP_METRICS.filter((m) => m.derived)
      .flatMap((m) => allSeries(m, 'year'))
      .sort();
    assert.deepEqual(DERIVED.map((d) => d.id).sort(), mapped);
  });

  test('the age groups cover the published age bands once each, without gaps', () => {
    const bands = CATALOGUE.series.map((s) => s.id).filter((id) => id.startsWith('age_'));
    const used = Object.values(AGE_GROUPS).flat();
    assert.equal(new Set(used).size, used.length);
    assert.deepEqual([...used].sort(), [...bands].sort());
  });
});

describe('change %', () => {
  const def: DerivedDefinition[] = [
    {
      id: 'price_change-flat2',
      kind: 'change',
      table: '13mu',
      of: 'price_m2-flat2',
      bounds: [-100, 1000],
    },
  ];
  const derive = (periods: string[], rows: [number, number][][]) =>
    deriveSeries(bundle(['00100'], [series('price_m2-flat2', periods, rows)]), def)[0];

  test('Two consecutive ok years: 2,000 then 2,100 is a change of 5.0', () => {
    const out = derive(['2024', '2025'], [[[2000, 0]], [[2100, 0]]]);
    assert.deepEqual(at(out, 1, 0, 1), [5, 0]);
  });

  test('First year of the series: every area is missing', () => {
    const out = derive(['2024', '2025'], [[[2000, 0]], [[2100, 0]]]);
    assert.deepEqual(at(out, 0, 0, 1), [NaN_, 3]);
  });

  test('A year is missing from the series: the next year has no change', () => {
    const out = derive(['2022', '2024'], [[[2000, 0]], [[2100, 0]]]);
    assert.deepEqual(at(out, 1, 0, 1), [NaN_, 3]);
  });

  test('Missing previous year: the change is missing', () => {
    const out = derive(['2024', '2025'], [[[NaN_, 3]], [[2100, 0]]]);
    assert.deepEqual(at(out, 1, 0, 1), [NaN_, 3]);
  });

  test('a suppressed year gives a suppressed change', () => {
    const out = derive(['2024', '2025'], [[[NaN_, 2]], [[2100, 0]]]);
    assert.deepEqual(at(out, 1, 0, 1), [NaN_, 2]);
  });

  test('a zero previous value gives missing, not an infinite change', () => {
    const out = derive(['2024', '2025'], [[[0, 0]], [[5, 0]]]);
    assert.deepEqual(at(out, 1, 0, 1), [NaN_, 3]);
  });

  test('changes are rounded once to one decimal', () => {
    const out = derive(['2024', '2025'], [[[3000, 0]], [[2000, 0]]]);
    assert.deepEqual(at(out, 1, 0, 1), [-33.3, 0]);
    assert.equal(round1(-0.04), 0);
    assert.ok(!Object.is(round1(-0.04), -0));
  });
});

describe('shares', () => {
  const shares = DERIVED.filter((d) => d.kind === 'share');

  /** A one-area bundle with every share input; overrides by id. */
  function inputs(overrides: Record<string, [number, number]> = {}): Bundle {
    const ids = new Set(shares.flatMap(inputsOf));
    const list = [...ids].map((id) => series(id, ['2024'], [[overrides[id] ?? [10, 0]]]));
    return bundle(['00100'], list);
  }

  test('Share of rented households: 100 of 400 is 25.0', () => {
    const out = deriveSeries(inputs({ households: [400, 0], households_rented: [100, 0] }), shares);
    assert.deepEqual(at(byId(out, 'households_rented_share'), 0, 0, 1), [25, 0]);
  });

  test('Age group from several bands: 0–15 sums four bands over the population', () => {
    const out = deriveSeries(
      inputs({
        population: [200, 0],
        age_0_2: [5, 0],
        age_3_6: [6, 0],
        age_7_12: [7, 0],
        age_13_15: [2, 0],
      }),
      shares,
    );
    assert.deepEqual(at(byId(out, 'age_0_15_share'), 0, 0, 1), [10, 0]);
  });

  test('Suppressed input: a suppressed age band makes its age group suppressed', () => {
    const out = deriveSeries(inputs({ age_7_12: [NaN_, 2] }), shares);
    assert.deepEqual(at(byId(out, 'age_0_15_share'), 0, 0, 1), [NaN_, 2]);
    assert.deepEqual(at(byId(out, 'age_16_24_share'), 0, 0, 1)[1], 0);
  });

  test('a missing and a suppressed input give suppressed; a missing one alone gives missing', () => {
    const both = deriveSeries(inputs({ population: [NaN_, 3], age_0_2: [NaN_, 2] }), shares);
    assert.deepEqual(at(byId(both, 'age_0_15_share'), 0, 0, 1), [NaN_, 2]);
    assert.deepEqual(at(byId(both, 'age_16_24_share'), 0, 0, 1), [NaN_, 3]);
  });

  test('Zero denominator: 0 households gives missing shares, not an error', () => {
    const out = deriveSeries(inputs({ households: [0, 0], households_owner: [0, 0] }), shares);
    assert.deepEqual(at(byId(out, 'households_owner_share'), 0, 0, 1), [NaN_, 3]);
  });

  test('a missing input series stops the derivation and names it', () => {
    const b = inputs();
    b.series = b.series.filter((s) => s.id !== 'dwellings_blocks');
    assert.throws(() => deriveSeries(b, shares), /dwellings_blocks_share: input dwellings_blocks/);
  });
});

describe('reference values and percentiles', () => {
  // Five areas of municipality 179 and two of 091; one 179 area is suppressed.
  const municipalityOf = ['179', '179', '179', '179', '179', '179', '091', '091'];
  const prices = series(
    'price_m2-flat2',
    ['2025'],
    [
      [
        [1800, 0],
        [1900, 0],
        [2000, 0],
        [2400, 0],
        [3000, 0],
        [NaN_, 2],
        [4000, 0],
        [5000, 0],
      ],
    ],
  );
  const figures = panelFigures(prices, municipalityOf, ['091', '179']);

  test('Municipal median: 1,800, 1,900, 2,000, 2,400 and 3,000 give 2,000', () => {
    assert.deepEqual(figures.reference.municipalities['179'], [2000]);
  });

  test('Too few areas: a municipality with two areas has no median', () => {
    assert.deepEqual(figures.reference.municipalities['091'], [null]);
  });

  test('Suppressed and missing areas are left out of the national median', () => {
    // 1800 1900 2000 2400 3000 4000 5000 → 2400.
    assert.deepEqual(figures.reference.national, [2400]);
    assert.deepEqual(figures.reference.years, [2025]);
  });

  test('percentiles rank only the areas with a value', () => {
    assert.deepEqual(figures.percentiles.get(2025), [0, 17, 33, 50, 67, null, 83, 100]);
  });

  test('a year without any value gets no reference values', () => {
    const s = series('x', ['2024', '2025'], [[[NaN_, 3]], [[7, 0]]]);
    const f = panelFigures(s, ['179'], ['179']);
    assert.deepEqual(f.reference.years, [2025]);
    assert.deepEqual([...f.percentiles.keys()], [2025]);
  });

  test('medians of decimal values keep one decimal', () => {
    const s = series(
      'household_size',
      ['2024'],
      [
        [
          [1.9, 0],
          [2.0, 0],
          [2.4, 0],
          [2.5, 0],
        ],
      ],
    );
    assert.deepEqual(panelFigures(s, ['1', '1', '1', '1'], ['1']).reference.national, [2.2]);
  });
});

describe('derived data tests', () => {
  const codes = ['00100', '00120', '40100'];
  const municipalityOf = ['091', '091', '179'];
  const shareDef: DerivedDefinition[] = [
    {
      id: 'households_rented_share',
      kind: 'share',
      table: '12f2',
      numerator: ['households_rented'],
      denominator: 'households',
      bounds: [0, 100],
    },
  ];
  const rented = (value: number) =>
    series(
      'households_rented_share',
      ['2025'],
      [
        [
          [25, 0],
          [value, 0],
          [NaN_, 3],
        ],
      ],
    );
  const check = (s: SeriesData, panel?: Map<string, PanelFigures>) =>
    checkDerived({
      derived: [s],
      definitions: shareDef,
      series: new Map([[s.id, s]]),
      panel: panel ?? new Map([[s.id, panelFigures(s, municipalityOf, ['091', '179'])]]),
      codes,
      municipalityOf,
    });

  test('Valid data passes', () => {
    assert.deepEqual(check(rented(40)), []);
  });

  test('Share above 100: the error names the series, the year and the postal code', () => {
    assert.deepEqual(check(rented(104.2)), [
      'households_rented_share 2025 00120: 104.2 is outside 0–100',
    ]);
  });

  test('a non-finite value with a value state fails', () => {
    const s = rented(40);
    s.values[1] = Number.POSITIVE_INFINITY;
    assert.match(check(s, new Map()).join('\n'), /2025 00120: value is not a finite number/);
  });

  test('a percentile for an area without a value fails', () => {
    const s = rented(40);
    const f = panelFigures(s, municipalityOf, ['091', '179']);
    f.percentiles.set(2025, [0, 100, 50]);
    assert.deepEqual(check(s, new Map([[s.id, f]])), [
      'households_rented_share 2025 40100: percentile for an area without a value',
    ]);
  });

  test('a median outside its values fails', () => {
    const s = rented(40);
    const f = panelFigures(s, municipalityOf, ['091', '179']);
    f.reference.national[0] = 99;
    assert.deepEqual(check(s, new Map([[s.id, f]])), [
      'households_rented_share 2025 national: median 99 is outside its values',
    ]);
  });

  test('an unknown municipality code fails', () => {
    const s = rented(40);
    const f = panelFigures(s, municipalityOf, ['091', '179', '999']);
    assert.deepEqual(check(s, new Map([[s.id, f]])), [
      'households_rented_share municipality 999 is not in data/areas.csv',
    ]);
  });

  test('more than ten problems in a series are counted, not listed', () => {
    const many = series(
      'households_rented_share',
      ['2025'],
      [Array.from({ length: 12 }, () => [150, 0] as [number, number])],
    );
    const problems = checkDerived({
      derived: [many],
      definitions: shareDef,
      series: new Map(),
      panel: new Map(),
      codes: Array.from({ length: 12 }, (_, i) => String(10000 + i)),
      municipalityOf: Array.from({ length: 12 }, () => '091'),
    });
    assert.equal(problems.length, 11);
    assert.equal(problems.at(-1), 'households_rented_share: … 2 more problems');
  });
});

describe('rates per 1,000 residents', () => {
  const MUNICIPALITIES = [
    { code: '091', name: 'Helsinki' },
    { code: '179', name: 'Jyväskylä' },
  ];
  /** A municipality series; `rows[p]` holds [value, state] per municipality. */
  const kunta = (id: string, periods: string[], rows: [number, number][][]): SeriesData => ({
    ...series(id, periods, rows),
    level: 'kunta',
  });
  const bundle = (...municipalSeries: SeriesData[]): Bundle => ({
    vintage: 2026,
    areas: [],
    series: [],
    municipalities: MUNICIPALITIES,
    municipalSeries,
  });
  const population = kunta(
    'population',
    ['2024', '2025'],
    [
      [
        [150_000, 0],
        [0, 0],
      ],
      [
        [150_000, 0],
        [NaN_, 3],
      ],
    ],
  );

  test('Net migration rate: 1 240 and a population of 150 000 give 8.3', () => {
    assert.deepEqual(rateOf(1240, 0, 150_000, 0), { value: 8.3, state: 0 });
    assert.deepEqual(rateOf(-1240, 0, 150_000, 0), { value: -8.3, state: 0 });
  });

  test('Population missing: the rate is missing; suppressed only when nothing is missing', () => {
    assert.deepEqual(rateOf(1240, 0, NaN_, 3), { value: NaN_, state: 3 });
    assert.deepEqual(rateOf(NaN_, 3, NaN_, 2), { value: NaN_, state: 3 });
    assert.deepEqual(rateOf(NaN_, 2, 150_000, 0), { value: NaN_, state: 2 });
    assert.deepEqual(rateOf(NaN_, 2, NaN_, 2), { value: NaN_, state: 2 });
    // A population of 0 gives missing, not an infinite rate.
    assert.deepEqual(rateOf(5, 0, 0, 0), { value: NaN_, state: 3 });
  });

  test('the rates of the bundle: same-year population, the years both inputs have', () => {
    const crimes = kunta(
      'crimes',
      ['2023', '2024', '2025'],
      [
        [
          [9, 0],
          [9, 0],
        ],
        [
          [30_000, 0],
          [7, 0],
        ],
        [
          [NaN_, 2],
          [8, 0],
        ],
      ],
    );
    const netMigration = kunta(
      'net_migration',
      ['2024', '2025'],
      [
        [
          [1240, 0],
          [3, 0],
        ],
        [
          [-300, 0],
          [4, 0],
        ],
      ],
    );
    const [migration, crime] = deriveRates(bundle(population, netMigration, crimes));
    assert.ok(migration && crime);
    assert.deepEqual(
      [crime.id, crime.level, crime.unit, crime.table, crime.periods],
      ['crime_rate', 'kunta', PER_1000, '13ex', ['2024', '2025']],
    );
    assert.deepEqual([...migration.values], [8.3, NaN_, -2, NaN_]);
    // 2024 Jyväskylä: population 0; 2025 Jyväskylä: population missing.
    assert.deepEqual([...migration.states], [0, 3, 0, 3]);
    assert.deepEqual([...crime.values], [200, NaN_, NaN_, NaN_]);
    // 2025 Helsinki: suppressed count and an ok population.
    assert.deepEqual([...crime.states], [0, 3, 2, 3]);
    assert.deepEqual(checkRates([migration, crime], ['091', '179']), []);
  });

  test('a missing input stops the derivation and names it', () => {
    assert.throws(
      () => deriveRates(bundle(population)),
      /rate net_migration_rate: input net_migration is not a municipality series of the bundle/,
    );
  });

  test('Rate out of bounds: the error names the series, the year and the municipality', () => {
    const rate = kunta(
      'crime_rate',
      ['2025'],
      [
        [
          [5500, 0],
          [NaN_, 3],
        ],
      ],
    );
    assert.deepEqual(checkRates([rate], ['091', '179']), [
      'crime_rate 2025 091: 5500 is outside 0–5000',
    ]);
  });

  test('rate inputs are catalogued municipality series, and the rates are added for the map build', () => {
    const kuntaIds = CATALOGUE.series.filter((s) => s.level === 'kunta').map((s) => s.id);
    for (const def of RATES) {
      assert.ok(kuntaIds.includes(def.count) && kuntaIds.includes(def.population), def.id);
      assert.ok(!kuntaIds.includes(def.id), def.id);
    }
    const figures = deriveForMap(
      bundle(
        population,
        kunta(
          'net_migration',
          ['2025'],
          [
            [
              [1240, 0],
              [1, 0],
            ],
          ],
        ),
        kunta(
          'crimes',
          ['2025'],
          [
            [
              [300, 0],
              [1, 0],
            ],
          ],
        ),
      ),
      [],
      [],
      [],
    );
    assert.deepEqual(
      figures.bundle.municipalSeries?.map((s) => s.id),
      ['population', 'net_migration', 'crimes', 'net_migration_rate', 'crime_rate'],
    );
    // A bundle without municipality series gets no rates.
    const none = deriveForMap({ vintage: 2026, areas: [], series: [] }, [], [], []);
    assert.deepEqual(none.bundle.municipalSeries, []);
  });
});

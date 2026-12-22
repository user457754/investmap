import assert from 'node:assert/strict';
import { test } from 'node:test';

import { CellState } from '../px/parse-px.ts';
import { checkMunicipalSeries, checkSeries } from './check.ts';
import type { SeriesData } from './select.ts';
import {
  AREAS,
  KUNTA_CATALOGUE,
  kuntaFixtures,
  MUNICIPALITY_CODES,
  selectFixtures,
  TEST_CATALOGUE,
  ZONE_CATALOGUE,
  zoneFixtures,
} from './test-fixtures.ts';

function fixtureSeries(): SeriesData[] {
  return selectFixtures().series;
}

function set(
  series: SeriesData[],
  id: string,
  code: string,
  period: string,
  value: number,
  state: number = CellState.ok,
) {
  const s = series.find((x) => x.id === id);
  assert.ok(s);
  const k = s.periods.indexOf(period) * AREAS.length + AREAS.indexOf(code);
  s.values[k] = value;
  s.states[k] = state;
}

test('the fixture series pass every check', () => {
  assert.deepEqual(checkSeries(fixtureSeries(), AREAS, AREAS, TEST_CATALOGUE), []);
});

test('Value out of bounds: names the series, area, period and value', () => {
  const series = fixtureSeries();
  set(series, 'price_m2-studio', '00100', '2023', 25_000);
  assert.deepEqual(checkSeries(series, AREAS, AREAS, TEST_CATALOGUE), [
    'price_m2-studio 00100 2023: value 25000 outside 100–20000',
  ]);
});

test('Source marker as a value: -1 is below the lower bound', () => {
  const series = fixtureSeries();
  set(series, 'population', '00130', '2023', -1);
  assert.deepEqual(checkSeries(series, AREAS, AREAS, TEST_CATALOGUE), [
    'population 00130 2023: value -1 outside 0–100000',
  ]);
});

test('Collapsed price coverage: states the count and the expected range', () => {
  const series = fixtureSeries();
  set(series, 'price_m2-flat2', '00100', '2025', NaN, CellState.missing);
  set(series, 'price_m2-flat2', '00120', '2025', NaN, CellState.suppressed);
  assert.deepEqual(checkSeries(series, AREAS, AREAS, TEST_CATALOGUE), [
    'price_m2-flat2: 1 areas with a value in 2025, expected 3–4',
  ]);
});

test('several problems are reported together', () => {
  const series = fixtureSeries();
  set(series, 'price_m2-studio', '00100', '2023', 25_000);
  set(series, 'household_size', '00100', '2024', 3, CellState.missing);
  set(series, 'population', '00100', '2024', 5, 7);
  const problems = checkSeries(series, AREAS, AREAS, TEST_CATALOGUE);
  assert.deepEqual(problems, [
    'price_m2-studio 00100 2023: value 25000 outside 100–20000',
    'population 00100 2024: invalid state 7',
    'population: 3 areas with a value in 2024, expected 4–4',
    'household_size 00100 2024: value 3 with state 3',
    'household_size: 2 areas with a value in 2024, expected 3–4',
  ]);
});

test('areas that differ from the geometry, and missing or extra series, are problems', () => {
  const series = fixtureSeries();
  const extra = { ...series[0]!, id: 'rent_m2' };
  const problems = checkSeries(
    [...series.slice(1), extra],
    AREAS,
    ['00100', '00120', '00130', '00150'],
    TEST_CATALOGUE,
  );
  assert.deepEqual(problems.slice(0, 3), [
    'areas: 4 areas, the geometry has 4; missing 00150; not in the geometry 00140',
    'price_m2-studio: catalogued series missing',
    'rent_m2: not in the catalogue',
  ]);
});

test('a malformed postal code is a problem', () => {
  const areas = ['00100', '0120', '00130', '00140'];
  const problems = checkSeries(fixtureSeries(), areas, areas, TEST_CATALOGUE);
  assert.ok(problems.includes('areas: "0120" is not a five-digit postal code'));
});

test('long lists of problems are capped per series', () => {
  const series = fixtureSeries();
  const s = series.find((x) => x.id === 'price_m2-studio');
  assert.ok(s);
  s.values.fill(-5); // 12 entries, every one wrong
  const problems = checkSeries(series, AREAS, AREAS, TEST_CATALOGUE);
  assert.equal(problems.length, 11);
  assert.equal(problems[10], 'price_m2-studio: … 2 more problems');
});

const zoneAll = (): SeriesData[] => [...fixtureSeries(), ...zoneFixtures()];

test('zone and region context series pass every check', () => {
  assert.deepEqual(checkSeries(zoneAll(), AREAS, AREAS, ZONE_CATALOGUE), []);
});

test('Collapsed quarterly coverage: coarse areas are counted, the range is stated', () => {
  const series = zoneAll();
  const flat2 = series.find((s) => s.id === 'price_m2_q-flat2')!;
  const k = 2 * AREAS.length;
  flat2.states[k] = CellState.missing;
  flat2.values[k] = NaN;
  assert.deepEqual(checkSeries(series, AREAS, AREAS, ZONE_CATALOGUE), [
    'price_m2_q-flat2: 3 areas with a value in 2026Q3, expected 4–4',
  ]);
});

test('state rules: coarse only in area-indexed zone series, ok never there', () => {
  const series = zoneAll();
  set(series, 'population', '00100', '2023', 500, CellState.coarse);
  const flat2 = series.find((s) => s.id === 'price_m2_q-flat2')!;
  flat2.states[0] = CellState.ok;
  const region = series.find((s) => s.id === 'price_m2_q-flat2-region')!;
  region.states[0] = CellState.coarse;
  assert.deepEqual(checkSeries(series, AREAS, AREAS, ZONE_CATALOGUE), [
    'population 00100 2023: state coarse outside an area-indexed zone series',
    'price_m2_q-flat2 00100 2026Q1: state ok in a zone series',
    'price_m2_q-flat2-region MK01 2026Q1: state coarse outside an area-indexed zone series',
  ]);
});

test('region coverage counts regions, and bounds apply to coarse values', () => {
  const series = zoneAll();
  const region = series.find((s) => s.id === 'price_m2_q-studio-region')!;
  region.states[2] = CellState.suppressed;
  region.values[2] = NaN;
  const studio = series.find((s) => s.id === 'price_m2_q-studio')!;
  studio.values[0] = 99_999;
  assert.deepEqual(checkSeries(series, AREAS, AREAS, ZONE_CATALOGUE), [
    'price_m2_q-studio 00100 2026Q1: value 99999 outside 300–20000',
    'price_m2_q-studio-region: 0 regions with a value in 2026Q3, expected 1–1',
  ]);
});

test('Postal code checks ignore the municipality entries of the catalogue', () => {
  assert.deepEqual(checkSeries(fixtureSeries(), AREAS, AREAS, KUNTA_CATALOGUE), []);
});

test('the municipality fixture series pass every check', () => {
  assert.deepEqual(
    checkMunicipalSeries(kuntaFixtures(), MUNICIPALITY_CODES, MUNICIPALITY_CODES, KUNTA_CATALOGUE),
    [],
  );
});

test('Municipality problems name the series, municipality, period and value', () => {
  const series = kuntaFixtures();
  const crimes = series[1]!;
  crimes.values[0] = 600_000; // Helsinki 2024
  crimes.states[4] = 3; // Jyväskylä 2025: coverage drops to 1
  crimes.values[4] = NaN;
  assert.deepEqual(
    checkMunicipalSeries(series, MUNICIPALITY_CODES, MUNICIPALITY_CODES, KUNTA_CATALOGUE),
    [
      'kunta crimes 091 2024: value 600000 outside 0–500000',
      'kunta crimes: 1 municipalities with a value in 2025, expected 2–3',
    ],
  );
});

test('municipality list, missing series and level problems', () => {
  const [population] = kuntaFixtures();
  assert.ok(population);
  const postal = { ...population, level: undefined };
  assert.deepEqual(
    checkMunicipalSeries([postal], ['091', '179'], MUNICIPALITY_CODES, KUNTA_CATALOGUE),
    [
      'municipalities: 2 municipalities, the geometry has 3; missing 478',
      'population: not a municipality series',
      'kunta crimes: catalogued series missing',
      'kunta population: 6 entries, expected 2 municipalities × 2 periods',
    ],
  );
  assert.deepEqual(
    checkMunicipalSeries([], ['179', '091', 'KU478'], [], { ...KUNTA_CATALOGUE, series: [] }),
    [
      'municipalities: 091 is out of code order or repeated',
      'municipalities: "KU478" is not a three-digit municipality code',
      'municipalities: 3 municipalities, the geometry has 0; not in the geometry 179, 091, KU478',
    ],
  );
});

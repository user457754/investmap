import assert from 'node:assert/strict';
import { test } from 'node:test';

import { buildingSummary, checkBuildings } from './check.ts';
import type { AreaFigures, FigureReport } from './figures.ts';
import { buildingBundle, buildingSeries, type BuildingSeriesSpec } from './series.ts';

const AREAS = ['00100', '00120', '40100'];

const area = (over: Partial<AreaFigures> = {}): AreaFigures => ({
  dwellings: 1000,
  yearMedian: 1975,
  built2000Share: 12.5,
  builtPre1970Share: 40,
  districtHeatingShare: 98.2,
  completed: Object.fromEntries(Array.from({ length: 16 }, (_, i) => [2010 + i, 3])),
  underConstruction: 40,
  permitted: 10,
  supplyShare: 5,
  ...over,
});

const report = (over: Partial<FigureReport> = {}): FigureReport => ({
  buildings: 1_400_000,
  dwellings: 3_400_000,
  unplacedBuildings: {},
  unplacedDwellings: 3_400,
  unknownYearDwellings: {},
  unknownHeatingDwellings: {},
  staleStartedPermits: {},
  leftOutPermits: 0,
  unplacedPermits: 0,
  ...over,
});

// The test areas are few, so every series needs between 1 and 3 areas with a value.
const specs = (year = 2026): BuildingSeriesSpec[] =>
  buildingSeries(year).map((spec) => ({ ...spec, coverage: [1, 3] as const }));

function check(figures: Map<string, AreaFigures>, rep = report()): string[] {
  return checkBuildings(buildingBundle(figures, AREAS, 2026, '2026-12-22'), specs(), rep);
}

const ALL = new Map([
  ['00100', area()],
  ['00120', area()],
  ['40100', area()],
]);

test('good figures pass', () => {
  assert.deepEqual(check(ALL), []);
});

test('7 % of the dwellings unplaced fails, naming the share', () => {
  assert.deepEqual(check(ALL, report({ unplacedDwellings: 238_000 })), [
    '7.0 % of the counted dwellings are outside every postal code area; at most 5.0 % is allowed',
  ]);
  assert.deepEqual(check(ALL, report({ unplacedDwellings: 170_000 })), []);
});

test('a median year of 1650 fails, naming the area and the figure', () => {
  const problems = check(new Map([...ALL, ['00120', area({ yearMedian: 1650 })]]));
  assert.deepEqual(problems, ['building_year_median 00120 2026: value 1650 outside 1800–2026']);
});

test('a share over 100 and a count over 20,000 fail', () => {
  const problems = check(
    new Map([
      ...ALL,
      ['00100', area({ built2000Share: 100.4 })],
      ['40100', area({ completed: { ...area().completed, 2024: 25_000 } })],
    ]),
  );
  assert.deepEqual(problems, [
    'dwellings_built_2000_share 00100 2026: value 100.4 outside 0–100',
    'dwellings_completed 40100 2024: value 25000 outside 0–20000',
  ]);
});

test('many values out of bounds are listed five at a time', () => {
  const completed = Object.fromEntries(Array.from({ length: 16 }, (_, i) => [2010 + i, -1]));
  const problems = check(new Map([...ALL, ['00100', area({ completed })]]));
  assert.equal(problems.length, 6);
  assert.equal(problems.at(-1), 'dwellings_completed: … 11 more values out of bounds');
});

test('coverage outside its range fails, naming the count', () => {
  const sparse = new Map([['00100', area({ districtHeatingShare: null })]]);
  const problems = check(sparse);
  assert.deepEqual(problems, [
    'district_heating_share: 0 areas with a value in 2026, expected 1–3',
  ]);
});

test('a total outside 2.8–3.6 million fails, naming it', () => {
  assert.deepEqual(check(ALL, report({ dwellings: 2_700_000, unplacedDwellings: 0 })), [
    '2,700,000 counted dwellings; expected between 2,800,000 and 3,600,000',
  ]);
  assert.deepEqual(check(ALL, report({ dwellings: 3_650_000, unplacedDwellings: 0 })), [
    '3,650,000 counted dwellings; expected between 2,800,000 and 3,600,000',
  ]);
});

test('a series missing from the bundle fails', () => {
  const bundle = buildingBundle(ALL, AREAS, 2026, '2026-12-22');
  bundle.series = bundle.series.filter((s) => s.id !== 'supply_share');
  assert.deepEqual(checkBuildings(bundle, specs(), report()), [
    'supply_share: series missing from the bundle',
  ]);
});

test('the summary sorts municipalities and gives the placed share', () => {
  const summary = buildingSummary(
    report({
      unplacedDwellings: 3_358,
      dwellings: 3_392_042,
      unplacedBuildings: { '445': 186, '091': 204 },
      unknownYearDwellings: { '179': 5, '049': 2 },
      staleStartedPermits: { '837': 1, '091': 3 },
    }),
  );
  assert.equal(summary.placedPercent, 99.9);
  assert.deepEqual(summary.unplacedBuildings, [
    { code: '091', count: 204 },
    { code: '445', count: 186 },
  ]);
  assert.deepEqual(
    summary.unknownYearDwellings.map((m) => m.code),
    ['049', '179'],
  );
  assert.deepEqual((JSON.parse(JSON.stringify(summary)) as typeof summary).staleStartedPermits, [
    { code: '091', count: 3 },
    { code: '837', count: 1 },
  ]);
});

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { parseBundle } from '../normalise/bundle.ts';
import type { AreaFigures } from './figures.ts';
import {
  BUILDING_TABLE,
  buildingBundle,
  buildingSeries,
  encodeBuildingBundle,
  seriesPeriods,
} from './series.ts';

const AREAS = ['00100', '00120', '40100'];

const area = (over: Partial<AreaFigures> = {}): AreaFigures => ({
  dwellings: 1000,
  yearMedian: 1975,
  built2000Share: 12.5,
  builtPre1970Share: 40,
  districtHeatingShare: 98.2,
  completed: Object.fromEntries(Array.from({ length: 16 }, (_, i) => [2010 + i, i])),
  underConstruction: 40,
  permitted: 10,
  supplyShare: 5,
  ...over,
});

const FIGURES = new Map<string, AreaFigures>([
  ['00100', area()],
  ['40100', area({ yearMedian: null, districtHeatingShare: null, underConstruction: 0 })],
]);

const IDS = [
  'building_year_median',
  'dwellings_built_2000_share',
  'dwellings_built_pre1970_share',
  'district_heating_share',
  'dwellings_completed',
  'dwellings_under_construction',
  'dwellings_permitted',
  'supply_share',
];

test('the eight series in order, with units and the year bound up to the snapshot year', () => {
  const specs = buildingSeries(2026);
  assert.deepEqual(
    specs.map((s) => s.id),
    IDS,
  );
  assert.deepEqual(
    specs.map((s) => s.unit),
    ['year', '%', '%', '%', 'dwellings', 'dwellings', 'dwellings', '%'],
  );
  assert.deepEqual(specs[0]?.bounds, [1800, 2026]);
});

test('periods: the snapshot year, or 2010 to the last full year', () => {
  const [median, , , , completed] = buildingSeries(2026);
  assert.deepEqual(seriesPeriods(median!, 2026), [2026]);
  const years = seriesPeriods(completed!, 2026);
  assert.equal(years[0], 2010);
  assert.equal(years.at(-1), 2025);
});

test('the bundle parses with parseBundle, in area order, with the defined series', () => {
  const encoded = encodeBuildingBundle(buildingBundle(FIGURES, AREAS, 2026, '2026-12-22'));
  const bundle = parseBundle(encoded.content.toString('utf8'));
  assert.equal(bundle.vintage, 2026);
  assert.deepEqual(bundle.areas, AREAS);
  assert.deepEqual(
    bundle.series.map((s) => s.id),
    IDS,
  );
  assert.ok(bundle.series.every((s) => s.table === BUILDING_TABLE));
  assert.deepEqual(bundle.municipalSeries ?? [], []);
});

test('values and states: 0 with a value, 3 where missing or without figures', () => {
  const bundle = buildingBundle(FIGURES, AREAS, 2026, '2026-12-22');
  const median = bundle.series[0]!;
  assert.deepEqual(median.periods, ['2026']);
  assert.deepEqual([...median.states], [0, 3, 3]);
  assert.equal(median.values[0], 1975);
  assert.ok(Number.isNaN(median.values[1]!));

  const heating = bundle.series[3]!;
  assert.deepEqual([...heating.states], [0, 3, 3]);

  const underConstruction = bundle.series[5]!;
  assert.deepEqual([...underConstruction.values].slice(0, 1), [40]);
  // 40100 has dwellings and no construction: 0, not missing.
  assert.deepEqual([...underConstruction.states], [0, 3, 0]);
  assert.equal(underConstruction.values[2], 0);
});

test('completions: one period per year, area-major within each period', () => {
  const bundle = buildingBundle(FIGURES, AREAS, 2026, '2026-12-22');
  const completed = bundle.series[4]!;
  assert.equal(completed.periods.length, 16);
  // Period 2023 (index 13): 00100 has 13, 00120 is missing, 40100 has 13.
  const p = 13 * AREAS.length;
  assert.deepEqual([...completed.states.slice(p, p + 3)], [0, 3, 0]);
  assert.equal(completed.values[p], 13);
});

test('a package in January moves the snapshot period to the new year', () => {
  const bundle = buildingBundle(FIGURES, AREAS, 2026, '2027-01-05');
  assert.deepEqual(bundle.series[0]?.periods, ['2027']);
  assert.equal(bundle.series[4]?.periods.at(-1), '2026');
});

test('figures for an area outside the list fail', () => {
  const extra = new Map([...FIGURES, ['99999', area()]]);
  assert.throws(
    () => buildingBundle(extra, AREAS, 2026, '2026-12-22'),
    /outside data\/areas.csv: 99999/,
  );
});

test('the encoding is deterministic', () => {
  const a = encodeBuildingBundle(buildingBundle(FIGURES, AREAS, 2026, '2026-12-22'));
  const b = encodeBuildingBundle(buildingBundle(FIGURES, AREAS, 2026, '2026-12-22'));
  assert.equal(a.contentSha256, b.contentSha256);
  assert.deepEqual(a.seriesSha256, b.seriesSha256);
});

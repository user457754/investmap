import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  type BuildingInput,
  completionYear,
  countsInStock,
  FigureBuilder,
  monthsBefore,
  packageDateOf,
  type PermitInput,
} from './figures.ts';

const DATE = '2026-12-22';

const building = (over: Partial<BuildingInput> = {}): BuildingInput => ({
  area: '40100',
  municipality: '179',
  mainPurpose: '06',
  lifeCycle: '03',
  completionDate: '1975/06/01',
  demolitionDate: '',
  apartments: 1,
  heating: '01',
  ...over,
});

const permit = (over: Partial<PermitInput> = {}): PermitInput => ({
  area: '40100',
  municipality: '179',
  status: '2',
  decisionDate: '2024-03-01',
  startDate: '2024-12-01',
  expiryDate: null,
  apartments: 30,
  ...over,
});

function figures(buildings: BuildingInput[], permits: PermitInput[] = []) {
  const builder = new FigureBuilder(DATE);
  for (const b of buildings) builder.addBuilding(b);
  for (const p of permits) builder.addPermit(p);
  return { area: builder.figures().get('40100'), report: builder.report };
}

/** `n` one-dwelling buildings with the given fields. */
const many = (n: number, over: Partial<BuildingInput> = {}): BuildingInput[] =>
  Array.from({ length: n }, () => building(over));

test('package date and month arithmetic', () => {
  assert.equal(packageDateOf('Tue, 22 Dec 2026 05:01:39 GMT'), DATE);
  assert.throws(() => packageDateOf('yesterday'), /bad Last-Modified/);
  assert.equal(monthsBefore(DATE, 24), '2024-12-22');
  assert.equal(monthsBefore(DATE, 60), '2021-12-22');
  assert.equal(monthsBefore('2024-03-31', 1), '2024-02-29');
});

test('holiday home left out', () => {
  assert.equal(countsInStock(building({ mainPurpose: '01' })), false);
  const { area, report } = figures([building({ mainPurpose: '01', apartments: 1 })]);
  assert.equal(area, undefined);
  assert.equal(report.buildings, 0);
});

test('demolished block of flats and left-out life cycle states', () => {
  assert.equal(countsInStock(building({ demolitionDate: '2020/05/05' })), false);
  for (const state of ['04', '05', '06', '07']) {
    assert.equal(countsInStock(building({ lifeCycle: state })), false, state);
  }
  assert.equal(countsInStock(building({ lifeCycle: '99' })), true);
  assert.equal(countsInStock(building({ mainPurpose: '05', lifeCycle: null })), true);
});

test('placeholder year, a future year and a malformed date are unknown', () => {
  assert.equal(completionYear('1700/01/01', DATE), null);
  assert.equal(completionYear('1904/02/29', DATE), 1904);
  assert.equal(completionYear('2026/12/23', DATE), null);
  assert.equal(completionYear('', DATE), null);
  assert.equal(completionYear('2020-01-01', DATE), null);
  // Placeholder dwellings stay in the stock but not in the median or the age shares.
  const { area, report } = figures([
    ...many(10, { completionDate: '1990/01/01' }),
    building({ completionDate: '1700/01/01', apartments: 5 }),
  ]);
  assert.equal(area?.dwellings, 15);
  assert.equal(area?.yearMedian, 1990);
  assert.equal(area?.builtPre1970Share, 0);
  assert.equal(report.unknownYearDwellings['179'], 5);
});

test('weighted median 1975: one block of 40 and 20 houses of 2010', () => {
  const { area } = figures([
    building({ apartments: 40, completionDate: '1975/09/01' }),
    ...many(20, { mainPurpose: '05', completionDate: '2010/05/01' }),
  ]);
  assert.equal(area?.yearMedian, 1975);
  assert.equal(area?.built2000Share, 33.3);
  assert.equal(area?.builtPre1970Share, 0);
});

test('an even count takes the mean of the two middle years', () => {
  const { area } = figures([
    building({ apartments: 10, completionDate: '1960/01/01' }),
    building({ apartments: 10, completionDate: '1970/01/01' }),
  ]);
  assert.equal(area?.yearMedian, 1965);
  assert.equal(area?.builtPre1970Share, 50);
});

test('district heating 60 % of known, with 20 unknown', () => {
  const { area, report } = figures([
    ...many(60, { heating: '01' }),
    ...many(40, { heating: '04' }),
    ...many(20, { heating: null }),
  ]);
  assert.equal(area?.districtHeatingShare, 60);
  assert.equal(report.unknownHeatingDwellings['179'], 20);
});

test('heating code 99 ("Muu") is a known source that is not district heating', () => {
  const { area } = figures([...many(5, { heating: '01' }), ...many(5, { heating: '99' })]);
  assert.equal(area?.districtHeatingShare, 50);
});

test('8 dwellings: stock values and the supply share are missing', () => {
  const { area } = figures(many(8), [permit({ apartments: 2 })]);
  assert.equal(area?.dwellings, 8);
  assert.equal(area?.yearMedian, null);
  assert.equal(area?.built2000Share, null);
  assert.equal(area?.districtHeatingShare, null);
  assert.equal(area?.supplyShare, null);
  assert.equal(area?.underConstruction, 2);
});

test('heating mostly unknown: the heating share is missing, the age figures are not', () => {
  const { area } = figures([...many(80, { heating: '04' }), ...many(120, { heating: null })]);
  assert.equal(area?.districtHeatingShare, null);
  assert.equal(area?.yearMedian, 1975);
  // Exactly half known is enough.
  const half = figures([...many(100, { heating: '01' }), ...many(100, { heating: null })]);
  assert.equal(half.area?.districtHeatingShare, 100);
});

test('years mostly unknown: the median and age shares are missing', () => {
  const { area } = figures([...many(4), ...many(6, { completionDate: '' })]);
  assert.equal(area?.yearMedian, null);
  assert.equal(area?.built2000Share, null);
  assert.equal(area?.districtHeatingShare, 100);
});

test('completions per year run 2010 to the last full year, 0 where none', () => {
  const { area } = figures([
    ...many(10, { completionDate: '1975/01/01' }),
    building({ apartments: 12, completionDate: '2023/04/04' }),
    building({ apartments: 3, completionDate: '2026/01/10' }),
  ]);
  const years = Object.keys(area?.completed ?? {}).map(Number);
  assert.equal(years[0], 2010);
  assert.equal(years.at(-1), 2025);
  assert.equal(years.length, 16);
  assert.equal(area?.completed[2023], 12);
  assert.equal(area?.completed[2024], 0);
  assert.equal(area?.completed[2026], undefined);
});

test('old unstarted permit is in neither count; a recent one is permitted', () => {
  const { area, report } = figures(many(10), [
    permit({ status: '1', decisionDate: '2024-06-22', startDate: null }),
    permit({ status: '1', decisionDate: '2025-01-15', startDate: null, apartments: 4 }),
    permit({ status: '1', decisionDate: null, startDate: null }),
  ]);
  assert.equal(area?.permitted, 4);
  assert.equal(area?.underConstruction, 0);
  assert.equal(report.leftOutPermits, 2);
});

test('started permit counts whatever the decision date', () => {
  const { area } = figures(many(10), [
    permit({ decisionDate: '2015-01-01', startDate: '2024-12-22' }),
  ]);
  assert.equal(area?.underConstruction, 30);
});

test('stale started permit is left out and counted per municipality', () => {
  const { area, report } = figures(many(10), [
    permit({ startDate: '2017-12-22', apartments: 1, municipality: '091' }),
    permit({ startDate: '2021-12-21', apartments: 1, municipality: '091' }),
    permit({ startDate: '2021-12-22', apartments: 1 }),
  ]);
  assert.equal(area?.underConstruction, 1);
  assert.deepEqual(report.staleStartedPermits, { '091': 2 });
});

test('started permit without a start date uses the decision date', () => {
  const { area, report } = figures(many(10), [
    permit({ startDate: null, decisionDate: '2025-12-22' }),
    permit({ startDate: null, decisionDate: '2019-01-01', municipality: '049' }),
    permit({ startDate: null, decisionDate: null }),
  ]);
  assert.equal(area?.underConstruction, 30);
  assert.deepEqual(report.staleStartedPermits, { '049': 1 });
  assert.equal(report.leftOutPermits, 1);
});

test('an expired permit never counts', () => {
  const { area, report } = figures(many(10), [
    permit({ expiryDate: '2026-12-21' }),
    permit({ status: '1', startDate: null, decisionDate: '2026-01-01', expiryDate: '2025-06-01' }),
    permit({ expiryDate: '2027-06-01', apartments: 2 }),
  ]);
  assert.equal(area?.underConstruction, 2);
  assert.equal(area?.permitted, 0);
  assert.equal(report.leftOutPermits, 2);
});

test('supply 5 %: 1,000 dwellings, 40 under construction and 10 permitted', () => {
  const { area } = figures(
    [building({ apartments: 1000 })],
    [
      permit({ apartments: 40 }),
      permit({ status: '1', startDate: null, decisionDate: '2026-06-01', apartments: 10 }),
    ],
  );
  assert.equal(area?.supplyShare, 5);
});

test('unplaced buildings and permits are reported, not counted', () => {
  const builder = new FigureBuilder(DATE);
  builder.addBuilding(building({ area: null, apartments: 7, municipality: '445' }));
  builder.addPermit(permit({ area: null }));
  assert.equal(builder.figures().size, 0);
  assert.deepEqual(builder.report.unplacedBuildings, { '445': 1 });
  assert.equal(builder.report.unplacedDwellings, 7);
  assert.equal(builder.report.dwellings, 7);
  assert.equal(builder.report.unplacedPermits, 1);
});

test('a building with no apartments counts as a building but adds no dwellings', () => {
  const { area, report } = figures([building({ apartments: 0 }), ...many(10)]);
  assert.equal(report.buildings, 11);
  assert.equal(area?.dwellings, 10);
});

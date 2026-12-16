import assert from 'node:assert/strict';
import { test } from 'node:test';

import { joinSelection } from './join.ts';
import { selectSeries } from './select.ts';
import { AREAS, fixturePx, PAAVO_TABLE, PRICE_TABLE, TEST_CATALOGUE } from './test-fixtures.ts';
import type { Catalogue } from './catalogue.ts';

function joinPaavo(areas = AREAS, vintage = 2026) {
  const specs = TEST_CATALOGUE.series.filter((s) => s.table === '12ey');
  const sel = selectSeries(fixturePx('paavo-sample.px'), PAAVO_TABLE, specs, areas);
  return joinSelection(sel, PAAVO_TABLE, TEST_CATALOGUE, areas, vintage);
}

function joinPrices(catalogue: Catalogue = TEST_CATALOGUE) {
  const specs = catalogue.series.filter((s) => s.table === '13mu');
  const sel = selectSeries(fixturePx('prices-sample.px'), PRICE_TABLE, specs, AREAS);
  return joinSelection(sel, PRICE_TABLE, catalogue, AREAS, 2026);
}

test('Whole-country row: SSS is excluded and reported, and the join succeeds', () => {
  const { problems, report } = joinPaavo();
  assert.deepEqual(problems, []);
  assert.deepEqual(report.excluded, [{ table: '12ey', code: 'SSS' }]);
});

test('Area missing from Paavo: the table and the code are named', () => {
  const { problems } = joinPaavo([...AREAS, '00150']);
  assert.deepEqual(problems, ['12ey: 1 current areas missing from the table: 00150']);
});

test('a Paavo code that is not an area is a problem', () => {
  const { problems } = joinPaavo(AREAS.filter((a) => a !== '00130'));
  assert.deepEqual(problems, ['12ey: 1 codes that are not current areas: 00130']);
});

test('New geometry before new Paavo: both years are named', () => {
  const { problems } = joinPaavo(AREAS, 2027);
  assert.deepEqual(problems, [
    '12ey: postal code classification 2026 differs from the geometry vintage 2027',
  ]);
});

test('New Paavo before new geometry: the error says to update the geometry first', () => {
  const { problems } = joinPaavo(AREAS, 2025);
  assert.deepEqual(problems, [
    '12ey: postal code classification 2026 differs from the geometry vintage 2025; ' +
      'update the geometry first (npm run etl:geometry -- --year 2026)',
  ]);
});

test('Acknowledged merged code: no problem, reported with its reason', () => {
  const { problems, report } = joinPrices();
  assert.deepEqual(problems, []);
  assert.deepEqual(report.unmapped, [
    { table: '13mu', code: '99999', latestOk: '2025', acknowledged: 'test code outside the areas' },
  ]);
  assert.deepEqual(report.removable, []);
});

test('Unexpected unmapped code: a code with current data that is not acknowledged fails', () => {
  const { problems, report } = joinPrices({ ...TEST_CATALOGUE, acknowledged: [] });
  assert.deepEqual(problems, [
    '13mu: code 99999 is not a current postal code area but has data in 2025',
  ]);
  assert.deepEqual(report.unmapped, [{ table: '13mu', code: '99999', latestOk: '2025' }]);
});

test('an acknowledged code that no longer occurs is reported as removable', () => {
  const stale = { table: '13mu', code: '88888', reason: 'merged long ago' };
  const { problems, report } = joinPrices({
    ...TEST_CATALOGUE,
    acknowledged: [...TEST_CATALOGUE.acknowledged, stale],
  });
  assert.deepEqual(problems, []);
  assert.deepEqual(report.removable, [stale]);
});

test('a price table on another postal classification than expected is a problem', () => {
  const specs = TEST_CATALOGUE.series.filter((s) => s.table === '13mu');
  const sel = selectSeries(fixturePx('prices-sample.px'), PRICE_TABLE, specs, AREAS);
  const table = { ...PRICE_TABLE, postalVariable: 'postinumeroalue_4_20260101' };
  assert.deepEqual(joinSelection(sel, table, TEST_CATALOGUE, AREAS, 2026).problems, [
    '13mu: postal code variable postinumeroalue_4_20220101, expected postinumeroalue_4_20260101',
  ]);
});

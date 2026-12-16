import assert from 'node:assert/strict';
import { test } from 'node:test';

import { CATALOGUE, expectedPostalVariable } from './catalogue.ts';

test('Postal-code-level v1 series: 41 series from 13mu and the four Paavo tables', () => {
  assert.equal(CATALOGUE.series.length, 41);
  const perTable = Object.fromEntries(
    CATALOGUE.tables.map((t) => [t.id, CATALOGUE.series.filter((s) => s.table === t.id).length]),
  );
  assert.deepEqual(perTable, { '13mu': 8, '12ey': 21, '12f1': 2, '12f2': 8, '12f4': 2 });
  const ids = CATALOGUE.series.map((s) => s.id);
  for (const id of [
    'population',
    'age_0_2',
    'age_85_plus',
    'income_mean',
    'income_median',
    'households',
    'household_size',
    'households_single',
    'households_children',
    'households_adults',
    'households_pensioners',
    'households_owner',
    'households_rented',
    'dwellings',
    'dwellings_blocks',
  ]) {
    assert.ok(ids.includes(id), id);
  }
  assert.equal(ids.filter((id) => id.startsWith('age_')).length, 20);
});

test('Price series ids: two-room flats select 13mu codes 2 and keskihinta_aritm_nw / lkm_julk20', () => {
  const price = CATALOGUE.series.find((s) => s.id === 'price_m2-flat2');
  const count = CATALOGUE.series.find((s) => s.id === 'transactions-flat2');
  assert.deepEqual(
    { unit: price?.unit, table: price?.table, select: price?.select },
    {
      unit: 'EUR/m2',
      table: '13mu',
      select: { talotyyppi_6_20131021: '2', contentscode: 'keskihinta_aritm_nw' },
    },
  );
  assert.deepEqual(
    { unit: count?.unit, select: count?.select },
    { unit: 'count', select: { talotyyppi_6_20131021: '2', contentscode: 'lkm_julk20' } },
  );
  assert.deepEqual(
    CATALOGUE.series.filter((s) => s.id.startsWith('price_m2-')).map((s) => s.id),
    ['price_m2-studio', 'price_m2-flat2', 'price_m2-flat3', 'price_m2-row'],
  );
});

test('series ids are unique and file-safe, and every series has a known table and sane ranges', () => {
  const ids = CATALOGUE.series.map((s) => s.id);
  assert.equal(new Set(ids).size, ids.length);
  const tables = new Set(CATALOGUE.tables.map((t) => t.id));
  for (const s of CATALOGUE.series) {
    assert.match(s.id, /^[a-z0-9_]+(-[a-z0-9]+)?$/);
    assert.ok(tables.has(s.table), s.id);
    assert.ok(s.bounds[0] <= s.bounds[1] && s.coverage[0] <= s.coverage[1], s.id);
  }
});

test('42720 is acknowledged, and Paavo expects the geometry vintage classification', () => {
  assert.deepEqual(
    CATALOGUE.acknowledged.map((a) => `${a.table} ${a.code}`),
    ['13mu 42720'],
  );
  const paavo = CATALOGUE.tables.find((t) => t.id === '12ey');
  const prices = CATALOGUE.tables.find((t) => t.id === '13mu');
  assert.ok(paavo && prices);
  assert.equal(expectedPostalVariable(paavo, 2026), 'postinumeroalue_4_20260101');
  assert.equal(expectedPostalVariable(prices, 2026), 'postinumeroalue_4_20220101');
  assert.deepEqual(paavo.exclude, ['SSS']);
});

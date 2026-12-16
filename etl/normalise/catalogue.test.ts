import assert from 'node:assert/strict';
import { test } from 'node:test';

import { CATALOGUE, expectedPostalVariable } from './catalogue.ts';

const yearly = CATALOGUE.series.slice(0, 41);

test('Postal-code-level v1 series: 41 series from 13mu and the four Paavo tables', () => {
  const perTable = Object.fromEntries(
    ['13mu', '12ey', '12f1', '12f2', '12f4'].map((t) => [
      t,
      CATALOGUE.series.filter((s) => s.table === t).length,
    ]),
  );
  assert.deepEqual(perTable, { '13mu': 8, '12ey': 21, '12f1': 2, '12f2': 8, '12f4': 2 });
  assert.ok(yearly.every((s) => !['15is', '15fa'].includes(s.table) && s.by === undefined));
  const ids = yearly.map((s) => s.id);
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
    assert.match(s.id, /^[a-z0-9_]+(-[a-z0-9]+)?(-region)?$/);
    assert.ok(tables.has(s.table), s.id);
    assert.ok(s.bounds[0] <= s.bounds[1] && s.coverage[0] <= s.coverage[1], s.id);
  }
});

test('Quarterly zone series: 21 zone and 21 region context series, 83 in all', () => {
  assert.equal(CATALOGUE.series.length, 83);
  const zone = CATALOGUE.series.slice(41, 62);
  const context = CATALOGUE.series.slice(62);
  assert.deepEqual(
    zone.map((s) => s.id),
    [
      ...['price_m2_q', 'transactions_q', 'price_change_q'].flatMap((m) =>
        ['studio', 'flat2', 'flat3', 'row'].map((t) => `${m}-${t}`),
      ),
      ...['rent_m2', 'rent_obs'].flatMap((m) =>
        ['all', 'studio', 'flat2', 'flat3'].map((t) => `${m}-${t}`),
      ),
      'rent_change',
    ],
  );
  assert.ok(zone.every((s) => ['15is', '15fa'].includes(s.table) && s.by === undefined));
  assert.deepEqual(
    context.map((s) => s.id),
    zone.map((s) => `${s.id}-region`),
  );
  for (const [i, c] of context.entries()) {
    const z = zone[i]!;
    assert.deepEqual(
      { table: c.table, select: c.select, bounds: c.bounds, by: c.by, coverage: c.coverage },
      { table: z.table, select: z.select, bounds: z.bounds, by: 'zone', coverage: [15, 18] },
    );
  }
  const tables = Object.fromEntries(CATALOGUE.tables.map((t) => [t.id, t]));
  assert.deepEqual(
    {
      ...tables['15is'],
      zoneCode: String(tables['15is']?.kind === 'zone' && tables['15is'].zoneCode),
    },
    {
      id: '15is',
      kind: 'zone',
      freq: 'quarter',
      classification: 'alue_43_20260625',
      zoneCode: '/^\\d{3}-\\d$/',
    },
  );
  assert.equal(
    tables['15fa']?.kind === 'zone' && tables['15fa'].classification,
    'alue_44_20260101',
  );
});

test('Two-room flat quarterly price: 15is codes 3, 02 and ashivq_keskineliohinta', () => {
  const s = CATALOGUE.series.find((c) => c.id === 'price_m2_q-flat2');
  assert.deepEqual(
    { unit: s?.unit, table: s?.table, select: s?.select },
    {
      unit: 'EUR/m2',
      table: '15is',
      select: {
        talotyyppi_5_20111209: '3',
        huoneluku_1_20111212: '02',
        contentscode: 'ashivq_keskineliohinta',
      },
    },
  );
  const rent = CATALOGUE.series.find((c) => c.id === 'rent_m2-all');
  assert.deepEqual(rent?.select, {
    rahoitus_2_20260101: '1',
    huoneluku_5_20260101: 'SSS',
    contentscode: 'asvu_keskineliovuokra',
  });
});

test('acknowledged codes, and Paavo expects the geometry vintage classification', () => {
  assert.deepEqual(
    CATALOGUE.acknowledged.map((a) => `${a.table} ${a.code}`),
    ['13mu 42720', '15is 02290', '15fa 02290', '15fa 00800'],
  );
  const paavo = CATALOGUE.tables.find((t) => t.id === '12ey');
  const prices = CATALOGUE.tables.find((t) => t.id === '13mu');
  assert.ok(paavo?.kind !== 'zone' && prices?.kind !== 'zone' && paavo && prices);
  assert.equal(expectedPostalVariable(paavo, 2026), 'postinumeroalue_4_20260101');
  assert.equal(expectedPostalVariable(prices, 2026), 'postinumeroalue_4_20220101');
  assert.deepEqual(paavo.exclude, ['SSS']);
});

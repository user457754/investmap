import assert from 'node:assert/strict';
import { test } from 'node:test';

import { CATALOGUE, expectedPostalVariable, seriesLevel, tableSeries } from './catalogue.ts';

/** The postal code level series. */
const POSTAL = CATALOGUE.series.filter((s) => seriesLevel(s) === 'pno');
const yearly = POSTAL.slice(0, 41);

test('Postal-code-level v1 series: 41 series from 13mu and the four Paavo tables', () => {
  const perTable = Object.fromEntries(
    ['13mu', '12ey', '12f1', '12f2', '12f4'].map((t) => [
      t,
      POSTAL.filter((s) => s.table === t).length,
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
    POSTAL.filter((s) => s.id.startsWith('price_m2-')).map((s) => s.id),
    ['price_m2-studio', 'price_m2-flat2', 'price_m2-flat3', 'price_m2-row'],
  );
});

test('series ids are unique per level and file-safe, every series has a known table and sane ranges', () => {
  for (const level of ['pno', 'kunta'] as const) {
    const ids = CATALOGUE.series.filter((s) => seriesLevel(s) === level).map((s) => s.id);
    assert.equal(new Set(ids).size, ids.length, level);
  }
  const tables = new Set(CATALOGUE.tables.map((t) => t.id));
  for (const s of CATALOGUE.series) {
    assert.match(s.id, /^[a-z0-9_]+(-[a-z0-9]+)?(-region)?$/);
    assert.ok(tables.has(s.table), s.id);
    assert.ok(s.bounds[0] <= s.bounds[1] && s.coverage[0] <= s.coverage[1], s.id);
  }
});

test('Quarterly zone series: 21 zone and 21 region context series, 83 in all', () => {
  assert.equal(POSTAL.length, 83);
  const zone = POSTAL.slice(41, 62);
  const context = POSTAL.slice(62);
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
  const tables = Object.fromEntries(
    CATALOGUE.tables.filter((t) => t.kind !== 'municipality').map((t) => [t.id, t]),
  );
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
  const s = POSTAL.find((c) => c.id === 'price_m2_q-flat2');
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
  const rent = POSTAL.find((c) => c.id === 'rent_m2-all');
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
  const postal = (t: typeof paavo) => t?.kind !== 'zone' && t?.kind !== 'municipality';
  assert.ok(paavo && prices && postal(paavo) && postal(prices));
  assert.equal(expectedPostalVariable(paavo, 2026), 'postinumeroalue_4_20260101');
  assert.equal(expectedPostalVariable(prices, 2026), 'postinumeroalue_4_20220101');
  assert.deepEqual(paavo.exclude, ['SSS']);
});

const KUNTA = CATALOGUE.series.filter((s) => seriesLevel(s) === 'kunta');
const kuntaTable = (id: string) => {
  const t = CATALOGUE.tables.find((x) => x.id === id && x.kind === 'municipality');
  assert.ok(t?.kind === 'municipality', id);
  return t;
};

test('Kunta-level series: prices, rents, income, the key figures and crimes', () => {
  assert.deepEqual(
    KUNTA.map((s) => `${s.table} ${s.id}`),
    [
      '13mx price_m2-flats',
      '13mx price_m2-row',
      '13mx price_m2-all',
      '15is price_m2_q-flats',
      '15is price_m2_q-row',
      '15is price_m2_q-all',
      '15fa rent_m2-all',
      '15fa rent_m2-studio',
      '15fa rent_m2-flat2',
      '15fa rent_m2-flat3',
      '14ww income_median',
      '142h population',
      '142h pop_change',
      '142h net_migration',
      '142h employment_rate',
      '13ex crimes',
      '14wx pop_projection_change',
    ],
  );
  assert.ok(KUNTA.every((s) => s.coverage[1] <= 308 && s.by === undefined));
});

test('Yearly price of Kerrostalot: 13mx Talotyyppi 3, without room counts', () => {
  const ids = (prefix: string) =>
    KUNTA.filter((s) => s.id.startsWith(prefix)).map((s) => [s.id, s.select]);
  assert.deepEqual(ids('price_m2-'), [
    ['price_m2-flats', { talotyyppi_5_20111209: '3', contentscode: 'keskihinta_aritm_nw' }],
    ['price_m2-row', { talotyyppi_5_20111209: '1', contentscode: 'keskihinta_aritm_nw' }],
    ['price_m2-all', { talotyyppi_5_20111209: '0', contentscode: 'keskihinta_aritm_nw' }],
  ]);
  for (const [, select] of ids('price_m2_q-')) {
    assert.equal((select as Record<string, string>).huoneluku_1_20111212, '00');
  }
});

test('Crimes are Criminal Code offences only, and the key figures use their item codes', () => {
  const select = (id: string) => KUNTA.find((s) => s.id === id)?.select;
  assert.deepEqual(select('crimes'), {
    rikokset_74_20211209: '101T504X406',
    contentscode: 'rikokset_lkm',
  });
  assert.deepEqual(
    ['population', 'pop_change', 'net_migration', 'employment_rate'].map(
      (id) => select(id)?.contentscode,
    ),
    ['M411', 'M476', 'M297', 'M536'],
  );
  assert.deepEqual(select('income_median'), { contentscode: 'hkturaha18_med' });
});

test('Municipality tables: area variables and codes; Espoo-Kauniainen fills Kauniainen too', () => {
  const codes = (id: string) => {
    const t = kuntaTable(id);
    return [t.freq, t.areaVariable, String(t.municipalityCode), t.alsoFor];
  };
  assert.deepEqual(codes('13mx'), ['year', 'kunta_1_20150101', '/^(\\d{3})$/', undefined]);
  assert.deepEqual(codes('142h'), ['year', 'alue_23_20260101', '/^KU(\\d{3})$/', undefined]);
  assert.deepEqual(codes('13ex'), ['year', 'alue_23_20230101', '/^KU(\\d{3})$/', undefined]);
  assert.deepEqual(codes('15is'), [
    'quarter',
    'alue_43_20260625',
    '/^(\\d{3})$/',
    { '049': ['235'] },
  ]);
  assert.deepEqual(codes('15fa')[3], { '049': ['235'] });
  assert.deepEqual(codes('14wx'), ['year', 'alue_23_20240101', '/^KU(\\d{3})$/', undefined]);
  assert.deepEqual(kuntaTable('14wx').merged, { '588': '507' });
  // "Ulkomaat" (200) is a plain code in 13ex, whose municipalities are KU codes.
  assert.equal(kuntaTable('13ex').municipalityCode.test('200'), false);
});

test('each table spec selects only the series of its level', () => {
  const zone15is = CATALOGUE.tables.find((t) => t.id === '15is' && t.kind === 'zone');
  assert.ok(zone15is);
  assert.ok(tableSeries(CATALOGUE, zone15is).every((s) => seriesLevel(s) === 'pno'));
  assert.deepEqual(
    tableSeries(CATALOGUE, kuntaTable('15is')).map((s) => s.id),
    ['price_m2_q-flats', 'price_m2_q-row', 'price_m2_q-all'],
  );
});

test('Projected population change: both sexes and all ages, base year + 16, −60 to +60 %', () => {
  const spec = KUNTA.find((s) => s.id === 'pop_projection_change');
  assert.deepEqual(spec, {
    id: 'pop_projection_change',
    level: 'kunta',
    unit: '%',
    table: '14wx',
    select: {
      sukupuoli_9_20180101: 'SSS',
      ikaryhma_10_20180101: 'SSS',
      contentscode: 'vaesto_e24',
    },
    bounds: [-60, 60],
    coverage: [300, 308],
    change: { years: 16 },
  });
});

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import type { AreaIndex } from '../core/area-index.ts';
import { STATE_COARSE, STATE_OK, STATE_SUPPRESSED } from '../core/classify.ts';
import { filterRows, sortRows, tableRows, type TableRow } from './rows.ts';

const INDEX: AreaIndex = {
  vintage: 2026,
  codes: ['00100', '00200', '40100', '40320', '90100', '99999'],
  names: [
    'Helsinki Keskusta',
    'Lauttasaari',
    'Keskusta',
    'Ylä-Kuokkala',
    'Oulu Keskus',
    'Äänekoski',
  ],
  municipalities: ['Helsinki', 'Helsinki', 'Jyväskylä', 'Jyväskylä', 'Oulu', 'Zeta'],
};

const OK = STATE_OK;
const SUP = STATE_SUPPRESSED;
const MISSING = 3;

const VALUES = {
  v: [7000, null, 2140, 2140, 1800, null],
  s: [OK, SUP, OK, OK, OK, MISSING],
};
const TRANSACTIONS = {
  v: [120, 8, 40, 12, 30, null],
  s: [OK, OK, OK, OK, OK, MISSING],
};

const codes = (rows: TableRow[]) => rows.map((r) => r.code);

describe('table rows', () => {
  test('one row per area with code, name, municipality and the value text', () => {
    const rows = tableRows({ index: INDEX, unit: 'EUR/m2', values: VALUES });
    assert.deepEqual(codes(rows), INDEX.codes);
    const first = rows[0];
    assert.equal(first?.name, 'Helsinki Keskusta');
    assert.equal(first?.municipality, 'Helsinki');
    assert.equal(first?.text, '7 000 €/m²');
    assert.equal(first?.value, 7000);
    assert.equal(first?.rank, 0);
    assert.equal(first?.transactions, undefined);
  });

  test('a suppressed price reads "Ei julkaistu", a missing one "Ei tietoa", both rank last', () => {
    const rows = tableRows({ index: INDEX, unit: 'EUR/m2', values: VALUES });
    assert.equal(rows[1]?.text, 'Ei julkaistu');
    assert.equal(rows[1]?.rank, 1);
    assert.equal(rows[1]?.value, null);
    assert.equal(rows[5]?.text, 'Ei tietoa');
    assert.equal(rows[5]?.rank, 1);
  });

  test('a price that is not published shows the transactions count beside it', () => {
    const rows = tableRows({
      index: INDEX,
      unit: 'EUR/m2',
      values: VALUES,
      transactions: TRANSACTIONS,
    });
    assert.equal(rows[1]?.text, 'Ei julkaistu');
    assert.deepEqual(rows[1]?.transactions, { value: 8, rank: 0, text: '8 kpl' });
    assert.equal(rows[5]?.transactions?.text, 'Ei tietoa');
  });

  test('quarterly rows name their price area and mark the area value and a preliminary period', () => {
    const zones = {
      areas: [{ id: 'jkl1', name: 'Jyväskylä 1' }],
      z: [-1, -1, 0, 0, -1, -1],
    };
    const values = { v: [null, null, 2500, 2500, null, null], s: [3, 3, OK, STATE_COARSE, 3, 3] };
    const rows = tableRows({
      index: INDEX,
      unit: 'EUR/m2',
      values,
      zones,
      zoneKind: 'price',
      preliminary: true,
      transactions: { v: [null, null, 50, 50, null, null], s: [3, 3, OK, OK, 3, 3] },
    });
    assert.equal(rows[2]?.zoneName, 'Jyväskylä 1');
    assert.equal(rows[2]?.text, '2 500 €/m² (alueen arvo, ennakkotieto)');
    assert.equal(rows[3]?.rank, 0);
    assert.equal(rows[2]?.transactions?.text, '50 kpl');
    assert.equal(rows[0]?.zoneName, null);
    assert.equal(rows[0]?.text, 'Ei hinta-alueella');
    assert.equal(rows[0]?.rank, 1);
    assert.equal(rows[0]?.transactions?.text, 'Ei hinta-alueella');
  });

  test('an area outside every rent area says so', () => {
    const rows = tableRows({
      index: INDEX,
      unit: 'EUR/m2',
      values: VALUES,
      zones: { areas: [], z: INDEX.codes.map(() => -1) },
      zoneKind: 'rent',
    });
    assert.equal(rows[0]?.text, 'Ei vuokra-alueella');
  });
});

describe('sorting', () => {
  const rows = tableRows({
    index: INDEX,
    unit: 'EUR/m2',
    values: VALUES,
    transactions: TRANSACTIONS,
  });

  test('by value ascending and descending, rows without a value last both ways', () => {
    assert.deepEqual(codes(sortRows(rows, 'value', 'ascending')), [
      '90100',
      '40100',
      '40320',
      '00100',
      '00200',
      '99999',
    ]);
    assert.deepEqual(codes(sortRows(rows, 'value', 'descending')), [
      '00100',
      '40100',
      '40320',
      '90100',
      '00200',
      '99999',
    ]);
  });

  test('equal values keep postal code order in either direction', () => {
    const asc = codes(sortRows(rows, 'value', 'ascending'));
    const desc = codes(sortRows(rows, 'value', 'descending'));
    assert.ok(asc.indexOf('40100') < asc.indexOf('40320'));
    assert.ok(desc.indexOf('40100') < desc.indexOf('40320'));
    // Missing rows too: postal code order.
    assert.deepEqual(desc.slice(-2), ['00200', '99999']);
  });

  test('names sort in Finnish order: Ä and Ö after Z', () => {
    const names = sortRows(rows, 'name', 'ascending').map((r) => r.name);
    assert.deepEqual(names, [
      'Helsinki Keskusta',
      'Keskusta',
      'Lauttasaari',
      'Oulu Keskus',
      'Ylä-Kuokkala',
      'Äänekoski',
    ]);
    const municipalities = sortRows(rows, 'municipality', 'ascending').map((r) => r.municipality);
    assert.deepEqual(municipalities, [
      'Helsinki',
      'Helsinki',
      'Jyväskylä',
      'Jyväskylä',
      'Oulu',
      'Zeta',
    ]);
  });

  test('by postal code descending, and by transactions', () => {
    assert.deepEqual(codes(sortRows(rows, 'code', 'descending')), [...INDEX.codes].reverse());
    assert.deepEqual(codes(sortRows(rows, 'transactions', 'descending')), [
      '00100',
      '40100',
      '90100',
      '40320',
      '00200',
      '99999',
    ]);
  });

  test('sorting returns a copy', () => {
    sortRows(rows, 'value', 'descending');
    assert.deepEqual(codes(rows), INDEX.codes);
  });
});

describe('filtering', () => {
  const rows = tableRows({ index: INDEX, unit: 'EUR/m2', values: VALUES });

  test('by the start of the postal code', () => {
    assert.deepEqual(codes(filterRows(rows, '40')), ['40100', '40320']);
    assert.deepEqual(codes(filterRows(rows, '0100')), []);
  });

  test('by a folded area or municipality name, anywhere in it', () => {
    assert.deepEqual(codes(filterRows(rows, 'jyvaskyla')), ['40100', '40320']);
    assert.deepEqual(codes(filterRows(rows, '  KESKUS ')), ['00100', '40100', '90100']);
    assert.deepEqual(codes(filterRows(rows, 'aanekoski')), ['99999']);
    assert.deepEqual(codes(filterRows(rows, 'ylä-kuokkala')), ['40320']);
  });

  test('an empty query keeps every row; no match gives none', () => {
    assert.equal(filterRows(rows, '   ').length, rows.length);
    assert.deepEqual(filterRows(rows, 'zzzz'), []);
  });

  test('filtering keeps the order it is given', () => {
    const sorted = sortRows(rows, 'value', 'descending');
    assert.deepEqual(codes(filterRows(sorted, 'helsinki')), ['00100', '00200']);
  });
});

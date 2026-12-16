import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { CellState } from '../px/parse-px.ts';
import { selectSeries } from './select.ts';
import {
  AREAS,
  entry,
  fixturePx,
  PAAVO_TABLE,
  PRICE_TABLE,
  selectFixtures,
  TEST_CATALOGUE,
  ZONE_SPECS,
  ZONE_TABLE,
} from './test-fixtures.ts';

const priceSpecs = TEST_CATALOGUE.series.filter((s) => s.table === '13mu');
const paavoSpecs = TEST_CATALOGUE.series.filter((s) => s.table === '12ey');
const byId = (id: string) => {
  const s = selectFixtures().series.find((x) => x.id === id);
  assert.ok(s, id);
  return s;
};

describe('selection', () => {
  test('values land at their area and period', () => {
    const s = byId('price_m2-studio');
    assert.deepEqual(s.periods, ['2023', '2024', '2025']);
    assert.deepEqual(entry(s, AREAS, '00100', '2023'), { value: 5000, state: CellState.ok });
    assert.deepEqual(entry(s, AREAS, '00100', '2025'), { value: 5200, state: CellState.ok });
    assert.equal(entry(byId('transactions-studio'), AREAS, '00120', '2024').value, 3);
    assert.equal(entry(byId('household_size'), AREAS, '00130', '2024').value, 2);
    assert.equal(entry(byId('household_size'), AREAS, '00100', '2023').value, 1.6);
  });

  test('Suppressed source cell: state suppressed, no value', () => {
    const e = entry(byId('price_m2-studio'), AREAS, '00120', '2025');
    assert.equal(e.state, CellState.suppressed);
    assert.ok(Number.isNaN(e.value));
  });

  test('Zero is a value: 0 inhabitants is ok with the value 0', () => {
    assert.deepEqual(entry(byId('population'), AREAS, '00120', '2024'), {
      value: 0,
      state: CellState.ok,
    });
  });

  test('Area without prices: every period of every 13mu series is missing', () => {
    for (const id of ['price_m2-studio', 'price_m2-flat2', 'transactions-studio']) {
      for (const p of ['2023', '2024', '2025']) {
        const e = entry(byId(id), AREAS, '00140', p);
        assert.equal(e.state, CellState.missing, `${id} ${p}`);
        assert.ok(Number.isNaN(e.value));
      }
    }
  });

  test('codes outside the areas are collected with their latest ok period', () => {
    const sel = selectSeries(fixturePx('prices-sample.px'), PRICE_TABLE, priceSpecs, AREAS);
    assert.deepEqual(sel.unmapped, [{ code: '99999', latestOk: '2025', okInLatest: true }]);
    assert.equal(sel.areaVariable, 'postinumeroalue_4_20220101');
    const paavo = selectSeries(fixturePx('paavo-sample.px'), PAAVO_TABLE, paavoSpecs, AREAS);
    assert.deepEqual(paavo.unmapped, [], 'SSS is excluded, not unmapped');
  });
});

describe('source structure', () => {
  test('Removed source variable: the error names the table and the code', () => {
    const specs = [{ ...paavoSpecs[0]!, id: 'income_median', select: { contentscode: 'hr_mtu' } }];
    assert.throws(
      () => selectSeries(fixturePx('paavo-sample.px'), PAAVO_TABLE, specs, AREAS),
      /^Error: 12ey: income_median: dimension Tiedot \(contentscode\) has no code hr_mtu$/,
    );
  });

  test('Preliminary period in a yearly table: the error names the table and the period', () => {
    const px = fixturePx('prices-sample.px', (t) => t.replaceAll('"2025"', '"2025*"'));
    assert.throws(
      () => selectSeries(px, PRICE_TABLE, priceSpecs, AREAS),
      /^Error: 13mu: period code "2025\*" is not a plain year$/,
    );
  });

  test('a postal code dimension with another variable code is rejected and named', () => {
    const px = fixturePx('prices-sample.px', (t) =>
      t.replace('postinumeroalue_4_20220101', 'kunta_4_20220101'),
    );
    assert.throws(
      () => selectSeries(px, PRICE_TABLE, priceSpecs, AREAS),
      /^Error: 13mu: expected one postal code dimension .*Postinumero \(kunta_4_20220101\)/,
    );
  });

  test('a dimension the catalogue does not fix is rejected', () => {
    const specs = [{ ...priceSpecs[0]!, select: { contentscode: 'keskihinta_aritm_nw' } }];
    assert.throws(
      () => selectSeries(fixturePx('prices-sample.px'), PRICE_TABLE, specs, AREAS),
      /13mu: price_m2-studio: dimension Talotyyppi \(talotyyppi_6_20131021\) is not fixed/,
    );
  });

  test('a selected variable code the table lacks is rejected', () => {
    const specs = [{ ...paavoSpecs[0]!, select: { contentscode: 'he_vakiy', alue: 'x' } }];
    assert.throws(
      () => selectSeries(fixturePx('paavo-sample.px'), PAAVO_TABLE, specs, AREAS),
      /12ey: population: no dimension with variable code alue/,
    );
  });
});

describe('zone tables', () => {
  const zone = (edit?: (t: string) => string) =>
    selectSeries(fixturePx('zone-sample.px', edit), ZONE_TABLE, ZONE_SPECS, AREAS);

  test('the area dimension is kept as source codes, with labels', () => {
    const sel = zone();
    assert.equal(sel.areaVariable, 'alue_43_20260625');
    assert.deepEqual(sel.codes, ['SSS', 'MK01', '091', '091-1', '091-2', '684']);
    assert.equal(sel.labels[4], 'Helsinki 2');
    assert.deepEqual(sel.unmapped, []);
    const s = sel.series[1]!;
    assert.equal(s.id, 'price_m2_q-flat2');
    assert.equal(s.freq, 'quarter');
    // Indexed by source area: 6 codes per period.
    assert.equal(s.values.length, 3 * 6);
    assert.equal(s.values[2 * 6 + 4], 6120);
    const studio = sel.series[0]!;
    assert.equal(studio.states[1 * 6 + 4], CellState.suppressed);
    assert.equal(studio.states[2 * 6 + 5], CellState.missing);
  });

  test('Preliminary quarter: plain period codes, the starred ones listed as preliminary', () => {
    const sel = zone((t) =>
      t.replace('"2026Q1","2026Q2","2026Q3*";', '"2026Q1","2026Q2*","2026Q3*";'),
    );
    assert.deepEqual(sel.series[0]?.periods, ['2026Q1', '2026Q2', '2026Q3']);
    assert.deepEqual(sel.preliminary, ['2026Q2', '2026Q3']);
    assert.deepEqual(sel.series[0]?.preliminary, ['2026Q2', '2026Q3']);
  });

  test('a quarterly table without preliminary labels lists none', () => {
    const sel = zone((t) => t.replace('"2026Q3*";', '"2026Q3";'));
    assert.deepEqual(sel.preliminary, []);
    assert.equal(sel.series[0]?.preliminary, undefined);
  });

  test('Monthly period in a quarterly table: the error names the table and the period', () => {
    assert.throws(
      () => zone((t) => t.replaceAll('"2026Q1"', '"2026M01"')),
      /^Error: 15is: period code "2026M01" is not a quarter \(YYYYQn\)$/,
    );
  });

  test('a star that is not a preliminary marker is rejected', () => {
    assert.throws(
      () => zone((t) => t.replace('"2026Q3*";', '"2026Q4*";')),
      /^Error: 15is: period label "2026Q4\*" of code "2026Q3" is not a preliminary marker$/,
    );
  });

  test('Preliminary period in a yearly table: a starred label still fails', () => {
    const px = fixturePx('prices-sample.px', (t) =>
      t.replace('VALUES("Vuosi")="2023","2024","2025";', 'VALUES("Vuosi")="2023","2024","2025*";'),
    );
    assert.throws(
      () => selectSeries(px, PRICE_TABLE, priceSpecs, AREAS),
      /^Error: 13mu: period "2025\*" is not a plain year$/,
    );
  });

  test('New classification: the error names the table, the expected and the found code', () => {
    assert.throws(
      () => zone((t) => t.replace('="alue_43_20260625"', '="alue_43_20270101"')),
      /^Error: 15is: area dimension Alue \(alue_43_20270101\) uses another classification than the catalogue's alue_43_20260625$/,
    );
  });
});

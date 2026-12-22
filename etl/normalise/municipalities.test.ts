import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'node:test';

import { parsePostalCode } from '../../src/core/postal-code.ts';
import { parseAreasCsv } from '../geometry/areas-csv.ts';
import type { AreaRecord } from '../geometry/validate.ts';
import { CellState } from '../px/parse-px.ts';
import {
  CATALOGUE,
  KU_CODE,
  KUNTA_CODE,
  type MunicipalityTableSpec,
  type SeriesSpec,
} from './catalogue.ts';
import {
  joinMunicipalities,
  municipalityJoinLines,
  municipalityList,
  type Municipality,
} from './municipalities.ts';
import { selectSeries } from './select.ts';
import { entry, fixturePx } from './test-fixtures.ts';

const record = (code: string, municipalityCode: string, municipalityFi: string): AreaRecord => ({
  code: parsePostalCode(code),
  nameFi: code,
  nameSv: code,
  municipalityCode,
  municipalityFi,
});

/** The test municipalities: Maarianhamina is not in the price sample, like Åland in 13mx. */
const LIST: Municipality[] = [
  { code: '091', name: 'Helsinki' },
  { code: '179', name: 'Jyväskylä' },
  { code: '478', name: 'Maarianhamina - Mariehamn' },
  { code: '507', name: 'Mäntyharju' },
];
const CODES = LIST.map((m) => m.code);

const PRICES: MunicipalityTableSpec = {
  id: '13mx',
  kind: 'municipality',
  freq: 'year',
  areaVariable: 'kunta_1_20150101',
  municipalityCode: KUNTA_CODE,
};
const PRICE_SPEC: SeriesSpec = {
  id: 'price_m2-flats',
  unit: 'EUR/m2',
  table: '13mx',
  select: { talotyyppi_5_20111209: '3', contentscode: 'keskihinta_aritm_nw' },
  bounds: [100, 20_000],
  coverage: [2, 4],
};
const KEY_FIGURES: MunicipalityTableSpec = {
  id: '142h',
  kind: 'municipality',
  freq: 'year',
  areaVariable: 'alue_23_20260101',
  municipalityCode: KU_CODE,
};
const POPULATION_SPEC: SeriesSpec = {
  id: 'population',
  unit: 'persons',
  table: '142h',
  select: { contentscode: 'M411' },
  bounds: [0, 1_000_000],
  coverage: [4, 4],
};

const selectPrices = (edit?: (text: string) => string) =>
  selectSeries(fixturePx('kunta-sample.px', edit), PRICES, [PRICE_SPEC], CODES);

describe('municipality list', () => {
  test('distinct municipality codes in code order, with their Finnish names', () => {
    const list = municipalityList([
      record('00100', '091', 'Helsinki'),
      record('00120', '091', 'Helsinki'),
      record('22100', '478', 'Maarianhamina - Mariehamn'),
      record('40100', '179', 'Jyväskylä'),
    ]);
    assert.deepEqual(list, [
      { code: '091', name: 'Helsinki' },
      { code: '179', name: 'Jyväskylä' },
      { code: '478', name: 'Maarianhamina - Mariehamn' },
    ]);
  });

  test('one municipality with two names fails and names both', () => {
    assert.throws(
      () => municipalityList([record('00100', '091', 'Helsinki'), record('00120', '091', 'Hki')]),
      /municipality 091 is named both "Helsinki" and "Hki"/,
    );
  });

  test('2026 list: one entry per distinct municipality code in data/areas.csv, 179 is Jyväskylä', () => {
    const text = readFileSync(join(import.meta.dirname, '../../data/areas.csv'), 'utf8');
    const records = parseAreasCsv(text);
    const list = municipalityList(records);
    assert.equal(list.length, new Set(records.map((r) => r.municipalityCode)).size);
    assert.equal(list.length, 308);
    assert.equal(list.find((m) => m.code === '179')?.name, 'Jyväskylä');
    assert.ok(list.every((m, i) => i === 0 || (list[i - 1]?.code ?? '') < m.code));
  });
});

describe('municipality tables', () => {
  test('values land at their municipality and year', () => {
    const [s] = selectPrices().series;
    assert.ok(s);
    assert.deepEqual(s.periods, ['2019', '2024', '2025']);
    assert.deepEqual(entry(s, CODES, '091', '2025'), { value: 5400, state: CellState.ok });
    assert.deepEqual(entry(s, CODES, '179', '2019'), { value: 2500, state: CellState.ok });
    assert.equal(entry(s, CODES, '507', '2024').state, CellState.suppressed);
  });

  test('Åland not covered: no value in any year, counts against coverage, and is reported', () => {
    const selection = selectPrices();
    const [s] = selection.series;
    assert.ok(s);
    for (const p of s.periods) assert.equal(entry(s, CODES, '478', p).state, CellState.missing);
    const latest = s.periods.length - 1;
    const withValue = CODES.filter((_, i) => s.states[latest * CODES.length + i] === CellState.ok);
    assert.deepEqual(withValue, ['091', '179', '507']);
    const { report } = joinMunicipalities(selection, PRICES, LIST);
    assert.deepEqual(report.uncovered, [{ code: '478', name: 'Maarianhamina - Mariehamn' }]);
  });

  test('Merged municipalities with only earlier values: left out, reported, the run continues', () => {
    const selection = selectPrices();
    const { problems, report } = joinMunicipalities(selection, PRICES, LIST);
    assert.deepEqual(problems, []);
    assert.deepEqual(report.unmapped, [
      { code: '099', name: 'Honkajoki', latestOk: '2019' },
      { code: '588', name: 'Pertunmaa', latestOk: '2024' },
    ]);
    assert.deepEqual(municipalityJoinLines([report]), [
      'Not a current municipality: 13mx 099 Honkajoki, latest data 2019',
      'Not a current municipality: 13mx 588 Pertunmaa, latest data 2024',
      'Municipalities without data in 13mx: 1: 478 Maarianhamina - Mariehamn',
    ]);
  });

  test('Merged municipality with a value in the latest year: fails and names the code and the table', () => {
    const selection = selectPrices((t) => t.replace('900 "." "."', '900 "." 950'));
    const { problems } = joinMunicipalities(selection, PRICES, LIST);
    assert.deepEqual(problems, [
      '13mx: code 099 (Honkajoki) is not a municipality of the geometry but has data in 2025',
    ]);
  });

  test('the whole country, regions, "Ulkomaat" and unknown are left out, not reported', () => {
    const selection = selectSeries(
      fixturePx('key-figures-sample.px'),
      KEY_FIGURES,
      [POPULATION_SPEC],
      CODES,
    );
    const { problems, report } = joinMunicipalities(selection, KEY_FIGURES, LIST);
    assert.deepEqual(problems, []);
    assert.deepEqual(report, { table: '142h', unmapped: [], uncovered: [] });
    const [s] = selection.series;
    assert.ok(s);
    assert.deepEqual(entry(s, CODES, '091', '2025'), { value: 684018, state: CellState.ok });
    assert.deepEqual(entry(s, CODES, '507', '2024'), { value: 5600, state: CellState.ok });
  });

  test('a municipality dimension with another area division fails and names it', () => {
    assert.throws(
      () =>
        selectSeries(
          fixturePx('key-figures-sample.px'),
          { ...KEY_FIGURES, areaVariable: 'alue_23_20250101' },
          [POPULATION_SPEC],
          CODES,
        ),
      /142h: expected one municipality dimension with the variable code alue_23_20250101, found 0/,
    );
  });

  test('Espoo-Kauniainen: the one published figure fills both, and both count as covered', () => {
    // The zone sample's Rauma (684) stands in for Espoo-Kauniainen (049).
    const px = fixturePx('zone-sample.px', (t) => t.replace('"091-2","684"', '"091-2","049"'));
    const list: Municipality[] = [
      { code: '049', name: 'Espoo' },
      { code: '091', name: 'Helsinki' },
      { code: '235', name: 'Kauniainen' },
    ];
    const codes = list.map((m) => m.code);
    const table: MunicipalityTableSpec = {
      id: '15is',
      kind: 'municipality',
      freq: 'quarter',
      areaVariable: 'alue_43_20260625',
      municipalityCode: KUNTA_CODE,
      alsoFor: { '049': ['235'] },
    };
    const spec: SeriesSpec = {
      id: 'price_m2_q-flats',
      level: 'kunta',
      unit: 'EUR/m2',
      table: '15is',
      select: {
        talotyyppi_5_20111209: '3',
        huoneluku_1_20111212: '01',
        contentscode: 'ashivq_keskineliohinta',
      },
      bounds: [300, 20_000],
      coverage: [3, 3],
    };
    const selection = selectSeries(px, table, [spec], codes);
    const [s] = selection.series;
    assert.ok(s);
    assert.equal(s.freq, 'quarter');
    for (const p of s.periods) {
      assert.deepEqual(entry(s, codes, '235', p), entry(s, codes, '049', p), p);
    }
    assert.deepEqual(entry(s, codes, '049', '2026Q1'), { value: 2000, state: CellState.ok });
    assert.equal(entry(s, codes, '049', '2026Q3').state, CellState.missing);
    // Price areas (091-1, 091-2), the whole country and regions are not municipalities.
    assert.deepEqual(entry(s, codes, '091', '2026Q1'), { value: 6500, state: CellState.ok });
    const { problems, report } = joinMunicipalities(selection, table, list);
    assert.deepEqual(problems, []);
    assert.deepEqual(report, { table: '15is', unmapped: [], uncovered: [] });
  });

  test('a long uncovered list is shortened in the report', () => {
    const many = Array.from({ length: 25 }, (_, i) => ({
      code: String(i).padStart(3, '0'),
      name: `K${i}`,
    }));
    const [line] = municipalityJoinLines([{ table: 't', unmapped: [], uncovered: many }]);
    assert.match(
      line ?? '',
      /^Municipalities without data in t: 25: 000 K0, .* 019 K19 … \(5 more\)$/,
    );
  });
});

describe('projected population change (14wx)', () => {
  const table = CATALOGUE.tables.find((t) => t.id === '14wx');
  const spec = CATALOGUE.series.find((s) => s.id === 'pop_projection_change');
  assert.ok(table?.kind === 'municipality' && spec);
  const select = (edit?: (text: string) => string) =>
    selectSeries(fixturePx('projection-sample.px', edit), table, [spec], CODES);
  const value = (sel: ReturnType<typeof select>, code: string) => {
    const s = sel.series[0]!;
    const i = CODES.indexOf(code);
    return [s.values[i], s.states[i]];
  };

  test('20 000 residents in 2024 and 21 500 in 2040: 7.5 %, with the one period 2040', () => {
    // Jyväskylä's recorded 2024, 2025 and 2040 rows.
    const sel = select((t) => t.replace('149379\n150839\n164242', '20000\n20500\n21500'));
    assert.deepEqual(sel.series[0]?.periods, ['2040']);
    assert.deepEqual(value(sel, '179'), [7.5, CellState.ok]);
  });

  test('recorded figures: Helsinki 686 694 -> 810 580 is +18.0 %, Maarianhamina -3.4 %', () => {
    const sel = select();
    assert.deepEqual(value(sel, '091'), [18, CellState.ok]);
    assert.deepEqual(value(sel, '478'), [-3.4, CellState.ok]);
  });

  test('Pertunmaa (588) is added to Mäntyharju (507) before the change, and reported', () => {
    const sel = select();
    // (4 630 + 1 353) ÷ (5 451 + 1 547) × 100 − 100 = −14.5; Mäntyharju alone would be −15.1.
    assert.deepEqual(value(sel, '507'), [-14.5, CellState.ok]);
    const joined = joinMunicipalities(sel, table, LIST);
    assert.deepEqual(joined.problems, []);
    assert.deepEqual(joined.report.unmapped, []);
    assert.deepEqual(joined.report.uncovered, []);
    assert.deepEqual(municipalityJoinLines([joined.report]), [
      'Merged into a current municipality: 14wx 588 Pertunmaa into 507',
    ]);
  });

  test('a merged municipality without a value leaves the sum without a value', () => {
    const sel = select((t) => t.replace('1547\n', '".."\n'));
    assert.deepEqual(value(sel, '507'), [NaN, CellState.missing]);
  });

  test('a code neither in the list nor in the merger map fails the run and names the code', () => {
    const sel = select((t) => t.replace('"KU588"', '"KU999"'));
    const joined = joinMunicipalities(sel, table, LIST);
    assert.equal(joined.problems.length, 1);
    assert.match(joined.problems[0] ?? '', /^14wx: code KU999 .*merger map/);
  });

  test('a projection without the year 16 years after its first fails and names the year', () => {
    assert.throws(
      () => select((t) => t.replaceAll('"2040"', '"2039"')),
      /14wx: pop_projection_change: no period 2040/,
    );
  });
});

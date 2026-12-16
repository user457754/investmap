// Test helpers: a small catalogue matching the .px fixtures, and their selection.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { parsePx, type PxTable } from '../px/parse-px.ts';
import { VINTAGE, type Catalogue, type TableSpec } from './catalogue.ts';
import { joinSelection, type JoinReport } from './join.ts';
import { selectSeries, type SeriesData } from './select.ts';

/** The test geometry: 00140 has no price row; the price fixture's 99999 is not an area. */
export const AREAS = ['00100', '00120', '00130', '00140'];

export const PRICE_TABLE: TableSpec = {
  id: '13mu',
  postalVariable: 'postinumeroalue_4_20220101',
  coverage: 'partial',
  exclude: [],
};
export const PAAVO_TABLE: TableSpec = {
  id: '12ey',
  postalVariable: VINTAGE,
  coverage: 'exact',
  exclude: ['SSS'],
};

const TYPE = 'talotyyppi_6_20131021';
export const TEST_CATALOGUE: Catalogue = {
  tables: [PRICE_TABLE, PAAVO_TABLE],
  series: [
    {
      id: 'price_m2-studio',
      unit: 'EUR/m2',
      table: '13mu',
      select: { [TYPE]: '1', contentscode: 'keskihinta_aritm_nw' },
      bounds: [100, 20_000],
      coverage: [1, 4],
    },
    {
      id: 'price_m2-flat2',
      unit: 'EUR/m2',
      table: '13mu',
      select: { [TYPE]: '2', contentscode: 'keskihinta_aritm_nw' },
      bounds: [100, 20_000],
      coverage: [3, 4],
    },
    {
      id: 'transactions-studio',
      unit: 'count',
      table: '13mu',
      select: { [TYPE]: '1', contentscode: 'lkm_julk20' },
      bounds: [0, 5_000],
      coverage: [1, 4],
    },
    {
      id: 'population',
      unit: 'persons',
      table: '12ey',
      select: { contentscode: 'he_vakiy' },
      bounds: [0, 100_000],
      coverage: [4, 4],
    },
    {
      id: 'household_size',
      unit: 'persons',
      table: '12ey',
      select: { contentscode: 'te_takk' },
      bounds: [0, 10],
      coverage: [3, 4],
    },
  ],
  acknowledged: [{ table: '13mu', code: '99999', reason: 'test code outside the areas' }],
};

const here = import.meta.dirname;

export function fixtureText(name: 'prices-sample.px' | 'paavo-sample.px'): string {
  return readFileSync(join(here, 'fixtures', name), 'utf8');
}

export function fixturePx(
  name: 'prices-sample.px' | 'paavo-sample.px',
  edit?: (text: string) => string,
): PxTable {
  const text = fixtureText(name);
  return parsePx(new TextEncoder().encode(edit ? edit(text) : text));
}

/** Select, join and order both fixture tables as the command does. */
export function selectFixtures(
  catalogue: Catalogue = TEST_CATALOGUE,
  areas: readonly string[] = AREAS,
  vintage = 2026,
): { series: SeriesData[]; problems: string[]; reports: JoinReport[] } {
  const tables = [
    [PRICE_TABLE, fixturePx('prices-sample.px')],
    [PAAVO_TABLE, fixturePx('paavo-sample.px')],
  ] as const;
  const all: SeriesData[] = [];
  const problems: string[] = [];
  const reports: JoinReport[] = [];
  for (const [table, px] of tables) {
    const specs = catalogue.series.filter((s) => s.table === table.id);
    const selection = selectSeries(px, table, specs, areas);
    const joined = joinSelection(selection, table, catalogue, areas, vintage);
    all.push(...selection.series);
    problems.push(...joined.problems);
    reports.push(joined.report);
  }
  const series = catalogue.series.flatMap((spec) => all.filter((s) => s.id === spec.id));
  return { series, problems, reports };
}

/** The value and state of one entry, by area code and period. */
export function entry(s: SeriesData, areas: readonly string[], code: string, period: string) {
  const k = s.periods.indexOf(period) * areas.length + areas.indexOf(code);
  return { value: s.values[k], state: s.states[k] };
}

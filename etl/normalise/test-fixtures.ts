// Test helpers: a small catalogue matching the .px fixtures, and their selection.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { parsePx, type PxTable } from '../px/parse-px.ts';
import {
  regionTwin,
  VINTAGE,
  type Catalogue,
  type PostalTableSpec,
  type SeriesSpec,
  type ZoneTableSpec,
} from './catalogue.ts';
import { assignAreas } from './assign.ts';
import { expandZoneSeries } from './expand.ts';
import { joinSelection, type JoinReport } from './join.ts';
import { selectSeries, type SeriesData } from './select.ts';

/** The test geometry: 00140 has no price row; the price fixture's 99999 is not an area. */
export const AREAS = ['00100', '00120', '00130', '00140'];

export const PRICE_TABLE: PostalTableSpec = {
  id: '13mu',
  postalVariable: 'postinumeroalue_4_20220101',
  coverage: 'partial',
  exclude: [],
};
export const PAAVO_TABLE: PostalTableSpec = {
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

/** The 15is-shaped zone fixture: price areas 091-1 and 091-2, city 684, region MK01. */
export const ZONE_TABLE: ZoneTableSpec = {
  id: '15is',
  kind: 'zone',
  freq: 'quarter',
  classification: 'alue_43_20260625',
  zoneCode: /^\d{3}-\d$/,
};

const ROOMS = 'huoneluku_1_20111212';
const zoneSpec = (id: string, rooms: string, contents: string, min: number): SeriesSpec => ({
  id,
  unit: contents === 'ashivq_keskineliohinta' ? 'EUR/m2' : 'count',
  table: '15is',
  select: { talotyyppi_5_20111209: '3', [ROOMS]: rooms, contentscode: contents },
  bounds: contents === 'ashivq_keskineliohinta' ? [300, 20_000] : [0, 100_000],
  coverage: [min, 4],
});

/** Zone series of the fixture; with the four Helsinki test areas all four are assigned. */
export const ZONE_SPECS: readonly SeriesSpec[] = [
  zoneSpec('price_m2_q-studio', '01', 'ashivq_keskineliohinta', 4),
  zoneSpec('price_m2_q-flat2', '02', 'ashivq_keskineliohinta', 4),
];

/** TEST_CATALOGUE plus the zone table, its series and their region twins. */
export const ZONE_CATALOGUE: Catalogue = {
  tables: [...TEST_CATALOGUE.tables, ZONE_TABLE],
  series: [
    ...TEST_CATALOGUE.series,
    ...ZONE_SPECS,
    ...ZONE_SPECS.map((s) => ({ ...regionTwin(s), coverage: [1, 1] as const })),
  ],
  acknowledged: [
    ...TEST_CATALOGUE.acknowledged,
    { table: '15is', code: '02290', reason: 'merged into 02210' },
    { table: '15is', code: '02700', reason: 'outside the test geometry' },
  ],
};

const here = import.meta.dirname;

type Fixture =
  | 'prices-sample.px'
  | 'paavo-sample.px'
  | 'zone-sample.px'
  | 'kunta-sample.px'
  | 'key-figures-sample.px'
  | 'projection-sample.px';

export function fixtureText(name: Fixture): string {
  return readFileSync(join(here, 'fixtures', name), 'utf8');
}

/** A JSON fixture: `classification-sample.json` or `correspondence-sample.json`. */
export function fixtureJson(
  name: 'classification-sample.json' | 'correspondence-sample.json',
): unknown {
  return JSON.parse(readFileSync(join(here, 'fixtures', name), 'utf8'));
}

export function fixturePx(name: Fixture, edit?: (text: string) => string): PxTable {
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

/**
 * The zone fixture's series assigned to the four Helsinki test areas and expanded, in
 * ZONE_CATALOGUE order: the area-indexed series, then their region twins.
 */
export function zoneFixtures(): SeriesData[] {
  const sel = selectSeries(fixturePx('zone-sample.px'), ZONE_TABLE, ZONE_SPECS, AREAS);
  const assignment = assignAreas({
    table: ZONE_TABLE,
    codes: sel.codes,
    labels: sel.labels,
    items: fixtureJson('classification-sample.json'),
    correspondence: fixtureJson('correspondence-sample.json'),
    areas: AREAS.map((code) => ({ code, municipality: '091' })),
    acknowledged: ZONE_CATALOGUE.acknowledged,
  });
  const expanded = sel.series.map((s) => expandZoneSeries(s, sel.codes.length, assignment));
  return [...expanded.map((e) => e.area), ...expanded.map((e) => e.region)];
}

// --- Municipality level ---------------------------------------------------------------------

/** The test municipalities. */
export const MUNICIPALITIES = [
  { code: '091', name: 'Helsinki' },
  { code: '179', name: 'Jyväskylä' },
  { code: '478', name: 'Maarianhamina - Mariehamn' },
];
export const MUNICIPALITY_CODES = MUNICIPALITIES.map((m) => m.code);

/** A municipality series over MUNICIPALITIES, one row per period; null is missing. */
export function municipalSeries(
  id: string,
  rows: (number | null)[][],
  periods = ['2024', '2025'],
): SeriesData {
  const values = rows.flat().map((v) => v ?? NaN);
  return {
    id,
    level: 'kunta',
    unit: 'persons',
    table: '142h',
    periods,
    values: Float64Array.from(values),
    states: Uint8Array.from(values.map((v) => (Number.isNaN(v) ? 3 : 0))),
  };
}

/** Two municipality series: Maarianhamina has no crimes value in the sample. */
export function kuntaFixtures(): SeriesData[] {
  return [
    municipalSeries('population', [
      [674500, 146000, 11800],
      [684018, 148000, 11900],
    ]),
    municipalSeries('crimes', [
      [60000, 9100, null],
      [61000, 9000, null],
    ]),
  ];
}

const kuntaSpec = (id: string, max: number, coverage: readonly [number, number]): SeriesSpec => ({
  id,
  level: 'kunta',
  unit: 'persons',
  table: '142h',
  select: {},
  bounds: [0, max],
  coverage,
});

/** TEST_CATALOGUE with the two municipality series. */
export const KUNTA_CATALOGUE: Catalogue = {
  ...TEST_CATALOGUE,
  series: [
    ...TEST_CATALOGUE.series,
    kuntaSpec('population', 1_000_000, [3, 3]),
    kuntaSpec('crimes', 500_000, [2, 3]),
  ],
};

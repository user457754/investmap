// The statistics series the ETL publishes, and how each one is selected from its source table.

/**
 * `exact`: the table's postal codes (without `exclude`) must equal the current areas.
 * `partial`: codes join the area with the same code; other codes are reported.
 */
export type Coverage = 'exact' | 'partial';

export interface TableSpec {
  id: string;
  /** Expected variable code of the postal code dimension; `vintage` means the geometry's year. */
  postalVariable: string;
  coverage: Coverage;
  /** Postal dimension codes that are not areas, e.g. the whole-country row `SSS`. */
  exclude: readonly string[];
}

export interface SeriesSpec {
  /** File-safe id, e.g. `price_m2-flat2`. */
  id: string;
  unit: string;
  table: string;
  /** Variable code of every non-postal, non-period dimension -> the one code this series uses. */
  select: Readonly<Record<string, string>>;
  /** Allowed range of `ok` values. */
  bounds: readonly [number, number];
  /** Allowed number of `ok` areas in the latest period. */
  coverage: readonly [number, number];
}

/** A source code outside the current areas whose current data is knowingly left out. */
export interface AcknowledgedCode {
  table: string;
  code: string;
  reason: string;
}

export interface Catalogue {
  tables: readonly TableSpec[];
  series: readonly SeriesSpec[];
  acknowledged: readonly AcknowledgedCode[];
}

/** Placeholder in `postalVariable` for the classification of the current geometry vintage. */
export const VINTAGE = 'vintage';

export function expectedPostalVariable(table: TableSpec, vintage: number): string {
  return table.postalVariable === VINTAGE
    ? `postinumeroalue_4_${vintage}0101`
    : table.postalVariable;
}

// --- The v1 postal-code-level catalogue ---------------------------------------------------

const CONTENTS = 'contentscode';
const BUILDING_TYPE = 'talotyyppi_6_20131021';
/** Upper limit of any area count; the geometry has 2,900–3,100 areas. */
const ALL_AREAS = 3100;

const paavoTable = (id: string): TableSpec => ({
  id,
  postalVariable: VINTAGE,
  coverage: 'exact',
  exclude: ['SSS'],
});

const TABLES: readonly TableSpec[] = [
  { id: '13mu', postalVariable: 'postinumeroalue_4_20220101', coverage: 'partial', exclude: [] },
  paavoTable('12ey'),
  paavoTable('12f1'),
  paavoTable('12f2'),
  paavoTable('12f4'),
];

/** Dwelling types of 13mu: id suffix, code, price coverage, transaction coverage. */
const DWELLING_TYPES = [
  ['studio', '1', [230, 600], [500, 1100]],
  ['flat2', '2', [320, 700], [580, 1200]],
  ['flat3', '3', [280, 650], [535, 1150]],
  ['row', '5', [470, 1000], [860, 1700]],
] as const;

const prices: SeriesSpec[] = DWELLING_TYPES.map(([name, code, coverage]) => ({
  id: `price_m2-${name}`,
  unit: 'EUR/m2',
  table: '13mu',
  select: { [BUILDING_TYPE]: code, [CONTENTS]: 'keskihinta_aritm_nw' },
  bounds: [100, 20_000],
  coverage,
}));

const transactions: SeriesSpec[] = DWELLING_TYPES.map(([name, code, , coverage]) => ({
  id: `transactions-${name}`,
  unit: 'count',
  table: '13mu',
  select: { [BUILDING_TYPE]: code, [CONTENTS]: 'lkm_julk20' },
  bounds: [0, 5_000],
  coverage,
}));

function paavo(
  table: string,
  id: string,
  code: string,
  unit: string,
  max: number,
  minCoverage = 2_500,
): SeriesSpec {
  return {
    id,
    unit,
    table,
    select: { [CONTENTS]: code },
    bounds: [0, max],
    coverage: [minCoverage, ALL_AREAS],
  };
}

const AGE_BANDS = [
  '0_2', '3_6', '7_12', '13_15', '16_17', '18_19', '20_24', '25_29', '30_34', '35_39',
  '40_44', '45_49', '50_54', '55_59', '60_64', '65_69', '70_74', '75_79', '80_84',
] as const; // prettier-ignore

const SERIES: readonly SeriesSpec[] = [
  ...prices,
  ...transactions,
  paavo('12ey', 'population', 'he_vakiy', 'persons', 100_000, 2_900),
  ...AGE_BANDS.map((band) => paavo('12ey', `age_${band}`, `he_${band}`, 'persons', 50_000)),
  paavo('12ey', 'age_85_plus', 'he_85_', 'persons', 50_000),
  paavo('12f1', 'income_mean', 'hr_ktu', 'EUR/year', 500_000),
  paavo('12f1', 'income_median', 'hr_mtu', 'EUR/year', 500_000),
  paavo('12f2', 'households', 'te_taly', 'households', 60_000, 2_900),
  paavo('12f2', 'household_size', 'te_takk', 'persons', 10),
  paavo('12f2', 'households_single', 'te_yks', 'households', 60_000),
  paavo('12f2', 'households_children', 'te_laps', 'households', 60_000),
  paavo('12f2', 'households_adults', 'te_aik', 'households', 60_000),
  paavo('12f2', 'households_pensioners', 'te_elak', 'households', 60_000),
  paavo('12f2', 'households_owner', 'te_omis_as', 'households', 60_000),
  paavo('12f2', 'households_rented', 'te_vuok_as', 'households', 60_000),
  paavo('12f4', 'dwellings', 'ra_asunn', 'dwellings', 60_000),
  paavo('12f4', 'dwellings_blocks', 'ra_kt_as', 'dwellings', 60_000),
];

const ACKNOWLEDGED: readonly AcknowledgedCode[] = [
  { table: '13mu', code: '42720', reason: 'merged into 42700 in the 2026 postal code division' },
];

export const CATALOGUE: Catalogue = { tables: TABLES, series: SERIES, acknowledged: ACKNOWLEDGED };

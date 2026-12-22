// The statistics series the ETL publishes, and how each one is selected from its source table.

import { PRICE_AREAS, RENT_AREAS } from '../statfin/classifications.ts';

/**
 * `exact`: the table's postal codes (without `exclude`) must equal the current areas.
 * `partial`: codes join the area with the same code; other codes are reported.
 */
export type Coverage = 'exact' | 'partial';

/** A table published by postal code. */
export interface PostalTableSpec {
  id: string;
  kind?: 'postal';
  freq?: 'year';
  /** Expected variable code of the postal code dimension; `vintage` means the geometry's year. */
  postalVariable: string;
  coverage: Coverage;
  /** Postal dimension codes that are not areas, e.g. the whole-country row `SSS`. */
  exclude: readonly string[];
}

/**
 * A table published for coarse areas (city price areas, cities and regions). Postal code areas
 * get the value of their area through the table's area classification.
 */
export interface ZoneTableSpec {
  id: string;
  kind: 'zone';
  freq: 'quarter';
  /** The pinned classification id, which is also the expected variable code of the area dimension. */
  classification: string;
  /** Codes of the city price areas, e.g. `091-2`. */
  zoneCode: RegExp;
}

/**
 * A table read by municipality: a municipality table, or a zone table's whole-city figures. Its
 * series are the `kunta` level series of the same table id.
 */
export interface MunicipalityTableSpec {
  id: string;
  kind: 'municipality';
  freq: 'year' | 'quarter';
  /** The expected variable code of the municipality dimension, e.g. `kunta_1_20150101`. */
  areaVariable: string;
  /**
   * Matches the table's municipality codes and captures their three digits. Every other code –
   * the whole country, regions, other groupings, "Ulkomaat" – is left out.
   */
  municipalityCode: RegExp;
  /** A code whose figure is published for several municipalities -> the other municipalities. */
  alsoFor?: Readonly<Record<string, readonly string[]>>;
  /**
   * For a table in an older municipality division: a municipality merged away -> the municipality
   * it merged into. Its counts are added to that municipality's. With a merger map, every code
   * outside the municipality list and the map is a problem, with or without data.
   */
  merged?: Readonly<Record<string, string>>;
}

/** Municipality codes of a municipality classification (`kunta_…`), e.g. `091`. */
export const KUNTA_CODE = /^(\d{3})$/;
/** Municipality codes of an area classification (`alue_…`), e.g. `KU091`. */
export const KU_CODE = /^KU(\d{3})$/;

export type TableSpec = PostalTableSpec | ZoneTableSpec | MunicipalityTableSpec;

export function seriesLevel(spec: Pick<SeriesSpec, 'level'>): Level {
  return spec.level ?? 'pno';
}

/** The series a table spec selects: its table's series of the spec's level. */
export function tableSeries(catalogue: Catalogue, table: TableSpec): SeriesSpec[] {
  const level: Level = table.kind === 'municipality' ? 'kunta' : 'pno';
  return catalogue.series.filter((s) => s.table === table.id && seriesLevel(s) === level);
}

/** The area level of a series: postal code areas or municipalities. */
export type Level = 'pno' | 'kunta';

export interface SeriesSpec {
  /** File-safe id, e.g. `price_m2-flat2`; unique within its level. */
  id: string;
  /** Absent: `pno`. */
  level?: Level;
  unit: string;
  table: string;
  /** Variable code of every non-postal, non-period dimension -> the one code this series uses. */
  select: Readonly<Record<string, string>>;
  /** Allowed range of `ok` values. */
  bounds: readonly [number, number];
  /**
   * Allowed number of areas (regions, for context series; municipalities at the `kunta` level)
   * with a value in the latest period.
   */
  coverage: readonly [number, number];
  /** `zone`: a region context series, indexed by region (the `-region` twin of a zone series). */
  by?: 'zone';
  /**
   * The change, in %, from the table's first period to the period `years` later: target ÷ base
   * × 100 − 100, rounded to one decimal. The series has one period, the target.
   */
  change?: { years: number };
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

export function expectedPostalVariable(table: PostalTableSpec, vintage: number): string {
  return table.postalVariable === VINTAGE
    ? `postinumeroalue_4_${vintage}0101`
    : table.postalVariable;
}

// --- The v1 postal-code-level catalogue ---------------------------------------------------

const CONTENTS = 'contentscode';
const BUILDING_TYPE = 'talotyyppi_6_20131021';
/** Upper limit of any area count; the geometry has 2,900–3,100 areas. */
const ALL_AREAS = 3100;

const paavoTable = (id: string): PostalTableSpec => ({
  id,
  kind: 'postal',
  freq: 'year',
  postalVariable: VINTAGE,
  coverage: 'exact',
  exclude: ['SSS'],
});

const TABLES: readonly TableSpec[] = [
  {
    id: '13mu',
    kind: 'postal',
    freq: 'year',
    postalVariable: 'postinumeroalue_4_20220101',
    coverage: 'partial',
    exclude: [],
  },
  paavoTable('12ey'),
  paavoTable('12f1'),
  paavoTable('12f2'),
  paavoTable('12f4'),
  {
    id: '15is',
    kind: 'zone',
    freq: 'quarter',
    classification: PRICE_AREAS,
    zoneCode: /^\d{3}-\d$/,
  },
  { id: '15fa', kind: 'zone', freq: 'quarter', classification: RENT_AREAS, zoneCode: /^\d{3}_\d$/ },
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

// --- Quarterly zone series (15is prices, 15fa rents) ----------------------------------------

/** Regions of mainland Finland published by both tables. */
const REGIONS: readonly [number, number] = [15, 18];

/** 15is dwelling types: id suffix, Talotyyppi, Huoneluku, price coverage. */
const QUARTER_TYPES = [
  ['studio', '3', '01', 300],
  ['flat2', '3', '02', 520],
  ['flat3', '3', '03', 450],
  ['row', '1', '00', 470],
] as const;

const zoneSeries = (
  id: string,
  table: string,
  select: Record<string, string>,
  unit: string,
  bounds: readonly [number, number],
  minCoverage: number,
): SeriesSpec => ({ id, unit, table, select, bounds, coverage: [minCoverage, ALL_AREAS] });

const QUARTER_PRICES: readonly SeriesSpec[] = [
  ...QUARTER_TYPES.map(([name, type, rooms, min]) =>
    zoneSeries(
      `price_m2_q-${name}`,
      '15is',
      {
        talotyyppi_5_20111209: type,
        huoneluku_1_20111212: rooms,
        [CONTENTS]: 'ashivq_keskineliohinta',
      },
      'EUR/m2',
      [300, 20_000],
      min,
    ),
  ),
  ...QUARTER_TYPES.map(([name, type, rooms]) =>
    zoneSeries(
      `transactions_q-${name}`,
      '15is',
      {
        talotyyppi_5_20111209: type,
        huoneluku_1_20111212: rooms,
        [CONTENTS]: 'ashivq_kauppamaara_vvero',
      },
      'count',
      [0, 100_000],
      700,
    ),
  ),
  ...QUARTER_TYPES.map(([name, type, rooms, min]) =>
    zoneSeries(
      `price_change_q-${name}`,
      '15is',
      {
        talotyyppi_5_20111209: type,
        huoneluku_1_20111212: rooms,
        [CONTENTS]: 'ashivq_indeksi_vmuutos_2025',
      },
      '%',
      [-60, 60],
      min,
    ),
  ),
];

/** 15fa room counts: id suffix, Huoneluku. */
const RENT_TYPES = [
  ['all', 'SSS'],
  ['studio', '1'],
  ['flat2', '2'],
  ['flat3', '3'],
] as const;
const NON_SUBSIDISED = { rahoitus_2_20260101: '1' };

const RENTS: readonly SeriesSpec[] = [
  ...RENT_TYPES.map(([name, rooms]) =>
    zoneSeries(
      `rent_m2-${name}`,
      '15fa',
      { ...NON_SUBSIDISED, huoneluku_5_20260101: rooms, [CONTENTS]: 'asvu_keskineliovuokra' },
      'EUR/m2',
      [3, 60],
      700,
    ),
  ),
  ...RENT_TYPES.map(([name, rooms]) =>
    zoneSeries(
      `rent_obs-${name}`,
      '15fa',
      { ...NON_SUBSIDISED, huoneluku_5_20260101: rooms, [CONTENTS]: 'asvu_keskineliovuokra_lkm' },
      'count',
      [0, 1_000_000],
      700,
    ),
  ),
  zoneSeries(
    'rent_change',
    '15fa',
    { ...NON_SUBSIDISED, huoneluku_5_20260101: 'SSS', [CONTENTS]: 'asvu2025_vm' },
    '%',
    [-30, 30],
    700,
  ),
];

const ZONE_SERIES = [...QUARTER_PRICES, ...RENTS];

/** The region context twin of a zone series: same cells and bounds, indexed by region. */
export function regionTwin(spec: SeriesSpec): SeriesSpec {
  return { ...spec, id: `${spec.id}-region`, coverage: REGIONS, by: 'zone' };
}

const ACKNOWLEDGED: readonly AcknowledgedCode[] = [
  { table: '13mu', code: '42720', reason: 'merged into 42700 in the 2026 postal code division' },
  { table: '15is', code: '02290', reason: 'merged into 02210 in the 2026 postal code division' },
  { table: '15fa', code: '02290', reason: 'merged into 02210 in the 2026 postal code division' },
  {
    table: '15fa',
    code: '00800',
    reason: 'missing from the Helsinki 2 list of the rent classification',
  },
];

// --- Municipality series (the Kunta level) ------------------------------------------------

/** The geometry has 308 municipalities. */
const ALL_MUNICIPALITIES = 308;
/** Espoo-Kauniainen: the zone tables publish one figure for both. */
const ESPOO_KAUNIAINEN = { '049': ['235'] } as const;

const MUNICIPALITY_TABLES: readonly MunicipalityTableSpec[] = [
  { id: '13mx', kind: 'municipality', freq: 'year', areaVariable: 'kunta_1_20150101', municipalityCode: KUNTA_CODE },
  { id: '14ww', kind: 'municipality', freq: 'year', areaVariable: 'alue_23_20260101', municipalityCode: KU_CODE },
  { id: '142h', kind: 'municipality', freq: 'year', areaVariable: 'alue_23_20260101', municipalityCode: KU_CODE },
  { id: '13ex', kind: 'municipality', freq: 'year', areaVariable: 'alue_23_20230101', municipalityCode: KU_CODE },
  // The 2024 population projection, in the 2024 division: Pertunmaa merged into Mäntyharju in 2025.
  { id: '14wx', kind: 'municipality', freq: 'year', areaVariable: 'alue_23_20240101', municipalityCode: KU_CODE, merged: { '588': '507' } },
  // The whole-city figures of the quarterly zone tables.
  { id: '15is', kind: 'municipality', freq: 'quarter', areaVariable: PRICE_AREAS, municipalityCode: KUNTA_CODE, alsoFor: ESPOO_KAUNIAINEN },
  { id: '15fa', kind: 'municipality', freq: 'quarter', areaVariable: RENT_AREAS, municipalityCode: KUNTA_CODE, alsoFor: ESPOO_KAUNIAINEN },
]; // prettier-ignore

const kunta = (
  id: string,
  table: string,
  select: Record<string, string>,
  unit: string,
  bounds: readonly [number, number],
  minCoverage: number,
  maxCoverage = ALL_MUNICIPALITIES,
): SeriesSpec => ({
  id,
  level: 'kunta',
  unit,
  table,
  select,
  bounds,
  coverage: [minCoverage, maxCoverage],
});

/**
 * Dwelling types at the Kunta level, which 13mx and 15is share: id suffix, Talotyyppi, and the
 * coverage ranges of the yearly and the quarterly prices. 13mx has no room counts, and no
 * Åland municipalities.
 */
const KUNTA_TYPES = [
  ['flats', '3', [100, 220], [24, 28]],
  ['row', '1', [110, 240], [20, 28]],
  ['all', '0', [160, 300], [24, 28]],
] as const;

/** The cities the quarterly tables publish, and Kauniainen through Espoo-Kauniainen. */
const CITIES = 28;
const KEY_FIGURES = '142h';

const MUNICIPALITY_SERIES: readonly SeriesSpec[] = [
  ...KUNTA_TYPES.map(([name, type, coverage]) =>
    kunta(
      `price_m2-${name}`,
      '13mx',
      { talotyyppi_5_20111209: type, [CONTENTS]: 'keskihinta_aritm_nw' },
      'EUR/m2',
      [100, 20_000],
      coverage[0],
      coverage[1],
    ),
  ),
  ...KUNTA_TYPES.map(([name, type, , coverage]) =>
    kunta(
      `price_m2_q-${name}`,
      '15is',
      {
        talotyyppi_5_20111209: type,
        huoneluku_1_20111212: '00',
        [CONTENTS]: 'ashivq_keskineliohinta',
      },
      'EUR/m2',
      [300, 20_000],
      coverage[0],
      coverage[1],
    ),
  ),
  ...RENT_TYPES.map(([name, rooms]) =>
    kunta(
      `rent_m2-${name}`,
      '15fa',
      { ...NON_SUBSIDISED, huoneluku_5_20260101: rooms, [CONTENTS]: 'asvu_keskineliovuokra' },
      'EUR/m2',
      [3, 60],
      24,
      CITIES,
    ),
  ),
  // The median disposable money income of adults, as Paavo's hr_mtu.
  kunta(
    'income_median',
    '14ww',
    { [CONTENTS]: 'hkturaha18_med' },
    'EUR/year',
    [5_000, 100_000],
    300,
  ),
  kunta('population', KEY_FIGURES, { [CONTENTS]: 'M411' }, 'persons', [0, 1_000_000], 300),
  kunta('pop_change', KEY_FIGURES, { [CONTENTS]: 'M476' }, '%', [-30, 30], 300),
  // Net migration between municipalities; the build derives the rate per 1,000 residents.
  kunta('net_migration', KEY_FIGURES, { [CONTENTS]: 'M297' }, 'persons', [-50_000, 50_000], 300),
  kunta('employment_rate', KEY_FIGURES, { [CONTENTS]: 'M536' }, '%', [0, 100], 300),
  // Criminal Code offences reported to the authorities, by the municipality where they happened,
  // without infractions; the build derives the rate per 1,000 residents.
  kunta(
    'crimes',
    '13ex',
    { rikokset_74_20211209: '101T504X406', [CONTENTS]: 'rikokset_lkm' },
    'count',
    [0, 500_000],
    300,
  ),
  // The projected population change from the projection's base year to 16 years later.
  {
    ...kunta(
      'pop_projection_change',
      '14wx',
      { sukupuoli_9_20180101: 'SSS', ikaryhma_10_20180101: 'SSS', [CONTENTS]: 'vaesto_e24' },
      '%',
      [-60, 60],
      300,
    ),
    change: { years: 16 },
  },
];

export const CATALOGUE: Catalogue = {
  tables: [...TABLES, ...MUNICIPALITY_TABLES],
  series: [...SERIES, ...ZONE_SERIES, ...ZONE_SERIES.map(regionTwin), ...MUNICIPALITY_SERIES],
  acknowledged: ACKNOWLEDGED,
};

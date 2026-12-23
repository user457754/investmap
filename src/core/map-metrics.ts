// The metrics the map can show, shared by the data build (which writes their value files) and the
// app (which offers them in the selectors). A metric is either one statistics series or, for the
// price metrics, one series per dwelling type. Derived metrics (change % and shares) are calculated
// by the data build from the published series; see scripts/derive.ts.

import type { MessageId } from '../i18n/index.ts';

/** Dwelling types of the price metrics: blocks of flats by room count, and row houses. */
export const PRICE_TYPES = ['studio', 'flat2', 'flat3', 'row'] as const;
/** Room types of the rent metrics: all, and blocks of flats by room count. */
export const RENT_TYPES = ['all', 'studio', 'flat2', 'flat3'] as const;
export const DWELLING_TYPES = ['all', ...PRICE_TYPES, 'flats'] as const;
export type DwellingType = (typeof DWELLING_TYPES)[number];

/** Yearly data (periods `2025`) or quarterly data (periods `2026Q3`). */
export const FREQUENCIES = ['year', 'quarter'] as const;
export type Frequency = (typeof FREQUENCIES)[number];

export const UNITS = [
  'EUR/m2',
  'EUR/year',
  'persons',
  'households',
  'dwellings',
  'count',
  '%',
  'per_1000',
  'year',
] as const;
export type Unit = (typeof UNITS)[number];

/** In selector order: the metrics of one group are next to each other. */
export const METRIC_IDS = [
  'price_m2',
  'price_change',
  'transactions',
  'rent_m2',
  'rent_change',
  'population',
  'population_change',
  'age_0_15_share',
  'age_16_24_share',
  'age_25_64_share',
  'age_65_plus_share',
  'income_mean',
  'income_median',
  'households',
  'household_size',
  'households_single_share',
  'households_children_share',
  'households_adults_share',
  'households_pensioners_share',
  'households_owner_share',
  'households_rented_share',
  'dwellings',
  'dwellings_blocks_share',
  'building_year_median',
  'dwellings_built_2000_share',
  'dwellings_built_pre1970_share',
  'district_heating_share',
  'dwellings_completed',
  'dwellings_under_construction',
  'dwellings_permitted',
  'supply_share',
] as const;
/** Statistics published only for municipalities: see kunta-metrics.ts. */
export type KuntaOnlyId =
  'pop_change' | 'pop_projection_change' | 'net_migration_rate' | 'employment_rate' | 'crime_rate';
export type MetricId = (typeof METRIC_IDS)[number] | KuntaOnlyId;

/** `level`: a published figure; `change`: change % (from the year before); `share`: a share in %. */
export const METRIC_KINDS = ['level', 'change', 'share'] as const;
export type MetricKind = (typeof METRIC_KINDS)[number];

/** Selector groups, in order. */
export const METRIC_GROUPS = [
  'prices',
  'rents',
  'population',
  'income',
  'households',
  'dwellings',
  'buildings',
  'supply',
  'migration',
  'jobs',
  'safety',
] as const;
export type MetricGroup = (typeof METRIC_GROUPS)[number];

/** One series id, or one per dwelling type. */
export type SeriesMap = string | Readonly<Partial<Record<DwellingType, string>>>;

export interface MapMetric {
  id: MetricId;
  unit: Unit;
  /**
   * Statistics Finland table id per frequency, or `ryhti` for the building register; a metric has
   * one or both frequencies.
   */
  sources: Readonly<Partial<Record<Frequency, string>>>;
  /** Yearly series; absent for quarterly-only metrics (rents). */
  series?: SeriesMap;
  /** Quarterly series of the price or rent areas; absent for yearly-only metrics. */
  quarterly?: SeriesMap;
  /** The dwelling types the selector offers, in order; empty for metrics without one. */
  dwellingTypes: readonly DwellingType[];
  /** The type used when the chosen one does not exist for this metric. */
  defaultDwellingType?: DwellingType;
  kind: MetricKind;
  group: MetricGroup;
  /** True for metrics whose yearly figures are calculated by the data build. */
  derived?: true;
  /** What the legend notes of the statistic, e.g. where crimes are counted. */
  note?: MessageId;
  /**
   * A projected change over this many years, to the series' one period: the panel names the base
   * and target years, and the statistic has no history chart.
   */
  projectionYears?: number;
}

export const byType = (prefix: string, types: readonly DwellingType[]): Record<string, string> =>
  Object.fromEntries(types.map((d) => [d, `${prefix}-${d}`]));

const level = (id: MetricId, unit: Unit, source: string, group: MetricGroup): MapMetric => ({
  id,
  unit,
  sources: { year: source },
  series: id,
  dwellingTypes: [],
  kind: 'level',
  group,
});

const derived = (
  id: MetricId,
  kind: 'change' | 'share',
  source: string,
  group: MetricGroup,
): MapMetric => ({
  id,
  unit: '%',
  sources: { year: source },
  series: id,
  dwellingTypes: [],
  kind,
  group,
  derived: true,
});

/** A price metric: yearly from 13mu and quarterly from 15is, per dwelling type. */
const price = (
  id: MetricId,
  unit: Unit,
  kind: MetricKind,
  yearly: string,
  quarterly: string,
  isDerived = false,
): MapMetric => ({
  id,
  unit,
  sources: { year: '13mu', quarter: '15is' },
  series: byType(yearly, PRICE_TYPES),
  quarterly: byType(quarterly, PRICE_TYPES),
  dwellingTypes: PRICE_TYPES,
  defaultDwellingType: 'flat2',
  kind,
  group: 'prices',
  ...(isDerived ? { derived: true as const } : {}),
});

/** The source of the building figures, in place of a table id: the building register Ryhti. */
export const BUILDING_SOURCE = 'ryhti';

/** A share counted from the building register's records, not derived from published figures. */
const buildingShare = (id: MetricId, group: MetricGroup): MapMetric => ({
  ...level(id, '%', BUILDING_SOURCE, group),
  kind: 'share',
});

export const MAP_METRICS: readonly MapMetric[] = [
  price('price_m2', 'EUR/m2', 'level', 'price_m2', 'price_m2_q'),
  // Yearly: calculated from the yearly prices. Quarterly: the published annual index change.
  price('price_change', '%', 'change', 'price_change', 'price_change_q', true),
  price('transactions', 'count', 'level', 'transactions', 'transactions_q'),
  {
    id: 'rent_m2',
    unit: 'EUR/m2',
    sources: { quarter: '15fa' },
    quarterly: byType('rent_m2', RENT_TYPES),
    dwellingTypes: RENT_TYPES,
    defaultDwellingType: 'all',
    kind: 'level',
    group: 'rents',
  },
  {
    id: 'rent_change',
    unit: '%',
    sources: { quarter: '15fa' },
    quarterly: 'rent_change',
    dwellingTypes: [],
    kind: 'change',
    group: 'rents',
  },
  level('population', 'persons', '12ey', 'population'),
  derived('population_change', 'change', '12ey', 'population'),
  derived('age_0_15_share', 'share', '12ey', 'population'),
  derived('age_16_24_share', 'share', '12ey', 'population'),
  derived('age_25_64_share', 'share', '12ey', 'population'),
  derived('age_65_plus_share', 'share', '12ey', 'population'),
  level('income_mean', 'EUR/year', '12f1', 'income'),
  level('income_median', 'EUR/year', '12f1', 'income'),
  level('households', 'households', '12f2', 'households'),
  level('household_size', 'persons', '12f2', 'households'),
  derived('households_single_share', 'share', '12f2', 'households'),
  derived('households_children_share', 'share', '12f2', 'households'),
  derived('households_adults_share', 'share', '12f2', 'households'),
  derived('households_pensioners_share', 'share', '12f2', 'households'),
  derived('households_owner_share', 'share', '12f2', 'households'),
  derived('households_rented_share', 'share', '12f2', 'households'),
  level('dwellings', 'dwellings', '12f4', 'dwellings'),
  derived('dwellings_blocks_share', 'share', '12f4', 'dwellings'),
  // Only in a build with a building release; see scripts/build-data.ts.
  level('building_year_median', 'year', BUILDING_SOURCE, 'buildings'),
  buildingShare('dwellings_built_2000_share', 'buildings'),
  buildingShare('dwellings_built_pre1970_share', 'buildings'),
  buildingShare('district_heating_share', 'buildings'),
  level('dwellings_completed', 'dwellings', BUILDING_SOURCE, 'supply'),
  level('dwellings_under_construction', 'dwellings', BUILDING_SOURCE, 'supply'),
  level('dwellings_permitted', 'dwellings', BUILDING_SOURCE, 'supply'),
  buildingShare('supply_share', 'supply'),
];

/** The metric and dwelling type the map opens with. */
export const DEFAULT_METRIC: { metric: MetricId; dwellingType: DwellingType } = {
  metric: 'price_m2',
  dwellingType: 'flat2',
};

/** A metric of the shown level. */
export function isMetricId(id: unknown): id is MetricId {
  return active.some((m) => m.id === id);
}

export function isDwellingType(x: unknown): x is DwellingType {
  return typeof x === 'string' && (DWELLING_TYPES as readonly string[]).includes(x);
}

export function isMetricKind(x: unknown): x is MetricKind {
  return typeof x === 'string' && (METRIC_KINDS as readonly string[]).includes(x);
}

export function isUnit(x: unknown): x is Unit {
  return typeof x === 'string' && (UNITS as readonly string[]).includes(x);
}

/** The metrics of the shown level: the postal code areas' until the Kunta level is chosen. */
let active: readonly MapMetric[] = MAP_METRICS;
export const activeMetrics = (): readonly MapMetric[] => active;
/** Shows the metrics of another level, e.g. KUNTA_METRICS. */
export function useMetrics(metrics: readonly MapMetric[]): void {
  active = metrics;
}

/** A metric of the shown level. */
export function mapMetric(id: MetricId): MapMetric {
  const metric = active.find((m) => m.id === id);
  if (!metric) throw new Error(`unknown map metric ${id}`);
  return metric;
}

export function isFrequency(x: unknown): x is Frequency {
  return typeof x === 'string' && (FREQUENCIES as readonly string[]).includes(x);
}

/** The series of a metric, at either level. */
export type MetricSeries = Pick<MapMetric, 'series' | 'quarterly'>;

export function hasDwellingTypes(metric: Pick<MapMetric, 'dwellingTypes'>): boolean {
  return metric.dwellingTypes.length > 0;
}

function seriesMap(metric: MetricSeries, frequency: Frequency): SeriesMap | undefined {
  return frequency === 'year' ? metric.series : metric.quarterly;
}

/** The frequencies a metric has, yearly first. */
export function metricFrequencies(metric: MetricSeries): Frequency[] {
  return FREQUENCIES.filter((f) => seriesMap(metric, f) !== undefined);
}

/**
 * The series shown for a metric, dwelling type and frequency, or undefined when the metric has no
 * such series. The dwelling type matters only for metrics with dwelling types.
 */
export function seriesId(
  metric: MetricSeries,
  dwellingType: DwellingType,
  frequency: Frequency = 'year',
): string | undefined {
  const map = seriesMap(metric, frequency);
  return typeof map === 'string' ? map : map?.[dwellingType];
}

/** Every series of a metric, of one frequency or of both. */
export function allSeries(metric: MetricSeries, frequency?: Frequency): string[] {
  const frequencies = frequency ? [frequency] : FREQUENCIES;
  return frequencies.flatMap((f) => {
    const map = seriesMap(metric, f);
    if (map === undefined) return [];
    return typeof map === 'string' ? [map] : Object.values(map);
  });
}

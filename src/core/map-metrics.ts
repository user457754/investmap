// The metrics the map can show, shared by the data build (which writes their value files) and the
// app (which offers them in the selectors). A metric is either one statistics series or, for the
// price metrics, one series per dwelling type. Derived metrics (change % and shares) are calculated
// by the data build from the published series; see scripts/derive.ts.

export const DWELLING_TYPES = ['studio', 'flat2', 'flat3', 'row'] as const;
export type DwellingType = (typeof DWELLING_TYPES)[number];

export const UNITS = [
  'EUR/m2',
  'EUR/year',
  'persons',
  'households',
  'dwellings',
  'count',
  '%',
] as const;
export type Unit = (typeof UNITS)[number];

/** In selector order: the metrics of one group are next to each other. */
export const METRIC_IDS = [
  'price_m2',
  'price_change',
  'transactions',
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
] as const;
export type MetricId = (typeof METRIC_IDS)[number];

/** `level`: a published figure; `change`: change % from the year before; `share`: a share in %. */
export const METRIC_KINDS = ['level', 'change', 'share'] as const;
export type MetricKind = (typeof METRIC_KINDS)[number];

/** Selector groups, in order. */
export const METRIC_GROUPS = ['prices', 'population', 'income', 'households', 'dwellings'] as const;
export type MetricGroup = (typeof METRIC_GROUPS)[number];

export interface MapMetric {
  id: MetricId;
  unit: Unit;
  /** Statistics Finland table id. */
  source: string;
  /** One series id, or one per dwelling type. */
  series: string | Readonly<Record<DwellingType, string>>;
  kind: MetricKind;
  group: MetricGroup;
  /** True for metrics calculated by the data build rather than published as such. */
  derived?: true;
}

const byDwellingType = (prefix: string): Record<DwellingType, string> => ({
  studio: `${prefix}-studio`,
  flat2: `${prefix}-flat2`,
  flat3: `${prefix}-flat3`,
  row: `${prefix}-row`,
});

const level = (
  id: MetricId,
  unit: Unit,
  source: string,
  group: MetricGroup,
  series: MapMetric['series'] = id,
): MapMetric => ({ id, unit, source, series, kind: 'level', group });

const derived = (
  id: MetricId,
  kind: 'change' | 'share',
  source: string,
  group: MetricGroup,
  series: MapMetric['series'] = id,
): MapMetric => ({ id, unit: '%', source, series, kind, group, derived: true });

export const MAP_METRICS: readonly MapMetric[] = [
  level('price_m2', 'EUR/m2', '13mu', 'prices', byDwellingType('price_m2')),
  derived('price_change', 'change', '13mu', 'prices', byDwellingType('price_change')),
  level('transactions', 'count', '13mu', 'prices', byDwellingType('transactions')),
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
];

/** The metric and dwelling type the map opens with. */
export const DEFAULT_METRIC: { metric: MetricId; dwellingType: DwellingType } = {
  metric: 'price_m2',
  dwellingType: 'flat2',
};

export function isMetricId(id: unknown): id is MetricId {
  return typeof id === 'string' && (METRIC_IDS as readonly string[]).includes(id);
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

export function mapMetric(id: MetricId): MapMetric {
  const metric = MAP_METRICS.find((m) => m.id === id);
  if (!metric) throw new Error(`unknown map metric ${id}`);
  return metric;
}

export function hasDwellingTypes(metric: MapMetric): boolean {
  return typeof metric.series !== 'string';
}

/** The series shown for a metric; the dwelling type matters only for the price metrics. */
export function seriesId(metric: MapMetric, dwellingType: DwellingType): string {
  return typeof metric.series === 'string' ? metric.series : metric.series[dwellingType];
}

/** Every series of a metric. */
export function allSeries(metric: MapMetric): string[] {
  return typeof metric.series === 'string' ? [metric.series] : Object.values(metric.series);
}

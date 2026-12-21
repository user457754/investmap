// The metrics the map can show, shared by the data build (which writes their value files) and the
// app (which offers them in the selectors). A metric is either one statistics series or, for the
// price metrics, one series per dwelling type. Derived metrics (change % and shares) are calculated
// by the data build from the published series; see scripts/derive.ts.

/** Dwelling types of the price metrics: blocks of flats by room count, and row houses. */
export const PRICE_TYPES = ['studio', 'flat2', 'flat3', 'row'] as const;
/** Room types of the rent metrics: all, and blocks of flats by room count. */
export const RENT_TYPES = ['all', 'studio', 'flat2', 'flat3'] as const;
/** Dwelling types of the price metrics at the Kunta level: no room counts. */
export const KUNTA_PRICE_TYPES = ['flats', 'row', 'all'] as const;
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
] as const;
export type MetricId = (typeof METRIC_IDS)[number];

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
] as const;
export type MetricGroup = (typeof METRIC_GROUPS)[number];

/** One series id, or one per dwelling type. */
export type SeriesMap = string | Readonly<Partial<Record<DwellingType, string>>>;

export interface MapMetric {
  id: MetricId;
  unit: Unit;
  /** Statistics Finland table id per frequency; a metric has one or both frequencies. */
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
}

const byType = (prefix: string, types: readonly DwellingType[]): Record<string, string> =>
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

// --- The Kunta level -------------------------------------------------------------------------

/** Statistics published only for municipalities. */
export const KUNTA_ONLY_IDS = [
  'pop_change',
  'net_migration_rate',
  'employment_rate',
  'crime_rate',
] as const;
export type KuntaOnlyId = (typeof KUNTA_ONLY_IDS)[number];
export type KuntaMetricId = MetricId | KuntaOnlyId;

/**
 * A statistic at the Kunta level: its municipality series, which the data build writes from the
 * bundle's municipality series, and the rates it derives.
 */
export interface KuntaMetric extends Omit<MapMetric, 'id' | 'group'> {
  id: KuntaMetricId;
}

const kuntaLevel = (
  id: KuntaMetricId,
  unit: Unit,
  kind: MetricKind,
  source: string,
  isDerived = false,
): KuntaMetric => ({
  id,
  unit,
  sources: { year: source },
  series: id,
  dwellingTypes: [],
  kind,
  ...(isDerived ? { derived: true as const } : {}),
});

/** In selector order. Statistics with a municipality source; every other one has none there. */
export const KUNTA_METRICS: readonly KuntaMetric[] = [
  {
    id: 'price_m2',
    unit: 'EUR/m2',
    sources: { year: '13mx', quarter: '15is' },
    series: byType('price_m2', KUNTA_PRICE_TYPES),
    quarterly: byType('price_m2_q', KUNTA_PRICE_TYPES),
    dwellingTypes: KUNTA_PRICE_TYPES,
    defaultDwellingType: 'flats',
    kind: 'level',
  },
  {
    id: 'rent_m2',
    unit: 'EUR/m2',
    sources: { quarter: '15fa' },
    quarterly: byType('rent_m2', RENT_TYPES),
    dwellingTypes: RENT_TYPES,
    defaultDwellingType: 'all',
    kind: 'level',
  },
  kuntaLevel('income_median', 'EUR/year', 'level', '14ww'),
  kuntaLevel('pop_change', '%', 'change', '142h'),
  // Rates per 1,000 residents, derived by the data build from the counts and the population.
  kuntaLevel('net_migration_rate', 'per_1000', 'level', '142h', true),
  kuntaLevel('employment_rate', '%', 'share', '142h'),
  kuntaLevel('crime_rate', 'per_1000', 'level', '13ex', true),
];

export function isKuntaMetricId(id: unknown): id is KuntaMetricId {
  return KUNTA_METRICS.some((m) => m.id === id);
}

export function kuntaMetric(id: KuntaMetricId): KuntaMetric {
  const metric = KUNTA_METRICS.find((m) => m.id === id);
  if (!metric) throw new Error(`no Kunta-level metric ${id}`);
  return metric;
}

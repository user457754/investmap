// The metrics the map can show, shared by the data build (which writes their value files) and the
// app (which offers them in the selectors). A metric is either one statistics series or, for the
// price metrics, one series per dwelling type.

export const DWELLING_TYPES = ['studio', 'flat2', 'flat3', 'row'] as const;
export type DwellingType = (typeof DWELLING_TYPES)[number];

export const UNITS = ['EUR/m2', 'EUR/year', 'persons', 'households', 'dwellings', 'count'] as const;
export type Unit = (typeof UNITS)[number];

export const METRIC_IDS = [
  'price_m2',
  'transactions',
  'population',
  'income_mean',
  'income_median',
  'households',
  'household_size',
  'dwellings',
] as const;
export type MetricId = (typeof METRIC_IDS)[number];

export interface MapMetric {
  id: MetricId;
  unit: Unit;
  /** Statistics Finland table id. */
  source: string;
  /** One series id, or one per dwelling type. */
  series: string | Readonly<Record<DwellingType, string>>;
}

const byDwellingType = (prefix: string): Record<DwellingType, string> => ({
  studio: `${prefix}-studio`,
  flat2: `${prefix}-flat2`,
  flat3: `${prefix}-flat3`,
  row: `${prefix}-row`,
});

export const MAP_METRICS: readonly MapMetric[] = [
  { id: 'price_m2', unit: 'EUR/m2', source: '13mu', series: byDwellingType('price_m2') },
  { id: 'transactions', unit: 'count', source: '13mu', series: byDwellingType('transactions') },
  { id: 'population', unit: 'persons', source: '12ey', series: 'population' },
  { id: 'income_mean', unit: 'EUR/year', source: '12f1', series: 'income_mean' },
  { id: 'income_median', unit: 'EUR/year', source: '12f1', series: 'income_median' },
  { id: 'households', unit: 'households', source: '12f2', series: 'households' },
  { id: 'household_size', unit: 'persons', source: '12f2', series: 'household_size' },
  { id: 'dwellings', unit: 'dwellings', source: '12f4', series: 'dwellings' },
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

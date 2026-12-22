// The statistics of the Kunta level, with their municipality series. Only the Kunta level's code,
// loaded when the level is first chosen, and the data build use them, so start-up does not carry
// them.

import {
  RENT_TYPES,
  byType,
  type MapMetric,
  type MetricId,
  type MetricGroup,
  type MetricKind,
  type Unit,
} from './map-metrics.ts';

/** Dwelling types of the price metrics at the Kunta level: no room counts. */
export const KUNTA_PRICE_TYPES = ['flats', 'row', 'all'] as const;

/** A statistic at the Kunta level, with its municipality series. */
export type KuntaMetric = MapMetric;
/** Kept for the build's naming; every Kunta statistic has a metric id. */
export type KuntaMetricId = MetricId;

const kuntaLevel = (
  id: KuntaMetricId,
  unit: Unit,
  kind: MetricKind,
  source: string,
  group: MetricGroup,
  isDerived = false,
): KuntaMetric => ({
  id,
  unit,
  group,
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
    group: 'prices',
  },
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
  kuntaLevel('income_median', 'EUR/year', 'level', '14ww', 'income'),
  kuntaLevel('pop_change', '%', 'change', '142h', 'population'),
  // The change from the projection's first year to its target year, the series' one period.
  {
    ...kuntaLevel('pop_projection_change', '%', 'change', '14wx', 'population'),
    projectionYears: 16,
  },
  // Rates per 1,000 residents, derived by the data build from the counts and the population.
  kuntaLevel('net_migration_rate', 'per_1000', 'level', '142h', 'migration', true),
  kuntaLevel('employment_rate', '%', 'share', '142h', 'jobs'),
  // Crimes are counted where they happened, which the legend says.
  {
    ...kuntaLevel('crime_rate', 'per_1000', 'level', '13ex', 'safety', true),
    note: 'legend.crimeNote',
  },
];

export function isKuntaMetricId(id: unknown): id is KuntaMetricId {
  return KUNTA_METRICS.some((m) => m.id === id);
}

export function kuntaMetric(id: KuntaMetricId): KuntaMetric {
  const metric = KUNTA_METRICS.find((m) => m.id === id);
  if (!metric) throw new Error(`no Kunta-level metric ${id}`);
  return metric;
}

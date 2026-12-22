// The statistics of the Kunta level, with their municipality series. Only the Kunta level's code,
// loaded when the level is first chosen, and the data build use them, so start-up does not carry
// them.

import {
  RENT_TYPES,
  byType,
  type MapMetric,
  type MetricId,
  type MetricKind,
  type Unit,
} from './map-metrics.ts';

/** Dwelling types of the price metrics at the Kunta level: no room counts. */
export const KUNTA_PRICE_TYPES = ['flats', 'row', 'all'] as const;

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

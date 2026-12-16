// The map selection (metric, dwelling type, year) and its transitions. Pure, so the rules can be
// tested without a DOM: the dwelling type is kept for all metrics (it matters only for the price
// metrics), and the year is kept when the new choice has it, otherwise the latest year is taken.

import type { DataManifest } from './data-manifest.ts';
import {
  DWELLING_TYPES,
  MAP_METRICS,
  hasDwellingTypes,
  mapMetric,
  seriesId,
  type DwellingType,
  type MetricId,
} from './map-metrics.ts';

export interface Selection {
  metric: MetricId;
  dwellingType: DwellingType;
  year: number;
}

/** Years with values of a metric and dwelling type, latest first. */
export function availableYears(
  manifest: DataManifest,
  metric: MetricId,
  dwellingType: DwellingType,
): number[] {
  const years = manifest.metrics[metric]?.series[seriesId(mapMetric(metric), dwellingType)]?.years;
  return years ? [...years].reverse() : [];
}

/** The metrics the manifest has values for, in the app's order. */
export function availableMetrics(manifest: DataManifest): MetricId[] {
  return MAP_METRICS.filter((m) =>
    DWELLING_TYPES.some((d) => availableYears(manifest, m.id, d).length > 0),
  ).map((m) => m.id);
}

/** The dwelling types offered for a metric: none for a metric without dwelling types. */
export function availableDwellingTypes(manifest: DataManifest, metric: MetricId): DwellingType[] {
  if (!hasDwellingTypes(mapMetric(metric))) return [];
  return DWELLING_TYPES.filter((d) => availableYears(manifest, metric, d).length > 0);
}

/**
 * Applies a change to the selection. The year is kept when the new metric and dwelling type have
 * it, otherwise the latest available year is chosen. Returns null when the choice has no values.
 */
export function changeSelection(
  manifest: DataManifest,
  current: Selection,
  change: Partial<Selection>,
): Selection | null {
  const next = { ...current, ...change };
  const years = availableYears(manifest, next.metric, next.dwellingType);
  const latest = years[0];
  if (latest === undefined) return null;
  return { ...next, year: years.includes(next.year) ? next.year : latest };
}

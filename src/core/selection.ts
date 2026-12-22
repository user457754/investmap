// The map selection (metric, dwelling type, period) and its transitions. Pure, so the rules can be
// tested without a DOM. The period is a year (`2025`) or a quarter (`2026Q3`); its form tells the
// frequency. When the metric changes, the dwelling type last chosen is restored if the new metric
// has it, and the frequency and period are kept when the new choice has them; otherwise the
// metric's default dwelling type, its only frequency and the latest period are taken.

import { periodFrequency, seriesFiles, type DataManifest } from './data-manifest.ts';
import {
  FREQUENCIES,
  activeMetrics,
  hasDwellingTypes,
  mapMetric,
  type DwellingType,
  type Frequency,
  type MetricId,
} from './map-metrics.ts';

export interface Selection {
  metric: MetricId;
  dwellingType: DwellingType;
  period: string;
  /** The dwelling type the user chose last, restored when a later metric has it. */
  preferredDwellingType?: DwellingType;
}

/** A change from the controls: a new metric, dwelling type, frequency or period. */
export interface SelectionChange {
  metric?: MetricId;
  dwellingType?: DwellingType;
  frequency?: Frequency;
  period?: string;
}

/** Periods with values of a metric, dwelling type and frequency, latest first. */
export function availablePeriods(
  manifest: DataManifest,
  metric: MetricId,
  dwellingType: DwellingType,
  frequency: Frequency,
): string[] {
  const period = frequency === 'year' ? '0000' : '0000Q1';
  const periods = seriesFiles(manifest, { metric, dwellingType, period })?.periods;
  return periods ? [...periods].reverse() : [];
}

/** The dwelling types to try for a metric: its own, or any one for a metric without them. */
function typesOf(metric: MetricId, current: DwellingType): readonly DwellingType[] {
  const m = mapMetric(metric);
  return hasDwellingTypes(m) ? m.dwellingTypes : [current];
}

/** The frequencies a metric has values for, yearly first. */
export function availableFrequencies(manifest: DataManifest, metric: MetricId): Frequency[] {
  return FREQUENCIES.filter((f) =>
    typesOf(metric, 'flat2').some((d) => availablePeriods(manifest, metric, d, f).length > 0),
  );
}

/** The metrics of the shown level that the manifest has values for, in the app's order. */
export function availableMetrics(manifest: DataManifest): MetricId[] {
  return activeMetrics()
    .filter((m) => availableFrequencies(manifest, m.id).length > 0)
    .map((m) => m.id);
}

/**
 * The dwelling types offered for a metric at a frequency: none for a metric without dwelling
 * types.
 */
export function availableDwellingTypes(
  manifest: DataManifest,
  metric: MetricId,
  frequency: Frequency,
): DwellingType[] {
  if (!hasDwellingTypes(mapMetric(metric))) return [];
  return mapMetric(metric).dwellingTypes.filter(
    (d) => availablePeriods(manifest, metric, d, frequency).length > 0,
  );
}

/** Whether a period is marked preliminary for a selection's series. */
export function isPreliminary(manifest: DataManifest, selection: Selection): boolean {
  return seriesFiles(manifest, selection)?.preliminary?.includes(selection.period) === true;
}

/**
 * Applies a change to the selection. Returns null when the choice has no values.
 *
 * - Dwelling type: an explicit choice is taken and remembered. Otherwise the remembered type is
 *   restored if the metric has it, then the current one, then the metric's default; a metric
 *   without dwelling types keeps the current one.
 * - Frequency: an explicit choice is taken, with its latest period. Otherwise the current
 *   frequency is kept if the metric has it, else the metric's other frequency is taken.
 * - Period: an explicit choice is taken; otherwise the current one is kept when available, else
 *   the latest.
 */
export function changeSelection(
  manifest: DataManifest,
  current: Selection,
  change: SelectionChange,
): Selection | null {
  const metric = change.metric ?? current.metric;
  const m = mapMetric(metric);
  const preferred = change.dwellingType ?? current.preferredDwellingType;
  let dwellingType = current.dwellingType;
  if (change.dwellingType) {
    dwellingType = change.dwellingType;
  } else if (hasDwellingTypes(m)) {
    const candidates = [preferred, current.dwellingType, m.defaultDwellingType];
    dwellingType = candidates.find((d) => d && m.dwellingTypes.includes(d)) ?? dwellingType;
  }

  const frequencies = availableFrequencies(manifest, metric);
  const currentFrequency = periodFrequency(change.period ?? current.period);
  const frequency =
    change.frequency ??
    (currentFrequency && frequencies.includes(currentFrequency)
      ? currentFrequency
      : frequencies[0]);
  if (!frequency) return null;

  let periods = availablePeriods(manifest, metric, dwellingType, frequency);
  if (periods.length === 0 && !change.dwellingType && m.defaultDwellingType) {
    // The kept dwelling type has no values at this frequency: fall back to the default.
    dwellingType = m.defaultDwellingType;
    periods = availablePeriods(manifest, metric, dwellingType, frequency);
  }
  const latest = periods[0];
  if (latest === undefined) return null;
  const wanted = change.frequency ? change.period : (change.period ?? current.period);
  const period = wanted !== undefined && periods.includes(wanted) ? wanted : latest;
  return {
    metric,
    dwellingType,
    period,
    ...(preferred ? { preferredDwellingType: preferred } : {}),
  };
}

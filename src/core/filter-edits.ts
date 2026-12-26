// Changes of the statistics from the controls: adding a condition, and choosing another dwelling type
// or frequency for one. Each gives the latest period and no range. They load with the code for
// conditions, since they are needed only once there is one. Pure, so the rules can be tested
// without a DOM.

import type { DataManifest } from './data-manifest.ts';
import { latest, statKey, type StatChoice } from './filters.ts';
import { hasDwellingTypes, mapMetric, type MetricId } from './map-metrics.ts';
import {
  availableDwellingTypes,
  availableFrequencies,
  changeSelection,
  type Selection,
  type SelectionChange,
} from './selection.ts';

/** A change of the dwelling type or frequency: the latest period, and no range. */
export function changeChoice(
  manifest: DataManifest,
  choice: StatChoice,
  change: SelectionChange,
): StatChoice | null {
  const next = changeSelection(manifest, choice.selection, { ...change, period: undefined });
  const frequency = next && (next.period.length > 4 ? 'quarter' : 'year');
  const selection = next && frequency && latest(manifest, next, frequency);
  return selection ? { selection } : null;
}

/** Every statistic, dwelling type and frequency of a metric, the metric's default type first. */
function variants(manifest: DataManifest, metric: MetricId): Selection[] {
  const m = mapMetric(metric);
  return availableFrequencies(manifest, metric).flatMap((frequency) => {
    const types = hasDwellingTypes(m)
      ? availableDwellingTypes(manifest, metric, frequency).sort(
          (a, b) => Number(b === m.defaultDwellingType) - Number(a === m.defaultDwellingType),
        )
      : (['flat2'] as const);
    return types.flatMap(
      (dwellingType) => latest(manifest, { metric, dwellingType, period: '' }, frequency) ?? [],
    );
  });
}

/**
 * The condition the menu adds for `metric`: the statistic on the map when it is that one, else its
 * default type by year, or the first variant that is not a condition yet. Null when all of them are.
 */
export function newCondition(
  manifest: DataManifest,
  metric: MetricId,
  colour: Selection,
  conditions: readonly StatChoice[],
): StatChoice | null {
  const used = new Set(conditions.map((c) => statKey(c.selection)));
  const shown = colour.metric === metric ? [colour] : [];
  const selection = [...shown, ...variants(manifest, metric)].find((s) => !used.has(statKey(s)));
  if (!selection) return null;
  const { dwellingType, period } = selection;
  return { selection: { metric, dwellingType, period } };
}

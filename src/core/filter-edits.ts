// Changes of the ticked statistics from the controls: ticking a group, and choosing another
// statistic, dwelling type or frequency in it. Each gives the latest period and no range. They
// load with the range code (see filters/range.ts), since they are needed only once the user
// changes something. Pure, so the rules can be tested without a DOM.

import type { DataManifest } from './data-manifest.ts';
import { latest, parseChoices, type StatChoice } from './filters.ts';
import { mapMetric, type MetricGroup } from './map-metrics.ts';
import { availableMetrics, changeSelection, type SelectionChange } from './selection.ts';

/** A change of the statistic, dwelling type or frequency: the latest period, and no range. */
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

/** The statistic a group starts with when it is ticked: its first one, without a range. */
export function firstChoice(manifest: DataManifest, group: MetricGroup): StatChoice | null {
  const metric = availableMetrics(manifest).find((m) => mapMetric(m).group === group);
  return (metric && parseChoices(metric, manifest)[0]) ?? null;
}

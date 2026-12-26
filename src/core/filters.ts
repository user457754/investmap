// The statistics in use: the one that colours the map, and the conditions, each a statistic in its
// latest period with an optional range. A condition is identified by its statistic, dwelling type and
// frequency, so one statistic can be there twice with different ones. A condition without a range
// has no effect. Pure, so the rules can be tested without a DOM.
//
// In the link, a statistic is `<metric>[.<dwelling type>][.q][:<min>-<max>]`, e.g.
// `price_m2.flat2.q:-2500` or `income_median:26606-`; an open end of the range is left empty.

import type { DataManifest } from './data-manifest.ts';
import {
  hasDwellingTypes,
  isMetricId,
  mapMetric,
  type Frequency,
  type MetricId,
} from './map-metrics.ts';
import {
  availableDwellingTypes,
  availableFrequencies,
  availableMetrics,
  availablePeriods,
  type Selection,
} from './selection.ts';

export interface StatChoice {
  /** The statistic in its latest period of the chosen frequency. */
  selection: Selection;
  /** The range's ends; absent for an open end. */
  min?: number;
  max?: number;
}

export const hasLimit = (c: StatChoice): boolean => c.min !== undefined || c.max !== undefined;

/** The conditions that have an effect: those with a limit. */
export const effective = (conditions: readonly StatChoice[]): StatChoice[] =>
  conditions.filter(hasLimit);

/** The statistic without its range, as in the link: what identifies a condition. */
export const statKey = (selection: Selection): string => choiceText({ selection });

/** The selection moved to the latest period of its metric, dwelling type and frequency. */
export function latest(
  manifest: DataManifest,
  s: Selection,
  frequency: Frequency,
): Selection | null {
  const period = availablePeriods(manifest, s.metric, s.dwellingType, frequency)[0];
  return period === undefined ? null : { ...s, period };
}

const trim = (x: number): string => String(Number(x.toFixed(6)));

/** One statistic in the link. */
export function choiceText({ selection, min, max }: StatChoice): string {
  let text = selection.metric;
  if (hasDwellingTypes(mapMetric(selection.metric))) text += `.${selection.dwellingType}`;
  if (selection.period.length > 4) text += '.q';
  if (min !== undefined || max !== undefined) {
    text += `:${min === undefined ? '' : trim(min)}-${max === undefined ? '' : trim(max)}`;
  }
  return text;
}

const ITEM = /^([a-z0-9_]+)((?:\.[a-z0-9]+)*)(?::(.*))?$/;
const RANGE = /^(-?\d+(?:\.\d+)?)?-(-?\d+(?:\.\d+)?)?$/;

/**
 * Reads one statistic of the link; null for an unknown metric or a malformed item. A dwelling type
 * not offered becomes the metric's default; `.q` for a metric without quarterly data is ignored; a
 * malformed range means no range.
 */
function parseChoice(item: string, manifest: DataManifest, metrics: MetricId[]): StatChoice | null {
  const match = ITEM.exec(item);
  const metric = match?.[1];
  if (!match || !isMetricId(metric) || !metrics.includes(metric)) return null;
  const parts = (match[2] ?? '').split('.').slice(1);
  const frequencies = availableFrequencies(manifest, metric);
  const frequency =
    parts.includes('q') && frequencies.includes('quarter') ? 'quarter' : frequencies[0];
  if (!frequency) return null;
  const offered = availableDwellingTypes(manifest, metric, frequency);
  const m = mapMetric(metric);
  const dwellingType =
    offered.find((d) => parts.includes(d)) ??
    offered.find((d) => d === m.defaultDwellingType) ??
    offered[0] ??
    'flat2';
  const selection = latest(manifest, { metric, dwellingType, period: '' }, frequency);
  if (!selection) return null;
  const choice: StatChoice = { selection };
  const range = match[3] === undefined ? null : RANGE.exec(match[3]);
  const min = range?.[1] === undefined ? undefined : Number(range[1]);
  const max = range?.[2] === undefined ? undefined : Number(range[2]);
  if (min === undefined || max === undefined || min <= max) {
    if (min !== undefined) choice.min = min;
    if (max !== undefined) choice.max = max;
  }
  return choice;
}

/** The choices without those whose statistic, dwelling type and frequency are already there. */
export function distinct(choices: readonly StatChoice[]): StatChoice[] {
  const seen = new Set<string>();
  return choices.filter((c) => {
    const key = statKey(c.selection);
    return !seen.has(key) && seen.add(key);
  });
}

/** The link's statistics in their order, each checked on its own; a repeated one is left out. */
export function parseChoices(text: string, manifest: DataManifest): StatChoice[] {
  const metrics = availableMetrics(manifest);
  return distinct(text.split(',').flatMap((item) => parseChoice(item, manifest, metrics) ?? []));
}

/** The level's default statistic, in its latest period. */
export function defaultSelection(manifest: DataManifest): Selection {
  const selection = { ...manifest.default };
  return parseChoices(statKey(selection), manifest)[0]?.selection ?? selection;
}

// The ticked statistics: at most one per metric group (prices, rents, population, …), each in its
// latest period, optionally with a range. One statistic without a range colours the map by its
// values (value mode); a range, a second statistic, or a distance layer together with a statistic
// turns the map to conditions mode, where each statistic and each distance layer is one condition.
// Pure, so the rules can be tested without a DOM.
//
// In the link, a statistic is `<metric>[.<dwelling type>][.q][:<min>-<max>]`, e.g.
// `price_m2.flat2.q:-2500` or `income_median:26606-`; an open end of the range is left empty.

import type { DataManifest } from './data-manifest.ts';
import {
  METRIC_GROUPS,
  hasDwellingTypes,
  isMetricId,
  mapMetric,
  type Frequency,
  type MetricGroup,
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

export const groupOf = (c: StatChoice): MetricGroup => mapMetric(c.selection.metric).group;

export const hasLimit = (c: StatChoice): boolean => c.min !== undefined || c.max !== undefined;

/** Conditions mode: a range, a second statistic, or a distance layer with a statistic. */
export function isConditions(choices: readonly StatChoice[], layersOn: number): boolean {
  const [first] = choices;
  return choices.length > 1 || (first !== undefined && (hasLimit(first) || layersOn > 0));
}

/** The choices in group order. */
export const sortChoices = (choices: readonly StatChoice[]): StatChoice[] =>
  [...choices].sort(
    (a, b) => METRIC_GROUPS.indexOf(groupOf(a)) - METRIC_GROUPS.indexOf(groupOf(b)),
  );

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
 * Reads the link's statistics, each on its own: an unknown metric, a second one of a group or a
 * malformed item is left out; a dwelling type not offered becomes the metric's default; `.q` for
 * a metric without quarterly data is ignored; a malformed range means no range.
 */
export function parseChoices(text: string, manifest: DataManifest): StatChoice[] {
  const choices: StatChoice[] = [];
  const metrics = availableMetrics(manifest);
  for (const item of text.split(',')) {
    const match = ITEM.exec(item);
    const metric = match?.[1];
    if (!match || !isMetricId(metric) || !metrics.includes(metric)) continue;
    const group = mapMetric(metric).group;
    if (choices.some((c) => groupOf(c) === group)) continue;
    const parts = (match[2] ?? '').split('.').slice(1);
    const frequencies = availableFrequencies(manifest, metric);
    const frequency =
      parts.includes('q') && frequencies.includes('quarter') ? 'quarter' : frequencies[0];
    if (!frequency) continue;
    const offered = availableDwellingTypes(manifest, metric, frequency);
    const m = mapMetric(metric);
    const dwellingType =
      offered.find((d) => parts.includes(d)) ??
      offered.find((d) => d === m.defaultDwellingType) ??
      offered[0] ??
      'flat2';
    const selection = latest(manifest, { metric, dwellingType, period: '' }, frequency);
    if (!selection) continue;
    const choice: StatChoice = { selection };
    const range = match[3] === undefined ? null : RANGE.exec(match[3]);
    const min = range?.[1] === undefined ? undefined : Number(range[1]);
    const max = range?.[2] === undefined ? undefined : Number(range[2]);
    if (min === undefined || max === undefined || min <= max) {
      if (min !== undefined) choice.min = min;
      if (max !== undefined) choice.max = max;
    }
    choices.push(choice);
  }
  return sortChoices(choices);
}

/** The default view's statistic, in its latest period. */
export function defaultChoice(manifest: DataManifest): StatChoice {
  const selection = { ...manifest.default };
  return parseChoices(choiceText({ selection }), manifest)[0] ?? { selection };
}

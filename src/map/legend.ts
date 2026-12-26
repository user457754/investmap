// The legend and the texts that name the current selection. Pure, so they can be tested
// without a DOM.

import type { ClassRange, Classification } from '../core/classify.ts';
import { STATE_COARSE, STATE_OK, STATE_SUPPRESSED } from '../core/classify.ts';
import { BUILDING_SOURCE, hasDwellingTypes, mapMetric, type Unit } from '../core/map-metrics.ts';
import type { Selection } from '../core/selection.ts';
import { t } from '../i18n/index.ts';
import {
  dwellingLabel,
  formatBound,
  formatNumber,
  formatPeriod,
  formatValue,
  metricLabel,
  withUnit,
} from './format.ts';

/** What fading or the outline means, shown while a condition has an effect. */
export interface LegendMark {
  kind: 'faded' | 'outline';
  label: string;
}

export interface LegendModel {
  title: string;
  classes: { colour: string; label: string }[];
  /** The whole range in one line, e.g. `1 900–7 041 €/m²`, for the folded legend on phones. */
  range: string;
  noData: string;
  /** Quarterly data: the areas outside every price or rent area, and what the values are. */
  outside?: string;
  note?: string;
  /** The source line of the popup behind the info button. */
  source: string;
  marks?: LegendMark[];
}

export interface LegendOptions {
  /** The metric is calculated from Statistics Finland data, and the source line says so. */
  derived?: boolean;
  /** The period is preliminary, and the title says so. */
  preliminary?: boolean;
  /** A note about what the statistic counts, e.g. that crimes are counted where they happened. */
  note?: string;
}

/** Names the selection, e.g. "Neliöhinta, kerrostalokaksiot, 2025" or "…, 2026 Q3 (ennakko)". */
export function selectionTitle(selection: Selection, preliminary = false): string {
  const parts = [metricLabel(selection.metric)];
  if (hasDwellingTypes(mapMetric(selection.metric))) {
    parts.push(dwellingLabel(selection.dwellingType).toLocaleLowerCase('fi'));
  }
  parts.push(formatPeriod(selection.period, preliminary));
  return parts.join(', ');
}

/**
 * The legend of a classification. A classification of quarterly data (with `outside`) adds the
 * entry of the areas outside every price or rent area and the note that the values are those of
 * the price or rent areas.
 */
export function legendModel(
  selection: Selection,
  unit: Unit,
  source: string,
  classification: Classification,
  options: LegendOptions = {},
): LegendModel {
  const { derived = false, preliminary = false, note } = options;
  const quarterly = classification.outside !== undefined;
  return {
    title: selectionTitle(selection, preliminary),
    classes: classification.ranges.map((r) => ({
      colour: r.colour,
      label: classLabel(r, unit),
    })),
    range: rangeText(classification, unit),
    noData: t('legend.noData', { count: formatNumber(classification.noData) }),
    ...(quarterly
      ? {
          outside: t('legend.outside', { count: formatNumber(classification.outside ?? 0) }),
          note: t('legend.areaNote'),
        }
      : {}),
    ...(note ? { note } : {}),
    source: sourceText(selection, source, derived),
  };
}

const sourceText = (selection: Selection, source: string, derived: boolean): string =>
  t(sourceMessage(source, derived), { table: source, year: formatPeriod(selection.period) });

/** The source line of a statistic: its publisher, table, period and licence. */
export function sourceLine(selection: Selection): string {
  const metric = mapMetric(selection.metric);
  const frequency = selection.period.length > 4 ? 'quarter' : 'year';
  // Quarterly price change is published, not derived.
  return sourceText(
    selection,
    metric.sources[frequency] ?? '',
    metric.derived === true && frequency === 'year',
  );
}

/** The source message: the building register for building figures, else Statistics Finland's table. */
function sourceMessage(source: string, derived: boolean) {
  if (source === BUILDING_SOURCE) return 'legend.sourceBuildings';
  return derived ? 'legend.sourceDerived' : 'legend.source';
}

/**
 * A range from `low` to `high`: touching with a dash, spaced when either bound is negative so
 * that the minus sign does not read as the dash ("−8 – −1,5 %").
 */
function rangeLabel(low: number, high: number, unit: Unit, format = formatNumber): string {
  const dash = low < 0 || high < 0 ? ' – ' : '–';
  return withUnit(`${format(low, unit)}${dash}${format(high, unit)}`, unit);
}

/** A rounded boundary with its unit. */
const boundValue = (value: number, unit: Unit): string => withUnit(formatBound(value, unit), unit);

/**
 * A class's text from its rounded boundaries: "alle 1 300 €/m²" for the lowest, "vähintään
 * 3 200 €/m²" for the highest and "1 300–1 800 €/m²" between. A class without boundaries (the
 * only one) shows its value, or its values' range; one from 0 to 0 shows 0.
 */
function classLabel(r: ClassRange, unit: Unit): string {
  const { from, to } = r;
  if (from !== undefined && to !== undefined) {
    return from === to ? boundValue(from, unit) : rangeLabel(from, to, unit, formatBound);
  }
  if (to !== undefined) return t('legend.below', { value: boundValue(to, unit) });
  if (from !== undefined) return t('legend.atLeast', { value: boundValue(from, unit) });
  return r.low === r.high ? formatValue(r.high, unit) : rangeLabel(r.low, r.high, unit);
}

/** The lowest to the highest value, exact, or empty without classes. */
function rangeText(classification: Classification, unit: Unit): string {
  const first = classification.ranges[0];
  const last = classification.ranges.at(-1);
  if (!first || !last) return '';
  return first.low === last.high
    ? formatValue(last.high, unit)
    : rangeLabel(first.low, last.high, unit);
}

/** The price or rent area of a postal code area in quarterly data. */
export interface SourceArea {
  /** `rent` for rent areas (rents), `price` for price areas (prices). */
  kind: 'price' | 'rent';
  /** Its name, or null for an area outside every price or rent area. */
  name: string | null;
}

/** Quarterly data: the price or rent area of the value and whether the period is preliminary. */
export interface QuarterlyContext {
  area: SourceArea;
  preliminary: boolean;
}

/**
 * The text of one area's value of the selected metric: the value with its unit, "no data" or "not
 * published". In quarterly data the value is marked as the price or rent area's value (and
 * preliminary where it is), and an area outside all of them says so. The details and the table
 * both use it, so their texts cannot differ.
 */
export function valueText(
  unit: Unit,
  value: number | null | undefined,
  state: number | undefined,
  quarterly?: QuarterlyContext,
): string {
  if (!quarterly) {
    if (state === STATE_OK && typeof value === 'number') return formatValue(value, unit);
    return t(state === STATE_SUPPRESSED ? 'details.notPublished' : 'details.noData');
  }
  if (quarterly.area.name === null) return t('details.outside');
  if ((state === STATE_OK || state === STATE_COARSE) && typeof value === 'number') {
    const marks = [
      t('details.areaValue'),
      ...(quarterly.preliminary ? [t('details.preliminary')] : []),
    ];
    return `${formatValue(value, unit)} (${marks.join(', ')})`;
  }
  return t(state === STATE_SUPPRESSED ? 'details.notPublished' : 'details.noData');
}

/**
 * The details lines of the selected metric for one area: its value, "no data" or "not published"
 * (see `valueText`). In quarterly data the name of the price or rent area follows.
 */
export function valueRows(
  selection: Selection,
  unit: Unit,
  value: number | null | undefined,
  state: number | undefined,
  quarterly?: QuarterlyContext,
): [label: string, value: string][] {
  const row: [string, string] = [
    selectionTitle(selection),
    valueText(unit, value, state, quarterly),
  ];
  const name = quarterly?.area.name;
  if (!quarterly || name === null || name === undefined) return [row];
  return [
    row,
    [t(quarterly.area.kind === 'rent' ? 'details.rentArea' : 'details.priceArea'), name],
  ];
}

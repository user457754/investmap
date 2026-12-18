// The legend and the texts that name the current selection. Pure, so they can be tested
// without a DOM.

import type { Classification } from '../core/classify.ts';
import { STATE_COARSE, STATE_OK, STATE_SUPPRESSED } from '../core/classify.ts';
import { hasDwellingTypes, mapMetric, type Unit } from '../core/map-metrics.ts';
import type { Selection } from '../core/selection.ts';
import { t } from '../i18n/index.ts';
import { dwellingLabel, formatNumber, formatPeriod, formatValue, metricLabel } from './format.ts';

export interface LegendModel {
  title: string;
  classes: { colour: string; label: string }[];
  /** The whole range in one line, e.g. `1 900–7 041 €/m²`, for the folded legend on phones. */
  range: string;
  noData: string;
  /** Quarterly data: the areas outside every price or rent area, and what the values are. */
  outside?: string;
  note?: string;
  source: string;
}

export interface LegendOptions {
  /** The metric is calculated from Statistics Finland data, and the source line says so. */
  derived?: boolean;
  /** The period is preliminary, and the title says so. */
  preliminary?: boolean;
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
  const { derived = false, preliminary = false } = options;
  const quarterly = classification.outside !== undefined;
  return {
    title: selectionTitle(selection, preliminary),
    classes: classification.ranges.map((r) => ({
      colour: r.colour,
      label:
        r.low === r.high
          ? formatValue(r.high, unit)
          : `${formatNumber(r.low)}–${formatValue(r.high, unit)}`,
    })),
    range: rangeText(classification, unit),
    noData: t('legend.noData', { count: formatNumber(classification.noData) }),
    ...(quarterly
      ? {
          outside: t('legend.outside', { count: formatNumber(classification.outside ?? 0) }),
          note: t('legend.areaNote'),
        }
      : {}),
    source: t(derived ? 'legend.sourceDerived' : 'legend.source', {
      table: source,
      year: formatPeriod(selection.period),
    }),
  };
}

/** The lowest to the highest class value, or empty without classes. */
function rangeText(classification: Classification, unit: Unit): string {
  const first = classification.ranges[0];
  const last = classification.ranges.at(-1);
  if (!first || !last) return '';
  return first.low === last.high
    ? formatValue(last.high, unit)
    : `${formatNumber(first.low)}–${formatValue(last.high, unit)}`;
}

/** The price or rent area of a postal code area in quarterly data. */
export interface SourceArea {
  /** `rent` for rent areas (rents), `price` for price areas (prices). */
  kind: 'price' | 'rent';
  /** Its name, or null for an area outside every price or rent area. */
  name: string | null;
}

/**
 * The details lines of the selected metric for one area: its value, "no data" or "not published".
 * In quarterly data the value is marked as the price or rent area's value (and preliminary where
 * it is), followed by the name of that area; an area outside all of them says so.
 */
export function valueRows(
  selection: Selection,
  unit: Unit,
  value: number | null | undefined,
  state: number | undefined,
  quarterly?: { area: SourceArea; preliminary: boolean },
): [label: string, value: string][] {
  const label = selectionTitle(selection);
  if (!quarterly) {
    if (state === STATE_OK && typeof value === 'number') return [[label, formatValue(value, unit)]];
    if (state === STATE_SUPPRESSED) return [[label, t('details.notPublished')]];
    return [[label, t('details.noData')]];
  }
  const { area, preliminary } = quarterly;
  if (area.name === null) return [[label, t('details.outside')]];
  const areaRow: [string, string] = [
    t(area.kind === 'rent' ? 'details.rentArea' : 'details.priceArea'),
    area.name,
  ];
  if ((state === STATE_OK || state === STATE_COARSE) && typeof value === 'number') {
    const marks = [t('details.areaValue'), ...(preliminary ? [t('details.preliminary')] : [])];
    return [[label, `${formatValue(value, unit)} (${marks.join(', ')})`], areaRow];
  }
  return [
    [label, t(state === STATE_SUPPRESSED ? 'details.notPublished' : 'details.noData')],
    areaRow,
  ];
}

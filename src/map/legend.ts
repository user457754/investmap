// The legend and the texts that name the current selection. Pure, so they can be tested
// without a DOM.

import type { Classification } from '../core/classify.ts';
import { STATE_OK, STATE_SUPPRESSED } from '../core/classify.ts';
import { hasDwellingTypes, mapMetric, type Unit } from '../core/map-metrics.ts';
import type { Selection } from '../core/selection.ts';
import { t } from '../i18n/index.ts';
import { dwellingLabel, formatNumber, formatValue, metricLabel } from './format.ts';

export interface LegendModel {
  title: string;
  classes: { colour: string; label: string }[];
  noData: string;
  source: string;
}

/** Names the selection, e.g. "Neliöhinta, kerrostalokaksiot, 2025". */
export function selectionTitle(selection: Selection): string {
  const parts = [metricLabel(selection.metric)];
  if (hasDwellingTypes(mapMetric(selection.metric))) {
    parts.push(dwellingLabel(selection.dwellingType).toLocaleLowerCase('fi'));
  }
  parts.push(String(selection.year));
  return parts.join(', ');
}

/** `derived`: the metric is calculated from Statistics Finland data, and the source line says so. */
export function legendModel(
  selection: Selection,
  unit: Unit,
  source: string,
  classification: Classification,
  derived = false,
): LegendModel {
  return {
    title: selectionTitle(selection),
    classes: classification.ranges.map((r) => ({
      colour: r.colour,
      label:
        r.low === r.high
          ? formatValue(r.high, unit)
          : `${formatNumber(r.low)}–${formatValue(r.high, unit)}`,
    })),
    noData: t('legend.noData', { count: formatNumber(classification.noData) }),
    source: t(derived ? 'legend.sourceDerived' : 'legend.source', {
      table: source,
      year: selection.year,
    }),
  };
}

/** The details line of the selected metric for one area: its value, "no data" or "not published". */
export function valueRow(
  selection: Selection,
  unit: Unit,
  value: number | null | undefined,
  state: number | undefined,
): [label: string, value: string] {
  const label = selectionTitle(selection);
  if (state === STATE_OK && typeof value === 'number') return [label, formatValue(value, unit)];
  if (state === STATE_SUPPRESSED) return [label, t('details.notPublished')];
  return [label, t('details.noData')];
}

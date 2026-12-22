// The texts of a municipality's area panel: the latest value of every Kunta statistic, with the
// crime note and the Espoo-Kauniainen note, and the series of its history charts. Pure, so they
// can be tested without a DOM.

import { KUNTA_METRICS, KUNTA_PRICE_TYPES } from '../core/kunta-metrics.ts';
import type { KuntaSeriesFile } from '../core/kunta-series.ts';
import { METRIC_GROUPS, mapMetric, type MetricId } from '../core/map-metrics.ts';
import type { Selection } from '../core/selection.ts';
import { t } from '../i18n/index.ts';
import { dwellingLabel, formatPeriod, groupLabel, metricLabel } from '../map/format.ts';
import {
  points,
  rowLabel,
  seriesOf,
  valueText,
  type ChartSeries,
  type FigureGroup,
  type FigureRow,
} from '../panel/figures.ts';

/** Espoo and Kauniainen: the quarterly tables publish one figure for both. */
const SHARED_QUARTERLY = ['049', '235'];
/** Statistics charted as bars, since they are changes that go below zero. */
const BARS: readonly MetricId[] = ['pop_change', 'net_migration_rate'];

/**
 * The latest value of every Kunta statistic of the municipality at index `i` of the file, grouped
 * as in the selector: the yearly figures of a group, then its quarterly figures.
 */
export function kuntaFigures(file: KuntaSeriesFile, i: number): FigureGroup[] {
  const code = file.areas[i] ?? '';
  const groups: FigureGroup[] = [];
  for (const group of METRIC_GROUPS) {
    const yearly: FigureRow[] = [];
    const quarterly: FigureRow[] = [];
    for (const metric of KUNTA_METRICS.filter((m) => m.group === group)) {
      for (const [d, id] of seriesOf(metric, 'year')) {
        const years = file.years[id];
        const p = (years?.periods.length ?? 0) - 1;
        if (!years || p < 0) continue;
        const period = years.periods[p] ?? '';
        const row: FigureRow = {
          label: rowLabel(metric, d),
          value: valueText(years.v[i]?.[p], years.s[i]?.[p], metric.unit),
          source: sourceText(metric, period),
          flags: [],
        };
        if (metric.note) row.context = t(metric.note);
        yearly.push(row);
      }
      for (const [d, id] of seriesOf(metric, 'quarter')) {
        const q = file.quarterly[id];
        if (!q) continue;
        const row: FigureRow = {
          label: rowLabel(metric, d),
          value: valueText(q.v[i], q.s[i], metric.unit),
          source: t('panel.source', {
            table: metric.sources.quarter ?? '',
            period: formatPeriod(q.period),
          }),
          flags: [],
        };
        if (SHARED_QUARTERLY.includes(code)) row.flags.push(t('panel.sharedFigure'));
        if (q.preliminary) row.flags.push(t('panel.preliminary'));
        quarterly.push(row);
      }
    }
    if (yearly.length === 0 && quarterly.length === 0) continue;
    const heading = groupLabel(group);
    if (yearly.length > 0) groups.push({ heading, rows: yearly });
    if (quarterly.length > 0) {
      groups.push({
        heading: yearly.length > 0 ? t('panel.quarterlyGroup', { group: heading }) : heading,
        rows: quarterly,
      });
    }
  }
  return groups;
}

/** The source line of a yearly figure: its table and year, or a projection's two years. */
function sourceText(metric: (typeof KUNTA_METRICS)[number], period: string): string {
  const table = metric.sources.year ?? '';
  if (metric.projectionYears !== undefined) {
    const base = String(Number(period) - metric.projectionYears);
    return t('panel.sourceProjection', { table, base, period });
  }
  return t(metric.derived ? 'panel.sourceDerived' : 'panel.source', { table, period });
}

/** The price chart's dwelling type: the selected one for prices, else Kerrostalot. */
function chartType(selection: Selection): (typeof KUNTA_PRICE_TYPES)[number] {
  const d = selection.dwellingType as (typeof KUNTA_PRICE_TYPES)[number];
  return mapMetric(selection.metric).group === 'prices' && KUNTA_PRICE_TYPES.includes(d)
    ? d
    : 'flats';
}

/**
 * The yearly history of each yearly Kunta statistic; prices of the chart's dwelling type. A
 * projection has one period and no history.
 */
export function kuntaCharts(file: KuntaSeriesFile, i: number, selection: Selection): ChartSeries[] {
  const d = chartType(selection);
  const charted = KUNTA_METRICS.filter(
    (m) => m.sources.year !== undefined && m.projectionYears === undefined,
  );
  return charted.map((metric) =>
    metric.id === 'price_m2'
      ? {
          title: t('panel.chart.price', { type: dwellingLabel(d).toLocaleLowerCase('fi') }),
          unit: metric.unit,
          kind: 'line',
          points: points(file, i, `price_m2-${d}`),
          empty: t('panel.noPrices'),
        }
      : {
          title: metricLabel(metric.id),
          unit: metric.unit,
          kind: BARS.includes(metric.id) ? 'bars' : 'line',
          points: points(file, i, metric.id),
          empty: t('panel.noSeries'),
        },
  );
}

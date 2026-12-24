// The texts of the area panel: the latest figures of one area grouped as in the metric selector,
// their municipal and national context, the quality warnings, and the series its charts draw.
// Pure, so they can be tested without a DOM.

import type { AreaSeriesFile } from '../core/area-series.ts';
import { STATE_COARSE, STATE_OK, STATE_SUPPRESSED } from '../core/classify.ts';
import {
  BUILDING_SOURCE,
  MAP_METRICS,
  METRIC_GROUPS,
  PRICE_TYPES,
  mapMetric,
  type DwellingType,
  type Frequency,
  type MapMetric,
  type MetricGroup,
  type Unit,
} from '../core/map-metrics.ts';
import { fewSalesOfChange, isFewSales } from '../core/quality.ts';
import type { Selection } from '../core/selection.ts';
import { extent, type Point } from '../charts/geometry.ts';
import { t } from '../i18n/index.ts';
import {
  dwellingLabel,
  formatNumber,
  formatPeriod,
  formatValue,
  groupLabel,
  metricLabel,
} from '../map/format.ts';

export interface FigureRow {
  /** The metric, with the dwelling type where it has one: "Neliöhinta, kerrostalokaksiot". */
  label: string;
  /** The value with its unit, or "ei tietoa", "ei julkaistu", "hinta ei julkaistu" … */
  value: string;
  /** Price rows: the number of sales of the same type and period, e.g. "179 kauppaa". */
  sales?: string;
  /** The source table, or the building register, and the period, e.g. "taulukko 13mu, 2025". */
  source: string;
  /** The municipal median and national percentile, or the region's value as context. */
  context?: string;
  /** Text warnings: few sales, area-level value, preliminary. */
  flags: string[];
}

export interface FigureGroup {
  heading: string;
  rows: FigureRow[];
}

/** The series of a metric and frequency with their dwelling types, in selector order. */
export function seriesOf(metric: MapMetric, frequency: Frequency): [DwellingType | null, string][] {
  const map = frequency === 'year' ? metric.series : metric.quarterly;
  if (map === undefined) return [];
  if (typeof map === 'string') return [[null, map]];
  return metric.dwellingTypes.flatMap((d) => {
    const id = map[d];
    return id === undefined ? [] : [[d, id] as [DwellingType, string]];
  });
}

export function rowLabel(metric: MapMetric, dwellingType: DwellingType | null): string {
  const label = metricLabel(metric.id);
  return dwellingType === null
    ? label
    : `${label}, ${dwellingLabel(dwellingType).toLocaleLowerCase('fi')}`;
}

/** "179 kauppaa", "1 kauppa". */
export function salesText(count: number): string {
  return count === 1 ? t('panel.salesOne') : t('panel.sales', { count: formatNumber(count) });
}

export function valueText(
  value: number | null | undefined,
  state: number | undefined,
  unit: Unit,
): string {
  if ((state === STATE_OK || state === STATE_COARSE) && typeof value === 'number') {
    return formatValue(value, unit);
  }
  return state === STATE_SUPPRESSED ? t('panel.notPublished') : t('panel.noData');
}

/** The value of yearly series `id` of the area in `period`, if the file has it. */
function yearValue(file: AreaSeriesFile, i: number, id: string, period: string): number | null {
  const years = file.years[id];
  const p = years?.periods.indexOf(period) ?? -1;
  return p < 0 ? null : (years?.v[i]?.[p] ?? null);
}

/**
 * The context of an `ok` yearly figure: "kunnan mediaani 2 140 €/m², 75. persentiili koko maassa",
 * only the percentile when the municipal median is missing, or nothing.
 */
export function contextText(
  median: number | null | undefined,
  percentile: number | null | undefined,
  unit: Unit,
): string | undefined {
  if (typeof percentile !== 'number') return undefined;
  const p = String(Math.round(percentile));
  return typeof median === 'number'
    ? t('panel.context', { median: formatValue(median, unit), percentile: p })
    : t('panel.percentile', { percentile: p });
}

function yearlySource(metric: MapMetric, period: string): string {
  const table = metric.sources.year ?? '';
  if (table === BUILDING_SOURCE) return t('panel.sourceBuildings', { period });
  return t(metric.derived ? 'panel.sourceDerived' : 'panel.source', { table, period });
}

function yearlyRow(
  file: AreaSeriesFile,
  i: number,
  metric: MapMetric,
  dwellingType: DwellingType | null,
  id: string,
): FigureRow | null {
  const latest = file.latest[id];
  if (!latest) return null;
  const { period } = latest;
  const v = latest.v[i] ?? null;
  const s = latest.s[i];
  const ok = s === STATE_OK && v !== null;
  const row: FigureRow = {
    label: rowLabel(metric, dwellingType),
    value: valueText(v, s, metric.unit),
    source: yearlySource(metric, period),
    flags: [],
  };
  const municipality = file.m[i] ?? -1;
  if (ok) {
    const context = contextText(file.medians[id]?.[municipality], latest.p[i], metric.unit);
    if (context) row.context = context;
  }
  if (dwellingType !== null && metric.id === 'price_m2') {
    const count = yearValue(file, i, `transactions-${dwellingType}`, period);
    if (count !== null) {
      row.sales = salesText(count);
      if (!ok && count > 0) row.value = t('panel.noPrice');
      if (ok && isFewSales(count)) row.flags.push(t('panel.fewSales', { count }));
    }
  }
  if (dwellingType !== null && metric.id === 'price_change' && ok) {
    const sales = `transactions-${dwellingType}`;
    const few = fewSalesOfChange(
      yearValue(file, i, sales, period),
      yearValue(file, i, sales, String(Number(period) - 1)),
    );
    if (few !== null) row.flags.push(t('panel.fewSales', { count: few }));
  }
  return row;
}

function quarterlyRow(
  file: AreaSeriesFile,
  i: number,
  metric: MapMetric,
  dwellingType: DwellingType | null,
  id: string,
): FigureRow | null {
  const q = file.quarterly[id];
  if (!q) return null;
  const row: FigureRow = {
    label: rowLabel(metric, dwellingType),
    value: '',
    source: t('panel.source', {
      table: metric.sources.quarter ?? '',
      period: formatPeriod(q.period),
    }),
    flags: [],
  };
  const zone = q.zone[i] ?? -1;
  if (zone < 0) {
    // Outside every price or rent area: the region's value is context, never the area's value.
    row.value = t('panel.outside');
    const region = file.region[id];
    const r = region?.r[i] ?? -1;
    const value = r < 0 ? null : (region?.v[r] ?? null);
    const name = r < 0 ? undefined : region?.regions[r]?.name;
    if (value !== null && name !== undefined) {
      row.context = t('panel.regionValue', {
        region: name,
        value: formatValue(value, metric.unit),
      });
    }
    return row;
  }
  const v = q.v[i] ?? null;
  const s = q.s[i];
  row.value = valueText(v, s, metric.unit);
  row.flags.push(t('panel.areaLevel', { area: q.zones[zone]?.name ?? '' }));
  if (q.preliminary) row.flags.push(t('panel.preliminary'));
  if (dwellingType !== null && metric.id === 'price_m2' && v !== null) {
    const sales = file.quarterly[`transactions_q-${dwellingType}`];
    const count = sales?.period === q.period ? (sales.v[i] ?? null) : null;
    if (isFewSales(count)) row.flags.push(t('panel.fewSales', { count: count ?? 0 }));
  }
  return row;
}

/**
 * The latest value of every map metric of the area at index `i` of the file, grouped as in the
 * metric selector: the yearly figures of a group, then its quarterly figures.
 */
export function keyFigures(file: AreaSeriesFile, i: number): FigureGroup[] {
  const groups: FigureGroup[] = [];
  const inGroup = (group: MetricGroup) => MAP_METRICS.filter((m) => m.group === group);
  for (const group of METRIC_GROUPS) {
    const yearly: FigureRow[] = [];
    const quarterly: FigureRow[] = [];
    for (const metric of inGroup(group)) {
      for (const [d, id] of seriesOf(metric, 'year')) {
        const row = yearlyRow(file, i, metric, d, id);
        if (row) yearly.push(row);
      }
      for (const [d, id] of seriesOf(metric, 'quarter')) {
        const row = quarterlyRow(file, i, metric, d, id);
        if (row) quarterly.push(row);
      }
    }
    // Only groups with figures are named: the Kunta level's own groups have none here.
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

/** Warnings about the value on the map that the map value line itself does not carry. */
export function mapValueFlags(file: AreaSeriesFile, i: number, selection: Selection): string[] {
  const metric = mapMetric(selection.metric);
  if (metric.id !== 'price_m2' && metric.id !== 'price_change') return [];
  const d = selection.dwellingType;
  if (/^\d{4}$/.test(selection.period)) {
    const sales = `transactions-${d}`;
    const now = yearValue(file, i, sales, selection.period);
    if (metric.id === 'price_m2') {
      const price = yearValue(file, i, `price_m2-${d}`, selection.period);
      return price !== null && isFewSales(now) ? [t('panel.fewSales', { count: now ?? 0 })] : [];
    }
    return [];
  }
  const q = file.quarterly[`price_m2_q-${d}`];
  const sales = file.quarterly[`transactions_q-${d}`];
  if (metric.id !== 'price_m2' || q?.period !== selection.period || sales?.period !== q.period) {
    return [];
  }
  const count = sales.v[i] ?? null;
  return q.v[i] !== null && isFewSales(count) ? [t('panel.fewSales', { count: count ?? 0 })] : [];
}

// --- Charts ------------------------------------------------------------------------------------

export interface ChartPoint {
  year: number;
  value: number | null;
  /** Only `ok` years are drawn. */
  state: number;
}

export interface ChartSeries {
  title: string;
  unit: Unit;
  kind: 'line' | 'bars';
  points: ChartPoint[];
  /** The first year not fully comparable with earlier years, marked on the chart. */
  breakYear?: number;
  /** Shown instead of the chart when no year has a value. */
  empty: string;
}

/** The dwelling type of the price charts: the selected one for a price metric, else two-room flats. */
export function chartDwellingType(selection: Selection): (typeof PRICE_TYPES)[number] {
  const metric = mapMetric(selection.metric);
  const d = selection.dwellingType;
  return metric.group === 'prices' && (PRICE_TYPES as readonly string[]).includes(d)
    ? (d as (typeof PRICE_TYPES)[number])
    : 'flat2';
}

/** Every year of series `id` of the area at index `i`; a file's `years` as in the area series file. */
export function points(file: Pick<AreaSeriesFile, 'years'>, i: number, id: string): ChartPoint[] {
  const years = file.years[id];
  if (!years) return [];
  return years.periods.map((period, p) => ({
    year: Number(period),
    value: years.v[i]?.[p] ?? null,
    state: years.s[i]?.[p] ?? 3,
  }));
}

/** The charts of the area: price per m² and sales of the chart's dwelling type, and population. */
export function chartSeries(file: AreaSeriesFile, i: number, selection: Selection): ChartSeries[] {
  const d = chartDwellingType(selection);
  const type = dwellingLabel(d).toLocaleLowerCase('fi');
  const sales: ChartSeries = {
    title: t('panel.chart.sales', { type }),
    unit: 'count',
    kind: 'bars',
    points: points(file, i, `transactions-${d}`),
    empty: t('panel.noSeries'),
  };
  const breakYear = file.breaks['transactions'];
  if (breakYear !== undefined) sales.breakYear = breakYear;
  return [
    {
      title: t('panel.chart.price', { type }),
      unit: 'EUR/m2',
      kind: 'line',
      points: points(file, i, `price_m2-${d}`),
      empty: t('panel.noPrices'),
    },
    sales,
    {
      title: t('panel.chart.population'),
      unit: 'persons',
      kind: 'line',
      points: points(file, i, 'population'),
      empty: t('panel.noSeries'),
    },
  ];
}

/** The text of a chart point in its table: the value, "ei julkaistu" or "ei tietoa". */
export function pointText(point: ChartPoint, unit: Unit): string {
  return valueText(point.value, point.state, unit);
}

/** The points of a chart for its geometry: only `ok` years with a value are drawn. */
export function chartPoints(series: ChartSeries): Point[] {
  return series.points.map((p) => ({
    year: p.year,
    value: p.value,
    ok: p.state === STATE_OK && p.value !== null,
  }));
}

/**
 * One sentence naming a chart and its range, e.g. "Neliöhinta, kerrostalokaksiot 2015–2025,
 * 1 980–2 410 €/m²", or null when no year has a value.
 */
export function chartSummary(series: ChartSeries): string | null {
  const range = extent(chartPoints(series));
  if (!range) return null;
  const text =
    range.low === range.high
      ? formatValue(range.high, series.unit)
      : `${formatNumber(range.low, series.unit)}–${formatValue(range.high, series.unit)}`;
  return range.from === range.to
    ? t('panel.chart.summaryOne', { title: series.title, from: range.from, range: text })
    : t('panel.chart.summary', {
        title: series.title,
        from: range.from,
        to: range.to,
        range: text,
      });
}

// Finnish number, unit and metric texts. Pure, so they can be tested without a DOM.

import type { DwellingType, MetricGroup, MetricId, Unit } from '../core/map-metrics.ts';
import { t } from '../i18n/index.ts';

const NUMBER = new Intl.NumberFormat('fi-FI', { maximumFractionDigits: 1 });

/** A number; a value of the unit `year` is a whole year without a thousands separator. */
export function formatNumber(value: number, unit?: Unit): string {
  return unit === 'year' ? String(Math.round(value)) : NUMBER.format(value);
}

/** Rounded class boundaries are shown exactly, e.g. `0,47`; they have few figures. */
const BOUND = new Intl.NumberFormat('fi-FI', { maximumFractionDigits: 6 });

/** A rounded class boundary, with every figure it has. */
export function formatBound(value: number, unit?: Unit): string {
  return unit === 'year' ? formatNumber(value, unit) : BOUND.format(value);
}

export function unitText(unit: Unit): string {
  return t(`unit.${unit}`);
}

/** A formatted number or range with its unit; a year reads as one without it. */
export function withUnit(text: string, unit: Unit): string {
  return unit === 'year' ? text : `${text} ${unitText(unit)}`;
}

/** A value with its unit, e.g. `2 140 €/m²`, or a year, `1975`. */
export function formatValue(value: number, unit: Unit): string {
  return withUnit(formatNumber(value, unit), unit);
}

export function metricLabel(metric: MetricId): string {
  return t(`metric.${metric}`);
}

export function groupLabel(group: MetricGroup): string {
  return t(`group.${group}`);
}

export function dwellingLabel(type: DwellingType): string {
  return t(`dwelling.${type}`);
}

/** A year as is, a quarter as `2026 Q3`; a preliminary one as `2026 Q3 (ennakko)`. */
export function formatPeriod(period: string, preliminary = false): string {
  const quarter = /^(\d{4})Q([1-4])$/.exec(period);
  const text = quarter
    ? t('period.quarter', { year: quarter[1] ?? '', quarter: quarter[2] ?? '' })
    : period;
  return preliminary ? t('period.preliminary', { period: text }) : text;
}

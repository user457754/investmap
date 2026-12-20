// Which areas have a value of a statistic, its extent, and which areas are within a range. Shared
// by the range control and the conditions; pure, so the rules can be tested without a DOM.
//
// A yearly value counts when it is published (state ok). A quarterly value is that of the area's
// price or rent area, and counts when that area exists and its value is published, also when
// coarse; an area outside every price or rent area has no value.

import { STATE_COARSE, STATE_OK } from '../core/classify.ts';
import type { ValueFile, ZoneFile } from '../core/data-manifest.ts';

export interface StatData {
  values: ValueFile;
  zones: ZoneFile | null;
}

/** The value of area `i`, or null when it has none. */
export function valueAt({ values, zones }: StatData, i: number): number | null {
  const v = values.v[i];
  const s = values.s[i];
  if (typeof v !== 'number' || !Number.isFinite(v)) return null;
  if (!zones) return s === STATE_OK ? v : null;
  return (zones.z[i] ?? -1) >= 0 && (s === STATE_OK || s === STATE_COARSE) ? v : null;
}

/** Whether a value is within the range; an open end does not limit. */
export const within = (v: number, min?: number, max?: number): boolean =>
  (min === undefined || v >= min) && (max === undefined || v <= max);

/** The lowest and highest value over the areas with one, and how many areas have one. */
export function extent(data: StatData): { lo: number; hi: number; total: number } {
  let lo = Infinity;
  let hi = -Infinity;
  let total = 0;
  for (let i = 0; i < data.values.v.length; i++) {
    const v = valueAt(data, i);
    if (v === null) continue;
    total++;
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  return total === 0 ? { lo: 0, hi: 0, total } : { lo, hi, total };
}

/** The number of areas within the range, out of those with a value. */
export function countWithin(data: StatData, min?: number, max?: number): number {
  let n = 0;
  for (let i = 0; i < data.values.v.length; i++) {
    const v = valueAt(data, i);
    if (v !== null && within(v, min, max)) n++;
  }
  return n;
}

/**
 * A step of about a hundredth of the span, rounded to 1, 2 or 5 times a power of ten, so that the
 * handles move in clean units (10 €/m², 100 €, 0.1 %).
 */
export function niceStep(lo: number, hi: number): number {
  const raw = (hi - lo) / 100;
  if (!(raw > 0)) return 1;
  const power = 10 ** Math.floor(Math.log10(raw));
  const unit = [1, 2, 5, 10].find((k) => k * power >= raw) ?? 10;
  return Number((unit * power).toPrecision(12));
}

/** A number typed in Finnish or plain format: spaces as thousand separators, comma or dot. */
export function parseFinnish(text: string): number {
  const plain = text
    .replace(/[\s\u00a0\u202f]/g, '')
    .replace(',', '.')
    .replace('\u2212', '-');
  return plain === '' || !/^-?\d*\.?\d+$/.test(plain) ? NaN : Number(plain);
}

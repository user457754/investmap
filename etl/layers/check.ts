// Checks a shop release must pass before it is published: the shop count and its drop, Finland's
// bounds, the 500 m band, all 20 whole km bands and the band beyond them, the car ferries, and
// the reference road distances. Each failure names the value it found.

import { LAT_RANGE, LON_RANGE } from '../../src/core/link-state.ts';
import { BANDS, HALF_BAND, OUTSIDE_BAND } from './raster.ts';

export const SHOP_RANGE: readonly [number, number] = [2300, 5000];
export const MAX_DROP = 0.1;
export const MIN_FERRIES = 20;

/** A point whose road distance to the nearest shop was measured once with a road router. */
export interface ReferencePoint {
  name: string;
  lon: number;
  lat: number;
  /** Expected road distance in km, or null where no shop is reachable by car within 20 km. */
  km: number | null;
  /** The nearest shop found when the value was measured. */
  shop?: string;
  note?: string;
}

export interface ReferenceResult {
  point: ReferencePoint;
  /** The distance found by this run, or null when there is none. */
  km: number | null;
  /** The nearest shop this run found. */
  shop: string | undefined;
}

export interface CheckInput {
  shopCount: number;
  /** The shop count of the locked release, when there is one. */
  previousCount: number | undefined;
  /** [west, south, east, north] of every shop point. */
  shopBounds: [number, number, number, number] | undefined;
  /** [west, south, east, north] of every zone vertex. */
  zoneBounds: [number, number, number, number] | undefined;
  bands: readonly number[];
  ferries: number;
  references: readonly ReferenceResult[];
}

/** Whether `found` is within 15 % or 1 km of `expected`, whichever is wider. */
export function withinTolerance(expected: number, found: number): boolean {
  return Math.abs(found - expected) <= Math.max(1, 0.15 * expected);
}

function outside(bounds: [number, number, number, number]): boolean {
  const [w, s, e, n] = bounds;
  return w < LON_RANGE[0] || e > LON_RANGE[1] || s < LAT_RANGE[0] || n > LAT_RANGE[1];
}

const fmt = (b: readonly number[]): string => b.map((v) => v.toFixed(3)).join(', ');

/** The shop count, its drop from the locked release, and the shops' bounds. */
export function checkShopPoints(
  input: Pick<CheckInput, 'shopCount' | 'previousCount' | 'shopBounds'>,
): string[] {
  const problems: string[] = [];
  const [low, high] = SHOP_RANGE;
  if (input.shopCount < low || input.shopCount > high) {
    problems.push(`${input.shopCount} grocery shops; expected between ${low} and ${high}`);
  }
  if (input.previousCount !== undefined && input.shopCount < input.previousCount * (1 - MAX_DROP)) {
    const drop = ((1 - input.shopCount / input.previousCount) * 100).toFixed(1);
    problems.push(
      `${input.shopCount} grocery shops is ${drop} % fewer than the ${input.previousCount} of the locked release; at most ${MAX_DROP * 100} % is allowed`,
    );
  }
  if (input.shopBounds && outside(input.shopBounds)) {
    problems.push(`shops reach outside Finland: bounds ${fmt(input.shopBounds)}`);
  }
  return problems;
}

/** A layer's zones: inside Finland, the 500 m band, all 20 whole km bands and the band beyond. */
export function checkZones(input: Pick<CheckInput, 'zoneBounds' | 'bands'>): string[] {
  const problems: string[] = [];
  if (input.zoneBounds && outside(input.zoneBounds)) {
    problems.push(`zones reach outside Finland: bounds ${fmt(input.zoneBounds)}`);
  }
  const missing: number[] = [];
  for (const b of [HALF_BAND, ...Array.from({ length: BANDS }, (_, i) => i + 1)]) {
    if (!input.bands.includes(b)) missing.push(b);
  }
  if (missing.length > 0) problems.push(`no zone for ${missing.map((b) => `${b} km`).join(', ')}`);
  if (!input.bands.includes(OUTSIDE_BAND)) {
    problems.push(`no zone beyond ${BANDS} km (band ${OUTSIDE_BAND})`);
  }
  return problems;
}

/** The road network shared by every layer: enough car ferries. */
export function checkNetwork(input: Pick<CheckInput, 'ferries'>): string[] {
  return input.ferries < MIN_FERRIES
    ? [`${input.ferries} car ferries; expected at least ${MIN_FERRIES}`]
    : [];
}

/** A layer's reference points: each road distance near the recorded one. */
export function checkReferences(references: readonly ReferenceResult[]): string[] {
  const problems: string[] = [];
  for (const r of references) {
    const expected = r.point.km;
    const found = r.km;
    const ok =
      expected === null ? found === null : found !== null && withinTolerance(expected, found);
    if (ok) continue;
    const show = (v: number | null) => (v === null ? 'none' : `${v.toFixed(1)} km`);
    problems.push(
      `reference point ${r.point.name}: road distance ${show(found)}, recorded ${show(expected)}` +
        ` (nearest shop now ${r.shop ?? 'none'}, when recorded ${r.point.shop ?? 'none'})`,
    );
  }
  return problems;
}

/** Every check of a shop release, in the order the report lists them. */
export function checkShopData(input: CheckInput): string[] {
  return [
    ...checkShopPoints(input),
    ...checkZones(input),
    ...checkNetwork(input),
    ...checkReferences(input.references),
  ];
}

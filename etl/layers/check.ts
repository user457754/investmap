// Checks a shop release must pass before it is published: the shop count and its drop, Finland's
// bounds, a band for each of the layer's distances and the band beyond them, the car ferries, and
// the reference road distances. Each failure names the value it found.

import { LAT_RANGE, LON_RANGE } from '../../src/core/link-state.ts';
import { dataSteps } from '../../src/core/distance-layers.ts';
import { OUTSIDE_BAND } from './raster.ts';

export const SHOP_RANGE: readonly [number, number] = [2300, 5000];
export const MAX_DROP = 0.1;
export const MIN_FERRIES = 20;

/** A point whose road distance to a layer's nearest place was measured once with a road router. */
export interface ReferencePoint {
  /** The layer id it was measured for; without one, the shop layer. */
  layer?: string;
  name: string;
  lon: number;
  lat: number;
  /**
   * Expected road distance in km, or null where no place is reachable by car within the layer's
   * longest distance. A longer one than that is also expected to be beyond it.
   */
  km: number | null;
  /** The nearest place found when the value was measured. */
  shop?: string;
  /** The day it was measured, when it differs from the file's first date. */
  measured?: string;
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

/** The smallest tolerance in km: a kilometre says nothing of a bus stop a few hundred metres away. */
const toleranceKm = (layer: string): number => (layer === 'bus' ? 0.2 : 1);

/** Whether `found` is within 15 % or the layer's own tolerance of `expected`, whichever is wider. */
export function withinTolerance(expected: number, found: number, layer = 'shops'): boolean {
  // Both have one decimal, so a difference of exactly 0.2 km can come out a little over it.
  return Math.abs(found - expected) <= Math.max(toleranceKm(layer), 0.15 * expected) + 1e-9;
}

function outside(bounds: [number, number, number, number]): boolean {
  const [w, s, e, n] = bounds;
  return w < LON_RANGE[0] || e > LON_RANGE[1] || s < LAT_RANGE[0] || n > LAT_RANGE[1];
}

/** Whether a WGS84 point is within Finland's bounds. */
export function inFinland({ lon, lat }: { lon: number; lat: number }): boolean {
  return !outside([lon, lat, lon, lat]);
}

/** A layer's places outside Finland: the site build refuses a release that has any. */
export function checkPlaces(places: readonly { lon: number; lat: number }[]): string[] {
  const out = places.filter((p) => !inFinland(p));
  const [first] = out;
  if (first === undefined) return [];
  return [`${out.length} places outside Finland, the first at ${fmt([first.lon, first.lat])}`];
}

const fmt = (b: readonly number[]): string => b.map((v) => v.toFixed(3)).join(', ');

/**
 * A layer's place count against its bounds, and its drop from the locked release. `noun` names
 * the places in the messages ("comprehensive schools"). Without a locked count there is no drop
 * check.
 */
export function checkCount(
  noun: string,
  count: number,
  previous: number | undefined,
  [low, high]: readonly [number, number],
): string[] {
  const problems: string[] = [];
  if (count < low || count > high) {
    problems.push(`${count} ${noun}; expected between ${low} and ${high}`);
  }
  if (previous !== undefined && count < previous * (1 - MAX_DROP)) {
    const drop = ((1 - count / previous) * 100).toFixed(1);
    problems.push(
      `${count} ${noun} is ${drop} % fewer than the ${previous} of the locked release; at most ${MAX_DROP * 100} % is allowed`,
    );
  }
  return problems;
}

/** The shop count, its drop from the locked release, and the shops' bounds. */
export function checkShopPoints(
  input: Pick<CheckInput, 'shopCount' | 'previousCount' | 'shopBounds'>,
): string[] {
  const problems = checkCount('grocery shops', input.shopCount, input.previousCount, SHOP_RANGE);
  if (input.shopBounds && outside(input.shopBounds)) {
    problems.push(`shops reach outside Finland: bounds ${fmt(input.shopBounds)}`);
  }
  return problems;
}

/** A layer's zones: inside Finland, a band for each of its `steps` and the band beyond them. */
export function checkZones(
  input: Pick<CheckInput, 'zoneBounds' | 'bands'>,
  steps: readonly number[],
): string[] {
  const problems: string[] = [];
  if (input.zoneBounds && outside(input.zoneBounds)) {
    problems.push(`zones reach outside Finland: bounds ${fmt(input.zoneBounds)}`);
  }
  const missing = steps.filter((km) => !input.bands.includes(km));
  if (missing.length > 0) problems.push(`no zone for ${missing.map((b) => `${b} km`).join(', ')}`);
  if (!input.bands.includes(OUTSIDE_BAND)) {
    problems.push(`no zone beyond ${steps.at(-1)} km (band ${OUTSIDE_BAND})`);
  }
  return problems;
}

/** The road network shared by every layer: enough car ferries. */
export function checkNetwork(input: Pick<CheckInput, 'ferries'>): string[] {
  return input.ferries < MIN_FERRIES
    ? [`${input.ferries} car ferries; expected at least ${MIN_FERRIES}`]
    : [];
}

/** The layer a reference point belongs to: its `layer`, else the shop layer. */
export const referenceLayer = (point: ReferencePoint): string => point.layer ?? 'shops';

/**
 * A layer's reference points: each road distance near the recorded one, or both beyond the
 * layer's longest distance, `longest` km.
 */
export function checkReferences(references: readonly ReferenceResult[], longest: number): string[] {
  const problems: string[] = [];
  const beyond = (km: number | null): boolean => km === null || km > longest;
  for (const r of references) {
    const expected = r.point.km;
    const found = r.km;
    const layer = referenceLayer(r.point);
    const near = expected !== null && found !== null && withinTolerance(expected, found, layer);
    if (near || (beyond(expected) && beyond(found))) continue;
    const show = (v: number | null) => (v === null ? 'none' : `${v.toFixed(1)} km`);
    const noun = layer === 'shops' ? 'shop' : 'place';
    problems.push(
      `reference point ${r.point.name}: road distance ${show(found)}, recorded ${show(expected)}` +
        ` (nearest ${noun} now ${r.shop ?? 'none'}, when recorded ${r.point.shop ?? 'none'})`,
    );
  }
  return problems;
}

/** Every check of a shop release, in the order the report lists them. */
export function checkShopData(input: CheckInput): string[] {
  const steps = dataSteps('shops');
  return [
    ...checkShopPoints(input),
    ...checkZones(input, steps),
    ...checkNetwork(input),
    ...checkReferences(input.references, steps.at(-1)!),
  ];
}

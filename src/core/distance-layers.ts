// The distance layers the map can draw over the statistics: for each, a set of places (grocery
// shops, schools, daycares) and its road distance zones. While a layer is on, everything
// further than its chosen distance is dimmed, so with several layers on, only the places within
// every layer's distance stay bright.
//
// This list is what the link and the start-up code need to know of a layer. Adding one also
// means: its data in the data manifest and its tiles in the site build, its switch texts in fi.ts,
// and its overlay definition in src/distance-layers/ (map style, popup, texts), loaded on demand.

import type { Level } from './level.ts';

export interface DistanceLayerInfo {
  /** Layer id: its key in the link (`shops=5`) and the prefix of its element and map layer ids. */
  id: string;
  /** The distances in km the control offers, shortest first: 0.5, then whole km. */
  steps: readonly number[];
  /** The distance a layer starts at when it is turned on. */
  defaultKm: number;
}

/** Every distance layer a release can hold, by id, in the order of the switches. */
export const LAYER_IDS = ['shops', 'school', 'upper', 'daycare'] as const;
export type LayerId = (typeof LAYER_IDS)[number];

const WHOLE_KM = Array.from({ length: 20 }, (_, i) => i + 1);

/** The distances of every layer's bands: 0.5 km, then every whole km. */
export const LAYER_STEPS: readonly number[] = [0.5, ...WHOLE_KM];

/** The layers in the order of their switches and of their keys in the link. */
export const DISTANCE_LAYERS: readonly DistanceLayerInfo[] = [
  { id: 'shops', steps: LAYER_STEPS, defaultKm: 5 },
  { id: 'school', steps: LAYER_STEPS, defaultKm: 3 },
  { id: 'upper', steps: LAYER_STEPS, defaultKm: 10 },
  { id: 'daycare', steps: LAYER_STEPS, defaultKm: 3 },
];

/**
 * Conditions mode: instead of dimming beyond its distance, each layer that is on adds one
 * translucent layer of the conditions colour within its distance, at `opacity`. `allMet` lists the
 * areas of `level` (feature ids) that meet every statistic condition, inside which the zone's edge
 * is outlined; null for no outline.
 */
export interface CountMode {
  opacity: number;
  allMet: readonly number[] | null;
  level: Level;
}

/** Each layer that is on, by id, with its distance in km. */
export type LayerDistances = Readonly<Record<string, number>>;

/** True for a distance the layer offers. */
export function isLayerKm(layer: DistanceLayerInfo, km: unknown): km is number {
  return typeof km === 'number' && layer.steps.includes(km);
}

/** The steps the data has bands for: none shorter than `minKm`, the data's shortest band. */
export function layerSteps(layer: DistanceLayerInfo, minKm: number): readonly number[] {
  return layer.steps.filter((km) => km >= minKm);
}

export function distanceLayer(id: string): DistanceLayerInfo | undefined {
  return DISTANCE_LAYERS.find((l) => l.id === id);
}

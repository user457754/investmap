// The distance layers the map can draw over the statistics: for each, a set of places (grocery
// shops, schools, daycares, railway and metro stations, tram and bus stops) and its road distance
// zones. A layer in use is a condition: everything further than its chosen distance fades, so with
// several layers in use, only the places within every layer's distance keep their colours.
//
// This list is what the link and the start-up code need to know of a layer. Adding one also
// means: its data in the data manifest and its tiles in the site build, its name in fi.ts, its
// heading in menu.ts, and its overlay definition in src/distance-layers/ (map style, popup, texts),
// loaded on demand.

import type { Level } from './level.ts';

export interface DistanceLayerInfo {
  /** Layer id: its key in the link (`shops=5`) and the prefix of its element and map layer ids. */
  id: LayerId;
  /** The distance a layer starts at when it is added. */
  defaultKm: number;
  /** The shortest distance offered, when it is not the shortest of the list. */
  fromKm?: number;
}

/** Every distance layer a release can hold, by id, in the order of the switches. */
export const LAYER_IDS = [
  'shops',
  'school',
  'upper',
  'daycare',
  'rail',
  'metro',
  'tram',
  'bus',
] as const;
export type LayerId = (typeof LAYER_IDS)[number];
/** The public transport layers, which have a section of their own. */
export const TRANSIT_IDS = ['rail', 'metro', 'tram', 'bus'] as const;
export type TransitId = (typeof TRANSIT_IDS)[number];

/** The distances in km that every layer offers, shortest first. */
export const DISTANCE_STEPS: readonly number[] = [0.25, 0.5, 1, 2, 3, 4, 5, 10];

const WHOLE_KM = Array.from({ length: 20 }, (_, i) => i + 1);
/** The bands the pipeline makes for the shops, schools and daycares. */
export const LAYER_STEPS: readonly number[] = [0.5, ...WHOLE_KM];
/** The bands the pipeline makes for the public transport layers. */
export const TRANSIT_STEPS: readonly number[] = [0.25, 0.5, 1, 2, 3, 4, 5];
/** The bands the pipeline makes for a layer; the map offers DISTANCE_STEPS of them. */
export const dataSteps = (id: string): readonly number[] =>
  TRANSIT_IDS.some((t) => t === id) ? TRANSIT_STEPS : LAYER_STEPS;

/** The layers in the order of the menu and of their keys in the link. */
export const DISTANCE_LAYERS: readonly DistanceLayerInfo[] = [
  { id: 'shops', defaultKm: 5 },
  { id: 'school', defaultKm: 3 },
  { id: 'upper', defaultKm: 10 },
  { id: 'daycare', defaultKm: 3 },
  // Hardly anyone lives within 500 m of a railway station.
  { id: 'rail', defaultKm: 5, fromKm: 1 },
  { id: 'metro', defaultKm: 1 },
  { id: 'tram', defaultKm: 1 },
  { id: 'bus', defaultKm: 0.5 },
];

/** Each layer in use, by id, with its distance in km. */
export type LayerDistances = Readonly<Record<string, number>>;

/** The layers a level offers. Practically every municipality has shops, schools and stops. */
export const levelOffers = (level: Level, id: string): boolean => level === 'pno' || id === 'rail';

/** The distances in `layers` that `level` offers. */
export const layersAt = (layers: LayerDistances, level: Level): LayerDistances =>
  Object.fromEntries(Object.entries(layers).filter(([id]) => levelOffers(level, id)));

/** The shortest and the longest distance a release has bands for. */
export interface LayerRange {
  minKm?: number;
  maxKm?: number;
}

/** The distances a layer offers: the list's, from its own first one, that the data covers. */
export function layerSteps(layer: DistanceLayerInfo, data: LayerRange = {}): readonly number[] {
  const from = Math.max(layer.fromKm ?? 0, data.minKm ?? 0);
  return DISTANCE_STEPS.filter((km) => km >= from && km <= (data.maxKm ?? Infinity));
}

/** The offered distance for `km`: itself, or the shortest or longest there is. */
export function offeredKm(steps: readonly number[], km: number): number {
  return steps.find((s) => s >= km) ?? steps.at(-1) ?? km;
}

/**
 * The distance a link's value stands for, or undefined when it stands for none. Links from before
 * the layers shared one list can hold a whole distance to 20 km: from 6 km on it becomes 10.
 */
export function linkKm(km: number): number | undefined {
  if (DISTANCE_STEPS.includes(km)) return km;
  return Number.isInteger(km) && km > 5 && km <= 20 ? 10 : undefined;
}

export function distanceLayer(id: string): DistanceLayerInfo | undefined {
  return DISTANCE_LAYERS.find((l) => l.id === id);
}

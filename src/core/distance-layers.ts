// The distance layers the map can draw over the statistics: for each, a set of places (grocery
// shops; later schools and others) and its road distance zones. While a layer is on, everything
// further than its chosen distance is dimmed, so with several layers on, only the places within
// every layer's distance stay bright.
//
// This list is what the link and the start-up code need to know of a layer. Adding one also
// means: its data in the data manifest and its tiles in the site build, its switch texts in fi.ts,
// and its overlay definition in src/distance-layers/ (map style, popup, texts), loaded on demand.

export interface DistanceLayerInfo {
  /** Layer id: its key in the link (`shops=5`) and the prefix of its element and map layer ids. */
  id: string;
  /** Whole km the distance control offers. */
  min: number;
  max: number;
  /** The distance a layer starts at when it is turned on. */
  defaultKm: number;
}

/** The layers in the order of their switches and of their keys in the link. */
export const DISTANCE_LAYERS: readonly DistanceLayerInfo[] = [
  { id: 'shops', min: 1, max: 20, defaultKm: 5 },
];

/**
 * Conditions mode: instead of dimming beyond its distance, each layer that is on adds one
 * translucent layer of the conditions colour within its distance, at `opacity`. `allMet` lists the
 * postal code areas (feature ids) that meet every statistic condition, inside which the zone's
 * edge is outlined; null for no outline.
 */
export interface CountMode {
  opacity: number;
  allMet: readonly number[] | null;
}

/** Each layer that is on, by id, with its distance in km. */
export type LayerDistances = Readonly<Record<string, number>>;

/** True for a whole distance the layer offers. */
export function isLayerKm(layer: DistanceLayerInfo, km: unknown): km is number {
  return typeof km === 'number' && Number.isInteger(km) && km >= layer.min && km <= layer.max;
}

export function distanceLayer(id: string): DistanceLayerInfo | undefined {
  return DISTANCE_LAYERS.find((l) => l.id === id);
}
